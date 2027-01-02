import {t} from '../i18n';
import {basePad, commandSources, layerAction} from '../layers';
import {hasDelay, isAnalogGamepadBinding} from '../mapping-triggers';
import {isSensorOutput, sensorOutputLabel} from '../sensor-passthrough';
import {padOutputLabel} from '../trigger-output';
import {chordParts, gyroInputLabel, type Action, type GamepadTarget, type Profile, type ProfileLayer, type TriggerSettings} from '../types';
import {motionPadOutputs} from './controller-catalog';
import {controllerInputLabel, dualShockLabels, type ControllerLayout} from './controller-layout';
import {steamLabel} from './steam-controller';
import {steamAnchors, steamCardPoint} from './steam-controller-artwork';
import {buildMappingOverview, overviewGroups, physicalControl} from './controller-mapping-overview';
import {actionOutputLabel} from './GamepadBindingEditor';
import {cameraControlEntries, groupGameActions} from './mapping-commands';

export type ActionMapCardTheme = 'dark' | 'light';
export type ActionMapCardLayout = ControllerLayout | 'steam';

const cardTriggerNames: Record<NonNullable<TriggerSettings['trigger']>, string> = {
  down: '普通按压',
  double: '双击',
  long: '长按',
  on_press: '开始按压',
  on_release: '释放按压',
  short: '短按',
};

const cardGamepadNames: Record<GamepadTarget, string> = {
  none: '键盘与鼠标',
  xbox_360: 'Xbox 360',
  dualshock_4: 'DualShock 4（PS4）',
  dualsense: 'DualSense（PS5）',
};

export type ActionMapCardOptions = {
  layout: ActionMapCardLayout;
  theme: ActionMapCardTheme;
  showOutputs: boolean;
  style?: 'guide' | 'controller';
  scope?: 'current' | 'all';
  layerId?: string;
  // The quick panel already receives a resolved profile with the active layers applied.
  layerName?: string;
  split?: boolean;
};

export type ActionMapRow = {
  badge: string;
  keys: string[];
  controls: string[];
  action: string;
  triggerTag?: string;
  output?: string;
  group?: number;
  bindingKey: string;
  destination: string;
  outputChanged?: boolean;
  passthrough?: boolean;
  activation?: boolean;
  motion?: boolean;
  removed?: boolean;
};
export type ActionMapGroup = {
  id: string;
  title: string;
  side: 'left' | 'right' | 'bottom';
  anchor?: readonly [number, number];
  rows: ActionMapRow[];
};

const xbox: Record<string,string> = {
  south:'A', east:'B', west:'X', north:'Y', left_shoulder:'LB', right_shoulder:'RB',
  left_trigger:'LT', right_trigger:'RT', back:'View', start:'Menu', guide:'Home',
};

function keyLabel(key: string, layout: ActionMapCardLayout, split = false) {
  if (layout === 'steam') return steamLabel(key) || xbox[key] || controllerInputLabel(key, 'xbox', true);
  return (layout === 'ps' ? dualShockLabels : xbox)[key] ?? controllerInputLabel(key, layout, split);
}

function outputName(value: string, profile: Profile, cycle = false) {
  const target = profile.virtual_gamepad;
  const layout = target === 'dualshock_4' || target === 'dualsense' ? 'ps' : 'xbox';
  return chordParts(value).map(part => part.startsWith('pad:')
    ? padOutputLabel(part, key => keyLabel(motionPadOutputs[key] ?? key, layout))
    : actionOutputLabel(part, target, profile.layers)).join(cycle ? ' → ' : ' + ');
}

function triggerTag(value: TriggerSettings & {cycle?: boolean; repeat_ms?: number | null}) {
  const tags: string[] = [];
  if (value.trigger && value.trigger !== 'down') tags.push(t(cardTriggerNames[value.trigger]));
  if (value.toggle) tags.push(t('输出保持'));
  if (value.turbo_ms != null || value.repeat_ms != null) tags.push(t('连发'));
  if (value.cycle) tags.push(t('按次循环'));
  if (value.start_delay_ms) tags.push(t('延迟按下') + ' ' + value.start_delay_ms + ' ms');
  if (value.end_delay_ms) tags.push(t('延迟松开') + ' ' + value.end_delay_ms + ' ms');
  return tags.join(' · ') || undefined;
}

function layerHint(base: Profile, layer: ProfileLayer, label: (input: string) => string) {
  const parts = new Set<string>();
  const describe = (a: Action) => [triggerTag(a), label(a.input)].filter(Boolean).join(' ');
  if (layer.input) {
    const expr = gyroInputLabel(layer.input, term => {
      const action = layerAction(base, term);
      return action ? describe(action) : term.startsWith('action:') ? t('未绑定') : label(term);
    });
    parts.add([layer.activation_mode === 'toggle' ? t('按一下切换') : t('按住启用'), expr].join(' '));
  }
  const exits = new Set<string>();
  for (const action of commandSources(base, layer.id)) {
    if (!action.input) continue;
    const origin = base.layers?.find(item => item.actions.includes(action));
    const prefix = origin && origin !== layer ? origin.name + ' · ' : '';
    for (const token of chordParts(action.output)) {
      const [kind, op, id] = token.split(':');
      if (kind !== 'layer' || id !== layer.id) continue;
      if (op === 'off') exits.add(prefix + describe(action));
      else parts.add(prefix + [op === 'hold' ? t('按住启用') : op === 'toggle' ? t('按一下切换') : t('启用层'), describe(action)].join(' '));
    }
  }
  if (!parts.size) parts.add(t('尚未设置触发按键'));
  if (layer.exit_input) exits.add(label(layer.exit_input));
  if (exits.size) parts.add(t('退出层') + ' ' + [...exits].join(' / '));
  if (base.layer_reset_input) parts.add(t('返回基础层') + ' ' + label(base.layer_reset_input));
  return [...parts].join('  ·  ');
}

// Each occurrence stays independent for layer comparison and physical locations.
// Only the action guide folds equivalent bindings into a single line.
function collectRows(profile: Profile, options: ActionMapCardOptions) {
  const {layout, split, showOutputs} = options;
  const rows: ActionMapRow[] = [];
  const key = (input: string) => keyLabel(input, layout, split);
  const label = (input: string) => gyroInputLabel(input, key);
  function add(input: string, action: string, output = '', tag?: string,
    extra: Partial<Pick<ActionMapRow,'group'|'passthrough'|'activation'|'motion'>> = {}, source = output) {
    const parts = chordParts(input);
    if (!parts.length) return;
    const controls = parts.map(part => {
      if (layout === 'steam') {
        if (/^touch2(?:_|$)/.test(part)) return 'misc2';
        return physicalControl(part);
      }
      return split && part === 'misc2' ? 'touchpad' : physicalControl(part);
    });
    const keys = parts.map(key);
    rows.push({action, keys, controls, badge: keys.join(' + '), triggerTag: tag,
      output: showOutputs && output && output !== action ? output : undefined,
      bindingKey: JSON.stringify([parts.slice().sort(),action,tag]), destination:source, ...extra});
  }
  const groups = groupGameActions(profile.actions.map((value,index) => ({value,index})));
  groups.forEach((group, index) => {
    for (const {value} of group) {
      if (!value.input.trim() || !value.output.trim()) continue;
      const out = outputName(value.output, profile, value.cycle);
      add(value.input, value.name.trim() || out, out, triggerTag(value), {group:index}, value.output);
    }
  });
  if (profile.virtual_gamepad !== 'none') {
    for (const b of basePad(profile)) {
      const passthrough = b.input === b.output && (isAnalogGamepadBinding(b) || (b.trigger ?? 'down') === 'down') &&
        !b.toggle && !hasDelay(b) && b.turbo_ms == null && !b.allow_simultaneous;
      const out = outputName('pad:' + b.output, profile);
      add(b.input, t('虚拟手柄') + ' · ' + out, '', triggerTag(b), {passthrough}, 'pad:' + b.output);
    }
  }
  if (profile.stick_mouse.enabled) add(profile.stick_mouse.stick + '_stick', t('摇杆鼠标'), t('移动鼠标'));
  const g = profile.gyro;
  const {flick, turns, bindings, trackball} = g.motion;
  if (!isSensorOutput(g.output)) {
    if (flick.enabled || flick.stick_aim) add(flick.stick + '_stick', t(flick.stick_aim ? '连续瞄准' : '快速转向'));
    for (const b of bindings) {
      const out = outputName(b.output, profile);
      add(b.input, b.name.trim() || out, out, b.mode === 'hold' ? undefined : t(b.mode === 'turbo' ? '连发' : '输出保持'), {motion:true});
    }
    if (trackball?.horizontal_input) add(trackball.horizontal_input, t('保持水平惯性'),'',undefined,{motion:true});
    if (trackball?.vertical_input) add(trackball.vertical_input, t('保持垂直惯性'),'',undefined,{motion:true});
  }
  for (const turn of turns) {
    add(turn.input, turn.name || t('定角转身'), t({mouse:'鼠标', right_stick:'虚拟右摇杆', both:'鼠标和虚拟右摇杆'}[turn.output]),
      (turn.degrees > 0 ? '+' : '') + turn.degrees + '°');
  }
  // The camera index lists a chord under every physical control. Render the expression once.
  const seen = new Set<string>();
  for (const entries of cameraControlEntries(profile).values()) {
    for (const cam of entries) {
      if (seen.has(cam.kind)) continue;
      seen.add(cam.kind);
      const activation = cam.kind === 'gyro_hold' || cam.kind === 'gyro_toggle';
      for (const input of cam.input.split('|')) add(input, cam.label, '', undefined, {activation, motion:true, group:groups.length + seen.size});
    }
  }
  const gyroSummary = !g.enabled ? t('体感已关闭') : [
    isSensorOutput(g.output) ? t(sensorOutputLabel(g.output)) : t('体感瞄准'),
    g.activation === 'always' ? t('始终开启') : t(g.activation_mode === 'toggle' ? '切换' : '按住') + ' ' + label(g.activation),
  ].join(' · ');
  return {rows, gyroSummary, label};
}

function section(base: Profile, options: ActionMapCardOptions, id?: string) {
  const layer = base.layers?.find(item => item.id === id);
  let profile = base;
  if (layer) {
    const overview = buildMappingOverview(base, layer.id);
    // The overview also includes inherited actions from pre-patch profiles.
    profile = {...overview.profile, actions:overview.entries.flatMap(entry => entry.kind === 'binding' ? [entry.value] : [])};
  }
  const {rows, gyroSummary, label} = collectRows(profile, options);
  const name = layer?.name || options.layerName || t('基础层');
  const hint = layer ? layerHint(base, layer, label) : '';
  return {rows, name, hint, gyroSummary, gyroEnabled:profile.gyro.enabled};
}

// Match occurrences independently, including disabled bindings and removed native passthroughs.
function difference(before: ActionMapRow[], after: ActionMapRow[]) {
  const remaining = before.slice();
  const added = after.filter(row => {
    const index = remaining.findIndex(old => old.bindingKey === row.bindingKey && old.destination === row.destination);
    if (index < 0) return true;
    remaining.splice(index, 1);
    return false;
  });
  // Match unchanged siblings first. An output-only edit is one change even if
  // the recipient chose to hide the output column.
  const changes = added.map(row => {
    const index = remaining.findIndex(old => old.bindingKey === row.bindingKey);
    if (index < 0) return row;
    remaining.splice(index,1);
    return {...row, outputChanged:true};
  });
  return [...changes, ...remaining.map(row => ({...row, removed:true}))];
}

export function guideRows(rows: ActionMapRow[]) {
  const lines: ActionMapRow[][] = [];
  const merged = new Map<string, ActionMapRow[]>();
  for (const row of rows) {
    const key = [row.group, row.removed, row.outputChanged].join('/');
    const line = row.group == null ? undefined : merged.get(key);
    if (line) line.push(row);
    else {
      const next = [row];
      lines.push(next);
      if (row.group != null) merged.set(key, next);
    }
  }
  return lines;
}

function locations(rows: ActionMapRow[], layout: ActionMapCardLayout) {
  const groups: ActionMapGroup[] = overviewGroups.map(group => {
    const swap = layout === 'ps' && (group.id === 'dpad' || group.id === 'left_stick');
    const anchor = layout === 'steam' && group.anchor ? steamCardPoint(steamAnchors[group.id])
      : swap ? overviewGroups.find(g => g.id === (group.id === 'dpad' ? 'left_stick' : 'dpad'))?.anchor : group.anchor;
    return {id:group.id, title:t(group.name), rows:[], anchor:anchor ?? undefined,
      side:group.side === 'extra' ? 'bottom' : group.side};
  });
  groups.push({id:'special',title:t('组合键与特殊动作'),side:'bottom',rows:[]});
  for (const row of rows) {
    // Keep the right pad distinct for coloring but list it with the left pad.
    const center = layout === 'steam' && ['misc1','misc2'].includes(row.controls[0]);
    const group = row.controls.length > 1 ? 'special' : center ? 'center'
      : overviewGroups.find(g => g.controls.some(c => c === row.controls[0]))?.id ?? 'motion';
    groups.find(g => g.id === group)!.rows.push(row);
  }
  return groups.filter(g => g.rows.length).sort((a,b) => (a.anchor?.[1] ?? Infinity) - (b.anchor?.[1] ?? Infinity));
}

export function buildActionMapData(base: Profile, options: ActionMapCardOptions) {
  const all = options.scope === 'all' && !!base.layers?.length;
  const main = section(base, options, all ? undefined : options.layerId);
  const rows = main.rows.filter(row => !row.passthrough);
  const layers = all ? base.layers!.map(layer => {
    const other = section(base, options, layer.id);
    return {...other, rows:difference(main.rows, other.rows),
      gyroSummary:other.gyroSummary === main.gyroSummary ? '' : other.gyroSummary};
  }) : [];
  const boundControls = new Set(rows.flatMap(row => row.controls));
  const groups = locations(rows, options.layout);
  const layout = options.layout === 'steam' ? 'Steam Controller 2' : options.layout === 'ps' ? 'PlayStation' : 'Xbox';
  return {
    title:base.name.trim() || 'Motion Studio', subtitle:main.name + '  ·  ' + layout,
    target:t(cardGamepadNames[base.virtual_gamepad]), hint:main.hint, gyroSummary:main.gyroSummary, gyroEnabled:main.gyroEnabled,
    boundControls, groups, rows, layers, totalCount:rows.length,
  };
}
export type ActionMapData = ReturnType<typeof buildActionMapData>;
