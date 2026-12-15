const {PDFArray, PDFDict, PDFName, PDFRawStream, decodePDFRawStream} = require('pdf-lib');

const name = PDFName.of;
const number = token => Number(token?.value);
const identity = [1, 0, 0, 1, 0, 0];

function tokens(source) {
  const pattern = /[\x00\t\n\f\r ]+|%[^\r\n]*|<<|>>|<[^>]*>|[()[\]]|[^\x00\t\n\f\r ()<>[\]%]+/gy;
  let match;
  const output = [];
  while ((match = pattern.exec(source))) {
    const start = match.index;
    if (match[0] === '(') {
      let depth = 1;
      let end = start + 1;
      for (; depth && end < source.length; ++end) {
        if (source[end] === '\\') ++end;
        else if (source[end] === '(') ++depth;
        else if (source[end] === ')') --depth;
      }
      if (depth) throw Error('Unterminated Quartz text.');
      pattern.lastIndex = end;
    }
    if (!/^[\x00\t\n\f\r %]/.test(match[0])) {
      output.push({value:source.slice(start,pattern.lastIndex),start,end:pattern.lastIndex});
    }
    if (pattern.lastIndex === source.length) return output;
  }
  throw Error('Unsupported Quartz content token.');
}

function compose([a,b,c,d,e,f], [g,h,i,j,k,l]) {
  return [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
}

function trimPage(source) {
  const words = tokens(source);
  const removed = [];
  const stack = [];
  let matrix = identity;
  let band, text;
  for (let i = 0; i < words.length; ++i) {
    const {value} = words[i];
    if (value === 'BDC') {
      if (band || words[i-3]?.value !== '/MCID') throw Error('Unexpected Quartz tag nesting.');
      band = {clip:null, rectangle:null};
    } else if (value === 'EMC') {
      if (!band || text) throw Error('Unmatched Quartz tag.');
      band = null;
    } else if (value === 'q') {
      stack.push(matrix);
    } else if (value === 'Q') {
      matrix = stack.pop();
      if (!matrix) throw Error('Unmatched Quartz graphics state.');
    } else if (value === 'cm') {
      const operands = words.slice(i-6,i).map(number);
      if (operands.length !== 6 || !operands.every(Number.isFinite)) throw Error('Invalid Quartz transform.');
      matrix = compose(matrix, operands);
    } else if (value === 're' && band && !band.clip) {
      const y = number(words[i-3]), height = number(words[i-1]);
      if (matrix !== identity || !Number.isFinite(y) || !(height > 0)) throw Error('Unexpected Quartz band rectangle.');
      band.rectangle = [y,y+height];
    } else if ((value === 'W' || value === 'W*') && band && !band.clip) {
      if (words[i-1]?.value !== 're' || !band.rectangle) throw Error('Unsupported Quartz band clip.');
      band.clip = band.rectangle;
    } else if (value === 'BT') {
      if (text || !band?.clip) throw Error('Quartz text outside a band.');
      text = {start:words[i-8]?.start, y:NaN, shows:0, scoped:words[i-1]?.value === 'cm' && words[i-8]?.value === 'q'};
    } else if (value === 'Tm' && text) {
      const operands = words.slice(i-6,i).map(number);
      if (operands.length !== 6 || !operands.every(Number.isFinite) || matrix[1] || matrix[2] || operands[1] || operands[2]) {
        throw Error('Rotated Quartz text requires isolated capture.');
      }
      text.y = compose(matrix,operands)[5];
    } else if (value === 'Tr' && text && number(words[i-1]) >= 4) {
      throw Error('Text clips require isolated capture.');
    } else if (value === 'Td' || value === 'TD' || value === 'T*' || value === "'" || value === '"') {
      throw Error('Unsupported Quartz text line positioning.');
    } else if ((value === 'Tj' || value === 'TJ') && text) {
      if (!Number.isFinite(text.y) || ++text.shows !== 1) throw Error('Unsupported Quartz text run.');
    } else if (value === 'ET') {
      if (!text || !band?.clip) throw Error('Unmatched Quartz text object.');
      if (text.shows && (text.y < band.clip[0] - 0.01 || text.y > band.clip[1] + 0.01)) {
        if (!text.scoped || words[i+1]?.value !== 'Q') throw Error('Unscoped Quartz text requires isolated capture.');
        removed.push([text.start,words[i+1].end]);
      }
      text = null;
    } else if (value === 'BI') {
      throw Error('Inline images require isolated capture.');
    }
  }
  if (stack.length || text || band) throw Error('Unbalanced Quartz page.');
  let result = '', offset = 0;
  for (const [start,end] of removed) {
    result += source.slice(offset,start);
    offset = end;
  }
  return result + source.slice(offset);
}

// Quartz draws each clipped band using common page resources. Remove fully
// off-band text from its marked-content range so assistive readers hear only
// that band, including PDF readers that ignore the clip when traversing tags.
function trimPdfBands(document) {
  for (const page of document.getPages()) {
    const resources = page.node.Resources();
    const xobjects = resources?.lookupMaybe(name('XObject'),PDFDict);
    if (xobjects?.entries().some(([,ref]) => document.context.lookup(ref)?.dict?.get(name('Subtype'))?.toString() === '/Form')) {
      throw Error('Form XObjects require isolated capture.');
    }
    const contents = page.node.Contents();
    const parts = contents instanceof PDFArray ? contents.asArray().map(ref => document.context.lookup(ref)) : [contents];
    if (!parts.every(part => part instanceof PDFRawStream)) throw Error('Unsupported Quartz page stream.');
    const source = parts.map(part => Buffer.from(decodePDFRawStream(part).decode()).toString('latin1')).join('\n');
    const trimmed = trimPage(source);
    if (trimmed !== source) {
      page.node.set(name('Contents'),document.context.register(document.context.flateStream(Buffer.from(trimmed,'latin1'))));
      for (const part of parts) {
        const ref = document.context.getObjectRef(part);
        if (ref) document.context.delete(ref);
      }
    }
  }
}

module.exports = {trimPdfBands};
