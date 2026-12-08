import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

// Pure configuration transforms, with translation identity and no browser/IPC.
const source=readFileSync(new URL('../src/layers.ts',import.meta.url),'utf8').replace("import {t} from './i18n';",'const t=(value:string)=>value;');
const layout=readFileSync(new URL('../src/virtual-gamepad-layout.json',import.meta.url),'utf8');
const compiled=ts.transpileModule(source.replace("import layout from './virtual-gamepad-layout.json';",'const layout='+layout+';'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {editingProfile,newLayer,layerConflicts,updateLayer,layerTerms,actionUsers,layerAction,invalidLayer,layerChanges,linkedOverrides,restoreLayerSetting}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const action=(name,input,trigger='down')=>({name,input,trigger,output:'key:SPACE',threshold:0.5});
const layer=(id,actions=[])=>({id,name:id,input:'left_shoulder',settings:{},actions,disabled_inputs:[]});

test('override preview includes every lower trigger and canonicalizes chord order',()=>{
  const p={actions:[action('Tap','south+left_shoulder','short'),action('Long','left_shoulder+south','long'),action('Other','east')],layers:[layer('edit',[action('New','left_shoulder+south')])]};
  assert.deepEqual(layerConflicts(p,'edit').map(c=>[c.action.name,c.kind]),[['Tap','replaces'],['Long','replaces']]);
});
test('override preview distinguishes disabled inheritance and higher-priority overrides',()=>{
  const low=layer('low',[action('Low','east')]),edit=layer('edit',[action('Edit','south')]),high=layer('high',[action('High','south')]);edit.disabled_inputs=['east'];
  const p={actions:[],layers:[low,edit,high]};
  assert.deepEqual(layerConflicts(p,'edit').map(c=>[c.source,c.action.name,c.kind]),[['low','Low','disabled'],['high','Edit','overridden']]);
  assert.deepEqual(layerConflicts(p,'missing'),[]);
});
test('layer editing preserves activation controls and isolates toggled action overrides',()=>{
  const edit={...layer('edit'),activation_mode:'toggle',exit_input:'east'};
  const p={actions:[action('Base','south')],layers:[edit],layer_reset_input:'start',gyro:{sensitivity:1},stick_deadzone:0.1};
  updateLayer(p,'edit',profile=>{profile.actions.push({...action('Latch','east'),toggle:true});profile.gyro.sensitivity=2;});
  assert.equal(p.actions.length,1);assert.equal(edit.actions[0].toggle,true);assert.equal(edit.activation_mode,'toggle');assert.equal(edit.exit_input,'east');assert.equal(p.layer_reset_input,'start');assert.deepEqual(edit.settings,{gyro:{sensitivity:2}});
});

test('layer action references follow stable ids, including mixed and legacy groups',()=>{
  const aim={...action('Zoom','left_shoulder'),id:'aim'};
  const p={actions:[action('Zoom','east'),aim],layers:[{...layer('edit'),input:'action:aim|right_trigger'}]};
  const l=p.layers[0];
  assert.deepEqual(layerTerms(l),['action:aim','right_trigger']);
  assert.deepEqual(layerTerms({...l,input:'left_shoulder + south'}),['left_shoulder','south']);
  aim.name='Scope';aim.input='west';p.actions.reverse();
  assert.equal(layerAction(p,'action:aim'),aim);
  assert.deepEqual(actionUsers(p,aim),[l]);
  assert.equal(invalidLayer(p,l),false);
  p.actions.shift();
  assert.equal(invalidLayer(p,l),true);
});
test('layer changes show both values and restore linked overrides without dropping siblings',()=>{
  const p={gyro:{sensitivity:2,pause_input:'south',activation:'always',motion:{angle_snap:15,angle_snap_ease:true}}};
  const l={...layer('edit'),settings:{gyro:{pause_input:{clear:true},activation:'west',motion:{angle_snap:0,angle_snap_ease:false}}}};
  assert.deepEqual(layerChanges(p,l),[
    {path:'gyro.pause_input',before:'south',after:null},
    {path:'gyro.activation',before:'always',after:'west'},
    {path:'gyro.motion.angle_snap',before:15,after:0},
    {path:'gyro.motion.angle_snap_ease',before:true,after:false},
  ]);
  for(const key of linkedOverrides(l,'gyro.activation'))restoreLayerSetting(l,key);
  restoreLayerSetting(l,'gyro.motion.angle_snap');
  assert.deepEqual(l.settings,{gyro:{motion:{angle_snap_ease:false}}});
  assert.equal(p.gyro.motion.angle_snap,15);
});

test('new layers edit one trigger and keep later base and virtual changes',()=>{
  const l=newLayer();
  const base={virtual_gamepad:'xbox_360',actions:[action('Tap','south','short'),action('Hold','south','long')],layers:[l]};
  updateLayer(base,l.id,p=>{
    p.actions[0].output='key:A';
    p.gamepad_bindings=p.gamepad_bindings.filter(b=>b.input!=='east');
  });
  assert.equal(l.actions.length,1);
  assert.equal(l.patch.removed_pad.length,1);
  base.actions[1].output='key:B';
  const current=editingProfile(base,l.id);
  assert.equal(current.actions.find(a=>a.trigger==='long').output,'key:B');
  assert.equal(current.actions.find(a=>a.trigger==='short').output,'key:A');
  assert.equal(current.gamepad_bindings.some(b=>b.input==='east'),false);
  assert.equal(base.gamepad_bindings,undefined);
});
