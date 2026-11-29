import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {build} from 'esbuild';import {execFileSync,spawn} from 'node:child_process';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-maintenance-')),require=createRequire(import.meta.url);
try{
 for(const [name,input] of [['store','src/main/libraryStore.ts'],['anchor','src/shared/textAnchor.ts']])await build({entryPoints:[input],bundle:true,platform:'node',format:'cjs',outfile:path.join(root,name+'.cjs')});
 const {writeLibrarySnapshot,readLibrary,recoverLibrary,LibraryReadError}=require(path.join(root,'store.cjs'));
 const empty=path.join(root,'new-library');await fs.mkdir(empty);
 assert.deepEqual((await readLibrary(empty)).books,[],'Only a genuinely new Library starts empty');
 await fs.writeFile(path.join(empty,'library.backup.json'),'broken backup');
 await assert.rejects(()=>readLibrary(empty),error=>error instanceof LibraryReadError&&error.backup===null,'A missing primary plus damaged backup must not silently reset Library');
 assert.equal(await fs.readFile(path.join(empty,'library.backup.json'),'utf8'),'broken backup');
 const first={books:[],annotations:[],preferences:{libraryView:'grid',locale:'en'}},second={...first,preferences:{...first.preferences,libraryView:'list'}};
 await writeLibrarySnapshot(root,JSON.stringify(first));await writeLibrarySnapshot(root,JSON.stringify(second));
 assert.deepEqual(await readLibrary(root),second);assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'library.backup.json'),'utf8')),first);
 await fs.writeFile(path.join(root,'library.json'),'{broken');let recovery;
 try{await readLibrary(root);assert.fail('Corrupt primary must not silently open an empty Library')}catch(error){assert.ok(error instanceof LibraryReadError);recovery=error.backup}
 assert.deepEqual(recovery,first);assert.equal(await fs.readFile(path.join(root,'library.json'),'utf8'),'{broken');
 await recoverLibrary(root,recovery);assert.deepEqual(await readLibrary(root),first);
 const archive=(await fs.readdir(root)).find(name=>name.startsWith('library.corrupt-'));assert.equal(await fs.readFile(path.join(root,archive),'utf8'),'{broken');
 await fs.unlink(path.join(root,'library.json'));await assert.rejects(()=>readLibrary(root),error=>error.backup?.preferences.locale==='en');await recoverLibrary(root,first);
 assert.ok(!(await fs.readdir(root)).some(name=>name.endsWith('.tmp')),'No incomplete writes remain');
 const {textAnchorAt,resolveTextAnchor}=require(path.join(root,'anchor.cjs'));const text='repeat token first; repeat token second.',at=text.lastIndexOf('repeat token'),anchor=textAnchorAt(text,at,at+12);
 assert.equal(resolveTextAnchor(text,anchor),at);assert.equal(resolveTextAnchor('A new heading. '+text,anchor),at+15);assert.equal(resolveTextAnchor('Entirely different content',anchor),null);
 const icons=path.join(root,'icons');execFileSync('python3',['scripts/make_icon.py','--output',icons]);
 assert.deepEqual(await fs.readFile(path.join(icons,'Folio.iconset','icon_512x512@2x.png')),await fs.readFile('assets/Folio.iconset/icon_512x512@2x.png'),'Canonical icon preserves shipped canvas');
 for(const phase of ['recover','cancel','invalid']){
  const scenario=path.join(root,phase),data=path.join(scenario,'data');await fs.mkdir(path.join(data,'books'),{recursive:true});await fs.writeFile(path.join(data,'library.json'),'{broken');await fs.writeFile(path.join(data,'library.backup.json'),phase==='invalid'?'broken backup':JSON.stringify(first));
  const child=spawn(require('electron'),['tests/libraryRecovery.electron.cjs'],{env:{...process.env,EDUBA_LIBRARY_RECOVERY_ROOT:scenario,EDUBA_LIBRARY_RECOVERY_PHASE:phase},stdio:'inherit'});const code=await new Promise(resolve=>child.once('exit',resolve));assert.equal(code,0,'Native recovery '+phase);
 }
 console.log('PASS: durable snapshots, valid backup, explicit recovery and preserved corrupt original, contextual anchors, canonical icon generation');
}finally{await fs.rm(root,{recursive:true,force:true})}
