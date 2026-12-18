import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.30.0';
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
          <h3>手柄选择与连接排查</h3>
          <ul>
            <li>点击左上角的手柄，在列表中选择要用的设备。连接助手会显示读取状态、连接方法和排查摘要。</li>
            <li>按键、摇杆、扳机、体感和背键测试已移至「实时输入」。</li>
            <li>可为每只手柄单独设置映射时隐藏。连接助手会列出 HID 和 XUSB 接口，映射后可查看规则核验结果。</li>
            <li>修复共享接收器下可能误隐藏其他手柄的问题。无法自动区分时，可手动指定游戏接口。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
