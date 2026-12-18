import type {ComponentKind, ComponentStatus, GamepadTarget, RemovalMethod, Settings} from './types';

export type {ComponentKind} from './types';
export type InstallableComponent = Exclude<ComponentKind,'vigem'>;
export type InstallGroup = 'output'|'hidhide';
export function driverGroup(kind:InstallableComponent):InstallGroup {
  return kind==='hidhide'?'hidhide':'output';
}
export type ComponentProgress = {kind:InstallableComponent;index:number;total:number;exitCode:number|null};
export const driverTitles = {output:'键鼠与虚拟手柄输出', hidhide:'实体手柄隐藏', vigem:'旧版驱动'};
export const outputDrivers = ['hidmaestro','usbip'] as const;
const outputPurpose = '支持键盘、鼠标、Xbox 360、DualShock 4 和 DualSense 输出。';
export const hidePurpose = '映射时隐藏实体手柄，避免游戏识别到两个手柄。停止映射后自动恢复。';
export type ComponentResult = {message: string; error: boolean; awaitingWindows?: ComponentKind};
export const componentNames = {hidmaestro:'HIDMaestro', hidhide:'HidHide', vigem:'ViGEmBus', usbip:'usbip-win2'};
export const installedAppNames = {...componentNames, vigem:'ViGEm Bus Driver', usbip:'USBip'};
export const removalLabels: Record<RemovalMethod, string> = {
  direct: '卸载',
  uninstaller: '打开卸载程序',
  driver: '卸载驱动',
  windows: '在 Windows 中卸载',
};
export const removalImpact: Record<ComponentKind, string> = {
  hidhide: '卸载后，映射时自动隐藏实体手柄的功能将无法使用。',
  vigem: 'Motion Studio 已不再使用 ViGEmBus。卸载会影响仍依赖它的其他软件。',
  hidmaestro: '卸载后将无法启动映射，重新安装后即可恢复。',
  usbip: '卸载后将无法创建虚拟 DualSense。请先断开正在使用 USB/IP 的设备。',
};
export const componentStateNames:Record<string,string> = {
  running:'已就绪', missing:'未安装', stopped:'已安装 · 待启动', unknown:'状态未知',
  restart_required:'等待重启',
  incomplete:'部分已安装', attention:'需要处理',
  unsupported:'不支持', partial:'安装不完整', incompatible:'版本不匹配', unavailable:'未检测到可用主控制器', configuration:'需要调整设置',
  busy:'暂时被占用', pending:'正在准备自动隐藏', permission_denied:'访问受限', control_unavailable:'驱动接口不可用',
};
type Driver = {kind:InstallableComponent; status:string; error?:string|null};
export type ComponentPlan = ReturnType<typeof componentPlan>;

function outputStatus(hid:Driver, usb:Driver) {
  if(hid.status===usb.status)return hid.status;
  const states=[hid.status,usb.status];
  if(states.includes('restart_required'))return 'restart_required';
  if(states.includes('missing')&&states.includes('running'))return 'incomplete';
  return 'attention';
}

// Installation prepares every output in one maintenance request. Startup still
// checks only the drivers used by the profile, matching runtime::probe_output.
export function componentPlan(settings:Pick<Settings,'auto_hide'>,
  target:GamepadTarget='none', components:ComponentStatus|null=null, pendingRestart:readonly ComponentKind[]=[]) {
  function driver(kind:InstallableComponent):Driver {
    const state=components?.[kind];
    return {kind,status:pendingRestart.includes(kind)?'restart_required':state?.status??'unknown',error:state?.error};
  }
  const [hid,usb]=outputDrivers.map(driver);
  const hide=driver('hidhide');
  const needsDualSense=target==='dualsense';
  let purpose=outputPurpose;
  if(hid.status==='running'&&usb.status==='missing') {
    purpose=needsDualSense?'补齐安装即可使用 DualSense。已安装的驱动会继续使用。'
      :'现有驱动可继续使用。需要虚拟 DualSense 时，再点「补齐安装」。';
  }
  const status=outputStatus(hid,usb);
  const ready=hid.status==='running'&&(!needsDualSense||usb.status==='running');
  const output={
    kind:'output' as const, purpose, drivers:[hid,usb], status, ready,
    label:ready&&status!=='running'?'当前配置已就绪':componentStateNames[status]??status,
    showDetails:status==='attention'||!!hid.error||!!usb.error,
  };
  const hiding={
    kind:'hidhide' as const, purpose:hidePurpose, drivers:[hide], status:hide.status,
    ready:hide.status==='running', label:componentStateNames[hide.status]??hide.status,
  };
  const groups=settings.auto_hide===false?[output]:[output,hiding];
  const drivers=groups.flatMap(group=>group.drivers);
  const items=drivers.filter(item=>item.kind!=='usbip'||needsDualSense);
  const issues=items.filter(item=>item.status!=='running');
  // Unknown/stopped service states may be resolved by the native backend.
  // Do not turn a read-only status lookup failure into a new output blocker.
  const blocking=issues.filter(item=>['missing','partial','incompatible','unavailable','unsupported','configuration','permission_denied','control_unavailable','restart_required'].includes(item.status));
  // Bundle USB/IP on a fresh output install. A HidHide-only upgrade should
  // leave a working keyboard/Xbox/DS4 setup alone until the user opts in.
  const candidates=hid.status==='missing'?drivers:items;
  const installable=candidates.filter(item=>item.status==='missing').map(item=>item.kind);
  const needsInstall=installable.length>0;
  return {items,groups,output,issues,blocking,installable,needsInstall,checked:components!==null,ready:issues.length===0};
}
