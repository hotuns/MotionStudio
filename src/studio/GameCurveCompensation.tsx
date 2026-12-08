import type {Profile} from '../types';
import {selectStickResponse} from '../stick-response';
import {MotionChoice, type MotionUpdate} from './AdvancedMotion';
import {Range, Toggle} from './Controls';
import {SettingField, SettingSection, settingStyles} from './SettingLayout';
import {BezierCurveEditor} from './BezierCurveEditor';
import {StickResponseEditor} from './StickResponseEditor';
import styles from './MotionControls.module.css';

type Props = {profile:Profile; update:MotionUpdate; onCalibrateCurve?:()=>void};

export function GameCurveCompensation({profile,update,onCalibrateCurve}:Props) {
  const gyro=profile.gyro, curve=gyro.right_stick_curve;
  const applyGyro=curve?.linearize_gyro??true, applyStick=curve?.linearize_stick??false;
  const setTarget=(key:'linearize_gyro'|'linearize_stick',value:boolean)=>update(p=>{
    p.gyro.right_stick_curve={...p.gyro.right_stick_curve,[key]:value};
  });
  const mode=curve?.enabled ? curve.model??'points' : 'power';
  const settings=['gyro.right_stick_curve.enabled','gyro.right_stick_curve.model','gyro.right_stick_curve.bezier_points'];
  return <div className={settingStyles.page}>
    <p className={settingStyles.notice}>如果游戏不支持线性摇杆响应，Motion Studio 可以根据你填入或测得的游戏曲线自动补偿，让视角转速尽量与摇杆推幅成正比。</p>
    <SettingSection id="game-linear-compensation" title="右摇杆游戏曲线补偿" defaultOpen>
      <div className={styles.compensationTargets}>
        <div>
          <Toggle label="应用到体感" settingPath="gyro.right_stick_curve.linearize_gyro" value={applyGyro}
            onChange={value=>setTarget('linearize_gyro',value)}/>
          <p>补偿输出到虚拟右摇杆的体感瞄准和快速转向。鼠标输出和传感器直通不受影响。</p>
        </div>
        <div>
          <Toggle label="应用到右摇杆" settingPath="gyro.right_stick_curve.linearize_stick" value={applyStick}
            onChange={value=>setTarget('linearize_stick',value)}/>
          <p>实体摇杆映射到虚拟右摇杆时，先应用个人手感曲线，再补偿游戏曲线。</p>
        </div>
      </div>
      {!applyGyro&&!applyStick&&<p className={styles.hint}>当前映射不使用线性补偿。下方曲线仍可编辑、校准和保存。</p>}
      <MotionChoice label="游戏摇杆响应" settingPath={settings} value={mode}
        options={[['power','单一指数'],['points','分段曲线'],['bezier','贝塞尔曲线']]}
        onChange={v=>update(p=>selectStickResponse(p.gyro,v as typeof mode))}/>
      <div className={styles.curveCalibration}>
        <Range label="游戏满杆角速度" value={gyro.stick_full_scale_dps} min={30} max={1440} step={1} unit=" °/s" slider={false}
          onChange={v=>update(p=>{p.gyro.stick_full_scale_dps=v;})}
          help="与快速转向共用。请先校准满杆角速度，或填入游戏中推满右摇杆时每秒转过的角度。"/>
        <button type="button" className="secondary-btn" disabled={!onCalibrateCurve}
          onClick={onCalibrateCurve}>游戏内曲线校准</button>
      </div>
      <p className={styles.hint}>{onCalibrateCurve
        ? '对准参照物，向左或向右推住右摇杆。自动停转后松手，选择没转够、刚刚好或转过头。确认 10%、50%、90% 三档后可预览并保存。'
        : '请选择虚拟手柄，保存并应用基础层配置，再启动映射进行曲线校准。'}</p>
      {mode==='bezier' && curve?.bezier_points?.length ? <SettingField label="游戏贝塞尔曲线" path={settings}>
        <BezierCurveEditor domain="game" points={curve.bezier_points} onChange={bezier_points=>update(p=>{
          p.gyro.right_stick_curve={...p.gyro.right_stick_curve,bezier_points};
        })}/>
      </SettingField> : mode==='points' ? <StickResponseEditor points={curve?.points} onChange={points=>update(p=>{
        p.gyro.right_stick_curve={...p.gyro.right_stick_curve,points};
      })}/> : <>
        <Range label="右摇杆内反死区" settingPath="gyro.jsm_response.right_undeadzone_inner" value={(gyro.jsm_response?.right_undeadzone_inner??0)*100} min={0} max={99-Math.round((gyro.jsm_response?.right_undeadzone_outer??0)*100)} step={1} unit="%"
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_undeadzone_inner:v/100};})}
          help={!applyGyro||applyStick?'填入游戏里推不动镜头的中心死区大小。松手回中后输出归零。':'填入游戏里推不动镜头的中心死区大小。调的时候静止输出会停在死区边缘，方便进游戏观察镜头刚要动的临界点。'}/>
        <Range label="右摇杆外反死区" settingPath="gyro.jsm_response.right_undeadzone_outer" value={(gyro.jsm_response?.right_undeadzone_outer??0)*100} min={0} max={99-Math.round((gyro.jsm_response?.right_undeadzone_inner??0)*100)} step={1} unit="%"
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_undeadzone_outer:v/100};})}/>
        <Range label="游戏视角加速指数" settingPath="gyro.jsm_response.right_unpower" value={gyro.jsm_response?.right_unpower??0} min={0} max={10} step={0.05}
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,right_unpower:v};})}
          help="填入游戏的摇杆加速指数来拉直手感；如果游戏本身是线性响应，填 0 或 1 即可。"/>
      </>}
    </SettingSection>
  </div>;
}
