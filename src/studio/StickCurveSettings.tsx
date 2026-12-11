import {useState} from 'react';
import {t} from '../i18n';
import {DEFAULT_CURVE_STRENGTH, extractStickIoCurve, presetIoBezier, type CurveChoiceId} from '../response-curve';
import presets from '../stick-curve-presets.json';
import type {Profile, ResponsePoint, StickCurve} from '../types';
import type {MotionUpdate} from './AdvancedMotion';
import {CurveEditor} from './CurveEditor';
import {curvePresetLabels, ResponseCurvePicker} from './ResponseCurvePicker';
import {SettingSection} from './SettingLayout';
import styles from './MotionControls.module.css';

function stickSummary(profile: Profile, side: 'left' | 'right'): string {
  const {preset, strength} = extractStickIoCurve(profile, side === 'left' ? 'left_stick' : 'right_stick');
  if (preset === 'linear' || preset === 'custom') return t(curvePresetLabels[preset]);
  return `${t(curvePresetLabels[preset])} ${Math.round(strength * 100)}%`;
}

type Props = {profile: Profile; update: MotionUpdate};

function ThumbCurve({side, profile, update}: Props & {side: 'left' | 'right'}) {
  const curve = profile.stick_curves?.[side];
  const mode = curve?.mode ?? 'linear';
  const label = side === 'left' ? '左摇杆响应曲线' : '右摇杆响应曲线';
  const [editingCustom, setEditingCustom] = useState(false);
  const legacyPoints = mode === 'points' && !!curve?.points?.length;
  const {ioBezier: currentIo, preset: detectedPreset, strength} = extractStickIoCurve(
    profile,
    side === 'left' ? 'left_stick' : 'right_stick',
  );

  const active: CurveChoiceId = legacyPoints ? 'custom' : editingCustom ? 'custom' : detectedPreset;

  const set = (change: StickCurve) => update(p => {
    p.stick_curves ??= {};
    p.stick_curves[side] = {...p.stick_curves[side], ...change};
  });

  function selectPreset(choice: CurveChoiceId) {
    if (choice === 'custom') {
      setEditingCustom(true);
      set({mode: 'bezier', bezier: currentIo});
      return;
    }
    setEditingCustom(false);
    if (choice === 'linear') {
      set({mode: 'linear'});
    } else {
      set({mode: 'bezier', bezier: presetIoBezier(choice, DEFAULT_CURVE_STRENGTH)});
    }
  }

  function changeStrength(percent: number) {
    if (active !== 'slow' && active !== 'fast' && active !== 's_curve') return;
    setEditingCustom(false);
    set({mode: 'bezier', bezier: presetIoBezier(active, percent / 100)});
  }

  return <div>
    <ResponseCurvePicker
      label={label}
      settingPath={'stick_curves.' + side}
      active={active}
      ioBezier={currentIo}
      onSelectPreset={selectPreset}
      onChangeBezier={bezier => {
        setEditingCustom(true);
        set({mode: 'bezier', bezier});
      }}
      strength={Math.round(strength * 100)}
      onChangeStrength={changeStrength}
      virtualStick
      xLabel="推杆量（%）"
      yLabel="摇杆输出（%）"
      compact
      hidePreview={legacyPoints}
    />
    {legacyPoints && <>
      <CurveEditor
        kind="pad"
        points={curve?.points ?? (presets.linear as ResponsePoint[])}
        onChange={points => set({mode: 'points', points})}
      />
      <button type="button" className="ghost-btn" onClick={() => selectPreset('custom')}>
        转为贝塞尔曲线编辑
      </button>
    </>}
  </div>;
}

export function StickCurveSettings({profile, update}: Props) {
  return <SettingSection id="stick-curves" title="摇杆响应曲线" defaultOpen lazy
    summary={<>{t('左摇杆')} · {stickSummary(profile, 'left')}　{t('右摇杆')} · {stickSummary(profile, 'right')}</>}>
    <p className={styles.hint}>横轴是扣除死区后的推杆量，纵轴是摇杆输出。点选预设即可切换并调节曲线强度，点「自定义曲线」可用贝塞尔自由调整。</p>
    {profile.virtual_gamepad === 'none' && <p className={styles.hint}>当前未启用虚拟手柄。这里的曲线只影响摇杆到虚拟摇杆的映射，摇杆鼠标请在下方单独设置。</p>}
    <div className={styles.thumbCurves}>
      <ThumbCurve side="left" profile={profile} update={update}/>
      <ThumbCurve side="right" profile={profile} update={update}/>
    </div>
  </SettingSection>;
}
