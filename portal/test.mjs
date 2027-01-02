import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { load } from 'cheerio';
import { launch } from './browser.mjs';
import { base, staticSite, fileFor } from './local.mjs';
const paths = [];
for (const file of readdirSync('dist', { recursive: true }).filter((file) => file.endsWith('.html'))) {
  const path = '/' + file.replaceAll('\\', '/').replace(/index\.html$/, '');
  const $ = load(readFileSync('dist/' + file, 'utf8'));
  paths.push(path);
  for (const el of $('a[href],img[src],link[rel=stylesheet],script[src]')) {
    const url = new URL(el.attribs.href || el.attribs.src, base + path);
    if (url.origin === base) assert(existsSync(fileFor(url)), path + ' -> ' + url.href);
  }
}
const browser = await launch();
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  p.setDefaultTimeout(6000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await staticSite(p);
  const mockBase = 'https://objectstorageapi.bja.sealos.run/xxnaqnbp-motionstudio/releases';
  const prefix = mockBase + '/v1.2.3/MotionStudio-1.2.3-';
  const zip = prefix + 'windows-x64.zip',
    exe = prefix + 'x64-setup.exe';
  await p.route(mockBase + '/**', (route) =>
    route.fulfill({
      json: {
        version: '1.2.3',
        pub_date: '2026-12-12',
        platforms: { 'windows-x86_64-portable': { url: zip }, 'windows-x86_64-nsis': { url: exe } },
      },
    }),
  );
  const go = (path) => p.goto(base + path);
  await go('/');
  await p.waitForSelector('#reset');
  await p.click('[data-model="steam-controller"]');
  await p.waitForSelector('[data-model="steam-controller"][aria-pressed=true]');
  assert.match(await p.getAttribute('#model', 'aria-label'), /Steam Controller 2/);
  await p.locator('.switcher button').nth(1).click();
  await p.waitForSelector('.switcher button:nth-child(2)[aria-pressed=true]');
  await p.locator('#model').press('ArrowLeft');
  assert.equal(await p.innerText('#yaw'), '-25°');
  await p.click('#reset');
  await p.click('#theme');
  assert.equal(await p.getAttribute('html', 'data-theme'), 'light');
  await go('/download/');
  await p.waitForSelector('a[href="' + zip + '"]');
  assert.equal(await p.getAttribute('[data-file=exe]', 'href'), exe);
  await p.route(mockBase + '/**', (route) =>
    route.fulfill({
      json: {
        version: '1.2.3',
        platforms: { 'windows-x86_64-portable': { url: 'https://invalid.example' } },
      },
    }),
  );
  await p.reload();
  assert.match(await p.getAttribute('[data-file=zip]', 'href'), /^https:\/\/github.com\/hotuns/);
  await go('/index.html#guide/mapping');
  await p.waitForURL('**/docs/mapping/');
  await p.click('#tap');
  assert.match(await p.innerText('#result'), /短按/);
  await p.click('#tap', { delay: 590 });
  assert.match(await p.innerText('#result'), /长按/);
  await p.locator('article .zoom').first().click();
  await p.waitForSelector('#photo[open]');
  await p.keyboard.press('Escape');
  await go('/guide/index.html#p9');
  await p.waitForURL('**/docs/stick/');
  await p.press('#travel', 'End');
  assert.match(await p.innerText('#readout'), /冲刺/);
  await p.keyboard.press('Control+k');
  await p.fill('#finder input', '黑武士 4');
  await p.locator('#hits a').first().click();
  await p.waitForSelector('details[open]');
  assert.match(await p.innerText('details[open]'), /PC DInput[\s\S]*FN \+ A.*蓝灯/);
  await p.selectOption('#brand', '飞智');
  await p.check('#gyro');
  await p.check('#extra');
  assert.equal(await p.locator('details:visible').count(), 5);
  await p.fill('#query', '不存在');
  await p.waitForSelector('#empty');
  await p.click('[type=reset]');
  await p.waitForSelector('details:nth-child(33):visible');
  assert((await p.locator('details:visible').count()) >= 33);
  await p.fill('#query', 'SC2');
  await p.check('#gyro');
  await p.check('#extra');
  assert.equal(await p.locator('details:visible').count(), 1);
  await p.click('#steam-controller-2 summary');
  await p.click('#steam-controller-2 a[href="/docs/steam-controller-2/"]');
  await p.waitForURL('**/docs/steam-controller-2/');
  for (const part of ['right', 'stick', 'grip', 'left']) {
    await p.click('[data-select="' + part + '"]');
    assert.equal(await p.locator('[data-example]:visible').count(), 1);
    assert.equal(await p.locator('[data-example]:visible').getAttribute('data-example'), part);
    assert.equal(await p.locator('.demo').getAttribute('data-part'), part);
  }
  await p.keyboard.press('Control+k');
  await p.fill('#finder input', 'SC2');
  assert.equal(await p.locator('#hits a').first().getAttribute('href'), '/docs/steam-controller-2/');
  await p.fill('#finder input', '轮盘菜单');
  assert.equal(await p.locator('#hits a').first().getAttribute('href'), '/docs/radial-menu/');
  await p.fill('#finder input', '游戏准心');
  assert.equal(await p.locator('#hits a').first().getAttribute('href'), '/docs/crosshair/');
  await p.keyboard.press('Escape');
  await go('/docs/radial-menu/');
  for (const n of [4,6,8,12]) {
    await p.click('[data-size="'+n+'"]');
    assert.equal(await p.locator('.slice:visible').count(),n);
    await p.locator('.slice').first().click();
    await p.click('#release');
    assert.equal(await p.textContent('#result'),'模拟执行 · 急救包');
    await p.locator('.slice').nth(n-1).click();
    await p.click('#center');
    await p.click('#release');
    assert.equal(await p.textContent('#result'),'已取消，未执行动作');
  }
  await go('/docs/crosshair/');
  await p.click('[data-shape="ring"]');
  assert.equal(await p.locator('#reticle').getAttribute('data-style'), 'ring');
  await p.fill('#diameter','32');
  assert.equal(await p.locator('#reticle').evaluate(el => el.clientWidth), 32);
  await p.click('#restore');
  assert.equal(await p.locator('#reticle').getAttribute('data-style'), 'dot');
  await go('/changelog/#v0.24.0');
  await p.waitForSelector('details[id="v0.24.0"][open]');
  await p.fill('#changes', 'v0.26.0');
  assert((await p.locator('details:visible').count()) >= 1);
  for (const width of [360, 1024]) {
    await p.setViewportSize({ width, height: 820 });
    for (const path of paths) {
      await go(path);
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 1) errors.push(path + ' at ' + width + ' overflows by ' + overflow);
    }
  }
  assert.deepEqual(errors, []);
  console.log(paths.length + ' pages, internal links, interactions and mobile/tablet widths passed');
} finally {
  await browser.close();
}
