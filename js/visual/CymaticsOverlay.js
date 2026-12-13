// A small cymatic rosette for the current pitch. The host canvas is
// transparent and every contour fits inside its available drawing area.
import { motionPreference, resizeCanvas, watchCanvas } from './Effects.js';
import { FREQUENCY_REGIONS } from '../config.js';
import { lerp, clamp } from '../utils/math.js';

export class CymaticsOverlay {
  constructor(options = {}) {
    this.canvas = null;
    this.ctx = null;
    this.enabled = true;
    
    this.config = {
      baseSize: 36,
      maxSize: 72,
      lineWidth: 0.8,
      rotationSpeed: 0.00022,
      morphSpeed: 0.001,
      breathSpeed: 0.003,
      opacity: 0.46,
      positionMode: 'bottom',
      ...options
    };
    
    // State
    this.currentFrequency = 0;
    this.targetFrequency = 0;
    this.currentAmplitude = 0;
    this.targetAmplitude = 0;
    this.rotation = 0;
    this.morphPhase = 0;
    this.breathPhase = 0;
    this.currentRegion = null;
    this.currentColor = '#00ff99';
    
    // Set initial position based on configured mode
    if (this.config.positionMode === 'center') {
      this.position = { x: 0.5, y: 0.5 };
    } else if (this.config.positionMode === 'region') {
      // Start at heart region center (middle of body) for a natural initial position
      this.position = { x: 0.5, y: 0.52 };
    } else {
      this.position = { x: 0.5, y: 0.75 };
    }
    
    // Region positions if following
    this.regionPositions = {
      root: { y: 0.85, x: 0.5 },
      sacral: { y: 0.78, x: 0.5 },
      solar: { y: 0.68, x: 0.5 },
      heart: { y: 0.52, x: 0.5 },
      throat: { y: 0.38, x: 0.5 },
      thirdEye: { y: 0.25, x: 0.5 },
      crown: { y: 0.12, x: 0.5 }
    };
  }
  
  /**
   * Initialize the cymatics canvas
   */
  init(containerSelector = '.body-container') {
    const container = document.querySelector(containerSelector);
    if (!container) {
      console.error('CymaticsOverlay: Container not found');
      return false;
    }
    
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cymatics-overlay-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    container.appendChild(this.canvas);
    
    this.ctx = this.canvas.getContext('2d');
    this.unwatch = watchCanvas(this);
    return true;
  }
  
  resize() { resizeCanvas(this); }
  
  /**
   * Update cymatics based on audio data
   */
  update(frequency, amplitude, regionName, deltaTime = 16.67) {
    if (!this.enabled) return;
    
    // Smooth transitions
    this.targetFrequency = frequency || 0;
    this.targetAmplitude = this.targetFrequency > 0 ? amplitude || 0 : 0;
    
    const frames = Math.max(0, deltaTime) * .06;
    this.currentFrequency = lerp(this.currentFrequency, this.targetFrequency, 1 - .92 ** frames);
    this.currentAmplitude = lerp(this.currentAmplitude, this.targetAmplitude, 1 - .88 ** frames);
    
    // Animation phases
    if (!motionPreference?.matches) {
      this.rotation += this.config.rotationSpeed * deltaTime;
      this.morphPhase += this.config.morphSpeed * deltaTime;
      this.breathPhase += this.config.breathSpeed * deltaTime;
    }
    
    // Update region and color
    if (regionName && FREQUENCY_REGIONS[regionName]) {
      const firstNote = this.currentRegion === null;
      this.currentRegion = regionName;
      this.currentColor = FREQUENCY_REGIONS[regionName].glowHex || '#00ff99';
      
      // Update position if following region
      if (this.config.positionMode === 'region') {
        const targetPos = this.regionPositions[regionName];
        if (targetPos) {
          const follow = firstNote || motionPreference?.matches ? 1 : 1 - .90 ** frames;
          this.position.x = lerp(this.position.x, targetPos.x, follow);
          this.position.y = lerp(this.position.y, targetPos.y, follow);
        }
      }
    }
  }
  
  /**
   * Render the cymatics pattern
   */
  render() {
    if (!this.ctx || !this.enabled) return;
    
    const visible = this.currentAmplitude >= .08 && this.currentFrequency >= 30;
    if (this.hasInk) this.ctx.clearRect(0, 0, this.width, this.height);
    this.hasInk = visible;
    if (!visible) return;
    
    const cx = this.position.x * this.width;
    const cy = this.position.y * this.height;
    const radius = this.patternRadius(cx, cy);
    if (radius < 4) return;

    const pitch = clamp((this.currentFrequency - 30) / 1170, 0, 1);
    const petals = 4 + Math.floor(8 * pitch);
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rotation);
    ctx.lineWidth = this.config.lineWidth;
    ctx.globalAlpha = this.config.opacity * this.currentAmplitude;
    ctx.strokeStyle = this.currentColor;
    this.drawFlower(radius, petals);
    ctx.rotate(Math.PI / petals);
    ctx.globalAlpha *= .75;
    ctx.strokeStyle = '#fff6db';
    this.drawFlower(radius * .72, petals);
    ctx.restore();
  }

  patternRadius(x, y) {
    // Scale to the projected body, especially when zoomed out. A compact
    // pattern at the head avoids stray loops beside the ears and shoulders.
    const span = Math.abs(this.regionPositions.root.y - this.regionPositions.crown.y) * this.height;
    const head = ['throat', 'thirdEye', 'crown'].includes(this.currentRegion);
    const limit = this.config.positionMode === 'region' ? span * (head ? .075 : .14) : this.height * .16;
    const breath = 1 + Math.sin(this.breathPhase) * .06 * this.currentAmplitude;
    const desired = lerp(this.config.baseSize, this.config.maxSize, this.currentAmplitude) * breath;
    return Math.max(0, Math.min(limit, desired, x - 2, this.width - x - 2, y - 2, this.height - y - 2));
  }

  drawFlower(radius, petals) {
    const points = petals * 16;
    const core = .58 + Math.sin(this.morphPhase) * .06;
    this.ctx.beginPath();
    for (let i = 0; i < points; i++) {
      const angle = i * 2 * Math.PI / points;
      const r = radius * (core + (1 - core) * Math.cos(angle * petals));
      this.ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    this.ctx.closePath();
    this.ctx.stroke();
  }

  /**
   * Set position mode
   */
  setPositionMode(mode) {
    this.config.positionMode = mode;
    
    switch (mode) {
      case 'center':
        this.position = { x: 0.5, y: 0.5 };
        break;
      case 'bottom':
        this.position = { x: 0.5, y: 0.75 };
        break;
      // 'region' mode updates position dynamically
    }
  }
  
  /**
   * Set size
   */
  setSize(baseSize, maxSize) {
    this.config.baseSize = baseSize;
    this.config.maxSize = maxSize || baseSize * 1.5;
  }
  
  /**
   * Clear immediately (on stop)
   */
  reset() {
    this.currentRegion = null;
    this.hasInk = false;
    this.currentAmplitude = 0;
    this.targetAmplitude = 0;
    this.currentFrequency = 0;
    this.targetFrequency = 0;
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
  }
  
  /**
   * Enable/disable
   */
  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) this.reset();
  }
  
  destroy() {
    this.unwatch?.();
    if (this.canvas && this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }
    this.canvas = null;
    this.ctx = null;
  }
}
