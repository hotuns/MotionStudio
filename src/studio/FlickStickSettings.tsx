import {memo, useId, useRef} from 'react';
import type {Profile} from '../types';
import {useLanguage} from '../i18n';
import {flickOutput} from '../motion-presets';
import {isSensorOutput} from '../sensor-passthrough';
import {inputDeadzone} from '../controller-input';
import {ControlInput, MotionChoice, type MotionUpdate} from './AdvancedMotion';
import {Range, Toggle} from './Controls';
import {SettingField, SettingLabel, SettingSection, settingStyles} from './SettingLayout';
import {FlickReleaseCurve} from './StabilityCurves';
import {FlickPreview} from './FlickPreview';
import {MotionActionList} from './MotionActionList';
import type {GameTab} from './game-tabs';
import styles from './MotionControls.module.css';
import layout from './FlickStickSettings.module.css';

type Flick = Profile['gyro']['motion']['flick'];
const modes = [
  ['flick','拨动与转动','推向外圈快速转身，沿外圈移动继续转动视角。'],
  ['flick_only','仅拨动','每次推到外圈只转向一次，回中后可再次拨动。'],
  ['rotate_only','仅转动','推到外圈时保持视角，沿外圈移动才会转动。'],
  ['aim','连续瞄准','推得越远，视角移动越快。松开摇杆停止移动。'],
] as const;
type Mode = typeof modes[number][0];
function modeOf(f: Flick): Mode {
  return f.stick_aim&&!f.enabled?'aim':f.rotate_only?'rotate_only':f.only?'flick_only':'flick';
}
export const flickModeLabel = (f: Flick) => modes.find(([key])=>key===modeOf(f))![1];
const modePaths=['enabled','only','rotate_only','stick_aim'].map(k=>'gyro.motion.flick.'+k);

export const FlickStickSettings = memo(function FlickStickSettings({profile,update,axes,canMeasure,onFlickCalibration,onTab}:{
  profile:Profile; update:MotionUpdate; axes?:number[]; canMeasure:boolean; onFlickCalibration:()=>void; onTab:(tab:GameTab)=>void;
}) {
  useLanguage();
  const outputId=useId();
  const g=profile.gyro, f=g.motion.flick;
  const lastMode=useRef<Mode>();
  const enabled=f.enabled||f.stick_aim;
  const mode=enabled?modeOf(f):lastMode.current??modeOf(f);
  const turn=mode==='flick'||mode==='flick_only';
  const continuous=mode==='aim';
  const toStick=flickOutput(g)==='right_stick';
  const shared=g.enabled&&flickOutput(g)===g.output&&g.motion.mode==='pointer';
  const inner=inputDeadzone(profile,f.stick);
  const halfSector=f.snap_mode==='eight'?22.5:45;
  const set=(change:Partial<Flick>)=>update(p=>{Object.assign(p.gyro.motion.flick,change);});
  const choose=(next:Mode)=>{
    lastMode.current=next;
    set({enabled:next!=='aim',only:next==='flick_only',rotate_only:next==='rotate_only',stick_aim:next==='aim'});
  };
  if(isSensorOutput(g.output))return <div className={settingStyles.page}>
    <section className={layout.unavailable} data-setting-section="flick-main">
      <strong>传感器直通期间停用快速转向</strong>
      <p>切换到鼠标或虚拟右摇杆体感输出后，可继续使用已保存的快速转向设置。</p>
      <button type="button" className="secondary-btn" onClick={()=>onTab('motion')}>前往体感设置</button>
    </section>
    <MotionActionList kind="turn" profile={profile} update={update}/>
  </div>;
  return <div className={settingStyles.page}>
    <section className={styles.gyroHeader} data-enabled={enabled} data-setting-section="flick-main" aria-label="快速转向">
      <div className={styles.gyroMaster}>
        <Toggle label="启用快速转向" settingPath={modePaths} value={enabled} onChange={value=>{
          if(value)choose(mode);
          else {lastMode.current=mode;set({enabled:false,stick_aim:false});}
        }}/>
      </div>
      <MotionChoice label="使用的摇杆" value={f.stick} options={[['left','左摇杆'],['right','右摇杆']]}
        onChange={v=>set({stick:v as Flick['stick']})}/>
      <SettingField label="快速转向输出"><div className={settingStyles.row}>
        <SettingLabel label="快速转向输出" htmlFor={outputId}/>
        <select id={outputId} value={f.destination??'follow'} onChange={event=>set({destination:event.currentTarget.value as Flick['destination']})}>
          <option value="follow">{g.output==='mouse'?'跟随体感（鼠标）':'跟随体感（虚拟右摇杆）'}</option>
          <option value="mouse">鼠标</option>
          <option value="right_stick" disabled={profile.virtual_gamepad==='none'}>虚拟右摇杆</option>
        </select>
      </div></SettingField>
      {enabled&&<div className={layout.modes}>
        <SettingField label="摇杆模式" path={modePaths.slice(1)} inheritance={false}>
          <div className={styles.activationModes} role="group" aria-label="摇杆模式">
            {modes.map(([key,label])=><button key={key} type="button" className="secondary-btn" aria-pressed={key===mode}
              onClick={()=>choose(key)}>{label}</button>)}
          </div>
        </SettingField>
        <span>{modes.find(([key])=>key===mode)![2]}</span>
      </div>}
    </section>
    <div className={layout.workspace}>
      <div className={layout.controls}>
        {!enabled?<div className={layout.unavailable}>
          <strong>快速转向已关闭</strong>
          <p>开启后可选择拨动、沿外圈转动或连续瞄准。现在也可以在圆盘上试拨，预览不会向游戏发送输入。</p>
        </div>:<>
          {!continuous&&<SettingSection id="flick-angles" title={turn?'拨动与转动手感':'转动设置'} defaultOpen
            summary={<>{Math.round(f.deadzone*100)}%{turn&&f.snap_mode==='four'?' · 四向吸附':turn&&f.snap_mode==='eight'?' · 八向吸附':''}</>}>
            <Range label={turn?'拨动转身阈值':'转动阈值'} settingPath="gyro.motion.flick.deadzone"
              value={Math.round(f.deadzone*100)} min={5} max={100} step={1} unit="%" onChange={v=>set({deadzone:v/100})}/>
            {f.deadzone<=inner&&<p className={settingStyles.notice}>阈值在输入死区内，摇杆一离开死区就会进入外圈。</p>}
            {turn&&<>
              <Range label="正前方死角" value={f.forward_deadzone} min={0} max={180} step={1} unit="°" onChange={v=>set({forward_deadzone:v})}
                help="吸附后的方向落在正前方死角内时，本次拨动不转身。"/>
              <MotionChoice label="拨动角度吸附" value={f.snap_mode??'none'}
                options={[['none','不吸附'],['four','四向（每 90°）'],['eight','八向（每 45°）']]} onChange={v=>set({snap_mode:v as Flick['snap_mode']})}/>
              {(f.snap_mode??'none')!=='none'&&<div className={settingStyles.fieldGrid}>
                <Range label="吸附角度范围" value={Math.min(f.snap_range_deg??45,halfSector)} min={0} max={halfSector} step={0.5}
                  unit="°" onChange={v=>set({snap_range_deg:v})} help="每个方向左右各覆盖这个角度。超出范围时保持实际推杆角度。"/>
                <Range label="拨动角度吸附强度" value={(f.snap_strength??1)*100} min={0} max={100} step={1} unit="%"
                  onChange={v=>set({snap_strength:v/100})} help="100% 严格对齐最近方向，0% 保持实际手推角度，中间值稍微帮你拉正。只影响瞬间拨动，不影响后续绕圈。"/>
              </div>}
              {toStick?<p className={styles.hint}>游戏满杆角速度 · {g.stick_full_scale_dps} °/s</p>:<>
                <div className={settingStyles.fieldGrid}>
                  <Range label="180° 转身耗时" settingPath="gyro.motion.flick.smooth_ms" value={f.smooth_ms} min={0} max={2000} step={1} unit=" ms" onChange={v=>set({smooth_ms:v})}/>
                  <Range label="按转角调整时间" value={f.time_exponent??0} min={0} max={2} step={0.05} onChange={v=>set({time_exponent:v})}
                    help="0 表示不管转多少度都花同样时间；1 表示转角越小耗时越短；2 会让小角度转身更干脆。只影响瞬间拨动。"/>
                </div>
                <FlickReleaseCurve duration={f.smooth_ms} onChange={v=>set({smooth_ms:v})}/>
              </>}
            </>}
            {(mode==='flick'||mode==='rotate_only')&&(
              <div className={styles.subGroup} data-setting-section="flick-rotation">
                <Range label="慢转防抖阈值" settingPath="gyro.motion.flick.rotate_smooth_override" value={f.rotate_smooth_override??-1} min={-1} max={3.14} step={0.01} slider={false}
                  onChange={v=>set({rotate_smooth_override:v})} help="单位为弧度。填负数用默认平滑，填 0 完全关闭外圈转动平滑。"/>
              </div>
            )}
          </SettingSection>}
          {continuous&&<SettingSection id="flick-aim" title="连续瞄准" defaultOpen>
            <Range label="满速推幅" value={Math.round(f.deadzone*100)} min={5} max={100} step={1} unit="%" settingPath="gyro.motion.flick.deadzone"
              onChange={v=>set({deadzone:v/100})} help="与拨动的外圈阈值共用。经过摇杆灵敏度和垂直比例调整后，达到此推幅视为满杆。"/>
            <Range label="摇杆瞄准倍率" value={f.aim_sensitivity} min={0.01} max={100} step={0.1} unit="×" onChange={v=>set({aim_sensitivity:v})}/>
            <Range label="连续瞄准基础转速" value={f.max_dps} min={1} max={4000} step={1} unit=" °/s" slider={false} onChange={v=>set({max_dps:v})}/>
            {!toStick&&<Range label="摇杆纵向比例" value={f.vertical_ratio} min={0.01} max={10} step={0.05} unit="×" onChange={v=>set({vertical_ratio:v})}/>}
          </SettingSection>}
          <SettingSection id="flick-conditions" title="启用条件与原始输出" defaultOpen
            summary={f.standalone?'独立启用':'随体感启用'}>
            <Toggle label="关闭体感时也启用" value={f.standalone??false} onChange={v=>set({standalone:v})}/>
            <div className={settingStyles.fieldGrid}>
              <ControlInput label="按住启用（不设置则常开）" value={f.enable_input} onChange={v=>set({enable_input:v,...(v&&{pause_input:null})})}/>
              <ControlInput label="按住暂停快速转向" value={f.pause_input??null} onChange={v=>set({pause_input:v,...(v&&{enable_input:null})})}/>
            </div>
            <p className={styles.hint}>「按住启用」和「按住暂停」二选一，设了一个会清空另一个；都不设则一直生效。</p>
            <MotionChoice label="原始摇杆输出" value={continuous&&f.suppress==='deadzone'?'off':f.suppress}
              options={continuous?[['full','使用时屏蔽'],['off','保留原始输出']]:[['full','使用时屏蔽'],['deadzone','只屏蔽外圈'],['off','保留原始输出']]}
              onChange={v=>set({suppress:v as Flick['suppress']})}/>
          </SettingSection>
          <SettingSection id="flick-calibration" title="游戏内转角校准" defaultOpen summary={toStick?'虚拟右摇杆':'鼠标'}>
            <div className={styles.curveCalibration}>
              {shared?<p className={styles.hint}>快速转向和体感使用同一种输出，共用转角校准结果。</p>:toStick
                ?<Range label="游戏满杆角速度" value={g.stick_full_scale_dps} min={30} max={1440} step={1} unit=" °/s" slider={false} onChange={v=>update(p=>{p.gyro.stick_full_scale_dps=v;})}/>
                :<Range label="每度鼠标移动量" settingPath="gyro.counts_per_degree" value={g.counts_per_degree} min={1} max={100} step={0.5} unit=" /°" slider={false} onChange={v=>update(p=>{p.gyro.counts_per_degree=v;})}/>}
              <button type="button" className="secondary-btn" disabled={!canMeasure||(!g.enabled&&!f.standalone)||(toStick&&profile.virtual_gamepad==='none')}
                onClick={onFlickCalibration}>{toStick?'校准快速转向（虚拟右摇杆）':'校准快速转向（鼠标）'}</button>
            </div>
          </SettingSection>
        </>}
      </div>
      <FlickPreview key={f.stick} profile={profile} axes={axes} mode={mode} onSticks={()=>onTab('sticks')}/>
    </div>
    <MotionActionList kind="turn" profile={profile} update={update}/>
  </div>;
});
