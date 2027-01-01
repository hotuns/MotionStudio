// Exercise the built package without a WebView, OBS installation or desktop input.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';

const {code}=JSON.parse(readFileSync('target/ms-plugins/overlay.msplugin','utf8'));
const window={};
const i18n={t:label=>label,useLanguage:()=>'zh-CN',setLanguage:()=>{}};
runInNewContext(code,{window,MSHost:{react,jsx,i18n,lab:{}}},{filename:'overlay.msplugin'});
const {OverlayPlugin,styles}=window.MSOverlay;
const render=props=>renderToStaticMarkup(react.createElement(OverlayPlugin,props));

test('desktop crosshair can run alone and shows button options only for conditional display',()=>{
  const crosshair={enabled:true,color:'#ff0000',shape:'dot',mode:'always',button:'left_trigger',size:8,opacity:70,monitor:null};
  const settings={controller_overlay:{enabled:false,obs_enabled:false,crosshair}};
  const view=()=>render({view:'settings',settings,busy:false,change:()=>{}});
  assert.match(view(),/游戏准心/);
  assert.match(view(),/空心圆/);
  assert.doesNotMatch(view(),/value="left_trigger"/);
  for(const mode of ['toggle','hold']){
    crosshair.mode=mode;
    assert.match(view(),/value="left_trigger"/);
    assert.match(view(),/value="south"/);
  }
  crosshair.enabled=false;
  assert.doesNotMatch(view(),/准心预览/);
});

test('overlay package includes its controls and styles, with independent display and hotkey settings',()=>{
  const settings={quick_panels:true,controller_overlay:{
    enabled:false,obs_enabled:true,content:'key_mouse',width:320,opacity:100,
    position:'bottom_left',monitor:null,follow_motion:true,
  }};
  const markup=render({view:'settings',settings,busy:false,change:()=>assert.fail('must not write preferences on render')});
  assert.match(markup,/aria-pressed="true">仅 OBS/);
  assert.match(markup,/OBS 浏览器源地址/);
  assert.doesNotMatch(markup,/悬浮窗显示器/);
  assert.match(markup,/checked="".*启用游戏内快捷面板/);
  assert.match(styles,/data-controller-overlay/);
});

test('browser source and floating windows start empty without a live sample',()=>{
  for(const view of ['obs','desktop','tune','map']){
    const markup=render({view,Model:()=>assert.fail('no model without device data')});
    assert.doesNotMatch(markup,/OBS 浏览器源地址|启用游戏内快捷面板|<canvas|<img/);
    if(view==='obs'||view==='desktop')assert.equal(markup,'');
  }
});
