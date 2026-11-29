export type PageLink={href:string;label:string};
export type PageMarker={href:string;label:string;cfi:string;spineIndex:number};

function localName(element:Element){return element.localName||element.tagName.split(':').pop()||''}

function epubType(element:Element){
  return element.getAttribute('epub:type')||element.getAttributeNS('http://www.idpf.org/2007/ops','type')||'';
}

export function epubNavPageList(document:Document):PageLink[]{
  const nav=Array.from(document.getElementsByTagName('*')).find(element=>localName(element)==='nav'&&epubType(element).split(/\s+/).includes('page-list'));
  if(!nav)return [];
  return Array.from(nav.getElementsByTagName('*')).filter(element=>localName(element)==='a').map(anchor=>({href:anchor.getAttribute('href')||'',label:(anchor.textContent||'').trim()})).filter(item=>item.href&&item.label);
}

export function ncxPageList(document:Document):PageLink[]{
  return Array.from(document.getElementsByTagName('*')).filter(element=>localName(element)==='pageTarget').map(target=>{
    const nodes=Array.from(target.getElementsByTagName('*'));
    const label=nodes.find(element=>localName(element)==='text'&&localName(element.parentElement||element)==='navLabel')?.textContent?.trim()||'';
    const content=nodes.find(element=>localName(element)==='content');
    return {href:content?.getAttribute('src')||'',label};
  }).filter(item=>item.href&&item.label);
}

export function pagebreakLabel(element:Element):string{
  return (element.getAttribute('title')||element.getAttribute('aria-label')||element.textContent||'').trim();
}

export function isPagebreak(element:Element):boolean{
  const types=epubType(element).split(/\s+/);
  return types.includes('pagebreak')||element.getAttribute('role')==='doc-pagebreak';
}

export function reliablePrintedTotal(markers:PageMarker[]):string|undefined{
  // Publisher maps can omit printed pages. Use the last mapped number,
  // provided the Arabic sequence does not reset (e.g. collected volumes).
  let last=0,total:string|undefined;
  for(const {label} of markers){
    // Roman-numbered sections can appear before or after Arabic pages.
    if(/^[ivxlcdm]+$/i.test(label))continue;
    if(!/^\d+$/.test(label))return undefined;
    const number=Number(label);
    if(!Number.isSafeInteger(number)||number<1||number<last)return undefined;
    last=number;total=label;
  }
  return total;
}

export function printedPageAt(cfi:string,markers:PageMarker[],compare:(a:string,b:string)=>number):PageMarker|undefined{
  if(!cfi||markers.length===0)return undefined;
  if(compare(markers[0].cfi,cfi)>0)return undefined;
  let low=0,high=markers.length-1,result:PageMarker|undefined;
  while(low<=high){
    const middle=(low+high)>>1;
    if(compare(markers[middle].cfi,cfi)<=0){result=markers[middle];low=middle+1}else high=middle-1;
  }
  return result;
}
