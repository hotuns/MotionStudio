import {extensionWarning} from './controller-layout';
import {hasDelay} from '../mapping-triggers';
import {useMemo, useState} from 'react';
import {isSensorOutput} from '../sensor-passthrough';
import {chordParts, outputLabel, type Action, type Device, type GamepadBinding, type Profile, type Status} from '../types';
import {actionUsers} from '../layers';
import padLayout from '../virtual-gamepad-layout.json';
import {useControllerLayout} from './ControllerLayoutPicker';
import {MotionActionEditor, type MotionAction} from './MotionActionEditor';
import {
  fillStandardGamepadBindings,
  gamepadControlLabel,
  maxGamepadBindings,
  virtualGamepadControls,
} from './GamepadBindingEditor';
import {MappingStatusPanel} from './MappingStatusPanel';
import {actionTemplates} from './action-templates';
import {SimpleMappingView} from './SimpleMappingView';
import {RadialMenus} from './RadialMenus';
import {GameActionsView} from './GameActionsView';
import type {UiMode} from './ui-mode';
import {buildMappingOverview, physicalControl, type OverviewEntry} from './controller-mapping-overview';

export type CaptureKind = 'key' | 'pad';
export type Capture = {kind: CaptureKind; index: number | null; preview?: string[]; outerRing?: boolean; replaceOutput?: boolean};

export type ActionMappingsProps = {
  onResetInput?: (input:string)=>void;
  initialTouch?: boolean;
  initialStick?: 'left' | 'right';
  view: 'actions' | 'gameActions';
  profileId?: string;
  profile: Profile;
  baseProfile?: Profile;
  layerId?: string;
  onEditBase?: () => void;
  onOverviewSetting?: (tab: 'motion' | 'sticks' | 'flick') => void;
  device?: Device | null;
  status?: Status;
  blocked: boolean;
  capture: Capture | null;
  touchOnly: boolean;
  onClearTouch: () => void;
  onCapture: (kind: CaptureKind, index: number) => void;
  onCaptureOutput: (onOutput: (output: string) => void, padOutputs?: string[]) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
  onBatch: (floating?: boolean) => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  onEdit: (index: number | null, preset?: Partial<Action>, previousPad?: number) => void;
  onTab?: (tab: 'actions' | 'gameActions') => void;
  uiMode: UiMode;
  onUiMode: (mode: UiMode) => void;
};

export function ActionMappings({
  onResetInput,
  initialTouch,
  initialStick,
  view,
  profile,
  baseProfile,
  layerId = '',
  onEditBase,
  onOverviewSetting,
  profileId,
  status,
  device,
  blocked,
  capture,
  touchOnly,
  onClearTouch,
  onUpdate,
  onEdit,
  onCapture,
  onCaptureOutput,
  onCancelCapture,
  onAssignEscape,
  onBatch,
  onTab,
  uiMode,
  onUiMode,
}: ActionMappingsProps) {
  const [extra, setExtra] = useState<{action: MotionAction; index: number | null} | null>(null);
  const overviewBase = baseProfile ?? profile;
  const overview = useMemo(() => buildMappingOverview(overviewBase, layerId), [overviewBase, layerId]);
  const layout = useControllerLayout(device);
  const unavailable=extensionWarning(overview.entries.flatMap(entry=>entry.controls),device);
  const passthrough = isSensorOutput(profile.gyro.output);
  const gamepadOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const gamepadBindings = profile.gamepad_bindings ?? gamepadOutputs.map(output => ({input: output, output}));
  const canFillGamepad =
    fillStandardGamepadBindings(profile.virtual_gamepad, gamepadBindings, profile.actions).length > gamepadBindings.length;
  const live = status?.device?.path === device?.path ? status : undefined;
  const virtual = profile.virtual_gamepad !== 'none';
  const locked = blocked || !!capture;
  const totalActions =
    overviewBase.actions.length + (overviewBase.layers ?? []).reduce((sum, layer) => sum + layer.actions.length, 0);
  const canAdd = totalActions < 128 || (virtual && gamepadBindings.length < maxGamepadBindings);

  function addAction(input = touchOnly ? 'touchpad' : '') {
    if (locked || !canAdd) return;
    onEdit(null, input ? {input} : undefined);
  }

  function editGamepad(value: GamepadBinding, index: number) {
    onEdit(
      null,
      {...value, name: gamepadControlLabel(value.output, profile.virtual_gamepad), threshold: value.threshold ?? 0.5, output: 'pad:' + value.output},
      index,
    );
  }

  function openOverviewEntry(entry: OverviewEntry) {
    if (locked) return;
    if (entry.kind === 'setting') {
      onOverviewSetting?.(entry.setting === 'gyro' ? 'motion' : entry.setting === 'flick' ? 'flick' : 'sticks');
      return;
    }
    if (layerId && !overview.layer?.patch && !entry.layerId) {
      onEditBase?.();
      return;
    }
    if (entry.kind === 'binding') onEdit(entry.index);
    else if (entry.kind === 'gamepad') editGamepad(entry.value, entry.index);
    else setExtra({action: entry, index: entry.index});
  }

  function quickBind(control: string, output: string, existingIndex: number | null) {
    onUpdate(draft => {
      const nextName = outputLabel(output);
      const hasWheel = chordParts(output).some(v => v.startsWith('wheel:'));
      if (existingIndex !== null && draft.actions[existingIndex]) {
        const current = draft.actions[existingIndex];
        const prevAuto = !current.name.trim() || current.name === outputLabel(current.output);
        current.output = output;
        if (prevAuto) current.name = nextName;
        if (!hasWheel) current.repeat_ms = null;
      } else {
        const currentPad = draft.gamepad_bindings ?? gamepadBindings;
        const padIndex = currentPad.findIndex(item => item.input === control);
        if (padIndex >= 0 && virtual) {
          (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(padIndex, 1);
        }
        draft.actions.push({
          name: nextName,
          input: control,
          output,
          trigger: 'down',
          threshold: 0.5,
        });
      }
    });
  }

  function assignPendingAction(actionIndex: number, control: string) {
    onUpdate(draft => {
      const target = draft.actions[actionIndex];
      if (!target) return;
      target.input = control;
      if (virtual) {
        const currentPad = draft.gamepad_bindings ?? gamepadBindings;
        const padIndex = currentPad.findIndex(item => item.input === control && item.output === control && !hasDelay(item));
        if (padIndex >= 0) {
          (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(padIndex, 1);
        }
      }
    });
  }

  function renameAction(index: number, name: string) {
    onUpdate(draft => {
      const target = draft.actions[index];
      if (target) target.name = name;
    });
  }

  function applyTemplate(templateId: string) {
    const group = actionTemplates.find(item => item.id === templateId);
    if (!group) return;
    onUpdate(draft => {
      const existing = new Set(draft.actions.map(item => `${item.name}|${item.output}`));
      for (const preset of group.items) {
        if (draft.actions.length >= 128) break;
        if (existing.has(`${preset.name}|${preset.output}`)) continue;
        draft.actions.push({
          name: preset.name,
          input: '',
          output: preset.output,
          trigger: 'down',
          threshold: 0.5,
        });
      }
    });
  }

  function quickGamepadBind(input: string, targetControl: string, existingIndex: number | null) {
    if (padLayout.sticks.includes(input) !== padLayout.sticks.includes(targetControl)) return;
    onUpdate(draft => {
      const list = (draft.gamepad_bindings ??= structuredClone(gamepadBindings));
      if (existingIndex !== null && list[existingIndex]) {
        list[existingIndex] = {...list[existingIndex], input, output: targetControl};
      } else {
        const actionIndex = draft.actions.findIndex(item => item.input === input);
        if (actionIndex >= 0 && !actionUsers(overviewBase, draft.actions[actionIndex]).length) {
          draft.actions.splice(actionIndex, 1);
        }
        list.push({input, output: targetControl});
      }
    });
  }

  function applyStickPreset(stick: 'left_stick' | 'right_stick', preset: 'wasd' | 'arrows') {
    const items =
      preset === 'wasd'
        ? [
            {part: 'up', name: '前进', output: 'key:W'},
            {part: 'down', name: '后退', output: 'key:S'},
            {part: 'left', name: '左移', output: 'key:A'},
            {part: 'right', name: '右移', output: 'key:D'},
          ]
        : [
            {part: 'up', name: '方向上', output: 'key:UP'},
            {part: 'down', name: '方向下', output: 'key:DOWN'},
            {part: 'left', name: '方向左', output: 'key:LEFT'},
            {part: 'right', name: '方向右', output: 'key:RIGHT'},
          ];
    onUpdate(draft => {
      for (const item of items) {
        if (draft.actions.length >= 128) break;
        const input = `${stick}_${item.part}`;
        if (draft.actions.some(a => a.input === input)) continue;
        draft.actions.push({
          name: item.name,
          input,
          output: item.output,
          trigger: 'down',
          threshold: 0.25,
        });
      }
    });
  }

  function fillGamepad() {
    onUpdate(draft => {
      draft.gamepad_bindings = fillStandardGamepadBindings(
        draft.virtual_gamepad,
        draft.gamepad_bindings ?? gamepadBindings,
        draft.actions,
      );
    });
  }

  return (
    <>
      {unavailable&&<p role="status" className="studio-muted" translate="no">{unavailable}</p>}
      {view === 'actions' ? (
        <section aria-label="手柄映射概览" data-pad-zone="mapping-overview">
          {!layerId && !touchOnly && <RadialMenus key={profileId} profile={profile} device={device} blocked={blocked}
            onUpdate={onUpdate} capture={capture} onCaptureOutput={onCaptureOutput}
            onAssignEscape={onAssignEscape} onCancelCapture={onCancelCapture}/>}
          {status && status.profile_id===profileId && (status.emitting || status.state==='faulted') &&
            <MappingStatusPanel status={status} profileId={profileId} />}
          <SimpleMappingView onResetInput={onResetInput} initialTouch={initialTouch} initialStick={initialStick}
            profile={overview.profile}
            baseProfile={overviewBase}
            layerId={layerId}
            layerName={overview.layer?.name}
            entries={overview.entries}
            device={device}
            status={live}
            blocked={blocked}
            canAdd={canAdd}
            canFillGamepad={canFillGamepad}
            capture={capture}
            uiMode={uiMode}
            onUiMode={onUiMode}
            onUpdate={onUpdate}
            onEditBase={onEditBase}
            onOverviewSetting={onOverviewSetting}
            onFillGamepad={fillGamepad}
            onOpen={openOverviewEntry}
            onAdd={addAction}
            onQuickBind={quickBind}
            onAssignPending={assignPendingAction}
            onRenameAction={renameAction}
            onApplyTemplate={applyTemplate}
            onApplyStickPreset={applyStickPreset}
            onBatch={onBatch}
            onOpenGameActions={onTab ? () => onTab('gameActions') : undefined}
            onQuickGamepadBind={quickGamepadBind}
            onRemoveAction={index => {
              const target = profile.actions[index];
              if (target && !layerId && actionUsers(overviewBase, target).length) {
                onEdit(index);
                return;
              }
              const input = target && chordParts(target.input).length === 1 ? target.input : '';
              const physical = physicalControl(input);
              const restoredControl = padLayout.sticks.includes(physical) ? input : physical;
              onUpdate(draft => {
                draft.actions.splice(index, 1);
                if (
                  virtual &&
                  restoredControl &&
                  gamepadOutputs.includes(restoredControl) &&
                  !draft.actions.some(action => action.input === input) &&
                  !(draft.gamepad_bindings ?? gamepadBindings).some(
                    b => b.input === restoredControl || b.output === restoredControl,
                  )
                ) {
                  (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).push({
                    input: restoredControl,
                    output: restoredControl,
                  });
                }
              });
              onCancelCapture();
            }}
            onRemoveGamepad={index => {
              onUpdate(draft => {
                (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(index, 1);
              });
            }}
            onRemoveMotion={(kind, index) => {
              onUpdate(draft => {
                if (kind === 'motion') draft.gyro.motion.bindings.splice(index, 1);
                else draft.gyro.motion.turns.splice(index, 1);
              });
            }}
            onCaptureOutput={onCaptureOutput}
            onCancelCapture={onCancelCapture}
            onAssignEscape={onAssignEscape}
          />
        </section>
      ) : (
        <GameActionsView
          profile={profile}
          baseProfile={overviewBase}
          layerId={layerId}
          device={device}
          blocked={blocked}
          canAdd={canAdd}
          canFillGamepad={canFillGamepad}
          capture={capture}
          touchOnly={touchOnly}
          onClearTouch={onClearTouch}
          onCapture={onCapture}
          onCaptureOutput={onCaptureOutput}
          onCancelCapture={onCancelCapture}
          onAssignEscape={onAssignEscape}
          onBatch={onBatch}
          onFillGamepad={fillGamepad}
          onOpenController={onTab ? () => onTab('actions') : undefined}
          onUpdate={onUpdate}
          onEdit={onEdit}
          onEditGamepad={editGamepad}
        />
      )}

      {extra && (!passthrough || extra.action.kind === 'turn') && (
        <MotionActionEditor
          inputLayout={layout}
          action={extra.action}
          blocked={blocked}
          onClose={() => setExtra(null)}
          onSave={action => {
            onUpdate(draft => {
              const motion = draft.gyro.motion;
              if (action.kind === 'motion') {
                if (extra.index === null) motion.bindings.push(action.value);
                else motion.bindings[extra.index] = action.value;
              } else {
                if (extra.index === null) motion.turns.push(action.value);
                else motion.turns[extra.index] = action.value;
              }
            });
            setExtra(null);
          }}
        />
      )}
    </>
  );
}
