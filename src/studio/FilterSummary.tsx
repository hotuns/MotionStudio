import {useState} from 'react';
import type {Profile,FilterStatus,CustomFilter} from '../types';
import styles from './CustomFilters.module.css';

export function FilterSummary({profile,update,running,statuses,onReset,onFilters,available,rawGyroOnly}:{
  profile:Profile; update:(change:(profile:Profile)=>void)=>void; running:boolean; statuses?:FilterStatus[];
  onReset:()=>void;onFilters:()=>void;available:boolean;rawGyroOnly:boolean;
}){
  const filters=profile.gyro.motion.custom_filters??[];
  const [removing,ask]=useState('');
  const change=(edit:(items:CustomFilter[])=>void)=>update(p=>edit(p.gyro.motion.custom_filters??[]));
  return <div className={styles.embedded}>
    <div className={styles.actions}>
      <button type="button" className="secondary-btn" onClick={onFilters}>{available?'打开滤波实验室':'前往插件管理'}</button>
      {filters.length>0&&<>
        <button type="button" className="ghost-btn" disabled={!filters.some(f=>f.enabled)} onClick={()=>change(list=>list.forEach(f=>f.enabled=false))}>全部停用</button>
        <button type="button" className="ghost-btn" disabled={!running} onClick={onReset}>重置脚本状态</button>
      </>}
    </div>
    {!available&&<p className={styles.hint}>已有脚本仍可运行。安装滤波实验室后可编辑和预览。</p>}
    {filters.map((f,index)=>{
      const live=running&&statuses?.find(s=>s.id===f.id);
      return <div key={f.id} className={styles.card}>
        <div className={styles.identity}>
          <label><input type="checkbox" checked={f.enabled} onChange={e=>{const value=e.target.checked;change(list=>list[index].enabled=value)}}/><strong translate="no">{f.name}</strong></label>
          <span className={styles.status}>{!f.enabled?'已关闭':rawGyroOnly&&f.stage!=='raw_gyro'?'此模式未执行':live&&live.bypassed?'已旁路':live&&live.calls?'运行中':'已启用'}</span>
          {live&&live.error&&<p className={styles.error} translate="no">{live.error}</p>}
        </div>
        {removing===f.id?<><button type="button" className="danger-btn" onClick={()=>{change(list=>list.splice(index,1));ask('')}}>确认删除</button>
          <button type="button" className="ghost-btn" onClick={()=>ask('')}>取消</button></>:
          <button type="button" className="ghost-btn" onClick={()=>ask(f.id)}>删除</button>}
      </div>
    })}
  </div>;
}
