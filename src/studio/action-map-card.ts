import studioTokens from '../styles/tokens.css?raw';
import {controllerShell,GENERIC_PATHS} from './controller-artwork';
import {t} from '../i18n';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {isSensorOutput, sensorOutputLabel} from '../sensor-passthrough';
import {chordParts, gyroInputLabel, type GamepadTarget, type Profile, type TriggerSettings} from '../types';
import {controllerInputLabel, dualShockLabels, extensionControls, type ControllerLayout} from './controller-layout';
import {physicalControl} from './controller-mapping-overview';
import {actionOutputLabel, gamepadControlLabel} from './GamepadBindingEditor';
import {cameraControlEntries} from './mapping-commands';

export type ActionMapCardTheme = 'dark' | 'light';
export type ActionMapCardLayout = ControllerLayout;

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
  layerName?: string;
  split?: boolean;
};

export type ActionMapRow = {
  badge: string;
  action: string;
  triggerTag?: string;
  output?: string;
};

export type ActionMapGroup = {
  id: string;
  title: string;
  side: 'left' | 'right' | 'bottom';
  anchor?: [number, number];
  rows: ActionMapRow[];
};

export type ActionMapData = {
  title: string;
  subtitle: string;
  gyroSummary: string;
  boundControls: Set<string>;
  groups: ActionMapGroup[];
  totalCount: number;
};

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(text: string, maxUnits: number): string {
  let units = 0;
  let out = '';
  for (const ch of text) {
    const w = /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1.85 : 1;
    if (units + w > maxUnits) return out.trimEnd() + '…';
    units += w;
    out += ch;
  }
  return out;
}

function shortInputBadge(input: string, layout: ActionMapCardLayout, split: boolean): string {
  const ps = layout === 'ps';
  const map: Record<string, string> = {
    south: ps ? dualShockLabels.south : 'A',
    east: ps ? dualShockLabels.east : 'B',
    west: ps ? dualShockLabels.west : 'X',
    north: ps ? dualShockLabels.north : 'Y',
    left_trigger: ps ? 'L2' : 'LT',
    right_trigger: ps ? 'R2' : 'RT',
    left_trigger_soft: (ps ? 'L2' : 'LT') + ' ' + t('轻拉'),
    left_trigger_full: (ps ? 'L2' : 'LT') + ' ' + t('全拉'),
    right_trigger_soft: (ps ? 'R2' : 'RT') + ' ' + t('轻拉'),
    right_trigger_full: (ps ? 'R2' : 'RT') + ' ' + t('全拉'),
    left_shoulder: ps ? 'L1' : 'LB',
    right_shoulder: ps ? 'R1' : 'RB',
    dpad_up: '↑',
    dpad_down: '↓',
    dpad_left: '←',
    dpad_right: '→',
    left_stick: ps ? 'L' : 'LS',
    right_stick: ps ? 'R' : 'RS',
    left_stick_click: ps ? 'L3' : 'LS↓',
    right_stick_click: ps ? 'R3' : 'RS↓',
    left_stick_up: 'LS ↑',
    left_stick_down: 'LS ↓',
    left_stick_left: 'LS ←',
    left_stick_right: 'LS →',
    right_stick_up: 'RS ↑',
    right_stick_down: 'RS ↓',
    right_stick_left: 'RS ←',
    right_stick_right: 'RS →',
    left_stick_inner: 'LS ' + t('内圈'),
    left_stick_outer: 'LS ' + t('外圈'),
    right_stick_inner: 'RS ' + t('内圈'),
    right_stick_outer: 'RS ' + t('外圈'),
    back: ps ? controllerInputLabel('back', layout) : 'View',
    start: ps ? 'Options' : 'Menu',
    guide: ps ? dualShockLabels.guide : 'Home',
    touchpad: t('触摸板'),
    touch1: t('接触 1'),
    touch2: t('接触 2'),
    touch_swipe_up: t('上滑'),
    touch_swipe_down: t('下滑'),
    touch_swipe_left: t('左滑'),
    touch_swipe_right: t('右滑'),
    left_paddle1: 'L4',
    right_paddle1: 'R4',
    left_paddle2: 'L5',
    right_paddle2: 'R5',
    misc1: 'M1',
    misc2: 'M2',
    misc3: 'M3',
    misc4: 'M4',
    misc5: 'M5',
    misc6: 'M6',
  };
  return chordParts(input)
    .map(part => map[part] ?? controllerInputLabel(part, layout, split))
    .join('+');
}

function groupIdForControl(control: string): string {
  if (control === 'left_trigger' || control === 'left_shoulder') return 'left_top';
  if (control === 'left_stick') return 'left_stick';
  if (control.startsWith('dpad_')) return 'dpad';
  if (control === 'right_trigger' || control === 'right_shoulder') return 'right_top';
  if (control === 'north' || control === 'west' || control === 'east' || control === 'south') return 'face';
  if (control === 'right_stick') return 'right_stick';
  if (control === 'back' || control === 'guide' || control === 'start' || control === 'touchpad') return 'center';
  if ((extensionControls as readonly string[]).includes(control)) return 'extra';
  return 'special';
}

export function buildActionMapData(profile: Profile, options: ActionMapCardOptions): ActionMapData {
  const {layout, showOutputs, layerName, split = false} = options;
  const ps = layout === 'ps';
  const boundControls = new Set<string>();
  const buckets = new Map<string, ActionMapRow[]>();
  const pushRow = (groupId: string, row: ActionMapRow) => {
    const list = buckets.get(groupId);
    if (list) list.push(row);
    else buckets.set(groupId, [row]);
  };

  // 1. Bound Actions
  for (const action of profile.actions) {
    const parts = chordParts(action.input);
    if (!parts.length) continue;
    for (const part of parts) boundControls.add(physicalControl(part));
    const trigger = action.trigger ?? 'down';
    const triggerTags: string[] = [];
    if (trigger !== 'down') triggerTags.push(t(cardTriggerNames[trigger]));
    if (action.toggle) triggerTags.push(t('输出保持'));
    if (action.turbo_ms != null) triggerTags.push(t('连发'));
    if (action.cycle) triggerTags.push(t('按次循环'));
    const outText = showOutputs
      ? actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle)
      : undefined;
    const targetGroup = parts.length > 1 ? 'special' : groupIdForControl(physicalControl(parts[0]));
    pushRow(targetGroup, {
      badge: shortInputBadge(action.input, layout, split),
      action: action.name.trim() || outText || t('新动作'),
      triggerTag: triggerTags.join('·') || undefined,
      output: outText,
    });
  }

  // 2. Non-passthrough custom virtual gamepad remaps
  if (profile.virtual_gamepad !== 'none' && profile.gamepad_bindings) {
    for (const binding of profile.gamepad_bindings) {
      const isDefaultPassthrough =
        binding.input === binding.output &&
        (isAnalogGamepadBinding(binding) || (binding.trigger ?? 'down') === 'down') &&
        !binding.toggle &&
        binding.turbo_ms == null &&
        !binding.allow_simultaneous;
      if (isDefaultPassthrough) continue;
      const parts = chordParts(binding.input);
      if (!parts.length) continue;
      for (const part of parts) boundControls.add(physicalControl(part));
      const trigger = binding.trigger ?? 'down';
      const tags: string[] = [];
      if (trigger !== 'down') tags.push(t(cardTriggerNames[trigger]));
      if (binding.toggle) tags.push(t('输出保持'));
      if (binding.turbo_ms != null) tags.push(t('连发'));
      const outLabel = gamepadControlLabel(binding.output, profile.virtual_gamepad);
      const targetGroup = parts.length > 1 ? 'special' : groupIdForControl(physicalControl(parts[0]));
      pushRow(targetGroup, {
        badge: shortInputBadge(binding.input, layout, split),
        action: outLabel,
        triggerTag: tags.join('·') || undefined,
        output: showOutputs ? t('虚拟手柄') : undefined,
      });
    }
  }

  // 3. Stick Mouse & Flick Stick
  if (profile.stick_mouse.enabled) {
    const stickCtrl = profile.stick_mouse.stick + '_stick';
    boundControls.add(stickCtrl);
    pushRow(stickCtrl, {
      badge: shortInputBadge(stickCtrl, layout, split),
      action: t('摇杆鼠标'),
      output: showOutputs ? t('移动鼠标') : undefined,
    });
  }
  const flick = profile.gyro.motion.flick;
  if (!isSensorOutput(profile.gyro.output) && (flick.enabled || flick.stick_aim)) {
    const stickCtrl = flick.stick + '_stick';
    boundControls.add(stickCtrl);
    pushRow(stickCtrl, {
      badge: shortInputBadge(stickCtrl, layout, split),
      action: t(flick.stick_aim ? '连续瞄准' : '快速转向'),
    });
  }

  // 4. Fixed Turns & Camera / Gyro bindings
  for (const turn of profile.gyro.motion.turns) {
    if (!turn.input) continue;
    const ctrl = physicalControl(turn.input);
    boundControls.add(ctrl);
    pushRow(groupIdForControl(ctrl), {
      badge: shortInputBadge(turn.input, layout, split),
      action: turn.name || t('定角转身'),
      triggerTag: `${turn.degrees > 0 ? '+' : ''}${turn.degrees}°`,
    });
  }
  for (const [ctrl, camList] of cameraControlEntries(profile)) {
    boundControls.add(ctrl);
    for (const cam of camList) {
      pushRow(groupIdForControl(ctrl), {
        badge: shortInputBadge(cam.input, layout, split),
        action: cam.label,
      });
    }
  }

  const leftTopAnchor: [number, number] = [270, 82];
  const leftStickAnchor: [number, number] = ps ? [424, 450] : [292, 298];
  const dpadAnchor: [number, number] = ps ? [292, 298] : [424, 456];
  const rightTopAnchor: [number, number] = [855, 82];
  const faceAnchor: [number, number] = [830, 298];
  const rightStickAnchor: [number, number] = [698, 450];

  const defs: Omit<ActionMapGroup, 'rows'>[] = [
    {id: 'left_top', title: t('左肩键与扳机'), side: 'left', anchor: leftTopAnchor},
    {id: 'left_stick', title: t('左摇杆'), side: 'left', anchor: leftStickAnchor},
    {id: 'dpad', title: t('方向键'), side: 'left', anchor: dpadAnchor},
    {id: 'right_top', title: t('右肩键与扳机'), side: 'right', anchor: rightTopAnchor},
    {id: 'face', title: t('面部按键'), side: 'right', anchor: faceAnchor},
    {id: 'right_stick', title: t('右摇杆'), side: 'right', anchor: rightStickAnchor},
    {id: 'center', title: t('中央按键与触摸板'), side: 'bottom'},
    {id: 'extra', title: t('背键与扩展键'), side: 'bottom'},
    {id: 'special', title: t('组合键与特殊动作'), side: 'bottom'},
  ];

  // For PS layout, swap vertical order of left_stick & dpad on left column so leader lines never cross!
  const orderedDefs = ps
    ? [defs[0], defs[2], defs[1], defs[3], defs[4], defs[5], defs[6], defs[7], defs[8]]
    : defs;

  const groups: ActionMapGroup[] = orderedDefs.map(def => ({
    ...def,
    rows: buckets.get(def.id) ?? [],
  }));

  const g = profile.gyro;
  const inputLabel = (v: string) => shortInputBadge(v, layout, split);
  const gyroSummary = !g.enabled
    ? t('体感已关闭')
    : isSensorOutput(g.output)
      ? sensorOutputLabel(g.output)
      : `${t('体感瞄准')} · ${
          g.activation === 'always'
            ? t('始终开启')
            : `${t(g.activation_mode === 'toggle' ? '切换' : '按住')} ${gyroInputLabel(g.activation, inputLabel)}`
        }`;

  const totalCount = groups.reduce((sum, item) => sum + item.rows.length, 0);

  return {
    title: profile.name || 'Motion Studio',
    subtitle: [layerName ? `${t('配置层')} · ${layerName}` : '', t(cardGamepadNames[profile.virtual_gamepad])]
      .filter(Boolean)
      .join(' · '),
    gyroSummary,
    boundControls,
    groups,
    totalCount,
  };
}

function controllerArtworkSvg(layout: ActionMapCardLayout, bound: Set<string>, palette: Record<string, string>): string {
  const ps = layout === 'ps';
  const face = ps ? dualShockLabels : {north:'Y',east:'B',south:'A',west:'X'};

  const fillOf = (ctrl: string) => (bound.has(ctrl) ? palette.ctrlBoundFill : palette.ctrlFill);
  const strokeOf = (ctrl: string) => (bound.has(ctrl) ? palette.leader : palette.ctrlStroke);
  const textOf = (ctrl: string) => (bound.has(ctrl) ? palette.leader : palette.ctrlLabel);
  const dpadTransform = ps ? ' transform="translate(-132 -158)"' : '';
  const lsX = ps ? 424 : 292;
  const lsY = ps ? 450 : 298;

  const shellPath = controllerShell[layout];

  const bubble = (cx: number, cy: number, r: number, ctrl: string, label: string, fs = 24) => `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${fillOf(ctrl)}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <text x="${cx}" y="${cy + fs * 0.36}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="${textOf(ctrl)}">${esc(label)}</text>
  `;

  const stick = (cx: number, cy: number, ctrl: string, label: string) => `
    <circle cx="${cx}" cy="${cy}" r="76" fill="${palette.shellInner}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <circle cx="${cx}" cy="${cy}" r="54" fill="${fillOf(ctrl)}" stroke="${strokeOf(ctrl)}" stroke-width="4" />
    <text x="${cx}" y="${cy + 9}" text-anchor="middle" font-size="24" font-weight="700" fill="${textOf(ctrl)}">${esc(label)}</text>
  `;

  const viewX = ps ? 390 : 482;
  const viewY = ps ? 203 : 300;
  const menuX = ps ? 734 : 642;
  const menuY = ps ? 203 : 300;
  const guideY = ps ? 342 : 200;

  return `
    <!-- Triggers -->
    <path d="${GENERIC_PATHS.leftTrigger}" fill="${fillOf('left_trigger')}" stroke="${strokeOf('left_trigger')}" stroke-width="4" />
    <text x="262" y="64" text-anchor="middle" font-size="22" font-weight="700" fill="${textOf('left_trigger')}">${ps ? 'L2' : 'LT'}</text>
    <path d="${GENERIC_PATHS.rightTrigger}" fill="${fillOf('right_trigger')}" stroke="${strokeOf('right_trigger')}" stroke-width="4" />
    <text x="864" y="64" text-anchor="middle" font-size="22" font-weight="700" fill="${textOf('right_trigger')}">${ps ? 'R2' : 'RT'}</text>

    <!-- Shell -->
    <path d="${shellPath}" fill="${palette.shellFill}" stroke="${palette.shellStroke}" stroke-width="5" />
    <path d="${GENERIC_PATHS.leftGrip}" fill="none" stroke="${palette.shellDetail}" stroke-width="3" />

    <!-- Bumpers -->
    <path d="${GENERIC_PATHS.leftBumper}" fill="${fillOf('left_shoulder')}" stroke="${strokeOf('left_shoulder')}" stroke-width="4" />
    <text x="304" y="96" text-anchor="middle" font-size="20" font-weight="700" fill="${textOf('left_shoulder')}">${ps ? 'L1' : 'LB'}</text>
    <path d="${GENERIC_PATHS.rightBumper}" fill="${fillOf('right_shoulder')}" stroke="${strokeOf('right_shoulder')}" stroke-width="4" />
    <text x="820" y="96" text-anchor="middle" font-size="20" font-weight="700" fill="${textOf('right_shoulder')}">${ps ? 'R1' : 'RB'}</text>

    <!-- D-Pad -->
    <g${dpadTransform}>
      <circle cx="424" cy="456" r="76" fill="${palette.shellInner}" stroke="${palette.shellDetail}" stroke-width="3" />
      <path d="${GENERIC_PATHS.dpadUp}" fill="${fillOf('dpad_up')}" stroke="${strokeOf('dpad_up')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadDown}" fill="${fillOf('dpad_down')}" stroke="${strokeOf('dpad_down')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadLeft}" fill="${fillOf('dpad_left')}" stroke="${strokeOf('dpad_left')}" stroke-width="3.5" />
      <path d="${GENERIC_PATHS.dpadRight}" fill="${fillOf('dpad_right')}" stroke="${strokeOf('dpad_right')}" stroke-width="3.5" />
    </g>

    <!-- Center buttons -->
    ${ps ? `<rect x="444" y="138" width="236" height="122" rx="18" fill="${fillOf('touchpad')}" stroke="${strokeOf('touchpad')}" stroke-width="4" />` : ''}
    ${bubble(viewX, viewY, 22, 'back', ps ? 'Sh' : 'Vw', 16)}
    ${bubble(menuX, menuY, 22, 'start', ps ? 'Op' : 'Mn', 16)}
    ${bubble(562, guideY, 28, 'guide', ps ? dualShockLabels.guide : '⌂', 22)}

    <!-- Face buttons -->
    ${bubble(830, 228, 30, 'north', face.north, 26)}
    ${bubble(900, 298, 30, 'east', face.east, 26)}
    ${bubble(830, 368, 30, 'south', face.south, 26)}
    ${bubble(760, 298, 30, 'west', face.west, 26)}

    <!-- Sticks -->
    ${stick(lsX, lsY, 'left_stick', ps ? 'L3' : 'LS')}
    ${stick(698, 450, 'right_stick', ps ? 'R3' : 'RS')}
  `;
}

export function buildActionMapSvg(profile: Profile, options: ActionMapCardOptions): string {
  const data = buildActionMapData(profile, options);
  const palette = {
    bg: 'var(--bg-0)', bgGrad: 'var(--bg-1)', cardBg: 'var(--bg-2)', cardBorder: 'var(--border-1)',
    textStrong: 'var(--text-strong)', textMid: 'var(--text-mid)', textMuted: 'var(--text-muted)',
    accent: 'var(--accent)', accentSoft: 'var(--bg-btn-primary)', accentText: 'var(--accent)',
    badgeBorder: 'var(--border-1)', outputBg: 'var(--bg-input)', shellFill: 'var(--bg-btn-hover)',
    shellInner: 'var(--bg-input)', shellStroke: 'var(--border-strong)', shellDetail: 'var(--border-1)',
    ctrlFill: 'var(--bg-btn)', ctrlStroke: 'var(--text-muted)', ctrlLabel: 'var(--text-mid)',
    ctrlBoundFill: 'color-mix(in srgb, var(--telemetry-green) 16%, var(--bg-input))', leader: 'var(--telemetry-green)',
  };

  const W = 1440;
  const PAD_X = 36;
  const HEADER_H = 98;
  const COL_W = 392;
  const ROW_H = 30;
  const CARD_HEADER_H = 34;
  const CARD_PAD_B = 12;
  const CARD_GAP = 14;

  const leftGroups = data.groups.filter(g => g.side === 'left');
  const rightGroups = data.groups.filter(g => g.side === 'right');
  const bottomGroups = data.groups.filter(g => g.side === 'bottom' && g.rows.length > 0);

  const cardHeight = (rows: ActionMapRow[]) =>
    CARD_HEADER_H + Math.max(1, rows.length) * ROW_H + CARD_PAD_B;

  const layoutColumn = (groups: ActionMapGroup[], x: number) => {
    let y = HEADER_H + 16;
    return groups.map(group => {
      const h = cardHeight(group.rows);
      const box = {group, x, y, w: COL_W, h};
      y += h + CARD_GAP;
      return box;
    });
  };

  const leftBoxes = layoutColumn(leftGroups, PAD_X);
  const rightBoxes = layoutColumn(rightGroups, W - PAD_X - COL_W);

  const leftBottom = leftBoxes.length ? leftBoxes[leftBoxes.length - 1].y + leftBoxes[leftBoxes.length - 1].h : HEADER_H + 400;
  const rightBottom = rightBoxes.length ? rightBoxes[rightBoxes.length - 1].y + rightBoxes[rightBoxes.length - 1].h : HEADER_H + 400;
  const mainBottom = Math.max(leftBottom, rightBottom, HEADER_H + 460);

  // Center controller placement
  const ctrlW = 524;
  const ctrlH = (ctrlW * 700) / 1120;
  const ctrlX = (W - ctrlW) / 2;
  const ctrlY = HEADER_H + Math.max(44, (mainBottom - HEADER_H - ctrlH) / 2);
  const ctrlScale = ctrlW / 1120;

  // Bottom strip layout
  let bottomEnd = mainBottom;
  const bottomBoxes: {group: ActionMapGroup; x: number; y: number; w: number; h: number}[] = [];
  if (bottomGroups.length) {
    const startY = mainBottom + 18;
    const totalW = W - PAD_X * 2;
    const bw = (totalW - CARD_GAP * (bottomGroups.length - 1)) / bottomGroups.length;
    const maxH = Math.max(...bottomGroups.map(g => cardHeight(g.rows)));
    bottomGroups.forEach((group, idx) => {
      bottomBoxes.push({
        group,
        x: PAD_X + idx * (bw + CARD_GAP),
        y: startY,
        w: bw,
        h: maxH,
      });
    });
    bottomEnd = startY + maxH;
  }

  const H = Math.ceil(bottomEnd + 46);
  const font = "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif";

  const renderCard = (box: {group: ActionMapGroup; x: number; y: number; w: number; h: number}) => {
    const {group, x, y, w, h} = box;
    const rowsSvg = group.rows.length
      ? group.rows
          .map((row, idx) => {
            const ry = y + CARD_HEADER_H + idx * ROW_H;
            const badgeText = truncate(row.badge, 12);
            const badgeW = Math.min(118, Math.max(46, Math.round(badgeText.length * 8.5 + 18)));
            const outText = row.output ? truncate(row.output, 14) : '';
            const outW = outText ? Math.min(114, Math.max(42, Math.round(outText.length * 8 + 16))) : 0;
            const actionMaxW = Math.max(10, Math.floor((w - 28 - badgeW - (outW ? outW + 10 : 0)) / 8.2));
            const labelText = truncate(
              row.triggerTag ? `${row.action} (${row.triggerTag})` : row.action,
              actionMaxW,
            );
            return `
              <rect x="${x + 12}" y="${ry + 3}" width="${badgeW}" height="22" rx="6" fill="${palette.accentSoft}" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="1" />
              <text x="${x + 12 + badgeW / 2}" y="${ry + 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${palette.accentText}">${esc(badgeText)}</text>
              <text x="${x + 12 + badgeW + 10}" y="${ry + 18.5}" font-size="13.5" font-weight="600" fill="${palette.textStrong}">${esc(labelText)}</text>
              ${
                outText
                  ? `<rect x="${x + w - 12 - outW}" y="${ry + 3}" width="${outW}" height="22" rx="5" fill="${palette.outputBg}" stroke="${palette.badgeBorder}" stroke-width="1" />
                     <text x="${x + w - 12 - outW / 2}" y="${ry + 17.5}" text-anchor="middle" font-size="11" font-weight="600" fill="${palette.textMid}">${esc(outText)}</text>`
                  : ''
              }
            `;
          })
          .join('')
      : `<text x="${x + 14}" y="${y + CARD_HEADER_H + 18}" font-size="12" fill="${palette.textMuted}">${esc(t('未设置映射'))}</text>`;

    return `
      <g>
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.2" />
        <text x="${x + 14}" y="${y + 22}" font-size="12" font-weight="700" fill="${palette.textMid}">${esc(group.title)}</text>
        <line x1="${x + 12}" y1="${y + 30}" x2="${x + w - 12}" y2="${y + 30}" stroke="${palette.cardBorder}" stroke-width="1" />
        ${rowsSvg}
      </g>
    `;
  };

  const renderLeader = (box: {group: ActionMapGroup; x: number; y: number; w: number; h: number}) => {
    if (!box.group.anchor || !box.group.rows.length) return '';
    const isLeft = box.group.side === 'left';
    const sx = isLeft ? box.x + box.w : box.x;
    const sy = box.y + 20;
    const ex = ctrlX + box.group.anchor[0] * ctrlScale;
    const ey = ctrlY + box.group.anchor[1] * ctrlScale;
    const mx = sx + (isLeft ? 22 : -22);
    return `
      <polyline points="${sx},${sy} ${mx},${sy} ${ex.toFixed(1)},${ey.toFixed(1)}" fill="none" stroke="${palette.leader}" stroke-width="1.6" stroke-opacity="0.65" stroke-dasharray="4 3" />
      <circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="4.5" fill="${palette.leader}" />
    `;
  };

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${font}" data-theme="${options.theme}">
  <style><![CDATA[${studioTokens}]]></style>
  <defs>
    <linearGradient id="msCardBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.bg}" />
      <stop offset="100%" stop-color="${palette.bgGrad}" />
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#msCardBg)" />

  <!-- Header -->
  <text x="${PAD_X}" y="46" font-size="28" font-weight="750" fill="${palette.textStrong}">${esc(truncate(data.title, 34))}</text>
  <text x="${PAD_X}" y="72" font-size="13.5" font-weight="500" fill="${palette.textMid}">${esc(data.subtitle)} · ${esc(data.gyroSummary)}</text>
  <rect x="${W - PAD_X - 166}" y="28" width="166" height="34" rx="17" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.2" />
  <circle cx="${W - PAD_X - 146}" cy="45" r="5" fill="${palette.accent}" />
  <text x="${W - PAD_X - 132}" y="50" font-size="13" font-weight="700" fill="${palette.textStrong}">Motion Studio</text>
  <line x1="${PAD_X}" y1="${HEADER_H - 4}" x2="${W - PAD_X}" y2="${HEADER_H - 4}" stroke="${palette.cardBorder}" stroke-width="1" />

  <!-- Leader Lines -->
  ${[...leftBoxes, ...rightBoxes].map(renderLeader).join('')}

  <!-- Center Controller Artwork -->
  <g transform="translate(${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)}) scale(${ctrlScale.toFixed(4)})">
    ${controllerArtworkSvg(options.layout, data.boundControls, palette)}
  </g>

  <!-- Callout Cards -->
  ${leftBoxes.map(renderCard).join('')}
  ${rightBoxes.map(renderCard).join('')}
  ${bottomBoxes.map(renderCard).join('')}

  <!-- Footer -->
  <text x="${PAD_X}" y="${H - 16}" font-size="11.5" fill="${palette.textMuted}">${esc(t('手柄动作分布图 · 共 {0} 项配置').replace('{0}', String(data.totalCount)))}</text>
  <text x="${W - PAD_X}" y="${H - 16}" text-anchor="end" font-size="11.5" fill="${palette.textMuted}">Motion Studio</text>
</svg>`;
}

export async function renderActionMapPng(svgMarkup: string, scale = 2): Promise<Blob> {
  const widthMatch = svgMarkup.match(/width="(\d+)"/);
  const heightMatch = svgMarkup.match(/height="(\d+)"/);
  const width = widthMatch ? Number(widthMatch[1]) : 1440;
  const height = heightMatch ? Number(heightMatch[1]) : 840;

  const svgBlob = new Blob([svgMarkup], {type: 'image/svg+xml;charset=utf-8'});
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to render share image'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Failed to encode PNG'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
