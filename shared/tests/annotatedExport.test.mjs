// Exported copies carry highlights and notes (EPUB spans + EPUB footnotes, Markdown ==mark== + [^n], TXT list).
import {build} from 'esbuild';import path from 'node:path';import fs from 'node:fs';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),JSZip=require('jszip'),{DOMParser}=require('@xmldom/xmldom');
const check=(ok,label)=>{if(!ok)throw Error(label)};
const out=path.resolve('node_modules/.cache');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['src/main/annotatedExport.ts'],bundle:true,platform:'node',format:'cjs',outfile:path.join(out,'annotated-test.cjs'),logLevel:'silent'});
await build({entryPoints:['src/renderer/markdown.ts'],bundle:true,platform:'node',format:'cjs',outfile:path.join(out,'markdown-test.cjs'),logLevel:'silent'});
const {annotatedCopy}=require(path.join(out,'annotated-test.cjs')),{parseMarkdown}=require(path.join(out,'markdown-test.cjs'));
const note=(id,anchor,quote,noteText='',color='#f1ce72')=>({id,bookId:'b',anchor,quote,color,note:noteText,createdAt:1});

// EPUB: chapter 1 body = <h1/> <p>Alpha beta gamma.</p> <p>Delta <b>epsilon</b> zeta.</p>
const zip=new JSZip();zip.file('mimetype','application/epub+zip');
zip.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
zip.file('OPS/content.opf','<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>T</dc:title><dc:language>ko</dc:language></metadata><manifest><item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="Text/c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>');
zip.file('OPS/Text/c1.xhtml','<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>1</title></head><body><h1>Chapter 한국어</h1><p>Alpha beta gamma.</p><p>Delta <b>epsilon</b> zeta.</p></body></html>');
zip.file('OPS/Text/c2.xhtml','<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>2</title></head><body><p>Second chapter text.</p></body></html>');
const epub=await zip.generateAsync({type:'nodebuffer'});
const annotations=[
  note('n1','epubcfi(/6/2[c1]!/4/4/1,:6,:10)','beta','A note on beta'),            // inside one text node
  note('n2','epubcfi(/6/2[c1]!/4/6,/1:0,/3:3)','Delta epsilon zeta'.slice(0,17),'Crosses bold','#a9cfb2'), // across <b>
  note('n3','epubcfi(/6/4[c2]!/4/2/1,:0,:6)','Second'),                          // other chapter, no note
];
const exported=await annotatedCopy({id:'b',format:'epub'},epub,annotations);check(exported,'EPUB copy produced');
const result=await JSZip.loadAsync(exported);check(Object.keys(result.files)[0]==='mimetype','mimetype first');
const c1=await result.file('OPS/Text/c1.xhtml').async('string'),c2=await result.file('OPS/Text/c2.xhtml').async('string');
for(const [name,text] of [['c1',c1],['c2',c2]]){const errors=[];new DOMParser({onError:(l,m)=>{if(l!=='warning')errors.push(m)}}).parseFromString(text,'application/xhtml+xml');check(!errors.length,name+' stays well-formed: '+errors)}
check(/<span class="eduba-highlight"[^>]*>beta<\/span>/.test(c1),'Single-node highlight wrapped');
check(/<span class="eduba-highlight"[^>]*>Delta <\/span><b><span class="eduba-highlight"[^>]*>epsilon<\/span><\/b><span class="eduba-highlight"[^>]*> ze<\/span>/.test(c1),'Highlight across inline markup split into pieces');
check(c1.includes('epub:type="noteref"')&&c1.includes('<aside')&&c1.includes('A note on beta')&&c1.includes('Crosses bold')&&c1.includes('xmlns:epub="http://www.idpf.org/2007/ops"'),'Notes become EPUB footnotes (noteref + aside)');
check((c1.match(/<aside/g)||[]).length===2&&/eduba-note-1[\s\S]*eduba-note-2/.test(c1.slice(c1.indexOf('<aside'))),'Footnotes numbered in reading order');
check(/<span class="eduba-highlight"[^>]*>Second<\/span>/.test(c2)&&!c2.includes('<aside'),'Other chapter highlighted without notes');
check(await annotatedCopy({id:'b',format:'epub'},epub,[])===null,'No annotations: plain copy');

// Markdown
const md='# Title\n\nFirst paragraph with a phrase here.\n\nSecond **bold** paragraph.\n';
const mdOut=(await annotatedCopy({id:'b',format:'md'},Buffer.from(md),[note('m1','0','phrase','Why this phrase'),note('m2','1','Second'),note('m3','1','bold paragraph','Not in source verbatim')])).toString();
check(mdOut.includes('a ==phrase==[^1] here')&&mdOut.includes('==Second==')&&mdOut.includes('[^1]: Why this phrase'),'Markdown highlight and footnote');
check(mdOut.includes('> “bold paragraph”[^2]')&&mdOut.includes('[^2]: Not in source verbatim'),'Unlocatable passage still keeps its note');
const html=parseMarkdown(mdOut);check(html.includes('<mark>phrase</mark>')&&html.includes('class="footnotes"')&&html.includes('Why this phrase'),'Exported Markdown reads back with marks and footnotes');
// TXT
const txtOut=(await annotatedCopy({id:'b',format:'txt'},Buffer.from('One line here.\n\nAnother line.'),[note('t1','0','line here','A note')])).toString();
check(txtOut.includes('line here[1]')&&txtOut.includes('[1] “line here”\n    A note'),'TXT markers and notes list');
console.log('PASS: annotated EPUB/Markdown/TXT export copies (highlights across markup, EPUB footnotes, Markdown round trip)');
