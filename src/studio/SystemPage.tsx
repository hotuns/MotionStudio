import {useId, useState, type ReactNode} from 'react';
import type { ComponentKind, ComponentRemoval, ComponentStatus, IoRates, Snapshot } from '../types';
import {t} from '../i18n';
import { Dialog, gamepadNames } from './Controls';
import {VirtualOutputStatus} from './VirtualOutputStatus';
import styles from './SettingsPage.module.css';
import {SettingField, SettingLabel, settingStyles} from './SettingLayout';
import {DriverProgress} from './ComponentSetup';
import {componentNames,driverTitles,hidePurpose,removalLabels,componentStateNames,installedAppNames,removalImpact,
  type ComponentProgress,type ComponentPlan,type ComponentResult,type InstallGroup} from '../component-setup';

export type ComponentAction = 'allow' | 'hide' | 'show' | 'restore';
type Props = {
  softwareUpdate: ReactNode;
  page: 'settings'|'components'|'output';
  components: ComponentStatus | null;
  snapshot: Snapshot | null;
  dataDir: string;
  busy: boolean;
  onRefresh: () => void;
  onInstall: (group: InstallGroup) => void;
  onRepairHidHide: () => void;
  repairingHidHide: boolean;
  onUninstall: (removal: ComponentRemoval) => void;
  progress: ComponentProgress|null;
  onInstallAll: () => void;
  onRepair: (kind:'hidmaestro'|'usbip') => void;
  uninstalling: ComponentKind | null;
  componentResult: ComponentResult | null;
  checkError: string | null;
  pendingRestart: readonly ComponentKind[];
  plan: ComponentPlan;
  onStop: () => void;
  onSetup: () => void;
  installationBlocked: boolean;
  canPauseObservation: boolean;
  outputActive: boolean;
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

function FrequencyField({label, value, disabled, onChange, min=60, max=4000}: {
  min?: number;
  max?: number;
  label: string;
  value: number;
  disabled: boolean;
  onChange: (rate: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id=useId();
  return <SettingField label={label}><div className={styles.field}>
    <SettingLabel label={label} htmlFor={id} unit="Hz"/>
    <input id={id} aria-label={t(label)+' (Hz)'} type="number" min={min} max={max} step={1} value={draft ?? value} disabled={disabled}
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
  const visibility = snapshot?.status.visibility;
  const displaySync = snapshot?.status.mouse_display_sync;
  const [showOutput,setShowOutput]=useState(false);
  const [removal,setRemoval]=useState<ComponentRemoval|null>(null);
  const [repair,setRepair]=useState<'hidmaestro'|'usbip'|null>(null);
  const {output,items:requiredComponents,needsInstall}=props.plan;
  const missingOutput=output.drivers.some(driver=>driver.status==='missing');
  const hasOutput=output.drivers.some(driver=>driver.status==='running');
  const legacy=components?.vigem && (components.uninstallMethods?.vigem ||
    ['running','stopped','partial','restart_required','incompatible'].includes(components.vigem.status));
  const driverPackages=components?.vigemPackages?.join('、');
  const maintenanceBlocked=busy || (props.outputActive&&!props.canPauseObservation) || props.installationBlocked;
  const automaticBusy = !!visibility?.requested || !!visibility?.active;
  const {ioRates, onIoRates} = props;
  const sampleMode = ioRates.sample_rate_mode ?? 'Manual';
  const sampleModeId = useId();
  function driverRow(kind:ComponentKind) {
    const state=components?.[kind];
    const method=components?.uninstallMethods?.[kind];
    const pendingRestart=props.pendingRestart.includes(kind)||state?.status==='restart_required';
    const required=requiredComponents.some(item=>item.kind===kind);
    const locked=maintenanceBlocked||pendingRestart;
    const usbManaged=kind==='usbip'&&method==='direct';
    const installed=state&&!['missing','unknown','unsupported'].includes(state.status);
    const version=components?.bundledVersions?.[kind];
    const description=kind==='hidmaestro'?'提供键盘、鼠标、虚拟 Xbox 360 和 DualShock 4 输出，支持 DS4 六轴直通。'
      :kind==='hidhide'?hidePurpose
      :kind==='usbip'?'支持虚拟 DualSense 的体感、触摸板、自适应扳机、触觉反馈和扬声器。'
      :'Motion Studio 已不再使用 ViGEmBus。其他软件可能仍在使用，可以保留。';
    return <article key={kind} className={styles.driver} data-legacy={kind==='vigem'} data-component={kind}>
      <div className={styles.driverInfo}>
        <div className={styles.driverTitle}>
          {kind==='hidhide'||kind==='vigem'?<>
            <h3>{driverTitles[kind]}</h3>
            <span className={styles.driverName} translate="no">{componentNames[kind]}</span>
          </>:<h4 translate="no">{componentNames[kind]}</h4>}
          <span className={styles.badge} data-ready={!pendingRestart&&state?.status==='running'}>{pendingRestart?'等待重启':state?componentStateNames[state.status]??state.status:'等待检测'}</span>
          {version&&<span className={styles.driverName}>{t('内置驱动版本 {0}').replace('{0}',version)}</span>}
          {required&&<span className={styles.required}>当前配置需要</span>}
        </div>
        <p>{description}</p>
        {kind==='usbip'&&!pendingRestart&&<small>{usbManaged?'由 Motion Studio 管理 · 仅虚拟主控制器和音频驱动':installed?'复用系统已有的 USB/IP 组件，由原安装程序管理。':'仅安装虚拟主控制器和音频驱动，无需完整的 USB/IP 客户端。'}</small>}
        {kind==='vigem'&&method==='driver'&&driverPackages&&
          <small>{t('独立驱动包 · {0}').replace('{0}',driverPackages)}</small>}
        {state?.error&&<p className={styles.error} role="alert">{state.error}</p>}
      </div>
      <div className={styles.actions}>
        {kind==='hidhide'&&state?.status==='missing'&&<button type="button" className="primary-btn" disabled={locked} onClick={()=>props.onInstall('hidhide')}>安装</button>}
        {kind==='hidhide'&&state&&!['missing','unsupported'].includes(state.status)&&<button type="button" className="secondary-btn"
          disabled={locked||!!visibility?.requested} onClick={props.onRepairHidHide}>
          {props.repairingHidHide?'正在修复 HidHide…':'修复'}
        </button>}
        {(kind==='hidmaestro'||kind==='usbip')&&method==='direct'&&
          <button type="button" className={state?.status==='running'?'secondary-btn':'primary-btn'} disabled={locked}
            aria-label={t('修复 {0}').replace('{0}',componentNames[kind])} onClick={()=>setRepair(kind)}>修复</button>}
        {kind==='usbip'&&!usbManaged&&state?.status==='unavailable'&&<button type="button" className="secondary-btn" disabled={busy} onClick={()=>props.onOpen('usbip')}>打开官方安装说明</button>}
        {method&&<button type="button" className="secondary-btn" disabled={locked}
          aria-label={t('卸载 {0}').replace('{0}',componentNames[kind])}
          onClick={()=>{
            if(method==='uninstaller')props.onUninstall({kind,method});
            else setRemoval({kind,method});
          }}>
          {props.uninstalling===kind?'正在处理…':t(removalLabels[method])}
        </button>}
      </div>
    </article>;
  }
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
        <div><h2>组件管理</h2><p>升级后可沿用已就绪的驱动。安装时只会补齐缺少的驱动。</p></div>
        <div className={styles.actions}>
          {needsInstall&&<button type="button" className="primary-btn" disabled={maintenanceBlocked} onClick={props.onInstallAll}>一键安装所需组件</button>}
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onSetup}>组件安装指引</button>
          <button type="button" className="secondary-btn" disabled={busy||props.installationBlocked} onClick={props.onRefresh}>重新检测</button>
        </div>
      </div>
      <DriverProgress progress={props.progress}/>
      {props.outputActive&&<div className={styles.notice}>
        <span>{props.canPauseObservation?'维护组件时会暂停输入观察，结束后自动恢复。':'请先停止映射，再维护驱动。'}</span>
        {!props.canPauseObservation&&<button type="button" className="secondary-btn" disabled={busy} onClick={props.onStop}>停止映射或观察</button>}
      </div>}
      <div className={styles.drivers}>
        <article className={styles.outputGroup} data-component="output">
          <div className={styles.outputHeader}>
            <div className={styles.driverInfo}>
              <div className={styles.driverTitle}>
                <h3>{driverTitles.output}</h3>
                <span className={styles.badge} data-ready={output.ready}>{components?output.label:'等待检测'}</span>
                {!output.ready&&<span className={styles.required}>当前配置需要</span>}
              </div>
              <p>{output.purpose}</p>
              {components?.hidmaestro?.status==='missing'&&<small>安装时会在本机生成签名证书，需要 Windows 管理员授权。</small>}
            </div>
            <div className={styles.actions}>
              {missingOutput&&<button type="button" className={output.ready?'secondary-btn':'primary-btn'} disabled={maintenanceBlocked}
                aria-label={t('安装 {0}').replace('{0}',t(driverTitles.output))}
                onClick={()=>props.onInstall('output')}>{output.status==='incomplete'?'补齐安装':'安装'}</button>}
              {hasOutput&&<button type="button" className="secondary-btn" onClick={()=>setShowOutput(true)}>检查虚拟手柄</button>}
            </div>
          </div>
          <details className={styles.outputDetails} open={output.showDetails||undefined}>
            <summary>驱动详情</summary>
            {output.drivers.map(driver=>driverRow(driver.kind))}
          </details>
        </article>
        {driverRow('hidhide')}
        {legacy&&driverRow('vigem')}
      </div>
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
        <button type="button" className="secondary-btn" onClick={props.onDevices}>查看设备输入</button>
      </div>
      {props.autoHide&&<div className={styles.settingRow}>
        <div><strong>隐藏目标</strong><p><span translate="no">{props.hideInput}</span> · {props.manualHide==='off'?'此输入不隐藏':props.manualHide?'已手动关联':'自动匹配当前手柄'}</p></div>
        <button type="button" className="secondary-btn" disabled={busy||!props.hideInput||!!visibility?.requested} onClick={props.onHideTarget}>选择实体手柄</button>
      </div>}
      {props.autoHide && components?.hidhide.status === 'missing' && <p className={styles.notice}>自动隐藏需要先装 HidHide 驱动；未装好前无法启动映射。如果不想用自动隐藏，可先取消勾选。</p>}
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
        <p>键鼠、Xbox 360 和 DualShock 4 使用 HIDMaestro。DualSense 使用 USB/IP，输出方式随游戏配置自动切换。</p>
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
        {Math.max(ioRates.polling_hz, ioRates.output_hz) > 2000 &&
          <p className={styles.notice}>超过 2000 Hz 会增加处理器占用。若转动视角时出现停顿，建议先将轮询和输出都设为 1000 Hz。</p>}
        <details>
          <summary>映射计算频率</summary>
          <p>决定摇杆鼠标和快速转向的计算步长。陀螺仪仍按每个样本的时间戳处理。</p>
          <div className={settingStyles.fieldGrid}>
            <SettingField label="计算方式"><div className={styles.field}>
              <SettingLabel label="计算方式" htmlFor={sampleModeId}/>
              <select id={sampleModeId} disabled={busy} value={sampleMode}
                onChange={event => onIoRates({...ioRates, sample_rate_mode: event.currentTarget.value as IoRates['sample_rate_mode']})}>
                <option value="Manual">固定频率</option>
                <option value="SameAsOutput">跟随输出频率</option>
                <option value="TwiceOutput">输出频率的两倍</option>
              </select>
            </div></SettingField>
            {sampleMode === 'Manual' && <FrequencyField label="映射计算频率" value={ioRates.sample_rate_hz ?? 2000}
              min={125} max={8000} disabled={busy} onChange={sample_rate_hz => onIoRates({...ioRates, sample_rate_hz})}/>}
          </div>
        </details>
        <label className={styles.check}>
          <input type="checkbox" checked={props.mouseDisplaySync} disabled={busy || props.outputActive}
            onChange={event => props.onMouseDisplaySync(event.target.checked)}/>
          输出跟随显示刷新
        </label>
        <p>跟随游戏所在显示器的刷新率均匀发包（每帧 4 次），画面拉枪更丝滑。还没锁定刷新率时，先按显示器标称刷新率发包。</p>
        {props.mouseDisplaySync && snapshot?.status.emitting && <p role="status">
          {displaySync?.live
            ? <>{t('已同步到 {0} Hz · 每帧 {1} 次').replace('{0}', String(displaySync.frame_hz)).replace('{1}', String(displaySync.reports_per_frame))}
              {displaySync.vrr && <> · <span>跟随可变刷新率</span></>}</>
            : displaySync?.fallback_hz
              ? t('等待显示同步 · 当前固定 {0} Hz').replace('{0}', String(displaySync.fallback_hz))
              : '等待显示同步'}
        </p>}
        <p>第一次启动映射时会弹窗请求管理员权限来创建虚拟设备；后续暂停或切配置不用重复授权。</p>
        <p>当前键鼠输出：{snapshot?.status.emitting ? 'HIDMaestro' : '未发送输入'}（后端不可用时会自动暂停并提示）。</p>
        <p>当前虚拟手柄：{snapshot?.status.output_gamepad?<span translate="no">{gamepadNames[snapshot.status.output_gamepad.target]} · {snapshot.status.output_gamepad.backend==='usb_ip'?'USB/IP':'HIDMaestro'}</span>:'当前没有运行中的虚拟手柄输出'}</p>
        <p>是否接受虚拟设备取决于游戏本身，HID 输出不保证能过所有反作弊。</p>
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
        <p>启动映射时自动藏起实体手柄，只让游戏看到虚拟手柄；停止、按 F12 或退出软件后自动恢复。</p>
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
    {repair&&<Dialog title={t('修复 {0}').replace('{0}',componentNames[repair])} onClose={()=>setRepair(null)} actions={<>
      <button type="button" className="secondary-btn" autoFocus onClick={()=>setRepair(null)}>取消</button>
      <button type="button" className="primary-btn" disabled={maintenanceBlocked||components?.uninstallMethods?.[repair]!=='direct'}
        onClick={()=>{props.onRepair(repair);setRepair(null);}}>确认修复</button>
    </>}>
      <p>{repair==='hidmaestro'?'将卸载旧驱动并重新安装内置版本。请先退出使用 HIDMaestro 的其他软件。':'将检查并修复 Motion Studio 安装的虚拟主控制器和音频驱动，不会修改实体 USB 集线器。'}</p>
      <p>游戏配置和按键映射会保留。</p>
    </Dialog>}
    {removal&&<Dialog title={t('卸载 {0}？').replace('{0}',componentNames[removal.kind])} onClose={()=>setRemoval(null)} actions={<>
      <button type="button" className="secondary-btn" autoFocus onClick={()=>setRemoval(null)}>取消</button>
      <button type="button" className={removal.method==='windows'?'primary-btn':'danger-btn'}
        disabled={maintenanceBlocked||props.pendingRestart.includes(removal.kind)||components?.uninstallMethods?.[removal.kind]!==removal.method}
        onClick={()=>{props.onUninstall(removal);setRemoval(null);}}>
        {removal.method==='windows'?'打开 Windows 已安装的应用':'确认卸载'}
      </button>
    </>}>
      <p>{removalImpact[removal.kind]}</p>
      {requiredComponents.some(item=>item.kind===removal.kind)&&<p><strong>当前配置需要此组件。</strong> 卸载后，请调整对应设置或重新安装，再启动映射。</p>}
      {removal.method==='driver'&&driverPackages&&
        <p>{t('将移除 ViGEmBus 虚拟总线及驱动包 {0}。请先关闭使用该驱动的其他软件。').replace('{0}',driverPackages)}</p>}
      {removal.kind!=='vigem'&&<p>这是系统共享驱动，其他使用它的软件也会受到影响。</p>}
      {removal.method==='windows'&&<p>{t('在 Windows 的应用列表中选择 {0}，然后点击卸载。').replace('{0}',installedAppNames[removal.kind])}</p>}
      {removal.method==='windows'&&removal.kind!=='usbip'&&<p>如果列表里找不到这个驱动，可使用原安装程序修复后再卸载。</p>}
    </Dialog>}
  </div>;
}
