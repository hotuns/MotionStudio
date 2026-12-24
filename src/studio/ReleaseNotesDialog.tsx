import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.38.0';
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
          <h3>暂停映射，虚拟手柄保持连接</h3>
          <ul>
            <li>游戏中需要暂时停用映射时，点击顶栏的暂停按钮。虚拟手柄会回中，点击恢复即可继续。停止映射会释放虚拟设备。</li>
            <li>实体手柄掉线后，默认等待原手柄重连，保留虚拟手柄和虚拟 DualSense 音频设备。开启断开自动停止后，掉线仍会结束映射。</li>
          </ul>
        </section>
        <section className={styles.highlights}>
          <h3>快捷键默认关闭</h3>
          <ul>
            <li>升级后保留已有绑定。请在「系统设置 → 快捷键」开启总开关，需要用 F12 停止映射时，请确认停止键已绑定 F12。</li>
            <li>启动或重连时不再自动进入手柄操作模式。需要时请点击「手柄操作界面」。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
