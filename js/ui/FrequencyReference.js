/**
 * Resonance Body Map - Frequency Reference Overlay
 * Shows frequency boundaries and note markers for each region
 * Also provides a tuner mode with cents sharp/flat indicator
 */

import { FREQUENCY_REGIONS } from '../config.js';

import { pitchForFrequency } from './FrequencyDisplay.js';

export function rangeLabel(region) {
  return region.min + '–' + (region === FREQUENCY_REGIONS.crown ? '' : '<') + region.max + ' Hz';
}

export class FrequencyReference {
  constructor() {
    this.regions = FREQUENCY_REGIONS;
    this.tunerElement = null;
    this.isReferenceVisible = false;
    this.isTunerMode = false;
    this.list = globalThis.document?.getElementById('regionList');
    this.rangeButton = globalThis.document?.getElementById('rangeBtn');
    if (this.list) {
      this.list.innerHTML = Object.entries(this.regions).reverse().map(([name, cfg]) =>
        `<div class="band" id="band-${name}" style="--band:var(--color-${name.toLowerCase()}-glow)">
          <span class="band-light"></span><span class="band-name">${cfg.label}</span>
          <span class="band-range">${rangeLabel(cfg)}</span><span class="band-note">${cfg.note}</span>
        </div>`).join('');
    }
  }

  toggleReference() {
    this.isReferenceVisible = !this.isReferenceVisible;
    if (this.isReferenceVisible) {
      this.showReference();
    } else {
      this.hideReference();
    }
  }

  showReference() { this.setRanges(true); }
  hideReference() { this.setRanges(false); }

  setRanges(visible) {
    this.isReferenceVisible = visible;
    this.list?.parentElement.classList.toggle('show-ranges', visible);
    if (this.rangeButton) {
      this.rangeButton.textContent = visible ? 'Hide ranges' : 'Show ranges';
      this.rangeButton.setAttribute('aria-pressed', String(visible));
    }
  }

  // ---- Tuner Mode ----

  enableTuner() {
    if (this.tunerElement) return;
    this.isTunerMode = true;
    this.lastNote = undefined;

    this.tunerElement = document.createElement('div');
    this.tunerElement.className = 'tuner-display';
    this.tunerElement.innerHTML = `
      <div class="tuner-note">--</div>
      <div class="tuner-cents-bar">
        <div class="tuner-cents-marker"></div>
        <div class="tuner-cents-center"></div>
      </div>
      <div class="tuner-cents-value">0 cents</div>
    `;

    this.resetTuner();
    const freqDisplay = document.getElementById('frequencyDisplay');
    if (freqDisplay) {
      freqDisplay.parentNode.insertBefore(this.tunerElement, freqDisplay.nextSibling);
    }
  }

  disableTuner() {
    this.isTunerMode = false;
    this.tunerElement?.remove();
    this.tunerElement = null;
  }

  toggleTuner() {
    if (this.isTunerMode) {
      this.disableTuner();
    } else {
      this.enableTuner();
    }
    return this.isTunerMode;
  }

  /**
   * Update tuner display with current frequency
   */
  updateTuner(frequency) {
    if (!this.isTunerMode || !this.tunerElement) return;
    const pitch = pitchForFrequency(frequency);
    if (!pitch) { this.resetTuner(); return; }
    const { note: noteName, cents } = pitch;
    if (this.lastNote === noteName && this.lastCents === cents) return;
    this.lastNote = noteName;
    this.lastCents = cents;

    const noteEl = this.tunerElement.querySelector('.tuner-note');
    const markerEl = this.tunerElement.querySelector('.tuner-cents-marker');
    const centsEl = this.tunerElement.querySelector('.tuner-cents-value');

    if (noteEl) noteEl.textContent = noteName;
    if (centsEl) {
      const sign = cents > 0 ? '+' : '';
      centsEl.textContent = `${sign}${cents} ${Math.abs(cents) === 1 ? 'cent' : 'cents'}`;
    }
    if (markerEl) {
      // Map -50..+50 cents to 0%..100% position
      const pct = 50 + cents;
      markerEl.style.left = `${Math.max(0, Math.min(100, pct))}%`;

      // Color: green when in tune, yellow/red when off
      const absCents = Math.abs(cents);
      if (absCents <= 5) {
        markerEl.style.background = '#00ff88';
      } else if (absCents <= 15) {
        markerEl.style.background = '#ffcc00';
      } else {
        markerEl.style.background = '#ff4455';
      }
    }
  }

  resetTuner() {
    if (!this.tunerElement || this.lastNote === null) return;
    this.lastNote = null;
    this.tunerElement.querySelector('.tuner-note').textContent = '--';
    this.tunerElement.querySelector('.tuner-cents-value').textContent = 'Waiting for a tone';
    const marker = this.tunerElement.querySelector('.tuner-cents-marker');
    marker.style.left = '50%';
    marker.style.background = 'var(--text-dim)';
  }

  destroy() {
    this.hideReference();
    this.disableTuner();
  }
}
