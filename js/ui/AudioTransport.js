/** A compact local-file player. The app owns playback and the audio graph. */
export function formatMediaTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds), hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60, remainder = String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + remainder
    : minutes + ':' + remainder;
}

export class AudioTransport {
  constructor() {
    this.root = document.getElementById('filePlayer');
    this.name = document.getElementById('fileName');
    this.status = document.getElementById('filePlaybackStatus');
    this.toggle = document.getElementById('fileToggleBtn');
    this.seek = document.getElementById('fileSeek');
    this.time = document.getElementById('fileTime');
    this.volumeInput = document.getElementById('fileVolume');
    this.volumeValue = document.getElementById('fileVolumeValue');
    this.error = document.getElementById('fileError');
    this.listeners = [];
    this.mediaListeners = [];
    this.volume = .7;
    try {
      const saved = localStorage.getItem('sonolux-file-volume');
      if (saved !== null && Number.isFinite(Number(saved))) this.volume = Math.max(0, Math.min(1, Number(saved)));
    } catch (_) { /* Storage is optional. */ }
    this.listen(this.toggle, 'click', () => this.onToggle?.());
    this.listen(document.getElementById('fileCloseBtn'), 'click', () => this.onClose?.());
    this.listen(document.getElementById('fileChangeBtn'), 'click', () => this.onChange?.());
    this.listen(this.seek, 'input', () => {
      this.scrubbing = true;
      this.updateTime(Number(this.seek.value));
    });
    this.listen(this.seek, 'change', () => {
      this.scrubbing = false;
      this.onSeek?.(Number(this.seek.value));
      this.render();
    });
    this.listen(this.seek, 'pointercancel', () => { this.scrubbing = false; this.render(); });
    this.listen(this.volumeInput, 'input', () => {
      this.volume = Math.max(0, Math.min(1, Number(this.volumeInput.value) / 100));
      try { localStorage.setItem('sonolux-file-volume', String(this.volume)); } catch (_) { /* Storage is optional. */ }
      this.renderVolume();
      this.onVolume?.(this.volume);
    });
    this.renderVolume();
  }

  listen(element, name, callback) {
    if (!element) return;
    element.addEventListener(name, callback);
    this.listeners.push(() => element.removeEventListener(name, callback));
  }

  attach(audio, fileName) {
    this.detach();
    this.audio = audio;
    this.ready = false;
    this.busy = true;
    this.name.textContent = fileName;
    this.name.title = fileName;
    this.root.hidden = false;
    document.getElementById('app')?.classList.add('has-file-player');
    for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'pause', 'ended', 'seeking', 'seeked']) {
      const handler = () => this.render();
      audio.addEventListener(event, handler);
      this.mediaListeners.push(() => audio.removeEventListener(event, handler));
    }
    this.render();
  }

  setReady(ready = true) { this.ready = ready; this.busy = false; this.render(); }
  setBusy(busy) { this.busy = busy; this.render(); }
  clearError() { this.error.hidden = true; this.error.textContent = ''; }
  setError(message) { this.error.textContent = message; this.error.hidden = false; }

  showFailure(fileName, message) {
    this.detach();
    this.name.textContent = fileName;
    this.name.title = fileName;
    this.root.hidden = false;
    document.getElementById('app')?.classList.add('has-file-player');
    this.status.textContent = 'Unable to play';
    this.toggle.textContent = 'Play';
    this.toggle.setAttribute('aria-label', 'Play audio file');
    this.seek.value = '0';
    this.seek.max = '0';
    this.toggle.disabled = true;
    this.seek.disabled = true;
    this.time.textContent = '0:00 / –:––';
    this.setError(message);
  }

  renderVolume() {
    const percent = Math.round(this.volume * 100);
    this.volumeInput.value = String(percent);
    this.volumeValue.textContent = percent + '%';
    this.volumeInput.setAttribute('aria-valuetext', percent === 0 ? 'Muted' : percent + ' percent');
  }

  updateTime(position = this.audio?.currentTime || 0) {
    const duration = this.audio?.duration;
    const total = Number.isFinite(duration) && duration > 0 ? formatMediaTime(duration) : '–:––';
    this.time.textContent = formatMediaTime(position) + ' / ' + total;
    this.seek.setAttribute('aria-valuetext', formatMediaTime(position) + ' of ' + total);
  }

  render() {
    if (!this.audio) return;
    const audio = this.audio, knownDuration = Number.isFinite(audio.duration) && audio.duration > 0;
    this.toggle.disabled = !this.ready || this.busy;
    this.toggle.textContent = audio.ended ? 'Replay' : audio.paused ? 'Play' : 'Pause';
    this.toggle.setAttribute('aria-label', this.toggle.textContent + ' audio file');
    const status = this.busy ? 'Loading…' : audio.ended ? 'Finished' : audio.paused ? 'Paused' : 'Playing';
    if (this.status.textContent !== status) this.status.textContent = status;
    this.seek.disabled = !this.ready || this.busy || !knownDuration;
    this.seek.max = knownDuration ? String(audio.duration) : '0';
    if (!this.scrubbing) {
      this.seek.value = knownDuration ? String(Math.min(audio.currentTime || 0, audio.duration)) : '0';
      this.updateTime();
    }
  }

  detach() {
    this.mediaListeners.forEach(remove => remove());
    this.mediaListeners = [];
    this.audio = null; this.ready = false; this.busy = false; this.scrubbing = false;
    this.root.hidden = true;
    this.name.textContent = this.name.title = '';
    this.status.textContent = '';
    document.getElementById('app')?.classList.remove('has-file-player');
    this.clearError();
  }

  destroy() { this.detach(); this.listeners.forEach(remove => remove()); this.listeners = []; }
}
