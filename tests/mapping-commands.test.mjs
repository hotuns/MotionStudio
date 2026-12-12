import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const compiled = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/studio/mapping-commands.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [
    {
      name: 'translation-identity',
      setup(builder) {
        builder.onResolve({filter: /\/i18n$/}, () => ({path: 'translation', namespace: 'test'}));
        builder.onLoad({filter: /.*/, namespace: 'test'}, () => ({
          contents: 'export const t = value => value;',
          loader: 'js',
        }));
      },
    },
  ],
});

const {
  applyCameraSelection,
  applyOutputToCommand,
  cameraBindingsForInput,
  cameraControlEntries,
  patchCommand,
  removeCameraBinding,
  suggestedNextTrigger,
} = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function makeProfile(virtual_gamepad = 'none') {
  return {
    schema_version: 1,
    name: 'Test',
    virtual_gamepad,
    gamepad_bindings: virtual_gamepad === 'none' ? [] : undefined,
    stick_deadzone: 0.1,
    stick_mouse: {enabled: false, stick: 'left', speed: 1, deadzone: 0.1, exponent: 1},
    actions: [],
    layers: [{id: 'aim', name: '瞄准层', input: '', settings: {}, actions: [], disabled_inputs: []}],
    gyro: {
      enabled: false,
      output: 'mouse',
      activation: 'always',
      activation_mode: 'hold',
      activation_threshold: 0.2,
      pause_input: null,
      counts_per_degree: 10,
      stick_full_scale_dps: 360,
      sensitivity: 1,
      vertical_ratio: 1,
      invert_y: false,
      timestamp_source: 'host',
      smoothing_ms: 0,
      noise_threshold: 0,
      acceleration: {
        fast_multiplier: 1,
        start_dps: 0,
        full_dps: 100,
        curve: 'linear',
        natural_half: 1,
        power_reference: 1,
        power_exponent: 1,
        sigmoid_mid: 1,
        sigmoid_width: 1,
        jump_width: 1,
        points: [[0, 1], [100, 1]],
      },
      motion: {
        space: 'player',
        mode: 'pointer',
        hold_angles: [0, 0, 0],
        roll_contribution: 0,
        invert_x: false,
        reset_input: null,
        neutral_input: null,
        steering_range: 30,
        steering_exclude_y: false,
        recenter_strength: 0,
        reset_ease_ms: 0,
        drift_correction: false,
        smoothing: 'ema',
        decay_threshold: 0,
        one_euro_cutoff: 1,
        one_euro_beta: 0,
        angle_snap: 0,
        angle_snap_ease: false,
        brake_strength: 0,
        brake_threshold: 0,
        cutoff_dps: 0,
        recovery_ms: 0,
        noise_gate: 0,
        edge: {mode: 'off', zone: 0, blend: 0, ramp: 0, max_dps: 0, momentum: 0, decay_s: 0, gyro_keep: 0, horizontal_only: false},
        rotation: {stick: 'right', sensitivity: 1, deadzone: 0.1, smooth_ms: 0, relative: false, return_ms: 0, takeover: false, takeover_dps: 0, outer: 1},
        flick: {
          enabled: false,
          stick: 'right',
          enable_input: null,
          pause_input: null,
          deadzone: 0.9,
          smooth_ms: 0,
          release_ease: 0,
          forward_deadzone: 0,
          stabilise_ms: 0,
          speed_gate_ms: 0,
          slow_lock: false,
          suppress: 'full',
          stick_aim: false,
          aim_sensitivity: 1,
          max_dps: 360,
          vertical_ratio: 1,
        },
        trackball: {horizontal_input: null, vertical_input: null, decay: 0},
        bindings: [],
        turns: [],
      },
    },
  };
}

test('suggestedNextTrigger progresses cleanly across unused activators', () => {
  assert.equal(suggestedNextTrigger([]), 'down');
  assert.equal(suggestedNextTrigger(['down']), 'long');
  assert.equal(suggestedNextTrigger(['down', 'long']), 'double');
  assert.equal(suggestedNextTrigger(['down', 'long', 'double']), 'short');
});

test('applyOutputToCommand auto-names actions, preserves custom names, and enforces layer:hold constraints', () => {
  const p = makeProfile('none');
  applyOutputToCommand(p, {kind: 'new', input: 'south', trigger: 'down'}, 'key:SPACE');
  assert.equal(p.actions.length, 1);
  assert.equal(p.actions[0].name, '空格');
  assert.equal(p.actions[0].output, 'key:SPACE');

  // Changing output when auto-named updates name automatically
  applyOutputToCommand(p, {kind: 'action', index: 0}, 'key:R');
  assert.equal(p.actions[0].name, 'R');

  // Setting a custom name keeps it when output changes
  patchCommand(p, {kind: 'action', index: 0}, {name: '换弹'});
  applyOutputToCommand(p, {kind: 'action', index: 0}, 'key:E');
  assert.equal(p.actions[0].name, '换弹');

  // Clearing custom name falls back to auto name so engine validation never fails
  patchCommand(p, {kind: 'action', index: 0}, {name: '   '});
  assert.equal(p.actions[0].name, 'E');

  // Switching to layer:hold normalizes trigger to down and disables toggle
  patchCommand(p, {kind: 'action', index: 0}, {trigger: 'long', toggle: true});
  applyOutputToCommand(p, {kind: 'action', index: 0}, 'layer:hold:aim');
  assert.equal(p.actions[0].trigger, 'down');
  assert.equal(p.actions[0].toggle, false);
});

test('virtual gamepad binding seamlessly converts to action when switched to keyboard/sub-command', () => {
  const p = makeProfile('xbox_360');
  // Create default passthrough list and edit south -> key:SPACE
  applyOutputToCommand(p, {kind: 'new', input: 'south', trigger: 'down'}, 'key:SPACE');
  assert.equal(p.actions.length, 1);
  assert.equal(p.gamepad_bindings.some(b => b.input === 'south' && b.output === 'south'), false);

  // Convert an existing gamepad binding (east) to a multi-output chord
  const eastIdx = p.gamepad_bindings.findIndex(b => b.input === 'east');
  assert.ok(eastIdx >= 0);
  applyOutputToCommand(p, {kind: 'gamepad', index: eastIdx}, 'pad:east+layer:hold:aim');
  assert.equal(p.gamepad_bindings.some(b => b.input === 'east'), false);
  const converted = p.actions.find(a => a.input === 'east');
  assert.ok(converted);
  assert.equal(converted.output, 'pad:east+layer:hold:aim');
});

test('camera selections resolve gyro activation/pause and flick enable/pause mutual exclusion', () => {
  const p = makeProfile('none');
  applyCameraSelection(p, 'left_trigger', {kind: 'gyro_hold'});
  assert.equal(p.gyro.enabled, true);
  assert.equal(p.gyro.activation, 'left_trigger');
  assert.equal(p.gyro.activation_mode, 'hold');

  // Binding the same button to pause clears conflicting activation back to always
  applyCameraSelection(p, 'left_trigger', {kind: 'gyro_pause'});
  assert.equal(p.gyro.pause_input, 'left_trigger');
  assert.equal(p.gyro.activation, 'always');
  assert.equal(p.gyro.activation_mode, 'hold');

  // Flick enable vs pause are mutually exclusive
  applyCameraSelection(p, 'south', {kind: 'flick_enable'});
  assert.equal(p.gyro.motion.flick.enable_input, 'south');
  applyCameraSelection(p, 'east', {kind: 'flick_pause'});
  assert.equal(p.gyro.motion.flick.enable_input, null);
  assert.equal(p.gyro.motion.flick.pause_input, 'east');

  // Turn output forces mouse when virtual_gamepad is none
  applyCameraSelection(p, 'right_stick_click', {kind: 'turn', degrees: 180, duration_ms: 100, output: 'right_stick'});
  assert.equal(p.gyro.motion.turns.length, 1);
  assert.equal(p.gyro.motion.turns[0].output, 'mouse');

  // Camera entries map and removal
  assert.equal(cameraBindingsForInput(p, 'left_trigger').length, 1);
  assert.ok(cameraControlEntries(p).has('left_trigger'));
  removeCameraBinding(p, 'gyro_pause', 'left_trigger');
  assert.equal(p.gyro.pause_input, null);
  assert.equal(cameraBindingsForInput(p, 'left_trigger').length, 0);
});

const cardCompiled = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/studio/action-map-card.ts'],
  loader: {'.css':'text'},
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [
    {
      name: 'translation-identity',
      setup(builder) {
        builder.onResolve({filter: /\/i18n$/}, () => ({path: 'translation', namespace: 'test'}));
        builder.onLoad({filter: /.*/, namespace: 'test'}, () => ({
          contents: 'export const t = value => value;',
          loader: 'js',
        }));
        builder.onResolve({filter: /\.module\.css$/}, () => ({path: 'css', namespace: 'css-stub'}));
        builder.onLoad({filter: /.*/, namespace: 'css-stub'}, () => ({
          contents: 'export default {};',
          loader: 'js',
        }));
      },
    },
  ],
});

const {buildActionMapData, buildActionMapSvg} = await import(
  'data:text/javascript;base64,' + Buffer.from(cardCompiled.outputFiles[0].text).toString('base64')
);

test('action-map share card groups actions, chords, and gyro controls into a valid SVG', () => {
  const p = makeProfile('none');
  p.name = 'Silksong';
  p.actions.push(
    {name: '跳跃', input: 'south', output: 'key:SPACE', trigger: 'down', threshold: 0.5},
    {name: '蓄力斩', input: 'west', output: 'key:J', trigger: 'long', threshold: 0.5},
    {name: '快捷治疗', input: 'left_shoulder+east', output: 'key:H', trigger: 'down', threshold: 0.5},
  );
  p.gyro.enabled = true;
  p.gyro.activation = 'left_trigger';
  p.gyro.activation_mode = 'hold';

  const data = buildActionMapData(p, {layout: 'xbox', theme: 'dark', showOutputs: true});
  assert.equal(data.title, 'Silksong');
  assert.ok(data.boundControls.has('south'));
  assert.ok(data.boundControls.has('left_trigger'));
  const face = data.groups.find(g => g.id === 'face');
  assert.equal(face.rows.length, 2);
  assert.equal(face.rows[0].action, '跳跃');
  assert.equal(face.rows[0].badge, 'A');
  assert.equal(face.rows[1].triggerTag, '长按');
  const special = data.groups.find(g => g.id === 'special');
  assert.equal(special.rows.length, 1);
  assert.equal(special.rows[0].action, '快捷治疗');

  const svgDark = buildActionMapSvg(p, {layout: 'xbox', theme: 'dark', showOutputs: true});
  assert.ok(svgDark.startsWith('<?xml version="1.0"'));
  assert.ok(svgDark.includes('Silksong'));
  assert.ok(svgDark.includes('跳跃'));
  assert.ok(svgDark.includes('空格'));

  const svgPs = buildActionMapSvg(p, {layout: 'ps', theme: 'light', showOutputs: false});
  assert.ok(svgPs.includes('×'));
  assert.ok(svgPs.includes('data-theme="light"'));
  assert.ok(!svgPs.includes('>空格<'));
});
