import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const result=await build({
  stdin:{resolveDir:process.cwd(),contents:[
    "export * from './src/studio/steam-controller';",
    "export * from './src/studio/controller-layout';",
    "export {physicalControl} from './src/studio/controller-mapping-overview';",
    "export {buttonNames,inputs} from './src/types';"
  ].join('\n')},
  bundle:true,write:false,platform:'node',format:'esm',
  plugins:[{name:'no-translation',setup(b){
    b.onResolve({filter:/\/i18n$/},()=>({path:'translation',namespace:'test'}));
    b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const t = value => value;'}));
  }}],
});
const api=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const pad={vendor:0x28de,product:0x1305,origin:'physical',path:'slot2',gamepad:true,buttons:[],steam_controller:true};

test('SC2 geometry follows the physical USB identity even before the plugin starts',()=>{
  for(const product of [0x1302,0x1303,0x1304,0x1305]){
    assert.equal(api.controllerModel({...pad,product,steam_controller:false,name:'DualSense'}),'steamController');
  }
  assert.equal(api.controllerModel({...pad,product:0x1102,name:'Steam Controller'}),'xboxOne');
  assert.equal(api.controllerModel({...pad,vendor:0x054c,product:0x0ce6}),'dualSense');
});

test('SC2 editor overrides a saved PlayStation layout and keeps the two trackpads distinct',async()=>{
  const bundle=await build({
    entryPoints:['src/studio/Controller.tsx'],bundle:true,write:false,format:'esm',platform:'node',
    jsx:'automatic',jsxImportSource:'react',tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},
    plugins:[{name:'preview',setup(b){
      b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:import.meta.resolve(a.path),external:true}));
      b.onResolve({filter:/\/i18n$|\.module\.css$/},a=>({path:a.path,namespace:'stub'}));
      b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export default {}; export const t=x=>x;'}));
    }}],
  });
  const {default:Controller}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  const view=device=>renderToStaticMarkup(createElement(Controller,{
    device,layout:'ps',showAllControls:true,selectedControl:'touchpad',selectedPad:1,
    onSelectControl(){},onSelectPad(){},status:{axes:[],buttons:api.buttonNames.map(k=>k==='misc2')},
  }));
  const svg=view(pad);
  assert.match(svg,/aria-label="Steam Controller 2"/);
  assert.match(svg,/M21\.538,16\.55/);
  assert.match(svg,/data-input="touchpad"[^>]*data-selected="false"[^>]*data-pressed="false"/);
  assert.match(svg,/data-input="misc2"[^>]*data-selected="true"[^>]*data-pressed="true"/);
  assert.equal(svg.match(/role="button"/g)?.length,20);
  assert.doesNotMatch(svg,/PlayStation|>PS<|>TP</);
  assert.match(view({...pad,vendor:0x054c,product:0x0ce6}),/aria-label="PlayStation"/);
});

test('only a selected physical Triton is eligible for the bundled plugin',()=>{
  for(const product of [0x1302,0x1303,0x1304,0x1305])assert.ok(api.isSteamController({...pad,product}));
  for(const patch of [{vendor:0x054c},{product:0x1102},{product:0x1205},{origin:'virtual'},{gamepad:false},{path:''},{open_error:'not available'}]){
    assert.equal(api.isSteamController({...pad,...patch}),false);
  }
  assert.ok(JSON.parse(readFileSync('src/plugins.json','utf8')).steamcontroller);
  assert.ok(!api.hasSteamKeys({...pad,steam_controller:false}));
  assert.equal(api.visibleExtensions({...pad,steam_controller:false},()=>false).includes('cap_l'),false);
  assert.equal(api.controllerInputLabel('misc3','xbox',true,pad),'左扳机点击');
  assert.equal(api.controllerInputLabel('cap_l','xbox',true,pad),'左摇杆触摸');
  assert.equal(api.controllerInputLabel('right_paddle2','xbox',true,pad),'R5');
  assert.deepEqual(api.buttonNames.slice(20),['touchpad','misc2','misc3','misc4','misc5','misc6','cap_l','cap_r','grip_l','grip_r']);
});

test('two trackpads have independent groups and all pins survive physical grouping',()=>{
  const state=api.steamDefaults();
  const groups=()=>api.steamTouchGroups(state).map(g=>g.options.map(([id])=>id));
  assert.deepEqual(groups(),[['touch1','touchpad'],['touch2','misc2']]);
  state.modes=['zones','swipe'];
  state.layouts[0]=api.steamLayout();
  assert.deepEqual(groups().slice(0,2),[['touch1_zone_1','touch1_zone_press_1'],['touch1_zone_2','touch1_zone_press_2']]);
  assert.deepEqual(groups()[2],['touch2_swipe_up','touch2_swipe_down','touch2_swipe_left','touch2_swipe_right']);
  for(const key of groups().flat()){
    assert.equal(api.physicalControl(key),'touchpad');
    assert.ok(api.inputs.includes(key));
  }
  state.modes=['off','mouse'];
  assert.deepEqual(groups(),[[],[]]);
  assert.deepEqual(api.steamDefaults().force,[0,0]);
  assert.deepEqual(api.steamDefaults().click,[false,false]);
});
