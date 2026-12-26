import { readFileSync, readdirSync } from 'node:fs';
import { load } from 'cheerio';
import { marked } from 'marked';
const read = (file: string) => readFileSync('../' + file, 'utf8').replaceAll('\r', '');
export const github = 'https://github.com/hotuns/MotionStudio';
export const releaseBase = read('src-tauri/sealos-release-url.txt').trim();
export const version = JSON.parse(read('package.json')).version;
export const releases = readdirSync('../docs/releases')
  .filter((f) => /^v\d+\.\d+\.\d+\.md$/.test(f))
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  .map((file) => {
    const id = file.slice(0, -3);
    const raw = read('docs/releases/' + file)
      .replace(/^# [^\n]*\n/, '')
      .trim();
    const html = marked.parse(raw, { async: false });
    const $ = load(html);
    return {
      id,
      html,
      title: $('h2').first().text() || $('li,p').first().text().slice(0, 40),
      text: $.text(),
    };
  });
const guide = load(read('docs/guide/index.html'));
const aliases: Record<string, string> = {
  connect: '驱动 安装 双重输入 HidHide HIDMaestro 连接不到手柄',
  gyro: '陀螺仪 体感瞄准 灵敏度 gyro',
  mapping: '长按 短按 双击 组合键',
  stick: '摇杆死区',
  flick: 'Flick Stick 转身',
  calibration: 'RWS 360',
  stabilization: '手抖 抖动 平滑 滤波',
  dualsense: 'DS5 PS5 蓝牙 自适应扳机',
  share: '导入 导出 分享码',
};
const updates: Record<string, string> = {
  stick:
    '左右摇杆可分别设置中心死区形状和虚拟摇杆输出边界。0% 是圆形，100% 是矩形，旧配置保留原始输出。在输入图或输出图上拖动可试推，松开后恢复实时输入。预览不含游戏补偿和体感叠加。映射 WASD 时，可在「方向按键判定」选择八向重叠并调整斜向角度。',
  connect:
    '点左上角的手柄卡片可看实时输入和电量。快捷键、软件通知、启动及断开时的行为都在「系统设置」中。映射启停可分别绑定两个手柄按键，设成同一组就能交替切换。',
  triggers:
    '先选左侧或右侧，再选「双阶段」，直接编辑轻拉与全拉动作。顶部对照真实行程和预计输出。选择左右同步会保留两侧各自的动作绑定。DualSense 还可以设置阻力并预览。',
  dualsense:
    '连接蓝牙 DualSense 或 Edge，在控制中心的「手柄音频」里测试声道。停止映射并开启观察后，可以测试麦克风并回放最长 10 秒的录音。录音只存在内存，离开页面或切换窗口即清除。',
  plugins: 'DualSense 控制中心默认安装，可在插件页卸载或恢复。调整通用扳机行程和按键时仍使用配置编辑器。',
  troubleshooting:
    '没有体感或背键？先在手柄支持库核对连接模式，再点左上角的手柄卡片查看实时输入。快捷键默认关闭。要用 F12 停止映射，请在「系统设置 → 快捷键」启用快捷键并绑定 F12。',
};
export const chapters = guide('article:not(#cover)')
  .toArray()
  .map((el) => {
    const item = guide(el);
    const id = el.attribs.id;
    const name = guide('nav a[href="#' + id + '"]')
      .clone()
      .find('small')
      .remove()
      .end()
      .text();
    item.find('img').each((_, el) => {
      el.attribs.src = '/guide/' + el.attribs.src;
    });
    item.find('a').each((_, el) => {
      const url = el.attribs.href;
      if (url.startsWith('#'))
        el.attribs.href = url === '#cover' ? '/docs/' : '/docs/' + url.slice(1) + '/';
      if (url.endsWith('index.html#download')) el.attribs.href = '/download/';
    });
    item.find('figure').removeAttr('style');
    item.find('ol[style="counter-reset:step 2"]').attr('start', '3').removeAttr('style');
    const content = item.find('.content');
    if (id === 'triggers') {
      item.find('header span').text('配置编辑 → 扳机 → 双阶段');
      content.find('li strong').eq(2).text('调轻拉阈值，分配两段动作');
      content
        .find('li p')
        .eq(2)
        .text(
          '图中的 0.25 表示 25% 行程。把轻拉和全拉分别设为鼠标右键和 Shift。检查「整段扳机」有没有重复绑定。',
        );
    }
    content.find('li > strong:first-child').each((i, el) => {
      el.attribs.id = 'step-' + (i + 1);
    });
    return {
      id,
      name,
      group: item.find('header b').text().slice(2),
      path: item.find('header span').text(),
      heading: item.find('h2').text(),
      intro: item.find('.lead').text(),
      html: content.html(),
      update: updates[id],
      steps: content
        .find('[id^="step-"]')
        .toArray()
        .map((el) => guide(el).text()),
      text: [aliases[id], updates[id], item.text()].join(' '),
    };
  });
if (chapters.length < 18 || chapters.some((c) => !c.name || !c.html))
  throw Error('Guide extraction failed');
const references = [
  ['jsm-import', 'JSM 迁移', '导入文本并核对转换结果'],
  ['controller-shortcuts', '配置快捷键', '在多个游戏和配置之间切换'],
  ['game-angle-calibration', '游戏内校准', '对照游戏视角校准转角和曲线'],
  ['motion', '体感参数', '坐标系、响应与高级转向'],
  ['bindings', '组合键和录入', '分配键鼠动作与组合输入'],
  ['output-compatibility', '输出与驱动', '检查组件和旧版驱动'],
  ['configuration-overlay', '悬浮显示与 OBS', '配置提示和直播录制'],
  ['plugins', '插件管理', '安装、更新和管理本机插件'],
  ['custom-motion-filters', '自定义滤波器', '编辑脚本、预览和检查处理链'],
];
for (const [slug, name, heading] of references) {
  const raw = read('docs/' + slug + '.md').split(/^## (?:维护和发布|历史兼容性调查)$/m)[0];
  const $ = load(marked.parse(raw, { async: false }));
  $('h1').remove();
  $('h2').each((i, el) => {
    el.attribs.id = 'step-' + (i + 1);
  });
  $('a').each((_, el) => {
    const href = el.attribs.href;
    if (href.endsWith('.md'))
      el.attribs.href = references.some(([s]) => s + '.md' === href)
        ? '/docs/ref-' + href.slice(0, -3) + '/'
        : github + '/blob/main/docs/' + href;
  });
  chapters.push({
    id: 'ref-' + slug,
    name,
    heading,
    group: '进阶参考',
    path: '功能参考 · ' + name,
    intro: heading,
    html: $('body').html(),
    steps: $('h2')
      .toArray()
      .map((el) => $(el).text()),
    text: $.text(),
    update: '',
  });
}

const source = read('docs/chinese-controller-guide.md');
const pads = load(marked.parse(source, { async: false }));
export const controllers = pads('tbody tr')
  .toArray()
  .map((el) => {
    const cells = pads(el).find('td');
    const [name, mode, how, buttons, gyro] = cells.toArray().map((c) => pads(c).text());
    const brand = name.split(' ')[0];
    const links = cells
      .find('a')
      .toArray()
      .map((a) => ({ name: pads(a).text(), url: a.attribs.href }));
    if (!links.length || links.some((l) => !l.url.startsWith('https://')) || !gyro)
      throw Error('Check source for ' + name);
    const id = source
      .match(/^\[([\w-]+)\]: (https:\/\/\S+)/gm)
      ?.find((l) => l.endsWith(' ' + links[0].url))
      ?.split(']')[0]
      .slice(1);
    const wireless = /蓝牙|BT 档/.test(mode + ' ' + how);
    const connections = [
      /USB|有线|数据线/.test(mode + how) && !mode.includes('黄灯') && 'USB',
      /接收器|2\.4G/.test(mode + how) && '2.4G',
      wireless && '蓝牙',
    ].filter(Boolean);
    const extra = !/未确认|无独立|手势|匹配后|匹配专用/.test(buttons);
    return {
      name,
      brand,
      mode,
      how,
      buttons,
      gyro,
      links,
      connections,
      extra,
      id:
        (id || 'pad') +
        '-' +
        name
          .split(' ')
          .slice(1)
          .join('-')
          .replace(/[^\w\u4e00-\u9fff-]/g, ''),
    };
  });
// The existing Markdown quick reference only covers domestic controllers.
controllers.unshift({
  id: 'steam-controller-2',
  name: 'Valve Steam Controller 2（SC2）',
  brand: 'Valve',
  mode: '2026 款 · USB / Puck 接收器 / 蓝牙',
  how: '在「设备输入」选择 Steam Controller 2，打开控制中心并点击「观察输入」。确认显示「原生 HID」后，选择游戏配置，分别设置两块触摸板。',
  buttons: 'L4、R4、L5、R5、三点键、扳机点击、双触摸板、摇杆触摸和握把感应。',
  gyro: '支持',
  links: [{ name: 'Valve 连接与配对', url: 'https://help.steampowered.com/zh-cn/faqs/view/33E8-5EDF-24E6-4CFB' }],
  connections: ['USB', '2.4G', '蓝牙'],
  extra: true,
});
if (controllers.length < 31 || new Set(controllers.map((c) => c.id)).size !== controllers.length)
  throw Error('Controller guide extraction failed');
export const brands = [...new Set(controllers.map((c) => c.brand))];
