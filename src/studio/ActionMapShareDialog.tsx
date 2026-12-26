import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {t, useLanguage} from '../i18n';
import type {Profile} from '../types';
import {
  actionMapImageUrl,
  buildActionMapSvg,
  renderActionMapPng,
  type ActionMapCardLayout,
  type ActionMapCardOptions,
} from './action-map-card';
import {Dialog, Toggle} from './Controls';
import {SegmentedControl} from './SegmentedControl';
import styles from './ActionMapShareDialog.module.css';

export type ActionMapShareDialogProps = {
  profile: Profile;
  layerId: string;
  initialLayout: ActionMapCardLayout;
  split?: boolean;
  onClose: () => void;
};

type Preferences = Required<Pick<ActionMapCardOptions, 'style' | 'scope' | 'layout' | 'theme' | 'showOutputs'>>;
const preferenceKey = 'motion-studio.share-map.v1';

function preferences(initialLayout: ActionMapCardLayout): Preferences {
  const defaults: Preferences = {style:'guide', scope:'current', layout:initialLayout,
    theme:document.documentElement.dataset.theme === 'light' ? 'light' : 'dark', showOutputs:false};
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}');
    if (saved.style === 'controller') defaults.style = saved.style;
    if (saved.scope === 'all') defaults.scope = saved.scope;
    if (initialLayout !== 'steam' && (saved.layout === 'xbox' || saved.layout === 'ps')) defaults.layout = saved.layout;
    if (saved.theme === 'light' || saved.theme === 'dark') defaults.theme = saved.theme;
    defaults.showOutputs = saved.showOutputs === true;
  } catch { /* The dialog also works with unavailable or stale browser storage. */ }
  return defaults;
}

function Choice<T extends string>({label, value, items, onChange}: {
  label: string; value: T; items: [T,string][]; onChange: (next:T) => void;
}) {
  return <div className={styles.setting}>
    <span>{label}</span>
    <SegmentedControl compact value={value} aria-label={t(label)}>
      {items.map(([key,name]) => <button key={key} type="button" aria-pressed={value === key}
        onClick={() => onChange(key)}>{name}</button>)}
    </SegmentedControl>
  </div>;
}

export function ActionMapShareDialog({
  profile, layerId, initialLayout, split = false, onClose,
}: ActionMapShareDialogProps) {
  const language = useLanguage();
  const [options,setOptions] = useState(() => preferences(initialLayout));
  const {style,scope,layout,theme,showOutputs} = options;
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [zoom,setZoom] = useState(100);
  const frame = useRef<HTMLDivElement>(null);
  const svg = useMemo(() => buildActionMapSvg(profile, {...options, layerId, split}),
    [profile, options, layerId, split, language]);
  const preview = useMemo(() => actionMapImageUrl(svg), [svg]);
  const [failedPreview, setFailedPreview] = useState<string>();
  const failed = failedPreview === preview;
  const current = profile.layers?.find(layer => layer.id === layerId);
  useLayoutEffect(() => { frame.current?.scrollTo(0,0); }, [style,scope]);

  function update(patch: Partial<Preferences>) {
    const next = {...options,...patch};
    setOptions(next);
    setError('');
    setStatus('');
    try {
      // Editing an SC2 card must not overwrite the user's other gamepad layout.
      const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}');
      const layout = initialLayout === 'steam' || next.layout === 'steam' ? saved?.layout : next.layout;
      localStorage.setItem(preferenceKey,JSON.stringify({...next,layout}));
    } catch { /* Session only. */ }
  }

  async function handleCopy() {
    if (busy) return;
    setBusy('copy');
    setError('');
    setStatus('');
    try {
      const png = await renderActionMapPng(svg, 2);
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error(t('当前环境不支持直接复制图片，请点击「保存 PNG 图片」。'));
      }
      await navigator.clipboard.write([new ClipboardItem({'image/png': png})]);
      setStatus(t('已复制高清图片到剪贴板'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  }

  async function handleDownload() {
    if (busy) return;
    setBusy('download');
    setError('');
    setStatus('');
    try {
      const safeName = (profile.name || 'motion-studio').replace(/[<>:"/\\|?*]/g, '-');
      const filename = [safeName, t(style === 'guide' ? '动作速查图' : '手柄分布图')].join('-') + '.png';
      if (isTauri()) {
        const png = await renderActionMapPng(svg, 2);
        const saved = await invoke<boolean>('save_action_map_png', {
          filename, png: Array.from(new Uint8Array(await png.arrayBuffer())),
        });
        if (saved) setStatus(t('已导出 PNG 图片'));
        return;
      }
      const browser = window as Window & {showSaveFilePicker?: (options: {
        suggestedName: string; types: {description: string; accept: Record<string,string[]>}[];
      }) => Promise<{createWritable(): Promise<FileSystemWritableFileStream>}>};
      if (browser.showSaveFilePicker) {
        const handle = await browser.showSaveFilePicker({suggestedName: filename,
          types: [{description:'PNG',accept:{'image/png':['.png']}}]});
        const png = await renderActionMapPng(svg, 2);
        const stream = await handle.createWritable();
        await stream.write(png);
        await stream.close();
        setStatus(t('已导出 PNG 图片'));
        return;
      }
      const png = await renderActionMapPng(svg, 2);
      const url = URL.createObjectURL(png);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setStatus(t('已导出 PNG 图片'));
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog title="分享键位图" className={styles.dialog} onClose={onClose}
      actions={
        <>
          {status && <span className={styles.statusText} role="status">{status}</span>}
          <button type="button" className="secondary-btn" disabled={!!busy || failed} onClick={handleDownload}>
            {busy === 'download' ? '正在生成…' : '保存 PNG 图片'}
          </button>
          <button type="button" className="primary-btn" disabled={!!busy || failed} onClick={handleCopy}>
            {busy === 'copy' ? '正在复制…' : '复制图片'}
          </button>
        </>
      }
    >
      <div className={styles.workspace}>
        <div className={styles.stage}>
          <div className={styles.previewFrame} ref={frame}>
            <img src={preview} alt="手柄动作分布图预览" hidden={failed} draggable={false}
              onLoad={() => setFailedPreview(undefined)} onError={() => setFailedPreview(preview)}
              className={styles.previewImg} style={{width:zoom+'%'}}/>
          </div>
          <div className={styles.zoom} role="group" aria-label="预览缩放">
            <button type="button" aria-label="缩小预览" disabled={zoom <= 50} onClick={() => setZoom(zoom-25)}>−</button>
            <button type="button" aria-label="适应宽度" title="适应宽度" onClick={() => setZoom(100)}>{zoom}%</button>
            <button type="button" aria-label="放大预览" disabled={zoom >= 200} onClick={() => setZoom(zoom+25)}>+</button>
          </div>
        </div>
        <fieldset disabled={!!busy} className={styles.controls}>
          <Choice label="图片样式" value={style} items={[["guide","动作速查图"],["controller","手柄分布图"]]}
            onChange={style => update({style})}/>
          <Choice label="手柄布局" value={layout} items={[["xbox","Xbox"],["ps","PlayStation"],["steam","SC2"]]}
            onChange={layout => update({layout})}/>
          <Choice label="图片主题" value={theme} items={[["light","浅色"],["dark","深色"]]}
            onChange={theme => update({theme})}/>
          {!!profile.layers?.length && <div className={styles.layers}>
            <Choice label="配置层" value={scope} items={[["current","当前层"],["all","全部层"]]}
              onChange={scope => update({scope})}/>
            {scope === 'all' ? <small>基础层显示全部键位，其他层只列出变化。</small> :
              <small translate="no">{current?.name || t('基础层')}</small>}
          </div>}
          <Toggle label="显示对应输出键位" value={showOutputs} onChange={showOutputs => update({showOutputs})}/>
          {(error || failed) && <div className={styles.error} role="alert">
            {failed ? t('分布图生成失败，请检查配置内容后重试。') : error}
          </div>}
        </fieldset>
      </div>
    </Dialog>
  );
}
