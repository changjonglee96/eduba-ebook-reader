import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const JSZip=createRequire(require.resolve('epubjs'))('jszip');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-reader-regression-'));
const data=path.join(root,'data');
try{
 await fs.mkdir(path.join(data,'books'),{recursive:true});await fs.mkdir(path.join(root,'userData'));
 const svg=(w,h)=>'data:image/svg+xml;base64,'+Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#df813a"/><path d="M0 0 L${w} ${h} M${w} 0 L0 ${h}" stroke="white" stroke-width="12"/></svg>`).toString('base64');
 const books=[];
 { // Publisher-styled EPUB for alignment: stylesheet forces left on paragraphs, inline styles, centred blocks.
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');zip.file('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OPS/style.css','p{text-align:left}.c{text-align:center}.r{text-align:right}');
  const long='한국어 문장과 English words가 섞인 긴 문단으로 양쪽 정렬을 확인합니다. '.repeat(8);
  zip.file('OPS/c1.xhtml',`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A</title><link rel="stylesheet" href="style.css"/></head><body><h1 class="c">Title</h1><p id="styled">${long}</p><p id="inline" style="text-align:left">${long}</p><p id="centred" class="c">Centred line</p><p id="right" class="r">Signature</p></body></html>`);
  zip.file('OPS/book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">align</dc:identifier><dc:title>Align</dc:title><dc:language>ko</dc:language></metadata><manifest><item id="css" href="style.css" media-type="text/css"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>');
  await fs.writeFile(path.join(data,'books','align.epub'),await zip.generateAsync({type:'nodebuffer'}));books.push({id:'align',title:'align',author:'Author',format:'epub',fileName:'align.epub',settings:{mode:'scroll'}});
 }
 for(const version of [3,2]){
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');zip.file('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  let manifest='',spine='',nav='',ncx='';
  for(let n=1;n<=3;n++){
   manifest+=`<item id="c${n}" href="Text/ch${n}.xhtml" media-type="application/xhtml+xml"/>`;spine+=`<itemref idref="c${n}"/>`;
   nav+=`<li><a href="../Text/ch${n}.xhtml">Chapter ${n}</a><ol><li><a href="../Text/ch${n}.xhtml#section${n}">Section ${n}</a><ol><li><a href="../Text/ch${n}.xhtml#deep${n}">Deep ${n}</a></li></ol></li></ol></li>`;
   ncx+=`<navPoint id="c${n}" playOrder="${n*3}"><navLabel><text>Chapter ${n}</text></navLabel><content src="../Text/ch${n}.xhtml"/><navPoint id="s${n}" playOrder="${n*3+1}"><navLabel><text>Section ${n}</text></navLabel><content src="../Text/ch${n}.xhtml#section${n}"/><navPoint id="d${n}" playOrder="${n*3+2}"><navLabel><text>Deep ${n}</text></navLabel><content src="../Text/ch${n}.xhtml#deep${n}"/></navPoint></navPoint></navPoint>`;
   zip.file(`OPS/Text/ch${n}.xhtml`,`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ${n}</title></head><body><h1 id="chapter${n}">Chapter ${n}</h1>`+Array.from({length:90},(_,i)=>(i===30?`<h2 id="section${n}">Section ${n}</h2>`:'')+(i===60?`<h3 id="deep${n}">Deep ${n}</h3>`:'')+`<p>문단 ${i}. Reading geometry and location test. Korean 한국어, English and Hebrew עברית.${n===1&&i===1?'<sup><a id="c1-nts1" href="ch3.xhtml#c1-nts1a">1</a></sup> <a id="go-section" href="ch2.xhtml#section2">2</a>':''}</p>`).join('')+(n===3?'<p class="note"><a id="c1-nts1a" href="ch1.xhtml#c1-nts1">1.</a> Publisher footnote body 각주 본문.</p>':'')+'</body></html>');
  }
  zip.file('OPS/Nav/nav.xhtml',`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${nav}<li><a href="../Text/ch2.xhtml#missing">Missing fragment</a></li></ol></nav></body></html>`);
  zip.file('OPS/Nav/toc.ncx',`<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Test</text></docTitle><navMap>${ncx}<navPoint id="missing"><navLabel><text>Missing fragment</text></navLabel><content src="../Text/ch2.xhtml#missing"/></navPoint></navMap></ncx>`);
  zip.file('OPS/book.opf',`<package xmlns="http://www.idpf.org/2007/opf" version="${version}.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">toc${version}</dc:identifier><dc:title>TOC ${version}</dc:title><dc:creator>Author</dc:creator><dc:language>ko</dc:language><meta property="dcterms:modified">2026-09-26T00:00:00Z</meta></metadata><manifest>${manifest}${version===3?'<item id="nav" href="Nav/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>':''}<item id="ncx" href="Nav/toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${spine}</spine></package>`);
  const id=`toc${version}`;await fs.writeFile(path.join(data,'books',id+'.epub'),await zip.generateAsync({type:'nodebuffer'}));books.push({id,title:id,author:'Author',format:'epub',fileName:id+'.epub',cover:svg(800,1200),settings:{mode:'scroll'}});
 }
 for(const [i,ratio] of [[800,1200],[900,1100],[400,1500],[1000,1000],null].entries()){
  const id='cover'+i;await fs.writeFile(path.join(data,'books',id+'.md'),'# Reader\n\nBook flight geometry test.');books.push({id,title:id,author:'Author',format:'md',fileName:id+'.md',cover:ratio?svg(...ratio):undefined,settings:{mode:['single','spread','scroll'][i%3],theme:['paper','white','dark','linen','paper'][i]}});
 }
 const fixtures=['**내용**','**내용 (내용)**','**내용(내용)**','**(내용)**','**[내용]**','**{내용}**','**「내용」**','**『내용』**','**“내용”**','**‘내용’**','**〈내용〉**','**《내용》**','**(content)**','**(내용 content)**','**(content 내용)**','앞의 글 **(내용)** 뒤의 글','앞**(내용)**뒤','**내용 (내용)**입니다.','*(내용)*','*[내용]*','*「내용」*','*내용*','**(이것은 *중요한* 내용이다)**','> **(인용 안의 굵은 글씨)**','- **(목록 안의 굵은 글씨)**','## 제목 **(내용)**','| 항목 | 값 |\n|---|---|\n| 항목 | **(내용)** |','`**(내용)**`','\\*\\*(내용)\\*\\*'];
 await fs.writeFile(path.join(data,'books','markdown.md'),fixtures.join('\n\n'));books.push({id:'markdown',title:'Markdown fixtures',author:'Author',format:'md',fileName:'markdown.md',settings:{mode:'scroll'}});
 const tocMd='# 서론\n\n'+('문단 내용. Contents.\n\n'.repeat(25))+'## 개요\n\n'+('Section body.\n\n'.repeat(25))+'### 세부\n\n'+('Details.\n\n'.repeat(25))+'## 개요\n\n'+('Second overview.\n\n'.repeat(25))+'# 결론\n\n'+('Conclusion.\n\n'.repeat(10));
 await fs.writeFile(path.join(data,'books','open-target.txt'),'External TXT file.');await fs.copyFile(path.join(data,'books','toc3.epub'),path.join(data,'books','UPPER.EPUB'));
 await fs.writeFile(path.join(data,'books','mdtoc.md'),tocMd);books.push({id:'mdtoc',title:'Markdown TOC',author:'Author',format:'md',fileName:'mdtoc.md',settings:{mode:'scroll'}});
 // Small real text PDF, independent of optional Python/encryption fixture packages.
 const stream='BT /F1 18 Tf 30 500 Td (PDF reading click fixture) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let pdf='%PDF-1.4\n';const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`}const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
 await fs.writeFile(path.join(data,'books','clickpdf.pdf'),pdf);books.push({id:'clickpdf',title:'PDF click',author:'Test',format:'pdf',fileName:'clickpdf.pdf',settings:{mode:'single'}});
 await fs.writeFile(path.join(data,'books','fit.md'),tocMd);
 books.push({id:'title-fade',title:'A very long book title with Korean 한국어 and repeated text '.repeat(12),author:'Author',format:'md',fileName:'fit.md',settings:{mode:'scroll'}});
 await fs.writeFile(path.join(data,'library.json'),JSON.stringify({books:books.map(book=>({...book,addedAt:1,lastOpenedAt:0,position:''})),annotations:[],preferences:{libraryView:'grid',locale:'en'}}));
 for(const phase of (process.env.EDUBA_REGRESSION_PHASES||'finished,finished-restart,finished-reduced,reading-click,mode-location,toc,toc-restart,toc-current,merge,align,defaults,tabs,search,search-reading,footnote,covers,covers-reduced,markdown,markdown-toc,markdown-pagination,markdown-pagination-restart,fit-info,fit-info-restart,scroll-info-epub').split(','))await new Promise((resolve,reject)=>{
  const child=spawn(require('electron'),['tests/readerRegression.electron.cjs'],{cwd:process.cwd(),env:{...process.env,EDUBA_REGRESSION_ROOT:root,EDUBA_REGRESSION_PHASE:phase},stdio:'inherit'});const timeout=setTimeout(()=>{child.kill();reject(Error(phase+' timeout'))},150000);child.on('exit',code=>{clearTimeout(timeout);code===0?resolve():reject(Error(phase+' failed: '+code))});child.on('error',reject);
 });
 console.log('Reader regression cases passed.');
}finally{await fs.rm(root,{recursive:true,force:true})}
