import test from 'node:test';
import assert from 'node:assert/strict';

const makeDocument = () => Object.assign(new EventTarget(), {
  readyState: 'loading', hidden: false, getElementById: () => null
});
globalThis.document = makeDocument();
globalThis.window = new EventTarget();
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
const { ResonanceApp } = await import('../js/app.js');
const { AudioAnalyzer } = await import('../js/audio/AudioAnalyzer.js');
const { SessionRecorder } = await import('../js/ui/SessionRecorder.js');
const { Calibration } = await import('../js/ui/Calibration.js');

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
function makeApp({ render = false } = {}) {
  globalThis.document = makeDocument();
  const app = new ResonanceApp();
  app.isInitialized = true;
  app.granted = 0;
  app.controls = { onMicrophoneGranted: () => app.granted++, onMicrophoneError: () => {},
    setIdle: () => {}, setState: () => {}, hideSettings: () => {} };
  app.spectrumArc = { clearCache() {}, clear() {} };
  if (!render) app.animate = () => {};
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
  await app.stop(); await resuming;
  assert.equal(audio.paused, true, 'Stop cancels the gesture without waiting for a stalled media promise');
  playback.resolve();
  await new Promise(resolve => setImmediate(resolve)); // Allow the late play and its cleanup to finish.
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

test('a late resume cannot restart an ended or hidden file or its recording clock', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  await app.startFilePlayback(audio, 'brief.wav');
  await app.toggleFilePlayback();
  const pending = deferred();
  app.audioAnalyzer.resume = () => pending.promise;
  const resuming = app.toggleFilePlayback();
  audio.ended = true; audio.paused = true;
  audio.dispatchEvent(new Event('ended'));
  pending.resolve(true);
  await resuming;
  assert.equal(app._filePaused, true);
  assert.equal(app.pausedControl, true);
  audio.dispatchEvent(new Event('play'));
  assert.equal(app._filePaused, true, 'a stale queued play does not win over the actual pause state');
  document.hidden = true;
  await app.toggleFilePlayback();
  assert.equal(audio.paused, true);
  await app.stop();
});

test('a paused file stops requesting analysis frames after fade and restarts once on Play', t => {
  const app = makeApp({ render: true });
  app.isRunning = true;
  app.isIdle = true;
  app._fileElement = fileAudio();
  app._filePaused = true;
  app.animationFrame = 7;
  const request = t.mock.method(globalThis, 'requestAnimationFrame', () => 8);
  app.animate();
  assert.equal(app.animationFrame, null);
  assert.equal(request.mock.callCount(), 0);
  app._syncFilePaused(false);
  app._syncFilePaused(false);
  assert.equal(app.animationFrame, 8);
  assert.equal(request.mock.callCount(), 1);
});

test('a file selected in the background waits for Play and pauses synchronously when hidden', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  document.hidden = true;
  await app.startFilePlayback(audio, 'ambient.wav');
  assert.equal(audio.plays, 0);
  assert.equal(app._filePaused, true);
  document.hidden = false;
  app.syncVisibility();
  await app.toggleFilePlayback();
  audio.pause = () => { audio.paused = true; }; // pause event has not fired yet
  document.hidden = true;
  app.syncVisibility();
  assert.equal(audio.paused, true);
  assert.equal(app._filePaused, true);
  await app.stop();
});

test('a media error during setup is never mistaken for a playable paused file', async t => {
  const app = prepareFileApp(t), audio = fileAudio(), ready = deferred();
  t.mock.method(AudioAnalyzer.prototype, 'initFromAudioElement', () => ready.promise);
  const starting = app.startFilePlayback(audio, 'broken.wav');
  await new Promise(resolve => setImmediate(resolve));
  audio.dispatchEvent(new Event('error'));
  ready.resolve(true);
  await starting;
  assert.equal(app.isRunning, false);
  assert.equal(app.filePlayer.failures.length, 1);
  assert.equal(audio.plays, 0);
});

test('microphone timers exclude hidden time and pending resume, and stop cancels calibration', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const app = makeApp(), resumed = deferred();
  t.mock.method(AudioAnalyzer.prototype, 'init', async () => true);
  t.mock.method(AudioAnalyzer.prototype, 'resume', () => resumed.promise);
  app.sessionTimer = { start() {}, stop() {}, pause: t.mock.fn(), resume: t.mock.fn() };
  app.controls.setRecordingState = () => {};
  app.sessionRecorder = new SessionRecorder();
  app.sessionSummary = { show: t.mock.fn() };
  await app.start();
  app.calibration = new Calibration();
  app.toggleRecording();
  now = 500;
  document.hidden = true;
  app.syncVisibility();
  now = 6500;
  document.hidden = false;
  app.syncVisibility();
  app.syncVisibility();
  assert.equal(AudioAnalyzer.prototype.resume.mock.callCount(), 1);
  now = 7000;
  assert.equal(app.sessionRecorder.getActiveElapsed(), 500);
  resumed.resolve(true);
  await resumed.promise;
  assert.equal(app.sessionTimer.resume.mock.callCount(), 1);
  const calibration = app.startCalibration();
  now = 7500;
  await app.stop();
  assert.deepEqual(await calibration, { success: false, cancelled: true });
  assert.equal(app.sessionSummary.show.mock.callCount(), 1, 'short takes remain exportable');
  assert.equal(app.sessionSummary.show.mock.calls[0].arguments[0].totalDurationMs, 1000);
});

test('failed visualization startup releases all active microphone resources', async t => {
  const app = makeApp();
  t.mock.method(AudioAnalyzer.prototype, 'init', async () => true);
  t.mock.method(AudioAnalyzer.prototype, 'destroy', async () => {});
  app.sessionTimer = { start() {}, stop: t.mock.fn() };
  app.wakeLock = { acquire() {}, release: t.mock.fn() };
  app.animate = () => { throw new Error('test rendering failure'); };
  app.controls.onMicrophoneError = t.mock.fn();
  await app.start();
  assert.equal(app.isRunning, false);
  assert.equal(app.sessionTimer.stop.mock.callCount(), 1);
  assert.equal(app.wakeLock.release.mock.callCount(), 1);
  assert.equal(AudioAnalyzer.prototype.destroy.mock.callCount(), 1);
  assert.equal(app.controls.onMicrophoneError.mock.callCount(), 1);
});

test('unsupported files show a file error and release the failed session', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  audio.play = async () => { throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' }); };
  await app.startFilePlayback(audio, 'broken.wav');
  assert.equal(app.isRunning, false); assert.equal(app._fileElement, null);
  assert.equal(app.micErrors, 0); assert.equal(app.filePlayer.failures[0].name, 'broken.wav');
  assert.match(app.filePlayer.failures[0].message, /Choose another/);
});

test('a browser without Web Audio explains what is unavailable instead of blaming a valid file', async t => {
  const app = prepareFileApp(t);
  t.mock.method(AudioAnalyzer.prototype, 'initFromAudioElement', async () => false);
  await app.startFilePlayback(fileAudio(), 'bowl.wav');
  assert.equal(app.isRunning, false);
  assert.match(app.filePlayer.failures[0].message, /Web Audio/);
});

test('seeking validates and clamps positions while preserving the paused state', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  await app.startFilePlayback(audio, 'bowl.wav'); await app.toggleFilePlayback();
  app.audioAnalyzer.lastFundamental = 440;
  app.resonanceRings = { clear: t.mock.fn() };
  app.seekFilePlayback(45); assert.equal(audio.currentTime, 45);
  assert.equal(app.audioAnalyzer.lastFundamental, 0);
  assert.equal(app.resonanceRings.clear.mock.callCount(), 1);
  assert.equal(app.isIdle, true);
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


test('hiding the tab during pending autoplay requires an explicit new Play even after a quick return', async t => {
  const app = prepareFileApp(t), audio = fileAudio(), blocked = deferred();
  audio.play = () => blocked.promise.then(() => { audio.paused = false; });
  const start = app.startFilePlayback(audio, 'drone.wav');
  await new Promise(resolve => setImmediate(resolve));
  document.hidden = true;
  app.syncVisibility();
  document.hidden = false;
  app.syncVisibility();
  await start;
  assert.equal(app._filePaused, true);
  assert.equal(app.isRunning, true);
  blocked.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(audio.paused, true);
  assert.equal(app.filePlayer.failures.length, 0);
  audio.play = fileAudio().play;
  await app.toggleFilePlayback();
  assert.equal(app._filePaused, false);
  await app.stop();
});

test('a permanently blocked file context returns the controls to Play and allows a fresh attempt', async t => {
  const app = prepareFileApp(t), audio = fileAudio();
  await app.startFilePlayback(audio, 'quiet.wav');
  await app.toggleFilePlayback();
  const blocked = deferred();
  app.audioAnalyzer.resume = () => blocked.promise;
  app.filePlayer.setBusy = t.mock.fn();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const play = app.toggleFilePlayback();
  t.mock.timers.tick(5001);
  await play;
  assert.equal(app._fileResumePending, false);
  assert.equal(app.filePlayer.setBusy.mock.calls.at(-1).arguments[0], false);
  assert.equal(audio.paused, true);
  assert.match(app.filePlayer.errors.at(-1), /Play/);
  app.audioAnalyzer.resume = async () => true;
  await app.toggleFilePlayback();
  assert.equal(app._filePaused, false);
  blocked.resolve(false);
  await app.stop();
});

test('a foreground audio interruption pauses the recording clock until the context recovers', async t => {
  const app = makeApp({ render: true }), recovery = deferred();
  const timer = { pause: t.mock.fn(), resume: t.mock.fn() };
  const recorder = { pause: t.mock.fn(), resume: t.mock.fn(), record() {} };
  const audioContext = { state: 'interrupted' };
  const analyzer = { audioContext, resume: t.mock.fn(() => recovery.promise) };
  Object.assign(app, { isRunning: true, sessionTimer: timer, sessionRecorder: recorder, audioAnalyzer: analyzer,
    frequencyMapper: { update: () => ({}) }, glowEngine: { update() {} } });
  app.animate();
  app.animate();
  assert.equal(timer.pause.mock.callCount(), 1);
  assert.equal(recorder.pause.mock.callCount(), 1);
  assert.equal(analyzer.resume.mock.callCount(), 1);
  assert.equal(app._micPaused, true);
  audioContext.state = 'running';
  recovery.resolve(true);
  await recovery.promise;
  assert.equal(timer.resume.mock.callCount(), 1);
  assert.equal(recorder.resume.mock.callCount(), 1);
  assert.equal(app._micPaused, false);
});
