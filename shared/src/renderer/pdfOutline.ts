import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {TocItem} from './readerShared';

type Outline=NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>;
export type PdfTarget={index:number;top:number|null};

// Resolve named destinations and indirect page references without rendering pages.
export async function pdfOutline(doc:PDFDocumentProxy,stopped:()=>boolean){
  const targets=new Map<string,PdfTarget>();
  const pending:{item:TocItem;dest:Outline[number]['dest']}[]=[];
  function tree(nodes:Outline,depth=0):TocItem[]{
    if(depth>64||!Array.isArray(nodes))return [];
    return nodes.map(node=>{
      const item:TocItem={id:'pdf-'+pending.length,label:node.title,href:'',subitems:[]};
      pending.push({item,dest:node.dest});
      item.subitems=tree(node.items,depth+1);
      return item;
    });
  }
  const items=tree(await doc.getOutline()??[]);
  let next=0;
  async function resolve(){
    while(!stopped()&&next<pending.length){
      const {item,dest}=pending[next++];
      try{
        const location=typeof dest==='string'?await doc.getDestination(dest):dest;
        if(!Array.isArray(location)||location[0]==null)continue;
        const [ref,kind]=location;
        const index=typeof ref==='number'?ref:await doc.getPageIndex(ref);
        if(!Number.isInteger(index)||index<0||index>=doc.numPages)continue;
        const y=kind?.name==='XYZ'?location[3]:['FitH','FitBH'].includes(kind?.name)?location[2]:null;
        item.href=item.id;
        targets.set(item.id,{index,top:Number.isFinite(y)?y:null});
      }catch{/* A broken bookmark should not prevent opening the document. */}
    }
  }
  await Promise.all(Array.from({length:Math.min(6,pending.length)},resolve));
  function prune(nodes:TocItem[]):TocItem[]{
    return nodes.filter(item=>{
      item.subitems=prune(item.subitems);
      if(!item.href&&item.subitems.length)item.href=item.subitems[0].href;
      return !!item.href;
    });
  }
  return {items:prune(items),targets};
}
