import {memo, useMemo, useState, type PointerEvent} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {inputDeadzone} from '../controller-input';
import {t} from '../i18n';
import {flickOutput} from '../motion-presets';
import type {Profile} from '../types';
import {useCurvePreview} from './useCurvePreview';
import styles from './FlickStickSettings.module.css';

type Point = [number, number];
type Reading = {point:Point; reached:boolean; angle:number|null; target:number|null; duration_ms:number|null};
const polar=(degrees:number,radius:number):Point=>[
  Math.sin(degrees*Math.PI/180)*radius, -Math.cos(degrees*Math.PI/180)*radius,
];
const angleLabel=(n?:number|null)=>n==null?'—':Number(n.toFixed(1))+'°';
function sector(axis:number,half:number,r:number) {
  const [x,y]=polar(axis-half,r),[endX,endY]=polar(axis+half,r);
  return `M0 0 L${x} ${y} A${r} ${r} 0 ${half>90?1:0} 1 ${endX} ${endY} Z`;
}

const DialMarks=memo(function DialMarks(){
  return <>
    {Array.from({length:72},(_,i)=><path key={i} d={i%9===0?'M0 -101v-7':'M0 -102v-3'} transform={`rotate(${i*5})`} stroke="var(--text-muted)" opacity={i%9===0?1:.55}/>)}
    {[0,45,90,135,180,-135,-90,-45].map(deg=>{
      const [tx,ty]=polar(deg,120);
      return <text key={deg} x={tx} y={ty} textAnchor="middle" dominantBaseline="central" fontSize="10" fill="var(--text-mid)">{deg}°</text>;
    })}
  </>;
});

export function FlickPreview({profile,axes,mode,onSticks}:{
  profile:Profile; axes?:number[]; mode:'flick'|'flick_only'|'rotate_only'|'aim'; onSticks:()=>void;
}) {
  const g=profile.gyro, f=g.motion.flick;
  const [trial,setTrial]=useState<Point>();
  const left=f.stick==='left', index=left?0:2;
  const live=axes&&axes.length>=index+2;
  const point:Point|undefined=trial??(live?[axes[index],axes[index+1]]:undefined);
  const inner=inputDeadzone(profile,f.stick);
  const turn=mode==='flick'||mode==='flick_only';
  const outer=mode!=='aim';
  const count=turn&&f.snap_mode==='four'?4:turn&&f.snap_mode==='eight'?8:0;
  const half=count?Math.min(f.snap_range_deg??45,180/count):0;
  const threshold=Math.max(f.deadzone,inner);
  // A pointer trial is already in calibrated screen space. A real sample
  // needs the selected thumb's draft center and per-direction corrections.
  const simulated=!!trial, stickDps=flickOutput(g)==='right_stick'?g.stick_full_scale_dps:null;
  const settings=useMemo(()=>({
    flick:{...f,rotate_only:mode==='rotate_only',stick_aim:mode==='aim'},
    inner, stickDps,
    center:simulated?[0,0]:(left?profile.input?.lstick_center:profile.input?.rstick_center)??[0,0],
    radial:simulated?[]:(left?profile.input?.lstick_radial:profile.input?.rstick_radial)??[],
  }),[f,mode,inner,stickDps,simulated,left,profile.input]);
  const configKey=useMemo(()=>JSON.stringify(settings),[settings]);
  const key=point?configKey+'|'+point.join(','):undefined;
  const reply=useCurvePreview(key,()=>invoke<Reading>('preview_flick',{...settings,point}));
  // Render each completed sample atomically while the latest one is queued.
  const reading=point&&reply?.key.startsWith(configKey+'|')?reply.data:undefined;
  const [x,y]=reading?.point??point??[0,0];
  const radius=Math.hypot(x,y), scale=100/Math.max(1,radius);
  const target=reading?.target;
  const status=!point?'暂无摇杆输入，可在圆盘上试拨':reply?.key===key&&!reading?'转角预览暂不可用'
    :!reading?'正在计算':reading.angle==null?'位于输入死区':!outer?'连续瞄准'
    :!reading.reached?'尚未达到阈值':!turn?'已进入转动外圈':target===0?'正前方，不转身':'已达到拨动阈值';

  function drag(event:PointerEvent<SVGSVGElement>) {
    const box=event.currentTarget.getBoundingClientRect();
    const dx=(event.clientX-box.left-box.width/2)*2.8/box.width;
    const dy=(event.clientY-box.top-box.height/2)*2.8/box.height;
    const length=Math.max(1,Math.hypot(dx,dy));
    setTrial([dx/length,dy/length]);
  }
  return <aside className={styles.preview} aria-label="摇杆方向预览">
    <header><strong>{left?'左摇杆':'右摇杆'} · {trial?'试拨预览':'实时预览'}</strong>
      {trial?<button type="button" className="ghost-btn" onClick={()=>setTrial(undefined)}>{live?'跟随手柄':'结束试拨'}</button>
        :<span data-active={!!live}>{live?'实时输入':'等待输入'}</span>}
    </header>
    <svg className={styles.dial} viewBox="-140 -140 280 280" tabIndex={0} role="slider"
      aria-label={t('试拨方向')} aria-valuemin={-180} aria-valuemax={180} aria-valuenow={Math.round(reading?.angle??0)}
      onPointerDown={event=>{
        if(event.button!==0||!event.isPrimary)return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag(event);
      }}
      onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))drag(event);}}
      onPointerCancel={()=>setTrial(undefined)}
      onKeyDown={event=>{
        if(event.key==='Escape'){setTrial(undefined);return;}
        if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        event.stopPropagation();
        const delta=(event.key==='ArrowLeft'||event.key==='ArrowDown'?-1:1)*(event.shiftKey?1:5);
        const start=trial?Math.atan2(trial[0],-trial[1])*180/Math.PI:reading?.angle??0;
        const next=event.key==='Home'?0:event.key==='End'?180:start+delta;
        setTrial(polar(next,1));
      }}>
      <circle r="100" fill="var(--bg-1)" stroke="var(--border-strong)"/>
      {count>0&&half>0&&(f.snap_strength??1)>0&&Array.from({length:count},(_,i)=>{
        const angle=i*360/count;
        return <g key={angle}>
          <path d={sector(angle,half,100)} fill="var(--accent)" fillOpacity={i%2?'.06':'.13'} stroke="var(--accent)" strokeOpacity=".35" strokeWidth=".65"/>
          <path transform={`rotate(${angle})`} d="M0 -85V-100" stroke="var(--accent)" strokeWidth="2"/>
        </g>;
      })}
      {turn&&f.forward_deadzone>0&&(f.forward_deadzone===180
        ?<circle r="100" fill="var(--warn-accent)" fillOpacity=".24"/>
        :<path d={sector(0,f.forward_deadzone,100)} fill="var(--warn-accent)" fillOpacity=".24" stroke="var(--warn-accent)" strokeWidth=".9"/>)}
      <circle r="50" fill="none" stroke="var(--border-1)" strokeDasharray="2 4"/>
      <path d="M-100 0H100 M0 -100V100 M-70.71 -70.71L70.71 70.71 M70.71 -70.71L-70.71 70.71" stroke="var(--border-1)" strokeWidth=".8"/>
      {inner>0&&<circle r={inner*100} fill="var(--bg-2)" stroke="var(--border-strong)"/>}
      {outer&&<circle r={threshold*100} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeDasharray={reading?.reached?'none':'4 3'}/>}
      <DialMarks/>
      {point&&<line x2={x*scale} y2={y*scale} stroke="var(--text-strong)" strokeWidth="1.6"/>}
      {target!=null&&<g transform={`rotate(${target})`} fill="var(--accent)">
        <path d="M0 0V-96" stroke="var(--accent)" strokeWidth="2.5" strokeDasharray={reading?.reached?'none':'4 3'}/>
        <path d="M0 -108L-6 -94L0 -97L6 -94Z"/>
      </g>}
      {point&&<circle cx={x*scale} cy={y*scale} r="5" fill="var(--text-strong)" stroke="var(--bg-1)" strokeWidth="1.8"/>}
    </svg>
    <div className={styles.state} data-active={reading?.reached&&outer}>{status}</div>
    {turn&&<div className={styles.trials} role="group" aria-label={t('试拨方向')}>
      {[45,90,180].map(deg=><button type="button" key={deg} className="secondary-btn" onClick={()=>setTrial(polar(deg,1))}>
        试拨 {deg}°
      </button>)}
    </div>}
    <dl>
      <div><dt>推杆方向</dt><dd>{angleLabel(reading?.angle)}</dd></div>
      <div><dt>推幅</dt><dd>{point?Math.round(Math.min(radius,1)*100)+'%':'—'}</dd></div>
      {turn&&<><div><dt>预计拨动角度</dt><dd className={styles.target}>{angleLabel(target)}</dd></div>
        <div><dt>预计耗时</dt><dd>{reading?.duration_ms==null?'—':Number(reading.duration_ms.toFixed(1))+' ms'}</dd></div></>}
    </dl>
    <div className={styles.legend}>
      {outer&&<span>外圈阈值 {Math.round(threshold*100)}%</span>}
      {count>0&&half>0&&(f.snap_strength??1)>0&&<span>吸附范围 ±{half}°</span>}
      {turn&&f.forward_deadzone>0&&<span className={styles.dead}>正前方死角 ±{f.forward_deadzone}°</span>}
    </div>
    <p>{turn?'圆点表示推杆位置，箭头表示从中心朝这个方向拨动的预计转角。沿外圈转动时不会再次吸附。':'圆点表示推杆位置。拖动圆盘可以试拨，不会向游戏发送输入。'}</p>
    <footer>
      <span>{trial?'试拨不会向游戏发送输入':'拖动圆盘试拨'}</span>
      <button type="button" className="ghost-btn" onClick={onSticks}>输入死区 {Math.round(inner*100)}% ↗</button>
    </footer>
  </aside>;
}
