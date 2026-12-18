import type {Device,Profile,Status,FeedbackConfig,TouchpadConfig} from '../types';
import {HapticLab} from './HapticLab';
import {Range,Toggle} from './Controls';
import {settingStyles} from './SettingLayout';
import styles from './MotionControls.module.css';
export const feedbackConfig=(profile:Profile)=>({rumble_enabled:true,rumble_gain:1,lightbar_enabled:true,...profile.feedback,audio_haptics_enabled:profile.feedback?.audio_haptics_enabled??false,audio_haptics_gain:profile.feedback?.audio_haptics_gain??1});
export const touchpadConfig=(profile:Profile):TouchpadConfig=>({enabled:false,pointer_speed:1,scroll_speed:1,natural_scroll:true,...profile.touchpad});
type Props={center?:boolean;canProbe?:boolean;profileId?:string;profile:Profile;device?:Device|null;status?:Status;layerMode?:boolean;update:(change:(profile:Profile)=>void)=>void};

export function FeedbackSettings({center,canProbe,profileId,profile,device,status,layerMode,update}:Props){
 const config=feedbackConfig(profile),runtime=status?.feedback;
 const native=profile.virtual_gamepad==='dualsense'&&!!(config.dualsense_bt_haptics||config.dualsense_triggers||config.dualsense_speaker);
 const set=<K extends keyof FeedbackConfig>(key:K,value:FeedbackConfig[K])=>update(p=>{const next={...feedbackConfig(p),[key]:value};
  if(key==='audio_haptics_enabled'&&value){
   next.rumble_enabled=true;
   next.dualsense_triggers=false;
   next.dualsense_speaker=false;
   next.dualsense_bt_haptics=false;
  }
  p.feedback=next;});
 const setNative=(enabled:boolean)=>update(p=>{
  const next=feedbackConfig(p);
  next.dualsense_speaker=enabled;
  next.dualsense_triggers=enabled;
  next.dualsense_bt_haptics=enabled;
  next.rumble_enabled=false;
  if(enabled)next.audio_haptics_enabled=false;
  p.feedback=next;
  for(const layer of p.layers??[]){
   const overrides=layer.settings.feedback;
   if(overrides&&typeof overrides==='object'){
    const feedback=overrides as Partial<FeedbackConfig>;
    delete feedback.dualsense_speaker;
    delete feedback.dualsense_triggers;
    delete feedback.dualsense_bt_haptics;
    if(enabled){delete feedback.rumble_enabled;delete feedback.audio_haptics_enabled;}
   }
  }
 });
 const showPreview=!layerMode&&profile.virtual_gamepad!=='none';
 return <div className={center?[styles.peripherals,styles.feedback,settingStyles.editorGrid].join(' '):styles.peripherals} data-preview={showPreview}>
  {!center&&<p className={styles.hint}>把游戏发给虚拟手柄的震动和灯光传回实体手柄。Xbox 支持震动，DualShock 4 / DualSense 还支持灯光，实际效果取决于手柄硬件。</p>}
  <div className={center?styles.forward:settingStyles.fieldGrid}>
   {center&&<h3>游戏震动与灯光</h3>}
   {center&&profile.virtual_gamepad==='dualsense'&&<div>
    <Toggle label="DualSense 原生反馈" settingPath="feedback.dualsense_bt_haptics" disabled={layerMode} value={native} onChange={setNative}/>
    <p className={styles.hint}>同时转发游戏的震动指令、触觉波形、自适应扳机和扬声器音效。实际播放效果取决于游戏和手柄固件。</p>
    {native&&<Range label="音圈触觉强度" settingPath="feedback.audio_haptics_gain" value={config.audio_haptics_gain} min={0} max={2} step={0.05} unit="×" onChange={v=>set('audio_haptics_gain',v)}/>}
   </div>}
   {!native&&<div>
    <Toggle label="回传普通游戏震动" settingPath="feedback.rumble_enabled" value={config.rumble_enabled} onChange={v=>set('rumble_enabled',v)}/>
    {config.rumble_enabled&&<Range label="普通震动强度" settingPath="feedback.rumble_gain" value={config.rumble_gain} min={0} max={2} step={0.05} unit="×" onChange={v=>set('rumble_gain',v)}/>}
   </div>}
   <Toggle label="回传游戏灯光" settingPath="feedback.lightbar_enabled" value={config.lightbar_enabled} onChange={v=>set('lightbar_enabled',v)}/>
   {center&&<p className={styles.hint}>游戏灯光需要虚拟 DualShock 4 或 DualSense 输出，并由游戏提供。</p>}
  </div>
  {(!center||config.audio_haptics_enabled)&&profile.virtual_gamepad==='dualsense'&&<>
   <Toggle label="APEX 6 Pro 音圈触觉（实验性）" settingPath="feedback.audio_haptics_enabled" disabled={layerMode} value={config.audio_haptics_enabled} onChange={v=>set('audio_haptics_enabled',v)}/>
   {layerMode&&<p className={styles.hint}>音圈输出开关在基础层设置，配置层可以调整触觉强度。</p>}
   <p className={styles.hint}>把游戏原生 DualSense 触觉震动转给飞智八爪鱼 6 Pro 握把（支持有线和无线接收器）。</p>
   {config.audio_haptics_enabled && /APEX command 0xa1 timed out/i.test(runtime?.haptics?.error || (status?.state==='faulted' && status.message) || '') &&
    <p role="alert">读取八爪鱼配置槽超时。请关闭飞智空间站网页并退出 xHaptics Engine，再启动映射。若仍超时，请退出 Motion Studio，将手柄关机再开机，然后只打开 Motion Studio 重试。</p>}
   <p className={styles.hint}>请先在「输出与隐藏」安装虚拟输出驱动。游戏音频仍可输出到耳机或音箱。</p>
   {config.audio_haptics_enabled&&<Range label="音圈触觉强度" settingPath="feedback.audio_haptics_gain" value={config.audio_haptics_gain} min={0} max={2} step={0.05} unit="×" onChange={v=>set('audio_haptics_gain',v)}/>}
   {runtime?.haptics&&<div role="status">
    <p>{runtime.haptics.error?'音圈输出异常':runtime.haptics.state==='streaming'?'音圈输出已建立':runtime.haptics.state==='starting'?'正在检查音圈接口':runtime.haptics.state==='paused'?'音圈输出已暂停':'音圈输出已停止'}</p>
    {runtime.haptics.error&&<p>{runtime.haptics.error}</p>}
    <p>接收音频帧：<span translate="no">{runtime.haptics.received_frames}</span> · 发送波形包：<span translate="no">{runtime.haptics.sent_packets}</span> · 缓冲：<span translate="no">{runtime.haptics.queued_ms} ms</span></p>
   </div>}
  </>}
  {showPreview&&<HapticLab center={center} key={profile.virtual_gamepad+'/'+native+'/'+config.audio_haptics_enabled}
    canProbe={canProbe} profileId={profileId} status={status} device={device} native={native}
    apex={profile.virtual_gamepad==='dualsense'&&config.audio_haptics_enabled} rumble={!native&&config.rumble_enabled}
    value={config.haptic_tuning} onChange={v=>set('haptic_tuning',v)}/>}
  <div className={center?styles.feedbackStatus:styles.feedbackNotes}>
  {device&&<p className={styles.hint}>所选接口：{device.rumble?'支持震动':'未报告震动支持'} · {device.lightbar?'支持灯光':'未报告灯光支持'}</p>}
  {profile.virtual_gamepad==='none'?<p className={styles.hint}>选择虚拟手柄输出后，游戏反馈回传才会运行。</p>:runtime?.active&&!status?.haptic_probe?.running?<p role="status">{runtime.awaiting_new_command?'等待新的游戏反馈':'正在回传游戏反馈'} · <span translate="no">{Math.round(runtime.rumble[0]*100)}% / {Math.round(runtime.rumble[1]*100)}%</span></p>:null}
  {!center&&<p className={styles.hint}>停止映射、断连或录键时会自动停震，防止手柄一直震不停。</p>}
  </div>
 </div>;
}

export function TouchpadSettings({profile,device,status,update,center}:Props){
 const config=touchpadConfig(profile);
 const set=<K extends keyof TouchpadConfig>(key:K,value:TouchpadConfig[K])=>update(p=>{p.touchpad={...touchpadConfig(p),[key]:value};});
 const native=profile.virtual_gamepad==='dualsense' && !!config.passthrough;
 const output = status?.emitting && status.output_gamepad?.connected ? status.output_preview?.pad : null;
 const points = output?.touches?.flatMap((xy, slot) => {
  if (!xy) return [];
  const unit=(v:number)=>v/(v<0?32768:32767);
  const x=Math.min(1919,Math.round((1+unit(xy[0]))*960));
  const y=Math.min(1079,Math.round((1-unit(xy[1]))*540));
  return [<span key={slot}> #{slot+1} ({x}, {y}) </span>];
 });
 const count=Math.min(2,Math.max(1,device?.touchpads??0));
 return <section className={styles.peripherals} data-setting-section="touch-general">
  {center&&profile.virtual_gamepad==='dualsense' && <Toggle label="触摸板透传" value={native} onChange={v=>update(p=>{
   const current=touchpadConfig(p);
   p.touchpad={...current,passthrough:v,enabled:v?false:current.enabled};
  })}/>}
  {native && <p className={styles.hint}>双指触控和触摸板按下会传给虚拟 DualSense，也可以用于体感启停。透传期间暂停触摸板鼠标和滑动手势。</p>}
  {!native && <><Toggle label="启用触摸板鼠标" value={config.enabled} onChange={v=>set('enabled',v)}/>
  <p className={styles.hint}>单指移光标、轻点左键，双指滚动、轻点右键，按住触摸板可拖动。双触摸板手柄默认左板滚、右板移，双板同按为中键。</p>
  {config.enabled&&<><div className={settingStyles.fieldGrid}>
   <Range label="触摸板指针速度" value={config.pointer_speed} min={0.1} max={5} step={0.05} unit="×" onChange={v=>set('pointer_speed',v)}/>
   <Range label="触摸板滚动速度" value={config.scroll_speed} min={0.1} max={5} step={0.05} unit="×" onChange={v=>set('scroll_speed',v)}/>
  </div><Toggle label="自然滚动" value={config.natural_scroll} onChange={v=>set('natural_scroll',v)}/>
  <p className={styles.hint}>保存后生效。开启时如果手指正好放在板上，抬起再放才会响应，避免误触。动作映射里的触摸板按键照常生效。</p></>}
  <details><summary>触摸板方向手势</summary>
   <p className={styles.hint}>在动作映射里选「触摸板上滑／下滑／左滑／右滑」就能把滑动绑成任意按键，不需要开启触摸板鼠标。</p>
   <p className={styles.hint}>手指划过约 1/5 面板距离就会触发该方向，并一直按住直到松手抬指，适合绑成翻页、切武器等（建议用默认的按住触发）。</p>
  </details></>}
  <details><summary>实时触摸预览</summary>
   <p className={styles.hint}>{device?.touchpads?'当前接口已报告触摸板，预览保留原始触点。':'当前接口未报告触摸板。可以先保存设置，连接支持触摸坐标的接口后使用。'}</p>
   <div className={styles.grid}>{Array.from({length:count},(_,pad)=><svg key={pad} viewBox="0 0 320 180" role="img" aria-label={pad===0?'触摸板 1 预览':'触摸板 2 预览'} style={{width:'100%',maxWidth:480,background:'var(--bg-input)',border:'1px solid var(--panel-border)',borderRadius:'var(--section-radius)'}}>
    {[0,1].map(finger=>{const contact=status?.touches?.[pad]?.[finger];return contact?.active?<g key={finger}><circle cx={16+contact.x*288} cy={16+contact.y*148} r={10} fill="var(--accent)"/><text x={16+contact.x*288} y={20+contact.y*148} textAnchor="middle" fill="var(--btn-primary-text)" fontSize="12">{finger+1}</text></g>:null;})}
   </svg>)}</div>
   {native && <p><strong>虚拟手柄输出</strong> {output ? <>{points?.length ? points : <span>无触点</span>}{output.touchpad_click && <> · <span>触摸板按下</span></>}</> : <span>等待映射输出</span>}</p>}
  </details>
 </section>;
}
