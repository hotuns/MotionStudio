import {newLayer} from '../layers';
import {changeRows} from './LayerChanges';
import {useMemo} from 'react';
import {useContext,useState} from 'react';
import type {Profile,Status} from '../types';
import {actionUsers,invalidLayer} from '../layers';
import {Dialog} from './Controls';
import {LayerPanel} from './LayerPanel';
import {PadInputCaptureContext} from './PadInputPicker';
import {StudioIcon} from './StudioIcon';
import styles from './LayerToolbar.module.css';

type Props={onBind:(id:string,name:string)=>void;profile:Profile;profileId:string;selected:string;onSelect:(id:string)=>void;onUpdate:(change:(profile:Profile)=>void)=>void;blocked:boolean;status?:Status};
export function LayerToolbar(props:Props) {
  const {profile,profileId,selected,onSelect,blocked,status}=props;
  const [creating,setCreating]=useState(false);
  const counts=useMemo(()=>profile.layers?.map(l=>changeRows(profile,l,s=>s).length),[profile]);
  const [managing,setManaging]=useState(false);
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const active=status?.profile_id===profileId&&status.emitting;
  const hasLayers=!!profile.layers?.length;
  return <div className={styles.tools}>
    <label className={styles.selector} title="选择要编辑的层。运行时由各层的触发条件决定是否启用。">
      <span>编辑层</span>
      <select aria-label="正在编辑的配置层" data-layer-selector value={selected} disabled={blocked||recording} onChange={event=>{
        if(event.target.value==='__create__'){setCreating(true);setManaging(true);}
        else if(event.target.selectedOptions[0]?.hasAttribute('data-manage')) setManaging(true);
        else onSelect(event.target.value);
      }}>
        <option value="">基础层</option>
        {(profile.layers??[]).map((layer,i)=><option key={layer.id} value={layer.id} translate="no">{layer.name} · {counts?.[i]}</option>)}
        {(profile.layers?.length??0)<8&&<option value="__create__">＋ 新建配置层</option>}
        <option data-manage value="__manage_layers__">管理配置层…</option>
      </select>
    </label>
    <button type="button" className={styles.manage} title="管理配置层" aria-label="管理配置层" disabled={blocked||recording} onClick={()=>setManaging(true)}><StudioIcon name="settings" size={16}/></button>
    {active&&hasLayers&&<span className={styles.active} role="status">运行：{status.active_layers?.length?<span translate="no" title={status.active_layers.join(' → ')}>{status.active_layers.map((name,i)=><span key={i}>{i>0?' → ':''}{name}</span>)}</span>:'基础层'}</span>}
    {managing&&<LayerManager {...props} creating={creating} onClose={()=>{setManaging(false);setCreating(false);}}/>}
  </div>;
}

// Keep incomplete triggers, id assignment and restore/delete operations local until Done.
function LayerManager({creating,onBind,profile,profileId,selected,onSelect,onUpdate,status,blocked,onClose}:Props&{creating:boolean;onClose:()=>void}) {
  const [draft,setDraft]=useState(()=>{const p=structuredClone(profile);if(creating)(p.layers??=[]).push(newLayer());return p;});
  const [current,setCurrent]=useState(creating?draft.layers!.at(-1)!.id:selected);
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const invalid=draft.layers?.find(layer=>invalidLayer(draft,layer));
  function finish(bind=false){
    if(invalid||blocked||recording)return;
    onUpdate(p=>{
      p.layers=draft.layers;
      p.layer_reset_input=draft.layer_reset_input;
      draft.actions.forEach((action,i)=>{if(action.id&&p.actions[i]&&actionUsers(draft,action).length)p.actions[i].id=action.id;});
    });
    const layer=draft.layers?.find(l=>l.id===current);
    if(bind&&layer)onBind(layer.id,layer.name);
    else onSelect(current);
    onClose();
  }
  return <Dialog title={creating?"新建配置层":"管理配置层"} className={creating?undefined:styles.dialog} onClose={onClose}
    description={creating?"新层继承基础层。可以先绑定按键，也可以稍后在添加动作中设置。":"选择层查看修改。完成后可在配置编辑里调整这一层，运行时由触发条件控制。"}
    actions={<>
      {invalid&&<button type="button" className="ghost-btn" onClick={()=>setCurrent(invalid.id)}>请补全层名称和触发条件</button>}
      <button type="button" className="secondary-btn" onClick={onClose}>取消</button>
      {current&&<button type="button" className="secondary-btn" disabled={!!invalid||blocked||recording} onClick={()=>finish(true)}>在基础层绑定按键</button>}
      <button type="button" className="primary-btn" disabled={!!invalid||blocked||recording} onClick={()=>finish()}>完成</button>
    </>}>
    {creating?<label className={styles.field}>配置层名称<input autoFocus onFocus={e=>e.target.select()} maxLength={60}
      value={draft.layers!.at(-1)!.name} onChange={e=>{const name=e.target.value;setDraft(prev=>{const next=structuredClone(prev);next.layers!.at(-1)!.name=name;return next;});}}/></label>:
    <LayerPanel profile={draft} selected={current} onSelect={setCurrent}
      onUpdate={change=>setDraft(prev=>{const next=structuredClone(prev);change(next);return next;})}
      blocked={blocked} status={status?.profile_id===profileId?status:undefined}/>}
  </Dialog>;
}
