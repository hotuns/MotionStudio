import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.34.0';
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
          <h3>在 MS 里检查虚拟手柄输出</h3>
          <ul>
            <li>启动映射，展开「动作映射 → 实时映射状态」，按住按键或推动摇杆，对照「MS 发送」和「Windows 回读」。支持 Xbox 360、DualShock 4 和 DualSense。</li>
            <li>独立检测进程会检查实体手柄接口是否仍可访问，并为 Xbox 输出显示 XInput 槽位的读数匹配情况，帮助排查双重输入或游戏无响应。</li>
            <li>时间线默认收起，展开后可滚动查看最近 80 条变化。暂停时间线时，实时读数继续更新。</li>
            <li>请先启动映射，再打开游戏。若游戏已在运行，请退出后重新打开。Windows 回读无法确认游戏是否收到输入。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
