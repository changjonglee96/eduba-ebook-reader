const {app,screen,Menu}=require('electron');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-window-'));
process.env.FOLIO_TEST_DATA=path.join(root,'data');
fs.mkdirSync(path.join(root,'data','books'),{recursive:true});
fs.writeFileSync(path.join(root,'data','books','test.md'),'# Window test\n\nText remains selectable.');
fs.writeFileSync(path.join(root,'data','library.json'),JSON.stringify({books:[{id:'window',title:'Window title',author:'Author',format:'md',fileName:'test.md',settings:{},addedAt:1,lastOpenedAt:0,position:''}],annotations:[],preferences:{libraryView:'grid',locale:'en'}}));
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const timeout=setTimeout(()=>app.exit(1),60000);
app.on('will-quit',()=>{clearTimeout(timeout);fs.rmSync(root,{recursive:true,force:true})});
app.on('browser-window-created',(_event,w)=>{
 w.hide();w.webContents.setBackgroundThrottling(false);
 w.webContents.once('did-finish-load',async()=>{try{
  check(w.isMovable()&&w.isResizable()&&w.isMaximizable()&&w.isFullScreenable(),'Native window capabilities');
  // Keep this test isolated from the user's real cursor/focus. This tests the
  // hover IPC and controller, not OS mouse delivery or native double-click.
  let cursor={x:-99999,y:-99999};screen.getCursorScreenPoint=()=>cursor;
  w.isFocused=()=>true;w.isVisible=()=>true;
  const run=source=>w.webContents.executeJavaScript(source);
  await run(`(${inspect.toString()})()`);
  // The Reader only auto-hides its controls in a focused, visible document (5 s idle,
  // see App inactivity effect). This window is hidden, so present it as focused/visible.
  await run(`Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});Document.prototype.hasFocus=()=>true;void 0`);
  const hidden=()=>run(`document.querySelector('.reader-top').classList.contains('toolbar-hidden')`);
  const untilHidden=async()=>{const start=Date.now();while(Date.now()-start<8000){if(await hidden())return Date.now()-start;await wait(100)}return -1};
  const before=await run(`JSON.stringify(document.querySelector('.book-stage').getBoundingClientRect().toJSON())`);
  const idle=await untilHidden();
  check(idle>=4500,'Idle hides toolbar after five seconds, not earlier: '+idle+'ms');
  check(await run(`getComputedStyle(document.querySelector('.reader-top')).webkitAppRegion==='no-drag'`),'Hidden toolbar has no native drag region');
  const bounds=w.getContentBounds();cursor={x:bounds.x+bounds.width/2,y:bounds.y+20};await wait(300);
  check(await run(`!document.querySelector('.reader-top').classList.contains('toolbar-hidden')`),'Native cursor at top reveals toolbar');
  await wait(5600);
  check(!await hidden(),'Native hover prevents auto-hide');
  await run(`document.querySelector('[title="Reading Settings"]').click()`);await wait(100);
  await run(`document.querySelector('[title="Hide Reading Controls"]').click()`);await wait(350);
  check(await run(`document.querySelector('.reader-top').classList.contains('toolbar-hidden')&&!document.querySelector('.settings-panel[aria-hidden="false"]')`),'Dismiss button closes group without immediately reopening');
  cursor={x:bounds.x+300,y:bounds.y+300};await wait(250);cursor={x:bounds.x+300,y:bounds.y+20};await wait(300);
  cursor={x:bounds.x+300,y:bounds.y+300};check(await untilHidden()>=0,'Auto-hide restarts after leaving native region');
  const after=await run(`JSON.stringify(document.querySelector('.book-stage').getBoundingClientRect().toJSON())`);check(before===after,'Toolbar visibility does not change reader geometry: '+before+' -> '+after+' zoom='+w.webContents.getZoomFactor()+' content='+JSON.stringify(w.getContentBounds())+' '+await run(`JSON.stringify({width:innerWidth,scroll:scrollX,app:document.querySelector('.app').scrollLeft,reader:document.querySelector('.reader-layer').getBoundingClientRect().toJSON(),area:document.querySelector('.reading-area').getBoundingClientRect().toJSON(),focused:document.activeElement?.outerHTML?.slice(0,180)})`));
  w.webContents.debugger.attach('1.3');
  const doubleClick=async point=>{for(const clickCount of [1,2]){await w.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount,...point});await w.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount,...point})}};
  await run(`getSelection().removeAllRanges()`);
  await doubleClick(await run(`({x:innerWidth/2,y:innerHeight-2})`));
  check(await run(`getSelection().toString()===''`),'Background double-click does not select the document');
  await run(`document.querySelector('[title="Hide Reading Controls"]').click()`);await wait(600);
  await doubleClick(await run(`(()=>{const s=document.querySelector('.book-stage').getBoundingClientRect();return {x:s.left+5,y:s.top+80}})()`));
  check(await run(`getSelection().toString()===''`),'Paper padding double-click does not select the document');
  await doubleClick(await run(`(()=>{const p=document.querySelector('.prose p'),r=document.createRange();r.setStart(p.firstChild,0);r.setEnd(p.firstChild,1);const b=r.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}})()`));
  check(await run(`getSelection().toString()==='Text'`),'Text double-click still selects the word');
  await run(`getSelection().removeAllRanges()`);w.webContents.debugger.detach();
  // Cmd +/-/0 step the reading font size (menu items, as the shortcuts would).
  const menuItem=accelerator=>Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items||[]).find(item=>item.accelerator===accelerator);
  const fontSize=async()=>{const settings=(await run(`window.reader.load()`)).books[0].settings;return settings.layoutByMode[settings.mode].fontSize};
  const base=await fontSize();menuItem('CmdOrCtrl+Plus').click(undefined,w);await wait(300);check(await fontSize()===base+1,'Cmd+Plus enlarges text by one step');
  menuItem('CmdOrCtrl+-').click(undefined,w);menuItem('CmdOrCtrl+-').click(undefined,w);await wait(300);check(await fontSize()===base-1,'Cmd+Minus shrinks text by one step');
  menuItem('CmdOrCtrl+0').click(undefined,w);await wait(300);check(await fontSize()===23,'Cmd+0 restores the default size');
  check(menuItem('CmdOrCtrl+=')&&!menuItem('CmdOrCtrl+=').visible,'Cmd+= also works (hidden alias)');
  // Cmd+W: Window ▸ Close Book returns from the Reader to the Library (real menu item, not a DOM click).
  const closeBook=Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items||[]).find(item=>item.accelerator==='CmdOrCtrl+W');check(closeBook,'Close Book menu item with Cmd+W');
  closeBook.click(undefined,w);await wait(1100);check(await run(`!document.querySelector('.reader-layer')`),'Cmd+W closes the book');
  check(await run(`!document.querySelector('.book-flight')&&getComputedStyle(document.querySelector('.library-top')).visibility==='visible'&&getComputedStyle(document.querySelector('.library-top')).webkitAppRegion==='drag'`),'Library drag region restored after closing transition');
  // Tabs from the keyboard: Cmd+T opens one, Cmd+1/2 switch, Cmd+W in the Library closes the tab (not the window).
  menuItem('CmdOrCtrl+T').click(undefined,w);await wait(300);check(await run(`document.querySelectorAll('.library-layer .tab-strip .tab').length===2&&document.querySelectorAll('.tab-strip .tab')[1].classList.contains('active')`),'Cmd+T opens and shows a new tab');
  menuItem('CmdOrCtrl+1').click(undefined,w);await wait(200);check(await run(`document.querySelectorAll('.library-layer .tab-strip .tab')[0].classList.contains('active')`),'Cmd+1 shows the first tab');
  menuItem('CmdOrCtrl+2').click(undefined,w);await wait(200);check(await run(`document.querySelectorAll('.library-layer .tab-strip .tab')[1].classList.contains('active')`),'Cmd+2 shows the second tab');
  closeBook.click(undefined,w);await wait(300);check(!w.isDestroyed()&&await run(`!document.querySelector('.tab-strip')`),'Cmd+W in the Library closes the tab first');
  closeBook.click(undefined,w);for(let n=0;n<40&&!w.isDestroyed();n++)await wait(50);check(w.isDestroyed(),'Cmd+W in the Library closes the window');
  console.log('PASS: native window capabilities; computed drag/no-drag regions; control hit testing; opening/closing overlays; native hover IPC, idle/dismiss behavior; stable reader geometry; Cmd+W closes the book, then the tab, then the window; Cmd+T / Cmd+1-9 tabs; Cmd +/-/0 text size');
  app.quit();
 }catch(e){console.error(e);app.exit(1)}});
});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
async function inspect(){
 const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 for(let n=0;n<100&&!document.querySelector('[data-book-cover]');n++)await wait(50);
 const inspectHeader=selector=>{
  const header=document.querySelector(selector),style=getComputedStyle(header);
  check(style.webkitAppRegion==='drag',selector+' drag');check(style.userSelect==='none',selector+' nonselectable title');
  for(const control of header.querySelectorAll('button,input,select')){
   check(getComputedStyle(control).webkitAppRegion==='no-drag','Control no-drag');const r=control.getBoundingClientRect();
   check(control.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'Control not obscured by overlay');
  }
 };
 inspectHeader('.library-top');document.querySelector('[data-book-cover]').click();
 for(let n=0;n<100&&(!document.querySelector('.prose')||document.querySelector('.book-flight'));n++)await wait(50);
 inspectHeader('.reader-top');check(getComputedStyle(document.querySelector('.reader-top')).position==='absolute','Overlay retained');
 check(getComputedStyle(document.querySelector('.library-top')).visibility==='hidden','Inactive Library drag region removed');
 const title=document.querySelector('.reader-title'),r=title.getBoundingClientRect();check(title.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'Title unobstructed');
 const header=document.querySelector('.reader-top');header.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:400,clientY:40}));header.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:450,clientY:40}));header.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
 check(!header.classList.contains('toolbar-hidden'),'No DOM background handlers hide toolbar during drag/double-click');
}
