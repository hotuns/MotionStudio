import {useContext,useState} from 'react';
import type {Profile,Status} from '../types';
import {Dialog} from './Controls';
import {LayerPanel} from './LayerPanel';
import {PadInputCaptureContext} from './PadInputPicker';
import styles from './LayerToolbar.module.css';

export function LayerToolbar({profile,profileId,selected,onSelect,onUpdate,blocked,status}:{profile:Profile;profileId:string;selected:string;onSelect:(id:string)=>void;onUpdate:(change:(profile:Profile)=>void)=>void;blocked:boolean;status?:Status}) {
  const [managing,setManaging]=useState(false);
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const active=status?.profile_id===profileId&&status.emitting;
  const hasLayers=!!profile.layers?.length;
  return <div className={styles.tools}>
    <label className={styles.selector} title="切换当前正在编辑的层；进游戏后由各层自己的按键触发。">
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
    {active&&hasLayers&&<span className={styles.active} role="status">运行：{status.active_layers?.length?<span translate="no">{status.active_layers.join(' + ')}</span>:'基础层'}</span>}
    {managing&&<Dialog title="管理配置层" className={styles.dialog} onClose={()=>setManaging(false)}
      description="配置层会随当前配置一起保存。在这里切换只是方便编辑，游戏里靠按住或切换按键触发。"
      actions={<button type="button" className="primary-btn" disabled={(profile.layers??[]).some(layer=>!layer.name.trim())} onClick={()=>setManaging(false)}>完成</button>}>
      <LayerPanel profile={profile} selected={selected} onSelect={onSelect} onUpdate={onUpdate} blocked={blocked} status={status?.profile_id===profileId?status:undefined}/>
    </Dialog>}
  </div>;
}
