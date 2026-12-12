import {useContext, useEffect, useId, useRef, useState} from 'react';
import {actionUsers} from '../layers';
import {modifierOutputs} from '../keyboard';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {t} from '../i18n';
import {
  chordParts,
  inputs,
  outputLabel,
  type Action,
  type Device,
  type GamepadBinding,
  type Profile,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import {ActionMapShareDialog} from './ActionMapShareDialog';
import {actionTemplates, type PresetAction} from './action-templates';
import {padChoices} from './binding-choices';
import {inputConflict, triggerNames} from './BindingFields';
import {CommandGearDrawer} from './CommandGearDrawer';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel} from './controller-layout';
import {physicalControl} from './controller-mapping-overview';
import {
  actionOutputLabel,
  gamepadControlLabel,
  virtualGamepadControls,
} from './GamepadBindingEditor';
import {
  applyCameraSelection,
  applyOutputToCommand,
  autoActionName,
  isAutoNamed,
  patchCommand,
  type CameraSelection,
  type CommandRef,
} from './mapping-commands';
import {OptionPicker} from './OptionPicker';
import {OutputPickerDialog} from './OutputPickerDialog';
import {PadInputCaptureContext} from './PadInputPicker';
import {StudioIcon} from './StudioIcon';
import type {Capture, CaptureKind} from './ActionMappings';
import styles from './GameActionsView.module.css';
import cmdStyles from './ControlCommandList.module.css';

type PickerState =
  | {kind: 'quick'}
  | {
      kind: 'row';
      ref: CommandRef;
      title: string;
      input: string;
      currentOutput: string;
      currentCycle: boolean;
      currentRepeatMs: number | null;
      currentAnalog: boolean;
      mode: 'replace' | 'add_sub';
    };

type Props = {
  profile: Profile;
  baseProfile: Profile;
  layerId: string;
  layerName?: string;
  device?: Device | null;
  blocked: boolean;
  canAdd: boolean;
  canFillGamepad: boolean;
  capture: Capture | null;
  touchOnly: boolean;
  onClearTouch: () => void;
  onCapture: (kind: CaptureKind, index: number) => void;
  onCaptureOutput: (onOutput: (output: string) => void, padOutputs?: string[]) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
  onBatch: (floating?: boolean) => void;
  onFillGamepad: () => void;
  onOpenController?: () => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  onEdit: (index: number | null, preset?: Partial<Action>, previousPad?: number) => void;
  onEditGamepad: (value: GamepadBinding, index: number) => void;
};

export function GameActionsView({
  profile,
  baseProfile,
  layerId,
  layerName,
  device,
  blocked,
  canAdd,
  canFillGamepad,
  capture,
  touchOnly,
  onClearTouch,
  onCapture,
  onCaptureOutput,
  onCancelCapture,
  onAssignEscape,
  onBatch,
  onFillGamepad,
  onOpenController,
  onUpdate,
}: Props) {
  const layout = useControllerLayout(device);
  const split = (device?.touchpads ?? 0) >= 2;
  const padCapture = useContext(PadInputCaptureContext);
  const quickPadId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateTab, setTemplateTab] = useState(actionTemplates[0].id);
  const [draftName, setDraftName] = useState('');
  const [draftOutput, setDraftOutput] = useState('');
  const [draftCycle, setDraftCycle] = useState(false);
  const [draftRepeatMs, setDraftRepeatMs] = useState<number | null>(null);
  const [draftInput, setDraftInput] = useState('');
  const [capturingOutputTarget, setCapturingOutputTarget] = useState<'quick' | string | null>(null);
  const [renamingIndex, setRenamingIndex] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [swappingIndex, setSwappingIndex] = useState<number | null>(null);
  const [confirmResetInputs, setConfirmResetInputs] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [chordEditRow, setChordEditRow] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [sharingImage, setSharingImage] = useState(false);

  useEffect(() => {
    if (!capture) setCapturingOutputTarget(null);
  }, [capture]);

  const virtual = profile.virtual_gamepad !== 'none';
  const gamepadOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const padButtonOutputs = gamepadOutputs.filter(control => control !== 'left_stick' && control !== 'right_stick');
  const gamepadBindings: GamepadBinding[] =
    profile.gamepad_bindings ?? gamepadOutputs.map(output => ({input: output, output}));
  const recordingQuickPad = padCapture?.recording?.controlId === quickPadId;
  const recordingQuickKey = capturingOutputTarget === 'quick' && capture?.kind === 'key' && capture.index === null;
  const recordingRowKey =
    capturingOutputTarget && capturingOutputTarget !== 'quick' && capture?.kind === 'key' && capture.index === null
      ? capturingOutputTarget
      : null;
  const canListenPadOutput = virtual && padButtonOutputs.length > 0 && !!padCapture?.available;
  const locked = blocked || (!!capture && !picker) || !!padCapture?.recording;

  const inputLabel = (parts: string[]) => parts.map(part => controllerInputLabel(part, layout, split)).join(' + ');
  const touches = (part: string) => physicalControl(part) === 'touchpad' || (split && part === 'misc2');
  const search = query.trim().toLowerCase();
  const matches = (...values: string[]) => !search || values.some(value => value.toLowerCase().includes(search));

  const actionEntries = profile.actions
    .map((value, index) => ({value, index}))
    .filter(({value}) => {
      const parts = chordParts(value.input);
      if (touchOnly && !parts.some(touches)) return false;
      const inText = parts.length ? inputLabel(parts) : t('待绑定手柄');
      const outText = actionOutputLabel(value.output, profile.virtual_gamepad, profile.layers, value.cycle);
      const tag = triggerNames[value.trigger ?? 'down'];
      return matches(value.name, inText, value.input, outText, tag, t(tag));
    });

  const unassignedActions = actionEntries.filter(item => !item.value.input.trim());
  const boundActions = actionEntries.filter(item => !!item.value.input.trim());

  const customGamepadRows = virtual
    ? gamepadBindings
        .map((value, index) => ({value, index}))
        .filter(({value}) => {
          if (!gamepadOutputs.includes(value.output)) return false;
          const isDefaultPassthrough =
            value.input === value.output &&
            (isAnalogGamepadBinding(value) || (value.trigger ?? 'down') === 'down') &&
            !value.toggle &&
            value.turbo_ms == null &&
            !value.allow_simultaneous;
          if (isDefaultPassthrough) return false;
          const parts = chordParts(value.input);
          if (touchOnly && !parts.some(touches)) return false;
          const inText = inputLabel(parts);
          const outText = gamepadControlLabel(value.output, profile.virtual_gamepad);
          return matches(t('虚拟手柄改键'), inText, value.input, outText);
        })
    : [];

  const occupiedAnalogOutputs = (excludePadIndex?: number) =>
    gamepadBindings
      .filter((b, i) => i !== excludePadIndex && (padLayout.sticks.includes(b.output) || isAnalogGamepadBinding(b)))
      .map(b => b.output);

  function submitQuickAdd() {
    if (locked || !canAdd) return;
    const output = draftOutput.trim();
    const name = draftName.trim() || (output ? autoActionName(output, profile.virtual_gamepad, profile.layers, draftCycle) : '');
    if (!name || !output) return;
    onUpdate(draft => {
      draft.actions.push({
        name,
        input: draftInput,
        output,
        trigger: 'down',
        threshold: 0.5,
        cycle: draftCycle || undefined,
        repeat_ms: draftRepeatMs,
      });
    });
    setDraftName('');
    setDraftOutput('');
    setDraftCycle(false);
    setDraftRepeatMs(null);
    setDraftInput('');
    nameInputRef.current?.focus();
  }

  function startQuickOutputCapture() {
    if (recordingQuickKey) {
      setCapturingOutputTarget(null);
      onCancelCapture();
      return;
    }
    if (locked) return;
    setCapturingOutputTarget('quick');
    onCaptureOutput(
      output => {
        setDraftOutput(output);
        setDraftCycle(false);
        setCapturingOutputTarget(null);
      },
      virtual && padButtonOutputs.length ? padButtonOutputs : undefined,
    );
  }

  function startRowOutputCapture(rowKey: string, ref: CommandRef) {
    if (recordingRowKey === rowKey) {
      setCapturingOutputTarget(null);
      onCancelCapture();
      return;
    }
    if (locked) return;
    setCapturingOutputTarget(rowKey);
    onCaptureOutput(
      output => {
        onUpdate(draft => {
          applyOutputToCommand(draft, ref, output);
        });
        setCapturingOutputTarget(null);
      },
      virtual && padButtonOutputs.length ? padButtonOutputs : undefined,
    );
  }

  function startQuickPadCapture() {
    if (!padCapture) return;
    if (recordingQuickPad) {
      padCapture.cancel(quickPadId);
      return;
    }
    if (locked || !padCapture.available) return;
    padCapture.start({
      controlId: quickPadId,
      allowedInputs: inputs,
      onGamepadInput: input => setDraftInput(input),
    });
  }

  function startGamepadRowInputCapture(index: number) {
    if (!padCapture || !padCapture.available || locked) return;
    const binding = gamepadBindings[index];
    if (!binding || padLayout.sticks.includes(binding.output)) return;
    padCapture.start({
      controlId: 'gamepad-row:' + index,
      allowedInputs: inputs,
      onGamepadInput: nextInput => {
        onUpdate(draft => {
          patchCommand(draft, {kind: 'gamepad', index}, {input: nextInput});
        });
      },
    });
  }

  function addPreset(item: PresetAction) {
    if (locked || !canAdd) return;
    const localized = t(item.name);
    if (profile.actions.some(a => a.name.trim() === localized || a.name.trim() === item.name)) return;
    onUpdate(draft => {
      draft.actions.push({
        name: localized,
        input: '',
        output: item.output,
        trigger: 'down',
        threshold: 0.5,
      });
    });
  }

  function addAllPresets(items: readonly PresetAction[]) {
    if (locked || !canAdd) return;
    onUpdate(draft => {
      for (const item of items) {
        if (draft.actions.length >= 128) break;
        const localized = t(item.name);
        if (draft.actions.some(a => a.name.trim() === localized || a.name.trim() === item.name)) continue;
        draft.actions.push({
          name: localized,
          input: '',
          output: item.output,
          trigger: 'down',
          threshold: 0.5,
        });
      }
    });
  }

  function commitRename(index: number) {
    const next = renameText.trim();
    if (profile.actions[index]) {
      onUpdate(draft => {
        patchCommand(draft, {kind: 'action', index}, {name: next});
      });
    }
    setRenamingIndex(null);
  }

  const activeTemplate = actionTemplates.find(group => group.id === templateTab) ?? actionTemplates[0];
  const swappingAction =
    swappingIndex !== null && profile.actions[swappingIndex] && profile.actions[swappingIndex].input.trim()
      ? {index: swappingIndex, action: profile.actions[swappingIndex]}
      : null;

  function swapInputs(firstIndex: number, secondIndex: number) {
    if (firstIndex === secondIndex) {
      setSwappingIndex(null);
      return;
    }
    onUpdate(draft => {
      const a = draft.actions[firstIndex];
      const b = draft.actions[secondIndex];
      if (!a || !b) return;
      const temp = a.input;
      a.input = b.input;
      b.input = temp;
    });
    setSwappingIndex(null);
  }

  function clearAllPadInputs() {
    onUpdate(draft => {
      for (const action of draft.actions) {
        if (!layerId && actionUsers(baseProfile, action).length) continue;
        action.input = '';
      }
    });
    setSwappingIndex(null);
    setConfirmResetInputs(false);
  }

  const liveOutputPreview =
    capture?.kind === 'key' && capture.preview?.length
      ? actionOutputLabel(capture.preview.join('+'), profile.virtual_gamepad, profile.layers)
      : '';
  const quickPadPreview =
    recordingQuickPad && padCapture?.recording?.preview?.length
      ? inputLabel(padCapture.recording.preview)
      : '';

  function renderActionRow({value, index}: {value: Action; index: number}) {
    const parts = chordParts(value.input);
    const inText = parts.length ? inputLabel(parts) : '';
    const outputParts = chordParts(value.output);
    const outText = actionOutputLabel(value.output, profile.virtual_gamepad, profile.layers, value.cycle);
    const trigger = value.trigger ?? 'down';
    const usedBy = layerId ? '' : actionUsers(baseProfile, value).map(item => item.name).join(' / ');
    const isRenaming = renamingIndex === index;
    const isSwapping = swappingAction?.index === index;
    const rowKey = 'binding:' + index;
    const ref: CommandRef = {kind: 'action', index};
    const expanded = expandedRow === rowKey;
    const isChord = parts.length > 1;
    const editingChord = chordEditRow === rowKey || isChord;
    const recordingThisRow = recordingRowKey === rowKey;
    const blockedChordInputs = inputs.filter(
      candidate => parts.includes(candidate) || parts.some(part => inputConflict(part, candidate)),
    );
    const customName = !isAutoNamed(value, profile.virtual_gamepad, profile.layers) ? value.name.trim() : '';

    return (
      <div
        key={rowKey}
        className={styles.rowCard}
        data-expanded={expanded || undefined}
        data-swapping={isSwapping || undefined}
      >
        <div className={styles.actionRow} data-unassigned={!inText || undefined}>
          {/* 1. Action Name (hero column) */}
          <div className={styles.nameCell}>
            {isRenaming ? (
              <input
                autoFocus
                className={styles.renameInput}
                aria-label="修改动作名称"
                value={renameText}
                onChange={e => setRenameText(e.currentTarget.value)}
                onBlur={() => commitRename(index)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename(index);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setRenamingIndex(null);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className={styles.nameBtn}
                translate="no"
                title={t('点击修改动作名称')}
                disabled={locked}
                onClick={() => {
                  setRenamingIndex(index);
                  setRenameText(value.name);
                }}
              >
                {value.name}
              </button>
            )}
            <div className={styles.badges}>
              {trigger !== 'down' && <span className={styles.triggerBadge}>{triggerNames[trigger]}</span>}
              {isChord && <span className={styles.badge}>组合键</span>}
              {value.cycle && <span className={styles.badge}>按次循环</span>}
              {value.turbo_ms != null && <span className={styles.badge}>连发</span>}
              {value.toggle && <span className={styles.badge}>输出保持</span>}
              {value.allow_simultaneous && <span className={styles.badge}>叠加生效</span>}
              {usedBy && <span className={styles.badge}>{t('触发层 · {0}').replace('{0}', usedBy)}</span>}
            </div>
            {usedBy && removing === rowKey && (
              <small className={styles.warnText} role="status">
                {t('请先在管理配置层中更换「{0}」的触发条件。').replace('{0}', usedBy)}
              </small>
            )}
          </div>

          {/* 2. Gamepad Input */}
          <div className={styles.padCell}>
            <button
              type="button"
              className={inText ? styles.padPill : styles.padUnassigned}
              disabled={locked}
              aria-label={'录入手柄 ' + value.name}
              onClick={() => onCapture('pad', index)}
            >
              {inText || '点击绑手柄键'}
            </button>
          </div>

          {/* 3. Output Picker Pill + 1-click live record */}
          <div className={styles.keyCell}>
            <div className={styles.outputAnchor}>
              <button
                type="button"
                className={styles.keyPill}
                disabled={locked}
                aria-label={t('选择输出') + ' ' + value.name}
                title={outText || t('选择输出')}
                onClick={() =>
                  setPicker({
                    kind: 'row',
                    ref,
                    title: `${value.name} · ${t(triggerNames[trigger])}`,
                    input: value.input,
                    currentOutput: value.output,
                    currentCycle: !!value.cycle,
                    currentRepeatMs: value.repeat_ms ?? null,
                    currentAnalog: false,
                    mode: 'replace',
                  })
                }
              >
                <kbd>
                  {recordingThisRow
                    ? liveOutputPreview || (canListenPadOutput ? t('请按键盘 / 鼠标 / 手柄键…') : t('请按键盘或鼠标…'))
                    : outText || t('未设置输出')}
                </kbd>
                {!recordingThisRow && value.repeat_ms != null && <small> · {value.repeat_ms} ms</small>}
              </button>
              <button
                type="button"
                className={cmdStyles.iconBtn}
                data-cancel-capture
                aria-pressed={recordingThisRow}
                aria-label={recordingThisRow ? t('取消录入') : t('按一下键鼠录入')}
                title={canListenPadOutput ? t('点击直接按键盘、鼠标或手柄键录入') : t('点击录入键盘 / 鼠标输出')}
                disabled={!recordingThisRow && locked}
                onClick={() => startRowOutputCapture(rowKey, ref)}
              >
                <StudioIcon name="keybinds" size={15} />
              </button>
            </div>
          </div>

          {/* 4. Operations: Swap + Inline Gear + Delete */}
          <div className={styles.opsCell}>
            {removing === rowKey ? (
              <>
                {!usedBy && (
                  <button
                    type="button"
                    className={styles.dangerTextBtn}
                    disabled={locked}
                    onClick={() => {
                      onUpdate(draft => {
                        draft.actions.splice(index, 1);
                      });
                      onCancelCapture();
                      setRemoving(null);
                      if (expanded) setExpandedRow(null);
                    }}
                  >
                    确认删除
                  </button>
                )}
                <button type="button" className="ghost-btn" onClick={() => setRemoving(null)}>
                  取消
                </button>
              </>
            ) : swappingAction && inText ? (
              isSwapping ? (
                <button type="button" className="ghost-btn" onClick={() => setSwappingIndex(null)}>
                  取消互换
                </button>
              ) : (
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={locked}
                  onClick={() => swapInputs(swappingAction.index, index)}
                >
                  与它互换
                </button>
              )
            ) : (
              <>
                {inText && boundActions.length >= 2 && (
                  <button
                    type="button"
                    className="ghost-btn"
                    disabled={locked}
                    title={t('与其他动作互换手柄按键，保留游戏键位不变')}
                    onClick={() => setSwappingIndex(index)}
                  >
                    换键
                  </button>
                )}
                <button
                  type="button"
                  className={cmdStyles.iconBtn}
                  aria-label={t('指令设置') + ' ' + value.name}
                  title={t('指令设置')}
                  aria-expanded={expanded}
                  disabled={locked}
                  onClick={() => setExpandedRow(current => (current === rowKey ? null : rowKey))}
                >
                  <StudioIcon name="settings" size={15} />
                </button>
                <button
                  type="button"
                  className={`${cmdStyles.iconBtn} ${cmdStyles.deleteIconBtn}`}
                  disabled={locked}
                  aria-label={'删除 ' + value.name}
                  title={t('删除')}
                  onClick={() => setRemoving(rowKey)}
                >
                  <StudioIcon name="close" size={15} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Inline chord bar, sub-outputs, or Gear Settings Drawer */}
        {(editingChord || outputParts.length > 1 || expanded) && (
          <div className={styles.rowExtra}>
            {editingChord && parts.length >= 1 && (
              <div className={cmdStyles.chordBar}>
                <span>{t('组合修饰键')}:</span>
                {parts.slice(1).map(part => (
                  <button
                    key={part}
                    type="button"
                    className={cmdStyles.chordChip}
                    disabled={locked}
                    onClick={() => {
                      const next = parts.filter(p => p !== part);
                      onUpdate(draft => patchCommand(draft, ref, {input: next.join('+')}));
                      if (next.length <= 1) setChordEditRow(null);
                    }}
                  >
                    <span>+ {controllerInputLabel(part, layout, split)}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
                {parts.length < 4 && (
                  <div className={cmdStyles.chordPickerWrap}>
                    <OptionPicker
                      label="添加修饰键"
                      placeholder={parts.length > 1 ? '+ 添加修饰键' : '选择要同时按住的键…'}
                      value={null}
                      groups={padChoices(inputs, blockedChordInputs, split, layout, profile.actions)}
                      onChange={nextKey =>
                        onUpdate(draft => patchCommand(draft, ref, {input: [...parts, nextKey].join('+')}))
                      }
                    />
                  </div>
                )}
                {parts.length <= 1 && (
                  <button type="button" className="ghost-btn" onClick={() => setChordEditRow(null)}>
                    取消
                  </button>
                )}
              </div>
            )}

            {outputParts.length > 1 && (
              <div className={cmdStyles.subOutputs}>
                <span className={cmdStyles.subOutputLabel}>{value.cycle ? t('循环') : t('同时输出')}:</span>
                {outputParts.map((part, step) => (
                  <button
                    key={part}
                    type="button"
                    className={cmdStyles.subChip}
                    disabled={locked}
                    onClick={() => {
                      const remaining = outputParts.filter(p => p !== part);
                      if (!remaining.length) return;
                      onUpdate(draft =>
                        applyOutputToCommand(draft, ref, remaining.join('+'), {
                          cycle: !!value.cycle && remaining.length >= 2,
                        }),
                      );
                    }}
                  >
                    {value.cycle && <b>{step + 1}.</b>}
                    <span>{actionOutputLabel(part, profile.virtual_gamepad, profile.layers)}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            )}

            {expanded && (
              <CommandGearDrawer
                profile={profile}
                refTarget={ref}
                actionValue={value}
                gamepadValue={null}
                outputToken={value.output}
                outputText={outText}
                customName={customName}
                analogPad={false}
                locked={locked}
                showNameField={false}
                showTriggerSelector
                onUpdate={onUpdate}
                onAddSubCommand={() =>
                  setPicker({
                    kind: 'row',
                    ref,
                    title: `${value.name} · ${t(triggerNames[trigger])}`,
                    input: value.input,
                    currentOutput: value.output,
                    currentCycle: false,
                    currentRepeatMs: value.repeat_ms ?? null,
                    currentAnalog: false,
                    mode: 'add_sub',
                  })
                }
                onStartChord={() => setChordEditRow(rowKey)}
                onEditCycle={() =>
                  setPicker({
                    kind: 'row',
                    ref,
                    title: `${value.name} · ${t(triggerNames[trigger])}`,
                    input: value.input,
                    currentOutput: value.output,
                    currentCycle: true,
                    currentRepeatMs: value.repeat_ms ?? null,
                    currentAnalog: false,
                    mode: 'replace',
                  })
                }
              />
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <section className={styles.container} aria-label="游戏动作" data-pad-zone="mapping-actions">
      {/* Top concise toolbar */}
      <div className={styles.toolbar}>
        <input
          type="search"
          className={styles.search}
          aria-label="搜索动作"
          placeholder="搜索动作名或按键…"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <div className={styles.tools}>
          {touchOnly && (
            <button type="button" className="ghost-btn" onClick={onClearTouch}>
              清除触控筛选
            </button>
          )}
          <button
            type="button"
            className="primary-btn"
            disabled={locked}
            onClick={() => setSharingImage(true)}
          >
            分享分布图
          </button>
          <button
            type="button"
            className="secondary-btn"
            aria-expanded={showTemplates}
            disabled={locked || !canAdd}
            onClick={() => setShowTemplates(v => !v)}
          >
            常用模板
          </button>
          <button type="button" className="secondary-btn" disabled={locked} onClick={() => onBatch(true)}>
            悬浮窗录入
          </button>
          <button
            type="button"
            className="secondary-btn"
            disabled={locked || !profile.actions.length}
            onClick={() => onBatch()}
          >
            批量填键
          </button>
          {virtual && canFillGamepad && !touchOnly && (
            <button type="button" className="secondary-btn" disabled={locked} onClick={onFillGamepad}>
              填入标准布局
            </button>
          )}
        </div>
      </div>

      {/* Collapsible preset template tray */}
      {showTemplates && (
        <div className={styles.templateTray}>
          <div className={styles.templateHeader}>
            <div className={styles.templateTabs} role="tablist" aria-label="常用动作模板分类">
              {actionTemplates.map(group => (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={templateTab === group.id}
                  onClick={() => setTemplateTab(group.id)}
                >
                  {group.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="secondary-btn"
              disabled={locked || !canAdd}
              onClick={() => addAllPresets(activeTemplate.items)}
            >
              一键全部加入
            </button>
          </div>
          <div className={styles.templateChips}>
            {activeTemplate.items.map(item => {
              const localized = t(item.name);
              const exists = profile.actions.some(a => a.name.trim() === localized || a.name.trim() === item.name);
              return (
                <button
                  key={item.name}
                  type="button"
                  className={styles.templateChip}
                  disabled={locked || !canAdd || exists}
                  onClick={() => addPreset(item)}
                >
                  <span>{item.name}</span>
                  <kbd>{outputLabel(item.output)}</kbd>
                  {exists && <span className={styles.checkMark} aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Always-available inline Quick-Add bar */}
      <form
        className={styles.quickAdd}
        onSubmit={event => {
          event.preventDefault();
          submitQuickAdd();
        }}
      >
        <input
          ref={nameInputRef}
          type="text"
          className={styles.quickName}
          aria-label="快速添加动作名称"
          placeholder="输入动作名（如：换弹、跳跃）…"
          maxLength={60}
          disabled={locked || !canAdd}
          value={draftName}
          onChange={e => setDraftName(e.currentTarget.value)}
        />
        <div className={styles.quickOutputAnchor}>
          <button
            type="button"
            className={styles.quickCaptureBtn}
            disabled={locked || !canAdd}
            onClick={() => setPicker({kind: 'quick'})}
          >
            <span>
              {recordingQuickKey
                ? liveOutputPreview || (canListenPadOutput ? '请按键盘 / 鼠标 / 手柄键…' : '请按键盘或鼠标…')
                : draftOutput
                  ? actionOutputLabel(draftOutput, profile.virtual_gamepad, profile.layers, draftCycle)
                  : '选择输出'}
            </span>
          </button>
          <button
            type="button"
            className={styles.quickMenuBtn}
            data-cancel-capture
            aria-pressed={recordingQuickKey}
            aria-label={recordingQuickKey ? t('取消录入') : t('按一下键鼠录入')}
            title={canListenPadOutput ? t('点击直接按键盘、鼠标或手柄键录入') : t('点击录入键盘 / 鼠标输出')}
            disabled={(!recordingQuickKey && (blocked || !!capture || !!padCapture?.recording)) || !canAdd}
            onClick={startQuickOutputCapture}
          >
            <StudioIcon name="keybinds" size={15} />
          </button>
        </div>
        {recordingQuickKey && (
          <button
            type="button"
            className="secondary-btn"
            data-cancel-capture
            disabled={(capture?.preview ?? []).filter(v => modifierOutputs.includes(v)).length >= 4}
            onClick={() => {
              onAssignEscape();
              setCapturingOutputTarget(null);
            }}
          >
            映射 Esc
          </button>
        )}
        <button
          type="button"
          className={styles.quickCaptureBtn}
          data-cancel-capture
          aria-pressed={recordingQuickPad}
          disabled={(!recordingQuickPad && (locked || !padCapture?.available)) || !canAdd}
          title={padCapture?.available ? t('可选：录入手柄触发按键') : t('连接手柄后可直接录入，也可先留空')}
          onClick={startQuickPadCapture}
        >
          {recordingQuickPad
            ? quickPadPreview || '请按手柄键…'
            : draftInput
              ? inputLabel(chordParts(draftInput))
              : '手柄键（可先留空）'}
        </button>
        <button type="submit" className="primary-btn" disabled={locked || !canAdd || !draftOutput}>
          ＋ 添加
        </button>
      </form>

      {/* Active row inline capture status */}
      {(capture?.index != null || recordingRowKey !== null) && capture && !picker && (
        <div className={styles.captureBanner} role="status">
          <span>
            {capture.kind === 'key'
              ? canListenPadOutput
                ? '直接按键盘、鼠标、滚轮或手柄按键，松开即可完成录入。'
                : '按下组合键或鼠标按钮，松开完成；也可滚动滚轮。'
              : '按住手柄按键或摇杆方向，松开完成。'}
            {!!capture.preview?.length && (
              <strong>
                {' '}
                {capture.kind === 'key'
                  ? actionOutputLabel(capture.preview.join('+'), profile.virtual_gamepad, profile.layers)
                  : inputLabel(capture.preview)}
              </strong>
            )}
          </span>
          <div className={styles.captureBtns}>
            {capture.kind === 'key' && (
              <button
                type="button"
                className="secondary-btn"
                data-cancel-capture
                disabled={(capture.preview ?? []).filter(value => modifierOutputs.includes(value)).length >= 4}
                onClick={onAssignEscape}
              >
                映射 Esc
              </button>
            )}
            <button type="button" className="secondary-btn" data-cancel-capture onClick={onCancelCapture}>
              取消录入
            </button>
          </div>
        </div>
      )}

      {/* Swap banner */}
      {swappingAction && (
        <div className={styles.captureBanner} role="status">
          <span>
            {t('正在为「{0}」互换手柄按键 — 点击另一个已绑定动作右侧的「与它互换」即可。').replace(
              '{0}',
              `${swappingAction.action.name} (${inputLabel(chordParts(swappingAction.action.input))})`,
            )}
          </span>
          <button type="button" className="secondary-btn" onClick={() => setSwappingIndex(null)}>
            取消
          </button>
        </div>
      )}

      {/* List column headers */}
      {(unassignedActions.length > 0 || boundActions.length > 0 || customGamepadRows.length > 0) && (
        <div className={styles.listHeader} aria-hidden="true">
          <span>动作名称</span>
          <span>手柄按键</span>
          <span>动作输出</span>
          <span>操作</span>
        </div>
      )}

      {/* Unassigned actions highlighted at top */}
      {unassignedActions.length > 0 && (
        <div className={styles.groupBlock} data-pending="true">
          <div className={styles.groupTitle}>
            <strong>待绑定手柄</strong>
            <span className={styles.groupCount}>{unassignedActions.length}</span>
            <small>拿起手柄按顺序连按一遍，或去手柄图点选分配</small>
            <div className={styles.groupActions}>
              <button type="button" className="primary-btn" disabled={locked} onClick={() => onBatch()}>
                {t('拿起手柄连续绑定（{0} 项）').replace('{0}', String(unassignedActions.length))}
              </button>
              {onOpenController && (
                <button type="button" className="secondary-btn" disabled={locked} onClick={onOpenController}>
                  去手柄图点选分配
                </button>
              )}
            </div>
          </div>
          <div className={styles.rowList}>{unassignedActions.map(renderActionRow)}</div>
        </div>
      )}

      {/* Bound game actions */}
      {boundActions.length > 0 && (
        <div className={styles.groupBlock}>
          <div className={styles.groupTitle}>
            <strong>已绑定动作</strong>
            <span className={styles.groupCount}>{boundActions.length}</span>
            <div className={styles.groupActions}>
              {confirmResetInputs ? (
                <>
                  <small className={styles.resetHint}>保留全部动作与游戏键位，仅清空手柄按键</small>
                  <button
                    type="button"
                    className={styles.dangerTextBtn}
                    disabled={locked}
                    onClick={clearAllPadInputs}
                  >
                    确认清空手柄键
                  </button>
                  <button type="button" className="ghost-btn" onClick={() => setConfirmResetInputs(false)}>
                    取消
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={locked}
                  title={t('清空全部手柄按键以便重新排布，保留游戏动作与键盘键位')}
                  onClick={() => setConfirmResetInputs(true)}
                >
                  重排手柄布局
                </button>
              )}
            </div>
          </div>
          <div className={styles.rowList}>{boundActions.map(renderActionRow)}</div>
        </div>
      )}

      {/* Custom non-passthrough virtual gamepad remaps */}
      {customGamepadRows.length > 0 && (
        <div className={styles.groupBlock}>
          <div className={styles.groupTitle}>
            <strong>自定义手柄改键</strong>
            <span className={styles.groupCount}>{customGamepadRows.length}</span>
          </div>
          <div className={styles.rowList}>
            {customGamepadRows.map(({value, index}) => {
              const rowKey = 'gamepad:' + index;
              const ref: CommandRef = {kind: 'gamepad', index};
              const parts = chordParts(value.input);
              const inText = inputLabel(parts);
              const outText = gamepadControlLabel(value.output, profile.virtual_gamepad);
              const analogPad = isAnalogGamepadBinding(value);
              const trigger = value.trigger ?? 'down';
              const expanded = expandedRow === rowKey;
              const isChord = parts.length > 1;
              const editingChord = chordEditRow === rowKey || isChord;
              const wholeStick = padLayout.sticks.includes(value.output);
              const recordingThisRow = recordingRowKey === rowKey;
              const blockedChordInputs = inputs.filter(
                candidate => parts.includes(candidate) || parts.some(part => inputConflict(part, candidate)),
              );

              return (
                <div key={rowKey} className={styles.rowCard} data-expanded={expanded || undefined}>
                  <div className={styles.actionRow}>
                    <div className={styles.nameCell}>
                      <span className={styles.plainValue}>虚拟手柄改键</span>
                      <div className={styles.badges}>
                        {!analogPad && trigger !== 'down' && <span className={styles.triggerBadge}>{triggerNames[trigger]}</span>}
                        {analogPad && <span className={styles.badge}>模拟直通</span>}
                        {value.turbo_ms != null && <span className={styles.badge}>连发</span>}
                        {value.toggle && <span className={styles.badge}>输出保持</span>}
                        {value.allow_simultaneous && <span className={styles.badge}>叠加生效</span>}
                      </div>
                    </div>

                    <div className={styles.padCell}>
                      <button
                        type="button"
                        className={styles.padPill}
                        disabled={locked || wholeStick || !padCapture?.available}
                        title={!wholeStick && padCapture?.available ? t('点击录入手柄按键') : undefined}
                        onClick={() => startGamepadRowInputCapture(index)}
                      >
                        {inText}
                      </button>
                    </div>

                    <div className={styles.keyCell}>
                      <div className={styles.outputAnchor}>
                        <button
                          type="button"
                          className={styles.keyPill}
                          disabled={locked}
                          onClick={() =>
                            setPicker({
                              kind: 'row',
                              ref,
                              title: `${inText} · ${analogPad ? t('模拟直通') : t(triggerNames[trigger])}`,
                              input: value.input,
                              currentOutput: 'pad:' + value.output,
                              currentCycle: false,
                              currentRepeatMs: null,
                              currentAnalog: analogPad,
                              mode: 'replace',
                            })
                          }
                        >
                          <kbd>
                            {recordingThisRow
                              ? liveOutputPreview || t('请按键盘或鼠标…')
                              : outText}
                          </kbd>
                        </button>
                        {!wholeStick && (
                          <button
                            type="button"
                            className={cmdStyles.iconBtn}
                            data-cancel-capture
                            aria-pressed={recordingThisRow}
                            aria-label={recordingThisRow ? t('取消录入') : t('按一下键鼠录入')}
                            disabled={!recordingThisRow && locked}
                            onClick={() => startRowOutputCapture(rowKey, ref)}
                          >
                            <StudioIcon name="keybinds" size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className={styles.opsCell}>
                      {removing === rowKey ? (
                        <>
                          <button
                            type="button"
                            className={styles.dangerTextBtn}
                            disabled={locked}
                            onClick={() => {
                              onUpdate(draft => {
                                (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(index, 1);
                              });
                              setRemoving(null);
                              if (expanded) setExpandedRow(null);
                            }}
                          >
                            确认删除
                          </button>
                          <button type="button" className="ghost-btn" onClick={() => setRemoving(null)}>
                            取消
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={cmdStyles.iconBtn}
                            aria-label={t('指令设置')}
                            title={t('指令设置')}
                            aria-expanded={expanded}
                            disabled={locked}
                            onClick={() => setExpandedRow(current => (current === rowKey ? null : rowKey))}
                          >
                            <StudioIcon name="settings" size={15} />
                          </button>
                          <button
                            type="button"
                            className={`${cmdStyles.iconBtn} ${cmdStyles.deleteIconBtn}`}
                            aria-label={t('移除此指令')}
                            title={t('删除')}
                            disabled={locked}
                            onClick={() => setRemoving(rowKey)}
                          >
                            <StudioIcon name="close" size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {(editingChord || expanded) && (
                    <div className={styles.rowExtra}>
                      {editingChord && !wholeStick && (
                        <div className={cmdStyles.chordBar}>
                          <span>{t('组合修饰键')}:</span>
                          {parts.slice(1).map(part => (
                            <button
                              key={part}
                              type="button"
                              className={cmdStyles.chordChip}
                              disabled={locked}
                              onClick={() => {
                                const next = parts.filter(p => p !== part);
                                onUpdate(draft => patchCommand(draft, ref, {input: next.join('+')}));
                                if (next.length <= 1) setChordEditRow(null);
                              }}
                            >
                              <span>+ {controllerInputLabel(part, layout, split)}</span>
                              <span aria-hidden="true">×</span>
                            </button>
                          ))}
                          {parts.length < 4 && (
                            <div className={cmdStyles.chordPickerWrap}>
                              <OptionPicker
                                label="添加修饰键"
                                placeholder={parts.length > 1 ? '+ 添加修饰键' : '选择要同时按住的键…'}
                                value={null}
                                groups={padChoices(inputs, blockedChordInputs, split, layout, profile.actions)}
                                onChange={nextKey =>
                                  onUpdate(draft => patchCommand(draft, ref, {input: [...parts, nextKey].join('+')}))
                                }
                              />
                            </div>
                          )}
                          {parts.length <= 1 && (
                            <button type="button" className="ghost-btn" onClick={() => setChordEditRow(null)}>
                              取消
                            </button>
                          )}
                        </div>
                      )}

                      {expanded && (
                        <CommandGearDrawer
                          profile={profile}
                          refTarget={ref}
                          actionValue={null}
                          gamepadValue={value}
                          outputToken={'pad:' + value.output}
                          outputText={outText}
                          customName=""
                          analogPad={analogPad}
                          wholeStick={wholeStick}
                          locked={locked}
                          showNameField
                          showTriggerSelector
                          onUpdate={onUpdate}
                          onAddSubCommand={() =>
                            setPicker({
                              kind: 'row',
                              ref,
                              title: `${inText} · ${t(triggerNames[trigger])}`,
                              input: value.input,
                              currentOutput: 'pad:' + value.output,
                              currentCycle: false,
                              currentRepeatMs: null,
                              currentAnalog: false,
                              mode: 'add_sub',
                            })
                          }
                          onStartChord={() => setChordEditRow(rowKey)}
                          onEditCycle={() =>
                            setPicker({
                              kind: 'row',
                              ref,
                              title: `${inText} · ${t(triggerNames[trigger])}`,
                              input: value.input,
                              currentOutput: 'pad:' + value.output,
                              currentCycle: true,
                              currentRepeatMs: null,
                              currentAnalog: false,
                              mode: 'replace',
                            })
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Clean empty state */}
      {!unassignedActions.length && !boundActions.length && !customGamepadRows.length && (
        <div className={styles.empty}>
          {search ? (
            <p>没有匹配的动作。</p>
          ) : touchOnly ? (
            <p>还没有触摸板动作，可直接在上方快速添加。</p>
          ) : (
            <>
              <strong>还没有自定义游戏动作</strong>
              <p>先列出游戏里的动作与键位，再分配到手柄上；日后调整布局或换手柄时不用重新记键位。</p>
              <div className={styles.emptyActions}>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={locked || !canAdd}
                  onClick={() => setShowTemplates(true)}
                >
                  套用常用游戏模板
                </button>
                <button type="button" className="secondary-btn" disabled={locked} onClick={() => onBatch(true)}>
                  悬浮窗对照游戏录入
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Unified Output Picker Dialog for Quick-Add and all rows */}
      {picker && (
        <OutputPickerDialog
          title={
            picker.kind === 'quick'
              ? draftName.trim() || t('新动作')
              : picker.title
          }
          input={picker.kind === 'quick' ? draftInput : picker.input}
          profile={profile}
          currentOutput={picker.kind === 'quick' ? draftOutput : picker.currentOutput}
          currentCycle={picker.kind === 'quick' ? draftCycle : picker.currentCycle}
          currentRepeatMs={picker.kind === 'quick' ? draftRepeatMs : picker.currentRepeatMs}
          currentContinuousAnalog={picker.kind === 'quick' ? false : picker.currentAnalog}
          mode={picker.kind === 'quick' ? 'replace' : picker.mode}
          occupiedPadOutputs={
            picker.kind === 'row' && picker.ref.kind === 'gamepad'
              ? occupiedAnalogOutputs(picker.ref.index)
              : occupiedAnalogOutputs()
          }
          allowCamera={
            picker.kind === 'row' &&
            picker.mode === 'replace' &&
            chordParts(picker.input).length === 1
          }
          capture={capture}
          onCaptureOutput={onCaptureOutput}
          onCancelCapture={onCancelCapture}
          onAssignEscape={onAssignEscape}
          onApplyOutput={(output, opts) => {
            if (picker.kind === 'quick') {
              setDraftOutput(output);
              setDraftCycle(opts.cycle);
              setDraftRepeatMs(opts.repeat_ms);
              return;
            }
            onUpdate(draft => {
              applyOutputToCommand(draft, picker.ref, output, opts);
            });
          }}
          onApplyCamera={(selection: CameraSelection) => {
            if (picker.kind !== 'row' || !picker.input) return;
            onUpdate(draft => {
              applyCameraSelection(draft, picker.input, selection);
            });
          }}
          onClose={() => setPicker(null)}
        />
      )}

      {sharingImage && (
        <ActionMapShareDialog
          profile={profile}
          layerName={layerName}
          initialLayout={layout}
          split={split}
          onClose={() => setSharingImage(false)}
        />
      )}
    </section>
  );
}
