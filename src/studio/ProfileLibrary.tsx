import {useMemo, useState} from 'react';
import type {Entry, GameEdit, LibraryGame} from '../types';
import {allGamesValue, gameOf, groupProfiles, newGameValue} from '../game-library';
import {isSensorOutput} from '../sensor-passthrough';
import {t} from '../i18n';
import type {CommunityProfile} from '../profile-sharing';
import {communityProfilesEnabled} from '../profile-sharing';
import {CommunityProfiles} from './CommunityProfiles';
import {StudioIcon} from './StudioIcon';
import {Dialog, gamepadNames} from './Controls';
import {GameDestination, GameGroups} from './GameGroups';
import gameStyles from './GameGroups.module.css';
import styles from './ProfileManager.module.css';

type LibraryDialog =
  | {kind: 'renameGame' | 'ungroup'; game: LibraryGame}
  | {kind: 'renameProfile'; entry: Entry}
  | {kind: 'move'; ids: string[]}
  | {kind: 'duplicate'; entry: Entry};

export function ProfileLibrary({
  entries,
  games,
  browse,
  onBrowse,
  onEdit,
  onDuplicate,
  selected,
  activeId,
  blocked,
  dirty,
  view,
  onView,
  onChooseCommunity,
  onContribute,
  onImportCode,
  onCopyCode,
  onCopyGame,
  onOpenProfile,
  onRenameEntry,
  onCreate,
  onImport,
  onImportJsm,
  onExport,
  onDelete,
  onRestore,
  onSwitching,
  onFolder,
}: {
  entries: Entry[];
  games: LibraryGame[];
  browse: string;
  onBrowse: (id: string) => void;
  onEdit: (edit: GameEdit) => Promise<void>;
  onDuplicate: (entry: Entry, name: string) => Promise<void>;
  selected: Entry | null;
  activeId?: string | null;
  blocked: boolean;
  dirty: boolean;
  view: 'local' | 'community';
  onView: (view: 'local' | 'community') => void;
  onChooseCommunity: (entry: CommunityProfile) => void;
  onContribute: () => void;
  onImportCode: () => void;
  onCopyCode: (entry: Entry) => void;
  onCopyGame: (game: LibraryGame) => void;
  onOpenProfile: (entry: Entry) => void;
  onRenameEntry: (entry: Entry, name: string) => Promise<void> | void;
  onCreate: () => void;
  onImport: () => void;
  onImportJsm: () => void;
  onExport: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
  onRestore: (entry: Entry) => void;
  onSwitching: (gameId?: string) => void;
  onFolder: () => void;
}) {
  const [query, setQuery] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [dialog, setDialog] = useState<LibraryDialog | null>(null);
  const [error, setError] = useState('');

  const hasGames = games.length > 0;
  const byGame = useMemo(() => groupProfiles(entries, games), [entries, games]);
  const effectiveBrowse = hasGames ? browse : '';
  const game = hasGames ? games.find(item => item.id === effectiveBrowse) : undefined;
  const members = effectiveBrowse === allGamesValue ? entries : byGame.get(effectiveBrowse) ?? [];
  const rows = members.filter(entry => {
    const name = (entry.id === selected?.id ? selected : entry).profile.name;
    return [name, gameOf(games, entry.id)?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  const chosen = members.filter(entry => checked.includes(entry.id)).map(entry => entry.id);
  const open = (next: LibraryDialog) => {
    setError('');
    setDialog(next);
  };
  function browseGame(id: string) {
    setChecked([]);
    setQuery('');
    setError('');
    onBrowse(id);
  }
  function toggleBulkMode() {
    setBulkMode(current => {
      if (current) setChecked([]);
      return !current;
    });
  }

  return (
    <div className={styles.libraryPage}>
      <div className={styles.libraryToolbar}>
        {communityProfilesEnabled && (
          <div className={styles.libraryViews} role="group" aria-label="配置来源">
            <button type="button" className="secondary-btn" aria-pressed={view === 'local'} onClick={() => onView('local')}>
              本地配置
            </button>
            <button type="button" className="secondary-btn" aria-pressed={view === 'community'} onClick={() => onView('community')}>
              社区配置
            </button>
          </div>
        )}
        <button type="button" className="primary-btn" disabled={blocked} onClick={onCreate}>
          ＋ 新建配置
        </button>
        <button type="button" className="secondary-btn" disabled={blocked} onClick={onImportCode}>
          输入配置码
        </button>
        {view === 'local' && entries.length > 1 && (
          <button
            type="button"
            className="secondary-btn"
            aria-pressed={bulkMode}
            disabled={blocked}
            onClick={toggleBulkMode}
          >
            {bulkMode ? '完成整理' : '批量整理'}
          </button>
        )}
        <details className={styles.fileTools}>
          <summary>
            <StudioIcon name="folder" size={16} />
            <span>导入与文件</span>
          </summary>
          <div
            className={styles.operationMenu}
            onClick={event => {
              if ((event.target as Element).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open');
            }}
          >
            <button type="button" disabled={blocked} onClick={onImport}>
              导入 TOML 配置
            </button>
            <button type="button" disabled={blocked} onClick={onImportJsm}>
              导入文本配置
            </button>
            <button type="button" onClick={onFolder}>
              打开配置文件夹
            </button>
            <button type="button" onClick={() => onSwitching(game?.id ?? '')}>
              自动切换
            </button>
          </div>
        </details>
      </div>

      {communityProfilesEnabled && view === 'community' ? (
        <CommunityProfiles onChoose={onChooseCommunity} onContribute={onContribute} blocked={blocked} />
      ) : (
        <section className={styles.profileCard} aria-label="本地配置">
          <div className={hasGames ? gameStyles.split : styles.singleColumn}>
            {hasGames && <GameGroups games={games} groups={byGame} value={effectiveBrowse} onChange={browseGame} />}
            <div className={styles.profileLibrary}>
              <div className={gameStyles.actions}>
                <h3 translate={game ? 'no' : undefined}>
                  {game?.name ?? (hasGames && effectiveBrowse === allGamesValue ? '全部游戏' : '桌面')}
                </h3>
                {(game || effectiveBrowse !== allGamesValue) && (
                  <button type="button" className="ghost-btn" onClick={() => onSwitching(game?.id ?? '')}>
                    {game
                      ? game.use_game_rules && (game.switching?.cursor_enabled || (game.switching?.shortcut_rules.length ?? 0) > 0)
                        ? '自动切换（已设置）'
                        : '设置自动切换'
                      : '桌面自动切换'}
                  </button>
                )}
                {game && (
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={blocked || !game.profile_ids.length}
                    onClick={() => onCopyGame(game)}
                  >
                    复制整组配置码
                  </button>
                )}
                {game && (
                  <details className={styles.itemTools}>
                    <summary aria-label="游戏操作">
                      <StudioIcon name="more" size={17} />
                    </summary>
                    <div className={styles.operationMenu} onClick={e => e.currentTarget.closest('details')?.removeAttribute('open')}>
                      <button type="button" disabled={blocked} onClick={() => open({kind: 'renameGame', game})}>
                        重命名游戏
                      </button>
                      <button type="button" disabled={blocked} onClick={() => open({kind: 'ungroup', game})}>
                        解散游戏分组
                      </button>
                    </div>
                  </details>
                )}
              </div>

              <label className={styles.profileSearch}>
                <StudioIcon name="search" size={16} />
                <input
                  type="search"
                  aria-label="搜索配置名称"
                  placeholder="搜索配置名称…"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                />
                <span>
                  {rows.length} / {members.length}
                </span>
              </label>

              {bulkMode && rows.length > 0 && (
                <div className={styles.bulkBar}>
                  <label className={gameStyles.check}>
                    <input
                      type="checkbox"
                      disabled={blocked}
                      checked={rows.every(entry => checked.includes(entry.id))}
                      onChange={event =>
                        setChecked(
                          event.target.checked
                            ? [...new Set([...checked, ...rows.map(e => e.id)])]
                            : checked.filter(id => !rows.some(e => e.id === id)),
                        )
                      }
                    />
                    全选
                  </label>
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={blocked || !chosen.length}
                    onClick={() => open({kind: 'move', ids: chosen})}
                  >
                    移至游戏 {chosen.length > 0 && <span>({chosen.length})</span>}
                  </button>
                </div>
              )}

              {error && !dialog && <p role="alert">{error}</p>}

              <ul className={styles.profileLibraryList}>
                {rows.map(entry => {
                  const current = selected?.id === entry.id;
                  const liveEntry = current ? selected : entry;
                  const owner = gameOf(games, entry.id);
                  const name = liveEntry.profile.name;
                  const profile = liveEntry.profile;
                  const actionCount = profile.actions.length;
                  const unboundCount = profile.actions.filter(a => !a.input.trim()).length;
                  const layerCount = profile.layers?.length ?? 0;
                  const gyroTag = profile.gyro.enabled
                    ? isSensorOutput(profile.gyro.output)
                      ? '传感器直通'
                      : '体感开'
                    : null;

                  return (
                    <li
                      className={
                        styles.profileLibraryItem +
                        ' ' +
                        styles.cardRow +
                        (current ? ' ' + styles.profileLibraryItemActive : '')
                      }
                      key={entry.id}
                    >
                      <div className={styles.rowMain}>
                        {bulkMode && (
                          <input
                            type="checkbox"
                            className={styles.rowCheck}
                            aria-label={t('选择配置') + ' ' + name}
                            checked={checked.includes(entry.id)}
                            disabled={blocked}
                            onChange={event =>
                              setChecked(event.target.checked ? [...checked, entry.id] : checked.filter(id => id !== entry.id))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className={styles.rowClickable}
                          disabled={blocked}
                          onClick={() => {
                            if (bulkMode) {
                              setChecked(prev =>
                                prev.includes(entry.id) ? prev.filter(id => id !== entry.id) : [...prev, entry.id],
                              );
                            } else {
                              onOpenProfile(entry);
                            }
                          }}
                        >
                          <div className={styles.rowTitleLine}>
                            <span className={styles.profileNameText} translate="no">
                              {name}
                            </span>
                            {activeId === entry.id && <span className={styles.runningBadge}>运行中</span>}
                            {current && activeId !== entry.id && (
                              <span className={styles.profileLibraryActiveBadge}>当前编辑</span>
                            )}
                            {owner?.default_profile === entry.id && (
                              <span className={styles.subtleBadge}>默认配置</span>
                            )}
                            {hasGames && effectiveBrowse === allGamesValue && (
                              <span className={styles.gameTag} translate={owner ? 'no' : undefined}>
                                {owner ? owner.name : '桌面'}
                              </span>
                            )}
                          </div>
                          <div className={styles.metaChips}>
                            <span className={styles.metaChip}>{t(gamepadNames[profile.virtual_gamepad])}</span>
                            {gyroTag && <span className={styles.metaChip}>{t(gyroTag)}</span>}
                            {actionCount > 0 && (
                              <span className={styles.metaChip}>
                                {t('{0} 个动作').replace('{0}', String(actionCount))}
                              </span>
                            )}
                            {unboundCount > 0 && (
                              <span className={styles.warnChip}>
                                {t('{0} 个待绑').replace('{0}', String(unboundCount))}
                              </span>
                            )}
                            {layerCount > 0 && (
                              <span className={styles.metaChip}>
                                {t('{0} 个层').replace('{0}', String(layerCount))}
                              </span>
                            )}
                          </div>
                        </button>
                      </div>

                      <div className={styles.profileLibraryButtons}>
                        <button
                          type="button"
                          className={current ? 'secondary-btn' : 'primary-btn'}
                          disabled={blocked}
                          onClick={() => onOpenProfile(entry)}
                        >
                          {current ? '继续编辑' : '打开编辑'}
                        </button>
                        <details className={styles.itemTools}>
                          <summary aria-label={'配置操作 ' + name} title="更多操作">
                            <StudioIcon name="more" size={17} />
                          </summary>
                          <div
                            className={styles.operationMenu}
                            onClick={event => {
                              if ((event.target as Element).closest('button'))
                                event.currentTarget.closest('details')?.removeAttribute('open');
                            }}
                          >
                            <button type="button" disabled={blocked} onClick={() => open({kind: 'renameProfile', entry: liveEntry})}>
                              重命名
                            </button>
                            <button type="button" disabled={blocked} onClick={() => open({kind: 'duplicate', entry: liveEntry})}>
                              创建配置副本
                            </button>
                            <button type="button" disabled={blocked} onClick={() => onCopyCode(liveEntry)}>
                              复制配置码
                            </button>
                            <button type="button" disabled={blocked} onClick={() => open({kind: 'move', ids: [entry.id]})}>
                              移至游戏
                            </button>
                            {owner && owner.default_profile !== entry.id && (
                              <button
                                type="button"
                                disabled={blocked}
                                onClick={() =>
                                  void onEdit({kind: 'set_default', id: owner.id, profile_id: entry.id}).catch(e =>
                                    setError(String(e)),
                                  )
                                }
                              >
                                设为默认配置
                              </button>
                            )}
                            <button type="button" disabled={blocked} onClick={() => onExport(entry)}>
                              导出
                            </button>
                            {current && (
                              <button type="button" disabled={blocked || dirty} onClick={() => onRestore(entry)}>
                                恢复上一份保存
                              </button>
                            )}
                            <button
                              type="button"
                              className={styles.deleteAction}
                              disabled={blocked}
                              aria-label={'删除配置 ' + name}
                              onClick={() => onDelete(entry)}
                            >
                              删除
                            </button>
                          </div>
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {!rows.length && (
                <p className={styles.profileLibraryEmpty}>
                  {members.length ? '没有匹配的配置。' : '此分组还没有配置。'}
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {dialog && (
        <LibraryOperation
          dialog={dialog}
          games={games}
          busy={blocked}
          error={error}
          onClose={() => setDialog(null)}
          onSubmit={async (name, target) => {
            try {
              if (dialog.kind === 'duplicate') await onDuplicate(dialog.entry, name);
              else if (dialog.kind === 'renameProfile') await onRenameEntry(dialog.entry, name);
              else if (dialog.kind === 'move') {
                await onEdit({
                  kind: 'move',
                  profile_ids: dialog.ids,
                  game_id: target && target !== newGameValue ? target : undefined,
                  new_game_name: target === newGameValue ? name : undefined,
                });
                setChecked([]);
                setBulkMode(false);
              } else if (dialog.kind === 'renameGame') await onEdit({kind: 'rename', id: dialog.game.id, name});
              else {
                await onEdit({kind: 'ungroup', id: dialog.game.id});
                browseGame('');
              }
              setDialog(null);
            } catch (e) {
              setError(String(e));
            }
          }}
        />
      )}
    </div>
  );
}

function LibraryOperation({
  dialog,
  games,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  dialog: LibraryDialog;
  games: LibraryGame[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (name: string, target: string) => Promise<void>;
}) {
  const [name, setName] = useState(
    dialog.kind === 'renameGame'
      ? dialog.game.name
      : dialog.kind === 'renameProfile'
        ? dialog.entry.profile.name
        : dialog.kind === 'duplicate'
          ? dialog.entry.profile.name.slice(0, 87) + ' · ' + t('副本')
          : '',
  );
  const [target, setTarget] = useState(() => {
    if (dialog.kind !== 'move') return '';
    const owner = gameOf(games, dialog.ids[0])?.id;
    return games.find(game => game.id !== owner)?.id ?? (owner ? '' : newGameValue);
  });
  const title =
    dialog.kind === 'renameGame'
      ? '重命名游戏'
      : dialog.kind === 'renameProfile'
        ? '重命名配置'
        : dialog.kind === 'ungroup'
          ? '解散游戏分组'
          : dialog.kind === 'move'
            ? '移至游戏'
            : '创建配置副本';
  const naming =
    dialog.kind === 'duplicate' ||
    dialog.kind === 'renameGame' ||
    dialog.kind === 'renameProfile' ||
    (dialog.kind === 'move' && target === newGameValue);
  return (
    <Dialog
      title={title}
      error={error}
      onClose={() => {
        if (!busy) onClose();
      }}
      onSubmit={() => {
        if (!busy) void onSubmit(name.trim(), target);
      }}
      actions={
        <>
          <button type="button" className="secondary-btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="primary-btn" disabled={busy || (naming && !name.trim())}>
            {title}
          </button>
        </>
      }
    >
      {dialog.kind === 'move' && <GameDestination games={games} value={target} onChange={setTarget} allowNew disabled={busy} />}
      {naming && (
        <label className={gameStyles.destination}>
          {dialog.kind === 'duplicate' || dialog.kind === 'renameProfile' ? '配置名称' : '游戏名称'}
          <input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
        </label>
      )}
      {dialog.kind === 'ungroup' && (
        <p>
          <strong translate="no">{dialog.game.name}</strong> ·{' '}
          <span>配置将移回「桌面」，该游戏的自动切换规则将移除。</span>
        </p>
      )}
      {dialog.kind === 'move' && <p>移动后，原游戏中指向这些配置的专用切换规则会移除。</p>}
    </Dialog>
  );
}
