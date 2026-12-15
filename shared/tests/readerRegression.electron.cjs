const {app}=require('electron');const path=require('node:path');
const root=process.env.EDUBA_REGRESSION_ROOT;process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
app.on('browser-window-created',(_event,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.on('console-message',(_event,_level,text)=>{if(text.startsWith('CHECK:'))console.log(text);if(process.env.EDUBA_REGRESSION_PHASE==='fit-info'&&text==='CHECK: fit-small')w.setSize(1000,760);if(process.env.EDUBA_REGRESSION_PHASE==='fit-info'&&text==='CHECK: fit-large')w.setSize(1300,900);if(process.env.EDUBA_REGRESSION_PHASE==='file-open'&&text==='CHECK: file-open-first')app.emit('open-file',{preventDefault(){}},path.join(root,'data','books','open-target.txt'));if(process.env.EDUBA_REGRESSION_PHASE==='file-open'&&text==='CHECK: file-open-second')app.emit('open-file',{preventDefault(){}},path.join(root,'data','books','UPPER.EPUB'))});w.webContents.once('did-finish-load',async()=>{try{
 const phase=process.env.EDUBA_REGRESSION_PHASE;
 if(phase.startsWith('covers')){w.setSize(1000,750);w.webContents.debugger.attach('1.3');await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1000,height:750,deviceScaleFactor:2,mobile:false});if(phase==='covers-reduced')await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});}
 if(phase==='toc-restart')w.setSize(1100,800);
 if(phase==='finished')w.setSize(900,750);
 if(phase==='finished-reduced'){w.webContents.debugger.attach('1.3');await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})}
 console.log(await w.webContents.executeJavaScript(`(${run.toString()})(${JSON.stringify(phase)})`));app.quit();
}catch(error){console.error(error);app.exit(1)}})});
require(path.join(process.cwd(),'dist-electron/main.cjs'));if(process.env.EDUBA_REGRESSION_PHASE==='file-open')process.nextTick(()=>app.emit('open-file',{preventDefault(){}},path.join(root,'data','books','mdtoc.md')));
async function run(phase){
 const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const until=async(fn,msg)=>{for(let i=0;i<150;i++){if(await fn())return;await wait(60)}throw Error(msg)};
 const click=selector=>{const el=document.querySelector(selector);check(el,'Missing '+selector);el.click()};
 const tocLabels=async()=>{
   // Inspect navigation labels only. Disclosure buttons are separate actions.
   const toggle=document.querySelector('.toc-toggle-all[title="Expand all entries"]');
   if(toggle){
     toggle.click();
     await until(()=>!document.querySelector('.toc-disclosure[aria-expanded="false"]'),'Expand nested TOC');
   }
   return [...document.querySelectorAll('.toc-row button:last-child')];
 };
 const ready=async()=>{await until(()=>!document.querySelector('.book-flight')&&document.querySelector('.book-stage'),'Reader ready')};
 const back=async()=>{click('.back');await until(()=>!document.querySelector('.reader-layer'),'Library restored')};
 const open=async(id)=>{click(`[data-book-cover="${id}"]`);await ready()};
 await until(()=>document.querySelector('[data-book-cover]'),'Library ready');
 if(phase==='finished'||phase==='finished-restart'||phase==='finished-reduced'){
  const cover=()=>document.querySelector('[data-book-cover="cover0"]');
  const item=()=>cover().closest('.book-card,.book-row');
  const status=()=>item().querySelector('.reading-status');
  const settings=()=>item().querySelector('[aria-label="Book Settings"]').click();
  if(phase==='finished-reduced'){
   // Await the startup store handshake; emulation can expose the first paint before it arrives.
   await new Promise(resolve=>{const off=window.reader.onSyncUpdate(payload=>{if(payload.store){off();resolve()}})});
   await new Promise(requestAnimationFrame);
   const before=status().getAttribute('aria-pressed');status().click();await until(()=>status().getAttribute('aria-pressed')!==before,'Reduced-motion toggle').catch(async error=>{console.log('CHECK: completion diagnostics '+JSON.stringify({before,after:status().getAttribute('aria-pressed'),stored:(await window.reader.load()).books.find(b=>b.id==='cover0')?.finished,errors:document.querySelector('.error')?.textContent}));throw error});
   check([...status().children].every(span=>getComputedStyle(span).transitionDuration.split(',').every(value=>parseFloat(value)===0)),'Reduced motion has no delayed text animation');return 'PASS: reduced-motion reading status';
  }
  const animatedToggle=async()=>{
   const button=status(),width=button.getBoundingClientRect().width,texts=[...button.children].map(span=>span.textContent),expected=button.getAttribute('aria-pressed')==='true'?'false':'true';
   const snapshot=new Promise(resolve=>{const off=window.reader.onSyncUpdate(payload=>{if(payload.store){off();resolve()}})});
   button.click();await snapshot;
   const end=performance.now()+380;while(performance.now()<end){await new Promise(requestAnimationFrame);const labels=[...button.children];
    check(button.getAttribute('aria-pressed')===expected,'Late sync snapshot never reverts the local toggle');
    check(labels.filter(span=>getComputedStyle(span).visibility==='visible'&&Number(getComputedStyle(span).opacity)>.01).length<=1,'No overlapping glyphs during status transition');
    check(labels.every((span,index)=>span.textContent===texts[index]),'Outgoing text never changes mid-animation');check(Math.abs(button.getBoundingClientRect().width-width)<.1,'Label width stays fixed');
   }
  };

  if(phase==='finished-restart'){check(cover().classList.contains('cover-finished'),'Completion survives restart');check((await window.reader.load()).books.find(b=>b.id==='cover0').finished,'Stored completion after restart');return 'PASS: completed book restored after restart'}
  await animatedToggle();await until(()=>status().getAttribute('aria-pressed')==='true','Grid status marks finished');
  check(!document.querySelector('.reader-layer'),'Status toggle never opens the book');
  await until(()=>getComputedStyle(status().querySelector('.status-finished')).opacity==='1','Finished label animates in');
  check(parseFloat(getComputedStyle(status().querySelector('span')).transitionDuration)>0,'Status has a transition');
  await animatedToggle();await until(()=>status().getAttribute('aria-pressed')==='false','Second click marks reading');check(status().querySelector('.status-ongoing').textContent==='Reading','Unmark returns to Reading');
  status().click();status().click();check(status().getAttribute('aria-pressed')==='false','Rapid toggles use current book state');
  settings();await until(()=>document.querySelector('.book-finished-toggle'),'Book completion setting');click('.book-finished-toggle');
  await until(()=>document.querySelector('.book-finished-toggle[aria-pressed="true"]:not(:disabled)'),'Settings action remains usable');
  check((await window.reader.load()).books.find(b=>b.id==='cover0').finished,'Completion persisted');
  await until(()=>cover().classList.contains('cover-finished')&&getComputedStyle(cover().querySelector('img')).filter==='brightness(0.78)','Grid cover dimmed');
  click('.book-details-panel .panel-head button');document.querySelectorAll('.view-toggle button')[1].click();
  await until(()=>cover()?.closest('.book-row'),'List view');check(status().getBoundingClientRect().width>0,'Status stays visible at minimum window width');
  await until(()=>item().classList.contains('book-finished')&&getComputedStyle(item()).filter==='brightness(0.84)','Whole finished row darkened');
  check(getComputedStyle(cover().querySelector('img')).filter==='none','List cover is not dimmed twice');
  status().click();await until(()=>!item().classList.contains('book-finished')&&status().querySelector('.status-ongoing').textContent==='Reading','List status restores Reading and normal row');
  status().click();await until(()=>status().getAttribute('aria-pressed')==='true','List status marks finished');
  settings();await until(()=>document.querySelector('.book-finished-toggle'),'List completion setting');click('.book-finished-toggle');
  await until(()=>document.querySelector('.book-finished-toggle[aria-pressed="false"]:not(:disabled)'),'Settings unmarks finished');
  check(!(await window.reader.load()).books.find(b=>b.id==='cover0').finished,'Unmark persisted');
  click('.book-finished-toggle');await until(()=>document.querySelector('.book-finished-toggle[aria-pressed="true"]:not(:disabled)'),'Leave completed for restart');
  click('.book-details-panel .panel-head button');document.querySelectorAll('.view-toggle button')[0].click();return 'PASS: grid/list status toggles + animated labels, whole-row dimming, settings compatibility';
 }
 if(phase==='reading-click'){
  const gesture=(el,win=window,drag=false)=>{const r=el.getBoundingClientRect(),x=r.left+Math.min(15,r.width/2),y=r.top+Math.min(15,r.height/2);el.dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,clientX:x,clientY:y}));if(drag)el.dispatchEvent(new win.PointerEvent('pointermove',{bubbles:true,button:0,isPrimary:true,clientX:x+20,clientY:y}));el.dispatchEvent(new win.PointerEvent('pointerup',{bubbles:true,button:0,isPrimary:true,clientX:x,clientY:y}));el.dispatchEvent(new win.MouseEvent('click',{bubbles:true,cancelable:true,button:0,detail:1,clientX:x,clientY:y}))};
  const opened=()=>!document.querySelector('.reader-top').classList.contains('toolbar-hidden');
  const margin=()=>gesture(document.querySelector('.reading-area'));
  const reveal=async()=>{if(!opened())margin();await until(()=>opened()&&document.querySelector('.settings-panel.panel-visible'),'Margin opens controls')};
  for(const id of ['mdtoc','toc3','clickpdf']){
   await open(id);
   for(const [mode,label] of [['single','Single Page'],['spread','Two Pages'],['scroll','Scroll']]){
    if(!document.querySelector('.settings-panel.panel-visible'))click('.reader-actions [title="Reading Settings"]');
    await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings open');click('.settings-panel button[title="'+label+'"]');
    await until(()=>document.querySelector('.tab-reader.active .book-stage.mode-'+mode),'Mode ready');
    if(id==='toc3')await until(()=>document.querySelector('.tab-reader.active iframe')?.contentDocument?.querySelector('p'),'EPUB document ready');
    if(id==='clickpdf')await until(()=>document.querySelector('.tab-reader.active .pdf-text-layer span'),'PDF rendered');
    const frame=id==='toc3'?document.querySelector('.tab-reader.active iframe'):null,win=frame?.contentWindow||window,doc=win.document;
    const p=id==='toc3'?doc.querySelector('p'):document.querySelector(id==='clickpdf'?'.tab-reader.active .pdf-text-layer span':'.tab-reader.active .prose p');
    await reveal();const bounds=document.querySelector('.tab-reader.active .book-stage').getBoundingClientRect();
    gesture(p,win);await until(()=>!opened(),'Page click hides controls '+id+' '+mode);
    check(!document.querySelector('.settings-panel.panel-visible')&&!document.querySelector('.toc-panel.panel-visible'),'All reading controls close');
    const after=document.querySelector('.tab-reader.active .book-stage').getBoundingClientRect();check(bounds.width===after.width&&bounds.height===after.height,'Closing controls preserves book geometry');
    gesture(p,win);check(!opened(),'Page click never opens controls');
    await reveal();gesture(p,win,true);await until(()=>!opened(),'Selection drag dismisses controls');
    await reveal();const range=doc.createRange();range.selectNodeContents(p);win.getSelection().removeAllRanges();win.getSelection().addRange(range);
    await until(()=>!opened(),'Keyboard/programmatic text selection dismisses controls');check(!win.getSelection().isCollapsed,'Dismissing controls preserves text selection');win.getSelection().removeAllRanges();
    await reveal();let followed=false;const link=doc.createElement('a');link.href='https://example.invalid/reading-test';link.textContent='Link';link.addEventListener('click',e=>{e.preventDefault();followed=true});p.appendChild(link);gesture(link,win);await until(()=>!opened(),'Link interaction dismisses controls');check(followed,'Link action still executes');link.remove();
    if(mode==='scroll'){
     await reveal();const source=document.querySelector('.tab-reader.active .epub-container,.tab-reader.active .prose-scroll,.tab-reader.active .pdf-scroll');
     p.dispatchEvent(new win.WheelEvent('wheel',{bubbles:true,deltaY:80}));source?.scrollBy({top:80,behavior:'instant'});await wait(150);check(opened(),'Ordinary wheel/scroll leaves controls open');
     const track=document.querySelector('.tab-reader.active .overlay-scroll-track');if(track){gesture(track);await until(()=>!opened(),'Scrollbar operation dismisses controls')}
    }
   }
   if(id==='mdtoc'){
    await reveal();click('.reader-actions [title="Open in Edit Mode"]');await until(()=>document.querySelector('.inline-markdown-editor'),'Markdown editing');
    gesture(document.querySelector('.tab-reader.active .prose p'));await until(()=>!opened(),'Editor interaction dismisses reading controls');
    document.querySelector('.reader-edit-slot button:last-child').click();await until(()=>!document.querySelector('.edit-mode'),'Return to Reader');
   }
   await back();
  }
  return 'PASS: body/selection/link/editor/scrollbar dismiss controls, plain scroll stays open; EPUB iframe/Markdown/PDF, all modes; no geometry shift';
 }
 if(phase==='tabs'){
  // Tabs keep each tab's book alive; switching is instant and keeps the same rendered document.
  await open('toc3');await until(()=>document.querySelector('.tab-reader.active .epub-host iframe')?.contentDocument?.body,'Book in tab 1');
  const firstFrame=document.querySelector('.tab-reader.active .epub-host'); // the React-owned host: same element = Reader not remounted
  click('.reader-left .new-tab');await until(()=>document.querySelectorAll('.library-layer .tab-strip .tab').length===2&&!document.querySelector('.reader-layer:not(.reader-parked)'),'New tab shows the Library').catch(e=>{throw Error(e.message+' tabs='+document.querySelectorAll('.tab-strip .tab').length+' layers='+[...document.querySelectorAll('.reader-layer')].map(l=>l.className).join('|'))});
  check(document.querySelector('.tab-reader:not(.active) .epub-host')===firstFrame,'Tab 1 Reader stays mounted while hidden');
  check(!document.querySelector('.library-top .new-tab'),'No new-tab button in the Library top bar (Cmd+T only)');
  await open('mdtoc');await until(()=>document.querySelector('.tab-reader.active .prose h1'),'Second book in tab 2');
  check(document.querySelectorAll('.tab-reader').length===2,'Two live Readers');
  await until(()=>!document.querySelector('.book-flight'),'Opening animation finished');await wait(300); // tab switches are ignored during the book-opening animation
  [...document.querySelectorAll('.reader-tab-strip .tab-title')][0].click();await until(()=>document.querySelector('.tab-reader.active .epub-host')===firstFrame&&firstFrame.querySelector('iframe')?.contentDocument?.body?.textContent.trim(),'Switch back to tab 1 without reloading').catch(e=>{const host=document.querySelector('.tab-reader.active .epub-host');throw Error(e.message+' same='+(host===firstFrame)+' readers='+document.querySelectorAll('.tab-reader').length+' activeKind='+(host?'epub':document.querySelector('.tab-reader.active .prose')?'md':'none')+' frames='+(host?.querySelectorAll('iframe').length)+' text='+(host?.querySelector('iframe')?.contentDocument?.body?.textContent.trim().length)+' flight='+!!document.querySelector('.book-flight')+' strip='+document.querySelectorAll('.reader-tab-strip .tab-title').length+' opening='+!!document.querySelector('.reader-opening'))});
  // The hidden tab's book (including epub.js iframes, which set inline visibility) must not show through.
  check([...document.querySelectorAll('.tab-reader:not(.active), .tab-reader:not(.active) *')].every(el=>getComputedStyle(el).visibility==='hidden'),'Hidden tab draws nothing');
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings open');
  check(document.querySelector('.settings-panel').getBoundingClientRect().top>=document.querySelector('.reader-tab-strip .tab-bar').getBoundingClientRect().bottom-1,'Side panel opens below the tab bar');
  click('.reader-actions [title="Reading Settings"]');await wait(100);
  check(document.querySelector('.reader-title strong').textContent==='toc3'&&[...document.querySelectorAll('.reader-tab-strip .tab-title')].map(b=>b.textContent).join('|')==='toc3|Markdown TOC','Toolbar and tab titles follow the shown tab');
  // Opening a book that is already open in another tab goes to that tab.
  click('.reader-left .new-tab');await until(()=>document.querySelectorAll('.library-layer .tab-strip .tab').length===3,'Third tab');await wait(100);
  document.querySelector('[data-book-cover="mdtoc"]').click();await until(()=>document.querySelector('.tab-reader.active .prose h1')&&document.querySelectorAll('.tab-reader').length===2,'Already-open book switches to its tab');
  // Close tabs with the x at their left end.
  [...document.querySelectorAll('.reader-tab-strip .tab')].find(tab=>!tab.querySelector('.tab-title').textContent.includes('toc3')&&!tab.querySelector('.tab-title').textContent.includes('Markdown')).querySelector('.tab-close').click();
  await until(()=>document.querySelectorAll('.reader-tab-strip .tab').length===2,'Empty tab closed');
  document.querySelector('.reader-tab-strip .tab.active .tab-close').click();await until(()=>!document.querySelector('.tab-strip')&&document.querySelectorAll('.tab-reader').length===1&&document.querySelector('.tab-reader.active .epub-host')===firstFrame,'Closing the shown tab shows its neighbour; one tab hides the bar');
  return 'PASS: tabs — new tab (+), separate books, instant keep-alive switching, already-open books, closing tabs';
 }
 if(phase==='annotation-order'){
  await open('toc3');
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings');
  document.querySelector('.settings-panel button[title="Single Page"]').click();
  await until(()=>document.querySelector('.book-stage.mode-single .epub-host[aria-busy="false"] iframe'),'Single ready');
  document.querySelector('.settings-panel .panel-head button').click();
  await wait(200);
  for(const index of [40,2,20]){
   const frame=document.querySelector('.tab-reader.active iframe'),doc=frame.contentDocument;
   const paragraph=doc.querySelectorAll('p')[index],range=doc.createRange();
   range.setStart(paragraph.firstChild,0);range.setEnd(paragraph.lastChild,paragraph.lastChild.length);
   const selection=frame.contentWindow.getSelection();selection.removeAllRanges();selection.addRange(range);
   paragraph.dispatchEvent(new frame.contentWindow.MouseEvent('mouseup',{bubbles:true,button:0,clientX:250,clientY:180}));
   await until(()=>document.querySelector('.reader-context .context-colors button'), 'Selection menu for paragraph '+index+' (selected '+selection.toString().length+' characters)');
   document.querySelector('.reader-context .context-colors button').click();
   await until(async()=>(await window.reader.load()).annotations.length>=[40,2,20].indexOf(index)+1,'Annotation saved');
  }
  click('.reader-actions [title="Highlights and Notes"]');
  await until(()=>document.querySelectorAll('.notes-panel .note-quote').length===3,'Highlights').catch(async error=>{console.log('CHECK: annotations '+JSON.stringify((await window.reader.load()).annotations.map(a=>({anchor:a.anchor,quote:a.quote.slice(0,12)}))));throw error});
  const labels=[...document.querySelectorAll('.note-quote')].map(el=>el.textContent.match(/문단 (\d+)/)?.[1]);
  check(JSON.stringify(labels)===JSON.stringify(['2','20','40']),'Highlights follow reading order '+JSON.stringify(labels));
  document.querySelectorAll('.note-quote')[2].click();
  await until(()=>document.querySelector('.note-card.active .note-quote')?.textContent.includes('문단 40.'),'Selected last highlight');
  await wait(300);
  const frame=document.querySelector('.tab-reader.active iframe');
  const before=(await window.reader.load()).books.find(b=>b.id==='toc3').position;
  frame.contentDocument.body.dispatchEvent(new frame.contentWindow.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
  await until(async()=>(await window.reader.load()).books.find(b=>b.id==='toc3').position!==before,'Body arrow advances a page with a highlight active');
  check(document.querySelector('.note-card.active .note-quote')?.textContent.includes('문단 40.'),'Body key does not select a different highlight');
  return 'PASS: highlight reading order and page keys after selecting a highlight';
 }
 if(phase==='page-turns'){
  await open('toc3');
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings');
  document.querySelector('.settings-panel button[title="Single Page"]').click();
  await until(()=>document.querySelector('.book-stage.mode-single .epub-host[aria-busy="false"] iframe'),'Single ready');
  const input=document.querySelector('input[aria-label="Content Width"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'521');
  input.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(400);
  document.querySelector('.settings-panel .panel-head button').click();
  let reached=false;
  for(let turn=0;turn<180;turn++){
   const frame=document.querySelector('.tab-reader.active iframe');
   const title=frame?.contentDocument?.querySelector('h1')?.textContent;
   if(title==='Chapter 3'){reached=true;break}
   const before=(await window.reader.load()).books.find(b=>b.id==='toc3').position;
   window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
   await wait(120);
   const after=(await window.reader.load()).books.find(b=>b.id==='toc3').position;
   if(before===after){
    console.log('CHECK: stalled '+JSON.stringify({turn,title,position:before,container:document.querySelector('.epub-container')?.outerHTML.slice(0,250)}));
    await wait(200);
    const retry=(await window.reader.load()).books.find(b=>b.id==='toc3').position;
    check(before!==retry,'Single page must advance');
   }
  }
  check(reached,'Repeated turns cross chapter boundaries');
  return 'PASS: Single page repeated forward navigation across chapter boundaries';
 }
 if(phase==='defaults'){
  // Text settings are per reading mode; "Set as Default" applies one mode's values to every book, that mode only.
  const store=()=>window.reader.load(),slider=label=>document.querySelector(`input[aria-label="${label}"]`);
  const setSlider=(label,value)=>{const input=slider(label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(value));input.dispatchEvent(new Event('input',{bubbles:true}))};
  await open('toc3');await until(()=>document.querySelector('.epub-host iframe'),'Book open');
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.set-default'),'Set-as-default button');
  check(document.querySelector('.book-stage').classList.contains('mode-scroll'),'Starts in Scroll');
  // Earlier phases may have changed this book's Scroll settings; adopting them as the default makes the view match it.
  if(!document.querySelector('.set-default').disabled){document.querySelector('.set-default').click();await until(()=>document.querySelector('.set-default').disabled,'Adopted as default')}
  check(document.querySelector('.set-default').disabled,'Disabled while the view matches its default');
  click('.theme-chip.dark');
  document.querySelectorAll('.backdrop-choice button')[1].click();
  await until(()=>!document.querySelector('.set-default').disabled,'Appearance alone enables Set as Default');
  setSlider('Font Size',27);setSlider('Line Height',2);await until(()=>!document.querySelector('.set-default').disabled,'Enabled once the view differs');
  document.querySelector('.set-default').click();await until(async()=>(await store()).preferences.readerDefaults?.scroll?.fontSize===27,'Scroll default saved');
  const savedDefaults=(await store()).preferences.readerDefaults;
  check(savedDefaults.theme==='dark'&&savedDefaults.backdrop==='black','Theme and backdrop saved with default');
  await until(async()=>(await store()).books.every(b=>b.settings.theme==='dark'&&b.settings.backdrop==='black'),'Defaults apply appearance to current books');
  check(savedDefaults.scroll.lineHeight===2,'Default holds every changed value');
  await until(async()=>(await store()).books.every(b=>b.settings.layoutByMode.scroll.fontSize===27&&b.settings.layoutByMode.scroll.lineHeight===2),'Every book uses the new Scroll default');
  let books=(await store()).books;
  check(books.every(b=>b.settings.layoutByMode.single.fontSize!==27&&b.settings.layoutByMode.spread.fontSize!==27),'Single and Two Pages untouched');
  await until(()=>document.querySelector('.set-default').disabled,'Disabled again after saving');
  click('.settings-panel button[title="Single Page"]');await until(()=>document.querySelector('.book-stage.mode-single'),'Single Page');
  check(Number(slider('Font Size').value)!==27,'Single Page shows its own font size');
  setSlider('Font Size',20);await wait(300);books=(await store()).books;const toc3=books.find(b=>b.id==='toc3');
  check(toc3.settings.layoutByMode.single.fontSize===20&&toc3.settings.layoutByMode.scroll.fontSize===27,'Changing Single Page leaves Scroll alone');
  check(!document.querySelector('.set-default').disabled,'Single Page differs from its own default');
  click('.settings-panel button[title="Scroll"]');await until(()=>document.querySelector('.book-stage.mode-scroll'),'Back to Scroll');check(Number(slider('Font Size').value)===27,'Scroll kept 27');
  return 'PASS: per-mode text settings; Set as Default (enabled only when different) applies one mode to every book and leaves the others';
 }
 if(phase==='align'){
  // Justify must reach paragraphs whose publisher CSS or inline style says left; centred/right blocks stay.
  await open('align');const doc=()=>document.querySelector('.epub-host iframe')?.contentDocument;await until(()=>doc()?.getElementById('styled'),'Align book open');
  const align=id=>doc().defaultView.getComputedStyle(doc().getElementById(id)).textAlign;
  await until(()=>align('styled')==='justify','Stylesheet-left paragraph justified');
  check(align('inline')==='justify'&&align('centred')==='center'&&align('right')==='right','Inline-left justified; centred and right-aligned blocks untouched');
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel[aria-hidden="false"]'),'Settings');
  [...document.querySelectorAll('.settings-panel .segmented button')].find(b=>b.textContent==='Left').click();
  await until(()=>align('styled')==='start'||align('styled')==='left','Left alignment restored');check(align('centred')==='center','Centred block still centred');
  return 'PASS: justify overrides publisher left alignment (stylesheet and inline) without touching centred/right blocks; left restores';
 }
 if(phase==='merge'){
  // Overlapping highlights merge into one; the black backdrop applies behind any page theme.
  const notesOf=async id=>(await window.reader.load()).annotations.filter(a=>a.bookId===id);
  const highlight=async(para,from,to,color=0)=>{const doc=para.ownerDocument,walker=doc.createTreeWalker(para,NodeFilter.SHOW_TEXT),nodes=[];for(let n=walker.nextNode();n;n=walker.nextNode())nodes.push(n);
    const at=offset=>{for(const n of nodes){if(offset<=n.data.length)return [n,offset];offset-=n.data.length}return [nodes.at(-1),nodes.at(-1).data.length]};
    const range=doc.createRange();range.setStart(...at(from));range.setEnd(...at(to));const selection=doc.defaultView.getSelection();selection.removeAllRanges();selection.addRange(range);
    para.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:140,clientY:140}));await until(()=>document.querySelector('.reader-context .context-colors button'),'Highlight menu');
    document.querySelectorAll('.reader-context .context-colors button')[color].click();await until(()=>!document.querySelector('.reader-context'),'Highlight saved');await wait(150)};
  await open('toc3');await until(()=>document.querySelector('.epub-host iframe')?.contentDocument?.querySelector('p'),'EPUB open');
  const para=()=>[...document.querySelectorAll('.epub-host iframe')].flatMap(f=>[...f.contentDocument?.querySelectorAll('p')||[]]).find(p=>p.textContent.startsWith('문단 3.'));
  await until(()=>para(),'Paragraph');const text=para().textContent;
  await highlight(para(),0,8);check((await notesOf('toc3')).length===1,'First highlight');
  await highlight(para(),4,14,1);let notes=await notesOf('toc3');
  check(notes.length===1&&notes[0].quote===text.slice(0,14)&&notes[0].color==='#a9cfb2','Overlapping highlight merged into one (union, new colour): '+JSON.stringify(notes.map(n=>n.quote)));
  await highlight(para(),20,26);check((await notesOf('toc3')).length===2,'Separate highlight stays separate');
  await highlight(para(),10,22);notes=await notesOf('toc3');check(notes.length===1&&notes[0].quote===text.slice(0,26),'Highlight bridging two merges all three');
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.backdrop-choice'),'Backdrop choice');
  [...document.querySelectorAll('.backdrop-choice button')][1].click();await until(()=>document.querySelector('.reading-area.backdrop-black'),'Black backdrop applied');
  check(getComputedStyle(document.querySelector('.reading-area')).backgroundImage.includes('rgb(22, 23, 25)'),'Backdrop uses the dark background');
  check((await window.reader.load()).books.find(b=>b.id==='toc3').settings.backdrop==='black'&&(await window.reader.load()).books.find(b=>b.id==='toc3').settings.theme!=='dark','Saved separately from the page theme');
  // Two pages + black backdrop: the spine shading is a darker page colour, not see-through to the backdrop.
  click('.settings-panel button[title="Two Pages"]');await until(()=>document.querySelector('.book-stage.mode-spread'),'Spread mode');
  const spine=getComputedStyle(document.querySelector('.book-stage')).backgroundImage;check(spine.includes('linear-gradient')&&!/rgba\(0, 0, 0, 0\.1/.test(spine),'Spread spine is not transparent: '+spine);
  click('.settings-panel button[title="Scroll"]');await until(()=>document.querySelector('.book-stage.mode-scroll'),'Back to scroll');
  // White paper theme: pure white page, backdrop not white; sepia is gone.
  check(![...document.querySelectorAll('.theme-chip')].some(chip=>chip.classList.contains('sepia')),'Sepia theme removed');
  [...document.querySelectorAll('.theme-chip')].find(chip=>chip.classList.contains('white')).click();await until(()=>document.querySelector('.reading-area.theme-white'),'White theme applied');
  // The window-sized reading area takes focus for keyboard paging but never draws a focus ring at the app edge.
  document.querySelector('.reading-area').focus();check(['outlineStyle'].every(k=>getComputedStyle(document.querySelector('.reading-area'))[k]==='none'),'No focus ring around the reading area');
  [...document.querySelectorAll('.backdrop-choice button')][0].click();await until(()=>!document.querySelector('.reading-area.backdrop-black'),'Default backdrop restored');
  const area=getComputedStyle(document.querySelector('.reading-area'));check(area.getPropertyValue('--page').trim().toLowerCase()==='#ffffff'&&area.backgroundImage.includes('radial-gradient')&&!area.backgroundImage.includes('rgb(255, 255, 255)'),'White page on a non-white backdrop');
  click('.settings-panel .panel-head button');
  // Markdown: merging and highlights spanning inline markup render as marks.
  await back();await open('mdtoc');await until(()=>document.querySelector('.prose p'),'MD open');
  const mdPara=()=>document.querySelector('.prose p');const mdText=mdPara().textContent;
  await highlight(mdPara(),0,6);await highlight(mdPara(),3,12,2);notes=await notesOf('mdtoc');
  check(notes.length===1&&notes[0].quote===mdText.slice(0,12)&&document.querySelectorAll('.prose mark[data-annotation]').length>=1,'Markdown highlights merge and render');
  return 'PASS: overlapping highlights merge (EPUB and Markdown), black backdrop independent of page theme, opaque spread spine, white paper theme';
 }
 if(phase==='toc-current'){
  const toc=async()=>{if(!document.querySelector('.toc-panel[aria-hidden="false"]'))click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open')};
  const visit=async label=>{await toc();(await tocLabels()).find(b=>b.textContent===label).click();await wait(900);await toc()};
  const current=()=>document.querySelector('.toc-list button.current')?.textContent;
  await open('toc3');await until(()=>document.querySelector('.reader-left [title="Table of Contents"]'),'EPUB open');
  await visit('Section 2');await until(()=>current()==='Section 2','EPUB current TOC entry highlighted (nested level)').catch(e=>{throw Error(e.message+' got='+current()+' parent='+document.querySelector('.toc-list button.current-parent')?.textContent)});
  check(getComputedStyle(document.querySelector('.toc-list button.current')).fontWeight==='700','Current entry is bold');
  check(document.querySelector('.toc-list button.current-parent')?.textContent==='Chapter 2','Parent of the current entry is marked');
  await visit('Chapter 3');await until(()=>current()==='Chapter 3','EPUB current entry follows navigation');
  await back();await open('mdtoc');await until(()=>document.querySelector('.prose h1'),'MD open');
  await visit('세부');await until(()=>current()==='세부','Markdown current TOC entry highlighted').catch(async e=>{throw Error(e.message+' got='+current()+' pos='+(await window.reader.load()).books.find(b=>b.id==='mdtoc').position)});
  return 'PASS: current TOC entry (and its parents) marked for EPUB (nested) and Markdown, following navigation';
 }
 if(phase==='footnote'){
  // Publisher pattern without epub:type: <sup> number link -> back-linked note in a later chapter.
  await open('toc3');await until(()=>document.querySelector('.reader-left [title="Table of Contents"]'),'Reader open');
  const linkIn=id=>{for(const f of document.querySelectorAll('.epub-host iframe')){const el=f.contentDocument?.getElementById(id);if(el)return el}return null};
  // Phases share the test Library, so start from Chapter 1 regardless of the saved position.
  click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open');(await tocLabels()).find(b=>b.textContent==='Chapter 1').click();
  await until(()=>linkIn('c1-nts1'),'Note reference rendered');click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings before footnote');const reference=linkIn('c1-nts1');reference.dispatchEvent(new reference.ownerDocument.defaultView.PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,clientX:100,clientY:200}));reference.click();
  await until(()=>document.querySelector('.reader-footnote-popover')?.textContent.includes('Publisher footnote body'),'Sup number link opens the note popup with the note text');
  check(!document.querySelector('.settings-panel.panel-visible'),'Footnote link dismisses reading settings');click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings while popup open');document.querySelector('.reader-footnote-popover').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true}));await until(()=>!document.querySelector('.settings-panel.panel-visible'),'Popup interaction dismisses settings');check(!!document.querySelector('.reader-footnote-popover'),'Popup interaction keeps the footnote open');
  document.querySelector('.reader-footnote-popover .footnote-close').click();await until(()=>!document.querySelector('.reader-footnote-popover'),'Popup closes');
  linkIn('go-section').click();await wait(400);check(!document.querySelector('.reader-footnote-popover'),'Numbered link to a heading navigates instead of opening a popup');
  return 'PASS: publisher footnotes without epub:type (sup label, note-like id, back-link) open as popups; heading links navigate';
 }
 if(phase==='fit-info'||phase==='fit-info-restart'){
  const settings=async()=>{
   if(!document.querySelector('.settings-panel.panel-visible'))click('.reader-actions [title="Reading Settings"]');
   await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings visible');
  };
  const mode=async label=>{
   await settings();document.querySelector('.settings-panel button[title="'+label+'"]').click();
   await until(()=>document.querySelector('.book-stage.mode-'+({'Single Page':'single','Two Pages':'spread',Scroll:'scroll'}[label])),'Mode '+label);
  };
  const fit=axis=>document.querySelector('.fit-viewport[aria-label="Fill '+axis+'"]');
  const slider=axis=>document.querySelector('input[aria-label="Content '+axis+'"]');
  const closeSettings=()=>document.querySelector('.settings-panel .panel-head button').click();
  const setValue=(axis,value)=>{
   const input=slider(axis);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(value));input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  if(phase==='fit-info'){
   click('[title="List View"]');await until(()=>document.querySelector('.book-list'),'List');
   const row=document.querySelector('[data-book-cover="title-fade"]').closest('.book-row');
   const title=row.querySelector('.row-main strong'),format=row.querySelector('.row-format');
   check(title.getBoundingClientRect().right<=format.getBoundingClientRect().left,'Long title contained before format');
   check(getComputedStyle(title).maskImage.includes('linear-gradient'),'Long title fades at edge');
   await open('title-fade');await mode('Single Page');
   setValue('Width',780);setValue('Height',620);
   fit('Width').click();fit('Height').click();
   await until(()=>slider('Width').disabled&&slider('Height').disabled,'Fit disables sliders');
   const fills=()=>{
    const r=document.querySelector('.book-stage').getBoundingClientRect();
    return Math.abs(r.width-(innerWidth-24))<2&&Math.abs(r.height-(innerHeight-16))<2;
   };
   await until(fills,'Single fits viewport');
   console.log('CHECK: fit-small');await until(()=>innerWidth===1000&&fills(),'Fit follows smaller viewport');
   console.log('CHECK: fit-large');await until(()=>innerWidth===1300&&fills(),'Fit follows larger viewport');
   fit('Width').click();fit('Height').click();
   await until(()=>!slider('Width').disabled&&!slider('Height').disabled,'Manual dimensions enabled');
   check(Number(slider('Width').value)===780&&Number(slider('Height').value)===620,'Previous manual dimensions restored');
   await mode('Two Pages');check(!slider('Width').disabled&&!slider('Height').disabled,'Spread fit starts independently');
   fit('Width').click();fit('Height').click();await until(fills,'Spread fits entire viewport');
   await mode('Scroll');check(!slider('Width').disabled,'Scroll fit starts independently');
   fit('Width').click();closeSettings();
   const source=document.querySelector('.tab-reader.active .prose-scroll');
   await until(()=>!source.classList.contains('text-paginated')&&document.querySelector('.overlay-scroll-track'),'Scroll layout and scrollbar ready');
   source.scrollTop=source.scrollTop<600?600:0;
   await until(()=>document.querySelector('.overlay-scroll-track.visible'),'Scrollbar shows on scroll');
   await until(()=>!document.querySelector('.scroll-reading-info'),'Hide reading information when right margin is too narrow');
   await settings();
   check(!document.querySelector('.scroll-reading-info'),'Settings do not reveal information in a narrow margin');
   fit('Width').click();
   await until(()=>!slider('Width').disabled,'Manual Scroll width enabled');
   setValue('Width',780);
   await until(()=>Math.abs(document.querySelector('.tab-reader.active .book-stage').getBoundingClientRect().width-780)<1,'Manual Scroll width settled');
   // Verify the first heading at its actual position after exercising the scrollbar.
   source.scrollTop=0;
   await until(()=>document.querySelector('.scroll-page-info')?.textContent.includes('%')&&document.querySelector('.scroll-chapter-info')?.textContent==='서론','Percentage and actual current chapter shown with settings').catch(e=>{throw Error(e.message+' '+JSON.stringify([source.scrollTop,document.querySelector('.scroll-reading-info')?.innerText,document.querySelector('.book-stage').getBoundingClientRect()]))});
   const info=document.querySelector('.scroll-reading-info');
   const position=info.getBoundingClientRect();
   const style=getComputedStyle(info);
   check(!info.closest('.book-stage'),'Information lives in reader background, outside paper');
   check(/^\d+%$/.test(info.querySelector('.scroll-page-info').textContent),'Only current percentage shown');
   const paper=document.querySelector('.tab-reader.active .book-stage').getBoundingClientRect();
   check(position.left>=paper.right||position.top>=paper.bottom,'Information rectangle is entirely outside paper');
   check(style.position==='absolute'&&style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.fontSize==='10px','Transparent page-footer typography');
   source.scrollTop+=1500;
   await wait(150);
   check(Math.abs(info.getBoundingClientRect().top-position.top)<1,'Reading information stays fixed while scrolling');
   closeSettings();
   await until(()=>!document.querySelector('.settings-panel.panel-visible'),'Settings closed');
   check(document.querySelector('.scroll-reading-info')===info,'Information remains after closing settings');
   await mode('Single Page');check(!slider('Width').disabled&&!slider('Height').disabled,'Single manual state retained');
   check(!document.querySelector('.scroll-reading-info'),'Paged mode has no scroll information');
   await mode('Scroll');fit('Width').click();await until(()=>slider('Width').disabled,'Scroll fit can be restored');
   await back();
  }else{
   await open('title-fade');await settings();check(slider('Width').disabled,'Scroll fit survives restart');
   await mode('Single Page');check(!slider('Width').disabled&&Number(slider('Width').value)===780,'Single manual width survives restart');
   await mode('Two Pages');check(slider('Width').disabled&&slider('Height').disabled,'Spread fit survives restart');
  }
  return 'PASS: title fade, per-mode independent width/height fit, resize/manual restore and always-visible reading information '+phase;
 }
 if(phase==='scroll-info-epub'){
  await open('toc3');
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'EPUB settings');
  if(!document.querySelector('.book-stage.mode-scroll'))document.querySelector('.settings-panel button[title="Scroll"]').click();
  await until(()=>/^\d+\/\d+$/.test(document.querySelector('.scroll-page-info')?.textContent||''),'Whole-book EPUB virtual current/final generated');
  click('.reader-left [title="Table of Contents"]');
  await until(()=>document.querySelector('.toc-panel.panel-visible'),'TOC visible');
  (await tocLabels()).find(b=>b.textContent==='Section 2').click();
  await until(()=>!document.querySelector('.toc-panel.panel-visible'),'TOC navigation closes panels');
  await until(()=>document.querySelector('.scroll-chapter-info')?.textContent==='Section 2','Current EPUB chapter updates with settings closed');
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'Settings reopened');
  check(getComputedStyle(document.querySelector('.scroll-reading-info')).position==='absolute','EPUB information anchored to reading surface');
  const numbers=()=>document.querySelector('.scroll-page-info')?.textContent.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number);
  await until(()=>numbers()?.[0]>1,'Chapter navigation updates virtual current page');
  const before=numbers(),total=before[1];
  const font=document.querySelector('input[aria-label="Font Size"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(font,'36');
  font.dispatchEvent(new Event('input',{bubbles:true}));
  await until(()=>{const n=numbers();return n&&n[1]>total},'Virtual total recalculates after font size change');
  check(!document.querySelector('.scroll-page-info').textContent.includes('%'),'EPUB fallback uses pages, not percentage');
  const info=document.querySelector('.scroll-reading-info'),paper=document.querySelector('.tab-reader.active .book-stage');
  const normal=getComputedStyle(info).color,paperInk=getComputedStyle(paper).color;
  document.querySelectorAll('.backdrop-choice button')[1].click();
  await until(()=>getComputedStyle(info).color==='rgb(233, 224, 212)','Exterior page numbers and chapter use light ink on black background');
  check(getComputedStyle(paper).color===paperInk,'Black background does not change paper text color');
  check(getComputedStyle(info.querySelector('.scroll-chapter-info')).color===getComputedStyle(info).color,'Chapter and page numbers share legible background color');
  document.querySelectorAll('.backdrop-choice button')[0].click();
  await until(()=>getComputedStyle(info).color===normal,'Default backdrop restores original footer color');
  return 'PASS: EPUB CFI-mapped current/final virtual pages, reflow recount and current chapter in margin';
 }
 if(phase==='search-reading'){
  await open('toc3');
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'Custom search geometry settings');
  for(const [label,value] of [['Font Size',26],['Content Width',900],['Horizontal Margin',100]]){
   const input=document.querySelector('input[aria-label="'+label+'"]');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(value));
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  document.querySelector('.settings-panel .panel-head button').click();
  const key=(target,init)=>target.dispatchEvent(new target.ownerDocument.defaultView.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
  const search=async()=>{
   key(document.body,{key:'f',code:'KeyF',metaKey:true});
   await until(()=>document.querySelector('.search-panel input')===document.activeElement,'Focus search');
   const input=document.querySelector('.search-panel input');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'문단 45.');
   input.dispatchEvent(new Event('input',{bubbles:true}));
   await until(()=>document.querySelectorAll('.search-results button').length===3,'One exact occurrence per chapter');
  };
  const activeIndex=()=>[...document.querySelectorAll('.search-results button')].findIndex(b=>b.classList.contains('active'));
  const hit=()=>{
   const source=document.querySelector('.tab-reader.active .epub-container');
   if(!source)return null;
   for(const frame of document.querySelectorAll('.tab-reader.active iframe')){
    const highlight=frame.contentWindow.CSS?.highlights?.get('folio-search');
    const range=highlight&&[...highlight][0];
    if(!range)continue;
    const rect=range.getClientRects()[0],box=frame.getBoundingClientRect(),area=source.getBoundingClientRect();
    if(rect)return {top:box.top+rect.top,bottom:box.top+rect.bottom,area,source,frame};
   }
   return null;
  };
  await search();
  for(const index of [2,0,1,1]){
   // Every painted frame must retain the old reading position or show the
   // requested occurrence, never an intermediate chapter-start viewport.
   const source=document.querySelector('.tab-reader.active .epub-container');
   const snapshots=[];let recording=true;
   const sample=()=>{
    if(!recording)return;
    const area=source.getBoundingClientRect();
    const visible=[...source.querySelectorAll('iframe')].filter(frame=>{
     const box=frame.getBoundingClientRect();return getComputedStyle(frame).visibility!=='hidden'&&box.right>area.left&&box.left<area.right&&box.bottom>area.top&&box.top<area.bottom;
    });
    const at=visible.map(frame=>{
     const box=frame.getBoundingClientRect();
     const p=[...frame.contentDocument.querySelectorAll('p')].find(p=>{const r=p.getBoundingClientRect();return box.top+r.bottom>area.top+80});
     return frame.contentDocument.querySelector('h1')?.textContent+':'+p?.textContent;
    }).join('|');
    snapshots.push(at);requestAnimationFrame(sample);
   };
   const before=(()=>{sample();return snapshots[0]})();
   document.querySelectorAll('.search-results button')[index].click();
   await until(()=>{const h=hit();return h&&h.top>=h.area.top+60&&h.bottom<=h.area.bottom},'Scroll search occurrence visible below toolbar');
   await wait(200);
   recording=false;
   check(snapshots.every(at=>at.length>0&&(at===before||!(/문단 [0-9]\./.test(at)))), 'No painted chapter-start jump during search '+JSON.stringify(snapshots));
   const h=hit();check(h&&h.top>=h.area.top+60&&h.bottom<=h.area.bottom,'Occurrence remains visible after continuous layout settles '+JSON.stringify(h&&{index,top:h.top,bottom:h.bottom,area:h.area.toJSON(),fonts:h.frame.contentDocument.fonts.status}));
  }
  for(const index of [0,2,1])document.querySelectorAll('.search-results button')[index].click();
  await until(()=>{const h=hit();return activeIndex()===1&&h?.frame.contentDocument.querySelector('h1')?.textContent==='Chapter 2'&&h.top>=h.area.top+60},'Rapid search requests settle on latest result');
  await wait(200);
  check(hit()?.frame.contentDocument.querySelector('h1')?.textContent==='Chapter 2','Older request cannot replace latest search viewport');
  // Search keys stay in the search panel, and ordinary controls retain cursor keys.
  const input=document.querySelector('.search-panel input');
  key(input,{key:'ArrowLeft'});check(activeIndex()===1,'Input cursor key keeps selected result');
  const button=document.querySelector('.search-results button.active');button.focus();key(button,{key:'ArrowDown'});
  await until(()=>activeIndex()===2,'Arrow in focused search results selects next result');
  await until(()=>{const h=hit();return h&&h.top>=h.area.top+60&&h.bottom<=h.area.bottom},'Next result is visible');
  // A key targeted at book text scrolls the actual manager, even with the search panel open.
  let h=hit(),top=h.source.scrollTop;
  key(h.frame.contentDocument.body,{key:'ArrowDown'});
  await until(()=>document.querySelector('.tab-reader.active .epub-container').scrollTop>top+30,'Book arrow scrolls actual EPUB container');
  check(activeIndex()===2,'Book arrow does not select another search result');
  // A real page interaction dismisses controls, then arrows continue reading.
  const frame=[...document.querySelectorAll('.tab-reader.active iframe')].find(f=>{
   const a=f.getBoundingClientRect(),b=document.querySelector('.epub-container').getBoundingClientRect();return a.bottom>b.top&&a.top<b.bottom;
  });
  frame.contentDocument.body.dispatchEvent(new frame.contentWindow.PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true}));
  await until(()=>!document.querySelector('.search-panel'),'Book click exits search keyboard context');
  const reference=frame.contentDocument.querySelector('p');
  const referenceTop=()=>frame.getBoundingClientRect().top+reference.getBoundingClientRect().top;
  const beforeScroll=referenceTop();
  key(frame.contentDocument.body,{key:'ArrowDown'});
  // Continuous manager may trim chapters and rebase scrollTop while preserving
  // the viewport. Check text movement rather than an absolute scrollTop value.
  await until(()=>referenceTop()<beforeScroll-30,'Arrow continues scrolling after book click');
  for(const mode of ['single','spread']){
   click('.reader-actions [title="Reading Settings"]');
   await until(()=>document.querySelector('.settings-panel.panel-visible'),'Reading settings');
   const label=mode==='single'?'Single Page':'Two Pages';
   document.querySelector('.settings-panel button[title="'+label+'"]').click();
   await until(()=>document.querySelector('.book-stage.mode-'+mode)&&document.querySelector('.tab-reader.active iframe')?.contentDocument?.body,'Paged renderer');
   await search();document.querySelectorAll('.search-results button')[0].click();
   await until(()=>hit(),'Paged search range');
   const before=(await window.reader.load()).books.find(b=>b.id==='toc3').position;
   const current=hit().frame;
   current.contentDocument.body.dispatchEvent(new current.contentWindow.PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true}));
   await until(()=>!document.querySelector('.search-panel'),'Page click closes search in '+mode);
   key(current.contentDocument.body,{key:'ArrowRight'});
   for(let i=0;i<100;i++){if((await window.reader.load()).books.find(b=>b.id==='toc3').position!==before)break;await wait(50)}
   check((await window.reader.load()).books.find(b=>b.id==='toc3').position!==before,'Arrow turns actual page after search in '+mode);
  }
  click('.reader-actions [title="Reading Settings"]');
  await until(()=>document.querySelector('.settings-panel.panel-visible'),'Reset test reading mode');
  document.querySelector('.settings-panel button[title="Scroll"]').click();
  await until(()=>document.querySelector('.book-stage.mode-scroll'),'Scroll restored');
  await back();
  await open('mdtoc');
  if(!document.querySelector('.book-stage.mode-scroll')){
   click('.reader-actions [title="Reading Settings"]');
   await until(()=>document.querySelector('.settings-panel.panel-visible'),'Markdown mode settings');
   document.querySelector('.settings-panel button[title="Scroll"]').click();
   await until(()=>document.querySelector('.book-stage.mode-scroll'),'Markdown Scroll renderer');
  }
  key(document.body,{key:'f',code:'KeyF',metaKey:true});
  await until(()=>document.querySelector('.search-panel input')===document.activeElement,'Markdown search');
  const mdInput=document.querySelector('.search-panel input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(mdInput,'Section');
  mdInput.dispatchEvent(new Event('input',{bubbles:true}));
  await until(()=>document.querySelectorAll('.search-results button').length>=20,'Markdown results');
  document.querySelectorAll('.search-results button')[12].click();
  await until(()=>{
   const mark=document.querySelector('.folio-search-hit'),area=document.querySelector('.tab-reader.active .prose-scroll');
   return mark&&mark.getBoundingClientRect().top>=area.getBoundingClientRect().top+60&&mark.getBoundingClientRect().bottom<=area.getBoundingClientRect().bottom;
  },'Markdown exact match below toolbar').catch(error=>{
   const mark=document.querySelector('.folio-search-hit'),area=document.querySelector('.tab-reader.active .prose-scroll');
   throw Error(error.message+' '+JSON.stringify({mode:document.querySelector('.tab-reader.active .book-stage').className,mark:mark?.getBoundingClientRect().toJSON(),area:area.getBoundingClientRect().toJSON(),scroll:area.scrollTop}));
  });
  const prose=document.querySelector('.tab-reader.active .prose-scroll');
  const mdTop=prose.scrollTop;
  key(prose,{key:'ArrowDown'});
  await until(()=>prose.scrollTop>mdTop+30,'Markdown reading key scrolls while search open');
  document.querySelectorAll('.search-results button')[0].click();
  key(document.body,{key:'Escape'});
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  check(!document.querySelector('.folio-search-hit'),'Closing search cancels pending Markdown highlight');
  return 'PASS: EPUB/Markdown scroll search exact matches, panel-scoped keys, body scrolling and paged reading after search';
 }
 if(phase==='search'){
  await open('toc3');await until(()=>document.querySelector('.reader-left [title="Table of Contents"]'),'Reader open');
  const key=(target,init)=>target.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
  key(document.body,{key:'ㄹ',code:'KeyF',metaKey:true});await until(()=>document.querySelector('.search-panel input')===document.activeElement,'Cmd+F opens and focuses search (Korean input)');
  const input=document.querySelector('.search-panel input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Section');input.dispatchEvent(new Event('input',{bubbles:true}));
  await until(()=>document.querySelectorAll('.search-results button').length>=3,'Search results');
  key(input,{key:'Enter'});await until(()=>document.querySelector('.search-results button.active')===document.querySelectorAll('.search-results button')[0],'Enter visits first result');
  document.querySelectorAll('.search-results button')[1].click();await until(()=>document.querySelector('.search-results button.active')===document.querySelectorAll('.search-results button')[1],'Clicked result active');
  const result=document.querySelector('.search-results button.active');result.focus();key(result,{key:'ArrowRight'});
  await until(()=>document.querySelector('.search-results button.active')===document.querySelectorAll('.search-results button')[2],'Arrow key in search panel moves to next result');
  const activeIs=i=>document.querySelector('.search-results button.active')===document.querySelectorAll('.search-results button')[i];
  await wait(200);
  const frame=[...document.querySelectorAll('.epub-host iframe')].find(f=>f.isConnected&&f.contentDocument?.body?.textContent.includes('Section'));
  check(frame,'Search result chapter rendered');key(frame.contentDocument.body,{key:'ArrowLeft'});await wait(200);
  check(activeIs(2),'Book arrow leaves selected search result unchanged');
  input.focus();key(input,{key:'ArrowUp'});await until(()=>activeIs(1),'Search input Up selects previous result');
  key(document.body,{key:'Escape'});await until(()=>!document.querySelector('.search-panel'),'Escape closes search');
  // Cmd+Ctrl+F is the system full-screen shortcut, not Find.
  key(document.body,{key:'f',code:'KeyF',metaKey:true,ctrlKey:true});await wait(200);check(!document.querySelector('.search-panel'),'Cmd+Ctrl+F does not open search');
  // Arrows on the focused highlight list step through highlights.
  const highlight=async para=>{const doc=para.ownerDocument,range=doc.createRange();range.setStart(para.firstChild,0);range.setEnd(para.firstChild,5);const selection=doc.defaultView.getSelection();selection.removeAllRanges();selection.addRange(range);
    para.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:140,clientY:140}));await until(()=>document.querySelector('.reader-context .context-colors button'),'Highlight menu');
    document.querySelector('.reader-context .context-colors button').click();await until(()=>!document.querySelector('.reader-context'),'Highlight saved');await wait(150)};
  const paras=()=>[...document.querySelectorAll('.epub-host iframe')].flatMap(f=>[...f.contentDocument?.querySelectorAll('p')||[]]).filter(p=>p.firstChild?.nodeType===3&&p.textContent.length>8);
  await until(()=>paras().length>=3,'Paragraphs');const chosen=paras().slice(0,3);for(const p of chosen)await highlight(p);
  click('.reader-actions [title="Highlights and Notes"]');await until(()=>document.querySelectorAll('.notes-panel .note-quote').length>=3,'Highlights listed'); // earlier phases may have added some
  const last=document.querySelectorAll('.notes-panel .note-card').length-1;
  const noteIs=i=>document.querySelector('.notes-panel .note-card.active')===document.querySelectorAll('.notes-panel .note-card')[i];
  document.querySelectorAll('.notes-panel .note-quote')[0].click();await until(()=>noteIs(0),'Clicked highlight active');
  const noteButton=document.querySelector('.notes-panel .note-quote');noteButton.focus();
  key(noteButton,{key:'ArrowRight'});await until(()=>noteIs(1),'Arrow key moves to next highlight');
  key(noteButton,{key:'ArrowLeft'});key(noteButton,{key:'ArrowLeft'});await until(()=>noteIs(last),'Arrow keys wrap to the last highlight');
  return 'PASS: Cmd+F (IME independent), Enter/arrows scoped to search panel, book keys retain reading control, Escape; Cmd+Ctrl+F not Find; arrow keys step through highlights';
 }
 if(phase==='inactivity'){
  await open('toc3');await until(()=>document.querySelector('.reader-title strong'),'Reader open');
  const hidden=Object.getOwnPropertyDescriptor(Document.prototype,'hidden');Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});const focus=Document.prototype.hasFocus;Document.prototype.hasFocus=()=>true;
  const query=document.querySelector.bind(document);document.querySelector=selector=>selector==='.reader-top:hover,.toc-panel:hover,.settings-panel:hover'?null:query(selector);
  window.reader.titlebarPointer=async()=>({x:900,y:200});
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel[aria-hidden="false"]'),'Settings open');
  click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open');
  const opened=performance.now();await until(()=>document.querySelector('.reader-top').classList.contains('toolbar-hidden'),'Toolbar closes after five idle seconds');check(performance.now()-opened>=4800,'Toolbar stays open for five idle seconds');const closed=selector=>{const panel=document.querySelector(selector);return !panel||panel.getAttribute('aria-hidden')==='true'};check(closed('.settings-panel'),'Settings closes after five idle seconds');check(closed('.toc-panel'),'TOC closes after five idle seconds');
  Object.defineProperty(document,'hidden',hidden);Document.prototype.hasFocus=focus;document.querySelector=query;return 'PASS: toolbar, TOC and settings close together after five seconds of inactivity';
 }
 if(phase==='markdown-pagination'||phase==='markdown-pagination-restart'){
  await open('mdtoc');await until(()=>document.querySelector('.prose h1'),'MD content');await wait(150);
  const viewport=document.querySelector('.prose-scroll');
  if(phase.endsWith('restart')){check(viewport.classList.contains('text-paginated'),'Paginated mode restored');check(viewport.scrollLeft>0&&viewport.scrollTop===0,'Logical page restored after restart');return 'PASS: Markdown pagination restores saved mode and logical location after process restart'}
  click('.reader-actions [title="Reading Settings"]');await wait(100);
  const key=k=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
  for(const mode of ['Single Page','Two Pages']){
   click('.settings-panel button[title="'+mode+'"]');await wait(180);
   check(viewport.classList.contains('text-paginated'),'Fixed page viewport '+mode);
   check(getComputedStyle(viewport).overflowY==='hidden','No vertical scroll '+mode);
   check(getComputedStyle(viewport.querySelector('.prose')).columnCount===(mode==='Two Pages'?'2':'1'),'Actual column count '+mode);
   viewport.scrollLeft=0;await wait(50);const step=Number(viewport.dataset.pageStep);
   key('ArrowRight');await wait(80);check(Math.abs(viewport.scrollLeft-step)<2&&viewport.scrollTop===0,'ArrowRight advances exactly one page/spread '+mode+': '+viewport.scrollLeft+'/'+step);
   key('ArrowDown');await wait(80);check(Math.abs(viewport.scrollLeft-2*step)<2,'ArrowDown advances '+mode);
   key('ArrowUp');key('ArrowLeft');await wait(80);check(viewport.scrollLeft===0,'Previous page keys '+mode);
   key('ArrowRight');key('ArrowRight');await wait(80);
   for(const [label,value] of [['Content Width','900'],['Content Height','600'],['Horizontal Margin','100'],['Font Size','26']]){
    const input=document.querySelector('input[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));await wait(130);
    check(viewport.scrollTop===0&&viewport.scrollLeft>0,'Reflow retains logical page '+label);
    check(Math.abs(viewport.scrollLeft/Number(viewport.dataset.pageStep)-Math.round(viewport.scrollLeft/Number(viewport.dataset.pageStep)))<.01,'Reflow aligns full spread '+label);
   }
   const input=document.querySelector('input[aria-label="Font Size"]');const before=viewport.scrollLeft;input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));await wait(50);check(viewport.scrollLeft===before,'Slider does not turn page');
  }
  click('.settings-panel button[title="Scroll"]');await wait(180);check(!viewport.classList.contains('text-paginated'),'Scroll restores continuous content');check(viewport.scrollTop>0&&viewport.scrollLeft===0,'Scroll restores logical content vertically');
  const top=viewport.scrollTop;key('ArrowRight');await until(()=>viewport.scrollTop>top+30,'Scroll reading key moves viewport');check(viewport.scrollLeft===0,'Scroll reading key does not paginate');
  click('.settings-panel button[title="Single Page"]');await wait(180);check(viewport.scrollLeft>0,'Return from scroll keeps text');
  await wait(700);await back();await open('mdtoc');await wait(180);check(document.querySelector('.prose-scroll').scrollLeft>0,'Reopen keeps page');await wait(500);
  return 'PASS: MD real single/spread pagination, arrows with menus, control exclusion, live geometry/margins/fonts, scroll conversion and reopen';
 }
 if(phase==='markdown-toc'){
  await open('mdtoc');await until(()=>document.querySelector('.reader-left [title="Table of Contents"]'),'Markdown TOC button');
  const go=async(index,id)=>{click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC panel');const buttons=(await tocLabels());check(buttons.length===5,'All five headings');buttons[index].click();await until(()=>{const r=document.getElementById(id).getBoundingClientRect(),s=document.querySelector('.prose-scroll').getBoundingClientRect();return r.bottom>s.top&&r.top<s.bottom&&r.left<s.right&&r.right>s.left},'Heading target visible '+id)};
  for(const mode of ['Scroll','Single Page','Two Pages']){
   if(mode!=='Scroll'){click('.reader-actions [title="Reading Settings"]');await wait(80);click('.settings-panel button[title="'+mode+'"]');await wait(150);click('.settings-panel .panel-head button');}
   await go(3,'개요-2');await go(2,'세부');await go(0,'서론');
  }
  await back();return 'PASS: Markdown hierarchical TOC, duplicate headings, Korean labels and exact targets across Scroll/Single/Spread';
 }
 if(phase==='markdown'){
  await open('markdown');await until(()=>document.querySelector('.prose strong'),'Markdown ready');const prose=document.querySelector('.prose');
  check(prose.querySelectorAll('strong').length===23,'All 23 strong examples reach final sanitized DOM: '+prose.querySelectorAll('strong').length);
  check(prose.querySelectorAll('em').length===5,'Italic and nested emphasis');check(prose.querySelector('strong em')?.textContent==='중요한','Nested formatting');check(prose.querySelector('code')?.textContent==='**(내용)**','Code literal');check(prose.lastElementChild.textContent==='**(내용)**','Escaped syntax literal');check(!prose.lastElementChild.querySelector('strong'),'Escapes not parsed');check(prose.querySelector('td strong')?.textContent==='(내용)','Table emphasis');return 'PASS: Markdown parser → sanitizer → real Reader DOM';
 }
 if(phase==='file-open'){
  await until(()=>document.querySelector('.reader-title strong')?.textContent==='Markdown TOC','Cold-start Finder MD opens Reader');
  const original=(await window.reader.load()).books.length;console.log('CHECK: file-open-first');
  await until(()=>document.querySelector('.reader-title strong')?.textContent==='open-target','Running Finder TXT switches Reader');
  check((await window.reader.load()).books.length===original+1,'TXT imported through shared pipeline');console.log('CHECK: file-open-second');
  await until(()=>document.querySelector('.reader-title strong')?.textContent==='toc3','Uppercase EPUB opened from Finder');
  check((await window.reader.load()).books.length===original+1,'Same EPUB content reused without duplicate');
  return 'PASS: cold and running Finder open-file, MD/TXT/uppercase EPUB, deduplication and Reader navigation';
 }
 if(phase==='mode-location'){
  await open('toc3');await until(()=>document.querySelector('.epub-host[aria-busy="false"]'),'Scroll ready');
  click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC');
  (await tocLabels()).find(b=>b.textContent==='Deep 2').click();
  const target=()=>{for(const frame of document.querySelectorAll('.epub-host iframe')){const el=frame.contentDocument?.getElementById('deep2');if(el){const r=el.getBoundingClientRect(),f=frame.getBoundingClientRect(),v=document.querySelector('.epub-container').getBoundingClientRect();return {top:f.top+r.top,bottom:f.top+r.bottom,left:f.left+r.left,right:f.left+r.right,v}}}};
  await until(()=>{const t=target();return t&&t.top>=t.v.top&&t.top<t.v.top+140},'Scroll target ready');
  for(const label of ['Single Page','Scroll','Two Pages','Scroll','Single Page','Scroll']){
   const source=document.querySelector('.epub-container').getBoundingClientRect();
   const visible=[...document.querySelectorAll('.epub-host iframe')].flatMap(frame=>[...frame.contentDocument.querySelectorAll('p')].map(el=>{const r=el.getBoundingClientRect(),f=frame.getBoundingClientRect();return {text:el.textContent,top:f.top+r.top,bottom:f.top+r.bottom,left:f.left+r.left,right:f.left+r.right}})).find(r=>r.bottom>source.top+1&&r.top<source.bottom&&r.right>source.left&&r.left<source.right);check(visible,'Visible source paragraph');
   const settings=document.querySelector('.settings-panel');if(settings?.getAttribute('aria-hidden')!=='false')click('.reader-actions [title="Reading Settings"]');
   await until(()=>document.querySelector('.settings-panel[aria-hidden="false"]'),'Settings');click('.settings-panel button[title="'+label+'"]');
   await until(()=>document.querySelector('.epub-host[aria-busy="false"]'),'Mode ready '+label);await wait(250);
   const v=document.querySelector('.epub-container').getBoundingClientRect();
   const matches=[...document.querySelectorAll('.epub-host iframe')].flatMap(frame=>[...frame.contentDocument.querySelectorAll('p')].filter(el=>el.textContent===visible.text).map(el=>{const r=el.getBoundingClientRect(),f=frame.getBoundingClientRect();return {top:f.top+r.top,bottom:f.top+r.bottom,left:f.left+r.left,right:f.left+r.right}}));
   check(matches.some(t=>t.bottom>v.top&&t.top<v.bottom&&t.right>v.left&&t.left<v.right),'Same logical paragraph visible in '+label+': '+JSON.stringify({visible,matches}));
  }
  await back();
  return 'PASS: Scroll/single/spread retain the visible logical EPUB target through repeated mode changes';
 }
 if(phase==='release-023'){
  await open('toc3');await until(()=>document.querySelector('.epub-host iframe'),'EPUB open');
  click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open');
  (await tocLabels()).find(button=>button.textContent==='Deep 3').click();
  await until(()=>[...document.querySelectorAll('.epub-host iframe')].some(frame=>{const heading=frame.contentDocument?.getElementById('deep3');if(!heading)return false;const box=frame.getBoundingClientRect(),local=heading.getBoundingClientRect();return box.top+local.top>0&&box.top+local.top<160}),'Scroll TOC reaches nested target');
  const area=document.querySelector('.reading-area'),scroller=document.querySelector('.epub-container');scroller.scrollTop=0;area.dispatchEvent(new WheelEvent('wheel',{deltaY:260,bubbles:true,cancelable:true}));check(scroller.scrollTop>0,'Background wheel scrolls actual EPUB container');
  check(!document.querySelector('.reader-footer-metadata,.epub-page-numbers'),'Scroll has no footer');await wait(350);
  const visible=[...document.querySelectorAll('.epub-host iframe')].flatMap(frame=>[...frame.contentDocument?.querySelectorAll('p')||[]].map(para=>({frame,para,rect:para.getBoundingClientRect()}))).find(item=>{const box=item.frame.getBoundingClientRect(),container=scroller.getBoundingClientRect();return box.top+item.rect.top>container.top+40&&box.top+item.rect.top<container.bottom-40});check(visible,'Visible EPUB paragraph');const {frame,para}=visible;const node=para.firstChild,range=frame.contentDocument.createRange();range.setStart(node,0);range.setEnd(node,Math.min(node.length,12));frame.contentWindow.getSelection().removeAllRanges();frame.contentWindow.getSelection().addRange(range);para.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:100,clientY:100}));await until(()=>document.querySelector('.reader-context'),'EPUB drag shows contextual menu');
  check(![...document.querySelectorAll('.reader-context [role=menuitem]')].some(item=>item.textContent.includes('Highlight')),'No redundant highlight action');
  {const first=document.querySelector('.reader-context .context-colors button').getBoundingClientRect(),icon=document.querySelector('.reader-context [role=menuitem] svg').getBoundingClientRect();check(Math.abs(first.left-icon.left)<=3,'Color swatches start at the menu item icon edge (no empty slot): '+first.left+' vs '+icon.left)}document.querySelector('.reader-context .context-colors button').click();await until(()=>[...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentWindow?.CSS?.highlights?.size>0),'Highlight in EPUB document').catch(async e=>{throw Error(e.message+' '+JSON.stringify({annotations:(await window.reader.load()).annotations.map(a=>a.anchor),frames:[...document.querySelectorAll('.epub-host iframe')].map(f=>({title:f.contentDocument?.querySelector('h1')?.textContent,css:!!f.contentWindow?.CSS?.highlights,size:f.contentWindow?.CSS?.highlights?.size,styles:f.contentDocument?.getElementById('eduba-annotation-styles')?.textContent})),scroll:document.querySelector('.epub-container')?.scrollTop}))});check([...document.querySelectorAll('.epub-host iframe')].every(f=>!f.contentWindow?.getSelection()?.toString()),'EPUB browser selection cleared after persisted/rendered highlight');check(!document.querySelector('.reader-context'),'Highlight closes selection menu');check(!document.querySelector('.epub-host .epubjs-hl'),'No foreground SVG tint');
  const noteTextNode=para.firstChild,noteRange=frame.contentDocument.createRange();noteRange.setStart(noteTextNode,Math.min(14,noteTextNode.length));noteRange.setEnd(noteTextNode,Math.min(27,noteTextNode.length));frame.contentWindow.getSelection().addRange(noteRange);para.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:110,clientY:110}));await until(()=>document.querySelector('.reader-context'),'Second EPUB selection menu');document.querySelector('.reader-context [role="menuitem"]').click();await until(()=>document.querySelector('.reader-note-popover textarea'),'Add Note editor');const noteInput=document.querySelector('.reader-note-popover textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(noteInput,'Reader regression note');noteInput.dispatchEvent(new Event('input',{bubbles:true}));click('.reader-note-popover .save');for(let i=0;i<100;i++){const state=await window.reader.load();if(state.annotations.some(a=>a.note==='Reader regression note'))break;await wait(40)}await until(()=>[...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentDocument?.getElementById('eduba-annotation-styles')?.textContent.includes('text-decoration:underline')),'Note red underline style');check([...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentDocument?.getElementById('eduba-annotation-styles')?.textContent.includes('background-color:transparent')),'Note annotation removes highlight background');check([...document.querySelectorAll('.epub-host iframe')].every(f=>!f.contentWindow?.getSelection()?.toString()),'EPUB selection cleared after note persistence and render');await until(()=>document.querySelector('.annotation-note-indicator'),'Existing note indicator remains visible');
  click('.reader-actions [title="Reading Settings"]');await until(()=>document.querySelector('.settings-panel[aria-hidden="false"]'),'Settings');click('.settings-panel button[title="Single Page"]');await until(()=>document.querySelector('.epub-page-number'),'Paginated footer');await until(()=>document.querySelector('.footer-chapter-title'),'Chapter footer');check(document.querySelector('.footer-book-title').textContent==='toc3','Book title in footer');check(/\d+ pages? left in chapter/.test(document.querySelector('.footer-chapter-title').textContent),'Settings show remaining chapter pages');click('.settings-panel .panel-head button');await until(()=>!document.querySelector('.settings-panel[aria-hidden=\"false\"]'),'Settings closed');check(document.querySelector('.footer-chapter-title').classList.contains('footer-fading'),'Chapter footer fades between remaining pages and title');await until(()=>/^Chapter [123]$/.test(document.querySelector('.footer-chapter-title').textContent)&&!document.querySelector('.footer-chapter-title.footer-fading'),'Top-level chapter title restored');
  await back();await open('mdtoc');await until(()=>document.querySelector('.prose h1'),'Markdown');const prose=document.querySelector('.prose-scroll');prose.scrollTop=prose.scrollHeight*.55;await wait(250);const before=prose.scrollTop;check(before>0,'Markdown scrolled before edit');click('.reader-actions [title="Open in Edit Mode"]');await until(()=>document.querySelector('.book-stage .inline-markdown-editor'),'Inline editor remains on current book surface');check(document.querySelector('.reader-layer')&&document.querySelector('.book-stage')?.contains(document.querySelector('.inline-markdown-editor')),'Same Reader shell');check(document.querySelector('.book-stage').classList.contains('mode-scroll'),'Edit mode preserves Scroll mode');{const block=document.querySelector('.prose p'),box=block.getBoundingClientRect();block.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:box.left+2,clientY:box.top+2}))}await until(()=>document.querySelector('.prose p.md-live-block'),'Clicked Markdown block becomes editable in place');const editorText=document.querySelector('.md-live-block');editorText.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0}));check(!document.querySelector('.reader-context'),'Editing selection does not create highlight menu');click('.reader-edit-save');await until(()=>!document.querySelector('.inline-markdown-editor'),'Save exits edit mode');check(document.querySelector('.reader-layer .prose-scroll').scrollTop>0,'Reader location retained');const markdownBlock=document.querySelector('.prose p'),markdownNode=markdownBlock?.firstChild;if(markdownNode?.nodeType===Node.TEXT_NODE&&markdownNode.textContent.length>5){const selection=window.getSelection(),selected=document.createRange();selected.setStart(markdownNode,0);selected.setEnd(markdownNode,5);selection.removeAllRanges();selection.addRange(selected);markdownBlock.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:150,clientY:150}));await until(()=>document.querySelector('.reader-context'),'Markdown drag shows highlight menu')}
  return 'PASS: scroll TOC, background wheel, EPUB selection menu and highlight, footer, inline Markdown edit/save';
 }
 if(phase==='toc-restart'){
  await open('toc3');await until(()=>document.querySelector('.epub-host iframe'),'Restored scrolling book');await wait(600);
  const current=(await window.reader.load()).books.find(b=>b.id==='toc3');check(current.settings.mode==='scroll','Scroll mode retained after restart');
  const locate=id=>{for(const frame of document.querySelectorAll('.epub-host iframe')){const target=frame.contentDocument?.getElementById(id);if(target){const y=frame.getBoundingClientRect().top+target.getBoundingClientRect().top;return y}}return null};
  const restored=locate('deep2');check(restored!==null&&restored>=-100&&restored<innerHeight,'Saved scroll target restored after restart/resize: '+restored);
  click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open');(await tocLabels()).find(b=>b.textContent==='Section 3').click();await wait(650);const target=locate('section3');check(target!==null&&target>=0&&target<130,'TOC correct after restart/resize: '+target);return 'PASS: Scroll TOC and logical location after process restart and window resize';
 }
 if(phase==='toc'){
  for(const id of ['toc3','toc2']){
   await open(id);await until(()=>document.querySelector('.reader-left [title="Table of Contents"]'),'TOC loaded');
   const targetInfo=target=>{for(const frame of document.querySelectorAll('.epub-host iframe')){const element=frame.contentDocument?.getElementById(target);if(element){const a=frame.getBoundingClientRect(),b=element.getBoundingClientRect(),container=document.querySelector('.epub-container').getBoundingClientRect();return {top:a.top+b.top,bottom:a.top+b.bottom,left:a.left+b.left,right:a.left+b.right,container}}}return null};
   const go=async(label,target,mode)=>{check((await window.reader.load()).books.find(b=>b.id===id).settings.mode===mode,'Test reading mode '+mode);click('.reader-left [title="Table of Contents"]');await until(()=>document.querySelector('.toc-panel[aria-hidden="false"]'),'TOC open');const button=(await tocLabels()).find(b=>b.textContent===label);check(button,'TOC label '+label);button.click();await until(()=>{const p=targetInfo(target);return p&&p.bottom>p.container.top&&p.top<p.container.bottom&&p.right>p.container.left&&p.left<p.container.right},`${id} ${mode} target visible ${target}`);await wait(250);const p=targetInfo(target);check(p,`${id} ${mode} missing target ${target}`);check(p.bottom>p.container.top&&p.top<p.container.bottom&&p.right>p.container.left&&p.left<p.container.right,`${id} ${mode} wrong TOC ${target}: `+JSON.stringify(p));if(mode==='scroll')check(p.top>=p.container.top&&p.top-p.container.top<130,`${id} scroll heading not near top: `+JSON.stringify(p));};
   const showSettings=async()=>{if(!document.querySelector('.settings-panel[aria-hidden="false"]'))click('.reader-actions [title="Reading Settings"]');await wait(60);await until(()=>document.querySelector('.settings-panel[aria-hidden="false"]'),'settings open')};
   for(const mode of ['scroll','single','spread']){
    console.log('CHECK: '+id+' '+mode);
    if(mode!=='scroll'){await showSettings();click(`.settings-panel button[title="${mode==='single'?'Single Page':'Two Pages'}"]`);await wait(60);await until(()=>document.querySelector('.epub-host[aria-busy="false"]'),'Mode renderer ready')}
    for(const [label,target] of [['Section 2','section2'],['Deep 3','deep3'],['Section 1','section1'],['Deep 3','deep3'],['Chapter 2','chapter2'],['Missing fragment','chapter2']])await go(label,target,mode);
   }
   // Return to scrolling and change geometry/typography, then repeat navigation.
   await showSettings();click('.settings-panel button[title="Scroll"]');await wait(60);await until(()=>document.querySelector('.epub-host[aria-busy="false"]'),'Mode renderer ready');
   check(!document.querySelector('input[aria-label="Vertical Margin"]'),'Scroll mode has no vertical margin setting');
   for(const label of ['Font Size','Content Width','Horizontal Margin']){const input=document.querySelector(`input[aria-label="${label}"]`);const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,label==='Content Width'?'920':label==='Font Size'?'24':'80');input.dispatchEvent(new Event('input',{bubbles:true}));await wait(150)}
   await go('Deep 2','deep2','scroll');
   // Consecutive requests must leave the last selected location visible.
   click('.reader-left [title="Table of Contents"]');await wait(60);const buttons=(await tocLabels());buttons.find(b=>b.textContent==='Section 1').click();buttons.find(b=>b.textContent==='Section 3').click();buttons.find(b=>b.textContent==='Deep 2').click();await wait(100);await until(()=>{const p=targetInfo('deep2');return p&&p.top>=p.container.top&&p.top<p.container.bottom},'Last rapid TOC selection becomes visible').catch(e=>{throw Error(e.message+' '+id+' '+JSON.stringify(targetInfo('deep2'))+' '+document.querySelector('.error-toast')?.textContent)});await wait(1000);const p=targetInfo('deep2');check(p&&p.top>=p.container.top&&p.top<p.container.bottom,'Last rapid TOC selection remains visible: '+JSON.stringify(p));await back();
  }
  return 'PASS: EPUB 3 nav / EPUB 2 NCX, nested & cross-file anchors, backward/repeated/rapid TOC, missing IDs, three modes, changed typography & geometry';
 }
 if(phase.startsWith('covers')){
  // Covers load from eduba-cover:// files; measure geometry once they are in.
  await until(()=>[...document.querySelectorAll('.library-cover-image')].every(img=>img.complete&&img.naturalWidth>0),'Covers loaded');
  const compare=(a,b,message)=>{for(const key of ['x','y','width','height'])check(Math.abs(a[key]-b[key])<1.2,`${message} ${key}: ${a[key]} != ${b[key]}`)};
  const pause=async()=>{await until(()=>document.querySelector('.book-flight'),'Flight mounted');const flight=document.querySelector('.book-flight');const animations=flight.getAnimations({subtree:true});animations.forEach(a=>{a.pause();a.currentTime=0});await wait(20);return {flight,animations}};
  for(const view of ['grid','list']){
   click(`[title="${view==='grid'?'Grid View':'List View'}"]`);await wait(80);
   for(let i=0;i<(phase==='covers-reduced'?1:5);i++){
    const button=document.querySelector(`[data-book-cover="cover${i}"]`);button.scrollIntoView({block:'center'});await wait(80);const image=button.querySelector('img');if(image)await image.decode();const source=(image||button).getBoundingClientRect().toJSON();const libraryTop=document.querySelector('.library').scrollTop;button.click();const {flight,animations}=await pause();const cover=flight.querySelector('.flight-cover');if(phase!=='covers-reduced')compare(cover.getBoundingClientRect(),source,view+' opening start');else check(matchMedia('(prefers-reduced-motion: reduce)').matches,'Reduced-motion media respected');
    if(image){check(getComputedStyle(cover).backgroundImage==='none','No placeholder gradient behind image');check(getComputedStyle(flight).backgroundImage==='none','No theme backdrop on animation');const rendered=cover.querySelector('img').getBoundingClientRect();compare(rendered,cover.getBoundingClientRect(),'Image fills cover');check(Math.abs(rendered.width/rendered.height-image.naturalWidth/image.naturalHeight)<.01,'Natural aspect ratio retained');}
    animations.forEach(a=>a.currentTime=Number(a.effect.getTiming().duration)*.5);await wait(20);const center=cover.getBoundingClientRect();check(Math.abs(center.width/center.height-source.width/source.height)<.01,'Centered cover ratio');
    animations.forEach(a=>a.finish());await ready();click('.back');const closing=await pause();closing.animations.forEach(a=>a.currentTime=Number(a.effect.getTiming().duration));await wait(20);if(phase!=='covers-reduced')compare(closing.flight.querySelector('.flight-cover').getBoundingClientRect(),source,'Closing destination');closing.animations.forEach(a=>a.finish());await until(()=>!document.querySelector('.reader-layer'),'Closed');check(Math.abs(document.querySelector('.library').scrollTop-libraryTop)<1,'Library scroll restored');
   }
  }
  return 'PASS: '+phase+' Grid/List flight geometry, cover ratios/fallback, saved reading mode/theme, reverse transition, Retina scale 2';
 }
}
