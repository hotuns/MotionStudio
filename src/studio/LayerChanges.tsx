import {t} from '../i18n';
import {basePad,padKey,layerChanges,linkedOverrides,restoreLayerSetting} from '../layers';
import {nativeSmoothing} from '../motion-presets';
import {gyroInputLabel,type Action,type GamepadBinding,type Profile,type ProfileLayer} from '../types';
import {triggerNames} from './BindingFields';
import {actionOutputLabel,gamepadControlLabel,virtualGamepadControls} from './GamepadBindingEditor';
import {settingsCatalog} from './settings-catalog';
import {motionActionLabels} from './MotionActionEditor';
import styles from './LayerToolbar.module.css';

export type PatchLayer = (apply: (layer: ProfileLayer, profile: Profile) => void) => void;

const extraLabels:Record<string,string>={
  gamepad_bindings:'虚拟手柄映射',stick_deadzone:'摇杆死区',
  'gyro.motion.bindings':'体感动作','gyro.motion.turns':'转向动作',
  'gyro.motion.flick.release_ratio':'拨动释放阈值','gyro.motion.flick.disengage_ms':'拨动退出时间',
  'gyro.motion.flick.release_ease':'拨动缓出强度','gyro.motion.flick.stabilise_ms':'转动方向稳定',
  'gyro.motion.flick.speed_gate_ms':'拨动速度时间窗','gyro.motion.flick.slow_lock':'慢推锁定',
  'stick_mouse.response_bezier':'摇杆鼠标贝塞尔曲线','stick_mouse.response_model':'摇杆鼠标曲线类型',
  'stick_mouse.deadzone':'摇杆鼠标死区','gyro.right_stick_curve.model':'游戏曲线类型',
  'feedback.haptic_tuning.ds_filter':'DualSense 触觉滤波','feedback.haptic_tuning.apex_filter':'APEX 触觉滤波',
  'feedback.haptic_tuning.ds_double':'DualSense 双帧发送','feedback.haptic_tuning.ducking':'触觉避让',
};
const choices:Record<string,string>={
  horizontal:'仅水平（左右）',vertical:'仅垂直（上下）',both:'水平与垂直',one_euro:'One Euro',
  mouse:'鼠标',right_stick:'虚拟右摇杆',left:'左摇杆',right:'右摇杆',always:'始终开启',toggle:'切换',hold:'按住',
  pitch_yaw:'本地坐标',pitch_roll:'本地：俯仰与横滚',world:'世界空间（转动）',player:'玩家空间（转动）',
  player_lean:'玩家空间（侧倾）',world_lean:'世界空间（侧倾）',yaw_plus_roll:'偏航与横滚合成',
  pointer:'角速度瞄准',steering:'姿态控制摇杆',stick_rotation:'体感旋转摇杆方向',
  host:'主机时钟',sensor:'传感器时钟',follow:'跟随体感',none:'关闭',linear:'线性',points:'分段曲线',
  bezier:'贝塞尔曲线',slow:'慢速',fast:'快速',s_curve:'S 曲线',ema:'EMA 时间平滑',decay:'随速度衰减的平滑',
  ds4_imu:'DS4 传感器直通',dualsense_imu:'DualSense 传感器直通',eight_way:'八向重叠',axis_threshold:'按轴阈值',
  four:'四向',eight:'八向',power:'幂函数',custom:'自定义',natural:'自然',quadratic:'二次曲线',sigmoid:'S 曲线',jump:'跳变',
};
export type ChangeRow={key:string;label:string;before:string;after:string;restore?:string[];input?:string;undo?:(layer:ProfileLayer)=>void};
function settingName(path:string) {
  const side=/^stick_curves\.(left|right)\.(.+)$/.exec(path);
  if(side&&!side[2].startsWith('tuning.'))return t(side[1]==='left'?'左摇杆响应曲线':'右摇杆响应曲线')+' · '+t(side[2]==='mode'?'曲线类型':'控制点');
  const setting=settingsCatalog.find(item=>item.path===path);
  if(setting)return (path.endsWith('preserve_max')?t(path.includes('.left.')?'左摇杆':'右摇杆')+' · ':'')+t(setting.label);
  return extraLabels[path]?t(extraLabels[path]):path.replaceAll('_',' ');
}
type InputLabel=(input:string)=>string;
function describe(path:string,v:unknown,base:Profile,inputLabel:InputLabel):string{
  if(v===undefined){
    const smooth=nativeSmoothing(base.gyro);
    const defaults:Record<string,unknown>={'gyro.jsm_response.one_euro':smooth.oneEuro,
      'gyro.jsm_response.smoothing_enabled':smooth.enabled,'gyro.jsm_response.smooth_time_ms':smooth.window,
      'gyro.jsm_response.smooth_threshold_dps':smooth.threshold,'gyro.jsm_response.decay_smoothing':smooth.decay};
    v=defaults[path]??(path.endsWith('_axis')?'both':null);
  }
  if(v==null)return t('未设置');
  if(typeof v==='boolean'){
    if(path.endsWith('decay_smoothing'))return t(v?'随速度衰减的平滑':'阈值平滑');
    return t(v?'开启':'关闭');
  }
  if(typeof v==='number'){
    const unit=path.endsWith('one_euro_cutoff')?' Hz':path.endsWith('_ms')?' ms':
      /(_deg|angle_snap|_degrees|steering_range)$/.test(path)?'°':path.endsWith('_dps')?' °/s':'';
    return String(Number(v.toFixed(5)))+unit;
  }
  if(Array.isArray(v)){
    if(!v.length)return t('无');
    if(path.endsWith('.inputs'))return v.map(inputLabel).join(' · ');
    if(path==='gyro.motion.turns')return v.map(value=>[value.name,inputLabel(value.input),
      motionActionLabels({kind:'turn',value}).output,value.degrees+'°',value.duration_ms+' ms'].join(' · ')).join(' / ');
    if(path==='gyro.motion.bindings')return v.map(value=>{
      const {input,output}=motionActionLabels({kind:'motion',value});
      const unit=value.input.startsWith('imu_tilt')?'°':value.input.startsWith('imu_accel')?' g':' °/s';
      return [value.name,input+' → '+output,value.range+unit,t('触发阈值')+' '+value.threshold,
        value.mode==='turbo'?t('连发')+' '+value.turbo_ms+' ms':t(choices[value.mode]??value.mode)].join(' · ');
    }).join(' / ');
    if(path.endsWith('.custom_filters'))return v.map(filter=>[filter.name,t(filter.enabled?'开启':'关闭'),
      ...Object.entries(filter.params??{}).map(([k,value])=>k+' = '+String(value))].join(' · ')).join(' / ');
    return v.map(item=>Array.isArray(item)?'('+item.map(n=>typeof n==='number'?Number(n.toFixed(4)):String(n)).join(', ')+')'
      :typeof item==='number'?Number(item.toFixed(4)):item?.name??item?.input??String(item)).join(' · ');
  }
  const value=String(v);
  if(path.endsWith('snap_axis'))return t(value==='vertical'?'水平优先':value==='horizontal'?'垂直优先':'水平与垂直');
  if(value==='always')return t('始终开启');
  if(path.endsWith('_input')||path==='gyro.activation')return gyroInputLabel(value,inputLabel);
  return choices[value]?t(choices[value]):value;
}

function triggerText(action:Action|GamepadBinding){
  const parts=[t(triggerNames[action.trigger??'down'])];
  if(action.trigger&&action.trigger!=='down')parts.push((action.trigger_ms??250)+' ms');
  if(action.trigger==='long'&&!action.toggle&&action.sustain===false)parts.push(t('触发一次'));
  if(action.toggle)parts.push(t('输出保持'));
  if(action.turbo_ms)parts.push(t('连发')+' '+action.turbo_ms+' ms');
  if('repeat_ms' in action&&action.repeat_ms)parts.push(t('滚轮')+' '+action.repeat_ms+' ms');
  if(action.input.includes('+'))parts.push(t('组合等待时间')+' '+(action.chord_wait_ms??80)+' ms');
  if(action.allow_simultaneous)parts.push(t('允许同时触发'));
  if(action.threshold!=null&&action.threshold!==0.5)parts.push(t('触发阈值')+' '+action.threshold);
  return parts.join(' · ');
}
function actionText(action:Action,profile:Profile){
  return [action.name,triggerText(action),actionOutputLabel(action.output,profile.virtual_gamepad,profile.layers,action.cycle)].join(' · ');
}
function padChanges(base:Profile,after:GamepadBinding[],inputLabel:InputLabel):string[]{
  const before:GamepadBinding[]=base.gamepad_bindings??virtualGamepadControls(base.virtual_gamepad).map(output=>({input:output,output}));
  const text=(v:GamepadBinding)=>inputLabel(v.input)+' → '+gamepadControlLabel(v.output,base.virtual_gamepad)+' · '+triggerText(v);
  const removed=before.map(text),added:string[]=[];
  for(const binding of after){
    const desc=text(binding),i=removed.indexOf(desc);
    if(i>=0)removed.splice(i,1);else added.push(desc);
  }
  return [removed.join(' / ')||'—',added.join(' / ')||'—'];
}
const inputKey=(s:string)=>s.split('+').map(part=>part.trim()).sort().join('+');

export function changeRows(base:Profile,layer:ProfileLayer,inputLabel:InputLabel):ChangeRow[]{
  const rows:ChangeRow[]=layerChanges(base,layer).map(({path,before,after})=>{
    const values=path==='gamepad_bindings'&&Array.isArray(after)?padChanges(base,after,inputLabel):
      [describe(path,before,base,inputLabel),describe(path,after,base,inputLabel)];
    return {key:path,label:settingName(path),before:values[0],after:values[1],restore:linkedOverrides(layer,path)};
  });
  if(layer.patch){
    const patch=layer.patch;
    const describeAction=(a:Action)=>inputLabel(a.input)+' · '+actionText(a,base);
    for(const [index,a] of layer.actions.entries()){
      const original=a.id&&base.actions.find(b=>b.id===a.id);
      rows.push({key:'action:'+index,label:original?t('本层覆盖'):t('本层新增'),before:original?describeAction(original):'—',
        after:describeAction(a),undo:item=>{item.actions.splice(index,1);}});
    }
    for(const id of patch.removed){
      const a=base.actions.find(b=>b.id===id);
      rows.push({key:'removed:'+id,label:a?.name??t('游戏动作'),before:a?describeAction(a):'—',after:t('禁用继承'),
        undo:item=>{item.patch!.removed=item.patch!.removed.filter(key=>key!==id);}});
    }
    for(const key of new Set([...patch.removed_pad,...patch.pad.map(padKey)])){
      const group=(list:GamepadBinding[])=>list.filter(b=>padKey(b)===key).map(b=>inputLabel(b.input)+' · '+triggerText(b)+' → '+gamepadControlLabel(b.output,base.virtual_gamepad)).join(' / ');
      rows.push({key:'pad:'+key,label:t('虚拟手柄映射'),before:group(basePad(base))||'—',after:group(patch.pad)||t('禁用继承'),
        undo:item=>{item.patch!.removed_pad=item.patch!.removed_pad.filter(k=>k!==key);item.patch!.pad=item.patch!.pad.filter(b=>padKey(b)!==key);}});
    }
    return rows;
  }
  const inputs=new Set([...layer.actions.map(a=>a.input),...layer.disabled_inputs].map(inputKey));
  for(const input of inputs){
    const summary=(actions:Action[])=>actions.filter(a=>inputKey(a.input)===input).map(a=>actionText(a,base)).join(' / ');
    rows.push({key:'binding:'+input,input,label:inputLabel(input)||t('待绑定手柄'),
      before:summary(base.actions)||'—',after:summary(layer.actions)||t('禁用继承')});
  }
  return rows;
}

export function LayerChanges({rows,patch}:{rows:ChangeRow[];patch?:PatchLayer}){
  if(!rows.length)return <p className={styles.empty}>此层尚无修改，沿用基础层设置。</p>;
  return <div className={styles.changes} data-editable={!!patch}>
    <div className={styles.changeHead}><span>参数或输入</span><span>基础层</span><span/><span>本层</span></div>
    {rows.map(({key,label,before,after,restore,input,undo})=><div key={key} className={styles.changeRow}>
      <span translate="no">{label}</span>
      <span translate="no" title={before}>{before}</span>
      <span aria-hidden="true">→</span>
      <strong translate="no" title={after}>{after}</strong>
      {patch&&undo&&<button type="button" className="ghost-btn" onClick={()=>patch(undo)}>恢复继承</button>}
      {patch&&input!==undefined&&<button type="button" className="ghost-btn"
        aria-label={t('恢复继承：{0}').replace('{0}',label)} title={t('恢复此输入的全部触发方式')}
        onClick={()=>patch(layer=>{
          layer.actions=layer.actions.filter(action=>inputKey(action.input)!==input);
          layer.disabled_inputs=layer.disabled_inputs.filter(pin=>inputKey(pin)!==input);
        })}>恢复继承</button>}
      {patch&&restore&&<button type="button" className="ghost-btn" aria-label={t('恢复继承：{0}').replace('{0}',label)}
        title={restore.map(settingName).join(' · ')}
        onClick={()=>patch(layer=>restore.forEach(path=>restoreLayerSetting(layer,path)))}>
        {restore.length>1?t('恢复关联项 ({0})').replace('{0}',String(restore.length)):'恢复继承'}
      </button>}
    </div>)}
  </div>;
}
