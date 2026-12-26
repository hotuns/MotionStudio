import type {ReactNode} from 'react';
import type {OverlayStatus} from '../controller-overlay';
import {t} from '../i18n';
import {controlInteraction, type SharedControlProps} from './controller-interaction';
import {art, faces, shoulderPath, triggerPath, padCenters, stickCenters} from './steam-controller-artwork';
import common from './ControllerStatusSvg.module.css';
import styles from './SteamControllerFace.module.css';

type Props = {
  status?: Pick<OverlayStatus, 'buttons'|'axes'|'touches'> | null;
  pressed: ReadonlySet<string>;
  mapping: (control: string, fallbackTitle?: string) => SharedControlProps;
  interactive: boolean;
  selectedPad?: 0|1;
  onSelectPad?: (side: 0|1) => void;
  counts?: ReadonlyMap<string, number>;
};

const directions = ['up', 'right', 'down', 'left'] as const;
const clamp = (n: number, min = 0) => Math.min(1, Math.max(min, n));
const at = (x: number, y: number, angle = 0) => 'translate('+x+' '+y+') rotate('+angle+')';

// Paint and hit test in the native coordinates of FlexInput's SC2 vector.
// Expose the shoulder and trigger pairs just above the front face.
export function SteamControllerFace({status, pressed, mapping, interactive, selectedPad, onSelectPad, counts}: Props) {
  const axes = status?.axes;
  function key(control: string, title: string, x: number, y: number, children: ReactNode,
    {input = control, pad, transform}: {input?: string; pad?: 0|1; transform?: string} = {}) {
    const props = mapping(control, title);
    const select = pad !== undefined && onSelectPad ? () => onSelectPad(pad) : props.onSelect;
    const label = pad === undefined ? props.title : title;
    const selected = props.selected && (pad === undefined || selectedPad === undefined || selectedPad === pad);
    const count = counts?.get(control);
    return <g key={input} className={styles.key} data-input={input} transform={transform}
      data-selected={selected} data-bound={props.bound} data-pressed={pressed.has(input)}
      {...controlInteraction(select, label, props.onHover)}>
      <title>{label}</title>
      {children}
      {!!count && pad !== 1 && <g className={styles.count} transform={at(x,y)}>
        <circle r="1.05"/><text>{count}</text>
      </g>}
    </g>;
  }

  return <svg className={common.controllerSvg} viewBox="6.6 10.7 50.8 39.6"
    role={interactive || onSelectPad ? 'group' : 'img'} aria-label="Steam Controller 2">
    <g aria-hidden="true">
      <path className={common.shell} d={art.shell}/>
      <path className={styles.seam} d={art.seam}/>
      <path className={styles.indicator} d="M30.8 17.34h2.4"/>
    </g>
    {([0,1] as const).map(side => {
      const left = side === 0;
      const hand = left ? 'left' : 'right';
      const letter = left ? 'L' : 'R';
      const x = left ? 18.25 : 45.75;
      const pull = clamp(axes?.[4 + side] ?? 0);
      const stickX = stickCenters[side];
      const dx = clamp(axes?.[side*2] ?? 0, -1);
      const dy = clamp(axes?.[side*2+1] ?? 0, -1);
      const padX = padCenters[side];
      const finger = status?.touches?.[side]?.find(c => c.active);
      const contact = pressed.has(left ? 'cap_l' : 'cap_r');
      const grip = pressed.has(left ? 'grip_l' : 'grip_r');
      return <g key={hand}>
        {grip && <path className={styles.grip} transform={left ? undefined : 'translate(64 0) scale(-1 1)'}
          d="M11.96 31 Q7 48 14.63 47.24"/>}
        {key(hand+'_trigger', letter+'2', 2.8, 11.8, <>
          <path className={styles.surface} d={triggerPath}/>
          <text x="0" y="12.86">{letter}2</text>
          <rect className={styles.meter} x="-1.98" y="13.78" width={3.96 * pull} height=".35" rx=".16"/>
        </>, {transform:at(x,0)})}
        {key(hand+'_shoulder', letter+'1', 3.61, 15.4, <>
          <path className={styles.surface} d={shoulderPath}
            transform={left ? undefined : 'scale(-1 1)'}/>
          <text x="0" y="16.35">{letter}1</text>
        </>, {transform:at(x,0)})}
        {key(hand+'_stick', letter+'3', stickX+2.62, 24.32, <>
          <circle className={styles.surface} cx={stickX} cy="26.841" r="3.67"/>
          <g transform={at(stickX+dx*1.13,26.841+dy*1.13)}>
            <circle className={styles.cap} data-contact={contact} r="2.207"/>
            <circle className={styles.rim} r="1.79"/>
            <text>{letter}3</text>
          </g>
        </>, {input:hand+'_stick_click'})}
        {key('touchpad', t(left ? '左触摸板' : '右触摸板'), padX+4.4, 31.7, <>
          <path className={styles.surface} d={left ? art.leftPad : art.rightPad}/>
          <g transform={at(padX,36.11,left ? 10 : -10)}>
            <rect className={styles.rim} x="-4.62" y="-4.62" width="9.24" height="9.24" rx="1.27"/>
            <text>{letter}</text>
            {finger?.active && <circle className={styles.dot} cx={(clamp(finger.x)-.5)*8.3}
              cy={(clamp(finger.y)-.5)*8.3} r=".55"/>}
          </g>
        </>, {input:left ? 'touchpad' : 'misc2', pad:side})}
      </g>;
    })}
    <circle className={styles.well} cx="17.2" cy="23.304" r="4.12"/>
    <path className={styles.cross} d={art.dpad}/>
    {directions.map((dir, index) =>
      key('dpad_'+dir, 'D-pad '+dir, 0, -3.33, <>
        <path className={styles.arm} d="M-1.22 -1.22V-3.12Q-1.22 -3.56 -.74 -3.56H.74Q1.22 -3.56 1.22 -3.12V-1.22L0 0Z"/>
        <path className={styles.icon} d="M-.46 -2.09L0 -2.58L.46 -2.09"/>
      </>, {transform:at(17.2,23.304,index*90)}))}
    {faces.map(([control, label, x, y]) =>
      key(control, label, x+1.11, y-1.11, <>
        <circle className={styles.surface} cx={x} cy={y} r="1.438"/>
        <text className={styles.face} x={x} y={y}>{label}</text>
      </>))}
    {key('guide','Steam',33.42,22.23, <>
      <path className={styles.surface} d={art.guide}/>
      <path className={styles.logo} d={art.logo} fillRule="evenodd"/>
    </>)}
    {key('back','View',25,19.18, <>
      <path className={styles.surface} d={art.view}/>
      <path className={styles.icon} d="M23.18 19.86v-.27h.84v.47h-.24m-.86-.21h.76v.42h-.76z"/>
    </>)}
    {key('start','Menu',42,19.18, <>
      <path className={styles.surface} d={art.menu}/>
      <path className={styles.icon} d="M40.08 19.63h.92m-.92.28h.92m-.92.28h.92"/>
    </>)}
    {key('misc1',t('三点键'),33.84,35.17, <>
      <path className={styles.surface} d={art.quick}/>
      <path className={styles.logo} d={art.dots}/>
    </>)}
  </svg>;
}
