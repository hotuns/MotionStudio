import {invoke} from '@tauri-apps/api/core';
import type {GamepadTarget,Status,VirtualPadPreview} from '../types';

export type ProbeRequest={revision:number;reconnects:number;target:GamepadTarget};
export type ProbeFrame={
  sent:VirtualPadPreview|null;
  reading:{access:'off'|'off_open'|'off_denied'|'open'|'denied'|'unknown'|'exempt';pad:VirtualPadPreview|null;
    problem:'missing'|'ambiguous'|'denied'|'busy'|'unreadable'|'elevated'|'waiting'|'stale'|null;
    xinput:'empty'|'idle'|'match'|'multiple'|'unconfirmed'|null};
};
export type ProbeResult=ProbeFrame|'failed'|'inactive'|'starting';

export function canInspect(status?:Status){
  return !!(status?.state==='running'&&status.emitting&&!status.ui_navigation&&!status.binding_capture&&
    status.output_gamepad&&status.output_gamepad.target!=='none'&&!status.visibility?.error);
}

// One outstanding request per visible subscriber. Drop late replies, release on
// hide and unmount. A new UUID prevents old cleanup from closing a new viewer.
export function watchProbe(request:ProbeRequest,publish:(value:ProbeResult)=>void,refresh=false){
  let stop:(()=>void)|undefined;
  function visibility(){
    stop?.();
    stop=undefined;
    publish('starting');
    if(document.hidden)return;
    const viewer=crypto.randomUUID();
    let disposed=false,timer:number|undefined,expiry:number|undefined,inactiveCount=0;
    function close(){
      if(disposed)return;
      disposed=true;
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      void invoke('output_probe',{viewer,request:null}).catch(()=>{});
    }
    async function poll(){
      expiry=window.setTimeout(()=>{close();publish('failed');},7000);
      try{
        const query=refresh?{...request,refresh:true}:request;
        refresh=false;
        const frame=await invoke<ProbeFrame|null>('output_probe',{viewer,request:query});
        if(disposed)return;
        window.clearTimeout(expiry);
        inactiveCount=frame?0:inactiveCount+1;
        if(inactiveCount>=5){close();publish('failed');return;}
        publish(frame??'inactive');
        if(frame?.reading.problem&&!['waiting','stale'].includes(frame.reading.problem)){close();return;}
        timer=window.setTimeout(poll,frame?50:500);
      }catch{
        if(!disposed){close();publish('failed');}
      }
    }
    stop=close;
    void poll();
  }
  visibility();
  document.addEventListener('visibilitychange',visibility);
  return ()=>{document.removeEventListener('visibilitychange',visibility);stop?.();};
}

export const accessText={
  off:'未启用自动隐藏，实体接口访问情况未确认',
  off_open:'未启用自动隐藏，实体接口可打开',off_denied:'未启用自动隐藏，所测实体接口拒绝访问',
  denied:'所测实体接口拒绝访问，符合隐藏预期',open:'实体接口仍可打开，可能重复输入',
  unknown:'实体接口访问情况未确认',exempt:'检测进程在 HidHide 白名单中，无法核对隐藏效果',
};
export const xinputText={
  idle:'XInput 等待操作',empty:'未读到 XInput 槽位',match:'XInput 读数吻合',
  multiple:'多个 XInput 槽位读数相同',unconfirmed:'XInput 读数暂未吻合',
};
const problems={
  missing:'未找到本次虚拟手柄。请检查输出驱动并重新检测。',
  ambiguous:'无法唯一确认本次虚拟手柄，已跳过读取。',
  denied:'虚拟手柄拒绝访问。请检查它是否也被隐藏。',
  busy:'虚拟手柄被占用。请关闭其他手柄工具后重新检测。',
  unreadable:'虚拟手柄读取失败。请检查连接并重新检测。',
  elevated:'请用普通用户权限重启 MS，再检测手柄。',
  waiting:'已打开虚拟手柄，正在等待输入报告…',
  stale:'暂时没有新报告。请按住按键或推动摇杆。',
};
export function probeMessage(value:ProbeResult){
  if(value==='failed')return '检测进程无法响应。请重新检测，映射可继续运行。';
  if(value==='inactive')return '正在确认当前映射会话…';
  if(value==='starting')return '正在检查虚拟手柄…';
  if(value.reading.problem)return problems[value.reading.problem];
  if(value.reading.access==='off_open')return '如果出现双重输入，请停止映射，在「设备输入」中开启「映射时隐藏此手柄」。';
  if(value.reading.access==='open')return '请检查「连接助手」中的隐藏接口，先启动映射，再打开游戏。';
  if(value.reading.xinput==='empty')return '已读到虚拟设备，但未读到 XInput 槽位。请检查是否连接了过多手柄。';
  if(value.reading.xinput==='multiple')return '多个手柄读数一致，无法确定游戏会选择哪一个。请断开多余手柄后重新检测。';
  return '按住按键或推动摇杆对照两行读数。请先启动映射，再打开游戏。';
}

// Numeric values are the PadState button bits, independent of the physical pad.
const masks=[0x1000,0x2000,0x4000,0x8000,0x20,0x400,0x10,0x40,0x80,0x100,0x200,1,2,4,8];
const xbox=['A','B','X','Y','View','Guide','Menu','LS','RS','LB','RB','↑','↓','←','→'];
const sony=['×','○','□','△','Share','PS','Options','L3','R3','L1','R1','↑','↓','←','→'];
export function buttonText(pad:VirtualPadPreview,target:GamepadTarget){
  if(pad.buttons==null)return '—';
  const pressed=(target==='xbox_360'?xbox:sony).filter((_,i)=>!!(masks[i]&pad.buttons!));
  if(pad.touchpad_click)pressed.push('Touch');
  if(pad.mic_mute)pressed.push('Mute');
  return pressed.join(' + ')||'—';
}
export function axisPercent(value:number){return Math.round(100*value/(value<0?32768:32767));}
export function triggerPercent(value:number){return Math.round(100*value/255);}
