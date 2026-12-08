import {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {t} from '../i18n';
import {controllerConnectionHint, hasPhysicalRawInput} from '../controller-discovery';
import type {Snapshot} from '../types';
import {Dialog} from './Controls';
import {StudioIcon} from './StudioIcon';
import styles from './CurrentController.module.css';

type Props = {
  snapshot: Snapshot | null;
  devicePath: string;
  blocked: boolean;
  canSelect: boolean;
  canScan: boolean;
  onSelect: (path: string) => void;
  onScan: () => Promise<void>;
  onDevices: () => void;
};

export function CurrentController({snapshot,devicePath,blocked,canSelect,canScan,onSelect,onScan,onDevices}: Props) {
  const [open,setOpen] = useState(false);
  const [error,setError] = useState('');
  const infoId = useId();
  const status = snapshot?.status;
  const ready = !!snapshot?.engine_ready;
  const waiting = ready && status?.state === 'waiting';
  const devices = (snapshot?.devices ?? []).filter(d => d.gamepad && d.path && d.origin !== 'virtual');
  // The open interface can remain usable while the enumerated list is being refreshed.
  const live = ready && !waiting && status?.state !== 'faulted' && status?.device?.gamepad && status.device.origin !== 'virtual'
    ? status?.device : null;
  const last = useRef<{path:string;name:string} | null>(null);
  const livePath = live?.path, liveName = live?.name;
  useEffect(() => {
    if (livePath && liveName) last.current = {path:livePath,name:liveName};
  }, [livePath,liveName]);
  const reconnecting = waiting && last.current?.path === devicePath;
  const current = live ?? devices.find(d => d.path === devicePath);
  const connected = ready && !waiting && !!current && !current.open_error;
  const state = !ready ? '引擎未就绪' : reconnecting ? '等待重连' : waiting ? '等待连接' : current?.open_error ? '无法读取'
    : connected ? '已连接' : devices.length ? '未选择手柄' : hasPhysicalRawInput(snapshot?.devices) ? '未识别手柄' : '未连接';
  const name = (reconnecting && last.current?.name) || current?.name || t(!ready ? '当前手柄' : devices.length ? '选择手柄' : '检测手柄');
  const close = () => setOpen(false);

  return <>
    <button type="button" className={styles.trigger} aria-label={t('当前手柄')} aria-describedby={infoId}
      aria-haspopup="dialog" aria-expanded={open} disabled={blocked} title={name + ' · ' + t(state)}
      onClick={() => {setError('');setOpen(true);}} data-connected={connected}>
      <span id={infoId} className={styles.info}>
        <span className={styles.status}>
          <StudioIcon name="controllerStatus" size={17}/><span>{t(state)}</span>
          <svg className={styles.chevron} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
            <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </span>
        <strong translate="no">{name}</strong>
      </span>
    </button>
    {open && createPortal(<Dialog title="当前手柄" onClose={close} className={styles.dialog} error={error}
      actions={<>
        <button type="button" className="secondary-btn" disabled={!canScan}
          onClick={()=>{setError('');void onScan().catch(e=>setError(String(e)));}}>
          <StudioIcon name="refresh" size={16}/>重新检测
        </button>
        <button type="button" className="primary-btn" disabled={blocked} onClick={() => {close();onDevices();}}>
          设备输入<StudioIcon name="arrow" size={16}/>
        </button>
      </>}>
      {!ready ? <p>引擎未就绪</p> : <>
        {!canSelect && !blocked && <p>{waiting ? '取消等待后可切换手柄。' : '停止映射后可切换手柄或重新检测。'}</p>}
        {waiting && <p>等待手柄连接</p>}
        {!devices.length && !live && <p>{controllerConnectionHint(snapshot?.devices)}</p>}
        <div className={styles.list}>
          {(live ? [live,...devices.filter(d => d.path !== live.path)] : devices).map(item => {
            const selected = item.path === current?.path;
            return <button type="button" key={item.path} className={styles.row} aria-pressed={selected}
              disabled={!canSelect || !!item.open_error} title={item.open_error || item.name}
              onClick={() => {close();if (!selected) onSelect(item.path);}}>
              <StudioIcon name="controllerStatus" size={22}/>
              <span>
                <strong translate="no">{item.name}</strong>
                <small>{item.open_error ? '无法读取' : item.gyro ? '体感可用' : '无体感'} · {item.buttons.length} 键 · 设备 #{item.id}</small>
              </span>
              {selected && <StudioIcon name="check" size={17}/>}
            </button>;
          })}
        </div>
      </>}
    </Dialog>,document.body)}
  </>;
}
