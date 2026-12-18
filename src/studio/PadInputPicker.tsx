import {createContext, useContext, useEffect, useId, useRef, type ReactNode} from 'react';
import {t} from '../i18n';
import type {GamepadBindingRecording} from '../pad-capture';
import {OptionPicker, type PickerGroup} from './OptionPicker';
import {padInputLabel} from './binding-choices';
import {controllerInputLabel, extensionInfo, extensionLegends, extensionWarning, isExtension,
  unavailableExtension, type ControllerIdentity} from './controller-layout';
import {StudioIcon} from './StudioIcon';
import styles from './PadInputPicker.module.css';

export type PadPickerRequest = {controlId: string; allowedInputs: string[]; onGamepadInput: (input: string) => void};
export const PadInputCaptureContext = createContext<{
  available: boolean;
  locked: boolean;
  split: boolean;
  device?: ControllerIdentity | null;
  recording?: GamepadBindingRecording & {controlId?: string};
  start: (request: PadPickerRequest) => void;
  cancel: (controlId: string) => void;
} | null>(null);

export function PadInputRow({children, recording, disabled, starting = false, onRecord,
  recordLabel = '监听手柄输入', cancelLabel = '取消录入', recordText = '监听手柄输入'}: {
  children: ReactNode;
  recording: boolean;
  disabled: boolean;
  starting?: boolean;
  onRecord: () => void;
  recordLabel?: string;
  recordText?: string;
  cancelLabel?: string;
}) {
  return <div className={styles.row} data-pad-input-row>
    {children}
    <button type="button" className="secondary-btn" data-cancel-capture aria-pressed={recording}
      title={t(recording ? cancelLabel : recordLabel)} aria-label={recording ? cancelLabel : recordLabel} disabled={disabled} onClick={onRecord}>
      <StudioIcon name={recording ? "close" : "listen"} size={15}/><span>{starting ? '正在准备…' : recording ? '取消录入' : recordText}</span>
    </button>
  </div>;
}

export function PadInputValue({label, value}: {label: string; value: string}) {
  return <div className={styles.box}>
    <StudioIcon name="keybinds" size={16}/>
    <input className={styles.value} aria-label={label} value={value} readOnly
      placeholder={t('选择手柄输入')} title={value} translate="no"/>
  </div>;
}

export function PadInputPicker({label, value, groups, onChange, disabled, placeholder, clearable = false}: {
  label: string;
  value: string | null;
  groups: PickerGroup[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  clearable?: boolean;
}) {
  return <PadInputList label={label} parts={value ? [value] : []} max={1} min={clearable ? 0 : 1}
    choices={() => groups} disabled={disabled} placeholder={placeholder}
    onChange={parts => onChange(parts[0] ?? '')}/>;
}

export function PadInputList({label, parts, choices, onChange, min = 0, max, disabled = false,
  addLabel = label, placeholder = '选择手柄输入', listen = true, fixedInput}: {
  label: string;
  parts: string[];
  choices: (except?: number) => PickerGroup[];
  onChange: (parts: string[]) => void;
  min?: number;
  max: number;
  disabled?: boolean;
  addLabel?: string;
  placeholder?: string;
  listen?: boolean;
  /** Keep the selected physical key in the chord, but only edit the modifiers here. */
  fixedInput?: string;
}) {
  const context = useContext(PadInputCaptureContext);
  const capture = listen ? context : null;
  const controlId = useId();
  const cancel = capture?.cancel;
  useEffect(() => () => cancel?.(controlId), [cancel, controlId]);
  const recording = capture?.recording?.controlId === controlId ? capture.recording : undefined;
  const locked = disabled || !!capture?.locked;
  const single = max === 1;
  const canAdd = parts.length < max;
  const device = context?.device;
  const keyLabel = (key:string) => controllerInputLabel(key, 'xbox', context?.split, device);
  const warning = extensionWarning(parts, device);
  const options = (index?:number) => choices(index).map(group => ({...group,
    options: group.options.flatMap(option => {
      const key = option.value;
      if (!isExtension(key) || (context?.split && key === 'misc2')) return [option];
      const missing = unavailableExtension(key, device);
      if (missing && (index == null || parts[index] !== key)) return [];
      const common = t(padInputLabel(key));
      const physical = keyLabel(key);
      // A user-defined action can itself contain the generic button name.
      const label = option.localize === false && option.label.endsWith(' · ' + common)
        ? option.label.slice(0, -common.length) + physical
        : option.label === common || option.label === padInputLabel(key) ? physical : option.label;
      return [{...option, label, title:extensionInfo(key, device), disabled:missing || option.disabled,
        search:[option.search, common, physical, extensionLegends[key], key].join(' ')}];
    }),
  }));
  const groups = canAdd ? options() : single ? options(0) : [];
  const add = (input: string) => {
    if (input && (canAdd || single)) onChange(single ? [input] : [...parts, input]);
  };
  const latestAdd = useRef(add);
  latestAdd.current = add;
  const box = <div className={styles.box} data-single={single || undefined}>
    <StudioIcon name="keybinds" size={16}/>
    {parts.map((part, i) => part !== fixedInput && <div key={i} className={styles.key}>
      <OptionPicker label={single ? label : t(label) + ' ' + (i + 1)} value={part}
        groups={single ? groups : options(i)} disabled={locked}
        onChange={next => onChange(parts.map((input, j) => j === i ? next : input))}/>
      {parts.length > min && <button type="button" className="ghost-btn" disabled={locked}
        aria-label={t('移除输入 {0}').replace('{0}', keyLabel(part))}
        onClick={() => onChange(parts.filter((_, j) => j !== i))}>×</button>}
    </div>)}
    {canAdd && <OptionPicker label={addLabel} placeholder={placeholder} value={null} groups={groups}
      disabled={locked} onChange={add}/>}
  </div>;
  const hint = warning && <p className={styles.hint} role="status">{warning}</p>;
  if (!listen || (!single && !canAdd)) return hint ? <div className={styles.field}>{box}{hint}</div> : box;
  return <div className={styles.field}>
    <PadInputRow recording={!!recording} disabled={!recording && (locked || !capture?.available)}
      recordText={single && !canAdd ? '监听替换' : '监听添加'}
      recordLabel={t('监听手柄输入：{0}').replace('{0}', t(addLabel))}
      cancelLabel={t('取消监听：{0}').replace('{0}', t(addLabel))}
      onRecord={() => {
        if (recording) cancel?.(controlId);
        else capture?.start({controlId,
          allowedInputs: [...new Set(groups.flatMap(group => group.options
            .filter(option => !option.disabled && option.value).map(option => option.value)))],
          onGamepadInput: input => latestAdd.current(input),
        });
      }}>
      {box}
    </PadInputRow>
    {hint}
    {recording && <p className={styles.hint} role="status">
      {recording.waitingForNeutral ? '请先松开当前输入并让摇杆回中。' :
        recording.preview?.length ? <><strong translate="no">{recording.preview.map(keyLabel).join(' + ')}</strong> · 松开后完成录入</> :
        '请按下或接触要录入的手柄输入。'}
      <br/>录入期间暂停游戏输出，Esc 可取消。
    </p>}
  </div>;
}
