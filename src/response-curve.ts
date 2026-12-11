import {bezierFromKnots} from './bezier';
import presets from './stick-curve-presets.json';
import type {Profile, ResponsePoint, StickCurveMode, StickResponsePoint} from './types';

type GyroAcceleration = Profile['gyro']['acceleration'];

export type CurvePresetId = 'linear' | 'slow' | 'fast' | 's_curve';
export type CurveChoiceId = CurvePresetId | 'custom';
export type StickCurveSource = 'right_stick' | 'left_stick' | 'stick_mouse';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, digits = 5) => Number(value.toFixed(digits));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const cubic = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

export const DEFAULT_CURVE_STRENGTH = 0.5;

// Max curvature endpoints (y1, y2) at strength = 1.0 for uniform-X 2-anchor Beziers.
// Chosen so 3 * y1 >= 0.06 > 0.05, keeping every strength in [0, 1] on the exact analytical path.
const linearY: readonly [number, number] = [1 / 3, 2 / 3];
const presetMaxY: Record<Exclude<CurvePresetId, 'linear'>, readonly [number, number]> = {
  slow: [0.02, 0.16],
  fast: [0.84, 0.98],
  s_curve: [0.02, 0.98],
};

export function presetIoBezier(preset: CurvePresetId, strength = DEFAULT_CURVE_STRENGTH): ResponsePoint[] {
  if (preset === 'linear') {
    return [[0, 0], [round(1 / 3), round(1 / 3)], [round(2 / 3), round(2 / 3)], [1, 1]];
  }
  const s = clamp(strength, 0, 1);
  const [maxY1, maxY2] = presetMaxY[preset];
  const y1 = lerp(linearY[0], maxY1, s);
  const y2 = lerp(linearY[1], maxY2, s);
  return [[0, 0], [round(1 / 3), round(y1)], [round(2 / 3), round(y2)], [1, 1]];
}

export function sampleMonotoneBezier(points: readonly ResponsePoint[], x: number): number {
  if (!points.length) return x;
  if (x <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i + 3 < points.length; i += 3) {
    const [a, b, c, d] = [points[i], points[i + 1], points[i + 2], points[i + 3]];
    if (x > d[0] && i + 6 < points.length) continue;
    let lo = 0, hi = 1;
    for (let step = 0; step < 36; step++) {
      const mid = (lo + hi) / 2;
      if (cubic(a[0], b[0], c[0], d[0], mid) < x) lo = mid;
      else hi = mid;
    }
    const t = (lo + hi) / 2;
    return cubic(a[1], b[1], c[1], d[1], t);
  }
  return last[1];
}

export function samplePiecewiseCurve(points: readonly StickResponsePoint[], x: number): number {
  if (!points.length) return x;
  if (x <= points[0][0]) return points[0][1];
  const last = points[points.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0, power = 1] = points[i];
    const [x1, y1] = points[i + 1];
    if (x > x1 && i + 2 < points.length) continue;
    const span = x1 - x0;
    if (span <= 0) return y1;
    const frac = clamp((x - x0) / span, 0, 1);
    return y0 + (y1 - y0) * Math.pow(frac, power);
  }
  return last[1];
}

function simplifyPolyline(samples: readonly ResponsePoint[], maxAnchors: number, tolerance: number): ResponsePoint[] {
  if (samples.length <= 2) return samples.map(([x, y]): ResponsePoint => [x, y]);
  const kept = [0, samples.length - 1];
  while (kept.length < maxAnchors) {
    let worst = tolerance;
    let insertAt = -1;
    let pick = -1;
    for (let j = 1; j < kept.length; j++) {
      const left = kept[j - 1], right = kept[j];
      const [x0, y0] = samples[left], [x1, y1] = samples[right];
      const dx = x1 - x0;
      if (dx <= 0) continue;
      for (let i = left + 1; i < right; i++) {
        const frac = (samples[i][0] - x0) / dx;
        const dev = Math.abs(samples[i][1] - (y0 + frac * (y1 - y0)));
        if (dev > worst) {
          worst = dev;
          insertAt = j;
          pick = i;
        }
      }
    }
    if (pick < 0) break;
    kept.splice(insertAt, 0, pick);
  }
  return kept.map(i => [samples[i][0], samples[i][1]]);
}

export function isSingleUniformSegment(points: readonly ResponsePoint[]): boolean {
  return (
    points.length === 4 &&
    Math.abs(points[0][0]) < 1e-4 &&
    Math.abs(points[0][1]) < 1e-4 &&
    Math.abs(points[3][0] - 1) < 1e-4 &&
    Math.abs(points[3][1] - 1) < 1e-4 &&
    Math.abs(points[1][0] - 1 / 3) < 2e-3 &&
    Math.abs(points[2][0] - 2 / 3) < 2e-3
  );
}

/** Detect which preset and strength (0..1) a normalized I/O Bézier matches. */
export function detectIoPresetWithStrength(ioBezier: readonly ResponsePoint[]): {
  preset: CurveChoiceId;
  strength: number;
} {
  if (!ioBezier.length) return {preset: 'linear', strength: 0};

  // Check linear first across samples.
  let linearErr = 0;
  for (let i = 1; i < 16; i++) {
    const x = i / 16;
    const err = Math.abs(sampleMonotoneBezier(ioBezier, x) - x);
    if (err > linearErr) linearErr = err;
  }
  if (linearErr < 0.012) return {preset: 'linear', strength: 0};

  // Exact ray projection for uniform 4-point curves (recovers exact strength without extra JSON fields).
  if (isSingleUniformSegment(ioBezier)) {
    const dy1 = ioBezier[1][1] - linearY[0];
    const dy2 = ioBezier[2][1] - linearY[1];
    let best: {preset: Exclude<CurvePresetId, 'linear'>; strength: number; err: number} | null = null;
    for (const id of ['slow', 'fast', 's_curve'] as const) {
      const [maxY1, maxY2] = presetMaxY[id];
      const vx = maxY1 - linearY[0];
      const vy = maxY2 - linearY[1];
      const lenSq = vx * vx + vy * vy;
      const s = clamp((dy1 * vx + dy2 * vy) / lenSq, 0, 1);
      const err = Math.hypot(dy1 - s * vx, dy2 - s * vy);
      if (s >= 0.05 && err < 0.035 && (!best || err < best.err)) {
        best = {preset: id, strength: round(s, 2), err};
      }
    }
    if (best) return {preset: best.preset, strength: best.strength};
  }

  // Fallback shape matching only for very tight matches (e.g. legacy multi-segment preset tables).
  for (const id of ['slow', 'fast', 's_curve'] as const) {
    const ref = presetIoBezier(id, DEFAULT_CURVE_STRENGTH);
    let maxErr = 0;
    for (let i = 1; i < 16; i++) {
      const x = i / 16;
      const err = Math.abs(sampleMonotoneBezier(ioBezier, x) - sampleMonotoneBezier(ref, x));
      if (err > maxErr) maxErr = err;
    }
    if (maxErr < 0.005) return {preset: id, strength: DEFAULT_CURVE_STRENGTH};
  }

  return {preset: 'custom', strength: DEFAULT_CURVE_STRENGTH};
}

export function detectIoPreset(ioBezier: readonly ResponsePoint[]): CurveChoiceId {
  return detectIoPresetWithStrength(ioBezier).preset;
}

/**
 * Convert a normalized Input -> Output cubic Bézier ([0, 1] -> [0, 1]) into a valid
 * engine Acceleration Bézier ([0, fullDps] -> gain in [0.05, 10]) so that
 * `output_dps(v) = v * gain(v) = fullDps * scale * f(v / fullDps)`.
 */
export function ioBezierToGyroGainBezier(
  ioBezier: readonly ResponsePoint[],
  fullDps: number,
  maxMultiplier = 1,
): ResponsePoint[] {
  const vFull = clamp(Math.round(fullDps) || 180, 20, 2000);
  const scale = clamp(maxMultiplier || 1, 0.1, 4);

  if (isSingleUniformSegment(ioBezier)) {
    const y1 = ioBezier[1][1];
    const y2 = ioBezier[2][1];
    const rawG0 = 3 * y1 * scale;
    const rawG1 = (y1 + y2) * scale;
    const rawG2 = (y2 + 1 / 3) * scale;
    if (rawG0 >= 0.05 && rawG0 <= 10 && rawG1 >= 0.05 && rawG1 <= 10 && rawG2 >= 0.05 && rawG2 <= 10) {
      return [
        [0, round(rawG0, 4)],
        [round(vFull / 3, 2), round(rawG1, 4)],
        [round((2 * vFull) / 3, 2), round(rawG2, 4)],
        [vFull, round(scale, 4)],
      ];
    }
  }

  const steps = 128;
  const samples: ResponsePoint[] = [];
  const firstDx = ioBezier.length >= 2 ? ioBezier[1][0] - ioBezier[0][0] : 0;
  const zeroSlope = firstDx > 1e-5
    ? (ioBezier[1][1] - ioBezier[0][1]) / firstDx
    : sampleMonotoneBezier(ioBezier, 1 / 256) * 256;
  samples.push([0, round(clamp(zeroSlope * scale, 0.05, 10), 4)]);

  for (let i = 1; i <= steps; i++) {
    const x = i / steps;
    const y = sampleMonotoneBezier(ioBezier, x);
    const gain = clamp((y / x) * scale, 0.05, 10);
    samples.push([round(x * vFull, 2), round(gain, 4)]);
  }

  const knots = simplifyPolyline(samples, 14, 0.008);
  return bezierFromKnots(knots).map(([x, y]): ResponsePoint => [
    round(clamp(x, 0, 4000), 2),
    round(clamp(y, 0.05, 10), 4),
  ]);
}

/**
 * Reconstruct a normalized Input -> Output Bézier ([0, 1] -> [0, 1]) from an engine
 * Acceleration Bézier ([0, fullDps] -> gain). Exact inverse for uniform 4-point curves.
 */
export function gyroGainBezierToIoBezier(
  gainBezier: readonly ResponsePoint[],
  fallbackFullDps = 180,
): {ioBezier: ResponsePoint[]; fullDps: number; scale: number} {
  if (!gainBezier.length) {
    return {ioBezier: presetIoBezier('linear'), fullDps: clamp(fallbackFullDps, 20, 2000), scale: 1};
  }
  const last = gainBezier[gainBezier.length - 1];
  const fullDps = clamp(last[0] > 0 ? last[0] : fallbackFullDps, 20, 2000);
  const scale = clamp(last[1] > 0 ? last[1] : 1, 0.1, 4);

  if (
    gainBezier.length === 4 &&
    Math.abs(gainBezier[0][0]) < 1e-3 &&
    Math.abs(gainBezier[1][0] - fullDps / 3) < Math.max(0.5, fullDps * 0.005) &&
    Math.abs(gainBezier[2][0] - (2 * fullDps) / 3) < Math.max(0.5, fullDps * 0.005)
  ) {
    const g0 = gainBezier[0][1] / scale;
    const g1 = gainBezier[1][1] / scale;
    const g2 = gainBezier[2][1] / scale;
    const y1 = g0 / 3;
    const y2 = g1 - y1;
    const expectedG2 = y2 + 1 / 3;
    if (y1 >= -0.005 && y1 <= 1.005 && y2 >= -0.005 && y2 <= 1.005 && Math.abs(g2 - expectedG2) < 0.025) {
      return {
        ioBezier: [
          [0, 0],
          [round(1 / 3), round(clamp(y1, 0, 1))],
          [round(2 / 3), round(clamp(y2, 0, 1))],
          [1, 1],
        ],
        fullDps,
        scale,
      };
    }
  }

  const steps = 128;
  const rawOutputs: [number, number][] = [];
  let maxOut = 0;
  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    const v = x * fullDps;
    const out = v * sampleMonotoneBezier(gainBezier, v);
    if (out > maxOut) maxOut = out;
    rawOutputs.push([x, out]);
  }
  const endOut = rawOutputs[rawOutputs.length - 1][1];
  const norm = Math.max(endOut, maxOut, 1e-6);
  const samples: ResponsePoint[] = rawOutputs.map(([x, out], idx) => [
    idx === 0 ? 0 : idx === steps ? 1 : round(x, 4),
    idx === 0 ? 0 : idx === steps ? 1 : round(clamp(out / norm, 0, 1), 4),
  ]);
  const knots = simplifyPolyline(samples, 8, 0.006);
  const ioBezier = bezierFromKnots(knots).map(([x, y]): ResponsePoint => [
    round(clamp(x, 0, 1)),
    round(clamp(y, 0, 1)),
  ]);
  ioBezier[0] = [0, 0];
  ioBezier[ioBezier.length - 1] = [1, 1];
  return {ioBezier, fullDps, scale};
}

/** Build normalized Input -> Output Bézier from a preview sample array `[input_dps, output_dps, gain][]`. */
export function gyroPreviewToIoBezier(samples: readonly [number, number, number][]): ResponsePoint[] {
  if (samples.length < 2) return presetIoBezier('linear');
  const maxX = samples[samples.length - 1][0];
  const maxY = Math.max(...samples.map(s => s[1]), 1e-6);
  if (maxX <= 0) return presetIoBezier('linear');
  const normalized: ResponsePoint[] = samples.map(([x, out], idx) => [
    idx === 0 ? 0 : idx === samples.length - 1 ? 1 : round(clamp(x / maxX, 0, 1), 4),
    idx === 0 ? 0 : idx === samples.length - 1 ? 1 : round(clamp(out / maxY, 0, 1), 4),
  ]);
  const knots = simplifyPolyline(normalized, 8, 0.006);
  const io = bezierFromKnots(knots).map(([x, y]): ResponsePoint => [round(clamp(x, 0, 1)), round(clamp(y, 0, 1))]);
  io[0] = [0, 0];
  io[io.length - 1] = [1, 1];
  return io;
}

export function stickPresetToIoBezier(mode: StickCurveMode = 'linear'): ResponsePoint[] {
  if (mode === 'slow' || mode === 'fast' || mode === 's_curve' || mode === 'linear') {
    return presetIoBezier(mode);
  }
  return presetIoBezier('linear');
}

export function extractStickIoCurve(
  profile: Profile,
  source: StickCurveSource,
): {ioBezier: ResponsePoint[]; preset: CurveChoiceId; strength: number} {
  if (source === 'stick_mouse') {
    const sm = profile.stick_mouse;
    if (sm.response_model === 'bezier' && sm.response_bezier?.length) {
      const ioBezier = sm.response_bezier.map(([x, y]): ResponsePoint => [x, y]);
      return {ioBezier, ...detectIoPresetWithStrength(ioBezier)};
    }
    if (sm.response_points?.length) {
      const ioBezier = bezierFromKnots(sm.response_points);
      return {ioBezier, ...detectIoPresetWithStrength(ioBezier)};
    }
    if (sm.exponent && Math.abs(sm.exponent - 1) > 1e-3) {
      const exp = sm.exponent;
      const samples: ResponsePoint[] = Array.from({length: 65}, (_, i) => {
        const x = i / 64;
        return [round(x, 4), round(Math.pow(x, exp), 4)];
      });
      const knots = simplifyPolyline(samples, 6, 0.004);
      const ioBezier = bezierFromKnots(knots);
      ioBezier[0] = [0, 0];
      ioBezier[ioBezier.length - 1] = [1, 1];
      return {ioBezier, ...detectIoPresetWithStrength(ioBezier)};
    }
    return {ioBezier: presetIoBezier('linear'), preset: 'linear', strength: 0};
  }

  const side = source === 'left_stick' ? 'left' : 'right';
  const curve = profile.stick_curves?.[side];
  const mode = curve?.mode ?? 'linear';
  if (mode === 'bezier' && curve?.bezier?.length) {
    const ioBezier = curve.bezier.map(([x, y]): ResponsePoint => [x, y]);
    return {ioBezier, ...detectIoPresetWithStrength(ioBezier)};
  }
  if (mode === 'points' && curve?.points?.length) {
    const ioBezier = bezierFromKnots(curve.points);
    return {ioBezier, ...detectIoPresetWithStrength(ioBezier)};
  }
  if (mode === 'slow' || mode === 'fast' || mode === 's_curve' || mode === 'linear') {
    return {
      ioBezier: presetIoBezier(mode),
      preset: mode,
      strength: mode === 'linear' ? 0 : DEFAULT_CURVE_STRENGTH,
    };
  }
  const fallback = presets.linear as ResponsePoint[];
  return {ioBezier: bezierFromKnots(fallback), preset: 'linear', strength: 0};
}

export function isGainAccelBezier(points: readonly ResponsePoint[]): boolean {
  if (points.length < 4) return false;
  const last = points[points.length - 1];
  const maxGain = Math.max(...points.map(p => p[1]));
  if (last[0] > 1000 || maxGain > 3.05) return true;
  // Detect a classic 1x low-speed plateau followed by acceleration (e.g. [0,1] -> [start,1] -> ... -> [full, >1]).
  if (
    points.length >= 7 &&
    Math.abs(points[0][1] - 1) < 0.02 &&
    Math.abs(points[3][1] - 1) < 0.02 &&
    points[3][0] >= 10 &&
    last[1] > 1.05
  ) {
    return true;
  }
  return false;
}

export function gyroAccelerationToIo(acc: GyroAcceleration): {
  ioBezier: ResponsePoint[];
  preset: CurveChoiceId | 'legacy';
  strength: number;
  fullDps: number;
  scale: number;
} {
  if (acc.curve === 'bezier' && acc.bezier_points?.length) {
    if (isGainAccelBezier(acc.bezier_points)) {
      return {
        ioBezier: presetIoBezier('linear'),
        preset: 'legacy',
        strength: DEFAULT_CURVE_STRENGTH,
        fullDps: acc.full_dps || 180,
        scale: acc.fast_multiplier || 1,
      };
    }
    const {ioBezier, fullDps, scale} = gyroGainBezierToIoBezier(acc.bezier_points, acc.full_dps || 180);
    return {ioBezier, ...detectIoPresetWithStrength(ioBezier), fullDps, scale};
  }
  if (acc.curve === 'linear' && acc.fast_multiplier <= 1) {
    return {ioBezier: presetIoBezier('linear'), preset: 'linear', strength: 0, fullDps: acc.full_dps || 180, scale: 1};
  }
  return {
    ioBezier: presetIoBezier('linear'),
    preset: 'legacy',
    strength: DEFAULT_CURVE_STRENGTH,
    fullDps: acc.full_dps || 180,
    scale: acc.fast_multiplier || 1,
  };
}

/** Build SVG path data in a 100x100 viewBox for a normalized Input -> Output Bézier. */
export function ioBezierSvgPath(points: readonly ResponsePoint[]): string {
  if (!points.length) return 'M0 100 L100 0';
  const pt = (p: ResponsePoint) => `${round(p[0] * 100, 2)} ${round((1 - p[1]) * 100, 2)}`;
  let d = `M${pt(points[0])}`;
  for (let i = 1; i + 2 < points.length; i += 3) {
    d += ` C${pt(points[i])} ${pt(points[i + 1])} ${pt(points[i + 2])}`;
  }
  return d;
}
