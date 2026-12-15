import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'eduba-annotation-order-'));
try {
  const output = path.join(root, 'order.cjs');
  await build({entryPoints:['src/renderer/annotationOrder.ts'], bundle:true, platform:'node', format:'cjs', outfile:output});
  const {annotationsInReadingOrder} = createRequire(import.meta.url)(output);
  const annotation = (id, anchor, createdAt, textAnchor) => ({id, anchor, createdAt, textAnchor, bookId:'book', quote:id, color:'#f1ce72', note:''});
  const items = [
    annotation('late', 'epubcfi(/6/4[c2]!/4/2/1:0)', 1),
    annotation('middle', 'epubcfi(/6/2[c1]!/4/10/1:0)', 2),
    annotation('early', 'epubcfi(/6/2[c1]!/4/2,/1:2,/1:5)', 3)
  ];
  assert.deepEqual(annotationsInReadingOrder(items, 'epub').map(a=>a.id), ['early','middle','late']);
  assert.deepEqual(items.map(a=>a.id), ['late','middle','early'], 'Stored array remains intact');
  assert.deepEqual(annotationsInReadingOrder([
    annotation('laterPage', '10', 1, {offset:1}),
    annotation('laterLine', '2', 2, {offset:99}),
    annotation('earlierLine', '2', 3, {offset:12})
  ], 'pdf').map(a=>a.id), ['earlierLine','laterLine','laterPage']);
  const text = [
    annotation('last', '12', 1),
    annotation('second', '2', 2),
    annotation('first', '1', 3)
  ];
  assert.deepEqual(annotationsInReadingOrder(text, 'md').map(a=>a.id), ['first','second','last']);
  const sameBlock = [
    annotation('end', '0', 1, {offset:80}),
    annotation('start', '0', 2, {offset:5})
  ];
  assert.deepEqual(annotationsInReadingOrder(sameBlock, 'txt').map(a=>a.id), ['start','end']);
  const invalid = annotation('unknown', 'legacy-unresolved', 0);
  assert.deepEqual(annotationsInReadingOrder([invalid, ...items], 'epub').map(a=>a.id), ['early','middle','late','unknown']);
  console.log('PASS: EPUB CFI/ranges and text annotation reading order, stable invalid anchors and immutable storage');
} finally {
  await fs.rm(root, {recursive:true, force:true});
}
