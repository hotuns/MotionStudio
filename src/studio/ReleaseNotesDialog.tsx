import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.32.0';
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
          <h3>DualSense 游戏反馈可独立调节</h3>
          <ul>
            <li>选择虚拟 DualSense 输出，在「DualSense 控制中心 → 游戏反馈」开启原生反馈。普通震动、音圈触觉、游戏自适应扳机、扬声器和灯光都可以单独开关。</li>
            <li>游戏音效沿用「手柄音频」里设置的扬声器音量。只想保留震动和扳机手感时，可以单独关闭扬声器。</li>
            <li>USB 或蓝牙音频中断时，按键映射和其他可用反馈继续运行。「游戏反馈」会显示受影响的功能和原因。检查连接后，重新开启映射即可重试。</li>
            <li>关闭原生反馈会恢复之前的普通震动开关。切换到 DualSense 时会保留飞智设置，可在更新后的飞智控制中心恢复。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
