import { defineConfig } from 'astro/config';
import { cpSync } from 'node:fs';

for (const name of ['dualsense', 'xbox-one', 'switch-pro', 'steam-controller']) {
  cpSync('../src/studio/controller-models/' + name + '.glb', 'public/models/' + name + '.glb');
}
cpSync('../docs/guide/images', 'public/guide/images', { recursive: true });
for (const name of ['3D-Controller-Overlay-MIT', 'Three-MIT', 'FlexInput-MIT']) {
  cpSync('../licenses/' + name + '.txt', 'public/licenses/' + name + '.txt');
}
cpSync('../licenses/Steam-Controller', 'public/licenses/Steam-Controller', { recursive: true });
cpSync('node_modules/@lucide/astro/LICENSE', 'public/licenses/lucide.txt');
cpSync('../output/pdf/MotionStudio-Guide-zh-CN.pdf', 'public/guide/MotionStudio-Guide-zh-CN.pdf');

export default defineConfig({
  site: 'https://ms.hotuns.me',
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never' },
});
