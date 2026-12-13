/**
 * Resonance Body Map - Wake Lock
 * Prevents screen from dimming/sleeping during sessions
 * Uses the Screen Wake Lock API where available
 */

export class WakeLock {
  constructor() {
    this.wakeLock = null;
    this.isSupported = 'wakeLock' in navigator;
    this.isActive = false;
    this._generation = 0;
    this._wanted = false;
  }

  async acquire() {
    if (!this.isSupported) return false;
    if (this.isActive && !this.wakeLock?.released) return true;
    this._wanted = true;
    const generation = ++this._generation;
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    if (document.hidden) return false;

    try {
      const sentinel = await navigator.wakeLock.request('screen');
      // Another session may have started while this request was pending.
      if (generation !== this._generation || document.hidden || sentinel.released) {
        try { await sentinel.release(); } catch (_) { /* Lock already released. */ }
        return false;
      }
      this.wakeLock = sentinel;
      this.isActive = true;

      sentinel.addEventListener('release', () => {
        if (this.wakeLock !== sentinel) return;
        this.wakeLock = null;
        this.isActive = false;
      }, { once: true });

      console.log('Wake lock acquired');
      return true;
    } catch (err) {
      console.warn('Wake lock failed:', err);
      return false;
    }
  }

  async release() {
    this._wanted = false;
    this._generation++;
    document.removeEventListener('visibilitychange', this._onVisibilityChange);

    const sentinel = this.wakeLock;
    this.wakeLock = null;
    this.isActive = false;
    try { await sentinel?.release(); } catch (_) { /* already released */ }
  }

  _onVisibilityChange = async () => {
    if (document.visibilityState === 'visible' && !this.isActive && this._wanted) {
      await this.acquire();
    }
  };
}
