import type React from 'react';
// A folder drawn as a small bookcase: three shelves filled from the bottom up, one spine per book
// (up to a full case). Spine colours and heights are derived from the folder id, so a folder keeps
// its look while its book count changes.
const SPINES=['#68766e','#37504c','#b2765e','#714544','#777d94','#424a62','#a78e65','#695943','#8c6f5a','#5e6b57'];
const SHELVES=[{top:14,floor:58},{top:66,floor:110},{top:118,floor:162}];
export const SHELF_CAPACITY=8,BOOKCASE_CAPACITY=SHELF_CAPACITY*SHELVES.length;

function random(seed:string){let h=2166136261;for(const c of seed)h=Math.imul(h^c.charCodeAt(0),16777619);return()=>{h=Math.imul(h^(h>>>15),2246822507);h=Math.imul(h^(h>>>13),3266489909);return((h^=h>>>16)>>>0)/4294967296}}

export function Bookshelf({count,seed,className}:{count:number;seed:string;className?:string}){
  const next=random(seed),books=Math.min(count,BOOKCASE_CAPACITY);
  const spines:React.ReactElement[]=[];
  for(let i=0;i<books;i++){
    const shelf=SHELVES[SHELVES.length-1-Math.floor(i/SHELF_CAPACITY)],slot=i%SHELF_CAPACITY;
    const width=8+Math.round(next()*3),height=30+Math.round(next()*12),x=16+slot*11.4,color=SPINES[Math.floor(next()*SPINES.length)];
    const lean=slot===SHELF_CAPACITY-1||(i===books-1&&slot>0&&next()>.55); // the last book on a shelf may lean
    spines.push(<g key={i} transform={lean?`rotate(-9 ${x+width} ${shelf.floor})`:undefined}><rect x={x} y={shelf.floor-height} width={width} height={height} rx="1.2" fill={color}/><rect x={x+1.5} y={shelf.floor-height+5} width={width-3} height="2" fill="#ffffff40"/><rect x={x+1.5} y={shelf.floor-8} width={width-3} height="1.5" fill="#ffffff30"/></g>);
  }
  return <svg className={className} viewBox="0 0 120 172" role="img" aria-hidden="true">
    <defs><linearGradient id={'wood-'+seed} x1="0" x2="1"><stop offset="0" stopColor="#8a6446"/><stop offset=".5" stopColor="#a47a57"/><stop offset="1" stopColor="#7c5a40"/></linearGradient></defs>
    <rect x="4" y="4" width="112" height="166" rx="5" fill={'url(#wood-'+seed+')'}/>
    <rect x="11" y="10" width="98" height="154" rx="2" fill="#3e2e22"/>
    {SHELVES.map(shelf=><g key={shelf.floor}><rect x="11" y={shelf.top-4} width="98" height={shelf.floor-shelf.top+4} fill="#4a3829"/><rect x="11" y={shelf.top-4} width="98" height="6" fill="#00000030"/><rect x="8" y={shelf.floor} width="104" height="6" rx="1" fill={'url(#wood-'+seed+')'}/></g>)}
    {spines}
  </svg>;
}
