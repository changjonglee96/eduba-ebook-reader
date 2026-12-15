import type {Settings} from '../shared/types';
import {paginationSignature} from './epubPagination';
import {styleEpubDocument} from './epub';

export function stageNextSpread(r:any, host:HTMLElement, currentSettings:()=>Settings) {
  const manager=r.manager;
  const tab=host.closest('.tab-reader');
  const layer=tab?.closest('.reader-layer');
  if(!tab||!layer||document.documentElement.hasAttribute('data-eduba-test-disable-prewarm'))return ()=>{};
  type Staged = {view:any; section:any; signature:string; ready:boolean};
  let prepared:Staged|null=null;
  let timer=0;
  let disposed=false;
  let loading=false;
  r.nativePreparedImageStyles=new WeakSet();
  const signature=()=>{
    const settings=currentSettings();
    return paginationSignature(settings,host.clientWidth,host.clientHeight)+':'+settings.theme;
  };
  const eligible=()=>!disposed&&tab.classList.contains('active')&&host.isConnected&&
    !layer.matches('.reader-parked,.editing')&&
    !document.querySelector('.book-flight')&&manager.layout.name==='reflowable'&&
    manager.layout.divisor===2&&manager.settings.axis==='horizontal'&&
    manager.settings.direction!=='rtl'&&!manager.settings.fullsize;

  function destroy(view:any){
    // IframeView only clears its DOM observers once marked displayed.
    if(view.iframe&&view.contents)view.displayed=true;
    view.destroy();
    view.element.remove();
  }
  function cancel(){
    window.clearTimeout(timer);
    timer=0;
    const previous=prepared;
    prepared=null;
    if(previous?.ready)destroy(previous.view);
  }
  function candidate(){
    if(!eligible())return null;
    const last=manager.views.last();
    const container=manager.container as HTMLElement;
    const delta=manager.layout.delta;
    if(!last?.contents||!delta||container.scrollWidth-container.clientWidth-container.scrollLeft>delta*6)return null;
    const next=last.section.next();
    return next?.linear===true?next:null;
  }

  function schedule(){
    if(disposed||loading)return;
    window.clearTimeout(timer);
    timer=window.setTimeout(()=>{
      timer=0;
      const section=candidate();
      if(!section){
        if(!eligible()||prepared?.section!==manager.views.last()?.section.next())cancel();
        return;
      }
      const geometry=signature();
      if(prepared && prepared.section===section&&prepared.signature===geometry)return;
      cancel();
      const view=manager.createView(section,false);
      // Keep the browsing context in its final DOM parent. The isolated
      // layout instance prevents a staged vertical chapter changing the live one.
      const layout=manager.layout;
      view.layout=Object.assign(Object.create(Object.getPrototypeOf(layout)),layout,{props:{...layout.props}});
      view.settings.nativeWarmStyle=(contents:any)=>{
        void r.adjustImages(contents);
        r.nativePreparedImageStyles.add(contents);
        styleEpubDocument(contents,currentSettings());
      };
      view.element.setAttribute('aria-hidden','true');
      Object.assign(view.element.style,{position:'fixed',left:'-100000px',top:'0',visibility:'hidden',pointerEvents:'none'});
      manager.container.appendChild(view.element);
      const entry:Staged={view,section,signature:geometry,ready:false};
      prepared=entry;
      loading=true;
      void (async()=>{
        try{
          await view.render(manager.request);
          await view.contents?.document.fonts?.ready;
          if(prepared!==entry||!eligible()||signature()!==geometry||view.writingMode?.startsWith('vertical')){
            if(prepared===entry)prepared=null;
            destroy(view);
            return;
          }
          view.expand();
          entry.ready=true;
        }catch{
          if(prepared===entry)prepared=null;
          destroy(view);
        }finally{
          loading=false;
          if(prepared!==entry&&candidate()?.index!==section.index)schedule();
        }
      })();
    },220);
  }

  manager.nativeTakePreparedSpread=(section:any)=>{
    const entry=prepared;
    if(!entry?.ready||entry.section!==section||entry.signature!==signature()||!eligible())return false;
    prepared=null;
    entry.view.element.dataset.edubaPreparedSpread='true';
    manager.nativeCommitPreparedSpread(entry.view);
    return true;
  };
  const visibility=new MutationObserver(()=>{if(!eligible())cancel();else schedule()});
  visibility.observe(tab,{attributes:true,attributeFilter:['class']});
  visibility.observe(layer,{attributes:true,attributeFilter:['class']});
  r.on('rendered',schedule);
  r.on('relocated',schedule);
  // The opening handoff finishes after the initial rendered event.
  window.addEventListener('animationend',schedule,true);
  schedule();
  return ()=>{
    disposed=true;
    cancel();
    visibility.disconnect();
    r.off('rendered',schedule);
    r.off('relocated',schedule);
    window.removeEventListener('animationend',schedule,true);
    delete manager.nativeTakePreparedSpread;
  };
}
