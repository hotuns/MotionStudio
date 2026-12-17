import type {Entry} from './types';
import type {BatchProgress,BatchScope} from './studio/BatchBindings';

// Drafts are editor data. Never pass unfinished bindings to the mapping engine.
export function progressKey(directory:string,id:string,layer?:string) {
  return 'ms-binding-progress-v1:'+JSON.stringify([directory,id,layer]);
}

export function storeProgress(key:string, value:unknown) {
  if(value!=null)return localStorage.setItem(key,JSON.stringify(value));
  // A cleanup failure must not interrupt a successful profile save or deletion.
  try {localStorage.removeItem(key);} catch { /* Storage may be disabled. */ }
}

function read(key:string) {
  try {return JSON.parse(localStorage.getItem(key)??'null');}
  catch {return null;}
}

export type BindingDraft={entry:Entry; layer:string; base:Entry};
export function readBindingDraft(key:string, id:string):BindingDraft|null {
  const item=read(key) as BindingDraft|null;
  if(!item || item.entry?.id!==id || item.base?.id!==id || typeof item.layer!=='string')return null;
  if(!Array.isArray(item.entry.profile?.actions)||!item.entry.profile.gyro)return null;
  return item;
}

export function batchKey(scope:BatchScope) {
  return progressKey(scope.directory,scope.profileId,scope.layerId);
}

// Tauri normalizes optional fields when it sends the scope to the floating window.
function rows(scope:BatchScope) {
  return JSON.stringify(scope.actions.map(a=>[a.id,a.name,a.input,a.output,a.trigger??'down']));
}

export function saveBatchProgress(scope:BatchScope,progress:BatchProgress) {
  const changed=progress.added.length>0||progress.values.some(Boolean);
  const key=batchKey(scope);
  if(changed)storeProgress(key,{rows:rows(scope),progress});
  else if(read(key)?.rows===rows(scope))localStorage.removeItem(key);
}

export function readBatchProgress(scope:BatchScope):BatchProgress|undefined {
  const item=read(batchKey(scope));
  if(!item||item.rows!==rows(scope))return;
  const p=item.progress as BatchProgress;
  if(!Array.isArray(p?.added)||!Array.isArray(p.values)||p.values.length!==scope.actions.length+p.added.length
    ||p.values.length>scope.maxActions||!Number.isInteger(p.cursor)||p.cursor<0||p.cursor>=p.values.length
    ||p.values.some(v=>v!==null&&typeof v!=='string')
    ||p.added.some(a=>typeof a?.name!=='string'||typeof a.output!=='string'))return;
  return p;
}
