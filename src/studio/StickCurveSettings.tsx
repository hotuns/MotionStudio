import {bezierFromKnots} from '../bezier';
import {t} from '../i18n';
import presets from '../stick-curve-presets.json';
import type {Profile, ResponsePoint, StickCurve, StickCurveMode} from '../types';
import {MotionChoice, type MotionUpdate} from './AdvancedMotion';
import {BezierCurveEditor} from './BezierCurveEditor';
import {CurveEditor} from './CurveEditor';
import {SettingSection} from './SettingLayout';
import styles from './MotionControls.module.css';

const modes: readonly [StickCurveMode, string][] = [
  ['linear','线性'], ['slow','缓慢'], ['fast','激进'], ['s_curve','S 形'],
  ['points','分段曲线'], ['bezier','贝塞尔曲线'],
];
const name = (mode: StickCurveMode = 'linear') => t(modes.find(([key])=>key===mode)?.[1] ?? '线性');
type Props = {profile: Profile; update: MotionUpdate};

function ThumbCurve({side,profile,update}: Props & {side:'left'|'right'}) {
  const curve = profile.stick_curves?.[side];
  const mode = curve?.mode ?? 'linear';
  const label = side==='left' ? '左摇杆响应曲线' : '右摇杆响应曲线';
  const knots = mode==='points' || mode==='bezier'
    ? curve?.points?.length ? curve.points : presets.linear as ResponsePoint[]
    : presets[mode] as ResponsePoint[];
  const set = (change:StickCurve) => update(p=>{
    p.stick_curves ??= {};
    p.stick_curves[side] = {...p.stick_curves[side], ...change};
  });
  function select(value:string) {
    const next = value as StickCurveMode;
    if (next==='bezier' && !curve?.bezier?.length) {
      set({mode:next,bezier:bezierFromKnots(knots)});
    } else if (next==='points' && !curve?.points?.length) {
      set({mode:next,points:structuredClone(knots)});
    } else {
      set({mode:next});
    }
  }
  return <div>
    <MotionChoice label={label} settingPath={'stick_curves.'+side} value={mode} options={modes} onChange={select}/>
    {mode==='bezier' && curve?.bezier?.length
      ? <BezierCurveEditor domain="stick_mouse" virtualStick points={curve.bezier}
          onChange={bezier=>set({mode:'bezier',bezier})}/>
      : <CurveEditor kind="pad" points={knots} onChange={points=>set({mode:'points',points})}/>}
  </div>;
}

export function StickCurveSettings({profile,update}:Props) {
  const curves = profile.stick_curves;
  return <SettingSection id="stick-curves" title="摇杆响应曲线" defaultOpen lazy
    summary={<>{t('左摇杆')} · {name(curves?.left?.mode)}　{t('右摇杆')} · {name(curves?.right?.mode)}</>}>
    <p className={styles.hint}>横轴是扣除死区后的推杆量，纵轴是你希望得到的输出。拖动预设上的点即可调整手感。</p>
    {profile.virtual_gamepad==='none' && <p className={styles.hint}>当前未启用虚拟手柄。这里的曲线只影响摇杆到虚拟摇杆的映射，摇杆鼠标请在下方单独设置。</p>}
    <div className={styles.thumbCurves}>
      <ThumbCurve side="left" profile={profile} update={update}/>
      <ThumbCurve side="right" profile={profile} update={update}/>
    </div>
  </SettingSection>;
}
