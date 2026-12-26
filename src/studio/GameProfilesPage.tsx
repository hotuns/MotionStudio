import {useNavigationMotion} from './useStudioMotion';
import {useControllerLayout} from './ControllerLayoutPicker';
import {controllerInputLabel} from './controller-layout';
import {LayerChanges,changeRows,type PatchLayer} from './LayerChanges';
import {MotionOutputContext} from './MotionOutputDrawer';
import {LayerToolbar} from './LayerToolbar';
import {LiveMotionStrip} from './LiveInputPreview';
import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ActionMappings, type ActionMappingsProps} from './ActionMappings';
import {isSensorOutput,profileUsesSensorOutput,setGamepadTarget} from '../sensor-passthrough';
import {FeedbackSettings, TouchpadSettings} from './PeripheralSettings';
import type {GamepadTarget,Profile,ProfileLayer,LinearityTest} from '../types';
import {GameCurveCompensation} from './GameCurveCompensation';
import {flickOutput} from '../motion-presets';
import {hasGameCurveCorrection} from '../stick-response';
import {StickInputSettings} from './ControllerInputSettings';
import {StickSettings} from './StickSettings';
import {FlickStickSettings} from './FlickStickSettings';
import {TriggerSettings} from './TriggerSettings';
import {type GameTab} from './game-tabs';
import {isSimpleGameTab, isTabRelevantForProfile, profileProFeatures, visibleGameTabs, type UiMode} from './ui-mode';
import styles from './GameProfilesPage.module.css';
import {StudioIcon} from './StudioIcon';
import {MotionSettings, type MotionSettingsInputs} from './MotionSettings';
import {SettingContext,settingStyles} from './SettingLayout';
import type {SettingRequest} from './settings-catalog';
import {t} from '../i18n';

function RelatedSettings({profile,tab,uiMode,onTab,onUiMode}:{profile:Profile;tab:GameTab;uiMode:UiMode;onTab:(tab:GameTab)=>void;onUiMode:(mode:UiMode)=>void}) {
  if(tab!=='motion'&&tab!=='flick'&&tab!=='sticks')return null;
  const pro = uiMode === 'pro';
  const g=profile.gyro, f=g.motion.flick, curve=g.right_stick_curve;
  const sensor=isSensorOutput(g.output);
  const active=f.enabled||f.stick_aim;
  const available=active&&!sensor&&(g.enabled||f.standalone);
  const sameThumb=available&&profile.stick_mouse.enabled&&profile.stick_mouse.stick===f.stick;
  const mixed=available&&g.enabled&&g.motion.mode==='pointer'&&flickOutput(g)!==g.output;
  const correction=profile.virtual_gamepad!=='none'&&hasGameCurveCorrection(g);
  const thumbComp=pro&&tab==='sticks'&&correction&&curve?.linearize_stick;
  const aimComp=pro&&correction&&curve?.linearize_gyro!==false&&(
    (tab==='motion'&&g.enabled&&g.output==='right_stick'&&g.motion.mode==='pointer')||
    (tab==='flick'&&available&&flickOutput(g)==='right_stick'));
  const source=pro&&tab==='sticks'&&active;
  const gated=pro&&tab==='flick'&&active&&!sensor&&!available;
  const passthrough=pro&&tab==='motion'&&sensor&&active;
  const split=pro&&mixed&&(tab==='motion'||tab==='flick');
  const overlap=sameThumb&&(tab==='sticks'||tab==='flick');
  const rotationConflict=active&&g.motion.mode==='stick_rotation'&&g.motion.rotation.stick===f.stick&&(tab==='motion'||tab==='flick');
  if(!(source||gated||passthrough||split||overlap||aimComp||thumbComp||rotationConflict))return null;
  const goTab = (next: GameTab) => {
    if (!pro && !isSimpleGameTab(next)) onUiMode('pro');
    onTab(next);
  };
  const stickText = f.stick === 'left' ? t('左摇杆') : t('右摇杆');
  const sourceText = !available
    ? t('{0}配置了「快速转向」，但当前未生效。').replace('{0}', stickText)
    : f.suppress === 'full'
      ? t('{0}当前已用于「快速转向」，推动时不再发送普通摇杆信号。').replace('{0}', stickText)
      : f.suppress === 'deadzone' && f.enabled
        ? t('{0}外圈已用于「快速转向」，轻推仍保留普通摇杆输出。').replace('{0}', stickText)
        : t('{0}已同时开启「快速转向」，普通摇杆输出仍会保留。').replace('{0}', stickText);
  return <aside className={styles.links}>
    {rotationConflict&&<div data-warning="true">
      <span>体感旋转与快速转向不能使用同一根摇杆。请为其中一项选择另一根摇杆。</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab(tab==='motion'?'flick':'motion')}>{tab==='motion'?'前往快速转向':'前往体感设置'}</button>
    </div>}
    {source&&<div>
      <span>{sourceText}</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab('flick')}>前往快速转向</button>
    </div>}
    {overlap&&<div data-warning="true">
      <span>{f.suppress==='full'?'同一摇杆还启用了摇杆鼠标，快速转向生效时会暂停摇杆鼠标。':'同一摇杆还启用了摇杆鼠标，请检查两种输出是否会重叠。'}</span>
      {tab==='flick'?<button type="button" className="ghost-btn" onClick={()=>goTab('sticks')}>前往摇杆设置</button>
        :<button type="button" className="ghost-btn" onClick={()=>goTab('flick')}>前往快速转向</button>}
    </div>}
    {gated&&<div data-warning="true"><span>体感已关闭。请开启体感，或在启用条件中选择「关闭体感时也启用」。</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab('motion')}>前往体感设置</button>
    </div>}
    {passthrough&&<div><span>传感器直通时不会启用「快速转向」（原参数已保留）。</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab('flick')}>前往快速转向</button>
    </div>}
    {split&&<div>
      <span>{g.output==='mouse'?'体感输出鼠标，快速转向输出虚拟右摇杆。':'体感输出虚拟右摇杆，快速转向输出鼠标。'}请确认游戏支持混合输入，并分别校准。</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab(tab==='motion'?'flick':'motion')}>{tab==='motion'?'前往快速转向':'前往体感设置'}</button>
    </div>}
    {(thumbComp||aimComp)&&<div><span>已开启「线性补偿」，右摇杆输出会自动校正游戏自带的视角加速。</span>
      <button type="button" className="ghost-btn" onClick={()=>goTab('compensation')}>前往线性补偿</button>
    </div>}
  </aside>;
}

type Props = Omit<ActionMappingsProps, 'view' | 'touchOnly' | 'onClearTouch'> & {
  onSteamController?:()=>void;
  onDualSense?:(panel:'feedback'|'triggers'|'touch',side?:'left'|'right')=>void;
  onDefaults: () => void;
  undoDefaults?: () => void;
  profileId: string;
  dirty: boolean;
  tab: GameTab;
  layerMode: boolean;
  editingLayerKey: string;
  layerBlocked: boolean;
  onSelectLayer: (id: string) => void;
  onUpdateBase: (change: (profile: Profile) => void) => void;
  onBindLayer: (id: string, name: string) => void;
  motion: MotionSettingsInputs;
  editingLayer?: ProfileLayer;
  settingRequest?: SettingRequest;
  onPatchLayer:PatchLayer;
  onRestoreSetting: (paths: string[]) => void;
  canMeasure: boolean;
  canObserve: boolean;
  onObserve: () => void;
  onOpenCalibration: () => void;
  onFlickCalibration: () => void;
  onCalibrateCurve?: (test?:LinearityTest) => void;
  measuring: boolean;
  onTab: (tab: GameTab) => void;
  onEditBase: () => void;
};

export function GameProfilesPage(props: Props) {
  const {profile, status, device, blocked, capture, onUpdate, tab, onTab, layerMode} = props;
  const layout=useControllerLayout(device);
  const [onlyChanges,setOnlyChanges]=useState(false);
  useEffect(()=>setOnlyChanges(false),[props.editingLayerKey,tab,props.settingRequest]);
  const [mappingStick,setMappingStick]=useState<'left'|'right'>();
  useEffect(()=>{if(tab!=='actions'){setMappingStick(undefined);setMappingTouch(false);}},[tab]);
  const [mappingTouch, setMappingTouch] = useState(false);
  const [searchHint,setSearchHint]=useState<string|null>(null);
  const motion=useNavigationMotion(tab,true);
  const pageRef = useRef<HTMLDivElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const outputModeId = useId();
  const measuring = props.measuring;
  const virtual = profile.virtual_gamepad !== 'none';
  const flick = profile.gyro.motion.flick;
  const conflicts = !virtual && !isSensorOutput(profile.gyro.output) && ((profile.gyro.enabled && profile.gyro.output==='right_stick')
    || ((profile.gyro.enabled || flick.standalone) && (flick.enabled || flick.stick_aim) && flickOutput(profile.gyro)==='right_stick'));
  const base = props.baseProfile ?? profile;
  const sensorsRequired = profileUsesSensorOutput(base);
  const shownTabs = visibleGameTabs(props.uiMode, profile);
  const proFeatures = useMemo(() => (props.uiMode === 'simple' ? profileProFeatures(base) : []), [props.uiMode, base]);

  useEffect(() => {
    if (!isTabRelevantForProfile(tab, profile)) onTab('actions');
  }, [tab, profile.virtual_gamepad, profile.gyro.output, onTab]);

  useEffect(()=>{
    setSearchHint(null);
    const request=props.settingRequest;
    if(!request||request.tab!==tab)return;
    let nextFrame=0,focusFrame=0,timer=0;
    let highlighted:HTMLElement|undefined;
    const firstFrame=requestAnimationFrame(()=>{
      nextFrame=requestAnimationFrame(()=>{
        const page=pageRef.current;
        if(!page)return;
        const sections=Array.from(page.querySelectorAll<HTMLElement>('[data-setting-section]'));
        const section=sections.find(el=>el.dataset.settingSection===request.section);
        const candidates=Array.from(page.querySelectorAll<HTMLElement>('[data-setting-path]'))
          .filter(el=>el.dataset.settingPath?.split(' ').includes(request.path));
        const field=candidates.find(el=>section?.contains(el)&&el.dataset.settingLabel===request.label)
          ??candidates.find(el=>section?.contains(el)&&el.dataset.settingPath===request.path)
          ??candidates.find(el=>section?.contains(el)&&el.querySelector('button[aria-pressed="true"]'))
          ??candidates.find(el=>section?.contains(el))
          ??candidates.find(el=>el.dataset.settingPath===request.path)??candidates[0];
        const fallback = ({
          motion:'motion-main', sticks:'stick-deadzone', flick:'flick-main', triggers:'trigger-stages', compensation:'game-linear-compensation',
          touch:'touch-general', feedback:'feedback-general', actions:undefined, gameActions:undefined,
        })[tab];
        const target=field??section??sections.find(el=>el.dataset.settingSection===fallback);
        if(!target)return;
        for(let parent:HTMLElement|null=target;parent&&parent!==page;parent=parent.parentElement){
          if(parent instanceof HTMLDetailsElement)parent.open=true;
        }
        if(!field)setSearchHint(t('已定位「{0}」。这项设置只在对应功能或模式开启时显示，请先检查上面的开关。').replace('{0}',t(request.label)));
        focusFrame=requestAnimationFrame(()=>{
          target.scrollIntoView({block:'start'});
          const focusTarget=field
            ? target.querySelector<HTMLElement>('input[type="number"]:not(:disabled),select:not(:disabled),textarea:not(:disabled)')
              ??target.querySelector<HTMLElement>('button[role="switch"]:not(:disabled),button[aria-haspopup="dialog"]:not(:disabled),button[aria-pressed="true"]:not(:disabled)')
              ??target.querySelector<HTMLElement>('input:not(:disabled),button:not(:disabled):not([aria-controls])')
            : target.querySelector<HTMLElement>('summary,button:not(:disabled)');
          focusTarget?.focus({preventScroll:true});
          target.dataset.settingHighlight='true';highlighted=target;
          timer=window.setTimeout(()=>delete target.dataset.settingHighlight,2400);
        });
      });
    });
    return ()=>{cancelAnimationFrame(firstFrame);cancelAnimationFrame(nextFrame);cancelAnimationFrame(focusFrame);clearTimeout(timer);if(highlighted)delete highlighted.dataset.settingHighlight;};
  },[props.settingRequest,tab]);

  useLayoutEffect(() => {
    const page = pageRef.current;
    const navigation = navigationRef.current;
    if (!page || !navigation) return;
    const updateOffset = () => {
      page.style.setProperty('--profile-navigation-height', `${navigation.offsetHeight}px`);
    };
    const observer = new ResizeObserver(updateOffset);
    updateOffset();
    observer.observe(navigation);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(()=>{
    const current=navigationRef.current?.querySelector<HTMLElement>('nav [aria-current="page"]');
    const list=current?.parentElement;
    if(!list||!current)return;
    const reveal=()=>{
      const bounds=list.getBoundingClientRect(), button=current.getBoundingClientRect();
      if(button.left<bounds.left)list.scrollLeft+=button.left-bounds.left;
      if(button.right>bounds.right)list.scrollLeft+=button.right-bounds.right;
    };
    reveal();
    const observer=new ResizeObserver(reveal);
    observer.observe(list);
    return ()=>observer.disconnect();
  },[tab]);

  const selectTab = (next: GameTab) => {
    setMappingTouch(false);
    onTab(next);
  };

  const settingsBlocked = blocked || !!capture || !!status?.binding_capture || measuring;
  const settingContext = useMemo(() => ({
    base,layer: props.editingLayer, blocked: settingsBlocked, restore: props.onRestoreSetting, request: props.settingRequest, uiMode: props.uiMode,
  }), [base,props.editingLayer, settingsBlocked, props.onRestoreSetting, props.settingRequest, props.uiMode]);
  const showLayerBar = props.uiMode === 'pro' || !!(base.layers?.length) || !!props.editingLayerKey;
  const unboundCount = useMemo(() => profile.actions.filter(action => !action.input.trim()).length, [profile.actions]);
  return <SettingContext.Provider value={settingContext}>
  <div className={styles.page} data-layout={tab === 'actions' || tab === 'gameActions' ? 'mapping' : 'settings'} ref={pageRef}>
    <div className={styles.profileNavigation} ref={navigationRef}>
      <nav ref={motion.nav} className={styles.configTabs} aria-label="游戏配置分类" data-pad-zone="game-tabs">
        {shownTabs.map(item=><button key={item.id} type="button" aria-current={tab===item.id?'page':undefined}
          disabled={blocked || (measuring && tab!==item.id)} data-cancel-capture
          onClick={()=>selectTab(item.id)}>
          <StudioIcon name={item.icon} size={16}/><span>{item.label}</span>
          {item.id === 'gameActions' && unboundCount > 0 && <span className={styles.tabBadge} title={t('还有 {0} 个游戏动作未绑定手柄按键').replace('{0}', String(unboundCount))}>{unboundCount}</span>}
        </button>)}
      </nav>
      <section className={styles.gameOutput} aria-label="游戏配置与输出">
        <label htmlFor={outputModeId}>输出方式</label>
        <select id={outputModeId} className={styles.outputSelect} value={profile.virtual_gamepad}
          title={sensorsRequired?t('当前开启了传感器直通，只能切换到支持六轴传感器的虚拟手柄。'):undefined}
          disabled={blocked || layerMode || !!capture || measuring}
          onChange={event=>{
            const target = event.currentTarget.value as GamepadTarget;
            onUpdate(draft=>setGamepadTarget(draft,target));
          }}>
          <option value="none" disabled={sensorsRequired}>键盘与鼠标</option>
          <option value="xbox_360" disabled={sensorsRequired}>虚拟 Xbox 360</option>
          <option value="dualshock_4">虚拟 DualShock 4（PS4）</option>
          <option value="dualsense">虚拟 DualSense（PS5）</option>
        </select>
        <button type="button" className="ghost-btn" disabled={settingsBlocked} onClick={props.onDefaults}>恢复默认</button>
        {props.undoDefaults && <button type="button" className="ghost-btn" disabled={settingsBlocked} onClick={props.undoDefaults}>撤销恢复</button>}
      </section>
    </div>
    {showLayerBar && (
      <LayerToolbar
        profile={base}
        profileId={props.profileId}
        selected={props.editingLayerKey}
        onSelect={props.onSelectLayer}
        onUpdate={props.onUpdateBase}
        onBind={props.onBindLayer}
        blocked={props.layerBlocked}
        status={status}
        onlyChanges={onlyChanges}
        onToggleOnlyChanges={() => setOnlyChanges(current => !current)}
      />
    )}
    {tab==='actions'&&props.uiMode==='pro'&&<p className={styles.profileContext}>{virtual ? '点击手柄按键即可改键，也可以一键填入标准手柄布局。' : '把手柄按键映射成游戏里的键盘或鼠标操作。'}</p>}
    {tab==='actions'&&props.uiMode==='simple'&&proFeatures.length>0&&<div className={settingStyles.shared}>
      <p className={settingStyles.notice}>{t('当前配置包含专业功能（{0}），切到专业模式可完整编辑。').replace('{0}',proFeatures.map(item=>t(item)).join('、'))}</p>
      <button type="button" className="ghost-btn" disabled={blocked||!!capture} onClick={()=>props.onUiMode('pro')}>切换专业模式</button>
    </div>}
    {searchHint&&<div className={settingStyles.shared}><p className={settingStyles.notice} role="status">{searchHint}</p>
      <button type="button" className="ghost-btn" onClick={()=>setSearchHint(null)}>关闭提示</button></div>}
    {measuring&&<div className={settingStyles.shared}>{status?.curve_probe?.phase==='returning'
      ? <p className={settingStyles.notice}>请松开右摇杆，回中后恢复映射。</p>
      : <><p className={settingStyles.notice}>正在进行游戏内校准，结束后可继续编辑。</p>
        <button type="button" className="secondary-btn" onClick={props.onOpenCalibration}>返回校准悬浮窗</button></>}</div>}
    {conflicts && <div className={styles.warning}>体感或快速转向使用了虚拟右摇杆。请在上方选择虚拟手柄，或将对应的输出改为鼠标。</div>}
    <div ref={motion.content} key={props.editingLayerKey} data-pad-zone="game-panel" className={styles.tabPanel}>
      {props.editingLayer&&onlyChanges?<fieldset disabled={blocked||!!capture||measuring} className="studio-content"><LayerChanges patch={props.onPatchLayer} rows={changeRows(base,props.editingLayer,v=>v.split('+').map(k=>controllerInputLabel(k,layout,(device?.touchpads??0)>=2,device)).join(' + '))}/></fieldset>:tab==='actions' || tab==='gameActions' ? <ActionMappings onResetInput={layerMode?undefined:props.onResetInput} initialStick={mappingStick} initialTouch={mappingTouch} view={tab} profileId={props.profileId} profile={profile} baseProfile={props.baseProfile} layerId={props.editingLayerKey}
        onEditBase={props.onEditBase} onOverviewSetting={props.onTab} device={device} status={status} blocked={blocked}
        capture={capture} onCapture={props.onCapture} onCaptureOutput={props.onCaptureOutput} onCancelCapture={props.onCancelCapture} onAssignEscape={props.onAssignEscape}
        onUpdate={onUpdate} onEdit={props.onEdit} onBatch={props.onBatch} onTab={selectTab} touchOnly={false} onClearTouch={()=>{}}
        uiMode={props.uiMode} onUiMode={props.onUiMode}/> :
        <fieldset className={`studio-content ${settingStyles.editorGrid}`} data-parameter-editor="" disabled={blocked || !!capture || measuring}>
          <RelatedSettings profile={profile} tab={tab} uiMode={props.uiMode} onTab={selectTab} onUiMode={props.onUiMode}/>
          {tab==='sticks' && <StickInputSettings profile={profile} update={onUpdate} onMap={side=>{setMappingStick(side);selectTab('actions');}}
            axes={status?.device && status.device.path===device?.path ? status.axes : undefined}/>}
          {tab==='sticks' && <StickSettings profile={profile} update={onUpdate} onMappings={()=>selectTab('actions')}/>}
          {tab==='flick' && <FlickStickSettings key={props.profileId+':'+(device?.path??'')} profile={profile} update={onUpdate} onTab={selectTab}
            axes={status?.device&&status.device.path===device?.path?status.axes:undefined}
            canMeasure={props.canMeasure} onFlickCalibration={props.onFlickCalibration}/>}
          {tab==='compensation' && <GameCurveCompensation profile={profile} update={onUpdate} onCalibrateCurve={props.onCalibrateCurve}/>}
          {tab==='triggers' && <TriggerSettings onCenter={props.onDualSense?side=>props.onDualSense?.('triggers',side):undefined} key={JSON.stringify([device?.path,device?.id,status?.reconnects])} dirty={props.dirty} onEdit={props.onEdit} status={status} profileId={props.profileId} canObserve={props.canObserve} onObserve={props.onObserve} device={device} profile={profile} layerMode={layerMode&&!props.editingLayer?.patch} update={onUpdate} onEditBase={props.onEditBase}/>}
          {tab==='feedback' && <section className="app-card" data-setting-section="feedback-general">
            <div className={styles.feedbackHeading}>
              <h2>震动与灯光</h2>
              {props.onDualSense&&<button className="secondary-btn" type="button" onClick={()=>props.onDualSense?.('feedback')}>DualSense 控制中心</button>}
            </div>
            <FeedbackSettings canProbe={props.canMeasure} profileId={props.profileId} profile={profile} device={device}
              status={status} layerMode={layerMode} update={onUpdate}/>
          </section>}
          {tab==='touch' && <section className="app-card">
            <div className={styles.feedbackHeading}>
              <h2>触摸板设置</h2>
              {props.onDualSense&&<button className="secondary-btn" type="button" onClick={()=>props.onDualSense?.('touch')}>DualSense 控制中心</button>}
            </div>
            {props.onSteamController?<div className="studio-actions">
              <span className={styles.hint}>左右触摸板可以独立设置工作模式、分区和按压力度。</span>
              <button type="button" className="secondary-btn" onClick={props.onSteamController}>Steam Controller 2 控制中心</button>
            </div>:<TouchpadSettings profile={profile} device={device} status={status} update={onUpdate}/>}
            <div className="studio-actions">
              <span className={styles.hint}>设置好分区和模式后，请到「按键映射」选择触摸板并绑定动作。</span>
              <button type="button" className="secondary-btn" onClick={()=>{setMappingTouch(true);onTab('actions');}}>前往按键映射</button>
            </div>
          </section>}
          {tab==='motion' && <LiveMotionStrip profile={profile} device={device} status={status}
            canObserve={props.canObserve} blocked={settingsBlocked} onObserve={props.onObserve}/>}
          {tab==='motion' && <MotionOutputContext.Provider value={status}><MotionSettings {...props.motion} profile={profile} profileId={props.profileId} update={onUpdate}
            canMeasure={props.canMeasure} onOpenCalibration={props.onOpenCalibration}/></MotionOutputContext.Provider>}
        </fieldset>}
    </div>
  </div></SettingContext.Provider>;
}
