import {useEffect,useState} from 'react';
import {checkInput,observedInput,startCheck,testingBack,toggleBackTest} from '../controller-check';
import {t} from '../i18n';
import type {Device,Status} from '../types';
import {controllerInputLabel,detectedLayout} from './controller-layout';
import {StudioIcon} from './StudioIcon';
import styles from './ControllerCheck.module.css';

type Props={device:Device;status?:Status|null;onGuide:()=>void;onObserve?:()=>void;onFeedback?:()=>void;busy?:boolean};

export function ControllerCheck({device,status,onGuide,onObserve,onFeedback,busy}:Props) {
  const live=observedInput(device,status);
  const mapping=status?.emitting||status?.output_backend||status?.state==='running';
  const navigation=status?.ui_navigation||status?.state==='navigating';
  return <div className={styles.check}>
    {live?<Verify key={[device.path,device.id,live.revision,live.reconnects].join(':')} status={live}/>:
      <div className={styles.actions}>
        <p role="status">{mapping?'请先停止映射再测试，避免把操作发送到游戏。':navigation?'请先关闭手柄操作界面，再测试输入。':'开始观察输入后，即可测试按键和体感。'}</p>
        {!mapping&&!navigation&&onObserve&&<button type="button" className="secondary-btn" disabled={busy} onClick={onObserve}>开始观察输入</button>}
      </div>}
    <div className={styles.actions}>
      <span>{device.rumble?'当前接口支持普通震动':'当前接口未报告普通震动支持。'}</span>
      {onFeedback&&<button type="button" className="secondary-btn" disabled={busy} onClick={onFeedback}>震动与灯光<StudioIcon name="arrow" size={14}/></button>}
    </div>
    <div className={styles.actions}>
      {live&&onObserve&&<span>按需测试，可直接继续。</span>}
      <button type="button" className="ghost-btn" onClick={onGuide}>查看连接方法<StudioIcon name="arrow" size={14}/></button>
    </div>
  </div>;
}

function Verify({status}:{status:Status}) {
  const [check,update]=useState(()=>checkInput(startCheck(status),status));
  useEffect(()=>{update(prev=>checkInput(prev,status));},[status]);
  const {button,extra,gyro,leftStick,rightStick,leftTrigger,rightTrigger,back}=check;
  const name=(key:string)=>controllerInputLabel(key,detectedLayout(status.device),false,status.device);
  const result=(ok:boolean,text:string)=><span data-seen={ok}>{ok&&<StudioIcon name="check" size={14}/>}{text}</span>;
  const prompt=back?.step==='neutral'?t('请先松开所有按键。')
    :back?.step==='ready'?t('单独按一下背键，再松开。')
    :back?.step==='held'?t('请松开背键。')
    :back?.step==='retry'?t('请只按一个背键，不要同时操作其他控件，再试一次。')
    :back?.step==='ordinary'?t('只收到普通按键「{0}」。请检查板载映射和连接模式。').replace('{0}',name(back.key))
    :back?.step==='extra'?t(gyro==='motion'?'已检测到转动和独立扩展键「{0}」，无需切换模式。':'已收到独立扩展键「{0}」。').replace('{0}',name(back.key)):null;
  return <>
    <dl className={styles.list} aria-live="polite">
      <div><dt>普通按键</dt><dd>{result(!!button,button?name(button):t('按一下正面按键'))}</dd></div>
      <div><dt>摇杆</dt><dd>{result(leftStick,leftStick?t('左摇杆'):t('推动左摇杆'))}{result(rightStick,rightStick?t('右摇杆'):t('推动右摇杆'))}</dd></div>
      <div><dt>扳机</dt><dd>{result(leftTrigger,leftTrigger?t('左扳机'):t('按下左扳机'))}{result(rightTrigger,rightTrigger?t('右扳机'):t('按下右扳机'))}</dd></div>
      <div><dt>体感</dt><dd>{result(gyro==='motion',gyro==='motion'?t('已检测到转动'):gyro==='samples'?t('已收到数据，请转动手柄'):
        status.device?.gyro?t('等待体感采样'):t('当前模式未检测到体感'))}</dd></div>
      <div><dt>扩展按键</dt><dd>
        {result(!!extra,extra?name(extra):t('尚未收到独立按键'))}
        <button type="button" className="secondary-btn" onClick={()=>update(prev=>toggleBackTest(prev,status))}>
          {testingBack(back)?'取消测试':'测试背键'}
        </button>
      </dd></div>
    </dl>
    {prompt&&<p role="status" className={styles.prompt}>{prompt}</p>}
  </>;
}
