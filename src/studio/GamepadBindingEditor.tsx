import {layerOutput,type ProfileLayer} from '../types';
import {dualShockLabels} from './controller-layout';
import {t} from '../i18n';
import {chordParts, outputLabel, type GamepadBinding, type GamepadTarget, type Profile} from '../types';
import layout from '../virtual-gamepad-layout.json';
import {padInputLabel} from './controller-catalog';

export const maxGamepadBindings = 64;

export function virtualGamepadControls(target: GamepadTarget) {
  return target === 'none' ? [] : [
    ...layout.buttons,
    ...layout.sticks,
    ...layout.triggers,
    ...(target === 'dualshock_4' || target === 'dualsense' ? layout.dualshock_4 : []),
  ];
}

export function gamepadControlLabel(control: string, target?: GamepadTarget) {
  if ((target === 'dualshock_4' || target === 'dualsense') && dualShockLabels[control]) return dualShockLabels[control];
  if (control === 'left_stick') return t('左摇杆');
  if (control === 'right_stick') return t('右摇杆');
  return t(padInputLabel(control));
}

export function isAnalogGamepadOutput(control: string) {
  return layout.sticks.includes(control) || layout.triggers.includes(control);
}

export function actionOutputLabel(value:string,target?:GamepadTarget,layers?:ProfileLayer[],cycle=false) {
  return chordParts(value).map(part=>part.startsWith('layer:')?layerOutput(part,layers):part.startsWith('pad:')
    ? t('虚拟手柄')+' · '+gamepadControlLabel(part.slice(4),target) : outputLabel(part)).join(cycle?' → ':' + ');
}

export function fillStandardGamepadBindings(target: GamepadTarget, current: GamepadBinding[], actions: Profile['actions'] = []) {
  const controls = virtualGamepadControls(target);
  const active = current.filter(binding => controls.includes(binding.output));
  const inputs = new Set(active.flatMap(binding => chordParts(binding.input)));
  const outputs = new Set(active.map(binding => binding.output));
  for(const action of actions){
    const padOutputs=chordParts(action.output).filter(part=>part.startsWith('pad:'));
    if(!padOutputs.length)continue;
    for(const part of chordParts(action.input))inputs.add(part);
    for(const part of padOutputs)outputs.add(part.slice(4));
  }
  const additions = controls
    .filter(control => !inputs.has(control) && !outputs.has(control))
    .slice(0, Math.max(0, maxGamepadBindings - current.length))
    .map(control => ({input: control, output: control}));
  return [...current, ...additions];
}
