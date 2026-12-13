import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_CONFIG, FREQUENCY_REGIONS } from '../js/config.js';
import { HarmonicCascade } from '../js/visual/HarmonicCascade.js';
import { HarmonicLines } from '../js/visual/HarmonicLines.js';
import { CymaticsOverlay } from '../js/visual/CymaticsOverlay.js';
import { SpectrumArc } from '../js/visual/SpectrumArc.js';
import { ResonanceRings } from '../js/visual/ResonanceRings.js';
import { resizeCanvas } from '../js/visual/Effects.js';

test('cascade includes exactly 2000 Hz in Crown while excluding out-of-range harmonics', () => {
  const cascade = new HarmonicCascade();
  cascade.update([{ present: true, frequency: 2000, harmonic: 5, amplitude: .9 }], 400);
  assert.equal(cascade.cascadeLines.length, 1);
  assert.equal(cascade.cascadeLines[0].from, 'throat');
  assert.equal(cascade.cascadeLines[0].to, 'crown');
  assert.equal(cascade.getRegionForFrequency(2000.01), null);
});

test('harmonic lines use measured pitch while a previous lower note is still decaying', () => {
  const lines = Object.assign(Object.create(HarmonicLines.prototype), {
    container: {}, pathsGroup: {}, lines: new Map(), regionOrder: Object.keys(FREQUENCY_REGIONS),
  });
  const connections = [];
  lines.drawLinePair = (source, target) => connections.push([source, target]);
  lines.update({ thirdEye: .7 }, { root: .88, heart: .3 }, {}, 'heart');
  assert.deepEqual(connections, [['heart', 'thirdEye']]);
});

test('cymatics follows the same note at consistent speed on 30, 60 and 120 Hz displays', () => {
  const byRate = [30, 60, 120].map(rate => {
    const overlay = new CymaticsOverlay({ positionMode: 'region' });
    overlay.update(65, .6, 'root', 0);
    for (let i = 0; i < rate / 2; i++) overlay.update(440, .8, 'throat', 1000 / rate);
    return [overlay.currentFrequency, overlay.currentAmplitude, overlay.position.y];
  });
  for (const values of byRate.slice(1)) {
    values.forEach((value, i) => assert.ok(Math.abs(value - byRate[0][i]) < 1e-8));
  }
});

test('a fresh cymatics pattern starts on the new sound after a reset', () => {
  const overlay = new CymaticsOverlay({ positionMode: 'region' });
  overlay.update(65, .95, 'root');
  overlay.reset();
  overlay.update(440, .75, 'throat');
  assert.deepEqual(overlay.position, overlay.regionPositions.throat);
});

test('spectrum retains narrow peaks between display samples and follows rotated body anchors', () => {
  const names = Object.keys(FREQUENCY_REGIONS);
  const arc = Object.assign(Object.create(SpectrumArc.prototype), {
    numBands: 64, audioConfig: AUDIO_CONFIG, smoothedData: Array(64).fill(0), stops: [],
    regionXPositions: Object.fromEntries(names.map((name, i) => [name, 150 + i * 4])),
    regionYPositions: Object.fromEntries(names.map((name, i) => [name, 350 - i * 30])),
  });
  const bins = Array.from({ length: 2001 }, (_, frequency) => ({
    frequency, amplitude: frequency === 711 ? .92 : frequency === 1500 ? .6 : frequency === 2000 ? .8 : 0,
  }));
  const { right, left } = arc.getArcPoints();
  assert.equal(right.length, 7);
  right.forEach((p, i) => assert.equal((p.x + left[i].x) / 2, arc.regionXPositions[names[i]]));
  const silent = arc.buildPathData(right);
  arc.smoothedData = arc.downsampleFrequencyData(bins);
  assert.equal(Math.max(...arc.smoothedData), .92);
  assert.ok(arc.smoothedData.slice(56, -1).includes(.6));
  assert.equal(arc.smoothedData.at(-1), .8);
  assert.notEqual(arc.buildPathData(right), silent);
  assert.doesNotMatch(arc.buildPathData(left, -1), /NaN|undefined/);
});

test('all 336 in-range FFT bins can drive the 64-band visualization individually', () => {
  const arc = Object.assign(Object.create(SpectrumArc.prototype), {
    numBands: 64, audioConfig: AUDIO_CONFIG,
  });
  const binWidth = 48000 / 8192;
  const bins = Array.from({ length: 336 }, (_, i) => ({ frequency: (i + 6) * binWidth, amplitude: 0 }));
  for (const bin of bins) {
    bin.amplitude = .9;
    const bands = arc.downsampleFrequencyData(bins);
    assert.equal(bands.filter(Boolean).length, 1, `isolated peak at ${bin.frequency} Hz`);
    assert.equal(Math.max(...bands), .9);
    bin.amplitude = 0;
  }
});

test('in-flight resonance rings follow a moved region', () => {
  const attrs = {};
  const bloom = { startTime: 0, resonance: .8, element: { setAttribute(key, value) { attrs[key] = value; } } };
  const rings = Object.assign(Object.create(ResonanceRings.prototype), {
    config: { bloomDuration: 1000, minRadius: 2, maxRadius: 50, maxOpacity: .4, strokeWidth: 1.5 },
    activeBlooms: { heart: [bloom] }, regionCenterCache: { heart: { x: 70, y: 120 } },
  });
  rings.updateBlooms('heart', 250);
  assert.deepEqual([attrs.cx, attrs.cy], [70, 120]);
  rings.regionCenterCache.heart = { x: 105, y: 85 };
  rings.updateBlooms('heart', 500);
  assert.deepEqual([attrs.cx, attrs.cy], [105, 85]);
});

test('canvas stores match the stage on layout-only resizes and avoid duplicate allocations', t => {
  const previous = globalThis.window;
  globalThis.window = { devicePixelRatio: 3 };
  t.after(() => { globalThis.window = previous; });
  const rect = { width: 350, height: 600 };
  const transforms = [];
  const effect = { canvas: { parentElement: { getBoundingClientRect: () => rect } },
    ctx: { setTransform(...args) { transforms.push(args); } } };
  resizeCanvas(effect);
  resizeCanvas(effect);
  assert.equal(transforms.length, 1);
  assert.deepEqual([effect.canvas.width, effect.canvas.height], [700, 1200]);
  rect.height = 431;
  resizeCanvas(effect);
  assert.deepEqual([effect.width, effect.height, effect.canvas.height], [350, 431, 862]);
  assert.equal(transforms.length, 2);
});
