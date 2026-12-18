import fs from 'node:fs/promises';
import path from 'node:path';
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
  folder:string, deletion:Deletion, books:()=>Book[], hash:(file:string)=>Promise<string>
) {
  const {id,deletedAt,deviceId} = deletion;
  const cutoff = Date.parse(deletedAt);
  if (!/^[a-f0-9-]{16,128}$/i.test(id) || deletion.schemaVersion!==1 ||
      deletion.kind!=='book' || deletion.bookId!==id || !deviceId || !cutoff || cutoff>Date.now()) return;
  const root = path.join(folder,'books',id);
  const marker = path.join(root,'tombstones','book.json');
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
  const remote = await read(marker);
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
