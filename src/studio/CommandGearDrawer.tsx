import {t} from '../i18n';
import {hasAnalogCondition} from '../mapping-triggers';
import {
  chordParts,
  wheelOutputs,
  type Action,
  type CueStrength,
  type GamepadBinding,
  type LayerCue,
  type Profile,
  type TriggerSettings,
} from '../types';
import padLayout from '../virtual-gamepad-layout.json';
import {triggerNames} from './BindingFields';
import {Range, Toggle} from './Controls';
import {actionOutputLabel} from './GamepadBindingEditor';
import {convertGamepadToAction, patchCommand, type CommandRef} from './mapping-commands';
import styles from './ControlCommandList.module.css';

export const cueOptions: readonly (readonly [CueStrength, string])[] = [
  ['off', '关闭'],
  ['low', '轻'],
  ['medium', '中'],
  ['high', '强'],
];

const drawerTriggerOrder: NonNullable<TriggerSettings['trigger']>[] = [
  'down',
  'double',
  'long',
  'on_press',
  'on_release',
  'short',
];

export type CommandGearDrawerProps = {
  profile: Profile;
  refTarget: CommandRef;
  actionValue: Action | null;
  gamepadValue: GamepadBinding | null;
  outputToken: string;
  outputText: string;
  customName: string;
  analogPad: boolean;
  wholeStick?: boolean;
  locked: boolean;
  showNameField?: boolean;
  showTriggerSelector?: boolean;
  onUpdate: (change: (profile: Profile) => void) => void;
  onAddSubCommand: () => void;
  onStartChord: () => void;
  onEditCycle: () => void;
};

export function CommandGearDrawer({
  profile,
  refTarget,
  actionValue,
  gamepadValue,
  outputToken,
  outputText,
  customName,
  analogPad,
  wholeStick = false,
  locked,
  showNameField = true,
  showTriggerSelector = false,
  onUpdate,
  onAddSubCommand,
  onStartChord,
  onEditCycle,
}: CommandGearDrawerProps) {
  const value = actionValue ?? gamepadValue;
  if (!value) return null;

  const trigger = value.trigger ?? 'down';
  const inputParts = chordParts(value.input);
  const isChord = inputParts.length > 1;
  const outputParts = chordParts(outputToken);
  const isCycle = !!actionValue?.cycle;
  const hasWheel = outputParts.some(p => wheelOutputs.includes(p));
  const layerOutputs = outputParts.filter(p => p.startsWith('layer:'));
  const hasLayerHold = outputParts.some(p => p.startsWith('layer:hold:'));
  const triggerPair =
    !!gamepadValue && padLayout.triggers.includes(gamepadValue.input) && padLayout.triggers.includes(gamepadValue.output);
  const analogInput = hasAnalogCondition(value.input);

  return (
    <div className={styles.gearDrawer}>
      {!wholeStick && (
        <div className={styles.gearActions}>
          <button
            type="button"
            className="secondary-btn"
            disabled={locked || outputParts.length >= 4}
            onClick={onAddSubCommand}
          >
            + 添加同时输出
          </button>
          {!isChord && !analogPad && (
            <button
              type="button"
              className="secondary-btn"
              disabled={locked}
              onClick={onStartChord}
            >
              + 设为组合键
            </button>
          )}
          {!layerOutputs.length && !analogPad && (
            <button
              type="button"
              className="secondary-btn"
              disabled={locked}
              onClick={onEditCycle}
            >
              {isCycle ? '编辑按次循环' : '设为按次循环'}
            </button>
          )}
        </div>
      )}

      <div className={styles.gearSection}>
        {showTriggerSelector && !analogPad && (
          <div className={styles.cueChoice}>
            <span>触发方式</span>
            <select
              aria-label="动作触发方式"
              value={trigger}
              disabled={locked || hasLayerHold}
              onChange={e => {
                const next = e.currentTarget.value as NonNullable<TriggerSettings['trigger']>;
                onUpdate(draft =>
                  patchCommand(draft, refTarget, {
                    trigger: next,
                    trigger_ms: next === 'on_press' || next === 'on_release' ? 50 : next === 'down' ? undefined : 250,
                  }),
                );
              }}
            >
              {drawerTriggerOrder.map(mode => (
                <option key={mode} value={mode}>
                  {t(triggerNames[mode])}
                </option>
              ))}
            </select>
          </div>
        )}

        {triggerPair && gamepadValue && (
          <Toggle
            label="连续模拟量（保留扳机按压深度）"
            value={analogPad}
            onChange={enabled => {
              if (!enabled && refTarget.kind === 'gamepad') {
                onUpdate(draft => {
                  convertGamepadToAction(draft, refTarget.index, {
                    output: 'pad:' + gamepadValue.output,
                    trigger: 'down',
                  });
                });
              }
            }}
          />
        )}

        {!analogPad &&
          trigger !== 'down' &&
          (!value.toggle || trigger === 'short' || trigger === 'long' || trigger === 'double') && (
            <Range
              label={
                trigger === 'long'
                  ? '长按时间'
                  : trigger === 'double'
                    ? '双击间隔'
                    : trigger === 'short'
                      ? '短按上限'
                      : '点按时长'
              }
              value={value.trigger_ms ?? 250}
              min={10}
              max={5000}
              step={10}
              unit=" ms"
              onChange={trigger_ms => onUpdate(draft => patchCommand(draft, refTarget, {trigger_ms}))}
            />
          )}

        {!analogPad && trigger === 'long' && !value.toggle && (
          <Toggle
            label="长按触发后保持，直到松开"
            value={value.sustain !== false}
            onChange={sustain => onUpdate(draft => patchCommand(draft, refTarget, {sustain}))}
          />
        )}

        {!analogPad && !isCycle && !hasLayerHold && (
          <Toggle
            label="按一下保持，再按停止"
            value={!!value.toggle}
            onChange={toggle => onUpdate(draft => patchCommand(draft, refTarget, {toggle}))}
          />
        )}

        {!analogPad && !isCycle && (
          <>
            <Toggle
              label={value.toggle ? '保持期间连发' : '按住连发'}
              value={value.turbo_ms != null}
              onChange={enabled =>
                onUpdate(draft => patchCommand(draft, refTarget, {turbo_ms: enabled ? 100 : null}))
              }
            />
            {value.turbo_ms != null && (
              <Range
                label="连发周期"
                value={value.turbo_ms}
                min={20}
                max={2000}
                step={10}
                unit=" ms"
                onChange={turbo_ms => onUpdate(draft => patchCommand(draft, refTarget, {turbo_ms}))}
              />
            )}
          </>
        )}

        {actionValue && hasWheel && (
          <>
            <Toggle
              label={actionValue.toggle ? '保持期间连续滚动' : '按住连续滚动'}
              value={actionValue.repeat_ms != null}
              onChange={enabled =>
                onUpdate(draft => patchCommand(draft, refTarget, {repeat_ms: enabled ? 100 : null}))
              }
            />
            {actionValue.repeat_ms != null && (
              <Range
                label="滚动间隔"
                value={actionValue.repeat_ms}
                min={20}
                max={2000}
                step={10}
                unit=" ms"
                onChange={repeat_ms => onUpdate(draft => patchCommand(draft, refTarget, {repeat_ms}))}
              />
            )}
          </>
        )}

        {isChord && !analogPad && (
          <Range
            label="组合等待时间"
            value={value.chord_wait_ms ?? 80}
            min={0}
            max={500}
            step={10}
            unit=" ms"
            onChange={chord_wait_ms => onUpdate(draft => patchCommand(draft, refTarget, {chord_wait_ms}))}
          />
        )}

        {!analogPad && (
          <Toggle
            label="与同键其他功能叠加生效"
            value={!!value.allow_simultaneous}
            onChange={allow_simultaneous =>
              onUpdate(draft => patchCommand(draft, refTarget, {allow_simultaneous}))
            }
          />
        )}

        {analogInput && !analogPad && (
          <Range
            label="触发阈值"
            value={value.threshold ?? 0.5}
            min={0}
            max={0.95}
            step={0.05}
            onChange={threshold => onUpdate(draft => patchCommand(draft, refTarget, {threshold}))}
          />
        )}

        {!layerOutputs.length ? (
          <div className={styles.cueChoice}>
            <span>触发触觉强度</span>
            <select
              aria-label="触发触觉强度"
              value={value.haptic ?? 'off'}
              onChange={e =>
                onUpdate(draft => patchCommand(draft, refTarget, {haptic: e.currentTarget.value as CueStrength}))
              }
            >
              {cueOptions.map(([k, label]) => (
                <option key={k} value={k}>
                  {t(label)}
                </option>
              ))}
            </select>
          </div>
        ) : (
          actionValue &&
          layerOutputs.map(token => {
            const cue: LayerCue = actionValue.layer_cues?.[token] ?? {haptic: actionValue.haptic};
            const updateCue = (patch: LayerCue) =>
              onUpdate(draft =>
                patchCommand(draft, refTarget, {
                  layer_cues: {...actionValue.layer_cues, [token]: {...cue, ...patch}},
                }),
              );
            return (
              <div key={token} className={styles.cueRow}>
                <span className={styles.cueHeader}>
                  {actionOutputLabel(token, profile.virtual_gamepad, profile.layers)}
                </span>
                <div className={styles.cueChoice}>
                  <span>切层震动</span>
                  <select
                    aria-label="切层震动"
                    value={cue.haptic ?? 'off'}
                    onChange={e => updateCue({haptic: e.currentTarget.value as CueStrength})}
                  >
                    {cueOptions.map(([k, label]) => (
                      <option key={k} value={k}>
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </div>
                <Toggle
                  label="切换时显示层名"
                  value={!!cue.show_name}
                  onChange={show_name => updateCue({show_name})}
                />
              </div>
            );
          })
        )}

        {analogPad && value.haptic && value.haptic !== 'off' && (
          <Range
            label="触觉触发阈值"
            value={value.threshold ?? 0.5}
            min={0}
            max={0.95}
            step={0.05}
            onChange={threshold => onUpdate(draft => patchCommand(draft, refTarget, {threshold}))}
          />
        )}

        {showNameField && !wholeStick && (
          <label className={styles.nameField}>
            <span>动作名称</span>
            <input
              type="text"
              maxLength={60}
              value={customName}
              placeholder={outputText}
              disabled={locked}
              onChange={event =>
                onUpdate(draft => patchCommand(draft, refTarget, {name: event.currentTarget.value}))
              }
            />
          </label>
        )}
      </div>
    </div>
  );
}
