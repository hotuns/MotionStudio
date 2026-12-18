import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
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
    export function renderConnectionGuide(){
      setLanguage('zh-CN');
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
  assert.match(html,/搜索手柄型号/);
  assert.match(html,/无线接收器/);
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

for(const mode of ['simple','pro']){
  test(mode+' mode has one settings entry for three sections and all registered plugins',()=>{
    for(const page of ['settings','components','plugins','training','lab','filters','overlay','dualsense']){
      const html=render(page,mode);
      const sidebar=html.match(/<nav\b.*?<\/nav>/s)[0];
      assert.equal(sidebar.match(/aria-label="系统设置"/g)?.length,1);
      assert.match(sidebar,/aria-current="page" aria-label="系统设置"/);
      assert.doesNotMatch(sidebar,/组件管理|系统集成|更新诊断|体感训练场|手柄实验室|悬浮显示/);
      const tab=['training','lab','filters','overlay','dualsense'].includes(page)?'plugins':page;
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
      if(page==='plugins')assert.match(html,/手柄实验室.*从文件安装.*在线安装.*悬浮显示与 OBS.*从文件安装.*在线安装/s);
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
    assert.match(render('plugins',mode,'zh-CN',[item]),/取消固定.*停用.*进入训练场/s);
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
  const sidebar=render('games','pro').match(/<nav\b.*?<\/nav>/s)[0];
  assert.match(sidebar,/配置编辑.*游戏与配置.*自动切换.*全局输出.*前往插件管理.*支持开发.*全局搜索.*系统设置.*更多.*收起侧栏/s);
  assert.match(render('profiles','simple','en'),/aria-current="page" aria-label="Games &amp; profiles"/);
  assert.doesNotMatch(sidebar,/配置管理|图文教程|快速上手/);
  assert.match(sidebar,/aria-keyshortcuts="Control\+B"/);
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
