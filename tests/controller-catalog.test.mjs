import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/controller-catalog.ts'],bundle:true,write:false,format:'esm',loader:{'.md':'text'}});
const {searchControllers,searchSupportedControllers:inApp}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const first=query=>searchControllers(query)[0];

test('the offline guide covers each linked model row and keeps distinct portal IDs',()=>{
  const source=readFileSync(new URL('../docs/chinese-controller-guide.md',import.meta.url),'utf8');
  const count=source.split(/\r?\n/).filter(line=>line.startsWith('|')&&line.includes('][')).length;
  const all=searchControllers('');
  assert.ok(count>=33);
  assert.equal(all.filter(g=>g.confidence!=='standard').length,count);
  assert.equal(new Set(all.map(g=>g.id)).size,all.length);
  for(const g of all){
    assert.ok(g.connections.length>0&&g.connections.every(c=>['usb','bluetooth','receiver'].includes(c)),g.name);
    for(const v of [g.name,g.mode,g.how,g.buttons,g.gyro]){
      assert.ok(v);assert.doesNotMatch(v,/\[|\]|\*\*|https?:/);
    }
  }
  assert.equal(searchControllers('黑武士3').length,2);
  assert.equal(first('天王星8K').id,'g8-天王星-8KG7-Pro-8K-PC');
});

test('Chinese names, mixed scripts, alternate names and grouped models resolve offline',()=>{
  for(const [a,b] of [['ＡＰＥＸ-６ＰＲＯ','飞智 八爪鱼 6'],['黑武士4','fLyDiGi Vader4'],
    ['盖世小鸡 天王星','G7PRO8K'],['8BitDo Pro3','八位堂Pro3'],['墨将彩虹3','Blitz2'],['kk3 PRO','谷粒KK3Pro']]){
    assert.ok(first(a),a);
    assert.equal(first(a).id,first(b)?.id,b);
  }
  assert.equal(searchControllers('九尾狐 8k').length,1);
  assert.equal(first('九尾狐 Pro 非 8K 版').id,first('九尾狐非8K').id);
  assert.equal(first('飞智APEX6').id,first('八爪鱼6').id);
  for(const g of searchControllers(''))assert.ok(searchControllers(g.name).some(item=>item.id===g.id),g.name);
  assert.deepEqual(searchControllers('牌子未知'),[]);
  assert.equal(first('DS5').id,'dualsense');
  assert.equal(first('ds4').id,'dualshock4');
  assert.equal(first('NS Pro').id,'switch-pro');
  assert.deepEqual(searchControllers('Xbox').map(g=>g.id),['xbox']);
});

test('transport guidance distinguishes tested receiver modes from unverified variants',()=>{
  const g=first('3537:10B8');
  assert.deepEqual(g.connections,['receiver']);
  assert.equal(g.confidence,'tested');
  assert.match(g.how,/Home \+ A.*黄灯.*3537:10B8/);
  assert.match(g.note,/固件.*无需重置/);
  assert.equal(first('九尾狐 8K').confidence,'tested');
  assert.equal(first('八爪鱼6').confidence,'driver');
  assert.match(first('八爪鱼6').note,/允许第三方应用接管映射/);
  assert.deepEqual(first('八爪鱼6').connections,['usb','receiver']);
  assert.deepEqual(first('八位堂Pro3').connections,['usb','bluetooth']);
  assert.deepEqual(first('Ultimate 2C').connections,['bluetooth']);
  assert.equal(first('光剑').confidence,'tested');
  assert.equal(first('天剑').confidence,'unverified');
  assert.match(first('光剑').buttons,/触摸板滑动/);
});

test('English covers all visible guide fields and keeps Chinese lookup IDs',()=>{
  const entries=searchControllers('','en');
  assert.deepEqual(entries.map(g=>g.id),searchControllers('').map(g=>g.id));
  for(const {name,mode,how,buttons,gyro,note} of entries){
    assert.doesNotMatch(name+mode+how+buttons+gyro+note,/[\u3400-\u9fff]/,name);
  }
  assert.match(searchControllers('天王星','en')[0].name,/GameSir/);
});

test('in-app results only promote reviewed models and keep the tested transport explicit',()=>{
  const all=inApp('');
  assert.equal(all.filter(g=>g.confidence==='standard').length,4);
  assert.equal(all.filter(g=>g.confidence==='driver').length,14);
  assert.deepEqual(all.filter(g=>g.confidence==='tested'),[...inApp('天王星8K'),...inApp('九尾狐8K'),...inApp('光剑 Plus')]);
  assert.deepEqual(inApp('九尾狐8K')[0].connections,['usb']);
  assert.equal(new Set(all.map(g=>g.id)).size,all.length);
  for(const query of ['天剑','风刃','九尾狐非8K','G7 Pro 普通版','风行者'])assert.deepEqual(inApp(query),[]);
  for(const method of ['bluetooth','usb','receiver']){
    for(const {name,mode,how,note,buttons,gyro} of inApp('','en',method)){
      assert.doesNotMatch(name+mode+how+note+buttons+gyro,/[㐀-鿿]/,name);
    }
  }
});

test('G7 Pro 8K exposes independent inputs and Saber Plus uses four DS4 swipes',()=>{
  const [g7]=inApp('3537:10B8'),[saber]=inApp('LeadJoy Saber Plus');
  assert.deepEqual(inApp('G7 Pro 8K'),[g7]);
  assert.deepEqual(inApp('动感指尖'),[saber]);
  for(const pad of [g7,saber]){
    assert.equal(pad.confidence,'tested');
    assert.deepEqual(pad.connections,['receiver']);
    assert.equal(pad.gyro,'支持');
    assert.ok(pad.buttons.includes('L4/R4、L5/R5'));
    assert.doesNotMatch(pad.note,/尚待|待验证/);
  }
  assert.match(g7.mode,/DInput/);
  assert.match(g7.how,/Home \+ A.*黄灯.*3537:10B8/);
  assert.match(saber.how,/Home \+ Y.*蓝灯.*DS4/);
  assert.match(saber.buttons,/手势/);
  assert.match(saber.note,/上滑、下滑、左滑、右滑.*关闭触摸板透传.*手动/);
});

test('Flydigi instructions match the revision, input purpose and transport',()=>{
  for(const q of ['86p','85','Vader 5 Pro']){
    const g=inApp(q)[0];
    assert.deepEqual(g.connections,['usb','receiver']);
    assert.match(g.mode,/XInput/);
    assert.match(g.note,/允许第三方应用接管映射/);
  }
  assert.match(inApp('86p')[0].note,/原生 HID/);
  assert.match(inApp('85','zh-CN','receiver')[0].how,/接收器/);
  assert.match(inApp('85')[0].how,/有线/);
  const four=inApp('八爪鱼4')[0];
  assert.match(four.note,/自适应扳机.*DInput/);
  assert.match(four.gyro,/未启用/);
  for(const name of ['黑武士3 Pro','黑武士4 Pro']){
    const [guide]=inApp(name);
    assert.equal(guide.confidence,'driver');
    assert.equal(guide.mode,'PC DInput');
    assert.equal(guide.gyro,'支持');
    assert.match(guide.note,/04B4:2412/);
    assert.doesNotMatch(guide.how,/白灯|XInput/);
  }
  assert.match(inApp('黑武士4 Pro')[0].how,/FN [+] A.*蓝灯/);
  assert.match(inApp('黑武士3普通版')[0].gyro,/未启用/);
});

test('8BitDo guides separate USB from pairing and identify firmware references',()=>{
  const pro2=inApp('八位堂Pro2')[0],pro3=inApp('8BitDo Pro 3')[0];
  assert.notEqual(pro2.id,pro3.id);
  assert.match(pro2.note,/Steam.*3.06/);
  assert.doesNotMatch(pro2.buttons,/肩键/);
  assert.match(pro3.buttons,/肩键/);
  for(const model of ['Pro2','Pro3','SN30']){
    const usb=inApp(model)[0];
    assert.deepEqual(usb.connections,['usb','bluetooth']);
    assert.match(usb.how,/USB/);
    assert.doesNotMatch(usb.how,/Pair/);
    assert.match(inApp(model,'zh-CN','bluetooth')[0].how,/Pair 3 秒/);
  }
  assert.match(inApp('SN30')[0].note,/Steam.*2.06/);
  assert.match(inApp('Ultimate 2 Wireless')[0].note,/Steam.*1.05/);
  assert.match(inApp('Ultimate 2C')[0].gyro,/不支持/);
});
