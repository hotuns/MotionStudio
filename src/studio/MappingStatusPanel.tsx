import {useEffect,useRef,useState} from 'react';
import type {Status} from '../types';
import {controllerInputLabel} from './controller-layout';
import {chordParts} from '../types';
import {OutputProbe} from './OutputProbe';
import {t} from '../i18n';
import {triggerNames} from './BindingFields';
import {actionOutputLabel,gamepadControlLabel} from './GamepadBindingEditor';
import styles from './MappingStatusPanel.module.css';

const reasons:Record<string,string>={
  idle:'未触发',active:'正在输出',latched:'保持按下',blocked:'需先松手再触发',
  waiting_start:'等待延迟按下',waiting_end:'等待延迟松开',
  waiting_chord:'等待组合键',waiting_long:'等待长按',waiting_double:'等待双击',
  waiting_release:'等待松手',claimed:'已被同键其他动作接管',consumed:'已优先触发组合键',
};
export function MappingStatusPanel({status,profileId}:{status?:Status;profileId?:string}) {
  const inputLabel=(value:string)=>chordParts(value).map(part=>controllerInputLabel(part,'xbox',(status?.device?.touchpads??0)>=2,status?.device)).join(' + ');
  const running=!!status&&status.state==='running'&&status.profile_id===profileId&&status.emitting&&!status.binding_capture&&!status.ui_navigation;
  const fault=status?.profile_id===profileId&&status?.state==='faulted'?status.message:undefined;
  const entries=running?(status.mapping??[]):[];
  const relevant=entries.filter(row=>row.reason!=='idle');
  const [watch,setWatch]=useState(false);
  const [history,setHistory]=useState(false);
  const [log,record]=useState<{at:string;name:string;reason:string;input:string;output:string}[]>([]);
  const [frozen,freeze]=useState<typeof log>();
  const seen=useRef(new Map<string,string>());
  useEffect(()=>{seen.current.clear();record([]);freeze(undefined);setHistory(false)},[profileId,status?.revision,status?.reconnects]);
  useEffect(()=>{
    if(!watch||!running){seen.current.clear();return}
    const now=new Date();
    const at=now.toTimeString().slice(0,8)+'.'+String(now.getMilliseconds()).padStart(3,'0');
    const batch:typeof log=[];
    for(const row of status.mapping??[]){
      const key=JSON.stringify([row.input,row.name,row.trigger,row.output]);
      const previous=seen.current.get(key)??'idle';
      if(row.reason!==previous){
        batch.push({at,name:row.name,reason:row.reason,input:row.input,output:row.output});
        seen.current.set(key,row.reason);
      }
    }
    if(batch.length)record(old=>[...batch,...old].slice(0,80));
  },[status,watch,running]);
  const rows=frozen??log;
  return <details onToggle={e=>{
    setWatch(e.currentTarget.open);
    if(!e.currentTarget.open){setHistory(false);freeze(undefined);}
  }} className={styles.panel} data-mapping-status>
    <summary>实时映射状态{fault&&<span className={styles.fault}>映射异常</span>}{running&&<><span>{t('触发 {0} 项').replace('{0}',String(relevant.length))}</span>
      <span translate="no">{status.active_layers?.length?status.active_layers.join(' + '):t('基础层')}</span></>}</summary>
    {watch&&(fault?<p className={styles.fault} role="status">{fault}</p>:!running?<p>当前未启动映射（或正在录键／手柄导航），启动映射后就能看到实时触发状态。</p>:<>
      <OutputProbe status={status}/>
      {relevant.length?<ul aria-label="正在触发的动作">{relevant.map((row,index)=><li key={index}>
        <strong translate="no">{(row.name===row.output&&row.name.startsWith('pad:'))?gamepadControlLabel(row.name.slice(4),status.output_gamepad?.target):row.name}</strong>
        <span>{inputLabel(row.input)} · {t(triggerNames[row.trigger])}{!(row.name===row.output&&row.name.startsWith('pad:'))&&<> → {actionOutputLabel(row.output,status.output_gamepad?.target)}</>}</span>
        <em data-active={row.active||row.latched}>{t(reasons[row.reason]??'未触发')}</em>
      </li>)}</ul>:<p>当前没有触发中的按键动作。</p>}
      <div className={styles.tools}>
        <button className="ghost-btn" type="button" aria-expanded={history}
          onClick={()=>{setHistory(!history);freeze(undefined);}}>
          {history?'收起时间线':'查看时间线'} <span>{rows.length}</span>
        </button>
        {history&&<>
          <button className="ghost-btn" type="button" aria-pressed={!!frozen} disabled={!rows.length}
            onClick={()=>freeze(frozen?undefined:log)}>{frozen?'继续查看':'暂停查看'}</button>
          <button className="ghost-btn" type="button" disabled={!rows.length} onClick={()=>{record([]);freeze(undefined);}}>清空时间线</button>
        </>}
      </div>
      {history&&<ul className={styles.history} aria-label="映射时间线" title="最近 80 条状态变化，时间为界面收到状态的时刻。">
        {!rows.length&&<li>暂无状态变化</li>}
        {rows.map((row,i)=><li key={i}>
        <strong translate="no"><time>{row.at}</time> {row.name===row.output&&row.name.startsWith('pad:')?gamepadControlLabel(row.name.slice(4),status.output_gamepad?.target):row.name}</strong>
        <span>{inputLabel(row.input)} → {actionOutputLabel(row.output,status.output_gamepad?.target)}</span>
        <em>{row.reason==='idle'?'已释放':t(reasons[row.reason]??row.reason)}</em>
      </li>)}</ul>}
    </>)}
  </details>;
}
