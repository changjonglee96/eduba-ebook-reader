import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export type Index = {schemaVersion:1; books:Record<string,string>; confirmedBy:string[]; retired:string[]};
export const ledgerName='eduba-deleted-books.json';

export async function loadIndex(folder:string):Promise<Index> {
  const file=path.join(folder,ledgerName);
  try {
    if (!(await fs.lstat(file)).isFile()) throw Error('Invalid deletion index');
  } catch(error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return {schemaVersion:1,books:{},confirmedBy:[],retired:[]};
    throw error;
  }
  const index:Index=JSON.parse(await fs.readFile(file,'utf8'));
  if (index?.schemaVersion!==1 || !index.books || Array.isArray(index.books) || typeof index.books!=='object' ||
      !Array.isArray(index.confirmedBy)||!index.confirmedBy.every(id=>typeof id==='string')||
      !Array.isArray(index.retired)||!index.retired.every(id=>/^[a-f0-9]{64}$/.test(id))) throw Error('Invalid deletion index');
  batch(index.books);
  return index;
}

export function batch(books:Index['books']) {
  const sorted=Object.entries(books).sort(([a],[b])=>a.localeCompare(b));
  for(const [id,date] of sorted) {
    if(!/^[a-f0-9-]{16,128}$/i.test(id)||typeof date!=='string'||!(Date.parse(date)>0)||Date.parse(date)>Date.now())
      throw Error('Invalid book deletion');
  }
  return crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

// Unknown or offline devices must not count as having acknowledged a batch.
export async function canRetire(folder:string,index:Index) {
  const devices=(await fs.readdir(path.join(folder,'devices'))).filter(n=>n.endsWith('.json'));
  if(devices.length<2||!devices.every(n=>index.confirmedBy.includes(n.slice(0,-5)))) return false;
  return !(await fs.readdir(path.join(folder,'books'))).some(id=>Object.hasOwn(index.books,id));
}
