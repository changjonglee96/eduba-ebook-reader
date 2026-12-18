import fs from 'node:fs/promises';
import path from 'node:path';
import {ledgerName} from './deletionIndex';
import type {Book} from '../shared/types';

type Deletion = {id:string; bookId:string; kind:string; schemaVersion:number; deletedAt:string; deviceId:string};
type Entry = {file:string; version:string};

async function version(file:string) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe sync entry');
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
}

// Only Eduba-owned payloads. Never recurse or follow paths stored in metadata.
// Leave the tombstone for offline peers and remove metadata last so a partial
// cleanup can be resumed without guessing which files belong to the app.
export async function pruneDeletedBook(
  folder:string, deletion:Deletion, books:()=>Book[], hash:(file:string)=>Promise<string>, shared=false
) {
  const {id,deletedAt,deviceId} = deletion;
  const cutoff = Date.parse(deletedAt);
  if (!/^[a-f0-9-]{16,128}$/i.test(id) || deletion.schemaVersion!==1 ||
      deletion.kind!=='book' || deletion.bookId!==id || !deviceId || !cutoff || cutoff>Date.now()) return;
  const root = path.join(folder,'books',id);
  const marker = shared ? path.join(folder,ledgerName) : path.join(root,'tombstones','book.json');
  const meta = path.join(root,'metadata.json');
  const directory = async (dir:string) => {
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Unsafe sync directory');
  };
  await directory(path.join(folder,'books'));
  await directory(root);
  if (!(await fs.readdir(root)).includes('metadata.json')) return;
  await directory(path.dirname(marker));
  const stamp = await version(marker);
  const revision = await version(meta);
  const read = async (file:string) => JSON.parse(await fs.readFile(file,'utf8'));
  const record = await read(marker);
  if(shared && (record.schemaVersion!==1 || record.books?.[id]!==deletedAt)) return;
  const remote = shared ? deletion : record;
  const m = await read(meta);
  const older = (date:string) => Date.parse(date)>0 && Date.parse(date)<cutoff;
  if (remote.kind!=='book'||remote.schemaVersion!==1||remote.id!==id||remote.bookId!==id||
      remote.deletedAt!==deletedAt||remote.deviceId!==deviceId||m.schemaVersion!==1||
      m.bookId!==id||m.contentHash!==id||!older(m.updatedAt)) return;
  const protectedBook = () => books().some(b=>[b.id,b.syncId,b.contentHash,b.fileHash].includes(id));
  if (protectedBook()) return;
  const entries:Entry[] = [];
  for (const sub of ['annotations','positions','file']) {
    const dir = path.join(root,sub);
    try { await directory(dir) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code==='ENOENT') continue;
      throw error;
    }
    for (const name of await fs.readdir(dir)) {
      if (name==='.DS_Store') continue;
      const file = path.join(dir,name);
      const entry = {file,version:await version(file)};
      if (sub==='file') {
        const info = name==='source.mobi' ? m.sourceFile : m.file;
        if (!/^(original\.(epub|md|txt|pdf|mobi)|source\.mobi)$/.test(name) ||
            info?.name!==name || (info.updatedAt && !older(info.updatedAt)) ||
            info.size!==(await fs.stat(file)).size || info.sha256!==await hash(file)) return;
      } else {
        const data = await read(file);
        if (data.schemaVersion!==1||data.bookId!==id||!older(data.updatedAt)||
            name!==(sub==='annotations'?data.id:data.deviceId)+'.json') return;
      }
      entries.push(entry);
    }
  }
  entries.push({file:meta,version:revision});
  for (const entry of entries) {
    if (await version(marker)!==stamp || await version(meta)!==revision ||
        await version(entry.file)!==entry.version || protectedBook()) return;
    await fs.unlink(entry.file);
  }
  for (const sub of ['annotations','positions','file']) {
    try { await fs.rmdir(path.join(root,sub)) }
    catch(error) { if (!['ENOENT','ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code||'')) throw error }
  }
}

// Remove only verified legacy markers after the shared index is durable.
export async function compactMarkers(folder:string, deletion:Deletion, books:()=>Book[]) {
  const {id,deletedAt}=deletion;
  const root=path.join(folder,'books',id), dir=path.join(root,'tombstones');
  const ledger=path.join(folder,ledgerName);
  const stamp=await version(ledger);
  if(JSON.parse(await fs.readFile(ledger,'utf8')).books?.[id]!==deletedAt) return;
  for(const d of [path.join(folder,'books'),root]) if(!(await fs.lstat(d)).isDirectory()) return;
  const contents=await fs.readdir(root);
  if(contents.some(n=>n!=='tombstones'&&n!=='.DS_Store')) return;
  const entries:Entry[]=[];
  if(contents.includes('tombstones')){
    if(!(await fs.lstat(dir)).isDirectory()) return;
    for(const name of await fs.readdir(dir)){
      const file=path.join(dir,name);
      entries.push({file,version:await version(file)});
      if(name==='.DS_Store') continue;
      const m=JSON.parse(await fs.readFile(file,'utf8'));
      if(m.schemaVersion!==1||m.bookId!==id||!(Date.parse(m.deletedAt)<=Date.parse(deletedAt))) return;
      if(m.kind==='book' ? m.id!==id||!/^book( [0-9]+)?\.json$/.test(name)
        : m.kind!=='annotation'||name!==m.id+'.json') return;
    }
  }
  if(contents.includes('.DS_Store')){
    const file=path.join(root,'.DS_Store');
    entries.push({file,version:await version(file)});
  }
  for(const entry of entries){
    if(await version(ledger)!==stamp||await version(entry.file)!==entry.version||
       books().some(b=>[b.id,b.syncId,b.contentHash,b.fileHash].includes(id))) return;
    await fs.unlink(entry.file);
  }
  if(contents.includes('tombstones')) await fs.rmdir(dir);
  await fs.rmdir(root);
}
