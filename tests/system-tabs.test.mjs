import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Render the shell without mounting effects or opening a native WebView.
const {outputFiles}=await build({
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {renderToStaticMarkup} from 'react-dom/server';
    import {StudioShell} from './src/studio/StudioShell';
    import {pinnedPlugins} from './src/studio/plugin-manager';
    import {PluginsPage} from './src/studio/PluginsPage';
    import {SystemPage} from './src/studio/SystemPage';
    import {ConnectionReport,connectionReport} from './src/studio/ConnectionReport';
    import {ConnectionAssistant} from './src/studio/ConnectionAssistant';
    export {editorController} from './src/studio/controller-layout';
    import {visibleExtensions,extensionLegend} from './src/studio/controller-layout';
    export function extensionNames(device,used=[]){
      setLanguage('zh-CN');
      return visibleExtensions(device,key=>used.includes(key)).map(key=>extensionLegend(key,device)).join(',');
    }
    import {PadInputPicker,PadInputCaptureContext} from './src/studio/PadInputPicker';
    import {padChoices} from './src/studio/binding-choices';
    export function renderInput(device,value,language='zh-CN',split=false){
      setLanguage(language);
      const groups=padChoices([value],[],split,undefined,[{name:'左背键 1',input:value}]);
      return renderToStaticMarkup(<PadInputCaptureContext.Provider value={{device,split}}>
        <PadInputPicker label="Test" value={value} groups={groups}/>
      </PadInputCaptureContext.Provider>);
    }
    export function renderConnectionGuide(language='zh-CN'){
      setLanguage(language);
      return renderToStaticMarkup(<ConnectionAssistant busy={false}/>);
    }
    export function renderReport(props,language='zh-CN'){
      setLanguage(language);
      return {html:renderToStaticMarkup(<ConnectionReport {...props}/>),...connectionReport(props)};
    }
    import {componentPlan} from './src/component-setup';
    export {controllerHiding,changeHiding} from './src/controller-visibility';
    export function renderVisibility(active,missing=false){
      setLanguage('zh-CN');
      const components={hidhide:{status:missing?'missing':'running'},devices:[{name:'Pad',id:'physical',xinputAvailable:true}],
        cliAvailable:!missing,controlAvailable:!missing,engineAllowed:true,hiddenCount:0};
      return renderToStaticMarkup(<SystemPage page="components" components={components} ioRates={{}}
        plan={componentPlan({auto_hide:true},'none',components)} pendingRestart={[]} outputActive={active}
        snapshot={{logs:[],status:{visibility:{active,requested:active,hidden_paths:[]}}}}/>);
    }
    import {CommandSettings} from './src/studio/CommandGearDrawer';
    export {CommandGearDrawer} from './src/studio/CommandGearDrawer';
    export function renderCue(feedback,haptic,output='pad:lt'){
      setLanguage('zh-CN');
      return renderToStaticMarkup(<CommandSettings value={{input:'left_trigger',haptic}} output={output}
        analog profile={{feedback,virtual_gamepad:'none',layers:[]}} refTarget={{kind:'gamepad',index:0}}/>);
    }
    import {FlydigiCenter} from './src/studio/FlydigiCenter';
    import {FeedbackSettings} from './src/studio/PeripheralSettings';
    export function renderGeneralFeedback(){
      setLanguage('zh-CN');
      return renderToStaticMarkup(<FeedbackSettings profile={{virtual_gamepad:'dualsense',feedback:{audio_haptics_enabled:true}}}/>);
    }
    export function renderFlydigi(product,language='zh-CN',target='none',follow=false){
      setLanguage(language);
      const device={id:1,path:'mock',gamepad:true,vendor:product===0x2412?0x04b4:0x37d7,product,name:'Test Pad',origin:'physical'};
      return renderToStaticMarkup(<FlydigiCenter device={device} status={{state:'observing',device,axes:[0,0,0,0,0.3,0.7]}}
        profile={{name:'Mock Game',virtual_gamepad:target,feedback:{audio_haptics_enabled:follow}}}/>);
    }
    import {SystemIntegration} from './src/studio/SystemIntegration';
    import {NotificationSettings} from './src/studio/NotificationSettings';
    import {SoftwareUpdate} from './src/studio/SoftwareUpdate';
    import {defaultStudioKeys} from './src/studio-keys';
    import {setLanguage} from './src/i18n';
    export function render(page,uiMode,language='zh-CN',items=[],layers,library={}){
      setLanguage(language);
      return renderToStaticMarkup(<StudioShell page={page} pinned={pinnedPlugins(items)} uiMode={uiMode} language={language}
        outputOn={layers!==undefined} activeLayers={layers} studioKeys={defaultStudioKeys} profiles={[]} games={[]} {...library} support={{}} stationaryCalibration={{}}>
        {page==='plugins'&&<PluginsPage manager={{items}}/>}
        {page==='settings'&&<SystemIntegration settings={{}}>
          <NotificationSettings settings={{}}/>
          <SoftwareUpdate update={{auto:true,languageSource:'sealos'}}/>
        </SystemIntegration>}
      </StudioShell>);
    }
  `},
  write:false,bundle:true,platform:'node',format:'cjs',jsx:'automatic',jsxImportSource:'@motion-i18n',
  alias:{'@motion-i18n':resolve('src/i18n-runtime')},define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'sdk-text',setup(build){
    build.onLoad({filter:/plugin-sdk[\\/].*\.(md|d\.ts)$/},()=>({contents:'',loader:'text'}));
  }}],
  loader:{'.md':'text','.module.css':'empty','.css':'empty','.png':'empty','.jpg':'empty'},
});
const module={exports:{}};
runInNewContext(outputFiles[0].text,{module,require:createRequire(import.meta.url),process,Buffer,TextEncoder,TextDecoder,
  setImmediate,clearImmediate,setTimeout,clearTimeout,window:{},document:{documentElement:{dataset:{}}}});
test('APEX keeps the M4 paddle distinct from the two bottom buttons',()=>{
  const pad={apex_input:{native:{model:150,compatible:false}}};
  assert.equal(module.exports.extensionNames(pad),'M1,M2,M3,M4,LM,RM,底部左键,底部右键');
  assert.match(module.exports.extensionNames(pad,['misc6']),/EXT6$/);
  assert.equal(module.exports.extensionNames(null),'LP1,LP2,RP1,RP2,EXT1,EXT2,EXT3,EXT4,EXT5,EXT6');
});

test('APEX SDL and HID share labels, preserve action names and explain missing bindings',()=>{
  const {extensionNames,renderInput}=module.exports;
  const sdl={name:'Xbox',vendor:0x37d7,product:0x2502,apex_input:{sdl_available:true},
    buttons:['right_paddle1','left_paddle1','right_paddle2','left_paddle2','misc2','misc3']};
  const hid={...sdl,buttons:[...sdl.buttons,'misc4','misc5'],apex_input:{native:{compatible:false}}};
  assert.equal(extensionNames(sdl),'M1,M2,M3,M4,LM,RM');
  assert.equal(extensionNames(hid),extensionNames(sdl)+',底部左键,底部右键');
  assert.equal(extensionNames(sdl,['misc4']),extensionNames(sdl)+',底部左键');
  assert.equal(extensionNames({...sdl,vendor:0x045e}),extensionNames(null));
  for(const pad of [sdl,hid]){
    const picker=renderInput(pad,'left_paddle1');
    assert.match(picker,/左背键 1 · M2/);
    assert.match(picker,/内部键值 · left_paddle1/);
    assert.match(picker,pad===sdl?/输入方式 · SDL/:/输入方式 · 飞智原生输入/);
  }
  const idle=module.exports.editorController(sdl,'native',hid);
  assert.equal(extensionNames(idle),extensionNames(hid));
  assert.equal(module.exports.editorController(sdl,'sdl',hid),sdl);
  const reconnected=module.exports.editorController({...sdl,id:42},'native',hid);
  assert.doesNotMatch(renderInput(reconnected,'misc4'),/未上报|输入方式 · SDL/);
  assert.doesNotMatch(extensionNames(reconnected),/底部左键/);
  assert.match(renderInput(sdl,'misc4'),/当前接口未上报 底部左键，已保留绑定。可在「连接助手」/);
  assert.doesNotMatch(renderInput(hid,'misc4'),/未上报/);
  assert.match(renderInput(hid,'left_paddle1','en'),/Left paddle 1/);
  assert.match(renderInput(null,'misc2','zh-CN',true),/触摸板 2 按下/);
});

test('Flydigi controls follow the selected model without onboard profiles',()=>{
  const four=module.exports.renderFlydigi(0x2412);
  assert.match(four,/DInput/);
  assert.match(four,/<select[^>]*><option value="apex4" selected=""/);
  assert.doesNotMatch(four,/四音圈测试/);
  const five=module.exports.renderFlydigi(0x2401);
  assert.match(five,/识别型号/);
  assert.match(five,/实时预览/);
  assert.match(five,/突破/);
  assert.doesNotMatch(five,/四音圈测试|配置槽/);
  const six=module.exports.renderFlydigi(0x2502);
  assert.match(six,/四音圈测试/);
  assert.ok(six.indexOf('四音圈测试')<six.indexOf('游戏与动作反馈'));
  assert.doesNotMatch(six,/aria-pressed="true">四音圈测试|游戏原生触觉|role="tab"/);
  assert.match(six,/<h3>扳机音圈/);
  assert.match(six,/启用四音圈/);
  assert.match(six,/普通震动强度/);
  assert.match(six,/左握把/);
  assert.match(six,/右扳机/);
  assert.doesNotMatch(six,/短行程|配置槽/);
  assert.match(module.exports.renderFlydigi(0x2502,'en'),/Test all four voice coils/);
});
test('APEX 6 Pro follow control lives in Flydigi, with DS5 output gating independent of quick tests',()=>{
  const {renderFlydigi,renderGeneralFeedback}=module.exports;
  for(const target of ['none','xbox_360','dualshock_4']){
    const html=renderFlydigi(0x2502,'zh-CN',target,true);
    assert.match(html,/aria-label="跟随 DualSense 触觉反馈"[^>]*disabled/);
    assert.match(html,/「输出方式」中选择「虚拟 DualSense（PS5）」/);
    assert.doesNotMatch(html,/音圈触觉强度/);
    assert.match(html,/<button(?![^>]*disabled)[^>]*>左扳机</);
  }
  const ds=renderFlydigi(0x2502,'zh-CN','dualsense',true);
  assert.match(ds,/aria-checked="true" aria-label="跟随 DualSense 触觉反馈"/);
  assert.match(ds,/音圈触觉强度/);
  assert.doesNotMatch(ds,/「输出方式」中选择|aria-label="跟随 DualSense 触觉反馈"[^>]*disabled/);
  const five=renderFlydigi(0x2401,'zh-CN','dualsense');
  assert.match(five,/跟随 DualSense 触觉反馈/);
  assert.match(five,/连续后坐力/);
  assert.match(five,/渐进式刹车/);
  assert.match(five,/30%/);
  assert.match(five,/70%/);
  assert.doesNotMatch(five,/四音圈测试/);
  assert.doesNotMatch(renderGeneralFeedback(),/跟随 DualSense 触觉反馈|音圈触觉强度|APEX 6 Pro 音圈触觉/);
});
test('command haptics respect current feedback mode even with a saved coil preset',()=>{
  const render=module.exports.renderCue;
  const preset={coil:{pattern:'shot',motor:'right_trigger',strength:'medium'}};
  const mix={flydigi:{model:'apex6',mix:{enhance:false}}};
  for(const feedback of [{},{flydigi:{model:'apex5'}},{flydigi:{model:'apex6'}}]){
    const html=render(feedback,preset);
    assert.match(html,/触发触觉强度/);
    assert.match(html,/value="medium" selected/);
    assert.doesNotMatch(html,/四音圈|反馈位置|触觉预设/);
  }
  assert.doesNotMatch(render({...mix,rumble_enabled:false},preset),/触发触觉强度|触觉触发阈值|反馈位置|触觉预设/);
  assert.doesNotMatch(render(mix,'off'),/触觉预设|反馈位置/);
  assert.match(render(mix,'medium'),/触觉预设/);
  assert.doesNotMatch(render(mix,'medium'),/反馈位置/);
  const saved=render(mix,preset);
  assert.match(saved,/value="shot" selected/);
  assert.match(saved,/value="right_trigger" selected/);
  assert.match(render(mix,preset,'layer:hold:ads'),/切层震动/);
  assert.doesNotMatch(render({},preset,'layer:hold:ads'),/反馈位置|触觉预设/);
});
const {render,renderVisibility,controllerHiding,changeHiding}=module.exports;

test('connection report checks engine permissions even without readable controllers',()=>{
  const snapshot={engine_ready:true,devices:[{gamepad:true,name:'HIDMaestro',path:'private'}]};
  const components={hidhide:{status:'running'},controlAvailable:true,engineAllowed:false,
    enginePath:'private',hiddenCount:1,cloakEnabled:true};
  const report=module.exports.renderReport({snapshot,components});
  assert.match(report.html,/授权 MS 并重新检测/);
  assert.match(report.text,/可用 0/);
  assert.match(report.text,/当前引擎未获授权/);
  for(const [change,label] of [
    [{engineAllowed:null},'状态未知'],[{engineAllowed:true},'已在白名单'],
    [{inverse:true},'反向应用列表'],[{controlAvailable:false,hidhide:{status:'missing'}},'不适用'],
    [{controlAvailable:false,hidhide:{status:'busy'}},'状态未知'],
  ]){
    const other=module.exports.renderReport({snapshot,components:{...components,...change}});
    assert.ok(other.text.includes('MS 引擎白名单 · '+label));
    assert.doesNotMatch(other.html,/授权 MS 并重新检测/);
  }
  const live=module.exports.renderReport({snapshot,components,status:{visibility:{active:true}}});
  assert.match(live.text,/映射会话中/);
  assert.doesNotMatch(live.html,/不在白名单|授权 MS 并重新检测/);
});

test('connection assistant keeps setup guidance separate from input checks',()=>{
  const html=module.exports.renderConnectionGuide();
  assert.match(html,/九尾狐.*MS 实测/s);
  assert.match(html,/八爪鱼.*驱动支持/s);
  assert.match(html,/天王星 8K[^<]*<\/span><small[^>]*>[^<]*MS 实测/);
  assert.match(html,/光剑 Plus<\/span><small[^>]*>[^<]*DS4[^<]*MS 实测/);
  assert.doesNotMatch(html,/天剑|社区方法|风刃/);
  assert.match(module.exports.renderConnectionGuide('en'),/Tarantula Pro 8K.*Tested in MS/s);
  assert.match(html,/搜索手柄型号/);
  assert.match(html,/无线接收器/);
  assert.match(html,/第三方接管.*DInput.*PS 或 NS.*Xbox（XInput）/s);
  assert.match(html,/游戏配置的输出方式可保持不变/);
  assert.match(module.exports.renderConnectionGuide('en'),/third-party control.*DInput.*PS or NS.*Xbox [(]XInput[)]/s);
  assert.doesNotMatch(html,/测试手柄输入|测试背键|返回输入测试/);
  const pad={id:1,name:'Pad',gamepad:true,origin:'physical',path:'pad',vendor:1,product:2,gyro:true};
  const other={...pad,id:2,path:'other'};
  const report=(device,state='idle')=>module.exports.renderReport({device,status:{state},components:{hidhide:{status:'missing'}},
    snapshot:{engine_ready:true,devices:[device,other]}});
  assert.match(report(pad).text,/手柄已连接 · 接口可读取/);
  assert.equal(report({...pad,open_error:'busy'}).verdict,'读取失败');
  assert.equal(report(pad,'waiting').verdict,'等待重连');
  assert.doesNotMatch(report(pad).html,/下方测试/);
});

test('connection guidance separates gyro sampling from motion and Switch Capture from paddles',()=>{
  const pad={id:1,path:'pad',origin:'physical',name:'Nintendo Switch Pro Controller',gamepad:true,
    vendor:0x057e,product:0x2009,buttons:['south','misc1'],gyro:true};
  const report=(device,moving,live=device)=>module.exports.renderReport({device,
    status:{device:live,state:'observing',stats:{gyro_quality:{received:750,moving}}},
    components:{hidhide:{status:'missing'}},snapshot:{engine_ready:true,devices:[device]}}).text;
  assert.match(report(pad,0),/收到采样，尚未检测到转动.*未识别独立扩展键/s);
  assert.match(report(pad,20),/最近检测到转动/);
  assert.doesNotMatch(report(pad,20,{...pad,id:2}),/最近检测到转动/);
  assert.match(report({...pad,buttons:['left_paddle1']},20),/已识别背键接口.*无需切换模式/s);
});

test('connection summary excludes raw errors, logs, paths and unrelated device transport',()=>{
  const device={name:'Pad',gamepad:true,origin:'physical',vendor:1356,product:3302,
    path:'private-path',open_error:'private-error'};
  const snapshot={engine_ready:true,devices:[device],logs:['private-log']};
  const status={device:{path:'another'},power:{connection:'bluetooth'}};
  const report=module.exports.renderReport({snapshot,device,status,components:{hidhide:{status:'missing'}}},'en');
  assert.ok(report.text.includes('054C / 0CE6'));
  assert.match(report.text,/Read errors 1/);
  assert.doesNotMatch(report.text+report.html,/private|Bluetooth/);
});

test('interface reports separate planned and verified rules and omit instance identifiers',()=>{
  const device={name:'Pad',gamepad:true,origin:'physical',vendor:1,product:2,path:'private-path'};
  const hid='HID\\VID_0001&PID_0002&IG_00\\private-serial';
  const xusb='USB\\VID_0001&PID_0002&MI_01\\private-receiver';
  const source={snapshot:{engine_ready:true,devices:[device]},device,hiding:{enabled:true},
    preview:{interfaces:[{id:hid,kind:'game',planned:true},{id:xusb,kind:'xusb',planned:true}]}};
  const summary=status=>module.exports.renderReport({...source,status}).text;
  const live={device,state:'running',visibility:{active:true,requested:true,hidden_paths:[hid.toLowerCase()]}};
  assert.match(summary(),/MI_01 · 计划隐藏/);
  assert.match(summary(live),/IG_00 · 本次已核验/);
  assert.match(summary(live),/MI_01 · 未纳入本次隐藏/);
  assert.match(summary(live),/未选择的 XUSB/);
  assert.doesNotMatch(summary(live),/private|VID_/);
  assert.doesNotMatch(summary({...live,device:{path:'other'}}),/本次已核验/);
  assert.doesNotMatch(summary({...live,state:'waiting'}),/本次已核验/);
  assert.match(summary({...live,visibility:{...live.visibility,error:'failed'}}),/尚未核验/);
});

test('per-device preferences preserve manual targets, old opt-outs and the system default',()=>{
  const settings={auto_hide:true,hide_targets:{old:'off',pad:'receiver'}};
  assert.equal(controllerHiding(settings,'OLD').enabled,false);
  const off={...settings,...changeHiding(settings,'PAD',false)};
  assert.equal(controllerHiding(off,'pad').enabled,false);
  assert.equal(controllerHiding(off,'other').enabled,true);
  const on={auto_hide:false,...changeHiding(off,'pad',true)};
  assert.equal(controllerHiding(on,'PAD').target,'receiver');
  assert.equal(controllerHiding(on,'PAD').enabled,true);
  const reset={...on,...changeHiding(on,'pad',undefined)};
  assert.equal(controllerHiding(reset,'pad').enabled,false);
  assert.equal(controllerHiding(reset,'pad').target,'receiver');
});

test('HidHide advanced rules lock during a session and XInput companions require opt-in',()=>{
  const idle=renderVisibility(false);
  assert.match(idle,/HidHide 高级设置/);
  assert.match(idle,/同时隐藏关联的 XInput 接口/);
  assert.doesNotMatch(idle,/checked=""/);
  assert.doesNotMatch(idle,/<button[^>]*disabled[^>]*>隐藏游戏接口/);
  const mapping=renderVisibility(true);
  assert.match(mapping,/<button[^>]*disabled[^>]*>隐藏游戏接口/);
  assert.match(mapping,/停止映射并恢复可见/);
  assert.match(renderVisibility(false,true),/安装隐藏驱动/);
});

const registeredPlugins=Object.keys(JSON.parse(readFileSync(new URL('../src/plugins.json',import.meta.url),'utf8')));
for(const mode of ['simple','pro']){
  test(mode+' mode has one settings entry for three sections and all registered plugins',()=>{
    for(const page of ['settings','components','plugins',...registeredPlugins]){
      const html=render(page,mode);
      const sidebar=html.match(/<nav\b.*?<\/nav>/s)[0];
      assert.equal(sidebar.match(/aria-label="系统设置"/g)?.length,1);
      assert.match(sidebar,/aria-current="page" aria-label="系统设置"/);
      assert.doesNotMatch(sidebar,/组件管理|系统集成|更新诊断|体感训练场|手柄实验室|悬浮显示/);
      const tab=registeredPlugins.includes(page)?'plugins':page;
      assert.equal(html.match(/role="tab"/g).length,3);
      assert.equal(html.match(/aria-selected="true"/g).length,1);
      assert.ok(html.includes('id="system-tab-'+tab+'" aria-selected="true"'));
      if(page==='settings'){
        assert.match(html,/id="system-integration".*id="system-mapping".*id="system-notifications".*id="system-update"/s);
        assert.equal(html.match(/aria-label="启用软件通知"/g)?.length,1);
        assert.match(html,/低电量提醒.*显示位置.*显示器.*提醒电量.*显示时长.*预览配置提示/s);
        assert.match(html,/checked=""[^>]*>关闭窗口时最小化到托盘/);
        assert.match(html,/开机自动启动.*自动启动时最小化到托盘/s);
        assert.match(html,/启动软件后自动开启映射.*连接手柄后自动开启映射.*手柄断开后自动停止映射/s);
        assert.doesNotMatch(html,/体感训练场|从文件安装|id="system-tab-integration"/);
      }
      if(page==='plugins')assert.match(html,/体感训练场.*从文件安装.*在线安装/s);
      if(page==='plugins'){
        for(const title of ['手柄实验室','悬浮显示与 OBS','Steam Controller 2 控制中心']){
          assert.ok(html.includes(title));
        }
        assert.equal(html.match(/在线安装/g)?.length,1,'only training needs an online install');
        assert.equal(html.match(/重新安装/g)?.length,registeredPlugins.length-1,'bundled plugins can be restored offline');
      }
      if(tab==='plugins'&&page!==tab)assert.match(html,/返回插件列表/);
    }
  });
}
test('plugins use translated labels and tabs stay off the main editor',()=>{
  assert.match(render('plugins','simple','en'),/System settings.*Plugins.*Install from file.*Controller Lab.*Overlay &amp; OBS/s);
  assert.doesNotMatch(render('games','pro'),/id="system-panel"/);
  assert.match(render('settings','pro','en'),/Startup and closing.*Automatic mapping.*App notifications.*Software update/s);
});

test('sidebar pin requires an installed, enabled, registered plugin in either mode',()=>{
  const item={id:'training',installed:true,enabled:true,compatible:true,pinned:true,current:{version:'1.0.0',size:5}};
  for(const mode of ['simple','pro']){
    const sidebar=status=>render('training',mode,'zh-CN',[status]).match(/<nav\b.*?<\/nav>/s)[0];
    const lab={...item,id:'lab'};
    const both=render('lab',mode,'zh-CN',[item,lab]).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(both,/aria-label="体感训练场".*aria-current="page" aria-label="手柄实验室"/s);
    assert.equal(both.match(/aria-current="page"/g).length,1);
    const paused=render('training',mode,'zh-CN',[item,{...lab,enabled:false}]).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(paused,/体感训练场/);
    assert.doesNotMatch(paused,/手柄实验室/);
    assert.match(sidebar(item),/aria-current="page" aria-label="体感训练场"/);
    assert.equal(sidebar(item).match(/aria-current="page"/g).length,1);
    for(const change of [{installed:false},{enabled:false},{pinned:false},{id:'unknown'}]){
      assert.doesNotMatch(sidebar({...item,...change}),/体感训练场/);
    }
    const installed=render('plugins',mode,'zh-CN',[item]);
    assert.match(installed,/取消固定.*卸载插件.*进入训练场/s);
    assert.doesNotMatch(installed,/>停用<\/button>/);
    const sc2={...item,id:'steamcontroller'};
    assert.match(render('steamcontroller',mode,'zh-CN',[sc2]),/aria-current="page" aria-label="Steam Controller 2 控制中心"/);
    assert.match(render('plugins',mode,'zh-CN',[{...item,pinned:false}]),/固定到侧栏/);
  }
});

test('overlay appears only as an enabled plugin pin and has its own active entry',()=>{
  const items=['training','lab','overlay'].map(id=>({id,installed:true,enabled:true,pinned:true,compatible:true}));
  for(const mode of ['simple','pro']){
    const sidebar=()=>render('overlay',mode,'zh-CN',items).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(sidebar(),/aria-current="page" aria-label="悬浮显示与 OBS"/);
    assert.equal(sidebar().match(/aria-current="page"/g).length,1);
    items[2].enabled=false;
    assert.doesNotMatch(sidebar(),/悬浮显示/);
    assert.match(sidebar(),/体感训练场.*手柄实验室/s);
    items[2].enabled=true;
  }
});

test('sidebar keeps plugin management accessible without pins and groups secondary actions under More',()=>{
  const html=render('games','pro');
  const sidebar=html.match(/<nav\b.*?<\/nav>/s)[0];
  assert.match(sidebar,/配置编辑.*游戏与配置.*自动切换.*全局输出.*前往插件管理.*支持开发.*系统设置.*更多.*收起侧栏/s);
  assert.match(html.match(/<header\b.*?<\/header>/s)[0],/aria-label="全局搜索"/);
  assert.match(render('profiles','simple','en'),/aria-current="page" aria-label="Games &amp; profiles"/);
  assert.doesNotMatch(sidebar,/配置管理|图文教程|快速上手/);
  assert.doesNotMatch(sidebar,/aria-keyshortcuts="Control\+B"/);
  const enabled=render('games','pro','zh-CN',[],undefined,{shortcutsEnabled:true});
  assert.match(enabled,/aria-keyshortcuts="Control\+B"/);
});

test('the closed picker shows the edited game and profile, leaving a different live profile in the footer',()=>{
  const profiles=[{id:'a',name:'驾驶'},{id:'b',name:'飞行'},{id:'c',name:'鼠标'}];
  const games=[{id:'race',name:'赛车',profile_ids:['a']},{id:'sky',name:'天空',profile_ids:['b']}];
  function shell(overrides={}){
    const html=render('games','pro','zh-CN',[],[],{games,profiles,profileId:'a',activeProfileId:'b',...overrides});
    const toolbar=html.match(/<header\b.*?<\/header>/s)[0];
    assert.doesNotMatch(toolbar,/<dialog\b/);
    const picker=toolbar.match(/data-profile-picker[^>]*>.*?(<button\b.*?<\/button>)/s)[1];
    assert.match(picker,/aria-label="当前配置"/);
    assert.match(picker,/aria-haspopup="dialog"/);
    assert.match(picker,/aria-expanded="false"/);
    return {picker,footer:html.match(/<footer\b.*?<\/footer>/s)[0]};
  }
  const different=shell();
  assert.match(different.picker,/title="赛车 \/ 驾驶"/);
  assert.doesNotMatch(different.picker,/data-live|飞行/);
  assert.match(different.footer,/>天空 \/ 飞行</);
  const same=shell({activeProfileId:'a'});
  assert.match(same.picker,/data-live="true"/);
  assert.doesNotMatch(same.footer,/驾驶|飞行/);
  assert.doesNotMatch(shell({outputOn:false}).footer,/飞行/);
  assert.match(shell({profileId:'c'}).picker,/title="桌面 \/ 鼠标"/);
  assert.match(shell({games:[]}).picker,/title="驾驶"/);
});

test('footer reports the live layer chain only while mapping is active',()=>{
  const footer=layers=>render('games','pro','zh-CN',[],layers).match(/<footer.*?<\/footer>/s)[0];
  assert.doesNotMatch(footer(),/当前生效/);
  assert.match(footer([]),/当前生效：基础层/);
  assert.match(footer(['瞄准层','载具模式']),/当前生效：瞄准层 → 载具模式/);
});

test('mapping rename survives React releasing currentTarget before the draft update', () => {
  const action = {input:'south',output:'key:A',name:'Old',trigger:'down'};
  const draft = {actions:[action],virtual_gamepad:'none',layers:[]};
  let update;
  const drawer = module.exports.CommandGearDrawer({
    profile:draft, refTarget:{kind:'action',index:0}, actionValue:action,
    outputToken:action.output, customName:action.name, onUpdate:fn=>{update=fn}
  });
  function findInput(node) {
    if (node?.type === 'input' && node.props.type === 'text') return node;
    if (node?.props) return [node.props.children].flat().map(findInput).find(Boolean);
  }
  const field = findInput(drawer);
  const event = {currentTarget:{value:'更换弹匣'}};
  field.props.onChange(event);
  event.currentTarget = null;
  update(draft);
  assert.equal(draft.actions[0].name,'更换弹匣');
  assert.equal(draft.actions[0].output,'key:A');
});
