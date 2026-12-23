import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Entry,Snapshot,StickResponsePoint} from '../types';
import {averageSpeed,comparison,sameSource,scanSource,speeds,type ScanReport,type ScanSource} from './curve-scan';
import s from './CurveScan.module.css';

type Props={draft:Entry;snapshot:Snapshot|null;dirty:boolean;pending:boolean;busy:boolean;
  startMapping:()=>void;settings:()=>void;apply:(source:ScanSource,points:StickResponsePoint[])=>void};
const problems:Record<string,string>={
  cancelled:'已取消测量，配置保持不变。',
  interrupted:'试转已中断。请松开两个摇杆，测量时不要操作手柄。',
  busy:'请先结束其他校准或测试，再重新测量。',
  disabled:'请在插件管理中重新启用游戏摇杆测量。',
  not_ready:'请让两个摇杆回中，确认虚拟手柄已连接后重试。',
  invalid_target:'请刷新列表，选择游戏本体。',
  mapping_changed:'手柄或映射已改变，请确认当前配置后重测。',
  focus_timeout:'未在 20 秒内切回所选游戏，请重新选择并开始。',
  lost_focus:'游戏窗口失去焦点，试转已停止。请保持游戏在前台。',
  engine_timeout:'引擎未及时响应。请停止映射，检查手柄连接后重试。',
  capture_unsupported:'系统不支持窗口捕获。请使用 Windows 10 1903 或更高版本。',
  capture_failed:'无法读取游戏画面。请确认游戏允许录屏，并试用无边框窗口模式。',
  window_size:'请将游戏窗口设为至少 640 × 360，测量中保持大小不变。',
  few_frames:'有效画面不足。请保持游戏流畅，确认窗口没有冻结或禁止录屏。',
  poor_texture:'画面缺少可跟踪的细节。请避开黑屏、天空、纯色墙和重复纹理。',
  drifting:'回中时画面仍在移动。请保持视角静止并检查摇杆漂移。',
  unstable:'视角转速不稳定。请关闭转向加速和动态视野，避开移动物体。',
  incomplete:'档位数据不完整，请重新测量。',
  no_motion:'满杆时视角没有明显转动。请先启动映射再打开游戏，确认右摇杆能正常转向。',
  asymmetric:'左右转速或方向不一致。请关闭辅助瞄准并远离目标重测。',
  non_monotone:'推杆越大，测得的转速反而下降。请保持视野和灵敏度不变后重测。',
  reference_changed:'两轮满杆转速相差超过 10% 或转向改变。请保持视野和灵敏度不变后重测。',
};
const failure=(code:unknown)=>problems[String(code)]??'无法连接测量服务，请检查插件和主程序版本。';
const exe=(path:string)=>path.split(/[\\/]/).pop();
const percent=(v:number)=>Number(v.toFixed(1))+'%';
const cancel=(id:string)=>invoke('cancel_curve_scan',{id}).catch(()=>{});

export function CurveScan({draft,snapshot,dirty,pending,busy,startMapping,settings,apply}:Props){
  const [windows,setWindows]=useState<string[]>();
  const [path,select]=useState('');
  const [loading,setLoading]=useState(false);
  const [problem,fail]=useState('');
  const [running,setRunning]=useState(false);
  const [verify,setVerify]=useState(false);
  const [stopping,setStopping]=useState(false);
  const [origin,setOrigin]=useState<ScanSource>();
  const [report,setReport]=useState<ScanReport>();
  const session=useRef('');
  const source=scanSource(draft,snapshot);
  const emitting=snapshot?.status.emitting;
  const missingPad=draft.profile.virtual_gamepad==='none';
  const blocked=dirty?'请先保存配置并应用映射。':missingPad?'这份配置没有虚拟手柄输出。请先在游戏配置中启用。':
    !emitting?'先启动映射，再打开游戏并进入训练场。':pending||!source?'请应用当前配置，确认实体手柄和虚拟输出均已连接，并松开配置层按键。':'';
  const fit=report?.fit;
  const stale=fit&&!sameSource(origin,source);
  const rows=speeds(report?.rows??[]);
  const verified=speeds(report?.verified??[]);
  const comparing=!!report?.verifying||!!verified.length;
  const errors=comparison(report,rows,verified);
  const samples=[...report?.rows??[],...report?.verified??[]].reduce((n,r)=>n+r.left.pairs+r.right.pairs,0);
  const total=report?.total??(verify?44:22);
  const half=fit?.points.find(p=>p[0]===0.5);
  const message=problem||(!running&&stale?problems.mapping_changed:'');
  const progress=report?.stage==='countdown'?'保持静止，3 秒后自动试转':report?.stage==='turning'?
    <>{verify&&<b>{report.verifying?'第二轮 · 补偿复测':'第一轮 · 原始测量'}</b>} {report.left?'向左试转':'向右试转'} · {report.percent}%</>:'请在 20 秒内切回所选游戏';
  useEffect(()=>()=>{const id=session.current;session.current='';if(id)void cancel(id)},[]);

  async function refresh(){
    setLoading(true);fail('');
    try{
      const list=await invoke<string[]>('list_game_windows');
      setWindows(list);if(!list.includes(path))select('');
    }catch{fail('未能列出游戏窗口，请重试。')}
    finally{setLoading(false)}
  }
  async function start(){
    if(session.current||!source||blocked||busy||!path)return;
    const id=crypto.randomUUID();session.current=id;
    setOrigin(source);setReport(undefined);fail('');setRunning(true);setStopping(false);
    try{
      await invoke('start_curve_scan',{request:{id,path,verify,...source}});
      if(session.current!==id){void cancel(id);return}
      while(session.current===id){
        const current=await invoke<ScanReport>('curve_scan_status',{id});
        if(session.current!==id)return;
        setReport(current);
        if(current.stage==='done'){
          if(current.error)fail(failure(current.error));
          break;
        }
        await new Promise(resolve=>window.setTimeout(resolve,180));
      }
    }catch(error){
      void cancel(id);
      if(session.current===id)fail(failure(error));
    }finally{
      if(session.current===id){session.current='';setRunning(false)}
    }
  }
  return <div className={s.shell}>
    <section className={s.panel}>
      <header className={s.head}>
        <div><h2>游戏摇杆测量</h2><span translate="no">{draft.profile.name}</span></div>
        <span className={s.badge} data-ready={!blocked}>{running?'测量中':blocked?'等待映射':'虚拟手柄已连接'}</span>
      </header>
      <div className={s.body}>
        <p>仅在允许自动输入和录屏的训练场使用。站在四周有建筑或岩石的开阔处，保持视角水平，关闭转向加速和动态视野。</p>
        <div className={s.actions}>
          <select aria-label="游戏窗口" value={path} disabled={running||loading||!windows?.length} title={path}
            onChange={e=>{select(e.target.value);setReport(undefined);fail('')}}>
            <option value="">{!windows?'先获取窗口列表':windows.length?'选择正在运行的游戏':'未找到游戏窗口'}</option>
            {windows?.map(item=><option translate="no" key={item} value={item}>{exe(item)} · {item}</option>)}
          </select>
          <button className="secondary-btn" disabled={running||loading} onClick={()=>void refresh()}>{loading?'正在读取…':windows?'刷新窗口':'获取窗口'}</button>
          {running?<button className="danger-btn" disabled={stopping} onClick={()=>{setStopping(true);void cancel(session.current)}}>{stopping?'正在停止…':'取消测量'}</button>:
           !emitting&&!missingPad&&!dirty?<button className="primary-btn" disabled={busy} onClick={startMapping}>启动映射</button>:
           <button className="primary-btn" disabled={!!blocked||busy||!path||loading} onClick={()=>void start()}>{report?'重新测量':'开始测量'}</button>}
        </div>
        <div className={s.verify}>
          <label><input type="checkbox" checked={verify} disabled={running} onChange={e=>setVerify(e.target.checked)}/>补偿后自动复测</label>
          <small>使用本次测得的曲线临时补偿，再测一轮。不会自动保存配置。</small>
        </div>
        {running?<div className={s.progress} role="status">
          <div><span>{progress}</span><span>{report?.completed??0} / {total}</span></div>
          <progress value={report?.completed??0} max={total}/>
          <p>请保持游戏在前台。按 B / ○、拨动摇杆或切出游戏可中止。</p>
        </div>:<>
          {blocked&&<div className={s.tip}>{blocked}<button className="ghost-btn" disabled={busy} onClick={settings}>游戏配置</button></div>}
          {message&&<div className={s.tip} role="alert"><span>{comparing&&!fit&&<b>复测未完成。</b>}{message}</span></div>}
          {!blocked&&!message&&<p>{verify?'开始后 20 秒内切回游戏，静置 3 秒后连续测量两轮，约需 50 秒。按 B / ○ 或切出游戏可中止。':'开始后 20 秒内切回游戏，静置 3 秒后自动左右试转，约需 25 秒。按 B / ○ 或切出游戏可中止。'}</p>}
        </>}
        <small>仅采集所选游戏的前台窗口。画面在本机内存中分析，不保存视频，不上传。</small>
      </div>
    </section>
    <section className={s.panel}>
      <header className={s.head}>
        <h3>右摇杆 · 水平响应</h3>
        <div className={s.legend}><span>线性参考</span><b>{comparing?'补偿前':'测量曲线'}</b>{comparing&&<b className={s.after}>补偿后实测</b>}</div>
      </header>
      <div className={s.preview}>
        <div>
          <div className={s.axis}>相对转速</div>
          <Chart report={report} rows={rows} verified={verified}/>
          <div className={s.axis}>{comparing?'输入行程':'推杆行程'}</div>
        </div>
        <div className={s.summary}>
          {errors&&<div className={s.errors}>
            <p>平均绝对误差（百分点）</p>
            <strong>{errors.before.toFixed(2)} → <span className={s.after}>{errors.after.toFixed(2)}</span></strong>
            {errors.after>=errors.before&&<p className={s.warn}>复测误差未降低，建议检查游戏设置后重测。</p>}
          </div>}
          <dl>
            <div><dt>估计死区</dt><dd>{fit?fit.deadzone.join('–')+'%':'—'}</dd></div>
            <div><dt>{comparing?'原始半杆转速':'半杆转速'}</dt><dd>{half?percent(half[1]*100):'—'}</dd></div>
            <div><dt>有效帧对</dt><dd>{samples||'—'}</dd></div>
          </dl>
          <p>{fit?'以左右满杆的平均转速为 100%。写入会替换基础层的曲线点，保留满杆角速度和应用开关。':'左右各测 11 档，以满杆转速为 100%。通过检查后可将结果写入当前配置。'}</p>
          <button className="primary-btn" disabled={!fit||!origin||!!blocked||busy||!!stale||running}
            onClick={()=>fit&&origin&&apply(origin,fit.points)}>写入线性补偿草稿</button>
        </div>
      </div>
      {!!report?.rows.length&&<details className={s.data}>
        <summary>各档测量数据</summary>
        {comparing&&<p>两轮分别以各自的满杆转速为 100%。每档取左右转速的平均值，与输入行程比较。</p>}
        <table><thead><tr><th>{comparing?'输入行程':'推杆行程'}</th><th>左转</th><th>右转</th>
          {comparing&&<><th>复测左转</th><th>复测右转</th></>}<th>有效帧对</th></tr></thead>
          <tbody>{report.rows.map((row,i)=>{
            const after=verified.find(r=>r.percent===row.percent);
            return <tr key={row.percent}><td>{row.percent}%</td>
              <td>{rows[i]?percent(rows[i].left):'—'}</td><td>{rows[i]?percent(rows[i].right):'—'}</td>
              {comparing&&<><td>{after?percent(after.left):'—'}</td><td>{after?percent(after.right):'—'}</td></>}
              <td>{row.left.pairs+row.right.pairs+(after?.pairs??0)}</td></tr>
          })}</tbody>
        </table>
      </details>}
    </section>
  </div>
}

function Chart({report,rows,verified}:{report?:ScanReport;rows:ReturnType<typeof speeds>;verified:ReturnType<typeof speeds>}){
  const x=(v:number)=>42+4.8*v,y=(v:number)=>232-2.08*v;
  const fit=report?.fit;
  const measuredY=(row:typeof rows[number])=>y(Math.min(108,averageSpeed(row)));
  const plot=(data:typeof rows)=>data.map(row=>x(row.percent)+','+measuredY(row)).join(' ');
  return <svg className={s.chart} viewBox="0 0 550 266" role="img" aria-label="推杆行程与相对转速曲线">
    {[0,25,50,75,100].map(v=><g key={v}>
      <path d={'M42 '+y(v)+'h480M'+x(v)+' 24V232'} className={s.grid}/>
      <text x="33" y={y(v)+4} textAnchor="end">{v}%</text><text x={x(v)} y="254" textAnchor="middle">{v}%</text>
    </g>)}
    <path className={s.linear} d="M42 232L522 24"/>
    {verified.length||report?.verifying?<polyline className={s.line} points={plot(rows)}/>:
      fit&&<polyline className={s.line} points={fit.points.map(([a,b])=>x(a*100)+','+y(b*100)).join(' ')}/>}
    {rows.map(row=><circle key={row.percent} cx={x(row.percent)} cy={measuredY(row)} r="4.2">
      <title>{row.percent}% → {percent(averageSpeed(row))}</title>
    </circle>)}
    {!!verified.length&&<g className={s.after}>
      <polyline className={s.line} points={plot(verified)}/>
      {verified.map(row=><rect key={row.percent} x={x(row.percent)-3.5} y={measuredY(row)-3.5} width="7" height="7">
        <title>{row.percent}% → {percent(averageSpeed(row))}</title>
      </rect>)}
    </g>}
  </svg>
}
