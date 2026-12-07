import {isSensorOutput} from './sensor-passthrough';
import type {Gyro} from './types';

export function flickOutput(gyro:Gyro) {
  const destination=gyro.motion.flick.destination;
  return !destination || destination==='follow' ? gyro.output : destination;
}

export function usesJsmAim(gyro:Gyro) {
  return !isSensorOutput(gyro.output) && gyro.motion.mode==='pointer';
}

export function nativeSmoothing(gyro:Gyro) {
  const r=gyro.jsm_response;
  const legacy=gyro.smoothing_ms>0&&gyro.motion.smoothing!=='one_euro';
  const window=r?.smooth_time_ms??(legacy?gyro.smoothing_ms:125);
  const threshold=r?.smooth_threshold_dps??(legacy?gyro.motion.decay_threshold:0);
  return {
    enabled:r?.smoothing_enabled!==false&&window>0&&threshold>0,
    window,threshold,
    decay:r?.decay_smoothing??(gyro.motion.smoothing==='decay'),
    oneEuro:r?.one_euro??(gyro.motion.smoothing==='one_euro'),
  };
}

export const smoothingPresets=[['关闭',0],['轻微',8],['均衡',16],['更稳',32]] as const;

export function smoothingPreset(gyro:Gyro) {
  const smooth=nativeSmoothing(gyro);
  return smoothingPresets.find(([,ms])=>usesJsmAim(gyro)
    ? !smooth.oneEuro&&(ms===0?!smooth.enabled:smooth.enabled&&smooth.window===ms&&smooth.threshold===60&&!smooth.decay)
    : gyro.motion.smoothing==='ema'&&gyro.smoothing_ms===ms)?.[1];
}

// A smoothing shortcut must never reset the user's response curve, ClickGate,
// filter axes, deadzone, brake or direction settings.
export function setSmoothingPreset(gyro:Gyro, ms:number) {
  if(usesJsmAim(gyro)){
    gyro.jsm_response={...gyro.jsm_response,smoothing_enabled:ms>0,one_euro:false,
      ...(ms>0?{smooth_time_ms:ms,smooth_threshold_dps:60,decay_smoothing:false}:{})};
  } else {
    gyro.motion.smoothing='ema';
    gyro.smoothing_ms=ms;
  }
}
