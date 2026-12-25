import { chapters, controllers, releases } from '../data';
export function GET() {
  return Response.json([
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
