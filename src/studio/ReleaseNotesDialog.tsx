import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.36.0';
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
          <h3>从便携版迁移到安装版</h3>
          <ul>
            <li>推荐日常使用安装版。便携版继续提供下载和更新，是否迁移由你决定。</li>
            <li>保存配置后，在便携版「系统设置 → 版本与数据」选择「迁移到安装版」。从托盘完全退出后，启动 v0.36.0 或更高版本的安装版。</li>
            <li>使用旧便携版时，也可先退出，再在安装版选择「从便携版迁移」，选中原便携版文件夹。</li>
          </ul>
        </section>
        <section className={styles.highlights}>
          <h3>数据备份与恢复</h3>
          <ul>
            <li>迁移保留便携版原文件。安装版已有数据会先备份再替换，不会合并。可在「版本与数据」恢复迁移前的备份。</li>
            <li>迁移和备份包含游戏配置、历史版本、设置、训练记录和滤波器库。插件程序、驱动和快捷方式保持不变。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
