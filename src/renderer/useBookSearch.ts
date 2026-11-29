import {useEffect,useRef,useState} from 'react';
import type {Navigation,SearchResult} from './readerShared';

// Search belongs to the current book/tab, while panel visibility belongs to App.
export function useBookSearch(scope:string,nav:Navigation|null,onError:(value:string)=>void){
  const [state,setState]=useState<{scope:string;query:string;results:SearchResult[]}>({scope:'',query:'',results:[]});
  const [active,setActive]=useState(-1);
  const current=useRef(scope);current.current=scope;
  const request=useRef({id:0,timer:0});
  const cancel=()=>{request.current.id++;window.clearTimeout(request.current.timer)};
  useEffect(()=>cancel,[scope,nav]);
  function run(query:string){
    nav?.clearSearch();setActive(-1);cancel();
    const id=request.current.id,isCurrent=()=>request.current.id===id&&current.current===scope;
    setState({scope,query,results:[]});
    if(query.trim().length<2)return;
    request.current.timer=window.setTimeout(()=>{if(isCurrent())void nav?.search(query,isCurrent).then(results=>{if(isCurrent())setState({scope,query,results:results||[]})},error=>{if(isCurrent())onError(String(error))})},180);
  }
  function clear(){nav?.clearSearch();setActive(-1);cancel()}
  return {query:state.scope===scope?state.query:'',results:state.scope===scope?state.results:[],active,setActive,run,clear};
}
