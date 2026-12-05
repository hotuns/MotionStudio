import type {Profile} from '../types';
import {selectStickResponse} from '../stick-response';
import {MotionChoice, type MotionUpdate} from './AdvancedMotion';
import {Range, Toggle} from './Controls';
import {SettingField, SettingSection, settingStyles} from './SettingLayout';
import {BezierCurveEditor} from './BezierCurveEditor';
import {StickResponseEditor} from './StickResponseEditor';
import styles from './MotionControls.module.css';

type Props = {profile:Profile; update:MotionUpdate; onMeasureCurve?:()=>void};

export function GameCurveCompensation({profile,update,onMeasureCurve}:Props) {
  const gyro=profile.gyro, curve=gyro.right_stick_curve;
  const mode=curve?.enabled ? curve.model??'points' : 'power';
  const settings=['gyro.right_stick_curve.enabled','gyro.right_stick_curve.model','gyro.right_stick_curve.bezier_points'];
  return <div className={settingStyles.page}>
    <p className={settingStyles.notice}>如果游戏不支持线性摇杆响应，Motion Studio 可以根据你填入或测得的游戏曲线自动补偿，让视角转速尽量与摇杆推幅成正比。</p>
    <SettingSection id="game-linear-compensation" title="右摇杆游戏曲线补偿" defaultOpen>
      <Toggle label="矫正实体摇杆输出" settingPath="gyro.right_stick_curve.linearize_stick" value={curve?.linearize_stick??false}
        onChange={value=>update(p=>{p.gyro.right_stick_curve={...p.gyro.right_stick_curve,linearize_stick:value};})}/>
      <p className={styles.hint}>体感和快速转向输出到虚拟右摇杆时会使用下方的游戏曲线。打开此开关，实体摇杆也会在应用个人手感曲线后进行补偿。</p>
      <MotionChoice label="游戏摇杆响应" settingPath={settings} value={mode}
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
    </SettingSection>
  </div>;
}
