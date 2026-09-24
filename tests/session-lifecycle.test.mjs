import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = Object.assign(new EventTarget(), { readyState: 'loading', hidden: false });
globalThis.window = new EventTarget();
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
const { ResonanceApp } = await import('../js/app.js');
const { AudioAnalyzer } = await import('../js/audio/AudioAnalyzer.js');

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
function makeApp() {
  const app = new ResonanceApp();
  app.isInitialized = true;
  app.granted = 0;
  app.controls = { onMicrophoneGranted: () => app.granted++, onMicrophoneError: () => {},
    setIdle: () => {}, setState: () => {}, hideSettings: () => {} };
  app.spectrumArc = { clearCache() {}, clear() {} };
  app.animate = () => {};
  return app;
}

test('stop cancels a pending microphone start', async t => {
  const ready = deferred();
  t.mock.method(AudioAnalyzer.prototype, 'init', () => ready.promise);
  t.mock.method(AudioAnalyzer.prototype, 'destroy', async () => {});
  const app = makeApp();
  const starting = app.start();
  await app.stop();
  ready.resolve(true);
  await starting;
  assert.equal(app.isRunning, false);
  assert.equal(app.granted, 0);
});

test('stop during file play() prevents a late playback promise from restarting the session', async t => {
  const play = deferred();
  t.mock.method(AudioAnalyzer.prototype, 'initFromAudioElement', async () => true);
  t.mock.method(AudioAnalyzer.prototype, 'destroy', async () => {});
  const app = makeApp();
  const audio = Object.assign(new EventTarget(), { play: () => play.promise, pause() {} });
  const starting = app.startFilePlayback(audio, 'bowl.wav');
  await new Promise(r => setImmediate(r));
  await app.stop();
  play.resolve();
  await starting;
  assert.equal(app.isRunning, false);
  assert.equal(app.granted, 0);
});

test('a late old microphone request cannot overwrite a newer session', async t => {
  const first = deferred();
  let count = 0;
  t.mock.method(AudioAnalyzer.prototype, 'init', () => ++count === 1 ? first.promise : Promise.resolve(true));
  t.mock.method(AudioAnalyzer.prototype, 'destroy', async () => {});
  const app = makeApp();
  const oldStart = app.start();
  await app.stop();
  await app.start();
  const current = app.audioAnalyzer;
  assert.ok(current, 'the new session starts while the old request is pending');
  assert.equal(app.isRunning, true);
  first.resolve(true);
  await oldStart;
  assert.equal(app.audioAnalyzer, current);
  assert.equal(app.granted, 1);
  assert.equal(app.isRunning, true);
});
