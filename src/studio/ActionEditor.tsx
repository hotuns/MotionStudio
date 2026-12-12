import {layerOps,type CueStrength,type LayerCue} from '../types';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel, type ControllerIdentity} from './controller-layout';
import {useEffect,useRef,useState} from 'react';
import {chordParts,outputLabel,mouseOutputs,wheelOutputs,type Action,type Profile} from '../types';
import {actionOutputLabel,gamepadControlLabel,virtualGamepadControls} from './GamepadBindingEditor';
import {controllerGroups} from './controller-catalog';
import padLayout from '../virtual-gamepad-layout.json';
import type {GamepadBindingRecording} from '../pad-capture';
import {inputs} from '../types';
import {triggerPeers} from '../mapping-triggers';
import type {Capture,CaptureKind} from './ActionMappings';
import {ActionTriggerFields,InputCaptureButton,ControllerInputChoices} from './BindingFields';
import {OptionPicker} from './OptionPicker';
import {t} from '../i18n';
import {outputChoices} from './binding-choices';
import {MotionChoice} from './AdvancedMotion';
import {Dialog,Range,Toggle} from './Controls';
import styles from './ActionEditor.module.css';
import {keyboardKeys,modifierOutputs as modifiers} from '../keyboard';

const cueOptions = [['off','关闭'],['low','轻'],['medium','中'],['high','强']] as const;
function CuePicker({label,value,onChange}:{label:string;value?:CueStrength;onChange:(strength:CueStrength)=>void}) {
  return <MotionChoice label={label} value={value??'off'} options={cueOptions}
    onChange={value=>onChange(value as CueStrength)}/>;
}

const primaryModifiers=['key:CTRL','key:ALT','key:SHIFT'];
const keyboardRows=[['ESC',...keyboardKeys.filter(key=>key.group==='function'&&Number(key.name.slice(1))<=12).map(key=>key.name)],['GRAVE',...'1234567890','MINUS','EQUALS','BACKSPACE'],['TAB',...'QWERTYUIOP','LEFTBRACKET','RIGHTBRACKET','BACKSLASH'],['CAPSLOCK',...'ASDFGHJKL','SEMICOLON','APOSTROPHE','ENTER'],[...'ZXCVBNM','COMMA','PERIOD','SLASH'],['SPACE','LEFT','UP','DOWN','RIGHT','DELETE']];
const keyText=(key:string)=>({UP:'↑',DOWN:'↓',LEFT:'←',RIGHT:'→',BACKSPACE:'⌫',ENTER:'↵',DELETE:'Del',CAPSLOCK:'Caps'}[key]??outputLabel('key:'+key));
const mouseGroups = [
  {label:'鼠标按键',values:mouseOutputs},
  {label:'滚轮',values:wheelOutputs},
] as const;
const isMouseOutput=(value:string)=>mouseOutputs.includes(value)||wheelOutputs.includes(value);
type KeyboardSection='main'|'extended'|'numpad';
const sectionForOutput=(value:string):KeyboardSection=>{
  const parts=chordParts(value),key=keyboardKeys.find(key=>parts.includes('key:'+key.name)&&!key.modifier)??keyboardKeys.find(key=>parts.includes('key:'+key.name));
  return key?.group==='numpad'?'numpad':key?.group==='navigation'||key?.group==='modifier'&&!primaryModifiers.includes('key:'+key.name)||key?.group==='function'&&Number(key.name.slice(1))>12?'extended':'main';
};

export function ActionEditor({action,isNew,profile,baseActions,index,previousPad,stickRecording,canRecordStick,onRecordStick,onChange,onClose,onSubmit,onDelete,capture,onCapture,onCancelCapture,onAssignEscape,busy,error,layerName,gestureLabel,navigation=false,split=false,device}:{action:Action;isNew:boolean;profile?:Profile;baseActions?:Action[];index:number|null;previousPad?:number;stickRecording?:GamepadBindingRecording;canRecordStick:boolean;onRecordStick:(onInput:(input:string)=>void)=>void;onChange:(patch:Partial<Action>)=>void;onClose:()=>void;onSubmit:(travel:boolean)=>void;onDelete?:()=>void;capture:Capture|null;onCapture:(kind:CaptureKind,outerRing?:boolean,replaceOutput?:boolean)=>void;onCancelCapture:()=>void;onAssignEscape:()=>void;busy:boolean;error?:string;layerName?:string;gestureLabel?:string;navigation?:boolean;split?:boolean;device?:ControllerIdentity|null}) {
  const layout=useControllerLayout(device);
  const [multi,setMulti]=useState(chordParts(action.output).length>1);
  const [continuousTrigger,setContinuousTrigger]=useState(previousPad!==undefined && padLayout.triggers.includes(action.input) && padLayout.triggers.includes(action.output.slice(4)));
  const [inputCombo,setInputCombo]=useState(chordParts(action.input).length>1);
  const [pickingInput,setPickingInput]=useState(chordParts(action.input).length===0);
  useEffect(()=>{if(chordParts(action.input).length>1)setInputCombo(true);},[action.input]);
  const [operation,setOperation]=useState(()=>chordParts(action.output).find(v=>v.startsWith('layer:'))?.split(':')[1]??'hold');
  const [tab,setTab]=useState<'keyboard'|'mouse'|'pad'|'layer'>(()=>action.output.includes('layer:')?'layer':action.output.startsWith('pad:')?'pad':chordParts(action.output).some(isMouseOutput)?'mouse':'keyboard');
  const [keyboardSection,setKeyboardSection]=useState<KeyboardSection>(()=>sectionForOutput(action.output));
  const previousCapture=useRef(capture?.kind);
  useEffect(()=>{
    if(previousCapture.current==='key'&&capture?.kind!=='key'){
      const values=chordParts(action.output);
      setTab(values.some(isMouseOutput)?'mouse':'keyboard');
      setKeyboardSection(sectionForOutput(action.output));
    }
    previousCapture.current=capture?.kind;
  },[capture?.kind,action.output]);
  const input=chordParts(action.input),output=chordParts(action.output),locked=busy||!!capture||!!stickRecording;
  const layerOutputs=output.filter(token=>token.startsWith('layer:'));
  const target=profile?.virtual_gamepad ?? 'none';
  const padButtons=virtualGamepadControls(target);
  const padOutput=output.length===1 && output[0].startsWith('pad:') ? output[0].slice(4) : '';
  const stickOutput=padLayout.sticks.includes(padOutput);
  const triggerPair=padLayout.triggers.includes(padOutput)&&padLayout.triggers.includes(action.input);
  const travel=stickOutput || (triggerPair && continuousTrigger);
  const bindings=profile?.gamepad_bindings??padButtons.map(output=>({input:output,output}));
  const occupied=(control:string)=>bindings.some((binding,i)=>i!==previousPad&&binding.output===control);
  const hasWheel=output.some(value=>wheelOutputs.includes(value));
  const analog=input.some(value=>/^(left|right)_trigger$|_stick_(up|down|left|right)$/.test(value));
  const validMs=(value:number|undefined|null,min:number,max:number)=>value==null||Number.isInteger(value)&&value>=min&&value<=max;
  const invalidHold=output.some(v=>v.startsWith('layer:hold:'))&&((action.trigger??'down')!=='down'||!!action.toggle);
  const ready=(!action.cycle||(output.length>=2&&!travel&&!action.toggle&&!action.turbo_ms&&!action.output.includes("layer:")))&&!invalidHold&&(!stickOutput||padLayout.sticks.includes(action.input))&&(!travel||!occupied(padOutput))&&(stickOutput||!padLayout.sticks.includes(action.input))&&(travel||!!action.name.trim())&&input.length>0&&input.length<=4&&output.length>0&&output.length<=4&&Number.isFinite(action.threshold)&&action.threshold>=0&&action.threshold<1&&validMs(action.trigger_ms,10,5000)&&validMs(action.turbo_ms,20,2000)&&validMs(action.repeat_ms,20,2000)&&validMs(action.chord_wait_ms,0,500);
  const nextOutput=(value:string)=>{
    if(value.startsWith('pad:')&&padLayout.sticks.includes(value.slice(4)))return [value];
    if(!multi || stickOutput)return [value];
    if(output.includes(value))return output.filter(part=>part!==value);
    return [...output.filter(part=>!wheelOutputs.includes(value)||!wheelOutputs.includes(part)),value];
  };
  const chooseOutput=(value:string)=>{const values=nextOutput(value);if(values.length>4)return;const stick=value.startsWith('pad:')&&padLayout.sticks.includes(value.slice(4));onChange({...(stick&&!padLayout.sticks.includes(action.input)?{input:value.slice(4)}:{}),output:values.join('+'),repeat_ms:values.some(value=>wheelOutputs.includes(value))?action.repeat_ms??null:null});};
  function chooseInput(input:string) {
    if(padLayout.sticks.includes(input)){
      setTab('pad');
      onChange({input,cycle:false,output:stickOutput?action.output:'pad:'+input,repeat_ms:null});
    } else {
      onChange({input});
    }
  }
  const inputName=(value:string)=>chordParts(value).map(part=>controllerInputLabel(part,layout,split)).join(' + ');
  const inputPreview=capture?.kind==='pad'&&capture.preview?.length?capture.preview.join('+'):action.input;
  const outputPreview=capture?.kind==='key'&&capture.preview?.length?capture.preview.join('+'):action.output;
  const record=(kind:CaptureKind)=>capture?.kind===kind?onCancelCapture():onCapture(kind,false,!multi);
  const showInputPicker = input.length === 0 || (!travel && inputCombo) || pickingInput || capture?.kind === 'pad' || !!stickRecording;
  const reusableActions = layerName && baseActions?.length
    ? baseActions.filter((item, idx, list) =>
        item.output.trim() &&
        !item.output.includes('layer:') &&
        list.findIndex(other => other.name === item.name && other.output === item.output) === idx,
      )
    : [];
  function applyReusableAction(preset: Action) {
    const parts = chordParts(preset.output);
    setMulti(parts.length > 1);
    onChange({
      name: preset.name,
      output: preset.output,
      cycle: preset.cycle,
      repeat_ms: preset.repeat_ms ?? null,
    });
    if (preset.output.startsWith('pad:')) setTab('pad');
    else if (parts.some(isMouseOutput)) setTab('mouse');
    else {
      setTab('keyboard');
      setKeyboardSection(sectionForOutput(preset.output));
    }
  }
  return <Dialog title={isNew?'添加动作':'设置游戏动作'} className={styles.editorDialog} onClose={onClose} onSubmit={()=>{if(ready&&!locked)onSubmit(travel);}} error={error}
    actions={<>
      {!isNew && onDelete && <button type="button" className={styles.deleteBtn} disabled={locked} onClick={onDelete}>删除映射</button>}
      <button type="button" className="secondary-btn" data-cancel-capture onClick={onClose}>取消</button>
      <button type="submit" className="primary-btn" disabled={locked||!ready}>完成</button>
    </>}>
    <div className={styles.identity}><label>动作名称<input aria-label="动作名称" autoFocus required value={action.name} disabled={locked||travel} onChange={event=>onChange({name:event.target.value})}/></label>
      <span className={styles.context}>编辑层：{layerName?<strong translate="no">{layerName}</strong>:<strong>基础层</strong>}</span></div>
    <div className={styles.columns}>
      <section className={styles.panel} aria-label="手柄输入设置" data-pad-zone="binding-input">
        <div className={styles.heading}><h3>触发与按键</h3><span>1</span></div>
        <fieldset className={styles.manual} disabled={locked}>
          <div className={styles.selectedInputBar}>
            <div className={styles.selectedInputInfo}>
              <span className={styles.selectedInputLabel}>{input.length > 1 ? '当前组合键' : '当前按键'}</span>
              <div className={styles.parts} aria-label="已选手柄输入">
                {input.length ? input.map(value=><button type="button" key={value} aria-label={'移除输入 '+inputName(value)} onClick={()=>{
                  const next = input.filter(part=>part!==value);
                  onChange({input:next.join('+')});
                  if(next.length===0)setPickingInput(true);
                }}>{inputName(value)} <span aria-hidden="true">×</span></button>) : <span className={styles.unassigned}>未选择按键</span>}
              </div>
            </div>
            {input.length > 0 && !inputCombo && (
              <button type="button" className="ghost-btn" onClick={()=>setPickingInput(current=>!current)}>
                {pickingInput ? '收起按键选择' : '更换按键'}
              </button>
            )}
          </div>

          {!travel && <Toggle label="组合键（同时按多个手柄按键）" value={inputCombo} onChange={enabled=>{
            setInputCombo(enabled);
            if (!enabled && input.length > 1) onChange({input: input[0]});
          }}/>}

          {showInputPicker && <div className={styles.inputPickerBox}>
            <InputCaptureButton value={inputName(stickRecording?.preview?.join('+')||inputPreview)} recording={!!stickRecording||capture?.kind==='pad'}
              disabled={busy||!!capture&&capture.kind!=='pad'||stickOutput&&!stickRecording&&!canRecordStick} onClick={()=>stickRecording?onCancelCapture():stickOutput?onRecordStick(chooseInput):record('pad')}
              hint={capture?.outerRing ? '推到要录入的外圈方向，再松开摇杆。' : undefined}/>
            <ControllerInputChoices layout={layout} split={split} value={action.input} combo={!travel&&inputCombo} allowed={target==='none'?inputs:[...inputs,...padLayout.sticks]} exclusive={padLayout.sticks}
              onChange={next=>{
                chooseInput(next);
                if(!inputCombo && next) setPickingInput(false);
              }}
              onRecordOuter={()=>onCapture('pad', true)}/>
            {target!=='none'&&<button type="button" className="secondary-btn" disabled={!canRecordStick} onClick={()=>onRecordStick(chooseInput)}>监听摇杆</button>}
          </div>}

          {!travel&&<><div className={styles.sectionHeading}>触发方式</div><ActionTriggerFields cycling={action.cycle} action={action} onChange={onChange} peers={triggerPeers(profile,previousPad===undefined?'action':'gamepad',previousPad??index)}/></>}
          {!layerOutputs.length&&<CuePicker label="触发触觉强度" value={action.haptic} onChange={haptic=>onChange({haptic})}/>}
          {travel&&action.haptic&&action.haptic!=='off'&&<Range label="触觉触发阈值" value={action.threshold} min={0} max={0.95} step={0.05} onChange={threshold=>onChange({threshold})}/>}
          {analog&&!travel&&<Range label="触发阈值" value={action.threshold} min={0} max={0.95} step={0.05} onChange={threshold=>onChange({threshold})} help="扳机或摇杆推到这个比例时才算按下。"/>}
        </fieldset>
      </section>
      <section className={styles.panel} aria-label={t("动作输出")} data-pad-zone="binding-output">
        <div className={styles.heading}><h3>动作输出</h3><span>2</span></div>
        {reusableActions.length > 0 && !travel && (
          <div className={styles.reuseBar}>
            <span>复用基础层游戏动作</span>
            <div className={styles.reuseChips}>
              {reusableActions.map((preset, idx) => (
                <button
                  key={`${preset.name}:${preset.output}:${idx}`}
                  type="button"
                  className={styles.reuseChip}
                  disabled={locked}
                  aria-pressed={action.output === preset.output && action.name === preset.name}
                  onClick={() => applyReusableAction(preset)}
                >
                  <span translate="no">{preset.name}</span>
                  <kbd>{actionOutputLabel(preset.output, target, profile?.layers, preset.cycle)}</kbd>
                </button>
              ))}
            </div>
          </div>
        )}
        <button type="button" className={styles.capturePad} data-cancel-capture aria-label={capture?.kind==='key'?'取消键鼠录入':'录入键鼠'} aria-pressed={capture?.kind==='key'} disabled={busy||!!stickRecording||!!capture&&capture.kind!=='key'} onClick={()=>record('key')}>
          <small>{capture?.kind==='key'?'正在录入键鼠…':'点击录入键鼠'}</small><strong>{actionOutputLabel(outputPreview,target,profile?.layers,action.cycle)||'选择键鼠操作'}</strong><span>{capture?.kind==='key'?'松开后完成 · 滚轮立即录入 · 点击取消':'支持键盘、鼠标按钮、侧键与四向滚轮'}</span>
        </button>
        {capture?.kind==='key'&&<div className={styles.escapeCapture}>
          <button type="button" className="secondary-btn" data-cancel-capture disabled={(capture.preview??[]).filter(value=>modifiers.includes(value)).length>=4} onClick={onAssignEscape}>映射 Esc</button><small>按 Esc 取消录入；要输出 Esc，请点此按钮。</small>
        </div>}
        <fieldset className={styles.manual} disabled={locked}>
          <div className={styles.parts} aria-label={t("动作输出")}>{output.map((value,step)=><button type="button" key={value} aria-label={'移除输出 '+actionOutputLabel(value,target,profile?.layers)} onClick={()=>{const values=output.filter(part=>part!==value);onChange({output:values.join('+'),repeat_ms:values.some(value=>wheelOutputs.includes(value))?action.repeat_ms??null:null});}}>{action.cycle&&<b>{step+1}. </b>}{actionOutputLabel(value,target,profile?.layers)} <span aria-hidden="true">×</span></button>)}</div>
          <div className={styles.outputTools}><div className={styles.tabs} role="tablist" aria-label="输出类型">{([['keyboard','键盘'],['mouse','鼠标'],['pad','虚拟手柄'],['layer','配置层']] as const).map(([value,label])=><button type="button" role="tab" key={value} aria-selected={tab===value} disabled={(value==='pad'&&!padButtons.length)||(value==='layer'&&action.cycle)} onClick={()=>setTab(value)}>{label}</button>)}</div>{!travel&&<select aria-label="输出顺序" value={action.cycle?'cycle':multi?'multi':'one'} onChange={e=>{
            const mode=e.target.value;
            setMulti(mode!=='one');
            onChange({cycle:mode==='cycle',...(mode==='one'?{output:output[0]??'',repeat_ms:wheelOutputs.includes(output[0])?action.repeat_ms:null}:{}),
              ...(mode==='cycle'?{toggle:false,turbo_ms:null}:{})});
            if(mode==='cycle'&&tab==='layer')setTab('keyboard');
          }}>
            <option value="one">单个输出</option><option value="multi">组合输出</option>
            <option value="cycle" disabled={action.output.includes('layer:')}>按次循环</option>
          </select>}</div>
          {layerOutputs.map(token=>{
            const cue=action.layer_cues?.[token]??{haptic:action.haptic};
            const patch=(update:LayerCue)=>onChange({layer_cues:{...action.layer_cues,[token]:{...cue,...update}}});
            return <div className={styles.reuseBar} key={token}>
              <span>{actionOutputLabel(token,target,profile?.layers)}</span>
              <CuePicker label="切层震动" value={cue.haptic} onChange={haptic=>patch({haptic})}/>
              <Toggle label="切换时显示层名" value={!!cue.show_name} onChange={show_name=>patch({show_name})}/>
            </div>;
          })}
          {invalidHold&&<p role="alert">按住启用层需要选择普通按压，并关闭输出保持。</p>}
          {tab==='layer'?<div className={styles.layerChoices}>
            <select aria-label="层操作" value={operation} onChange={e=>setOperation(e.target.value)}>
              {Object.entries(layerOps).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
            </select>
            {operation==='reset'?<button type="button" className="secondary-btn" onClick={()=>chooseOutput('layer:reset')}>返回基础层</button>:
              profile?.layers?.length?profile.layers.map(layer=>{
                const token='layer:'+operation+':'+layer.id;
                return <button key={layer.id} type="button" className="secondary-btn" aria-pressed={output.includes(token)}
                  disabled={multi&&output.length>=4&&!output.includes(token)} onClick={()=>chooseOutput(token)} translate="no">{layer.name}</button>;
              }):<p>先在顶部编辑层菜单中新建配置层。</p>}
            <small>开启组合输出可同时发送原按键和层操作。</small>
          </div>:tab==='pad'?<>{controllerGroups(padButtons).map(({id,label,values})=><div key={id} role="group" aria-label={t(label)}>
            <div className={styles.sectionHeading}>{t(label)}</div>
            <div className={[styles.inputKeys,values.length===2&&styles.pairedKeys].filter(Boolean).join(' ')}>
              {values.map(control=>{
                const value='pad:'+control, unavailable=padLayout.sticks.includes(control)&&occupied(control);
                return <button type="button" key={value} aria-pressed={output.includes(value)} disabled={(action.cycle&&padLayout.sticks.includes(control))||unavailable||nextOutput(value).length>4}
                  title={unavailable?t('同一个虚拟摇杆或扳机只能绑定一条映射'):undefined}
                  onClick={()=>chooseOutput(value)}>{gamepadControlLabel(control,target)}</button>;
              })}
            </div>
          </div>)}
          {triggerPair&&<Toggle label="模拟量" value={continuousTrigger} onChange={setContinuousTrigger}/>}
          {travel&&<p className={styles.hint}>{occupied(padOutput)?'同一个虚拟摇杆或扳机只能绑定一条映射':'模拟量映射会连续传递摇杆推力或扳机深度。如果要给轻拉/全拉或摇杆方向单独绑动作，请关闭模拟量。'}</p>}
          </>:<><OptionPicker label="搜索全部键鼠键位" placeholder="搜索全部键鼠键位" value={null}
            groups={outputChoices().map(group=>({...group,options:group.options.map(option=>({...option,disabled:nextOutput(option.value).length>4}))}))}
            onChange={value=>{chooseOutput(value);setTab(isMouseOutput(value)?'mouse':'keyboard');setKeyboardSection(sectionForOutput(value));}}/>
          <div className={styles.keyboardTools}><div className={styles.modifiers}>{primaryModifiers.map(value=><button type="button" key={value} aria-label={'输出 '+outputLabel(value)} aria-pressed={output.includes(value)} disabled={nextOutput(value).length>4} onClick={()=>chooseOutput(value)}>{outputLabel(value)}</button>)}</div>
            {tab==='keyboard'&&<div className={styles.keyboardSections} role="group" aria-label="键盘区域">
              {([['main','主键区'],['extended','导航与扩展键'],['numpad','数字小键盘']] as const).map(([value,label])=><button
                type="button" className="secondary-btn" key={value} aria-pressed={keyboardSection===value} onClick={()=>setKeyboardSection(value)}>{label}</button>)}
            </div>}
          </div>
          {tab==='keyboard'?keyboardSection==='main'?<div className={styles.keyboard} aria-label="键盘选键">{keyboardRows.map((row,index)=><div className={styles.keyRow} key={index}>{row.map(key=><button type="button" key={key} aria-label={'输出 '+outputLabel('key:'+key)} title={outputLabel('key:'+key)} aria-pressed={output.includes('key:'+key)} disabled={nextOutput('key:'+key).length>4} onClick={()=>chooseOutput('key:'+key)}>{keyText(key)}</button>)}</div>)}</div>:<div className={styles.extraKeys} aria-label="扩展键盘选键">{keyboardKeys.filter(key=>keyboardSection==='numpad'?key.group==='numpad':key.group==='navigation'||key.group==='modifier'&&!primaryModifiers.includes('key:'+key.name)||key.group==='function'&&Number(key.name.slice(1))>12).map(key=><button type="button" key={key.name} aria-label={'输出 '+outputLabel('key:'+key.name)} aria-pressed={output.includes('key:'+key.name)} disabled={nextOutput('key:'+key.name).length>4} onClick={()=>chooseOutput('key:'+key.name)}>{outputLabel('key:'+key.name)}</button>)}</div>:mouseGroups.map(({label,values})=><div key={label} role="group" aria-label={t(label)}>
            <div className={styles.sectionHeading}>{t(label)}</div>
            <div className={styles.mouseKeys}>{values.map(value=><button type="button" key={value}
              aria-label={'输出 '+outputLabel(value)} aria-pressed={output.includes(value)}
              disabled={nextOutput(value).length>4} onClick={()=>chooseOutput(value)}>{outputLabel(value)}</button>)}</div>
          </div>)}
          </>}
          {!padButtons.length&&<p className={styles.hint}>要添加手柄输出，请先在游戏配置页头选择虚拟手柄。</p>}
          {action.cycle&&<p className={styles.hint}>依次选择 2 到 4 个输出。每次触发只输出一项，最后一项之后回到第一项。</p>}
          {multi&&!action.cycle&&!travel&&<p className={styles.hint}>可组合最多 4 项。再次选择可移除，滚轮最多一个方向。</p>}
          {hasWheel&&<><Toggle label={action.toggle?'保持期间连续滚动':'按住连续滚动'} value={action.repeat_ms!=null} onChange={enabled=>onChange({repeat_ms:enabled?100:null})}/>{action.repeat_ms!=null&&<Range label="滚动间隔" value={action.repeat_ms} min={20} max={2000} step={10} unit=" ms" onChange={repeat_ms=>onChange({repeat_ms})}/>}</>}
        </fieldset>
      </section>
    </div>
    {capture&&<p className={styles.recording} role="status">{capture.kind==='key'?'按下组合键或鼠标按钮，全部松开后完成；也可滚动滚轮。':'同时按住手柄按键或摇杆方向，全部松开后完成。'} Esc 取消录入。{navigation&&gestureLabel&&<> {gestureLabel} · {t('取消录入')}</>}
      {!!capture.preview?.length&&<strong> {capture.kind==='key'?outputLabel(capture.preview.join('+')):inputName(capture.preview.join('+'))}</strong>}</p>}
  </Dialog>;
}
