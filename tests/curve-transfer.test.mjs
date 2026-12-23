import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/curve-transfer.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const {encodeCurve,parseCurve}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const game={model:'points',domain:'game'}, pad={model:'points',domain:'pad'};
const bezier={model:'bezier',domain:'game'}, stick={model:'bezier',domain:'stick_mouse'};
const accel={model:'points',domain:'acceleration'}, action={model:'points',domain:'action'};
const roundTrip=(spec,points)=>assert.deepEqual(parseCurve(spec,encodeCurve(spec,points)),{points});
const reject=(spec,text)=>assert.ok(parseCurve(spec,text).error,String(text).slice(0,120));

test('copy preserves fractional anchors, Bézier handles and all game exponents',()=>{
  roundTrip(game,[[0,0,1.35791357913579],[.123456789012345,.03579,1],[.6789,.03579],[1,1,1]]);
  const p=[[0,0],[1/9,0],[2/9,1/9],[1/3,1/3],[.51,.45],[.88,.91],[1,1]];
  roundTrip(bezier,p);
  assert.deepEqual(parseCurve(stick,encodeCurve(bezier,p)),{points:p});
  assert.deepEqual(parseCurve(pad,encodeCurve(game,[[0,0,1],[1,1,1]])).points,[[0,0],[1,1]]);
  reject(pad,encodeCurve(game,[[0,0,2],[1,1]]));
  reject(bezier,encodeCurve(game,[[0,0],[.2,.1],[.4,.5],[1,1]]));
});

test('paste supports the legacy game table, percentages, JSON and single CSS spans',()=>{
  assert.deepEqual(parseCurve(game,'0 0 2; 20, 5; 100, 100').points,[[0,0,2],[.2,.05],[1,1]]);
  assert.deepEqual(parseCurve(pad,'0 0； 25%，10％;100 100').points,[[0,0],[.25,.1],[1,1]]);
  assert.deepEqual(parseCurve(pad,'0\t0\n.2\t.3\n1\t1').points,[[0,0],[.2,.3],[1,1]]);
  const p=[[0,0],[.6,.1],[.4,.9],[1,1]];
  for(const text of [JSON.stringify(p),'0,0;60,10;40,90;100,100','cubic-bezier(.6,.1, .4,.9)']){
    assert.deepEqual(parseCurve(bezier,text).points,p);
  }
});

test('target axes and units are validated before applying',()=>{
  roundTrip(accel,[[0,3],[300,10],[4000,.7]]);
  roundTrip({...accel,model:'bezier'},[[.5,8],[50,5],[100,10],[4000,2]]);
  roundTrip(action,[[.01,.6],[.8,.03]]);
  reject(pad,encodeCurve(action,[[.01,.6],[.8,.03]]));
  reject(accel,encodeCurve(pad,[[0,0],[1,1]]));
  reject(action,encodeCurve(accel,[[0,0],[1,1]]));
  reject(accel,'0 0; 100% 1');
  reject(accel,'0 1; 4001 10');
  reject(accel,'0 1; 4000 10.1');
  reject(game,'0 0; 0.25 0.6; 0.5 0.3; 1 1');
  reject(game,'0 0 1e-100; 1 1');
  reject(pad,'0 0; 0.5 0.25; 0.5000000001 0.5; 1 1');
  reject(bezier,'cubic-bezier(.2,-.1,.8,1.1)');
  reject(bezier,'0 0; .1 0; .2 0; .5 0; .4 .7; .9 .9; 1 1');
  const decreasing=[[0,0],[.1,.5],[.3,.3],[.5,.2],[.6,.1],[.9,.8],[1,1]];
  roundTrip(stick,decreasing);
  reject(bezier,encodeCurve(stick,decreasing));
});

test('engine limits and invalid payloads fail safely',()=>{
  const straight=n=>Array.from({length:n},(_,i)=>[i/(n-1),i/(n-1)]);
  roundTrip(pad,straight(32));
  reject(pad,JSON.stringify(straight(33)));
  roundTrip(game,straight(256));
  reject(game,JSON.stringify(straight(257)));
  roundTrip(stick,straight(94));
  reject(stick,JSON.stringify(straight(97)));
  roundTrip(bezier,straight(766));
  reject(bezier,JSON.stringify(straight(769)));
  reject(stick,'cubic-bezier(0,,1,1)');
  reject(stick,'0 0; .5 .5; 1 1');
  for(const text of ['','{','[[0,0],[1,null]]','[[0,0],["1",1]]','[[0,0],[1e999,1]]','0 0;1,','x'.repeat(140000),
    '{"format":"ms-curve-v1","model":"points","domain":[],"points":[[0,0],[1,1]]}',
    '{"format":"ms-curve-v2","model":"points","domain":"pad","points":[[0,0],[1,1]]}'])reject(pad,text);
});
