import { getRegionForFrequency } from '../config.js';

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const INTERVALS = ['Unison', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th',
  'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th'];

// Use the same concert A and rounding for the note, cents and interval.
// 30 Hz is below C1. It is still a valid reading in the Root band.
export function pitchForFrequency(frequency) {
  const region = getRegionForFrequency(frequency);
  if (!region) return null;
  const midi = 69 + 12 * Math.log2(frequency / 440);
  const nearest = Math.round(midi);
  const octave = Math.floor(nearest / 12) - 1;
  const note = NOTES[nearest % 12] + octave;
  const cents = Math.round((midi - nearest) * 100);
  const interval = INTERVALS[nearest % 12];
  const distance = Math.abs(octave - 2);
  const description = nearest % 12 ? interval + ' from C' + octave
    : distance === 0 ? 'Reference note' : distance + (distance === 1 ? ' octave ' : ' octaves ')
      + (octave < 2 ? 'below C2' : 'above C2');
  // Never round a pitch up into the adjacent band, e.g. B4 at 493.88 Hz.
  const rounded = frequency.toFixed(1);
  const hz = Number(rounded) === region.config.max && frequency < region.config.max && region.name !== 'crown'
    ? '<' + region.config.max : rounded;
  return { note, cents, interval, description, region, hz };
}

export class FrequencyDisplay {
  constructor() {
    this.container = document.getElementById('frequencyDisplay');
    this.valueElement = document.getElementById('freqValue');
    this.numberElement = this.valueElement.querySelector('.freq-number');
    this.noteElement = document.getElementById('freqNote');
    this.regionElement = document.getElementById('freqRegion');
    this.intervalElement = document.getElementById('freqInterval');
    this.currentFrequency = 0;
    this.isVisible = false;
  }

  update(frequency, amplitude) {
    // The analyzer has already tracked the pitch and gated the signal.
    // Interpolating here would invent notes between unrelated strikes.
    const pitch = pitchForFrequency(frequency);
    if (!pitch || !(amplitude > 0)) { this.hide(amplitude > 0); return; }
    delete this.container.dataset.unpitched;
    this.currentFrequency = frequency;
    const { note, description, region, hz } = pitch;
    if (this.numberElement.textContent !== hz) this.numberElement.textContent = hz;
    if (this.noteElement.textContent !== note) {
      this.noteElement.textContent = note;
      this.intervalElement.textContent = description;
    }
    if (this.container.dataset.region !== region.name) {
      this.container.dataset.region = region.name;
      this.container.style.setProperty('--pitch', 'var(--color-' + region.name.toLowerCase() + '-glow)');
      this.regionElement.textContent = region.config.label;
      this.activeRow = this.markRegion(region.name);
    }
    if (!this.isVisible) {
      this.container.classList.add('has-pitch');
      this.isVisible = true;
    }
  }

  markRegion(name) {
    this.activeRow?.classList.remove('current');
    const row = document.getElementById('band-' + name);
    row?.classList.add('current');
    return row;
  }

  hide(unpitched = false) {
    if (unpitched) this.container.dataset.unpitched = '';
    else delete this.container.dataset.unpitched;
    if (!this.isVisible) return;
    this.isVisible = false;
    this.container.classList.remove('has-pitch');
    this.activeRow?.classList.remove('current');
    delete this.container.dataset.region;
    this.currentFrequency = 0;
    this.regionElement.textContent = '';
    this.noteElement.textContent = '';
    this.intervalElement.textContent = '';
    this.numberElement.textContent = '—';
  }

  reset() { this.hide(); }
  setFrequency(frequency) { this.update(frequency, 1); }
  getIntervalName(frequency) { return pitchForFrequency(frequency)?.interval || ''; }
  noteToFrequency(name) {
    const match = /^([A-G]#?)(\d)$/.exec(name);
    if (!match || !NOTES.includes(match[1])) return 0;
    const midi = 12 * (Number(match[2]) + 1) + NOTES.indexOf(match[1]);
    return 440 * 2 ** ((midi - 69) / 12);
  }
  frequencyToNote(frequency) { return pitchForFrequency(frequency)?.note || ''; }
  getRegionForFrequency(frequency) { return getRegionForFrequency(frequency); }

  async testAnimation() {
    for (const frequency of [65, 130, 262, 349, 440, 523, 698, 880, 1046]) {
      this.setFrequency(frequency);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    this.hide();
  }
}
