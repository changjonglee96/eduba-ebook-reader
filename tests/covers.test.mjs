import {spawn} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-covers-')),data=path.join(root,'data');
const check=(ok,label)=>{if(!ok)throw Error(label)};
// 2x1 PNG
const cover='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mP8z8DwnwEIGBkZAQ0fA/0n9Dm5AAAAAElFTkSuQmCC';
try{
  fs.mkdirSync(path.join(data,'books'),{recursive:true});
  for(const id of ['a','b'])fs.writeFileSync(path.join(data,'books',id+'.md'),'# '+id);
  fs.mkdirSync(path.join(data,'covers'),{recursive:true});fs.writeFileSync(path.join(data,'covers','0'.repeat(64)+'.png'),'stale');
  fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books:['a','b'].map((id,i)=>({id,title:id,author:'',format:'md',fileName:id+'.md',settings:{},addedAt:9-i,lastOpenedAt:0,position:'',cover,metadataUpdatedAt:'2026-01-01T00:00:00.000Z'})),annotations:[],preferences:{locale:'en'}}));
  const before=fs.statSync(path.join(data,'library.json')).size;
  await new Promise((resolve,reject)=>{const child=spawn(require('electron'),['tests/covers.electron.cjs'],{env:{...process.env,EDUBA_COVERS_ROOT:root,COVER:cover},stdio:'inherit'});child.on('exit',code=>code===0?resolve():reject(Error('covers run failed '+code)))});
  const store=JSON.parse(fs.readFileSync(path.join(data,'library.json'),'utf8'));
  check(!JSON.stringify(store).includes('data:image'),'No inline cover data left in library.json');
  check(fs.existsSync(path.join(data,'library.pre-1.0.0.json'))&&fs.statSync(path.join(data,'library.pre-1.0.0.json')).size===before,'Original library.json backed up once');
  const files=fs.readdirSync(path.join(data,'covers'));check(files.length===1&&files[0].endsWith('.png')&&!files.includes('0'.repeat(64)+'.png'),'One shared cover file; unreferenced files pruned');
  // Sync exports covers as data URLs (compatible with older versions on other Macs).
  const bundle=path.resolve('node_modules/.cache/eduba-test-covers.cjs');await (await import('esbuild')).build({entryPoints:['src/main/covers.ts'],bundle:true,platform:'node',format:'cjs',outfile:bundle,external:['electron'],logLevel:'silent'});
  const covers=require(bundle);covers.initCovers(data);check(covers.coverDataUrl(store.books[0].cover)===cover,'Stored cover converts back to the identical data URL for sync');
  console.log('PASS: cover migration to files, de-duplication, backup, pruning, protocol rendering, unchanged-cover saves, sync data URL round trip');
}finally{fs.rmSync(root,{recursive:true,force:true})}
