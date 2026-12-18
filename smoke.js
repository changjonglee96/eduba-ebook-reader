const until = async (predicate, description) => {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await predicate();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(description + ': ' + document.body.innerText.slice(0, 600));
};
const selector = query => until(() => document.querySelector(query), query);
await selector('.library');
await window.reader.saveLocale('en');
await until(() => document.documentElement.lang === 'en', 'English UI');
async function searchFor(value){
  (await selector('.reader-top [title="Search in Book"]')).click();
  const input=await selector('.search-panel input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  const button=await until(()=>[...document.querySelectorAll('.search-results button')].find(button=>button.textContent.includes(value)),value);
  button.click();
}
function dismissSearch(){document.querySelector('.search-panel .panel-head button').click()}
const fixture = Uint8Array.from(atob(FIXTURE_BASE64), c => c.charCodeAt(0));
const transfer = new DataTransfer();
transfer.items.add(new File([fixture], 'Benchmark.epub'));
transfer.items.add(new File([Uint8Array.from(atob(PDF_BASE64), c => c.charCodeAt(0))], 'Sample.pdf'));
transfer.items.add(new File(['# Sample Markdown\n\n**(내용)** 문장 [1].'], 'Sample.md'));
document.querySelector('.library-layer').dispatchEvent(new DragEvent('drop', {dataTransfer: transfer, bubbles: true}));
const epub = await selector('.cover-epub[data-book-cover]');
await selector('.cover-md[data-book-cover]');
const id = epub.dataset.bookCover;
epub.click();
const visible = chapter => [...document.querySelectorAll('.book-stage iframe')].some(frame => {
  const heading = frame.contentDocument?.getElementById('chapter-' + chapter);
  if (!heading) return false;
  const rect = frame.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
});
await until(() => visible(0) && !document.querySelector('.book-flight'), 'EPUB and opening animation');
(await selector('[title="Reading Settings"]')).click();
await selector('.settings-panel[aria-hidden="false"]');
for (const theme of ['dark', 'white', 'eduba', 'paper', 'dark']) {
  (await selector('.theme-chip.' + theme)).click();
  await selector('.reading-area.theme-' + theme);
}
for (const [label, mode] of [['Single Page','single'], ['Two Pages','spread'], ['Scroll','scroll']]) {
  (await selector('.settings-panel [title="' + label + '"]')).click();
  await selector('.book-stage.mode-' + mode);
  await until(() => visible(0), 'EPUB content in ' + mode);
}
// Send key equivalents through AppKit, including the hidden tab menu items.
async function cmd(number){
  const handled=await webkit.messageHandlers.reader.postMessage({method:'testReaderShortcut',args:[String(number)]});
  if(!handled)throw Error('Unhandled Cmd+'+number);
}
for(const [index,mode] of [[0,'single'],[1,'spread'],[2,'scroll']]){
  await cmd(index+1);
  const stage=await selector('.book-stage.mode-'+mode);
  await until(()=>visible(0),'EPUB shortcut '+mode);
  const size=stage.style.getPropertyValue('--reader-size');
  await cmd(0);
  if(mode!=='scroll')await until(()=>stage.style.getPropertyValue('--content-height')==='100%','Fit height');
  await cmd(9);
  await until(()=>stage.style.getPropertyValue('--content-width')==='100%','Fit width');
  if(size!==stage.style.getPropertyValue('--reader-size'))throw Error('Fit changed font size');
}
async function verifyTabs(frame){
  const press=(target,n)=>target.dispatchEvent(new target.ownerDocument.defaultView.KeyboardEvent('keydown',{
    key:n===1?'!':'@',code:'Digit'+n,shiftKey:true,bubbles:true,cancelable:true
  }));
  window.nativeReaderEvent('TabAction',{type:'new'});
  await until(()=>document.querySelector('.library-layer:not([inert]) .tab.active'),'active library tab');
  const input=document.createElement('input');
  document.body.appendChild(input);
  if(!press(input,1))throw Error('Intercepted shifted punctuation');
  input.remove();
  press(document.body,1);
  await selector('.reader-layer:not(.reader-parked) .tab:first-child.active');
  if(frame){
    const chapter=await until(()=>[...document.querySelectorAll('.tab-reader.active .epub-host iframe')].find(f=>f.contentDocument?.getElementById('chapter-0')),'active chapter');
    chapter.focus();
    await until(()=>document.activeElement===chapter,'focused EPUB');
    // AppKit receives the restored tab's hit regions on the next layout frame.
    await until(()=>webkit.messageHandlers.reader.postMessage({method:'testReaderShortcut',args:['2','shift']}),'Shift+2 routing');
  }else if(press(document.body,2))throw Error('PDF Shift+2 not handled');
  await until(()=>document.querySelector('.library-layer:not([inert]) .tab.active'),'active library tab');
  document.querySelector('.library-layer .tab.active .tab-close').click();
  await selector('.reader-layer:not(.reader-parked) .book-stage');
}
await until(()=>visible(0),'after mode');await verifyTabs(true);
await searchFor('나무 사이로');
await until(()=>[...document.querySelectorAll('.book-stage iframe')].some(frame=>frame.contentWindow.CSS.highlights.get('folio-search')?.size),'EPUB search range');
dismissSearch();
(await selector('.reader-left [title="Table of Contents"]')).click();
(await until(() => [...document.querySelectorAll('.toc-list button')].find(b => b.textContent === 'Chapter 2' && b.closest('[aria-hidden=false]')), 'Chapter 2 TOC')).click();
await until(() => visible(1), 'Chapter 2').catch(()=>{throw Error(JSON.stringify([...document.querySelectorAll('.book-stage iframe')].map(f=>[f.contentDocument?.body?.innerText.slice(0,40),f.getBoundingClientRect().toJSON()]))) });
await until(async () => {
  const book = (await window.reader.load()).books.find(book => book.id === id);
  return book.settings.theme === 'dark' && book.position.includes('/4/');
}, 'Saved theme and Chapter 2 CFI');
const annotation = {id: 'smoke-note', bookId: id, anchor: 'epubcfi(/6/4!/4/2/1:0)',
  quote: 'Chapter 2', note: 'A native smoke note', color: '#ffdb69', createdAt: Date.now()};
await window.reader.saveAnnotation(annotation);
await until(async () => (await window.reader.load()).annotations.some(note => note.id === annotation.id), 'Annotation persistence');
(await selector('.reader-left .back')).click();
await until(() => !document.querySelector('.reader-layer:not(.reader-parked)') && !document.querySelector('.book-flight'), 'Return to Library');
const md = await selector('.cover-md[data-book-cover]');
const edit = await window.reader.openEditor(md.dataset.bookCover);
await window.reader.updateEditor(edit.id, [{document: '', node: 'source', value: edit.source + '\n\nSaved Markdown'}]);
const saved = await window.reader.saveEditor(edit.id);
await window.reader.closeEditor(edit.id);
if (!saved.inPlace || saved.book.id !== md.dataset.bookCover) throw Error('Text editing did not save in place');
md.click();
await until(() => document.querySelector('.prose strong')?.textContent === '(내용)' &&
  document.querySelector('.prose')?.textContent?.includes('Saved Markdown') && !document.querySelector('.book-flight'), 'Markdown rendering and in-place edit');
await searchFor('(내용) 문장 [1].');
await until(()=>[...document.querySelectorAll('.prose mark.folio-search-hit')].map(m=>m.textContent).join('')==='(내용) 문장 [1].','cross-node literal search');
dismissSearch();
await until(()=>!document.querySelector('.folio-search-hit')&&document.querySelector('.prose strong')?.textContent==='(내용)','preserve Markdown markup');
(await selector('.reader-left .back')).click();
await until(() => !document.querySelector('.reader-layer:not(.reader-parked)') && !document.querySelector('.book-flight'), 'Return from Markdown');
(await selector('.cover-pdf[data-book-cover]')).click();
await until(() => document.querySelector('.pdf-page canvas')?.width > 100 &&
  document.querySelector('.pdf-text-layer')?.textContent?.includes('Eduba PDF fixture'), 'PDF page and text');
await until(()=>!document.querySelector('.book-flight'),'PDF transition');
for(const [n,mode] of [[1,'single'],[2,'spread'],[3,'scroll']]){
  await cmd(n);await selector('.book-stage.mode-'+mode);
}
await cmd(0);await cmd(9);
await verifyTabs();
await until(()=>document.querySelector('.pdf-page canvas')?.width>100,'PDF after tab switch');
const originalCanvas=document.querySelector('.pdf-page canvas');
await searchFor('Eduba');
await selector('.pdf-search-hit');
dismissSearch();
await until(()=>!document.querySelector('.pdf-search-hit'),'clear PDF highlight');
if(originalCanvas!==document.querySelector('.pdf-page canvas'))throw Error('PDF canvas recreated during search');
return 'Library/import, locale, EPUB animation, four themes, three modes, TOC, annotation save, Markdown edit and PDF PASS';
