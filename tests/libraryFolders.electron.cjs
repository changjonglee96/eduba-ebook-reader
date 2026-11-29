// Library folders, multi-selection, bulk move/delete and multi-book drag-out (fixture Library only).
const {app}=require('electron');const fs=require('node:fs');const path=require('node:path');
const root=process.env.EDUBA_FOLDERS_ROOT;process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,label)=>{if(!ok)throw Error(label)};
const timeout=setTimeout(()=>app.exit(1),90000);app.on('will-quit',()=>clearTimeout(timeout));
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);
  const drags=[];w.webContents.startDrag=item=>drags.push(item);
  w.webContents.once('did-finish-load',async()=>{try{
  const js=source=>w.webContents.executeJavaScript(source).catch(error=>{console.error("Failed script:",source.slice(0,160));throw error});
  const until=async(source,label)=>{for(let i=0;i<150;i++){if(await js(source))return;await wait(40)}throw Error(label)};
  const click=selector=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('missing ${selector.replace(/'/g,'')}');el.click()})()`);
  const tool=label=>js(`[...document.querySelectorAll('.library-tool')].find(b=>b.textContent.includes(${JSON.stringify(label)})).click()`);
  const load=()=>js('window.reader.load()');
  await until(`document.querySelectorAll('[data-book-cover]').length===5`,'Library ready');
  await js(`window.confirm=()=>true;void 0`);
  // New folder with inline rename.
  await tool('New Folder');await until(`!!document.querySelector('.folder-rename')`,'Inline folder name');
  await js(`(()=>{const input=document.querySelector('.folder-rename');input.value='Philosophy';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  await until(`[...document.querySelectorAll('.folder-card')].some(c=>c.textContent.includes('Philosophy'))`,'Folder created and named');
  // Select mode, click, Shift-range, select all.
  await tool('Select');await until(`!!document.querySelector('.select-badge')`,'Select mode badges');
  await click('[data-book-cover="b1"]');await js(`document.querySelector('[data-book-cover="b3"]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`);
  await until(`document.querySelector('.selection-bar strong')?.textContent==='3 selected'`,'Click + Shift-click selects a range');
  check(await js(`!document.querySelector('.reader-layer')`),'Selecting does not open a book');
  await tool('Select All');await until(`document.querySelector('.selection-bar strong')?.textContent==='5 selected'`,'Select all');
  await click('.selection-bar .icon-button');await until(`!document.querySelector('.selection-bar')&&!document.querySelector('.select-badge')`,'Deselect leaves select mode');
  // Cmd-click selects without select mode; move two books into the folder.
  await js(`for(const id of ['b1','b2'])document.querySelector('[data-book-cover="'+id+'"]').dispatchEvent(new MouseEvent('click',{bubbles:true,metaKey:true}))`);
  await until(`document.querySelector('.selection-bar strong')?.textContent==='2 selected'`,'Cmd-click selection');
  // Multi-book drag-out hands every selected file to the OS drag.
  await js(`document.querySelector('[data-book-cover="b1"]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`);
  for(let i=0;i<50&&!drags.length;i++)await wait(40);check(drags[0]?.files?.length===2&&drags[0].files.every(f=>fs.existsSync(f)),'Dragging a selected book drags all selected files');
  await js(`window.dispatchEvent(new PointerEvent('pointermove',{buttons:0}));document.querySelector('[data-book-cover="b1"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`); // a real click starts with pointerdown, which ends the drag gesture
  await click('.selection-move>button');await until(`!!document.querySelector('.move-menu')`,'Move menu');
  await js(`[...document.querySelectorAll('.move-menu button')].find(b=>b.textContent==='Philosophy').click()`);
  await until(`document.querySelectorAll('[data-book-cover]').length===3&&!document.querySelector('.selection-bar')`,'Moved books leave the top level');
  let store=await load();const folder=store.folders.find(f=>f.name==='Philosophy');check(folder&&['b1','b2'].every(id=>store.books.find(b=>b.id===id).folderId===folder.id),'Folder assignment persisted');
  check(await js(`[...document.querySelectorAll('.folder-card')].some(c=>c.textContent.includes('2 books'))`),'Folder shows its book count');
  await w.webContents.capturePage().then(image=>fs.writeFileSync(path.join(process.env.EDUBA_SHOTS||root,'library-grid.png'),image.toPNG()));
  // Open the folder (path), subfolder, then delete the folder: contents move up, nothing deleted.
  await js(`[...document.querySelectorAll('.folder-card .book-meta button')].find(b=>b.textContent==='Philosophy').click()`);
  await until(`document.querySelector('.library-path strong')?.textContent==='Philosophy'&&document.querySelectorAll('[data-book-cover]').length===2`,'Folder view with path');
  check(await js(`!!document.querySelector('.book-grid.folder-motion-in')`),'Entering a folder animates inward');
  await tool('New Folder');await until(`!!document.querySelector('.folder-rename')`,'Nested folder');
  await js(`(()=>{const input=document.querySelector('.folder-rename');input.value='Ancient';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  await until(`[...document.querySelectorAll('.folder-card')].some(c=>c.textContent.includes('Ancient'))`,'Nested folder named');
  // Cmd+W inside a folder goes up one level instead of closing the window.
  await js(`[...document.querySelectorAll('.folder-card .book-meta button')].find(b=>b.textContent==='Ancient').click()`);await until(`!document.querySelector('.folder-card')`,'Inside the nested folder');
  require('electron').Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items||[]).find(item=>item.accelerator==='CmdOrCtrl+W').click(undefined,w);
  await until(`[...document.querySelectorAll('.folder-card')].some(c=>c.textContent.includes('Ancient'))`,'Cmd+W returns to the parent folder');check(!w.isDestroyed(),'Window stays open');
  await js(`document.querySelector('[data-book-cover="b1"]').dispatchEvent(new MouseEvent('click',{bubbles:true,metaKey:true}))`);await click('.selection-move>button');
  check(await js(`[...document.querySelectorAll('.move-menu button')].some(b=>b.textContent==='Ancient'&&parseInt(b.style.paddingLeft)>12)`),'Move menu shows nested folders indented');
  await js(`[...document.querySelectorAll('.move-menu button')].find(b=>b.textContent==='Ancient').click()`);await until(`document.querySelectorAll('[data-book-cover]').length===1`,'Moved into the nested folder');
  // Dragging books onto "Library" in the folder path moves them out to the top level.
  await js(`document.querySelector('[data-book-cover="b2"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));document.querySelector('[data-book-cover="b2"]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}))`);
  await js(`(()=>{const target=document.querySelector('.library-path button'),data=new DataTransfer();data.items.add(new File(['x'],'b2.md'));for(const type of ['dragenter','dragover'])target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data}))})()`);await until(`document.querySelector('.library-path button').classList.contains('drop-target')`,'Path item highlights as a drop target');
  await js(`(()=>{const target=document.querySelector('.library-path button'),data=new DataTransfer();data.items.add(new File(['x'],'b2.md'));target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))})()`);
  await until(`window.reader.load().then(s=>!s.books.find(b=>b.id==='b2').folderId)`,'Book dropped on the Library path item moved to the top level');
  await until(`document.querySelectorAll('[data-book-cover]').length===0`,'Moved book left the folder view');
  await js(`window.dispatchEvent(new PointerEvent('pointermove',{buttons:0}))`);
  // A file dropped in from Finder while a folder is open is imported into that folder.
  w.webContents.debugger.attach('1.3');const philosophy=(await load()).folders.find(f=>f.name==='Philosophy').id;
  const data={items:[],files:[path.join(root,'inputs','dropped.md')],dragOperationsMask:1};for(const type of ['dragEnter','dragOver','drop'])await w.webContents.debugger.sendCommand('Input.dispatchDragEvent',{type,x:600,y:500,data});
  await until(`window.reader.load().then(s=>s.books.some(b=>b.title==='dropped'&&b.folderId===${JSON.stringify(philosophy)}))`,'Book dropped into an open folder lands in that folder');
  await until(`document.querySelectorAll('[data-book-cover]').length===1`,'Imported book shown in the folder');w.webContents.debugger.detach();
  await js(`document.querySelector('.view-toggle button:nth-child(2)').click()`);await until(`!!document.querySelector('.folder-row')`,'Folders in list view');
  check(await js(`document.querySelector('.folder-row .folder-main span').textContent==='1 book'`),'Singular folder count uses one book');
  // Capture the settled view, not the transparent first frame of the folder transition.
  await js(`(async()=>{await document.fonts.ready;await Promise.allSettled(document.querySelector('.book-list').getAnimations({subtree:true}).map(animation=>animation.finished));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return true})()`);
  check(await js(`document.querySelector('.book-row').checkVisibility({checkOpacity:true,checkVisibilityCSS:true})`),'List rows visible after the folder transition');
  await w.webContents.capturePage().then(image=>fs.writeFileSync(path.join(process.env.EDUBA_SHOTS||root,'library-list.png'),image.toPNG()));
  await js(`document.querySelector('.view-toggle button:nth-child(1)').click()`);
  await click('.library-path button');await until(`!document.querySelector('.library-path')`,'Back to the top level');
  check(await js(`!!document.querySelector('.book-grid.folder-motion-out')`),'Leaving a folder animates outward');
  check(await js(`[...document.querySelectorAll('.folder-card .bookshelf')].length===1&&document.querySelector('.folder-card .bookshelf').querySelectorAll('g[transform],g:not([transform])').length>0`),'Folder drawn as a bookcase');
  await js(`[...document.querySelectorAll('.folder-card')].find(c=>c.textContent.includes('Philosophy')).querySelector('[title="Delete Folder"]').click()`);
  await until(`document.querySelectorAll('[data-book-cover]').length===5`,'Deleting a folder moves its books up');
  store=await load();check(store.books.length===6&&store.folders.length===1&&store.folders[0].name==='Ancient'&&store.folders[0].parentId===null,'No books deleted; subfolder moved up');
  // Bulk delete.
  await tool('Select');await js(`for(const id of ['b3','b4']){const cover=document.querySelector('[data-book-cover="'+id+'"]');cover.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));cover.click()}`);
  await click('.selection-delete');await until(`document.querySelectorAll('[data-book-cover]').length===3`,'Bulk delete').catch(async e=>{throw Error(e.message+' shown='+await js(`[...document.querySelectorAll('[data-book-cover]')].map(b=>b.dataset.bookCover).join(',')`)+' selected='+await js(`document.querySelector('.selection-bar strong')?.textContent`))});
  store=await load();check(store.books.length===4&&!store.books.some(b=>['b3','b4'].includes(b.id))&&!fs.existsSync(path.join(root,'data','books','b3.md')),'Deleted books and their managed files are gone');
  console.log('PASS: folders (create/rename/nest/delete), select mode, Cmd/Shift-click, select all, move menu, bulk delete, multi-book drag-out, drop onto folder path, imports land in the open folder');
  app.quit();
}catch(e){console.error(e);app.exit(1)}})});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
