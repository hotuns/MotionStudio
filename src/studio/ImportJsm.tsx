import {useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {Entry, JsmFile, JsmReport, LibraryGame} from '../types';
import {importDestination, newGameValue} from '../game-library';
import {GameDestination} from './GameGroups';
import {Dialog} from './Controls';
import {pickImportFile} from '../import-file';
import {t} from '../i18n';
import styles from './ImportJsm.module.css';

const statusNames = {converted:'已转换', approximate:'需要核验', skipped:'未迁移', ignored:'程序设置', overridden:'已覆盖', included:'已展开'};

export function ImportJsm({onClose, onImported, games, initialGame}: {onClose: () => void; onImported: (entry: Entry) => Promise<void>; games:LibraryGame[]; initialGame:string}) {
  const [game,setGame] = useState(initialGame);
  const [gameName,setGameName] = useState('');
  const [files, setFiles] = useState<JsmFile[]>(() => [{name:t('手柄配置.txt'), text:''}]);
  const [selected, setSelected] = useState(0);
  const [name, setName] = useState('');
  const [encoding, setEncoding] = useState('');
  const [report, setReport] = useState<JsmReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('review');
  const legacy = /\.toml$/i.test(files[0].name);
  const ready = !!report && report.converted + report.approximate > 0;
  const file = files[selected];
  const clearReport = () => { setReport(null); setError(''); };

  async function choose(kind: 'main' | 'related') {
    setBusy(true);
    try {
      const picked = await pickImportFile(kind === 'main' ? 'jsm' : 'jsm-related');
      if (!picked) return;
      clearReport();
      const next = {name: picked.name, text: picked.text};
      if (kind === 'main') {
        setFiles([next, ...(/\.toml$/i.test(picked.name) ? [] : files.slice(1))]);
        setSelected(0);
        setEncoding(picked.encoding);
      } else {
        setFiles([...files, next]);
        setSelected(files.length);
      }
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    setBusy(true);
    clearReport();
    try {
      const result = await invoke<JsmReport>('preview_jsm', {files});
      setReport(result);
      setName(result.profile.name);
      setFilter(result.approximate + result.skipped ? 'review' : 'all');
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!ready || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const entry = await invoke<Entry>('import_jsm', {files, name:name.trim(), ...importDestination(game,gameName)});
      await onImported(entry);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  const lines = report?.lines.filter(line => filter === 'all'
    || (filter === 'review' && ['approximate', 'skipped'].includes(line.status)) || filter === line.status) ?? [];
  return <Dialog title="导入文本配置" onClose={onClose} error={error}
    onSubmit={() => { if (!busy) void (report ? create() : preview()); }}
    description="导入 JSM 等文本配置或直接粘贴映射命令，预览转换结果后再保存成新配置。"
    actions={<>
      <button type="button" className="secondary-btn" onClick={onClose}>取消导入</button>
      {report
        ? <button type="submit" className="primary-btn" disabled={busy || !ready || !name.trim() || (game===newGameValue && !gameName.trim())}>创建新配置</button>
        : <button type="submit" className="primary-btn" disabled={busy || !files[0].text.trim()}>预览转换</button>}
    </>}>
    {!report ? <>
      <div className={styles.tools}>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => void choose('main')}>选择主文件</button>
        {!legacy && <button type="button" className="secondary-btn" disabled={busy || files.length >= 16}
          onClick={() => void choose('related')}>添加关联文件</button>}
      </div>
      {legacy ? <p><strong translate="no">{files[0].name}</strong><br/>旧版配置及内含的关联文件会一起转换。</p> : <>
        {files.length > 1 && <div className={styles.tabs} role="group" aria-label="待转换文件">
          {files.map((file, i) => <button key={i} type="button" className="secondary-btn" aria-pressed={i === selected}
            disabled={busy} onClick={() => setSelected(i)}>
            {i === 0 && <span>主文件 · </span>}<span translate="no">{file.name}</span>
          </button>)}
          {selected > 0 && <button type="button" className="ghost-btn" disabled={busy} onClick={() => {
            setFiles(files.filter((_, i) => i !== selected));
            setSelected(selected - 1);
          }}>移除关联文件</button>}
        </div>}
        <label className={styles.field}>配置文本
          <textarea aria-label="配置文本" rows={12} spellCheck={false} value={file.text} disabled={busy}
            placeholder={'TRIGGER_THRESHOLD = 0.25\nZR_MODE = NO_SKIP\nZR = RMOUSE\nZRF = LMOUSE'}
            onChange={event => setFiles(files.map((file, i) => i === selected ? {...file, text:event.target.value} : file))}/>
        </label>
        <p>支持 TXT、CFG 等文本配置。主文件引用其他配置时，请一并添加。</p>
      </>}
    </> : <>
      <div className={styles.source}><strong translate="no">{files[0].name}</strong><span>{encoding}</span>
        <button type="button" className="ghost-btn" disabled={busy} onClick={clearReport}>修改原文</button></div>
      <label className={styles.field}>新配置名称<input autoFocus aria-label="导入后的配置名称" maxLength={100}
        value={name} disabled={busy} onChange={event => setName(event.target.value)}/></label>
      <GameDestination games={games} value={game} onChange={setGame} allowNew newName={gameName} onNewName={setGameName} disabled={busy}/>
      <div className={styles.stats}><span><strong>{report.converted}</strong> 已转换</span>
        <span><strong>{report.approximate}</strong> 需要核验</span><span><strong>{report.skipped}</strong> 未迁移</span></div>
      <p>{report.profile.actions.length} 个动作 · 体感{report.profile.gyro.enabled?'已配置':'关闭'} · {report.profile.virtual_gamepad==='none'?'键鼠输出':report.profile.virtual_gamepad==='xbox_360'?'虚拟 Xbox 360':'虚拟 DualShock 4'}</p>
      {report.warnings.map((warning, i) => <p className="studio-note" key={i}>{warning}</p>)}
      <label className={styles.field}>逐行报告<select aria-label="筛选转换报告" value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="review">需要处理或核验</option><option value="all">全部命令</option>
        <option value="converted">已转换</option><option value="skipped">未迁移</option>
        <option value="included">已展开</option><option value="ignored">程序设置</option><option value="overridden">已被覆盖</option>
      </select></label>
      <div className={styles.report} aria-label="配置转换报告">{lines.map((line, index) => <article key={index} data-status={line.status}>
        <div><strong><span translate="no">{line.file}</span>{' · '}{'第 '+line.line+' 行'}</strong><span>{statusNames[line.status]}</span></div>
        <code translate="no">{line.source}</code><p>{line.message}</p>
      </article>)}{!lines.length && <p>没有此类项目。</p>}</div>
    </>}
  </Dialog>;
}
