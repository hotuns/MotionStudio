import {buttonNames, type Device, type Status} from './types';
import {isInputDevice} from './controller-discovery';
import {controllerModel,extensionControls} from './studio/controller-layout';

export function observedInput(device:Device,status?:Status|null) {
  if (!status?.device || status.device.path!==device.path || status.device.id!==device.id
    || !device.path || !isInputDevice(device) || !isInputDevice(status.device)
    || status.state!=='observing' || status.emitting || status.output_backend || status.ui_navigation || status.binding_capture) return null;
  return status;
}

type BackTest = {step:'neutral'|'ready'|'retry'} | {step:'held'|'extra'|'ordinary';key:string};
type Check = {
  serial:number; initialSamples:number; gyro:'pending'|'samples'|'motion';
  button?:string; extra?:string; leftStick:boolean; rightStick:boolean; leftTrigger:boolean; rightTrigger:boolean;
  back?:BackTest;
};

const extras:ReadonlySet<string>=new Set(extensionControls);
const basic:ReadonlySet<string>=new Set(buttonNames.slice(0,15));
// SDL's miscellaneous slots also cover standard buttons such as Switch Capture.
export const isExtraControl=(key:string,device?:Device|null)=>extras.has(key)
  && !(key==='misc2' && (device?.touchpads??0)>=2)
  && !(key==='misc1' && device && controllerModel(device)==='switchPro');
const neutral=(s:Status)=>!s.buttons.some(Boolean);

export function startCheck(status:Status):Check {
  return {serial:status.input_serial,initialSamples:status.stats.gyro_events,gyro:'pending',
    leftStick:false,rightStick:false,leftTrigger:false,rightTrigger:false};
}

export function testingBack(back?:BackTest) {
  return back?.step==='neutral'||back?.step==='ready'||back?.step==='held';
}

export function toggleBackTest(check:Check,status:Status):Check {
  return {...check,serial:status.input_serial,back:testingBack(check.back)?undefined:{step:neutral(status)?'ready':'neutral'}};
}

// The last edge survives a complete press and release between UI updates. Only
// attribute a single, deliberate press to the rear button the user is testing.
function backResult(back:BackTest|undefined,status:Status,edges:number):BackTest|undefined {
  if (!back || !testingBack(back)) return back;
  if (back.step==='neutral') return neutral(status)?{step:'ready'}:back;
  if (edges>1 || (edges===1 && ((status.input_chord?.length??0)>1 || back.step==='held'))) return {step:'retry'};
  if (back.step!=='held' && !edges) return back;
  const key=back.step==='held'?back.key:status.last_input;
  if (!key || !(basic.has(key)||isExtraControl(key,status.device))) return {step:'retry'};
  if (!neutral(status)) return back.step==='held'?back:{step:'held',key};
  return {step:isExtraControl(key,status.device)?'extra':'ordinary',key};
}

// Read only the host's existing Status snapshot and its serialised press edge.
// Device/session changes remount the observer.
export function checkInput(check:Check,status:Status):Check {
  const edges=status.input_serial-check.serial;
  if (edges<0 || status.stats.gyro_events<check.initialSamples) return startCheck(status);
  const down=buttonNames.filter((_,i)=>status.buttons[i]);
  const inputs:string[]=edges>0 ? [...(status.input_chord??[]),...down] : down;
  if (edges>0 && status.last_input) inputs.unshift(status.last_input);
  const [lx,ly,rx,ry,lt,rt]=status.axes;
  const next:Check={
    ...check,serial:status.input_serial,
    button:inputs.find(key=>basic.has(key))??check.button,
    extra:inputs.find(key=>isExtraControl(key,status.device))??check.extra,
    leftStick:check.leftStick || Math.hypot(lx,ly)>.4 || inputs.some(key=>/^left_stick_(up|down|left|right)$/.test(key)),
    rightStick:check.rightStick || Math.hypot(rx,ry)>.4 || inputs.some(key=>/^right_stick_(up|down|left|right)$/.test(key)),
    leftTrigger:check.leftTrigger || lt>.25 || inputs.includes('left_trigger'),
    rightTrigger:check.rightTrigger || rt>.25 || inputs.includes('right_trigger'),
    back:backResult(check.back,status,edges),
  };
  if (status.stats.gyro_events>check.initialSamples && check.gyro!=='motion') {
    next.gyro=status.gyro.some(rate=>Number.isFinite(rate)&&Math.abs(rate)>10)?'motion':'samples';
  }
  return (Object.keys(next) as (keyof Check)[]).some(k=>next[k]!==check[k])?next:check;
}
