import {memo, useState} from 'react';
import {useLanguage} from '../i18n';
import {Range,Toggle} from './Controls';
import {MotionChoice,type MotionUpdate} from './AdvancedMotion';
import {extractStickIoCurve, presetIoBezier, type CurveChoiceId} from '../response-curve';
import {flickOutput} from '../motion-presets';
import {StickDirectionContent,StickCalibrationSettings} from './ControllerInputSettings';
import {freezeInputDeadzones} from '../controller-input';
import type {Profile} from '../types';
import {StickCurveSettings} from './StickCurveSettings';
import {CurveEditor} from './CurveEditor';
import {ResponseCurvePicker} from './ResponseCurvePicker';
import {SettingSection,settingStyles,useSettingUiMode} from './SettingLayout';
import styles from './MotionControls.module.css';

const stickChoices: readonly (readonly [string, string])[] = [['left', '左摇杆'], ['right', '右摇杆']];

function StickMouseCurve({profile, update}: {profile: Profile; update: MotionUpdate}) {
  const stick = profile.stick_mouse;
  const [editingCustom, setEditingCustom] = useState(false);
  const {ioBezier, preset, strength} = extractStickIoCurve(profile, 'stick_mouse');
  const legacyPoints = stick.response_model !== 'bezier' && !!stick.response_points?.length;
  const legacyExponent = stick.response_model !== 'bezier' && !legacyPoints && Math.abs(stick.exponent - 1) > 1e-3;
  const active: CurveChoiceId | 'legacy' =
    legacyPoints ? 'custom' : legacyExponent ? 'legacy' : editingCustom ? 'custom' : preset;
  const paths = ['stick_mouse.response_model', 'stick_mouse.response_bezier', 'stick_mouse.response_points'];

  function selectPreset(choice: CurveChoiceId) {
    if (choice === 'linear') {
      setEditingCustom(false);
      update(p => {
        p.stick_mouse.exponent = 1;
        p.stick_mouse.response_model = 'points';
        delete p.stick_mouse.response_points;
        delete p.stick_mouse.response_bezier;
      });
      return;
    }
    if (choice === 'custom') {
      setEditingCustom(true);
      update(p => {
        p.stick_mouse.exponent = 1;
        p.stick_mouse.response_model = 'bezier';
        delete p.stick_mouse.response_points;
        p.stick_mouse.response_bezier = ioBezier;
      });
      return;
    }
    setEditingCustom(false);
    update(p => {
      p.stick_mouse.exponent = 1;
      p.stick_mouse.response_model = 'bezier';
      delete p.stick_mouse.response_points;
      p.stick_mouse.response_bezier = presetIoBezier(choice);
    });
  }

  function changeStrength(percent: number) {
    if (active !== 'slow' && active !== 'fast' && active !== 's_curve') return;
    setEditingCustom(false);
    update(p => {
      p.stick_mouse.exponent = 1;
      p.stick_mouse.response_model = 'bezier';
      delete p.stick_mouse.response_points;
      p.stick_mouse.response_bezier = presetIoBezier(active, percent / 100);
    });
  }

  return <>
    <ResponseCurvePicker
      label="摇杆鼠标响应曲线"
      settingPath={paths}
      active={active}
      ioBezier={ioBezier}
      onSelectPreset={selectPreset}
      onChangeBezier={next => {
        setEditingCustom(true);
        update(p => {
          p.stick_mouse.exponent = 1;
          p.stick_mouse.response_model = 'bezier';
          delete p.stick_mouse.response_points;
          p.stick_mouse.response_bezier = next;
        });
      }}
      strength={Math.round(strength * 100)}
      onChangeStrength={changeStrength}
      title="摇杆鼠标响应曲线"
      xLabel="推杆量（%）"
      yLabel="鼠标速度（%）"
      hidePreview={legacyPoints}
    />
    {legacyPoints && <>
      <CurveEditor kind="stick" points={stick.response_points!}
        onChange={next => update(p => {p.stick_mouse.response_points = next;})}/>
      <button type="button" className="ghost-btn" onClick={() => selectPreset('custom')}>
        转为贝塞尔曲线编辑
      </button>
    </>}
  </>;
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
  const gyroUsesRightStick = gyro.enabled && gyro.output === 'right_stick';
  const flick = gyro.motion.flick;
  const flickUsesRightStick = (flick.enabled || flick.stick_aim) && (gyro.enabled || flick.standalone) && flickOutput(gyro) === 'right_stick';
  const rightStickToMouse = stick.enabled && stick.stick === 'right';
  const showAntiDeadzone = profile.virtual_gamepad !== 'none' && (
    innerPct > 0 || outerPct > 0 || customGameCurve || gyroUsesRightStick || flickUsesRightStick || !rightStickToMouse
  );
  return <div className={settingStyles.page}>
    {profile.virtual_gamepad !== 'none' && <StickCurveSettings profile={profile} update={update}/>}
    {showAntiDeadzone && <SettingSection id="stick-antideadzone" title="右摇杆反死区"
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
        <MotionChoice label="摇杆鼠标使用的摇杆" settingPath="stick_mouse.stick" value={stick.stick} options={stickChoices}
          onChange={value=>update(draft=>{freezeInputDeadzones(draft);draft.stick_mouse.stick=value;})}/>
        <div className={settingStyles.fieldGrid}>
          <Range label="摇杆指针速度" settingPath="stick_mouse.speed" value={stick.speed} min={100} max={100000} step={100} unit=" 点/秒"
            onChange={value=>update(draft=>{draft.stick_mouse.speed=value;})}/>
          {!stick.response_points && stick.response_model!=='bezier' && Math.abs(stick.exponent - 1) > 1e-3 && <Range label="摇杆鼠标响应" value={stick.exponent} min={1} max={4} step={0.1}
            onChange={value=>update(draft=>{draft.stick_mouse.exponent=value;})} help="1 表示线性；数值越大，轻推摇杆越慢、更容易精细瞄准。"/>}
        </div>
        <StickMouseCurve profile={profile} update={update}/>
      </>}
    </SettingSection>
    {pro && <>
      <SettingSection id="stick-zones" title="区域与方向判定" summary={<>外圈 左 {Math.round(zones.left_outer*100)}% · 右 {Math.round(zones.right_outer*100)}%</>}>
        <h4 className={styles.subGroupTitle}>内外圈阈值</h4>
        <div className={settingStyles.fieldGrid}>
          <Range label="左摇杆外圈阈值" value={zones.left_outer} min={0.1} max={1} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,left_outer:value};})}/>
          <Range label="右摇杆外圈阈值" value={zones.right_outer} min={0.1} max={1} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,right_outer:value};})}/>
        </div>
        <Range label="切换防抖缓冲" settingPath="stick_zones.hysteresis" value={zones.hysteresis} min={0} max={0.09} step={0.01} onChange={value=>update(p=>{p.stick_zones={...zones,hysteresis:value};})}/>
        <p className={styles.hint}>可在「按键映射」里绑定整个外圈（比如推到底自动冲刺），或分别绑定上下左右四个外圈方向。内圈从中心死区之外开始算。</p>
        <StickDirectionContent profile={profile} update={update}/>
        <button type="button" className="ghost-btn" onClick={onMappings}>前往按键映射</button>
      </SettingSection>
      <StickCalibrationSettings profile={profile} update={update}/>
    </>}
  </div>;
});
