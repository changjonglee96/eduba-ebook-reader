import {resolveTextAnchor} from '../shared/textAnchor';
import path from 'node:path';
import JSZip from 'jszip';
import {DOMParser,XMLSerializer} from '@xmldom/xmldom';
import type {Annotation,Book} from '../shared/types';

// Exported copies carry the reader's highlights and notes so they survive in other apps:
// - EPUB: highlighted text is wrapped in a coloured <span>; a note becomes a numbered EPUB footnote
//   (noteref link + <aside epub:type="footnote"> at the end of that chapter), which readers such as
//   Apple Books show as a popup.
// - Markdown: ==highlight== (Obsidian/Typora syntax) and [^n] footnotes.
// - TXT: [n] markers after noted passages and a "Highlights and notes" list at the end.
// The managed library file is never modified; callers write the returned bytes to a new file.

const XHTML='http://www.w3.org/1999/xhtml',OPS='http://www.idpf.org/2007/ops';

type Step={index:number;assertion?:string};
type CfiPath={steps:Step[];offset?:number};
function parsePath(text:string):CfiPath{
  const steps:Step[]=[];let offset:number|undefined;
  for(const match of text.matchAll(/\/(\d+)(?:\[([^\]]*)\])?|:(\d+)/g)){if(match[3]!==undefined)offset=Number(match[3]);else steps.push({index:Number(match[1]),assertion:match[2]})}
  return {steps,offset};
}
// "epubcfi(/6/4[id]!/4/2,/1:0,/1:5)" → spine steps, and start/end paths inside the document.
export function parseCfiRange(cfi:string){
  const inner=/^epubcfi\((.*)\)$/.exec(cfi.trim())?.[1];if(!inner)return null;
  const [parent,start='',end='']=inner.split(',');const bang=parent.indexOf('!');if(bang<0)return null;
  const spine=parsePath(parent.slice(0,bang)).steps,base=parent.slice(bang+1);
  const join=(local:string)=>{const a=parsePath(base),b=parsePath(local);return {steps:[...a.steps,...b.steps],offset:b.offset??a.offset}};
  return {spine,start:join(start),end:inner.includes(',')?join(end):join('')};
}

const elementChildren=(node:any)=>Array.from(node.childNodes as ArrayLike<any>).filter(child=>child.nodeType===1);
// Resolves a CFI path to a text node and offset (EPUB CFI: even steps are elements, odd steps are text slots).
function resolve(doc:any,path:CfiPath):{node:any;offset:number}|null{
  let node=doc.documentElement;
  for(let i=0;i<path.steps.length;i++){
    const {index}=path.steps[i];
    if(index%2===0){const child=elementChildren(node)[index/2-1];if(!child)return null;node=child;continue}
    // Odd step: the text between element children (index-1)/2 and (index+1)/2.
    const texts:any[]=[];let slot=1;
    for(const child of Array.from(node.childNodes as ArrayLike<any>)){if(child.nodeType===1){slot+=2;continue}if(slot===index&&(child.nodeType===3||child.nodeType===4))texts.push(child)}
    if(!texts.length)return null;
    let offset=path.offset??0;
    for(const text of texts){if(offset<=text.data.length)return {node:text,offset};offset-=text.data.length}
    return {node:texts[texts.length-1],offset:texts[texts.length-1].data.length};
  }
  // Ends on an element: use its first/last text position.
  const texts=textNodesIn(node);if(!texts.length)return null;
  return path.offset?{node:texts[texts.length-1],offset:texts[texts.length-1].data.length}:{node:texts[0],offset:0};
}
function textNodesIn(root:any):any[]{const out:any[]=[];const walk=(node:any)=>{for(const child of Array.from(node.childNodes as ArrayLike<any>)){if(child.nodeType===3||child.nodeType===4)out.push(child);else if(child.nodeType===1)walk(child)}};walk(root);return out}

function highlightRange(doc:any,start:{node:any;offset:number},end:{node:any;offset:number},color:string){
  const all=textNodesIn(doc.documentElement),from=all.indexOf(start.node),to=all.indexOf(end.node);if(from<0||to<from)return null;
  let last:any=null;
  for(let i=to;i>=from;i--){
    let node=all[i];const a=i===from?start.offset:0,b=i===to?end.offset:node.data.length;if(b<=a)continue;
    if(b<node.data.length)node.splitText(b);
    if(a>0)node=node.splitText(a);
    if(!node.data.trim()){continue}
    const span=doc.createElementNS(XHTML,'span');span.setAttribute('class','eduba-highlight');span.setAttribute('style',`background-color:${color}66;border-radius:2px`);
    node.parentNode.replaceChild(span,node);span.appendChild(node);last??=span;
  }
  return last;
}

function bodyOf(doc:any){return doc.getElementsByTagName('body')[0]||doc.documentElement}

async function annotateEpub(bytes:Buffer,annotations:Annotation[]){
  const zip=await JSZip.loadAsync(bytes);
  const container=await zip.file('META-INF/container.xml')?.async('string');const opfPath=container&&/full-path="([^"]+)"/.exec(container)?.[1];if(!opfPath)return null;
  const opfText=await zip.file(opfPath)?.async('string');if(!opfText)return null;
  const parser=new DOMParser({onError:()=>{}}),opf=parser.parseFromString(opfText,'application/xml');
  const items=new Map(Array.from(opf.getElementsByTagName('item') as ArrayLike<any>).map(item=>[item.getAttribute('id'),item.getAttribute('href')]));
  const spine=Array.from(opf.getElementsByTagName('itemref') as ArrayLike<any>).map(ref=>ref.getAttribute('idref'));
  const byDocument=new Map<string,{annotation:Annotation;range:NonNullable<ReturnType<typeof parseCfiRange>>}[]>();
  for(const annotation of annotations){
    const range=parseCfiRange(annotation.anchor);if(!range||range.spine.length<2)continue;
    const step=range.spine[1],idref=step.assertion&&items.has(step.assertion)?step.assertion:spine[step.index/2-1];
    const href=idref&&items.get(idref);if(!href)continue;
    const file=path.posix.join(path.posix.dirname(opfPath),decodeURIComponent(href));
    byDocument.set(file,[...(byDocument.get(file)||[]),{annotation,range}]);
  }
  let applied=0,noteNumber=0;
  for(const [file,list] of byDocument){
    const text=await zip.file(file)?.async('string');if(!text)continue;
    const doc=parser.parseFromString(text,'application/xhtml+xml');if(!doc?.documentElement)continue;
    // Resolve all ranges before changing the tree, then apply from the end of the document backwards
    // so text splits never invalidate the offsets of ranges still to be applied.
    const resolved=list.map(item=>({...item,start:resolve(doc,item.range.start),end:resolve(doc,item.range.end)})).filter(item=>item.start&&item.end);
    const order=textNodesIn(doc.documentElement);
    resolved.sort((a,b)=>order.indexOf(b.start!.node)-order.indexOf(a.start!.node)||b.start!.offset-a.start!.offset);
    const notes:{n:number;note:string}[]=[];
    for(const item of resolved){
      const last=highlightRange(doc,item.start!,item.end!,item.annotation.color);if(!last)continue;applied++;
      if(item.annotation.note.trim()){
        const n=++noteNumber,ref=doc.createElementNS(XHTML,'a');ref.setAttribute('href',`#eduba-note-${n}`);ref.setAttribute('id',`eduba-ref-${n}`);ref.setAttributeNS(OPS,'epub:type','noteref');
        const sup=doc.createElementNS(XHTML,'sup');sup.appendChild(doc.createTextNode(String(n)));ref.appendChild(sup);
        last.parentNode.insertBefore(ref,last.nextSibling);notes.push({n,note:item.annotation.note});
      }
    }
    if(notes.length){
      const root=doc.documentElement;if(!root.getAttribute('xmlns:epub'))root.setAttributeNS('http://www.w3.org/2000/xmlns/','xmlns:epub',OPS);
      const body=bodyOf(doc);
      for(const {n,note} of notes.sort((a,b)=>a.n-b.n)){
        const aside=doc.createElementNS(XHTML,'aside');aside.setAttribute('id',`eduba-note-${n}`);aside.setAttributeNS(OPS,'epub:type','footnote');aside.setAttribute('class','eduba-note');
        const p=doc.createElementNS(XHTML,'p'),back=doc.createElementNS(XHTML,'a');back.setAttribute('href',`#eduba-ref-${n}`);back.appendChild(doc.createTextNode(`${n}.`));
        p.appendChild(back);p.appendChild(doc.createTextNode(' '+note));aside.appendChild(p);body.appendChild(aside);
      }
    }
    zip.file(file,new XMLSerializer().serializeToString(doc));
  }
  if(!applied)return null;
  const out=new JSZip();out.file('mimetype','application/epub+zip',{compression:'STORE'});
  for(const [name,entry] of Object.entries(zip.files))if(!entry.dir&&name!=='mimetype')out.file(name,await entry.async('uint8array'));
  return out.generateAsync({type:'nodebuffer',compression:'DEFLATE',mimeType:'application/epub+zip'});
}

// Markdown/TXT annotations store the block index and quote; the quote is located in the source,
// preferring the occurrence closest to where that block sits in the document.
function locate(source:string,annotation:Annotation,blockCount:number){
  if(annotation.textAnchor){const at=resolveTextAnchor(source,annotation.textAnchor);if(at!==null)return at}
  const hits:number[]=[];for(let at=source.indexOf(annotation.quote);at>=0&&annotation.quote;at=source.indexOf(annotation.quote,at+1))hits.push(at);
  if(!hits.length)return -1;
  const guess=source.length*(Number(annotation.anchor)+.5)/Math.max(1,blockCount);
  return hits.reduce((best,at)=>Math.abs(at-guess)<Math.abs(best-guess)?at:best);
}
function annotateText(source:string,annotations:Annotation[],markdown:boolean){
  const blockCount=source.split(/\n\s*\n/).filter(part=>part.trim()).length;
  const placed=annotations.map(annotation=>({annotation,at:locate(source,annotation,blockCount)}));
  const found=placed.filter(item=>item.at>=0).sort((a,b)=>a.at-b.at);
  // Drop overlaps (merged highlights should not overlap, but older data may).
  const ordered:typeof found=[];for(const item of found)if(!ordered.length||item.at>=ordered[ordered.length-1].at+ordered[ordered.length-1].annotation.quote.length)ordered.push(item);
  let n=0;const numbers=new Map<Annotation,number>();for(const item of [...ordered,...placed.filter(item=>item.at<0)])if(item.annotation.note.trim()||!markdown)numbers.set(item.annotation,++n);
  let out=source;
  for(const item of [...ordered].reverse()){
    const {annotation,at}=item,end=at+annotation.quote.length,number=numbers.get(annotation);
    const marker=number===undefined?'':markdown?`[^${number}]`:`[${number}]`;
    out=markdown?out.slice(0,at)+'=='+annotation.quote+'=='+marker+out.slice(end):out.slice(0,end)+marker+out.slice(end);
  }
  const listed=[...numbers.entries()].sort((a,b)=>a[1]-b[1]);
  if(!listed.length)return out;
  // Notes whose passage could not be located are still referenced, so Markdown renderers show them.
  const unplaced=placed.filter(item=>item.at<0&&numbers.has(item.annotation));
  if(markdown)return out.replace(/\s*$/,'\n\n')+unplaced.map(item=>`> “${item.annotation.quote}”[^${numbers.get(item.annotation)}]\n\n`).join('')+listed.map(([annotation,number])=>`[^${number}]: ${annotation.note.trim()?annotation.note.trim().replace(/\n/g,'\n    '):`“${annotation.quote}”`}`).join('\n')+'\n';
  return out.replace(/\s*$/,'\n\n')+'— Highlights and notes —\n\n'+listed.map(([annotation,number])=>`[${number}] “${annotation.quote}”${annotation.note.trim()?`\n    ${annotation.note.trim().replace(/\n/g,'\n    ')}`:''}`).join('\n\n')+'\n';
}

// Returns annotated bytes for an export copy, or null when there is nothing to add (plain copy).
export async function annotatedCopy(book:Book,bytes:Buffer,annotations:Annotation[]):Promise<Buffer|null>{
  const own=annotations.filter(item=>item.bookId===book.id&&item.quote);
  if(!own.length)return null;
  if(book.format==='epub')return annotateEpub(bytes,own);
  if(book.format==='md'||book.format==='txt')return Buffer.from(annotateText(bytes.toString('utf8'),own,book.format==='md'),'utf8');
  return null;
}
