import * as THREE from '../vendor/three/three.module.min.js';
import { FREQUENCY_REGIONS } from '../config.js';

export const BODY_POINTS = {
  root: [0, .94, .114], sacral: [0, 1.08, .121], solar: [0, 1.23, .128],
  heart: [0, 1.37, .113], throat: [0, 1.515, .068],
  thirdEye: [0, 1.696, .142], crown: [0, 1.807, .025],
};

export function decodeBodyGeometry(buffer) {
  if (buffer.byteLength < 16) throw new Error('Incomplete body model');
  const header = new Uint32Array(buffer, 0, 4);
  const [magic, version, count, indexCount] = header;
  if (magic !== 0x534f4e4f || version !== 1 || count < 3 || indexCount % 3 ||
      buffer.byteLength !== 16 + count * 24 + indexCount * 4) throw new Error('Invalid body model');
  return {
    positions: new Float32Array(buffer, 16, count * 3),
    normals: new Float32Array(buffer, 16 + count * 12, count * 3),
    indices: new Uint32Array(buffer, 16 + count * 24, indexCount),
  };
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setClearColor(0x000000, 0);
    this.container.appendChild(canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, .1, 20);
    this.camera.position.set(0, .90, 3.45);
    this.camera.lookAt(0, .90, 0);
    this.body = new THREE.Group();
    this.body.position.y = .90;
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
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        energy: { value: new Float32Array(7) },
        colours: { value: Object.values(FREQUENCY_REGIONS).map(r => new THREE.Color(r.glowHex)) },
        centres: { value: Object.values(BODY_POINTS).map(p => new THREE.Vector3(p[0], p[1] - .90, p[2])) },
        lightMode: { value: 0 },
      },
      vertexShader: `varying vec3 localPosition; varying vec3 viewNormal; varying vec3 viewDirection;
        void main() {
          localPosition = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          viewNormal = normalize(normalMatrix * normal);
          viewDirection = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }`,
      // A translucent contour surface avoids the shiny, skin-like mannequin appearance.
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      fragmentShader: `uniform float energy[7]; uniform vec3 colours[7]; uniform vec3 centres[7];
        uniform float lightMode;
        varying vec3 localPosition; varying vec3 viewNormal; varying vec3 viewDirection;
        float contour(float coordinate) {
          float width = max(fwidth(coordinate), 0.0001);
          float lineDistance = abs(fract(coordinate - 0.5) - 0.5) / width;
          return 1.0 - smoothstep(0.35, 1.15, lineDistance);
        }
        void main() {
          vec3 n = normalize(viewNormal);
          float facing = abs(dot(n, normalize(viewDirection)));
          float rim = pow(1.0 - facing, 1.7);
          float horizontal = contour(localPosition.y / 0.035);
          float vertical = contour(localPosition.x / 0.05) * 0.38;
          float grid = max(horizontal, vertical);
          vec3 base = mix(vec3(0.025, 0.15, 0.29), vec3(0.015, 0.10, 0.22), lightMode);
          vec3 edge = mix(vec3(0.18, 0.55, 0.82), vec3(0.025, 0.25, 0.43), lightMode);
          vec3 colour = base + edge * (0.62 * rim + 0.14 * grid);
          float alpha = 0.15 + 0.43 * rim + 0.085 * grid;
          for (int i = 0; i < 7; i++) {
            vec3 delta = localPosition - centres[i];
            float width = i < 4 ? 0.115 : 0.065;
            float glow = exp(-(delta.y * delta.y / (width * width) + delta.x * delta.x / 0.025));
            float activation = energy[i] * glow;
            colour += colours[i] * activation * (0.55 + 0.35 * rim);
            alpha += activation * 0.28;
          }
          gl_FragColor = vec4(colour, min(alpha + lightMode * 0.10, 0.88));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const surface = new THREE.Mesh(geometry, this.material);
    surface.renderOrder = 1;
    this.body.add(surface);
    const beadGeometry = new THREE.SphereGeometry(.009, 12, 8);
    this.beads = Object.entries(BODY_POINTS).map(([name, point]) => {
      const material = new THREE.MeshBasicMaterial({ color: FREQUENCY_REGIONS[name].glowHex,
        transparent: true, opacity: .45, depthTest: false });
      const bead = new THREE.Mesh(beadGeometry, material);
      bead.position.set(point[0], point[1] - .90, point[2]);
      bead.renderOrder = 2;
      this.body.add(bead);
      return bead;
    });
    // A fine horizon ring gives the body a spatial anchor without a solid floor.
    const orbitPoints = Array.from({ length: 129 }, (_, i) => {
      const a = i / 128 * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * .44, .015, Math.sin(a) * .33);
    });
    const orbitGeometry = new THREE.BufferGeometry().setFromPoints(orbitPoints);
    this.orbit = new THREE.Line(orbitGeometry, new THREE.LineBasicMaterial({
      color: 0x72969e, transparent: true, opacity: .30,
    }));
    this.scene.add(this.orbit);
    this.bindControls(canvas);
    this.resizeObserver = new ResizeObserver(() => { this.resize(); this.draw(); });
    this.resizeObserver.observe(this.container);
    this.listen(document, 'visibilitychange', () => {
      if (document.hidden) this.stopLoop();
      else if (this.active) this.startLoop();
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
      this.autoRotate = false;
      this.onChange?.();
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
    });
    const release = e => this.pointers.delete(e.pointerId);
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) this.listen(canvas, event, release);
    this.listen(canvas, 'wheel', e => {
      e.preventDefault();
      this.view.zoom *= Math.exp(-e.deltaY * .001);
      this.view = clampView(this.view); this.draw();
    }, { passive: false });
    this.listen(canvas, 'keydown', e => {
      if (e.key === 'Home') this.resetView();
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

  resize() {
    if (!this.renderer || this.destroyed) return;
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Fit the entire model on narrow phones as well as wide desktop layouts.
    this.camera.position.z = Math.max(3.45, 1.7 / this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }

  draw(time = performance.now()) {
    if (!this.renderer || this.destroyed || document.hidden) return;
    this.body.rotation.set(this.view.pitch, this.view.yaw, 0);
    this.camera.zoom = this.view.zoom;
    this.camera.updateProjectionMatrix();
    const light = document.body.classList.contains('light-theme');
    this.material.uniforms.lightMode.value = light ? 1 : 0;
    Object.keys(BODY_POINTS).forEach((name, i) => {
      const active = Math.max(0, Math.min(1, this.intensities[name] || 0));
      const idle = this.idle ? (this.motionQuery.matches ? .045 : .045 + .025 * Math.sin(time * .0013 + i * .25)) : 0;
      this.material.uniforms.energy.value[i] = Math.max(active, idle);
      this.material.uniforms.colours.value[i].set(FREQUENCY_REGIONS[name].glowHex);
      this.beads[i].material.color.set(FREQUENCY_REGIONS[name].glowHex);
      this.beads[i].material.opacity = .2 + active * .75;
      this.beads[i].scale.setScalar(1 + active * .8);
    });
    this.renderer.render(this.scene, this.camera);
  }

  setActive(active) {
    this.active = active;
    this.pointers.clear();
    if (active) { this.resize(); this.startLoop(); }
    else this.stopLoop();
  }

  startLoop() {
    if (this.frame || document.hidden || this.destroyed) return;
    let previous = 0;
    const frame = time => {
      if (!this.active || this.destroyed || document.hidden) { this.frame = null; return; }
      if (time - previous >= 1000 / 30) {
        const dt = Math.min((time - previous) / 1000, .1);
        if (this.autoRotate && !this.motionQuery.matches) this.view.yaw += dt * .16;
        previous = time;
        this.draw(time);
        this.onChange?.();
      }
      this.frame = requestAnimationFrame(frame);
    };
    this.frame = requestAnimationFrame(frame);
  }

  stopLoop() { if (this.frame) cancelAnimationFrame(this.frame); this.frame = null; }

  getRegionBounds(name) {
    if (!this.renderer || !BODY_POINTS[name]) return null;
    this.body.updateMatrixWorld(true);
    const p = new THREE.Vector3(...BODY_POINTS[name]); p.y -= .90;
    this.body.localToWorld(p); p.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const centerX = rect.left + (p.x + 1) * rect.width / 2;
    const centerY = rect.top + (1 - p.y) * rect.height / 2;
    const radius = Math.max(10, rect.height * .045 * this.view.zoom);
    return { x: centerX - radius, y: centerY - radius, width: radius * 2, height: radius * 2, centerX, centerY };
  }

  captureCanvas() { this.draw(); return this.renderer?.domElement; }

  destroy() {
    this.destroyed = true; this.abort.abort(); this.stopLoop();
    this.resizeObserver?.disconnect(); this.listeners.forEach(remove => remove()); this.listeners = [];
    const geometries = new Set(), materials = new Set();
    this.scene?.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      if (object.material) materials.add(object.material);
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose());
    this.renderer?.dispose(); this.renderer?.domElement.remove();
  }
}
