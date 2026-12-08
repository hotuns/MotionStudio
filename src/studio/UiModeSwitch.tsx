import styles from './UiModeSwitch.module.css';
import type {UiMode} from './ui-mode';

type Props = {
  mode: UiMode;
  onChange: (mode: UiMode) => void;
  compact?: boolean;
  disabled?: boolean;
};

export function UiModeSwitch({mode, onChange, compact = false, disabled = false}: Props) {
  return (
    <div className={[styles.switcher, compact && styles.compact].filter(Boolean).join(' ')} role="group" aria-label="界面模式">
      <button type="button" aria-pressed={mode === 'simple'} disabled={disabled} onClick={() => onChange('simple')}>
        简洁
      </button>
      <button type="button" aria-pressed={mode === 'pro'} disabled={disabled} onClick={() => onChange('pro')}>
        专业
      </button>
    </div>
  );
}
