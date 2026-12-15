import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-snapshot-'));
try{
  const outfile=path.join(root,'store.cjs');
  await build({entryPoints:['src/main/libraryStore.ts'],bundle:true,platform:'node',format:'cjs',outfile});
  const {writeLibrarySnapshot:save,readLibrary}=createRequire(import.meta.url)(outfile);
  const revision=n=>JSON.stringify({books:[{id:String(n)}],annotations:[]});
  const backup=path.join(root,'library.backup.json');
  await save(root,revision(1));
  await save(root,revision(2));
  await save(root,revision(2));
  assert.equal(await fs.readFile(backup,'utf8'),revision(1));
  await fs.writeFile(backup,'{');
  await save(root,revision(2));
  assert.equal(await fs.readFile(backup,'utf8'),revision(2));
  await assert.rejects(save(root,'{'));
  assert.equal((await readLibrary(root)).books[0].id,'2');
  console.log('PASS repeated flush, backup repair, invalid snapshot rejection');
}finally{await fs.rm(root,{recursive:true,force:true})}
