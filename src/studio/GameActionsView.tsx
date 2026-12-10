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
import {actionTemplates, type PresetAction} from './action-templates';
import {triggerNames} from './BindingFields';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel} from './controller-layout';
import {physicalControl} from './controller-mapping-overview';
import {
  actionOutputLabel,
  gamepadControlLabel,
  virtualGamepadControls,
} from './GamepadBindingEditor';
import {PadInputCaptureContext} from './PadInputPicker';
import type {Capture, CaptureKind} from './ActionMappings';
import styles from './GameActionsView.module.css';

type Props = {
  profile: Profile;
  baseProfile: Profile;
  layerId: string;
  device?: Device | null;
  blocked: boolean;
  canAdd: boolean;
  canFillGamepad: boolean;
  capture: Capture | null;
  touchOnly: boolean;
  onClearTouch: () => void;
  onCapture: (kind: CaptureKind, index: number) => void;
  onCaptureOutput: (onOutput: (output: string) => void) => void;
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
  onEdit,
  onEditGamepad,
}: Props) {
  const layout = useControllerLayout(device);
  const split = (device?.touchpads ?? 0) >= 2;
  const padCapture = useContext(PadInputCaptureContext);
  const quickPadId = useId();
  const quickPadOutId = useId();
  const rowPadOutPrefix = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateTab, setTemplateTab] = useState(actionTemplates[0].id);
  const [draftName, setDraftName] = useState('');
  const [draftOutput, setDraftOutput] = useState('');
  const [draftInput, setDraftInput] = useState('');
  const [quickCapturingKey, setQuickCapturingKey] = useState(false);
  const [renamingIndex, setRenamingIndex] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [swappingIndex, setSwappingIndex] = useState<number | null>(null);
  const [confirmResetInputs, setConfirmResetInputs] = useState(false);
  const [openOutputMenu, setOpenOutputMenu] = useState<'quick' | number | null>(null);
  const popoverHostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openOutputMenu === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (popoverHostRef.current && !popoverHostRef.current.contains(event.target as Node)) {
        setOpenOutputMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenOutputMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openOutputMenu]);

  const virtual = profile.virtual_gamepad !== 'none';
  const gamepadOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const padButtonOutputs = gamepadOutputs.filter(control => control !== 'left_stick' && control !== 'right_stick');
  const gamepadBindings: GamepadBinding[] = profile.gamepad_bindings ?? gamepadOutputs.map(output => ({input: output, output}));
  const recordingQuickPad = padCapture?.recording?.controlId === quickPadId;
  const recordingQuickPadOut = padCapture?.recording?.controlId === quickPadOutId;
  const recordingQuickKey = quickCapturingKey && capture?.kind === 'key' && capture.index === null;
  const locked = blocked || !!capture || !!padCapture?.recording;

  const inputLabel = (parts: string[]) => parts.map(part => controllerInputLabel(part, layout, split)).join(' + ');
  const touches = (part: string) => physicalControl(part) === 'touchpad' || (split && part === 'misc2');
  const search = query.trim().toLowerCase();
  const matches = (...values: string[]) => !search || values.some(value => value.toLowerCase().includes(search));

  // Split profile actions into unassigned (pending controller button) and bound.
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

  // Custom virtual gamepad bindings (skip default 1:1 passthrough so they don't clutter Game Actions).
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

  function submitQuickAdd() {
    if (locked || !canAdd) return;
    const output = draftOutput.trim();
    const name = draftName.trim() || (output ? actionOutputLabel(output, profile.virtual_gamepad, profile.layers) : '');
    if (!name || !output) return;
    onUpdate(draft => {
      draft.actions.push({
        name,
        input: draftInput,
        output,
        trigger: 'down',
        threshold: 0.5,
      });
    });
    setDraftName('');
    setDraftOutput('');
    setDraftInput('');
    nameInputRef.current?.focus();
  }

  function startQuickOutputCapture() {
    if (recordingQuickKey) {
      setQuickCapturingKey(false);
      onCancelCapture();
      return;
    }
    if (locked) return;
    setQuickCapturingKey(true);
    onCaptureOutput(output => {
      setDraftOutput(output);
      setQuickCapturingKey(false);
    });
  }

  function startQuickPadOutputCapture() {
    if (!padCapture || !padButtonOutputs.length) return;
    if (recordingQuickPadOut) {
      padCapture.cancel(quickPadOutId);
      return;
    }
    if (locked || !padCapture.available) return;
    padCapture.start({
      controlId: quickPadOutId,
      allowedInputs: padButtonOutputs,
      onGamepadInput: pin => setDraftOutput('pad:' + pin),
    });
  }

  function setRowPadOutput(index: number, pin: string) {
    if (!pin) return;
    onUpdate(draft => {
      const action = draft.actions[index];
      if (!action) return;
      action.output = 'pad:' + pin;
      action.cycle = false;
      action.repeat_ms = null;
    });
  }

  function startRowPadOutputCapture(index: number) {
    if (!padCapture || !padButtonOutputs.length) return;
    const controlId = `${rowPadOutPrefix}:${index}`;
    if (padCapture.recording?.controlId === controlId) {
      padCapture.cancel(controlId);
      return;
    }
    if (locked || !padCapture.available) return;
    padCapture.start({
      controlId,
      allowedInputs: padButtonOutputs,
      onGamepadInput: pin => setRowPadOutput(index, pin),
    });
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
    if (next && profile.actions[index] && profile.actions[index].name !== next) {
      onUpdate(draft => {
        if (draft.actions[index]) draft.actions[index].name = next;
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

  const quickKeyPreview = recordingQuickKey && capture?.preview?.length ? outputLabel(capture.preview.join('+')) : '';
  const quickPadPreview = recordingQuickPad && padCapture?.recording?.preview?.length
    ? inputLabel(padCapture.recording.preview)
    : '';

  function renderOutputPopover(currentOutput: string, onRecordKey: () => void, onRecordPad: () => void, onPickPad: (pin: string) => void) {
    const currentPad = currentOutput.startsWith('pad:') && !currentOutput.includes('+') ? currentOutput.slice(4) : '';
    return (
      <div className={styles.outputPopover} role="dialog" aria-label="选择游戏键位或手柄输出">
        <div className={styles.popoverRecordRow}>
          <button
            type="button"
            className="secondary-btn"
            data-cancel-capture
            onClick={() => {
              setOpenOutputMenu(null);
              onRecordKey();
            }}
          >
            录键盘 / 鼠标
          </button>
          {padCapture?.available && (
            <button
              type="button"
              className="secondary-btn"
              data-cancel-capture
              onClick={() => {
                setOpenOutputMenu(null);
                onRecordPad();
              }}
            >
              按手柄录入
            </button>
          )}
        </div>
        <div className={styles.popoverLabel}>虚拟手柄按键</div>
        <div className={styles.popoverPadGrid}>
          {padButtonOutputs.map(control => (
            <button
              key={control}
              type="button"
              className={styles.popoverPadChip}
              aria-pressed={currentPad === control}
              onClick={() => {
                onPickPad(control);
                setOpenOutputMenu(null);
              }}
            >
              {gamepadControlLabel(control, profile.virtual_gamepad)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  function renderActionRow({value, index}: {value: Action; index: number}) {
    const parts = chordParts(value.input);
    const inText = parts.length ? inputLabel(parts) : '';
    const outText = actionOutputLabel(value.output, profile.virtual_gamepad, profile.layers, value.cycle);
    const trigger = value.trigger ?? 'down';
    const usedBy = layerId ? '' : actionUsers(baseProfile, value).map(item => item.name).join(' / ');
    const isRenaming = renamingIndex === index;
    const isSwapping = swappingAction?.index === index;
    const rowKey = 'binding:' + index;

    return (
      <div
        key={rowKey}
        className={styles.actionRow}
        data-unassigned={!inText || undefined}
        data-swapping={isSwapping || undefined}
      >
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

        <div className={styles.keyCell} ref={openOutputMenu === index ? popoverHostRef : undefined}>
          {(() => {
            const rowPadOutId = `${rowPadOutPrefix}:${index}`;
            const recordingRowPadOut = padCapture?.recording?.controlId === rowPadOutId;
            const hasPadChoices = virtual && padButtonOutputs.length > 0;
            const menuOpen = openOutputMenu === index;
            return (
              <div className={styles.outputAnchor}>
                <button
                  type="button"
                  className={styles.keyPill}
                  data-cancel-capture
                  aria-pressed={recordingRowPadOut || undefined}
                  aria-expanded={hasPadChoices ? menuOpen : undefined}
                  disabled={!recordingRowPadOut && locked}
                  aria-label={'录入输出 ' + value.name}
                  title={hasPadChoices ? t('点击录键鼠或选虚拟手柄输出') : t('点击录入键盘 / 鼠标输出')}
                  onClick={() => {
                    if (recordingRowPadOut) {
                      padCapture?.cancel(rowPadOutId);
                      return;
                    }
                    if (!hasPadChoices) {
                      onCapture('key', index);
                    } else {
                      setOpenOutputMenu(current => (current === index ? null : index));
                    }
                  }}
                >
                  <kbd>{recordingRowPadOut ? t('请按手柄键…') : outText || t('未设置输出')}</kbd>
                  {!recordingRowPadOut && value.repeat_ms != null && <small> · {value.repeat_ms} ms</small>}
                  {hasPadChoices && !recordingRowPadOut && <span className={styles.pillCaret} aria-hidden="true">▾</span>}
                </button>
                {hasPadChoices && menuOpen &&
                  renderOutputPopover(
                    value.output,
                    () => onCapture('key', index),
                    () => startRowPadOutputCapture(index),
                    pin => setRowPadOutput(index, pin),
                  )}
              </div>
            );
          })()}
        </div>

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
          {inText && trigger !== 'down' && (
            <span className={styles.triggerBadge}>{triggerNames[trigger]}</span>
          )}
        </div>

        <div className={styles.opsCell}>
          {removing === rowKey ? (
            <>
              {!usedBy && (
                <button
                  type="button"
                  className={styles.dangerTextBtn}
                  disabled={locked}
                  onClick={() => {
                    onUpdate(draft => { draft.actions.splice(index, 1); });
                    onCancelCapture();
                    setRemoving(null);
                  }}
                >
                  确认删除
                </button>
              )}
              <button type="button" className="ghost-btn" onClick={() => setRemoving(null)}>取消</button>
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
              <button type="button" className="ghost-btn" disabled={locked} onClick={() => onEdit(index)}>
                高级
              </button>
              <button
                type="button"
                className={styles.dangerTextBtn}
                disabled={locked}
                aria-label={'删除 ' + value.name}
                onClick={() => setRemoving(rowKey)}
              >
                删除
              </button>
            </>
          )}
        </div>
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
        <div className={styles.quickOutputAnchor} ref={openOutputMenu === 'quick' ? popoverHostRef : undefined}>
          <button
            type="button"
            className={styles.quickCaptureBtn}
            data-cancel-capture
            aria-pressed={recordingQuickKey || recordingQuickPadOut}
            aria-expanded={virtual && padButtonOutputs.length > 0 ? openOutputMenu === 'quick' : undefined}
            disabled={
              (!recordingQuickKey && !recordingQuickPadOut && (blocked || !!capture || !!padCapture?.recording)) || !canAdd
            }
            onClick={() => {
              if (recordingQuickKey) {
                startQuickOutputCapture();
                return;
              }
              if (recordingQuickPadOut) {
                startQuickPadOutputCapture();
                return;
              }
              if (!virtual || !padButtonOutputs.length) {
                startQuickOutputCapture();
              } else {
                setOpenOutputMenu(current => (current === 'quick' ? null : 'quick'));
              }
            }}
          >
            <span>
              {recordingQuickKey
                ? quickKeyPreview || '请按键盘或鼠标…'
                : recordingQuickPadOut
                  ? '请按手柄键…'
                  : draftOutput
                    ? actionOutputLabel(draftOutput, profile.virtual_gamepad, profile.layers)
                    : '点击录游戏键位'}
            </span>
            {virtual && padButtonOutputs.length > 0 && !recordingQuickKey && !recordingQuickPadOut && (
              <span className={styles.pillCaret} aria-hidden="true">▾</span>
            )}
          </button>
          {virtual && padButtonOutputs.length > 0 && openOutputMenu === 'quick' &&
            renderOutputPopover(
              draftOutput,
              startQuickOutputCapture,
              startQuickPadOutputCapture,
              pin => setDraftOutput('pad:' + pin),
            )}
        </div>
        {recordingQuickKey && (
          <button
            type="button"
            className="secondary-btn"
            data-cancel-capture
            disabled={(capture?.preview ?? []).filter(v => modifierOutputs.includes(v)).length >= 4}
            onClick={() => {
              onAssignEscape();
              setQuickCapturingKey(false);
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
        <button
          type="submit"
          className="primary-btn"
          disabled={locked || !canAdd || !draftOutput}
        >
          ＋ 添加
        </button>
      </form>

      {/* Active row inline capture status */}
      {capture?.index != null && (
        <div className={styles.captureBanner} role="status">
          <span>
            {capture.kind === 'key'
              ? '按下组合键或鼠标按钮，松开完成；也可滚动滚轮。'
              : '按住手柄按键或摇杆方向，松开完成。'}
            {!!capture.preview?.length && (
              <strong>
                {' '}
                {capture.kind === 'key' ? outputLabel(capture.preview.join('+')) : inputLabel(capture.preview)}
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
      {(unassignedActions.length > 0 || boundActions.length > 0) && (
        <div className={styles.listHeader} aria-hidden="true">
          <span>游戏动作（点击改名）</span>
          <span>游戏键位 / 输出</span>
          <span>手柄按键</span>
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
              <button
                type="button"
                className="primary-btn"
                disabled={locked}
                onClick={() => onBatch()}
              >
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

      {/* Custom non-passthrough virtual gamepad remaps (if any) */}
      {customGamepadRows.length > 0 && (
        <div className={styles.groupBlock}>
          <div className={styles.groupTitle}>
            <strong>自定义手柄改键</strong>
            <span className={styles.groupCount}>{customGamepadRows.length}</span>
          </div>
          <div className={styles.rowList}>
            {customGamepadRows.map(({value, index}) => {
              const rowKey = 'gamepad:' + index;
              const inText = inputLabel(chordParts(value.input));
              const outText = gamepadControlLabel(value.output, profile.virtual_gamepad);
              return (
                <div key={rowKey} className={styles.actionRow}>
                  <div className={styles.nameCell}>
                    <button
                      type="button"
                      className={styles.nameBtn}
                      disabled={locked}
                      onClick={() => onEditGamepad(value, index)}
                    >
                      虚拟手柄改键
                    </button>
                    <div className={styles.badges}>
                      {value.turbo_ms != null && <span className={styles.badge}>连发</span>}
                      {value.toggle && <span className={styles.badge}>输出保持</span>}
                      {value.allow_simultaneous && <span className={styles.badge}>叠加生效</span>}
                    </div>
                  </div>
                  <div className={styles.keyCell}>
                    <button type="button" className={styles.keyPill} disabled={locked} onClick={() => onEditGamepad(value, index)}>
                      <kbd>{outText}</kbd>
                    </button>
                  </div>
                  <div className={styles.padCell}>
                    <button type="button" className={styles.padPill} disabled={locked} onClick={() => onEditGamepad(value, index)}>
                      {inText}
                    </button>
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
                          }}
                        >
                          确认删除
                        </button>
                        <button type="button" className="ghost-btn" onClick={() => setRemoving(null)}>取消</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="ghost-btn" disabled={locked} onClick={() => onEditGamepad(value, index)}>
                          设置
                        </button>
                        <button type="button" className={styles.dangerTextBtn} disabled={locked} onClick={() => setRemoving(rowKey)}>
                          删除
                        </button>
                      </>
                    )}
                  </div>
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
    </section>
  );
}
