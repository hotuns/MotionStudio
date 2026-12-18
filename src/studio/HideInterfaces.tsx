import {invoke} from '@tauri-apps/api/core';
import {useEffect,useState} from 'react';
import type {controllerHiding} from '../controller-visibility';
import {t} from '../i18n';
import type {Device,Status} from '../types';
import styles from './ConnectionReport.module.css';

type Hiding=ReturnType<typeof controllerHiding>;
type Port={id:string;kind:'xusb'|'game'|'peripheral'|'hid'|'unknown';source:boolean;planned:boolean;selectable:boolean;parent:string|null};
export type InterfacePreview={interfaces:Port[];ambiguous:boolean;stale:boolean};
export type InterfaceOptions={hiding?:Hiding;onInterfaces?:(ids:string[])=>void};

// The status stream is high frequency. Only changes in identity, session or
// saved choices should cause a new Windows device-tree query.
export function useInterfacePreview(device:Device|null|undefined,status:Status|undefined,hiding:Hiding|undefined,checking:boolean) {
  const path=device?.gamepad&&hiding?device.path:'';
  const key=JSON.stringify([path,device?.id,hiding?.target,hiding?.interfaces,status?.device?.path,
    status?.visibility?.active,status?.state,checking]);
  const [result,setResult]=useState<{key:string;data:InterfacePreview|null}>();
  useEffect(()=>{
    if(!path||checking)return;
    let disposed=false;
    setResult(undefined);
    void invoke<InterfacePreview>('preview_hide_interfaces',{path}).then(
      data=>{if(!disposed)setResult({key,data});},
      ()=>{if(!disposed)setResult({key,data:null});},
    );
    return ()=>{disposed=true;};
  },[key,path,checking]);
  return {key,data:result?.key===key?result.data:undefined};
}

function label(port:Port,index:number){
  const names={xusb:'XInput / XUSB',game:t('游戏 HID'),peripheral:t('键盘或鼠标'),hid:t('其他 HID'),unknown:t('未知接口')};
  // Restrict feedback to interface tags in the hardware part, never the instance suffix.
  const tags=port.id.split('\\')[1]?.toUpperCase().split('&').filter(x=>/^(?:MI_|IG_|COL)[0-9A-F]{2}$/.test(x));
  return ['#'+(index+1),names[port.kind],tags?.join(' '),port.source?t('关联起点'):''].filter(Boolean).join(' · ');
}

export function interfaceReport(data:InterfacePreview|null|undefined,hiding:Hiding,status?:Status){
  const visibility=status?.visibility;
  const session=!!(status?.emitting||visibility?.active||visibility?.requested||visibility?.error);
  const verified=status&&visibility?.active&&!visibility.error&&!['waiting','faulted'].includes(status.state);
  const hidden=new Set(verified?visibility.hidden_paths.map(id=>id.toUpperCase()):[]);
  const ports=data?.interfaces??[];
  const mode=session?t('本次映射'):!hiding.enabled?t('映射时不自动隐藏'):hiding.interfaces?.length?t('手动指定'):t('自动匹配');
  const rows=ports.map((port,i)=>{
    const direct=session?hidden.has(port.id.toUpperCase()):hiding.enabled&&port.planned;
    const parent=port.parent&&(session?hidden.has(port.parent.toUpperCase()):hiding.enabled&&ports.some(p=>p.id===port.parent&&p.planned));
    const state=session&&!verified&&(visibility?.requested||visibility?.active||visibility?.error)?t('尚未核验'):
      direct?t(session?'本次已核验':'计划隐藏'):parent?t('父接口在隐藏列表中'):
      t(session?'未纳入本次隐藏':'不自动隐藏');
    return {port,name:label(port,i),direct,state};
  });
  const notes:string[]=[];
  if(data===undefined)notes.push(t('正在检测…'));
  if(data===null)notes.push(t('无法定位接口，请重新检测或在高级设置中选择实体手柄。'));
  if(data?.stale)notes.push(t('原接口已变化，请重新指定或恢复自动匹配。'));
  if(data?.ambiguous)notes.push(t('可能有多个手柄共用接收器或接口归属不明。不会自动整组隐藏，请核对后指定游戏接口。'));
  if(verified&&[...hidden].some(id=>!ports.some(p=>p.id.toUpperCase()===id)))notes.push(t('部分会话规则未匹配到当前接口，请重新检测。'));
  if(rows.some(r=>r.direct)&&rows.some(r=>r.port.kind==='xusb'&&!r.direct))notes.push(t('存在未选择的 XUSB 接口，游戏仍可能读取实体手柄。'));
  const text=[t('设备接口与隐藏')+' · '+mode,...rows.map(r=>r.name+' · '+r.state),...notes].join('\n');
  return {mode,rows,notes,text,session};
}

export function HideInterfaces({report,hiding,onInterfaces,disabled}:{
  report:ReturnType<typeof interfaceReport>;hiding:Hiding;onInterfaces?:(ids:string[])=>void;disabled:boolean;
}){
  const [draft,setDraft]=useState<string[]>();
  const {mode,rows,notes,session}=report;
  const editable=rows.filter(r=>r.port.selectable);
  const locked=disabled||session||!onInterfaces;
  return <div className={styles.interfaces}>
    <header><h4>设备接口与隐藏</h4><span translate="no">{mode}</span></header>
    {rows.map(({port,name,state,direct})=><label key={port.id} className={styles.port}>
      {draft&&<input type="checkbox" checked={draft.includes(port.id)} disabled={locked||!port.selectable||(!draft.includes(port.id)&&draft.length>=8)}
        onChange={e=>setDraft(e.target.checked?[...draft,port.id]:draft.filter(id=>id!==port.id))}/>}
      <span translate="no">{name}</span>
      {!draft&&<span className={direct?styles.included:undefined} translate="no">{state}</span>}
    </label>)}
    {!draft&&notes.map(note=><p key={note} translate="no">{note}</p>)}
    {draft&&<>
      <small>仅勾选属于当前手柄的游戏接口，最多 8 个。保存后在下次映射时生效。</small>
      {rows.some(r=>r.port.kind==='xusb'&&!draft.includes(r.port.id))&&<p>存在未选择的 XUSB 接口，游戏仍可能读取实体手柄。</p>}
      {rows.some(r=>r.port.parent&&draft.includes(r.port.parent)&&!draft.includes(r.port.id))&&<p>选择父接口也可能影响其下的子接口。</p>}
    </>}
    {!session&&<footer>{draft?<>
      <button type="button" className="primary-btn" disabled={locked||!draft.length} onClick={()=>{onInterfaces?.(draft);setDraft(undefined);}}>保存</button>
      <button type="button" className="ghost-btn" onClick={()=>setDraft(undefined)}>取消</button>
    </>:<>
      {!!editable.length&&<button type="button" className="secondary-btn" disabled={locked} onClick={()=>setDraft(editable.filter(r=>r.port.planned).map(r=>r.port.id))}>指定隐藏接口</button>}
      {!!hiding.interfaces?.length&&<button type="button" className="ghost-btn" disabled={locked} onClick={()=>onInterfaces?.([])}>恢复自动匹配</button>}
    </>}</footer>}
  </div>;
}
