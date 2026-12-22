import {epubBytes} from './epubBytes';
import {edubaTypography} from './edubaTypography';
import {literalQuery,locate,markText,textRuns} from './searchRanges';
import {connectSupplementarySections,continuousBoundaryLoader} from './epubAdapter';
import {captureTextAnchor,annotationTextRange} from './textAnnotations';
import {textAnchorAt,type TextAnchor} from '../shared/textAnchor';
import {diagnostic} from '../shared/diagnostics';
import {syncEpubAnnotations,paintTextAnnotations,sectionAnnotations} from './annotations';
import {observeReadingInteractions} from './readerPageClick';
// The book Reader: EPUB (epub.js), PDF (PdfReader) and Markdown/TXT rendering, annotations, footnotes and footer.
import {TextPagination} from './textPagination';
import {plainTextToHtml} from './plainText';
import {isNoteReference,noteElement} from './footnote';
import {t,message} from '../shared/i18n';
import type {Locale} from '../shared/i18n';
import {useLocale} from './useLocale';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import ePub from 'epubjs';
import {renderMarkdownDocument} from './markdown';
import DOMPurify from 'dompurify';
import {PdfReader} from './PdfReader';
import {EpubPaperReader} from './EpubPaperReader';
import {Trash2,X,MessageSquare} from 'lucide-react';
import type {Book,Annotation,Settings} from '../shared/types';
import {modeLayout} from '../shared/types';
import {applyEpubStyles,styleEpubDocument} from './epub';
import {readerFontFaces,readerFontStackFor} from './fonts';
import {resolveTocTarget} from './toc';
import {epubNavPageList,ncxPageList,printedPageAt,reliablePrintedTotal} from './pageNumbers';
import type {PageMarker} from './pageNumbers';
import {type SearchResult,type Navigation,type TocItem,normalizeTocItem,pageGap,pageDirection} from './readerShared';
import {type VirtualPagination,type ChapterMarker,type PageDisplay,paginationSignature,markersFromPageLinks,measureEpubPages,visibleEpubPageCfis} from './epubPagination';

const decoder=new TextDecoder('utf-8');
const EpubCFI=(ePub as any).CFI;
const colors=['#f1ce72','#a9cfb2','#b4c9ea','#dfa9bd'];
export function ReaderFooterMetadata({title,chapter,showRemaining,locale}:{title:string;chapter:{label:string;remaining:number|null}|null;showRemaining:boolean;locale:Locale}){
  const remaining=showRemaining&&chapter?.remaining!=null;
  const kind=remaining?'remaining':'label';
  const text=!chapter?'':remaining?t(locale==='en'&&chapter.remaining===1?'reader.chapterRemainingOne':'reader.chapterRemaining',{count:chapter.remaining!}):chapter.label;
  const [view,setView]=useState({kind,text}),[fading,setFading]=useState(false);
  useEffect(()=>{
    if(kind===view.kind){setFading(false);setView(current=>current.text===text?current:{kind,text});return}
    setFading(true);const timer=window.setTimeout(()=>{setView({kind,text});setFading(false)},180);return()=>window.clearTimeout(timer);
  },[kind,text]);
  return <div className="reader-footer-metadata"><span className="footer-book-title" title={title}>{title}</span>{chapter&&<span className={'footer-chapter-title'+(fading?' footer-fading':'')} title={chapter.label}>{view.text}</span>}</div>;
}
type SelectionTarget={textAnchor?:TextAnchor;anchor:string;quote:string;existing?:Annotation;selectionWindow?:Window};
type ContextState=SelectionTarget&{x:number;y:number};
type NoteState=SelectionTarget&{x:number;y:number;draft:string};
type FootnoteState={id:number;html:string;x:number;y:number;anchorX:number;anchorY:number;phase:'enter'|'open'|'exit'};
type ReaderProps={onPageClick?:(y:number)=>void;book:Book;toc:TocItem[];settingsOpen:boolean;editing:boolean;draftText:string|null;annotations:Annotation[];onPosition:(s:string)=>void;onNav:(n:Navigation)=>void;onToc:(items:TocItem[])=>void;onAnnotate:(a:Annotation)=>Promise<void>;onDeleteAnnotation:(id:string)=>Promise<void>;onFootnoteControl:(dismiss:(()=>boolean)|null)=>void;onReady:()=>void;onError:(s:string)=>void;tocOpen?:boolean;onTocCurrent?:(href:string|null)=>void;keyIntercept?:React.RefObject<(event:KeyboardEvent)=>boolean>};

export function Reader(props:ReaderProps){
  if((props.book.format==='epub'||props.book.format==='md')&&props.book.settings.epubPageStyle==='pdf')return <EpubPaperReader {...props}/>;
  return <StandardReader {...props}/>;
}

function StandardReader({onPageClick,book,toc,settingsOpen,editing,draftText,annotations,onPosition,onNav,onToc,onAnnotate,onDeleteAnnotation,onFootnoteControl,onReady,onError,tocOpen=false,onTocCurrent,keyIntercept}:ReaderProps){
  const locale=useLocale();
  const pageClickRef=useRef(onPageClick);
  // A chapter can mount in a parked tab. Resolve the active handler at keydown.
  const keyHandler=useRef(keyIntercept);
  keyHandler.current=keyIntercept;
  const stage=useRef<HTMLDivElement>(null);
  const host=useRef<HTMLDivElement>(null);
  const html=useRef<HTMLDivElement>(null);
  const textPagination=useRef<TextPagination|null>(null);
  const rendition=useRef<any>(null);
  const renditionReady=useRef(false);
  const [engineLoading,setEngineLoading]=useState(true);
  const resizeTimer=useRef<number|undefined>(undefined);
  const settingsRef=useRef(book.settings);
  const tocRef=useRef(toc);tocRef.current=toc;
  const annotationsRef=useRef(annotations);
  const onPositionRef=useRef(onPosition);
  const onReadyRef=useRef(onReady);
  const positionRef=useRef(book.position);
  const annotationIds=useRef(new Map<string,{anchor:string;color:string;note:string}>());
  const scrollSource=useRef<HTMLElement|null>(null);
  const scrollTimer=useRef<number|undefined>(undefined);
  const menuEl=useRef<HTMLDivElement>(null);
  const noteEl=useRef<HTMLDivElement>(null);
  const footnoteEl=useRef<HTMLDivElement>(null);
  const footnoteRef=useRef<FootnoteState|null>(null);
  const footnoteTimer=useRef<number|undefined>(undefined);
  const footnoteId=useRef(0);
  const searchAnchor=useRef<string|null>(null);
  const [content,setContent]=useState('');
  const [footnote,setFootnote]=useState<FootnoteState|null>(null);
  const [pageDisplay,setPageDisplay]=useState<PageDisplay|null>(null);
  const [textPages,setTextPages]=useState<{labels:(string|null)[];total:string}|null>(null);
  const [scrollProgress,setScrollProgress]=useState<number|null>(null);
  const [scrollChapter,setScrollChapter]=useState<string|null>(null);
  const [pdfPages,setPdfPages]=useState<{page:number;total:number}|null>(null);
  const [chapterFooter,setChapterFooter]=useState<{label:string;remaining:number|null}|null>(null);
  const topTocMarkers=useRef<ChapterMarker[]>([]);
  const pageMarkers=useRef<PageMarker[]|null>(null);
  const pageInfoReady=useRef(false);
  const virtualPagination=useRef<VirtualPagination|null>(null);
  const currentEpubLocation=useRef<any>(null);
  const resizeEpub=useRef<(()=>void)|null>(null);
  const pageMeasureTimer=useRef<number|undefined>(undefined);
  const pageMeasureGeneration=useRef(0);
  const [menu,setMenu]=useState<ContextState|null>(null);
  const [note,setNote]=useState<NoteState|null>(null);
  const [stageWidth,setStageWidth]=useState(0);
  const [marginInfo,setMarginInfo]=useState<{left:number;top:number;width:number}|null>(null);
  const [scrollbar,setScrollbar]=useState<{x:number;trackY:number;trackHeight:number;y:number;height:number;visible:boolean}|null>(null);
  const scrollbarDragging=useRef(false);
  const scrollbarPointer=useRef<{id:number;startY:number;startScroll:number}|null>(null);
  const [noteMarkers,setNoteMarkers]=useState<{id:string;x:number;y:number}[]>([]);
  const settings=book.settings;
  const readerFontStack=readerFontStackFor(settings);
  const layout=settings.layoutByMode[settings.mode];
  settingsRef.current=settings;
  annotationsRef.current=annotations;
  onPositionRef.current=onPosition;
  onReadyRef.current=onReady;

  // Current TOC entry: the last entry (at any level) at or before the reading position.
  // Scroll mode also shows the current chapter while the TOC panel is closed.
  const tocMarkers=useRef<ChapterMarker[]>([]),tocOpenRef=useRef(tocOpen),textTocCache=useRef<{content:string;toc:TocItem[];entries:{href:string;offset:number;element:HTMLElement}[]}|null>(null);
  tocOpenRef.current=tocOpen;
  function updateCurrentToc(){
    if(!tocOpenRef.current&&settingsRef.current.mode!=='scroll')return;
    if(book.format==='epub'){
      // Ask the engine: in Scroll mode a TOC jump does not emit 'relocated' until the reader scrolls.
      const r=rendition.current;let live:any=null;try{live=r?.manager?.stage?r.currentLocation():null}catch{}
      const location=live?.start?.cfi?live:currentEpubLocation.current;if(!location?.start?.cfi)return;
      const cfi=new EpubCFI(),markers=tocMarkers.current;let href:string|null=null;
      if(settingsRef.current.mode==='scroll'){
        // A heading in the top 30% of the screen is current, like a printed running head.
        const area=stage.current?.getBoundingClientRect(),views=new Map<number,any>((r?.getContents()||[]).map((c:any)=>[c.sectionIndex,c]));
        const first=Math.min(...views.keys()),threshold=area?area.top+area.height*.3:0;
        for(const marker of markers){
          if(marker.spineIndex<first){href=marker.href;continue}
          const contents=views.get(marker.spineIndex);
          if(contents&&area){try{const doc=contents.document as Document,element=marker.fragment?doc.getElementById(marker.fragment):doc.body?.firstElementChild;if(!element)throw Error('no element');const rect=element.getBoundingClientRect(),frame=contents.window.frameElement.getBoundingClientRect();if(frame.top+rect.top<=threshold){href=marker.href;continue}}catch{if(cfi.compare(marker.cfi,location.start.cfi)<=0){href=marker.href;continue}}}
          break;
        }
      }else{
        // Paged modes: a heading anywhere on the visible page or spread is current.
        const end=location.end?.cfi||location.start.cfi;
        for(const marker of markers){try{if(cfi.compare(marker.cfi,end)<=0)href=marker.href;else break}catch{}}
      }
      if(settingsRef.current.mode==='scroll')setScrollChapter(markers.find(marker=>marker.href===href)?.label||null);
      if(tocOpenRef.current)onTocCurrent?.(href);
      return;
    }
    if(book.format!=='md'||!textPagination.current)return;
    if(settingsRef.current.mode==='scroll'&&html.current?.classList.contains('text-paginated'))return;
    let offset=0;try{offset=Number(JSON.parse(positionRef.current||'{}').textOffset)||0}catch{}
    let cache=textTocCache.current;
    if(!cache||cache.content!==content||cache.toc!==tocRef.current){
      const flat:TocItem[]=[];const walk=(items:TocItem[])=>{for(const item of items){flat.push(item);walk(item.subitems)}};walk(tocRef.current);
      const entries=flat.map(item=>{
        const element=html.current?.querySelector<HTMLElement>('#'+CSS.escape(decodeURIComponent(item.href.slice(1))))||null;
        return {href:item.href,offset:textPagination.current!.offsetOf(element),element};
      }).filter((entry):entry is {href:string;offset:number;element:HTMLElement}=>entry.offset!==null&&entry.element!==null).sort((a,b)=>a.offset-b.offset);
      cache=textTocCache.current={content,toc:tocRef.current,entries};
    }
    let href:string|null=null;
    const area=html.current?.getBoundingClientRect();
    for(const entry of cache.entries){
      const current=settingsRef.current.mode==='scroll'&&area
        ? entry.element.getBoundingClientRect().top<=area.top+area.height*.3
        : entry.offset<=offset;
      if(current)href=entry.href;else break;
    }
    if(settingsRef.current.mode==='scroll'){
      const find=(items:TocItem[]):string|null=>{
        for(const item of items){if(item.href===href)return item.label;const label=find(item.subitems);if(label)return label}
        return null;
      };
      setScrollChapter(find(tocRef.current));
    }
    if(tocOpenRef.current)onTocCurrent?.(href);
  }
  pageClickRef.current=onPageClick;
  useEffect(()=>observeReadingInteractions(document,{
    contains:node=>!!((stage.current?.contains(node)&&!(node instanceof Element&&node.matches('.pdf-reader')))||menuEl.current?.contains(node)||noteEl.current?.contains(node)||footnoteEl.current?.contains(node)),
    onInteraction:y=>pageClickRef.current?.(y),
  }),[]);
  useEffect(()=>{if(tocOpen||settings.mode==='scroll')updateCurrentToc()},[tocOpen,toc,content,settings.mode]);
  function updatePageDisplay(location:any){
    currentEpubLocation.current=location;updateCurrentToc();
    const locations=rendition.current?.book?.locations;
    if(settingsRef.current.mode==='scroll'&&location?.start?.cfi&&locations?.length()){
      const fraction=locations.percentageFromCfi(location.start.cfi);
      if(Number.isFinite(fraction))setScrollProgress(fraction);
    }
    if(book.format!=='epub'||!location?.start?.cfi){setPageDisplay(null);return}
    const mode=settingsRef.current.mode;
    const chapters=tocMarkers.current.length?tocMarkers.current:topTocMarkers.current;
    const chapterCfi=mode==='spread'&&location.end?.cfi?location.end.cfi:location.start.cfi;
    if(chapters.length){const cfi=new EpubCFI();let found=-1;for(let i=0;i<chapters.length;i++)if(cfi.compare(chapters[i].cfi,chapterCfi)<=0)found=i;
      if(found>=0){const current=chapters[found],next=chapters[found+1],pagination=virtualPagination.current;let remaining:number|null=null;
        if(pagination&&mode!=='scroll'){const visible=mode==='spread'?location.end||location.start:location.start;const currentPage=(pagination.prefix.get(visible.index)||0)+(Number(visible.displayed?.page)||1);
          const end=next&&next.spineIndex>current.spineIndex?pagination.prefix.get(next.spineIndex):!next?pagination.total:undefined;
          if(end!==undefined&&Number.isFinite(currentPage))remaining=Math.max(0,end-currentPage)}
        setChapterFooter({label:current.label,remaining})}else setChapterFooter(null)}else setChapterFooter(null);
    const markers=pageMarkers.current;
    const isRtl=rendition.current?.manager?.settings?.direction==='rtl';
    if(markers?.length){
      const cfi=new EpubCFI();
      const compare=cfi.compare.bind(cfi);
      const start=printedPageAt(location.start.cfi,markers,compare);
      if(mode==='scroll'){setPageDisplay(start?{mode,labels:[start.label],source:'printed',total:reliablePrintedTotal(markers),scroll:true,rtl:isRtl}:null);return}
      const points=mode==='single'?[location.start.cfi]:visibleEpubPageCfis(rendition.current);
      const labels=points.map(point=>point?printedPageAt(point,markers,compare)?.label||null:null);
      if(!labels.some(Boolean)){setPageDisplay(null);return}
      setPageDisplay({mode,labels,total:reliablePrintedTotal(markers),source:'printed',scroll:false,rtl:isRtl});
      return;
    }
    if(mode==='scroll'){
      const pagination=virtualPagination.current,starts=pagination?.starts;
      if(!pagination?.total||!starts?.length){setPageDisplay(null);return}
      const cfi=new EpubCFI();let low=0,high=starts.length;
      while(low<high){const mid=(low+high)>>>1;if(cfi.compare(starts[mid].cfi,location.start.cfi)<=0)low=mid+1;else high=mid}
      const page=starts[Math.max(0,low-1)].page;
      setPageDisplay({mode,labels:[String(page)],total:String(pagination.total),source:'virtual',scroll:true,rtl:isRtl});return;
    }
    const pagination=virtualPagination.current;
    if(!pagination){
      const local=Number(location.start.displayed?.page);
      setPageDisplay(mode==='single'&&local>0?{mode,labels:[String(local)],source:'virtual',scroll:false,rtl:isRtl}:null);
      return;
    }
    const globalPage=(point:any)=>{
      if(!point)return null;
      const totalForSection=pagination.bySpine.get(point.index);
      const local=Number(point.displayed?.page)||1;
      if(!totalForSection||local>totalForSection)return null;
      return (pagination.prefix.get(point.index)||0)+local;
    };
    const start=mode==='single'&&pagination.starts?.length
      ?virtualPageAt(location.start.cfi,pagination.starts)??globalPage(location.start)
      :globalPage(location.start);
    const end=globalPage(location.end);
    if(!start){setPageDisplay(null);return}
    if(mode==='single'){setPageDisplay({mode,labels:[String(start)],total:String(pagination.total),source:'virtual',scroll:false,rtl:isRtl});return}
    const two=end!==null&&(start!==end||location.start.index!==location.end?.index);
    let labels:(string|null)[]=two?[String(start),String(end)]:[String(start)];
    if(two&&isRtl)labels.reverse();
    setPageDisplay({mode,labels,total:String(pagination.total),source:'virtual',scroll:false,rtl:isRtl});
  }

  function updateTextChapter(value:string){
    if(book.format!=='md'||settingsRef.current.mode==='scroll'){setChapterFooter(null);return}
    try{
      const offset=value?JSON.parse(value).textOffset:0;
      const controller=textPagination.current;
      if(!controller||!Number.isFinite(offset))return;
      const entries=tocRef.current.map(item=>{
        const target=html.current?.querySelector('#'+CSS.escape(decodeURIComponent(item.href.slice(1)))) as HTMLElement|null;
        return {item,offset:controller.offsetOf(target),page:controller.pageIndexOf(target)};
      }).filter(entry=>entry.offset!==null);
      let index=-1;entries.forEach((entry,i)=>{if(entry.offset!<=offset)index=i});
      const current=entries[index],next=entries[index+1],pages=controller.currentPages();
      const lastVisible=Number(pages?.labels.at(-1)||pages?.labels[0]||0);
      const lastChapterPage=next?.page?next.page-1:Number(pages?.total||0);
      const remaining=lastChapterPage>=lastVisible?lastChapterPage-lastVisible:null;
      setChapterFooter(current?{label:current.item.label,remaining}:null);
    }catch{setChapterFooter(null)}
  }
  function savePosition(value:string){
    if(book.format==='md')updateTextChapter(value);
    if(!value||positionRef.current===value)return;
    positionRef.current=value;onPositionRef.current(value);if(book.format==='md')updateCurrentToc();
  }
  function showScrollbar(source:HTMLElement,show:boolean){
    if(!stage.current||source.scrollHeight<=source.clientHeight+2){setScrollbar(null);return}
    const area=stage.current.getBoundingClientRect();const box=source.getBoundingClientRect();
    const height=Math.max(28,source.clientHeight*source.clientHeight/source.scrollHeight);
    if(book.format!=='epub')setScrollProgress(source.scrollTop/Math.max(1,source.scrollHeight-source.clientHeight));
    setScrollbar({x:Math.min(area.width-14,box.right-area.left-13),trackY:box.top-area.top,trackHeight:source.clientHeight,y:(source.clientHeight-height)*source.scrollTop/(source.scrollHeight-source.clientHeight),height,visible:show||scrollbarDragging.current});
    if(scrollTimer.current)window.clearTimeout(scrollTimer.current);
    if(show&&!scrollbarDragging.current)scrollTimer.current=window.setTimeout(()=>setScrollbar(s=>s?{...s,visible:false}:null),1050);
  }
  function attachScrollbar(source:HTMLElement){scrollSource.current=source;showScrollbar(source,false);source.addEventListener('scroll',onActualScroll,{passive:true});source.addEventListener('pointerenter',onScrollPointer);}
  function detachScrollbar(){const source=scrollSource.current;if(source){source.removeEventListener('scroll',onActualScroll);source.removeEventListener('pointerenter',onScrollPointer)}scrollSource.current=null;scrollbarDragging.current=false;scrollbarPointer.current=null;setScrollbar(null)}
  function onActualScroll(){if(scrollSource.current)showScrollbar(scrollSource.current,true);scheduleNoteMarkers()}
  function onScrollPointer(){if(scrollSource.current)showScrollbar(scrollSource.current,true)}
  function dragScrollbar(event:React.PointerEvent<HTMLDivElement>){const drag=scrollbarPointer.current,source=scrollSource.current,track=scrollbar;if(!drag||drag.id!==event.pointerId||!source||!track)return;const available=Math.max(1,track.trackHeight-track.height),maxScroll=Math.max(0,source.scrollHeight-source.clientHeight);source.scrollTop=Math.max(0,Math.min(maxScroll,drag.startScroll+(event.clientY-drag.startY)/available*maxScroll));showScrollbar(source,true)}
  function endScrollbarDrag(event:React.PointerEvent<HTMLDivElement>){if(scrollbarPointer.current?.id!==event.pointerId)return;scrollbarPointer.current=null;scrollbarDragging.current=false;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(scrollSource.current)showScrollbar(scrollSource.current,true)}
  const markerFrame=useRef(0);
  function scheduleNoteMarkers(){if(markerFrame.current)return;markerFrame.current=requestAnimationFrame(()=>{markerFrame.current=0;updateNoteMarkers()})}
  function updateNoteMarkers(){
    // Reading geometry forces a synchronous layout of the whole book; skip it when no note needs a marker.
    if(!annotationsRef.current.some(a=>a.note.trim())){setNoteMarkers(current=>current.length?[]:current);return}
    const area=stage.current?.getBoundingClientRect();if(!area)return;
    const markers:{id:string;x:number;y:number}[]=[];
    const views=book.format==='epub'?rendition.current?.getContents()||[]:[];
    for(const contents of book.format==='epub'?views:[null]){
      const candidates=contents?sectionAnnotations(annotationsRef.current,contents.sectionIndex):annotationsRef.current;
      for(const a of candidates){if(!a.note.trim())continue;let rect:DOMRect|null=null;let rtl=false;
        if(book.format==='epub'){
          try{const range=contents.range(a.anchor) as Range;const rects=range.getClientRects();if(!rects.length)continue;const local=rects[rects.length-1];const frame=(contents.window.frameElement as HTMLElement).getBoundingClientRect();rect=new DOMRect(frame.left+local.left,frame.top+local.top,local.width,local.height);const end=range.endContainer.nodeType===Node.ELEMENT_NODE?range.endContainer as Element:range.endContainer.parentElement;rtl=end?contents.window.getComputedStyle(end).direction==='rtl':false}catch{continue}
        }else{
          const mark=(book.format==='pdf'?stage.current:html.current)?.querySelector(`mark[data-annotation="${CSS.escape(a.id)}"]`);const rects=mark?.getClientRects();if(rects?.length){rect=rects[rects.length-1];rtl=getComputedStyle(mark!).direction==='rtl'}
        }
        if(rect&&rect.bottom>area.top&&rect.top<area.bottom&&rect.right>area.left&&rect.left<area.right){markers.push({id:a.id,x:Math.max(4,Math.min(area.width-19,(rtl?rect.left-17:rect.right+3)-area.left)),y:Math.max(4,Math.min(area.height-19,rect.bottom-area.top-13))})}
      }
    }
    setNoteMarkers(markers);
  }
  function placed(x:number,y:number,width=230,height=220){return {x:Math.max(8,Math.min(x,window.innerWidth-width-8)),y:Math.max(8,Math.min(y,window.innerHeight-height-8))}}
  function openMenu(target:SelectionTarget,x:number,y:number){setNote(null);setMenu({...target,...placed(x,y)})}
  function closeFootnote(){
    if(!footnoteRef.current)return false;
    if(footnoteTimer.current)window.clearTimeout(footnoteTimer.current);
    const id=footnoteRef.current.id;
    footnoteRef.current={...footnoteRef.current,phase:'exit'};
    setFootnote(footnoteRef.current);
    footnoteTimer.current=window.setTimeout(()=>{if(footnoteRef.current?.id===id){footnoteRef.current=null;setFootnote(null)}},200);
    return true;
  }
  function openFootnote(htmlText:string,anchor:DOMRect){
    const anchorX=anchor.left+anchor.width/2,anchorY=anchor.top+anchor.height/2;
    const next:FootnoteState={id:++footnoteId.current,html:DOMPurify.sanitize(htmlText),...placed(anchor.right+8,anchor.bottom+8,360,280),anchorX,anchorY,phase:'enter'};
    if(footnoteTimer.current)window.clearTimeout(footnoteTimer.current);
    if(footnoteRef.current){closeFootnote();if(footnoteTimer.current)window.clearTimeout(footnoteTimer.current);footnoteTimer.current=window.setTimeout(()=>{footnoteRef.current=next;setFootnote(next)},170)}
    else{footnoteRef.current=next;setFootnote(next)}
  }
  function annotationAtPoint(contents:any,x:number,y:number){
    for(const a of sectionAnnotations(annotationsRef.current,contents.sectionIndex)){try{const rects=contents.range(a.anchor).getClientRects();for(const rect of rects)if(x>=rect.left-3&&x<=rect.right+3&&y>=rect.top-3&&y<=rect.bottom+3)return a}catch{}}
    return undefined;
  }
  function epubContext(event:MouseEvent,contents:any){
    const selection=contents.window.getSelection();
    const range=selection?.rangeCount?selection.getRangeAt(0):null;
    const quote=selection?.toString().trim()||'';
    const existing=event.type==='contextmenu'?annotationAtPoint(contents,event.clientX,event.clientY):undefined;
    if(!quote&&!existing)return;
    event.preventDefault();
    const anchor=quote&&range?contents.cfiFromRange(range):existing!.anchor;
    const frame=contents.window.frameElement as HTMLElement|null;
    const box=frame?.getBoundingClientRect();
    openMenu({anchor,quote:quote||existing!.quote,existing:existing||annotationsRef.current.find(a=>a.anchor===anchor),selectionWindow:contents.window},(box?.left||0)+event.clientX,(box?.top||0)+event.clientY);
  }
  function textContext(event:React.MouseEvent){
    if(editing)return;
    const marked=(event.target as Element).closest('mark[data-annotation]') as HTMLElement|null;
    const existing=annotationsRef.current.find(a=>a.id===marked?.dataset.annotation);
    const selection=window.getSelection();
    const quote=selection?.toString().trim()||'';
    if(!quote&&!existing)return;
    if(quote&&(!html.current?.contains(selection?.anchorNode||null)||!html.current?.contains(selection?.focusNode||null)))return;
    const blocks=[...html.current!.querySelectorAll('p,h1,h2,h3,h4,li,blockquote')];
    const elem=selection?.anchorNode?.parentElement?.closest('p,h1,h2,h3,h4,li,blockquote');
    const index=elem?blocks.indexOf(elem):-1;
    event.preventDefault();
    const textAnchor=quote&&selection?.rangeCount?captureTextAnchor(html.current!,selection.getRangeAt(0),quote):existing?.textAnchor;
    openMenu({textAnchor,anchor:index>=0?String(index):existing?.anchor||'0',quote:quote||existing!.quote,existing:existing||annotationsRef.current.find(a=>a.quote===quote&&(a.textAnchor?annotationTextRange(html.current!,a)?.from===textAnchor?.offset:a.anchor===String(index))),selectionWindow:window},event.clientX,event.clientY);
  }
  // PDF.js recreates transparent text layers on zoom and page changes.
  // Store a one-based page plus the quote's position within that layer.
  function paintPdfLayer(layer:HTMLElement){
    const page=layer.closest<HTMLElement>('.pdf-page')?.dataset.page;
    const items=annotationsRef.current.filter(a=>a.anchor===page);
    if(items.length||layer.querySelector('mark[data-annotation]'))paintTextAnnotations(layer,items);
    if(items.some(a=>a.note))scheduleNoteMarkers();
  }
  useLayoutEffect(()=>{
    if(book.format==='pdf')stage.current?.querySelectorAll<HTMLElement>('.pdf-text-layer').forEach(paintPdfLayer);
  },[annotations,book.format]);
  function pdfContext(event:React.MouseEvent){
    if(editing||event.type==='mouseup'&&event.button!==0)return;
    const target=event.target as HTMLElement;
    const id=target.closest<HTMLElement>('mark[data-annotation]')?.dataset.annotation;
    const existing=id&&annotationsRef.current.find(a=>a.id===id);
    const selection=window.getSelection();
    if(existing&&(event.type==='contextmenu'||selection?.isCollapsed)){
      event.preventDefault();
      openMenu({...existing,existing,selectionWindow:window},event.clientX,event.clientY);
      return;
    }
    if(!selection?.rangeCount||selection.isCollapsed)return;
    const range=selection.getRangeAt(0);
    const layer=range.startContainer.parentElement?.closest<HTMLElement>('.pdf-text-layer');
    const anchor=layer?.closest<HTMLElement>('.pdf-page')?.dataset.page;
    if(!anchor||!layer||!stage.current?.contains(layer)||!layer.contains(range.endContainer))return;
    const quote=range.toString().trim();
    if(!quote)return;
    event.preventDefault();
    const textAnchor=captureTextAnchor(layer,range,quote);
    const match=annotationsRef.current.find(a=>a.anchor===anchor&&a.textAnchor?.offset===textAnchor.offset&&a.quote===quote);
    openMenu({anchor,textAnchor,quote,existing:match,selectionWindow:window},event.clientX,event.clientY);
  }
  // A new highlight that overlaps existing ones replaces them with one highlight spanning all of them
  // (no stacked, darker layers). The oldest one's id and creation time are kept; notes are joined.
  function overlapping(target:SelectionTarget){
    const others=annotationsRef.current.filter(item=>item.bookId===book.id);
    if(book.format==='epub'){
      const contents=rendition.current?.getContents().find((c:any)=>c.window===target.selectionWindow);if(!contents)return null;
      let union:Range;try{union=contents.range(target.anchor)}catch{return null}
      const absorbed:Annotation[]=[];
      for(let grew=true;grew;){grew=false;for(const item of others){
        if(absorbed.includes(item))continue;let range:Range;try{if(new EpubCFI(item.anchor).spinePos!==contents.sectionIndex)continue;range=contents.range(item.anchor)}catch{continue}
        // DOM naming: START_TO_END compares this range's end with the other's start, END_TO_START this start with the other's end.
        if(union.compareBoundaryPoints(Range.START_TO_END,range)<=0||union.compareBoundaryPoints(Range.END_TO_START,range)>=0)continue;
        if(union.compareBoundaryPoints(Range.START_TO_START,range)>0)union.setStart(range.startContainer,range.startOffset);
        if(union.compareBoundaryPoints(Range.END_TO_END,range)<0)union.setEnd(range.endContainer,range.endOffset);
        absorbed.push(item);grew=true; // a grown range may now reach another highlight
      }}
      return absorbed.length?{absorbed,anchor:contents.cfiFromRange(union),quote:union.toString()}:null;
    }
    const root=html.current;if(!root)return null;
    const selected=annotationTextRange(root,{...target,id:'',bookId:book.id,color:'',note:'',createdAt:0});if(!selected)return null;
    let {from,to}=selected;const absorbed:Annotation[]=[];
    for(let grew=true;grew;){grew=false;for(const item of others){if(absorbed.includes(item))continue;const other=annotationTextRange(root,item);if(!other||other.from>=to||other.to<=from)continue;from=Math.min(from,other.from);to=Math.max(to,other.to);absorbed.push(item);grew=true}}
    const text=root.textContent||'';
    return absorbed.length?{absorbed,anchor:target.anchor,quote:text.slice(from,to),textAnchor:textAnchorAt(text,from,to)}:null;
  }
  async function addHighlight(target:SelectionTarget,color:string,noteText?:string){
    let annotation:Annotation=target.existing?{...target.existing,color,note:noteText===undefined?target.existing.note:noteText}:{textAnchor:target.textAnchor,id:crypto.randomUUID(),bookId:book.id,anchor:target.anchor,quote:target.quote,color,note:noteText||'',createdAt:Date.now()};
    const merge=target.existing?null:overlapping(target);
    if(merge){
      const [keep,...rest]=[...merge.absorbed].sort((a,b)=>a.createdAt-b.createdAt);
      annotation={...annotation,id:keep.id,createdAt:keep.createdAt,anchor:merge.anchor,quote:merge.quote,...('textAnchor' in merge?{textAnchor:merge.textAnchor}:{}),note:[...merge.absorbed.map(item=>item.note.trim()),(noteText||'').trim()].filter(Boolean).join('\n\n')};
      for(const item of rest)await onDeleteAnnotation(item.id);
      annotationsRef.current=annotationsRef.current.filter(item=>!rest.includes(item));
    }
    await onAnnotate(annotation);
    const updated=[...annotationsRef.current.filter(item=>item.id!==annotation.id),annotation];
    annotationsRef.current=updated;
    let rendered=false;
    if(book.format==='epub'&&rendition.current)rendered=syncEpubAnnotations(rendition.current,updated,annotationIds.current,annotation.id);
    else if(book.format==='pdf'){
      const layer=stage.current?.querySelector<HTMLElement>(`.pdf-page[data-page="${CSS.escape(annotation.anchor)}"] .pdf-text-layer`);
      if(layer){paintPdfLayer(layer);rendered=!!layer.querySelector(`mark[data-annotation="${CSS.escape(annotation.id)}"]`)}
    }
    else if(html.current){paintTextAnnotations(html.current,updated);rendered=!!html.current.querySelector(`[data-annotation="${CSS.escape(annotation.id)}"]`)}
    if(!rendered)throw new Error(message('reader.annotationRenderFailed'));
    setMenu(null);setNote(null);
    target.selectionWindow?.getSelection()?.removeAllRanges();
  }
  function openNote(target:ContextState){setMenu(null);setNote({...target,draft:target.existing?.note||'',...placed(target.x,target.y,315,250)})}
  async function saveNote(){if(!note)return;try{await addHighlight(note,note.existing?.color||colors[0],note.draft)}catch(error){onError(String(error))}}
  async function removeHighlight(){if(!menu?.existing)return;await onDeleteAnnotation(menu.existing.id);setMenu(null)}

  useLayoutEffect(()=>{if(menu&&menuEl.current){const b=menuEl.current.getBoundingClientRect();const p=placed(menu.x,menu.y,b.width,b.height);if(p.x!==menu.x||p.y!==menu.y)setMenu({...menu,...p})}},[menu,locale]);
  useLayoutEffect(()=>{if(note&&noteEl.current){const b=noteEl.current.getBoundingClientRect();const p=placed(note.x,note.y,b.width,b.height);if(p.x!==note.x||p.y!==note.y)setNote({...note,...p})}},[note,locale]);
  useLayoutEffect(()=>{if(footnote&&footnoteEl.current){const p=placed(footnote.x,footnote.y,footnoteEl.current.offsetWidth,footnoteEl.current.offsetHeight);if(p.x!==footnote.x||p.y!==footnote.y){const adjusted={...footnote,...p};footnoteRef.current=adjusted;setFootnote(adjusted)}}},[footnote,locale]);
  useEffect(()=>{if(!footnote||footnote.phase!=='enter')return;let second=0;const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>setFootnote(current=>{if(current?.id!==footnote.id)return current;const opened={...current,phase:'open' as const};footnoteRef.current=opened;return opened}))});return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second)}},[footnote?.id]);
  useEffect(()=>{onFootnoteControl(closeFootnote);return()=>{onFootnoteControl(null);if(footnoteTimer.current)window.clearTimeout(footnoteTimer.current)}},[]);
  useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenu(null);setNote(null);closeFootnote()}};const outside=(e:PointerEvent)=>{if(!menuEl.current?.contains(e.target as Node)&&!noteEl.current?.contains(e.target as Node)){setMenu(null);setNote(null)}if(!footnoteEl.current?.contains(e.target as Node))closeFootnote()};window.addEventListener('keydown',esc);window.addEventListener('pointerdown',outside);return()=>{window.removeEventListener('keydown',esc);window.removeEventListener('pointerdown',outside)}},[]);
  useEffect(()=>{if(!stage.current)return;const obs=new ResizeObserver(()=>{
    setStageWidth(stage.current!.clientWidth);
    const paper=stage.current!.getBoundingClientRect(),parent=stage.current!.parentElement!.getBoundingClientRect();
    const rightSpace=parent.right-paper.right;
    if(rightSpace>=88)setMarginInfo({left:paper.right-parent.left+12,top:Math.max(0,paper.bottom-parent.top-36),width:rightSpace-24});
    else setMarginInfo(null);
    if(resizeTimer.current)window.clearTimeout(resizeTimer.current);
      resizeTimer.current=window.setTimeout(()=>{resizeEpub.current?.();scheduleNoteMarkers()},45);
    if(scrollSource.current)showScrollbar(scrollSource.current,false);
  });obs.observe(stage.current);obs.observe(stage.current.parentElement!);return()=>{obs.disconnect();if(resizeTimer.current)window.clearTimeout(resizeTimer.current);if(scrollTimer.current)window.clearTimeout(scrollTimer.current);cancelAnimationFrame(markerFrame.current)}},[]);

  useEffect(()=>{
    if(book.format!=='epub')return;
    setEngineLoading(true);setScrollProgress(null);
    let disposed=false;
    let epub:any;let r:any;let locationBook:any;
    let locationsStarted=false;
    let settled=false;
    const pageClickCleanups=new WeakMap<Document,()=>void>();
    let detachBoundary=()=>{};
    const pendingSearchViews=new Set<()=>void>();
    let navigationRequest=0;
    let searchGeneration=0;
    let navigationQueue=Promise.resolve();
    const tocFragments=new Map<string,boolean>();
    const destroy=()=>{detachBoundary();for(const discard of pendingSearchViews)discard();pendingSearchViews.clear();try{locationBook?.destroy()}catch{}try{for(const contents of r?.getContents?.()||[])pageClickCleanups.get(contents.document)?.()}catch{}try{if(r?.manager?.stage)r.destroy()}catch{}try{epub?.destroy()}catch{}};
    const start=async()=>{
      const data=await epubBytes(book);if(disposed)return;
      epub=ePub(data);await Promise.all([epub.ready,epub.opened]);if(disposed)return;
      connectSupplementarySections(epub.spine.spineItems);
      onToc((epub.navigation?.toc||[]).map((item:any):TocItem=>normalizeTocItem(item)).filter((item:TocItem)=>item.href||item.subitems.length));
      // TOC markers for every level (one load per section): top-level ones drive the footer chapter,
      // all of them drive the current-entry highlight in the TOC panel.
      void (async()=>{
        const navPath=epub.packaging?.navPath||epub.packaging?.ncxPath||'',hrefs=epub.spine.spineItems.map((section:any)=>section.href);
        const flat:{item:any;top:boolean}[]=[];const walk=(items:any[]|undefined,top:boolean)=>{for(const item of items||[]){flat.push({item,top});walk(item.subitems,false)}};walk(epub.navigation?.toc,true);
        const entries:(ChapterMarker&{top:boolean})[]=[],loaded=new Map<string,any>();
        try{for(const {item,top} of flat){if(disposed)return;const target=resolveTocTarget(item.href,navPath,hrefs);if(!target)continue;try{const section=epub.spine.get(target.sectionHref);if(!section)continue;if(!loaded.has(section.href)){await section.load(epub.load.bind(epub));loaded.set(section.href,section)}const node=target.fragment?section.document.getElementById(target.fragment):section.document.body?.firstElementChild||section.document.body;if(node)entries.push({label:String(item.label||'').trim(),href:String(item.href||''),fragment:target.fragment||undefined,cfi:section.cfiFromElement(node),spineIndex:section.index,top})}catch{}}}
        finally{for(const section of loaded.values())try{section.unload()}catch{}}
        if(!disposed){const cfi=new EpubCFI();entries.sort((a,b)=>a.spineIndex-b.spineIndex||cfi.compare(a.cfi,b.cfi));topTocMarkers.current=entries.filter(entry=>entry.top);tocMarkers.current=entries;try{const location=r?.manager?.stage?r.currentLocation():null;if(location?.start?.cfi)updatePageDisplay(location)}catch{}}
      })().catch(()=>{});
      const current=settingsRef.current;
      r=epub.renderTo(host.current!,{width:host.current!.clientWidth,height:host.current!.clientHeight,resizeOnOrientationChange:false,manager:current.mode==='scroll'?'continuous':'default',flow:current.mode==='scroll'?'scrolled-continuous':'paginated',spread:current.mode==='spread'?'always':'none',minSpreadWidth:1,gap:pageGap(host.current?.clientWidth||0)});
      rendition.current=r;renditionReady.current=false;annotationIds.current.clear();
      await r.started;
      if(disposed)return;
      const boundary=current.mode==='scroll'?continuousBoundaryLoader(r.manager,error=>onError(String(error))):null;
      if(boundary){
        const outerWheel=(event:WheelEvent)=>{
          const tab=stage.current?.parentElement;
          if(tab?.classList.contains('active')&&(event.target===tab.parentElement||tab.contains(event.target as Node)))boundary.wheel(event);
        };
        document.addEventListener('wheel',outerWheel,{passive:true});
        detachBoundary=()=>{document.removeEventListener('wheel',outerWheel);boundary.destroy()};
      }
      const clearSearch=()=>{searchGeneration++;searchAnchor.current=null;for(const c of r.getContents())c.window.CSS?.highlights?.delete('folio-search')};
      const scrollViewport=(direction:number)=>{
        const source=r.manager.container as HTMLElement;
        source.scrollBy({top:direction*source.clientHeight*.9,behavior:'smooth'});
      };
      const markSearch=(contents:any)=>{const anchor=searchAnchor.current;if(!anchor||!contents.window.CSS?.highlights)return;try{if(epub.spine.get(anchor)?.index!==contents.sectionIndex)return;const range=contents.range(anchor);const Highlight=contents.window.Highlight;contents.window.CSS.highlights.set('folio-search',new Highlight(range))}catch{}};
      r.on('removed',(_section:any,view:any)=>{const doc=view?.contents?.document;pageClickCleanups.get(doc)?.();pageClickCleanups.delete(doc)});
      r.hooks.content.register((contents:any)=>{
        if(disposed)return;
        if(boundary)contents.document.addEventListener('wheel',boundary.wheel,{passive:true});
        pageClickCleanups.get(contents.document)?.();
        pageClickCleanups.set(contents.document,observeReadingInteractions(contents.document,{
          contains:()=>true,
          onInteraction:y=>pageClickRef.current?.(y+(contents.window.frameElement?.getBoundingClientRect().top||0)),
        }));
        styleEpubDocument(contents,settingsRef.current);
        markSearch(contents);
        contents.document.addEventListener('mouseup',(event:MouseEvent)=>{const selection=contents.window.getSelection();if(event.button===0&&!selection?.isCollapsed&&selection?.toString().trim()&&!(event.target as Element).closest('input,textarea,[contenteditable]'))epubContext(event,contents)});
        contents.document.addEventListener('selectionchange',()=>{if(contents.window.getSelection()?.isCollapsed)setMenu(null)});
        contents.document.addEventListener('contextmenu',(event:MouseEvent)=>epubContext(event,contents));
        contents.document.addEventListener('mousedown',(event:MouseEvent)=>{if(event.detail>1&&(event.target===contents.document.body||event.target===contents.document.documentElement)&&!Array.from(contents.document.body.childNodes as NodeListOf<ChildNode>).some(node=>node.nodeType===3&&node.textContent?.trim()))event.preventDefault();setMenu(null);setNote(null)});
        contents.document.addEventListener('pointerdown',()=>closeFootnote());
        contents.document.addEventListener('keydown',(event:KeyboardEvent)=>{if(event.key==='Escape'){setMenu(null);setNote(null);closeFootnote()}if(keyHandler.current?.current?.(event)){event.preventDefault();return}const direction=pageDirection(event);if(direction){event.preventDefault();if(settingsRef.current.mode==='scroll')scrollViewport(direction==='next'?1:-1);else (direction==='next'?r.next:r.prev).call(r)}});
        contents.document.addEventListener('click',(event:MouseEvent)=>{
          const link=(event.target as Element)?.closest?.('a[href]') as HTMLAnchorElement|null;
          const href=link?.getAttribute('href');if(!link||!href||/^(?:[a-z]+:)?\/\//i.test(href)||/^(mailto:|tel:)/i.test(href))return;
          const explicit=(link.getAttribute('epub:type')||link.getAttributeNS('http://www.idpf.org/2007/ops','type')||'').split(/\s+/).includes('noteref')||link.getAttribute('role')==='doc-noteref';
          if(!href.includes('#')&&!explicit)return;
          event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
          const frame=contents.window.frameElement as HTMLElement|null;const box=frame?.getBoundingClientRect();const linkRect=link.getBoundingClientRect();const anchor=new DOMRect((box?.left||0)+linkRect.left,(box?.top||0)+linkRect.top,linkRect.width,linkRect.height);
          void (async()=>{
            const currentSection=epub.spine.get(contents.sectionIndex);
            const resolved=new URL(href,'https://folio.invalid/'+currentSection.href.replace(/^\//,''));
            const path=decodeURI(resolved.pathname.slice(1));const fragment=decodeURIComponent(resolved.hash.slice(1));
            const targetSection=(epub.spine.get(path)||epub.spine.spineItems.find((s:any)=>path.endsWith(s.href))) as any;
            const same=targetSection?.index===contents.sectionIndex;
            const doc=same?contents.document:targetSection?(await targetSection.load(epub.load.bind(epub)),targetSection.document):null;
            const target=fragment?(doc?.getElementById(fragment)||doc?.querySelector(`[id="${CSS.escape(fragment)}"]`)):null;
            if(explicit||isNoteReference(link,fragment,target)){const source=target?noteElement(target):doc?.querySelector('[role="doc-footnote"],aside');openFootnote(source?.innerHTML||source?.textContent||t('error.footnote'),anchor);if(!same&&targetSection)targetSection.unload()}
            else await r.display(targetSection?targetSection.href+(fragment?'#'+fragment:''):href);
          })().catch(e=>onError(String(e)));
        },true);
      });
      // A page start is a lossy projection of a logical reading anchor. Reuse the
      // anchor through successive resizes until the reader actually moves.
      let transitioning=false,restoring=false,resizeGeneration=0;
      let resizeAnchor='',projectedStart='';
      const captureAnchor=()=>{
        if(!resizeAnchor)resizeAnchor=positionRef.current||r.location?.start?.cfi||'';
      };
      const transition=(event:Event)=>{
        transitioning=(event as CustomEvent<boolean>).detail;
        if(transitioning)captureAnchor();
        else requestAnimationFrame(()=>{if(!disposed)resizeEpub.current?.()});
      };
      window.addEventListener('eduba-fullscreen-transition',transition);
      const previousDetach=detachBoundary;
      detachBoundary=()=>{window.removeEventListener('eduba-fullscreen-transition',transition);previousDetach()};
      r.on('relocated',(loc:any)=>{if(!disposed&&!transitioning&&!restoring&&loc?.start?.cfi){
        if(loc.start.cfi!==projectedStart){resizeAnchor='';projectedStart='';savePosition(loc.start.cfi)}
        setMenu(null);updatePageDisplay(loc);
      }});
      const settleScrollViews=async()=>{
        // Continuous navigation must not wait for unrelated chapter assets.
        // Broken images or remote fonts in adjacent views can otherwise leave
        // the TOC request pending forever before the actual scroll command.
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        if(disposed)return;
        for(const candidate of r.manager.views.all())if(candidate.displayed&&candidate.contents)candidate.expand();
      };
      const startAt=positionRef.current||undefined;
      applyEpubStyles(r,current);
      await r.display(startAt);
      if(disposed)return;
      renditionReady.current=true;
      applyEpubStyles(r,settingsRef.current);
      if(host.current)r.resize(host.current.clientWidth,host.current.clientHeight,startAt);
      if(current.mode!=='scroll'&&startAt){
        // Initial display can precede font loading and the final column layout.
        // Re-resolve the original logical anchor after those lifecycle operations,
        // rather than accepting a location reported from the intermediate layout.
        for(const view of r.manager.views.all()){await view.contents?.document.fonts?.ready;if(disposed)return;view.expand()}
        await r.display(startAt);
        if(disposed)return;
      }
      if(current.mode==='scroll'&&startAt){
        await settleScrollViews();
        if(disposed)return;
        const section=epub.spine.get(startAt);
        const view=r.manager.views.all().find((candidate:any)=>candidate.section.index===section?.index);
        if(view?.contents){
          const range=view.contents.range(startAt);
          const source=r.manager.container as HTMLElement;
          source.scrollTop=Math.max(0,source.scrollTop+view.iframe.getBoundingClientRect().top+range.getBoundingClientRect().top-source.getBoundingClientRect().top-source.clientTop);
          r.manager.scrollTop=source.scrollTop;
          view.show();r.reportLocation();
        }
      }
      syncEpubAnnotations(r,annotationsRef.current,annotationIds.current);
      if(current.mode==='scroll')attachScrollbar(r.manager.container);
      requestAnimationFrame(updateNoteMarkers);
      r.on('rendered',()=>{for(const c of r.getContents()){styleEpubDocument(c,settingsRef.current);markSearch(c)}syncEpubAnnotations(r,annotationsRef.current,annotationIds.current);scheduleNoteMarkers()});r.on('relocated',scheduleNoteMarkers);
      const goToc=(rawHref:string)=>{
        const request=++navigationRequest;
        const isCurrent=()=>!disposed&&request===navigationRequest;
        // epub.js resolves an in-flight display early when another one starts.
        // Serialize navigation, discarding obsolete requests before they move.
        navigationQueue=navigationQueue.catch(()=>{}).then(async()=>{
          if(!isCurrent())return;
          const navPath=epub.packaging?.navPath||epub.packaging?.ncxPath||'';
          const target=resolveTocTarget(rawHref,navPath,epub.spine.spineItems.map((section:any)=>section.href));
          if(!target){onError(message('error.toc',{target:rawHref}));return}
          let destination=target.displayTarget;
          if(target.fragment){
            let exists=tocFragments.get(destination);
            if(exists===undefined){try{const document=await epub.load(target.sectionHref) as Document;exists=!!document.getElementById(target.fragment)}catch{exists=false}tocFragments.set(destination,exists)}
            if(!exists){diagnostic('epub.toc.fragment-missing');destination=target.sectionHref;}
          }
          if(!isCurrent())return;
          const scrolling=settingsRef.current.mode==='scroll';
          await r.display(scrolling?target.sectionHref:destination);
          if(!isCurrent())return;
          const section=epub.spine.get(target.sectionHref);
          let view=r.manager.views.all().find((candidate:any)=>candidate.section.index===section.index);
          if(!view){await r.display(destination);view=r.manager.views.all().find((candidate:any)=>candidate.section.index===section.index)}
          if(!view)throw new Error(message('error.toc',{target:rawHref}));
          if(!view.displayed)await view.display(epub.load.bind(epub));
          if(!isCurrent())return;
          if(!view.contents)throw new Error(message('error.toc',{target:rawHref}));
          if(scrolling){await r.manager.q.enqueue(()=>{});await settleScrollViews()}
          else{await view.contents.document.fonts?.ready;view.expand()}
          if(!isCurrent())return;
          if(!view.contents)throw new Error(message('error.toc',{target:rawHref}));
          if(scrolling){
            const document=view.contents.document as Document;
            const element=(destination!==target.sectionHref?document.getElementById(target.fragment):null)||document.body.firstElementChild||document.body;
            const source=r.manager.container as HTMLElement;
            const frame=view.iframe.getBoundingClientRect();
            const heading=element.getBoundingClientRect();
            const top=source.scrollTop+frame.top+heading.top-source.getBoundingClientRect().top-source.clientTop;
            const inset=Math.max(76,Math.min(120,modeLayout(settingsRef.current).verticalMargin));
            source.scrollTop=Math.max(0,top-inset);
            view.show();
            r.manager.scrollTop=source.scrollTop;
            r.reportLocation();
          }else if(target.fragment&&destination!==target.sectionHref){r.manager.moveTo(view.locationOf(destination),view.width())}
        }).catch(error=>{if(isCurrent())onError(String(error))});
      };
      const goSearch=(result:SearchResult)=>{
        clearSearch();
        const anchor=result.anchor||result.location;
        searchAnchor.current=anchor;
        const request=++navigationRequest,generation=searchGeneration;
        const isCurrent=()=>!disposed&&request===navigationRequest&&generation===searchGeneration;
        // Share the display queue with TOC navigation so an older result cannot
        // scroll after the user's latest selection or after search is dismissed.
        navigationQueue=navigationQueue.catch(()=>{}).then(async()=>{
          if(!isCurrent())return;
          const scrolling=settingsRef.current.mode==='scroll';
          const section=epub.spine.get(result.location);
          if(!section)throw new Error(message('error.searchTarget'));
          if(!scrolling){await r.display(result.location)}
          if(!isCurrent())return;
          if(scrolling){
            await r.manager.q.enqueue(()=>{});
            if(!isCurrent())return;
            const manager=r.manager;
            // A visible chapter is already laid out: moving via display(href)
            // would first reset it to the chapter start for a painted frame.
            let view=manager.visible().find((candidate:any)=>candidate.section.index===section.index&&candidate.contents);
            let staged=false;
            if(!view){
              // Prepare the real engine view without replacing the old viewport.
              // Keep its iframe in its final DOM parent: reparenting a loaded
              // iframe reloads its document in Chromium.
              view=manager.append(section);
              manager.views.remove(view); // not displayed yet, so not destroyed
              Object.assign(view.element.style,{position:'fixed',left:'-100000px',top:'0',visibility:'hidden'});
              manager.container.appendChild(view.element);
              staged=true;
            }
            const discard=()=>{
              const doc=view.contents?.document;
              pageClickCleanups.get(doc)?.();pageClickCleanups.delete(doc);
              pendingSearchViews.delete(discard);
              view.destroy();view.element.remove();
            };
            if(staged)pendingSearchViews.add(discard);
            try{
              if(staged){
                // display resolves before rendition content hooks; await those
                // hooks too, including typography and selection listeners.
                let done!:()=>void;
                const rendered=new Promise<void>(resolve=>{done=resolve});
                const onRendered=(_section:any,candidate:any)=>{if(candidate===view)done()};
                r.on('rendered',onRendered);
                try{await view.display(epub.load.bind(epub));if(!isCurrent()){discard();return}await rendered}
                finally{r.off('rendered',onRendered)}
              }
              await view.contents?.document.fonts?.ready;
              if(!isCurrent()||!view.contents){if(staged)discard();return}
              view.expand();
              // Validate the CFI before touching the currently visible views.
              view.contents.range(anchor);
              if(staged){
                manager.clear();
                // epub.js Views.all() is its live registry. Register without
                // appendChild, preserving the already-loaded browsing context.
                manager.views.all().push(view);manager.views.length=1;
                pendingSearchViews.delete(discard);
                Object.assign(view.element.style,{position:'relative',left:'',top:''});
              }
            }catch(error){if(staged)discard();throw error}

            const range=view.contents.range(anchor) as Range;
            const rect=range.getClientRects()[0]||range.getBoundingClientRect();
            const source=r.manager.container as HTMLElement;
            const frame=view.iframe.getBoundingClientRect();
            const top=source.scrollTop+frame.top+rect.top-source.getBoundingClientRect().top-source.clientTop;
            const inset=Math.min(source.clientHeight*.25,Math.max(76,Math.min(120,modeLayout(settingsRef.current).verticalMargin)));
            source.scrollTop=Math.max(0,top-inset);
            r.manager.scrollTop=source.scrollTop;
            view.show();
            syncEpubAnnotations(r,annotationsRef.current,annotationIds.current);
            scheduleNoteMarkers();
            r.reportLocation();
          }
          if(isCurrent())for(const contents of r.getContents())markSearch(contents);
        }).catch(error=>{if(isCurrent())onError(String(error))});
      };
      onNav({scroll:scrollViewport,next:()=>r.next(),prev:()=>r.prev(),go:(v:string)=>r.display(v),goToc:(href:string)=>{void goToc(href)},clearSearch,goSearch,search:async(q:string,isCurrent=()=>true)=>{
        // Do not populate the live rendition's entire spine with parsed documents.
        const out:SearchResult[]=[],pattern=literalQuery(q);
        let deadline=performance.now()+12;
        for(const section of (epub.spine as any).spineItems){
          if(out.length>=80||disposed||!isCurrent())break;
          try{
            const doc:Document=section.document??await epub.load(section.url);
            if(disposed||!isCurrent())return [];
            for(const nodes of textRuns(doc.body||doc.documentElement)){
              const text=nodes.map(node=>node.data).join('');
              for(const hit of text.matchAll(pattern)){
                const at=hit.index!,end=at+hit[0].length;
                const cfi=section.cfiFromRange(locate(nodes,at,end));
                out.push({label:text.slice(Math.max(0,at-60),end+75),location:cfi,anchor:cfi,query:q});
                if(out.length>=80)return out;
              }
              if(performance.now()>deadline){
                await new Promise(resolve=>setTimeout(resolve));
                if(disposed||!isCurrent())return [];
                deadline=performance.now()+12;
              }
            }
          }catch(error){if(!disposed&&isCurrent())console.warn('EPUB search section',section.index,error)}
        }
        return isCurrent()?out:[];
      }});
      let sourceDetectionDone=!!pageMarkers.current?.length;
      let measuredSignature=paginationSignature(settingsRef.current,host.current?.clientWidth||0,host.current?.clientHeight||0);
      if(!pageMarkers.current?.length){pageInfoReady.current=false;virtualPagination.current=null;setPageDisplay(null)}
      const generateScrollLocations=()=>{
        if(locationsStarted||settingsRef.current.mode!=='scroll')return;
        locationsStarted=true;
        // Use a separate parser: generating locations unloads sections, which
        // must not race the live renderer's search and TOC section documents.
        const probe=ePub(data.slice(0));
        locationBook=probe;
        void Promise.all([probe.ready,probe.opened]).then(()=>probe.locations.generate(1200)).then(()=>{
          if(disposed)return;
          epub.locations.load(probe.locations.save());
          updatePageDisplay(r.currentLocation());
        }).catch(error=>{if(!disposed)diagnostic('epub.scroll.locations',error)}).finally(()=>{
          try{probe.destroy()}catch{}
          if(locationBook===probe)locationBook=null;
        });
      };
      const applyPageData=(markers:PageMarker[],pagination:VirtualPagination|null,signature:string)=>{
        if(disposed)return;
        if(markers.length&&!pageMarkers.current?.length)pageMarkers.current=markers;
        virtualPagination.current=pagination;
        pageInfoReady.current=true;
        measuredSignature=signature;
        updatePageDisplay(r.currentLocation());
        generateScrollLocations();
      };
      const scheduleVirtualMeasurement=(sourceSettings:Settings,delay=180)=>{
        if(disposed||!sourceDetectionDone)return;
        if(!pageMarkers.current?.length){pageInfoReady.current=false;virtualPagination.current=null;setPageDisplay(null)}
        if(pageMeasureTimer.current)window.clearTimeout(pageMeasureTimer.current);
        const generation=++pageMeasureGeneration.current;
        const width=host.current?.clientWidth||0,height=host.current?.clientHeight||0;
        const signature=paginationSignature(sourceSettings,width,height);
        pageMeasureTimer.current=window.setTimeout(()=>{
          void measureEpubPages(data,sourceSettings,width,height,()=>!disposed&&generation===pageMeasureGeneration.current,book.id+':'+(book.fileHash||book.contentHash||'')).then(result=>{
            if(disposed||generation!==pageMeasureGeneration.current)return;
            if(result.pagebreaks.length&&!pageMarkers.current?.length)pageMarkers.current=result.pagebreaks;
            if(signature!==paginationSignature(settingsRef.current,host.current?.clientWidth||0,host.current?.clientHeight||0)){scheduleVirtualMeasurement(settingsRef.current,0);return}
            applyPageData([],result.complete?result.pagination:null,signature);
          }).catch(error=>{diagnostic('epub.pagination.measure',error);if(!disposed&&generation===pageMeasureGeneration.current){pageInfoReady.current=true;updatePageDisplay(r.currentLocation())}});
        },delay);
      };
      const detectPageSource=async()=>{
        let markers:PageMarker[]=[];
        const navPath=epub.packaging?.navPath||'';
        if(navPath){try{const navDocument=await epub.load(navPath,'xml') as Document;markers=await markersFromPageLinks(epub,epubNavPageList(navDocument),navPath)}catch{}}
        if(disposed)return;
        if(markers.length){sourceDetectionDone=true;applyPageData(markers,null,paginationSignature(settingsRef.current,host.current?.clientWidth||0,host.current?.clientHeight||0));scheduleVirtualMeasurement(settingsRef.current);return}
        const width=host.current?.clientWidth||0,height=host.current?.clientHeight||0;
        const settingsAtScan=settingsRef.current;
        const signature=paginationSignature(settingsAtScan,width,height);
        const measured=await measureEpubPages(data,settingsAtScan,width,height,()=>!disposed,book.id+':'+(book.fileHash||book.contentHash||''));
        if(disposed)return;
        if(measured.pagebreaks.length)markers=measured.pagebreaks;
        else{
          const ncxPath=epub.packaging?.ncxPath||'';
          if(ncxPath){try{const ncxDocument=await epub.load(ncxPath,'xml') as Document;markers=await markersFromPageLinks(epub,ncxPageList(ncxDocument),ncxPath)}catch{}}
        }
        if(disposed)return;
        sourceDetectionDone=true;
        if(markers.length){applyPageData(markers,measured.complete?measured.pagination:null,signature);return}
        if(signature!==paginationSignature(settingsRef.current,host.current?.clientWidth||0,host.current?.clientHeight||0)){scheduleVirtualMeasurement(settingsRef.current,0);return}
        applyPageData([],measured.complete?measured.pagination:null,signature);
      };
      resizeEpub.current=()=>{
        if(disposed||!renditionReady.current||!host.current||!r?.manager?.stage)return;
        const width=host.current.clientWidth,height=host.current.clientHeight;
        const nextSettings=settingsRef.current;
        const signature=paginationSignature(nextSettings,width,height);
        const changed=signature!==measuredSignature;
        if(transitioning||!width||!height)return;
        const previous=r.manager._stageSize;
        if(previous?.width!==width||previous?.height!==height){
          captureAnchor();
          const anchor=resizeAnchor,revision=++resizeGeneration,request=navigationRequest;
          const currentResize=()=>!disposed&&revision===resizeGeneration&&request===navigationRequest;
          restoring=true;
          r.manager.settings.gap=pageGap(width);
          r.resize(width,height,anchor||undefined);
          // resize queues its own display. Wait for that and final font metrics.
          void (async()=>{
            await r.q.enqueue(()=>{});
            if(!currentResize()||!anchor)return;
            const section=epub.spine.get(anchor);
            const view=r.manager.views.all().find((v:any)=>v.section.index===section?.index);
            await view?.contents?.document.fonts?.ready;
            if(!currentResize()||!view?.contents)return;
            view.expand();
            if(nextSettings.mode==='scroll'){
              await settleScrollViews();
              if(!currentResize()||!view.contents)return;
              const source=r.manager.container;
              const rect=view.contents.range(anchor).getBoundingClientRect();
              source.scrollTop+=view.iframe.getBoundingClientRect().top+rect.top-source.getBoundingClientRect().top-source.clientTop;
              r.manager.scrollTop=source.scrollTop;
            }else await r.display(anchor);
          })().catch(error=>{if(currentResize())console.warn('EPUB resize',error)}).finally(()=>{
            if(disposed||revision!==resizeGeneration)return;
            restoring=false;
            if(currentResize()){
              try{projectedStart=r.currentLocation()?.start?.cfi||''}catch{projectedStart=''}
            }
            r.reportLocation();
          });
        }
        if(changed){
          if(sourceDetectionDone)scheduleVirtualMeasurement(nextSettings);
        }
      };
      if(!pageMarkers.current?.length)void detectPageSource();else{virtualPagination.current=null;scheduleVirtualMeasurement(settingsRef.current)}
      setEngineLoading(false);onReadyRef.current();
    };
    start().catch(e=>{if(!disposed)onError(String(e))}).finally(()=>{settled=true;if(disposed)destroy()});
    return()=>{disposed=true;detachBoundary();pageMeasureGeneration.current++;if(pageMeasureTimer.current)window.clearTimeout(pageMeasureTimer.current);if(resizeEpub.current)resizeEpub.current=null;renditionReady.current=false;detachScrollbar();setNoteMarkers([]);if(r){const cfi=r.location?.start?.cfi;if(cfi)positionRef.current=cfi;r.manager?.stage?.container?.remove();if(rendition.current===r)rendition.current=null}if(settled)destroy()};
  },[book.id,book.format,settings.mode]);

  useEffect(()=>{
    const r=rendition.current;if(!renditionReady.current||!r?.manager?.stage||book.format!=='epub')return;
    applyEpubStyles(r,settings);resizeEpub.current?.();scheduleNoteMarkers();
  },[settings,book.format]);
  useEffect(()=>{if(book.format==='epub'||book.format==='pdf')return;const style=document.createElement('style');style.dataset.readerFont=book.id;style.textContent=readerFontFaces(settings);document.head.appendChild(style);return()=>style.remove()},[book.id,book.format,settings.koreanFontFamily,settings.latinFontFamily]);
  useEffect(()=>{const r=rendition.current;if(r&&book.format==='epub')syncEpubAnnotations(r,annotations,annotationIds.current);else if(html.current)paintTextAnnotations(html.current,annotations);scheduleNoteMarkers()},[annotations,content,book.format]);
  // A draft that is discarded (draftText returns to null) must reload the stored file,
  // otherwise the Reader keeps showing text that was never saved.
  const [textReload,setTextReload]=useState(0),hadDraft=useRef(false);
  useEffect(()=>{if(book.format!=='md')return;if(draftText!==null){hadDraft.current=true;const rendered=renderMarkdownDocument(draftText);setContent(rendered.html);onToc(rendered.toc)}else if(hadDraft.current){hadDraft.current=false;setTextReload(n=>n+1)}},[book.format,draftText]);

  useEffect(()=>{
    if(book.format==='epub'||book.format==='pdf')return;
    let disposed=false;
    window.reader.read(book.id).then(async data=>{
      if(disposed)return;
        const text=decoder.decode(data);
        const markdown=book.format==='md'?renderMarkdownDocument(text):null;
        onToc(markdown?.toc||[]);
        const safe=markdown?markdown.html:DOMPurify.sanitize(plainTextToHtml(text));
        setContent(safe);
        const goText=(v:string)=>{setMenu(null);const n=Number(v);if(Number.isFinite(n))textPagination.current?.go(html.current?.querySelectorAll('p,h1,h2,h3,h4,li,blockquote')[n] as HTMLElement)};
        const searchBlocks='p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre';
        let searchGeneration=0;
        const clearTextSearch=()=>{
          searchGeneration++;
          const parents=new Set<Node>();
          html.current?.querySelectorAll('mark.folio-search-hit').forEach(mark=>{
            if(mark.parentNode)parents.add(mark.parentNode);
            mark.replaceWith(...Array.from(mark.childNodes));
          });
          parents.forEach(parent=>parent.normalize());
        };
        const goTextSearch=(result:SearchResult)=>{
          clearTextSearch();
          const generation=searchGeneration;
          requestAnimationFrame(async()=>{
            await document.fonts.ready;
            if(disposed||generation!==searchGeneration)return;
            const root=html.current;
            const block=root?.querySelectorAll(searchBlocks)[Number(result.location)];
            if(!root||!block)return;
            const pattern=literalQuery(result.query||'');
            let matchIndex=0;
            const requestedMatch=Number(result.anchor)||0;
            for(const nodes of textRuns(block)){
              if(nodes[0].parentElement?.closest(searchBlocks)!==block)continue;
              pattern.lastIndex=0;
              const text=nodes.map(node=>node.data).join('');
              for(const hit of text.matchAll(pattern)){
                if(matchIndex++!==requestedMatch)continue;
                const mark=markText(nodes,hit.index,hit.index+hit[0].length);
                const inset=Math.max(0,76-parseFloat(getComputedStyle(root).paddingTop));
                if(mark)textPagination.current?.go(mark,inset);
                return;
              }
            }
          });
        };
        onNav({scroll:direction=>moveText(direction),next:()=>moveText(1),prev:()=>moveText(-1),go:goText,goToc:href=>{setMenu(null);const id=decodeURIComponent(href.replace(/^#/,''));const target=html.current?.querySelector('#'+CSS.escape(id)) as HTMLElement|null;if(target)textPagination.current?.go(target)},clearSearch:clearTextSearch,goSearch:goTextSearch,search:async q=>{
          const out:SearchResult[]=[],pattern=literalQuery(q);
          html.current?.querySelectorAll(searchBlocks).forEach((el,i)=>{
            let matchIndex=0;
            for(const nodes of textRuns(el)){
              if(nodes[0].parentElement?.closest(searchBlocks)!==el)continue;
              const text=nodes.map(node=>node.data).join('');
              pattern.lastIndex=0;
              for(const hit of text.matchAll(pattern)){
                const at=hit.index;
                out.push({label:text.slice(Math.max(0,at-40),at+hit[0].length+80),location:String(i),anchor:String(matchIndex++),query:q});
              }
            }
          });
          return out;
        }});
        requestAnimationFrame(()=>onReadyRef.current());
    }).catch(e=>{if(!disposed)onError(String(e))});
    return()=>{disposed=true};
  },[book.id,book.format,book.fileHash,textReload]);
  useEffect(()=>{if(book.format==='epub'||settings.mode!=='scroll')return;const source=(book.format==='pdf'?stage.current?.querySelector('.pdf-scroll'):html.current) as HTMLElement|null;if(source)attachScrollbar(source);return detachScrollbar},[book.format,settings.mode]);
  useLayoutEffect(()=>{if(!html.current||!content)return;const controller=new TextPagination(html.current,settingsRef.current,positionRef.current,savePosition,setTextPages);textPagination.current=controller;return()=>{controller.destroy();textPagination.current=null}},[content]);
  useLayoutEffect(()=>{textPagination.current?.update(settings)},[settings]);
  useEffect(()=>{if(book.format==='md'&&content)updateTextChapter(positionRef.current)},[book.format,content,toc,settings.mode]);
  function moveText(dir:number){setMenu(null);textPagination.current?.move(dir)}
  function textFootnote(event:React.MouseEvent){
    if(editing)return;
    const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if(!link)return;
    const fragment=link.hash.slice(1);
    let id=fragment;
    try{id=decodeURIComponent(fragment)}catch{}
    const target=id&&html.current?.querySelector<HTMLElement>('#'+CSS.escape(id));
    if(!target)return;
    event.preventDefault();
    if(isNoteReference(link,id,target)){
      const note=noteElement(target);
      if(note)openFootnote(note.innerHTML||note.textContent||'',link.getBoundingClientRect());
    }else textPagination.current?.go(target);
  }
  const effectiveGap=pageGap(stageWidth);
  const progress=scrollProgress===null?null:Math.max(0,Math.min(100,Math.round(scrollProgress*100)));
  const pdfProgress=pdfPages?Math.round(pdfPages.page/pdfPages.total*100):null;
  const currentProgress=book.format==='pdf'?pdfProgress:progress;
  const scrollLabel=book.format==='epub'
    ? pageDisplay?.scroll&&pageDisplay.labels[0]
      ? pageDisplay.source==='printed'
        ? pageDisplay.labels[0]+(pageDisplay.total&&/^\d+$/.test(pageDisplay.labels[0])?'/'+pageDisplay.total:'')
        : pageDisplay.labels[0]+'/'+pageDisplay.total
      : '…'
    : currentProgress===null?'…':currentProgress+'%';


  return <>
    <div ref={stage} className={'book-stage mode-'+settings.mode+(book.format==='pdf'?' format-pdf':'')} style={{'--reader-font':readerFontStack,'--reader-size':modeLayout(settings).fontSize+'px','--reader-line':modeLayout(settings).lineHeight,'--reader-spacing':modeLayout(settings).letterSpacing+'px','--paragraph-spacing':modeLayout(settings).paragraphSpacing+'em','--reader-margin':layout.pageMargin+'px','--spread-page-margin':Math.min(layout.pageMargin,Math.max(16,(stageWidth-effectiveGap)/8))+'px','--vertical-margin':layout.verticalMargin+'px','--content-width':layout.fitWidth?'100%':layout.contentWidth+'px','--content-height':layout.fitHeight?'100%':layout.contentHeight+'px','--gutter':effectiveGap+'px','--reader-align':modeLayout(settings).align} as React.CSSProperties}>
      {book.format==='epub'?<div className="epub-host" aria-busy={engineLoading} ref={host} onContextMenu={e=>{const marked=(e.target as Element).closest('[data-folio-annotation]') as HTMLElement|null;const a=annotationsRef.current.find(a=>a.id===marked?.dataset.folioAnnotation);if(a){e.preventDefault();openMenu({anchor:a.anchor,quote:a.quote,existing:a},e.clientX,e.clientY)}}}/>:book.format==='pdf'?<PdfReader book={book} onToc={onToc} onTocCurrent={tocOpen?onTocCurrent:undefined} onTextLayer={paintPdfLayer} onTextContext={pdfContext} onPosition={savePosition} onNav={onNav} onPageInfo={setPdfPages} onReady={()=>onReadyRef.current()}/>:<div className="prose-scroll" ref={html} onContextMenu={textContext} onMouseUp={event=>{if(editing)return;const selection=window.getSelection();if(event.button===0&&selection&&!selection.isCollapsed&&selection.toString().trim()&&html.current?.contains(selection.anchorNode)&&html.current?.contains(selection.focusNode))textContext(event)}} onScroll={scheduleNoteMarkers}>{settings.theme==='eduba'&&<style>{edubaTypography('.theme-eduba .prose')}</style>}<article className="prose" dangerouslySetInnerHTML={{__html:content}} onClick={textFootnote}/></div>}
      {book.format==='epub'&&settings.mode!=='scroll'&&chapterFooter&&<ReaderFooterMetadata title={book.title} chapter={chapterFooter} showRemaining={settingsOpen} locale={locale}/>}
      {book.format==='epub'&&pageDisplay&&pageDisplay.mode===settings.mode&&!pageDisplay.scroll&&<div className={'epub-page-numbers'+(pageDisplay.scroll?' page-numbers-scroll':'')+(pageDisplay.mode==='spread'?' page-numbers-spread':'')} aria-live="polite">{pageDisplay.labels.map((label,index)=>label&&<span key={index} className={'epub-page-number '+(pageDisplay.mode==='spread'?(index===0?'page-number-left':'page-number-right'):'page-number-center')} title={pageDisplay.source==='printed'?t('reader.printedPage'):t('reader.virtualPage')}>{!pageDisplay.scroll&&pageDisplay.total&&(pageDisplay.source!=='printed'||/^\d+$/.test(label))?`${label}/${pageDisplay.total}`:label}</span>)}</div>}
      {['md','txt'].includes(book.format)&&settings.mode!=='scroll'&&textPages&&<div className={'epub-page-numbers'+(settings.mode==='spread'?' page-numbers-spread':'')}>{textPages.labels.map((label,index)=>label&&<span key={index} className={'epub-page-number '+(settings.mode==='spread'?(index===0?'page-number-left':'page-number-right'):'page-number-center')}>{label}/{textPages.total}</span>)}</div>}
      {['md','txt','pdf'].includes(book.format)&&settings.mode!=='scroll'&&<ReaderFooterMetadata title={book.title} chapter={chapterFooter} showRemaining={settingsOpen} locale={locale}/>}
      {scrollbar&&<div className={'overlay-scroll-track'+(scrollbar.visible?' visible':'')} style={{left:scrollbar.x,top:scrollbar.trackY,height:scrollbar.trackHeight}} role="scrollbar" aria-label={t('reader.scrollText')} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={Math.max(0,(scrollSource.current?.scrollHeight||0)-(scrollSource.current?.clientHeight||0))} aria-valuenow={Math.round(scrollSource.current?.scrollTop||0)} tabIndex={0} onKeyDown={e=>{const source=scrollSource.current;if(!source)return;const step=e.key==='ArrowDown'?80:e.key==='ArrowUp'?-80:e.key==='PageDown'?source.clientHeight*.9:e.key==='PageUp'?-source.clientHeight*.9:null;if(step!==null){e.preventDefault();source.scrollTop+=step;showScrollbar(source,true)}else if(e.key==='Home'||e.key==='End'){e.preventDefault();source.scrollTop=e.key==='Home'?0:source.scrollHeight;showScrollbar(source,true)}}} onPointerDown={e=>{e.stopPropagation();const source=scrollSource.current;if(!source)return;if((e.target as Element).closest('.overlay-scroll-thumb')){scrollbarDragging.current=true;scrollbarPointer.current={id:e.pointerId,startY:e.clientY,startScroll:source.scrollTop};e.currentTarget.setPointerCapture(e.pointerId);showScrollbar(source,true)}else{source.scrollTop+=e.clientY<e.currentTarget.getBoundingClientRect().top+scrollbar.y?-source.clientHeight*.9:source.clientHeight*.9;showScrollbar(source,true)}}} onPointerMove={dragScrollbar} onPointerUp={endScrollbarDrag} onPointerCancel={endScrollbarDrag}><div className="overlay-scroll-thumb" style={{top:scrollbar.y,height:scrollbar.height}}/></div>}
      {noteMarkers.map(marker=>{const a=annotationsRef.current.find(item=>item.id===marker.id);return a&&<button key={marker.id} className="annotation-note-indicator" style={{left:marker.x,top:marker.y}} title={t('reader.noteExists')} aria-label={t('reader.openNote')} onClick={()=>openNote({anchor:a.anchor,quote:a.quote,existing:a,x:stage.current!.getBoundingClientRect().left+marker.x,y:stage.current!.getBoundingClientRect().top+marker.y})}><MessageSquare size={12}/></button>})}
    </div>
      {settings.mode==='scroll'&&marginInfo&&<div className="scroll-reading-info" style={marginInfo}>
        <span className="scroll-page-info">{scrollLabel}</span>
        {scrollChapter&&<span className="scroll-chapter-info" title={scrollChapter}>{scrollChapter}</span>}
      </div>}
    {menu&&<div ref={menuEl} className="reader-context" style={{left:menu.x,top:menu.y}} onMouseDown={e=>e.preventDefault()} role="menu">
      <div className="context-colors">{colors.map(c=><button key={c} style={{background:c}} title={t('reader.highlightColor')} aria-label={t('reader.highlightColor')} onClick={()=>void addHighlight(menu,c).catch(error=>onError(String(error)))}/>)}</div>
      <button role="menuitem" onClick={()=>openNote(menu)}><MessageSquare size={15}/>{menu.existing?.note?t('reader.editNote'):t('reader.addNote')}</button>
      {menu.existing&&<button role="menuitem" className="context-delete" onClick={removeHighlight}><Trash2 size={15}/> {t('reader.deleteHighlight')}</button>}
    </div>}
    {note&&<div ref={noteEl} className="reader-note-popover" style={{left:note.x,top:note.y}} onMouseDown={e=>e.stopPropagation()}><div className="note-pop-head"><strong>{note.existing?.note?t('reader.editNote'):t('reader.addNote')}</strong><button onClick={()=>setNote(null)} aria-label={t('common.close')}><X size={16}/></button></div><p>{note.quote}</p><textarea autoFocus value={note.draft} onChange={e=>setNote({...note,draft:e.target.value})} onKeyDown={e=>{if(e.key==='Escape')setNote(null);if(e.key==='Enter'&&e.metaKey)saveNote()}} placeholder={t('reader.notePlaceholder')}/><div className="note-pop-actions"><button onClick={()=>setNote(null)}>{t('common.cancel')}</button><button className="save" onClick={saveNote}>{t('common.save')}</button></div></div>}
    {footnote&&<div ref={footnoteEl} className={'reader-footnote-popover footnote-'+footnote.phase} style={{left:footnote.x,top:footnote.y,transformOrigin:`${footnote.anchorX-footnote.x}px ${footnote.anchorY-footnote.y}px`}} role="dialog" aria-label={t('reader.footnote')}><button className="footnote-close" onClick={closeFootnote} aria-label={t('reader.closeFootnote')}><X size={16}/></button><div className="eyebrow">{t('reader.footnote')}</div><div className="footnote-body" dangerouslySetInnerHTML={{__html:footnote.html}}/></div>}
  </>;
}

function virtualPageAt(anchor:string,starts:NonNullable<VirtualPagination['starts']>){
  const cfi=new EpubCFI();
  let low=0,high=starts.length;
  while(low<high){
    const middle=(low+high)>>>1;
    if(cfi.compare(starts[middle].cfi,anchor)<=0)low=middle+1;
    else high=middle;
  }
  return starts[Math.max(0,low-1)]?.page;
}
