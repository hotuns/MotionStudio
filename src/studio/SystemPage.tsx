import {useId, useState, type ReactNode} from 'react';
import type { ComponentKind, ComponentRemoval, ComponentStatus, OutputBackend, GamepadBackend, IoRates, Snapshot } from '../types';
import {t} from '../i18n';
import { Dialog, gamepadNames } from './Controls';
import {VirtualOutputStatus} from './VirtualOutputStatus';
import styles from './SettingsPage.module.css';
import {SettingField, SettingLabel, settingStyles} from './SettingLayout';
import {componentNames,componentStateNames,installedAppNames,removalImpact,type ComponentResult,type InstallableComponent,type RequiredComponent} from '../component-setup';

export type ComponentAction = 'allow' | 'hide' | 'show' | 'restore';
type Props = {
  softwareUpdate: ReactNode;
  page: 'settings'|'components'|'output';
  components: ComponentStatus | null;
  snapshot: Snapshot | null;
  dataDir: string;
  busy: boolean;
  onRefresh: () => void;
  onInstall: (kind: InstallableComponent) => void;
  onRepairHidHide: () => void;
  repairingHidHide: boolean;
  onUninstall: (removal: ComponentRemoval, reinstall?:boolean) => void;
  uninstalling: ComponentKind | null;
  componentResult: ComponentResult | null;
  checkError: string | null;
  pendingRestart: readonly ComponentKind[];
  requiredComponents: RequiredComponent[];
  onStop: () => void;
  onSetup: () => void;
  installationBlocked: boolean;
  canPauseObservation: boolean;
  backend: OutputBackend;
  outputActive: boolean;
  onBackend: (backend: OutputBackend) => void;
  gamepadBackend: GamepadBackend;
  onGamepadBackend: (backend:GamepadBackend)=>void;
  mouseDisplaySync: boolean;
  onMouseDisplaySync: (enabled: boolean) => void;
  ioRates: IoRates;
  onIoRates: (rates: IoRates) => void;
  autoHide: boolean;
  hideInput?:string;manualHide?:string;onHideTarget:()=>void;
  onAutoHide: (enabled: boolean) => void;
  onOpen: (location: string) => void;
  onComponent: (action: ComponentAction, id?: string, xinput?: boolean) => void;
  onGameConfig: () => void;
  onRecover: () => void;
  onRestore: () => void;
  onDiagnostics: () => void;
  onDevices: () => void;
};

function FrequencyField({label, value, disabled, onChange}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (rate: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id=useId();
  return <SettingField label={label}><div className={styles.field}>
    <SettingLabel label={label} htmlFor={id} unit="Hz"/>
    <input id={id} aria-label={t(label)+' (Hz)'} type="number" min={60} max={4000} step={1} value={draft ?? value} disabled={disabled}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => {
        const rate = event.currentTarget.valueAsNumber;
        if (draft !== null && event.currentTarget.validity.valid && Number.isInteger(rate) && rate !== value) {
          onChange(rate);
        }
        setDraft(null);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          setDraft(null);
        }
      }}/>
  </div></SettingField>;
}

export function SystemPage(props: Props) {
  const { components, snapshot, busy } = props;
  const keyMouseBackendId = useId();
  const gamepadBackendId = useId();
  const visibility = snapshot?.status.visibility;
  const displaySync = snapshot?.status.mouse_display_sync;
  const [showOutput,setShowOutput]=useState(false);
  const [removal,setRemoval]=useState<ComponentRemoval|null>(null);
  const maintenanceBlocked=busy || (props.outputActive&&!props.canPauseObservation) || props.installationBlocked;
  const automaticBusy = !!visibility?.requested || !!visibility?.active;
  const {ioRates, onIoRates} = props;
  const outputFollowsPolling = ioRates.output_hz === 0;
  return <div className={styles.page}>
    {props.page==='settings'&&props.softwareUpdate}
    {props.page==='settings'&&snapshot?.status.state === 'faulted' && snapshot.status.message &&
      <p className={styles.error} role="alert">{snapshot.status.message}</p>}
    {props.page==='settings'&&snapshot && !snapshot.engine_ready && <div className={styles.notice} role="status">
      <span>引擎离线</span>
      <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRecover}>重启引擎</button>
    </div>}
    {props.page==='components'&&<section className={styles.section}>
      <div className={styles.heading}>
        <div><h2>组件管理</h2><p>安装或卸载虚拟输出和手柄隐藏所用的系统驱动。</p></div>
        <div className={styles.actions}><button type="button" className="primary-btn" disabled={busy} onClick={props.onSetup}>组件安装指引</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRefresh}>重新检测</button></div>
      </div>
      <div className={styles.drivers}>{(['hidmaestro', 'hidhide', 'vigem', 'usbip'] as const).map(kind => {
        const state = components?.[kind];
        const method=components?.uninstallMethods?.[kind];
        const pendingRestart=props.pendingRestart.includes(kind);
        const hidhide = kind === 'hidhide';
        return <div className={styles.driver} key={kind}>
          <div className={styles.driverInfo}>
            <div className={styles.driverTitle}><h3>{componentNames[kind]}</h3>
              <span className={styles.badge} data-ready={!pendingRestart && state?.status === 'running'}>{pendingRestart?'等待重启':state ? componentStateNames[state.status] ?? state.status : '等待检测'}</span></div>
            <p>{kind === 'usbip'?'创建支持六轴传感器直通、USB 音频与高清触觉的虚拟 DualSense。':kind === 'hidmaestro' ? '提供虚拟键盘、鼠标、Xbox 360 和 DualShock 4。安装时会在本机生成签名证书，Windows 会请求管理员授权。' : hidhide ? '安装后由软件自动管理：开始映射时隐藏实体手柄，停止后恢复，无需手动配置。' : '安装此驱动后可使用 ViGEm 虚拟手柄。'}</p>
            {state?.error && <p className={styles.error} role="alert">{state.error}</p>}
          </div>
          <div className={styles.actions}>
            {hidhide&&state?.status!=='unsupported'&&<button type="button" className="primary-btn"
              disabled={maintenanceBlocked||pendingRestart||!!visibility?.requested} onClick={props.onRepairHidHide}>
              {props.repairingHidHide?'正在修复 HidHide…':'一键修复 HidHide'}
            </button>}
            {!hidhide&&state?.status === 'missing' && <button type="button" className="primary-btn" disabled={maintenanceBlocked||pendingRestart} onClick={() => props.onInstall(kind)}>安装内置组件</button>}
            {!hidhide&&<button type="button" className="secondary-btn" onClick={() => kind==='usbip'?props.onOpen('usbip'):setShowOutput(true)}>
              {kind==='usbip'?'打开官方安装说明':'检查虚拟手柄'}
            </button>}
            {method&&<button type="button" className="secondary-btn" disabled={maintenanceBlocked||props.outputActive||pendingRestart}
              aria-label={t('卸载 {0}').replace('{0}',componentNames[kind])} onClick={()=>setRemoval({kind,method})}>
              {props.uninstalling===kind?'正在处理…':method==='windows'?'在 Windows 中卸载':kind==='hidmaestro'?'卸载 / 重装':'卸载'}
            </button>}
          </div>
        </div>;
      })}</div>
      {props.outputActive && <div className={styles.notice}>
        <span>{props.canPauseObservation?'安装或修复时会暂停输入观察，结束后自动恢复。卸载前请先停止观察。':'停止映射或观察后，可安装、修复或卸载组件。'}</span>
        <button type="button" className="secondary-btn" disabled={busy} onClick={props.onStop}>停止映射或观察</button>
      </div>}
      {props.checkError&&<p className={styles.error} role="alert">{props.checkError}</p>}
      {props.componentResult&&<p className={props.componentResult.error?styles.error:styles.notice} role={props.componentResult.error?'alert':'status'}>{props.componentResult.message}</p>}
    </section>}
    {props.page==='components'&&<section className={styles.section}>
      <div className={styles.heading}><h2>手柄隐藏</h2></div>
      <div className={styles.settingRow}>
        <div>
          <label className={styles.check}>
            <input type="checkbox" aria-label="映射时自动隐藏实体手柄" checked={props.autoHide}
              disabled={busy || props.outputActive} onChange={event => props.onAutoHide(event.target.checked)}/>
            映射时自动隐藏实体手柄
          </label>
          <p>停止映射后撤销本次新增的隐藏规则。</p>
        </div>
        <button type="button" className="secondary-btn" onClick={props.onDevices}>查看设备与输入</button>
      </div>
      {props.autoHide&&<div className={styles.settingRow}>
        <div><strong>隐藏目标</strong><p><span translate="no">{props.hideInput}</span> · {props.manualHide==='off'?'此输入不隐藏':props.manualHide?'已手动关联':'自动匹配当前手柄'}</p></div>
        <button type="button" className="secondary-btn" disabled={busy||!props.hideInput||!!visibility?.requested} onClick={props.onHideTarget}>选择实体手柄</button>
      </div>}
      {props.autoHide && components?.hidhide.status === 'missing' && <p className={styles.notice}>请先安装 HidHide；自动隐藏未就绪时不会开始输出。也可以停止后关闭此设置，自行管理设备隐藏。</p>}
      {visibility?.active && <p role="status">实体手柄已隐藏 · 映射会话管理中</p>}
      {visibility?.error && <p className={styles.error} role="alert">{visibility.error}</p>}
      {components?.error && <p className={styles.error} role="alert">{components.error}</p>}
      {components?.inverse && <p className={styles.notice}>HidHide 正在使用反向应用列表，可在官方工具中调整。</p>}
    </section>}
    {props.page==='output'&&<section className={styles.section}>
      <div className={styles.heading}><h2>全局输出</h2>
        <button type="button" className="secondary-btn" onClick={props.onGameConfig}>设置当前游戏的输出</button>
      </div>
      <div className={styles.detailsBody}>
        <p>此设置保存在本机，所有游戏配置共用。</p>
        <SettingField label="键鼠输出后端"><div className={styles.field}><SettingLabel label="键鼠输出后端" htmlFor={keyMouseBackendId}/>
          <select id={keyMouseBackendId} aria-label="输出后端" value={props.backend} disabled={busy || props.outputActive}
            onChange={event => props.onBackend(event.target.value as OutputBackend)}>
            <option value="hid_maestro">HIDMaestro · HID 键鼠输出</option>
            <option value="legacy">SendInput / ViGEm · 兼容模式</option>
          </select>
        </div></SettingField>
        <p>组合键、滚轮、鼠标侧键和体感鼠标共用此后端。</p>
        <SettingField label="虚拟手柄后端"><div className={styles.field}><SettingLabel label="虚拟手柄后端" htmlFor={gamepadBackendId}/>
          <select id={gamepadBackendId} aria-label="虚拟手柄后端" value={props.backend==='legacy'?'vigem':props.gamepadBackend} disabled={busy||props.outputActive||props.backend==='legacy'} onChange={event=>props.onGamepadBackend(event.target.value as GamepadBackend)}>
            <option value="vigem">ViGEm · 虚拟 Xbox／DS4（推荐）</option>
            <option value="hid_maestro">HIDMaestro · HID 虚拟手柄</option>
          </select>
        </div></SettingField>
        <p>ViGEm 提供标准 Xbox／DS4 虚拟手柄，需安装 ViGEmBus。可以同时使用 HIDMaestro 键鼠输出。</p>
        <p>DualSense 音频输出自动使用 USB/IP，需要已安装的 usbip-win2 主控制器。</p>
        <div className={settingStyles.fieldGrid}>
          <FrequencyField label="输入轮询频率" value={ioRates.polling_hz} disabled={busy}
            onChange={polling_hz => onIoRates({...ioRates, polling_hz})}/>
          <FrequencyField label="固定输出频率" value={outputFollowsPolling ? ioRates.polling_hz : ioRates.output_hz}
            disabled={busy || props.mouseDisplaySync || outputFollowsPolling}
            onChange={output_hz => onIoRates({...ioRates, output_hz})}/>
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={outputFollowsPolling} disabled={busy || props.mouseDisplaySync}
            onChange={event => onIoRates({...ioRates, output_hz: event.currentTarget.checked ? 0 : ioRates.polling_hz})}/>
          固定输出频率跟随输入轮询
        </label>
        <p>频率可设为 60–4000 Hz，下次开始映射或观察时生效。</p>
        <label className={styles.check}>
          <input type="checkbox" checked={props.mouseDisplaySync} disabled={busy || props.outputActive}
            onChange={event => props.onMouseDisplaySync(event.target.checked)}/>
          输出跟随显示刷新
        </label>
        <p>连续鼠标位移和虚拟手柄轴值跟随前台窗口所在的显示器，每帧安排 4 个输出时隙。等待显示时钟时，按显示器的标称刷新率安排固定节拍。</p>
        {props.mouseDisplaySync && snapshot?.status.emitting && <p role="status">
          {displaySync?.live
            ? <>{t('已同步到 {0} Hz · 每帧 {1} 次').replace('{0}', String(displaySync.frame_hz)).replace('{1}', String(displaySync.reports_per_frame))}
              {displaySync.vrr && <> · <span>跟随可变刷新率</span></>}</>
            : displaySync?.fallback_hz
              ? t('等待显示同步 · 当前固定 {0} Hz').replace('{0}', String(displaySync.fallback_hz))
              : '等待显示同步'}
        </p>}
        <p>首次启用映射时，Windows 会请求管理员授权来创建虚拟设备；同一引擎会话中的暂停和配置切换会复用辅助进程。</p>
        {props.outputActive && <p className={styles.notice}>停止映射或观察后可以切换输出后端。</p>}
        <p>当前键鼠输出：{snapshot?.status.emitting ? snapshot.status.output_backend === 'hid_maestro' ? 'HIDMaestro' : snapshot.status.output_backend==='legacy'?'SendInput':'状态未知' : '未发送输入'}。所选后端不可用时会暂停并报告原因。</p>
        <p>当前虚拟手柄：{snapshot?.status.output_gamepad?<span translate="no">{gamepadNames[snapshot.status.output_gamepad.target]} · {snapshot.status.output_gamepad.backend==='usb_ip'?'USB/IP':snapshot.status.output_gamepad.backend==='vigem'?'ViGEm':'HIDMaestro'}</span>:'当前没有运行中的虚拟手柄输出'}</p>
        <p>游戏是否接受虚拟设备仍取决于游戏本身，HID 输出不能保证通过反作弊检查。</p>
      </div>
    </section>}
    {props.page==='components'&&<details className={styles.advanced}>
      <summary><strong>手动管理隐藏规则</strong><span>HidHide 权限与设备接口</span></summary>
      <div className={styles.detailsBody}>
        <div className={styles.heading}>
          <p>管理由 Motion Studio 添加的 HidHide 规则。</p>
          <button type="button" className="secondary-btn" disabled={busy || automaticBusy || !components?.controlAvailable || !components?.cliAvailable} onClick={() => props.onComponent('allow')}>
            {components?.engineAllowed ? '重新确认引擎权限' : '允许引擎读取手柄'}
          </button>
        </div>
        <p>自动隐藏不依赖官方管理工具。此处仅供手动维护已有规则。</p>
        <button type="button" className="secondary-btn" disabled={busy||automaticBusy} onClick={()=>props.onOpen('hidhide')}>官方管理工具</button>
        {components?.hidhide.status==='running'&&!components.cliAvailable&&<p>未检测到手动管理工具，自动隐藏仍可正常使用。</p>}
        <p>开始映射时隐藏所选实体手柄，保留虚拟输出可见。断线等待和配置切换期间保持隐藏。停止、F12 或退出后撤销本次新增的规则。</p>
        {automaticBusy && <p className={styles.notice}>自动隐藏会话运行期间，请先停止映射，再手动修改隐藏规则。</p>}
        {components?.devices.map(device => <div className="studio-device-rule" key={device.id}>
          <div><strong>{device.name || device.description}</strong>
            <span className="studio-muted">{device.listed ? '已在隐藏列表' : '当前可见'}{visibility?.hidden_paths.some(path=>path.toUpperCase()===device.id.toUpperCase()) ? ' · 自动会话管理' : device.managed ? ' · 本应用管理' : ''}</span></div>
          {device.managed
            ? <button type="button" className="secondary-btn" disabled={busy || automaticBusy || !components?.cliAvailable} onClick={() => props.onComponent('show', device.id)}>恢复可见</button>
            : <button type="button" className="secondary-btn" disabled={busy || automaticBusy || !components?.cliAvailable || device.listed || components.inverse}
                onClick={() => props.onComponent('hide', device.id, device.xinputAvailable)}>
                {device.listed ? '其他规则管理' : '隐藏游戏接口'}
              </button>}
        </div>)}
        {!components?.devices.length&&components?.cliAvailable&&!automaticBusy&&<p>连接手柄后可查看手动规则；日常使用无需在这里选择设备。</p>}
        <div className={styles.actions}>
          <button type="button" className="secondary-btn" disabled={busy || props.outputActive || !!visibility?.requested || (!components?.managedCount && !visibility?.error && !visibility?.active)} onClick={() => props.onComponent('restore')}>恢复本应用的隐藏规则</button>
        </div>
      </div>
    </details>}
    {props.page==='settings'&&<section className={styles.section}>
      <div className={styles.heading}><h2>运行与恢复</h2><span>{snapshot?.engine_ready ? '引擎已连接' : '引擎离线'}</span></div>
      <div className={styles.detailsBody}>
        <p>引擎异常退出后会恢复到待机。</p>
        <div className={styles.actions}>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRecover}>重启引擎</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onDiagnostics}>导出诊断</button>
          <button type="button" className="secondary-btn" onClick={() => props.onOpen('data')}>打开数据目录</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRestore}>恢复设置备份</button>
        </div>
        <p>自动恢复次数 {snapshot?.restart_count ?? 0}</p>
        <code className={styles.path}>{props.dataDir}</code>
        <details><summary>最近诊断记录</summary><pre>{snapshot?.logs.join('\n') || '暂无错误记录。'}</pre></details>
      </div>
    </section>}
    {showOutput&&<VirtualOutputStatus status={snapshot?.status} onClose={()=>setShowOutput(false)} onOpenLegacy={()=>props.onOpen('gamepads')}/>}
    {removal&&<Dialog title={t('卸载 {0}？').replace('{0}',componentNames[removal.kind])} onClose={()=>setRemoval(null)} actions={<>
      <button type="button" className="secondary-btn" autoFocus onClick={()=>setRemoval(null)}>取消</button>
      {removal.kind==='hidmaestro'&&<button type="button" className="primary-btn"
        disabled={maintenanceBlocked||props.outputActive||props.pendingRestart.includes(removal.kind)||components?.uninstallMethods?.[removal.kind]!==removal.method}
        onClick={()=>{props.onUninstall(removal,true);setRemoval(null);}}>卸载并重装</button>}
      <button type="button" className={removal.method==='windows'?'primary-btn':'danger-btn'}
        disabled={maintenanceBlocked||props.outputActive||props.pendingRestart.includes(removal.kind)||components?.uninstallMethods?.[removal.kind]!==removal.method}
        onClick={()=>{props.onUninstall(removal);setRemoval(null);}}>
        {removal.method==='windows'?'打开 Windows 已安装的应用':'确认卸载'}
      </button>
    </>}>
      {removal.kind==='hidmaestro'&&<p>选择卸载并重装后，确认移除旧驱动才会安装内置版本。可能需要两次管理员授权。如果需要重启，请重启后再安装。</p>}
      <p>{removalImpact[removal.kind]}</p>
      {props.requiredComponents.some(item=>item.kind===removal.kind)&&<p><strong>当前配置需要此组件。</strong> 卸载后，请调整对应设置或重新安装，再启动映射。</p>}
      <p>这是系统共享驱动，其他使用它的软件也会受到影响。</p>
      {removal.method==='windows'&&<p>{t('在 Windows 的应用列表中选择 {0}，然后点击卸载。').replace('{0}',installedAppNames[removal.kind])}</p>}
      {removal.method==='windows'&&removal.kind!=='usbip'&&<p>如果列表里找不到这个驱动，可使用原安装程序修复后再卸载。</p>}
    </Dialog>}
  </div>;
}
