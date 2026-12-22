import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const {outputFiles}=await build({
  absWorkingDir:fileURLToPath(new URL('../', import.meta.url)),
  entryPoints:['src/controller-check.ts'],bundle:true,write:false,platform:'node',format:'esm',
  plugins:[{name:'no-ui',setup(b){
    b.onResolve({filter:/i18n$/},()=>({path:'i18n',namespace:'test'}));
    b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const t = value => value;'}));
  }}],
});
const {observedInput,startCheck,checkInput,toggleBackTest}=await import(
  'data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const device={id:1,path:'pad-1',origin:'physical',name:'Gamepad',gyro:true,buttons:['south','left_paddle1']};
const status={device,state:'observing',input_serial:1,last_input:'south',input_chord:['south'],
  buttons:[],axes:[0,0,0,0,0,0],gyro:[0,0,0],stats:{gyro_events:10}};
const press=(key,patch={})=>({...status,last_input:key,input_serial:2,input_chord:[key],...patch});
const listen=()=>toggleBackTest(startCheck(status),status);

test('checks use the selected live device only in observation mode',()=>{
  assert.equal(observedInput(device,status),status);
  for (const patch of [{state:'waiting'},{state:'faulted'},{state:'idle'},{state:'running'},{emitting:true},
    {ui_navigation:true},{binding_capture:true},{device:null},{device:{...device,path:'pad-2'}},{device:{...device,id:2}},
    {device:{...device,origin:'virtual'}},{device:{...device,name:'HIDMaestro XInput Companion'}}]) {
    assert.equal(observedInput(device,{...status,...patch}),null);
  }
});

test('a fresh session ignores stale inputs, remembers quick presses and checks each axis separately',()=>{
  const start=startCheck(status);
  assert.equal(checkInput(start,status),start);
  const first=checkInput(start,press('east',{axes:[0,.65,.05,.02,.05,.6]}));
  assert.equal(first.button,'east');
  assert.equal(first.leftStick,true);
  assert.equal(first.rightStick,false);
  assert.equal(first.leftTrigger,false);
  assert.equal(first.rightTrigger,true);
  assert.equal(first.extra,undefined);
  const later=checkInput(first,press('right_stick_down',{input_serial:3,input_chord:['left_trigger','right_stick_down']}));
  assert.equal(later.button,'east');
  assert.equal(later.leftTrigger,true);
  assert.equal(later.rightStick,true);
  assert.equal(checkInput(later,status).button,undefined);
});

test('gyro needs new samples, with movement verified separately',()=>{
  const start=startCheck(status);
  assert.equal(checkInput(start,{...status,gyro:[0,120,0]}).gyro,'pending');
  const still=checkInput(start,{...status,stats:{gyro_events:13}});
  assert.equal(still.gyro,'samples');
  const moving=checkInput(still,{...status,gyro:[0,-56,0],stats:{gyro_events:20}});
  assert.equal(moving.gyro,'motion');
  assert.equal(checkInput(moving,{...status,stats:{gyro_events:21}}).gyro,'motion');
});

test('only a dedicated rear button test can report a possible duplicate mapping',()=>{
  assert.equal(checkInput(startCheck(status),press('south')).back,undefined);
  const held=checkInput(listen(),press('south',{buttons:[true]}));
  assert.equal(held.back.step,'held');
  assert.deepEqual(checkInput(held,press('south')).back,{step:'ordinary',key:'south'});
  assert.deepEqual(checkInput(listen(),press('left_paddle1')).back,{step:'extra',key:'left_paddle1'});
  const cancelled=toggleBackTest(listen(),status);
  assert.equal(checkInput(cancelled,press('south')).back,undefined);
});

test('rear check waits for neutral and rejects chords or ambiguous edges',()=>{
  const armed=toggleBackTest(startCheck(status),{...status,buttons:[true]});
  assert.equal(armed.back.step,'neutral');
  assert.equal(checkInput(armed,status).back.step,'ready');
  for(const s of [press('south',{input_chord:['south','east']}),press('east',{input_serial:3}),press('right_stick_left')])
    assert.equal(checkInput(listen(),s).back.step,'retry');
});

test('a touchpad or second touchpad click can never pass as a rear button',()=>{
  for(const key of ['touchpad','misc2','touch1']) {
    const seen=checkInput(listen(),press(key,{device:{...device,touchpads:2}}));
    assert.equal(seen.extra,undefined);
    assert.equal(seen.back.step,'retry');
  }
  assert.equal(checkInput(listen(),press('misc2')).extra,'misc2');
});

test('Switch Capture does not count as a verified rear button',()=>{
  const ns={...device,vendor:0x057e,product:0x2009};
  const seen=checkInput(listen(),press('misc1',{device:ns}));
  assert.equal(seen.extra,undefined);
  assert.equal(seen.back.step,'retry');
  assert.equal(checkInput(listen(),press('left_paddle1',{device:ns})).back.step,'extra');
});
