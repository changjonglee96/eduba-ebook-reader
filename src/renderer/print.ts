import {paperHeightMm} from '../shared/print';
import DOMPurify from 'dompurify';
import {renderMarkdown} from './markdown';
import {readerFontFaces,readerFontStackFor} from './fonts';
import {modeLayout} from '../shared/types';
// This dedicated, hidden document has no Reader state, animations or annotations.
const ready=(async()=>{
  const job=await window.reader.getPrintJob(),{content,settings,options}=job;document.title=job.title;
  const readerFontStack=readerFontStackFor(settings);
  const style=document.createElement('style');
  const typography=`font-family:${readerFontStack};font-size:${options.fontSize}pt;line-height:${modeLayout(settings).lineHeight};letter-spacing:${modeLayout(settings).letterSpacing}px;text-align:${modeLayout(settings).align};color:#27231e;overflow-wrap:anywhere;`;
  const contentCss=`*{box-sizing:border-box}p{margin:0 0 ${modeLayout(settings).paragraphSpacing}em}h1,h2,h3,h4{break-after:avoid}p,li{orphans:3;widows:3}img,svg{max-width:100%;max-height:${paperHeightMm[options.paperSize]-36}mm;object-fit:contain}pre{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%;width:100%}td,th{border:1px solid #c8c1b6;padding:6px}blockquote{border-left:2px solid #b4a590;padding-left:16px;margin-inline:0}a{color:inherit}script,iframe,form{display:none!important}`;
  style.textContent=`${readerFontFaces(settings)} @page{size:${options.paperSize};margin:18mm ${Math.max(12,Math.min(28,settings.layoutByMode[settings.mode].pageMargin*25.4/96))}mm}body{margin:0;${typography}}${contentCss}.print-chapter+.print-chapter{break-before:page}.print-txt{white-space:pre-wrap}.print-cover{height:${paperHeightMm[options.paperSize]-37}mm;break-after:page;display:flex;align-items:center;justify-content:center}.print-cover img{display:block;width:100%;height:100%;object-fit:contain}`;
  document.head.append(style);
  const resources:Promise<unknown>[]=[];
  function waitImage(image:HTMLImageElement){resources.push(image.decode().catch(()=>{throw new Error('PDF image could not be loaded')}))}
  if(job.cover){const cover=document.createElement('section');cover.className='print-cover';const image=document.createElement('img');image.src=job.cover;image.alt=job.title;cover.append(image);document.body.append(cover);waitImage(image)}
  if(content.format==='epub'){
    for(const chapter of content.documents){
      const clean=DOMPurify.sanitize(chapter.html,{WHOLE_DOCUMENT:true,ADD_TAGS:['link'],FORBID_TAGS:['script','iframe','object','embed','form','base','meta']});
      const doc=new DOMParser().parseFromString(clean,'text/html');const base=`eduba-edit://${content.id}/${chapter.id.split('/').map(encodeURIComponent).join('/')}`;
      for(const el of doc.querySelectorAll('[src],[href],[xlink\\:href]'))for(const attr of ['src','href','xlink:href']){const ref=el.getAttribute(attr);if(ref&&!ref.startsWith('#'))el.setAttribute(attr,new URL(ref,base).href)}
      for(const style of doc.querySelectorAll('style'))style.textContent=style.textContent?.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g,(_match,_quote,value)=>`url("${new URL(value,base).href}")`)||'';
      const section=document.createElement('section');section.className='print-chapter';const shadow=section.attachShadow({mode:'open'});
      for(const el of doc.head.querySelectorAll('style,link[rel="stylesheet"]')){const copy=document.importNode(el,true);if(copy instanceof HTMLLinkElement)resources.push(new Promise((resolve,reject)=>{copy.onload=resolve;copy.onerror=()=>reject(Error('PDF stylesheet could not be loaded'))}));shadow.append(copy)}
      const body=document.createElement('article');for(const attr of doc.body.attributes)if(!attr.name.startsWith('on'))body.setAttribute(attr.name,attr.value);
      body.append(...Array.from(doc.body.childNodes).map(node=>document.importNode(node,true)));shadow.append(body);
      const readerStyle=document.createElement('style');readerStyle.textContent=`:host{display:block;${typography}}article{margin:0;padding:0}article,article *{font-family:${readerFontStack}!important;color:inherit!important}article{font-size:${options.fontSize}pt!important;line-height:${modeLayout(settings).lineHeight}!important;background:transparent!important}article :is(p,div,span,li,blockquote,td,th,a){font-size:inherit!important}article h1{font-size:2em!important}article h2{font-size:1.5em!important}article h3{font-size:1.17em!important}article h4,article h5,article h6{font-size:1em!important}${contentCss}`;shadow.append(readerStyle);document.body.append(section);
      for(const image of shadow.querySelectorAll('img'))waitImage(image);
      for(const element of shadow.querySelectorAll('svg image')){const src=element.getAttribute('href')||element.getAttribute('xlink:href');if(src){const image=new Image();image.src=src;waitImage(image)}}
    }
  }else if(content.format==='md'){
    const article=document.createElement('article');article.innerHTML=renderMarkdown(content.source);
    // Imported text files have no managed resource directory. Keep the same
    // self-contained image policy as the Reader instead of reading arbitrary paths.
    for(const image of article.querySelectorAll('img'))if(!image.src.startsWith('data:'))image.replaceWith(document.createTextNode(image.alt||''));
    document.body.append(article);for(const image of article.querySelectorAll('img'))waitImage(image);
  }else{const article=document.createElement('article');article.className='print-txt';article.textContent=content.source;document.body.append(article)}
  await Promise.all(resources);await document.fonts.ready;await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  return true;
})();
Object.assign(window,{__edubaPrintReady:ready});
