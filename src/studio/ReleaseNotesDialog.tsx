import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.39.0';
const RELEASE_NOTES_STORAGE_KEY = 'motion-studio-seen-release-notes';

export function hasSeenReleaseNotes(): boolean {
  try {
    return localStorage.getItem(RELEASE_NOTES_STORAGE_KEY) === RELEASE_NOTES_VERSION;
  } catch {
    return true;
  }
}

export function markReleaseNotesSeen(): void {
  try {
    localStorage.setItem(RELEASE_NOTES_STORAGE_KEY, RELEASE_NOTES_VERSION);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function ReleaseNotesDialog({onClose}: {onClose: () => void}) {
  return (
    <Dialog
      title="本次更新说明"
      description={'Motion Studio v' + RELEASE_NOTES_VERSION}
      className={styles.dialog}
      onClose={onClose}
      actions={
        <button type="button" className="primary-btn" onClick={onClose}>
          我知道了
        </button>
      }
    >
      <div className={styles.content}>
        <section className={styles.highlights}>
          <h3>内置 Steam Controller 2 控制中心</h3>
          <ul>
            <li>在「设备输入」选择手柄，打开控制中心，分别设置左右触摸板，再到「按键映射」绑定触摸和按下。</li>
            <li>可用摇杆触摸或握把感应开启体感，在「手柄实验室」检查双板压力和电容感应。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
