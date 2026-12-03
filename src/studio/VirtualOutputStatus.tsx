import type {Status} from '../types';
import {Dialog,gamepadNames} from './Controls';

export function VirtualOutputStatus({status,onClose,onOpenLegacy}:{status?:Status;onClose:()=>void;onOpenLegacy:()=>void}) {
  const pad=status?.output_gamepad;
  return <Dialog title="虚拟手柄运行状态" onClose={onClose} actions={<button type="button" className="primary-btn" onClick={onClose}>完成</button>}>
    {pad?<>
      <p role="status">{pad.connected?'虚拟手柄已连接':'虚拟手柄连接异常'} · <span translate="no">{gamepadNames[pad.target]}</span></p>
      <p>运行后端：<span translate="no">{pad.backend==='usb_ip'?'USB/IP':pad.backend==='vigem'?'ViGEm':'HIDMaestro'}</span></p>
      {!!pad.sensor_queue_drops&&<p>因系统读取不及时而丢弃的体感数据包：<strong>{pad.sensor_queue_drops}</strong></p>}
      {pad.player_index!==null?<p>XInput 玩家槽位：<span translate="no">{pad.player_index+1} / 4</span></p>:pad.target==='xbox_360'?<p>XInput 接口已就绪（HIDMaestro 暂不支持查看具体是 1P 还是 2P）。</p>:null}
      <p>正在运行的配置：<strong translate="no">{status?.profile_name}</strong></p>
      {status?.binding_capture&&<p>正在录键，按键输出已暂停，虚拟手柄和隐藏状态仍保持连接。</p>}
      {pad.protected_devices.length>0&&<details><summary>设备标识</summary>{pad.protected_devices.map(id=><p key={id} translate="no"><code>{id}</code></p>)}</details>}
    </>:<>
      <p role="status">当前没有运行中的虚拟手柄输出</p>
      <p>在游戏配置里选好虚拟手柄并启动映射后，这里会显示连接状态。</p>
      {status?.message&&<p>{status.message}</p>}
    </>}
    <p>HIDMaestro 的 Xbox 模式不会显示在 Windows 老版“游戏控制器”列表里，这属正常现象，看上面的连接状态就行。</p>
    <p>有些游戏只认 1P 手柄。如果上面显示是 2–4P，请先停止映射、拔掉多余的 Xbox 手柄，再重新启动。</p>
    <button type="button" className="secondary-btn" onClick={onOpenLegacy}>打开传统游戏控制器窗口</button>
  </Dialog>;
}
