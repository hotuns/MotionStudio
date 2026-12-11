import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const compiled = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/response-curve.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
});

const {
  presetIoBezier,
  sampleMonotoneBezier,
  detectIoPreset,
  detectIoPresetWithStrength,
  ioBezierToGyroGainBezier,
  gyroGainBezierToIoBezier,
  isGainAccelBezier,
  extractStickIoCurve,
} = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('isGainAccelBezier distinguishes 1x-plateau acceleration curves from unified I/O shape curves', () => {
  const shapeSlow = ioBezierToGyroGainBezier(presetIoBezier('slow', 0.6), 180, 1);
  assert.equal(isGainAccelBezier(shapeSlow), false);

  // Classic RawAccel 0-40 deg/s 1x plateau -> 180 deg/s 1.6x
  const plateauAccel = [
    [0, 1], [13.3, 1], [26.7, 1], [40, 1],
    [86.7, 1.2], [133.3, 1.4], [180, 1.6],
  ];
  assert.equal(isGainAccelBezier(plateauAccel), true);
});

test('parameterized preset strength round-trips losslessly through gyro gain Bezier', () => {
  for (const preset of ['slow', 'fast', 's_curve']) {
    for (const strength of [0.2, 0.5, 0.75, 1.0]) {
      const io = presetIoBezier(preset, strength);
      const detected = detectIoPresetWithStrength(io);
      assert.equal(detected.preset, preset);
      assert.ok(Math.abs(detected.strength - strength) <= 0.01, `${preset} @ ${strength}: got ${detected.strength}`);

      const gain = ioBezierToGyroGainBezier(io, 180, 1);
      assert.equal(gain.length, 4);
      const back = gyroGainBezierToIoBezier(gain, 180);
      const detectedBack = detectIoPresetWithStrength(back.ioBezier);
      assert.equal(detectedBack.preset, preset);
      assert.ok(Math.abs(detectedBack.strength - strength) <= 0.01, `round-trip ${preset} @ ${strength}: got ${detectedBack.strength}`);
    }
  }
});

test('preset I/O Beziers match stick curve shapes and round-trip losslessly through gyro gain Bezier', () => {
  for (const preset of ['linear', 'slow', 'fast', 's_curve']) {
    const io = presetIoBezier(preset);
    assert.equal(detectIoPreset(io), preset);

    const gainBezier = ioBezierToGyroGainBezier(io, 240, 1.5);
    assert.equal(gainBezier.length, 4);
    assert.equal(gainBezier[0][0], 0);
    assert.equal(gainBezier[3][0], 240);
    assert.equal(gainBezier[3][1], 1.5);

    // Check output(v) / (240 * 1.5) == io(v / 240) across the full speed range.
    for (let i = 1; i <= 10; i++) {
      const x = i / 10;
      const v = x * 240;
      const gain = sampleMonotoneBezier(gainBezier, v);
      const outNormalized = (v * gain) / (240 * 1.5);
      const expected = sampleMonotoneBezier(io, x);
      assert.ok(
        Math.abs(outNormalized - expected) < 0.002,
        `${preset} at x=${x}: got ${outNormalized}, expected ${expected}`,
      );
    }

    const back = gyroGainBezierToIoBezier(gainBezier, 240);
    assert.equal(back.fullDps, 240);
    assert.equal(back.scale, 1.5);
    assert.equal(detectIoPreset(back.ioBezier), preset);
  }
});

test('multi-anchor custom I/O curve converts to valid monotone-X gyro gain Bezier and keeps shape', () => {
  const customIo = [
    [0, 0], [0.15, 0.05], [0.35, 0.1], [0.5, 0.25],
    [0.65, 0.45], [0.85, 0.9], [1, 1],
  ];
  assert.equal(detectIoPreset(customIo), 'custom');

  const gainBezier = ioBezierToGyroGainBezier(customIo, 300, 1.2);
  assert.equal((gainBezier.length - 1) % 3, 0);
  assert.ok(gainBezier.length >= 4 && gainBezier.length <= 94);
  for (let i = 0; i + 3 < gainBezier.length; i += 3) {
    assert.ok(gainBezier[i + 3][0] > gainBezier[i][0], 'segment X must increase');
  }
  for (const [x, y] of gainBezier) {
    assert.ok(x >= 0 && x <= 4000, `x=${x} out of bounds`);
    assert.ok(y >= 0.05 && y <= 10, `y=${y} out of bounds`);
  }

  for (let i = 1; i <= 10; i++) {
    const x = i / 10;
    const v = x * 300;
    const outNormalized = (v * sampleMonotoneBezier(gainBezier, v)) / (300 * 1.2);
    const expected = sampleMonotoneBezier(customIo, x);
    assert.ok(Math.abs(outNormalized - expected) < 0.02, `custom at x=${x}: got ${outNormalized}, expected ${expected}`);
  }
});

test('extractStickIoCurve extracts right stick preset, custom bezier, and stick mouse exponent', () => {
  const profile = {
    stick_curves: {
      right: {mode: 'slow'},
      left: {mode: 'bezier', bezier: [[0, 0], [0.2, 0.05], [0.8, 0.95], [1, 1]]},
    },
    stick_mouse: {enabled: true, stick: 'right', speed: 1200, deadzone: 0.08, exponent: 2},
  };

  const right = extractStickIoCurve(profile, 'right_stick');
  assert.equal(right.preset, 'slow');

  const left = extractStickIoCurve(profile, 'left_stick');
  assert.equal(left.preset, 'custom');
  assert.equal(left.ioBezier.length, 4);

  const mouse = extractStickIoCurve(profile, 'stick_mouse');
  assert.ok(Math.abs(sampleMonotoneBezier(mouse.ioBezier, 0.5) - 0.25) < 0.01);
});
