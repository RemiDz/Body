import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioAnalyzer } from '../js/audio/AudioAnalyzer.js';

class FakeAudioContext extends EventTarget {
  state = 'running';
  async close() { this.state = 'closed'; }
}
globalThis.window = { AudioContext: FakeAudioContext };

test('denied microphone permission is not requested a second time', async () => {
  let calls = 0;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => { calls++; throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' }); }
  }});
  const analyzer = new AudioAnalyzer();
  assert.equal(await analyzer.init(), false);
  assert.equal(calls, 1);
});

test('a stream granted after cancellation is immediately stopped', async () => {
  let resolve;
  let stops = 0;
  let errors = 0;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: () => new Promise(r => { resolve = r; })
  }});
  const analyzer = new AudioAnalyzer();
  analyzer.onError = () => errors++;
  const starting = analyzer.init();
  await analyzer.destroy();
  resolve({ getTracks: () => [{ stop() { stops++; } }] });
  assert.equal(await starting, false);
  assert.equal(stops, 1);
  assert.equal(errors, 0);
  assert.equal(analyzer.stream, null);
  assert.equal(analyzer.isActive, false);
});
