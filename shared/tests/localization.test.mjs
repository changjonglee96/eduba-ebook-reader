import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const JSZip=createRequire(require.resolve('epubjs'))('jszip');

const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-locale-'));
try{
  const bundle=path.join(root,'translations.cjs');await build({entryPoints:['src/shared/i18n.ts'],bundle:true,platform:'node',format:'cjs',outfile:bundle});
  const {setLocale,t,message,resolveMessage,authorLabel}=createRequire(import.meta.url)(bundle);
  const error=message('error.toc',{target:'한글.xhtml#章'});setLocale('en');assert.equal(resolveMessage(`Error invoking remote method: Error: ${error}`),'Table of contents target not found: 한글.xhtml#章');assert.equal(authorLabel('실제 저자'),'실제 저자');setLocale('ko');assert.equal(resolveMessage(error),'목차 대상을 찾을 수 없습니다: 한글.xhtml#章');assert.equal(t('reader.results',{count:3}),'검색 결과 3개');
  const zip=new JSZip();zip.file('mimetype','application/epub+zip');zip.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OPS/book.opf','<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">locale-fixture</dc:identifier><dc:title>한국어 책</dc:title><dc:creator>실제 저자</dc:creator><dc:language>ko</dc:language><meta property="dcterms:modified">2026-09-26T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>');
  zip.file('OPS/nav.xhtml','<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>목차</title></head><body><nav epub:type="toc"><ol><li><a href="chapter.xhtml#intro">제1장 서론</a></li></ol></nav></body></html>');
  zip.file('OPS/chapter.xhtml','<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ko"><head><title>본문</title></head><body><h1 id="intro">제1장 서론</h1><p id="sample">한국어 본문과 English evolution. š ṣ ṭ ḫ ā ī ū <span dir="rtl">עברית</span> <a epub:type="noteref" href="#note1">1</a></p>'+Array.from({length:50},(_,i)=>`<p>읽기 위치 보존 ${i}. A paragraph of readable text for layout testing. 한국어와 영어를 함께 읽습니다.</p>`).join('')+'<aside id="note1" epub:type="footnote"><p>각주 원문 <em>Original note</em></p></aside></body></html>');
  const data=path.join(root,'data');await fs.mkdir(path.join(data,'books'),{recursive:true});await fs.mkdir(path.join(root,'userData'));await fs.mkdir(path.join(root,'sync'));
  await fs.writeFile(path.join(data,'books','fixture.epub'),await zip.generateAsync({type:'nodebuffer'}));
  await fs.writeFile(path.join(data,'library.json'),JSON.stringify({books:[{id:'fixture',title:'한국어 책',author:'실제 저자',format:'epub',fileName:'fixture.epub',addedAt:1,lastOpenedAt:0,position:'',settings:{koreanFontFamily:'Noto Serif KR'},cover:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'}],annotations:[],preferences:{libraryView:'grid'}}));
  const electron=createRequire(import.meta.url)('electron');
  for(const phase of ['interactions','restart'])await new Promise((resolve,reject)=>{const child=spawn(electron,['tests/localization.electron.cjs'],{cwd:process.cwd(),env:{...process.env,EDUBA_LOCALE_ROOT:root,EDUBA_LOCALE_PHASE:phase},stdio:'inherit'});const timeout=setTimeout(()=>{child.kill();reject(new Error(`Locale ${phase} timed out`))},90000);child.on('error',reject);child.on('exit',code=>{clearTimeout(timeout);code===0?resolve():reject(new Error(`Locale ${phase} exited ${code}`))})});
  const saved=JSON.parse(await fs.readFile(path.join(data,'library.json'),'utf8'));assert.equal(saved.preferences.locale,'en');assert.equal(saved.books[0].settings.koreanFontFamily,'Noto Serif KR');
  console.log('Localization and restart regression cases passed.');
}finally{await fs.rm(root,{recursive:true,force:true})}
