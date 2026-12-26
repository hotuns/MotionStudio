import {ControllerCheck} from './ControllerCheck';
import {controllerInputLabel, extensionInfo, isExtension} from './controller-layout';
import {ConnectionReport} from './ConnectionReport';
import {ControllerInfo} from './ControllerInfo';
import {ConnectionAssistant,type OpenConnectionTool} from './ConnectionAssistant';
import {SegmentedControl} from './SegmentedControl';
import {t} from '../i18n';
import type {Metric} from './performance';
import {PerformancePanel,PerformanceSummary,usePerformance} from './PerformancePanel';
import {CopyAI,diagnosis} from './AIHelp';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDeviceStatus } from './use-device-status';
import { isInputDevice } from '../controller-discovery';
import { buttonNames, type ComponentStatus, type Device, type FlydigiInput, type Snapshot, type Status } from '../types';
import { DeviceMonitor } from './DeviceMonitor';
import { StudioIcon } from './StudioIcon';
import prefs from './PreferenceGroup.module.css';
import type {controllerHiding} from '../controller-visibility';
import styles from './DevicePage.module.css';
import motionStyles from './MotionControls.module.css';

export default function DevicePage({ apexMode, onApexMode, components, checking, onAuthorize, onInterfaces, hiding, hideBlocked, hideDriver, onHiding, onAdvanced, onExport, close, center, steamController, flydigi, snapshot, devicePath, device, active, busy, canObserve, canSelect, canScan, calibration, revealCalibration, onSelect, onObserve, onStop, onRefresh, onSettings, onOpen, onFeedback, labEnabled, onLab }: {
  apexMode?:FlydigiInput;
  onApexMode?:(value:FlydigiInput)=>void;
  hiding?:ReturnType<typeof controllerHiding>;
  onInterfaces:(ids:string[])=>void;
  hideBlocked:boolean;
  hideDriver?:string;
  onHiding:(enabled?:boolean)=>void;
  onAdvanced:()=>void;
  onOpen:OpenConnectionTool;
  onFeedback?:()=>void;
  onExport: () => void;
  close: ReactNode;
  center?: () => void;
  steamController?: () => void;
  flydigi?: () => void;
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
  components:ComponentStatus|null;
  checking:boolean;
  onAuthorize:()=>void;
  onRefresh:()=>void;
  onSettings: () => void;
  labEnabled: boolean;
  onLab: () => void;
}) {
  const { latest, status, restartCount, mapping, stopLabel } = useDeviceStatus(snapshot, device);
  const visibility=snapshot?.engine_ready&&latest?.device?.path===devicePath?latest.visibility:undefined;
  const hideStatus=visibility?.error?'隐藏失败，请检查设置':visibility?.active?'本次映射已隐藏':
    visibility?.requested?'正在隐藏实体手柄…':status?.emitting?'本次映射未自动隐藏':
    !hiding?.enabled?'映射时不自动隐藏':hideDriver==='missing'?'需要安装隐藏驱动':
    hideDriver==='restart_required'?'等待重启':hideDriver!=='running'?'请检查隐藏驱动':'将在映射时隐藏';
  const devices = snapshot?.devices ?? [];
  const pressed = buttonNames.filter((_, index) => status?.buttons[index]);
  const extended = buttonNames.slice(15).filter(button => device?.buttons.includes(button));
  const stats = status?.stats;
  const processed = status?.processed_axes;
  const physical = devices.filter(entry => isInputDevice(entry) && entry.gamepad);
  const inaccessible = physical.filter(entry => entry.open_error);

  const usable=device?.gamepad&&device.path&&!device.open_error&&isInputDevice(device)&&latest?.state!=='waiting' ? device : null;
  type View = 'live' | 'calibration' | 'diagnostics' | 'assistant';
  const [selected,setView] = useState<View>(revealCalibration ? 'calibration' : usable?'live':'assistant');
  const requested = selected==='calibration' && !calibration ? 'live' : selected;
  const view = requested==='live'&&!usable?'assistant':requested;
  useEffect(()=>{
    if(revealCalibration) setView('calibration');
  },[revealCalibration]);
  const data=usePerformance(snapshot?.engine_ready?status:undefined,restartCount,snapshot?.policy_error);
  const [metric,selectMetric]=useState<Metric>('input');
  function inspect(key?:Metric){
    if(key)selectMetric(key);
    setView('diagnostics');
  }
  const workspace=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const area=workspace.current;
    if (!area) return;
    area.scrollTop=0;
    // On small windows the whole overlay scrolls, including the device list.
    if(area.parentElement)area.parentElement.scrollTop=0;
  },[view,devicePath]);
  const choices=physical.filter(entry=>entry.path);
  const missing=devicePath && !choices.some(entry=>entry.path===devicePath);

  return <div className={styles.page}>
    <aside className={styles.connection} aria-label="连接状态">
      <div className={styles.deviceList} role="group" aria-label="选择手柄">
        <h3>选择手柄</h3>
        {choices.map(scanned=>{
          const entry=device?.apex_input?.native && device.path===scanned.path?device:scanned;
          const current=entry.path===devicePath;
          return <button key={entry.id} type="button" aria-pressed={current}
            disabled={current || !canSelect || !!entry.open_error} onClick={()=>onSelect(entry.path)}>
            <span className={styles.deviceName}>
              <StudioIcon name="controllerStatus" size={20}/>
              <strong translate="no">{entry.name}</strong>
            </span>
            <span className={styles.deviceMetaLine}>
              <small>设备 #{entry.id}</small><small>{entry.buttons.length} 键</small>
              <small>{entry.gyro?'已识别体感接口':entry.apex_input&&!entry.apex_input.sdl_motion?'等待输入验证':'当前模式未检测到体感'}</small>
            </span>
            {current && status?.device && <ControllerInfo status={status}/>}
            <span className={styles.deviceAction}>
              {entry.open_error?'读取失败':current?<><StudioIcon name="check" size={16}/>已选中</>:
                canSelect?<>选择此手柄<StudioIcon name="arrow" size={16}/></>:'暂时无法切换'}
            </span>
          </button>;
        })}
        {missing && <p className={styles.connectionHint}>{device?.name ?? '上次选择的接口 · 等待连接'}</p>}
        {!choices.length && <p className={styles.connectionHint}>等待设备连接。</p>}
      </div>
      <div className={styles.connectionActions}>
          <button type="button" className="secondary-btn" disabled={!canScan||checking} title={active && !canScan ? '停止后可重新检测' : undefined} onClick={onRefresh}>
            <StudioIcon name="refresh" size={16} />重新检测
          </button>
        {devicePath && !active && !latest?.ui_navigation && <button type="button" className="ghost-btn"
          disabled={!canSelect} onClick={()=>onSelect('')}>取消选择</button>}
      </div>
      {devicePath&&device?.gamepad&&isInputDevice(device)&&hiding&&<section className={styles.hiding}>
        <label className={prefs.toggle}>
          <input type="checkbox" checked={hiding.enabled} disabled={hideBlocked} onChange={e=>onHiding(e.currentTarget.checked)}/>
          映射时隐藏此手柄
        </label>
        <span role="status" className={prefs.status} data-ready={!!visibility?.active&&!visibility.error}>{hideStatus}</span>
        <div>{hiding.override===undefined?<small>跟随系统设置</small>:
          <button type="button" className="ghost-btn" disabled={hideBlocked} onClick={()=>onHiding()}>恢复跟随系统</button>}
          <button type="button" className="ghost-btn" onClick={onAdvanced}>HidHide 高级设置</button>
        </div>
        {visibility?.active&&<button type="button" className="secondary-btn" disabled={busy} onClick={onStop}>停止映射并恢复可见</button>}
      </section>}
      <button type="button" className={styles.labLink} onClick={onLab}>
        <StudioIcon name="gyro" size={18}/>{labEnabled?'进入实验室':'查看手柄实验室插件'}<StudioIcon name="arrow" size={15}/>
      </button>
    </aside>
    <div ref={workspace} className={styles.workspace}>
      <div className={styles.toolbar}>
        <SegmentedControl value={view} aria-label="设备输入">
          <button type="button" aria-pressed={view==='live'} disabled={!usable} onClick={()=>setView('live')}>实时输入</button>
          <button type="button" aria-pressed={view==='assistant'} onClick={()=>setView('assistant')}>连接助手</button>
          {calibration && <button type="button" aria-pressed={view==='calibration'} onClick={()=>setView('calibration')}>设备校准</button>}
          <button type="button" aria-pressed={view==='diagnostics'} onClick={()=>setView('diagnostics')}>输入诊断</button>
        </SegmentedControl>
        <div className={styles.connectionActions}>
          {steamController&&<button type="button" className="secondary-btn" onClick={steamController}>Steam Controller 2 控制中心</button>}
          {flydigi&&<button type="button" className="secondary-btn" onClick={flydigi}>飞智控制中心</button>}
          {center && <button type="button" className="secondary-btn" onClick={center}>DualSense 控制中心</button>}
          {active
            ? <button type="button" className={mapping ? 'danger-btn' : 'secondary-btn'} disabled={busy} onClick={onStop}>
              <StudioIcon name="stop" size={16} />{stopLabel}
            </button>
            : usable&&<button type="button" className="primary-btn" disabled={!canObserve || busy || latest?.ui_navigation} onClick={onObserve}>开始观察输入</button>}
          {close}
        </div>
      </div>
      {view!=='assistant'&&inaccessible.map(entry => <p className={styles.connectionError} role="alert" key={entry.id}>
        <strong translate="no">{entry.name}</strong> · {entry.open_error}
      </p>)}
      {view!=='assistant'&&!!inaccessible.length && <button type="button" className="secondary-btn" onClick={onSettings}>检查驱动与读取权限</button>}
      {view!=='assistant'&&(latest?.state === 'faulted' || latest?.state === 'waiting') && latest.message &&
        <p className={latest.state === 'faulted' ? styles.connectionError : styles.connectionHint} role={latest.state === 'faulted' ? 'alert' : 'status'}>{latest.message}</p>}
      {view!=='assistant'&&data.issues.length>0 && <div className={styles.alert} role="alert">
        {data.issues.map(message=><p key={message}>{t(message)}</p>)}
        {view==='diagnostics'
          ? <button type="button" className="secondary-btn" onClick={onSettings}>输出与隐藏</button>
          : <button type="button" className="secondary-btn" onClick={()=>inspect()}>输入诊断</button>}
      </div>}
      {view==='live' && usable&&<DeviceMonitor key={usable.path + ':' + restartCount} device={usable} status={status}
        summary={<>
          <PerformanceSummary data={data} inspect={inspect}/>
          <details className={styles.advanced}>
            <summary>测试手柄输入</summary>
            <ControllerCheck device={usable} status={snapshot?.engine_ready?latest:null} busy={busy} onFeedback={onFeedback}
              onGuide={()=>setView('assistant')}/>
          </details>
        </>}/>}
      {view==='assistant'&&<div className={styles.assistant}>
        {device?.apex_input && onApexMode && <section className={styles.apexInput}>
          <strong>八爪鱼 6 Pro 输入方式</strong>
          <SegmentedControl value={apexMode??'auto'} aria-label="八爪鱼 6 Pro 输入方式">
            {(['auto','native','sdl'] as const).map(mode=><button key={mode} type="button"
              disabled={busy||!canSelect||latest?.ui_navigation||mode==='sdl'&&!device.apex_input?.sdl_available}
              aria-pressed={mode===(apexMode??'auto')} onClick={()=>onApexMode(mode)}>
              {t(mode==='auto'?'自动选择':mode==='native'?'原生 HID · 实验性':'SDL 兼容输入')}
            </button>)}
          </SegmentedControl>
          <small>{t(!canSelect||latest?.ui_navigation?'请先停止映射或手柄导航再切换输入方式。':
            !device.apex_input.sdl_available?'未检测到可用的 SDL 接口，请使用原生 HID。':
            '自动模式优先使用支持体感的 SDL 接口。联名款缺少背键或体感时，可切换到原生 HID。')}</small>
          {device.apex_input.native?.compatible&&<small>当前为兼容型号，仅验证了输入报文，暂不开放四音圈控制。</small>}
          {latest?.state==='faulted'&&<p role="alert" className={styles.connectionError}>{latest.message}</p>}
        </section>}
        <ConnectionReport hiding={hiding} onInterfaces={onInterfaces} snapshot={snapshot} device={device} status={latest} components={components} checking={checking}
          hideDriver={hideDriver} busy={busy} blocked={hideBlocked} canScan={canScan} onAuthorize={onAuthorize}
          onRefresh={onRefresh} onAdvanced={onAdvanced}/>
        <ConnectionAssistant key={restartCount} busy={busy} onOpen={onOpen}/>
      </div>}
      {calibration && <div hidden={view!=='calibration'} className={styles.calibration}>{calibration}</div>}
      {view==='diagnostics' && <section className={styles.inspector}>
        <PerformancePanel data={data} selected={metric} select={selectMetric}/>
        {device && <div className={styles.diagnostics}>
          <div className={styles.deviceMeta}>
            <strong translate="no">{device.name}</strong>
            <span>设备 #{device.id}</span><span>VID {device.vendor.toString(16)} / PID {device.product.toString(16)}</span>
          </div>
          {extended.length > 0 && <div className={styles.buttonList}>
            <strong>扩展按键</strong>
            {extended.map(button => <span key={button} className={styles.buttonChip}
              title={isExtension(button)?extensionInfo(button,device):undefined}
              data-pressed={pressed.includes(button)}>{controllerInputLabel(button,'xbox',false,device)}</span>)}
          </div>}
          <details className={styles.advanced}>
            <summary>输入质量</summary>
            <dl className={styles.metrics}>
              <div><dt>过期事件 / 重连</dt><dd>{stats ? stats.stale_events + ' / ' + status?.reconnects : '—'}</dd></div>
              {stats?.queue_max_us != null && <div><dt>事件等待峰值</dt><dd>{stats.queue_max_us} μs</dd></div>}
              {stats?.gyro_host_gap_max_us != null && <div><dt>陀螺仪到达间隔峰值</dt><dd>{stats.gyro_host_gap_max_us} μs</dd></div>}
              {stats?.sdl_poll_max_us != null && <div><dt>SDL 轮询耗时峰值</dt><dd>{stats.sdl_poll_max_us} μs</dd></div>}
              {stats?.capture && <>
                <div><dt>摇杆输入后端</dt><dd>{status?.device?.apex_input?.native ? t('飞智原生输入') : stats.capture.xinput_slot == null ? 'SDL' : 'XInput #' + (stats.capture.xinput_slot + 1)}</dd></div>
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
              </>}
              {stats?.input_full_batches != null && <div><dt>达到单轮事件上限次数</dt><dd>{stats.input_full_batches}</dd></div>}
            </dl>
          </details>
          {status?.emitting && <details className={styles.advanced}>
            <summary>输出状态</summary>
            <dl className={styles.metrics}>
              {stats?.capture && <>
                <div><dt>输出停滞次数</dt><dd>{stats.capture.output_stalls ?? 0}</dd></div>
                <div><dt>输出停滞峰值</dt><dd>{((stats.capture.output_stall_max_us ?? 0) / 1000).toFixed(1)} ms</dd></div>
              </>}
              {status?.output_gamepad && stats?.feedback_tick_max_us != null && <div><dt>反馈处理耗时峰值</dt><dd>{stats.feedback_tick_max_us} μs</dd></div>}
              {stats?.output_intervals != null && <>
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
            </dl>
          </details>}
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
        <details className={styles.advanced}>
          <summary>高级诊断</summary>
          <h3 className={styles.diagnosticHeading}>全部设备接口与诊断信息</h3>
          {!devices.length && <p className="studio-muted">等待设备连接。</p>}
          {devices.map(entry => <div className="studio-data-row" key={entry.id}>
            <strong>{entry.name}</strong>
            <span className="studio-muted">{entry.origin === 'virtual' ? '虚拟手柄' : entry.gamepad ? '标准手柄' : '原始接口'} · {entry.gyro ? '支持体感' : '无体感'} · {entry.accelerometer ? '加速度可用' : '无加速度'}</span>
            <code>{entry.path}</code>
            {entry.open_error && <span className="studio-error">{entry.open_error}</span>}
          </div>)}
        </details>
        <div className={styles.actions}>
          <CopyAI label="复制 AI 诊断提示词" prompt={()=>diagnosis('Devices',{devices,devicePath,stats,state:status?.state,
            power:status?.power,message:status?.message,issues:data.issues,history:data.points})} logs={snapshot?.logs.join('\n')}/>
          <button type="button" className="secondary-btn" disabled={busy} onClick={onExport}>导出诊断</button>
        </div>
      </section>}
    </div>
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
