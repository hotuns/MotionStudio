import {useEffect,useState} from 'react';
import type {GamepadTarget,Status,VirtualPadPreview} from '../types';
import {gamepadNames} from './Controls';
import {accessText,axisPercent,buttonText,canInspect,probeMessage,triggerPercent,watchProbe,xinputText,type ProbeResult} from './output-probe';
import styles from './OutputProbe.module.css';

function PadRow({source,pad,target}:{source:string;pad?:VirtualPadPreview|null;target:GamepadTarget}) {
  return <tr>
    <th scope="row">{source}</th>
    <td translate="no">{pad?buttonText(pad,target):'—'}</td>
    <td>{pad?axisPercent(pad.left_x)+' / '+axisPercent(pad.left_y):'—'}</td>
    <td>{pad?axisPercent(pad.right_x)+' / '+axisPercent(pad.right_y):'—'}</td>
    <td>{pad?triggerPercent(pad.left_trigger)+' / '+triggerPercent(pad.right_trigger):'—'}</td>
  </tr>;
}

function LiveProbe({status}:{status:Status}) {
  const {revision,reconnects}=status;
  const {target}=status.output_gamepad!;
  const [sample,setSample]=useState<ProbeResult>('starting');
  const [retry,setRetry]=useState(0);
  useEffect(()=>watchProbe({revision,reconnects,target},setSample,retry>0),[revision,reconnects,target,retry]);
  const frame=typeof sample==='object'?sample:null;
  const result=frame?.reading;
  const accessWarning=result?.access==='open'||result?.access==='off_open'||result?.access==='exempt';
  const slotWarning=result?.xinput==='empty'||result?.xinput==='multiple';
  const warning=sample==='failed'||accessWarning||slotWarning||(result?.problem&&result.problem!=='waiting');
  return <section className={styles.probe} aria-label="虚拟手柄回读">
    <div className={styles.header}>
      <strong translate="no">{gamepadNames[target]}</strong>
      <span data-ok={!!result?.pad}>{result?.pad?'已读到虚拟手柄':sample==='starting'?'检测中…':'尚未读到虚拟手柄'}</span>
      <button type="button" className="ghost-btn" disabled={sample==='starting'} onClick={()=>{setSample('starting');setRetry(n=>n+1);}}>重新检测</button>
    </div>
    <table aria-label="发送与回读对照">
      <thead><tr><th scope="col">来源</th><th scope="col">按键</th><th scope="col">左摇杆 %</th><th scope="col">右摇杆 %</th><th scope="col">扳机 %</th></tr></thead>
      <tbody>
        <PadRow source="MS 发送" target={target} pad={frame&&!result?.problem?frame.sent:status.output_preview?.pad}/>
        <PadRow source="Windows 回读" target={target} pad={result?.pad}/>
      </tbody>
    </table>
    {result&&<div className={styles.checks}>
      <span data-warn={accessWarning}>{accessText[result.access]}</span>
      {result.xinput&&<span data-warn={slotWarning}>{xinputText[result.xinput]}</span>}
    </div>}
    <div role="status" data-warn={!!warning}>{probeMessage(sample)}</div>
    <small>摇杆为 X / Y，扳机为左 / 右。两行采样时间不同，回读无法确认游戏是否收到输入。</small>
  </section>;
}

export function OutputProbe({status}:{status?:Status}) {
  if(!canInspect(status)||!status?.output_gamepad||typeof window==='undefined'||!('__TAURI_INTERNALS__' in window))return null;
  const output=status.output_gamepad;
  if(!output.connected)return <p role="status">虚拟手柄连接异常，请检查输出驱动。</p>;
  if(!output.protected_devices?.length)return <p role="status">无法唯一确认本次虚拟手柄，已跳过读取。</p>;
  const key=JSON.stringify([status.revision,status.reconnects,status.device?.id,output.target,output.protected_devices]);
  return <LiveProbe key={key} status={status}/>;
}
