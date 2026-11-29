import {build} from 'esbuild';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {makeMobi} from './fixtures/mobi.mjs';

const require=createRequire(import.meta.url);
const JSZip=require('jszip');
const {DOMParser}=require('@xmldom/xmldom');
const check=(ok,label)=>{if(!ok)throw Error(label)};
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-mobi-'));
const bundle=path.join(root,'mobi.cjs');
await build({entryPoints:['src/main/mobi.ts'],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'});
const {mobiToEpub,MobiError}=require(bundle);

function bookHtml(){
  const target='<h2>둘째 장 Second</h2>';
  let html=`<html><head><guide><reference type="toc" filepos=0000000000/></guide></head><body><h1>첫 장 עברית</h1><p>Hello <b>MOBI</b> &amp; 한글 <a filepos=XXXXXXXXXX>jump</a><br>line</p><mbp:pagebreak/>${target}<p>Target paragraph<img recindex="00001"></p></body></html>`;
  const at=Buffer.byteLength(html.slice(0,html.indexOf(target)),'utf8');
  return {html:html.replace('XXXXXXXXXX',String(at).padStart(10,'0')),at};
}
async function readEpub(buffer){
  const zip=await JSZip.loadAsync(buffer);const read=name=>zip.file(name)?.async('string');
  check(Object.keys(zip.files)[0]==='mimetype'&&await read('mimetype')==='application/epub+zip','EPUB mimetype first');
  for(const name of Object.keys(zip.files).filter(n=>n.endsWith('.xhtml')||n.endsWith('.opf')||n.endsWith('.xml'))){
    const errors=[];new DOMParser({onError:(level,msg)=>{if(level!=='warning')errors.push(msg)}}).parseFromString(await read(name),'application/xml');
    check(!errors.length,name+' is well-formed XML: '+errors.join('; '));
  }
  return {zip,read};
}

for(const compression of [1,2]){
  const {html,at}=bookHtml();
  const {zip,read}=await readEpub(await mobiToEpub(makeMobi({html,compression}),'fallback'));
  const opf=await read('OEBPS/content.opf');
  check(opf.includes('<dc:title>Built-in Title</dc:title>')&&opf.includes('<dc:creator>저자 이름</dc:creator>')&&opf.includes('<dc:language>ko</dc:language>'),'EXTH metadata');
  check(opf.includes('properties="cover-image"')&&zip.file('OEBPS/images/image1.png'),'Cover image');
  const part1=await read('OEBPS/text/part0001.xhtml'),part2=await read('OEBPS/text/part0002.xhtml');
  check(part1.includes('첫 장 עברית')&&part1.includes('한글')&&part1.includes('<b>MOBI</b>'),'Unicode text and markup');
  check(part1.includes(`href="part0002.xhtml#filepos${at}"`)&&part2.includes(`id="filepos${at}"`),'filepos link resolves across sections');
  check(part2.includes('src="../images/image1.png"')&&!/mbp:|recindex|filepos=/i.test(part1+part2),'Images mapped and MOBI markup removed');
  const nav=await read('OEBPS/nav.xhtml');check(nav.includes('첫 장 עברית')&&nav.includes('둘째 장 Second'),'Heading navigation');
}
const big=`<html><body>${Array.from({length:400},(_,i)=>`<h2>Chapter ${i}</h2><p>${'긴 문단 long paragraph '.repeat(20)}</p>`).join('<mbp:pagebreak/>')}</body></html>`;
const {read}=await readEpub(await mobiToEpub(makeMobi({html:big,cover:false}),'fallback'));
check((await read('OEBPS/text/part0400.xhtml')).includes('Chapter 399'),'Multi-record text across record boundaries');
let rejected;
try{await mobiToEpub(makeMobi({html:'<p>x</p>',encryption:2}),'x')}catch(e){rejected=e}check(rejected instanceof MobiError&&rejected.reason==='drm','DRM rejected');
rejected=null;try{await mobiToEpub(makeMobi({html:'<p>x</p>',version:8}),'x')}catch(e){rejected=e}check(rejected instanceof MobiError&&rejected.reason==='kf8','KF8-only reported');
rejected=null;try{await mobiToEpub(Buffer.from('invalid mobi fixture'),'x')}catch(e){rejected=e}check(rejected instanceof MobiError&&rejected.reason==='invalid','Invalid file rejected');
await fs.rm(root,{recursive:true,force:true});
console.log('PASS: built-in MOBI conversion (uncompressed/PalmDOC, trailing entries, EXTH, cover, images, filepos, Unicode, navigation, DRM/KF8/invalid)');
