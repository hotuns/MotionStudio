import {useEffect, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {GyroQuality, SignalPreview, Status} from '../types';
import {t} from '../i18n';
import deviceStyles from './DevicePage.module.css';
import styles from './SignalMonitor.module.css';

type Props = {gyro:boolean; status?:Status};
type Rows = SignalPreview['gyro'];
type Capture = {last:number; windows:GyroQuality[]; rows:Rows};
const hz = (n:number, q:GyroQuality) => Math.round(n * 1e6 / Math.max(1,q.elapsed_us)) + ' Hz';
const percent = (n:number, total:number) => total ? (100*n/total).toFixed(1) + '%' : '—';
const changed = (q:GyroQuality) => q.received - q.invalid - q.repeated;

function aggregate(windows:GyroQuality[]) {
  return windows.reduce((sum,q) => {
    const next = {...sum};
    for (const key of Object.keys(sum) as (keyof GyroQuality)[]) next[key] += q[key];
    return next;
  });
}

function Samples({rows}:{rows:Rows}) {
  const [index,setIndex] = useState<number>();
  const [axis,setAxis] = useState(-1);
  const step = 600/Math.max(1,rows.length-1);
  const selected = Math.min(rows.length-1,index ?? rows.length-1);
  const current = rows[selected];
  const axes = axis<0 ? [0,1,2] : [axis];
  const min = Math.min(0,...rows.flatMap(row=>axes.map(i=>row[i])));
  const max = Math.max(0,...rows.flatMap(row=>axes.map(i=>row[i])));
  const bound = Math.max(1000,-min,max);
  // Zoom a selected axis to its local range to expose quantized steps.
  const low = axis<0 ? -bound : Math.min(...rows.map(row=>row[axis]), Infinity);
  const high = axis<0 ? bound : Math.max(...rows.map(row=>row[axis]), -Infinity);
  const center = rows.length ? (low+high)/2 : 0;
  const range = Math.max(1,(high-low)/2);
  const y = (v:number) => 65 - (v-center)*55/range;
  const labels = ['X','Y','Z'];
  const delta = (v:number) => v<0 ? '—' : v+' μs';
  return <>
    <div className={styles.row}>
      <strong>连续原始样本</strong>
      <div className={deviceStyles.viewModes} role="group" aria-label="陀螺仪显示轴">
        {[-1,0,1,2].map(i=><button type="button" key={i} className="ghost-btn"
          aria-pressed={i===axis} onClick={()=>setAxis(i)}>{i<0?'XYZ':labels[i]}</button>)}
      </div>
    </div>
    <div className={styles.plot}>
      <svg viewBox="0 0 600 148" preserveAspectRatio="none" tabIndex={0} role="img"
        aria-label={t('陀螺仪原始角速度与样本分类')}
        onPointerLeave={()=>setIndex(undefined)}
        onPointerMove={event=>{
          const box=event.currentTarget.getBoundingClientRect();
          setIndex(Math.max(0,Math.round((event.clientX-box.left)/box.width*(rows.length-1))));
        }}
        onKeyDown={event=>{
          if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
            event.preventDefault();
            setIndex(Math.max(0,Math.min(rows.length-1,selected+(event.key==='ArrowLeft'?-1:1))));
          }
        }}>
        <path className={styles.grid} d="M0 10H600 M0 65H600 M0 120H600 M150 0V130 M300 0V130 M450 0V130"/>
        {axes.map(i=><polyline key={i} className={styles.line} data-channel={i}
          points={rows.map((row,j)=>j*step+','+y(row[i])).join(' ')}/>)}
        {rows.map((row,i)=><rect key={i} data-mark={row[5]} x={i*step-2.5} y="134" width="5" height="9" rx="1"/>)}
        {current && <line className={styles.cursor} x1={selected*step} x2={selected*step} y1={0} y2={148}/>}
      </svg>
      {!current && <span>等待原始样本</span>}
    </div>
    <div className={styles.legend}>
      <span data-mark="0">变化</span><span data-mark="1">三轴重复</span><span data-mark="2">疑似插值</span>
      <small>横轴按采样顺序排列</small>
    </div>
    {current && <div className={styles.values}>
      <span translate="no">#{selected+1} / {rows.length}</span>
      {labels.map((label,i)=><span data-channel={i} key={label} translate="no">{label} {(current[i]/1000).toFixed(3)} °/s</span>)}
      <span>到达间隔 <b translate="no">{delta(current[3])}</b></span>
      <span>传感器间隔 <b translate="no">{delta(current[4])}</b></span>
    </div>}
  </>;
}

function GyroPanel({status}:{status?:Status}) {
  const latest = status?.stats.gyro_quality;
  const preview = status?.signal_preview;
  const [trial,setTrial] = useState<Capture>();
  const [frozen,setFrozen] = useState<{rows:Rows;q:GyroQuality}>();
  const done = trial?.windows.length===5;
  useEffect(()=>{
    if (!latest || !trial || done || latest.window<=trial.last) return;
    // Skip the already running window, collect five complete consecutive windows.
    const windows = latest.window===trial.last+1 ? trial.windows.concat(latest) : [];
    setTrial({last:latest.window,windows,rows:preview?.gyro ?? []});
  },[latest,trial,done,preview]);
  const q = frozen?.q ?? (done && trial ? aggregate(trial.windows) : latest);
  const valid = q && q.received-q.invalid;
  const moving = !!q && !!valid && q.moving >= valid*0.6;
  const rows = frozen?.rows ?? (done ? trial?.rows : preview?.gyro) ?? [];
  return <section className={styles.section}>
    <div className={styles.row}>
      <h3>陀螺仪采样</h3>
      <div className={styles.actions}>
        {!trial && <button type="button" className="ghost-btn" disabled={!q || !rows.length}
          onClick={()=>setFrozen(frozen || !q ? undefined : {q,rows})}>{frozen?'继续预览':'冻结波形'}</button>}
        <button type="button" className="secondary-btn" disabled={!trial && (!latest || !preview)}
          onClick={()=>{
            setFrozen(undefined);
            setTrial(trial || !latest ? undefined : {last:latest.window+1,windows:[],rows:[]});
          }}>{trial ? done?'返回实时':'取消采样':'采样 5 秒'}</button>
      </div>
    </div>
    <p className={styles.hint}>{trial ? done ? '已保留五秒统计和结束时的连续样本。' :
      '连续变速转动手柄，避免长时间停顿。' : '观察输入即可采样。手腕来回变速转动，比静置更容易判断重复和插值。'}
      {trial && !done && <b translate="no"> {trial.windows.length} / 5 s</b>}</p>
    <dl className={styles.metrics}>
      <div><dt>上报频率</dt><dd>{q?hz(q.received,q):'—'}</dd></div>
      <div><dt>去重后频率</dt><dd>{q && valid?hz(changed(q),q):'—'}</dd></div>
      <div><dt>三轴重复</dt><dd>{q && valid?percent(q.repeated,valid):'—'}</dd></div>
      <div><dt>疑似插值</dt><dd>{q && moving && valid?percent(q.linear,valid):'—'}</dd></div>
    </dl>
    {q && !!valid && <>
      <div className={styles.bar} aria-hidden="true">
        <i data-mark="0" style={{flex:changed(q)-(moving?q.linear:0)}}/>
        <i data-mark="1" style={{flex:q.repeated}}/>
        {moving && <i data-mark="2" style={{flex:q.linear}}/>}
      </div>
      <div className={styles.values}>
        <span>收到 <b>{q.received}</b></span>
        <span>重复 <b>{q.repeated}</b></span>
        <span>疑似插值 <b>{moving?q.linear:'—'}</b></span>
        <span>筛选后 <b>{moving?hz(changed(q)-q.linear,q):'—'}</b></span>
        <span>筛选后样本 <b>{moving?(changed(q)-q.linear)+' / '+q.received:'—'}</b></span>
        <span>运动占比 <b>{percent(q.moving,valid)}</b></span>
        <span>采样时长 <b translate="no">{(q.elapsed_us/1e6).toFixed(2)} s</b></span>
        <span>通过时钟检查 <b>{hz(q.integrated,q)}</b></span>
        <span>到达时间相同 <b>{q.shared_host}</b></span>
        <span>传感器时间递增 <b>{q.sensor_advanced}</b></span>
        {!!q.invalid && <span>无效读数 <b>{q.invalid}</b></span>}
      </div>
      {!moving && <p className={styles.notice}>运动不足，暂不估算插值。静止、量化和设备降噪都可能产生相同读数。</p>}
      {q.shared_host > valid/5 && q.sensor_advanced > valid*0.8 && <p className={styles.notice}>多条样本同时到达，传感器时间仍在递增。可对比使用「传感器时间戳」后的时钟通过率。</p>}
    </>}
    <Samples rows={rows}/>
    <details className={styles.notes}><summary>这些数值能说明什么？</summary>
      <p>按约一秒统计滤波前的原始事件。去重只排除无效读数和相邻三轴完全相同的样本。同一时刻到达的多个样本可能各自有效。</p>
      <p>三轴合成角速度达到 5 °/s 计为运动。运动样本占比达到 60% 时才显示插值估算。图中最多显示最近 64 个样本，统计使用整个采样窗口。</p>
      <p>运动时，三个时间近似等距、三轴读数接近线性变化的样本，会把中间点标为疑似插值。平滑转动也可能符合条件，非线性插值则可能漏检。</p>
      <p>筛选后频率扣除了重复和疑似插值，仅供对比。通过时钟检查表示映射引擎获得了有效的时间间隔。两项都不能证明硬件的真实采样率。</p>
    </details>
  </section>;
}

type Point = [number, number, number];
type Vibration = {now:number; motors:Point[]; grips:Point[]};
const duration = 5000;

function merge(points:Point[], newer:Point[], now:number) {
  const start = newer[0]?.[0] ?? now+1;
  return points.filter(p=>p[0]<start && p[0]>=now-duration && p[0]<=now)
    .concat(newer.filter(p=>p[0]>=now-duration)).slice(-1400);
}

function Levels({name,labels,points,now,offset}:{name:string;labels:[string,string];points:Point[];now:number;offset:number}) {
  const last = points.at(-1);
  const x = (ms:number)=>600*(1-(now-ms)/duration);
  const y = (level:number)=>108-100*Math.min(1,Math.max(0,level));
  return <div className={styles.levels}>
    <div className={styles.row}>
      <strong>{name}</strong>
      <div className={styles.legend}>{labels.map((label,i)=>
        <span key={i} data-channel={i+offset}>{label} <b translate="no">{last && now-last[0]<300 ? Math.round(last[i+1]*100)+'%' : '—'}</b></span>)}</div>
    </div>
    <div className={styles.plot}>
      <svg viewBox="0 0 600 116" preserveAspectRatio="none" role="img" aria-label={name}>
        <path className={styles.grid} d="M0 8H600 M0 58H600 M0 108H600 M120 0V116 M240 0V116 M360 0V116 M480 0V116"/>
        {[1,2].map(side=><path className={styles.line} key={side} data-channel={side-1+offset}
          d={points.map((point,i)=>!i || point[0]-points[i-1][0]>250
            ? 'M'+x(point[0])+','+y(point[side]) : 'H'+x(point[0])+'V'+y(point[side])).join(' ')}/>)}
      </svg>
      {!points.length && <span>等待反馈信号</span>}
    </div>
    <div className={styles.scale}><span>−5 s</span><span>−4</span><span>−3</span><span>−2</span><span>−1</span><span>0 s</span></div>
  </div>;
}

function VibrationPanel({status}:{status?:Status}) {
  const [live,setLive] = useState<Vibration>({now:0,motors:[],grips:[]});
  const [still,setStill] = useState<Vibration>();
  const data = still ?? live;
  const p = status?.signal_preview;
  const h = status?.feedback?.haptics;
  const active = !!status?.emitting && !!status.output_gamepad;
  const native = active && h?.state==='streaming';
  useEffect(()=>{
    if(!p) return;
    setLive(prev=>{
      if (prev.now===p.time_ms) return prev;
      const now=p.time_ms;
      const motors:Point[] = active ? p.rumble.map(([ms,a,b])=>[ms,a/1000,b/1000]) : [];
      const grips:Point[] = native && h ? [[now,h.output_peak[0],h.output_peak[1]]] : [];
      return {now,motors:merge(prev.motors,motors,now),grips:merge(prev.grips,grips,now)};
    });
  },[p,active,native,h]);
  return <section className={styles.section}>
    <div className={styles.row}>
      <h3>震动反馈</h3>
      <button type="button" className="ghost-btn" disabled={!still && !live.motors.length && !live.grips.length}
        onClick={()=>setStill(still?undefined:live)}>{still?'继续预览':'冻结波形'}</button>
    </div>
    <p className={styles.hint}>{!active ? '启用虚拟手柄映射和震动回传后，在游戏中触发震动。' :
      '显示最近五秒的回传强度，范围为 0–100%。冻结波形不会暂停映射。'}</p>
    <Levels name={t('普通震动')} labels={[t('强马达'),t('弱马达')]} points={data.motors} now={data.now} offset={0}/>
    <Levels name={t('触觉输出峰值')} labels={[t('左握把'),t('右握把')]} points={data.grips} now={data.now} offset={2}/>
    {native && <div className={styles.values}><span translate="no">{h.route}</span>
      <span>触觉队列 <b translate="no">{h.queued_ms} ms</b></span>
      <span>已发送 <b>{h.sent_packets}</b></span>
    </div>}
    <p className={styles.hint}>普通震动显示马达指令，触觉显示左右声道的输出峰值。实际握把振幅还受硬件影响。</p>
  </section>;
}

function useSignalWatch(open:boolean,status?:Status) {
  const [error,setError] = useState(false);
  const available = !!status && (status.emitting || status.state==='observing');
  useEffect(()=>{
    if (!open || !available || !('__TAURI_INTERNALS__' in window)) return;
    let disposed=false, pending=false;
    const renew = async () => {
      if (pending || document.hidden) return;
      pending=true;
      try {
        await invoke('engine_action',{action:'watch_signals'});
        if(!disposed) setError(false);
      } catch { if(!disposed) setError(true); }
      finally { pending=false; }
    };
    void renew();
    const timer=window.setInterval(renew,2000);
    document.addEventListener('visibilitychange',renew);
    return ()=>{disposed=true; window.clearInterval(timer);document.removeEventListener('visibilitychange',renew);};
  },[open,available,status?.revision]);
  return {available,error};
}

export function VibrationMonitor({status}:{status?:Status}) {
  const {available,error} = useSignalWatch(!!status?.emitting,status);
  if (!available || !status?.emitting) return null;
  return <div className={styles.wrapper}>
    {error && <p className={styles.notice}>暂时无法读取波形，正在重新连接。</p>}
    <VibrationPanel key={status.revision+'/'+status.reconnects} status={status}/>
  </div>;
}

export function SignalMonitor({gyro,status}:Props) {
  const [open,setOpen] = useState(false);
  const {available,error} = useSignalWatch(open,status);
  const q = status?.stats.gyro_quality;
  return <details className={deviceStyles.details} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className={deviceStyles.foldHeading}>
      <strong>信号分析</strong>
      {gyro && <span>陀螺仪采样 {available && q && <b translate="no">{hz(q.received,q)}</b>}</span>}
      {gyro && available && q && q.received>0 && <span>去重后 <b translate="no">{hz(changed(q),q)}</b></span>}
      <span>震动反馈</span>
    </summary>
    {open && <>
      {!available && <p className={styles.hint}>开始观察输入或启动映射后显示实时信号。</p>}
      {error && available && <p className={styles.notice}>暂时无法读取波形，正在重新连接。</p>}
      <div className={styles.wrapper}>
        <div key={String(status?.revision)+'/'+status?.reconnects+'/'+available} className={styles.layout}>
          {gyro && <GyroPanel status={available?status:undefined}/>}
          <VibrationPanel status={available?status:undefined}/>
        </div>
      </div>
    </>}
  </details>;
}
