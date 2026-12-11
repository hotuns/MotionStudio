import {useMemo, useState} from 'react';
import {flickOutput} from '../motion-presets';
import {isSensorOutput, sensorOutputLabel} from '../sensor-passthrough';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {modifierOutputs} from '../keyboard';
import {t} from '../i18n';
import {
  buttonNames,
  chordParts,
  outputLabel,
  type Device,
  type Profile,
  type Status,
} from '../types';
import {actionTemplates} from './action-templates';
import {triggerNames} from './BindingFields';
import Controller, {pressedControllerButtons} from './Controller';
import {ControllerLayoutPicker, useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel, extensionControls, extensionLegends} from './controller-layout';
import {physicalControl, type OverviewEntry} from './controller-mapping-overview';
import padLayout from '../virtual-gamepad-layout.json';
import {
  actionOutputLabel,
  gamepadControlLabel,
  virtualGamepadControls,
} from './GamepadBindingEditor';
import {motionActionLabels} from './MotionActionEditor';
import type {Capture} from './ActionMappings';
import type {UiMode} from './ui-mode';
import styles from './SimpleMappingView.module.css';

type Props = {
  profile: Profile;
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
  ['up', '↑'], ['left', '←'], ['click', ''], ['right', '→'], ['down', '↓'],
] as const;

function isSimpleBinding(entry: OverviewEntry, layerId: string): entry is Extract<OverviewEntry, {kind: 'binding'}> {
  if (entry.kind !== 'binding') return false;
  if (layerId && !entry.layerId) return false;
  const v = entry.value;
  return (
    chordParts(v.input).length === 1 &&
    (v.trigger ?? 'down') === 'down' &&
    !v.cycle && !v.toggle &&
    v.turbo_ms == null &&
    !v.allow_simultaneous
  );
}

function isSimpleGamepad(entry: OverviewEntry, layerId: string): entry is Extract<OverviewEntry, {kind: 'gamepad'}> {
  if (entry.kind !== 'gamepad') return false;
  if (layerId && !entry.layerId) return false;
  const v = entry.value;
  return (
    chordParts(v.input).length === 1 &&
    (isAnalogGamepadBinding(v) || (v.trigger ?? 'down') === 'down') &&
    !v.toggle &&
    v.turbo_ms == null &&
    !v.allow_simultaneous
  );
}

function isPassthroughEntry(entry: OverviewEntry): boolean {
  return entry.kind === 'gamepad' && entry.value.input === entry.value.output && (entry.value.trigger ?? 'down') === 'down' && !entry.value.toggle && entry.value.turbo_ms == null;
}

export function SimpleMappingView({
  profile,
  layerId,
  layerName,
  entries,
  device,
  status,
  blocked,
  canAdd,
  canFillGamepad,
  capture,
  uiMode,
  onUiMode,
  onFillGamepad,
  onOpen,
  onAdd,
  onQuickBind,
  onAssignPending,
  onRenameAction,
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
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [assigningIndex, setAssigningIndex] = useState<number | null>(null);
  const [showExtensions, setShowExtensions] = useState(false);
  const split = (device?.touchpads ?? 0) >= 2;
  const virtual = profile.virtual_gamepad !== 'none';
  const padOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const locked = blocked || !!capture;

  // In virtual gamepad mode, highlight customized controls on the SVG so passthrough doesn't light up the whole pad.
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      if (virtual && isPassthroughEntry(entry)) continue;
      for (const control of entry.controls) {
        map.set(control, (map.get(control) ?? 0) + 1);
      }
    }
    return map;
  }, [entries, virtual]);

  const hasMappedExtensions = useMemo(
    () => extensionControls.some(control => (counts.get(control) ?? 0) > 0),
    [counts],
  );
  const extensionsVisible = showExtensions || hasMappedExtensions || (selected !== null && (extensionControls as readonly string[]).includes(selected));

  const pressed = [...pressedControllerButtons(status)];
  const controlName = (control: string) =>
    control === 'touchpad' ? t('触摸板') : controllerInputLabel(control, layout, split);
  const inputName = (input: string) =>
    chordParts(input).map(part => controllerInputLabel(part, layout, split)).join(' + ');

  function entrySummary(entry: OverviewEntry) {
    if (entry.kind === 'setting') {
      const output = entry.setting === 'flick' ? flickOutput(profile.gyro) : profile.gyro.output;
      const passthrough = isSensorOutput(output);
      const gyroOutput = t(passthrough ? sensorOutputLabel(output) : output === 'mouse' ? '鼠标' : '虚拟右摇杆');
      if (entry.setting === 'stick_mouse') {
        return {title: t('摇杆鼠标'), output: t('移动鼠标'), badge: t('摇杆设置')};
      }
      if (entry.setting === 'flick') {
        return {title: t(profile.gyro.motion.flick.stick_aim ? '连续瞄准' : '快速转向'), output: gyroOutput, badge: t('快速转向')};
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
        badge: !analog && trigger !== 'down' ? t(triggerNames[trigger]) : entry.value.turbo_ms != null ? t('连发') : entry.value.toggle ? t('输出保持') : undefined,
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
      output: actionOutputLabel(entry.value.output, profile.virtual_gamepad, profile.layers,entry.value.cycle) || t('未设置输出'),
      badge: badges.join(' · ') || undefined,
    };
  }

  const physical = selected ? physicalControl(selected) : null;
  const selectedStick = physical && padLayout.sticks.includes(physical) ? physical : null;
  const wholeStick = !!selectedStick && selected === selectedStick;

  // The diagram groups inputs by physical control. Editing must preserve the exact member of a chord.
  const stickEntries = useMemo(() => {
    const byInput = new Map<string, OverviewEntry[]>();
    if (!selectedStick) return byInput;
    for (const entry of entries) {
      if (!entry.controls.includes(selectedStick)) continue;
      const inputs = entry.kind === 'setting' ? [entry.input] : chordParts(entry.value.input);
      for (const input of inputs) {
        if (physicalControl(input) !== selectedStick) continue;
        const items = byInput.get(input);
        if (items) items.push(entry);
        else byInput.set(input, [entry]);
      }
    }
    return byInput;
  }, [entries, selectedStick]);
  const selectedEntries = useMemo(() => {
    if (!selected) return [];
    if (selectedStick) return stickEntries.get(selected) ?? [];
    return entries.filter(entry => entry.controls.includes(selected));
  }, [entries, selected, selectedStick, stickEntries]);

  const singleEntry = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const directBinding = singleEntry && isSimpleBinding(singleEntry, profile.layers?.find(l=>l.id===layerId)?.patch?'':layerId) ? singleEntry : null;
  const directGamepad = singleEntry && isSimpleGamepad(singleEntry, profile.layers?.find(l=>l.id===layerId)?.patch?'':layerId) ? singleEntry : null;
  const isEmpty = selected !== null && selectedEntries.length === 0;
  const isDirectMode = selected !== null && !wholeStick && (isEmpty || !!directBinding || !!directGamepad);

  const isPassthrough = !!directGamepad && isPassthroughEntry(directGamepad);
  const canRestorePassthrough = !!selected && virtual && padOutputs.includes(selected) &&
    (!wholeStick || !entries.some(entry => entry.kind === 'gamepad' &&
      (entry.value.input === selected || entry.value.output === selected)));
  const unavailableTriggers = padLayout.triggers.filter(control =>
    entries.some(entry => entry.kind === 'gamepad' && entry !== directGamepad && entry.value.output === control),
  );
  const recordingKey = capture?.kind === 'key';
  const capturePreview = recordingKey && capture.preview?.length ? outputLabel(capture.preview.join('+')) : '';

  // Only list customized mappings (in virtual gamepad mode, skip default 1:1 passthrough buttons).
  const customControls = useMemo(() => {
    const seen = new Set<string>();
    const list: {control: string; name?: string; output: string}[] = [];
    for (const entry of entries) {
      if (virtual && isPassthroughEntry(entry)) continue;
      for (const control of entry.controls) {
        if (control === 'motion' || control === 'unbound' || seen.has(control)) continue;
        seen.add(control);
        const items = entries.filter(item => item.controls.includes(control) && !(virtual && isPassthroughEntry(item)));
        if (!items.length) continue;
        const first = entrySummary(items[0]);
        const cName = controlName(control);
        const cleanName =
          first.title && first.title !== first.output && first.title !== cName ? first.title : undefined;
        list.push({
          control,
          name: cleanName,
          output: items.length > 1 ? `${first.output} (+${items.length - 1})` : first.output,
        });
      }
    }
    return list;
  }, [entries, virtual, layout, split, profile]);

  const controlHints = useMemo(() => {
    const hints = new Map<string, string>();
    for (const item of customControls) {
      const label = controlName(item.control);
      hints.set(item.control, item.name ? `${label} · ${item.name} (${item.output})` : `${label} · ${item.output}`);
    }
    return hints;
  }, [customControls, layout, split]);

  function startKeyRecord() {
    if (!selected || wholeStick || blocked) return;
    if (recordingKey) {
      onCancelCapture();
      return;
    }
    const existingIndex = directBinding ? directBinding.index : null;
    onCaptureOutput(output => {
      onQuickBind(selected, output, existingIndex);
    });
  }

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

  function handleSelectControl(control: string) {
    if (locked) return;
    if (activeAssigning && onAssignPending && !padLayout.sticks.includes(control)) {
      const nextPending = unassignedActions.find(item => item.index !== activeAssigning.index)?.index ?? null;
      onAssignPending(activeAssigning.index, control);
      setAssigningIndex(nextPending);
      setSelected(nextPending !== null && physicalControl(control) === selectedStick ? selectedStick : null);
      return;
    }
    setSelected(current => (current === control ? null : control));
  }

  function isStickInputLive(input: string): boolean {
    if (!status) return false;
    if (input.endsWith('_click')) return !!status.buttons[(buttonNames as readonly string[]).indexOf(input)];
    const isLeft = input.startsWith('left_stick');
    const x = status.axes[isLeft ? 0 : 2] ?? 0;
    const y = status.axes[isLeft ? 1 : 3] ?? 0;
    const mag = Math.hypot(x, y);
    if (input.endsWith('_inner')) return mag > 0.15 && mag < 0.7;
    if (input.endsWith('_outer')) return mag >= 0.7;
    if (input.endsWith('_up')) return y < -0.35;
    if (input.endsWith('_down')) return y > 0.35;
    if (input.endsWith('_left')) return x < -0.35;
    if (input.endsWith('_right')) return x > 0.35;
    return false;
  }

  function stickButton(input: string, label: string, area?: string) {
    const outputs = (stickEntries.get(input) ?? []).map(entry => entrySummary(entry).output);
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
        onClick={() => activeAssigning ? handleSelectControl(input) : setSelected(input)}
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

  return (
    <div className={styles.workspace} data-pad-zone="mapping-simple">
      <div className={styles.stage} data-assigning={!!activeAssigning}>
        <div className={styles.stageTop}>
          <ControllerLayoutPicker />
          {layerName && (
            <span className={styles.layerBadge}>
              <strong translate="no">{layerName}</strong>
            </span>
          )}
          {hoverReadout && pressed.length === 0 && (
            <span className={styles.hoverReadout} translate="no">{hoverReadout}</span>
          )}
          {pressed.length > 0 && (
            <div className={styles.pressed}>
              {pressed.map(key => (
                <kbd key={key}>{controllerInputLabel(key, layout, split)}</kbd>
              ))}
            </div>
          )}
        </div>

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

        <div className={styles.controllerWrap}>
          <Controller
            device={device}
            status={status}
            layout={layout}
            bindingCounts={counts}
            controlHints={controlHints}
            showAllControls
            showBindingCounts={false}
            selectedControl={selectedStick ?? selected}
            onSelectControl={locked ? undefined : handleSelectControl}
            onHoverControl={setHovered}
          />
        </div>

        <div className={styles.stageFoot}>
          {extensionsVisible ? (
            <div className={styles.extensionBar} role="group" aria-label="背键与扩展键">
              {extensionControls.map(control => {
                const count = counts.get(control) ?? 0;
                const active = !!status?.buttons[buttonNames.indexOf(control)];
                const name = controlHints.get(control) ?? controllerInputLabel(control, layout, split);
                return (
                  <button
                    key={control}
                    type="button"
                    className={styles.extensionPill}
                    data-active={active}
                    aria-pressed={selected === control}
                    aria-label={name}
                    title={name}
                    disabled={locked}
                    onMouseEnter={() => setHovered(control)}
                    onMouseLeave={() => setHovered(current => (current === control ? null : current))}
                    onClick={() => handleSelectControl(control)}
                  >
                    <span>{extensionLegends[control]}</span>
                    {count > 0 && <span className={styles.pillDot} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <button type="button" className="ghost-btn" disabled={locked} onClick={() => setShowExtensions(true)}>
              背键与扩展键
            </button>
          )}
        </div>
      </div>

      <aside className={styles.inspector} aria-label="单键映射设置">
        {!selected ? (
          <div className={styles.overviewList}>
            {unassignedActions.length > 0 ? (
              <div className={styles.pendingHero}>
                <div className={styles.pendingHeroHead}>
                  <h3>待分配的游戏动作</h3>
                  <span className={styles.pendingCountBadge}>{unassignedActions.length}</span>
                </div>
                <p className={styles.hint}>点选一个动作，再点左侧手柄按键即可快速绑定。</p>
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
                <div className={styles.pendingHeroActions}>
                  {onBatch && (
                    <button type="button" className="primary-btn" disabled={locked} onClick={() => onBatch()}>
                      拿起手柄连续绑定
                    </button>
                  )}
                  {onOpenGameActions && (
                    <button type="button" className="ghost-btn" disabled={locked} onClick={onOpenGameActions}>
                      编辑动作列表
                    </button>
                  )}
                </div>
              </div>
            ) : !virtual && customControls.length === 0 ? (
              <div className={styles.starterBox}>
                <div className={styles.heroPrompt}>
                  <h3>快速开始配置键位</h3>
                  <p className={styles.hint}>先列出游戏里的动作再分配给手柄，日后换键位更省心；也可以直接点左侧手柄逐个改键。</p>
                </div>
                {onApplyTemplate && (
                  <div className={styles.starterSection}>
                    <span className={styles.starterLabel}>1. 一键套用常用游戏动作模板</span>
                    <div className={styles.starterRow}>
                      {actionTemplates.map(group => (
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
                    </div>
                  </div>
                )}
                {onBatch && (
                  <div className={styles.starterSection}>
                    <span className={styles.starterLabel}>2. 边看游戏按键设置边录</span>
                    <button type="button" className="secondary-btn" disabled={locked} onClick={() => onBatch(true)}>
                      悬浮窗对照游戏录入
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className={styles.heroPrompt}>
                <div className={styles.heroRow}>
                  <h3>点一下左侧手柄按键</h3>
                  {onOpenGameActions && (
                    <button type="button" className="ghost-btn" disabled={locked} onClick={onOpenGameActions}>
                      管理动作
                    </button>
                  )}
                </div>
                <p className={styles.hint}>
                  {virtual ? '未改动的按键默认直通，点任意按键即可单独修改。' : '选中按键后，按一下键盘或鼠标就能完成改键。'}
                </p>
              </div>
            )}

            {customControls.length > 0 ? (
              <div className={styles.customBlock}>
                <div className={styles.subHead}>
                  <span>{virtual ? '已自定义改键' : '已映射按键'}</span>
                  <span className={styles.countBadge}>{customControls.length}</span>
                </div>
                <div className={styles.quickList}>
                  {customControls.map(item => (
                    <button
                      key={item.control}
                      type="button"
                      className={styles.quickItem}
                      disabled={locked}
                      onMouseEnter={() => setHovered(item.control)}
                      onMouseLeave={() => setHovered(current => (current === item.control ? null : current))}
                      onClick={() => setSelected(item.control)}
                    >
                      <span className={styles.quickControl}>{controlName(item.control)}</span>
                      {item.name && <span className={styles.quickName} translate="no">{item.name}</span>}
                      <span className={styles.quickArrow} aria-hidden="true">→</span>
                      <kbd>{item.output}</kbd>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              virtual && canFillGamepad && (
                <button type="button" className="secondary-btn" disabled={locked} onClick={onFillGamepad}>
                  填入标准布局
                </button>
              )
            )}
          </div>
        ) : (
          <div className={styles.detail}>
            <div className={styles.inspectorHead}>
              <div>
                <h3>{controlName(selectedStick ?? selected)}</h3>
                {selectedStick && (
                  <small className={styles.subLabel}>
                    {activeAssigning
                      ? t('选择位置以绑定「{0}」').replace('{0}', activeAssigning.action.name)
                      : wholeStick ? t('选择方向或摇杆按下进行映射') : t('当前编辑：{0}').replace('{0}', controlName(selected))}
                  </small>
                )}
              </div>
              <button type="button" className="ghost-btn" disabled={locked} onClick={() => setSelected(null)}>
                返回
              </button>
            </div>

            {selectedStick && (() => {
              const hasRingMappings = [...stickEntries.keys()].some(key => key.includes('_outer') || key.endsWith('_inner'));
              const showRings = uiMode === 'pro' || hasRingMappings;
              const showWholeBtn = !activeAssigning && (virtual || stickEntries.has(selectedStick));
              const hasDirectionMappings = ['up', 'down', 'left', 'right'].some(dir => stickEntries.has(`${selectedStick}_${dir}`));
              const clickShort = layout === 'ps'
                ? (selectedStick === 'left_stick' ? 'L3' : 'R3')
                : (selectedStick === 'left_stick' ? 'LS' : 'RS');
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
                        onClick={() => onApplyStickPreset(selectedStick as 'left_stick' | 'right_stick', 'wasd')}
                      >
                        设为 WASD 走位
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={locked || !canAdd}
                        onClick={() => onApplyStickPreset(selectedStick as 'left_stick' | 'right_stick', 'arrows')}
                      >
                        设为方向键
                      </button>
                    </div>
                  )}
                  {(showWholeBtn || showRings) && (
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
                      {showRings && (
                        <details className={styles.stickRings} key={selectedStick}>
                          <summary>
                            {t('内圈与外圈')}
                            {hasRingMappings && <span className={styles.pillDot} aria-label={t('已映射')} />}
                          </summary>
                          <div className={styles.ringButtons}>
                            {stickButton(selectedStick + '_inner', t('内圈'))}
                            {stickButton(selectedStick + '_outer', t('外圈'))}
                            {stickButtons.map(([part, arrow]) => part !== 'click' &&
                              stickButton(selectedStick + '_outer_' + part, t('外圈') + ' ' + arrow))}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {selectedStick && activeAssigning ? null : isDirectMode ? (
              <div className={styles.directEditor}>
                {directBinding && onRenameAction && (
                  <label className={styles.nameField}>
                    <span>动作名称</span>
                    <input
                      type="text"
                      maxLength={60}
                      value={directBinding.value.name}
                      placeholder={t('动作名称（如：换弹、跳跃）')}
                      disabled={locked}
                      onChange={event => onRenameAction(directBinding.index, event.target.value)}
                    />
                  </label>
                )}

                <button
                  type="button"
                  className={styles.captureCard}
                  data-cancel-capture
                  aria-pressed={recordingKey}
                  disabled={blocked || (!canAdd && isEmpty) || (!!capture && !recordingKey)}
                  onClick={startKeyRecord}
                >
                  <small>{recordingKey ? '请按下键盘或鼠标…' : '点击录入键盘 / 鼠标'}</small>
                  <strong>
                    {recordingKey
                      ? capturePreview || '等待按键输入'
                      : directBinding
                        ? actionOutputLabel(directBinding.value.output, profile.virtual_gamepad, profile.layers)
                        : directGamepad
                          ? `${t(isPassthrough ? '默认直通' : '虚拟手柄')} · ${gamepadControlLabel(directGamepad.value.output, profile.virtual_gamepad)}`
                          : '未绑定'}
                  </strong>
                  <span>{recordingKey ? '松开完成 · Esc 取消' : '支持键盘、鼠标按键与滚轮'}</span>
                </button>

                {recordingKey && (
                  <div className={styles.captureActions}>
                    <button
                      type="button"
                      className="secondary-btn"
                      data-cancel-capture
                      disabled={(capture.preview ?? []).filter(v => modifierOutputs.includes(v)).length >= 4}
                      onClick={onAssignEscape}
                    >
                      映射 Esc
                    </button>
                    <button type="button" className="secondary-btn" data-cancel-capture onClick={onCancelCapture}>
                      取消录入
                    </button>
                  </div>
                )}

                {virtual && padOutputs.length > 0 && (
                  <label className={styles.padQuickLabel}>
                    <span>改为其他手柄按键</span>
                    <select
                      value={directGamepad ? directGamepad.value.output : ''}
                      disabled={locked}
                      onChange={event => {
                        const next = event.currentTarget.value;
                        if (!next) return;
                        onQuickGamepadBind(selected, next, directGamepad ? directGamepad.index : null);
                      }}
                    >
                      <option value="">选择目标虚拟按键…</option>
                      {padOutputs.filter(control => !padLayout.sticks.includes(control)).map(control => (
                        <option key={control} value={control} disabled={unavailableTriggers.includes(control)}>
                          {gamepadControlLabel(control, profile.virtual_gamepad)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {onAssignPending && unassignedActions.length > 0 && (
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
                          <kbd>{actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle)}</kbd>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className={styles.detailActions}>
                  {(directBinding || directGamepad) && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={locked}
                      onClick={() => {
                        if (directBinding) onOpen(directBinding);
                        else if (directGamepad) onOpen(directGamepad);
                      }}
                    >
                      高级触发…
                    </button>
                  )}
                  {(uiMode === 'pro' || selectedStick) && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={locked || !canAdd}
                      onClick={() => onAdd(selected)}
                    >
                      添加动作
                    </button>
                  )}
                  {directBinding && (
                    <button
                      type="button"
                      className={styles.clearBtn}
                      disabled={locked}
                      onClick={() => onRemoveAction(directBinding.index)}
                    >
                      {canRestorePassthrough ? '恢复默认直通' : '清除映射'}
                    </button>
                  )}
                  {directGamepad && !isPassthrough && canRestorePassthrough && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={locked}
                      onClick={() => onQuickGamepadBind(selected, selected, directGamepad.index)}
                    >
                      恢复默认直通
                    </button>
                  )}
                  {directGamepad && (
                    <button
                      type="button"
                      className={styles.clearBtn}
                      disabled={locked}
                      onClick={() => onRemoveGamepad(directGamepad.index)}
                    >
                      {isPassthrough ? '禁用此键' : '清除映射'}
                    </button>
                  )}
                  {isEmpty && canRestorePassthrough && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={locked}
                      onClick={() => onQuickGamepadBind(selected, selected, null)}
                    >
                      恢复默认直通
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className={styles.ruleList}>
                {selectedEntries.map(entry => {
                  const summary = entrySummary(entry);
                  const inherited = !!layerId && !entry.layerId && entry.kind !== 'setting';
                  const isLegacyLayer = !!layerId && !profile.layers?.find(l => l.id === layerId)?.patch;
                  const canDelete = entry.kind !== 'setting' && !(isLegacyLayer && inherited);
                  return (
                    <div key={entry.id} className={styles.ruleCard}>
                      <button
                        type="button"
                        className={styles.ruleMain}
                        disabled={locked}
                        onClick={() => onOpen(entry)}
                      >
                        <div className={styles.ruleTop}>
                          <strong translate="no">{summary.title}</strong>
                          {(summary.badge || inherited) && (
                            <span className={styles.ruleBadge}>
                              {inherited ? '继承基础层' : summary.badge}
                            </span>
                          )}
                        </div>
                        <div className={styles.ruleBottom}>
                          <kbd>{summary.output}</kbd>
                          <span className={styles.ruleAction}>编辑 →</span>
                        </div>
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          className={styles.ruleDeleteBtn}
                          disabled={locked}
                          aria-label={t('删除') + ' ' + summary.title}
                          title={t('删除')}
                          onClick={() => {
                            if (entry.kind === 'binding') onRemoveAction(entry.index);
                            else if (entry.kind === 'gamepad') onRemoveGamepad(entry.index);
                            else if (entry.kind === 'motion' || entry.kind === 'turn') onRemoveMotion?.(entry.kind, entry.index);
                          }}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  );
                })}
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
                          <kbd>{actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle)}</kbd>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {wholeStick && (
                  <p className={styles.hint}>
                    {virtual
                      ? '整杆当前默认直通虚拟摇杆；如需给某个方向或按下单独改键，直接点上方格子。'
                      : '点上方任意方向或中心「按下」，即可为该方向单独录键或编辑。'}
                  </p>
                )}
                {wholeStick ? (
                  canRestorePassthrough && (
                    <button type="button" className="secondary-btn" disabled={locked} onClick={() => onQuickGamepadBind(selected, selected, null)}>
                      恢复默认直通
                    </button>
                  )
                ) : (
                  <div className={styles.detailActions}>
                    <button type="button" className="secondary-btn" disabled={locked || !canAdd} onClick={() => onAdd(selected)}>
                      添加动作
                    </button>
                    {uiMode === 'simple' && (
                      <button type="button" className="ghost-btn" disabled={locked} onClick={() => onUiMode('pro')}>
                        专业模式
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
