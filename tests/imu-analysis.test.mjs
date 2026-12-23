import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/studio/imu-analysis.ts'],bundle:true,write:false,format:'esm'});
const {assess,axisResult,fresh}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const sample=(mean=[0,1,0],extra={})=>({latest:mean,mean,min:mean,max:mean,stddev:[0,0,0],
  norm_mean:Math.hypot(...mean),norm_stddev:0,count:150,duration_ms:1490,age_ms:2,serial:150,...extra});

test('malformed, insufficient and stale frames cannot pass a still check',()=>{
  assert.equal(fresh(),false);
  for(const change of [{latest:[1,0]},{mean:[0,NaN,0]},{norm_mean:Infinity},{stddev:[0,0,-1]},
    {count:0},{age_ms:251},{age_ms:-1},{duration_ms:NaN},{serial:-1}]){
    assert.equal(fresh(sample(undefined,change)),false);
  }
  for(const change of [{count:19},{duration_ms:999},{age_ms:251}]){
    const w=sample(undefined,change);
    assert.deepEqual(assess(w),{state:'waiting'});
    assert.deepEqual(assess(sample(),w),{state:'waiting'});
  }
});

test('static screening checks the full gravity norm and both f32 boundaries',()=>{
  assert.deepEqual(assess(sample([0,0,0])),{state:'zero'});
  assert.deepEqual(assess(sample([0,0.48,0.64])),{state:'low'});
  assert.deepEqual(assess(sample([0.6,0.8,0])),{state:'normal'});
  for(const [g,state] of [[.949,'low'],[.95,'normal'],[1.05,'normal'],[1.051,'high']]){
    assert.deepEqual(assess(sample([0,Math.fround(g),0])),{state,face:2});
  }
});

test('motion invalidates the face even at constant 1 g',()=>{
  assert.deepEqual(assess(sample(undefined,{stddev:[.02,.02,0]})),{state:'moving'});
  assert.deepEqual(assess(sample(),sample([0,6,0])),{state:'moving'});
  assert.deepEqual(assess(sample(),sample([0,0,0],{stddev:[0,0,3]})),{state:'moving'});
});

test('six-face orientation is independent of sensor scaling and rejects excessive tilt',()=>{
  for(let face=0;face<6;face++){
    const direction=[0,0,0];
    direction[Math.floor(face/2)]=face%2?-.55:.55;
    assert.deepEqual(assess(sample(direction)),{state:'low',face});
  }
  assert.equal(assess(sample([1,.17,0])).face,0);
  assert.equal(assess(sample([1,.18,0])).face,undefined);
});

test('opposite signed readings separate gain from zero bias',()=>{
  assert.deepEqual(axisResult(.875,-.625),{gain:.75,bias:.125});
  assert.deepEqual(axisResult(.875,-1.125),{gain:1,bias:-.125});
  for(const pair of [[1],[0,-1],[1,1],[-1,1],[NaN,-1],[1,-Infinity]])assert.equal(axisResult(...pair),undefined);
});
