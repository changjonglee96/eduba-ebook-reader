const {app,dialog,shell,Menu}=require('electron');const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');
const root=process.env.EDUBA_APPLE_ROOT,container=process.env.EDUBA_APPLE_BOOKS_CONTAINER;
process.env.FOLIO_TEST_DATA=path.join(root,'data');
const original=app.setPath.bind(app);app.setPath=(key,value)=>original(key,key==='userData'?path.join(root,'userData'):value);
const dialogs=[],opened=[];dialog.showMessageBox=async(...args)=>{const options=args.at(-1);dialogs.push(options.message);return {response:0}};shell.openExternal=async url=>{opened.push(url)};
const wait=ms=>new Promise(r=>setTimeout(r,ms));const check=(ok,label)=>{if(!ok)throw Error(label)};
const timeout=setTimeout(()=>app.exit(1),100000);app.on('will-quit',()=>clearTimeout(timeout));
app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{try{
  const js=source=>w.webContents.executeJavaScript(source);
  const until=async(fn,label)=>{for(let i=0;i<200;i++){if(await fn())return;await wait(50)}throw Error(label)};
  const toggle=()=>Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items||[]).find(item=>item.type==='checkbox'&&/Apple Books/.test(item.label));
  const load=()=>js('window.reader.load()');
  check(toggle()&&!toggle().checked,'Import from Apple Books toggle in the app menu, off by default');
  // 1. Without access (macOS privacy protection) the app explains and offers System Settings; the toggle stays off.
  fs.chmodSync(path.join(container,'BKLibrary'),0o000);
  toggle().click();await until(()=>dialogs.length===1,'Permission dialog');
  check(/Permission is needed/.test(dialogs[0])&&opened[0]?.includes('Privacy_AllFiles'),'Permission guidance opens Full Disk Access settings');
  check(!toggle().checked&&!(await load()).preferences.appleBooks?.enabled,'Toggle stays off without access');
  fs.chmodSync(path.join(container,'BKLibrary'),0o755);
  // 2. With access: book, highlights and notes are imported; store (DRM) books and deleted highlights are skipped.
  toggle().click();await until(()=>dialogs.length===2,'Import summary');
  check(toggle().checked&&dialogs[1]==='Imported from Apple Books','Toggle on and summary shown');
  let store=await load();
  check(store.books.length===1,'Only the user-added book is imported (store book skipped): '+store.books.length);
  const book=store.books[0];
  check(book.title==='Books Title'&&book.author==='Books Author'&&book.format==='epub'&&book.appleBooksAssetId==='ASSET0000000000000000000000000001','Book metadata from Apple Books');
  check(book.appleBooksPosition?.cfi==='epubcfi(/6/6[c3]!/4/40/1:0)','Reading position converted from CFI range');
  const notes=store.annotations.filter(a=>a.bookId===book.id);
  check(notes.length===2&&!notes.some(a=>a.id==='apple-H3'),'Live highlights imported, deleted one skipped');
  check(notes.find(a=>a.id==='apple-H2')?.note==='A note from Books'&&notes.find(a=>a.id==='apple-H1')?.color==='#a9cfb2'&&notes.find(a=>a.id==='apple-H2')?.color==='#f1ce72','Notes and colors mapped');
  // 3. Opening the book offers the Books position; Continue goes there and the offer disappears.
  await js(`document.querySelector('[data-book-cover="${book.id}"]').click()`);
  await until(()=>js(`!!document.querySelector('.apple-books-resume')`),'Continue-reading offer shown');
  await until(()=>js(`[...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentDocument?.querySelector('[data-folio-annotation],.epubjs-hl')||f.contentDocument?.body?.textContent.includes('Paragraph 1.0'))`),'Book rendered');
  await js(`document.querySelector('.apple-books-resume .primary').click()`);
  await until(()=>js(`[...document.querySelectorAll('.epub-host iframe')].some(f=>f.contentDocument?.body?.textContent.includes('Paragraph 3.18'))`),'Continue jumps to the Apple Books position');
  await until(()=>js(`!document.querySelector('.apple-books-resume')`),'Offer dismissed');
  check((await load()).books[0].appleBooksPosition.dismissed===true,'Dismissal persisted');
  // 4. Later changes in Books are picked up without duplicates; a note edited in Books updates.
  execFileSync('/usr/bin/sqlite3',[path.join(container,'AEAnnotation','AEAnnotation_v10312011_1727_local.sqlite'),`update ZAEANNOTATION set ZANNOTATIONNOTE='Edited in Books', ZANNOTATIONMODIFICATIONDATE=${Date.parse('2026-02-01T00:00:00Z')/1000-978307200} where ZANNOTATIONUUID='H2'`]);
  // Not re-read while the app runs (only at launch / when turned on): focusing the window changes nothing.
  w.emit('focus');await wait(1500);check((await load()).annotations.find(a=>a.id==='apple-H2')?.note==='A note from Books','No re-sync on focus');
  // The same setting is in Sync settings ("Also sync with Apple Books"); menu and panel stay in step.
  await js(`document.querySelector('.back').click()`);await until(()=>js(`!document.querySelector('.reader-layer')`),'Back to Library');
  await js(`document.querySelector('[data-app-settings-trigger]').click()`);await until(()=>js(`!!document.querySelector('.apple-books-option input')`),'Apple Books option in Sync settings');
  check(await js(`document.querySelector('.apple-books-option input').checked`),'Settings toggle shows the enabled state');
  await js(`document.querySelector('.apple-books-option input').click()`);await until(async()=>!(await load()).preferences.appleBooks?.enabled&&!toggle().checked,'Turned off from settings (menu follows)');
  await js(`document.querySelector('.apple-books-option input').click()`);await until(async()=>toggle().checked,'Turned on from settings');
  await until(async()=>(await load()).annotations.find(a=>a.id==='apple-H2')?.note==='Edited in Books','Books edit picked up on the next import');
  store=await load();check(store.books.length===1&&store.annotations.length===2,'No duplicate books or highlights on re-import');
  // Removing only the download (asset stays in Books' library) keeps the book; deleting it from Books removes it here.
  const libraryDb=path.join(container,'BKLibrary','BKLibrary-1-091020131601.sqlite');
  const reimport=async()=>{toggle().click();await until(async()=>!(await load()).preferences.appleBooks?.enabled,'off');const shown=dialogs.length;toggle().click();await until(()=>dialogs.length>shown,'re-import finished')};
  execFileSync('/usr/bin/sqlite3',[libraryDb,"update ZBKLIBRARYASSET set ZPATH=null where ZASSETID='ASSET0000000000000000000000000001'"]);
  await reimport();store=await load();check(store.books.length===1&&store.annotations.length===2,'Removed download keeps the book and highlights');
  const managed=path.join(root,'data','books',store.books[0].fileName);check(fs.existsSync(managed),'Managed copy present before deletion');
  execFileSync('/usr/bin/sqlite3',[libraryDb,"delete from ZBKLIBRARYASSET where ZASSETID='ASSET0000000000000000000000000001'"]);
  await reimport();store=await load();
  check(store.books.length===0&&store.annotations.length===0&&!fs.existsSync(managed),'Book deleted in Apple Books is removed with its highlights and file');
  console.log('PASS: Apple Books toggle, permission guidance, import of user books/positions/highlights/notes, continue-reading offer, settings toggle, no periodic re-sync, incremental updates without duplicates, Books deletions mirrored (removed downloads kept)');
  app.quit();
}catch(e){console.error(e);app.exit(1)}})});
require(path.join(process.cwd(),'dist-electron/main.cjs'));
