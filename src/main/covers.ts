import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {net} from 'electron';
import {pathToFileURL} from 'node:url';

// Book covers live as files in Folio/covers instead of base64 data URLs inside library.json (which made
// the store ~32 KB per book, rewritten on every save and sent to the renderer whole). Book.cover holds
// "eduba-cover://cover/<sha256>.<ext>". Files are content-addressed, so identical covers are stored once.
// Data URLs still arrive from the renderer (EPUB metadata), from sync and from older stores; storeCover
// converts them, and coverDataUrl turns a stored cover back into a data URL for the sync folder.

export const COVER_SCHEME='eduba-cover';
const PREFIX=`${COVER_SCHEME}://cover/`;
const TYPES:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/webp':'webp','image/svg+xml':'svg','image/bmp':'bmp'};
const MIME=Object.fromEntries(Object.entries(TYPES).map(([mime,ext])=>[ext,mime]));
const NAME=/^[0-9a-f]{64}\.(jpg|png|gif|webp|svg|bmp)$/;

let dir='';
const dataCache=new Map<string,string>();
export function initCovers(root:string){dir=path.join(root,'covers');fs.mkdirSync(dir,{recursive:true})}
const coverName=(cover?:string)=>{if(!cover?.startsWith(PREFIX))return null;const name=cover.slice(PREFIX.length);return NAME.test(name)?name:null};
export const coverFile=(cover?:string)=>{const name=coverName(cover);return name?path.join(dir,name):null};

export function storeCover(cover:string|undefined):string|undefined{
  if(!cover)return undefined;
  if(coverName(cover))return cover;
  const match=/^data:([^;,]+)(;base64)?,(.*)$/s.exec(cover);const ext=match&&TYPES[match[1].toLowerCase()];
  if(!match||!ext)return undefined; // unsupported values are dropped rather than kept inline
  const bytes=match[2]?Buffer.from(match[3],'base64'):Buffer.from(decodeURIComponent(match[3]));
  const name=`${crypto.createHash('sha256').update(bytes).digest('hex')}.${ext}`;
  try{fs.writeFileSync(path.join(dir,name),bytes,{flag:'wx'})}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
  return PREFIX+name;
}

export function coverDataUrl(cover:string|undefined):string|undefined{
  const name=coverName(cover);if(!name)return cover;
  let value=dataCache.get(name);
  if(!value){try{value=`data:${MIME[name.split('.').pop()!]};base64,${fs.readFileSync(path.join(dir,name)).toString('base64')}`;dataCache.set(name,value)}catch{return undefined}}
  return value;
}

// Removes cover files no book refers to any more.
export function pruneCovers(used:Iterable<string|undefined>){
  const keep=new Set([...used].map(coverName).filter(Boolean));
  for(const name of fs.readdirSync(dir))if(NAME.test(name)&&!keep.has(name)){try{fs.rmSync(path.join(dir,name))}catch{}dataCache.delete(name)}
}

export function handleCoverProtocol(request:Request){
  const file=coverFile(request.url);
  return file?net.fetch(pathToFileURL(file).toString()):new Response('Not found',{status:404});
}
