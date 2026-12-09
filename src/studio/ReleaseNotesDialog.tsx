import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '2026-ux-steam-layers-v1';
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
      description="我们对界面交互与配置层机制进行了大幅简化，帮助你更快上手和维护每个游戏的键位。"
      className={styles.dialog}
      onClose={onClose}
      actions={
        <button type="button" className="primary-btn" onClick={onClose}>
          我知道了
        </button>
      }
    >
      <div className={styles.content}>
        <section className={styles.breaking} aria-label="重要变更说明">
          <h3>重要变更：配置层已改版（不兼容旧版复杂条件）</h3>
          <p>
            配置层现已精简为类似 Steam Input 的「操作集层」模式：移除旧版多条件与/或组合、游戏动作条件、独立退出键、手动优先级等繁琐项。
            现在只需通过基础层按键动作（按住 / 切换 / 进入 / 退出）或单个按键即可控制，多层叠加时后启用的层自动优先。
          </p>
          <p className={styles.breakingTip}>
            如果旧配置里用到了复杂条件层，请打开「管理层」点击「清除旧条件并重设」，重新选择触发按键即可。
          </p>
        </section>

        <section className={styles.highlights} aria-label="体验升级亮点">
          <h3>主要交互优化</h3>
          <ul>
            <li>
              <strong>全局「简洁 / 专业」模式</strong>：顶部一键切换；自动隐藏当前输出方式不需要的设置项，并内嵌了体感与扳机实时输入预览。
            </li>
            <li>
              <strong>「游戏动作」与手柄图双向联动</strong>：支持模板起步、快速录入、点选动作直绑手柄按键，以及一键换键与重排手柄布局。
            </li>
            <li>
              <strong>更轻快的配置管理</strong>：顶部改为轻量下拉切换与快捷改名/复制，底部合并为「保存并应用」，配置库点击即可直接进入编辑。
            </li>
            <li>
              <strong>「桌面」分组与按游戏自动切换</strong>：内置「桌面」分组存放通用与直通配置；光标与快捷键自动切换直接归属到各个游戏，无需手动开启全局/专用开关。
            </li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
