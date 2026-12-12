import {useRef,useState,type ComponentPropsWithoutRef} from 'react';
import {OptionDialog} from './OptionPicker';
import {type UiBindings} from '../types';
import {t} from '../i18n';

export const defaultUiBindings:UiBindings = {buttons:[0,1,2,3,4,6,9,10,11,12,13,14],swap_sticks:false,gesture:[4,6],start_function:0,stop_function:12};

type KeyRowProps = ComponentPropsWithoutRef<'button'> & {label:string};
export function ShortcutRow({label,children,...button}:KeyRowProps) {
  return <div className="studio-shortcut-row"><span>{t(label)}</span>
    <button type="button" className="secondary-btn" aria-label={t(label)+' · '+children} {...button}>{children}</button>
  </div>;
}

export function MappingShortcuts({value,onChange,disabled}:{value:UiBindings;onChange:(next:UiBindings)=>void;disabled:boolean}) {
  type Choice = {label:string;value:number;options:string[];choose:(index:number)=>void};
  const [choice,setChoice]=useState<Choice|null>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  function close() {
    setChoice(null);
    requestAnimationFrame(()=>opener.current?.focus());
  }
  const functionKeys=Array.from({length:12},(_,i)=>'F'+(i+1));
  function row(item:Choice) {
    return <ShortcutRow key={item.label} label={item.label} disabled={disabled} aria-haspopup="dialog"
      onClick={e=>{opener.current=e.currentTarget;setChoice(item);}}>{item.options[item.value]}</ShortcutRow>;
  }
  return <fieldset className="studio-shortcuts" disabled={disabled}>
    <legend>映射控制</legend>
    {row({label:'启动映射',value:value.start_function??0,options:[t('未绑定'),...functionKeys.slice(0,11)],
      choose:index=>onChange({...value,start_function:index})})}
    {row({label:'停止映射并释放输出',value:value.stop_function-1,options:functionKeys,
      choose:index=>onChange({...value,stop_function:index+1})})}
    <p>F12 始终可用于紧急停止。</p>
    {choice&&<OptionDialog title={t(choice.label)} value={String(choice.value)} onClose={close}
      groups={[{options:choice.options.map((label,i)=>({label,value:String(i),localize:false}))}]}
      onChoose={index=>{if(!disabled)choice.choose(Number(index));close();}}/>}
  </fieldset>;
}
