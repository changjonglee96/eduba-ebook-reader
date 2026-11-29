import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import JSZip from 'jszip';

// Read-only import from Apple Books (macOS). Books keeps its library and annotations in private
// Core Data SQLite stores inside its sandbox container (protected by macOS: needs Full Disk Access).
// We never open those files directly: the store and its WAL/SHM journal are copied to a temporary
// folder and only the copy is queried with the system sqlite3, so Books' data and iCloud sync are untouched.
// Books you added yourself live in its iCloud Drive folder as unpacked EPUB folders (or PDF files);
// store purchases are DRM-protected and are skipped.

const exec=promisify(execFile);
const APPLE_EPOCH=978307200; // Core Data timestamps count seconds from 2001-01-01

export class AppleBooksError extends Error{constructor(readonly reason:'permission'|'missing'){super('Apple Books '+reason)}}

export interface AppleBooksPaths {container:string;sqlite:string}
// EDUBA_APPLE_BOOKS_CONTAINER points tests at a fixture container instead of the real one.
export const defaultAppleBooksPaths=(home=os.homedir()):AppleBooksPaths=>({container:process.env.EDUBA_APPLE_BOOKS_CONTAINER||path.join(home,'Library/Containers/com.apple.iBooksX/Data/Documents'),sqlite:'/usr/bin/sqlite3'});
export const appleBooksSettingsUrl='x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';

export interface AppleAnnotation {uuid:string;cfi:string;text:string;note:string;style:number;underline:boolean;deleted:boolean;createdAt:string;updatedAt:string}
export interface AppleBook {assetId:string;title:string;author:string;path:string;format:'epub'|'pdf';position?:{cfi:string;updatedAt:string};annotations:AppleAnnotation[]}

const iso=(seconds:unknown)=>new Date(((Number(seconds)||0)+APPLE_EPOCH)*1000).toISOString();
const text=(value:unknown)=>typeof value==='string'?value:'';

// Books stores reading positions and highlights as CFI ranges "epubcfi(parent,start,end)".
export function cfiRangeStart(cfi:string){const match=/^epubcfi\((.*)\)$/.exec(cfi.trim());if(!match)return cfi;const parts=match[1].split(',');return parts.length===3?`epubcfi(${parts[0]}${parts[1]})`:cfi}

async function storeFile(dir:string,pattern:RegExp){
  let names:string[];
  try{names=await fs.readdir(dir)}catch(error){const code=(error as NodeJS.ErrnoException).code;if(code==='EPERM'||code==='EACCES')throw new AppleBooksError('permission');throw new AppleBooksError('missing')}
  const name=names.filter(item=>pattern.test(item)).sort().at(-1);if(!name)throw new AppleBooksError('missing');return path.join(dir,name);
}

async function query(paths:AppleBooksPaths,store:string,temp:string,sql:string):Promise<Record<string,unknown>[]>{
  const copy=path.join(temp,path.basename(store));
  for(const suffix of ['','-wal','-shm'])try{await fs.copyFile(store+suffix,copy+suffix)}catch(error){if(!suffix)throw error}
  const {stdout}=await exec(paths.sqlite,['-readonly','-json',copy,sql],{maxBuffer:64*1024*1024});
  return stdout.trim()?JSON.parse(stdout):[];
}

export async function checkAppleBooksAccess(paths=defaultAppleBooksPaths()){
  try{await storeFile(path.join(paths.container,'BKLibrary'),/^BKLibrary.*\.sqlite$/);return 'ok' as const}catch(error){return error instanceof AppleBooksError?error.reason:'missing'}
}

// `libraryIds` lists every asset still in Books' library (also cloud-only ones without a local file),
// so callers can tell a book deleted in Books from one whose download was merely removed.
export async function readAppleBooks(paths=defaultAppleBooksPaths()):Promise<{books:AppleBook[];libraryIds:Set<string>}>{
  const library=await storeFile(path.join(paths.container,'BKLibrary'),/^BKLibrary.*\.sqlite$/);
  const annotations=await storeFile(path.join(paths.container,'AEAnnotation'),/^AEAnnotation.*\.sqlite$/);
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-apple-books-'));
  try{
    // Only books with a local file path (added by the user, kept in Books' iCloud folder).
    const libraryIds=new Set((await query(paths,library,temp,'select ZASSETID as assetId from ZBKLIBRARYASSET where ZASSETID is not null')).map(row=>text(row.assetId)));
    const assets=await query(paths,library,temp,"select ZASSETID as assetId, ZTITLE as title, ZAUTHOR as author, ZPATH as path from ZBKLIBRARYASSET where ZPATH is not null and ZPATH<>'' and ZASSETID is not null");
    const books=new Map<string,AppleBook>();
    for(const asset of assets){
      const file=text(asset.path),ext=path.extname(file).toLowerCase();if(ext!=='.epub'&&ext!=='.pdf')continue;
      books.set(text(asset.assetId),{assetId:text(asset.assetId),title:text(asset.title)||path.basename(file,ext),author:text(asset.author),path:file,format:ext==='.pdf'?'pdf':'epub',annotations:[]});
    }
    if(!books.size)return {books:[],libraryIds};
    const ids=[...books.keys()].map(id=>`'${id.replace(/'/g,"''")}'`).join(',');
    // Type 2 = highlight (optionally with a note), type 3 = last reading position.
    const rows=await query(paths,annotations,temp,`select ZANNOTATIONASSETID as assetId, ZANNOTATIONTYPE as type, ZANNOTATIONDELETED as deleted, ZANNOTATIONUUID as uuid, ZANNOTATIONLOCATION as location, ZANNOTATIONSELECTEDTEXT as selected, ZANNOTATIONNOTE as note, ZANNOTATIONSTYLE as style, ZANNOTATIONISUNDERLINE as underline, ZANNOTATIONCREATIONDATE as created, ZANNOTATIONMODIFICATIONDATE as modified from ZAEANNOTATION where ZANNOTATIONASSETID in (${ids}) and ZANNOTATIONTYPE in (2,3)`);
    for(const row of rows){
      const book=books.get(text(row.assetId)),location=text(row.location);if(!book||!location.startsWith('epubcfi('))continue;
      if(Number(row.type)===3){if(Number(row.deleted))continue;const updatedAt=iso(row.modified);if(!book.position||book.position.updatedAt<updatedAt)book.position={cfi:cfiRangeStart(location),updatedAt};continue}
      if(!text(row.uuid))continue;
      book.annotations.push({uuid:text(row.uuid),cfi:location,text:text(row.selected),note:text(row.note),style:Number(row.style)||0,underline:!!Number(row.underline),deleted:!!Number(row.deleted),createdAt:iso(row.created),updatedAt:iso(row.modified)});
    }
    return {books:[...books.values()],libraryIds};
  }finally{await fs.rm(temp,{recursive:true,force:true})}
}

// Books keeps EPUBs as unpacked folders; rebuild a standard EPUB (mimetype first, stored) with
// stable ordering and timestamps so the same folder always yields the same file and content hash.
export async function packageAppleBook(book:AppleBook):Promise<Buffer|null>{
  const stat=await fs.stat(book.path).catch(()=>null);if(!stat)return null;
  if(stat.isFile())return fs.readFile(book.path);
  const files:string[]=[];
  const walk=async(dir:string)=>{for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const full=path.join(dir,entry.name);if(entry.isDirectory())await walk(full);else files.push(full)}};
  await walk(book.path);
  if(files.some(file=>file.endsWith('.icloud')))return null; // not downloaded from iCloud yet
  const relative=files.map(file=>path.relative(book.path,file).split(path.sep).join('/'));
  if(!relative.includes('mimetype')||!relative.includes('META-INF/container.xml'))return null;
  const zip=new JSZip(),date=new Date(Date.UTC(2000,0,1));
  zip.file('mimetype','application/epub+zip',{compression:'STORE',date});
  for(const [i,name] of relative.entries())if(name!=='mimetype'&&!/(^|\/)\.DS_Store$/.test(name))zip.file(name,await fs.readFile(files[i]),{date});
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',mimeType:'application/epub+zip'});
}

// Books highlight styles: 1 green, 2 blue, 3 yellow, 4 pink, 5 purple; underlines are shown as yellow.
const COLORS:Record<number,string>={1:'#a9cfb2',2:'#b4c9ea',3:'#f1ce72',4:'#dfa9bd',5:'#dfa9bd'};
export const appleHighlightColor=(annotation:AppleAnnotation)=>annotation.underline?'#f1ce72':COLORS[annotation.style]||'#f1ce72';
