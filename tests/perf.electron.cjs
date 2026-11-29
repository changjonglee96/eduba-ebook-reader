// Performance benchmark: a 300-book Library with covers, a long Markdown book and a long EPUB.
// Writes metrics as JSON to EDUBA_PERF_OUT. Run through tests/perf.test.mjs.
const {app}=require('electron');const fs=require('node:fs');const path=require('node:path');
const root=process.env.EDUBA_PERF_ROOT;const data=path.join(root,'data');
process.env.FOLIO_TEST_DATA=data;
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const writes={count:0};
const timeout=setTimeout(()=>app.exit(1),240000);
app.on('will-quit',()=>clearTimeout(timeout));
// Count every completed library.json write (temp file renamed over it).
const rename=fs.promises.rename;fs.promises.rename=async(a,b)=>{const r=await rename(a,b);if(String(b).endsWith('library.json'))writes.count++;return r};
require(path.join(process.cwd(),'dist-electron/main.cjs'));
const started=Date.now();
app.on('browser-window-created',(_event,w)=>{
  w.hide();w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load',async()=>{try{
    const js=source=>w.webContents.executeJavaScript(source);
    const until=async(source,label,limit=60000)=>{const t=Date.now();while(Date.now()-t<limit){if(await js(source))return Date.now()-t;await new Promise(r=>setTimeout(r,20))}throw Error(label)};
    const m={};
    await until(`document.querySelectorAll('[data-book-cover]').length===302`,'Library');m.startupToLibraryMs=Date.now()-started;
    // 1. Burst of 200 book saves (e.g. slider drag / scrolling) against a 300-cover Library.
    writes.count=0;m.saveBurstMs=await js(`(async()=>{const s=await window.reader.load();const b=s.books.find(b=>b.id==='b5');const t=performance.now();await Promise.all(Array.from({length:200},(_,i)=>window.reader.saveBook({...b,position:'p'+i})));return Math.round(performance.now()-t)})()`);
    m.saveBurstFileWrites=writes.count;
    // 2. Open the long Markdown book (Scroll mode default).
    let t=Date.now();await js(`document.querySelector('[data-book-cover="long-md"]').click()`);
    await until(`!!document.querySelector('.prose h1')&&!document.querySelector('.book-flight')`,'MD open');m.openMarkdownMs=Date.now()-t;
    await new Promise(r=>setTimeout(r,500));
    // 3. Scroll reading: 120 scroll steps, each producing a position update.
    writes.count=0;
    m.scroll120StepsMs=await js(`(async()=>{const v=document.querySelector('.prose-scroll');const frame=()=>new Promise(r=>requestAnimationFrame(()=>r()));const t=performance.now();for(let i=0;i<120;i++){v.scrollTop+=400;v.dispatchEvent(new Event('scroll'));await frame()}return Math.round(performance.now()-t)})()`);
    await new Promise(r=>setTimeout(r,1500));m.scrollFileWrites=writes.count;
    // 4. Font-size slider drag: 40 input events, one per frame.
    await js(`document.querySelector('.reader-actions [title="Reading Settings"]').click()`);await until(`!!document.querySelector('.settings-panel[aria-hidden="false"]')`,'Settings');
    if(process.env.EDUBA_PERF_PROFILE){w.webContents.debugger.attach('1.3');await w.webContents.debugger.sendCommand('Profiler.enable');await w.webContents.debugger.sendCommand('Profiler.start')}
    writes.count=0;
    m.slider40StepsMs=await js(`(async()=>{const input=document.querySelector('input[aria-label="Font Size"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;const frame=()=>new Promise(r=>requestAnimationFrame(()=>r()));const t=performance.now();for(let i=0;i<40;i++){set.call(input,String(16+(i%14)));input.dispatchEvent(new Event('input',{bubbles:true}));await frame()}return Math.round(performance.now()-t)})()`);
    if(process.env.EDUBA_PERF_PROFILE){const {profile}=await w.webContents.debugger.sendCommand('Profiler.stop');fs.writeFileSync(process.env.EDUBA_PERF_PROFILE,JSON.stringify(profile));w.webContents.debugger.detach()}
    await new Promise(r=>setTimeout(r,1500));m.sliderFileWrites=writes.count;
    await js(`document.querySelector('.settings-panel .panel-head button').click()`);
    m.rendererHeapMB=Math.round(await js(`performance.memory?performance.memory.usedJSHeapSize/1048576:0`));
    await js(`document.querySelector('.back').click()`);await until(`!document.querySelector('.reader-layer')`,'Back');
    // 5. Open the long EPUB until text is laid out.
    t=Date.now();await js(`document.querySelector('[data-book-cover="long-epub"]').click()`);
    await until(`[...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentDocument?.body?.textContent.includes('Chapter 1'))&&!document.querySelector('.book-flight')`,'EPUB open');m.openEpubMs=Date.now()-t;
    await new Promise(r=>setTimeout(r,1200));m.libraryJsonKB=Math.round(fs.statSync(path.join(data,'library.json')).size/1024);
    fs.writeFileSync(process.env.EDUBA_PERF_OUT,JSON.stringify(m));app.quit();
  }catch(e){console.error(e);app.exit(1)}});
});
