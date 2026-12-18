import {powerLabel} from './ControllerInfo';
import { useRef, useState } from 'react';
import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import {nativeSmoothing,usesJsmAim} from '../motion-presets';
import {controllerInputLabel} from './controller-layout';
import { buttonNames, type Device, type Profile, type Status } from '../types';
import Controller from './Controller';
import { QuickStartGuide, type GuideStep } from './QuickStartGuide';
import { StudioIcon, type StudioIconName } from './StudioIcon';
import type { StudioPage } from './StudioShell';
import type { GameTab } from './game-tabs';
import styles from './StudioOverview.module.css';
import type {ComponentPlan} from '../component-setup';

type Props = {
  profile?: Profile;
  device?: Device | null;
  status?: Status;
  deviceCount: number;
  guideStep: GuideStep;
  onGuideStepChange: (step: GuideStep) => void;
  onNavigate: (page: StudioPage, tab?: GameTab) => void;
  componentPlan: ComponentPlan;
  onOpenComponents: () => void;
};

const tools: {page: StudioPage; tab?: GameTab; icon: StudioIconName; title: string; description: string}[] = [
  {page:'games', tab:'actions', icon:'keybinds', title:'配置编辑', description:'改键位、调摇杆和扳机'},
  {page:'games', tab:'motion', icon:'gyro', title:'调校体感', description:'调体感灵敏度、方向和防抖'},
  {page:'controllerStatus', icon:'controllerStatus', title:'设备输入', description:'测按键、看陀螺仪和校准'},
  {page:'profiles', icon:'profiles', title:'游戏与配置', description:'切换、导入或分享配置'},
  {page:'switching', icon:'refresh', title:'自动切换', description:'按游戏窗口自动切配置'},
  {page:'components', icon:'settings', title:'输出与隐藏', description:'虚拟输出、手柄隐藏与驱动维护'},
];

export function StudioOverview({ profile, device, status, deviceCount, guideStep, onGuideStepChange, onNavigate, componentPlan, onOpenComponents }: Props) {
  const [guideOpen, setGuideOpen] = useState(false);
  const guideButton = useRef<HTMLButtonElement>(null);
  const usableDevice = device?.gamepad && device.origin !== 'virtual' && !device.open_error;
  const reading = !!status && ['running', 'observing', 'navigating', 'calibrating', 'capturing', 'capture_release'].includes(status.state);
  const live = usableDevice && reading && status?.device?.path === device?.path ? status : undefined;
  const sensorLive = live && device?.gyro && !live.ui_navigation ? live : undefined;
  const session = !!status && !status.ui_navigation &&
    ['running', 'observing', 'waiting', 'preparing_output', 'calibrating', 'capturing', 'capture_release'].includes(status.state);
  const pressed = buttonNames.filter((_, i) => live?.buttons[i]);
  const gyro = profile?.gyro;
  const smooth = gyro&&usesJsmAim(gyro)?nativeSmoothing(gyro):undefined;
  const sensorOutput = isSensorOutput(gyro?.output);
  const windowMs = sensorOutput ? gyro?.ds4_imu_filter?.smoothing_ms??0
    : smooth?(smooth.enabled?smooth.window:0):gyro?.smoothing_ms??0;
  const output = profile?.virtual_gamepad === 'dualsense' ? 'DualSense'
    : profile?.virtual_gamepad === 'dualshock_4' ? 'DualShock 4'
    : profile?.virtual_gamepad === 'xbox_360' ? 'Xbox 360' : '键盘与鼠标';
  const gyroMode = !gyro ? '—' : !gyro.enabled ? '关闭'
    : isSensorOutput(gyro.output) ? sensorOutputLabel(gyro.output)
    : gyro.motion.mode === 'steering' ? '姿态控制摇杆'
    : gyro.motion.mode === 'stick_rotation' ? '体感旋转摇杆方向'
    : gyro.output === 'right_stick' ? '右摇杆瞄准' : '鼠标瞄准';

  function closeGuide() {
    setGuideOpen(false);
    requestAnimationFrame(() => {
      if (!document.querySelector('dialog[open]')) guideButton.current?.focus();
    });
  }

  function openGuideDestination(page: StudioPage, tab?: GameTab) {
    closeGuide();
    onNavigate(page, tab);
  }

  return <div className={styles.overview}>
    <div className={styles.workspace}>
      <section className={styles.inputPanel} aria-label="手柄输入">
        <div className={styles.panelHeading}>
          <h2>手柄输入</h2>
          <button type="button" className={styles.textButton} onClick={() => onNavigate('controllerStatus')}>管理设备<StudioIcon name="arrow" size={14} /></button>
        </div>
        {device ? <>
          <div className={styles.deviceHeading}>
            <h3 translate="no">{device.name}</h3>
            {live?.power && <span>{powerLabel(live.power)}</span>}
            <span className={styles.deviceState} data-live={!!live} data-error={!!device.open_error}>
              <i aria-hidden="true" />
              {device.open_error ? '接口不可用' : device.origin === 'virtual' ? '虚拟设备'
                : live?.ui_navigation ? '手柄操作中' : live ? '输入监测中' : '未开启监测'}
            </span>
          </div>
          {device.open_error && <p className={styles.error}>{device.open_error}</p>}
          <div className={styles.controllerStage}><Controller device={device} status={live} /></div>
          <div className={styles.pressedRow}>
            {pressed.length ? <>
              {pressed.slice(0, 8).map(button => <span key={button}>{controllerInputLabel(button,'xbox',(device?.touchpads??0)>=2,device)}</span>)}
              {pressed.length > 8 && <span>+{pressed.length - 8}</span>}
            </> : <p>{live ? '随便按几个键或推推摇杆，看看实时反馈。'
              : '去「设备输入」开启监测，就能看到实时按键反馈。'}</p>}
          </div>
          <details className={styles.telemetry}>
            <summary>查看陀螺仪实时数据</summary>
            {live?.ui_navigation ? <p className={styles.sensorHint}>手柄操控界面时只显示按键和摇杆。</p> : <dl className={styles.readout}>
              <div><dt>陀螺仪频率</dt><dd>{sensorLive?.stats.gyro_hz ? Math.round(sensorLive.stats.gyro_hz) : '—'}<small>Hz</small></dd></div>
              {['X', 'Y', 'Z'].map((axis, i) => <div key={axis}>
                <dt>陀螺仪 {axis}</dt><dd>{sensorLive?.gyro[i].toFixed(1) ?? '—'}<small>°/s</small></dd>
              </div>)}
            </dl>}
          </details>
        </> : <div className={styles.emptyState}>
          <div className={styles.emptyIcon}><StudioIcon name="controllerStatus" size={40} /></div>
          <h3>{deviceCount ? '选择映射使用的手柄' : '等待手柄连接'}</h3>
          <p>{deviceCount ? '去「设备输入」挑一个手柄接口，测一下按键和体感。'
            : '插上手柄、连好蓝牙或 2.4G 接收器，再去「设备输入」看看。'}</p>
          <button type="button" className="secondary-btn" onClick={() => onNavigate('controllerStatus')}>设备输入</button>
        </div>}
      </section>

      <div className={styles.configArea}>
        <section className={styles.profileSummary} aria-label="编辑中的配置">
          <div className={styles.profileTopline}>
            <span className={styles.eyebrow}>当前配置</span>
            <button ref={guideButton} type="button" className="secondary-btn" aria-haspopup="dialog"
              aria-expanded={guideOpen} onClick={() => setGuideOpen(true)}>
              <StudioIcon name="help" size={16} />快速上手
            </button>
          </div>
          <h2 translate={profile ? 'no' : undefined}>{profile?.name ?? '选择游戏配置'}</h2>
          {profile ? <dl className={styles.profileValues}>
            <div><dt><StudioIcon name={profile.virtual_gamepad === 'none' ? 'keybinds' : 'games'} size={14} /><span>输出方式</span></dt><dd>{output}</dd></div>
            <div><dt><StudioIcon name="gyro" size={14} /><span>体感控制</span></dt><dd>{gyroMode}</dd></div>
          </dl> : <p className={styles.profileHint}>去「游戏与配置」挑一套现成的，或者新建你自己的配置。</p>}
          {session && status?.profile_name && <p className={styles.sessionNote}>
            <span>会话配置</span><strong translate="no">{status.profile_name}</strong>
          </p>}
        </section>

        <nav aria-label="工作台" className={styles.toolsPanel}>
          <div className={styles.primaryTools}>
            {tools.slice(0, 2).map(({page, tab, icon, title, description}) => <button
              type="button" key={title} className={styles.primaryTool} onClick={() => onNavigate(page, tab)}>
              <span className={styles.primaryIcon}><StudioIcon name={icon} size={23} /></span>
              <StudioIcon name="arrow" size={17} />
              <span className={styles.toolCopy}><strong>{title}</strong><small>{description}</small></span>
            </button>)}
          </div>
          <div className={styles.secondaryTools}>
            {tools.slice(2).map(({page, tab, icon, title, description}) => <button
              type="button" key={title} className={styles.secondaryTool} onClick={() => onNavigate(page, tab)}>
              <span className={styles.secondaryIcon}><StudioIcon name={icon} size={20} /></span>
              <span className={styles.toolCopy}><strong>{title}</strong><small>{description}</small></span>
              <StudioIcon name="arrow" size={14} />
            </button>)}
          </div>
        </nav>

        {gyro?.enabled && <details className={styles.profileDetails}>
          <summary>调校参数</summary>
          <dl className={styles.tuningValues}>
            {!sensorOutput&&<div><dt>水平 / 垂直灵敏度</dt><dd>{gyro.sensitivity.toFixed(1)} / {(gyro.sensitivity * gyro.vertical_ratio).toFixed(1)}</dd></div>}
            <div><dt>平滑时间</dt><dd>{windowMs>0?windowMs+' ms':'关闭'}</dd></div>
          </dl>
        </details>}
      </div>
    </div>
    <p className={styles.purpose}>将手柄操作转换为键盘、鼠标或虚拟手柄输入，支持体感瞄准。</p>
    {guideOpen && <QuickStartGuide step={guideStep} onStepChange={onGuideStepChange}
      device={device} live={live} profile={profile} onClose={closeGuide}
      onFinish={() => { onGuideStepChange('components'); closeGuide(); }}
      componentPlan={componentPlan} onOpenComponents={()=>{closeGuide();onOpenComponents();}}
      onOpenDevices={() => openGuideDestination('controllerStatus')}
      onOpenProfiles={() => openGuideDestination('profiles')}
      onOpenActions={() => openGuideDestination('games', 'actions')} />}
  </div>;
}
