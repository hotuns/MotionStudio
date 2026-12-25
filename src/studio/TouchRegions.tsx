import {useState} from 'react';
import {t} from '../i18n';
import {inputLabel,zoneInputs,type TouchContact,type TouchZones,type TouchZoneMode} from '../types';
import {Toggle} from './Controls';
import s from './TouchRegions.module.css';

const layouts = [[2,1],[1,2],[3,1],[2,2],[3,2]];
const names = {touch:'触摸',press:'按下',mouse:'鼠标',swipe:'滑动',off:'关闭'};
const hints = {
  touch:'落指触发，抬起释放。也可在体感或配置层中选择这个触摸区。',
  press:'在这个区域按下触摸板时触发，松开按键时释放。',
  mouse:'单指移动，轻点左键，双指滚动。鼠标区域共用下方速度设置。',
  swipe:'使用动作映射里的触摸板上滑、下滑、左滑和右滑。',
  off:'忽略从这个区域开始的触摸。'
};
const initial:TouchZones={enabled:false,columns:[0.5],rows:[],modes:['touch','mouse']};
const edges=(n:number)=>Array.from({length:n-1},(_,i)=>Math.round((i+1)*100/n)/100);
const pct=(v:number)=>v*100+'%';

export function TouchRegions({value=initial,onChange,onBind,touches}:{
  value?:TouchZones;onChange:(v:TouchZones)=>void;onBind?:(input:string)=>void;touches?:TouchContact[][];
}) {
  const [selected,select]=useState(0);
  const index=Math.min(value.modes.length-1,selected);
  const mode=value.modes[index];
  const xs=[0,...value.columns,1],ys=[0,...value.rows,1];
  const cols=xs.length-1,rows=ys.length-1;
  const title=inputLabel(zoneInputs[index]);
  return <>
    <Toggle label="自定义触摸分区" value={value.enabled} onChange={enabled=>onChange({...value,enabled})}/>
    {value.enabled&&<div className={s.editor}>
      <div className={s.row}>
        <label>分区布局 <select value={cols+'x'+rows} onChange={e=>{
          const [x,y]=e.target.value.split('x').map(Number);
          select(0);
          onChange({enabled:true,columns:edges(x),rows:edges(y),modes:Array.from({length:x*y},(_,i)=>value.modes[i]??'touch')});
        }}>
          {layouts.map(([x,y])=><option key={x+'x'+y} value={x+'x'+y}>{x} × {y}</option>)}
        </select></label>
        <span>点选区域设置模式，拖动分隔线调整大小。</span>
      </div>
      <div className={s.pad}>
        {value.modes.map((m,i)=>{
          const x=i%cols,y=Math.floor(i/cols);
          return <button key={i} type="button" aria-pressed={i===index} onClick={()=>select(i)}
            style={{left:pct(xs[x]),right:pct(1-xs[x+1]),top:pct(ys[y]),bottom:pct(1-ys[y+1])}}>
            <strong>{i+1}</strong><span>{t(names[m])}</span>
          </button>;
        })}
        {(['columns','rows'] as const).map(axis=>value[axis].map((n,i)=>{
          const vertical=axis==='columns';
          const bounds=vertical?xs:ys;
          const min=Math.round(bounds[i]*100)+10,max=Math.round(bounds[i+2]*100)-10;
          const move=(pos:number)=>{
            const next=Math.min(max,Math.max(min,Math.round(pos)))/100;
            if(next!==n)onChange({...value,[axis]:value[axis].map((v,j)=>j===i?next:v)});
          };
          return <div key={axis+i} role="separator" tabIndex={0} aria-label={t('分隔线')+' '+(i+1)}
            aria-orientation={vertical?'vertical':'horizontal'} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(n*100)}
            className={vertical?s.vertical:s.horizontal} style={vertical?{left:pct(n)}:{top:pct(n)}}
            onPointerDown={e=>{if(e.button===0)e.currentTarget.setPointerCapture(e.pointerId)}}
            onPointerMove={e=>{
              if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
              const r=e.currentTarget.parentElement!.getBoundingClientRect();
              move(100*(vertical?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height));
            }}
            onKeyDown={e=>{
              if(!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
              e.preventDefault();move(n*100+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1));
            }}/>;
        }))}
        {touches?.flat().map((c,i)=>c.active&&<i key={i} style={{left:pct(c.x),top:pct(c.y)}}/>)}
      </div>
      <div className={s.row}>
        <label>{title} <select value={mode} onChange={e=>onChange({...value,modes:value.modes.map((m,i)=>i===index?e.target.value as TouchZoneMode:m)})}>
          {Object.entries(names).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
        </select></label>
        {onBind&&(mode==='touch'||mode==='press')&&<button type="button" className="secondary-btn" onClick={()=>onBind(zoneInputs[index])}>绑定动作</button>}
      </div>
      <span>{t(hints[mode])}</span>
      <span>分区代替整板绑定。手指跨区时保持原模式，抬手后重新选择。</span>
    </div>}
  </>;
}
