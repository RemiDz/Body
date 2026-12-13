/**
 * Resonance Body Map - Main Application
 * Entry point that orchestrates all modules
 */

import { AUDIO_CONFIG, VISUAL_CONFIG, VISUAL_PRESETS, UI_CONFIG, FREQUENCY_REGIONS } from './config.js';
import { AudioAnalyzer } from './audio/AudioAnalyzer.js';
import { FrequencyMapper } from './audio/FrequencyMapper.js';
import { NoiseGate } from './audio/NoiseGate.js';
import { BodyView } from './visual/BodyView.js';
import { GlowEngine } from './visual/GlowEngine.js';
import { ParticleSystem } from './visual/ParticleSystem.js';
import { AmbientEffects } from './visual/AmbientEffects.js';
import { HarmonicCascade } from './visual/HarmonicCascade.js';
import { CymaticsOverlay } from './visual/CymaticsOverlay.js';
import { HarmonicLines } from './visual/HarmonicLines.js';
import { ResonanceRings } from './visual/ResonanceRings.js';
import { SpectrumArc } from './visual/SpectrumArc.js';
import { FrequencyDisplay } from './ui/FrequencyDisplay.js';
import { Controls } from './ui/Controls.js';
import { Calibration } from './ui/Calibration.js';
import { WakeLock } from './ui/WakeLock.js';
import { SessionTimer } from './ui/SessionTimer.js';
import { SessionRecorder } from './ui/SessionRecorder.js';
import { SessionSummary } from './ui/SessionSummary.js';
import { Screenshot } from './ui/Screenshot.js';
import { FrequencyReference } from './ui/FrequencyReference.js';
import { InstrumentGuide } from './ui/InstrumentGuide.js';
import { AudioFileInput } from './ui/AudioFileInput.js';
import { AudioTransport } from './ui/AudioTransport.js';
import { createDemoTrack } from './ui/DemoTrack.js';
import { syncThemeColors } from './utils/ThemeManager.js';

export class ResonanceApp {
  constructor() {
    // Configuration
    this.config = {
      ...AUDIO_CONFIG,
      ...VISUAL_CONFIG,
      ...UI_CONFIG
    };
    
    // Module instances
    this.audioAnalyzer = null;
    this.frequencyMapper = null;
    this.noiseGate = null;
    this.bodyRenderer = null;
    this.glowEngine = null;
    this.particleSystem = null;
    this.ambientEffects = null;
    this.harmonicCascade = null;
    this.cymaticsOverlay = null;
    this.harmonicLines = null;
    this.resonanceRings = null;
    this.spectrumArc = null;
    this.frequencyDisplay = null;
    this.controls = null;
    this.calibration = null;
    this.wakeLock = null;
    this.sessionTimer = null;
    this.sessionRecorder = null;
    this.sessionSummary = null;
    this.frequencyReference = null;
    this.instrumentGuide = null;
    this.audioFileInput = null;
    this.filePlayer = null;
    
    // State
    this.isRunning = false;
    this._sessionGeneration = 0;
    this._filePaused = false;
    this._fileListeners = [];
    this._fileResumePending = false;
    this._micPaused = false;
    this._resumeAttempt = null;
    this.isInitialized = false;
    this.lastFrameTime = 0;
    this.animationFrame = null;
    this.silenceStartTime = 0;
    this.isIdle = false;
    
    // Cached region bounds
    this.regionBounds = {};
    
    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.init());
    } else {
      this.init();
    }
  }
  
  /**
   * Initialize the application
   */
  async init() {
    console.log('Sonolux initializing...');
    
    try {
      // Initialize UI modules first (they don't require async)
      this.initUI();
      
      // Load body SVG
      await this.initVisuals();
      
      // Initialize calibration and load saved settings
      this.initCalibration();
      
      this.isInitialized = true;
      this.controls?.setReady(true);
      console.log('Initialization complete');
      
      // Sync theme colors in case a saved theme was restored
      syncThemeColors();
      
    } catch (error) {
      console.error('Initialization error:', error);
      this.controls?.onInitializationError(error);
    }
  }
  
  /**
   * Initialize UI components
   */
  initUI() {
    // Controls
    this.controls = new Controls();
    this.controls.setReady(false);
    this.controls.onStart = () => this.start();
    this.controls.onStop = () => this.stop();
    this.controls.onSettingsChange = (changes) => this.handleSettingsChange(changes);
    
    // Record button
    this.controls.onRecord = () => this.toggleRecording();
    
    // Frequency display
    this.frequencyDisplay = new FrequencyDisplay();
    
    // Wake lock (prevents screen sleep)
    this.wakeLock = new WakeLock();
    
    // Session timer
    this.sessionTimer = new SessionTimer();
    
    // Session recorder
    this.sessionRecorder = new SessionRecorder();
    
    // Session summary
    this.sessionSummary = new SessionSummary();
    
    // Frequency reference & tuner
    this.frequencyReference = new FrequencyReference();
    
    // Track UI button listeners for cleanup (#10)
    this._uiListeners = [];
    
    // Instrument guide
    this.instrumentGuide = new InstrumentGuide();
    for (const id of ['instrumentGuideBtn', 'guideBtn']) {
      const instrumentGuideBtn = document.getElementById(id);
      if (!instrumentGuideBtn) continue;
      const handler = () => this.instrumentGuide.toggle();
      instrumentGuideBtn.addEventListener('click', handler);
      this._uiListeners.push({ el: instrumentGuideBtn, event: 'click', handler });
    }
    
    // Local audio player. Output volume is independent of FFT sensitivity.
    this.filePlayer = new AudioTransport();
    this.filePlayer.onToggle = () => this.toggleFilePlayback();
    this.filePlayer.onSeek = seconds => this.seekFilePlayback(seconds);
    this.filePlayer.onVolume = volume => this.audioAnalyzer?.setOutputVolume(volume);
    this.filePlayer.onClose = () => this.stop();
    this.filePlayer.onChange = () => this.audioFileInput.open();
    this.audioFileInput = new AudioFileInput();
    this.audioFileInput.onFileReady = (audioEl, fileName) => this.startFilePlayback(audioEl, fileName);
    for (const id of ['audioFileBtn', 'openFileBtn', 'welcomeFileBtn', 'errorFileBtn', 'demoBtn']) {
      const button = document.getElementById(id);
      if (!button) continue;
      const handler = () => {
        if (!this.isInitialized) return;
        if (id === 'demoBtn') this.audioFileInput.playFile(createDemoTrack());
        else this.audioFileInput.open();
      };
      button.addEventListener('click', handler);
      this._uiListeners.push({ el: button, event: 'click', handler });
    }

    // Screenshot button
    const screenshotBtn = document.getElementById('screenshotBtn');
    if (screenshotBtn) {
      const handler = () => Screenshot.capture(this.bodyRenderer);
      screenshotBtn.addEventListener('click', handler);
      this._uiListeners.push({ el: screenshotBtn, event: 'click', handler });
    }
    
    // The installed Listen shortcut opens the listening controls. Only a
    // deliberate tap on Begin Listening should request microphone access.
    const action = new URLSearchParams(window.location.search).get('action');
    if (this.config.showWelcome && action !== 'listen') {
      this.controls.showWelcome();
    } else {
      this.controls.hideWelcome();
    }
  }
  
  /**
   * Initialize visual components
   */
  async initVisuals() {
    // Body renderer
    const bodyWrapper = document.getElementById('bodyWrapper');
    this.bodyRenderer = new BodyView(bodyWrapper);
    this.bodyRenderer.onViewChange = () => this.cacheRegionBounds();
    
    this.bodyRenderer.onLoad = () => {
      console.log('Body SVG loaded');
      this.cacheRegionBounds();
    };
    
    this.bodyRenderer.onError = (error) => {
      console.error('Body SVG error:', error);
    };
    
    // Load the SVG
    if (!await this.bodyRenderer.load()) throw new Error('The body could not load. Please reload Sonolux.');
    
    // Glow engine
    this.glowEngine = new GlowEngine();
    
    // Particle system
    const particlesContainer = document.getElementById('particlesContainer');
    this.particleSystem = new ParticleSystem(particlesContainer);
    
    // Ambient effects
    const ambientContainer = document.querySelector('.ambient-bg');
    this.ambientEffects = new AmbientEffects(ambientContainer);
    this.ambientEffects.init();
    this.ambientEffects.start();
    
    // Harmonic cascade visualization
    this.harmonicCascade = new HarmonicCascade();
    this.harmonicCascade.init('.body-container');
    
    // Cymatics overlay visualization
    this.cymaticsOverlay = new CymaticsOverlay({
      positionMode: 'region'  // follow active chakra by default
    });
    this.cymaticsOverlay.init('.body-container');
    
    // Harmonic lines visualization
    this.harmonicLines = new HarmonicLines('#bodyContainer');
    
    // Resonance rings visualization
    this.resonanceRings = new ResonanceRings('#bodyContainer');
    
    // Overlays exist now; share real region positions with them
    this.cacheRegionBounds();
  }
  
  /**
   * Initialize calibration
   */
  initCalibration() {
    this.calibration = new Calibration();
    this.calibrateBtn = document.getElementById('calibrateBtn');
    this.calibrationStatus = document.getElementById('calibrationStatus');
    if (this.calibrateBtn) {
      const handler = () => this.startCalibration();
      this.calibrateBtn.addEventListener('click', handler);
      this._uiListeners.push({ el: this.calibrateBtn, event: 'click', handler });
    }
    
    // Load saved settings (falls back to platform defaults, e.g. iOS gain)
    this.calibration.loadSettings();
    const settings = this.calibration.getSettings();
    
    // Always sync the controls — on first run the sliders otherwise showed
    // HTML defaults (gain 1.0x) that didn't match the real settings
    this.controls.updateSettingsUI(settings);
    
    // Handle calibration changes
    this.calibration.onSettingsChange = (all, changed = all) => this.applySettings(changed);
    this.calibration.onCalibrationComplete = () => {
      this.controls.updateSettingsUI(this.calibration.getSettings());
      this.calibration.saveSettings();
    };
    
    // Apply saved settings to the visual modules now, not only on first start
    // (saved colour theme / tuner / reference were shown ticked but inactive)
    this.applySettings(settings);
  }
  
  /**
   * Toggle session recording on/off
   */
  toggleRecording() {
    if (!this.isRunning || ((this._filePaused || this._micPaused) && !this.sessionRecorder?.isRecording)) return;
    
    if (this.sessionRecorder?.isRecording) {
      this.finishRecording();
    } else {
      // Start recording
      this.sessionRecorder?.start();
      this.controls?.setRecordingState(true);
    }
  }

  finishRecording() {
    if (!this.sessionRecorder?.isRecording) return;
    this.sessionRecorder.stop();
    this.controls?.setRecordingState(false);
    // Even a single short instrument strike can be worth exporting.
    const summary = this.sessionRecorder.getSummary();
    if (summary.totalDurationMs > 0) this.sessionSummary?.show(summary);
  }
  
  /**
   * Start audio analysis and visualization
   */
  async start() {
    if (!this.isInitialized || this.isRunning || this._starting) return;
    this.filePlayer?.detach();
    this._starting = true;
    const generation = ++this._sessionGeneration;
    const analyzer = new AudioAnalyzer();
    
    let initError = null;
    
    try {
      // Initialize audio analyzer
      this.audioAnalyzer = analyzer;
      this.audioAnalyzer.onError = (error) => {
        console.error('Audio error:', error);
        initError = error;
      };
      
      this.audioAnalyzer.onStateChange = (state) => {
        if (state === 'ended' && this.isRunning && generation === this._sessionGeneration) {
          // Mic track was killed (e.g., iOS background) — stop gracefully
          console.warn('Audio stream ended, stopping visualization');
          this.stop();
          this.controls?.onMicrophoneError(
            new Error('Microphone was disconnected. Tap "Begin Listening" to restart.')
          );
        }
      };
      
      const success = await analyzer.init();
      if (generation !== this._sessionGeneration) {
        await analyzer.destroy();
        return;
      }
      
      if (!success) {
        // Use the captured error if available, otherwise generic message
        throw initError || new Error('Failed to initialize audio. Please check your microphone permissions.');
      }
      
      // Initialize frequency mapper
      this.frequencyMapper = new FrequencyMapper();
      
      // Initialize noise gate
      this.noiseGate = new NoiseGate({
        threshold: this.calibration?.noiseFloor || -55
      });
      
      // Initialize spectrum arc (requires audioAnalyzer)
      if (!this.spectrumArc) {
        this.spectrumArc = new SpectrumArc('#bodyContainer', this.audioAnalyzer);
      } else {
        // Update audioAnalyzer reference (it's recreated on each start)
        this.spectrumArc.audioAnalyzer = this.audioAnalyzer;
        // Re-cache positions in case layout changed since construction
        this.spectrumArc.clearCache();
      }
      this.cacheRegionBounds();
      
      // Apply current settings
      this.applySettings(this.calibration?.getSettings() || {});
      
      // Notify controls
      this.controls?.onMicrophoneGranted();
      
      // Start animation loop
      this.isRunning = true;
      this.lastFrameTime = performance.now();
      this.silenceStartTime = 0;
      this.isIdle = false;
      
      // Stop idle animation if running
      this.bodyRenderer?.stopIdleAnimation();
      
      // Acquire wake lock to prevent screen sleep
      this.wakeLock?.acquire();
      
      // Start session timer
      this.sessionTimer?.start();
      this.updateCalibrationUI();
      if (document.hidden) this.syncVisibility();
      
      this.animate();
      
      console.log('Audio visualization started');
      
    } catch (error) {
      if (generation !== this._sessionGeneration) return;
      console.error('Start error:', error);
      this.stop();
      this.controls?.onMicrophoneError(error);
    } finally {
      if (generation === this._sessionGeneration) this._starting = false;
    }
  }
  
  /**
   * Detach the file element of the current session, if any
   */
  _releaseFileElement() {
    const audio = this._fileElement;
    this._cancelFilePlay?.();
    this._fileNeedsTap = false;
    this._fileElement = null;
    this._fileListeners.forEach(remove => remove());
    this._fileListeners = [];
    this.filePlayer?.detach();
    this._filePaused = false;
    this._fileResumePending = false;
    this.controls?.setFilePaused?.(false);
    if (audio) {
      audio.pause();
      // A newly picked file may already belong to AudioFileInput.
      this.audioFileInput?.release(audio);
    }
  }

  /**
   * Stop audio analysis and visualization
   */
  async stop() {
    const generation = ++this._sessionGeneration;
    this._starting = false;
    this.isRunning = false;
    this._micPaused = false;
    this.controls?.setMicrophonePaused?.(false);
    this._resumeAttempt = null;
    this.calibration?.cancelCalibration();
    this.updateCalibrationUI();
    this.controls?.setIdle();
    
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
    
    // Release wake lock
    this.wakeLock?.release();
    
    // Stop session timer
    this.sessionTimer?.stop();
    
    this.finishRecording();
    
    // A file keeps playing into the closed context otherwise, and its 'ended'
    // event would later stop whatever session is running then
    this._releaseFileElement();
    
    // Clean up audio (await close to avoid race condition on re-init - #11).
    // Detach first: a new start() during the await must keep its own analyzer.
    const analyzer = this.audioAnalyzer;
    this.audioAnalyzer = null;
    if (analyzer) {
      await analyzer.destroy();
    }
    
    // A new session started while we were closing — don't reset it
    if (generation !== this._sessionGeneration) return;
    
    this.resetVisuals();
    console.log('Audio visualization stopped');
  }

  resetVisuals() {
    this.bodyRenderer?.reset();
    this.frequencyDisplay?.reset();
    this.frequencyReference?.resetTuner();
    this.frequencyMapper?.reset();
    this.glowEngine?.reset();
    this.particleSystem?.clear();
    this.noiseGate?.reset();
    this.ambientEffects?.setIntensity(0);
    this.ambientEffects?.resetColor();
    
    // Clear overlay visualizations (these would freeze on screen otherwise)
    this.harmonicCascade?.reset();
    this.cymaticsOverlay?.reset();
    this.harmonicLines?.clear();
    this.resonanceRings?.clear();
    this.spectrumArc?.clear();
    
    // Start idle animation
    this.bodyRenderer?.startIdleAnimation();
  }
  
  // File playback requires an explicit Play after a tab switch. Microphone
  // timing resumes only when the browser actually restores the audio context.
  syncVisibility() {
    if (this._fileElement) {
      if (document.hidden) {
        this._fileNeedsTap = true;
        this._cancelFilePlay?.();
        this._fileElement.pause();
        this._syncFilePaused(true);
      }
      return;
    }
    if (!this.isRunning) return;
    if (document.hidden) {
      this._pauseMicrophone();
      this._resumeAttempt = null;
      this.audioAnalyzer?.suspend();
    } else if (this._micPaused) {
      this._resumeAnalysis();
    }
  }

  _pauseMicrophone() {
    if (this._micPaused) return;
    this._micPaused = true;
    this.sessionTimer?.pause();
    this.sessionRecorder?.pause();
    this.calibration?.cancelCalibration();
    this.controls?.setMicrophonePaused?.(true);
    this.updateCalibrationUI();
  }

  _resumeAnalysis() {
    // A blocked resume can stay pending until the next tap. Don't enqueue
    // another promise at display refresh rate or carry it into a new session.
    if (this._resumeAttempt || !this.audioAnalyzer) return;
    const attempt = this.audioAnalyzer.resume();
    this._resumeAttempt = attempt;
    attempt.then(resumed => {
      if (!resumed || this._resumeAttempt !== attempt || !this._micPaused || document.hidden) return;
      this._micPaused = false;
      this.controls?.setMicrophonePaused?.(false);
      this.updateCalibrationUI();
      this.lastFrameTime = performance.now();
      this.sessionTimer?.resume();
      this.sessionRecorder?.resume();
    }).catch(() => {}).finally(() => {
      if (this._resumeAttempt === attempt) this._resumeAttempt = null;
    });
  }

  /**
   * Main animation loop
   */
  animate = () => {
    if (!this.isRunning) return;
    if (this._filePaused && this.isIdle) {
      // Effects have had time to fade. The body handles idle motion and
      // gestures independently until Play requests a fresh analysis frame.
      this.resetVisuals();
      this.animationFrame = null;
      return;
    }
    
    const now = performance.now();
    // A backgrounded tab must not count its entire absence as active sound.
    const deltaTime = Math.min(100, Math.max(0, now - this.lastFrameTime));
    this.lastFrameTime = now;
    
    // iOS Safari: Ensure audio context stays active ('interrupted' is
    // Safari's non-standard state after calls / Siri / other audio)
    const ctxState = this.audioAnalyzer?.audioContext?.state;
    const interrupted = ctxState === 'suspended' || ctxState === 'interrupted';
    if (interrupted && !this._fileElement) this._pauseMicrophone();
    if ((interrupted || this._micPaused) && !document.hidden && !this._filePaused && !this._fileResumePending) {
      this._resumeAnalysis();
    }
    
    // Analyze audio
    const audioData = this._filePaused || this._fileElement?.seeking || this._micPaused || interrupted
      ? { isActive: false, dominantDb: -120, dominantFrequency: 0 }
      : this.audioAnalyzer?.analyze();
    
    if (audioData) {
      // Process through noise gate
      const gateResult = this._filePaused ? { isOpen: false }
        : this.noiseGate?.process(audioData.dominantDb) || { isOpen: audioData.isActive };
      
      // Update calibration level tracking
      if (!this._filePaused && !this._micPaused && !interrupted) {
        this.calibration?.updateLevel(audioData.dominantDb);
        this.controls?.updateInputLevel?.(audioData.dominantDb, now);
      }
      
      if (gateResult.isOpen && audioData.isActive) {
        // Active audio - reset idle timer
        this.silenceStartTime = 0;
        
        if (this.isIdle) {
          this.isIdle = false;
          this.bodyRenderer?.stopIdleAnimation();
        }
        
        // Update frequency mapping
        const intensities = this.frequencyMapper.update(audioData, deltaTime);
        
        // Update glow engine
        this.glowEngine.update(intensities, deltaTime);
        
        // Update body visuals
        this.bodyRenderer?.setAllRegions(intensities);
        
        // Apply GlowEngine styles for richer depth effects
        this.bodyRenderer?.applyGlowStyles(this.glowEngine);
        
        // Update particles with dominant frequency for pulsing
        if (this.calibration?.particlesEnabled !== false) {
          this.particleSystem?.update(intensities, this.regionBounds, deltaTime, audioData.dominantFrequency);
        }
        
        // A fading region can still be brighter than the current note. Only
        // use it for the artwork, never as the label for a new pitch.
        const dominant = this.frequencyMapper.getDominantRegion();
        this.frequencyDisplay?.update(audioData.dominantFrequency, audioData.dominantAmplitude);
        
        // Update harmonic cascade visualization
        this.harmonicCascade?.update(
          audioData.harmonicProfile,
          audioData.dominantFrequency,
          deltaTime
        );
        
        // Update cymatics overlay visualization
        this.cymaticsOverlay?.update(
          audioData.dominantFrequency,
          audioData.dominantAmplitude,
          this.frequencyMapper.fundamentalRegion || dominant?.name,
          deltaTime
        );
        
        // Update harmonic lines visualization
        if (audioData && audioData.fundamentalConfidence > 0.4) {
          this.harmonicLines?.update(
            this.frequencyMapper.harmonicContributions,
            this.frequencyMapper.intensities,
            this.glowEngine.glowStates,
            this.frequencyMapper.fundamentalRegion
          );
        } else {
          this.harmonicLines?.clear();
        }
        
        // Update resonance rings visualization
        this.resonanceRings?.update(
          this.frequencyMapper.resonanceValues,
          this.frequencyMapper.intensities
        );
        
        // Update spectrum arc visualization
        this.spectrumArc?.update(audioData);
        
        // Update tuner display
        if (this.frequencyReference?.isTunerMode) {
          this.frequencyReference.updateTuner(audioData.dominantFrequency);
        }
        
        // Update ambient effects
        const totalEnergy = this.frequencyMapper.getTotalEnergy();
        this.ambientEffects?.setIntensity(totalEnergy * 0.3);
        
        // Color tint based on dominant region
        if (dominant) {
          this.ambientEffects?.setColorTint(dominant.config.colorHex);
        }
        
      } else {
        // No active audio
        if (!this.silenceStartTime) {
          this.silenceStartTime = now;
        }
        
        // Check if we should start idle animation
        const silenceDuration = now - this.silenceStartTime;
        if (silenceDuration > this.config.idleDelay && !this.isIdle) {
          this.isIdle = true;
          this.bodyRenderer?.startIdleAnimation();
        }
        
        // Decay existing visuals
        const decayedIntensities = this.frequencyMapper.update(null, deltaTime);
        this.glowEngine.update(decayedIntensities, deltaTime);
        this.bodyRenderer?.setAllRegions(decayedIntensities);
        this.bodyRenderer?.applyGlowStyles(this.glowEngine);
        
        // Let live particles age out instead of freezing mid-air (no new spawns)
        this.particleSystem?.update({}, this.regionBounds, deltaTime, 0);
        
        this.frequencyDisplay?.hide();
        this.frequencyReference?.resetTuner();
        
        // Reset ambient effects
        this.ambientEffects?.setIntensity(0);
        this.ambientEffects?.resetColor();
        
        // Fade out cascade and cymatics
        this.harmonicCascade?.update(null, 0, deltaTime);
        this.cymaticsOverlay?.update(0, 0, null, deltaTime);
        
        // Clear harmonic lines, resonance rings, and spectrum arc
        this.harmonicLines?.clear();
        this.resonanceRings?.clear();
        this.spectrumArc?.clear();
      }
      
      // Include silence in the timeline rather than stretching active samples over gaps.
      this.sessionRecorder?.record(
        gateResult.isOpen && audioData.isActive ? this.frequencyMapper.intensities : {},
        gateResult.isOpen && audioData.isActive ? audioData.dominantFrequency : 0
      );

      // Render new visualizations
      this.harmonicCascade?.render();
      this.cymaticsOverlay?.render();
    }
    
    // Continue loop
    this.animationFrame = requestAnimationFrame(this.animate);
  }
  
  // Some browsers leave play() or context.resume() pending indefinitely.
  // Keep the tap synchronous with both calls and release the loading state
  // on timeout, tab hide or Stop. The same file can then be retried.
  async _tryPlayFile(audio, analyzer = null) {
    let timer, cancel;
    const deadline = new Promise(resolve => {
      cancel = () => resolve(false);
      timer = setTimeout(cancel, 5000);
    });
    this._cancelFilePlay = cancel;
    try {
      const resumed = analyzer ? analyzer.resume() : true;
      const play = Promise.resolve(audio.play()).then(() => {
        if (audio !== this._fileElement || this._fileNeedsTap) audio.pause();
      });
      return await Promise.race([deadline, Promise.all([resumed, play]).then(([ready]) => ready)]);
    } finally {
      clearTimeout(timer);
      if (this._cancelFilePlay === cancel) this._cancelFilePlay = null;
    }
  }

  async startFilePlayback(audioElement, fileName) {
    if (!this.isInitialized) { this.audioFileInput?.release(audioElement); return; }
    const stopping = this.stop();
    const stoppedGeneration = this._sessionGeneration;
    await stopping;
    if (stoppedGeneration !== this._sessionGeneration) {
      this.audioFileInput?.release(audioElement);
      return;
    }
    this._starting = true;
    const generation = ++this._sessionGeneration;
    const analyzer = new AudioAnalyzer();
    this.controls?.hideSettings();
    this.controls?.hideWelcome?.();
    this.controls?.hideError?.();
    this.controls?.setState(this.config.states.REQUESTING_MIC);
    this._fileElement = audioElement;
    this._fileNeedsTap = document.hidden;
    this.filePlayer?.attach(audioElement, fileName);
    const current = () => generation === this._sessionGeneration && this._fileElement === audioElement;
    const listen = (event, handler) => {
      audioElement.addEventListener(event, handler);
      this._fileListeners.push(() => audioElement.removeEventListener(event, handler));
    };
    // Queued play/pause events can describe an older state after rapid taps.
    const syncPlayback = () => {
      if (!current() || !this.isRunning) return;
      if ((document.hidden || this._fileNeedsTap) && !audioElement.paused) audioElement.pause();
      const paused = Boolean(document.hidden || audioElement.paused || audioElement.ended);
      if (paused || !this._fileResumePending) this._syncFilePaused(paused);
    };
    listen('play', syncPlayback);
    listen('pause', syncPlayback);
    listen('ended', () => {
      if (!current() || !this.isRunning || !audioElement.ended) return;
      this._syncFilePaused(true);
      this.finishRecording();
    });
    listen('error', () => {
      if (current()) this._failFilePlayback(fileName);
    });

    try {
      this.audioAnalyzer = analyzer;
      const success = await analyzer.initFromAudioElement(audioElement, this.filePlayer?.volume ?? .7);
      if (!current()) { await analyzer.destroy(); return; }
      if (!success && !window.AudioContext && !window.webkitAudioContext) {
        this._failFilePlayback(fileName, 'This browser has no Web Audio support. Try another browser or explore the body without audio.');
        return;
      }
      if (!success || audioElement.error) throw new Error('Failed to initialize audio from file');
      analyzer.setOutputVolume(this.filePlayer?.volume ?? .7);
      this.frequencyMapper = new FrequencyMapper();
      this.noiseGate = new NoiseGate({ threshold: this.calibration?.noiseFloor || -55 });
      if (!this.spectrumArc) this.spectrumArc = new SpectrumArc('#bodyContainer', analyzer);
      else {
        this.spectrumArc.audioAnalyzer = analyzer;
        this.spectrumArc.clearCache();
      }
      this.cacheRegionBounds();
      this.applySettings(this.calibration?.getSettings() || {});

      // Some browsers need another tap after the native file picker. Retain the
      // prepared graph in that case, so Play can retry within a user gesture.
      let needsPlayTap = this._fileNeedsTap || document.hidden || ['suspended', 'interrupted'].includes(analyzer.audioContext?.state);
      try { if (!needsPlayTap) needsPlayTap = !await this._tryPlayFile(audioElement); }
      catch (error) {
        if (error.name !== 'NotAllowedError' && !(this._fileNeedsTap && error.name === 'AbortError')) throw error;
        needsPlayTap = true;
      }
      if (!current()) { audioElement.pause(); await analyzer.destroy(); return; }
      this._fileNeedsTap = needsPlayTap || this._fileNeedsTap;
      if (this._fileNeedsTap) audioElement.pause();
      this.isRunning = true;
      this.controls?.onMicrophoneGranted();
      this.lastFrameTime = performance.now();
      this.silenceStartTime = 0;
      this.isIdle = false;
      this.bodyRenderer?.stopIdleAnimation();
      this.wakeLock?.acquire();
      this.sessionTimer?.start();
      this.filePlayer?.setReady();
      if (document.hidden) audioElement.pause();
      this._syncFilePaused(needsPlayTap || Boolean(audioElement.paused || audioElement.ended));
      if (needsPlayTap) this.filePlayer?.setError('Press Play to start this audio file.');
      if (this.audioFileInput) this.audioFileInput.isPlaying = !this._filePaused;
      this.animate();
    } catch (error) {
      if (!current()) return;
      console.error('File playback error:', error);
      this._failFilePlayback(fileName);
    } finally {
      if (generation === this._sessionGeneration) this._starting = false;
    }
  }

  _failFilePlayback(fileName, message = 'This file could not be played. Choose another MP3, WAV or supported audio file.') {
    // stop() detaches synchronously; show the file-specific error after that.
    this.stop();
    this.filePlayer?.showFailure(fileName, message);
  }

  _syncFilePaused(paused) {
    if (!this.isRunning || !this._fileElement || this._filePaused === paused) return;
    this._filePaused = paused;
    if (this.audioFileInput) this.audioFileInput.isPlaying = !paused;
    this.controls?.setFilePaused?.(paused);
    if (paused) {
      this._resumeAttempt = null;
      this.sessionTimer?.pause();
      this.sessionRecorder?.pause();
      this.audioAnalyzer?.suspend();
      this.wakeLock?.release();
    } else {
      if (!this._fileResumePending) this.audioAnalyzer?.resume().catch(() => {});
      this.sessionTimer?.resume();
      this.sessionRecorder?.resume();
      this.lastFrameTime = performance.now();
      this.wakeLock?.acquire();
      if (this.animationFrame === null) this.animationFrame = requestAnimationFrame(this.animate);
    }
    this.filePlayer?.render();
  }

  async toggleFilePlayback() {
    const audio = this._fileElement, analyzer = this.audioAnalyzer;
    if (!audio || !analyzer || !this.isRunning || this._fileResumePending || document.hidden) return;
    if (!audio.paused && !audio.ended) {
      audio.pause();
      this._syncFilePaused(true);
      return;
    }
    const generation = this._sessionGeneration;
    this._fileResumePending = true;
    this._fileNeedsTap = false;
    this.filePlayer?.clearError();
    this.filePlayer?.setBusy(true);
    try {
      if (audio.ended) this.seekFilePlayback(0);
      // Call both before awaiting to preserve the browser's user gesture.
      const resumed = await this._tryPlayFile(audio, analyzer);
      if (generation !== this._sessionGeneration) { audio.pause(); return; }
      if (!resumed || audio.ended || audio.paused || document.hidden || this._fileNeedsTap) {
        this._fileNeedsTap = true;
        audio.pause();
        analyzer.suspend();
        this._syncFilePaused(true);
        if (!resumed && !document.hidden) this.filePlayer?.setError('Playback paused. Press Play to retry.');
        return;
      }
      this._syncFilePaused(false);
    } catch (error) {
      if (generation !== this._sessionGeneration) return;
      this._fileNeedsTap = true;
      audio.pause();
      analyzer.suspend();
      this._syncFilePaused(true);
      if (!document.hidden) this.filePlayer?.setError('Playback could not resume. Try Play again, or choose another file.');
    } finally {
      if (generation === this._sessionGeneration) {
        this._fileResumePending = false;
        this.filePlayer?.setBusy(false);
      }
    }
  }

  seekFilePlayback(seconds) {
    const audio = this._fileElement;
    if (!audio || !Number.isFinite(seconds) || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    try {
      audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
      this.audioAnalyzer?.resetPitchTracking();
      // Clear old glows, rings and particles before processing the new position.
      this.resetVisuals();
      this.isIdle = true;
      this.silenceStartTime = 0;
      this.filePlayer?.clearError();
      this.filePlayer?.render();
    } catch (_) {
      this.filePlayer?.setError('This file could not seek to that position.');
    }
  }

  /**
   * Apply a color theme preset
   */
  applyColorTheme(theme) {
    const body = document.body;
    // Remove all theme classes
    body.classList.remove('theme-earth', 'theme-ocean', 'theme-sunset', 'theme-mono');
    if (theme && theme !== 'default') {
      body.classList.add(`theme-${theme}`);
    }
    // Sync CSS custom property colors back into JS FREQUENCY_REGIONS
    // Use rAF to ensure computed styles have updated after class change
    requestAnimationFrame(() => syncThemeColors());
  }
  
  /**
   * Apply a visualization intensity preset
   */
  applyVizPreset(preset) {
    const settings = VISUAL_PRESETS[preset];
    if (!settings) return;
    
    this.calibration?.applySettings({ vizPreset: preset, ...settings });
    // Update UI controls to reflect preset values
    this.controls?.updateSettingsUI(settings);
  }
  
  /**
   * Cache region bounding boxes for particle spawning
   */
  cacheRegionBounds() {
    this.regionBounds = {};
    for (const regionName of Object.keys(FREQUENCY_REGIONS)) {
      const bounds = this.bodyRenderer?.getRegionBounds(regionName);
      if (bounds) {
        this.regionBounds[regionName] = bounds;
      }
    }
    
    // Canvas overlays cover .body-container and place things by fraction of it;
    // give them the real chakra positions instead of hard-coded guesses.
    const container = document.getElementById('bodyContainer');
    const rect = container?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      const positions = {};
      for (const [name, b] of Object.entries(this.regionBounds)) {
        const x = b.centerX - rect.left, y = b.centerY - rect.top;
        if (this.harmonicLines) {
          this.harmonicLines.regionYCache[name] = y;
          this.harmonicLines.regionXCache ??= {};
          this.harmonicLines.regionXCache[name] = x;
        }
        if (this.resonanceRings) this.resonanceRings.regionCenterCache[name] = { x, y };
        if (this.spectrumArc) {
          this.spectrumArc.regionXPositions[name] = x;
          this.spectrumArc.regionYPositions[name] = y;
        }
        positions[name] = {
          x: (b.centerX - rect.left) / rect.width,
          y: (b.centerY - rect.top) / rect.height
        };
      }
      if (Object.keys(positions).length === Object.keys(FREQUENCY_REGIONS).length) {
        if (this.harmonicCascade) this.harmonicCascade.regionPositions = positions;
        if (this.cymaticsOverlay) this.cymaticsOverlay.regionPositions = positions;
      }
    }
  }
  
  /**
   * Handle settings changes from UI
   */
  handleSettingsChange(changes) {
    if (changes.gain !== undefined || changes.noiseFloor !== undefined) {
      this.calibration?.cancelCalibration();
      this.updateCalibrationUI();
    }
    // A slider move should only touch its own module. A preset can update
    // several settings in one pass without repeatedly rebuilding the theme.
    if (changes.theme !== undefined) requestAnimationFrame(() => syncThemeColors());
    if (changes.vizPreset !== undefined) this.applyVizPreset(changes.vizPreset);
    else this.calibration?.applySettings(changes);
    if (Object.keys(changes).some(key => Object.hasOwn(VISUAL_PRESETS.standard, key))) {
      this.controls?.updatePresetUI(this.calibration.getSettings());
    }
    this.calibration?.saveSettings();
  }

  /**
   * Apply settings to all modules
   */
  applySettings(settings) {
    // Audio analyzer gain
    if (settings.gain !== undefined && this.audioAnalyzer) {
      this.audioAnalyzer.setGain(settings.gain);
    }
    
    // Noise gate threshold
    if (settings.noiseFloor !== undefined) {
      this.noiseGate?.setThreshold(settings.noiseFloor);
      if (this.audioAnalyzer) {
        this.audioAnalyzer.setNoiseFloor(settings.noiseFloor);
      }
    }
    
    // Glow intensity
    if (settings.glowIntensity !== undefined) {
      this.glowEngine?.setIntensityMultiplier(settings.glowIntensity);
      this.frequencyMapper?.setGlowIntensity(settings.glowIntensity);
    }
    
    // Particles
    if (settings.particlesEnabled !== undefined) {
      this.particleSystem?.setEnabled(settings.particlesEnabled);
    }
    
    // Harmonic Cascade
    if (settings.cascadeEnabled !== undefined) {
      this.harmonicCascade?.setEnabled(settings.cascadeEnabled);
    }
    
    // Cymatics
    if (settings.cymaticsEnabled !== undefined) {
      this.cymaticsOverlay?.setEnabled(settings.cymaticsEnabled);
    }
    
    if (settings.cymaticsPosition !== undefined) {
      this.cymaticsOverlay?.setPositionMode(settings.cymaticsPosition);
    }
    
    // Tuner
    if (settings.tunerEnabled !== undefined) {
      if (settings.tunerEnabled) {
        this.frequencyReference?.enableTuner();
      } else {
        this.frequencyReference?.disableTuner();
      }
    }
    
    // Frequency Reference
    if (settings.freqRefEnabled !== undefined) {
      if (settings.freqRefEnabled) {
        this.frequencyReference?.showReference();
      } else {
        this.frequencyReference?.hideReference();
      }
    }
    
    // Color Theme
    if (settings.colorTheme !== undefined) {
      this.applyColorTheme(settings.colorTheme);
    }
    
    // Viz Preset (don't re-apply on load — individual settings already loaded)
  }
  
  updateCalibrationUI(message) {
    if (!this.calibrateBtn || !this.calibrationStatus) return;
    const available = this.isRunning && !this._fileElement && !this._micPaused;
    this.calibrateBtn.disabled = !available || this.calibration.isCalibrating;
    this.calibrationStatus.textContent = available
      ? message || 'Measure room noise before playing.'
      : 'Start the microphone to measure room noise.';
  }

  async startCalibration() {
    if (!this.isRunning || this._fileElement || this._micPaused || !this.calibration || this.calibration.isCalibrating) return null;
    const generation = this._sessionGeneration;
    const pending = this.calibration.startCalibration();
    const countdown = () => {
      const remaining = this.calibration.calibrationDuration - (performance.now() - this.calibration.calibrationStartTime);
      this.updateCalibrationUI(`Keep quiet for ${Math.max(1, Math.ceil(remaining / 1000))}s…`);
    };
    countdown();
    const interval = setInterval(countdown, 1000);
    try {
      const result = await pending;
      if (generation === this._sessionGeneration && !this.calibration.isCalibrating) {
        this.updateCalibrationUI(result.success
          ? `Set to ${result.noiseFloor} dB at ${result.gain.toFixed(1)}× sensitivity.`
          : result.cancelled ? undefined : 'No clear reading. Check the microphone and try again.');
      }
      return result;
    } finally {
      clearInterval(interval);
    }
  }
  
  /**
   * Test visualization with synthetic data
   */
  async testVisualization() {
    console.log('Running visualization test...');
    
    // Test body renderer
    await this.bodyRenderer?.testAnimation();
    
    // Test frequency display
    await this.frequencyDisplay?.testAnimation();
    
    console.log('Test complete');
  }
  
  /**
   * Get current state
   */
  getState() {
    return {
      isInitialized: this.isInitialized,
      isRunning: this.isRunning,
      isIdle: this.isIdle,
      settings: this.calibration?.getSettings()
    };
  }
  
  /**
   * Destroy and clean up
   */
  async destroy() {
    await this.stop();
    
    // Remove module-level listeners
    if (this._removeModuleListeners) {
      this._removeModuleListeners();
    }
    
    // Clean up UI button listeners (#10)
    if (this._uiListeners) {
      for (const { el, event, handler } of this._uiListeners) {
        el.removeEventListener(event, handler);
      }
      this._uiListeners = [];
    }
    
    this.bodyRenderer?.destroy();
    this.particleSystem?.destroy();
    this.ambientEffects?.destroy();
    this.harmonicCascade?.destroy();
    this.cymaticsOverlay?.destroy();
    this.harmonicLines?.destroy();
    this.resonanceRings?.destroy();
    this.spectrumArc?.destroy();
    this.controls?.destroy();
    this.sessionTimer?.destroy();
    this.frequencyReference?.destroy();
    this.instrumentGuide?.destroy();
    this.audioFileInput?.destroy();
    this.filePlayer?.destroy();
    this.sessionSummary?.remove();
    // Missing destroy calls (#9)
    this.frequencyDisplay?.destroy?.();
    this.sessionRecorder?.stop?.();
    this.calibration?.destroy?.();
    this.wakeLock?.release?.();
    
    this.audioAnalyzer = null;
    this.frequencyMapper = null;
    this.noiseGate = null;
    this.bodyRenderer = null;
    this.glowEngine = null;
    this.particleSystem = null;
    this.ambientEffects = null;
    this.harmonicCascade = null;
    this.cymaticsOverlay = null;
    this.harmonicLines = null;
    this.resonanceRings = null;
    this.spectrumArc = null;
    this.frequencyDisplay = null;
    this.controls = null;
    this.calibration = null;
    this.wakeLock = null;
    this.sessionTimer = null;
    this.sessionRecorder = null;
    this.sessionSummary = null;
    this.frequencyReference = null;
    this.instrumentGuide = null;
    this.audioFileInput = null;
    this.filePlayer = null;
    
    this.isInitialized = false;
    console.log('App destroyed');
  }
}

// Create and export app instance
const app = new ResonanceApp();

// Expose to window for debugging
window.resonanceApp = app;

// --- Module-level event listeners (stored for cleanup - #8) ---
const _moduleListeners = [];
function _addModuleListener(target, event, handler, options) {
  target.addEventListener(event, handler, options);
  _moduleListeners.push({ target, event, handler, options });
}

// Handle visibility change (pause when hidden)
_addModuleListener(document, 'visibilitychange', () => app.syncVisibility());

// Handle resize (recache bounds)
let resizeTimeout;
_addModuleListener(window, 'resize', () => {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    app.harmonicLines?.clearCache();
    app.resonanceRings?.clearCache();
    app.spectrumArc?.clearCache();
    app.cacheRegionBounds();
  }, 250);
});

// iOS Safari: Resume audio context on any touch/click
const resumeAudioContext = () => {
  if (app._filePaused) return;
  const state = app.audioAnalyzer?.audioContext?.state;
  if (state === 'suspended' || state === 'interrupted') {
    app.audioAnalyzer.audioContext.resume().then(() => {
      console.log('AudioContext resumed via user interaction');
    }).catch(() => {});
  }
};

_addModuleListener(document, 'touchstart', resumeAudioContext, { passive: true });
_addModuleListener(document, 'touchend', resumeAudioContext, { passive: true });
_addModuleListener(document, 'click', resumeAudioContext);

// Expose cleanup for module-level listeners
app._removeModuleListeners = () => {
  for (const { target, event, handler, options } of _moduleListeners) {
    target.removeEventListener(event, handler, options);
  }
  _moduleListeners.length = 0;
};

export default app;
