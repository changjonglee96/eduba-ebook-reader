export type TocTarget={sectionHref:string;fragment:string;displayTarget:string};

// Each opened publication owns a fixed array of spine paths.
const spineIndexes=new WeakMap<readonly string[],Map<string,string>>();

function normalizedPath(url:URL){
  const path=url.pathname.replace(/^\/+/, '');
  try{return decodeURI(path)}catch{return path}
}

function spineIndex(hrefs:readonly string[]){
  const cached=spineIndexes.get(hrefs);
  if(cached)return cached;
  const index=new Map<string,string>();
  for(const href of hrefs){
    try{
      const path=normalizedPath(new URL(href,'https://folio.invalid/'));
      if(!index.has(path))index.set(path,href);
    }catch{continue}
  }
  spineIndexes.set(hrefs,index);
  return index;
}

export function resolveTocTarget(rawHref:string,navPath:string,spineHrefs:string[]):TocTarget|null{
  if(!rawHref||/^(?:[a-z]+:)?\/\//i.test(rawHref))return null;
  const base='https://folio.invalid/'+navPath.replace(/^\/+/, '');
  let url:URL;
  try{url=new URL(rawHref,base)}catch{return null}
  if(url.origin!=='https://folio.invalid')return null;
  const sectionHref=spineIndex(spineHrefs).get(normalizedPath(url));
  if(!sectionHref)return null;
  let fragment='';
  try{fragment=decodeURIComponent(url.hash.slice(1))}catch{fragment=url.hash.slice(1)}
  return {sectionHref,fragment,displayTarget:sectionHref+(fragment?'#'+fragment:'')};
}
