import {useEffect,useRef,useState} from 'react';
import type {Status} from '../types';
import {controllerInputLabel} from './controller-layout';
import {chordParts,outputLabel} from '../types';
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
  const running=!!status&&status.profile_id===profileId&&status.emitting&&!status.binding_capture&&!status.ui_navigation;
  const entries=running?(status.mapping??[]):[];
  const relevant=entries.filter(row=>row.reason!=='idle');
  const [watch,setWatch]=useState(false);
  const [log,record]=useState<{at:string;name:string;reason:string;input:string;output:string}[]>([]);
  const seen=useRef(new Map<string,string>());
  useEffect(()=>{seen.current.clear();record([])},[profileId,status?.revision]);
  useEffect(()=>{
    if(!watch||!running){seen.current.clear();return}
    const at=new Date().toTimeString().slice(0,8)+'.'+String(Date.now()%1000).padStart(3,'0');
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
  return <details onToggle={e=>setWatch(e.currentTarget.open)} className={styles.panel} data-mapping-status>
    <summary>实时映射状态{running&&<span>{relevant.length}</span>}</summary>
    {!running?<p>当前未启动映射（或正在录键／手柄导航），启动映射后就能看到实时触发状态。</p>:<>
      <p>运行层：<span translate="no">{status.active_layers?.length?status.active_layers.join(' + '):t('基础层')}</span></p>
      <p>这里显示已保存配置的实时触发情况，极短暂的触发可能会一闪而过。</p>
      {relevant.length?<ul>{relevant.map((row,index)=><li key={index}>
        <strong translate="no">{(row.name===row.output&&row.name.startsWith('pad:'))?gamepadControlLabel(row.name.slice(4),status.output_gamepad?.target):row.name}</strong>
        <span>{inputLabel(row.input)} · {t(triggerNames[row.trigger])}{!(row.name===row.output&&row.name.startsWith('pad:'))&&<> → {actionOutputLabel(row.output,status.output_gamepad?.target)}</>}</span>
        <em data-active={row.active||row.latched}>{t(reasons[row.reason]??'未触发')}</em>
      </li>)}</ul>:<p>当前没有触发中的按键动作。</p>}
      <button className="ghost-btn" type="button" onClick={()=>record([])}>清空时间线</button>
      <p>最近 80 条状态变化，时间为界面收到状态的时刻。</p>
      <ul>{log.map((row,i)=><li key={i}>
        <strong translate="no">{row.at}　{row.name}</strong>
        <span>{inputLabel(row.input)} → {actionOutputLabel(row.output,status.output_gamepad?.target)}</span>
        <em>{row.reason==='idle'?'已释放':t(reasons[row.reason]??row.reason)}</em>
      </li>)}</ul>
    </>}
  </details>;
}
