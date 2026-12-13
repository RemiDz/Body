/**
 * Resonance Body Map - Controls
 * UI controls and state management
 */

import { UI_CONFIG, matchingPreset } from '../config.js';

export class Controls {
  constructor(options = {}) {
    this.config = { ...UI_CONFIG, ...options };
    this.states = this.config.states;

    // Current state
    this.currentState = this.states.IDLE;

    // DOM elements
    this.mainBtn = document.getElementById('mainBtn');
    this.settingsBtn = document.getElementById('settingsBtn');
    this.statusIndicator = document.getElementById('statusIndicator');
    this.welcomeOverlay = document.getElementById('welcomeOverlay');
    this.settingsOverlay = document.getElementById('settingsOverlay');
    this.errorOverlay = document.getElementById('errorOverlay');
    this.allowMicBtn = document.getElementById('allowMicBtn');
    this.retryBtn = document.getElementById('retryBtn');
    this.closeSettingsBtn = document.getElementById('closeSettingsBtn');
    this.fullscreenBtn = document.getElementById('fullscreenBtn');
    this.recordBtn = document.getElementById('recordBtn');
    this.appContainer = document.getElementById('app');
    this.levelCheck = document.getElementById('levelCheck');
    this.levelMeter = document.getElementById('levelMeter');
    this.levelValue = document.getElementById('levelValue');
    this.hint = document.getElementById('listeningHint');
    this.sourceBtn = document.getElementById('sourcesBtn');
    this.body = document.getElementById('bodyContainer');

    // Fullscreen state
    this.isFullscreen = false;

    // Callbacks
    this.onStart = null;
    this.onStop = null;
    this.onRecord = null;
    this.onSettingsChange = null;

    // Track all event listeners for cleanup (#6, #7)
    this._listeners = [];

    // Bind event handlers
    this.bindEvents();

    // Setup fullscreen
    this.setupFullscreen();
  }

  /**
   * Track a listener so it can be removed on destroy (#6)
   */
  _track(element, event, handler, options) {
    element.addEventListener(event, handler, options);
    this._listeners.push({ element, event, handler, options });
  }

  addTapHandler(element, handler) {
    if (!element) return;

    // Visual feedback on touch
    const onTouchStart = () => element.classList.add('btn-pressed');
    const onTouchEnd = () => element.classList.remove('btn-pressed');
    const onTouchCancel = () => element.classList.remove('btn-pressed');
    const onClick = (e) => handler(e);

    this._track(element, 'touchstart', onTouchStart, { passive: true });
    this._track(element, 'touchend', onTouchEnd, { passive: true });
    this._track(element, 'touchcancel', onTouchCancel, { passive: true });
    this._track(element, 'click', onClick);
  }

  /**
   * Bind DOM event handlers
   */
  bindEvents() {
    // Main button
    this.addTapHandler(this.mainBtn, () => this.handleMainClick());

    // Settings button
    this.addTapHandler(this.settingsBtn, () => this.showSettings());

    // Record button
    this.addTapHandler(this.recordBtn, () => {
      if (this.onRecord) this.onRecord();
    });

    // Close settings
    this.addTapHandler(this.closeSettingsBtn, () => this.hideSettings());

    // Welcome overlay - Allow Mic button
    this.addTapHandler(this.allowMicBtn, () => this.currentState === this.states.REQUESTING_MIC ? this.handleStop() : this.handleStart());
    const explore = () => {
      if (this.currentState === this.states.REQUESTING_MIC) this.handleStop();
      this.hideWelcome();
      this.mainBtn?.focus({ preventScroll: true });
    };
    this.addTapHandler(document.getElementById('exploreBodyBtn'), explore);
    this.addTapHandler(this.sourceBtn, () => {
      this.showWelcome();
      this.allowMicBtn?.focus();
    });
    this._track(this.appContainer, 'click', event => {
      if (!this.appContainer.classList.contains('is-welcome') || this.errorOverlay.open) return;
      if ([this.welcomeOverlay, this.appContainer, this.body].includes(event.target)) explore();
    });
    this._track(document, 'keydown', event => {
      if (event.key === 'Escape' && this.appContainer.classList.contains('is-welcome')
          && !document.querySelector('dialog[open]')) explore();
    });

    this.addTapHandler(document.getElementById('rangeBtn'), () => document.getElementById('freqRefToggle').click());
    this.addTapHandler(this.retryBtn, () => this.handleRetry());
    const dismissError = () => {
      this.hideError();
      this.setIdle();
      explore();
    };
    this.addTapHandler(document.getElementById('dismissErrorBtn'), dismissError);
    this._track(this.errorOverlay, 'cancel', event => {
      event.preventDefault();
      if (!this.initializationFailed) dismissError();
    });

    // Settings overlay click outside to close
    if (this.settingsOverlay) {
      this._track(this.settingsOverlay, 'click', (e) => {
        if (e.target === this.settingsOverlay) {
          this.hideSettings();
        }
      });
    }

    // Bind settings controls
    this.bindSettingsControls();
  }

  /**
   * Bind settings control handlers
   */
  bindSettingsControls() {
    // Gain slider
    const gainSlider = document.getElementById('gainSlider');
    const gainValue = document.getElementById('gainValue');
    if (gainSlider && gainValue) {
      this._track(gainSlider, 'input', (e) => {
        const value = parseFloat(e.target.value);
        gainValue.textContent = value.toFixed(1) + '×';
        this.emitSettingsChange({ gain: value });
      });
    }

    // Noise threshold slider
    const noiseSlider = document.getElementById('noiseSlider');
    const noiseValue = document.getElementById('noiseValue');
    if (noiseSlider && noiseValue) {
      this._track(noiseSlider, 'input', (e) => {
        const value = parseInt(e.target.value);
        noiseValue.textContent = value + ' dB';
        this.setMeterThreshold(value);
        this.emitSettingsChange({ noiseFloor: value });
      });
    }

    // Glow intensity slider
    const glowSlider = document.getElementById('glowSlider');
    const glowValue = document.getElementById('glowValue');
    if (glowSlider && glowValue) {
      this._track(glowSlider, 'input', (e) => {
        const value = parseFloat(e.target.value);
        glowValue.textContent = value.toFixed(1) + '×';
        this.emitSettingsChange({ glowIntensity: value });
      });
    }

    // --- Toggles: just use the native change event ---
    this.bindToggle('particlesToggle', (checked) => {
      this.emitSettingsChange({ particlesEnabled: checked });
    });

    // Theme toggle (Light/Dark mode)
    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
      let savedTheme = null;
      try { savedTheme = localStorage.getItem('resonance-theme'); } catch (_) { /* storage blocked */ }
      const applyTheme = isLight => {
        document.body.classList.toggle('light-theme', isLight);
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) {
          const background = getComputedStyle(document.body).getPropertyValue('--bg-deep').trim();
          if (background) metaTheme.setAttribute('content', background);
        }
      };
      if (savedTheme === 'light') {
        themeToggle.checked = true;
        applyTheme(true);
      }

      this.bindToggle('themeToggle', (isLight) => {
        applyTheme(isLight);
        try { localStorage.setItem('resonance-theme', isLight ? 'light' : 'dark'); } catch (_) { /* storage blocked */ }
        this.emitSettingsChange({ theme: isLight ? 'light' : 'dark' });
      });
    }

    this.bindToggle('cascade-toggle', (checked) => {
      this.emitSettingsChange({ cascadeEnabled: checked });
    });

    this.bindToggle('cymatics-toggle', (checked) => {
      this.emitSettingsChange({ cymaticsEnabled: checked });
    });

    this.bindToggle('tunerToggle', (checked) => {
      this.emitSettingsChange({ tunerEnabled: checked });
    });

    this.bindToggle('freqRefToggle', (checked) => {
      this.emitSettingsChange({ freqRefEnabled: checked });
    });

    for (const [id, key, getValue] of [
      ['patternPosition', 'cymaticsPosition', button => button.id.split('-')[1]],
      ['colorThemeSelector', 'colorTheme', button => button.dataset.theme],
      ['vizPresetSelector', 'vizPreset', button => button.dataset.preset],
    ]) {
      const group = document.getElementById(id);
      for (const button of group.querySelectorAll('button')) {
        this.addTapHandler(button, () => {
          this.selectOption(group, button);
          this.emitSettingsChange({ [key]: getValue(button) });
        });
      }
    }
  }

  selectOption(group, selected) {
    for (const button of group.querySelectorAll('button')) {
      button.classList.toggle('active', button === selected);
      button.setAttribute('aria-pressed', String(button === selected));
    }
  }

  /**
   * Bind a checkbox toggle using only the native change event.
   * No touch hacks needed — the browser handles checkbox toggling natively.
   */
  bindToggle(elementId, callback) {
    const el = document.getElementById(elementId);
    if (!el) return;
    this._track(el, 'change', () => {
      callback(el.checked);
    });
  }

  /**
   * Setup fullscreen button and listeners
   */
  setupFullscreen() {
    if (!this.fullscreenBtn) return;

    this.isIPhone = /iPhone|iPod/.test(navigator.userAgent);
    this.isStandalone = window.navigator.standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches;

    this.addTapHandler(this.fullscreenBtn, () => this.toggleFullscreen());

    // Track document-level listeners for cleanup (#7)
    this._track(document, 'fullscreenchange', () => this.onFullscreenChange());
    this._track(document, 'webkitfullscreenchange', () => this.onFullscreenChange());
  }

  async toggleFullscreen() {
    const elem = document.documentElement;

    const hasNativeFullscreen = !!(
      elem.requestFullscreen || elem.webkitRequestFullscreen
    );

    if (!this.isFullscreen) {
      if (hasNativeFullscreen) {
        try {
          if (elem.requestFullscreen) {
            await elem.requestFullscreen();
          } else if (elem.webkitRequestFullscreen) {
            await elem.webkitRequestFullscreen();
          }
        } catch (err) {
          console.warn('Fullscreen request failed:', err);
          this.enterIPhoneFullscreen();
        }
      } else {
        this.enterIPhoneFullscreen();
      }
    } else {
      const doc = document;
      if (hasNativeFullscreen && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
        try {
          if (doc.exitFullscreen) {
            await doc.exitFullscreen();
          } else if (doc.webkitExitFullscreen) {
            await doc.webkitExitFullscreen();
          }
        } catch (err) {
          this.exitIPhoneFullscreen();
        }
      } else {
        this.exitIPhoneFullscreen();
      }
    }
  }

  enterIPhoneFullscreen() {
    this.setFullscreenUI(true);
    document.documentElement.classList.add('iphone-fullscreen');
    window.scrollTo(0, 1);
    if (this.isIPhone && !this.isStandalone) {
      this.showFullscreenToast();
    }
  }

  exitIPhoneFullscreen() {
    this.setFullscreenUI(false);
    document.documentElement.classList.remove('iphone-fullscreen');
    window.scrollTo(0, 0);
  }

  showFullscreenToast() {
    if (this._fullscreenToastShown) return;
    this._fullscreenToastShown = true;

    const toast = document.createElement('div');
    toast.className = 'fullscreen-toast';
    toast.innerHTML = `<span>For true fullscreen, tap <strong>Share</strong> → <strong>Add to Home Screen</strong></span>`;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 400);
    }, 5000);
  }

  onFullscreenChange() {
    const isNowFullscreen = !!(
      document.fullscreenElement || document.webkitFullscreenElement
    );
    this.setFullscreenUI(isNowFullscreen);
  }

  setFullscreenUI(isFullscreen) {
    this.isFullscreen = isFullscreen;
    this.fullscreenBtn?.setAttribute('aria-pressed', String(isFullscreen));
    if (this.appContainer) {
      this.appContainer.classList.toggle('fullscreen-active', isFullscreen);
    }
  }

  handleMainClick() {
    if (this.currentState === this.states.LISTENING || this.currentState === this.states.REQUESTING_MIC) {
      this.handleStop();
    } else if (this.currentState === this.states.IDLE || this.currentState === this.states.ERROR) {
      this.hideError();
      this.handleStart();
    }
  }

  setReady(ready) {
    for (const button of [this.mainBtn, this.allowMicBtn, ...['audioFileBtn', 'openFileBtn', 'demoBtn', 'welcomeFileBtn', 'errorFileBtn'].map(id => document.getElementById(id))]) {
      if (button) button.disabled = !ready;
    }
  }

  handleStart() {
    // Ignore repeat taps while a start is already in flight
    if (this.currentState === this.states.REQUESTING_MIC) return;
    console.log('Controls: handleStart called');
    this.setState(this.states.REQUESTING_MIC);

    if (this.onStart) {
      this.onStart();
    }
  }

  handleStop() {
    this.setState(this.states.IDLE);
    this.hideWelcome();
    // Hide record button when not listening
    this.recordBtn?.classList.add('hidden');
    this.setRecordingState(false);
    if (this.onStop) this.onStop();
  }

  /**
   * Reflect a stop that the app initiated itself (file ended, mic lost)
   */
  setIdle() {
    this.setFilePaused(false);
    this.setState(this.states.IDLE);
    this.recordBtn?.classList.add('hidden');
    this.setRecordingState(false);
  }

  setMicrophonePaused(paused) {
    this._micPaused = paused;
    this.updateStatus();
    if (this.recordBtn) this.recordBtn.disabled = paused && !this._isRecording;
  }

  setFilePaused(paused) {
    this._filePaused = paused;
    this.statusIndicator?.classList.toggle('paused', paused);
    this.updateStatus();
    if (this.recordBtn) this.recordBtn.disabled = paused && !this._isRecording;
  }

  handleRetry() {
    if (this.initializationFailed) { window.location.reload(); return; }
    this.hideError();
    this.handleStart();
    (this.welcomeOverlay?.hidden ? this.mainBtn : this.allowMicBtn)?.focus();
  }

  setState(state) {
    this.currentState = state;
    this.updateUI();
  }

  updateUI() {
    if (this.mainBtn) {
      const btnText = this.mainBtn.querySelector('.btn-text');
      switch (this.currentState) {
        case this.states.IDLE:
          this.mainBtn.classList.remove('active');
          if (btnText) btnText.textContent = 'Begin Listening';
          break;
        case this.states.REQUESTING_MIC:
          this.mainBtn.classList.add('active');
          if (btnText) btnText.textContent = 'Cancel';
          break;
        case this.states.LISTENING:
          this.mainBtn.classList.add('active');
          if (btnText) btnText.textContent = 'Stop';
          break;
        case this.states.ERROR:
          this.mainBtn.classList.remove('active');
          if (btnText) btnText.textContent = 'Begin Listening';
          break;
      }
      if (btnText) this.mainBtn.setAttribute('aria-label', btnText.textContent);
    }

    if (this.allowMicBtn) {
      this.allowMicBtn.querySelector('.btn-text').textContent =
        this.currentState === this.states.REQUESTING_MIC ? 'Cancel' : 'Use microphone';
    }
    if (this.sourceBtn) this.sourceBtn.hidden = this.currentState !== this.states.IDLE;
    this.updateStatus();
  }

  updateStatus() {
    if (!this.statusIndicator) return;
    const file = this.appContainer.classList.contains('has-file-player');
    const active = this.currentState === this.states.LISTENING;
    const pending = this.currentState === this.states.REQUESTING_MIC;
    const finished = this._filePaused && document.getElementById('filePlaybackStatus')?.textContent === 'Finished';
    const paused = this._filePaused || this._micPaused;
    let status = 'Ready', hint = 'Choose a sound source';
    if (pending) {
      status = 'Connecting…';
      hint = 'Starting audio…';
    } else if (active && finished) {
      status = 'Finished';
      hint = 'Ready to replay';
    } else if (active && paused) {
      status = 'Paused';
      hint = this._micPaused ? 'Tap to resume listening' : 'Playback paused';
    } else if (active) {
      status = file ? 'Audio file' : 'Microphone';
      hint = 'Waiting for a tone';
    }
    this.levelCheck.hidden = !active || paused;
    this.statusIndicator.classList.toggle('listening', active && !paused);
    if (this.statusIndicator.textContent !== status) this.statusIndicator.textContent = status;
    this.hint.textContent = hint;
  }

  onMicrophoneGranted() {
    this.setState(this.states.LISTENING);
    this.hideWelcome();
    // Show record button when listening
    this.recordBtn?.classList.remove('hidden');
  }

  /**
   * Set the recording button state (active/inactive)
   */
  setRecordingState(isRecording) {
    this._isRecording = isRecording;
    if (this.recordBtn) {
      this.recordBtn.title = isRecording ? 'Stop recording and review activity' : 'Record region activity';
      this.recordBtn.setAttribute('aria-pressed', String(isRecording));
      this.recordBtn.disabled = Boolean((this._filePaused || this._micPaused) && !isRecording);
      this.recordBtn.classList.toggle('recording', isRecording);
      this.recordBtn.setAttribute('aria-label', isRecording ? 'Stop recording' : 'Record session');
    }
  }

  onMicrophoneError(error) {
    console.error('Controls: microphone error', error);
    this.setState(this.states.ERROR);

    let message = error?.message || 'Microphone access denied';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS && message.includes('denied')) {
      message += '\n\nOn iOS: Settings → Safari → Microphone → Allow';
    }
    this.showError(message);
  }

  // Match the analyzer's post-gain levels on an -80 to 0 dB scale. Keep
  // the meter quiet when the dialog is closed or the source is paused.
  setMeterThreshold(db) {
    this.levelMeter.style.setProperty('--threshold', ((db + 80) * 1.25) + '%');
  }

  updateInputLevel(db, now) {
    if (!this.settingsOverlay.open || this.levelCheck.hidden || now - this.lastLevelUpdate < 100) return;
    this.lastLevelUpdate = now;
    const value = Number.isFinite(db) ? Math.round(db) : -120;
    this.levelValue.textContent = value < -80 ? '< −80 dB' : value + ' dB';
    this.levelMeter.style.setProperty('--signal', Math.max(0, Math.min(1, (value + 80) / 80)));
  }

  showWelcome() {
    this.appContainer.classList.add('is-welcome');
    this.welcomeOverlay.hidden = false;
    this.body.inert = true;
  }

  hideWelcome() {
    if (!this.welcomeOverlay || this.welcomeOverlay.hidden) return;
    const focusInside = this.welcomeOverlay.contains(document.activeElement);
    this.appContainer.classList.remove('is-welcome');
    this.welcomeOverlay.hidden = true;
    this.body.inert = false;
    if (focusInside) this.mainBtn?.focus({ preventScroll: true });
  }

  showSettings() {
    this.settingsOverlay?.showModal();
    this.lastLevelUpdate = -Infinity;
    this.updateInputLevel(-120, 0);
  }

  hideSettings() {
    this.settingsOverlay?.close();
  }

  onInitializationError(error) {
    this.initializationFailed = true;
    this.setState(this.states.ERROR);
    document.getElementById('errorTitle').textContent = 'Sonolux couldn’t start';
    this.retryBtn.textContent = 'Reload';
    document.getElementById('errorFileBtn').hidden = true;
    document.getElementById('dismissErrorBtn').hidden = true;
    this.showError(error?.message || 'Check your connection and reload the app.');
  }

  showError(message) {
    if (this.errorOverlay) {
      const msgElement = document.getElementById('errorMessage');
      if (msgElement) { msgElement.textContent = message; msgElement.style.whiteSpace = 'pre-line'; }
      if (!this.errorOverlay.open) this.errorOverlay.showModal();
    }
  }

  hideError() {
    this.errorOverlay?.close();
  }

  emitSettingsChange(changes) {
    if (this.onSettingsChange) this.onSettingsChange(changes);
  }

  updatePresetUI(settings) {
    const preset = matchingPreset(settings);
    const group = document.getElementById('vizPresetSelector');
    this.selectOption(group, group.querySelector(`[data-preset="${preset}"]`));
    document.getElementById('vizPresetSelectorLabel').textContent =
      preset === 'custom' ? 'Visual intensity · Custom' : 'Visual intensity';
  }

  updateSettingsUI(settings) {
    const setSlider = (sliderId, valueId, val, fmt) => {
      const s = document.getElementById(sliderId);
      const v = document.getElementById(valueId);
      if (s && val !== undefined) { s.value = val; if (v) v.textContent = fmt(val); }
    };

    setSlider('gainSlider', 'gainValue', settings.gain, v => v.toFixed(1) + '×');
    setSlider('noiseSlider', 'noiseValue', settings.noiseFloor, v => v + ' dB');
    if (settings.noiseFloor !== undefined) this.setMeterThreshold(settings.noiseFloor);
    setSlider('glowSlider', 'glowValue', settings.glowIntensity, v => v.toFixed(1) + '×');

    const setToggle = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined) el.checked = val;
    };

    setToggle('particlesToggle', settings.particlesEnabled);
    setToggle('cascade-toggle', settings.cascadeEnabled);
    setToggle('cymatics-toggle', settings.cymaticsEnabled);
    setToggle('tunerToggle', settings.tunerEnabled);
    setToggle('freqRefToggle', settings.freqRefEnabled);

    if (settings.glowIntensity !== undefined) this.updatePresetUI(settings);
    if (settings.cymaticsPosition !== undefined) {
      this.selectOption(document.getElementById('patternPosition'),
        document.getElementById('cymatics-' + settings.cymaticsPosition));
    }
    if (settings.colorTheme !== undefined) {
      const group = document.getElementById('colorThemeSelector');
      this.selectOption(group, group.querySelector(`[data-theme="${CSS.escape(settings.colorTheme)}"]`));
    }
  }

  isListening() {
    return this.currentState === this.states.LISTENING;
  }

  destroy() {
    // Remove all tracked event listeners (#6, #7)
    for (const { element, event, handler, options } of this._listeners) {
      element.removeEventListener(event, handler, options);
    }
    this._listeners = [];

    this.onStart = null;
    this.onStop = null;
    this.onRecord = null;
    this.onSettingsChange = null;
  }
}
