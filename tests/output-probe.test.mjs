import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/studio/output-probe.ts'],bundle:true,write:false,format:'esm',platform:'browser'});
const {watchProbe,canInspect,buttonText,axisPercent,triggerPercent,probeMessage}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const request={revision:8,reconnects:0,target:'xbox_360'};
const healthy={sent:{buttons:4096},reading:{access:'denied',xinput:'match',problem:null,pad:{buttons:4096}}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('only a running virtual output is eligible for the viewer',()=>{
  const status={...request,state:'running',emitting:true,output_gamepad:{target:request.target}};
  assert.ok(canInspect(status));
  for(const change of [{state:'observing'},{emitting:false},{ui_navigation:true},{binding_capture:true},
    {visibility:{error:'fault'}},{output_gamepad:null},{output_gamepad:{target:'none'}}]){
    assert.equal(canInspect({...status,...change}),false);
  }
  assert.equal(canInspect(),false);
});

test('the two rows use the output controller labels and signed range',()=>{
  assert.equal(buttonText({buttons:0x1101},'xbox_360'),'A + LB + ↑');
  assert.equal(buttonText({buttons:0x1101,touchpad_click:true,mic_mute:true},'dualsense'),'× + L1 + ↑ + Touch + Mute');
  assert.equal(buttonText({},'dualshock_4'),'—');
  assert.deepEqual([-32768,0,32767].map(axisPercent),[-100,0,100]);
  assert.deepEqual([0,128,255].map(triggerPercent),[0,50,100]);
});

test('advice distinguishes access, missing XInput, duplicate readings and no current report',()=>{
  const hint=(change)=>probeMessage({...healthy,reading:{...healthy.reading,...change}});
  assert.match(hint({}),/先启动映射/);
  assert.match(hint({access:'open'}),/连接助手/);
  assert.match(hint({access:'off_open'}),/映射时隐藏此手柄/);
  assert.doesNotMatch(hint({access:'off_denied'}),/映射时隐藏此手柄/);
  assert.match(hint({xinput:'empty'}),/未读到 XInput/);
  assert.match(hint({xinput:'multiple'}),/多余手柄/);
  assert.match(hint({problem:'stale'}),/新报告/);
  assert.match(hint({problem:'denied',access:'open'}),/虚拟手柄拒绝访问/);
  assert.match(hint({problem:'elevated'}),/普通用户/);
  assert.match(probeMessage('failed'),/映射可继续运行/);
});

function mock(t,refresh=false){
  const timers=new Map(),calls=[],published=[];
  globalThis.document=new EventTarget();
  globalThis.window={__TAURI_INTERNALS__:{invoke(command,args){
    assert.equal(command,'output_probe');
    const pending=Promise.withResolvers();
    calls.push({...args,...pending});
    if(!args.request)pending.resolve(null);
    return pending.promise;
  }},setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}};
  const stop=watchProbe(request,sample=>published.push(sample),refresh);
  t.after(()=>{stop();delete globalThis.document;delete globalThis.window;});
  return {calls,published,stop,timers,
    visible(show){document.hidden=!show;document.dispatchEvent(new Event('visibilitychange'));},
    advance(ms){const fn=[...timers.keys()].find(fn=>timers.get(fn)===ms);assert.ok(fn);timers.delete(fn);fn();},
  };
}

test('requests are serial and a reply after hide, viewer change or unmount is discarded',async t=>{
  const {calls,published,timers,advance,visible,stop}=mock(t);
  assert.deepEqual([...timers.values()],[7000]);
  assert.deepEqual(calls[0].request,request);
  calls[0].resolve(healthy);
  await tick();
  assert.deepEqual([...timers.values()],[50]);
  advance(50);
  assert.equal(calls[1].viewer,calls[0].viewer);
  visible(false);
  assert.equal(calls[2].request,null);
  assert.equal(timers.size,0);
  visible(true);
  assert.notEqual(calls[3].viewer,calls[0].viewer);
  calls[1].resolve(healthy);
  await tick();
  assert.equal(published.at(-1),'starting');
  stop();
  assert.equal(calls[4].request,null);
  assert.equal(calls[4].viewer,calls[3].viewer);
  calls[3].resolve(healthy);
  await tick();
  visible(true);
  assert.equal(calls.length,5);
  assert.equal(timers.size,0);
  assert.equal(published.at(-1),'starting');
});

test('explicit recheck refreshes the shared observer only on the first poll',async t=>{
  const {calls,advance}=mock(t,true);
  assert.equal(calls[0].request.refresh,true);
  calls[0].resolve(healthy);
  await tick();
  advance(50);
  assert.deepEqual(calls[1].request,request);
});

test('silent Sony streams can resume, terminal problems release the viewer',async t=>{
  const {calls,published,timers,advance}=mock(t);
  for(const problem of ['waiting','stale',null,'busy']){
    calls.at(-1).resolve({reading:{problem}});
    await tick();
    assert.equal(published.at(-1).reading.problem,problem);
    if(problem!=='busy')advance(50);
  }
  assert.equal(calls.at(-1).request,null);
  assert.equal(timers.size,0);
});

for(const mode of ['expired','rejected','inactive'])test('releases a viewer on '+mode+' requests',async t=>{
  const {calls,published,timers,advance}=mock(t);
  if(mode==='expired')advance(7000);
  else if(mode==='rejected')calls[0].reject(new Error('disconnected'));
  else for(let i=0;i<5;i++){
    calls.at(-1).resolve(null);await tick();
    if(i<4)advance(500);
  }
  await tick();
  assert.equal(calls.at(-1).request,null);
  assert.equal(timers.size,0);
  assert.equal(published.at(-1),'failed');
});
