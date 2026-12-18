import {edubaTypography} from './edubaTypography';
import {modeLayout,type Settings} from '../shared/types';
import {readerFontFaces,readerFontStackFor} from './fonts';
export function applyEpubStyles(rendition:any, settings:Settings){
  const readerFontStack=readerFontStackFor(settings);
  const color=settings.theme==='dark'?'#e9e0d4':settings.theme==='eduba'?'#20201f':'#35302a';
  rendition.themes.font(readerFontStack);
  rendition.themes.fontSize(`${modeLayout(settings).fontSize}px`);
  rendition.themes.override('line-height',String(modeLayout(settings).lineHeight),true);
  rendition.themes.override('letter-spacing',`${modeLayout(settings).letterSpacing}px`,true);
  rendition.themes.override('text-align',modeLayout(settings).align,true);
  rendition.themes.override('color',color,true);
  for(const contents of rendition.getContents())styleEpubDocument(contents,settings);
}

export function styleEpubDocument(contents:any,settings:Settings){
  const readerFontStack=readerFontStackFor(settings);
  const doc=contents.document as Document;
  if(!doc?.head)return;
  let style=doc.getElementById('folio-reading-settings') as HTMLStyleElement|null;
  if(!style){style=doc.createElement('style');style.id='folio-reading-settings';doc.head.appendChild(style)}
  const color=settings.theme==='dark'?'#e9e0d4':settings.theme==='eduba'?'#20201f':'#35302a',{pageMargin,verticalMargin}=modeLayout(settings);
  style.textContent=`
    ${readerFontFaces(settings)}
    html, body { color:${color} !important; background:transparent !important; scrollbar-width:none !important; }
    html::-webkit-scrollbar, body::-webkit-scrollbar { display:none !important; }
    body, body * { font-family:${readerFontStack} !important; }
    body { font-size:${modeLayout(settings).fontSize}px !important;
      line-height:${modeLayout(settings).lineHeight} !important; letter-spacing:${modeLayout(settings).letterSpacing}px !important;
      text-align:${modeLayout(settings).align==='justify'?'justify':'start'} !important; padding-top:${verticalMargin}px !important;
      padding-bottom:${verticalMargin}px !important; box-sizing:border-box !important; }
    ${settings.mode==='scroll'?'body { padding-left:0 !important; padding-right:0 !important; }':''}
    :where(p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,figure,table) {
      padding-inline:min(${pageMargin}px, 25%) !important; box-sizing:border-box !important;
      max-width:100% !important; box-decoration-break:clone; -webkit-box-decoration-break:clone;
    }
    p { margin-bottom:${modeLayout(settings).paragraphSpacing}em !important; }
    body :is(:lang(grc),:lang(el),[class~="greek" i],[class~="grc" i]) {
      font-style:normal !important; letter-spacing:normal !important; word-spacing:normal !important;
    }
    ${settings.theme==='eduba'?edubaTypography('body',pageMargin):''}
    ::highlight(folio-search) { background-color:#eab44cbd; color:inherit; }
  `;
  // epub.js owns body padding for its column geometry; text padding belongs to flow blocks.
  applyAlignment(doc,modeLayout(settings).align);
}

// The body's alignment loses to publisher rules on paragraphs (e.g. p{text-align:left} or inline styles), so
// left/start/justified text blocks get the chosen alignment inline. Centred and right-aligned blocks (titles,
// poems, signatures) keep the publisher's layout. Changed blocks remember their original inline value.
const ALIGN_BLOCKS='p,li,dd,dt,blockquote,div,td,th,section,article,aside';
function applyAlignment(doc:Document,align:'left'|'justify'){
  const view=doc.defaultView;if(!view||!doc.body)return; // detached documents (editor preview) have no computed styles
  for(const el of doc.body.querySelectorAll<HTMLElement>('[data-eduba-align]')){
    const original=el.dataset.edubaAlign!;el.style.removeProperty('text-align');if(original)el.style.setProperty('text-align',original.split('|')[0],original.split('|')[1]||'');delete el.dataset.edubaAlign;
  }
  const target=align==='justify'?'justify':'start';
  for(const el of doc.body.querySelectorAll<HTMLElement>(ALIGN_BLOCKS)){
    if(!Array.from(el.childNodes).some(node=>node.nodeType===3&&node.textContent!.trim()))continue; // only blocks holding text directly
    const current=view.getComputedStyle(el).textAlign;
    if(!['left','start','justify','-webkit-left','-webkit-auto'].includes(current)||current===target)continue;
    el.dataset.edubaAlign=el.style.getPropertyValue('text-align')?el.style.getPropertyValue('text-align')+'|'+el.style.getPropertyPriority('text-align'):'';
    el.style.setProperty('text-align',target,'important');
  }
}
