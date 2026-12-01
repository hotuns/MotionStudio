import type { OverlayDevice } from '../controller-overlay';
import { t } from '../i18n';
import { padInputLabel } from './controller-catalog';

export type ControllerLayout = 'xbox' | 'ps';
export type ControllerIdentity = Pick<OverlayDevice, 'name' | 'vendor' | 'product'>;

export function controllerModel(device: ControllerIdentity) {
  const { vendor, product, name } = device;
  if ((vendor === 0x054c && [0x0ce6, 0x0df2].includes(product)) || /dualsense/i.test(name)) return 'dualSense';
  if ((vendor === 0x054c && [0x05c4, 0x09cc, 0x0ba0].includes(product)) || /dualshock\s*4/i.test(name)) return 'dualShock4';
  if ((vendor === 0x057e && product === 0x2009) || /switch\s+pro/i.test(name)) return 'switchPro';
  if ((vendor === 0x045e && [0x028e, 0x0719].includes(product)) || /xbox\s*360/i.test(name)) return 'xbox360';
  return 'xboxOne';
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

export function controllerInputLabel(input: string, layout: ControllerLayout, split = false) {
  const label = t(padInputLabel(input, split));
  if (layout === 'xbox') return label;
  if (input === 'back') return 'Share / Create';
  if (dualShockLabels[input]) return dualShockLabels[input];
  return label.replace(/^LT\b/, 'L2').replace(/^RT\b/, 'R2');
}

export const extensionControls = ['left_paddle1', 'left_paddle2', 'right_paddle1', 'right_paddle2',
  'misc1', 'misc2', 'misc3', 'misc4', 'misc5', 'misc6'] as const;
export const extensionLegends: Record<typeof extensionControls[number], string> = {
  left_paddle1: 'L P1', left_paddle2: 'L P2', right_paddle1: 'R P1', right_paddle2: 'R P2',
  misc1: 'M1', misc2: 'M2', misc3: 'M3', misc4: 'M4', misc5: 'M5', misc6: 'M6',
};
