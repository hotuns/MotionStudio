import {useEffect} from 'react';
import type {Profile} from '../types';
import {t} from '../i18n';
import type {PreviewProps} from './TriggerPreview';
import {useLiveDeviceStatus} from './useLiveDeviceStatus';
import {estimate,keys,pct,readSide,sides,softPoint,zones,type Side} from './trigger-model';
import styles from './TriggerSettings.module.css';

function Meter({label,value,marks=[]}:{label:string;value?:number;marks?:number[]}){
  return <div className={styles.meter}>
    <span>{t(label)}</span>
    <div className={styles.track} aria-hidden="true">
      <i style={{width:(value??0)+'%'}}/>
      {marks.map((at,i)=><b key={i} style={{left:Math.min(at,99.7)+'%'}}/>)}
    </div>
    <strong translate="no">{value==null?'—':value+'%'}</strong>
  </div>;
}

export function TravelPanel({profile,preview,side,select,labels,dirty,sony,onSample,feedbackMarks}:{
  feedbackMarks?:Partial<Record<Side,number[]>>;profile:Profile;preview:PreviewProps;side:Side;select:(side:Side)=>void;labels:Record<Side,string>;dirty:boolean;sony:boolean;onSample?:(left?:number,right?:number)=>void;
}){
  const sample=useLiveDeviceStatus(preview.device,preview.status);
  const live=preview.device?sample:undefined;
  const left=live?.axes[4],right=live?.axes[5];
  useEffect(()=>{onSample?.(left,right);},[onSample,left,right]);
  const pad=live?.emitting&&live.output_gamepad?.connected?live.output_preview?.pad:null;
  return <div className={styles.readouts} data-trigger-readouts="">
    {sides.map(s=>{
      const v=readSide(profile,s),raw=live?.axes[s==='left'?4:5];
      const actual=pad?pct(pad[keys(s).effect]/255):undefined;
      const predicted=raw==null?undefined:pct(estimate(raw,v));
      const marks=[pct(v.min),pct(v.max),...feedbackMarks?.[s]??[]];
      if(v.digital)marks.push(pct(v.min+v.point*(v.max-v.min)));
      if(sony&&v.effect.mode!=='game'&&v.effect.mode!=='off'){
        const z=zones(v);
        marks.push(z.from*10);
        if(z.span)marks.push(z.to*10);
      }
      const stage=raw==null?'':raw>=v.max&&v.rule!=='no_full'?'全拉':v.soft>=0&&raw>softPoint(v)?'轻拉':'';
      return <button type="button" key={s} aria-pressed={side===s} className={styles.readout}
        aria-label={labels[s]} onClick={()=>select(s)}>
        <div className={styles.caption}><strong>{labels[s]}</strong>
          <span>{t(stage)}</span></div>
        <Meter label="实际行程" value={raw==null?undefined:pct(Math.min(1,Math.max(0,raw)))} marks={marks}/>
        {(actual==null||dirty||live?.profile_id!==preview.profileId)&&<Meter label="预计输出" value={predicted}/>}
        {actual!=null&&<Meter label="虚拟手柄输出" value={actual}/>}
      </button>;
    })}
  </div>;
}
