import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {Store} from '../shared/types';
import {diagnostic} from '../shared/diagnostics';

const valid=(value:unknown):value is Store=>!!value&&typeof value==='object'&&Array.isArray((value as Store).books)&&Array.isArray((value as Store).annotations);
const parse=(text:string)=>{const value:unknown=JSON.parse(text);if(!valid(value))throw Error('Invalid Library structure');return value};
export class LibraryReadError extends Error{constructor(readonly backup:Store|null){super('Library could not be read')}}
async function syncDirectory(root:string){
  const handle=await fs.open(root,'r');
  try{await handle.sync()}catch(error){if(!['EINVAL','ENOTSUP'].includes((error as NodeJS.ErrnoException).code||''))throw error}finally{await handle.close()}
}
async function atomic(root:string,name:string,bytes:string){
  const temp=path.join(root,`${name.replace(/\.json$/,'')}.${process.pid}.tmp`),handle=await fs.open(temp,'w',0o600);
  try{await handle.writeFile(bytes);await handle.sync();await handle.close();await fs.rename(temp,path.join(root,name));await syncDirectory(root)}
  catch(error){await handle.close().catch(()=>{});await fs.rm(temp,{force:true}).catch(()=>{});throw error}
}
export async function writeLibrarySnapshot(root:string,snapshot:string){
  parse(snapshot);let previous:string|undefined;
  try{const bytes=await fs.readFile(path.join(root,'library.json'),'utf8');parse(bytes);
    // Repeated close/flush events must not rotate away a distinct previous revision.
    if(bytes===snapshot){
      try{parse(await fs.readFile(path.join(root,'library.backup.json'),'utf8'));return}
      catch(error){
        if((error as NodeJS.ErrnoException).code!=='ENOENT'&&!(error instanceof SyntaxError)&&!String(error).includes('Invalid Library structure'))throw error;
        await atomic(root,'library.backup.json',snapshot);
        return;
      }
    }
    previous=bytes}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')previous=snapshot;else if(error instanceof SyntaxError||String(error).includes('Invalid Library structure'))diagnostic('library.backup.preserve');else throw error}
  // Never replace a good backup with malformed primary bytes.
  if(previous!==undefined)await atomic(root,'library.backup.json',previous);
  await atomic(root,'library.json',snapshot);
}
export async function readLibrary(root:string):Promise<Store>{
  try{return parse(await fs.readFile(path.join(root,'library.json'),'utf8'))}
  catch(error){
    let backup:Store|null=null,backupMissing=false;
    try{backup=parse(await fs.readFile(path.join(root,'library.backup.json'),'utf8'))}
    catch(backupError){backupMissing=(backupError as NodeJS.ErrnoException).code==='ENOENT'}
    // A damaged/unreadable backup is evidence of an existing Library, not a
    // first launch. Preserve it and report failure rather than starting empty.
    if((error as NodeJS.ErrnoException).code==='ENOENT'&&backupMissing)return {books:[],annotations:[],preferences:{libraryView:'grid'}};
    throw new LibraryReadError(backup);
  }
}
export async function recoverLibrary(root:string,backup:Store){
  const archive=`library.corrupt-${Date.now()}-${crypto.randomUUID()}.json`;
  try{await fs.copyFile(path.join(root,'library.json'),path.join(root,archive),constants.COPYFILE_EXCL)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
  await writeLibrarySnapshot(root,JSON.stringify(backup));
  return backup;
}
