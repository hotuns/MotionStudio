import {hasSteamKeys, steamTouchGroups} from './steam-controller';
import {hasDelay, isAnalogGamepadBinding} from '../mapping-triggers';
import {useStickZones} from './StickZones';
import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Quaternion} from 'three';
import {flickOutput} from '../motion-presets';
import {isSensorOutput, sensorOutputLabel} from '../sensor-passthrough';
import {gyroAccelerationToIo, ioBezierSvgPath, sampleMonotoneBezier} from '../response-curve';
import {controllerOrientation, controllerViewPose} from '../controller-pose';
import {useLiveDeviceStatus} from './useLiveDeviceStatus';
import {t} from '../i18n';
import {
  buttonNames,
  chordParts,
  gyroInputs,
  labels,
  zoneInputs,
  type Device,
  type Profile,
  type Status,
} from '../types';
import {actionTemplates} from './action-templates';
import {triggerNames} from './BindingFields';
import Controller, {pressedControllerButtons} from './Controller';
import type {Controller3DCallout, Controller3DHoverTooltip, ControllerPreviewFailure} from './Controller3D';
import type {MappingKind} from './controller-model-animation';
import {ControllerLayoutPicker, useControllerLayout, useControllerModel} from './ControllerLayoutPicker';
import {
  extensionControls,
  extensionInfo,
  extensionLegend,
  modelControlLabel,
  visibleExtensions,
  type ControllerModelId,
} from './controller-layout';
import {physicalControl, type OverviewEntry} from './controller-mapping-overview';
import padLayout from '../virtual-gamepad-layout.json';
import {actionOutputLabel, gamepadControlLabel} from './GamepadBindingEditor';
import {motionActionLabels} from './MotionActionEditor';
import {ControlCommandList} from './ControlCommandList';
import {cameraControlEntries} from './mapping-commands';
import type {Capture} from './ActionMappings';
import type {UiMode} from './ui-mode';
import styles from './SimpleMappingView.module.css';
import cmdStyles from './ControlCommandList.module.css';

const Controller3D = lazy(() => import('./Controller3D'));

type Props = {
  onResetInput?: (input: string) => void;
  initialTouch?: boolean;
  initialStick?: 'left' | 'right';
  profile: Profile;
  baseProfile: Profile;
  layerId: string;
  layerName?: string;
  entries: OverviewEntry[];
  device?: Device | null;
  status?: Status;
  blocked: boolean;
  canAdd: boolean;
  canFillGamepad: boolean;
  capture: Capture | null;
  uiMode: UiMode;
  onUiMode: (mode: UiMode) => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  onEditBase?: () => void;
  onOverviewSetting?: (tab: 'motion' | 'sticks' | 'flick') => void;
  onFillGamepad: () => void;
  onOpen: (entry: OverviewEntry) => void;
  onAdd: (input: string) => void;
  onQuickBind: (control: string, output: string, existingIndex: number | null) => void;
  onAssignPending?: (actionIndex: number, control: string) => void;
  onRenameAction?: (index: number, name: string) => void;
  onApplyTemplate?: (templateId: string) => void;
  onApplyStickPreset?: (stick: 'left_stick' | 'right_stick', preset: 'wasd' | 'arrows') => void;
  onBatch?: (floating?: boolean) => void;
  onOpenGameActions?: () => void;
  onQuickGamepadBind: (control: string, targetControl: string, existingIndex: number | null) => void;
  onRemoveAction: (index: number) => void;
  onRemoveGamepad: (index: number) => void;
  onRemoveMotion?: (kind: 'motion' | 'turn', index: number) => void;
  onCaptureOutput: (onOutput: (output: string) => void, padOutputs?: string[]) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
};

const stickButtons = [
  ['up', '↑'],
  ['left', '←'],
  ['click', ''],
  ['right', '→'],
  ['down', '↓'],
] as const;

const touchpadSubInputs: readonly (readonly [string, string])[] = [
  ['touchpad', '按下'],
  ['touch1', '接触 1'],
  ['touch2', '接触 2'],
  ['touch_swipe_up', '上滑'],
  ['touch_swipe_down', '下滑'],
  ['touch_swipe_left', '左滑'],
  ['touch_swipe_right', '右滑'],
];

const MODEL_WATERMARKS: Record<ControllerModelId, string> = {
  dualSense: 'DUALSENSE',
  dualShock4: 'DUALSHOCK 4',
  xboxOne: 'XBOX SERIES',
  xbox360: 'XBOX 360',
  switchPro: 'SWITCH PRO',
  steamController: 'STEAM CONTROLLER 2',
};

const STANDARD_GRID_SLOTS = [
  'left_trigger',
  'right_trigger',
  'left_shoulder',
  'right_shoulder',
  'left_stick',
  'right_stick',
  'north',
  'east',
  'south',
  'west',
  'dpad_up',
  'touchpad',
] as const;

const SC2_GRID_SLOTS = [
  'left_trigger',
  'right_trigger',
  'left_shoulder',
  'right_shoulder',
  'left_stick',
  'right_stick',
  'touchpad',
  'misc2',
  'left_paddle1',
  'right_paddle1',
  'south',
  'east',
] as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function isPassthroughEntry(entry: OverviewEntry): boolean {
  return (
    entry.kind === 'gamepad' &&
    entry.value.input === entry.value.output &&
    (entry.value.trigger ?? 'down') === 'down' &&
    !entry.value.toggle &&
    !hasDelay(entry.value) &&
    entry.value.turbo_ms == null
  );
}

function entryInputs(entry: OverviewEntry): string[] {
  if (entry.kind === 'setting') return [entry.input];
  return chordParts(entry.value.input);
}

export function SimpleMappingView({
  onResetInput,
  initialTouch,
  initialStick,
  profile,
  baseProfile,
  layerId,
  layerName,
  entries: sourceEntries,
  device,
  status,
  blocked,
  canAdd,
  canFillGamepad,
  capture,
  uiMode,
  onUpdate,
  onEditBase,
  onOverviewSetting,
  onFillGamepad,
  onOpen,
  onAssignPending,
  onApplyTemplate,
  onApplyStickPreset,
  onBatch,
  onOpenGameActions,
  onQuickGamepadBind,
  onRemoveAction,
  onRemoveGamepad,
  onRemoveMotion,
  onCaptureOutput,
  onCancelCapture,
  onAssignEscape,
}: Props) {
  const layout = useControllerLayout(device);
  const activeModel = useControllerModel(device);
  const live = useLiveDeviceStatus(device, status);
  const [requested, setSelected] = useState<string | null>(
    initialTouch ? 'touchpad' : initialStick ? initialStick + '_stick_inner' : null,
  );
  const [prefer2D, setPrefer2D] = useState(false);
  const [showCallouts, setShowCallouts] = useState(true);
  const [previewFailure, setPreviewFailure] = useState<ControllerPreviewFailure>();
  const [orbitRotated, setOrbitRotated] = useState(false);
  const [orbitResetToken, setOrbitResetToken] = useState(0);
  const poseOrigin = useRef<{key: string; rotation: Quaternion}>();
  const [widgetCollapsed, setWidgetCollapsed] = useState(false);

  useEffect(() => {
    setPreviewFailure(undefined);
  }, [activeModel]);

  const steam = hasSteamKeys(device) || activeModel === 'steamController';
  const modelDevice = useMemo(
    () =>
      steam && !hasSteamKeys(device)
        ? {
            id: device?.id ?? 0,
            name: 'Steam Controller 2',
            vendor: 0x28de,
            product: 0x1302,
            path: device?.path ?? '',
            origin: device?.origin ?? ('physical' as const),
            gyro: true,
            gamepad: true,
            accelerometer: true,
            steam_controller: true,
            touchpads: 2,
            buttons: [
              ...(device?.buttons ?? []),
              'cap_l',
              'cap_r',
              'grip_l',
              'grip_r',
              'left_paddle1',
              'left_paddle2',
              'right_paddle1',
              'right_paddle2',
              'touchpad',
              'misc1',
              'misc2',
            ],
          }
        : device,
    [steam, device],
  );

  const entries = useMemo(
    () =>
      steam
        ? sourceEntries.map(entry =>
            entry.controls.includes('misc2')
              ? {...entry, controls: [...new Set(entry.controls.map(key => (key === 'misc2' ? 'touchpad' : key)))]}
              : entry,
          )
        : sourceEntries,
    [sourceEntries, steam],
  );
  const touchControl = (key: string) => (steam && key === 'misc2' ? 'touchpad' : physicalControl(key));
  const zones = profile.touchpad?.zones;
  const grouped = zones?.enabled && !(profile.virtual_gamepad === 'dualsense' && profile.touchpad?.passthrough);
  const touchGroups: {name: string; status?: string; options: typeof touchpadSubInputs}[] = [];
  if (
    steam &&
    (profile.touchpad?.steam || (!grouped && !(profile.virtual_gamepad === 'dualsense' && profile.touchpad?.passthrough)))
  ) {
    touchGroups.push(...steamTouchGroups(profile.touchpad?.steam));
  } else if (grouped) {
    const swipeZones: string[] = [];
    zones.modes.forEach((mode, i) => {
      const name = t(labels[zoneInputs[i]]);
      if (mode === 'swipe') swipeZones.push(name);
      else if (mode === 'touch')
        touchGroups.push({
          name,
          options: [
            [zoneInputs[i], '触摸'],
            [zoneInputs[i + 6], '按下'],
          ],
        });
      else touchGroups.push({name, status: t(mode === 'mouse' ? '鼠标' : '关闭'), options: []});
    });
    if (swipeZones.length) touchGroups.push({name: swipeZones.join(' / '), options: touchpadSubInputs.slice(3)});
  } else {
    touchGroups.push({name: '', options: touchpadSubInputs});
  }
  const availableTouch = touchGroups.flatMap(g => g.options.map(([id]) => id));
  const selected =
    requested && touchControl(requested) === 'touchpad' && !availableTouch.includes(requested)
      ? availableTouch[0] ?? 'touchpad'
      : requested;

  const [hovered, setHovered] = useState<string | null>(null);
  const [assigningIndex, setAssigningIndex] = useState<number | null>(null);
  const split = steam || (device?.touchpads ?? 0) >= 2;
  const virtual = profile.virtual_gamepad !== 'none';
  const locked = blocked || !!capture;

  const cameraByControl = useMemo(() => cameraControlEntries(profile), [profile]);

  const motionControls = useMemo(() => {
    const set = new Set<string>();
    if (profile.gyro.enabled && profile.gyro.activation && profile.gyro.activation !== 'always') {
      for (const raw of gyroInputs(profile.gyro.activation)) {
        if (raw && !raw.startsWith('action:')) set.add(physicalControl(raw));
      }
    }
    for (const key of cameraByControl.keys()) set.add(key);
    return set;
  }, [profile.gyro.enabled, profile.gyro.activation, cameraByControl]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      if (virtual && isPassthroughEntry(entry)) continue;
      for (const control of entry.controls) {
        map.set(control, (map.get(control) ?? 0) + 1);
      }
    }
    for (const [control, list] of cameraByControl) {
      map.set(control, (map.get(control) ?? 0) + list.length);
    }
    return map;
  }, [entries, virtual, cameraByControl]);

  const visibleExtensionList = useMemo(
    () => visibleExtensions(modelDevice, control => counts.has(control) || selected === control),
    [modelDevice, counts, selected],
  );

  const pressedSet = pressedControllerButtons(status);
  const pressed = [...pressedSet];
  const controlName = (control: string) =>
    control === 'touchpad' && !steam ? t('触摸板') : modelControlLabel(control, activeModel, split, modelDevice);
  const inputName = (input: string) =>
    chordParts(input)
      .map(part => modelControlLabel(part, activeModel, split, modelDevice))
      .join(' + ');

  function entrySummary(entry: OverviewEntry) {
    if (entry.kind === 'setting') {
      const output = entry.setting === 'flick' ? flickOutput(profile.gyro) : profile.gyro.output;
      const passthrough = isSensorOutput(output);
      const gyroOutput = t(passthrough ? sensorOutputLabel(output) : output === 'mouse' ? '鼠标' : '虚拟右摇杆');
      if (entry.setting === 'stick_mouse') {
        return {title: t('摇杆鼠标'), output: t('移动鼠标'), badge: t('摇杆设置')};
      }
      if (entry.setting === 'flick') {
        return {
          title: t(profile.gyro.motion.flick.stick_aim ? '连续瞄准' : '快速转向'),
          output: gyroOutput,
          badge: t('快速转向'),
        };
      }
      return {title: t(passthrough ? sensorOutputLabel(output) : '体感瞄准'), output: gyroOutput, badge: t('体感')};
    }
    if (entry.kind === 'motion' || entry.kind === 'turn') {
      const value = motionActionLabels(entry);
      return {
        title: entry.value.name,
        output: entry.kind === 'turn' ? `${value.output} · ${entry.value.degrees}°` : value.output,
        badge: value.tag,
      };
    }
    if (entry.kind === 'gamepad') {
      const analog = isAnalogGamepadBinding(entry.value);
      const trigger = entry.value.trigger ?? 'down';
      return {
        title: inputName(entry.value.input),
        output: gamepadControlLabel(entry.value.output, profile.virtual_gamepad),
        badge:
          !analog && trigger !== 'down'
            ? t(triggerNames[trigger])
            : entry.value.turbo_ms != null
              ? t('连发')
              : entry.value.toggle
                ? t('输出保持')
                : undefined,
      };
    }
    const trigger = entry.value.trigger ?? 'down';
    const badges: string[] = [];
    if (chordParts(entry.value.input).length > 1) badges.push(t('组合键'));
    if (trigger !== 'down') badges.push(t(triggerNames[trigger]));
    if (entry.value.toggle) badges.push(t('输出保持'));
    if (entry.value.turbo_ms != null) badges.push(t('连发'));
    return {
      title: entry.value.name || inputName(entry.value.input),
      output:
        actionOutputLabel(entry.value.output, profile.virtual_gamepad, profile.layers, entry.value.cycle) ||
        t('未设置输出'),
      badge: badges.join(' · ') || undefined,
    };
  }

  const physical = selected ? touchControl(selected) : null;
  const selectedStick = physical && padLayout.sticks.includes(physical) ? physical : null;
  const selectedTrigger = physical && padLayout.triggers.includes(physical) ? physical : null;
  const selectedTouchpad = physical === 'touchpad';
  const zoneReadings = useStickZones(profile, selectedStick ? status?.axes : undefined);
  const wholeStick = !!selectedStick && selected === selectedStick;

  const subInputMap = useMemo(() => {
    const byInput = new Map<string, OverviewEntry[]>();
    if (!physical) return byInput;
    for (const entry of entries) {
      if (!entry.controls.includes(physical)) continue;
      for (const input of entryInputs(entry)) {
        if (touchControl(input) !== physical) continue;
        const items = byInput.get(input);
        if (items) items.push(entry);
        else byInput.set(input, [entry]);
      }
    }
    return byInput;
  }, [entries, physical, steam]);

  const selectedEntries = useMemo(() => {
    if (!selected) return [];
    if (selectedStick || selectedTrigger || selectedTouchpad) {
      return subInputMap.get(selected) ?? [];
    }
    return entries.filter(entry => entry.controls.includes(selected));
  }, [entries, selected, selectedStick, selectedTrigger, selectedTouchpad, subInputMap]);

  const customControls = useMemo(() => {
    const seen = new Set<string>();
    const list: {
      control: string;
      name?: string;
      output: string;
      badge?: string;
      kind: MappingKind;
      isMotion?: boolean;
    }[] = [];
    const pushControl = (control: string) => {
      if (control === 'motion' || control === 'unbound' || seen.has(control)) return;
      seen.add(control);
      const items = entries.filter(item => item.controls.includes(control) && !(virtual && isPassthroughEntry(item)));
      const cams = cameraByControl.get(control) ?? [];
      const total = items.length + cams.length;
      if (!total) return;

      const hasGyroLink =
        motionControls.has(control) ||
        cams.length > 0 ||
        items.some(it => it.kind === 'setting' || it.kind === 'motion' || it.kind === 'turn');
      const hasLayerOrSpecial = items.some(it => {
        if (it.kind === 'binding') {
          return (
            it.value.output.includes('layer:') ||
            chordParts(it.value.input).length > 1 ||
            (it.value.trigger ?? 'down') !== 'down'
          );
        }
        if (it.kind === 'gamepad') {
          return (it.value.trigger ?? 'down') !== 'down' || !!it.value.toggle || it.value.turbo_ms != null;
        }
        return false;
      });
      const kind: MappingKind = hasGyroLink ? 'motion' : hasLayerOrSpecial ? 'layer' : 'custom';

      if (control === 'left_stick' || control === 'right_stick') {
        const outs = items
          .filter(it => it.kind === 'binding')
          .map(it => (it.kind === 'binding' ? it.value.output : ''));
        if (['key:W', 'key:A', 'key:S', 'key:D'].every(k => outs.includes(k))) {
          list.push({control, name: t('移动'), output: 'WASD', kind});
          return;
        }
      }

      if (items.length) {
        const first = entrySummary(items[0]);
        const cName = controlName(control);
        const cleanName =
          first.title && first.title !== first.output && first.title !== cName ? first.title : undefined;
        const gyroSuffix =
          hasGyroLink && cams.length > 0 && !first.output.includes(t('体感')) ? ` + ${t('体感')}` : '';
        list.push({
          control,
          name: cleanName,
          output: (total > 1 && !gyroSuffix ? `${first.output} (+${total - 1})` : first.output) + gyroSuffix,
          badge: first.badge,
          kind,
          isMotion: hasGyroLink,
        });
      } else {
        list.push({
          control,
          output: total > 1 ? `${cams[0].label} (+${total - 1})` : cams[0].label,
          badge: t('体感'),
          kind: 'motion',
          isMotion: true,
        });
      }
    };
    for (const entry of entries) {
      if (virtual && isPassthroughEntry(entry)) continue;
      for (const control of entry.controls) pushControl(control);
    }
    for (const control of cameraByControl.keys()) pushControl(control);
    return list;
  }, [entries, virtual, layout, activeModel, split, profile, cameraByControl, motionControls]);

  const customByControl = useMemo(() => {
    const map = new Map<
      string,
      {control: string; name?: string; output: string; badge?: string; kind: MappingKind; isMotion?: boolean}
    >();
    for (const item of customControls) map.set(item.control, item);
    return map;
  }, [customControls]);

  const controlKinds = useMemo(() => {
    const map = new Map<string, MappingKind>();
    for (const item of customControls) map.set(item.control, item.kind);
    return map;
  }, [customControls]);

  const controlHints = useMemo(() => {
    const hints = new Map<string, string>();
    for (const item of customControls) {
      const label = controlName(item.control);
      hints.set(item.control, item.name ? `${label} · ${item.name} (${item.output})` : `${label} · ${item.output}`);
    }
    return hints;
  }, [customControls, layout, activeModel, split, modelDevice]);

  const unassignedActions = useMemo(
    () =>
      profile.actions
        .map((action, index) => ({action, index}))
        .filter(({action}) => !action.input.trim()),
    [profile.actions],
  );
  const activeAssigning =
    assigningIndex !== null && profile.actions[assigningIndex] && !profile.actions[assigningIndex].input.trim()
      ? {index: assigningIndex, action: profile.actions[assigningIndex]}
      : null;

  function shortBadgeLabel(control: string): string {
    if (activeModel === 'steamController') {
      switch (control) {
        case 'touchpad':
          return t('左板');
        case 'misc2':
          return t('右板');
        case 'left_paddle1':
          return 'L4';
        case 'left_paddle2':
          return 'L5';
        case 'right_paddle1':
          return 'R4';
        case 'right_paddle2':
          return 'R5';
        case 'grip_l':
          return t('左握把');
        case 'grip_r':
          return t('右握把');
        case 'guide':
          return 'Steam';
        case 'misc1':
          return '•••';
      }
    }
    if (activeModel === 'switchPro') {
      switch (control) {
        case 'left_trigger':
          return 'ZL';
        case 'right_trigger':
          return 'ZR';
        case 'left_shoulder':
          return 'L';
        case 'right_shoulder':
          return 'R';
        case 'south':
          return 'B';
        case 'east':
          return 'A';
        case 'west':
          return 'Y';
        case 'north':
          return 'X';
        case 'back':
          return '−';
        case 'start':
          return '+';
        case 'guide':
          return '⌂';
        case 'misc1':
          return t('截图');
      }
    }
    const ps = activeModel === 'dualSense' || activeModel === 'dualShock4';
    switch (control) {
      case 'left_trigger':
        return ps ? 'L2' : 'LT';
      case 'right_trigger':
        return ps ? 'R2' : 'RT';
      case 'left_shoulder':
        return ps ? 'L1' : 'LB';
      case 'right_shoulder':
        return ps ? 'R1' : 'RB';
      case 'left_stick':
        return 'LS';
      case 'right_stick':
        return 'RS';
      case 'left_stick_click':
        return ps ? 'L3' : 'LS';
      case 'right_stick_click':
        return ps ? 'R3' : 'RS';
      case 'north':
        return ps ? '△' : 'Y';
      case 'east':
        return ps ? '○' : 'B';
      case 'south':
        return ps ? '×' : 'A';
      case 'west':
        return ps ? '□' : 'X';
      case 'touchpad':
        return t('触摸板');
      case 'guide':
        return ps ? 'PS' : '⌂';
      default:
        if (control.startsWith('dpad_')) return controlName(control);
        if ((extensionControls as readonly string[]).includes(control)) {
          return extensionLegend(control as (typeof extensionControls)[number], modelDevice);
        }
        return controlName(control);
    }
  }

  // Compact keycap strip + 3D projected callouts & hover bubble
  const gridTiles = useMemo(() => {
    const baseSlots: readonly string[] =
      activeModel === 'steamController'
        ? SC2_GRID_SLOTS
        : activeModel === 'xboxOne' || activeModel === 'xbox360' || activeModel === 'switchPro'
          ? [...STANDARD_GRID_SLOTS.slice(0, 11), 'misc1']
          : STANDARD_GRID_SLOTS;
    const merged = new Set<string>(baseSlots);
    for (const item of customControls) merged.add(item.control);
    return [...merged].map(control => {
      const mapped =
        customByControl.get(control) ?? (control === 'misc2' ? customByControl.get('touch2') : undefined);
      return {
        control,
        badge: shortBadgeLabel(control),
        name: mapped?.name,
        output: mapped?.output,
        bound: !!mapped,
        kind: mapped?.kind,
        isMotion: !!mapped?.isMotion || motionControls.has(control),
      };
    });
  }, [activeModel, customControls, customByControl, layout, modelDevice, split, motionControls]);

  const callouts3D = useMemo<Controller3DCallout[]>(
    () =>
      customControls.map(item => ({
        control: item.control,
        badge: shortBadgeLabel(item.control),
        label: item.name ? `${item.name} · ${item.output}` : item.output,
        kind: item.kind,
      })),
    [customControls, activeModel, layout, modelDevice],
  );

  const hoverTooltip3D = useMemo<Controller3DHoverTooltip | null>(() => {
    if (!hovered) return null;
    const mapped =
      customByControl.get(hovered) ?? (hovered === 'misc2' ? customByControl.get('touch2') : undefined);
    const badge = shortBadgeLabel(hovered);
    if (mapped) {
      return {
        control: hovered,
        badge,
        title: mapped.name || controlName(hovered),
        detail: mapped.badge ? `${mapped.output} · ${mapped.badge}` : mapped.output,
        kind: mapped.kind,
      };
    }
    return {
      control: hovered,
      badge,
      title: controlName(hovered),
      detail: virtual ? t('默认直通 · 点击自定义') : t('未绑定 · 点击绑定'),
      kind: 'passthrough',
    };
  }, [hovered, customByControl, activeModel, layout, modelDevice, virtual]);

  function handleSelectControl(control: string, explicitTouch = false) {
    if (locked) return;
    if (steam && control === 'misc2' && !activeAssigning) {
      const rightPadInput = availableTouch.find(key => key.startsWith('touch2') || key === 'misc2') ?? 'misc2';
      setSelected(current => (current === rightPadInput ? null : rightPadInput));
      return;
    }
    if (
      activeAssigning &&
      onAssignPending &&
      (explicitTouch || (control !== 'touchpad' && !(steam && control === 'misc2'))) &&
      !padLayout.sticks.includes(control)
    ) {
      const nextPending = unassignedActions.find(item => item.index !== activeAssigning.index)?.index ?? null;
      onAssignPending(activeAssigning.index, control);
      setAssigningIndex(nextPending);
      setSelected(nextPending !== null && physicalControl(control) === selectedStick ? selectedStick : null);
      return;
    }
    setSelected(current => (current === control ? null : control));
  }

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !locked && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, locked]);

  // Real-time gyro telemetry
  const gyroVec = live?.gyro ?? [0, 0, 0];
  const yawDps = -(gyroVec[1] ?? 0);
  const gyroSpeedDps = Math.hypot(gyroVec[0] ?? 0, gyroVec[1] ?? 0, gyroVec[2] ?? 0);
  const gyroMoving = !!live && gyroSpeedDps > Math.max(1.2, profile.gyro.motion.cutoff_dps ?? 0);

  // Rolling dual-trace waveform buffer (raw vs smoothed)
  const waveHistory = useRef<{raw: number; smooth: number}[]>(
    Array.from({length: 34}, (_, i) => ({
      raw: Math.sin(i * 0.45) * 0.16 + (i % 2 === 0 ? 0.06 : -0.06),
      smooth: Math.sin(i * 0.45) * 0.11,
    })),
  );
  const smoothAccum = useRef(0);
  const [, bumpWave] = useState(0);
  useEffect(() => {
    if (!live) return;
    const rawNorm = clamp(yawDps / 140, -1, 1);
    const alpha = clamp(16 / (16 + Math.max(2, profile.gyro.smoothing_ms || 12)), 0.14, 0.88);
    smoothAccum.current = smoothAccum.current + alpha * (rawNorm - smoothAccum.current);
    const gated = Math.abs(gyroSpeedDps) <= (profile.gyro.motion.cutoff_dps ?? 0) ? 0 : smoothAccum.current;
    waveHistory.current = [...waveHistory.current.slice(1), {raw: rawNorm, smooth: gated}];
    bumpWave(n => (n + 1) % 1000);
  }, [live?.input_serial, yawDps, gyroSpeedDps, profile.gyro.smoothing_ms, profile.gyro.motion.cutoff_dps]);

  const rawWavePath = useMemo(
    () =>
      waveHistory.current
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${(idx * (156 / 33)).toFixed(1)} ${(18 - pt.raw * 14).toFixed(1)}`)
        .join(' '),
    [live?.input_serial],
  );
  const smoothWavePath = useMemo(
    () =>
      waveHistory.current
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${(idx * (156 / 33)).toFixed(1)} ${(18 - pt.smooth * 14).toFixed(1)}`)
        .join(' '),
    [live?.input_serial],
  );

  const activeCustomFilters = (profile.gyro.motion.custom_filters ?? []).filter(f => f.enabled);
  const filterLatencyUs = (status?.motion?.filters ?? []).reduce((sum, f) => sum + (f.enabled ? f.last_us : 0), 0);
  const widgetMetric =
    filterLatencyUs > 0
      ? `${(filterLatencyUs / 1000).toFixed(1)}ms`
      : profile.gyro.smoothing_ms > 0
        ? `${Math.round(profile.gyro.smoothing_ms)}ms`
        : `${Math.round(live?.stats?.gyro_hz || 1000)}Hz`;

  // Gyro curve scaled by current sensitivity + deadzone band + live telemetry dot
  const gyroCurve = useMemo(() => gyroAccelerationToIo(profile.gyro.acceleration), [profile.gyro.acceleration]);
  const curveSvgPath = useMemo(() => ioBezierSvgPath(gyroCurve.ioBezier), [gyroCurve.ioBezier]);
  const fullDps = Math.max(30, gyroCurve.fullDps);
  const cutoffDps = Math.max(0, profile.gyro.motion.cutoff_dps ?? 0);
  const deadzoneWidth = clamp((cutoffDps / fullDps) * 100, 0, 35);
  // Visual vertical scale reflects current sensitivity so dragging the sensitivity slider visibly lifts/lowers the curve
  const sensVisualScale = clamp(0.24 + (Math.min(profile.gyro.sensitivity, 10) / 10) * 0.72, 0.24, 0.96);
  const liveCurveX = live ? clamp(gyroSpeedDps / fullDps, 0, 1) : 0;
  const liveCurveNormY = sampleMonotoneBezier(gyroCurve.ioBezier, liveCurveX);
  const liveCurveY = liveCurveNormY * sensVisualScale;
  const inDeadzone = !live || gyroSpeedDps <= Math.max(0.4, cutoffDps);
  const effectiveMultiplier =
    live && !inDeadzone && liveCurveX > 0.01
      ? profile.gyro.sensitivity * (liveCurveNormY / liveCurveX)
      : profile.gyro.sensitivity;

  const boundControlSet = useMemo(() => new Set(counts.keys()), [counts]);
  const handle3DUnavailable = useCallback((reason: ControllerPreviewFailure) => {
    setPreviewFailure(reason);
  }, []);

  const pose3D = useMemo(() => {
    const orientation = device?.gyro ? controllerOrientation(live) : null;
    if (!orientation) {
      poseOrigin.current = undefined;
      return new Quaternion();
    }
    const key = `${device?.path ?? ''}:${live?.reconnects ?? 0}:${orbitResetToken}`;
    if (poseOrigin.current?.key !== key) {
      poseOrigin.current = {key, rotation: orientation.clone()};
    }
    return controllerViewPose(orientation, poseOrigin.current.rotation);
  }, [live, device?.gyro, device?.path, orbitResetToken]);

  const use3DStage = !prefer2D && !previewFailure;
  const reset3DView = () => {
    poseOrigin.current = undefined;
    setOrbitRotated(false);
    setOrbitResetToken(n => n + 1);
  };

  function isStickInputLive(input: string): boolean {
    if (!status) return false;
    if (input.endsWith('_click')) return !!status.buttons[(buttonNames as readonly string[]).indexOf(input)];
    const isLeft = input.startsWith('left_stick');
    const x = status.axes[isLeft ? 0 : 2] ?? 0;
    const y = status.axes[isLeft ? 1 : 3] ?? 0;
    if (input.includes('_inner') || input.includes('_outer')) {
      const zone = zoneReadings?.[isLeft ? 0 : 1];
      return !!zone && (zone.sector === input || input.endsWith('_' + zone.region));
    }
    if (input.endsWith('_up')) return y < -0.35;
    if (input.endsWith('_down')) return y > 0.35;
    if (input.endsWith('_left')) return x < -0.35;
    if (input.endsWith('_right')) return x > 0.35;
    return false;
  }

  function stickButton(input: string, label: string, area?: string) {
    const outputs = (subInputMap.get(input) ?? []).map(entry => entrySummary(entry).output);
    const name = controlName(input);
    const description = name + ' · ' + (outputs.join(' / ') || t('未绑定'));
    const liveActive = isStickInputLive(input);
    return (
      <button
        key={input}
        type="button"
        className={styles.stickButton}
        style={area ? {gridArea: area} : undefined}
        data-direction={!!area && area !== 'click'}
        data-active={liveActive || undefined}
        aria-label={description}
        title={description}
        aria-pressed={input === selected}
        disabled={locked}
        onClick={() => (activeAssigning ? handleSelectControl(input) : setSelected(input))}
      >
        <strong>{label}</strong>
        <span className={styles.stickOutput} data-bound={!!outputs.length}>
          <span>{outputs[0] || t('未绑定')}</span>
          {outputs.length > 1 && <b>+{outputs.length - 1}</b>}
        </span>
      </button>
    );
  }

  const hoverReadout = hovered ? controlHints.get(hovered) ?? controlName(hovered) : null;
  const gyroActivationText = useMemo(() => {
    if (!profile.gyro.enabled) return t('体感已关闭');
    if (!profile.gyro.activation || profile.gyro.activation === 'always') return t('始终开启');
    const parts = gyroInputs(profile.gyro.activation)
      .filter(p => !p.startsWith('action:'))
      .map(p => shortBadgeLabel(physicalControl(p)))
      .join(' / ');
    if (!parts) return t('动作触发');
    return (profile.gyro.activation_mode === 'toggle' ? t('切换 {0} 触发') : t('按住 {0} 触发')).replace('{0}', parts);
  }, [profile.gyro.enabled, profile.gyro.activation, profile.gyro.activation_mode, layout, activeModel]);

  return (
    <div className={styles.spatialCanvas} data-pad-zone="mapping-simple">
      {activeAssigning && (
        <div className={styles.assignBanner} role="status">
          <span>
            {t('正在分配「{0}」— 点一下下方手柄按键即可绑定').replace(
              '{0}',
              `${activeAssigning.action.name} (${actionOutputLabel(activeAssigning.action.output, profile.virtual_gamepad, profile.layers, activeAssigning.action.cycle)})`,
            )}
          </span>
          <button type="button" className="ghost-btn" onClick={() => setAssigningIndex(null)}>
            取消
          </button>
        </div>
      )}

      {/* Balanced Three-Wing Spatial Studio: Left Motion Lens · Center Hero 3D Stage · Right Bindings & Editor */}
      <div className={styles.threeWingGrid} data-assigning={!!activeAssigning || undefined}>
        {/* LEFT WING: Live Motion Micro-Lens + Live Filter Telemetry */}
        <aside className={styles.leftWing} aria-label="体感微镜">
          <section className={styles.wingCard}>
            <div className={styles.wingCardHead}>
              <div className={styles.wingTitle}>
                <strong>体感微镜</strong>
                <span className={styles.gyroTriggerTag}>{gyroActivationText}</span>
              </div>
              <button
                type="button"
                className={styles.gyroEnablePill}
                aria-pressed={profile.gyro.enabled}
                disabled={locked}
                onClick={() =>
                  onUpdate(draft => {
                    draft.gyro.enabled = !draft.gyro.enabled;
                  })
                }
              >
                {profile.gyro.enabled ? '已启用' : '开启体感'}
              </button>
            </div>

            <div className={styles.gyroCurveBox}>
              <div className={styles.gyroCurveMeta}>
                <span className={styles.gyroLiveReadout} data-active={!inDeadzone || undefined} translate="no">
                  {live ? `${Math.round(gyroSpeedDps)}°/s` : '0°/s'} · {effectiveMultiplier.toFixed(1)}x
                </span>
                {cutoffDps > 0 && (
                  <span className={styles.gyroDeadzoneTag} translate="no">
                    {t('死区')} {cutoffDps.toFixed(1)}°/s
                  </span>
                )}
              </div>
              <svg viewBox="0 0 100 58" className={styles.gyroCurveSvg} aria-hidden="true">
                <path
                  d="M0 14.5 H100 M0 29 H100 M0 43.5 H100 M25 0 V58 M50 0 V58 M75 0 V58"
                  className={styles.gyroGridLine}
                />
                {deadzoneWidth > 0 && (
                  <>
                    <rect x="0" y="0" width={deadzoneWidth} height="58" className={styles.gyroDeadzoneBand} />
                    <line x1={deadzoneWidth} y1="0" x2={deadzoneWidth} y2="58" className={styles.gyroDeadzoneLine} />
                  </>
                )}
                <line x1="0" y1="58" x2="100" y2={58 * (1 - sensVisualScale)} className={styles.gyroRefLine} />
                <g transform={`translate(0, ${(1 - sensVisualScale) * 58}) scale(1, ${0.58 * sensVisualScale})`}>
                  <path d={curveSvgPath} className={styles.gyroCurvePath} />
                </g>
                <circle
                  cx={liveCurveX * 100}
                  cy={(1 - liveCurveY) * 58}
                  r="6"
                  className={styles.gyroLiveHalo}
                  data-idle={inDeadzone || undefined}
                />
                <circle
                  cx={liveCurveX * 100}
                  cy={(1 - liveCurveY) * 58}
                  r="3.2"
                  className={styles.gyroLiveDot}
                  data-idle={inDeadzone || undefined}
                />
              </svg>
            </div>

            <div className={styles.gyroSliders}>
              <label className={styles.gyroSliderRow}>
                <span className={styles.gyroSliderHead}>
                  <span>灵敏度</span>
                  <strong translate="no">{profile.gyro.sensitivity.toFixed(1)}x</strong>
                </span>
                <input
                  type="range"
                  min={0.2}
                  max={12}
                  step={0.1}
                  disabled={locked}
                  value={profile.gyro.sensitivity}
                  onChange={e => {
                    const val = Number(e.currentTarget.value);
                    onUpdate(draft => {
                      draft.gyro.enabled = true;
                      draft.gyro.sensitivity = val;
                    });
                  }}
                />
              </label>
              <label className={styles.gyroSliderRow}>
                <span className={styles.gyroSliderHead}>
                  <span>平滑</span>
                  <strong translate="no">{Math.round(profile.gyro.smoothing_ms)}ms</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={1}
                  disabled={locked}
                  value={profile.gyro.smoothing_ms}
                  onChange={e => {
                    const val = Number(e.currentTarget.value);
                    onUpdate(draft => {
                      draft.gyro.smoothing_ms = val;
                    });
                  }}
                />
              </label>
            </div>

            <div className={styles.gyroMicroFoot}>
              <span className={styles.gyroStatMini} translate="no">
                {profile.gyro.motion.cutoff_dps > 0
                  ? `${profile.gyro.motion.cutoff_dps.toFixed(1)}°/s`
                  : `${Math.round(live?.stats?.gyro_hz || 1000)}Hz`}
              </span>
              {onOverviewSetting && (
                <button
                  type="button"
                  className={styles.gyroAdvancedLink}
                  disabled={locked}
                  onClick={() => onOverviewSetting('motion')}
                >
                  <span>展开高级</span>
                  <span aria-hidden="true">↗</span>
                </button>
              )}
            </div>
          </section>

          <section className={styles.filterWidget} data-collapsed={widgetCollapsed || undefined} aria-label="滤波 · 实时降噪">
            <div className={styles.filterWidgetHead}>
              <button
                type="button"
                className={styles.filterWidgetTitle}
                disabled={locked || !onOverviewSetting}
                onClick={() => onOverviewSetting?.('motion')}
              >
                <span className={styles.filterDot} data-live={!!live && profile.gyro.enabled} aria-hidden="true" />
                <span>{activeCustomFilters.length > 0 ? activeCustomFilters[0].name : t('滤波 · 实时降噪')}</span>
              </button>
              <button
                type="button"
                className={styles.widgetCollapseBtn}
                aria-label={widgetCollapsed ? '展开' : '收起'}
                onClick={() => setWidgetCollapsed(v => !v)}
              >
                {widgetCollapsed ? '+' : '−'}
              </button>
            </div>
            {!widgetCollapsed && (
              <div className={styles.filterWaveRow}>
                <svg className={styles.filterWaveSvg} viewBox="0 0 156 36" aria-hidden="true">
                  <line x1="0" y1="18" x2="156" y2="18" className={styles.waveZero} />
                  <path d={rawWavePath} className={styles.waveRaw} />
                  <path d={smoothWavePath} className={styles.waveSmooth} />
                </svg>
                <span className={styles.filterMetric} translate="no">
                  {widgetMetric}
                </span>
              </div>
            )}
          </section>
        </aside>

        {/* CENTER HERO STAGE: Massive Interactive 3D Controller + Architectural Compass Backdrop + Horizon Ring */}
        <div className={styles.centerColumn}>
          <div className={styles.stageTools}>
            <ControllerLayoutPicker device={device} />
            {layerName && (
              <span className={styles.layerBadge}>
                <strong translate="no">{layerName}</strong>
              </span>
            )}
            {!previewFailure && (
              <button
                type="button"
                className={styles.posePill}
                aria-pressed={!prefer2D}
                onClick={() => setPrefer2D(v => !v)}
              >
                {prefer2D ? '切换 3D 模型' : '2D 平面图'}
              </button>
            )}
            {use3DStage && (
              <button
                type="button"
                className={styles.posePill}
                aria-pressed={showCallouts}
                onClick={() => setShowCallouts(v => !v)}
              >
                键位标注
              </button>
            )}
            {use3DStage && (orbitRotated || (!!live && !!device?.gyro)) && (
              <button type="button" className={styles.posePill} onClick={reset3DView}>
                视角归零
              </button>
            )}
            {hoverReadout && pressed.length === 0 && (
              <span className={styles.hoverReadout} translate="no">
                {hoverReadout}
              </span>
            )}
            {pressed.length > 0 && (
              <div className={styles.pressed}>
                {pressed.map(key => (
                  <kbd key={key}>{modelControlLabel(key, activeModel, split, modelDevice)}</kbd>
                ))}
              </div>
            )}
          </div>

          <div className={styles.controllerArena}>
            {/* Architectural radial studio spotlight + compass rings + editorial model watermark */}
            <div className={styles.stageBackdrop} aria-hidden="true">
              <span className={styles.modelWatermark} translate="no">
                {layerName || MODEL_WATERMARKS[activeModel]}
              </span>
              <svg className={styles.compassBackdrop} viewBox="0 0 600 420">
                <circle cx="300" cy="205" r="186" className={styles.compassRingOuter} />
                <circle cx="300" cy="205" r="138" className={styles.compassRingInner} />
                <line x1="88" y1="205" x2="114" y2="205" className={styles.compassTick} />
                <line x1="486" y1="205" x2="512" y2="205" className={styles.compassTick} />
                <line x1="300" y1="14" x2="300" y2="30" className={styles.compassTick} />
              </svg>
            </div>

            {use3DStage ? (
              <div className={styles.poseStage3D}>
                <Suspense fallback={<div className={styles.poseLoading}>正在载入三维手柄…</div>}>
                  <Controller3D
                    device={device}
                    modelId={activeModel}
                    status={live ?? status}
                    pose={pose3D}
                    selectedControl={
                      steam && selected && (selected.startsWith('touch2') || selected === 'misc2')
                        ? 'misc2'
                        : physical ?? selected
                    }
                    hoveredControl={hovered}
                    motionControls={motionControls}
                    boundControls={boundControlSet}
                    controlKinds={controlKinds}
                    callouts={callouts3D}
                    showCallouts={showCallouts}
                    hoverTooltip={hoverTooltip3D}
                    interactiveOrbit
                    orbitResetToken={orbitResetToken}
                    onOrbitChange={setOrbitRotated}
                    onSelectControl={locked ? undefined : handleSelectControl}
                    onHoverControl={setHovered}
                    onUnavailable={handle3DUnavailable}
                  />
                </Suspense>
              </div>
            ) : (
              <div className={styles.controllerWrap}>
                <Controller
                  device={modelDevice}
                  status={status}
                  layout={layout}
                  bindingCounts={counts}
                  controlHints={controlHints}
                  motionControls={motionControls}
                  showAllControls
                  showBindingCounts={false}
                  selectedPad={
                    selectedTouchpad && selected
                      ? selected.startsWith('touch2') || selected === 'misc2'
                        ? 1
                        : 0
                      : undefined
                  }
                  onSelectPad={
                    locked || !steam
                      ? undefined
                      : side => {
                          const first = availableTouch.find(
                            key => key.startsWith(side ? 'touch2' : 'touch1') || key === (side ? 'misc2' : 'touchpad'),
                          );
                          setSelected(first ?? 'touchpad');
                        }
                  }
                  selectedControl={physical ?? selected}
                  onSelectControl={locked ? undefined : handleSelectControl}
                  onHoverControl={setHovered}
                />
              </div>
            )}

            {/* Clean soft studio floor shadow */}
            <div className={styles.stagePedestal} aria-hidden="true" />
          </div>

          <div className={styles.stageFoot}>
            <div className={styles.extensionBar} role="group" aria-label="背键与扩展键">
              {visibleExtensionList.map(control => {
                const count = counts.get(control) ?? 0;
                const mapped = customByControl.get(control);
                const kind = mapped?.kind ?? controlKinds.get(control);
                const active = !!status?.buttons[buttonNames.indexOf(control)];
                const isHovered = hovered === control;
                const name = controlHints.get(control) ?? modelControlLabel(control, activeModel, split, modelDevice);
                const summary = mapped ? (mapped.name ? `${mapped.name} · ${mapped.output}` : mapped.output) : null;
                return (
                  <button
                    key={control}
                    type="button"
                    className={styles.extensionPill}
                    data-active={active || undefined}
                    data-bound={count > 0 || undefined}
                    data-hovered={isHovered || undefined}
                    data-kind={kind}
                    aria-pressed={selected === control}
                    aria-label={name}
                    title={extensionInfo(control, modelDevice)}
                    disabled={locked}
                    onMouseEnter={() => setHovered(control)}
                    onMouseLeave={() => setHovered(current => (current === control ? null : current))}
                    onClick={() => handleSelectControl(control)}
                  >
                    <span className={styles.extLegend} translate="no">
                      {extensionLegend(control, modelDevice)}
                    </span>
                    {summary && (
                      <span className={styles.extMapping} translate="no">
                        {summary}
                      </span>
                    )}
                    {!summary && count > 0 && <span className={styles.pillDot} data-kind={kind} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            {virtual && canFillGamepad && customControls.length === 0 && (
              <button type="button" className={styles.subtleStageBtn} disabled={locked} onClick={onFillGamepad}>
                填入标准布局
              </button>
            )}
            {onOpenGameActions && (
              <button type="button" className={styles.subtleStageBtn} disabled={locked} onClick={onOpenGameActions}>
                管理动作
              </button>
            )}
          </div>
        </div>

        {/* RIGHT WING: Scannable 2-Column Key/Action Grid (Overview) -> Seamless Control Editor (Focused) */}
        <aside className={styles.rightWing} aria-label="单键映射设置">
          {!selected ? (
            <div className={styles.wingCard}>
              <div className={styles.wingCardHead}>
                <div className={styles.wingTitle}>
                  <strong>{virtual ? '按键与直通总览' : '按键映射总览'}</strong>
                  <span className={styles.countBadge}>
                    {customControls.length > 0
                      ? `${customControls.length}`
                      : virtual
                        ? t('直通')
                        : '0'}
                  </span>
                </div>
                {onOpenGameActions && (
                  <button type="button" className={styles.gyroAdvancedLink} disabled={locked} onClick={onOpenGameActions}>
                    管理动作
                  </button>
                )}
              </div>

              {unassignedActions.length > 0 && (
                <div className={styles.pendingBox}>
                  <div className={styles.pendingBoxHead}>
                    <strong>待分配的游戏动作</strong>
                    <span className={styles.pendingCountBadge}>{unassignedActions.length}</span>
                  </div>
                  <div className={styles.pendingChips}>
                    {unassignedActions.map(({action, index}) => (
                      <button
                        key={index}
                        type="button"
                        className={styles.pendingChip}
                        aria-pressed={activeAssigning?.index === index}
                        disabled={locked}
                        onClick={() => setAssigningIndex(current => (current === index ? null : index))}
                      >
                        <span translate="no">{action.name}</span>
                        <kbd>{actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle)}</kbd>
                      </button>
                    ))}
                  </div>
                  {onBatch && (
                    <button type="button" className="primary-btn" disabled={locked} onClick={() => onBatch()}>
                      拿起手柄连续绑定
                    </button>
                  )}
                </div>
              )}

              {!virtual && customControls.length === 0 && unassignedActions.length === 0 && (
                <div className={styles.starterMini}>
                  <span className={styles.starterLabel}>快速开始配置键位：</span>
                  <div className={styles.starterChips}>
                    {onApplyTemplate &&
                      actionTemplates.map(group => (
                        <button
                          key={group.id}
                          type="button"
                          className="secondary-btn"
                          disabled={locked || !canAdd}
                          onClick={() => {
                            const startAt = profile.actions.length;
                            onApplyTemplate(group.id);
                            setAssigningIndex(startAt);
                          }}
                        >
                          {t(group.label)}
                        </button>
                      ))}
                    {onBatch && (
                      <button type="button" className="secondary-btn" disabled={locked} onClick={() => onBatch(true)}>
                        悬浮窗对照游戏录入
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className={styles.semanticLegend} aria-hidden="true">
                <span><i data-kind="motion" />{t('体感')}</span>
                <span><i data-kind="custom" />{t('动作 / 键鼠')}</span>
                <span><i data-kind="layer" />{t('层 / 组合')}</span>
              </div>

              {customControls.length > 0 ? (
                <div className={styles.customList}>
                  {customControls.map(item => {
                    const isPressed = pressedSet.has(item.control);
                    return (
                      <button
                        key={item.control}
                        type="button"
                        className={styles.customRow}
                        data-kind={item.kind}
                        data-pressed={isPressed || undefined}
                        disabled={locked}
                        onMouseEnter={() => setHovered(item.control)}
                        onMouseLeave={() => setHovered(curr => (curr === item.control ? null : curr))}
                        onClick={() => handleSelectControl(item.control)}
                      >
                        <span className={styles.customBadge} translate="no">
                          {shortBadgeLabel(item.control)}
                        </span>
                        <span className={styles.customMeta}>
                          <strong translate="no">{item.name || controlName(item.control)}</strong>
                          {item.badge && <small>{item.badge}</small>}
                        </span>
                        <kbd className={styles.customOutput} translate="no">
                          {item.output}
                        </kbd>
                      </button>
                    );
                  })}
                </div>
              ) : (
                virtual && (
                  <p className={styles.passthroughNotice}>
                    当前均为默认直通，点任意 3D 按键或下方键帽即可改键。
                  </p>
                )
              )}

              <div className={styles.keycapSection}>
                <span className={styles.keycapHeading}>{virtual ? t('全部按键（默认直通）') : t('全部按键')}</span>
                <div className={styles.keycapGrid}>
                  {gridTiles.map(tile => {
                    const isPressed = pressedSet.has(tile.control);
                    return (
                      <button
                        key={tile.control}
                        type="button"
                        className={styles.keycapPill}
                        data-bound={tile.bound || undefined}
                        data-kind={tile.kind}
                        data-pressed={isPressed || undefined}
                        title={controlHints.get(tile.control) ?? controlName(tile.control)}
                        disabled={locked}
                        onMouseEnter={() => setHovered(tile.control)}
                        onMouseLeave={() => setHovered(curr => (curr === tile.control ? null : curr))}
                        onClick={() => handleSelectControl(tile.control)}
                      >
                        <span translate="no">{tile.badge}</span>
                        {tile.bound && <i className={styles.keycapDot} data-kind={tile.kind} aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {visibleExtensionList.length > 0 && (
                <div className={styles.keycapSection}>
                  <span className={styles.keycapHeading}>背键与扩展键</span>
                  <div className={styles.extKeycapGrid}>
                    {visibleExtensionList.map(control => {
                      const mapped = customByControl.get(control);
                      const bound = !!mapped || (counts.get(control) ?? 0) > 0;
                      const kind = mapped?.kind ?? controlKinds.get(control);
                      const isPressed = !!status?.buttons[buttonNames.indexOf(control)];
                      const isHovered = hovered === control;
                      return (
                        <button
                          key={control}
                          type="button"
                          className={styles.extKeycapPill}
                          data-bound={bound || undefined}
                          data-kind={kind}
                          data-hovered={isHovered || undefined}
                          data-pressed={isPressed || undefined}
                          title={controlHints.get(control) ?? extensionInfo(control, modelDevice)}
                          disabled={locked}
                          onMouseEnter={() => setHovered(control)}
                          onMouseLeave={() => setHovered(curr => (curr === control ? null : curr))}
                          onClick={() => handleSelectControl(control)}
                        >
                          <span className={styles.extKeycapName} translate="no">
                            {extensionLegend(control, modelDevice)}
                          </span>
                          {mapped ? (
                            <small className={styles.extKeycapOut} translate="no">
                              {mapped.name || mapped.output}
                            </small>
                          ) : (
                            <small className={styles.extKeycapEmpty}>{t('未绑定')}</small>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className={styles.wingCard}>
              <div className={styles.inspectorHead}>
                <div className={styles.lensTitleWrap}>
                  <h3>{controlName(selectedStick ?? selectedTrigger ?? (selectedTouchpad ? 'touchpad' : selected))}</h3>
                  {(selectedStick || selectedTrigger || selectedTouchpad) && (
                    <small className={styles.subLabel}>
                      {selectedTouchpad && !availableTouch.length
                        ? t('当前分区没有可绑定的输入。')
                        : activeAssigning
                          ? t('选择位置以绑定「{0}」').replace('{0}', activeAssigning.action.name)
                          : wholeStick
                            ? t('选择方向或摇杆按下进行映射')
                            : t('当前编辑：{0}').replace('{0}', controlName(selected))}
                    </small>
                  )}
                </div>
                <div className={styles.lensHeadActions}>
                  {onResetInput && !activeAssigning && (!selectedTouchpad || availableTouch.length > 0) && (
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={locked}
                      onClick={() => onResetInput(selected)}
                    >
                      重置此键
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.lensCloseBtn}
                    aria-label="收起微镜"
                    disabled={locked}
                    onClick={() => setSelected(null)}
                  >
                    ×
                  </button>
                </div>
              </div>

              <div className={styles.detail}>
                {selectedTrigger && (
                  <div className={cmdStyles.subTabs} role="group" aria-label="扳机分段">
                    {(
                      [
                        [selectedTrigger, '整段扳机'],
                        [`${selectedTrigger}_soft`, '轻拉'],
                        [`${selectedTrigger}_full`, '全拉'],
                      ] as const
                    ).map(([input, label]) => {
                      const hasCustom = (subInputMap.get(input) ?? []).some(
                        e => !(virtual && isPassthroughEntry(e)),
                      );
                      return (
                        <button
                          key={input}
                          type="button"
                          className={cmdStyles.subTab}
                          aria-pressed={selected === input}
                          disabled={locked}
                          onClick={() => setSelected(input)}
                        >
                          <span>{t(label)}</span>
                          {hasCustom && <span className={cmdStyles.dot} aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {selectedTouchpad && (
                  <div className={styles.touchGroups} role="group" aria-label="触摸板输入">
                    {touchGroups.map(group => (
                      <div
                        key={group.name}
                        className={styles.touchRow}
                        role="group"
                        aria-label={group.name || t('触摸板输入')}
                      >
                        {group.name && <strong>{group.name}</strong>}
                        {group.status && <span>{group.status}</span>}
                        {!!group.options.length && (
                          <div className={cmdStyles.subTabs}>
                            {group.options.map(([input, label]) => {
                              const hasCustom = (subInputMap.get(input) ?? []).some(
                                e => !(virtual && isPassthroughEntry(e)),
                              );
                              return (
                                <button
                                  key={input}
                                  type="button"
                                  className={cmdStyles.subTab}
                                  aria-pressed={selected === input}
                                  disabled={locked}
                                  onClick={() =>
                                    activeAssigning ? handleSelectControl(input, true) : setSelected(input)
                                  }
                                >
                                  <span>{t(label)}</span>
                                  {hasCustom && <span className={cmdStyles.dot} aria-hidden="true" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {selectedStick &&
                  (() => {
                    const hasRingMappings = [...subInputMap.keys()].some(
                      key => key.includes('_outer') || key.includes('_inner'),
                    );
                    const showWholeBtn = !activeAssigning && (virtual || subInputMap.has(selectedStick));
                    const hasDirectionMappings = ['up', 'down', 'left', 'right'].some(dir =>
                      subInputMap.has(`${selectedStick}_${dir}`),
                    );
                    const clickShort =
                      layout === 'ps'
                        ? selectedStick === 'left_stick'
                          ? 'L3'
                          : 'R3'
                        : selectedStick === 'left_stick'
                          ? 'LS'
                          : 'RS';
                    return (
                      <div className={styles.stickPicker} role="group" aria-label={controlName(selectedStick)}>
                        <div className={styles.stickCross}>
                          {stickButtons.map(([part, arrow]) => {
                            const input = selectedStick + '_' + part;
                            if (part !== 'click') return stickButton(input, arrow, part);
                            return stickButton(input, `${clickShort} ${t('按下')}`, part);
                          })}
                        </div>
                        {!activeAssigning && !virtual && !hasDirectionMappings && onApplyStickPreset && (
                          <div className={styles.stickPresets}>
                            <button
                              type="button"
                              className="secondary-btn"
                              disabled={locked || !canAdd}
                              onClick={() =>
                                onApplyStickPreset(selectedStick as 'left_stick' | 'right_stick', 'wasd')
                              }
                            >
                              设为 WASD 走位
                            </button>
                            <button
                              type="button"
                              className="secondary-btn"
                              disabled={locked || !canAdd}
                              onClick={() =>
                                onApplyStickPreset(selectedStick as 'left_stick' | 'right_stick', 'arrows')
                              }
                            >
                              设为方向键
                            </button>
                          </div>
                        )}
                        <div className={styles.stickOptions}>
                          {showWholeBtn && (
                            <button
                              type="button"
                              className={styles.extensionPill}
                              aria-pressed={wholeStick}
                              disabled={locked}
                              onClick={() => setSelected(selectedStick)}
                            >
                              {t('整杆映射')}
                            </button>
                          )}

                          <details
                            className={styles.stickRings}
                            key={selectedStick}
                            open={
                              selected?.includes('_inner') ||
                              selected?.includes('_outer') ||
                              hasRingMappings ||
                              uiMode === 'pro'
                            }
                          >
                            <summary>
                              {t('内圈与外圈')}
                              {hasRingMappings && <span className={styles.pillDot} aria-label={t('已映射')} />}
                            </summary>
                            {(['inner', 'outer'] as const).map(ring => (
                              <div className={styles.ringButtons} key={ring}>
                                {stickButton(selectedStick + '_' + ring, t(ring === 'inner' ? '内圈' : '外圈'))}
                                {stickButtons.map(
                                  ([part, arrow]) =>
                                    part !== 'click' && stickButton(selectedStick + '_' + ring + '_' + part, arrow),
                                )}
                              </div>
                            ))}
                            {onOverviewSetting && (
                              <button
                                type="button"
                                className="ghost-btn"
                                disabled={locked}
                                onClick={() => onOverviewSetting('sticks')}
                              >
                                调整内外圈范围
                              </button>
                            )}
                          </details>
                        </div>
                      </div>
                    );
                  })()}

                {!(selectedStick && activeAssigning) &&
                  !(selectedTouchpad && (!availableTouch.length || activeAssigning)) && (
                    <>
                      <ControlCommandList
                        key={selected}
                        activeInput={selected}
                        entries={selectedEntries}
                        profile={profile}
                        baseProfile={baseProfile}
                        layerId={layerId}
                        device={modelDevice}
                        layout={layout}
                        split={split}
                        blocked={blocked}
                        canAdd={canAdd}
                        capture={capture}
                        onUpdate={onUpdate}
                        onEditBase={onEditBase}
                        onOpenLegacyEntry={onOpen}
                        onRemoveAction={onRemoveAction}
                        onRemoveGamepad={onRemoveGamepad}
                        onRemoveMotion={onRemoveMotion}
                        onQuickGamepadBind={onQuickGamepadBind}
                        onCaptureOutput={onCaptureOutput}
                        onCancelCapture={onCancelCapture}
                        onAssignEscape={onAssignEscape}
                        onOverviewSetting={onOverviewSetting}
                      />

                      {!wholeStick && onAssignPending && unassignedActions.length > 0 && (
                        <div className={styles.pendingAssign}>
                          <span>分配待绑定游戏动作</span>
                          <div className={styles.pendingChips}>
                            {unassignedActions.map(({action, index}) => (
                              <button
                                key={index}
                                type="button"
                                className={styles.pendingChip}
                                disabled={locked}
                                onClick={() => onAssignPending(index, selected)}
                              >
                                <span translate="no">{action.name}</span>
                                <kbd>
                                  {actionOutputLabel(
                                    action.output,
                                    profile.virtual_gamepad,
                                    profile.layers,
                                    action.cycle,
                                  )}
                                </kbd>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
