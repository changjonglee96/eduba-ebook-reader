import type {Annotation} from '../shared/types';
// Types and helpers shared by the Library (App) and the Reader.

export type SearchResult={parts?:{anchor:string;from:number;text:string}[];page?:number;text?:string;label:string;location:string;anchor?:string;query?:string;textOffset?:number};
export type Navigation={onSearchUpdate?: (listener:()=>void)=>()=>void;scroll?:(direction:number)=>void;next:()=>void;prev:()=>void;go:(s:string)=>void;goAnnotation?:(item:Annotation)=>void;goToc?:(href:string)=>void;search:(s:string,isCurrent?:()=>boolean)=>Promise<SearchResult[]>;goSearch:(result:SearchResult)=>void;clearSearch:()=>void};
export type TocItem={id:string;href:string;label:string;headingNumber?:string;subitems:TocItem[]};
export function normalizeTocItem(item:any):TocItem{return {id:String(item.id||item.href||item.label||crypto.randomUUID()),href:String(item.href||''),label:String(item.label||'').trim(),subitems:(item.subitems||[]).map(normalizeTocItem)}}
export function pageGap(width:number){return Math.min(38,Math.max(8,width*.055))}
export function pageDirection(event:KeyboardEvent):'next'|'prev'|null{
  const target=event.target as Element|null;
  if(target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],[role="scrollbar"],[role="spinbutton"],[role="listbox"],[role="option"],[role="combobox"],[role="tree"],[role="treeitem"],[role="grid"],[role="gridcell"]'))return null;
  if(event.metaKey||event.ctrlKey||event.altKey)return null;
  if(event.key==='ArrowRight'||event.key==='ArrowDown')return 'next';
  if(event.key==='ArrowLeft'||event.key==='ArrowUp')return 'prev';
  return null;
}
