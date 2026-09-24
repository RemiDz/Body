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
