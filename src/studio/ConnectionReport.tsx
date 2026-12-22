import {HideInterfaces,interfaceReport,useInterfacePreview,type InterfaceOptions,type InterfacePreview} from './HideInterfaces';
import {useState} from 'react';
import {version} from '../../package.json';
import {componentStateNames} from '../component-setup';
import {isInputDevice} from '../controller-discovery';
import {isExtraControl} from '../controller-check';
import {t} from '../i18n';
import type {ComponentStatus,Device,Snapshot,Status} from '../types';
import styles from './ConnectionReport.module.css';

type Source=InterfaceOptions&{
  preview?:InterfacePreview|null;
  snapshot:Snapshot|null; device?:Device|null; status?:Status;
  components:ComponentStatus|null; checking:boolean; hideDriver?:string;
};
const hex=(value:number)=>value.toString(16).toUpperCase().padStart(4,'0');

// Share only the fields shown in the summary. Device paths, logs, raw errors and
// application/driver rules can contain information about the Windows account.
export function connectionReport({snapshot,device,status,components,checking,hideDriver,hiding,preview}:Source) {
  const inputs=(snapshot?.devices??[]).filter(isInputDevice);
  const pads=inputs.filter(d=>d.gamepad);
  const readable=pads.filter(d=>d.path&&!d.open_error);
  const selected=device&&isInputDevice(device)&&device.gamepad?device:null;
  const online=!!snapshot?.engine_ready;
  const live=online&&selected&&status?.device?.path===selected.path&&status.device.id===selected.id
    &&(status.state==='observing'||status.state==='running')?status:undefined;
  const visibility=online?status?.visibility:undefined;
  const session=!!(visibility?.active||visibility?.requested);
  const driver=hideDriver??components?.hidhide.status??'unknown';
  const policy=components?.controlAvailable&&!session&&!components.hidhideSession&&driver!=='restart_required'?components:null;
  const unknown=t('状态未知');
  const unavailable=driver==='missing'?t('不适用'):unknown;
  const access=session?t('映射会话中'):!policy?unavailable:policy.inverse?t('反向应用列表'):
    policy.engineAllowed==null?unknown:policy.engineAllowed?t('已在白名单'):t('不在白名单');
  const cloak=visibility?.active&&!visibility.error?t('已开启'):!policy?unavailable:
    policy.cloakEnabled?t('已开启'):t('已关闭');
  const connection=live?.power?.connection;
  const link=connection==='wired'?t('有线'):connection==='wireless'?t('无线'):connection==='bluetooth'?'Bluetooth':unknown;
  const canAuthorize=!!(online&&driver==='running'&&policy&&!policy.inverse&&policy.engineAllowed===false&&!visibility?.error);
  const possibleBlock=canAuthorize&&policy?.cloakEnabled&&policy.hiddenCount>0;
  const failed=pads.filter(d=>d.open_error).length;
  const native=live?.device?.apex_input?.native;
  const current=selected&&pads.find(p=>p.id===selected.id&&p.path===selected.path);
  const pad=live?.device??current;
  const readablePad=online&&snapshot?.devices_ready!==false&&!!current?.path&&!current.open_error&&status?.state!=='waiting';
  const quality=live?.stats?.gyro_quality;
  const motion=!!quality?.moving;
  const sensor=!!(native||pad?.gyro||quality?.received);
  // Capability lists alone never prove that a rear button sends an independent press.
  const paddles=pad?.buttons?.some(key=>key.includes('_paddle'));
  const extra=pad?.buttons?.some(key=>isExtraControl(key,pad));
  const gyroLabel=motion?'最近检测到转动':quality?.received?'收到采样，尚未检测到转动':sensor?'已识别体感接口':'当前模式未检测到体感';
  const extraLabel=paddles?'已识别背键接口':extra?'有附加按键，需逐键确认':'未识别独立扩展键';
  const verdict=t(!online?'引擎离线':status?.state==='waiting'?'等待重连':snapshot?.devices_ready===false?'正在检测手柄…':
    current?.open_error?'读取失败':current?.path?'手柄已连接 · 接口可读取':
    readable.length?'未选择手柄':failed?'读取失败':inputs.length?'仅检测到原始接口':'未发现手柄');
  const advice=!online?'引擎离线，请在系统设置中重启引擎。':
    visibility?.error?'隐藏会话异常，请停止映射并检查 HidHide 高级设置。':
    status?.state==='waiting'?'正在等待原手柄重连。更换接口后请取消等待并重新选择。':
    policy?.inverse?'HidHide 使用反向列表，请在官方管理工具中核对应用规则。':
    possibleBlock?'HidHide 正在隐藏设备，当前引擎未获授权。如果手柄缺失，请授权后重新检测。':
    driver==='busy'?'HidHide 正被占用，请关闭配置工具后重新检测。':
    driver==='restart_required'?'驱动变更需要重启 Windows':
    !session&&(!components||!['running','missing','unsupported'].includes(driver)||policy?.engineAllowed==null&&driver==='running')?'未能确认 HidHide 状态，请重新检测或查看高级设置。':
    snapshot?.devices_ready===false?'正在检测手柄…':
    failed?'有手柄接口无法读取，请退出其他手柄工具并重新检测。':
    !readable.length&&inputs.length?'仅检测到原始接口，请检查手柄模式和 Windows 游戏控制器。':
    !readable.length?'未发现手柄，请检查数据线、接收器或蓝牙配对，然后重新检测。':
    !current?.path?'请选择要使用的手柄，或查看其他连接方式。':
    !sensor?'仅需普通按键和摇杆时可继续使用。需要体感或独立扩展键，请在下方按型号查看连接模式。':
    !motion?'请在「实时输入」中转动手柄，确认体感读数会变化。':
    !paddles?'体感已有响应。需要独立背键时，请在下方按型号查看扩展按键和连接方式。':
    '体感已有响应。请在「实时输入」中逐个确认背键，能单独识别就无需切换模式。';
  const rows=[
    [t('MS 引擎'),t(online?'引擎已连接':'引擎离线')],
    [t('手柄接口'),t('可用 {0} · 读取失败 {1}').replace('{0}',String(readable.length)).replace('{1}',String(failed))],
    [t('连接方式'),selected?link:'—'],
    [t('HidHide 驱动'),t(componentStateNames[driver]??'状态未知')],
    [t('隐藏总开关'),cloak],
    [t('MS 引擎白名单'),access],
    [t('隐藏列表'),policy?t('{0} 项').replace('{0}',String(policy.hiddenCount)):unavailable],
    ['VID / PID',selected?hex(selected.vendor)+' / '+hex(selected.product):'—'],
    ...(selected?.apex_input?[[t('输入方式'),native?t('飞智原生输入'):live?t('SDL 兼容输入'):t('等待输入验证')]]:[]),
    ...(native?[[t('型号编号'),String(native.model)],[t('固件版本'),'0x'+hex(native.firmware)]]:[]),
    [t('体感'),readablePad?t(gyroLabel):'—'],
    [t('扩展按键'),readablePad?t(extraLabel):'—'],
  ];
  const name=selected?.name||t('未选择手柄');
  const tip=t(checking?'正在检测…':advice);
  const interfaces=selected&&hiding?interfaceReport(preview,hiding,live):undefined;
  const text=['Motion Studio v'+version+' · '+t('连接排查'),verdict,name,...rows.map(row=>row.join(' · ')),tip,interfaces?.text].filter(Boolean).join('\n');
  return {name,verdict,rows,tip,text,interfaces,canAuthorize:canAuthorize&&!checking};
}

export function ConnectionReport(props:Source&{
  busy:boolean; canScan:boolean; blocked:boolean; onAuthorize:()=>void;
  onRefresh:()=>void; onAdvanced:()=>void;
}) {
  const [copy,setCopy]=useState<'ok'|'failed'>();
  const {key,data}=useInterfacePreview(props.device,props.status,props.hiding,props.checking);
  const report=connectionReport({...props,preview:data});
  async function copyReport(){
    try {await navigator.clipboard.writeText(report.text);setCopy('ok');}
    catch {setCopy('failed');}
  }
  return <section className={styles.report} aria-label="连接排查" onBlur={()=>setCopy(undefined)}>
    <header><h3>连接排查</h3><span translate="no">Motion Studio v{version}</span>
      <button type="button" className="secondary-btn" disabled={props.checking||!!report.interfaces&&data===undefined} onClick={copyReport}>
        {copy==='ok'?'已复制':copy==='failed'?'复制失败，请截图':'复制排查摘要'}
      </button>
    </header>
    <div className={styles.verdict} role="status" translate="no">
      <strong>{report.verdict}</strong>
      {report.name!==report.verdict&&props.device&&<span>{report.name}</span>}
    </div>
    <dl>{report.rows.map(([key,value])=><div key={key}><dt>{key}</dt><dd translate="no">{value}</dd></div>)}</dl>
    <p role="status">{report.tip}</p>
    {report.interfaces&&props.hiding&&<HideInterfaces key={key} report={report.interfaces} hiding={props.hiding}
      onInterfaces={props.onInterfaces} disabled={props.blocked||props.busy||props.checking}/>}
    <footer>
      {report.canAuthorize&&<button type="button" className="primary-btn" disabled={props.blocked||props.busy} onClick={props.onAuthorize}>授权 MS 并重新检测</button>}
      <button type="button" className="secondary-btn" disabled={props.busy||props.checking} onClick={props.onRefresh}>{props.canScan?'重新检测':'刷新驱动状态'}</button>
      <button type="button" className="ghost-btn" onClick={props.onAdvanced}>HidHide 高级设置</button>
    </footer>
  </section>;
}
