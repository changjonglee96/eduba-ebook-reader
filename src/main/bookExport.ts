import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {Annotation,Book} from '../shared/types';
import {annotatedCopy} from './annotatedExport';
import {message} from '../shared/i18n';

// Finder receives a copy, never a managed library file it could move or remove. Books with highlights or
// notes are exported with them (annotatedExport); a converted MOBI then exports its EPUB reading copy.
export async function prepareBookExport(book:Book,booksDirectory:string,exportDirectory:string,annotations:Annotation[]=[]){
  const annotated=annotations.some(item=>item.bookId===book.id);
  const candidates=(annotated?[book.fileName,book.sourceFileName]:[book.sourceFileName,book.fileName]).filter((value):value is string=>!!value);
  let source='';
  for(const name of candidates){
    const candidate=path.resolve(booksDirectory,name);
    if(path.dirname(candidate)!==path.resolve(booksDirectory))continue;
    try{if((await fs.stat(candidate)).isFile()){source=candidate;break}}catch{}
  }
  if(!source)throw new Error(message('export.failed'));
  const title=Array.from(book.title.replace(/[\x00-\x1f/\\:]/g,' ').trim().replace(/^\.+/, '')).slice(0,50).join('')||'Book';
  const key=crypto.createHash('sha256').update(book.id+'\0'+source+'\0'+title).digest('hex');
  // An export artifact is immutable once handed to Finder. Distinct jobs and
  // annotation revisions never share a target or temporary file.
  await fs.mkdir(exportDirectory,{recursive:true});
  const directory=await fs.mkdtemp(path.join(exportDirectory,key+'-'));
  const target=path.join(directory,title+path.extname(source));
  const temporary=target+'.tmp';
  try{
    const bytes=annotated&&path.extname(source).toLowerCase()!=='.mobi'?await annotatedCopy(book,await fs.readFile(source),annotations):null;
    if(bytes)await fs.writeFile(temporary,bytes,{flag:'wx'});else await fs.copyFile(source,temporary,constants.COPYFILE_FICLONE|constants.COPYFILE_EXCL);
    await fs.rename(temporary,target);
  }
  catch{await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});throw new Error(message('export.failed'))}
  return target;
}
