import {epubBytes} from './epubBytes';
import {MessageSquare,Trash2,X} from 'lucide-react';
import {createPaperMapper,paintSheets,paperSelection,type PaperOriginal} from './paperAnchors';
import type {Annotation} from '../shared/types';
import {useMemo,useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import ePub from 'epubjs';
import DOMPurify from 'dompurify';
import {t} from '../shared/i18n';
import {modeLayout,type Book} from '../shared/types';
import {readerFontFaces,readerFontFamily,readerFontStackFor} from './fonts';
import {isNoteReference,noteElement} from './footnote';
import {normalizeTocItem,type Navigation,type TocItem} from './readerShared';
import {resolveTocTarget} from './toc';
import {PAPER_HEIGHT,PAPER_WIDTH,paginatePaperSection,type PaperPage} from './epubPaperPagination';
import './epubPaper.css';

type Target={x:number;y:number;anchor:string;quote:string;existing?:Annotation};
type Props={
  annotations:Annotation[];
  onAnnotate:(item:Annotation)=>Promise<void>;
  onDeleteAnnotation:(id:string)=>Promise<void>;
  pageControl?:(page:number,jump:(target:string)=>boolean)=>React.ReactNode;
  book:Book;onPosition:(position:string)=>void;onNav:(nav:Navigation)=>void;
  onToc:(items:TocItem[])=>void;onTocCurrent?:(href:string|null)=>void;
  onReady:()=>void;onError:(error:string)=>void;onPageClick?:(y:number)=>void;
};
type PaperSection={body:HTMLElement;anchors:string[];base:string};
type PaperSource={section:(spine:number)=>Promise<PaperSection>;toc:TocItem[];hrefs:string[];navPath:string};
type SheetBook={layout:object;complete:boolean;pages:PaperPage[];toc:TocItem[];hrefs:string[];navPath:string};
const compare=new (ePub as any).CFI();

export function EpubPaperReader(props:Props){
  const {book,onError}=props;
  const originals=useRef<PaperOriginal[]>([]);
  const [menu,setMenu]=useState<Target|null>(null);
  const [note,setNote]=useState<(Target&{draft:string})|null>(null);
  const menuEl=useRef<HTMLDivElement>(null);
  const noteEl=useRef<HTMLDivElement>(null);
  const colors=['#f1ce72','#a9cfb2','#b4c9ea','#dfa9bd'];
  function placed(x:number,y:number,width=230,height=180){
    return {x:Math.max(8,Math.min(x,innerWidth-width-8)),y:Math.max(8,Math.min(y,innerHeight-height-8))};
  }
  function openNote(target:Target){
    setMenu(null);
    setNote({...target,draft:target.existing?.note||'',...placed(target.x,target.y,315,250)});
  }
  async function addHighlight(target:Target,color:string,draft=''){
    const item=target.existing?{...target.existing,note:draft}:{
      id:crypto.randomUUID(),bookId:book.id,anchor:target.anchor,quote:target.quote,color,note:draft,createdAt:Date.now()
    };
    await props.onAnnotate(item);
    setMenu(null);setNote(null);
    window.getSelection()?.removeAllRanges();
  }
  function saveNote(){
    if(note)void addHighlight(note,note.existing?.color||colors[0],note.draft).catch(error=>onError(String(error)));
  }
  async function removeHighlight(){
    if(!menu?.existing)return;
    try{await props.onDeleteAnnotation(menu.existing.id);setMenu(null);window.getSelection()?.removeAllRanges()}
    catch(error){onError(String(error))}
  }
  useEffect(()=>{
    function outside(event:PointerEvent){
      if(!menuEl.current?.contains(event.target as Node)&&!noteEl.current?.contains(event.target as Node)){
        setMenu(null);setNote(null);
      }
    }
    function escape(event:KeyboardEvent){if(event.key==='Escape'){setMenu(null);setNote(null)}}
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape)};
  },[]);
  function context(event:React.MouseEvent,spine:number){
    const selection=window.getSelection();
    const mark=(event.target as Element).closest<HTMLElement>('mark[data-annotation]');
    const existing=props.annotations.find(a=>a.id===mark?.dataset.annotation);
    const point=placed(event.clientX,event.clientY);
    if(selection?.rangeCount&&!selection.isCollapsed&&selection.toString().trim()){
      const range=selection.getRangeAt(0);
      if(!frame.current?.contains(range.commonAncestorContainer))return;
      const start=range.startContainer.parentElement?.closest('[data-paper-spine]');
      const end=range.endContainer.parentElement?.closest('[data-paper-spine]');
      if(!start||start.getAttribute('data-paper-spine')!==String(spine)||end?.getAttribute('data-paper-spine')!==String(spine))return;
      const target=paperSelection(range,originals.current[spine]);
      if(!target)return;
      setMenu({...point,...target});
    }else if(existing)setMenu({...point,existing,anchor:existing.anchor,quote:existing.quote});
    else return;
    event.preventDefault();
  }
  const live=useRef(props);live.current=props;
  const frame=useRef<HTMLDivElement>(null);
  const measuring=useRef<HTMLDivElement>(null);
  const current=useRef(0);
  const pendingPage=useRef<number|null>(null);
  const pendingToc=useRef<string|null>(null);
  const location=useRef(book.position);
  const scrollFrame=useRef(0);
  const [index,setIndex]=useState(0);
  const [source,setSource]=useState<PaperSource|null>(null);
  const [result,setResult]=useState<SheetBook|null>(null);
  const [failed,setFailed]=useState(false);
  const [size,setSize]=useState({width:0,height:0});
  const mode=book.settings.mode;
  const {fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align}=modeLayout(book.settings);
  const family=readerFontFamily(book.settings);
  const typography={'--paper-font':readerFontStackFor(book.settings),'--paper-size':fontSize+'px',
    '--paper-leading':lineHeight,'--paper-letter':letterSpacing+'px','--paper-paragraph':paragraphSpacing+'em',
    '--paper-margin':pageMargin+'px','--paper-vertical':verticalMargin+'px','--paper-align':align} as CSSProperties;
  const spread=mode==='spread';
  const zoom=book.settings.pdfZoom||1;
  const fit=book.settings.pdfFit||(mode==='scroll'?'width':'page');
  const heightScale=Math.max(.1,(size.height-24)/PAPER_HEIGHT);
  const widthScale=Math.max(.1,(size.width-24)/(PAPER_WIDTH*(spread?2:1)));
  const scale=(fit==='width'?widthScale:heightScale)*zoom;
  useLayoutEffect(()=>{window.dispatchEvent(new CustomEvent('reader-width-ratio',{detail:widthScale/heightScale}))},[widthScale,heightScale,book.id]);

  useLayoutEffect(()=>{
    const element=frame.current!;
    const observer=new ResizeObserver(()=>setSize({width:element.clientWidth,height:element.clientHeight}));
    observer.observe(element);
    return()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    let cancelled=false;
    let epub:ReturnType<typeof ePub>|undefined;
    const imageUrls=new Map<string,string>();
    async function load(){
      const data=await epubBytes(book);
      if(cancelled)return;
      epub=ePub(data,{replacements:'none'});
      const publication=epub;
      await Promise.all([publication.ready,publication.opened]);
      if(cancelled)return;
      const sections=(publication.spine as unknown as {spineItems:any[]}).spineItems;
      const hrefs=sections.map(section=>String(section.href));
      const toc=(publication.navigation?.toc||[]).map(normalizeTocItem);
      const navPath=String((publication as any).packaging?.navPath||(publication as any).packaging?.ncxPath||'');
      const cache=new Map<number,Promise<PaperSection>>();
      function sectionAt(spine:number){
        let section=cache.get(spine);
        if(!section){
          section=readSection(spine);
          cache.set(spine,section);
        }
        return section;
      }
      async function readSection(spine:number):Promise<PaperSection>{
        const section=sections[spine];
        await section.load(publication.load.bind(publication));
        if(cancelled)throw Error('Cancelled EPUB load');
        const doc=section.document.cloneNode(true) as Document;
        const list=Array.from(section.document.body.childNodes,(node:unknown)=>{
          const source=node as Node;
          return section.cfiFromElement(source.nodeType===Node.ELEMENT_NODE?source:source.parentElement);
        });
        for(const element of doc.querySelectorAll('script,style,link,iframe,object,embed'))element.remove();
        const body=document.createElement('div');
        body.innerHTML=DOMPurify.sanitize(doc.body.innerHTML,{ADD_ATTR:['epub:type'],FORBID_ATTR:['style','class','srcset'],
          FORBID_TAGS:['form','input','button','video','audio','source','picture','use','image'],
          ALLOWED_URI_REGEXP:/^(?:(?:https?|mailto|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i});
        // Extract only images used by this section. Eager asset replacement
        // makes illustrated EPUBs wait for unrelated chapters and stylesheets.
        await Promise.all(Array.from(body.querySelectorAll<HTMLImageElement>('img'),async image=>{
          const src=image.getAttribute('src')||'';
          if(/^data:image\//i.test(src))return;
          image.removeAttribute('src');
          if(!src)return;
          try{
            const origin='https://folio.invalid';
            const url=new URL(src,new URL(section.url,origin));
            if(url.origin!==origin)return;
            const filename=decodeURI(url.pathname);
            let blobUrl=imageUrls.get(filename);
            if(!blobUrl){
              const blob=await (publication as any).archive.getBlob(filename);
              if(cancelled)return;
              blobUrl=imageUrls.get(filename);
              if(!blobUrl){blobUrl=URL.createObjectURL(blob);imageUrls.set(filename,blobUrl)}
            }
            image.src=blobUrl;
          }catch{/* The fallback image description remains visible. */}
        }));
        if(cancelled)throw Error('Cancelled EPUB load');
        originals.current[spine]={doc:section.document,base:section.cfiBase};
        section.unload();
        return {body,anchors:list,base:section.cfiBase};
      }
      setSource({section:sectionAt,toc,hrefs,navPath});
      live.current.onToc(toc);
    }
    void load().catch(reportFailure);
    return()=>{cancelled=true;epub?.destroy();for(const url of imageUrls.values())URL.revokeObjectURL(url)};
    function reportFailure(error:unknown){
      if(!cancelled){console.warn('EPUB print layout',error);setFailed(true);live.current.onError(t('reader.paperUnavailable'))}
    }
  },[book.id]);

  const previousSource=useRef<object|null>(null);
  useEffect(()=>{
    if(!source)return;
    const delay=previousSource.current===source?120:0;
    previousSource.current=source;
    let cancelled=false;

    const {toc,hrefs,navPath}=source;
    const generation={};
    let lastCommit=0,shown=false;
    let sliceStarted=performance.now();
    const pause=async()=>{
      if(performance.now()-sliceStarted<8)return;
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      sliceStarted=performance.now();
    };
    async function layout(){
      const settle=(work:Promise<unknown>,ms:number)=>new Promise<void>(resolve=>{
        const timer=setTimeout(resolve,ms);
        void work.then(()=>{clearTimeout(timer);resolve()},()=>{clearTimeout(timer);resolve()});
      });
      await settle(document.fonts.load(`${fontSize}px "${family}"`,'Sample 한글'),300);
      const measure=measuring.current;
      if(cancelled||!measure)return;
      const content=measure.querySelector<HTMLElement>('.paper-content')!;
      const footer=measure.querySelector<HTMLElement>('.paper-notes')!;
      content.replaceChildren();footer.replaceChildren();footer.hidden=true;
      const pages:PaperPage[]=[];
      function publish(complete=false){
        if(!pages.length||cancelled)return;
        if(!shown){
          const restored=findAnchor(pages,location.current);
          current.current=restored;setIndex(restored);
          shown=true;
          live.current.onReady();
        }
        lastCommit=performance.now();
        setResult({layout:generation,complete,pages:pages.slice(),toc,hrefs,navPath});
      }
      let savedSpine=0;
      try{if(location.current.startsWith('epubcfi('))savedSpine=new (ePub as any).CFI(location.current).spinePos||0}catch{}
      const headingsBySection=new Map<string,{label:string;fragment:string|undefined}[]>();
      function indexHeadings(items:TocItem[]){
        for(const item of items){
          const target=resolveTocTarget(item.href,navPath,hrefs);
          if(target){
            const headings=headingsBySection.get(target.sectionHref)??[];
            headings.push({label:item.label,fragment:target.fragment});
            headingsBySection.set(target.sectionHref,headings);
          }
          indexHeadings(item.subitems);
        }
      }
      indexHeadings(toc);
      let chapter='';
      for(const [spine,href] of hrefs.entries()){
        if(cancelled)return;
        const {body:raw,anchors,base}=await source!.section(spine);
        if(cancelled)return;
        const body=raw.cloneNode(true) as HTMLElement;
        const notes=new Map<string,string>();
        for(const link of body.querySelectorAll<HTMLAnchorElement>('a[href]')){
          try{
            const target=resolveTocTarget(link.getAttribute('href')!,href,hrefs);
            if(!target?.fragment)continue;
            const targetSpine=hrefs.indexOf(target.sectionHref);
            if(targetSpine!==spine&&!isNoteReference(link,target.fragment,null)&&!link.closest('sup')&&!/^\d+$/.test(link.textContent?.trim()||''))continue;
            const noteBody=targetSpine===spine?body:(await source!.section(targetSpine)).body;
            if(cancelled)return;
            const element=noteBody.querySelector('#'+CSS.escape(target.fragment));
            if(!element||!isNoteReference(link,target.fragment,element))continue;
            const note=noteElement(element);
            if(!note||note.contains(link))continue;
            const key=targetSpine+':'+target.fragment;
            const label=document.createElement('span');
            label.textContent=link.textContent?.trim()||'';
            const copy=note.cloneNode(true) as HTMLElement;
            const backlink=copy.querySelector('a[href]');
            if(backlink?.textContent?.trim()===label.textContent)backlink.remove();
            notes.set(key,label.outerHTML+'<div>'+copy.innerHTML+'</div>');
            link.dataset.paperNote=key;
            note.setAttribute('hidden','');
          }catch{/* Malformed publisher links do not stop pagination. */}
        }
        if(!Array.from(body.childNodes).some(node=>node instanceof Element?!node.hasAttribute('hidden'):!!node.textContent?.trim()))continue;
        const headings=headingsBySection.get(href)??[];
        const chapterEntry=headings[0];
        if(chapterEntry)chapter=chapterEntry.label;
        else chapter=body.querySelector('h1,h2')?.textContent?.trim()||chapter;
        const images=Array.from(body.querySelectorAll<HTMLImageElement>('img[src]'));
        if(images.length)await settle(Promise.allSettled(images.map(image=>image.decode())),1000);
        if(cancelled)return;
        const mapPage=createPaperMapper(originals.current[spine]);
        const sectionPages=paginatePaperSection({body,content,notes:footer,lookup:notes,spine,
          anchor:block=>anchors[block]||`epubcfi(${base}!/4)`,chapter});
        for(const page of sectionPages){
          if(cancelled)return;
          if(!page){await pause();continue}
          mapPage(page);
          for(const {label,fragment} of headings){if(fragment&&page.ids.includes(fragment))chapter=label}
          page.chapter=chapter;
          pages.push(page);
          if((!shown&&spine>=savedSpine&&(!location.current.startsWith('epubcfi(')||spine>savedSpine||compare.compare(page.anchor,location.current)>=0))){
            publish();
            await new Promise<void>(resolve=>setTimeout(resolve,0));
            sliceStarted=performance.now();
          }else if(shown&&performance.now()-lastCommit>=180)publish();
          await pause();
        }
        await pause();
      }
      if(cancelled)return;
      if(!pages.length)throw Error(t('reader.paperUnavailable'));
      publish(true);
    }
    const timer=window.setTimeout(()=>void layout().catch(error=>{
      if(!cancelled){console.warn('EPUB print pagination',error);setFailed(true);live.current.onError(t('reader.paperUnavailable'))}
    }),delay);
    return()=>{cancelled=true;window.clearTimeout(timer)};
  },[source,fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align,family]);

  const stride=PAPER_HEIGHT*scale+14;
  function select(next:number,scroll=true){
    if(!result)return;
    const item=Math.max(0,Math.min(next,result.pages.length-1));
    if(scroll&&mode==='scroll'){
      const scroller=frame.current;
      if(scroller)scroller.scrollTop=12+item*stride;
    }
    if(current.current===item)return;
    setMenu(null);
    current.current=item;setIndex(item);
    location.current=result.pages[item].anchor;
    live.current.onPosition(location.current);
    const href=result.hrefs[result.pages[item].spine];
    const entry=result.toc.find(toc=>resolveTocTarget(toc.href,result.navPath,result.hrefs)?.sectionHref===href);
    live.current.onTocCurrent?.(entry?.href||null);
  }

  function turn(direction:number){
    if(!result)return;
    const start=spread?current.current-current.current%2:current.current;
    const next=start+direction*(spread?2:1);
    if(next>=0&&next<result.pages.length)select(next);
    else if(next>=result.pages.length&&!result.complete)pendingPage.current=next;
  }
  const first=spread?index-index%2:index;
  useLayoutEffect(()=>{
    const container=frame.current;
    if(!result||!container)return;
    if(mode==='scroll'){
      container.scrollTop=12+current.current*stride;
    }else{
      container.scrollTo(0,0);
    }
    return ()=>{
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current=0;
    };
  },[result?.layout,mode,scale,mode==='scroll'?0:first]);

  useLayoutEffect(()=>{
    if(!result)return;
    const goToc=(href:string,base=result.navPath)=>{
      const target=resolveTocTarget(href,base,result.hrefs);
      if(!target)return;
      const spine=result.hrefs.indexOf(target.sectionHref);
      const exact=result.pages.findIndex(page=>page.spine===spine&&target.fragment&&page.ids.includes(target.fragment));
      const first=exact>=0?exact:result.pages.findIndex(page=>page.spine===spine);
      if(first>=0){pendingToc.current=null;select(first)}
      else if(!result.complete)pendingToc.current=href;
    };

    if(pendingPage.current!==null&&(pendingPage.current<result.pages.length||result.complete)){
      const requested=pendingPage.current;
      pendingPage.current=null;
      if(requested<result.pages.length)select(requested);
    }
    if(pendingToc.current){
      const requested=pendingToc.current;
      pendingToc.current=null;
      goToc(requested);
    }
    live.current.onNav({
      next:()=>turn(1),
      prev:()=>turn(-1),
      scroll:direction=>turn(direction),
      go:value=>{if(/^\d+$/.test(value))select(Number(value)-1);else if(value.startsWith('epubcfi('))select(findAnchor(result.pages,value));else goToc(value)},
      goToc:href=>goToc(href),clearSearch:()=>{},
      goSearch:match=>select(Number(match.location)),
      search:async(query,isCurrent=()=>true)=>{
        const needle=query.trim().toLocaleLowerCase();
        if(!needle||!isCurrent())return [];
        return result.pages.flatMap((page,i)=>{
          const at=page.text.toLocaleLowerCase().indexOf(needle);
          return at<0?[]:[{page:i+1,location:String(i),label:page.text.slice(Math.max(0,at-35),at+needle.length+45),text:page.text.slice(Math.max(0,at-35),at+needle.length+45)}];
        });
      }
    });
  },[result,mode]);


  useEffect(()=>{
    const container=frame.current;
    if(!container||mode==='scroll'||!result)return;
    let last=0, distance=0, turned=false;
    function wheel(event:WheelEvent){
      if(event.ctrlKey||event.metaKey)return;
      const horizontal=Math.abs(event.deltaX)>Math.abs(event.deltaY);
      const delta=horizontal?event.deltaX:event.deltaY;
      if(!delta)return;
      const inner=(event.target as Element)?.closest<HTMLElement>('.paper-content-overflow,.paper-notes');
      if(!horizontal&&inner&&(delta>0?inner.scrollTop+inner.clientHeight<inner.scrollHeight-1:inner.scrollTop>0))return;
      const offset=horizontal?container!.scrollLeft:container!.scrollTop;
      const limit=horizontal?container!.scrollWidth-container!.clientWidth:container!.scrollHeight-container!.clientHeight;
      if(delta>0?offset<limit-1:offset>1)return;
      event.preventDefault();
      const now=performance.now();
      if(now-last>180){distance=0;turned=false}
      last=now;
      if(turned)return;
      const unit=event.deltaMode===1?16:event.deltaMode===2?container!.clientHeight:1;
      distance+=delta*unit;
      if(Math.abs(distance)>=42){turned=true;turn(Math.sign(distance))}
    }
    container.addEventListener('wheel',wheel,{passive:false});
    return()=>container.removeEventListener('wheel',wheel);
  },[mode,result]);

  function followScroll(){
    if(mode!=='scroll'||!result||scrollFrame.current||!frame.current)return;
    scrollFrame.current=requestAnimationFrame(()=>{
      scrollFrame.current=0;
      if(live.current.book.settings.mode!=='scroll')return;
      const scroller=frame.current;if(!scroller)return;
      select(Math.floor(Math.max(0,scroller.scrollTop-12+1)/stride),false);
    });
  }
  const scrollWindow=Math.max(2,Math.ceil(size.height/stride)+2);
  const begin=mode==='scroll'?Math.max(0,index-2):first;
  const end=mode==='scroll'?index+scrollWindow:first+(spread?2:1);
  const visible=useMemo(()=>{
    if(!result)return [];
    const pages=result.pages.slice(begin,end);
    return paintSheets(pages,originals.current,props.annotations);
  },[result,props.annotations,begin,end]);
  return <>
    {result&&props.pageControl?.(index+1,target=>{
      const page=Number(target);
      if(!/^\d+$/.test(target)||!Number.isSafeInteger(page)||page<1)return false;
      if(page>result.pages.length){
        if(result.complete)return false;
        pendingPage.current=page-1;
      }else select(page-1);
      return true;
    })}
    <div className="book-stage format-pdf epub-paper-stage" style={typography}>
    <style>{readerFontFaces(book.settings)}</style>
    <div className={'epub-paper-scroll '+(spread?'paper-spread':'')+(mode==='scroll'?' paper-continuous':' paper-paged')} ref={frame} onScroll={followScroll} aria-busy={!result&&!failed}>
      {mode==='scroll'&&begin>0&&<div aria-hidden="true" style={{height:begin*stride}}/>}
      {visible.map((page,offset)=>{
        const number=begin+offset+1;
        return <div key={number} data-sheet={number-1} className="paper-sheet-space" style={{width:PAPER_WIDTH*scale,height:PAPER_HEIGHT*scale}}>
          <div className="paper-sheet" style={{transform:`scale(${scale})`}}>
            <header className={number%2?'paper-odd':'paper-even'}><span>{number}</span><b>{number%2?(page.chapter||book.title):book.title}</b></header>
            <article className={page.overflow?'paper-content paper-content-overflow':'paper-content'} data-paper-spine={page.spine}
              onMouseUp={event=>{if(event.button===0)context(event,page.spine)}}
              onContextMenu={event=>context(event,page.spine)} dangerouslySetInnerHTML={{__html:page.html}} onClick={event=>{
              live.current.onPageClick?.(event.clientY);
              const link=(event.target as Element).closest<HTMLAnchorElement>('a[href]');
              if(!link||!result)return;
              event.preventDefault();
              if(link.dataset.paperNote){
                const footer=event.currentTarget.nextElementSibling as HTMLElement|null;
                footer?.focus({preventScroll:true});
                return;
              }
              const target=resolveTocTarget(link.getAttribute('href')!,result.hrefs[page.spine],result.hrefs);
              if(!target)return;
              const spine=result.hrefs.indexOf(target.sectionHref);
              const exact=result.pages.findIndex(p=>p.spine===spine&&target.fragment&&p.ids.includes(target.fragment));
              select(exact>=0?exact:result.pages.findIndex(p=>p.spine===spine));
            }}/>
            {page.notes.length>0&&<footer className="paper-notes" tabIndex={-1} dangerouslySetInnerHTML={{__html:page.notes.map(note=>'<div>'+note+'</div>').join('')}} onClick={event=>{if((event.target as Element).closest('a'))event.preventDefault()}}/>}
          </div>
        </div>;
      })}
      {mode==='scroll'&&result&&<div aria-hidden="true" style={{height:Math.max(0,result.pages.length-end)*stride+Math.max(0,size.height-PAPER_HEIGHT*scale-24)}}/>}
      {!result&&<div className="paper-status"  role="status">{t(failed?'reader.paperUnavailable':'reader.paperPreparing')}</div>}
    </div>
    <div className="paper-sheet paper-measure" ref={measuring} aria-hidden="true"><header/><article className="paper-content"/><footer className="paper-notes" hidden/></div>
  </div>
    {menu&&<div ref={menuEl} className="reader-context" style={{left:menu.x,top:menu.y}} onMouseDown={e=>e.preventDefault()} role="menu">
      {!menu.existing&&<div className="context-colors">{colors.map(c=><button key={c} style={{background:c}} title={t('reader.highlightColor')} aria-label={t('reader.highlightColor')} onClick={()=>void addHighlight(menu,c).catch(error=>onError(String(error)))}/>)}</div>}
      <button role="menuitem" onClick={()=>openNote(menu)}><MessageSquare size={15}/>{menu.existing?.note?t('reader.editNote'):t('reader.addNote')}</button>
      {menu.existing&&<button role="menuitem" className="context-delete" onClick={removeHighlight}><Trash2 size={15}/> {t('reader.deleteHighlight')}</button>}
    </div>}
    {note&&<div ref={noteEl} className="reader-note-popover" style={{left:note.x,top:note.y}} onMouseDown={e=>e.stopPropagation()}><div className="note-pop-head"><strong>{note.existing?.note?t('reader.editNote'):t('reader.addNote')}</strong><button onClick={()=>setNote(null)} aria-label={t('common.close')}><X size={16}/></button></div><p>{note.quote}</p><textarea autoFocus value={note.draft} onChange={e=>setNote({...note,draft:e.target.value})} onKeyDown={e=>{if(e.key==='Escape')setNote(null);if(e.key==='Enter'&&e.metaKey)saveNote()}} placeholder={t('reader.notePlaceholder')}/><div className="note-pop-actions"><button onClick={()=>setNote(null)}>{t('common.cancel')}</button><button className="save" onClick={saveNote}>{t('common.save')}</button></div></div>}
  </>;
}

function findAnchor(pages:PaperPage[],position:string){
  if(!position.startsWith('epubcfi('))return 0;
  let candidate=0;
  try{
    for(let i=0;i<pages.length;i++){
      const match=compare.compare(pages[i].anchor,position);
      if(match===0)return i;
      if(match>0)break;
      candidate=i;
    }
  }catch{/* Invalid or obsolete saved location. */}
  return candidate;
}
