import test from 'node:test';
import assert from 'node:assert/strict';
import { getRegionForFrequency, getAffectedRegions } from '../js/config.js';
import { FrequencyMapper } from '../js/audio/FrequencyMapper.js';
import { AudioAnalyzer } from '../js/audio/AudioAnalyzer.js';

test('labels, body mapping, and reference helpers agree at every shared boundary', () => {
  const mapper = new FrequencyMapper();
  for (const [frequency, expected] of [[30, 'root'], [98, 'sacral'], [165, 'solar'],
    [247, 'heart'], [370, 'throat'], [494, 'thirdEye'], [740, 'crown'], [2000, 'crown']]) {
    assert.equal(getRegionForFrequency(frequency)?.name, expected, `label at ${frequency} Hz`);
    assert.equal(mapper.getRegionNameForFrequency(frequency), expected, `body at ${frequency} Hz`);
    assert.equal(mapper.getRegionForFrequency(frequency)?.name, expected);
    assert.equal(getAffectedRegions(frequency)[0]?.name, expected);
  }
});

test('the advertised upper frequency remains visible on the body', () => {
  const mapper = new FrequencyMapper();
  mapper.processPeak({ frequency: 2000, amplitude: 1 });
  assert.ok(mapper.targetIntensities.crown > 0);
});

test('a quieter sustained note fades to its new level without dipping below it', () => {
  const mapper = new FrequencyMapper();
  mapper.intensities.root = 0.9;
  const result = mapper.update({ isActive: true, peaks: [{ frequency: 65, amplitude: 0.5 }] }, 350);
  assert.ok(result.root >= 0.6, `unexpected dip to ${result.root}`);
  assert.ok(result.root < 0.9);
  for (let i = 0; i < 120; i++) mapper.update({ isActive: true, peaks: [{ frequency: 65, amplitude: 0.5 }] });
  assert.ok(Math.abs(mapper.intensities.root - 0.6) < 0.002);
});

test('the low-frequency range is detectable with the iPad FFT size', () => {
  const analyser = new AudioAnalyzer();
  analyser.frequencyData = new Float32Array(2048).fill(-100);
  analyser.frequencyData[2] = -60;
  analyser.frequencyData[3] = -20;
  analyser.frequencyData[4] = -60;
  const peaks = analyser.findPeaks(44100 / 4096);
  assert.equal(peaks.length, 1);
  assert.ok(peaks[0].frequency >= 30 && peaks[0].frequency < 40);
});

test('out-of-range and non-finite frequencies do not activate a region', () => {
  const mapper = new FrequencyMapper();
  for (const f of [0, 29.9, 2000.1, Infinity, NaN]) {
    assert.equal(getRegionForFrequency(f), null);
    assert.equal(mapper.getRegionNameForFrequency(f), null);
  }
});

test('high notes outside the measured harmonic profile remain audible on the map', () => {
  const mapper = new FrequencyMapper();
  const analyzer = new AudioAnalyzer();
  const peaks = [{ frequency: 65, amplitude: 0.8 }, { frequency: 130, amplitude: 0.7 },
    { frequency: 1020, amplitude: 0.6 }];
  const harmonicProfile = analyzer.buildHarmonicProfile(65, peaks);
  mapper.update({ isActive: true, peaks, dominantFrequency: 65, fundamentalConfidence: 1, harmonicProfile });
  assert.ok(mapper.targetIntensities.crown > 0.5);
  assert.ok(Math.abs(mapper.targetIntensities.sacral - 0.7 * 1.2 * 0.5 / Math.sqrt(2)) < 1e-6);
});

test('a shared edge blends both sides continuously even with off-centre reference notes', () => {
  const mapper = new FrequencyMapper();
  for (const edge of [98, 165, 247, 370, 494, 740]) {
    mapper.reset();
    mapper.processPeak({ frequency: edge - 0.001, amplitude: 1 });
    const below = { ...mapper.targetIntensities };
    mapper.reset();
    mapper.processPeak({ frequency: edge, amplitude: 1 });
    for (const [region, intensity] of Object.entries(mapper.targetIntensities)) {
      assert.ok(Math.abs(below[region] - intensity) < 0.001, `${edge} Hz in ${region}`);
    }
  }
});

test('a confident new note can take over before the previous glow fades', () => {
  const mapper = new FrequencyMapper();
  const play = frequency => {
    mapper.update({ isActive: true, dominantFrequency: frequency, fundamentalConfidence: 1,
      peaks: [{ frequency, amplitude: 1 }] }, 100);
    return mapper.getDominantRegion()?.name;
  };
  assert.equal(play(65), 'root');
  assert.equal(play(440), 'throat');
});


test('real harmonic profiles preserve both the pitch and overtone blends at every shared edge', () => {
  const mapper = new FrequencyMapper();
  const analyzer = new AudioAnalyzer();
  const measure = (frequency, order) => {
    mapper.reset();
    const fundamental = frequency / order;
    const peaks = [{ frequency, amplitude: 1 }];
    if (order === 2) peaks.push({ frequency: fundamental, amplitude: 0.1 });
    const harmonicProfile = analyzer.buildHarmonicProfile(fundamental, peaks);
    mapper.update({ isActive: true, peaks, dominantFrequency: fundamental, fundamentalConfidence: 1, harmonicProfile });
    return { ...mapper.targetIntensities };
  };
  for (const edge of [98, 165, 247, 370, 494, 740]) {
    for (const order of [1, 2]) {
      const below = measure(edge - 0.01, order);
      const above = measure(edge, order);
      for (const region of Object.keys(above)) {
        assert.ok(Math.abs(above[region] - below[region]) < 0.002, `jump at ${edge} Hz in ${region}`);
      }
      const lower = getRegionForFrequency(edge - 0.01).name;
      const upper = getRegionForFrequency(edge).name;
      assert.ok(above[upper] > 0.15);
      assert.equal(above[lower], above[upper]);
    }
  }
});
