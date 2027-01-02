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
  applyGameAction,
  applyOutputToCommand,
  cameraBindingsForInput,
  cameraControlEntries,
  groupGameActions,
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

test('game action assignment consumes pending rows and copies bound outputs without copying IDs', () => {
  const p = makeProfile('xbox_360');
  p.gamepad_bindings = [{input:'south', output:'south'}, {input:'east', output:'east'}];
  p.actions.push({id:'jump', name:'Jump', input:'', output:'key:SPACE', threshold:0.5});
  applyGameAction(p, {kind:'gamepad', index:0}, 0);
  assert.deepEqual(p.gamepad_bindings, [{input:'east', output:'east'}]);
  assert.equal(p.actions.length, 1);
  assert.equal(p.actions[0].id, 'jump');
  assert.equal(p.actions[0].input, 'south');
  applyGameAction(p, {kind:'new', input:'east', trigger:'long'}, 0);
  assert.equal(p.actions[0].input, 'south');
  assert.equal(p.actions[1].id, undefined);
  assert.equal(p.actions[1].name, 'Jump');
  assert.equal(p.actions[1].output, 'key:SPACE');
  assert.equal(p.actions[1].trigger, 'long');
  assert.equal(p.gamepad_bindings.length, 1);
});

test('reusing an action groups all bindings without changing their indices, IDs or triggers', () => {
  const p = makeProfile('xbox_360');
  const output = 'pad:dpad_up+pad:dpad_left';
  p.actions.push(
    {name:'左探头', id:'lean', input:'south', output, threshold:0.5},
    {name:'右探头', input:'east', output:'pad:dpad_up+pad:dpad_right', threshold:0.5},
  );
  applyGameAction(p, {kind:'new', input:'left_stick_outer_left', trigger:'long'}, 0);
  const groups = () => groupGameActions(p.actions.map((value, index) => ({value, index})));
  const before = structuredClone(p);
  assert.deepEqual(groups().map(group => group.map(entry => entry.index)), [[0, 2], [1]]);
  assert.deepEqual(p, before);
  assert.equal(p.actions[2].trigger, 'long');
  patchCommand(p, {kind:'action', index:2}, {input:'west+east', start_delay_ms:120});
  assert.equal(groups().length, 2);
  patchCommand(p, {kind:'action', index:2}, {name:'另一动作'});
  assert.equal(groups().length, 3);
  assert.equal(p.actions[0].name, '左探头');
  assert.equal(p.actions[0].id, 'lean');
});

test('game action grouping respects output semantics and keeps pending and layer rows separate', () => {
  const row = {name:'Test', input:'south', output:'key:A+key:B', threshold:0.5};
  const values = [
    row, {...row, input:'east', cycle:false, repeat_ms:null}, {...row, cycle:true},
    {...row, output:'key:B+key:A'}, {...row, output:'wheel:up', repeat_ms:50},
    {...row, output:'wheel:up', repeat_ms:100}, {...row, input:''}, {...row, input:''},
    {...row, output:'layer:hold:aim'}, {...row, output:'layer:hold:aim'},
  ];
  const groups = groupGameActions(values.map((value,index) => ({value,index})));
  assert.deepEqual(groups.map(group => group.map(entry => entry.index)), [[0,1],[2],[3],[4],[5],[6],[7],[8],[9]]);
});

test('game action replacement keeps the target chord, activation and identity', () => {
  const p = makeProfile();
  p.actions.push(
    {name:'Swap', input:'', output:'key:1+key:2', cycle:true, threshold:0.5},
    {id:'target', name:'Old', input:'south+east', output:'key:X', trigger:'double', threshold:0.5},
  );
  applyGameAction(p, {kind:'action', index:1}, 0);
  assert.equal(p.actions.length, 1);
  assert.equal(p.actions[0].id, 'target');
  assert.equal(p.actions[0].input, 'south+east');
  assert.equal(p.actions[0].trigger, 'double');
  assert.equal(p.actions[0].name, 'Swap');
  assert.equal(p.actions[0].cycle, true);
});

test('fixed-depth outputs remain actions alongside continuous trigger passthrough', () => {
  const p = makeProfile('xbox_360');
  applyOutputToCommand(p, {kind:'new', input:'east'}, 'pad:right_trigger:30');
  const rt = () => p.gamepad_bindings.filter(b => b.output === 'right_trigger');
  assert.deepEqual(rt(), [{input:'right_trigger',output:'right_trigger'}]);
  assert.equal(p.actions[0].output,'pad:right_trigger:30');
  assert.match(p.actions[0].name,/30%/);
  const rb = p.gamepad_bindings.findIndex(b => b.input === 'right_shoulder');
  applyOutputToCommand(p, {kind:'gamepad',index:rb}, 'pad:right_trigger');
  assert.equal(p.actions[1].input, 'right_shoulder');
  assert.equal(p.actions[1].output, 'pad:right_trigger');
  applyOutputToCommand(p, {kind:'new', input:'left_trigger+east',trigger:'long'}, 'pad:right_trigger:75');
  assert.equal(p.actions[2].trigger,'long');
  assert.equal(rt().length,1);
  const rtIndex = p.gamepad_bindings.findIndex(b => b.output === 'right_trigger');
  applyOutputToCommand(p, {kind:'gamepad',index:rtIndex}, 'pad:right_trigger:60', {continuousAnalog:false});
  assert.equal(rt().length,0);
  assert.equal(p.actions[3].output,'pad:right_trigger:60');
  applyOutputToCommand(p, {kind:'action',index:3}, 'pad:right_trigger', {continuousAnalog:true});
  assert.equal(rt().length,1);
  assert.equal(p.actions.length,3);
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

const {actionMapImageUrl, buildActionMapData, buildActionMapSvg} = await import(
  'data:text/javascript;base64,' + Buffer.from(cardCompiled.outputFiles[0].text).toString('base64')
);

test('Steam Controller cards keep the SC2 outline and distinguish both trackpads', () => {
  const p = makeProfile('none');
  for (const input of ['touch2_zone_1', 'left_paddle1', 'left_shoulder', 'south']) {
    p.actions.push({name:input, input, output:'key:A', trigger:'down', threshold:.5});
  }
  const opts = {layout:'steam', split:true, theme:'dark', style:'controller', showOutputs:true};
  const data = buildActionMapData(p, opts);
  assert.ok(data.boundControls.has('misc2'));
  assert.ok(!data.boundControls.has('touchpad'));
  assert.ok(data.groups.find(group=>group.id==='center').rows.some(row=>row.controls.includes('misc2')));
  const svg = buildActionMapSvg(p, opts);
  assert.match(svg,/M21\.538,16\.55/);
  assert.match(svg,/M20\.122,30\.424/);
  assert.match(svg,/M37\.495,31\.574/);
  assert.match(svg,/Steam Controller 2/);
  assert.match(svg,/L4/);
  assert.doesNotMatch(svg,/PlayStation|NaN|undefined/);
  for(const {anchor} of data.groups.filter(g=>g.anchor)){
    assert.ok(anchor[0]>0 && anchor[0]<1120 && anchor[1]>0 && anchor[1]<700);
  }
});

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
  const src = actionMapImageUrl(svgDark);
  assert.ok(src.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.equal(decodeURIComponent(src.slice(src.indexOf(',') + 1)), svgDark);
  assert.ok(svgDark.includes('Silksong'));
  assert.ok(svgDark.includes('跳跃'));
  assert.ok(svgDark.includes('空格'));

  const svgPs = buildActionMapSvg(p, {layout: 'ps', theme: 'light', showOutputs: false});
  assert.ok(svgPs.includes('×'));
  assert.ok(svgPs.includes('data-theme="light"'));
  assert.ok(!svgPs.includes('>空格<'));
});

const guideOptions = {layout:'xbox', theme:'light', style:'guide', showOutputs:false};
test('standalone mapping cards keep the spatial palette across themes and controller artwork',()=>{
  const p=makeProfile();
  p.gyro.enabled=true;
  p.gyro.activation='left_trigger';
  p.actions=[
    {name:'Interact',input:'south',output:'key:F'},
    {name:'Reload',input:'east',trigger:'long',output:'key:R'},
  ];
  for(const layout of ['ps','xbox','steam']) for(const theme of ['light','dark']){
    const svg=buildActionMapSvg(p,{...guideOptions,style:'controller',theme,layout});
    assert.match(svg,/pattern id="dots" width="24"/);
    assert.ok(svg.includes(theme==='light'?'#f2542d':'#ff6647'));
    assert.ok(svg.includes(theme==='light'?'#2563eb':'#60a5fa'));
    assert.match(svg,/#7c3aed/);
    assert.doesNotMatch(svg,/undefined|NaN|var\(--/);
  }
});

test('share guide merges alternate inputs and keeps chords, tags and destinations distinct', () => {
  const p = makeProfile('xbox_360');
  const lean = {name:'左探头', input:'south', output:'pad:dpad_up+pad:dpad_left'};
  p.actions = [lean, {...lean,input:'left_stick_outer_left',trigger:'long'},
    {name:'切换任务',input:'misc2+misc3',output:'key:TAB',trigger:'double'},
    {name:'未绑定动作',input:'',output:'key:Q'}];
  const before = structuredClone(p);
  const guide = buildActionMapSvg(p,guideOptions);
  assert.equal(guide.match(/>左探头</g)?.length,1);
  for (const label of ['或','左摇杆外圈 ←','长按','扩展键 2','+','扩展键 3','双击']) assert.ok(guide.includes('>'+label+'<'),label);
  assert.doesNotMatch(guide,/未绑定动作|方向键 ↑|未设置映射|动作输出/);
  const spatial = buildActionMapSvg(p,{...guideOptions,style:'controller'});
  assert.equal(spatial.match(/>左探头</g)?.length,2);
  assert.doesNotMatch(spatial,/右摇杆|未设置映射/);
  assert.deepEqual(p,before);
  p.actions.push({...lean,input:'east',output:'pad:south'});
  const data = buildActionMapData(p,{...guideOptions,layout:'ps',showOutputs:true});
  assert.equal(data.rows[0].badge,'×');
  assert.equal(data.rows[0].output,'方向键 ↑ + 方向键 ←');
  assert.equal(data.rows.at(-1).output,'A');
  assert.equal(buildActionMapSvg(p,guideOptions).match(/>左探头</g)?.length,2);
});

test('all layers include only differences, command entry, exit and disabled inputs', () => {
  const p = makeProfile('xbox_360');
  p.actions = [{name:'菜单',id:'keep',input:'start',output:'key:TAB'},
    {name:'进入瞄准',id:'open',input:'left_shoulder+east',trigger:'double',output:'layer:toggle:aim'},
    {name:'跳',id:'jump',input:'south',output:'key:SPACE'},
    {name:'蹲',id:'crouch',input:'west',output:'key:C'}];
  p.layer_reset_input = 'guide';
  Object.assign(p.layers[0], {exit_input:'back',patch:{removed:['crouch'],removed_pad:['east:down:east'],pad:[]},
    actions:[{...p.actions[2], name:'翻滚',output:'key:R'}],settings:{gyro:{enabled:true, activation:'left_trigger'}}});
  const before = structuredClone(p);
  const current = buildActionMapData(p,{...guideOptions,layerId:'aim'});
  assert.deepEqual(current.rows.map(r=>r.action),['菜单','进入瞄准','翻滚','按住启用体感']);
  assert.ok(current.hint.includes('双击 LB + B'));
  assert.match(current.hint,/退出层 View/);
  assert.match(current.hint,/返回基础层 Home/);
  const all = buildActionMapData(p,{...guideOptions,layerId:'aim',scope:'all'});
  assert.ok(all.subtitle.includes('基础层'));
  assert.equal(all.layers.length,1);
  assert.match(all.layers[0].gyroSummary,/按住 LT/);
  assert.deepEqual(all.layers[0].rows.filter(r=>r.removed).map(r=>r.action),['跳','蹲','虚拟手柄 · B']);
  assert.deepEqual(all.layers[0].rows.filter(r=>!r.removed).map(r=>r.action),['翻滚','按住启用体感']);
  for (const style of ['guide','controller']) {
    const svg = buildActionMapSvg(p,{...guideOptions,style,scope:'all'});
    assert.equal(svg.match(/>菜单</g)?.length,1);
    assert.match(svg,/停用 · 跳/);
    assert.match(svg,/翻滚/);
  }
  assert.deepEqual(p,before);
});

test('an output-only layer override keeps identical siblings and produces one change', () => {
  const p = makeProfile();
  const a = {name:'跳', input:'south', output:'key:J'};
  p.actions = [a,{...a,output:'key:SPACE'}];
  p.layers[0].actions = [{...a,output:'key:K'},a];
  for (const showOutputs of [false,true]) {
    const options = {...guideOptions,scope:'all',showOutputs};
    const changes = buildActionMapData(p,options).layers[0].rows;
    assert.equal(changes.length,1);
    assert.equal(changes[0].outputChanged,true);
    assert.equal(changes[0].output,showOutputs ? 'K' : undefined);
    const svg = buildActionMapSvg(p,options);
    assert.match(svg,/输出已更改/);
    assert.doesNotMatch(svg,/停用/);
  }
});

test('legacy layer guide resolves action conditions, overrides and inherited rows', () => {
  const p = makeProfile();
  p.actions = [{id:'aimButton',name:'开镜',input:'left_trigger',output:'mouse:right'},
    {name:'跳',input:'south',output:'key:SPACE'}, {name:'蹲',input:'east',output:'key:C'}];
  Object.assign(p.layers[0], {input:'action:aimButton|left_shoulder', disabled_inputs:['east'],
    actions:[{name:'翻滚',input:'south',output:'key:R'}]});
  const current = buildActionMapData(p,{...guideOptions,layerId:'aim',layout:'ps'});
  assert.deepEqual(current.rows.map(row=>row.action),['开镜','翻滚']);
  assert.equal(current.hint,'按住启用 L2 或 L1');
  assert.deepEqual(current.layers,[]);
});

test('guide wraps and escapes long names and handles two touchpads, gyro chords and delayed passthrough', () => {
  const p = makeProfile('dualsense');
  p.name = '<test & demo>';
  p.actions = [{input:'misc2',name:'很长的名字'.repeat(9)+'尾',output:'key:J'}];
  p.gyro.enabled = true;
  p.gyro.activation = 'left_shoulder+right_shoulder';
  p.gyro.pause_input = 'south|west';
  p.gamepad_bindings = [{input:'north',output:'north',end_delay_ms:144}];
  const opts = {...guideOptions,split:true};
  const data = buildActionMapData(p,opts);
  assert.equal(data.rows[0].badge,'触摸板 2 按下');
  assert.ok(data.boundControls.has('touchpad'));
  assert.equal(data.rows.filter(r=>r.activation).length,1);
  assert.ok(data.gyroSummary.includes('LB + RB'));
  const svg = buildActionMapSvg(p,opts);
  assert.ok(svg.includes('&lt;test &amp; demo&gt;'));
  assert.doesNotMatch(svg,/…|NaN|undefined|<test/);
  assert.match(svg,/尾</);
  assert.match(svg,/延迟松开 144 ms/);
  assert.equal(svg.match(/>按住暂停体感</g)?.length,1);
});

test('timing stays with a digital pad binding when it becomes a grouped action', () => {
  const p = makeProfile('xbox_360');
  p.gamepad_bindings = [{input:'south',output:'south'}];
  const ref = {kind:'gamepad',index:0};
  patchCommand(p,ref,{start_delay_ms:50,end_delay_ms:144});
  applyOutputToCommand(p,ref,'pad:south+pad:west');
  assert.equal(p.actions.length,1);
  assert.equal(p.actions[0].start_delay_ms,50);
  assert.equal(p.actions[0].end_delay_ms,144);
});

const timingBundle=await build({
  absWorkingDir:fileURLToPath(new URL('../',import.meta.url)),
  entryPoints:['src/studio/command-timing.ts'],bundle:true,write:false,format:'esm',platform:'node',
  plugins:[{name:'timing',setup(b){
    b.onResolve({filter:/\/i18n$/},()=>({path:'i18n',namespace:'test'}));
    b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const t = value => value;'}));
  }}],
});
const {previewWindow,dragTiming,previewPresses,pressedIndex}=await import(
  'data:text/javascript;base64,'+Buffer.from(timingBundle.outputFiles[0].text).toString('base64'));

test('command timing preview and bar edits preserve independent release times', () => {
  const v={start_delay_ms:50,end_delay_ms:144};
  assert.deepEqual(previewWindow(v,200),{start:50,end:344,skipped:false,open:false});
  assert.equal(previewWindow(v,20).end,214);
  assert.equal(previewWindow({...v,trigger:'on_release',trigger_ms:75},200).end,469);
  assert.equal(previewWindow({...v,trigger:'long'},200).skipped,true);
  assert.equal(previewWindow({...v,trigger:'short'},300).skipped,true);
  assert.deepEqual(dragTiming(v,200,'move',20,[],0),{start_delay_ms:70,end_delay_ms:164});
  assert.deepEqual(dragTiming(v,200,'start',52,[100],3),{start_delay_ms:100});
  assert.deepEqual(dragTiming(v,200,'end',2000,[],0),{end_delay_ms:1000});
  assert.deepEqual(dragTiming({...v,trigger:'on_press'},200,'move',20,[],0),{start_delay_ms:70,end_delay_ms:144});
});

test('turbo rows keep their own phase and finish the delayed final press', () => {
  const first={trigger:'down',turbo_ms:300};
  const second={...first,start_delay_ms:50,end_delay_ms:50};
  assert.deepEqual(previewPresses(first,1000,1250),[
    {start:0,end:150},{start:300,end:450},{start:600,end:750},{start:900,end:1000},
  ]);
  assert.deepEqual(previewPresses(second,1000,1250),[
    {start:50,end:200},{start:350,end:500},{start:650,end:800},{start:950,end:1050},
  ]);
  const presses=previewPresses(second,320,500);
  assert.deepEqual(presses,[{start:50,end:200},{start:350,end:370}]);
  assert.deepEqual([49,50,199,200,320,349,350,369,370,500].map(ms=>pressedIndex(presses,ms)),
    [-1,0,0,-1,-1,-1,1,1,-1,-1]);
  assert.deepEqual(previewPresses({...second,end_delay_ms:0},320,500),[{start:50,end:200}]);
  assert.deepEqual(previewPresses(second,20,500),[{start:50,end:120}]);
});

test('the release delay extends the gate without restarting turbo or adding an edge at its end', () => {
  const v={turbo_ms:100,end_delay_ms:125};
  assert.deepEqual(previewPresses(v,75,500),[{start:0,end:50},{start:100,end:150}]);
  assert.deepEqual(previewPresses({...v,turbo_ms:null},75,500),[{start:0,end:200}]);
  assert.deepEqual(previewPresses({...v,toggle:true,start_delay_ms:30},75,240),[
    {start:30,end:80},{start:130,end:180},{start:230,end:240},
  ]);
});

test('timing preview applies turbo only inside a recognized gesture or fixed pulse', () => {
  const v={trigger_ms:130,start_delay_ms:20,turbo_ms:100};
  assert.deepEqual(previewPresses({...v,trigger:'on_press'},10,500),[{start:20,end:70},{start:120,end:150}]);
  assert.deepEqual(previewPresses({...v,trigger:'on_release'},80,500),[{start:100,end:150},{start:200,end:230}]);
  assert.deepEqual(previewPresses({...v,trigger:'long',sustain:false},400,500),[{start:150,end:160}]);
  assert.deepEqual(previewPresses({...v,trigger:'short'},120,500),[{start:140,end:190},{start:240,end:260}]);
  assert.deepEqual(previewPresses({...v,trigger:'short'},150,500),[]);
  assert.deepEqual(previewPresses({...v,trigger:'long',toggle:true},110,500),[]);
  assert.equal(pressedIndex([],0),-1);
});

test('a sustained long press released at its threshold produces the engine pulse', () => {
  const v={trigger:'long',trigger_ms:250,sustain:true,turbo_ms:100};
  assert.deepEqual(previewPresses(v,249,500),[]);
  assert.deepEqual(previewPresses(v,250,500),[{start:250,end:260}]);
  assert.deepEqual(previewPresses({...v,start_delay_ms:5},250,500),[{start:255,end:260}]);
  assert.deepEqual(previewPresses({...v,start_delay_ms:20},250,500),[{start:270,end:280}]);
  assert.deepEqual(previewPresses(v,375,500),[{start:250,end:300},{start:350,end:375}]);
});

test('dragging a delayed double press keeps its phase relative to the second press and clips at the visible span', () => {
  const v={trigger:'double',turbo_ms:100,start_delay_ms:20};
  const moved={...v,...dragTiming(v,300,'move',50,[],0)};
  assert.deepEqual(previewPresses(moved,300,60),[]);
  assert.deepEqual(previewPresses(moved,300,200),[{start:70,end:120},{start:170,end:200}]);
  assert.deepEqual(previewPresses(moved,300,500),[{start:70,end:120},{start:170,end:220},{start:270,end:320}]);
});

test('turbo respects the minimum period and keeps fractional release boundaries', () => {
  assert.deepEqual(previewPresses({turbo_ms:1},25,500),[{start:0,end:10},{start:20,end:25}]);
  const odd=previewPresses({turbo_ms:101},202,500);
  assert.deepEqual(odd,[{start:0,end:50.5},{start:101,end:151.5}]);
  assert.equal(pressedIndex(odd,50.49),0);
  assert.equal(pressedIndex(odd,50.5),-1);
});
