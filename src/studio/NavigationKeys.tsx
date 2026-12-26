import {useContext,useRef,useState,type ComponentPropsWithoutRef} from 'react';
import {OptionDialog} from './OptionPicker';
import {inputConflict} from './BindingFields';
import {PadInputCaptureContext,PadInputList} from './PadInputPicker';
import {controllerInputLabel} from './controller-layout';
import {buttonNames,type UiBindings} from '../types';
import {t} from '../i18n';

export const defaultUiBindings:UiBindings = {buttons:[0,1,2,3,4,6,9,10,11,12,13,14],swap_sticks:false,gesture:[4,6],start_function:0,stop_function:0};

type KeyRowProps = ComponentPropsWithoutRef<'button'> & {label:string};
export function ShortcutRow({label,children,...button}:KeyRowProps) {
  return <div className="studio-shortcut-row"><span>{t(label)}</span>
    <button type="button" className="secondary-btn" aria-label={t(label)+' · '+children} {...button}>{children}</button>
  </div>;
}

export function MappingShortcuts({value,onChange,disabled}:{value:UiBindings;onChange:(next:UiBindings)=>void;disabled:boolean}) {
  type Choice = {label:string;value:number;options:string[];choose:(index:number)=>void};
  type PadKey = 'start_pad'|'stop_pad';
  const picker = useContext(PadInputCaptureContext);
  const recording = !!picker?.recording;
  const [pending, setPending] = useState<Partial<Record<PadKey,string>>>({});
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
  const buttonLabel=(i:number)=>controllerInputLabel(buttonNames[i],'xbox',picker?.split,picker?.device);
  function padRow(key:PadKey,label:string) {
    const pair = value[key];
    const first = pending[key];
    const parts = pair?.map(i => buttonNames[i]) ?? (first ? [first] : []);
    return <div className="studio-pad-shortcut">
      <span>{t(label)}</span>
      <PadInputList label={label} parts={parts} min={pair ? 2 : 0} max={2} disabled={disabled}
        placeholder={parts.length ? '添加组合按键' : '选择第一个按键'}
        choices={except => [{options:buttonNames.slice(0,26).map((name,i) => ({
          label:buttonLabel(i), value:name, localize:false,
          disabled:parts.some((part,j) => j !== except && inputConflict(part,name)),
        }))}]}
        onChange={next => {
          setPending(previous => ({...previous, [key]:next.length === 1 ? next[0] : undefined}));
          if (next.length === 2) onChange({...value,[key]:next.map(part => buttonNames.findIndex(name => name === part))});
        }}/>
      {pair && <button type="button" className="ghost-btn" disabled={recording} onClick={()=>onChange({...value,[key]:null})}>清除手柄快捷键</button>}
    </div>;
  }
  return <><fieldset className="studio-shortcuts" disabled={disabled || recording}>
    <legend>映射控制</legend>
    {row({label:'启动映射',value:value.start_function??0,options:[t('未绑定'),...functionKeys],
      choose:index=>onChange({...value,start_function:index})})}
    {row({label:'停止映射并释放输出',value:value.stop_function,options:[t('未绑定'),...functionKeys],
      choose:index=>onChange({...value,stop_function:index})})}
    <p>停止键默认未绑定。可选 F12，也可随时用窗口或托盘菜单停止映射。</p>
    {choice&&<OptionDialog title={t(choice.label)} value={String(choice.value)} onClose={close}
      groups={[{options:choice.options.map((label,i)=>({label,value:String(i),localize:false}))}]}
      onChoose={index=>{if(!disabled)choice.choose(Number(index));close();}}/>}
  </fieldset>
  <fieldset className="studio-shortcuts" disabled={disabled}>
    <legend>手柄组合键</legend>
    {padRow('start_pad','开启映射')}
    {padRow('stop_pad','关闭映射')}
    <p>依次选择两个按键，使用时同时按下。开启和关闭设为同一组即可来回切换。</p>
    <p>{t('暂停映射并进入手柄操控')} · {value.gesture.map(buttonLabel).join(' + ')}</p>
  </fieldset></>;
}
