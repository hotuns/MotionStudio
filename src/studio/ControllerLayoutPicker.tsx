import {useSyncExternalStore} from 'react';
import {isTriton} from './steam-controller';
import {detectedLayout, type ControllerIdentity, type ControllerLayout} from './controller-layout';
import styles from './ControllerStatusSvg.module.css';

type Preference = ControllerLayout | 'auto';
const key = 'motion-studio.controller-layout';
const changed = new EventTarget();

function subscribe(update: () => void) {
  changed.addEventListener('change', update);
  window.addEventListener('storage', update);
  return () => {
    changed.removeEventListener('change', update);
    window.removeEventListener('storage', update);
  };
}

function preference(): Preference {
  const value = localStorage.getItem(key);
  return value === 'xbox' || value === 'ps' ? value : 'auto';
}

export function useControllerLayout(device?: ControllerIdentity | null) {
  const choice = useSyncExternalStore(subscribe, preference);
  return choice === 'auto' || isTriton(device) ? detectedLayout(device) : choice;
}

export function ControllerLayoutPicker({device}: {device?: ControllerIdentity | null}) {
  const choice = useSyncExternalStore(subscribe, preference);
  if (isTriton(device)) return <span className={styles.layoutPicker}>Steam Controller 2</span>;
  return <label className={styles.layoutPicker}>
    <span>按键布局</span>
    <select value={choice} onChange={event => {
      localStorage.setItem(key, event.currentTarget.value);
      changed.dispatchEvent(new Event('change'));
    }}>
      <option value="auto">跟随设备</option>
      <option value="xbox">Xbox</option>
      <option value="ps">PlayStation</option>
    </select>
  </label>;
}
