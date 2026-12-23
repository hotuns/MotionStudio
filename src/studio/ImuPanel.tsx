import {useEffect,useState} from 'react';
import type {Device,ImuWindow,Status} from '../types';
import {useSignalWatch} from './SignalMonitor';
import {assess,axisResult,fresh} from './imu-analysis';
import lab from './ControllerLab.module.css';
import s from './ImuPanel.module.css';

const axes=['X','Y','Z'];
const faces=['+X','−X','+Y','−Y','+Z','−Z'];
const labels={waiting:'等待稳定采样',moving:'检测到运动或振动',low:'静置读数偏低',high:'静置读数偏高',zero:'读数接近零',normal:'静置读数接近 1 g'};
const value=(n?:number,digits=4)=>n==null?'—':n.toFixed(digits);
const deviation=(n:number)=>(n>1?'+':'')+((n-1)*100).toFixed(2)+'%';

// A frozen status can keep reporting the very same age_ms indefinitely.
function useLive(windowData?:ImuWindow){
  const serial=windowData?.serial;
  const [expired,setExpired]=useState<number>();
  useEffect(()=>{
    if(serial==null)return;
    const timer=window.setTimeout(()=>setExpired(serial),500);
    return ()=>window.clearTimeout(timer);
  },[serial]);
  return serial!==expired&&fresh(windowData)?windowData:undefined;
}

function Sensor({data,gyro=false}:{data?:ImuWindow;gyro?:boolean}){
  const unit=gyro?'°/s':'g',digits=gyro?3:4;
  return <div className={s.sensor}>
    <div className={s.row}><h4>{gyro?'陀螺仪':'加速度计'} · {unit}</h4>
      {data&&<small>{data.count} <span>个样本</span> · {data.duration_ms} ms</small>}
    </div>
    {!data?<p>暂无新样本</p>:<div className={s.scroll}><table>
      <thead><tr><th>轴</th><th>当前值</th><th>均值</th><th>标准差</th><th>最小值</th><th>最大值</th></tr></thead>
      <tbody>{axes.map((axis,i)=><tr key={axis}><th>{axis}</th>
        {[data.latest,data.mean,data.stddev,data.min,data.max].map((v,j)=><td key={j}>{value(v[i],digits)}</td>)}
      </tr>)}</tbody>
    </table></div>}
  </div>;
}

type Recordings=Partial<Record<number,ImuWindow>>;
function summarize(recorded:Recordings,i:number){
  const positive=recorded[i*2]?.mean[i],negative=recorded[i*2+1]?.mean[i];
  return {axis:axes[i],positive,negative,...axisResult(positive,negative)};
}

export function ImuPanel({device,status}:{device:Device;status?:Status}){
  const {available,error}=useSignalWatch(device.accelerometer||device.gyro,status);
  const stream=available&&!error?status?.signal_preview:undefined;
  const accel=useLive(stream?.accel),angular=useLive(stream?.angular);
  const {state,face}=assess(accel,angular);
  const [recorded,setRecorded]=useState<Recordings>({});
  const [copied,setCopied]=useState<'success'|'failed'>();
  const count=Object.keys(recorded).length;
  const results=axes.map((_,i)=>summarize(recorded,i));
  const stable=state!=='waiting'&&state!=='moving';
  const warning=stable&&state!=='normal';
  const g=accel?.norm_mean;
  async function copy(){
    const samples=Object.fromEntries(Object.entries(recorded).map(([i,row])=>[faces[Number(i)],row]));
    const report={format:'ms-imu-v1',device:device.name,at:new Date().toISOString(),state,accel_g:accel,gyro_dps:angular,faces_g:samples,axes:results};
    try{await navigator.clipboard.writeText(JSON.stringify(report,null,2));setCopied('success')}
    catch{setCopied('failed')}
  }
  if(!device.gyro&&!device.accelerometer)return <p role="status" className={lab.card}>当前接口未提供 IMU 数据，请检查手柄模式或切换设备输入。</p>;
  return <div className={s.panel}>
    <section className={lab.card}>
      <div className={s.row}>
        <h3>IMU 分析</h3>
        <div className={s.buttons}>
          {copied&&<small role="status">{copied==='success'?'已复制':'无法复制，请检查剪贴板权限。'}</small>}
          <button type="button" className="secondary-btn" disabled={!accel&&!angular&&!count} onClick={()=>void copy()}>复制分析报告</button>
        </div>
      </div>
      {!available?<p role="status">点击「开始观察输入」读取传感器，无需开启映射。</p>:
        error?<p role="status">暂时无法读取波形，正在重新连接。</p>:!device.accelerometer?<p>当前接口没有加速度计，只显示陀螺仪数据。</p>:
        !accel?<p role="status">未收到新的加速度样本，请检查接口、连接和主程序版本。</p>:null}
      {device.accelerometer&&<>
        <div className={s.summary} data-warn={warning}>
          <div><small>三轴合成均值</small><strong>{value(g)} <em>g</em></strong>
            <span className={s.verdict} role="status">{labels[state]}</span></div>
          <div className={s.gauge}>
            <div className={s.row}><span>相对 1 g 偏差</span><b>{g==null?'—':deviation(g)}</b></div>
            <div className={s.track}><i/>{g!=null&&<b style={{left:Math.min(100,Math.max(0,(g-0.5)*100))+'%'}}/>}</div>
            <div className={s.row}><small>0.5 g</small><small>1.0 g</small><small>1.5 g</small></div>
          </div>
          <div className={s.stats}>
            <span>当前合成值</span><b>{value(accel&&Math.hypot(...accel.latest))} g</b>
            <span>合成标准差</span><b>{value(accel?.norm_stddev)} g</b>
            <span>平均加速度</span><b>{value(g==null?undefined:g*9.80665,3)} m/s²</b>
          </div>
        </div>
        <p>将手柄静置约 2 秒。任意朝向的合成值应接近 1 g，单轴读数取决于倾角。绿色区间 0.95–1.05 g 仅供初筛。</p>
        {warning&&<p className={s.warn}>{state==='zero'?'请确认传感器是否持续输出零值，或当前接口是否已去除重力。':'请更换朝向重复检查，再用六面测试区分比例误差和零偏。'}</p>}
      </>}
      {device.accelerometer&&<Sensor data={accel}/>}
      {device.gyro&&<Sensor data={angular} gyro/>}
      <p>最近约 1.5 秒的输入样本，保留重力分量，在 MS 校准和滤波前统计。静置时陀螺仪各轴均值应接近 0 °/s。</p>
    </section>
    {device.accelerometer&&<section className={lab.card}>
      <div className={s.row}>
        <h3>加速度计六面测试 <small>{count} / 6</small></h3>
        <div className={s.buttons}>
          <button type="button" className="ghost-btn" disabled={!count} onClick={()=>{setRecorded({});setCopied(undefined)}}>清空记录</button>
          <button type="button" className="primary-btn" disabled={face==null||!accel} onClick={()=>{
            if(face!=null&&accel){setRecorded({...recorded,[face]:accel});setCopied(undefined)}
          }}>记录当前面</button>
        </div>
      </div>
      <p>依次让正面、背面、左右侧和前后端朝上，尽量摆正并静置。自动识别与竖直方向相差 10° 以内的轴。重复记录同一面会覆盖旧值。</p>
      <div className={s.faces}>{faces.map((name,i)=><div key={name} data-active={face===i} data-done={!!recorded[i]}>
        <b>{name}</b><span>{recorded[i]?value(recorded[i]?.mean[Math.floor(i/2)])+' g':'—'}</span>
      </div>)}</div>
      <p role="status">{face!=null?<><b>{faces[face]}</b> · {recorded[face]?'已记录，可重新测量':'已对齐，可以记录'}</>:
        stable&&state!=='zero'?'请调整角度，让一个轴接近竖直。':'请保持静止，等待识别当前面。'}</p>
      <div className={s.scroll}><table>
        <thead><tr><th>轴</th><th>正向均值</th><th>负向均值</th><th>比例系数</th><th>比例偏差</th><th>零偏</th></tr></thead>
        <tbody>{results.map(({axis,positive,negative,gain,bias})=><tr key={axis}>
          <th>{axis}</th><td>{value(positive)} g</td><td>{value(negative)} g</td><td>{value(gain)}</td>
          <td className={gain!=null&&Math.abs(gain-1)>0.05?s.warn:undefined}>{gain==null?'—':deviation(gain)}</td><td>{value(bias)} g</td>
        </tr>)}</tbody>
      </table></div>
      <p>每轴采齐正负两面即可估算。比例系数为两次读数之差的一半，零偏为两次读数的平均值。此测试只检查 ±1 g 附近的响应，无法确定最大量程或饱和点。</p>
      <small>记录仅在当前页面和连接期间保留，不修改手柄校准。</small>
    </section>}
  </div>;
}
