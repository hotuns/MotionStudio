import {CopyAI,diagnosis} from './AIHelp';
import {useState} from 'react';
import {Workspace} from './user/Workspace';
import type {UserManager} from './user/api';
import {Dialog} from './Controls';
import {PreferenceGroup} from './PreferenceGroup';
import prefs from './PreferenceGroup.module.css';
import {StudioIcon} from './StudioIcon';
import {pluginIds,pluginLabels,type PluginId,type PluginManager,type PluginStatus} from './plugin-manager';
import registry from '../plugins.json';
import s from './SettingsPage.module.css';
import p from './PluginsPage.module.css';

type Filter='all'|'installed'|'updates'|'mine'|'dev';
const filters={all:'全部插件',installed:'已安装',updates:'可更新',mine:'我的插件',dev:'开发者'} as const;
const size=(bytes:number)=>bytes<1048576?Math.ceil(bytes/1024)+' KB':(bytes/1048576).toFixed(1)+' MB';

export function PluginsPage({manager,open,users,openUser}:{manager:PluginManager;open:(id:PluginId)=>void;users?:UserManager;openUser?:(id:string)=>void}){
  const [filter,select]=useState<Filter>('all');
  const {items,operation,error,run,checked}=manager;
  const get=(id:PluginId)=>items.find(item=>item.id===id);
  const groups={all:pluginIds,installed:pluginIds.filter(id=>get(id)?.installed),updates:pluginIds.filter(id=>get(id)?.update),mine:[],dev:[]};
  const count=users?.items.length??0;
  const custom=filter==='mine'||filter==='dev';
  const checking=operation?.action==='check';
  return <div className={prefs.preferences}>
    <div className={p.tools}>
      <div className={p.filters} role="group" aria-label="插件筛选">
        {(Object.keys(filters) as Filter[]).map(key=>
          <button type="button" key={key} aria-pressed={key===filter} aria-label={filters[key]} onClick={()=>select(key)}>
            {filters[key]}{key!=='dev'&&<small>{groups[key].length+(key==='updates'?0:count)}</small>}
          </button>)}
      </div>
      <div className={p.metadata}>
        {checked&&<span role="status">{groups.updates.length?'有插件可更新':'已检查插件更新'}</span>}
        <button type="button" className="secondary-btn" disabled={!!operation} onClick={()=>void run('check')}>
          {checking?'正在检查…':'检查插件更新'}
        </button>
      </div>
    </div>
    {error&&<div className={s.error} role="alert">{error}<div className={p.actions}><CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('Official plugins',items)} logs={error}/></div></div>}
    {groups[filter].map(id=><PluginRow key={id} id={id} item={get(id)} manager={manager} open={()=>open(id)}/>)}
    {users&&openUser&&filter!=='updates'&&<Workspace key={filter} manager={users} open={openUser} controls={custom} developer={filter==='dev'}/>}
    {!custom&&!groups[filter].length&&(!count||filter==='updates')&&<div className={p.empty}>
        <p>{filter==='installed'?'尚未安装插件。':checked?'暂无可用更新。':'检查更新后可在这里查看可更新的插件。'}</p>
        <button type="button" className="secondary-btn" onClick={()=>select('all')}>查看全部插件</button>
    </div>}
  </div>
}

function PluginRow({id,item,manager,open}:{id:PluginId;item?:PluginStatus;manager:PluginManager;open:()=>void}){
  const [confirm,ask]=useState(false);
  const [clear,purge]=useState(false);
  const {run,operation}=manager;
  const labels=pluginLabels[id];
  const installed=item?.installed;
  const enabled=item?.enabled;
  const current=item?.current;
  const offered=item?.available;
  const info=offered??current??item?.bundled;
  const busy=!!operation;
  const updating=operation?.id===id&&operation.action==='online';
  const broken=installed&&!current;
  const state=broken?'文件异常':!installed?'可选插件':!item.compatible?'不兼容':enabled?'已启用':'已停用';
  const online=!installed||item?.update||!item?.compatible;
  return <PreferenceGroup title={labels.label} icon={labels.icon} aside={
    <div className={p.meta}>
      <span className={prefs.status} data-ready={enabled}>{state}</span>
      {item?.update&&<span className={p.update}>可更新</span>}
      <span translate="no">v{current?.version??info?.version??registry[id].version}</span>
      {item?.update&&offered&&<span translate="no">→ v{offered.version}</span>}
      {info&&<span>{size(info.size)}</span>}
    </div>
  }>
    <div className={p.entry} data-installed={!!installed}>
      <div className={p.description}>
        <p>{labels.description}</p>
        {current&&<small>{item.signed?'官方签名已验证':(id==='dualsense'||id==='flydigi')&&item.bundled?.sha256===current.sha256?'内置版本':'本地预览包'}</small>}
        {broken&&<div className={s.notice}>插件文件异常，请重新安装。</div>}
        {(installed&&!item.compatible&&!broken||offered&&!item?.availableCompatible)&&<div className={s.notice}>
          插件与当前版本不兼容，请检查更新。
        </div>}
        {info&&<details className={p.details}>
          <summary>版本与兼容性</summary>
          <p translate="no">Motion Studio ≥ {info.minHost} ＆ &lt; {info.maxHost} · API {info.api}</p>
          {info.notes&&<p>{info.notes}</p>}
        </details>}
      </div>
      <div className={p.actions}>
        {installed&&item.compatible&&<>
          <button type="button" className="secondary-btn" aria-pressed={item.pinned} disabled={busy||(!enabled&&!item.pinned)}
            onClick={()=>void run(item.pinned?'unpin':'pin',id)}>
            <StudioIcon name="pin" size={15}/>{item.pinned?'取消固定':'固定到侧栏'}
          </button>
          <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void run(enabled?'disable':'enable',id)}>{enabled?'停用':'启用'}</button>
        </>}
        {installed&&<button type="button" className="ghost-btn" disabled={busy} onClick={()=>{purge(false);ask(true)}}>卸载插件</button>}
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void run('local',id)}>从文件安装</button>
        {!installed&&id==='flydigi'&&item?.bundled&&<button type="button" className="primary-btn" disabled={busy} onClick={()=>void run('restore',id)}>安装内置版本</button>}
        {!installed&&id==='dualsense'&&item?.bundled&&<button type="button" className="primary-btn" disabled={busy} onClick={()=>void run('restore',id)}>恢复内置版本</button>}
        {online&&(id!=='flydigi'||offered||!item?.bundled)&&<button type="button" className={enabled?'secondary-btn':'primary-btn '+p.primary}
          disabled={busy||!!offered&&!item?.availableCompatible} onClick={()=>void run('online',id)}>
          {updating?'正在下载…':item?.update?'更新插件':installed?'重新安装':'在线安装'}
        </button>}
        {enabled&&<button type="button" className={'primary-btn '+p.primary} disabled={busy} onClick={open}>{labels.open}</button>}
      </div>
    </div>
    {!enabled&&item?.pinned&&<p>已保留固定偏好，启用后会重新出现在侧栏。</p>}
    {confirm&&<Dialog title="卸载插件" description={id==='flydigi'?'已保存的飞智反馈会继续随游戏配置生效。如需关闭，请先在控制中心停用效果。':id==='dualsense'?'卸载后停止灯光控制。手柄音频和游戏配置保持不变。':id==='filters'?'已保存的滤波器会继续运行，仍可在体感设置中停用或删除。':id==='overlay'?'卸载将关闭桌面悬浮窗、OBS 源和游戏内快捷面板。显示设置会保留。':
        labels.purge?'默认保留插件数据，重新安装后可以继续使用。':'卸载后会移除侧栏入口，已导出的采样文件会保留。'} onClose={()=>ask(false)}
      onSubmit={()=>{ask(false);void run(clear?'remove_data':'remove',id)}}
      actions={<><button type="button" autoFocus className="secondary-btn" onClick={()=>ask(false)}>取消</button>
        <button className="danger-btn" type="submit" disabled={busy}>{clear?'卸载并删除记录':'卸载插件'}</button></>}>
      <strong>{labels.label}</strong>
      {labels.purge&&<label className={s.check}><input type="checkbox" checked={clear} onChange={event=>purge(event.target.checked)}/>{labels.purge}</label>}
    </Dialog>}
  </PreferenceGroup>
}
