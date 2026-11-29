const {app,dialog}=require('electron');const fs=require('node:fs/promises'),path=require('node:path');const root=process.env.EDUBA_EDITOR_ROOT;process.env.FOLIO_TEST_DATA=path.join(root,'data');const setPath=app.setPath.bind(app);app.setPath=(k,v)=>setPath(k,k==='userData'?path.join(root,'pdfUserData'):v);
let nextPath,cancel=false;const saveDialogDefaults=[];dialog.showSaveDialog=async(_owner,options)=>{saveDialogDefaults.push(options.defaultPath);return {canceled:cancel,filePath:cancel?undefined:nextPath}};dialog.showMessageBox=async(_w,options)=>{throw Error(options.message)};
const printed=[];
let started=false;app.on('browser-window-created',(_event,w)=>{if(started){const print=w.webContents.printToPDF.bind(w.webContents);w.webContents.printToPDF=async options=>{printed.push(await w.webContents.executeJavaScript(`({font:getComputedStyle(document.body).fontSize,cover:!!document.querySelector('.print-cover'),size:[...document.styleSheets].flatMap(s=>[...s.cssRules]).find(r=>r.cssText.startsWith('@page'))?.cssText})`));return print(options)};w.webContents.on('console-message',(_e,level,text)=>{if(level>=2)console.error(text)});return}started=true;w.hide();w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{try{
 const js=code=>w.webContents.executeJavaScript(code);const wait=ms=>new Promise(r=>setTimeout(r,ms));for(let i=0;i<100&&!await js(`document.querySelector('.library')!==null`);i++)await wait(50);
 // Malformed device-local preferences must not prevent export options opening.
 for(const raw of ['null','[]','"invalid"','{broken']){
  await fs.writeFile(path.join(root,'data','pdf-export.json'),raw);
  const fallback=await js(`window.reader.getPdfPreferences()`);
  if(fallback.paperSize!=='A4'||fallback.fontSize!==15)throw Error('Malformed PDF preferences did not fall back');
 }
 const before=await js(`window.reader.load()`);
 for(const id of ['md','txt','epub','mobi']){
  nextPath=path.join(root,'outputs',id+'.pdf');
  if(id==='md'){
   await js(`document.querySelector('[data-book-cover="md"]').closest('article').querySelector('[title="Book Settings"]').click()`);
   await js(`[...document.querySelectorAll('.book-file-actions button')].find(b=>b.textContent==='Export as PDF').click()`);
   await js(`(()=>{const s=document.querySelector('.pdf-export-options select');s.value='Letter';s.dispatchEvent(new Event('change',{bubbles:true}));const input=document.querySelector('.pdf-export-options input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'18');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
   cancel=true;await js(`document.querySelector('.pdf-export-options .primary').click()`);await wait(150);if(!await js(`!!document.querySelector('.pdf-export-options')`))throw Error('Cancel closed settings');cancel=false;
   await js(`document.querySelector('.pdf-export-options .primary').click()`);
   for(let i=0;i<600;i++){if(await js(`!document.querySelector('.book-details-panel')`))break;if(await js(`document.querySelector('.error')!==null`))throw Error(await js(`document.querySelector('.error').textContent`));await wait(50)}
   await fs.access(nextPath);const remembered=await js(`window.reader.getPdfPreferences()`);if(remembered.paperSize!=='Letter'||remembered.fontSize!==18)throw Error('PDF options not persisted '+JSON.stringify(remembered));if(await js(`!!document.querySelector('.book-details-panel')`))throw Error('PDF success did not close settings');if(printed.at(-1).font!=='24px')throw Error('18pt font not applied');
  }else if(!await js(`window.reader.exportPdf('${id}')`))throw Error('PDF export canceled');
  if(id==='txt'&&path.dirname(saveDialogDefaults.at(-1))!==path.join(root,'outputs'))throw Error('Last PDF directory not restored');
  const bytes=await fs.readFile(nextPath);if(bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid PDF '+id);
 }
 for(const [paper,width,height] of [['A4',595.28,841.89],['A5',419.53,595.28],['B5',498.9,708.66],['Letter',612,792],['Legal',612,1008]]){
  nextPath=path.join(root,'outputs',paper+'.pdf');await js(`window.reader.exportPdf('txt',{paperSize:'${paper}',fontSize:12})`);const raw=(await fs.readFile(nextPath)).toString('latin1');const box=raw.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);if(!box||Math.abs(Number(box[1])-width)>2||Math.abs(Number(box[2])-height)>2)throw Error('Wrong paper dimensions '+paper+': '+box);if(printed.at(-1).font!=='16px')throw Error('12pt font not applied');
 }
 const JSZip=require('jszip');const original=await fs.readFile(path.join(root,'data','books','original.epub'));
 for(const version of [3,2]){
  const zip=await JSZip.loadAsync(original);const chapter=(await zip.file('OPS/Text/a.xhtml').async('string')).replace(/<img[^>]*>/g,'');zip.file('OPS/Text/a.xhtml',chapter);
  if(version===2)zip.file('OPS/book.opf',(await zip.file('OPS/book.opf').async('string')).replace('properties="cover-image"','').replace('</metadata>','<meta name="cover" content="cover"/></metadata>'));
  await fs.writeFile(path.join(root,'data','books','original.epub'),await zip.generateAsync({type:'nodebuffer'}));nextPath=path.join(root,'outputs','cover'+version+'.pdf');await js(`window.reader.exportPdf('epub')`);if(!printed.at(-1).cover)throw Error('Metadata-only cover missing EPUB '+version);
 }
 await fs.writeFile(path.join(root,'data','books','original.epub'),original);nextPath=path.join(root,'outputs','cover-existing.pdf');await js(`window.reader.exportPdf('epub')`);if(printed.at(-1).cover)throw Error('Duplicate cover inserted');
 const after=await js(`window.reader.load()`);for(const original of before.books){const now=after.books.find(b=>b.id===original.id);if(now.position!==original.position||JSON.stringify(now.settings)!==JSON.stringify(original.settings))throw Error('Reader state changed during PDF export')}
 console.log('PASS: PDF options, five actual paper dimensions, 12/18pt type, cancel/success menu behavior, EPUB 2/3 metadata covers without duplicates, MD/TXT/EPUB/MOBI exports and unchanged Reader state');app.quit();
 }catch(error){console.error(error);app.exit(1)}})});require(path.join(process.cwd(),'dist-electron/main.cjs'));
