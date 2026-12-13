/**
 * Resonance Body Map - Frequency Mapper
 * Maps detected frequencies to body regions
 */

import { FREQUENCY_REGIONS, VISUAL_CONFIG, getRegionForFrequency, getResonanceStrength } from '../config.js';
import { clamp, smoothstep, expDecay } from '../utils/math.js';

export class FrequencyMapper {
  constructor(options = {}) {
    this.regions = FREQUENCY_REGIONS;
    this.config = { ...VISUAL_CONFIG, ...options };
    
    // Current intensity values for each region (0-1)
    this.intensities = {};
    
    // Target intensities (what we're approaching)
    this.targetIntensities = {};
    
    // Resonance-based intensity tracking
    this.resonanceValues = {};
    this.harmonicContributions = {};
    
    // Hysteresis state for dominant region stability
    this.lastDominant = null;
    this.lastDominantTime = 0;
    this.dominantHistory = [];
    
    // Initialize all regions to 0
    this.reset();
  }
  
  /**
   * Reset all region intensities to 0
   */
  reset() {
    this.fundamentalRegion = null;
    for (const regionName of Object.keys(this.regions)) {
      this.intensities[regionName] = 0;
      this.targetIntensities[regionName] = 0;
      this.resonanceValues[regionName] = 0;
      this.harmonicContributions[regionName] = 0;
    }
    this.lastDominant = null;
    this.lastDominantTime = 0;
    this.dominantHistory = [];
  }
  
  getRegionNameForFrequency(frequency) {
    return getRegionForFrequency(frequency)?.name || null;
  }

  isOvertoneOf(frequency, fundamental, profile) {
    const ratio = frequency / fundamental;
    const h = Math.round(ratio);
    if (h < 2 || h > 12) return false;
    if (!profile) return Math.abs(ratio / h - 1) < 0.012;
    // Suppress only the measured peak which the profile will add back.
    // High independent tones alongside low drones must still reach the map.
    const harmonic = profile[h - 1];
    return harmonic?.present && harmonic.frequency === frequency;
  }

  getNeighborRegions(regionName) {
    const order = ['root', 'sacral', 'solar', 'heart', 'throat', 'thirdEye', 'crown'];
    const i = order.indexOf(regionName);
    return {
      prev: i > 0 ? order[i - 1] : null,
      next: i < order.length - 1 ? order[i + 1] : null
    };
  }
  
  /**
   * Update region intensities based on audio analysis data
   * @param {Object} audioData - Data from AudioAnalyzer.analyze()
   * @param {number} deltaTime - Time since last update in ms (defaults to 16.67ms for 60fps)
   * @returns {Object} Current region intensities
   */
  update(audioData, deltaTime = 16.67) {
    // Reset targets and tracking values
    for (const regionName of Object.keys(this.regions)) {
      this.targetIntensities[regionName] = 0;
      this.resonanceValues[regionName] = 0;
      this.harmonicContributions[regionName] = 0;
    }

    this.fundamentalRegion = null;

    if (audioData && audioData.isActive) {
      const f0 = audioData.dominantFrequency > 0 ? audioData.dominantFrequency : 0;
      if (f0 && (audioData.fundamentalConfidence ?? 0) >= 0.3) {
        this.fundamentalRegion = this.getRegionNameForFrequency(f0);
      }

      if (audioData.peaks) {
        for (const peak of audioData.peaks) {
          // Overtones of the detected fundamental are weighted by
          // processHarmonicProfile below; lighting them at full strength here
          // let a note's harmonics outshine its own region.
          if (f0 && audioData.harmonicProfile && this.isOvertoneOf(peak.frequency, f0, audioData.harmonicProfile)) continue;
          const measuredBase = audioData.harmonicProfile?.[0];
          this.processPeak(f0 && measuredBase?.present && measuredBase.frequency === peak.frequency
            ? { frequency: f0, amplitude: peak.amplitude } : peak);
        }
      }
      
      // Process harmonic profile if available
      if (audioData.harmonicProfile && audioData.dominantFrequency > 0) {
        this.processHarmonicProfile(audioData.harmonicProfile);
      }
    }

    const dt = Math.max(0, deltaTime) / 1000;
    const attackTau = Math.max(0.01, (this.config.attackTime || 100) / 1000);
    const decayTau = Math.max(0.01, (this.config.decayTime || 300) / 1000);

    for (const regionName of Object.keys(this.regions)) {
      const target = this.targetIntensities[regionName];
      const current = this.intensities[regionName];

      if (target > current) {
        // Smooth approach to target (time-based)
        this.intensities[regionName] = expDecay(current, target, 1 / attackTau, dt);
      } else {
        // A quieter note still has energy: approach its target without undershooting.
        this.intensities[regionName] = expDecay(current, target, 1 / decayTau, dt);
      }

      this.intensities[regionName] = clamp(
        this.intensities[regionName],
        this.config.glowMinOpacity,
        this.config.glowMaxOpacity
      );
    }

    return { ...this.intensities };
  }
  
  /**
   * Process a single frequency peak and update target intensities
   * Implements resonance-based intensity with boundary blending
   */
  processPeak({ frequency, amplitude }, overtone = false) {
    const primary = this.getRegionNameForFrequency(frequency);
    if (!primary || !Number.isFinite(amplitude) || amplitude <= 0) return;

    const cfg = this.regions[primary];
    // Overtone amplitudes already have a harmonic-order weight.
    const resonance = overtone ? 1 : getResonanceStrength(frequency, primary);
    if (!overtone) this.resonanceValues[primary] = Math.max(this.resonanceValues[primary], resonance);

    const blend = 20;
    const { prev, next } = this.getNeighborRegions(primary);
    const lower = prev ? 0.5 * (1 - smoothstep(cfg.min, cfg.min + blend, frequency)) : 0;
    const upper = next ? 0.5 * smoothstep(cfg.max - blend, cfg.max, frequency) : 0;
    const strength = amplitude * resonance;
    this.applyContribution(primary, strength * (1 - lower - upper), overtone);
    if (lower > 0) this.applyContribution(prev, strength * lower, overtone);
    if (upper > 0) this.applyContribution(next, strength * upper, overtone);
  }

  applyContribution(name, strength, overtone) {
    if (overtone) this.harmonicContributions[name] = Math.max(this.harmonicContributions[name], strength);
    const intensity = strength * this.config.glowIntensityMultiplier;
    this.targetIntensities[name] = Math.max(this.targetIntensities[name], intensity);
  }

  processHarmonicProfile(harmonicProfile) {
    for (const harmonic of harmonicProfile) {
      // The first harmonic is the measured pitch. Adding it a second time
      // without blending used to make the brightest colour jump at every edge.
      if (harmonic.harmonic < 2 || !harmonic.present || harmonic.amplitude < 0.1) continue;
      const amplitude = harmonic.amplitude * 0.5 / Math.sqrt(harmonic.harmonic);
      this.processPeak({ frequency: harmonic.frequency, amplitude }, true);
    }
  }

  /**
   * Get the dominant region (highest intensity) with improved stability
   * Uses hysteresis and dominant history tracking to prevent flickering
   */
  getDominantRegion() {
    const now = performance.now();
    
    let maxIntensity = 0;
    let dominant = null;
    
    for (const [regionName, intensity] of Object.entries(this.intensities)) {
      if (intensity > maxIntensity) {
        maxIntensity = intensity;
        dominant = regionName;
      }
    }
    
    const peakThreshold = this.config.peakThreshold ?? 0.2;
    if (maxIntensity < peakThreshold) {
      this.lastDominant = null;
      this.dominantHistory.length = 0;
      return null;
    }

    // The region of the detected fundamental is what the note "is"; overtone
    // regions can be brighter (crown spans a wide band) but shouldn't name it.
    const fr = this.fundamentalRegion;
    const hasFundamental = fr && (this.intensities[fr] || 0) >= peakThreshold * 0.5;
    if (hasFundamental) {
      dominant = fr;
      maxIntensity = this.intensities[fr];
    }
    
    // Update history (prune eagerly to prevent unbounded growth - #30)
    this.dominantHistory.push({ region: dominant, time: now, intensity: maxIntensity });
    // Hard cap to prevent growth between getter calls
    if (this.dominantHistory.length > 60) {
      this.dominantHistory = this.dominantHistory.slice(-30);
    }
    this.dominantHistory = this.dominantHistory.filter(h => now - h.time < 500);
    
    // Count occurrences in history
    const counts = {};
    for (const h of this.dominantHistory) {
      counts[h.region] = (counts[h.region] || 0) + 1;
    }
    
    // Hysteresis: prevent rapid toggling between regions
    const HOLD_MS = 400;          // Minimum time before switching
    const SWITCH_MARGIN = 1.25;   // New region must be 25% stronger to switch
    
    if (this.lastDominant && dominant !== this.lastDominant) {
      const cur = this.intensities[this.lastDominant] || 0;
      const cand = this.intensities[dominant] || 0;
      
      const recentlySwitched = (now - this.lastDominantTime) < HOLD_MS;
      const notStrongEnough = cand < cur * SWITCH_MARGIN;
      const notFrequentEnough = counts[dominant] < this.dominantHistory.length * 0.6;
      
      if (!hasFundamental && cur >= peakThreshold && (recentlySwitched || (notStrongEnough && notFrequentEnough))) {
        // Keep previous dominant - not strong enough or too soon to switch
        dominant = this.lastDominant;
        maxIntensity = cur;
      } else {
        // Switch to new dominant
        this.lastDominant = dominant;
        this.lastDominantTime = now;
      }
    } else if (!this.lastDominant) {
      // Re-reading the same note must not restart the hold timer.
      this.lastDominant = dominant;
      this.lastDominantTime = now;
    }
    
    return {
      name: dominant,
      intensity: maxIntensity,
      resonance: this.resonanceValues[dominant] || 0,
      harmonicContribution: this.harmonicContributions[dominant] || 0,
      config: this.regions[dominant]
    };
  }
  
  /**
   * Get all active regions (above threshold)
   */
  getActiveRegions(threshold = 0.1) {
    const active = [];
    
    for (const [regionName, intensity] of Object.entries(this.intensities)) {
      if (intensity > threshold) {
        active.push({
          name: regionName,
          intensity,
          config: this.regions[regionName]
        });
      }
    }
    
    // Sort by intensity (highest first)
    active.sort((a, b) => b.intensity - a.intensity);
    
    return active;
  }
  
  /**
   * Get region info for a specific frequency
   */
  getRegionForFrequency(frequency) {
    return getRegionForFrequency(frequency);
  }
  
  /**
   * Interpolate color for a frequency (blend between regions at boundaries)
   */
  getColorForFrequency(frequency) {
    const region = this.getRegionForFrequency(frequency);
    if (!region) return '#ffffff';
    return region.config.colorHex;
  }
  
  /**
   * Get glow color for a frequency
   */
  getGlowColorForFrequency(frequency) {
    const region = this.getRegionForFrequency(frequency);
    if (!region) return '#ffffff';
    return region.config.glowHex;
  }
  
  /**
   * Check if any region is active
   */
  isAnyActive(threshold = 0.1) {
    for (const intensity of Object.values(this.intensities)) {
      if (intensity > threshold) return true;
    }
    return false;
  }
  
  /**
   * Get total energy across all regions
   */
  getTotalEnergy() {
    let total = 0;
    for (const intensity of Object.values(this.intensities)) {
      total += intensity;
    }
    return total;
  }
  
  /**
   * Set glow intensity multiplier
   */
  setGlowIntensity(multiplier) {
    this.config.glowIntensityMultiplier = clamp(multiplier, 0.1, 3.0);
  }
  
  /**
   * Set decay rate
   */
  setDecayRate(rate) {
    // Fix: set decayTime (what update() reads) not glowDecayRate (#16)
    this.config.decayTime = clamp(rate, 50, 2000);
  }
}
