import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const temp=await fs.mkdtemp(path.join(os.tmpdir(),'folio-sync-tests-'));
const bundle=path.join(temp,'syncService.cjs');
await build({entryPoints:['src/main/syncService.ts'],bundle:true,platform:'node',format:'cjs',outfile:bundle});
const {SyncService}=createRequire(import.meta.url)(bundle);
const sharedSettings=width=>({mode:'single',theme:'paper',koreanFontFamily:'Apple SD Gothic Neo',latinFontFamily:'Georgia',fontSize:19,lineHeight:1.7,letterSpacing:0,paragraphSpacing:1,pageMargin:58,verticalMargin:58,align:'left',layoutByMode:{single:{contentWidth:width,contentHeight:1000},spread:{contentWidth:1800,contentHeight:900},scroll:{contentWidth:800,contentHeight:1200}}});

function device(root,id,folder,books=[],annotations=[],syncBookFiles=false){
  const state={books,annotations,folders:[],preferences:{sync:{enabled:false,folderPath:folder,syncBookFiles,deviceId:id}}};
  const host={root,deviceId:id,deviceName:id,getState:()=>state,
    updateBook:book=>{const index=state.books.findIndex(item=>item.id===book.id);if(index<0)state.books.push(book);else state.books[index]=book},
    removeBook:id=>{state.books=state.books.filter(book=>book.id!==id);state.annotations=state.annotations.filter(annotation=>annotation.bookId!==id)},
    upsertAnnotation:annotation=>{const index=state.annotations.findIndex(item=>item.id===annotation.id);if(index<0)state.annotations.push(annotation);else state.annotations[index]=annotation},
    removeAnnotation:id=>{state.annotations=state.annotations.filter(annotation=>annotation.id!==id)},persist:async()=>{},emit:()=>{},
    upsertFolder:folder=>{const index=state.folders.findIndex(item=>item.id===folder.id);if(index<0)state.folders.push(folder);else state.folders[index]=folder},
    removeFolder:(id,parentId)=>{for(const book of state.books)if(book.folderId===id)book.folderId=parentId??undefined;for(const child of state.folders)if(child.parentId===id)child.parentId=parentId;state.folders=state.folders.filter(item=>item.id!==id)}};
  return {state,host,service:new SyncService(host)};
}

try{
  const folder=path.join(temp,'shared'),rootA=path.join(temp,'mac-mini'),rootB=path.join(temp,'macbook');
  await fs.mkdir(folder,{recursive:true});
  await fs.mkdir(path.join(rootA,'books'),{recursive:true});await fs.mkdir(path.join(rootB,'books'),{recursive:true});
  const bytes=Buffer.from('fixture book contents');const hash=crypto.createHash('sha256').update(bytes).digest('hex');
  const localName=`${hash}.epub`;await fs.writeFile(path.join(rootA,'books',localName),bytes);await fs.writeFile(path.join(rootB,'books','local-copy.epub'),bytes);
  const book=(id,fileName,width)=>({id,title:'Sync fixture',author:'Writer',format:'epub',fileName,contentHash:hash,fileHash:hash,addedAt:1000,lastOpenedAt:0,position:'cfi-a',positionUpdatedAt:'2026-09-25T20:00:00.000Z',metadataUpdatedAt:'2026-09-25T19:00:00.000Z',metadataDeviceId:'device-a',settings:sharedSettings(width)});
  const a=device(rootA,'device-a',folder,[book(hash,localName,1210)]);
  const b=device(rootB,'device-b',folder,[book('local-id','local-copy.epub',760)],[],true);
  await a.service.initialize();await b.service.initialize();a.state.preferences.sync.enabled=true;b.state.preferences.sync.enabled=true;

  await a.service.syncNow();
  await assert.rejects(fs.stat(path.join(folder,'books',hash,'file','original.epub')));
  await b.service.syncNow();
  assert.equal(b.state.books.length,1,'matching content hash must not create a duplicate');
  assert.equal(b.state.books[0].fileName,'local-copy.epub','metadata-only sync keeps local book file');
  const metadataPath=path.join(folder,'books',hash,'metadata.json');
  // Cloud providers can publish metadata before materializing the new bytes.
  const remotePath=path.join(folder,'books',hash,'file','original.epub');
  const previous=JSON.parse(await fs.readFile(metadataPath,'utf8'));
  const delayed={...previous,file:{...previous.file,updatedAt:'2030-01-01T00:00:00Z',deviceId:'other',sha256:'a'.repeat(64)}};
  await fs.writeFile(metadataPath,JSON.stringify(delayed));
  await fs.unlink(remotePath);
  const pending=await b.service.syncNow();
  assert.equal(pending.state,'error','missing newer remote must not be silently replaced');
  assert.deepEqual(JSON.parse(await fs.readFile(metadataPath,'utf8')),delayed);
  await assert.rejects(fs.stat(remotePath),{code:'ENOENT'});
  await fs.writeFile(remotePath,bytes);
  assert.equal((await b.service.syncNow()).state,'error','wrong remote digest');
  assert.deepEqual(await fs.readFile(path.join(rootB,'books','local-copy.epub')),bytes);
  await fs.writeFile(metadataPath,JSON.stringify(previous));
  const bad=path.join(folder,'books',hash,'tombstones','book.json');
  await fs.mkdir(path.dirname(bad),{recursive:true});
  await fs.writeFile(bad,JSON.stringify({schemaVersion:1,kind:'book',bookId:hash,id:'wrong',deletedAt:'2030-01-01T00:00:00Z',deviceId:'other'}));
  assert.equal((await b.service.syncNow()).state,'error');
  assert.equal(b.state.books.length,1);
  await fs.unlink(bad);
  assert.equal((await b.service.syncNow()).state,'synced');
  const priorSuccess=b.state.preferences.sync.lastSyncAt='2025-01-01T00:00:00.000Z';
  const persist=b.host.persist;
  b.host.persist=async()=>{throw new Error('simulated disk failure')};
  assert.equal((await b.service.syncNow()).state,'error');
  assert.equal(b.state.preferences.sync.lastSyncAt,priorSuccess);
  b.host.persist=persist;
  assert.equal((await b.service.syncNow()).state,'synced');
  const legacyMetadata=JSON.parse(await fs.readFile(metadataPath,'utf8'));
  assert.ok(!('settings' in legacyMetadata),'Reading preferences are excluded from outgoing metadata');
  const localSettings=structuredClone(b.state.books[0].settings);
  legacyMetadata.settings={...sharedSettings(1210),mode:'spread',theme:'dark',backdrop:'black',text:{single:{fontSize:30}}};
  legacyMetadata.updatedAt='2026-09-25T19:30:00.000Z';
  await fs.writeFile(metadataPath,JSON.stringify(legacyMetadata));
  await b.service.syncNow();
  assert.deepEqual(b.state.books[0].settings,localSettings,'Legacy sync cannot override any local reading setting');
  assert.ok(!('settings' in JSON.parse(await fs.readFile(metadataPath,'utf8'))),'Legacy settings are removed during sync');
  b.state.preferences.readerDefaults={theme:'linen',backdrop:'black',scroll:{contentWidth:810}};
  Object.assign(a.state.books[0],{title:'Edited library title',author:'',metadataEdited:true,metadataUpdatedAt:new Date().toISOString()});
  await a.service.syncNow();await b.service.syncNow();
  assert.equal(b.state.books[0].title,'Edited library title','manual title sync');
  assert.equal(b.state.books[0].author,'','explicitly cleared author sync');
  assert.equal(b.state.books[0].metadataEdited,true,'manual metadata survives enrichment on other devices');
  a.state.preferences.sync.syncBookFiles=true;
  await a.service.syncNow();await b.service.syncNow();
  assert.deepEqual(await fs.readFile(path.join(rootB,'books','local-copy.epub')),bytes);
  assert.equal(b.state.books[0].settings.layoutByMode.single.contentWidth,760,'remote settings must not replace device geometry');

  const mobi=Buffer.from('original MOBI bytes');const mobiId=crypto.createHash('sha256').update(mobi).digest('hex');const converted=Buffer.from('converted EPUB bytes');const convertedHash=crypto.createHash('sha256').update(converted).digest('hex');
  await fs.writeFile(path.join(rootA,'books',mobiId+'.epub'),converted);await fs.writeFile(path.join(rootA,'books',mobiId+'.original.mobi'),mobi);
  a.state.books.push({...book(mobiId,mobiId+'.epub',1400),contentHash:mobiId,fileHash:convertedHash,sourceFileName:mobiId+'.original.mobi',sourceFormat:'mobi'});
  await a.service.syncNow();await b.service.syncNow();
  const importedMobi=b.state.books.find(item=>item.contentHash===mobiId);
  assert.equal(importedMobi.settings.theme,'eduba','Newly synced books inherit this device’s theme default');
  assert.equal(importedMobi.settings.backdrop,'black','Newly synced books inherit this device’s backdrop default');
  assert.equal(importedMobi.settings.layoutByMode.scroll.contentWidth,810,'Newly synced books inherit this device’s page width');
  assert.ok(importedMobi?.sourceFileName,'the converted book and original MOBI are both available');
  assert.deepEqual(await fs.readFile(path.join(rootB,'books',importedMobi.sourceFileName)),mobi);

  await fs.rm(path.join(rootB,'books',importedMobi.fileName));
  await fs.rm(path.join(rootB,'books',importedMobi.sourceFileName));
  await b.service.syncNow();
  const recovered=b.state.books.find(item=>item.contentHash===mobiId);
  assert.deepEqual(await fs.readFile(path.join(rootB,'books',recovered.fileName)),converted,'missing local reading files must be restored despite cached hashes');
  assert.deepEqual(await fs.readFile(path.join(rootB,'books',recovered.sourceFileName)),mobi,'missing original MOBI files must be restored');
  a.state.preferences.sync.syncBookFiles=false;
  a.state.books.find(item=>item.contentHash===mobiId).metadataUpdatedAt=new Date().toISOString();
  await a.service.syncNow();
  const retained=JSON.parse(await fs.readFile(path.join(folder,'books',mobiId,'metadata.json'),'utf8'));
  assert.ok(retained.file&&retained.sourceFile,'metadata updates with file sync off retain both cloud file references');
  a.state.preferences.sync.syncBookFiles=true;

  const textOriginal=Buffer.from('Original Markdown document'),textId=crypto.createHash('sha256').update(textOriginal).digest('hex');
  const textFile=textId+'.md';await fs.writeFile(path.join(rootA,'books',textFile),textOriginal);
  a.state.books.push({...book(textId,textFile,800),format:'md',contentHash:textId,fileHash:textId});
  await a.service.syncNow();await b.service.syncNow();
  const revised=Buffer.from('Edited Markdown document'),revisionHash=crypto.createHash('sha256').update(revised).digest('hex');
  await a.service.mutateLocal(async()=>{await fs.writeFile(path.join(rootA,'books',textFile),revised);Object.assign(a.state.books.find(book=>book.id===textId),{syncId:textId,contentHash:revisionHash,fileHash:revisionHash,contentUpdatedAt:'2026-09-27T10:00:00Z',contentDeviceId:'device-a'})});
  await a.service.syncNow();await b.service.syncNow();
  let remoteText=b.state.books.find(book=>book.syncId===textId);
  assert.equal(remoteText.contentHash,revisionHash,'edited content hash is independent of stable sync identity');
  assert.deepEqual(await fs.readFile(path.join(rootB,'books',remoteText.fileName)),revised,'edited MD sync replaces stale bytes under the same book identity');
  assert.equal(b.state.books.filter(book=>(book.syncId||book.contentHash)===textId).length,1);
  const latestText=Buffer.from('Latest edit from MacBook'),latestHash=crypto.createHash('sha256').update(latestText).digest('hex');
  await b.service.mutateLocal(async()=>{await fs.writeFile(path.join(rootB,'books',remoteText.fileName),latestText);Object.assign(remoteText,{contentHash:latestHash,fileHash:latestHash,contentUpdatedAt:'2026-09-27T11:00:00Z',contentDeviceId:'device-b'})});
  await b.service.syncNow();await a.service.syncNow();
  assert.deepEqual(await fs.readFile(path.join(rootA,'books',a.state.books.find(book=>book.id===textId).fileName)),latestText,'reverse MD sync retains newest file revision');
  assert.equal(a.state.books.find(book=>book.id===textId).contentHash,latestHash);
  const first={id:'annotation-a',bookId:hash,anchor:'cfi-one',quote:'one',color:'yellow',note:'',createdAt:1,updatedAt:'2026-09-25T20:01:00.000Z',deviceId:'device-a'};
  const second={id:'annotation-b',bookId:'local-id',anchor:'cfi-two',quote:'two',color:'blue',note:'',createdAt:2,updatedAt:'2026-09-25T20:02:00.000Z',deviceId:'device-b'};
  a.state.annotations.push(first);b.state.annotations.push(second);
  await a.service.syncNow();await b.service.syncNow();await a.service.syncNow();
  assert.deepEqual(new Set(a.state.annotations.map(item=>item.id)),new Set(['annotation-a','annotation-b']));
  assert.deepEqual(new Set(b.state.annotations.map(item=>item.id)),new Set(['annotation-a','annotation-b']));

  const annotationA=a.state.annotations.find(item=>item.id==='annotation-a');annotationA.note='earlier edit';annotationA.updatedAt='2026-09-25T20:05:00.000Z';
  await a.service.syncNow();
  const annotationB=b.state.annotations.find(item=>item.id==='annotation-a');annotationB.note='latest edit';annotationB.updatedAt='2026-09-25T20:06:00.000Z';annotationB.deviceId='device-b';
  await b.service.syncNow();await a.service.syncNow();
  assert.equal(a.state.annotations.find(item=>item.id==='annotation-a').note,'latest edit');

  await a.service.recordAnnotationDeletion(a.state.annotations.find(item=>item.id==='annotation-a'));
  a.state.annotations=a.state.annotations.filter(item=>item.id!=='annotation-a');
  await a.service.syncNow();await b.service.syncNow();
  assert.equal(b.state.annotations.some(item=>item.id==='annotation-a'),false,'a tombstone must delete stale local data');

  const offlineNote={id:'annotation-offline-delete',bookId:hash,anchor:'cfi-old',quote:'deleted offline',color:'yellow',note:'',createdAt:3,updatedAt:'2026-09-25T20:03:00.000Z',deviceId:'device-a'};a.state.annotations.push(offlineNote);await a.service.syncNow();
  const rootC=path.join(temp,'macbook-offline');await fs.mkdir(path.join(rootC,'books'),{recursive:true});const stale=book('local-c', 'local-copy.epub',830);const c=device(rootC,'device-c',folder,[stale],[{...offlineNote,bookId:'local-c'}]);await c.service.initialize();await c.service.recordAnnotationDeletion(c.state.annotations[0]);c.state.annotations=[];c.state.preferences.sync.enabled=true;await c.service.syncNow();assert.equal(c.state.annotations.some(item=>item.id===offlineNote.id),false,'a local pending tombstone blocks a stale cloud annotation before upload');await c.service.dispose();

  const positions=path.join(folder,'books',hash,'positions');await fs.mkdir(positions,{recursive:true});
  await fs.writeFile(path.join(positions,'device-b.json'),JSON.stringify({schemaVersion:1,bookId:hash,deviceId:'device-b',location:{type:'epub-cfi',value:'moved-backward'},progress:.1,updatedAt:'2026-09-25T22:00:00.000Z'}));
  await b.service.syncNow();
  assert.equal(b.state.books[0].position,'moved-backward','the newest timestamp wins even if its progress is lower');
  assert.equal(b.service.getStatus().state,'synced');
  const removed=a.state.books.find(item=>item.contentHash===hash);await a.service.recordBookDeletion(removed);a.state.books=a.state.books.filter(item=>item.contentHash!==hash);await a.service.syncNow();await b.service.syncNow();assert.equal(b.state.books.some(item=>item.contentHash===hash),false,'book deletion tombstone removes the remote library entry');
  const restored={...book(hash,localName,1210),metadataUpdatedAt:new Date(Date.now()+60_000).toISOString(),metadataDeviceId:'device-a'};a.state.books.push(restored);await a.service.syncNow();await b.service.syncNow();assert.equal(b.state.books.some(item=>item.contentHash===hash),true,'a later explicit reimport revives a deleted book');
  await a.service.dispose();await b.service.dispose();
  const watchedFolder=path.join(temp,'watched-sync'),watchedRoot=path.join(temp,'watch-device');await fs.mkdir(watchedFolder,{recursive:true});await fs.mkdir(path.join(watchedRoot,'books'),{recursive:true});const watched=device(watchedRoot,'device-watch',watchedFolder);watched.state.preferences.sync.enabled=true;await watched.service.initialize();await watched.service.syncNow();await new Promise(resolve=>setTimeout(resolve,1700));const stableSyncTime=watched.service.getStatus().lastSyncAt;await new Promise(resolve=>setTimeout(resolve,1500));assert.equal(watched.service.getStatus().lastSyncAt,stableSyncTime,'watcher-triggered writes must not create a sync loop');await watched.service.dispose();
  const offlineFolder=path.join(temp,'reattached-sync'),offlineRoot=path.join(temp,'offline-device');const offline=device(offlineRoot,'device-offline',offlineFolder);offline.state.preferences.sync.enabled=true;await fs.mkdir(path.join(offlineRoot,'books'),{recursive:true});await offline.service.initialize();assert.equal(offline.service.getStatus().state,'error');await fs.mkdir(offlineFolder,{recursive:true});await offline.service.syncNow();assert.equal(offline.service.getStatus().state,'synced');await offline.service.dispose();
  const corruptRoot=path.join(temp,'corrupt-device');await fs.mkdir(corruptRoot,{recursive:true});await fs.writeFile(path.join(corruptRoot,'sync-journal.json'),'{broken');
  const corrupt=device(corruptRoot,'device-corrupt',folder);await corrupt.service.initialize();assert.equal(corrupt.service.getStatus().state,'error');assert.equal((await corrupt.service.syncNow()).state,'error');assert.equal(await fs.readFile(path.join(corruptRoot,'sync-journal.json'),'utf8'),'{broken','corrupt journal is preserved and does not prevent local app startup');await corrupt.service.dispose();
  // A legacy deletion can be consumed without a book directory, including after restart.
  {
    const cloud=path.join(temp,'compact'), local=path.join(temp,'compact-a'), peer=path.join(temp,'compact-b');
    for(const dir of [cloud,local,peer])await fs.mkdir(dir);
    const x=device(local,'first',cloud), y=device(peer,'second',cloud,[book(hash,'',100)]);
    await x.service.initialize();await y.service.initialize();
    x.state.preferences.sync.enabled=y.state.preferences.sync.enabled=true;
    const dir=path.join(cloud,'books',hash), ledger=path.join(cloud,'eduba-deleted-books.json');
    const marker={kind:'book',schemaVersion:1,id:hash,bookId:hash,deletedAt:new Date().toISOString(),deviceId:'first'};
    await fs.mkdir(path.join(dir,'tombstones'),{recursive:true});
    await fs.writeFile(path.join(dir,'tombstones/book.json'),JSON.stringify(marker));
    for(let i=0;i<2;i++){
      assert.equal((await x.service.syncNow()).state,'synced');
      assert.equal(JSON.parse(await fs.readFile(ledger)).books[hash],marker.deletedAt);
      await assert.rejects(fs.stat(dir),{code:'ENOENT'});
    }
    assert.equal((await y.service.syncNow()).state,'synced');
    assert.equal(y.state.books.length,0);
    await x.service.dispose();await y.service.dispose();
    const restarted=device(local,'first',cloud);
    await restarted.service.initialize();restarted.state.preferences.sync.enabled=true;
    assert.equal((await restarted.service.syncNow()).state,'synced');
    assert.deepEqual(JSON.parse(await fs.readFile(ledger)).books,{});
    assert.deepEqual(await fs.readdir(path.join(cloud,'books')),[]);
    await restarted.service.dispose();
  }

  // Library folders sync: create/nest, book moves, rename on the other Mac, delete (contents move up), newer edit wins.
  {
    const shared=path.join(temp,'folders-shared'),rootC=path.join(temp,'mac-c'),rootD=path.join(temp,'mac-d');
    for(const dir of [shared,path.join(rootC,'books'),path.join(rootD,'books')])await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(path.join(rootC,'books',localName),bytes);await fs.writeFile(path.join(rootD,'books',localName),bytes);
    const c=device(rootC,'device-c',shared,[book(hash,localName,900)]),d=device(rootD,'device-d',shared,[book(hash,localName,900)]);
    await c.service.initialize();await d.service.initialize();c.state.preferences.sync.enabled=true;d.state.preferences.sync.enabled=true;
    const at=minute=>new Date(Date.UTC(2026,8,26,10,minute)).toISOString(); // after the fixture metadata, before now (deletions are stamped with the current time)
    const f1='aaaaaaaa-1111-4111-8111-111111111111',f2='bbbbbbbb-2222-4222-8222-222222222222';
    c.state.folders.push({id:f1,name:'Philosophy',parentId:null,createdAt:1,updatedAt:at(1),deviceId:'device-c'},{id:f2,name:'Ancient',parentId:f1,createdAt:2,updatedAt:at(1),deviceId:'device-c'});
    Object.assign(c.state.books[0],{folderId:f2,metadataUpdatedAt:at(2),metadataDeviceId:'device-c'});
    await c.service.syncNow();await d.service.syncNow();
    assert.deepEqual(d.state.folders.map(f=>[f.name,f.parentId]).sort(),[['Ancient',f1],['Philosophy',null]],'folders and nesting arrive on the other Mac');
    assert.equal(d.state.books[0].folderId,f2,'book folder assignment arrives');
    Object.assign(d.state.folders.find(f=>f.id===f1),{name:'Philosophy & Religion',updatedAt:at(3),deviceId:'device-d'});
    await d.service.syncNow();await c.service.syncNow();
    assert.equal(c.state.folders.find(f=>f.id===f1).name,'Philosophy & Religion','rename on the other Mac comes back');
    const removed=c.state.folders.find(f=>f.id===f2);c.state.folders=c.state.folders.filter(f=>f.id!==f2);Object.assign(c.state.books[0],{folderId:f1,metadataUpdatedAt:at(4),metadataDeviceId:'device-c'});
    await c.service.recordFolderDeletion(removed);await c.service.syncNow();await d.service.syncNow();
    assert.ok(!d.state.folders.some(f=>f.id===f2)&&d.state.books[0].folderId===f1,'deleted folder disappears; its book moves to the parent');
    await d.service.syncNow();await c.service.syncNow();assert.ok(!c.state.folders.some(f=>f.id===f2),'deleted folder is not resurrected by the other Mac');
    Object.assign(c.state.folders.find(f=>f.id===f1),{name:'From C',updatedAt:at(5),deviceId:'device-c'});Object.assign(d.state.folders.find(f=>f.id===f1),{name:'From D',updatedAt:at(6),deviceId:'device-d'});
    await c.service.syncNow();await d.service.syncNow();await c.service.syncNow();
    assert.equal(c.state.folders.find(f=>f.id===f1).name,'From D','newer edit wins on both Macs');assert.equal(d.state.folders.find(f=>f.id===f1).name,'From D');
    await c.service.dispose();await d.service.dispose();
  }
  // Completion is book metadata; false explicitly clears it, older records keep local state.
  {
    const dir=path.join(temp,'completion-sync'),ra=path.join(temp,'completion-a'),rb=path.join(temp,'completion-b');
    await fs.mkdir(path.join(ra,'books'),{recursive:true});await fs.mkdir(path.join(rb,'books'),{recursive:true});
    await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(ra,'books','source.epub'),bytes);
    const c=device(ra,'completion-a',dir,[book(hash,'source.epub',900)]),d=device(rb,'completion-b',dir);
    await c.service.initialize();await d.service.initialize();c.state.preferences.sync.enabled=true;d.state.preferences.sync.enabled=true;
    await c.service.syncNow();await d.service.syncNow();
    Object.assign(c.state.books[0],{finished:true,metadataUpdatedAt:new Date().toISOString(),metadataDeviceId:'completion-a'});
    await c.service.syncNow();await d.service.syncNow();assert.equal(d.state.books[0].finished,true,'completion syncs to another Mac');
    Object.assign(d.state.books[0],{finished:false,metadataUpdatedAt:new Date(Date.now()+1000).toISOString(),metadataDeviceId:'completion-b'});
    await d.service.syncNow();await c.service.syncNow();assert.equal(c.state.books[0].finished,false,'unmarking syncs explicitly');
    c.state.books[0].finished=true;
    const target=path.join(dir,'books',hash,'metadata.json'),legacy=JSON.parse(await fs.readFile(target,'utf8'));
    delete legacy.finished;legacy.updatedAt=new Date(Date.now()+2000).toISOString();await fs.writeFile(target,JSON.stringify(legacy));
    await c.service.syncNow();assert.equal(c.state.books[0].finished,true,'legacy metadata without a completion flag preserves local state');
    const malformed=JSON.parse(await fs.readFile(target,'utf8'));malformed.updatedAt=new Date(Date.now()+3000).toISOString();
    malformed.settings={mode:'invalid',theme:'bad',koreanFontFamily:null,text:{single:{fontSize:'bad',contentWidth:1,lineHeight:-5},spread:{fontSize:null}},layoutByMode:{single:{contentWidth:1}}};
    const localSettings=structuredClone(c.state.books[0].settings);
    await fs.writeFile(target,JSON.stringify(malformed));await c.service.syncNow();
    assert.deepEqual(c.state.books[0].settings,localSettings,'Malformed legacy settings are ignored');
    await c.service.dispose();await d.service.dispose();
  }
  // Simulate rapid deletion requests and check the on-disk journal after a restart.
  {
    const root=path.join(temp,'concurrent');
    const fixture=device(root,'dev',folder,[book(hash,localName,1000)]);
    await fixture.service.initialize();
    const records=Array.from({length:24},(_,i)=>({...first,id:'parallel-'+i}));
    await Promise.all(records.map(item=>fixture.service.recordAnnotationDeletion(item)));
    await fixture.service.dispose();
    const saved=JSON.parse(await fs.readFile(path.join(root,'sync-journal.json'),'utf8'));
    assert.deepEqual(saved.annotations.map(item=>item.id).sort(),records.map(item=>item.id).sort());
    assert.deepEqual((await fs.readdir(root)).filter(name=>name.endsWith('.tmp')),[]);
    const restarted=device(root,'dev',folder);
    await restarted.service.initialize();
    assert.equal(restarted.service.getStatus().state,'disabled');
    await restarted.service.dispose();
  }
  console.log('Sync service integration cases passed.');
}finally{await fs.rm(temp,{recursive:true,force:true})}
