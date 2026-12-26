import type React from 'react';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type {PDFDocumentProxy,PDFPageProxy} from 'pdfjs-dist';
import type {Book} from '../shared/types';
import {pdfOutline,type PdfTarget} from './pdfOutline';
import {literalQuery} from './searchRanges';
import type {Navigation,TocItem,SearchResult} from './readerShared';
import {t} from '../shared/i18n';
import {useLocale} from './useLocale';
import './pdf.css';
pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
const previewSources=new WeakMap<PDFDocumentProxy,string>();
type PageSize={width:number;height:number;known:boolean};
type Location={type:'pdf';pageIndex:number;pageOffset:number};
function location(value:string):Location{try{const p=JSON.parse(value);if(p?.type==='pdf')return {type:'pdf',pageIndex:Math.max(0,Math.floor(Number(p.pageIndex)||0)),pageOffset:Math.max(0,Math.min(.99,Number(p.pageOffset)||0))}}catch{}return {type:'pdf',pageIndex:Math.max(0,(Number(value)||1)-1),pageOffset:0}}
function pageCount(book:Book){
  return book.settings.mode==='spread'?2:1;
}
type Props={book:Book;onToc:(items:TocItem[])=>void;onTocCurrent?:(href:string|null)=>void;onTextLayer:(layer:HTMLElement)=>void;onTextContext:(event:React.MouseEvent)=>void;onPosition:(p:string)=>void;onNav:(n:Navigation)=>void;onPageInfo:(info:{page:number;total:number})=>void;onReady:()=>void};
export function PdfReader(props:Props){
  useLocale();const {book}=props,settings=book.settings,mode=settings.mode;
  const viewport=useRef<HTMLDivElement>(null),callbacks=useRef(props);callbacks.current=props;
  const anchor=useRef(location(book.position)),restoring=useRef(false),passwordUpdate=useRef<((value:string)=>void)|null>(null);
  const [doc,setDoc]=useState<PDFDocumentProxy|null>(null),[sizes,setSizes]=useState<PageSize[]>([]),[current,setCurrent]=useState(anchor.current.pageIndex),[bounds,setBounds]=useState({width:0,height:0}),[error,setError]=useState(''),[password,setPassword]=useState<string|null>(null),[wrongPassword,setWrongPassword]=useState(false),[attempt,setAttempt]=useState(0),[selectedHit,setSelectedHit]=useState<SearchResult|null>(null);
  const [targets,setTargets]=useState(new Map<string,PdfTarget>());
  const request=useRef(0);
  const goRef=useRef<(index:number,offset?:number)=>void>(()=>{});
  const failure=(cause:unknown)=>{console.error('PDF Reader:',cause);const detail=String(cause);setError(detail.includes('pdf.missing')?'pdf.missing':detail.includes('pdf.readFailed')?'pdf.readFailed':'pdf.invalid');callbacks.current.onReady()};
  useEffect(()=>{let dead=false;let task:ReturnType<typeof pdfjs.getDocument>|undefined;const pageTexts=new Map<number,string>();callbacks.current.onToc([]);setTargets(new Map());setDoc(null);setSizes([]);setError('');setPassword(null);
    const native=window.reader as typeof window.reader & {
      pdfPreviewURL?:(buffer:ArrayBuffer)=>string|undefined;
      releasePDFPreviews?:(url:string)=>Promise<void>;
    };
    let preview:string|undefined;
    const release=()=>{if(preview)void native.releasePDFPreviews?.(preview).catch(console.warn)};
    (async()=>{const bytes=await window.reader.read(book.id);
      preview=native.pdfPreviewURL?.(bytes);
      if(dead){release();return}
      const asset=(name:string)=>new URL(`./pdf-assets/${name}/`,document.baseURI).href;
      task=pdfjs.getDocument({data:new Uint8Array(bytes),cMapUrl:asset('cmaps'),cMapPacked:true,standardFontDataUrl:asset('standard_fonts'),wasmUrl:asset('wasm'),useWorkerFetch:false});
      task.onPassword=(update:(value:string)=>void,reason:number)=>{if(dead)return;passwordUpdate.current=update;setWrongPassword(reason===pdfjs.PasswordResponses.INCORRECT_PASSWORD);setPassword('');callbacks.current.onReady()};
      const loaded=await task.promise;if(dead)return;setPassword(null);
      if(preview)previewSources.set(loaded,preview);
      const index=Math.min(anchor.current.pageIndex,loaded.numPages-1);
      const opening=await loaded.getPage(index+1);if(dead)return;
      const estimate=opening.getViewport({scale:1});
      const dimensions:PageSize[]=Array.from({length:loaded.numPages},()=>({width:estimate.width,height:estimate.height,known:false}));
      // Only the initial page/spread blocks first paint. Other page sizes are
      // discovered when their lazy views approach the viewport.
      const count=pageCount(callbacks.current.book);
      const first=Math.floor(index/count)*count;
      for(let at=first;at<Math.min(first+count,loaded.numPages);at++){
        const page=await loaded.getPage(at+1);if(dead)return;const v=page.getViewport({scale:1});dimensions[at]={width:v.width,height:v.height,known:true};
      }
      if(dead)return;anchor.current.pageIndex=index;setCurrent(index);setSizes(dimensions);setDoc(loaded);
      let bookmarks=new Map<string,PdfTarget>();
      void pdfOutline(loaded,()=>dead).then(result=>{
        if(dead)return;
        bookmarks=result.targets;setTargets(bookmarks);callbacks.current.onToc(result.items);
      }).catch(error=>{if(!dead)console.warn('PDF outline unavailable',error)});
      function turn(direction:number){
        const count=pageCount(callbacks.current.book);
        const target=(Math.floor(anchor.current.pageIndex/count)+direction)*count;
        if(target>=0&&target<loaded.numPages)goRef.current(target);
      }
      callbacks.current.onNav({goToc:async href=>{
        const target=bookmarks.get(href);if(!target||dead)return;
        const ticket=++request.current;
        let offset=0;
        if(target.top!==null&&callbacks.current.book.settings.mode==='scroll'){
          try{
            const page=await loaded.getPage(target.index+1);
            const view=page.getViewport({scale:1});
            const [,y]=view.convertToViewportPoint(page.view[0],target.top);
            offset=Math.max(0,Math.min(.99,y/view.height));
          }catch{/* Fall back to the correct page. */}
        }
        if(!dead&&ticket===request.current)goRef.current(target.index,offset);
      },scroll:direction=>{
        const source=viewport.current;
        if(source)source.scrollBy({top:direction*source.clientHeight*.9,behavior:'smooth'});
      },next:()=>turn(1),prev:()=>turn(-1),go:value=>goRef.current((Number(value)||1)-1),
      goSearch:result=>{
        setSelectedHit(result);
        goRef.current((Number(result.location)||1)-1);
      },
      clearSearch:()=>setSelectedHit(null),
      search:async(q,isCurrent=()=>true)=>{
        const needle=q.trim();
        if(!needle)return [];
        const results:SearchResult[]=[];
        const pattern=literalQuery(needle);
        let previous='';
        for(let i=1;i<=loaded.numPages;i++){
          if(dead||!isCurrent())return [];
          let text=pageTexts.get(i);
          if(text===undefined){
            try{
              const page=await loaded.getPage(i);
              const content=await page.getTextContent();
              if(dead||!isCurrent())return [];
              text=content.items.map(item=>'str'in item?item.str:'').join(' ');
              pageTexts.set(i,text);
            }catch(error){if(dead)return [];throw error}
          }
          if(previous&&needle.length>1){
            const left=previous.trimEnd().slice(1-needle.length);
            const right=text.trimStart().slice(0,needle.length-1);
            for(const space of [' ','']){
              const combined=left+space+right;
              pattern.lastIndex=0;
              const hit=pattern.exec(combined);
              const boundary=left.length+space.length;
              if(!hit||hit.index>=left.length||hit.index+hit[0].length<=boundary)continue;
              results.push({page:i-1,location:String(i-1),label:'',query:hit[0],text:combined,
                parts:[{anchor:String(i-1),from:0,text:left.slice(hit.index)},
                  {anchor:String(i),from:0,text:right.slice(0,hit.index+hit[0].length-boundary)}]});
              break;
            }
          }
          pattern.lastIndex=0;
          const hit=pattern.exec(text);
          if(hit)results.push({page:i,location:String(i),label:'',query:needle,
            text:text.slice(Math.max(0,hit.index-40),hit.index+needle.length+70)});
          previous=text;
        }
        return results;
      }});

    })().catch(e=>{if(!dead)failure(e)});
    return()=>{dead=true;release();passwordUpdate.current=null;void task?.destroy().catch(e=>console.error('PDF cleanup:',e))};
  },[book.id,book.fileHash,attempt]);
  useLayoutEffect(()=>{const v=viewport.current!;const measure=()=>setBounds({width:v.clientWidth,height:v.clientHeight});const observer=new ResizeObserver(measure);observer.observe(v);measure();return()=>observer.disconnect()},[]);
  useEffect(()=>{
    if(doc)callbacks.current.onPageInfo({page:current+1,total:doc.numPages});
  },[current,doc]);
  const zoom=Number.isFinite(settings.pdfZoom)?settings.pdfZoom!:1;
  const columns=pageCount(book);
  const gap=mode==='scroll'?20:0;
  const first=Math.floor(current/columns)*columns;
  const pageWidth=Math.max(1,bounds.width)/columns,availableHeight=Math.max(1,bounds.height);
  const reference=sizes[first];
  const ratio=reference?pageWidth*reference.height/(availableHeight*reference.width):1;
  useEffect(()=>{window.dispatchEvent(new CustomEvent('reader-width-ratio',{detail:ratio}))},[ratio,book.id]);
  const showingOutline=!!props.onTocCurrent;
  useEffect(()=>{
    if(!showingOutline)return;
    let at=-1,href:string|null=null;
    for(const [id,target] of targets){
      if(target.index<=current&&target.index>at){at=target.index;href=id}
    }
    callbacks.current.onTocCurrent?.(href);
  },[targets,current,showingOutline]);
  const {dimensions,offsets,extent}=useMemo(()=>{
    const fitWidth=(settings.pdfFit||(mode==='scroll'?'width':'page'))==='width';
    const dimensions=sizes.map(size=>{
      const scale=zoom*(fitWidth?pageWidth/size.width:availableHeight/size.height);
      return {width:size.width*scale,height:size.height*scale};
    });
    let next=0;
    const offsets=dimensions.map(size=>{const start=next;next+=size.height+gap;return start});
    return {dimensions,offsets,extent:next-gap};
  },[sizes,settings.pdfFit,mode,pageWidth,availableHeight,zoom,gap]);
  // Keep the entire scroll range, but mount only nearby canvases and text layers.
  // Extend the small window only while flinging. The extra pages start at
  // preview resolution, and are never promoted while outside the viewport.
  const motion=useRef({y:0,at:0,fastUntil:0,forward:true});
  const fast=mode==='scroll'&&motion.current.fastUntil>performance.now();
  const lead=fast?(motion.current.forward?6:3):2;
  const trailing=fast?(motion.current.forward?3:6):2;
  const start=mode==='scroll'?Math.max(0,current-trailing):first;
  let end=first+columns;
  if(mode==='scroll'&&dimensions[current]){
    // Prepare the next screens before a fast wheel gesture exposes them.
    const limit=offsets[current]+dimensions[current].height+bounds.height;
    end=Math.max(end,current+lead+1);
    while(end<sizes.length&&offsets[end]<limit)end++;
  }
  end=Math.min(end,sizes.length);
  const indices=Array.from({length:Math.max(0,end-start)},(_,i)=>start+i);
  const top=mode==='scroll'?offsets[start]??0:0;
  const bottom=(mode==='scroll'&&end<sizes.length?extent-offsets[end]+gap:0);

  // A position commit writes the library and sync journal. Coalesce wheel
  // events, but flush the final offset on navigation, blur or unmount.
  const pending=useRef<number|undefined>(undefined);
  const persist=()=>{
    clearTimeout(pending.current);pending.current=undefined;
    callbacks.current.onPosition(JSON.stringify(anchor.current));
  };
  useLayoutEffect(()=>{
    const flush=()=>{if(pending.current!==undefined)persist()};
    window.addEventListener('blur',flush);
    window.addEventListener('pagehide',flush);
    return()=>{window.removeEventListener('blur',flush);window.removeEventListener('pagehide',flush);flush()};
  },[]);
  const measured=useRef(new Set<number>());
  useLayoutEffect(()=>{measured.current.clear()},[doc]);
  function measurePage(i:number,size:{width:number;height:number}){
    measured.current.add(i);
    if(sizes[i].width===size.width&&sizes[i].height===size.height)return;
    setSizes(previous=>previous.map((value,index)=>index===i?{...size,known:true}:value));
  }
  const restore=()=>{
    const v=viewport.current,{pageIndex,pageOffset}=anchor.current;
    if(!v||!dimensions[pageIndex])return;
    const y=mode==='scroll'?offsets[pageIndex]+dimensions[pageIndex].height*pageOffset:0;
    if(Math.abs(v.scrollTop-y)<1)return;
    restoring.current=true;
    v.scrollTop=y;
    requestAnimationFrame(()=>{restoring.current=false});
  };
  goRef.current=(index,offset=0)=>{if(!doc)return;request.current++;anchor.current={type:'pdf',pageIndex:Math.max(0,Math.min(doc.numPages-1,index)),pageOffset:offset};setCurrent(anchor.current.pageIndex);restore();persist()};
  useLayoutEffect(()=>{
    restore();
    const v=viewport.current;
    if(v&&v.scrollWidth>v.clientWidth)v.scrollLeft=(v.scrollWidth-v.clientWidth)/2;
  },[doc,mode,columns,bounds.width,bounds.height,zoom,settings.pdfFit]);
  // A newly measured page after the current one must not cancel momentum.
  const lastGeometry=useRef({index:-1,start:0,height:0});
  useLayoutEffect(()=>{
    if(!dimensions[current])return;
    const prev=lastGeometry.current;
    const start=offsets[current],height=dimensions[current].height;
    if(mode==='scroll'&&prev.index===current&&(prev.start!==start||prev.height!==height))restore();
    lastGeometry.current={index:current,start,height};
  },[dimensions,offsets,current,mode]);
  // No React update per wheel tick. Only newly entering pages use the
  // cheaper pass, and an existing sharp page never drops resolution.
  const onScroll=()=>{if(mode!=='scroll'||restoring.current||!sizes.length)return;const y=viewport.current!.scrollTop;let i=0,end=sizes.length-1;
    const now=performance.now(),last=motion.current;
    if(now-last.at<110&&Math.abs(y-last.y)>bounds.height*.12)last.fastUntil=now+140;
    last.forward=y>=last.y;last.at=now;last.y=y;
    while(i<end){
      const mid=(i+end)>>>1;
      if(offsets[mid]+dimensions[mid].height<=y)i=mid+1;else end=mid;
    }
    anchor.current={type:'pdf',pageIndex:i,pageOffset:Math.max(0,Math.min(.99,(y-offsets[i])/dimensions[i].height))};setCurrent(i);
    if(pending.current===undefined)pending.current=window.setTimeout(persist,200)};
  return <><div ref={viewport} onMouseUp={props.onTextContext} onContextMenu={props.onTextContext} className={'pdf-scroll pdf-reader pdf-mode-'+mode} onScroll={onScroll} aria-busy={!doc&&!error&&password===null} style={{padding:0,gap}}>
    {error?<div className="pdf-status" role="alert"><p>{t(error as 'pdf.invalid')}</p><button onClick={()=>setAttempt(n=>n+1)}>{t('pdf.retry')}</button></div>:password!==null?<form className="pdf-status" onSubmit={e=>{e.preventDefault();passwordUpdate.current?.(password);setPassword(null)}}><label>{t(wrongPassword?'pdf.passwordWrong':'pdf.password')}<input autoFocus type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button type="submit">{t('pdf.unlock')}</button></form>:!doc?<div className="pdf-status" role="status">{t('pdf.opening')}</div>:indices.map(i=><Page key={i} motion={motion} onTextLayer={props.onTextLayer} doc={doc} index={i} before={i===start?top:0} after={i===end-1?bottom:0} total={sizes.length} width={dimensions[i].width} height={dimensions[i].height} known={sizes[i].known||measured.current.has(i)} onMeasure={size=>measurePage(i,size)} query={selectedHit?.parts?(selectedHit.parts.find(part=>part.anchor===String(i+1))?.text??''):(selectedHit?.query??'')} onReady={()=>callbacks.current.onReady()} onError={failure}/>)}
  </div></>;
}
function paintPdfSearch(layer:Element,query:string){
  const needle=query.toLocaleLowerCase();
  for(const span of layer.querySelectorAll(needle?'span':'.pdf-search-hit')){
    span.classList.toggle('pdf-search-hit',!!needle&&!!span.textContent?.toLocaleLowerCase().includes(needle));
  }
}
// Give WebKit a compositing turn before dropping a visible backing store.
function releaseBitmap(bitmap:HTMLCanvasElement){
  requestAnimationFrame(()=>requestAnimationFrame(()=>{bitmap.width=bitmap.height=0}));
}
function Page({motion,onTextLayer,doc,index,before,after,total,width,height,known,onMeasure,query,onReady,onError}:{motion:React.RefObject<{fastUntil:number}>;onTextLayer:Props['onTextLayer'];doc:PDFDocumentProxy;index:number;before:number;after:number;total:number;width:number;height:number;known:boolean;onMeasure:(size:{width:number;height:number})=>void;query:string;onReady:()=>void;onError:(error:unknown)=>void}){
  const surface=useRef<HTMLDivElement>(null),callbacks=useRef({onReady,onError,onMeasure,onTextLayer});callbacks.current={onReady,onError,onMeasure,onTextLayer};
  const [rendered,setRendered]=useState(false);
  const latestQuery=useRef(query);
  useLayoutEffect(()=>{
    latestQuery.current=query;
    const layer=surface.current?.querySelector('.pdf-text-layer');
    if(layer)paintPdfSearch(layer,query);
  },[query]);
  useLayoutEffect(()=>{if(!width)return;let observer:IntersectionObserver|undefined;let canceled=false,activePage:PDFPageProxy|undefined,render:ReturnType<PDFPageProxy['render']>|undefined,text:pdfjs.TextLayer|undefined;
    const holder=surface.current!,layer=document.createElement('div');
    let thumbnail:HTMLImageElement|undefined;
    let canvas=document.createElement('canvas'),refine:number|undefined;
    layer.className='pdf-text-layer';
    // Publish a completed bitmap once, without compositing intermediate PDF.js paints.
    // During zoom retain the last bitmap at the new CSS size until the
    // replacement is ready. The old text layer has obsolete hit coordinates.
    holder.querySelector('.pdf-text-layer')?.remove();
    setRendered(false);
    (async()=>{const page=await doc.getPage(index+1);if(canceled)return;if(!known){const size=page.getViewport({scale:1});callbacks.current.onMeasure({width:size.width,height:size.height});
        // A different aspect ratio will trigger another render with corrected dimensions.
        if(Math.abs(width*size.height/size.width-height)>.01)return;
      }
      activePage=page;
      const viewport=page.getViewport({scale:width/page.getViewport({scale:1}).width});const resolution=Math.min(window.devicePixelRatio||1,2,Math.sqrt(12_000_000/(width*height)));
      const root=holder.closest('.pdf-mode-scroll');
      const scale=root&&performance.now()<motion.current.fastUntil?Math.min(resolution,.5,480/Math.max(width,height)):resolution;
      const paint=async(bitmap:HTMLCanvasElement,density:number)=>{
        bitmap.width=Math.ceil(width*density);bitmap.height=Math.ceil(height*density);
        bitmap.style.width='100%';bitmap.style.height='100%';
        render=page.render({canvas:bitmap,viewport,transform:[density,0,0,density,0,0]});
        await render.promise;
      };
      const source=scale<resolution&&previewSources.get(doc);
      let previewed=false;
      if(source){
        thumbnail=new Image();
        thumbnail.src=source+'?'+(index+1);
        try{
          await thumbnail.decode();
          if(canceled)return;
          canvas.width=thumbnail.naturalWidth;canvas.height=thumbnail.naturalHeight;
          canvas.style.width='100%';canvas.style.height='100%';
          const context=canvas.getContext('2d');
          if(context){context.drawImage(thumbnail,0,0);previewed=true}
        }catch{/* Native thumbnail unavailable: use PDF.js. */}
      }
      if(canceled)return;
      if(!previewed)await paint(canvas,scale);
      if(canceled)return;
      const old=holder.querySelector('canvas');
      holder.replaceChildren(canvas,layer);
      if(old)releaseBitmap(old);
      setRendered(true);callbacks.current.onReady();
      // Swap the bitmap only after the Retina pass completes. Keep selection
      // and annotations on the same text layer throughout.
      let nearby=false;
      const sharpen=async()=>{
        if(canceled)return;
        if(!nearby)return;
        const delay=motion.current.fastUntil-performance.now();
        if(delay>0){refine=window.setTimeout(sharpen,delay);return}
        observer?.disconnect();
        void drawText();
        if(scale>=resolution)return;
        const next=document.createElement('canvas');
        try{
          await paint(next,resolution);
          if(canceled){releaseBitmap(next);return}
          canvas.replaceWith(next);releaseBitmap(canvas);canvas=next;
        }catch(error){releaseBitmap(next);if(!canceled)console.warn('PDF refinement failed',error)}
      };
      // Text extraction is optional for scans and malformed font maps.
      // A failed text layer must not replace the readable canvas with an error.
      const drawText=async()=>{
        if(canceled)return;
        try{
          const content=await page.getTextContent();
          if(canceled)return;
          layer.style.setProperty('--total-scale-factor',String(viewport.scale));
          text=new pdfjs.TextLayer({container:layer,viewport,textContentSource:content});
          await text.render();
          if(canceled)return;
          // WebKit's DOM font advances can differ from PDF.js canvas metrics.
          // Read all transformed boxes before applying corrections in one batch.
          const adjustments:Array<[HTMLElement,number]>=[];
          let run=0;
          for(const item of content.items){
            if(!('str' in item))continue;
            const span=text.textDivs[run++];
            if(!span||!item.str.trim()||item.dir==='ttb'||span.style.getPropertyValue('--rotate'))continue;
            const expected=item.width*viewport.scale;
            const actual=span.getBoundingClientRect().width;
            const scale=Number(span.style.getPropertyValue('--scale-x')||1);
            if(actual>0&&expected>0&&Math.abs(actual-expected)>.5){
              adjustments.push([span,scale*expected/actual]);
            }
          }
          for(const [span,scale] of adjustments)span.style.setProperty('--scale-x',String(scale));
          paintPdfSearch(layer,latestQuery.current);
          callbacks.current.onTextLayer(layer);
        }catch(error){if(!canceled)console.warn('PDF text layer unavailable',index+1,error)}
      };
      // Do not construct off-screen text spans while the bitmap queue is busy.
      if(root){
        observer=new IntersectionObserver(entries=>{
          // A fling may have moved a queued page offscreen before idle.
          // Avoid allocating Retina canvases for those pages until they return.
          nearby=entries[entries.length-1].isIntersecting;
          clearTimeout(refine);
          if(nearby)void sharpen();
        },{root,rootMargin:'400px 0px'});
        observer.observe(holder);
      }else await drawText();
    })().catch(e=>{if(!canceled&&e?.name!=='RenderingCancelledException')callbacks.current.onError(e)});
    return()=>{
      canceled=true;thumbnail?.removeAttribute('src');clearTimeout(refine);
      observer?.disconnect();render?.cancel();text?.cancel();activePage?.cleanup();
      // Layout-effect cleanup runs before React removes the page.
      requestAnimationFrame(()=>{if(!holder.isConnected||!holder.contains(canvas))releaseBitmap(canvas)});
    };
  },[doc,index,width,height]);
  return <div className="pdf-page" data-page={index+1} data-measured={known} data-rendered={rendered} style={{width,height,marginTop:before,marginBottom:after}}><div ref={surface} className="pdf-page-surface"/><span className="pdf-page-number" aria-label={t('reader.page',{page:index+1,total})}>{index+1}/{total}</span></div>;
}
