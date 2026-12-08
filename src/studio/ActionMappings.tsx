import {useEffect,useMemo,useRef,useState} from 'react';
import {isSensorOutput} from '../sensor-passthrough';
import {chordParts,outputLabel,type Action,type Device,type GamepadBinding,type Profile,type Status} from '../types';
import {t} from '../i18n';
import {actionUsers,padKey,basePad} from '../layers';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel} from './controller-layout';
import {triggerNames} from './BindingFields';
import {modifierOutputs} from '../keyboard';
import {isAnalogGamepadBinding} from '../mapping-triggers';
import {MotionActionEditor,motionActionLabels,newMotionAction,type MotionAction} from './MotionActionEditor';
import {
  actionOutputLabel, fillStandardGamepadBindings, gamepadControlLabel,
  maxGamepadBindings, virtualGamepadControls,
} from './GamepadBindingEditor';
import styles from './GameProfilesPage.module.css';
import {MappingStatusPanel} from './MappingStatusPanel';
import {SimpleMappingView} from './SimpleMappingView';
import type {UiMode} from './ui-mode';
import {buildMappingOverview,physicalControl,type OverviewEntry} from './controller-mapping-overview';

export type CaptureKind = 'key' | 'pad';
export type Capture = {kind: CaptureKind; index: number | null; preview?: string[]; outerRing?: boolean; replaceOutput?: boolean};

export type ActionMappingsProps = {
  view: 'actions' | 'gameActions';
  profileId?: string;
  profile: Profile;
  baseProfile?: Profile;
  layerId?: string;
  onEditBase?: () => void;
  onOverviewSetting?: (tab:'motion'|'sticks'|'flick') => void;
  device?: Device | null;
  status?: Status;
  blocked: boolean;
  capture: Capture | null;
  touchOnly: boolean;
  onClearTouch: () => void;
  onCapture: (kind: CaptureKind, index: number) => void;
  onCaptureOutput: (onOutput: (output: string) => void) => void;
  onCancelCapture: () => void;
  onAssignEscape: () => void;
  onBatch: (floating?:boolean) => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  onEdit: (index: number | null, preset?: Partial<Action>, previousPad?:number) => void;
  uiMode: UiMode;
  onUiMode: (mode: UiMode) => void;
};

type MappingAction = {kind: 'binding'; value: Action} | {kind: 'gamepad'; value: GamepadBinding} | MotionAction;
type MappingRow = {action: MappingAction; index: number; input: string; output: string; tag: string};
type InputGroup = {input: string; rows: MappingRow[]};

const actionCountLabel = (count: number) => count === 1
  ? t('1 个动作') : t('{0} 个动作').replace('{0}', String(count));

export function ActionMappings({view, profile, baseProfile, layerId='', onEditBase, onOverviewSetting, profileId, status, device, blocked, capture,
  touchOnly, onClearTouch, onUpdate, onEdit, onCapture, onCaptureOutput, onCancelCapture, onAssignEscape, onBatch, uiMode, onUiMode}: ActionMappingsProps) {
  const [query,setQuery] = useState('');
  const [controlFilter,setControlFilter] = useState<string | null>(null);
  const [selected,setSelected] = useState<number | null>(null);
  const [removing,setRemoving] = useState<string | null>(null);
  const [extra,setExtra] = useState<{action: MotionAction; index: number | null} | null>(null);
  const overviewBase=baseProfile??profile;
  const overview=useMemo(()=>buildMappingOverview(overviewBase,layerId),[overviewBase,layerId]);
  const actionList = useRef<HTMLElement>(null);
  const clearFilter = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const list = actionList.current;
    const scrollArea = list?.closest('[data-pad-scroll]');
    if (!controlFilter || !list || !scrollArea) return;
    const start = list.getBoundingClientRect().top;
    const {top,bottom} = scrollArea.getBoundingClientRect();
    const headerOffset = parseFloat(getComputedStyle(list).scrollMarginBlockStart) || 0;
    if (start < top + headerOffset || start > bottom - 170) {
      clearFilter.current?.focus({preventScroll:true});
      list.scrollIntoView({block:'start', inline:'nearest'});
    }
  }, [controlFilter]);
  const layout = useControllerLayout(device);
  const search = query.trim().toLowerCase();
  const matches = (...values: string[]) => values.some(value=>value.toLowerCase().includes(search));
  const split = (device?.touchpads ?? 0) >= 2;
  const controlLabel = (control:string) => control === 'touchpad' ? t('触摸板') : controllerInputLabel(control,layout,split);
  const inputLabel = (parts: string[]) => parts.map(part => controllerInputLabel(part,layout,split)).join(' + ');
  const touches = (part: string) => physicalControl(part) === 'touchpad' || (split && part === 'misc2');
  const motion = profile.gyro.motion;
  const passthrough = isSensorOutput(profile.gyro.output);
  const gamepadOutputs = virtualGamepadControls(profile.virtual_gamepad);
  const gamepadBindings = profile.gamepad_bindings ?? gamepadOutputs.map(output=>({input:output,output}));
  const canFillGamepad = fillStandardGamepadBindings(profile.virtual_gamepad, gamepadBindings, profile.actions).length
    > gamepadBindings.length;
  const actions: {action: MappingAction; index: number}[] = [
    ...gamepadBindings.flatMap((value,index)=>gamepadOutputs.includes(value.output)
      ? [{action:{kind:'gamepad' as const,value},index}] : []),
    ...profile.actions.map((value,index)=>({action:{kind:'binding' as const,value},index})),
    ...motion.turns.map((value,index)=>({action:{kind:'turn' as const,value},index})),
    ...(passthrough?[]:motion.bindings.map((value,index)=>({action:{kind:'motion' as const,value},index}))),
  ];
  const bindingCounts = new Map<string, number>();
  const groups = new Map<string, InputGroup>();
  for (const {action,index} of actions) {
    const parts = action.kind === 'motion' ? [] : chordParts(action.value.input);
    // A chord can use two inputs from the same stick. Count that action once per physical control.
    const controls = new Set(parts.map(physicalControl));
    for (const control of controls) bindingCounts.set(control, (bindingCounts.get(control) ?? 0) + 1);
    if ((touchOnly && !parts.some(touches)) || (controlFilter && !controls.has(controlFilter))) continue;

    const labels = action.kind === 'gamepad' ? {
      input: inputLabel(parts),
      output: gamepadControlLabel(action.value.output, profile.virtual_gamepad),
      tag: isAnalogGamepadBinding(action.value) ? '模拟量' : triggerNames[action.value.trigger??'down'],
    } : action.kind === 'binding'
      ? {input: parts.length ? inputLabel(parts) : t('待绑定手柄'), output: actionOutputLabel(action.value.output,profile.virtual_gamepad,profile.layers,action.value.cycle), tag: triggerNames[action.value.trigger ?? 'down']}
      : motionActionLabels(action);
    const input = action.kind === 'turn' ? inputLabel(parts) : labels.input;
    const name = action.kind === 'gamepad' ? t('虚拟手柄映射') : action.value.name;
    if (!matches(name, input, action.value.input, labels.output, labels.tag, t(labels.tag))) continue;
    const key = action.kind === 'motion' ? 'motion:' + action.value.input : 'pad:' + parts.sort().join('+');
    const row = {action,index,input,output:labels.output,tag:labels.tag};
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, {input, rows:[row]});
  }
  const mappedControls = [...bindingCounts].sort((a,b) => b[1] - a[1]);
  const live = status?.device?.path === device?.path ? status : undefined;
  const virtual = profile.virtual_gamepad !== 'none';
  const locked = blocked || !!capture;
  const edit = (index: number) => { setSelected(index); onEdit(index); };
  const addMotion = (kind: MotionAction['kind']) => { setQuery(''); setExtra({action:newMotionAction(kind),index:null}); };
  const totalActions = overviewBase.actions.length + (overviewBase.layers??[]).reduce((sum,layer)=>sum+layer.actions.length,0);
  const canAdd = totalActions < 128 || (virtual && gamepadBindings.length < maxGamepadBindings);
  function addAction(input = touchOnly ? 'touchpad' : '') {
    if (locked || !canAdd) return;
    setQuery('');
    setControlFilter(null);
    onEdit(null,input ? {input} : undefined);
  }
  function editGamepad(value:GamepadBinding,index:number) {
    onEdit(null,{...value,name:gamepadControlLabel(value.output,profile.virtual_gamepad),
      threshold:value.threshold??0.5,output:'pad:'+value.output},index);
  }
  function selectControl(control: string) {
    setControlFilter(current => current === control ? null : control);
    setQuery('');
    setSelected(null);
    setRemoving(null);
    if (touchOnly) onClearTouch();
  }
  function openOverviewEntry(entry:OverviewEntry) {
    if(locked)return;
    if(entry.kind==='setting') {onOverviewSetting?.(entry.setting==='gyro'?'motion':entry.setting==='flick'?'flick':'sticks');return;}
    if(layerId&&!overview.layer?.patch&&!entry.layerId) {onEditBase?.();return;}
    if(entry.kind==='binding')edit(entry.index);
    else if(entry.kind==='gamepad')editGamepad(entry.value,entry.index);
    else setExtra({action:entry,index:entry.index});
  }
  function quickBind(control: string, output: string, existingIndex: number | null) {
    onUpdate(draft => {
      const nextName = outputLabel(output);
      const hasWheel = chordParts(output).some(v => v.startsWith('wheel:'));
      if (existingIndex !== null && draft.actions[existingIndex]) {
        const current = draft.actions[existingIndex];
        const prevAuto = !current.name.trim() || current.name === outputLabel(current.output);
        current.output = output;
        if (prevAuto) current.name = nextName;
        if (!hasWheel) current.repeat_ms = null;
      } else {
        // If replacing a direct virtual gamepad binding on this same input, remove it so the control stays single-rule.
        const currentPad = draft.gamepad_bindings ?? gamepadBindings;
        const padIndex = currentPad.findIndex(item => item.input === control);
        if (padIndex >= 0 && virtual) {
          (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(padIndex, 1);
        }
        draft.actions.push({
          name: nextName,
          input: control,
          output,
          trigger: 'down',
          threshold: 0.5,
        });
      }
    });
  }
  function quickGamepadBind(control: string, targetControl: string, existingIndex: number | null) {
    onUpdate(draft => {
      const list = (draft.gamepad_bindings ??= structuredClone(gamepadBindings));
      const input = targetControl === 'left_stick' || targetControl === 'right_stick'
        ? (control === 'left_stick' || control === 'right_stick' ? control : targetControl)
        : control;
      if (existingIndex !== null && list[existingIndex]) {
        list[existingIndex] = {...list[existingIndex], input, output: targetControl};
      } else {
        const actionIndex = draft.actions.findIndex(item => item.input === control || item.input === control + '_click');
        if (actionIndex >= 0 && !actionUsers(overviewBase, draft.actions[actionIndex]).length) {
          draft.actions.splice(actionIndex, 1);
        }
        list.push({input, output: targetControl});
      }
    });
  }
  function fillGamepad() {
    onUpdate(draft => {
      draft.gamepad_bindings = fillStandardGamepadBindings(draft.virtual_gamepad, draft.gamepad_bindings ?? gamepadBindings, draft.actions);
    });
    setQuery('');
    setControlFilter(null);
  }
  const rowActions = (key: string, name: string, edit: ()=>void, remove: ()=>void, usedBy?:string) =>
    <div className={styles.rowActions}>{removing===key ? <>
      {!usedBy&&
        <button type="button" className={styles.deleteButton} disabled={blocked||!!capture} onClick={()=>{remove();setRemoving(null);}}>确认删除</button>}
      <button type="button" onClick={()=>setRemoving(null)}>取消</button>
    </> : <>
      <button type="button" disabled={blocked||!!capture} aria-label={'设置 '+name} onClick={edit}>设置</button>
      <button type="button" className={styles.deleteButton} disabled={blocked||!!capture}
        aria-label={'删除 '+name} onClick={()=>setRemoving(key)}>删除</button>
    </>}</div>;

  function renderRow({action,index,input,output,tag}: MappingRow) {
    if (action.kind === 'gamepad') {
      const name = t('虚拟手柄映射');
      const open = () => editGamepad(action.value,index);
      return <tr key={'gamepad:'+index}>
        <td><div className={styles.actionName}>
          <button type="button" disabled={locked} onClick={open}>{name}</button>
          {overview.layer?.patch&&<span className={styles.triggerBadge}>{!overview.layer.patch.removed_pad.includes(padKey(action.value))?'继承基础层':
            basePad(overviewBase).some(b=>padKey(b)===padKey(action.value))?'本层覆盖':'本层新增'}</span>}
        </div></td>
        <td><button type="button" className={styles.bindingButton} disabled={locked} onClick={open}><kbd>{output}</kbd></button></td>
        <td><div className={styles.inputBinding}>
          <button type="button" className={styles.bindingButton} disabled={locked} onClick={open}>{input}</button>
          <span className={styles.triggerBadge}>{tag}</span>
          {action.value.turbo_ms!=null&&<span className={styles.triggerBadge}>连发</span>}
          {action.value.toggle&&<span className={styles.triggerBadge}>输出保持</span>}
          {action.value.allow_simultaneous&&<span className={styles.triggerBadge}>叠加生效</span>}
        </div></td>
        <td>{rowActions('gamepad:'+index, name, open, () => {
          onUpdate(draft => { (draft.gamepad_bindings??=structuredClone(gamepadBindings)).splice(index, 1); });
        })}</td>
      </tr>;
    }
    const {value,kind} = action;
    if (kind === 'binding') {
      const usedBy=layerId?'':actionUsers(overviewBase,value).map(item=>item.name).join(' / ');
      return <tr key={'binding:'+index} data-selected={selected === index}>
      <td><div className={styles.actionName}>
        <button type="button" translate="no" disabled={locked} onClick={() => edit(index)}>{value.name}</button>
        {overview.layer?.patch&&<span className={styles.triggerBadge}>{index<profile.actions.length-overview.layer.actions.length?'继承基础层':
          value.id&&overviewBase.actions.some(a=>a.id===value.id)?'本层覆盖':'本层新增'}</span>}
        {value.cycle&&<span className={styles.triggerBadge}>按次循环</span>}
        {value.turbo_ms!=null&&<span className={styles.triggerBadge}>连发</span>}
        {value.toggle&&<span className={styles.triggerBadge}>输出保持</span>}
        {usedBy&&<span className={styles.triggerBadge}>{t('触发层 · {0}').replace('{0}',usedBy)}</span>}
        {usedBy&&removing==='binding:'+index&&<small role="status">{t('请先在管理配置层中更换「{0}」的触发条件。').replace('{0}',usedBy)}</small>}
      </div></td>
      <td><button type="button" className={styles.bindingButton} disabled={locked} aria-label={'录入键鼠 ' + value.name}
        onClick={() => { setSelected(index); if(value.cycle)edit(index);else onCapture('key', index); }}><kbd>{output}</kbd>{value.repeat_ms!=null&&<small> · 每 {value.repeat_ms} ms</small>}</button></td>
      <td><div className={styles.inputBinding}>
        <button type="button" className={styles.bindingButton} disabled={locked} aria-label={'录入手柄 ' + value.name}
          onClick={() => { setSelected(index); onCapture('pad', index); }}>{input}</button>
        {value.input&&<span className={styles.triggerBadge} data-trigger={value.trigger??'down'}>{tag}</span>}
        {value.allow_simultaneous&&<span className={styles.triggerBadge}>叠加生效</span>}
      </div></td>
      <td>{rowActions('binding:'+index, value.name, ()=>edit(index), ()=>{
        onUpdate(draft=>{draft.actions.splice(index,1);});
        onCancelCapture();
        setSelected(null);
      },usedBy)}</td>
    </tr>;
    }

    const open = () => setExtra({action,index});
    return <tr key={kind+':'+index}>
      <td><div className={styles.actionName}>
        <button type="button" translate="no" disabled={locked} onClick={open}>{value.name}</button>
        <span className={styles.triggerBadge}>{tag}</span>
      </div></td>
      <td><span>{output}</span>{action.kind==='turn'&&<small translate="no"> · {action.value.degrees}°</small>}</td>
      <td>{input}</td>
      <td>{rowActions(kind+':'+index,value.name,open,()=>{
        onUpdate(draft=>{
          const motion=draft.gyro.motion;
          if(kind==='motion') motion.bindings.splice(index,1);
          else motion.turns.splice(index,1);
        });
      })}</td>
    </tr>;
  }

  return <>
    {view==='actions' ? (
      <section aria-label="手柄映射概览" data-pad-zone="mapping-overview">
        {uiMode === 'pro' && <MappingStatusPanel status={status} profileId={profileId}/>}
        <SimpleMappingView
          profile={overview.profile}
          layerId={layerId}
          layerName={overview.layer?.name}
          entries={overview.entries}
          device={device}
          status={live}
          blocked={blocked}
          canAdd={canAdd}
          canFillGamepad={canFillGamepad}
          capture={capture}
          uiMode={uiMode}
          onUiMode={onUiMode}
          onFillGamepad={fillGamepad}
          onOpen={openOverviewEntry}
          onAdd={addAction}
          onQuickBind={quickBind}
          onQuickGamepadBind={quickGamepadBind}
          onRemoveAction={index => {
            const target = profile.actions[index];
            if (target && !layerId && actionUsers(overviewBase, target).length) {
              edit(index);
              return;
            }
            const restoredControl = target ? physicalControl(target.input) : '';
            onUpdate(draft => {
              draft.actions.splice(index, 1);
              if (
                virtual &&
                restoredControl &&
                gamepadOutputs.includes(restoredControl) &&
                !(draft.gamepad_bindings ?? gamepadBindings).some(b => b.input === restoredControl || b.output === restoredControl)
              ) {
                (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).push({input: restoredControl, output: restoredControl});
              }
            });
            onCancelCapture();
            setSelected(null);
          }}
          onRemoveGamepad={index => {
            onUpdate(draft => { (draft.gamepad_bindings ??= structuredClone(gamepadBindings)).splice(index, 1); });
          }}
          onCaptureOutput={onCaptureOutput}
          onCancelCapture={onCancelCapture}
          onAssignEscape={onAssignEscape}
        />
      </section>
    ) :
    <section ref={actionList} className={styles.tableCard} aria-label="游戏动作" data-pad-zone="mapping-actions">
      <div className={styles.tableIndex}>
        {mappedControls.length > 0 ? <div className={styles.controlIndex} role="group" aria-label="有映射的手柄控件">
          {mappedControls.map(([control,count])=><button key={control} type="button" className={styles.controlChip}
            aria-label={controlLabel(control) + ' · ' + actionCountLabel(count)}
            disabled={locked} aria-pressed={controlFilter===control} onClick={()=>selectControl(control)}>
            <span>{controlLabel(control)}</span><span className={styles.chipCount}>{count}</span>
          </button>)}
        </div> : <p className={styles.hint}>添加手柄绑定后，这里会显示映射分布。</p>}
      </div>
      {capture?.index != null && <div className={styles.quickCapture} role="status">
        <span>{capture.kind === 'key' ? '按下组合键或鼠标按钮，全部松开后完成；也可滚动滚轮。' : '同时按住手柄按键或摇杆方向，全部松开后完成。'}
          {!!capture.preview?.length&&<strong> {capture.kind==='key'?outputLabel(capture.preview.join('+')):inputLabel(capture.preview)}</strong>}</span>
        <div className={styles.captureActions}>
          {capture.kind==='key'&&<button type="button" className="secondary-btn" data-cancel-capture disabled={(capture.preview??[]).filter(value=>modifierOutputs.includes(value)).length>=4} onClick={onAssignEscape}>映射 Esc</button>}
          <button type="button" className="secondary-btn" data-cancel-capture onClick={onCancelCapture}>取消录入</button>
        </div>
      </div>}
      <div className={styles.filters}>
        <input type="search" aria-label="搜索动作" placeholder="搜索动作或按键…" value={query} onChange={event => setQuery(event.target.value)} />
        <div className={styles.actionTools}>
          {touchOnly && <button type="button" className="ghost-btn" onClick={onClearTouch}>清除触控筛选</button>}
          <button type="button" className="secondary-btn" disabled={locked||!profile.actions.length} onClick={()=>onBatch()}>批量填键</button>
          <button type="button" className="secondary-btn" disabled={locked} onClick={()=>onBatch(true)}>悬浮窗录入</button>
          <button type="button" className="primary-btn" disabled={locked||!canAdd}
            onClick={()=>addAction(controlFilter==='left_stick'||controlFilter==='right_stick'?controlFilter+'_click':controlFilter ?? undefined)}>添加动作</button>
          {virtual&&<>
            {!touchOnly&&<button type="button" className="secondary-btn" disabled={locked||!canFillGamepad}
              onClick={()=>{
                onUpdate(draft=>{
                  draft.gamepad_bindings = fillStandardGamepadBindings(draft.virtual_gamepad, draft.gamepad_bindings ?? gamepadBindings,draft.actions);
                });
                setQuery('');
                setControlFilter(null);
              }}>填入标准布局</button>}
          </>}
          {!touchOnly&&<>
            {!passthrough&&<button type="button" className="secondary-btn" disabled={blocked||!!capture||profile.gyro.motion.bindings.length>=64}
              onClick={()=>addMotion('motion')}>添加体感动作</button>}
            <button type="button" className="secondary-btn" disabled={blocked||!!capture||profile.gyro.motion.turns.length>=32}
              onClick={()=>addMotion('turn')}>添加定角转身</button>
          </>}
        </div>
      </div>
      {controlFilter && <div className={styles.controlFilter}>
        <span role="status">{t('正在查看 {0} 的映射').replace('{0}',controlLabel(controlFilter))}</span>
        <button ref={clearFilter} type="button" className="ghost-btn" onClick={()=>{setControlFilter(null);setSelected(null);}}>显示全部控件</button>
      </div>}
      <div className={styles.tableScroll}>
        <table>
          <thead><tr><th>游戏动作</th><th>输出</th><th>输入</th><th>操作</th></tr></thead>
          {[...groups].sort(([left],[right])=>Number(right==='pad:')-Number(left==='pad:')).map(([key,{input,rows}])=><tbody key={key}>
            <tr className={styles.inputGroup}><th scope="rowgroup" colSpan={4}>
              <strong>{input}</strong><span>{actionCountLabel(rows.length)}</span>
            </th></tr>
            {rows.map(renderRow)}
          </tbody>)}
        </table>
        {!groups.size && <p className={styles.hint + ' studio-table-empty'}>
          {search ? '没有匹配的动作。' : controlFilter ? '这个控件还没有自定义动作。' : touchOnly ? '可以添加触摸板点按动作。' :
            virtual ? '添加手柄映射，或填入标准布局。' : '添加第一个动作，例如“跳跃 → 空格 → A”。'}
        </p>}
      </div>
    </section>}
    {extra&&(!passthrough||extra.action.kind==='turn')&&<MotionActionEditor inputLayout={layout} action={extra.action} blocked={blocked} onClose={()=>setExtra(null)}
      onSave={action=>{
        onUpdate(draft=>{
          const motion=draft.gyro.motion;
          if(action.kind==='motion') {
            if(extra.index===null) motion.bindings.push(action.value);
            else motion.bindings[extra.index]=action.value;
          } else {
            if(extra.index===null) motion.turns.push(action.value);
            else motion.turns[extra.index]=action.value;
          }
        });
        setExtra(null);
      }}/>}
  </>;
}
