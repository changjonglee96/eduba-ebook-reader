import {annotationTextRange} from './textAnnotations';
import ePub from 'epubjs';
import type {Annotation} from '../shared/types';
const EpubCFI=(ePub as any).CFI;
export function syncEpubAnnotations(r:any,annotations:Annotation[],applied:Map<string,{anchor:string;color:string;note:string}>,verifyId?:string){
  let verified=!verifyId;
  for(const contents of r.getContents()){
    const registry=contents.window.CSS?.highlights;if(!registry)continue;
    for(const key of [...registry.keys()])if(key.startsWith('eduba-annotation-'))registry.delete(key);
    let style=contents.document.getElementById('eduba-annotation-styles');
    if(!style){style=contents.document.createElement('style');style.id='eduba-annotation-styles';contents.document.head.append(style)}
    const rules:string[]=[];
    annotations.forEach((annotation,index)=>{try{
      if(new EpubCFI(annotation.anchor).spinePos!==contents.sectionIndex)return;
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
}
