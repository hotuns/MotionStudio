import {useContext,useState} from 'react';
import {t} from '../i18n';
import {layerAction,layerTerms} from '../layers';
import {chordParts,inputs,type Action,type Profile,type ProfileLayer} from '../types';
import {inputConflict,triggerNames} from './BindingFields';
import {padChoices} from './binding-choices';
import {controllerInputLabel,type ControllerLayout} from './controller-layout';
import {actionOutputLabel} from './GamepadBindingEditor';
import {OptionPicker} from './OptionPicker';
import {PadInputCaptureContext,PadInputPicker} from './PadInputPicker';
import {StudioIcon} from './StudioIcon';
import styles from './LayerToolbar.module.css';

export type PatchLayer=(apply:(layer:ProfileLayer,profile:Profile)=>void)=>void;
export function conditionSummary(profile:Profile,layer:ProfileLayer,layout:ControllerLayout,split:boolean){
  return layerTerms(layer).map(term=>term.startsWith('action:')
    ?layerAction(profile,term)?.name??t('动作已移除'):controllerInputLabel(term,layout,split))
    .join(layer.input.includes('|')?' '+t('或')+' ':' + ')||t('待添加条件');
}

export function LayerConditions({profile,layer,patch,layout,split}:{
  profile:Profile;layer:ProfileLayer;patch:PatchLayer;layout:ControllerLayout;split:boolean;
}){
  const recording=!!useContext(PadInputCaptureContext)?.recording;
  const parts=layerTerms(layer);
  const [preferAny,setPreferAny]=useState(layer.input.includes('|')||parts.length<2);
  const any=parts.length<2?preferAny:layer.input.includes('|');
  const incompatible=parts.some((item,i)=>parts.slice(i+1).some(other=>inputConflict(item,other)));
  function chooseMatch(or:boolean){
    setPreferAny(or);
    patch(item=>{item.input=parts.join(or?'|':'+');});
  }
  function replace(at:number,value?:string,actionIndex?:number){
    const actionId=actionIndex===undefined?undefined:profile.actions[actionIndex].id??crypto.randomUUID();
    patch((item,base)=>{
      const next=layerTerms(item);
      if(actionIndex!==undefined&&actionId){
        base.actions[actionIndex].id=actionId;
        next[at]='action:'+actionId;
      }else if(value)next[at]=value;
      else next.splice(at,1);
      item.input=next.join(any?'|':'+');
    });
  }
  function padPicker(i:number,term?:string){
    const others=parts.filter((_,j)=>i!==j);
    const blocked=inputs.filter(input=>others.some(other=>any?other===input:inputConflict(input,other)));
    return <PadInputPicker label={term?'手柄输入':'添加手柄输入'} value={term??null} placeholder="添加手柄输入"
      groups={padChoices(undefined,blocked,split,layout)} recordText="监听" onChange={input=>replace(i,input)}/>;
  }
  const actionLabel=(a:Action)=>[a.name,chordParts(a.input).map(k=>controllerInputLabel(k,layout,split)).join(' + ')||t('待绑定手柄'),
    t(triggerNames[a.trigger??'down']),actionOutputLabel(a.output,profile.virtual_gamepad)].join(' · ');
  function actionPicker(i:number,term?:string){
    const chosen=term?layerAction(profile,term):undefined;
    const options=profile.actions.map((a,index)=>({value:String(index),label:actionLabel(a),localize:false as const,
      disabled:!!a.id&&a!==chosen&&parts.includes('action:'+a.id)}));
    return <OptionPicker layout="list" label={term?'游戏动作':'添加游戏动作'} placeholder={term?'动作已移除，请重新选择':'添加游戏动作'}
      value={chosen?String(profile.actions.indexOf(chosen)):null} groups={[{label:'基础层游戏动作',options}]}
      disabled={recording||!options.length} onChange={index=>replace(i,undefined,Number(index))}/>;
  }
  const usesActions=parts.some(part=>part.startsWith('action:'));
  return <section className={styles.conditions}>
    <div className={styles.heading}>
      <h3>触发条件 <small>{parts.length} / 4</small></h3>
      <div className={styles.segments} role="group" aria-label="条件关系">
        <button type="button" disabled={recording} aria-pressed={any} onClick={()=>chooseMatch(true)}>任意满足</button>
        <button type="button" disabled={recording||incompatible} aria-pressed={!any} onClick={()=>chooseMatch(false)}>全部满足</button>
      </div>
    </div>
    {parts.map((term,i)=>{
      const action=term.startsWith('action:');
      return <div className={styles.condition} key={i} data-invalid={action&&!layerAction(profile,term)}>
        <span>{action?'游戏动作':'手柄输入'}</span>
        {action?actionPicker(i,term):padPicker(i,term)}
        <button type="button" className="ghost-btn" disabled={recording} aria-label={t('移除条件 {0}').replace('{0}',String(i+1))} onClick={()=>replace(i)}><StudioIcon name="close" size={14}/></button>
      </div>;
    })}
    {parts.length<4&&<div className={styles.addConditions}>{padPicker(parts.length)}{actionPicker(parts.length)}</div>}
    {!profile.actions.length&&<p>先在基础层添加游戏动作，就能在这里选择。</p>}
    {incompatible&&<p>这些输入无法同时触发，请使用任意满足。</p>}
    {usesActions&&<p>按基础层动作的触发方式判断，改绑后自动跟随。连发期间视为一次持续动作。</p>}
    {parts.length>1&&layer.activation_mode==='toggle'&&<p>{any?'等所有条件都结束后，再次满足任一条件才会切换。':'每次凑齐全部条件时切换一次。'}</p>}
  </section>;
}
