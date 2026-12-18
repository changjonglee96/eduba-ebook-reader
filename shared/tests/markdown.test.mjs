import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-markdown-'));
try{
 const output=path.join(temp,'markdown.cjs');await build({entryPoints:['src/renderer/markdown.ts'],bundle:true,platform:'node',format:'cjs',outfile:output});const {parseMarkdown,parseMarkdownDocument}=createRequire(import.meta.url)(output);
 const texts=['내용','내용 (내용)','내용(내용)','(내용)','[내용]','{내용}','「내용」','『내용』','“내용”','‘내용’','〈내용〉','《내용》','(content)','(내용 content)','(content 내용)','내용입니다.','내용, 그리고 내용',...['：','；','，','。','·'].map(p=>'내용'+p)];
 for(const text of texts){assert.ok(parseMarkdown(`**${text}**`).includes(`<strong>${text}</strong>`),text);assert.ok(parseMarkdown(`앞**${text}**뒤`).includes(`<strong>${text}</strong>`),'CJK boundary '+text)}
 for(const text of ['(내용)','[내용]','「내용」','내용'])assert.ok(parseMarkdown(`*${text}*`).includes(`<em>${text}</em>`),'italic '+text);
 for(const source of ['이것은 **굵은 글씨**입니다.','앞**내용**뒤','앞의 글 **(내용)** 뒤의 글','**내용 (내용)**입니다.'])assert.ok(parseMarkdown(source).includes('<strong>'),source);
 assert.ok(parseMarkdown('**(이것은 *중요한* 내용이다)**').includes('<strong>(이것은 <em>중요한</em> 내용이다)</strong>'));
 for(const source of ['> **(인용 안의 굵은 글씨)**','- **(목록 안의 굵은 글씨)**','## 제목 **(내용)**','| 항목 | 값 |\n|---|---|\n| 항목 | **(내용)** |'])assert.ok(parseMarkdown(source).includes('<strong>'),source);
 assert.ok(parseMarkdown('`**(내용)**`').includes('<code>**(내용)**</code>'));
 assert.match(parseMarkdown('\\*\\*(내용)\\*\\*').trim(),/^<p(?: data-source-start="0" data-source-end="1")?>\*\*\(내용\)\*\*<\/p>$/);
 assert.ok(!parseMarkdown('```\n**(내용)**\n```').includes('<strong>'));
 assert.ok(!parseMarkdown('<script>alert(1)</script>').includes('<script>'));
 const headings=parseMarkdownDocument("# **서론**\n\n## 개요\n\n### `세부`\n\n## 개요\n\n# עברית\n\nSetext\n======\n\n```\n# no heading\n```");
 assert.deepEqual(headings.toc[0].subitems.map(x=>x.headingNumber),['01','02']);
 assert.equal(headings.toc[0].headingNumber,undefined);
 assert.equal(headings.toc[0].subitems[0].subitems[0].headingNumber,undefined);
 assert.equal(headings.html.match(/data-heading-number=/g)?.length,2);
 assert.equal(headings.toc.length,3);assert.equal(headings.toc[0].label,'서론');assert.equal(headings.toc[0].subitems[0].subitems[0].label,'세부');assert.equal(headings.toc[0].subitems[1].id,'개요-2');assert.ok(headings.html.includes('id="עברית"'));assert.ok(!JSON.stringify(headings.toc).includes('no heading'));
 console.log('Markdown emphasis fixtures passed (CJK, punctuation, nested formatting, escapes and code).');
}finally{await fs.rm(temp,{recursive:true,force:true})}
