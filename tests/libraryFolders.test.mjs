import {spawn} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-folders-')),data=path.join(root,'data');
try{
  fs.mkdirSync(path.join(data,'books'),{recursive:true});const books=[];
  for(let i=1;i<=5;i++){fs.writeFileSync(path.join(data,'books',`b${i}.md`),`# Book ${i}\n\nText ${i}.`);books.push({id:'b'+i,title:'Book '+i,author:'Author',format:'md',fileName:`b${i}.md`,settings:{},addedAt:10-i,lastOpenedAt:0,position:''})}
  fs.mkdirSync(path.join(root,'inputs'));fs.writeFileSync(path.join(root,'inputs','dropped.md'),'# Dropped\n\nInto a folder.');
  fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books,annotations:[],preferences:{libraryView:'grid',locale:'en'}}));
  await new Promise((resolve,reject)=>{const child=spawn(require('electron'),['tests/libraryFolders.electron.cjs'],{env:{...process.env,EDUBA_FOLDERS_ROOT:root},stdio:'inherit'});child.on('exit',code=>code===0?resolve():reject(Error('Library folders test failed '+code)))});
}finally{fs.rmSync(root,{recursive:true,force:true})}
