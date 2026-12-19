import {useNavigationMotion} from './useStudioMotion';
import {useEffect,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {ControllerLights,Status} from '../types';
import {t} from '../i18n';
import {BluetoothMic,TestButtons,useAudioTest} from './BluetoothAudio';
import {Range} from './Controls';
import {settingStyles} from './SettingLayout';
import {CenterTriggers,type TriggerEditor} from './CenterTriggers';
import s from './DualSenseCenter.module.css';

const defaults:ControllerLights={mode:'game',color:[45,137,255],brightness:60,period_secs:4,player_battery:false,player:null,mic_led:null};
const modes = [['game','跟随游戏'],['solid','常亮'],['breathe','呼吸'],['rainbow','彩虹循环'],['pressure','扳机深度联动'],['layer','映射层联动'],['battery','电量联动']] as const;
const hex=(rgb:number[])=>'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');

type Output='speaker'|'headphones';
const outputLabels={speaker:'手柄扬声器',headphones:'手柄耳机'};
type SpeakerProps={speakerVolume?:number;onSpeakerApplied?:(value:number)=>void};
function ControllerOutput({deviceId,bt,speakerVolume=25,onSpeakerApplied}:SpeakerProps&{deviceId:number;bt?:Status}){
  const test=useAudioTest(deviceId,bt);
  const [levels,setLevels]=useState({speaker:speakerVolume,headphones:15});
  const [sending,send]=useState<Output|null>(null);
  const [sent,ack]=useState<{output:Output;volume:number}>();
  const [error,fail]=useState('');
  async function apply(output:Output){
    const volume=levels[output];
    send(output);fail('');ack(undefined);
    try{
      await invoke('dualsense_output',{deviceId,output,volume});
      if(output==='speaker')onSpeakerApplied?.(volume);
      ack({output,volume});
    }catch(e){fail(String(e)==='Speaker volume not saved'
      ?t('音量已应用到手柄，但保存失败。请检查设置目录写入权限后重试。')
      :t('音频设置发送失败，请检查手柄连接并确认已更新主程序。'));}finally{send(null);}
  }
  return <><div className={s.audioBlock}>
    <h3>{bt?'蓝牙音频输出':'手柄输出'}</h3>
    {onSpeakerApplied&&<p>应用后，所有游戏通过 DualSense 原生反馈播放的扬声器音效都会使用此音量。设为 0% 可静音。</p>}
    {bt&&<p>测试将使用下方音量，耳机请接入手柄的 3.5 mm 插孔。测试音先左后右，请从低音量开始。</p>}
    {!bt&&<p>选择一路应用，手柄会切换输出。滑杆是待发送值，无法读取手柄当前音量。</p>}
    <div className={s.channels}>
      {(['speaker','headphones'] as const).map(output=><div key={output}>
        <Range label={outputLabels[output]} value={levels[output]} min={0} max={100} step={1} unit="%"
          onChange={v=>setLevels(current=>({...current,[output]:Math.round(v)}))}/>
        <div className={s.line}>
        <button className="secondary-btn" type="button" disabled={!!sending||test.busy} onClick={()=>void apply(output)}>
          {sending===output?'正在发送…':output==='speaker'?'应用到扬声器':'应用到耳机'}
        </button>
        {bt&&<TestButtons test={test} output={output} volume={levels[output]}/>}
        </div>
      </div>)}
    </div>
    {(!bt||sent)&&<p role="status">{sent?t('已发送至{0} · {1}%').replace('{0}',t(outputLabels[sent.output])).replace('{1}',String(sent.volume)):t('耳机需接入手柄的 3.5 mm 插孔。')}</p>}
    {error&&<p role="alert">{error}</p>}
  </div>
  {bt&&<BluetoothMic test={test} observe={bt.state==='observing'&&!bt.emitting}/>}</>;
}

function AudioEndpoint({deviceId,mic}:{deviceId:number;mic:boolean}) {
  const [audio,set]=useState<[boolean,number]|null>();
  const [busy,lock]=useState(false),[error,fail]=useState('');
  const request=(mute?:boolean,volume?:number)=>invoke<[boolean,number]|null>('dualsense_audio',{deviceId,mic,mute,volume});
  useEffect(()=>{
    let disposed=false;
    void request().then(value=>{if(!disposed)set(value);},e=>{if(!disposed)fail(String(e));});
    return ()=>{disposed=true;};
  },[deviceId,mic]);
  async function change(mute?:boolean,volume?:number){
    lock(true);fail('');
    try{set(await request(mute,volume));}catch(e){fail(String(e));}finally{lock(false);}
  }
  const label=mic?'手柄麦克风':'Windows 播放音量';
  return <div className={s.endpoint}>
    {audio?<Range label={label} value={audio[1]} min={0} max={100} step={1} unit="%"
      onChange={v=>{if(!busy)set([audio[0],Math.round(v)]);}}/>:<strong>{t(label)}</strong>}
    {!audio&&<p>{audio===null?'未发现此手柄的音频设备，可尝试 USB 连接后刷新。':error?'读取失败':'正在读取…'}</p>}
    <div className={s.line}>
      {audio&&<>
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void change(undefined,audio[1])}>应用音量</button>
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void change(!audio[0])}>{audio[0]?'取消静音':'静音'}</button>
      </>}
      <button type="button" className="ghost-btn" disabled={busy||(!error&&audio===undefined)} onClick={()=>void change()}>刷新</button>
    </div>
    {audio?.[0]&&<p role="status">当前已静音</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

const panels=[['lights','灯光与指示灯'],['triggers','自适应扳机'],['feedback','游戏反馈'],['touch','触控设置'],['audio','手柄音频']] as const;
export type CenterPanel=typeof panels[number][0];
type Props=SpeakerProps&{initial?:CenterPanel;editor?:TriggerEditor;touch?:ReactNode;status?:Status;value?:ControllerLights;busy:boolean;save:(lights:ControllerLights)=>void;
  devices:()=>void;triggers:()=>void;children?:ReactNode;profile?:string};
export function DualSenseCenter({status,value,busy,save,devices,triggers,children,profile,initial,editor,touch,speakerVolume,onSpeakerApplied}:Props) {
  const [panel,show]=useState<CenterPanel>(initial??'lights');
  const motion=useNavigationMotion<HTMLDivElement>(panel,true);
  const [lights,edit]=useState(value??defaults);
  const saved=JSON.stringify(value??defaults);
  useEffect(()=>{edit(value??defaults)},[saved]);
  const device=status?.device;
  const supported=device?.origin==='physical'&&device.vendor===0x054c&&[0x0ce6,0x0df2].includes(device.product)&&device.gamepad
    &&status?.state!=='waiting'&&status?.state!=='faulted';
  const custom=lights.mode!=='game';
  const patch=(next:Partial<ControllerLights>)=>edit({...lights,...next});
  const dirty=JSON.stringify(lights)!==saved;
  return <div className={s.center} data-dualsense-center="">
    <header className={s.heading}>
        <div><h2 translate="no">{supported?device.name:'DualSense / DualSense Edge'}</h2>
          {(!supported||panel==='lights')&&<p>{supported?(status?.emitting?'映射运行中，保存灯光后生效。':'启动映射后应用灯光。'):'请在设备输入中选择实体 DualSense 或 Edge 并开始观察。'}</p>}</div>
        <div className={s.line}>
          {profile&&panel!=='lights'&&panel!=='audio'&&<span className={s.profile} title={t('以下选项与当前游戏配置共用，修改后请保存或应用配置。')}>{t('当前配置')} · <b translate="no">{profile}</b></span>}
          <button type="button" className="ghost-btn" onClick={devices}>设备输入</button>
        </div>
    </header>
    <div ref={motion.nav} className={s.tabs} role="group" aria-label="DualSense 控制中心">
      {panels.map(([id,label])=><button key={id} type="button" aria-pressed={panel===id}
        onClick={()=>show(id)}>{t(label)}{id==='lights'&&dirty?' •':''}</button>)}
    </div>
    {panel==='lights'&&<section className={s.body}>
      <div className={s.heading}><p>灯光设置适用于所有配置中的实体 DualSense。停止映射或禁用插件后释放控制。</p>
        <div className={s.line}>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>edit(defaults)}>恢复默认</button>
          <button type="button" className="primary-btn" disabled={busy||!dirty} onClick={()=>save(lights)}>保存灯光</button>
        </div>
      </div>
      {status?.light_error&&<p role="alert" className={s.alertBox}>手柄灯光写入失败，请检查连接或恢复默认灯光。</p>}
      <fieldset disabled={busy} className={s.fields}>
        <label>灯条模式<select value={lights.mode} onChange={e=>patch({mode:e.target.value as ControllerLights['mode']})}>
          {modes.map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
        </select></label>
        {custom&&<>
          {lights.mode!=='rainbow'&&<label>灯条颜色<input type="color" value={hex(lights.color)} onChange={e=>patch({color:e.target.value.slice(1).match(/../g)!.map(v=>parseInt(v,16))})}/></label>}
          {['rainbow','breathe'].includes(lights.mode)&&<label>循环周期<div className={s.line}>
            <input type="range" min="1" max="20" value={lights.period_secs} onChange={e=>patch({period_secs:Number(e.target.value)})}/><span className={s.rangeValue}>{lights.period_secs} s</span>
          </div></label>}
          <label>灯条亮度<div className={s.line}><input type="range" min="0" max="100" value={lights.brightness} onChange={e=>patch({brightness:Number(e.target.value)})}/><span className={s.rangeValue}>{lights.brightness}%</span></div></label>
        </>}
        <label>玩家指示灯<select value={lights.player_battery?'battery':lights.player??''}
          onChange={e=>patch({player_battery:e.target.value==='battery',player:!e.target.value||e.target.value==='battery'?null:Number(e.target.value)})}>
          <option value="battery">电量联动</option>
          <option value="">不接管</option><option value="0">关闭</option>{[1,2,3,4].map(n=><option key={n} value={n}>P{n}</option>)}
        </select></label>
        <label>麦克风指示灯<select value={lights.mic_led??''} onChange={e=>patch({mic_led:e.target.value===''?null:Number(e.target.value)})}>
          <option value="">不接管</option><option value="0">关闭</option><option value="1">常亮</option><option value="2">呼吸</option>
        </select></label>
      </fieldset>
      <div className={s.hintList}>
        {lights.mode==='pressure'&&<p>取左右扳机中较深的行程，从所选颜色逐渐过渡到红色。</p>}
        {lights.player_battery&&<p>每格代表 25% 电量。无法读取电量时不接管玩家灯。</p>}
        {lights.mode==='layer'&&<p>启用映射层时显示紫色，回到基础层时恢复所选颜色。</p>}
        {lights.mode==='battery'&&<p>电量超过 50% 显示绿色，21–50% 显示橙色，20% 及以下显示红色。无法读取电量时使用所选颜色。</p>}
        <p>麦克风指示灯仅控制灯光，不改变录音状态。</p>
      </div>
    </section>}
    {panel==='audio'&&editor?.canObserve&&!status?.emitting&&status?.state!=='observing'&&
      <div className={s.body}><div><button className="primary-btn" type="button" disabled={busy} onClick={editor.onObserve}>开启观察</button></div></div>}
    {panel==='audio'&&supported&&(status?.state==='running'||status?.state==='observing')&&<section className={s.body+' '+settingStyles.editorGrid} key={device.id}>
      <ControllerOutput deviceId={device.id} speakerVolume={speakerVolume} onSpeakerApplied={onSpeakerApplied}
        bt={status?.power?.connection==='bluetooth'?status:undefined}/>
      {status?.power?.connection!=='bluetooth'&&<div className={s.audioBlock}>
        <div className={s.heading}><h3>Windows 音频设备</h3>
          <button type="button" className="ghost-btn" onClick={()=>show('lights')}>麦克风指示灯设置</button>
        </div>
        <p>只调整此手柄对应的 Windows 音频设备，不切换系统默认设备。</p>
        <div className={s.channels}>
          <AudioEndpoint deviceId={device.id} mic={false}/>
          <AudioEndpoint deviceId={device.id} mic/>
        </div>
      </div>}
    </section>}
    {panel!=='lights'&&panel!=='audio'&&!editor&&<section className={s.body}>请先选择配置</section>}
    {panel==='triggers'&&editor&&<section className={s.body}>
      <CenterTriggers key={editor.profileId} editor={{...editor,device:supported?device:undefined}} travel={triggers}/>
    </section>}
    {panel==='touch'&&touch&&<section className={s.body}>
      {touch}
    </section>}
    {panel==='feedback'&&children&&<section className={s.body}>
      {children}
    </section>}
  </div>;
}
