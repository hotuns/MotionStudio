import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t} from '../i18n';
import type {Entry,Profile} from '../types';
import {Dialog} from './Controls';
import {allGroups,groups,extract,applyFeel} from '../feel';
import s from './Lab.module.css';

// Draft updates are immutable. Keep references rather than copying the full
// layer tree on every range input. A pointer gesture is one undo operation.
export function DraftHistory({entry,saved,blocked,edit,shortcutsEnabled}:{
  shortcutsEnabled:boolean;
  entry:Entry;saved?:Entry;blocked:boolean;edit:(entry:Entry)=>void;
}){
  const [open,setOpen]=useState(false);
  const [counts,countsChanged]=useState([0,0]);
  const history=useRef({before:[] as Entry[],after:[] as Entry[],last:entry,saved,drag:false,grouping:false});
  const h=history.current;
  function refresh(){countsChanged([h.before.length,h.after.length])}
  useLayoutEffect(()=>{
    if(h.last===entry && h.saved===saved)return;
    if(h.saved!==saved&&JSON.stringify(h.saved)!==JSON.stringify(saved)){
      h.before=[];h.after=[];h.grouping=false;
    } else if(h.last!==entry&&JSON.stringify(h.last)!==JSON.stringify(entry)){
      if(!h.drag||!h.grouping){
        h.before.push(h.last);
        if(h.before.length>60)h.before.shift();
      }
      h.grouping=h.drag;
      h.after=[];
    }
    h.last=entry;h.saved=saved;refresh();
  },[entry,saved]);
  function move(redo:boolean) {
    if(blocked)return;
    const item=(redo?h.after:h.before).pop();
    if(!item)return;
    (redo?h.before:h.after).push(h.last);
    h.last=item;h.grouping=false;edit(item);refresh();
  }
  useEffect(()=>{
    const begin=()=>{h.drag=true;h.grouping=false};
    const end=()=>{h.drag=false;h.grouping=false};
    window.addEventListener('pointerdown',begin,true);
    window.addEventListener('pointerup',end,true);
    window.addEventListener('pointercancel',end,true);
    window.addEventListener('blur',end);
    return ()=>{
      window.removeEventListener('pointerdown',begin,true);
      window.removeEventListener('pointerup',end,true);
      window.removeEventListener('pointercancel',end,true);
      window.removeEventListener('blur',end);
    };
  },[]);
  useEffect(()=>{
    if (!shortcutsEnabled) return;
    function key(e:KeyboardEvent){
      if(e.defaultPrevented||blocked||e.altKey||!e.ctrlKey||document.querySelector('dialog[open]')||
        (e.target instanceof HTMLElement&&e.target.closest('textarea,input:not([type=range]),[contenteditable=true]')))return;
      if(e.code!=='KeyZ'&&e.code!=='KeyY')return;
      e.preventDefault();move(e.code==='KeyY'||e.shiftKey);
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[blocked,shortcutsEnabled]);
  return <div className={s.undo}>
    <button className="ghost-btn" disabled={blocked||!counts[0]} title={t('撤销上一步')+(shortcutsEnabled?' · Ctrl+Z':'')} aria-label={t('撤销上一步')} onClick={()=>move(false)}>↶</button>
    <button className="ghost-btn" disabled={blocked||!counts[1]} title={t('重做')+(shortcutsEnabled?' · Ctrl+Y':'')} aria-label={t('重做')} onClick={()=>move(true)}>↷</button>
    <button className="ghost-btn" disabled={blocked} title={t('配置历史')} aria-label={t('配置历史')} onClick={()=>setOpen(true)}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2"/>
      </svg>
    </button>
    {open&&<Versions entry={entry} blocked={blocked} close={()=>setOpen(false)} restore={profile=>{edit({...entry,profile});setOpen(false)}}/>}
  </div>
}

function Versions({entry,blocked,close,restore}:{entry:Entry;blocked:boolean;close:()=>void;restore:(p:Profile)=>void}){
  const [versions,list]=useState<string[]>();
  const [id,select]=useState('');
  const [old,load]=useState<Profile>();
  const [error,fail]=useState('');
  const [selected,pick]=useState<string[]>([]);
  useEffect(()=>{
    void invoke<string[]>('profile_history',{id:entry.id}).then(rows=>{list(rows);select(rows[0]??'')}).catch(e=>fail(String(e)));
  },[entry.id]);
  useEffect(()=>{
    if(!id)return;
    let active=true;
    load(undefined);fail('');pick([]);
    void invoke<Profile>('profile_history',{id:entry.id,version:id}).then(p=>{if(active)load(p)}).catch(e=>fail(String(e)));
    return ()=>{active=false};
  },[id]);
  const current=entry.profile;
  const before=old&&extract(old),now=extract(current);
  const changed=allGroups.filter(g=>before&&JSON.stringify(before[g])!==JSON.stringify(now[g]));
  const full=selected.includes('all');
  const extra=old&&Object.keys({...current,...old}).filter(k=>{
    const key=k as keyof Profile;
    return JSON.stringify(old[key])!==JSON.stringify(current[key]);
  });
  const submit=()=>{
    if(!old||!before||blocked||!selected.length)return;
    restore(full?structuredClone(old):applyFeel(current,before,changed.filter(g=>selected.includes(g))));
  };
  return <Dialog title="配置历史" onClose={close} onSubmit={submit} error={error}
    description="保留最近 20 次保存前的版本。恢复到草稿后仍可撤销，确认保存后才会写入配置。"
    actions={<><button type="button" className="secondary-btn" onClick={close}>取消</button>
      <button type="submit" className="primary-btn" disabled={!old||!selected.length||blocked}>恢复到草稿</button></>}>
    {versions&&!versions.length&&<p>暂无保存历史</p>}
    {!!versions?.length&&<select value={id} aria-label={t('配置历史')} onChange={e=>{load(undefined);select(e.target.value)}}>
      {versions.map(v=><option key={v} value={v}>{new Date(Number(v)).toLocaleString()}</option>)}
    </select>}
    {old&&before&&<div className={s.panel}>
      <strong translate="no">{old.name}</strong>
      <p>当前 → 历史版本</p>
      <p>灵敏度　{current.gyro.sensitivity} → {old.gyro.sensitivity}　·　纵向比例　{current.gyro.vertical_ratio} → {old.gyro.vertical_ratio}</p>
      <p>动作数量　{current.actions.length} → {old.actions.length}　·　配置层　{current.layers?.length??0} → {old.layers?.length??0}</p>
      <div className={s.options}>
        <label><input type="checkbox" checked={full} onChange={e=>pick(e.target.checked?['all']:[])}/>完整恢复（含动作、层和脚本）</label>
        {changed.map(g=><label key={g}><input type="checkbox" disabled={full} checked={full||selected.includes(g)}
          onChange={e=>pick(e.target.checked?[...selected,g]:selected.filter(k=>k!==g))}/>{t(groups[g])}</label>)}
      </div>
      {extra?.map(k=><details key={k}><summary translate="no">{k}</summary>
        <pre className={s.diff} translate="no">{JSON.stringify([current[k as keyof Profile],old[k as keyof Profile]],null,2)}</pre>
      </details>)}
    </div>}
  </Dialog>;
}
