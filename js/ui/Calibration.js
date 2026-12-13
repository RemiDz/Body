/**
 * Resonance Body Map - Calibration
 * Microphone sensitivity and noise floor calibration
 */

import { UI_CONFIG, AUDIO_CONFIG } from '../config.js';
import { clamp, MovingAverage } from '../utils/math.js';

export class Calibration {
  constructor(options = {}) {
    this.config = { 
      ...AUDIO_CONFIG, 
      ...UI_CONFIG, 
      ...options 
    };
    
    // Current calibration values
    this.gain = this.config.defaultGain || 1.0;
    this.noiseFloor = this.config.noiseFloor || -55;
    this.glowIntensity = 1.0;
    this.particlesEnabled = true;
    this.cascadeEnabled = true;
    this.cymaticsEnabled = true;
    this.cymaticsPosition = 'region';
    this.tunerEnabled = false;
    this.freqRefEnabled = false;
    this.colorTheme = 'default';
    this.vizPreset = 'standard';
    
    // Calibration state
    this.isCalibrating = false;
    this.calibrationProgress = 0;
    this.calibrationSamples = [];
    this.calibrationDuration = 3000; // ms
    this.calibrationStartTime = 0;
    
    // Level tracking
    this.levelHistory = new MovingAverage(30);
    this.peakLevel = -100;
    
    // Callbacks
    this.onCalibrationComplete = null;
    this.onSettingsChange = null;
  }
  
  /**
   * Start auto-calibration
   * Records ambient noise level for a period
   */
  startCalibration() {
    if (this.isCalibrating) return;
    
    this.isCalibrating = true;
    this.calibrationProgress = 0;
    this.calibrationSamples = [];
    this.calibrationStartTime = performance.now();
    
    console.log('Calibration started...');
    
    return new Promise((resolve) => {
      this.calibrationResolve = resolve;
      // Avoid a permanently disabled button if input is interrupted.
      this.calibrationTimeout = setTimeout(() => this.finishCalibration(), this.calibrationDuration + 1000);
    });
  }
  
  /**
   * Process a calibration sample
   * @param {number} levelDb - Current audio level in dB
   */
  processSample(levelDb) {
    if (!this.isCalibrating) return;
    
    const elapsed = performance.now() - this.calibrationStartTime;
    this.calibrationProgress = Math.min(elapsed / this.calibrationDuration, 1);
    
    // Collect sample
    if (Number.isFinite(levelDb)) this.calibrationSamples.push(levelDb);
    
    // Check if calibration is complete
    if (elapsed >= this.calibrationDuration) {
      this.finishCalibration();
    }
  }
  
  /**
   * Finish calibration and calculate optimal settings
   */
  finishCalibration() {
    if (!this.isCalibrating) return;
    
    this.isCalibrating = false;
    clearTimeout(this.calibrationTimeout);
    
    if (this.calibrationSamples.length < 10 || this.calibrationSamples.every(level => level <= -120)) {
      if (this.calibrationResolve) {
        this.calibrationResolve({ success: false });
        this.calibrationResolve = null;
      }
      return;
    }
    
    // Calculate statistics
    const sorted = [...this.calibrationSamples].sort((a, b) => a - b);
    
    // Use median for robustness against outliers
    const median = sorted[Math.floor(sorted.length / 2)];
    
    // Calculate percentiles
    const p25 = sorted[Math.floor(sorted.length * 0.25)];
    const p75 = sorted[Math.floor(sorted.length * 0.75)];
    const iqr = p75 - p25; // Interquartile range
    
    // Calculate mean (for reference)
    const mean = this.calibrationSamples.reduce((a, b) => a + b, 0) / this.calibrationSamples.length;
    
    // Calculate standard deviation
    const variance = this.calibrationSamples.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / this.calibrationSamples.length;
    const stdDev = Math.sqrt(variance);
    
    // The analyzer reports post-gain dB. Compensate for any gain change
    // before setting the threshold so the measured margin stays valid.
    const previousGain = this.gain;
    if (p75 < -50) this.gain *= 1.5;
    else if (p75 > -20) this.gain *= 0.7;
    this.gain = clamp(Math.round(this.gain * 10) / 10, ...this.config.gainRange);
    const gainShift = 20 * Math.log10(this.gain / previousGain);
    // Keep individual knocks or clicks from shifting the entire noise floor.
    const suggestedNoiseFloor = median + Math.max(5, iqr * 1.5) + gainShift;
    this.noiseFloor = clamp(Math.round(suggestedNoiseFloor), ...this.config.noiseFloorRange);

    const results = {
      success: true,
      noiseFloor: this.noiseFloor,
      gain: this.gain,
      stats: {
        median,
        mean,
        stdDev,
        min: sorted[0],
        max: sorted[sorted.length - 1],
        samples: this.calibrationSamples.length
      }
    };
    
    console.log('Calibration complete:', results);
    
    // Notify listeners
    if (this.onCalibrationComplete) {
      this.onCalibrationComplete(results);
    }
    
    if (this.calibrationResolve) {
      this.calibrationResolve(results);
      this.calibrationResolve = null;
    }
    
    // Emit settings change
    this.emitChange({ gain: this.gain, noiseFloor: this.noiseFloor });
  }
  
  /**
   * Cancel calibration
   */
  cancelCalibration() {
    if (!this.isCalibrating) return;
    
    this.isCalibrating = false;
    clearTimeout(this.calibrationTimeout);
    this.calibrationSamples = [];
    
    if (this.calibrationResolve) {
      this.calibrationResolve({ success: false, cancelled: true });
      this.calibrationResolve = null;
    }
  }
  
  // Preserve the public setters used by clients of window.resonanceApp.
  setGain(gain) { this.applySettings({ gain }); }
  setNoiseFloor(noiseFloor) { this.applySettings({ noiseFloor }); }
  setGlowIntensity(glowIntensity) { this.applySettings({ glowIntensity }); }
  setParticlesEnabled(particlesEnabled) { this.applySettings({ particlesEnabled }); }
  setCascadeEnabled(cascadeEnabled) { this.applySettings({ cascadeEnabled }); }
  setCymaticsEnabled(cymaticsEnabled) { this.applySettings({ cymaticsEnabled }); }
  setCymaticsPosition(cymaticsPosition) { this.applySettings({ cymaticsPosition }); }
  setTunerEnabled(tunerEnabled) { this.applySettings({ tunerEnabled }); }
  setFreqRefEnabled(freqRefEnabled) { this.applySettings({ freqRefEnabled }); }
  setColorTheme(colorTheme) { this.applySettings({ colorTheme }); }
  setVizPreset(vizPreset) { this.applySettings({ vizPreset }); }

  // Saved values can come from older versions. Validate each field separately
  // so one malformed setting cannot break the app or poison the audio graph.
  applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    const valid = {};
    if (Number.isFinite(settings.gain)) valid.gain = clamp(settings.gain, ...this.config.gainRange);
    if (Number.isFinite(settings.noiseFloor)) valid.noiseFloor = clamp(settings.noiseFloor, ...this.config.noiseFloorRange);
    if (Number.isFinite(settings.glowIntensity)) valid.glowIntensity = clamp(settings.glowIntensity, 0.3, 2);
    for (const key of ['particlesEnabled', 'cascadeEnabled', 'cymaticsEnabled', 'tunerEnabled', 'freqRefEnabled']) {
      if (typeof settings[key] === 'boolean') valid[key] = settings[key];
    }
    if (['region', 'center'].includes(settings.cymaticsPosition)) valid.cymaticsPosition = settings.cymaticsPosition;
    if (['default', 'earth', 'ocean', 'sunset', 'mono'].includes(settings.colorTheme)) valid.colorTheme = settings.colorTheme;
    if (['subtle', 'standard', 'dramatic'].includes(settings.vizPreset)) valid.vizPreset = settings.vizPreset;
    if (!Object.keys(valid).length) return;
    Object.assign(this, valid);
    this.emitChange(valid);
  }

  /**
   * Get current settings
   */
  getSettings() {
    return {
      gain: this.gain,
      noiseFloor: this.noiseFloor,
      glowIntensity: this.glowIntensity,
      particlesEnabled: this.particlesEnabled,
      cascadeEnabled: this.cascadeEnabled,
      cymaticsEnabled: this.cymaticsEnabled,
      cymaticsPosition: this.cymaticsPosition,
      tunerEnabled: this.tunerEnabled,
      freqRefEnabled: this.freqRefEnabled,
      colorTheme: this.colorTheme,
      vizPreset: this.vizPreset
    };
  }
  
  /**
   * Emit settings change event
   */
  emitChange(changed) {
    this.onSettingsChange?.(this.getSettings(), changed);
  }

  /**
   * Update level tracking
   * @param {number} levelDb - Current audio level in dB
   */
  updateLevel(levelDb) {
    const smoothed = this.levelHistory.add(levelDb);
    
    if (levelDb > this.peakLevel) {
      this.peakLevel = levelDb;
    }
    
    // Slowly decay peak toward silence
    // Use time-based decay to be frame-rate independent
    const now = performance.now();
    const dt = this._lastUpdateTime ? (now - this._lastUpdateTime) / 16.67 : 1;
    this._lastUpdateTime = now;
    this.peakLevel = Math.max(this.peakLevel - 0.05 * dt, -100); // Lower bound (#32)
    
    // Process calibration sample if calibrating
    if (this.isCalibrating) {
      this.processSample(levelDb);
    }
    
    return {
      current: levelDb,
      smoothed,
      peak: this.peakLevel
    };
  }
  
  /**
   * Check if level is above noise floor
   */
  isAboveNoiseFloor(levelDb) {
    return levelDb > this.noiseFloor;
  }
  
  /**
   * Get calibration progress (0-1)
   */
  getCalibrationProgress() {
    return this.calibrationProgress;
  }
  
  /**
   * Check if calibration is in progress
   */
  isCalibrationInProgress() {
    return this.isCalibrating;
  }
  
  /**
   * Reset peak tracking
   */
  resetPeak() {
    this.peakLevel = -100;
    this.levelHistory.reset();
  }
  
  /**
   * Save settings to localStorage
   */
  saveSettings() {
    try {
      const settings = this.getSettings();
      localStorage.setItem('resonance-calibration', JSON.stringify(settings));
    } catch (e) {
      console.warn('Could not save settings:', e);
    }
  }
  
  /**
   * Load settings from localStorage
   */
  loadSettings() {
    try {
      const saved = localStorage.getItem('resonance-calibration');
      if (saved) {
        const settings = JSON.parse(saved);
        this.applySettings(settings);
        return this.getSettings();
      }
    } catch (e) {
      console.warn('Could not load settings:', e);
    }
    return null;
  }
  
  /**
   * Reset to defaults
   */
  resetToDefaults() {
    this.gain = this.config.defaultGain || 1.0;
    this.noiseFloor = this.config.noiseFloor || -55;
    this.glowIntensity = 1.0;
    this.particlesEnabled = true;
    this.cascadeEnabled = true;
    this.cymaticsEnabled = true;
    this.cymaticsPosition = 'region';
    this.tunerEnabled = false;
    this.freqRefEnabled = false;
    this.colorTheme = 'default';
    this.vizPreset = 'standard';
    this.emitChange();
    this.saveSettings();
  }
}
