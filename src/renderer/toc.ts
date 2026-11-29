export type TocTarget={sectionHref:string;fragment:string;displayTarget:string};

export function resolveTocTarget(rawHref:string,navPath:string,spineHrefs:string[]):TocTarget|null{
  if(!rawHref||/^(?:[a-z]+:)?\/\//i.test(rawHref))return null;
  const base='https://folio.invalid/'+navPath.replace(/^\/+/, '');
  let url:URL;
  try{url=new URL(rawHref,base)}catch{return null}
  if(url.origin!=='https://folio.invalid')return null;
  const path=decodeURI(url.pathname.replace(/^\/+/,''));
  const sectionHref=spineHrefs.find(href=>decodeURI(new URL(href,'https://folio.invalid/').pathname.replace(/^\/+/,''))===path);
  if(!sectionHref)return null;
  let fragment='';
  try{fragment=decodeURIComponent(url.hash.slice(1))}catch{fragment=url.hash.slice(1)}
  return {sectionHref,fragment,displayTarget:sectionHref+(fragment?'#'+fragment:'')};
}
