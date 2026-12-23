import type {ImuWindow} from '../types';

type Assessment={state:'waiting'|'moving'|'low'|'high'|'normal'|'zero';face?:number};

// Screening tolerances for Controller Lab only. The runtime sends f32 values,
// so round the inclusive 1 g limits to the same precision as the samples.
const lower=Math.fround(0.95), upper=Math.fround(1.05);
const alignment=Math.cos(10*Math.PI/180);
const vector=(v:number[])=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);

export function fresh(w?:ImuWindow):w is ImuWindow {
  return !!w&&Number.isSafeInteger(w.count)&&w.count>0&&Number.isSafeInteger(w.serial)&&w.serial>=0
    &&Number.isFinite(w.age_ms)&&w.age_ms>=0&&w.age_ms<=250
    &&Number.isFinite(w.duration_ms)&&w.duration_ms>=0
    &&[w.latest,w.mean,w.stddev,w.min,w.max].every(vector)&&w.stddev.every(v=>v>=0)
    &&Number.isFinite(w.norm_mean)&&w.norm_mean>=0&&Number.isFinite(w.norm_stddev)&&w.norm_stddev>=0;
}

const ready=(w:ImuWindow)=>w.count>=20&&w.duration_ms>=1000;

export function assess(accel?:ImuWindow,angular?:ImuWindow):Assessment {
  if(!fresh(accel)||!ready(accel)||(angular&&(!fresh(angular)||!ready(angular))))return {state:'waiting'};
  // A rotation can preserve gravity magnitude, so check the spread of all
  // three components even for devices that don't expose a gyroscope.
  if(Math.hypot(...accel.stddev)>0.025||accel.norm_stddev>0.025||
    (angular&&(angular.norm_mean>5||Math.hypot(...angular.stddev)>2)))return {state:'moving'};
  if(accel.norm_mean<0.05)return {state:'zero'};
  const state=accel.norm_mean<lower?'low':accel.norm_mean>upper?'high':'normal';
  const length=Math.hypot(...accel.mean);
  const axis=accel.mean.findIndex(v=>Math.abs(v)>=alignment*length);
  // +/- X, +/- Y, +/- Z. A tilted pad still yields a useful norm, but its
  // projection would underestimate gain in a six-face measurement.
  if(!length||axis<0)return {state};
  return {state,face:2*axis+(accel.mean[axis]<0?1:0)};
}

// Signed raw readings at +1 g and -1 g. Gain is the measured response in g/g.
export function axisResult(positive?:number,negative?:number) {
  if(positive===undefined||negative===undefined||!Number.isFinite(positive)||!Number.isFinite(negative)
    ||positive<=0||negative>=0)return;
  return {gain:(positive-negative)/2,bias:(positive+negative)/2};
}
