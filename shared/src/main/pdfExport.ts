import {app,BrowserWindow,dialog,ipcMain} from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import {EditSession,writeNewCopy} from './editor';
import {pdfCover} from './pdfCover';
import {editorResources} from './editorIpc';
import os from 'node:os';
import type {Annotation,Book} from '../shared/types';
import {modeLayout} from '../shared/types';
import {annotatedCopy} from './annotatedExport';
import {normalizePdfOptions} from '../shared/print';
import type {PrintJob} from '../shared/print';
import {t,message,resolveMessage} from '../shared/i18n';
const jobs=new Map<number,PrintJob>();
export function registerPdfExport(root:string,findBook:(id:string)=>Book,findAnnotations:(id:string)=>Annotation[]=()=>[]){
  const preferencePath=path.join(root,'pdf-export.json');
  const readPreferences=async()=>{try{const value=JSON.parse(await fs.readFile(preferencePath,'utf8'));return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return {}}};
  let preferenceWrites=Promise.resolve();
  const savePreferences=(patch:object)=>{preferenceWrites=preferenceWrites.catch(()=>{}).then(async()=>{const value={...await readPreferences(),...patch};await fs.writeFile(preferencePath+'.tmp',JSON.stringify(value));await fs.rename(preferencePath+'.tmp',preferencePath)});return preferenceWrites};
  ipcMain.handle('pdf-preferences',async()=>normalizePdfOptions((await readPreferences()).options));
  ipcMain.handle('save-pdf-preferences',(_event,options)=>savePreferences({options:normalizePdfOptions(options)}));
  ipcMain.handle('print-job',event=>{const job=jobs.get(event.sender.id);if(!job)throw new Error(message('pdf.failed'));return job});
  ipcMain.handle('export-pdf',async(event,id:string,requestedOptions:unknown)=>{
    const book=findBook(id),owner=BrowserWindow.fromWebContents(event.sender);if(!owner)return false;
    if(!['epub','md','txt'].includes(book.format))throw new Error(message('editor.unsupported'));
    const options=normalizePdfOptions(requestedOptions,modeLayout(book.settings).fontSize);
    const previous=await readPreferences();
    const directory=typeof previous.directory==='string'&&await fs.stat(previous.directory).then(s=>s.isDirectory(),()=>false)?previous.directory:app.getPath('documents');
    const name=Array.from(book.title.replace(/[/\\:\u0000-\u001f]/g,'-').replace(/^\.+/,'')).slice(0,50).join('')||'book';
    const choice=await dialog.showSaveDialog(owner,{title:t('book.exportPdf'),defaultPath:path.join(directory,name+'.pdf'),filters:[{name:'PDF',extensions:['pdf']}]});if(choice.canceled||!choice.filePath)return false;
    let printWindow:BrowserWindow|undefined,content:EditSession|undefined,timer:NodeJS.Timeout|undefined,annotatedDir:string|undefined;
    try{
      // Highlights and notes are printed too: the PDF is rendered from an annotated temporary copy.
      let source=book,sourceRoot=path.join(root,'books');
      const annotated=book.fileName?await annotatedCopy(book,await fs.readFile(path.join(sourceRoot,book.fileName)),findAnnotations(book.id)):null;
      if(annotated){annotatedDir=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-pdf-'));const name=path.basename(book.fileName);await fs.writeFile(path.join(annotatedDir,name),annotated);source={...book,fileName:name,sourceFileName:undefined};sourceRoot=annotatedDir}
      content=await EditSession.open(source,sourceRoot,path.join(root,'drafts'),false);editorResources.set(content.id,content);
      printWindow=new BrowserWindow({show:false,width:900,height:1100,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
      const web=printWindow.webContents;jobs.set(web.id,{title:book.title,cover:await pdfCover(content),options,settings:book.settings,content:content.info()});
      const render=async()=>{if(process.env.VITE_DEV_SERVER_URL)await printWindow!.loadURL(new URL('/print.html',process.env.VITE_DEV_SERVER_URL).href);else await printWindow!.loadFile(path.join(__dirname,'../dist/print.html'));await web.executeJavaScript('window.__edubaPrintReady');return web.printToPDF({preferCSSPageSize:true,printBackground:true,generateTaggedPDF:true})};
      const bytes=await Promise.race([render(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error(message('pdf.failed'))),120000)})]);
      let destination=choice.filePath;
      for(;;){if(path.extname(destination).toLowerCase()!=='.pdf'){await dialog.showMessageBox(owner,{type:'warning',message:t('editor.extension',{format:'PDF'})})}else try{await writeNewCopy(destination,bytes,content.originals);await savePreferences({options,directory:path.dirname(destination)});return true}catch(error){if(!String(error).includes('editor.exists')&&!String(error).includes('editor.originalProtected'))throw error;await dialog.showMessageBox(owner,{type:'warning',message:resolveMessage(String(error))})}
        const next=await dialog.showSaveDialog(owner,{title:t('book.exportPdf'),defaultPath:destination,filters:[{name:'PDF',extensions:['pdf']}]});if(next.canceled||!next.filePath)return false;destination=next.filePath;
      }
    }catch(error){throw new Error(message('pdf.failed'))}finally{if(timer)clearTimeout(timer);if(printWindow&&!printWindow.isDestroyed()){jobs.delete(printWindow.webContents.id);printWindow.destroy()}if(content)editorResources.delete(content.id);if(annotatedDir)void fs.rm(annotatedDir,{recursive:true,force:true})}
  });
}
