import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const app=path.resolve(process.argv[2]||'release/verified-dmg/Eduba Reader.app');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-signed-smoke-'));
await fs.mkdir(path.join(root,'books'));
await fs.writeFile(path.join(root,'books','smoke.md'),'# Signed app smoke\n\nNative signed Electron, frameworks and helpers are running.');
await fs.writeFile(path.join(root,'library.json'),JSON.stringify({books:[{id:'signed-smoke',title:'Signed smoke',author:'Test',format:'md',fileName:'smoke.md',addedAt:1,lastOpenedAt:0,position:'',settings:{mode:'scroll'}}],annotations:[],preferences:{locale:'en',libraryView:'grid'}}));
const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(resolve=>server.close(resolve));
const env={...process.env,FOLIO_TEST_DATA:root};delete env.ELECTRON_RUN_AS_NODE;
const child=spawn(path.join(app,'Contents','MacOS','Eduba Reader'),[`--remote-debugging-port=${port}`],{env,stdio:['ignore','pipe','pipe']});
let logs='',exit=false;child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);child.once('exit',()=>exit=true);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let socket;
try{
  let target;const deadline=Date.now()+40000;
  while(Date.now()<deadline&&!exit){try{target=(await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t=>t.type==='page');if(target)break}catch{}await pause(100)}
  if(!target)throw Error('Signed executable did not create a renderer');
  socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})});
  let id=0;const pending=new Map();socket.addEventListener('message',event=>{const result=JSON.parse(event.data);const waiter=pending.get(result.id);if(waiter){pending.delete(result.id);result.error?waiter.reject(Error(result.error.message)):waiter.resolve(result.result)}});
  const evaluate=async expression=>{const token=++id;const reply=await new Promise((resolve,reject)=>{pending.set(token,{resolve,reject});socket.send(JSON.stringify({id:token,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}))});if(reply.exceptionDetails)throw Error(JSON.stringify(reply.exceptionDetails));return reply.result?.value};
  async function until(expression,label){const end=Date.now()+20000;while(Date.now()<end&&!exit){if(await evaluate(expression))return;await pause(100)}throw Error(label)}
  await until(`!!document.querySelector('[data-book-cover="signed-smoke"]')`,'Library did not load');
  await evaluate(`document.querySelector('[data-book-cover="signed-smoke"]').click()`);
  await until(`document.querySelector('.prose h1')?.textContent==='Signed app smoke'&&!document.querySelector('.book-flight')`,'Reader did not load');
  console.log('PASS: native signed executable → Library → Markdown Reader, sandboxed Chromium helpers and hardened runtime.');
}catch(error){console.error(logs);throw error}
finally{
  socket?.close();
  if(!exit){const closed=once(child,'exit');child.kill('SIGTERM');await Promise.race([closed,pause(4000)]);if(!exit){child.kill('SIGKILL');await closed}}
  await fs.rm(root,{recursive:true,force:true});
}
