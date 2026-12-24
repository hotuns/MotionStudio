import type {Settings} from '../types';
import {useEffect,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {Dialog} from './Controls';
import {PreferenceGroup} from './PreferenceGroup';
import s from './PreferenceGroup.module.css';

const labels={desktop:'桌面快捷方式',menu:'开始菜单快捷方式'};
const names={portable:'独立便携版',installed:'安装版',development:'开发版'};
const actions={restore:'恢复备份并重启',import:'导入安装版配置并重启',rollback:'回退版本并重启',migrate:'迁移到安装版',from_portable:'从便携版迁移'};
const descriptions={
  rollback:'映射将停止。切换程序版本不会恢复旧配置。',
  import:'映射将停止，当前配置会被备份并替换。安装版数据不会被修改。',
  restore:'映射将停止。重启时会先备份当前数据，再恢复所选备份。',
  migrate:'将已保存的数据复制到下方目录。下次启动支持迁移的安装版时，会先备份再替换安装版数据，不合并。便携版原文件保留。',
  from_portable:'请选择包含 portable.flag 和 Data 的便携版根目录。选择后将停止映射并重启，先备份再替换安装版数据，不合并。便携版原文件保留。',
};
type Action=keyof typeof actions;
type Info={mode:keyof typeof names;entry:string;data:string;version:string;managed:boolean;custom:boolean;canImport:boolean;
  supportsMigration:boolean;migrationPending:boolean;installedData:string;
  previous?:string;tray:boolean;links:Record<keyof typeof labels|'startup','on'|'off'|'moved'|'conflict'|'unavailable'>;backups:{id:string;time:number}[]};

export function SystemIntegration({blocked,dataDir,onOpenData,settings,saving,onChange,children}:{
  children?:ReactNode;settings:Settings;saving:boolean;onChange:(patch:Partial<Settings>)=>void;
  blocked:string|null;dataDir:string;onOpenData:()=>void
}){
  const [info,set]=useState<Info>();
  const [busy,working]=useState(false);
  const [error,fail]=useState('');
  const [confirm,ask]=useState<Action>();
  const [selected,select]=useState('');
  async function run(action:string,kind=''){
    working(true);fail('');
    try{
      const next=await invoke<Info>('system_integration',{action,kind});
      if(next)set(next);
      if(action==='backup')select('');
    }catch(e){fail(String(e))}
    finally{working(false)}
  }
  useEffect(()=>{void run('status')},[]);
  const closeToTray=settings.close_to_tray!==false;
  const startup=info?.links.startup??'unavailable';
  const backup=info?.backups.find(b=>b.id===selected)??info?.backups[0];
  return <>
    {error&&<div className={s.error} role="alert">{error}
      {!info&&<div className={s.actions}><code translate="no">{dataDir}</code>
        <button className="secondary-btn" onClick={onOpenData}>打开数据目录</button>
      </div>}
    </div>}
    <PreferenceGroup id="system-integration" title="启动与关闭" icon="power" aside={
      <button type="button" disabled={busy} onClick={()=>void run('status')}>刷新状态</button>
    }>
      <label className={s.toggle}><input type="checkbox" checked={closeToTray} disabled={saving}
        onChange={event=>onChange({close_to_tray:event.target.checked})}/>关闭窗口时最小化到托盘</label>
      <p>{closeToTray?'关闭窗口后映射继续运行。要完全退出，请右键托盘图标选择退出。':'关闭窗口将退出 Motion Studio 并停止映射。'}</p>
      <label className={s.toggle}><input type="checkbox" checked={startup==='on'}
        disabled={busy||!info||info.custom||!['on','off'].includes(startup)}
        onChange={event=>void run(event.target.checked?'enable':'disable','startup')}/>开机自动启动</label>
      <label className={s.toggle}><input type="checkbox" checked={startup==='on'&&!!info?.tray}
        disabled={busy||!!info?.custom||startup!=='on'}
        onChange={event=>void run(event.target.checked?'tray':'enable','startup')}/>自动启动时最小化到托盘</label>
      {info?.custom?<p>开发版或自定义数据目录下不创建系统快捷方式。</p>:<>
        {startup==='conflict'&&<p>同名快捷方式已存在，未更改。</p>}
        {info&&startup==='unavailable'&&<p>系统目录不可用</p>}
        {startup==='moved'&&<div className={s.actions}>
          <p>程序目录已更改</p>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void run(info?.tray?'tray':'enable','startup')}>修复</button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void run('disable','startup')}>移除</button>
        </div>}
      </>}
    </PreferenceGroup>
    <PreferenceGroup id="system-mapping" title="自动映射" icon="controllerStatus">
      <label className={s.toggle}><input type="checkbox" checked={!!settings.auto_start_mapping} disabled={saving}
        onChange={event=>onChange({auto_start_mapping:event.target.checked})}/>启动软件后自动开启映射</label>
      <label className={s.toggle}><input type="checkbox" checked={!!settings.map_on_connect} disabled={saving}
        onChange={event=>onChange({map_on_connect:event.target.checked})}/>连接手柄后自动开启映射</label>
      <p>仅对已识别的实体手柄自动开启。手动停止后，本次连接不会再次自动开启。</p>
      <label className={s.toggle}><input type="checkbox" checked={!!settings.stop_on_disconnect} disabled={saving}
        onChange={event=>onChange({stop_on_disconnect:event.target.checked})}/>手柄断开后自动停止映射</label>
      <p>{settings.stop_on_disconnect?'断开时结束映射，重新连接后按上方开关决定是否启动。':'断开时释放按键，虚拟手柄回中并保持连接。原手柄重连后恢复映射。'}</p>
    </PreferenceGroup>
    {children}
    {info&&<PreferenceGroup id={info.supportsMigration?undefined:"system-data"} title="程序与配置目录" icon="folder" aside={<p>{names[info.mode]} · v{info.version}</p>}>
      {info.managed&&<p>配置与插件保存在 Data 目录。移动时请先退出程序，整体移动文件夹，再修复快捷方式。</p>}
      {(['entry','data'] as const).map(key=><div className={s.row} key={key}>
        <div><strong>{key==='entry'?'启动程序':'配置目录'}</strong>
          <p translate="no">{info[key]}</p></div>
        <button className="secondary-btn" disabled={busy} onClick={()=>void run(key==='entry'?'folder':'data')}>{key==='entry'?'打开程序目录':'打开配置目录'}</button>
      </div>)}
    </PreferenceGroup>}
    {info&&<>
      {!info.custom&&<PreferenceGroup title="Windows 快捷方式" icon="overview">
          <p>只管理当前用户为此副本创建的快捷方式。切换版本前请先从托盘退出。</p>
          {(['desktop','menu'] as const).map(kind=>{
            const value=info.links[kind];
            return <div key={kind} className={s.row}>
              <div><strong>{labels[kind]}</strong>
                {value==='conflict'&&<p>同名快捷方式已存在，未更改。</p>}
                {value==='unavailable'&&<p>系统目录不可用</p>}
                {value==='moved'&&<p>程序目录已更改</p>}
              </div>
              {value==='moved'&&<button disabled={busy} className="secondary-btn" onClick={()=>void run('enable',kind)}>修复</button>}
              {value!=='unavailable'&&value!=='conflict'&&<button className="secondary-btn" disabled={busy}
                onClick={()=>void run(value==='off'?'enable':'disable',kind)}>{value==='off'?'创建':'移除'}</button>}
            </div>
          })}
      </PreferenceGroup>}
      {info.supportsMigration&&<PreferenceGroup id="system-data" title="版本与数据" icon="profiles">
        {info.migrationPending?<p role="status">安装版有待接收的数据。请从托盘完全退出便携版，再启动支持迁移的安装版。之后在便携版的改动不会同步。</p>:
          <p>{info.managed?'推荐日常使用安装版。迁移后仍可独立使用便携版。':'已有便携版？选择原文件夹即可迁移，无需先升级便携版。'}</p>}
        <div className={s.actions}>
          {!info.migrationPending&&<button className="primary-btn" disabled={busy||saving||!!blocked}
            onClick={()=>ask(info.managed?'migrate':'from_portable')}>{info.managed?actions.migrate:actions.from_portable}</button>}
          {info.managed&&<button className="secondary-btn" disabled={busy} onClick={()=>void run('installer')}>下载安装版</button>}
        </div>
        <p>迁移和备份包含游戏配置、历史版本、设置、训练记录和滤波器库。插件程序、驱动和快捷方式保持不变。</p>
        <div className={s.actions}>
          <button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>void run('backup')}>创建备份</button>
          {info.canImport&&!info.migrationPending&&<button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('import')}>{actions.import}</button>}
          {info.previous&&<button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('rollback')}>{actions.rollback} · v{info.previous}</button>}
        </div>
        {backup&&<div className={s.row}><label className={s.field}>选择备份<select value={backup.id} onChange={e=>select(e.target.value)}>
          {info.backups.map(b=><option key={b.id} value={b.id}>{new Date(b.time).toLocaleString()} · {b.id.slice(0,6)}</option>)}</select></label>
          <button className="secondary-btn" disabled={busy||!!blocked} onClick={()=>ask('restore')}>{actions.restore}</button></div>}
        {blocked&&<p>{blocked}</p>}
      </PreferenceGroup>}
    </>}
    {confirm&&<Dialog title={actions[confirm]} onClose={()=>ask(undefined)} description={descriptions[confirm]}
      onSubmit={()=>{if(!blocked&&!saving&&!busy){void run(confirm,confirm==='restore'?backup?.id:'');ask(undefined)}}}
      actions={<><button type="button" className="secondary-btn" onClick={()=>ask(undefined)}>取消</button>
        <button type="submit" className="primary-btn" disabled={!!blocked||busy||saving}>{confirm==='from_portable'?'选择便携版目录':actions[confirm]}</button></>}>
      <p translate="no">{confirm==='restore'&&backup?new Date(backup.time).toLocaleString():confirm==='rollback'?'v'+info?.previous:confirm==='migrate'?info?.installedData:info?.data}</p>
    </Dialog>}
  </>
}
