import {useState} from 'react';
import {t} from '../i18n';
import type {Device,FlydigiEffect,Profile,Status} from '../types';
import {TravelPanel} from './TravelPanel';
import {readSide,sides,type Side,type Travel} from './trigger-model';
import {forceModes,forcePresets,forceRange,initialForce,travelPatch,usesSpan} from './flydigi-trigger';
import {syncModes} from './AdaptiveTriggers';
import {Range,Toggle} from './Controls';
import s from './DualSenseCenter.module.css';

type Props={profile:Profile;profileId:string;dirty:boolean;device?:Device|null;status?:Status;observe:()=>void;canObserve:boolean;
  triggers:[FlydigiEffect,FlydigiEffect];preview:boolean;canPreview:boolean;setPreview:(v:boolean)=>void;
  commit:(pair:[FlydigiEffect,FlydigiEffect],travel?:Partial<Travel>,side?:Side)=>void};
export function FlydigiTriggers({profile,profileId,dirty,device,status,observe,canObserve,triggers,preview,canPreview,setPreview,commit}:Props){
  const [side,select]=useState<Side>('left');
  const [linked,link]=useState(false);
  const left=side==='left';
  const value=readSide(profile,side);
  const e=triggers[left?0:1];
  const inactive=e.mode==='off'||e.mode==='game';
  const ds5=profile.virtual_gamepad==='dualsense';
  const {start,end,span,fixedStart,fixedEnd,high}=forceRange(e,value);
  const marks=(i:number)=>{
    const effect=triggers[i];
    if(effect.mode==='off'||effect.mode==='game')return [];
    const z=forceRange(effect,readSide(profile,sides[i]));
    return z.span?[z.start,z.end]:[z.start];
  };
  function apply(next:FlydigiEffect,travel?:Partial<Travel>){
    commit([left||linked?next:triggers[0],!left||linked?{...next}:triggers[1]],travel,linked?undefined:side);
  }
  function patch(p:Partial<FlydigiEffect>){
    const next={...e,...p};
    if(usesSpan(next))next.end=Math.max(next.start+1,next.end||Math.min(100,next.start+20));
    apply(next);
  }
  const quick=Object.keys(forcePresets).find(name=>{
    const preset=forcePresets[name];
    if(preset.mode!==e.mode)return false;
    if(inactive)return true;
    const travel=travelPatch(name);
    return (!travel||Object.entries(travel).every(([k,v])=>value[k as keyof Travel]===v))&&
      Object.entries(preset).every(([k,v])=>e[k as keyof FlydigiEffect]===v);
  });
  function copy(){commit([{...e},{...e}]);}
  return <section className={s.audioBlock+' '+s.editor} data-trigger-page="">
    <div className={s.heading}><h3>自适应扳机</h3>
      <div className={s.triggerTools}>
        <Toggle label="左右同步" value={linked} onChange={v=>{if(v)copy();link(v);}}/>
        <button type="button" className="ghost-btn" disabled={linked} onClick={copy}>{left?'复制到右扳机':'复制到左扳机'}</button>
        <Toggle label="实时预览" disabled={!canPreview} value={preview} onChange={setPreview}/>
      </div>
    </div>
    <TravelPanel profile={profile} preview={{profileId,device,status,canObserve,onObserve:observe}} side={side} select={select}
      labels={{left:t('左扳机'),right:t('右扳机')}} dirty={dirty} sony={false} feedbackMarks={{left:marks(0),right:marks(1)}}/>
    <div className={s.feel}>
      <label className="studio-field">快捷手感<select value={quick??''} onChange={event=>{
        const name=event.target.value;apply({...forcePresets[name]},travelPatch(name));
      }}>
        <option value="" disabled>自定义手感</option>
        {Object.keys(forcePresets).map(name=><option disabled={!ds5&&name==='跟随游戏'} key={name} value={name}>{t(name)}</option>)}
      </select></label>
      <label className="studio-field">{left?'L2 左扳机效果':'R2 右扳机效果'}<select value={e.mode} onChange={event=>{
        const mode=event.target.value as FlydigiEffect['mode'];apply(initialForce(mode,mode==='game'?0:25,mode==='game'?100:50));
      }}>
        {Object.entries(forceModes).map(([key,name])=><option key={key} disabled={key==='game'&&!ds5} value={key}>{t(name)}</option>)}
      </select></label>
    </div>
    {quick==='短行程与阻力'&&<p>同时调整游戏行程和实体阻力，扣到 10% 即达满值。同步时两侧一起调整。</p>}
    {quick==='双阶段扳机'&&<p>同步设置轻拉和全拉位置。按键动作仍在 MS 中配置。</p>}
    {e.mode==='game'&&ds5&&<Range label="游戏扳机强度" value={e.strength} min={1} max={100} step={1} unit="%" onChange={strength=>patch({strength})}/>}
    {!inactive&&<>
      <div className={s.advanced}>
        <label className="studio-field">位置同步<select value={e.sync??'manual'} onChange={event=>patch({sync:event.target.value as FlydigiEffect['sync']})}>
          {Object.entries(syncModes).filter(([key])=>span||key!=='both').map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
        </select></label>
        {e.mode!=='lock'&&<Range label={e.mode==='vibration'?'扳机振幅':'扳机阻力'} min={1} max={100} step={1} unit="%" value={e.strength} onChange={strength=>patch({strength})}/>}
        {!fixedStart&&<Range label="触发位置" min={0} max={high} step={1} unit="%" value={start} onChange={start=>patch({start})}/>}
        {span&&!fixedEnd&&<Range label={e.mode==='progressive'?'最大阻力位置':'释放位置'} min={start+1} max={100} step={1} unit="%" value={end} onChange={end=>patch({end})}/>}
        {e.mode==='bow'&&<Range label="突破增力" min={0} max={100} step={1} unit="%" value={e.snap??50} onChange={snap=>patch({snap})}/>}
        {e.mode==='vibration'&&<Range label="扳机振动频率" min={1} max={255} step={1} unit=" Hz" value={e.frequency??20} onChange={frequency=>patch({frequency})}/>}
      </div>
      {(fixedStart||fixedEnd)&&<p>{t('实际反馈起点 {0}%').replace('{0}',String(start))}{span?' – '+end+'%':''}</p>}
      {(e.sync==='soft'||e.sync==='both')&&value.soft<0&&<p>动态轻拉没有固定位置，使用手动起点。</p>}
      {(e.sync==='full'||e.sync==='both')&&value.rule==='no_full'&&<p>仅轻拉模式没有全拉点，使用手动位置。</p>}
    </>}
  </section>;
}
