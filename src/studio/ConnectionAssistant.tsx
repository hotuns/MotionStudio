import {useId,useMemo,useRef,useState} from 'react';
import {searchControllers,type ConnectionMethod,type ControllerGuide} from '../controller-catalog';
import {t,useLanguage} from '../i18n';
import {SegmentedControl} from './SegmentedControl';
import {StudioIcon} from './StudioIcon';
import styles from './ConnectionAssistant.module.css';

const methods:Record<ConnectionMethod,string>={usb:'USB 有线',receiver:'无线接收器',bluetooth:'蓝牙'};
const instructions:Record<ConnectionMethod,string[]>={
  usb:['用支持数据传输的 USB 线直连电脑。仅充电的线无法传输按键。','打开手柄，等待 Windows 识别。若没有反应，请换一条线或换一个 USB 口。'],
  receiver:['插入手柄的原装接收器，将手柄切到接收器档并开机。','等待配对完成。指示灯一直闪烁时，按型号查看配对方法。'],
  bluetooth:['将手柄切到蓝牙档并进入配对状态。按型号查看配对组合键。','在 Windows 蓝牙设置中选择「添加设备 → 蓝牙」，选中你的手柄。'],
};
const confidence:Record<ControllerGuide['confidence'],string>={
  tested:'已实测',driver:'驱动资料',community:'社区方法',unverified:'待验证',standard:'通用说明',
};
export type OpenConnectionTool=(kind:'bluetooth'|'gamepads')=>void;

type Props={
  busy:boolean;hint?:string;onOpen:OpenConnectionTool;onBack?:()=>void;
};

export function ConnectionAssistant({hint,busy,onOpen,onBack}:Props){
  const language=useLanguage();
  const [method,setMethod]=useState<ConnectionMethod>('usb');
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState('');
  const [expanded,expand]=useState(false);
  const listId=useId();
  const input=useRef<HTMLInputElement>(null);
  const results=useMemo(()=>searchControllers(query,language),[query,language]);
  const model=results.find(item=>item.id===selected);
  const otherMode=model&&model.connections.length>0&&!model.connections.includes(method);
  function choose(item:ControllerGuide){
    setSelected(item.id);
    setQuery('');
    if(item.connections.length&&!item.connections.includes(method))setMethod(item.connections[0]);
    expand(false);
    input.current?.focus();
  }
  function clear(){
    setSelected('');setQuery('');expand(false);
    input.current?.focus();
  }
  return <div className={styles.assistant}>
    <div className={styles.heading}>
      <h3>连接手柄</h3>
      {onBack&&<button type="button" className="ghost-btn" onClick={onBack}>返回输入测试</button>}
    </div>
    <div className={styles.guide}>
      {hint&&!model&&<p role="status">{hint}</p>}
      <SegmentedControl value={method} aria-label="连接方式">
        {(Object.keys(methods) as ConnectionMethod[]).map(key=><button type="button" key={key}
          aria-pressed={method===key} onClick={()=>setMethod(key)}>{methods[key]}</button>)}
      </SegmentedControl>
      <div className={styles.search} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))expand(false);}}
        onKeyDown={e=>{if(e.key==='Escape'&&expanded){e.preventDefault();e.stopPropagation();expand(false);input.current?.focus();}}}>
        <div className={styles.field}>
          <StudioIcon name="search" size={17}/>
          <input ref={input} type="text" aria-label="搜索手柄型号" placeholder="搜索品牌或型号，查看模式切换方法" autoComplete="off"
            aria-controls={listId} value={model?.name??query} onClick={e=>{if(model)e.currentTarget.select();expand(true);}}
            onChange={e=>{setSelected('');setQuery(e.target.value);expand(true);}}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==='Enter'||e.key==='ArrowDown'){
                e.preventDefault();
                if(e.key==='Enter'&&query.trim()&&results.length===1)choose(results[0]);
                else if(!expanded)expand(true);
                else document.getElementById(listId)?.querySelector('button')?.focus();
              }
            }}/>
          {(query||model)&&<button type="button" aria-label="清除搜索" onClick={clear}><StudioIcon name="close" size={15}/></button>}
          <button type="button" aria-expanded={expanded} aria-controls={listId}
            onClick={()=>{if(!expanded)setQuery('');expand(!expanded);}}>{expanded?'收起':'全部型号'}</button>
        </div>
        <div id={listId} hidden={!expanded} className={styles.results} onKeyDown={e=>{
          const target=e.target as HTMLButtonElement;
          if(e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault();
            const next=e.key==='ArrowDown'?target.nextElementSibling:target.previousElementSibling??input.current;
            if(next instanceof HTMLElement)next.focus();
          }
        }}>
          {results.length?results.map(item=><button type="button" key={item.id} aria-pressed={selected===item.id}
            onClick={()=>choose(item)}><span translate="no">{item.name}</span><small translate="no">{item.mode}</small></button>):
            <p role="status">没有找到该型号。可以尝试品牌名，或按下方通用步骤连接。</p>}
        </div>
      </div>
      {model&&<div className={styles.details}>
        <div className={styles.heading}><strong translate="no">{model.mode}</strong><small>{confidence[model.confidence]}</small></div>
        {otherMode?<p>{t('该型号的资料推荐使用 {0}，当前连接方式可参考下方通用步骤。').replace('{0}',model.connections.map(m=>t(methods[m])).join(' / '))}</p>:
          <><p translate="no">{model.how}</p>
            {model.note&&<p className={styles.note} translate="no">{model.note}</p>}
            <dl><div><dt>体感</dt><dd translate="no">{model.gyro}</dd></div>
              <div><dt>扩展按键</dt><dd translate="no">{model.buttons}</dd></div></dl>
          </>}
      </div>}
      {(!model||otherMode)&&<ol>{instructions[method].map(step=><li key={step}>{step}</li>)}</ol>}
      {method==='bluetooth'&&<button type="button" className="secondary-btn" disabled={busy} onClick={()=>onOpen('bluetooth')}>
        打开 Windows 蓝牙设置<StudioIcon name="arrow" size={15}/></button>}
      <details className={styles.help}>
        <summary>还是检测不到手柄？</summary>
        <p>在 Windows 游戏控制器中打开「属性」并按键测试。如果有反应，回到 MS 重新检测。仍无法读取时，请在设备输入中检查接口和读取权限。</p>
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>onOpen('gamepads')}>打开 Windows 游戏控制器</button>
      </details>
    </div>
  </div>;
}
