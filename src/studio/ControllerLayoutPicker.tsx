import {useSyncExternalStore} from 'react';
import {isTriton} from './steam-controller';
import {
  controllerModel,
  detectedLayout,
  type ControllerIdentity,
  type ControllerLayout,
  type ControllerModelId,
} from './controller-layout';
import styles from './ControllerStatusSvg.module.css';

type LayoutPreference = ControllerLayout | 'auto';
type ModelPreference = ControllerModelId | 'auto';

const layoutKey = 'motion-studio.controller-layout';
const modelKey = 'motion-studio.controller-model-3d';
const changed = new EventTarget();

const VALID_MODELS: readonly ControllerModelId[] = [
  'dualSense',
  'xboxOne',
  'switchPro',
  'steamController',
  'dualShock4',
  'xbox360',
];

function subscribe(update: () => void) {
  changed.addEventListener('change', update);
  window.addEventListener('storage', update);
  return () => {
    changed.removeEventListener('change', update);
    window.removeEventListener('storage', update);
  };
}

function layoutPreference(): LayoutPreference {
  try {
    const value = localStorage.getItem(layoutKey);
    return value === 'xbox' || value === 'ps' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

function modelPreference(): ModelPreference {
  try {
    const value = localStorage.getItem(modelKey);
    if (value && (VALID_MODELS as readonly string[]).includes(value)) {
      return value as ControllerModelId;
    }
    const legacy = localStorage.getItem(layoutKey);
    if (legacy === 'ps') return 'dualSense';
    if (legacy === 'xbox') return 'xboxOne';
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function resolveControllerModel(
  choice: ModelPreference,
  device?: ControllerIdentity | null,
): ControllerModelId {
  if (choice !== 'auto') return choice;
  if (device) return controllerModel(device);
  return 'dualSense';
}

export function useControllerModel(device?: ControllerIdentity | null): ControllerModelId {
  const choice = useSyncExternalStore(subscribe, modelPreference, () =>
    device ? controllerModel(device) : 'dualSense',
  );
  return resolveControllerModel(choice, device);
}

export function useControllerLayout(device?: ControllerIdentity | null): ControllerLayout {
  const modelPref = useSyncExternalStore(subscribe, modelPreference, () => 'auto' as ModelPreference);
  const layoutPref = useSyncExternalStore(subscribe, layoutPreference, () => 'auto' as LayoutPreference);
  if (modelPref !== 'auto') {
    return modelPref === 'dualSense' || modelPref === 'dualShock4' ? 'ps' : 'xbox';
  }
  return layoutPref === 'auto' || isTriton(device) ? detectedLayout(device) : layoutPref;
}

export function ControllerLayoutPicker({device}: {device?: ControllerIdentity | null}) {
  const choice = useSyncExternalStore(subscribe, modelPreference, () => 'auto' as ModelPreference);
  return (
    <label className={styles.layoutPicker}>
      <span>手柄模型</span>
      <select
        aria-label="手柄模型"
        value={choice}
        onChange={event => {
          const next = event.currentTarget.value as ModelPreference;
          try {
            localStorage.setItem(modelKey, next);
            if (next === 'dualSense' || next === 'dualShock4') {
              localStorage.setItem(layoutKey, 'ps');
            } else if (next === 'auto') {
              localStorage.setItem(layoutKey, 'auto');
            } else {
              localStorage.setItem(layoutKey, 'xbox');
            }
          } catch {
            // Keep interactive switching resilient when storage is blocked.
          }
          changed.dispatchEvent(new Event('change'));
        }}
      >
        <option value="auto">跟随设备</option>
        <option value="dualSense" translate="no">DualSense (PS5)</option>
        <option value="xboxOne" translate="no">Xbox Series</option>
        <option value="switchPro" translate="no">Switch Pro</option>
        <option value="steamController" translate="no">Steam Controller 2</option>
        <option value="dualShock4" translate="no">DualShock 4</option>
        <option value="xbox360" translate="no">Xbox 360</option>
      </select>
    </label>
  );
}
