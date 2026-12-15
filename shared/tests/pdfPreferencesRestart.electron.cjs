const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=process.env.EDUBA_EDITOR_ROOT;
process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);
app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'pdfUserData'):value);
app.on('browser-window-created',(_event,window)=>{
  window.hide();
  window.webContents.once('did-finish-load',async()=>{
    try{
      const saved=JSON.parse(fs.readFileSync(path.join(root,'data','pdf-export.json'),'utf8'));
      const preference=await window.webContents.executeJavaScript('window.reader.getPdfPreferences()');
      if(JSON.stringify(preference)!==JSON.stringify(saved.options))throw Error('PDF preferences not restored after restart');
      if(saved.directory!==path.join(root,'outputs'))throw Error('PDF export directory not persisted');
      console.log('PASS: PDF export options and device-local save directory restored after process restart');app.quit();
    }catch(error){console.error(error);app.exit(1)}
  });
});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
