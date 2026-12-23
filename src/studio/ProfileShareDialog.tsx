import {cloud,extractCode,isCloudCode} from '../cloud-share';
import {parseFilter,type FilterPackage} from './filter-package';
import {useEffect, useState} from 'react';
import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import {invoke} from '@tauri-apps/api/core';
import {gyroInputLabel, inputLabel, outputLabel, type Profile, type LibraryGame} from '../types';
import {pickStudioConfig, readStudioConfig} from '../import-file';
import {GameDestination} from './GameGroups';
import {availableGameName, newGameValue} from '../game-library';
import {
  communityProfilesEnabled, gameCodePrefix, loadCommunityProfile, maxShareCodeLength, resolveCommunityCode,
  type CommunityProfile, type SharedGamePreview, type SharedPreview, type SharedSource,
} from '../profile-sharing';
import {Dialog, gamepadNames} from './Controls';
import styles from './ProfileManager.module.css';
import gameStyles from './GameGroups.module.css';

type Lookup = {path: string} | {code: string} | {kind: 'legacy'; content: string} | {entry: CommunityProfile};
type Result =
  | {kind:'filter';filter:FilterPackage}
  | {kind: 'profile'; source: SharedSource; preview: SharedPreview; entry?: CommunityProfile}
  | {kind: 'game'; code: string; preview: SharedGamePreview};

async function inspect(lookup: Lookup, signal: AbortSignal): Promise<Result> {
  if ('path' in lookup) {
    lookup = await readStudioConfig(lookup.path);
    signal.throwIfAborted();
  }
  if('code' in lookup&&isCloudCode(lookup.code)){
    const data=await cloud<string>('get',{code:lookup.code});
    signal.throwIfAborted();
    if(data.startsWith('{'))return {kind:'filter',filter:parseFilter(JSON.parse(data))};
    if(!data.startsWith('MS1.')&&!data.startsWith(gameCodePrefix))throw Error('分享数据格式无效。');
    lookup={code:data};
  }
  if ('code' in lookup && lookup.code.startsWith(gameCodePrefix)) {
    const preview = await invoke<SharedGamePreview>('preview_shared_game', {code: lookup.code});
    return {kind: 'game', code: lookup.code, preview};
  }
  let source: SharedSource;
  let entry: CommunityProfile | undefined;
  if ('content' in lookup) {
    source = lookup;
  } else if ('entry' in lookup || /^MS-[a-f0-9]{8}$/i.test(lookup.code)) {
    entry = 'entry' in lookup ? lookup.entry : await resolveCommunityCode(lookup.code, signal);
    source = await loadCommunityProfile(entry, signal);
  } else {
    source = {kind: 'code', code: lookup.code};
  }
  signal.throwIfAborted();
  const preview = await invoke<SharedPreview>('preview_shared_profile', {source});
  if (entry && (entry.name !== preview.profile.name || entry.output !== preview.profile.virtual_gamepad)) {
    throw Error('社区配置与目录信息不一致');
  }
  return {kind: 'profile', source, preview, entry};
}

function ProfilePreview({profile}: {profile: Profile}) {
  const {gyro} = profile;
  const output = gyro.output;
  const passthrough = isSensorOutput(output);
  const mode = passthrough ? sensorOutputLabel(output) : gyro.motion.mode === 'steering' ? '姿态控制摇杆' :
    gyro.motion.mode === 'stick_rotation' ? '体感旋转摇杆方向' :
    gyro.output === 'mouse' ? '鼠标瞄准' : '右摇杆瞄准';
  const groups = [{id: '', name: '基础层', actions: profile.actions}, ...(profile.layers ?? [])];
  return <>
    <dl className={styles.shareSummary}>
      <div><dt>输出方式</dt><dd>{gamepadNames[profile.virtual_gamepad]}</dd></div>
      <div><dt>体感控制</dt><dd>{gyro.enabled ? mode : '体感已关闭'}</dd></div>
      {gyro.enabled && <>
        <div><dt>开启方式</dt><dd>{gyro.activation === 'always' ? '始终开启' : <>
          {gyro.activation_mode === 'hold' ? '按住开启' : '按一下切换开关'} · {gyroInputLabel(gyro.activation)}
        </>}</dd></div>
        {gyro.pause_input && (gyro.activation === 'always' || gyro.activation_mode === 'toggle') &&
          <div><dt>按住暂停</dt><dd>{gyroInputLabel(gyro.pause_input)}</dd></div>}
        {!passthrough&&<div><dt>体感灵敏度</dt><dd>{Number(gyro.sensitivity.toFixed(2))}×</dd></div>}
      </>}
    </dl>
    {groups.some(group => group.actions.length > 0) && <details className={styles.shareBindings}>
      <summary>查看动作映射</summary>
      {groups.filter(group => group.actions.length > 0).map(group => <section key={group.id}>
        {groups.length > 1 && <h4 translate={group.id ? 'no' : undefined}>{group.name}</h4>}
        <ul>{group.actions.map((action, index) => <li key={index}>
          <strong translate="no">{action.name}</strong>
          <span>{inputLabel(action.input)} → {outputLabel(action.output)}</span>
        </li>)}</ul>
      </section>)}
    </details>}
  </>;
}

export function ProfileShareDialog({onImportFilter, community, incomingFile, onClaimFile, onClose, onImport, onImportGame, games, initialGame}: {
  onImportFilter?:(filter:FilterPackage)=>Promise<void>;
  community?: CommunityProfile;
  incomingFile?: string;
  onClaimFile: (file: string) => void;
  onClose: () => void;
  onImport: (source: SharedSource, game:string, gameName:string) => Promise<void>;
  onImportGame: (code: string, name: string) => Promise<void>;
  games:LibraryGame[]; initialGame:string;
}) {
  const [target,setTarget] = useState<string|null>(null);
  const [newName,setNewName] = useState<string|null>(null);
  const [code, setCode] = useState('');
  const [lookup, setLookup] = useState<Lookup | null>(community ? {entry: community} : null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!!community);
  const [operation, setOperation] = useState<'file' | 'paste' | 'copy' | 'save' | null>(null);
  const [copied, setCopied] = useState(false);
  const processing = loading || !!operation;
  const suggestedName = result?.kind === 'profile' ? result.preview.game_name ?? result.entry?.game ?? '' : '';
  const suggestedGame = games.find(game=>game.name.toLowerCase() === suggestedName.toLowerCase());
  const game = target ?? (initialGame || suggestedGame?.id || '');
  const gameName = newName ?? (result?.kind === 'game' ? availableGameName(result.preview.name, games) : suggestedName);
  const duplicateGame = result?.kind === 'game' && games.some(item => item.name.trim().toLowerCase() === gameName.trim().toLowerCase());
  const needsName = result?.kind === 'game' || (result?.kind === 'profile' && game === newGameValue);

  useEffect(() => {
    if (!lookup) return;
    const request = new AbortController();
    setLoading(true);
    setError('');
    setCopied(false);
    setResult(null);
    void inspect(lookup, request.signal).then(value => {
      if (!request.signal.aborted) setResult(value);
    }).catch(error => {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [lookup]);

  useEffect(() => {
    if (!incomingFile || community || processing || result || lookup || code.trim()) return;
    onClaimFile(incomingFile);
    beginPreview({path: incomingFile});
  }, [incomingFile, community, processing, result, lookup, code, onClaimFile]);

  function startLookup(value: string) {
    let trimmed:string;
    try{trimmed=extractCode(value)}catch(e){setError(String(e));return}
    if (!isCloudCode(trimmed) && !trimmed.startsWith('MS1.') && !trimmed.startsWith(gameCodePrefix) && !(communityProfilesEnabled && /^MS-[a-f0-9]{8}$/i.test(trimmed))) {
      setError('请输入有效的配置码');
      return;
    }
    beginPreview({code: trimmed});
  }

  function beginPreview(source: Lookup) {
    setLoading(true);
    setTarget(null);
    setNewName(null);
    setLookup(source);
  }

  async function chooseFile() {
    if (processing) return;
    setOperation('file');
    setError('');
    try {
      const source = await pickStudioConfig();
      if (!source) return;
      setCode('');
      beginPreview(source);
    } catch (error) { setError(String(error)); }
    finally { setOperation(null); }
  }

  async function paste() {
    if (processing) return;
    setOperation('paste');
    setError('');
    try {
      const value = await invoke<string>('read_profile_code');
      setCode('');
      startLookup(value);
    } catch (error) { setError(String(error)); }
    finally { setOperation(null); }
  }

  async function submit() {
    if (processing) return;
    if (!result) {
      if (community) {
        setLoading(true);
        setLookup({entry: community});
      } else startLookup(code);
      return;
    }
    if ((needsName && !gameName.trim()) || duplicateGame) return;
    setOperation('save');
    setError('');
    try {
      if(result.kind==='filter'){
        if(!onImportFilter)throw Error('请先安装滤波实验室。');
        await onImportFilter(result.filter);
      }
      else if (result.kind === 'game') await onImportGame(result.code, gameName);
      else await onImport(result.source, game, gameName);
      onClose();
    } catch (error) {
      setError(String(error));
      setOperation(null);
    }
  }

  async function copyShortCode(entry: CommunityProfile) {
    if (processing) return;
    setOperation('copy');
    setError('');
    try {
      await invoke('copy_community_code', {code: entry.code});
      setCopied(true);
    } catch (error) { setError(String(error)); }
    finally { setOperation(null); }
  }

  const close = () => { if (operation !== 'save') onClose(); };
  return <Dialog title={result?.kind==='filter'?'预览滤波器':result?.kind === 'game' ? '预览整组配置' : community || result ? '预览配置' : '导入配置'} onClose={close} onSubmit={() => void submit()} error={error}
    description={result?.kind==='filter'?'仅存入滤波器库，不会启用或修改当前配置。':result ? '导入后可在「游戏与配置」中编辑和启用，不会覆盖现有配置。' :
      community ? undefined : communityProfilesEnabled ? '粘贴朋友发来的单份或整组配置码，也可以直接输社区短码。' : '粘贴分享码、链接或整段分享文案，也可以导入 .msconfig 文件和离线码。'}
    actions={<>
      <button type="button" className="secondary-btn" disabled={operation === 'save'} onClick={close}>取消</button>
      {result && !community && <button type="button" className="secondary-btn" disabled={processing}
        onClick={() => { setLookup(null); setResult(null); setCode(''); setError(''); }}>更换配置</button>}
      {(community || result || !!code.trim()) && <button type="submit" className="primary-btn" disabled={processing || (result?.kind==='filter'&&!onImportFilter) || (needsName && !gameName.trim()) || duplicateGame}>
        {result?.kind==='filter'?'存入滤波器库':result?.kind === 'game' ? '导入整组配置' : result ? '添加到本地' : community ? '重试' : '预览配置'}
      </button>}
    </>}>
    {!community && !result && <div className={styles.codeField}>
      <div className={styles.importActions}>
        <button type="button" className="primary-btn" disabled={processing} onClick={() => void chooseFile()}>选择配置文件</button>
        <button type="button" className="secondary-btn" disabled={processing} onClick={() => void paste()}>粘贴并预览</button>
      </div>
      <details open>
        <summary>输入分享码或离线码</summary>
        <textarea aria-label="配置码" value={code} maxLength={maxShareCodeLength} spellCheck={false}
          placeholder="MS-7K3P-9X2A / MS1.… / MSG1.…" disabled={processing} onChange={event => { setCode(event.target.value); setError(''); }}/>
      </details>
    </div>}
    {lookup && 'path' in lookup && <p className="studio-note" translate="no" style={{overflowWrap:'anywhere'}}>{lookup.path.split(/[\\/]/).pop()}</p>}
    {loading && <p role="status">正在检查配置…</p>}
    {result?.kind === 'game' && <>
      <label className={gameStyles.destination}>导入为新游戏
        <input required maxLength={100} value={gameName} disabled={processing} aria-invalid={duplicateGame}
          onChange={event => {setNewName(event.target.value); setError('');}}/>
      </label>
      {duplicateGame && <p role="alert">已有同名游戏</p>}
      <div className={styles.shareBindings}>
        <h3 className={styles.shareName}>{`包含 ${result.preview.profiles.length} 份配置`}</h3>
        <ul className={styles.sharedGameMembers}>{result.preview.profiles.map((member, index) => <li key={index}>
          <strong translate="no">{member.name}</strong>
          {index === result.preview.default_profile && <span className={styles.profileLibraryActiveBadge}>默认配置</span>}
          <small>{gamepadNames[member.output]} · <span>{`共 ${member.layers} 层`}</span></small>
        </li>)}</ul>
      </div>
      {result.preview.use_game_rules && <p className="studio-note">包含游戏专用切换规则</p>}
    </>}
    {result?.kind === 'profile' && <>
      <h3 className={styles.shareName} translate="no">{result.preview.profile.name}</h3>
      {result.preview.game_name && !result.entry && <p><span>分享者的游戏</span> · <strong translate="no">{result.preview.game_name}</strong></p>}
      <GameDestination games={games} value={game} onChange={setTarget} allowNew newName={gameName} onNewName={setNewName} disabled={processing}/>
      {result.entry && <div className={styles.shareSource}>
        <p translate="no">{result.entry.game} · {result.entry.controller} · {result.entry.author}</p>
        <p translate="no">{result.entry.description}</p>
        {result.entry.notes && <p className="studio-note" translate="no">{result.entry.notes}</p>}
        <button type="button" className="secondary-btn" disabled={processing} onClick={() => void copyShortCode(result.entry!)}>
          复制短码 · {result.entry.code}
        </button>
        {copied && <p role="status">配置码已复制</p>}
      </div>}
      <ProfilePreview profile={result.preview.profile}/>
    </>}
    {result?.kind==='filter'&&<>
      <strong translate="no">{result.filter.name} · v{result.filter.version} · {result.filter.stage}</strong>
      {!onImportFilter&&<p role="alert">请先安装滤波实验室。</p>}
      <pre translate="no" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:280,overflow:'auto'}}>{JSON.stringify(result.filter.params,null,2)}{'\n'}{result.filter.source}</pre>
    </>}
    {result && result.kind!=='filter' && result.preview.custom_filters > 0 && <p className="studio-note">
      这份配置带有自定义滤波脚本。为安全起见，导入后默认关闭，确认无误再手动开启。
    </p>}
  </Dialog>;
}
