import type {Status} from '../types';

export type Point={time:number;poll?:number;input?:number;gyro?:number;output?:number;queue:number;processing:number;jitter?:number;interval?:number};
export type Metric=Exclude<keyof Point,'time'>;

export function sample(s:Status):Point|null {
  const stats=s.stats,w=stats.performance_window;
  if(!w || !['observing','running'].includes(s.state))return null;
  const quality=stats.gyro_quality;
  return {time:w.elapsed_ms,poll:w.poll_hz,input:w.events_hz,
    output:s.emitting?w.output_hz:undefined,gyro:s.device?.gyro?stats.gyro_hz:undefined,
    processing:stats.process_p99_us,queue:stats.queue_p99_us,
    interval:quality?.interval_us??undefined,jitter:quality?.jitter_us??undefined};
}

export function history(points:Point[],next:Point) {
  const prev=points.at(-1);
  if(prev?.time===next.time)return points;
  if(prev && prev.time>next.time)return [next];
  return [...points.filter(p=>next.time-p.time<60000),next];
}

export function concerns(s:Status) {
  const issues:string[]=[];
  const stats=s.stats;
  if(s.light_error)issues.push('手柄灯光写入失败，请检查连接或恢复默认灯光。');
  if(s.visibility?.error)issues.push('实体手柄可见性设置异常，请在输出与隐藏中检查 HidHide。');
  if(s.emitting&&s.output_gamepad&&!s.output_gamepad.connected)issues.push('虚拟手柄未连接，请检查输出驱动。');
  if(s.reload_error)issues.push('配置重载失败，当前运行的设置可能未更新。');
  if(s.feedback?.haptics?.error)issues.push('触觉反馈异常，请检查反馈模式和手柄连接。');
  if(stats.stale_events||stats.capture?.stale_resyncs)issues.push('本次运行出现过输入积压，请检查输入诊断中的事件等待时间。');
  if(stats.capture?.output_stalls||stats.output?.interruptions)issues.push('本次运行出现过输出中断，请检查输出队列和驱动状态。');
  if(stats.gyro_quality?.invalid)issues.push('最近一秒检测到无效体感数据，请检查连接或前往手柄实验室。');
  return issues;
}
