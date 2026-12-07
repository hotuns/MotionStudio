import type { Device, Profile, Status } from '../types';
import Controller from './Controller';
import { Dialog, gamepadNames } from './Controls';
import { StudioIcon, type StudioIconName } from './StudioIcon';
import styles from './QuickStartGuide.module.css';
import {driverTitles,type ComponentPlan} from '../component-setup';
import {t} from '../i18n';

export type GuideStep = 'components' | 'input' | 'profile' | 'mapping';

type Props = {
  step: GuideStep;
  onStepChange: (step: GuideStep) => void;
  device?: Device | null;
  live?: Status;
  profile?: Profile;
  onClose: () => void;
  onFinish: () => void;
  onOpenDevices: () => void;
  onOpenProfiles: () => void;
  onOpenActions: () => void;
  componentPlan: ComponentPlan;
  onOpenComponents: () => void;
};

const steps: ReadonlyArray<{ id: GuideStep; title: string; icon: StudioIconName }> = [
  { id: 'components', title: '准备组件', icon: 'settings' },
  { id: 'input', title: '检查手柄输入', icon: 'controllerStatus' },
  { id: 'profile', title: '选择游戏配置', icon: 'profiles' },
  { id: 'mapping', title: '启动映射', icon: 'play' },
];

export function QuickStartGuide({
  step, onStepChange, device, live, profile, onClose, onFinish,
  onOpenDevices, onOpenProfiles, onOpenActions, componentPlan, onOpenComponents,
}: Props) {
  const index = steps.findIndex(item => item.id === step);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  const selected = device?.gamepad && device.origin !== 'virtual' && !device.open_error ? device : undefined;
  const input = selected && live?.device?.path === selected.path ? live : undefined;
  const canPractice = input && !input.emitting && (input.state === 'observing' || input.state === 'navigating');
  const observeHint = profile ? '先去「设备输入」开启监测，就能看到实时按键反馈。'
    : '先选一个游戏配置，再去「设备输入」开启监测。';

  return <Dialog
    title="快速上手"
    className={styles.dialog}
    onClose={onClose}
    actions={<>
      {previous && <button type="button" className="secondary-btn" onClick={() => onStepChange(previous.id)}>上一步</button>}
      <button type="button" className="primary-btn" onClick={next ? () => onStepChange(next.id) : onFinish}>
        {next ? '下一步' : '完成'}
      </button>
    </>}
  >
    <ol className={styles.steps} aria-label="上手步骤">
      {steps.map(({ id, title, icon }) => <li key={id}>
        <button type="button" aria-current={id === step ? 'step' : undefined} onClick={() => onStepChange(id)}>
          <StudioIcon name={icon} size={17} />
          <span>{title}</span>
        </button>
      </li>)}
    </ol>

    {step === 'components' && <section className={styles.content} aria-label="准备组件">
      <div className={styles.readiness} role="status"><StudioIcon name="settings" size={21}/><div>
        <strong>{componentPlan.ready?'所需组件已就绪':'还差必要组件，装好就能开始映射'}</strong>
        <span>{componentPlan.groups.map(group=>t(driverTitles[group.kind])).join(' · ')}</span>
      </div></div>
      <p>虚拟输出驱动一次安装所有输出方式，切换配置时即可直接使用。</p>
      <button type="button" className="primary-btn" onClick={onOpenComponents}>组件安装指引<StudioIcon name="arrow" size={14}/></button>
    </section>}

    {step === 'input' && <section className={styles.content} aria-label="检查手柄输入">
      <div className={styles.readiness} role="status">
        <StudioIcon name="controllerStatus" size={21} />
        <div>
          {selected ? <>
            <strong translate="no">{selected.name}</strong>
            <span data-live={!!input}>{input ? '输入监测中' : '未开启监测'}</span>
          </> : <strong>请选择可用的实体手柄</strong>}
        </div>
      </div>
      {input ? <>
        <div className={styles.preview}><Controller device={selected} status={input} /></div>
        {canPractice && <p>随便按几个键或推推摇杆，看看画面有没有反应。</p>}
      </> : <p>{selected ? observeHint : '插上手柄或连上蓝牙后，点「重新检测」即可。'}</p>}
      <button type="button" className="secondary-btn" onClick={onOpenDevices}>
        设备输入<StudioIcon name="arrow" size={14} />
      </button>
    </section>}

    {step === 'profile' && <section className={styles.content} aria-label="选择游戏配置">
      <div className={styles.readiness} role="status">
        <StudioIcon name="profiles" size={21} />
        <div>
          {profile ? <>
            <strong translate="no">{profile.name}</strong>
            <span>{gamepadNames[profile.virtual_gamepad]}</span>
          </> : <strong>尚未选择配置</strong>}
        </div>
      </div>
      <p>去配置列表挑一套现成的，或者新建你自己的配置。</p>
      <button type="button" className="secondary-btn" onClick={onOpenProfiles}>
        配置列表<StudioIcon name="arrow" size={14} />
      </button>
    </section>}

    {step === 'mapping' && <section className={styles.content} aria-label="启动映射">
      <p>组件、手柄和配置都备齐后，点右上角「启动映射」就能进游戏玩了。</p>
      <div className={styles.shortcut}>
        <kbd>F12</kbd><span>停止映射</span>
      </div>
      <p>想改按键、摇杆或体感手感，随时进「配置编辑」调整。</p>
      <button type="button" className="secondary-btn" onClick={onOpenActions}>
        配置编辑<StudioIcon name="arrow" size={14} />
      </button>
    </section>}
  </Dialog>;
}
