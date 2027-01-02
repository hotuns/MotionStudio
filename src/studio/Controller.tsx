import {isTriton} from './steam-controller';
import {SteamControllerFace} from './SteamControllerFace';
import {controlInteraction, type SharedControlProps} from './controller-interaction';
import {GENERIC_PATHS,controllerShell} from './controller-artwork';
import {detectedLayout, visibleExtensions, extensionLegend, extensionInfo, controllerInputLabel, type ControllerIdentity, type ControllerLayout} from './controller-layout';
import { buttonNames } from '../types';
import type {OverlayDevice,OverlayStatus} from '../controller-overlay';
import styles from './ControllerStatusSvg.module.css';

type ControllerStatusSvgProps = {
  bindingCounts?: ReadonlyMap<string, number>
  controlHints?: ReadonlyMap<string, string>
  motionControls?: ReadonlySet<string>
  showBindingCounts?: boolean
  device?: (Pick<OverlayDevice,'buttons'> & ControllerIdentity) | null
  layout?: ControllerLayout
  showAllControls?: boolean
  status?: Pick<OverlayStatus,'buttons'|'axes'|'touches'> | null
  selectedControl?: string | null
  selectedPad?: 0|1
  onSelectPad?: (side:0|1)=>void
  onSelectControl?: (control: string) => void
  onHoverControl?: (control: string | null) => void
}

type ButtonBubbleProps = SharedControlProps & {
  cx: number
  cy: number
  label: string
  radius?: number
}

type PathButtonProps = SharedControlProps & {
  compact?: boolean
  d: string
  label: string
  labelX: number
  labelY: number
}

type StickProps = SharedControlProps & {
  label: string
  cx: number
  cy: number
  x: number
  y: number
}

type TriggerPathProps = SharedControlProps & {
  d: string
  fillX: number
  fillY: number
  fillWidth: number
  label: string
  labelX: number
  labelY: number
  value: number
}

const BINDING_BADGES: ReadonlyArray<readonly [string, number, number]> = [
  ['left_trigger', 326, 37], ['right_trigger', 797, 37],
  ['left_shoulder', 345, 106], ['right_shoulder', 778, 106],
  ['left_stick', 347, 244], ['right_stick', 753, 397],
  ['dpad_up', 424, 413], ['dpad_left', 373, 456], ['dpad_right', 474, 456], ['dpad_down', 424, 502],
  ['north', 855, 202], ['east', 927, 326], ['south', 854, 392], ['west', 734, 327],
  ['back', 461, 319], ['start', 664, 319], ['guide', 586, 179],
  ['touchpad', 628, 236],
]

// Unbranded front-view line artwork; coordinates retain the live input hit targets.


const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ')

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function ShellArtwork({ps}: {ps: boolean}) {
  return (
    <g aria-hidden="true">
      <defs>
        <linearGradient id="ms-shell-grad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--pad-shell-top, #ffffff)" />
          <stop offset="62%" stopColor="var(--pad-shell-mid, #f1f5fb)" />
          <stop offset="100%" stopColor="var(--pad-shell-bot, #dce4f0)" />
        </linearGradient>
        <linearGradient id="ms-grip-dark" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--pad-core-top, #272e3b)" />
          <stop offset="100%" stopColor="var(--pad-core-bot, #151a23)" />
        </linearGradient>
        <linearGradient id="ms-lightbar" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.25" />
        </linearGradient>
        <filter id="ms-pad-shadow" x="-12%" y="-10%" width="124%" height="128%">
          <feDropShadow dx="0" dy="22" stdDeviation="20" floodColor="#0f1b2e" floodOpacity="0.14" />
          <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#0f1b2e" floodOpacity="0.06" />
        </filter>
      </defs>
      {/* Ambient floor shadow */}
      <ellipse cx="562" cy="676" rx="310" ry="18" className={styles.floorShadow} />
      {/* Sculpted outer ceramic body */}
      <path className={styles.shell} d={controllerShell[ps ? 'ps' : 'xbox']} fill="url(#ms-shell-grad)" filter="url(#ms-pad-shadow)" />
      {ps ? (
        <>
          {/* DualSense signature dark lower deck & inner grip trim */}
          <path
            className={styles.darkDeck}
            fill="url(#ms-grip-dark)"
            d="M172 648 L314 510 C338 394 374 334 428 314 H696 C750 334 786 394 810 510 L952 648 L958 654 L792 512 Q730 572 663 550 H459 Q394 568 332 512 L166 654 Z"
          />
          <path
            className={styles.darkDeck}
            fill="url(#ms-grip-dark)"
            d="M332 512 C346 404 380 344 432 324 H692 C744 344 778 404 792 512 Q730 572 663 550 H459 Q394 568 332 512 Z"
          />
          {/* DualSense subtle blue touchpad edge lightbars */}
          <path d="M424 156 L438 265" stroke="url(#ms-lightbar)" strokeWidth="5.5" strokeLinecap="round" />
          <path d="M700 156 L686 265" stroke="url(#ms-lightbar)" strokeWidth="5.5" strokeLinecap="round" />
          {/* Speaker micro-grille dots */}
          <g className={styles.speakerDots}>
            <circle cx="546" cy="292" r="2.3" /><circle cx="557" cy="292" r="2.3" /><circle cx="568" cy="292" r="2.3" /><circle cx="579" cy="292" r="2.3" />
            <circle cx="551.5" cy="300" r="2.3" /><circle cx="562.5" cy="300" r="2.3" /><circle cx="573.5" cy="300" r="2.3" />
          </g>
        </>
      ) : (
        <>
          <path className={styles.shellLine} d={GENERIC_PATHS.leftGrip} />
          <path className={styles.shellLine} d={GENERIC_PATHS.rightGrip} />
        </>
      )}
      <g transform={ps ? "translate(-132 -158)" : undefined}>
        <circle className={styles.detailLine} cx={424} cy={456} r={74} />
      </g>
    </g>
  )
}

function ButtonBubble({
  cx,
  cy,
  label,
  pressed = false,
  radius = 23,
  bound = false,
  selected = false,
  onSelect,
  onHover,
  title,
}: ButtonBubbleProps) {
  return (
    <g className={onSelect ? styles.interactive : undefined} {...controlInteraction(onSelect, title, onHover)}>
      {title && <title>{title}</title>}
      <circle
        className={join(
          styles.control,
          bound && styles.controlBound,
          selected && styles.controlSelected,
          pressed && styles.controlPressed
        )}
        cx={cx}
        cy={cy}
        r={radius}
      />
      <text
        className={join(
          styles.controlText,
          label.length > 1 && styles.controlTextCompact,
          selected && styles.controlTextSelected,
          pressed && styles.controlTextPressed
        )}
        x={cx}
        y={cy}
      >
        {label}
      </text>
    </g>
  )
}

function PathButton({
  d,
  label,
  labelX,
  labelY,
  pressed = false,
  compact = false,
  bound = false,
  selected = false,
  onSelect,
  onHover,
  title,
}: PathButtonProps) {
  return (
    <g className={onSelect ? styles.interactive : undefined} {...controlInteraction(onSelect, title, onHover)}>
      {title && <title>{title}</title>}
      <path
        className={join(
          styles.control,
          compact && styles.controlCompact,
          bound && styles.controlBound,
          selected && styles.controlSelected,
          pressed && styles.controlPressed
        )}
        d={d}
      />
      <text
        className={join(
          styles.controlText,
          compact && styles.controlTextCompact,
          selected && styles.controlTextSelected,
          pressed && styles.controlTextPressed
        )}
        x={labelX}
        y={labelY}
      >
        {label === '▱' ? '' : label}
      </text>
      {label === '▱' && (
        <g className={join(styles.buttonIcon, (selected || pressed) && styles.buttonIconActive)} aria-hidden="true">
          <rect x={labelX - 12} y={labelY - 9} width={19} height={14} rx={1} />
          <rect x={labelX - 5} y={labelY - 3} width={19} height={14} rx={1} />
        </g>
      )}
    </g>
  )
}

function TriggerPath({
  d,
  fillX,
  fillY,
  fillWidth,
  label,
  labelX,
  labelY,
  value,
  pressed = false,
  bound = false,
  selected = false,
  onSelect,
  onHover,
  title,
}: TriggerPathProps) {
  const fillValue = clamp(value, 0, 1)

  return (
    <g className={onSelect ? styles.interactive : undefined} {...controlInteraction(onSelect, title, onHover)}>
      {title && <title>{title}</title>}
      <path
        className={join(
          styles.triggerTrack,
          bound && styles.triggerTrackBound,
          selected && styles.triggerTrackSelected,
          pressed && styles.controlPressed
        )}
        d={d}
      />
      <rect className={styles.triggerFill} x={fillX} y={fillY} width={fillWidth * fillValue} height={12} rx={6} />
      <text className={join(styles.triggerLabel, selected && styles.triggerLabelSelected)} x={labelX} y={labelY}>
        {label}
      </text>
    </g>
  )
}

function Stick({
  label,
  cx,
  cy,
  x,
  y,
  pressed = false,
  bound = false,
  selected = false,
  onSelect,
  onHover,
  title,
}: StickProps) {
  const knobX = cx + clamp(x, -1, 1) * 27
  const knobY = cy + 16 + clamp(-y, -1, 1) * 27

  return (
    <g className={onSelect ? styles.interactive : undefined} {...controlInteraction(onSelect, title, onHover)}>
      {title && <title>{title}</title>}
      <circle
        className={join(styles.stickBase, bound && styles.stickBaseBound, selected && styles.stickBaseSelected)}
        cx={cx}
        cy={cy}
        r={76}
      />
      <circle className={join(styles.stickRing, bound && styles.stickRingBound)} cx={cx} cy={cy} r={64} />
      <circle className={styles.stickRing} cx={knobX} cy={knobY - 8} r={55} />
      <circle
        className={join(
          styles.stickKnob,
          selected && styles.stickKnobSelected,
          pressed && styles.stickKnobPressed
        )}
        cx={knobX}
        cy={knobY}
        r={40}
      />
      <text className={join(styles.controlText, styles.controlTextCompact)} x={knobX} y={knobY}>{label}</text>
    </g>
  )
}

export function pressedControllerButtons(status?: ControllerStatusSvgProps['status']) {
  const buttons = new Set<string>(buttonNames.filter((_, index) => status?.buttons[index]));
  if ((status?.axes[4] ?? 0) > 0.2) buttons.add('left_trigger');
  if ((status?.axes[5] ?? 0) > 0.2) buttons.add('right_trigger');
  return buttons;
}

export default function Controller({
  bindingCounts,
  controlHints,
  motionControls,
  showBindingCounts = true,
  showAllControls = false,
  layout,
  device,
  status,
  selectedControl,
  selectedPad,
  onSelectPad,
  onSelectControl,
  onHoverControl,
}: ControllerStatusSvgProps) {
  // Live button state uses the runtime input IDs. Mapping counts group the
  // different inputs produced by a physical trigger, stick or touchpad.
  const pressed = pressedControllerButtons(status);
  const [leftStickX, leftStickY, rightStickX, rightStickY, leftTrigger, rightTrigger] = status?.axes ?? [0, 0, 0, 0, 0, 0];
  const steam = isTriton(device);
  const isPs = !steam && (layout ?? detectedLayout(device)) === 'ps';
  const mapping = (control: string, fallbackTitle?: string): SharedControlProps => ({
    bound: bindingCounts?.has(control) || motionControls?.has(control),
    selected: control === selectedControl,
    onSelect: (showAllControls || bindingCounts?.has(control)) && onSelectControl ? () => onSelectControl(control) : undefined,
    onHover: onHoverControl ? hovered => onHoverControl(hovered ? control : null) : undefined,
    title: controlHints?.get(control) ?? fallbackTitle,
  })
  const extensions = visibleExtensions(device, control=>!!bindingCounts?.has(control)||selectedControl===control).filter(control => device?.buttons.includes(control) || pressed.has(control) || bindingCounts?.has(control) || selectedControl === control);
  const dpadTransform = isPs ? 'translate(-132 -158)' : undefined;
  return (
    <div className={styles.visualizer}>
      {steam ? <SteamControllerFace status={status} pressed={pressed} mapping={mapping}
        interactive={!!onSelectControl} selectedPad={selectedPad} onSelectPad={onSelectPad}
        counts={showBindingCounts ? bindingCounts : undefined} /> : <svg
        className={styles.controllerSvg}
        viewBox="0 0 1117 700"
        role={onSelectControl ? "group" : "img"}
        aria-label={isPs ? "PlayStation" : "Xbox"}
      >
        <ShellArtwork ps={isPs} />

        <TriggerPath
          d={GENERIC_PATHS.leftTrigger}
          fillX={245}
          fillY={55}
          fillWidth={42}
          label={isPs ? "L2" : "LT"}
          labelX={270}
          labelY={46}
          value={leftTrigger}
          pressed={pressed.has('left_trigger')}
          {...mapping('left_trigger', 'Left trigger')}
        />
        <PathButton
          d={GENERIC_PATHS.leftBumper}
          label={isPs ? "L1" : "LB"}
          compact
          labelX={270}
          labelY={107}
          pressed={pressed.has('left_shoulder')}
          {...mapping('left_shoulder', 'Left bumper')}
        />

        <TriggerPath
          d={GENERIC_PATHS.rightTrigger}
          fillX={837}
          fillY={55}
          fillWidth={42}
          label={isPs ? "R2" : "RT"}
          labelX={860}
          labelY={46}
          value={rightTrigger}
          pressed={pressed.has('right_trigger')}
          {...mapping('right_trigger', 'Right trigger')}
        />
        <PathButton
          d={GENERIC_PATHS.rightBumper}
          label={isPs ? "R1" : "RB"}
          compact
          labelX={860}
          labelY={107}
          pressed={pressed.has('right_shoulder')}
          {...mapping('right_shoulder', 'Right bumper')}
        />

        <g transform={dpadTransform}>
          <PathButton
            d={GENERIC_PATHS.dpadUp}
            label=""
            labelX={410}
            labelY={450}
            pressed={pressed.has('dpad_up')}
            {...mapping('dpad_up', 'D-pad up')}
          />
          <PathButton
            d={GENERIC_PATHS.dpadLeft}
            label=""
            labelX={355}
            labelY={505}
            pressed={pressed.has('dpad_left')}
            {...mapping('dpad_left', 'D-pad left')}
          />
          <PathButton
            d={GENERIC_PATHS.dpadRight}
            label=""
            labelX={465}
            labelY={505}
            pressed={pressed.has('dpad_right')}
            {...mapping('dpad_right', 'D-pad right')}
          />
          <PathButton
            d={GENERIC_PATHS.dpadDown}
            label=""
            labelX={410}
            labelY={560}
            pressed={pressed.has('dpad_down')}
            {...mapping('dpad_down', 'D-pad down')}
          />
        </g>
        <g transform={isPs ? "translate(-92 -97)" : undefined}>
          <PathButton
            d={GENERIC_PATHS.view}
            label={isPs ? "−" : "▱"}
            labelX={482}
            labelY={300}
            pressed={pressed.has('back')}
            compact
            {...mapping('back', isPs ? 'Share / Create' : 'View / Back')}
          />
        </g>

        <g>
          <ButtonBubble
            cx={830}
            cy={228}
            radius={34.957}
            label={isPs ? "△" : "Y"}
            pressed={pressed.has('north')}
            {...mapping('north', 'North face button')}
          />
          <ButtonBubble
            cx={900}
            cy={298}
            radius={34.957}
            label={isPs ? "○" : "B"}
            pressed={pressed.has('east')}
            {...mapping('east', 'East face button')}
          />
          <ButtonBubble
            cx={830}
            cy={360}
            radius={34.957}
            label={isPs ? "×" : "A"}
            pressed={pressed.has('south')}
            {...mapping('south', 'South face button')}
          />
          <ButtonBubble
            cx={760}
            cy={298}
            radius={34.957}
            label={isPs ? "□" : "X"}
            pressed={pressed.has('west')}
            {...mapping('west', 'West face button')}
          />
        </g>
        <g transform={isPs ? "translate(92 -97)" : undefined}>
          <PathButton
            d={GENERIC_PATHS.menu}
            label="≡"
            labelX={642}
            labelY={300}
            pressed={pressed.has('start')}
            compact
            {...mapping('start', isPs ? 'Options' : 'Menu / Start')}
          />
        </g>

        <Stick
          label={isPs ? 'L3' : 'LS'}
          cx={isPs ? 424 : 292}
          cy={isPs ? 450 : 298}
          x={leftStickX}
          y={-leftStickY}
          pressed={pressed.has('left_stick_click')}
          {...mapping('left_stick', 'Left stick')}
        />
        <Stick
          label={isPs ? 'R3' : 'RS'}
          cx={698}
          cy={450}
          x={rightStickX}
          y={-rightStickY}
          pressed={pressed.has('right_stick_click')}
          {...mapping('right_stick', 'Right stick')}
        />

        <ButtonBubble
          cx={562}
          cy={isPs ? 342 : 200}
          radius={28}
          label={isPs ? "PS" : "⌂"}
          pressed={pressed.has('guide')}
          {...mapping('guide', 'Home / Guide button')}
        />
        {(isPs || showAllControls || device?.buttons.includes('touchpad') || pressed.has('touchpad') || bindingCounts?.has('touchpad') || selectedControl === 'touchpad') && (
          <PathButton
            d={isPs ? 'M432 156 Q427 150 440 150 H684 Q697 150 694 163 L682 251 Q679 269 660 269 H465 Q447 269 444 251 Z' : GENERIC_PATHS.touchpad}
            label="TP"
            labelX={562}
            labelY={isPs ? 212 : 251}
            pressed={pressed.has('touchpad')}
            compact
            {...mapping('touchpad', '触摸板')}
          />
        )}
        {bindingCounts && showBindingCounts && <g aria-hidden="true">{BINDING_BADGES.map(([control, x, y]) => {
          const count = bindingCounts.get(control)
          if (!count) return null
          const width = Math.max(49, String(count).length * 21 + 20)
          const transform = !isPs ? undefined : control.startsWith('dpad_') ? dpadTransform :
            ({left_stick:'translate(132 152)',back:'translate(-92 -97)',start:'translate(92 -97)',
              guide:'translate(0 142)',touchpad:'translate(54 -67)'} as Record<string,string>)[control];
          return <g key={control} transform={transform} data-control={control} data-selected={selectedControl === control}
            className={join(styles.bindingCount, onSelectControl && styles.bindingCountInteractive)}
            onClick={onSelectControl ? () => onSelectControl(control) : undefined}>
            <rect x={x - width / 2} y={y - 24} width={width} height={48} rx={23}/>
            <text x={x} y={y}>{count}</text>
          </g>
        })}</g>}
      </svg>}
      {!showAllControls && extensions.length > 0 && <div className={styles.extensions}>
        {extensions.map(control => {
          const props = mapping(control);
          const name = controllerInputLabel(control, isPs ? "ps" : "xbox", false, device);
          const content = <>{extensionLegend(control,device)}{showBindingCounts && props.bound && <sup>{bindingCounts?.get(control)}</sup>}</>;
          return props.onSelect ? <button key={control} type="button" title={extensionInfo(control,device)} aria-label={name} data-pressed={pressed.has(control)} onClick={props.onSelect}>{content}</button>
            : <span key={control} title={extensionInfo(control,device)} data-pressed={pressed.has(control)}>{content}</span>;
        })}
      </div>}
    </div>
  )
}
