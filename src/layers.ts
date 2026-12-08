import {t} from './i18n';
import layout from './virtual-gamepad-layout.json';
import type {Action,Profile,ProfileLayer,GamepadBinding} from './types';
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function mergeSettings(target:Record<string,unknown>,patch:Record<string,unknown>){
  for(const [key,value] of Object.entries(patch)) {
    if(object(value)&&Object.keys(value).length===1&&value.clear===true)target[key]=null;
    else if(object(value)&&object(target[key]))mergeSettings(target[key] as Record<string,unknown>,value);
    else target[key]=structuredClone(value);
  }
}
function difference(before:unknown,after:unknown):unknown {
  if(JSON.stringify(before)===JSON.stringify(after))return undefined;
  if(after==null)return {clear:true};
  if(object(before)&&object(after)){
    const patch:Record<string,unknown>={};for(const key of new Set([...Object.keys(before),...Object.keys(after)])) {
      const value=difference(before[key],after[key]);if(value!==undefined)patch[key]=value;
    }return patch;
  }return structuredClone(after);
}
const inputKey=(input:string)=>input.split('+').map(s=>s.trim()).sort().join('+');
export const padKey=(binding:GamepadBinding)=>inputKey(binding.input)+':'+(binding.trigger??'down')+':'+binding.output;
export function basePad(profile:Profile):GamepadBinding[]{
  if(profile.gamepad_bindings)return profile.gamepad_bindings;
  if(profile.virtual_gamepad==='none')return [];
  return [...layout.buttons,...layout.sticks,...layout.triggers,...(profile.virtual_gamepad==='xbox_360'?[]:layout.dualshock_4)]
    .map(output=>({input:output,output}));
}
export function commandSources(profile:Profile,id:string){
  return [...profile.actions,...(profile.layers??[]).flatMap(layer=>layer.actions)]
    .filter(a=>a.output.split('+').some(part=>part.trim().startsWith('layer:')&&part.trim().endsWith(':'+id)));
}
export function editingProfile(base:Profile,id:string):Profile {
  const profile=structuredClone(base),layer=base.layers?.find(layer=>layer.id===id);
  if(layer){
    mergeSettings(profile as unknown as Record<string,unknown>,layer.settings);
    const patch=layer.patch;
    const disabled=new Set(layer.disabled_inputs.map(inputKey));
    const inherited=patch?profile.actions.filter(a=>!disabled.has(inputKey(a.input))&&
      !(a.id&&(patch.removed.includes(a.id)||layer.actions.some(row=>row.id===a.id)))):[];
    profile.actions=[...inherited,...structuredClone(layer.actions)];
    if(patch&&profile.virtual_gamepad!=='none'){
      profile.gamepad_bindings=[...basePad(profile).filter(b=>!disabled.has(inputKey(b.input))&&!patch.removed_pad.includes(padKey(b))),...structuredClone(patch.pad)];
    }
  }
  return profile;
}
export function updateLayer(base:Profile,id:string,change:(profile:Profile)=>void){
  const layer=base.layers?.find(layer=>layer.id===id);
  if(!layer){change(base);return;}
  const before=editingProfile(base,id),after=structuredClone(before);
  change(after);
  const patch=layer.patch;
  if(patch&&JSON.stringify(before.actions)!==JSON.stringify(after.actions)){
    // Give inherited rows stable identity only when the layer actually edits them.
    const visible=base.actions.filter(a=>!layer.disabled_inputs.some(v=>inputKey(v)===inputKey(a.input))&&
      !(a.id&&(patch.removed.includes(a.id)||layer.actions.some(b=>b.id===a.id))));
    const originals=[...visible,...layer.actions];
    const used=new Set<number>();
    for(const [i,row] of after.actions.entries()){
      if(row.id)continue;
      const found=before.actions.findIndex((a,j)=>!used.has(j)&&!a.id&&JSON.stringify(a)===JSON.stringify(row));
      const index=found>=0?found:before.actions.length===after.actions.length?i:-1;
      if(index>=0&&originals[index]){
        used.add(index);
        row.id=originals[index].id??=crypto.randomUUID();
      }else row.id=crypto.randomUUID();
    }
    for(const row of visible)row.id??=crypto.randomUUID();
    const byId=new Map(after.actions.map(row=>[row.id,row]));
    patch.removed=base.actions.filter(a=>a.id&&!byId.has(a.id)&&
      (patch.removed.includes(a.id)||visible.includes(a)||layer.actions.some(b=>b.id===a.id))).map(a=>a.id!);
    layer.actions=after.actions.filter(a=>!base.actions.some(b=>b.id===a.id&&JSON.stringify(b)===JSON.stringify(a)));
  }
  if(patch&&JSON.stringify(before.gamepad_bindings)!==JSON.stringify(after.gamepad_bindings)){
    const previous=basePad(before),next=basePad(after);
    for(const key of new Set([...previous,...next].map(padKey))){
      const group=(list:GamepadBinding[])=>list.filter(b=>padKey(b)===key);
      const rows=group(next);
      if(JSON.stringify(rows)===JSON.stringify(group(previous)))continue;
      patch.pad=patch.pad.filter(b=>padKey(b)!==key);
      patch.removed_pad=patch.removed_pad.filter(v=>v!==key);
      if(JSON.stringify(rows)!==JSON.stringify(group(basePad(base)))){
        patch.removed_pad.push(key);
        patch.pad.push(...rows);
      }
    }
  }
  for(const key of ['gyro','trigger_stages','gamepad_bindings','input','feedback','touchpad','stick_mouse','stick_deadzone','stick_curves','stick_zones','stick_rebound_ms'] as const) {
    if(patch&&key==='gamepad_bindings')continue;
    const delta=difference(before[key],after[key]);if(delta!==undefined) {
      if(object(delta)&&object(layer.settings[key]))mergePatch(layer.settings[key] as Record<string,unknown>,delta);
      else layer.settings[key]=delta;
    }
  }
  if(!patch)layer.actions=after.actions;
}
// Patches retain explicit clear markers; merging an editor delta must not apply
// those markers until the resulting profile is resolved.
function mergePatch(target:Record<string,unknown>,patch:Record<string,unknown>){
  for(const [key,value] of Object.entries(patch)){
    if(object(value)&&value.clear!==true&&object(target[key]))mergePatch(target[key] as Record<string,unknown>,value);
    else target[key]=structuredClone(value);
  }
}
export function newLayer():ProfileLayer{return {id:crypto.randomUUID(),name:t('新配置层'),input:'',activation_threshold:0.5,activation_hysteresis:0.1,settings:{},actions:[],disabled_inputs:[],patch:{removed:[],removed_pad:[],pad:[]}};}

// Shared with layers.rs. A single legacy chord remains an all-of expression.
export const layerTerms=(layer:ProfileLayer)=>layer.input.split(/[+|]/).map(s=>s.trim()).filter(Boolean);
export const layerAction=(profile:Profile,term:string)=>term.startsWith('action:')
  ?profile.actions.find(action=>action.id===term.slice(7)):undefined;
export const actionUsers=(profile:Profile,action:Action)=>action.id
  ?(profile.layers??[]).filter(layer=>layerTerms(layer).includes('action:'+action.id)):[];
export const invalidLayer=(profile:Profile,layer:ProfileLayer)=>!layer.name.trim()||(!layer.patch&&!layer.input)||
  layerTerms(layer).some(term=>term.startsWith('action:')&&!layerAction(profile,term));

export type LayerChange={path:string;before:unknown;after:unknown};
export function layerChanges(base:Profile,layer:ProfileLayer):LayerChange[]{
  const changes:LayerChange[]=[];
  const visit=(path:string,before:unknown,patch:unknown)=>{
    if(object(patch)&&patch.clear!==true){
      for(const [key,value] of Object.entries(patch)){
        visit(path?path+'.'+key:key,object(before)?before[key]:undefined,value);
      }
    }else changes.push({path,before,after:object(patch)?null:patch});
  };
  visit('',base,layer.settings);
  return changes;
}

export type LayerConflict={source:string;action:Action;kind:'replaces'|'disabled'|'overridden'};
// Input identity matches Rust layers::input_key. Every trigger on that input
// is replaced; lower optional layers are shown as conditional conflicts.
export function layerConflicts(base:Profile,id:string):LayerConflict[] {
  const layers=base.layers??[],index=layers.findIndex(layer=>layer.id===id);
  if(index<0)return [];
  const layer=layers[index],key=(input:string)=>input.split('+').map(s=>s.trim()).sort().join('+');
  const replacements=new Set(layer.actions.map(a=>key(a.input))),disabled=new Set(layer.disabled_inputs.map(key));
  const lower=[{name:t('基础层'),actions:base.actions},...layers.slice(0,index)];
  const conflicts:LayerConflict[]=lower.flatMap(source=>source.actions.flatMap(action=>
    disabled.has(key(action.input))||replacements.has(key(action.input))
      ? [{source:source.name,action,kind:disabled.has(key(action.input))?'disabled' as const:'replaces' as const}]:[]));
  for(const higher of layers.slice(index+1)) {
    const overridden=new Set([...higher.disabled_inputs,...higher.actions.map(a=>a.input)].map(key));
    for(const action of layer.actions)if(overridden.has(key(action.input)))conflicts.push({source:higher.name,action,kind:'overridden'});
  }
  return conflicts;
}

export function layerSettingOverridden(layer: ProfileLayer, path: string): boolean {
  let value: unknown = layer.settings;
  for (const key of path.split('.')) {
    if (!object(value)) return value !== undefined;
    if (value.clear === true) return true;
    if (!Object.hasOwn(value,key)) return false;
    value = value[key];
  }
  return value !== undefined;
}

// Keep the same linked controls as the main profile editor. Restoring only
// half a mode, curve or activation choice can produce an invalid profile.
const linkedSettings=[
  ['gyro.activation','gyro.activation_mode','gyro.pause_input'],
  ['gyro.motion.mode','gyro.output','gyro.motion.edge.mode'],
  ['gyro.acceleration.curve','gyro.acceleration.bezier_points'],
  ['enabled','only','rotate_only','stick_aim'].map(key=>'gyro.motion.flick.'+key),
  ['enabled','model','bezier_points','points'].map(key=>'gyro.right_stick_curve.'+key),
  ['stick_mouse.response_model','stick_mouse.response_bezier','stick_mouse.response_points'],
  ...['left','right'].map(side=>['mode','points','bezier'].map(key=>'stick_curves.'+side+'.'+key))
];
export function linkedOverrides(layer:ProfileLayer,path:string){
  return (linkedSettings.find(group=>group.includes(path))??[path]).filter(key=>layerSettingOverridden(layer,key));
}

// Delete the patch itself. Assigning the base value would leave an override
// behind and prevent future edits of the base layer from being inherited.
export function restoreLayerSetting(layer: ProfileLayer, path: string) {
  const remove = (patch: Record<string,unknown>, keys: string[]) => {
    const [key,...rest] = keys;
    if (!Object.hasOwn(patch,key)) return;
    if (!rest.length || !object(patch[key]) || patch[key].clear === true) delete patch[key];
    else {
      remove(patch[key],rest);
      if (!Object.keys(patch[key]).length) delete patch[key];
    }
  };
  remove(layer.settings,path.split('.'));
}
