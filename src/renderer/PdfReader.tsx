import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type {PDFDocumentProxy,PDFPageProxy} from 'pdfjs-dist';
import type {Book} from '../shared/types';
import type {Navigation} from './readerShared';
import {t} from '../shared/i18n';
import {useLocale} from './useLocale';
import './pdf.css';
pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
type PageSize={width:number;height:number;known:boolean};
type Location={type:'pdf';pageIndex:number;pageOffset:number};
function location(value:string):Location{try{const p=JSON.parse(value);if(p?.type==='pdf')return {type:'pdf',pageIndex:Math.max(0,Math.floor(Number(p.pageIndex)||0)),pageOffset:Math.max(0,Math.min(.99,Number(p.pageOffset)||0))}}catch{}return {type:'pdf',pageIndex:Math.max(0,(Number(value)||1)-1),pageOffset:0}}
type Props={book:Book;onPosition:(p:string)=>void;onNav:(n:Navigation)=>void;onPageInfo:(info:{page:number;total:number})=>void;onReady:()=>void};
export function PdfReader(props:Props){
  useLocale();const {book}=props,settings=book.settings,mode=settings.mode;
  const viewport=useRef<HTMLDivElement>(null),callbacks=useRef(props);callbacks.current=props;
  const anchor=useRef(location(book.position)),restoring=useRef(false),passwordUpdate=useRef<((value:string)=>void)|null>(null);
  const [doc,setDoc]=useState<PDFDocumentProxy|null>(null),[sizes,setSizes]=useState<PageSize[]>([]),[current,setCurrent]=useState(anchor.current.pageIndex),[bounds,setBounds]=useState({width:0,height:0}),[error,setError]=useState(''),[password,setPassword]=useState<string|null>(null),[wrongPassword,setWrongPassword]=useState(false),[attempt,setAttempt]=useState(0),[query,setQuery]=useState('');
  const goRef=useRef<(index:number,offset?:number)=>void>(()=>{});
  const failure=(cause:unknown)=>{console.error('PDF Reader:',cause);const detail=String(cause);setError(detail.includes('pdf.missing')?'pdf.missing':detail.includes('pdf.readFailed')?'pdf.readFailed':'pdf.invalid');callbacks.current.onReady()};
  useEffect(()=>{let dead=false;let task:ReturnType<typeof pdfjs.getDocument>|undefined;const pageTexts=new Map<number,string>();setDoc(null);setSizes([]);setError('');setPassword(null);
    (async()=>{const bytes=await window.reader.read(book.id);if(dead)return;
      const asset=(name:string)=>new URL(`./pdf-assets/${name}/`,document.baseURI).href;
      task=pdfjs.getDocument({data:new Uint8Array(bytes),cMapUrl:asset('cmaps'),cMapPacked:true,standardFontDataUrl:asset('standard_fonts'),wasmUrl:asset('wasm'),useWorkerFetch:false});
      task.onPassword=(update:(value:string)=>void,reason:number)=>{if(dead)return;passwordUpdate.current=update;setWrongPassword(reason===pdfjs.PasswordResponses.INCORRECT_PASSWORD);setPassword('');callbacks.current.onReady()};
      const loaded=await task.promise;if(dead)return;setPassword(null);
      const index=Math.min(anchor.current.pageIndex,loaded.numPages-1);
      const opening=await loaded.getPage(index+1);if(dead)return;
      const estimate=opening.getViewport({scale:1});
      const dimensions:PageSize[]=Array.from({length:loaded.numPages},()=>({width:estimate.width,height:estimate.height,known:false}));
      // Only the initial page/spread blocks first paint. Other page sizes are
      // discovered when their lazy views approach the viewport.
      const first=callbacks.current.book.settings.mode==='spread'?Math.floor(index/2)*2:index;
      for(const at of [first,...(callbacks.current.book.settings.mode==='spread'&&first+1<loaded.numPages?[first+1]:[])]){
        const page=await loaded.getPage(at+1);if(dead)return;const v=page.getViewport({scale:1});dimensions[at]={width:v.width,height:v.height,known:true};
      }
      if(dead)return;anchor.current.pageIndex=index;setCurrent(index);setSizes(dimensions);setDoc(loaded);
      callbacks.current.onNav({scroll:direction=>{
        const source=viewport.current;
        if(source)source.scrollBy({top:direction*source.clientHeight*.9,behavior:'smooth'});
      },next:()=>goRef.current(anchor.current.pageIndex+(callbacks.current.book.settings.mode==='spread'?2:1)),prev:()=>goRef.current(anchor.current.pageIndex-(callbacks.current.book.settings.mode==='spread'?2:1)),go:value=>goRef.current((Number(value)||1)-1),goSearch:result=>{setQuery(result.query||'');goRef.current((Number(result.location)||1)-1)},clearSearch:()=>setQuery(''),search:async(q,isCurrent=()=>true)=>{try{const results=[];for(let i=1;i<=loaded.numPages;i++){if(dead||!isCurrent())return [];let text=pageTexts.get(i);if(text===undefined){text=(await (await loaded.getPage(i)).getTextContent()).items.map(item=>'str'in item?item.str:'').join(' ');pageTexts.set(i,text)}/* page text is extracted once per document */const at=text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());if(at>=0)results.push({page:i,text:text.slice(Math.max(0,at-40),at+q.length+70),label:'',location:String(i),query:q})}return results}catch(error){if(dead)return [];throw error}}});
    })().catch(e=>{if(!dead)failure(e)});
    return()=>{dead=true;passwordUpdate.current=null;void task?.destroy().catch(e=>console.error('PDF cleanup:',e))};
  },[book.id,book.fileHash,attempt]);
  useLayoutEffect(()=>{const v=viewport.current!;const measure=()=>setBounds({width:v.clientWidth,height:v.clientHeight});const observer=new ResizeObserver(measure);observer.observe(v);measure();return()=>observer.disconnect()},[]);
  useEffect(()=>{
    if(doc)callbacks.current.onPageInfo({page:current+1,total:doc.numPages});
  },[current,doc]);
  const zoom=Number.isFinite(settings.pdfZoom)?settings.pdfZoom!:1;
  const gap=mode==='spread'?0:20 /* facing pages meet at the spine like an open book */,// PDF is fixed layout: it fills the reading area and ignores the reflowable page geometry
  // (margins, content width/height) that belongs to EPUB/MD/TXT. Only a small frame keeps pages off the edges
  // and clear of the footer metadata in paged modes.
  margin=mode==='scroll'?12:16,vertical=mode==='scroll'?12:34;
  const first=mode==='spread'?Math.floor(current/2)*2:current;
  const indices=mode==='scroll'?sizes.map((_,i)=>i):mode==='spread'?[first,first+1].filter(i=>i<sizes.length):sizes.length?[first]:[];
  const availableWidth=Math.max(40,bounds.width-2*margin-(mode==='spread'?gap:0));
  const pageWidth=availableWidth/(mode==='spread'?2:1),availableHeight=Math.max(40,bounds.height-2*vertical);
  const dimensions=sizes.map(size=>{const fit=(settings.pdfFit||(mode==='scroll'?'width':'page'))==='width'?pageWidth/size.width:Math.min(pageWidth/size.width,availableHeight/size.height);return {width:size.width*fit*zoom,height:size.height*fit*zoom}});
  const offsets:number[]=[];let next=vertical;dimensions.forEach(size=>{offsets.push(next);next+=size.height+gap});
  const persist=()=>callbacks.current.onPosition(JSON.stringify(anchor.current));
  const restore=()=>{const v=viewport.current;if(!v||!sizes.length)return;restoring.current=true;if(mode==='scroll'){v.scrollTop=offsets[anchor.current.pageIndex]+dimensions[anchor.current.pageIndex].height*anchor.current.pageOffset-vertical}else v.scrollTop=0;requestAnimationFrame(()=>{restoring.current=false})};
  goRef.current=(index,offset=0)=>{if(!doc)return;anchor.current={type:'pdf',pageIndex:Math.max(0,Math.min(doc.numPages-1,index)),pageOffset:offset};setCurrent(anchor.current.pageIndex);restore();persist()};
  useLayoutEffect(()=>{restore()},[doc,mode,bounds.width,bounds.height,zoom,settings.pdfFit,margin,vertical,current,sizes]);
  const onScroll=()=>{if(mode!=='scroll'||restoring.current||!sizes.length)return;const y=viewport.current!.scrollTop+vertical;let i=offsets.findIndex((top,j)=>top+dimensions[j].height>y);if(i<0)i=sizes.length-1;anchor.current={type:'pdf',pageIndex:i,pageOffset:Math.max(0,Math.min(.99,(y-offsets[i])/dimensions[i].height))};setCurrent(i);persist()};
  return <><div ref={viewport} className={'pdf-scroll pdf-reader pdf-mode-'+mode} onScroll={onScroll} aria-busy={!doc&&!error&&password===null} style={{padding:`${vertical}px ${margin}px`,gap}}>
    {error?<div className="pdf-status" role="alert"><p>{t(error as 'pdf.invalid')}</p><button onClick={()=>setAttempt(n=>n+1)}>{t('pdf.retry')}</button></div>:password!==null?<form className="pdf-status" onSubmit={e=>{e.preventDefault();passwordUpdate.current?.(password);setPassword(null)}}><label>{t(wrongPassword?'pdf.passwordWrong':'pdf.password')}<input autoFocus type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button type="submit">{t('pdf.unlock')}</button></form>:!doc?<div className="pdf-status" role="status">{t('pdf.opening')}</div>:indices.map(i=><Page key={i} doc={doc} index={i} total={sizes.length} width={dimensions[i].width} height={dimensions[i].height} known={sizes[i].known} onMeasure={size=>setSizes(previous=>previous[i]?.known?previous:previous.map((value,index)=>index===i?{...size,known:true}:value))} root={viewport} lazy={mode==='scroll'} query={query} onReady={()=>callbacks.current.onReady()} onError={failure}/>)}
  </div></>;
}
function Page({doc,index,total,width,height,known,onMeasure,root,lazy,query,onReady,onError}:{doc:PDFDocumentProxy;index:number;total:number;width:number;height:number;known:boolean;onMeasure:(size:{width:number;height:number})=>void;root:React.RefObject<HTMLDivElement|null>;lazy:boolean;query:string;onReady:()=>void;onError:(error:unknown)=>void}){
  const wrapper=useRef<HTMLDivElement>(null),surface=useRef<HTMLDivElement>(null),callbacks=useRef({onReady,onError,onMeasure});callbacks.current={onReady,onError,onMeasure};
  const [visible,setVisible]=useState(!lazy);const [rendered,setRendered]=useState(false);
  useEffect(()=>{if(!lazy){setVisible(true);return}const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting),{root:root.current,rootMargin:'500px 0px'});observer.observe(wrapper.current!);return()=>observer.disconnect()},[lazy,root]);
  useEffect(()=>{if(!visible||!width)return;let canceled=false,render:ReturnType<PDFPageProxy['render']>|undefined,text:pdfjs.TextLayer|undefined;
    const holder=surface.current!,canvas=document.createElement('canvas'),layer=document.createElement('div');layer.className='pdf-text-layer';holder.replaceChildren(canvas,layer);setRendered(false);
    (async()=>{const page=await doc.getPage(index+1);if(canceled)return;if(!known){const size=page.getViewport({scale:1});callbacks.current.onMeasure({width:size.width,height:size.height});return}const viewport=page.getViewport({scale:width/page.getViewport({scale:1}).width});const resolution=Math.min(window.devicePixelRatio||1,2,Math.sqrt(12_000_000/(width*height)));
      canvas.width=Math.ceil(width*resolution);canvas.height=Math.ceil(height*resolution);canvas.style.width=width+'px';canvas.style.height=height+'px';
      render=page.render({canvas,viewport,transform:[resolution,0,0,resolution,0,0]});await render.promise;if(canceled)return;
      layer.style.setProperty('--total-scale-factor',String(viewport.scale));text=new pdfjs.TextLayer({container:layer,viewport,textContentSource:page.streamTextContent()});await text.render();if(canceled)return;
      if(query)for(const span of layer.querySelectorAll('span'))if(span.textContent?.toLocaleLowerCase().includes(query.toLocaleLowerCase()))span.classList.add('pdf-search-hit');
      setRendered(true);callbacks.current.onReady();
    })().catch(e=>{if(!canceled&&e?.name!=='RenderingCancelledException')callbacks.current.onError(e)});
    return()=>{canceled=true;render?.cancel();text?.cancel();holder.replaceChildren()};
  },[doc,index,width,height,visible,query,known]);
  return <div ref={wrapper} className="pdf-page" data-page={index+1} data-measured={known} data-rendered={rendered&&visible} style={{width,height}}><div ref={surface} className="pdf-page-surface"/>{!rendered&&<div className="pdf-page-loading" aria-hidden="true">{index+1}</div>}<span className="pdf-page-number" aria-label={t('reader.page',{page:index+1,total})}>{index+1}/{total}</span></div>;
}
