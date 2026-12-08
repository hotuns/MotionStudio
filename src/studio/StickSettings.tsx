import {memo, useMemo} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {useLanguage} from '../i18n';
import {Range,Toggle} from './Controls';
import {OptionPicker} from './OptionPicker';
import {MotionChoice,type MotionUpdate} from './AdvancedMotion';
import {bezierFromKnots} from '../bezier';
import {StickReboundSettings,StickDirectionSettings,StickCalibrationSettings} from './ControllerInputSettings';
import {freezeInputDeadzones} from '../controller-input';
import type {Profile, ResponsePoint} from '../types';
import {StickCurveSettings} from './StickCurveSettings';
import {CurveEditor} from './CurveEditor';
import {BezierCurveEditor} from './BezierCurveEditor';
import {useCurvePreview} from './useCurvePreview';
import {SettingField,SettingLabel,SettingSection,settingStyles,useSettingUiMode} from './SettingLayout';
import styles from './MotionControls.module.css';

const stickChoices=[{options:[{value:'left',label:'左摇杆'},{value:'right',label:'右摇杆'}]}];

const linearResponse: ResponsePoint[] = [[0,0],[1,1]];
function StickMouseCurve({stick, update}: {stick: Profile['stick_mouse']; update: MotionUpdate}) {
  const custom = stick.response_points;
  const bezier = stick.response_model==='bezier';
  const key = !bezier && !custom && stick.exponent!==1 ? String(stick.exponent) : undefined;
  const reply = useCurvePreview(key,()=>invoke<ResponsePoint[]>('preview_stick_mouse_response',{exponent:stick.exponent}));
  const sampled = stick.exponent===1 ? linearResponse : reply?.key===key ? reply?.data : undefined;
  // Show the complete native table and a small editable selection of its knots.
  // Merely viewing the graph or selecting a handle keeps the exponent profile intact.
  const handles = useMemo(()=>sampled?.filter((_,i)=>i%16===0 || i===sampled.length-1),[sampled]);
  const points = custom??handles;
  const paths=['stick_mouse.response_model','stick_mouse.response_bezier'];
  return <SettingField label="摇杆鼠标响应曲线" path={[...paths,'stick_mouse.response_points']}>
    <MotionChoice label="曲线类型" settingPath={[]} value={bezier?'bezier':'points'} options={[
      ['points',custom?'分段曲线':'指数曲线'],['bezier','贝塞尔曲线'],
    ]} onChange={model=>update(p=>{
      const s=p.stick_mouse;
      if (model==='bezier' && !s.response_bezier?.length)
        s.response_bezier=bezierFromKnots(points??[[0,0,s.exponent],[1,1]]);
      s.response_model=model as typeof s.response_model;
    })}/>
    {bezier && stick.response_bezier?.length ? <BezierCurveEditor domain="stick_mouse" points={stick.response_bezier}
      onChange={next=>update(p=>{p.stick_mouse.response_bezier=next;})}/> : <>
    {points && <CurveEditor kind="stick" points={points} sampled={custom?undefined:sampled}
      onChange={next=>update(p=>{p.stick_mouse.response_points=next;})}/>}
    {custom ? <button type="button" className="ghost-btn" onClick={()=>update(p=>{delete p.stick_mouse.response_points;})}>恢复指数曲线</button>
      : points ? <p className={styles.hint}>拖动控制点后会自动切换为分段曲线，随时可以恢复回指数曲线。</p>
      : <p className={styles.hint} role="status">{reply?.key===key?'曲线暂未更新，请检查当前参数。':'正在计算响应曲线…'}</p>}</>}
  </SettingField>;
}

export const StickSettings = memo(function StickSettings({profile,update,onMappings}:{
  profile:Profile; update:MotionUpdate; onMappings:()=>void;
}) {
  useLanguage();
  const pro = useSettingUiMode() === 'pro';
  const stick=profile.stick_mouse;
  const gyro=profile.gyro;
  const curve=gyro.right_stick_curve;
  const innerPct=Math.round((gyro.jsm_response?.right_undeadzone_inner??0)*100);
  const outerPct=Math.round((gyro.jsm_response?.right_undeadzone_outer??0)*100);
  const applyStick=curve?.linearize_stick??false;
  const applyGyro=curve?.linearize_gyro??true;
  const customGameCurve=!!curve?.enabled;
  const zones=profile.stick_zones??{left_outer:0.85,right_outer:0.85,hysteresis:0.05};
  return <div className={settingStyles.page}>
    {profile.virtual_gamepad !== 'none' && <StickCurveSettings profile={profile} update={update}/>}
    {profile.virtual_gamepad !== 'none' && <SettingSection id="stick-antideadzone" title="右摇杆反死区"
      defaultOpen={innerPct > 0 || outerPct > 0}
      summary={innerPct || outerPct ? `内 ${innerPct}% · 外 ${outerPct}%` : '关闭'}>
      <p className={styles.hint}>用来抵消游戏自带的右摇杆死区，让轻推摇杆或体感微调更快响应。</p>
      {customGameCurve ? <p className={styles.hint}>当前在「线性补偿」中启用了自定义游戏曲线，反死区由曲线起点控制。</p> : <>
        <div className={settingStyles.fieldGrid}>
          <Range label="右摇杆内反死区" settingPath="gyro.jsm_response.right_undeadzone_inner"
            value={innerPct} min={0} max={99 - outerPct} step={1} unit="%"
            onChange={v => update(p => {
              p.gyro.jsm_response = {...p.gyro.jsm_response, right_undeadzone_inner: v / 100};
              if (v > 0 && p.gyro.right_stick_curve?.linearize_stick === undefined) {
                p.gyro.right_stick_curve = {...p.gyro.right_stick_curve, linearize_stick: true};
              }
            })}
            help="抵消游戏中心推不动镜头的死区。数值越大，轻微推杆就能立刻带动视角。"/>
          <Range label="右摇杆外反死区" settingPath="gyro.jsm_response.right_undeadzone_outer"
            value={outerPct} min={0} max={99 - innerPct} step={1} unit="%"
            onChange={v => update(p => {
              p.gyro.jsm_response = {...p.gyro.jsm_response, right_undeadzone_outer: v / 100};
              if (v > 0 && p.gyro.right_stick_curve?.linearize_stick === undefined) {
                p.gyro.right_stick_curve = {...p.gyro.right_stick_curve, linearize_stick: true};
              }
            })}
            help="抵消游戏外圈提前满速的区域，让推杆行程更线性。"/>
        </div>
        <div className={settingStyles.fieldGrid}>
          <Toggle label="应用到右摇杆" settingPath="gyro.right_stick_curve.linearize_stick" value={applyStick}
            onChange={value => update(p => { p.gyro.right_stick_curve = {...p.gyro.right_stick_curve, linearize_stick: value}; })}/>
          <Toggle label="应用到体感" settingPath="gyro.right_stick_curve.linearize_gyro" value={applyGyro}
            onChange={value => update(p => { p.gyro.right_stick_curve = {...p.gyro.right_stick_curve, linearize_gyro: value}; })}/>
        </div>
      </>}
    </SettingSection>}
    <SettingSection id="stick-mouse" defaultOpen={stick.enabled} title="摇杆鼠标" summary={stick.enabled?<>{stick.speed} 点/秒</>:'关闭'}>
      <Toggle label="启用摇杆鼠标" value={stick.enabled}
        onChange={value=>update(draft=>{freezeInputDeadzones(draft);draft.stick_mouse.enabled=value;})}/>
      {stick.enabled&&<>
        <SettingField label="摇杆鼠标使用的摇杆"><div className="studio-field"><SettingLabel label="摇杆鼠标使用的摇杆"/>
          <OptionPicker label="摇杆鼠标使用的摇杆" value={stick.stick} groups={stickChoices}
            onChange={value=>update(draft=>{freezeInputDeadzones(draft);draft.stick_mouse.stick=value;})}/>
        </div></SettingField>
        <div className={settingStyles.fieldGrid}>
          <Range label="摇杆指针速度" settingPath="stick_mouse.speed" value={stick.speed} min={100} max={10000} step={100} unit=" 点/秒"
            onChange={value=>update(draft=>{draft.stick_mouse.speed=value;})}/>
          {!stick.response_points && stick.response_model!=='bezier' && <Range label="摇杆鼠标响应" value={stick.exponent} min={1} max={4} step={0.1}
            onChange={value=>update(draft=>{draft.stick_mouse.exponent=value;})} help="1 表示线性；数值越大，轻推摇杆越慢、更容易精细瞄准。"/>}
        </div>
        <StickMouseCurve stick={stick} update={update}/>
      </>}
    </SettingSection>
    {pro && <>
      <SettingSection id="stick-zones" title="内外圈判定" summary={<>左 {Math.round(zones.left_outer*100)}% · 右 {Math.round(zones.right_outer*100)}%</>}>
        <div className={settingStyles.fieldGrid}>
          <Range label="左摇杆外圈阈值" value={zones.left_outer} min={0.1} max={1} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,left_outer:value};})}/>
          <Range label="右摇杆外圈阈值" value={zones.right_outer} min={0.1} max={1} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,right_outer:value};})}/>
        </div>
        <Range label="切换防抖缓冲" settingPath="stick_zones.hysteresis" value={zones.hysteresis} min={0} max={0.09} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,hysteresis:value};})}/>
        <p className={styles.hint}>可在「按键映射」里绑定整个外圈（比如推到底自动冲刺），或分别绑定上下左右四个外圈方向。内圈从中心死区之外开始算。</p>
        <button type="button" className="ghost-btn" onClick={onMappings}>前往按键映射</button>
      </SettingSection>
      <StickDirectionSettings profile={profile} update={update} onMappings={onMappings}/>
      <StickReboundSettings profile={profile} update={update}/>
      <StickCalibrationSettings profile={profile} update={update}/>
    </>}
  </div>;
});
