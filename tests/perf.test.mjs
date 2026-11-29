// Performance benchmark runner: builds fixtures (300-book Library with covers, long Markdown, long EPUB),
// runs tests/perf.electron.cjs EDUBA_PERF_RUNS times (default 3) and prints the median of each metric.
import {spawn} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),JSZip=require('jszip'),runs=Number(process.env.EDUBA_PERF_RUNS||3),results=[];
const script=path.join(path.dirname(new URL(import.meta.url).pathname),'perf.electron.cjs');
const paragraph=n=>`문단 ${n}: 한국어와 English가 섞인 긴 본문 문장입니다. The quick brown fox jumps over the lazy dog. `.repeat(6);
async function fixtures(root){
  const data=path.join(root,'data'),books=path.join(data,'books');fs.mkdirSync(books,{recursive:true});
  const cover='data:image/jpeg;base64,'+Buffer.alloc(24000,7).toString('base64'); // ~32 KB per cover, like real covers
  fs.writeFileSync(path.join(books,'long.md'),Array.from({length:60},(_,c)=>`# 장 ${c+1}\n\n`+Array.from({length:25},(_,p)=>paragraph(p)).join('\n\n')).join('\n\n'));
  const list=[{id:'long-md',title:'Long Markdown',author:'Perf',format:'md',fileName:'long.md',settings:{},addedAt:3e12,lastOpenedAt:0,position:''},{id:'long-epub',title:'Long EPUB',author:'Perf',format:'epub',fileName:'long.epub',settings:{},addedAt:3e12-1,lastOpenedAt:0,position:'',cover}];
  for(let i=0;i<300;i++){fs.writeFileSync(path.join(books,`b${i}.md`),'# Book '+i);list.push({id:'b'+i,title:'Library book '+i,author:'Author '+i,format:'md',fileName:`b${i}.md`,settings:{},addedAt:i,lastOpenedAt:0,position:'',cover})}
  fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books:list,annotations:[],preferences:{libraryView:'grid',locale:'en'}}));
  const zip=new JSZip();zip.file('mimetype','application/epub+zip',{compression:'STORE'});
  zip.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const chapters=Array.from({length:30},(_,c)=>`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c}</title></head><body><h1 id="c${c}">Chapter ${c+1}</h1>${Array.from({length:30},(_,p)=>`<p>${paragraph(p)}</p>`).join('')}</body></html>`);
  chapters.forEach((html,i)=>zip.file(`OEBPS/c${i}.xhtml`,html));
  zip.file('OEBPS/nav.xhtml',`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol>${chapters.map((_,i)=>`<li><a href="c${i}.xhtml">Chapter ${i+1}</a></li>`).join('')}</ol></nav></body></html>`);
  zip.file('OEBPS/content.opf',`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">perf</dc:identifier><dc:title>Long EPUB</dc:title><dc:creator>Perf</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((_,i)=>`<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_,i)=>`<itemref idref="c${i}"/>`).join('')}</spine></package>`);
  fs.writeFileSync(path.join(books,'long.epub'),await zip.generateAsync({type:'nodebuffer'}));
}
for(let i=0;i<runs;i++){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-perf-')),out=path.join(root,'result.json');await fixtures(root);
  // EDUBA_PERF_WARMUP=1 launches once first (one-time migrations), then measures a normal second launch.
  const launch=()=>new Promise((resolve,reject)=>{const child=spawn(require('electron'),[script],{env:{...process.env,EDUBA_PERF_ROOT:root,EDUBA_PERF_OUT:out},stdio:'inherit'});child.on('exit',code=>code===0?resolve():reject(Error('perf run failed '+code)))});
  try{if(process.env.EDUBA_PERF_WARMUP){await launch();}await launch();results.push(JSON.parse(fs.readFileSync(out,'utf8')))}
  finally{fs.rmSync(root,{recursive:true,force:true})}
}
const median=key=>{const v=results.map(r=>r[key]).sort((a,b)=>a-b);return v[Math.floor(v.length/2)]};
const summary=Object.fromEntries(Object.keys(results[0]).map(k=>[k,median(k)]));
console.log(JSON.stringify(summary,null,1));if(process.env.EDUBA_PERF_JSON)fs.writeFileSync(process.env.EDUBA_PERF_JSON,JSON.stringify(summary));
