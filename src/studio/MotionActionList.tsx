import {useState} from 'react';
import {t} from '../i18n';
import {chordParts, type Device, type Profile} from '../types';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel} from './controller-layout';
import {MotionActionEditor, motionActionLabels, newMotionAction, type MotionAction} from './MotionActionEditor';
import {SettingField, SettingSection} from './SettingLayout';
import type {MotionUpdate} from './AdvancedMotion';
import styles from './MotionActionList.module.css';

type Props = {
  kind: MotionAction['kind'];
  profile: Profile;
  device?: Device | null;
  blocked?: boolean;
  update: MotionUpdate;
};

export function MotionActionList({kind, profile, device, blocked = false, update}: Props) {
  const layout = useControllerLayout(device);
  const split = (device?.touchpads ?? 0) >= 2;
  const [editing, setEditing] = useState<{action: MotionAction; index: number | null} | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  const isMotion = kind === 'motion';
  const list: MotionAction[] = isMotion
    ? profile.gyro.motion.bindings.map(value => ({kind: 'motion', value}))
    : profile.gyro.motion.turns.map(value => ({kind: 'turn', value}));
  const limit = isMotion ? 64 : 32;
  const inputText = (action: MotionAction) =>
    action.kind === 'turn'
      ? chordParts(action.value.input).map(part => controllerInputLabel(part, layout, split, device)).join(' + ')
      : motionActionLabels(action).input;

  return (
    <SettingSection
      id={isMotion ? 'motion-bindings' : 'flick-turns'}
      title={isMotion ? '体感动作' : '定角转身'}
      defaultOpen={list.length > 0}
      summary={list.length ? t('{0} 项').replace('{0}', String(list.length)) : t('未设置')}
    >
      <SettingField
        label={isMotion ? '体感动作' : '定角转身'}
        path={isMotion ? 'gyro.motion.bindings' : 'gyro.motion.turns'}
      >
        <p className={styles.hint}>
          {isMotion
            ? '倾斜、甩动或翻转手柄直接触发按键（例如左歪探头按 Q、右歪按 E）。'
            : '按下手柄键一键转动固定角度（例如按下右摇杆立刻 180° 转身）。'}
        </p>

        {list.length > 0 && (
          <div className={styles.list}>
            {list.map((action, index) => {
              const labels = motionActionLabels(action);
              const output = action.kind === 'turn' ? `${labels.output} · ${action.value.degrees}°` : labels.output;
              return (
                <div key={index} className={styles.row}>
                  <button
                    type="button"
                    className={styles.nameBtn}
                    translate="no"
                    disabled={blocked}
                    onClick={() => setEditing({action, index})}
                  >
                    {action.value.name}
                  </button>
                  <div className={styles.route}>
                    <span>{inputText(action)}</span>
                    <span className={styles.arrow} aria-hidden="true">→</span>
                    <kbd>{output}</kbd>
                  </div>
                  <div className={styles.ops}>
                    {removing === index ? (
                      <>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={blocked}
                          onClick={() => {
                            update(draft => {
                              if (isMotion) draft.gyro.motion.bindings.splice(index, 1);
                              else draft.gyro.motion.turns.splice(index, 1);
                            });
                            setRemoving(null);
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
                        <button type="button" className="ghost-btn" disabled={blocked} onClick={() => setEditing({action, index})}>
                          设置
                        </button>
                        <button type="button" className={styles.dangerBtn} disabled={blocked} onClick={() => setRemoving(index)}>
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className="secondary-btn"
            disabled={blocked || list.length >= limit}
            onClick={() => setEditing({action: newMotionAction(kind), index: null})}
          >
            {isMotion ? '＋ 添加体感动作' : '＋ 添加定角转身'}
          </button>
        </div>

        {editing && (
          <MotionActionEditor
            inputLayout={layout}
            action={editing.action}
            blocked={blocked}
            onClose={() => setEditing(null)}
            onSave={saved => {
              update(draft => {
                const motion = draft.gyro.motion;
                if (saved.kind === 'motion') {
                  if (editing.index === null) motion.bindings.push(saved.value);
                  else motion.bindings[editing.index] = saved.value;
                } else {
                  if (editing.index === null) motion.turns.push(saved.value);
                  else motion.turns[editing.index] = saved.value;
                }
              });
              setEditing(null);
            }}
          />
        )}
      </SettingField>
    </SettingSection>
  );
}
