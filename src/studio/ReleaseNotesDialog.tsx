import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.29.2';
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
        <section className={styles.highlights} aria-label="体验升级亮点">
          <h3>开镜切层与快速转向</h3>
          <ul>
            <li>修复开镜或退出开镜时，另一侧摇杆的死区变化打断快速转向的问题。</li>
            <li>左右摇杆均适用。可以保留开镜层的独立死区，无需修改现有配置。</li>
            <li>如果切层改变了用于转向的摇杆死区，仍需回中再拨动，避免误触发。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
