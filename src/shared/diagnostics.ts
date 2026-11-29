// Bounded, local-only diagnostics. Never include book text, quotes, paths or user notes.
export type Diagnostic={code:string;at:string;kind:string};
const recent:Diagnostic[]=[];
export function diagnostic(code:string,error?:unknown){
  const entry={code,at:new Date().toISOString(),kind:error instanceof Error?error.name:'Unknown'};
  if(recent.at(-1)?.code===code&&recent.at(-1)?.kind===entry.kind)return;
  recent.push(entry);if(recent.length>50)recent.shift();
  console.warn('[Eduba diagnostic]',JSON.stringify(entry));
}
export const recentDiagnostics=()=>recent.map(entry=>({...entry}));
