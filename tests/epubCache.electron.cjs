const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path');const root=process.env.EDUBA_PAGE_CACHE_ROOT;app.setPath('userData',path.join(root,'userData'));
app.whenReady().then(async()=>{const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});try{
 await window.loadURL('data:text/html,<html><head></head><body></body></html>');await window.webContents.executeJavaScript(fs.readFileSync(path.join(root,'probe.js'),'utf8'));
 console.log(await window.webContents.executeJavaScript(`(${check.toString()})(${JSON.stringify([...fs.readFileSync(path.join(root,'book.epub'))])})`));window.destroy();app.quit();
}catch(error){console.error(error);app.exit(1)}});
async function check(bytes){
 const data=new Uint8Array(bytes).buffer,settings={mode:'single',theme:'paper',koreanFontFamily:'Apple SD Gothic Neo',latinFontFamily:'Georgia',layoutByMode:{single:{fontSize:23,lineHeight:1.72,letterSpacing:0,paragraphSpacing:1.1,align:'justify',contentWidth:900,contentHeight:700,pageMargin:40,verticalMargin:40}}};
 const assert=(ok,label)=>{if(!ok)throw Error(label)};
 const first=await PageProbe.measureEpubPages(data,settings,900,700,()=>true,'book-v1');assert(first.complete&&first.pagination.total>1,'First exact measurement');
 let hosts=0;const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node instanceof HTMLElement&&node.style.left==='-100000px')hosts++});observer.observe(document.body,{childList:true});
 const same=await PageProbe.measureEpubPages(data,settings,900,700,()=>true,'book-v1');await new Promise(requestAnimationFrame);assert(same.pagination.total===first.pagination.total&&hosts===0,'Identical geometry reuses measurements without an extra hidden rendition');
 const changed={...settings,layoutByMode:{single:{...settings.layoutByMode.single,fontSize:30}}};await PageProbe.measureEpubPages(data,changed,900,700,()=>true,'book-v1');assert(hosts>0,'Changed typography remeasures');
 hosts=0;const canceled=await PageProbe.measureEpubPages(data,settings,900,700,()=>false,'book-v2');assert(!canceled.complete,'Canceled measurements are incomplete');
 hosts=0;const fresh=await PageProbe.measureEpubPages(data,settings,900,700,()=>true,'book-v2');assert(fresh.complete&&hosts>0,'Book-version change and canceled job never reuse stale data');for(let width=901;width<=907;width++)await PageProbe.measureEpubPages(data,settings,width,700,()=>true,'book-v1');
 hosts=0;await PageProbe.measureEpubPages(data,settings,900,700,()=>true,'book-v1');assert(hosts>0,'Bounded cache evicts older geometry entries');observer.disconnect();
 assert(![...document.body.children].some(node=>node.style.left==='-100000px'),'Probe hosts cleaned up');
 return 'PASS: bounded EPUB measurement cache, exact geometry/version invalidation, cancellation and hidden-host cleanup';
}
