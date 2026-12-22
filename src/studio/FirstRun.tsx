import {useState} from 'react';
import {ControllerCheck} from './ControllerCheck';
import type {Device,Entry,Snapshot} from '../types';
import {ConnectionAssistant,type OpenConnectionTool} from './ConnectionAssistant';
import {useDeviceStatus} from './use-device-status';
import {Dialog} from './Controls';
import {StudioIcon} from './StudioIcon';
import styles from './QuickStartGuide.module.css';

const steps=['连接手柄','选择用途','准备映射','开始使用'];
export function FirstRunSteps({step}:{step:number}) {
  return <ol className={styles.steps}>{steps.map((title,i)=>
    <li key={title} className={styles.step} aria-current={i===step?'step':undefined}>
      {i<step?<StudioIcon name="check" size={15}/>:i+1} {title}
    </li>
  )}</ol>;
}

const choices=[
  {id:'gamepad',icon:'games',label:'Xbox 手柄直通',detail:'把当前手柄模拟成 Xbox 360，兼容绝大多数 PC 游戏。'},
  {id:'dualsense',icon:'controllerStatus',label:'DualSense 原生体验',detail:'蓝牙也能用全功能：体感、触摸板、自适应扳机、触觉震动和扬声器全保留。'},
  {id:'keyboard',icon:'keybinds',label:'键鼠 + 体感瞄准',detail:'左摇杆走位，按住左扳机体感瞄准；内置常用键鼠动作，可在「游戏动作」中按游戏改键。'},
] as const;

type Props={
  step:number;devices:Device[];connectionHint:string;device?:Device|null;profile?:Entry;profiles:Entry[];
  recommended:string;busy:boolean;error?:string;ready:boolean;manual?:boolean;
  onDevice:(path:string)=>void;onProfile:(entry:Entry)=>void;onBack:()=>void;
  onNext:()=>void;onSkip:()=>void;onScan:()=>void;canScan:boolean;
  snapshot:Snapshot|null;onOpen:OpenConnectionTool;onObserve?:()=>void;onCancelWait?:()=>void;
};
function SetupConnection({snapshot,device,connectionHint,devices,busy,onOpen,onObserve,onCancelWait}:Props) {
  const {latest}=useDeviceStatus(snapshot,device);
  const [showGuide,setShowGuide]=useState(false);
  return <>
    {onCancelWait&&<button type="button" className="secondary-btn" disabled={busy} onClick={onCancelWait}>取消等待</button>}
    {device&&<div hidden={showGuide}>
      <h3>测试手柄输入</h3>
      <ControllerCheck device={device} status={snapshot?.engine_ready?latest:null} busy={busy} onObserve={onObserve} onGuide={()=>setShowGuide(true)}/>
    </div>}
    {(!device||showGuide)&&<ConnectionAssistant onBack={device?()=>setShowGuide(false):undefined}
      hint={onCancelWait?'正在等待原手柄重连。换了连接模式？请先取消等待，再选择新接口。':device?undefined:devices.length?'选择要使用的实体手柄。':connectionHint}
      onOpen={onOpen} busy={busy}/>}
  </>;
}
export function FirstRun(props:Props) {
  const {step,devices,device,profile,profiles,recommended,busy,error,ready,manual,
    onDevice,onProfile,onBack,onNext,onSkip,onScan,canScan}=props;
  const connected=!!props.snapshot?.engine_ready&&!!device&&devices.some(item=>item.path===device.path)&&!props.onCancelWait;
  const incompatible=profile?.profile.gyro.enabled&&!device?.gyro;
  const keyboardMode=profile?.profile.virtual_gamepad==='none';
  const back=step===0?onSkip:onBack;
  return <Dialog title="欢迎使用 Motion Studio" className={styles.dialog} error={error}
    onClose={()=>{if(!busy)back();}} actions={<>
      <button type="button" className="ghost-btn" disabled={busy} onClick={onSkip}>{manual?'关闭':step===3?(keyboardMode?'编辑游戏动作':'进入配置编辑'):'跳过向导'}</button>
      {step>0&&<button type="button" className="secondary-btn" disabled={busy} onClick={onBack}>上一步</button>}
      <button type="button" className="primary-btn" disabled={busy||!connected||(step>0&&(!profile||incompatible))||(step===3&&!ready)}
        onClick={onNext}>{step===3?'启动映射':'下一步'}</button>
    </>}>
    <FirstRunSteps step={step}/>
    <div className={styles.content}>
      {step===0?<>
        {devices.map(item=><button type="button" key={item.path} className={styles.choice} disabled={busy||!!props.onCancelWait}
          aria-pressed={item.path===device?.path} onClick={()=>onDevice(item.path)}>
          <StudioIcon name="games"/><span><strong translate="no">{item.name}</strong>
            <small>{item.gyro?'已识别体感接口':'当前模式未检测到体感'} · 设备 #{item.id}</small></span>
          {item.path===device?.path&&<StudioIcon name="check"/>}
        </button>)}
        <SetupConnection key={[props.snapshot?.restart_count,device?.id,device?.path,connected].join(':')} {...props} device={connected?device:null}/>
        <button type="button" className="secondary-btn" disabled={busy||!canScan} onClick={onScan}>重新扫描</button>
      </>:step===1?<><h3>你想如何使用手柄？</h3>
        {choices.map(choice=>{
          const entry=(choice.id==='gamepad'?profiles.find(item=>item.id==='xbox-passthrough'):undefined)
            ??profiles.find(item=>item.id===choice.id);
          if(!entry)return null;
          const needsGyro=entry.profile.gyro.enabled&&!device?.gyro;
          return <button key={entry.id} type="button" className={styles.choice} aria-pressed={profile?.id===entry.id}
            disabled={busy||needsGyro} onClick={()=>onProfile(entry)}>
            <StudioIcon name={choice.icon}/><span><strong>{choice.label}</strong>
              <small>{needsGyro?'这个手柄当前没有提供体感数据。':choice.detail}</small></span>
            {entry.id===recommended&&<b>推荐</b>}
          </button>;
        })}
      </>:<>
        <h3>{ready?'映射已就绪':'请重新检查驱动'}</h3>
        <div className={styles.readiness}><StudioIcon name="games"/><div>
          <strong translate="no">{device?.name}</strong><span translate="no">{profile?.profile.name}</span>
        </div></div>
        <p>
          {keyboardMode
            ? '启动映射后，手柄输入将发送到游戏。如需按游戏改键，可点下方「编辑游戏动作」快速录入或套用模板。'
            : '请先启动映射，再打开游戏。如果游戏已经运行，请退出游戏，启动映射后再打开。'}
        </p>
      </>}
      {step>0&&!connected&&<p role="alert">手柄已断开，请重新连接或返回选择手柄。</p>}
    </div>
  </Dialog>;
}
