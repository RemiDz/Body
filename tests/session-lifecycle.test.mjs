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

function prepareFileApp(t) {
  t.mock.method(AudioAnalyzer.prototype, 'initFromAudioElement', async () => true);
  t.mock.method(AudioAnalyzer.prototype, 'destroy', async () => {});
  t.mock.method(AudioAnalyzer.prototype, 'resume', async () => true);
  const app = makeApp();
  app.filePlayer = { volume: .7, failures: [], errors: [], detach() {}, attach() {}, setReady() {}, setBusy() {},
    clearError() {}, render() {}, setError(message) { this.errors.push(message); },
    showFailure(name, message) { this.failures.push({ name, message }); } };
  app.micErrors = 0; app.controls.onMicrophoneError = () => app.micErrors++;
  app.controls.setFilePaused = value => { app.pausedControl = value; };
  return app;
}
function fileAudio() {
  return Object.assign(new EventTarget(), {
    duration: 120, currentTime: 0, paused: true, ended: false, plays: 0,
    async play() { this.plays++; this.paused = false; this.ended = false; this.dispatchEvent(new Event('play')); },
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
  });
}

test('pause and replay retain the original media source and pause session timing', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  const timer = { start() {}, stop() {}, pause: t.mock.fn(), resume: t.mock.fn() };
  const recorder = { isRecording: false, pause: t.mock.fn(), resume: t.mock.fn() };
  app.sessionTimer = timer; app.sessionRecorder = recorder;
  await app.startFilePlayback(audio, 'bowl.wav');
  const original = app.audioAnalyzer;
  await app.toggleFilePlayback();
  assert.equal(audio.paused, true); assert.equal(app._filePaused, true);
  assert.equal(timer.pause.mock.callCount(), 1); assert.equal(recorder.pause.mock.callCount(), 1);
  await app.toggleFilePlayback();
  assert.equal(audio.paused, false); assert.equal(timer.resume.mock.callCount(), 1);
  audio.ended = true; audio.paused = true; audio.currentTime = audio.duration;
  audio.dispatchEvent(new Event('ended'));
  assert.equal(app.isRunning, true); assert.equal(app._filePaused, true);
  await app.toggleFilePlayback();
  assert.equal(audio.currentTime, 0); assert.equal(app.audioAnalyzer, original);
  assert.equal(AudioAnalyzer.prototype.initFromAudioElement.mock.callCount(), 1);
  assert.equal(app._filePaused, false);
  await app.stop();
});

test('Stop wins over a pending file resume and stale media events', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  await app.startFilePlayback(audio, 'bowl.wav'); await app.toggleFilePlayback();
  const playback = deferred();
  audio.play = () => playback.promise.then(() => { audio.paused = false; });
  const resuming = app.toggleFilePlayback();
  await app.stop(); playback.resolve(); await resuming;
  audio.dispatchEvent(new Event('play')); audio.dispatchEvent(new Event('ended'));
  assert.equal(app.isRunning, false); assert.equal(audio.paused, true);
  assert.equal(app._fileElement, null); assert.equal(app._fileListeners.length, 0);
});

test('autoplay blocking leaves a ready Play button and does not request microphone permission', async t => {
  const app = prepareFileApp(t), audio = fileAudio(), play = audio.play;
  audio.play = async () => { throw Object.assign(new Error('tap needed'), { name: 'NotAllowedError' }); };
  await app.startFilePlayback(audio, 'bowl.wav');
  assert.equal(app.isRunning, true); assert.equal(app._filePaused, true);
  assert.equal(app.micErrors, 0); assert.equal(app.filePlayer.failures.length, 0);
  assert.match(app.filePlayer.errors[0], /Press Play/);
  audio.play = play; await app.toggleFilePlayback();
  assert.equal(app._filePaused, false); await app.stop();
});

test('unsupported files show a file error and release the failed session', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  audio.play = async () => { throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' }); };
  await app.startFilePlayback(audio, 'broken.wav');
  assert.equal(app.isRunning, false); assert.equal(app._fileElement, null);
  assert.equal(app.micErrors, 0); assert.equal(app.filePlayer.failures[0].name, 'broken.wav');
  assert.match(app.filePlayer.failures[0].message, /Choose another/);
});

test('seeking validates and clamps positions while preserving the paused state', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  await app.startFilePlayback(audio, 'bowl.wav'); await app.toggleFilePlayback();
  app.audioAnalyzer.lastFundamental = 440;
  app.seekFilePlayback(45); assert.equal(audio.currentTime, 45);
  assert.equal(app.audioAnalyzer.lastFundamental, 0);
  app.seekFilePlayback(NaN); assert.equal(audio.currentTime, 45);
  app.seekFilePlayback(-10); assert.equal(audio.currentTime, 0);
  app.seekFilePlayback(999); assert.equal(audio.currentTime, 120);
  audio.duration = Infinity; app.seekFilePlayback(10); assert.equal(audio.currentTime, 120);
  assert.equal(audio.paused, true); assert.equal(audio.plays, 1);
  await app.stop();
});

test('a replaced file cannot stop its successor through an ended or error event', async t => {
  const app = prepareFileApp(t), first = fileAudio(), second = fileAudio();
  await app.startFilePlayback(first, 'first.wav');
  await app.startFilePlayback(second, 'second.wav');
  first.dispatchEvent(new Event('ended')); first.dispatchEvent(new Event('error'));
  assert.equal(app.isRunning, true); assert.equal(app._fileElement, second);
  assert.equal(app.filePlayer.failures.length, 0); assert.equal(first.paused, true);
  await app.stop();
});

test('a suspended audio context leaves the file ready for an explicit Play tap', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  t.mock.method(AudioAnalyzer.prototype, 'initFromAudioElement', async function () {
    this.audioContext = { state: 'suspended', suspend: async () => {} }; return true;
  });
  await app.startFilePlayback(audio, 'bowl.wav');
  assert.equal(app.isRunning, true); assert.equal(app._starting, false);
  assert.equal(app._filePaused, true); assert.equal(audio.plays, 0);
  assert.match(app.filePlayer.errors[0], /Press Play/);
  await app.toggleFilePlayback(); assert.equal(audio.plays, 1);
  assert.equal(app._filePaused, false); await app.stop();
});
