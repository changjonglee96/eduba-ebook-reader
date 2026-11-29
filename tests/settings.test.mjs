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
check(normalizeSettings({theme:'sepia'}).theme==='paper'&&normalizeSettings({theme:'white'}).theme==='white','Retired sepia theme falls back to paper; white is kept');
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
