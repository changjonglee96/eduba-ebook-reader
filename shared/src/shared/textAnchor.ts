export interface TextAnchor {version:1;exact:string;prefix:string;suffix:string;offset:number}
export function isTextAnchor(value:unknown):value is TextAnchor{
  const a=value as Partial<TextAnchor>|null;
  return !!a&&a.version===1&&typeof a.exact==='string'&&!!a.exact&&typeof a.prefix==='string'&&typeof a.suffix==='string'&&Number.isFinite(a.offset)&&a.offset!>=0;
}
export function textAnchorAt(text:string,from:number,to:number):TextAnchor{return {version:1,exact:text.slice(from,to),prefix:text.slice(Math.max(0,from-32),from),suffix:text.slice(to,to+32),offset:from}}
export function resolveTextAnchor(text:string,anchor:unknown):number|null{
  if(!isTextAnchor(anchor))return null;
  const candidates:{at:number;score:number}[]=[];
  for(let at=text.indexOf(anchor.exact);at>=0;at=text.indexOf(anchor.exact,at+1)){
    let before=0,after=0;
    while(before<anchor.prefix.length&&at-before>0&&text[at-before-1]===anchor.prefix[anchor.prefix.length-before-1])before++;
    while(after<anchor.suffix.length&&text[at+anchor.exact.length+after]===anchor.suffix[after])after++;
    candidates.push({at,score:before+after});
  }
  candidates.sort((a,b)=>b.score-a.score||Math.abs(a.at-anchor.offset)-Math.abs(b.at-anchor.offset));
  const best=candidates[0];if(!best)return null;
  // An edit far from an ambiguous, context-free quote is not permission to mark
  // some unrelated occurrence. Keep its data rather than inventing a location.
  if(candidates.length>1&&!best.score&&Math.abs(best.at-anchor.offset)>32)return null;
  return best.at;
}
