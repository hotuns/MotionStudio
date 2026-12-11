import {useId,useState} from 'react';
import {Dialog, Range, Toggle} from './Controls';
import {inputConfig, inputDeadzone, setInputDeadzone} from '../controller-input';
import type {ControllerInputConfig, Profile, StickTuning, StickDirections} from '../types';
import native from '../native-input-defaults.json';
import styles from './MotionControls.module.css';
import {SettingField,SettingLabel,SettingSection,settingStyles,useSettingUiMode} from './SettingLayout';
import {StickOverlapPreview} from './StickOverlapPreview';

type Props = {profile: Profile; update: (change: (profile: Profile) => void) => void};

function StickPreview({axes, offset, zone}: {axes?:number[]; offset:number; zone:number}) {
  const x=axes?.[offset] ?? 0, y=axes?.[offset+1] ?? 0;
  const radius=Math.hypot(x,y);
  const scale=100/Math.max(1,radius);
  const live=axes && axes.length>=offset+2;
  return <div className={styles.stickPreview} data-outside={live && radius>zone}>
    <svg viewBox="-110 -110 220 220" aria-hidden="true">
      <circle r="100" fill="var(--bg-1)" stroke="var(--text-muted)"/>
      <circle r="50" fill="none" stroke="var(--panel-border)" strokeDasharray="3 4"/>
      <path d="M-100 0H100 M0 -100V100" stroke="var(--panel-border)"/>
      {zone>0 && <circle r={zone*100} fill="var(--accent)" fillOpacity=".18" stroke="var(--accent)" strokeWidth="1.5"/>}
      {live && <>
        <line x2={x*scale} y2={y*scale} stroke="currentColor" strokeWidth="2"/>
        <circle cx={x*scale} cy={y*scale} r="5" fill="currentColor" stroke="var(--bg-1)" strokeWidth="2"/>
      </>}
    </svg>
    {live ? <><strong>{(radius*100).toFixed(1)}% · {radius>zone?'死区外':'死区内'}</strong>
      <span translate="no">X {x.toFixed(3)}　Y {y.toFixed(3)}</span></> : <span>等待手柄输入</span>}
  </div>;
}

export function StickInputSettings({profile,update,axes}:Props & {axes?:number[]}) {
  const pro = useSettingUiMode() === 'pro';
  return <SettingSection id="stick-deadzone" title="摇杆手感与死区" defaultOpen
    summary={<>左 {Math.round(inputDeadzone(profile,'left')*100)}% · 右 {Math.round(inputDeadzone(profile,'right')*100)}%{profile.stick_rebound_ms!=null?` · 防回弹 ${profile.stick_rebound_ms} ms`:''}</>}>
    <div className={styles.deadzonePair}>
      {(['left','right'] as const).map((side,i)=>{
        const tuning=profile.stick_curves?.[side]?.tuning;
        const path='stick_curves.'+side+'.tuning.';
        const set=(change:Partial<StickTuning>)=>update(p=>{
          p.stick_curves??={};
          const curve=p.stick_curves[side]??={mode:'linear'};
          curve.tuning={sensitivity:1,vertical_ratio:1,preserve_max:false,...curve.tuning,...change};
        });
        return <div key={side}>
          <strong>{side==='left'?'左摇杆':'右摇杆'}</strong>
          <div className={styles.stickTuning}>
            <StickPreview axes={axes} offset={i*2} zone={inputDeadzone(profile,side)}/>
            <div>
              <Range
                label={side==='left'?'左摇杆输入死区':'右摇杆输入死区'}
                settingPath={['input.'+(side==='left'?'deadzone_left':'deadzone_right'),...(profile.stick_mouse.stick===side?['stick_mouse.deadzone']:[])]}
                value={inputDeadzone(profile,side)*100} min={0} max={94} step={1} unit="%"
                onChange={v=>update(p=>setInputDeadzone(p,side,v/100))}/>
              <Range label={i===0?'左摇杆灵敏度':'右摇杆灵敏度'} settingPath={path+'sensitivity'}
                value={Math.round((tuning?.sensitivity??1)*100)} min={10} max={200} step={1} unit="%"
                onChange={v=>set({sensitivity:v/100})}/>
              <Range label={i===0?'左摇杆垂直比例':'右摇杆垂直比例'} settingPath={path+'vertical_ratio'}
                value={Math.round((tuning?.vertical_ratio??1)*100)} min={10} max={200} step={1} unit="%"
                onChange={v=>set({vertical_ratio:v/100})}/>
              <Toggle label="推到底强制满速（100%）" settingPath={path+'preserve_max'}
                value={tuning?.preserve_max??false} onChange={v=>set({preserve_max:v})}/>
            </div>
          </div>
        </div>;
      })}
    </div>
    <p className={styles.hint}>绿色区域是输入死区，圆点表示摇杆原始位置。摇杆鼠标、快速转向、方向映射和虚拟摇杆共用这里的死区。</p>
    <p className={styles.hint}>灵敏度同时调整两个轴，垂直比例只调整上下。开启「推到底强制满速」后，摇杆推到底仍会达到 100%。</p>
    <p className={styles.hint}>应用于虚拟摇杆、摇杆鼠标和连续摇杆瞄准，不改变拨动角度和方向触发范围。</p>
    {(pro || profile.stick_rebound_ms != null) && (
      <div className={styles.subGroup} data-setting-section="stick-rebound">
        <div className={settingStyles.fieldGrid}>
          <Toggle label="启用摇杆防回弹" settingPath="stick_rebound_ms" value={profile.stick_rebound_ms!=null}
            onChange={enabled=>update(p=>{p.stick_rebound_ms=enabled?40:null;})}/>
          {profile.stick_rebound_ms!=null&&<Range label="防回弹窗口" value={profile.stick_rebound_ms} min={10} max={150} step={5} unit=" ms" slider={false}
            onChange={ms=>update(p=>{p.stick_rebound_ms=ms;})}/>}
        </div>
        <p className={styles.hint}>抑制快速松杆时摇杆弹过中心引起的反向误触（默认关闭，有回弹漂移再开）。</p>
      </div>
    )}
  </SettingSection>;
}

export function StickDirectionContent({profile,update}:Props) {
  const c=inputConfig(profile);
  const directionId=useId();
  const defaultOverlap=Number((90-2*Math.atan(native.stick_direction_ratio)*180/Math.PI).toFixed(2));
  return <div className={styles.subGroup} data-setting-section="stick-directions">
    <h4 className={styles.subGroupTitle}>方向判定</h4>
    <div className={settingStyles.fieldGrid}>
      {(['lstick_directions','rstick_directions'] as const).map((key,index)=>{
        const overlapKey=index===0?'lstick_overlap_degrees':'rstick_overlap_degrees';
        const degrees=c[overlapKey]??defaultOverlap;
        const label=index===0?'左摇杆方向判定':'右摇杆方向判定';
        const id=directionId+'-'+key;
        return <div key={key}>
          <SettingField label={label} path={'input.'+key}>
            <div className={settingStyles.row}>
              <SettingLabel label={label} htmlFor={id}/>
              <select id={id} aria-label={label} value={c[key]??'axis_threshold'} onChange={event=>update(p=>{p.input={...inputConfig(p),[key]:event.target.value as StickDirections};})}>
                <option value="eight_way">八向重叠（适合 WASD）</option><option value="axis_threshold">按轴阈值</option>
              </select>
            </div>
          </SettingField>
          {c[key]==='eight_way'&&<>
            <Range label={index===0?'左摇杆斜向重叠角度':'右摇杆斜向重叠角度'} settingPath={'input.'+overlapKey}
              value={degrees} min={0} max={90} step={0.01} unit="°"
              onChange={value=>update(p=>{p.input={...inputConfig(p),[overlapKey]:value};})}/>
            <StickOverlapPreview degrees={degrees} label={index===0?'左摇杆方向区域预览':'右摇杆方向区域预览'}
              onReset={()=>update(p=>{p.input={...inputConfig(p),[overlapKey]:null};})}/>
          </>}
        </div>;
      })}
    </div>
    <p className={styles.hint}>八向重叠：斜推可同时按住两个方向键（如 W+D，适合移动）；按轴阈值：水平和垂直各自达到阈值才触发。</p>
    {(c.lstick_directions==='eight_way'||c.rstick_directions==='eight_way')&&<p className={styles.hint}>重叠角度越大，越容易斜向同时按住两键。0° 只触发单方向，默认约 36.87°。</p>}
  </div>;
}

export function StickCalibrationSettings({profile,update}:Props) {
  const c=inputConfig(profile);
  const [radial,setRadial]=useState<{left:string;right:string}|null>(null);
  const [error,setError]=useState<string|null>(null);
  return <SettingSection id="stick-calibration" title="中心与圆周校准" summary="偏移补偿与方向倍率">
    <p className={styles.hint}>中心偏移使用右为正、上为正的坐标。补偿随当前配置保存。</p>
    <div className={settingStyles.fieldGrid}>
      {(['lstick_center','rstick_center'] as const).map((key,side)=>
        <SettingField key={key} label={side===0?'左摇杆中心偏移':'右摇杆中心偏移'} path={'input.'+key}>
          {[0,1].map(axis=><Range key={axis} settingPath={[]} slider={false}
            label={side===0?(axis===0?'左摇杆中心水平偏移':'左摇杆中心垂直偏移'):(axis===0?'右摇杆中心水平偏移':'右摇杆中心垂直偏移')}
            value={c[key][axis]} min={-1} max={1} step={0.001} onChange={value=>update(p=>{
              const input=inputConfig(p),center=[...input[key]];center[axis]=value;p.input={...input,[key]:center};
            })}/>)}
        </SettingField>)}
      {(['lstick_radial','rstick_radial'] as const).map((key,index)=><SettingField key={key}
        label={index===0?'左摇杆圆周倍率':'右摇杆圆周倍率'} path={'input.'+key}>
        <SettingLabel label={index===0?'左摇杆圆周倍率':'右摇杆圆周倍率'}/><p className={styles.hint}>{c[key].every(v=>v===1)?'无修正':'已自定义'}</p>
      </SettingField>)}
    </div>
    <button type="button" className="secondary-btn" onClick={()=>{
      setError(null);setRadial({left:JSON.stringify(c.lstick_radial),right:JSON.stringify(c.rstick_radial)});
    }}>编辑摇杆圆周校准</button>
    {radial&&<Dialog title="编辑摇杆圆周校准" onClose={()=>setRadial(null)} error={error??undefined}
      actions={<><button type="button" className="ghost-btn" onClick={()=>setRadial(null)}>取消</button><button type="button" className="primary-btn" onClick={()=>{
        try {
          const left:unknown=JSON.parse(radial.left),right:unknown=JSON.parse(radial.right);
          for(const values of [left,right])if(!Array.isArray(values)||values.length!==native.radial_buckets||values.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0.05||v>20))throw new Error('圆周校准需要 72 个 0.05–20 的有限倍率。');
          update(p=>{p.input={...inputConfig(p),lstick_radial:left as number[],rstick_radial:right as number[]};});setRadial(null);
        }catch(e){setError(String(e));}
      }}>完成</button></>}>
      <p>每个摇杆使用 72 个方向倍率，依次对应每 5° 的圆周采样。全为 1 表示不修正圆周。可粘贴已有校准数组。</p>
      <label className="studio-field">左摇杆圆周倍率<textarea aria-label="左摇杆圆周倍率" spellCheck={false} value={radial.left} onChange={e=>{setRadial({...radial,left:e.target.value});setError(null);}}/></label>
      <label className="studio-field">右摇杆圆周倍率<textarea aria-label="右摇杆圆周倍率" spellCheck={false} value={radial.right} onChange={e=>{setRadial({...radial,right:e.target.value});setError(null);}}/></label>
      <button type="button" className="secondary-btn" onClick={()=>{setRadial({left:JSON.stringify(Array(native.radial_buckets).fill(1)),right:JSON.stringify(Array(native.radial_buckets).fill(1))});setError(null);}}>恢复单位圆倍率</button>
    </Dialog>}
  </SettingSection>;
}

export function TriggerInputSettings({profile, update}: Props) {
  const c = inputConfig(profile);
  const set = <K extends keyof ControllerInputConfig>(key: K, value: ControllerInputConfig[K]) =>
    update(p=>{p.input={...inputConfig(p),[key]:value};});
  const number = (key: 'ltrig_min'|'ltrig_max'|'rtrig_min'|'rtrig_max'|'ltrig_digital_threshold'|'rtrig_digital_threshold'|'trig_hysteresis'|'trig_debounce_ms',
    label: string, min=0, max=1, step=0.01) =>
    <Range label={label} value={c[key]} min={min} max={max} step={step} slider={key!=='trig_debounce_ms'} unit={key==='trig_debounce_ms'?' ms':''} onChange={v=>set(key,v)}/>;

  return <><SettingSection id="trigger-input" title="扳机行程" summary="最小与最大输入">
    <p className={styles.hint}>按当前配置修正左右扳机的最小和最大输入。全拉按修正后的最大行程识别。</p>
    <div className={settingStyles.fieldGrid}>
      {number('ltrig_min','左扳机起始死区')}{number('rtrig_min','右扳机起始死区')}
      {number('ltrig_max','左扳机满程位置')}{number('rtrig_max','右扳机满程位置')}
    </div>
    </SettingSection>
    <SettingSection id="trigger-digital" title="数字扳机" summary={c.digital_triggers?'已启用':'关闭'}>
      <Toggle label="使用数字扳机" value={c.digital_triggers} onChange={v=>set('digital_triggers',v)}/>
      {c.digital_triggers&&<div className={settingStyles.fieldGrid}>
        {number('ltrig_digital_threshold','左扳机数字阈值')}{number('rtrig_digital_threshold','右扳机数字阈值')}
        {number('trig_hysteresis','松开防抖缓冲',0,0.5)}
        {number('trig_debounce_ms','扳机松开防抖时间',native.trigger_debounce_ms,5000,1)}
      </div>}
      <p className={styles.hint}>开启后，扳机一过阈值就直接输出满行程（类似微动扳机）。轻拉与全拉仍按实际按压深度区分。</p>
    </SettingSection>
  </>;
}
