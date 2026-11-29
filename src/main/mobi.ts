import JSZip from 'jszip';

// Built-in MOBI (Mobipocket 6 / the MOBI 6 part of a combo file) to EPUB 3 conversion.
// Supports PalmDOC and HUFF/CDIC compression, EXTH metadata, filepos links, embedded
// images and covers. DRM-protected and KF8-only (AZW3-style) books are rejected.

export class MobiError extends Error{constructor(readonly reason:'invalid'|'drm'|'kf8'){super('MOBI '+reason)}}

const u16=(b:Uint8Array,o:number)=>(b[o]<<8|b[o+1])>>>0;
const u32=(b:Uint8Array,o:number)=>(b[o]*0x1000000+(b[o+1]<<16|b[o+2]<<8|b[o+3]))>>>0;
const ascii=(b:Uint8Array,o:number,n:number)=>String.fromCharCode(...b.subarray(o,o+n));

function palmdoc(input:Uint8Array){
  const out:number[]=[];
  for(let i=0;i<input.length;){
    const c=input[i++];
    if(c>=1&&c<=8){for(let k=0;k<c&&i<input.length;k++)out.push(input[i++])}
    else if(c<0x80)out.push(c);
    else if(c>=0xc0)out.push(32,c^0x80);
    else if(i<input.length){
      const pair=c<<8|input[i++],distance=pair>>3&0x7ff,length=(pair&7)+3;
      if(distance>out.length)throw new MobiError('invalid');
      for(let k=0;k<length;k++)out.push(out[out.length-distance]);
    }
  }
  return Uint8Array.from(out);
}

class Huffcdic{
  private dict1:{length:number;term:boolean;max:number}[]=[];
  private min:number[]=[0];private max:number[]=[0];
  private dictionary:({bytes:Uint8Array;done:boolean}|null)[]=[];
  constructor(huff:Uint8Array,cdics:Uint8Array[]){
    if(ascii(huff,0,4)!=='HUFF')throw new MobiError('invalid');
    const off1=u32(huff,8),off2=u32(huff,12);
    for(let i=0;i<256;i++){
      const v=u32(huff,off1+i*4),length=v&0x1f,term=!!(v&0x80);let max=Math.floor(v/256);
      if(!length)throw new MobiError('invalid');
      if(length<=8)max=(max+1)*2**(32-length)-1;
      this.dict1.push({length,term,max});
    }
    for(let length=1;length<=32;length++){
      this.min.push(u32(huff,off2+(length-1)*8)*2**(32-length));
      this.max.push((u32(huff,off2+(length-1)*8+4)+1)*2**(32-length)-1);
    }
    for(const cdic of cdics){
      if(ascii(cdic,0,4)!=='CDIC')throw new MobiError('invalid');
      const phrases=u32(cdic,8),bits=u32(cdic,12),count=Math.min(2**bits,phrases-this.dictionary.length);
      for(let i=0;i<count;i++){
        const offset=u16(cdic,16+i*2),header=u16(cdic,16+offset);
        this.dictionary.push({bytes:cdic.subarray(18+offset,18+offset+(header&0x7fff)),done:!!(header&0x8000)});
      }
    }
  }
  unpack(input:Uint8Array,depth=0):Uint8Array{
    if(depth>32)throw new MobiError('invalid');
    const data=new Uint8Array(input.length+8);data.set(input);
    const parts:Uint8Array[]=[];let total=0,bit=0;const bits=input.length*8;
    for(;;){
      const byte=bit>>3,shift=bit&7;
      let code=u32(data,byte);if(shift)code=((code<<shift)>>>0|data[byte+4]>>(8-shift))>>>0;
      let {length,term,max}=this.dict1[code>>>24];
      if(!term){while(length<32&&code<this.min[length])length++;max=this.max[length]}
      bit+=length;if(bit>bits)break;
      const index=Math.floor((max-code)/2**(32-length)),entry=this.dictionary[index];
      if(!entry)throw new MobiError('invalid');
      if(!entry.done){this.dictionary[index]=null;entry.bytes=this.unpack(entry.bytes,depth+1);entry.done=true;this.dictionary[index]=entry}
      parts.push(entry.bytes);total+=entry.bytes.length;
    }
    const out=new Uint8Array(total);let at=0;for(const part of parts){out.set(part,at);at+=part.length}return out;
  }
}

function trailingSize(record:Uint8Array,flags:number){
  let size=0;
  for(let test=flags>>1;test;test>>=1){
    if(!(test&1))continue;
    let value=0,shift=0,end=record.length-size;
    while(end>0){const v=record[--end];value|=(v&0x7f)<<shift;shift+=7;if(v&0x80||shift>=28)break}
    size+=value;
  }
  if(flags&1&&record.length>size)size+=(record[record.length-size-1]&3)+1;
  return Math.min(size,record.length);
}

function imageType(bytes:Uint8Array){
  if(bytes[0]===0xff&&bytes[1]===0xd8)return {ext:'jpg',mime:'image/jpeg'};
  if(bytes[0]===0x89&&ascii(bytes,1,3)==='PNG')return {ext:'png',mime:'image/png'};
  if(ascii(bytes,0,4)==='GIF8')return {ext:'gif',mime:'image/gif'};
  if(ascii(bytes,0,2)==='BM')return {ext:'bmp',mime:'image/bmp'};
  return null;
}

const escapeXml=(text:string)=>text.replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]!));

export function readMobi(bytes:Uint8Array){
  if(bytes.length<78||ascii(bytes,60,8)!=='BOOKMOBI')throw new MobiError('invalid');
  const count=u16(bytes,76),offsets:number[]=[];
  for(let i=0;i<count;i++)offsets.push(u32(bytes,78+i*8));
  offsets.push(bytes.length);
  const record=(i:number)=>{if(i<0||i>=count||offsets[i]>offsets[i+1]||offsets[i+1]>bytes.length)throw new MobiError('invalid');return bytes.subarray(offsets[i],offsets[i+1])};
  const r0=record(0);
  if(ascii(r0,16,4)!=='MOBI')throw new MobiError('invalid');
  const compression=u16(r0,0),textLength=u32(r0,4),textRecords=u16(r0,8),encryption=u16(r0,12);
  if(encryption)throw new MobiError('drm');
  const headerLength=u32(r0,20),encoding=u32(r0,28),version=u32(r0,36);
  const firstImage=u32(r0,108),huffOffset=u32(r0,112),huffCount=u32(r0,116),exthFlags=u32(r0,128);
  const extraFlags=headerLength>=0xe4?u16(r0,0xf2):0;
  const decoder=new TextDecoder(encoding===65001?'utf-8':'windows-1252');
  const exth=new Map<number,Uint8Array[]>();
  if(exthFlags&0x40&&ascii(r0,16+headerLength,4)==='EXTH'){
    const base=16+headerLength,items=u32(r0,base+8);let at=base+12;
    for(let i=0;i<items&&at+8<=r0.length;i++){const type=u32(r0,at),size=u32(r0,at+4);if(size<8)break;exth.set(type,[...(exth.get(type)||[]),r0.subarray(at+8,at+size)]);at+=size}
  }
  // Combo files start with a MOBI 6 header (KF8 follows); a version 8 first header is KF8-only.
  if(version>=8)throw new MobiError('kf8');
  const text=(type:number)=>exth.get(type)?.map(v=>decoder.decode(v).trim()).filter(Boolean)||[];
  const nameOffset=u32(r0,84),nameLength=u32(r0,88);
  const title=text(503)[0]||decoder.decode(r0.subarray(nameOffset,nameOffset+nameLength)).trim()||'';
  const author=text(100).join(', ');
  const language=text(524)[0]||'';
  let unpack:(data:Uint8Array)=>Uint8Array;
  if(compression===1)unpack=data=>data;
  else if(compression===2)unpack=palmdoc;
  else if(compression===17480){const huff=new Huffcdic(record(huffOffset),Array.from({length:Math.max(0,huffCount-1)},(_,i)=>record(huffOffset+1+i)));unpack=data=>huff.unpack(data)}
  else throw new MobiError('invalid');
  const chunks:Uint8Array[]=[];let length=0;
  for(let i=1;i<=textRecords;i++){const raw=record(i),chunk=unpack(raw.subarray(0,raw.length-trailingSize(raw,extraFlags)));chunks.push(chunk);length+=chunk.length}
  const raw=new Uint8Array(length);let at=0;for(const chunk of chunks){raw.set(chunk,at);at+=chunk.length}
  const images=new Map<number,{bytes:Uint8Array;ext:string;mime:string}>();
  if(firstImage>0&&firstImage<count)for(let i=firstImage;i<count;i++){const data=record(i),type=imageType(data);if(type)images.set(i-firstImage+1,{bytes:data,...type})}
  const coverOffset=exth.get(201)?.[0];const cover=coverOffset&&coverOffset.length>=4?u32(coverOffset,0)+1:undefined;
  return {title,author,language,raw:raw.subarray(0,Math.min(textLength||raw.length,raw.length)),decoder,images,cover:cover&&images.has(cover)?cover:undefined};
}

// MOBI markup is loose HTML. This tokenizer emits well-formed XHTML with the parts of the
// HTML tree-building rules that matter for books: void elements, implied </p> before blocks,
// sibling-closing list items/cells, and stray or misnested end tags.
const VOID=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const CLOSES_P=new Set(['address','article','aside','blockquote','center','dd','div','dl','dt','figure','footer','form','h1','h2','h3','h4','h5','h6','header','hr','li','ol','p','pre','section','table','ul']);
const SIBLINGS:Record<string,string[]>={li:['li'],dt:['dt','dd'],dd:['dt','dd'],tr:['tr','td','th'],td:['td','th'],th:['td','th'],option:['option']};
const SCOPE=new Set(['ul','ol','dl','table','tbody','thead','tfoot','select','blockquote','div']);
const ENTITIES:Record<string,number>={nbsp:160,iexcl:161,cent:162,pound:163,yen:165,sect:167,copy:169,laquo:171,reg:174,deg:176,plusmn:177,sup2:178,sup3:179,micro:181,para:182,middot:183,raquo:187,frac14:188,frac12:189,frac34:190,iquest:191,times:215,divide:247,ndash:8211,mdash:8212,lsquo:8216,rsquo:8217,sbquo:8218,ldquo:8220,rdquo:8221,bdquo:8222,dagger:8224,Dagger:8225,bull:8226,hellip:8230,prime:8242,Prime:8243,lsaquo:8249,rsaquo:8250,euro:8364,trade:8482,larr:8592,rarr:8594,shy:173,ensp:8194,emsp:8195,thinsp:8201,zwnj:8204,zwj:8205,lrm:8206,rlm:8207};
function decodeEntities(text:string){return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi,(all,name:string)=>{const code=name[0]==='#'?parseInt(name[1]==='x'||name[1]==='X'?name.slice(2):name.slice(1),name[1]==='x'||name[1]==='X'?16:10):({amp:38,lt:60,gt:62,quot:34,apos:39} as Record<string,number>)[name]??ENTITIES[name];return code&&code<0x110000?String.fromCodePoint(code):all})}
function escapeText(text:string){return decodeEntities(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]!))}
function toXhtml(html:string,visit:(tag:string,attrs:Record<string,string>)=>boolean){
  const out:string[]=[],stack:string[]=[];
  const close=(until:number)=>{while(stack.length>until)out.push(`</${stack.pop()}>`)};
  const source=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi,'').replace(/<!DOCTYPE[^>]*>|<\?[^>]*>/gi,'');
  const token=/<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+|<)/g;
  for(let match;(match=token.exec(source));){
    if(match[4]!==undefined){out.push(escapeText(match[4]));continue}
    const tag=match[2].toLowerCase();if(tag.includes(':')||['html','head','body','title','guide','reference','font'].includes(tag))continue;
    if(match[1]){
      if(VOID.has(tag)){if(tag==='br')out.push('<br/>');continue} // browsers treat </br> as <br>
      const at=stack.lastIndexOf(tag);if(at>=0)close(at);continue;
    }
    const attrs:Record<string,string>={};
    for(const a of match[3].matchAll(/([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)){const name=a[1].toLowerCase();if(/^on/.test(name)||!/^[a-z_][\w.-]*$/.test(name)||name in attrs)continue;attrs[name]=decodeEntities(a[2]??a[3]??a[4]??'')}
    if(CLOSES_P.has(tag)){const p=stack.lastIndexOf('p');if(p>=0&&!stack.slice(p+1).some(t=>SCOPE.has(t)))close(p)}
    const siblings=SIBLINGS[tag];if(siblings){for(let i=stack.length-1;i>=0&&!SCOPE.has(stack[i]);i--)if(siblings.includes(stack[i])){close(i);break}}
    if(!visit(tag,attrs))continue;
    const rendered=Object.entries(attrs).map(([k,v])=>` ${k}="${escapeXml(v)}"`).join('');
    if(VOID.has(tag))out.push(`<${tag}${rendered}/>`);else{out.push(`<${tag}${rendered}>`);stack.push(tag)}
  }
  close(0);return out.join('');
}

// Long sections (MOBI files often have no page breaks) are split at top-level element
// boundaries so the EPUB engine never lays out one huge document.
function splitXhtml(xhtml:string,limit=60000){
  if(xhtml.length<=limit)return [xhtml];
  const parts:string[]=[];let depth=0,start=0;
  for(const match of xhtml.matchAll(/<(\/?)[a-z][^>]*?(\/?)>/g)){
    if(match[2])continue;depth+=match[1]?-1:1;
    const end=match.index!+match[0].length;
    if(depth===0&&end-start>=limit){parts.push(xhtml.slice(start,end));start=end}
  }
  if(start<xhtml.length)parts.push(xhtml.slice(start));
  return parts.filter(part=>/\S/.test(part));
}

export async function mobiToEpub(bytes:Uint8Array,fallbackTitle:string){
  const mobi=readMobi(bytes);
  // filepos links address byte offsets in the decompressed text; anchor them before decoding.
  let latin=Array.from(mobi.raw,b=>String.fromCharCode(b)).join('');
  const targets=new Set<number>();for(const match of latin.matchAll(/filepos\s*=\s*["']?0*(\d+)/gi))targets.add(Number(match[1]));
  for(const target of [...targets].filter(t=>t<latin.length).sort((a,b)=>b-a)){
    let at=target;const open=latin.lastIndexOf('<',at),close=latin.lastIndexOf('>',at-1);if(open>close)at=open;
    latin=latin.slice(0,at)+`<a id="filepos${target}"></a>`+latin.slice(at);
  }
  let html=mobi.decoder.decode(Uint8Array.from(latin,c=>c.charCodeAt(0)));
  html=html.replace(/^[\s\S]*?<body[^>]*>/i,'').replace(/<\/body>[\s\S]*$/i,'');
  const sections=html.split(/<mbp:pagebreak\s*\/?>/i).map(part=>part.replace(/<\/?mbp:[^>]*>/gi,'')).filter(part=>/\S/.test(part.replace(/<[^>]*>/g,''))||/<img/i.test(part));
  if(!sections.length)sections.push('<p></p>');
  const usedImages=new Set<number>();
  const bodies=sections.flatMap(section=>splitXhtml(toXhtml(section,(tag,attrs)=>{
    if('filepos' in attrs){attrs.href='#filepos'+Number(attrs.filepos);delete attrs.filepos}
    if(tag==='img'){
      const rec=Number(attrs.recindex||attrs.hirecindex||attrs.lorecindex);delete attrs.recindex;delete attrs.hirecindex;delete attrs.lorecindex;
      const image=mobi.images.get(rec);if(!image)return false;
      usedImages.add(rec);attrs.src=`../images/image${rec}.${image.ext}`;attrs.alt??='';
    }
    return true;
  })));
  const ids=new Map<string,string>();let headingId=0;
  const files=bodies.map((source,index)=>{
    const name=`text/part${String(index+1).padStart(4,'0')}.xhtml`,headings:{id:string;label:string;level:number}[]=[];
    const body=source.replace(/<h([1-3])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/g,(all,level,attrs:string,inner:string)=>{
      const label=decodeEntities(inner.replace(/<[^>]*>/g,'')).trim().replace(/\s+/g,' ');if(!label)return all;
      let id=attrs.match(/\sid="([^"]*)"/)?.[1];if(!id){id=`heading-${++headingId}`;attrs+=` id="${id}"`}
      headings.push({id,label,level:Number(level)});return `<h${level}${attrs}>${inner}</h${level}>`;
    });
    for(const match of body.matchAll(/\sid="([^"]*)"/g))if(!ids.has(match[1]))ids.set(match[1],name);
    return {name,body,headings};
  });
  for(const file of files)file.body=file.body.replace(/href="#([^"]+)"/g,(all,id)=>{const target=ids.get(id);return target&&target!==file.name?`href="${target.slice(5)}#${id}"`:all});
  const title=mobi.title||fallbackTitle,language=mobi.language||'und';
  const zip=new JSZip();zip.file('mimetype','application/epub+zip',{compression:'STORE'});
  zip.file('META-INF/container.xml','<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const page=(body:string,heading=title)=>`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}"><head><meta charset="utf-8"/><title>${escapeXml(heading)}</title></head><body>${body}</body></html>`;
  for(const file of files)zip.file('OEBPS/'+file.name,page(file.body));
  const manifest:string[]=[],spine:string[]=[];
  if(mobi.cover){usedImages.add(mobi.cover);zip.file('OEBPS/text/cover.xhtml',page(`<div style="text-align:center"><img src="../images/image${mobi.cover}.${mobi.images.get(mobi.cover)!.ext}" alt="" style="max-width:100%;max-height:100vh"/></div>`));manifest.push('<item id="cover-page" href="text/cover.xhtml" media-type="application/xhtml+xml"/>');spine.push('<itemref idref="cover-page" linear="no"/>')}
  for(const rec of usedImages){const image=mobi.images.get(rec)!;zip.file(`OEBPS/images/image${rec}.${image.ext}`,image.bytes);manifest.push(`<item id="${rec===mobi.cover?'cover-image':'image'+rec}" href="images/image${rec}.${image.ext}" media-type="${image.mime}"${rec===mobi.cover?' properties="cover-image"':''}/>`)}
  files.forEach((file,i)=>{manifest.push(`<item id="part${i+1}" href="${file.name}" media-type="application/xhtml+xml"/>`);spine.push(`<itemref idref="part${i+1}"/>`)});
  // Navigation comes from headings; books without headings get one entry per section.
  const entries=files.flatMap((file,i)=>file.headings.length?file.headings.map(h=>({href:`${file.name.slice(5)}#${h.id}`,label:h.label})):[{href:file.name.slice(5),label:files.length>1?`${title} ${i+1}`:title}]);
  zip.file('OEBPS/nav.xhtml',page(`<nav epub:type="toc" id="toc"><ol>${entries.map(e=>`<li><a href="${escapeXml(e.href)}">${escapeXml(e.label)}</a></li>`).join('')}</ol></nav>`,title));
  manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  zip.file('OEBPS/content.opf',`<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:eduba:mobi:${escapeXml(title)}</dc:identifier><dc:title>${escapeXml(title)}</dc:title>${mobi.author?`<dc:creator>${escapeXml(mobi.author)}</dc:creator>`:''}<dc:language>${escapeXml(language)}</dc:language><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta>${mobi.cover?'<meta name="cover" content="cover-image"/>':''}</metadata><manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`);
  return zip.generateAsync({type:'nodebuffer',mimeType:'application/epub+zip',compression:'DEFLATE'});
}
