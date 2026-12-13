import { INSTRUMENT_REFERENCE as instruments, FREQUENCY_REGIONS, getRegionForFrequency } from '../config.js';
import { rangeLabel } from './FrequencyReference.js';

// Use the unrounded endpoints of the example pitches, including B4 just below
// the 494 Hz boundary. Only measured overtones should light extra regions.
export function instrumentExamples() {
  const bowls = instruments.crystalBowls;
  const singing = instruments.singingBowls;
  return [
    ['Monochord', [instruments.monochord.fundamental], 'A low C2 drone with rich overtones.'],
    ['Crystal bowls', [bowls.C4, bowls.B4], 'Example set tuned from C4 to B4.'],
    ['Large singing bowl', singing.large],
    ['Medium singing bowl', singing.medium],
    ['Small singing bowl', singing.small],
    ['Didgeridoo', instruments.didgeridoo.fundamental, 'The drone can carry strong upper harmonics.'],
    ['Gong', instruments.gong.range, 'A broad wash of sound may have no single stable note.'],
    ...Object.values(instruments.tuningForks).map(hz => ['Tuning fork', [hz]])
  ].map(([name, range, description]) => {
    const labels = range.map(hz => getRegionForFrequency(hz).config.label);
    return { name, range, description, regions: [...new Set(labels)].join(' → ') };
  });
}

export class InstrumentGuide {
  toggle() {
    if (this.overlay?.open) this.hide();
    else this.show();
  }

  show() {
    this.hide();
    const rows = instrumentExamples().map(({ name, range, regions, description }) => `
      <div class="guide-row">
        <h3 class="guide-name">${name}<span class="guide-freq">${range.join('–')} Hz</span></h3>
        <div class="guide-regions">${regions}</div>
        ${description ? `<p class="guide-desc">${description}</p>` : ''}
      </div>`).join('');

    const key = Object.entries(FREQUENCY_REGIONS).map(([name, cfg]) => `
      <span class="guide-region-chip">
        <span class="guide-dot" style="--band:var(--color-${name.toLowerCase()}-glow)"></span>
        ${cfg.label} ${rangeLabel(cfg)}
      </span>`).join('');

    const dialog = document.createElement('dialog');
    this.overlay = dialog;
    dialog.className = 'overlay instrument-guide-overlay';
    dialog.setAttribute('aria-labelledby', 'guideTitle');
    dialog.innerHTML = `
      <div class="overlay-content instrument-guide-content">
        <div class="settings-header">
          <h2 class="settings-title" id="guideTitle">Instrument guide</h2>
          <button class="btn btn-icon btn-close guide-close-btn" aria-label="Close guide" autofocus>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M6 6l12 12M6 18 18 6"/>
            </svg>
          </button>
        </div>
        <p class="guide-intro">Each colour represents a frequency band. The seven regions are inspired by chakras and have no diagnostic meaning.</p>
        <div class="guide-region-chips">${key}</div>
        <p class="guide-intro">These examples show the main pitch. Tuning varies by instrument, and overtones can light up other regions.</p>
        <div class="guide-list">${rows}</div>
      </div>`;
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (this.overlay === dialog) this.overlay = null;
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('.guide-close-btn')) this.hide();
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  hide() { this.overlay?.close(); }
  destroy() { this.hide(); }
}
