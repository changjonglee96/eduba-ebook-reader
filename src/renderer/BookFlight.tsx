import {t} from '../shared/i18n';
import {useLayoutEffect,useRef} from 'react';
import {BookOpen} from 'lucide-react';
import type {Format,Mode,Theme} from '../shared/types';
export type FlightRect={x:number;y:number;width:number;height:number;borderRadius?:string;boxShadow?:string};
export type BookFlightState={
  token:number;bookId:string;direction:'open'|'close';from:FlightRect;to:FlightRect|null;
  title:string;format:Format;theme:Theme;mode:Mode;listView:boolean;reduced:boolean;cover?:string;
  motionDone?:boolean;handoff?:boolean;
};
export function elementRect(element:Element):FlightRect{
  const rect=element.getBoundingClientRect();
  return {x:rect.left,y:rect.top,width:rect.width,height:rect.height};
}

export function BookFlight({flight,onMotionEnd}:{flight:BookFlightState;onMotionEnd:()=>void}){
  const paper=useRef<HTMLDivElement>(null);
  const cover=useRef<HTMLDivElement>(null);
  const done=useRef(onMotionEnd);done.current=onMotionEnd;
  useLayoutEffect(()=>{
    if(!flight.to||!paper.current||!cover.current)return;
    const opening=flight.direction==='open';
    const page=opening?flight.to:flight.from;
    const source=opening?flight.from:flight.to;
    // The cover is always scaled uniformly. Only the independent paper surface
    // changes aspect ratio as it opens into the saved reading geometry.
    const scale=Math.min(page.width*.72/source.width,page.height*.78/source.height,Math.max(260,Math.min(520,innerHeight*.64))/source.height);
    const center={x:(innerWidth-source.width*scale)/2,y:(innerHeight-source.height*scale)/2,width:source.width*scale,height:source.height*scale};
    const pageTransform=(rect:FlightRect)=>`translate(${rect.x-page.x}px,${rect.y-page.y}px) scale(${rect.width/page.width},${rect.height/page.height})`;
    const coverTransform=(rect:FlightRect,rotation=0)=>`translate(${rect.x-page.x}px,${rect.y-page.y}px) scale(${rect.width/source.width}) perspective(1100px) rotateY(${rotation}deg)`;
    const unfoldedScale=Math.min(page.height/source.height,(flight.mode==='spread'?page.width/2:page.width)/source.width);
    const unfolded={x:flight.mode==='spread'?page.x+page.width/2-source.width*unfoldedScale:page.x+(page.width-source.width*unfoldedScale)/2,y:page.y+(page.height-source.height*unfoldedScale)/2,width:source.width*unfoldedScale,height:source.height*unfoldedScale};
    const timing:KeyframeAnimationOptions={duration:flight.reduced?120:opening?760:700,easing:'linear',fill:'forwards'};
    const easeOpen='cubic-bezier(.22,.72,.25,1)';const easeClose='cubic-bezier(.35,.05,.65,1)';
    const paperFrames:Keyframe[]=flight.reduced?[{transform:'none',opacity:opening?0:1},{transform:'none',opacity:opening?1:0}]:opening?
      [{transform:pageTransform(source),opacity:0,offset:0,easing:easeOpen},{transform:pageTransform(center),opacity:0,offset:.46},{transform:pageTransform(center),opacity:0,offset:.56,easing:easeOpen},{transform:'none',opacity:1,offset:1}]:
      [{transform:'none',opacity:0,offset:0},{transform:pageTransform(center),opacity:0,offset:.48},{transform:pageTransform(source),opacity:0,offset:1}];
    const coverFrames:Keyframe[]=flight.reduced?[{transform:coverTransform(center),opacity:opening?1:0},{transform:coverTransform(center),opacity:opening?0:1}]:opening?
      [{transform:coverTransform(source),opacity:1,offset:0,easing:easeOpen},{transform:coverTransform(center),opacity:1,offset:.46},{transform:coverTransform(center),opacity:1,offset:.56,easing:easeOpen},{transform:coverTransform(unfolded,-78),opacity:0,offset:.94},{transform:coverTransform(unfolded,-78),opacity:0,offset:1}]:
      [{transform:coverTransform(unfolded,-78),opacity:0,offset:0,easing:easeOpen},{transform:coverTransform(center),opacity:1,offset:.48},{transform:coverTransform(center),opacity:1,offset:.54,easing:easeClose},{transform:coverTransform(source),opacity:1,offset:1}];
    const paperAnimation=paper.current.animate(paperFrames,timing);
    const coverAnimation=cover.current.animate(coverFrames,timing);
    const stage=opening?null:document.querySelector('.reader-layer .tab-reader.active .book-stage') as HTMLElement|null;
    const oldOrigin=stage?.style.transformOrigin;if(stage)stage.style.transformOrigin='top left';
    const stageAnimation=stage?stage.animate(flight.reduced?[{opacity:1},{opacity:0}]:[{transform:'none',opacity:1,offset:0,easing:easeClose},{transform:pageTransform(center),opacity:0,offset:.48},{transform:pageTransform(source),opacity:0,offset:1}],timing):null;
    paperAnimation.finished.then(()=>done.current()).catch(()=>{});
    return()=>{paperAnimation.cancel();coverAnimation.cancel();stageAnimation?.cancel();if(stage)stage.style.transformOrigin=oldOrigin||''};
  },[flight.token,flight.to]);
  if(!flight.to)return null;
  const opening=flight.direction==='open';
  const page=opening?flight.to:flight.from;
  const source=opening?flight.from:flight.to;
  return <div className={'book-flight theme-'+flight.theme+' flight-'+flight.direction+(flight.handoff?' flight-handoff':'')+(flight.reduced?' reduced-motion':'')} style={{left:page.x,top:page.y,width:page.width,height:page.height}} aria-hidden="true">
    <div ref={paper} className={'flight-paper flight-'+flight.mode} style={{opacity:0}}>
      {flight.mode==='spread'&&<span className="flight-spine"/>}
      {opening&&flight.motionDone&&!flight.handoff&&<span className="flight-wait">{t('reader.opening')}</span>}
    </div>
    <div ref={cover} className={'flight-cover'+(flight.cover?' has-cover':' cover-'+flight.format)+(flight.listView?' flight-list-cover':'')} style={{width:source.width,height:source.height,borderRadius:source.borderRadius,boxShadow:source.boxShadow,opacity:opening?1:0,transform:`translate(${source.x-page.x}px,${source.y-page.y}px)`}}>
      {flight.cover?<img className="flight-cover-image" src={flight.cover} alt=""/>:flight.listView?<BookOpen size={23}/>:<><span className="flight-cover-ornament">✦</span><BookOpen size={34} strokeWidth={1.2}/><strong>{flight.title}</strong><small>{flight.format.toUpperCase()}</small></>}
    </div>
  </div>;
}
