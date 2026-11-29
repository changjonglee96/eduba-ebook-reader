import {observeReadingInteractions} from './readerPageClick';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft,Undo2,Redo2,Save} from 'lucide-react';
import DOMPurify from 'dompurify';
import type {Book,ImportResult} from '../shared/types';
import type {EditSessionInfo,EditChange,EditSaved,EditToc} from '../shared/editor';
import {t,resolveMessage} from '../shared/i18n';
import {useLocale} from './useLocale';
import {styleEpubDocument} from './epub';
import {renderMarkdown} from './markdown';
import {readerFontFaces,readerFontStackFor} from './fonts';
import './editor.css';
type Step={change:EditChange;before:string};
export function Editor({onPageInteraction,book,session,onClose,onImported,onSaved,onDraft,fromReader,initialAnchor}:{onPageInteraction?:(y:number)=>void;book:Book;session:EditSessionInfo;onClose:()=>void;onImported:(result:ImportResult)=>void;onSaved:(book:Book)=>void;onDraft?:(source:string)=>void;fromReader?:boolean;initialAnchor?:{text:string;ratio:number;progress:number}|null}){
  useLocale();
  const editorRoot=useRef<HTMLDivElement>(null),interactionRef=useRef(onPageInteraction);interactionRef.current=onPageInteraction;
  useEffect(()=>observeReadingInteractions(document,{contains:node=>!!editorRoot.current?.querySelector('.edit-paper')?.contains(node),onInteraction:y=>interactionRef.current?.(y)}),[]);
  const [chapter,setChapter]=useState(session.documents[0]?.id||'');
  const [preview,setPreview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState(false),[saved,setSaved]=useState<EditSaved|null>(null);
  const [,refresh]=useState(0),iframe=useRef<HTMLIFrameElement>(null),source=useRef<HTMLTextAreaElement>(null);
  const values=useRef<Record<string,Record<string,string>>>(session.format==='epub'?Object.fromEntries(session.documents.map(doc=>[doc.id,{...doc.values}])):{'':{source:session.source}});
  const baseline=useRef(Object.fromEntries(Object.entries(values.current).map(([id,nodes])=>[id,{...nodes}])));
  const dirtyNodes=useRef(new Set<string>()),recoveredDirty=useRef(session.recovered);
  const undo=useRef<Step[]>([]),redo=useRef<Step[]>([]),pending=useRef(Promise.resolve()),working=useRef(false),fragment=useRef('');
  const exitRequested=useRef(false);
  const inPlace=session.format!=='epub';
  const [savedText,setSavedText]=useState(false);
  const liveMarkdown=!!fromReader&&session.format==='md';
  // In-place Markdown editing: the clicked Reader block itself becomes editable and
  // shows its own source; leaving it re-renders the document from the updated source.
  const liveBlock=useRef<{el:HTMLElement;html:string;base:string;start:number;end:number;prefix:string;trail:string;cleanup:()=>void}|null>(null);
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  useEffect(()=>{if(liveMarkdown)setSlot(document.querySelector<HTMLElement>('.reader-layer .reader-top .reader-edit-slot'))},[liveMarkdown]);
  function blockSource(el:HTMLElement,source:string){
    const startLine=Number(el.dataset.sourceStart),endLine=Number(el.dataset.sourceEnd);if(!Number.isFinite(startLine)||!Number.isFinite(endLine))return null;
    const lines=source.split(/(?<=\n)/);let start=0;for(let i=0;i<startLine;i++)start+=lines[i]?.length||0;let end=start;for(let i=startLine;i<endLine;i++)end+=lines[i]?.length||0;
    return {start,end};
  }
  function releaseBlock(){
    const active=liveBlock.current;if(!active)return null;liveBlock.current=null;active.cleanup();
    // Restore the markup React rendered so the Reader's DOM matches its content string again.
    active.el.removeAttribute('contenteditable');active.el.classList.remove('md-live-block');active.el.innerHTML=active.html;return active;
  }
  function commitBlock(){const active=releaseBlock();if(!active)return;const next=values.current[''].source;if(next!==active.base)onDraft?.(next)}
  function activateBlock(el:HTMLElement,point?:{x:number;y:number}){
    const source=values.current[''].source,range=blockSource(el,source);if(!range)return;
    const slice=source.slice(range.start,range.end),trail=slice.match(/\n*$/)![0],body=slice.slice(0,slice.length-trail.length);
    const prefix=/^h[1-6]$/i.test(el.tagName)?body.match(/^ {0,3}#{1,6}(?:[ \t]+|$)/)?.[0]||'':'';
    const html=el.innerHTML;el.textContent=body.slice(prefix.length);el.contentEditable='plaintext-only';el.spellcheck=true;el.classList.add('md-live-block');
    const input=()=>{const text=(el.textContent||'').replace(/\u00a0/g,' ');const replacement=text.trim()?prefix+text+trail:'';change({document:'',node:'source',value:source.slice(0,range.start)+replacement+source.slice(range.end)})};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();el.blur()}};
    const blur=()=>{if(liveBlock.current?.el===el)commitBlock()};
    el.addEventListener('input',input);el.addEventListener('keydown',key);el.addEventListener('blur',blur);
    liveBlock.current={el,html,base:source,...range,prefix,trail,cleanup:()=>{el.removeEventListener('input',input);el.removeEventListener('keydown',key);el.removeEventListener('blur',blur)}};
    el.focus({preventScroll:true});
    const caret=point&&document.caretRangeFromPoint?.(point.x,point.y),selection=window.getSelection();
    if(selection){if(caret&&el.contains(caret.startContainer)){selection.removeAllRanges();selection.addRange(caret)}else selection.selectAllChildren(el),selection.collapseToEnd()}
  }
  useEffect(()=>{
    if(!liveMarkdown)return;
    const article=document.querySelector<HTMLElement>('.reader-layer .tab-reader.active .book-stage .prose');if(!article)return;
    let disposed=false;
    const down=(event:MouseEvent)=>{
      if(event.button!==0||busy)return;
      const target=event.target as Element;if(target.closest('a,button,input,textarea,[contenteditable]'))return;
      const block=target.closest<HTMLElement>('[data-source-start][data-source-end]');if(!block||!article.contains(block))return;
      event.preventDefault();event.stopPropagation();
      const point={x:event.clientX,y:event.clientY},active=liveBlock.current;
      if(!active){activateBlock(block,point);return}
      // Leaving another edited block re-renders the document, so re-find the target by its
      // source line after shifting for the lines the edited block gained or lost.
      const previous=active.el,startLine=Number(block.dataset.sourceStart),activeEnd=Number(previous.dataset.sourceEnd);
      const before=active.base.slice(active.start,active.end).split('\n').length,now=values.current[''].source.length-active.base.length+active.end;
      const after=values.current[''].source.slice(active.start,now).split('\n').length;
      const line=startLine>=activeEnd?startLine+after-before:startLine;
      const changed=values.current[''].source!==active.base;commitBlock();
      if(!changed){activateBlock(block,point);return}
      let frames=0;const find=()=>{if(disposed)return;const next=article.querySelector<HTMLElement>(`[data-source-start="${line}"]`);if(next&&!previous.isConnected){activateBlock(next);return}if(++frames<20)requestAnimationFrame(find)};requestAnimationFrame(find);
    };
    article.addEventListener('mousedown',down,true);
    return()=>{disposed=true;article.removeEventListener('mousedown',down,true);releaseBlock()};
  },[liveMarkdown,busy]);
  useEffect(()=>{if(!fromReader||!initialAnchor||session.format==='epub'||preview)return;const editor=source.current;if(!editor)return;const guess=Math.round(session.source.length*initialAnchor.progress);const matches:number[]=[];if(initialAnchor.text){let at=session.source.indexOf(initialAnchor.text);while(at>=0){matches.push(at);at=session.source.indexOf(initialAnchor.text,at+1)}}const offset=matches.length?matches.reduce((best,at)=>Math.abs(at-guess)<Math.abs(best-guess)?at:best):guess;editor.focus({preventScroll:true});editor.setSelectionRange(offset,offset);editor.scrollTop=Math.max(0,(editor.scrollHeight-editor.clientHeight)*initialAnchor.progress);},[fromReader,session.id,preview]);
  const dirty=recoveredDirty.current||dirtyNodes.current.size>0;
  const actionRef=useRef({requestClose:()=>{},save:async()=>{}});
  const historyRef=useRef({undo:()=>{},redo:()=>{}});
  function persist(change:EditChange){pending.current=pending.current.catch(()=>{}).then(()=>window.reader.updateEditor(session.id,[change])).catch(err=>{setError(String(err));throw err});void pending.current.catch(()=>{})}
  function change(value:EditChange,record=true){
    const before=values.current[value.document][value.node];if(before===value.value)return;
    if(record){undo.current.push({change:value,before});if(undo.current.length>200)undo.current.shift();redo.current=[]}
    values.current[value.document][value.node]=value.value;const key=value.document+'\0'+value.node;if(baseline.current[value.document][value.node]===value.value)dirtyNodes.current.delete(key);else dirtyNodes.current.add(key);persist(value);setSaved(null);setSavedText(false);refresh(n=>n+1);
  }
  function reflect(change:EditChange){
    if(change.document===''){if(source.current)source.current.value=change.value;if(liveMarkdown){releaseBlock();onDraft?.(change.value)}return}
    if(change.document===chapter){const el=iframe.current?.contentDocument?.querySelector(`[data-edit-node="${change.node}"]`);if(el)el.textContent=change.value}
    else setChapter(change.document);
  }
  function history(back:boolean){if(working.current)return;const step=(back?undo:redo).current.pop();if(!step)return;const next={...step.change,value:back?step.before:step.change.value};(back?redo:undo).current.push(step);change(next,false);reflect(next)}
  historyRef.current={undo:()=>history(true),redo:()=>history(false)};
  async function close(){await pending.current.catch(()=>{});await window.reader.closeEditor(session.id);onClose()}
  async function save(){
    if(working.current)return;working.current=true;setBusy(true);setError('');
    try{commitBlock();await pending.current.catch(()=>{});const all=Object.entries(values.current).flatMap(([document,nodes])=>Object.entries(nodes).map(([node,value])=>({document,node,value})));await window.reader.updateEditor(session.id,all);const result=await window.reader.saveEditor(session.id);if(result){baseline.current=Object.fromEntries(Object.entries(values.current).map(([id,nodes])=>[id,{...nodes}]));dirtyNodes.current.clear();recoveredDirty.current=false;setConfirm(false);if(result.inPlace&&result.book){onSaved(result.book);setSavedText(true);await close()}else if(result.managed&&result.book){onImported({books:[result.book],total:1,duplicates:0,unsupported:0,failures:[]});setSavedText(true);setSaved(null);if(exitRequested.current)await close()}else setSaved(result);refresh(n=>n+1)}}catch(err){setError(String(err))}finally{working.current=false;setBusy(false)}
  }
  actionRef.current={requestClose:()=>{if(working.current)return;if(dirty){exitRequested.current=true;setConfirm(true)}else void close().catch(err=>setError(String(err)))},save};
  useEffect(()=>window.reader.onEditorClose(()=>actionRef.current.requestClose()),[]);
  function shortcut(event:KeyboardEvent){
    if(!(event.metaKey||event.ctrlKey))return;
    if(event.key.toLowerCase()==='z'){event.preventDefault();event.stopPropagation();event.shiftKey?historyRef.current.redo():historyRef.current.undo()}
    if(event.key.toLowerCase()==='s'){event.preventDefault();void actionRef.current.save()}
    if(session.format==='md'&&source.current&&source.current===event.target&&['b','i'].includes(event.key.toLowerCase())){event.preventDefault();const el=source.current,delimiter=event.key.toLowerCase()==='b'?'**':'*',start=el.selectionStart,end=el.selectionEnd;el.setRangeText(delimiter+el.value.slice(start,end)+delimiter,start,end,'select');change({document:'',node:'source',value:el.value})}
  }
  const shortcutRef=useRef(shortcut);shortcutRef.current=shortcut;
  useEffect(()=>{const key=(event:KeyboardEvent)=>shortcutRef.current(event);window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true)},[]);
  const displayDocument=useMemo(()=>{
    const ch=session.documents.find(doc=>doc.id===chapter);if(!ch)return '';
    const clean=DOMPurify.sanitize(ch.html,{WHOLE_DOCUMENT:true,ADD_TAGS:['link'],ADD_ATTR:['data-edit-node'],FORBID_TAGS:['script','iframe','object','embed','form','base','meta']});
    const doc=new DOMParser().parseFromString(clean,'text/html');
    const base=doc.createElement('base');base.href=`eduba-edit://${session.id}/${chapter.split('/').map(encodeURIComponent).join('/')}`;doc.head.prepend(base);
    const csp=doc.createElement('meta');csp.httpEquiv='Content-Security-Policy';csp.content="default-src 'none'; style-src 'unsafe-inline' eduba-edit:; img-src eduba-edit: data: blob:; font-src eduba-edit: data:; script-src 'none'";doc.head.prepend(csp);
    for(const el of doc.querySelectorAll<HTMLElement>('[data-edit-node]')){el.textContent=values.current[chapter][el.dataset.editNode!];el.contentEditable='plaintext-only';el.spellcheck=true;el.setAttribute('role','textbox');el.setAttribute('aria-multiline','true')}
    styleEpubDocument({document:doc},{...book.settings,mode:'scroll'});
    const style=doc.createElement('style');style.textContent=`html{overflow-y:auto;scrollbar-width:thin!important}html::-webkit-scrollbar{display:block!important;width:8px}body{margin:0;overflow-wrap:anywhere}img,svg{max-width:100%;height:auto}[data-edit-node]:focus{outline:1px solid #9d8a5b66;outline-offset:3px;border-radius:2px} [data-edit-node]{white-space:pre-wrap}`;doc.head.append(style);
    return '<!doctype html>'+doc.documentElement.outerHTML;
  },[chapter,session,book.settings]);
  const navigationRef=useRef<(href:string)=>void>(()=>{});
  function navigate(href:string){
    const [file,hash]=href.split('#');const id=session.documents.find(doc=>doc.id===decodeURIComponent(file))?.id;if(!id)return;
    fragment.current=hash?decodeURIComponent(hash):'';
    if(id===chapter){const doc=iframe.current?.contentDocument;if(hash)doc?.getElementById(fragment.current)?.scrollIntoView({block:'start'});else doc?.defaultView?.scrollTo(0,0)}else setChapter(id);
  }
  navigationRef.current=navigate;
  const cleanupFrame=useRef<(()=>void)|undefined>(undefined);
  useEffect(()=>()=>cleanupFrame.current?.(),[]);
  function frameLoaded(){
    cleanupFrame.current?.();const doc=iframe.current?.contentDocument;if(!doc)return;
    const input=(event:Event)=>{const el=(event.target as Element).closest<HTMLElement>('[data-edit-node]');if(el)change({document:chapter,node:el.dataset.editNode!,value:el.textContent||''})};
    const key=(event:KeyboardEvent)=>shortcutRef.current(event);
    const click=(event:MouseEvent)=>{const anchor=(event.target as Element).closest('a');if(!anchor)return;event.preventDefault();if((event.metaKey||event.ctrlKey)&&anchor.getAttribute('href')){const url=new URL(anchor.getAttribute('href')!,doc.baseURI);if(url.protocol==='eduba-edit:')navigationRef.current(decodeURIComponent(url.pathname.slice(1))+url.hash)}};
    const dismiss=observeReadingInteractions(doc,{contains:()=>true,onInteraction:y=>interactionRef.current?.(y)});
    doc.addEventListener('input',input);doc.addEventListener('keydown',key,true);doc.addEventListener('click',click,true);
    cleanupFrame.current=()=>{dismiss();doc.removeEventListener('input',input);doc.removeEventListener('keydown',key,true);doc.removeEventListener('click',click,true)};
    if(fragment.current)doc.getElementById(fragment.current)?.scrollIntoView({block:'start'});
  }
  useEffect(()=>{const doc=iframe.current?.contentDocument;for(const el of doc?.querySelectorAll<HTMLElement>('[data-edit-node]')||[])el.contentEditable=busy?'false':'plaintext-only'},[busy]);
  const settings=book.settings;
  const readerFontStack=readerFontStackFor(settings);
  const liveControls=liveMarkdown&&slot&&createPortal(<><span className="reader-edit-status" role="status">{t('editor.mode')}{dirty?' · '+t('editor.unsaved'):savedText?' · '+t('editor.savedText'):''}</span><button className="icon-button" disabled={busy||!undo.current.length} onClick={()=>history(true)} title={t('menu.undo')} aria-label={t('menu.undo')}><Undo2 size={17}/></button><button className="icon-button" disabled={busy||!redo.current.length} onClick={()=>history(false)} title={t('menu.redo')} aria-label={t('menu.redo')}><Redo2 size={17}/></button><button className="icon-button reader-edit-save" disabled={busy} onClick={()=>void save()} title={t('common.save')}><Save size={16}/><span>{busy?t('editor.saving'):t('common.save')}</span></button><button className="icon-button" disabled={busy} onClick={()=>actionRef.current.requestClose()} title={t('editor.backReader')} aria-label={t('editor.backReader')}><ArrowLeft size={18}/></button></>,slot);
  return <div ref={editorRoot} className={'edit-mode theme-'+settings.theme+(fromReader&&session.format!=='epub'?' inline-editor':'')+(fromReader&&session.format==='md'?' inline-markdown-editor':'')}>
    {liveControls}{!liveMarkdown&&<header className="edit-toolbar"><button className="icon-button" disabled={busy} onClick={()=>actionRef.current.requestClose()} aria-label={t(fromReader?'editor.backReader':'editor.back')}><ArrowLeft size={18}/></button><div className="edit-title"><strong>{book.title}</strong><span>{t('editor.mode')}{dirty?' · '+t('editor.unsaved'):savedText?' · '+t('editor.savedText'):''}</span></div><div className="edit-actions"><button disabled={busy||!undo.current.length} onClick={()=>history(true)} title={t('menu.undo')}><Undo2 size={17}/></button><button disabled={busy||!redo.current.length} onClick={()=>history(false)} title={t('menu.redo')}><Redo2 size={17}/></button>{session.format==='md'&&!(fromReader)&&<div className="segmented"><button className={!preview?'active':''} onClick={()=>setPreview(false)}>{t('editor.source')}</button><button className={preview?'active':''} onClick={()=>setPreview(true)}>{t('editor.preview')}</button></div>}<button className="primary" disabled={busy} onClick={()=>void save()}><Save size={16}/>{busy?t('editor.saving'):t(inPlace?'common.save':'editor.save')}</button></div></header>}
    <div className="edit-notice">{t(inPlace?'editor.inPlaceHelp':'editor.originalSafe')}{session.mobi&&<strong> {t('editor.mobi')}</strong>}{session.format==='epub'&&<span> {t('editor.textHelp')}</span>}</div>
    {error&&<div className="edit-error" role="alert">{resolveMessage(error)}</div>}
    {liveMarkdown?null:<div className="edit-workspace" inert={busy||confirm||!!saved}>
      {session.format==='epub'&&<nav className="edit-toc" aria-label={t('reader.toc')}><h2>{t('reader.toc')}</h2><EditorToc items={session.toc} onGo={navigate}/></nav>}
      <main className="edit-paper" style={{maxWidth:settings.layoutByMode.scroll.contentWidth,fontFamily:readerFontStack,fontSize:settings.layoutByMode.scroll.fontSize,lineHeight:settings.layoutByMode.scroll.lineHeight,letterSpacing:settings.layoutByMode.scroll.letterSpacing}}><style>{readerFontFaces(settings)}</style>
        {session.format==='epub'?<iframe ref={iframe} title={t('editor.document')} sandbox="allow-same-origin" srcDoc={displayDocument} onLoad={frameLoaded}/>:preview?<article className="document-content edit-preview" style={{padding:settings.layoutByMode.scroll.pageMargin}} dangerouslySetInnerHTML={{__html:renderMarkdown(values.current[''].source)}}/>:<textarea ref={source} aria-label={t('editor.document')} spellCheck readOnly={busy} value={values.current[''].source} onChange={event=>change({document:'',node:'source',value:event.target.value})} style={{padding:settings.layoutByMode.scroll.pageMargin}}/>}
      </main>
    </div>}
    {(confirm||saved)&&<div className="edit-dialog-scrim"><section className="book-details-panel panel-visible" role="dialog" aria-modal="true" aria-labelledby="edit-dialog-title"><h2 id="edit-dialog-title">{t(confirm?'editor.unsaved':'editor.saved')}</h2>{saved&&!confirm&&<p>{saved.name}</p>}<div className="edit-dialog-actions">{confirm?<><button autoFocus onClick={()=>{exitRequested.current=false;window.reader.cancelEditorClose();setConfirm(false)}}>{t('editor.continue')}</button><button onClick={()=>void close().catch(err=>setError(String(err)))}>{t('editor.discard')}</button><button className="primary" onClick={()=>void save()}>{t(inPlace?'common.save':'editor.save')}</button></>:<><button onClick={()=>{setSaved(null);if(exitRequested.current)void close()}}>{t('editor.done')}</button><button className="primary" disabled={busy} onClick={async()=>{setBusy(true);try{onImported(await window.reader.importEdited(session.id,saved!.token));setSaved(null);if(exitRequested.current)await close()}catch(err){setError(String(err))}finally{setBusy(false)}}}>{t('editor.add')}</button></>}</div></section></div>}
  </div>;
}
function EditorToc({items,onGo}:{items:EditToc[];onGo:(href:string)=>void}){return <ul>{items.map((item,i)=><li key={item.href+':'+i}><button onClick={()=>onGo(item.href)}>{item.label}</button>{item.children.length>0&&<EditorToc items={item.children} onGo={onGo}/>}</li>)}</ul>}
