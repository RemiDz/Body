/**
 * Resonance Body Map - Harmonic Lines
 * Visualizes energy flow from fundamental region to overtone regions
 */

import { FREQUENCY_REGIONS } from '../config.js';

export class HarmonicLines {
  /**
   * Create harmonic lines visualization
   * @param {string} containerSelector - CSS selector for container element
   */
  constructor(containerSelector) {
    // Initialize all properties first to prevent broken state (#23)
    this.regions = FREQUENCY_REGIONS;
    this.regionOrder = ['root', 'sacral', 'solar', 'heart', 'throat', 'thirdEye', 'crown'];
    this.regionYCache = {};
    this.lines = new Map();
    this.svg = null;
    this.defs = null;
    this.pathsGroup = null;
    
    this.container = document.querySelector(containerSelector);
    if (!this.container) {
      console.error(`HarmonicLines: Container not found: ${containerSelector}`);
      return;
    }
    
    // Create SVG element
    this.svg = this.createSVG();
    
    // Create defs for gradients
    this.defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    this.svg.appendChild(this.defs);
    
    // Container for paths
    this.pathsGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    this.svg.appendChild(this.pathsGroup);
  }
  
  /**
   * Create and append SVG element
   * @returns {SVGElement} The created SVG element
   */
  createSVG() {
    // Check if SVG already exists
    let svg = document.getElementById('harmonic-lines');
    
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('id', 'harmonic-lines');
      svg.setAttribute('class', 'overlay-svg');
      this.container.appendChild(svg);
    }
    
    return svg;
  }
  
  /**
   * Update harmonic lines visualization
   * @param {Object} harmonicContributions - Harmonic contribution values per region
   * @param {Object} intensities - Intensity values per region
   * @param {Object} glowStates - Glow state data from GlowEngine
   * @param {string} [detectedRegion] - Region containing the measured fundamental
   */
  update(harmonicContributions, intensities, glowStates, detectedRegion) {
    if (!this.container || !this.pathsGroup) return;
    // A previous bass note may still be fading. The current measured pitch
    // provides the correct anchor even while that lower region is brighter.
    const source = detectedRegion ?? this.findFundamental(intensities);
    if (!source) return this.clear();
    const fundamentalIndex = this.regionOrder.indexOf(source);
    for (const [target, pair] of this.lines) {
      if (pair.source !== source || !(harmonicContributions[target] > .1)) {
        pair.right.remove();
        pair.left.remove();
        pair.gradient.remove();
        this.lines.delete(target);
      }
    }
    for (let i = fundamentalIndex + 1; i < this.regionOrder.length; i++) {
      const target = this.regionOrder[i];
      const contribution = harmonicContributions[target];
      if (contribution > .1) this.drawLinePair(source, target, contribution, glowStates);
    }
  }
  
  /**
   * Find the fundamental region (lowest active region)
   * @param {Object} intensities - Region intensity values
   * @returns {string|null} Region name or null if none found
   */
  findFundamental(intensities) {
    for (const regionName of this.regionOrder) {
      const intensity = intensities[regionName] || 0;
      if (intensity > 0.2) {
        return regionName;
      }
    }
    return null;
  }
  
  /**
   * Draw a pair of mirrored curved lines between two regions
   * @param {string} sourceRegion - Source region name
   * @param {string} targetRegion - Target region name
   * @param {number} contribution - Harmonic contribution strength (0-1)
   * @param {Object} glowStates - Glow states for color information
   */
  drawLinePair(sourceRegion, targetRegion, contribution, glowStates) {
    const sourceY = this.getRegionY(sourceRegion);
    const targetY = this.getRegionY(targetRegion);
    
    if (sourceY === null || targetY === null) {
      return; // Can't draw if positions not available
    }
    
    const x = this.regionXCache;
    const sourceX = x?.[sourceRegion] ?? this.container.offsetWidth / 2;
    const targetX = x?.[targetRegion] ?? this.container.offsetWidth / 2;
    const midX = (sourceX + targetX) / 2;
    const midY = (sourceY + targetY) / 2;
    const bow = Math.min(42, Math.max(12, Math.abs(targetY - sourceY) * .35));

    let pair = this.lines.get(targetRegion);
    if (!pair) {
      const id = this.createGradient(sourceRegion, targetRegion, glowStates);
      const path = offset => this.createPath(sourceX, sourceY, targetX, targetY,
        midX + offset, midY, contribution, id);
      pair = { source: sourceRegion, gradient: this.defs.querySelector('#' + id),
        right: path(bow), left: path(-bow) };
      this.pathsGroup.append(pair.right, pair.left);
      this.lines.set(targetRegion, pair);
    } else {
      const update = (path, offset) => {
        const d = `M ${sourceX} ${sourceY} Q ${midX + offset} ${midY} ${targetX} ${targetY}`;
        if (path.getAttribute('d') !== d) path.setAttribute('d', d);
        path.setAttribute('stroke-opacity', contribution * .7);
      };
      update(pair.right, bow);
      update(pair.left, -bow);
    }
  }
  
  /**
   * Create an SVG path element with quadratic Bezier curve
   * @param {number} startX - Start X coordinate
   * @param {number} startY - Start Y coordinate
   * @param {number} endX - End X coordinate
   * @param {number} endY - End Y coordinate
   * @param {number} controlX - Control point X coordinate
   * @param {number} controlY - Control point Y coordinate
   * @param {number} contribution - Line opacity multiplier
   * @param {string} gradientId - Gradient ID for stroke
   * @returns {SVGPathElement} The created path element
   */
  createPath(startX, startY, endX, endY, controlX, controlY, contribution, gradientId) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    
    // Build path data: M (move to start), Q (quadratic curve to end)
    const d = `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`;
    
    path.setAttribute('d', d);
    path.setAttribute('class', 'harmonic-line');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', `url(#${gradientId})`);
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-opacity', contribution * 0.7);
    path.setAttribute('stroke-linecap', 'round');
    
    return path;
  }
  
  /**
   * Create a linear gradient for a line
   * @param {string} sourceRegion - Source region name
   * @param {string} targetRegion - Target region name
   * @param {Object} glowStates - Glow states for color information
   * @returns {string} Gradient ID
   */
  createGradient(sourceRegion, targetRegion, glowStates) {
    const gradientId = `gradient-${sourceRegion}-${targetRegion}`;
    
    // Check if gradient already exists
    const existing = this.defs.querySelector(`#${gradientId}`);
    if (existing) {
      return gradientId;
    }
    
    const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    gradient.setAttribute('id', gradientId);
    gradient.setAttribute('x1', '0%');
    gradient.setAttribute('y1', '100%');
    gradient.setAttribute('x2', '0%');
    gradient.setAttribute('y2', '0%');
    
    // Get colors from glow states or fall back to config
    const sourceColor = glowStates?.[sourceRegion]?.glowColor || this.regions[sourceRegion].glowHex;
    const targetColor = glowStates?.[targetRegion]?.glowColor || this.regions[targetRegion].glowHex;
    
    // Create gradient stops
    const stop1 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop1.setAttribute('offset', '0%');
    stop1.style.setProperty('stop-color', `var(--color-${sourceRegion.toLowerCase()}-glow, ${sourceColor})`);
    
    const stop2 = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop2.setAttribute('offset', '100%');
    stop2.style.setProperty('stop-color', `var(--color-${targetRegion.toLowerCase()}-glow, ${targetColor})`);
    
    gradient.appendChild(stop1);
    gradient.appendChild(stop2);
    this.defs.appendChild(gradient);
    
    return gradientId;
  }
  
  /**
   * Get the Y position of a region's center
   * @param {string} regionName - Name of the region
   * @returns {number|null} Y position or null if not found
   */
  getRegionY(regionName) {
    // Return cached value if available
    if (this.regionYCache[regionName] !== undefined) {
      return this.regionYCache[regionName];
    }
    
    // Get region config
    const regionConfig = this.regions[regionName];
    if (!regionConfig) {
      return null;
    }
    
    // Find the energy element
    const elementId = regionConfig.energyElement;
    const element = document.getElementById(elementId);
    
    if (!element) {
      console.warn(`HarmonicLines: Energy element not found: ${elementId}`);
      return null;
    }
    
    // Get bounding rectangles
    const elementRect = element.getBoundingClientRect();
    const containerRect = this.container.getBoundingClientRect();
    
    // Calculate center Y position relative to container
    const centerY = elementRect.top + elementRect.height / 2 - containerRect.top;
    
    // Cache the position
    this.regionYCache[regionName] = centerY;
    
    return centerY;
  }
  
  /**
   * Clear all path elements and gradients
   */
  clear() {
    if (!this.pathsGroup || !this.defs) return; // Guard if constructor failed
    this.lines.clear();
    // Remove all paths
    while (this.pathsGroup.firstChild) {
      this.pathsGroup.removeChild(this.pathsGroup.firstChild);
    }
    // Remove all gradients to prevent DOM leak
    while (this.defs.firstChild) {
      this.defs.removeChild(this.defs.firstChild);
    }
  }
  
  /**
   * Clear the position cache (call on resize)
   */
  clearCache() {
    this.regionYCache = {};
    this.regionXCache = {};
  }
  
  /**
   * Destroy and clean up
   */
  destroy() {
    this.clear();
    if (this.svg && this.svg.parentNode) {
      this.svg.parentNode.removeChild(this.svg);
    }
    this.regionYCache = {};
  }
}
