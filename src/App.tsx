import {isSteamController} from './studio/steam-controller';
import {changeHiding,controllerHiding} from './controller-visibility';
import {MappingArrivals} from './automatic-mapping';
import {batchKey,progressKey,readBatchProgress,readBindingDraft,saveBatchProgress,storeProgress,type BindingDraft} from './binding-progress';
import type {CenterPanel} from './studio/DualSenseCenter';
import {TouchpadSettings as CenterTouch,FeedbackSettings as CenterFeedback} from './studio/PeripheralSettings';
import {triggerOutput} from './trigger-output';
import {useConfigFiles} from './studio/useConfigFiles';
import profileStyles from './studio/ProfileManager.module.css';
import {DraftHistory} from './studio/DraftHistory';
import type {PatchLayer} from './studio/LayerChanges';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { StudioShell, type StudioPage } from './studio/StudioShell';
import { isSimpleGameTab, isSimpleSettingSection, isSimpleStudioPage, readUiMode, writeUiMode, type UiMode } from './studio/ui-mode';
import { StudioAlert } from './studio/StudioAlert';
import { CurrentController, DeviceOverlay } from './studio/CurrentController';
import { useDevelopmentSupport } from './studio/useDevelopmentSupport';
import { FirstRun } from './studio/FirstRun';
import { FirstLanguage, WorkspaceOpening } from './studio/FirstLanguage';
import { ReleaseNotesDialog, hasSeenReleaseNotes, markReleaseNotesSeen } from './studio/ReleaseNotesDialog';
import { GameProfilesPage } from './studio/GameProfilesPage';
import { BatchBindings, addedDraftActions, emptyBatchProgress, type BatchProgress, type BatchScope, type BindingWindowState } from './studio/BatchBindings';
import type { Capture, CaptureKind } from './studio/ActionMappings';
import {restoreProfile, systemPreferences, type ResetScope} from './studio/reset-defaults';
import {inputLabel} from './types';
import {gameTabs, type GameTab} from './studio/game-tabs';
import { DeviceCalibration } from './studio/DeviceCalibration';
import { ProfileLibrary } from './studio/ProfileLibrary';
import {CloudDialog,type ShareTarget} from './studio/CloudDialog';
import {addSharedFilter} from './cloud-share';
import { ProfileShareDialog } from './studio/ProfileShareDialog';
import type { CommunityProfile, SharedSource } from './profile-sharing';
import {PreferenceGroup} from './studio/PreferenceGroup';
import { SystemPage, type ComponentAction } from './studio/SystemPage';
import {ComponentSetup,ComponentSetupNotice} from './studio/ComponentSetup';
import {useComponentStatus} from './studio/component-status';
import {componentNames,componentPlan,installedAppNames,outputDrivers,type ComponentResult,type ComponentProgress,type InstallableComponent,type InstallGroup} from './component-setup';
import { SoftwareUpdate } from './studio/SoftwareUpdate';
import { useStudioUpdate } from './studio/software-update';
import { ScopedSwitchSettings } from './studio/SwitchSettings';
import {NotificationSettings} from './studio/NotificationSettings';
import { GameDestination } from './studio/GameGroups';
import { allGamesValue, gameOf, importDestination, newGameValue, noGames } from './game-library';
import type {ComponentKind,ComponentRemoval,GameEdit,LibraryGame,LinearityTest} from './types';
import { Dialog,gamepadNames } from './studio/Controls';
import {isSensorOutput,sensorOutputLabel} from './sensor-passthrough';
import {gamepadControlLabel,maxGamepadBindings,virtualGamepadControls} from './studio/GamepadBindingEditor';
import {controllerConnectionHint,isHidMaestro,isInputDevice,setupControllers,suggestedDevicePath} from './controller-discovery';
import {controllerInputLabel,controllerModel,editorController} from './studio/controller-layout';
import {ActionEditor} from './studio/ActionEditor';
import {modifierOutputs} from './keyboard';
import {listenForBindingInput} from './output-capture';
import {ImportJsm} from './studio/ImportJsm';
import {GamepadNavigation} from './studio/GamepadNavigation';
import {sameSource,scanSource,withScan} from './studio/curve-scan';
import {PadInputCaptureContext, type PadPickerRequest} from './studio/PadInputPicker';
import {actionUsers,editingProfile,updateLayer,restoreLayerSetting} from './layers';
import type {SettingRequest} from './studio/settings-catalog';
import {useLanguage,setLanguage,getLanguage,t,type Language} from './i18n';
import { chordParts,outputLabel,replaceKeyMouseOutput, type Action, type Entry, type Profile, type Settings, type Snapshot, type Workspace } from './types';
import { outerRingNeutral, padBindingCandidates, padInputNeutral, heldPadInputs, recordedSticks, type GamepadBindingRecording } from './pad-capture';
import dialogStyles from './studio/CreateProfileDialog.module.css';

import {useUserPlugins} from './studio/user/api';
const PluginView=lazy(()=>import('./studio/user/PluginView').then(m=>({default:m.PluginView})));
const DevicePage = lazy(() => import('./studio/DevicePage'));

const templates = [
  ['gamepad', 'Xbox 直通', '将按键、摇杆和扳机原样映射到虚拟 Xbox 360 手柄。'],
  ['dualsense', 'DualSense（PS5）直通', '透传按键、摇杆、扳机、触摸板和体感，并回传 DualSense 原生反馈。'],
  ['keyboard', '键鼠与体感', '左摇杆 WASD 走位，扳机瞄准开火，用体感控制鼠标。'],
  ['blank', '空白键鼠（按游戏动作配置）', '从零开始录入游戏动作、套用动作模板，或用悬浮窗对照游戏键位录键。'],
] as const;
type Template = (typeof templates)[number][0];
type UnsavedGuard =
  | {kind: 'select'; entry: Entry; openEditor?: boolean}
  | {kind: 'create'; gameId: string}
  | {kind: 'importJsm'; gameId: string};
type Editor = { index: number | null; action: Action; previousPad?:number };
import {PluginsPage} from './studio/PluginsPage';
import {PluginRuntime} from './studio/PluginRuntime';
import {isPlugin,usePluginManager} from './studio/plugin-manager';
import {SystemIntegration} from './studio/SystemIntegration';
type SaveResult = { entry: Entry; applied: boolean; warning: string | null };
type DriverResult = {cancelled:boolean; rebootRequired:boolean};
type PadCaptureSession = {kind:'pad'; index:null; deviceId:number; restartCount:number};
type GamepadCapture = PadCaptureSession & GamepadBindingRecording & {onGamepadInput:(input:string)=>void} & Partial<Pick<PadPickerRequest,'controlId'|'allowedInputs'>>;
type OutputCapture = {
  kind: 'key';
  index: null;
  onOutput: (output: string) => void;
  preview?: string[];
  padOutputs?: string[];
  deviceId?: number;
  restartCount?: number;
  waitingForNeutral?: boolean;
};
type ActiveCapture = Capture | (Capture & {deviceId:number; restartCount:number; waitingForNeutral:boolean}) | GamepadCapture | OutputCapture;
type CaptureRequest = Capture
  | OutputCapture
  | Pick<GamepadCapture,'kind'|'index'|'wholeStick'|'outerRing'|'onGamepadInput'|'controlId'|'allowedInputs'>;

function componentSettings(settings:Settings,path:string) {
  return {auto_hide:controllerHiding(settings,path).enabled};
}

function batchScope(entry: Entry, layerId: string, directory:string): BatchScope {
  const actions = editingProfile(entry.profile,layerId).actions;
  const total = (entry.profile.layers??[]).reduce((count,layer)=>count+layer.actions.length,entry.profile.actions.length);
  return {
    directory, profileId: entry.id,
    profileName: entry.profile.name,
    layerId,
    layerName: entry.profile.layers?.find(layer=>layer.id===layerId)?.name,
    actions,
    maxActions: actions.length+Math.max(0,128-total),
  };
}

function hasUnboundActions(profile: Profile) {
  const unbound = (action:Action) => !action.input.trim();
  return profile.actions.some(unbound) || (profile.layers??[]).some(layer=>layer.actions.some(unbound));
}

import {MappingShortcuts,ShortcutRow,defaultUiBindings} from './studio/NavigationKeys';
import {buttonNames,type UiBindings} from './types';
import {actionIds, defaultStudioKeys, readStudioKeys, type StudioAction, storageKey, studioActions, studioKeyId, windowKey} from './studio-keys';
import {shortcutLabel, shortcutRules, shortcutTriggerIdentity} from './shortcuts';
export default function App() {
  const [studioKeys,setStudioKeys] = useState(readStudioKeys);
  const [recordingKey,setRecordingKey] = useState<StudioAction | null>(null);
  const [keyError,setKeyError] = useState('');
  useLanguage();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const uiBindings = workspace?.settings.ui_bindings ?? defaultUiBindings;
  const shortcutsEnabled = !!workspace?.settings.shortcuts_enabled;
  const stopFunction = shortcutsEnabled ? uiBindings.stop_function : 0;
  const [snapshot, storeSnapshot] = useState<Snapshot | null>(null);
  const setSnapshot=useCallback((value:Snapshot)=>{
    const devices=value.devices.filter(d=>!isHidMaestro(d));
    storeSnapshot(devices.length===value.devices.length?value:{...value,devices});
  },[]);
  const [centerTarget,setCenterTarget]=useState<{panel:CenterPanel;side?:'left'|'right'}>();
  const [draft, setDraft] = useState<Entry | null>(null);
  const [reset,setReset]=useState<{scope:ResetScope;input?:string;entry:Entry|null;layer:string}|null>(null);
  const [undoReset,setUndoReset]=useState<{before:Entry;after:Entry}|null>(null);
  useEffect(()=>{if(undoReset && undoReset.after!==draft)setUndoReset(null)},[draft,undoReset]);
  const [page, setPage] = useState<StudioPage>('games');
  const [uiMode, setUiModeState] = useState<UiMode>(readUiMode);
  const [hidePicker,setHidePicker]=useState<{path:string;groups:[string,string][];required:boolean}|null>(null);
  const [hideRequest,setHideRequest]=useState(0);
  const [hideChoice,setHideChoice]=useState('');
  const [guideOpen,setGuideOpen] = useState(false);
  const [guidePath,setGuidePath]=useState('');
  const guidePreview=useRef<{path:string;resume?:()=>Promise<void>}>();
  const [guideProfile,setGuideProfile]=useState('');
  const controllerCard=useRef<HTMLButtonElement>(null);
  const [devicesOpen,setDevicesOpen]=useState(false);
  const [revealDeviceCalibration, setRevealDeviceCalibration] = useState(false);
  const [gameTab, setGameTab] = useState<GameTab>('actions');
  const [editingLayer,setEditingLayer]=useState('');
  const [settingRequest,setSettingRequest]=useState<SettingRequest>();
  const settingSerial=useRef(0);
  useEffect(()=>{setSettingRequest(undefined);},[draft?.id,editingLayer]);
  useEffect(()=>{setEditingLayer('');},[draft?.id]);
  useEffect(()=>{if(editingLayer&&!draft?.profile.layers?.some(layer=>layer.id===editingLayer))setEditingLayer('');},[draft?.profile.layers,editingLayer]);
  const [busy, setBusy] = useState(false);
  const noticeId=useRef(0);
  const [notice, setNotice] = useState<{ id:number; text: string; error: boolean } | null>(null);
  const [devicePath, setDevicePath] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [targetGame,setTargetGame] = useState('');
  const [newGameName,setNewGameName] = useState('');
  const [libraryGame,setLibraryGame] = useState<string|null>(null);
  const [switchGame,setSwitchGame] = useState<{id:string;link:boolean}|null>(null);
  useEffect(()=>{if(page!=='switching')setSwitchGame(null);},[page]);
  const [template, setTemplate] = useState<Template>('gamepad');
  const [batch, setBatch] = useState<BatchScope | null>(null);
  const [batchProgress,setBatchProgress] = useState<BatchProgress|null>(null);
  const [bindingWindowId,setBindingWindowId] = useState<string|null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [capture, setCapture] = useState<ActiveCapture | null>(null);
  const [componentSetupOpen,setComponentSetupOpen]=useState(false);
  const [setupStep,setSetupStep]=useState(0);
  const [setupError,setSetupError]=useState('');
  const chooseLanguage=!!workspace?.settings.language_selection_pending;
  const firstRun=!!workspace?.settings.onboarding_pending;
  const wizardOpen=chooseLanguage||firstRun||guideOpen;
  const [componentRestarts,setComponentRestarts]=useState<ComponentKind[]>([]);
  const [componentProgress,setComponentProgress]=useState<ComponentProgress|null>(null);
  const [repairingHidHide,setRepairingHidHide]=useState(false);
  const [uninstallingComponent,setUninstallingComponent]=useState<ComponentKind|null>(null);
  const [componentResult,setComponentResult]=useState<ComponentResult|null>(null);
  const componentPrompted=useRef(localStorage.getItem('motion-studio-component-guide-v1')==='seen');
  const [deleting, setDeleting] = useState<Entry | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<UnsavedGuard | null>(null);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [failedApplyId, setFailedApplyId] = useState<string | null>(null);
  const [importingJsm,setImportingJsm]=useState(false);
  const [libraryView, setLibraryView] = useState<'local' | 'community'>('local');
  const [outgoing,setOutgoing]=useState<ShareTarget>();
  const [filterRevision,refreshFilters]=useState(0);
  const [sharedImport, setSharedImport] = useState<{community?: CommunityProfile; gameId:string} | null>(null);
  const [gamepadPreference,setGamepadPreference]=useState(false);
  const [windowFocused,setWindowFocused]=useState(document.hasFocus());
  const startupHandled=useRef(false),gestureSerial=useRef(0),snapshotEpoch=useRef(0);
  const manualProfileSelection=useRef(false);
  const workspaceEpoch=useRef(0);
  const previousInput = useRef(0);
  const padPreview=useRef<string[]>([]);
  const captureGeneration = useRef(0);
  const controlCaptureOwner = useRef<string | null>(null);
  const cancelCapture = useCallback(() => {
    captureGeneration.current++;
    controlCaptureOwner.current = null;
    setCapture(null);
  }, []);
  const cancelControlCapture = useCallback((controlId: string) => {
    if (controlCaptureOwner.current === controlId) cancelCapture();
  }, [cancelCapture]);
  const captureRequests=useRef<Promise<void>>(Promise.resolve());
  const bindingCapture=useCallback((active:boolean)=>{
    const next=captureRequests.current.catch(()=>{}).then(()=>invoke<void>('set_binding_capture',{active}));
    captureRequests.current=next;return next;
  },[]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const batchRef = useRef(batch);
  batchRef.current = batch;
  const inFlight = useRef(false);

  const native = '__TAURI_INTERNALS__' in window;
  useEffect(()=>{
    if (page!=='settings') { setRecordingKey(null); setKeyError(''); return; }
    if (!recordingKey || !native) return;
    const hold = () => void invoke('set_shortcut_capture',{active:true}).catch(error=>{
      setRecordingKey(null);
      setKeyError(String(error));
    });
    hold();
    const timer=window.setInterval(hold,1000);
    return ()=>{
      window.clearInterval(timer);
      void invoke('set_shortcut_capture',{active:false}).catch(()=>{});
    };
  },[native,page,recordingKey]);
  const {components,checking:checkingComponents,error:componentError,refresh:refreshComponents}=useComponentStatus(native,page==='components'||devicesOpen||wizardOpen||componentSetupOpen);
  const setupPlan=useMemo(()=>componentPlan(workspace?componentSettings(workspace.settings,devicePath):{auto_hide:true},draft?.profile.virtual_gamepad,components,componentRestarts),
    [workspace?.settings,devicePath,draft?.profile.virtual_gamepad,components,componentRestarts]);
  const componentRebootRequired=setupPlan.items.some(item=>item.status==='restart_required');
  useEffect(()=>{
    const kind=componentResult?.awaitingWindows;
    if(!kind || !components)return;
    if(components[kind]?.status==='restart_required') {
      setComponentResult({message:`请重启 Windows 以完成 ${componentNames[kind]} 的卸载。`,error:false});
    } else if(components[kind]?.status==='missing' && !components.uninstallMethods?.[kind]) {
      setComponentResult({message:`已卸载 ${componentNames[kind]}`,error:false});
    }
  },[componentResult,components]);
  const studioUpdate = useStudioUpdate(native, chooseLanguage ? undefined : workspace?.settings);
  const pluginManager=usePluginManager(native,studioUpdate.source);
  const checkedPluginSource=useRef<string>();
  const checkPlugins=native&&studioUpdate.auto&&workspace?.settings.overlay_enabled&&workspace.settings.notifications?.plugins;
  useEffect(()=>{
    const source=studioUpdate.source;
    if(!source||!checkPlugins||pluginManager.operation||pluginManager.checked||
      checkedPluginSource.current===source||!pluginManager.items.some(p=>p.installed&&!p.bundled))return;
    const timer=window.setTimeout(()=>{
      checkedPluginSource.current=source;
      void pluginManager.run('check');
    },6500);
    return ()=>window.clearTimeout(timer);
  },[checkPlugins,studioUpdate.source,pluginManager.items,pluginManager.checked,pluginManager.operation,pluginManager.run]);
  const announcedUpdates=useRef(new Set<string>());
  useEffect(()=>{
    const prefs=workspace?.settings.notifications;
    if(!native||!prefs||!workspace?.settings.overlay_enabled)return;
    const announce=(key:string,plugins:boolean)=>{
      if(announcedUpdates.current.has(key))return;
      announcedUpdates.current.add(key);
      void invoke('update_notice',{plugins}).catch(()=>announcedUpdates.current.delete(key));
    };
    if(prefs.software&&studioUpdate.release)announce('ms-'+studioUpdate.release.version,false);
    if(prefs.plugins&&pluginManager.checked){
      const updated=pluginManager.items.filter(i=>i.installed&&i.update&&i.availableCompatible);
      if(updated.length)announce(updated.map(i=>i.id+'-'+i.available?.version).sort().join(','),true);
    }
  },[native,workspace?.settings,studioUpdate.release,pluginManager.checked,pluginManager.items]);
  const plugin=pluginManager.items.find(item=>item.id===page&&item.enabled)?.current;
  const users=useUserPlugins(native);
  const [userId,selectUser]=useState('');
  const currentUser=page==='plugins'?users.items.find(i=>i.enabled&&i.manifest.id===userId):undefined;
  const filterLabEnabled=pluginManager.items.some(item=>item.id==='filters'&&item.enabled);
  const labEnabled=pluginManager.items.some(item=>item.id==='lab'&&item.enabled);
  const entries = workspace?.profiles ?? [];
  const games = workspace?.settings.games ?? noGames;
  const editingGameId = gameOf(games,draft?.id)?.id ?? '';
  const browseId = libraryGame !== null && (libraryGame === '' || libraryGame === allGamesValue || games.some(game=>game.id === libraryGame)) ? libraryGame : editingGameId;
  const libraryDestination = browseId === allGamesValue ? editingGameId : browseId;
  useEffect(()=>setLibraryGame(null),[draft?.id]);
  const saved = entries.find(entry => entry.id === draft?.id);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const dirty = useMemo(() => !!draft && JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const status = snapshot?.status;
  // During an automatic session the driver probe intentionally skips the manual inventory.
  const hidingSession=!!(status?.visibility?.requested||status?.visibility?.active);
  const hadHidingSession=useRef(false);
  useEffect(()=>{
    if(hidingSession){hadHidingSession.current=true;return;}
    if(!hadHidingSession.current||checkingComponents||!snapshot?.engine_ready)return;
    hadHidingSession.current=false;
    if(native&&(page==='components'||devicesOpen))void refreshComponents().catch(()=>{});
  },[hidingSession,checkingComponents,snapshot?.engine_ready,native,page,devicesOpen,refreshComponents]);
  const support = useDevelopmentSupport(status?.state === 'running' && status.emitting);
  const controlRecording = capture && 'onGamepadInput' in capture && capture.controlId ? capture : undefined;
  const gamepadRecording = capture && 'onGamepadInput' in capture && !capture.controlId ? capture : undefined;
  const actionRecording = capture && !('onGamepadInput' in capture) ? capture : null;
  const captureActive = !!capture || !!status?.binding_capture;
  const measuring = !!status?.motion?.measuring || !!status?.curve_probe;
  const measuringRef=useRef(false);
  measuringRef.current=measuring;
  const active = !!status && !status.ui_navigation && ['running', 'observing', 'waiting', 'preparing_output', 'calibrating', 'capturing', 'capture_release'].includes(status.state);
  const observing = status?.state === 'observing';
  const canPauseObservation=observing&&!status.ui_navigation&&!status.emitting&&!captureActive&&!measuring&&!!status.device&&!!status.profile_id;
  const navigationOn = !!status?.ui_navigation || (observing && gamepadPreference);
  useEffect(()=>{ setGamepadPreference(false); },[observing, status?.device?.path, snapshot?.restart_count]);
  const waiting = !status?.ui_navigation && ['waiting','preparing_output'].includes(status?.state ?? '');
  const calibrating = status?.state === 'calibrating';
  const baseProfile = draft?.profile;
  const profile = useMemo(() => baseProfile && editingProfile(baseProfile, editingLayer), [baseProfile, editingLayer]);
  const liveApex = status?.device?.path===devicePath && status.device.apex_input?.native ? status.device : null;
  const device = liveApex ?? snapshot?.devices.find(entry => entry.path === devicePath) ??
    (status?.device?.path === devicePath ? status.device : null);
  const apexMode=workspace?.settings.flydigi_inputs?.[devicePath.toLowerCase()]??'auto';
  const lastNative = useRef<{key:string;device:NonNullable<typeof device>}>();
  const connectionKey = JSON.stringify([snapshot?.restart_count, device?.path, device?.id, apexMode]);
  const liveInput = status?.device?.path===devicePath && (active || status.ui_navigation) ? status.device : null;
  const inputForEditor = liveInput ?? editorController(device,apexMode,
    lastNative.current?.key===connectionKey ? lastNative.current.device : null);
  const sc2Enabled=pluginManager.items.some(item=>item.id==='steamcontroller'&&item.enabled);
  const sc2Selected=isSteamController(inputForEditor);
  const editorDevice=useMemo(()=>sc2Enabled&&sc2Selected&&inputForEditor
    ? {...inputForEditor,steam_controller:true} : inputForEditor,[inputForEditor,sc2Enabled,sc2Selected]);
  useLayoutEffect(()=>{
    if(liveInput?.apex_input?.native) lastNative.current={key:connectionKey,device:liveInput};
    else if(liveInput || !device?.apex_input || lastNative.current?.key!==connectionKey) lastNative.current=undefined;
  },[connectionKey,liveInput,device?.apex_input]);
  const hiding=workspace&&controllerHiding(workspace.settings,devicePath);
  const setupDevices=setupControllers(snapshot?.devices);
  const setupPath=guideOpen ? guidePath||devicePath : devicePath;
  const setupDevice=setupDevices.find(item=>item.path===setupPath)??
    (guideOpen&&!guidePath&&setupDevices.length===1?setupDevices[0]:undefined);
  const xboxId=entries.some(item=>item.id==='xbox-passthrough')?'xbox-passthrough':'gamepad';
  const recommended=setupDevice?.gyro&&controllerModel(setupDevice)==='dualSense'?'dualsense':xboxId;
  const setupEntry=guideOpen?entries.find(item=>item.id===(guideProfile||recommended)):draft;
  const wizardPlan=guideOpen&&workspace
    ?componentPlan(componentSettings(workspace.settings,setupDevice?.path??devicePath),setupEntry?.profile.virtual_gamepad,components,componentRestarts):setupPlan;
  const wizardReboot=wizardPlan.items.some(item=>item.status==='restart_required');
  const canRecordPad = !!snapshot?.engine_ready && !!device?.gamepad && device.origin !== 'virtual' && !device.open_error && !waiting;
  const canCalibrate = !!status?.device?.gyro && status.device.path===devicePath &&
    ['running','observing'].includes(status.state) && !captureActive && !measuring;
  const calibrationBlocked = !native || busy || calibrating || captureActive ||
    measuring || !!batch || !!bindingWindowId;
  const canSelectDevice = !!snapshot?.engine_ready && !calibrationBlocked && (!active || (canPauseObservation && !!draft));
  const canScanDevices = !!snapshot?.engine_ready && !calibrationBlocked && (!active || canPauseObservation);
  const notify = useCallback((text: string, error = false) => setNotice({ id:++noticeId.current, text, error }), []);
  const configFiles = useConfigFiles(native, notify);
  const incomingFile = configFiles.next;
  const fileBlocked = !workspace || wizardOpen || calibrationBlocked || !!(editor || creating || deleting ||
    reset || confirmDiscard || importingJsm || componentSetupOpen || recordingKey || releaseNotesOpen);
  useEffect(() => {
    if (incomingFile && !fileBlocked && !sharedImport) setSharedImport({gameId: ''});
  }, [incomingFile, fileBlocked, sharedImport]);

  useEffect(() => {
    if (!workspace || !configFiles.ready) return;
    if (firstRun) {
      markReleaseNotesSeen();
      return;
    }
    if (incomingFile) return;
    if (!wizardOpen && !sharedImport && !hasSeenReleaseNotes()) {
      setReleaseNotesOpen(true);
    }
  }, [workspace, firstRun, wizardOpen, configFiles.ready, incomingFile, sharedImport]);

  const gameSelection = snapshot?.game_selection;
  const appliedId = active ? status?.profile_id : gameSelection?.[1] ?? workspace?.settings.selected_profile;
  const editingActive = !draft || !appliedId || draft.id === appliedId;
  const pending = dirty || !!(draft && (draft.id !== appliedId || (active && draft.id === failedApplyId)));
  const needsBindings = useMemo(() => !!baseProfile && hasUnboundActions(baseProfile), [baseProfile]);
  const canSave = dirty;
  const progressId=progressKey(workspace?.data_dir??'',draft?.id??'');
  const [resume,setResume]=useState<BindingDraft|null>(null);
  const [checkpoint,setCheckpoint]=useState<Entry|null>(null);
  const loadedProgress=useRef('');
  const clearProgress=useCallback(()=>{
    storeProgress(progressId,null);
    setCheckpoint(null);
    setResume(null);
  },[progressId]);
  const saveProgress=useCallback((entry:Entry,base:Entry,layer:string)=>{
    try {storeProgress(progressId,{entry,base,layer});}
    catch {throw new Error('进度暂存失败，请勿退出');}
    setCheckpoint(entry);
  },[progressId]);
  // Offer recovery only on entering a profile. Never replace a running profile
  // or merge a previously recorded list into a new set of actions by index.
  useLayoutEffect(()=>{
    if(!saved||!draft||!workspace||loadedProgress.current===progressId)return;
    loadedProgress.current=progressId;
    setCheckpoint(null);
    setResume(readBindingDraft(progressId,draft.id));
  },[progressId,saved,draft,!!workspace]);
  useLayoutEffect(()=>{
    if(!draft||!saved||resume)return;
    if(!dirty){
      if(checkpoint?.id===draft.id)clearProgress();
      return;
    }
    if(checkpoint===draft)return;
    if(!needsBindings&&checkpoint?.id!==draft.id)return;
    try {saveProgress(draft,saved,editingLayer);}
    catch(error){notify(String(error),true);}
  },[draft,saved,dirty,needsBindings,checkpoint,resume,clearProgress,saveProgress,editingLayer,notify]);
  const canApply = !!draft && pending && !needsBindings;
  const canObserve = !!(draft && devicePath && snapshot?.engine_ready);
  const deviceCount = snapshot?.devices.filter(device => device.gamepad && device.origin !== 'virtual' && !device.open_error).length ?? 0;

  const desktopSaveNotice=!!(workspace?.settings.overlay_enabled&&workspace.settings.notifications?.saved);
  const recordSave = useCallback((result:SaveResult) => {
    workspaceEpoch.current++;
    setWorkspace(data => data && { ...data, profiles: data.profiles.map(entry => entry.id === result.entry.id ? result.entry : entry) });
    setFailedApplyId(current => result.warning ? result.entry.id : current === result.entry.id ? null : current);
    if(desktopSaveNotice&&!result.warning)return;
    notify(result.warning ? '配置已保存，应用失败：' + result.warning : result.applied ? '配置已保存并应用' : '配置已保存', !!result.warning);
  },[notify,desktopSaveNotice]);
  const refresh = useCallback(async (selectId?: string) => {
    const data = await invoke<Workspace>('workspace');
    if(data.settings.language&&!data.settings.language_selection_pending)setLanguage(data.settings.language);
    workspaceEpoch.current++;
    snapshotEpoch.current++;
    setWorkspace(data);
    setSnapshot(data.snapshot);
    if (selectId || !draftRef.current) {
      const entry = data.profiles.find(item => item.id === (selectId ?? data.snapshot.game_selection?.[1] ?? data.settings.selected_profile)) ?? data.profiles[0];
      setDraft(entry ? structuredClone(entry) : null);
    }
    const remembered = data.settings.device_path;
    const unusable = remembered.toLowerCase().startsWith('xinput#') ||
      data.snapshot.devices.some(device => device.path === remembered && !isInputDevice(device));
    setDevicePath(previous => previous || (!unusable && remembered) || suggestedDevicePath(data.snapshot.devices));
    return data;
  }, []);

  const run = useCallback(async (task: () => Promise<unknown>, message?: string, propagateError = false) => {
    if (inFlight.current) {
      if (propagateError) throw new Error('请等待当前操作完成。');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      await task();
      if (message) notify(message);
    } catch (error) {
      if (propagateError) throw error;
      notify(String(error), true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [notify]);

  useEffect(() => {
    if (native) void refresh().catch(error => notify(String(error), true));
  }, [native, notify, refresh]);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let unlisten: (()=>void) | undefined;
    void listen<SaveResult>('game-calibration-saved', ({payload}) => {
      if (disposed) return;
      const previous = savedRef.current;
      const entry = payload.entry;
      setDraft(current => {
        if (!current || current.id !== entry.id || previous?.id !== entry.id) return current;
        if (JSON.stringify(current) === JSON.stringify(previous)) return structuredClone(entry);
        const gyro = current.profile.gyro;
        const calibrated = entry.profile.gyro;
        const before = previous.profile.gyro;
        const next = {...gyro};
        for (const key of ['counts_per_degree','stick_full_scale_dps'] as const) {
          if (gyro[key] === before[key] && calibrated[key] !== before[key]) next[key] = calibrated[key];
        }
        const curve = calibrated.right_stick_curve;
        if (curve) {
          // Measurement updates the active model and points together. Preserve
          // independent draft edits such as the physical-stick toggle or Bezier handles.
          const curveKeys = ['enabled', 'model', 'points'] as const;
          const unchanged = curveKeys.every(field => JSON.stringify(gyro.right_stick_curve?.[field])
            === JSON.stringify(before.right_stick_curve?.[field]));
          if (unchanged) next.right_stick_curve = {...curve, ...gyro.right_stick_curve,
            enabled:curve.enabled, model:curve.model, points:curve.points};
        }
        return {...current,profile:{...current.profile,gyro:next}};
      });
      recordSave(payload);
    }).then(dispose => {
      if (disposed) dispose();
      else unlisten = dispose;
    }).catch(()=>{});
    return ()=>{disposed=true;unlisten?.();};
  },[native,recordSave]);

  const noticeInDialog = !!(creating || editor || deleting || batch);
  useEffect(() => {
    if (!notice) return;
    const clear = () => setNotice(current => current === notice ? null : current);
    // Validation belongs to its editor. Don't promote it to a workspace
    // failure when the user closes that dialog.
    if (notice.error) return noticeInDialog ? clear : undefined;
    const timer = window.setTimeout(clear, 3500);
    return () => window.clearTimeout(timer);
  }, [notice, noticeInDialog]);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let fetching = false;
    const timer = window.setInterval(async () => {
      if (fetching || (document.hidden && startupHandled.current)) return;
      fetching = true;
      const epoch=snapshotEpoch.current;
      try {
        const data = await invoke<Snapshot>('snapshot');
        if (!disposed&&epoch===snapshotEpoch.current) {
          setSnapshot(data);
          setDevicePath(path => {
            if(!path)return suggestedDevicePath(data.devices);
            if(!startupHandled.current && data.status.state==='idle' && !data.devices.some(item=>item.path===path))
              return suggestedDevicePath(data.devices)||path;
            return path;
          });
        }
      } catch {
        // The Tauri supervisor reports connection state when it becomes available.
      } finally {
        fetching = false;
      }
    }, navigationOn?33:150);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [native,navigationOn]);

  useEffect(()=>{
    let disposed=false;
    const change=(event:Event)=>{
      const epoch=++snapshotEpoch.current;setWindowFocused(false);
      if(event.type==='blur'||!document.hasFocus()||document.hidden){cancelCapture();return;}
      if(!native){setWindowFocused(true);return;}
      // A background WebView can lag behind the engine. Fetch a fresh baseline
      // before accepting UI commands, and discard older in-flight polls.
      void invoke<Snapshot>('snapshot').then(current=>{
        if(disposed||epoch!==snapshotEpoch.current||!document.hasFocus()||document.hidden)return;
        gestureSerial.current=current.status.input_serial;
        setSnapshot(current);setWindowFocused(true);
      }).catch(()=>{});
    };
    window.addEventListener('focus',change);window.addEventListener('blur',change);document.addEventListener('visibilitychange',change);
    return()=>{disposed=true;window.removeEventListener('focus',change);window.removeEventListener('blur',change);document.removeEventListener('visibilitychange',change);};
  },[native,cancelCapture]);
  const arrivals=useRef(new MappingArrivals());
  useEffect(()=>{
    if(!native||!workspace?.settings.map_on_connect)return;
    // Background WebViews suspend polling. Wake on discovery, not on every input sample.
    let live=true;
    const sub=listen('studio-device-change',()=>{
      if(live)void syncEngineSnapshot().catch(()=>{});
    });
    return ()=>{live=false;void sub.then(unlisten=>unlisten()).catch(()=>{});};
  },[native,workspace?.settings.map_on_connect]);
  useEffect(()=>{
    if(!native||!workspace||!draft||!snapshot)return;
    const pad=arrivals.current.consider(snapshot,devicePath,workspace.settings,
      dirty||busy||inFlight.current||wizardOpen||captureActive||measuring||!!editor||!!batch||!!incomingFile||!!sharedImport);
    if(!pad)return;
    startupHandled.current=true;
    void run(async()=>{
      try {
        if(!await startMapping(true,true,{path:pad.path,automatic:true}))await invoke('restore_main');
      } catch (error) {
        await invoke('restore_main');
        throw error;
      }
    });
  },[native,snapshot,workspace?.settings,draft?.id,devicePath]);
  useEffect(()=>{
    if(chooseLanguage || devicesOpen || startupHandled.current || !native || !snapshot?.engine_ready || !status)return;
    if(status.state !== 'idle'){startupHandled.current=true;return;}
    if(!draft || !device?.gamepad || device.origin !== 'physical' || device.open_error || busy || inFlight.current)return;
    startupHandled.current=true;
    void run(()=>startMapping(false,false));
  },[chooseLanguage,devicesOpen,native,draft?.id,device,devicePath,snapshot?.engine_ready,status?.state,busy,run]);

  // Keep read-only live observation active whenever the 3D mapping stage, motion tab, or device overlay is visible.
  // One attempt per selected device per view entry; a manual stop stays stopped.
  const previewPath=useRef('');
  const livePreviewActive = !chooseLanguage && !wizardOpen && (devicesOpen || (page === 'games' && (gameTab === 'actions' || gameTab === 'motion')));
  useEffect(()=>{
    if(!native || busy || inFlight.current || !snapshot?.engine_ready || !status)return;
    if(!livePreviewActive){
      if(!previewPath.current || calibrating)return;
      const path=previewPath.current;
      previewPath.current='';
      if(canPauseObservation && status.device?.path===path){
        void run(async()=>{
          await invoke('engine_action',{action:'pause_observation'});
          await syncEngineSnapshot();
        });
      }
      return;
    }
    if(status.ui_navigation || status.emitting || captureActive || measuring){
      // Do not restart observation when the user explicitly stops a live mapping.
      previewPath.current=devicePath;
      return;
    }
    if(canPauseObservation && status.device?.path===devicePath){
      previewPath.current=devicePath;
      return;
    }
    if(status.state!=='idle' || calibrationBlocked || !draft || !devicePath || !device?.gamepad ||
       device.open_error || !isInputDevice(device) || previewPath.current===devicePath)return;
    startupHandled.current=true;
    previewPath.current=devicePath;
    void run(async()=>{
      // The host checks idle state under its operation lock and skips profile persistence.
      await invoke('start_mapping',{id:draft.id,devicePath,emit:false,remember:false,resumeObservation:true});
      await syncEngineSnapshot();
    });
  },[livePreviewActive,native,busy,snapshot?.engine_ready,status,calibrating,canPauseObservation,
    captureActive,measuring,calibrationBlocked,draft?.id,devicePath,device,run]);
  useEffect(()=>{gestureSerial.current=status?.input_serial??0;},[snapshot?.restart_count]);
  useEffect(()=>{
    const serial=status?.input_serial??0;if(serial<=gestureSerial.current)return;gestureSerial.current=serial;
    if(!shortcutsEnabled||!windowFocused||busy||batch||calibrating||measuring||waiting)return;
    const chord=status?.input_chord??[];
    if(uiBindings.gesture.every(i=>chord.includes(buttonNames[i]))){
      if(capture&&navigationOn){cancelCapture();notify('录入已取消');}
      else if(!capture&&!status?.binding_capture&&!navigationOn)enableGamepad();
    }
  },[status?.input_serial,windowFocused,busy,batch,capture?.kind]);

  const revision = status?.revision;
  const runningProfile = status?.profile_id;
  useEffect(() => {
    if (!native || !runningProfile || !revision) return;
    let disposed = false;
    const epoch = workspaceEpoch.current;
    void invoke<Workspace>('workspace').then(data => {
      if (disposed || epoch !== workspaceEpoch.current) return;
      const current = draftRef.current;
      const entry = data.profiles.find(item => item.id === current?.id);
      setWorkspace(data);
      if (entry && !dirtyRef.current && !batchRef.current) setDraft(structuredClone(entry));
    }).catch(error => notify(String(error), true));
    return () => { disposed = true; };
  }, [native, notify, revision, runningProfile]);

  useEffect(()=>{
    if(!device?.gamepad||device.open_error||!isInputDevice(device)||devicesOpen)return;
    if(!native||!workspace||!configFiles.ready||incomingFile||wizardOpen||!setupPlan.blocking.length||componentPrompted.current||active||busy||captureActive||creating||editor||batch||importingJsm||sharedImport||deleting||recordingKey||componentSetupOpen)return;
    if(document.querySelector('dialog[open]'))return;
    componentPrompted.current=true;
    setComponentSetupOpen(true);
  },[native,workspace,configFiles.ready,incomingFile,wizardOpen,setupPlan,active,busy,captureActive,creating,editor,batch,importingJsm,sharedImport,deleting,recordingKey,componentSetupOpen,devicesOpen,device?.path,device?.gamepad,device?.open_error]);

  const update = useCallback((change: (profile: Profile) => void) => {
    if(measuringRef.current)return;
    setDraft(current => {
      if (!current) return current;
      const entry = structuredClone(current);
      updateLayer(entry.profile,editingLayer,change);
      return entry;
    });
  }, [editingLayer]);

  const updateEditor = (patch: Partial<Action>) => {
    setEditor(current => current && { ...current, action: { ...current.action, ...patch } });
  };

  const finishCapture = useCallback((target: ActiveCapture, value: string) => {
    if ('onGamepadInput' in target) {
      target.onGamepadInput(value);
    } else if ('onOutput' in target) {
      target.onOutput(value);
    } else {
      const currentOutput=target.index===null ? editor?.action.output : profile?.actions[target.index]?.output;
      const cycling=target.index===null&&editor?.action.cycle;
      const sequence=cycling?[...new Set([...chordParts(currentOutput??''),...chordParts(value)])]:[];
      const output=target.kind==='key' ? cycling?(sequence.length<=4?sequence.join('+'):null):replaceKeyMouseOutput(target.replaceOutput?'':currentOutput??'',value) : '';
      if(output===null){cancelCapture();notify('一个动作最多可选 4 项输出。',true);return;}
      const patch = target.kind === 'key' ? { output,...(!chordParts(value).some(v=>v.startsWith('wheel:'))?{repeat_ms:null}:{}) } : { input: value };
      const index = target.index;
      if (index === null) setEditor(current => current && { ...current, action: { ...current.action, ...patch } });
      else update(profile => {
        const action = profile.actions[index];
        if (action) Object.assign(action, patch);
      });
    }
    cancelCapture();
    notify(target.kind === 'key' ? (value.startsWith('pad:') ? '已录入虚拟手柄输出' : '已录入键鼠操作') : '已识别手柄输入');
  }, [notify, update, cancelCapture, editor?.action.output, profile?.actions]);

  const assignEscapeCapture=()=>{
    if(capture?.kind!=='key')return;
    const modifiers=(capture.preview??[]).filter(value=>modifierOutputs.includes(value));
    if(modifiers.length<4)finishCapture(capture,[...modifiers,'key:ESC'].join('+'));
  };

  useEffect(() => {
    const dualPadOutput = capture?.kind === 'key' && 'onOutput' in capture && !!capture.padOutputs?.length && capture.deviceId !== undefined;
    if ((capture?.kind !== 'pad' && !dualPadOutput) || !status) return;
    const outer = 'outerRing' in capture && capture.outerRing;
    const serial = outer ? status.pad_outer_capture?.serial ?? 0 : status.input_serial;
    const observed = outer ? status.pad_outer_capture?.chord :
      status.input_chord?.length ? status.input_chord : status.last_input ? [status.last_input] : undefined;
    const edge = observed?.length && serial > previousInput.current ?
      (outer ? padBindingCandidates(observed, (status.device?.touchpads ?? 0) >= 2) : observed) : null;
    previousInput.current = Math.max(previousInput.current,serial);
    const scoped = 'deviceId' in capture && capture.deviceId !== undefined;
    const lostScopedCapture = scoped && (!status.binding_capture ||
      status.device?.id !== capture.deviceId || snapshot?.restart_count !== capture.restartCount);
    if (lostScopedCapture || ['faulted','calibrating'].includes(status.state) || padPreview.current.length && !status.device) {
      padPreview.current = [];
      cancelCapture();
      notify('手柄连接或监测状态变了，已取消录键。', true);
      return;
    }
    const neutral = scoped && (outer ? outerRingNeutral(status) : padInputNeutral(status));
    if (scoped && capture.waitingForNeutral) {
      if (neutral) setCapture({...capture, waitingForNeutral:false});
      return;
    }
    if (dualPadOutput) {
      if (edge) padPreview.current = [...new Set([...padPreview.current, ...edge])];
      const candidates = padBindingCandidates(padPreview.current, (status.device?.touchpads ?? 0) >= 2);
      if (candidates.length && neutral) {
        padPreview.current = [];
        if (candidates.length === 1 && capture.padOutputs!.includes(candidates[0])) {
          finishCapture(capture, 'pad:' + candidates[0]);
        } else {
          setCapture({...capture, preview:[]});
          notify(candidates.length > 1 ? '一次只录入一个手柄按键，请重试。' : '此输入不可作为虚拟手柄输出，请按手柄按键或键盘/鼠标。', true);
        }
      } else if (edge) {
        setCapture({...capture, preview:candidates.map(pin => 'pad:' + pin)});
      }
      return;
    }
    if ('onGamepadInput' in capture && capture.wholeStick) {
      if (edge) padPreview.current = [...new Set([...padPreview.current, ...recordedSticks(edge)])];
      if (neutral && padPreview.current.length) {
        const sticks = padPreview.current;
        padPreview.current = [];
        if (sticks.length === 1) finishCapture(capture, sticks[0]);
        else {
          setCapture({...capture, preview:[]});
          notify('一次只录入一根摇杆，请重试。', true);
        }
      } else if (edge) setCapture({...capture, preview:padPreview.current});
      return;
    }
    if ('onGamepadInput' in capture && capture.allowedInputs) {
      if (edge) padPreview.current = [...new Set([...padPreview.current, ...edge])];
      const candidates = padBindingCandidates(padPreview.current, (status.device?.touchpads ?? 0) >= 2);
      if (candidates.length && neutral) {
        padPreview.current = [];
        if (candidates.length === 1 && capture.allowedInputs.includes(candidates[0])) finishCapture(capture, candidates[0]);
        else {
          setCapture({...capture, preview:[]});
          notify(candidates.length > 1 ? '一次只录入一个手柄输入，请重试。' : '此输入不可用于当前设置，请重新录入。', true);
        }
      } else if (edge) setCapture({...capture, preview:candidates});
      return;
    }
    if (edge && (!outer || edge.length >= padPreview.current.length)) {
      if (edge.length <= 4) { padPreview.current = edge; setCapture({...capture, preview:edge}); }
      else { padPreview.current = []; notify('组合键最多支持 4 个手柄输入，请松开后重新录入。', true); }
    }
    const pressed = heldPadInputs(status);
    if (padPreview.current.length && (scoped ? neutral : padPreview.current.every(value => !pressed.has(value)))) {
      const value = padPreview.current.join('+');
      padPreview.current = [];
      finishCapture(capture, value);
    }
  }, [capture,status,snapshot?.restart_count,finishCapture,notify,cancelCapture]);

  const capturing=!!capture;
  useEffect(()=>{
    if(!capturing)return;
    const generation = captureGeneration.current;
    const timer=window.setInterval(()=>{void Promise.all([invoke('set_shortcut_capture',{active:true}),bindingCapture(true)]).catch(error=>{if(generation===captureGeneration.current){cancelCapture();notify(String(error),true);}});},1000);
    return()=>{window.clearInterval(timer);void bindingCapture(false).catch(()=>{});void invoke('set_shortcut_capture',{active:false}).catch(()=>{});};
  },[capturing,notify,bindingCapture,cancelCapture]);

  const captureOutputHandler = capture && 'onOutput' in capture ? capture.onOutput : null;
  useEffect(() => {
    if (!capture) return;
    const target = capture;
    return listenForBindingInput({
      output: target.kind==='key',
      onValue: value=>finishCapture(target,value),
      onPreview: preview=>setCapture(current=>current?.kind==='key'?{...current,preview}:current),
      onCancel: cancelCapture,
      onError: message=>notify(message,true),
    });
  }, [capture?.kind,capture?.index,captureOutputHandler,finishCapture,notify,cancelCapture]);

  const changeUiMode = useCallback((mode: UiMode) => {
    setUiModeState(mode);
    writeUiMode(mode);
    if (mode === 'simple') {
      setPage(current => (isSimpleStudioPage(current) ? current : 'games'));
      setGameTab(current => (isSimpleGameTab(current) ? current : 'actions'));
    }
  }, []);

  const navigate = useCallback((target: StudioPage, tab: GameTab = 'actions', showCalibration = false) => {
    if (measuringRef.current && target !== 'games') {
      notify('请先结束或取消当前转角测量', true);
      return;
    }
    cancelCapture();
    setDevicesOpen(target==='controllerStatus');
    setRevealDeviceCalibration(showCalibration);
    if(target==='controllerStatus') return;
    selectUser('');
    setSettingRequest(undefined);
    setHideRequest(0);
    setCenterTarget(undefined);
    if (!isSimpleStudioPage(target) || (target === 'games' && !measuringRef.current && !isSimpleGameTab(tab))) {
      setUiModeState('pro');
      writeUiMode('pro');
    }
    if (target === 'games' && !measuringRef.current) {
      setGameTab(tab);
    }
    setPage(target);
  }, [cancelCapture, notify]);
  const flydigiDevice=!!device?.gamepad&&(device.vendor===0x37d7||device.vendor===0x04b4&&device.product===0x2412)&&isInputDevice(device);
  const openSteamController=()=>navigate(sc2Enabled?'steamcontroller':'plugins');
  const openFlydigi=()=>navigate(pluginManager.items.some(i=>i.id==='flydigi'&&i.enabled)?'flydigi':'plugins');
  const sonyDevice=!!device?.gamepad&&device.vendor===0x054c&&[0x0ce6,0x0df2].includes(device.product)&&isInputDevice(device);
  const openCenter=(panel:CenterPanel,side?:'left'|'right')=>{
    if(!pluginManager.items.some(item=>item.id==='dualsense'&&item.enabled)){navigate('plugins');return;}
    navigate('dualsense');
    setCenterTarget({panel,side});
  };
  const openUser=(id:string)=>{navigate('plugins');if(!measuringRef.current)selectUser(id)};
  const openDeviceCalibration = useCallback(() => navigate('controllerStatus','actions',true), [navigate]);
  const openOutputPreview = useCallback(() => navigate('controllerStatus'), [navigate]);
  function enableGamepad() {
    if(!native||busy||calibrating)return;
    if(!devicePath){navigate('controllerStatus');notify('请先选择一个手柄接口',true);return;}
    startupHandled.current=true;setGamepadPreference(observing);
    if(observing)return;
    void run(async()=>{await invoke('set_ui_navigation',{active:true,devicePath});setSnapshot(await invoke<Snapshot>('snapshot'));},'手柄操作已启用，游戏映射输出已暂停');
  }
  function disableGamepad() {
    startupHandled.current=true;setGamepadPreference(false);
    if(!status?.ui_navigation)return;
    void run(async()=>{await invoke('set_ui_navigation',{active:false,devicePath});setSnapshot(await invoke<Snapshot>('snapshot'));});
  }
  function changeApexInput(mode:import('./types').FlydigiInput){
    if(!device?.apex_input||!canSelectDevice||status?.ui_navigation||busy||mode===apexMode)return;
    void run(async()=>{
      const flydigi_inputs={...workspace?.settings.flydigi_inputs};
      const key=devicePath.toLowerCase();
      if(mode==='auto')delete flydigi_inputs[key];else flydigi_inputs[key]=mode;
      await changeSettings({flydigi_inputs});
      if(canPauseObservation||status?.state==='faulted'||status?.state==='idle'){
        await startMapping(false,false,{path:devicePath});
      }
    });
  }
  function selectDevice(path:string) {
    if(!canSelectDevice || path===devicePath)return;
    if(canPauseObservation){
      if(path)void run(()=>startMapping(false,false,{path}));
      return;
    }
    if(status?.ui_navigation && path){
      void run(async()=>{
        await invoke('set_ui_navigation',{active:true,devicePath:path});
        setDevicePath(path);
        await syncEngineSnapshot();
      });
      return;
    }
    if(path && status?.state==='idle'){
      manualProfileSelection.current=false;
      startupHandled.current=devicesOpen;
      previewPath.current='';
    }
    setDevicePath(path);
  }
  function openJsmImport(initialGame = editingGameId) {
    if(busy||calibrating||measuring)return;
    cancelCapture();
    if(dirty){setConfirmDiscard({kind:'importJsm',gameId:initialGame});return;}
    setTargetGame(initialGame);setImportingJsm(true);
  }
  const selectProfile = (entry: Entry, openEditor = false) => {
    manualProfileSelection.current=true;
    if (measuringRef.current) return;
    if (entry.id === draft?.id) {
      if(!dirty)setResume(readBindingDraft(progressId,entry.id));
      if (openEditor) navigate('games');
      return;
    }
    cancelCapture();
    if (dirty) setConfirmDiscard({kind:'select',entry,openEditor});
    else {
      setDraft(structuredClone(entry));
      if (openEditor) navigate('games');
    }
  };

  async function saveDraft() {
    if(measuringRef.current)throw new Error('请先结束或取消转角测量，再保存配置');
    const target = draft;
    if (!target) throw new Error('请先选择配置');
    if (hasUnboundActions(target.profile)) {
      if(!saved)throw new Error('请先选择配置');
      saveProgress(target,saved,editingLayer);
      setUndoReset(null);
      notify('录入进度已保存，补齐手柄按键后即可应用。');
      return {entry:target,applied:false,warning:null};
    }
    const result = await invoke<SaveResult>('save_profile', { entry: target });
    setUndoReset(null);
    if(checkpoint)clearProgress();
    recordSave(result);
    setDraft(current => current === target ? structuredClone(result.entry) : current);
    return result;
  }

  async function applyProfile() {
    if(measuringRef.current)throw new Error('请先结束或取消转角测量，再应用配置');
    const target = draft;
    if (!target || !canApply) return;
    let alreadyApplied = false;
    let savedJson: string | null = null;
    if (dirty) {
      const result = await saveDraft();
      if (result.warning) return;
      alreadyApplied = result.applied;
      savedJson = JSON.stringify(result.entry);
    }
    await invoke('activate_profile', { id: target.id, alreadyApplied });
    setFailedApplyId(null);
    const data = await refresh();
    const fresh = data.profiles.find(item => item.id === target.id);
    if (fresh && savedJson) {
      setDraft(current => (current === target || JSON.stringify(current) === savedJson)
        ? structuredClone(fresh) : current);
    }
    notify(active ? '已应用当前配置' : '已选中，下次启动映射时就会用这份配置');
  }

  async function syncEngineSnapshot() {
    const epoch = ++snapshotEpoch.current;
    const current = await invoke<Snapshot>('snapshot');
    if (epoch === snapshotEpoch.current) setSnapshot(current);
    return current;
  }

  const promptedHideFault=useRef('');
  useEffect(()=>{
    if(status?.state!=='faulted'){promptedHideFault.current='';return;}
    const message=status.message;
    if(!native||busy||hidePicker||!devicePath||promptedHideFault.current===message||
      !/此 GameInput 接口|隐藏目标已断开|所选接口没有可定位/.test(message))return;
    promptedHideFault.current=message;
    void run(()=>pickHideTarget(devicePath,true));
  },[native,busy,hidePicker,devicePath,status?.state,status?.message,run]);

  function openHideSettings() {
    navigate('components');
    setHideRequest(value=>value+1);
  }

  function setDeviceHiding(enabled:boolean|undefined) {
    if(!workspace||!devicePath)return;
    const patch=changeHiding(workspace.settings,devicePath,enabled);
    void run(()=>changeSettings(patch),'自动隐藏设置已保存，下次开始映射时生效');
  }

  function saveHideInterfaces(ids:string[]) {
    if(!workspace||!devicePath)return;
    const hide_interfaces={...workspace.settings.hide_interfaces};
    if(ids.length)hide_interfaces[devicePath.toLowerCase()]=ids;
    else delete hide_interfaces[devicePath.toLowerCase()];
    void run(()=>changeSettings({hide_interfaces}),'自动隐藏设置已保存，下次开始映射时生效');
  }

  async function pickHideTarget(path:string,required=false) {
    const groups=await invoke<[string,string][]>('hide_controller_groups');
    const current=workspace&&controllerHiding(workspace.settings,path);
    const stored=current?.enabled?current.target:'off';
    setHideChoice(stored==='off'||groups.some(([id])=>id===stored)?stored!:'');
    setHidePicker({path,groups,required});
  }

  async function saveHideTarget() {
    if(!hidePicker||!workspace)return;
    const {path}=hidePicker;
    const current=controllerHiding(workspace.settings,path);
    const enabled=hideChoice==='off'?false:current.enabled?current.override:true;
    const patch=changeHiding(workspace.settings,path,enabled);
    if(hideChoice!=='off'){
      if(hideChoice)patch.hide_targets[path.toLowerCase()]=hideChoice;
      else delete patch.hide_targets[path.toLowerCase()];
    }
    const hide_interfaces={...workspace.settings.hide_interfaces};
    if(hideChoice!=='off'&&hideChoice!==(current.target??''))delete hide_interfaces[path.toLowerCase()];
    await changeSettings({...patch,hide_interfaces});
    setHidePicker(null);
    notify('隐藏目标已保存，下次启动映射时生效。');
  }

  async function startMapping(emit: boolean, remember = true, selection?:{entry?:Entry;path:string;automatic?:boolean}) {
    let entry=selection?.entry??draft;
    if (!entry) return false;
    if (emit) setNotice(null);
    const path=selection?.path??devicePath;
    const candidates = selection?.entry ? setupDevices : snapshot?.devices;
    const input = selection ? candidates?.find(item =>
      item.path===path && item.gamepad && !item.open_error && isInputDevice(item)) : device;
    if(selection&&!input)throw new Error('手柄已断开，请重新连接或返回选择手柄。');
    if(!path||!input?.gamepad||input.open_error||!isInputDevice(input)){
      if(wizardOpen)setSetupStep(0);
      else navigate('controllerStatus');
      return false;
    }
    const settingsBefore=workspace?.settings;
    const temporaryGameProfile = gameSelection && gameSelection[1]!==settingsBefore?.selected_profile;
    const useDeviceProfile = !temporaryGameProfile && (selection ? !selection.entry : !manualProfileSelection.current);
    if(useDeviceProfile && draft && !dirty && input?.origin==='physical' && settingsBefore &&
        settingsBefore.selected_profile===draft.id && settingsBefore.device_path!==path){
      // Upgraded workspaces keep their original, potentially customized "gamepad" profile.
      const xbox=entries.find(item=>item.id==='xbox-passthrough') ??
        entries.find(item=>item.id==='gamepad' && item.profile.name==='Xbox 直通');
      const ds=entries.find(item=>item.id==='dualsense');
      const remembered=settingsBefore.device_profiles?.[path.toLowerCase()];
      const match=entries.find(item=>item.id===remembered) ??
        (controllerModel(input)==='dualSense'&&(!firstRun||input.gyro)?ds:xbox);
      if(match && (settingsBefore.device_path || draft.id===xbox?.id || draft.id===ds?.id))entry=match;
    }
    const switching=entry.id!==draft?.id;
    if (emit) {
      let current=components;
      if(!current||setupPlan.issues.length)current=await refreshComponents().catch(()=>null);
      if(componentPlan(componentSettings(workspace!.settings,path),entry.profile.virtual_gamepad,current,componentRestarts).blocking.length) {
        if(switching&&!selection)setDraft(structuredClone(entry));
        if(wizardOpen)setSetupStep(2);
        else setComponentSetupOpen(true);
        return false;
      }
    }
    if (emit && hasUnboundActions(entry.profile)) throw new Error('请先给待绑定的动作设置手柄输入。');
    const configured = emit || switching ? entry.profile : saved?.profile ?? entry.profile;
    const mayProbe=input.apex_input && settingsBefore?.flydigi_inputs?.[path.toLowerCase()]!=='sdl';
    if (emit && configured.gyro.enabled && !input.gyro && !mayProbe) {
      throw new Error('当前接口没有体感，请在「设备输入」选择支持体感的接口，或关闭配置的体感。');
    }
    if(emit&&native&&settingsBefore&&controllerHiding(settingsBefore,path).enabled){
      if(!await invoke<boolean>('hide_target_ready',{path})){
        await pickHideTarget(path,true);
        return false;
      }
    }
    if (emit && dirty) await saveDraft();
    const automatic=selection?.automatic&&snapshot&&input?[snapshot.restart_count,snapshot.status.revision,input.id]:undefined;
    const settings = await invoke<Settings>('start_mapping', { id: entry.id, devicePath:path, emit, remember:remember||switching,automatic });
    if(selection){if(!selection.automatic)manualProfileSelection.current=!!selection.entry;setDevicePath(path);}
    if(switching)setDraft(current=>current===draft?structuredClone(entry):current);
    workspaceEpoch.current++;
    if (settings) setWorkspace(current=>current && {...current,settings});
    const current = await syncEngineSnapshot();
    if (current.status.state === 'faulted') {
      if (wizardOpen) setSetupError(current.status.message || '映射异常');
      return false;
    }
    return true;
  }

  function startCapture(kind: CaptureKind, index: number | null, outerRing = false, replaceOutput = false) {
    beginCapture({kind, index, outerRing,replaceOutput});
  }

  function beginCapture(target: CaptureRequest) {
    if (busy || calibrating || measuring) return;
    if (capture) { cancelCapture(); return; }
    const gamepad = 'onGamepadInput' in target;
    const outer = 'outerRing' in target && target.outerRing;
    const dualPadOutput = 'onOutput' in target && !!target.padOutputs?.length && canRecordPad && !!devicePath;
    if ((gamepad || outer) && status?.binding_capture) return;
    if (target.kind === 'pad' && !devicePath) {
      if (target.index === null) setEditor(null);
      navigate('controllerStatus');
      notify('请先选择一个手柄接口', true);
      return;
    }
    const generation = ++captureGeneration.current;
    controlCaptureOwner.current = gamepad ? target.controlId ?? null : null;
    void run(async () => {
      let leased = false, listening = false;
      try {
        await invoke('set_shortcut_capture', {active:true});
        if (generation !== captureGeneration.current) return;
        if (target.kind === 'pad' && !active && !status?.ui_navigation && !(await startMapping(false,false))) return;
        if (dualPadOutput && !active && !status?.ui_navigation) {
          try { await startMapping(false,false); } catch { /* Keyboard/mouse capture still works if observation fails. */ }
        }
        if (generation !== captureGeneration.current) return;
        leased = true;
        await bindingCapture(true);
        if (generation !== captureGeneration.current) return;
        // Reject older polls taken before capture paused the engine.
        snapshotEpoch.current++;
        const current = await invoke<Snapshot>('snapshot');
        if (generation !== captureGeneration.current) return;
        const liveDevice = current.status.device;
        if ((gamepad || outer) && (!current.status.binding_capture || !liveDevice || liveDevice.path.toLowerCase() !== devicePath.toLowerCase())) {
          throw new Error('所选手柄未连接，无法录入手柄输入。');
        }
        setSnapshot(current);
        previousInput.current = outer ? current.status.pad_outer_capture?.serial ?? 0 : current.status.input_serial;
        padPreview.current = [];
        if ((gamepad || outer) && liveDevice) {
          setCapture({...target, waitingForNeutral:!(outer ? outerRingNeutral(current.status) : padInputNeutral(current.status)), deviceId:liveDevice.id,
            restartCount:current.restart_count});
        } else if (dualPadOutput && current.status.binding_capture && liveDevice && liveDevice.path.toLowerCase() === devicePath.toLowerCase()) {
          setCapture({...target, waitingForNeutral:!padInputNeutral(current.status), deviceId:liveDevice.id, restartCount:current.restart_count});
        } else if (!('onGamepadInput' in target)) setCapture(target);
        listening = true;
      } finally {
        if (!listening && generation === captureGeneration.current) controlCaptureOwner.current = null;
        if (!listening) await Promise.allSettled([
          ...(leased ? [bindingCapture(false)] : []), invoke('set_shortcut_capture', {active:false}),
        ]);
      }
    });
  }

  function openCreateDirect(game = editingGameId || '') {
    cancelCapture();
    setNotice(null);
    setTemplate(device && controllerModel(device)==='dualSense' ? 'dualsense' : 'gamepad');
    setTargetGame(game);
    setNewGameName('');
    setNewName(navigationOn ? t('新游戏配置 '+(entries.length+1)) : '');
    setCreating(true);
  }

  function openCreate(game = editingGameId || '') {
    if (!workspace || busy || calibrating || measuringRef.current) return;
    if (dirty) { setConfirmDiscard({kind:'create',gameId:game}); return; }
    openCreateDirect(game);
  }

  function openEditor(index: number | null, preset?: Partial<Action>, previousPad?:number) {
    cancelCapture();
    setNotice(null);
    const action = index === null
      ? { name: t('新动作'), input: 'south', output: '', threshold: 0.5, ...preset }
      : profile?.actions[index];
    if (action) setEditor({ index, previousPad, action: { ...action } });
  }

  function prepareBatch(scope: BatchScope) {
    const previous=readBatchProgress(scope);
    const progress = previous??emptyBatchProgress(scope);
    if(previous)notify('已恢复上次的录入进度。');
    setBatch(scope);
    setBatchProgress(progress);
    return progress;
  }

  function openBatch(floating=false) {
    if (!draft || !profile || (!floating && !profile.actions.length) || busy || calibrating || captureActive || measuringRef.current) return;
    setNotice(null);
    // A restored recording needs the same action list, including unsaved edits.
    if(dirty&&saved&&checkpoint!==draft){
      try {saveProgress(draft,saved,editingLayer);}
      catch(error){notify(String(error),true);return;}
    }
    const scope = {...batchScope(draft, editingLayer,workspace?.data_dir??''),stopFunction};
    const progress = prepareBatch(scope);
    if (floating) openBatchWindow(scope,progress);
  }

  function openBatchWindow(scope: BatchScope, progress: BatchProgress) {
    void run(async()=>{
      const id = await invoke<string>('open_binding_window',{
        scope:{...scope,controllerIds:device?[device.vendor,device.product]:null},progress,split:(device?.touchpads ?? 0)>=2,
        theme:document.documentElement.dataset.theme==='light'?'light':'dark',
      });
      setBindingWindowId(id);
    });
  }

  function closeBatch() {
    setBatch(null);
    setBatchProgress(null);
    setNotice(null);
  }

  function keepBatch(progress: BatchProgress) {
    if (!batch || !draft || draft.id !== batch.profileId || editingLayer !== batch.layerId
      || !profile || JSON.stringify(profile.actions) !== JSON.stringify(batch.actions)) {
      notify('配置或动作已改变，请重新打开批量填键。', true);
      return;
    }
    const replacements=progress.values.slice(0,batch.actions.length).map((value,i)=>value ? replaceKeyMouseOutput(batch.actions[i].output,value) : '');
    if(replacements.includes(null)){notify('一个动作最多可选 4 项输出。',true);return;}
    const added = addedDraftActions(progress,batch.actions.length);
    const next=structuredClone(draft);
    updateLayer(next.profile,editingLayer,current=>{
      replacements.forEach((value,index)=>{
        const action = current.actions[index];
        if (value && action && action.output !== value) {
          if(action.cycle&&chordParts(value).length<2)action.cycle=false;
          action.output = value;
          if (!chordParts(value).some(part=>part.startsWith('wheel:'))) action.repeat_ms = null;
        }
      });
      current.actions.push(...added);
    });
    if(!saved)return;
    try {
      if(JSON.stringify(next)!==JSON.stringify(saved))saveProgress(next,saved,editingLayer);
      else clearProgress();
      storeProgress(batchKey(batch),null);
    } catch(error){notify(String(error),true);return;}
    setDraft(next);
    closeBatch();
    if(added.length)navigate('games','gameActions');
    notify(added.length||needsBindings?'录入进度已保存，补齐手柄按键后即可应用。':'已写入配置草稿，核对后可应用修改。');
  }

  const keepBatchRef = useRef(keepBatch);
  keepBatchRef.current = keepBatch;
  useEffect(()=>{
    if (!bindingWindowId) return;
    let disposed = false;
    let reading = false;
    const poll = async () => {
      if (reading) return;
      reading = true;
      try {
        const session = await invoke<BindingWindowState>('binding_window_state',{id:bindingWindowId});
        if (disposed || !session.outcome) return;
        disposed = true;
        setBindingWindowId(null);
        setBatchProgress(session.progress);
        if (session.outcome==='keep') keepBatchRef.current(session.progress);
      } catch (error) {
        if (!disposed) notify(String(error),true);
      } finally {
        reading = false;
      }
    };
    const timer = window.setInterval(()=>void poll(),300);
    window.addEventListener('focus',poll);
    void poll();
    return ()=>{
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus',poll);
    };
  },[bindingWindowId,notify]);

  function closeEditor() { cancelCapture(); setEditor(null); }

  function deleteEditing() {
    if (!editor || !profile || !draft) return;
    const {index, previousPad} = editor;
    if (previousPad !== undefined) {
      const bindings = profile.gamepad_bindings ?? virtualGamepadControls(profile.virtual_gamepad).map(output => ({input: output, output}));
      update(current => {
        const next = structuredClone(current.gamepad_bindings ?? bindings);
        next.splice(previousPad, 1);
        current.gamepad_bindings = next;
      });
      closeEditor();
      return;
    }
    if (index !== null) {
      const target = profile.actions[index];
      if (target && !editingLayer && actionUsers(draft.profile, target).length) {
        notify('该动作正被配置层条件引用，请先在「管理层」中清除旧条件。', true);
        return;
      }
      update(current => {
        current.actions.splice(index, 1);
      });
      closeEditor();
    }
  }

  function finishEditing(travel:boolean) {
    if (!editor || (!travel && !editor.action.name.trim()) || !editor.action.input || !editor.action.output) return;
    const { action, index, previousPad } = editor;
    if(!profile || !draft)return;
    const bindings=profile.gamepad_bindings ?? virtualGamepadControls(profile.virtual_gamepad).map(output=>({input:output,output}));
    const padOutput=action.output.slice(4);
    const singlePad=action.output.startsWith('pad:') && !action.output.includes('+');
    const original=previousPad===undefined ? undefined : bindings[previousPad];
    const keepPad=travel || (singlePad && original && !triggerOutput(action.output) && action.name===gamepadControlLabel(original.output,profile.virtual_gamepad));
    if(keepPad && index!==null && !editingLayer && actionUsers(profile,action).length){
      notify('此动作正在触发配置层。转成模拟量映射前，请先在管理配置层中更换触发条件。',true);return;
    }
    if(keepPad && previousPad===undefined && bindings.length>=maxGamepadBindings){notify('每个配置最多支持 64 条手柄映射',true);return;}
    const count=draft.profile.actions.length+(draft.profile.layers??[]).reduce((sum,layer)=>sum+layer.actions.length,0);
    if(!keepPad && index===null && count>=128){notify('基础层与所有配置层合计最多 128 个动作',true);return;}
    if(action.repeat_ms!=null&&(!Number.isInteger(action.repeat_ms)||action.repeat_ms<20||action.repeat_ms>2000)){
      notify('滚动间隔需为 20–2000 ms 的整数。',true);return;
    }
    update(profile => {
      if(keepPad){
        const {id:actionId,cycle,name,output,repeat_ms,layer_cues,...fields}=action;
        const binding={...fields,output:padOutput,...(travel?{trigger:'down' as const,toggle:false,turbo_ms:null,allow_simultaneous:false,start_delay_ms:undefined,end_delay_ms:undefined}:{})};
        const list=profile.gamepad_bindings ??= structuredClone(bindings);
        if(previousPad===undefined)list.push(binding);
        else list[previousPad]=binding;
        if(index!==null)profile.actions.splice(index,1);
        return;
      }
      if(previousPad!==undefined){
        const bindings=profile.gamepad_bindings ??= virtualGamepadControls(profile.virtual_gamepad).map(output=>({input:output,output}));
        bindings.splice(previousPad,1);
      }
      const saved = {...action};
      const layerOutputs = chordParts(saved.output).filter(token=>token.startsWith('layer:'));
      if (layerOutputs.length) {
        saved.layer_cues = Object.fromEntries(layerOutputs.map(token=>[token,saved.layer_cues?.[token]??{haptic:saved.haptic}]));
        delete saved.haptic;
      }
      if (saved.layer_cues) {
        saved.layer_cues = Object.fromEntries(Object.entries(saved.layer_cues)
          .filter(([token,cue])=>chordParts(saved.output).includes(token) && (cue.show_name || (cue.haptic && cue.haptic!=='off'))));
        if (!Object.keys(saved.layer_cues).length) delete saved.layer_cues;
      }
      if (index === null) profile.actions.push(saved);
      else profile.actions[index] = saved;
    });
    closeEditor();
  }

  function calibrate() {
    if (calibrationBlocked) return;
    if (!canCalibrate) {
      navigate('controllerStatus');
      notify('请先去「设备输入」开启手柄监测，再做静止校准。');
      return;
    }
    void run(async () => {
      await invoke('engine_action', { action: 'calibrate' });
      await syncEngineSnapshot();
    });
  }

  const motionAction = useCallback((action: string, axis?: number, positive?: boolean) => {
    void run(() => invoke('motion_action', {action, axis:axis??null, positive:positive??null}));
  }, [run]);

  function requestDefaults(scope:ResetScope,input?:string) {
    setReset({scope,input,entry:draft,layer:editingLayer});
  }

  async function confirmDefaults() {
    if(!reset)return;
    const {scope,entry,layer,input}=reset;
    const [defaults,preferences]=await invoke<[Profile,Settings]>('studio_defaults',{target:entry?.profile.virtual_gamepad??'none'});
    if(scope==='system'){
      await changeSettings(systemPreferences(preferences));
      notify('已恢复系统偏好');
    }else{
      if(!entry||draftRef.current!==entry||measuringRef.current){
        setReset(null);
        throw new Error(t('配置已变化，请重新选择恢复范围。'));
      }
      const after={...entry,profile:restoreProfile(entry.profile,defaults,scope,layer,input)};
      if(JSON.stringify(after)===JSON.stringify(entry)){
        notify('当前设置已是默认值');
      }else{
        setDraft(after);
        setUndoReset({before:entry,after});
        notify('已恢复到草稿，保存前可撤销');
      }
    }
    setReset(null);
  }

  async function changeSettings(patch: Partial<Settings>) {
    if (!workspace) return;
    const settings = await invoke<Settings>('save_settings', { settings: { ...workspace.settings, ...patch } });
    workspaceEpoch.current++;
    setWorkspace(current => current && { ...current, settings });
  }

  async function saveLanguage(language: Language) {
    await changeSettings({language, language_selection_pending:false});
    setLanguage(language);
  }

  function saveWindowKey(action:StudioAction, shortcut:typeof studioKeys[StudioAction]) {
    const next = {...studioKeys,[action]:shortcut};
    try {
      localStorage.setItem(storageKey,JSON.stringify(next));
      setStudioKeys(next);
      setRecordingKey(null);
      setKeyError('');
    } catch { setKeyError('无法保存快捷键'); }
  }

  function saveUiBindings(next:UiBindings) {
    const rules = [...shortcutRules(workspace?.settings), ...(workspace?.settings.games ?? []).flatMap(game=>game.switching?.shortcut_rules ?? [])];
    const pairs = [next.start_pad,next.stop_pad].filter((pair):pair is number[]=>!!pair);
    const gestures = [next.gesture,...pairs].map(pair=>pair.map(i=>buttonNames[i]));
    const reserved = [next.start_function,next.stop_function].filter(Boolean).map(n=>'F'+n);
    if (pairs.some(pair=>pair.every(i=>next.gesture.includes(i))) || (!!next.start_function && next.start_function===next.stop_function) || Object.values(studioKeys).some(key=>key && reserved.includes(key.key)) ||
        rules.some(({trigger})=>trigger.kind==='keyboard' ? reserved.includes(trigger.key.key) :
          gestures.some(gesture=>gesture.every(id=>chordParts(trigger.input).includes(id))))) {
      setKeyError('快捷键已被占用'); return;
    }
    setKeyError('');
    void run(()=>changeSettings({ui_bindings:next}));
  }

  function editGame(edit: GameEdit) {
    return run(async()=>{
      const settings = await invoke<Settings>('edit_game_library',{edit});
      workspaceEpoch.current++;
      setWorkspace(current=>current && {...current,settings});
      if (edit.kind === 'move') setLibraryGame(gameOf(settings.games ?? noGames,edit.profile_ids[0])?.id ?? '');
    },undefined,true);
  }

  function duplicateProfile(source:Entry, name:string) {
    return run(async()=>{
      const changed = dirtyRef.current && draftRef.current?.id === source.id;
      const copy = await invoke<Entry>('duplicate_profile',{id:source.id,name,draft:changed ? source.profile : null});
      await refresh(dirtyRef.current ? undefined : copy.id);
    },'配置已创建',true);
  }

  function renameProfileEntry(entry: Entry, nextName: string) {
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === entry.profile.name) return;
    if (entry.id === draftRef.current?.id && dirtyRef.current) {
      update(current => { current.name = trimmed; });
      return;
    }
    return run(async () => {
      const updated: Entry = {id: entry.id, profile: {...structuredClone(entry.profile), name: trimmed}};
      const result = await invoke<SaveResult>('save_profile', {entry: updated});
      recordSave(result);
      if (entry.id === draftRef.current?.id) {
        setDraft(structuredClone(result.entry));
      }
    }, undefined, true);
  }

  function executeGuarded(guard: UnsavedGuard) {
    if (guard.kind === 'select') {
      setDraft(structuredClone(guard.entry));
      if (guard.openEditor) navigate('games');
    } else if (guard.kind === 'create') {
      openCreateDirect(guard.gameId);
    } else {
      setTargetGame(guard.gameId);
      setImportingJsm(true);
    }
  }

  function chooseConfigPath(name: string) {
    const defaultPath = name.replace(/[<>:"/\\|?*]/g, '-') + '.msconfig';
    return save({ title: t('导出配置'), defaultPath, filters: [{ name: t('Motion Studio 配置'), extensions: ['msconfig'] }] });
  }

  function openProfileShare(entry:Entry){
    const group=gameOf(games,entry.id);
    const gameName=group?.name??null;
    const profile=entry.profile;
    const output=profile.gyro.output;
    const mode=profile.gyro.enabled?t(isSensorOutput(output)?sensorOutputLabel(output):output==='mouse'?'鼠标瞄准':'右摇杆瞄准'):t(gamepadNames[profile.virtual_gamepad]);
    const layers=t('配置层')+' × '+(1+(profile.layers?.length??0));
    setOutgoing({kind:'profile',group:group?gameTarget(group):undefined,title:[gameName,profile.name,mode,layers].filter(Boolean).join(' · '),
      encode:async()=>{
        if(hasUnboundActions(profile))throw Error(t('请先给待绑定的动作设置手柄输入。'));
        return invoke<string>('copy_profile_code',{profile,gameName,encodeOnly:true});
      },offline:mode=>shareProfile(entry,mode)});
  }
  function gameTarget(game:LibraryGame):Extract<ShareTarget,{title:string}>{
    const edited=dirty&&draft&&game.profile_ids.includes(draft.id)?draft:null;
    return {kind:'game',title:game.name+' · '+t('包含 {0} 份配置').replace('{0}',String(game.profile_ids.length)),
      encode:async()=>{
        if(edited&&hasUnboundActions(edited.profile))throw Error(t('请先给待绑定的动作设置手柄输入。'));
        return invoke<string>('copy_game_code',{gameId:game.id,draft:edited,encodeOnly:true});
      },offline:mode=>shareGame(game,mode)};
  }

  async function shareProfile(entry: Entry, target: 'file' | 'clipboard') {
    if (hasUnboundActions(entry.profile)) throw new Error('请先给待绑定的动作设置手柄输入。');
    const path = target === 'file' ? await chooseConfigPath(entry.profile.name) : null;
    if (target === 'file' && !path) return;
    await invoke('copy_profile_code', {profile: entry.profile, gameName: gameOf(games, entry.id)?.name ?? null, path});
    notify(path ? '配置文件已导出' : '配置码已复制');
  }

  async function shareGame(game: LibraryGame, target: 'file' | 'clipboard') {
    const edited = dirty && draft && game.profile_ids.includes(draft.id) ? draft : null;
    if (edited && hasUnboundActions(edited.profile)) throw new Error('请先给待绑定的动作设置手柄输入。');
    const path = target === 'file' ? await chooseConfigPath(game.name) : null;
    if (target === 'file' && !path) return;
    await invoke('copy_game_code', {gameId: game.id, draft: edited, path});
    notify(path ? '配置文件已导出' : '整组配置码已复制');
  }

  async function importSharedProfile(source: SharedSource, game:string, gameName:string) {
    const entry = await invoke<Entry>('import_shared_profile', {source,...importDestination(game,gameName)});
    const selected=!dirtyRef.current && !measuringRef.current;
    await refresh(selected ? entry.id : undefined);
    setLibraryView('local');
    notify('已添加到本地配置');
  }

  async function importSharedGame(code: string, name: string) {
    const id = await invoke<string>('import_shared_game', {code, name});
    try {
      await refresh();
    } catch (error) {
      notify(`整组配置已导入，刷新配置列表失败：${String(error)}`, true);
      return;
    }
    setLibraryView('local');
    setLibraryGame(id);
    notify('已添加整组配置');
  }

  async function exportDiagnostics() {
    const path = await save({ title: t('导出诊断'), defaultPath: 'motion-studio-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (path) await invoke('export_diagnostics', { path });
  }

  function closeComponentSetup() {
    componentPrompted.current=true;
    localStorage.setItem('motion-studio-component-guide-v1','seen');
    setComponentSetupOpen(false);
  }
  function wizardAction(task:()=>Promise<void>) {
    setSetupError('');
    void run(async()=>{
      try {await task();}
      catch(error){setSetupError(String(error));}
    });
  }
  function openGuide() {
    setGuidePath('');setGuideProfile('');setSetupError('');setSetupStep(0);
    setGuideOpen(true);
  }
  async function finishSetup() {
    if(guideOpen){
      const preview=guidePreview.current;
      if(preview){
        const current=await syncEngineSnapshot();
        if(current.status.state==='observing'&&current.status.device?.path===preview.path&&!current.status.ui_navigation){
          await invoke('engine_action',{action:'pause_observation'});
          await syncEngineSnapshot();
        }
        guidePreview.current=undefined;
        await preview.resume?.();
      }
      setGuideOpen(false);setSetupError('');return;
    }
    closeComponentSetup();
    await changeSettings({onboarding_pending:false});
  }
  function chooseSetupDevice(path:string) {
    if(guideOpen){setGuidePath(path);setGuideProfile('');setSetupError('');return;}
    if(!canSelectDevice||status?.ui_navigation||(path===devicePath&&status?.device?.path===path&&observing))return;
    const next=setupDevices.find(item=>item.path===path);
    if(!next)return;
    const preferred=workspace?.settings.device_profiles?.[path.toLowerCase()]??
      (next.gyro&&controllerModel(next)==='dualSense'?'dualsense':'gamepad');
    const entry=entries.find(item=>item.id===preferred)??entries.find(item=>item.id===xboxId);
    if(!entry)return;
    wizardAction(async()=>{
      startupHandled.current=true;
      const settings=await invoke<Settings>('start_mapping',{id:entry.id,devicePath:path,emit:false,remember:false});
      setDevicePath(path);setDraft(structuredClone(entry));
      setWorkspace(current=>current&&{...current,settings});
      await syncEngineSnapshot();
    });
  }
  // Reopening Quick Start must not persist a different device or change the draft.
  function observeSetupDevice(path:string){
    if(!guideOpen){chooseSetupDevice(path);return;}
    if(!setupEntry||!setupDevices.some(item=>item.path===path)||!canSelectDevice||status?.ui_navigation)return;
    wizardAction(async()=>{
      const resume=await pauseObservation(error=>{throw error;});
      const original=guidePreview.current?guidePreview.current.resume:resume;
      try {
        await invoke('start_mapping',{id:setupEntry.id,devicePath:path,emit:false,remember:false,resumeObservation:true});
        guidePreview.current={path,resume:original};
        await syncEngineSnapshot();
      }catch(error){
        await resume?.();
        throw error;
      }
    });
  }
  function advanceSetup() {
    wizardAction(async()=>{
      if(setupStep===1&&setupEntry){
        if(!guideOpen){
          manualProfileSelection.current=true;
          if(!await startMapping(false,true))return;
        }
        setComponentResult(null);
        await refreshComponents().catch(()=>null);
      }
      if(setupStep===3){
        if(guideOpen&&dirty)throw new Error('请先保存当前配置的修改，再从向导启动映射。');
        if(!setupEntry||!setupDevice)return;
        if(await startMapping(true,true,guideOpen?{entry:setupEntry,path:setupDevice.path}:undefined)){
          guidePreview.current=undefined;
          await finishSetup();
        }
        return;
      }
      setSetupStep(setupStep+1);
    });
  }
  async function pauseObservation(onResumeError:(error:unknown)=>void = error=>setComponentResult({message:String(error),error:true})) {
    if(!canPauseObservation||!status?.device||!status.profile_id)return;
    const path=status.device.path,id=status.profile_id;
    await invoke('engine_action',{action:'pause_observation'});
    return async()=>{
      const current=await syncEngineSnapshot();
      if(!current.engine_ready||current.status.state!=='idle'||current.status.ui_navigation)return;
      try {
        await invoke('start_mapping',{id,devicePath:path,emit:false,remember:false,resumeObservation:true});
        await syncEngineSnapshot();
      } catch(error) {
        onResumeError(error);
      }
    };
  }
  function scanDevices() {
    return run(async()=>{
      if(!canScanDevices)return;
      const resume = await pauseObservation(error=>{throw error;});
      try {
        await invoke('engine_action',{action:'scan'});
      } finally {
        if(resume)await resume();
        else {
          const current = await syncEngineSnapshot();
          // A scan closes a standalone UI navigation session in the engine.
          if(status?.ui_navigation && current.engine_ready && current.status.state==='idle' &&
            current.devices.some(d=>d.path===devicePath && d.gamepad && !d.open_error && d.origin!=='virtual')){
            await invoke('set_ui_navigation',{active:true,devicePath});
            await syncEngineSnapshot();
          }
        }
      }
    },undefined,true);
  }
  function installComponent(group:InstallGroup) {
    installComponents(group==='output'?outputDrivers:['hidhide']);
  }
  function requireComponentRestart(kind:ComponentKind) {
    setComponentRestarts(current=>current.includes(kind)?current:[...current,kind]);
  }
  function installComponents(kinds:readonly InstallableComponent[],repair=false) {
    if((active&&!canPauseObservation)||checkingComponents||!kinds.length)return;
    void run(async()=>{
      setComponentResult(null);
      let resume:Awaited<ReturnType<typeof pauseObservation>>;
      let accepting=true;
      try {
        const before=await refreshComponents();
        const requested=kinds.filter(kind=>!componentRestarts.includes(kind)&&
          (repair||before[kind]?.status==='missing'));
        if(!requested.length)return;
        resume=await pauseObservation();
        const progress=new Channel<ComponentProgress>();
        progress.onmessage=event=>{
          if(!accepting)return;
          setComponentProgress(event);
          if(event.exitCode===3010||event.exitCode===1641)requireComponentRestart(event.kind);
        };
        setComponentProgress({kind:requested[0],index:1,total:requested.length,exitCode:null});
        const result=await invoke<DriverResult>('install_components',{kinds:requested,repair,progress});
        const after=await refreshComponents();
        if(result.cancelled){setComponentResult({message:'已取消安装',error:false});notify('已取消安装');return;}
        const failed=requested.find(kind=>!['running','restart_required'].includes(after[kind]?.status??''));
        if(failed)throw new Error(after[failed]?.error||t('操作已结束，但 {0} 尚未就绪。请重新检测或重启 Windows。').replace('{0}',componentNames[failed]));
        const message=result.rebootRequired?'安装完成，请重启 Windows 后使用':'驱动已就绪，检测结果已更新。';
        setComponentResult({message,error:false});notify(message);
      } catch(error) {
        await refreshComponents().catch(()=>{});
        setComponentResult({message:String(error),error:true});throw error;
      } finally {
        accepting=false;
        setComponentProgress(null);
        await resume?.();
      }
    });
  }

  function repairHidHide(authorizeOnly=false) {
    if ((active&&!canPauseObservation) || status?.visibility?.requested || checkingComponents || componentRestarts.includes('hidhide')) return;
    void run(async () => {
      setRepairingHidHide(true);
      setComponentResult(null);
      let resume:Awaited<ReturnType<typeof pauseObservation>>;
      try {
        resume=await pauseObservation();
        const result = await invoke<{message: string; rebootRequired: boolean}>('repair_hidhide',{authorizeOnly});
        if (result.rebootRequired) requireComponentRestart('hidhide');
        setComponentResult({message: result.message, error: false});
        if(authorizeOnly)notify(result.message);
      } catch (error) {
        if(authorizeOnly)notify(String(error),true);
        setComponentResult({message: String(error), error: true});
      } finally {
        await Promise.allSettled([refreshComponents(), syncEngineSnapshot()]);
        setRepairingHidHide(false);
        await resume?.();
      }
    });
  }

  function uninstallComponent({kind,method}:ComponentRemoval) {
    if((active&&!canPauseObservation)||checkingComponents||componentRestarts.includes(kind))return;
    void run(async()=>{
      setUninstallingComponent(kind);
      setComponentResult(null);
      let resume:Awaited<ReturnType<typeof pauseObservation>>;
      try {
        resume=await pauseObservation();
        const result=await invoke<DriverResult>('uninstall_component',{kind,method});
        // Opening Windows Settings does not tell us if a removal was completed.
        let message: string;
        if(result.cancelled) {
          message=`已取消卸载 ${componentNames[kind]}`;
        } else {
          // An explicitly removed prerequisite should not reopen first-use setup.
          closeComponentSetup();
          if(method==='windows') {
            message=`在 Windows「已安装的应用」中找到 ${installedAppNames[kind]} 并卸载。返回此页会重新检测。`;
          } else {
            const current=result.rebootRequired?null:await refreshComponents();
            const status=current?.[kind]?.status;
            if(result.rebootRequired||status==='restart_required') {
              requireComponentRestart(kind);
              message=`请重启 Windows 以完成 ${componentNames[kind]} 的卸载。`;
            } else if(!status||status==='unknown') {
              throw new Error('卸载程序已结束，但未能确认驱动状态。请重新检测。');
            } else if(status!=='missing'||current?.uninstallMethods?.[kind]) {
              throw new Error(`卸载程序已结束，但仍检测到 ${componentNames[kind]}。请重启 Windows 后重新检测。`);
            } else {
              message=`已卸载 ${componentNames[kind]}`;
            }
          }
        }
        if(result.cancelled||result.rebootRequired)await refreshComponents().catch(()=>{});
        setComponentResult({message,error:false,awaitingWindows:method==='windows'&&!result.cancelled?kind:undefined});
      } catch(error) {
        await refreshComponents().catch(()=>{});
        setComponentResult({message:String(error),error:true});
      } finally {
        setUninstallingComponent(null);
        await resume?.();
      }
    });
  }

  function openLocation(kind: string) { void run(() => invoke('open_location', { kind })); }
  function stop() {
    startupHandled.current=true;
    void run(async () => {
      const offerSupport = document.visibilityState==='visible' && !isPlugin(page) && !['settings','components','plugins','output'].includes(page) && !dirty && !measuring && !captureActive &&
        !document.querySelector('dialog[open]') && support.eligibleAfterSession();
      await invoke('engine_action', { action: 'stop' });
      const stopped = await syncEngineSnapshot();
      if (offerSupport && stopped.engine_ready && !stopped.policy_error &&
          stopped.status.state === 'idle' && !stopped.status.emitting) support.suggest();
    });
  }
  function componentAction(action: ComponentAction, deviceId = '', xinput = false) {
    void run(async () => {
      await invoke('component_action', { action, deviceId, xinput });
      await refreshComponents();
      if(action==='restore')notify('已恢复 Motion Studio 管理的隐藏规则。');
    });
  }

  const locked = busy || calibrating;
  const quickBlocked=dirty||locked||captureActive||measuring||!!editor||!!batch;
  const gameBlocked=fileBlocked||quickBlocked||!draft||!!(incomingFile||sharedImport||outgoing||hidePicker||devicesOpen);
  const detectionEnabled=!!workspace?.settings.game_detection?.enabled;
  useLayoutEffect(()=>{
    if(!native||!detectionEnabled)return;
    let previous:boolean|undefined;
    const report=()=>{
      const blocked=gameBlocked||!!document.querySelector('dialog[open]');
      if(previous===blocked)return;
      previous=blocked;
      void invoke('game_switch_context',{blocked,devicePath}).catch(()=>{});
    };
    report();
    const observer=new MutationObserver(report);
    observer.observe(document.body,{subtree:true,childList:true,attributeFilter:['open']});
    return ()=>observer.disconnect();
  },[native,detectionEnabled,gameBlocked,devicePath]);
  useEffect(()=>{
    if(!native)return;
    let live=true;
    const sub=listen('studio-game-selection',()=>{if(live)void syncEngineSnapshot().catch(()=>{});});
    return ()=>{live=false;void sub.then(remove=>remove()).catch(()=>{});};
  },[native]);
  const seenSelection=useRef(0);
  useEffect(()=>{
    if(!gameSelection||gameSelection[0]<=seenSelection.current)return;
    const target=entries.find(entry=>entry.id===gameSelection[1]);
    if(!target||gameBlocked||dirtyRef.current||inFlight.current||document.querySelector('dialog[open]'))return;
    seenSelection.current=gameSelection[0];
    setDraft(current=>current===draft&&current.id!==target.id?structuredClone(target):current);
    setFailedApplyId(null);
  },[gameSelection,entries,gameBlocked,draft]);
  useEffect(()=>{
    if(native)void invoke('editing_draft',{blocked:quickBlocked}).catch(()=>{});
  },[native,quickBlocked]);
  useEffect(()=>{
    if(!native)return;
    const subscription=listen<string>('studio-quick-saved',({payload})=>{
      void refresh().then(data=>{
        const latest=data.profiles.find(e=>e.id===payload);
        if(latest)setDraft(current=>current?.id===payload&&!dirtyRef.current?structuredClone(latest):current);
      }).catch(e=>notify(String(e),true));
    });
    return ()=>{void subscription.then(remove=>remove())};
  },[native,refresh,notify]);
  const updateBlocked = dirty ? '请先保存或撤销当前配置的修改。'
    : captureActive || calibrating || measuring || batch || bindingWindowId ? '请先结束录入或校准，再安装更新。'
    : busy || status?.state === 'preparing_output' ? '请等待当前操作完成。' : null;
  const dialogError = notice?.error ? notice.text : undefined;
  const faulted = status?.state === 'faulted';
  const runtimeError = faulted ? status.message || '映射异常' : status?.reload_error || snapshot?.policy_error;
  const runtimeTitle = faulted ? '映射异常' : status?.reload_error ? '配置应用失败' : '自动切换失败';
  const actionError = !noticeInDialog && dialogError;
  const shellStatus = faulted || calibrating ? status.message :
    needsBindings ? (checkpoint===draft?'录入进度已保存，补齐手柄按键后即可应用。':'请先给待绑定的动作设置手柄输入。') :
    dirty ? '保存到文件，或应用为当前配置。' :
    pending ? '点击应用修改可切换当前配置。' : status?.message || '插上手柄就可以开始测试了。';

  const splitTouchpad = (device?.touchpads ?? 0) >= 2;
  // Keep picker context stable across telemetry snapshots with identical capabilities.
  const {name, vendor, product, buttons, apex_input} = editorDevice ?? {};
  const inputPending = editorDevice && 'inputPending' in editorDevice && editorDevice.inputPending===true;
  const buttonList = buttons?.join(',');
  const compatible = apex_input?.native?.compatible;
  const sdlAvailable = apex_input?.sdl_available;
  const pickerDevice = useMemo(() => name == null || vendor == null || product == null ? null : ({
    name, vendor, product, inputPending:!!inputPending, buttons: buttonList === '' ? [] : buttonList?.split(','),
    apex_input: sdlAvailable == null ? undefined : {sdl_available:sdlAvailable, native:compatible == null ? null : {compatible}},
  }), [name, vendor, product, buttonList, compatible, sdlAvailable, inputPending]);
  const captureLocked = locked || captureActive || measuring || !!batch || !!bindingWindowId;
  // A capture needs the latest device and engine state only when the user starts it.
  const beginCaptureRef = useRef(beginCapture);
  useLayoutEffect(() => { beginCaptureRef.current = beginCapture; });
  const padCapture = useMemo(() => ({
    available: canRecordPad, locked: captureLocked, split: splitTouchpad, device: pickerDevice, recording: controlRecording,
    start: (request: PadPickerRequest) => beginCaptureRef.current({kind:'pad', index:null, wholeStick:false, ...request}),
    cancel: cancelControlCapture,
  }), [canRecordPad, captureLocked, splitTouchpad, pickerDevice, controlRecording, cancelControlCapture]);
  const patchEditingLayer = useCallback<PatchLayer>(apply => {
    if (locked || captureActive || measuringRef.current) return;
    setDraft(current => {
      if (!current) return current;
      const entry = structuredClone(current);
      const layer = entry.profile.layers?.find(item => item.id === editingLayer);
      if (layer) apply(layer,entry.profile);
      return entry;
    });
  }, [locked, captureActive, editingLayer]);
  const restoreSetting=useCallback((paths:string[])=>patchEditingLayer(layer=>paths.forEach(path=>restoreLayerSetting(layer,path))),[patchEditingLayer]);
  const profileId = draft?.id;
  const profileOptions = useMemo(() => entries.map(entry => {
    const live = entry.id === profileId && draft ? draft.profile : entry.profile;
    return {
      id: entry.id,
      name: live.name,
      virtual_gamepad: live.virtual_gamepad,
      gyroEnabled: live.gyro.enabled,
      unboundCount: live.actions.filter(a => !a.input.trim()).length,
    };
  }), [entries, profileId, draft]);
  const templateShortTitle = ({
    gamepad: 'Xbox 直通',
    dualsense: 'DualSense 直通',
    keyboard: '键鼠与体感',
    blank: '空白键鼠',
  } as const)[template];
  const createGameLabel = targetGame === newGameValue
    ? newGameName.trim()
    : targetGame
      ? games.find(g => g.id === targetGame)?.name ?? ''
      : '';
  const suggestedProfileName = createGameLabel
    ? `${createGameLabel} · ${t(templateShortTitle)}`
    : t(templateShortTitle);
  const padHeld = waiting && !!status?.output_gamepad?.connected;
  const trayAction = status?.state==='preparing_output' ? 'preparing' : padHeld || status?.emitting ? 'stop' : waiting ? 'waiting' : 'start';
  const trayBlocked = calibrating || measuring || !!status?.haptic_probe?.running || captureActive || !!batch || !!bindingWindowId;
  const trayReady = !!snapshot?.engine_ready && !trayBlocked;
  const trayHandler = useRef<(id:string)=>void>(()=>{});
  useLayoutEffect(()=>{
    trayHandler.current = id => {
      if (inFlight.current || !workspace || !trayReady) return;
      if (id==='shortcut-start') {
        if (!shortcutsEnabled) return;
        if (document.querySelector('dialog[open]')) return;
        id='studio-start';
      }
      if (id==='studio-stop') {
        if (trayAction!=='start') stop();
        return;
      }
      void run(async()=>{
        try {
          if (wizardOpen || editor || creating || deleting || confirmDiscard) {
            await invoke('restore_main');
            return;
          }
          if (dirty) throw new Error('请先保存或撤销当前配置的修改。');
          if (id==='studio-start') {
            if (trayAction!=='start') return;
            const latest = await syncEngineSnapshot();
            if (latest.status.emitting || ['waiting','preparing_output'].includes(latest.status.state)) return;
            if (!await startMapping(true)) await invoke('restore_main');
            return;
          }
          if (!id.startsWith('studio-profile:')) return;
          const target = entries.find(item=>item.id===id.slice('studio-profile:'.length));
          if (!target) return;
          if (hasUnboundActions(target.profile)) throw new Error('请先给待绑定的动作设置手柄输入。');
          await invoke('activate_profile',{id:target.id,alreadyApplied:true});
          manualProfileSelection.current=true;
          setFailedApplyId(null);
          await refresh(target.id);
        } catch(error) {
          await invoke('restore_main');
          throw error;
        }
      });
    };
  });
  useEffect(()=>{
    if (!native) return;
    let disposed=false;
    const listener=listen<string>('studio-tray',({payload})=>{if(!disposed)trayHandler.current(payload);});
    return ()=>{disposed=true;void listener.then(unlisten=>unlisten());};
  },[native]);
  const trayLanguage=workspace?.settings.language??getLanguage();
  const trayProfiles=useMemo(()=>entries.map(({id,profile})=>({
    id,name:profile.name,game:gameOf(games,id)?.name??null,
  })),[entries,games]);
  const trayCurrent=trayAction==='start' ? profileId : runningProfile;
  const trayEnabled=trayReady && (trayAction!=='start'||!!profileId);
  useEffect(()=>{
    if(!native || !workspace)return;
    void invoke('sync_tray',{model:{
      language:trayLanguage,action:trayAction,enabled:trayEnabled,switchable:trayReady,
      current:trayCurrent??null,profiles:trayProfiles,
    }}).catch(error=>console.warn('Tray menu',error));
  },[native,!!workspace,trayLanguage,trayAction,trayEnabled,trayReady,trayCurrent,trayProfiles]);

  const openCalibration = useCallback((mode?: 'angle'|'flick'|'curve', verification?:LinearityTest) => {
    if (profileId) void run(() => invoke('open_calibration_window', {
      profileId, verification, curveMode:mode && mode==='curve',
      flickMode:mode && mode==='flick', theme:document.documentElement.dataset.theme==='light'?'light':'dark',
    }));
  }, [profileId, run]);
  const openAngleCalibration = useCallback(() => openCalibration(measuringRef.current ? undefined : 'angle'), [openCalibration]);
  const openFlickCalibration = useCallback(() => openCalibration('flick'), [openCalibration]);
  const openCurveCalibration = useCallback((test?:LinearityTest) => openCalibration('curve',test), [openCalibration]);
  const canMeasure = status?.state === 'running' && status.emitting && !!status.device
    && !pending && !captureActive && !editingLayer && !status.active_layers?.length
    && !batch && !bindingWindowId && runningProfile === profileId;
  const canMeasureCurve = canMeasure && profile?.virtual_gamepad !== 'none'
    && status.output_gamepad?.connected && status.output_gamepad.target === profile?.virtual_gamepad;
  const filterStatus = status?.profile_id === profileId ? status?.motion?.filters : undefined;

  if (native && !workspace && !notice) return <WorkspaceOpening/>;
  if (chooseLanguage) return <FirstLanguage busy={busy} error={setupError}
    onChoose={language=>wizardAction(()=>saveLanguage(language))}/>;

  return <PadInputCaptureContext.Provider value={padCapture}>
    <StudioShell userPins={users.items.filter(i=>i.pinned&&i.enabled).map(i=>i.manifest)} activeUser={currentUser?.manifest.id} openUser={openUser} pinned={pluginManager.pinned} shortcutsEnabled={shortcutsEnabled} studioKeys={shortcutsEnabled?studioKeys:{save:null,apply:null,search:null}} stopFunction={stopFunction} page={page} support={support} gameTab={gameTab} onNavigate={navigate} onGameTab={tab=>navigate('games',tab)}
      faulted={faulted}
      layerControls={draft&&<DraftHistory shortcutsEnabled={shortcutsEnabled} key={draft.id} entry={draft} saved={saved} blocked={locked||captureActive||measuring||!!batch||!!editor||!!bindingWindowId} edit={setDraft}/>}
      errorNotice={<>
        {runtimeError && <StudioAlert key={runtimeTitle + runtimeError} title={runtimeTitle} message={runtimeError} onNavigate={navigate}/>}
        {actionError && actionError!==runtimeError && <StudioAlert key={actionError} title="操作失败" message={actionError}
          onNavigate={navigate} onDismiss={()=>setNotice(null)}/>}
      </>}
      currentController={<CurrentController card={controllerCard} selectedPage={devicesOpen} snapshot={snapshot} devicePath={devicePath} blocked={calibrationBlocked}
        onDevices={()=>navigate('controllerStatus')}/>}
      setupNotice={native&&workspace&&<ComponentSetupNotice plan={setupPlan} checking={checkingComponents} error={componentError}
        rebootRequired={componentRebootRequired} blocked={busy||captureActive||calibrating||measuring}
        onOpen={()=>setComponentSetupOpen(true)}/>}
      settingsBlocked={locked||captureActive||measuring||!!editor||!!batch||!!bindingWindowId||!draft}
      onSetting={target=>{
        if(locked||captureActive||measuringRef.current||!draft)return;
        if(target.section==='adaptive-triggers'){openCenter('triggers',target.path.endsWith('right_trigger')?'right':'left');return;}
        if(target.path==='feedback.audio_haptics_enabled'||(target.path==='feedback.audio_haptics_gain'&&
          (draft.profile.feedback?.audio_haptics_enabled||draft.profile.feedback?.flydigi?.model==='apex6'||flydigiDevice))){openFlydigi();return;}
        if(target.path==='feedback.audio_haptics_gain'){openCenter('feedback');return;}
        if(target.path==='feedback.dualsense_bt_haptics'){openCenter('feedback');return;}
        if(!isSimpleGameTab(target.tab) || !isSimpleSettingSection(target.section)) {
          setUiModeState('pro');
          writeUiMode('pro');
        }
        navigate('games',target.tab);setSettingRequest({...target,serial:++settingSerial.current});
      }}
      controllerNavigation={<GamepadNavigation bindings={uiBindings} active={navigationOn} status={status} foreground={windowFocused} blocked={locked||captureActive||measuring}
        onGameTab={tab=>navigate('games',tab)}
        canSave={canSave} canPlay={canObserve&&!locked&&!needsBindings}
        onSave={()=>{if(dirty&&!locked)void run(saveDraft);}} onPlay={()=>void run(()=>startMapping(true))} onDisable={disableGamepad}/>}
      profiles={profileOptions} games={games} detectedGame={snapshot?.detected_game}
      onOpenLibrary={id=>{setLibraryGame(id);setLibraryView('local');navigate('profiles');}}
      profileId={draft?.id ?? ''} activeProfileId={active ? runningProfile : null} editingActive={editingActive}
      onSelectProfile={id => { const entry = entries.find(item => item.id === id); if (entry) selectProfile(entry); }}
      onChooseCommunity={(community,gameId) => setSharedImport({community,gameId})}
      onNewProfile={gameId => openCreate(gameId ?? (editingGameId || ''))}
      onRenameCurrent={draft ? name => void renameProfileEntry(draft, name) : undefined}
      onDuplicateCurrent={draft ? name => duplicateProfile(draft, name) : undefined}
      onCopyCurrentCode={draft ? () => openProfileShare(draft) : undefined}
      onExportCurrent={draft ? () => void run(() => shareProfile(draft, 'file')) : undefined}
      onImportConfig={gameId => setSharedImport({gameId: gameId ?? editingGameId})}
      onShowNotes={()=>setReleaseNotesOpen(true)} onGuide={openGuide} onOpenManual={()=>openLocation('guide:cover')}
      onImportJsm={()=>openJsmImport()} onGamepad={()=>navigationOn?disableGamepad():enableGamepad()}
      gamepadOn={navigationOn} gamepadAvailable={!!devicePath&&!!snapshot?.engine_ready&&!waiting}
      mappingPaused={!!status?.mapping_paused} padHeld={padHeld}
      onTogglePause={status?.mapping_paused || (status?.state==='running' && status.emitting &&
        status.output_gamepad?.connected && status.device && !status.device.path.toLowerCase().startsWith('xinput#') &&
        !measuring && !captureActive && !status.training) ? ()=>void run(async()=>{
          await invoke('engine_action',{action:status?.mapping_paused?'resume_mapping':'pause_mapping'});
          await syncEngineSnapshot();
        }) : undefined}
      activeLayers={status?.active_layers} outputOn={!!status?.emitting} waiting={waiting} preparing={status?.state==='preparing_output'}
      outputDisabled={!snapshot?.engine_ready || (!draft && !status?.emitting && !waiting)}
      onStartMapping={() => void run(() => startMapping(true))} onStopMapping={stop}
      calibrating={calibrating} busy={busy} dirty={dirty} pending={pending}
      stationaryCalibration={{
        ready: canCalibrate,
        blocked: calibrationBlocked,
        progress: calibrating ? status.calibration_progress : undefined,
        onStart: calibrate,
      }}
      canSave={canSave} canApply={canApply} bindingProgress={needsBindings?(checkpoint===draft?'saved':'pending'):undefined} deviceCount={deviceCount} status={shellStatus} capturing={captureActive}
      language={workspace?.settings.language??getLanguage()} languageDisabled={busy||!workspace||!!capture}
      uiMode={uiMode} onUiMode={changeUiMode}
      updateVersion={studioUpdate.release?.version}
      updating={studioUpdate.activity === 'downloading' || studioUpdate.activity === 'installing'}
      updateDisabled={!!updateBlocked}
      onInstallUpdate={() => { if (!updateBlocked) void run(studioUpdate.install); }}
      onLanguage={language=>void run(()=>saveLanguage(language))}
      onSave={() => { if (dirty && !locked && !captureActive) void run(saveDraft); }}
      onApply={() => { if (!locked && !captureActive && canApply) void run(applyProfile); }}
      onDiscard={() => { if (saved) { if(checkpoint)clearProgress(); setDraft(structuredClone(saved)); cancelCapture(); } }}>
      {notice && !notice.error && <div key={notice.id} className="studio-toast" role="status">{notice.text}</div>}
      {workspace?.warnings.map((warning, index) => <div className="studio-note studio-error" key={index}>{warning}</div>)}

      {!native && <p className="studio-note">请在 Motion Studio 桌面应用中连接引擎和设备。</p>}
      {native && !workspace && <p className="studio-note">正在打开工作区… <button type="button" className="secondary-btn" onClick={() => void run(() => refresh())}>重试</button></p>}

      {!currentUser&&(page==='plugins'||(isPlugin(page)&&!plugin))&&<PluginsPage manager={pluginManager} open={navigate} users={users} openUser={openUser}/>}
      {currentUser&&<Suspense fallback={null}><PluginView key={currentUser.manifest.id} item={currentUser} manager={users}/></Suspense>}
      {page==='filters'&&plugin&&<div style={{display:'flex',gap:8,justifyContent:'flex-end',marginBottom:12}}>
        <button type="button" className="secondary-btn" onClick={()=>setSharedImport({gameId:editingGameId})}>导入分享码</button>
        <button type="button" className="secondary-btn" onClick={()=>setOutgoing({kind:'filter'})}>分享滤波器</button>
      </div>}
      {page==='filters'&&plugin&&<PluginRuntime key={plugin.sha256} id="filters" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {FilterLab=>draft&&profile?<FilterLab key={draft.id+':'+editingLayer+':'+filterRevision} profile={profile} update={update} statuses={filterStatus}
          running={status?.profile_id===draft.id&&['running','observing'].includes(status.state)}
          onReset={()=>motionAction('reset_filters')} layer={draft.profile.layers?.find(l=>l.id===editingLayer)?.name}
          back={()=>navigate('games','motion')}/>:<p>请先选择配置</p>}
      </PluginRuntime>}
      {page==='steamcontroller'&&plugin&&<PluginRuntime key={plugin.sha256} id="steamcontroller" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {Center=>draft?<Center key={[draft.id,device?.path,device?.id,snapshot?.restart_count].join(':')} profile={draft.profile} device={device}
          status={snapshot?.engine_ready?status:undefined} update={update} layer={!!editingLayer} dirty={dirty} busy={locked||measuring||devicesOpen}
          devices={()=>navigate('controllerStatus')} canObserve={canObserve} observe={()=>void run(()=>startMapping(false,false))}
          mapping={()=>navigate('games','actions')} save={()=>void run(async()=>{await saveDraft();})}/>:<p>请先选择配置</p>}
      </PluginRuntime>}
      {page==='flydigi'&&plugin&&<PluginRuntime key={plugin.sha256} id="flydigi" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {Center=>draft?<Center key={[draft.id,device?.path,device?.id,snapshot?.restart_count].join(':')} profileId={draft.id} profile={draft.profile} device={device}
          status={snapshot?.engine_ready?status:undefined} update={update} layer={!!editingLayer} dirty={dirty} busy={locked||measuring||devicesOpen}
          devices={()=>navigate('controllerStatus')} canObserve={canObserve} observe={()=>void run(()=>startMapping(false,false))}
          save={()=>void run(async()=>{await saveDraft();})}/>:<p>请先选择配置</p>}
      </PluginRuntime>}
      {page==='dualsense'&&plugin&&workspace&&<PluginRuntime key={plugin.sha256} id="dualsense" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {Center=><Center initial={centerTarget?.panel} key={centerTarget?.panel+':'+centerTarget?.side}
          editor={profile&&draft?{profile,profileId:draft.id,device,status,dirty,update,layerMode:!!editingLayer,canObserve,
            side:centerTarget?.side,onObserve:()=>void run(()=>startMapping(false,false))}:undefined}
          touch={profile&&<CenterTouch center profile={profile} device={device} status={status} update={update}/>}
          status={snapshot?.engine_ready?status:undefined} value={workspace.settings.dualsense_lights} busy={locked}
          speakerVolume={workspace.settings.dualsense_speaker_volume}
          onSpeakerApplied={dualsense_speaker_volume=>{
            workspaceEpoch.current++;
            setWorkspace(current=>current&&{...current,settings:{...current.settings,dualsense_speaker_volume}});
          }}
          save={dualsense_lights=>void run(()=>changeSettings({dualsense_lights}))}
          devices={()=>navigate('controllerStatus')} triggers={()=>navigate('games','triggers')} profile={profile?.name}>
          {draft&&profile&&<CenterFeedback center canProbe={canMeasure} profileId={draft.id} profile={profile}
            device={device} status={status} update={update} layerMode={!!editingLayer}/>}
        </Center>}
      </PluginRuntime>}
      {page==='curvescan'&&plugin&&<PluginRuntime key={plugin.sha256} id="curvescan" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {Scan=>draft?<Scan key={draft.id} draft={draft} snapshot={snapshot} dirty={dirty} pending={pending}
          busy={locked||captureActive||measuring||!!batch||!!bindingWindowId||devicesOpen}
          startMapping={()=>void run(()=>startMapping(true))} settings={()=>navigate('games','compensation')}
          apply={(source,points)=>{
            const current=draftRef.current;
            if(!current||dirtyRef.current||measuringRef.current||pending||locked||!sameSource(source,scanSource(current,snapshot)))return;
            setDraft(withScan(current,points));
            setEditingLayer('');
            navigate('games','compensation');
          }}/>:<p>请先选择游戏配置。</p>}
      </PluginRuntime>}
      {page==='lab'&&plugin&&<PluginRuntime key={plugin.sha256} id="lab" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {ControllerLab=><ControllerLab snapshot={snapshot} device={device} active={active} busy={busy} canObserve={canObserve}
          onDevices={()=>navigate('controllerStatus')} onObserve={()=>void run(()=>startMapping(false,false))} onStop={stop}/>}
      </PluginRuntime>}
      {page==='training'&&plugin&&<PluginRuntime key={plugin.sha256} id="training" hash={plugin.sha256} manage={()=>navigate('plugins')}>{Training=>draft&&saved?<Training key={draft.id} draft={draft} saved={saved}
        status={status} ready={canPauseObservation&&!navigationOn} busy={locked||captureActive||measuring}
        change={profile=>setDraft({...draft,profile})}
        observe={()=>void run(()=>startMapping(false,false))} stop={stop}/>:<p>请先选择配置</p>}</PluginRuntime>}
      {page === 'games' && workspace && (profile && draft
        ? <GameProfilesPage onDefaults={()=>requestDefaults(gameTab)} onResetInput={input=>requestDefaults('input',input)}
            undoDefaults={undoReset?.after===draft ? ()=>{setDraft(undoReset.before);setUndoReset(null)} : undefined}
            onSteamController={sc2Enabled&&sc2Selected?openSteamController:undefined}
            onDualSense={sonyDevice||profile.virtual_gamepad==='dualsense'?openCenter:undefined}
            dirty={dirty} profileId={draft.id} key={draft.id} editingLayerKey={editingLayer} layerMode={!!editingLayer} tab={gameTab} profile={profile} baseProfile={draft.profile} device={editorDevice} status={status}
            layerBlocked={locked||!!capture&&!controlRecording||!!editor||!!batch||measuring}
            onSelectLayer={setEditingLayer}
            onUpdateBase={change=>setDraft(current=>{if(!current)return current;const entry=structuredClone(current);change(entry.profile);return entry;})}
            onBindLayer={(id,name)=>{setEditingLayer('');openEditor(null,{name,input:'',output:'layer:hold:'+id});}}
            editingLayer={draft.profile.layers?.find(layer=>layer.id===editingLayer)} settingRequest={settingRequest}
            onRestoreSetting={restoreSetting} onPatchLayer={patchEditingLayer}
            canMeasure={canMeasure} canObserve={canObserve} onObserve={() => void run(() => startMapping(false))} measuring={measuring} onOpenCalibration={openAngleCalibration}
            onFlickCalibration={openFlickCalibration}
            onCalibrateCurve={canMeasureCurve ? openCurveCalibration : undefined}
            blocked={locked} capture={actionRecording} onCapture={startCapture}
            onCaptureOutput={(onOutput, padOutputs) => beginCapture({kind:'key', index:null, onOutput, padOutputs})}
            onCancelCapture={cancelCapture} onAssignEscape={assignEscapeCapture}
            uiMode={uiMode} onUiMode={changeUiMode}
            onUpdate={update} onEdit={openEditor} onBatch={openBatch} onTab={tab=>navigate('games',tab)}
            onEditBase={()=>{cancelCapture();setEditingLayer('');}}
            motion={{
              split:splitTouchpad, missingImu:!!device&&(!device.gyro||!device.accelerometer),
              deviceNoise:workspace.settings.motion_calibrations[devicePath]?.gyro_noise_dps,
              bindingLocked:captureLocked,
              onOpenDevice:openDeviceCalibration, onPreviewOutput:openOutputPreview,
              filtersRunning:status?.profile_id===draft.id&&['running','observing'].includes(status.state),
              filterLabEnabled,onFilters:()=>navigate(filterLabEnabled?'filters':'plugins'),
              filterStatuses:filterStatus?.length ? filterStatus : undefined, onMotionAction:motionAction,
            }} />
        : <section className="app-card"><h2>创建你的第一份游戏配置</h2>
            <p className="studio-muted">挑一个顺手的模板，马上就能给游戏配键。</p>
            <div className="studio-actions"><button type="button" className="primary-btn" onClick={() => openCreate()}>新建游戏配置</button>
            <button type="button" className="secondary-btn" onClick={()=>openJsmImport()}>导入文本配置</button>
            <button type="button" className="secondary-btn" onClick={() => navigate('profiles')}>游戏与配置</button></div>
          </section>)}
      {devicesOpen && <DeviceOverlay card={controllerCard} onClose={()=>setDevicesOpen(false)}>{close=><>
        {notice&&<div key={notice.id} className={notice.error?'studio-note studio-error':'studio-toast'} role={notice.error?'alert':'status'}>{notice.text}</div>}
        <Suspense fallback={<p className="studio-muted">正在载入设备状态…</p>}>
        <DevicePage apexMode={apexMode} onApexMode={changeApexInput} components={components} checking={checkingComponents} onAuthorize={()=>repairHidHide(true)}
          onRefresh={()=>{void refreshComponents().catch(()=>{});if(canScanDevices)void scanDevices().catch(error=>notify(String(error),true));}}
          hiding={hiding??undefined} onInterfaces={saveHideInterfaces} onHiding={setDeviceHiding} onAdvanced={openHideSettings}
          hideDriver={componentRestarts.includes('hidhide')?'restart_required':components?.hidhide.status}
          hideBlocked={calibrationBlocked||(active&&!canPauseObservation)} close={close} onExport={()=>void run(exportDiagnostics)} steamController={sc2Selected?openSteamController:undefined} flydigi={flydigiDevice?openFlydigi:undefined} center={sonyDevice?()=>openCenter('lights'):undefined} snapshot={snapshot} devicePath={devicePath} device={device} active={active} revealCalibration={revealDeviceCalibration}
        labEnabled={labEnabled} onLab={()=>navigate(labEnabled?'lab':'plugins')}
        busy={busy} canObserve={canObserve} canSelect={canSelectDevice} canScan={canScanDevices}
        onSelect={selectDevice} onObserve={() => void run(() => startMapping(false))} onOpen={openLocation}
        onFeedback={profile&&profile.virtual_gamepad!=='none'&&!editingLayer?()=>navigate('games','feedback'):undefined}
        calibration={device?.gyro && workspace && <DeviceCalibration key={device.path} device={device} status={status}
          sensor={workspace.settings.motion_calibrations[devicePath]} canCalibrate={canCalibrate}
          calibrating={calibrating&&status?.device?.path===devicePath} blocked={calibrationBlocked}
          onCalibrate={calibrate} onMotionAction={motionAction}
          onSaveSensor={calibration=>void run(async()=>{await invoke('save_sensor_calibration',{devicePath,calibration});await refresh();},'设备校准已保存')}/>}
        onStop={stop} onSettings={() => navigate('components')} />
        </Suspense>
      </>}</DeviceOverlay>}
      {page === 'profiles' && workspace && <ProfileLibrary onShares={()=>setOutgoing({kind:'history'})} entries={entries} selected={draft} activeId={active ? runningProfile : null}
        games={games} browse={browseId} onBrowse={setLibraryGame} onEdit={editGame} onDuplicate={duplicateProfile}
        blocked={locked} dirty={dirty} view={libraryView} onView={setLibraryView}
        onChooseCommunity={community => setSharedImport({community,gameId:libraryDestination})} onImport={() => setSharedImport({gameId:libraryDestination})}
        onContribute={() => openLocation('community')}
        onCopyCode={openProfileShare}
        onExport={entry => void run(() => shareProfile(entry, 'file'))}
        onCopyGame={game=>setOutgoing(gameTarget(game))}
        onExportGame={game => void run(() => shareGame(game, 'file'))}
        onOpenProfile={entry => selectProfile(entry, true)} onRenameEntry={renameProfileEntry}
        onCreate={() => openCreate(libraryDestination)}
        onImportJsm={()=>openJsmImport(libraryDestination)} onDelete={entry => { setNotice(null); setDeleting(entry); }}
        onRestore={entry => void run(async () => { await invoke('restore_backup', { id: entry.id }); await refresh(entry.id); }, '已恢复上一份有效配置')}
        onLinkGame={id => {setSwitchGame({id,link:true}); navigate('switching');}}
        onSwitching={id => {setSwitchGame({id:id ?? '',link:false}); navigate('switching');}} />}
      {page === 'switching' && workspace && <ScopedSwitchSettings gameId={switchGame?.id ?? editingGameId} editingGameId={editingGameId} onEdit={editGame} entries={entries} settings={workspace.settings} busy={busy}
        initialLinkGame={switchGame?.link ? switchGame.id : undefined} initialTab={switchGame&&!switchGame.link?'cursor':'game'}
        onSaveDetection={game_detection=>run(()=>changeSettings({game_detection}),undefined,true)}
        onChange={patch => void run(() => changeSettings(patch))} status={status} onPadCapture={bindingCapture}
        onSaveRules={rules=>run(()=>changeSettings({shortcut_rules:rules}),undefined,true)}
        onPreparePad={async()=>{
          if(calibrating||measuring)throw new Error('请先结束校准或转角测量');
          if(!active&&!status?.ui_navigation&&!(await startMapping(false,false)))throw new Error('请先选择一个手柄接口');
          await bindingCapture(true);
          snapshotEpoch.current++;
          const current=await invoke<Snapshot>('snapshot');setSnapshot(current);return current.status;
        }} />}
      {page==='overlay'&&plugin&&workspace&&<PluginRuntime key={plugin.sha256} id="overlay" hash={plugin.sha256} manage={()=>navigate('plugins')}>
        {Overlay=><Overlay view="settings" settings={{shortcuts_enabled:shortcutsEnabled,controller_overlay:workspace.settings.controller_overlay,quick_panels:workspace.settings.quick_panels}}
          busy={busy} change={patch=>void run(()=>changeSettings(patch))}/>}
      </PluginRuntime>}
      {(page==='settings'||page==='components'||page==='output') && workspace && <SystemPage onResetPreferences={()=>requestDefaults('system')} key={page} page={page} components={components} snapshot={snapshot}
        integration={<SystemIntegration blocked={updateBlocked} dataDir={workspace.data_dir} onOpenData={()=>openLocation('data')}
            saving={busy} settings={workspace.settings} onChange={patch=>void run(()=>changeSettings(patch))}>
          <PreferenceGroup id="system-shortcuts" title="快捷键" icon="keybinds" aside={
              <button type="button" disabled={busy || !workspace} onClick={()=>void run(async()=>{
                await changeSettings({shortcuts_enabled:false,ui_bindings:{...uiBindings,start_function:0,stop_function:0,start_pad:null,stop_pad:null}});
                localStorage.removeItem(storageKey);
                setStudioKeys(defaultStudioKeys); setRecordingKey(null); setKeyError('');
              })}>恢复默认</button>
            }>
            <label className="shortcut-master"><input type="checkbox" checked={shortcutsEnabled}
              disabled={busy||!workspace} onChange={event=>{
                const enabled=event.target.checked;
                setRecordingKey(null);
                void run(()=>changeSettings({shortcuts_enabled:enabled}));
              }}/>启用快捷键</label>
            <p>控制映射启停、窗口操作、手柄操作模式组合键和配置切换快捷键。关闭后保留绑定。</p>
            <MappingShortcuts value={uiBindings} disabled={busy || !workspace} onChange={saveUiBindings}/>
            {keyError && <p role="alert">{t(keyError)}</p>}
            <fieldset className="studio-shortcuts"><legend>窗口操作</legend>
              <p>点击快捷键后，按 Ctrl 或 Alt 组合键，或 F1–F12。按 Delete 或退格键解除绑定。</p>
              {actionIds.map(action => <ShortcutRow key={action} disabled={busy} label={studioActions[action]}
                onClick={() => { setRecordingKey(action); setKeyError(''); }}
                onBlur={() => setRecordingKey(null)}
                onKeyDown={e => {
                  if (recordingKey !== action) return;
                  if (e.key==='Tab') return;
                  if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); setRecordingKey(null); setKeyError(''); return; }
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.repeat || ['Control','Shift','Alt'].includes(e.key)) return;
                  if ((e.key==='Delete'||e.key==='Backspace')&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey) {
                    saveWindowKey(action,null);
                    return;
                  }
                  const {shortcut,error} = windowKey(e.nativeEvent);
                  if (!shortcut) { setKeyError(error ?? '请按 Ctrl 或 Alt 组合键，或 F1–F12。'); return; }
                  const identity = studioKeyId(shortcut);
                  if ([uiBindings.start_function,uiBindings.stop_function].some(n=>shortcut.key==='F'+n) || actionIds.some(id => id !== action && studioKeyId(studioKeys[id]) === identity) ||
                      [...shortcutRules(workspace?.settings), ...(workspace?.settings.games ?? []).flatMap(game=>game.switching?.shortcut_rules ?? [])].some(rule => shortcutTriggerIdentity(rule.trigger) === identity)) {
                    setKeyError('快捷键已被占用'); return;
                  }
                  saveWindowKey(action,shortcut);
                }}>{recordingKey === action ? t('请按下快捷键…') : shortcutLabel(studioKeys[action])}</ShortcutRow>)}
            </fieldset>
          </PreferenceGroup>
          <NotificationSettings settings={workspace.settings} busy={busy} onChange={patch=>void run(()=>changeSettings(patch))}/>
          <SoftwareUpdate key={studioUpdate.source} update={studioUpdate} blocked={updateBlocked}
            onShowNotes={()=>setReleaseNotesOpen(true)}
            preference={workspace.settings.update_source} busy={busy} onSourceChange={update_source=>void run(()=>changeSettings({update_source}))}
            onInstall={() => { if (!updateBlocked) void run(studioUpdate.install); }} onOpenReleases={() => openLocation('releases')}/>
        </SystemIntegration>}
        outputActive={active}
        mouseDisplaySync={workspace.settings.mouse_display_sync ?? false}
        onMouseDisplaySync={enabled => void run(() => changeSettings({mouse_display_sync: enabled}), '输出显示同步已保存，下次开始映射时生效')}
        ioRates={workspace.settings.io_rates ?? {polling_hz: 500, output_hz: 500}}
        onIoRates={io_rates => void run(() => changeSettings({io_rates}), '输入与输出频率已保存')}
        hideInput={device?.name} hiding={hiding??undefined} hideRequest={hideRequest} onDeviceHiding={setDeviceHiding}
        onHideTarget={()=>void run(()=>pickHideTarget(devicePath))}
        autoHide={workspace.settings.auto_hide !== false}
        onAutoHide={enabled => void run(() => changeSettings({auto_hide: enabled}), '自动隐藏设置已保存，下次开始映射时生效')}
        busy={busy} onRefresh={() => void run(refreshComponents)} onOpen={openLocation} onComponent={componentAction}
        onInstall={installComponent} onInstallAll={()=>installComponents(setupPlan.installable)}
        onRepair={kind=>installComponents([kind],true)} progress={componentProgress} onSetup={()=>setComponentSetupOpen(true)} installationBlocked={checkingComponents} canPauseObservation={canPauseObservation}
        onRepairHidHide={()=>repairHidHide()} repairingHidHide={repairingHidHide}
        onUninstall={uninstallComponent} uninstalling={uninstallingComponent} componentResult={componentResult}
        checkError={componentError} pendingRestart={componentRestarts} plan={setupPlan} onStop={stop}
        onRecover={() => void run(() => invoke('engine_action', { action: 'recover' }), '引擎已重启，请手动启用输出')}
        onRecoverDualSense={() => void run(() => invoke('engine_action', { action: 'recover_dualsense' }), '虚拟连接已清理，请手动启动映射')}
        onRestore={() => void run(async () => { await invoke('restore_backup', { id: 'settings' }); await refresh(); }, '已恢复设置备份')}
        onDiagnostics={() => void run(exportDiagnostics)} />}
    </StudioShell>

    {wizardOpen&&setupStep!==2&&<FirstRun key={setupStep} step={setupStep} devices={setupDevices} device={setupDevice}
      connectionHint={controllerConnectionHint(snapshot?.devices)} snapshot={snapshot} canScan={canScanDevices}
      onOpen={kind=>wizardAction(()=>invoke('open_location',{kind}))}
      onCancelWait={status?.state==='waiting'?stop:undefined}
      onObserve={setupDevice&&canSelectDevice&&!status?.ui_navigation?()=>observeSetupDevice(setupDevice.path):undefined}
      profiles={entries} profile={setupEntry??undefined} recommended={recommended} busy={busy} manual={guideOpen}
      error={setupError} ready={wizardPlan.checked&&!wizardPlan.blocking.length&&!wizardReboot&&!checkingComponents}
      onDevice={chooseSetupDevice} onProfile={entry=>{setSetupError('');if(guideOpen)setGuideProfile(entry.id);else selectProfile(entry);}}
      onScan={()=>{setSetupError('');void scanDevices().catch(error=>setSetupError(String(error)));}}
      onNext={advanceSetup} onBack={()=>{setSetupError('');setSetupStep(setupStep-1);}}
      onSkip={()=>wizardAction(async()=>{
        const openGameActions = setupStep===3 && setupEntry?.profile.virtual_gamepad==='none';
        await finishSetup();
        if(openGameActions)navigate('games','gameActions');
      })}/>}
    {(wizardOpen?setupStep===2:componentSetupOpen)&&<ComponentSetup plan={wizardPlan} checking={checkingComponents} error={componentError||setupError||null}
      wizard={wizardOpen?{back:()=>{setSetupError('');setSetupStep(1);},next:advanceSetup}:undefined}
      rebootRequired={wizardReboot} profileName={setupEntry?.profile.name} busy={busy} outputActive={active&&!canPauseObservation}
      progress={componentProgress} result={componentResult} onInstall={installComponent} onRefresh={()=>void run(refreshComponents)}
      onRepairHidHide={()=>repairHidHide()} repairingHidHide={repairingHidHide}
      onInstallAll={()=>installComponents(wizardPlan.installable)}
      onClose={()=>wizardOpen?wizardAction(finishSetup):closeComponentSetup()} onStop={stop} onUsbip={()=>openLocation('usbip')}
      onSettings={()=>{if(wizardOpen)wizardAction(async()=>{await finishSetup();navigate('components');});else{closeComponentSetup();navigate('components');}}}/>}

    {importingJsm&&<ImportJsm games={games} initialGame={targetGame} onClose={()=>setImportingJsm(false)} onImported={async entry=>{
      await refresh(entry.id);
      setImportingJsm(false);
      navigate('games');
      notify('已导入为新配置，先检查一下转换后的按键和灵敏度，没问题再启动映射。');
    }}/>}
    {configFiles.dragging && <div className={profileStyles.dropHint} role="status">
      <strong>松开以预览配置</strong>
      <span>确认导入后才会添加到本地</span>
    </div>}
    {outgoing&&<CloudDialog target={outgoing} filters={filterLabEnabled} close={()=>setOutgoing(undefined)}/>}
    {sharedImport && <ProfileShareDialog onImportFilter={filterLabEnabled?async f=>{
      await addSharedFilter(f);refreshFilters(n=>n+1);notify('已存入滤波器库，尚未启用。');
    }:undefined} incomingFile={incomingFile} onClaimFile={configFiles.claim} games={games} initialGame={sharedImport.gameId} community={sharedImport.community} onClose={() => setSharedImport(null)}
      onImport={importSharedProfile} onImportGame={importSharedGame}/>}
    {hidePicker&&<Dialog title="选择要隐藏的实体手柄" onClose={()=>{if(!busy)setHidePicker(null);}}
      actions={<>
        <button type="button" className="secondary-btn" disabled={busy} onClick={()=>void run(()=>pickHideTarget(hidePicker.path,hidePicker.required))}>重新检测</button>
        <button type="button" className="primary-btn" disabled={busy||(!hideChoice&&hidePicker.required)} onClick={()=>void run(saveHideTarget)}>保存选择</button>
      </>}>
      {hidePicker.required&&<p role="alert">无法确认隐藏目标。共享接收器或接口变更时，请先到「连接助手」核对隐藏接口。</p>}
      <p>只隐藏所选手柄的游戏接口。选择会按输入路径记住，换手柄或更换接收器后请核对。</p>
      <div style={{display:'grid',gap:10}}>
        {!hidePicker.required&&<label><input type="radio" name="hideTarget" checked={!hideChoice} onChange={()=>setHideChoice('')}/> 自动匹配当前手柄</label>}
        {hidePicker.groups.map(([id,name])=><label key={id} style={{overflowWrap:'anywhere'}}>
          <input type="radio" name="hideTarget" checked={hideChoice===id} onChange={()=>setHideChoice(id)}/> <strong translate="no">{name}</strong>
          {hidePicker.groups.length===1&&<small> · 请确认这是当前手柄</small>}
          {hidePicker.groups.filter(([,label])=>label===name).length>1&&<small style={{display:'block',marginLeft:24}} translate="no">{id}</small>}
        </label>)}
        <label><input type="radio" name="hideTarget" checked={hideChoice==='off'} onChange={()=>setHideChoice('off')}/> 此输入不隐藏手柄（游戏可能收到重复输入）</label>
      </div>
      {!hidePicker.groups.length&&<p>没有找到可安全隐藏的实体手柄。请检查连接，或在输出与隐藏中关闭自动隐藏。</p>}
    </Dialog>}
    {creating && <Dialog title={targetGame === newGameValue ? '新建游戏配置' : '新建配置'} description="挑一个模板作为起点，配置名称留空会自动按模板命名。" onClose={() => {if(!busy)setCreating(false);}} error={dialogError}
      onSubmit={() => void run(async () => {
        const finalName = newName.trim() || suggestedProfileName;
        const entry = await invoke<Entry>('create_profile', { name: finalName, template, ...importDestination(targetGame,newGameName) });
        await refresh(entry.id);
        setCreating(false);
        navigate('games', template === 'blank' ? 'gameActions' : 'actions');
      }, '配置已创建')}
      actions={<>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => setCreating(false)}>取消</button>
        <button type="submit" className="primary-btn" disabled={busy || (targetGame === newGameValue && !newGameName.trim())}>创建配置</button>
      </>}>
      <GameDestination games={games} value={targetGame} onChange={setTargetGame} newName={newGameName} onNewName={setNewGameName} allowNew disabled={busy}/>
      <label className={dialogStyles.field}>配置名称（选填）
        <input autoFocus={targetGame !== newGameValue} maxLength={100} placeholder={suggestedProfileName} value={newName} onChange={event => setNewName(event.target.value)} />
      </label>
      <fieldset className={dialogStyles.templates}>
        <legend>配置模板</legend>
        {templates.map(([id, title, description]) => <label key={id} className={dialogStyles.template}>
          <input type="radio" name="template" value={id} checked={template === id} onChange={() => setTemplate(id)} />
          <span><strong>{title}</strong><small>{description}</small></span>
        </label>)}
      </fieldset>
    </Dialog>}
    {resume&&draft&&resume.entry.id===draft.id&&!wizardOpen&&!releaseNotesOpen&&!batch&&!dirty&&
      <Dialog title="继续上次的动作录入？" onClose={()=>setResume(null)} actions={<>
        <button type="button" className="secondary-btn" onClick={()=>setResume(null)}>稍后继续</button>
        <button type="button" className="primary-btn" disabled={locked||captureActive} onClick={()=>{
          setDraft(resume.entry);setCheckpoint(resume.entry);setEditingLayer(resume.layer);setResume(null);
          navigate('games','gameActions');
        }}>继续录入</button>
      </>}>
        <strong translate="no">{resume.entry.profile.name}</strong>
        <p>已保留动作名称、游戏键位和手柄绑定。继续录入只会恢复编辑草稿。</p>
        {JSON.stringify(saved)!==JSON.stringify(resume.base)&&<p role="alert">原配置已修改，恢复后请核对差异再保存。</p>}
      </Dialog>}
    {batch && batchProgress && (bindingWindowId
      ? <Dialog title="正在悬浮窗中填键" description="小窗已置顶。切到游戏键位页，在小窗里点「新增动作」开始录键。"
          error={dialogError}
          onClose={()=>void run(()=>invoke('update_binding_window',{id:bindingWindowId,progress:null,finish:'return'}))}
          actions={<>
            <button type="button" className="secondary-btn" disabled={busy}
              onClick={()=>void run(()=>invoke('update_binding_window',{id:bindingWindowId,progress:null,finish:'return'}))}>关闭悬浮窗</button>
            <button type="button" className="primary-btn" disabled={busy}
              onClick={()=>void run(()=>invoke('show_binding_window',{id:bindingWindowId}))}>显示悬浮窗</button>
          </>}>
          <strong translate="no">{batch.profileName}</strong>
        </Dialog>
      : <BatchBindings device={device} scope={batch} progress={batchProgress} onProgress={setBatchProgress} busy={locked}
          captureLease={!!status?.binding_capture} split={(device?.touchpads ?? 0)>=2}
          error={dialogError} onOpenWindow={progress=>openBatchWindow(batch,progress)}
          onClose={progress=>{
            try {saveBatchProgress(batch,progress);}
            catch {notify('进度暂存失败，请勿退出',true);return;}
            closeBatch();
            if(progress.added.length||progress.values.some(Boolean))notify('重新打开同一配置的悬浮窗即可继续录入。');
          }} onKeep={keepBatch}/>)}
    {editor && <ActionEditor device={editorDevice} key={editingLayer+':'+String(editor.index)} action={editor.action} previousPad={editor.previousPad} isNew={editor.index===null&&editor.previousPad===undefined} profile={profile} baseActions={draft?.profile.actions} index={editor.index} split={(device?.touchpads ?? 0)>=2}
      stickRecording={gamepadRecording} canRecordStick={!!devicePath && !!snapshot?.engine_ready && !waiting && !measuring && !status?.binding_capture}
      onRecordStick={onGamepadInput=>beginCapture({kind:'pad',index:null,wholeStick:true,onGamepadInput})}
      onChange={updateEditor} onClose={closeEditor} onSubmit={finishEditing} onDelete={deleteEditing} error={dialogError} busy={busy}
      capture={actionRecording} onCapture={(kind,outerRing,replaceOutput)=>startCapture(kind,null,outerRing,replaceOutput)} onCancelCapture={cancelCapture} onAssignEscape={assignEscapeCapture}
      layerName={draft?.profile.layers?.find(layer=>layer.id===editingLayer)?.name} navigation={navigationOn} gestureLabel={uiBindings.gesture.map(i=>controllerInputLabel(buttonNames[i],'xbox',splitTouchpad,editorDevice)).join(' + ')}/>}
    {deleting && <Dialog title="删除这份配置？" onClose={() => setDeleting(null)} error={dialogError} actions={<>
      <button type="button" className="secondary-btn" onClick={() => setDeleting(null)}>取消</button>
      <button type="button" className="danger-btn" disabled={busy} onClick={() => void run(async () => {
        await invoke('delete_profile', { id: deleting.id });
        storeProgress(progressKey(workspace?.data_dir??'',deleting.id),null);
        for(const layer of ['',...(deleting.profile.layers??[]).map(l=>l.id)])storeProgress(progressKey(workspace?.data_dir??'',deleting.id,layer),null);
        if (draftRef.current?.id === deleting.id) {
          draftRef.current = null;
          setDraft(null);
        }
        setDeleting(null);
        await refresh();
      }, '配置已删除')}>删除配置</button>
    </>}>
      <p>将删除「{deleting.profile.name}」、保存备份及引用它的自动切换规则。</p>
    </Dialog>}
    {reset && <Dialog title="恢复默认" error={dialogError} onClose={()=>{if(!busy)setReset(null)}} actions={<>
      <button type="button" className="ghost-btn" disabled={busy} onClick={()=>setReset(null)}>取消</button>
      <button type="button" className="primary-btn" disabled={busy||(reset.scope==='system'?active:measuring||captureActive)}
        onClick={()=>void run(confirmDefaults)}>{reset.scope==='system'?'确认恢复':'恢复到草稿'}</button>
    </>}>
      {reset.scope==='system'?<>
        <p>立即关闭自动映射和快捷键，恢复默认自动隐藏设置，并重置通知、输出频率、灯光和悬浮窗偏好。</p>
        <p>保留语言、游戏库、配置、设备关联和校准。不会卸载插件或驱动。</p>
      </>:<>
        <strong>{reset.entry?.profile.name} · {reset.layer?reset.entry?.profile.layers?.find(l=>l.id===reset.layer)?.name:t('基础层')}</strong>
        {reset.scope==='input'?<p>{inputLabel(reset.input!)}</p>:reset.layer?
          <p>{t(gameTabs.find(tab=>tab.id===gameTab)!.label)} · 仅清除本层覆盖，恢复继承基础层。</p>:
          <label className="studio-field">恢复范围
            <select disabled={busy} value={reset.scope} onChange={e=>setReset({...reset,scope:e.currentTarget.value as ResetScope})}>
              <option value={gameTab}>{t(gameTabs.find(tab=>tab.id===gameTab)!.label)}</option>
              <option value="profile">整个当前配置</option>
            </select>
          </label>}
        {reset.scope==='profile'?<p>将清除本配置的所有自定义动作和配置层。保留名称和输出方式，不影响其他配置。</p>:
          reset.scope==='input'?<p>仅清除此输入的独立映射，保留组合键和配置层依赖的动作。可用时恢复默认直通。</p>:
          reset.scope==='actions'||reset.scope==='gameActions'?<p>按键映射和游戏动作共用数据。将清除当前层的自定义映射和动作，保留配置层依赖的基础动作。</p>:
          <p>只恢复当前模块的设置，保留按键映射。</p>}
        <p>仅修改草稿。继续编辑或保存前，可以点击「撤销恢复」。</p>
      </>}
    </Dialog>}
    {confirmDiscard && <Dialog title="有未保存的修改" onClose={() => setConfirmDiscard(null)} actions={<>
      <button type="button" className="ghost-btn" disabled={busy} onClick={() => setConfirmDiscard(null)}>取消</button>
      <button type="button" className="secondary-btn" disabled={busy} onClick={() => {
        const next = confirmDiscard;
        if(checkpoint)clearProgress();
        setConfirmDiscard(null);
        if (saved && next.kind !== 'select') setDraft(structuredClone(saved));
        executeGuarded(next);
      }}>放弃修改并继续</button>
      <button type="button" className="primary-btn" disabled={busy} onClick={() => void run(async () => {
        const next = confirmDiscard;
        const result = await saveDraft();
        if (result.warning) return;
        setConfirmDiscard(null);
        executeGuarded(next);
      })}>{needsBindings?'暂存并继续':'保存并继续'}</button>
    </>}>
      <p>
        {confirmDiscard.kind === 'select'
          ? t('切换到「{0}」前，要如何处理当前修改？').replace('{0}', confirmDiscard.entry.profile.name)
          : confirmDiscard.kind === 'create'
            ? '新建配置前，要如何处理当前未保存的修改？'
            : '导入配置前，要如何处理当前未保存的修改？'}
      </p>
      {needsBindings && <p role="status">暂存后可回到这份配置继续录入，当前映射保持不变。</p>}
    </Dialog>}
    {releaseNotesOpen && !wizardOpen && <ReleaseNotesDialog onClose={() => { markReleaseNotesSeen(); setReleaseNotesOpen(false); }} />}
  </PadInputCaptureContext.Provider>;
}
