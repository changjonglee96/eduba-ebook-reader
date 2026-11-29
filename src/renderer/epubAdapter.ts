// Narrow contract for epub.js internals used by geometry code. Keep vendor casts
// at this boundary so a missing engine API produces a diagnostic, not bogus pages.
export interface EpubGeometryContents {document:Document;textWidth():number}
export interface EpubGeometryView {section:{index:number;cfiBase:string};contents:EpubGeometryContents;width():number}
export interface EpubGeometryManager {
  settings:{direction?:string};layout:{pageWidth:number;name:string};
  visible():EpubGeometryView[];
  currentLocation():Array<{index:number;pages:number[]}>;
  mapping:{page(contents:EpubGeometryContents,base:string,start:number,end:number):{start:string;end:string}|undefined};
}
export function epubGeometryManager(value:unknown):EpubGeometryManager{
  const manager=(value as {manager?:Partial<EpubGeometryManager>}|null)?.manager;
  if(!manager||typeof manager.visible!=='function'||typeof manager.currentLocation!=='function'||typeof manager.mapping?.page!=='function'||!Number.isFinite(manager.layout?.pageWidth))throw Error('EPUB geometry adapter unavailable');
  return manager as EpubGeometryManager;
}

interface EpubSpineSection {
  linear:boolean;
  next():EpubSpineSection|undefined;
  prev():EpubSpineSection|undefined;
}

/** Supplementary sections can be opened directly, but epub.js leaves their
 * next/prev empty. Let the renderer exit them at a page boundary without
 * adding them to the normal linear reading order. */
export function connectSupplementarySections(sections:EpubSpineSection[]){
  let previous:EpubSpineSection|undefined;
  for(const section of sections){
    if(section.linear)previous=section;
    else{const neighbor=previous;section.prev=()=>neighbor}
  }
  let next:EpubSpineSection|undefined;
  for(let index=sections.length-1;index>=0;index--){
    const section=sections[index];
    if(section.linear)next=section;
    else{const neighbor=next;section.next=()=>neighbor}
  }
}

interface ContinuousBoundaryManager {
  container:HTMLElement;
  scrollTop:number;
  scrollLeft:number;
  q:{enqueue(task:()=>unknown):Promise<unknown>};
  check():unknown;
}

/** A silent engine reposition can consume the last scroll event. A wheel at
 * the clamped edge still needs to request the next/previous continuous view. */
export function continuousBoundaryLoader(manager:ContinuousBoundaryManager,onError:(error:unknown)=>void){
  let frame=0,pending=false,disposed=false;
  const wheel=(event:WheelEvent)=>{
    if(disposed||pending||!event.deltaY)return;
    const source=manager.container;
    const atEdge=event.deltaY>0
      ? source.scrollTop+source.clientHeight>=source.scrollHeight-1
      : source.scrollTop<=1;
    if(!atEdge)return;
    pending=true;
    frame=requestAnimationFrame(()=>{
      frame=0;
      void manager.q.enqueue(()=>{
        if(disposed)return;
        manager.scrollTop=source.scrollTop;
        manager.scrollLeft=source.scrollLeft;
        return manager.check();
      }).catch(error=>{if(!disposed)onError(error)}).finally(()=>{pending=false});
    });
  };
  return {wheel,destroy:()=>{disposed=true;if(frame)cancelAnimationFrame(frame)}};
}
