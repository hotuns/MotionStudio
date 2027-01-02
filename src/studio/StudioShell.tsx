import {LayerSlot} from './LayerSlot';
import {useNavigationMotion,useDialogMotion,reduceMotion} from './useStudioMotion';
import {t,type Language} from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { StudioIcon, type StudioIconName } from './StudioIcon';
import { Dialog } from './Controls';
import {CurrentProfilePicker, type PickerProfileItem} from './CurrentProfilePicker';
import type {LibraryGame, Snapshot} from '../types';
import {gameOf} from '../game-library';
import type {CommunityProfile} from '../profile-sharing';
import {gameTabs, type GameTab} from './game-tabs';
import styles from './StudioShell.module.css';
import {useSidebar,type SidebarMode} from './useSidebar';
import {RELEASE_NOTES_VERSION} from './ReleaseNotesDialog';
import {settingsCatalog,type SettingTarget} from './settings-catalog';
import {isPlugin,pluginIds,pluginLabels,type PluginId} from './plugin-manager';
import {SystemTabs, systemSections, systemTabFor, type SystemTab} from './SystemTabs';
import {UiModeSwitch} from './UiModeSwitch';
import {isSimpleStudioPage, type UiMode} from './ui-mode';

const supportBase = 'https://objectstorageapi.bja.sealos.run/xxnaqnbp-motionstudio/support/';

function SupportCode({file, label, alt}: {file: 'wechat-pay.png' | 'alipay.png'; label: string; alt: string}) {
  // Refresh on opening the dialog even if a replacement has a long cache lifetime.
  const [revision, setRevision] = useState(Date.now);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const src = supportBase + file + '?v=' + revision;
  return <figure>
    <figcaption>{label}</figcaption>
    <div className={styles.supportImage} aria-busy={state === 'loading'}>
      {state === 'error' ? <div role="status">
        <p>收款码加载失败，请检查网络连接。</p>
        <button type="button" className="secondary-btn" onClick={()=>{
          setRevision(Date.now());
          setState('loading');
        }}>重试</button>
      </div> : <>
        {state === 'loading' && <span role="status">正在加载收款码…</span>}
        <img key={src} src={src} alt={alt} referrerPolicy="no-referrer"
          onLoad={()=>setState('ready')} onError={()=>setState('error')}/>
      </>}
    </div>
  </figure>;
}

const pages = {
  ...pluginLabels,
  games: { label: '配置编辑', description: '集中调整按键、摇杆、扳机、触摸板和体感手感。', icon: 'editProfile' },
  controllerStatus: { label: '设备输入', description: '测试手柄按键、摇杆，校准陀螺仪和漂移。', icon: 'controllerStatus' },
  profiles: { label: '游戏与配置', description: '管理不同游戏的配置，支持导入导出和恢复。', icon: 'profiles' },
  switching: { label: '自动切换', description: '切进游戏自动换配置，也支持快捷键手动切换。', icon: 'refresh' },
  output: { label: '全局输出', description: '轮询频率、输出频率与显示同步', icon: 'keybinds' },
  ...systemSections,
} as const;

export type StudioPage = keyof typeof pages;
const sidebar = {...pages, system: {label:'系统设置',icon:'settings'}} as const;
const primaryPages=['games','profiles','switching','output'] as const;

type Command = { label: string; icon: StudioIconName; run: () => void; disabled?: boolean; keywords?: string; context?: string };
import {actionIds, studioKeyId, windowKey, type StudioKeys} from '../studio-keys';
import {shortcutLabel} from '../shortcuts';
type Props = {
  shortcutsEnabled?: boolean;
  mappingPaused?: boolean;
  padHeld?: boolean;
  onTogglePause?: () => void;
  studioKeys: StudioKeys;
  stopFunction: number;
  support: { isOpen: boolean; show: () => void; close: () => void };
  page: StudioPage;
  pinned?: PluginId[];
  userPins?:{id:string;name:string}[];
  activeUser?:string;
  openUser?:(id:string)=>void;
  gameTab: GameTab;
  onNavigate: (page: StudioPage) => void;
  onGameTab: (tab: GameTab) => void;
  onSetting: (target: SettingTarget) => void;
  settingsBlocked: boolean;
  children: ReactNode;
  currentController: ReactNode;
  layerControls?: ReactNode;
  activeLayers?: string[];
  controllerNavigation: ReactNode;
  profileId: string;
  activeProfileId?: string | null;
  editingActive: boolean;
  profiles: PickerProfileItem[];
  games: LibraryGame[];
  detectedGame?: Snapshot['detected_game'];
  onOpenLibrary?: (gameId: string) => void;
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
  onImportConfig: (gameId?: string) => void;
  onExportCurrent?: () => void;
  onShowNotes: () => void;
  onGuide: () => void;
  onOpenManual: () => void;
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
  bindingProgress?: 'saved'|'pending';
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
  onInstallUpdate?: () => void;
  updating?: boolean;
  updateDisabled?: boolean;
  setupNotice?: ReactNode;
  errorNotice?: ReactNode;
  faulted?: boolean;
};

function PendingBar({visible,children}:{visible:boolean;children:ReactNode}){
  const bar=useRef<HTMLDivElement>(null);
  const [mounted,setMounted]=useState(false);
  const previous=useRef<ReactNode>(null);
  useLayoutEffect(()=>{
    if(visible)previous.current=children;
  },[visible,children]);
  useLayoutEffect(()=>{
    const element=bar.current;
    if(!element)return;
    element.inert=!visible;
    if(reduceMotion()){
      setMounted(visible);
      return;
    }
    if(visible)setMounted(true);
    const animation=element.animate([
      {height:'0px',opacity:0,translate:'0 8px'},
      {height:element.scrollHeight+'px',opacity:1,translate:'0 0'}
    ],{duration:visible?195:145,direction:visible?'normal':'reverse',easing:'cubic-bezier(.2,.7,.25,1)',fill:'both'});
    animation.onfinish=()=>{
      if(!visible)setMounted(false);
      else animation.cancel();
    };
    return ()=>animation.cancel();
  },[visible]);
  if(!visible&&!mounted)return null;
  return <div ref={bar} className={styles.pendingClip}>
    <div className={styles.pendingBar}>{visible?children:previous.current}</div>
  </div>;
}

export function StudioShell(props: Props) {
  const layout=useSidebar();
  const [layerSlot,setLayerSlot]=useState<HTMLDivElement|null>(null);
  const [moreOpen,setMoreOpen]=useState(false);
  const more=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{if(moreOpen)more.current?.showModal();},[moreOpen]);
  const closeMore=useDialogMotion(more,moreOpen,()=>more.current?.close());
  const launch=(action:()=>void)=>{more.current?.close();action();};
  const toggleLabel=t(layout.dock?'展开侧栏':'收起侧栏');
  const canToggle=props.shortcutsEnabled&&!actionIds.some(id=>studioKeyId(props.studioKeys[id])===studioKeyId({key:'B',ctrl:true,alt:false,shift:false}));
  const [hint,setHint]=useState<{text:string;y:number}|null>(null);
  function showHint(target:EventTarget){
    const button=(target as Element).closest('button');
    const label=button?.querySelector('span');
    const utility=button?.hasAttribute('data-dock-utility');
    if(!button||button.hasAttribute('data-device-trigger')||(!layout.dock&&!utility&&label?.textContent===button.ariaLabel&&label.scrollWidth<=label.clientWidth)){setHint(null);return;}
    const rect=button.getBoundingClientRect();
    const text=[button.ariaLabel,button.dataset.shortcut].filter(Boolean).join(' · ');
    setHint({text,y:Math.max(24,Math.min(innerWidth-24,rect.left+rect.width/2))});
  }
  useLayoutEffect(()=>setHint(null),[layout.dock,props.page,props.language,moreOpen]);
  const pinned=props.pinned??[];
  const pinnedActive=isPlugin(props.page)&&pinned.includes(props.page)||!!props.userPins?.some(i=>i.id===props.activeUser);
  const systemTab = systemTabFor(props.page);
  const motion=useNavigationMotion((systemTab&&!pinnedActive?'system':props.page)+'/'+(props.activeUser??''));
  const lastSystemTab = useRef<SystemTab>('settings');
  useLayoutEffect(()=>{if(systemTab)lastSystemTab.current=systemTab},[systemTab]);
  const openSystem = () => props.onNavigate(lastSystemTab.current);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [maximized, setMaximized] = useState(false);
  const tauriWindow = isTauri();

  useEffect(() => {
    if (!tauriWindow) return;
    const win = getCurrentWindow();
    let active = true;
    const syncMax = () => {
      void win.isMaximized().then(v => { if (active) setMaximized(v); }).catch(() => {});
    };
    syncMax();
    const unlisten = win.onResized(syncMax);
    return () => {
      active = false;
      void unlisten.then(fn => fn()).catch(() => {});
    };
  }, [tauriWindow]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const palette = useRef<HTMLDialogElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const sidebarToggle=useRef(layout.toggle);
  sidebarToggle.current=layout.toggle;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f1f4f9' : '#0d1015');
    try {
      localStorage.setItem('motion-studio-theme', theme);
    } catch {
      // Keep theme switching usable when storage is unavailable.
    }
    if (isTauri()) {
      void getCurrentWindow().setTheme(theme).catch(error => console.warn('Unable to update the window theme', error));
    }
  }, [theme]);
  useLayoutEffect(() => { scrollArea.current?.scrollTo(0, 0); }, [props.page, props.gameTab]);
  useLayoutEffect(() => { if (searchOpen && !palette.current?.open) palette.current?.showModal(); }, [searchOpen]);
  const openSearch = () => { setQuery(''); setSearchOpen(true); };
  const openSettingsSection = (id:string) => {
    props.onNavigate('settings');
    // The integration panel is populated by an async native status request.
    const deadline=performance.now()+1500;
    const reveal=()=>{
      const section=document.getElementById(id);
      if(section)section.scrollIntoView({block:'start'});
      else if(id==='system-data'&&performance.now()<deadline)requestAnimationFrame(reveal);
    };
    requestAnimationFrame(reveal);
  };
  const openUpdates = () => openSettingsSection('system-update');
  const openSettings = () => {
    props.onNavigate('settings');
    scrollArea.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (!latest.current.shortcutsEnabled || latest.current.capturing || event.defaultPrevented || event.repeat || document.querySelector('dialog[open]')) return;
      const key = windowKey(event).shortcut;
      if (!key) return;
      const action = actionIds.find(id => studioKeyId(latest.current.studioKeys[id]) === studioKeyId(key));
      if (!action && key.ctrl && !key.alt && !key.shift && key.key==='B' &&
          !(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable]'))) {
        event.preventDefault();
        sidebarToggle.current();
      } else if (action === 'search') {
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
    { label: '软件更新', icon: 'settings', keywords:[t('更新来源'),t('检查更新'),t('启动时自动检查更新')].join(' '), run: openUpdates },
    { label: '导入配置', icon: 'folder', keywords: 'msconfig 配置码', run: () => props.onImportConfig(), disabled: blocked },
    { label: '快速上手', icon: 'help', run: props.onGuide },
    { label: '快捷键', icon: 'keybinds', keywords:'手柄组合键 键盘快捷键 窗口操作', run:()=>openSettingsSection('system-shortcuts') },
  ];
  const closeSearch=useDialogMotion(palette,searchOpen,()=>palette.current?.close());
  const allCommands: Command[] = searchOpen ? [
    {...pages.controllerStatus,keywords:pages.controllerStatus.description,run:()=>props.onNavigate('controllerStatus')},
    ...primaryPages.map(page=>{
      const aliases=({games:['游戏配置'],output:['输出设置'],profiles:['配置库','配置列表'],switching:[]})[page];
      const description=pages[page].description;
      const group=page==='profiles'||page==='switching'?'配置管理':'';
      return {...pages[page],keywords:[description,...aliases,group].flatMap(label=>[label,t(label)]).join(' '),run:()=>props.onNavigate(page)};
    }),
    {...sidebar.system,run:openSettings},
    {label:toggleLabel,icon:'panel',run:layout.toggle},
    {label:'运行与恢复',icon:'refresh',context:sidebar.system.label,
      keywords:[t('更新诊断'),t('更新与诊断'),t('最近诊断记录'),t('重启引擎'),t('导出诊断')].join(' '),
      run:()=>openSettingsSection('system-recovery')},
    {label:'自动映射',icon:'controllerStatus',context:sidebar.system.label,
      keywords:[t('启动软件后自动开启映射'),t('连接手柄后自动开启映射'),t('手柄断开后自动停止映射')].join(' '),
      run:()=>openSettingsSection('system-mapping')},
    {label:'软件通知',icon:'settings',context:sidebar.system.label,keywords:t('低电量提醒'),
      run:()=>openSettingsSection('system-notifications')},
    {label:'版本与数据',icon:'profiles',context:sidebar.system.label,
      keywords:[t('迁移到安装版'),t('从便携版迁移'),t('创建备份'),t('恢复备份并重启')].join(' '),
      run:()=>openSettingsSection('system-data')},
    {label:'系统集成',icon:'folder',context:sidebar.system.label,
      keywords:[t('快捷方式、开机启动和数据备份'),t('配置目录'),t('关闭窗口时最小化到托盘'),t('开机自动启动'),t('自动启动时最小化到托盘')].join(' '),
      run:()=>openSettingsSection('system-integration')},
    ...(Object.keys(systemSections) as SystemTab[]).filter(page=>page!=='settings').map(page=>{
      const item=systemSections[page];
      return {...item,context:sidebar.system.label,keywords:[item.description,t(item.description)].join(' '),
        run:()=>props.onNavigate(page)};
    }),
    ...pluginIds.map(id=>({...pages[id],keywords:pages[id].description,context:pages.plugins.label,run:()=>props.onNavigate(pinned.includes(id)?id:'plugins')})),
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
  const outputLabel = props.faulted ? '映射异常' : props.preparing ? '正在准备输出' : props.mappingPaused ? '已暂停 · 虚拟手柄在线' : props.padHeld ? '等待重连 · 虚拟手柄在线' : props.waiting ? '等待手柄连接' : props.outputOn ? '映射运行中'
    : props.calibrating || props.capturing ? '输出已暂停' : '映射已停止';
  const stopAction = props.outputOn || props.waiting;
  const running = props.outputOn && props.activeProfileId !== props.profileId
    ? props.profiles.find(item => item.id === props.activeProfileId) : undefined;
  const runningPath = running && [gameOf(props.games, running.id)?.name ?? t('桌面'), running.name].join(' / ');
  const actionLabel = props.preparing ? '取消启动' : props.waiting && !props.padHeld && !props.mappingPaused ? '取消等待' : stopAction ? '停止映射' : props.faulted ? '重试映射' : '启动映射';
  const calibration = props.stationaryCalibration;
  const calibrationHint = props.calibrating ? props.status
    : calibration.ready ? '把手柄平放在桌上别动，2 秒后开始校准，约 5 秒完成。'
    : '请先连接手柄并开启输入监测，再做静止校准。';

  return (
    <div className={styles.shell} data-dock={layout.dock}>
      <aside className={styles.sidebar} data-pad-zone="sidebar"
        onDoubleClick={event=>{if(!(event.target as Element).closest('button,label,select,dialog'))layout.toggle();}}
        onMouseOver={event=>showHint(event.target)} onMouseOut={()=>setHint(null)} onMouseLeave={()=>setHint(null)}
        onFocus={event=>{if(event.target.matches(':focus-visible')||props.gamepadOn)showHint(event.target);}} onBlur={()=>setHint(null)}
        onClick={()=>setHint(null)}>
        {props.currentController}
        <nav ref={motion.nav} className={styles.nav}>
          <div className={styles.routes} onScroll={()=>setHint(null)}>
            <div className={styles.navGroup} role="group" aria-label={t('工作区')}>
              {primaryPages.filter(page=>props.uiMode==='pro'||isSimpleStudioPage(page)).map(page=>
                <button type="button" key={page} data-destination data-workbench-home={page==='games'?true:undefined}
                  aria-current={props.page===page?'page':undefined} aria-label={t(sidebar[page].label)}
                  onClick={()=>props.onNavigate(page)}>
                  <StudioIcon name={sidebar[page].icon} size={19}/><span>{sidebar[page].label}</span>
                </button>)}
            </div>
            <div className={styles.navGroup} role="group" aria-label={t('插件')}>
              <button type="button" data-destination className={styles.pluginLink} aria-label={t('前往插件管理')} onClick={()=>props.onNavigate('plugins')}>
                <StudioIcon name="add" size={18}/><span>插件</span>
              </button>
              {pinned.map(id=><button key={id} type="button" data-destination aria-current={props.page===id?'page':undefined}
                aria-label={t(pluginLabels[id].label)} onClick={()=>props.onNavigate(id)}>
                <StudioIcon name={pluginLabels[id].icon} size={19}/><span>{pluginLabels[id].shortLabel??pluginLabels[id].label}</span>
              </button>)}
              {props.userPins?.map(item=><button key={"user-"+item.id} type="button" data-destination aria-current={props.activeUser===item.id?'page':undefined}
                aria-label={item.name} onClick={()=>props.openUser?.(item.id)}>
                <StudioIcon name="code" size={19}/><span translate="no">{item.name}</span>
              </button>)}
            </div>
          </div>
          <div className={styles.utilityGroup}>
            <button type="button" data-dock-utility className={styles.supportButton} aria-label={t('支持开发')} aria-haspopup="dialog" onClick={props.support.show}>
              <StudioIcon name="heart" size={17}/><span>支持开发</span>
            </button>
            <button type="button" data-dock-utility data-destination aria-current={systemTab&&!pinnedActive?'page':undefined} aria-label={t('系统设置')} onClick={openSystem}>
              <StudioIcon name="settings" size={17}/><span>系统设置</span>
            </button>
            <button type="button" data-dock-utility aria-label={t('更多')} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={()=>setMoreOpen(true)}>
              <StudioIcon name="more" size={17}/><span>更多</span>
            </button>
            <button type="button" data-dock-utility className={styles.toggle} aria-expanded={!layout.dock} aria-label={toggleLabel} aria-keyshortcuts={canToggle?'Control+B':undefined}
              data-shortcut={canToggle?'Ctrl+B':undefined} onClick={layout.toggle}>
              <StudioIcon name="panel" size={17}/><span>{toggleLabel}</span>{canToggle&&<kbd>Ctrl+B</kbd>}
            </button>
          </div>
        </nav>
      </aside>
      {hint&&<div className={styles.hint} style={{left:hint.y}} aria-hidden="true" translate="no">{hint.text}</div>}
      {moreOpen&&<dialog ref={more} aria-label={t('更多')} className={styles.more}
        onCancel={event=>{event.preventDefault();closeMore();}} onClose={()=>setMoreOpen(false)}
        onClick={event=>{if(event.target===more.current)closeMore();}}>
        <div data-pad-zone="dialog-body">
          <button type="button" onClick={()=>launch(props.onGuide)}><StudioIcon name="play" size={17}/>快速上手</button>
          <button type="button" onClick={()=>launch(props.onOpenManual)}><StudioIcon name="book" size={17}/>图文教程</button>
          <hr/>
          <label>侧栏<select value={layout.preference} onChange={event=>layout.setMode(event.target.value as SidebarMode)}>
            <option value="auto">自动</option><option value="expanded">始终展开</option><option value="dock">始终收起</option>
          </select></label>
          <label><span lang="en" translate="no">Language</span>
            <select aria-label="Language / 语言" value={props.language} disabled={props.languageDisabled} onChange={event=>props.onLanguage(event.target.value as Language)}>
              <option value="zh-CN" translate="no">简体中文</option><option value="en" translate="no">English</option>
            </select>
          </label>
          <button type="button" aria-label={light?'切换为深色主题':'切换为浅色主题'} onClick={()=>setTheme(light?'dark':'light')}>
            外观主题<span className={styles.theme}>{light?'☀':'☾'} {light?'浅色':'深色'}</span>
          </button>
          <hr/>
          <button type="button" onClick={()=>launch(props.onShowNotes)}>关于 Motion Studio<small>v{RELEASE_NOTES_VERSION}</small></button>
        </div>
      </dialog>}
      <div className={styles.workspace}>
        <header className={styles.toolbar} data-pad-zone="toolbar">
          {tauriWindow && (
            <div
              className={styles.dragStrip}
              data-tauri-drag-region
              onDoubleClick={() => { void getCurrentWindow().toggleMaximize().catch(() => {}); }}
            />
          )}
          <div className={styles.omniPill}>
            <button
              type="button"
              className={styles.brandMark}
              aria-label="Motion Studio"
              title="Motion Studio"
              onClick={() => props.onNavigate('games')}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6.5 9.5v7.5M12 5.5v13M17.5 7.5v10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            </button>
            <span className={styles.omniDivider} aria-hidden="true" />
            <div className={styles.profileTools}>
              <h1 className={styles.srOnly}>{heading.label}</h1>
              <div className={styles.profileSelect} data-profile-picker>
                <CurrentProfilePicker
                  value={props.profileId}
                  activeId={props.outputOn ? props.activeProfileId : null}
                  detectedGame={props.detectedGame}
                  profiles={props.profiles}
                  games={props.games}
                  disabled={blocked}
                  onSelect={props.onSelectProfile}
                  onChooseCommunity={props.onChooseCommunity}
                  onCreate={props.onNewProfile}
                  onOpenLibrary={props.onOpenLibrary ?? (() => props.onNavigate('profiles'))}
                  onRenameCurrent={props.onRenameCurrent}
                  onDuplicateCurrent={props.onDuplicateCurrent}
                  onCopyCurrentCode={props.onCopyCurrentCode}
                  onExportCurrent={props.onExportCurrent}
                  onImportConfig={props.onImportConfig}
                />
                {props.dirty && <span className={styles.dirtyDot} title="有未保存的修改" />}
              </div>
              <div className={styles.layerSlot} ref={setLayerSlot}/>
              {props.layerControls}
            </div>
            <span className={styles.omniDivider} aria-hidden="true" />
            <div className={styles.toolbarActions}>
              <UiModeSwitch mode={props.uiMode} onChange={props.onUiMode} disabled={props.capturing} />
              {(props.uiMode === 'pro' || props.gamepadOn) && <button type="button" className={styles.gamepadMode}
                aria-label={t('手柄操作界面')} title={t('手柄操作界面')} aria-pressed={props.gamepadOn} onClick={props.onGamepad}
                disabled={outputBlocked || (!props.gamepadOn && !props.gamepadAvailable)}>
                <StudioIcon name="controllerStatus" size={18}/>
              </button>}
              <button type="button" className={styles.calibrationAction}
                aria-label="陀螺仪静止校准" title={calibrationHint}
                disabled={calibration.blocked} onClick={calibration.onStart}>
                <StudioIcon name="gyro" size={15} />
                <span>{props.calibrating ? '正在校准…' : '静止校准'}</span>
              </button>
              <div className={styles.outputControls} data-running={props.outputOn} data-faulted={props.faulted}>
                {props.onTogglePause && <button type="button" className={styles.gamepadMode}
                  disabled={outputBlocked || props.outputDisabled} onClick={props.onTogglePause}
                  aria-label={t(props.mappingPaused?'恢复映射':'暂停映射')}
                  title={t(props.mappingPaused?'恢复映射，等待原手柄连接':'暂停映射，虚拟手柄回中并保持连接，隐藏设置继续生效')}>
                  {props.mappingPaused ? <StudioIcon name="play" size={16}/> :
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <rect x="3" y="2" width="3.5" height="12" rx="1"/><rect x="9.5" y="2" width="3.5" height="12" rx="1"/>
                    </svg>}
                </button>}
                <button type="button" data-running={stopAction} className={styles.mappingAction}
                  disabled={outputBlocked || props.outputDisabled} onClick={stopAction ? props.onStopMapping : props.onStartMapping}>
                  <span className={styles.liveOrb} aria-hidden="true" />
                  <span>{props.outputOn && !props.waiting && !props.preparing ? outputLabel : actionLabel}</span>
                </button>
              </div>
              <button
                type="button"
                className={styles.omniSearchBtn}
                onClick={openSearch}
                title={t('全局搜索')}
                aria-label={t('全局搜索')}
              >
                <StudioIcon name="search" size={14} />
                {props.studioKeys.search && <kbd>{shortcutLabel(props.studioKeys.search)}</kbd>}
              </button>
            </div>
          </div>
          {tauriWindow && (
            <div className={styles.windowControls} role="group" aria-label="窗口控制">
              <button
                type="button"
                className={styles.winBtn}
                aria-label="最小化"
                title="最小化"
                onClick={() => { void getCurrentWindow().minimize().catch(() => {}); }}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path d="M2 6h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                className={styles.winBtn}
                aria-label={maximized ? '还原窗口' : '最大化'}
                title={maximized ? '还原窗口' : '最大化'}
                onClick={() => { void getCurrentWindow().toggleMaximize().catch(() => {}); }}
              >
                {maximized ? (
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <rect x="2.2" y="3.8" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
                    <path d="M4.2 3.8V2.8A1 1 0 0 1 5.2 1.8h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-1" stroke="currentColor" strokeWidth="1.3" />
                  </svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className={`${styles.winBtn} ${styles.winClose}`}
                aria-label="关闭窗口"
                title="关闭窗口"
                onClick={() => { void getCurrentWindow().close().catch(() => {}); }}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                  <path d="M2.6 2.6 9.4 9.4M9.4 2.6 2.6 9.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          )}
          {(props.errorNotice || (props.updateVersion && !props.faulted) || props.setupNotice) && (
            <div className={styles.omniNotices}>
              {props.errorNotice}
              {props.updateVersion && !props.faulted && <aside className={styles.updateNotice} aria-label="软件更新提醒">
                <span className={styles.updateNoticeIcon}><StudioIcon name="refresh" size={20}/></span>
                <div className={styles.updateNoticeText} role="status" aria-live="polite">
                  <strong>{t('发现新版本 v{0}').replace('{0}', props.updateVersion)}</strong>
                  <p>{props.updating ? '正在下载并安装更新，请稍候…' : '点击立即更新将直接下载并安装。'}</p>
                </div>
                <button type="button" className="ghost-btn" onClick={openUpdates}>查看详情</button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={props.updateDisabled || props.updating}
                  onClick={props.onInstallUpdate ?? openUpdates}
                >
                  {props.updating ? '正在更新…' : '立即更新'}
                </button>
              </aside>}
              {props.setupNotice}
            </div>
          )}
        </header>
        {props.controllerNavigation}
        <div className={styles.scrollArea} ref={scrollArea} data-pad-scroll>
          <main ref={motion.content} className={styles.main} id="studio-workspace" data-pad-zone="content">
            <LayerSlot.Provider value={layerSlot}>
            {systemTab ? <SystemTabs active={systemTab} inPlugin={isPlugin(props.page)||!!props.activeUser} navigate={props.onNavigate}>
              {props.children}
            </SystemTabs> : props.children}
            </LayerSlot.Provider>
          </main>
        </div>
        <footer className={[styles.footer, props.pending ? styles.footerPending : ''].join(' ')} data-pad-zone="footer">
          <PendingBar visible={props.pending}>
            <div className={styles.editState} role="status">
              <span className={styles.dirtyDot} />
              <strong>
                {props.bindingProgress==='saved'?'录入进度已暂存':props.dirty
                  ? props.editingActive
                    ? '有未保存的修改'
                    : '有未保存的修改（与运行中的配置不同）'
                  : '已切换编辑配置，尚未应用'}
              </strong>
            </div>
            <div className={styles.footerActions}>
              {props.dirty && <button type="button" className="ghost-btn" disabled={blocked} onClick={props.onDiscard}>撤销修改</button>}
              {props.dirty && (props.editingActive||props.bindingProgress) ? (
                <button
                  type="button"
                  className="primary-btn"
                  disabled={(!props.canApply && !props.canSave) || outputBlocked}
                  onClick={props.canApply ? props.onApply : props.onSave}
                >
                  {props.bindingProgress?'保存进度':props.outputOn ? '保存并应用' : '保存配置'}{props.studioKeys.save&&<kbd>{shortcutLabel(props.studioKeys.save)}</kbd>}
                </button>
              ) : (
                <>
                  {props.dirty && <button type="button" className="secondary-btn" disabled={!props.canSave || outputBlocked} onClick={props.onSave}>仅保存{props.studioKeys.save&&<kbd>{shortcutLabel(props.studioKeys.save)}</kbd>}</button>}
                  <button type="button" className="primary-btn" disabled={!props.canApply || outputBlocked} onClick={props.onApply}>
                    {props.dirty ? '保存并切换应用' : '切换并应用'}{props.studioKeys.apply&&<kbd>{shortcutLabel(props.studioKeys.apply)}</kbd>}
                  </button>
                </>
              )}
            </div>
          </PendingBar>
          <div className={styles.footerRow}>

            <div className={styles.statusBar} role="status">
              <span className={styles.outputStatus} data-running={props.outputOn} data-faulted={props.faulted}>
                <span className={styles.statusDot} aria-hidden="true" />{outputLabel}
              </span>
              {runningPath && <span className={styles.runningPath} title={runningPath} translate="no">{runningPath}</span>}
              {calibration.progress !== undefined && <progress className={styles.calibrationProgress}
                aria-label="传感器校准进度" max={1} value={calibration.progress} />}
              <span className={styles.statusMessage} title={props.status}>{props.status}</span>
              {props.outputOn && <span className={styles.liveLayers} title={props.activeLayers?.join(' → ') || t('基础层')}>
                {t('当前生效：')}{props.activeLayers?.join(' → ') || t('基础层')}
              </span>}
              <span className={styles.connection}>{props.deviceCount ? props.deviceCount + ' 台设备' : '未连接设备'}</span>
              {props.stopFunction>0 && <span className={styles.stopHint}><kbd>F{props.stopFunction}</kbd> 停止映射</span>}
            </div>
          </div>
        </footer>
      </div>
      {props.support.isOpen && <Dialog title="支持开发" className={styles.supportDialog} onClose={props.support.close}
        actions={<button type="button" className="secondary-btn" onClick={props.support.close}>关闭</button>}>
        <div className={styles.supportBody}>
          <p>如果 Motion Studio 让你的手柄玩起来更顺手，欢迎请我喝杯咖啡。你的支持会帮助我购置测试手柄、验证不同固件，并继续维护新功能。</p>
          <div className={styles.supportCodes}>
            <SupportCode file="wechat-pay.png" label={t('微信支付')} alt={t('微信收款码')}/>
            <SupportCode file="alipay.png" label={t('支付宝')} alt={t('支付宝收款码')}/>
          </div>
        </div>
      </Dialog>}
      {searchOpen && <dialog onCancel={event=>{event.preventDefault();closeSearch();}} className={styles.palette} ref={palette} aria-labelledby="studio-search-title" onClose={() => setSearchOpen(false)}>
        <div data-pad-hints/>
        <h2 className={styles.srOnly} id="studio-search-title">搜索设置和操作</h2>
        <div className={styles.paletteHeader}>
          <StudioIcon name="search" />
          <input autoFocus aria-label="搜索设置和操作" placeholder="搜索参数、页面或操作…" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                const command=commands.find(item=>!item.disabled);
                if(command)runCommand(command);
              }
              if (event.key === 'ArrowDown') { event.preventDefault(); palette.current?.querySelector<HTMLButtonElement>('[data-command]:not(:disabled)')?.focus(); }
            }} />
          <button type="button" className={styles.closeButton} aria-label="关闭搜索" onClick={closeSearch}><StudioIcon name="close" size={18} /></button>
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
