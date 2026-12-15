import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-marks-'));
try{
 const outfile=path.join(root,'marks.cjs');
 await build({entryPoints:['src/renderer/annotations.ts'],bundle:true,platform:'node',mainFields:['module','main'],format:'cjs',outfile});
 const {sectionAnnotations}=createRequire(import.meta.url)(outfile);
 const marks=Array.from({length:1000},(_,i)=>({id:i,anchor:'epubcfi(/6/'+(2+2*(i%100))+'!/4/2/1:0)'}));
 const first=sectionAnnotations(marks,0);
 assert.equal(first.length,10);
 assert.equal(first[0].id,0);
 assert.equal(sectionAnnotations(marks,1)[0].id,1);
 assert.equal(sectionAnnotations(marks,0),first);
 assert.equal(sectionAnnotations(marks.slice(1),0).length,9);
 assert.equal(sectionAnnotations([...marks,{anchor:'bad'}],0).length,10);
 console.log('PASS 1000 annotations, same paragraph paths in 100 different sections, deletion and malformed CFI');
}finally{await fs.rm(root,{recursive:true,force:true})}
