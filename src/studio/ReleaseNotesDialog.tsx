import {Dialog} from './Controls';
import styles from './ReleaseNotesDialog.module.css';

export const RELEASE_NOTES_VERSION = '0.35.0';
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
          <h3>游戏摇杆测量与补偿复测</h3>
          <ul>
            <li>在允许录屏和自动输入的训练场，先启动映射再打开游戏。选择游戏窗口，自动测量右摇杆水平响应、死区和半杆转速。</li>
            <li>勾选「补偿后自动复测」可对比两轮实测曲线和平均线性误差。确认后再写入线性补偿草稿。画面只在本机内存中分析。</li>
          </ul>
        </section>
        <section className={styles.highlights}>
          <h3>手柄实验室与高频输出</h3>
          <ul>
            <li>新增 IMU 三轴统计、静置重力和六面检测。可估算 ±1 g 附近的比例偏差和零偏，支持复制分析报告。</li>
            <li>在「频率与抖动」对比输入轮询、映射计算和输出提交的实测频率与间隔。支持冻结读数和查看最近 30 秒的趋势。</li>
            <li>输入轮询和固定输出上限提高到 8000 Hz，默认值不变。高频会增加处理器占用，实际硬件回报和游戏读取频率可能不同。</li>
          </ul>
        </section>
        <section className={styles.highlights}>
          <h3>曲线、插件与手柄兼容性</h3>
          <ul>
            <li>贝塞尔、加速和摇杆响应等曲线支持复制、粘贴、从文件导入和导入预览。</li>
            <li>除体感训练场外，官方插件随 MS 安装和更新。卸载后可离线重装，后续升级保留卸载选择。旧版已停用的插件可选择恢复使用。</li>
            <li>按当前实体手柄选择飞智和 DualSense 专属反馈。换用其他手柄时保留配置，跳过不匹配的专属功能。</li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
