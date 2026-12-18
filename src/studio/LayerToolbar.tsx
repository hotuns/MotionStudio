import {createPortal} from 'react-dom';
import {LayerSlot} from './LayerSlot';
import {useContext, useMemo, useState, useRef, useLayoutEffect} from 'react';
import type {Profile, ProfileLayer, Status} from '../types';
import {chordParts} from '../types';
import {actionUsers, commandSources, invalidLayer, newLayer} from '../layers';
import {t, useLanguage} from '../i18n';
import {Dialog} from './Controls';
import {LayerPanel, simpleTriggerLabel} from './LayerPanel';
import {changeRows} from './LayerChanges';
import {PadInputCaptureContext, PadInputPicker} from './PadInputPicker';
import {padChoices} from './binding-choices';
import {controllerInputLabel} from './controller-layout';
import {useControllerLayout} from './ControllerLayoutPicker';
import {StudioIcon} from './StudioIcon';
import styles from './LayerToolbar.module.css';

type Props = {
  onBind: (id: string, name: string) => void;
  profile: Profile;
  profileId: string;
  selected: string;
  onSelect: (id: string) => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  blocked: boolean;
  status?: Status;
  onlyChanges?: boolean;
  onToggleOnlyChanges?: () => void;
};

type CreateTriggerMode = 'hold' | 'toggle' | 'action';

const namePresets = ['开镜层', '快捷菜单', '载具模式'] as const;

export function LayerToolbar(props: Props) {
  const {profile, profileId, selected, onSelect, onBind, blocked, status, onlyChanges, onToggleOnlyChanges} = props;
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const language = useLanguage();
  const capture = useContext(PadInputCaptureContext);
  const recording = !!capture?.recording;
  const device = capture?.device ?? status?.device;
  const split = capture?.split ?? ((status?.device?.touchpads ?? 0) >= 2);
  const layout = useControllerLayout(device);
  const inputLabel = useMemo(
    () => (value: string) => chordParts(value).map(k => controllerInputLabel(k, layout, split, device)).join(' + '),
    [layout, split, language, device],
  );
  const layers = profile.layers ?? [];
  const counts = useMemo(() => layers.map(l => changeRows(profile, l, inputLabel).length), [profile, layers, inputLabel]);
  const active = status?.profile_id === profileId && status.emitting;
  const activeNames = active ? (status.active_layers ?? []) : [];
  const editingIndex = layers.findIndex(l => l.id === selected);
  const editingLayer = editingIndex >= 0 ? layers[editingIndex] : undefined;
  const editingSources = editingLayer ? commandSources(profile, editingLayer.id) : [];

  function triggerSummary(layer: ProfileLayer) {
    if (layer.input) {
      const mode = layer.activation_mode === 'toggle' ? t('按一下切换') : t('按住启用');
      return `${mode} · ${simpleTriggerLabel(layer, layout, split, device)}`;
    }
    const sources = commandSources(profile, layer.id);
    if (sources.length) {
      return t('动作触发 · {0}').replace('{0}', sources.map(s => s.name || inputLabel(s.input)).join(' / '));
    }
    return t('尚未设置触发按键');
  }

  const disabled = blocked || recording;

  const slot = useContext(LayerSlot);
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [open,setOpen] = useState(false);
  useLayoutEffect(() => {
    const dialog = menu.current;
    const button = anchor.current;
    if (!open || !dialog || !button) return;
    const position = () => {
      const box = button.getBoundingClientRect();
      dialog.style.left = Math.max(8, Math.min(box.left, window.innerWidth-dialog.offsetWidth-8))+'px';
      dialog.style.top = box.bottom+6+'px';
    };
    dialog.showModal();
    position();
    dialog.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    const observer = new ResizeObserver(position);
    observer.observe(button.closest('header') ?? button);
    window.addEventListener('resize',position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize',position);
      dialog.close();
      if (button.isConnected) button.focus({preventScroll:true});
    };
  },[open,slot]);

  function choose(id:string) {
    setOpen(false);
    onSelect(id);
  }

  return (
    <>
      {slot && createPortal(<div className={styles.layerWrap} data-layer-selector>
        <span aria-hidden="true">/</span>
        <button ref={anchor} type="button" className={styles.trigger} data-custom={!!editingLayer}
          aria-haspopup="dialog" aria-expanded={open} title={t('配置层切换')+' · '+(editingLayer?.name || t('基础层'))}
          disabled={disabled} onClick={()=>setOpen(true)}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 7l8-4 8 4-8 4zM2 11l8 4 8-4"/>
          </svg>
          <span translate="no">{editingLayer?.name || t('基础层')}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none"/></svg>
        </button>
        {open && <dialog ref={menu} className={styles.menu} aria-label={t('动作层')}
          onCancel={e=>{e.preventDefault();setOpen(false);}}
          onClick={e=>{if(e.target===menu.current)setOpen(false);}}>
          <div data-pad-zone="dialog-body">
            <strong>{t('动作层')}</strong>
            <div className={styles.layerTabs} role="group" aria-label={t('配置层切换')}>
              {[undefined,...layers].map((layer,i)=>{
                const id=layer?.id ?? '';
                const live=layer ? activeNames.includes(layer.name) : active && !activeNames.length;
                return <button type="button" key={id} aria-pressed={id===selected} disabled={disabled} onClick={()=>choose(id)}>
                  <span aria-hidden="true">{id===selected?'✓':''}</span>
                  <span><b translate="no">{layer ? layer.name || t('新配置层') : t('基础层')}</b>
                    {layer && <small>{triggerSummary(layer)}</small>}
                  </span>
                  {live && <span className={styles.liveDot} title={t('运行中')} aria-label={t('运行中')} role="img"/>}
                  {layer && <small title={t('已改 {0} 项').replace('{0}',String(counts[i-1]))}>{counts[i-1]}</small>}
                </button>;
              })}
            </div>
            {layers.length<8 && <button type="button" disabled={disabled} onClick={()=>{setOpen(false);setCreating(true);}}>
              {t('＋ 新建层')}
            </button>}
            <button type="button" disabled={disabled} onClick={()=>{setOpen(false);setManaging(true);}}>
              <StudioIcon name="settings" size={16}/>管理层
            </button>
          </div>
          <div data-pad-hints/>
        </dialog>}
      </div>,slot)}

      {editingLayer && (
        <div className={styles.editingBanner} role="status">
          <div className={styles.bannerInfo}>
            <strong>
              {t('正在编辑「{0}」').replace('{0}', editingLayer.name || t('新配置层'))}
            </strong>
            <span className={styles.bannerMeta}>{triggerSummary(editingLayer)}</span>
            <span className={styles.bannerMeta}>
              {t('已改 {0} 项').replace('{0}', String(counts[editingIndex] ?? 0))}
            </span>
          </div>
          <div className={styles.bannerActions}>
            {onToggleOnlyChanges && (
              <button
                type="button"
                className="secondary-btn"
                aria-pressed={!!onlyChanges}
                disabled={disabled}
                onClick={onToggleOnlyChanges}
              >
                {onlyChanges ? '返回层编辑' : '仅看本层改动'}
              </button>
            )}
            {!editingLayer.input && !editingSources.length && (
              <button
                type="button"
                className="secondary-btn"
                disabled={disabled}
                onClick={() => onBind(editingLayer.id, editingLayer.name)}
              >
                去基础层绑触发键
              </button>
            )}
            <button
              type="button"
              className="secondary-btn"
              disabled={disabled}
              onClick={() => setManaging(true)}
            >
              触发与改动
            </button>
            <button
              type="button"
              className="ghost-btn"
              disabled={disabled}
              onClick={() => onSelect('')}
            >
              返回基础层
            </button>
          </div>
        </div>
      )}

      {creating && (
        <QuickCreateLayerDialog
          {...props}
          split={split}
          layout={layout}
          onClose={() => setCreating(false)}
        />
      )}
      {managing && (
        <LayerManager
          {...props}
          onClose={() => setManaging(false)}
        />
      )}
    </>
  );
}

function QuickCreateLayerDialog({
  profile,
  onBind,
  onSelect,
  onUpdate,
  blocked,
  split,
  layout,
  onClose,
}: Props & {split: boolean; layout: ReturnType<typeof useControllerLayout>; onClose: () => void}) {
  const [name, setName] = useState(t('开镜层'));
  const [mode, setMode] = useState<CreateTriggerMode>('hold');
  const [input, setInput] = useState('left_trigger');
  const recording = !!useContext(PadInputCaptureContext)?.recording;

  const trimmed = name.trim();
  const needsInput = mode !== 'action';
  const ready = !!trimmed && (!needsInput || !!input);

  function create(bindInBase = false) {
    if (!ready || blocked || recording) return;
    const layer = newLayer();
    layer.name = trimmed;
    if (mode === 'hold' || mode === 'toggle') {
      layer.activation_mode = mode;
      layer.input = input;
    }
    onUpdate(profile => {
      (profile.layers ??= []).push(layer);
    });
    if (bindInBase) onBind(layer.id, layer.name);
    else onSelect(layer.id);
    onClose();
  }

  return (
    <Dialog
      title="新建配置层"
      description="配置层会继承基础层，只记录你单独修改的按键和手感参数。"
      onClose={onClose}
      onSubmit={() => create(false)}
      actions={
        <>
          <button type="button" className="secondary-btn" onClick={onClose}>取消</button>
          {mode === 'action' && (
            <button type="button" className="secondary-btn" disabled={!ready || blocked || recording} onClick={() => create(true)}>
              创建并去绑键
            </button>
          )}
          <button type="submit" className="primary-btn" disabled={!ready || blocked || recording}>
            创建并编辑
          </button>
        </>
      }
    >
      <div className={styles.quickCreate}>
        <label className={styles.field}>
          配置层名称
          <input
            autoFocus
            onFocus={e => e.target.select()}
            maxLength={60}
            value={name}
            onChange={e => setName(e.currentTarget.value)}
          />
        </label>
        <div className={styles.presetChips} role="group" aria-label="常用层名称">
          {namePresets.map(preset => (
            <button
              key={preset}
              type="button"
              className="ghost-btn"
              onClick={() => setName(t(preset))}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className={styles.field}>
          <span>如何启用这一层</span>
          <div className={styles.createModes} role="group" aria-label="层启用方式">
            {(
              [
                ['hold', '按住按键启用', '按住指定手柄键时生效，松开立刻回到基础层'],
                ['toggle', '按一下切换开关', '按一次进入该层，再按一次退出'],
                ['action', '通过按键动作控制', '在基础层改键时选「配置层」，可与原按键组合输出'],
              ] as const
            ).map(([value, title, desc]) => (
              <button
                key={value}
                type="button"
                className={styles.createModeCard}
                aria-pressed={mode === value}
                disabled={recording}
                onClick={() => setMode(value)}
              >
                <strong>{title}</strong>
                <small>{desc}</small>
              </button>
            ))}
          </div>
        </div>

        {needsInput && (
          <div className={styles.field}>
            <span>触发按键</span>
            <PadInputPicker
              label="触发按键"
              placeholder="选择或录入手柄按键"
              value={input}
              groups={padChoices(undefined, [], split, layout, profile.actions)}
              disabled={blocked}
              onChange={setInput}
            />
          </div>
        )}
      </div>
    </Dialog>
  );
}

// Keep incomplete triggers, id assignment and restore/delete operations local until Done.
function LayerManager({
  onBind,
  profile,
  profileId,
  selected,
  onSelect,
  onUpdate,
  status,
  blocked,
  onClose,
}: Props & {onClose: () => void}) {
  const [draft, setDraft] = useState(() => structuredClone(profile));
  const [current, setCurrent] = useState(selected);
  const recording = !!useContext(PadInputCaptureContext)?.recording;
  const invalid = draft.layers?.find(layer => invalidLayer(draft, layer));

  function finish(bind = false) {
    if (invalid || blocked || recording) return;
    onUpdate(p => {
      p.layers = draft.layers;
      p.layer_reset_input = draft.layer_reset_input;
      draft.actions.forEach((action, i) => {
        if (action.id && p.actions[i] && actionUsers(draft, action).length) p.actions[i].id = action.id;
      });
    });
    const layer = draft.layers?.find(l => l.id === current);
    if (bind && layer) onBind(layer.id, layer.name);
    else onSelect(current);
    onClose();
  }

  return (
    <Dialog
      title="管理配置层"
      className={styles.dialog}
      onClose={onClose}
      description="选择任意层调整触发条件或查看与基础层的改动对比。"
      actions={
        <>
          {invalid && (
            <button type="button" className="ghost-btn" onClick={() => setCurrent(invalid.id)}>
              请补全层名称和触发条件
            </button>
          )}
          <button type="button" className="secondary-btn" onClick={onClose}>取消</button>
          {current && (
            <button type="button" className="secondary-btn" disabled={!!invalid || blocked || recording} onClick={() => finish(true)}>
              在基础层绑定按键
            </button>
          )}
          <button type="button" className="primary-btn" disabled={!!invalid || blocked || recording} onClick={() => finish()}>
            完成
          </button>
        </>
      }
    >
      <LayerPanel
        profile={draft}
        selected={current}
        onSelect={setCurrent}
        onBind={() => finish(true)}
        onUpdate={change => setDraft(prev => { const next = structuredClone(prev); change(next); return next; })}
        blocked={blocked}
        status={status?.profile_id === profileId ? status : undefined}
      />
    </Dialog>
  );
}
