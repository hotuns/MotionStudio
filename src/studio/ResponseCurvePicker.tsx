import type {ReactNode} from 'react';
import {ioBezierSvgPath, sampleMonotoneBezier, type CurveChoiceId} from '../response-curve';
import {CurveReadout} from './CurveReadout';
import {plotNumber} from './CurvePlot';
import {t} from '../i18n';
import type {ResponsePoint} from '../types';
import {BezierCurveEditor} from './BezierCurveEditor';
import {CurvePointActions} from './CurvePointActions';
import {Range} from './Controls';
import {SettingField, SettingLabel} from './SettingLayout';
import styles from './MotionControls.module.css';

export const curvePresetLabels: Record<CurveChoiceId, string> = {
  linear: '线性',
  slow: '缓慢',
  fast: '激进',
  s_curve: 'S 型',
  custom: '自定义曲线',
};

const curvePresetIcons: Record<CurveChoiceId, ReactNode> = {
  linear: (
    <svg viewBox="0 0 36 24" aria-hidden="true">
      <line x1="4" y1="20" x2="32" y2="4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    </svg>
  ),
  slow: (
    <svg viewBox="0 0 36 24" aria-hidden="true">
      <line x1="4" y1="20" x2="32" y2="4" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.35"/>
      <path d="M4 20 Q22 19 32 4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    </svg>
  ),
  fast: (
    <svg viewBox="0 0 36 24" aria-hidden="true">
      <line x1="4" y1="20" x2="32" y2="4" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.35"/>
      <path d="M4 20 Q14 5 32 4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    </svg>
  ),
  s_curve: (
    <svg viewBox="0 0 36 24" aria-hidden="true">
      <line x1="4" y1="20" x2="32" y2="4" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.35"/>
      <path d="M4 20 C16 20 20 4 32 4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/>
    </svg>
  ),
  custom: (
    <svg viewBox="0 0 36 24" aria-hidden="true">
      <line x1="4" y1="20" x2="32" y2="4" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.35"/>
      <path d="M4 20 C12 20 20 4 32 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      <circle cx="4" cy="20" r="2.2" fill="currentColor"/>
      <circle cx="18" cy="12" r="2.5" fill="var(--bg-2)" stroke="currentColor" strokeWidth="1.8"/>
      <circle cx="32" cy="4" r="2.2" fill="currentColor"/>
    </svg>
  ),
};

const presetOrder: readonly CurveChoiceId[] = ['linear', 'slow', 'fast', 's_curve', 'custom'];

export function IoCurvePreview({
  ioBezier,
  xLabel,
  yLabel,
  compact,
}: {
  ioBezier: readonly ResponsePoint[];
  xLabel: string;
  yLabel: string;
  compact?: boolean;
}) {
  const path = ioBezierSvgPath(ioBezier);
  return (
    <figure className={compact ? `${styles.ioPreview} ${styles.ioPreviewCompact}` : styles.ioPreview}>
      <div className={styles.ioPreviewFrame}>
        <div className={styles.ioPreviewYAxis} aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <div className={styles.ioPreviewSurface}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className={styles.curveGrid} d="M25 0V100 M50 0V100 M75 0V100 M0 25H100 M0 50H100 M0 75H100"/>
            <path className={styles.curveReference} d="M0 100 L100 0"/>
            <path className={styles.curveProcessed} data-series="processed" d={path}/>
          </svg>
          <CurveReadout sample={x=>sampleMonotoneBezier(ioBezier,x)} format={(x,y)=>plotNumber(x*100)+'% → '+plotNumber(y*100)+'%'}/>
        </div>
        <div className={styles.ioPreviewXAxis} aria-hidden="true">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
      </div>
      <figcaption className={styles.ioPreviewCaption}>
        <span>{yLabel}</span>
        <span>{xLabel}</span>
      </figcaption>
    </figure>
  );
}

export function ResponseCurvePicker({
  label,
  settingPath,
  active,
  ioBezier,
  onSelectPreset,
  onChangeBezier,
  title,
  xLabel = '输入（%）',
  yLabel = '输出（%）',
  virtualStick,
  disabled,
  headerExtra,
  hint,
  compact,
  hidePreview,
  strength,
  onChangeStrength,
}: {
  label?: string;
  settingPath?: string | string[];
  active: CurveChoiceId | 'legacy';
  ioBezier: ResponsePoint[];
  onSelectPreset: (preset: CurveChoiceId) => void;
  onChangeBezier: (next: ResponsePoint[]) => void;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  virtualStick?: boolean;
  disabled?: boolean;
  headerExtra?: ReactNode;
  hint?: string;
  compact?: boolean;
  hidePreview?: boolean;
  strength?: number;
  onChangeStrength?: (percent: number) => void;
}) {
  const buttons = (
    <div className={styles.curvePresetHeader}>
      {label && <SettingLabel label={label}/>}
      {headerExtra && <div className={styles.curvePresetExtra}>{headerExtra}</div>}
    </div>
  );
  const content = (
    <div className={styles.curvePicker}>
      {(label || headerExtra) && buttons}
      <div
        className={styles.curvePresetRow}
        role="group"
        aria-label={label ? t(label) : t('曲线类型')}
      >
        {presetOrder.map(id => (
          <button
            key={id}
            type="button"
            className={styles.curvePresetBtn}
            aria-pressed={active === id}
            disabled={disabled}
            onClick={() => onSelectPreset(id)}
          >
            {curvePresetIcons[id]}
            <span>{curvePresetLabels[id]}</span>
          </button>
        ))}
      </div>
      {hint && <p className={styles.hint}>{hint}</p>}
      {(active === 'slow' || active === 'fast' || active === 's_curve') && onChangeStrength && (
        <div className={styles.curveStrengthSlider}>
          <Range
            label="曲线强度"
            settingPath={[]}
            value={Math.round(strength ?? 50)}
            min={10}
            max={100}
            step={5}
            unit="%"
            onChange={onChangeStrength}
            help="调节曲线弯曲程度：数值越小越接近线性，数值越大效果越明显。"
          />
        </div>
      )}
      {!hidePreview && (
        active === 'custom'
          ? <BezierCurveEditor
              domain="stick_mouse"
              virtualStick={virtualStick}
              title={title}
              xLabel={xLabel}
              yLabel={yLabel}
              points={ioBezier}
              onChange={onChangeBezier}
            />
          : <>
              {active!=='legacy'&&<div className={styles.stickCurveActions}>
                <CurvePointActions spec={{model:'bezier',domain:virtualStick?'pad':'stick_mouse'}} points={ioBezier}
                  xLabel={xLabel} yLabel={yLabel} disabled={disabled} apply={onChangeBezier}/>
              </div>}
              <IoCurvePreview ioBezier={ioBezier} xLabel={xLabel} yLabel={yLabel} compact={compact}/>
            </>
      )}
    </div>
  );
  if (settingPath !== undefined && label) {
    return <SettingField label={label} path={settingPath}>{content}</SettingField>;
  }
  return content;
}
