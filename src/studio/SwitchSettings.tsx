import {SegmentedControl} from './SegmentedControl';
import { chordParts, targetFrom, targetValue, type Entry, type GameDetection, type GameEdit, type Settings, type Shortcut, type ShortcutRule, type Status, type Target } from '../types';
import {gameOf} from '../game-library';
import {StudioIcon} from './StudioIcon';
import {useContext,useCallback,useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {t} from '../i18n';
import {readStudioKeys, studioKeyId} from '../studio-keys';
import {shortcutFromEvent, shortcutKeys, shortcutLabel, shortcutModifier, shortcutRules, shortcutTriggerIdentity} from '../shortcuts';
import styles from './CursorSwitchPanel.module.css';
import {PadShortcutSettings, validatePadShortcut} from './PadShortcutSettings';
import {OptionPicker, type PickerGroup} from './OptionPicker';
import {keyboardChoices} from './binding-choices';
import {PadInputCaptureContext} from './PadInputPicker';
import {controllerInputLabel} from './controller-layout';
import {Dialog, Toggle} from './Controls';
import {GameDetectionSettings} from './GameDetectionSettings';
import {useNavigationMotion} from './useStudioMotion';
import tabs from './SystemTabs.module.css';

const keyChoices = keyboardChoices(shortcutKeys);
keyChoices.find(group=>group.label==='功能键')?.options.push({value:'F12', label:'F12'});

type SwitchProps = {
  entries: Entry[];
  settings: Settings;
  busy: boolean;
  onChange: (patch: Partial<Settings>) => void;
  onSaveRules: (rules: ShortcutRule[]) => Promise<void>;
  status?:Status;
  onPreparePad:()=>Promise<Status>;
  onPadCapture:(active:boolean)=>Promise<void>;
  gameOnly?:boolean;
};

const pages = [
  {id:'game',label:'游戏识别',icon:'games'},
  {id:'cursor',label:'光标切换',icon:'eye'},
  {id:'shortcut',label:'快捷键切换',icon:'keybinds'},
] as const;
type SwitchPage = typeof pages[number]['id'];

export function ScopedSwitchSettings({gameId, editingGameId, onEdit, initialTab='game', initialLinkGame, onSaveDetection, ...props}: SwitchProps & {
  gameId:string; editingGameId:string; onEdit:(edit:GameEdit)=>Promise<void>;
  initialTab?:SwitchPage; initialLinkGame?:string; onSaveDetection:(detection:GameDetection)=>Promise<void>;
}) {
  const [page,setPage] = useState<SwitchPage>(initialLinkGame ? 'game' : initialTab);
  const [linkGame,setLinkGame] = useState(initialLinkGame);
  const motion = useNavigationMotion<HTMLDivElement>(page,true);
  const [scope,setScope] = useState(gameId);
  const previousGame = useRef(editingGameId);
  const [editorOpen,setEditorOpen] = useState(false);
  const [error,setError] = useState('');
  const {settings, busy, entries} = props;
  const games = settings.games ?? [];
  const game = games.find(item=>item.id === scope);
  const gamePolicy = game?.use_game_rules ? game.switching : null;
  const inherited = !!game && !gamePolicy;
  const gameEntries = game ? entries.filter(entry => game.profile_ids.includes(entry.id)) : entries;
  const runningProfile = props.status?.emitting ? props.status.profile_id : null;
  const runningGame = gameOf(games, runningProfile ?? undefined);
  const scopeLocked = busy || editorOpen || !!props.status?.binding_capture;
  const choose = useCallback((id:string) => {setScope(id);setError('');},[]);

  // A library deep link or a manual selection stays local to the rules panel.
  // Only a change of the game being edited in the toolbar reanchors the scope.
  useEffect(()=>{
    if (scopeLocked || (previousGame.current === editingGameId && (!scope || game))) return;
    previousGame.current = editingGameId;
    choose(games.some(item=>item.id===editingGameId) ? editingGameId : '');
  },[scopeLocked,editingGameId,scope,game,games,choose]);

  const setOverride = (enabled:boolean) => {
    if (!game || scopeLocked) return;
    setError('');
    void onEdit({kind:'enable_rules',id:game.id,enabled}).catch(e=>setError(String(e)));
  };

  return <>
    <div ref={motion.nav} className={tabs.tabs} role="tablist" aria-label="自动切换" data-pad-zone="game-tabs"
      onKeyDown={event=>{
        const index=pages.findIndex(item=>item.id===page);
        const next=event.key==='ArrowRight' ? (index+1)%pages.length
          : event.key==='ArrowLeft' ? (index+pages.length-1)%pages.length
          : event.key==='Home'?0:event.key==='End'?pages.length-1:-1;
        if(next<0)return;
        event.preventDefault();
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
        setPage(pages[next].id);
      }}>
      {pages.map(item=><button key={item.id} type="button" role="tab" id={'switch-tab-'+item.id}
        aria-selected={page===item.id} aria-current={page===item.id?'page':undefined}
        aria-controls="switch-panel" tabIndex={page===item.id?0:-1} onClick={()=>setPage(item.id)}>
        <StudioIcon name={item.icon} size={17}/>{item.label}
      </button>)}
    </div>
    <div ref={motion.content} role="tabpanel" id="switch-panel" aria-labelledby={'switch-tab-'+page} data-pad-zone="game-panel">
    {page==='game' ? <GameDetectionSettings entries={entries} settings={settings} busy={busy} onChange={props.onChange}
      onSave={onSaveDetection} preferredGame={scope} linkGame={linkGame} setLinkGame={setLinkGame}/> : <div className={tabs.surface}>
      <section className={styles.scope} aria-label="切换规则范围">
        <div className={styles.scopeBar}>
          {games.length ? <label className={styles.scopeField}>
            <StudioIcon name={game?'games':'overview'} size={16}/>
            <span>规则范围</span>
            <select aria-label="规则范围" value={game?.id ?? ''} title={game?.name} disabled={scopeLocked}
              onChange={event=>choose(event.currentTarget.value)}>
              <option value="">全局规则</option>
              {games.map(item=><option key={item.id} value={item.id} translate="no">{item.name}</option>)}
            </select>
          </label> : <strong>全局规则</strong>}
          {game && <Toggle label="使用游戏专用规则" value={!!gamePolicy} disabled={scopeLocked || (!gamePolicy && !gameEntries.length)}
            onChange={setOverride} help="快捷键和光标切换都使用此游戏的专用规则。关闭后可恢复全局规则。"/>}
          {runningProfile && runningGame?.id !== game?.id && <span className={styles.runningTag}>
            <span className={styles.liveDot} aria-hidden="true"/>
            <span>运行中</span> · <strong translate={runningGame ? 'no' : undefined}>{runningGame?.name ?? '桌面'}</strong>
          </span>}
        </div>
        <div className={styles.scopeNote} aria-live="polite">
          <span>{!game ? '适用于桌面和未启用专用规则的游戏。' : inherited ? '此游戏使用全局规则。' : '光标和快捷键仅在此游戏的配置之间切换。'}</span>
          {inherited && <button type="button" className="ghost-btn" disabled={scopeLocked} onClick={()=>choose('')}>编辑全局规则</button>}
          {game && gameEntries.length<2 && <span>{gameEntries.length ? '此游戏需要至少两份配置才能互相切换。' : '此分组还没有配置。'}</span>}
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
      {game && gamePolicy ? <SwitchSettings
          key={'game:'+game.id}
          {...props}
          page={page}
          onEditorOpen={setEditorOpen}
          gameOnly
          settings={{...settings, ...gamePolicy}}
          entries={gameEntries}
          onChange={patch => {
            setError('');
            void onEdit({
              kind: 'set_rules',
              id: game.id,
              switching: {...gamePolicy, ...patch, shortcut_rules: gamePolicy.shortcut_rules},
            }).catch(e => setError(String(e)));
          }}
          onSaveRules={shortcut_rules =>
            onEdit({kind: 'set_rules', id: game.id, switching: {...gamePolicy, shortcut_rules}})
          }
        /> : <SwitchSettings key={game ? 'inherited:'+game.id : 'global'} {...props} page={page}
          onEditorOpen={setEditorOpen} busy={busy || inherited}/>}
    </div>}
    </div>
  </>;
}

function SwitchSettings({ entries, settings, busy, onChange, onSaveRules, status, onPreparePad, onPadCapture, gameOnly, page, onEditorOpen }: SwitchProps & {
  page:'cursor'|'shortcut'; onEditorOpen:(open:boolean)=>void;
}) {
  const [editing,setEditing]=useState<{index:number|null}|null>(null);
  useEffect(()=>{
    if (!editing) return;
    onEditorOpen(true);
    return ()=>onEditorOpen(false);
  },[editing,onEditorOpen]);
  const [removing,setRemoving]=useState(false);
  const [ruleError,setRuleError]=useState<string|null>(null);
  const [delay,setDelay]=useState(String(settings.cursor_debounce_ms??250));
  const [delayError,setDelayError]=useState(false);
  useEffect(()=>{setDelay(String(settings.cursor_debounce_ms??250));setDelayError(false);},[settings.cursor_debounce_ms]);
  const saveDelay=()=>{
    const value=Number(delay);
    if(!delay.trim()||!Number.isInteger(value)||value<0||value>5000){setDelayError(true);return;}
    setDelayError(false);
    if(!busy&&value!==(settings.cursor_debounce_ms??250))onChange({cursor_debounce_ms:value});
  };
  const rules = shortcutRules(settings);
  const locked = busy || removing;
  const picker = useContext(PadInputCaptureContext);
  const device = picker?.device ?? status?.device;
  const split = picker?.split ?? ((status?.device?.touchpads ?? 0) >= 2);
  const editRule = (index:number|null) => { setRuleError(null);setEditing({index}); };
  const removeRule = async (index:number) => {
    setRemoving(true);
    setRuleError(null);
    try { await onSaveRules(rules.filter((_, i) => i !== index)); }
    catch (error) { setRuleError(String(error)); }
    finally { setRemoving(false); }
  };
  const profileLabel = (entry:Entry) => {
    if (gameOnly) return entry.profile.name;
    const owner = gameOf(settings.games ?? [], entry.id);
    return (owner ? owner.name : t('桌面')) + ' / ' + entry.profile.name;
  };
  const profiles = {label:'游戏配置', options:entries.map(entry => ({value:entry.id, label:profileLabel(entry), localize:false as const}))};
  const targetOptions = (label: string, value: Target, onSelect: (target: Target) => void) => (
    <label className={styles.field}>
      <span>{label}</span>
      <select
        aria-label={label}
        value={targetValue(value)}
        disabled={locked}
        onChange={event => onSelect(targetFrom(event.currentTarget.value))}
      >
        <option value="none">不切换</option>
        <option value="restore">恢复切换前的配置</option>
        {entries.length > 0 && (
          <optgroup label={t('游戏配置')}>
            {entries.map(entry => (
              <option key={entry.id} value={entry.id} translate="no">
                {profileLabel(entry)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );

  return <div>
    {page==='cursor' ? <section className={styles.panel}>
      <div className={styles.heading}>
        <div><h4>光标显示状态</h4><p>分别选择光标显示和隐藏时要使用的配置。</p></div>
        <label className={styles.toggle}>
          <input type="checkbox" checked={settings.cursor_enabled} disabled={locked} onChange={event => onChange({ cursor_enabled: event.target.checked })} />
          启用光标自动切换
        </label>
      </div>
      <div className={styles.controls}>
        {targetOptions('光标显示时', settings.cursor_shown, target => onChange({ cursor_shown: target }))}
        {targetOptions('光标隐藏时', settings.cursor_hidden, target => onChange({ cursor_hidden: target }))}
        <label>状态确认时间<div className={styles.delayInput}>
          <input aria-label="光标状态确认时间" type="number" min={0} max={5000} step={10} inputMode="numeric"
            value={delay} disabled={locked} onChange={event=>{setDelay(event.target.value);setDelayError(false);}}
            onBlur={saveDelay} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}/><span>ms</span>
        </div></label>
      </div>
      {delayError&&<p className={styles.error} role="alert">请输入 0–5000 毫秒之间的整数。</p>}
      <p className={styles.hint}>鼠标光标连续显示/隐藏达到这个时间后才切换，防止切菜单瞬间误触发。设为 0 立即切换；输入后按回车或点空白处保存。</p>
      <p className={styles.hint}>「恢复切换前的配置」会切回触发自动切换前正在用的配置。</p>
    </section> : <section className={styles.panel}>
      <div className={styles.heading}>
        <div><h4>快捷键切换</h4><p>{settings.shortcuts_enabled?'快捷键在映射或观察时生效。':'快捷键已关闭。请在「系统设置 → 快捷键」中启用。'}</p></div>
        <button type="button" className="primary-btn" disabled={locked || !entries.length || rules.length >= 64}
          onClick={() => editRule(null)}>添加切换规则</button>
      </div>
      {rules.length ? <ul className={styles.ruleList}>
        {rules.map((rule,index) => <li key={shortcutTriggerIdentity(rule.trigger)} className={styles.rule}>
          <div className={styles.ruleTrigger}>
            <span>{rule.trigger.kind === 'keyboard' ? '键盘快捷键' : '手柄快捷键'}</span>
            <kbd translate="no">{rule.trigger.kind === 'keyboard' ? shortcutLabel(rule.trigger.key) :
              chordParts(rule.trigger.input).map(input => controllerInputLabel(input,'xbox',split,device)).join(' + ')}</kbd>
          </div>
          <div className={styles.ruleTarget}>
            <strong translate="no">{profiles.options.find(entry => entry.value === rule.target)?.label ?? rule.target}</strong>
            <span>{rule.return_on_repeat !== false ? '再次触发时返回' : '只切换到目标配置'}</span>
          </div>
          <div className={styles.shortcutActions}>
            <button type="button" className="secondary-btn" disabled={locked} onClick={() => editRule(index)}>编辑</button>
            <button type="button" className="ghost-btn" disabled={locked} onClick={() => void removeRule(index)}>删除</button>
          </div>
        </li>)}
      </ul> : <p className={styles.hint}>暂无快捷键规则。</p>}
      {ruleError&&<p className={styles.error} role="alert">{ruleError}</p>}
    </section>}
    {editing && <ShortcutRuleEditor initial={editing.index===null ? undefined : rules[editing.index]}
      otherRules={rules.filter((_,index) => index !== editing.index)} profiles={profiles} busy={locked} status={status}
      onPreparePad={onPreparePad} onPadCapture={onPadCapture} onClose={() => setEditing(null)}
      onSave={async rule => {
        const next = [...rules];
        if (editing.index === null) next.push(rule);
        else next[editing.index] = rule;
        await onSaveRules(next);
        setEditing(null);
      }}/>}
  </div>;
}

function ShortcutRuleEditor({initial, otherRules, profiles, busy, status, onPreparePad, onPadCapture, onClose, onSave}: {
  initial?: ShortcutRule;
  otherRules: ShortcutRule[];
  profiles: PickerGroup;
  busy: boolean;
  status?: Status;
  onPreparePad: () => Promise<Status>;
  onPadCapture: (active: boolean) => Promise<void>;
  onClose: () => void;
  onSave: (rule: ShortcutRule) => Promise<void>;
}) {
  const [kind, setKind] = useState<ShortcutRule['trigger']['kind']>(initial?.trigger.kind ?? 'keyboard');
  const [key, setKey] = useState<Shortcut|null>(initial?.trigger.kind === 'keyboard' ? initial.trigger.key : null);
  const [pad, setPad] = useState(initial?.trigger.kind === 'gamepad' ? initial.trigger.input : '');
  const [target, setTarget] = useState(initial?.target ?? '');
  const [returnOnRepeat, setReturnOnRepeat] = useState(initial?.return_on_repeat ?? true);
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [padCapturing, setPadCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string|null>(null);
  const changePad = useCallback((input: string) => { setPad(input);setError(null); }, []);
  const mounted = useRef(true);
  const keyboardLease = useRef(false);
  const capture = useRef(onPadCapture);
  capture.current = onPadCapture;

  const releaseKeyboard = () => {
    if (!keyboardLease.current) return;
    keyboardLease.current = false;
    void capture.current(false).catch(() => {});
    void invoke('set_shortcut_capture', {active:false}).catch(() => {});
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; releaseKeyboard(); };
  }, []);
  useEffect(() => {
    if (!recording) return;
    let modifier: Shortcut | undefined;
    const finish = (shortcut:Shortcut) => {
      setKey(shortcut);
      setError(null);
      setRecording(false);
    };
    const keydown = (event:KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') { setRecording(false);setError(null);return; }
      modifier = undefined;
      const result = shortcutFromEvent(event);
      if (result.error) { setError(result.error);return; }
      if (!result.shortcut) return;
      if (shortcutModifier(result.shortcut.key)) { modifier = result.shortcut;setError(null); }
      else finish(result.shortcut);
    };
    const keyup = (event:KeyboardEvent) => {
      if (modifier && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(modifier);
        modifier = undefined;
      }
    };
    const cancel = () => setRecording(false);
    const visibility = () => { if (document.hidden) cancel(); };
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('keyup',keyup,true);
    window.addEventListener('blur',cancel);
    document.addEventListener('visibilitychange',visibility);
    const timer = window.setInterval(() => {
      void Promise.all([invoke('set_shortcut_capture',{active:true}),capture.current(true)]).catch(error => {
        setRecording(false);
        setError(String(error));
      });
    }, 1000);
    return () => {
      window.removeEventListener('keydown',keydown,true);
      window.removeEventListener('keyup',keyup,true);
      window.removeEventListener('blur',cancel);
      document.removeEventListener('visibilitychange',visibility);
      window.clearInterval(timer);
      releaseKeyboard();
    };
  }, [recording]);

  async function recordKeyboard() {
    setStarting(true);
    setError(null);
    keyboardLease.current = true;
    try {
      await invoke('set_shortcut_capture', {active:true});
      if (!mounted.current) { keyboardLease.current = true;releaseKeyboard();return; }
      await capture.current(true);
      if (mounted.current && document.hasFocus() && !document.hidden) setRecording(true);
      else { keyboardLease.current = true;releaseKeyboard(); }
    } catch (error) {
      keyboardLease.current = true;
      releaseKeyboard();
      if (mounted.current) setError(String(error));
    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  const locked = busy || starting || recording || padCapturing || saving;
  const trigger: ShortcutRule['trigger'] | null = kind === 'keyboard'
    ? key && {kind,key} : pad ? {kind,input:pad} : null;
  const canSave = !!trigger && profiles.options.some(profile => profile.value === target);
  async function save() {
    if (locked || !canSave || !trigger) return;
    const failure = trigger.kind === 'gamepad' ? validatePadShortcut(trigger.input) : null;
    if (failure) { setError(failure);return; }
    const identity = shortcutTriggerIdentity(trigger);
    if (trigger.kind === 'keyboard' && Object.values(readStudioKeys()).some(key => studioKeyId(key) === identity)) {
      setError('快捷键已被占用'); return;
    }
    if (otherRules.some(rule => shortcutTriggerIdentity(rule.trigger) === identity)) {
      setError(trigger.kind === 'keyboard' ? '同一个键盘快捷键只能用于一条切换规则' : '同一个手柄快捷键只能用于一条切换规则');
      return;
    }
    setSaving(true);
    setError(null);
    try { await onSave({trigger,target,return_on_repeat:returnOnRepeat}); }
    catch (error) { if (mounted.current) setError(String(error)); }
    finally { if (mounted.current) setSaving(false); }
  }

  return <Dialog title={initial ? '编辑切换规则' : '添加切换规则'} error={error??undefined}
    onClose={() => { if (!saving) onClose(); }} onSubmit={() => void save()}
    actions={<>
      <button type="button" className="secondary-btn" disabled={saving} onClick={onClose}>取消</button>
      <button type="submit" className="primary-btn" disabled={locked || !canSave}>保存</button>
    </>}>
    <div className={styles.ruleEditor}>
      <div className={styles.field}>
        <span>触发条件</span>
        <SegmentedControl value={kind} aria-label="触发条件">
          <button type="button" aria-pressed={kind==='keyboard'} disabled={locked}
            onClick={() => { setKind('keyboard');setError(null); }}>键盘快捷键</button>
          <button type="button" aria-pressed={kind==='gamepad'} disabled={locked}
            onClick={() => { setKind('gamepad');setError(null); }}>手柄快捷键</button>
        </SegmentedControl>
      </div>
      {kind === 'keyboard' ? <section className={styles.card}>
        <div className={styles.heading}><h5>键盘快捷键</h5>
          {key ? <kbd translate="no">{shortcutLabel(key)}</kbd> : <span>未绑定</span>}
        </div>
        <p className={styles.hint}>可选择单键，或录入单键和 Ctrl、Alt、Shift 组合键。</p>
        <OptionPicker label="选择键盘按键" placeholder="选择键盘按键" value={key?.key ?? null} groups={keyChoices} disabled={locked}
          onChange={next => { setError(null);setKey({key:next,ctrl:false,alt:false,shift:false}); }}/>
        <div className={styles.shortcutActions}>
          <button type="button" className="secondary-btn" aria-label="录入切换快捷键" disabled={locked}
            onClick={() => void recordKeyboard()}>{starting ? '正在准备…' : recording ? '请按下快捷键…' : '录入快捷键'}</button>
          {recording && <button type="button" className="ghost-btn" onClick={() => { setRecording(false);setError(null); }}>取消录入</button>}
        </div>
        {recording && <p className={styles.hint} role="status">请按单键或组合键。Esc 取消录入，录入期间暂停游戏输出和自动切换。</p>}
      </section> : <PadShortcutSettings input={pad} status={status} busy={busy||saving}
        onChange={changePad} onPrepare={onPreparePad} onCapture={onPadCapture} onRecordingChange={setPadCapturing}/>}
      <label className={styles.field}>
        <span>目标配置</span>
        <select
          aria-label="快捷键目标配置"
          value={target}
          disabled={locked}
          onChange={event => { setTarget(event.currentTarget.value); setError(null); }}
        >
          <option value="">选择配置</option>
          {profiles.options.map(option => (
            <option key={option.value} value={option.value} translate="no">
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <Toggle label="再次触发时返回" value={returnOnRepeat} onChange={setReturnOnRepeat} disabled={locked}
        help="开启后，再按一次同一个快捷键就能切回原来的配置。"/>
    </div>
  </Dialog>;
}
