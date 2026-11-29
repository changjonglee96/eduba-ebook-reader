// Plain-text books: paragraphs are separated by blank lines. Text that was hard-wrapped at a fixed width
// (most lines inside a paragraph end near the same length) is reflowed so lines can be justified; otherwise
// single line breaks are kept (poetry, lists, deliberately short lines).
const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const UNSPACED=/[\u2e80-\u2fff\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/; // CJK except Hangul: joined without a space

export function isHardWrapped(paragraphs:string[][]){
  const inner=paragraphs.flatMap(lines=>lines.slice(0,-1)).map(line=>line.trim().length).filter(length=>length>0);
  if(inner.length<5)return false;
  const sorted=[...inner].sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];
  if(median<25)return false;
  return inner.filter(length=>length>=median*.7&&length<=median*1.15).length/inner.length>=.75;
}

export function plainTextToHtml(text:string){
  const paragraphs=text.replace(/\r\n?/g,'\n').split(/\n\s*\n/).map(block=>block.split('\n'));
  const reflow=isHardWrapped(paragraphs);
  return paragraphs.map(lines=>{
    if(!reflow)return '<p>'+lines.map(escape).join('<br>')+'</p>';
    let joined='';
    for(const raw of lines){const line=raw.trim();if(!line)continue;joined+=joined&&!(UNSPACED.test(joined.at(-1)!)&&UNSPACED.test(line[0]))?' '+line:line}
    return '<p>'+escape(joined)+'</p>';
  }).join('');
}
