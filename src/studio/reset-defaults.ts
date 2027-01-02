import {actionUsers,basePad,restoreLayerSetting} from '../layers';
import {fillStandardGamepadBindings} from './GamepadBindingEditor';
import type {Profile,Settings} from '../types';
import type {GameTab} from './game-tabs';

export type ResetScope = GameTab | 'profile' | 'input' | 'system';

// Only preference fields may be written. In particular, never replace the library,
// calibration records, per-device associations or installation metadata.
export function systemPreferences(defaults:Settings):Partial<Settings> {
  const keys = [
    'shortcuts_enabled','ui_bindings','auto_start_mapping','map_on_connect','stop_on_disconnect',
    'close_to_tray','notifications','mouse_display_sync','io_rates','battery_threshold',
    'overlay_enabled','overlay_duration_ms','overlay_position','controller_overlay',
    'auto_hide','quick_panels','cursor_enabled','cursor_debounce_ms','cursor_shown','cursor_hidden',
    'shortcut_key','shortcut_profile','shortcut_pad','shortcut_rules','dualsense_lights','update_source',
  ] as const;
  return Object.fromEntries(keys.map(key=>[key,defaults[key]]));
}

const stickKeys = ['stick_curves','stick_deadzone','stick_mouse','stick_rebound_ms','stick_zones'] as const;
const triggerField = (key:string)=>/^(ltrig|rtrig|trig_|digital_triggers)/.test(key);

export function restoreProfile(source:Profile,defaults:Profile,scope:Exclude<ResetScope,'system'>,layerId:string,input?:string):Profile {
  const p=structuredClone(source);
  const d=structuredClone(defaults);
  d.virtual_gamepad=p.virtual_gamepad;
  d.name=p.name;
  d.gamepad_bindings=p.virtual_gamepad==='none'?undefined:fillStandardGamepadBindings(p.virtual_gamepad,[]);
  const layer=p.layers?.find(l=>l.id===layerId);
  if(layerId&&!layer) return p;
  if(scope==='profile') return layer?p:d;
  if(scope==='actions'||scope==='gameActions'||scope==='input'){
    if(layer){
      if(scope==='input') return p;
      layer.actions=[];
      layer.disabled_inputs=[];
      if(layer.patch) layer.patch={removed:[],removed_pad:[],pad:[]};
      return p;
    }
    const single=scope==='input';
    if(single&&!input) return p;
    if(p.radial_menus){
      p.radial_menus=p.radial_menus.filter(m=>single&&m.button!==input);
      if(!p.radial_menus.length) delete p.radial_menus;
    }
    const matches=(row:{input:string})=>!single||row.input===input;
    // An action referenced by a layer is part of its activation condition.
    p.actions=p.actions.filter(a=>!matches(a)||actionUsers(p,a).length>0);
    if(p.virtual_gamepad!=='none'){
      const keep=basePad(p).filter(b=>!matches(b));
      const standard=fillStandardGamepadBindings(p.virtual_gamepad,keep,p.actions);
      p.gamepad_bindings=single?[...keep,...standard.slice(keep.length).filter(matches)]:standard;
    }
    return p;
  }
  const paths:string[]=[];
  if(scope==='motion'){
    const {right_stick_curve,stick_full_scale_dps,motion}=p.gyro;
    p.gyro={...d.gyro,right_stick_curve,stick_full_scale_dps,motion:{...d.gyro.motion,flick:motion.flick}};
    const gyro=layer?.settings.gyro as Record<string,unknown>|undefined;
    for(const key of Object.keys(gyro??{})){
      if(key==='motion'){
        for(const field of Object.keys(gyro?.motion??{})) if(field!=='flick') paths.push('gyro.motion.'+field);
      }else if(!['right_stick_curve','stick_full_scale_dps'].includes(key)) paths.push('gyro.'+key);
    }
  }else if(scope==='flick'){
    p.gyro.motion.flick=d.gyro.motion.flick;
    paths.push('gyro.motion.flick');
  }else if(scope==='compensation'){
    p.gyro.right_stick_curve=d.gyro.right_stick_curve;
    p.gyro.stick_full_scale_dps=d.gyro.stick_full_scale_dps;
    paths.push('gyro.right_stick_curve','gyro.stick_full_scale_dps');
  }else if(scope==='sticks'||scope==='triggers'){
    const sticks=scope==='sticks';
    const keys=sticks?stickKeys:['trigger_stages'] as const;
    for(const key of keys) Object.assign(p,{[key]:d[key]});
    paths.push(...keys);
    const fields=new Set([...Object.keys(p.input??{}),...Object.keys(d.input??{}),...Object.keys(layer?.settings.input??{})]);
    for(const key of fields){
      if(triggerField(key)===sticks) continue;
      paths.push('input.'+key);
      if(p.input) Object.assign(p.input,{[key]:d.input?.[key as keyof typeof p.input]});
    }
  }else{
    const key=scope==='touch'?'touchpad':'feedback';
    Object.assign(p,{[key]:d[key]});
    paths.push(key);
  }
  if(!layer) return p;
  const result=structuredClone(source);
  const target=result.layers!.find(l=>l.id===layerId)!;
  for(const path of paths) restoreLayerSetting(target,path);
  return result;
}
