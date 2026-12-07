import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Device,HapticFilter,HapticStatus,HapticTuning,Status} from '../types';
import {Range,Toggle} from './Controls';
import {VibrationMonitor} from './SignalMonitor';
import styles from './HapticLab.module.css';

type Props={
  canProbe?:boolean; apex:boolean; native:boolean; rumble:boolean; status?:Status;
  device?:Device|null; profileId?:string; value?:HapticTuning; onChange:(v:HapticTuning)=>void;
};
const defaults:HapticTuning={ds_filter:'balanced',ds_double:false,apex_filter:'balanced',ducking:true};
type Session={session:number;expectedRevision:number};
type Pattern='steady'|'pulse'|'ramp';
type Channel='left'|'right'|'both';
function cancel(session:Session){return invoke('haptic_probe',{...session,preview:null});}

function Diagnostics({h}:{h:HapticStatus}){
  return <details className={styles.box}>
    <summary>触觉诊断 <small translate="no">{h.route}</small></summary>
    <div className={styles.metrics}>
      {[h.input_peak,h.output_peak].map((pair,i)=><div key={i}>
        <strong>{i?'发送峰值':'输入峰值'}</strong>
        {pair?.map((v,j)=><div className={styles.meter} key={j}>
          <span>{j?'R':'L'}</span><meter min={0} max={1} value={v}/><span>{(v*100).toFixed(1)}%</span>
        </div>)}
      </div>)}
    </div>
    <dl className={styles.stats}>
      <dt>最长写入</dt><dd>{(h.max_write_us/1000).toFixed(2)} ms</dd>
      <dt>最大发包间隔</dt><dd>{(h.max_interval_us/1000).toFixed(2)} ms</dd>
      <dt>过期与溢出帧</dt><dd>{h.dropped_frames}</dd>
      <dt>回调丢帧</dt><dd>{h.callback_drops}</dd>
      <dt>欠载采样</dt><dd>{h.underrun_samples}</dd>
      <dt>调度超时</dt><dd>{h.missed_deadlines}</dd>
      <dt>削顶采样</dt><dd>{h.clipped_samples}</dd>
      <dt>柔性限幅</dt><dd>{h.limited_samples}</dd>
      <dt>普通震动让位</dt><dd>{h.ducked_samples}</dd>
      <dt>时钟微调</dt><dd>{h.clock_corrections}</dd>
      <dt>预缓冲目标</dt><dd>{h.buffer_target_ms} ms</dd>
      <dt>握把模式位</dt><dd translate="no">{h.mode_flags?.map(v=>'0x'+v.toString(16)).join(' / ')}</dd>
    </dl>
    <p>统计仅覆盖软件处理与写入过程，不代表手柄内部播放延迟。可在「更新诊断」导出。</p>
  </details>;
}


export function HapticLab({canProbe,apex,native,rumble,status,device,profileId,value,onChange}:Props){
  const tuning={...defaults,...value};
  const patch=(changes:Partial<HapticTuning>)=>onChange({...tuning,...changes});
  const filter=apex?tuning.apex_filter:tuning.ds_filter;
  const [standard,setStandard]=useState(false);
  const [channel,setChannel]=useState<Channel>('both');
  const [pattern,setPattern]=useState<Pattern>('pulse');
  const [strength,setStrength]=useState(40);
  const [duration,setDuration]=useState(1500);
  const [hz,setHz]=useState(120);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const owner=useRef<Session|null>(null);
  const h=status?.feedback?.haptics, report=status?.haptic_probe;
  const busy=!!report?.running||pending;
  const pcm=native||(apex&&!(standard&&rumble));
  const active=!!canProbe&&status?.state==='running'&&status.emitting&&!status.ui_navigation&&
    status.profile_id===profileId&&!!device&&device.path===status.device?.path;
  const hint=!pcm&&!rumble?'先开启普通震动或音圈触觉。':
    !active?'请应用对应的震动设置，启动映射并回到基础层。':
    pcm&&(h?.state!=='streaming'||!h.route||h.route.startsWith('APEX')!==apex)?'等待对应的触觉通道就绪。':
    !pcm&&!apex&&!device?.rumble?'当前接口未报告普通震动支持。':'';

  useEffect(()=>{
    const abort=()=>{const session=owner.current; if(session) void cancel(session).catch(()=>{});};
    const hidden=()=>{if(document.hidden)abort();};
    document.addEventListener('visibilitychange',hidden);
    return ()=>{document.removeEventListener('visibilitychange',hidden);abort();owner.current=null;};
  },[]);
  useEffect(()=>{
    const session=owner.current;
    if(!session)return;
    if(!status?.emitting||status.revision!==session.expectedRevision||
      (report?.session===session.session&&!report.running)){
      owner.current=null;
      setPending(false);
      if(report?.session===session.session&&!report.complete)setError('震动体验已中断。');
    }
  },[report,status?.emitting,status?.revision]);
  async function play(demo:boolean){
    if(hint||busy||!status||owner.current)return;
    const session={session:Date.now(),expectedRevision:status.revision};
    owner.current=session;
    setPending(true);
    setError('');
    const preview={
      route:pcm?(apex?'apex':'dual_sense'):'rumble',pattern:demo?'demo':pattern,
      channel:demo?'both':channel,strength:Math.round(strength),duration_ms:Math.round(duration),hz:Math.round(hz),
    };
    try{
      await invoke('haptic_probe',{...session,preview});
      if(owner.current!==session||document.hidden)await cancel(session);
    }catch(e){
      if(owner.current===session){owner.current=null;setPending(false);setError(String(e));}
    }
  }
  async function stop(){
    const session=owner.current??(report&&{session:report.session,expectedRevision:report.revision});
    if(!session)return;
    try{
      await cancel(session);
      owner.current=null;setPending(false);setError('');
    }catch(e){setError(String(e));}
  }

  return <>
    <section className={styles.preview} data-setting-path="feedback.preview">
      <div className={styles.panel}>
        <div className={styles.actions}>
          <h3>震动体验</h3>
          {apex&&rumble?<div className={styles.selector}>
            <button type="button" disabled={busy} aria-pressed={pcm} onClick={()=>setStandard(false)}>音圈触觉</button>
            <button type="button" disabled={busy} aria-pressed={!pcm} onClick={()=>setStandard(true)}>普通震动</button>
          </div>:<span>{pcm?'音圈触觉':'普通震动'}</span>}
        </div>
        <p>{pcm?'依次体验左握把、右握把、细腻纹理和低频脉冲。':'依次体验强马达、弱马达和双马达脉冲。'}</p>
        <fieldset className={styles.strength} disabled={busy}>
          <Range label="体验强度" value={strength} min={1} max={100} step={1} unit="%" onChange={setStrength}/>
        </fieldset>
        <div className={styles.actions}>
          {busy?<><button type="button" className="secondary-btn" onClick={()=>void stop()}>停止震动</button>
            <progress max={report?.running?report.total:1} value={report?.running?report.step:0}/></>:
            <button type="button" className="primary-btn" disabled={!!hint} onClick={()=>void play(true)}>一键体验震动</button>}
          {hint&&!busy&&<span>{hint}</span>}
        </div>
        {error&&<p role="alert">{error}</p>}
        <p>无需启动游戏。体验时暂停映射和游戏反馈，结束后自动恢复。体验强度按已应用的震动增益播放，不会修改配置。</p>
        <details className={styles.custom}>
          <summary>自定义震动</summary>
          <fieldset disabled={busy}>
            <label>输出通道<select value={channel} onChange={e=>setChannel(e.target.value as Channel)}>
              <option value="both">{pcm?'双握把':'双马达'}</option>
              <option value="left">{pcm?'左握把':'强马达'}</option>
              <option value="right">{pcm?'右握把':'弱马达'}</option>
            </select></label>
            <label>震动效果<select value={pattern} onChange={e=>setPattern(e.target.value as Pattern)}>
              <option value="steady">持续震动</option><option value="pulse">间歇脉冲</option><option value="ramp">由弱到强</option>
            </select></label>
            {pcm&&<Range label="震动频率" value={hz} min={40} max={300} step={1} unit="Hz" onChange={setHz}/>}
            <Range label="持续时间" value={duration} min={500} max={3000} step={100} unit="ms" onChange={setDuration}/>
            <button type="button" className="secondary-btn" disabled={!!hint} onClick={()=>void play(false)}>播放自定义震动</button>
          </fieldset>
        </details>
      </div>
      {status?.emitting&&profileId===status.profile_id&&<div className={styles.panel}><VibrationMonitor status={status}/></div>}
    </section>
    {(apex||native)&&<>
    <details className={styles.box}>
      <summary>高级触觉设置</summary>
      <fieldset disabled={busy}>
        <label>{apex?'音圈重采样':'蓝牙触觉重采样'}
          <select value={filter} onChange={e=>{const v=e.target.value as HapticFilter;patch(apex?{apex_filter:v}:{ds_filter:v});}}>
            <option value="balanced">均衡 · 低延迟</option>
            <option value="minimum_phase">最小相位</option>
            <option value="legacy">原版滤波</option>
            {!apex&&<option value="direct">直接抽样 · 16:1</option>}
          </select>
        </label>
        {apex?<Toggle label="原生触觉优先" value={tuning.ducking} onChange={v=>patch({ducking:v})}/>:
          <label>蓝牙传输<select value={tuning.ds_double?'double':'single'} onChange={e=>patch({ds_double:e.target.value==='double'})}>
            <option value="single">单帧 · 0x36</option><option value="double">双帧 · 0x39（实验性）</option>
          </select></label>}
        <p>{apex?'检测到触觉细节时，自动压低合成的普通震动。':'仅影响蓝牙。直接抽样可能出现混叠。双帧每包多等待一帧，若声音或震动异常，请切回单帧。'}</p>
      </fieldset>
    </details>

    {h&&<Diagnostics h={h}/>}
    </>}
  </>;
}
