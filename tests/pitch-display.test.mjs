import test from 'node:test';
import assert from 'node:assert/strict';
import { getRegionForFrequency } from '../js/config.js';
import { createDemoTrack } from '../js/ui/DemoTrack.js';
import { FrequencyDisplay, pitchForFrequency } from '../js/ui/FrequencyDisplay.js';
import { FrequencyReference } from '../js/ui/FrequencyReference.js';
import { instrumentExamples } from '../js/ui/InstrumentGuide.js';

test('notes include B0 and the upper endpoint, using the same rounding as the tuner', () => {
  for (const [frequency, note, band] of [[30, 'B0', 'root'], [31, 'B0', 'root'], [98, 'G2', 'sacral'],
    [440, 'A4', 'throat'], [493.88, 'B4', 'throat'], [494, 'B4', 'thirdEye'], [2000, 'B6', 'crown']]) {
    const pitch = pitchForFrequency(frequency);
    assert.equal(pitch.note, note);
    assert.equal(pitch.region.name, band);
  }
  assert.equal(pitchForFrequency(493.99).hz, '<494');
  assert.equal(pitchForFrequency(440).cents, 0);
  assert.equal(pitchForFrequency(432).cents, -32);
  for (const invalid of [-1, 0, 29.99, 2000.01, NaN, Infinity]) assert.equal(pitchForFrequency(invalid), null);
});

test('a new pitch replaces the previous reading immediately even under a fading overtone', t => {
  const elements = {};
  const element = key => elements[key] ??= { style: { setProperty() {} }, classList: { add() {}, remove() {} },
    textContent: '', dataset: {}, querySelector: element };
  globalThis.document = { getElementById: element };
  t.after(() => { delete globalThis.document; });
  const display = new FrequencyDisplay();
  display.update(440, 0.6);
  assert.equal(elements['.freq-number'].textContent, '440.0');
  display.update(128, 0.05, '#fff', 'Throat');
  assert.equal(elements['.freq-number'].textContent, '128.0');
  assert.equal(elements.freqRegion.textContent, 'Sacral');
  assert.equal(elements.freqNote.textContent, 'C3');
  display.update(0, 0.5);
  assert.equal(display.isVisible, false);
  assert.equal(elements.freqRegion.textContent, '');
  assert.equal(elements.freqNote.textContent, '');
  assert.equal(elements['.freq-number'].textContent, '—');
});

test('an active sound with no stable note clears a previous tuner reading', () => {
  const tuner = new FrequencyReference();
  const elements = {};
  tuner.tunerElement = { querySelector: name => elements[name] ??= { style: {} } };
  tuner.isTunerMode = true;
  tuner.updateTuner(432);
  assert.equal(elements['.tuner-cents-value'].textContent, '-32 cents');
  tuner.updateTuner(0);
  assert.equal(elements['.tuner-cents-value'].textContent, 'Waiting for a tone');
  tuner.updateTuner(432);
  assert.equal(elements['.tuner-note'].textContent, 'A4');
});

test('all instrument examples use the actual region boundaries', () => {
  const examples = instrumentExamples();
  assert.deepEqual(examples.filter(x => x.name === 'Tuning fork').map(x => x.regions), ['Sacral', 'Heart', 'Third Eye']);
  assert.deepEqual(examples.filter(x => x.name.includes('bowl')).map(x => x.regions),
    ['Heart → Throat', 'Sacral → Heart', 'Heart → Third Eye', 'Throat → Crown']);
});

test('the 14-second demo encodes a playable PCM note for each of the seven bands in order', async () => {
  const file = createDemoTrack();
  assert.equal(file.type, 'audio/wav');
  const bytes = new DataView(await file.arrayBuffer());
  assert.equal(bytes.getUint32(0), 0x52494646);
  assert.equal(bytes.getUint32(8), 0x57415645);
  assert.equal(bytes.getUint32(40, true), file.size - 44);
  const rate = bytes.getUint32(24, true);
  assert.equal((file.size - 44) / 2 / rate, 14);
  const regions = [];
  for (let segment = 0; segment < 7; segment++) {
    let last = 0, cycles = 0;
    for (let i = 0; i < 2 * rate; i++) {
      const sample = bytes.getInt16(44 + 2 * (segment * 2 * rate + i), true);
      assert.ok(Math.abs(sample) < 7400);
      if (i === 0 || i === 2 * rate - 1) assert.ok(Math.abs(sample) < 2);
      if (last <= 0 && sample > 0) cycles++;
      last = sample;
    }
    regions.push(getRegionForFrequency(cycles / 2).name);
  }
  assert.deepEqual(regions, ['root', 'sacral', 'solar', 'heart', 'throat', 'thirdEye', 'crown']);
});
