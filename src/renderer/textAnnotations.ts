import type {Annotation} from '../shared/types';
import {isTextAnchor,resolveTextAnchor,textAnchorAt} from '../shared/textAnchor';

export function captureTextAnchor(root:HTMLElement,range:Range,quote:string){
  const before=range.cloneRange();before.selectNodeContents(root);before.setEnd(range.startContainer,range.startOffset);
  const start=before.toString().length+Math.max(0,range.toString().indexOf(quote));
  return textAnchorAt(root.textContent||'',start,start+quote.length);
}
export function annotationTextRange(root:HTMLElement,annotation:Annotation):{from:number;to:number}|null{
  if(isTextAnchor(annotation.textAnchor)){
    const from=resolveTextAnchor(root.textContent||'',annotation.textAnchor);
    return from===null?null:{from,to:from+annotation.textAnchor.exact.length};
  }
  // Old annotations retain their original block-index + quote interpretation.
  const block=root.querySelectorAll('p,h1,h2,h3,h4,li,blockquote')[Number(annotation.anchor)];
  const local=block?.textContent?.indexOf(annotation.quote)??-1;if(!block||local<0)return null;
  const before=root.ownerDocument.createRange();before.selectNodeContents(root);before.setEndBefore(block);
  const from=before.toString().length+local;return {from,to:from+annotation.quote.length};
}
