import {useEffect,useState,useRef} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {getLanguage} from '../i18n';
import {isSensorOutput} from '../sensor-passthrough';
import type {Profile,FilterStatus} from '../types';
import {CopyAI,diagnosis} from './AIHelp';
import {CustomFilters} from './CustomFilters';
import {exportFilter,instantiate,parseFilter,type FilterPackage} from './filter-package';
import reference from '../../docs/custom-motion-filters.md?raw';
import c from './CustomFilters.module.css';
import fl from './FilterLab.module.css';

const example={format:'msfilter-v1',api_version:1,version:'1.0.0',name:'Gain',stage:'before_builtin',requires_accel:false,
  params:{gain:1},ranges:{gain:{min:0,max:2,step:0.01}},source:'fn process(sample, params) { [sample.x * params.gain, sample.y * params.gain, sample.z] }'};
const prompt=(profile:Profile)=>[
  getLanguage()==='en'?'First ask me to describe my desired feel, the problem, and the tradeoffs I can accept. Wait for my reply before writing any code.':
    '请先问我想要什么手感、遇到什么问题、能接受哪些取舍，等我回答后再写代码。不要预设需求。',
  'Develop a Motion Studio Rhai filter. Then provide a ready-to-import .msfilter UTF-8 JSON file, explain the numeric controls, possible side effects and synthetic preview checks. Use the language of my request. Follow the exact schema below, including valid slider ranges for each parameter. Do not include enabled or id.',
  JSON.stringify(example,null,2),
  JSON.stringify({output:profile.gyro.output,mode:profile.gyro.motion.mode}),
  reference
].join('\n\n');
const command=(action:string,value?:unknown)=>invoke<string|null>('filter_library',{action,content:JSON.stringify(value)});

export function FilterLab({profile,update,statuses,running,onReset,layer,back}:{
  profile:Profile;update:(change:(profile:Profile)=>void)=>void;statuses?:FilterStatus[];running:boolean;
  onReset:()=>void;layer?:string;back:()=>void;
}){
  const [library,set]=useState<FilterPackage[]>([]);
  const [ready,loaded]=useState(false),[busy,wait]=useState(false),[error,fail]=useState('');
  const [remove,ask]=useState<number>();
  const file=useRef<HTMLInputElement>(null);
  const filters=profile.gyro.motion.custom_filters??[];
  const raw=isSensorOutput(profile.gyro.output)||profile.gyro.motion.mode==='steering';
  useEffect(()=>{
    let active=true;
    command('list').then(data=>{
      if(!active)return;
      set((JSON.parse(data??'[]') as unknown[]).map(parseFilter));
      loaded(true);
    }).catch(e=>{if(active)fail(String(e))});
    return ()=>{active=false};
  },[]);
  async function save(value:FilterPackage[]|File|number){
    wait(true);fail('');
    try{
      let next:FilterPackage[];
      if(Array.isArray(value))next=value;
      else{
        if(typeof value!=='number'&&value.size>262144)throw Error('文件过大。');
        const pack=typeof value==='number'?exportFilter(filters[value],library):parseFilter(JSON.parse(await value.text()));
        next=[pack,...library.filter(f=>JSON.stringify(f)!==JSON.stringify(pack))];
      }
      await command('save',next);
      set(next);ask(undefined);
    }catch(e){fail(String(e))}finally{wait(false)}
  }
  const errors=statuses?.map(s=>s.error).filter(Boolean).join('\n');
  return <div className={fl.shell}>
    <section className={fl.card}>
      <header className={fl.hero}>
        <div className={fl.heroTitle}>
          <h2>滤波实验室</h2>
          <p><span className={fl.profilePill} translate="no">{profile.name}{layer?' / '+layer:''}</span>编辑的是当前草稿，保存配置后生效。</p>
        </div>
        <button type="button" className="secondary-btn" onClick={back}>返回体感设置</button>
      </header>
      <div className={fl.aiBar}>
        <div className={fl.aiHint}>
          <CopyAI prompt={prompt(profile)}/>
          <span>粘贴到你的 AI 工具，再告诉它想要的手感。</span>
        </div>
        {errors&&<CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('Rhai',statuses)} logs={errors}/>}
      </div>
    </section>
    <section className={fl.section}>
      <div className={fl.sectionHead}>
        <h3>滤波器库</h3>
        <div>
          <input type="file" hidden accept=".msfilter" ref={file} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void save(f)}}/>
          <button type="button" className="secondary-btn" disabled={busy||!ready} onClick={()=>file.current?.click()}>导入 .msfilter</button>
        </div>
      </div>
      <p className={fl.sectionNote}>导入后只存入本机库。添加到配置时默认停用，请先检查代码并预览。</p>
      {error&&<div className={fl.errorBox} role="alert" translate="no">{error}</div>}
      {library.length?<div className={fl.libraryList}>
        {library.map((f,index)=><div className={fl.libraryCard} key={index}>
          <div className={fl.libraryTop}>
            <div className={fl.libraryMeta}>
              <strong translate="no">{f.name}</strong>
              <span className={fl.tag} translate="no">v{f.version}</span>
              <span className={fl.tag+' '+fl.stageTag} translate="no">{f.stage}</span>
            </div>
            <div className={c.actions}>
              <button type="button" className="secondary-btn" disabled={filters.length>=4||raw&&f.stage!=='raw_gyro'}
                onClick={()=>update(p=>(p.gyro.motion.custom_filters??=[]).push(instantiate(f)))}>添加到配置</button>
              <button type="button" className="ghost-btn" onClick={()=>void command('export',f).catch(e=>fail(String(e)))}>导出 .msfilter</button>
              {remove===index?<><button type="button" className="danger-btn" disabled={busy} onClick={()=>void save(library.filter((_,i)=>i!==index))}>确认删除</button>
              <button type="button" className="ghost-btn" onClick={()=>ask(undefined)}>取消</button></>:<button type="button" className="ghost-btn" onClick={()=>ask(index)}>移除</button>}
            </div>
          </div>
          <details className={fl.codeDetails}>
            <summary>查看脚本</summary>
            <pre className={fl.codeBlock} translate="no">{f.source}</pre>
          </details>
        </div>)}
      </div>:<div className={fl.emptyLibrary}>尚未导入本机滤波器，点击右上角「导入 .msfilter」或在下方直接新建脚本。</div>}
    </section>
    <section className={fl.section}>
      <CustomFilters profile={profile} update={update} statuses={statuses} running={running} onReset={onReset} rawGyroOnly={raw} embedded
        library={library} store={busy||!ready?undefined:id=>void save(filters.findIndex(f=>f.id===id))}/>
    </section>
  </div>
}
