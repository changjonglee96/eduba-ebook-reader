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
    return content.clientHeight>0&&content.scrollHeight<=content.clientHeight+1;
  }
  function* finish():Generator<PaperPage>{
    if(!content.hasChildNodes())return;
    const entries=updateNotes();
    const page={overflow:content.scrollHeight>content.clientHeight+1,html:content.innerHTML,notes:entries,anchor:anchor(firstBlock),spine,chapter,
      ids:Array.from(content.querySelectorAll('[id]'),node=>node.id),text:content.textContent||''};
    try{
      yield* withNotes(page,entries);
    }finally{
      content.replaceChildren();previousNotes=[];notes.replaceChildren();notes.hidden=true;
    }
  }
  function* withNotes(page:PaperPage,entries:string[]):Generator<PaperPage>{
    // Only an indivisible reference with an exceptionally long note needs
    // continuation sheets. Normal notes already displace the body via flex.
    if(entries.length&&(page.overflow||!content.clientHeight)){
      notes.hidden=true;
      const height=content.clientHeight;
      const reserved=Math.min(height,content.scrollHeight);
      notes.hidden=false;
      const gap=parseFloat(getComputedStyle(notes).marginTop)||0;
      const pending=Array.from(notes.children);
      notes.replaceChildren();
      let sheet=page;
      let available=height-reserved-gap;
      while(pending.length){
        const row=pending[0];
        notes.append(row);
        if(notes.offsetHeight<=available){pending.shift();continue}
        const body=row.lastElementChild!;
        const rest=splitNote(body,()=>notes.offsetHeight<=available);
        if(rest){
          const next=row.cloneNode(false) as Element;
          next.append(row.firstElementChild!.cloneNode(true),rest);
          pending[0]=next;
        }else if(sheet===page||notes.childElementCount>1)row.remove();
        else pending.shift(); // Ensure progress even for an indivisible object.
        sheet.notes=Array.from(notes.children,node=>node.innerHTML);
        if(sheet===page){
          notes.hidden=!sheet.notes.length;
          sheet.overflow=content.scrollHeight>content.clientHeight+1;
          notes.hidden=false;
        }
        yield sheet;
        notes.replaceChildren();
        available=height-gap;
        sheet={...page,html:'',text:'',ids:[],notes:[],overflow:false};
      }
      if(notes.childElementCount){
        sheet.notes=Array.from(notes.children,node=>node.innerHTML);
        yield sheet;
      }
    }else yield page;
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
      yield* finish();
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
      yield* finish();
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
      // A range starting at the end of a reference retains an empty wrapper.
      // It must not bring the entire footnote onto the following sheet again.
      if(start>=0&&lookup.size){
        for(const mark of fragment.querySelectorAll('[data-paper-note]')){
          if(!mark.textContent&&!mark.childElementCount)mark.remove();
        }
      }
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
        yield* finish();
        firstBlock=index;
        continue;
      }
      const end=best>start?best:start+1;
      hints[start]=end;
      estimate=end-start;
      content.append(slice(end));
      start=end;
      if(end<points.length){
        yield* finish();
        firstBlock=index;
      }
    }
  }
  yield* finish();
}

// Keep inline formatting and split only at grapheme boundaries.
function splitNote(body:Element,fits:()=>boolean){
  const original=body.cloneNode(true) as Element;
  const walker=document.createTreeWalker(original,NodeFilter.SHOW_TEXT);
  const boundaries:{node:Node;offset:number}[]=[];
  const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
  while(walker.nextNode()){
    const node=walker.currentNode as Text;
    for(const {index,segment} of segmenter.segment(node.data)){
      boundaries.push({node,offset:index+segment.length});
    }
  }
  const range=document.createRange();
  range.selectNodeContents(original);
  function prefix(i:number){
    const {node,offset}=boundaries[i];
    range.setEnd(node,offset);
    body.replaceChildren(range.cloneContents());
  }
  let low=0,high=boundaries.length-2;
  while(low<=high){
    const mid=Math.floor((low+high)/2);
    prefix(mid);
    if(fits())low=mid+1;
    else high=mid-1;
  }
  if(high<0){body.replaceChildren(...original.childNodes);return}
  prefix(high);
  range.collapse(false);
  range.setEnd(original,original.childNodes.length);
  const rest=original.cloneNode(false) as Element;
  rest.append(range.cloneContents());
  return rest;
}
