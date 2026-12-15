const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=process.env.EDUBA_BOUNDARY_TEST_ROOT;
app.setPath('userData',path.join(root,'profile'));
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 try{
  await window.loadURL('data:text/html,<html><head></head><body><div id="reader" style="width:800px;height:600px"></div></body></html>');
  await window.webContents.executeJavaScript(fs.readFileSync(path.join(root,'probe.js'),'utf8'));
  const payload=fs.readFileSync(path.join(root,'fixture.epub')).toString('base64');
  console.log(await window.webContents.executeJavaScript('('+run.toString()+')('+JSON.stringify(payload)+')'));
  app.quit();
 }catch(error){console.error(error);app.exit(1)}
});
async function run(payload){
 const check=(value,message)=>{if(!value)throw Error(message)};
 const frame=()=>new Promise(requestAnimationFrame);
 const book=BoundaryProbe.ePub(Uint8Array.from(atob(payload),char=>char.charCodeAt(0)).buffer);
 await book.ready;
 const rendition=book.renderTo(document.querySelector('#reader'),{width:800,height:600,manager:'continuous',flow:'scrolled-continuous',spread:'none'});
 let loader;
 try{
  await rendition.display('a.xhtml');
  const manager=rendition.manager,source=manager.container;
  const first=manager.views.first();
  await first.contents.document.fonts.ready;
  first.expand();
  await manager.q.enqueue(()=>{});
  check(!manager.views.all().some(view=>view.section.index===1),'Next chapter starts unloaded');
  const scrolled=new Promise(resolve=>source.addEventListener('scroll',resolve,{once:true}));
  manager.scrollTo(0,source.scrollHeight-source.clientHeight,true);
  await scrolled;
  await manager.q.enqueue(()=>{});
  const previousHeight=source.scrollHeight;
  const doc=first.contents.document;
  const wheel=()=>doc.dispatchEvent(new doc.defaultView.WheelEvent('wheel',{deltaY:300,bubbles:true}));
  wheel();
  await frame();
  await frame();
  check(source.scrollHeight===previousHeight&&!manager.views.all().some(view=>view.section.index===1),'Silent end scroll reproduces unloaded chapter with no further scroll event');
  loader=BoundaryProbe.continuousBoundaryLoader(manager,error=>{throw error});
  doc.addEventListener('wheel',loader.wheel,{passive:true});
  wheel();wheel();wheel();
  await frame();
  await manager.q.enqueue(()=>{});
  for(let i=0;i<100&&!manager.views.all().some(view=>view.section.index===1&&view.displayed);i++)await frame();
  check(source.scrollHeight>previousHeight,'Boundary wheel loads the following chapter');
  check(manager.views.all().filter(view=>view.section.index===1).length===1,'Repeated wheels do not duplicate chapters');
  source.scrollTop+=300;
  await frame();
  const next=manager.views.all().find(view=>view.section.index===1);
  const rect=next.iframe.getBoundingClientRect(),viewport=source.getBoundingClientRect();
  check(rect.top<viewport.bottom&&rect.bottom>viewport.top,'Following chapter can scroll into the viewport');
  loader.destroy();
  wheel();
  await frame();
  return 'PASS: continuous silent-edge reproduction, wheel-driven next chapter load, duplicate prevention and cleanup';
 }finally{
  loader?.destroy();
  rendition.destroy();book.destroy();
 }
}
