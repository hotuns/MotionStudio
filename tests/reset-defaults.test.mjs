import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const bundle=await build({entryPoints:['src/studio/reset-defaults.ts'],bundle:true,write:false,
  platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},packages:'external',logLevel:'silent'});
const mod={exports:{}};
new Function('module','require',bundle.outputFiles[0].text)(mod,createRequire(import.meta.url));
const {restoreProfile,systemPreferences}=mod.exports;
const defaults={virtual_gamepad:'none',name:'blank',actions:[],layers:[],gyro:{enabled:false,motion:{flick:{enabled:false}},stick_full_scale_dps:360},input:{ltrig_max:1,lstick_center:[0,0]},touchpad:{enabled:false}};
const p={...defaults,name:'custom',virtual_gamepad:'xbox_360',actions:[
  {input:'south',output:'key:A'},{input:'south+east',output:'key:B'},{id:'keep',input:'west',output:'key:C'}],
  gyro:{enabled:true,motion:{flick:{enabled:true}},stick_full_scale_dps:800,right_stick_curve:{enabled:true}},
  input:{ltrig_max:0.8,lstick_center:[0.1,0]},touchpad:{enabled:true},
  layers:[{id:'second',input:'action:keep',settings:{touchpad:{enabled:false},gyro:{enabled:false}},actions:[],disabled_inputs:[]}]};
test('reset removes only menus reserved by the reset inputs',()=>{
 const source={...p,radial_menus:[{button:'south'},{button:'back'}]};
 assert.deepEqual(restoreProfile(source,defaults,'input','','south').radial_menus,[{button:'back'}]);
 assert.equal(restoreProfile(source,defaults,'actions','').radial_menus,undefined);
 assert.equal(source.radial_menus.length,2);
});
test('one input leaves chords and unrelated mappings alone',()=>{
 const next=restoreProfile(p,defaults,'input','','south');
 assert.deepEqual(next.actions,p.actions.slice(1));
 assert.equal(p.actions.length,3);
 assert.ok(next.gamepad_bindings.some(b=>b.input==='south'&&b.output==='south'));
});
test('clearing base bindings preserves layer references',()=>{
 const next=restoreProfile(p,defaults,'actions','');
 assert.deepEqual(next.actions,[p.actions[2]]);
 assert.deepEqual(next.layers,p.layers);
});
test('layer reset only clears matching overrides',()=>{
 const next=restoreProfile(p,defaults,'touch','second');
 assert.deepEqual(next.layers[0].settings,{gyro:{enabled:false}});
 assert.deepEqual(next.touchpad,p.touchpad);
 assert.deepEqual(restoreProfile(p,defaults,'touch','').touchpad,defaults.touchpad);
});
test('separate trigger, stick, motion and compensation scopes',()=>{
 assert.deepEqual(restoreProfile(p,defaults,'sticks','').input,{ltrig_max:0.8,lstick_center:[0,0]});
 assert.deepEqual(restoreProfile(p,defaults,'triggers','').input,{ltrig_max:1,lstick_center:[0.1,0]});
 const next=restoreProfile(p,defaults,'motion','');
 assert.equal(next.gyro.enabled,false);
 assert.equal(next.gyro.stick_full_scale_dps,800);
 assert.equal(next.gyro.motion.flick.enabled,true);
 assert.equal(restoreProfile(p,defaults,'compensation','').gyro.enabled,true);
});
test('full profile keeps identity and output, system reset excludes user data',()=>{
 const next=restoreProfile(p,defaults,'profile','');
 assert.equal(next.name,p.name);
 assert.equal(next.virtual_gamepad,p.virtual_gamepad);
 assert.deepEqual(next.layers,[]);
 const prefs=systemPreferences({games:[],language:'en',calibrations:{},auto_start_mapping:false});
 for(const key of ['games','language','calibrations','device_profiles','hide_interfaces'])assert.ok(!(key in prefs));
 assert.equal(prefs.auto_start_mapping,false);
});
