import {DOMParser} from '@xmldom/xmldom';
import type {EditSession} from './editor';

const elements=(doc:any,name:string):any[]=>Array.from(doc.getElementsByTagName('*')).filter((el:any)=>el.localName===name);
const resourcePath=(base:string,ref:string)=>{
  const url=new URL(ref,'https://epub.invalid/'+base);
  return url.origin==='https://epub.invalid'?decodeURIComponent(url.pathname.slice(1)):null;
};
/** Print-only cover resolution; editing sessions and original archives stay unchanged. */
export async function pdfCover(session:EditSession):Promise<string|undefined>{
  if(session.format!=='epub')return;
  const read=async(name:string)=>{const bytes=await session.resource(name);return bytes?new DOMParser().parseFromString(bytes.toString('utf8'),'application/xhtml+xml'):null};
  try{
    const container=await read('META-INF/container.xml');if(!container)return;
    const opf=elements(container,'rootfile')[0]?.getAttribute('full-path');if(!opf)return;
    const pkg=await read(opf);if(!pkg)return;
    const items=elements(pkg,'item'),meta=elements(pkg,'meta').find(el=>el.getAttribute('name')==='cover');
    const item=items.find(el=>(el.getAttribute('properties')||'').split(/\s+/).includes('cover-image'))||items.find(el=>meta&&el.getAttribute('id')===meta.getAttribute('content'));
    let cover=item&&resourcePath(opf,item.getAttribute('href'));
    if(!cover){
      const guide=elements(pkg,'reference').find(el=>(el.getAttribute('type')||'').split(/\s+/).includes('cover'));
      const page=guide&&resourcePath(opf,guide.getAttribute('href'));
      const doc=page&&await read(page);const image=doc&&(elements(doc,'img')[0]||elements(doc,'image')[0]);
      if(image)cover=resourcePath(page,image.getAttribute('src')||image.getAttribute('href')||image.getAttribute('xlink:href'));
    }
    if(!cover||!await session.resource(cover))return;
    // Already printed as an XHTML image or SVG image: do not insert it twice.
    for(const chapter of session.info().documents){const doc=new DOMParser().parseFromString(chapter.html,'application/xhtml+xml');for(const image of [...elements(doc,'img'),...elements(doc,'image')]){const ref=image.getAttribute('src')||image.getAttribute('href')||image.getAttribute('xlink:href');if(ref&&resourcePath(chapter.id,ref)===cover)return}}
    return `eduba-edit://${session.id}/${cover.split('/').map(encodeURIComponent).join('/')}`;
  }catch{return undefined}
}
