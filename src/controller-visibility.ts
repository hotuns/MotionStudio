import type {Settings} from './types';

type Preferences = Pick<Settings,'auto_hide'|'hide_targets'|'hide_overrides'|'hide_interfaces'>;

// Keep this in sync with Settings::hiding_for. Older profiles used "off" as a target.
export function controllerHiding(settings:Preferences,path:string) {
  const key=path.toLowerCase();
  const stored=settings.hide_targets?.[key];
  const override=settings.hide_overrides?.[key]??(stored==='off'?false:undefined);
  return {interfaces:settings.hide_interfaces?.[key], enabled:override??settings.auto_hide, override, target:stored==='off'?undefined:stored};
}

export function changeHiding(settings:Preferences,path:string,enabled:boolean|undefined) {
  const key=path.toLowerCase();
  const hide_overrides={...settings.hide_overrides};
  const hide_targets={...settings.hide_targets};
  if(hide_targets[key]==='off')delete hide_targets[key];
  if(enabled===undefined)delete hide_overrides[key];
  else hide_overrides[key]=enabled;
  return {hide_overrides,hide_targets};
}
