import type {Book} from '../shared/types';
let recent:{key:string,data:ArrayBuffer}|undefined;
export async function epubBytes(book:Book){
  const key=JSON.stringify([book.id,book.fileHash,book.contentHash,book.contentUpdatedAt]);
  if(recent?.key===key&&recent.data.byteLength)return recent.data;
  recent=undefined;
  const data=await window.reader.read(book.id);
  if(data.byteLength<=96*1024*1024)recent={key,data};
  return data;
}
