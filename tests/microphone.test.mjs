import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioAnalyzer } from '../js/audio/AudioAnalyzer.js';

class FakeAudioContext extends EventTarget {
  state = 'running';
  async close() { this.state = 'closed'; }
}
globalThis.window = { AudioContext: FakeAudioContext };

class BlockedContext extends FakeAudioContext {
  state = 'suspended';
  resume() { return new Promise(() => {}); }
}

for (const cancel of [false, true]) {
  test(`a blocked microphone context can be ${cancel ? 'cancelled immediately' : 'retried after five seconds'}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.property(window, 'AudioContext', BlockedContext);
    const getUserMedia = t.mock.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    const analyzer = new AudioAnalyzer();
    analyzer.onError = t.mock.fn();
    const starting = analyzer.init();
    const context = analyzer.audioContext;
    if (cancel) await analyzer.destroy();
    else t.mock.timers.tick(5000);
    assert.equal(await starting, false);
    assert.equal(context.state, 'closed');
    assert.equal(analyzer.audioContext, null);
    assert.equal(getUserMedia.mock.callCount(), 0);
    assert.equal(analyzer.onError.mock.callCount(), cancel ? 0 : 1);
    if (!cancel) assert.match(analyzer.onError.mock.calls[0].arguments[0].message, /try again/i);
  });
}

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
