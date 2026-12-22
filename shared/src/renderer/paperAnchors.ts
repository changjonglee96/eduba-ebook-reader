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

export function paintSheets(pages:PaperPage[],originals:PaperOriginal[],annotations:Annotation[]){
  const ranges=new Map<number,{start:number;end:number;item:Annotation}[]>();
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
  return pages.map(page=>{
    const group=ranges.get(page.spine);
    if(!group)return page;
    const body=document.createElement('div');
    body.innerHTML=page.html;
    for(const span of body.querySelectorAll<HTMLElement>('[data-paper-offset]')){
      const offset=Number(span.dataset.paperOffset);
      const text=span.textContent||'';
      let cursor=0;
      for(const {item,start,end} of group.sort((a,b)=>a.start-b.start)){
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
  });
}
