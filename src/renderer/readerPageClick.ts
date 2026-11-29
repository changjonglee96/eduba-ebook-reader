// Reading-surface interactions dismiss controls without consuming the gesture.
// No wheel/scroll listener: ordinary scrolling never dismisses the menus.
export function observeReadingInteractions(document:Document,options:{contains:(node:Node)=>boolean;onInteraction:(y:number)=>void}){
  const pointer=(event:PointerEvent)=>{if(options.contains(event.target as Node))options.onInteraction(event.clientY)};
  const input=(event:Event)=>{if(options.contains(event.target as Node))options.onInteraction(0)};
  let previous:{anchor:Node|null;focus:Node|null;start:number;end:number}|undefined;
  const selection=()=>{
    const value=document.defaultView?.getSelection();
    if(!value||value.isCollapsed){previous=undefined;return}
    const next={anchor:value.anchorNode,focus:value.focusNode,start:value.anchorOffset,end:value.focusOffset};
    const changed=!previous||Object.keys(next).some(key=>next[key as keyof typeof next]!==previous![key as keyof typeof next]);previous=next;
    if(changed&&((value.anchorNode&&options.contains(value.anchorNode))||(value.focusNode&&options.contains(value.focusNode))))options.onInteraction(0);
  };
  document.addEventListener('pointerdown',pointer,true);
  document.addEventListener('input',input,true);
  document.addEventListener('selectionchange',selection);
  return()=>{document.removeEventListener('pointerdown',pointer,true);document.removeEventListener('input',input,true);document.removeEventListener('selectionchange',selection)};
}
