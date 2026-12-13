/**
 * Resonance Body Map - Session Summary
 * Displays post-session heatmap and frequency history
 */

import { FREQUENCY_REGIONS, getRegionForFrequency } from '../config.js';

// Region order bottom-to-top for stacking (root drawn first / bottom layer)
const REGION_STACK = ['root', 'sacral', 'solar', 'heart', 'throat', 'thirdEye', 'crown'];
// Display order: crown at top of list
const DISPLAY_ORDER = [...REGION_STACK].reverse();

export class SessionSummary {
  constructor() {
    this.overlay = null;
  }

  show(summary) {
    this.remove();

    const dur = summary.totalDurationMs;
    const mins = Math.floor(dur / 60000);
    const secs = Math.floor((dur % 60000) / 1000);
    const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

    const ordered = DISPLAY_ORDER
      .filter(name => summary.regions[name])
      .map(name => [name, summary.regions[name]]);

    const bars = ordered.map(([, r]) => {
      const pct = r.activationPercent;
      return `
        <div class="summary-bar-row">
          <div class="summary-bar-id">
            <span class="summary-chakra-icon" style="background:${r.color}"></span>
            <span class="summary-bar-label">${r.label}</span>
          </div>
          <div class="summary-bar-track">
            <div class="summary-bar-fill" style="width:${pct}%;background:${r.color}"></div>
          </div>
          <span class="summary-bar-value">${pct}%</span>
        </div>`;
    }).join('');

    const timeline = this.buildTimeline(summary.frequencyHistory, summary.totalDurationMs);

    const dialog = document.createElement('dialog');
    this.overlay = dialog;
    this.overlay.className = 'overlay session-summary-overlay';
    dialog.setAttribute('aria-label', 'Session summary');
    this.overlay.innerHTML = `
      <div class="overlay-content session-summary-content">
        <h3 class="settings-title">Session summary</h3>
        <p class="summary-duration">${dur < 1000 ? 'Under 1 second' : timeStr} · Time active by region</p>
        <div class="summary-bars">${bars}</div>
        ${timeline ? `
        <div class="summary-sparkline-wrap">
          <p class="summary-spark-label">Intensity over time</p>
          ${timeline}
        </div>` : ''}
        <div class="summary-actions">
          <button class="btn btn-primary summary-close-btn">
            <span class="btn-text">Close</span>
          </button>
          <button class="btn summary-export-btn">
            <span class="btn-text">Export JSON</span>
          </button>
        </div>
      </div>`;

    document.body.appendChild(this.overlay);

    this.overlay.querySelector('.summary-close-btn')
      ?.addEventListener('click', () => this.remove());

    this.overlay.querySelector('.summary-export-btn')
      ?.addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `sonolux-session-${Date.now()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      });

    dialog.addEventListener('close', () => {
      if (this.overlay === dialog) this.remove();
    }, { once: true });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) this.remove();
    });
    dialog.showModal();
  }

  /**
   * Build a stacked region activity timeline.
   * Each region gets a horizontal color band whose opacity reflects intensity over time.
   */
  buildTimeline(history, totalDurationMs) {
    if (!history || history.length < 3) return '';
    // Check if region data is available (new recorder format)
    if (!history[0].regions) return this.buildLegacySparkline(history, totalDurationMs);

    // Average samples into a fixed number of display columns. The JSON
    // export retains every sample, even for an hours-long performance.
    const left = 66, width = 232, rowHeight = 14;
    const duration = totalDurationMs || history.at(-1).time || 1;
    const columns = Math.min(width, history.length);
    const columnWidth = width / columns;
    const bins = Array.from({ length: columns }, () => ({ count: 0, levels: {} }));
    for (const sample of history) {
      const col = Math.min(columns - 1, Math.floor(sample.time / duration * columns));
      const bin = bins[col];
      bin.count++;
      for (const region of DISPLAY_ORDER) {
        bin.levels[region] = (bin.levels[region] || 0) + (sample.regions[region] || 0);
      }
    }

    let svg = `<svg class="summary-sparkline" viewBox="0 0 300 115" style="height:auto" role="img"
      aria-label="Region intensity over time" font-family="var(--font-body)" font-size="9" fill="var(--text-bright)">`;
    DISPLAY_ORDER.forEach((name, row) => {
      const cfg = FREQUENCY_REGIONS[name];
      const y = row * rowHeight + 1;
      svg += `<text x="1" y="${y + 9}">${cfg.label}</text>
        <rect x="${left}" y="${y}" width="${width}" height="11" rx="2" fill="var(--ui-border)"/>`;
      bins.forEach((bin, col) => {
        if (!bin.count) return;
        const level = Math.min(1, bin.levels[name] / bin.count);
        if (level < 0.01) return;
        const x = left + col * columnWidth;
        svg += `<rect x="${x.toFixed(2)}" y="${y}" width="${columnWidth.toFixed(2)}" height="11" fill="${cfg.colorHex}" opacity="${level.toFixed(2)}"/>`;
      });
    });
    const minutes = Math.floor(duration / 60000);
    const seconds = String(Math.floor(duration / 1000) % 60).padStart(2, '0');
    return svg + `<text x="${left}" y="111">0:00</text>
      <text x="${left + width}" y="111" text-anchor="end">${minutes}:${seconds}</text></svg>`;
  }

  /** Fallback for sessions recorded before region snapshots were added */
  buildLegacySparkline(history, totalDurationMs) {
    if (!history || history.length < 3) return '';

    const w = 300, h = 60, pad = 4;
    const maxT = totalDurationMs || history[history.length - 1].time || 1; // Use totalDurationMs + prevent divide-by-zero (#33)
    const maxF = Math.max(...history.map(p => p.frequency), 500);

    // Color each segment by which region the frequency falls in
    let svg = `<svg class="summary-sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">`;

    for (let i = 1; i < history.length; i++) {
      const prev = history[i - 1];
      const curr = history[i];
      const x1 = pad + (prev.time / maxT) * (w - pad * 2);
      const y1 = h - pad - (prev.frequency / maxF) * (h - pad * 2);
      const x2 = pad + (curr.time / maxT) * (w - pad * 2);
      const y2 = h - pad - (curr.frequency / maxF) * (h - pad * 2);

      const color = this.getFrequencyColor(curr.frequency);
      svg += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2" stroke-linecap="round" opacity="0.8"/>`;
    }

    svg += '</svg>';
    return svg;
  }

  getFrequencyColor(freq) {
    return getRegionForFrequency(freq)?.config.colorHex || 'rgba(255,255,255,0.3)';
  }

  remove() {
    if (this.overlay?.open) this.overlay.close();
    this.overlay?.remove();
    this.overlay = null;
  }
}
