// Launch 1 resizes and quits; launch 2 (maximized state on file) must show already maximized.
const {app,screen}=require('electron');const fs=require('node:fs');const path=require('node:path');
const root=process.env.EDUBA_WS_ROOT,phase=process.env.EDUBA_WS_PHASE;process.env.FOLIO_TEST_DATA=path.join(root,'data');process.env.EDUBA_TEST_WINDOW_STATE='1';
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const check=(ok,label)=>{if(!ok){console.error(label);app.exit(1)}};setTimeout(()=>app.exit(1),30000);
app.on('browser-window-created',(_e,w)=>{
  w.once('show',async()=>{
    const area=(screen.getAllDisplays().find(d=>d.id!==screen.getPrimaryDisplay().id)||screen.getPrimaryDisplay()).workArea;
    if(phase==='resize'){check(!w.isMaximized(),'First launch is not maximized');w.setBounds({x:area.x+40,y:area.y+30,width:960,height:700});await new Promise(r=>setTimeout(r,800));app.quit();return}
    const shownMaximized=w.isMaximized(),normal=w.getNormalBounds();
    check(shownMaximized,'Window is already maximized when it first appears');
    check(normal.width===960&&normal.height===700,'Normal size restored for un-maximizing: '+JSON.stringify(normal));
    console.log('PASS-PHASE');
    // Keep the first-show assertions above synchronous, but do not quit from
    // inside macOS' native show() callback while startup is still loading.
    if(w.webContents.isLoadingMainFrame())await new Promise(resolve=>w.webContents.once('did-finish-load',resolve));
    setImmediate(()=>app.quit());
  });
});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
