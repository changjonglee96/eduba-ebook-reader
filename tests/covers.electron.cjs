// 1.0 cover storage: inline data URLs migrate to Folio/covers and render through eduba-cover://.
const {app}=require('electron');const fs=require('node:fs');const path=require('node:path');
const root=process.env.EDUBA_COVERS_ROOT;process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,label)=>{if(!ok)throw Error(label)};
setTimeout(()=>app.exit(1),40000);
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.once('did-finish-load',async()=>{try{
  const js=source=>w.webContents.executeJavaScript(source);
  for(let i=0;i<100&&!(await js(`!!document.querySelector('[data-book-cover="a"] img')?.naturalWidth`));i++)await wait(50);
  check(await js(`document.querySelector('[data-book-cover="a"] img').naturalWidth===2`),'Migrated cover renders through eduba-cover://');
  const store=await js('window.reader.load()');
  check(store.books[0].cover.startsWith('eduba-cover://cover/')&&store.books[1].cover===store.books[0].cover,'Covers migrated and de-duplicated by content');
  // A data URL saved by the renderer (EPUB metadata) is stored as a file without counting as a metadata change.
  await js(`window.reader.saveBook({...(${JSON.stringify(store.books[0])}),cover:${JSON.stringify(process.env.COVER)}})`);
  const after=(await js('window.reader.load()')).books[0];check(after.cover===store.books[0].cover&&after.metadataUpdatedAt===store.books[0].metadataUpdatedAt,'Same cover from the renderer is not a change');
  await wait(800);app.quit();
}catch(e){console.error(e);app.exit(1)}})});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
