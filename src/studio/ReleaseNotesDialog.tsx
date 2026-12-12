import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.20.7';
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
          <h3>本次更新亮点</h3>
          <ul>
            <li>游戏动作支持按触发方式编辑命令，并可为动作和切层分别设置触觉反馈。</li>
            <li>动作列表可分享 Xbox 或 PlayStation 风格的分布图，支持复制或另存为 PNG。</li>
            <li>在「快捷键」中调整映射启停、搜索、保存和应用按键，支持恢复默认。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
