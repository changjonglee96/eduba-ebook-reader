import type {TextAnchor} from './textAnchor';
import type {EditorAPI} from './editor';
import type {Locale} from './i18n';
export type Format = 'epub'|'mobi'|'pdf'|'md'|'txt';
export type Mode = 'single'|'spread'|'scroll';
export type Theme = 'paper'|'white'|'dark'|'eduba';
export type LibraryView = 'grid'|'list';
// Reading-surface geometry is per mode and device-local: size plus the page margins.
// Scroll mode keeps verticalMargin as a fixed value (it has no setting).
// Per reading mode: the text settings (size, line/letter/paragraph spacing, alignment) and the reading surface
// (content size, margins). Theme, backdrop and fonts are shared by all modes.
export interface LayoutDimensions {fontSize:number;lineHeight:number;letterSpacing:number;paragraphSpacing:number;align:'left'|'justify';contentWidth:number;contentHeight:number;fitWidth:boolean;fitHeight:boolean;pageMargin:number;verticalMargin:number}
export const MODE_TEXT_KEYS=['fontSize','lineHeight','letterSpacing','paragraphSpacing','align'] as const;
export type LayoutByMode=Record<Mode,LayoutDimensions>;
export const MIN_PDF_ZOOM=.2;
export type PaperSettings=Pick<Settings,'mode'|'layoutByMode'|'koreanFontFamily'|'latinFontFamily'|'backdrop'|'pdfZoom'|'pdfFit'>;
export interface Settings {paperSettings?:PaperSettings;epubPageStyle?:'epub'|'pdf';tocExpanded?:string[];pdfZoom?:number;pdfFit?:'page'|'width';mode:Mode;theme:Theme;koreanFontFamily:string;latinFontFamily:string;layoutByMode:LayoutByMode;backdrop?:'default'|'black'}
const TEXT_DEFAULTS={fontSize:23,lineHeight:1.72,letterSpacing:0,paragraphSpacing:1.1,align:'justify' as const};
export const defaults:Settings={mode:'scroll',theme:'eduba',koreanFontFamily:'Apple SD Gothic Neo',latinFontFamily:'Georgia',layoutByMode:{single:{...TEXT_DEFAULTS,fitWidth:false,fitHeight:false,contentWidth:960,contentHeight:1250,pageMargin:52,verticalMargin:58},spread:{...TEXT_DEFAULTS,fitWidth:false,fitHeight:false,contentWidth:1600,contentHeight:1250,pageMargin:50,verticalMargin:58},scroll:{...TEXT_DEFAULTS,fitWidth:false,fitHeight:false,contentWidth:960,contentHeight:1250,pageMargin:80,verticalMargin:48}},backdrop:'default'};
export function modeLayout(settings:Settings,mode:Mode=settings.mode):LayoutDimensions{return settings.layoutByMode[mode]}
export type ReaderAppearance = {theme: Theme; backdrop: NonNullable<Settings['backdrop']>};
export type ReaderDefaults = Partial<Record<Mode, LayoutDimensions>> & Partial<ReaderAppearance> & {pdfModes?:Partial<Record<Mode,PaperSettings>>};
// Per-mode reading defaults chosen with "Set as Default" (kept per Mac, never synced); built-in values otherwise.
export const effectiveDefault=(mode:Mode,readerDefaults?:ReaderDefaults):LayoutDimensions=>normalizeLayout(readerDefaults?.[mode],defaults.layoutByMode[mode]);
// The values a mode's settings panel shows (Scroll has no content height or top/bottom margin).
export const adjustableKeys=(mode:Mode):(keyof LayoutDimensions)[]=>['fontSize','lineHeight','letterSpacing','paragraphSpacing','pageMargin',...(mode==='scroll'?[]:['verticalMargin' as const]),'contentWidth','fitWidth',...(mode==='scroll'?[]:['contentHeight' as const,'fitHeight' as const]),'align'];
export const newBookSettings=(readerDefaults?:ReaderDefaults,mode:Mode=defaults.mode):Settings=>normalizeSettings({
  ...defaults,mode,theme:readerDefaults?.theme,backdrop:readerDefaults?.backdrop,
  layoutByMode:Object.fromEntries(MODES.map(m=>[m,effectiveDefault(m,readerDefaults)]))
});
export const MODES:Mode[]=['single','spread','scroll'];
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const finite=(value:unknown,fallback:number,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;
const font=(value:unknown,fallback:string)=>typeof value==='string'&&value.trim()&&value.length<=256?value:fallback;
function normalizeLayout(value:unknown,base:LayoutDimensions):LayoutDimensions{
  const v=object(value);
  return {fontSize:finite(v.fontSize,base.fontSize,8,96),lineHeight:finite(v.lineHeight,base.lineHeight,1,4),letterSpacing:finite(v.letterSpacing,base.letterSpacing,-5,20),paragraphSpacing:finite(v.paragraphSpacing,base.paragraphSpacing,0,10),align:v.align==='left'||v.align==='justify'?v.align:base.align,
    fitWidth:v.fitWidth===true,fitHeight:v.fitHeight===true,
    contentWidth:finite(v.contentWidth,base.contentWidth,320,100000),contentHeight:finite(v.contentHeight,base.contentHeight,360,100000),pageMargin:finite(v.pageMargin,base.pageMargin,0,240),verticalMargin:finite(v.verticalMargin,base.verticalMargin,0,240)};
}
export function normalizeReaderDefaults(value:unknown):ReaderDefaults{
  const input=object(value),out:ReaderDefaults={};
  for(const mode of MODES){
    const saved=object(input.pdfModes)[mode];
    if(saved&&typeof saved==='object'){
      (out.pdfModes??={})[mode]=paperSettingsOf(normalizeSettings({...object(saved),mode,paperSettings:undefined},true));
    }
  }
  if(input.theme!==undefined)out.theme=normalizeSettings({theme:input.theme}).theme;
  if(input.backdrop!==undefined)out.backdrop=input.backdrop==='black'?'black':'default';
  for(const mode of MODES)if(input[mode]!==undefined)out[mode]=normalizeLayout(input[mode],defaults.layoutByMode[mode]);
  return out;
}
/** Runtime boundary for disk, IPC and sync; also migrates legacy shared preferences. */
export function normalizeSettings(saved:unknown={},paper=false):Settings{
  const current=object(saved),layoutByMode=object(current.layoutByMode);
  const sharedText=Object.fromEntries(MODE_TEXT_KEYS.filter(key=>current[key]!=null).map(key=>[key,current[key]]));
  const top=typeof current.topMargin==='number'?current.topMargin:undefined,bottom=typeof current.bottomMargin==='number'?current.bottomMargin:undefined;
  const legacyVertical=current.verticalMargin??(top!=null&&bottom!=null?(top+bottom)/2:top??bottom);
  const legacy=(mode:Mode)=>({...sharedText,...(current.pageMargin!=null?{pageMargin:current.pageMargin}:{}),...(legacyVertical!=null&&mode!=='scroll'?{verticalMargin:legacyVertical}:{})});
  const layout={} as LayoutByMode;
  for(const mode of MODES){
    const value={...legacy(mode),...object(layoutByMode[mode]),...(mode==='single'&&current.contentWidth!=null?{contentWidth:current.contentWidth}:{}),...(mode==='single'&&current.contentHeight!=null?{contentHeight:current.contentHeight}:{})};
    layout[mode]=normalizeLayout(value,defaults.layoutByMode[mode]);
  }
  if(!paper)layout.scroll.verticalMargin=defaults.layoutByMode.scroll.verticalMargin;
  return {mode:MODES.includes(current.mode as Mode)?current.mode as Mode:defaults.mode,
    theme:(current.theme as string)==='linen'?'eduba':['paper','white','dark','eduba'].includes(current.theme as string)?current.theme as Theme:defaults.theme,
    koreanFontFamily:font(current.koreanFontFamily,defaults.koreanFontFamily),latinFontFamily:font(current.latinFontFamily??current.fontFamily,defaults.latinFontFamily),
    backdrop:current.backdrop==='black'?'black':'default',
    tocExpanded:Array.isArray(current.tocExpanded)?current.tocExpanded.filter((path):path is string=>typeof path==='string'&&/^\d+(?:\.\d+)*$/.test(path)):undefined,
    epubPageStyle:current.epubPageStyle==='pdf'?'pdf':undefined,
    paperSettings:current.paperSettings?paperSettingsOf(normalizeSettings({...object(current.paperSettings),paperSettings:undefined,epubPageStyle:undefined},true)):undefined,
    pdfZoom:finite(current.pdfZoom,1,MIN_PDF_ZOOM,20),pdfFit:current.pdfFit==='width'||current.pdfFit==='page'?current.pdfFit:undefined,layoutByMode:layout};
}
export function paperSettingsOf({mode,layoutByMode,koreanFontFamily,latinFontFamily,backdrop,pdfZoom,pdfFit}:Settings):PaperSettings{
  return {mode,layoutByMode,koreanFontFamily,latinFontFamily,backdrop,pdfZoom,pdfFit};
}
export function pdfModeSettings(settings:Settings,mode:Mode,prefs?:ReaderDefaults):PaperSettings{
  const profile=prefs?.pdfModes?.[mode];
  if(!profile)return paperSettingsOf({...settings,mode,pdfFit:mode==='scroll'?'width':'page',pdfZoom:1});
  return {...profile,mode,layoutByMode:{...settings.layoutByMode,[mode]:profile.layoutByMode[mode]}};
}
export function initialReaderSettings(format:Format,prefs?:ReaderDefaults):Settings{
  const settings=newBookSettings(prefs);
  return format==='pdf'?{...settings,...pdfModeSettings(defaults,'scroll',prefs)}:settings;
}
export function effectiveBookStyle(book:Book):Book{
  if((book.format!=='epub'&&book.format!=='md')||book.settings.epubPageStyle!=='pdf')return book;
  const paper=book.settings.paperSettings??paperSettingsOf(book.settings);
  return {...book,settings:{...book.settings,...paper,theme:'white'}};
}
export function mergeBookStyle(book:Book,patch:Partial<Settings>,prefs?:ReaderDefaults):Settings{
  const settings=book.settings;
  if(book.format!=='epub'&&book.format!=='md')return {...settings,...patch};
  if(patch.epubPageStyle){
    const paper=settings.paperSettings??(settings.epubPageStyle==='pdf'?paperSettingsOf(settings):pdfModeSettings(defaults,defaults.mode,prefs));
    const enteringFromEpub=book.format==='epub'&&settings.epubPageStyle!=='pdf'&&patch.epubPageStyle==='pdf';
    return {...settings,...patch,paperSettings:enteringFromEpub?{...paper,pdfFit:'page',pdfZoom:1}:paper};
  }
  if(settings.epubPageStyle!=='pdf')return {...settings,...patch};
  const {tocExpanded,...reading}=patch;
  return {...settings,...(tocExpanded!==undefined?{tocExpanded}:{}),
    paperSettings:paperSettingsOf({...effectiveBookStyle(book).settings,...reading})};
}
export interface Book {finished?:boolean;id:string;title:string;author:string;format:Format;fileName:string;addedAt:number;lastOpenedAt:number;position:string;settings:Settings;cover?:string;contentHash?:string;fileHash?:string;syncId?:string;contentUpdatedAt?:string;contentDeviceId?:string;sourceFileName?:string;sourceFormat?:Format;positionUpdatedAt?:string;metadataEdited?:boolean;metadataUpdatedAt?:string;metadataDeviceId?:string;syncMissing?:boolean;derivedFromBookId?:string;folderId?:string;appleBooksAssetId?:string;appleBooksPosition?:{cfi:string;updatedAt:string;dismissed?:boolean}}
export interface Annotation {textAnchor?:TextAnchor;id:string;bookId:string;anchor:string;quote:string;color:string;note:string;createdAt:number;updatedAt?:string;deviceId?:string}
export interface SyncPreferences {enabled:boolean;folderPath:string;syncBookFiles:boolean;deviceId:string;lastSyncAt?:string}
// Library folders can nest (parentId). They are device-local; books refer to them by Book.folderId.
// Synced through folders/<id>.json in the sync folder; updatedAt/deviceId decide which side wins.
export interface LibraryFolder {id:string;name:string;parentId:string|null;createdAt:number;updatedAt?:string;deviceId?:string}
export interface Store {books:Book[];annotations:Annotation[];folders?:LibraryFolder[];preferences:{libraryView:LibraryView;locale?:Locale;sync?:SyncPreferences;appleBooks?:{enabled:boolean;lastSyncAt?:string};readerDefaults?:ReaderDefaults}}
export interface SyncStatus {state:'disabled'|'idle'|'syncing'|'synced'|'error';message:string;lastSyncAt?:string}
export interface ImportResult {books:Book[];total:number;duplicates:number;unsupported:number;failures:string[]}
export interface ReaderAPI extends EditorAPI {onExternalBookOpen(callback:(id:string)=>void):()=>void;onExternalBookError(callback:(error:string)=>void):()=>void;onFind(callback:(direction:'open'|'next'|'previous')=>void):()=>void;setAppleBooks(enabled:boolean):Promise<boolean>;onCloseBook(callback:()=>void):()=>void;onTabAction(callback:(action:{type:'new'}|{type:'select';index:number})=>void):()=>void;onFontStep(callback:(step:number)=>void):()=>void;onFullscreenMenuBar(callback:(offset:number)=>void):()=>void;externalFileReady():void;getPdfPreferences():Promise<import('./print').PdfOptions>;savePdfPreferences(options:import('./print').PdfOptions):Promise<void>;exportPdf(id:string,options?:import('./print').PdfOptions):Promise<boolean>;getPrintJob():Promise<import('./print').PrintJob>;prepareBookDrag(id:string):Promise<void>;startBookDrag(id:string):void;startBooksDrag(ids:string[]):void;setReaderDefault(mode:Mode,values:Partial<LayoutDimensions>&ReaderAppearance&{pdfProfile?:PaperSettings}):Promise<ReaderDefaults>;createFolder(name:string,parentId:string|null):Promise<LibraryFolder>;renameFolder(id:string,name:string):Promise<void>;deleteFolder(id:string):Promise<void>;moveBooks(ids:string[],folderId:string|null):Promise<void>;deleteBooks(ids:string[]):Promise<void>;onExportError(callback:(error:string)=>void):()=>void;shareBook(id:string):Promise<void>;revealBook(id:string):Promise<void>;exportBook(id:string):Promise<boolean>;titlebarPointer():Promise<{x:number;y:number}|null>;onLocaleChange(callback:(locale:Locale)=>void):()=>void;saveLocale(locale:Locale):Promise<void>;load():Promise<Store>;importFiles():Promise<ImportResult>;importDroppedFiles(files:File[]):Promise<ImportResult>;read(id:string):Promise<ArrayBuffer>;saveBook(book:Book):Promise<void>;deleteBook(id:string):Promise<void>;saveAnnotation(annotation:Annotation):Promise<void>;deleteAnnotation(id:string):Promise<void>;saveLibraryView(view:LibraryView):Promise<void>;chooseSyncFolder():Promise<string|null>;saveSyncPreferences(patch:Partial<Pick<SyncPreferences,'enabled'|'syncBookFiles'|'folderPath'>>):Promise<SyncPreferences>;getSyncStatus():Promise<SyncStatus>;syncNow():Promise<SyncStatus>;disconnectSync():Promise<void>;onSyncUpdate(callback:(payload:{store?:Store;status:SyncStatus})=>void):()=>void}
declare global {interface Window {reader:ReaderAPI}}
