import {hasDelay} from '../mapping-triggers';
import {useContext, useEffect, useMemo, useRef, useState} from 'react';
import {actionUsers} from '../layers';
import {modifierOutputs} from '../keyboard';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {padOutputLabel} from '../trigger-output';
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
import {isTriton} from './steam-controller';
import {Dialog} from './Controls';
import {actionTemplates, type PresetAction} from './action-templates';
import {ChordModifiers, inputConflict, triggerNames} from './BindingFields';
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
  groupGameActions,
  isAutoNamed,
  patchCommand,
  type CameraSelection,
  type CommandRef,
} from './mapping-commands';
import {OutputPickerDialog} from './OutputPickerDialog';
import {PadInputCaptureContext, PadInputList, PadInputPicker, PadInputRow} from './PadInputPicker';
import {padChoices} from './binding-choices';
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

type SelectionRow = {key:string; name:string; input:string; output:string; protected:boolean};

function ActionSelection({rows, locked, close, remove}: {
  rows: SelectionRow[]; locked:boolean; close:()=>void; remove:(keys:Set<string>)=>void;
}) {
  const [selected,setSelected]=useState(new Set<string>());
  const [confirm,setConfirm]=useState(false);
  const available=rows.filter(row=>!row.protected);
  const all=available.length>0 && selected.size===available.length;
  const count=String(selected.size);
  return <Dialog title={confirm?t('确认删除这 {0} 条绑定？').replace('{0}',count):t('多选删除')}
    onClose={close} className={styles.selectionDialog}
    actions={<>
      <button type="button" className="ghost-btn" onClick={()=>confirm?setConfirm(false):close()}>{confirm?t('返回选择'):t('取消')}</button>
      <button type="button" className="danger-btn" disabled={locked||!selected.size}
        onClick={()=>confirm?remove(selected):setConfirm(true)}>{confirm?t('确认删除'):t('删除所选')}</button>
    </>}>
    {!confirm&&<div className={styles.toolbar}>
      <button type="button" className="secondary-btn" disabled={!available.length}
        onClick={()=>setSelected(new Set(all?[]:available.map(row=>row.key)))}>{all?t('取消选择'):t('全选可删除项')}</button>
      <span aria-live="polite">{t('已选 {0} 条绑定').replace('{0}',count)}</span>
    </div>}
    {rows.map(row=>{
      const checked=selected.has(row.key);
      if(confirm&&!checked)return null;
      return <label key={row.key} className={styles.selectionRow} data-selected={checked&&!confirm}>
        {!confirm&&<input type="checkbox" checked={checked} disabled={row.protected}
          onChange={()=>{
            const next=new Set(selected);
            if(checked)next.delete(row.key);else next.add(row.key);
            setSelected(next);
          }}/>}
        <span translate="no"><strong>{row.name}</strong> · {row.output}</span>
        <span translate="no">{row.input}</span>
        {row.protected&&<small>用于触发配置层，无法删除</small>}
      </label>;
    })}
  </Dialog>;
}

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
}: Props) {
  const layout = useControllerLayout(device);
  const split = (device?.touchpads ?? 0) >= 2;
  const padCapture = useContext(PadInputCaptureContext);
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
  const [selecting,setSelecting]=useState(false);

  useEffect(() => {
    if (!capture) setCapturingOutputTarget(null);
  }, [capture]);

  const virtual = profile.virtual_gamepad !== 'none';
  const gamepadOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const padButtonOutputs = gamepadOutputs.filter(control => control !== 'left_stick' && control !== 'right_stick');
  const gamepadBindings: GamepadBinding[] =
    profile.gamepad_bindings ?? gamepadOutputs.map(output => ({input: output, output}));
  const recordingQuickKey = capturingOutputTarget === 'quick' && capture?.kind === 'key' && capture.index === null;
  const recordingRowKey =
    capturingOutputTarget && capturingOutputTarget !== 'quick' && capture?.kind === 'key' && capture.index === null
      ? capturingOutputTarget
      : null;
  const canListenPadOutput = virtual && padButtonOutputs.length > 0 && !!padCapture?.available;
  const locked = blocked || (!!capture && !picker) || !!padCapture?.recording;

  const inputLabel = (parts: string[]) => parts.map(part => controllerInputLabel(part, layout, split, device)).join(' + ');
  const touches = (part: string) => physicalControl(part) === 'touchpad' || (split && part === 'misc2');
  const search = query.trim().toLowerCase();
  const matches = (...values: string[]) => !search || values.some(value => value.toLowerCase().includes(search));

  function rowOutput(value: Action) {
    const parts = chordParts(value.output);
    if (parts.length > 1 && parts.every(part => part.startsWith('pad:'))) {
      const labels = parts.map(part => padOutputLabel(part, control => gamepadControlLabel(control, profile.virtual_gamepad)));
      return t('虚拟手柄') + ' · ' + labels.join(value.cycle ? ' → ' : ' + ');
    }
    return actionOutputLabel(value.output, profile.virtual_gamepad, profile.layers, value.cycle);
  }

  const actionEntries = profile.actions
    .map((value, index) => ({value, index}))
    .filter(({value}) => !touchOnly || chordParts(value.input).some(touches));
  function matchesAction({value}: {value:Action}) {
    if(!search)return true;
    const parts = chordParts(value.input);
    const inText = parts.length ? inputLabel(parts) : t('待绑定手柄');
    const outText = rowOutput(value);
    const tag = triggerNames[value.trigger ?? 'down'];
    return matches(value.name, inText, value.input, outText, tag, t(tag));
  }
  const actionGroups = groupGameActions(actionEntries).filter(group => group.some(matchesAction));
  const unassignedActions = actionGroups.filter(group => !group[0].value.input.trim()).flat();
  const boundActions = actionGroups.filter(group => group[0].value.input.trim());
  const canSwap = boundActions.length > 1 || boundActions[0]?.length > 1;

  const customGamepadRows = virtual
    ? gamepadBindings
        .map((value, index) => ({value, index}))
        .filter(({value}) => {
          if (!gamepadOutputs.includes(value.output)) return false;
          const isDefaultPassthrough =
            value.input === value.output &&
            (isAnalogGamepadBinding(value) || (value.trigger ?? 'down') === 'down') &&
            !value.toggle &&
            !hasDelay(value) && value.turbo_ms == null &&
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
  const buttonGroups = useMemo(() => padChoices(inputs, [], split, layout), [split, layout]);
  function primaryChoices(parts: string[]) {
    if (parts.length <= 1) return buttonGroups;
    const modifiers = parts.slice(1);
    return padChoices(inputs, inputs.filter(key => modifiers.some(part => inputConflict(part, key))), split, layout);
  }

  function renderActionRow({value, index}: {value: Action; index: number}, grouped = false) {
    const parts = chordParts(value.input);
    const recordingInput = capture?.kind === 'pad' && capture.index === index;
    const inText = parts.length ? inputLabel(parts) : '';
    const outText = rowOutput(value);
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
                className={grouped ? styles.renameBinding : styles.actionName}
                translate="no"
                title={t('点击修改动作名称')}
                disabled={locked}
                onClick={() => {
                  setRenamingIndex(index);
                  setRenameText(value.name);
                }}
              >
                {grouped ? t('重命名') : value.name}
              </button>
            )}
            <div className={styles.badges}>
              {(grouped || trigger !== 'down') && <span className={styles.triggerBadge}>{triggerNames[trigger]}</span>}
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
                <span className={styles.outputText}>
                  {recordingThisRow
                    ? liveOutputPreview || (canListenPadOutput ? t('请按键盘 / 鼠标 / 手柄键…') : t('请按键盘或鼠标…'))
                    : outText || t('未设置输出')}
                </span>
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

          {/* The action recorder can capture a whole chord. Manual edits keep its modifiers. */}
          <div className={styles.padCell}>
            <PadInputRow recording={recordingInput}
              recordLabel={t('监听手柄输入：{0}').replace('{0}', value.name)}
              recordText={inText ? '监听替换' : '监听添加'}
              disabled={!recordingInput && (locked || !padCapture?.available)}
              onRecord={() => recordingInput ? onCancelCapture() : onCapture('pad', index)}>
              <PadInputList label={t('手柄按键') + ' · ' + value.name} parts={parts.slice(0, 1)}
                min={isChord ? 1 : 0} max={1} listen={false} disabled={locked}
                choices={() => primaryChoices(parts)} placeholder="点击绑手柄键"
                onChange={next => onUpdate(draft => patchCommand(draft, ref, {input: [...next, ...parts.slice(1)].join('+')}))}/>
            </PadInputRow>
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
                {inText && canSwap && (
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

        {(editingChord || expanded) && (
          <div className={styles.rowExtra}>
            {editingChord && parts.length >= 1 && (
              <ChordModifiers parts={parts} fixedInput={parts[0]} disabled={locked}
                split={split} layout={layout} actions={profile.actions} onCancel={() => setChordEditRow(null)}
                onChange={next => {
                  onUpdate(draft => patchCommand(draft, ref, {input: next.join('+')}));
                  if (next.length <= 1) setChordEditRow(null);
                }}/>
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

  const selectionRows:SelectionRow[]=selecting?[
    ...[...unassignedActions,...boundActions.flat()].filter(matchesAction).map(({index,value})=>({
      key:'action:'+index,name:value.name,output:rowOutput(value),
      input:(value.input.trim()?inputLabel(chordParts(value.input)):t('待绑定手柄'))+' · '+t(triggerNames[value.trigger??'down']),
      protected:!layerId&&actionUsers(baseProfile,value).length>0,
    })),
    ...customGamepadRows.map(({index,value})=>({
      key:'pad:'+index,name:t('虚拟手柄改键'),output:gamepadControlLabel(value.output,profile.virtual_gamepad),
      input:inputLabel(chordParts(value.input))+' · '+t(triggerNames[value.trigger??'down']),protected:false,
    })),
  ]:[];
  function removeSelected(keys:Set<string>) {
    if(locked)return;
    onUpdate(draft=>{
      if(selectionRows.some(row=>row.key.startsWith('action:')&&keys.has(row.key)))
        draft.actions=draft.actions.filter((_,i)=>!keys.has('action:'+i));
      if(selectionRows.some(row=>row.key.startsWith('pad:')&&keys.has(row.key)))
        draft.gamepad_bindings=(draft.gamepad_bindings??structuredClone(gamepadBindings)).filter((_,i)=>!keys.has('pad:'+i));
    });
    setSelecting(false);
    setExpandedRow(null);setChordEditRow(null);setRemoving(null);setRenamingIndex(null);setSwappingIndex(null);setConfirmResetInputs(false);
  }
  return (
    <section className={styles.container} aria-label="游戏动作" data-pad-zone="mapping-actions">
      {selecting&&<ActionSelection key={JSON.stringify([layerId,selectionRows,profile.actions,gamepadBindings])}
        rows={selectionRows} locked={locked} close={()=>setSelecting(false)} remove={removeSelected}/>}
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
          <button type="button" className="secondary-btn" disabled={locked||(!actionGroups.length&&!customGamepadRows.length)}
            onClick={()=>setSelecting(true)}>多选</button>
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
            分享键位图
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
        <div className={styles.quickPad}>
          <PadInputPicker label="手柄按键" placeholder="手柄键（可先留空）" clearable
            disabled={locked || !canAdd} value={draftInput} groups={buttonGroups} onChange={setDraftInput}/>
        </div>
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
          <span>动作输出</span>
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
          <div className={styles.rowList}>{unassignedActions.map(item => renderActionRow(item))}</div>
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
          <div className={styles.rowList}>
            {boundActions.map(group => {
              if (group.length === 1) return renderActionRow(group[0]);
              const {value, index} = group[0];
              const labels = [...new Set(group.map(item => inputLabel(chordParts(item.value.input))))];
              return <details className={styles.sharedAction} key={'group:' + index}>
                <summary className={styles.actionRow}>
                  <strong className={styles.actionName} translate="no">{value.name}</strong>
                  <span translate="no">
                    {rowOutput(value)}
                    {value.repeat_ms != null && ` · ${value.repeat_ms} ms`}
                  </span>
                  <span className={styles.boundInputs}>
                    {labels.map(label => <span key={label} translate="no">{label}</span>)}
                  </span>
                  <span className={styles.bindingCount}>{t('{0} 个绑定').replace('{0}', String(group.length))}</span>
                </summary>
                <p className={styles.bindingHint}>每行对应一个绑定。修改或删除只影响该行。</p>
                {group.map(item => renderActionRow(item, true))}
              </details>;
            })}
          </div>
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
                          <span className={styles.outputText}>
                            {recordingThisRow
                              ? liveOutputPreview || t('请按键盘或鼠标…')
                              : outText}
                          </span>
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

                    <div className={styles.padCell}>
                      {wholeStick ? <span className={styles.plainValue}>{inText}</span> :
                        <PadInputPicker label={t('手柄按键') + ' · ' + outText} disabled={locked}
                          value={parts[0]} groups={primaryChoices(parts)}
                          onChange={input => onUpdate(draft => patchCommand(draft, ref, {input: [input, ...parts.slice(1)].join('+')}))}/>}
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
                        <ChordModifiers parts={parts} fixedInput={parts[0]} disabled={locked}
                          split={split} layout={layout} actions={profile.actions} onCancel={() => setChordEditRow(null)}
                          onChange={next => {
                            onUpdate(draft => patchCommand(draft, ref, {input: next.join('+')}));
                            if (next.length <= 1) setChordEditRow(null);
                          }}/>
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
          allowContinuousTrigger={picker.kind !== 'quick'}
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
          profile={baseProfile}
          layerId={layerId}
          initialLayout={isTriton(device) ? 'steam' : layout}
          split={split}
          onClose={() => setSharingImage(false)}
        />
      )}
    </section>
  );
}
