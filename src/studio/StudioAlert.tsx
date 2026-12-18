import {useState} from 'react';
import {t} from '../i18n';
import {StudioIcon} from './StudioIcon';
import type {StudioPage} from './StudioShell';
import styles from './StudioAlert.module.css';

type Props = {
  title: string;
  message: string;
  onNavigate: (page: StudioPage) => void;
  onDismiss?: () => void;
};

export function StudioAlert({title, message, onNavigate, onDismiss}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'failed'>('idle');
  const driver = /HIDMaestro|HidHide|usbip|USB\/IP|驱动|自动隐藏/i.test(message);
  const input = !driver && /手柄接口|设备输入|手柄已断开|实体手柄/.test(message);
  const handshake = /HIDMaestro.*(握手|输出释放保护|协议不匹配)/i.test(message);
  const text = t(message);
  const detail = handshake ? text.search(/[（(]HID=/) : -1;
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('done');
    } catch {
      setCopyState('failed');
    }
  }
  return <aside className={styles.alert} data-collapsed={collapsed}>
    <StudioIcon name="alert" size={19}/>
    <div className={styles.body} role="alert" aria-atomic="true">
      <strong>{title}</strong>
      {!collapsed && <div className={styles.message}>{detail < 0 ? text : text.slice(0, detail).trimEnd()}</div>}
      {!collapsed && handshake && <div className={styles.hint}>请先重试映射。若仍失败，请到「输出与隐藏 → 键鼠与虚拟手柄输出」查看驱动详情。</div>}
      {!collapsed && detail >= 0 && <details className={styles.details}>
        <summary>技术详情</summary><code>{text.slice(detail)}</code>
      </details>}
    </div>
    <div className={styles.actions}>
      {!collapsed && <>
        {driver ? <button type="button" onClick={()=>onNavigate('components')}>输出与隐藏</button>
          : input ? <button type="button" onClick={()=>onNavigate('controllerStatus')}>设备输入</button>
          : !onDismiss && <button type="button" onClick={()=>onNavigate('settings')}>系统设置</button>}
        <button type="button" onClick={copy} aria-live="polite">
          {copyState==='done' ? '已复制' : copyState==='failed' ? '无法写入剪贴板' : '复制错误'}
        </button>
      </>}
      {onDismiss ? <button type="button" aria-label="关闭提示" onClick={onDismiss}><StudioIcon name="close" size={15}/></button>
        : <button type="button" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
          {collapsed ? '查看错误' : '收起'}
        </button>}
    </div>
  </aside>;
}
