/** Active session duration; manual file pauses are excluded. */
export class SessionTimer {
  constructor() {
    this.startTime = 0;
    this.elapsedMs = 0;
    this.isRunning = false;
    this.intervalId = null;
    this.element = document.createElement('div');
    this.element.className = 'session-timer';
    this.element.id = 'sessionTimer';
    this.element.setAttribute('aria-label', 'Session duration');
    this.element.textContent = '0:00';
    this.element.style.opacity = '0';
    const controls = document.querySelector('.controls');
    if (controls) controls.parentNode.insertBefore(this.element, controls);
  }

  start() {
    this.stop();
    this.elapsedMs = 0;
    this.element.style.opacity = '1';
    this.resume();
  }

  resume() {
    if (this.isRunning) return;
    this.startTime = performance.now();
    this.isRunning = true;
    this.tick();
    this.intervalId = setInterval(() => this.tick(), 1000);
  }

  pause() {
    if (this.isRunning) this.elapsedMs += performance.now() - this.startTime;
    this.isRunning = false;
    if (this.intervalId) clearInterval(this.intervalId);
    this.intervalId = null;
    this.tick();
  }

  stop() { this.pause(); }

  reset() {
    this.stop(); this.elapsedMs = 0;
    this.element.textContent = '0:00'; this.element.style.opacity = '0';
  }

  getElapsedSeconds() {
    return Math.floor((this.elapsedMs + (this.isRunning ? performance.now() - this.startTime : 0)) / 1000);
  }

  tick() {
    const elapsed = this.getElapsedSeconds();
    this.element.textContent = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
  }

  destroy() { this.stop(); this.element.remove(); }
}
