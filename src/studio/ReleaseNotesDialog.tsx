import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.33.0';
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
          <h3>按型号查看手柄连接方法</h3>
          <ul>
            <li>首次连接时，或点击左上角手柄卡片进入「连接助手」，搜索品牌或型号，查看推荐模式、切换步骤、体感和扩展键支持情况。</li>
            <li>天王星 8K 使用接收器黄灯模式，光剑 Plus 使用 DS4 模式和触摸板滑动。黑武士 3 Pro 和 4 Pro 要使用体感和独立扩展键，建议切到 DInput。</li>
            <li>型号指引区分「MS 实测」和「驱动支持」。连接助手会分别提示是否识别到体感接口、是否收到采样，以及最近是否检测到手柄转动。</li>
            <li>修正了部分 Switch 手柄的截图键被误判为独立背键的问题。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
