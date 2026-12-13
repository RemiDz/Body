import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionRecorder } from '../js/ui/SessionRecorder.js';
import { SessionSummary } from '../js/ui/SessionSummary.js';
import { WakeLock } from '../js/ui/WakeLock.js';
import { Calibration } from '../js/ui/Calibration.js';

test('region activation cannot exceed elapsed recording time on the first frame', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const recorder = new SessionRecorder();
  recorder.start(); now = 1;
  recorder.record({ heart: 0.7 }, 330, 20);
  recorder.stop();
  const heart = recorder.getSummary().regions.heart;
  assert.equal(heart.activationPercent, 100);
  assert.equal(heart.activationMs, 1);
});

test('hour-long region charts have bounded SVG cost and preserve all raw samples', () => {
  const names = Object.keys(new SessionRecorder().regions);
  const levels = Object.fromEntries(names.map(name => [name, 0.3]));
  const history = Array.from({ length: 7200 }, (_, i) => ({ time: i * 500, regions: levels }));
  const svg = new SessionSummary().buildTimeline(history, 3600000);
  assert.ok(svg.match(/<rect/g).length < 1700);
  assert.match(svg, /60:00/);
  assert.doesNotMatch(svg, /NaN|Infinity/);
  assert.equal(history.length, 7200);
});

test('slow frames do not shorten sustained activity or count a pause as sound', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const recorder = new SessionRecorder();
  recorder.start();
  for (let i = 0; i < 5; i++) {
    now += 200;
    recorder.record({ throat: .7 }, 440);
    if (i === 2) { recorder.pause(); now += 3000; recorder.resume(); }
  }
  recorder.stop();
  const summary = recorder.getSummary();
  assert.equal(summary.totalDurationMs, 1000);
  assert.equal(summary.regions.throat.activationMs, 1000);
  assert.equal(summary.regions.throat.activationPercent, 100);
});

test('stale wake locks cannot replace or release the active session’s sentinel', async () => {
  globalThis.document = new EventTarget();
  const pending = [];
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
    request: () => new Promise(resolve => pending.push(resolve))
  } });
  const sentinel = () => Object.assign(new EventTarget(), {
    released: false, async release() { this.released = true; this.dispatchEvent(new Event('release')); }
  });
  const lock = new WakeLock(), previous = sentinel(), current = sentinel();
  const first = lock.acquire();
  await lock.release();
  const next = lock.acquire();
  pending[1](current); await next;
  pending[0](previous); await first;
  assert.equal(lock.wakeLock, current);
  assert.equal(previous.released, true);
  assert.equal(lock.isActive, true);
  await lock.release();
  assert.equal(current.released, true);
  assert.equal(lock.isActive, false);
});

test('malformed stored values are ignored individually and valid settings match slider limits', () => {
  const calibration = new Calibration(), originalGain = calibration.gain;
  globalThis.localStorage = { getItem: () => JSON.stringify({
    gain: 'invalid', noiseFloor: -80, glowIntensity: 3, colorTheme: 'invalid theme',
    particlesEnabled: 'true', tunerEnabled: true, vizPreset: 'dramatic'
  }) };
  const restored = calibration.loadSettings();
  assert.equal(restored.gain, originalGain);
  assert.equal(restored.noiseFloor, -75);
  assert.equal(restored.glowIntensity, 2);
  assert.equal(restored.colorTheme, 'default');
  assert.equal(restored.particlesEnabled, true);
  assert.equal(restored.tunerEnabled, true);
  assert.equal(restored.vizPreset, 'dramatic');
  let updated;
  calibration.onSettingsChange = (all, changed) => { updated = changed; };
  calibration.setGain(2);
  assert.deepEqual(updated, { gain: 2 });
});

test('calibration accounts for the gain change without treating a lone knock as the ambient level', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const calibration = new Calibration({ defaultGain: 1 });
  const result = calibration.startCalibration();
  for (let i = 1; i <= 30; i++) {
    now = i * 100;
    calibration.processSample(i === 10 ? -10 : -60);
  }
  const settings = await result;
  assert.equal(settings.gain, 1.5);
  assert.equal(settings.noiseFloor, Math.round(-60 + 5 + 20 * Math.log10(settings.gain)));
});

test('a microphone providing only digital silence cannot overwrite a valid calibration', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const calibration = new Calibration({ defaultGain: 1.4, noiseFloor: -52 });
  const original = calibration.getSettings();
  const result = calibration.startCalibration();
  for (let i = 1; i <= 30; i++) {
    now = i * 100;
    calibration.processSample(-120);
  }
  assert.equal((await result).success, false);
  assert.deepEqual(calibration.getSettings(), original);
});
