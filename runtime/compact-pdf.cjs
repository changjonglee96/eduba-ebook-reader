const {trimPdfBands} = require('./trim-pdf-bands.cjs');
const {createHash} = require('node:crypto');
const {PDFDocument, PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef} = require('pdf-lib');

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Reuse byte-identical font resources while leaving the structure tree,
// marked-content IDs and page contents in place.
async function compactPdf(bytes, trimBands = false) {
  const document = await PDFDocument.load(bytes, {updateMetadata:false, throwOnInvalidObject:true});
  if (trimBands) trimPdfBands(document);
  const {context} = document;
  const objects = context.enumerateIndirectObjects();
  const candidates = new Set();
  const refs = new Map();
  const canonical = new Map();
  const duplicates = new Map();
  const fontChildren = new Set(['FontDescriptor','FontFile','FontFile2','FontFile3',
    'ToUnicode','DescendantFonts','CIDToGIDMap','Encoding','W','W2','CharProcs','CIDSet']);

  function collect(value) {
    if (value instanceof PDFRef) {
      if (candidates.has(value)) return;
      candidates.add(value);
      collect(context.lookup(value));
    } else if (value instanceof PDFDict) {
      for (const [key, child] of value.entries()) if (fontChildren.has(key.decodeText())) collect(child);
    } else if (value instanceof PDFArray) {
      for (const item of value.asArray()) collect(item);
    }
  }
  for (const [ref, object] of objects) {
    if (object instanceof PDFDict && object.get(PDFName.of('Type'))?.toString() === '/Font') collect(ref);
  }

  function fingerprint(value) {
    if (value instanceof PDFRef) {
      if (!candidates.has(value)) return value.toString();
      if (!refs.has(value)) {
        // A cycle must remain tied to its original reference.
        refs.set(value, value.toString());
        refs.set(value, fingerprint(context.lookup(value)));
      }
      return refs.get(value);
    }
    if (value instanceof PDFDict) {
      return 'dict:' + digest(JSON.stringify(value.entries().map(([key, item]) =>
        [key.toString(), fingerprint(item)]).sort(([a], [b]) => a.localeCompare(b))));
    }
    if (value instanceof PDFRawStream) {
      return 'stream:' + fingerprint(value.dict) + ':' + digest(value.contents);
    }
    if (value instanceof PDFArray) return 'array:' + digest(JSON.stringify(value.asArray().map(fingerprint)));
    return value?.toString() ?? 'missing';
  }
  for (const ref of candidates) {
    const key = fingerprint(ref);
    if (canonical.has(key)) duplicates.set(ref, canonical.get(key));
    else canonical.set(key, ref);
  }
  if (!trimBands && !duplicates.size) return bytes;

  function remap(value) {
    if (value instanceof PDFRawStream) remap(value.dict);
    if (value instanceof PDFDict) {
      for (const [key, child] of value.entries()) {
        if (duplicates.has(child)) value.set(key, duplicates.get(child));
        else remap(child);
      }
    }
    if (value instanceof PDFArray) {
      value.asArray().forEach((child, index) => {
        if (duplicates.has(child)) value.set(index, duplicates.get(child));
        else remap(child);
      });
    }
  }
  for (const [ref, object] of objects) {
    if (duplicates.has(ref)) context.delete(ref);
    else remap(object);
  }
  const compact = await document.save({addDefaultPage:false, updateFieldAppearances:false});
  return trimBands || compact.length < bytes.length ? compact : bytes;
}

module.exports = {compactPdf};
