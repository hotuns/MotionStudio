import {hasSteamKeys, isTriton, steamExtra, steamLabel} from './steam-controller';
import type { Device, FlydigiInput } from '../types';
import type { OverlayDevice } from '../controller-overlay';
import { t } from '../i18n';
import { padInputLabel } from './controller-catalog';

export type ControllerLayout = 'xbox' | 'ps';
export type ControllerModelId =
  | 'dualSense'
  | 'dualShock4'
  | 'xboxOne'
  | 'xbox360'
  | 'switchPro'
  | 'steamController';

export type ControllerIdentity = Pick<OverlayDevice, 'name' | 'vendor' | 'product'> & {
  buttons?: readonly string[];
  steam_controller?:boolean;
  inputPending?: boolean;
  apex_input?: {native?: {compatible:boolean}|null; sdl_available?:boolean};
};

// Discovery only knows SDL capabilities. Preserve verified native keys for the
// editor when observation stops, without modifying the runtime device snapshot.
export function editorController(device:Device|null, mode:FlydigiInput, previous?:Device|null): (Device & ControllerIdentity)|null {
  const apex = device?.apex_input;
  if (!device || !apex || apex.native || mode==='sdl' || (mode==='auto' && apex.sdl_motion)) return device;
  if (previous?.apex_input?.native && previous.id===device.id && previous.path===device.path &&
      previous.vendor===device.vendor && previous.product===device.product) {
    return {...device, buttons:previous.buttons, apex_input:{...apex,native:previous.apex_input.native}};
  }
  return {...device, inputPending:true};
}

export function controllerModel(device: ControllerIdentity): ControllerModelId {
  if (isTriton(device)) return 'steamController';
  const { vendor, product, name } = device;
  if ((vendor === 0x054c && [0x0ce6, 0x0df2].includes(product)) || /dualsense/i.test(name)) return 'dualSense';
  if ((vendor === 0x054c && [0x05c4, 0x09cc, 0x0ba0].includes(product)) || /dualshock\s*4/i.test(name)) return 'dualShock4';
  if ((vendor === 0x057e && product === 0x2009) || /switch\s+pro/i.test(name)) return 'switchPro';
  if ((vendor === 0x045e && [0x028e, 0x0719].includes(product)) || /xbox\s*360/i.test(name)) return 'xbox360';
  return 'xboxOne';
}

export const switchProLabels: Record<string, string> = {
  south: 'B',
  east: 'A',
  west: 'Y',
  north: 'X',
  back: '−',
  start: '+',
  guide: 'HOME',
  misc1: '截图',
  left_shoulder: 'L',
  right_shoulder: 'R',
  left_trigger: 'ZL',
  right_trigger: 'ZR',
  left_stick_click: 'LS',
  right_stick_click: 'RS',
};

export function modelControlLabel(
  input: string,
  model: ControllerModelId,
  split = false,
  device?: ControllerIdentity | null,
): string {
  if (model === 'steamController') {
    const sc = steamLabel(input);
    if (sc) return sc;
    return controllerInputLabel(input, 'xbox', true, device);
  }
  if (model === 'switchPro') {
    if (switchProLabels[input]) return t(switchProLabels[input]);
    return controllerInputLabel(input, 'xbox', split, device)
      .replace(/^LT\b/, 'ZL')
      .replace(/^RT\b/, 'ZR')
      .replace(/^LB\b/, 'L')
      .replace(/^RB\b/, 'R');
  }
  const layout: ControllerLayout = model === 'dualSense' || model === 'dualShock4' ? 'ps' : 'xbox';
  return controllerInputLabel(input, layout, split, device);
}

export function detectedLayout(device?: ControllerIdentity | null): ControllerLayout {
  const model = device && controllerModel(device);
  return model === 'dualSense' || model === 'dualShock4' ? 'ps' : 'xbox';
}

export const dualShockLabels: Record<string, string> = {
  south: '×', east: '○', west: '□', north: '△', back: 'Share', start: 'Options',
  guide: 'PS', left_shoulder: 'L1', right_shoulder: 'R1', left_trigger: 'L2',
  right_trigger: 'R2', left_stick_click: 'L3', right_stick_click: 'R3',
};

export function hasApexKeys(device?:ControllerIdentity|null) {
  // SDL advertises the APEX 6 family by USB identity. A native session can
  // additionally verify the model. Never infer the layout from an Xbox name.
  return device?.apex_input?.native?.compatible === false ||
    (device?.vendor===0x37d7 && device.product===0x2502);
}

export function apexKeyName(input:string) {
  switch(input){
    case 'right_paddle1': return 'M1';
    case 'left_paddle1': return 'M2';
    case 'right_paddle2': return 'M3';
    case 'left_paddle2': return 'M4';
    case 'misc2': return 'LM';
    case 'misc3': return 'RM';
    case 'misc4': return t('底部左键');
    case 'misc5': return t('底部右键');
    default: return undefined;
  }
}

export function controllerInputLabel(input: string, layout: ControllerLayout, split = false, device?:ControllerIdentity|null) {
  const physical = (hasSteamKeys(device) && steamLabel(input)) || (hasApexKeys(device) && apexKeyName(input));
  if (physical) return physical;
  const label = t(padInputLabel(input, split));
  if (layout === 'xbox') return label;
  if (input === 'back') return 'Share / Create';
  if (dualShockLabels[input]) return dualShockLabels[input];
  return label.replace(/^LT\b/, 'L2').replace(/^RT\b/, 'R2');
}

export const extensionControls = ['left_paddle1', 'left_paddle2', 'right_paddle1', 'right_paddle2',
  'misc1', 'misc2', 'misc3', 'misc4', 'misc5', 'misc6', 'cap_l', 'cap_r', 'grip_l', 'grip_r'] as const;
type Extension = typeof extensionControls[number];
export const extensionLegends: Record<Extension, string> = {
  left_paddle1: 'LP1', left_paddle2: 'LP2', right_paddle1: 'RP1', right_paddle2: 'RP2',
  cap_l:'LS Touch', cap_r:'RS Touch', grip_l:'Grip L', grip_r:'Grip R',
  misc1: 'EXT1', misc2: 'EXT2', misc3: 'EXT3', misc4: 'EXT4', misc5: 'EXT5', misc6: 'EXT6',
};

export function isExtension(input:string): input is Extension {
  return Object.hasOwn(extensionLegends,input);
}

export function extensionLegend(input:Extension, device?:ControllerIdentity|null) {
  return (hasSteamKeys(device) && steamLabel(input)) || (hasApexKeys(device) && apexKeyName(input)) || extensionLegends[input];
}

export function unavailableExtension(input:string,device?:ControllerIdentity|null) {
  if(steamExtra(input))return !hasSteamKeys(device);
  if(!hasApexKeys(device)||!isExtension(input)||!device?.buttons||device.inputPending)return false;
  // Discovery may list a native-only collection before the first EF report.
  if(!device.apex_input?.native && device.apex_input?.sdl_available===false)return false;
  return !device.buttons.includes(input);
}

export function extensionWarning(inputs:readonly string[],device?:ControllerIdentity|null) {
  const missing=extensionControls.filter(key=>inputs.includes(key)&&unavailableExtension(key,device));
  if(!missing.length)return '';
  const names=missing.map(key=>controllerInputLabel(key,'xbox',false,device)).join(' / ');
  const hint=!device?.apex_input?.native && device?.apex_input && missing.some(k=>k==='misc4'||k==='misc5')
    ? t('可在「连接助手」尝试飞智原生输入。') : '';
  return t('当前接口未上报 {0}，已保留绑定。').replace('{0}',names)+hint;
}

export function extensionInfo(input:Extension,device?:ControllerIdentity|null) {
  const common=t(padInputLabel(input));
  const physical=controllerInputLabel(input,'xbox',false,device);
  const mode=hasSteamKeys(device)?'Steam Controller 2':device?.apex_input?.native?t('飞智原生输入'):
    !device||device.inputPending||device.apex_input?.sdl_available===false?'':'SDL';
  return [physical,physical!==common&&t('通用名称')+' · '+common,t('内部键值')+' · '+input,
    mode&&t('输入方式')+' · '+mode,extensionWarning([input],device)].filter(Boolean).join('\n');
}

export function visibleExtensions(device:ControllerIdentity|null|undefined, used:(key:string)=>boolean){
  if(hasSteamKeys(device))return extensionControls.filter(key=>!['misc2','misc5','misc6'].includes(key)||used(key)&&key!=='misc2');
  if(!hasApexKeys(device))return extensionControls.filter(key=>!steamExtra(key)||used(key));
  // Keep bindings from other controllers editable, even when this pad lacks their buttons.
  return (['right_paddle1','left_paddle1','right_paddle2','left_paddle2','misc2','misc3','misc4','misc5','misc1','misc6'] as const)
    .filter(key=>{
      if(used(key))return true;
      if(!apexKeyName(key))return false;
      if(device?.buttons&&!device.inputPending)return device.buttons.includes(key);
      return (key!=='misc4'&&key!=='misc5')||device?.apex_input?.native?.compatible===false;
    });
}
