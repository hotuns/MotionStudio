import {SegmentedControl} from './SegmentedControl';
import {useContext} from 'react';
import {t} from '../i18n';
import {gyroInputs, inputs, swipeInputs, zoneInputs} from '../types';
import {inputConflict} from './BindingFields';
import {PadInputList} from './PadInputPicker';
import {padChoices} from './binding-choices';
import {SettingContext, SettingField, SettingLabel} from './SettingLayout';
import styles from './MotionControls.module.css';

export function GyroBindingInput({field, value, blocked, split, locked, passTouch, onChange}: {
  field: 'activation' | 'pause_input';
  value: string | null;
  blocked: string | null;
  split: boolean;
  locked: boolean;
  passTouch: boolean;
  onChange: (value: string) => void;
}) {
  const actions = useContext(SettingContext)?.base?.actions;
  const pause = field === 'pause_input';
  const label = pause ? '按住暂停' : '开启按键';
  const addLabel = pause ? '添加暂停按键' : '添加开启按键';
  const parts = value ? gyroInputs(value) : [];
  const blockedInputs = blocked ? gyroInputs(blocked) : [];
  const all = value?.includes('+') ?? false;
  const separator = all ? '+' : '|';
  const incompatible = parts.some((input, i) => parts.slice(0, i).some(other => inputConflict(input, other)));
  const choices = (except?: number) => {
    const others = parts.filter((_, i) => i !== except);
    const disabled = inputs.filter(input => blockedInputs.includes(input) ||
      (passTouch && (swipeInputs.includes(input)||zoneInputs.includes(input))) ||
      others.some(other => all ? inputConflict(input, other) : input === other));
    return padChoices(inputs, disabled, split, undefined, actions);
  };
  return <SettingField label={label} path={'gyro.' + field} inheritance={false}>
    <div className={styles.gyroBinding}>
      <div className={styles.bindingHeader}>
        <SettingLabel label={label}/>
        {parts.length > 1 && <SegmentedControl value={all} aria-label={t(label) + ' · ' + t('多键触发方式')}>
          <button type="button" aria-pressed={!all} disabled={locked}
            onClick={() => onChange(parts.join('|'))}>任意按下</button>
          <button type="button" aria-pressed={all} disabled={locked || incompatible}
            onClick={() => onChange(parts.join('+'))}>同时按下</button>
        </SegmentedControl>}
      </div>
      <div className={styles.bindingControls}>
        <PadInputList label={label} addLabel={addLabel} placeholder={addLabel} parts={parts} choices={choices}
          max={4} min={pause ? 0 : 1} disabled={locked} onChange={next => onChange(next.join(separator))}/>
        {incompatible && <p className={styles.hint}>所选方向互斥，只能使用任意按下。</p>}
        {passTouch && parts.some(input => swipeInputs.includes(input)) &&
          <p className={styles.hint}>触摸板透传时，请使用触摸接触或触摸板按下，滑动手势已暂停。</p>}
      </div>
    </div>
  </SettingField>;
}
