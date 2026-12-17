import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/binding-progress.ts'],bundle:true,format:'esm',write:false,platform:'node'});
const {progressKey,storeProgress,readBindingDraft,saveBatchProgress,readBatchProgress}=
  await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const data=new Map();
Object.defineProperty(globalThis,'localStorage',{value:{
  getItem:key=>data.get(key)??null,
  setItem:(key,value)=>data.set(key,value),
  removeItem:key=>data.delete(key),
}});

test('floating progress survives interruptions only for the right workspace, profile, layer and rows',()=>{
  const actions=[{name:'Jump',input:'south',output:'key:J'},{name:'Run',input:'east',output:'key:R'}];
  const scope={directory:'portable',profileId:'fps',layerId:'',actions,maxActions:128};
  const progress={cursor:2,values:['key:K',null,null],added:[{name:'Reload',output:'key:L'}]};
  saveBatchProgress(scope,progress);
  const reordered={...scope,actions:[...actions].reverse()};
  for(const changes of [{directory:'installed'},{profileId:'rpg'},{layerId:'aim'},reordered,{maxActions:2}]){
    assert.equal(readBatchProgress({...scope,...changes}),undefined);
  }
  saveBatchProgress(reordered,{cursor:1,values:[null,null],added:[]});
  assert.deepEqual(readBatchProgress({...scope,actions:actions.map(a=>({...a,id:null,trigger:'down'}))}),progress);
  saveBatchProgress(scope,{cursor:0,values:[null,null],added:[]});
  assert.equal(readBatchProgress(scope),undefined);
});

test('partially assigned controller inputs survive a restart without modifying the saved profile',()=>{
  const base={id:'fps',profile:{gyro:{},actions:[]}};
  const entry=structuredClone(base);
  entry.profile.actions.push({name:'Jump',output:'key:J',input:'south'},{name:'Run',output:'key:R',input:''});
  const key=progressKey('portable',entry.id);
  storeProgress(key,{entry,base,layer:''});
  entry.profile.actions[1].input='east';
  const restored=readBindingDraft(key,'fps');
  assert.deepEqual(restored.entry.profile.actions.map(a=>a.input),['south','']);
  assert.deepEqual(restored.base,base);
  assert.equal(readBindingDraft(key,'rpg'),null);
  storeProgress(key,null);
  assert.equal(readBindingDraft(key,'fps'),null);
});
