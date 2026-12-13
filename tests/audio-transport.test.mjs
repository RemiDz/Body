import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioTransport, formatMediaTime } from '../js/ui/AudioTransport.js';
import { AudioFileInput } from '../js/ui/AudioFileInput.js';

class Element extends EventTarget {
  constructor() {
    super(); this.style = {}; this.attributes = {}; this.value = '0';
    this.hidden = true; this.classes = new Set();
    this.classList = { add: value => this.classes.add(value), remove: value => this.classes.delete(value) };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this[name]; }
  remove() { this.removed = true; }
  click() { this.dispatchEvent(new Event('click')); }
}
function setup(t, saved = null) {
  const ids = ['app', 'filePlayer', 'fileName', 'filePlaybackStatus', 'fileToggleBtn', 'fileSeek',
    'fileTime', 'fileVolume', 'fileVolumeValue', 'fileError', 'fileCloseBtn', 'fileChangeBtn'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  t.mock.property(globalThis, 'document', {
    getElementById: id => elements[id], createElement: () => new Element(), body: { appendChild() {} }
  });
  t.mock.property(globalThis, 'localStorage', { getItem: () => saved, setItem() {} });
  return elements;
}
// Node has no DOM globals; define configurable placeholders for mock restoration.
globalThis.document = {}; globalThis.localStorage = {}; globalThis.Audio = class {};

function media() {
  return Object.assign(new EventTarget(), { duration: NaN, currentTime: 0, paused: true, ended: false });
}

test('time labels cover unknown durations and recordings longer than an hour', () => {
  assert.equal(formatMediaTime(NaN), '0:00');
  assert.equal(formatMediaTime(-1), '0:00');
  assert.equal(formatMediaTime(65.8), '1:05');
  assert.equal(formatMediaTime(3661), '1:01:01');
});

test('the player follows metadata, pause and ended states and displays filenames as text', t => {
  const e = setup(t), player = new AudioTransport(), audio = media();
  const filename = '<img src=x onerror=alert(1)>.wav';
  player.attach(audio, filename);
  assert.equal(e.fileName.textContent, filename);
  assert.equal(e.filePlayer.hidden, false);
  assert.equal(e.fileSeek.disabled, true);
  audio.duration = 75; audio.currentTime = 12; audio.paused = false;
  audio.dispatchEvent(new Event('loadedmetadata')); player.setReady();
  assert.equal(e.fileToggleBtn.textContent, 'Pause');
  assert.equal(e.fileTime.textContent, '0:12 / 1:15');
  assert.equal(e.fileSeek.disabled, false);
  audio.paused = true; audio.dispatchEvent(new Event('pause'));
  assert.equal(e.filePlaybackStatus.textContent, 'Paused');
  audio.currentTime = 75; audio.ended = true; audio.dispatchEvent(new Event('ended'));
  assert.equal(e.fileToggleBtn.textContent, 'Replay');
  assert.equal(e.filePlaybackStatus.textContent, 'Finished');
  player.destroy();
  audio.paused = false; audio.dispatchEvent(new Event('play'));
  assert.equal(e.filePlayer.hidden, true);
  assert.equal(e.fileName.textContent, '');
  assert.equal(e.fileName.title, '');
  assert.equal(e.filePlaybackStatus.textContent, '');
});

test('scrubbing previews a position without jumping until the change is committed', t => {
  const e = setup(t), player = new AudioTransport(), audio = media();
  audio.duration = 120; player.attach(audio, 'bowl.wav'); player.setReady();
  let seek = null; player.onSeek = value => { seek = value; audio.currentTime = value; };
  e.fileSeek.value = '45'; e.fileSeek.dispatchEvent(new Event('input'));
  audio.currentTime = 2; audio.dispatchEvent(new Event('timeupdate'));
  assert.equal(e.fileSeek.value, '45'); assert.equal(e.fileTime.textContent, '0:45 / 2:00');
  assert.equal(seek, null);
  e.fileSeek.dispatchEvent(new Event('change'));
  assert.equal(seek, 45); assert.equal(audio.currentTime, 45);
  player.destroy();
});

test('volume is restored and usable when browser storage is blocked', t => {
  const e = setup(t, '.35'), player = new AudioTransport();
  assert.equal(player.volume, .35); assert.equal(e.fileVolume.value, '35');
  t.mock.method(localStorage, 'setItem', () => { throw new Error('blocked'); });
  let output = null; player.onVolume = value => { output = value; };
  e.fileVolume.value = '0'; e.fileVolume.dispatchEvent(new Event('input'));
  assert.equal(output, 0); assert.equal(e.fileVolume.attributes['aria-valuetext'], 'Muted');
  player.showFailure('unsupported.wav', 'Choose another file.');
  assert.equal(e.fileError.hidden, false); assert.equal(e.fileToggleBtn.disabled, true);
  let changes = 0; player.onChange = () => changes++; e.fileChangeBtn.click();
  assert.equal(changes, 1);
  player.destroy(); e.fileChangeBtn.click(); assert.equal(changes, 1);
});

test('replacing a local file releases the old URL without releasing the new selection', t => {
  setup(t); let next = 0; const revoked = [];
  t.mock.method(URL, 'createObjectURL', () => 'blob:file-' + ++next);
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  t.mock.property(globalThis, 'Audio', class extends Element {
    constructor(src) { super(); this.src = src; }
    pause() { this.paused = true; }
    load() {}
  });
  const input = new AudioFileInput();
  input.handleFile({ target: { files: [{ name: 'first.wav' }] } });
  const old = input.audioElement;
  input.handleFile({ target: { files: [{ name: 'second.wav' }] } });
  const current = input.audioElement;
  input.release(old);
  assert.equal(input.audioElement, current);
  assert.deepEqual(revoked, ['blob:file-1']);
  input.destroy();
  assert.deepEqual(revoked, ['blob:file-1', 'blob:file-2']);
  assert.equal(input.fileInput.removed, true);
});
