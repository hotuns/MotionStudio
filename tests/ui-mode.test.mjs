import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const compiled = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/studio/ui-mode.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
});

const {isSimpleGameTab, isSimpleSettingSection, isSimpleStudioPage, visibleGameTabs, profileProFeatures} = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
);

const baseProfile = () => ({
  schema_version: 1,
  name: 'Test',
  virtual_gamepad: 'none',
  gamepad_bindings: [],
  actions: [],
  layers: [],
  stick_mouse: {enabled: false, stick: 'left'},
  gyro: {
    enabled: false,
    activation: 'always',
    output: 'mouse',
    motion: {
      flick: {enabled: false, stick_aim: false, stick: 'right'},
      bindings: [],
      turns: [],
    },
  },
});

test('simple mode shows 6 core game tabs and pro mode shows all 9 tabs', () => {
  assert.deepEqual(
    visibleGameTabs('simple').map(tab => tab.id),
    ['actions', 'gameActions', 'motion', 'sticks', 'triggers', 'feedback'],
  );
  assert.equal(visibleGameTabs('pro').length, 9);
  assert.equal(isSimpleGameTab('actions'), true);
  assert.equal(isSimpleGameTab('gameActions'), true);
  assert.equal(isSimpleGameTab('flick'), false);
  assert.equal(isSimpleStudioPage('games'), true);
  assert.equal(isSimpleStudioPage('overlay'), false);
  assert.equal(isSimpleStudioPage('output'), false);
  assert.equal(isSimpleSettingSection('motion-sensitivity'), true);
  assert.equal(isSimpleSettingSection('motion-filters'), false);
  assert.equal(isSimpleSettingSection('stick-zones'), false);
});

test('profileProFeatures reports active advanced features without false positives', () => {
  const empty = baseProfile();
  assert.deepEqual(profileProFeatures(empty), []);

  const advanced = baseProfile();
  advanced.layers = [{id: 'aim', name: 'Aim', input: 'left_trigger', settings: {}, actions: [], disabled_inputs: []}];
  advanced.gyro.motion.flick.enabled = true;
  advanced.gyro.motion.bindings = [{name: 'Lean', input: 'imu_tilt_left', output: 'key:Q'}];
  advanced.gyro.motion.turns = [{name: 'Turn', input: 'right_stick_click', output: 'mouse', degrees: 180, duration_ms: 100}];
  assert.deepEqual(profileProFeatures(advanced), ['配置层', '快速转向', '体感动作', '定角转身']);
});

test('visibleGameTabs hides virtual-gamepad-only tabs in keyboard/mouse mode and flick in sensor passthrough', () => {
  const km = baseProfile();
  assert.deepEqual(
    visibleGameTabs('simple', km).map(tab => tab.id),
    ['actions', 'gameActions', 'motion', 'sticks', 'triggers'],
  );
  assert.equal(visibleGameTabs('pro', km).some(tab => tab.id === 'compensation'), false);
  assert.equal(visibleGameTabs('pro', km).some(tab => tab.id === 'feedback'), false);

  const ds = baseProfile();
  ds.virtual_gamepad = 'dualsense';
  ds.gyro.output = 'dualsense_imu';
  assert.equal(visibleGameTabs('pro', ds).some(tab => tab.id === 'flick'), false);
  assert.equal(visibleGameTabs('simple', ds).some(tab => tab.id === 'feedback'), true);

  ds.gyro.motion.turns = [{name: 'Turn', input: 'right_stick_click', output: 'mouse', degrees: 180, duration_ms: 100}];
  assert.equal(visibleGameTabs('pro', ds).some(tab => tab.id === 'flick'), true);

  const hybridMouse = baseProfile();
  hybridMouse.virtual_gamepad = 'xbox360';
  hybridMouse.gyro.enabled = true;
  hybridMouse.gyro.output = 'mouse';
  hybridMouse.stick_mouse = {enabled: true, stick: 'right'};
  assert.equal(visibleGameTabs('pro', hybridMouse).some(tab => tab.id === 'compensation'), false);

  hybridMouse.gyro.output = 'right_stick';
  assert.equal(visibleGameTabs('pro', hybridMouse).some(tab => tab.id === 'compensation'), true);
});
