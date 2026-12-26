import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const host = document.getElementById('model')!;
const buttons = document.querySelectorAll<HTMLButtonElement>('.switcher button');
const reset = document.getElementById('reset')!;
const poster = document.getElementById('poster')!;
async function start() {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  const camera = new T.PerspectiveCamera(29, 1, 0.01, 100);
  const scene = new T.Scene(),
    group = new T.Group();
  scene.add(group, new T.HemisphereLight(0xe4f3ff, 0x30425f, 1.4));
  for (const [color, power, x, y, z] of [
    [0xffffff, 2.7, -3, 5, 2],
    [0x53ffc6, 4, 2, 1, -4],
    [0x84b9ff, 1.4, -4, -1, 1],
  ]) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  }
  host.append(renderer.domElement);
  let yaw = -15,
    tilt = 12,
    drag: number | undefined,
    ticket = 0;
  function draw() {
    group.rotation.set((tilt * Math.PI) / 180, (yaw * Math.PI) / 180, -0.12, 'YXZ');
    document.getElementById('yaw')!.textContent = Math.round(yaw) + '°';
    document.getElementById('tilt')!.textContent = Math.round(tilt) + '°';
    renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = host;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 3.15, 2.8);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    draw();
  }
  reset.onclick = () => {
    yaw = -15;
    tilt = 12;
    draw();
  };
  const loader = new GLTFLoader();
  const models = new Map<number, T.Group>();
  async function select(index: number) {
    const id = ++ticket;
    if (!models.has(index)) {
      const model = (
        await loader.loadAsync('/models/' + buttons[index].dataset.model + '.glb')
      ).scene;
      model.traverse((n) => {
        if (n.name.startsWith('touch_point') || n.name.endsWith('_gripsense')) n.visible = false;
        if (n instanceof T.Mesh) {
          if (buttons[index].dataset.model === 'steam-controller') return;
          const part = n.parent?.name || '';
          const m = (n.material = n.material.clone());
          m.roughness = 0.52;
          m.metalness = 0.15;
          if (/top_shell|bottom_shell|touchpad/.test(part)) m.color.set(0xdce3e9);
          else if (/_ring|guide_button/.test(part)) m.color.set(0x36eab1);
          else m.color.set(0x202931);
        }
      });
      const box = new T.Box3().setFromObject(model);
      const scale = 1.96 / box.getSize(new T.Vector3()).x;
      model.scale.multiplyScalar(scale);
      model.position.sub(box.getCenter(new T.Vector3()).multiplyScalar(scale));
      models.set(index, model);
    }
    if (id !== ticket) return;
    group.clear();
    group.add(models.get(index)!);
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
    host.setAttribute('aria-label', buttons[index].title + ' 三维演示，拖动或按方向键旋转，按 Home 复位');
    resize();
    poster.hidden = true;
  }
  await select(0);
  reset.hidden = false;
  buttons[0].parentElement!.hidden = false;
  buttons.forEach(
    (b, i) =>
      (b.onclick = () =>
        select(i).catch(() => {
          b.textContent = '加载失败，重试';
        })),
  );
  host.onpointerdown = (e) => {
    drag = e.pointerId;
    host.setPointerCapture(drag);
  };
  host.onlostpointercapture = () => (drag = undefined);
  function move(x: number, y: number) {
    yaw = ((yaw + x + 540) % 360) - 180;
    tilt = Math.min(90, Math.max(-90, tilt + y));
    draw();
  }
  host.onpointermove = (e) => {
    if (drag === e.pointerId) move(e.movementX * 0.5, e.movementY * 0.5);
  };
  host.onkeydown = (e) => {
    if (e.key === 'Home') {
      e.preventDefault();
      reset.click();
    }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      move(
        e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0,
        e.key === 'ArrowUp' ? -10 : e.key === 'ArrowDown' ? 10 : 0,
      );
    }
  };
  renderer.domElement.addEventListener('webglcontextlost', () => {
    poster.hidden = false;
    reset.hidden = true;
    buttons[0].parentElement!.hidden = true;
  });
  new ResizeObserver(resize).observe(host);
}
if (document.createElement('canvas').getContext('webgl2'))
  start().catch(() => {
    poster.hidden = false;
  });
