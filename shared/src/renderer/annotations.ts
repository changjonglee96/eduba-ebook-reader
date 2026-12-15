import {annotationTextRange} from './textAnnotations';
import ePub from 'epubjs';
import type {Annotation} from '../shared/types';
const EpubCFI=(ePub as any).CFI;
// App replaces the per-book array on annotation changes. Closed books can be collected.
const bySection=new WeakMap<Annotation[],Map<number,Annotation[]>>();
export function sectionAnnotations(items:Annotation[],section:number):readonly Annotation[]{
  let index=bySection.get(items);
  if(!index){
    index=new Map();
    for(const annotation of items){
      try{
        const key=new EpubCFI(annotation.anchor).spinePos;
        if(!Number.isInteger(key)||key<0)continue;
        const group=index.get(key);
        if(group)group.push(annotation);else index.set(key,[annotation]);
      }catch{/* Ignore a malformed legacy anchor, preserving the original record. */}
    }
    bySection.set(items,index);
  }
  return index.get(section)??[];
}
export function syncEpubAnnotations(r:any,annotations:Annotation[],applied:Map<string,{anchor:string;color:string;note:string}>,verifyId?:string){
  let verified=!verifyId;
  for(const contents of r.getContents()){
    const registry=contents.window.CSS?.highlights;if(!registry)continue;
    for(const key of [...registry.keys()])if(key.startsWith('eduba-annotation-'))registry.delete(key);
    let style=contents.document.getElementById('eduba-annotation-styles');
    if(!style){style=contents.document.createElement('style');style.id='eduba-annotation-styles';contents.document.head.append(style)}
    const rules:string[]=[];
    sectionAnnotations(annotations,contents.sectionIndex).forEach((annotation,index)=>{try{
      const name='eduba-annotation-'+index;
      registry.set(name,new contents.window.Highlight(contents.range(annotation.anchor)));
      if(annotation.id===verifyId)verified=true;
      const color=/^#[0-9a-f]{6}$/i.test(annotation.color)?annotation.color:'#f1ce72';
      rules.push(annotation.note?`::highlight(${name}){background-color:transparent;color:inherit;text-decoration:underline;text-decoration-color:#b5423e;text-decoration-thickness:1.5px;text-underline-offset:3px}`:`::highlight(${name}){background-color:${color}77;color:inherit}`);
    }catch{}});
    style.textContent=rules.join('\n');
  }
  applied.clear();
  return verified;
}
export function paintTextAnnotations(host:HTMLElement,annotations:Annotation[]){
  host.querySelectorAll('mark[data-annotation]').forEach(el=>el.replaceWith(document.createTextNode(el.textContent||'')));
  host.normalize();
  // The quote is found in the block's whole text and may span several text nodes (bold, links, merged
  // highlights); every covered piece gets a mark with the same annotation id.
  for(const a of annotations){
    const target=annotationTextRange(host,a);if(!target)continue;const start=target.from,end=target.to;
    const nodes:Text[]=[];const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT);for(let node=walker.nextNode();node;node=walker.nextNode())nodes.push(node as Text);
    let offset=0;const pieces:{node:Text;from:number;to:number}[]=[];
    for(const node of nodes){const length=node.data.length;const from=Math.max(start,offset),to=Math.min(end,offset+length);if(to>from)pieces.push({node,from:from-offset,to:to-offset});offset+=length;if(offset>=end)break}
    for(const {node,from,to} of pieces.reverse()){
      if(to<node.data.length)node.splitText(to);const selected=from>0?node.splitText(from):node;
      const mark=document.createElement('mark');mark.dataset.annotation=a.id;mark.style.background=a.note?'transparent':a.color+'77';mark.style.color='inherit';mark.style.borderRadius='2px';
      if(a.note){mark.style.textDecoration='underline';mark.style.textDecorationColor='#b5423e';mark.style.textDecorationThickness='1.5px';mark.style.textUnderlineOffset='3px'}
      selected.parentNode?.replaceChild(mark,selected);mark.appendChild(selected);
    }
  }
  if(host.classList.contains('pdf-text-layer'))joinPdfMarks(host);
}

// PDF.js positions words independently. Fill short same-line spaces between
// parts of one annotation without changing the selectable text or its offsets.
function joinPdfMarks(layer:HTMLElement){
  layer.querySelectorAll('.pdf-mark-gap').forEach(el=>el.remove());
  const box=layer.getBoundingClientRect();
  const fills=document.createDocumentFragment();
  let previous:DOMRect|undefined,id:string|undefined;
  for(const mark of layer.querySelectorAll<HTMLElement>('mark[data-annotation]')){
    const r=mark.getBoundingClientRect();
    if(previous&&id===mark.dataset.annotation&&!mark.style.textDecoration){
      const x=Math.min(previous.right,r.right),y=Math.max(previous.top,r.top);
      const width=Math.max(previous.left,r.left)-x,height=Math.min(previous.bottom,r.bottom)-y;
      const line=Math.min(previous.height,r.height);
      if(width>0&&width<=line*1.15&&height>=line*.75){
        const fill=document.createElement('div');
        fill.className='pdf-mark-gap';
        fill.style.cssText=`position:absolute;pointer-events:none;left:${x-box.left}px;top:${y-box.top}px;width:${width}px;height:${height}px;background:${mark.style.backgroundColor}`;
        fills.append(fill);
      }
    }
    mark.style.borderRadius='0';
    previous=r;id=mark.dataset.annotation;
  }
  layer.append(fills);
}
