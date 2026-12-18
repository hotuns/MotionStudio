import {useEffect,useMemo,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t} from '../i18n';
import {setSmoothingPreset,smoothingPreset,smoothingPresets} from '../motion-presets';
import {readPersonal} from '../personal-store';
import {ScoreHud,ScoreSummary,label} from './TrainingScore';
import {PracticeReplay} from './PracticeReplay';
import {PracticeReport,rankTrials,saveResult,type Result} from './PracticeReport';
import {room} from './practice-room';
import type {Entry,Gyro,Profile,Status} from '../types';
import {createRange,modes,emptyScore,trackingMode,type Mode,type View} from './range';
import s from './Lab.module.css';
import tr from './Training.module.css';

const sources={mouse:'鼠标',stick:'右摇杆',profile:'当前完整配置'} as const;
const inputs={mixed:'右摇杆 + 体感',right:'仅右摇杆',gyro:'仅体感'} as const;
type PracticeInput=keyof typeof inputs;
type Source=keyof typeof sources;
let generation=Date.now();
let pending=Promise.resolve();
type Props={
  status?:Status; ready:boolean; busy:boolean; draft:Entry; saved:Entry;
  change:(profile:Profile)=>void; observe:()=>void; stop:()=>void;
};

export function Training({status,ready,busy,draft,saved,change,observe,stop}:Props) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const scene=useRef<ReturnType<typeof createRange>>();
  const [mode,setMode]=useState<Mode>('static');
  const [score,report]=useState(emptyScore);
  const gyro=draft.profile.gyro;
  const backdrop=useRef<HTMLCanvasElement>(null);
  const [sceneError,failScene]=useState(false);
  const [restart,restartScene]=useState(0);
  const [preferred,chooseInput]=useState<PracticeInput>('mixed');
  const [reticle,adjust]=useState(1);
  const [selectedOutput,setOutput]=useState<Source>(gyro.output==='right_stick'?'stick':'mouse');
  const [layers,setLayers]=useState('');
  const liveRound=useRef(false);
  const [round,setRound]=useState<'idle'|'ready'|'timed'>('idle');
  const [recent,setRecent]=useState<Result[]>([]);
  const [past,setPast]=useState<Result[]>([]);
  const [seconds,setSeconds]=useState(20);
  const history=useMemo(()=>{
    const dates=new Set(recent.map(r=>r.date));
    return [...recent,...past.filter(r=>!dates.has(r.date))].slice(0,60);
  },[recent,past]);
  useEffect(()=>{
    let active=true;
    void readPersonal<Result[]>('reports').then(file=>{
      if(active)setPast(file?.data??[]);
    }).catch(error=>{if(active)tell(String(error))});
    return ()=>{active=false};
  },[]);
  const [trial,setTrial]=useState<{values:number[];results:Result[]}>();
  const [best,recommend]=useState<Result>();
  const [message,tell]=useState('');
  const running=round!=='idle';
  const [fov,setFov]=useState(90);
  const [compare,setCompare]=useState(false);
  const [error,setError]=useState('');
  const [live,setLive]=useState(false);
  const [recording,setRecording]=useState(false);
  const [session,setSession]=useState(0);
  const [retry,setRetry]=useState(0);
  const [visible,setVisible]=useState(!document.hidden);
  useEffect(()=>{
    const update=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',update);
    return ()=>document.removeEventListener('visibilitychange',update);
  },[]);
  const profile=(compare?saved:draft).profile;
  const hasGyro=status?.device?.gyro;
  const input=trial?'gyro':hasGyro===false?'right':preferred;
  const output=trial?'mouse':selectedOutput;
  const full=output==='profile';
  const useThumb=!full&&input!=='gyro';
  const useGyro=full||input!=='right';
  const inputLabel=full?'跟随配置':inputs[input];
  const source=profile.gyro;
  const preview=trial?{...source,sensitivity:trial.values[trial.results.length]}:source;
  const duration=trial?15:seconds;
  const observing=visible&&!sceneError&&ready&&status?.state==='observing'&&!!status.device;
  const revision=status?.revision;
  const serialized=JSON.stringify({configuration:{...profile,gyro:preview},route:full?null:{input,output}});
  useEffect(()=>{
    const surface=backdrop.current!;
    const lost=(event:Event)=>{event.preventDefault();failScene(true)};
    surface.addEventListener('webglcontextlost',lost);
    try {
      const range=createRange(canvas.current!,report,room(surface));
      scene.current=range;
      range.setFov(fov);range.setReticle(reticle);range.reset(mode);
    }catch{failScene(true)}
    return ()=>{
      surface.removeEventListener('webglcontextlost',lost);
      scene.current?.dispose();scene.current=undefined;
    };
  },[restart]);
  useEffect(()=>{
    setError('');setLive(false);setSession(0);setLayers('');
    if(!observing) return;
    let disposed=false,started=false;
    const token=++generation;
    let poll=0,misses=0;
    const failed=(e:unknown)=>{if(!disposed){setLive(false);setError(String(e))}};
    async function read() {
      if(disposed) return;
      try {
        if(!document.hidden) {
          const view=await invoke<View|null>('training_frame');
          if(disposed) return;
          if(view?.token===token) {
            misses=0;
            if(view.error){failed(view.error);return}
            scene.current?.input(view);
            setLayers(view.layers?.join(' · ')??'');
            setSession(token);setLive(true);
          } else if(++misses>60) {
            failed(t('训练预览已断开'));
            return;
          }
        }
        poll=window.setTimeout(read,15);
      } catch(e){failed(e)}
    }
    const timer=window.setTimeout(()=>{
      pending=pending.then(async()=>{
        if(disposed) return;
        started=true;
        await invoke('training_view',{token,revision,...JSON.parse(serialized)});
        void read();
      }).catch(failed);
    },100);
    return ()=>{
      disposed=true;
      clearTimeout(timer);clearTimeout(poll);
      if(started) pending=pending.then(()=>invoke<void>('training_view',{token,revision,configuration:null})).catch(()=>{});
    };
  },[serialized,revision,observing,retry]);
  function tweak(fn:(g:Gyro)=>void) {
    const next=structuredClone(gyro);fn(next);change({...draft.profile,gyro:next});
  }
  const disabled=sceneError||busy||recording||!!status?.emitting;
  function cancel(){
    setRound('idle');setTrial(undefined);scene.current?.reset(mode);
  }
  function timed(){
    canvas.current?.focus();tell('');setRound('ready');
  }
  function guide(){
    const values=[.75,1,1.25].map(f=>Math.min(100,Math.max(.01,+(gyro.sensitivity*f).toFixed(3))));
    if(new Set(values).size<3){tell(t('请先调整灵敏度，当前值已接近范围边界。'));return}
    for(let i=2;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [values[j],values[i]]=[values[i],values[j]];
    }
    recommend(undefined);setCompare(false);setMode('static');
    setTrial({values,results:[]});timed();
  }
  useEffect(()=>{
    if(!running)return;
    if(!visible||sceneError||status?.emitting||error||(trial&&(!observing||!hasGyro))||(round==='timed'&&(liveRound.current!==live||liveRound.current&&!observing))){
      cancel();return;
    }
    if(round==='ready'){
      if(observing&&!live)return;
      const id=setTimeout(()=>{liveRound.current=live;scene.current?.reset(mode,duration);setRound('timed')},1800);
      return ()=>clearTimeout(id);
    }
    if(!score.finished)return;
    const result:Result={...score,profile:draft.id,mode,date:Date.now(),source:sources[output],fov,
      sensitivity:preview.sensitivity,ratio:preview.vertical_ratio,input:live?inputLabel:'鼠标练习',
      stickSpeed:useThumb&&output==='mouse'?profile.stick_mouse.speed:undefined,
      stickDps:output==='stick'?preview.stick_full_scale_dps:undefined,
      thumbOnly:!useGyro,
      variant:trial?'T'+(trial.results.length+1):compare?'A':'B'};
    setRecent(list=>[result,...list].slice(0,60));
    void saveResult(result).catch(e=>tell(String(e)));
    if(trial){
      const results=[...trial.results,result];
      if(results.length<3){setTrial({...trial,results});setRound('ready');return}
      const ranked=rankTrials(results);
      if(ranked.length===3)recommend(ranked[0]);
      else tell(t('样本不足，每轮至少确认四次并命中一次。'));
      setTrial(undefined);
    }
    setRound('idle');
  },[score.finished,round,visible,status?.emitting,error,live,observing,hasGyro,sceneError]);
  const locked=disabled||running;
  const tracking=trackingMode(mode);
  const complete=score.finished&&!running&&recent[0];
  const canStart=!disabled&&mode!=='free'&&!error&&(!observing||live);
  return <section className={tr.shell}>
    <div className={tr.topCard}>
      <header className={tr.hero}>
        <div className={tr.heroTitle}>
          <h2>体感训练场</h2>
          <p>{output==='profile'?'按配置处理启停、动作、配置层和快速转向，输出仅用于预览。':'选择输入和输出方式。视角只在训练场内移动，不向桌面或游戏发送输入。'}</p>
        </div>
        {!status?.emitting&&<div className={tr.modeBar} role="group" aria-label="练习模式">
          {Object.entries(modes).map(([key,name])=><button className="secondary-btn" disabled={locked} key={key} aria-pressed={key===mode}
            onClick={()=>{setMode(key as Mode);scene.current?.reset(key as Mode)}}>{t(name)}</button>)}
          {!running&&<button className="ghost-btn" onClick={()=>scene.current?.reset(mode)}>重新开始</button>}
        </div>}
      </header>
      {status?.emitting&&<div className={tr.banner}>
        <span>游戏映射仍在输出，请先停止再练习。</span>
        <button className="primary-btn" onClick={stop}>停止映射</button>
      </div>}
      {error&&<div role="alert" className={tr.banner+' '+tr.bannerError}>
        <span>{error}</span>
        <button className="secondary-btn" onClick={()=>setRetry(n=>n+1)}>重试</button>
      </div>}
      <div className={tr.toolbar}>
        <div className={tr.toolbarGroup}>
          <label className={s.routing}>输入
            <select aria-label={t('输入方式')} value={full?'profile':input} disabled={locked||full||hasGyro===false}
              onChange={e=>{chooseInput(e.target.value as PracticeInput);scene.current?.reset(mode)}}>
              {full?<option value="profile">跟随配置</option>:Object.entries(inputs).map(([key,name])=>
                <option key={key} value={key}>{t(name)}</option>)}
            </select>
          </label>
          <label className={s.routing}>输出
            <select aria-label={t('输出方式')} value={output} disabled={locked} onChange={e=>{setOutput(e.target.value as Source);scene.current?.reset(mode)}}>
              {Object.entries(sources).map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}
            </select>
          </label>
          {layers&&<strong className={tr.layerChip} translate="no">{layers}</strong>}
        </div>
        <div className={tr.toolbarGroup}>
          {running?<button className="secondary-btn" onClick={cancel}>结束本轮</button>:<>
            {mode!=='free'&&<>
              <select className={s.routing} aria-label={label('训练时长')} disabled={disabled} value={seconds}
                onChange={event=>{setSeconds(Number(event.target.value));scene.current?.reset(mode)}}>
                <option value={20}>20 s</option><option value={60}>60 s</option>
              </select>
              <button className="primary-btn" disabled={!canStart} onClick={timed}>{label('开始计分')}</button>
            </>}
            {hasGyro&&<button className="secondary-btn" disabled={disabled||!live} onClick={guide}>灵敏度盲测 · 3 × 15 s</button>}
          </>}
        </div>
      </div>
      {(message||(best&&!trial))&&<div className={tr.banner+' '+tr.bannerInfo}>
        {message&&<span role="status">{message}</span>}
        {best&&!trial&&<><span>推荐灵敏度　{best.sensitivity.toFixed(2)}×</span>
          <button disabled={locked} className="secondary-btn" onClick={()=>{tweak(g=>g.sensitivity=best.sensitivity);setCompare(false);recommend(undefined)}}>复制到草稿</button></>}
      </div>}
      {mode!=='free'&&!running&&<p className={tr.ruleStrip}>{tracking
        ?label('准星在目标内每秒得 500 至 1000 分，越靠近中心得分越高，无需按键。')
        :label('命中得 100 分，连续命中每次多得 10 分，单次最高 200 分。失误扣 50 分并中断连击，总分最低为 0。')}</p>}
    </div>
    <div className={tr.arena}>
      <div className={s.stage}>
        <canvas key={restart} ref={backdrop} aria-hidden="true"/>
        <canvas ref={canvas} tabIndex={0} aria-label={t('体感训练场')}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.focus()}}
          onPointerMove={e=>{if(e.buttons===1&&!disabled&&!(running&&live)) scene.current?.drag(e.movementX,e.movementY)}}
          onKeyDown={e=>{if(e.code==='Space'&&!disabled&&!(running&&live)){e.preventDefault();if(!e.repeat)scene.current?.press()}}}/>
        {sceneError&&<div role="alert" className={s.sceneError}>3D 场景不可用，请检查 WebGL 2 和硬件加速设置。
          <button className="secondary-btn" onClick={()=>{failScene(false);restartScene(n=>n+1)}}>重新加载场景</button>
        </div>}
        {round==='ready'&&<strong className={s.centerNote}>准备开始　{trial&&((trial.results.length+1)+' / 3')}</strong>}
        {round==='timed'&&<ScoreHud score={score} tracking={tracking} duration={duration}/>}
        {complete&&<ScoreSummary result={complete} history={history}
          retry={canStart&&!complete.variant.startsWith('T')?timed:undefined}
          reset={()=>scene.current?.reset(mode)}/>}
        <div className={s.hud}>
          {round!=='timed'&&<>
          <strong>{live?<>{t(inputLabel)} → {t(sources[output])}</>:'鼠标练习'}</strong>
          <button disabled={running} onClick={()=>scene.current?.center()}>视角回中</button></>}
          <button style={{marginInlineStart:'auto'}} onClick={()=>{const panel=canvas.current?.parentElement;
            if(document.fullscreenElement)void document.exitFullscreen();
            else void panel?.requestFullscreen().catch(e=>setError(String(e)));
          }}>{document.fullscreenElement?'退出全屏':'全屏'}</button>
        </div>
        {!running&&!complete&&mode!=='free'&&<div className={s.metrics}>
          <span>{label('自由练习')}</span>
          <span>{label('得分')}　{score.points}</span>
          {tracking?<span>{t('跟踪占比')}　{Math.round(100*score.tracking)}%</span>:<span>命中　{score.hits} / {score.attempts}</span>}
        </div>}
        {round==='timed'&&<div className={s.metrics}>
          {!tracking&&<span>命中　{score.hits} / {score.attempts}</span>}
          <span>{tracking?'跟踪占比':'命中率'}　{Math.round(100*(tracking?score.tracking:score.hits/Math.max(1,score.attempts)))}%</span>
          {tracking&&<span>{t('平均偏差')}　{score.error.toFixed(2)}°</span>}
        </div>}
      </div>
      <fieldset className={tr.sidePanel} disabled={locked}>
        {!observing&&<div className={tr.observeBox}>
          <p>{status?.state==='observing'?'请选择手柄接口，并关闭手柄界面操作。':'仅观察模式下可使用手柄练习。'}</p>
          <button className="primary-btn" disabled={status?.state!=='idle'} onClick={observe}>开始仅观察</button>
        </div>}
        {trial?<><h3>灵敏度盲测</h3><p>三轮使用相同目标顺序。按 RT / R2 确认，尽快命中更多目标。</p></>:<>
        <h3>手感对比</h3>
        <div className={tr.abRow}>
          <button className="secondary-btn" aria-pressed={compare} onClick={()=>setCompare(true)}>A 已保存</button>
          <button className="secondary-btn" aria-pressed={!compare} onClick={()=>setCompare(false)}>B 草稿</button>
        </div>
        {useThumb&&output==='mouse'&&<label className={tr.sliderField}><span className={tr.sliderHead}><span>摇杆指针速度</span><b>{profile.stick_mouse.speed} 点/秒</b></span>
          <input type="range" min={1} max={Math.max(12000,profile.stick_mouse.speed)} step={1} disabled={compare} value={profile.stick_mouse.speed}
            onChange={e=>change({...draft.profile,stick_mouse:{...draft.profile.stick_mouse,speed:+e.target.value}})}/>
        </label>}
        {output==='stick'&&<label className={tr.sliderField}><span className={tr.sliderHead}><span>游戏满杆角速度</span><b>{preview.stick_full_scale_dps} °/s</b></span>
          <input type="range" min={30} max={1440} step={1} disabled={compare} value={preview.stick_full_scale_dps}
            onChange={e=>tweak(g=>g.stick_full_scale_dps=+e.target.value)}/>
        </label>}
        {useGyro&&<><label className={tr.sliderField}><span className={tr.sliderHead}><span>体感灵敏度</span><b>{preview.sensitivity.toFixed(2)}×</b></span>
          <input type="range" min=".05" max={Math.max(10,preview.sensitivity)} step=".05" disabled={compare} value={preview.sensitivity}
            onChange={e=>tweak(g=>g.sensitivity=+e.target.value)}/></label>
        <label className={tr.sliderField}><span className={tr.sliderHead}><span>纵向比例</span><b>{preview.vertical_ratio.toFixed(2)}×</b></span>
          <input type="range" min=".05" max={Math.max(2,preview.vertical_ratio)} step=".05" disabled={compare} value={preview.vertical_ratio}
            onChange={e=>tweak(g=>g.vertical_ratio=+e.target.value)}/></label>
        <label className={tr.sliderField}><span>防抖预设</span>
          <select disabled={compare} value={smoothingPreset(preview)??''} onChange={e=>tweak(g=>{
            const pointer=structuredClone(preview);
            setSmoothingPreset(pointer,+e.target.value);
            g.jsm_response=pointer.jsm_response;
          })}>
            <option disabled value="">自定义</option>
            {smoothingPresets.map(([name,n])=><option key={n} value={n}>{t(name)}</option>)}
          </select>
        </label></>}
        </>}
        <div className={tr.divider}/>
        <label className={tr.sliderField}><span className={tr.sliderHead}><span>水平视野</span><b>{fov}°</b></span>
          <input type="range" min="55" max="120" value={fov} onChange={e=>{setFov(+e.target.value);scene.current?.setFov(+e.target.value)}}/>
        </label>
        <label className={tr.sliderField}><span className={tr.sliderHead}><span>准星大小</span><b>{reticle.toFixed(1)}×</b></span>
          <input type="range" min=".5" max="2" step=".1" value={reticle} onChange={e=>{adjust(+e.target.value);scene.current?.setReticle(+e.target.value)}}/>
        </label>
      </fieldset>
    </div>
    <div className={tr.notesCard}>
      {!tracking&&mode!=='free'&&<p>用右摇杆或体感移动视角，按 RT / R2 确认。也可在场内拖动鼠标、按空格确认。</p>}
      <p>调整写入基础层草稿。保存前可切换 A / B 对比手感。</p>
      {hasGyro&&<p>盲测临时使用纯体感输入和鼠标输出，对比当前灵敏度的 75%、100%、125%。</p>}
    </div>
    {!running&&hasGyro&&<PracticeReplay token={input==='gyro'&&output==='mouse'&&!compare&&live?session:0} reference={saved.profile.gyro}
      active={recording} onActive={setRecording}/>}
    {!trial&&<PracticeReport recent={recent} history={history} profile={draft.id}/>}
  </section>;
}
