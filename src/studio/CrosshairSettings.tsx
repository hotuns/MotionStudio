import {useEffect,useState} from 'react';
import {buttonNames,inputLabel,type CrosshairConfig} from '../types';
import {SegmentedControl} from './SegmentedControl';
import s from './ControllerOverlaySettings.module.css';

export function CrosshairSettings({value,busy,displays,save}:{
  value:CrosshairConfig;busy:boolean;displays:{name:string;width:number;height:number}[];
  save:(value:CrosshairConfig)=>void;
}){
  const [draft,setDraft]=useState(value);
  useEffect(()=>setDraft(value),[value,busy]);
  function change(patch:Partial<CrosshairConfig>){
    const next={...draft,...patch};
    setDraft(next);
    save(next);
  }
  function slider(key:'size'|'opacity',min:number,max:number){
    const commit=(el:HTMLInputElement)=>{
      if(!busy&&el.valueAsNumber!==value[key]) change({[key]:el.valueAsNumber});
    };
    return <input type="range" min={min} max={max} disabled={busy} value={draft[key]}
      onChange={e=>setDraft({...draft,[key]:e.target.valueAsNumber})}
      onPointerUp={e=>commit(e.currentTarget)} onKeyUp={e=>commit(e.currentTarget)}
      onPointerCancel={()=>setDraft(value)}/>;
  }
  const n=draft.size,w=Math.min(4,Math.max(1,n/8));
  return <section className={s.section} aria-label="游戏准心">
    <label className={s.switchRow}><input type="checkbox" checked={value.enabled} disabled={busy}
      onChange={e=>change({enabled:e.target.checked})}/>游戏准心</label>
    {value.enabled&&<>
      <div className={s.reticle}>
        <div className={s.preview} aria-label="准心预览">
          <svg width={n} height={n} aria-hidden="true" opacity={draft.opacity/100} color={draft.color}>
            {draft.shape==='cross'?<path d={'M0 '+n/2+'H'+n+'M'+n/2+' 0V'+n} strokeWidth={w} stroke="currentColor"/>:
              <circle cx={n/2} cy={n/2} r={(n-(draft.shape==='ring'?w:0))/2}
                fill={draft.shape==='dot'?'currentColor':'none'} stroke={draft.shape==='ring'?'currentColor':'none'} strokeWidth={w}/>}
          </svg>
        </div>
        <div className={s.appearance}>
          <div className={s.choiceRow}><span>准心样式</span>
            <SegmentedControl value={draft.shape} aria-label="准心样式">
              {([['dot','圆点'],['cross','十字'],['ring','空心圆']] as const).map(([shape,name])=>
                <button type="button" key={shape} disabled={busy} aria-pressed={draft.shape===shape}
                  onClick={()=>change({shape})}>{name}</button>)}
            </SegmentedControl>
          </div>
          <div className={s.sliders}>
            <label>颜色<input type="color" value={draft.color} disabled={busy}
              onInput={e=>setDraft({...draft,color:e.currentTarget.value})}
              onChange={e=>change({color:e.currentTarget.value})}/></label>
            <label><span>大小 · {n} px</span>{slider('size',2,64)}</label>
            <label><span>不透明度 · {draft.opacity}%</span>{slider('opacity',1,100)}</label>
          </div>
        </div>
      </div>
      <div className={s.controls+' '+s.conditions}>
        <label className="studio-field">出现条件<select disabled={busy} value={value.mode}
          onChange={e=>change({mode:e.target.value as CrosshairConfig['mode']})}>
          <option value="always">始终显示</option><option value="hold">按住显示</option><option value="toggle">按一下切换</option>
        </select></label>
        {value.mode!=='always'&&<label className="studio-field">手柄按键<select disabled={busy} value={value.button}
          onChange={e=>change({button:e.target.value})}>
          {['left_trigger','right_trigger',...buttonNames].map(key=><option key={key} value={key}>{inputLabel(key)}</option>)}
        </select></label>}
        <label className="studio-field">显示器<select disabled={busy} value={value.monitor??''}
          onChange={e=>change({monitor:e.target.value||null})}>
          <option value="">跟随前台窗口</option>
          {value.monitor&&!displays.some(d=>d.name===value.monitor)&&<option value={value.monitor}>上次使用的显示器（暂不可用）</option>}
          {displays.map((d,i)=><option key={d.name} value={d.name}>{i+1} · {d.width} × {d.height}</option>)}
        </select></label>
      </div>
      {value.mode!=='always'&&<p className={s.note}>观察输入或启动映射后生效，不影响按键原有动作。扳机行程超过 60% 视为按下。</p>}
    </>}
    <p className={s.note}>独立显示在屏幕中央，鼠标可穿透。建议使用无边框窗口模式。</p>
  </section>;
}
