import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import {DOMParser,XMLSerializer} from '@xmldom/xmldom';
import type {Book} from '../shared/types';
import type {EditChange,EditDocument,EditSessionInfo,EditToc} from '../shared/editor';
import {message} from '../shared/i18n';

const parser=()=>new DOMParser({onError:(level,msg)=>{if(level!=='warning')throw new Error(message('editor.invalidEpub',{detail:msg}))}});
const serialize=(node:any)=>new XMLSerializer().serializeToString(node);
const nodes=(node:any,name:string):any[]=>Array.from(node.getElementsByTagName('*')).filter((el:any)=>el.localName===name);
function xml(source:string,xhtml=false){return parser().parseFromString(source,xhtml?'application/xhtml+xml':'application/xml')}
function archivePath(base:string,ref:string){
  const part=ref.split('#')[0].split('?')[0];
  const decoded=decodeURIComponent(part);
  const result=part?path.posix.normalize(path.posix.join(path.posix.dirname(base),decoded)):base;
  if(result.startsWith('../')||result.startsWith('/')||result.includes('\0'))throw new Error(message('editor.invalidEpub',{detail:'Invalid archive path'}));
  return result;
}
function target(base:string,ref:string){return archivePath(base,ref)+(ref.includes('#')?'#'+ref.split('#').slice(1).join('#'):'')}
const external=(ref:string)=>/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref);
interface Chapter {id:string;label:string;original:string;values:Record<string,string>}
function textNodes(doc:any):Map<string,any>{
  const found=new Map<string,any>();
  const visit=(node:any,key:string,editable:boolean)=>{
    if(node.nodeType===1){if(node.localName==='body')editable=true;if(['script','style','svg','math'].includes(node.localName))editable=false}
    if(node.nodeType===3&&editable&&node.data.trim())found.set(key,node);
    for(let i=0;i<node.childNodes.length;i++)visit(node.childNodes[i],key?key+'.'+i:String(i),editable);
  };
  visit(doc,'',false);return found;
}
export async function validateEpub(bytes:Buffer){
  const zip=await JSZip.loadAsync(bytes,{checkCRC32:true});
  if(await zip.file('mimetype')?.async('string')!=='application/epub+zip')throw new Error(message('editor.invalidEpub',{detail:'mimetype'}));
  const read=async(name:string,xhtml=false)=>{const entry=zip.file(name);if(!entry)throw new Error(message('editor.invalidEpub',{detail:name}));return xml(await entry.async('string'),xhtml)};
  const container=await read('META-INF/container.xml');
  const opf=nodes(container,'rootfile')[0]?.getAttribute('full-path');if(!opf)throw new Error(message('editor.invalidEpub',{detail:'OPF'}));
  const pkg=await read(opf),items=nodes(pkg,'item'),ids=new Set(items.map(el=>el.getAttribute('id')));
  for(const item of items){const href=item.getAttribute('href');if(!href||external(href))continue;const name=archivePath(opf,href);if(!zip.file(name))throw new Error(message('editor.invalidEpub',{detail:name}));if(/(?:xhtml|xml|ncx)/.test(item.getAttribute('media-type'))){const doc=await read(name,item.getAttribute('media-type')==='application/xhtml+xml');for(const el of Array.from(doc.getElementsByTagName('*')) as any[]){for(const attr of ['src','href','xlink:href']){const ref=el.getAttribute(attr);if(!ref||ref[0]==='#'||external(ref))continue;const resource=archivePath(name,ref);if(!zip.file(resource))throw new Error(message('editor.invalidEpub',{detail:resource}))}}}}
  for(const ref of nodes(pkg,'itemref'))if(!ids.has(ref.getAttribute('idref')))throw new Error(message('editor.invalidEpub',{detail:'spine'}));
  return {zip,opf,pkg,items};
}

// Exclusive creation forbids every overwrite, including symlinks/hardlinks and
// original files outside our library. Validation is finished before this runs.
export async function writeNewCopy(destination:string,bytes:Buffer,originals:string[]){
  let stat;try{stat=await fs.stat(destination)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
  if(stat){for(const original of originals){const source=await fs.stat(original).catch(()=>null);if(source&&source.dev===stat.dev&&source.ino===stat.ino)throw new Error(message('editor.originalProtected'))}throw new Error(message('editor.exists'))}
  let handle;try{handle=await fs.open(destination,'wx',0o600)}catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error(message('editor.exists'));throw error}
  try{await handle.writeFile(bytes);await handle.sync();await handle.close()}catch(error){await handle.close().catch(()=>{});await fs.unlink(destination).catch(()=>{});throw error}
}

export class EditSession {
  readonly id=crypto.randomUUID();
  readonly format:'epub'|'md'|'txt';
  readonly mobi:boolean;
  source=''; chapters:Chapter[]=[];toc:EditToc[]=[];recovered=false;
  changes:Record<string,Record<string,string>>={};
  private zip?:JSZip;
  private queue:Promise<void>=Promise.resolve();
  readonly exports=new Map<string,string>();
  private constructor(readonly book:Book,readonly sourcePath:string,readonly originals:string[],readonly draftPath:string){this.format=book.format as 'epub'|'md'|'txt';this.mobi=book.sourceFormat==='mobi'}
  static async open(book:Book,booksRoot:string,draftsRoot:string,recoverDraft=true){
    if(!['epub','md','txt'].includes(book.format)||!book.fileName)throw new Error(message('editor.unsupported'));
    const sourcePath=path.join(booksRoot,book.fileName);
    if(path.dirname(sourcePath)!==path.resolve(booksRoot))throw new Error(message('editor.unsupported'));
    await fs.mkdir(draftsRoot,{recursive:true});
    const session=new EditSession(book,sourcePath,[sourcePath,...(book.sourceFileName?[path.join(booksRoot,book.sourceFileName)]:[])],path.join(draftsRoot,book.id+'.json'));
    const bytes=await fs.readFile(sourcePath);
    if(session.format==='epub'){
      const {zip,opf,pkg,items}=await validateEpub(bytes);session.zip=zip;
      const manifest=new Map(items.map(el=>[el.getAttribute('id'),el]));
      for(const ref of nodes(pkg,'itemref')){
        const item=manifest.get(ref.getAttribute('idref'));if(!item||!item.getAttribute('media-type').includes('xhtml'))continue;
        const id=archivePath(opf,item.getAttribute('href'));const original=await zip.file(id)!.async('string');const doc=xml(original,true);
        const values=Object.fromEntries([...textNodes(doc)].map(([key,node])=>[key,node.data]));
        const label=nodes(doc,'title')[0]?.textContent?.trim()||nodes(doc,'h1')[0]?.textContent?.trim()||path.posix.basename(id);
        session.chapters.push({id,label,original,values});
      }
      const nav=items.find(item=>(item.getAttribute('properties')||'').split(/\s+/).includes('nav'));
      if(nav){const id=archivePath(opf,nav.getAttribute('href')),doc=xml(await zip.file(id)!.async('string'),true);const toc=nodes(doc,'nav').find(el=>/(?:^|\s)toc(?:\s|$)/.test(el.getAttribute('epub:type')||el.getAttribute('type')||''));
        const parseList=(list:any):EditToc[]=>Array.from(list?.childNodes||[]).filter((el:any)=>el.localName==='li').flatMap((li:any)=>{const a=nodes(li,'a')[0];if(!a||external(a.getAttribute('href')))return [];return [{label:a.textContent.trim(),href:target(id,a.getAttribute('href')),children:parseList(Array.from(li.childNodes).find((el:any)=>el.localName==='ol'))}]});
        session.toc=parseList(toc&&nodes(toc,'ol')[0]);
      }
      if(!session.toc.length){const ncx=items.find(item=>item.getAttribute('media-type')==='application/x-dtbncx+xml');if(ncx){const id=archivePath(opf,ncx.getAttribute('href')),doc=xml(await zip.file(id)!.async('string'));const parse=(parent:any):EditToc[]=>Array.from(parent?.childNodes||[]).filter((el:any)=>el.localName==='navPoint').map((el:any)=>({label:nodes(el,'navLabel')[0]?.textContent.trim()||'',href:target(id,nodes(el,'content')[0]?.getAttribute('src')||''),children:parse(el)}));session.toc=parse(nodes(doc,'navMap')[0])}}
      if(!session.toc.length)session.toc=session.chapters.map(ch=>({label:ch.label,href:ch.id,children:[]}));
      if(!session.chapters.length)throw new Error(message('editor.invalidEpub',{detail:'No editable chapters'}));
    }else session.source=bytes.toString('utf8');
    const hash=crypto.createHash('sha256').update(bytes).digest('hex');
    try{if(!recoverDraft){session.sourceHash=hash;return session}const draft=JSON.parse(await fs.readFile(session.draftPath,'utf8'));if(draft.hash===hash){session.apply(draft.changes);session.recovered=true}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT'&&!(error instanceof SyntaxError))throw error}
    session.sourceHash=hash;return session;
  }
  private sourceHash='';
  info():EditSessionInfo{return {id:this.id,bookId:this.book.id,format:this.format,mobi:this.mobi,source:this.changes['']?.source??this.source,documents:this.chapters.map(ch=>this.document(ch)),toc:this.toc,recovered:this.recovered}}
  private document(ch:Chapter):EditDocument{
    const doc=xml(ch.original,true),values={...ch.values,...this.changes[ch.id]};
    for(const [key,node] of textNodes(doc)){const span=doc.createElementNS('http://www.w3.org/1999/xhtml','span');span.setAttribute('data-edit-node',key);span.appendChild(doc.createTextNode(values[key]));node.parentNode.replaceChild(span,node)}
    return {id:ch.id,label:ch.label,html:serialize(doc),values};
  }
  private apply(changes:EditChange[]){
    if(!Array.isArray(changes))throw new Error(message('editor.invalidChange'));
    for(const change of changes){const original=change.document===''&&change.node==='source'?this.source:this.chapters.find(ch=>ch.id===change.document)?.values[change.node];if(original===undefined||typeof change.value!=='string')throw new Error(message('editor.invalidChange'));const record=this.changes[change.document]??={};if(change.value===original)delete record[change.node];else record[change.node]=change.value}
  }
  update(changes:EditChange[]){this.apply(changes);const snapshot=JSON.stringify({hash:this.sourceHash,changes:Object.entries(this.changes).flatMap(([document,values])=>Object.entries(values).map(([node,value])=>({document,node,value})))});this.queue=this.queue.catch(()=>{}).then(async()=>{const tmp=this.draftPath+'.tmp';await fs.writeFile(tmp,snapshot);await fs.rename(tmp,this.draftPath)});return this.queue}
  async bytes():Promise<Buffer>{
    await this.queue;
    if(this.format!=='epub')return Buffer.from(this.changes['']?.source??this.source,'utf8');
    const output=new JSZip();output.file('mimetype','application/epub+zip',{compression:'STORE'});
    for(const entry of Object.values(this.zip!.files)){if(entry.name==='mimetype'||entry.dir)continue;const ch=this.chapters.find(ch=>ch.id===entry.name);let bytes:Buffer;
      if(ch&&Object.keys(this.changes[ch.id]||{}).length){const doc=xml(ch.original,true);for(const [key,node] of textNodes(doc)){if(this.changes[ch.id]?.[key]!==undefined)node.data=this.changes[ch.id][key]}bytes=Buffer.from(serialize(doc))}else bytes=await entry.async('nodebuffer');
      output.file(entry.name,bytes,{compression:'DEFLATE',date:entry.date});
    }
    const bytes=await output.generateAsync({type:'nodebuffer',compression:'DEFLATE'});await validateEpub(bytes);return bytes;
  }
  async saveTextInPlace(){
    if(this.format==='epub')throw new Error(message('editor.originalProtected'));
    const current=await fs.readFile(this.sourcePath);
    if(crypto.createHash('sha256').update(current).digest('hex')!==this.sourceHash)throw new Error(message('editor.changedElsewhere'));
    const bytes=await this.bytes(),temp=this.sourcePath+'.'+this.id+'.tmp';
    const handle=await fs.open(temp,'wx',0o600);
    try{await handle.writeFile(bytes);await handle.sync();await handle.close();await fs.rename(temp,this.sourcePath)}catch(error){await handle.close().catch(()=>{});await fs.rm(temp,{force:true});throw error}
    this.sourceHash=crypto.createHash('sha256').update(bytes).digest('hex');this.source=bytes.toString('utf8');this.changes={};return this.sourceHash;
  }
  async resource(name:string){return this.zip?.file(name)?.async('nodebuffer')}
  async clearDraft(){await this.queue;await fs.rm(this.draftPath,{force:true})}
}
