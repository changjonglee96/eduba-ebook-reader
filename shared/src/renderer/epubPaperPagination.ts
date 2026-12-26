export const PAPER_WIDTH=794;
export const PAPER_HEIGHT=1123;

export type PaperPage={overflow:boolean;html:string;notes:string[];anchor:string;spine:number;ids:string[];text:string;chapter:string;tocHref?:string;printedLabel?:string;textOffset?:number};

function textBoundaries(element:Element){
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  const points:{node:Text;offset:number}[]=[];
  while(walker.nextNode()){
    const node=walker.currentNode as Text;
    // Break at words in space-delimited scripts and at characters in CJK text.
    for(const match of node.data.matchAll(/\s+|[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]|$/gu)){
      const offset=match.index+match[0].length;
      if(offset)points.push({node,offset});
    }
  }
  return points;
}

export function* paginatePaperSection({
  body,content,notes,lookup,spine,anchor,chapter
}:{
  body:HTMLElement;content:HTMLElement;notes:HTMLElement;
  lookup:Map<string,string>;spine:number;anchor:(block:number)=>string;chapter:string;
}):Generator<PaperPage|null>{
  let checkpoint=performance.now();
  let firstBlock=0;
  let previousNotes:string[]=[];
  function updateNotes(){
    if(!lookup.size)return [];
    const keys=new Set(Array.from(content.querySelectorAll<HTMLElement>('[data-paper-note]'),element=>element.dataset.paperNote!));
    const entries=Array.from(keys,key=>lookup.get(key)).filter((note):note is string=>!!note);
    if(entries.length===previousNotes.length&&entries.every((note,i)=>note===previousNotes[i]))return entries;
    previousNotes=entries;
    notes.innerHTML=entries.map(note=>'<div>'+note+'</div>').join('');
    notes.hidden=!entries.length;
    return entries;
  }
  function fits(){
    updateNotes();
    return content.scrollHeight<=content.clientHeight+1;
  }
  function finish(){
    if(!content.hasChildNodes())return;
    const entries=updateNotes();
    const page={overflow:content.scrollHeight>content.clientHeight+1,html:content.innerHTML,notes:entries,anchor:anchor(firstBlock),spine,chapter,
      ids:Array.from(content.querySelectorAll('[id]'),node=>node.id),text:content.textContent||''};
    content.replaceChildren();previousNotes=[];notes.replaceChildren();notes.hidden=true;
    return page;
  }
  for(const [index,source] of Array.from(body.childNodes).entries()){
    if(performance.now()-checkpoint>8){yield null;checkpoint=performance.now()}
    if(source instanceof Element&&source.hasAttribute('hidden'))continue;
    if(source.nodeType===Node.TEXT_NODE&&!source.textContent?.trim())continue;
    const node=source.cloneNode(true);
    if(!content.hasChildNodes())firstBlock=index;
    content.append(node);
    if(fits())continue;
    content.removeChild(node);
    const ready=finish();if(ready)yield ready;
    firstBlock=index;
    content.append(node);
    if(fits()||!(source instanceof Element))continue;
    content.removeChild(node);
    const points=textBoundaries(source);
    // Preserve tables and illustrations as a unit. The sheet can scroll internally
    // if a single indivisible block is taller than its printable area.
    if(points.length<2||source.matches('table,pre,svg,figure')){content.append(node);continue}
    let start=-1;
    const slice=(end:number)=>{
      const range=document.createRange();
      range.selectNodeContents(source);
      if(start>=0)range.setStart(points[start].node,points[start].offset);
      if(end<points.length)range.setEnd(points[end].node,points[end].offset);
      const fragment=source.cloneNode(false) as Element;
      if(start>=0)fragment.removeAttribute('id');
      fragment.append(range.cloneContents());
      return fragment;
    };
    // Probe near the previous page size before bisecting. Cloning half of a
    // chapter for every sheet makes long, nested sections quadratic.
    let estimate=512;
    while(start<points.length){
      let low=start+1,high=points.length,best=start;
      let middle=Math.min(high,start+estimate);
      while(low<=high){
        const candidate=slice(middle);
        content.append(candidate);
        const inside=fits();
        candidate.remove();
        if(inside){
          best=middle;
          low=middle+1;
          if(high===points.length){
            middle=Math.min(high,start+2*(middle-start));
            continue;
          }
        }else high=middle-1;
        middle=Math.floor((low+high)/2);
      }
      const end=best>start?best:start+1;
      estimate=end-start;
      content.append(slice(end));
      start=end;
      if(end<points.length){const ready=finish();if(ready)yield ready}
    }
  }
  const ready=finish();if(ready)yield ready;
}
