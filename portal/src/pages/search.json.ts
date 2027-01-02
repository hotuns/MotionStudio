import { chapters, controllers, releases } from '../data';
export function GET() {
  return Response.json([
    ['轮盘菜单 · 用摇杆选择道具', '/docs/radial-menu/', '快捷轮盘 武器 道具 扇区 唤出键 背键 摇杆 按键映射 radial menu', '专题教程'],
    ['游戏准心 · 按住显示或按一下切换', '/docs/crosshair/', '屏幕准星 瞄准点 悬浮显示 圆点 十字 空心圆 颜色 大小 透明度 LT 扳机 crosshair', '专题教程'],
    ['Steam Controller 2（SC2）· 双触摸板与握把感应', '/docs/steam-controller-2/', 'SC2 Steam Controller 2026 Valve Steam 手柄 二代 蒸汽手柄 原生 HID 蓝牙 Puck 压力扳机 L4 R4 L5 R5 触摸分区 体感 触觉反馈', '专题教程'],
    ['触摸板分区 · 分别绑定触摸和按下', '/docs/touchpad/', '触控板 按键映射 体感 鼠标 自定义触摸分区 按下 滑动 触摸区 双指', '专题教程'],
    ...chapters.map((c) => [
      c.name + ' · ' + c.heading,
      '/docs/' + c.id + '/',
      c.text,
      c.group === '进阶参考' ? '进阶参考' : '使用文档',
    ]),
    ...controllers.map((c) => [
      c.name,
      '/controllers/#' + c.id,
      [c.mode, c.how, c.buttons, c.gyro].join(' '),
      '手柄支持',
    ]),
    ...releases.map((r) => [r.id + ' ' + r.title, '/changelog/#' + r.id, r.text, '更新日志']),
    ['软件下载与安装', '/download/', 'SHA256 校验 便携版 ZIP 安装版 迁移 JSM', '下载中心'],
  ]);
}
