// Library-side panels: TOC entries, app/book settings and the Sync settings section.
import {paperSizes,normalizePdfOptions} from '../shared/print';
import type {PdfOptions,PaperSize} from '../shared/print';
import {t,resolveMessage,localeTag} from '../shared/i18n';
import type {Locale} from '../shared/i18n';
import React,{useEffect,useRef,useState} from 'react';
import {PanelRightClose,ChevronRight,ChevronsDownUp,ChevronsUpDown,X,FolderOpen,RefreshCw,Unlink} from 'lucide-react';
import type {Book,SyncPreferences,SyncStatus} from '../shared/types';
import {modeLayout} from '../shared/types';
import {type TocItem} from './readerShared';

type TocProps={
  items:TocItem[];current:string|null;expanded?:string[];foldable:boolean;
  onGo:(href:string)=>void;onClose:()=>void;onExpansionChange:(paths:string[])=>void;
};

export function TocEntries({items,current,expanded,foldable,onGo,onClose,onExpansionChange}:TocProps){
  // A TOC may contain duplicate destinations and generated IDs. Index paths
  // identify individual branches consistently across document reloads.
  const branches:string[]=[];
  const ancestors=new Set<string>();
  function visit(nodes:TocItem[],prefix=''):boolean{
    let found=false;
    nodes.forEach((item,index)=>{
      const path=prefix+index;
      if(item.subitems.length){
        branches.push(path);
        if(visit(item.subitems,path+'.')){ancestors.add(path);found=true}
      }
      if(item.href===current)found=true;
    });
    return found;
  }
  visit(items);
  const [manual,setManual]=useState<{href:typeof current;closed:string[]}|null>(null);
  const closed=manual?.href===current?manual.closed:[];
  const open=new Set([...(expanded??[]),...ancestors]);
  for(const path of closed)open.delete(path);
  const anyOpen=branches.some(path=>!path.includes('.')&&open.has(path));
  const toggleAll=t(anyOpen?'reader.collapseToc':'reader.expandToc');
  function toggle(path:string){
    const next=new Set(expanded);
    if(open.has(path)){
      next.delete(path);
      setManual({href:current,closed:[...closed,path]});
    }else{
      next.add(path);
      setManual({href:current,closed:closed.filter(item=>item!==path)});
    }
    onExpansionChange([...next]);
  }
  function list(nodes:TocItem[],prefix='',depth=0):React.ReactNode{
    return <ul className="toc-list">{nodes.map((item,i)=>{
      const path=prefix+i,branch=item.subitems.length>0,shown=!foldable||open.has(path);
      const label=item.label||t('common.untitled');
      const active=!!current&&item.href===current;
      return <li key={path}>
        <div className="toc-row" style={{paddingInlineStart:depth*16}}>
          {foldable&&branch&&<button className="toc-disclosure" aria-expanded={shown}
            aria-label={t(shown?'reader.collapseBranch':'reader.expandBranch')+' '+label}
            onClick={()=>toggle(path)}><ChevronRight size={14}/></button>}
          <button className={active?'current':ancestors.has(path)?'current-parent':undefined}
            aria-current={active?'location':undefined} disabled={!item.href}
            data-heading-number={item.headingNumber} onClick={()=>item.href&&onGo(item.href)}>{label}</button>
        </div>
        {branch&&shown&&list(item.subitems,path+'.',depth+1)}
      </li>
    })}</ul>;
  }
  return <>
    <div className="panel-head">
      <h2>{t('reader.toc')}</h2>
      {foldable&&branches.length>0&&<button className="icon-button toc-toggle-all" title={toggleAll}
        aria-label={toggleAll} onClick={()=>{setManual({href:current,closed:anyOpen?[...ancestors]:[]});onExpansionChange(anyOpen?[]:branches)}}>
        {anyOpen?<ChevronsDownUp size={16}/>:<ChevronsUpDown size={16}/>}
      </button>}
      <button className="icon-button" onClick={onClose} aria-label={t('reader.closeToc')}><PanelRightClose size={19}/></button>
    </div>
    {list(items)}
  </>;
}

export function usePanelPresence(open:boolean,duration=520){
  const [mounted,setMounted]=useState(open);
  const [visible,setVisible]=useState(open);
  useEffect(()=>{
    if(open){
      setMounted(true);
      let second=0;
      const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>setVisible(true))});
      return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second)};
    }
    setVisible(false);const timer=window.setTimeout(()=>setMounted(false),duration);return()=>window.clearTimeout(timer);
  },[open,duration]);
  return {mounted,visible};
}

export function SyncSettingsPanel({preferences,status,appleBooks,onAppleBooks,onToggle,onChoose,onFiles,onSync,onDisconnect}:{preferences:SyncPreferences|null;status:SyncStatus;appleBooks:boolean;onAppleBooks:(enabled:boolean)=>void;onToggle:(enabled:boolean)=>void;onChoose:()=>void;onFiles:(enabled:boolean)=>void;onSync:()=>void;onDisconnect:()=>void}){
  const enabled=preferences?.enabled||false;
  const stateClass=status.state==='synced'?' synced':status.state==='error'?' failed':status.state==='syncing'?' syncing':'';
  const lastSync=status.lastSyncAt?new Date(status.lastSyncAt).toLocaleString(localeTag(),{dateStyle:'short',timeStyle:'short'}):t('sync.never');
  return <section className="sync-settings"><label className="section-label">{t('sync.title')}</label>
    <label className="sync-option"><span>{t('sync.enable')}</span><input type="checkbox" checked={enabled} onChange={event=>onToggle(event.target.checked)}/></label>
    <div className="sync-folder"><div><span>{t('sync.folder')}</span><small title={preferences?.folderPath||''}>{preferences?.folderPath||t('sync.chooseFolder')}</small></div><button type="button" onClick={onChoose}><FolderOpen size={15}/>{preferences?.folderPath?t('common.change'):t('common.choose')}</button></div>
    <label className={'sync-option'+(!enabled?' disabled':'')}><span>{t('sync.files')}</span><input type="checkbox" disabled={!enabled} checked={preferences?.syncBookFiles||false} onChange={event=>onFiles(event.target.checked)}/></label>
    <div className="sync-status"><span className={'sync-dot'+stateClass}/><span>{resolveMessage(status.message)}</span><small>{lastSync}</small></div>
    <div className="sync-actions"><button type="button" className="sync-now" disabled={!enabled||status.state==='syncing'} onClick={onSync}><RefreshCw size={14}/>{t('sync.now')}</button>{enabled&&<button type="button" className="sync-disconnect" onClick={onDisconnect}><Unlink size={14}/>{t('sync.disconnect')}</button>}</div>
    <label className="sync-option apple-books-option"><span>{t('sync.appleBooks')}<small>{t('sync.appleBooksHelp')}</small></span><input type="checkbox" checked={appleBooks} onChange={event=>onAppleBooks(event.target.checked)}/></label>
  </section>;
}

export function BookSettings({book,onClose,onSave,onError,onEdit,onFinished}:{book:Book;onClose:()=>void;onSave:(title:string,author:string)=>Promise<boolean>;onFinished:(finished:boolean)=>Promise<boolean>;onError:(error:string)=>void;onEdit:()=>Promise<void>}){
  const [title,setTitle]=useState(book.title),[author,setAuthor]=useState(book.author==='저자 미상'?'':book.author);
  const [busy,setBusy]=useState(false),[exported,setExported]=useState(false),[pdfBusy,setPdfBusy]=useState(false);
  const [pdfOpen,setPdfOpen]=useState(false);
  const [pdfOptions,setPdfOptions]=useState<PdfOptions>(()=>normalizePdfOptions(undefined,modeLayout(book.settings).fontSize));
  const pdfTouched=useRef(false);
  useEffect(()=>{void window.reader.getPdfPreferences().then(value=>{if(!pdfTouched.current)setPdfOptions(value)})},[]);
  function updatePdfOptions(value:PdfOptions){pdfTouched.current=true;setPdfOptions(value);if(Number.isFinite(value.fontSize))void window.reader.savePdfPreferences(value)}
  const presence=usePanelPresence(true,220);
  useEffect(()=>{const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!busy){if(pdfOpen)setPdfOpen(false);else onClose()}};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape)},[onClose,busy,pdfOpen]);
  const action=async(fn:()=>Promise<unknown>)=>{setBusy(true);try{await fn()}catch(error){onError(String(error))}finally{setBusy(false)}};
  return <div className="book-details-scrim" onPointerDown={event=>{if(event.target===event.currentTarget&&!busy)onClose()}}><section className={'book-details-panel'+(presence.visible?' panel-visible':'')} role="dialog" aria-modal="true" aria-labelledby="book-details-heading"><div className="panel-head"><h2 id="book-details-heading">{t('book.settings')}</h2><button className="icon-button" disabled={busy} onClick={onClose} aria-label={t('common.close')}><X size={18}/></button></div><form onSubmit={event=>{event.preventDefault();void action(async()=>{if(await onSave(title.trim(),author.trim()))onClose()})}}>
    <label>{t('book.title')}<input autoFocus required value={title} onChange={event=>setTitle(event.target.value)} disabled={busy}/></label>
    <label>{t('book.author')}<input value={author} onChange={event=>setAuthor(event.target.value)} disabled={busy}/></label>
    <p className="panel-help">{t('book.metadataHelp')}</p><div className="book-details-save"><button className="icon-button" type="button" onClick={onClose} disabled={busy}>{t('common.cancel')}</button><button className="primary" type="submit" disabled={busy||!title.trim()}>{t('common.save')}</button></div>
  </form><div className="book-file-actions"><button className="book-finished-toggle" aria-pressed={!!book.finished} disabled={busy} onClick={()=>void action(()=>onFinished(!book.finished))}>{t(book.finished?'book.markUnread':'book.markFinished')}</button>{['epub','md','txt'].includes(book.format)&&<button disabled={busy} onClick={()=>void action(onEdit)}>{t('editor.open')}</button>}<button disabled={busy} onClick={()=>void action(()=>window.reader.shareBook(book.id))}>{t('book.share')}</button><button disabled={busy} onClick={()=>void action(()=>window.reader.revealBook(book.id))}>{t('book.finder')}</button><button disabled={busy} onClick={()=>void action(async()=>{setExported(await window.reader.exportBook(book.id))})}>{t('book.export')}</button>{['epub','md','txt'].includes(book.format)&&<button disabled={busy} onClick={()=>setPdfOpen(true)} aria-expanded={pdfOpen}>{pdfBusy?t('pdf.busy'):t('book.exportPdf')}</button>}</div>{pdfOpen&&<form className="pdf-export-options" onSubmit={event=>{event.preventDefault();void action(async()=>{setPdfBusy(true);try{if(await window.reader.exportPdf(book.id,pdfOptions))onClose()}finally{setPdfBusy(false)}})}}><h3>{t('pdf.settings')}</h3><label>{t('pdf.paperSize')}<select autoFocus disabled={busy} value={pdfOptions.paperSize} onChange={event=>updatePdfOptions({...pdfOptions,paperSize:event.target.value as PaperSize})}>{paperSizes.map(size=><option key={size} value={size}>{size}</option>)}</select></label><label>{t('pdf.fontSize')}<input aria-label={t('pdf.fontSize')} type="number" min="8" max="36" step="1" required disabled={busy} value={Number.isFinite(pdfOptions.fontSize)?pdfOptions.fontSize:''} onChange={event=>updatePdfOptions({...pdfOptions,fontSize:event.target.valueAsNumber})}/></label><p className="panel-help">{t('pdf.optionsHelp')}</p><div className="book-details-save"><button className="icon-button" type="button" disabled={busy} onClick={()=>setPdfOpen(false)}>{t('common.cancel')}</button><button className="primary" disabled={busy} type="submit">{pdfBusy?t('pdf.busy'):t('book.exportPdf')}</button></div></form>}{exported&&<p role="status" className="panel-help">{t('book.savedFile')}</p>}</section></div>;
}

export function AppSettings({open,locale,onClose,onLocale,children}:{open:boolean;locale:Locale;onClose:()=>void;onLocale:(locale:Locale)=>void;children:React.ReactNode}){
  const presence=usePanelPresence(open);
  const element=useRef<HTMLElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{const target=event.target as Element;if(!element.current?.contains(target)&&!target.closest('[data-app-settings-trigger]'))closeRef.current()};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.stopPropagation();closeRef.current();(document.querySelector('.library-top [data-app-settings-trigger]') as HTMLElement|null)?.focus()}};
    window.addEventListener('pointerdown',outside);window.addEventListener('keydown',escape,true);
    return()=>{window.removeEventListener('pointerdown',outside);window.removeEventListener('keydown',escape,true)};
  },[open]);
  if(!presence.mounted)return null;
  return <aside ref={element} className={'sync-panel-popover app-settings-panel'+(presence.visible?' panel-visible':'')} role="dialog" aria-labelledby="app-settings-heading" aria-hidden={!open} inert={!open}>
    <div className="panel-head"><h2 id="app-settings-heading">{t('app.settings')}</h2><button className="icon-button" onClick={onClose} aria-label={t('common.close')}><X size={18}/></button></div>
    <section className="app-language"><label className="section-label" htmlFor="app-language">{t('app.language')}</label><select id="app-language" value={locale} onChange={event=>onLocale(event.target.value as Locale)}><option value="ko" lang="ko">한국어</option><option value="en" lang="en">English</option></select></section>
    {children}
    <p className="app-version">Eduba Reader {__APP_VERSION__}</p>
  </aside>;
}
