/**
 * Resonance Body Map - Session Recorder
 * Records region activations over time for post-session review
 */

import { FREQUENCY_REGIONS } from '../config.js';

export class SessionRecorder {
  constructor() {
    this.regions = FREQUENCY_REGIONS;
    this.isRecording = false;
    this.startTime = 0;

    // Accumulated activation time (ms) per region
    this.activationTime = {};
    // Peak intensity per region
    this.peakIntensity = {};
    // Frequency history (sampled every 500ms)
    this.frequencyHistory = [];
    this.lastSampleTime = 0;
    this.sampleInterval = 500; // ms

    this.reset();
  }

  reset() {
    for (const name of Object.keys(this.regions)) {
      this.activationTime[name] = 0;
      this.peakIntensity[name] = 0;
    }
    this.frequencyHistory = [];
    this.lastSampleTime = -this.sampleInterval;
    this.lastFrameElapsed = 0;
    this.pausedMs = 0;
    this.pausedAt = null;
    this.stopTime = null;
    this.isPaused = false;
  }

  start() {
    this.reset();
    this.startTime = performance.now();
    this.stopTime = null;
    this.isRecording = true;
  }

  pause() {
    if (!this.isRecording || this.isPaused) return;
    this.pausedAt = performance.now();
    this.isPaused = true;
  }

  resume() {
    if (!this.isRecording || !this.isPaused) return;
    this.pausedMs += performance.now() - this.pausedAt;
    this.pausedAt = null;
    this.isPaused = false;
  }

  stop() {
    if (!this.isRecording) return;
    this.stopTime = performance.now();
    if (this.isPaused) this.pausedMs += this.stopTime - this.pausedAt;
    this.pausedAt = null;
    this.isPaused = false;
    this.isRecording = false;
  }

  getActiveElapsed() {
    const end = this.stopTime ?? performance.now();
    const currentPause = this.isPaused ? end - this.pausedAt : 0;
    return Math.max(0, end - this.startTime - this.pausedMs - currentPause);
  }

  /**
   * Called each frame with current intensities and frequency
   */
  record(intensities, dominantFrequency, deltaTime) {
    if (!this.isRecording || this.isPaused) return;

    const now = this.getActiveElapsed();
    // Physics uses a capped delta, but region activity must account for the
    // full active time on slower displays. Explicit deltas support replays.
    const frameMs = deltaTime ?? Math.max(0, now - this.lastFrameElapsed);
    this.lastFrameElapsed = now;

    // Accumulate activation time
    for (const [name, intensity] of Object.entries(intensities)) {
      if (intensity > 0.15) {
        this.activationTime[name] += frameMs;
      }
      if (intensity > this.peakIntensity[name]) {
        this.peakIntensity[name] = intensity;
      }
    }

    // Sample frequency history
    if (now - this.lastSampleTime >= this.sampleInterval) {
      // Capture region intensities snapshot alongside frequency
      const snapshot = {};
      for (const [name, intensity] of Object.entries(intensities)) {
        snapshot[name] = Math.round(intensity * 100) / 100;
      }
      this.frequencyHistory.push({
        time: now,
        frequency: dominantFrequency || 0,
        regions: snapshot
      });
      this.lastSampleTime = now;
    }
  }

  /**
   * Get session summary data
   */
  getSummary() {
    const totalTime = this.getActiveElapsed();
    const regionNames = Object.keys(this.regions);

    // Calculate percentages
    const summary = {};
    for (const name of regionNames) {
      // The first animation delta can straddle the start of the recording.
      const activeMs = Math.min(this.activationTime[name], totalTime);
      summary[name] = {
        label: this.regions[name].label,
        color: this.regions[name].colorHex,
        glowColor: this.regions[name].glowHex,
        activationMs: activeMs,
        activationPercent: totalTime > 0
          ? Math.round((activeMs / totalTime) * 100)
          : 0,
        peakIntensity: Math.round(this.peakIntensity[name] * 100)
      };
    }

    return {
      totalDurationMs: totalTime,
      regions: summary,
      frequencyHistory: this.frequencyHistory
    };
  }

  /**
   * Export session as JSON
   */
  exportJSON() {
    return JSON.stringify(this.getSummary(), null, 2);
  }
}
