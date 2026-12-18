import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {controllerInputLabel} from './controller-layout';
import {buttonNames,type UiBindings,type NavCommand,type Status} from '../types';
import {Dialog} from './Controls';
import {OptionDialog} from './OptionPicker';
import {useControllerLayout} from './ControllerLayoutPicker';
import {useGamepadCursor} from './useGamepadCursor';
import {StudioIcon} from './StudioIcon';
import * as dom from './gamepadDom';
import styles from './GamepadNavigation.module.css';
const directions=['up','down','left','right'];
type Edit={element:HTMLInputElement;original:string};
type Keyboard={element:HTMLInputElement|HTMLTextAreaElement;value:string;title:string};
type Choice={element:HTMLSelectElement;options:{value:string;label:string;disabled:boolean}[];original:string;title:string};
export function GamepadNavigation({bindings,active,status,foreground,blocked,onSave,onPlay,onDisable,onGameTab,canPlay,canSave}:{bindings:UiBindings;active:boolean;status?:Status;foreground:boolean;blocked:boolean;onSave:()=>void;onPlay:()=>void;onDisable:()=>void;onGameTab:(tab:'actions'|'gameActions')=>void;canPlay:boolean;canSave:boolean}) {
  const [hint,setHint]=useState(''),[edit,setEdit]=useState<Edit|null>(null),[keyboard,setKeyboard]=useState<Keyboard|null>(null),[choice,setChoice]=useState<Choice|null>(null),[quick,setQuick]=useState(false),[caps,setCaps]=useState(false);
  const enabled=active&&!!status?.device&&foreground;
  const [cursorMode,setCursorMode]=useState(()=>localStorage.getItem('motion-studio-ui-cursor')!=='off');
  const pointing=cursorMode&&enabled&&!blocked&&!edit;
  const cursor=useGamepadCursor(pointing);
  const moveAxis=bindings.swap_sticks?2:0;
  const cursorMoving=pointing&&Math.hypot(status?.axes[moveAxis]??0,status?.axes[moveAxis+1]??0)>0.18;
  const ps=useControllerLayout(status?.device)==='ps';
  const [inGamePanel,setInGamePanel]=useState(false);
  const [dialogHint,setDialogHint]=useState<HTMLElement|null>(null);
  const axis=status?.axes[bindings.swap_sticks?1:3]??0;
  const scrollAxis=!edit&&!keyboard&&!choice&&Math.abs(axis)>0.35 ? axis : 0;
  const scrolling=scrollAxis!==0;
  const live={status,blocked,enabled,onSave,onPlay,onDisable,canPlay,canSave,scrollAxis,cursorMoving,cursor,pointing};
  const latest=useRef(live);latest.current=live;
  const baseline=useRef<number|null>(null),pending=useRef<NavCommand[]>([]),repeat=useRef<{command:NavCommand;next:number}|null>(null),lastFrame=useRef(0),lastDevice=useRef(''),lastZone=useRef('toolbar');
  const animationFrame=useRef<number|null>(null);
  const restore=(el:HTMLElement)=>requestAnimationFrame(()=>{if(el.isConnected&&dom.scope().contains(el))dom.focus(el);});
  useEffect(()=>{
    document.documentElement.dataset.gamepad=enabled?'on':'off';
    baseline.current=status?.navigation_serial??0;pending.current=[];repeat.current=null;
    const frame=enabled?requestAnimationFrame(()=>{
      const root=dom.scope();
      if(!dom.focusedTarget(root))dom.focus(root.querySelector<HTMLElement>('[data-workbench-home]')??dom.targets(root)[0]);
    }):undefined;
    if(!enabled){setChoice(null);setKeyboard(null);setQuick(false);setEdit(null);}
    return()=>{if(frame!==undefined)cancelAnimationFrame(frame);delete document.documentElement.dataset.gamepad;};
  },[enabled,status?.device?.path]);
  useEffect(()=>{
    const serial=status?.navigation_serial??0,path=status?.device?.path??'';
    if(!enabled||blocked||baseline.current===null||serial<baseline.current||path!==lastDevice.current){baseline.current=serial;lastDevice.current=path;pending.current=[];repeat.current=null;return;}
    const fresh=(status?.navigation_events??[]).filter(e=>e.serial>baseline.current!);
    baseline.current=serial;pending.current.push(...fresh.map(e=>e.command));if(pending.current.length>16)pending.current=pending.current.slice(-16);
  },[enabled,blocked,status?.navigation_serial,status?.device?.path]);
  useEffect(()=>{
    if(!enabled)return;
    const update=()=>{
      const el=document.activeElement;
      setDialogHint(el?.closest('dialog[open]')?.querySelector<HTMLElement>('[data-pad-hints]')??null);
      dom.remember(el);
      setHint(dom.label(el));
      setInGamePanel(!!el?.closest('[data-pad-zone="game-tabs"],[data-pad-zone="game-panel"]')&&!el.closest('dialog'));
      lastZone.current=el?.closest<HTMLElement>('[data-pad-zone]')?.dataset.padZone??lastZone.current;
    };document.addEventListener('focusin',update);update();
    let repairFrame:number|undefined;
    const observer=new MutationObserver(()=>{
      if(repairFrame!==undefined||latest.current.blocked)return;
      repairFrame=requestAnimationFrame(()=>{
        repairFrame=undefined;
        if(!latest.current.enabled||latest.current.blocked)return;
        if(latest.current.pointing)latest.current.cursor.refreshHover();
        const root=dom.scope();
        if(dom.focusedTarget(root))return;
        const zone=root.querySelector<HTMLElement>('[data-pad-zone="'+lastZone.current+'"]')??root.querySelector<HTMLElement>('[data-pad-zone="dialog-body"]')??root;
        dom.enterZone(zone);
      });
    });
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','inert','open','disabled','aria-disabled']});
    return()=>{observer.disconnect();if(repairFrame!==undefined)cancelAnimationFrame(repairFrame);document.removeEventListener('focusin',update);};
  },[enabled]);
  useEffect(()=>{
    if(edit?.element.isConnected)edit.element.dataset.padEditing='true';
    return()=>{if(edit)delete edit.element.dataset.padEditing;};
  },[edit]);
  const openKeyboard=(element:HTMLInputElement|HTMLTextAreaElement)=>setKeyboard({element,value:element.value,title:dom.label(element)});
  const openChoice=(element:HTMLSelectElement)=>setChoice({element,options:Array.from(element.options).map(option=>({value:option.value,label:option.text,disabled:option.disabled||(option.parentElement instanceof HTMLOptGroupElement&&option.parentElement.disabled)})),original:element.value,title:dom.label(element)});
  const act=(command:NavCommand)=>{
    if(!latest.current.enabled||latest.current.blocked)return;
    const root=dom.scope();let element=document.activeElement;
    if(directions.includes(command)){
      if(pointing && !latest.current.status?.buttons[bindings.buttons[8+directions.indexOf(command)]])return;
      if(edit&&edit.element.isConnected){
        const el=edit.element,step=Number(el.step)||1,min=el.min===''?-Infinity:Number(el.min),max=el.max===''?Infinity:Number(el.max),sign=command==='left'||command==='down'?-1:1;
        const value=Math.min(max,Math.max(min,(Number(el.value)||0)+step*sign*(command==='up'||command==='down'?10:1)));
        dom.writeValue(el,String(Number(value.toFixed(6))));
      }else dom.move(command as 'up'|'down'|'left'|'right');
      return;
    }
    if(command==='back'){
      if(edit){dom.writeValue(edit.element,edit.original);setEdit(null);return;}
      if(root instanceof HTMLDialogElement){const event=new Event('cancel',{cancelable:true});root.dispatchEvent(event);if(!event.defaultPrevented)root.close();return;}
      const current=element?.closest<HTMLDetailsElement>('details[open]');
      if(current){current.open=false;dom.focus(current.querySelector<HTMLElement>(':scope > summary')??undefined);return;}
      dom.enterZone(root.querySelector<HTMLElement>(element?.closest('[data-pad-zone="game-panel"]')?'[data-pad-zone="game-tabs"]':'[data-pad-zone="sidebar"]'),false);return;
    }
    if(command==='previous_zone'||command==='next_zone'){
      setEdit(null);
      const delta=command==='previous_zone'?-1:1;
      if(root instanceof HTMLDialogElement){
        const tabs=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pad-tabs] [role="tab"]:not(:disabled)'));
        const index=tabs.findIndex(tab=>tab.getAttribute('aria-selected')==='true');
        if(index>=0){const next=tabs[(index+delta+tabs.length)%tabs.length];dom.focus(next);next.click();return;}
      }
      if(!(root instanceof HTMLDialogElement)&&element?.closest('[data-pad-zone="game-tabs"],[data-pad-zone="game-panel"]')){
        const tabs=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pad-zone="game-tabs"] button:not(:disabled)'));
        const index=tabs.findIndex(tab=>tab.getAttribute('aria-current')==='page');
        if(index>=0){const next=tabs[(index+delta+tabs.length)%tabs.length];dom.focus(next);next.click();return;}
      }
      dom.changeZone(delta);return;
    }
    if(command==='sidebar'){if(!(root instanceof HTMLDialogElement))dom.enterZone(root.querySelector('[data-pad-zone="sidebar"]'),false);return;}
    if(command==='save'){if(!(root instanceof HTMLDialogElement)&&latest.current.canSave){setEdit(null);latest.current.onSave();}return;}
    if(command==='menu'){if(!(root instanceof HTMLDialogElement))setQuick(true);return;}
    if(command==='confirm'||command==='edit'){
      if(edit){setEdit(null);return;}
      if(pointing){
        const target=cursor.refreshHover();
        if(!target)return;
        if(command==='confirm')cursor.confirm();
        if(target instanceof HTMLElement)target.focus({preventScroll:true});
        else {target.dispatchEvent(new MouseEvent('click',{bubbles:true}));return;}
        element=target;
      }else element=dom.focusedTarget(root);
      if(!element){dom.focus(dom.targets(root)[0]);return;}
      if(element instanceof HTMLSelectElement){openChoice(element);return;}
      if(element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement){
        if(element.readOnly)return;
        if(element instanceof HTMLInputElement&&['range','number'].includes(element.type)){setEdit({element,original:element.value});return;}
        if(element instanceof HTMLTextAreaElement||['text','search','email','url','password','tel'].includes(element.type)){openKeyboard(element);return;}
      }
      if(command==='confirm'&&element instanceof HTMLElement){
        const section=element.closest('[data-pad-zone="game-tabs"]')?'game-panel':element.closest('[data-pad-zone="sidebar"] nav button[data-destination]')?'content':null;
        element.click();
        if(section)requestAnimationFrame(()=>{
          if(!latest.current.enabled||dom.scope()!==document.body)return;
          const destination=document.querySelector<HTMLElement>('[data-pad-zone="'+section+'"]');
          dom.enterZone(destination?.querySelector<HTMLElement>('[data-pad-zone="game-tabs"]')??destination,false);
        });
      }
    }
  };
  const action=useRef(act);action.current=act;
  useEffect(()=>{
    if(!enabled||blocked){
      if(animationFrame.current!==null)cancelAnimationFrame(animationFrame.current);
      animationFrame.current=null;lastFrame.current=0;pending.current=[];repeat.current=null;
      return;
    }
    if(animationFrame.current!==null||(!pending.current.length&&!repeat.current&&!scrolling&&!cursorMoving))return;
    const tick=(now:number)=>{
      animationFrame.current=null;
      const state=latest.current;
      if(!state.enabled||state.blocked){lastFrame.current=0;return;}
      if(lastFrame.current&&now-lastFrame.current>250){pending.current=[];repeat.current=null;baseline.current=state.status?.navigation_serial??0;}
      const dt=lastFrame.current?Math.min((now-lastFrame.current)/1000,0.05):0;lastFrame.current=now;
      if(state.cursorMoving)state.cursor.move(state.status?.axes[moveAxis]??0,state.status?.axes[moveAxis+1]??0,dt);
      const command=pending.current.shift();
      if(command){action.current(command);repeat.current=directions.includes(command)?{command,next:now+360}:null;}
      const held=state.status?.navigation_held??[];
      if(repeat.current&&!held.includes(repeat.current.command))repeat.current=null;
      if(!command&&repeat.current&&now>=repeat.current.next){action.current(repeat.current.command);repeat.current.next=now+110;}
      if(state.scrollAxis){
        const {x,y}=state.cursor.point.current;
        const scroll=dom.scrollTarget(dom.scope(),state.pointing?document.elementFromPoint(x,y):document.activeElement);
        scroll?.scrollBy({top:state.scrollAxis*750*dt});
      }
      if(pending.current.length||repeat.current||state.scrollAxis||state.cursorMoving)animationFrame.current=requestAnimationFrame(tick);
      else lastFrame.current=0;
    };
    animationFrame.current=requestAnimationFrame(tick);
  },[enabled,blocked,status?.navigation_serial,scrolling,cursorMoving,moveAxis]);
  useEffect(()=>()=>{if(animationFrame.current!==null)cancelAnimationFrame(animationFrame.current);animationFrame.current=null;lastFrame.current=0;},[]);
  const closeKeyboard=()=>{if(keyboard)restore(keyboard.element);setKeyboard(null);};
  const closeChoice=()=>{if(choice)restore(choice.element);setChoice(null);};
  const append=(text:string)=>setKeyboard(current=>{if(!current)return current;const value=current.value+text;return current.element.maxLength>=0&&value.length>current.element.maxLength?current:{...current,value};});
  const inDialog=!!dialogHint?.isConnected;
  const prompt=(key:string,label:string,face=false)=><span className={styles.prompt}><kbd data-face={face}>{key}</kbd>{label}</span>;
  const inputLabel=(key:string)=>controllerInputLabel(key,'xbox',(status?.device?.touchpads??0)>=2,status?.device);
  const keyLabel=(i:number, fallback:string)=>bindings.buttons[i] === [0,1,2,3,4,6,9,10][i] ? fallback : inputLabel(buttonNames[bindings.buttons[i]]);
  const legend=<div className={styles.hint} aria-label="手柄操作提示">
    <strong className={styles.mode}><StudioIcon name="games" size={17}/>手柄模式</strong>
    {blocked?<span>正在录入或处理操作</span>:<>
      {prompt(edit?'↔ / ↕':pointing?(bindings.swap_sticks?'RS':'LS'):'✥',edit?'微调 / 快调':pointing?'移动光标':'移动焦点')}
      {prompt(keyLabel(0,ps?'×':'A'),edit?'完成调整':'确认',true)}
      {prompt(keyLabel(1,ps?'○':'B'),edit?'撤销调整':'返回',true)}
      {prompt(keyLabel(6,ps?'L1':'LB')+' / '+keyLabel(7,ps?'R1':'RB'),inGamePanel&&!inDialog?'切换标签':'切区域')}
      {!edit&&!keyboard&&!choice&&prompt(bindings.swap_sticks?'LS':'RS','滚动')}
      {!inDialog&&canSave&&prompt(keyLabel(3,ps?'△':'Y'),'保存',true)}
      {!inDialog&&prompt(keyLabel(5,ps?'Options':'Menu'),'快捷操作')}
    </>}
    {!blocked&&!pointing&&hint&&<span className={styles.focusLabel} translate="no">{hint}</span>}
  </div>;
  return <>
    {enabled&&(inDialog&&dialogHint?createPortal(legend,dialogHint):legend)}
    {keyboard&&createPortal(<Dialog title="屏幕键盘" description={keyboard.title} onClose={closeKeyboard} onSubmit={()=>{dom.writeValue(keyboard.element,keyboard.value);closeKeyboard();}}
      actions={<><button type="button" className="secondary-btn" onClick={closeKeyboard}>取消输入</button><button type="submit" className="primary-btn">完成输入</button></>}>
      <output className={styles.text} aria-label="待输入文字">{keyboard.value?<span translate="no">{keyboard.value}</span>:'尚未输入'}</output>
      <div className={styles.keys}>{['1234567890','qwertyuiop','asdfghjkl','zxcvbnm','.:\\/_-+'].map((row,i)=><div key={i}>{Array.from(row).map(key=><button type="button" className="secondary-btn" key={key} aria-label={'输入 '+(caps?key.toUpperCase():key)} onClick={()=>append(caps?key.toUpperCase():key)}>{caps?key.toUpperCase():key}</button>)}</div>)}</div>
      <div className={styles.keyTools}><button type="button" className="secondary-btn" onClick={()=>setCaps(!caps)}>{caps?'切为小写':'切为大写'}</button><button type="button" className="secondary-btn" onClick={()=>append(' ')}>空格</button><button type="button" className="secondary-btn" onClick={()=>setKeyboard(current=>current&&{...current,value:Array.from(current.value).slice(0,-1).join('')})}>退格</button><button type="button" className="secondary-btn" onClick={()=>setKeyboard(current=>current&&{...current,value:''})}>清空</button>{keyboard.element instanceof HTMLTextAreaElement&&<button type="button" className="secondary-btn" onClick={()=>append('\n')}>换行</button>}</div>
    </Dialog>,document.body)}
    {choice&&<OptionDialog title="选择选项" description={choice.title} value={choice.original} onClose={closeChoice}
      groups={[{options:choice.options.map(option=>({...option,localize:false}))}]}
      onChoose={value=>{if(!choice.element.matches(':disabled'))dom.writeValue(choice.element,value);closeChoice();}}/>}
    {quick&&createPortal(<Dialog title="手柄快捷操作" onClose={()=>setQuick(false)} actions={<button type="button" className="secondary-btn" onClick={()=>setQuick(false)}>返回界面</button>}>
      <div className={styles.options}>
        <button type="button" className="secondary-btn" aria-pressed={cursorMode} onClick={()=>{
          localStorage.setItem('motion-studio-ui-cursor',cursorMode?'off':'on');
          setCursorMode(!cursorMode);setQuick(false);
        }}>摇杆光标</button>
        <button type="button" className="primary-btn" disabled={!canPlay} onClick={()=>{setQuick(false);onPlay();}}>启用当前配置并继续游戏</button>
        {(['actions','gameActions'] as const).map(tab=><button type="button" key={tab} className="secondary-btn" onClick={()=>{
          setQuick(false);onGameTab(tab);
          requestAnimationFrame(()=>dom.enterZone(document.querySelector('[data-pad-zone="game-panel"]'),false));
        }}>{tab==='actions'?'按键映射':'游戏动作'}</button>)}
        <button type="button" className="secondary-btn" disabled={!canSave} onClick={()=>{setQuick(false);onSave();}}>保存配置</button>
        <button type="button" className="secondary-btn" onClick={()=>{
          setQuick(false);
          document.querySelector<HTMLButtonElement>('[data-profile-picker] button[aria-haspopup="dialog"]')?.click();
        }}>切换当前配置</button>
        <button type="button" className="secondary-btn" onClick={()=>{setQuick(false);onDisable();}}>停用手柄界面操作</button>
      </div><p>{bindings.gesture.map(i=>inputLabel(buttonNames[i])).join(' + ')} · 暂停映射并进入手柄操控，或取消录入</p>
    </Dialog>,document.body)}
  </>;
}
