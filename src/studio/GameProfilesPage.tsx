import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ActionMappings, type ActionMappingsProps} from './ActionMappings';
import {profileUsesSensorOutput,setGamepadTarget} from '../sensor-passthrough';
import {FeedbackSettings, TouchpadSettings} from './PeripheralSettings';
import {Dialog} from './Controls';
import type {GamepadTarget,ProfileLayer} from '../types';
import {GameCurveCompensation} from './GameCurveCompensation';
import {flickOutput} from '../motion-presets';
import {StickInputSettings} from './ControllerInputSettings';
import {StickSettings} from './StickSettings';
import {TriggerSettings} from './TriggerSettings';
import {gameTabs, type GameTab} from './game-tabs';
import styles from './GameProfilesPage.module.css';
import {StudioIcon} from './StudioIcon';
import {MotionOutputSettings} from './AdvancedMotion';
import {MotionSettings, type MotionSettingsInputs} from './MotionSettings';
import {SettingContext,settingStyles} from './SettingLayout';
import type {SettingRequest} from './settings-catalog';
import {t} from '../i18n';

type Props = Omit<ActionMappingsProps, 'view' | 'touchOnly' | 'onClearTouch'> & {
  profileId: string;
  tab: GameTab;
  layerMode: boolean;
  editingLayerKey: string;
  motion: MotionSettingsInputs;
  editingLayer?: ProfileLayer;
  settingRequest?: SettingRequest;
  onRestoreSetting: (paths: string[]) => void;
  vigemGamepad: boolean;
  canMeasure: boolean;
  onOpenCalibration: () => void;
  onFlickCalibration: () => void;
  onMeasureCurve?: () => void;
  measuring: boolean;
  onTab: (tab: GameTab) => void;
  onEditBase: () => void;
};

export function GameProfilesPage(props: Props) {
  const {profile, status, device, blocked, capture, onUpdate, tab, onTab, layerMode} = props;
  const [touchOnly, setTouchOnly] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [searchHint,setSearchHint]=useState<string|null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const outputModeId = useId();
  const measuring = props.measuring;
  const virtual = profile.virtual_gamepad !== 'none';
  const flick = profile.gyro.motion.flick;
  const conflicts = !virtual && ((profile.gyro.enabled && profile.gyro.output==='right_stick')
    || ((profile.gyro.enabled || flick.standalone) && (flick.enabled || flick.stick_aim) && flickOutput(profile.gyro)==='right_stick'));
  const base = props.baseProfile ?? profile;
  const sensorsRequired = profileUsesSensorOutput(base);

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
        const field=candidates.find(el=>section?.contains(el)&&el.dataset.settingPath===request.path)
          ??candidates.find(el=>section?.contains(el))
          ??candidates.find(el=>el.dataset.settingPath===request.path)??candidates[0];
        const fallback=tab==='motion'?'motion-main':tab==='sticks'?'stick-deadzone':tab==='triggers'?'trigger-stages':tab==='compensation'?'game-linear-compensation':'touch-general';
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

  const selectTab = (next: GameTab) => {
    setTouchOnly(false);
    onTab(next);
  };

  const settingsBlocked = blocked || !!capture || !!status?.binding_capture || measuring;
  const settingContext = useMemo(() => ({
    layer: props.editingLayer, blocked: settingsBlocked, restore: props.onRestoreSetting, request: props.settingRequest,
  }), [props.editingLayer, settingsBlocked, props.onRestoreSetting, props.settingRequest]);
  return <SettingContext.Provider value={settingContext}>
  <div className={styles.page} data-layout={tab === 'actions' || tab === 'gameActions' ? 'mapping' : 'settings'} ref={pageRef}>
    <div className={styles.profileNavigation} ref={navigationRef}>
      <nav className={styles.configTabs} aria-label="游戏配置分类" data-pad-zone="game-tabs">
        {gameTabs.map(item=><button key={item.id} type="button" aria-current={tab===item.id?'page':undefined}
          disabled={blocked || (measuring && tab!==item.id)} data-cancel-capture
          onClick={()=>selectTab(item.id)}>
          <StudioIcon name={item.icon} size={16}/><span>{item.label}</span>
        </button>)}
      </nav>
      <section className={styles.profileHeader} aria-label="游戏配置与输出">
          <div className={styles.gameOutput}>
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
              <option value="dualshock_4" disabled={sensorsRequired&&!props.vigemGamepad}>虚拟 DualShock 4（PS4）</option>
              <option value="dualsense">虚拟 DualSense（PS5）</option>
            </select>
          </div>
          <button type="button" className="secondary-btn" aria-haspopup="dialog"
            disabled={settingsBlocked} onClick={()=>setFeedbackOpen(true)}>震动与灯光</button>
      </section>

    </div>
    {tab==='actions'&&<p className={styles.profileContext}>{virtual ? '点击手柄按键即可改键，也可以一键填入标准手柄布局。' : '把手柄按键映射成游戏里的键盘或鼠标操作。'}</p>}
    {searchHint&&<div className={settingStyles.shared}><p className={settingStyles.notice} role="status">{searchHint}</p>
      <button type="button" className="ghost-btn" onClick={()=>setSearchHint(null)}>关闭提示</button></div>}
    {measuring&&<div className={settingStyles.shared}><p className={settingStyles.notice}>正在游戏里测曲线，完成后再回来编辑。</p>
      <button type="button" className="secondary-btn" onClick={props.onOpenCalibration}>返回校准悬浮窗</button></div>}
    {conflicts && <div className={styles.warning}>体感或快速转向使用了虚拟右摇杆。请在上方选择虚拟手柄，或将对应的输出改为鼠标。</div>}
    {feedbackOpen&&<Dialog title="游戏震动与灯光" onClose={()=>setFeedbackOpen(false)}
      actions={<button type="button" className="primary-btn" onClick={()=>setFeedbackOpen(false)}>完成</button>}>
      <fieldset disabled={blocked || !!capture || measuring} className="studio-content">
      <FeedbackSettings profile={profile} device={device} status={status} layerMode={layerMode} update={onUpdate}/>
      </fieldset>
    </Dialog>}
    <div key={props.editingLayerKey} data-pad-zone="game-panel" className={styles.tabPanel}>
      {tab==='actions' || tab==='gameActions' ? <ActionMappings view={tab} profileId={props.profileId} profile={profile} baseProfile={props.baseProfile} layerId={props.editingLayerKey}
        onEditBase={props.onEditBase} onOverviewSetting={props.onTab} device={device} status={status} blocked={blocked}
        capture={capture} onCapture={props.onCapture} onCancelCapture={props.onCancelCapture} onAssignEscape={props.onAssignEscape}
        onUpdate={onUpdate} onEdit={props.onEdit} onBatch={props.onBatch} touchOnly={touchOnly} onClearTouch={()=>setTouchOnly(false)}/> :
        <fieldset className="studio-content" disabled={blocked || !!capture || measuring}>
          {tab==='sticks' && <StickInputSettings profile={profile} update={onUpdate}
            axes={status?.device && status.device.path===device?.path ? status.axes : undefined}/>}
          {tab==='sticks' && <StickSettings profile={profile} update={onUpdate} canMeasure={props.canMeasure} onFlickCalibration={props.onFlickCalibration}/>}
          {tab==='sticks'&&<MotionOutputSettings profile={profile} update={onUpdate}
            vigemGamepad={props.vigemGamepad} tab="sticks"
            canMeasure={props.canMeasure} onOpenCalibration={props.onOpenCalibration}/>}
          {tab==='compensation' && <GameCurveCompensation profile={profile} update={onUpdate} onMeasureCurve={props.onMeasureCurve}/>}
          {tab==='triggers' && <TriggerSettings profile={profile} layerMode={layerMode} update={onUpdate} onEditBase={props.onEditBase}/>}
          {tab==='touch' && <section className="app-card">
            <h2>触控设置</h2>
            <TouchpadSettings profile={profile} device={device} status={status} update={onUpdate}/>
            <div className="studio-actions">
              <button type="button" className="secondary-btn" onClick={()=>{setTouchOnly(true);onTab('gameActions');}}>查看触控绑定</button>
            </div>
            {profile.virtual_gamepad==='dualshock_4' && <p className={styles.hint}>虚拟 DualShock 4 的触摸板按键可在动作映射中绑定。</p>}
          </section>}
          {tab==='motion' && <MotionSettings {...props.motion} profile={profile} profileId={props.profileId} update={onUpdate}
            vigemGamepad={props.vigemGamepad} canMeasure={props.canMeasure} onOpenCalibration={props.onOpenCalibration}/>}
        </fieldset>}
    </div>
  </div></SettingContext.Provider>;
}
