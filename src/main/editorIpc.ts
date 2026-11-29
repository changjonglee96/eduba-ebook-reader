import {app,BrowserWindow,dialog,ipcMain,protocol} from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {EditSession,writeNewCopy} from './editor';
import type {Book,ImportResult} from '../shared/types';
import type {EditChange} from '../shared/editor';
import {t,message} from '../shared/i18n';
const sessions=new Map<string,EditSession>();
export const editorResources=new Map<string,EditSession>();
let pendingWindow:BrowserWindow|undefined,quitting=false;
// Asks an open editor to leave edit mode (with its unsaved-changes guard) without closing the window.
export function requestEditorExit(window:BrowserWindow){if(!sessions.size)return false;window.webContents.send('editor-close-request');return true}
export function protectEditorWindow(window:BrowserWindow){window.on('close',event=>{if(sessions.size){event.preventDefault();pendingWindow=window;window.webContents.send('editor-close-request')}})}
export function registerEditor(root:string,book:(id:string)=>Book,importPaths:(paths:string[])=>Promise<ImportResult>,saveText:(session:EditSession)=>Promise<Book>,registerCopy:(copy:Book,source:Book,title:string)=>Promise<Book>,findByHash:(hash:string)=>Book|undefined){
  app.prependListener('before-quit',event=>{if(sessions.size){event.preventDefault();quitting=true;const window=BrowserWindow.getAllWindows()[0];window?.webContents.send('editor-close-request')}});
  const session=(id:string)=>{const found=sessions.get(id);if(!found)throw new Error(message('editor.sessionMissing'));return found};
  protocol.handle('eduba-edit',async request=>{
    try{const url=new URL(request.url),editor=editorResources.get(url.hostname)!,name=decodeURIComponent(url.pathname.slice(1));if(name.includes('..')||name.includes('\\'))return new Response(null,{status:403});const bytes=await editor.resource(name);if(!bytes)return new Response(null,{status:404});
      const types:Record<string,string>={'.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.svg':'image/svg+xml','.webp':'image/webp','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf'};
      const mime=types[path.extname(name).toLowerCase()];if(!mime)return new Response(null,{status:403});
      return new Response(new Uint8Array(bytes),{headers:{'Content-Type':mime,'Access-Control-Allow-Origin':'*','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline' eduba-edit:; img-src eduba-edit: data:; script-src 'none'"}});
    }catch{return new Response(null,{status:404})}
  });
  ipcMain.on('editor-cancel-close',()=>{pendingWindow=undefined;quitting=false});
  ipcMain.handle('editor-open',async(event,id:string)=>{
    if(sessions.size)throw new Error(message('editor.alreadyOpen'));
    const editor=await EditSession.open(book(id),path.join(root,'books'),path.join(root,'drafts'));
    if(editor.recovered){const window=BrowserWindow.fromWebContents(event.sender)!;const result=await dialog.showMessageBox(window,{type:'question',message:t('editor.recover'),buttons:[t('editor.restore'),t('editor.discard')],defaultId:0,cancelId:0});if(result.response===1){editor.changes={};editor.recovered=false;await editor.clearDraft()}}
    sessions.set(editor.id,editor);editorResources.set(editor.id,editor);return editor.info();
  });
  ipcMain.handle('editor-update',(_event,id:string,changes:EditChange[])=>session(id).update(changes));
  ipcMain.handle('editor-save',async(_event,id:string)=>{
    const editor=session(id);if(editor.format!=='epub'){const saved=await saveText(editor);await editor.clearDraft();return {token:'',name:saved.title,book:saved,inPlace:true}}
    const bytes=await editor.bytes();
    const base=Array.from(editor.book.title.replace(/[/\\:\u0000-\u001f]/g,'-').replace(/^\.+/,'')).slice(0,50).join('')||'book';
    const titleBase=editor.book.title+'-수정본';
    const drafts=path.join(root,'drafts');await fs.mkdir(drafts,{recursive:true});
    let suffix=1;let title=titleBase;
    while(suffix<10000){title=titleBase+(suffix===1?'':'-'+suffix);const candidate=path.join(drafts,`${base}-수정본${suffix===1?'':'-'+suffix}.epub`);if(!(await fs.lstat(candidate).then(()=>true,()=>false)))break;suffix++}
    const temporary=path.join(drafts,`${base}-수정본${suffix===1?'':'-'+suffix}-${crypto.randomUUID()}.epub`);
    try{
      await writeNewCopy(temporary,bytes,editor.originals);
      const imported=await importPaths([temporary]);
      // The shared importer intentionally returns no books for identical files.
      // Repeated saves can produce the same EPUB bytes: reuse that existing copy
      // without renaming it or changing its origin, position or annotations.
      if(!imported.books.length&&imported.duplicates){
        const existing=findByHash(crypto.createHash('sha256').update(bytes).digest('hex'));
        if(existing){await editor.clearDraft();return {token:'',name:existing.title,book:existing,managed:true}}
      }
      const copy=imported.books[0];if(!copy)throw new Error(imported.failures[0]||message('import.failedFile',{name:path.basename(temporary)}));
      const registered=await registerCopy(copy,editor.book,title);
      await editor.clearDraft();return {token:'',name:registered.title,book:registered,managed:true};
    }finally{await fs.rm(temporary,{force:true}).catch(()=>{})}
  });
  ipcMain.handle('editor-import',async(_event,id:string,token:string)=>{const editor=session(id),saved=editor.exports.get(token);if(!saved)throw new Error(message('editor.sessionMissing'));return importPaths([saved])});
  ipcMain.handle('editor-close',async(_event,id:string)=>{const editor=session(id);await editor.clearDraft();sessions.delete(id);editorResources.delete(id);if(!sessions.size){if(quitting){quitting=false;app.quit()}else if(pendingWindow){const window=pendingWindow;pendingWindow=undefined;window.close()}}});
}
