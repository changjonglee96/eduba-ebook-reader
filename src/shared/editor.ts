export interface EditToc {label:string;href:string;children:EditToc[]}
export interface EditDocument {id:string;label:string;html:string;values:Record<string,string>}
export interface EditSessionInfo {id:string;bookId:string;format:'epub'|'md'|'txt';mobi:boolean;source:string;documents:EditDocument[];toc:EditToc[];recovered:boolean}
export interface EditChange {document:string;node:string;value:string}
export interface EditSaved {token:string;name:string;book?:import('./types').Book;inPlace?:boolean;managed?:boolean}
export interface EditorAPI {
  openEditor(id:string):Promise<EditSessionInfo>;
  updateEditor(id:string,changes:EditChange[]):Promise<void>;
  saveEditor(id:string):Promise<EditSaved|null>;
  importEdited(id:string,token:string):Promise<import('./types').ImportResult>;
  closeEditor(id:string):Promise<void>;
  cancelEditorClose():void;
  onEditorClose(callback:()=>void):()=>void;
}
