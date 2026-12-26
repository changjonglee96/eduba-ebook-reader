import {searchSheets} from './paperSearch';
import {layoutId,readLayout,saveLayout} from './paperCache';
import {markText} from './searchRanges';
import {epubBytes} from './epubBytes';
import {renderMarkdownDocument} from './markdown';
import {annotationTextRange} from './textAnnotations';
import type {TextAnchor} from '../shared/textAnchor';
import {MessageSquare,Trash2,X} from 'lucide-react';
import {createPaperMapper,mergePaperHighlight,createSheetPainter,paperSelection,type PaperOriginal} from './paperAnchors';
import type {Annotation} from '../shared/types';
import {useMemo,useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import ePub from 'epubjs';
import DOMPurify from 'dompurify';
import {t} from '../shared/i18n';
import {modeLayout,type Book} from '../shared/types';
import {readerFontFaces,readerFontFamily,readerFontStackFor} from './fonts';
import {isNoteReference,noteElement} from './footnote';
import {normalizeTocItem,type Navigation,type SearchResult,type TocItem} from './readerShared';
import {resolveTocTarget} from './toc';
import {epubNavPageList,isPagebreak,ncxPageList,pagebreakLabel,printedPageAt,type PageMarker} from './pageNumbers';
import {PAPER_HEIGHT,PAPER_WIDTH,paginatePaperSection,type PaperPage} from './epubPaperPagination';
import './epubPaper.css';

type Target={x:number;y:number;anchor:string;quote:string;textAnchor?:TextAnchor;spine?:number;existing?:Annotation};
type Props={
  annotations:Annotation[];
  draftText?:string|null;
  onAnnotate:(item:Annotation)=>Promise<void>;
  onDeleteAnnotation:(id:string)=>Promise<void>;
  pageControl?:(page:string,jump:(target:string)=>boolean)=>React.ReactNode;
  book:Book;onPosition:(position:string)=>void;onNav:(nav:Navigation)=>void;
  onToc:(items:TocItem[])=>void;onTocCurrent?:(href:string|null)=>void;
  onReady:()=>void;onError:(error:string)=>void;onPageClick?:(y:number)=>void;
};
type PaperSection={body:HTMLElement;anchor:(block:number)=>string;printedPages:PageMarker[]};
type PaperSource={text?:string;section:(spine:number)=>Promise<PaperSection>;toc:TocItem[];hrefs:string[];navPath:string};
type SheetBook={provisional?:boolean;layout:object;complete:boolean;pages:PaperPage[];printedPages:PageMarker[];toc:TocItem[];hrefs:string[];navPath:string};
// Only a detached, fully paginated EPUB can hand off its sheets. The byte
// buffer identity changes when the book is edited or evicted by epubBytes.
type WarmBook={data:ArrayBuffer;source:PaperSource;originals:PaperOriginal[];urls:Map<string,string>;key:string;result:SheetBook};
let warm:WarmBook|undefined;
let expiry:number|undefined;
function releaseWarm(){
  window.clearTimeout(expiry);
  if(warm)for(const url of warm.urls.values())URL.revokeObjectURL(url);
  warm=undefined;
}
const compare=new (ePub as any).CFI();

export function EpubPaperReader(props:Props){
  const {book,onError}=props;
  const markdown=book.format==='md';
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
  async function addHighlight(target:Target,color:string,draft?:string){
    let item:Annotation=target.existing?{...target.existing,color,note:draft??target.existing.note}:{
      id:crypto.randomUUID(),bookId:book.id,anchor:target.anchor,textAnchor:target.textAnchor,quote:target.quote,color,note:draft??'',createdAt:Date.now()
    };
    const original=target.spine===undefined?undefined:originals.current[target.spine];
    const merged=!target.existing&&original?mergePaperHighlight(original,target.spine!,item,props.annotations):null;
    if(merged)item=merged.item;
    await props.onAnnotate(item);
    if(merged)for(const id of merged.removed)await props.onDeleteAnnotation(id);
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
    if(existing&&event.type==='contextmenu'){
      setMenu({...point,existing,anchor:existing.anchor,quote:existing.quote});
    }else if(selection?.rangeCount&&!selection.isCollapsed&&selection.toString().trim()){
      const range=selection.getRangeAt(0);
      if(!frame.current?.contains(range.commonAncestorContainer))return;
      const start=range.startContainer.parentElement?.closest('[data-paper-spine]');
      const end=range.endContainer.parentElement?.closest('[data-paper-spine]');
      if(!start||start.getAttribute('data-paper-spine')!==String(spine)||end?.getAttribute('data-paper-spine')!==String(spine))return;
      const target=paperSelection(range,originals.current[spine]);
      if(!target)return;
      setMenu({...point,...target,spine});
    }else if(existing)setMenu({...point,existing,anchor:existing.anchor,quote:existing.quote});
    else return;
    event.preventDefault();
  }
  const live=useRef(props);live.current=props;
  const frame=useRef<HTMLDivElement>(null);
  const paintSheets=useMemo(()=>createSheetPainter(props.annotations),[props.annotations]);
  const searchListener=useRef<(()=>void)|null>(null);
  const priority=useRef<{spine:number;fragment:string}|null>(null);
  const [requestId,restartLayout]=useState(0);
  const registeredNav=useRef<Navigation|null>(null);
  const measuring=useRef<HTMLDivElement>(null);
  const current=useRef(0);
  const pendingPage=useRef<number|null>(null);
  const pendingLabel=useRef<string|null>(null);
  const pendingToc=useRef<{href:string;base:string}|null>(null);
  const location=useRef(book.position);
  const scrollFrame=useRef(0);
  const [index,setIndex]=useState(0);
  const [source,setSource]=useState<PaperSource|null>(null);
  const [result,setResult]=useState<SheetBook|null>(null);
  const [searchMatch,setSearchMatch]=useState<SearchResult|null>(null);
  const [failed,setFailed]=useState(false);
  const [size,setSize]=useState({width:0,height:0});
  const mode=book.settings.mode;
  const {fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align}=modeLayout(book.settings);
  const family=readerFontFamily(book.settings);
  const typography={'--paper-font':readerFontStackFor(book.settings),'--paper-size':fontSize+'px',
    '--paper-leading':lineHeight,'--paper-letter':letterSpacing+'px','--paper-paragraph':paragraphSpacing+'em',
    '--paper-margin':pageMargin+'px','--paper-vertical':verticalMargin+'px','--paper-align':align} as CSSProperties;
  const layoutKey=JSON.stringify(typography);
  const completed=useRef<WarmBook|null>(null);
  const resources=useRef<{data:ArrayBuffer;urls:Map<string,string>}|null>(null);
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
    let imageUrls=new Map<string,string>();
    async function load(){
      if(markdown){
        const text=props.draftText??new TextDecoder().decode(await window.reader.read(book.id));
        if(cancelled)return;
        const {html,toc}=renderMarkdownDocument(text);
        const doc=document.implementation.createHTMLDocument();
        doc.body.innerHTML=html;
        const body=doc.body.cloneNode(true) as HTMLElement;
        const base='/6/2';
        originals.current[0]={doc,base,markdown:true};
        const section={body,anchor:()=>`epubcfi(${base}!/4)`,printedPages:[]};
        const href='document.md';
        setSource({text,section:async()=>section,toc,hrefs:[href],navPath:href});
        live.current.onToc(toc);
        return;
      }
      const data=await epubBytes(book);
      if(cancelled)return;
      if(warm?.data===data){
        window.clearTimeout(expiry);
        const cached=warm;
        warm=undefined;
        completed.current=cached;
        imageUrls=cached.urls;
        resources.current={data,urls:imageUrls};
        originals.current=cached.originals;
        live.current.onToc(cached.source.toc);
        setSource(cached.source);
        return;
      }
      releaseWarm();
      resources.current={data,urls:imageUrls};
      epub=ePub(data,{replacements:'none'});
      const publication=epub;
      await Promise.all([publication.ready,publication.opened]);
      if(cancelled)return;
      const sections=(publication.spine as unknown as {spineItems:any[]}).spineItems;
      const hrefs=sections.map(section=>String(section.href));
      const toc=(publication.navigation?.toc||[]).map(normalizeTocItem);
      const navPath=String((publication as any).packaging?.navPath||(publication as any).packaging?.ncxPath||'');
      // Index the publisher's page list without loading the referenced chapters.
      const pageLinks=new Map<string,{fragment:string;label:string}[]>();
      for(const [path,readList] of [
        [publication.packaging?.ncxPath,ncxPageList],
        [publication.packaging?.navPath,epubNavPageList],
      ] as const){
        if(!path)continue;
        try{
          const document=await publication.load(path) as Document;
          for(const {href,label} of readList(document)){
            const target=resolveTocTarget(href,path,hrefs);
            if(!target)continue;
            const links=pageLinks.get(target.sectionHref)??[];
            links.push({fragment:target.fragment,label});
            pageLinks.set(target.sectionHref,links);
          }
        }catch{/* An unreadable page list does not prevent opening the book. */}
        if(cancelled)return;
      }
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
        const original=section.document as Document;
        const printedPages=new Map<string,PageMarker>();
        function addPrintedPage(cfi:string,label:string){
          if(!cfi||!label)return;
          try{
            if(new (ePub as any).CFI(cfi).spinePos!==spine)return;
            printedPages.set(cfi,{cfi,label,href:hrefs[spine],spineIndex:spine});
          }catch{/* Ignore malformed publisher locations. */}
        }
        for(const element of original.getElementsByTagName('*')){
          if(isPagebreak(element))addPrintedPage(section.cfiFromElement(element),pagebreakLabel(element));
        }
        for(const {fragment,label} of pageLinks.get(hrefs[spine])??[]){
          if(fragment.startsWith('epubcfi(')){addPrintedPage(fragment,label);continue}
          const element=fragment?original.getElementById(fragment):original.body.firstElementChild??original.body;
          if(element)addPrintedPage(section.cfiFromElement(element),label);
        }
        const doc=original.cloneNode(true) as Document;
        // Only page starts need a fallback CFI. Computing every sibling index
        // before the first paint is quadratic for long, flat chapters.
        const blocks=original.body.childNodes,base=section.cfiBase;
        const anchor=(block:number)=>{
          const node=blocks[block];
          return node?new (ePub as any).CFI(node.nodeType===Node.ELEMENT_NODE?node:node.parentElement,base).toString():`epubcfi(${base}!/4)`;
        };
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
        return {body,anchor,printedPages:[...printedPages.values()].sort((a,b)=>compare.compare(a.cfi,b.cfi))};
      }
      setSource({section:sectionAt,toc,hrefs,navPath});
      live.current.onToc(toc);
    }
    void load().catch(reportFailure);
    return()=>{
      cancelled=true;
      epub?.destroy();
      if(completed.current&&completed.current.urls===imageUrls){
        releaseWarm();
        warm=completed.current;
        expiry=window.setTimeout(releaseWarm,120000);
      }else for(const url of imageUrls.values())URL.revokeObjectURL(url);
      completed.current=null;
      resources.current=null;
      originals.current=[];
    };
    function reportFailure(error:unknown){
      if(!cancelled){console.warn('Print layout',error);setFailed(true);live.current.onError(t('reader.paperUnavailable'))}
    }
  },[book.id,book.contentHash,book.contentUpdatedAt,props.draftText]);

  const previousSource=useRef<object|null>(null);
  useEffect(()=>{
    if(!source)return;
    const cached=completed.current;
    if(cached&&cached.source===source&&cached.key===layoutKey){
      const restored=findAnchor(cached.result.pages,location.current);
      current.current=restored;
      setIndex(restored);
      setResult(cached.result);
      live.current.onTocCurrent?.(cached.result.pages[restored]?.tocHref??null);
      live.current.onReady();
      return;
    }
    const requested=priority.current;
    priority.current=null;
    const delay=!requested&&previousSource.current===source?120:0;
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
      const fontsReady=settle(document.fonts.load(`${fontSize}px "${family}"`,'Sample 한글'),300);
      const measure=measuring.current;
      if(cancelled||!measure)return;
      const content=measure.querySelector<HTMLElement>('.paper-content')!;
      const footer=measure.querySelector<HTMLElement>('.paper-notes')!;
      content.replaceChildren();footer.replaceChildren();footer.hidden=true;
      const input=source!.text??resources.current?.data;
      const key=input?await layoutId(input,layoutKey+readerFontFaces(book.settings)):'';
      const plan=await readLayout(key);
      if(cancelled)return;
      const pages:PaperPage[]=[];
      const printedPages:PageMarker[]=[];
      const savedOffset=markdown?readTextOffset(location.current):0;
      function publish(complete=false){
        if(!pages.length||cancelled)return;
        if(!shown){
          const restored=markdown?pageAtTextOffset(pages,savedOffset):findAnchor(pages,location.current);
          if(previewVisible&&pendingPage.current!==null){
            pendingPage.current=restored+(pendingPage.current-current.current);
          }
          current.current=restored;setIndex(restored);
          live.current.onTocCurrent?.(pages[restored]?.tocHref??null);
          shown=true;
          live.current.onReady();
        }
        lastCommit=performance.now();
        const snapshot={layout:generation,complete,pages:pages.slice(),printedPages:printedPages.slice(),toc,hrefs,navPath};
        if(complete&&resources.current&&source){
          completed.current={...resources.current,originals:originals.current,source,key:layoutKey,result:snapshot};
        }
        setResult(snapshot);
      }
      let savedSpine=0;
      try{if(location.current.startsWith('epubcfi('))savedSpine=new (ePub as any).CFI(location.current).spinePos||0}catch{}
      if(requested)savedSpine=requested.spine;
      const headingsBySection=new Map<string,{label:string;fragment:string;href:string}[]>();
      function indexHeadings(items:TocItem[]){
        for(const item of items){
          const target=resolveTocTarget(item.href,navPath,hrefs);
          if(target){
            const headings=headingsBySection.get(target.sectionHref)??[];
            headings.push({label:item.label,fragment:target.fragment,href:item.href});
            headingsBySection.set(target.sectionHref,headings);
          }
          indexHeadings(item.subitems);
        }
      }
      indexHeadings(toc);
      const provisional=!!hrefs[savedSpine]&&(savedSpine>0||!!requested);
      const provisionalLayout={};
      let previewVisible=false,previewStart=0;
      function showPreview(){
        if(!previewVisible){
          const restored=requested?Math.max(0,pages.findIndex(page=>!requested.fragment||page.ids.includes(requested.fragment))):findAnchor(pages,location.current);
          if(requested){
            location.current=pages[restored].anchor;
            live.current.onPosition(location.current);
          }
          current.current=restored;setIndex(restored);
          live.current.onTocCurrent?.(pages[restored]?.tocHref??null);
          live.current.onReady();
          previewStart=pages.length;
          previewVisible=true;
        }
        setResult({provisional:true,layout:provisionalLayout,complete:false,pages:pages.slice(),printedPages:printedPages.slice(),toc,hrefs,navPath});
      }
      let chapter='',tocHref:string|undefined;
      const sections=hrefs.map((href,spine)=>({href,spine,preview:false}));
      if(provisional)sections.unshift({href:hrefs[savedSpine],spine:savedSpine,preview:true});
      for(const {spine,href,preview} of sections){
        if(!preview&&previewVisible&&spine===0){
          pages.length=0;
          printedPages.length=0;
          chapter='';tocHref=undefined;
        }
        if(cancelled)return;
        const {body:raw,anchor,printedPages:sectionMarkers}=await source!.section(spine);
        if(cancelled)return;
        printedPages.push(...sectionMarkers);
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
            for(const noteLink of copy.querySelectorAll('a'))makeNoteText(noteLink);
            notes.set(key,label.outerHTML+'<div>'+copy.innerHTML+'</div>');
            makeNoteText(link).dataset.paperNote=key;
            note.setAttribute('hidden','');
          }catch{/* Malformed publisher links do not stop pagination. */}
        }
        if(markdown)body.querySelectorAll('.footnotes').forEach(section=>section.setAttribute('hidden',''));
        if(!Array.from(body.childNodes).some(node=>node instanceof Element?!node.hasAttribute('hidden'):!!node.textContent?.trim()))continue;
        const headings=headingsBySection.get(href)??[];
        const chapterEntry=headings.find(entry=>!entry.fragment);
        const headingById=new Map(headings.filter(entry=>entry.fragment).map(entry=>[entry.fragment,entry]));
        if(chapterEntry)tocHref=chapterEntry.href;
        if(chapterEntry)chapter=chapterEntry.label;
        else chapter=body.querySelector('h1,h2')?.textContent?.trim()||chapter;
        const images=Array.from(body.querySelectorAll<HTMLImageElement>('img[src]'));
        if(images.length)await settle(Promise.allSettled(images.map(image=>image.decode())),1000);
        if(cancelled)return;
        await fontsReady;
        if(cancelled)return;
        const mapPage=createPaperMapper(originals.current[spine]);
        const breaks=plan[spine]??={};
        const sectionPages=paginatePaperSection({body,content,notes:footer,lookup:notes,spine,breaks,
          anchor,chapter});
        for(const page of sectionPages){
          if(cancelled)return;
          if(!page){await pause();continue}
          mapPage(page);
          page.printedLabel=printedPageAt(page.anchor,printedPages,(a,b)=>compare.compare(a,b))?.label;
          for(const id of page.ids){
            const heading=headingById.get(id);
            if(heading){chapter=heading.label;tocHref=heading.href}
          }
          page.tocHref=tocHref;
          page.chapter=chapter;
          pages.push(page);
          const reachedSavedPosition=markdown
            ?(page.textOffset??0)>=savedOffset
            :spine>=savedSpine&&(!location.current.startsWith('epubcfi(')||spine>savedSpine||compare.compare(page.anchor,location.current)>=0);
          if(preview){
            // Keep forward navigation usable while earlier chapters paginate.
            const reachedTarget=requested?!requested.fragment||page.ids.includes(requested.fragment):reachedSavedPosition;
            if(!previewVisible&&reachedTarget){
              showPreview();
              await new Promise<void>(resolve=>setTimeout(resolve,0));
            }
            if(previewVisible&&pages.length>=previewStart+8)break;
            await pause();
            continue;
          }
          if(!shown&&reachedSavedPosition){
            publish();
            await new Promise<void>(resolve=>setTimeout(resolve,0));
            sliceStarted=performance.now();
          }else if(shown&&performance.now()-lastCommit>=180)publish();
          await pause();
        }
        if(preview){
          if(pages.length&&pages.length!==previewStart)showPreview();
        }
        await pause();
      }
      if(cancelled)return;
      if(!pages.length)throw Error(t('reader.paperUnavailable'));
      publish(true);
      void saveLayout(key,plan);
    }
    const timer=window.setTimeout(()=>void layout().catch(error=>{
      if(!cancelled){console.warn('Print pagination',error);setFailed(true);live.current.onError(t('reader.paperUnavailable'))}
    }),delay);
    return()=>{cancelled=true;window.clearTimeout(timer)};
  },[source,requestId,layoutKey,fontSize,lineHeight,letterSpacing,paragraphSpacing,pageMargin,verticalMargin,align,family]);

  // Whole CSS pixels keep the virtual spacer in step with rendered sheets.
  const sheetHeight=Math.round(PAPER_HEIGHT*scale);
  const stride=sheetHeight+14;
  const scrollIndex=(scroller:HTMLElement)=>Math.floor(Math.max(0,scroller.scrollTop-12+1)/stride);
  function select(next:number,scroll=true,tocHref?:string){
    if(!result)return;
    const item=Math.max(0,Math.min(next,result.pages.length-1));
    if(scroll&&mode==='scroll'){
      const scroller=frame.current;
      if(scroller)scroller.scrollTop=12+item*stride;
    }
    if(current.current!==item||tocHref)live.current.onTocCurrent?.(tocHref??result.pages[item].tocHref??null);
    if(current.current===item)return;
    setMenu(null);
    current.current=item;setIndex(item);
    const page=result.pages[item];
    location.current=markdown?JSON.stringify({textOffset:page.textOffset??0}):page.anchor;
    live.current.onPosition(location.current);
  }

  function turn(direction:number){
    if(!result)return;
    const origin=pendingPage.current??current.current;
    const start=spread?origin-origin%2:origin;
    pendingLabel.current=null;
    pendingToc.current=null;
    pendingPage.current=null;
    const next=start+direction*(spread?2:1);
    if(next>=0&&next<result.pages.length)select(next);
    else if(!result.complete&&(next>=result.pages.length||result.provisional))pendingPage.current=next;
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
    const goToc=(href:string,base=result.navPath,interactive=false)=>{
      if(interactive){
        pendingPage.current=null;
        pendingLabel.current=null;
        pendingToc.current=null;
      }
      const target=resolveTocTarget(href,base,result.hrefs);
      if(!target)return;
      const spine=result.hrefs.indexOf(target.sectionHref);
      const exact=result.pages.findIndex(page=>page.spine===spine&&target.fragment&&page.ids.includes(target.fragment));
      if(exact>=0){pendingToc.current=null;select(exact,true,href);return}
      if(interactive&&!markdown&&!result.complete&&spine>=0&&
        (!result.pages.some(page=>page.spine===spine)||(result.provisional&&target.fragment))){
        priority.current={spine,fragment:target.fragment||''};
        restartLayout(value=>value+1);
        return;
      }
      if(target.fragment&&!result.complete){pendingToc.current={href,base};return}
      const first=result.pages.findIndex(page=>page.spine===spine);
      if(first>=0){pendingToc.current=null;select(first,true,href)}
      else if(!result.complete)pendingToc.current={href,base};
    };

    if(pendingPage.current!==null&&(result.complete||(pendingPage.current>=0&&pendingPage.current<result.pages.length))){
      const requested=pendingPage.current;
      pendingPage.current=null;
      select(requested);
    }
    if(pendingLabel.current!==null){
      const next=pageForLabel(result,pendingLabel.current);
      if(next>=0||result.complete)pendingLabel.current=null;
      if(next>=0)select(next);
    }
    if(pendingToc.current){
      const requested=pendingToc.current;
      pendingToc.current=null;
      goToc(requested.href,requested.base);
    }
    const navigation:Navigation={
      next:()=>turn(1),
      prev:()=>turn(-1),
      scroll:direction=>turn(direction),
      go:value=>{if(/^\d+$/.test(value))select(Number(value)-1);else if(value.startsWith('epubcfi('))select(findAnchor(result.pages,value));else goToc(value)},
      goAnnotation:markdown?item=>{
        const original=originals.current[0];
        const range=original&&annotationTextRange(original.doc.body,item);
        if(range)select(pageAtTextOffset(result.pages,range.from));
      }:undefined,
      goToc:href=>goToc(href,result.navPath,true),clearSearch:()=>setSearchMatch(null),
      goSearch:match=>{
        pendingPage.current=null;pendingLabel.current=null;pendingToc.current=null;
        const index=Number(match.location);
        const page=result.pages[index]?.anchor===match.anchor?index:
          result.pages.findIndex(page=>page.anchor===match.anchor);
        if(page<0)return;
        setSearchMatch(match);
        select(page);
      },
      search:(query,isCurrent=()=>true)=>searchSheets(result.pages,query,isCurrent),
      onSearchUpdate:listener=>{
        searchListener.current=listener;
        return ()=>{if(searchListener.current===listener)searchListener.current=null};
      }
    };
    // Progressive pagination updates the available sheets without restarting an in-flight search.
    if(registeredNav.current)Object.assign(registeredNav.current,navigation);
    else{
      registeredNav.current=navigation;
      live.current.onNav(navigation);
    }
  },[result,mode,stride]);


  useEffect(()=>{
    if(!result)return;
    if(result.complete||result.provisional)searchListener.current?.();
  },[result]);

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
      select(scrollIndex(scroller),false);
    });
  }
  const scrollWindow=Math.max(2,Math.ceil(size.height/stride)+2);
  const begin=mode==='scroll'?Math.max(0,index-2):first;
  const end=mode==='scroll'?index+scrollWindow:first+(spread?2:1);
  const visible=useMemo(()=>{
    if(!result)return [];
    const pages=result.pages.slice(begin,end);
    return paintSheets(pages,originals.current).map(page=>{
      const part=searchMatch?.parts?.find(item=>item.anchor===page.anchor);
      const from=part?.from??searchMatch?.textOffset;
      const text=part?.text??searchMatch?.query;
      if((!part&&searchMatch?.anchor!==page.anchor)||from===undefined||!text)return page;
      const body=document.createElement('div');
      body.innerHTML=page.html;
      const to=from+text.length;
      if(body.textContent?.slice(from,to)!==text)return page;
      const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
      const nodes:Text[]=[];
      while(walker.nextNode())nodes.push(walker.currentNode as Text);
      markText(nodes,from,to);
      return {...page,html:body.innerHTML};
    });
  },[result,paintSheets,begin,end,searchMatch]);
  useLayoutEffect(()=>{
    if(!searchMatch)return;
    frame.current?.querySelector('.paper-content .folio-search-hit')?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[searchMatch]);
  return <>
    {result&&!result.provisional&&props.pageControl?.(result.pages[index]?.printedLabel??String(index+1),target=>{
      pendingToc.current=null;pendingPage.current=null;
      const label=target.trim().toLowerCase();
      if(!label)return false;
      const next=pageForLabel(result,label);
      if(next>=0){pendingLabel.current=null;select(next);return true}
      if(result.complete)return false;
      pendingLabel.current=label;
      return true;
    })}
    <div className={'book-stage format-pdf epub-paper-stage'+(markdown?' markdown-paper-stage':'')} style={typography}>
    <style>{readerFontFaces(book.settings)}</style>
    <div className={'epub-paper-scroll '+(spread?'paper-spread':'')+(mode==='scroll'?' paper-continuous':' paper-paged')} ref={frame} onScroll={followScroll} aria-busy={!result&&!failed}>
      {mode==='scroll'&&begin>0&&<div aria-hidden="true" className="paper-spacer" style={{height:begin*stride}}/>}
      {visible.map((page,offset)=>{
        const number=begin+offset+1;
        return <div key={number} data-sheet={number-1} className="paper-sheet-space" style={{width:PAPER_WIDTH*scale,height:sheetHeight}}>
          <div className="paper-sheet" style={{transform:`scale(${scale})`}}>
            <header className={number%2?'paper-odd':'paper-even'}><span>{page.printedLabel??(result?.provisional?'…':number)}</span><b>{number%2?(page.chapter||book.title):book.title}</b></header>
            <article className={page.overflow?'paper-content paper-content-overflow':'paper-content'} data-paper-spine={page.spine}
              onMouseUp={event=>{if(event.button===0)context(event,page.spine)}}
              onContextMenu={event=>context(event,page.spine)} dangerouslySetInnerHTML={{__html:page.html}} onClick={event=>{
              live.current.onPageClick?.(event.clientY);
              const link=(event.target as Element).closest<HTMLAnchorElement>('a[href]');
              if(!link||!result)return;
              event.preventDefault();
              const target=resolveTocTarget(link.getAttribute('href')!,result.hrefs[page.spine],result.hrefs);
              if(!target)return;
              const spine=result.hrefs.indexOf(target.sectionHref);
              const exact=result.pages.findIndex(p=>p.spine===spine&&target.fragment&&p.ids.includes(target.fragment));
              if(exact<0&&target.fragment&&!result.complete){
                pendingToc.current={href:link.getAttribute('href')!,base:result.hrefs[page.spine]};
                return;
              }
              const destination=exact>=0?exact:result.pages.findIndex(p=>p.spine===spine);
              if(destination>=0)select(destination);
            }}/>
            {page.notes.length>0&&<footer className="paper-notes" dangerouslySetInnerHTML={{__html:page.notes.map(note=>'<div>'+note+'</div>').join('')}}/>}
          </div>
        </div>;
      })}
      {mode==='scroll'&&result&&<div aria-hidden="true" className="paper-spacer" style={{height:Math.max(0,result.pages.length-end)*stride+Math.max(0,size.height-sheetHeight-24)}}/>}
      {!result&&<div className="paper-status"  role="status">{t(failed?'reader.paperUnavailable':'reader.paperPreparing')}</div>}
    </div>
    <div className="paper-sheet paper-measure" ref={measuring} aria-hidden="true"><header/><article className="paper-content"/><footer className="paper-notes" hidden/></div>
  </div>
    {menu&&<div ref={menuEl} className="reader-context" style={{left:menu.x,top:menu.y}} onMouseDown={e=>e.preventDefault()} role="menu">
      <div className="context-colors">{colors.map(c=><button key={c} style={{background:c}} title={t('reader.highlightColor')} aria-label={t('reader.highlightColor')} onClick={()=>void addHighlight(menu,c).catch(error=>onError(String(error)))}/>)}</div>
      <button role="menuitem" onClick={()=>openNote(menu)}><MessageSquare size={15}/>{menu.existing?.note?t('reader.editNote'):t('reader.addNote')}</button>
      {menu.existing&&<button role="menuitem" className="context-delete" onClick={removeHighlight}><Trash2 size={15}/> {t('reader.deleteHighlight')}</button>}
    </div>}
    {note&&<div ref={noteEl} className="reader-note-popover" style={{left:note.x,top:note.y}} onMouseDown={e=>e.stopPropagation()}><div className="note-pop-head"><strong>{note.existing?.note?t('reader.editNote'):t('reader.addNote')}</strong><button onClick={()=>setNote(null)} aria-label={t('common.close')}><X size={16}/></button></div><p>{note.quote}</p><textarea autoFocus value={note.draft} onChange={e=>setNote({...note,draft:e.target.value})} onKeyDown={e=>{if(e.key==='Escape')setNote(null);if(e.key==='Enter'&&e.metaKey)saveNote()}} placeholder={t('reader.notePlaceholder')}/><div className="note-pop-actions"><button onClick={()=>setNote(null)}>{t('common.cancel')}</button><button className="save" onClick={saveNote}>{t('common.save')}</button></div></div>}
  </>;
}

function makeNoteText(link:Element){
  const text=link.ownerDocument.createElement('span');
  for(const name of ['id','lang','dir']){
    const value=link.getAttribute(name);
    if(value!==null)text.setAttribute(name,value);
  }
  text.append(...link.childNodes);
  link.replaceWith(text);
  return text;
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

function pageForLabel(book:SheetBook,label:string){
  const {pages,printedPages,complete}=book;
  if(!printedPages.length){
    const number=Number(label);
    return /^\d+$/.test(label)&&Number.isSafeInteger(number)&&number>=1&&number<=pages.length?number-1:-1;
  }
  for(const marker of printedPages){
    if(marker.label.toLowerCase()!==label)continue;
    const first=pages.findIndex(page=>page.spine===marker.spineIndex);
    if(first<0)continue;
    const last=pages[pages.length-1];
    if(!complete&&last.spine===marker.spineIndex&&compare.compare(last.anchor,marker.cfi)<0)continue;
    // A heading marker can precede the first text anchor in its own chapter.
    return Math.max(first,findAnchor(pages,marker.cfi));
  }
  if(pages.some(page=>page.printedLabel?.toLowerCase()===label)){
    return pages.findIndex(page=>page.printedLabel?.toLowerCase()===label);
  }
  const number=Number(label);
  if(/^\d+$/.test(label)&&Number.isSafeInteger(number)&&number>=1&&!pages[number-1]?.printedLabel){
    return number<=pages.length?number-1:-1;
  }
  return -1;
}

function readTextOffset(position:string){
  try{
    const {textOffset}=JSON.parse(position);
    return Number.isFinite(textOffset)?Math.max(0,textOffset):0;
  }catch{return 0}
}

function pageAtTextOffset(pages:PaperPage[],offset:number){
  for(let i=pages.length-1;i>0;i--){
    const start=pages[i].textOffset;
    if(start!==undefined&&start<=offset)return i;
  }
  return 0;
}
