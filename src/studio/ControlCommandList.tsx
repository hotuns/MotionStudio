import {useMemo, useState} from 'react';
import {t} from '../i18n';
import {modifierOutputs} from '../keyboard';
import {hasDelay,triggerDefaults,isAnalogGamepadBinding, triggerCompetition, triggerPeers} from '../mapping-triggers';
import {
  chordParts,
  outputLabel,
  type Device,
  type Profile,
  type TriggerSettings,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import type {Capture} from './ActionMappings';
import {ChordModifiers, triggerNames} from './BindingFields';
import {CommandGearDrawer, cueMode, cueOptions, patterns, destinations} from './CommandGearDrawer';
import {controllerInputLabel, type ControllerLayout} from './controller-layout';
import type {OverviewEntry} from './controller-mapping-overview';
import {actionOutputLabel, gamepadControlLabel, virtualGamepadControls} from './GamepadBindingEditor';
import {
  applyCameraSelection,
  applyGameAction,
  applyOutputToCommand,
  cameraBindingsForInput,
  isAutoNamed,
  patchCommand,
  removeCameraBinding,
  suggestedNextTrigger,
  type CameraSelection,
  type CommandRef,
} from './mapping-commands';
import {OutputPickerDialog, type OutputPickerTab} from './OutputPickerDialog';
import {CommandTimingDialog} from './CommandTimingDialog';
import {StudioIcon} from './StudioIcon';
import styles from './ControlCommandList.module.css';

export const triggerOrder: NonNullable<TriggerSettings['trigger']>[] = [
  'down',
  'double',
  'long',
  'on_press',
  'on_release',
  'short',
];

type PickerTarget =
  | {
      kind: 'existing';
      ref: CommandRef;
      input: string;
      trigger: NonNullable<TriggerSettings['trigger']>;
      currentOutput: string;
      currentCycle: boolean;
      currentRepeatMs: number | null;
      currentAnalog: boolean;
      mode: 'replace' | 'add_sub';
      initialTab?: OutputPickerTab;
    }
  | {
      kind: 'new';
      input: string;
      trigger: NonNullable<TriggerSettings['trigger']>;
      initialTab?: OutputPickerTab;
    };

export type ControlCommandListProps = {
  activeInput: string;
  entries: OverviewEntry[];
  profile: Profile;
  baseProfile: Profile;
  layerId: string;
  device?: Device | null;
  layout: ControllerLayout;
  split: boolean;
  blocked: boolean;
  canAdd: boolean;
  capture: Capture | null;
  onUpdate: (change: (profile: Profile) => void) => void;
  onEditBase?: () => void;
  onOpenLegacyEntry: (entry: OverviewEntry) => void;
  onRemoveAction: (index: number) => void;
  onRemoveGamepad: (index: number) => void;
  onRemoveMotion?: (kind: 'motion' | 'turn', index: number) => void;
  onQuickGamepadBind: (input: string, targetControl: string, existingIndex: number | null) => void;
  onCaptureOutput: (onOutput: (output: string) => void) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
  onOverviewSetting?: (tab: 'motion' | 'sticks' | 'flick') => void;
};

export function ControlCommandList({
  activeInput,
  entries,
  profile,
  baseProfile,
  layerId,
  device,
  layout,
  split,
  blocked,
  canAdd,
  capture,
  onUpdate,
  onEditBase,
  onOpenLegacyEntry,
  onRemoveAction,
  onRemoveGamepad,
  onRemoveMotion,
  onQuickGamepadBind,
  onCaptureOutput,
  onCancelCapture,
  onAssignEscape,
  onOverviewSetting,
}: ControlCommandListProps) {
  const [timing,setTiming]=useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [chordEditId, setChordEditId] = useState<string | null>(null);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerTarget | null>(null);

  const virtual = profile.virtual_gamepad !== 'none';
  const padOutputs = useMemo(() => virtualGamepadControls(profile.virtual_gamepad), [profile.virtual_gamepad]);
  const wholeStick = padLayout.sticks.includes(activeInput);
  const editingLayer = profile.layers?.find(l => l.id === layerId);
  const isLegacyLayer = !!layerId && !editingLayer?.patch;
  const recordingKey = capture?.kind === 'key';
  const locked = blocked || (!!capture && !picker);

  const cameraEntries = useMemo(
    () => (wholeStick ? [] : cameraBindingsForInput(profile, activeInput)),
    [profile, activeInput, wholeStick],
  );

  const bindingEntries = entries.filter(
    (e): e is Extract<OverviewEntry, {kind: 'binding' | 'gamepad'}> => e.kind === 'binding' || e.kind === 'gamepad',
  );
  const turnEntries = entries.filter((e): e is Extract<OverviewEntry, {kind: 'turn'}> => e.kind === 'turn');
  const settingEntries = entries.filter((e): e is Extract<OverviewEntry, {kind: 'setting'}> => e.kind === 'setting');

  const inputName = (value: string) =>
    chordParts(value)
      .map(part => controllerInputLabel(part, layout, split, device))
      .join(' + ');

  const isPassthrough = (entry: OverviewEntry) =>
    entry.kind === 'gamepad' &&
    entry.value.input === entry.value.output &&
    (entry.value.trigger ?? 'down') === 'down' &&
    !entry.value.toggle &&
    !hasDelay(entry.value) && entry.value.turbo_ms == null;

  const timedEntries=bindingEntries.filter(entry=>
    !(entry.kind==='gamepad' && isAnalogGamepadBinding(entry.value)) &&
    !(isLegacyLayer && !entry.layerId));
  const hasPassthrough = bindingEntries.some(isPassthrough);
  const canRestorePassthrough =
    virtual &&
    padOutputs.includes(activeInput) &&
    !hasPassthrough &&
    (!wholeStick ||
      !(profile.gamepad_bindings ?? []).some(b => b.input === activeInput || b.output === activeInput));

  const occupiedAnalogOutputs = (excludePadIndex?: number) => {
    const list = profile.gamepad_bindings ?? padOutputs.map(output => ({input: output, output}));
    return list
      .filter((b, i) => i !== excludePadIndex && (padLayout.sticks.includes(b.output) || isAnalogGamepadBinding(b)))
      .map(b => b.output);
  };

  function openPickerForNew(initialTab?: OutputPickerTab) {
    if (locked || !canAdd) return;
    const existingTriggers = bindingEntries
      .filter(e => chordParts(e.value.input).length === 1 && !(e.kind === 'gamepad' && isAnalogGamepadBinding(e.value)))
      .map(e => e.value.trigger);
    const nextTrigger = wholeStick ? 'down' : suggestedNextTrigger(existingTriggers);
    setPicker({
      kind: 'new',
      input: activeInput,
      trigger: nextTrigger,
      initialTab,
    });
  }

  function startInlineCapture(targetId: string, onCaptured: (output: string) => void) {
    if (blocked) return;
    if (recordingKey && recordingId === targetId) {
      setRecordingId(null);
      onCancelCapture();
      return;
    }
    setRecordingId(targetId);
    onCaptureOutput(output => {
      setRecordingId(null);
      onCaptured(output);
    });
  }

  function handleEntryTriggerChange(
    entry: Extract<OverviewEntry, {kind: 'binding' | 'gamepad'}>,
    nextValue: string,
  ) {
    if (nextValue === '__chord__') {
      setChordEditId(entry.id);
      return;
    }
    const next = nextValue as NonNullable<TriggerSettings['trigger']>;
    const ref: CommandRef = entry.kind === 'binding' ? {kind: 'action', index: entry.index} : {kind: 'gamepad', index: entry.index};
    onUpdate(draft => {
      patchCommand(draft, ref, triggerDefaults(next));
    });
  }

  function handleChordPartsChange(
    entry: Extract<OverviewEntry, {kind: 'binding' | 'gamepad'}>,
    nextParts: string[],
  ) {
    if (!nextParts.length) return;
    const ref: CommandRef = entry.kind === 'binding' ? {kind: 'action', index: entry.index} : {kind: 'gamepad', index: entry.index};
    onUpdate(draft => {
      patchCommand(draft, ref, {input: nextParts.join('+')});
    });
    if (nextParts.length <= 1) setChordEditId(null);
  }

  function renderBadges(entry: Extract<OverviewEntry, {kind: 'binding' | 'gamepad'}>): string[] {
    const v = entry.value;
    const badges: string[] = [];
    const inherited = !!layerId && !entry.layerId;
    if (inherited) badges.push(t('继承基础层'));
    if (entry.kind === 'gamepad' && isPassthrough(entry)) {
      badges.push(t('默认直通'));
      return badges;
    }
    const trigger = v.trigger ?? 'down';
    if (trigger !== 'down' && v.trigger_ms != null) badges.push(`${v.trigger_ms} ms`);
    if (v.start_delay_ms) badges.push(t('延迟按下')+' '+v.start_delay_ms+' ms');
    if (v.end_delay_ms) badges.push(t('延迟松开')+' '+v.end_delay_ms+' ms');
    if (v.toggle) badges.push(t('输出保持'));
    if (v.turbo_ms != null) badges.push(`${t('连发')} ${v.turbo_ms} ms`);
    if (v.allow_simultaneous) badges.push(t('叠加生效'));
    if (entry.kind === 'binding' && entry.value.cycle) badges.push(t('按次循环'));
    if (entry.kind === 'binding' && entry.value.repeat_ms != null) badges.push(`${t('连续滚动')} ${entry.value.repeat_ms} ms`);
    const feedbackMode=cueMode(profile);
    if (feedbackMode!=='off' && v.haptic && v.haptic !== 'off') {
      const cue=typeof v.haptic==='object'?v.haptic.coil:undefined;
      if(feedbackMode==='coils'&&cue) badges.push(t(patterns[cue.pattern])+' · '+t(destinations[cue.motor]));
      const h = cueOptions.find(([k]) => k === (cue?.strength??v.haptic))?.[1];
      if (h) badges.push(`${t('震动')}:${t(h)}`);
    }
    return badges;
  }

  const competitionNotes = useMemo(() => {
    const notes: string[] = [];
    const seen = new Set<string>();
    const addNote = (msg: string) => {
      if (!seen.has(msg)) {
        seen.add(msg);
        notes.push(msg);
      }
    };
    for (const entry of bindingEntries) {
      if (entry.kind === 'gamepad' && isAnalogGamepadBinding(entry.value)) continue;
      if (entry.value.allow_simultaneous) continue;
      const peers = triggerPeers(profile, entry.kind === 'binding' ? 'action' : 'gamepad', entry.index);
      const comp = triggerCompetition(entry.value, peers);
      const trig = entry.value.trigger ?? 'down';
      const ordinary = trig === 'down' || trig === 'on_press' || trig === 'on_release';
      if (ordinary && comp.long !== null) {
        addNote(t('同键已有长按：普通动作会在松手时触发；按够长按时间后只触发长按。'));
      }
      if (ordinary && comp.short !== null) {
        addNote(t('同键已有短按：短按时间内松手只触发短按。'));
      }
      if ((ordinary || trig === 'short') && comp.double !== null) {
        addNote(
          t('同键已有双击：单次按压会等待双击间隔（{0} ms）；双击成功则取消单次动作。').replace(
            '{0}',
            String(comp.double),
          ),
        );
      }
      if ((trig === 'long' || trig === 'double') && comp.long !== null && comp.double !== null) {
        addNote(t('长按与双击共用按键时，先识别成功的触发方式生效。'));
      }
    }
    return notes;
  }, [bindingEntries, profile]);

  const totalCount = bindingEntries.length + turnEntries.length + cameraEntries.length + settingEntries.length;
  const actionCount = baseProfile.actions.length + (baseProfile.layers ?? []).reduce((n, layer) => n + layer.actions.length, 0);
  const inheritedCount = editingLayer?.patch ? profile.actions.length - editingLayer.actions.length : 0;
  const currentIndex = picker?.kind === 'existing' && picker.ref.kind === 'action' ? picker.ref.index : undefined;
  const capturePreviewText = recordingKey && capture?.preview?.length ? outputLabel(capture.preview.join('+')) : '';

  return (
    <div className={styles.wrap}>
      {timedEntries.length>0 && <div className={styles.timingLink}>
        <button type="button" className="secondary-btn" disabled={locked} onClick={()=>setTiming(true)}>
          <StudioIcon name="overview" size={16}/>指令编排
        </button>
      </div>}
      {timing && timedEntries.length>0 && <CommandTimingDialog input={inputName(activeInput)}
        locked={locked} canAdd={canAdd&&!wholeStick} onClose={()=>setTiming(false)}
        rows={timedEntries.map(entry=>({
          id:entry.id,input:inputName(entry.value.input),
          // LayerActivation observes the command lifetime without turbo modulation.
          value:entry.kind==='binding'&&entry.value.output.split('+').every(token=>token.trim().startsWith('layer:'))
            ? {...entry.value,turbo_ms:null} : entry.value,
          label:entry.kind==='binding'?actionOutputLabel(entry.value.output,profile.virtual_gamepad,profile.layers,entry.value.cycle)
            .replaceAll(t('虚拟手柄')+' · ',''):
            gamepadControlLabel(entry.value.output,profile.virtual_gamepad),
          holdLayer:entry.value.output.includes('layer:hold:'),
        }))}
        onApply={(changes,add)=>{
          if(Object.keys(changes).length)onUpdate(draft=>{
            for(const entry of timedEntries){
              const patch=changes[entry.id];
              if(!patch)continue;
              patchCommand(draft,{kind:entry.kind==='binding'?'action':'gamepad',index:entry.index},patch);
            }
          });
          setTiming(false);
          if(add)openPickerForNew();
        }}/>}

      {recordingKey && !picker && (
        <div className={styles.recordingBar} role="status">
          <span>
            {capturePreviewText
              ? t('已录入：{0}（松开完成）').replace('{0}', capturePreviewText)
              : '请按下键盘、鼠标按键或滚轮…'}
          </span>
          <div className={styles.recordingActions}>
            <button
              type="button"
              className="secondary-btn"
              data-cancel-capture
              disabled={(capture?.preview ?? []).filter(v => modifierOutputs.includes(v)).length >= 4}
              onClick={onAssignEscape}
            >
              映射 Esc
            </button>
            <button
              type="button"
              className="ghost-btn"
              data-cancel-capture
              onClick={() => {
                setRecordingId(null);
                onCancelCapture();
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {totalCount === 0 ? (
        <div className={styles.emptyCard}>
          <p>{wholeStick ? '此摇杆当前未配置映射。' : '此按键当前未绑定指令。'}</p>
          <div className={styles.emptyActions}>
            <button
              type="button"
              className="primary-btn"
              disabled={locked || !canAdd}
              onClick={() => openPickerForNew()}
            >
              选择输出
            </button>
            {!wholeStick && (
              <button
                type="button"
                className="secondary-btn"
                data-cancel-capture
                disabled={blocked || !canAdd}
                onClick={() =>
                  startInlineCapture('empty:' + activeInput, recorded => {
                    onUpdate(draft => {
                      applyOutputToCommand(draft, {kind: 'new', input: activeInput, trigger: 'down'}, recorded);
                    });
                  })
                }
              >
                按一下键鼠录入
              </button>
            )}
            {canRestorePassthrough && (
              <button
                type="button"
                className="secondary-btn"
                disabled={locked}
                onClick={() => onQuickGamepadBind(activeInput, activeInput, null)}
              >
                恢复默认直通
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={styles.commandList}>
          {bindingEntries.map(entry => {
            const actionValue = entry.kind === 'binding' ? entry.value : null;
            const gamepadValue = entry.kind === 'gamepad' ? entry.value : null;
            const isAction = actionValue !== null;
            const value = entry.value;
            const inherited = !!layerId && !entry.layerId;
            const lockedLegacy = isLegacyLayer && inherited;
            const ref: CommandRef = isAction ? {kind: 'action', index: entry.index} : {kind: 'gamepad', index: entry.index};
            const analogPad = !isAction && isAnalogGamepadBinding(value);
            const trigger = value.trigger ?? 'down';
            const inputParts = chordParts(value.input);
            const isChord = inputParts.length > 1;
            const outputToken = isAction ? value.output : 'pad:' + value.output;
            const outputParts = chordParts(outputToken);
            const isCycle = !!actionValue?.cycle;
            const outputText = actionValue
              ? actionOutputLabel(actionValue.output, profile.virtual_gamepad, profile.layers, isCycle) || t('未设置输出')
              : `${t('虚拟手柄')} · ${gamepadControlLabel(value.output, profile.virtual_gamepad)}`;
            const customName =
              actionValue && !isAutoNamed(actionValue, profile.virtual_gamepad, profile.layers) ? actionValue.name.trim() : '';
            const expanded = expandedId === entry.id;
            const editingChord = chordEditId === entry.id || isChord;
            const isRec = recordingKey && recordingId === entry.id;
            const badges = renderBadges(entry);
            const hasLayerHold = outputParts.some(p => p.startsWith('layer:hold:'));

            return (
              <div
                key={entry.id}
                className={styles.commandCard}
                data-expanded={expanded || undefined}
                data-recording={isRec || undefined}
              >
                <div className={styles.commandRow}>
                  {analogPad ? (
                    <span className={styles.staticTag}>{t('模拟直通')}</span>
                  ) : (
                    <select
                      className={styles.triggerSelect}
                      aria-label={t('动作触发方式')}
                      value={trigger}
                      disabled={locked || lockedLegacy || hasLayerHold}
                      onChange={event => handleEntryTriggerChange(entry, event.currentTarget.value)}
                    >
                      {triggerOrder.map(mode => (
                        <option key={mode} value={mode}>
                          {t(triggerNames[mode])}
                        </option>
                      ))}
                      {!isChord && !wholeStick && (
                        <option value="__chord__">+ {t('组合键')}…</option>
                      )}
                    </select>
                  )}

                  <button
                    type="button"
                    className={styles.outputBtn}
                    disabled={locked}
                    title={outputText}
                    onClick={() => {
                      if (lockedLegacy) {
                        onEditBase?.();
                        return;
                      }
                      setPicker({
                        kind: 'existing',
                        ref,
                        input: value.input,
                        trigger,
                        currentOutput: outputToken,
                        currentCycle: isCycle,
                        currentRepeatMs: actionValue?.repeat_ms ?? null,
                        currentAnalog: analogPad,
                        mode: 'replace',
                      });
                    }}
                  >
                    <span className={styles.outputText} translate="no">
                      {outputText}
                    </span>
                    {customName && (
                      <span className={styles.outputName} translate="no">
                        {customName}
                      </span>
                    )}
                  </button>

                  {!wholeStick && !lockedLegacy && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      data-cancel-capture
                      aria-label={isRec ? t('取消录入') : t('按一下键鼠录入')}
                      title={isRec ? t('取消录入') : t('按一下键鼠录入')}
                      aria-pressed={isRec}
                      disabled={blocked || (!!capture && !isRec)}
                      onClick={() =>
                        startInlineCapture(entry.id, recorded => {
                          onUpdate(draft => {
                            applyOutputToCommand(draft, ref, recorded);
                          });
                        })
                      }
                    >
                      <StudioIcon name="keybinds" size={15} />
                    </button>
                  )}

                  {!lockedLegacy && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={t('指令设置')}
                      title={t('指令设置')}
                      aria-expanded={expanded}
                      disabled={locked}
                      onClick={() => setExpandedId(current => (current === entry.id ? null : entry.id))}
                    >
                      <StudioIcon name="settings" size={15} />
                    </button>
                  )}

                  {!lockedLegacy && (
                    <button
                      type="button"
                      className={`${styles.iconBtn} ${styles.deleteIconBtn}`}
                      aria-label={t('移除此指令')}
                      title={isAction ? t('删除') : isPassthrough(entry) ? t('禁用此键') : t('清除映射')}
                      disabled={locked}
                      onClick={() => {
                        if (expanded) setExpandedId(null);
                        if (isAction) onRemoveAction(entry.index);
                        else onRemoveGamepad(entry.index);
                      }}
                    >
                      <StudioIcon name="close" size={15} />
                    </button>
                  )}
                </div>

                {editingChord && !wholeStick && !lockedLegacy && (
                  <ChordModifiers parts={inputParts} fixedInput={activeInput} disabled={locked}
                    split={split} layout={layout} actions={profile.actions}
                    onChange={next => handleChordPartsChange(entry, next)} onCancel={() => setChordEditId(null)}/>
                )}

                {outputParts.length > 1 && (
                  <div className={styles.subOutputs}>
                    <span className={styles.subOutputLabel}>{isCycle ? t('循环') : t('同时输出')}:</span>
                    {outputParts.map((part, step) => (
                      <button
                        key={part}
                        type="button"
                        className={styles.subChip}
                        disabled={locked || lockedLegacy}
                        title={t('移除输出 ') + actionOutputLabel(part, profile.virtual_gamepad, profile.layers)}
                        onClick={() => {
                          const remaining = outputParts.filter(p => p !== part);
                          if (!remaining.length) return;
                          onUpdate(draft => {
                            applyOutputToCommand(draft, ref, remaining.join('+'), {
                              cycle: isCycle && remaining.length >= 2,
                            });
                          });
                        }}
                      >
                        {isCycle && <b>{step + 1}.</b>}
                        <span>{actionOutputLabel(part, profile.virtual_gamepad, profile.layers)}</span>
                        <span aria-hidden="true">×</span>
                      </button>
                    ))}
                  </div>
                )}

                {!expanded && badges.length > 0 && (
                  <div className={styles.metaRow}>
                    {badges.map(badge => (
                      <span key={badge} className={styles.metaBadge}>
                        {badge}
                      </span>
                    ))}
                  </div>
                )}

                {expanded && !lockedLegacy && (
                  <CommandGearDrawer
                    profile={profile}
                    refTarget={ref}
                    actionValue={actionValue}
                    gamepadValue={gamepadValue}
                    outputToken={outputToken}
                    outputText={outputText}
                    customName={customName}
                    analogPad={analogPad}
                    wholeStick={wholeStick}
                    locked={locked}
                    showNameField
                    onUpdate={onUpdate}
                    onAddSubCommand={() =>
                      setPicker({
                        kind: 'existing',
                        ref,
                        input: value.input,
                        trigger,
                        currentOutput: outputToken,
                        currentCycle: false,
                        currentRepeatMs: actionValue?.repeat_ms ?? null,
                        currentAnalog: false,
                        mode: 'add_sub',
                      })
                    }
                    onStartChord={() => setChordEditId(entry.id)}
                    onEditCycle={() =>
                      setPicker({
                        kind: 'existing',
                        ref,
                        input: value.input,
                        trigger,
                        currentOutput: outputToken,
                        currentCycle: true,
                        currentRepeatMs: actionValue?.repeat_ms ?? null,
                        currentAnalog: false,
                        mode: 'replace',
                      })
                    }
                  />
                )}
              </div>
            );
          })}

          {turnEntries.map(entry => (
            <div key={entry.id} className={styles.commandCard}>
              <div className={styles.commandRow}>
                <span className={`${styles.staticTag} ${styles.cameraTag}`}>{t('定角转身')}</span>
                <button
                  type="button"
                  className={styles.outputBtn}
                  disabled={locked}
                  onClick={() => onOpenLegacyEntry(entry)}
                >
                  <span className={styles.outputText} translate="no">
                    {entry.value.name} ({entry.value.degrees > 0 ? '+' : ''}
                    {entry.value.degrees}° · {entry.value.duration_ms} ms)
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={t('指令设置')}
                  title={t('指令设置')}
                  disabled={locked}
                  onClick={() => onOpenLegacyEntry(entry)}
                >
                  <StudioIcon name="settings" size={15} />
                </button>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.deleteIconBtn}`}
                  aria-label={t('移除此指令')}
                  title={t('删除')}
                  disabled={locked}
                  onClick={() => onRemoveMotion?.('turn', entry.index)}
                >
                  <StudioIcon name="close" size={15} />
                </button>
              </div>
            </div>
          ))}

          {cameraEntries.map(cam => (
            <div key={`cam:${cam.kind}:${cam.input}`} className={styles.commandCard}>
              <div className={styles.commandRow}>
                <span className={`${styles.staticTag} ${styles.cameraTag}`}>{t('体感与视角')}</span>
                <button
                  type="button"
                  className={styles.outputBtn}
                  disabled={locked}
                  onClick={() =>
                    onOverviewSetting?.(cam.kind.startsWith('flick') ? 'flick' : 'motion')
                  }
                >
                  <span className={styles.outputText}>{cam.label}</span>
                  <span className={styles.outputName}>{t('体感设置')} →</span>
                </button>
                <button
                  type="button"
                  className={`${styles.iconBtn} ${styles.deleteIconBtn}`}
                  aria-label={t('移除此指令')}
                  title={t('删除')}
                  disabled={locked}
                  onClick={() => onUpdate(draft => removeCameraBinding(draft, cam.kind, activeInput))}
                >
                  <StudioIcon name="close" size={15} />
                </button>
              </div>
            </div>
          ))}

          {settingEntries.map(entry => (
            <div key={entry.id} className={styles.commandCard}>
              <div className={styles.commandRow}>
                <span className={`${styles.staticTag} ${styles.cameraTag}`}>
                  {entry.setting === 'stick_mouse' ? t('摇杆鼠标') : t('快速转向')}
                </span>
                <button
                  type="button"
                  className={styles.outputBtn}
                  disabled={locked}
                  onClick={() => onOpenLegacyEntry(entry)}
                >
                  <span className={styles.outputText}>
                    {entry.setting === 'stick_mouse' ? t('移动鼠标') : t('拨动转向已启用')}
                  </span>
                  <span className={styles.outputName}>{t('前往设置')} →</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {competitionNotes.length > 0 && (
        <div className={styles.competitionHint} role="status">
          {competitionNotes.map(note => (
            <span key={note}>{note}</span>
          ))}
        </div>
      )}

      {totalCount > 0 && (
        <div className={styles.footerActions}>
          {!wholeStick && (
            <button
              type="button"
              className={`secondary-btn ${styles.addBtn}`}
              disabled={locked || !canAdd}
              onClick={() => openPickerForNew()}
            >
              + 添加额外指令
            </button>
          )}
          {canRestorePassthrough && (
            <button
              type="button"
              className="ghost-btn"
              disabled={locked}
              onClick={() => onQuickGamepadBind(activeInput, activeInput, null)}
            >
              恢复默认直通
            </button>
          )}
        </div>
      )}

      {picker && (
        <OutputPickerDialog
          title={`${inputName(picker.input)} · ${t(triggerNames[picker.trigger])}`}
          input={picker.input}
          profile={profile}
          currentOutput={picker.kind === 'existing' ? picker.currentOutput : ''}
          currentCycle={picker.kind === 'existing' ? picker.currentCycle : false}
          currentRepeatMs={picker.kind === 'existing' ? picker.currentRepeatMs : null}
          currentContinuousAnalog={picker.kind === 'existing' ? picker.currentAnalog : wholeStick}
          mode={picker.kind === 'existing' ? picker.mode : 'replace'}
          initialTab={picker.initialTab}
          gameActions={!wholeStick && (picker.kind === 'new' || picker.mode === 'replace') ? {
            currentIndex,
            inheritedCount,
            allowCopy: actionCount < 128 || (currentIndex !== undefined && currentIndex >= inheritedCount),
            inputLabel: inputName,
            onPick: index => onUpdate(draft => {
              applyGameAction(draft, picker.kind === 'new' ? picker : picker.ref, index);
            }),
          } : undefined}
          occupiedPadOutputs={occupiedAnalogOutputs(
            picker.kind === 'existing' && picker.ref.kind === 'gamepad' ? picker.ref.index : undefined,
          )}
          allowCamera={picker.kind === 'new' || (picker.mode === 'replace' && chordParts(picker.input).length === 1)}
          capture={capture}
          onCaptureOutput={onCaptureOutput}
          onCancelCapture={onCancelCapture}
          onAssignEscape={onAssignEscape}
          onApplyOutput={(output, opts) => {
            onUpdate(draft => {
              if (picker.kind === 'new') {
                applyOutputToCommand(
                  draft,
                  {kind: 'new', input: picker.input, trigger: picker.trigger},
                  output,
                  opts,
                );
              } else {
                applyOutputToCommand(draft, picker.ref, output, opts);
              }
            });
          }}
          onApplyCamera={(selection: CameraSelection) => {
            onUpdate(draft => {
              applyCameraSelection(draft, picker.input, selection);
            });
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
