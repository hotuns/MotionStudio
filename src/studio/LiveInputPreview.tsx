import {lazy, Suspense, useEffect, useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {controllerOrientation, controllerViewPose} from '../controller-pose';
import {inputConfig} from '../controller-input';
import {t} from '../i18n';
import type {Device, Profile, Status} from '../types';
import {useControllerLayout} from './ControllerLayoutPicker';
import type {ControllerPreviewFailure} from './Controller3D';
import styles from './LiveInputPreview.module.css';

const Controller3D = lazy(() => import('./Controller3D'));

function useLiveDeviceStatus(device?: Device | null, fallback?: Status) {
  const [sample, setSample] = useState<{status: Status; received: number}>();
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let disposed = false;
    const sub = listen<Status>('engine-status', ({payload}) => {
      if (!disposed && !document.hidden) setSample({status: payload, received: performance.now()});
    });
    void sub.catch(() => {});
    return () => {
      disposed = true;
      void sub.then(unlisten => unlisten()).catch(() => {});
    };
  }, []);

  const latest = sample && performance.now() - sample.received < 500 ? sample.status : fallback;
  const active = !!latest && latest.state !== 'faulted' && latest.state !== 'waiting' && latest.state !== 'idle';
  const matches = !device || latest?.device?.path === device.path;
  return active && matches ? latest : undefined;
}

type SharedProps = {
  profile: Profile;
  device?: Device | null;
  status?: Status;
  canObserve: boolean;
  blocked: boolean;
  onObserve: () => void;
};

const GYRO_BAR_SCALE_DPS = 180;

export function LiveMotionStrip({profile, device, status, canObserve, blocked, onObserve}: SharedProps) {
  const live = useLiveDeviceStatus(device, status);
  const [show3D, setShow3D] = useState(false);
  const [failure, setFailure] = useState<ControllerPreviewFailure>();

  const gyro = live?.gyro ?? [0, 0, 0];
  const speed = Math.hypot(gyro[0] ?? 0, gyro[1] ?? 0, gyro[2] ?? 0);
  const deadzone = profile.gyro.motion.cutoff_dps ?? 0;
  const moving = !!live && speed > Math.max(1.5, deadzone);
  const hz = live?.stats?.gyro_hz ? Math.round(live.stats.gyro_hz) : 0;
  const hasGyro = !device || device.gyro;

  const rawPose = show3D && device?.gyro && live ? controllerOrientation(live) : null;
  const pose = rawPose ? controllerViewPose(rawPose) : null;

  const channels = [
    {label: '上下抬头', value: gyro[0] ?? 0},
    {label: '左右平转', value: gyro[1] ?? 0},
    {label: '左右歪手柄', value: gyro[2] ?? 0},
  ];

  return (
    <section className={styles.strip} aria-label="体感实时输入">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.dot} data-live={!!live && hasGyro} data-active={moving} aria-hidden="true" />
          <strong>体感实时输入</strong>
          {live && hasGyro && hz > 0 && <span className={styles.badge} translate="no">{hz} Hz</span>}
          {live && hasGyro && (
            <span className={styles.badge} data-active={moving}>
              {moving ? t('运动中 · {0} °/s').replace('{0}', speed.toFixed(1)) : t('静止')}
            </span>
          )}
        </div>
        <div className={styles.actions}>
          {live && device?.gyro && !failure && (
            <button
              type="button"
              className="ghost-btn"
              aria-pressed={show3D}
              onClick={() => setShow3D(v => !v)}
            >
              {show3D ? '收起 3D 姿态' : '3D 姿态'}
            </button>
          )}
          {!live && (
            <button
              type="button"
              className="secondary-btn"
              disabled={!canObserve || blocked}
              onClick={onObserve}
            >
              开始实时预览
            </button>
          )}
        </div>
      </div>

      {!hasGyro ? (
        <p className={styles.hint}>当前连接的手柄未报告陀螺仪传感器。</p>
      ) : !live ? (
        <p className={styles.hint}>点击「开始实时预览」或启动映射后，转动手柄即可在此实时查看角速度与死区响应。</p>
      ) : (
        <div className={[styles.motionBody, show3D && device && pose && !failure && styles.motionBodyWith3D].filter(Boolean).join(' ')}>
          <div className={styles.gyroGrid}>
            {channels.map(ch => {
              const clamped = Math.max(-1, Math.min(1, ch.value / GYRO_BAR_SCALE_DPS));
              const widthPct = Math.abs(clamped) * 50;
              const leftPct = clamped >= 0 ? 50 : 50 - widthPct;
              const overDeadzone = Math.abs(ch.value) > Math.max(1, deadzone);
              return (
                <div key={ch.label} className={styles.gyroRow}>
                  <span className={styles.axisLabel}>{ch.label}</span>
                  <div className={styles.centerBar} aria-hidden="true">
                    <span className={styles.centerAxis} />
                    <span
                      className={styles.centerFill}
                      data-active={overDeadzone}
                      style={{left: `${leftPct}%`, width: `${widthPct}%`}}
                    />
                  </div>
                  <span className={styles.readout} translate="no">
                    {ch.value >= 0 ? '+' : ''}{ch.value.toFixed(1)} °/s
                  </span>
                </div>
              );
            })}
          </div>
          {show3D && device && pose && !failure && (
            <div className={styles.poseBox}>
              <Suspense fallback={<p className={styles.hint}>正在载入 3D 姿态…</p>}>
                <Controller3D device={device} status={live} pose={pose} onUnavailable={setFailure} />
              </Suspense>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function LiveTriggerStrip({profile, device, status, canObserve, blocked, onObserve}: SharedProps) {
  const live = useLiveDeviceStatus(device, status);
  const layout = useControllerLayout(device);
  const c = inputConfig(profile);
  const stages = profile.trigger_stages ?? {left_mode: 'no_skip', right_mode: 'no_skip', soft_threshold: 0.25, skip_delay_ms: 150};

  const triggers = [
    {
      key: 'left',
      label: layout === 'ps' ? 'L2' : 'LT',
      raw: Math.max(0, Math.min(1, live?.axes[4] ?? 0)),
      processed: live?.processed_axes?.[4],
      min: c.ltrig_min,
      max: c.ltrig_max,
      digital: c.digital_triggers ? c.ltrig_digital_threshold : null,
    },
    {
      key: 'right',
      label: layout === 'ps' ? 'R2' : 'RT',
      raw: Math.max(0, Math.min(1, live?.axes[5] ?? 0)),
      processed: live?.processed_axes?.[5],
      min: c.rtrig_min,
      max: c.rtrig_max,
      digital: c.digital_triggers ? c.rtrig_digital_threshold : null,
    },
  ];

  const soft = stages.soft_threshold >= 0 ? stages.soft_threshold : null;

  return (
    <section className={styles.strip} aria-label="扳机实时输入">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.dot} data-live={!!live} data-active={!!live && triggers.some(item => item.raw > 0.02)} aria-hidden="true" />
          <strong>扳机实时输入</strong>
          {soft !== null && <span className={styles.badge}>{t('轻拉线 {0}%').replace('{0}', String(Math.round(soft * 100)))}</span>}
        </div>
        <div className={styles.actions}>
          {!live && (
            <button
              type="button"
              className="secondary-btn"
              disabled={!canObserve || blocked}
              onClick={onObserve}
            >
              开始实时预览
            </button>
          )}
        </div>
      </div>

      {!live ? (
        <p className={styles.hint}>点击「开始实时预览」或启动映射后，扣动扳机即可实时对照轻拉、全拉和死区刻度。</p>
      ) : (
        <div className={styles.triggerGrid}>
          {triggers.map(item => {
            const pct = Math.round(item.raw * 100);
            const effective = item.processed ?? item.raw;
            const isFull = effective >= 0.98 || (item.max > item.min && item.raw >= item.max - 0.01);
            const isSoft = !isFull && (soft !== null ? effective >= soft : item.raw > Math.max(0.03, item.min));
            return (
              <div key={item.key} className={styles.triggerItem}>
                <div className={styles.triggerTop}>
                  <span className={styles.triggerName} translate="no">{item.label}</span>
                  <span className={styles.stageTag} data-stage={isFull ? 'full' : isSoft ? 'soft' : 'idle'}>
                    {isFull ? '全拉' : isSoft ? '轻拉' : '未触发'}
                  </span>
                  <span className={styles.readout} translate="no">{pct}%</span>
                </div>
                <div className={styles.triggerBar} aria-hidden="true">
                  {item.min > 0 && <span className={styles.deadzoneBand} style={{left: 0, width: `${item.min * 100}%`}} />}
                  {item.max < 1 && <span className={styles.deadzoneBand} style={{left: `${item.max * 100}%`, width: `${(1 - item.max) * 100}%`}} />}
                  <span className={styles.triggerFill} data-stage={isFull ? 'full' : isSoft ? 'soft' : 'idle'} style={{width: `${pct}%`}} />
                  {soft !== null && <span className={styles.softMarker} style={{left: `${soft * 100}%`}} title={t('轻拉阈值')} />}
                  {item.digital !== null && <span className={styles.digitalMarker} style={{left: `${item.digital * 100}%`}} title={t('数字阈值')} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
