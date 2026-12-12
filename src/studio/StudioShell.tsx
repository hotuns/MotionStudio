import {t,type Language} from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { StudioIcon, type StudioIconName } from './StudioIcon';
import { Dialog } from './Controls';
import {CurrentProfilePicker, type PickerProfileItem} from './CurrentProfilePicker';
import type {LibraryGame} from '../types';
import type {CommunityProfile} from '../profile-sharing';
import {gameTabs, type GameTab} from './game-tabs';
import styles from './StudioShell.module.css';
import themeStyles from './ThemeToggle.module.css';
import {settingsCatalog,type SettingTarget} from './settings-catalog';
import {UiModeSwitch} from './UiModeSwitch';
import {isSimpleStudioPage, type UiMode} from './ui-mode';
import wechatPay from '../assets/support/wechat-pay.png';
import alipay from '../assets/support/alipay.jpg';

const pages = {
  games: { label: '配置编辑', description: '集中调整按键、摇杆、扳机、触摸板和体感手感。', icon: 'games' },
  controllerStatus: { label: '设备输入', description: '测试手柄按键、摇杆，校准陀螺仪和漂移。', icon: 'controllerStatus' },
  profiles: { label: '配置列表', description: '管理不同游戏的配置，支持导入导出和恢复。', icon: 'profiles' },
  switching: { label: '自动切换', description: '切进游戏自动换配置，也支持快捷键手动切换。', icon: 'refresh' },
  overlay: { label: '悬浮显示', description: '桌面悬浮窗与 OBS 浏览器源', icon: 'overview' },
  output: { label: '全局输出', description: '轮询频率、输出频率与显示同步', icon: 'keybinds' },
  components: { label: '组件管理', description: '驱动安装、卸载与手柄隐藏', icon: 'settings' },
  settings: { label: '更新诊断', description: '软件更新、诊断日志与恢复', icon: 'code' },
} as const;

export type StudioPage = keyof typeof pages;
const navGroups: {heading?:string; pages:StudioPage[]}[] = [
  {pages:['games','controllerStatus','overlay']},
  {heading:'配置管理', pages:['profiles','switching']},
  {heading:'系统设置', pages:['output','components','settings']},
];

type Command = { label: string; icon: StudioIconName; run: () => void; disabled?: boolean; keywords?: string; context?: string };
import {actionIds, studioKeyId, windowKey, type StudioKeys} from '../studio-keys';
import {shortcutLabel} from '../shortcuts';
type Props = {
  studioKeys: StudioKeys;
  support: { isOpen: boolean; show: () => void; close: () => void };
  page: StudioPage;
  gameTab: GameTab;
  onNavigate: (page: StudioPage) => void;
  onGameTab: (tab: GameTab) => void;
  onSetting: (target: SettingTarget) => void;
  settingsBlocked: boolean;
  children: ReactNode;
  currentController: ReactNode;
  layerControls?: ReactNode;
  controllerNavigation: ReactNode;
  profileId: string;
  activeProfileId?: string | null;
  editingActive: boolean;
  profiles: PickerProfileItem[];
  games: LibraryGame[];
  onSelectProfile: (id: string) => void;
  onChooseCommunity: (profile: CommunityProfile, gameId:string) => void;
  onNewProfile: (gameId?:string) => void;
  onRenameCurrent?: (name: string) => void;
  onDuplicateCurrent?: (name: string) => Promise<void> | void;
  onCopyCurrentCode?: () => void;
  onImportJsm: () => void;
  onGamepad: () => void;
  gamepadOn: boolean;
  gamepadAvailable: boolean;
  onOpenFolder: () => void;
  onGuide: () => void;
  onHelp: () => void;
  outputOn: boolean;
  waiting: boolean;
  preparing?: boolean;
  onStartMapping: () => void;
  onStopMapping: () => void;
  calibrating: boolean;
  stationaryCalibration: {
    ready: boolean;
    blocked: boolean;
    progress?: number;
    onStart: () => void;
  };
  outputDisabled: boolean;
  busy: boolean;
  dirty: boolean;
  pending: boolean;
  canSave: boolean;
  canApply: boolean;
  deviceCount: number;
  status: string;
  onSave: () => void;
  onApply: () => void;
  onDiscard: () => void;
  capturing: boolean;
  language:Language;
  languageDisabled:boolean;
  onLanguage:(language:Language)=>void;
  uiMode: UiMode;
  onUiMode: (mode: UiMode) => void;
  updateVersion?: string;
  setupNotice?: ReactNode;
  errorNotice?: ReactNode;
  faulted?: boolean;
};

export function StudioShell(props: Props) {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const palette = useRef<HTMLDialogElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f0f1f3' : '#101210');
    try {
      localStorage.setItem('motion-studio-theme', theme);
    } catch {
      // Keep theme switching usable when storage is unavailable.
    }
    if (isTauri()) {
      void getCurrentWindow().setTheme(theme).catch(error => console.warn('Unable to update the window theme', error));
    }
  }, [theme]);
  useEffect(() => { scrollArea.current?.scrollTo(0, 0); }, [props.page, props.gameTab]);
  useLayoutEffect(() => { if (searchOpen && !palette.current?.open) palette.current?.showModal(); }, [searchOpen]);
  const openSearch = () => { setQuery(''); setSearchOpen(true); };
  const openUpdates = () => {
    props.onNavigate('settings');
    scrollArea.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (latest.current.capturing || event.defaultPrevented || event.repeat || document.querySelector('dialog[open]')) return;
      const key = windowKey(event).shortcut;
      if (!key) return;
      const action = actionIds.find(id => studioKeyId(latest.current.studioKeys[id]) === studioKeyId(key));
      if (action === 'search') {
        event.preventDefault();
        openSearch();
      } else if (action === 'save') {
        event.preventDefault();
        latest.current.onSave();
      } else if (action === 'apply' && latest.current.canApply) {
        event.preventDefault();
        latest.current.onApply();
      }
    };
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, []);

  const blocked = props.calibrating || props.busy;
  const outputBlocked = blocked || props.capturing;
  const tools: Command[] = [
    { label: '新建配置', icon: 'profiles', run: props.onNewProfile, disabled: blocked },
    { label: '导入文本配置', icon: 'folder', keywords: 'JSM JoyShockMapper TXT CFG', run: props.onImportJsm, disabled: outputBlocked },
    { label: props.gamepadOn ? '停用手柄界面操作' : '手柄操作界面', icon: 'games', run: props.onGamepad, disabled: outputBlocked || !props.gamepadAvailable },
    { label: '软件更新', icon: 'settings', run: openUpdates },
    { label: '打开配置文件夹', icon: 'folder', run: props.onOpenFolder },
    { label: '快速上手', icon: 'help', run: props.onGuide },
    { label: '快捷键', icon: 'help', run: props.onHelp },
  ];
  const allCommands: Command[] = searchOpen ? [
    ...navGroups.flatMap(group=>group.pages.map(page=>{
      const alias=({games:'游戏配置',output:'输出设置',controllerStatus:'设备与输入',profiles:'配置库',overlay:'悬浮显示与录制',settings:'更新与诊断',components:'',switching:''})[page];
      const description=pages[page].description;
      return {...pages[page],keywords:[description,t(description),alias,t(alias),group.heading,t(group.heading??'')].join(' '),run:()=>props.onNavigate(page)};
    })),
    ...gameTabs.map(tab => ({ label: tab.shortcut, icon: tab.icon, run: () => props.onGameTab(tab.id) })),
    ...tools,
    ...(query.trim()?settingsCatalog.map(target=>({label:target.label,icon:'settings' as const,
      keywords:[target.path,target.keywords??'',t(target.keywords??'')].join(' '),context:gameTabs.find(tab=>tab.id===target.tab)?.label,
      run:()=>props.onSetting(target),disabled:props.settingsBlocked})):[]),
  ] : [];
  const words=query.trim().toLowerCase().split(/\s+/);
  const commands=allCommands.filter(command=>{
    const haystack=[command.label,t(command.label),command.keywords??'',t(command.keywords??''),command.context??'',t(command.context??''),
      command.label===pages.games.label?t('按键映射 组合键 鼠标滚轮 侧键 摇杆设置'):''].join(' ').toLowerCase();
    return words.every(word=>haystack.includes(word));
  });
  const runCommand = (command: Command) => { if (command.disabled) return; palette.current?.close(); command.run(); };
  const heading = pages[props.page];
  const light = theme === 'light';
  const outputLabel = props.faulted ? '映射异常' : props.preparing ? '正在准备输出' : props.waiting ? '等待手柄连接' : props.outputOn ? '映射运行中'
    : props.calibrating || props.capturing ? '输出已暂停' : '映射已停止';
  const stopAction = props.outputOn || props.waiting;
  const actionLabel = props.preparing ? '取消启动' : props.waiting ? '取消等待' : stopAction ? '停止映射' : props.faulted ? '重试映射' : '启动映射';
  const calibration = props.stationaryCalibration;
  const calibrationHint = props.calibrating ? props.status
    : calibration.ready ? '把手柄平放在桌上别动，2 秒后开始校准，约 5 秒完成。'
    : '请先连接手柄并开启输入监测，再做静止校准。';

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} data-pad-zone="sidebar">
        {props.currentController}
        <nav className={styles.nav}>{navGroups.map(group=>{
          const shownPages = props.uiMode === 'pro' ? group.pages : group.pages.filter(isSimpleStudioPage);
          if (!shownPages.length) return null;
          return <div className={styles.navGroup} key={group.pages[0]} role="group" aria-label={t(group.heading??'工作区')}>
          {group.heading&&<span className={styles.navHeading} aria-hidden="true">{group.heading}</span>}
          {shownPages.map(page=>
          <button type="button" key={page} data-workbench-home={page==='games'?true:undefined}
            aria-current={props.page===page?'page':undefined} aria-label={t(pages[page].label)} title={t(pages[page].label)}
            onClick={()=>props.onNavigate(page)}><StudioIcon name={pages[page].icon} size={18}/><span>{pages[page].label}</span></button>)}
        </div>;})}
        </nav>
        <div className={styles.sidebarBottom}>
          <div className={styles.utilityActions}>
            <button type="button" title={t('搜索设置和操作') + ' · ' + shortcutLabel(props.studioKeys.search)} aria-haspopup="dialog" onClick={openSearch}>
              <StudioIcon name="search" size={16}/>全局搜索
            </button>
            <button type="button" aria-haspopup="dialog" onClick={props.onGuide}>
              <StudioIcon name="play" size={16}/>快速上手
            </button>
            <button type="button" title={t('快捷键')} aria-haspopup="dialog" onClick={props.onHelp}>
              <StudioIcon name="help" size={16}/>快捷键
            </button>
            <button type="button" className={styles.supportButton} aria-haspopup="dialog" onClick={props.support.show}>
              <StudioIcon name="heart" size={16} />支持开发
            </button>
          </div>
                <div className={styles.preferences}>
                  <label title="Language / 语言">
                    <span className="language-select-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18 M12 3c5 5 5 13 0 18 M12 3c-5 5-5 13 0 18"/></svg></span>
                    <span lang="en" translate="no">Language</span>
                    <select aria-label="Language / 语言" value={props.language} disabled={props.languageDisabled} onChange={event=>props.onLanguage(event.target.value as Language)}>
                      <option value="zh-CN" translate="no">简体中文</option><option value="en" translate="no">English</option>
                    </select>
                  </label>
                  <button type="button" className={[themeStyles.themeToggle, themeStyles.compact, light ? themeStyles.on : ''].join(' ')}
                    aria-label={light ? '切换为深色主题' : '切换为浅色主题'} aria-pressed={light}
                    title={light ? '切换为深色主题' : '切换为浅色主题'} onClick={() => setTheme(light ? 'dark' : 'light')}>
                    <span className={themeStyles.labelGroup}><span className={themeStyles.icon} aria-hidden="true">{light ? '☀' : '☾'}</span></span>
                    <span className={themeStyles.switch} aria-hidden="true"><span className={themeStyles.thumb} /></span>
                  </button>
                </div>
        </div>
      </aside>
      <div className={styles.workspace}>
        <header className={styles.toolbar} data-pad-zone="toolbar">
          <div className={styles.profileTools}>
            <h1 className={styles.srOnly}>{heading.label}</h1>
            <div className={styles.profileSelect} data-profile-picker>
              <StudioIcon name="profiles" size={18} /><span>当前配置</span>
              <CurrentProfilePicker
                value={props.profileId}
                activeId={props.activeProfileId}
                profiles={props.profiles}
                games={props.games}
                disabled={blocked}
                onSelect={props.onSelectProfile}
                onChooseCommunity={props.onChooseCommunity}
                onCreate={props.onNewProfile}
                onOpenLibrary={() => props.onNavigate('profiles')}
                onRenameCurrent={props.onRenameCurrent}
                onDuplicateCurrent={props.onDuplicateCurrent}
                onCopyCurrentCode={props.onCopyCurrentCode}
              />
              {props.dirty && <span className={styles.dirtyDot} title="有未保存的修改" />}
            </div>
            <UiModeSwitch mode={props.uiMode} onChange={props.onUiMode} disabled={props.capturing} />
            {props.layerControls}
          </div>
          <div className={styles.toolbarActions}>
            {(props.uiMode === 'pro' || props.gamepadOn) && <label className={styles.gamepadMode}>
              <input type="checkbox" checked={props.gamepadOn} onChange={props.onGamepad}
                disabled={outputBlocked || (!props.gamepadOn && !props.gamepadAvailable)}/>
              手柄操作界面
            </label>}
            <button type="button" className={styles.calibrationAction + ' secondary-btn'}
              aria-label="陀螺仪静止校准" title={calibrationHint}
              disabled={calibration.blocked} onClick={calibration.onStart}>
              <StudioIcon name="gyro" size={16} />
              {props.calibrating ? '正在校准…' : '静止校准'}
            </button>
            <div className={styles.outputControls}>
              <button type="button" className={styles.mappingAction + ' ' + (stopAction ? 'danger-btn' : 'primary-btn')}
                disabled={outputBlocked || props.outputDisabled} onClick={stopAction ? props.onStopMapping : props.onStartMapping}>
                <StudioIcon name={stopAction ? 'stop' : 'play'} size={16}/>{actionLabel}
              </button>
            </div>
          </div>
          {props.errorNotice}
          {props.updateVersion && !props.faulted && <aside className={styles.updateNotice} aria-label="软件更新提醒">
            <span className={styles.updateNoticeIcon}><StudioIcon name="refresh" size={20}/></span>
            <div className={styles.updateNoticeText} role="status" aria-live="polite">
              <strong>{t('发现新版本 v{0}').replace('{0}', props.updateVersion)}</strong>
              <p>看看更新了什么，可直接下载安装。</p>
            </div>
            <button type="button" className="primary-btn" onClick={openUpdates}>查看更新<StudioIcon name="arrow" size={16}/></button>
          </aside>}
          {props.setupNotice}
        </header>
        {props.controllerNavigation}
        <div className={styles.scrollArea} ref={scrollArea} data-pad-scroll>
          <main className={styles.main} id="studio-workspace" data-pad-zone="content">
            {props.children}
          </main>
        </div>
        <footer className={[styles.footer, props.pending ? styles.footerPending : ''].join(' ')} data-pad-zone="footer">
          {props.pending && <div className={styles.pendingBar}>
            <div className={styles.editState} role="status">
              <span className={styles.dirtyDot} />
              <strong>
                {props.dirty
                  ? props.editingActive
                    ? '有未保存的修改'
                    : '有未保存的修改（与运行中的配置不同）'
                  : '已切换编辑配置，尚未应用'}
              </strong>
            </div>
            <div className={styles.footerActions}>
              {props.dirty && <button type="button" className="ghost-btn" disabled={blocked} onClick={props.onDiscard}>撤销修改</button>}
              {props.dirty && props.editingActive ? (
                <button
                  type="button"
                  className="primary-btn"
                  disabled={(!props.canApply && !props.canSave) || outputBlocked}
                  onClick={props.canApply ? props.onApply : props.onSave}
                >
                  {props.outputOn ? '保存并应用' : '保存配置'}<kbd>{shortcutLabel(props.studioKeys.save)}</kbd>
                </button>
              ) : (
                <>
                  {props.dirty && <button type="button" className="secondary-btn" disabled={!props.canSave || outputBlocked} onClick={props.onSave}>仅保存<kbd>{shortcutLabel(props.studioKeys.save)}</kbd></button>}
                  <button type="button" className="primary-btn" disabled={!props.canApply || outputBlocked} onClick={props.onApply}>
                    {props.dirty ? '保存并切换应用' : '切换并应用'}<kbd>{shortcutLabel(props.studioKeys.apply)}</kbd>
                  </button>
                </>
              )}
            </div>
          </div>}
          <div className={styles.footerRow}>

            <div className={styles.statusBar} role="status">
              <span className={styles.outputStatus} data-running={props.outputOn} data-faulted={props.faulted}>
                <span className={styles.statusDot} aria-hidden="true" />{outputLabel}
              </span>
              {calibration.progress !== undefined && <progress className={styles.calibrationProgress}
                aria-label="传感器校准进度" max={1} value={calibration.progress} />}
              <span className={styles.statusMessage} title={props.status}>{props.status}</span>
              <span className={styles.connection}>{props.deviceCount ? props.deviceCount + ' 台设备' : '未连接设备'}</span>
              <span className={styles.stopHint}><kbd>F12</kbd> 停止映射</span>
            </div>
          </div>
        </footer>
      </div>
      {props.support.isOpen && <Dialog title="支持开发" onClose={props.support.close}
        actions={<button type="button" className="secondary-btn" onClick={props.support.close}>关闭</button>}>
        <div className={styles.supportBody}>
          <p>如果 Motion Studio 让你的手柄玩起来更顺手，欢迎请我喝杯咖啡。你的支持会帮助我购置测试手柄、验证不同固件，并继续维护新功能。</p>
          <div className={styles.supportCodes}>
            <figure>
              <figcaption>微信支付</figcaption>
              <svg viewBox="298 380 663 663" role="img" aria-label="微信收款码">
                <image href={wechatPay} width="1259" height="1714" />
              </svg>
            </figure>
            <figure>
              <figcaption>支付宝</figcaption>
              <svg viewBox="157 584 856 856" role="img" aria-label="支付宝收款码">
                <image href={alipay} width="1170" height="1755" />
              </svg>
            </figure>
          </div>
        </div>
      </Dialog>}
      {searchOpen && <dialog className={styles.palette} ref={palette} aria-labelledby="studio-search-title" onClose={() => setSearchOpen(false)}>
        <div data-pad-hints/>
        <h2 className={styles.srOnly} id="studio-search-title">搜索设置和操作</h2>
        <div className={styles.paletteHeader}>
          <StudioIcon name="search" />
          <input autoFocus aria-label="搜索设置和操作" placeholder="搜索参数、页面或操作…" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') { const command=commands.find(item=>!item.disabled); if(command)runCommand(command); }
              if (event.key === 'ArrowDown') { event.preventDefault(); palette.current?.querySelector<HTMLButtonElement>('[data-command]:not(:disabled)')?.focus(); }
            }} />
          <button type="button" className={styles.closeButton} aria-label="关闭搜索" onClick={() => palette.current?.close()}><StudioIcon name="close" size={18} /></button>
        </div>
        <p className={styles.paletteHint}>输入想找的设置名，选中后直接跳转过去。</p>
        <div className={styles.commandList}>
          {commands.map(command => <button type="button" data-command key={command.label} disabled={command.disabled} onClick={() => runCommand(command)}>
            <StudioIcon name={command.icon} size={18} /><span>{command.label}{command.context&&<small>{command.context}</small>}</span><StudioIcon name="arrow" size={16} />
          </button>)}
          {!commands.length && <p>没有匹配的操作</p>}
        </div>
      </dialog>}
    </div>
  );
}
