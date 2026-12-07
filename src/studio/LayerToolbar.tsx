import {useContext,useState} from 'react';
import type {Profile,Status} from '../types';
import {actionUsers,invalidLayer} from '../layers';
import {Dialog} from './Controls';
import {LayerPanel} from './LayerPanel';
import {PadInputCaptureContext} from './PadInputPicker';
import {StudioIcon} from './StudioIcon';
import styles from './LayerToolbar.module.css';

type Props={profile:Profile;profileId:string;selected:string;onSelect:(id:string)=>void;onUpdate:(change:(profile:Profile)=>void)=>void;blocked:boolean;status?:Status};
export function LayerToolbar(props:Props) {
  const {profile,profileId,selected,onSelect,blocked,status}=props;
  const [managing,setManaging]=useState(false);
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const active=status?.profile_id===profileId&&status.emitting;
  const hasLayers=!!profile.layers?.length;
  return <div className={styles.tools}>
    <label className={styles.selector} title="选择要编辑的层。运行时由各层的触发条件决定是否启用。">
      <span>编辑层</span>
      <select aria-label="正在编辑的配置层" data-layer-selector value={selected} disabled={blocked||recording} onChange={event=>{
        if(event.target.selectedOptions[0]?.hasAttribute('data-manage')) setManaging(true);
        else onSelect(event.target.value);
      }}>
        <option value="">基础层</option>
        {(profile.layers??[]).map(layer=><option key={layer.id} value={layer.id} translate="no">{layer.name}</option>)}
        <option data-manage value="__manage_layers__">管理配置层…</option>
      </select>
    </label>
    <button type="button" className={styles.manage} title="管理配置层" aria-label="管理配置层" disabled={blocked||recording} onClick={()=>setManaging(true)}><StudioIcon name="settings" size={16}/></button>
    {active&&hasLayers&&<span className={styles.active} role="status">运行：{status.active_layers?.length?<span translate="no">{status.active_layers.join(' + ')}</span>:'基础层'}</span>}
    {managing&&<LayerManager {...props} onClose={()=>setManaging(false)}/>}
  </div>;
}

// Keep incomplete triggers, id assignment and restore/delete operations local until Done.
function LayerManager({profile,profileId,selected,onSelect,onUpdate,status,blocked,onClose}:Props&{onClose:()=>void}) {
  const [draft,setDraft]=useState(()=>structuredClone(profile));
  const [current,setCurrent]=useState(selected);
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const invalid=draft.layers?.find(layer=>invalidLayer(draft,layer));
  function finish(){
    if(invalid||blocked||recording)return;
    onUpdate(p=>{
      p.layers=draft.layers;
      p.layer_reset_input=draft.layer_reset_input;
      draft.actions.forEach((action,i)=>{if(action.id&&p.actions[i]&&actionUsers(draft,action).length)p.actions[i].id=action.id;});
    });
    onSelect(current);
    onClose();
  }
  return <Dialog title="管理配置层" className={styles.dialog} onClose={onClose}
    description="选择层查看修改。完成后可在配置编辑里调整这一层，运行时由触发条件控制。"
    actions={<>
      {invalid&&<button type="button" className="ghost-btn" onClick={()=>setCurrent(invalid.id)}>请补全层名称和触发条件</button>}
      <button type="button" className="secondary-btn" onClick={onClose}>取消</button>
      <button type="button" className="primary-btn" disabled={!!invalid||blocked||recording} onClick={finish}>完成</button>
    </>}>
    <LayerPanel profile={draft} selected={current} onSelect={setCurrent}
      onUpdate={change=>setDraft(prev=>{const next=structuredClone(prev);change(next);return next;})}
      blocked={blocked} status={status?.profile_id===profileId?status:undefined}/>
  </Dialog>;
}
