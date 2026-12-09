import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {t} from '../i18n';
import type {CommunityProfile} from '../profile-sharing';
import {communityProfilesEnabled} from '../profile-sharing';
import {CommunityProfiles} from './CommunityProfiles';
import {Dialog, gamepadNames} from './Controls';
import {StudioIcon} from './StudioIcon';
import type {GamepadTarget, LibraryGame} from '../types';
import {gameOf, groupProfiles} from '../game-library';
import styles from './CurrentProfilePicker.module.css';

export type PickerProfileItem = {
  id: string;
  name: string;
  virtual_gamepad: GamepadTarget;
  gyroEnabled: boolean;
  unboundCount: number;
};

type QuickDialog = 'rename' | 'duplicate' | 'community' | null;

export function CurrentProfilePicker({
  profiles,
  games,
  value,
  activeId,
  disabled,
  onSelect,
  onChooseCommunity,
  onCreate,
  onOpenLibrary,
  onRenameCurrent,
  onDuplicateCurrent,
  onCopyCurrentCode,
}: {
  profiles: PickerProfileItem[];
  games: LibraryGame[];
  value: string;
  activeId?: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  onChooseCommunity: (profile: CommunityProfile, gameId: string) => void;
  onCreate: (gameId: string) => void;
  onOpenLibrary?: () => void;
  onRenameCurrent?: (name: string) => void;
  onDuplicateCurrent?: (name: string) => Promise<void> | void;
  onCopyCurrentCode?: () => void;
}) {
  const [openMenu, setOpenMenu] = useState<'list' | 'actions' | null>(null);
  const [dialog, setDialog] = useState<QuickDialog>(null);
  const [query, setQuery] = useState('');
  const [draftName, setDraftName] = useState('');
  const [dialogError, setDialogError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const valueId = useId();

  const currentProfile = profiles.find(profile => profile.id === value);
  const currentGame = gameOf(games, value);
  const name = currentProfile?.name ?? t('选择配置');
  const shown = currentGame ? `${currentGame.name} / ${name}` : name;
  const isCurrentRunning = !!value && activeId === value;

  useEffect(() => {
    if (!openMenu) return;
    if (openMenu === 'list') {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenMenu(null);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const byGame = useMemo(() => groupProfiles(profiles, games), [profiles, games]);
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order = ['', ...games.map(game => game.id)];
    const result: {id: string; label?: string; localizeLabel?: boolean; items: PickerProfileItem[]}[] = [];
    for (const id of order) {
      const gameName = id ? games.find(g => g.id === id)?.name : t('桌面');
      const list = (byGame.get(id) ?? []).filter(item => {
        if (!q) return true;
        return item.name.toLowerCase().includes(q) || (gameName?.toLowerCase().includes(q) ?? false);
      });
      if (!list.length) continue;
      result.push({
        id,
        label: id ? gameName : '桌面',
        localizeLabel: !id,
        items: list,
      });
    }
    return result;
  }, [byGame, games, query]);

  const destination = currentGame?.id ?? '';

  function openQuickDialog(kind: 'rename' | 'duplicate') {
    setOpenMenu(null);
    setDialogError('');
    setDraftName(
      kind === 'rename'
        ? currentProfile?.name ?? ''
        : `${(currentProfile?.name ?? '').slice(0, 87)} · ${t('副本')}`,
    );
    setDialog(kind);
  }

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label="当前配置"
        aria-describedby={valueId}
        aria-haspopup="menu"
        aria-expanded={openMenu === 'list'}
        disabled={disabled}
        onClick={() => {
          setQuery('');
          setOpenMenu(current => (current === 'list' ? null : 'list'));
        }}
      >
        {isCurrentRunning && <span className={styles.liveDot} aria-hidden="true" />}
        <span id={valueId} className={styles.triggerLabel} title={shown} translate="no">
          {shown}
        </span>
        <span className={styles.caret} aria-hidden="true">▾</span>
      </button>

      {currentProfile && (onRenameCurrent || onDuplicateCurrent || onCopyCurrentCode) && (
        <button
          type="button"
          className={styles.moreBtn}
          aria-label="当前配置快捷操作"
          aria-haspopup="menu"
          aria-expanded={openMenu === 'actions'}
          title={t('当前配置快捷操作')}
          disabled={disabled}
          onClick={() => setOpenMenu(current => (current === 'actions' ? null : 'actions'))}
        >
          <StudioIcon name="more" size={15} />
        </button>
      )}

      {openMenu === 'list' && (
        <div className={styles.popover} role="dialog" aria-label="切换配置">
          <div className={styles.searchRow}>
            <StudioIcon name="search" size={14} />
            <input
              ref={searchRef}
              type="search"
              aria-label="搜索配置名称"
              placeholder={t('搜索配置或游戏…')}
              value={query}
              onChange={event => setQuery(event.currentTarget.value)}
            />
          </div>

          <div className={styles.list}>
            {sections.length > 0 ? (
              sections.map(section => (
                <div key={section.id || '__ungrouped'} className={styles.group}>
                  {section.label && (
                    <div
                      className={styles.groupLabel}
                      translate={section.localizeLabel ? undefined : 'no'}
                    >
                      {section.localizeLabel ? t(section.label) : section.label}
                    </div>
                  )}
                  {section.items.map(item => {
                    const selected = item.id === value;
                    const running = item.id === activeId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={styles.item}
                        data-selected={selected || undefined}
                        disabled={disabled}
                        onClick={() => {
                          setOpenMenu(null);
                          onSelect(item.id);
                        }}
                      >
                        <div className={styles.itemMain}>
                          <span className={styles.itemName} translate="no">{item.name}</span>
                          <div className={styles.itemBadges}>
                            {running && <span className={styles.runningBadge}>运行中</span>}
                            {selected && !running && <span className={styles.currentBadge}>当前</span>}
                            {item.unboundCount > 0 && (
                              <span className={styles.pendingBadge}>
                                {t('{0} 待绑').replace('{0}', String(item.unboundCount))}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className={styles.itemMeta}>
                          <span>{t(gamepadNames[item.virtual_gamepad])}</span>
                          {item.gyroEnabled && <span>· {t('体感')}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            ) : (
              <p className={styles.empty}>
                {profiles.length ? '没有匹配的配置。' : '还没有配置，点下方新建一份吧。'}
              </p>
            )}
          </div>

          <div className={styles.popoverFoot}>
            <button
              type="button"
              className="primary-btn"
              disabled={disabled}
              onClick={() => {
                setOpenMenu(null);
                onCreate(destination);
              }}
            >
              ＋ 新建配置
            </button>
            <div className={styles.footRight}>
              {communityProfilesEnabled && (
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={disabled}
                  onClick={() => {
                    setOpenMenu(null);
                    setDialog('community');
                  }}
                >
                  社区配置
                </button>
              )}
              {onOpenLibrary && (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenLibrary();
                  }}
                >
                  管理配置库
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {openMenu === 'actions' && (
        <div className={styles.quickMenu} role="menu" aria-label="当前配置快捷操作">
          {onRenameCurrent && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => openQuickDialog('rename')}>
              重命名当前配置
            </button>
          )}
          {onDuplicateCurrent && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => openQuickDialog('duplicate')}>
              另存为副本
            </button>
          )}
          {onCopyCurrentCode && (
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpenMenu(null);
                onCopyCurrentCode();
              }}
            >
              复制配置码
            </button>
          )}
          <div className={styles.menuDivider} />
          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={() => {
              setOpenMenu(null);
              onCreate(destination);
            }}
          >
            新建配置
          </button>
          {onOpenLibrary && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpenMenu(null);
                onOpenLibrary();
              }}
            >
              管理配置库
            </button>
          )}
        </div>
      )}

      {dialog === 'community' &&
        createPortal(
          <Dialog
            title="社区配置"
            className={styles.dialog}
            onClose={() => setDialog(null)}
            actions={
              <button type="button" className="secondary-btn" onClick={() => setDialog(null)}>
                关闭
              </button>
            }
          >
            <CommunityProfiles
              embedded
              blocked={disabled}
              onChoose={profile => {
                setDialog(null);
                onChooseCommunity(profile, destination);
              }}
            />
          </Dialog>,
          document.body,
        )}

      {(dialog === 'rename' || dialog === 'duplicate') &&
        createPortal(
          <Dialog
            title={dialog === 'rename' ? '重命名当前配置' : '另存为副本'}
            error={dialogError}
            onClose={() => setDialog(null)}
            onSubmit={async () => {
              const trimmed = draftName.trim();
              if (!trimmed) return;
              try {
                if (dialog === 'rename') {
                  onRenameCurrent?.(trimmed);
                } else {
                  await onDuplicateCurrent?.(trimmed);
                }
                setDialog(null);
              } catch (err) {
                setDialogError(String(err));
              }
            }}
            actions={
              <>
                <button type="button" className="secondary-btn" onClick={() => setDialog(null)}>
                  取消
                </button>
                <button type="submit" className="primary-btn" disabled={disabled || !draftName.trim()}>
                  {dialog === 'rename' ? '确定重命名' : '创建副本'}
                </button>
              </>
            }
          >
            <label className={styles.renameField}>
              <span>配置名称</span>
              <input
                autoFocus
                required
                maxLength={100}
                value={draftName}
                onChange={event => setDraftName(event.currentTarget.value)}
              />
            </label>
          </Dialog>,
          document.body,
        )}
    </div>
  );
}
