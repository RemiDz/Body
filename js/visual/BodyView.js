import { BodyRenderer } from './BodyRenderer.js';

// Both views consume the same measured intensities. The SVG remains available
// when WebGL is unavailable, the model fails to load, or the user prefers 2D.
export class BodyView extends BodyRenderer {
  constructor(container, options = {}) {
    super(container, options);
    this.mode = '2d';
    this.currentIntensities = {};
    this.requestId = 0;
    this.destroyed = false;
    this.viewListeners = [];
    this.buttons = {
      '3d': document.getElementById('body3dBtn'), '2d': document.getElementById('body2dBtn'),
      front: document.getElementById('bodyFrontBtn'), rotate: document.getElementById('bodyRotateBtn'),
    };
    this.status = document.getElementById('bodyViewStatus');
    // The local file player, orientation and compact layouts all change
    // available space without necessarily firing a window resize.
    if (typeof ResizeObserver !== 'undefined') {
      this.svgObserver = new ResizeObserver(() => {
        if (this.mode === '2d' && !this.destroyed && this.isLoaded) this.onViewChange?.();
      });
      this.svgObserver.observe(container);
      this.svgObserver.observe(container.parentElement);
    }
    for (const mode of ['3d', '2d']) this.listen(this.buttons[mode], () => this.selectMode(mode));
    this.listen(this.buttons.front, () => this.three?.resetView());
    this.listen(this.buttons.rotate, () => {
      if (this.mode !== '3d' || !this.three || this.three.motionQuery.matches) return;
      this.three.autoRotate = !this.three.autoRotate;
      this.updateViewUI();
    });
  }

  listen(element, handler) {
    element?.addEventListener('click', handler);
    this.viewListeners.push(() => element?.removeEventListener('click', handler));
  }

  async load(path) {
    const loaded = await super.load(path);
    if (!loaded || this.destroyed) return false;
    let preference = '3d';
    try { preference = localStorage.getItem('sonolux-body-view') || preference; } catch (_) { /* Storage is optional. */ }
    // Do not delay microphone readiness while the optional 3D asset loads.
    this.selectMode(preference === '2d' ? '2d' : '3d', false);
    return true;
  }

  async selectMode(mode, save = true) {
    const requestId = ++this.requestId;
    this.requestedMode = mode;
    if (mode === '3d') {
      this.status.textContent = 'Loading the 3D body…';
      try {
        if (!this.threePromise) {
          this.threePromise = (async () => {
            const { Body3DRenderer } = await import('./Body3DRenderer.js');
            if (this.destroyed) return;
            this.sceneContainer = document.createElement('div');
            this.sceneContainer.className = 'body-3d-scene';
            this.sceneContainer.hidden = true;
            this.container.parentElement.appendChild(this.sceneContainer);
            this.three = new Body3DRenderer(this.sceneContainer, {
              onChange: () => {
                if (this.mode !== '3d') return;
                this.updateViewUI();
                this.onViewChange?.();
              },
              onError: error => this.fallback(error),
            });
            await this.three.load();
          })();
        }
        await this.threePromise;
      } catch (error) {
        if (requestId === this.requestId && !this.destroyed) this.fallback(error);
        // A failed load that lost a race to 2D must not leave a rejected
        // promise behind. A later explicit 3D request should retry immediately.
        else if (this.requestedMode === '2d' && !this.destroyed) this.releaseScene();
        return;
      }
    }
    if (requestId !== this.requestId || this.destroyed) return;
    this.mode = mode;
    this.container.parentElement.classList.toggle('is-3d', mode === '3d');
    this.container.setAttribute('aria-hidden', mode === '3d' ? 'true' : 'false');
    if (this.sceneContainer) this.sceneContainer.hidden = mode !== '3d';
    if (this.three) {
      this.three.intensities = this.currentIntensities;
      this.three.idle = this.isIdleAnimating;
      this.three.setActive(mode === '3d');
    }
    if (mode === '2d') super.setAllRegions(this.currentIntensities);
    if (save) { try { localStorage.setItem('sonolux-body-view', mode); } catch (_) { /* Storage is optional. */ } }
    this.status.textContent = mode === '3d' ? 'Drag to turn · Pinch or scroll to zoom' : 'Sound lights up the body’s regions';
    this.updateViewUI(); this.onViewChange?.();
  }

  fallback(error) {
    console.warn('3D body unavailable:', error);
    this.selectMode('2d', false);
    this.releaseScene();
    this.status.textContent = '3D is unavailable here. The 2D body is ready.';
  }

  releaseScene() {
    this.three?.destroy(); this.three = null; this.threePromise = null;
    this.sceneContainer?.remove(); this.sceneContainer = null;
  }

  updateViewUI() {
    const state = [this.mode, Boolean(this.three?.autoRotate), Boolean(this.three?.motionQuery.matches)].join('/');
    if (state === this.lastUIState) return;
    this.lastUIState = state;
    for (const mode of ['2d', '3d']) this.buttons[mode]?.setAttribute('aria-pressed', String(this.mode === mode));
    for (const name of ['front', 'rotate']) if (this.buttons[name]) this.buttons[name].disabled = this.mode !== '3d';
    this.buttons.rotate?.setAttribute('aria-pressed', String(Boolean(this.three?.autoRotate)));
    if (this.three?.motionQuery.matches && this.buttons.rotate) this.buttons.rotate.disabled = true;
  }

  setRegionIntensity(name, intensity) {
    this.currentIntensities[name] = intensity;
    if (this.mode === '3d') { if (this.three) this.three.intensities = this.currentIntensities; }
    else super.setRegionIntensity(name, intensity);
  }

  setAllRegions(intensities) {
    this.currentIntensities = { ...intensities };
    if (this.mode === '3d') { if (this.three) this.three.intensities = this.currentIntensities; }
    else super.setAllRegions(intensities);
  }

  applyGlowStyles(engine) { if (this.mode === '2d') super.applyGlowStyles(engine); }
  getRegionBounds(name) { return this.mode === '3d' ? this.three?.getRegionBounds(name) : super.getRegionBounds(name); }
  startIdleAnimation() { super.startIdleAnimation(); if (this.three) this.three.idle = true; }
  stopIdleAnimation() { super.stopIdleAnimation(); if (this.three) this.three.idle = false; }
  reset() {
    this.currentIntensities = {};
    if (this.three) {
      this.three.intensities = {};
      this.three.trail?.reset();
    }
    super.reset();
  }

  destroy() {
    this.destroyed = true; this.requestId++;
    this.svgObserver?.disconnect();
    this.viewListeners.forEach(remove => remove());
    this.releaseScene(); super.destroy();
  }
}
