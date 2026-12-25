import {CopyAI,diagnosis} from './AIHelp';
import type {controllerHiding} from '../controller-visibility';
import {useId, useState, useRef, useEffect, type ReactNode} from 'react';
import type { ComponentKind, ComponentRemoval, ComponentStatus, IoRates, Snapshot } from '../types';
import {t} from '../i18n';
import { Dialog, gamepadNames } from './Controls';
import {VirtualOutputStatus} from './VirtualOutputStatus';
import styles from './SettingsPage.module.css';
import {PreferenceGroup} from './PreferenceGroup';
import prefs from './PreferenceGroup.module.css';
import {SettingField, SettingLabel, settingStyles} from './SettingLayout';
import {DriverProgress} from './ComponentSetup';
import {componentNames,driverTitles,hidePurpose,removalLabels,componentStateNames,installedAppNames,removalImpact,
  type ComponentProgress,type ComponentPlan,type ComponentResult,type InstallGroup} from '../component-setup';

export type ComponentAction = 'allow' | 'hide' | 'show' | 'restore';
type Props = {
  page: 'settings'|'components'|'output';
  components: ComponentStatus | null;
  snapshot: Snapshot | null;
  integration: ReactNode;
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
  hideInput?:string;
  hiding?:ReturnType<typeof controllerHiding>;
  hideRequest:number;
  onDeviceHiding:(enabled?:boolean)=>void;
  onHideTarget:()=>void;
  onAutoHide: (enabled: boolean) => void;
  onOpen: (location: string) => void;
  onComponent: (action: ComponentAction, id?: string, xinput?: boolean) => void;
  onResetPreferences?: () => void;
  onRecover: () => void;
  onRecoverDualSense: () => void;
  onRestore: () => void;
  onDiagnostics: () => void;
};

function FrequencyField({label, value, disabled, onChange, min=60, max=8000}: {
  min?: number;
  max?: number;
  label: string;
  value: number;
  disabled: boolean;
  onChange: (rate: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id=useId();
  const invalid = draft !== null && (!Number.isInteger(Number(draft)) || Number(draft)<min || Number(draft)>max);
  return <SettingField label={label}><div className={styles.field}>
    <SettingLabel label={label} htmlFor={id} unit="Hz"/>
    <input id={id} aria-label={t(label)+' (Hz)'} type="number" min={min} max={max} step={1} value={draft ?? value} disabled={disabled}
      aria-invalid={invalid} aria-describedby={invalid?id+'-error':undefined}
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
    {invalid && <small id={id+'-error'} role="status" className={styles.error}>
      {t('请输入 {0}–{1} Hz 的整数。').replace('{0}', String(min)).replace('{1}', String(max))}
    </small>}
  </div></SettingField>;
}

export function SystemPage(props: Props) {
  const { components, snapshot, busy } = props;
  const visibility = snapshot?.status.visibility;
  const advanced=useRef<HTMLDetailsElement>(null);
  const [restore,setRestore]=useState(false);
  const [includeXInput,setIncludeXInput]=useState<Record<string,boolean>>({});
  useEffect(()=>{
    if(!props.hideRequest||!advanced.current)return;
    advanced.current.open=true;
    advanced.current.querySelector('summary')?.focus();
    advanced.current.scrollIntoView({block:'start'});
  },[props.hideRequest]);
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
  const manualLocked=busy||automaticBusy||props.outputActive||props.installationBlocked;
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
    const standalone=kind==='vigem';
    const driver=<article className={styles.driver} data-component={kind}>
      <div className={styles.driverInfo}>
        <div className={styles.driverTitle}>
          <h3 translate="no">{componentNames[kind]}</h3>
          <span className={prefs.status} data-ready={!pendingRestart&&state?.status==='running'}>{pendingRestart?'等待重启':state?componentStateNames[state.status]??state.status:'等待检测'}</span>
          {version&&<span className={styles.driverName}>{t('内置驱动版本 {0}').replace('{0}',version)}</span>}
          {required&&<span className={styles.required}>当前配置需要</span>}
        </div>
        <p>{description}</p>
        {kind==='usbip'&&!pendingRestart&&<small>{usbManaged?'由 Motion Studio 管理 · 仅虚拟主控制器和音频驱动':installed?'复用系统已有的 USB/IP 驱动，由原安装程序管理。':'仅安装虚拟主控制器和音频驱动，无需完整的 USB/IP 客户端。'}</small>}
        {kind==='vigem'&&method==='driver'&&driverPackages&&
          <small>{t('独立驱动包 · {0}').replace('{0}',driverPackages)}</small>}
        {state?.error&&<p className={styles.error} role="alert">{state.error}</p>}
      </div>
      <div className={prefs.actions}>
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
    return standalone
      ? <PreferenceGroup key={kind} title={driverTitles[kind]} icon="folder">{driver}</PreferenceGroup>
      : <div key={kind} className={styles.driverDetail}>{driver}</div>;
  }
  const outputFollowsPolling = ioRates.output_hz === 0;
  const requestedHz = Math.max(ioRates.polling_hz, props.mouseDisplaySync ? 0 : ioRates.output_hz);
  return <div className={props.page==='output'?styles.page:prefs.preferences}>
    {props.page==='settings'&&snapshot?.status.state === 'faulted' && snapshot.status.message &&
      <p className={styles.error} role="alert">{snapshot.status.message}</p>}
    {props.page==='settings'&&snapshot && !snapshot.engine_ready && <div className={styles.notice} role="status">
      <span>引擎离线</span>
      <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRecover}>重启引擎</button>
    </div>}
    {props.page==='components'&&<>
      <PreferenceGroup title="映射准备" icon="settings">
        <div className={prefs.row}>
          <p>升级后可沿用已就绪的驱动。安装时只会补齐缺少的驱动。</p>
        </div>
        <div className={prefs.actions}>
          {needsInstall&&<button type="button" className="primary-btn" disabled={maintenanceBlocked} onClick={props.onInstallAll}>安装所需驱动</button>}
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onSetup}>映射准备</button>
          <button type="button" className="secondary-btn" disabled={busy||props.installationBlocked} onClick={props.onRefresh}>重新检测</button>
        </div>
        <DriverProgress progress={props.progress}/>
        {props.outputActive&&<div className={styles.notice}>
          <span>{props.canPauseObservation?'维护驱动时会暂停输入观察，结束后自动恢复。':'请先停止映射，再维护驱动。'}</span>
          {!props.canPauseObservation&&<button type="button" className="secondary-btn" disabled={busy} onClick={props.onStop}>停止映射或观察</button>}
        </div>}
        {props.checkError&&<p className={prefs.error} role="alert">{props.checkError}</p>}
        {props.componentResult&&<p className={props.componentResult.error?prefs.error:prefs.notice} role={props.componentResult.error?'alert':'status'}>{props.componentResult.message}</p>}
      </PreferenceGroup>
      <PreferenceGroup title={driverTitles.output} icon="keybinds">
        <article data-component="output">
          <div className={styles.driver}>
            <div className={styles.driverInfo}>
              <div className={styles.driverTitle}>
                <span className={prefs.status} data-ready={output.ready}>{components?output.label:'等待检测'}</span>
                {!output.ready&&<span className={styles.required}>当前配置需要</span>}
              </div>
              <p>{output.purpose}</p>
              {components?.hidmaestro?.status==='missing'&&<small>安装时会在本机生成签名证书，需要 Windows 管理员授权。</small>}
            </div>
            <div className={prefs.actions}>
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
      </PreferenceGroup>

      <PreferenceGroup title="实体手柄隐藏" icon="hidden">
        <label className={prefs.toggle}>
          <input type="checkbox" checked={props.autoHide} disabled={busy||props.outputActive}
            onChange={event=>props.onAutoHide(event.target.checked)}/>
          默认在映射时隐藏实体手柄
        </label>
        <p>避免游戏收到重复输入。停止映射时自动撤销本次新增的规则。单独设置过的手柄不受默认值影响。</p>
        {props.hideInput&&props.hiding&&<>
          <label className={prefs.toggle}>
            <input type="checkbox" disabled={busy||props.outputActive} checked={props.hiding.enabled}
              onChange={event=>props.onDeviceHiding(event.target.checked)}/>
            <span translate="no">{props.hideInput}</span>
          </label>
          <div className={prefs.row}>
            <p>{props.hiding.override===undefined?'跟随系统设置':'已单独设置'} · {props.hiding.target?'已手动关联':'自动匹配当前手柄'}</p>
            <div className={prefs.actions}>
              {props.hiding.override!==undefined&&<button type="button" className="ghost-btn" disabled={busy||props.outputActive} onClick={()=>props.onDeviceHiding()}>恢复跟随系统</button>}
              <button type="button" className="secondary-btn" disabled={busy||props.outputActive||automaticBusy} onClick={props.onHideTarget}>选择实体手柄</button>
            </div>
          </div>
        </>}
        {components?.hidhide.status==='missing'&&<div className={prefs.row}>
          <p>首次使用需要安装 HidHide 驱动。也可以关闭自动隐藏，继续使用映射。</p>
          <button type="button" className="secondary-btn" disabled={maintenanceBlocked||props.pendingRestart.includes('hidhide')} onClick={()=>props.onInstall('hidhide')}>安装隐藏驱动</button>
        </div>}
        {visibility?.active && <p role="status">实体手柄已隐藏 · 映射会话管理中</p>}
        {visibility?.error && <p className={styles.error} role="alert">{visibility.error}</p>}
        {components?.error && <p className={styles.error} role="alert">{components.error}</p>}
        {components?.inverse && <p className={styles.notice}>HidHide 正在使用反向应用列表，可在官方工具中调整。</p>}
        {visibility?.active&&props.outputActive&&<button type="button" className="secondary-btn" disabled={busy} onClick={props.onStop}>停止映射并恢复可见</button>}
        <details ref={advanced} className={styles.manual}>
          <summary><strong>HidHide 高级设置</strong><span>驱动、引擎权限与手动规则</span></summary>
          {driverRow('hidhide')}
          {components?.controlAvailable&&!automaticBusy&&<div className={styles.statusLine}>
            <span className={prefs.status} data-ready={components.cloakEnabled}>{components.cloakEnabled?'驱动隐藏已开启':'驱动隐藏已关闭'}</span>
            <span>{components.inverse?'反向应用列表':components.engineAllowed==null?'状态未知':components.engineAllowed?'引擎已获授权':'引擎未获授权'}</span>
            <span>{t('隐藏列表 {0} 项').replace('{0}',String(components.hiddenCount))}</span>
          </div>}
          {components?.enginePath&&<p translate="no">{components.enginePath}</p>}
          <div>
            <div className={prefs.row}>
              <p>管理由 Motion Studio 添加的 HidHide 规则。</p>
              <button type="button" className="secondary-btn" disabled={manualLocked || !components?.controlAvailable || components.inverse || !components.cliAvailable} onClick={() => props.onComponent('allow')}>
                {components?.engineAllowed ? '重新确认引擎权限' : '允许引擎读取手柄'}
              </button>
            </div>
            <p>自动隐藏不依赖官方管理工具。此处仅供手动维护已有规则。</p>
            <button type="button" className="secondary-btn" disabled={manualLocked} onClick={()=>props.onOpen('hidhide')}>官方管理工具</button>
            {components?.hidhide.status==='running'&&!components.cliAvailable&&<p>未检测到手动管理工具，自动隐藏仍可正常使用。</p>}
            <p>手动规则在停止映射后仍然生效。其他软件添加的规则需要在官方管理工具中修改。</p>
            {(automaticBusy||props.outputActive)&&<p className={styles.notice}>请先停止映射或观察，再手动修改隐藏规则。</p>}
            {components?.devices.map(device => <div className="studio-device-rule" key={device.id}>
              <div><strong translate="no">{device.name || device.description}</strong><p translate="no">{device.id}</p>
                {device.xinputAvailable&&!device.listed&&!device.managed&&<>
                  <label className={styles.check}>
                    <input type="checkbox" checked={!!includeXInput[device.id]} disabled={manualLocked||components.inverse||!components.cliAvailable}
                      onChange={event=>setIncludeXInput({...includeXInput,[device.id]:event.currentTarget.checked})}/>
                    同时隐藏关联的 XInput 接口
                  </label>
                  {includeXInput[device.id]&&<p className={prefs.notice}>可能同时隐藏接收器的其他接口。使用共享接收器时请谨慎选择。</p>}
                </>}
                <span className="studio-muted">{device.listed ? '已在隐藏列表' : '未列入隐藏列表'}{visibility?.hidden_paths.some(path=>path.toUpperCase()===device.id.toUpperCase()) ? ' · 自动会话管理' : device.managed ? ' · 本应用管理' : ''}</span></div>
              {device.managed
                ? <button type="button" className="secondary-btn" disabled={manualLocked || !components?.cliAvailable} onClick={() => props.onComponent('show', device.id)}>恢复可见</button>
                : <button type="button" className="secondary-btn" disabled={manualLocked || !components?.cliAvailable || device.listed || components.inverse}
                    onClick={() => props.onComponent('hide', device.id, device.xinputAvailable && !!includeXInput[device.id])}>
                    {device.listed ? '其他规则管理' : '隐藏游戏接口'}
                  </button>}
            </div>)}
            {!components?.devices.length&&components?.cliAvailable&&!automaticBusy&&<p>连接手柄后可查看手动规则；日常使用无需在这里选择设备。</p>}
            <div className={prefs.actions}>
              <button type="button" className="secondary-btn" disabled={busy || props.outputActive || !!visibility?.requested || (!components?.managedCount && !visibility?.error && !visibility?.active)} onClick={()=>setRestore(true)}>恢复本应用的隐藏规则</button>
            </div>
          </div>
        </details>
      </PreferenceGroup>
      {legacy&&driverRow('vigem')}
      <PreferenceGroup title="诊断工具" icon="feedback">
        <div className={prefs.actions}>
          <CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('Components',{components,progress:props.progress,visibility})} logs={snapshot?.logs.join('\n')}/>
        </div>
      </PreferenceGroup>
    </>}
    {props.page==='output'&&<section className={styles.section}>
      <div className={styles.heading}><h2>全局输出</h2></div>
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
        <p>频率可设为 60–8000 Hz，下次开始映射或观察时生效。</p>
        {requestedHz > 4000 ?
          <p className={styles.notice}>超过 4000 Hz 会增加处理器占用。实际回报率受手柄、驱动和系统调度影响。映射计算频率单独设置，最高 8000 Hz。</p>
          : requestedHz > 2000 &&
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
    {props.page==='settings'&&props.integration}
    {props.page==='settings'&&<PreferenceGroup id="system-recovery" title="运行与恢复" icon="feedback"
      aside={<p>{snapshot?.engine_ready ? '引擎已连接' : '引擎离线'}<br/>自动恢复次数 {snapshot?.restart_count ?? 0}</p>}>
      {props.onResetPreferences && <div className={prefs.row}>
        <p>恢复系统偏好，保留游戏配置和设备校准。</p>
        <button type="button" className="secondary-btn" disabled={busy||props.outputActive||props.installationBlocked} onClick={props.onResetPreferences}>恢复默认</button>
      </div>}
      <div className={prefs.row}>
        <p>引擎异常退出后会恢复到待机。</p>
        <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRecover}>重启引擎</button>
      </div>
      <div className={prefs.row}>
        <div className={prefs.actions}>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onDiagnostics}>导出诊断</button>
          <button type="button" className="secondary-btn" disabled={busy||!snapshot?.engine_ready||
            (snapshot.status.emitting&&snapshot.status.output_gamepad?.target!=='dualsense')}
            onClick={props.onRecoverDualSense}>停止映射并修复虚拟 DualSense</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={props.onRestore}>恢复设置备份</button>
        </div>
      </div>
      <p>诊断包含最近两小时的资源和映射统计。修复只检查本次引擎创建的虚拟连接，完成后请手动启动映射。</p>
      <details><summary>诊断工具</summary>
        <div className={prefs.actions}>
          <CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('Engine',{engine:snapshot?.engine_ready,restarts:snapshot?.restart_count,state:snapshot?.status.state,message:snapshot?.status.message,stats:snapshot?.status.stats})} logs={snapshot?.logs.join('\n')}/>
        </div>
      </details>
      <details><summary>最近诊断记录</summary><pre>{snapshot?.logs.join('\n') || '暂无错误记录。'}</pre></details>
    </PreferenceGroup>}
    {restore&&<Dialog title="恢复本应用的隐藏规则" onClose={()=>setRestore(false)} actions={<>
      <button type="button" className="secondary-btn" autoFocus onClick={()=>setRestore(false)}>取消</button>
      <button type="button" className="primary-btn" disabled={busy||props.outputActive||visibility?.requested}
        onClick={()=>{setRestore(false);props.onComponent('restore');}}>确认恢复</button>
    </>}>
      <p>将撤销 Motion Studio 添加的所有手动隐藏规则，并尝试恢复异常中断的会话。其他软件的规则会保留。</p>
    </Dialog>}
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
      {requiredComponents.some(item=>item.kind===removal.kind)&&<p><strong>当前配置需要此驱动。</strong> 卸载后，请调整对应设置或重新安装，再启动映射。</p>}
      {removal.method==='driver'&&driverPackages&&
        <p>{t('将移除 ViGEmBus 虚拟总线及驱动包 {0}。请先关闭使用该驱动的其他软件。').replace('{0}',driverPackages)}</p>}
      {removal.kind!=='vigem'&&<p>这是系统共享驱动，其他使用它的软件也会受到影响。</p>}
      {removal.method==='windows'&&<p>{t('在 Windows 的应用列表中选择 {0}，然后点击卸载。').replace('{0}',installedAppNames[removal.kind])}</p>}
      {removal.method==='windows'&&removal.kind!=='usbip'&&<p>如果列表里找不到这个驱动，可使用原安装程序修复后再卸载。</p>}
    </Dialog>}
  </div>;
}
