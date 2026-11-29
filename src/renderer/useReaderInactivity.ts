import {useEffect,useRef,type RefObject} from 'react';

export function useReaderInactivity({bookId,editing,visible,blocked,hovered,activity,onIdle}:{bookId:string|null;editing:boolean;visible:boolean;blocked:boolean;hovered:RefObject<boolean>;activity:number;onIdle:()=>void}){
  const callback=useRef(onIdle);callback.current=onIdle;
  useEffect(()=>{
    if(!bookId||editing||!visible)return;
    let lastActivity=performance.now(),pointerHeld=false;
    const touch=()=>{lastActivity=performance.now()};
    const down=()=>{pointerHeld=true;touch()},up=()=>{pointerHeld=false;touch()};
    const events=['pointermove','click','wheel','keydown','input','change','focusin','scroll'] as const;
    for(const event of events)window.addEventListener(event,touch,true);
    window.addEventListener('pointerdown',down,true);window.addEventListener('pointerup',up,true);window.addEventListener('pointercancel',up,true);window.addEventListener('focus',touch);
    const timer=window.setInterval(()=>{
      if(document.hidden||!document.hasFocus()||pointerHeld||hovered.current||blocked)return;
      if(document.querySelector('.reader-context,.reader-note-popover,.reader-footnote-popover,.reader-top:hover,.toc-panel:hover,.settings-panel:hover'))return;
      const focused=document.activeElement;
      if(focused?.matches('input,textarea,select,[contenteditable="true"],[contenteditable="plaintext-only"]')&&focused.closest('.reader-layer'))return;
      if(performance.now()-lastActivity>=5000)callback.current();
    },250);
    return()=>{clearInterval(timer);for(const event of events)window.removeEventListener(event,touch,true);window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',up,true);window.removeEventListener('focus',touch)};
  },[bookId,editing,visible,blocked,hovered,activity]);
}
