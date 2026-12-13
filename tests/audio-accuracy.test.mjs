import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioAnalyzer } from '../js/audio/AudioAnalyzer.js';
import { NoiseGate } from '../js/audio/NoiseGate.js';

const formats = [[44100, 4096], [48000, 4096], [44100, 8192], [48000, 8192], [96000, 8192]];

// Generate independent time and frequency data for a steady AnalyserNode
// frame. Use a Blackman window and the Goertzel recurrence to compute just
// the DFT bins the analyzer reads, without a browser or external library.
function frame(tones, sampleRate = 48000, fftSize = 4096, phase = 0.3, noise = 0) {
  const samples = new Float32Array(fftSize);
  const windowed = new Float64Array(fftSize);
  const bins = new Float32Array(fftSize / 2).fill(-Infinity);
  let seed = 42;
  for (let i = 0; i < fftSize; i++) {
    const t = 2 * Math.PI * i;
    seed = (1664525 * seed + 1013904223) >>> 0;
    samples[i] = noise * (seed / 0x80000000 - 1);
    for (const [frequency, amplitude] of tones) {
      samples[i] += amplitude * Math.sin(t * frequency / sampleRate + phase);
    }
    windowed[i] = samples[i] * (0.42 - 0.5 * Math.cos(t / fftSize) + 0.08 * Math.cos(2 * t / fftSize));
  }
  for (let k = 0; k <= Math.ceil(2000 * fftSize / sampleRate) + 2; k++) {
    const c = 2 * Math.cos(2 * Math.PI * k / fftSize);
    let a = 0, b = 0;
    for (const x of windowed) {
      const next = x + c * a - b;
      b = a;
      a = next;
    }
    bins[k] = 10 * Math.log10(Math.max(0, a * a + b * b - c * a * b) / fftSize ** 2);
  }
  return { samples, bins, sampleRate };
}

function read(analyzer, { samples, bins, sampleRate }) {
  Object.assign(analyzer, {
    isInitialized: true, isActive: true, audioContext: { sampleRate },
    timeData: new Float32Array(samples.length), frequencyData: new Float32Array(bins.length),
    analyser: {
      fftSize: samples.length,
      getFloatTimeDomainData: data => data.set(samples),
      getFloatFrequencyData: data => data.set(bins)
    }
  });
  return analyzer.analyze();
}

function expectPitch(result, expected, tolerance = 0.1) {
  assert.ok(Math.abs(result.dominantFrequency - expected) < tolerance,
    `expected ${expected} Hz, got ${result.dominantFrequency} Hz at ${result.sampleRate} Hz, ${result.binSize} Hz/bin`);
}

test('steady tones cover both endpoints, low drones and the upper octave at common sample rates', () => {
  for (const [sampleRate, fftSize] of formats) {
    for (const frequency of [30, 31, 32.7, 40, 55, 65.406, 98, 110, 128, 165, 196, 220, 247,
      261.63, 330, 370, 432, 440, 494, 520, 740, 880, 1000, 1500, 1999.9, 2000]) {
      const result = read(new AudioAnalyzer(), frame([[frequency, 0.8]], sampleRate, fftSize));
      expectPitch(result, frequency);
      assert.equal(result.isActive, true);
      if ([98, 165, 247, 370, 494, 740].includes(frequency)) {
        assert.equal(result.dominantFrequency, frequency, 'shared edge must map to the upper region');
      }
    }
  }
});

test('high-rate interfaces reserve enough samples to resolve a 30 Hz drone', () => {
  for (const sampleRate of [48000, 96000, 192000]) {
    const analyzer = new AudioAnalyzer({ fftSize: 4096 });
    analyzer.audioContext = { sampleRate, createAnalyser: () => ({}) };
    const node = analyzer._createAnalyser();
    assert.equal(node.fftSize, 4096 * sampleRate / 48000);
    expectPitch(read(analyzer, frame([[30, 0.5]], sampleRate, node.fftSize)), 30);
  }
});

test('a short zero-padded tail does not bend the final low note', () => {
  const analyzer = new AudioAnalyzer();
  analyzer.audioContext = { sampleRate: 48000 };
  analyzer.timeData = frame([[55, 0.8]]).samples;
  analyzer.timeData.fill(0, -64);
  assert.ok(Math.abs(analyzer.autocorrelationPitch(55).frequency - 55) <= 0.01);
});

test('peaks outside the band stay out, an exact half-bin tone yields one peak', () => {
  for (const frequency of [29.9, 2000.1]) {
    const result = read(new AudioAnalyzer(), frame([[frequency, 0.8]]));
    assert.equal(result.isActive, false);
  }
  const analyzer = new AudioAnalyzer();
  analyzer.frequencyData = new Float32Array(100).fill(-100);
  analyzer.frequencyData[43] = analyzer.frequencyData[44] = -12;
  assert.deepEqual(analyzer.findPeaks(10).map(p => p.frequency), [435]);
});

test('harmonic evidence can reveal a faint or missing fundamental, unrelated peaks cannot create one', () => {
  for (const [tones, expected] of [
    [[[110, 0.03], [220, 0.5], [330, 0.4]], 110],
    [[[220, 0.5], [330, 0.4]], 110],
    [[[110, 0.5], [220, 0.04], [330, 0.01]], 110],
    [Array.from({ length: 10 }, (_, i) => [65 * (i + 1), 0.08]), 65],
    [[[220, 0.5], [280, 0.35]], 220],
    [[[440, 0.5], [110, 0.012]], 440]
  ]) {
    expectPitch(read(new AudioAnalyzer(), frame(tones)), expected);
  }
});

test('calibration receives the measured level of quiet peaks below the existing threshold', () => {
  const quiet = read(new AudioAnalyzer({ noiseFloor: -50 }), frame([[440, 0.002]]));
  assert.equal(quiet.isActive, false);
  assert.equal(quiet.peaks.length, 0);
  assert.ok(Math.abs(quiet.dominantDb - 20 * Math.log10(0.002 * 0.21)) < 0.15);
});

test('gain and gate changes do not turn weak incidental peaks into a different octave', () => {
  for (const noiseFloor of [-55, -65, -75]) {
    for (const gain of [1, 2, 4]) {
      const tone = frame([[440, 0.5 * gain], [110, 0.012 * gain]]);
      expectPitch(read(new AudioAnalyzer({ noiseFloor }), tone), 440);
    }
  }
  // A weak noise peak near 880 Hz must not drag a measured A4 off pitch.
  expectPitch(read(new AudioAnalyzer(), frame([[440, 0.15]], 44100, 4096, 0.3, 0.2)), 440, 0.3);
});

test('a change of note does not invent a pitch between notes or retain stale harmonics in silence', () => {
  const analyzer = new AudioAnalyzer();
  const note = frame([[220, 0.5], [440, 0.25]]);
  for (let i = 0; i < 10; i++) read(analyzer, note);
  const next = read(analyzer, frame([[440, 0.5]]));
  expectPitch(next, 440);
  assert.ok(Math.abs(next.harmonicProfile[0].frequency - next.dominantFrequency) < 0.1);
  const quiet = read(analyzer, frame([]));
  assert.equal(quiet.dominantFrequency, 0);
  assert.equal(quiet.fundamentalConfidence, 0);
  assert.deepEqual(quiet.harmonicProfile, []);
  expectPitch(read(analyzer, frame([[130.813, 0.5]])), 130.813);
});

test('FFT history cannot turn a new octave, fifth or tuning reference into an intermediate note', () => {
  for (const [from, to] of [[220, 440], [440, 660], [432, 440]]) {
    const analyzer = new AudioAnalyzer();
    analyzer.audioContext = { sampleRate: 48000, createAnalyser: () => ({}) };
    const { smoothingTimeConstant: retain, fftSize } = analyzer._createAnalyser();
    const previous = frame([[from, 0.6]], 48000, fftSize);
    const next = frame([[to, 0.6]], 48000, fftSize);
    read(analyzer, previous);
    // Web Audio smooths linear magnitudes before converting to dB.
    for (let i = 0; i < next.bins.length; i++) {
      const old = 10 ** (previous.bins[i] / 20);
      const current = 10 ** (next.bins[i] / 20);
      next.bins[i] = 20 * Math.log10(retain * old + (1 - retain) * current);
    }
    expectPitch(read(analyzer, next), to);
  }
});

test('a fifth played in succession does not imply a missing fundamental inside one FFT window', () => {
  const analyzer = new AudioAnalyzer();
  const first = frame([[440, 0.7]]), second = frame([[660, 0.7]]);
  analyzer.audioContext = { sampleRate: first.sampleRate };
  analyzer.timeData = first.samples;
  analyzer.timeData.set(second.samples.subarray(2048), 2048);
  const peaks = [{ frequency: 440, amplitude: 0.75 }, { frequency: 660, amplitude: 0.7 }];
  assert.equal(analyzer.estimateFundamentalFromPeaks(peaks).frequency, 440);
});

test('silence defeats FFT smoothing and cannot hold the gate open at the lowest setting', () => {
  const analyzer = new AudioAnalyzer({ noiseFloor: -80 });
  const stale = frame([[440, 0.1]]);
  stale.samples.fill(0);
  const quiet = read(analyzer, stale);
  assert.equal(quiet.isActive, false);
  assert.ok(Number.isFinite(quiet.dominantDb) && quiet.dominantDb < -80);
  assert.equal(new NoiseGate({ threshold: -80 }).process(quiet.dominantDb).isOpen, false);
});

test('a broad noise spectrum can light the body without inventing a stable pitch', () => {
  for (const [sampleRate, fftSize] of formats) {
    for (let step = 1; step <= 10; step++) {
      const result = read(new AudioAnalyzer(), frame([], sampleRate, fftSize, 0, step / 10));
      if (step >= 5) assert.equal(result.isActive, true);
      assert.equal(result.dominantFrequency, 0);
      assert.deepEqual(result.harmonicProfile, []);
    }
  }
});

test('gate attack and release measure continuous signal time and digital silence is recoverable', t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const gate = new NoiseGate({ attackTime: 30, releaseTime: 50, holdTime: 0 });
  assert.equal(gate.process(-25).isOpen, false);
  now += 20;
  assert.equal(gate.process(-25).isOpen, false);
  now += 10;
  const open = gate.process(-25);
  assert.equal(open.isOpen, true);
  assert.equal(open.peak, -25);
  now += 1000;
  for (let i = 0; i < 5; i++) assert.equal(gate.process(-Infinity).isOpen, true);
  now += 50;
  assert.equal(gate.process(-Infinity).isOpen, false);
  for (let i = 0; i < 5; i++) gate.process(-25);
  now += 30;
  assert.equal(gate.process(-25).isOpen, true);
});

test('a short note after digital silence can cross the gate during its attack', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const gate = new NoiseGate();
  for (let i = 0; i < 5; i++) gate.process(-120);
  assert.equal(gate.process(-30).isOpen, false);
  now += 16;
  assert.equal(gate.process(-30).isOpen, true);
});

test('restarting gate calibration cancels the previous timeout and promise', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = new NoiseGate();
  const first = gate.startCalibration();
  t.mock.timers.tick(1000);
  const second = gate.startCalibration();
  assert.equal((await first).cancelled, true);
  t.mock.timers.tick(2000);
  assert.equal(gate.isCalibrating, true);
  gate.cancelCalibration();
  assert.equal((await second).cancelled, true);
});
