import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '2026-ux-curves-themes-v2';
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
      description="全新双主机风格主题、摇杆与体感统一响应曲线，以及更利落的设置分组与按键录入体验。"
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
            <li>
              <strong>暗色 Xbox / 亮色 PS5 双风格主题</strong>：暗色模式改用 Xbox 炭黑磁贴与标志绿，亮色模式改用 PlayStation 5 陶瓷冷白与圆润蓝光胶囊，左下角一键切换。
            </li>
            <li>
              <strong>摇杆与体感曲线全面统一 + 一键同步</strong>：左/右摇杆、摇杆鼠标与体感全部改用「线性 / 缓慢 / 激进 / S 型 / 自定义」五图形按钮与曲线强度滑块，体感支持一键同步右摇杆或摇杆鼠标曲线；贝塞尔编辑改为双击加点并加入磁吸抓取，大幅减少误触。
            </li>
            <li>
              <strong>专业模式新增体感「高速加速（慢速 1×）」</strong>：专业模式下可切换为慢速严格保持 1× 基础灵敏度、超过起点转速才提速的加速模式，并支持原生「转速 → 倍率」贝塞尔自由绘制。
            </li>
            <li>
              <strong>设置分组精简与条件隐藏</strong>：体感顶部合并开关、输出、控制方式与灵敏度，按条件自动隐藏无关的扳机阈值、反死区与线性补偿；精简体感防抖/瞄准辅助、摇杆防回弹/区域与快速转向分组。
            </li>
            <li>
              <strong>动作列表支持直录手柄输出</strong>：在「游戏动作」点击游戏键位可直接同时监听键盘、鼠标与手柄按键录入，也保留了右侧快捷点选菜单。
            </li>
          </ul>
        </section>

        <section className={styles.breaking} aria-label="重要变更说明">
          <h3>老版本升级提示</h3>
          <p className={styles.breakingTip}>
            若从更早版本升级且旧配置包含复杂条件配置层，请打开「管理层」点击「清除旧条件并重设」，重新选择触发按键即可适配新版 Steam Input 风格操作层。
          </p>
        </section>
      </div>
    </Dialog>
  );
}
