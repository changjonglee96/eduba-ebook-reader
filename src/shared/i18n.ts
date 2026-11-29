import {ko,type TranslationKey} from './locales/ko';
import {en} from './locales/en';
export type {TranslationKey};
export type Locale='ko'|'en';
type Params=Record<string,string|number>;
let current:Locale='ko';
const listeners=new Set<()=>void>();
export const getLocale=()=>current;
export function setLocale(locale:Locale){if(locale!==current){current=locale;listeners.forEach(listener=>listener())}}
export function subscribeLocale(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}}
export function translate(locale:Locale,key:TranslationKey,params:Params={}){return (locale==='en'?en[key]:ko[key]).replace(/\{(\w+)\}/g,(match,name)=>String(params[name]??match))}
export function t(key:TranslationKey,params:Params={}){return translate(current,key,params)}
export function localeTag(){return current==='en'?'en-US':'ko-KR'}
// Error messages cross Electron IPC and may remain visible during a locale switch.
export function message(key:TranslationKey,params:Params={}){return 'eduba-i18n:'+JSON.stringify({key,params})}
export function resolveMessage(value:string){const start=value.indexOf('eduba-i18n:');if(start<0)return value;try{const raw=value.slice(start+11);const end=raw.lastIndexOf('}');const parsed=JSON.parse(raw.slice(0,end+1));if(parsed.key in ko)return t(parsed.key,parsed.params)}catch{}return value}
export function authorLabel(author:string){return !author||author==='저자 미상'?t('common.unknownAuthor'):author}
