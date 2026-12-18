import MarkdownIt from 'markdown-it';
import cjkFriendly from 'markdown-it-cjk-friendly';
import DOMPurify from 'dompurify';
import type Token from 'markdown-it/lib/token.mjs';
export interface MarkdownTocItem {id:string;href:string;label:string;headingNumber?:string;subitems:MarkdownTocItem[]}
// Both rendering and TOC use the same parser tokens, so code blocks and escaped
// heading syntax can never accidentally become navigation entries.
// ==highlight== and [^n] footnotes: the syntax of Markdown exported with highlights and notes
// (Obsidian/Typora compatible), so those files read back with marks and footnote popups.
function highlightsAndFootnotes(md:MarkdownIt){
  md.inline.ruler.before('emphasis','mark',(state,silent)=>{
    const start=state.pos,src=state.src;if(src.charCodeAt(start)!==0x3d||src.charCodeAt(start+1)!==0x3d)return false;
    const end=src.indexOf('==',start+2);if(end<0||end===start+2||end>state.posMax)return false;
    if(!silent){state.push('mark_open','mark',1);const max=state.posMax;state.pos=start+2;state.posMax=end;state.md.inline.tokenize(state);state.posMax=max;state.push('mark_close','mark',-1)}
    state.pos=end+2;return true;
  });
  md.block.ruler.before('reference','footnote_definition',(state,startLine,endLine,silent)=>{
    const first=state.src.slice(state.bMarks[startLine]+state.tShift[startLine],state.eMarks[startLine]);
    const match=/^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(first);if(!match)return false;if(silent)return true;
    const lines=[match[2]];let line=startLine+1;
    while(line<endLine&&state.sCount[line]>=4){lines.push(state.src.slice(state.bMarks[line]+state.tShift[line],state.eMarks[line]));line++}
    (state.env.footnotes??={})[match[1]]=lines.join('\n');state.line=line;return true;
  });
  md.inline.ruler.after('mark','footnote_ref',(state,silent)=>{
    const match=/^\[\^([^\]\s]+)\]/.exec(state.src.slice(state.pos));if(!match||!state.env.footnotes?.[match[1]])return false;
    if(!silent){const order:string[]=(state.env.footnoteOrder??=[]);if(!order.includes(match[1]))order.push(match[1]);state.push('footnote_ref','',0).meta={label:match[1],number:order.indexOf(match[1])+1}}
    state.pos+=match[0].length;return true;
  });
  const slug=(label:string)=>label.replace(/[^\p{L}\p{N}_-]/gu,'-');
  md.renderer.rules.footnote_ref=(tokens,index)=>{const {label,number}=tokens[index].meta;return `<sup class="footnote-ref"><a href="#fn-${slug(label)}" id="fnref-${slug(label)}">${number}</a></sup>`};
  md.core.ruler.push('footnote_section',state=>{
    const order:string[]=state.env.footnoteOrder||[];if(!order.length)return;
    const token=new state.Token('footnote_section','',0);token.meta={order};state.tokens.push(token);
  });
  md.renderer.rules.footnote_section=(tokens,index,_options,env)=>`<section class="footnotes"><ol>${(tokens[index].meta.order as string[]).map(label=>`<li id="fn-${slug(label)}">${md.renderInline(env.footnotes[label]||'')}</li>`).join('')}</ol></section>`;
}
const parser=new MarkdownIt({html:false,linkify:true,typographer:true}).use(cjkFriendly).use(highlightsAndFootnotes);
const plain=(tokens:Token[]):string=>tokens.map(token=>token.children?plain(token.children):['text','code_inline','image'].includes(token.type)?token.content:token.type==='softbreak'?' ':'').join('');
export function parseMarkdownDocument(source:string){
  let secondLevelCount=0;
  const env={},tokens=parser.parse(source,env),toc:MarkdownTocItem[]=[],stack:{level:number;item:MarkdownTocItem}[]=[],used=new Set<string>();
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i];if(token.type!=='heading_open')continue;
    const inline=tokens[i+1],label=plain(inline?.children||[]).trim()||inline?.content||'';
    const base=label.normalize('NFC').toLocaleLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,'-').replace(/^-|-$/g,'')||'heading';
    let id=base,count=1;while(used.has(id))id=base+'-'+(++count);used.add(id);token.attrSet('id',id);
    const level=Number(token.tag.slice(1)),item:MarkdownTocItem={id,href:'#'+id,label,subitems:[]};
    // Presentation only. Keep the source, slug, quote offsets and TOC label intact.
    if(level===2){
      item.headingNumber=String(++secondLevelCount).padStart(2,'0');
      token.attrSet('data-heading-number',item.headingNumber);
    }
    while(stack.length&&stack[stack.length-1].level>=level)stack.pop();
    if(stack.length)stack[stack.length-1].item.subitems.push(item);else toc.push(item);stack.push({level,item});
  }
  for(const token of tokens){
    if(!token.map||token.level!==0||!['heading_open','paragraph_open','bullet_list_open','ordered_list_open','blockquote_open','table_open','fence','code_block'].includes(token.type))continue;
    token.attrSet('data-source-start',String(token.map[0]));token.attrSet('data-source-end',String(token.map[1]));
  }
  return {html:parser.renderer.render(tokens,parser.options,env),toc};
}
export function parseMarkdown(source:string){return parseMarkdownDocument(source).html}
export function renderMarkdownDocument(source:string){const result=parseMarkdownDocument(source);return {...result,html:DOMPurify.sanitize(result.html)}}
export function renderMarkdown(source:string){return renderMarkdownDocument(source).html}
