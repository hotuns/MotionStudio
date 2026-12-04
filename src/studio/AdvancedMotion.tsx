import {memo, useId, useLayoutEffect, useRef, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import type { MotionConfig, Profile } from '../types';
import {useLanguage} from '../i18n';
import {nativeSmoothing,usesJsmAim} from '../motion-presets';
import {selectStickResponse} from '../stick-response';
import {bezierFromGainPreview,bezierFromKnots} from '../bezier';
import { Range, Toggle } from './Controls';
import {SettingField, SettingLabel, SettingSection, settingStyles} from './SettingLayout';
import {PadInputPicker} from './PadInputPicker';
import {padChoices} from './binding-choices';
import { CurveEditor } from './CurveEditor';
import {BezierCurveEditor} from './BezierCurveEditor';
import {StickResponseEditor} from './StickResponseEditor';
import { AccelerationCurve, FlickReleaseCurve, ResponseCurve, StabilityCurve, useStabilityPreview, withStabilityValue } from './StabilityCurves';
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
export function FilterAxisChoice({profile,update,field,label}:Props&{field:'smooth_axis'|'euro_axis'|'idle_axis'|'snap_axis'|'brake_axis'|'script_axis';label:string}) {
  return <MotionChoice label={label} settingPath={'gyro.motion.'+field} value={profile.gyro.motion[field]??'both'}
    options={[['both','水平与垂直'],['horizontal','仅水平'],['vertical','仅垂直']]}
    onChange={v=>mutate(update,field,v)}/>;
}
function ControlInput({label,value,onChange}:{label:string;value:string|null;onChange:(v:string|null)=>void}) {
  return <SettingField label={label}><div className="studio-field"><SettingLabel label={label}/><PadInputPicker label={label} value={value??''}
    groups={[{options:[{value:'',label:'不设置'}]}, ...padChoices()]} onChange={v=>onChange(v||null)}/></div></SettingField>;
}
const sticks:[string,string][]=[['right','右摇杆'],['left','左摇杆']];
const localSpaces = [['pitch_yaw','本地：俯仰与偏航'],['pitch_roll','本地：俯仰与横滚']] as const;
const aimSpaces = [['pitch_yaw','本地坐标'], ['yaw_plus_roll','偏航与横滚合成'], ['player','玩家空间（转动）'], ['player_lean','玩家空间（侧倾）'],
  ['world','世界空间（转动）'], ['world_lean','世界空间（侧倾）']] as const;
const postureSpaces = [...localSpaces, ['player','玩家坐标'], ['world','世界坐标']] as const;
const axisOptions = [['0','关闭'], ['1','X'], ['2','Y'], ['4','Z'], ['3','X + Y'], ['5','X + Z'], ['6','Y + Z'], ['7','X + Y + Z']] as const;
const spaceHelp = {
  player: '左右转手柄控制左右瞄准，抬头低头控制上下瞄准（最贴合自然握姿）。',
  player_lean: '像拧方向盘一样左右歪手柄控制左右瞄准，抬头低头控制上下瞄准。',
  world: '水平转动和上下抬头都以地面重力为参考，不管手柄怎么拿方向都不偏。',
  world_lean: '左右歪手柄控制水平瞄准，且水平和上下方向都以地面重力为参考。',
};
const mutate=(update:MotionUpdate,key:string,value:unknown)=>update(p=>{(p.gyro.motion as unknown as Record<string,unknown>)[key]=value;});
const nested=(update:MotionUpdate,group:'rotation'|'flick'|'trackball',key:string,value:unknown)=>update(p=>{(p.gyro.motion[group] as unknown as Record<string,unknown>)[key]=value;});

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
    <SettingSection id="motion-direction" title="方向与握持方式" summary={spaces.find(([value])=>value===space)?.[1]}>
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
        <Toggle label="反转垂直方向" value={profile.gyro.invert_y} onChange={v=>update(p=>{p.gyro.invert_y=v;})}/>
      </div>
      {(jsm?space==='yaw_plus_roll':space==='pitch_yaw')&&<Range label="横滚参与水平转向" value={m.roll_contribution} min={-100} max={100} step={1} unit="%" onChange={v=>set('roll_contribution',v)}/>}
      {(!jsm||local)&&<SettingField label="习惯握持角度" path="gyro.motion.hold_angles">
        {(jsm?['俯仰']:['俯仰','偏航','横滚']).map((label,i)=><Range key={label} label={label+'补偿'} settingPath={[]} slider={false} value={m.hold_angles[i]} min={-180} max={180} step={1} unit="°" onChange={v=>update(p=>{p.gyro.motion.hold_angles[i]=v;})}/>)}
      </SettingField>}
    </SettingSection>
    <SettingSection id="motion-posture" title="控制方式与姿态" summary={m.mode==='pointer'?'角速度瞄准':m.mode==='steering'?'姿态控制摇杆':'体感旋转摇杆方向'}>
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
    <SettingSection id="motion-inertia" title="Trackball 惯性体感" summary={m.trackball.horizontal_input||m.trackball.vertical_input?'已设置惯性按键':'未设置'}>
        <div className={settingStyles.fieldGrid}>
          <ControlInput label="保持水平惯性" value={m.trackball.horizontal_input} onChange={v=>nested(update,'trackball','horizontal_input',v)}/>
          <ControlInput label="保持垂直惯性" value={m.trackball.vertical_input} onChange={v=>nested(update,'trackball','vertical_input',v)}/>
        </div>
        <Range label="惯性衰减" value={m.trackball.decay} min={0} max={20} step={0.1} onChange={v=>nested(update,'trackball','decay',v)} help="按住惯性键时，镜头会顺着刚才的甩手方向继续滑行，松手恢复体感控制。0 表示不减速一直滑。"/>
    </SettingSection>
  </>;
}
export function AccelerationSettings({profile,update}:Props) {
  const a=profile.gyro.acceleration;
  const jsm=usesJsmAim(profile.gyro);
  const curves:[string,string][]=[["linear","线性"],["natural","自然"],["power","幂函数"],["quadratic","二次"],["sigmoid","S 曲线"],["jump","跳变"]];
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
          {a.curve==='natural'&&<Numbers sliders object={a} specs={[["natural_half","达到半程倍率的速度",0.01,4000,1," °/s"]]} onChange={set}/>}
          {a.curve==='power'&&<Numbers sliders object={a} specs={[["power_reference","参考转速",0.01,4000,1," °/s"],["power_exponent","幂指数",0.01,10,0.1]]} onChange={set}/>}
          {a.curve==='sigmoid'&&<Numbers sliders object={a} specs={[["sigmoid_mid","过渡中点",0,4000,1," °/s"],["sigmoid_width","过渡宽度",0.01,2000,1," °/s"]]} onChange={set}/>}
          {a.curve==='jump'&&<Numbers sliders object={a} specs={[["jump_width","跳变过渡宽度",0,2000,1," °/s"]]} onChange={set}/>}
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
    <Toggle label="按键扰动抑制" value={g.enabled} settingPath={path+'enabled'} onChange={enabled=>set({enabled})}
      help="按键触发时短暂保持之前的瞄准趋势。按键照常发送，持续按住不会反复触发。"/>
    {g.enabled&&<>
      <SettingField label="触发按键" path={path+'inputs'}>
        <SettingLabel label="触发按键"/>
        {g.inputs.map((input,i)=><div key={input} className={settingStyles.row}>
          <PadInputPicker label="触发按键" value={input} groups={padChoices(undefined,g.inputs.filter(k=>k!==input))}
            onChange={key=>{if(key&&!g.inputs.includes(key))set({inputs:g.inputs.map((k,j)=>i===j?key:k)});}}/>
          {g.inputs.length>1&&<button type="button" className="ghost-btn" onClick={()=>set({inputs:g.inputs.filter(k=>k!==input)})}>移除</button>}
        </div>)}
        {g.inputs.length<8&&<PadInputPicker label="添加触发按键" placeholder="添加触发按键" value="" groups={padChoices(undefined,g.inputs)}
          onChange={key=>{if(key&&!g.inputs.includes(key))set({inputs:[...g.inputs,key]});}}/>}
      </SettingField>
      <Choice label="抑制作用轴" settingPath={path+'axis'} value={g.axis} options={[['both','水平与垂直'],['horizontal','仅水平'],['vertical','仅垂直']]} onChange={axis=>set({axis:axis as typeof g.axis})}/>
      <Choice label="扰动触发时机" settingPath={[path+'press',path+'release']} value={g.press?(g.release?'both':'press'):'release'}
        options={[['both','按下和松开'],['press','仅按下'],['release','仅松开']]} onChange={v=>set({press:v!=='release',release:v!=='press'})}/>
      <Range label="扰动抑制强度" settingPath={path+'strength'} value={Math.round(g.strength*100)} min={0} max={100} step={1} unit="%" onChange={v=>set({strength:v/100})}/>
      <p className={styles.hint}>以触发前 30 ms 内的运动中位数为参考。强度越高，越接近按键前的运动。</p>
      <details><summary>高级设置</summary>
        <Range label="扰动抑制时间" settingPath={path+'hold_ms'} value={g.hold_ms} min={1} max={500} step={1} unit=" ms" onChange={hold_ms=>set({hold_ms})}/>
        <Range label="扰动恢复时间" settingPath={path+'recover_ms'} value={g.recover_ms} min={0} max={120} step={1} unit=" ms" onChange={recover_ms=>set({recover_ms})}/>
      </details>
    </>}
  </div>;
}

export function StabilitySettings({profile,update,onOpenDevice,deviceNoise}:Props & {onOpenDevice:()=>void;deviceNoise?:number}) {
  const gyro = profile.gyro;
  const m = gyro.motion;
  const jsm=usesJsmAim(gyro);
  const response=gyro.jsm_response;
  const {enabled:preEnabled,window:nativeWindow,threshold:nativeThreshold,decay:nativeDecay}=nativeSmoothing(gyro);
  const oneEuro=jsm?(response?.one_euro??(m.smoothing==='one_euro')):m.smoothing==='one_euro';
  const setResponse=(change:NonNullable<typeof response>)=>update(p=>{
    p.gyro.jsm_response={...p.gyro.jsm_response,...change};
  });
  const set = (key: string, value: unknown) => mutate(update, key, value);
  const {curves, failed} = useStabilityPreview(gyro, deviceNoise);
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
    {m.mode==='steering' && <p className="studio-muted">姿态控制模式下，角速度曲线仅作参考，倾斜误差曲线显示姿态稳定度。</p>}

    <SettingSection id="motion-smoothing" title="防抖与平滑" defaultOpen
      summary={jsm?<>{preEnabled?<>{nativeDecay?'Decay':'阈值平滑'} · {nativeWindow} ms</>:!oneEuro&&!m.button_stability?.enabled?'关闭':null}{oneEuro?' One Euro':''}{m.button_stability?.enabled?' 按键扰动抑制':''}</>
        :oneEuro?<>One Euro · {m.one_euro_cutoff} Hz</>:<>{m.smoothing==='ema'?'EMA':'Decay'} · {gyro.smoothing_ms} ms</>}>
      <div className={chartColumns + ' ' + styles.smoothingPair}>
        <div>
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
            <Toggle label="One Euro 自适应滤波" settingPath="gyro.jsm_response.one_euro" value={oneEuro} onChange={v=>setResponse({one_euro:v})}/>
          </>:<>
          <div className={styles.samplingFields}>
            <Choice label="平滑方式" value={m.smoothing} options={[["ema","EMA 时间平滑"],["decay","随速度衰减的平滑"],["one_euro","One Euro 自适应滤波"]]} onChange={v=>set('smoothing',v)}/>
          </div>
          {!oneEuro&&<Range label="平滑时间" value={gyro.smoothing_ms} min={0} max={50} step={1} unit=" ms"
            onChange={value=>update(draft=>{draft.gyro.smoothing_ms=value;})} help="平滑时间越长准星越稳，但手感越黏。设为 0 关闭。"/>}
          {m.smoothing==='decay'&&<Numbers sliders object={m} specs={[["decay_threshold","退出平滑的转速",0.1,2000,1," °/s"]]} onChange={set}/>}
          </>}
          {oneEuro&&<FilterAxisChoice profile={profile} update={update} field="euro_axis" label="One Euro 作用轴"/>}
          {oneEuro&&<Numbers sliders object={m} specs={[["one_euro_cutoff","最低截止频率",0.01,100,0.1," Hz"],["one_euro_beta","速度响应系数",0,10,0.01]]} onChange={set}/>}
          {jsm&&<ButtonStabilitySettings profile={profile} update={update}/>}
          <p className={styles.hint}>预览图按每 2 ms 采样模拟，用来对比慢转和快转时的平滑效果。</p>
        </div>
        <StabilityCurve kind="smoothing" {...graph}/>
      </div>
    </SettingSection>
    <SettingSection id="motion-idle" title="静止抑制与恢复" summary={jsm?<>{m.cutoff_dps} °/s</>:<>{gyro.noise_threshold} °/s · {m.recovery_ms} ms</>}>
      <FilterAxisChoice profile={profile} update={update} field="idle_axis" label="抑制与恢复作用轴"/>
      {jsm?<div className={chartColumns}><div>
        <Numbers sliders object={m} specs={[["cutoff_dps","低速截止",0,100,0.1," °/s"]]} onChange={set}/>
        <Range label="完全恢复转速" value={gyro.jsm_response?.cutoff_recovery_dps??0} min={0} max={2000} step={0.1} unit=" °/s"
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,cutoff_recovery_dps:v};})}
          help="手腕转速超过低速截止后，在这个区间内平滑过渡回 100% 灵敏度，避免突然跳动。"/>
      </div><StabilityCurve kind="idle" {...graph}/></div>:<div className={styles.stabilityGrid}>
      <div className={chartColumns}>
        <div>
          <Range label="静止抑制" value={gyro.noise_threshold} min={0} max={5} step={0.05} unit=" °/s"
            onChange={value=>update(draft=>{draft.gyro.noise_threshold=value;})} help="过滤掉极微小的手部晃动，防止静止时准星微微发飘。"/>
          <Numbers sliders object={m} specs={[["noise_gate","实测噪声抑制宽度",0,10,0.1,"×"]]} onChange={set}/>
          {curves && <p className={styles.hint}>{curves.measured_noise
            ? `预览使用设备实测底噪 ${Number(curves.noise_floor.toFixed(4))} °/s。`
            : `还没做静止校准，暂用示例底噪 ${curves.noise_floor} °/s 预览；校准后会改用实测值。`}</p>}
          <button type="button" className="secondary-btn" onClick={onOpenDevice}>打开设备校准</button>
        </div>
          <StabilityCurve kind="idle" {...graph}/>
      </div>
      <div className={chartColumns}>
        <div>
          <Numbers sliders object={m} specs={[["cutoff_dps","低速截止",0,100,0.1," °/s"],["recovery_ms","截止后的恢复时间",0,1000,1," ms"]]} onChange={set}/>
          <p className={styles.hint}>手腕转速超过低速截止后，输出会在设定时间内平滑恢复到 100%，避免起步突兀。</p>
        </div>
          <StabilityCurve kind="recovery" {...graph}/>
      </div>
      </div>}
    </SettingSection>
    <SettingSection id="motion-direction-stability" title={jsm?'方向稳定':'方向稳定与姿态漂移'} summary={<>{m.angle_snap}°</>}>
      <div className={styles.stabilityGrid}>
      <div className={chartColumns}>
        <div>
          <FilterAxisChoice profile={profile} update={update} field="snap_axis" label="吸附作用轴"/>
          <Numbers sliders object={m} specs={[["angle_snap","水平／垂直吸附角",0,45,0.5,"°"]]} onChange={set}/>
          <Toggle label="柔和进入角度吸附" value={m.angle_snap_ease} onChange={v=>set('angle_snap_ease',v)}/>
        </div>
          <StabilityCurve kind="snap" {...graph}/>
      </div>
      {!jsm&&<div className={chartColumns}>
        <div>
          <div>
            <Toggle label="使用重力修正姿态漂移" value={m.drift_correction} onChange={v=>set('drift_correction',v)} help="利用重力修正俯仰/横滚漂移（左右水平漂移无法靠重力修正）。"/>
            <p className={styles.hint}>预览展示手柄放稳后，约 6° 的倾斜偏差会多快被拉正。</p>
          </div>
        </div>
          <ResponseCurve title="倾斜误差曲线" points={curves?.drift} xLabel="时间（ms）" yLabel="倾斜误差（°）"/>
      </div>}
      </div>
    </SettingSection>
    <SettingSection id="motion-brake" title="减速刹车" summary={m.brake_strength>0?<>{Math.round(m.brake_strength*100)}%</>:'关闭'}>
      <div className={chartColumns}>
        <div><FilterAxisChoice profile={profile} update={update} field="brake_axis" label="刹车作用轴"/><Numbers sliders object={m} specs={[["brake_strength","减速刹车强度",0,1,0.05],["brake_threshold","刹车触发减速量",0.01,1000,1," °/s / 10 ms"]]} onChange={set}/></div>
        <StabilityCurve kind="brake" {...graph}/>
      </div>
      <p className={styles.hint}>模拟手腕急停到 30 °/s 时，刹车会帮你压掉多少惯性。</p>
    </SettingSection>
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
export function FlickStickSettings({profile,update}:Props) {
  if(isSensorOutput(profile.gyro.output))return <SettingSection id="flick-main" title="快速转向" summary="传感器直通期间停用">
    <p className={styles.hint}>切换到鼠标或虚拟右摇杆体感输出后，可使用拨动和配套摇杆瞄准。</p>
  </SettingSection>;
  const f=profile.gyro.motion.flick;
  const change=(key:string,value:unknown)=>nested(update,'flick',key,value);
  const setControl=(key:'enable_input'|'pause_input',value:string|null)=>update(p=>{
    const flick=p.gyro.motion.flick;
    flick[key]=value;
    if(value)flick[key==='enable_input'?'pause_input':'enable_input']=null;
  });
  const mode=f.enabled?(f.rotate_only?'rotate_only':f.only?'flick_only':'flick'):f.stick_aim?'aim':'off';
  const active=mode!=='off';
  const nativePad=profile.gyro.output==='right_stick';
  const continuous=mode==='aim';
  const modes=[['off','关闭'],['flick','拨动／转动'],['flick_only','仅拨动'],['rotate_only','仅转动'],['aim','连续摇杆瞄准']] as const;
  return <SettingSection id="flick-main" title="快速转向" defaultOpen summary={modes.find(([value])=>value===mode)?.[1]}>
      <Choice label="摇杆模式" value={mode} options={modes}
        settingPath={['gyro.motion.flick.enabled','gyro.motion.flick.only','gyro.motion.flick.rotate_only','gyro.motion.flick.stick_aim']}
        onChange={v=>update(p=>{Object.assign(p.gyro.motion.flick,{
          enabled:v==='flick'||v==='flick_only'||v==='rotate_only', only:v==='flick_only', rotate_only:v==='rotate_only', stick_aim:v==='aim',
        });})}/>
      {active&&<Choice label="拨动使用的摇杆" value={f.stick} options={sticks} onChange={v=>change('stick',v)}/>}
      {f.enabled&&<>
      <Range label="拨动转身阈值" value={f.deadzone} min={0.05} max={1} step={0.01} onChange={v=>change('deadzone',v)}/>
      {!f.rotate_only&&<section className={styles.flickGroup}>
        <h3>拨动</h3>
        <Numbers object={f} specs={[["forward_deadzone","正前方死角",0,180,1,"°"]]} onChange={change}/>
        <Choice label="拨动角度吸附" value={f.snap_mode??'none'}
          options={[["none","不吸附"],["four","四向（每 90°）"],["eight","八向（每 45°）"]]} onChange={v=>change('snap_mode',v)}/>
        {(f.snap_mode??'none')!=='none'&&<Range label="拨动角度吸附强度" value={(f.snap_strength??1)*100} min={0} max={100} step={1} unit="%"
          onChange={v=>change('snap_strength',v/100)} help="100% 严格对齐最近方向，0% 保持实际手推角度，中间值稍微帮你拉正。只影响瞬间拨动，不影响后续绕圈。"/>}
        {nativePad?<p className={styles.hint}>{`按当前游戏满杆转速，转过 90° 约需 ${Math.round(90000/profile.gyro.stick_full_scale_dps)} ms。`}</p>:<div className={settingStyles.columns}>
          <div>
            <Numbers sliders object={f} specs={[["smooth_ms","180° 基准释放时间",0,2000,1," ms"]]} onChange={change}/>
            <Range label="按转角调整时间" value={f.time_exponent??0} min={0} max={2} step={0.05} onChange={v=>change('time_exponent',v)}
              help="0 表示不管转多少度都花同样时间；1 表示转角越小耗时越短；2 会让小角度转身更干脆。只影响瞬间拨动。"/>
            <p className={styles.hint}>预计转角耗时：45° {Number((f.smooth_ms*Math.pow(0.25,f.time_exponent??0)).toFixed(1))} ms · 90° {Number((f.smooth_ms*Math.pow(0.5,f.time_exponent??0)).toFixed(1))} ms · 180° {f.smooth_ms} ms</p>
          </div>
          <div><FlickReleaseCurve duration={f.smooth_ms} onChange={v=>change('smooth_ms',v)}/></div>
        </div>}
      </section>}
      {!f.only&&<section className={styles.flickGroup}>
        <h3>转动</h3>
        <Range label="外圈转动平滑阈值" value={f.rotate_smooth_override??-1} min={-1} max={3.14} step={0.01} slider={false}
          onChange={v=>change('rotate_smooth_override',v)} help="单位为弧度。填负数用默认平滑，填 0 完全关闭外圈转动平滑。"/>
      </section>}
      </>}
      {continuous&&<section className={styles.flickGroup}>
        <h3>配套摇杆瞄准</h3>
        <Numbers object={f} specs={[["aim_sensitivity","摇杆瞄准倍率",0.01,100,0.1,"×"],["max_dps","连续瞄准基础转速",1,4000,1," °/s"]]} onChange={change}/>
        {!nativePad&&<Numbers object={f} specs={[["vertical_ratio","摇杆纵向比例",0.01,10,0.05,"×"]]} onChange={change}/>}
        <p className={styles.hint}>只调整连续摇杆瞄准的手感，不影响拨动转身角度和游戏满杆转速。</p>
      </section>}
      {active&&<section className={styles.flickGroup}>
        <h3>共用启用与输出规则</h3>
        <Toggle label="关闭体感时也启用" value={f.standalone??false} onChange={v=>change('standalone',v)}/>
        <div className={settingStyles.fieldGrid}>
          <ControlInput label="按住启用（不设置则常开）" value={f.enable_input} onChange={v=>setControl('enable_input',v)}/>
          <ControlInput label="按住暂停拨动" value={f.pause_input??null} onChange={v=>setControl('pause_input',v)}/>
        </div>
        <p className={styles.hint}>「按住启用」和「按住暂停」二选一，设了一个会清空另一个；都不设则一直生效。</p>
        <Choice label="原始摇杆输出" value={f.suppress} options={[["full","使用时屏蔽"],["deadzone","只屏蔽外圈"],["off","保留原始输出"]]} onChange={v=>change('suppress',v)}/>
        {!f.standalone&&!profile.gyro.enabled&&<p className={styles.hint}>请先去「体感」开启体感，或打开上面的「关闭体感时也启用」。</p>}
        <p className={styles.hint}>这些规则由拨动转身和配套摇杆瞄准共用。</p>
      </section>}
  </SettingSection>;
}

type GameCalibrationProps = {
  canMeasure: boolean;
  onOpenCalibration: () => void;
  onMeasureCurve?: () => void;
};

export function GameAngleCalibration({profile, canMeasure, onOpenCalibration}: GameCalibrationProps & {profile:Profile}) {
  return <>
    <p className={styles.hint}>先保存配置并启动映射，再打开校准悬浮窗。在游戏里瞄准一个参照物试转 360°，边调数值边试转，刚好转回原位就保存。</p>
    {profile.gyro.output==='right_stick'&&<p className={styles.hint}>{usesJsmAim(profile.gyro)||profile.gyro.motion.flick.enabled||profile.gyro.motion.flick.stick_aim
      ? '先测好游戏满杆转速，再配游戏摇杆响应曲线。校准完别再改游戏里的灵敏度。'
      : '用摇杆拨动前，请把游戏里的摇杆曲线设为线性，并关掉边缘加速等转向加速。校准完别再改游戏灵敏度。'}</p>}
    <div className="studio-actions">
      <button type="button" className="primary-btn" disabled={!canMeasure||(!profile.gyro.enabled&&!(profile.gyro.motion.flick.standalone&&(profile.gyro.motion.flick.enabled||profile.gyro.motion.flick.stick_aim)))}
        onClick={onOpenCalibration}>打开校准悬浮窗</button>
    </div>
    </>;
}

export function GameStickResponse({profile,update,onMeasureCurve}:Props & {onMeasureCurve?: () => void}) {
  const gyro=profile.gyro, curve=gyro.right_stick_curve;
  const mode=curve?.enabled ? curve.model??'points' : 'power';
  const settings=['gyro.right_stick_curve.enabled','gyro.right_stick_curve.model','gyro.right_stick_curve.bezier_points'];
  return <>
    <Choice label="游戏摇杆响应" settingPath={settings} value={mode}
      options={[['power','单一指数'],['points','分段曲线'],['bezier','贝塞尔曲线']]}
      onChange={v=>update(p=>selectStickResponse(p.gyro,v as typeof mode))}/>
    <div className="studio-actions">
      <button type="button" className="secondary-btn" disabled={!onMeasureCurve}
        onClick={onMeasureCurve}>在游戏中测量曲线</button>
    </div>
    <p className={styles.hint}>{onMeasureCurve
      ? '软件会自动按固定幅度推杆，你只需在准星每次扫过同一参照物时按手柄键计时，测完即可生成分段曲线。'
      : '请先选择虚拟手柄、保存配置并启动映射，再进游戏测量曲线。'}</p>
    {mode==='bezier' && curve?.bezier_points?.length ? <SettingField label="游戏贝塞尔曲线" path={settings}>
      <p className={styles.hint}>描绘游戏里推杆幅度与实际转速的对应关系（含内外死区），软件会自动反推补偿，让体感模拟右摇杆更线性。</p>
      <BezierCurveEditor domain="game" points={curve.bezier_points} onChange={bezier_points=>update(p=>{
        p.gyro.right_stick_curve={...p.gyro.right_stick_curve,bezier_points};
      })}/>
    </SettingField> : mode==='points' ? <StickResponseEditor points={curve?.points} onChange={points=>update(p=>{
      p.gyro.right_stick_curve={...p.gyro.right_stick_curve,points};
    })}/> : <>
      <Range label="右摇杆内死区补偿" value={(gyro.jsm_response?.right_undeadzone_inner??0)*100} min={0} max={99-Math.round((gyro.jsm_response?.right_undeadzone_outer??0)*100)} step={1} unit="%"
        onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_undeadzone_inner:v/100};})}
        help={curve?.linearize_stick?'填入游戏里推不动镜头的中心死区大小。松手回中后输出归零。':'填入游戏里推不动镜头的中心死区大小。调的时候静止输出会停在死区边缘，方便进游戏观察镜头刚要动的临界点。'}/>
      <Range label="右摇杆外死区补偿" value={(gyro.jsm_response?.right_undeadzone_outer??0)*100} min={0} max={99-Math.round((gyro.jsm_response?.right_undeadzone_inner??0)*100)} step={1} unit="%"
        onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_undeadzone_outer:v/100};})}/>
      <Range label="右摇杆响应指数" value={gyro.jsm_response?.right_unpower??0} min={0} max={10} step={0.05}
        onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_unpower:v};})}
        help="填入游戏的摇杆加速指数来拉直手感；如果游戏本身是线性响应，填 0 或 1 即可。"/>
    </>}
  </>;
}

export function MotionOutputChoice({profile,update,vigemGamepad,disabled}: Props & {vigemGamepad:boolean;disabled?:boolean}) {
  const id=useId();
  const gyro=profile.gyro;
  const passthrough=isSensorOutput(gyro.output);
  const isDs4=profile.virtual_gamepad==='dualshock_4';
  const isDualSense=profile.virtual_gamepad==='dualsense';
  const sensorOutput=isDualSense?'dualsense_imu':'ds4_imu';
  const canUsePassthrough=isDualSense||(isDs4&&vigemGamepad);
  const outputLocked=disabled||(gyro.motion.mode!=='pointer'&&!passthrough&&!canUsePassthrough);
  const help=profile.virtual_gamepad==='none'
    ?'在游戏配置页头选择虚拟手柄，即可使用右摇杆输出。'
    :isDs4&&!vigemGamepad
    ?'请在「全局输出」将虚拟手柄后端设为 ViGEm，再使用 DS4 传感器直通。'
    :!isDs4&&!isDualSense?'选择虚拟 DualSense（PS5）或使用 ViGEm 的虚拟 DualShock 4，即可直通六轴传感器。':undefined;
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

export const MotionOutputSettings = memo(function MotionOutputSettings({profile,update,canMeasure,onOpenCalibration,onMeasureCurve,vigemGamepad,tab}:
  Props&GameCalibrationProps&{vigemGamepad:boolean;tab:'motion'|'sticks'}) {
  useLanguage();
  const gyro=profile.gyro;
  const passthrough=isSensorOutput(gyro.output);
  const showMouseScale=passthrough
    ? gyro.motion.turns.some(turn=>turn.output!=='right_stick')
    : gyro.output==='mouse';
  const showStickScale=passthrough
    ? gyro.motion.turns.some(turn=>turn.output!=='mouse')
    : gyro.output==='right_stick';
  if(tab==='motion'&&passthrough&&!showStickScale&&!showMouseScale)return null;
  const title=tab==='motion'?'游戏内转角校准':passthrough?'体感输出':'输出与转角校准';
  return <SettingSection id="motion-calibration" title={title}
    summary={isSensorOutput(gyro.output)?sensorOutputLabel(gyro.output):gyro.output==='mouse'?'鼠标':'虚拟右摇杆'}>
    {tab==='sticks'&&<MotionOutputChoice profile={profile} update={update} vigemGamepad={vigemGamepad}/>}
    {passthrough
      ?(showStickScale||showMouseScale)&&<p className={styles.hint}>下面的转角换算用于按键触发的定角转身。</p>
      :<>
      <p className={styles.hint}>体感、拨动和配套摇杆瞄准共用这里的输出与转角换算。</p>
      {profile.virtual_gamepad==='none'&&<p className={styles.hint}>在游戏配置页头选择虚拟手柄，即可使用右摇杆输出。</p>}
    </>}
    {showStickScale&&<Range label="游戏满杆角速度" value={gyro.stick_full_scale_dps} min={30} max={1440} step={1} unit=" °/s" slider={false}
      onChange={v=>update(p=>{p.gyro.stick_full_scale_dps=v;})} help="告诉软件游戏推满摇杆时每秒能转多少度，用来换算准星转角（调大它不会突破游戏本身的最高转速）。"/>}
    {tab==='motion'&&showStickScale&&!passthrough&&(usesJsmAim(gyro)||gyro.motion.flick.enabled||gyro.motion.flick.stick_aim)&&
      <GameStickResponse profile={profile} update={update} onMeasureCurve={onMeasureCurve}/>}
    {showMouseScale&&<Range label="基础鼠标计数" value={gyro.counts_per_degree} min={1} max={100} step={0.5} unit=" /°" slider={false}
      onChange={v=>update(p=>{p.gyro.counts_per_degree=v;})} help="镜头每转 1° 需要发出的基础鼠标移动量，最终速度还会再乘以「体感灵敏度」。"/>}
    {!passthrough&&<GameAngleCalibration profile={profile} canMeasure={canMeasure} onOpenCalibration={onOpenCalibration}/>}
  </SettingSection>;
});
