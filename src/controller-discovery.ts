import type {Device} from './types';

export function hasPhysicalRawInput(devices: readonly Device[] = []) {
  return devices.some(d => d.origin === 'physical' && !d.gamepad);
}

// The setup wizard only offers verified physical pads. Its empty list can
// still correspond to a usable GameInput endpoint in the manual picker.
export function controllerConnectionHint(devices: readonly Device[] = []) {
  if (devices.some(d => d.gamepad && d.path && d.origin === 'unknown' && !d.open_error))
    return '已发现手柄，暂时无法确认它是否为实体设备。可跳过向导，在「设备输入」中手动选择。';
  if (devices.some(d => d.gamepad && d.origin !== 'virtual' && d.open_error))
    return '已发现手柄，但无法读取。请在「设备输入」中查看具体原因。';
  if (hasPhysicalRawInput(devices))
    return '已检测到原始接口，正在等待标准手柄。若一直无法连接，请按 Win + R，运行 joy.cpl 检查手柄状态。';
  return '请通过 USB、蓝牙或无线接收器连接手柄。';
}
