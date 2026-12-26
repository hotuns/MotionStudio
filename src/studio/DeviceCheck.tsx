import {hasSteamKeys} from './steam-controller';
import {useEffect,useState} from 'react';
import {buttonNames,type Device,type Status} from '../types';
import {controllerInputLabel,detectedLayout} from './controller-layout';
import {useSignalWatch} from './SignalMonitor';
import s from './Lab.module.css';

const fresh=()=>({center:[0,0],range:[0,0],triggers:[0,0],pressure:[0,0],buttons:[] as string[],
  samples:0,noise:undefined as number|undefined,hz:0});
const percentage=(n:number)=>(n*100).toFixed(1)+'%';
export function DeviceCheck({status,device}:{status?:Status;device:Device}){
  const native=hasSteamKeys(device);
  const pressure=(i:number)=>status?.touches?.[i]?.find(c=>c.active)?.pressure??0;
  const [phase,step]=useState<'idle'|'rest'|'move'|'done'>('idle');
  const [result,store]=useState(fresh);
  const measuring=phase==='rest'||phase==='move';
  const ready=status?.state==='observing'&&!status.ui_navigation&&!status.binding_capture;
  const {error}=useSignalWatch(phase==='rest'&&device.gyro,status);
  useEffect(()=>{
    if(!measuring)return;
    if(!ready){step('idle');return}
    if(phase==='rest'){
      const timer=setTimeout(()=>step('move'),4000);
      return ()=>clearTimeout(timer);
    }
  },[phase,ready]);
  useEffect(()=>{
    if(!status||!ready||!measuring||document.hidden)return;
    const a=status.axes;
    const axes=[Math.hypot(a[0],a[1]),Math.hypot(a[2],a[3])];
    store(prev=>{
      const r={...prev};
      if(phase==='rest'){
        r.center=axes.map((n,i)=>Math.max(n,r.center[i]));
        r.samples++;
        const rows=status.signal_preview?.gyro;
        if(r.samples>4&&rows&&rows.length>=16){
          const mean=[0,1,2].map(i=>rows.reduce((sum,p)=>sum+p[i],0)/rows.length);
          r.noise=Math.sqrt(rows.reduce((sum,p)=>sum+mean.reduce((sq,n,i)=>sq+(p[i]-n)**2,0),0)/rows.length)/1000;
        }
        r.hz=status.stats.gyro_hz;
      } else {
        r.range=axes.map((n,i)=>Math.max(n,r.range[i]));
        r.triggers=r.triggers.map((n,i)=>Math.max(n,a[i+4]));
        if(native)r.pressure=r.pressure.map((n,i)=>Math.max(n,pressure(i)));
        r.buttons=[...new Set([...prev.buttons,...buttonNames.filter((_,i)=>status.buttons[i])])];
      }
      return r;
    });
  },[phase,ready,status]);
  const layout=detectedLayout(device);
  const pending=device.buttons.filter(b=>!result.buttons.includes(b));
  return <section className={s.panel}>
    <h3>手柄体检</h3>
    {native&&<div className={s.options}>
      <span>左板压力　{percentage(pressure(0))}</span>
      <span>右板压力　{percentage(pressure(1))}</span>
      <span>{buttonNames.slice(26).filter((_,i)=>status?.buttons[i+26]).map(id=>controllerInputLabel(id,'xbox',true,device)).join(' · ')}</span>
    </div>}
    <p>仅观察时可测试。先将手柄平放 4 秒，再缓慢转动两个摇杆、压满扳机并逐个按住按键。按键与行程来自界面采样，短按可能漏记。</p>
    <div className={s.row}>
      {!measuring?<button className="secondary-btn" disabled={!ready} onClick={()=>{store(fresh());step('rest')}}>开始体检</button>:
        <button className="secondary-btn" onClick={()=>step('idle')}>取消</button>}
      {phase==='rest'&&<strong>保持静止，正在测量中心偏移…</strong>}
      {phase==='move'&&<><strong>请测试摇杆、扳机和按键</strong><button className="primary-btn" onClick={()=>step('done')}>完成体检</button></>}
      {phase==='done'&&<strong>体检完成</strong>}
    </div>
    {phase!=='idle'&&<div className={s.panel}>
      <div className={s.options}>
        <span>中心最大偏移　{result.center.map(percentage).join(' / ')}</span>
        <span>摇杆最大行程　{result.range.map(percentage).join(' / ')}</span>
        {native&&<span>双板最大压力　{result.pressure.map(percentage).join(' / ')}</span>}
        <span>扳机最大行程　{result.triggers.map(percentage).join(' / ')}</span>
      </div>
      {device.gyro&&<p>静止窗口三轴合成噪声　{error||result.noise===undefined?'—':result.noise.toFixed(3)+' °/s'}　·　{result.hz.toFixed(0)} Hz</p>}
      <p>已记录按键　{result.buttons.map(b=>controllerInputLabel(b,layout,false,device)).join(' · ')||'—'}</p>
      {!!pending.length&&<p>尚未记录　{pending.map(b=>controllerInputLabel(b,layout,false,device)).join(' · ')}</p>}
    </div>}
  </section>;
}
