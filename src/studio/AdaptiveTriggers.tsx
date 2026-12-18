import {t} from '../i18n';
import type {AdaptiveTrigger} from '../types';
import {Range} from './Controls';
import {SettingField,SettingSection} from './SettingLayout';
import {defaultEffect,keys,pct,preset,softPoint,zones,type Change,type Travel,type Side} from './trigger-model';
import styles from './TriggerSettings.module.css';
import css from './DualSenseCenter.module.css';

const modes:Record<AdaptiveTrigger['mode'],string>={
  game:'跟随游戏',off:'关闭效果',resistance:'持续阻力',click:'段落感',bow:'拉弓',vibration:'扳机振动',progressive:'渐进阻力',
};
const short=preset('short');
const effects:Record<string,AdaptiveTrigger>={
  '原生自由行程':{...defaultEffect,mode:'off'},
  '轻阻力':{...defaultEffect,mode:'resistance',strength:2},
  '重阻力':{...defaultEffect,mode:'resistance',strength:7},
  '短行程与阻力':short.effect,
  '短行程段落':{...defaultEffect,mode:'click',end:3,strength:5},
  '双阶段扳机':{...defaultEffect,mode:'click',sync:'both',end:8,strength:5},
  '渐进式刹车':{...defaultEffect,mode:'progressive',start:1,strength:8},
  '脉冲振动':{...defaultEffect,mode:'vibration',start:3,frequency:12,strength:3},
};
export const syncModes={manual:'手动位置',soft:'同步轻拉',full:'同步全拉',both:'同步轻拉和全拉'};

export function AdaptiveTriggers({value,side,change}:{value:Travel;side:Side;change:Change}){
  const effect=value.effect;
  const {mode,sync='manual'}=effect;
  const {span,lo,high,from,to,fixedStart,fixedEnd}=zones(value);
  const path='feedback.'+keys(side).effect;
  const active=mode!=='game'&&mode!=='off';
  const label=side==='left'?'L2 左扳机效果':'R2 右扳机效果';
  const set=(patch:Partial<AdaptiveTrigger>)=>{
    const next={...effect,...patch};
    if(next.mode==='click'||next.mode==='bow'){
      if(patch.end!=null)next.start=Math.min(next.start,patch.end-1);
      next.start=Math.max(next.mode==='click'?2:0,Math.min(7,next.start));
      next.end=Math.max(next.start+1,next.end);
    }else if(next.sync==='both')next.sync='soft';
    change({effect:next});
  };
  const quick=Object.keys(effects).find(name=>
    (name!=='短行程与阻力'||(value.min===short.min&&value.max===short.max&&value.digital===short.digital))&&
    Object.entries(effects[name]).every(([k,v])=>effect[k as keyof AdaptiveTrigger]===v));
  function applyFeel(name:string){
    const effect=effects[name];
    if(name==='短行程与阻力'){
      change({min:short.min,max:short.max,digital:short.digital,effect});
    }else change({effect});
  }
  return <>
    <div className={css.feel}>
        <label className="studio-field">快捷手感
          <select value={quick??''} onChange={e=>applyFeel(e.currentTarget.value)}>
            <option value="" disabled>{active?t('自定义手感'):t(modes[mode])}</option>
            {Object.keys(effects).map(name=><option key={name} value={name}>{t(name)}</option>)}
          </select>
        </label>
        <SettingField label={label} path={path}><label className="studio-field">{t(label)}
          <select value={mode} onChange={e=>set({mode:e.currentTarget.value as AdaptiveTrigger['mode']})}>
            {Object.entries(modes).map(([k,name])=><option key={k} value={k}>{t(name)}</option>)}
          </select>
        </label></SettingField>
    </div>
    {quick==='短行程与阻力'&&<p className={styles.note}>同时调整游戏行程和实体阻力，扣到 10% 即达满值。同步时两侧一起调整。</p>}
    {active&&<SettingSection id="adaptive-triggers" title="高级手感设置" defaultOpen summary={t('实际反馈起点 {0}%').replace('{0}',String(from*10))+(span?t('，释放位置 {0}%').replace('{0}',String(to*10)):'')}>
      <div className={css.advanced}>
          <Range label={mode==='vibration'?'扳机振幅':'扳机阻力'} settingPath={path+'.strength'} value={effect.strength}
        min={1} max={8} step={1} onChange={strength=>set({strength:Math.round(strength)})}/>
          <SettingField label="位置同步" path={path+'.sync'}><label className="studio-field">位置同步
            <select value={sync} onChange={e=>set({sync:e.currentTarget.value as AdaptiveTrigger['sync']})}>
              {Object.entries(syncModes).filter(([k])=>span||k!=='both').map(([k,name])=><option key={k} value={k}>{t(name)}</option>)}
            </select>
          </label></SettingField>
          {!fixedStart&&<Range label="阻力起点" settingPath={path+'.start'} value={from*10} min={lo*10} max={high*10} step={10} unit="%" onChange={v=>set({start:Math.round(v/10)})}/>}
          {span&&!fixedEnd&&<Range label="释放位置" settingPath={path+'.end'} value={to*10} min={(from+1)*10} max={80} step={10} unit="%" onChange={v=>set({end:Math.round(v/10)})}/>}
          {mode==='bow'&&<Range label="回弹力度" settingPath={path+'.snap'} value={effect.snap} min={1} max={8} step={1} onChange={snap=>set({snap:Math.round(snap)})}/>}
          {mode==='vibration'&&<Range label="扳机振动频率" settingPath={path+'.frequency'} value={effect.frequency} min={1} max={255} step={1} unit=" Hz" onChange={frequency=>set({frequency:Math.round(frequency)})}/>}
      </div>
      {sync!=='manual'&&<div className={styles.note}>
        {sync!=='full'&&<p>{value.soft<0?'动态轻拉没有固定位置，使用手动起点。':t('轻拉位置 {0}%').replace('{0}',String(pct(softPoint(value))))}</p>}
        {sync!=='soft'&&<p>{value.rule==='no_full'?'仅轻拉模式没有全拉点，使用手动位置。':t('全拉位置 {0}%').replace('{0}',String(pct(value.max)))}</p>}
        反馈位置受硬件档位限制，不改变动作触发位置。
      </div>}
    </SettingSection>}
  </>;
}
