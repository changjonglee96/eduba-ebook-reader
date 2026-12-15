// Offsets always refer to the original UTF-16 text. Lowercasing can change its length.
export function literalQuery(query:string){
  return new RegExp(query.replace(/[.*+?^$()|[\]\\]/g,'\\$&'),'giu');
}

export function* textRuns(root:Element){
  const walker=root.ownerDocument.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  let block:Element|null=null,nodes:Text[]=[];
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const parent=node.parentElement;
    if(!parent||parent.closest('script,style,noscript,[hidden]'))continue;
    const next=parent.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,pre,div,section,figcaption');
    if(nodes.length&&block!==next){yield nodes;nodes=[]}
    block=next;nodes.push(node as Text);
  }
  if(nodes.length)yield nodes;
}

export function locate(nodes:Text[],start:number,end:number){
  const range=nodes[0].ownerDocument.createRange();
  let offset=0;
  for(const node of nodes){
    const limit=offset+node.length;
    if(offset<=start&&start<limit)range.setStart(node,start-offset);
    if(offset<end&&end<=limit){range.setEnd(node,end-offset);return range}
    offset=limit;
  }
  throw new RangeError('Invalid search offsets');
}

export function markText(nodes:Text[],start:number,end:number){
  let first:HTMLElement|undefined,offset=0;
  for(const node of nodes){
    const limit=offset+node.length;
    if(start<limit&&end>offset&&node.length){
      const selected=start>offset?node.splitText(start-offset):node;
      if(end<limit)selected.splitText(end-Math.max(offset,start));
      const mark=node.ownerDocument.createElement('mark');
      mark.className='folio-search-hit';
      selected.replaceWith(mark);mark.appendChild(selected);first??=mark;
    }
    if(limit>=end)break;
    offset=limit;
  }
  return first;
}
