const style = document.createElement('style');
style.textContent = `
html { background:white; }
body { width:${width}px; max-width:${width}px; margin:0; }
.print-cover { height:${height}px !important; }
img,svg{max-height:${height}px}
`;
document.head.append(style);
const sections = [...document.body.children].filter(node => node.matches('article,.print-cover,.print-chapter'));
const pages = [];
function bounds(element) {
  return element.getBoundingClientRect();
}
function protectedLines(section, rectangles) {
  const root = section.shadowRoot || section;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines = [];
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.trim() || node.parentElement.closest('style,script')) continue;
    range.selectNodeContents(node);
    const measured = Array.from(range.getClientRects());
    rectangles.set(node, measured);
    for (const r of measured) if (r.height > 0) lines.push([r.top, r.bottom]);
  }
  for (const image of root.querySelectorAll('img,svg')) {
    const r = bounds(image);
    if (r.height > 0 && r.height < height) lines.push([r.top, r.bottom]);
  }
  return lines.sort((a,b) => a[0]-b[0]);
}
// A painted band is associated with the semantic block supplying its content.
const semanticSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,table,aside,.eduba-note';
function blocks(source, pageEnds, measuredRects) {
  const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const result = new Map();
  const range = document.createRange();
  function append(element, role, rect, text = '', alt = '') {
    if (!rect.height || !rect.width) return;
    let entry = result.get(element);
    if (!entry) {
      entry = {role, alt, lang:element.closest('[lang]')?.getAttribute('lang') ?? '', runs:[]};
      result.set(element,entry);
    }
    entry.runs.push({top:rect.top, bottom:rect.bottom, text});
  }
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches('img,svg') && !node.closest('table')) {
        append(node,'figure',bounds(node), '', node.getAttribute('alt') || node.getAttribute('aria-label') || '');
      }
      continue;
    }
    if (!node.data.trim() || node.parentElement.closest('style,script,svg')) continue;
    const parent = node.parentElement;
    const owner = parent.closest('table,.eduba-note') || parent.closest(semanticSelector) || source;
    const role = owner.matches('.eduba-note,aside') ? 'note' : owner.localName;
    const rectangles = (measuredRects.get(node) ?? []).filter(rect=>rect.height && rect.width);
    if (rectangles.length <= 1) {
      if (rectangles[0]) append(owner,role,rectangles[0],node.data);
      continue;
    }
    let {top,bottom} = rectangles[0];
    for (const rect of rectangles) {
      top = Math.min(top,rect.top);
      bottom = Math.max(bottom,rect.bottom);
    }
    if (!pageEnds.some(end=>top < end && bottom > end)) {
      append(owner,role,{top,bottom,height:bottom-top,width:1},node.data);
      continue;
    }
    // Multi-line runs need exact text slices when a page boundary cuts the block.
    // Caret metrics group adjacent characters into the same painted line.
    let start = 0;
    let line = null;
    for (let offset = 0; offset < node.length;) {
      const end = offset + (node.data.codePointAt(offset) > 0xffff ? 2 : 1);
      range.setStart(node,offset); range.setEnd(node,end);
      const rect = range.getBoundingClientRect();
      if (rect.height && rect.width) {
        if (line && Math.abs(line.top-rect.top)>1) {
          append(owner,role,line,node.data.slice(start,offset));
          start = offset; line = null;
        }
        line ??= rect;
      }
      offset = end;
    }
    if (line) append(owner,role,line,node.data.slice(start));
  }
  return Array.from(result.values());
}

function indexBands(entries, pageBounds) {
  const bandsByPage = pageBounds.map(()=>[]);
  for (const entry of entries) {
    const entryBands = new Map();
    for (const run of entry.runs) {
      const middle = (run.top + run.bottom) / 2;
      let low = 0, high = pageBounds.length;
      while (low < high) {
        const index = Math.floor((low + high) / 2);
        if (middle < pageBounds[index][1]) high = index;
        else low = index + 1;
      }
      const bounds = pageBounds[low];
      if (!bounds || middle < bounds[0]) continue;
      let band = entryBands.get(low);
      if (!band) {
        band = {role:entry.role,alt:entry.alt,lang:entry.lang,text:'',top:Infinity,bottom:-Infinity};
        entryBands.set(low,band);
        bandsByPage[low].push(band);
      }
      band.text += run.text;
      band.top = Math.min(band.top,Math.max(bounds[0],run.top));
      band.bottom = Math.max(band.bottom,Math.min(bounds[1],run.bottom));
    }
    for (const band of entryBands.values()) band.text = band.text.trim();
  }
  return bandsByPage;
}

function taggedBands(bands, top, end) {
  bands.sort((a,b)=>a.top-b.top);
  const merged = [];
  for (const band of bands) {
    const previous = merged.at(-1);
    if (previous && band.top < previous.bottom) {
      previous.bottom = Math.max(previous.bottom,band.bottom);
      previous.text = [previous.text,band.text].filter(Boolean).join(' ');
      if (!previous.alt) previous.alt=band.alt;
    } else merged.push(band);
  }
  return merged.map((band,index) => ({...band,
    start:(index ? Math.round((merged[index-1].bottom + band.top)/2) : top)-top,
    end:(index+1 < merged.length ? Math.round((band.bottom + merged[index+1].top)/2) : end)-top
  }));
}
for (const section of sections) {
  const box = bounds(section);
  const source = section.shadowRoot?.querySelector('article') || section;
  let top = Math.floor(Math.min(box.top, bounds(source).top));
  const bottom = Math.ceil(Math.max(box.bottom, bounds(source).bottom));
  const measuredRects = new WeakMap();
  const lines = protectedLines(section, measuredRects);
  const chapterPages = [];
  let firstLine = 0;
  while (top < bottom) {
    let end = Math.min(top + height, bottom);
    while (firstLine < lines.length && lines[firstLine][0] <= top + 4) firstLine++;
    for (let index = firstLine; index < lines.length; index++) {
      const [start,finish] = lines[index];
      if (start >= end) break;
      if (finish > end) {
        end = Math.floor(start);
        break;
      }
    }
    chapterPages.push([top,end]);
    top = end;
  }
  const entries = blocks(source,chapterPages.slice(0,-1).map(([,end])=>end),measuredRects);
  const bandsByPage = indexBands(entries,chapterPages);
  const links = [];
  for (const anchor of source.querySelectorAll('a[href]')) {
    const url = anchor.href;
    if (!/^(https?:|mailto:)/i.test(url)) continue;
    for (const rect of anchor.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) links.push({url,rect});
    }
  }
  for (const [index,[start,end]] of chapterPages.entries()) {
    const pageLinks = [];
    for (const {url,rect} of links) {
      const left = Math.max(0,rect.left), right = Math.min(width,rect.right);
      const top = Math.max(start,rect.top), bottom = Math.min(end,rect.bottom);
      if (right > left && bottom > top) pageLinks.push({url,x:left,y:top-start,width:right-left,height:bottom-top});
    }
    pages.push({y:start,height:Math.max(1,end-start),tags:taggedBands(bandsByPage[index],start,end),links:pageLinks});
  }
}
return pages;
