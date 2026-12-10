import { useEffect, useRef, useState, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { controllerConnectionHint } from '../controller-discovery';
import { buttonNames, labels, type Device, type Snapshot, type Status } from '../types';
import { DeviceMonitor } from './DeviceMonitor';
import { SignalMonitor } from './SignalMonitor';
import { StickPrecision } from './StickPrecision';
import { StudioIcon } from './StudioIcon';
import styles from './DevicePage.module.css';
import motionStyles from './MotionControls.module.css';

export default function DevicePage({ snapshot, devicePath, device, active, busy, canObserve, canSelect, canScan, calibration, revealCalibration, onSelect, onObserve, onStop, onScan, onSettings }: {
  snapshot: Snapshot | null;
  devicePath: string;
  device?: Device | null;
  active: boolean;
  busy: boolean;
  canObserve: boolean;
  canSelect: boolean;
  canScan: boolean;
  calibration?: ReactNode;
  revealCalibration: boolean;
  onSelect: (path: string) => void;
  onObserve: () => void;
  onStop: () => void;
  onScan: () => void;
  onSettings: () => void;
}) {
  const [sample, setSample] = useState<{ status: Status; received: number; restartCount?: number }>();
  const restartCount = snapshot?.restart_count;
  const calibrationDetails = useRef<HTMLDetailsElement>(null);
  const hasCalibration = !!calibration;
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let disposed = false;
    const subscription = listen<Status>('engine-status', ({ payload }) => {
      if (!disposed && !document.hidden) setSample({ status: payload, received: performance.now(), restartCount });
    });
    // Snapshot polling also covers engines that stop publishing or a missing event bridge.
    void subscription.catch(() => {});
    return () => {
      disposed = true;
      void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [restartCount]);
  useEffect(() => {
    const details = calibrationDetails.current;
    if (!revealCalibration || !details) return;
    details.open = true;
    const frame = requestAnimationFrame(() => details.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [revealCalibration, hasCalibration]);

  const devices = snapshot?.devices ?? [];
  const latest = snapshot?.engine_ready && sample && sample.restartCount === restartCount
    && performance.now() - sample.received < 400
    ? sample.status : snapshot?.status;
  const status = latest?.device?.path === device?.path && latest?.state !== 'faulted' && latest?.state !== 'waiting' ? latest : undefined;
  const pressed = buttonNames.filter((_, index) => status?.buttons[index]);
  const extended = buttonNames.slice(15).filter(button => device?.buttons.includes(button));
  const stats = status?.stats;
  const processed = status?.processed_axes;
  const mapping = !!latest?.emitting || !!latest?.output_backend;
  const stopLabel = latest?.state === 'preparing_output' ? '取消启动' : latest?.state === 'waiting' ? '取消等待'
    : mapping ? '停止映射' : '停止观察';
  const physical = devices.filter(entry => entry.origin !== 'virtual' && entry.gamepad);
  const inaccessible = physical.filter(entry => entry.open_error);

  return <div className={styles.page}>
    <section className={styles.connection} aria-label="连接状态">
      <div className="studio-device-controls">
        <label className="studio-field">映射使用的手柄
          <select value={devicePath} disabled={!canSelect} onChange={event => onSelect(event.target.value)}>
            <option value="" disabled={active || latest?.ui_navigation}>选择手柄接口</option>
            {devicePath && !devices.some(entry => entry.path === devicePath) &&
              <option value={devicePath}>上次选择的接口 · 等待连接</option>}
            {devices.filter(entry => entry.gamepad && entry.path).map(entry => (
              <option key={entry.id} value={entry.path} disabled={entry.origin === 'virtual' || !!entry.open_error}>
                {entry.name} · {entry.origin === 'virtual' ? '虚拟手柄' : entry.gyro ? '体感可用' : '无体感'} · {entry.buttons.length} 键
              </option>
            ))}
          </select>
        </label>
        <div className={styles.connectionActions}>
          {active
            ? <button type="button" className={mapping ? 'danger-btn' : 'secondary-btn'} disabled={busy} onClick={onStop}>
              <StudioIcon name="stop" size={16} />{stopLabel}
            </button>
            : <button type="button" className="primary-btn" disabled={!canObserve || busy} onClick={onObserve}>开始观察输入</button>}
          <button type="button" className="secondary-btn" disabled={!canScan} title={active && !canScan ? '停止后可重新检测' : undefined} onClick={onScan}>
            <StudioIcon name="refresh" size={16} />重新检测
          </button>
        </div>
      </div>
      {!physical.length && !status?.device && <p className={styles.connectionHint}>{controllerConnectionHint(devices)}</p>}
      {device && <p className={styles.connectionHint}>
        <span translate="no">{device.name}</span> · {device.gyro ? '体感可用' : '无体感'}
      </p>}
      {inaccessible.map(entry => <p className={styles.connectionError} role="alert" key={entry.id}>
        <strong translate="no">{entry.name}</strong> · {entry.open_error}
      </p>)}
      {!!inaccessible.length && <button type="button" className="secondary-btn" onClick={onSettings}>检查驱动与读取权限</button>}
      {(latest?.state === 'faulted' || latest?.state === 'waiting') && latest.message &&
        <p className={latest.state === 'faulted' ? styles.connectionError : styles.connectionHint} role={latest.state === 'faulted' ? 'alert' : 'status'}>{latest.message}</p>}
    </section>
    {device && <DeviceMonitor key={device.path + ':' + restartCount} device={device} status={status} />}
    {device && <StickPrecision key={'precision:' + device.path + ':' + restartCount} status={status} busy={busy} />}
    {device && <SignalMonitor key={'signals:' + device.path + ':' + restartCount}
      gyro={device.gyro} status={status} />}
    {calibration && <details className={styles.details} ref={calibrationDetails}>
      <summary className={styles.foldHeading}><strong>设备校准</strong><span>静止校准 · 六面校准 · 设备方向与噪声</span></summary>
      {calibration}
    </details>}
    <details className={styles.details}>
      <summary className={styles.foldHeading}><strong>输入诊断</strong><span>原始和处理后输入 · 设备接口</span></summary>
      {device && <div className={styles.diagnostics}>
        <div className={styles.deviceMeta}>
          <strong translate="no">{device.name}</strong>
          <span>设备 #{device.id}</span><span>VID {device.vendor.toString(16)} / PID {device.product.toString(16)}</span>
        </div>
        {extended.length > 0 && <div className={styles.buttonList}>
          <strong>扩展按键</strong>
          {extended.map(button => <span key={button} className={styles.buttonChip}
            data-pressed={pressed.includes(button)}>{labels[button] || button}</span>)}
        </div>}
        <dl className={styles.metrics}>
          <div><dt>体感事件</dt><dd>{stats ? Math.round(stats.gyro_hz) + ' Hz' : '—'}</dd></div>
          <div><dt>处理耗时 P99</dt><dd>{stats ? stats.process_p99_us + ' μs' : '—'}</dd></div>
          <div><dt>事件等待 P99</dt><dd>{stats ? stats.queue_p99_us + ' μs' : '—'}</dd></div>
          {stats?.queue_max_us != null && <div><dt>事件等待峰值</dt><dd>{stats.queue_max_us} μs</dd></div>}
          {stats?.gyro_host_gap_max_us != null && <div><dt>陀螺仪到达间隔峰值</dt><dd>{stats.gyro_host_gap_max_us} μs</dd></div>}
          {stats?.sdl_poll_max_us != null && <div><dt>SDL 轮询耗时峰值</dt><dd>{stats.sdl_poll_max_us} μs</dd></div>}
          {stats?.capture && <>
            <div><dt>摇杆输入后端</dt><dd>{stats.capture.xinput_slot == null ? 'SDL' : 'XInput #' + (stats.capture.xinput_slot + 1)}</dd></div>
            {!!stats.capture.xinput_packets && <>
              <div><dt>XInput 变化包数</dt><dd>{stats.capture.xinput_packets}</dd></div>
              <div><dt>回退到 SDL 次数</dt><dd>{stats.capture.xinput_fallbacks ?? 0}</dd></div>
              <div><dt>XInput 读取耗时峰值</dt><dd>{stats.capture.xinput_read_max_us ?? 0} μs</dd></div>
            </>}
            <div><dt>界面状态生成耗时峰值</dt><dd>{stats.capture.status_build_max_us ?? 0} μs</dd></div>
            {!!stats.capture.mapping_hz && <>
              <div><dt>映射计算频率</dt><dd>{stats.capture.mapping_hz} Hz</dd></div>
              <div><dt>跳过的计算步数</dt><dd>{stats.capture.mapping_skipped_ticks ?? 0}</dd></div>
              <div><dt>等待映射超时次数</dt><dd>{stats.capture.output_wait_misses ?? 0}</dd></div>
              <div><dt>映射到输出等待峰值</dt><dd>{stats.capture.output_handoff_max_us ?? 0} μs</dd></div>
              <div><dt>长间隔中与界面状态生成重叠</dt><dd>{stats.capture.long_intervals_with_status ?? 0} / {stats.output_long_intervals ?? 0}</dd></div>
              <div><dt>长间隔中包含输出快照</dt><dd>{stats.capture.long_intervals_with_writer_snapshot ?? 0} / {stats.output_long_intervals ?? 0}</dd></div>
              <div><dt>输出快照耗时峰值</dt><dd>{stats.capture.writer_snapshot_max_us ?? 0} μs</dd></div>
            </>}
            <div><dt>采集到映射等待峰值</dt><dd>{stats.capture.handoff_max_us} μs</dd></div>
            <div><dt>待映射事件数峰值</dt><dd>{stats.capture.queue_peak_events}</dd></div>
            <div><dt>采集超时次数</dt><dd>{stats.capture.poll_timeouts}</dd></div>
            <div><dt>输入重新同步次数</dt><dd>{stats.capture.stale_resyncs}</dd></div>
            <div><dt>输出停滞次数</dt><dd>{stats.capture.output_stalls ?? 0}</dd></div>
            <div><dt>输出停滞峰值</dt><dd>{((stats.capture.output_stall_max_us ?? 0) / 1000).toFixed(1)} ms</dd></div>
          </>}
          {status?.output_gamepad && stats?.feedback_tick_max_us != null && <div><dt>反馈处理耗时峰值</dt><dd>{stats.feedback_tick_max_us} μs</dd></div>}
          {stats?.input_full_batches != null && <div><dt>达到单轮事件上限次数</dt><dd>{stats.input_full_batches}</dd></div>}
          {status?.emitting && stats?.output_intervals != null && <>
            <div><dt>输入分批让出次数</dt><dd>{stats.input_budget_yields ?? 0}</dd></div>
            <div><dt>输出间隔超出目标 P99</dt><dd>{stats.output_intervals ? ((stats.output_overrun_p99_us ?? 0) >= 4096 ? '≥ 4096' : stats.output_overrun_p99_us ?? 0) + ' μs' : '—'}</dd></div>
            <div><dt>输出间隔峰值</dt><dd>{stats.output_interval_max_us ?? 0} μs</dd></div>
            <div><dt>间隔达两倍周期 / 总次数</dt><dd>{stats.output_long_intervals ?? 0} / {stats.output_intervals}</dd></div>
            <div><dt>输出提交耗时峰值</dt><dd>{stats.output_flush_max_us ?? 0} μs</dd></div>
            {status.output_backend === 'hid_maestro' && stats.output && <>
              <div><dt>键鼠写入与确认耗时峰值</dt><dd>{stats.output.wait_max_us} μs</dd></div>
              <div><dt>键鼠排队耗时峰值</dt><dd>{stats.output.queue_max_us} μs</dd></div>
            </>}
          </>}
          {status?.output_gamepad && stats?.output?.pad_submit_max_us != null && <div><dt>手柄提交耗时峰值</dt><dd>{stats.output.pad_submit_max_us} μs</dd></div>}
          {status?.output_gamepad && stats?.output?.usb_queue && <>
            <div><dt>USB 排队数 / 峰值</dt><dd>{stats.output.usb_queue.depth} / {stats.output.usb_queue.peak_depth}</dd></div>
            <div><dt>USB 等待读取峰值</dt><dd>{stats.output.usb_queue.peak_wait_us} μs</dd></div>
          </>}
          <div><dt>过期事件 / 重连</dt><dd>{stats ? stats.stale_events + ' / ' + status?.reconnects : '—'}</dd></div>
        </dl>
      </div>}
      {latest && <OutputHealth stats={latest.stats} />}
      {status && processed && <details className="studio-details">
        <summary>已应用配置的输入预览</summary>
        <p className="studio-muted">运行配置：<strong translate="no">{status.profile_name}</strong></p>
        <table className={motionStyles.inputTable}>
          <thead><tr><th>输入轴</th><th>原始输入</th><th>处理后输入</th></tr></thead>
          <tbody>{['左摇杆水平','左摇杆垂直','右摇杆水平','右摇杆垂直','左扳机','右扳机'].map((label,i)=>
            <tr key={label}><th scope="row">{label}</th>
              <td translate="no">{status.axes[i]?.toFixed(3)??'—'}</td><td translate="no">{processed[i]?.toFixed(3)??'—'}</td>
            </tr>
          )}</tbody>
        </table>
      </details>}
      <h3 className={styles.diagnosticHeading}>全部设备接口与诊断信息</h3>
      {!devices.length && <p className="studio-muted">等待设备连接。</p>}
      {devices.map(entry => <div className="studio-data-row" key={entry.id}>
        <strong>{entry.name}</strong>
        <span className="studio-muted">{entry.origin === 'virtual' ? '虚拟手柄' : entry.gamepad ? '标准手柄' : '原始接口'} · {entry.gyro ? '支持体感' : '无体感'} · {entry.accelerometer ? '加速度可用' : '无加速度'}</span>
        <code>{entry.path}</code>
        {entry.open_error && <span className="studio-error">{entry.open_error}</span>}
      </div>)}
      <div className={styles.deviceHeader}>
        <div><h3>外部工具与 HidHide</h3><p className="studio-muted">在组件页检测驱动和管理实体手柄可见性。</p></div>
        <button type="button" className="secondary-btn" onClick={onSettings}>组件管理</button>
      </div>
    </details>
  </div>;
}

const formatMs = (us: number) => (us / 1000).toFixed(2) + ' ms';
const eventTime = new Intl.DateTimeFormat(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });

function OutputHealth({ stats }: { stats: Status['stats'] }) {
  const [expanded, setExpanded] = useState(false);
  const health = stats.recovery;
  const ack = stats.output?.hid_ack;
  if (!health && !ack) return null;
  return <details className="studio-details" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className={styles.foldHeading}>
      <strong>输出与恢复记录</strong>
      <span>{health?.first_cause ? '有异常记录' : health?.events.length ? '查看运行记录' : '本次运行未记录异常'}</span>
    </summary>
    {expanded && <div className={styles.diagnostics}>
      {health && <>
        {health.first_cause && <div className={styles.firstFault}><strong>首次异常</strong>{health.first_cause}</div>}
        <dl className={styles.metrics}>
          <div><dt>采集队列峰值（批）</dt><dd>{stats.capture?.queue_peak_polls ?? '—'}</dd></div>
          <div><dt>采集队列溢出</dt><dd>{health.overflows}</dd></div>
          <div><dt>丢弃批次 / 事件</dt><dd>{health.dropped_polls} / {health.dropped_events}</dd></div>
          <div><dt>输出积压中断</dt><dd>{health.output_interruptions}</dd></div>
          <div><dt>已同步手柄状态次数</dt><dd>{health.baselines}</dd></div>
          <div><dt>输出线程重建次数</dt><dd>{health.worker_restarts}</dd></div>
          {health.switches > 0 && <>
            <div><dt>配置准备 / 峰值</dt><dd>{formatMs(health.prepare_us)} / {formatMs(health.prepare_max_us)}</dd></div>
            <div><dt>配置交接 / 峰值</dt><dd>{formatMs(health.commit_us)} / {formatMs(health.commit_max_us)}</dd></div>
          </>}
        </dl>
      </>}
      {ack && <>
        <div className={styles.deviceMeta}><strong>最近一次键鼠输出</strong>
          <span>只统计驱动确认等待，未等待的移动报告不计入。数值不代表游戏延迟。</span>
          {!!stats.output?.paced_motion && <span>积压分批 / 限量处理 {stats.output.paced_motion} / {stats.output.trimmed_motion ?? 0}</span>}
        </div>
        <div className={styles.ackGrid}>
          {ack.map((item, index) => <section key={index}>
            <strong>{index === 0 ? '键盘确认' : '鼠标确认'}</strong>
            <div className={styles.deviceMeta}>
              <span>HIDMaestro {item.driver_version.join('.')}</span><span>协议 {item.protocol}</span>
              <span>{item.release_protected ? '释放保护已就绪' : '释放保护未就绪'}</span>
            </div>
            <dl className={styles.metrics}>
              <div><dt>等待 P99 / 峰值</dt><dd>{item.waits ? formatMs(item.wait_p99_us) + ' / ' + formatMs(item.wait_peak_us) : '—'}</dd></div>
              <div><dt>等待次数 / 释放超时</dt><dd>{item.waits} / {item.release_timeouts}</dd></div>
              <div><dt>≥ 5 / 20 / 50 / 100 ms</dt><dd>{item.over_5_ms} / {item.over_20_ms} / {item.over_50_ms} / {item.over_100_ms}</dd></div>
            </dl>
          </section>)}
        </div>
      </>}
      {!!health?.events.length && <ol className={styles.recoveryLog}>
        {health.events.slice().reverse().map((entry, index) => <li key={entry.at_ms + '-' + index}>
          <time>{eventTime.format(entry.at_ms)}</time>
          <span>{entry.kind === 'keyboard_ack' ? '键盘确认' : entry.kind === 'mouse_ack' ? '鼠标确认' : entry.kind === 'sdl_overflow' ? 'SDL' : ''} {entry.detail}</span>
        </li>)}
      </ol>}
    </div>}
  </details>;
}
