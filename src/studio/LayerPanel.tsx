import {useContext,useMemo,useState} from 'react';
import type {Profile,Status} from '../types';
import {chordParts,outputLabel} from '../types';
import {commandSources,invalidLayer,layerConflicts,layerTerms,newLayer} from '../layers';
import {triggerNames} from './BindingFields';
import {t,useLanguage} from '../i18n';
import {Range} from './Controls';
import {PadInputCaptureContext,PadInputPicker} from './PadInputPicker';
import {padChoices} from './binding-choices';
import {controllerInputLabel} from './controller-layout';
import {useControllerLayout} from './ControllerLayoutPicker';
import {LayerConditions,conditionSummary,type PatchLayer} from './LayerConditions';
import {changeRows,LayerChanges} from './LayerChanges';
import styles from './LayerToolbar.module.css';

const groupNames:Record<string,string>={
  gyro:'体感',gamepad_bindings:'虚拟手柄映射',stick_mouse:'摇杆鼠标',stick_deadzone:'摇杆死区',
  stick_curves:'摇杆响应曲线',stick_zones:'摇杆区域',stick_rebound_ms:'防回弹',input:'手柄输入',
  feedback:'震动与灯光',touchpad:'触摸板',
};
type Props={profile:Profile;selected:string;onSelect:(id:string)=>void;onUpdate:(change:(profile:Profile)=>void)=>void;blocked:boolean;status?:Status};
export function LayerPanel({profile,selected,onSelect,onUpdate,blocked,status}:Props){
  const layers=profile.layers??[],index=layers.findIndex(layer=>layer.id===selected),layer=layers[index];
  const [disabledInput,setDisabledInput]=useState('south');
  const [deleteId,setDeleteId]=useState<string|null>(null);
  const split=(status?.device?.touchpads??0)>=2;
  const layout=useControllerLayout(status?.device);
  const language=useLanguage();
  const capture=useContext(PadInputCaptureContext);
  const recording=!!capture?.recording;
  const inputLabel=useMemo(()=>(value:string)=>chordParts(value).map(k=>controllerInputLabel(k,layout,split)).join(' + '),[layout,split,language]);
  const changes=useMemo(()=>profile.layers?.map(item=>changeRows(profile,item,inputLabel))??[],[profile,inputLabel]);
  const conflicts=useMemo(()=>layerConflicts(profile,selected),[profile,selected]);
  const optionalGroups=[{options:[{value:'',label:'不设置'}]},...padChoices(undefined,[],split,layout)];
  const patch:PatchLayer=change=>onUpdate(next=>{
    const item=next.layers?.find(row=>row.id===selected);
    if(item)change(item,next);
  });
  const selectLayer=(id:string)=>{setDeleteId(null);onSelect(id);};
  const move=(step:number)=>onUpdate(next=>{
    const all=next.layers!,i=all.findIndex(item=>item.id===selected);
    if(i>=0&&all[i+step])[all[i],all[i+step]]=[all[i+step],all[i]];
  });
  const sources=layer?commandSources(profile,layer.id):[];
  const analog=layer&&layerTerms(layer).some(k=>/^(left|right)_(trigger|stick_(up|down|left|right))$/.test(k));
  return <fieldset className={styles.manager} disabled={blocked}>
    <div className={styles.list} role="group" aria-label="管理的配置层">
      {status?.emitting&&<p className={styles.running} role="status">运行：<strong translate="no">{status.active_layers?.join(' + ')||t('基础层')}</strong></p>}
      <button type="button" disabled={recording} aria-pressed={!layer} onClick={()=>selectLayer('')}>
        <strong>基础层</strong><small>查看所有层的修改</small>
      </button>
      {layers.map((item,i)=><button type="button" key={item.id} disabled={recording} aria-pressed={item.id===selected} onClick={()=>selectLayer(item.id)}>
        <span className={styles.layerTitle}><strong translate="no">{item.name||t('新配置层')}</strong>
          <small data-invalid={invalidLayer(profile,item)}>{invalidLayer(profile,item)?t('待补全'):t('{0} 项修改').replace('{0}',String(changes[i].length))}</small>
        </span>
        {!item.input?<small>通过动作启用</small>:<small>{item.activation_mode==='toggle'?'切换':'按住'} · <span translate="no">{conditionSummary(profile,item,layout,split)}</span></small>}
      </button>)}
      <button type="button" className="secondary-btn" disabled={recording||layers.length>=8} onClick={()=>{
        const next=newLayer();
        onUpdate(profile=>{(profile.layers??=[]).push(next);});
        selectLayer(next.id);
      }}>＋ 添加配置层</button>
      <p>{layers.length} / 8</p>
    </div>
    <div key={selected} className={styles.editor}>
      {!layer?<><div className={styles.heading}><h3>全部修改</h3><small>与基础层对比</small></div>
        {!layers.length&&<p className={styles.empty}>添加配置层后，可以按住开镜键降低灵敏度，松开后恢复。只需修改与基础层不同的设置。</p>}
        {layers.map((item,i)=><section key={item.id} className={styles.overview}>
          <div className={styles.heading}>
            <strong translate="no">{item.name||t('新配置层')}</strong>
            <button type="button" className="secondary-btn" disabled={recording} onClick={()=>selectLayer(item.id)}>管理此层</button>
          </div>
          <LayerChanges rows={changes[i]}/>
        </section>)}
        <div className={styles.field}>返回基础层<PadInputPicker label="返回基础层" value={profile.layer_reset_input??''} groups={optionalGroups}
          onChange={input=>onUpdate(profile=>{profile.layer_reset_input=input||null;})}/></div>
        <p>按下后退出所有层，仍按住的触发键要松开再按。这个键原来的映射仍然生效。</p>
      </>:<>
        <div className={styles.fields}>
          <label className={styles.field}>配置层名称<input autoFocus onFocus={e=>e.target.select()} aria-label="配置层名称" value={layer.name} maxLength={60} onChange={event=>{
            const name=event.currentTarget.value;patch(item=>{item.name=name;});
          }}/></label>
        </div>
        {layer.patch&&<section><h3>启用此层的动作</h3>
          {sources.length?sources.map((a,i)=><p key={i}>{inputLabel(a.input)} · {t(triggerNames[a.trigger??'down'])} → <strong translate="no">{a.name}</strong></p>):<p>保存后，在添加动作中选择配置层来绑定按键。</p>}
          <p>多个新层同时启用时，最后启用的层优先。旧层保留原有顺序。</p></section>}
        <details className={styles.section} open={!layer.patch||!!layer.input}>
          <summary>按键与游戏动作条件</summary>
          <label className={styles.field}>层启用方式<select aria-label="层启用方式" value={layer.activation_mode??'hold'} onChange={event=>{
            const mode=event.currentTarget.value as 'hold'|'toggle';patch(item=>{item.activation_mode=mode;});
          }}>
            <option value="hold">条件满足时启用，结束后恢复</option>
            <option value="toggle">满足一次开启，再次满足关闭</option>
          </select></label>
        <LayerConditions profile={profile} layer={layer} patch={patch} layout={layout} split={split}/>
        </details>
        <section>
          <div className={styles.heading}><h3>本层修改 <small>{changes[index].length}</small></h3>
            <small>与基础层对比</small></div>
          <LayerChanges rows={changes[index]} patch={patch}/>
          {Object.hasOwn(layer.settings,'gamepad_bindings')&&<p>此层会整体替换虚拟手柄映射列表。</p>}
        </section>
        <details className={styles.section}>
          <summary>退出条件与触发阈值</summary>
          <div className={styles.field}>关闭此层<PadInputPicker label="关闭此层" value={layer.exit_input??''} groups={optionalGroups}
            onChange={input=>patch(item=>{item.exit_input=input||null;})}/></div>
          {layer.activation_mode==='toggle'&&<p>停止映射、手柄断开或开始录键时，切换层会自动关掉。</p>}
          {analog&&<div className={styles.fields}>
            <Range label="层触发阈值" value={layer.activation_threshold??0.5} min={0.05} max={0.95} step={0.05}
              onChange={value=>patch(item=>{item.activation_threshold=value;item.activation_hysteresis=Math.min(item.activation_hysteresis??0.1,value/2);})}/>
            <Range label="层释放回差" value={layer.activation_hysteresis??0.1} min={0} max={Math.min(0.3,(layer.activation_threshold??0.5)-0.01)} step={0.01}
              onChange={value=>patch(item=>{item.activation_hysteresis=value;})}/>
          </div>}
        </details>
        <details className={styles.section}>
          <summary>优先级与继承</summary>
          {!layer.patch&&<><p>多个配置层同时触发时，排在后面的层说了算。</p>
          <div className={styles.controls}>
            <button type="button" className="secondary-btn" disabled={index===0} onClick={()=>move(-1)}>降低层优先级</button>
            <button type="button" className="secondary-btn" disabled={index===layers.length-1} onClick={()=>move(1)}>提高层优先级</button>
          </div></>}
          {Object.keys(layer.settings).length>0&&<div className={styles.controls}>
            {Object.keys(layer.settings).map(key=><button key={key} type="button" className="ghost-btn"
              onClick={()=>patch(item=>{delete item.settings[key];})}>{t('恢复整组继承 · {0}').replace('{0}',t(groupNames[key]??key))}</button>)}
          </div>}
          {!layer.patch&&<><p>本层重新绑定一个输入时，会覆盖该输入的所有触发方式。删掉本层的映射即可恢复继承。</p>
          <div className={styles.controls}>
            <div className={styles.field}>禁用继承的手柄输入<PadInputPicker label="禁用继承输入" value={disabledInput} groups={padChoices(undefined,[],split,layout)} onChange={setDisabledInput}/></div>
            <button type="button" className="secondary-btn" disabled={recording||layer.disabled_inputs.includes(disabledInput)}
              onClick={()=>patch(item=>{item.disabled_inputs.push(disabledInput);})}>在此层禁用</button>
            {layer.disabled_inputs.map(input=><button type="button" className="ghost-btn" key={input}
              onClick={()=>patch(item=>{item.disabled_inputs=item.disabled_inputs.filter(value=>value!==input);})}>恢复输入：{inputLabel(input)}</button>)}
          </div></>}
        </details>
        {!layer.patch&&<details className={styles.section} data-layer-conflicts>
          <summary>层覆盖预览 · {conflicts.length}</summary>
          <p>下列覆盖在对应层同时启用时生效。同一输入的短按、长按、双击会一起被覆盖。</p>
          {conflicts.length?conflicts.map((item,i)=><div key={i} className={styles.conflict}>
            <strong>{item.kind==='overridden'?'会被高优先级层覆盖':item.kind==='disabled'?'禁用继承':'替换继承'} · <span translate="no">{item.source}</span></strong>
            <span translate="no">{item.action.name} · {inputLabel(item.action.input)} · {t(triggerNames[item.action.trigger??'down'])} → {outputLabel(item.action.output)}</span>
          </div>):<p>此层没有相同输入的动作覆盖。</p>}
        </details>}
        <div className={styles.remove}>
          {sources.length?<small>请先移除引用此层的动作输出。</small>:deleteId===layer.id?<><span>删除此层及其映射？</span>
            <button type="button" className="secondary-btn" onClick={()=>setDeleteId(null)}>取消</button>
            <button type="button" className="danger-btn" disabled={recording} onClick={()=>{
              onUpdate(profile=>{profile.layers=profile.layers?.filter(item=>item.id!==selected);});selectLayer('');
            }}>确认删除</button>
          </>:<button type="button" className="ghost-btn" disabled={recording} onClick={()=>setDeleteId(layer.id)}>删除配置层</button>}
        </div>
      </>}
    </div>
  </fieldset>;
}
