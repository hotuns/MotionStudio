import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Raycaster, SRGBColorSpace, Vector3 } from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const source = process.argv[2];
if (!source) throw new Error('Pass the extracted, pinned FlexInput source directory');
const root = fileURLToPath(new URL('../', import.meta.url));
const pinned = JSON.parse(readFileSync(join(root, 'vendor/flexinput/manifest.json'), 'utf8'));
const output = join(root, 'src/studio/controller-models');
mkdirSync(output, { recursive: true });

// GLTFExporter uses FileReader for the in-memory binary. Supply the same
// asynchronous Blob API in Node so this import does not need a WebView.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => {
      this.result = result;
      this.onloadend?.();
    });
  }
};

// SC2 travels with the newer Steam Controller module. Keep both its source
// pin and its model license separate from the original five MIT models.
const steam = process.argv[3] === '--steam';
const models = steam ? { 'Steam Controller': 'steam-controller' } : {
  'Xbox One': 'xbox-one',
  'Xbox 360': 'xbox-360',
  DualSense: 'dualsense',
  'DualShock 4': 'dualshock-4',
  'Switch Pro': 'switch-pro',
};
const sha256 = data => createHash('sha256').update(data).digest('hex');
// crates/ui/src/model/obj.rs, ceski's SDL-named parts. Other models use
// different paddle numbering even when their OBJ filenames are identical.
const steamParts = {
  south_button:'a_button', east_button:'b_button', west_button:'x_button', north_button:'y_button',
  left_shoulder:'left_bumper', right_shoulder:'right_bumper',
  left_stick_base:'left_stick', left_stick_cap:'left_cap', left_stick_ring:'left_ring',
  right_stick_base:'right_stick', right_stick_cap:'right_cap', right_stick_ring:'right_ring',
  paddle1:'paddle_r1', paddle2:'paddle_l1', paddle3:'paddle_r2', paddle4:'paddle_l2', misc2:'touchpad2',
};

// FlexInput paints the input marks in its shader. Bake simple strokes onto
// the curved caps instead so the self-contained GLB needs no fonts/textures.
const marks = {
  a_button:[[-2,3,0,-3,2,3],[-1.4,1,1.4,1]],
  b_button:[[-1.8,3,-1.8,-3,.7,-3,1.7,-2.2,1.7,-.8,.7,0,-1.8,0],[.7,0,2,.8,2,2.2,.7,3,-1.8,3]],
  x_button:[[-2,-3,2,3],[-2,3,2,-3]],
  y_button:[[-2,-3,0,0,2,-3],[0,0,0,3]],
  start_button:[[-2.4,-1.4,2.4,-1.4],[-2.4,0,2.4,0],[-2.4,1.4,2.4,1.4]],
  back_button:[[-1.1,-.6,-1.1,-1.6,2,-1.6,2,.6,.9,.6],[-2,-.5,.9,-.5,.9,1.6,-2,1.6,-2,-.5]],
  misc1:[[-3.6,0,-2.4,0],[-.6,0,.6,0],[2.4,0,3.6,0]],
};
function markButton(part) {
  const strokes = marks[part.name];
  if (!strokes) return;
  const center = new Box3().setFromObject(part).getCenter(new Vector3());
  const ray = new Raycaster(new Vector3(), new Vector3(0,-1,0));
  const vertices = [];
  function vertex(x,z) {
    ray.ray.origin.set(center.x+x*.0095, 1, center.z+z*.0095);
    const hit = ray.intersectObject(part)[0];
    if (!hit) throw new Error('Button legend exceeds cap: ' + part.name);
    vertices.push(hit.point.x, hit.point.y+.002, hit.point.z);
  }
  for (const line of strokes) for (let i=0; i+3<line.length; i+=2) {
    const [x,z,u,v] = line.slice(i,i+4);
    const w = .54/Math.hypot(u-x,v-z), a = (v-z)*w, b = (x-u)*w;
    // Long diagonal strokes would otherwise cut through a convex button.
    const n = Math.ceil(Math.hypot(u-x,v-z)/1.35);
    for (let j=0; j<n; j++) {
      const x0=x+(u-x)*j/n, z0=z+(v-z)*j/n;
      const x1=x+(u-x)*(j+1)/n, z1=z+(v-z)*(j+1)/n;
      vertex(x0-a,z0-b); vertex(x1-a,z1-b); vertex(x0+a,z0+b);
      vertex(x0+a,z0+b); vertex(x1-a,z1-b); vertex(x1+a,z1+b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(vertices,3));
  geometry.computeVertexNormals();
  part.add(new Mesh(geometry,new MeshStandardMaterial({color:0xced1d6,roughness:.65})));
}
// Material groups for the shipped models, from FlexInput model/material.rs.
function paletteKey(part) {
  if (part.startsWith('paddle_') || part.endsWith('_gripsense')) return 'back_side';
  if (part === 'misc1') return 'menu';
  if (part === 'bottom_shell') return 'shell_secondary';
  if (part === 'extra') return 'led';
  if (part === 'guide_button' || part === 'misc') return 'logo';
  if (part === 'start_button' || part === 'back_button') return 'menu';
  if (part.startsWith('touch')) return 'touchpad';
  if (part.startsWith('dpad')) return 'dpad';
  if (part.endsWith('_bumper')) return 'bumper';
  if (part.endsWith('_trigger')) return 'trigger';
  if (part.endsWith('_stick')) return part.replace('_stick', '_dome');
  if (part.endsWith('_ring')) return part.replace('_ring', '_rim');
  if (part.endsWith('_cap')) return part;
  if (/^[abxy]_button$/.test(part)) return 'face_' + part[0];
  return 'shell';
}
const entries = [];
for (const [name, slug] of Object.entries(models)) {
  const directory = 'app/assets/models/' + name;
  const inputHashes = {};
  const read = filename => {
    const data = readFileSync(resolve(source, directory, filename));
    inputHashes[filename] = sha256(data);
    return data.toString('utf8');
  };
  const blocks = new Map();
  let values;
  for (const line of read('info.txt').split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    if (line.endsWith('.obj') && /^[a-z0-9_]+\.obj$/i.test(line)) {
      values = [];
      blocks.set(line, values);
    } else if (values && Number.isFinite(Number(line))) {
      values.push(Number(line));
    } else {
      throw new Error('Invalid part metadata in ' + name + ': ' + line);
    }
  }

  const palette = JSON.parse(read('colors.fxcol'));
  const materials = new Map();
  const controller = new Group();
  controller.name = slug;
  if (steam) {
    const notices = join(root, 'licenses/Steam-Controller');
    mkdirSync(notices, {recursive:true});
    for (const file of ['license.txt','license_attribution.txt']) {
      read(file);
      copyFileSync(resolve(source, directory, file), join(notices, file));
    }
    controller.userData.license = 'CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/';
    controller.userData.attribution = read('license_attribution.txt');
    controller.userData.changes = 'Motion Studio: OBJ parts converted to GLB with named inputs, pad transforms, FlexInput colors, material finishes and button legends.';
  }
  for (const [filename, transform] of blocks) {
    if (transform.length < 11) throw new Error('Incomplete transform: ' + filename);
    // The upstream loader skips optional meshes named in info.txt but absent.
    if (!existsSync(resolve(source, directory, filename))) continue;
    const part = new OBJLoader().parse(read(filename));
    const stem = filename.slice(0, -4);
    part.name = steam ? steamParts[stem] ?? stem : stem;
    part.userData.inputPart = part.name;
    part.position.fromArray(transform);
    // Same placement convention as FlexInput model/obj.rs.
    const axis = new Vector3().fromArray(transform, 3);
    if (axis.lengthSq() < 1e-8) axis.set(1, 0, 0);
    part.quaternion.setFromAxisAngle(axis.normalize(), transform[10]);
    if (part.name.startsWith('touch_point')) part.userData.touchSize = transform.slice(14, 16);
    if (steam && part.name.startsWith('touch_point')) {
      part.userData.pad = part.name === 'touch_point1' ? 0 : 1;
      part.userData.touchTilt = transform.slice(16, 19);
    }
    const key = paletteKey(part.name);
    if (!materials.has(key)) {
      const [r, g, b] = palette[key] ?? palette.shell;
      const color = new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
      const polish = steam ? palette[key+'@finish']?.[1] ?? 0 : 0;
      materials.set(key, new MeshStandardMaterial({ color, roughness: 0.78 - polish*.45 }));
    }
    part.traverse(child => {
      if (child instanceof Mesh) {
        child.geometry = mergeVertices(child.geometry, 1e-6);
        child.material = materials.get(key);
      }
    });
    if (steam) markButton(part);
    controller.add(part);
  }
  const names = new Set(controller.children.map(part => part.name));
  for (const required of ['top_shell','bottom_shell','a_button','b_button','x_button','y_button',
    'left_stick','right_stick','left_trigger','right_trigger',
    ...(steam ? [...Object.values(steamParts),'misc1','touchpad','touch_point1','touch_point2',
      'left_gripsense','right_gripsense'] : [])]) {
    if (!names.has(required)) throw new Error('Missing ' + required + ' in ' + name);
  }
  const filename = slug + '.glb';
  const data = Buffer.from(await new GLTFExporter().parseAsync(controller, { binary: true }));
  writeFileSync(join(output, filename), data);
  entries.push({ directory, filename, sha256: sha256(data), parts: names.size, inputHashes });
}
if (steam) {
  // Split the compound SVG path into named interactive outlines once, at
  // import time. No external SVG markup is executed in the application.
  const path = 'app/assets/SC/sc2.svg';
  const raw = readFileSync(resolve(source, path));
  const paths = raw.toString('utf8').match(/<path d="([^"]+)"/)?.[1].split(/(?=M)/);
  if (paths?.length !== 22) throw new Error('Review the updated SC2 vector before importing');
  const artwork = {
    shell:paths[0], seam:paths[21], quick:paths[1], dots:paths.slice(2,5).join(''),
    leftPad:paths[5], rightPad:paths[9], view:paths[7], menu:paths[6], dpad:paths[8],
    guide:paths[10], logo:paths.slice(11,15).join(''),
  };
  const filename = 'steam-controller.artwork.json';
  const data = JSON.stringify(artwork, null, 2) + '\n';
  writeFileSync(join(output, filename), data);
  writeFileSync(join(output, 'steam-controller.manifest.json'), JSON.stringify({
    repository:pinned.repository, commit:pinned.modules.steamController.commit,
    artwork:{path, upstreamSha256:sha256(raw), filename, sha256:sha256(data)},
    model:{...entries[0], license:'CC BY-NC-SA 4.0'},
  }, null, 2) + '\n');
} else {
  writeFileSync(join(output, 'manifest.json'), JSON.stringify({
    repository: pinned.repository, commit: pinned.commit, models: entries,
  }, null, 2) + '\n');
  copyFileSync(resolve(source, 'licenses/3d-controller-overlay.txt'), join(root, 'licenses/3D-Controller-Overlay-MIT.txt'));
  copyFileSync(join(root, 'node_modules/three/LICENSE'), join(root, 'licenses/Three-MIT.txt'));
}
console.log('Imported ' + entries.map(model => model.filename + ' (' + model.parts + ' parts)').join(', '));
