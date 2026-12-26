import ePub from 'epubjs';
import type {Annotation} from '../shared/types';
import {textAnchorAt} from '../shared/textAnchor';
import {annotationTextRange} from './textAnnotations';
import type {PaperPage} from './epubPaperPagination';

const CFI=(ePub as any).CFI;
export type PaperOriginal={doc:Document;base:string;markdown?:boolean};
type Run={node:Text;start:number;end:number};

function runs(root:Node){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const result:Run[]=[];
  let offset=0;
  while(walker.nextNode()){
    const node=walker.currentNode as Text;
    result.push({node,start:offset,end:offset+node.length});
    offset+=node.length;
  }
  return result;
}

export function createPaperMapper(original:PaperOriginal){
  const {doc,base}=original;
  const source=doc.body.textContent||'';
  const originalRuns=runs(doc.body);
  let cursor=0;
  let runIndex=0;
  return (page:PaperPage)=>{
    const body=document.createElement('div');
    body.innerHTML=page.html;
    let first=true;
    for(const {node} of runs(body)){
      if(!node.length||node.parentElement?.closest('svg,[hidden]'))continue;
      const start=source.indexOf(node.data,cursor);
      if(start<0)continue;
      cursor=start+node.length;
      if(!node.data.trim())continue;
      const span=document.createElement('span');
      span.dataset.paperOffset=String(start);
      node.replaceWith(span);
      span.append(node);
      if(first){
        first=false;
        page.textOffset=start;
        while(runIndex<originalRuns.length&&originalRuns[runIndex].end<=start)runIndex++;
        const run=originalRuns[runIndex];
        if(run){
          const range=doc.createRange();
          range.setStart(run.node,start-run.start);
          range.collapse(true);
          page.anchor=new CFI(range,base).toString();
        }
      }
    }
    page.html=body.innerHTML;
  }
}

function boundary(node:Node,offset:number){
  const element=node.nodeType===Node.TEXT_NODE?node.parentElement:node as Element;
  const span=element?.closest<HTMLElement>('[data-paper-offset]');
  if(!span)return;
  const prefix=document.createRange();
  prefix.selectNodeContents(span);
  prefix.setEnd(node,offset);
  return Number(span.dataset.paperOffset)+prefix.toString().length;
}

export function paperSelection(range:Range,original:PaperOriginal){
  const start=boundary(range.startContainer,range.startOffset);
  const end=boundary(range.endContainer,range.endOffset);
  if(start===undefined||end===undefined||end<=start)return;
  const {doc,base}=original;
  const list=runs(doc.body);
  const a=list.find(run=>run.end>start),b=list.find(run=>run.end>=end);
  if(!a||!b)return;
  const source=doc.createRange();
  source.setStart(a.node,start-a.start);
  source.setEnd(b.node,end-b.start);
  if(source.toString().replace(/\s/g,'')!==range.toString().replace(/\s/g,''))return;
  const quote=source.toString().trim();
  if(original.markdown){
    const startOfQuote=start+source.toString().indexOf(quote);
    const blocks=Array.from(doc.body.querySelectorAll('p,h1,h2,h3,h4,li,blockquote'));
    const block=a.node.parentElement?.closest('p,h1,h2,h3,h4,li,blockquote');
    return {anchor:String(block?Math.max(0,blocks.indexOf(block)):0),quote,
      textAnchor:textAnchorAt(doc.body.textContent||'',startOfQuote,startOfQuote+quote.length)};
  }
  return {anchor:new CFI(source,base).toString(),quote};
}

type HighlightRange={start:number;end:number;item:Annotation};
function indexAnnotations(originals:PaperOriginal[],annotations:Annotation[],visible:Set<number>){
  const ranges=new Map<number,HighlightRange[]>();
  for(const item of annotations){
    try{
      if(originals[0]?.markdown){
        const found=annotationTextRange(originals[0].doc.body,item);
        if(found){
          const group=ranges.get(0)??[];
          group.push({start:found.from,end:found.to,item});
          ranges.set(0,group);
        }
        continue;
      }
      const cfi=new CFI(item.anchor);
      if(!visible.has(cfi.spinePos)||!originals[cfi.spinePos])continue;
      const {doc}=originals[cfi.spinePos];
      const range=cfi.toRange(doc);
      if(!range||range.collapsed)continue;
      const prefix=doc.createRange();
      prefix.selectNodeContents(doc.body);
      prefix.setEnd(range.startContainer,range.startOffset);
      const start=prefix.toString().length;
      const group=ranges.get(cfi.spinePos)||[];
      group.push({start,end:start+range.toString().length,item});
      ranges.set(cfi.spinePos,group);
    }catch{/* An obsolete CFI must not prevent other annotations from rendering. */}
  }
  for(const group of ranges.values())group.sort((a,b)=>a.start-b.start);
  return ranges;
}

export function createSheetPainter(annotations:Annotation[]){
  const ranges:ReturnType<typeof indexAnnotations>=new Map();
  const indexed=new Map<number,PaperOriginal>();
  const rendered=new WeakMap<PaperPage,PaperPage>();
  return (pages:PaperPage[],originals:PaperOriginal[])=>{
    if(!annotations.length)return pages;
    const missing=new Set(pages.map(page=>page.spine).filter(i=>originals[i]&&indexed.get(i)!==originals[i]));
    if(missing.size){
      const additions=indexAnnotations(originals,annotations,missing);
      for(const i of missing){
        indexed.set(i,originals[i]);
        ranges.set(i,additions.get(i)??[]);
      }
    }
    return pages.map(page=>{
      const cached=rendered.get(page);
      if(cached)return cached;
      const painted=paintSheet(page,ranges.get(page.spine));
      rendered.set(page,painted);
      return painted;
    });
  };
}

function paintSheet(page:PaperPage,group:HighlightRange[]|undefined){
  if(!group?.length)return page;
  const body=document.createElement('div');
  body.innerHTML=page.html;
  for(const span of body.querySelectorAll<HTMLElement>('[data-paper-offset]')){
    const offset=Number(span.dataset.paperOffset);
    const text=span.textContent||'';
    let cursor=0;
    for(const {item,start,end} of group){
      if(start>=offset+text.length)break;
      const left=Math.max(cursor,start-offset),right=Math.min(text.length,end-offset);
      if(left>=right)continue;
      if(!cursor)span.replaceChildren();
      span.append(text.slice(cursor,left));
      const mark=document.createElement('mark');
      mark.dataset.annotation=item.id;
      mark.textContent=text.slice(left,right);
      if(item.note.trim()){
        mark.className='paper-note-mark';
        mark.title=item.note;
        if(offset+right===end)mark.classList.add('paper-note-end');
      }else mark.style.backgroundColor='color-mix(in srgb, '+item.color+' 52%, transparent)';
      span.append(mark);
      cursor=right;
    }
    if(cursor)span.append(text.slice(cursor));
  }
  return {...page,html:body.innerHTML};
}

export function mergePaperHighlight(original:PaperOriginal,spine:number,item:Annotation,annotations:Annotation[]){
  const {doc,base,markdown}=original;
  function offsets(annotation:Annotation){
    if(markdown)return annotationTextRange(doc.body,annotation);
    try{
      const cfi=new CFI(annotation.anchor);
      if(cfi.spinePos!==spine)return null;
      const range=cfi.toRange(doc);
      if(!range||range.collapsed)return null;
      const prefix=doc.createRange();
      prefix.selectNodeContents(doc.body);
      prefix.setEnd(range.startContainer,range.startOffset);
      const from=prefix.toString().length;
      return {from,to:from+range.toString().length};
    }catch{return null}
  }
  const selection=offsets(item);
  if(!selection)return null;
  let {from,to}=selection;
  const candidates=annotations.filter(a=>a.bookId===item.bookId)
    .flatMap(a=>{const span=offsets(a);return span?[{a,...span}]:[]})
    .sort((a,b)=>a.from-b.from);
  const group=new Set<Annotation>();
  let added=true;
  while(added){
    added=false;
    for(const entry of candidates){
      if(group.has(entry.a)||entry.from>=to||entry.to<=from)continue;
      group.add(entry.a);
      from=Math.min(from,entry.from);
      to=Math.max(to,entry.to);
      added=true;
    }
  }
  if(!group.size)return null;
  const [keep,...rest]=[...group].sort((a,b)=>a.createdAt-b.createdAt);
  const text=doc.body.textContent??'';
  let anchor=item.anchor;
  if(!markdown){
    const list=runs(doc.body);
    const start=list.find(run=>run.end>from),end=list.find(run=>run.end>=to);
    if(!start||!end)return null;
    const range=doc.createRange();
    range.setStart(start.node,from-start.start);
    range.setEnd(end.node,to-end.start);
    anchor=new CFI(range,base).toString();
  }
  const note=[...group].map(a=>a.note.trim()).concat(item.note.trim()).filter(Boolean).join('\n\n');
  return {item:{...item,id:keep.id,createdAt:keep.createdAt,anchor,quote:text.slice(from,to),note,
    textAnchor:markdown?textAnchorAt(text,from,to):undefined},removed:rest.map(a=>a.id)};
}
