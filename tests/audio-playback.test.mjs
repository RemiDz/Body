import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioAnalyzer } from '../js/audio/AudioAnalyzer.js';
import { SessionRecorder } from '../js/ui/SessionRecorder.js';
import { SessionTimer } from '../js/ui/SessionTimer.js';

globalThis.window = { AudioContext: undefined }; globalThis.document = {};
class GraphNode {
  constructor() {
    this.targets = [];
    this.gain = { value: 1, cancelScheduledValues() {}, setTargetAtTime(value) { this.value = value; } };
  }
  connect(target) { this.targets.push(target); }
  disconnect() { this.targets = []; }
}
class Context {
  constructor() { this.state = 'running'; this.currentTime = 1; this.destination = new GraphNode(); }
  createGain() { return new GraphNode(); }
  createAnalyser() { return Object.assign(new GraphNode(), { frequencyBinCount: 4096 }); }
  createMediaElementSource() { return new GraphNode(); }
  async close() { this.state = 'closed'; }
  async suspend() { this.state = 'suspended'; }
}

test('speaker volume and analysis sensitivity use independent branches of the audio graph', async t => {
  t.mock.property(window, 'AudioContext', Context);
  const analyzer = new AudioAnalyzer();
  assert.equal(await analyzer.initFromAudioElement({}, .7), true);
  const source = analyzer.source, output = analyzer.outputGainNode, sensitivity = analyzer.gainNode;
  assert.deepEqual(source.targets, [sensitivity, output]);
  assert.deepEqual(sensitivity.targets, [analyzer.analyser]);
  assert.deepEqual(output.targets, [analyzer.audioContext.destination]);
  analyzer.setGain(2); analyzer.setOutputVolume(0);
  assert.equal(output.gain.value, 0); assert.equal(sensitivity.gain.value, 2);
  analyzer.setOutputVolume(5); assert.equal(output.gain.value, 1);
  analyzer.setOutputVolume(NaN); assert.equal(output.gain.value, 1);
  await analyzer.destroy(); assert.deepEqual(output.targets, []); assert.deepEqual(source.targets, []);
});

test('late context resume cannot reactivate analysis after a pause or destruction', async () => {
  const analyzer = new AudioAnalyzer(); let resolve;
  analyzer.isInitialized = true;
  analyzer.audioContext = { state: 'suspended', resume: () => new Promise(r => { resolve = r; }),
    suspend: async () => {}, close: async () => {} };
  const resuming = analyzer.resume(); analyzer.suspend(); resolve();
  assert.equal(await resuming, false); assert.equal(analyzer.isActive, false);
  const again = analyzer.resume(); await analyzer.destroy(); resolve();
  assert.equal(await again, false); assert.equal(analyzer.isActive, false);
});

test('recording duration and timeline exclude multiple pauses and remain frozen after Stop', t => {
  let now = 0; t.mock.method(performance, 'now', () => now);
  const recorder = new SessionRecorder(); recorder.start();
  now = 1000; recorder.record({ heart: .7 }, 330, 1000); recorder.pause();
  now = 6000; recorder.record({ heart: .7 }, 330, 5000);
  assert.equal(recorder.getSummary().totalDurationMs, 1000);
  assert.equal(recorder.frequencyHistory.length, 1);
  recorder.pause(); recorder.resume();
  now = 7000; recorder.record({}, 0, 1000); recorder.pause();
  now = 10000; recorder.stop();
  assert.equal(recorder.getSummary().totalDurationMs, 2000);
  assert.equal(recorder.getSummary().regions.heart.activationPercent, 50);
  assert.deepEqual(recorder.frequencyHistory.map(sample => sample.time), [1000, 2000]);
  now = 20000; recorder.stop(); recorder.resume();
  assert.equal(recorder.getSummary().totalDurationMs, 2000);
  recorder.start(); assert.equal(recorder.isPaused, false); assert.equal(recorder.getSummary().totalDurationMs, 0);
});

test('the session timer counts active playback and survives repeated pause and resume', t => {
  let now = 0; t.mock.method(performance, 'now', () => now);
  t.mock.property(globalThis, 'document', { createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
    querySelector: () => null });
  const timer = new SessionTimer(); timer.start();
  try {
    now = 2000; timer.pause(); now = 12000; timer.pause();
    assert.equal(timer.getElapsedSeconds(), 2); assert.equal(timer.element.textContent, '0:02');
    timer.resume(); timer.resume(); now = 15000; timer.stop(); now = 30000;
    assert.equal(timer.getElapsedSeconds(), 5); assert.equal(timer.element.textContent, '0:05');
    timer.reset(); assert.equal(timer.getElapsedSeconds(), 0);
  } finally { timer.destroy(); }
});

test('a suspended file context can prepare its graph without awaiting browser playback permission', async t => {
  let resumes = 0;
  t.mock.property(window, 'AudioContext', class extends Context {
    constructor() { super(); this.state = 'suspended'; }
    resume() { resumes++; return new Promise(() => {}); }
  });
  const analyzer = new AudioAnalyzer();
  assert.equal(await analyzer.initFromAudioElement({}, .7), true);
  assert.equal(analyzer.isActive, false); assert.equal(resumes, 0);
  assert.ok(analyzer.outputGainNode); await analyzer.destroy();
});
