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

  _createAnalyser() {
    const node = this.audioContext.createAnalyser();
    // Keep at least 2.5 cycles of the lowest tone on high-rate interfaces.
    // Otherwise a 30 Hz peak can land in the DC exclusion zone.
    const sampleRate = this.audioContext.sampleRate || this.config.sampleRate;
    const minimumSize = 2 ** Math.ceil(Math.log2(2.5 * sampleRate / this.config.minFrequency));
    node.fftSize = Math.max(this.config.fftSize, Math.min(32768, minimumSize));
    node.smoothingTimeConstant = this.config.smoothingTimeConstant;
    node.minDecibels = this.config.minDecibels;
    node.maxDecibels = this.config.maxDecibels;
    return node;
  }

  _binSize() {
    return (this.audioContext?.sampleRate || this.config.sampleRate) /
      (this.analyser?.fftSize || this.config.fftSize);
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

  // A browser can leave resume() pending until another gesture. Limit
  // just the context unlock, not the user's microphone permission prompt.
  async _resumeForMicrophone() {
    let timer, cancel;
    const deadline = new Promise((resolve, reject) => {
      cancel = resolve;
      timer = setTimeout(() => reject(new Error(
        'Audio could not start. Return to this tab and tap the microphone to try again.'
      )), 5000);
    });
    this._cancelStartupResume = cancel;
    try {
      await Promise.race([this.audioContext.resume(), deadline]);
    } finally {
      clearTimeout(timer);
      if (this._cancelStartupResume === cancel) this._cancelStartupResume = null;
    }
  }
  
  /**
   * Initialize the audio system and request microphone access
   * IMPORTANT: This MUST be called during a user gesture (click/tap) on iOS
   */
  async init() {
    const initializationId = ++this._initializationId;
    this._cancelStartupResume?.();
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
      if (this.audioContext.state === 'suspended' || this.audioContext.state === 'interrupted') {
        console.log('Resuming suspended AudioContext...');
        await this._resumeForMicrophone();
        if (initializationId !== this._initializationId) return false;
        if (this.audioContext.state !== 'running') {
          throw new Error('Audio is paused. Return to this tab and tap the microphone to try again.');
        }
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
      if (isIOS && !this.config.audioDeviceId) {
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
      
      this.analyser = this._createAnalyser();
      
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
        try { this.audioContext.close().catch(() => {}); } catch (_) { /* Preserve the original startup error. */ }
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
        userError = new Error('The requested microphone or settings are unavailable. Check your input device and try again.');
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
    this._cancelStartupResume?.();
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass && !this.audioContext) return false;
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
        try { this.source.disconnect(); } catch (_) { /* Already disconnected. */ }
        this.source = null;
      }
      if (this.gainNode) {
        try { this.gainNode.disconnect(); } catch (_) { /* Already disconnected. */ }
        this.gainNode = null;
      }
      
      if (this.outputGainNode) {
        try { this.outputGainNode.disconnect(); } catch (_) { /* Already disconnected. */ }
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
      
      if (!this.analyser) this.analyser = this._createAnalyser();
      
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
    this.isActive = context.state === 'running';
    return this.isActive;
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
    const binSize = this._binSize();
    
    // The smoothed FFT can retain a previous note after the time-domain
    // window has gone completely silent.
    const band = { peakDb: -120, peakPower: 0 };
    const peaks = this._cachedRMS > 0 ? this.findPeaks(binSize, band) : [];
    
    // Use cached RMS level for overall activity detection
    const rmsLevel = this._cachedRMS;
    
    // Determine dominant frequency using improved fundamental estimation
    // This reduces octave/harmonic jumps by preferring the base tone
    const dominant = peaks.length > 0 ? peaks[0] : null;
    const dominantFrequency = this.estimateFundamental(peaks, band.peakPower);
    
    // Check if audio is active (above noise floor)
    const isActive = dominant !== null && dominant.db > this.config.noiseFloor;
    
    return {
      peaks,
      dominantFrequency,
      dominantAmplitude: dominant ? dominant.amplitude : 0,
      // Calibration needs the actual input level even below the current gate.
      dominantDb: band.peakDb,
      fundamentalConfidence: this.fundamentalConfidence,
      harmonicProfile: this.harmonicProfile,
      rmsLevel,
      isActive,
      binSize,
      sampleRate
    };
  }
  
  /**
   * Use a measured harmonic series to choose a pitch. Refine low notes in
   * the time domain only when the two estimates point to the same period.
   */
  estimateFundamental(peaks, peakPower = 0) {
    if (!peaks?.length) {
      this.resetPitchTracking();
      return 0;
    }

    const currentRMS = this._rmsFrameId === this._frameCounter ? this._cachedRMS : this.calculateRMS();
    if (this.prevRMS > 0 && currentRMS / this.prevRMS > this.onsetThreshold) this.resetPitchTracking();
    this.prevRMS = currentRMS;

    let { frequency, confidence } = this.estimateFundamentalFromPeaks(peaks, peakPower);
    if (frequency > 0 && frequency < 200) {
      const ac = this.autocorrelationPitch(frequency);
      if (ac.confidence > 0.99 && Math.abs(ac.frequency / frequency - 1) < 0.01) {
        frequency = clamp(ac.frequency, this.config.minFrequency, this.config.maxFrequency);
      }
    }

    this.updateFundamentalTracking(frequency, confidence);
    // Remove sub-cent jitter at exact region boundaries. Keep the unrounded
    // estimate internally so slow sweeps continue to accumulate.
    const pitch = Math.round(this.lastFundamental * 100) / 100;
    this.harmonicProfile = pitch ? this.buildHarmonicProfile(pitch, peaks) : [];
    return pitch;
  }

  _matchesHarmonic(frequency, target, binSize) {
    const tolerance = Math.min(this.config.harmonicTolerance, 0.012);
    const allowed = Math.min(target * tolerance, Math.max(binSize * 0.5, 1));
    return Math.abs(frequency - target) <= allowed;
  }

  /**
   * Score harmonic series in Hz. Rounding the base to an FFT bin before
   * multiplying it used to accumulate up to half a bin of error per harmonic.
   * Each harmonic may contribute only once, even in a dense spectrum.
   */
  harmonicProductSpectrum(peaks, binSize) {
    if (peaks.length < 2) return { frequency: 0, confidence: 0 };

    // Score relative levels, independent of the display's gain and floor.
    // Peaks more than 40 dB down have negligible pitch evidence.
    const weights = peaks.map(peak =>
      Number.isFinite(peak.db) && Number.isFinite(peaks[0].db)
        ? clamp(1 + (peak.db - peaks[0].db) / 40, 0, 1)
        : peak.amplitude / peaks[0].amplitude
    );
    let bestScore = 1;
    let frequency = 0;
    const matches = new Float64Array(this.config.maxHarmonicSearch + 1);
    for (const peak of peaks) {
      for (let divisor = 1; divisor <= 2; divisor++) {
        const base = peak.frequency / divisor;
        if (base < this.config.minFrequency || base > this.config.maxFrequency) continue;
        matches.fill(0);
        let hits = 0;
        for (let i = 0; i < peaks.length; i++) {
          if (!weights[i]) continue;
          const other = peaks[i];
          const order = Math.round(other.frequency / base);
          if (order < 1 || order >= matches.length) continue;
          if (!this._matchesHarmonic(other.frequency, order * base, binSize)) continue;
          if (!matches[order]) hits++;
          matches[order] = Math.max(matches[order], weights[i]);
        }

        // Without a measured fundamental, require both the second and third
        // partials. An isolated high note cannot justify a lower octave.
        if (hits < 2) continue;
        if (divisor === 2 && (matches[1] || !matches[2] || !matches[3])) continue;
        let score = 0;
        for (let order = 1; order < matches.length; order++) {
          score += matches[order] / Math.sqrt(order);
        }
        if (score > bestScore) {
          bestScore = score;
          frequency = base;
        }
      }
    }
    return { frequency, confidence: frequency ? 1 - 1 / bestScore : 0 };
  }

  estimateFundamentalFromPeaks(peaks, peakPower = 0) {
    if (!peaks?.length) return { frequency: 0, confidence: 0 };
    const binSize = this._binSize();
    const series = this.harmonicProductSpectrum(peaks, binSize);
    const strongest = peaks[0];
    let base = series.frequency || strongest.frequency;
    // Two successive notes a fifth or octave apart can both fall inside
    // one FFT window. Only infer a lower base if its partials overlap.
    if (series.frequency && strongest.frequency > base * 1.5) {
      const observed = peaks.some(p => this._matchesHarmonic(p.frequency, base, binSize));
      const order = Math.round(strongest.frequency / base);
      if (!this._partialsOverlap(base, observed ? 1 : 2, observed ? order : 3)) {
        base = strongest.frequency;
      }
    }

    // Measure the fraction of peak power explained by one note. Count a
    // rich harmonic stack as one source, not a series of competing pitches.
    let total = 0, matched = 0;
    for (const peak of peaks) {
      const power = Number.isFinite(peak.db) && Number.isFinite(strongest.db)
        ? 10 ** ((peak.db - strongest.db) / 10)
        : (peak.amplitude / strongest.amplitude) ** 2;
      total += power;
      const order = Math.round(peak.frequency / base);
      if (order >= 1 && order <= this.config.maxHarmonicSearch &&
          this._matchesHarmonic(peak.frequency, order * base, binSize)) matched += power;
    }

    // Include quiet local peaks below the gate. Otherwise a single noise
    // spike just above threshold could appear to explain the entire signal.
    if (peakPower > 0) total = Math.max(total, peakPower / 10 ** (strongest.db / 10));

    // A broad wash of similarly strong peaks can still drive the artwork,
    // but isolated chance alignments should not appear on the tuner.
    if (matched / total >= 0.5) return { frequency: base, confidence: matched / total };
    if (1 / total >= 0.2) return { frequency: strongest.frequency, confidence: 1 / total };
    return { frequency: 0, confidence: 0 };
  }

  _partialsOverlap(base, lower, upper) {
    const samples = this.timeData;
    if (!samples?.length || !this.audioContext?.sampleRate) return true;
    // Goertzel power at the two partials in each half.
    // Comparing ratios permits a shared attack or decay. A tenfold swing
    // in the amplitude ratio is evidence of different notes.
    const half = samples.length >> 1;
    const power = (order, start) => {
      const coefficient = 2 * Math.cos(2 * Math.PI * order * base / this.audioContext.sampleRate);
      let a = 0, b = 0;
      for (let i = start; i < start + half; i++) {
        const next = samples[i] + coefficient * a - b;
        b = a;
        a = next;
      }
      return Math.max(0, a * a + b * b - coefficient * a * b);
    };
    const ascending = power(lower, 0) * power(upper, half);
    const descending = power(upper, 0) * power(lower, half);
    return Math.min(ascending, descending) >= Math.max(ascending, descending) * 0.01;
  }

  /**
   * Build harmonic profile
   */
  buildHarmonicProfile(fundamental, peaks) {
    const profile = [];
    const binSize = this._binSize();
    for (let h = 1; h <= 12; h++) {
      const targetFreq = fundamental * h;
      let found = null;
      
      for (const peak of peaks) {
        if (this._matchesHarmonic(peak.frequency, targetFreq, binSize)) {
          found = peak;
          break;
        }
      }
      
      profile.push({
        harmonic: h,
        frequency: found ? found.frequency : targetFreq,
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
  autocorrelationPitch(estimate = 0) {
    const src = this.timeData;
    // A file can start or finish mid-quantum. Digital zero padding outside
    // the recorded signal biases the correlation of the final low note.
    let first = 0, end = src?.length || 0;
    while (first < end && src[first] === 0) first++;
    while (end > first && src[end - 1] === 0) end--;
    const n = Math.floor((end - first) / 4);
    if (n < 4) return { frequency: 0, confidence: 0 };
    const sampleRate = this.audioContext.sampleRate / 4;
    if (!this._acBuf || this._acBuf.length < n) this._acBuf = new Float32Array(n);
    const buf = this._acBuf;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const j = first + i * 4;
      buf[i] = (src[j] + src[j + 1] + src[j + 2] + src[j + 3]) / 4;
      sum += buf[i];
    }
    const mean = sum / n;
    for (let i = 0; i < n; i++) buf[i] -= mean;

    // Normalise using the energy of the two overlapping windows at each
    // lag. Whole-buffer energy biased low tones according to their phase.
    const correlation = lag => {
      let dot = 0, energy = 0;
      for (let i = 0; i < n - lag; i++) {
        const a = buf[i], b = buf[i + lag];
        dot += a * b;
        energy += a * a + b * b;
      }
      return energy > 1e-10 ? 2 * dot / energy : 0;
    };

    // The spectral estimate narrows the search to a few lags per frame.
    // With no estimate, keep the full low-frequency search available.
    const low = estimate ? estimate * 0.98 : this.config.minFrequency;
    const high = estimate ? estimate * 1.02 : Math.min(this.config.maxFrequency, 500);
    const minLag = Math.max(2, Math.floor(sampleRate / high));
    const maxLag = Math.min(Math.ceil(sampleRate / low), Math.floor(n / 2));
    let bestLag = 0, bestCorr = 0;
    let prev = correlation(minLag - 1), current = correlation(minLag);
    for (let lag = minLag; lag <= maxLag; lag++) {
      const next = correlation(lag + 1);
      if (current > prev && current >= next && current > 0.3 && current > bestCorr * 1.01) {
        const shift = 0.5 * (prev - next) / (prev - 2 * current + next);
        bestLag = lag + shift;
        bestCorr = current;
      }
      prev = current;
      current = next;
    }
    return { frequency: bestLag ? sampleRate / bestLag : 0, confidence: bestCorr };
  }

  /**
   * Track fundamental frequency over time for stability
   */
  updateFundamentalTracking(newFundamental, confidence) {
    if (!newFundamental || confidence < 0.2) {
      this.lastFundamental = 0;
      this.fundamentalConfidence = 0;
      return;
    }

    // Only smooth pitch jitter within five cents. Larger changes
    // otherwise generate intervening notes that were never played.
    if (!this.lastFundamental || Math.abs(Math.log2(newFundamental / this.lastFundamental)) >= 1 / 240) {
      this.lastFundamental = newFundamental;
      this.fundamentalConfidence = confidence;
    } else {
      this.lastFundamental += (newFundamental - this.lastFundamental) * (0.3 + confidence * 0.4);
      this.fundamentalConfidence += (confidence - this.fundamentalConfidence) * 0.3;
    }
  }

  /**
   * Find frequency peaks in the spectrum
   */
  findPeaks(binSize, band = null) {
    const peaks = [];
    const minBin = Math.max(2, Math.floor(this.config.minFrequency / binSize));
    const maxBin = Math.min(
      Math.ceil(this.config.maxFrequency / binSize),
      this.frequencyData.length - 3
    );

    for (let i = minBin; i <= maxBin; i++) {
      const left = this.frequencyData[i - 1];
      const center = this.frequencyData[i];
      const right = this.frequencyData[i + 1];
      // Count a tone exactly halfway between bins once, at the left bin.
      if (!Number.isFinite(center) || center <= left || center < right ||
          center <= this.frequencyData[i - 2] || center <= this.frequencyData[i + 2]) continue;

      const denominator = left - 2 * center + right;
      const offset = Number.isFinite(denominator) && denominator < 0
        ? 0.5 * (left - right) / denominator : 0;
      // A quadratic fit in dB slightly overestimates the fractional bin of
      // Blackman-windowed tones. Fit the residual between 0 and half a bin,
      // preserving both exact positions.
      const squared = offset * offset;
      const corrected = offset * (1 - (0.25 - squared) * (0.133 + 0.06 * squared));
      const estimated = (i + corrected) * binSize;
      // Allow only the residual edge uncertainty, not a whole out-of-band bin.
      const edge = 0.002 * binSize;
      if (estimated < this.config.minFrequency - edge ||
          estimated > this.config.maxFrequency + edge) continue;
      const frequency = clamp(Math.round(estimated * 100) / 100, this.config.minFrequency, this.config.maxFrequency);
      const db = offset ? center - 0.25 * (left - right) * offset : center;
      if (band) {
        band.peakDb = Math.max(band.peakDb, db);
        band.peakPower += 10 ** (db / 10);
      }
      if (db <= this.config.noiseFloor) continue;

      peaks.push({
        frequency,
        amplitude: normalizeDb(db, this.config.noiseFloor, this.config.maxDecibels),
        db,
        bin: i
      });
    }

    // Display amplitudes clip at 1. Retain the true order for loud signals.
    peaks.sort((a, b) => b.db - a.db);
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
    
    const binSize = this._binSize();
    const minBin = Math.max(0, Math.ceil(minFreq / binSize));
    const maxBin = Math.floor(maxFreq / binSize);
    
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
    this._cancelStartupResume?.();
    this.isActive = false;
    this.isInitialized = false;
    
    if (this.source) {
      try { this.source.disconnect(); } catch (_) { /* Already disconnected. */ }
    }
    
    if (this.gainNode) {
      try { this.gainNode.disconnect(); } catch (_) { /* Already disconnected. */ }
    }
    
    if (this.outputGainNode) {
      try { this.outputGainNode.disconnect(); } catch (_) { /* Already disconnected. */ }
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
      try { await this.audioContext.close(); } catch (_) { /* Already closed. */ }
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
