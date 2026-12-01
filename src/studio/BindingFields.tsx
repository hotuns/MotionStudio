import {controllerInputLabel, type ControllerLayout} from './controller-layout';
import {useContext,useEffect,useState} from 'react';
import {chordParts,inputs,outputLabel,wheelOutputs,type Action,type TriggerSettings} from '../types';
import {triggerCompetition,type TriggerBinding} from '../mapping-triggers';
import {t} from '../i18n';
import {Range,Toggle} from './Controls';
import {OptionPicker} from './OptionPicker';
import {PadInputCaptureContext, PadInputPicker, PadInputRow, PadInputValue} from './PadInputPicker';
import {padChoices, outputChoices} from './binding-choices';
import {controllerCategory,controllerGroups} from './controller-catalog';
import editorStyles from './ActionEditor.module.css';
import styles from './GameProfilesPage.module.css';
import {modifierOutputs as modifiers} from '../keyboard';
const inputOpposites:Record<string,string>={left_stick_up:'left_stick_down',left_stick_down:'left_stick_up',left_stick_left:'left_stick_right',left_stick_right:'left_stick_left',right_stick_up:'right_stick_down',right_stick_down:'right_stick_up',right_stick_left:'right_stick_right',right_stick_right:'right_stick_left',dpad_up:'dpad_down',dpad_down:'dpad_up',dpad_left:'dpad_right',dpad_right:'dpad_left'};
export function inputConflict(a: string, b: string) {
  if (a === b || inputOpposites[a] === b) return true;
  const ring = /^(left|right)_stick_(inner|outer)(?:_(up|down|left|right))?$/;
  const first = ring.exec(a), second = ring.exec(b);
  if (!first || !second || first[1] !== second[1]) return false;
  return first[2] === 'inner' || second[2] === 'inner' || Boolean(first[3] && second[3]);
}
export function InputCaptureButton({value, recording, disabled, hint, onClick}: {
  value: string;
  recording: boolean;
  disabled: boolean;
  hint?: string;
  onClick: () => void;
}) {
  return <>
    <PadInputRow recording={recording} disabled={disabled} onRecord={onClick}
      recordLabel="录入手柄" cancelLabel="取消手柄录入">
      <PadInputValue label="已选手柄输入" value={value}/>
    </PadInputRow>
    <p className={editorStyles.hint}>{hint ?? (recording ? '全部松开后完成 · 点击取消' : '也可以选择下面的按键')}</p>
  </>;
}

export function ControllerInputChoices({value, combo, split = false, layout = 'xbox', allowed = inputs, exclusive = [], onChange, onRecordOuter}: {
  value: string;
  combo: boolean;
  split?: boolean;
  allowed?: string[];
  exclusive?: string[];
  layout?: ControllerLayout;
  onChange: (value: string) => void;
  onRecordOuter?: () => void;
}) {
  const parts = chordParts(value);
  const groups = controllerGroups(allowed, split);
  const [category, setCategory] = useState(() => controllerCategory(parts[parts.length - 1] ?? '', split));
  // Follow captured input as well as manual selection, without resetting a browsed category.
  useEffect(() => {
    const selected = chordParts(value);
    if (selected.length) setCategory(controllerCategory(selected[selected.length - 1], split));
  }, [value, split]);
  const active = groups.find(group => group.id === category) ?? groups[0];
  return <>
    <div className={editorStyles.inputCategories} role="group" aria-label="手柄输入分类">
      {groups.map(group => <button type="button" className="secondary-btn" key={group.id}
        aria-pressed={active?.id === group.id} onClick={() => setCategory(group.id)}>
        {t(group.label)}{parts.some(part => group.values.includes(part)) && <span aria-hidden="true"> ·</span>}
      </button>)}
    </div>
    {active && <div className={editorStyles.inputKeys} role="group" aria-label={t(active.label)}>
      {active.values.map(key => {
        const selected = parts.includes(key);
        const combine = combo && !exclusive.includes(key) && !parts.some(part => exclusive.includes(part));
        const disabled = combine && !selected && (parts.length >= 4 || parts.some(part => inputConflict(part, key)));
        const next = !combine ? key : (selected ? parts.filter(part => part !== key) : [...parts, key]).join('+');
        const name = controllerInputLabel(key,layout,split);
        return <button type="button" key={key} aria-label={'选择输入 '+name} title={name}
          aria-pressed={selected} disabled={disabled} onClick={() => onChange(next)}>{name}</button>;
      })}
    </div>}
    {active?.id === 'sticks' && onRecordOuter && <button type="button" className="secondary-btn"
      onClick={onRecordOuter}>监听四向外圈</button>}
    {active?.id === 'touchpad' && <p className={editorStyles.hint}>滑动方向请在此选择；手柄录入暂不识别滑动手势。</p>}
  </>;
}

export const triggerNames={down:'按住',short:'短按',long:'长按',double:'双击',on_press:'按下时触发',on_release:'松开时触发'};
const triggerHints={down:'按住期间持续输出。',short:'在短按最长时间内松开后触发，输出持续时间与本次按压相同。',long:'达到长按时间后触发，可保持到松开或只触发一次。',double:'在时间窗内再次按下时触发，第二次按住期间持续输出。',on_press:'按下时输出一次，持续时间由下方设置决定。',on_release:'松开时输出一次，持续时间由下方设置决定。'};
export function ActionTriggerFields({action,onChange,peers=[]}:{action:TriggerBinding;onChange:(patch:Partial<TriggerSettings>)=>void;peers?:TriggerBinding[]}){
 const trigger=action.trigger??'down';
 const choose=(next:TriggerSettings['trigger'])=>{if(next!==trigger)onChange({trigger:next,trigger_ms:next==='on_press'||next==='on_release'?50:250});};
 const competition=triggerCompetition(action,peers);
 const ordinary=trigger==='down'||trigger==='on_press'||trigger==='on_release';
 return <div className={styles.bindingFields}>
   {chordParts(action.input).length>1&&<>
     <Range label="组合等待时间" value={action.chord_wait_ms??80} min={0} max={500} step={10} unit=" ms" onChange={chord_wait_ms=>onChange({chord_wait_ms})}/>
     <small>默认 80 ms。参与组合的单键暂缓输出；组合成立后取消单键，直到全部松开。设为 0 时不等待。</small>
     <small>超过等待时间后按单键处理，本次按压不再触发组合。模拟扳机从开始扣动时计时。</small>
   </>}
   <div className={styles.triggerModes} role="group" aria-label="动作触发方式">{Object.entries(triggerNames).map(([value,label])=><button type="button" key={value} aria-pressed={trigger===value} onClick={()=>choose(value as Action['trigger'])}>{label}</button>)}</div>
   {trigger!=='down'&&(!action.toggle||trigger==='short'||trigger==='long'||trigger==='double')&&<Range label={trigger==='long'?'长按时间':trigger==='double'?'双击时间窗':trigger==='short'?'短按最长时间':'触发持续时间'} value={action.trigger_ms??250} min={10} max={5000} step={10} unit=" ms" onChange={trigger_ms=>onChange({trigger_ms})}/>}
   {trigger==='long'&&!action.toggle&&<Toggle label="长按触发后保持，直到松开" value={action.sustain!==false} onChange={sustain=>onChange({sustain})}/>}
   <Toggle label="再次触发才停止输出" value={!!action.toggle} onChange={toggle=>onChange({toggle})}
     help="按所选触发方式启动输出，松开手柄后仍保持；再次触发时停止。停止映射、断连或开始录入会清除保持状态。"/>
   {action.toggle&&<small>支持键盘、鼠标按键和虚拟手柄按键。滚轮需开启连续滚动才会持续滚动；组合键优先触发时会取消对应单键的保持状态。</small>}
   <Toggle label={action.toggle?'保持期间连发':'按住连发'} value={action.turbo_ms!=null} onChange={enabled=>onChange({turbo_ms:enabled?100:null})}/>
   {action.turbo_ms!=null&&<Range label="连发周期" value={action.turbo_ms} min={20} max={2000} step={10} unit=" ms" onChange={turbo_ms=>onChange({turbo_ms})}/>}
   <small>{action.toggle?'每次识别成功切换输出状态；松开手柄不会停止输出。':triggerHints[trigger]}</small>
   <Toggle label="允许同时触发" value={!!action.allow_simultaneous} onChange={allow_simultaneous=>onChange({allow_simultaneous})}
     help="开启后，这条映射独立判断触发方式，可与同一输入的其他动作一起输出。"/>
   {!action.allow_simultaneous&&<>
     {ordinary&&competition.long!==null&&<small>同一输入有长按：普通动作等待松开；达到长按时间后只触发长按。</small>}
     {ordinary&&competition.short!==null&&<small>同一输入有短按：短按时间内松开只触发短按；超过该时间后由其余触发方式决定输出。</small>}
     {(ordinary||trigger==='short')&&competition.double!==null&&<small role="status">{t('同一输入有双击：单次按压需等待双击时间窗（{0} ms）结束；识别为双击后取消单次动作。').replace('{0}',String(competition.double))}</small>}
     {(trigger==='long'||trigger==='double')&&competition.long!==null&&competition.double!==null&&<small>长按与双击共用输入时，先识别成功的触发方式生效，直到本次松开。</small>}
   </>}
 </div>;
}
export function InputChordFields({value,onChange,allowed=inputs,showHint=true,split=false,listen=true}: {
  value: string;
  onChange: (value: string) => void;
  allowed?: string[];
  showHint?: boolean;
  split?: boolean;
  listen?: boolean;
}) {
  const parts=chordParts(value);
  const capture=useContext(PadInputCaptureContext);
  const locked=listen&&!!capture?.locked;
  const blocked = (others: string[]) => allowed.filter(input => others.some(other => inputConflict(input, other)));
  const add = parts.length ? '添加组合按键' : '选择手柄输入';
  const Picker = listen ? PadInputPicker : OptionPicker;
  return <div className={styles.bindingFields}>
    <span>手柄输入 · 同时按住</span>
    {parts.map((part,i)=><div key={i} className={styles.bindingRow}>
      <Picker label={'手柄输入 '+(i+1)} value={part} groups={padChoices(allowed, blocked(parts.filter((_,j)=>j!==i)), split)}
        onChange={next=>onChange(parts.map((value,j)=>j===i?next:value).join('+'))}/>
      {parts.length>1&&<button type="button" className="ghost-btn" disabled={locked} aria-label={'移除手柄输入 '+(i+1)} onClick={()=>onChange(parts.filter((_,j)=>j!==i).join('+'))}>移除</button>}
    </div>)}
    {parts.length<4&&<Picker label={add} placeholder={add} value={null} groups={padChoices(allowed, blocked(parts), split)}
      className={styles.addInput} onChange={next=>onChange([...parts,next].join('+'))}/>}
    {showHint&&<small>最多 4 个输入。组合动作生效时，优先于其中的单键动作。</small>}
  </div>;
}
export function OutputChordFields({action,onChange,showRepeat=true}:{action:Action;onChange:(patch:Partial<Action>)=>void;showRepeat?:boolean}) {
  const parts=chordParts(action.output),mods=modifiers.filter(v=>parts.includes(v)),main=parts.filter(v=>!modifiers.includes(v));
  const emit=(values:string[])=>{
    const p=[...new Set(values)];onChange({output:p.join('+'),repeat_ms:p.some(v=>wheelOutputs.includes(v))?action.repeat_ms??null:null});
  };
  const hasWheel=parts.some(v=>wheelOutputs.includes(v));
  return <div className={styles.bindingFields}>
    <span>键鼠操作 · 同时输出</span>
    <div className={styles.modifiers}>{modifiers.map(mod=><label key={mod}>
      <input type="checkbox" checked={mods.includes(mod)} disabled={!mods.includes(mod)&&parts.length>=4} onChange={e=>{
        const next=modifiers.filter(v=>v===mod?e.target.checked:mods.includes(v));
        emit([...next,...main,...(!next.length&&!main.length?['key:SPACE']:[])]);
      }}/>{outputLabel(mod)}
    </label>)}</div>
    {(main.length?main:['']).map((part,i)=><div className={styles.bindingRow} key={i}>
      <OptionPicker label={'键鼠输出 '+(i+1)} value={part} placeholder="选择键鼠操作"
        groups={[
          ...(mods.length ? [{options:[{value:'',label:'仅使用修饰键'}]}] : []),
          ...outputChoices(false, [...main.filter((_,j)=>j!==i), ...(main.some((v,j)=>j!==i&&wheelOutputs.includes(v))?wheelOutputs:[])]),
        ]} onChange={next=>{
          const values=[...main];values[i]=next;emit([...mods,...values.filter(Boolean)]);
        }}/>
      {main.length>1&&<button type="button" className="ghost-btn" aria-label={'移除键鼠输出 '+(i+1)} onClick={()=>emit([...mods,...main.filter((_,j)=>j!==i)])}>移除</button>}
    </div>)}
    {parts.length<4&&<OptionPicker label="添加同时输出" placeholder="添加同时输出" value={null} className={styles.addInput}
      groups={outputChoices(false, [...parts,...(hasWheel?wheelOutputs:[])])} onChange={next=>emit([...parts,next])}/>}
    {hasWheel&&showRepeat&&<>
      <Toggle label={action.toggle?'保持期间连续滚动':'按住连续滚动'} value={action.repeat_ms!=null} onChange={value=>onChange({repeat_ms:value?100:null})}/>
      {action.repeat_ms!=null?<Range label="滚动间隔" value={action.repeat_ms} min={20} max={2000} step={10} unit=" ms" onChange={value=>onChange({repeat_ms:value})}/>:<small>{action.toggle?'每次开启时滚动 1 格；关闭时不滚动。':'每次触发滚动 1 格，松开后可再次触发。'}</small>}
    </>}
  </div>;
}
