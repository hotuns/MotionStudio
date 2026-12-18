import {useContext, useMemo, useState} from 'react';
import type {Profile, ProfileLayer, Status} from '../types';
import {chordParts} from '../types';
import {commandSources, invalidLayer, layerTerms, newLayer} from '../layers';
import {triggerNames} from './BindingFields';
import {t, useLanguage} from '../i18n';
import {PadInputCaptureContext, PadInputPicker} from './PadInputPicker';
import {padChoices} from './binding-choices';
import {controllerInputLabel, type ControllerLayout, type ControllerIdentity} from './controller-layout';
import {useControllerLayout} from './ControllerLayoutPicker';
import {changeRows, LayerChanges, type PatchLayer} from './LayerChanges';
import styles from './LayerToolbar.module.css';

export function hasLegacyLayerConfig(layer: ProfileLayer): boolean {
  const terms = layerTerms(layer);
  return (
    terms.length > 1 ||
    terms.some(term => term.startsWith('action:')) ||
    !!layer.exit_input ||
    layer.disabled_inputs.length > 0
  );
}

export function simpleTriggerLabel(layer: ProfileLayer, layout: ControllerLayout, split: boolean, device?: ControllerIdentity|null): string {
  const raw = layer.input.trim();
  if (!raw) return '';
  if (hasLegacyLayerConfig(layer)) return t('旧版条件（需重设）');
  return controllerInputLabel(raw, layout, split, device);
}

type LayerMode = 'action' | 'hold' | 'toggle';

type Props = {
  profile: Profile;
  selected: string;
  onSelect: (id: string) => void;
  onBind?: (id: string, name: string) => void;
  onUpdate: (change: (profile: Profile) => void) => void;
  blocked: boolean;
  status?: Status;
};

export function LayerPanel({profile, selected, onSelect, onBind, onUpdate, blocked, status}: Props) {
  const layers = profile.layers ?? [];
  const index = layers.findIndex(layer => layer.id === selected);
  const layer = layers[index];
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const capture = useContext(PadInputCaptureContext);
  const device = capture?.device ?? status?.device;
  const split = capture?.split ?? ((status?.device?.touchpads ?? 0) >= 2);
  const layout = useControllerLayout(device);
  const language = useLanguage();
  const recording = !!capture?.recording;

  const inputLabel = useMemo(
    () => (value: string) => chordParts(value).map(k => controllerInputLabel(k, layout, split, device)).join(' + '),
    [layout, split, language, device],
  );
  const changes = useMemo(() => profile.layers?.map(item => changeRows(profile, item, inputLabel)) ?? [], [profile, inputLabel]);

  const patch: PatchLayer = change =>
    onUpdate(next => {
      const item = next.layers?.find(row => row.id === selected);
      if (item) change(item, next);
    });

  const selectLayer = (id: string) => {
    setDeleteId(null);
    onSelect(id);
  };

  const sources = layer ? commandSources(profile, layer.id) : [];
  const legacy = layer ? hasLegacyLayerConfig(layer) : false;
  const currentMode: LayerMode = !layer
    ? 'action'
    : !layer.input.trim()
      ? 'action'
      : layer.activation_mode === 'toggle'
        ? 'toggle'
        : 'hold';

  function switchMode(mode: LayerMode) {
    if (!layer) return;
    patch(item => {
      item.exit_input = null;
      item.disabled_inputs = [];
      item.activation_threshold = undefined;
      item.activation_hysteresis = undefined;
      if (mode === 'action') {
        item.input = '';
      } else {
        item.activation_mode = mode;
        const terms = layerTerms(item).filter(term => !term.startsWith('action:'));
        item.input = terms[0] || 'left_trigger';
      }
    });
  }

  function resetLegacy() {
    if (!layer) return;
    patch(item => {
      item.input = '';
      item.exit_input = null;
      item.disabled_inputs = [];
      item.activation_threshold = undefined;
      item.activation_hysteresis = undefined;
    });
  }

  return (
    <fieldset className={styles.manager} disabled={blocked}>
      <div className={styles.list} role="group" aria-label="管理的配置层">
        {status?.emitting && (
          <p className={styles.running} role="status">
            运行：<strong translate="no">{status.active_layers?.join(' → ') || t('基础层')}</strong>
          </p>
        )}
        <button type="button" disabled={recording} aria-pressed={!layer} onClick={() => selectLayer('')}>
          <strong>基础层</strong>
          <small>查看所有层的修改</small>
        </button>
        {layers.map((item, i) => {
          const itemSources = commandSources(profile, item.id);
          const itemLegacy = hasLegacyLayerConfig(item);
          const invalid = invalidLayer(profile, item) || itemLegacy;
          return (
            <button
              type="button"
              key={item.id}
              disabled={recording}
              aria-pressed={item.id === selected}
              onClick={() => selectLayer(item.id)}
            >
              <span className={styles.layerTitle}>
                <strong translate="no">{item.name || t('新配置层')}</strong>
                <small data-invalid={invalid}>
                  {itemLegacy
                    ? t('需更新')
                    : invalid
                      ? t('待补全')
                      : t('{0} 项修改').replace('{0}', String(changes[i].length))}
                </small>
              </span>
              {itemLegacy ? (
                <small>旧版复杂条件</small>
              ) : item.input.trim() ? (
                <small>
                  {item.activation_mode === 'toggle' ? '按一下切换' : '按住启用'} ·{' '}
                  <span translate="no">{simpleTriggerLabel(item, layout, split, device)}</span>
                </small>
              ) : itemSources.length ? (
                <small>
                  {t('按键控制 · {0}').replace('{0}', itemSources.map(s => s.name || inputLabel(s.input)).join(' / '))}
                </small>
              ) : (
                <small>待绑定触发按键</small>
              )}
            </button>
          );
        })}
        <button
          type="button"
          className="secondary-btn"
          disabled={recording || layers.length >= 8}
          onClick={() => {
            const next = newLayer();
            onUpdate(p => {
              (p.layers ??= []).push(next);
            });
            selectLayer(next.id);
          }}
        >
          ＋ 添加配置层
        </button>
        <p>{layers.length} / 8</p>
      </div>

      <div key={selected} className={styles.editor}>
        {!layer ? (
          <>
            <div className={styles.heading}>
              <h3>全部操作层改动</h3>
              <small>与基础层对比</small>
            </div>
            {!layers.length && (
              <p className={styles.empty}>
                配置层类似 Steam Input 的「操作集层」：叠在基础层之上，只覆写你改动的按键或体感灵敏度（例如按住开镜降敏，松开自动恢复）。
              </p>
            )}
            {layers.map((item, i) => (
              <section key={item.id} className={styles.overview}>
                <div className={styles.heading}>
                  <strong translate="no">{item.name || t('新配置层')}</strong>
                  <button type="button" className="secondary-btn" disabled={recording} onClick={() => selectLayer(item.id)}>
                    管理此层
                  </button>
                </div>
                <LayerChanges rows={changes[i]} />
              </section>
            ))}
            <div className={styles.field}>
              一键返回基础层（可选兜底键）
              <PadInputPicker
                label="一键返回基础层"
                value={profile.layer_reset_input ?? ''}
                clearable
                groups={padChoices(undefined, [], split, layout, profile.actions)}
                onChange={input =>
                  onUpdate(p => {
                    p.layer_reset_input = input || null;
                  })
                }
              />
            </div>
            <p>按下后立即退出所有切换层，回到基础层；该按键原本的功能不受影响。</p>
          </>
        ) : (
          <>
            <div className={styles.fields}>
              <label className={styles.field}>
                配置层名称
                <input
                  autoFocus
                  onFocus={e => e.target.select()}
                  aria-label="配置层名称"
                  value={layer.name}
                  maxLength={60}
                  onChange={event => {
                    const name = event.currentTarget.value;
                    patch(item => {
                      item.name = name;
                    });
                  }}
                />
              </label>
            </div>

            {legacy && (
              <div className={styles.legacyNotice} role="alert">
                <span>
                  此层包含旧版复杂条件（多条件组合 / 动作条件 / 独立退出键等），新版已统一为 Steam Input 风格操作层，不再支持旧条件编辑。
                </span>
                <button type="button" className="secondary-btn" onClick={resetLegacy}>
                  清除旧条件并重设
                </button>
              </div>
            )}

            <section className={styles.triggerCard}>
              <div className={styles.heading}>
                <h3>如何启用此层</h3>
                <small>多个层叠加时，后启用的自动优先</small>
              </div>
              <div className={styles.modeGrid} role="group" aria-label="层启用方式">
                {(
                  [
                    ['action', '通过按键动作控制', '推荐 · 在基础层改键时选「配置层」，支持按住/切换/进入/退出'],
                    ['hold', '按住单键启用', '按住指定手柄键时生效，松开立刻恢复'],
                    ['toggle', '按一下切换', '按一次开启，再按一次关闭'],
                  ] as const
                ).map(([mode, title, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    className={styles.createModeCard}
                    aria-pressed={!legacy && currentMode === mode}
                    disabled={recording}
                    onClick={() => switchMode(mode)}
                  >
                    <strong>{title}</strong>
                    <small>{desc}</small>
                  </button>
                ))}
              </div>

              {!legacy && currentMode === 'action' ? (
                <div className={styles.actionSourcesBox}>
                  {sources.length > 0 ? (
                    <div className={styles.sourceList}>
                      {sources.map((a, i) => (
                        <div key={i} className={styles.sourceRow}>
                          <kbd>{inputLabel(a.input)}</kbd>
                          <span>{t(triggerNames[a.trigger ?? 'down'])}</span>
                          <span aria-hidden="true">→</span>
                          <strong translate="no">{a.name}</strong>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className={styles.hintText}>还没有按键触发此层。点下方按钮去基础层给任意手柄键绑定此层即可。</p>
                  )}
                  {onBind && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={recording || !layer.name.trim()}
                      onClick={() => onBind(layer.id, layer.name)}
                    >
                      去基础层绑定触发键
                    </button>
                  )}
                </div>
              ) : !legacy ? (
                <div className={styles.field}>
                  触发按键
                  <PadInputPicker
                    label="触发按键"
                    placeholder="选择或录入手柄按键"
                    value={layer.input.trim()}
                    groups={padChoices(undefined, [], split, layout, profile.actions)}
                    disabled={blocked}
                    onChange={input =>
                      patch(item => {
                        item.input = input;
                      })
                    }
                  />
                </div>
              ) : null}
            </section>

            <section>
              <div className={styles.heading}>
                <h3>
                  本层修改 <small>{changes[index].length}</small>
                </h3>
                <small>点击「恢复继承」即可还原单项设置</small>
              </div>
              <LayerChanges rows={changes[index]} patch={patch} />
              {Object.hasOwn(layer.settings, 'gamepad_bindings') && <p>此层会整体替换虚拟手柄映射列表。</p>}
            </section>

            <div className={styles.remove}>
              {sources.length ? (
                <small>请先在基础层移除引用此层的按键动作。</small>
              ) : deleteId === layer.id ? (
                <>
                  <span>删除此层及其映射？</span>
                  <button type="button" className="secondary-btn" onClick={() => setDeleteId(null)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="danger-btn"
                    disabled={recording}
                    onClick={() => {
                      onUpdate(p => {
                        p.layers = p.layers?.filter(item => item.id !== selected);
                      });
                      selectLayer('');
                    }}
                  >
                    确认删除
                  </button>
                </>
              ) : (
                <button type="button" className="ghost-btn" disabled={recording} onClick={() => setDeleteId(layer.id)}>
                  删除配置层
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </fieldset>
  );
}
