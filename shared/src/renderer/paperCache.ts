// Persist only verified split positions. Text, notes and image URLs stay in the book.
export type Breaks=Record<number,Record<number,number>>;
export type LayoutPlan=Record<number,Breaks>;
const native=window.reader as typeof window.reader & {
  readLayout?:(key:string)=>Promise<LayoutPlan|null>;
  saveLayout?:(key:string,plan:LayoutPlan)=>Promise<boolean>;
};
let database:Promise<IDBDatabase>|undefined;
function openLayouts(){
  return database??=new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('eduba-paper-layouts',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('layouts').createIndex('saved','saved');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=request.onblocked=()=>reject();
  });
}

export async function layoutId(data:ArrayBuffer|string,style:string){
  try{
    const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return JSON.stringify([1,navigator.userAgent,style,Array.from(new Uint8Array(digest))]);
  }catch{return ''}
}
export async function readLayout(key:string):Promise<LayoutPlan>{
  if(!key)return {};
  try{
    if(native.readLayout)return await native.readLayout(key)??{};
    const db=await openLayouts();
    return await new Promise<LayoutPlan>((resolve,reject)=>{
      const request=db.transaction('layouts').objectStore('layouts').get(key);
      request.onsuccess=()=>resolve(request.result?.plan??{});
      request.onerror=()=>reject();
    });
  }catch{return {}}
}
export async function saveLayout(key:string,plan:LayoutPlan){
  if(!key)return;
  try{
    if(native.saveLayout){
      await native.saveLayout(key,plan);
      return;
    }
    const db=await openLayouts();
    const store=db.transaction('layouts','readwrite').objectStore('layouts');
    store.put({saved:Date.now(),plan},key);
    const oldest=store.index('saved').openKeyCursor(null,'prev');
    let count=0;
    oldest.onsuccess=()=>{
      const cursor=oldest.result;
      if(!cursor)return;
      if(++count>12)store.delete(cursor.primaryKey);
      cursor.continue();
    };
  }catch{/* Storage can be disabled or full. Layout always works without it. */}
}
