import {SegmentedControl} from './SegmentedControl';
import {controllerInputLabel, unavailableExtension, isExtension, extensionInfo, type ControllerLayout} from './controller-layout';
import {useContext,useEffect,useState} from 'react';
import {chordParts,inputs,outputLabel,wheelOutputs,type Action,type TriggerSettings} from '../types';
import {MAX_DELAY_MS,triggerDefaults,triggerCompetition,type TriggerBinding} from '../mapping-triggers';
import {t} from '../i18n';
import {Range,Toggle} from './Controls';
import {OptionPicker} from './OptionPicker';
import {PadInputCaptureContext,PadInputList} from './PadInputPicker';
import {padChoices, outputChoices} from './binding-choices';
import {controllerCategory,controllerGroups} from './controller-catalog';
import editorStyles from './ActionEditor.module.css';
import commandStyles from './ControlCommandList.module.css';
import styles from './GameProfilesPage.module.css';
import {modifierOutputs as modifiers} from '../keyboard';
const inputOpposites:Record<string,string>={left_stick_up:'left_stick_down',left_stick_down:'left_stick_up',left_stick_left:'left_stick_right',left_stick_right:'left_stick_left',right_stick_up:'right_stick_down',right_stick_down:'right_stick_up',right_stick_left:'right_stick_right',right_stick_right:'right_stick_left',dpad_up:'dpad_down',dpad_down:'dpad_up',dpad_left:'dpad_right',dpad_right:'dpad_left'};
export function inputConflict(a: string, b: string) {
  if (a === b || inputOpposites[a] === b) return true;
  const ring = /^(left|right)_stick_(inner|outer)(?:_(up|down|left|right))?$/;
  const first = ring.exec(a), second = ring.exec(b);
  if (!first || !second || first[1] !== second[1]) return false;
  return first[2] !== second[2] || Boolean(first[3] && second[3]);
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
  const device = useContext(PadInputCaptureContext)?.device;
  const groups = controllerGroups(allowed.filter(key=>parts.includes(key)||!unavailableExtension(key,device)), split);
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
        const name = controllerInputLabel(key,layout,split,device);
        const title = isExtension(key) && !(split && key==='misc2') ? extensionInfo(key,device) : name;
        return <button type="button" key={key} aria-label={'选择输入 '+name} title={title}
          aria-pressed={selected} disabled={disabled} onClick={() => onChange(next)}>{name}</button>;
      })}
    </div>}
    {active?.id === 'sticks' && onRecordOuter && <button type="button" className="secondary-btn"
      onClick={onRecordOuter}>监听四向外圈</button>}
    {active?.id === 'touchpad' && <p className={editorStyles.hint}>滑动方向请在此选择；手柄录入暂不识别滑动手势。</p>}
  </>;
}

export const triggerNames={down:'普通按压',double:'双击',long:'长按',on_press:'开始按压',on_release:'释放按压',short:'短按'};
const triggerHints={
  down:'按下按键期间持续输出，松手即停。',
  short:'快速点按并松开时触发，按住过久则不触发。',
  long:'按住达到设定时间后触发。',
  double:'在间隔内连续按两下触发，第二次按住期间持续输出。',
  on_press:'刚按下按键的瞬间触发一次。',
  on_release:'松开按键的瞬间触发一次。',
};
export function DelayFields({action,onChange,help=false}:{
  action:TriggerSettings;onChange:(patch:Pick<TriggerSettings,'start_delay_ms'|'end_delay_ms'>)=>void;help?:boolean;
}) {
  return <>
    <Range label="延迟按下" min={0} max={MAX_DELAY_MS} step={1} unit=" ms" value={action.start_delay_ms??0}
      help={help?'识别到动作后等待指定时间再输出。提前松开时会保留短按时长。':undefined}
      onChange={ms=>onChange({start_delay_ms:Math.round(ms)})}/>
    <Range label="延迟松开" min={0} max={MAX_DELAY_MS} step={1} unit=" ms" value={action.end_delay_ms??0}
      help={help?'原本应结束时继续保持输出。停止映射会立即释放。':undefined}
      onChange={ms=>onChange({end_delay_ms:Math.round(ms)})}/>
  </>;
}

export function ActionTriggerFields({action,onChange,peers=[],cycling=false,selector='buttons',holdLayer=false}:{selector?:'buttons'|'dropdown'|'hidden';holdLayer?:boolean;cycling?:boolean;action:TriggerBinding;onChange:(patch:Partial<TriggerSettings>)=>void;peers?:TriggerBinding[]}){
 const trigger=action.trigger??'down';
 const choose=(next:NonNullable<TriggerSettings['trigger']>)=>{if(next!==trigger)onChange(triggerDefaults(next));};
 const competition=triggerCompetition(action,peers);
 const ordinary=trigger==='down'||trigger==='on_press'||trigger==='on_release';
 const isChord=chordParts(action.input).length>1;
 const hasCompetition=!action.allow_simultaneous && (
   (ordinary && (competition.long!==null || competition.short!==null || competition.double!==null)) ||
   (trigger==='short' && competition.double!==null) ||
   ((trigger==='long'||trigger==='double') && competition.long!==null && competition.double!==null)
 );
 return <div className={styles.bindingFields}>
   {selector==='dropdown' && <label className={editorStyles.reuseBar}>
     <span>触发方式</span>
     <select aria-label="动作触发方式" value={trigger} disabled={holdLayer} onChange={e=>choose(e.target.value as typeof trigger)}>
       {Object.entries(triggerNames).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
     </select>
   </label>}
   {selector==='buttons' && <><SegmentedControl value={trigger} compact aria-label="动作触发方式">
     {Object.entries(triggerNames).map(([value,label])=><button type="button" key={value} disabled={holdLayer&&value!=='down'} aria-pressed={trigger===value} onClick={()=>choose(value as typeof trigger)}>{label}</button>)}
   </SegmentedControl>
   <p className={editorStyles.triggerHintBox}>{action.toggle ? '每触发一次就在「保持按下 / 停止输出」之间切换。' : triggerHints[trigger]}</p></>}
   {trigger!=='down'&&(!action.toggle||trigger==='short'||trigger==='long'||trigger==='double')&&<Range
     label={trigger==='long'?'长按时间':trigger==='double'?'双击间隔':trigger==='short'?'短按上限':'点按时长'}
     value={action.trigger_ms??250} min={10} max={5000} step={10} unit=" ms"
     onChange={trigger_ms=>onChange({trigger_ms})}/>}
   {trigger==='long'&&!action.toggle&&<Toggle label="长按触发后保持，直到松开" value={action.sustain!==false} onChange={sustain=>onChange({sustain})}/>}
   {!cycling&&<>{!holdLayer&&<Toggle label="按一下保持，再按停止" value={!!action.toggle} onChange={toggle=>onChange({toggle})}
     help="开启后变成开关模式：触发一次持续输出，再次触发停止。"/>}
   <Toggle label={action.toggle?'保持期间连发':'按住连发'} value={action.turbo_ms!=null} onChange={enabled=>onChange({turbo_ms:enabled?100:null})}/></>}
   {action.turbo_ms!=null&&<Range label="连发周期" value={action.turbo_ms} min={20} max={2000} step={10} unit=" ms" onChange={turbo_ms=>onChange({turbo_ms})}/>}
   <DelayFields action={action} onChange={onChange} help/>
   {isChord&&<>
     <Range label="组合等待时间" value={action.chord_wait_ms??80} min={0} max={500} step={10} unit=" ms" onChange={chord_wait_ms=>onChange({chord_wait_ms})}/>
     <small>默认 80 ms。先按下其中一个键时会短暂等待另一个键；超时则按单键处理，设为 0 不等待。</small>
   </>}
   <Toggle label="与同键其他功能叠加生效" value={!!action.allow_simultaneous} onChange={allow_simultaneous=>onChange({allow_simultaneous})}
     help="同一个按键绑了多个功能（如按住开镜 + 长按屏息）时，默认只会触发其中一个。开启后，这个功能会立刻生效，不会等长按或双击，也不会被它们取消。"/>
   {selector!=='hidden' && hasCompetition && <div className={editorStyles.triggerHintBox}>
     {ordinary&&competition.long!==null&&<small>同键已有长按：普通动作会在松手时触发；按够长按时间后只触发长按。</small>}
     {ordinary&&competition.short!==null&&<small>同键已有短按：短按时间内松手只触发短按。</small>}
     {(ordinary||trigger==='short')&&competition.double!==null&&<small role="status">{t('同键已有双击：单次按压会等待双击间隔（{0} ms）；双击成功则取消单次动作。').replace('{0}',String(competition.double))}</small>}
     {(trigger==='long'||trigger==='double')&&competition.long!==null&&competition.double!==null&&<small>长按与双击共用按键时，先识别成功的触发方式生效。</small>}
   </div>}
 </div>;
}
export function ChordModifiers({parts, fixedInput, split, layout, actions, disabled, onChange, onCancel}: {
  parts: string[];
  fixedInput: string;
  split: boolean;
  layout: ControllerLayout;
  actions: readonly Action[];
  disabled?: boolean;
  onChange: (parts: string[]) => void;
  onCancel: () => void;
}) {
  return <div className={commandStyles.chordBar}>
    <span>{t('组合修饰键')}:</span>
    <InputChordFields parts={parts} fixedInput={fixedInput} layout={layout} actions={actions}
      split={split} disabled={disabled} onChange={onChange}/>
    {parts.length <= 1 && <button type="button" className="ghost-btn" disabled={disabled} onClick={onCancel}>取消</button>}
  </div>;
}

export function InputChordFields({parts, onChange, split, layout, actions, fixedInput, disabled}: {
  parts: string[];
  onChange: (parts: string[]) => void;
  split: boolean;
  layout?: ControllerLayout;
  actions?: readonly Action[];
  fixedInput?: string;
  disabled?: boolean;
}) {
  const add = fixedInput ? '添加修饰键' : parts.length ? '添加组合按键' : '选择手柄输入';
  return <PadInputList label={fixedInput ? '组合修饰键' : '手柄快捷键输入'} addLabel={add}
    placeholder={fixedInput && parts.length === 1 ? '选择要同时按住的键…' : add}
    parts={parts} fixedInput={fixedInput} max={4} listen={!!fixedInput} disabled={disabled} onChange={onChange}
    choices={except => padChoices(inputs, inputs.filter(candidate =>
      parts.some((part, i) => i !== except && inputConflict(part, candidate))), split, layout, actions)}/>;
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
