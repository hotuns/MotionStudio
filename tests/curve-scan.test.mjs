import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/studio/curve-scan.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const {scanSource,sameSource,withScan,speeds,comparison}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const gyro={stick_full_scale_dps:470,right_stick_curve:{model:'bezier',enabled:false,linearize_gyro:false,linearize_stick:true,bezier_points:[[0,0],[1,1]]}};
const draft={id:'range',profile:{virtual_gamepad:'xbox_360',gyro,layers:[{name:'ADS'}]}};
const status={revision:2,reconnects:1,profile_id:'range',state:'running',emitting:true,device:{origin:'physical',gamepad:true},output_gamepad:{target:'xbox_360',connected:true}};
const snapshot={engine_ready:true,restart_count:2,status};

test('the scan is bound to a running physical controller and matching virtual output',()=>{
  const source=scanSource(draft,snapshot);
  assert.ok(sameSource(source,scanSource(draft,snapshot)));
  for(const change of [{profile_id:'other'},{state:'observing'},{emitting:false},{device:{origin:'virtual',gamepad:true}},
    {output_gamepad:{...status.output_gamepad,connected:false}},{output_gamepad:{...status.output_gamepad,target:'dualshock_4'}},
    {active_layers:['ADS']},{ui_navigation:true},{binding_capture:true}]){
    assert.equal(scanSource(draft,{...snapshot,status:{...status,...change}}),undefined);
  }
  for(const change of [{revision:7},{reconnects:2},{profile_id:'other'},{restart_count:3}]){
    assert.equal(sameSource(source,{...source,...change}),false);
  }
  assert.equal(scanSource(draft,{...snapshot,engine_ready:false}),undefined);
});
test('only the base response draft changes, preserving scale, selection and saved Bézier points',()=>{
  const before=structuredClone(draft),points=[[0,0,1],[.5,.25,1],[1,1,1]];
  const next=withScan(draft,points);
  assert.deepEqual(draft,before);
  assert.deepEqual(next.profile.layers,before.profile.layers);
  assert.deepEqual(next.profile.gyro,{...gyro,right_stick_curve:{...gyro.right_stick_curve,model:'points',enabled:true,points}});
  assert.notEqual(next.profile.gyro.right_stick_curve.points,points);
});
test('raw left and right readings use the same scale, including inverted horizontal controls',()=>{
  const row=(percent,l,r)=>({percent,left:{speed:l,pairs:20},right:{speed:r,pairs:22}});
  assert.deepEqual(speeds([row(50,-52,48),row(100,-98,102)]),[
    {percent:50,left:52,right:48,pairs:42},{percent:100,left:98,right:102,pairs:42}]);
  assert.deepEqual(speeds([row(100,0,0)]),[]);
  assert.deepEqual(speeds([row(50,30,20)]),[]);
});

test('retest compares measured bidirectional means at matched input levels only after both passes succeed',()=>{
  const row=(percent,l,r)=>({percent,left:{speed:l,pairs:20},right:{speed:-r,pairs:22}});
  const rows=[row(25,18,22),row(50,52,53),row(100,99,101)];
  const verified=[row(25,25,27),row(50,51,53),row(100,104,104)];
  const report={stage:'done',completed:12,total:12,fit:{points:[[0,0],[1,1]]},rows,verified};
  const raw=speeds(rows),after=speeds(verified);
  assert.deepEqual(comparison(report,raw,after),{before:2.5,after:0});
  assert.deepEqual(comparison(report,after,raw),{before:0,after:2.5});
  for(const change of [{stage:'turning'},{completed:11},{fit:null},{error:'reference_changed'},{total:6,completed:6}]){
    assert.equal(comparison({...report,...change},raw,after),undefined);
  }
  assert.equal(comparison(report,raw,after.slice(1)),undefined);
  assert.equal(comparison(report,raw,[{...after[0],percent:20},...after.slice(1)]),undefined);
});
