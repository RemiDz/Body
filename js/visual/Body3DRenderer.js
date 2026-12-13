import * as THREE from '../vendor/three/three.module.min.js';
import { FREQUENCY_REGIONS } from '../config.js';
import { LightTrail, bodyVertex, bodyFragment, floorVertex, floorFragment } from './BodyLight.js';

// Midpoints of the mesh's front and back cross-sections at each level.
export const BODY_POINTS = {
  root: [0, .94, .008], sacral: [0, 1.08, .016], solar: [0, 1.23, .015],
  heart: [0, 1.37, .006], throat: [0, 1.515, 0],
  thirdEye: [0, 1.696, .031], crown: [0, 1.764, .032],
};
const regionNames = Object.keys(BODY_POINTS);

export function decodeBodyGeometry(buffer) {
  if (buffer.byteLength < 16) throw new Error('Incomplete body model');
  const header = new Uint32Array(buffer, 0, 4);
  const [magic, version, count, indexCount] = header;
  if (magic !== 0x534f4e4f || version !== 1 || count < 3 || indexCount < 3 || indexCount % 3 ||
      buffer.byteLength !== 16 + count * 24 + indexCount * 4) throw new Error('Invalid body model');
  const model = {
    positions: new Float32Array(buffer, 16, count * 3),
    normals: new Float32Array(buffer, 16 + count * 12, count * 3),
    indices: new Uint32Array(buffer, 16 + count * 24, indexCount),
  };
  if (!model.positions.every(Number.isFinite) || !model.normals.every(Number.isFinite) ||
      !model.indices.every(i => i < count)) throw new Error('Invalid body model geometry');
  return model;
}

export function clampView(view) {
  return { yaw: Number.isFinite(view.yaw) ? view.yaw : 0,
    pitch: THREE.MathUtils.clamp(view.pitch || 0, -.42, .42),
    zoom: THREE.MathUtils.clamp(view.zoom || 1, .85, 1.6) };
}

export class Body3DRenderer {
  constructor(container, { onChange, onError } = {}) {
    this.container = container;
    this.onChange = onChange;
    this.onError = onError;
    this.active = false;
    this.destroyed = false;
    this.idle = true;
    this.view = { yaw: 0, pitch: 0, zoom: 1 };
    this.intensities = {};
    this.listeners = [];
    this.pointers = new Map();
    this.autoRotate = false;
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    // The Windows WebKit compositor can lose the presented WebGL layer
    // after a buffer resize even though readPixels still returns the model.
    // Keep that port's backing store stable across layout and capture.
    this.fixedSurface = navigator.vendor === 'Apple Computer, Inc.' && navigator.platform.startsWith('Win');
    this.abort = new AbortController();
  }

  async load() {
    let data;
    const timeout = setTimeout(() => this.abort.abort(), 8000);
    try {
      const response = await fetch(new URL('../../assets/body3d.bin', import.meta.url), { signal: this.abort.signal });
      if (!response.ok) throw new Error('The 3D body could not be loaded');
      data = decodeBodyGeometry(await response.arrayBuffer());
    } finally { clearTimeout(timeout); }
    if (this.destroyed) return false;
    const canvas = document.createElement('canvas');
    canvas.className = 'body-3d-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', '3D body. Drag or use arrow keys to turn. Plus and minus zoom. Home returns to the front.');
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.renderer.debug.onShaderError = () => { this.shaderFailed = true; };
    this.renderer.setClearColor(0x000000, 0);
    this.container.appendChild(canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, .1, 20);
    this.camera.position.set(0, .90, 3.45);
    this.camera.lookAt(0, .90, 0);
    this.body = new THREE.Group();
    this.body.position.y = .93;
    this.scene.add(this.body);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geometry.translate(0, -.90, 0);
    geometry.computeBoundingSphere();
    // Draw the nearest outer surface into depth first. The translucent colour pass
    // then cannot reveal the enclosed mouth/eye cavities through the face.
    const outerSurface = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: true, side: THREE.FrontSide,
    }));
    outerSurface.renderOrder = 0;
    this.body.add(outerSurface);
    this.trail = new LightTrail();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        energy: { value: new Float32Array(7) },
        colours: { value: regionNames.map(name => new THREE.Color(FREQUENCY_REGIONS[name].glowHex)) },
        centres: { value: Object.values(BODY_POINTS).map(p => new THREE.Vector3(p[0], p[1] - .90, p[2])) },
        lightMode: { value: 0 },
        motion: { value: 0 },
        seconds: { value: 0 },
        historyMap: { value: this.trail.texture },
      },
      vertexShader: bodyVertex, fragmentShader: bodyFragment,
      transparent: true, depthWrite: false, side: THREE.FrontSide,
    });
    const surface = new THREE.Mesh(geometry, this.material);
    surface.renderOrder = 1;
    this.body.add(surface);
    this.palette = [];
    this.projectedPoint = new THREE.Vector3();

    // Share the body's rotation so the contact plane always meets the soles.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(.96, .96), new THREE.ShaderMaterial({
      uniforms: this.material.uniforms, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, vertexShader: floorVertex, fragmentShader: floorFragment,
    }));
    floor.material.forceSinglePass = true;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -.90;
    this.body.add(floor);
    this.bindControls(canvas);
    this.resizeObserver = new ResizeObserver(() => {
      if (this.active) { this.resize(); this.draw(); this.onChange?.(); }
    });
    this.resizeObserver.observe(this.container);
    this.listen(this.motionQuery, 'change', () => {
      if (this.motionQuery.matches) this.autoRotate = false;
      this.onChange?.();
    });
    this.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.stopLoop();
      else if (this.active) { this.draw(); this.onChange?.(); this.startLoop(); }
    });
    this.listen(canvas, 'webglcontextlost', event => {
      event.preventDefault();
      this.stopLoop();
      this.onError?.(new Error('The 3D view paused. The 2D body is ready.'));
    });
    this.resize();
    this.draw();
    if (this.shaderFailed) throw new Error('The 3D body cannot be displayed on this device');
    return true;
  }

  listen(target, event, handler, options) {
    target.addEventListener(event, handler, options);
    this.listeners.push(() => target.removeEventListener(event, handler, options));
  }

  bindControls(canvas) {
    this.listen(canvas, 'pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
      if (this.autoRotate) { this.autoRotate = false; this.onChange?.(); }
    });
    this.listen(canvas, 'pointermove', e => {
      const previous = this.pointers.get(e.pointerId);
      if (!previous) return;
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const before = Math.hypot(previous.x - other.x, previous.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (before > 10) this.view.zoom *= after / before;
      } else {
        this.view.yaw += (e.clientX - previous.x) * .009;
        this.view.pitch += (e.clientY - previous.y) * .004;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.view = clampView(this.view);
      this.draw();
      this.onChange?.();
    });
    const release = e => this.pointers.delete(e.pointerId);
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) this.listen(canvas, event, release);
    this.listen(canvas, 'wheel', e => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
      this.view.zoom *= Math.exp(-pixels * .001);
      this.view = clampView(this.view); this.draw(); this.onChange?.();
    }, { passive: false });
    this.listen(canvas, 'keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Home') { e.preventDefault(); this.resetView(); return; }
      else if (e.key === 'ArrowLeft') this.view.yaw -= .12;
      else if (e.key === 'ArrowRight') this.view.yaw += .12;
      else if (e.key === 'ArrowUp') this.view.pitch -= .08;
      else if (e.key === 'ArrowDown') this.view.pitch += .08;
      else if (e.key === '+' || e.key === '=') this.view.zoom *= 1.1;
      else if (e.key === '-') this.view.zoom /= 1.1;
      else return;
      e.preventDefault(); this.autoRotate = false; this.view = clampView(this.view); this.draw(); this.onChange?.();
    });
  }

  resetView() {
    this.view = { yaw: 0, pitch: 0, zoom: 1 };
    this.autoRotate = false;
    this.draw(); this.onChange?.();
  }

  setBufferSize(width, height, ratio) {
    const canvas = this.renderer.domElement;
    if (canvas.width === Math.floor(width * ratio) && canvas.height === Math.floor(height * ratio)
        && this.renderer.getPixelRatio() === ratio) return;
    this.renderer.setDrawingBufferSize(width, height, ratio);
    // Three floors buffer dimensions but rounds the viewport. On fractional
    // grid tracks this can crop the right or top pixel and warns in Firefox.
    this.renderer.setViewport(0, 0, canvas.width / ratio, canvas.height / ratio);
  }

  resize() {
    if (!this.renderer || this.destroyed) return;
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    // Keep fine contours sharp on Retina devices without allocating an
    // unbounded multisampled framebuffer on very large displays.
    if (!this.fixedSurface || !this.surfaceReady) {
      // Allow room for the tall listening view when starting in the
      // shorter welcome layout. The camera always fits the actual stage.
      const w = this.fixedSurface ? Math.max(width, Math.min(820, window.innerWidth)) : width;
      const h = this.fixedSurface ? Math.max(height, window.innerHeight, w) : height;
      const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2_000_000 / (w * h)));
      this.setBufferSize(w, h, ratio);
      this.surfaceReady = true;
    }
    this.camera.aspect = width / height;
    // Fit the entire model on narrow phones as well as wide desktop layouts.
    this.camera.position.z = Math.max(3.59, 1.77 / this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  draw(time = performance.now(), force = true) {
    if (!this.renderer || this.destroyed || document.hidden) return;
    const uniforms = this.material.uniforms;
    const light = document.body.classList.contains('light-theme') ? 1 : 0;
    let dirty = force || uniforms.lightMode.value !== light;
    uniforms.lightMode.value = light;
    for (let i = 0; i < regionNames.length; i++) {
      const name = regionNames[i];
      const active = Math.max(0, Math.min(1, this.intensities[name] || 0));
      const energy = Math.fround(active);
      if (uniforms.energy.value[i] !== energy) {
        uniforms.energy.value[i] = energy;
        dirty = true;
      }
      const colour = FREQUENCY_REGIONS[name].glowHex;
      if (this.palette[i] !== colour) {
        this.palette[i] = colour;
        uniforms.colours.value[i].set(colour);
        dirty = true;
      }
    }
    const reduced = this.motionQuery.matches;
    const playing = this.trail.update(time, uniforms.energy.value, uniforms.colours.value, reduced);
    const motion = reduced ? 0 : 1;
    if (!dirty && !playing && uniforms.motion.value === motion && (reduced || !this.idle)) return;
    uniforms.motion.value = motion;
    uniforms.seconds.value = reduced ? 0 : (time * .001) % (2 * Math.PI * 100);
    this.body.rotation.set(this.view.pitch, this.view.yaw, 0);
    if (this.camera.zoom !== this.view.zoom) {
      this.camera.zoom = this.view.zoom;
      this.camera.updateProjectionMatrix();
    }
    this.renderer.render(this.scene, this.camera);
  }

  setActive(active) {
    this.active = active;
    this.pointers.clear();
    if (active) { this.resize(); this.draw(); this.startLoop(); }
    else { this.stopLoop(); this.autoRotate = false; this.trail.reset(); }
  }

  startLoop() {
    if (this.frame || document.hidden || this.destroyed) return;
    let previous = performance.now();
    let next = previous;
    const frame = time => {
      if (!this.active || this.destroyed || document.hidden) { this.frame = null; return; }
      if (time >= next - 0.5) {
        const rotating = this.autoRotate && !this.motionQuery.matches;
        const interval = 1000 / (this.idle && !rotating ? 15 : 30);
        // Carry the deadline forward so a fractional frame never turns a
        // nominal 30 fps sequence into an uneven 20–30 fps sequence.
        next = Math.max(next + interval, time + interval * .5);
        const dt = Math.max(0, Math.min((time - previous) / 1000, .1));
        if (rotating) this.view.yaw += dt * .16;
        previous = time;
        this.draw(time, rotating);
        if (rotating) this.onChange?.();
      }
      this.frame = requestAnimationFrame(frame);
    };
    this.frame = requestAnimationFrame(frame);
  }

  stopLoop() { if (this.frame) cancelAnimationFrame(this.frame); this.frame = null; }

  getRegionBounds(name) {
    if (!this.renderer || !BODY_POINTS[name]) return null;
    const p = this.projectedPoint.fromArray(BODY_POINTS[name]); p.y -= .90;
    p.applyMatrix4(this.body.matrixWorld).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const centerX = rect.left + (p.x + 1) * rect.width / 2;
    const centerY = rect.top + (1 - p.y) * rect.height / 2;
    const radius = Math.max(10, rect.height * .045 * this.view.zoom * 3.59 / this.camera.position.z);
    return { x: centerX - radius, y: centerY - radius, width: radius * 2, height: radius * 2, centerX, centerY };
  }

  // Screenshot copies synchronously. A one-frame export may be larger than
  // the live canvas, without paying its GPU memory cost for every frame.
  captureCanvas(pixelRatio = 0) {
    if (!this.renderer || this.destroyed) return;
    if (pixelRatio > 0 && !this.fixedSurface) {
      const { width, height } = this.container.getBoundingClientRect();
      const ratio = Math.min(pixelRatio, 4, Math.sqrt(4_000_000 / (width * height)),
        4096 / Math.max(width, height));
      if (width && height && ratio > this.renderer.getPixelRatio()) {
        this.setBufferSize(width, height, ratio);
        queueMicrotask(() => {
          if (!this.destroyed && this.active) { this.resize(); this.draw(); }
        });
      }
    }
    this.draw();
    return this.renderer.domElement;
  }

  destroy() {
    this.destroyed = true; this.abort.abort(); this.stopLoop();
    this.resizeObserver?.disconnect(); this.listeners.forEach(remove => remove()); this.listeners = [];
    const geometries = new Set(), materials = new Set();
    this.scene?.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      if (object.material) materials.add(object.material);
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    this.trail?.dispose();
    this.renderer?.dispose(); this.renderer?.domElement.remove();
  }
}
