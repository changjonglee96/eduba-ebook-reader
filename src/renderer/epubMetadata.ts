import ePub from 'epubjs';
import type {Book} from '../shared/types';
export type EpubDetails=Partial<Pick<Book,'title'|'author'|'cover'>>;
type CoverCandidate={data:string;width:number;height:number;score:number};

function text(value:unknown):string{
  if(Array.isArray(value))return value.map(text).filter(Boolean).join(', ');
  if(typeof value==='string')return value.replace(/\s+/g,' ').trim();
  if(value&&typeof value==='object'&&'value' in value)return text((value as {value:unknown}).value);
  return '';
}

async function imageAsCoverData(url:string):Promise<Omit<CoverCandidate,'score'>|null>{
  const image=new Image();
  image.src=url;
  try{await image.decode()}catch{return null}
  const width=image.naturalWidth,height=image.naturalHeight;
  if(!width||!height)return null;
  const scale=Math.min(560/width,800/height,1);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  const context=canvas.getContext('2d');
  if(!context)return null;
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(image,0,0,canvas.width,canvas.height);
  try{return {data:canvas.toDataURL('image/jpeg',.86),width,height}}catch{return null}
}

async function pageImageCover(book:any):Promise<string|undefined>{
  const sections=book.spine.spineItems.filter((section:any)=>section.linear).slice(0,2);
  const candidates:CoverCandidate[]=[];
  for(let sectionIndex=0;sectionIndex<sections.length;sectionIndex++){
    const section=sections[sectionIndex];
    try{
      const document=await section.load(book.load.bind(book)) as Document;
      const elements=Array.from(document.querySelectorAll('img[src],svg image[href],svg image[xlink\\:href]')) as Element[];
      for(const element of elements.slice(0,12)){
        const raw=element.getAttribute('src')||element.getAttribute('href')||element.getAttributeNS('http://www.w3.org/1999/xlink','href')||'';
        if(!raw||/^(?:data:|https?:|file:|blob:|\/\/)/i.test(raw))continue;
        let assetPath='';
        try{
          const resolved=new URL(raw,`https://folio.invalid/${String(section.href).replace(/^\/+/, '')}`);
          if(resolved.origin!=='https://folio.invalid')continue;
          assetPath=decodeURIComponent(resolved.pathname.replace(/^\/+/,''));
        }catch{continue}
        let resourceUrl='';
        try{resourceUrl=await book.resources.createUrl(assetPath)}catch{continue}
        const image=await imageAsCoverData(resourceUrl);
        if(resourceUrl.startsWith('blob:'))URL.revokeObjectURL(resourceUrl);
        if(!image||image.width<120||image.height<150)continue;
        const ratio=image.height/image.width;
        const parent=element.closest('[class],[id]');
        const name=`${element.getAttribute('alt')||''} ${element.getAttribute('class')||''} ${element.id||''} ${parent?.getAttribute('class')||''} ${parent?.id||''}`.toLowerCase();
        const aspectScore=ratio>=1.1&&ratio<=2.2?1.35:ratio>=.85?0.75:.18;
        const labelScore=/cover|jacket|front/i.test(name)?2:1;
        const sectionScore=sectionIndex===0?1.12:1;
        candidates.push({...image,score:Math.min(image.width*image.height,4_000_000)*aspectScore*labelScore*sectionScore});
      }
    }catch{}
    finally{try{section.unload()}catch{}}
  }
  candidates.sort((a,b)=>b.score-a.score);
  return candidates[0]?.data;
}

export async function extractEpubDetails(data:ArrayBuffer):Promise<EpubDetails>{
  const book=ePub(data);
  try{
    // ready exposes metadata before asynchronous CSS resource replacements finish.
    // Await opened as well before this short-lived metadata book can be destroyed.
    await Promise.all([book.ready,book.opened]);
    const metadata=book.packaging?.metadata||await book.loaded.metadata;
    const details:EpubDetails={};
    const title=text(metadata?.title);
    const author=text(metadata?.creator);
    if(title)details.title=title;
    if(author)details.author=author;
    try{
      const url=await book.coverUrl();
      if(url){
        const image=await imageAsCoverData(url);
        if(image)details.cover=image.data;
        if(url.startsWith('blob:'))URL.revokeObjectURL(url);
      }
    }catch{}
    if(!details.cover)details.cover=await pageImageCover(book);
    return details;
  }finally{try{book.destroy()}catch{}}
}
