import {controllerInputLabel, type ControllerLayout} from './controller-layout';
import {t} from '../i18n';
import {keyboardKeys} from '../keyboard';
import {chordParts, inputs, mouseOutputs, outputLabel, wheelOutputs, type Action} from '../types';
import type {PickerGroup} from './OptionPicker';

import {controllerGroups, padInputLabel, motionPadOutputs} from './controller-catalog';
export {padInputLabel} from './controller-catalog';

export function padChoices(
  allowed = inputs,
  blocked: string[] = [],
  split = false,
  layout?: ControllerLayout,
  actions?: readonly Action[],
): PickerGroup[] {
  const aliases: Record<string, string> = {left_stick_outer:'左外圈 LS outer ring', right_stick_outer:'右外圈 RS outer ring'};
  const actionMap = new Map<string, string[]>();
  if (actions?.length) {
    const allowedSet = new Set(allowed);
    for (const action of actions) {
      const parts = chordParts(action.input);
      if (parts.length !== 1) continue;
      const pin = parts[0];
      if (!allowedSet.has(pin)) continue;
      const name = action.name.trim();
      if (!name) continue;
      const list = actionMap.get(pin);
      if (!list) actionMap.set(pin, [name]);
      else if (!list.includes(name)) list.push(name);
    }
  }

  const physicalGroups: PickerGroup[] = controllerGroups(allowed, split).map(({label, values}) => ({
    label,
    options: values.map(value => {
      const actionNames = actionMap.get(value);
      return {
        value,
        label: layout ? controllerInputLabel(value, layout, split) : padInputLabel(value, split),
        search: [aliases[value], actionNames?.join(' ')].filter(Boolean).join(' ') || undefined,
        disabled: blocked.includes(value),
      };
    }),
  }));

  if (!actionMap.size) return physicalGroups;

  const actionGroup: PickerGroup = {
    label: '按游戏动作选择',
    options: [...actionMap.entries()].map(([value, names]) => {
      const padLabel = layout ? controllerInputLabel(value, layout, split) : t(padInputLabel(value, split));
      const actionText = names.slice(0, 2).join(' / ');
      return {
        value,
        label: `${actionText} · ${padLabel}`,
        localize: false as const,
        search: [names.join(' '), padLabel, value, aliases[value]].filter(Boolean).join(' '),
        disabled: blocked.includes(value),
      };
    }),
  };

  return [actionGroup, ...physicalGroups];
}

export function motionPadChoices(): PickerGroup[] {
  return padChoices(Object.values(motionPadOutputs)).map(group => ({
    label:'虚拟手柄 · '+group.label,
    options:group.options.map(option => ({...option,
      value:'pad:'+Object.keys(motionPadOutputs).find(pin => motionPadOutputs[pin] === option.value),
    })),
  }));
}

export function keyboardChoices(allowed: string[], prefix = '', blocked: string[] = []): PickerGroup[] {
  const groups = [['typing','主键区'], ['function','功能键'], ['navigation','导航与扩展键'],
    ['numpad','数字小键盘'], ['modifier','修饰键']];
  return groups.map(([group,label]) => ({label, options:keyboardKeys
    .filter(key => key.group === group && allowed.includes(key.name))
    .map(key => ({value:prefix + key.name, label:key.label, search:key.code, disabled:blocked.includes(prefix + key.name)})),
  }));
}

export function outputChoices(includeModifiers = true, blocked: string[] = []): PickerGroup[] {
  const mouse = (values: string[]) => values.map(value => ({value, label:outputLabel(value), disabled:blocked.includes(value)}));
  return [
    {label:'鼠标', options:mouse(mouseOutputs)}, {label:'鼠标滚轮', options:mouse(wheelOutputs)},
    ...keyboardChoices(keyboardKeys.filter(key => includeModifiers || !key.modifier).map(key => key.name), 'key:', blocked),
  ];
}
