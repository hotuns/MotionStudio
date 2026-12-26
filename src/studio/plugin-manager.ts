import {invoke} from '@tauri-apps/api/core';
import {useCallback,useEffect,useRef,useState} from 'react';
import registry from '../plugins.json';
import type {StudioIconName} from './StudioIcon';

export type PluginId=keyof typeof registry;
export const pluginIds=Object.keys(registry) as PluginId[];
export function isPlugin(page:string):page is PluginId{return Object.hasOwn(registry,page)}
export const pluginLabels:Record<PluginId,{label:string;shortLabel?:string;description:string;icon:StudioIconName;open:string;purge?:string}>={
  training:{label:'体感训练场',icon:'gyro',description:'在 3D 场景里练习定位和跟踪。可单用右摇杆或体感，也可以组合使用，支持鼠标和右摇杆输出。',
    open:'进入训练场',purge:'同时删除本机训练记录（保留历史备份）'},
  filters:{label:'滤波实验室',icon:'curve',description:'编写和预览自定义滤波脚本，管理滤波器库。已有脚本无需安装插件即可运行。',open:'打开滤波实验室'},
  curvescan:{label:'游戏摇杆测量',shortLabel:'摇杆测量',icon:'curve',description:'在训练场自动试转并分析游戏画面，测出右摇杆的水平响应曲线和死区范围。',open:'打开摇杆测量'},
  dualsense:{label:'DualSense 控制中心',shortLabel:'DualSense',icon:'feedback',description:'设置 DualSense 和 Edge 的灯光、玩家指示灯、手柄音频、震动与扳机。',open:'打开控制中心'},
  steamcontroller:{label:'Steam Controller 2 控制中心',shortLabel:'SC2',icon:'controllerStatus',description:'Steam Controller 2 的双触摸板、压力、摇杆触摸、握把感应与触觉反馈。',open:'打开控制中心'},
  flydigi:{label:'飞智控制中心',shortLabel:'飞智',icon:'controllerStatus',description:'支持八爪鱼 4、5 自适应扳机和八爪鱼 6 Pro 四音圈反馈。',open:'打开控制中心'},
  overlay:{label:'悬浮显示与 OBS',shortLabel:'悬浮显示',icon:'overview',description:'在桌面悬浮窗或 OBS 浏览器源中显示三维手柄和键鼠输出，映射时可打开动作图与快捷调参面板。',open:'打开悬浮显示'},
  lab:{label:'手柄实验室',icon:'controllerStatus',description:'检查按键和摇杆精度，分析输入、计算和输出的频率与抖动，以及 IMU、陀螺仪采样和震动反馈。',open:'进入实验室'},
};

type Manifest={version:string;api:number;minHost:string;maxHost:string;sha256:string;notes:string;size:number};
export type PluginStatus={id:PluginId;installed:boolean;enabled:boolean;pinned:boolean;signed:boolean;
  compatible:boolean;availableCompatible:boolean;update:boolean;broken?:boolean;
  current?:Manifest;available?:Manifest;bundled?:Manifest};
export type Operation='status'|'check'|'online'|'restore'|'local'|'pin'|'unpin'|'enable'|'remove'|'remove_data';
export function pinnedPlugins(items:PluginStatus[]){
  return items.filter(item=>isPlugin(item.id)&&item.installed&&item.enabled&&item.pinned).map(item=>item.id);
}
export function usePluginManager(native:boolean,source:string|null){
  const [items,setItems]=useState<PluginStatus[]>([]);
  const [operation,setOperation]=useState<{action:Operation;id?:PluginId}>();
  const [error,fail]=useState('');
  const [checked,mark]=useState(false);
  const running=useRef(false);
  const refresh=useRef(false);
  const run=useCallback(async function act(action:Operation,id?:PluginId){
    if(!native)return;
    if(running.current){
      if(action==='status')refresh.current=true;
      return;
    }
    running.current=true;
    setOperation({action,id});fail('');
    if(action==='check')mark(false);
    try{
      const result=await invoke<PluginStatus[]>('plugin_manager',{action,id:id??''});
      if(Array.isArray(result))setItems(result);
      if(action==='check')mark(true);
    }catch(err){fail(String(err))}
    finally{
      running.current=false;
      setOperation(undefined);
      if(refresh.current){refresh.current=false;void act('status')}
    }
  },[native]);
  useEffect(()=>{mark(false);void run('status')},[source,run]);
  return {items,operation,error,checked,run,pinned:pinnedPlugins(items)};
}
export type PluginManager=ReturnType<typeof usePluginManager>;
