import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';import {build} from 'esbuild';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-export-test-'));
try{
 const bundle=path.join(root,'export.cjs');await build({entryPoints:['src/main/bookExport.ts'],bundle:true,platform:'node',format:'cjs',outfile:bundle});const {prepareBookExport}=createRequire(import.meta.url)(bundle);
 const books=path.join(root,'books'),exports=path.join(root,'exports');await fs.mkdir(books);
 await fs.writeFile(path.join(books,'original.mobi'),'original mobi');await fs.writeFile(path.join(books,'converted.epub'),'converted epub');
 const book={id:'test',title:'../'+ '📚'.repeat(100),sourceFileName:'original.mobi',fileName:'converted.epub'};
 const original=await prepareBookExport(book,books,exports);assert.equal(path.extname(original),'.mobi');assert.equal(await fs.readFile(original,'utf8'),'original mobi');assert.ok(Buffer.byteLength(path.basename(original))<255);assert.ok(original.startsWith(exports+path.sep));
 await fs.unlink(original);assert.equal(await fs.readFile(path.join(books,'original.mobi'),'utf8'),'original mobi');
 await fs.unlink(path.join(books,'original.mobi'));const converted=await prepareBookExport(book,books,exports);assert.equal(path.extname(converted),'.epub');assert.equal(await fs.readFile(converted,'utf8'),'converted epub');
 await assert.rejects(()=>prepareBookExport({...book,fileName:'../export.cjs'},books,exports));
 const parallel=await Promise.all(Array.from({length:8},()=>prepareBookExport(book,books,exports)));
 assert.equal(new Set(parallel).size,8,'Each concurrent job owns an immutable artifact');
 for(const target of parallel)assert.equal(await fs.readFile(target,'utf8'),'converted epub');
 await fs.writeFile(path.join(books,'converted.epub'),'a changed revision');
 const newer=await prepareBookExport(book,books,exports);assert.equal(await fs.readFile(newer,'utf8'),'a changed revision');
 for(const target of parallel)assert.equal(await fs.readFile(target,'utf8'),'converted epub','Previously handed-out files remain unchanged');
 console.log('PASS: original MOBI preference, EPUB fallback, Unicode filenames, path boundaries, original preservation');
}finally{await fs.rm(root,{recursive:true,force:true})}
