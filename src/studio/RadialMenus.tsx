import {useState} from 'react';
import {buttonNames,type RadialMenu,type RadialSlot} from '../types';
import {t} from '../i18n';
import type {ActionMappingsProps} from './ActionMappings';
import {Dialog} from './Controls';
import {controllerInputLabel} from './controller-layout';
import {useControllerLayout} from './ControllerLayoutPicker';
import {actionOutputLabel} from './GamepadBindingEditor';
import {OutputPickerDialog} from './OutputPickerDialog';
import s from './RadialMenus.module.css';

type Props=Pick<ActionMappingsProps,'profile'|'device'|'blocked'|'capture'|'onUpdate'|'onCaptureOutput'|'onCancelCapture'|'onAssignEscape'>;
const empty=():RadialSlot=>({label:'',output:''});
function create(menus:RadialMenu[],buttons:readonly string[]):RadialMenu {
  const button=['back','left_shoulder','right_shoulder','left_stick_click','right_stick_click',...buttons]
    .find(key=>buttons.includes(key)&&!menus.some(m=>m.button===key))??'back';
  return {button,left:false,slots:Array.from({length:8},empty)};
}
function point(i:number,count:number,r:number){
  const a=i*Math.PI*2/count;
  return [160+r*Math.sin(a),160-r*Math.cos(a)];
}

export function RadialMenus({profile,device,blocked,capture,onUpdate,onCaptureOutput,onCancelCapture,onAssignEscape}:Props){
  const layout=useControllerLayout(device);
  const inputName=(key:string)=>controllerInputLabel(key,layout,(device?.touchpads??0)>=2,device);
  const existing=profile.radial_menus??[];
  const [draft,setDraft]=useState<RadialMenu[]|null>(null);
  const [index,setIndex]=useState(0);
  const [slot,setSlot]=useState(0);
  const [picker,setPicker]=useState(false);
  const [confirm,setConfirm]=useState<number|null>(null);
  const menu=draft?.[index];
  const buttons=buttonNames.filter((key,i)=>i<15||!device||device.buttons.includes(key)||draft?.some(m=>m.button===key));
  const value=menu?.slots[slot];
  const output=(item:RadialSlot)=>item.output?actionOutputLabel(item.output,profile.virtual_gamepad):t('未绑定');
  function select(i:number){setIndex(i);setSlot(0);setConfirm(null);}
  function patch(change:Partial<RadialMenu>){
    if(draft)setDraft(draft.map((m,i)=>i===index?{...m,...change}:m));
  }
  function edit(change:Partial<RadialSlot>){
    if(menu)patch({slots:menu.slots.map((v,i)=>i===slot?{...v,...change}:v)});
  }
  function resize(count:number){
    if(!draft||!menu)return;
    if(count===0){
      setDraft(draft.filter((_,i)=>i!==index));
      select(Math.max(0,index-1));
    }else{
      patch({slots:Array.from({length:count},(_,i)=>menu.slots[i]??empty())});
      setSlot(Math.min(slot,count-1));
    }
    setConfirm(null);
  }
  const incomplete=draft?.filter(m=>!m.slots.some(item=>item.output))??[];
  function apply(){
    if(!draft||blocked||capture||confirm!==null||incomplete.length)return;
    onUpdate(p=>{if(draft.length)p.radial_menus=draft;else delete p.radial_menus;});
    setDraft(null);
  }
  return <>
    <div className={s.entry}>
      <button type="button" className="secondary-btn" disabled={blocked||!!capture} onClick={()=>{
        select(0);setDraft(existing.length?structuredClone(existing):[create([],buttons)]);
      }}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="10" r="3"/><path d="M10 2.5V7M10 13v4.5M2.5 10H7M13 10h4.5"/>
        </svg>
        轮盘菜单{existing.length?' · '+existing.length:''}
      </button>
      {existing.length>0&&<span translate="no">{existing.map(m=>inputName(m.button)).join(' · ')}</span>}
    </div>
    {draft&&<Dialog className={s.editor} title="轮盘菜单" onClose={()=>setDraft(null)}
      description="按住唤出键，用摇杆选择，松开唤出键执行一次。摇杆回中再松开可取消。"
      actions={<><button type="button" className="ghost-btn" onClick={()=>setDraft(null)}>取消</button>
      <button type="button" className="primary-btn" disabled={blocked||!!capture||confirm!==null||!!incomplete.length} onClick={apply}>应用到配置</button></>}>
      <div className={s.tabs}>
        {draft.map((m,i)=><button type="button" key={i} aria-pressed={index===i} onClick={()=>select(i)} translate="no">{inputName(m.button)}</button>)}
        {draft.length<8&&<button type="button" disabled={confirm!==null} onClick={()=>{select(draft.length);setDraft([...draft,create(draft,buttons)]);}}>＋ 新建轮盘</button>}
      </div>
      {!menu&&<p>应用后将删除这个配置中的全部轮盘。</p>}
      {menu&&value&&<>
        <div className={s.config}>
          <label className="studio-field">唤出键<select value={menu.button} onChange={e=>patch({button:e.target.value})}>
            {buttons.map(b=><option key={b} value={b} disabled={draft.some((m,i)=>i!==index&&m.button===b)} translate="no">{inputName(b)}</option>)}
          </select></label>
          <label className="studio-field">选择摇杆<select value={menu.left?'left':'right'} onChange={e=>patch({left:e.target.value==='left'})}>
            <option value="right">右摇杆</option><option value="left">左摇杆</option>
          </select></label>
          <label className="studio-field">扇区数量<select value={menu.slots.length} onChange={e=>{
            const count=Number(e.target.value);
            if(menu.slots.slice(count).some(item=>item.output||item.label))setConfirm(count);else resize(count);
          }}>{[4,6,8,12].map(n=><option key={n}>{n}</option>)}</select></label>
        </div>
        {confirm!==null&&<div className={s.warning} role="alert">
          <span>{confirm===0?'删除当前轮盘？':'缩小轮盘将移除末尾已配置的扇区。'}</span>
          <button type="button" className="ghost-btn" onClick={()=>setConfirm(null)}>取消</button>
          <button type="button" className="secondary-btn" onClick={()=>resize(confirm)}>确认</button>
        </div>}
        <div className={s.main}>
          <div className={s.wheel}>
            <svg viewBox="0 0 320 320" aria-hidden="true">
              {menu.slots.map((item,i)=>{
                const pt=(k:number,r:number)=>point(k,menu.slots.length,r).join(' ');
                return <path key={i} data-active={i===slot} data-bound={!!item.output} onClick={()=>setSlot(i)}
                  d={'M'+pt(i-.5,157)+' A157 157 0 0 1 '+pt(i+.5,157)+' L'+pt(i+.5,66)+' A66 66 0 0 0 '+pt(i-.5,66)+'Z'}/>;
              })}
            </svg>
            {menu.slots.map((item,i)=>{
              const [x,y]=point(i,menu.slots.length,112);
              const name=item.label||output(item);
              return <button type="button" key={i} style={{left:x/3.2+'%',top:y/3.2+'%',width:menu.slots.length===12?'15%':'21%'}}
                aria-pressed={i===slot} aria-label={String(i+1)+' · '+name} title={name} onClick={()=>setSlot(i)}>
                <small>{i+1}</small><strong translate="no">{item.output?name:'＋'}</strong>
              </button>;
            })}
            <div className={s.hub}><b translate="no">{inputName(menu.button)}</b><span>{menu.left?'左摇杆':'右摇杆'}</span></div>
          </div>
          <div className={s.slot}>
            <b>扇区 {slot+1} / {menu.slots.length}</b>
            <button className="secondary-btn" type="button" disabled={!!capture} onClick={()=>setPicker(true)} translate="no">
              {value.output?output(value):t('＋ 选择输出')}
            </button>
            <label className="studio-field">显示名称<input type="text" maxLength={24} value={value.label} placeholder={output(value)}
              onChange={e=>edit({label:e.target.value.replace(/[\x00-\x1f\x7f-\x9f]/g,'')})}/></label>
            <button type="button" className="ghost-btn" disabled={!value.output&&!value.label} onClick={()=>edit(empty())}>清空扇区</button>
          </div>
        </div>
        {!!incomplete.length&&<small>{t('请为每个轮盘至少设置一个输出')} · {incomplete.map(m=>inputName(m.button)).join(' / ')}</small>}
        <div className={s.footer}>
          <p>轮盘独占唤出键，打开时接管所选摇杆。保存并启动映射后生效，建议使用无边框全屏。</p>
          <button type="button" className="ghost-btn" onClick={()=>setConfirm(0)}>删除轮盘</button>
        </div>
      </>}
    </Dialog>}
    {picker&&menu&&value&&<OutputPickerDialog pulseOnly title={t('扇区')+' '+(slot+1)} profile={profile} input={menu.button}
      currentOutput={value.output} allowContinuousTrigger={false} capture={capture} onCaptureOutput={onCaptureOutput}
      onCancelCapture={onCancelCapture} onAssignEscape={onAssignEscape}
      onApplyOutput={output=>edit({output})} onClose={()=>setPicker(false)}/>}
  </>;
}
