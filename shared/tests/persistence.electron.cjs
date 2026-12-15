// A book save immediately followed by quitting must still reach library.json (delayed writes are flushed on quit).
const {app}=require('electron');const fs=require('node:fs');const path=require('node:path');
const root=process.env.EDUBA_PERSIST_ROOT;process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const timeout=setTimeout(()=>app.exit(1),30000);app.on('will-quit',()=>clearTimeout(timeout));
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.once('did-finish-load',async()=>{try{
  await w.webContents.executeJavaScript(`(async()=>{const s=await window.reader.load();const b=s.books[0];for(let i=0;i<50;i++)await window.reader.saveBook({...b,position:'pos-'+i})})()`);
  app.quit(); // no wait: the pending write must be flushed by before-quit
}catch(e){console.error(e);app.exit(1)}})});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
