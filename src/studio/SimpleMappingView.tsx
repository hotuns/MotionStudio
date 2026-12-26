import {hasSteamKeys,steamTouchGroups} from './steam-controller';
import {hasDelay} from '../mapping-triggers';
import {useStickZones} from './StickZones';
import {useMemo, useState} from 'react';
import {flickOutput} from '../motion-presets';
import {isSensorOutput, sensorOutputLabel} from '../sensor-passthrough';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {t} from '../i18n';
import {
  buttonNames, labels, zoneInputs,
  chordParts,
  type Device,
  type Profile,
  type Status,
} from '../types';
import {actionTemplates} from './action-templates';
import {triggerNames} from './BindingFields';
import Controller, {pressedControllerButtons} from './Controller';
import {ControllerLayoutPicker, useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel, extensionControls, extensionLegend, extensionInfo, visibleExtensions} from './controller-layout';
import {physicalControl, type OverviewEntry} from './controller-mapping-overview';
import padLayout from '../virtual-gamepad-layout.json';
import {
  actionOutputLabel,
  gamepadControlLabel,
} from './GamepadBindingEditor';
import {motionActionLabels} from './MotionActionEditor';
import {ControlCommandList} from './ControlCommandList';
import {cameraControlEntries} from './mapping-commands';
import type {Capture} from './ActionMappings';
import type {UiMode} from './ui-mode';
import styles from './SimpleMappingView.module.css';
import cmdStyles from './ControlCommandList.module.css';

type Props = {
  onResetInput?: (input:string)=>void;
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
  ['up', '↑'], ['left', '←'], ['click', ''], ['right', '→'], ['down', '↓'],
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

function isPassthroughEntry(entry: OverviewEntry): boolean {
  return entry.kind === 'gamepad' && entry.value.input === entry.value.output && (entry.value.trigger ?? 'down') === 'down' && !entry.value.toggle && !hasDelay(entry.value) && entry.value.turbo_ms == null;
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
  const [requested, setSelected] = useState<string | null>(initialTouch ? 'touchpad' : initialStick ? initialStick+'_stick_inner' : null);
  const steam=hasSteamKeys(device);
  const entries=useMemo(()=>steam?sourceEntries.map(entry=>entry.controls.includes('misc2')
    ?{...entry,controls:[...new Set(entry.controls.map(key=>key==='misc2'?'touchpad':key))]}:entry):sourceEntries,[sourceEntries,steam]);
  const touchControl=(key:string)=>steam&&key==='misc2'?'touchpad':physicalControl(key);
  const zones = profile.touchpad?.zones;
  const grouped = zones?.enabled && !(profile.virtual_gamepad==='dualsense' && profile.touchpad?.passthrough);
  const touchGroups: {name:string; status?:string; options:typeof touchpadSubInputs}[] = [];
  if (steam && (profile.touchpad?.steam || !grouped && !(profile.virtual_gamepad==='dualsense' && profile.touchpad?.passthrough))) {
    touchGroups.push(...steamTouchGroups(profile.touchpad?.steam));
  } else if (grouped) {
    const swipeZones:string[] = [];
    zones.modes.forEach((mode,i)=>{
      const name=t(labels[zoneInputs[i]]);
      if(mode==='swipe') swipeZones.push(name);
      else if(mode==='touch') touchGroups.push({name,options:[[zoneInputs[i],'触摸'],[zoneInputs[i+6],'按下']]});
      else touchGroups.push({name,status:t(mode==='mouse'?'鼠标':'关闭'),options:[]});
    });
    if(swipeZones.length) touchGroups.push({name:swipeZones.join(' / '),options:touchpadSubInputs.slice(3)});
  } else touchGroups.push({name:'',options:touchpadSubInputs});
  const availableTouch = touchGroups.flatMap(g=>g.options.map(([id])=>id));
  const selected = requested && touchControl(requested)==='touchpad' && !availableTouch.includes(requested)
    ? availableTouch[0] ?? 'touchpad' : requested;
  const [hovered, setHovered] = useState<string | null>(null);
  const [assigningIndex, setAssigningIndex] = useState<number | null>(null);
  const [showExtensions, setShowExtensions] = useState(false);
  const split = (device?.touchpads ?? 0) >= 2;
  const virtual = profile.virtual_gamepad !== 'none';
  const locked = blocked || !!capture;

  const cameraByControl = useMemo(() => cameraControlEntries(profile), [profile]);

  // In virtual gamepad mode, highlight customized controls on the SVG so passthrough doesn't light up the whole pad.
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

  const hasMappedExtensions = useMemo(
    () => extensionControls.some(control => (counts.get(control) ?? 0) > 0),
    [counts],
  );
  const extensionsVisible = steam || showExtensions || hasMappedExtensions || (selected !== null && (extensionControls as readonly string[]).includes(selected));

  const pressed = [...pressedControllerButtons(status)];
  const controlName = (control: string) =>
    control === 'touchpad' ? t('触摸板') : controllerInputLabel(control, layout, split, device);
  const inputName = (input: string) =>
    chordParts(input).map(part => controllerInputLabel(part, layout, split, device)).join(' + ');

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
      output: actionOutputLabel(entry.value.output, profile.virtual_gamepad, profile.layers, entry.value.cycle) || t('未设置输出'),
      badge: badges.join(' · ') || undefined,
    };
  }

  const physical = selected ? touchControl(selected) : null;
  const selectedStick = physical && padLayout.sticks.includes(physical) ? physical : null;
  const selectedTrigger = physical && padLayout.triggers.includes(physical) ? physical : null;
  const selectedTouchpad = physical === 'touchpad';
  const zoneReadings = useStickZones(profile, selectedStick ? status?.axes : undefined);
  const wholeStick = !!selectedStick && selected === selectedStick;

  // Map exact sub-inputs for sticks, triggers, and touchpad.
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

  // Only list customized mappings (in virtual gamepad mode, skip default 1:1 passthrough buttons).
  const customControls = useMemo(() => {
    const seen = new Set<string>();
    const list: {control: string; name?: string; output: string}[] = [];
    const pushControl = (control: string) => {
      if (control === 'motion' || control === 'unbound' || seen.has(control)) return;
      seen.add(control);
      const items = entries.filter(item => item.controls.includes(control) && !(virtual && isPassthroughEntry(item)));
      const cams = cameraByControl.get(control) ?? [];
      const total = items.length + cams.length;
      if (!total) return;
      if (items.length) {
        const first = entrySummary(items[0]);
        const cName = controlName(control);
        const cleanName =
          first.title && first.title !== first.output && first.title !== cName ? first.title : undefined;
        list.push({
          control,
          name: cleanName,
          output: total > 1 ? `${first.output} (+${total - 1})` : first.output,
        });
      } else {
        list.push({
          control,
          output: total > 1 ? `${cams[0].label} (+${total - 1})` : cams[0].label,
        });
      }
    };
    for (const entry of entries) {
      if (virtual && isPassthroughEntry(entry)) continue;
      for (const control of entry.controls) pushControl(control);
    }
    for (const control of cameraByControl.keys()) pushControl(control);
    return list;
  }, [entries, virtual, layout, split, profile, cameraByControl]);

  const controlHints = useMemo(() => {
    const hints = new Map<string, string>();
    for (const item of customControls) {
      const label = controlName(item.control);
      hints.set(item.control, item.name ? `${label} · ${item.name} (${item.output})` : `${label} · ${item.output}`);
    }
    return hints;
  }, [customControls, layout, split, device]);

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

  function handleSelectControl(control: string, explicitTouch = false) {
    if (locked) return;
    if (activeAssigning && onAssignPending && (explicitTouch || control !== 'touchpad') && !padLayout.sticks.includes(control)) {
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
    if (input.includes('_inner') || input.includes('_outer')) {
      const zone = zoneReadings?.[isLeft ? 0 : 1];
      return !!zone && (zone.sector === input || input.endsWith('_'+zone.region));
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

  return (
    <div className={styles.workspace} data-pad-zone="mapping-simple">
      <div className={styles.stage} data-assigning={!!activeAssigning}>
        <div className={styles.stageTop}>
          <ControllerLayoutPicker device={device} />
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
                <kbd key={key}>{controllerInputLabel(key, layout, split, device)}</kbd>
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
            selectedPad={selectedTouchpad&&selected?(selected.startsWith('touch2')||selected==='misc2'?1:0):undefined}
            onSelectPad={locked||!steam?undefined:side=>{
              const first=availableTouch.find(key=>key.startsWith(side?'touch2':'touch1')||key===(side?'misc2':'touchpad'));
              setSelected(first??'touchpad');
            }}
            selectedControl={physical ?? selected}
            onSelectControl={locked ? undefined : handleSelectControl}
            onHoverControl={setHovered}
          />
        </div>

        <div className={styles.stageFoot}>
          {extensionsVisible ? (
            <div className={styles.extensionBar} role="group" aria-label="背键与扩展键">
              {visibleExtensions(device, control=>counts.has(control)||selected===control).map(control => {
                const count = counts.get(control) ?? 0;
                const active = !!status?.buttons[buttonNames.indexOf(control)];
                const name = controlHints.get(control) ?? controllerInputLabel(control, layout, split, device);
                return (
                  <button
                    key={control}
                    type="button"
                    className={styles.extensionPill}
                    data-active={active}
                    aria-pressed={selected === control}
                    aria-label={name}
                    title={extensionInfo(control,device)}
                    disabled={locked}
                    onMouseEnter={() => setHovered(control)}
                    onMouseLeave={() => setHovered(current => (current === control ? null : current))}
                    onClick={() => handleSelectControl(control)}
                  >
                    <span>{extensionLegend(control,device)}</span>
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
                  {virtual ? '未改动的按键默认直通，点任意按键即可编辑指令、长按/双击或组合键。' : '选中按键后可直接切换触发方式、选键鼠/层/体感输出，或一键录键。'}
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
                      title={controlHints.get(item.control)}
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
                <h3>{controlName(selectedStick ?? selectedTrigger ?? (selectedTouchpad ? 'touchpad' : selected))}</h3>
                {(selectedStick || selectedTrigger || selectedTouchpad) && (
                  <small className={styles.subLabel}>
                    {selectedTouchpad && !availableTouch.length ? t('当前分区没有可绑定的输入。') : activeAssigning
                      ? t('选择位置以绑定「{0}」').replace('{0}', activeAssigning.action.name)
                      : wholeStick
                        ? t('选择方向或摇杆按下进行映射')
                        : t('当前编辑：{0}').replace('{0}', controlName(selected))}
                  </small>
                )}
              </div>
              {onResetInput && !activeAssigning && (!selectedTouchpad || availableTouch.length>0) &&
                <button type="button" className="ghost-btn" disabled={locked} onClick={()=>onResetInput(selected)}>重置此键</button>}
              <button type="button" className="ghost-btn" disabled={locked} onClick={() => setSelected(null)}>
                返回
              </button>
            </div>

            {selectedTrigger && (
              <div className={cmdStyles.subTabs} role="group" aria-label="扳机分段">
                {([
                  [selectedTrigger, '整段扳机'],
                  [`${selectedTrigger}_soft`, '轻拉'],
                  [`${selectedTrigger}_full`, '全拉'],
                ] as const).map(([input, label]) => {
                  const hasCustom = (subInputMap.get(input) ?? []).some(e => !(virtual && isPassthroughEntry(e)));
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
                {touchGroups.map(group=><div key={group.name} className={styles.touchRow} role="group" aria-label={group.name || t('触摸板输入')}>
                  {group.name && <strong>{group.name}</strong>}
                  {group.status && <span>{group.status}</span>}
                  {!!group.options.length && <div className={cmdStyles.subTabs}>
                    {group.options.map(([input, label]) => {
                      const hasCustom = (subInputMap.get(input) ?? []).some(e => !(virtual && isPassthroughEntry(e)));
                      return (
                        <button
                          key={input}
                          type="button"
                          className={cmdStyles.subTab}
                          aria-pressed={selected === input}
                          disabled={locked}
                          onClick={() => activeAssigning ? handleSelectControl(input, true) : setSelected(input)}
                        >
                          <span>{t(label)}</span>
                          {hasCustom && <span className={cmdStyles.dot} aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>}
                </div>)}
              </div>
            )}

            {selectedStick && (() => {
              const hasRingMappings = [...subInputMap.keys()].some(key => key.includes('_outer') || key.includes('_inner'));
              const showWholeBtn = !activeAssigning && (virtual || subInputMap.has(selectedStick));
              const hasDirectionMappings = ['up', 'down', 'left', 'right'].some(dir => subInputMap.has(`${selectedStick}_${dir}`));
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

                    <details className={styles.stickRings} key={selectedStick}
                      open={selected?.includes('_inner') || selected?.includes('_outer') || hasRingMappings || uiMode==='pro'}>
                      <summary>
                        {t('内圈与外圈')}
                        {hasRingMappings && <span className={styles.pillDot} aria-label={t('已映射')} />}
                      </summary>
                      {(['inner','outer'] as const).map(ring=>
                        <div className={styles.ringButtons} key={ring}>
                          {stickButton(selectedStick+'_'+ring, t(ring==='inner'?'内圈':'外圈'))}
                          {stickButtons.map(([part,arrow])=>part!=='click' &&
                            stickButton(selectedStick+'_'+ring+'_'+part, arrow))}
                        </div>)}
                      {onOverviewSetting && <button type="button" className="ghost-btn" disabled={locked}
                        onClick={()=>onOverviewSetting('sticks')}>调整内外圈范围</button>}
                    </details>
                  </div>
                </div>
              );
            })()}

            {!(selectedStick && activeAssigning) && !(selectedTouchpad && (!availableTouch.length || activeAssigning)) && (
              <>
                <ControlCommandList
                  key={selected}
                  activeInput={selected}
                  entries={selectedEntries}
                  profile={profile}
                  baseProfile={baseProfile}
                  layerId={layerId}
                  device={device}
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
                          <kbd>{actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle)}</kbd>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
