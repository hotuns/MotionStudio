import {flickOutput} from '../motion-presets';
import {isSensorOutput} from '../sensor-passthrough';
import {hasGameCurveCorrection} from '../stick-response';
import type {Profile} from '../types';
import {gameTabs, type GameTab} from './game-tabs';

export type UiMode = 'simple' | 'pro';

export const UI_MODE_STORAGE_KEY = 'motion-studio-ui-mode';

export const simpleStudioPages = [
  'games',
  'controllerStatus',
  'profiles',
  'switching',
  'components',
  'settings',
] as const;

export function isSimpleStudioPage(page: string): boolean {
  return (simpleStudioPages as readonly string[]).includes(page);
}

export const simpleGameTabs: readonly GameTab[] = [
  'actions',
  'gameActions',
  'motion',
  'sticks',
  'triggers',
  'feedback',
];

export const simpleSettingSections: readonly string[] = [
  'motion-main',
  'motion-activation',
  'motion-sensitivity',
  'motion-acceleration',
  'motion-sensor',
  'motion-calibration',
  'stick-deadzone',
  'stick-curves',
  'stick-antideadzone',
  'stick-mouse',
  'trigger-stages',
  'feedback-general',
];

export function isSimpleSettingSection(section: string): boolean {
  return simpleSettingSections.includes(section);
}

export function isSimpleGameTab(tab: GameTab): boolean {
  return simpleGameTabs.includes(tab);
}

export function isTabRelevantForProfile(tab: GameTab, profile?: Profile): boolean {
  if (!profile) return true;
  if (profile.virtual_gamepad === 'none' && (tab === 'compensation' || tab === 'feedback')) return false;
  if (tab === 'compensation' && !hasGameCurveCorrection(profile.gyro)) {
    const gyroUsesRightStick = profile.gyro.enabled && profile.gyro.output === 'right_stick';
    const flick = profile.gyro.motion.flick;
    const flickActive = (flick.enabled || flick.stick_aim) && (profile.gyro.enabled || flick.standalone);
    const flickUsesRightStick = flickActive && flickOutput(profile.gyro) === 'right_stick';
    const rightStickToMouse = profile.stick_mouse.enabled && profile.stick_mouse.stick === 'right';
    if (!gyroUsesRightStick && !flickUsesRightStick && rightStickToMouse) return false;
  }
  if (isSensorOutput(profile.gyro.output) && tab === 'flick' && !profile.gyro.motion.turns.length) return false;
  return true;
}

export function visibleGameTabs(mode: UiMode, profile?: Profile) {
  return gameTabs.filter(item => (mode === 'pro' || isSimpleGameTab(item.id)) && isTabRelevantForProfile(item.id, profile));
}

export function readUiMode(): UiMode {
  try {
    return localStorage.getItem(UI_MODE_STORAGE_KEY) === 'pro' ? 'pro' : 'simple';
  } catch {
    return 'simple';
  }
}

export function writeUiMode(mode: UiMode): void {
  try {
    localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
  } catch {
    // Keep mode switching usable when storage is unavailable.
  }
}

export function profileProFeatures(profile: Profile): string[] {
  const features: string[] = [];
  if (profile.layers?.length) features.push('配置层');
  const flick = profile.gyro.motion.flick;
  if (flick.enabled || flick.stick_aim) features.push('快速转向');
  if (profile.virtual_gamepad !== 'none' && hasGameCurveCorrection(profile.gyro)) features.push('线性补偿');
  if (profile.gyro.motion.bindings.length) features.push('体感动作');
  if (profile.gyro.motion.turns.length) features.push('定角转身');
  return features;
}
