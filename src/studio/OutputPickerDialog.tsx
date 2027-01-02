import {useEffect, useMemo, useRef, useState} from 'react';
import {t} from '../i18n';
import {sameOutput, triggerOutput} from '../trigger-output';
import {TriggerOutputFields} from './TriggerOutputFields';
import {keyboardKeys, modifierOutputs} from '../keyboard';
import {isSensorOutput} from '../sensor-passthrough';
import {
  chordParts,
  layerOps,
  mouseOutputs,
  outputLabel,
  wheelOutputs,
  type AimOutput,
  type Profile,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import type {Capture} from './ActionMappings';
import {outputChoices} from './binding-choices';
import {Dialog, Range, Toggle} from './Controls';
import {actionOutputLabel, gamepadControlLabel, virtualGamepadControls} from './GamepadBindingEditor';
import {
  cameraBindingsForInput,
  groupGameActions,
  type CameraCommandKind,
  type CameraSelection,
} from './mapping-commands';
import {OptionPicker} from './OptionPicker';
import styles from './OutputPickerDialog.module.css';

export type OutputPickerTab = 'keyboard' | 'mouse' | 'pad' | 'layer' | 'camera' | 'actions';

type GameActionPicker = {
  currentIndex?: number;
  inheritedCount: number;
  allowCopy: boolean;
  inputLabel: (input: string) => string;
  onPick: (index: number) => void;
};

function GameActionChoices({profile, picker, query, onClose}: {
  profile: Profile;
  picker: GameActionPicker;
  query: string;
  onClose: () => void;
}) {
  const search = query.trim().toLowerCase();
  const entries = profile.actions.map((value, index) => ({value, index})).filter(({value, index}) =>
    value.output.trim() && !value.output.includes('layer:') &&
    // An inherited pending row cannot be consumed from the current layer.
    (index >= picker.inheritedCount || value.input.trim()));
  const rows = groupGameActions(entries).flatMap(bindings => {
    const {value: action, index} = bindings[0];
    const output = actionOutputLabel(action.output, profile.virtual_gamepad, profile.layers, action.cycle);
    const inputs = [...new Set(bindings.map(({value}) => value.input.trim()).filter(Boolean))];
    const labels = [...new Set(inputs.map(picker.inputLabel))];
    if (search && ![action.name, output, action.output, ...labels, ...inputs].some(s => s.toLowerCase().includes(search))) return [];
    const current = bindings.some(binding => binding.index === picker.currentIndex);
    return [{index, name: action.name, inputs: labels, output, repeat: action.repeat_ms, current}];
  });
  return <>
    <p className={styles.hint}>{picker.currentIndex === undefined
      ? t('选择动作即可绑定到当前按键。已绑定的按键会保留，每个按键可单独设置。')
      : t('点击替换当前动作的名称和输出，保留手柄输入和触发方式。原按键上的其他动作不变。')}</p>
    {!rows.length && <p role="status" className={styles.hint}>
      {search ? t('没有匹配的游戏动作') : t('还没有可用动作。请先在「游戏动作」中添加动作并设置输出。')}
    </p>}
    {[false, true].map(bound => {
      const group = rows.filter(row => (row.inputs.length > 0) === bound);
      if (!group.length) return null;
      return <div key={String(bound)} className={styles.sectionBlock}>
        <strong className={styles.sectionTitle}>
          {bound ? t('已绑定动作') : t('待绑定手柄')} · {group.length}
        </strong>
        {bound && !picker.allowCopy && <small>{t('每个配置最多支持 128 个动作')}</small>}
        <div className={`${styles.cardGrid} ${styles.actionGrid}`}>
          {group.map(row => {
            const current = row.current;
            return <button type="button" key={row.index} className={styles.choiceCard}
              aria-pressed={current} disabled={bound && !picker.allowCopy}
              onClick={() => { if (!current) picker.onPick(row.index); onClose(); }}>
              <strong className={styles.actionName}><span translate="no">{row.name}</span>
                {current && <small>{t('当前动作')}</small>}
              </strong>
              <span className={styles.actionOutput} translate="no">{row.output}{row.repeat != null && ` · ${row.repeat} ms`}</span>
              {bound && <small className={styles.actionInputs}>
                {row.inputs.map(label => <span key={label} translate="no">{label}</span>)}
              </small>}
            </button>;
          })}
        </div>
      </div>;
    })}
  </>;
}

const primaryModifiers = ['key:CTRL', 'key:ALT', 'key:SHIFT'];
const keyboardRows = [
  ['ESC', ...keyboardKeys.filter(key => key.group === 'function' && Number(key.name.slice(1)) <= 12).map(key => key.name)],
  ['GRAVE', ...'1234567890', 'MINUS', 'EQUALS', 'BACKSPACE'],
  ['TAB', ...'QWERTYUIOP', 'LEFTBRACKET', 'RIGHTBRACKET', 'BACKSLASH'],
  ['CAPSLOCK', ...'ASDFGHJKL', 'SEMICOLON', 'APOSTROPHE', 'ENTER'],
  [...'ZXCVBNM', 'COMMA', 'PERIOD', 'SLASH'],
  ['SPACE', 'LEFT', 'UP', 'DOWN', 'RIGHT', 'DELETE'],
];
const keyText = (key: string) =>
  ({UP: '↑', DOWN: '↓', LEFT: '←', RIGHT: '→', BACKSPACE: '⌫', ENTER: '↵', DELETE: 'Del', CAPSLOCK: 'Caps'}[key] ??
    outputLabel('key:' + key));

const isMouseOutput = (value: string) => mouseOutputs.includes(value) || wheelOutputs.includes(value);

type KeyboardSection = 'main' | 'extended' | 'numpad';
const sectionForOutput = (value: string): KeyboardSection => {
  const parts = chordParts(value);
  const key =
    keyboardKeys.find(k => parts.includes('key:' + k.name) && !k.modifier) ??
    keyboardKeys.find(k => parts.includes('key:' + k.name));
  return key?.group === 'numpad'
    ? 'numpad'
    : key?.group === 'navigation' ||
        (key?.group === 'modifier' && !primaryModifiers.includes('key:' + key.name)) ||
        (key?.group === 'function' && Number(key.name.slice(1)) > 12)
      ? 'extended'
      : 'main';
};

function defaultTabFor(output: string, virtual: boolean): OutputPickerTab {
  if (output.includes('layer:')) return 'layer';
  if (output.startsWith('pad:')) return 'pad';
  if (chordParts(output).some(isMouseOutput)) return 'mouse';
  if (!output && virtual) return 'pad';
  return 'keyboard';
}

export type OutputPickerDialogProps = {
  pulseOnly?: boolean;
  title: string;
  input: string;
  profile: Profile;
  currentOutput: string;
  currentCycle?: boolean;
  currentRepeatMs?: number | null;
  currentContinuousAnalog?: boolean;
  allowContinuousTrigger?: boolean;
  mode?: 'replace' | 'add_sub';
  initialTab?: OutputPickerTab;
  occupiedPadOutputs?: string[];
  allowCamera?: boolean;
  gameActions?: GameActionPicker;
  capture: Capture | null;
  onCaptureOutput: (onOutput: (output: string) => void) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
  onApplyOutput: (
    output: string,
    options: {cycle: boolean; repeat_ms: number | null; continuousAnalog?: boolean},
  ) => void;
  onApplyCamera?: (selection: CameraSelection) => void;
  onClose: () => void;
};

export function OutputPickerDialog({
  pulseOnly = false,
  title,
  input,
  profile,
  currentOutput,
  currentCycle = false,
  currentRepeatMs = null,
  currentContinuousAnalog = false,
  allowContinuousTrigger = true,
  mode = 'replace',
  initialTab,
  occupiedPadOutputs = [],
  allowCamera = false,
  gameActions,
  capture,
  onCaptureOutput,
  onCancelCapture,
  onAssignEscape,
  onApplyOutput,
  onApplyCamera,
  onClose,
}: OutputPickerDialogProps) {
  const target = profile.virtual_gamepad;
  const virtual = target !== 'none';
  const padButtons = useMemo(() => virtualGamepadControls(target), [target]);
  const isPs = target === 'dualshock_4' || target === 'dualsense';
  const passthrough = isSensorOutput(profile.gyro.output);
  const inputParts = chordParts(input);
  const singlePin = inputParts.length === 1 ? inputParts[0] : '';
  const wholeStickInput = padLayout.sticks.includes(input);

  const [selected, setSelected] = useState<string[]>(() => chordParts(currentOutput));
  const [outputMode, setOutputMode] = useState<'one' | 'multi' | 'cycle'>(() =>
    currentCycle ? 'cycle' : mode === 'add_sub' || chordParts(currentOutput).length > 1 ? 'multi' : 'one',
  );
  const [repeatMs, setRepeatMs] = useState<number | null>(currentRepeatMs);
  const [continuousAnalog, setContinuousAnalog] = useState<boolean>(currentContinuousAnalog);
  const [tab, setTab] = useState<OutputPickerTab>(() => initialTab ?? defaultTabFor(currentOutput, virtual));
  const [actionQuery, setActionQuery] = useState('');
  const [keyboardSection, setKeyboardSection] = useState<KeyboardSection>(() => sectionForOutput(currentOutput));
  const [layerOp, setLayerOp] = useState<string>(
    () => chordParts(currentOutput).find(part => part.startsWith('layer:'))?.split(':')[1] ?? 'hold',
  );
  const [turnDegrees, setTurnDegrees] = useState(180);
  const [turnDuration, setTurnDuration] = useState(100);
  const [turnOutput, setTurnOutput] = useState<AimOutput>(() =>
    virtual && profile.gyro.output === 'right_stick' ? 'right_stick' : 'mouse',
  );

  const recordingKey = capture?.kind === 'key';
  const prevCapture = useRef(capture?.kind);
  useEffect(() => {
    prevCapture.current = capture?.kind;
  }, [capture?.kind]);

  const activeCameraBindings = useMemo(
    () => (singlePin ? cameraBindingsForInput(profile, singlePin) : []),
    [profile, singlePin],
  );
  const hasCameraKind = (kind: CameraCommandKind) => activeCameraBindings.some(item => item.kind === kind);

  const singleTrigger = selected.length === 1 ? triggerOutput(selected[0]) : undefined;
  const triggerPair = allowContinuousTrigger && !!singleTrigger && padLayout.triggers.includes(input) && outputMode === 'one';
  const occupiedTrigger = !!singleTrigger && occupiedPadOutputs.includes(singleTrigger.control);
  const analogTrigger = triggerPair && continuousAnalog && !occupiedTrigger;
  const hasWheel = selected.some(part => wheelOutputs.includes(part));

  const nextPartsFor = (value: string): string[] => {
    if (value.startsWith('pad:') && padLayout.sticks.includes(value.slice(4))) return [value];
    if (outputMode === 'one') return [value];
    if (selected.some(part => sameOutput(part, value))) return selected.filter(part => !sameOutput(part, value));
    return [...selected.filter(part => !wheelOutputs.includes(value) || !wheelOutputs.includes(part)), value];
  };

  function commitOutput(parts: string[], nextCycle = outputMode === 'cycle', nextRepeat = repeatMs, nextAnalog = analogTrigger) {
    if (!parts.length) return;
    if (nextCycle && (parts.length < 2 || parts.some(p => p.startsWith('layer:')))) return;
    const wheelPresent = parts.some(part => wheelOutputs.includes(part));
    onApplyOutput(parts.join('+'), {
      cycle: nextCycle,
      repeat_ms: wheelPresent ? nextRepeat : null,
      continuousAnalog: nextAnalog,
    });
    onClose();
  }

  function handlePick(value: string) {
    const next = nextPartsFor(value);
    if (next.length > 4) return;
    const pickedWheel = wheelOutputs.includes(value);
    const pickedTrigger = triggerOutput(value);
    if (pickedTrigger && occupiedPadOutputs.includes(pickedTrigger.control)) setContinuousAnalog(false);
    setSelected(next);
    if (!next.some(part => wheelOutputs.includes(part))) {
      setRepeatMs(null);
    }
    // Single-click instant apply unless user is building multi/cycle or configuring wheel/trigger analog toggle
    if (outputMode === 'one' && !pickedWheel && !pickedTrigger) {
      commitOutput(next, false, null, value.startsWith('pad:') && padLayout.sticks.includes(value.slice(4)));
    }
  }

  function startCapture() {
    if (recordingKey) {
      onCancelCapture();
      return;
    }
    onCaptureOutput(recorded => {
      const recParts = chordParts(recorded);
      if (!recParts.length) return;
      if (outputMode === 'one') {
        const hasRecordedWheel = recParts.some(part => wheelOutputs.includes(part));
        setSelected(recParts);
        if (!hasRecordedWheel) {
          commitOutput(recParts, false, null, false);
        } else {
          setTab('mouse');
        }
      } else {
        const merged = [...selected];
        for (const part of recParts) {
          if (merged.includes(part)) continue;
          if (wheelOutputs.includes(part)) {
            const idx = merged.findIndex(item => wheelOutputs.includes(item));
            if (idx >= 0) merged.splice(idx, 1);
          }
          if (merged.length < 4) merged.push(part);
        }
        setSelected(merged);
      }
    });
  }

  function handleCamera(selection: CameraSelection) {
    if (!onApplyCamera) return;
    onApplyCamera(selection);
    onClose();
  }

  const canConfirm =
    tab !== 'actions' &&
    selected.length > 0 &&
    selected.length <= 4 &&
    (outputMode !== 'cycle' || (selected.length >= 2 && !selected.some(p => p.startsWith('layer:'))));

  const faceLabels = isPs
    ? {north: '△', west: '□', east: '○', south: '✕'}
    : {north: 'Y', west: 'X', east: 'B', south: 'A'};

  const padBtnProps = (control: string) => {
    const token = 'pad:' + control;
    const isStick = padLayout.sticks.includes(control);
    const unavailable =
      !padButtons.includes(control) ||
      (isStick && (!wholeStickInput || outputMode === 'cycle')) ||
      (isStick && occupiedPadOutputs.includes(control)) ||
      nextPartsFor(token).length > 4;
    return {
      'aria-pressed': selected.some(part => sameOutput(part, token)),
      disabled: unavailable || recordingKey,
      title: isStick && occupiedPadOutputs.includes(control)
        ? t('同一个虚拟摇杆或扳机只能绑定一条模拟量映射')
        : gamepadControlLabel(control, target),
      onClick: () => handlePick(token),
    };
  };

  const tabs: {id: OutputPickerTab; label: string; disabled?: boolean}[] = [
    {id: 'keyboard', label: '键盘'},
    {id: 'mouse', label: '鼠标'},
    {id: 'pad', label: '手柄', disabled: !virtual},
    ...(gameActions ? [{id: 'actions' as const, label: '游戏动作'}] : []),
    ...(!pulseOnly ? [{id: 'layer' as const, label: '配置层', disabled: outputMode === 'cycle'}] : []),
    ...(allowCamera && onApplyCamera ? [{id: 'camera' as const, label: '体感与视角', disabled: !singlePin || wholeStickInput}] : []),
  ];

  const capturePreviewText = recordingKey && capture?.preview?.length ? outputLabel(capture.preview.join('+')) : '';

  return (
    <Dialog
      title={t('为「{0}」选择输出').replace('{0}', title)}
      className={styles.dialog}
      onClose={() => {
        if (recordingKey) onCancelCapture();
        onClose();
      }}
      onSubmit={() => {
        if (canConfirm && !recordingKey) commitOutput(selected);
      }}
      actions={
        <>
          <button
            type="button"
            className="secondary-btn"
            data-cancel-capture
            onClick={() => {
              if (recordingKey) onCancelCapture();
              onClose();
            }}
          >
            取消
          </button>
          {tab !== 'actions' && <button type="submit" className="primary-btn" disabled={recordingKey || !canConfirm}>
            完成
          </button>}
        </>
      }
    >
      {tab === 'actions' ? <div className={styles.headerContext}>
        <input type="search" className={styles.actionSearch} value={actionQuery}
          aria-label={t('搜索游戏动作、按键或输出')} placeholder={t('搜索游戏动作、按键或输出')}
          onChange={event => setActionQuery(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}/>
      </div> : <div className={styles.headerContext}>
        <div className={styles.captureBar}>
          <button
            type="button"
            className={styles.captureBtn}
            data-cancel-capture
            aria-pressed={recordingKey}
            onClick={startCapture}
          >
            <span>
              {recordingKey
                ? capturePreviewText
                  ? t('已录入：{0}（松开完成）').replace('{0}', capturePreviewText)
                  : '请按下键盘、鼠标按键或滚轮…'
                : '直接按下键盘 / 鼠标录入'}
            </span>
            <strong>{recordingKey ? '点击取消' : '点击录入'}</strong>
          </button>
          {recordingKey && (
            <button
              type="button"
              className="secondary-btn"
              data-cancel-capture
              disabled={(capture?.preview ?? []).filter(v => modifierOutputs.includes(v)).length >= 4}
              onClick={onAssignEscape}
            >
              映射 Esc
            </button>
          )}
        </div>

        {!wholeStickInput && (
          <div className={styles.modePills} role="group" aria-label="输出模式">
            <button
              type="button"
              aria-pressed={outputMode === 'one'}
              disabled={recordingKey}
              onClick={() => {
                setOutputMode('one');
                if (selected.length > 1) setSelected([selected[0]]);
              }}
            >
              单个输出
            </button>
            <button
              type="button"
              aria-pressed={outputMode === 'multi'}
              disabled={recordingKey}
              onClick={() => { setOutputMode('multi'); setContinuousAnalog(false); }}
            >
              同时输出
            </button>
            {!pulseOnly && <button
              type="button"
              aria-pressed={outputMode === 'cycle'}
              disabled={recordingKey || selected.some(p => p.startsWith('layer:'))}
              onClick={() => {
                setOutputMode('cycle');
                setContinuousAnalog(false);
                if (tab === 'layer' || tab === 'camera') setTab('keyboard');
              }}
            >
              按次循环
            </button>}
          </div>
        )}
      </div>}

      {tab !== 'actions' && (outputMode !== 'one' || selected.length > 0) && (
        <div className={styles.selectedStrip} aria-label="已选输出">
          <span className={styles.selectedLabel}>
            {outputMode === 'cycle' ? '循环顺序' : outputMode === 'multi' ? '同时输出（最多 4 项）' : '当前输出'}
          </span>
          {selected.length ? (
            selected.map((part, idx) => (
              <button
                key={part}
                type="button"
                className={styles.selectedChip}
                disabled={recordingKey}
                onClick={() => setSelected(current => current.filter(item => item !== part))}
              >
                {outputMode === 'cycle' && <b>{idx + 1}.</b>}
                <span>{actionOutputLabel(part, target, profile.layers)}</span>
                <span aria-hidden="true">×</span>
              </button>
            ))
          ) : (
            <span className={styles.hint}>点击下方按键或直接录入</span>
          )}
        </div>
      )}

      <div className={styles.tabsRow}>
        <span className={styles.bumperHint} aria-hidden="true">LB</span>
        <div className={styles.tabs} role="tablist" aria-label="输出分类" data-pad-tabs="output-picker">
          {tabs.map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              className={styles.tabBtn}
              aria-selected={tab === item.id}
              disabled={recordingKey || item.disabled}
              onClick={() => setTab(item.id)}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
        <span className={styles.bumperHint} aria-hidden="true">RB</span>
      </div>

      <div className={styles.panelBody}>
        {tab === 'actions' && gameActions && (
          <GameActionChoices profile={profile} picker={gameActions} query={actionQuery} onClose={onClose}/>
        )}
        {tab === 'pad' && (
          virtual ? (
            <>
              <TriggerOutputFields parts={selected} target={target} canRoute={triggerPair}
                occupied={occupiedTrigger} analog={analogTrigger} onChange={setSelected} onAnalog={setContinuousAnalog}/>
              <div className={styles.padStage} role="group" aria-label="虚拟手柄布局">
                {/* Left column: LT / LB, Left Stick, D-Pad */}
                <div className={styles.padColumn}>
                  <div className={styles.shoulderStack}>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('left_trigger')}>
                      {isPs ? 'L2' : 'LT'} · {t('左扳机')}
                    </button>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('left_shoulder')}>
                      {isPs ? 'L1' : 'LB'} · {t('左肩键')}
                    </button>
                  </div>

                  <div className={styles.stickOrb}>
                    <span className={styles.stickOrbRing} aria-hidden="true" />
                    <button type="button" className={styles.padCircleBtn} {...padBtnProps('left_stick_click')}>
                      {isPs ? 'L3' : 'LS'}
                    </button>
                    {wholeStickInput && (
                      <button type="button" className={styles.stickWholeBtn} {...padBtnProps('left_stick')}>
                        左摇杆
                      </button>
                    )}
                  </div>

                  <div className={styles.diamondCluster} role="group" aria-label="方向键">
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('dpad_up')}>↑</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('dpad_left')}>←</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('dpad_right')}>→</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('dpad_down')}>↓</button>
                    <span />
                  </div>
                </div>

                {/* Center column: View / Guide / Menu + silhouette + Touchpad */}
                <div className={styles.centerColumn}>
                  <div className={styles.centerButtons}>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('back')}>
                      {isPs ? 'Share' : 'View'}
                    </button>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('guide')}>
                      主菜单
                    </button>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('start')}>
                      {isPs ? 'Options' : 'Menu'}
                    </button>
                  </div>

                  <svg className={styles.silhouette} viewBox="0 0 180 110" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M52 24h76c18 0 32 14 38 42 4 19-4 32-16 32-10 0-17-10-25-18H55c-8 8-15 18-25 18-12 0-20-13-16-32 6-28 20-42 38-42Z" />
                    <circle cx="54" cy="54" r="11" />
                    <circle cx="126" cy="54" r="11" />
                    <circle cx="108" cy="68" r="9" />
                    <path d="M72 60v16M64 68h16" />
                  </svg>

                  {isPs && (
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('touchpad')}>
                      触摸板按下
                    </button>
                  )}
                </div>

                {/* Right column: RT / RB, ABXY Diamond, Right Stick */}
                <div className={styles.padColumn}>
                  <div className={styles.shoulderStack}>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('right_trigger')}>
                      {isPs ? 'R2' : 'RT'} · {t('右扳机')}
                    </button>
                    <button type="button" className={styles.padRectBtn} {...padBtnProps('right_shoulder')}>
                      {isPs ? 'R1' : 'RB'} · {t('右肩键')}
                    </button>
                  </div>

                  <div className={styles.diamondCluster} role="group" aria-label="面部按键">
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('north')}>{faceLabels.north}</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('west')}>{faceLabels.west}</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('east')}>{faceLabels.east}</button>
                    <span />
                    <button type="button" className={styles.padDiamondBtn} {...padBtnProps('south')}>{faceLabels.south}</button>
                    <span />
                  </div>

                  <div className={styles.stickOrb}>
                    <span className={styles.stickOrbRing} aria-hidden="true" />
                    <button type="button" className={styles.padCircleBtn} {...padBtnProps('right_stick_click')}>
                      {isPs ? 'R3' : 'RS'}
                    </button>
                    {wholeStickInput && (
                      <button type="button" className={styles.stickWholeBtn} {...padBtnProps('right_stick')}>
                        右摇杆
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <p className={styles.hint}>要选择虚拟手柄输出，请先在页面顶部「输出方式」中启用 Xbox 360 / DualShock 4 / DualSense。</p>
          )
        )}

        {tab === 'mouse' && (
          <>
            <div className={styles.mouseStage}>
              <div className={styles.mouseBody} role="group" aria-label="鼠标按键">
                <button
                  type="button"
                  className={styles.mouseMainBtn}
                  aria-pressed={selected.includes('mouse:left')}
                  disabled={recordingKey || nextPartsFor('mouse:left').length > 4}
                  onClick={() => handlePick('mouse:left')}
                >
                  左键
                </button>
                <button
                  type="button"
                  className={styles.mouseMiddleBtn}
                  aria-pressed={selected.includes('mouse:middle')}
                  disabled={recordingKey || nextPartsFor('mouse:middle').length > 4}
                  onClick={() => handlePick('mouse:middle')}
                >
                  中键
                </button>
                <button
                  type="button"
                  className={`${styles.mouseMainBtn} ${styles.mouseRightBtn}`}
                  aria-pressed={selected.includes('mouse:right')}
                  disabled={recordingKey || nextPartsFor('mouse:right').length > 4}
                  onClick={() => handlePick('mouse:right')}
                >
                  右键
                </button>
                <div className={styles.mouseSideRow}>
                  <button
                    type="button"
                    className={styles.padRectBtn}
                    aria-pressed={selected.includes('mouse:x1')}
                    disabled={recordingKey || nextPartsFor('mouse:x1').length > 4}
                    onClick={() => handlePick('mouse:x1')}
                  >
                    侧键 1
                  </button>
                  <button
                    type="button"
                    className={styles.padRectBtn}
                    aria-pressed={selected.includes('mouse:x2')}
                    disabled={recordingKey || nextPartsFor('mouse:x2').length > 4}
                    onClick={() => handlePick('mouse:x2')}
                  >
                    侧键 2
                  </button>
                </div>
              </div>

              <div className={styles.wheelPanel}>
                <span className={styles.wheelLabel}>鼠标滚轮</span>
                <div className={styles.diamondCluster} role="group" aria-label="鼠标滚轮">
                  <span />
                  <button
                    type="button"
                    className={styles.padDiamondBtn}
                    aria-label="滚轮向上"
                    title={t('滚轮向上')}
                    aria-pressed={selected.includes('wheel:up')}
                    disabled={recordingKey || nextPartsFor('wheel:up').length > 4}
                    onClick={() => handlePick('wheel:up')}
                  >
                    ↑
                  </button>
                  <span />
                  <button
                    type="button"
                    className={styles.padDiamondBtn}
                    aria-label="滚轮向左"
                    title={t('滚轮向左')}
                    aria-pressed={selected.includes('wheel:left')}
                    disabled={recordingKey || nextPartsFor('wheel:left').length > 4}
                    onClick={() => handlePick('wheel:left')}
                  >
                    ←
                  </button>
                  <span />
                  <button
                    type="button"
                    className={styles.padDiamondBtn}
                    aria-label="滚轮向右"
                    title={t('滚轮向右')}
                    aria-pressed={selected.includes('wheel:right')}
                    disabled={recordingKey || nextPartsFor('wheel:right').length > 4}
                    onClick={() => handlePick('wheel:right')}
                  >
                    →
                  </button>
                  <span />
                  <button
                    type="button"
                    className={styles.padDiamondBtn}
                    aria-label="滚轮向下"
                    title={t('滚轮向下')}
                    aria-pressed={selected.includes('wheel:down')}
                    disabled={recordingKey || nextPartsFor('wheel:down').length > 4}
                    onClick={() => handlePick('wheel:down')}
                  >
                    ↓
                  </button>
                  <span />
                </div>
              </div>
            </div>

            {hasWheel && !pulseOnly && (
              <div className={styles.sectionBlock}>
                <Toggle
                  label="按住连续滚动"
                  value={repeatMs != null}
                  onChange={enabled => setRepeatMs(enabled ? 100 : null)}
                />
                {repeatMs != null && (
                  <Range
                    label="滚动间隔"
                    value={repeatMs}
                    min={20}
                    max={2000}
                    step={10}
                    unit=" ms"
                    onChange={setRepeatMs}
                  />
                )}
              </div>
            )}
          </>
        )}

        {tab === 'keyboard' && (
          <>
            <OptionPicker
              label="搜索全部键鼠键位"
              placeholder="搜索全部键鼠键位"
              value={null}
              groups={outputChoices().map(group => ({
                ...group,
                options: group.options.map(option => ({
                  ...option,
                  disabled: recordingKey || nextPartsFor(option.value).length > 4,
                })),
              }))}
              onChange={value => {
                if (isMouseOutput(value)) setTab('mouse');
                else setKeyboardSection(sectionForOutput(value));
                handlePick(value);
              }}
            />
            <div className={styles.keyboardTools}>
              <div className={styles.modifiers}>
                {primaryModifiers.map(value => (
                  <button
                    key={value}
                    type="button"
                    className="secondary-btn"
                    aria-pressed={selected.includes(value)}
                    disabled={recordingKey || nextPartsFor(value).length > 4}
                    onClick={() => handlePick(value)}
                  >
                    {outputLabel(value)}
                  </button>
                ))}
              </div>
              <div className={styles.keyboardSections} role="group" aria-label="键盘区域">
                {([
                  ['main', '主键区'],
                  ['extended', '导航与扩展键'],
                  ['numpad', '数字小键盘'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className="secondary-btn"
                    aria-pressed={keyboardSection === value}
                    onClick={() => setKeyboardSection(value)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>

            {keyboardSection === 'main' ? (
              <div className={styles.keyboard} aria-label="键盘选键">
                {keyboardRows.map((row, rowIdx) => (
                  <div className={styles.keyRow} key={rowIdx}>
                    {row.map(key => {
                      const token = 'key:' + key;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={styles.keyBtn}
                          title={outputLabel(token)}
                          aria-label={'输出 ' + outputLabel(token)}
                          aria-pressed={selected.includes(token)}
                          disabled={recordingKey || nextPartsFor(token).length > 4}
                          onClick={() => handlePick(token)}
                        >
                          {keyText(key)}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className={styles.extraKeys} aria-label="扩展键盘选键">
                {keyboardKeys
                  .filter(key =>
                    keyboardSection === 'numpad'
                      ? key.group === 'numpad'
                      : key.group === 'navigation' ||
                        (key.group === 'modifier' && !primaryModifiers.includes('key:' + key.name)) ||
                        (key.group === 'function' && Number(key.name.slice(1)) > 12),
                  )
                  .map(key => {
                    const token = 'key:' + key.name;
                    return (
                      <button
                        key={key.name}
                        type="button"
                        className={styles.keyBtn}
                        aria-pressed={selected.includes(token)}
                        disabled={recordingKey || nextPartsFor(token).length > 4}
                        onClick={() => handlePick(token)}
                      >
                        {outputLabel(token)}
                      </button>
                    );
                  })}
              </div>
            )}
          </>
        )}

        {tab === 'layer' && (
          <div className={styles.sectionBlock}>
            <div className={styles.keyboardTools}>
              <span className={styles.sectionTitle}>层操作方式</span>
              <select aria-label="层操作" value={layerOp} onChange={e => setLayerOp(e.target.value)}>
                {Object.entries(layerOps).map(([key, label]) => (
                  <option key={key} value={key}>{t(label)}</option>
                ))}
              </select>
            </div>
            {layerOp === 'reset' ? (
              <div className={styles.cardGrid}>
                <button
                  type="button"
                  className={styles.choiceCard}
                  aria-pressed={selected.includes('layer:reset')}
                  disabled={recordingKey || nextPartsFor('layer:reset').length > 4}
                  onClick={() => handlePick('layer:reset')}
                >
                  <strong>返回基础层</strong>
                  <small>退出当前全部叠加层</small>
                </button>
              </div>
            ) : profile.layers?.length ? (
              <div className={styles.cardGrid}>
                {profile.layers.map(layer => {
                  const token = `layer:${layerOp}:${layer.id}`;
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      className={styles.choiceCard}
                      aria-pressed={selected.includes(token)}
                      disabled={recordingKey || nextPartsFor(token).length > 4}
                      onClick={() => handlePick(token)}
                    >
                      <strong translate="no">{layer.name}</strong>
                      <small>{t(layerOps[layerOp as keyof typeof layerOps] ?? '配置层')}</small>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className={styles.hint}>当前配置还没有配置层，可先在顶部配置层栏新建。</p>
            )}
            <p className={styles.hint}>如需按一下同时发送普通按键和切层，请在右上角切到「同时输出」。</p>
          </div>
        )}

        {tab === 'camera' && allowCamera && onApplyCamera && (
          <>
            <p className={styles.hint}>体感与视角功能可与普通按键叠加使用，点击即生效。</p>
            <div className={styles.sectionBlock}>
              <span className={styles.sectionTitle}>体感开关与暂停</span>
              <div className={styles.cardGrid}>
                <button
                  type="button"
                  className={styles.choiceCard}
                  aria-pressed={hasCameraKind('gyro_hold')}
                  onClick={() => handleCamera({kind: 'gyro_hold'})}
                >
                  <strong>按住启用体感</strong>
                  <small>按住此键时开启陀螺仪</small>
                </button>
                <button
                  type="button"
                  className={styles.choiceCard}
                  aria-pressed={hasCameraKind('gyro_toggle')}
                  onClick={() => handleCamera({kind: 'gyro_toggle'})}
                >
                  <strong>切换体感开关</strong>
                  <small>按一下开启或关闭陀螺仪</small>
                </button>
                <button
                  type="button"
                  className={styles.choiceCard}
                  aria-pressed={hasCameraKind('gyro_pause')}
                  onClick={() => handleCamera({kind: 'gyro_pause'})}
                >
                  <strong>按住暂停体感</strong>
                  <small>按住时临时停止体感（棘轮）</small>
                </button>
              </div>
            </div>

            {!passthrough && (
              <>
                <div className={styles.sectionBlock}>
                  <span className={styles.sectionTitle}>视角复位与快速转向</span>
                  <div className={styles.cardGrid}>
                    <button
                      type="button"
                      className={styles.choiceCard}
                      aria-pressed={hasCameraKind('gyro_reset')}
                      onClick={() => handleCamera({kind: 'gyro_reset'})}
                    >
                      <strong>重置视角</strong>
                      <small>将当前方向复位回中心</small>
                    </button>
                    <button
                      type="button"
                      className={styles.choiceCard}
                      aria-pressed={hasCameraKind('gyro_neutral')}
                      onClick={() => handleCamera({kind: 'gyro_neutral'})}
                    >
                      <strong>设为中立姿态</strong>
                      <small>以当前握持姿势作为水平基准</small>
                    </button>
                    <button
                      type="button"
                      className={styles.choiceCard}
                      aria-pressed={hasCameraKind('flick_enable')}
                      onClick={() => handleCamera({kind: 'flick_enable'})}
                    >
                      <strong>按住启用快速转向</strong>
                      <small>仅在按住此键时启用拨动转向</small>
                    </button>
                    <button
                      type="button"
                      className={styles.choiceCard}
                      aria-pressed={hasCameraKind('flick_pause')}
                      onClick={() => handleCamera({kind: 'flick_pause'})}
                    >
                      <strong>按住暂停快速转向</strong>
                      <small>按住时暂停拨动转向</small>
                    </button>
                  </div>
                </div>

                <div className={styles.sectionBlock}>
                  <span className={styles.sectionTitle}>定角转身</span>
                  <div className={styles.cardGrid}>
                    {[
                      {label: '快速转身 180°', degrees: 180, duration_ms: 100},
                      {label: '向左转身 90°', degrees: -90, duration_ms: 80},
                      {label: '向右转身 90°', degrees: 90, duration_ms: 80},
                    ].map(preset => (
                      <button
                        key={preset.label}
                        type="button"
                        className={styles.choiceCard}
                        onClick={() =>
                          handleCamera({
                            kind: 'turn',
                            degrees: preset.degrees,
                            duration_ms: preset.duration_ms,
                            output: virtual ? turnOutput : 'mouse',
                            name: t(preset.label),
                          })
                        }
                      >
                        <strong>{t(preset.label)}</strong>
                        <small>{preset.duration_ms} ms</small>
                      </button>
                    ))}
                  </div>
                  <div className={styles.customTurnRow}>
                    <Range
                      label="自定义角度"
                      value={turnDegrees}
                      min={-720}
                      max={720}
                      step={5}
                      unit="°"
                      slider={false}
                      onChange={setTurnDegrees}
                    />
                    <Range
                      label="完成时间"
                      value={turnDuration}
                      min={0}
                      max={5000}
                      step={10}
                      unit=" ms"
                      slider={false}
                      onChange={setTurnDuration}
                    />
                    {virtual && (
                      <label className="studio-field">
                        转身输出
                        <select value={turnOutput} onChange={e => setTurnOutput(e.currentTarget.value as AimOutput)}>
                          <option value="mouse">鼠标</option>
                          <option value="right_stick">虚拟右摇杆</option>
                          <option value="both">鼠标和虚拟右摇杆</option>
                        </select>
                      </label>
                    )}
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() =>
                        handleCamera({
                          kind: 'turn',
                          degrees: turnDegrees,
                          duration_ms: turnDuration,
                          output: virtual ? turnOutput : 'mouse',
                        })
                      }
                    >
                      添加自定义转身
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
