import {flickOutput} from '../motion-presets';
import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import {useLayoutEffect,useRef,useState} from 'react';
import {t} from '../i18n';
import {buttonNames,chordParts,gyroInputLabel,outputLabel,type Device,type Profile,type Status} from '../types';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {triggerNames} from './BindingFields';
import {controllerInputLabel, visibleExtensions, extensionLegend, extensionInfo, type ControllerLayout} from './controller-layout';
import {ControllerLayoutPicker, useControllerLayout} from './ControllerLayoutPicker';
import {isTriton} from './steam-controller';
import {steamAnchors} from './steam-controller-artwork';
import {actionOutputLabel,gamepadControlLabel} from './GamepadBindingEditor';
import {motionActionLabels} from './MotionActionEditor';
import Controller, {pressedControllerButtons} from './Controller';
import {entriesForGroup,overviewGroups,type OverviewEntry,type OverviewGroup} from './controller-mapping-overview';
import styles from './MappingOverview.module.css';

function labels(entry:OverviewEntry,profile:Profile,split:boolean,layout:ControllerLayout,device?:Device|null) {
  const inputLabel=(input:string)=>chordParts(input).map(part=>controllerInputLabel(part,layout,split,device)).join(' + ');
  if(entry.kind==='setting') {
    const output=entry.setting==='flick'?flickOutput(profile.gyro):profile.gyro.output;
    const passthrough=isSensorOutput(output);
    const gyroOutput=t(passthrough?sensorOutputLabel(output):output==='mouse'?'鼠标':'虚拟右摇杆');
    if(entry.setting==='stick_mouse')return {input:t(entry.input==='left_stick'?'左摇杆':'右摇杆'),output:t('移动鼠标'),name:t('摇杆鼠标'),tags:[t('持续移动')]};
    if(entry.setting==='flick')return {input:t(entry.input==='left_stick'?'左摇杆':'右摇杆'),output:gyroOutput,name:t(profile.gyro.motion.flick.stick_aim?'连续瞄准':'快速转向'),tags:[t(profile.gyro.motion.flick.standalone?'独立启用':'随体感启用')]};
    const gyro=profile.gyro;
    const tags=[gyro.activation==='always'?t('始终开启'):gyroInputLabel(gyro.activation,inputLabel)];
    if(gyro.pause_input && (gyro.activation==='always'||gyro.activation_mode==='toggle')) {
      tags.push(t('按住暂停')+' · '+gyroInputLabel(gyro.pause_input,inputLabel));
    }
    return {input:t('体感'),output:gyroOutput,name:t(passthrough?sensorOutputLabel(output):'体感瞄准'),tags};
  }
  if(entry.kind==='motion'||entry.kind==='turn') {
    const value=motionActionLabels(entry);
    return {...value,input:entry.kind==='turn'?inputLabel(entry.value.input):value.input,name:entry.value.name,tags:[value.tag,...(entry.kind==='turn'?[entry.value.degrees+'°']:[])]};
  }
  const value=entry.value,trigger=value.trigger??'down',analog=entry.kind==='gamepad'&&isAnalogGamepadBinding(value);
  return {input:inputLabel(value.input)||t('待绑定手柄'),
    output:entry.kind==='gamepad'?t('虚拟手柄')+' · '+gamepadControlLabel(value.output,profile.virtual_gamepad):actionOutputLabel(value.output,profile.virtual_gamepad,profile.layers,entry.value.cycle),
    name:entry.kind==='gamepad'?t('虚拟手柄映射'):entry.value.name,
    tags:[t(analog?'模拟量':triggerNames[trigger])+(!analog&&trigger!=='down'?' '+(value.trigger_ms??250)+' ms':''),
      ...(value.start_delay_ms?[t('延迟按下')+' '+value.start_delay_ms+' ms']:[]),
      ...(value.end_delay_ms?[t('延迟松开')+' '+value.end_delay_ms+' ms']:[]),
      ...(entry.kind==='binding'&&entry.value.cycle?[t('按次循环')]:[]),...(value.toggle?[t('输出保持')]:[]),...(value.turbo_ms!=null?[t('连发')+' '+value.turbo_ms+' ms']:[]),
      ...('repeat_ms' in value&&value.repeat_ms!=null?[t('连续滚动')+' '+value.repeat_ms+' ms']:[])],
  };
}

type Props={profile:Profile;layerName?:string;layerId:string;entries:OverviewEntry[];device?:Device|null;status?:Status;blocked:boolean;onAdd:(input:string)=>void;canAdd:boolean;onOpen:(entry:OverviewEntry)=>void};
type Leader={id:string;points:string;end:[number,number]};
export function MappingOverview({profile,layerName,layerId,entries,device,status,blocked,onOpen,onAdd,canAdd}:Props) {
  const layout=useControllerLayout(device);
  const steam=isTriton(device);
  const [selected,setSelected]=useState<string|null>(null);
  const [leaders,setLeaders]=useState<Leader[]>([]);
  const board=useRef<HTMLDivElement>(null),figure=useRef<HTMLDivElement>(null);
  const counts=new Map<string,number>();
  for(const entry of entries)for(const control of entry.controls)counts.set(control,(counts.get(control)??0)+1);
  const split=(device?.touchpads??0)>=2;
  const pressed = [...pressedControllerButtons(status)];
  // Only layout changes measure geometry. Live controller samples do not.
  useLayoutEffect(()=>{
    const container=board.current,preview=figure.current;
    if(!container||!preview)return;
    let frame=0;
    const measure=()=>{
      const svg=preview.querySelector('svg');if(!svg)return;
      const bounds=container.getBoundingClientRect(),matrix=svg.getScreenCTM();
      if(!matrix||!bounds.width)return;
      const next:Leader[]=[];
      for(const group of overviewGroups) {
        if(!group.anchor)continue;
        const card=container.querySelector<HTMLElement>('[data-overview-group="'+group.id+'"]');if(!card)continue;
        const box=card.getBoundingClientRect(),left=group.side==='left';
        const start=[(left?box.right:box.left)-bounds.left,box.top-bounds.top+30];
        const anchor = steam ? steamAnchors[group.id] : layout === 'ps' && group.id === 'left_stick' ? [424,450] :
          layout === 'ps' && group.id === 'dpad' ? [292,298] : group.anchor;
        const point = new DOMPoint(anchor[0],anchor[1]).matrixTransform(matrix);
        const end:[number,number]=[point.x-bounds.left,point.y-bounds.top];
        next.push({id:group.id,points:[start,[start[0]+(left?16:-16),start[1]],end].map(p=>p.join(',')).join(' '),end});
      }
      setLeaders(next);
    };
    const resize=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);});
    resize.observe(container);resize.observe(preview);
    container.querySelectorAll('[data-overview-group]').forEach(el=>resize.observe(el));
    frame=requestAnimationFrame(measure);return()=>{resize.disconnect();cancelAnimationFrame(frame);};
  },[entries,layout,steam]);
  function selectControl(control:string) {
    setSelected(control);
    if (!counts.has(control) && !blocked && canAdd) {
      onAdd(control==='left_stick'||control==='right_stick' ? control+'_click' : control);
      return;
    }
    const row=board.current?.querySelector<HTMLElement>('[data-overview-row][data-controls~="'+control+'"]');
    row?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'smooth'});
    row?.focus({preventScroll:true});
  }
  function mappingRow(entry:OverviewEntry,control:string) {
    const value=labels(entry,profile,split,layout,device), inherited=!!layerId&&!entry.layerId;
    return <button type="button" key={entry.id} className={styles.mapping} data-entry={entry.id} data-overview-row data-controls={control}
      data-selected={!!selected&&entry.controls.includes(selected)} disabled={blocked}
      aria-label={t(inherited&&!profile.layers?.find(l=>l.id===layerId)?.patch&&entry.kind!=='setting'?'前往基础层编辑：{0}':'编辑映射：{0}').replace('{0}',value.name+' · '+value.input+' → '+value.output)}
      onFocus={()=>setSelected(control)} onMouseEnter={()=>setSelected(control)} onClick={()=>onOpen(entry)}>
      <span className={styles.entryHeading}><strong className={styles.name} translate="no">{value.name}</strong>
        <span className={styles.tags}>{value.tags.map((tag,i)=><span key={i}>{tag}</span>)}{layerId&&<span data-inherited={inherited}>{inherited?'继承基础层':'本层配置'}</span>}</span>
      </span>
      <span className={styles.route}><span>{value.input}</span><span aria-hidden="true">→</span><kbd>{value.output||t('未设置输出')}</kbd></span>
    </button>;
  }
  function emptyRow(control:string,input=control) {
    const name=controllerInputLabel(input,layout,split,device);
    return <button type="button" key={input} className={styles.vacant} data-overview-row data-controls={control}
      disabled={blocked||!canAdd} data-selected={selected===control} aria-label={t('添加动作')+' · '+name}
      onFocus={()=>setSelected(control)} onClick={()=>onAdd(input)}>
      <span>{name}</span><span>未设置映射</span>
    </button>;
  }
  function groupCard(group:OverviewGroup) {
    const items=entriesForGroup(entries,group);
    if(group.id==='motion'&&!items.length)return null;
    const controls:readonly string[]=group.controls;
    const rows=group.id==='motion' ? items.map(entry=>mappingRow(entry,entry.controls[0])) : controls.map(control=>{
      const matches=items.filter(entry=>entry.controls.includes(control));
      const stick=control==='left_stick'||control==='right_stick';
      const click=control+'_click';
      const showClick=stick&&!matches.some(entry=>entry.kind!=='setting'&&chordParts(entry.value.input).includes(click));
      return <div key={control}>{matches.map(entry=>mappingRow(entry,control))}
        {showClick ? emptyRow(control,click) : !matches.length && emptyRow(control)}</div>;
    });
    return <section key={group.id} className={styles.card} data-overview-group={group.id} data-highlighted={!!selected&&controls.includes(selected)}>
      <h3>{t(group.name)}<span>{items.length}</span></h3><div className={styles.rows}>{rows}</div>
    </section>;
  }
  function extensionStrip() {
    return <section className={styles.extensionSection} aria-label={t('背键与扩展键')}>
      <h3>背键与扩展键</h3><div className={styles.extensionStrip}>
        {visibleExtensions(device, control=>entries.some(entry=>entry.controls.includes(control))).map(control=>{
          const items=entries.filter(entry=>entry.controls.includes(control));
          const name=controllerInputLabel(control,layout,split,device);
          return <div key={control} className={styles.extensionKey} data-active={!!status?.buttons[buttonNames.indexOf(control)]}>
            <button type="button" className={styles.extensionHead} aria-label={name} title={extensionInfo(control,device)} disabled={blocked||(!items.length&&!canAdd)}
              onClick={()=>items.length?selectControl(control):onAdd(control)}>
              {extensionLegend(control,device)}<span>{items.length||'+'}</span>
            </button>
            {items.length ? items.map(entry=>mappingRow(entry,control)) : <span className={styles.extensionEmpty}>未设置映射</span>}
          </div>;
        })}
      </div>
    </section>;
  }
  return <div className={styles.diagram}>
    <div className={styles.scope}>
      <div><span>当前草稿</span><strong translate="no">{profile.name}</strong><span className={styles.layer}>{layerName?<><span>基础层</span> + <span translate="no">{layerName}</span></>:'基础层'}</span><ControllerLayoutPicker device={device}/></div>
      <p>{layerId?'预览基础层与当前编辑层叠加，未叠加其他操作层。点击本层条目编辑；继承条目可前往基础层。':'查看各控件的动作名称和输出按键。点击映射条目编辑，点击手柄控件定位对应条目。'}</p>
    </div>
    <div ref={board} className={styles.board}>
      <svg className={styles.leaders} aria-hidden="true">{leaders.map(line=><g key={line.id} data-highlighted={!!selected&&(overviewGroups.find(g=>g.id===line.id)!.controls as readonly string[]).includes(selected)}>
        <polyline points={line.points}/><circle cx={line.end[0]} cy={line.end[1]} r={3}/>
      </g>)}</svg>
      <div className={styles.left}>{overviewGroups.filter(g=>g.side==='left').map(groupCard)}</div>
      <div ref={figure} className={styles.figure}>
        <div className={styles.pressed}><strong>{t('当前按下')}</strong>
          {pressed.length ? pressed.map(key=><kbd key={key}>{controllerInputLabel(key,layout,split,device)}</kbd>)
            : <span>{status?.device ? t('未按下按键') : t('等待手柄输入')}</span>}
        </div>
        <Controller device={device} status={status} layout={layout} bindingCounts={counts} showAllControls showBindingCounts={false} selectedControl={selected} onSelectControl={blocked ? undefined : selectControl}/>
        {extensionStrip()}
        <p>组合映射会同时出现在各成员控件旁。</p>
      </div>
      <div className={styles.right}>{overviewGroups.filter(g=>g.side==='right').map(groupCard)}</div>
      <div className={styles.extras}>{overviewGroups.filter(g=>g.side==='extra' && g.id!=='extra').map(groupCard)}</div>
    </div>
  </div>;
}
