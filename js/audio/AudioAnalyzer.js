/**
 * Resonance Body Map - Audio Analyzer
 * Handles Web Audio API setup and FFT analysis
 */

import { AUDIO_CONFIG } from '../config.js';
import { normalizeDb, clamp } from '../utils/math.js';

export class AudioAnalyzer {
  constructor(options = {}) {
    this.config = { ...AUDIO_CONFIG, ...options };
    
    this.audioContext = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.gainNode = null;
    this.outputGainNode = null;
    
    this.frequencyData = null;
    this.timeData = null;
    
    this.isInitialized = false;
    this.isActive = false;
    this._initializationId = 0;
    
    // Callbacks
    this.onError = null;
    this.onStateChange = null;
    
    // Track bound listeners for cleanup (#13)
    this._stateChangeHandler = null;
    this._trackEndedHandler = null;
    
    // Track MediaElementSource to avoid InvalidStateError (#3)
    this._mediaElementSourceMap = new WeakMap();
    
    // Fundamental frequency tracking
    this.lastFundamental = 0;
    this.fundamentalConfidence = 0;
    this.harmonicProfile = [];
    
    // Onset detection for transient reset
    this.prevRMS = 0;
    this.onsetThreshold = 3.0; // RMS ratio threshold for onset
    
    // Cache RMS per frame to avoid redundant calculation (#29)
    this._cachedRMS = 0;
    this._rmsFrameId = -1;
    this._frameCounter = 0;
  }
  
  /**
   * Check if running on iOS
   */
  static isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || 
           (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  
  /**
   * Enumerate available audio input devices
   * Must be called after getUserMedia has been granted at least once
   */
  static async getAudioInputDevices() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter(d => d.kind === 'audioinput')
        .map(d => ({ id: d.deviceId, label: d.label || `Microphone ${d.deviceId.slice(0, 8)}` }));
    } catch (e) {
      console.warn('Could not enumerate audio devices:', e);
      return [];
    }
  }
  
  /**
   * Initialize the audio system and request microphone access
   * IMPORTANT: This MUST be called during a user gesture (click/tap) on iOS
   */
  async init() {
    const initializationId = ++this._initializationId;
    const isIOS = AudioAnalyzer.isIOS();
    console.log('AudioAnalyzer init started, iOS detected:', isIOS);
    
    try {
      // Check if getUserMedia is available
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Microphone access not supported in this browser');
      }
      
      // Create audio context (without sampleRate for better compatibility)
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error('Web Audio API not supported in this browser');
      }
      
      // Create AudioContext during user gesture (critical for iOS)
      this.audioContext = new AudioContextClass();
      console.log('AudioContext created, state:', this.audioContext.state);
      
      // iOS Safari REQUIRES explicit resume() during user gesture
      if (this.audioContext.state === 'suspended') {
        console.log('Resuming suspended AudioContext...');
        await this.audioContext.resume();
        if (initializationId !== this._initializationId) return false;
        console.log('AudioContext resumed, state:', this.audioContext.state);
      }
      
      // Set up state change listener (store reference for cleanup - #13)
      this._stateChangeHandler = () => {
        if (this.audioContext) {
          console.log('AudioContext state changed:', this.audioContext.state);
        }
      };
      this.audioContext.addEventListener('statechange', this._stateChangeHandler);
      
      // Request microphone access with iOS-compatible constraints
      // iOS Safari: Simpler constraints work better
      let audioConstraints;
      if (isIOS) {
        // Start with very simple constraints for iOS
        audioConstraints = { audio: true };
      } else {
        audioConstraints = {
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            deviceId: this.config.audioDeviceId ? { exact: this.config.audioDeviceId } : undefined
          }
        };
      }
      
      console.log('Requesting microphone with constraints:', audioConstraints);
      
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      } catch (firstError) {
        if (initializationId !== this._initializationId) return false;
        // Denial is final. Retry only unsupported optional constraints, not a
        // refused permission or an explicitly selected unavailable microphone.
        if (firstError.name !== 'OverconstrainedError' || this.config.audioDeviceId) throw firstError;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (initializationId !== this._initializationId) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      this.stream = stream;
      
      console.log('Got media stream:', this.stream.active);
      
      // Monitor for stream ending (iOS can kill tracks after prolonged background)
      const audioTrack = this.stream.getAudioTracks()[0];
      if (audioTrack) {
        this._trackEndedHandler = () => {
          console.warn('Audio track ended unexpectedly (iOS background kill?)');
          this.isActive = false;
          if (this.onError) {
            this.onError(new Error('Microphone was disconnected. Please tap "Begin Listening" to restart.'));
          }
          if (this.onStateChange) {
            this.onStateChange('ended');
          }
        };
        audioTrack.addEventListener('ended', this._trackEndedHandler);
      }
      
      // Create source from microphone stream
      this.source = this.audioContext.createMediaStreamSource(this.stream);
      
      // Create gain node for sensitivity adjustment
      this.gainNode = this.audioContext.createGain();
      // iOS Safari: Boost gain by default (iOS has lower input levels)
      this.gainNode.gain.value = isIOS ? 3.0 : 1.0;
      
      // Create analyzer node with iOS-friendly settings
      this.analyser = this.audioContext.createAnalyser();
      // iOS: Use 4096 for ~10.8Hz bins (better low-freq resolution than 2048)
      this.analyser.fftSize = isIOS ? 4096 : this.config.fftSize;
      this.analyser.smoothingTimeConstant = this.config.smoothingTimeConstant;
      this.analyser.minDecibels = this.config.minDecibels;
      this.analyser.maxDecibels = this.config.maxDecibels;
      
      // Connect the audio graph
      this.source.connect(this.gainNode);
      this.gainNode.connect(this.analyser);
      
      // Create data arrays
      this.frequencyData = new Float32Array(this.analyser.frequencyBinCount);
      this.timeData = new Float32Array(this.analyser.fftSize);
      
      this.isInitialized = true;
      this.isActive = true;
      
      console.log('AudioAnalyzer initialized successfully');
      
      if (this.onStateChange) {
        this.onStateChange('listening');
      }
      
      return true;
      
    } catch (error) {
      if (initializationId !== this._initializationId) return false;
      console.error('AudioAnalyzer init error:', error.name, error.message);
      
      // Clean up resources on failure to prevent leaks (#2)
      if (this.stream) {
        this.stream.getTracks().forEach(track => track.stop());
        this.stream = null;
      }
      if (this.audioContext) {
        try { this.audioContext.close(); } catch (_) {}
        this.audioContext = null;
      }
      
      // Create user-friendly error message
      let userError = error;
      
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        userError = new Error('Microphone permission denied. Allow access in your browser’s site settings, then try again.');
      } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        userError = new Error('No microphone found. Please connect a microphone and try again.');
      } else if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        userError = new Error('Microphone is in use by another application. Please close other apps and try again.');
      } else if (error.name === 'OverconstrainedError') {
        userError = new Error('Microphone does not support requested settings. Trying default settings...');
      } else if (error.name === 'SecurityError') {
        userError = new Error('Microphone access blocked. Please use HTTPS or localhost.');
      } else if (error.name === 'AbortError') {
        userError = new Error('Microphone request was aborted. Please try again.');
      }
      
      if (this.onError) {
        this.onError(userError);
      }
      
      return false;
    }
  }
  
  /**
   * Initialize from an audio element (for file playback visualization)
   */
  async initFromAudioElement(audioElement, outputVolume = 1) {
    this._initializationId++;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!this.audioContext) {
        this.audioContext = new AudioContextClass();
      }
      
      // A blocked resume() may stay pending until another user gesture. Build
      // the graph now so the player can enable Play and resume from that tap.
      
      // Stop mic stream if switching from mic to file playback
      if (this.stream) {
        this.stream.getTracks().forEach(track => track.stop());
        this.stream = null;
      }
      
      // Disconnect previous source and gain if any
      if (this.source) {
        try { this.source.disconnect(); } catch (_) {}
        this.source = null;
      }
      if (this.gainNode) {
        try { this.gainNode.disconnect(); } catch (_) {}
        this.gainNode = null;
      }
      
      if (this.outputGainNode) {
        try { this.outputGainNode.disconnect(); } catch (_) {}
        this.outputGainNode = null;
      }

      // Reuse existing MediaElementSource if the element was already bound (#3)
      if (this._mediaElementSourceMap.has(audioElement)) {
        this.source = this._mediaElementSourceMap.get(audioElement);
      } else {
        this.source = this.audioContext.createMediaElementSource(audioElement);
        this._mediaElementSourceMap.set(audioElement, this.source);
      }
      
      this.gainNode = this.audioContext.createGain();
      this.gainNode.gain.value = 1.0;
      
      if (!this.analyser) {
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = this.config.fftSize;
        this.analyser.smoothingTimeConstant = this.config.smoothingTimeConstant;
        this.analyser.minDecibels = this.config.minDecibels;
        this.analyser.maxDecibels = this.config.maxDecibels;
      }
      
      // Keep playback volume separate from analysis sensitivity. Muting the
      // speakers must not mute the visualization (or amplify speaker output).
      this.outputGainNode = this.audioContext.createGain();
      this.outputGainNode.gain.value = Number.isFinite(outputVolume) ? clamp(outputVolume, 0, 1) : 1;
      this.source.connect(this.gainNode);
      this.gainNode.connect(this.analyser);
      this.source.connect(this.outputGainNode);
      this.outputGainNode.connect(this.audioContext.destination);
      
      this.frequencyData = new Float32Array(this.analyser.frequencyBinCount);
      this.timeData = new Float32Array(this.analyser.fftSize);
      
      this.isInitialized = true;
      this.isActive = this.audioContext.state === 'running';
      
      return true;
    } catch (error) {
      console.error('Audio file init error:', error);
      if (this.onError) this.onError(error);
      return false;
    }
  }
  
  /**
   * Resume audio context (required after user gesture on iOS)
   */
  async resume() {
    const context = this.audioContext, initializationId = this._initializationId;
    const activityId = this._activityId;
    if (!this.isInitialized || !context) return false;
    if (context.state === 'suspended' || context.state === 'interrupted') await context.resume();
    if (initializationId !== this._initializationId || context !== this.audioContext || activityId !== this._activityId) return false;
    this.isActive = true;
    return true;
  }

  /** Suspend without leaving an unhandled rejection if Stop closes the context. */
  suspend() {
    this._activityId = (this._activityId || 0) + 1;
    this.isActive = false;
    if (this.audioContext && this.audioContext.state !== 'closed') {
      this.audioContext.suspend().catch(() => {});
    }
  }

  setOutputVolume(value) {
    if (!this.outputGainNode || !Number.isFinite(value)) return;
    const now = this.audioContext.currentTime;
    this.outputGainNode.gain.cancelScheduledValues(now);
    this.outputGainNode.gain.setTargetAtTime(clamp(value, 0, 1), now, .015);
  }

  resetPitchTracking() {
    this.lastFundamental = 0;
    this.fundamentalConfidence = 0;
    this.harmonicProfile = [];
    this.prevRMS = 0;
  }

  /**
   * Set gain/sensitivity
   */
  setGain(value) {
    if (this.gainNode) {
      this.gainNode.gain.value = clamp(value, this.config.gainRange?.[0] || 0.1, this.config.gainRange?.[1] || 4.0);
    }
  }
  
  /**
   * Set noise floor threshold
   */
  setNoiseFloor(value) {
    this.config.noiseFloor = value;
  }
  
  /**
   * Analyze current audio and return frequency data
   */
  analyze() {
    if (!this.isInitialized || !this.isActive) {
      return null;
    }
    
    // Get frequency data
    this.analyser.getFloatFrequencyData(this.frequencyData);
    
    // Get time-domain data BEFORE any code that depends on it
    // (estimateFundamental uses calculateRMS for onset detection)
    this.analyser.getFloatTimeDomainData(this.timeData);
    
    // Increment frame counter and pre-compute RMS once per frame (#29)
    this._frameCounter++;
    this._cachedRMS = this.calculateRMS();
    this._rmsFrameId = this._frameCounter;
    
    // Calculate bin size for frequency mapping
    const sampleRate = this.audioContext.sampleRate;
    const binSize = sampleRate / this.analyser.fftSize;
    
    // Find peaks
    const peaks = this.findPeaks(binSize);
    
    // Use cached RMS level for overall activity detection
    const rmsLevel = this._cachedRMS;
    
    // Determine dominant frequency using improved fundamental estimation
    // This reduces octave/harmonic jumps by preferring the base tone
    const dominant = peaks.length > 0 ? peaks[0] : null;
    const dominantFrequency = this.estimateFundamental(peaks);
    
    // Check if audio is active (above noise floor)
    const isActive = dominant !== null && dominant.db > this.config.noiseFloor;
    
    return {
      peaks,
      dominantFrequency,
      dominantAmplitude: dominant ? dominant.amplitude : 0,
      dominantDb: dominant ? dominant.db : this.config.minDecibels,
      fundamentalConfidence: this.fundamentalConfidence,
      harmonicProfile: this.harmonicProfile,
      rmsLevel,
      isActive,
      binSize,
      sampleRate
    };
  }
  
  /**
   * Improved fundamental frequency estimation using:
   * 1. Harmonic Product Spectrum (HPS)
   * 2. Peak-based harmonic analysis
   * 3. Autocorrelation for low frequencies (especially on iOS)
   * 4. Onset detection for transient reset
   * 5. Temporal smoothing
   */
  estimateFundamental(peaks) {
    if (!peaks || peaks.length === 0) {
      // Decay tracking during silence so the next note isn't compared to a stale one
      this.updateFundamentalTracking(0, 0);
      return 0;
    }
    
    const binSize = this.audioContext.sampleRate / this.analyser.fftSize;
    
    // Onset detection: reset smoother on transients (use cached RMS - #29)
    const currentRMS = (this._rmsFrameId === this._frameCounter) ? this._cachedRMS : this.calculateRMS();
    const isOnset = this.prevRMS > 0 && currentRMS / (this.prevRMS + 1e-10) > this.onsetThreshold;
    this.prevRMS = currentRMS;
    
    if (isOnset) {
      // Reset fundamental tracking on transient — allows fast snap to new pitch
      this.lastFundamental = 0;
      this.fundamentalConfidence = 0;
    }
    
    // Method 1: Harmonic Product Spectrum
    const hpsResult = this.harmonicProductSpectrum(peaks, binSize);
    
    // Method 2: Peak-based harmonic analysis
    const peakResult = this.estimateFundamentalFromPeaks(peaks);
    
    // Method 3: Autocorrelation for low frequencies (< 150 Hz), especially useful on iOS
    let acResult = { frequency: 0, confidence: 0 };
    const lowestPeakFreq = peaks.length > 0 ? Math.min(...peaks.map(p => p.frequency)) : 999;
    if (lowestPeakFreq < 200 || (AudioAnalyzer.isIOS() && peaks[0]?.frequency < 300)) {
      acResult = this.autocorrelationPitch();
    }
    
    // Combine results from all methods
    let bestFreq = 0;
    let bestConfidence = 0;
    
    // Gather all candidates
    const candidates = [hpsResult, peakResult];
    if (acResult.confidence > 0.2) {
      candidates.push(acResult);
    }
    
    // Sort by confidence
    candidates.sort((a, b) => b.confidence - a.confidence);
    
    if (candidates.length > 0 && candidates[0].confidence > 0) {
      bestFreq = candidates[0].frequency;
      bestConfidence = candidates[0].confidence;
      
      // If top two agree (within harmonic relationship), boost confidence
      if (candidates.length > 1 && candidates[1].confidence > 0.15) {
        const ratio = Math.max(candidates[0].frequency, candidates[1].frequency) /
          Math.max(1e-6, Math.min(candidates[0].frequency, candidates[1].frequency));
        const nearInt = Math.abs(ratio - Math.round(ratio));
        if (nearInt < 0.08) {
          // They agree — use the lower one (more likely fundamental)
          bestFreq = Math.min(candidates[0].frequency, candidates[1].frequency);
          bestConfidence = Math.min(1, bestConfidence * 1.2);
        }
      }
    }
    
    // Build harmonic profile
    if (bestFreq > 0) {
      this.harmonicProfile = this.buildHarmonicProfile(bestFreq, peaks);
    }
    
    // Apply temporal smoothing
    this.updateFundamentalTracking(bestFreq, bestConfidence);
    
    return this.lastFundamental;
  }

  /**
   * Harmonic Product Spectrum analysis
   */
  harmonicProductSpectrum(peaks, binSize) {
    if (peaks.length === 0) return { frequency: 0, confidence: 0 };
    
    const maxBin = Math.ceil(this.config.maxFrequency / binSize);
    const spectrum = new Float32Array(maxBin + 2).fill(0);
    const peakFreqAtBin = new Float32Array(maxBin + 2).fill(0);
    
    for (const peak of peaks) {
      const bin = Math.round(peak.frequency / binSize);
      if (bin < maxBin && peak.amplitude > spectrum[bin]) {
        spectrum[bin] = peak.amplitude;
        peakFreqAtBin[bin] = peak.frequency;
      }
    }
    
    // Strongest peak energy within ±1 bin (peaks are rounded to bins)
    const near = (bin) => {
      let best = 0;
      for (let b = bin - 1; b <= bin + 1; b++) {
        if (b >= 0 && b < spectrum.length && spectrum[b] > best) best = spectrum[b];
      }
      return best;
    };
    
    // Only score candidates that are real peaks with at least one real harmonic.
    // A sparse peak spectrum otherwise ties at every integer divisor of a lone
    // peak's bin, and the lowest (a phantom subharmonic) won with confidence 1.
    const numHarmonics = 5;
    const minBin = Math.ceil(this.config.minFrequency / binSize);
    let bestScore = 0;
    let bestBin = 0;
    let bestHits = 0;
    
    for (let i = minBin; i < maxBin; i++) {
      if (spectrum[i] === 0) continue;
      let hits = 1;
      let score = spectrum[i];
      for (let h = 2; h <= numHarmonics; h++) {
        const a = near(i * h);
        if (a > 0) {
          hits++;
          score += a;
        }
      }
      if (hits < 2) continue;
      score *= hits;
      if (score > bestScore) {
        bestScore = score;
        bestBin = i;
        bestHits = hits;
      }
    }
    
    if (bestBin === 0) return { frequency: 0, confidence: 0 };
    
    const frequency = peakFreqAtBin[bestBin] || bestBin * binSize;
    const confidence = bestHits / numHarmonics;
    
    return { frequency, confidence };
  }

  /**
   * Estimate fundamental from peaks using harmonic relationships
   */
  estimateFundamentalFromPeaks(peaks) {
    if (!peaks || peaks.length === 0) return { frequency: 0, confidence: 0 };
    
    const candidates = [];
    const numPeaks = Math.min(peaks.length, 6);
    
    for (let i = 0; i < numPeaks; i++) {
      const f = peaks[i].frequency;
      candidates.push(f);
      if (f / 2 >= this.config.minFrequency) candidates.push(f / 2);
      if (f / 3 >= this.config.minFrequency) candidates.push(f / 3);
      if (f / 4 >= this.config.minFrequency) candidates.push(f / 4);
    }
    
    const tolerance = this.config.harmonicTolerance || 0.03;
    let bestF = 0;
    let bestScore = -1;
    
    for (const f0 of candidates) {
      if (f0 < this.config.minFrequency || f0 > this.config.maxFrequency) continue;
      
      let score = 0;
      let harmonicsFound = 0;
      
      for (const peak of peaks) {
        const ratio = peak.frequency / f0;
        const k = Math.round(ratio);
        if (k < 1 || k > 12) continue;
        
        const err = Math.abs(ratio - k) / k;
        if (err < tolerance) {
          score += peak.amplitude * (1 / Math.sqrt(k));
          harmonicsFound++;
        }
      }
      
      if (harmonicsFound >= 2) {
        score *= (1 + harmonicsFound * 0.1);
      }
      
      score *= (1 + (this.config.fundamentalBias || 1.3) * (1 - f0 / this.config.maxFrequency));
      
      if (score > bestScore) {
        bestScore = score;
        bestF = f0;
      }
    }
    
    const confidence = peaks.length > 0 ? Math.min(1, bestScore / (peaks.length * 0.5)) : 0;
    
    return { frequency: bestF, confidence };
  }

  /**
   * Build harmonic profile
   */
  buildHarmonicProfile(fundamental, peaks) {
    const profile = [];
    const tolerance = 0.04;
    
    for (let h = 1; h <= 12; h++) {
      const targetFreq = fundamental * h;
      let found = null;
      
      for (const peak of peaks) {
        const ratio = peak.frequency / targetFreq;
        if (Math.abs(ratio - 1) < tolerance) {
          found = peak;
          break;
        }
      }
      
      profile.push({
        harmonic: h,
        frequency: targetFreq,
        present: found !== null,
        amplitude: found ? found.amplitude : 0
      });
    }
    
    return profile;
  }

  /**
   * Autocorrelation-based pitch estimation
   * More accurate than FFT for low frequencies where bin resolution is poor
   */
  autocorrelationPitch() {
    if (!this.timeData || this.timeData.length === 0) {
      return { frequency: 0, confidence: 0 };
    }
    
    // Decimate 4x (box filter): this path only targets < 500 Hz, and the full-rate
    // correlation cost ~5-10M multiply-adds per frame.
    const D = 4;
    const sampleRate = this.audioContext.sampleRate / D;
    const src = this.timeData;
    const n = Math.floor(src.length / D);
    if (!this._acBuf || this._acBuf.length !== n) {
      this._acBuf = new Float32Array(n);
    }
    const buf = this._acBuf;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const j = i * D;
      const v = (src[j] + src[j + 1] + src[j + 2] + src[j + 3]) / D;
      buf[i] = v;
      energy += v * v;
    }
    
    if (energy < 1e-10) return { frequency: 0, confidence: 0 };
    const meanEnergy = energy / n;
    
    const minLag = Math.max(2, Math.floor(sampleRate / Math.min(this.config.maxFrequency, 500)));
    const maxLag = Math.min(Math.ceil(sampleRate / this.config.minFrequency), Math.floor(n / 2));
    
    // Unbiased normalised autocorrelation (per-lag overlap), so long lags
    // (low drones) are not penalised against short ones.
    const r = (lag) => {
      let corr = 0;
      for (let i = 0; i < n - lag; i++) {
        corr += buf[i] * buf[i + lag];
      }
      return corr / (n - lag) / meanEnergy;
    };
    
    // Skip the zero-lag lobe: start searching only after the correlation first
    // goes negative, otherwise its falling edge wins for low tones.
    const corrs = new Float32Array(maxLag + 2);
    let start = 0;
    for (let lag = 1; lag <= maxLag; lag++) {
      corrs[lag] = r(lag);
      if (!start && corrs[lag] < 0) start = lag;
    }
    if (!start) return { frequency: 0, confidence: 0 };
    start = Math.max(start, minLag);
    
    let bestLag = 0;
    let bestCorr = 0;
    for (let lag = start; lag <= maxLag; lag++) {
      if (corrs[lag] > bestCorr) {
        bestCorr = corrs[lag];
        bestLag = lag;
      }
    }
    
    if (bestLag === 0 || bestCorr < 0.3) {
      return { frequency: 0, confidence: 0 };
    }
    
    // Prefer the first local maximum close to the global one (avoids octave-down picks)
    for (let lag = start + 1; lag < bestLag; lag++) {
      if (corrs[lag] >= 0.9 * bestCorr && corrs[lag] >= corrs[lag - 1] && corrs[lag] >= corrs[lag + 1]) {
        bestLag = lag;
        bestCorr = corrs[lag];
        break;
      }
    }
    
    // Parabolic interpolation around the peak for sub-sample accuracy
    let lagEst = bestLag;
    if (bestLag > start && bestLag < maxLag) {
      const corrPrev = corrs[bestLag - 1];
      const corrNext = corrs[bestLag + 1];
      const shift = 0.5 * (corrPrev - corrNext) / (corrPrev - 2 * bestCorr + corrNext);
      if (isFinite(shift) && Math.abs(shift) < 1) {
        lagEst += shift;
      }
    }
    
    const frequency = sampleRate / lagEst;
    const confidence = clamp(bestCorr, 0, 1);
    
    return { frequency, confidence };
  }

  /**
   * Track fundamental frequency over time for stability
   */
  updateFundamentalTracking(newFundamental, confidence) {
    if (newFundamental === 0 || confidence < 0.2) {
      this.fundamentalConfidence *= 0.9;
      if (this.fundamentalConfidence < 0.1) {
        this.lastFundamental = 0;
      }
      return;
    }
    
    if (this.lastFundamental > 0) {
      const ratio = newFundamental / this.lastFundamental;
      const nearestHarmonic = Math.round(ratio);
      const harmonicError = Math.abs(ratio - nearestHarmonic);
      
      if (harmonicError < 0.05 && nearestHarmonic >= 2) {
        if (confidence < this.fundamentalConfidence * 1.5) {
          // Hold the current pitch, but let confidence decay so a genuinely new
          // (higher) note can take over instead of being locked out forever.
          this.fundamentalConfidence *= 0.9;
          return;
        }
      }
    }
    
    const smoothingFactor = 0.3 + confidence * 0.4;
    
    if (this.lastFundamental === 0) {
      this.lastFundamental = newFundamental;
    } else {
      this.lastFundamental = this.lastFundamental * (1 - smoothingFactor) + newFundamental * smoothingFactor;
    }
    
    this.fundamentalConfidence = this.fundamentalConfidence * 0.7 + confidence * 0.3;
  }
  
  /**
   * Find frequency peaks in the spectrum
   */
  findPeaks(binSize) {
    const peaks = [];
    const minBin = Math.max(2, Math.floor(this.config.minFrequency / binSize));
    const maxBin = Math.min(
      Math.ceil(this.config.maxFrequency / binSize),
      this.frequencyData.length - 3
    );
    
    for (let i = minBin; i <= maxBin; i++) {
      const amplitude = this.frequencyData[i];
      
      // Skip if below noise floor
      if (amplitude < this.config.noiseFloor) continue;
      
      // Check if local maximum (compare with neighbors)
      const isLocalMax = (
        amplitude > this.frequencyData[i - 1] &&
        amplitude > this.frequencyData[i + 1] &&
        amplitude > this.frequencyData[i - 2] &&
        amplitude > this.frequencyData[i + 2]
      );
      
      if (isLocalMax) {
        // Quadratic interpolation for more accurate peak frequency
        const alpha = this.frequencyData[i - 1];
        const beta = amplitude;
        const gamma = this.frequencyData[i + 1];
        const denom = alpha - 2 * beta + gamma;
        const p = Math.abs(denom) > 1e-10 ? 0.5 * (alpha - gamma) / denom : 0;
        
        const interpolatedBin = i + (isFinite(p) ? p : 0);
        const interpolatedFrequency = interpolatedBin * binSize;
        if (interpolatedFrequency < this.config.minFrequency ||
            interpolatedFrequency > this.config.maxFrequency) continue;
        
        // Normalize amplitude to 0-1 range
        const normalizedAmplitude = normalizeDb(
          amplitude,
          this.config.noiseFloor,
          this.config.maxDecibels
        );
        
        peaks.push({
          frequency: interpolatedFrequency,
          amplitude: normalizedAmplitude,
          db: amplitude,
          bin: i
        });
      }
    }
    
    // Sort by amplitude (strongest first)
    peaks.sort((a, b) => b.amplitude - a.amplitude);
    
    // Return top peaks (24 for better HPS and harmonic analysis)
    return peaks.slice(0, 24);
  }
  
  /**
   * Calculate RMS (root mean square) of time domain data
   */
  calculateRMS() {
    let sum = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      sum += this.timeData[i] * this.timeData[i];
    }
    return Math.sqrt(sum / this.timeData.length);
  }
  
  /**
   * Get raw frequency data for specific frequency range
   */
  getFrequencyRange(minFreq, maxFreq) {
    if (!this.isInitialized) return [];
    
    const binSize = this.audioContext.sampleRate / this.analyser.fftSize;
    const minBin = Math.floor(minFreq / binSize);
    const maxBin = Math.ceil(maxFreq / binSize);
    
    const data = [];
    for (let i = minBin; i <= maxBin && i < this.frequencyData.length; i++) {
      data.push({
        frequency: i * binSize,
        amplitude: normalizeDb(
          this.frequencyData[i],
          this.config.noiseFloor,
          this.config.maxDecibels
        ),
        db: this.frequencyData[i]
      });
    }
    
    return data;
  }
  
  /**
   * Clean up resources
   */
  async destroy() {
    this._initializationId++;
    this.isActive = false;
    this.isInitialized = false;
    
    if (this.source) {
      try { this.source.disconnect(); } catch (_) {}
    }
    
    if (this.gainNode) {
      try { this.gainNode.disconnect(); } catch (_) {}
    }
    
    if (this.outputGainNode) {
      try { this.outputGainNode.disconnect(); } catch (_) {}
      this.outputGainNode = null;
    }

    // Remove track ended listener before stopping stream
    if (this.stream && this._trackEndedHandler) {
      const track = this.stream.getAudioTracks()[0];
      if (track) track.removeEventListener('ended', this._trackEndedHandler);
      this._trackEndedHandler = null;
    }
    
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
    }
    
    // Remove statechange listener before closing (#13)
    if (this.audioContext && this._stateChangeHandler) {
      this.audioContext.removeEventListener('statechange', this._stateChangeHandler);
      this._stateChangeHandler = null;
    }
    
    if (this.audioContext) {
      try { await this.audioContext.close(); } catch (_) {} // Await close (#14)
    }
    
    this.audioContext = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.gainNode = null;
    this.frequencyData = null;
    this.timeData = null;
  }
}
