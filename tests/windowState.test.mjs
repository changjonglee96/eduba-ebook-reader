import {spawn} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-window-state-')),data=path.join(root,'data');
const check=(ok,label)=>{if(!ok)throw Error(label)};
const run=phase=>new Promise((resolve,reject)=>{const child=spawn(require('electron'),['tests/windowState.electron.cjs'],{env:{...process.env,EDUBA_WS_ROOT:root,EDUBA_WS_PHASE:phase},stdio:'inherit'});child.on('exit',code=>code===0?resolve():reject(Error(phase+' failed '+code)))});
try{
  fs.mkdirSync(path.join(data,'books'),{recursive:true});fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books:[],annotations:[],preferences:{locale:'en'}}));
  await run('resize');
  const saved=JSON.parse(fs.readFileSync(path.join(data,'window-state.json'),'utf8'));
  check(saved.width===960&&saved.height===700&&saved.maximized===false,'Size and position saved on quit: '+JSON.stringify(saved));
  fs.writeFileSync(path.join(data,'window-state.json'),JSON.stringify({...saved,maximized:true}));
  await run('maximized');
  console.log('PASS: window size/position remembered; a maximized window reopens maximized from its first frame');
}finally{fs.rmSync(root,{recursive:true,force:true})}
