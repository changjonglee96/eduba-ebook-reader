import {batch,loadIndex,canRetire,ledgerName} from './deletionIndex';
import {compactMarkers,pruneDeletedBook} from './syncCleanup';
import {message} from '../shared/i18n';
import fs from 'node:fs/promises';
import {constants,watch as watchFs,type FSWatcher} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {EventEmitter} from 'node:events';
import type {LibraryFolder,Annotation,Book,Format,ReaderDefaults,SyncPreferences,SyncStatus} from '../shared/types';
import {initialReaderSettings} from '../shared/types';

const SCHEMA_VERSION=1;
type SyncFile={name:string;size:number;sha256:string;updatedAt?:string;deviceId?:string};
type SyncMetadata={finished?:boolean;schemaVersion:number;bookId:string;deviceId:string;title:string;author:string;folderId?:string|null;format:Format;sourceFormat?:Format;metadataEdited?:boolean;derivedFromBookId?:string;cover?:string;addedAt:number;updatedAt:string;contentHash:string;settings?:unknown;file?:SyncFile;sourceFile?:SyncFile};
type PositionRecord={schemaVersion:number;bookId:string;deviceId:string;location:{type:string;value:string};progress?:number;updatedAt:string};
type SyncAnnotation=Annotation&{schemaVersion:number;bookId:string;deviceId:string;updatedAt:string};
type Tombstone={receipt?:string;schemaVersion:number;id:string;bookId:string;deletedAt:string;deviceId:string;kind:'annotation'|'book'};
// Library folders: folders/<id>.json holds the latest record per folder; a deleted folder is the same record
// with deleted:true (its tombstone). Newer updatedAt wins, device id breaks ties.
type FolderRecord={schemaVersion:number;kind:'folder';id:string;name:string;parentId:string|null;createdAt:number;updatedAt:string;deviceId:string;deleted?:boolean};
type FolderTombstone={id:string;parentId:string|null;deletedAt:string;deviceId:string};
type SyncState={books:Book[];annotations:Annotation[];folders?:LibraryFolder[];preferences:{sync?:SyncPreferences;readerDefaults?:ReaderDefaults}};
type Host={root:string;deviceId:string;deviceName:string;getState:()=>SyncState;updateBook:(book:Book)=>void;removeBook:(id:string)=>void;upsertAnnotation:(annotation:Annotation)=>void;removeAnnotation:(id:string)=>void;persist:()=>Promise<void>;emit:(status:SyncStatus)=>void;upsertFolder?:(folder:LibraryFolder)=>void;removeFolder?:(id:string,parentId:string|null)=>void;exportCover?:(cover:string|undefined)=>string|undefined};

function iso(value?:string|number){if(typeof value==='number')return new Date(value).toISOString();return value||new Date(0).toISOString()}
function time(value?:string|number){const result=typeof value==='number'?value:Date.parse(value||'');return Number.isFinite(result)?result:0}
function versionWins(aTime?:string|number,aDevice='',bTime?:string|number,bDevice=''){return time(aTime)>time(bTime)||(time(aTime)===time(bTime)&&aDevice>bDevice)}
function safeId(value:string){return /^[a-f0-9-]{16,128}$/i.test(value)}
function validAnnotation(value:SyncAnnotation,name:string,bookId:string){return value.schemaVersion===SCHEMA_VERSION&&value.bookId===bookId&&/^[a-z0-9_-]{1,128}$/i.test(value.id)&&name===`${value.id}.json`&&typeof value.anchor==='string'&&typeof value.quote==='string'&&typeof value.color==='string'&&typeof value.note==='string'&&Number.isFinite(Number(value.createdAt))}
export async function hashFile(filePath:string,signal?:AbortSignal){const hash=crypto.createHash('sha256');for await(const chunk of (await import('node:fs')).createReadStream(filePath,{signal}))hash.update(chunk);return hash.digest('hex')}
async function atomicWrite(filePath:string,data:string,tag:string){
  await fs.mkdir(path.dirname(filePath),{recursive:true});
  try{if(await fs.readFile(filePath,'utf8')===data)return}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
  const temp=filePath+'.'+tag+'.'+crypto.randomUUID()+'.tmp';
  const handle=await fs.open(temp,'wx');
  try{
    try{await handle.writeFile(data,'utf8');await handle.sync()}finally{await handle.close()}
    await fs.rename(temp,filePath);
  }finally{await fs.rm(temp,{force:true})}
}

// Validate the exact snapshot being published, even if the provider replaces the source mid-copy.
async function copyVerified(source:string,target:string,expected:SyncFile,reason:string){
  const temp=target+'.'+crypto.randomUUID()+'.tmp';
  await fs.mkdir(path.dirname(target),{recursive:true});
  try{
    await fs.copyFile(source,temp,constants.COPYFILE_EXCL);
    if((await fs.stat(temp)).size!==expected.size||await hashFile(temp)!==expected.sha256)throw new Error(reason);
    await fs.rename(temp,target);
  }finally{await fs.rm(temp,{force:true})}
}

async function readAnnotations(dir:string){
  const names=(await fs.readdir(dir)).filter(name=>name.endsWith('.json'));
  const rows:Array<[string,SyncAnnotation|null]>=[];
  // Bound file descriptors and keep merge order deterministic.
  for(let i=0;i<names.length;i+=8){
    const batch=names.slice(i,i+8);
    const values=await Promise.all(batch.map(name=>readJson<SyncAnnotation>(path.join(dir,name))));
    batch.forEach((name,index)=>rows.push([name,values[index]]));
  }
  return rows;
}
async function readJson<T>(filePath:string):Promise<T|null>{try{return JSON.parse(await fs.readFile(filePath,'utf8')) as T}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw new Error(message('error.syncRead',{file:path.basename(filePath)}))}}
function json(value:unknown){return JSON.stringify(value,null,2)+'\n'}
function extension(format:Format){return format==='mobi'?'.mobi':`.${format}`}

export class SyncService extends EventEmitter{
  private status:SyncStatus={state:'disabled',message:message('sync.disabled')};
  private watcher?:FSWatcher;
  private debounce?:NodeJS.Timeout;
  private interval?:NodeJS.Timeout;
  private running?:Promise<SyncStatus>;
  private disposed=false;
  private journal:{annotations:Tombstone[];books:Tombstone[];folders?:FolderTombstone[]}={annotations:[],books:[]};
  private journalPath:string;
  private journalError?:string;
  constructor(private host:Host){super();this.journalPath=path.join(host.root,'sync-journal.json')}
  getStatus(){return this.status}
  async initialize(){
    try{const saved=await readJson<{annotations:Tombstone[];books:Tombstone[];folders?:FolderTombstone[]}>(this.journalPath);if(saved&&(!Array.isArray(saved.annotations)||!Array.isArray(saved.books)))throw new Error(message('error.journalInvalid'));this.journal=saved||{annotations:[],books:[]}}
    catch{this.journalError=message('error.journal');this.setStatus({state:'error',message:this.journalError});return}
    await this.configureWatcher();
  }
  private setStatus(status:SyncStatus){this.status=status;this.host.emit(status);this.emit('status',status)}
  async configureWatcher(){
    if(this.journalError){this.setStatus({state:'error',message:this.journalError});return}
    this.watcher?.close();this.watcher=undefined;if(this.debounce)clearTimeout(this.debounce);this.debounce=undefined;if(this.interval)clearInterval(this.interval);
    const preferences=this.host.getState().preferences.sync;
    if(!preferences?.enabled||!preferences.folderPath){this.setStatus({state:'disabled',message:message('sync.disabled'),lastSyncAt:preferences?.lastSyncAt});return}
    try{
      const folderStat=await fs.stat(preferences.folderPath);if(!folderStat.isDirectory())throw new Error(message('error.notFolder'));
      this.watcher=watchFs(preferences.folderPath,{recursive:true},()=>this.scheduleSync());
      this.watcher.on('error',()=>this.setStatus({state:'error',message:message('error.watch'),lastSyncAt:preferences.lastSyncAt}));
      this.interval=setInterval(()=>this.scheduleSync(),5*60_000);this.interval.unref();
      this.setStatus({state:'idle',message:message('sync.idle'),lastSyncAt:preferences.lastSyncAt});
      if(this.running)void this.running.finally(()=>{const current=this.host.getState().preferences.sync;if(!this.disposed&&current?.enabled&&current.folderPath===preferences.folderPath)void this.syncNow()});else void this.syncNow();
    }catch{this.interval=setInterval(()=>this.scheduleSync(),5*60_000);this.interval.unref();this.setStatus({state:'error',message:message('error.folderAccess'),lastSyncAt:preferences.lastSyncAt})}
  }
  scheduleSync(){
    if(this.disposed)return;
    if(this.debounce)clearTimeout(this.debounce);
    this.debounce=setTimeout(async()=>{
      this.debounce=undefined;
      // An edit made after its book was scanned still needs another pass.
      await this.running;
      if(!this.disposed&&!this.debounce)await this.syncNow();
    },1300);
  }
  async recordAnnotationDeletion(annotation:Annotation){
    const book=this.host.getState().books.find(item=>item.id===annotation.bookId);const stableId=book?await this.ensureBookId(book):undefined;
    const tombstone:Tombstone={schemaVersion:SCHEMA_VERSION,kind:'annotation',id:annotation.id,bookId:stableId||annotation.bookId,deletedAt:new Date().toISOString(),deviceId:this.host.deviceId};
    this.journal.annotations=this.journal.annotations.filter(item=>item.id!==annotation.id);this.journal.annotations.push(tombstone);await this.saveJournal();this.scheduleSync();
  }
  async recordFolderDeletion(folder:LibraryFolder){
    const folders=(this.journal.folders||[]).filter(item=>item.id!==folder.id);
    folders.push({id:folder.id,parentId:folder.parentId,deletedAt:new Date().toISOString(),deviceId:this.host.deviceId});this.journal.folders=folders;
    await this.saveJournal();this.scheduleSync();
  }
  private async mergeFolders(folder:string){
    if(!this.host.upsertFolder||!this.host.removeFolder)return false;
    const dir=path.join(folder,'folders');let names:string[]=[];
    try{names=await fs.readdir(dir)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
    let changed=false;
    for(const name of names){
      if(!name.endsWith('.json'))continue;
      const record=await readJson<FolderRecord>(path.join(dir,name));
      if(!record||record.schemaVersion!==SCHEMA_VERSION||record.kind!=='folder'||!safeId(record.id)||name!==`${record.id}.json`||typeof record.name!=='string')continue;
      const local=(this.host.getState().folders||[]).find(item=>item.id===record.id),tombstone=(this.journal.folders||[]).find(item=>item.id===record.id);
      if(record.deleted){
        if(local&&versionWins(record.updatedAt,record.deviceId,local.updatedAt||iso(local.createdAt),local.deviceId||'')){this.host.removeFolder(record.id,record.parentId);changed=true}
        continue;
      }
      if(tombstone&&versionWins(tombstone.deletedAt,tombstone.deviceId,record.updatedAt,record.deviceId))continue;
      if(!local||versionWins(record.updatedAt,record.deviceId,local.updatedAt||iso(local.createdAt),local.deviceId||'')){
        if(local&&local.name===record.name&&local.parentId===record.parentId&&local.updatedAt===record.updatedAt)continue;
        this.host.upsertFolder({id:record.id,name:record.name,parentId:typeof record.parentId==='string'?record.parentId:null,createdAt:Number(record.createdAt)||0,updatedAt:record.updatedAt,deviceId:record.deviceId});
        if(tombstone)this.journal.folders=(this.journal.folders||[]).filter(item=>item.id!==record.id);
        changed=true;
      }
    }
    return changed;
  }
  private async exportFolders(folder:string){
    const dir=path.join(folder,'folders');await fs.mkdir(dir,{recursive:true});
    const write=async(record:FolderRecord)=>{
      const target=path.join(dir,`${record.id}.json`),old=await readJson<FolderRecord>(target);
      if(old&&old.schemaVersion===SCHEMA_VERSION&&!versionWins(record.updatedAt,record.deviceId,old.updatedAt,old.deviceId))return;
      await atomicWrite(target,json(record),this.host.deviceId);
    };
    for(const item of this.host.getState().folders||[])if(safeId(item.id))await write({schemaVersion:SCHEMA_VERSION,kind:'folder',id:item.id,name:item.name,parentId:item.parentId,createdAt:item.createdAt,updatedAt:item.updatedAt||iso(item.createdAt),deviceId:item.deviceId||this.host.deviceId});
    for(const item of this.journal.folders||[])if(safeId(item.id))await write({schemaVersion:SCHEMA_VERSION,kind:'folder',id:item.id,name:'',parentId:item.parentId??null,createdAt:0,updatedAt:item.deletedAt,deviceId:item.deviceId,deleted:true});
  }
  async recordBookDeletion(book:Book){const id=await this.ensureBookId(book)||book.id;const tombstone:Tombstone={schemaVersion:SCHEMA_VERSION,kind:'book',id,bookId:id,deletedAt:new Date().toISOString(),deviceId:this.host.deviceId};this.journal.books=this.journal.books.filter(item=>item.id!==id);this.journal.books.push(tombstone);await this.saveJournal();this.scheduleSync()}
  private journalWrite=Promise.resolve();
  private async saveJournal(){
    if(this.journalError)throw new Error(this.journalError);
    const snapshot=json(this.journal);
    this.journalWrite=this.journalWrite.catch(()=>{}).then(()=>atomicWrite(this.journalPath,snapshot,this.host.deviceId));
    await this.journalWrite;
  }
  private cloudId(book?:Book){return book?.syncId||book?.contentHash||(/^[a-f0-9]{64}$/i.test(book?.id||'')?book!.id:undefined)}
  private bookFolder(folder:string,id:string){return path.join(folder,'books',id)}
  private async ensureBookId(book:Book){if(book.contentHash)return this.cloudId(book);if(!book.fileName)return undefined;try{book.contentHash=await hashFile(path.join(this.host.root,'books',book.fileName));book.fileHash=book.contentHash;book.metadataUpdatedAt??=iso(book.addedAt);this.host.updateBook(book);return book.contentHash}catch{return undefined}}
  private async ensureLocalHashes(){for(const book of this.host.getState().books)await this.ensureBookId(book);
  }
  private localMutation:Promise<unknown>=Promise.resolve();
  mutateLocal<T>(action:()=>Promise<T>):Promise<T>{
    const task=this.localMutation.catch(()=>{}).then(async()=>{await this.running;return action()});this.localMutation=task;return task;
  }
  async syncNow():Promise<SyncStatus>{
    await this.localMutation.catch(()=>{});
    if(this.journalError){this.setStatus({state:'error',message:this.journalError});return this.status}
    if(this.running)return this.running;
    this.running=this.performSync().finally(()=>{this.running=undefined});return this.running;
  }
  private async performSync():Promise<SyncStatus>{
    const preferences=this.host.getState().preferences.sync;
    if(!preferences?.enabled||!preferences.folderPath){const result={state:'disabled' as const,message:message('sync.disabled'),lastSyncAt:preferences?.lastSyncAt};this.setStatus(result);return result}
    this.setStatus({state:'syncing',message:message('sync.syncing'),lastSyncAt:preferences.lastSyncAt});
    let changed=false;
    try{
      const folder=preferences.folderPath;const rootStat=await fs.stat(folder);if(!rootStat.isDirectory())throw Object.assign(new Error(message('error.folderMissing')),{code:'ENOENT'});await fs.mkdir(path.join(folder,'books'),{recursive:true});await fs.mkdir(path.join(folder,'devices'),{recursive:true});
      const versionPath=path.join(folder,'sync-version.json');const version=await readJson<{schemaVersion:number}>(versionPath);
      if(version&&version.schemaVersion!==SCHEMA_VERSION)throw new Error(message('error.syncVersion'));
      if(!version)await atomicWrite(versionPath,json({schemaVersion:SCHEMA_VERSION,createdAt:new Date().toISOString()}),this.host.deviceId);
      const devicePath=path.join(folder,'devices',`${this.host.deviceId}.json`);const priorDevice=await readJson<{name:string;updatedAt:string}>(devicePath);
      if(!priorDevice||priorDevice.name!==this.host.deviceName||Date.now()-time(priorDevice.updatedAt)>30*60_000)await atomicWrite(devicePath,json({schemaVersion:SCHEMA_VERSION,deviceId:this.host.deviceId,name:this.host.deviceName,updatedAt:new Date().toISOString()}),this.host.deviceId);
      await this.ensureLocalHashes();
      if(await this.mergeFolders(folder))changed=true;
      const observed=new Map<string,SyncAnnotation>();
      const index=await loadIndex(folder);
      const before=json(index);
      const pending=this.journal.books.filter(t=>!t.receipt||!index.retired.includes(t.receipt));
      if(pending.length!==this.journal.books.length){this.journal.books=pending;changed=true}
      const localDeletions=new Map(this.journal.books.map(item=>[item.id,item]));

      const cleanupCandidates=new Set<string>();
      const entries=await fs.readdir(path.join(folder,'books'),{withFileTypes:true});
      const dirs=new Set(entries.filter(e=>e.isDirectory()&&safeId(e.name)).map(e=>e.name));
      for(const stableId of new Set([...dirs,...Object.keys(index.books),...localDeletions.keys()])){
        if(!safeId(stableId))throw Error('Invalid book ID');
        const present=dirs.has(stableId);
        const dir=this.bookFolder(folder,stableId);
        const tombstonePath=path.join(dir,'tombstones','book.json');const remoteTombstone=present?await readJson<Tombstone>(tombstonePath):null;const localTombstone=localDeletions.get(stableId);if(remoteTombstone&&(remoteTombstone.schemaVersion!==SCHEMA_VERSION||remoteTombstone.kind!=='book'||remoteTombstone.id!==stableId||remoteTombstone.bookId!==stableId||!time(remoteTombstone.deletedAt)||typeof remoteTombstone.deviceId!=='string'))throw new Error(message('error.syncRead',{file:'book.json'}));
        let bookTombstone=localTombstone&&(!remoteTombstone||versionWins(localTombstone.deletedAt,localTombstone.deviceId,remoteTombstone.deletedAt,remoteTombstone.deviceId))?localTombstone:remoteTombstone;
        const indexed=index.books[stableId];
        if(indexed&&time(indexed)>time(bookTombstone?.deletedAt)){
          bookTombstone={kind:'book',schemaVersion:1,bookId:stableId,id:stableId,deletedAt:indexed,deviceId:'index'};
        }
        const metadata=present?await readJson<SyncMetadata>(path.join(dir,'metadata.json')):null;
        if(metadata&&(metadata.schemaVersion!==SCHEMA_VERSION||metadata.bookId!==stableId))throw new Error(message('error.syncRead',{file:'metadata.json'}));
        const localBeforeMerge=this.host.getState().books.find(book=>this.cloudId(book)===stableId);
        if(bookTombstone){const remoteRevived=metadata&&versionWins(metadata.updatedAt,metadata.deviceId,bookTombstone.deletedAt,bookTombstone.deviceId);const localRevived=localBeforeMerge&&versionWins(localBeforeMerge.metadataUpdatedAt||localBeforeMerge.addedAt,localBeforeMerge.metadataDeviceId||'',bookTombstone.deletedAt,bookTombstone.deviceId);
          if(!remoteRevived&&!localRevived){
            if(present)cleanupCandidates.add(stableId);
            if(bookTombstone.deletedAt!==localTombstone?.deletedAt||bookTombstone.deviceId!==localTombstone?.deviceId){this.journal.books=this.journal.books.filter(item=>item.id!==stableId);this.journal.books.push(bookTombstone);changed=true}if(localBeforeMerge){this.host.removeBook(localBeforeMerge.id);changed=true}continue}
          this.journal.books=this.journal.books.filter(item=>item.id!==stableId);if(remoteTombstone)await fs.rm(tombstonePath,{force:true});changed=true;
        }
        if(!metadata||metadata.schemaVersion!==SCHEMA_VERSION||metadata.bookId!==stableId||!['epub','mobi','pdf','md','txt'].includes(metadata.format))continue;
        let local=this.host.getState().books.find(book=>this.cloudId(book)===stableId);
        if(!local){const id=stableId;local={id,title:metadata.title||'제목 없음',author:metadata.author||'저자 미상',format:metadata.format,fileName:'',addedAt:metadata.addedAt||Date.now(),lastOpenedAt:0,position:'',settings:initialReaderSettings(metadata.format,this.host.getState().preferences.readerDefaults),syncId:stableId,contentHash:['md','txt'].includes(metadata.format)?metadata.file?.sha256||stableId:stableId,fileHash:metadata.file?.sha256,metadataUpdatedAt:iso(0),metadataDeviceId:'',syncMissing:true};this.host.updateBook(local);changed=true}
        if(versionWins(metadata.updatedAt,metadata.deviceId,local.metadataUpdatedAt||local.addedAt,local.metadataDeviceId||'')){
          local={...local,...(typeof metadata.finished==='boolean'?{finished:metadata.finished}:{}),metadataEdited:metadata.metadataEdited??local.metadataEdited,derivedFromBookId:metadata.derivedFromBookId||local.derivedFromBookId,title:metadata.title||local.title,author:metadata.metadataEdited?metadata.author:metadata.author&&metadata.author!=='저자 미상'?metadata.author:local.author,cover:metadata.cover||local.cover,...('folderId' in metadata?{folderId:metadata.folderId||undefined}:{}),metadataUpdatedAt:metadata.updatedAt,metadataDeviceId:metadata.deviceId,syncId:stableId};
          this.host.updateBook(local);changed=true;
        }
        if(preferences.syncBookFiles&&metadata.file&&!versionWins(local.contentUpdatedAt,local.contentDeviceId,metadata.file.updatedAt,metadata.file.deviceId)){
          const remoteFile=path.join(dir,'file',path.basename(metadata.file.name));
          try{const stat=await fs.stat(remoteFile);const localPath=local.fileName?path.join(this.host.root,'books',local.fileName):'';let same=Boolean(localPath&&(local.fileHash||local.contentHash)===metadata.file.sha256&&stat.size===metadata.file.size);if(localPath)try{const localStat=await fs.stat(localPath);same=same&&localStat.size===metadata.file.size;if(!same)same=await hashFile(localPath)===metadata.file.sha256}catch{same=false};
            if(!same){const name=`${stableId}${path.extname(remoteFile).toLowerCase()}`;const target=path.join(this.host.root,'books',name);await copyVerified(remoteFile,target,metadata.file,message('error.bookValidation'));local={...(this.host.getState().books.find(item=>item.id===local!.id)??local),fileName:name,syncMissing:false,syncId:stableId,contentHash:['md','txt'].includes(local.format)?metadata.file.sha256:local.contentHash||stableId,fileHash:metadata.file.sha256,contentUpdatedAt:metadata.file.updatedAt,contentDeviceId:metadata.file.deviceId};this.host.updateBook(local);changed=true}
            else if(versionWins(metadata.file.updatedAt,metadata.file.deviceId,local.contentUpdatedAt,local.contentDeviceId)){local={...(this.host.getState().books.find(item=>item.id===local!.id)??local),contentUpdatedAt:metadata.file.updatedAt,contentDeviceId:metadata.file.deviceId};this.host.updateBook(local);changed=true}
          }catch(error){
            if((error as NodeJS.ErrnoException).code!=='ENOENT'||versionWins(metadata.file.updatedAt,metadata.file.deviceId,local.contentUpdatedAt,local.contentDeviceId)||metadata.file.sha256!==(local.fileHash||local.contentHash)||!local.fileName)throw error;
          }
        }
        if(preferences.syncBookFiles&&metadata.sourceFile){
          const remoteFile=path.join(dir,'file',path.basename(metadata.sourceFile.name));
          try{const stat=await fs.stat(remoteFile);const localPath=local.sourceFileName?path.join(this.host.root,'books',local.sourceFileName):'';let same=Boolean(localPath&&local.sourceFormat===metadata.sourceFormat&&local.contentHash===metadata.sourceFile.sha256&&stat.size===metadata.sourceFile.size);if(localPath)try{const localStat=await fs.stat(localPath);same=same&&localStat.size===metadata.sourceFile.size;if(!same)same=await hashFile(localPath)===metadata.sourceFile.sha256}catch{same=false}
            if(!same){const name=`${stableId}.original${path.extname(remoteFile).toLowerCase()}`;const target=path.join(this.host.root,'books',name);await copyVerified(remoteFile,target,metadata.sourceFile,message('error.sourceValidation'));local={...(this.host.getState().books.find(item=>item.id===local!.id)??local),sourceFileName:name,sourceFormat:metadata.sourceFormat};this.host.updateBook(local);changed=true}
          }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
        }
        const positionDir=path.join(dir,'positions');let positions:PositionRecord[]=[];
        try{for(const name of await fs.readdir(positionDir)){if(!name.endsWith('.json'))continue;const record=await readJson<PositionRecord>(path.join(positionDir,name));if(record?.schemaVersion===SCHEMA_VERSION&&record.bookId===stableId&&typeof record.location?.value==='string'&&record.location.value)positions.push(record)}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
        // Reader saves replace book objects while file I/O is suspended.
        local=this.host.getState().books.find(item=>item.id===local!.id);
        if(!local)continue;
        const latest=positions.sort((a,b)=>time(b.updatedAt)-time(a.updatedAt))[0];
        if(latest&&time(latest.updatedAt)>time(local.positionUpdatedAt||local.lastOpenedAt||local.addedAt)){local={...local,position:latest.location.value,positionUpdatedAt:latest.updatedAt};this.host.updateBook(local);changed=true}
        const annotationDir=path.join(dir,'annotations');const tombstoneDir=path.join(dir,'tombstones');let annotationTombstones:Tombstone[]=[];
        try{for(const name of await fs.readdir(tombstoneDir)){if(!name.endsWith('.json')||name==='book.json')continue;const tombstone=await readJson<Tombstone>(path.join(tombstoneDir,name));if(tombstone?.schemaVersion===SCHEMA_VERSION&&time(tombstone.deletedAt)&&typeof tombstone.deviceId==='string'&&tombstone.kind==='annotation'&&tombstone.bookId===stableId&&tombstone.id===path.basename(name,'.json'))annotationTombstones.push(tombstone)}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
        for(const tombstone of annotationTombstones){if(!this.journal.annotations.some(item=>item.id===tombstone.id)){this.journal.annotations.push(tombstone);changed=true}if(this.host.getState().annotations.some(item=>item.id===tombstone.id)){this.host.removeAnnotation(tombstone.id);changed=true}}
        const localBookTombstones=this.journal.annotations.filter(item=>item.bookId===stableId);const dead=new Set([...annotationTombstones,...localBookTombstones].map(item=>item.id));
        try{for(const [name,annotation] of await readAnnotations(annotationDir)){if(!annotation||!validAnnotation(annotation,name,stableId)||dead.has(annotation.id))continue;observed.set(annotation.id,annotation);
          const existing=this.host.getState().annotations.find(item=>item.id===annotation.id);
          if(existing&&existing.bookId!==local.id)throw new Error(message('error.syncRead',{file:name}));
          const incoming={...annotation,bookId:local.id};if(!existing||versionWins(annotation.updatedAt||annotation.createdAt,annotation.deviceId,existing.updatedAt||existing.createdAt,existing.deviceId||'')){this.host.upsertAnnotation(incoming);changed=true}}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
      }
      for(const item of this.journal.annotations){const book=this.host.getState().books.find(candidate=>this.cloudId(candidate)===item.bookId);if(!book)continue;await atomicWrite(path.join(this.bookFolder(folder,item.bookId),'tombstones',`${item.id}.json`),json(item),this.host.deviceId)}
      await this.exportLocal(folder,preferences,observed);
      await this.exportFolders(folder);
      if(changed)await this.saveJournal();
      const lastSyncAt=new Date().toISOString();
      const syncPrefs=this.host.getState().preferences.sync;
      const prior=syncPrefs?.lastSyncAt;
      if(syncPrefs)syncPrefs.lastSyncAt=lastSyncAt;
      try{await this.host.persist()}
      catch(error){if(syncPrefs)syncPrefs.lastSyncAt=prior;throw error}
      const snapshot=Object.fromEntries(this.journal.books.map(t=>[t.id,t.deletedAt]));
      const digest=batch(snapshot);
      if(digest!==batch(index.books)){
        index.books=snapshot;
        index.confirmedBy=[];
      }
      if(this.journal.books.length){
        if(this.journal.books.some(t=>t.receipt!==digest)){
          for(const t of this.journal.books)t.receipt=digest;
          await this.saveJournal();
        }
        if(!index.confirmedBy.includes(this.host.deviceId))index.confirmedBy.push(this.host.deviceId);
        if(await canRetire(folder,index)){
          index.retired.push(digest);
          index.books={};
          index.confirmedBy=[];
        }
      }
      if(before!==json(index)){
        if(before!==json(await loadIndex(folder)))throw Error('Concurrent deletion index change');
        await atomicWrite(path.join(folder,ledgerName),json(index),this.host.deviceId);
      }
      // Do not purge until the merged library and deletion journal are durable.
      for (const deletion of this.journal.books) {
        if (!cleanupCandidates.has(deletion.id)) continue;
        if (this.host.getState().preferences.sync?.folderPath!==folder) break;
        try {
          await pruneDeletedBook(folder,deletion,()=>this.host.getState().books,hashFile,true);
          await compactMarkers(folder,deletion,()=>this.host.getState().books);
        } catch (error) {
          console.warn('Deferred deleted book cleanup', (error as NodeJS.ErrnoException).code);
        }
      }
      const result:SyncStatus={state:'synced',message:message('sync.synced'),lastSyncAt};this.setStatus(result);return result;
    }catch(error){if(changed){try{await this.saveJournal();await this.host.persist()}catch{}}const code=(error as NodeJS.ErrnoException).code;const errorMessage=code==='EACCES'||code==='EPERM'?message('error.permission'):code==='ENOENT'?message('error.folderConnection'):code==='EIO'||code==='ETIMEDOUT'?message('error.download'):error instanceof Error?error.message:message('error.sync');const result:SyncStatus={state:'error',message:errorMessage,lastSyncAt:preferences.lastSyncAt};this.setStatus(result);return result}
  }
  private async exportLocal(folder:string,preferences:SyncPreferences,observed:Map<string,SyncAnnotation>){
    const deadBooks=new Set(this.journal.books.map(item=>item.id));const deadAnnotations=new Set(this.journal.annotations.map(item=>item.id));
    for(const book of this.host.getState().books){const id=this.cloudId(book);if(!id||deadBooks.has(id))continue;const dir=this.bookFolder(folder,id);await fs.mkdir(dir,{recursive:true});const metadataPath=path.join(dir,'metadata.json');const old=await readJson<SyncMetadata>(metadataPath);
      if(old&&(old.schemaVersion!==SCHEMA_VERSION||old.bookId!==id))throw new Error(message('error.syncRead',{file:'metadata.json'}));
      if(preferences.syncBookFiles&&old?.file&&versionWins(old.file.updatedAt,old.file.deviceId,book.contentUpdatedAt,book.contentDeviceId)&&old.file.sha256!==book.fileHash)throw new Error(message('error.download'));
      const metadata:SyncMetadata={finished:!!book.finished,schemaVersion:SCHEMA_VERSION,bookId:id,deviceId:book.metadataDeviceId||this.host.deviceId,title:book.title,author:book.author,metadataEdited:book.metadataEdited,derivedFromBookId:book.derivedFromBookId,format:book.format,sourceFormat:book.sourceFormat,cover:this.host.exportCover?this.host.exportCover(book.cover):book.cover,addedAt:book.addedAt,updatedAt:iso(book.metadataUpdatedAt||book.addedAt),contentHash:id,folderId:book.folderId||null};
      if(preferences.syncBookFiles&&book.fileName){const localPath=path.join(this.host.root,'books',book.fileName);try{const stat=await fs.stat(localPath);const fileHash=book.fileHash||await hashFile(localPath);if(!book.fileHash){
        const latest=this.host.getState().books.find(item=>item.id===book.id);
        if(latest&&!latest.fileHash)this.host.updateBook({...latest,fileHash});
      }const remoteName=`original${extension(book.format)}`;const remotePath=path.join(dir,'file',remoteName);let copy=true;try{const existing=await fs.stat(remotePath);copy=existing.size!==stat.size;if(!copy&&old?.file?.sha256===fileHash&&old.file.size===stat.size)copy=false;else if(!copy)copy=await hashFile(remotePath)!==fileHash}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}if(copy){await copyVerified(localPath,remotePath,{name:remoteName,size:stat.size,sha256:fileHash},message('error.bookValidation'))}metadata.file={name:remoteName,size:stat.size,sha256:fileHash,updatedAt:book.contentUpdatedAt,deviceId:book.contentDeviceId}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}}
      if(preferences.syncBookFiles&&book.sourceFileName){const localPath=path.join(this.host.root,'books',book.sourceFileName);try{const stat=await fs.stat(localPath);const sourceHash=book.contentHash||await hashFile(localPath);const remoteName=`source${extension(book.sourceFormat||'mobi')}`;const remotePath=path.join(dir,'file',remoteName);let copy=true;try{const existing=await fs.stat(remotePath);copy=existing.size!==stat.size;if(!copy&&old?.sourceFile?.sha256===sourceHash&&old.sourceFile.size===stat.size)copy=false;else if(!copy)copy=await hashFile(remotePath)!==sourceHash}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}if(copy){await copyVerified(localPath,remotePath,{name:remoteName,size:stat.size,sha256:sourceHash},message('error.sourceValidation'))}metadata.sourceFile={name:remoteName,size:stat.size,sha256:sourceHash}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}}
      if(!metadata.file&&old?.file)metadata.file=old.file;
      if(!metadata.sourceFile&&old?.sourceFile)metadata.sourceFile=old.sourceFile;
      const localWins=!old||versionWins(metadata.updatedAt,metadata.deviceId,old.updatedAt,old.deviceId);const fileChanged=Boolean((metadata.file&&metadata.file.sha256!==old?.file?.sha256)||(metadata.sourceFile&&metadata.sourceFile.sha256!==old?.sourceFile?.sha256));
      // Strip reading settings from metadata written by older clients without changing its revision.
      if(localWins||fileChanged||(old&&Object.hasOwn(old,'settings'))){const outgoing=localWins?metadata:{...old!,file:metadata.file||old!.file,sourceFile:metadata.sourceFile||old!.sourceFile};delete outgoing.settings;const next=json(outgoing);let same=false;try{same=await fs.readFile(metadataPath,'utf8')===next}catch{}if(!same)await atomicWrite(metadataPath,next,this.host.deviceId)}
      if(book.position){const updatedAt=book.positionUpdatedAt||iso(book.lastOpenedAt||book.addedAt);const record:PositionRecord={schemaVersion:SCHEMA_VERSION,bookId:id,deviceId:this.host.deviceId,location:{type:book.format==='epub'?'epub-cfi':book.format==='pdf'?'pdf-location':'document-location',value:book.position},updatedAt};const target=path.join(dir,'positions',`${this.host.deviceId}.json`);const next=json(record);let same=false;try{same=await fs.readFile(target,'utf8')===next}catch{}if(!same)await atomicWrite(target,next,this.host.deviceId)}
      for(const annotation of this.host.getState().annotations.filter(item=>item.bookId===book.id&&!deadAnnotations.has(item.id))){const synced:SyncAnnotation={...annotation,bookId:id,deviceId:annotation.deviceId||this.host.deviceId,updatedAt:iso(annotation.updatedAt||annotation.createdAt),schemaVersion:SCHEMA_VERSION};const target=path.join(dir,'annotations',`${annotation.id}.json`);const seen=observed.get(annotation.id);
        // Do not re-read unchanged notes. Recheck the cloud immediately before any potential write.
        if(seen?.bookId===id&&!versionWins(synced.updatedAt,synced.deviceId,seen.updatedAt||seen.createdAt,seen.deviceId))continue;
        const old=await readJson<SyncAnnotation>(target);if(!old||versionWins(synced.updatedAt,synced.deviceId,old.updatedAt||old.createdAt,old.deviceId||'')){const next=json(synced);let same=false;try{same=await fs.readFile(target,'utf8')===next}catch{}if(!same)await atomicWrite(target,next,this.host.deviceId)}}
    }
  }
  async dispose(){this.disposed=true;this.watcher?.close();if(this.interval)clearInterval(this.interval);if(this.debounce)clearTimeout(this.debounce)}
}
