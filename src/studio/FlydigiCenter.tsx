import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {CoilMix,Device,FlydigiConfig,FlydigiEffect,Profile,Status,FeedbackConfig} from '../types';
import {Range,Toggle} from './Controls';
import {t} from '../i18n';
import s from './DualSenseCenter.module.css';
import f from './FlydigiCenter.module.css';
import {FlydigiTriggers} from './FlydigiTriggers';
import {forPreview} from './flydigi-trigger';
import {nativeFeedback,selectFeedback} from './feedback-device';
import {writeSide,type Side,type Travel} from './trigger-model';

type Model=FlydigiConfig['model'];
type Props={profileId?:string;device?:Device|null;status?:Status;profile:Profile;busy:boolean;layer:boolean;dirty:boolean;
  devices:()=>void;observe:()=>void;canObserve:boolean;save:()=>void;update:(change:(p:Profile)=>void)=>void};
const empty=():FlydigiEffect=>({mode:'off',start:30,strength:35});
const defaults:CoilMix={enhance:true,low_hz:80,high_hz:180,impact:45,triggers:0};
const models={apex4:'八爪鱼 4',apex5:'八爪鱼 5',apex6:'八爪鱼 6 Pro'};
const modes={off:'关闭',game:'跟随游戏',pulse:'击发冲击',buzz:'随行程震动'};
const motors={left_trigger:'左扳机',right_trigger:'右扳机',left_grip:'左握把',right_grip:'右握把'};
type Motor=keyof typeof motors;
type Task={session:number;revision:number;deviceId:number;action:'detect'|'force'|'test';motor?:Motor};

export function FlydigiCenter({profileId,device,status,profile,busy,layer,dirty,devices,observe,canObserve,save,update}:Props){
  const feedback=profile.feedback;
  const selected=!!device?.gamepad&&(device.vendor===0x37d7||device.vendor===0x04b4&&device.product===0x2412)&&device.origin!=='virtual'&&!device.open_error;
  const ready=selected&&status?.state==='observing'&&status.device?.id===device?.id&&status.device?.path===device?.path&&!status.ui_navigation&&!status.binding_capture;
  const [model,select]=useState<Model>(feedback?.flydigi?.model??(device?.vendor===0x04b4?'apex4':feedback?.audio_haptics_enabled||device?.product===0x2502||device?.name?.match(/apex\s*6|八爪鱼\s*6/i)?'apex6':'apex5'));
  const six=model==='apex6';
  const [task,setTask]=useState<Task>();
  const [detected,identify]=useState<Model>();
  const [error,fail]=useState('');
  const [sync,link]=useState(false);
  const [completed,done]=useState<Motor>();
  const triggers:[FlydigiEffect,FlydigiEffect]=feedback?.flydigi?.model===model?feedback.flydigi.triggers:[empty(),empty()];
  function chooseModel(next:Model){
    select(next);
    done(undefined);
    link(false);
    fail('');
  }
  const draft=useRef(triggers);
  useEffect(()=>{draft.current=[forPreview(triggers[0],profile,'left'),forPreview(triggers[1],profile,'right')];},[triggers,profile]);
  function begin(action:Task['action'],motor?:Motor){
    if(!ready||!status||!device)return;
    fail('');done(undefined);
    if(action==='detect')identify(undefined);
    setTask({action,motor,deviceId:device.id,session:Date.now(),revision:status.revision});
  }
  const report=status?.flydigi;
  useEffect(()=>{
    if(!task||task.session!==report?.session)return;
    if(report.error){fail(report.error);setTask(undefined);return;}
    if(report.model){identify(report.model);if(task.action==='detect'){chooseModel(report.model);}}
    if(!report.active){if(report.completed)done(task.motor);setTask(undefined);}
  },[report,task]);
  useEffect(()=>{
    if(!task)return;
    if(!ready||task.revision!==status?.revision||layer||busy){setTask(undefined);return;}
    const {action,motor,revision:expectedRevision,session,deviceId}=task;
    const id={session,expectedRevision,deviceId};
    let closed=false,timer=0,last='',sent=0;
    let pending:Promise<unknown>=Promise.resolve();
    const stop=()=>setTask(current=>current===task?undefined:current);
    function send(){
      if(closed)return;
      if(document.hidden){stop();return;}
      const next=JSON.stringify(action==='force'?{action,apex4:model==='apex4',triggers:draft.current}:{action,motor});
      if(last===next&&performance.now()-sent<400){timer=window.setTimeout(send,65);return;}
      pending=invoke('flydigi_preview',{...id,begin:!last,preview:JSON.parse(next)});
      last=next;sent=performance.now();
      void pending.then(()=>{if(!closed&&action==='force')timer=window.setTimeout(send,65);},e=>{if(!closed){fail(String(e));stop();}});
    }
    send();
    window.addEventListener('blur',stop);
    return ()=>{
      closed=true;clearTimeout(timer);window.removeEventListener('blur',stop);
      void pending.catch(()=>{}).then(()=>invoke('flydigi_preview',{...id,begin:false,preview:null})).catch(()=>{});
    };
  },[task,ready,status?.revision,layer,busy,model]);
  const mix=six?feedback?.flydigi?.mix:undefined;
  const changeMix=(patch:Partial<CoilMix>)=>commit(triggers,undefined,{...defaults,...mix,...patch});
  function commit(pair:[FlydigiEffect,FlydigiEffect],audio?:boolean,mixer:CoilMix|null|undefined=mix,travel?:Partial<Travel>,side?:Side){
    update(p=>{
      const f:FeedbackConfig=p.feedback??{rumble_enabled:true,rumble_gain:1,lightbar_enabled:true};
      if(travel){
        if(side!=='right')writeSide(p,'left',travel);
        if(side!=='left')writeSide(p,'right',travel);
      }
      if(audio!==undefined)f.audio_haptics_enabled=audio;
      else if(different)f.audio_haptics_enabled=false;
      if(!mixer&&!f.audio_haptics_enabled&&pair.every(e=>e.mode==='off'))delete f.flydigi;
      else f.flydigi={model,triggers:pair,...(mixer?{mix:mixer}:{})};
      if(f.flydigi||f.audio_haptics_enabled)selectFeedback(p,f,'flydigi');
      else p.feedback=f;
      for(const l of p.layers??[]){
        const o=l.settings.feedback as Partial<FeedbackConfig>|undefined;
        if(o&&typeof o==='object'){
          delete o.flydigi;delete o.audio_haptics_enabled;
        }
      }
    });
  }
  function edit(side:number,patch:Partial<FlydigiEffect>){
    const next={...triggers[side],...patch};
    if(patch.mode==='game')next.strength=100;
    commit([side===0||sync?next:triggers[0],side===1||sync?next:triggers[1]]);
  }
  const options=(Object.keys(modes) as (keyof typeof modes)[]);
  const native=nativeFeedback(feedback);
  const paused=native||feedback?.feedback_device==='standard';
  const different=feedback?.flydigi?feedback.flydigi.model!==model:!six&&feedback?.audio_haptics_enabled;
  const canTest=ready&&!layer&&!busy&&(!detected||detected===model);
  const channel=status?.feedback?.haptics;
  useEffect(()=>{identify(undefined);done(undefined);},[status?.reconnects,device?.id,device?.path]);
  const rumble=feedback?.rumble_enabled!==false;
  const virtual=profile.virtual_gamepad!=='none';
  const ds5=profile.virtual_gamepad==='dualsense';
  const audio=!paused&&!different&&ds5&&!!feedback?.audio_haptics_enabled;
  const timeout=/APEX command 0xa1 timed out/i.test(channel?.error || (status?.state==='faulted'&&status.message) || '');
  const hasEffects=!!(feedback?.flydigi||feedback?.audio_haptics_enabled);
  function patchRumble(patch:Partial<Pick<FeedbackConfig,'rumble_enabled'|'rumble_gain'|'lightbar_enabled'|'flydigi_brightness'>>){
    update(p=>{
      p.feedback={rumble_enabled:true,rumble_gain:1,lightbar_enabled:true,...p.feedback,...patch};
    });
  }
  return <div className={s.center} data-flydigi-center="">
    <header className={s.heading}>
      <div className={f.device}>
        <h2 translate="no">{selected?device?.name:t('飞智控制中心')}</h2>
        <p>{!selected?'请选择飞智 USB 或 2.4G 接收器的厂商 HID 接口。':!ready?'停止映射并开始观察输入后，可识别型号和测试硬件。':detected?t('已识别')+' · '+t(models[detected]):'识别型号仅查询设备信息。'}</p>
      </div>
      <div className={s.line}>
        <span className={s.profile}>{t('当前配置')} · <b translate="no">{profile.name}</b></span>
        <button type="button" className="ghost-btn" onClick={devices}>设备输入</button>
        <button type="button" className="primary-btn" disabled={busy||!dirty||!!task||layer} onClick={save}>保存配置</button>
      </div>
      <div className={s.line+' '+f.modelRow}>
        <label className={f.model}>手柄型号
          <select value={model} disabled={!!task} onChange={e=>chooseModel(e.target.value as Model)}>
            {Object.entries(models).map(([id,name])=><option value={id} key={id}>{t(name)}</option>)}
          </select>
        </label>
        {task?<button type="button" className="secondary-btn" onClick={()=>setTask(undefined)}>{task.action==='force'?'停止预览':'取消测试'}</button>:
          ready?<button type="button" className="secondary-btn" disabled={busy||layer} onClick={()=>begin('detect')}>识别型号</button>:
          selected&&status?.state==='idle'&&<button type="button" className="secondary-btn" disabled={!canObserve||busy} onClick={observe}>开始观察输入</button>}
        {model==='apex4'&&<span className={s.profile}>八爪鱼 4 请使用 DInput 模式，通过 USB 或 2.4G 接收器连接。</span>}
      </div>
    </header>
    <div className={s.body+' '+f.body}>
      {error&&<p role="alert" className={f.alert}>请确认型号和接口，并关闭其他手柄反馈工具后重试。<br/><span translate="no">{error}</span></p>}
      {layer&&<p className={f.alert} role="alert">请先返回基础层编辑飞智反馈。</p>}
      {detected&&detected!==model&&<p className={f.notice}>所选型号与已连接的手柄不同，仅可编辑配置。</p>}
      {different&&<p className={f.notice}>当前配置使用另一种设备反馈。启用此型号的效果会替换原反馈设置。</p>}
      {paused&&!different&&hasEffects&&<button type="button" className="secondary-btn" disabled={layer||busy} onClick={()=>update(p=>{if(p.feedback)selectFeedback(p,p.feedback,'flydigi');})}>恢复飞智反馈设置</button>}
      <fieldset className={f.settings} disabled={layer||busy}>
        {six&&<div className={f.testRow}>
          <span>{t('四音圈测试')}</span>
          <div className={f.motors} role="group" aria-label="四音圈测试">
            {(Object.keys(motors) as Motor[]).map(m=><button key={m} type="button" className="secondary-btn"
              aria-pressed={task?.motor===m} disabled={!canTest||!!task} onClick={()=>begin('test',m)}>{t(motors[m])}</button>)}
          </div>
          {completed&&<p role="status">{t(motors[completed])+' · '+t('测试波形已发送')}</p>}
        </div>}
        <section className={s.audioBlock}>
          <h3>{six?'游戏与动作反馈':'游戏反馈'}</h3>
          <div className={s.feel}>
            <div className={f.side}>
              <Toggle label="回传普通游戏震动" value={rumble} onChange={rumble_enabled=>patchRumble({rumble_enabled})}/>
              {rumble&&<Range label="普通震动强度" min={0} max={2} step={0.05} unit="×" value={feedback?.rumble_gain??1} onChange={rumble_gain=>patchRumble({rumble_gain})}/>}
            </div>
            <div className={f.side}>
              <Toggle label="跟随 DualSense 触觉反馈" settingPath="feedback.audio_haptics_enabled" value={audio}
                disabled={!ds5} onChange={v=>commit(triggers,v)}/>
              {!ds5?<p>请在当前游戏配置的「输出方式」中选择「虚拟 DualSense（PS5）」，即可启用此项。</p>:
                audio?<Range label={six?'音圈触觉强度':'握把触觉强度'} settingPath="feedback.audio_haptics_gain" min={0} max={2} step={0.05} unit="×" value={feedback.audio_haptics_gain??1} onChange={v=>update(p=>{if(p.feedback)p.feedback.audio_haptics_gain=v;})}/>:
                  six?<p>把游戏原生 DualSense 触觉震动转给飞智八爪鱼 6 Pro 握把（支持有线和无线接收器）。</p>:null}
              {!six&&ds5&&<p>将游戏的左右触觉声道转换为普通握把震动，需开启普通震动回传。</p>}
            </div>
          </div>
          {six&&audio&&timeout&&<p role="alert" className={f.alert}>读取八爪鱼马达状态超时。请关闭飞智空间站网页并退出 xHaptics Engine，再启动映射。若仍超时，请退出 Motion Studio，将手柄关机再开机，然后只打开 Motion Studio 重试。</p>}
          {six&&audio&&channel&&(channel.route?.startsWith('APEX')||channel.error)&&<div role="status" className={f.telemetry}>
            <p>{channel.error?'音圈输出异常':channel.state==='streaming'?'音圈输出已建立':channel.state==='starting'?'正在检查音圈接口':channel.state==='paused'?'音圈输出已暂停':'音圈输出已停止'}</p>
            {channel.error&&<p translate="no">{channel.error}</p>}
            <p>接收音频帧：<span translate="no">{channel.received_frames}</span> · 发送波形包：<span translate="no">{channel.sent_packets}</span> · 缓冲：<span translate="no">{channel.queued_ms} ms</span></p>
          </div>}
          {six&&(rumble||mix)&&<div className={s.feel}>
            <Toggle label="启用四音圈" value={!!mix} onChange={v=>commit(triggers,undefined,v?defaults:null)}/>
            {mix&&rumble&&virtual&&<Toggle label="普通震动增强" value={mix.enhance} onChange={enhance=>changeMix({enhance})}/>}
          </div>}
          {six&&rumble&&<p>{mix?'在按键映射或游戏动作的指令设置中选择触觉强度，再选预设和反馈位置。键鼠映射也可使用。':'启用后可增强游戏震动，并为游戏动作指定触觉预设和反馈位置。'}</p>}
          {mix?.enhance&&rumble&&virtual&&<div className={s.feel}>
              <Range label="低频握把" min={40} max={150} step={5} unit=" Hz" value={mix.low_hz} onChange={low_hz=>changeMix({low_hz})}/>
              <Range label="高频握把" min={151} max={300} step={1} unit=" Hz" value={mix.high_hz} onChange={high_hz=>changeMix({high_hz})}/>
              <Range label="冲击感" min={0} max={100} step={1} unit="%" value={mix.impact} onChange={impact=>changeMix({impact})}/>
              <Range label="同步到扳机" min={0} max={100} step={1} unit="%" value={mix.triggers} onChange={triggers=>changeMix({triggers})}/>
          </div>}
        </section>
        {model!=='apex4'&&<section className={s.audioBlock}>
          <div className={s.feel}>
            <div className={f.side}>
              <Toggle label="回传游戏灯光" disabled={!device?.lightbar||!selected||!['dualshock_4','dualsense'].includes(profile.virtual_gamepad)} value={feedback?.lightbar_enabled!==false} onChange={lightbar_enabled=>patchRumble({lightbar_enabled})}/>
              {!selected||!device?.lightbar?<p>当前接口未报告灯光支持，MS 不会改写手柄板载灯效。</p>:
                !['dualshock_4','dualsense'].includes(profile.virtual_gamepad)&&<p>游戏灯光需要虚拟 DualShock 4 或 DualSense 输出，并由游戏提供。</p>}
            </div>
            {feedback?.lightbar_enabled!==false&&selected&&device?.lightbar&&['dualshock_4','dualsense'].includes(profile.virtual_gamepad)&&<Range label="游戏灯光亮度" min={0} max={100} step={1} unit="%" value={feedback?.flydigi_brightness??100} onChange={flydigi_brightness=>patchRumble({flydigi_brightness})}/>}
          </div>
        </section>}
        {!six?<FlydigiTriggers key={model} profile={profile} profileId={profileId??''} dirty={dirty} device={device} status={status} observe={observe} canObserve={canObserve}
          triggers={triggers} preview={task?.action==='force'} canPreview={canTest&&(!task||task.action==='force')}
          setPreview={v=>v?begin('force'):setTask(undefined)} commit={(pair,travel,side)=>commit(pair,undefined,undefined,travel,side)}/>:
        <section className={s.audioBlock+' '+s.editor}>
          <div className={s.heading}>
            <h3>扳机音圈</h3>
            <div className={s.triggerTools}>
            <Toggle label="左右同步" value={sync} onChange={v=>{link(v);if(v&&!different&&!native)commit([triggers[0],{...triggers[0]}]);}}/>
            </div>
          </div>
        <div className={s.feel}>{triggers.map((e,i)=><div key={i} className={f.side}>
          <label className="studio-field">{i===0?'左扳机':'右扳机'}
            <select value={e.mode} onChange={event=>edit(i,{mode:event.target.value as FlydigiEffect['mode']})}>
              {options.map(m=><option key={m} disabled={m==='game'&&!ds5} value={m}>{t(modes[m])}</option>)}
            </select>
          </label>
          {e.mode!=='off'&&<>
            {e.mode!=='game'&&<Range label="触发位置" min={0} max={90} step={1} value={e.start} unit="%" onChange={start=>edit(i,{start})}/>}
            {e.mode!=='lock'&&<Range label="强度" min={1} max={100} step={1} value={e.strength} unit="%" onChange={strength=>edit(i,{strength})}/>}
          </>}
        </div>)}</div>
        <p>击发冲击每次越过触发位置时响一次。左右扳机同时触发时共用较强的波形。</p>
        </section>}
        {!ds5&&<p>扳机「跟随游戏」需要切换到虚拟 DualSense（PS5）输出。</p>}
        {ds5&&triggers.some(e=>e.mode==='game')&&<p>启动映射后接收游戏扳机效果，实时预览只演示本地手感。</p>}
      </fieldset>
      {hasEffects&&<div className={s.heading+' '+f.footer}>
        <p>设置保存在当前游戏配置中。按键映射仍由 MS 管理。</p>
        <button type="button" className="ghost-btn" disabled={!!task||layer||busy} onClick={()=>commit([empty(),empty()],false,null)}>关闭飞智反馈</button>
      </div>}
    </div>
  </div>;
}
