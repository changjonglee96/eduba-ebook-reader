const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path');const root=process.env.EDUBA_LIBRARY_RECOVERY_ROOT,phase=process.env.EDUBA_LIBRARY_RECOVERY_PHASE;process.env.FOLIO_TEST_DATA=path.join(root,'data');
const setPath=app.setPath.bind(app);app.setPath=(key,value)=>setPath(key,key==='userData'?path.join(root,'userData'):value);
let prompted=false,failed=false,loaded=false;const timer=setTimeout(()=>app.exit(1),30000);
dialog.showMessageBox=async options=>{prompted=true;if(options.defaultId!==1||!options.buttons.includes('Restore Backup'))throw Error('Recovery defaults must preserve the original');return {response:phase==='recover'?0:1}};
dialog.showErrorBox=()=>{failed=true};
app.on('browser-window-created',(_event,window)=>{window.hide();window.webContents.once('did-finish-load',async()=>{try{loaded=true;await window.webContents.executeJavaScript('window.reader.load()');app.quit()}catch(error){console.error(error);app.exit(1)}})});
app.on('will-quit',()=>{clearTimeout(timer);try{
 if(phase==='recover'){
  if(!prompted||failed||!loaded)throw Error('Backup recovery did not open Library');
  const archive=fs.readdirSync(path.join(root,'data')).find(name=>name.startsWith('library.corrupt-'));if(!archive||fs.readFileSync(path.join(root,'data',archive),'utf8')!=='{broken')throw Error('Corrupt primary was not preserved');
 }else if(!failed||loaded||fs.readFileSync(path.join(root,'data','library.json'),'utf8')!=='{broken'||prompted!==(phase==='cancel'))throw Error('Unsafe missing/canceled recovery');
 console.log('PASS: native Library recovery '+phase);
}catch(error){console.error(error);process.exitCode=1}});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
