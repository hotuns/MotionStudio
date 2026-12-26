import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {setLanguage,useLanguage,t,type Language} from '../i18n';
import {setSmoothingPreset,smoothingPreset,smoothingPresets} from '../motion-presets';
import type {Entry,Gyro} from '../types';
import {actionMapImageUrl,buildActionMapSvg} from './action-map-card';
import s from './Lab.module.css';

type Panel={key:string;entry:Entry;language:Language;revision:number;layers:string[];sony:boolean;steam?:boolean};
export default function QuickPanel({map}:{map:boolean}){
  useLanguage();
  const [data,setData]=useState<Panel>();
  const [url,setUrl]=useState('');
  const [error,fail]=useState('');
  const [draft,setDraft]=useState<Entry>();
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    document.documentElement.dataset.theme='dark';
    let stopped=false,timer=0,known='';
    async function poll(){
      try{
        const next=await invoke<Panel|null>('quick_view',{known});
        if(stopped)return;
        if(!next){await invoke('close_quick');return}
        if(next.key!==known){
          setLanguage(next.language);setData(next);setDraft(structuredClone(next.entry));known=next.key;
          fail('');
        }
      }catch(e){if(!stopped)fail(String(e))}
      if(!stopped)timer=window.setTimeout(poll,180);
    }
    void poll();
    return ()=>{stopped=true;clearTimeout(timer)};
  },[]);
  useEffect(()=>{
    if(!map||!data)return;
    const svg=buildActionMapSvg(data.entry.profile,{layout:data.steam?'steam':data.sony?'ps':'xbox',theme:'dark',
      style:'controller',showOutputs:true,layerName:data.layers.join(' · ')});
    // The Studio image policy allows inline SVG data, but blocks blob URLs.
    setUrl(actionMapImageUrl(svg));
  },[map,data]);
  if(!data||!draft)return <p>{error}</p>;
  if(map)return <main className={s.map}>{url&&<img src={url} alt={t('动作分布图')}/>}<small>Ctrl + Alt + M</small></main>;
  const g=draft.profile.gyro;
  function adjust(fn:(g:Gyro)=>void){
    setDraft(current=>{
      if(!current)return current;
      const next=structuredClone(current);fn(next.profile.gyro);return next;
    });
  }
  async function save(){
    setBusy(true);
    try{
      await invoke('quick_save',{entry:draft,expected:data!.entry,revision:data!.revision});
      await invoke('close_quick');
    }catch(e){fail(String(e));setBusy(false)}
  }
  return <main className={s.page} style={{height:"100vh",overflowY:"auto"}}>
    <fieldset disabled={busy} className={s.panel}>
      <header><h3 translate="no">{draft.profile.name}</h3>
        <button className="ghost-btn" onClick={()=>void invoke('close_quick')}>关闭</button>
      </header>
      <p>快速调参 · 基础层</p>
      <label>体感灵敏度　{g.sensitivity.toFixed(2)}×
        <input type="range" min=".05" max={Math.max(10,g.sensitivity)} step=".05" value={g.sensitivity}
          onChange={e=>{const n=+e.target.value;adjust(gyro=>gyro.sensitivity=n)}}/></label>
      <label>纵向比例　{g.vertical_ratio.toFixed(2)}×
        <input type="range" min=".05" max={Math.max(2,g.vertical_ratio)} step=".05" value={g.vertical_ratio}
          onChange={e=>{const n=+e.target.value;adjust(gyro=>gyro.vertical_ratio=n)}}/></label>
      <label>防抖预设<select value={smoothingPreset(g)??''} onChange={e=>{const n=+e.target.value;adjust(gyro=>setSmoothingPreset(gyro,n))}}>
        <option value="" disabled>自定义</option>
        {smoothingPresets.map(([name,v])=><option key={v} value={v}>{t(name)}</option>)}
      </select></label>
      {error&&<p role="alert">{t(error)}</p>}
      <div className={s.row}>
        <button className="secondary-btn" onClick={()=>setDraft(structuredClone(data.entry))}>还原</button>
        <button className="primary-btn" onClick={()=>void save()}>保存并应用</button>
      </div>
    </fieldset>
  </main>;
}
