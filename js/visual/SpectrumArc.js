/**
 * Resonance Body Map - Spectrum Arc
 * Frequency spectrum analyzer following body silhouette as an aura
 */

import { FREQUENCY_REGIONS, AUDIO_CONFIG } from '../config.js';
import { motionPreference } from './Effects.js';

const names = Object.keys(FREQUENCY_REGIONS);
const frequencies = [AUDIO_CONFIG.minFrequency,
  ...Object.values(FREQUENCY_REGIONS).map(region => region.center), AUDIO_CONFIG.maxFrequency];
const belowRoot = .08, aboveCrown = .055;
// Relative half-widths measured along the upper body, from pelvis to crown.
const widths = [.37, .36, .34, .39, .24, .16, .10];

export class SpectrumArc {
  /**
   * Create spectrum arc visualization
   * @param {string} containerSelector - CSS selector for container element
   * @param {Object} audioAnalyzer - AudioAnalyzer instance for accessing frequency data
   */
  constructor(containerSelector, audioAnalyzer) {
    // Initialize all properties first to prevent broken state (#25)
    this.audioAnalyzer = audioAnalyzer;
    this.regions = FREQUENCY_REGIONS;
    this.audioConfig = AUDIO_CONFIG;
    this.numBands = 64;
    this.smoothedData = new Array(this.numBands).fill(0);
    this.smoothingFactor = 0.85;
    this.baseThickness = 1.65;
    this.regionXPositions = {};
    this.stops = [];
    this.svg = null;
    this.rightPath = null;
    this.leftPath = null;
    this.regionYPositions = {};
    
    this.container = document.querySelector(containerSelector);
    if (!this.container) {
      console.error(`SpectrumArc: Container not found: ${containerSelector}`);
      return;
    }
    
    // Create SVG element
    this.svg = this.createSVG();
    
    // Create paths
    this.createPaths();
    
    // Cache region Y positions
    this.cacheRegionPositions();
    
    // Listen for resize to invalidate cached positions (#22)
    this._resizeHandler = () => this.clearCache();
    window.addEventListener('resize', this._resizeHandler);
  }
  
  /**
   * Create and append SVG element
   * @returns {SVGElement} The created SVG element
   */
  createSVG() {
    let svg = document.getElementById('spectrum-arc');
    
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('id', 'spectrum-arc');
      svg.setAttribute('class', 'overlay-svg');
      this.container.appendChild(svg);
    }
    
    return svg;
  }
  
  /**
   * Cache region Y positions for arc path generation
   */
  cacheRegionPositions() {
    const containerRect = this.container.getBoundingClientRect();
    for (const regionName of names) {
      const regionConfig = this.regions[regionName];
      const element = document.getElementById(regionConfig.energyElement);
      
      if (element) {
        const elementRect = element.getBoundingClientRect();
        this.regionXPositions[regionName] = elementRect.left + elementRect.width / 2 - containerRect.left;
        const centerY = elementRect.top + elementRect.height / 2 - containerRect.top;
        this.regionYPositions[regionName] = centerY;
      }
    }
  }
  
  /**
   * Get arc points for the body silhouette
   * @returns {Array} Array of {x, y} points
   */
  getArcPoints() {
    const right = [], left = [];
    const y = this.regionYPositions;
    if (!names.every(name => Number.isFinite(y[name]))) return { right, left };
    const span = y.root - y.crown;
    if (!(span > 0)) return { right, left };
    // Leave room for the label leaders on either side of the SVG silhouette.
    const inset = this.container?.classList.contains('is-3d') ? 1 : .75;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const x = this.regionXPositions[name] ?? this.container.offsetWidth / 2;
      const halfWidth = span * widths[i] * inset;
      right.push({ x: x + halfWidth, y: y[name], region: name });
      left.push({ x: x - halfWidth, y: y[name], region: name });
      // Match the projected anchors even when the head is foreshortened.
      const offset = ((y.root - y[name]) / span + belowRoot) / (1 + belowRoot + aboveCrown);
      const stop = this.stops[i];
      if (stop && stop.getAttribute('offset') !== String(offset)) stop.setAttribute('offset', offset);
    }
    return { right, left };
  }
  
  /**
   * Create path elements for the arcs
   */
  createPaths() {
    // Clear any existing children (prevents duplicate defs on reconstruction)
    while (this.svg.firstChild) {
      this.svg.removeChild(this.svg.firstChild);
    }

    // Create gradient
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const gradient = this.createGradient();
    this.gradient = gradient;
    defs.appendChild(gradient);
    this.svg.appendChild(defs);
    
    // Right path
    this.rightPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    this.rightPath.setAttribute('class', 'spectrum-arc-path');
    this.rightPath.setAttribute('stroke', 'url(#spectrum-gradient)');
    this.rightPath.setAttribute('stroke-width', this.baseThickness);
    this.rightPath.setAttribute('fill', 'none');
    this.svg.appendChild(this.rightPath);
    
    // Left path
    this.leftPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    this.leftPath.setAttribute('class', 'spectrum-arc-path');
    this.leftPath.setAttribute('stroke', 'url(#spectrum-gradient)');
    this.leftPath.setAttribute('stroke-width', this.baseThickness);
    this.leftPath.setAttribute('fill', 'none');
    this.svg.appendChild(this.leftPath);
  }
  
  /**
   * Create gradient for the spectrum arc
   * @returns {SVGLinearGradientElement} Gradient element
   */
  createGradient() {
    const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    gradient.setAttribute('id', 'spectrum-gradient');
    gradient.setAttribute('x1', '0%');
    gradient.setAttribute('y1', '100%');
    gradient.setAttribute('x2', '0%');
    gradient.setAttribute('y2', '0%');
    
    this.stops = names.map((name, i) => {
      const stop = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
      stop.setAttribute('offset', i / (names.length - 1));
      stop.style.setProperty('stop-color', `var(--color-${name.toLowerCase()}-glow, ${this.regions[name].glowHex})`);
      gradient.appendChild(stop);
      return stop;
    });
    return gradient;
  }
  
  /**
   * Interpolate position along arc path
   * @param {Array} points - Array of {x, y} points
   * @param {number} t - Position along path (0-1)
   * @returns {Object} {x, y} position
   */
  interpolateArcPosition(points, t) {
    const totalSegments = points.length - 1;
    const segment = Math.floor(t * totalSegments);
    const segmentT = (t * totalSegments) - segment;
    
    if (segment >= totalSegments) {
      return points[points.length - 1];
    }
    
    const p1 = points[segment];
    const p2 = points[segment + 1];
    const blend = segmentT * segmentT * (3 - 2 * segmentT);
    
    return {
      x: p1.x + (p2.x - p1.x) * blend,
      y: p1.y + (p2.y - p1.y) * segmentT
    };
  }
  
  /**
   * Update spectrum arc visualization
   * @param {Object} audioData - Audio analysis data
   */
  update(audioData) {
    if (!this.container || !this.svg) return; // Guard if constructor failed
    if (!audioData || !audioData.isActive || !this.audioAnalyzer) {
      this.fadeOut();
      return;
    }
    
    // Lazily re-cache positions if they were empty at construction time
    if (Object.keys(this.regionYPositions).length === 0) {
      this.cacheRegionPositions();
    }
    
    // Get frequency range data
    const frequencyData = this.audioAnalyzer.getFrequencyRange(
      this.audioConfig.minFrequency,
      this.audioConfig.maxFrequency
    );
    
    if (!frequencyData || frequencyData.length === 0) {
      this.fadeOut();
      return;
    }
    
    const bands = this.downsampleFrequencyData(frequencyData);
    const now = performance.now();
    const frames = this.lastUpdate == null ? 1 : Math.min(6, (now - this.lastUpdate) * .06);
    this.lastUpdate = now;
    const retain = this.smoothingFactor ** frames;
    let peak = 0;
    for (let i = 0; i < this.numBands; i++) {
      this.smoothedData[i] = this.smoothedData[i] * retain + bands[i] * (1 - retain);
      peak = Math.max(peak, this.smoothedData[i]);
    }
    this.updatePaths(now);
    this.svg.style.opacity = Math.min(peak * .68, .58);
  }

  // Bins from getFrequencyRange arrive in ascending order. Pool every bin
  // once so a narrow overtone between two display samples cannot disappear.
  // Region centre frequencies map directly to their projected body anchors.
  downsampleFrequencyData(frequencyData) {
    const bands = new Array(this.numBands).fill(0);
    let segment = 0;
    for (const { frequency, amplitude } of frequencyData) {
      if (!(amplitude > 0) || frequency < this.audioConfig.minFrequency ||
          frequency > this.audioConfig.maxFrequency) continue;
      while (segment < frequencies.length - 2 && frequency > frequencies[segment + 1]) segment++;
      const t = (frequency - frequencies[segment]) / (frequencies[segment + 1] - frequencies[segment]);
      const position = (segment + t) / (frequencies.length - 1);
      const band = Math.round(position * (this.numBands - 1));
      bands[band] = Math.max(bands[band], amplitude);
    }
    return bands;
  }

  updatePaths(now) {
    const { right, left } = this.getArcPoints();
    if (!right.length) return;
    const spatial = this.container.classList.contains('is-3d');
    if (this.spatial !== spatial) {
      this.spatial = spatial;
      this.gradient.setAttribute('gradientUnits', spatial ? 'userSpaceOnUse' : 'objectBoundingBox');
      this.gradient.setAttribute('x1', '0');
      this.gradient.setAttribute('x2', '0');
      if (!spatial) {
        this.gradient.setAttribute('y1', '100%');
        this.gradient.setAttribute('y2', '0%');
      }
    }
    if (spatial) {
      // Keep the colours aligned to the actual body, even when just one
      // frequency lights up a narrow part of the display.
      const span = right[0].y - right.at(-1).y;
      this.gradient.setAttribute('y1', right[0].y + belowRoot * span);
      this.gradient.setAttribute('y2', right.at(-1).y - aboveCrown * span);
      const phase = motionPreference?.matches ? 0 : now * .0024;
      const paths = this.spectrumWaves(right, left, this.container.clientWidth, phase);
      this.rightPath.setAttribute('d', paths.right);
      this.leftPath.setAttribute('d', paths.left);
    } else {
      this.rightPath.setAttribute('d', this.buildPathData(right, 1));
      this.leftPath.setAttribute('d', this.buildPathData(left, -1));
    }
  }

  // In 3D a fixed outline looks like a second, front-facing body in profile.
  // Emit a pair of tapered waves only at measured peaks. The vertical axis
  // is pitch, the length is level, and the two sides share the same data.
  spectrumWaves(right, left, width, phase = 0) {
    const span = right[0].y - right.at(-1).y;
    const points = right.map((p, i) => ({ x: (p.x + left[i].x) / 2, y: p.y }));
    points.unshift({ x: points[0].x, y: points[0].y + span * belowRoot });
    points.push({ x: points.at(-1).x, y: points.at(-1).y - span * aboveCrown });
    const round = x => Math.round(10 * x) / 10;
    let a = '', b = '';
    for (let i = 0; i < this.numBands; i++) {
      const level = this.smoothedData[i];
      if (level < .035) continue;
      const { x, y } = this.interpolateArcPosition(points, i / (this.numBands - 1));
      const reach = Math.min(width - x, x, span * 1.15) - 5;
      const gap = Math.min(reach * .4, span * .32);
      const length = (reach - gap) * Math.pow(level, .72);
      if (length < 2 || y <= 0) continue;
      const lift = Math.min(span * .14, length * .53, Math.max(0, y - 2));
      const bend = .4 * Math.sin(phase - i * .24);
      const curve = (side, scale) => {
        const u = gap * (.85 + .15 * scale);
        const v = length * (.5 + .5 * scale);
        const h = lift * scale;
        return 'M' + round(x + side * u) + ' ' + round(y)
          + 'c' + round(side * v * .48) + ' ' + round(h * (.9 + bend)) + ' '
          + round(side * v * .55) + ' ' + round(h * (-.9 + bend)) + ' '
          + round(side * v) + ' ' + round(-h * .18);
      };
      const count = level > .38 ? 4 : level > .18 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const scale = 1 - k * .27;
        a += curve(1, scale);
        b += curve(-1, scale);
      }
    }
    return { right: a, left: b };
  }

  // Draw the actual spectrum along the contour, with quadratic joins to
  // preserve a continuous trace through the changing frequency bands.
  buildPathData(points, direction = 1) {
    if (points.length < 2) return '';
    // Include both ends of the audible range. Otherwise every note above
    // the Crown centre (1047 Hz) would collapse into a single display bin.
    const root = points[0], crown = points.at(-1);
    const span = root.y - crown.y;
    const anchors = [
      { x: root.x - direction * span * .035, y: root.y + span * belowRoot },
      ...points,
      { x: crown.x - direction * span * .055, y: crown.y - span * aboveCrown },
    ];
    const extent = Math.min(32, span * .09);
    const round = value => Math.round(value * 10) / 10;
    let d = '', prev;
    for (let i = 0; i < this.numBands; i++) {
      const point = this.interpolateArcPosition(anchors, i / (this.numBands - 1));
      const x = round(point.x + extent * this.smoothedData[i] * direction);
      const y = round(point.y);
      if (!prev) d = `M${x} ${y}`;
      else d += ` Q${prev.x} ${prev.y} ${round((x + prev.x) / 2)} ${round((y + prev.y) / 2)}`;
      prev = { x, y };
    }
    return d + ` L${prev.x} ${prev.y}`;
  }

  fadeOut() {
    if (this.svg) {
      this.svg.style.opacity = '0';
    }
  }
  
  /**
   * Clear all data and fade out
   */
  clear() {
    this.smoothedData.fill(0);
    this.lastUpdate = null;
    this.fadeOut();
  }
  
  /**
   * Clear cached positions (call on resize)
   */
  clearCache() {
    this.regionXPositions = {};
    this.regionYPositions = {};
    this.cacheRegionPositions();
  }
  
  /**
   * Destroy and clean up
   */
  destroy() {
    this.clear();
    
    // Remove resize listener (#22)
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
    
    if (this.svg && this.svg.parentNode) {
      this.svg.parentNode.removeChild(this.svg);
    }
    
    this.smoothedData = [];
    this.regionYPositions = {};
  }
}
