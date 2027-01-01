import {build} from 'esbuild';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),check=(ok,label)=>{if(!ok)throw Error(label)};
const root=await fs.mkdtemp(path.join(os.tmpdir(),'eduba-settings-')),out=path.join(root,'types.cjs');
await build({entryPoints:['src/shared/types.ts'],bundle:true,platform:'node',format:'cjs',outfile:out,logLevel:'silent'});
const {normalizeSettings}=require(out);
const fresh=normalizeSettings({});
check(fresh.mode==='scroll'&&['single','spread','scroll'].every(m=>fresh.layoutByMode[m].fontSize===23&&fresh.layoutByMode[m].align==='justify')&&!('fontSize' in fresh),'New books open in justified 23px Scroll mode; text settings live per mode');
const l=fresh.layoutByMode;
check(l.scroll.contentWidth===960&&l.scroll.pageMargin===80,'Scroll defaults 960px / 80px margins');
check(l.single.contentWidth===960&&l.single.contentHeight===1250&&l.single.pageMargin===52&&l.single.verticalMargin===58,'Single page defaults');
check(l.spread.contentWidth===1600&&l.spread.contentHeight===1250&&l.spread.pageMargin===50,'Facing pages defaults');
check(!('pageMargin' in fresh)&&!('verticalMargin' in fresh),'Margins live only in per-mode layout');
// Books saved before margins became per mode keep their margins in every paged mode.
const legacy=normalizeSettings({mode:'single',fontSize:19,align:'left',pageMargin:40,verticalMargin:30,layoutByMode:{single:{contentWidth:700,contentHeight:900},spread:{contentWidth:1400,contentHeight:900},scroll:{contentWidth:760,contentHeight:900}}});
check(legacy.mode==='single'&&['single','spread','scroll'].every(m=>legacy.layoutByMode[m].fontSize===19&&legacy.layoutByMode[m].align==='left'),'Shared text settings saved by older versions seed every mode');
check(legacy.layoutByMode.single.pageMargin===40&&legacy.layoutByMode.spread.pageMargin===40&&legacy.layoutByMode.scroll.pageMargin===40,'Legacy horizontal margin migrates to every mode');
check(legacy.layoutByMode.single.verticalMargin===30&&legacy.layoutByMode.spread.verticalMargin===30&&legacy.layoutByMode.scroll.verticalMargin===48,'Legacy vertical margin migrates to paged modes; Scroll uses its fixed value');
check(legacy.layoutByMode.single.contentWidth===700,'Saved geometry is preserved');
const own=normalizeSettings({pageMargin:40,layoutByMode:{spread:{pageMargin:70}}});check(own.layoutByMode.spread.pageMargin===70&&own.layoutByMode.single.pageMargin===40,'Per-mode margin wins over legacy shared value');
check(normalizeSettings({theme:'sepia'}).theme==='eduba'&&normalizeSettings({theme:'white'}).theme==='white','Retired sepia theme falls back to eduba; white is kept');
const {newBookSettings,effectiveDefault,adjustableKeys}=require(out);
const custom={scroll:{...fresh.layoutByMode.scroll,fontSize:27,align:'left'}};const created=newBookSettings(custom);
check(created.layoutByMode.scroll.fontSize===27&&created.layoutByMode.single.fontSize===23,'New books follow per-mode defaults; other modes keep built-in values');
check(effectiveDefault('spread',custom).fontSize===23&&!adjustableKeys('scroll').includes('contentHeight')&&adjustableKeys('single').includes('contentHeight'),'Defaults and adjustable keys per mode');
// Disk/IPC boundaries must tolerate malformed data and preserve valid legacy settings.
for(const value of [null,[],false,42,'bad',{mode:'invalid',theme:'bad',koreanFontFamily:null,latinFontFamily:{},layoutByMode:{single:null,spread:{fontSize:'big',contentWidth:-3,lineHeight:Infinity},scroll:{fontSize:NaN}}}]){
 const safe=normalizeSettings(value);check(['single','spread','scroll'].includes(safe.mode),'Valid mode from untrusted payload');
 for(const mode of ['single','spread','scroll'])for(const [key,v] of Object.entries(safe.layoutByMode[mode]))if(key==='fitWidth'||key==='fitHeight')check(typeof v==='boolean','Boolean fit flag');else if(key!=='align')check(typeof v==='number'&&Number.isFinite(v)&&(!['contentWidth','contentHeight','fontSize','lineHeight'].includes(key)||v>0),'Finite effective layout '+key);
 check(typeof safe.koreanFontFamily==='string'&&typeof safe.latinFontFamily==='string','Safe font preferences');
}
check(normalizeSettings({layoutByMode:{single:{contentWidth:12000,contentHeight:9000}}}).layoutByMode.single.contentWidth===12000,'Large-monitor raw geometry stays independent of viewport');
const brokenDefaults=require(out).normalizeReaderDefaults({single:{fontSize:null,contentWidth:-1},scroll:null,invalid:{}});
check(brokenDefaults.single.contentWidth>=320&&brokenDefaults.single.fontSize===23&&!('invalid' in brokenDefaults),'Saved defaults pass the same validator');
const fitted=normalizeSettings({layoutByMode:{single:{contentWidth:780,contentHeight:620,fitWidth:true,fitHeight:true},spread:{fitWidth:'true'},scroll:{fitWidth:true}}});
check(fitted.layoutByMode.single.fitWidth&&fitted.layoutByMode.single.fitHeight&&fitted.layoutByMode.single.contentWidth===780,'Fit preserves raw geometry');
check(!fitted.layoutByMode.spread.fitWidth&&fitted.layoutByMode.scroll.fitWidth,'Fit is strict boolean and independent per mode');
check(!fresh.layoutByMode.single.fitWidth&&!fresh.layoutByMode.single.fitHeight,'Legacy settings default to manual size');
console.log('PASS: reader defaults (Scroll/Single/Spread) and legacy margin migration');
await fs.rm(root,{recursive:true,force:true});

const {effectiveBookStyle,mergeBookStyle,MIN_PDF_ZOOM}=require(out);
for(const format of ['epub','md']){
  const original={format,settings:normalizeSettings({mode:'single',theme:'dark',latinFontFamily:'Georgia',backdrop:'black'})};
  const paper={...original,settings:mergeBookStyle(original,{epubPageStyle:'pdf'})};
  if(format==='epub')check(paper.settings.paperSettings.pdfFit==='page'&&paper.settings.paperSettings.pdfZoom===1,'EPUB enters PDF at fit height');
  const wide=mergeBookStyle(paper,{pdfFit:'width',pdfZoom:1.5,mode:'scroll'});
  const back=mergeBookStyle({format,settings:wide},{epubPageStyle:'epub'});
  const again=mergeBookStyle({format,settings:back},{epubPageStyle:'pdf'}).paperSettings;
  check(again.mode==='scroll'&&again.pdfFit===(format==='epub'?'page':'width')&&again.pdfZoom===(format==='epub'?1:1.5),'Only EPUB resets fit and zoom on re-entry');
  const changed={...paper,settings:normalizeSettings(mergeBookStyle(paper,{mode:'spread',latinFontFamily:'Times New Roman',pdfZoom:MIN_PDF_ZOOM}))};
  const effective=effectiveBookStyle(changed).settings;
  check(effective.mode==='spread'&&effective.latinFontFamily==='Times New Roman'&&effective.pdfZoom===.2&&effective.theme==='white','PDF style persists its own layout, font and zoom');
  const restored=mergeBookStyle(changed,{epubPageStyle:'epub'});
  check(restored.mode==='single'&&restored.theme==='dark'&&restored.latinFontFamily==='Georgia'&&restored.backdrop==='black','Switching back restores the regular reader settings');
}

const {initialReaderSettings,pdfModeSettings,paperSettingsOf,normalizeReaderDefaults}=require(out);
for(const format of ['epub','md']){
  check(initialReaderSettings(format).theme==='eduba','Clean installation uses Eduba');
  check(initialReaderSettings(format,{theme:'paper'}).theme==='paper','Explicit theme overrides Eduba');
}
const modes=['single','spread','scroll'];
const profiles=Object.fromEntries(modes.map((mode,i)=>[mode,paperSettingsOf({...fresh,mode,pdfFit:'page',pdfZoom:[.5,1,2.6][i]})]));
const saved=normalizeReaderDefaults(JSON.parse(JSON.stringify({pdfModes:profiles,theme:'dark'})));
check(initialReaderSettings('pdf',saved).pdfZoom===2.6,'Imported PDF receives scroll default');
for(const [i,mode] of modes.entries()){
  check(pdfModeSettings(fresh,mode,saved).pdfZoom===[.5,1,2.6][i],'Per-mode PDF profile survives serialization');
}
check(initialReaderSettings('md',saved).theme==='dark','Independent text defaults');
console.log('PASS: Eduba and per-mode PDF defaults');
const paperScrollLayout={...fresh.layoutByMode,scroll:{...fresh.layoutByMode.scroll,verticalMargin:70}};
const paperScroll=paperSettingsOf({...fresh,layoutByMode:paperScrollLayout});
check(normalizeSettings({paperSettings:paperScroll}).paperSettings.layoutByMode.scroll.verticalMargin===70,
  'Persisting the EPUB paper profile retains the scroll vertical margin');
check(normalizeReaderDefaults({pdfModes:{scroll:paperScroll}}).pdfModes.scroll.layoutByMode.scroll.verticalMargin===70,
  'Persisting the paper default retains the scroll vertical margin');
