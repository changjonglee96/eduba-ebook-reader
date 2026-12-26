import {useEffect,useRef,useState} from 'react';
import type {Navigation,SearchResult} from './readerShared';

export function useBookSearch(scope:string,nav:Navigation|null,onError:(value:string)=>void){
  const [state,setState]=useState<{scope:string;query:string;results:SearchResult[]}>({scope:'',query:'',results:[]});
  const [active,setActive]=useState(-1);
  const current=useRef(scope);
  current.current=scope;
  const request=useRef({id:0,timer:0,query:''});
  function cancel(){
    request.current.id++;
    window.clearTimeout(request.current.timer);
  }
  function search(query:string,delay:number){
    cancel();
    if(!nav||!query.trim())return;
    const id=request.current.id;
    const valid=()=>request.current.id===id&&current.current===scope;
    request.current.timer=window.setTimeout(async()=>{
      if(!valid())return;
      try{
        const results=await nav.search(query,valid);
        if(valid())setState({scope,query,results});
      }catch(error){
        if(valid())onError(String(error));
      }
    },delay);
  }
  useEffect(()=>()=>{request.current.query='';cancel()},[scope]);
  useEffect(()=>{
    const refresh=()=>search(request.current.query,0);
    const unsubscribe=nav?.onSearchUpdate?.(refresh);
    if(request.current.query)refresh();
    return ()=>{unsubscribe?.();cancel()};
  },[scope,nav]);
  function run(query:string){
    request.current.query=query;
    nav?.clearSearch();
    setActive(-1);
    setState({scope,query,results:[]});
    search(query,180);
  }
  function clear(){
    request.current.query='';
    nav?.clearSearch();
    setActive(-1);
    cancel();
  }
  return {query:state.scope===scope?state.query:'',results:state.scope===scope?state.results:[],active,setActive,run,clear};
}
