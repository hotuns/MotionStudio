import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/curve-parameters.ts'],bundle:true,write:false,format:'esm'});
const {encodeParameters,parseParameters}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const brake=[{key:'brake_threshold',value:33.3333333333,min:.01,max:1000},
  {key:'brake_strength',value:.52,min:0,max:1,offset:100,factor:-100}];
const format='ms-curve-v1';
const model='parameters';
const domain='stability:brake:jsm:';
const data=(parameters,fields={})=>JSON.stringify({format,model,domain,parameters,...fields});

test('parameter chart preserves guide values without copying graph coordinates',()=>{
  const text=encodeParameters(domain,brake);
  assert.deepEqual(JSON.parse(text),{format,model,domain,parameters:{brake_threshold:33.3333333333,brake_strength:.52}});
  assert.deepEqual(parseParameters(domain,brake,text).value,[['brake_threshold',33.3333333333],['brake_strength',.52]]);
  const flick=[{key:'duration',value:86.25,min:0,max:2000}];
  assert.deepEqual(parseParameters('flick_release',flick,encodeParameters('flick_release',flick)).value,[['duration',86.25]]);
});

test('rejects incompatible chart, unknown or missing guide values and invalid ranges',()=>{
  const params={brake_threshold:22,brake_strength:.3};
  for(const text of ['', 'null', '[]', data(params,{format:'other'}),data(params,{model:'points'}),
    data(params,{domain:'stability:snap:jsm:both'}),data({...params,unrelated:1}),data({brake_threshold:3}),
    data({brake_threshold:5,other:.4}),data({...params,brake_strength:'0'}),data({...params,brake_strength:1.1}),
    data({...params,brake_threshold:0}),data({...params,brake_strength:null})]){
    assert.ok(parseParameters(domain,brake,text).error);
  }
});

test('checks acceleration guides together, including precision of native f32 values',()=>{
  const pair=[{key:'start_dps',value:40,min:0,max:179},{key:'full_dps',value:180,min:41,max:2000}];
  const read=(start_dps,full_dps)=>parseParameters(domain,pair,data({start_dps,full_dps}));
  assert.deepEqual(read(300,500).value,[['start_dps',300],['full_dps',500]]);
  assert.deepEqual(read(0,30).value,[['start_dps',0],['full_dps',30]]);
  for(const inputs of [[300,300],[300,299],[180,180.0000001],[1001,1500],[40,2001],[0,.9]])assert.ok(read(...inputs).error);
  assert.ok(parseParameters(domain,pair.slice(0,1),data({start_dps:200})).error);
});
