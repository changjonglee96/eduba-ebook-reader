import type {Settings} from '../shared/types';
/** CSS columns are the pagination source; saved offsets refer to text, never pixels/pages. */
export class TextPagination {
  private article:HTMLElement;
  private tail:HTMLElement;
  private settings:Settings;
  private anchor=0;
  private anchorInset=0;
  private measuredBlocks=new Map<HTMLElement,string>();
  private geometrySignature='';
  private step=1;
  private pitch=1;
  private totalPages=1;
  private spreads=1;
  private frame=0;
  private disposed=false;
  private observer:ResizeObserver;
  private legacy:number|null=null;
  constructor(private viewport:HTMLElement,settings:Settings,position:string,private changed:(position:string)=>void,private onPages?:(pages:{labels:(string|null)[];total:string}|null)=>void){
    this.article=viewport.querySelector('.prose')!;this.settings=settings;
    try{const saved=JSON.parse(position);if(saved&&typeof saved==='object'&&Number.isFinite(saved.textOffset))this.anchor=Math.max(0,saved.textOffset);else this.legacy=Number(position)||0}catch{this.legacy=Number(position)||0}
    this.tail=document.createElement('span');this.tail.className='text-pagination-tail';this.tail.setAttribute('aria-hidden','true');viewport.append(this.tail);
    this.observer=new ResizeObserver(()=>this.schedule());this.observer.observe(viewport);
    viewport.addEventListener('scroll',this.scrolled);this.article.addEventListener('load',this.schedule,true);
    document.fonts.addEventListener('loadingdone',this.fontsChanged);this.layout();
  }
  update(settings:Settings){this.settings=settings;this.schedule()}
  private schedule=()=>{cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(()=>{this.frame=0;if(!this.disposed)this.layout()})};
  private fontsChanged=()=>{this.geometrySignature='';this.schedule()};
  private resetMeasuredBlocks(){
    for(const [block,value] of this.measuredBlocks)block.style.containIntrinsicSize=value;
    this.measuredBlocks.clear();
  }
  private measureThrough(target:Range|HTMLElement){
    const node=target instanceof Range?target.startContainer:target;
    const blocks:HTMLElement[]=[];
    for(const block of Array.from(this.article.children) as HTMLElement[]){
      blocks.push(block);
      if(block===node||block.contains(node))break;
    }
    // Off-screen blocks use estimated intrinsic heights. Resolve the preceding
    // blocks together, then retain their real fallback sizes when skipping resumes.
    const visibility=blocks.map(block=>block.style.contentVisibility);
    blocks.forEach(block=>{block.style.contentVisibility='visible'});
    const heights=blocks.map(block=>{
      const style=getComputedStyle(block);
      return Math.max(0,block.getBoundingClientRect().height-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-parseFloat(style.borderTopWidth)-parseFloat(style.borderBottomWidth));
    });
    blocks.forEach((block,index)=>{
      if(!this.measuredBlocks.has(block))this.measuredBlocks.set(block,block.style.containIntrinsicSize);
      block.style.containIntrinsicSize='auto '+heights[index]+'px';
      block.style.contentVisibility=visibility[index];
    });
  }
  private nodes(){const out:Text[]=[];const walker=document.createTreeWalker(this.article,NodeFilter.SHOW_TEXT);let node:Node|null;while((node=walker.nextNode()))out.push(node as Text);return out}
  private range(offset:number){const range=document.createRange();const nodes=this.nodes();for(const node of nodes){if(offset<node.length){range.setStart(node,offset);range.setEnd(node,Math.min(node.length,offset+1));return range}offset-=node.length}const last=nodes.at(-1);if(last){range.setStart(last,Math.max(0,last.length-1));range.setEnd(last,last.length);return range}return null}
  private layout(){
    const v=this.viewport,s=this.settings,scroll=s.mode==='scroll';
    const signature=JSON.stringify([s.mode,v.clientWidth,v.clientHeight,s.koreanFontFamily,s.latinFontFamily,s.layoutByMode[s.mode]]);
    if(signature!==this.geometrySignature){this.resetMeasuredBlocks();this.geometrySignature=signature}
    v.style.scrollBehavior='auto';
    if(this.legacy!==null){
      // Previous versions saved vertical pixels even in page modes. Resolve that
      // position in the old continuous layout once before switching to columns.
      v.classList.remove('text-paginated');v.style.padding='';this.article.removeAttribute('style');
      this.article.style.columnCount=this.settings.mode==='spread'?'2':'1';
      v.scrollLeft=0;v.scrollTop=this.legacy;
      const mode=this.settings.mode;this.settings={...this.settings,mode:'scroll'};this.capture();this.settings={...this.settings,mode};
      this.legacy=null;this.article.removeAttribute('style');
    }
    v.classList.toggle('text-paginated',!scroll);
    this.tail.style.display='none';
    if(scroll){this.article.removeAttribute('style');this.step=1;this.spreads=1;v.scrollLeft=0;this.onPages?.(null)}
    else{
      const count=s.mode==='spread'?2:1,gutter=count===2?Math.min(38,Math.max(8,v.clientWidth*.055)):0;
      const margin=Math.min(s.layoutByMode[s.mode].pageMargin,(v.clientWidth-gutter)/count*.28),vertical=Math.min(s.layoutByMode[s.mode].verticalMargin,v.clientHeight*.35);
      const width=Math.max(1,v.clientWidth-2*margin),gap=gutter+2*margin;
      v.style.padding=`${vertical}px ${margin}px`;
      Object.assign(this.article.style,{height:Math.max(1,v.clientHeight-2*vertical)+'px',width:width+'px',columnCount:String(count),columnGap:gap+'px',columnFill:'auto',maxWidth:'none'});
      const column=(width-gap*(count-1))/count,pitch=column+gap;
      const pages=Math.max(1,Math.round((this.article.scrollWidth+gap)/pitch));
      this.pitch=pitch;this.step=pitch*count;this.spreads=Math.ceil(pages/count);this.totalPages=pages;
      Object.assign(this.tail.style,{display:'block',left:((this.spreads-1)*this.step+v.clientWidth-1)+'px'});
      v.scrollTop=0;
    }
    if(scroll)v.style.padding='';
    this.reveal(this.range(this.anchor),scroll?this.anchorInset:0);
    v.dataset.pageStep=String(this.step);v.dataset.pageCount=String(this.totalPages);this.reportPages();
  }
  private reveal(target:Range|HTMLElement|null,inset=0){
    if(!target)return;
    if(this.settings.mode==='scroll')this.measureThrough(target);
    const rect=target.getBoundingClientRect(),v=this.viewport,box=v.getBoundingClientRect();
    if(this.settings.mode==='scroll')v.scrollTop+=rect.top-box.top-parseFloat(getComputedStyle(v).paddingTop)-inset;
    else {const x=rect.left-box.left+v.scrollLeft-parseFloat(getComputedStyle(v).paddingLeft);v.scrollLeft=Math.max(0,Math.min(this.spreads-1,Math.floor((x+1)/this.step)))*this.step;v.scrollTop=0}
  }
  pageIndexOf(target:HTMLElement|null){if(!target||this.settings.mode==='scroll')return null;return Math.max(1,Math.min(this.totalPages,Math.floor((target.getBoundingClientRect().left-this.article.getBoundingClientRect().left+1)/this.pitch)+1))}
  currentPages(){if(this.settings.mode==='scroll')return null;const first=Math.round(this.viewport.scrollLeft/this.step)*(this.settings.mode==='spread'?2:1)+1;return {labels:this.settings.mode==='spread'?[String(first),first+1<=this.totalPages?String(first+1):null]:[String(first)],total:String(this.totalPages)}}
  private reportPages(){if(this.settings.mode==='scroll')return;this.onPages?.(this.currentPages())}
  offsetOf(target:HTMLElement|null){if(!target)return null;let offset=0;for(const node of this.nodes()){if(target.contains(node))return offset;offset+=node.length}return null}
  go(target:Range|HTMLElement,inset=0){
    this.reveal(target,inset);
    this.capture();
    this.reportPages();

  }
  move(direction:number){const v=this.viewport;if(this.settings.mode==='scroll'){
    const height=Math.max(1,v.clientHeight);
    const page=direction>0?Math.floor((v.scrollTop+1)/height)+1:Math.ceil((v.scrollTop-1)/height)-1;
    v.scrollTo({top:Math.max(0,page)*height,behavior:'instant'});
    this.capture();
    this.reportPages();
  }else{v.scrollLeft=Math.max(0,Math.min(this.spreads-1,Math.round(v.scrollLeft/this.step)+direction))*this.step;this.capture();this.reportPages()}}
  private scrolled=()=>{if(!this.frame)this.capture()};
  private capture(){
    const box=this.viewport.getBoundingClientRect();let offset=0;
    for(const node of this.nodes()){
      if(!node.textContent?.trim()){offset+=node.length;continue}
      const range=document.createRange();range.selectNodeContents(node);
      if([...range.getClientRects()].some(r=>r.width>0&&r.bottom>box.top+1&&r.top<box.bottom-1&&r.right>box.left+1&&r.left<box.right-1)){
        // Find the first visible character, including long paragraphs spanning columns.
        let low=0,high=node.length;
        while(low<high){const mid=(low+high)>>1;range.setStart(node,mid);range.setEnd(node,Math.min(node.length,mid+1));const r=range.getBoundingClientRect();const before=this.settings.mode==='scroll'?r.bottom<=box.top+1:r.right<=box.left+1;if(before)low=mid+1;else high=mid}
        this.anchor=offset+low;
        if(this.settings.mode==='scroll'){
          // Reflow must retain the visible character's vertical position, not
          // snap its paragraph to the top and move the search match behind UI.
          const character=Math.min(low,node.length-1);
          range.setStart(node,character);
          range.setEnd(node,character+1);
          this.anchorInset=range.getBoundingClientRect().top-box.top-parseFloat(getComputedStyle(this.viewport).paddingTop);
        }
        this.changed(JSON.stringify({textOffset:this.anchor}));
        this.reportPages();
        return;
      }
      offset+=node.length;
    }
  }
  destroy(){this.disposed=true;cancelAnimationFrame(this.frame);this.observer.disconnect();this.viewport.removeEventListener('scroll',this.scrolled);this.article.removeEventListener('load',this.schedule,true);document.fonts.removeEventListener('loadingdone',this.fontsChanged);this.tail.remove();this.resetMeasuredBlocks()}
}
