import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.37.0';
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
          <h3>DualSense 重连与音频恢复</h3>
          <ul>
            <li>重连前检查旧虚拟设备是否已释放。USB 音频回传异常时尝试恢复一次，避免重复创建播放线程。</li>
            <li>如果重连后声音卡顿，请先导出诊断，再到「系统设置 → 运行与恢复」选择「停止映射并修复虚拟 DualSense」。修复后手动启动映射。</li>
          </ul>
        </section>
        <section className={styles.highlights}>
          <h3>长期诊断与驱动清理</h3>
          <ul>
            <li>导出诊断包含最近两小时内的资源、映射和音频统计。历史记录保存在内存中，退出 MS 后清空。</li>
            <li>手动卸载安装版时可选择清理驱动。正常更新保留驱动。如果便携版或其他软件仍在使用，请取消勾选对应驱动。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
