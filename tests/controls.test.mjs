import test from 'node:test';
import assert from 'node:assert/strict';
import { Controls } from '../js/ui/Controls.js';
import { UI_CONFIG, VISUAL_PRESETS, matchingPreset } from '../js/config.js';
import { FrequencyReference } from '../js/ui/FrequencyReference.js';
import { SessionRecorder } from '../js/ui/SessionRecorder.js';

test('changing individual visual controls no longer mislabels a custom effect as a saved preset', () => {
  for (const [name, settings] of Object.entries(VISUAL_PRESETS)) {
    assert.equal(matchingPreset({ ...settings, vizPreset: 'standard' }), name);
    assert.equal(matchingPreset({ ...settings, particlesEnabled: !settings.particlesEnabled }), 'custom');
  }
});

test('the level meter tracks the threshold in dB and pauses while settings are closed', () => {
  const controls = Object.create(Controls.prototype);
  const values = {};
  controls.levelMeter = { style: { setProperty: (name, value) => { values[name] = value; } } };
  controls.levelCheck = { hidden: false };
  controls.levelValue = {};
  controls.settingsOverlay = { open: true };
  controls.setMeterThreshold(-60);
  controls.updateInputLevel(-20, 200);
  assert.equal(values['--threshold'], '25%');
  assert.equal(values['--signal'], .75);
  controls.settingsOverlay.open = false;
  controls.updateInputLevel(-55, 500);
  assert.equal(controls.levelValue.textContent, '-20 dB');
});

test('the main button cancels a pending start and reports its current action accessibly', () => {
  const controls = Object.create(Controls.prototype);
  const label = { textContent: '' }, attributes = {};
  const classList = { add() {}, remove() {} };
  Object.assign(controls, { states: UI_CONFIG.states, currentState: UI_CONFIG.states.REQUESTING_MIC,
    mainBtn: { querySelector: () => label, classList, setAttribute: (name, value) => { attributes[name] = value; } } });
  let stops = 0; controls.onStop = () => stops++;
  controls.updateUI(); assert.equal(attributes['aria-label'], 'Cancel');
  controls.handleMainClick();
  assert.equal(stops, 1); assert.equal(controls.currentState, UI_CONFIG.states.IDLE);
  assert.equal(attributes['aria-label'], 'Begin Listening');
});

test('the tuner drops the last reading when sound ends', () => {
  const tuner = new FrequencyReference();
  const note = { textContent: 'A4' }, cents = { textContent: '+7 cents' }, marker = { style: {} };
  tuner.tunerElement = { querySelector: selector => selector.includes('note') ? note : selector.includes('value') ? cents : marker };
  tuner.resetTuner();
  assert.equal(note.textContent, '--');
  assert.equal(cents.textContent, 'Waiting for a tone');
  assert.equal(marker.style.left, '50%');
});

test('recorded silence stays silent rather than inheriting the previous region', () => {
  const recorder = new SessionRecorder(); recorder.start(); recorder.sampleInterval = 0;
  recorder.record({ heart: .7 }, 330, 16);
  recorder.record({}, 0, 16);
  const history = recorder.getSummary().frequencyHistory;
  assert.equal(history.length, 2);
  assert.equal(history[1].frequency, 0);
  assert.deepEqual(history[1].regions, {});
  assert.equal(recorder.activationTime.heart, 16);
});

test('a paused file allows finishing a recording but prevents starting an empty one', () => {
  const controls = Object.create(Controls.prototype);
  const attributes = {};
  controls.recordBtn = { classList: { toggle() {} }, setAttribute: (name, value) => { attributes[name] = value; } };
  controls.setRecordingState(true); controls.setFilePaused(true);
  assert.equal(controls.recordBtn.disabled, false);
  assert.equal(attributes['aria-label'], 'Stop recording');
  controls.setRecordingState(false); assert.equal(controls.recordBtn.disabled, true);
  controls.setFilePaused(false); assert.equal(controls.recordBtn.disabled, false);
});
