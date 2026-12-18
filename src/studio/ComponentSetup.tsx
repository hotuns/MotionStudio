import {t} from '../i18n';
import {componentNames,componentStateNames,driverGroup,driverTitles,type ComponentProgress,type ComponentPlan,type InstallGroup} from '../component-setup';
import {Dialog} from './Controls';
import {FirstRunSteps} from './FirstRun';
import {StudioIcon} from './StudioIcon';
import styles from './ComponentSetup.module.css';

type StatusProps={plan:ComponentPlan;checking:boolean;error:string|null;rebootRequired:boolean};
export function ComponentSetupNotice({plan,checking,error,rebootRequired,blocked,onOpen}:StatusProps&{blocked:boolean;onOpen:()=>void}) {
  if(plan.ready&&!error&&!rebootRequired)return null;
  const pending=!plan.checked&&!error;
  const pendingGroups=new Set(plan.issues.map(item=>driverGroup(item.kind)));
  return <aside className={styles.notice} aria-label="映射准备提醒">
    <StudioIcon name="settings" size={21}/>
    <div role="status"><strong>{rebootRequired?'驱动变更需要重启 Windows':pending?'正在检查映射所需的驱动…':'启动映射前需要完成设置'}</strong>
      <p>{rebootRequired?'重启电脑后再打开 Motion Studio，完成驱动检测。':error?'驱动检测未完成，请重新检测或查看「输出与隐藏」。':pending?'正在检查当前配置的输出和手柄隐藏功能。':t('待处理：{0}').replace('{0}',Array.from(pendingGroups,kind=>t(driverTitles[kind])).join('、'))}</p>
    </div>
    <button type="button" className="primary-btn" disabled={blocked||checking} onClick={onOpen}>映射准备<StudioIcon name="arrow" size={14}/></button>
  </aside>;
}

export function DriverProgress({progress}:{progress:ComponentProgress|null}) {
  if(!progress)return null;
  const {kind,index,total,exitCode}=progress;
  const text=exitCode===null?'正在处理 {0}':'正在检查 {0}';
  return <div className={styles.progress} role="status">
    <span>{t(text).replace('{0}',t(driverTitles[driverGroup(kind)]))}{kind!=='hidhide'&&<small translate="no"> · {componentNames[kind]}</small>}</span>
    <progress max={total} value={exitCode===null?index-1:index} aria-label={t('驱动安装进度')}/>
    <span>{index} / {total}</span>
  </div>;
}

type Props=StatusProps&{
  progress:ComponentProgress|null;
  wizard?:{back:()=>void;next:()=>void};
  profileName?:string;busy:boolean;outputActive:boolean;
  result:{message:string;error:boolean}|null;
  onInstall:(group:InstallGroup)=>void;onInstallAll:()=>void;onRefresh:()=>void;onClose:()=>void;
  onRepairHidHide:()=>void;repairingHidHide:boolean;
  onSettings:()=>void;onUsbip:()=>void;onStop:()=>void;
};
export function ComponentSetup({wizard,progress,plan,checking,error,rebootRequired,profileName,busy,outputActive,result,onInstall,onInstallAll,onRefresh,onClose,onRepairHidHide,repairingHidHide,onSettings,onUsbip,onStop}:Props) {
  const locked=busy||checking;
  const installing=progress&&driverGroup(progress.kind);
  const {needsInstall}=plan;
  return <Dialog title={wizard?'欢迎使用 Motion Studio':'映射准备'} className={styles.dialog}
    onClose={()=>{if(!busy)(wizard?.back??onClose)();}} actions={<>
    {wizard&&<button type="button" className="ghost-btn" disabled={busy} onClick={onClose}>跳过向导</button>}
    {wizard&&<button type="button" className="secondary-btn" disabled={busy} onClick={wizard.back}>上一步</button>}
    <button type="button" className="secondary-btn" disabled={locked} onClick={onRefresh}>重新检测驱动</button>
    {!wizard&&<button type="button" className={needsInstall?'secondary-btn':'primary-btn'} disabled={busy} onClick={onClose}>{plan.ready&&!rebootRequired?'完成':'稍后设置'}</button>}
    {wizard&&!needsInstall&&<button type="button" className="primary-btn" disabled={locked||rebootRequired||!!plan.blocking.length||!plan.checked} onClick={wizard.next}>下一步</button>}
    {needsInstall&&<button type="button" className="primary-btn" disabled={locked||outputActive} onClick={onInstallAll}>{installing?t('正在安装：{0}').replace('{0}',t(driverTitles[installing])):'安装所需驱动'}</button>}
  </>}>
    {wizard&&<FirstRunSteps step={2}/>}
    <div className={styles.intro}>
      <span className={styles.icon}><StudioIcon name="settings" size={26}/></span>
      <div><h3>{plan.ready&&!rebootRequired?'映射已就绪':'准备映射功能'}</h3>
        <p>升级后可沿用已就绪的驱动。安装时只会补齐缺少的驱动。</p></div>
    </div>
    <div className={styles.scope}><span>当前配置</span><strong translate="no">{profileName??t('尚未选择配置')}</strong>
      <span>{t('已就绪 {0} / {1}').replace('{0}',String(plan.groups.filter(group=>group.ready).length)).replace('{1}',String(plan.groups.length))}</span></div>
    <DriverProgress progress={progress}/>
    {checking&&!progress&&<p className={styles.feedback} role="status">正在检查映射所需的驱动…</p>}
    {error&&<div className={styles.feedback} role="alert"><strong>驱动检测未完成，请重新检测或查看「输出与隐藏」。</strong><p>{error}</p></div>}
    {result&&<p className={styles.feedback} role={result.error?'alert':'status'}>{result.message}</p>}
    {rebootRequired&&<p className={styles.feedback} role="status">请保存工作并重启 Windows，以完成驱动变更。</p>}
    {outputActive&&<div className={styles.feedback}><p>停止映射或观察后可安装或修复驱动。</p>
      <button type="button" className="secondary-btn" disabled={locked} onClick={onStop}>停止映射或观察</button></div>}
    <ol className={styles.items}>{plan.groups.map((group,index)=>{
      const {ready}=group;
      const missing=group.drivers.some(driver=>driver.status==='missing');
      return <li key={group.kind} data-component={group.kind}>
        <span className={styles.number} data-ready={ready}>{ready?<StudioIcon name="check" size={17}/>:index+1}</span>
        <div className={styles.itemCopy}>
          <div className={styles.title}><strong>{driverTitles[group.kind]}</strong>
            <span data-ready={ready}>{group.label}</span>
          </div>
          <p>{group.purpose}</p>
          <details className={styles.driverDetails} open={(group.kind==='output'&&group.showDetails)||undefined}>
            <summary>驱动详情</summary>
            {group.drivers.map(driver=><p key={driver.kind}>
              <strong translate="no">{componentNames[driver.kind]}</strong> · {componentStateNames[driver.status]??driver.status}
              {driver.kind==='usbip'&&driver.status==='unavailable'&&<button type="button" className={styles.settings} disabled={busy} onClick={onUsbip}>打开官方安装说明</button>}
            </p>)}
          </details>
          {group.drivers.some(driver=>driver.status==='stopped')&&<p>已安装但尚未运行。先重启 Windows，再重新检测；仍未就绪时到「输出与隐藏」中检查。</p>}
          {group.kind==='output'&&group.drivers.some(driver=>['partial','incompatible'].includes(driver.status))&&<p>请在输出与隐藏中修复此驱动。</p>}
          {group.drivers.map(driver=>driver.error&&<p key={driver.kind} className={styles.error}>{driver.error}</p>)}
        </div>
        {missing&&<button type="button" className="secondary-btn" disabled={locked||outputActive}
            aria-label={t('安装 {0}').replace('{0}',t(driverTitles[group.kind]))}
            onClick={()=>onInstall(group.kind)}>{installing===group.kind?'正在安装…':group.status==='incomplete'?'补齐安装':'安装'}</button>}
        {group.kind==='hidhide'&&!['running','missing','restart_required','unsupported'].includes(group.status)&&
          <button type="button" className="secondary-btn" disabled={locked||outputActive} onClick={onRepairHidHide}>
            {repairingHidHide?'正在修复 HidHide…':'一键修复 HidHide'}
          </button>}
      </li>;
    })}</ol>
    {plan.ready&&!rebootRequired?<p className={styles.tip}>连上手柄、选好配置就能启动映射。</p>
      :needsInstall&&<p className={styles.tip}>一次授权即可依次安装缺少的驱动。已安装的驱动会保留，完成后会自动检测并提示是否需要重启。</p>}
    <button type="button" className={styles.settings} disabled={busy} onClick={onSettings}>输出与隐藏<StudioIcon name="arrow" size={14}/></button>
  </Dialog>;
}
