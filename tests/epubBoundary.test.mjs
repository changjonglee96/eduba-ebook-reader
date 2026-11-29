import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const require=createRequire(import.meta.url);
const JSZip=createRequire(require.resolve('epubjs'))('jszip');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-scroll-boundary-'));
try {
  const zip=new JSZip();
  zip.file('mimetype','application/epub+zip');
  zip.file('META-INF/container.xml','<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file('book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">boundary</dc:identifier><dc:title>Boundary fixture</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>');
  for(const name of ['a','b']){
    zip.file(name+'.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Boundary</title></head><body><h1>'+name+'</h1>'+Array.from({length:60},(_,i)=>'<p>Paragraph '+i+'. '+('한국어 English Hebrew עברית reading. '.repeat(10))+'</p>').join('')+'</body></html>');
  }
  await fs.writeFile(path.join(root,'fixture.epub'),await zip.generateAsync({type:'nodebuffer'}));
  const entry=path.join(root,'entry.ts');
  await fs.writeFile(entry,'export {default as ePub} from '+JSON.stringify(require.resolve('epubjs'))+';\nexport {continuousBoundaryLoader} from '+JSON.stringify(path.resolve('src/renderer/epubAdapter.ts'))+';');
  await build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',globalName:'BoundaryProbe',outfile:path.join(root,'probe.js')});
  const child=spawn(require('electron'),['tests/epubBoundary.electron.cjs'],{env:{...process.env,EDUBA_BOUNDARY_TEST_ROOT:root},stdio:'inherit'});
  const timer=setTimeout(()=>child.kill('SIGKILL'),60000);
  const code=await new Promise(resolve=>child.once('exit',resolve));
  clearTimeout(timer);
  if(code!==0)throw Error('Continuous boundary regression failed');
}finally{
  await fs.rm(root,{recursive:true,force:true});
}
