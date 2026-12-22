import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { MouseTracePoint, PadTracePoint, Status, VirtualPadPreview } from '../types';
import {mouseTrajectory,signedCount as signed} from '../mouse-trajectory';
import styles from './OutputMonitor.module.css';
import {OutputWaveform} from './OutputWaveform';
import {OutputProbe} from './OutputProbe';

const TRACE_MS = 3000;
const MAX_POINTS = 385;
const PLOT_WIDTH = 320;
const PLOT_HEIGHT = 150;
const PAD = 12;

type TracePoint = {sequence:number;time_ms:number};
type Trail<T extends TracePoint> = { points: T[]; firstSequence: number };

function appendTrail<T extends TracePoint>(trail: Trail<T>, incoming: T[]) {
  const next = incoming.at(-1);
  const last = trail.points.at(-1);
  if (!next || next.sequence < trail.firstSequence || (last && next.sequence < last.sequence)) return trail;

  const recent = incoming.filter(point => point.sequence >= trail.firstSequence);
  if (!recent.length) return trail;
  const first = recent[0].sequence;
  const before = last && first <= last.sequence + 1 ? trail.points.filter(point => point.sequence < first) : [];
  const merged = before.concat(recent);
  const start = merged.findIndex(point => point.time_ms >= next.time_ms - TRACE_MS);
  return { ...trail, points: merged.slice(Math.max(0, start - 1)).slice(-MAX_POINTS) };
}

function MousePath({ points }: { points: MouseTracePoint[] }) {
  const {path,start,end,delta}=mouseTrajectory(points,PLOT_WIDTH,PLOT_HEIGHT,PAD);
  return <figure className={styles.trajectory}>
    <div className={styles.plot}>
      <svg viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`} role="img" aria-label="鼠标相对位移轨迹">
        <path className={styles.gridLines} d="M40 0V150 M80 0V150 M120 0V150 M160 0V150 M200 0V150 M240 0V150 M280 0V150 M0 30H320 M0 60H320 M0 90H320 M0 120H320"/>
        {points.length > 1 && <>
          <polyline className={styles.trace} points={path} />
          <circle className={styles.start} cx={start[0]} cy={start[1]} r={3} />
          <circle className={styles.end} cx={end[0]} cy={end[1]} r={4} />
        </>}
      </svg>
      {points.length < 2 && <span className={styles.empty}>等待鼠标位移</span>}
    </div>
    <figcaption className={styles.caption}>
      <span>相对位移（计数）</span>
      <strong>X {signed(delta[0])} · Y {signed(delta[1])}</strong>
    </figcaption>
  </figure>;
}

function StickOutput({ label, x, y }: { label: string; x: number; y: number }) {
  const horizontal = x / (x < 0 ? 32768 : 32767);
  const vertical = y / (y < 0 ? 32768 : 32767);
  return <div className={styles.stick}>
    <svg viewBox="0 0 54 54" role="img" aria-label={label}>
      <circle className={styles.stickRing} cx={27} cy={27} r={24} />
      <path className={styles.gridLines} d="M27 3V51 M3 27H51" />
      <circle className={styles.end} cx={27 + horizontal * 19} cy={27 - vertical * 19} r={4} />
    </svg>
    <div><strong>{label}</strong><span>X {signed(Math.round(horizontal * 100))}% · Y {signed(Math.round(vertical * 100))}%</span></div>
  </div>;
}

function VirtualOutput({ pad }: { pad: VirtualPadPreview }) {
  return <div className={styles.virtualOutput}>
    <h4>虚拟手柄输出</h4>
    <div className={styles.sticks}>
      <StickOutput label="左摇杆" x={pad.left_x} y={pad.left_y} />
      <StickOutput label="右摇杆" x={pad.right_x} y={pad.right_y} />
    </div>
    <p className={styles.caption}>
      <span>LT <strong>{Math.round(pad.left_trigger / 255 * 100)}%</strong></span>
      <span>RT <strong>{Math.round(pad.right_trigger / 255 * 100)}%</strong></span>
    </p>
  </div>;
}

export function useOutputWatch(visible:boolean,revision?:number) {
  useEffect(() => {
    if (!visible || !('__TAURI_INTERNALS__' in window)) return;
    const renew = () => {
      if (!document.hidden) void invoke('engine_action', {action: 'watch_output'}).catch(() => {});
    };
    renew();
    const timer = window.setInterval(renew, 2000);
    document.addEventListener('visibilitychange', renew);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', renew);
    };
  }, [visible, revision]);
}

export function OutputMonitor({ status, visible }: { status?: Status; visible: boolean }) {
  useOutputWatch(visible,status?.revision);
  const preview = status?.output_preview;
  const [trail, setTrail] = useState<Trail<MouseTracePoint>>({points:[],firstSequence:0});
  const [padTrail, setPadTrail] = useState<Trail<PadTracePoint>>({points:[],firstSequence:0});
  const [frozen, setFrozen] = useState<{
    mouse:MouseTracePoint[];pad:PadTracePoint[];mouseTime:number;padTime:number;padState:VirtualPadPreview|null;
  }>();
  useEffect(() => {
    if (visible && preview) {
      setTrail(current=>appendTrail(current,preview.mouse));
      setPadTrail(current=>appendTrail(current,preview.pad_trace??[]));
    }
  }, [preview, visible]);
  if (!visible) return null;

  const mode = preview ? status?.emitting ? '实际输出' : '模拟输出' : '输出已暂停';
  const last = preview?.mouse.at(-1);
  const mouseTime = last ? last.time_ms+(last.age_ms??0) : 0;
  const display = frozen ?? {mouse:trail.points,pad:padTrail.points,mouseTime,
    padTime:preview?.pad_time_ms??0,padState:preview?.pad??null};
  const clear = () => {
    setFrozen(undefined);
    setTrail({points:last?[last]:[],firstSequence:last?last.sequence+1:0});
    const padLast=preview?.pad_trace?.at(-1);
    setPadTrail({points:padLast?[padLast]:[],firstSequence:padLast?padLast.sequence+1:0});
  };

  return <section className={styles.output}>
    <div className={styles.heading}>
      <h3>最终输出波形</h3>
      <span className={styles.badge} data-live={!!preview && !!status?.emitting} role="status">{mode}</span>
    </div>
    {!frozen && <OutputProbe status={status}/>}
    {preview ? <>
      <OutputWaveform mouse={display.mouse} pad={display.pad} mouseTime={display.mouseTime}
        padTime={display.padTime} hasPad={!!display.padState} sampleMs={preview.sample_ms||8}/>
      <div className={styles.footer}>
        <span>{frozen?'已暂停画面，映射继续运行':'保留近 3 秒 · 可暂停查看'}</span>
        <div className={styles.tools}>
          <button type="button" className="ghost-btn" aria-pressed={!!frozen}
            onClick={()=>setFrozen(frozen?undefined:display)}>{frozen?'继续查看':'暂停查看'}</button>
          <button type="button" className="ghost-btn" onClick={clear}>清空记录</button>
        </div>
      </div>
      <p className={styles.explanation}>显示处理后送出的信号，不代表游戏实际视角。观察模式只模拟输出；新参数需应用后才会影响这里。</p>
      <details className={styles.pathDetails}>
        <summary>鼠标轨迹</summary>
        <MousePath points={display.mouse} />
      </details>
      {display.padState && <VirtualOutput pad={display.padState} />}
    </> : <p className="studio-muted">启用输出或开始观察输入后显示轨迹。</p>}
  </section>;
}
