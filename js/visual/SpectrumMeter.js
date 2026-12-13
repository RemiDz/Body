import { FREQUENCY_REGIONS, AUDIO_CONFIG } from '../config.js';
import { motionPreference } from './Effects.js';

const frequencies = [AUDIO_CONFIG.minFrequency,
  ...Object.values(FREQUENCY_REGIONS).map(region => region.center), AUDIO_CONFIG.maxFrequency];
const bandCount = 64;

// Use the same frequency landmarks as the body. The meter lives in the
// source row, so its geometry never depends on camera angle or zoom.
export class SpectrumMeter {
  constructor(trace) {
    this.trace = trace;
    this.bands = new Float64Array(bandCount);
    this.levels = new Float64Array(bandCount);
    this.clear();
  }

  // Pool every FFT bin once. In particular, keep the full range between
  // the Crown centre and 2 kHz instead of collapsing high overtones.
  downsampleFrequencyData(bins) {
    this.bands.fill(0);
    let segment = 0;
    for (const { frequency, amplitude } of bins) {
      if (!(amplitude > 0) || frequency < frequencies[0] || frequency > frequencies.at(-1)) continue;
      while (segment < frequencies.length - 2 && frequency > frequencies[segment + 1]) segment++;
      const part = (frequency - frequencies[segment]) / (frequencies[segment + 1] - frequencies[segment]);
      const band = Math.round((segment + part) * (bandCount - 1) / (frequencies.length - 1));
      this.bands[band] = Math.max(this.bands[band], amplitude);
    }
    return this.bands;
  }

  update(analyzer, now) {
    const elapsed = this.lastUpdate == null ? 33 : now - this.lastUpdate;
    if (this.lastUpdate != null && elapsed < (motionPreference?.matches ? 125 : 32)) return;
    const bins = analyzer.getFrequencyRange(AUDIO_CONFIG.minFrequency, AUDIO_CONFIG.maxFrequency);
    if (!bins?.length) { this.clear(); return; }
    this.lastUpdate = now;
    const bands = this.downsampleFrequencyData(bins);
    for (let i = 0; i < bandCount; i++) {
      const rate = bands[i] > this.levels[i] ? 35 : 140;
      this.levels[i] += (bands[i] - this.levels[i]) * (1 - Math.exp(-elapsed / rate));
    }
    this.draw();
  }

  draw() {
    // One path, with room for rounded caps at full scale in a 192 × 28 viewBox.
    let path = '', peak = 0;
    for (let i = 0; i < bandCount; i++) {
      const height = Math.round(12 * Math.sqrt(Math.min(1, this.levels[i])));
      peak = Math.max(peak, height);
      path += 'M' + (i * 3 + 1.5) + ' ' + (14 - height) + 'v' + (2 * height);
    }
    this.trace.setAttribute('d', path);
    this.trace.setAttribute('opacity', (38 + peak * 5) / 100);
  }

  clear() {
    if (this.lastUpdate === null) return;
    this.lastUpdate = null;
    this.levels.fill(0);
    this.draw();
  }
}
