import {epubGeometryManager} from './epubAdapter';
import {diagnostic} from '../shared/diagnostics';
// EPUB printed-page maps and virtual pagination measured with a hidden epub.js rendition.
import ePub from 'epubjs';
import type {Settings,Mode} from '../shared/types';
import {modeLayout} from '../shared/types';
import {applyEpubStyles,styleEpubDocument} from './epub';
import {resolveTocTarget} from './toc';
import {isPagebreak,pagebreakLabel} from './pageNumbers';
import type {PageLink,PageMarker} from './pageNumbers';
import {pageGap} from './readerShared';

const EpubCFI=(ePub as any).CFI;
export type VirtualPagination={bySpine:Map<number,number>;prefix:Map<number,number>;total:number;starts?:Array<{cfi:string;page:number}>};
export type ChapterMarker={label:string;href:string;fragment?:string;cfi:string;spineIndex:number};
export type PageDisplay={mode:Mode;labels:(string|null)[];total?:string;source:'printed'|'virtual';scroll:boolean;rtl:boolean};
export function paginationSignature(settings:Settings,width:number,height:number){const layout=settings.layoutByMode[settings.mode];return JSON.stringify([settings.mode,width,height,layout.contentWidth,layout.contentHeight,settings.theme==='eduba',settings.koreanFontFamily,settings.latinFontFamily,modeLayout(settings).fontSize,modeLayout(settings).lineHeight,modeLayout(settings).letterSpacing,modeLayout(settings).paragraphSpacing,layout.pageMargin,layout.verticalMargin,modeLayout(settings).align])}
export async function markersFromPageLinks(book:any,links:PageLink[],basePath:string):Promise<PageMarker[]>{
  const spineHrefs=book.spine.spineItems.map((item:any)=>item.href);
  const cfi=new EpubCFI();
  const markers:PageMarker[]=[];
  const loaded=new Map<number,any>();
  for(const link of links){
    const target=resolveTocTarget(link.href,basePath,spineHrefs);
    if(!target)continue;
    const section=book.spine.get(target.sectionHref);
    if(!section)continue;
    let markerCfi='';
    if(/^epubcfi\(/i.test(target.fragment))markerCfi=target.fragment;
    else{
      try{
        let document=loaded.get(section.index);
        if(!document){await section.load(book.load.bind(book));document=section.document;loaded.set(section.index,document)}
        const fragment=target.fragment;
        let element:Element|null=null;
        if(fragment){element=document.getElementById(fragment);if(!element)element=Array.from(document.querySelectorAll('[id]') as NodeListOf<Element>).find(candidate=>candidate.id===fragment)||null}
        else element=document.body?.firstElementChild||document.body||document.documentElement;
        if(element)markerCfi=section.cfiFromElement(element);
      }catch{}
    }
    if(markerCfi)markers.push({href:link.href,label:link.label,cfi:markerCfi,spineIndex:section.index});
  }
  for(const section of book.spine.spineItems)if(loaded.has(section.index))section.unload();
  markers.sort((a,b)=>a.spineIndex-b.spineIndex||cfi.compare(a.cfi,b.cfi));
  return markers.filter((marker,index)=>index===0||marker.cfi!==markers[index-1].cfi);
}
type Measurement={pagination:VirtualPagination;pagebreaks:PageMarker[];complete:boolean};
const measurements=new Map<string,Measurement>();
export async function measureEpubPages(data:ArrayBuffer,settings:Settings,width:number,height:number,isCurrent:()=>boolean,bookKey?:string):Promise<Measurement>{
  const key=bookKey?bookKey+':'+paginationSignature(settings,width,height):undefined;
  if(key&&measurements.has(key)){const cached=measurements.get(key)!;measurements.delete(key);measurements.set(key,cached);return cached}
  const result=await measureUncached(data,settings,width,height,isCurrent);
  if(key&&result.complete&&isCurrent()){measurements.set(key,result);while(measurements.size>6)measurements.delete(measurements.keys().next().value!)}
  return result;
}
async function measureUncached(data:ArrayBuffer,settings:Settings,width:number,height:number,isCurrent:()=>boolean):Promise<Measurement>{
  const host=document.createElement('div');
  Object.assign(host.style,{position:'fixed',left:'-100000px',top:'0',width:`${width}px`,height:`${height}px`,visibility:'hidden',pointerEvents:'none',overflow:'hidden',zIndex:'-1'});
  document.body.appendChild(host);
  let probeBook:any,probe:any;
  const bySpine=new Map<number,number>();
  const localStarts:Array<{cfi:string;index:number;page:number}>=[];
  const pagebreaks:PageMarker[]=[];
  const seen=new Set<string>();let complete=true;
  try{
    probeBook=ePub(data.slice(0));
    await Promise.all([probeBook.ready,probeBook.opened]);
    if(!isCurrent())return {pagination:{bySpine,prefix:new Map(),total:0},pagebreaks,complete:false};
    probe=probeBook.renderTo(host,{width,height,manager:'default',flow:'paginated',spread:settings.mode==='spread'?'always':'none',minSpreadWidth:1,gap:pageGap(width)});
    probe.hooks.content.register((contents:any)=>styleEpubDocument(contents,settings));
    applyEpubStyles(probe,settings);
    for(const section of probeBook.spine.spineItems){
      if(!isCurrent())break;
      try{
        await probe.display(section.href);
        const contents=probe.getContents() as any[];
        await Promise.all(contents.map(item=>item.document?.fonts?.ready||Promise.resolve()));
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        const sectionContents=contents.find(item=>item.sectionIndex===section.index);
        if(sectionContents){
          for(const element of Array.from(sectionContents.document.getElementsByTagName('*')) as Element[]){
            if(!isPagebreak(element))continue;
            const label=pagebreakLabel(element);
            if(!label)continue;
            const markerCfi=section.cfiFromElement(element);
            if(markerCfi&&!seen.has(markerCfi)){seen.add(markerCfi);pagebreaks.push({href:section.href,label,cfi:markerCfi,spineIndex:section.index})}
          }
        }
        if(section.linear){
          const view=probe.manager.views.find(section);
          if(view){
            const layout=probe.manager.layout;
            const measuredLocation=probe.currentLocation();
            const rendererTotal=Math.max(1,Number(measuredLocation?.start?.displayed?.total)||layout.count(view.width()).pages);
            // Use epub.js' own relocated pagination metadata; text-width based
            // estimates can under-count reflowed chapters.
            bySpine.set(section.index,rendererTotal);
            if(settings.mode==='scroll'){
              const pitch=layout.pageWidth,rtl=probe.manager.settings.direction==='rtl';
              for(let page=1;page<=rendererTotal;page++){
                const start=rtl?view.width()-page*pitch:(page-1)*pitch;
                const mapped=probe.manager.mapping.page(view.contents,section.cfiBase,start,start+pitch);
                if(mapped?.start)localStarts.push({cfi:mapped.start,index:section.index,page});
              }
            }
          }
        }
      }catch(error){complete=false;diagnostic('epub.pagination.section',error)}
    }
    const cfi=new EpubCFI();
    pagebreaks.sort((a,b)=>a.spineIndex-b.spineIndex||cfi.compare(a.cfi,b.cfi));
    let total=0;const prefix=new Map<number,number>();
    for(const [index,pages] of bySpine){prefix.set(index,total);total+=pages}
    const starts=localStarts.map(item=>({cfi:item.cfi,page:(prefix.get(item.index)||0)+item.page}));
    starts.sort((a,b)=>cfi.compare(a.cfi,b.cfi));
    return {pagination:{bySpine,prefix,total,starts},pagebreaks,complete:complete&&isCurrent()};
  }finally{
    try{probe?.destroy()}catch{}
    try{probeBook?.destroy()}catch{}
    host.remove();
  }
}
// The chapter slot alternates between the chapter label and its remaining-page count.
// Switching between those two kinds cross-fades; value updates within a kind stay immediate.

/** CFIs for the actual visible columns, in physical left-to-right order.
 * Use epub.js' page list, page pitch and mapping engine, not printed labels to
 * decide how many pages exist. textWidth is the same intrinsic extent used by
 * iframe-view.expand before forceEvenPages pads a trailing blank column.
 */
export function visibleEpubPageCfis(r:unknown):Array<string|null>{
  const manager=epubGeometryManager(r),rtl=manager.settings.direction==='rtl',pitch=manager.layout.pageWidth;
  if(!pitch)return [];
  const views=new Map(manager.visible().map(view=>[view.section.index,view]));
  const result:Array<string|null>=[];
  for(const section of manager.currentLocation()){
    const view=views.get(section.index);if(!view?.contents)continue;
    const realPages=manager.layout.name==='pre-paginated'?1:Math.max(1,Math.ceil(view.contents.textWidth()/pitch));
    for(const page of section.pages){
      if(page>realPages){result.push(null);continue}
      const start=rtl?view.width()-page*pitch:(page-1)*pitch;
      const mapping=manager.mapping.page(view.contents,view.section.cfiBase,start,start+pitch);
      result.push(mapping?.start||null);
    }
  }
  return rtl?result.reverse():result;
}
