import type {Settings} from '../shared/types';
export const koreanFonts=['시스템 기본','AppleMyungjo','Apple SD Gothic Neo','Noto Serif KR','Noto Sans KR','Nanum Myeongjo','Nanum Gothic'];
export const latinFonts=['시스템 기본','Georgia','Times New Roman','Palatino','Iowan Old Style','Baskerville','Helvetica','Arial','Avenir','Noto Serif KR','Apple SD Gothic Neo'];

const local=(name:string)=>`local(${JSON.stringify(name)})`;
const postScriptName:Record<string,string>={
  'Apple SD Gothic Neo':'AppleSDGothicNeo-Regular',
  'Nanum Gothic':'NanumGothic',
  'Nanum Myeongjo':'NanumMyeongjo',
  'Times New Roman':'TimesNewRomanPSMT',
  'Palatino':'Palatino-Roman',
  'Iowan Old Style':'IowanOldStyle-Roman',
  'Arial':'ArialMT',
  'Avenir':'Avenir-Book',
};
const chosen=(name:string,fallbacks:string[])=>[name==='시스템 기본'?null:postScriptName[name]||name,...fallbacks.map(f=>postScriptName[f]||f)].filter((value):value is string=>!!value).filter((value,index,all)=>all.indexOf(value)===index).map(local).join(',');

// Each font pair owns a distinct family, including hidden keep-alive text tabs.
// Hex encoding is deterministic and collision-free for the two preference strings.
export function readerFontFamily(settings:Settings){return 'Folio Reader Composite '+Array.from(JSON.stringify([settings.koreanFontFamily,settings.latinFontFamily])).map(c=>c.codePointAt(0)!.toString(16)).join('-')}
export function readerFontStackFor(settings:Settings){return JSON.stringify(readerFontFamily(settings))+', '+fallbackFontStack}

export function readerFontFaces(settings:Settings){
  const korean=chosen(settings.koreanFontFamily,['AppleMyungjo','Apple SD Gothic Neo','Noto Serif KR','Noto Sans KR']);
  const latin=chosen(settings.latinFontFamily,['Georgia','Times New Roman','Arial']);
  return `
    @font-face { font-family:${JSON.stringify(readerFontFamily(settings))}; src:${korean};
      unicode-range:U+1100-11FF,U+3130-318F,U+A960-A97F,U+AC00-D7AF,U+D7B0-D7FF; }
    @font-face { font-family:${JSON.stringify(readerFontFamily(settings))}; src:${latin};
      unicode-range:U+0000-024F,U+0300-036F,U+1E00-1EFF,U+2018-201F,U+2C60-2C7F,U+A720-A7FF,U+AB30-AB6F; }
    /* Keep Greek and polytonic Greek out of the full-width CJK fallback. */
    @font-face { font-family:${JSON.stringify(readerFontFamily(settings))};
      src:local("TimesNewRomanPSMT"),local("Times New Roman"),local("Palatino-Roman");
      unicode-range:U+0370-03FF,U+1F00-1FFF; }
  `;
}

const fallbackFontStack='AppleMyungjo, "Apple SD Gothic Neo", "Noto Serif KR", Georgia, "Times New Roman", "Apple Color Emoji", serif';
