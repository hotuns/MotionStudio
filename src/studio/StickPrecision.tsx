import {memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {save} from '@tauri-apps/plugin-dialog';
import {t} from '../i18n';
import type {GamepadTarget, Status} from '../types';
import panel from './DevicePage.module.css';
import styles from './StickPrecision.module.css';

type Point = [number, number, number];
type XY = [number, number];
type Metrics = {
  samples:number; unique:number; positions:XY; min_step:(number|null)[];
  min:XY|null; max:XY|null; distance:number; max_gap_us:number; histogram:number[];
};
type Report = {
  trace: {
    session:number; right:boolean; target:GamepadTarget; profile:string; emitting:boolean;
    io_rates:{polling_hz:number;output_hz:number}; display_sync:{live:boolean}|null; xinput_slot:number|null;
    elapsed_us:number; duration_ms:number; finished:boolean; interrupted:boolean; dropped:number;
    readback_failed:boolean; reads:number; matches:number; masks:XY|null; points:Point[][];
  };
  stages:Metrics[];
};
type View = {zoom:number; x:number; y:number};
const HOME:View = {zoom:1,x:0,y:0};
const labels = ['实体输入','映射结果','已提交','Xbox 回读'];
const bins = ['1','2–3','4–7','8–15','16–31','32–63','64–127','≥128'];
const empty = ():Point[][] => [[],[],[],[]];
const clamp = (v:number) => Math.max(-1,Math.min(1,v));
const counts = (n:number) => n.toLocaleString();
const factor = 0.455;

// Each marker comes from one observed position. Draw only the appended portion
// until zoom, pan, theme or device pixels change. No resampling or smoothing.
const Scatter = memo(function Scatter({points, size, raw, view, onView, label}:{
  points:Point[]; size:number; raw:boolean; view:View; onView:(v:View)=>void; label:string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{x:number;y:number;from:View}|undefined>(undefined);
  const drawn = useRef(0);
  const [width, setWidth] = useState(0);
  const [color,setColor]=useState('');
  useLayoutEffect(()=>{
    const node=canvas.current!;
    const resize=()=>setWidth(Math.round(node.clientWidth*window.devicePixelRatio));
    const observer=new ResizeObserver(resize);
    const theme=new MutationObserver(()=>setColor(getComputedStyle(node).color));
    theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    setColor(getComputedStyle(node).color);
    observer.observe(node);
    resize();
    return ()=>{observer.disconnect();theme.disconnect();};
  },[]);
  useLayoutEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if (!ctx || !width) return;
    const radius=width*factor*view.zoom;
    const cx=width/2-view.x*radius, cy=width/2-view.y*radius;
    ctx.clearRect(0,0,width,width);
    ctx.strokeStyle='#85918a55';
    ctx.lineWidth=Math.max(1,window.devicePixelRatio*0.85);
    ctx.beginPath();
    ctx.moveTo(0,cy);ctx.lineTo(width,cy);
    ctx.moveTo(cx,0);ctx.lineTo(cx,width);
    ctx.stroke();
    for(const scale of [0.5,1]){
      ctx.beginPath();
      ctx.arc(cx,cy,radius*scale,0,Math.PI*2);
      ctx.stroke();
    }
    drawn.current=0;
  },[width,view,points,color]);
  useLayoutEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if (!ctx || !width) return;
    const radius=width*factor*view.zoom;
    const dot=Math.max(1,Math.round(window.devicePixelRatio*(view.zoom>1?1.7:1.1)));
    ctx.fillStyle=color;
    for(let i=drawn.current;i<size;i++){
      const [,x,y]=points[i];
      const dx=width/2+(x/32768-view.x)*radius;
      const dy=width/2+((raw?y:-y)/32768-view.y)*radius;
      if(dx < -dot || dy < -dot || dx > width+dot || dy > width+dot) continue;
      ctx.fillRect(Math.round(dx-dot/2),Math.round(dy-dot/2),dot,dot);
    }
    drawn.current=size;
  },[points,size,view,width,raw,color]);
  function move(event:PointerEvent<HTMLCanvasElement>,finish=false){
    const start=drag.current;
    if(!start) return;
    const bounds=event.currentTarget.getBoundingClientRect();
    const radius=bounds.width*factor*start.from.zoom;
    const dx=event.clientX-start.x,dy=event.clientY-start.y;
    if(finish) drag.current=undefined;
    if(Math.hypot(dx,dy)<4){
      if(finish) onView({
        zoom:Math.min(64,start.from.zoom*4),
        x:clamp(start.from.x+(event.clientX-bounds.left-bounds.width/2)/radius),
        y:clamp(start.from.y+(event.clientY-bounds.top-bounds.height/2)/radius),
      });
    } else if(start.from.zoom>1){
      onView({...start.from,x:clamp(start.from.x-dx/radius),y:clamp(start.from.y-dy/radius)});
    }
  }
  return <div className={styles.plot} data-zoomed={view.zoom>1}>
    <canvas ref={canvas} width={width} height={width} role="img" aria-label={label}
      onPointerDown={e=>{
        if(e.button!==0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={x:e.clientX,y:e.clientY,from:view};
      }}
      onPointerMove={e=>move(e)} onPointerUp={e=>move(e,true)}
      onLostPointerCapture={()=>{drag.current=undefined;}}/>
    {size<2 && <span>等待摇杆移动</span>}
  </div>;
});

function Stage({index,report,points,view,onView}:{
  index:number; report:Report; points:Point[]; view:View; onView:(v:View)=>void;
}){
  const {trace}=report;
  const m=report.stages[index];
  const changed=Math.max(0,m.samples-1);
  const span=[0,1].map(i=>m.min&&m.max?Math.round((m.max[i]-m.min[i])*100/65535)+'%':'—');
  const failed=index===3&&trace.readback_failed;
  return <section className={styles.stage} data-stage={index}>
    <div className={styles.title}><strong>{t(labels[index])}</strong>
      <b translate="no">{m.samples?counts(m.unique):'—'}</b></div>
    {failed&&!m.samples?<div className={styles.unavailable}>无法回读</div>:<>
    <Scatter points={points} size={points.length} raw={index===0} view={view} onView={onView} label={t(labels[index])}/>
    <dl className={styles.metrics}>
      <div><dt>位置变化</dt><dd>{counts(changed)}</dd></div>
      <div><dt>平均变化率</dt><dd>{trace.elapsed_us&&changed?counts(Math.round(changed*1e6/trace.elapsed_us))+' Hz':'—'}</dd></div>
      <div><dt>平均点距</dt><dd>{changed?(m.distance/changed/32768*100).toFixed(3)+'%':'—'}</dd></div>
      <div><dt>最大变化间隔</dt><dd>{changed?(m.max_gap_us/1000).toFixed(2)+' ms':'—'}</dd></div>
      <div><dt>不同位置 X / Y</dt><dd>{m.positions.map(counts).join(' / ')}</dd></div>
      <div><dt>最小步进 X / Y</dt><dd>{m.min_step.map(v=>v??'—').join(' / ')}</dd></div>
      <div><dt>覆盖行程 X / Y</dt><dd>{span.join(' / ')}</dd></div>
    </dl>
    <div className={styles.bins} aria-label="相邻点距分布">
      {m.histogram.map((n,i)=><span key={i} title={bins[i]+' · '+counts(n)}>
        <i style={{height:changed?(100*n/changed)+'%':0}}/>
      </span>)}
    </div>
    <div className={styles.scale}>{['1','2','4','8','16','32','64','≥128'].map(v=><span key={v}>{v}</span>)}</div>
    </>}
    {failed&&<p className={styles.warn}>未能读取本次虚拟 Xbox 的状态，无法确认驱动输出。</p>}
  </section>;
}

const setCapture=(session:number,active:boolean,revision=0,right=false)=>
  invoke('set_stick_precision',{session,active,revision,right});

export function StickPrecision({status,busy}:{status?:Status;busy:boolean}){
  const [right,setRight]=useState(true);
  const [report,setReport]=useState<Report>();
  const [running,setRunning]=useState<number>();
  const [error,setError]=useState('');
  const [view,setView]=useState<View>(HOME);
  const rows=useRef<Point[][]>([[],[],[],[]]);
  const current=useRef(0);
  const trace=report?.trace;
  const available=!!status && ['running','observing'].includes(status.state)
    && !status.binding_capture && !status.ui_navigation && !status.curve_probe && !status.haptic_probe;
  const xbox=trace?.emitting && trace.target==='xbox_360';
  const streams=trace?.target==='none'?1:!trace?.emitting?2:xbox?4:3;

  useEffect(()=>()=>{
    if(current.current) void setCapture(current.current,false).catch(()=>{});
    current.current=0;
  },[]);
  useEffect(()=>{
    if(!running) return;
    let disposed=false;
    let timer=0;
    const started=performance.now();
    async function read(){
      try{
        const next=await invoke<Report|null>('read_stick_precision',{
          session:running,offsets:rows.current.map(r=>r.length),
        });
        if(disposed||current.current!==running) return;
        if(next){
          next.trace.points.forEach((chunk,i)=>rows.current[i].push(...chunk));
          setReport(next);
          if(next.trace.finished&&next.stages.every((stage,i)=>rows.current[i].length===stage.samples)){
            current.current=0;
            setRunning(undefined);
            return;
          }
        }
        if(performance.now()-started>15000) throw Error(t('采样已超时，请重新测量。'));
        timer=window.setTimeout(read,next?.trace.finished?10:125);
      }catch(reason){
        if(disposed||current.current!==running) return;
        void setCapture(running!,false).catch(()=>{});
        current.current=0;
        setRunning(undefined);
        setError(String(reason));
      }
    }
    void read();
    return ()=>{disposed=true;window.clearTimeout(timer);};
  },[running]);

  async function start(){
    if(!available||current.current) return;
    const id=Date.now();
    current.current=id;
    rows.current=empty();
    setReport(undefined);setError('');setView(HOME);setRunning(id);
    try{
      await setCapture(id,true,status.revision,right);
      if(current.current!==id) void setCapture(id,false).catch(()=>{});
    }catch(reason){
      if(current.current===id){current.current=0;setRunning(undefined);setError(String(reason));}
    }
  }
  function end(){
    if(current.current) void setCapture(current.current,false).catch(reason=>setError(String(reason)));
  }
  async function download(){
    if(!trace?.finished) return;
    try{
      const path=await save({title:t('导出摇杆采样'),defaultPath:'motion-studio-stick-'+(trace.right?'right':'left')+'.json',filters:[{name:'JSON',extensions:['json']}]});
      if(path) await invoke('export_stick_precision',{session:trace.session,path});
    }catch(reason){setError(String(reason));}
  }
  const percent=trace?Math.min(100,trace.elapsed_us/(10*trace.duration_ms)):0;
  return <details className={panel.details} onToggle={e=>{if(!e.currentTarget.open)end();}}>
    <summary className={panel.foldHeading}><strong>摇杆精度诊断</strong><span>轨迹点密度 · 步进 · Xbox 回读</span></summary>
    <div className={styles.body}>
      <div className={styles.row}>
        <div className={panel.viewModes}>
          {[false,true].map(r=><button key={String(r)} type="button" disabled={!!running}
            aria-pressed={right===r} onClick={()=>{
              if(r!==right){setRight(r);setReport(undefined);setError('');}
            }}>{r?'右摇杆':'左摇杆'}</button>)}
        </div>
        {running?<button type="button" className="secondary-btn" onClick={end}>提前结束</button>:
          <button type="button" className="primary-btn" disabled={!available||busy} onClick={()=>void start()}>
            {report?'重新采样 · 10 秒':'开始采样 · 10 秒'}
          </button>}
        {trace?.finished&&!running&&<button type="button" className="secondary-btn" onClick={()=>void download()}>导出摇杆采样</button>}
        <span className={styles.info}>{running?'正在采样':trace?.interrupted?'测量已中断':trace?.finished?'采样完成':''}
          {trace&&<b translate="no"> · {(trace.elapsed_us/1e6).toFixed(1)} s</b>}</span>
      </div>
      {running&&<progress className={styles.progress} value={percent} max={100}/>}
      <p className={styles.hint}>{!available?'请先开始观察输入或启动映射。':'缓慢匀速绕外圈一周，再沿水平和垂直方向各推满一次。测量时请保持手柄姿态稳定。'}</p>
      {!running&&!trace&&<p className={styles.hint}>观察模式可查看实体输入与配置预览。要比较虚拟手柄实际回读，请使用 Xbox 直通并启动映射。</p>}
      {error&&<p className={styles.warn} role="alert">{error}</p>}
      {report&&trace&&<>
        <div className={styles.row}>
          <strong>{trace.right?'右摇杆':'左摇杆'} · <span translate="no">{trace.profile}</span></strong>
          <span className={styles.info}>摇杆输入后端 <b>{trace.xinput_slot==null?'SDL':'XInput #'+(trace.xinput_slot+1)}</b></span>
          <span className={styles.info}>轮询设置 <b>{trace.io_rates.polling_hz} Hz</b></span>
          {trace.emitting&&<span className={styles.info}>输出设置 <b>{trace.display_sync?.live?'跟随显示刷新':(trace.io_rates.output_hz||trace.io_rates.polling_hz)+' Hz'}</b></span>}
          <div className={panel.viewModes} aria-label="同步放大轨迹">
            {[1,4,16,64].map(zoom=><button type="button" key={zoom} aria-pressed={view.zoom===zoom}
              onClick={()=>setView(zoom===1?HOME:{...view,zoom})}>{zoom}×</button>)}
          </div>
        </div>
        <p className={styles.hint}>每张图右上角为不同坐标数。对比同一段轨迹，查看采样点从哪一步开始变稀。</p>
        <div className={styles.grid} data-streams={streams}>
          {report.stages.slice(0,streams).map((_,i)=><Stage key={i} index={i}
            report={report} points={rows.current[i]} view={view} onView={setView}/>)}
        </div>
        <p className={styles.hint}>点击散点局部放大，拖动平移，所有图同步。柱形图按相邻点距分组，单位为摇杆原始刻度。</p>
        {trace.dropped>0&&<p className={styles.warn}>{t('诊断采样缺失 {0} 点，本次密度对比仅供参考。').replace('{0}',counts(trace.dropped))}</p>}
        {trace.interrupted&&<p className={styles.warn}>设备、配置或映射状态发生变化，已保留中断前的数据。</p>}
        {!trace.emitting&&<p className={styles.hint}>当前为观察模式，没有发送虚拟手柄信号。</p>}
        {trace.target==='none'&&<p className={styles.hint}>当前配置仅输出键鼠，只记录实体摇杆。</p>}
        {trace.emitting&&!xbox&&streams===3&&<p className={styles.hint}>已提交显示编码前的摇杆坐标。驱动回读目前仅支持虚拟 Xbox。</p>}
        {xbox&&<div className={styles.readback}>
          {trace.masks&&<span>Xbox 声明精度 X / Y <b translate="no">{trace.masks.map(n=>n.toString(2).split('1').length-1).join(' / ')} bit</b></span>}
          <span>回读次数 / 提交位置数 <b>{counts(trace.reads)} / {counts(report.stages[2].samples)}</b></span>
          <span>与提交值相符 <b>{counts(trace.matches)}</b></span>
          <p>回读在提交后异步进行，可能跳过中间位置。两轴误差都在 1 个刻度内算相符。回读无法代表游戏实际采样。</p>
          {trace.finished&&!trace.readback_failed&&trace.reads<report.stages[2].samples&&
            <p className={styles.warn}>回读次数少于提交位置数。部分位置没有单独回读，不能据此判定驱动丢点。</p>}
          {trace.finished&&trace.reads>0&&!trace.readback_failed&&<p className={styles.finding}>
            {Math.max(...report.stages[3].positions)>1024
              ?'回读中有单轴超过 1,024 个不同值，已超出 10 位所能表示的位置数。'
              :'本次回读单轴未超过 1,024 个不同值。仅凭这次轨迹，无法判定分辨率低于 10 位。'}
          </p>}
        </div>}
        <details className={styles.notes}>
          <summary>如何判断轨迹密度和步进</summary>
          <p>实体输入是当前输入后端交给 MS 的坐标。用第三方工具对照时，请保持推杆速度一致，并留意工具自己的采样频率。</p>
          <p>每个点代表一个实际观测位置。相同坐标连续出现只画一次，返回经过同一位置会重叠。标题数字是去重后的二维坐标数。</p>
          <p>平均点距以摇杆半径为 100%。相同动作下点距越大，轨迹越稀。平均变化率和最大变化间隔包含停顿时间，不能当作硬件回报率。</p>
          <p>最小步进是相邻不同轴值的最小差。不同位置数受移动速度、行程、曲线和采样频率影响，无法直接推算硬件位数。</p>
          <p>各图比较同一侧摇杆。左右互换、摇杆转鼠标或叠加体感时，映射结果可能与实体轨迹不同。</p>
        </details>
      </>}
    </div>
  </details>;
}
