import {useState} from 'react';
import {Dialog} from '../Controls';
import {CopyAI,diagnosis} from '../AIHelp';
import {command,grants,type UserItem,type UserManager} from './api';
import {t} from '../../i18n';
import api from '../../../plugin-sdk/API.md?raw';
import types from '../../../plugin-sdk/ms-plugin.d.ts?raw';
import instructions from '../../../plugin-sdk/AGENTS.md?raw';
import u from './user.module.css';
import s from '../SettingsPage.module.css';
import p from '../PluginsPage.module.css';
import {PreferenceGroup} from '../PreferenceGroup';
import prefs from '../PreferenceGroup.module.css';

export const developmentPrompt=(path?:string|null)=>[
  instructions,path?'Project: '+path:'',api,types
].join('\n\n');
const examples=[
  ['sticks','摇杆轨迹','双摇杆轨迹和设备名称'],
  ['counter','按键统计','按键次数和本地存储'],
  ['attitude','体感姿态仪','姿态、角速度与回中'],
];

export function Workspace({manager,open,developer,controls}:{manager:UserManager;open:(id:string)=>void;developer:boolean;controls:boolean}){
  const {items,error,fail}=manager;
  const [busy,wait]=useState(false);
  const [pending,review]=useState<UserItem>();
  const [removing,remove]=useState<UserItem>();
  const [notice,message]=useState('');
  async function run(action:string,id='',arg?:unknown){
    if(busy)return;
    wait(true);fail('');message('');
    try{
      const result=await command(action,id,arg);
      if(['create','directory','inspect'].includes(action)&&result)review(result as UserItem);
      if(action==='pack'&&result)message('插件包已导出');
      if(action==='approve')message('已保存，可在我的插件中打开');
      await manager.refresh();
    }catch(e){fail(String(e))}
    finally{wait(false)}
  }
  const action=(key:string,label:string,id='',primary=false)=><button type="button" className={primary?'primary-btn':'secondary-btn'} disabled={busy} onClick={()=>void run(key,id)}>{label}</button>;
  return <>
    {controls&&<PreferenceGroup title={developer?'插件开发者模式':'我的插件'} icon={developer?'code':'profiles'}>
      {developer&&<label className={prefs.toggle}>
        <input type="checkbox" checked={manager.developer} disabled={busy}
          onChange={e=>void run('developer','',e.target.checked)}/>开发者模式
      </label>}
      <div className={prefs.actions}>
        {!developer&&action('inspect','安装用户插件','',true)}
        {manager.developer&&action('directory','加载插件目录')}
        <CopyAI prompt={developmentPrompt()}/>
      </div>
      {developer?<><p>选择模板后指定父目录。Studio 会创建项目和 SDK 文档，授权后即可预览。关掉开发者模式会停止目录刷新，已安装的副本仍可使用。</p>
        {manager.developer&&<div className={u.grid}>{examples.map(([key,title,description])=>
          <button type="button" key={key} className="secondary-btn" disabled={busy} onClick={()=>void run('create','',key)}>
            <strong>{title}</strong><small>{description}</small>
          </button>)}</div>}
        <details className={u.details}><summary>SDK 文档与类型定义</summary><pre translate="no">{api+'\n'+types}</pre></details>
      </>:<p>在这里安装本地或他人分享的用户插件。也可在开发者模式中创建示例项目。</p>}
    </PreferenceGroup>}
    {error&&<div className={s.error} role="alert">{error}<div className={u.row}><CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('User plugins',{developer:manager.developer,installed:items.map(i=>i.manifest)})} logs={error}/></div></div>}
    {notice&&<div role="status" className={s.success}>{notice}</div>}
    {items.filter(entry=>!developer||entry.directory).map(item=>{
      const {id,name,version,author,permissions,description}=item.manifest;
      return <PreferenceGroup key={id} title={<span translate="no">{name}</span>} icon="code" aside={
        <div className={p.meta}>
          <span className={prefs.status} data-ready={item.enabled}>{item.enabled?'已安装':'已停用'}</span>
          <span>{item.directory?'开发目录':'用户插件'}</span><span translate="no">{author} · v{version}</span>
        </div>
      }>
        <div className={p.description}>
          <p translate="no">{description}</p>
          <details className={p.details}><summary>权限与来源</summary>
            <code translate="no">{id} · {item.directory||item.digest}</code>
            <p>{permissions.map(key=>t(grants[key])).join(' · ')||'—'}</p>
            {manager.developer&&item.directory&&<div className={u.row}>
              {action('folder','打开插件目录',id)}
              <CopyAI prompt={developmentPrompt(item.directory)}/>
            </div>}
          </details>
        </div>
        <div className={p.actions}>
          {(item.enabled||item.pinned)&&action(item.pinned?'unpin':'pin',item.pinned?'取消固定':'固定到侧栏',id)}
          {!item.enabled&&action('enable','恢复使用',id)}
          {(!item.directory||manager.developer)&&action('pack','打包插件',id)}
          <button type="button" className="ghost-btn" disabled={busy} onClick={()=>remove(item)}>卸载插件</button>
          {item.enabled&&<button type="button" className={'primary-btn '+p.primary} onClick={()=>open(id)} disabled={busy}>打开插件</button>}
        </div>
      </PreferenceGroup>
    })}
    {pending&&<Dialog title="审核用户插件权限" description="此插件未经官方审核。请确认来源和权限后再安装。" onClose={()=>{review(undefined);void run('cancel')}}
      onSubmit={()=>{void run('approve','',pending.digest);review(undefined)}}
      actions={<><button type="button" className="secondary-btn" autoFocus onClick={()=>{review(undefined);void run('cancel')}}>取消</button>
        <button type="submit" className="primary-btn">授权并安装</button></>}>
      <strong translate="no">{pending.manifest.name} · {pending.manifest.version}</strong>
      <p translate="no">{pending.manifest.id} · {pending.manifest.author}</p>
      {pending.directory&&<p translate="no">{pending.directory}</p>}
      {items.some(other=>other.manifest.id===pending.manifest.id)&&<div className={s.notice}>将替换同 ID 的现有插件并沿用其本地存储。请确认来自可信作者。</div>}
      <ul>{pending.manifest.permissions.map(key=><li key={key}>{grants[key]}</li>)}</ul>
      <p>脚本无网络、系统文件或直接控制设备的接口。</p>
      {pending.directory&&<p>开启热刷新时，该目录中的代码更改会自动运行。清单变化需要重新授权。</p>}
    </Dialog>}
    {removing&&<Dialog title="卸载插件" description="将删除插件副本、固定偏好及其独立存储。开发目录会保留。"
      onClose={()=>remove(undefined)} onSubmit={()=>{void run('remove',removing.manifest.id);remove(undefined)}}
      actions={<><button type="button" autoFocus className="secondary-btn" onClick={()=>remove(undefined)}>取消</button>
        <button className="danger-btn" type="submit">卸载插件</button></>}>
      <strong translate="no">{removing.manifest.name}</strong>
    </Dialog>}
  </>
}
