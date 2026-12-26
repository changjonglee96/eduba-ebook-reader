import type {Breaks} from './paperCache';
export const PAPER_WIDTH=794;
export const PAPER_HEIGHT=1123;

export type PaperPage={overflow:boolean;html:string;notes:string[];anchor:string;spine:number;ids:string[];text:string;chapter:string;tocHref?:string;printedLabel?:string;textOffset?:number};

function textBoundaries(element:Element){
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
  const points:{node:Text;offset:number}[]=[];
  while(walker.nextNode()){
    const node=walker.currentNode as Text;
    let lastOffset=0;
    // Break at words in space-delimited scripts and at characters in CJK text.
    for(const match of node.data.matchAll(/\s+|[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]|$/gu)){
      const offset=match.index+match[0].length;
      if(offset!==lastOffset)points.push({node,offset});
      lastOffset=offset;
    }
  }
  return points;
}

export function* paginatePaperSection({
  body,content,notes,lookup,spine,anchor,chapter,breaks={}
}:{
  body:HTMLElement;content:HTMLElement;notes:HTMLElement;
  breaks?:Breaks;lookup:Map<string,string>;spine:number;anchor:(block:number)=>string;chapter:string;
}):Generator<PaperPage|null>{
  const markdown=!!content.closest('.markdown-paper-stage');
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
    const splitHere=markdown&&content.hasChildNodes()&&source instanceof Element&&
      source.matches('p,blockquote,ol,ul')&&!source.querySelector('table,pre,figure,img,svg');
    if(!splitHere&&content.hasChildNodes()){
      const ready=finish();if(ready)yield ready;
      firstBlock=index;
      content.append(node);
      if(fits())continue;
      content.removeChild(node);
    }
    if(!(source instanceof Element)){content.append(node);continue}
    const points=textBoundaries(source);
    // Preserve tables and illustrations as a unit. The sheet can scroll internally
    // if a single indivisible block is taller than its printable area.
    if(points.length<2||source.matches('table,pre,svg,figure')){
      const ready=finish();if(ready)yield ready;
      firstBlock=index;
      content.append(node);
      continue;
    }
    const hints=breaks[index]??={};
    // The final range already includes the last text node and any trailing markup.
    if(markdown)points.pop();
    let start=-1;
    const slice=(end:number)=>{
      const range=document.createRange();
      range.selectNodeContents(source);
      if(start>=0)range.setStart(points[start].node,points[start].offset);
      if(end<points.length)range.setEnd(points[end].node,points[end].offset);
      const fragment=source.cloneNode(false) as Element;
      if(start>=0)fragment.removeAttribute('id');
      fragment.append(range.cloneContents());
      if(markdown&&start>=0&&source.matches('ol,ul')){
        const first=fragment.firstElementChild;
        const previous=points[start].node.parentElement?.closest('li');
        if(first&&previous){
          let item=previous;
          while(item.parentElement!==source&&item.parentElement?.closest('li')){
            item=item.parentElement.closest('li')!;
          }
          if(!first.textContent?.trim()&&!first.querySelector('img,br'))first.remove();
          else first.setAttribute('data-continuation','');
          if(source instanceof HTMLOListElement){
            const offset=Array.from(source.children).indexOf(item)+(first.parentElement?0:1);
            fragment.setAttribute('start',String(source.start+offset));
          }
        }
      }
      return fragment;
    };
    // Probe near the previous page size before bisecting. Cloning half of a
    // chapter for every sheet makes long, nested sections quadratic.
    let estimate=512;
    while(start<points.length){
      let low=start+1,high=points.length,best=start;
      const hint=hints[start];
      let middle=Math.min(high,start+estimate);
      if(Number.isInteger(hint)&&hint>start&&hint<=high){
        const candidate=slice(hint);
        content.append(candidate);
        const inside=fits();
        candidate.remove();
        if(inside){
          best=hint;
          low=hint+1;
          if(low<=high){
            const next=slice(low);
            content.append(next);
            if(!fits())high=hint;
            next.remove();
          }
        }else high=hint-1;
        middle=Math.floor((low+high)/2);
      }
      let probes=0;
      while(low<=high){
        const candidate=slice(middle);
        content.append(candidate);
        const inside=fits();
        const ratio=content.clientHeight/Math.max(1,content.scrollHeight);
        candidate.remove();
        probes++;
        if(inside){
          best=middle;
          low=middle+1;
          if(high===points.length){
            middle=Math.min(high,start+2*(middle-start));
            continue;
          }
        }else{
          high=middle-1;
          // Use measured overflow to narrow the initial interval, then bisect.
          if(probes<=2&&high>low){
            const guess=start+Math.floor((middle-start)*ratio);
            middle=Math.min(high,Math.max(low,guess));
            continue;
          }
        }
        middle=Math.floor((low+high)/2);
      }
      if(best===start&&content.hasChildNodes()){
        const ready=finish();if(ready)yield ready;
        firstBlock=index;
        continue;
      }
      const end=best>start?best:start+1;
      hints[start]=end;
      estimate=end-start;
      content.append(slice(end));
      start=end;
      if(end<points.length){
        const ready=finish();if(ready)yield ready;
        firstBlock=index;
      }
    }
  }
  const ready=finish();if(ready)yield ready;
}
