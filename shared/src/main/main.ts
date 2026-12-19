import {readLibrary,writeLibrarySnapshot,recoverLibrary,LibraryReadError} from './libraryStore';
import {registerPdfExport} from './pdfExport';
import {registerEditor,protectEditorWindow,requestEditorExit} from './editorIpc';
import {prepareBookExport} from './bookExport';
import {message,resolveMessage,setLocale,t} from '../shared/i18n';
import {app,BrowserWindow,dialog,ipcMain,Menu,screen,nativeImage,ShareMenu,shell,protocol} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {constants as fsConstants,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {mobiToEpub,MobiError} from './mobi';
import {COVER_SCHEME,initCovers,storeCover,coverDataUrl,coverFile,pruneCovers,handleCoverProtocol} from './covers';
import {readAppleBooks,packageAppleBook,checkAppleBooksAccess,appleHighlightColor,appleBooksSettingsUrl} from './appleBooks';
import {promisify} from 'node:util';
import type {LibraryFolder,Annotation,Book,Store,ImportResult,Format,SyncPreferences,SyncStatus} from '../shared/types';
import {normalizeSettings,normalizeReaderDefaults,initialReaderSettings,adjustableKeys,MODES,type LayoutDimensions,type Mode} from '../shared/types';
import {hashFile,SyncService} from './syncService';

// Follow the folder relocation on this Mac and any updated Mac sharing iCloud Drive.
async function resolveMovedSyncFolder(saved?:string):Promise<string>{
  if(typeof saved!=='string'||!saved)return '';
  const cloud=path.join(os.homedir(),'Library','Mobile Documents','com~apple~CloudDocs');
  if(path.resolve(saved)!==cloud)return saved;
  // The native host build substitutes the product display name in this module.
  const destination=path.join(cloud,['Eduba','Reader'].join(' '));
  try{
    const marker=JSON.parse(await fs.readFile(path.join(destination,'eduba-sync-migration.json'),'utf8'));
    if(marker.schemaVersion===1&&marker.source==='icloud-drive-root'){
      const [books,devices,folders,version]=await Promise.all(['books','devices','folders','sync-version.json'].map(name=>fs.lstat(path.join(destination,name))));
      if(books.isDirectory()&&devices.isDirectory()&&folders.isDirectory()&&version.isFile())return destination;
    }
  }catch{/* The selected root is still valid when no completed relocation exists. */}
  return saved;
}

protocol.registerSchemesAsPrivileged([{scheme:'eduba-edit',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}},{scheme:COVER_SCHEME,privileges:{standard:true,secure:true,supportFetchAPI:true}}]);

// Preserve the existing installation's library and Chromium storage after renaming.
app.setPath('userData',path.join(app.getPath('appData'),app.isPackaged?'Folio Reader':'folio-reader'));
app.setName('Eduba Reader');
const exec=promisify(execFile);
let root='';
const pendingOpenFiles:string[]=[];
let externalFileReady=false;
let applicationInitialized=false;
let deliveringOpenFile=false;
app.on('open-file',(event,filePath)=>{event.preventDefault();pendingOpenFiles.push(filePath);if(applicationInitialized&&!BrowserWindow.getAllWindows().length){externalFileReady=false;void makeWindow()}else void deliverOpenFiles()});
async function deliverOpenFiles(){
  if(!externalFileReady||deliveringOpenFile||!root)return;
  deliveringOpenFile=true;
  try{while(pendingOpenFiles.length){const source=pendingOpenFiles.shift()!;
    const result=await importBookPaths([source]);
    const digest=await hashFile(source).catch(()=>null);
    const book=result.books[0]||db.books.find(item=>digest&&item.contentHash===digest);
    const window=BrowserWindow.getAllWindows().find(item=>!item.isDestroyed());
    if(window){window.show();window.focus();if(book)window.webContents.send('external-book-open',book.id);else window.webContents.send('external-book-error',result.failures[0]||message('import.invalidFile'))}
  }}finally{deliveringOpenFile=false}
}

let db:Store={books:[],annotations:[],preferences:{libraryView:'grid'}};
// library.json writes are coalesced: while one write runs, later requests collapse into a single
// follow-up write of the latest state, and every caller resolves once its state is on disk.
let writing:Promise<void>|null=null,dirty=false;
let syncService:SyncService;
// Calibre gives the most faithful MOBI/KF8 conversion when installed. Packaged apps do not
// inherit the shell PATH, so look in the standard install locations as well.
const calibreCandidates=['/Applications/calibre.app/Contents/MacOS/ebook-convert',path.join(os.homedir(),'Applications/calibre.app/Contents/MacOS/ebook-convert'),'/opt/homebrew/bin/ebook-convert','/usr/local/bin/ebook-convert'];
async function findCalibre(){for(const candidate of calibreCandidates)try{await fs.access(candidate,fsConstants.X_OK);return candidate}catch{}return null}
async function convertMobi(source:string,target:string){
  const calibre=await findCalibre();
  if(calibre)try{await exec(calibre,[source,target],{timeout:120000});return}catch{await fs.rm(target,{force:true}).catch(()=>{})}
  try{await fs.writeFile(target,await mobiToEpub(await fs.readFile(source),path.basename(source,path.extname(source))),{flag:'wx'})}
  catch(error){throw new Error(message(error instanceof MobiError?error.reason==='drm'?'error.mobiDrm':error.reason==='kf8'?'error.calibre':'error.mobiInvalid':'error.mobiInvalid'))}
}
const allowed=new Set<Format>(['epub','mobi','pdf','md','txt']);
function file(id:string){return path.join(root,'books',id)}
function overlapsPath(a:string,b:string){const relative=path.relative(path.resolve(a),path.resolve(b));return relative===''||(!relative.startsWith(`..${path.sep}`)&&relative!=='..'&&!path.isAbsolute(relative))}
function persist():Promise<void>{
  dirty=true;
  writing??=(async()=>{try{while(dirty){dirty=false;await writeLibrarySnapshot(root,JSON.stringify(db))}}finally{writing=null}})();
  return writing;
}
// Frequent book saves (reading position, slider drags) are written shortly after the last change
// instead of once per event; pending state is flushed before quitting.
let persistTimer:NodeJS.Timeout|null=null;
function persistSoon(){persistTimer??=setTimeout(()=>{persistTimer=null;persist().catch(error=>console.error('Library save failed:',error))},400)}
async function flushLibrary(){if(persistTimer){clearTimeout(persistTimer);persistTimer=null;await persist()}else if(writing)await writing}
async function init(){
  root=process.env.FOLIO_TEST_DATA||path.join(app.getPath('userData'),'Folio');
  await fs.mkdir(path.join(root,'books'),{recursive:true});
  // Temp files left by an interrupted save (this app holds the single-instance lock, so none is in use).
  for(const name of await fs.readdir(root))if(/^library(?:\.backup)?(?:\.\d+)?\.tmp$/.test(name))await fs.rm(path.join(root,name),{force:true});
  try{db=await readLibrary(root)}catch(error){
    if(!(error instanceof LibraryReadError)||!error.backup)throw new Error(message('error.libraryRead'));
    setLocale(error.backup.preferences?.locale==='en'?'en':'ko');
    const choice=await dialog.showMessageBox({type:'warning',message:t('library.recoveryTitle'),detail:t('library.recoveryDetail'),buttons:[t('library.recover'),t('common.cancel')],defaultId:1,cancelId:1});
    if(choice.response!==0)throw new Error(message('error.libraryRead'));
    db=await recoverLibrary(root,error.backup);
  }
  if(!Array.isArray(db.books)||!Array.isArray(db.annotations))throw new Error(message('error.libraryFormat'));
  db.preferences??={libraryView:'grid'};
  db.folders=(Array.isArray(db.folders)?db.folders:[]).filter((f:LibraryFolder)=>f&&typeof f.id==='string'&&typeof f.name==='string').map((f:LibraryFolder)=>({id:f.id,name:f.name,parentId:typeof f.parentId==='string'?f.parentId:null,createdAt:Number(f.createdAt)||0,updatedAt:typeof f.updatedAt==='string'?f.updatedAt:undefined,deviceId:typeof f.deviceId==='string'?f.deviceId:undefined}));
  db.preferences.locale=db.preferences.locale==='en'?'en':'ko';setLocale(db.preferences.locale);
  db.preferences.readerDefaults=normalizeReaderDefaults(db.preferences.readerDefaults);
  const savedSync=db.preferences.sync;
  db.preferences.sync={enabled:!!savedSync?.enabled,folderPath:await resolveMovedSyncFolder(savedSync?.folderPath),syncBookFiles:!!savedSync?.syncBookFiles,deviceId:savedSync?.deviceId||crypto.randomUUID(),lastSyncAt:savedSync?.lastSyncAt};
  let repaired=false;
  for(const book of db.books){
    book.settings=normalizeSettings(book.settings);
    if(['md','txt'].includes(book.format)&&book.fileName)try{
      const digest=await hashFile(file(book.fileName));
      if(book.contentHash&&digest!==(book.fileHash||book.contentHash)){
        const stat=await fs.stat(file(book.fileName));book.syncId??=book.contentHash;book.contentHash=digest;book.fileHash=digest;book.contentUpdatedAt=stat.mtime.toISOString();book.contentDeviceId=db.preferences.sync.deviceId;repaired=true;
      }
    }catch{/* A missing cloud file can be restored by the normal sync pipeline. */}
  }
  // 1.0 migration: inline cover data URLs move to Folio/covers (library.json is backed up once first).
  initCovers(root);
  if(db.books.some(book=>book.cover?.startsWith('data:'))){
    const backup=path.join(root,'library.pre-1.0.0.json');try{await fs.copyFile(path.join(root,'library.json'),backup,fsConstants.COPYFILE_EXCL)}catch{}
    for(const book of db.books)book.cover=storeCover(book.cover);repaired=true;
  }
  pruneCovers(db.books.map(book=>book.cover));
  if(repaired)await persist();
}
function validBook(id:string){const book=db.books.find(item=>item.id===id);if(!book)throw new Error(message('error.bookMissing'));return book}
function syncPrefs():SyncPreferences{return db.preferences.sync!}
// The renderer receives the whole store only when it changed outside the renderer (sync applied remote
// changes, Apple Books import, folders, editor saves); plain status changes send just the status.
// Sending the full store (covers included) on every "syncing"/"synced" transition re-rendered the Library.
let storeRevision=0,sentRevision=-1;
const touched=<T extends unknown[],R>(action:(...args:T)=>R)=>(...args:T)=>{storeRevision++;return action(...args)};
function notifySync(status:SyncStatus,storeChanged=false){
  const store=storeChanged||storeRevision!==sentRevision?db:undefined;sentRevision=storeRevision;
  for(const window of BrowserWindow.getAllWindows())window.webContents.send('sync-update',{store,status});
}
function updateBook(book:Book){book.cover=storeCover(book.cover);const index=db.books.findIndex(item=>item.id===book.id);if(index<0)db.books.unshift(book);else db.books[index]=book}
function removeBook(id:string){db.books=db.books.filter(book=>book.id!==id);db.annotations=db.annotations.filter(annotation=>annotation.bookId!==id)}
function upsertAnnotation(annotation:Annotation){const index=db.annotations.findIndex(item=>item.id===annotation.id);if(index<0)db.annotations.push(annotation);else db.annotations[index]=annotation}
function removeAnnotation(id:string){db.annotations=db.annotations.filter(item=>item.id!==id)}
let importQueue:Promise<void>=Promise.resolve();
function importBookPaths(paths:unknown[]):Promise<ImportResult>{
  const task=importQueue.then(async()=>{
    const result:ImportResult={books:[],total:paths.length,duplicates:0,unsupported:0,failures:[]};
    for(const existing of db.books){if(existing.contentHash||!existing.fileName)continue;try{existing.contentHash=await hashFile(file(existing.fileName));existing.fileHash=existing.contentHash}catch{}}
    const imported=result.books;
    for(const source of paths){
      if(typeof source!=='string'||!path.isAbsolute(source)){result.failures.push(message('import.invalidFile'));continue}
      const ext=path.extname(source).slice(1).toLowerCase() as Format;if(!allowed.has(ext)){result.unsupported++;continue}
      let finalExt=ext;let sourcePath=source;let convertedPath='';
      try{
        if(!(await fs.stat(source)).isFile()){result.unsupported++;continue}
        // Reading hydrates cloud files through their provider. Bound the wait and
        // report failures per file so other files in a batch can still import.
        const contentHash=await hashFile(source,AbortSignal.timeout(120000));
        const existing=db.books.find(book=>book.contentHash===contentHash);
        if(existing?.fileName&&(ext!=='mobi'||existing.sourceFileName)){
          try{await fs.access(file(existing.fileName));if(existing.sourceFileName)await fs.access(file(existing.sourceFileName));result.duplicates++;continue}catch{}
        }
        if(ext==='mobi'){
          convertedPath=file(`${crypto.randomUUID()}.epub`);
          await convertMobi(source,convertedPath);sourcePath=convertedPath;finalExt='epub';
        }
        const fileHash=ext==='mobi'?await hashFile(sourcePath,AbortSignal.timeout(120000)):contentHash;const duplicate=db.books.find(book=>book.contentHash===contentHash);
        if(duplicate){let changed=false;let available=false;if(duplicate.fileName)try{await fs.access(file(duplicate.fileName));available=true}catch{}if(!available){const name=`${duplicate.id}.${finalExt}`;await fs.copyFile(sourcePath,file(name));duplicate.fileName=name;duplicate.fileHash=fileHash;duplicate.syncMissing=false;changed=true}if(ext==='mobi'&&!duplicate.sourceFileName){const originalName=`${duplicate.id}.original.mobi`;await fs.copyFile(source,file(originalName));duplicate.sourceFileName=originalName;duplicate.sourceFormat='mobi';changed=true}if(changed)imported.push(duplicate);else result.duplicates++;continue}
        const collision=db.books.some(book=>book.id===contentHash||book.syncId===contentHash);const id=collision?crypto.randomUUID():contentHash;const name=`${id}.${finalExt}`;await fs.copyFile(sourcePath,file(name));const sourceFileName=ext==='mobi'?`${id}.original.mobi`:undefined;if(sourceFileName)await fs.copyFile(source,file(sourceFileName));
        const book:Book={id,syncId:collision?id:undefined,title:path.basename(source,path.extname(source)),author:'저자 미상',format:finalExt,fileName:name,addedAt:Date.now(),lastOpenedAt:0,position:'',contentHash,fileHash,sourceFileName,sourceFormat:ext==='mobi'?'mobi':undefined,metadataUpdatedAt:new Date().toISOString(),metadataDeviceId:syncPrefs().deviceId,settings:initialReaderSettings(finalExt,db.preferences.readerDefaults)};
        db.books.unshift(book);imported.push(book);
      }catch(error){result.failures.push(error instanceof Error&&error.message.startsWith('eduba-i18n:')?error.message:message('import.failedFile',{name:path.basename(source)}))}
      finally{if(convertedPath)await fs.rm(convertedPath,{force:true}).catch(()=>{})}
    }
    await persist();if(syncPrefs().enabled&&result.books.length)syncService.scheduleSync();return result;
  });
  importQueue=task.then(()=>{},()=>{});return task;
}

let exportDirectory:Promise<string>|undefined;
const preparedExports=new Map<string,Promise<{file:string;icon:Electron.NativeImage}>>();
async function prepareExport(id:string):Promise<{file:string;icon:Electron.NativeImage}>{
  const book=validBook(id);
  const annotations=db.annotations.filter(item=>item.bookId===book.id);
  // Highlights/notes go into the exported copy, so their state is part of the cache key.
  const key=JSON.stringify([book.id,book.title,book.fileName,book.sourceFileName,book.fileHash,annotations.map(item=>[item.id,item.anchor,item.color,item.note,item.updatedAt])]);
  let job=preparedExports.get(key);
  if(!job){
    job=(async()=>{
      exportDirectory??=fs.mkdtemp(path.join(os.tmpdir(),'eduba-export-'));
      const target=await prepareBookExport(book,path.join(root,'books'),await exportDirectory,annotations);
      const stored=coverFile(book.cover);let icon=stored?nativeImage.createFromPath(stored):book.cover?.startsWith('data:')?nativeImage.createFromDataURL(book.cover):nativeImage.createEmpty();
      if(icon.isEmpty())icon=await app.getFileIcon(target);
      return {file:target,icon:icon.resize({height:80})};
    })();
    preparedExports.set(key,job);job.catch(()=>preparedExports.delete(key));
  }
  const prepared=await job;
  try{await fs.access(prepared.file);return prepared}catch{preparedExports.delete(key);return prepareExport(id)}
}

// Apple Books import (menu ▸ Import from Apple Books). Read-only: books added to Books are imported
// as managed copies; reading positions are offered in the Reader; highlights and notes become
// annotations with stable ids ("apple-<uuid>") so repeated imports update instead of duplicating.
// The newer side wins per annotation, so edits made in Eduba are kept until Books changes it again.
// Runs when the app starts and when the toggle is turned on — not periodically.
const appleBooksEnabled=()=>!!db?.preferences.appleBooks?.enabled;
let appleBooksRun:Promise<{books:number;highlights:number;removed:number}|null>|null=null;
// Shared by the app-menu toggle and the Sync settings toggle; returns the resulting state.
async function setAppleBooksEnabled(enabled:boolean):Promise<boolean>{
  const window=BrowserWindow.getFocusedWindow()||BrowserWindow.getAllWindows()[0];
  if(enabled){
    const access=await checkAppleBooksAccess();
    if(access!=='ok'){
      const options={type:'info' as const,message:t(access==='permission'?'appleBooks.permissionTitle':'appleBooks.missingTitle'),detail:t(access==='permission'?'appleBooks.permissionDetail':'appleBooks.missingDetail'),buttons:access==='permission'?[t('appleBooks.openSettings'),t('common.cancel')]:[t('common.close')],defaultId:0,cancelId:access==='permission'?1:0};
      const {response}=window?await dialog.showMessageBox(window,options):await dialog.showMessageBox(options);
      if(access==='permission'&&response===0)void shell.openExternal(appleBooksSettingsUrl);
      updateAppMenu();return false;
    }
  }
  db.preferences.appleBooks={...db.preferences.appleBooks,enabled};await persist();updateAppMenu();notifySync(syncService.getStatus(),true);
  if(!enabled)return false;
  const result=await syncAppleBooks();
  const detail=result?t('appleBooks.importedDetail',{books:result.books,highlights:result.highlights}):t('appleBooks.failed');
  const options={type:'info' as const,message:t('appleBooks.importedTitle'),detail,buttons:[t('common.close')]};
  if(window)await dialog.showMessageBox(window,options);else await dialog.showMessageBox(options);
  return true;
}
function syncAppleBooks(){
  if(!appleBooksEnabled())return Promise.resolve(null);
  appleBooksRun??=(async()=>{
    try{
      const {books:source,libraryIds}=await readAppleBooks();
      return await syncService.mutateLocal(async()=>{
        let books=0,highlights=0,removed=0,changed=false;
        for(const apple of source){
          let local=db.books.find(book=>book.appleBooksAssetId===apple.assetId);
          if(!local){
            const data=await packageAppleBook(apple);if(!data)continue; // missing or not downloaded from iCloud yet
            const hash=crypto.createHash('sha256').update(data).digest('hex');
            local=db.books.find(book=>book.contentHash===hash);
            if(!local){
              const temp=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-apple-'));
              try{const name=(apple.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').trim().slice(0,120)||'Apple Books')+'.'+apple.format;const target=path.join(temp,name);await fs.writeFile(target,data);await importBookPaths([target])}
              finally{await fs.rm(temp,{recursive:true,force:true})}
              local=db.books.find(book=>book.contentHash===hash);
            }
            if(!local)continue;
            local.appleBooksAssetId=apple.assetId;
            if(!local.metadataEdited){local.title=apple.title||local.title;if(apple.author)local.author=apple.author}
            books++;changed=true;
          }
          if(apple.position&&local.format==='epub'&&local.appleBooksPosition?.updatedAt!==apple.position.updatedAt){local.appleBooksPosition={...apple.position};changed=true}
          for(const annotation of apple.annotations){
            const id='apple-'+annotation.uuid,existing=db.annotations.find(item=>item.id===id);
            if(annotation.deleted){if(existing&&(existing.updatedAt||'')<=annotation.updatedAt){await syncService.recordAnnotationDeletion(existing);removeAnnotation(id);changed=true}continue}
            if(existing&&(existing.updatedAt||'')>=annotation.updatedAt)continue;
            upsertAnnotation({id,bookId:local.id,anchor:annotation.cfi,quote:annotation.text,color:appleHighlightColor(annotation),note:annotation.note,createdAt:existing?.createdAt||Date.parse(annotation.createdAt),updatedAt:annotation.updatedAt,deviceId:syncPrefs().deviceId});
            highlights++;changed=true;
          }
        }
        // Books deleted from Apple Books (asset gone from its library, not just un-downloaded) are removed
        // here too. Skipped when the library reads as empty, so a read problem never deletes anything.
        if(libraryIds.size)for(const book of db.books.filter(item=>item.appleBooksAssetId&&!libraryIds.has(item.appleBooksAssetId))){
          await syncService.recordBookDeletion(book);removeBook(book.id);
          if(book.fileName)await fs.rm(file(book.fileName),{force:true});if(book.sourceFileName)await fs.rm(file(book.sourceFileName),{force:true});
          removed++;changed=true;
        }
        db.preferences.appleBooks={...db.preferences.appleBooks,enabled:true,lastSyncAt:new Date().toISOString()};
        await persist();if(changed){notifySync(syncService.getStatus(),true);if(syncPrefs().enabled)syncService.scheduleSync()}
        return {books,highlights,removed};
      });
    }catch(error){console.error('Apple Books import failed:',error);return null}
    finally{appleBooksRun=null}
  })();
  return appleBooksRun;
}
function updateAppMenu(){
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Eduba Reader',submenu:[{role:'about',label:t('menu.about')},{type:'separator'},{label:t('menu.appleBooks'),type:'checkbox',checked:appleBooksEnabled(),click:item=>void setAppleBooksEnabled(item.checked)},{type:'separator'},{role:'services',label:t('menu.services')},{type:'separator'},{role:'hide',label:t('menu.hide')},{role:'hideOthers',label:t('menu.hideOthers')},{role:'unhide',label:t('menu.showAll')},{type:'separator'},{role:'quit',label:t('menu.quit')}]},
    {label:t('menu.edit'),submenu:[{role:'undo',label:t('menu.undo')},{role:'redo',label:t('menu.redo')},{type:'separator'},{role:'cut',label:t('menu.cut')},{role:'copy',label:t('menu.copy')},{role:'paste',label:t('menu.paste')},{role:'selectAll',label:t('menu.selectAll')},{type:'separator'},...(['open','next','previous'] as const).map(direction=>({label:t(direction==='open'?'menu.find':direction==='next'?'menu.findNext':'menu.findPrevious'),accelerator:direction==='open'?'CmdOrCtrl+F':direction==='next'?'CmdOrCtrl+G':'Shift+CmdOrCtrl+G',click:(_item:Electron.MenuItem,window?:Electron.BaseWindow)=>(window instanceof BrowserWindow?window:BrowserWindow.getFocusedWindow())?.webContents.send('reader-find',direction)}))]},
    // Cmd +/-/0 change the reading font size (PDF: zoom) instead of zooming the whole window.
    // Reload and developer tools are only offered in development builds.
    {label:t('menu.view'),submenu:[...(app.isPackaged?[]:[{role:'reload' as const,label:t('menu.reload')},{role:'forceReload' as const,label:t('menu.forceReload')},{role:'toggleDevTools' as const,label:t('menu.devtools')},{type:'separator' as const}]),...([['menu.fontLarger','CmdOrCtrl+Plus',1],['menu.fontLarger','CmdOrCtrl+=',1,true],['menu.fontSmaller','CmdOrCtrl+-',-1],['menu.fontReset','CmdOrCtrl+0',0]] as const).map(([label,accelerator,step,hidden])=>({label:t(label),accelerator,visible:!hidden,acceleratorWorksWhenHidden:true,click:(_item:Electron.MenuItem,base?:Electron.BaseWindow)=>(base instanceof BrowserWindow?base:BrowserWindow.getFocusedWindow())?.webContents.send('reader-font',step)})),{type:'separator'},{role:'togglefullscreen',label:t('menu.fullscreen')}]},
    {role:'windowMenu',label:t('menu.window'),submenu:[{label:t('menu.newTab'),accelerator:'CmdOrCtrl+T',click:(_item:Electron.MenuItem,base?:Electron.BaseWindow)=>(base instanceof BrowserWindow?base:BrowserWindow.getFocusedWindow())?.webContents.send('reader-tab',{type:'new'})},...[0,1,2,8].map(index=>({label:t('menu.showTab',{number:index+1}),accelerator:`CmdOrCtrl+${index+1}`,visible:false,acceleratorWorksWhenHidden:true,click:(_item:Electron.MenuItem,base?:Electron.BaseWindow)=>(base instanceof BrowserWindow?base:BrowserWindow.getFocusedWindow())?.webContents.send('reader-tab',{type:'select',index})})),{label:t('menu.closeBook'),accelerator:'CmdOrCtrl+W',click:(_item:Electron.MenuItem,base?:Electron.BaseWindow)=>{const window=base instanceof BrowserWindow?base:BrowserWindow.getFocusedWindow();if(window&&!requestEditorExit(window))window.webContents.send('reader-close-book')}},{role:'minimize',label:t('menu.minimize')},{role:'zoom',label:t('menu.zoom')},{type:'separator'},{role:'front',label:t('menu.front')}]},
  ]));
}
// The window's size, position and maximized state are remembered per Mac (Folio/window-state.json, not
// synced). A remembered window is created hidden, maximized while hidden and shown after its first paint,
// so it opens at its final size without a zoom animation. Off-screen positions fall back to the default.
type WindowState={x:number;y:number;width:number;height:number;maximized:boolean};
const windowStatePath=()=>path.join(root,'window-state.json');
function readWindowState():WindowState|null{
  try{
    const saved=JSON.parse(readFileSync(windowStatePath(),'utf8')) as WindowState;
    if(![saved.x,saved.y,saved.width,saved.height].every(Number.isFinite)||saved.width<900||saved.height<650)return null;
    const visible=screen.getAllDisplays().some(({workArea:a})=>Math.min(a.x+a.width,saved.x+saved.width)-Math.max(a.x,saved.x)>=200&&Math.min(a.y+a.height,saved.y+saved.height)-Math.max(a.y,saved.y)>=100);
    return visible?{x:Math.round(saved.x),y:Math.round(saved.y),width:Math.round(saved.width),height:Math.round(saved.height),maximized:!!saved.maximized}:null;
  }catch{return null}
}
function rememberWindowState(window:BrowserWindow){
  let timer:NodeJS.Timeout|undefined;
  const save=()=>{if(window.isDestroyed())return;const state:WindowState={...window.getNormalBounds(),maximized:window.isMaximized()||window.isFullScreen()};try{writeFileSync(windowStatePath()+'.tmp',JSON.stringify(state));renameSync(windowStatePath()+'.tmp',windowStatePath())}catch(error){console.error('Window state not saved:',error)}};
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(save,400)};
  for(const event of ['resize','move','maximize','unmaximize','enter-full-screen','leave-full-screen'] as const)window.on(event as 'resize',schedule);
  window.on('close',()=>{clearTimeout(timer);save()});
}
// In full screen the hidden menu bar slides down over the window when the pointer reaches the top edge. The top bars
// are web content, so macOS cannot move them like a native toolbar; the renderer slides only the bars and side panels
// down by the menu bar's height while it is shown (the page stays). The height (taller on notched displays) is measured from the work area outside full screen.
const FULLSCREEN_TITLEBAR=28;
function followFullscreenMenuBar(window:BrowserWindow){
  const heights=new Map<number,number>();let timer:NodeJS.Timeout|undefined,shown=0;
  const display=()=>screen.getDisplayMatching(window.getBounds());
  const measure=()=>{if(window.isDestroyed()||window.isFullScreen())return;const d=display();if(d.workArea.y>d.bounds.y)heights.set(d.id,d.workArea.y-d.bounds.y)};
  const send=(offset:number)=>{if(offset!==shown&&!window.isDestroyed()){shown=offset;window.webContents.send('fullscreen-menubar',offset)}};
  const poll=()=>{
    if(window.isDestroyed()||!window.isFullScreen()){stop();return}
    const d=display(),bounds=window.getBounds(),cursor=screen.getCursorScreenPoint();
    // "Always show menu bar in full screen" places the window below it: nothing to avoid.
    if(bounds.y>d.bounds.y+1||!window.isFocused()||cursor.x<d.bounds.x||cursor.x>=d.bounds.x+d.bounds.width){send(0);return}
    // macOS reveals the menu bar together with the window's title bar strip (traffic lights) below it.
    const height=(heights.get(d.id)||(d.size.width/d.size.height<1.6?37:24))+FULLSCREEN_TITLEBAR,y=cursor.y-d.bounds.y;
    if(!shown&&y<=1)send(height);
    else if(shown&&y>height+30)send(0); // macOS keeps the menu bar while the pointer is on or just below it
  };
  const start=()=>{clearInterval(timer);timer=setInterval(poll,16)};
  const stop=()=>{clearInterval(timer);timer=undefined;send(0)};
  measure();for(const event of ['move','resize','show'] as const)window.on(event as 'move',measure);
  window.on('enter-full-screen',start);window.on('leave-full-screen',stop);window.on('closed',()=>clearInterval(timer));
}
async function makeWindow(){
  externalFileReady=false;
  // Automated tests (isolated FOLIO_TEST_DATA) open their windows on a secondary display when one exists,
  // sized to fit it, so they stay off the main monitor.
  const testDisplay=process.env.FOLIO_TEST_DATA?screen.getAllDisplays().find(display=>display.id!==screen.getPrimaryDisplay().id):undefined;
  const area=testDisplay?.workArea,size=area?{width:Math.min(1440,area.width),height:Math.min(960,area.height)}:{width:1440,height:960};
  const remember=!process.env.FOLIO_TEST_DATA||!!process.env.EDUBA_TEST_WINDOW_STATE,saved=remember?readWindowState():null;
  const window=new BrowserWindow({...size,...(area?{x:area.x+Math.round((area.width-size.width)/2),y:area.y+Math.round((area.height-size.height)/2)}:{}),...(saved?{x:saved.x,y:saved.y,width:saved.width,height:saved.height}:{}),...(remember?{show:false}:{}),minWidth:900,minHeight:650,backgroundColor:'#e8e3d9',titleBarStyle:'hiddenInset',movable:true,resizable:true,maximizable:true,fullscreenable:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  protectEditorWindow(window);
  followFullscreenMenuBar(window);
  if(remember){if(saved?.maximized)window.maximize();window.once('ready-to-show',()=>window.show());rememberWindowState(window)}
  if(process.env.VITE_DEV_SERVER_URL)await window.loadURL(process.env.VITE_DEV_SERVER_URL);else await window.loadFile(path.join(__dirname,'../dist/index.html'));
  window.webContents.on('did-finish-load',()=>window.webContents.setZoomLevel(0)); // undo any page zoom kept from older versions
  window.on('focus',()=>{if(syncPrefs().enabled)void syncService.syncNow()});
}

// One app process per data folder: a second launch (e.g. while the previous one is still quitting) would write
// library.json concurrently. It hands over to the running instance, which comes to the front.
if(!app.requestSingleInstanceLock())app.exit(0);
app.on('second-instance',()=>{const window=BrowserWindow.getAllWindows()[0];if(window){if(window.isMinimized())window.restore();window.show();window.focus()}});
app.whenReady().then(async()=>{
  await init();
  updateAppMenu();
  syncService=new SyncService({
    root,deviceId:syncPrefs().deviceId,deviceName:os.hostname(),
    getState:()=>db,
    updateBook:touched(updateBook),
    removeBook:touched(removeBook),
    upsertAnnotation:touched(upsertAnnotation),
    removeAnnotation:touched(removeAnnotation),
    upsertFolder:touched((folder:LibraryFolder)=>{const index=db.folders!.findIndex(item=>item.id===folder.id);if(index<0)db.folders!.push(folder);else db.folders![index]=folder}),
    removeFolder:touched((id:string,parentId:string|null)=>{for(const book of db.books)if(book.folderId===id)book.folderId=parentId??undefined;for(const child of db.folders!)if(child.parentId===id)child.parentId=parentId;db.folders=db.folders!.filter(item=>item.id!==id)}),
    exportCover:coverDataUrl,
    persist,
    emit:status=>notifySync(status),
  });
  await syncService.initialize();
  protocol.handle(COVER_SCHEME,handleCoverProtocol);
  registerEditor(root,validBook,importBookPaths,editor=>syncService.mutateLocal(async()=>{
    const current=validBook(editor.book.id);if(file(current.fileName)!==editor.sourcePath)throw new Error(message('editor.changedElsewhere'));
    const previousHash=current.contentHash||await hashFile(editor.sourcePath);
    const digest=await editor.saveTextInPlace();
    const next={...current,syncId:current.syncId||previousHash,contentHash:digest,fileHash:digest,contentUpdatedAt:new Date().toISOString(),contentDeviceId:syncPrefs().deviceId};
    updateBook(next);await persist();notifySync(syncService.getStatus(),true);if(syncPrefs().enabled)syncService.scheduleSync();return next;
  }),async(copy,source,proposedTitle)=>syncService.mutateLocal(async()=>{
    let title=proposedTitle,index=2;while(db.books.some(item=>item.id!==copy.id&&item.title===title))title=`${proposedTitle}-${index++}`;
    const updated:Book={...copy,title,author:source.author,cover:source.cover,settings:source.settings,derivedFromBookId:source.id,metadataEdited:true,metadataUpdatedAt:new Date().toISOString(),metadataDeviceId:syncPrefs().deviceId};
    updateBook(updated);await persist();notifySync(syncService.getStatus(),true);if(syncPrefs().enabled)syncService.scheduleSync();return updated;
  }),hash=>db.books.find(item=>item.contentHash===hash));
  registerPdfExport(root,validBook,id=>db.annotations.filter(item=>item.bookId===id));
  ipcMain.handle('prepare-book-drag',async(_event,id:string)=>{await prepareExport(id)});
  // Several books dragged out of the Library at once (Finder copies every file).
  ipcMain.on('start-books-drag',async(event,ids:unknown)=>{
    try{
      const list=(Array.isArray(ids)?ids:[]).filter((id):id is string=>typeof id==='string').slice(0,200);if(!list.length)return;
      const prepared=await Promise.all(list.map(id=>prepareExport(id)));
      if(!event.sender.isDestroyed())event.sender.startDrag({file:prepared[0].file,files:prepared.map(item=>item.file),icon:prepared[0].icon} as Electron.Item);
    }catch(error){if(!event.sender.isDestroyed())event.sender.send('export-error',String(error))}
  });
  ipcMain.on('start-book-drag',async(event,id:string)=>{
    try{const prepared=await prepareExport(id);if(!event.sender.isDestroyed())event.sender.startDrag(prepared)}
    catch(error){if(!event.sender.isDestroyed())event.sender.send('export-error',String(error))}
  });
  ipcMain.handle('share-book',async(event,id:string)=>{
    const prepared=await prepareExport(id),window=BrowserWindow.fromWebContents(event.sender);
    if(window)new ShareMenu({filePaths:[prepared.file]}).popup({window});
  });
  ipcMain.handle('reveal-book',async(_event,id:string)=>{shell.showItemInFolder((await prepareExport(id)).file)});
  ipcMain.handle('export-book',async(event,id:string)=>{
    const prepared=await prepareExport(id),window=BrowserWindow.fromWebContents(event.sender);
    if(!window)return false;
    const result=await dialog.showSaveDialog(window,{title:t('book.export'),defaultPath:path.join(app.getPath('downloads'),path.basename(prepared.file))});
    if(result.canceled||!result.filePath)return false;
    // Publish a complete copy even when the Save dialog authorized replacement.
    const destination=result.filePath;
    const temporary=path.join(path.dirname(destination),'.eduba-'+crypto.randomUUID()+'.tmp');
    await fs.copyFile(prepared.file,temporary,fsConstants.COPYFILE_EXCL|fsConstants.COPYFILE_FICLONE);
    try{await fs.rename(temporary,destination);return true}
    finally{await fs.rm(temporary,{force:true}).catch(()=>{})}
  });
  ipcMain.handle('titlebar-pointer',event=>{
    const window=BrowserWindow.fromWebContents(event.sender);
    if(!window||!window.isFocused()||!window.isVisible()||window.isMinimized())return null;
    const bounds=window.getContentBounds(),cursor=screen.getCursorScreenPoint();
    if(cursor.x<bounds.x||cursor.x>=bounds.x+bounds.width||cursor.y<bounds.y||cursor.y>=bounds.y+bounds.height)return null;
    const zoom=event.sender.getZoomFactor();
    return {x:(cursor.x-bounds.x)/zoom,y:(cursor.y-bounds.y)/zoom};
  });
  ipcMain.on('external-file-ready',()=>{externalFileReady=true;void deliverOpenFiles()});
  ipcMain.handle('load',()=>db);
  // "Set as Default" for one reading mode: stored per Mac (never synced). The renderer applies it to every book
  // through its ordinary, ordered book saves, so no in-flight save can bring old values back.
  ipcMain.handle('set-reader-default',async(_event,mode:unknown,values:unknown)=>{
    if(!MODES.includes(mode as Mode)||!values||typeof values!=='object')throw new Error(message('error.sync'));
    const m=mode as Mode,incoming=values as Partial<LayoutDimensions>&{theme?:unknown;backdrop?:unknown},chosen:Partial<LayoutDimensions>={};
    if('pdfProfile' in incoming){
      const prefs=db.preferences.readerDefaults;
      db.preferences.readerDefaults=normalizeReaderDefaults({...prefs,pdfModes:{...prefs?.pdfModes,[m]:incoming.pdfProfile}});
      await persist();return db.preferences.readerDefaults;
    }
    for(const key of adjustableKeys(m)){const value=incoming[key];if(key==='align'?value==='left'||value==='justify':key==='fitWidth'||key==='fitHeight'?typeof value==='boolean':typeof value==='number'&&Number.isFinite(value))(chosen as Record<string,unknown>)[key]=value}
    db.preferences.readerDefaults=normalizeReaderDefaults({...db.preferences.readerDefaults,theme:incoming.theme??db.preferences.readerDefaults?.theme,backdrop:incoming.backdrop??db.preferences.readerDefaults?.backdrop,[m]:{...normalizeSettings({}).layoutByMode[m],...db.preferences.readerDefaults?.[m],...chosen}});
    await persist();return db.preferences.readerDefaults;
  });
  ipcMain.handle('set-apple-books',(_event,enabled:unknown)=>setAppleBooksEnabled(enabled===true));
  ipcMain.handle('save-locale',async(_event,locale:string)=>{if(locale!=='ko'&&locale!=='en')throw new Error(message('error.locale'));db.preferences.locale=locale;setLocale(locale);updateAppMenu();await persist();for(const window of BrowserWindow.getAllWindows())window.webContents.send('locale-changed',locale)});
  ipcMain.handle('save-library-view',async(_event,view:string)=>{if(view!=='grid'&&view!=='list')throw new Error(message('error.libraryView'));db.preferences.libraryView=view;await persist()});
  ipcMain.handle('import',async()=>{
    const result=await dialog.showOpenDialog({properties:['openFile','multiSelections'],filters:[{name:t('dialog.books'),extensions:[...allowed]}]});
    return importBookPaths(result.canceled?[]:result.filePaths);
  });
  ipcMain.handle('import-dropped',(_event,paths:unknown)=>{
    if(!Array.isArray(paths))throw new Error(message('import.invalidFile'));
    return importBookPaths(paths);
  });
  ipcMain.handle('read',async(_event,id:string)=>{const book=validBook(id);if(book.format==='pdf'){
    try{if(!book.fileName)throw Object.assign(new Error('Missing PDF'),{code:'ENOENT'});const source=file(book.fileName),stat=await fs.stat(source);if(!stat.isFile()||!stat.size)throw new Error('Empty or non-file PDF');const bytes=await fs.readFile(source,{signal:AbortSignal.timeout(120000)});return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}catch(error){console.error('PDF read failed:',error);throw new Error(message((error as NodeJS.ErrnoException).code==='ENOENT'?'pdf.missing':'pdf.readFailed'))}
  }if(!book.fileName)throw new Error(message('error.fileMissing'));const bytes=await fs.readFile(file(book.fileName));return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  ipcMain.handle('save-book',async(_event,incoming:Book)=>{
    const old=validBook(incoming.id);const next={...old,finished:typeof incoming.finished==='boolean'?incoming.finished:old.finished,title:incoming.title,author:incoming.author,position:incoming.position,settings:normalizeSettings(incoming.settings),cover:storeCover(incoming.cover),metadataEdited:incoming.metadataEdited,lastOpenedAt:incoming.lastOpenedAt,appleBooksPosition:incoming.appleBooksPosition};
    if(incoming.position!==old.position)next.positionUpdatedAt=new Date().toISOString();
    if(next.finished!==old.finished||incoming.metadataEdited!==old.metadataEdited||incoming.title!==old.title||incoming.author!==old.author||next.cover!==old.cover){next.metadataUpdatedAt=new Date().toISOString();next.metadataDeviceId=syncPrefs().deviceId}
    updateBook(next);persistSoon();if(syncPrefs().enabled)syncService.scheduleSync();
  });
  // Folders: deleting one moves its books and subfolders to its parent; no book is deleted.
  const folderName=(name:unknown)=>{const value=typeof name==='string'?name.trim().slice(0,120):'';if(!value)throw new Error(message('error.folderName'));return value};
  const validFolder=(id:unknown)=>{if(id===null)return null;const folder=db.folders!.find(item=>item.id===id);if(!folder)throw new Error(message('error.libraryFolderMissing'));return folder};
  const changedLibrary=async()=>{await persist();notifySync(syncService.getStatus(),true);if(syncPrefs().enabled)syncService.scheduleSync()};
  // Folder edits and book moves carry a timestamp and device so folder sync can pick the newer side.
  const stamp=()=>({updatedAt:new Date().toISOString(),deviceId:syncPrefs().deviceId});
  const moveBook=(book:Book,folderId:string|undefined)=>{if(book.folderId===folderId)return;book.folderId=folderId;const {updatedAt,deviceId}=stamp();book.metadataUpdatedAt=updatedAt;book.metadataDeviceId=deviceId};
  ipcMain.handle('create-folder',async(_event,name:unknown,parentId:unknown)=>{const folder:LibraryFolder={id:crypto.randomUUID(),name:folderName(name),parentId:validFolder(parentId??null)?.id??null,createdAt:Date.now(),...stamp()};db.folders!.push(folder);await changedLibrary();return folder});
  ipcMain.handle('rename-folder',async(_event,id:unknown,name:unknown)=>{const folder=validFolder(id)!;folder.name=folderName(name);Object.assign(folder,stamp());await changedLibrary()});
  ipcMain.handle('delete-folder',async(_event,id:unknown)=>{const folder=validFolder(id)!;for(const book of db.books)if(book.folderId===folder.id)moveBook(book,folder.parentId??undefined);for(const child of db.folders!)if(child.parentId===folder.id)Object.assign(child,{parentId:folder.parentId},stamp());db.folders=db.folders!.filter(item=>item.id!==folder.id);await syncService.recordFolderDeletion(folder);await changedLibrary()});
  ipcMain.handle('move-books',async(_event,ids:unknown,folderId:unknown)=>{const target=validFolder(folderId??null);const list=new Set(Array.isArray(ids)?ids:[]);for(const book of db.books)if(list.has(book.id))moveBook(book,target?.id);await changedLibrary()});
  ipcMain.handle('delete-books',async(_event,ids:unknown)=>{
    const list=(Array.isArray(ids)?ids:[]).filter((id):id is string=>typeof id==='string');
    await syncService.mutateLocal(async()=>{for(const id of list){const book=db.books.find(item=>item.id===id);if(!book)continue;await syncService.recordBookDeletion(book);removeBook(id);if(book.fileName)await fs.rm(file(book.fileName),{force:true});if(book.sourceFileName)await fs.rm(file(book.sourceFileName),{force:true})}await persist()});
    if(syncPrefs().enabled)syncService.scheduleSync();
  });
  ipcMain.handle('delete-book',async(_event,id:string)=>syncService.mutateLocal(async()=>{const book=validBook(id);await syncService.recordBookDeletion(book);removeBook(id);await persist();if(book.fileName)await fs.rm(file(book.fileName),{force:true});if(book.sourceFileName)await fs.rm(file(book.sourceFileName),{force:true});if(syncPrefs().enabled)syncService.scheduleSync()}));
  ipcMain.handle('save-annotation',async(_event,incoming:Annotation)=>{
    validBook(incoming.bookId);const previous=db.annotations.find(item=>item.id===incoming.id);
    const annotation={...incoming,updatedAt:new Date().toISOString(),deviceId:syncPrefs().deviceId,createdAt:previous?.createdAt||incoming.createdAt};
    upsertAnnotation(annotation);await persist();if(syncPrefs().enabled)syncService.scheduleSync();
  });
  ipcMain.handle('delete-annotation',async(_event,id:string)=>syncService.mutateLocal(async()=>{const annotation=db.annotations.find(item=>item.id===id);if(annotation)await syncService.recordAnnotationDeletion(annotation);removeAnnotation(id);await persist();if(syncPrefs().enabled)syncService.scheduleSync()}));
  ipcMain.handle('choose-sync-folder',async()=>{const result=await dialog.showOpenDialog({title:t('sync.folder'),buttonLabel:t('common.choose'),properties:['openDirectory','createDirectory']});return result.canceled?null:result.filePaths[0]||null});
  ipcMain.handle('save-sync-preferences',async(_event,patch:Partial<Pick<SyncPreferences,'enabled'|'syncBookFiles'|'folderPath'>>)=>{
    if(patch.folderPath){const selected=path.resolve(patch.folderPath);if(overlapsPath(root,selected)||overlapsPath(selected,root))throw new Error(message('error.folderOverlap'))}
    return syncService.mutateLocal(async()=>{
      const resolved=patch.folderPath?await resolveMovedSyncFolder(patch.folderPath):patch.folderPath;
      db.preferences.sync={...syncPrefs(),...patch,...(resolved!==undefined?{folderPath:resolved}:{})};
      await persist();
      await syncService.configureWatcher();
      return syncPrefs();
    });
  });
  ipcMain.handle('get-sync-status',()=>syncService.getStatus());
  ipcMain.handle('sync-now',()=>syncService.syncNow());
  ipcMain.handle('disconnect-sync',async()=>syncService.mutateLocal(async()=>{db.preferences.sync={...syncPrefs(),enabled:false,folderPath:''};await persist();await syncService.configureWatcher()}));
  ipcMain.on('sync-update-request',event=>event.sender.send('sync-update',{store:db,status:syncService.getStatus()}));
  applicationInitialized=true;await makeWindow();
  if(appleBooksEnabled())void syncAppleBooks(); // Apple Books is read once per launch (and when the toggle is turned on)
}).catch(error=>{dialog.showErrorBox(t('app.startError'),resolveMessage(error instanceof Error?error.message:String(error)));app.quit()});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
app.on('before-quit',event=>{
  if(event.defaultPrevented)return;
  if(persistTimer||writing){event.preventDefault();void flushLibrary().catch(error=>console.error('Library save failed:',error)).finally(()=>app.quit());return}
  void syncService?.dispose();
});
app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)void makeWindow()});
