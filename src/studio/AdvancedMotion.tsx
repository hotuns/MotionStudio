import {memo, useContext, useId, useLayoutEffect, useRef, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import type { MotionConfig, Profile } from '../types';
import {useLanguage} from '../i18n';
import {nativeSmoothing,usesJsmAim,smoothingPresets,smoothingPreset,setSmoothingPreset} from '../motion-presets';
import {bezierFromGainPreview,bezierFromKnots} from '../bezier';
import { Range, Toggle } from './Controls';
import {SettingContext, SettingField, SettingLabel, SettingSection, settingStyles} from './SettingLayout';
import {PadInputPicker} from './PadInputPicker';
import {padChoices} from './binding-choices';
import { CurveEditor } from './CurveEditor';
import {BezierCurveEditor} from './BezierCurveEditor';
import { AccelerationCurve, ResponseCurve, StabilityCurve, useStabilityPreview, withStabilityValue } from './StabilityCurves';
import styles from './MotionControls.module.css';

export type MotionUpdate=(change:(profile:Profile)=>void)=>void;
type Props={profile:Profile;update:MotionUpdate};
type NumberSpec=[string,string,number,number,number,string?];
function Numbers({object,specs,onChange,sliders}:{object:object;specs:NumberSpec[];onChange:(key:string,value:number)=>void;sliders?:boolean}) {
  return <div className={settingStyles.fieldGrid}>{specs.map(([key,label,min,max,step,unit])=>
    <Range key={key} label={label} value={Number((object as Record<string,unknown>)[key])}
      min={min} max={max} step={step} unit={unit} slider={sliders??(!unit?.includes('ms')&&!unit?.includes('°/s'))}
      onChange={v=>onChange(key,v)}/>)}</div>;
}
export function MotionChoice({label,value,options,onChange,disabled,settingPath}:{label:string;value:string;options:readonly (readonly [string,string])[];onChange:(v:string)=>void;disabled?:boolean;settingPath?:string|string[]}) {
  const id=useId();
  return <SettingField label={label} path={settingPath} disabled={disabled}><div className={settingStyles.row}><SettingLabel label={label} htmlFor={id}/><select id={id} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></div></SettingField>;
}
const Choice=MotionChoice;
const filterAxes=[['both','水平与垂直'],['horizontal','仅水平（左右）'],['vertical','仅垂直（上下）']] as const;
// Profiles store the component being corrected. The user picks the direction to straighten.
const snapDirections={both:'水平与垂直',vertical:'水平优先',horizontal:'垂直优先'};
const snapHints={
  both:'接近水平时减少上下偏移，接近垂直时减少左右偏移。',
  vertical:'水平移动时减少上下偏移，保留原本的左右移动。',
  horizontal:'垂直移动时减少左右偏移，保留原本的上下移动。',
};
export function FilterAxisChoice({profile,update,field,label}:Props&{field:'smooth_axis'|'euro_axis'|'idle_axis'|'brake_axis'|'script_axis';label:string}) {
  return <MotionChoice label={label} settingPath={'gyro.motion.'+field} value={profile.gyro.motion[field]??'both'}
    options={filterAxes}
    onChange={v=>mutate(update,field,v)}/>;
}
export function ControlInput({label,value,onChange}:{label:string;value:string|null;onChange:(v:string|null)=>void}) {
  const actions = useContext(SettingContext)?.base?.actions;
  return <SettingField label={label}><div className="studio-field"><SettingLabel label={label}/><PadInputPicker label={label} value={value??''}
    groups={[{options:[{value:'',label:'不设置'}]}, ...padChoices(undefined, [], false, undefined, actions)]} onChange={v=>onChange(v||null)}/></div></SettingField>;
}
const sticks:[string,string][]=[['right','右摇杆'],['left','左摇杆']];
const localSpaces = [['pitch_yaw','本地：上下抬头 + 左右平转'],['pitch_roll','本地：上下抬头 + 左右歪手柄']] as const;
const aimSpaces = [['pitch_yaw','本地坐标（平转）'], ['yaw_plus_roll','平转 + 歪手柄合成'], ['player','玩家空间（平转）'], ['player_lean','玩家空间（歪手柄）'],
  ['world','世界空间（平转）'], ['world_lean','世界空间（歪手柄）']] as const;
const postureSpaces = [...localSpaces, ['player','玩家坐标'], ['world','世界坐标']] as const;
const axisOptions = [['0','关闭'], ['1','X'], ['2','Y'], ['4','Z'], ['3','X + Y'], ['5','X + Z'], ['6','Y + Z'], ['7','X + Y + Z']] as const;
const spaceHelp = {
  player: '左右转手柄控制左右瞄准，抬头低头控制上下瞄准（最贴合自然握姿）。',
  player_lean: '像拧方向盘一样左右歪手柄控制左右瞄准，抬头低头控制上下瞄准。',
  world: '水平转动和上下抬头都以地面重力为参考，不管手柄怎么拿方向都不偏。',
  world_lean: '左右歪手柄控制水平瞄准，且水平和上下方向都以地面重力为参考。',
};
const mutate=(update:MotionUpdate,key:string,value:unknown)=>update(p=>{(p.gyro.motion as unknown as Record<string,unknown>)[key]=value;});
const nested=(update:MotionUpdate,group:'rotation'|'trackball',key:string,value:unknown)=>update(p=>{(p.gyro.motion[group] as unknown as Record<string,unknown>)[key]=value;});

export function MotionControlSettings({profile,update}:Props) {
  const m=profile.gyro.motion;
  const jsm=usesJsmAim(profile.gyro);
  const set=(k:string,v:unknown)=>mutate(update,k,v);
  return (
    <SettingSection id="motion-posture" title="体感控制模式" defaultOpen={!jsm} summary={m.mode==='pointer'?'角速度瞄准':m.mode==='steering'?'姿态控制摇杆':'体感旋转摇杆方向'}>
      <Choice label="控制方式" value={m.mode} settingPath={['gyro.motion.mode','gyro.output','gyro.motion.edge.mode']}
        options={[["pointer","角速度瞄准"],["steering","姿态控制摇杆"],["stick_rotation","体感旋转摇杆方向"]]} onChange={v=>update(p=>{
          p.gyro.motion.mode=v as MotionConfig['mode'];
          if(v!=='pointer') {p.gyro.output='right_stick';p.gyro.motion.edge.mode='off';}
        })}/>
      {!jsm&&<><div className={settingStyles.fieldGrid}>
        <ControlInput label="姿态归零按键" value={m.reset_input} onChange={v=>set('reset_input',v)}/>
        <ControlInput label="设置正前方按键" value={m.neutral_input} onChange={v=>set('neutral_input',v)}/>
      </div>
      <p className={styles.hint}>姿态归零：把当前握姿重新当成正中；设置正前方：只把左右朝向对正，不改高低倾斜。</p>
      <AdvancedTurning profile={profile} update={update}/></>}
    </SettingSection>
  );
}

export function MotionBehavior({profile,update}:Props) {
  const m=profile.gyro.motion;const set=(k:string,v:unknown)=>mutate(update,k,v);
  const jsm=usesJsmAim(profile.gyro);
  const spaces=jsm?aimSpaces:postureSpaces;
  const space=jsm?(m.space==='pitch_roll'?'pitch_yaw':m.space):({player_lean:'player',world_lean:'world',yaw_plus_roll:'pitch_yaw'} as Record<string,string>)[m.space]??m.space;
  const local=space.startsWith('pitch_');
  const response=profile.gyro.jsm_response;
  const setAxis=(key:'mouse_x_axes'|'mouse_y_axes',value:string)=>update(p=>{
    p.gyro.jsm_response={...p.gyro.jsm_response,[key]:Number(value)};
  });
  return <>
    <SettingSection id="motion-direction" title="坐标空间与握姿" summary={spaces.find(([value])=>value===space)?.[1]}>
      <Choice label="体感坐标" value={space} options={spaces} onChange={v=>update(p=>{
        if(jsm&&p.gyro.motion.space==='pitch_roll'&&p.gyro.jsm_response?.mouse_x_axes==null) {
          p.gyro.jsm_response={...p.gyro.jsm_response,mouse_x_axes:4};
        }
        p.gyro.motion.space=v as MotionConfig['space'];
      })}/>
      {jsm&&space in spaceHelp&&<p className={styles.hint}>{spaceHelp[space as keyof typeof spaceHelp]}</p>}
      {jsm&&local&&<div className={settingStyles.fieldGrid}>
        <Choice label="水平瞄准输入轴" settingPath="gyro.jsm_response.mouse_x_axes"
          value={String(response?.mouse_x_axes??(m.space==='pitch_roll'?4:2))} options={axisOptions} onChange={v=>setAxis('mouse_x_axes',v)}/>
        <Choice label="垂直瞄准输入轴" settingPath="gyro.jsm_response.mouse_y_axes"
          value={String(response?.mouse_y_axes??1)} options={axisOptions} onChange={v=>setAxis('mouse_y_axes',v)}/>
      </div>}
      <div className={settingStyles.fieldGrid}>
        <Toggle label="反转水平方向" value={m.invert_x} onChange={v=>set('invert_x',v)}/>
        {(jsm||(m.mode==='steering'&&!m.steering_exclude_y))&&<Toggle label="反转垂直方向" value={profile.gyro.invert_y} onChange={v=>update(p=>{p.gyro.invert_y=v;})}/>}
      </div>
      {(jsm?space==='yaw_plus_roll':space==='pitch_yaw')&&<Range label="歪手柄参与水平转向" settingPath="gyro.motion.roll_contribution" value={m.roll_contribution} min={-100} max={100} step={1} unit="%" onChange={v=>set('roll_contribution',v)}/>}
      {(!jsm||local)&&<SettingField label="习惯握持角度" path="gyro.motion.hold_angles">
        {(jsm?['俯仰']:['俯仰','偏航','横滚']).map((label,i)=><Range key={label} label={label+'补偿'} settingPath={[]} slider={false} value={m.hold_angles[i]} min={-180} max={180} step={1} unit="°" onChange={v=>update(p=>{p.gyro.motion.hold_angles[i]=v;})}/>)}
      </SettingField>}
    </SettingSection>
    {m.mode!=='steering'&&<SettingSection id="motion-inertia" title="惯性滑动" summary={m.trackball.horizontal_input||m.trackball.vertical_input?'已设置惯性按键':'未设置'}>
        <div className={settingStyles.fieldGrid}>
          <ControlInput label="保持水平惯性" value={m.trackball.horizontal_input} onChange={v=>nested(update,'trackball','horizontal_input',v)}/>
          <ControlInput label="保持垂直惯性" value={m.trackball.vertical_input} onChange={v=>nested(update,'trackball','vertical_input',v)}/>
        </div>
        <Range label="惯性衰减" value={m.trackball.decay} min={0} max={20} step={0.1} onChange={v=>nested(update,'trackball','decay',v)} help="按住惯性键时，镜头会顺着刚才的甩手方向继续滑行，松手恢复体感控制。0 表示不减速一直滑。"/>
    </SettingSection>}
  </>;
}
export function AccelerationSettings({profile,update}:Props) {
  const a=profile.gyro.acceleration;
  const jsm=usesJsmAim(profile.gyro);
  const curves:[string,string][]=[["linear","线性"],["natural","自然渐进"],["power","指数加速"],["quadratic","柔和递增"],["sigmoid","平滑 S 型"],["jump","阶跃提速"]];
  if(!jsm)curves.push(["custom","自定义控制点"]);
  curves.push(['bezier','贝塞尔曲线']);
  const set=(key:string,value:unknown)=>update(p=>{(p.gyro.acceleration as unknown as Record<string,unknown>)[key]=value;});
  const custom = !jsm && a.curve==='custom';
  const bezier=a.curve==='bezier';
  const bezierPaths=['gyro.acceleration.curve','gyro.acceleration.bezier_points'];
  const generation=useRef(0);
  const [converting,setConverting]=useState(false);
  const [failed,setFailed]=useState(false);
  const sourceKey=JSON.stringify([a,jsm]);
  useLayoutEffect(()=>{
    setConverting(false); setFailed(false);
    return ()=>{generation.current++;};
  },[sourceKey]);
  async function selectCurve(value: string) {
    const curve=value as typeof a.curve;
    if (curve!=='bezier' || a.bezier_points?.length) {set('curve',curve);return;}
    let path=bezierFromKnots(a.curve==='custom'?a.points:[[a.start_dps,1],[a.full_dps,a.fast_multiplier]]);
    if (a.fast_multiplier>1 && a.curve!=='linear' && a.curve!=='custom') {
      const token=++generation.current;
      setConverting(true); setFailed(false);
      try {
        const samples=await invoke<[number,number,number][]>('preview_gyro_acceleration',{acceleration:a,jsm});
        if (generation.current!==token) return;
        path=bezierFromGainPreview(samples)??path;
      } catch {
        if (generation.current===token) setFailed(true);
        return;
      } finally {
        if (generation.current===token) setConverting(false);
      }
    }
    update(p=>{p.gyro.acceleration.bezier_points=path;p.gyro.acceleration.curve=curve;});
  }
  return <SettingSection id="motion-acceleration" title="转动加速" summary={bezier?'贝塞尔曲线':custom?'自定义控制点':a.fast_multiplier>1?`${a.fast_multiplier}×`:'关闭'} lazy>
    <Choice label="加速度曲线" settingPath={bezierPaths} disabled={converting} value={jsm&&a.curve==='custom'?'linear':a.curve} options={curves} onChange={v=>void selectCurve(v)}/>
    {failed && <p role="status" className={styles.hint}>曲线暂未更新，请检查当前参数。</p>}
    {jsm&&a.curve==='custom'&&<p className={styles.hint}>这份配置保存了自定义控制点，角速度瞄准当前使用线性曲线。</p>}
    {bezier && a.bezier_points?.length ? <SettingField label="贝塞尔加速曲线" path={bezierPaths}>
      <p className={styles.hint}>横轴是手腕转速，纵轴是灵敏度倍率。1× 为基础灵敏度，低于 1× 可以让慢速微调更稳。</p>
      <BezierCurveEditor domain="acceleration" points={a.bezier_points} onChange={v=>set('bezier_points',v)}/>
    </SettingField> : custom ? <SettingField label="自定义控制点"><CurveEditor kind="acceleration" points={a.points} onChange={v=>set('points',v)}/></SettingField>
      : <div className={styles.accelerationLayout}>
        <div><AccelerationCurve acceleration={a} jsm={jsm} onChange={set}/></div>
        <div>
          <Range label="快速转动倍率" value={a.fast_multiplier} min={1} max={4} step={0.1} unit="×" onChange={v=>set('fast_multiplier',v)}
            help="慢速瞄准保持基础灵敏度，快速甩手时逐步提高倍率。设为 1× 关闭加速。"/>
          {a.fast_multiplier>1&&<>
            <Range label="加速起点" value={a.start_dps} min={0} max={Math.min(1000,Math.ceil(a.full_dps)-1)} step={1} unit=" °/s" onChange={v=>set('start_dps',v)}/>
            <Range label="达到最高倍率" value={a.full_dps} min={Math.floor(a.start_dps)+1} max={2000} step={1} unit=" °/s" onChange={v=>set('full_dps',v)}/>
          </>}
          {a.curve==='natural'&&<Numbers sliders object={a} specs={[["natural_half","达到半程加速的速度",0.01,4000,1," °/s"]]} onChange={set}/>}
          {a.curve==='power'&&<Numbers sliders object={a} specs={[["power_reference","基准转速",0.01,4000,1," °/s"],["power_exponent","加速弯度",0.01,10,0.1]]} onChange={set}/>}
          {a.curve==='sigmoid'&&<Numbers sliders object={a} specs={[["sigmoid_mid","主要提速中点",0,4000,1," °/s"],["sigmoid_width","提速过渡跨度",0.01,2000,1," °/s"]]} onChange={set}/>}
          {a.curve==='jump'&&<Numbers sliders object={a} specs={[["jump_width","切换过渡宽度",0,2000,1," °/s"]]} onChange={set}/>}
        </div>
      </div>}
  </SettingSection>;
}
const defaultGuard:import('../types').ButtonStability={
  enabled:false,inputs:['right_shoulder'],axis:'both',press:true,release:true,strength:0.8,
  hold_ms:25,recover_ms:35,
};
function ButtonStabilitySettings({profile,update}:Props) {
  const g={...defaultGuard,...profile.gyro.motion.button_stability};
  const set=(change:Partial<typeof g>)=>update(p=>{p.gyro.motion.button_stability={...g,...change};});
  const path='gyro.motion.button_stability.';
  return <div id="motion-button-stability">
    <Toggle label="按键防抖（开火/开镜时稳住准星）" value={g.enabled} settingPath={path+'enabled'} onChange={enabled=>set({enabled})}
      help="按键触发时短暂保持之前的瞄准趋势。按键照常发送，持续按住不会反复触发。"/>
    {g.enabled&&<>
      <SettingField label="触发按键" path={path+'inputs'}>
        <SettingLabel label="触发按键"/>
        {g.inputs.map((input,i)=><div key={input} className={settingStyles.row}>
          <PadInputPicker label="触发按键" value={input} groups={padChoices(undefined,g.inputs.filter(k=>k!==input),false,undefined,profile.actions)}
            onChange={key=>{if(key&&!g.inputs.includes(key))set({inputs:g.inputs.map((k,j)=>i===j?key:k)});}}/>
          {g.inputs.length>1&&<button type="button" className="ghost-btn" onClick={()=>set({inputs:g.inputs.filter(k=>k!==input)})}>移除</button>}
        </div>)}
        {g.inputs.length<8&&<PadInputPicker label="添加触发按键" placeholder="添加触发按键" value="" groups={padChoices(undefined,g.inputs,false,undefined,profile.actions)}
          onChange={key=>{if(key&&!g.inputs.includes(key))set({inputs:[...g.inputs,key]});}}/>}
      </SettingField>
      <Choice label="抑制作用轴" settingPath={path+'axis'} value={g.axis} options={filterAxes} onChange={axis=>set({axis:axis as typeof g.axis})}/>
      <Choice label="扰动触发时机" settingPath={[path+'press',path+'release']} value={g.press?(g.release?'both':'press'):'release'}
        options={[['both','按下和松开'],['press','仅按下'],['release','仅松开']]} onChange={v=>set({press:v!=='release',release:v!=='press'})}/>
      <Range label="按键防抖强度" settingPath={path+'strength'} value={Math.round(g.strength*100)} min={0} max={100} step={1} unit="%" onChange={v=>set({strength:v/100})}/>
      <p className={styles.hint}>以触发前 30 ms 内的运动中位数为参考。强度越高，越接近按键前的运动。</p>
      <details><summary>高级设置</summary>
        <Range label="扰动抑制时间" settingPath={path+'hold_ms'} value={g.hold_ms} min={1} max={500} step={1} unit=" ms" onChange={hold_ms=>set({hold_ms})}/>
        <Range label="扰动恢复时间" settingPath={path+'recover_ms'} value={g.recover_ms} min={0} max={120} step={1} unit=" ms" onChange={recover_ms=>set({recover_ms})}/>
      </details>
    </>}
  </div>;
}

function SmoothingPresets({profile,update}:Props) {
  const [manual,setManual]=useState(false);
  const selected=manual?undefined:smoothingPreset(profile.gyro);
  const native=usesJsmAim(profile.gyro);
  const paths=native?['smoothing_enabled','smooth_time_ms','smooth_threshold_dps','decay_smoothing','one_euro'].map(k=>'gyro.jsm_response.'+k)
    :['gyro.motion.smoothing','gyro.smoothing_ms'];
  return <SettingField label="防抖预设" path={paths}>
    <div className={settingStyles.row}>
      <SettingLabel label="防抖预设" help="预设只调整平滑方式和强度。按键扰动抑制、加速曲线、死区、吸附和刹车保持不变。"/>
      <div className={styles.activationModes} role="group" aria-label="防抖预设">
        {smoothingPresets.map(([label,ms])=><button key={ms} type="button" className="secondary-btn" aria-pressed={selected===ms}
          onClick={()=>{setManual(false);update(p=>setSmoothingPreset(p.gyro,ms));}}>{label}</button>)}
        <button type="button" className="secondary-btn" aria-pressed={selected===undefined} onClick={event=>{
          setManual(true);
          event.currentTarget.closest('details')?.querySelector<HTMLElement>('[data-smoothing-controls] :is(button[role="switch"],select):not(:disabled)')?.focus();
        }}>自定义</button>
      </div>
      {selected===undefined&&<span className={styles.hint}>可在下方分别调整各项平滑参数，修改会实时更新预览。</span>}
    </div>
  </SettingField>;
}

export function StabilitySettings({profile,update,onOpenDevice,deviceNoise}:Props & {onOpenDevice:()=>void;deviceNoise?:number}) {
  const gyro = profile.gyro;
  const m = gyro.motion;
  const jsm=usesJsmAim(gyro);
  const response=gyro.jsm_response;
  const {enabled:preEnabled,window:nativeWindow,threshold:nativeThreshold,decay:nativeDecay}=nativeSmoothing(gyro);
  const oneEuro=jsm?(response?.one_euro??(m.smoothing==='one_euro')):m.smoothing==='one_euro';
  const snapAxis=m.snap_axis??'both';
  const [previewAxis,setPreviewAxis]=useState<'horizontal'|'vertical'>('horizontal');
  const splitSmoothing=jsm&&preEnabled&&oneEuro&&(m.smooth_axis??'both')!==(m.euro_axis??'both');
  // The preview uses a single isolated motion. Only include stages active on this axis.
  const previewGyro=splitSmoothing?{...gyro,jsm_response:{...response,
    smoothing_enabled:m.smooth_axis===undefined||m.smooth_axis==='both'||m.smooth_axis===previewAxis,
    one_euro:m.euro_axis===undefined||m.euro_axis==='both'||m.euro_axis===previewAxis,
  }}:gyro;
  const setResponse=(change:NonNullable<typeof response>)=>update(p=>{
    p.gyro.jsm_response={...p.gyro.jsm_response,...change};
  });
  const set = (key: string, value: unknown) => mutate(update, key, value);
  const {curves, failed} = useStabilityPreview(previewGyro, deviceNoise);
  const chartColumns = settingStyles.columns;
  const graph = {gyro, curves, deviceNoise, onChange:(key:Parameters<typeof withStabilityValue>[1], value:number)=>
    update(p=>{p.gyro=withStabilityValue(p.gyro,key,value);})};
  return <div className={styles.stabilityGrid}>
    <div className={styles.curveIntro}>
      <p className="studio-muted">用模拟手腕动作实时预览效果，调参数时曲线会跟着变。</p>
      <div className={styles.curveLegend}>
        <span>参考线</span><span>当前设置</span>
      </div>
    </div>
    {failed ? <p role="status" className="studio-muted">曲线暂未更新，请检查当前参数。</p>
      : !curves && <p role="status" className="studio-muted">正在计算响应曲线…</p>}
    {m.mode!=='steering'&&<>

    <SettingSection id="motion-smoothing" title="防抖与平滑" defaultOpen
      summary={jsm?<>{preEnabled?<>{nativeDecay?'Decay':'阈值平滑'} · {nativeWindow} ms</>:!oneEuro&&!m.button_stability?.enabled?'关闭':null}{oneEuro?' One Euro':''}{m.button_stability?.enabled?' 按键扰动抑制':''}</>
        :oneEuro?<>One Euro · {m.one_euro_cutoff} Hz</>:<>{m.smoothing==='ema'?'EMA':'Decay'} · {gyro.smoothing_ms} ms</>}>
      <SmoothingPresets key={m.mode} profile={profile} update={update}/>
      <div className={chartColumns + ' ' + styles.smoothingPair}>
        <div data-smoothing-controls>
          {jsm&&<Toggle label="前置平滑" settingPath="gyro.jsm_response.smoothing_enabled" value={preEnabled}
            onChange={enabled=>setResponse(enabled?{smoothing_enabled:true,
              smooth_time_ms:nativeWindow>0&&(nativeThreshold>0||response?.smooth_time_ms!==undefined||gyro.smoothing_ms>0)?nativeWindow:16,
              smooth_threshold_dps:nativeThreshold||60}:{smoothing_enabled:false})}/>}
          {(jsm?preEnabled:!oneEuro)&&<FilterAxisChoice profile={profile} update={update} field="smooth_axis" label="平滑作用轴"/>}
          {jsm?<>{preEnabled&&<>
            <Choice label="前置平滑方式" value={nativeDecay?'decay':'rolling'}
              options={[['rolling','阈值平滑'],['decay','随速度衰减的平滑']]} onChange={v=>setResponse({decay_smoothing:v==='decay'})}/>
            <Range label="平滑窗口" value={nativeWindow} help="实际影响瞄准。阈值平滑用它决定回看多久的采样，Decay 用它控制历史动作的衰减速度。时间越长，慢速移动越稳，响应也越慢。" min={1} max={2000} step={1} unit=" ms"
              onChange={v=>setResponse({smooth_time_ms:v})}/>
            <Range label="平滑阈值" value={nativeThreshold} min={0.1} max={2000} step={0.1} unit=" °/s"
              onChange={v=>setResponse({smooth_threshold_dps:v})} help="手腕转得比这个快就直接响应、不再平滑。关闭前置平滑可保留参数。"/>
            </>}
            <Toggle label="智能防抖（One Euro）" settingPath="gyro.jsm_response.one_euro" value={oneEuro} onChange={v=>setResponse({one_euro:v})}/>
          </>:<>
          <div className={styles.samplingFields}>
            <Choice label="平滑方式" value={m.smoothing} options={[["ema","EMA 时间平滑"],["decay","随速度衰减的平滑"],["one_euro","智能防抖（One Euro）"]]} onChange={v=>set('smoothing',v)}/>
          </div>
          {!oneEuro&&<Range label="平滑时间" value={gyro.smoothing_ms} min={0} max={50} step={1} unit=" ms"
            onChange={value=>update(draft=>{draft.gyro.smoothing_ms=value;})} help="平滑时间越长准星越稳，但手感越黏。设为 0 关闭。"/>}
          {m.smoothing==='decay'&&<Numbers sliders object={m} specs={[["decay_threshold","退出平滑的转速",0.1,2000,1," °/s"]]} onChange={set}/>}
          </>}
          {oneEuro&&<FilterAxisChoice profile={profile} update={update} field="euro_axis" label="One Euro 作用轴"/>}
          {oneEuro&&<Numbers sliders object={m} specs={[["one_euro_cutoff","静止稳度（截止频率）",0.01,100,0.1," Hz"],["one_euro_beta","快甩跟手度",0,10,0.01]]} onChange={set}/>}
          {jsm&&<ButtonStabilitySettings profile={profile} update={update}/>}
          <p className={styles.hint}>预览图按每 2 ms 采样模拟，用来对比慢转和快转时的平滑效果。</p>
        </div>
        <div>
          {splitSmoothing&&<div className={settingStyles.row}>
            <span>预览方向</span>
            <div className={styles.activationModes} role="group" aria-label="预览方向">
              <button type="button" className="secondary-btn" aria-pressed={previewAxis==='horizontal'} onClick={()=>setPreviewAxis('horizontal')}>水平移动</button>
              <button type="button" className="secondary-btn" aria-pressed={previewAxis==='vertical'} onClick={()=>setPreviewAxis('vertical')}>垂直移动</button>
            </div>
          </div>}
          <StabilityCurve kind="smoothing" {...graph} gyro={previewGyro}/>
        </div>
      </div>
    </SettingSection>
    <SettingSection id="motion-idle" title="死区与恢复" summary={jsm?<>{m.cutoff_dps} °/s</>:<>{gyro.noise_threshold} °/s · {m.recovery_ms} ms</>}>
      <FilterAxisChoice profile={profile} update={update} field="idle_axis" label="死区作用轴"/>
      {jsm?<div className={chartColumns}><div>
        <Numbers sliders object={m} specs={[["cutoff_dps","死区",0,100,0.1," °/s"]]} onChange={set}/>
        <Range label="完全恢复转速" value={gyro.jsm_response?.cutoff_recovery_dps??0} min={0} max={2000} step={0.1} unit=" °/s"
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,cutoff_recovery_dps:v};})}
          help="手腕转速超过死区后，在这个区间内平滑过渡回 100% 灵敏度，避免突然跳动。"/>
      </div><StabilityCurve kind="idle" {...graph}/></div>:<div className={styles.stabilityGrid}>
      <div className={chartColumns}>
        <div>
          <Range label="静止微抖过滤" settingPath="gyro.noise_threshold" value={gyro.noise_threshold} min={0} max={5} step={0.05} unit=" °/s"
            onChange={value=>update(draft=>{draft.gyro.noise_threshold=value;})} help="过滤掉极微小的手部晃动，防止静止时准星微微发飘。"/>
          <Numbers sliders object={m} specs={[["noise_gate","底噪过滤倍率",0,10,0.1,"×"]]} onChange={set}/>
          {curves && <p className={styles.hint}>{curves.measured_noise
            ? `预览使用设备实测底噪 ${Number(curves.noise_floor.toFixed(4))} °/s。`
            : `还没做静止校准，暂用示例底噪 ${curves.noise_floor} °/s 预览；校准后会改用实测值。`}</p>}
          <button type="button" className="secondary-btn" onClick={onOpenDevice}>打开设备校准</button>
        </div>
          <StabilityCurve kind="idle" {...graph}/>
      </div>
      <div className={chartColumns}>
        <div>
          <Numbers sliders object={m} specs={[["cutoff_dps","死区",0,100,0.1," °/s"],["recovery_ms","离开死区后的恢复时间",0,1000,1," ms"]]} onChange={set}/>
          <p className={styles.hint}>手腕转速超过死区后，输出会在设定时间内平滑恢复到 100%，避免起步突兀。</p>
        </div>
          <StabilityCurve kind="recovery" {...graph}/>
      </div>
      </div>}
    </SettingSection>
    <SettingSection id="motion-direction-stability" title="方向稳定" summary={m.angle_snap>0?<>{snapDirections[snapAxis]} · {m.angle_snap}°</>:'关闭'}>
      <div className={styles.stabilityGrid}>
      <div className={chartColumns}>
        <div>
          <Choice label="吸附方向" settingPath="gyro.motion.snap_axis" value={snapAxis} options={Object.entries(snapDirections)}
            onChange={axis=>set('snap_axis',axis)}/>
          <p className={styles.hint}>{snapHints[snapAxis]}</p>
          <Numbers sliders object={m} specs={[["angle_snap","体感吸附角度",0,45,0.5,"°"]]} onChange={set}/>
          <Toggle label="柔和进入角度吸附" value={m.angle_snap_ease} onChange={v=>set('angle_snap_ease',v)}/>
        </div>
          <StabilityCurve kind="snap" {...graph}/>
      </div>
      </div>
    </SettingSection>
    <SettingSection id="motion-brake" title="减速刹车" summary={m.brake_strength>0?<>{Math.round(m.brake_strength*100)}%</>:'关闭'}>
      <div className={chartColumns}>
        <div><FilterAxisChoice profile={profile} update={update} field="brake_axis" label="刹车作用轴"/><Numbers sliders object={m} specs={[["brake_strength","减速刹车强度",0,1,0.05],["brake_threshold","刹车触发减速量",0.01,1000,1," °/s / 10 ms"]]} onChange={set}/></div>
        <StabilityCurve kind="brake" {...graph}/>
      </div>
      <p className={styles.hint}>模拟手腕急停到 30 °/s 时，刹车会帮你压掉多少惯性。</p>
    </SettingSection>
    </>}
    {!jsm&&<SettingSection id="motion-drift" title="姿态漂移修正" summary={m.drift_correction?'已启用':'关闭'}>
      <div className={chartColumns}>
        <div>
          <div>
            <Toggle label="使用重力修正姿态漂移" value={m.drift_correction} onChange={v=>set('drift_correction',v)} help="利用重力修正俯仰/横滚漂移（左右水平漂移无法靠重力修正）。"/>
            <p className={styles.hint}>预览展示手柄放稳后，约 6° 的倾斜偏差会多快被拉正。</p>
          </div>
        </div>
          <ResponseCurve title="倾斜误差曲线" points={curves?.drift} xLabel="时间（ms）" yLabel="倾斜误差（°）"/>
      </div>
    </SettingSection>}
  </div>;
}
export function AdvancedTurning({profile,update}:Props) {
  const m=profile.gyro.motion;
  const set=(k:string,v:unknown)=>mutate(update,k,v);
  return <>
    {m.mode==='steering'&&<>
      <Numbers object={m} specs={[["steering_range","达到满杆的转角",1,180,1,"°"],["recenter_strength","自动回中强度",0,4,0.1],["reset_ease_ms","手动归零过渡时间",0,2000,10," ms"]]} onChange={set}/>
      <Toggle label="只控制水平轴" value={m.steering_exclude_y} onChange={v=>set('steering_exclude_y',v)}/>
      <p className={styles.hint}>自动回中仅对本地坐标的左右方向生效；上下方向请按归零键。玩家/世界坐标下无法自动回正左右朝向。</p>
    </>}
    {m.mode==='stick_rotation'&&<>
      <Choice label="旋转哪个摇杆" value={m.rotation.stick} options={sticks} onChange={v=>nested(update,'rotation','stick',v)}/>
      <Numbers object={m.rotation} specs={[["sensitivity","旋转倍率",0.01,100,0.1,"×"],["deadzone","旋转死区",0,0.95,0.01],["smooth_ms","拇指方向稳定时间",0,1000,1," ms"]]} onChange={(k,v)=>nested(update,'rotation',k,v)}/>
      <Toggle label="相对模式：逐渐返回拇指方向" value={m.rotation.relative} onChange={v=>nested(update,'rotation','relative',v)}/>
      {m.rotation.relative&&<Range label="回归时间" value={m.rotation.return_ms} min={0} max={5000} step={10} unit=" ms" slider={false} onChange={v=>nested(update,'rotation','return_ms',v)}/>}
      <Toggle label="手腕转动时接管瞄准方向" value={m.rotation.takeover} onChange={v=>nested(update,'rotation','takeover',v)}/>
      {m.rotation.takeover&&<Numbers object={m.rotation} specs={[["takeover_dps","体感接管速度",0,2000,1," °/s"],["outer","外圈交还拇指阈值",0.05,1,0.01]]} onChange={(k,v)=>nested(update,'rotation',k,v)}/>}
      <p className={styles.hint}>大拇指决定大致方向，手腕负责微调角度；摇杆松手回中后会自动清除微调偏移。</p>
    </>}
  </>;
}
type GameCalibrationProps = {
  canMeasure: boolean;
  onOpenCalibration: () => void;
};

export function GameAngleCalibration({profile, canMeasure, onOpenCalibration}: GameCalibrationProps & {profile:Profile}) {
  return <>
    <p className={styles.hint}>先保存配置并启动映射，再打开校准悬浮窗。在游戏里瞄准一个参照物试转 360°，边调数值边试转，刚好转回原位就保存。</p>
    {profile.gyro.output==='right_stick'&&<p className={styles.hint}>先校准满杆角速度。游戏摇杆响应不线性时，再到「线性补偿」打开游戏内曲线校准。校准后请保持游戏灵敏度不变。</p>}
    <div className="studio-actions">
      <button type="button" className="primary-btn" disabled={!canMeasure}
        onClick={onOpenCalibration}>打开校准悬浮窗</button>
    </div>
    </>;
}

export function MotionOutputChoice({profile,update,disabled}: Props & {disabled?:boolean}) {
  const id=useId();
  const gyro=profile.gyro;
  const passthrough=isSensorOutput(gyro.output);
  const isDs4=profile.virtual_gamepad==='dualshock_4';
  const isDualSense=profile.virtual_gamepad==='dualsense';
  const sensorOutput=isDualSense?'dualsense_imu':'ds4_imu';
  const canUsePassthrough=isDualSense||isDs4;
  const outputLocked=disabled||(gyro.motion.mode!=='pointer'&&!passthrough&&!canUsePassthrough);
  const help=profile.virtual_gamepad==='none'
    ?'在游戏配置页头选择虚拟手柄，即可使用右摇杆输出。'
    :!canUsePassthrough?'选择虚拟 DualSense（PS5）或 DualShock 4（PS4），即可直通六轴传感器。':undefined;
  return <SettingField label="体感输出" disabled={outputLocked}>
    <div className={settingStyles.row}><SettingLabel label="体感输出" htmlFor={id} help={help}/><select id={id} value={gyro.output}
      disabled={outputLocked} onChange={event=>{
        const output=event.currentTarget.value as Profile['gyro']['output'];
        update(p=>{p.gyro.output=output;});
      }}>
      <option value="mouse" disabled={gyro.motion.mode!=='pointer'}>鼠标</option>
      <option value="right_stick" disabled={profile.virtual_gamepad==='none'}>虚拟手柄右摇杆</option>
      <option value={sensorOutput} disabled={!canUsePassthrough}>{isDualSense||isDs4?sensorOutputLabel(sensorOutput):'传感器直通'}</option>
    </select></div>
  </SettingField>;
}

export const MotionCalibrationSettings = memo(function MotionCalibrationSettings({profile,update,canMeasure,onOpenCalibration}:
  Props&GameCalibrationProps) {
  useLanguage();
  const gyro=profile.gyro;
  const pointer=gyro.enabled&&usesJsmAim(gyro);
  const showMouseScale=(pointer&&gyro.output==='mouse')||gyro.motion.turns.some(turn=>turn.output!=='right_stick');
  const showStickScale=(pointer&&gyro.output==='right_stick')||gyro.motion.turns.some(turn=>turn.output!=='mouse');
  if(!showStickScale&&!showMouseScale)return null;
  return <SettingSection id="motion-calibration" title="游戏内转角校准"
    summary={showMouseScale&&showStickScale?'鼠标与虚拟右摇杆':showMouseScale?'鼠标':'虚拟右摇杆'}>
    {!pointer&&<p className={styles.hint}>下面的转角换算用于按键触发的定角转身。</p>}
    {showStickScale&&<Range label="游戏满杆角速度" value={gyro.stick_full_scale_dps} min={30} max={1440} step={1} unit=" °/s" slider={false}
      onChange={v=>update(p=>{p.gyro.stick_full_scale_dps=v;})} help="告诉软件游戏推满摇杆时每秒能转多少度，用来换算准星转角（调大它不会突破游戏本身的最高转速）。"/>}
    {showMouseScale&&<Range label="每度鼠标移动量" settingPath="gyro.counts_per_degree" value={gyro.counts_per_degree} min={1} max={100} step={0.5} unit=" /°" slider={false}
      onChange={v=>update(p=>{p.gyro.counts_per_degree=v;})} help="镜头每转 1° 需要发出的基础鼠标移动量，最终速度还会再乘以「体感灵敏度」。"/>}
    {pointer&&<GameAngleCalibration profile={profile} canMeasure={canMeasure} onOpenCalibration={onOpenCalibration}/>}
  </SettingSection>;
});
