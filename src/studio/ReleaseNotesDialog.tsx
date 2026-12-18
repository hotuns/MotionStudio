import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.31.0';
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
          <h3>飞智控制中心与原生手柄输入</h3>
          <ul>
            <li>新增可选实验性插件「飞智控制中心」。可在「系统设置 → 插件」中安装。请使用 USB 或 2.4 GHz 接收器连接。八爪鱼 4 需使用 DInput 模式，蓝牙暂不支持专用反馈。</li>
            <li>八爪鱼 4 与八爪鱼 5 支持独立调节左右自适应扳机，提供 12 种预设并支持实时预览。</li>
            <li>八爪鱼 6 Pro 支持测试四音圈反馈并调整普通震动。开启四音圈后可为按键映射或游戏动作指定反馈位置与手感。例如把开火映射到鼠标左键，再给右扳机选「击发冲击」。</li>
            <li>使用虚拟 DualSense 输出时，可跟随游戏的扳机效果和握把触觉反馈。游戏需支持对应效果，八爪鱼 6 Pro 通过振动模拟扳机效果。</li>
            <li>如果八爪鱼 6 Pro 联名款在 SDL 下缺少体感或背键，点击左上角手柄卡片，在「连接助手」中尝试「原生 HID · 实验性」。已适配机型可读取底部两键，兼容性取决于固件。</li>
            <li>已识别的八爪鱼 6 Pro 在 SDL 和原生 HID 下共用 M1 至 M4、LM、RM 键名。通用背键和扩展键的简写改为 LP、RP 和 EXT。切换输入方式时保留原有绑定。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
