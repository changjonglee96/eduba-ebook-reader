import {useState} from 'react';
import {useLocale} from './useLocale';

export function PageJump({page,jump}:{page:string|null;jump:(target:string)=>boolean}) {
  const [draft,setDraft]=useState<string|null>(null);
  const [invalid,setInvalid]=useState(false);
  const korean=useLocale()==='ko';
  const label=korean?'페이지로 이동':'Go to page';
  return <form className="reader-page-jump" onSubmit={event=>{
    event.preventDefault();
    if(draft===null)return;
    if(!jump(draft.trim())){setInvalid(true);return}
    setDraft(null);setInvalid(false);
    event.currentTarget.querySelector('input')?.blur();
  }}>
    <input aria-label={label} placeholder="—" title={invalid?(korean?'이 페이지를 찾을 수 없습니다':'Page not found'):label}
      aria-invalid={invalid||undefined} value={draft??page??''} maxLength={24}
      onChange={event=>{setDraft(event.target.value);setInvalid(false)}}
      onFocus={event=>event.currentTarget.select()}
      onBlur={()=>{setDraft(null);setInvalid(false)}}
      onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();event.currentTarget.blur()}}}/>
  </form>;
}

export function UpdateCheck(){
  const [checking,setChecking]=useState(false);
  const korean=useLocale()==='ko';
  if(Number(__APP_VERSION__.split('.')[0])<3)return null;
  const bridge=window as Window & {edubaCheckForUpdate?:()=>Promise<void>};
  return <section className="app-update-check"><button className="set-default" type="button" disabled={checking}
    onClick={async()=>{setChecking(true);try{await bridge.edubaCheckForUpdate?.()}finally{setChecking(false)}}}>
    {checking?(korean?'확인 중…':'Checking…'):(korean?'업데이트 확인':'Check for Updates')}
  </button></section>;
}
