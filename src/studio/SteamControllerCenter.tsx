import {useState} from 'react';
import {t} from '../i18n';
import {buttonNames, type Device, type Profile, type Status, type SteamPadMode, type SteamSettings} from '../types';
import {Toggle} from './Controls';
import {TouchRegions} from './TouchRegions';
import {isSteamController, steamDefaults, steamLabel, steamLink} from './steam-controller';
import s from './SteamControllerCenter.module.css';

type Props={
  profile:Profile;device?:Device|null;status?:Status;layer:boolean;busy:boolean;dirty:boolean;
  canObserve:boolean;observe:()=>void;devices:()=>void;mapping:()=>void;save:()=>void;
  update:(change:(p:Profile)=>void)=>void;
};
type Side=0|1;
const sides=[0,1] as const;
const modes:SteamPadMode[]=['buttons','zones','swipe','mouse','trigger','off'];
function modeName(mode:SteamPadMode,i:Side){
  switch(mode){
    case 'buttons':return t('按键');
    case 'zones':return t('自定义触摸分区');
    case 'swipe':return t('四向滑动');
    case 'mouse':return t(i===0?'滚动':'鼠标');
    case 'trigger':return t(i===0?'压力控制 LT':'压力控制 RT');
    case 'off':return t('关闭');
  }
}
const sensors=[
  ['cap_l','grip_l','left_paddle1','left_paddle2','misc3'],
  ['cap_r','grip_r','right_paddle1','right_paddle2','misc4']
] as const;
const name=(i:Side)=>t(i===0?'左触摸板':'右触摸板');
const pct=(x:number)=>Math.round(x*100)+'%';

export function SteamControllerCenter({profile,device,status,layer,busy,dirty,canObserve,observe,devices,mapping,save,update}:Props){
  const [side,choose]=useState<Side>(0);
  const selected=isSteamController(device);
  const live=selected&&status?.device?.path===device?.path&&status?.device?.id===device?.id
    &&!status?.ui_navigation&&(status?.state==='running'||status?.state==='observing')?status:undefined;
  const native=!!live?.device?.buttons.includes('cap_l');
  const settings=profile.touchpad?.steam;
  const value=settings??steamDefaults();
  const pad=(i:Side)=>live?.touches?.[i]?.find(c=>c.active);
  const down=(id:typeof buttonNames[number])=>!!live?.buttons[buttonNames.indexOf(id)];
  const locked=busy||layer;
  function patch(change:(v:SteamSettings)=>void){
    if(locked||!selected)return;
    update(p=>{
      p.touchpad??={enabled:false,pointer_speed:1,scroll_speed:1,natural_scroll:true};
      const next=p.touchpad.steam??steamDefaults();
      change(next);
      p.touchpad.steam=next;
    });
  }
  const mode=value.modes[side];
  return <div className={s.center} data-steam-controller="">
    <header className={s.head}>
      <div><h2>Steam Controller 2</h2>
        <p>{selected&&device?<>{steamLink(device.product)} · {native?t('原生 HID'):live?t('通用 SDL 输入'):t('未开始观察')}</>:t('选择 Steam Controller 2 后可查看双板压力和握持状态。')}</p>
      </div>
      <div className={s.actions}>
        <button className="ghost-btn" type="button" onClick={devices}>设备输入</button>
        {selected&&!live&&<button className="secondary-btn" type="button" disabled={!canObserve||busy} onClick={observe}>观察输入</button>}
        {selected&&<button className="primary-btn" type="button" disabled={locked||!dirty} onClick={save}>保存配置</button>}
      </div>
    </header>
    {selected&&<>
      {live&&!native&&<p role="status" className={s.warning}>当前使用通用 SDL 输入。请检查原生 HID 接口是否被占用，停止后重新连接。专属设置暂不生效。</p>}
      {layer&&<p className={s.warning}>请切回基础层修改双板设置。</p>}
      <div className={s.body}>
        <section className={s.live}>
          <div className={s.title}><h3>实时输入</h3><span className={s.liveState} data-on={!!live}>{live?t('已连接'):t('等待输入')}</span></div>
          <div className={s.pads}>
            {sides.map(i=>{
              const c=pad(i);
              const pressed=down(i===0?'touchpad':'misc2');
              return <button key={i} type="button" aria-pressed={i===side} onClick={()=>choose(i)} className={s.pad}>
                <strong>{name(i)}</strong>
                <span className={s.surface} data-pressed={pressed}>
                  {c?<i style={{left:pct(c.x),top:pct(c.y)}}/>:<span>{t('未触摸')}</span>}
                </span>
                <span className={s.pressure}><span>{pressed?t('已按下'):t('压力')}</span><b>{native?pct(c?.pressure??0):'—'}</b></span>
                <span className={s.meter}><i style={{width:pct(native?c?.pressure??0:0)}}/></span>
              </button>;
            })}
          </div>
          <div className={s.keys}>
            {sensors[0].map((_,i)=>sides.map(j=>{
              const id=sensors[j][i];
              return <span key={id} data-active={down(id)}>{steamLabel(id)}</span>;
            }))}
            <span data-active={down('guide')}>Steam</span><span data-active={down('misc1')}>三点键</span>
          </div>
          <p>握把感应和摇杆触摸可以绑定动作、切换配置层，也可以作为体感启停键。</p>
          <button className="secondary-btn" type="button" onClick={mapping} disabled={busy}>前往按键映射</button>
        </section>
        <section className={s.editor}>
          <div className={s.title}><h3>双板设置</h3><span className={s.profile} translate="no">{profile.name}</span></div>
          <div className={s.tabs}>{sides.map(i=><button key={i} type="button" onClick={()=>choose(i)} aria-pressed={side===i}>{name(i)}</button>)}</div>
          <fieldset disabled={locked}>
            {!settings&&<p>当前沿用通用触摸板设置。修改后，本配置在 SC2 上改用独立双板设置。</p>}
            <label className={s.mode}>工作模式
              <select value={settings?mode:''} onChange={e=>patch(v=>{
                v.modes[side]=e.target.value as SteamPadMode;
              })}>
                {!settings&&<option disabled value="">沿用通用设置</option>}
                {modes.map(m=><option key={m} value={m}>{modeName(m,side)}</option>)}
              </select>
            </label>
            {mode==='zones'&&<TouchRegions key={side} side={side} value={value.layouts[side]}
              touches={[live?.touches?.[side]??[]]} onChange={layout=>patch(v=>{v.layouts[side]=layout;})}/>}
            {mode==='buttons'&&settings&&<p>在按键映射里选择触摸板，可分别绑定触摸和按下。</p>}
            {mode==='trigger'&&<p>压力与同侧实体扳机取较大值，需使用虚拟手柄输出。</p>}
            {mode==='mouse'&&<p>{t(side===0?'左板单指滚动，按下为鼠标右键。':'右板单指移动，按下为鼠标左键。')}</p>}
            {mode!=='off'&&<>
              {mode!=='trigger'&&mode!=='swipe'&&<label className={s.force}>
                <span>按下阈值<b>{value.force[side]?pct(value.force[side]):t('手柄默认')}</b></span>
                <input type="range" min="0" max="100" step="1" value={Math.round(value.force[side]*100)}
                  onChange={e=>patch(v=>{v.force[side]=Number(e.target.value)/100;})}/>
              </label>}
              <Toggle label="按下与释放反馈" value={value.click[side]} onChange={on=>patch(v=>{v.click[side]=on;})}/>
              <Toggle label="滑动刻度反馈" value={value.motion[side]} onChange={on=>patch(v=>{v.motion[side]=on;})}/>
            </>}
            <h4>手柄反馈</h4>
            <Toggle label="扳机段落反馈" value={value.trigger_click} onChange={on=>patch(v=>{v.trigger_click=on;})}/>
            <Toggle label="握把高清震动" value={value.hd} onChange={on=>patch(v=>{v.hd=on;})}/>
            <p>反馈在启动映射后生效。握把震动跟随游戏的震动回传。</p>
            {settings&&<button type="button" className="ghost-btn" onClick={()=>update(p=>{if(p.touchpad)delete p.touchpad.steam;})}>恢复通用触摸板设置</button>}
          </fieldset>
        </section>
      </div>
    </>}
  </div>;
}
