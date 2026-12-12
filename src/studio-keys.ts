import {shortcutFromEvent, shortcutModifier, shortcutTriggerIdentity} from './shortcuts';
import type {Shortcut} from './types';

export const studioActions = {search:'搜索页面和操作', save:'保存当前配置', apply:'应用当前配置'} as const;
export type StudioAction = keyof typeof studioActions;
export type StudioKeys = Record<StudioAction, Shortcut>;
export const actionIds = Object.keys(studioActions) as StudioAction[];
const control = (key:string):Shortcut => ({key, ctrl:true, shift:false, alt:false});
export const defaultStudioKeys:StudioKeys = {search:control('K'), save:control('S'), apply:control('ENTER')};
export const studioKeyId = (key:Shortcut) => shortcutTriggerIdentity({kind:'keyboard',key});
export const storageKey = 'motion-studio-window-shortcuts';
export function readStudioKeys():StudioKeys {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (actionIds.every(action => typeof stored?.[action]?.key === 'string' &&
        ['ctrl','alt','shift'].every(flag => typeof stored[action][flag] === 'boolean'))) return stored;
  } catch { /* Defaults also work without browser storage. */ }
  return defaultStudioKeys;
}
export function windowKey(event:KeyboardEvent) {
  const result = shortcutFromEvent(event,true);
  if (result.shortcut && (shortcutModifier(result.shortcut.key) ||
      !(result.shortcut.ctrl || result.shortcut.alt || /^F\d+$/.test(result.shortcut.key)))) return {};
  return result;
}
