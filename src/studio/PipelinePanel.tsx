import {useEffect,useState} from 'react';
import type {PipelineWindow,StageTiming,Status} from '../types';
import lab from './ControllerLab.module.css';
import s from './PipelinePanel.module.css';

const stages = [
  ['input','输入轮询'],
  ['mapping','映射计算'],
  ['output','输出提交'],
] as const;
type Stage = typeof stages[number][0];
type Point = {at:number; window:PipelineWindow};
const limit = 30;
const decimal = (value:number|undefined)=>value===undefined?'—':value.toFixed(1);

function jitter(row?:StageTiming|null){
  const i=row?.intervals;
  return i && i.count>=2 ? i.jitter_us : undefined;
}

function History({history,stage,scale}:{history:Point[];stage:Stage;scale:number}){
  const end=history.at(-1)?.at??0;
  const points=history.map(({at,window})=>{
    const value=jitter(window[stage]);
    if(value===undefined)return null;
    return {at,x:294-(end-at)*.0096,y:54-48*value/scale};
  });
  return <svg className={s.chart} viewBox="0 0 300 60" aria-hidden="true">
    <path className={s.grid} d="M6 6H294 M6 30H294 M6 54H294"/>
    {points.map((p,index)=>{
      if(!p)return null;
      const prev=points[index-1];
      return <g key={p.at}>
        {prev&&p.at-prev.at<1600&&<line x1={prev.x} y1={prev.y} x2={p.x} y2={p.y}/>}
        <circle cx={p.x} cy={p.y} r={index===points.length-1?3:1.6}/>
      </g>;
    })}
  </svg>;
}

export function PipelinePanel({status}:{status?:Status}){
  const current=status?.stats.performance_window;
  const window=current?.pipeline;
  const at=current?.elapsed_ms;
  const [history,setHistory]=useState<Point[]>([]);
  const [frozen,freeze]=useState<Point[]>();
  useEffect(()=>{
    if(!window || at===undefined){
      setHistory([]);
      freeze(undefined);
      return;
    }
    setHistory(previous=>{
      const last=previous.at(-1);
      if(last?.at===at)return previous;
      const recent=previous.filter(p=>p.at<at&&at-p.at<=limit*1000);
      return [...recent,{at,window}];
    });
  },[at,window]);
  const data=frozen??history;
  const sample=data.at(-1)?.window;
  const scale=Math.max(1,...data.flatMap(p=>stages.map(([stage])=>Math.ceil(jitter(p.window[stage])??0))));
  return <section className={s.panel}>
    <header className={s.head}>
      <div>
        <h3>频率与间隔抖动</h3>
        <p>{!status?'开始观察可查看输入轮询。启动映射后可同时查看三段数据。'
          : !sample?current&&!window?'等待引擎提供三段统计，请确认已更新主程序。':'正在采集第一个统计窗口…'
          : !status.emitting?'观察模式只统计输入轮询。请启动映射以查看计算和输出。'
          :'每秒更新一次。三个阶段按各自的实际执行时间统计。'}</p>
      </div>
      <button type="button" className="secondary-btn" disabled={!sample} aria-pressed={!!frozen}
        onClick={()=>freeze(frozen?undefined:history)}>{frozen?'恢复实时显示':'冻结读数'}</button>
    </header>
    <div className={s.cards}>
      {stages.map(([stage,label])=>{
        const row=sample?.[stage];
        const intervals=row?.intervals;
        const incomplete=stage==='output'&&!!sample?.dropped_output_records;
        return <article key={stage} className={lab.card+' '+s.stage} data-stage={stage}>
          <div className={s.title}><h4>{label}</h4>
            {row&&<span>目标 <b translate="no">{row.target_hz} Hz</b></span>}
          </div>
          <div className={s.rate}><strong translate="no">{decimal(row?.hz)}</strong> Hz</div>
          {row?<><dl>
            <div><dt>平均间隔</dt><dd translate="no">{decimal(intervals?.mean_us)} µs</dd></div>
            <div><dt>间隔抖动 σ</dt><dd translate="no">{decimal(jitter(row))} µs</dd></div>
            <div><dt>最短间隔</dt><dd translate="no">{decimal(intervals?.min_us)} µs</dd></div>
            <div><dt>最长间隔</dt><dd translate="no">{decimal(intervals?.max_us)} µs</dd></div>
            <div><dt>窗口内次数</dt><dd translate="no">{row.samples}</dd></div>
          </dl>
          <div className={s.caption}><span>抖动趋势</span><span translate="no">0 – {scale} µs</span></div>
          <History history={data} stage={stage} scale={scale}/>
          </>:incomplete?<p className={s.warning} role="status">输出诊断记录不完整，本次不计算。缺少记录数 <b translate="no">{sample?.dropped_output_records}</b></p>
          :<p>{!status?'等待开始':stage!=='input'&&!status.emitting?'映射未启用':sample?'测量暂停':'等待采样'}</p>}
        </article>;
      })}
    </div>
    <footer className={s.notes}>
      {sample&&<div className={s.caption}><span>统计窗口 <b translate="no">{sample.duration_ms} ms</b></span>
        <span>最近 30 秒 · 三张图共用纵轴</span></div>}
      <p>间隔抖动为相邻间隔的标准差，越小越均匀。至少需要两个间隔。短时间内连续补算也会产生抖动。</p>
      <p>输入统计 MS 完成的轮询，包含空轮询。计算统计实际执行的映射步数。输出统计成功提交的周期，包含重复状态。手柄硬件回报率和游戏读取频率需要另行测量。</p>
    </footer>
  </section>;
}
