import type {PaperPage} from './epubPaperPagination';
import type {SearchResult} from './readerShared';
import {literalQuery} from './searchRanges';

// Match page text in reading order, retaining the UTF-16 offsets used by the DOM.
export async function searchSheets(pages:PaperPage[],query:string,isCurrent:()=>boolean){
  const results:SearchResult[]=[];
  const needle=query.trim();
  if(!needle)return results;
  const pattern=literalQuery(needle);
  let deadline=performance.now()+10;
  for(let i=0;i<pages.length;i++){
    const page=pages[i];
    let text=page.text;
    const starts=[0];
    let boundary:SearchResult|undefined;
    for(let j=i+1;j<pages.length&&text.length-page.text.length<needle.length-1;j++){
      const next=pages[j];
      // Adjacent paragraphs can omit the space between their DOM text nodes.
      if(j===i+1&&needle.includes(' ')&&!/\s$/.test(text)&&!/^\s/.test(next.text)){
        const left=text.slice(1-needle.length);
        const joined=left+' '+next.text.slice(0,needle.length-1);
        pattern.lastIndex=0;
        const hit=pattern.exec(joined);
        if(hit&&hit.index<left.length&&hit.index+hit[0].length>left.length+1){
          const from=text.length-left.length+hit.index;
          boundary={page:i+1,location:String(i),anchor:page.anchor,textOffset:from,
            query:hit[0],label:'',text:joined,parts:[
              {anchor:page.anchor,from,text:text.slice(from)},
              {anchor:next.anchor,from:0,text:next.text.slice(0,hit.index+hit[0].length-left.length-1)}
            ]};
        }
      }
      starts.push(text.length);
      text+=next.text.slice(0,needle.length-1);
    }
    pattern.lastIndex=0;
    let match:RegExpExecArray|null;
    while((match=pattern.exec(text))&&match.index<page.text.length){
      const end=match.index+match[0].length;
      const result:SearchResult={
        page:i+1,location:String(i),anchor:page.anchor,textOffset:match.index,query:match[0],
        label:'',text:text.slice(Math.max(0,match.index-35),end+45)
      };
      if(end>page.text.length){
        result.parts=[];
        for(let k=0;k<starts.length&&starts[k]<end;k++){
          const sheet=pages[i+k];
          const from=Math.max(0,match.index-starts[k]);
          result.parts.push({anchor:sheet.anchor,from,text:sheet.text.slice(from,end-starts[k])});
        }
      }
      results.push(result);
    }
    if(boundary)results.push(boundary);
    if(performance.now()>deadline){
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      if(!isCurrent())return [];
      deadline=performance.now()+10;
    }
  }
  return results;
}
