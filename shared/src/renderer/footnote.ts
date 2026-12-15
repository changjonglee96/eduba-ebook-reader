// Decides whether an internal EPUB link is a note reference (shown as a popup) or ordinary
// navigation, and which element holds the note text. Publishers rarely use epub:type="noteref",
// so this combines the signals other readers rely on: a short numeric/symbol label, a <sup>
// wrapper, note-like ids and a back-link from the note to the reference.

const types=(el:Element|null)=>(el?.getAttribute('epub:type')||el?.getAttributeNS('http://www.idpf.org/2007/ops','type')||'').split(/\s+/);
const NOTE_LABEL=/^[[(]?(?:\d{1,4}|[¹²³⁰-⁹]+|[*†‡§]{1,3}|[a-z]|[ivxlc]{1,5})[\])]?\.?$/i;
const NOTE_ID=/(?:^|[^a-z])(?:fn|ftn|footnote|endnote|note|notes|nt|nts|n)[-_]?\d/i;
const BLOCK='[role="doc-footnote"],[role="doc-endnote"],aside,li,dd,p,div,section,blockquote';

export function isNoteReference(link:Element,fragment:string,target:Element|null){
  if(types(link).includes('noteref')||link.getAttribute('role')==='doc-noteref')return true;
  if(!target||/^h[1-6]$/i.test(target.tagName))return false; // numbered chapter lists link to headings
  const note=noteElement(target);
  if([target,note].some(el=>el&&(types(el).some(t=>['footnote','endnote','rearnote','note'].includes(t))||/^doc-(?:foot|end)note$/.test(el.getAttribute('role')||''))))return true;
  const label=(link.textContent||'').trim();
  if(!label||label.length>6||!NOTE_LABEL.test(label))return false; // ordinary text links navigate
  const inSup=!!link.closest('sup')||!!link.querySelector('sup')||/super/.test(link.ownerDocument.defaultView?.getComputedStyle(link).verticalAlign||'');
  return inSup||NOTE_ID.test(fragment)||hasBackLink(link,note||target);
}

function hasBackLink(link:Element,note:Element){
  const ids=[link.id,link.parentElement?.id].filter(Boolean);
  return ids.length>0&&Array.from(note.querySelectorAll('a[href*="#"]')).some(a=>ids.includes(decodeURIComponent((a.getAttribute('href')||'').split('#')[1]||'')));
}

// The note text: the target itself when it is a block, otherwise its nearest reasonably sized block.
export function noteElement(target:Element){
  const block=target.matches(BLOCK)?target:target.closest(BLOCK);
  if(block&&(block.textContent||'').length<=4000&&block.tagName.toLowerCase()!=='body')return block;
  return target.parentElement&&target.parentElement.tagName.toLowerCase()!=='body'?target.parentElement:target;
}
