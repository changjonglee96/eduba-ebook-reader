// Apple Books import against a fixture Books container (never the real one).
import {spawn,execFileSync} from 'node:child_process';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fs.mkdtempSync(path.join(os.tmpdir(),'eduba-apple-'));
const container=path.join(root,'container'),icloud=path.join(root,'icloud');
const sql=(db,statements)=>execFileSync('/usr/bin/sqlite3',[db],{input:statements});
const t=iso=>Date.parse(iso)/1000-978307200; // Core Data seconds
try{
  // Unpacked EPUB folder like Books' iCloud Documents folder: 3 chapters, ids used by the CFIs below.
  const book=path.join(icloud,'Fixture Book.epub');fs.mkdirSync(path.join(book,'META-INF'),{recursive:true});fs.mkdirSync(path.join(book,'OEBPS'));
  fs.writeFileSync(path.join(book,'mimetype'),'application/epub+zip');
  fs.writeFileSync(path.join(book,'META-INF','container.xml'),'<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  for(let c=1;c<=3;c++)fs.writeFileSync(path.join(book,'OEBPS',`c${c}.xhtml`),`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c}</title></head><body><h1 id="h${c}">Chapter ${c}</h1>${Array.from({length:40},(_,p)=>`<p>Paragraph ${c}.${p} 한국어 본문 text for position tests.</p>`).join('')}</body></html>`);
  fs.writeFileSync(path.join(book,'OEBPS','nav.xhtml'),'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Nav</title></head><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Chapter 1</a></li><li><a href="c2.xhtml">Chapter 2</a></li><li><a href="c3.xhtml">Chapter 3</a></li></ol></nav></body></html>');
  fs.writeFileSync(path.join(book,'OEBPS','content.opf'),'<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">fixture</dc:identifier><dc:title>Fixture</dc:title><dc:language>ko</dc:language><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>');
  fs.writeFileSync(path.join(book,'iTunesMetadata.plist'),'<plist/>');
  fs.mkdirSync(path.join(container,'BKLibrary'),{recursive:true});fs.mkdirSync(path.join(container,'AEAnnotation'));
  sql(path.join(container,'BKLibrary','BKLibrary-1-091020131601.sqlite'),`create table ZBKLIBRARYASSET(Z_PK integer primary key, ZASSETID varchar, ZTITLE varchar, ZAUTHOR varchar, ZPATH varchar);
insert into ZBKLIBRARYASSET values(1,'ASSET0000000000000000000000000001','Books Title','Books Author','${book.replace(/'/g,"''")}');
insert into ZBKLIBRARYASSET values(2,'STORE0000000000000000000000000002','Store Book','DRM',null);`);
  const ann=path.join(container,'AEAnnotation','AEAnnotation_v10312011_1727_local.sqlite');
  sql(ann,`create table ZAEANNOTATION(Z_PK integer primary key, ZANNOTATIONASSETID varchar, ZANNOTATIONTYPE integer, ZANNOTATIONDELETED integer, ZANNOTATIONUUID varchar, ZANNOTATIONLOCATION varchar, ZANNOTATIONSELECTEDTEXT varchar, ZANNOTATIONNOTE varchar, ZANNOTATIONSTYLE integer, ZANNOTATIONISUNDERLINE integer, ZANNOTATIONCREATIONDATE timestamp, ZANNOTATIONMODIFICATIONDATE timestamp);
insert into ZAEANNOTATION values(1,'ASSET0000000000000000000000000001',3,0,'POS','epubcfi(/6/6[c3]!/4/40/1,:0,:5)',null,null,0,0,${t('2026-01-01T00:00:00Z')},${t('2026-01-02T00:00:00Z')});
insert into ZAEANNOTATION values(2,'ASSET0000000000000000000000000001',2,0,'H1','epubcfi(/6/2[c1]!/4/4/1,:0,:9)','Paragraph',null,1,0,${t('2026-01-01T00:00:00Z')},${t('2026-01-01T00:00:00Z')});
insert into ZAEANNOTATION values(3,'ASSET0000000000000000000000000001',2,0,'H2','epubcfi(/6/2[c1]!/4/6/1,:0,:9)','Paragraph','A note from Books',3,0,${t('2026-01-01T00:00:00Z')},${t('2026-01-01T00:00:00Z')});
insert into ZAEANNOTATION values(4,'ASSET0000000000000000000000000001',2,1,'H3','epubcfi(/6/2[c1]!/4/8/1,:0,:9)','Paragraph',null,3,0,${t('2026-01-01T00:00:00Z')},${t('2026-01-01T00:00:00Z')});
insert into ZAEANNOTATION values(5,'STORE0000000000000000000000000002',3,0,'POS2','epubcfi(/6/2!/4/2/1,:0,:1)',null,null,0,0,0,0);`);
  const data=path.join(root,'data');fs.mkdirSync(path.join(data,'books'),{recursive:true});
  fs.writeFileSync(path.join(data,'library.json'),JSON.stringify({books:[],annotations:[],preferences:{libraryView:'grid',locale:'en'}}));
  await new Promise((resolve,reject)=>{const child=spawn(require('electron'),['tests/appleBooks.electron.cjs'],{env:{...process.env,EDUBA_APPLE_ROOT:root,EDUBA_APPLE_BOOKS_CONTAINER:container},stdio:'inherit'});const timer=setTimeout(()=>{child.kill();reject(Error('Apple Books test timed out'))},120000);child.on('exit',code=>{clearTimeout(timer);code===0?resolve():reject(Error('Apple Books test failed '+code))})});
}finally{fs.rmSync(root,{recursive:true,force:true})}
