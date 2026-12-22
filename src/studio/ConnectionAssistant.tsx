import {useId,useMemo,useRef,useState} from 'react';
import {searchSupportedControllers,type ConnectionMethod,type ControllerGuide} from '../controller-catalog';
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
  tested:'MS 实测',driver:'驱动支持',community:'社区方法',unverified:'待验证',standard:'通用说明',
};
export type OpenConnectionTool=(kind:'bluetooth'|'gamepads')=>void;

// A controller's input mode is independent of both its transport and MS output.
// Keep model-specific directions above the fallback, including enhanced XInput.
function ModeGuide() {
  return <details className={styles.modes} open>
    <summary>{t('国产手柄怎么选模式？')}</summary>
    <dl>
      <div><dt>{t('体感 + 独立扩展键')}</dt><dd>
        <strong>{t('优先开启第三方接管')}</strong>
        <p>{t('如果厂商软件提供此选项，先开启，再在 MS 选择厂商专用接口。部分飞智手柄可保留 XInput 模式。')}</p>
        <strong>{t('其次尝试 DInput（D 档）')}</strong>
        <p>{t('没有接管选项或缺少功能时，按说明书切换。能否同时读取两项取决于型号、固件和连接方式。')}</p>
      </dd></div>
      <div><dt>{t('主要用体感')}</dt><dd>
        <strong>{t('PS 或 NS（Switch）模式')}</strong>
        <p>{t('支持体感的型号可尝试这两种模式。背键通常只能复用普通按键，无法单独绑定。')}</p>
      </dd></div>
      <div><dt>{t('只需基础操作')}</dt><dd>
        <strong>{t('Xbox（XInput）模式')}</strong>
        <p>{t('Windows 兼容性好，适合先确认按键、摇杆和扳机能用。标准 XInput 通常没有体感和独立扩展键。')}</p>
      </dd></div>
    </dl>
    <p className={styles.verify}>{t('在手柄或厂商软件中切换模式，游戏配置的输出方式可保持不变。切换后重新检测并选择新接口。')}</p>
  </details>;
}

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
  const results=useMemo(()=>searchSupportedControllers(query,language,method),[query,language,method]);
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
            onClick={()=>choose(item)}><span translate="no">{item.name}</span>
            <small translate="no">{item.mode} · {t(confidence[item.confidence])}</small></button>):
            <p role="status">暂时没有该型号的已核实指引。可以尝试品牌名，或按下方通用步骤连接。</p>}
        </div>
      </div>
      {model&&<div className={styles.details}>
        {otherMode?<p role="status">{t('尚未核实该型号在当前连接方式下的功能。请切换到 {0} 查看已收录的步骤。').replace('{0}',model.connections.map(m=>t(methods[m])).join(' / '))}</p>:
          <><div className={styles.heading}><strong translate="no">{model.mode}</strong><small>{t(confidence[model.confidence])}</small></div>
            <p translate="no">{model.how}</p>
            {model.note&&<p className={styles.note} translate="no">{model.note}</p>}
            <dl><div><dt>体感</dt><dd translate="no">{model.gyro}</dd></div>
              <div><dt>扩展按键</dt><dd translate="no">{model.buttons}</dd></div></dl>
            {model.confidence==='driver'&&<p className={styles.note}>{t('功能依据 MS 内置驱动标注，实际表现取决于固件和所选接口。切换模式后请重新检测。')}</p>}
          </>}
      </div>}
      {!model&&<ol>{instructions[method].map(step=><li key={step}>{step}</li>)}</ol>}
      {method==='bluetooth'&&<button type="button" className="secondary-btn" disabled={busy} onClick={()=>onOpen('bluetooth')}>
        打开 Windows 蓝牙设置<StudioIcon name="arrow" size={15}/></button>}
      {!model&&<ModeGuide/>}
      <details className={styles.help}>
        <summary>还是检测不到手柄？</summary>
        <p>在 Windows 游戏控制器中打开「属性」并按键测试。如果有反应，回到 MS 重新检测。仍无法读取时，请在设备输入中检查接口和读取权限。</p>
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>onOpen('gamepads')}>打开 Windows 游戏控制器</button>
      </details>
    </div>
  </div>;
}
