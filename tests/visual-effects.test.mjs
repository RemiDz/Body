import test from 'node:test';
import assert from 'node:assert/strict';
import { FREQUENCY_REGIONS } from '../js/config.js';
import { HarmonicCascade } from '../js/visual/HarmonicCascade.js';
import { HarmonicLines } from '../js/visual/HarmonicLines.js';
import { CymaticsOverlay } from '../js/visual/CymaticsOverlay.js';
import { SpectrumMeter } from '../js/visual/SpectrumMeter.js';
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

test('the source meter keeps narrow peaks and separates the highest overtones', () => {
  const meter = new SpectrumMeter({ setAttribute() {} });
  const bins = Array.from({ length: 2001 }, (_, frequency) => ({
    frequency, amplitude: frequency === 711 ? .92 : frequency === 1500 ? .6 : frequency === 2000 ? .8 : 0,
  }));
  const bands = meter.downsampleFrequencyData(bins);
  assert.equal(Math.max(...bands), .92);
  assert.ok(bands.slice(56, -1).includes(.6));
  assert.equal(bands.at(-1), .8);
});

test('the meter stays inside its viewBox with every band active and clears on silence', () => {
  const attrs = {};
  const meter = new SpectrumMeter({ setAttribute(k, v) { attrs[k] = v; } });
  const quiet = attrs.d;
  const bins = Array.from({ length: 2001 }, (_, frequency) => ({ frequency, amplitude: 1 }));
  meter.update({ getFrequencyRange: () => bins }, 0);
  assert.notEqual(attrs.d, quiet);
  meter.update({ getFrequencyRange: () => bins }, 500);
  const strokes = [...attrs.d.matchAll(/M([\d.]+) (\d+)v(\d+)/g)];
  assert.equal(strokes.length, 64);
  for (const [, x, y, h] of strokes) {
    assert.ok(+x > 0 && +x < 192);
    assert.ok(+y >= 1 && +h > 0 && +y + +h <= 27);
  }
  meter.clear();
  assert.equal(attrs.d, quiet);
  meter.update({ getFrequencyRange: () => [{ frequency: 65, amplitude: .9 }] }, 501);
  assert.equal(meter.levels.filter(Boolean).length, 1, 'no levels left over from the previous source');
});

test('a high note cannot clip the cymatics pattern at the stage edge', () => {
  const cymatics = new CymaticsOverlay({ positionMode: 'region' });
  cymatics.width = 360;
  cymatics.height = 280;
  cymatics.update(1047, 1, 'crown', 500);
  for (const [x, y] of [[180, 8], [5, 65], [350, 50], [169, 267]]) {
    const radius = cymatics.patternRadius(x, y);
    assert.ok(radius > 0 && radius < Math.min(x, 360 - x, y, 280 - y));
  }
  assert.equal(cymatics.patternRadius(20, -20), 0);
  cymatics.update(0, .9, 'throat', 1500);
  assert.ok(cymatics.currentAmplitude < .01, 'broad noise does not draw a false pitched pattern');
});

test('all 336 in-range FFT bins can drive the 64-band visualization individually', () => {
  const meter = new SpectrumMeter({ setAttribute() {} });
  const binWidth = 48000 / 8192;
  const bins = Array.from({ length: 336 }, (_, i) => ({ frequency: (i + 6) * binWidth, amplitude: 0 }));
  for (const bin of bins) {
    bin.amplitude = .9;
    const bands = meter.downsampleFrequencyData(bins);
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
