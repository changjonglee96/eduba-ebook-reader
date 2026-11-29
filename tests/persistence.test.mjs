import {spawn} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-persist-')),data=path.join(root,'data');
try{
  fs.mkdirSync(path.join(data,'books'),{recursive:true});fs.writeFileSync(path.join(data,'books','a.md'),'# A');
  fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books:[{id:'a',title:'A',author:'',format:'md',fileName:'a.md',settings:{},addedAt:1,lastOpenedAt:0,position:''}],annotations:[],preferences:{locale:'en'}}));
  await new Promise((resolve,reject)=>{const child=spawn(require('electron'),['tests/persistence.electron.cjs'],{env:{...process.env,EDUBA_PERSIST_ROOT:root},stdio:'inherit'});child.on('exit',code=>code===0?resolve():reject(Error('persistence run failed '+code)))});
  const saved=JSON.parse(fs.readFileSync(path.join(data,'library.json'),'utf8'));
  if(saved.books[0].position!=='pos-49')throw Error('Last save before quit was lost: '+saved.books[0].position);
  console.log('PASS: rapid book saves are coalesced and the latest state is flushed to disk on quit');
}finally{fs.rmSync(root,{recursive:true,force:true})}
