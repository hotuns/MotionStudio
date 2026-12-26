import * as react from 'react';
import * as jsx from '../i18n-runtime/jsx-runtime';
import * as i18n from '../i18n';
import {useEffect,useState,type ReactNode} from 'react';
import registry from '../plugins.json';
import type {PluginId} from './plugin-manager';
import lab from './Lab.module.css';
import s from './SettingsPage.module.css';

type Modules={
  curvescan:typeof import('./CurveScan').CurveScan;
  training:typeof import('./Training').Training;
  filters:typeof import('./FilterLab').FilterLab;
  steamcontroller:typeof import('./SteamControllerCenter').SteamControllerCenter;
  flydigi:typeof import('./FlydigiCenter').FlydigiCenter;
  dualsense:typeof import('./DualSenseCenter').DualSenseCenter;
  overlay:typeof import('./OverlayPlugin').OverlayPlugin;
  lab:typeof import('./ControllerLab').ControllerLab;
};
type Loaded<T extends PluginId>={component:Modules[T];styles?:string};
const host=window as unknown as Record<string,Record<string,unknown>>;

function load<T extends PluginId>(id:T,src:string,ready:(entry:Loaded<T>)=>void,fail:()=>void){
  Object.assign(window,{MSHost:{react,jsx,i18n,lab}});
  const {global,component}=registry[id];
  const script=document.createElement('script');
  script.src=src;
  const timeout=window.setTimeout(()=>{dispose();fail()},15000);
  function dispose(){
    window.clearTimeout(timeout);
    script.onerror=null;script.onload=null;script.remove();
  }
  script.onerror=()=>{dispose();fail()};
  script.onload=()=>{
    dispose();
    const entry=host[global]?.[component];
    const styles=host[global]?.styles;
    delete host[global];
    if(typeof entry==='function')ready({component:entry as Modules[T],styles:typeof styles==='string'?styles:undefined});
    else fail();
  };
  document.head.appendChild(script);
  return dispose;
}

function Failure({manage}:{manage:()=>void}){
  return <section className={s.section} role="alert">
    <p>插件运行出错，请返回插件列表重试或重新安装。</p>
    <button type="button" className="secondary-btn" onClick={manage}>管理插件</button>
  </section>
}
class Boundary extends react.Component<{children:ReactNode;manage?:()=>void},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?(this.props.manage?<Failure manage={this.props.manage}/>:null):this.props.children}
}
type Source = {hash:string;manage:()=>void;surface?:never} | {surface:'obs'|'window';hash?:never;manage?:never};
export function PluginRuntime<T extends PluginId>({id,hash,surface,manage,children}:Source & {
  id:T;children:(entry:Modules[T])=>ReactNode
}){
  const [entry,set]=useState<Loaded<T>|null>();
  // Only the standalone OBS entry point uses the loopback server. Studio windows
  // always request verified code from the native protocol.
  const src=surface==='obs'?'/overlay/module.js':'http://ms-plugin.localhost/'+id+'.js?'+(hash??'window');
  useEffect(()=>{
    let disposed=false;
    const cleanup=load(id,src,verified=>{
      // Keep the native installed/enabled check. In Vite dev the embedded
      // package predates edits to the first-party controller editor.
      if(import.meta.env.DEV && id==='dualsense'){
        void import('./DualSenseCenter').then(({DualSenseCenter})=>{
          if(!disposed)set({component:DualSenseCenter as Modules[T]});
        },()=>{if(!disposed)set(null);});
      }else if(import.meta.env.DEV && id==='steamcontroller'){
        void import('./SteamControllerCenter').then(({SteamControllerCenter})=>{
          if(!disposed)set({component:SteamControllerCenter as Modules[T]});
        },()=>{if(!disposed)set(null);});
      }else if(import.meta.env.DEV && id==='flydigi'){
        void import('./FlydigiCenter').then(({FlydigiCenter})=>{
          if(!disposed)set({component:FlydigiCenter as Modules[T]});
        },()=>{if(!disposed)set(null);});
      }else set(verified);
    },()=>set(null));
    return ()=>{disposed=true;cleanup();};
  },[id,src]);
  if(entry===undefined)return manage?<p role="status">正在加载插件…</p>:null;
  if(!entry)return manage?<Failure manage={manage}/>:null;
  return <Boundary manage={manage}>
    {entry.styles&&<style>{entry.styles}</style>}
    {children(entry.component)}
  </Boundary>
}
