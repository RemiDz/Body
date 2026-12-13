/**
 * Resonance Body Map - Particle System
 * Manages particle effects emanating from active regions
 * Features: curved bezier paths, gravitation toward active regions, frequency pulsing
 */

import { VISUAL_CONFIG, FREQUENCY_REGIONS } from '../config.js';
import { randomRange, clamp } from '../utils/math.js';
import { motionPreference } from './Effects.js';

// Adjacent region mapping for gravitation
const ADJACENT_REGIONS = {
  root: ['sacral'],
  sacral: ['root', 'solar'],
  solar: ['sacral', 'heart'],
  heart: ['solar', 'throat'],
  throat: ['heart', 'thirdEye'],
  thirdEye: ['throat', 'crown'],
  crown: ['thirdEye']
};

export class ParticleSystem {
  constructor(containerElement, options = {}) {
    this.container = containerElement;
    this.config = { ...VISUAL_CONFIG, ...options };
    this.regions = FREQUENCY_REGIONS;
    
    // Particle pool for object reuse
    this.pool = [];
    this.activeParticles = [];
    this.maxParticles = this.config.maxParticles || 60;
    
    // Screen-space region centers cache (fixes SVG/viewBox coordinate mismatch)
    this.regionCenters = {};
    
    // Container offset cache for proper positioning
    this.containerOffset = { x: 0, y: 0 };
    
    // Pre-create particle elements
    this.initPool();
    
    // State
    this.isEnabled = true;
    this.lastSpawnTime = {};
    this.currentIntensities = {};
    this.dominantFrequency = 0;
    this.pulsePhase = 0;
    
    // Track burst timeouts for cleanup (#17)
    this._burstTimeouts = [];
    if (typeof ResizeObserver !== 'undefined') {
      // Existing trajectories are in the old canvas coordinate system.
      this.observer = new ResizeObserver(() => this.clear());
      this.observer.observe(this.container);
    }
    
    // Initialize spawn timers for each region
    for (const regionName of Object.keys(this.regions)) {
      this.lastSpawnTime[regionName] = 0;
      this.currentIntensities[regionName] = 0;
    }
  }
  
  /**
   * Create a single particle record with all required fields
   */
  createParticleRecord() {
    const particle = document.createElement('div');
    particle.className = 'particle';
    particle.style.display = 'none';
    this.container.appendChild(particle);

    return {
      element: particle,
      active: false,
      startTime: 0,
      lifetime: 0,
      startX: 0,
      startY: 0,
      endX: 0,
      endY: 0,
      controlX1: 0,
      controlY1: 0,
      controlX2: 0,
      controlY2: 0,
      useCurve: false,
      size: 4,
      baseSize: 4,
      color: '#ffffff',
      opacity: 0.8,
      regionName: '',
      gravitateToward: null,
      gravitateStrength: 0
    };
  }
  
  /**
   * Initialize particle pool with reusable DOM elements
   */
  initPool() {
    for (let i = 0; i < this.maxParticles; i++) {
      this.pool.push(this.createParticleRecord());
    }
  }
  
  /**
   * Update particle system
   * @param {Object} regionIntensities - Current region intensities
   * @param {Object} regionBounds - Bounding boxes for each region
   * @param {number} deltaTime - Time since last update in ms
   * @param {number} dominantFrequency - Current dominant frequency for pulsing
   */
  update(regionIntensities, regionBounds, deltaTime, dominantFrequency = 0) {
    if (!this.isEnabled) return;
    if (motionPreference?.matches) {
      if (this.activeParticles.length) this.clear();
      return;
    }
    if (!this.activeParticles.length && !dominantFrequency && !Object.keys(regionIntensities).length) return;
    
    const now = performance.now();
    
    // Store current intensities for gravitation calculations
    this.currentIntensities = { ...regionIntensities };
    this.dominantFrequency = dominantFrequency;
    
    // Update container offset for proper coordinate conversion
    const containerRect = this.container.getBoundingClientRect();
    this.containerOffset = { x: containerRect.left, y: containerRect.top };
    this.stageWidth = containerRect.width;
    this.stageHeight = containerRect.height;
    
    // Cache container-relative centers for all regions (fixes SVG/viewBox mismatch and horizontal mode)
    this.regionCenters = {};
    if (regionBounds) {
      for (const [name, b] of Object.entries(regionBounds)) {
        if (b && Number.isFinite(b.centerX) && Number.isFinite(b.centerY)) {
          // Convert screen coordinates to container-relative coordinates
          this.regionCenters[name] = { 
            x: b.centerX - this.containerOffset.x, 
            y: b.centerY - this.containerOffset.y 
          };
        }
      }
    }
    
    // Update pulse phase based on dominant frequency (creates rhythm)
    if (dominantFrequency > 0) {
      // Pulse rate scales with frequency (lower freq = slower pulse)
      const pulseRate = clamp(dominantFrequency / 200, 0.5, 4);
      this.pulsePhase += (deltaTime / 1000) * pulseRate * Math.PI * 2;
      if (this.pulsePhase > Math.PI * 2) this.pulsePhase -= Math.PI * 2;
    }
    
    // Potentially spawn new particles for active regions
    for (const [regionName, intensity] of Object.entries(regionIntensities)) {
      if (intensity >= this.config.particleSpawnThreshold) {
        this.maybeSpawnParticle(regionName, intensity, regionBounds, now, deltaTime);
      }
    }
    
    // Update active particles
    this.updateParticles(now, deltaTime);
  }
  
  /**
   * Maybe spawn a new particle for a region
   */
  maybeSpawnParticle(regionName, intensity, regionBounds, now, deltaTime = 1000 / 60) {
    if (motionPreference?.matches || this.activeParticles.length >= this.maxParticles) return;
    const bounds = regionBounds?.[regionName];
    if (!bounds) return;
    
    // Helper to get container-relative center for a region
    const getCenter = (r) => {
      const c = this.regionCenters?.[r];
      if (c) return c;
      const b = regionBounds?.[r];
      if (b) return { 
        x: b.centerX - this.containerOffset.x, 
        y: b.centerY - this.containerOffset.y 
      };
      return { 
        x: bounds.centerX - this.containerOffset.x, 
        y: bounds.centerY - this.containerOffset.y 
      };
    };
    
    // Check spawn probability
    // The configuration is a rate per 60 Hz frame. A 120 Hz display must not
    // double the number of particles emitted by the same sound.
    const spawnChance = intensity * this.config.particleSpawnRate * Math.max(0, deltaTime) * .06;
    if (Math.random() > spawnChance) return;
    
    // Get available particle from pool
    const particle = this.getFromPool();
    if (!particle) return; // Pool exhausted
    
    // Configure particle
    const config = this.regions[regionName];
    
    // Random position within region bounds - convert to container-relative coordinates
    const containerRelativeCenterX = bounds.centerX - this.containerOffset.x;
    const containerRelativeCenterY = bounds.centerY - this.containerOffset.y;
    const startX = containerRelativeCenterX + (Math.random() - 0.5) * bounds.width * 0.8;
    const startY = containerRelativeCenterY + (Math.random() - 0.5) * bounds.height * 0.8;
    
    // Random size
    const size = randomRange(this.config.particleSize[0], this.config.particleSize[1]);
    const lifetime = randomRange(this.config.particleLifetime[0], this.config.particleLifetime[1]);
    
    // Determine movement type based on context
    const useCurvedPath = Math.random() < 0.6; // 60% chance of curved path
    
    let endX, endY, controlX1, controlY1, controlX2, controlY2;
    let gravitateToward = null;
    let gravitateStrength = 0;
    
    if (useCurvedPath) {
      // Curved path along energy channels
      // Find adjacent active regions to potentially curve toward
      const adjacentRegions = ADJACENT_REGIONS[regionName] || [];
      const activeAdjacent = adjacentRegions.filter(r => 
        this.currentIntensities[r] > 0.2
      );
      
      if (activeAdjacent.length > 0 && Math.random() < 0.5) {
        // Curve toward an adjacent active region
        const targetRegion = activeAdjacent[Math.floor(Math.random() * activeAdjacent.length)];
        const targetCenter = getCenter(targetRegion);
        
        gravitateToward = targetRegion;
        gravitateStrength = this.currentIntensities[targetRegion] * 0.5;
        
        // End point curves toward target chakra
        endX = startX + (targetCenter.x - startX) * 0.6 + randomRange(-15, 15);
        endY = startY + (targetCenter.y - startY) * 0.7;
        
        // Control points create S-curve along spine
        controlX1 = startX + randomRange(-20, 20);
        controlY1 = startY + (endY - startY) * 0.3;
        controlX2 = endX + randomRange(-15, 15);
        controlY2 = startY + (endY - startY) * 0.7;
      } else {
        // Spiral/wave path upward along spine
        const spiralDirection = Math.random() < 0.5 ? 1 : -1;
        const spiralAmplitude = randomRange(15, 35);
        const rise = randomRange(this.config.particleSpeed[0], this.config.particleSpeed[1]);
        
        endX = startX + spiralDirection * spiralAmplitude * 0.5;
        endY = startY - rise * (lifetime / 1000);
        
        // Create wave-like control points
        controlX1 = startX + spiralDirection * spiralAmplitude;
        controlY1 = startY + (endY - startY) * 0.33;
        controlX2 = startX - spiralDirection * spiralAmplitude * 0.5;
        controlY2 = startY + (endY - startY) * 0.66;
      }
    } else {
      // Simple rising with drift (original behavior)
      const drift = randomRange(-this.config.particleDrift, this.config.particleDrift);
      const rise = randomRange(this.config.particleSpeed[0], this.config.particleSpeed[1]);
      
      endX = startX + drift;
      endY = startY - rise * (lifetime / 1000);
      
      // Simple quadratic curve
      controlX1 = (startX + endX) / 2 + randomRange(-10, 10);
      controlY1 = (startY + endY) / 2;
      controlX2 = controlX1;
      controlY2 = controlY1;
    }
    
    // Set particle properties
    particle.active = true;
    particle.startTime = now;
    particle.lifetime = lifetime;
    particle.startX = startX;
    particle.startY = startY;
    particle.endX = endX;
    particle.endY = endY;
    particle.controlX1 = controlX1;
    particle.controlY1 = controlY1;
    particle.controlX2 = controlX2;
    particle.controlY2 = controlY2;
    particle.useCurve = useCurvedPath;
    particle.size = size;
    particle.baseSize = size;
    particle.color = config.glowHex;
    particle.opacity = clamp(intensity, 0.4, 0.9);
    particle.regionName = regionName;
    particle.gravitateToward = gravitateToward;
    particle.gravitateStrength = gravitateStrength;
    
    // Style the element
    const el = particle.element;
    el.style.display = 'block';
    el.style.left = el.style.top = '0';
    el.style.transform = `translate(${startX}px, ${startY}px) translate(-50%, -50%)`;
    el.style.width = size + 'px';
    el.style.height = size + 'px';
    el.style.backgroundColor = config.glowHex;
    el.style.boxShadow = `0 0 ${size * 2}px ${config.glowHex}, 0 0 ${size * 4}px ${config.colorHex}`;
    el.style.opacity = particle.opacity;
    
    this.activeParticles.push(particle);
  }
  
  /**
   * Update all active particles
   */
  updateParticles(now, deltaTime) {
    // Calculate pulse factor based on frequency
    const pulseFactor = 1 + Math.sin(this.pulsePhase) * 0.3;
    
    for (let i = this.activeParticles.length - 1; i >= 0; i--) {
      const particle = this.activeParticles[i];
      const elapsed = now - particle.startTime;
      const progress = elapsed / particle.lifetime;
      
      if (progress >= 1) {
        // Return to pool
        this.returnToPool(particle);
        this.activeParticles.splice(i, 1);
        continue;
      }
      
      // Calculate position - use bezier curve for smooth paths
      let x, y;
      
      if (particle.useCurve) {
        // Cubic bezier interpolation
        const t = progress;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const mt3 = mt2 * mt;
        const t2 = t * t;
        const t3 = t2 * t;
        
        x = mt3 * particle.startX + 
            3 * mt2 * t * particle.controlX1 + 
            3 * mt * t2 * particle.controlX2 + 
            t3 * particle.endX;
        
        y = mt3 * particle.startY + 
            3 * mt2 * t * particle.controlY1 + 
            3 * mt * t2 * particle.controlY2 + 
            t3 * particle.endY;
      } else {
        // Simple linear interpolation
        x = particle.startX + (particle.endX - particle.startX) * progress;
        y = particle.startY + (particle.endY - particle.startY) * progress;
      }
      
      // Apply gravitation toward adjacent active regions
      if (particle.gravitateToward && deltaTime) {
        const targetRegion = particle.gravitateToward;
        const targetIntensity = this.currentIntensities[targetRegion] || 0;
        
        if (targetIntensity > 0.1) {
          const targetCenter = this.regionCenters?.[targetRegion];
          if (targetCenter) {
            const gravitateForce = particle.gravitateStrength * targetIntensity;
            
            // Gently pull toward target chakra center
            const dx = targetCenter.x - x;
            const dy = targetCenter.y - y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            
            if (distance > 5) {
              x += (dx / distance) * gravitateForce * 2;
              y += (dy / distance) * gravitateForce * 2;
            }
          }
        }
      }
      
      // Calculate opacity fade
      let opacity = particle.opacity;
      if (progress > 0.6) {
        // Start fading at 60% of lifetime
        opacity = particle.opacity * (1 - (progress - 0.6) / 0.4);
      }
      
      // A spark near the crown must disappear before its glow is clipped.
      const edge = Math.min(x, y, this.stageWidth - x, this.stageHeight - y);
      opacity *= clamp(edge / 22, 0, 1);

      // Apply frequency-based pulsing to size
      const baseSizeFactor = progress < 0.3 
        ? 1 
        : 1 - (progress - 0.3) / 0.7 * 0.5;
      
      // Pulse size with dominant frequency
      // Move, scale and fade the existing glow together. Rewriting layout and
      // rasterising a new shadow on every particle every frame is expensive.
      const el = particle.element;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${baseSizeFactor * pulseFactor})`;
      el.style.opacity = opacity;
    }
  }
  
  /**
   * Get an inactive particle from the pool
   */
  getFromPool() {
    for (const particle of this.pool) {
      if (!particle.active) {
        return particle;
      }
    }
    return null; // Pool exhausted
  }
  
  /**
   * Return a particle to the pool
   */
  returnToPool(particle) {
    particle.active = false;
    particle.element.style.display = 'none';
  }
  
  /**
   * Spawn a burst of particles from a region
   */
  spawnBurst(regionName, count, bounds) {
    if (!bounds) return;
    
    for (let i = 0; i < count; i++) {
      // Delay each particle slightly - track for cleanup (#17)
      const id = setTimeout(() => {
        // Remove from tracking array
        this._burstTimeouts = this._burstTimeouts.filter(t => t !== id);
        if (this.isEnabled) {
          this.maybeSpawnParticle(regionName, 1.0, { [regionName]: bounds }, performance.now());
        }
      }, i * 50);
      this._burstTimeouts.push(id);
    }
  }
  
  /**
   * Enable/disable particle system
   */
  setEnabled(enabled) {
    this.isEnabled = enabled;
    
    if (!enabled) {
      this.clear();
    }
  }
  
  /**
   * Clear all active particles
   */
  clear() {
    for (const id of this._burstTimeouts) clearTimeout(id);
    this._burstTimeouts = [];
    for (const particle of this.activeParticles) {
      this.returnToPool(particle);
    }
    this.activeParticles = [];
  }
  
  /**
   * Set max particles
   */
  setMaxParticles(max) {
    this.maxParticles = clamp(max, 10, 100);
    
    // Add more if needed
    while (this.pool.length < this.maxParticles) {
      this.pool.push(this.createParticleRecord());
    }
  }
  
  /**
   * Set spawn rate
   */
  setSpawnRate(rate) {
    this.config.particleSpawnRate = clamp(rate, 0.05, 1.0);
  }
  
  /**
   * Get active particle count
   */
  getActiveCount() {
    return this.activeParticles.length;
  }
  
  /**
   * Destroy and clean up
   */
  destroy() {
    this.observer?.disconnect();
    this.clear();
    
    for (const particle of this.pool) {
      if (particle.element.parentNode) {
        particle.element.parentNode.removeChild(particle.element);
      }
    }
    
    this.pool = [];
    this.activeParticles = [];
  }
}
