import * as THREE from '../vendor/three/three.module.min.js';

// One second of measured region colour and strength, stored at 30 Hz.
// A fixed time axis keeps the downward pass and the floor wave in sync
// across screen refresh rates, capture renders and manual camera moves.
const samples = 32;
const step = 1000 / 30;
export class LightTrail {
  constructor() {
    this.data = new Uint8Array(samples * 4);
    this.texture = new THREE.DataTexture(this.data, samples, 1);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.reset();
  }

  reset() {
    this.lastTick = null;
    this.lastSound = -Infinity;
    this.data.fill(0);
    this.texture.needsUpdate = true;
  }

  update(now, levels, colours, reduced) {
    let r = 0, g = 0, b = 0, weight = 0, peak = 0;
    for (let i = 0; i < levels.length; i++) {
      const strength = Math.min(1, Math.max(0, levels[i]));
      const w = strength * strength;
      peak = Math.max(peak, strength);
      weight += w;
      r += colours[i].r * w;
      g += colours[i].g * w;
      b += colours[i].b * w;
    }
    const tick = Math.floor(now / step);
    const elapsed = this.lastTick == null ? 0 : Math.max(0, tick - this.lastTick);
    this.lastTick = tick;
    const audible = peak > .012;
    const visible = tick - this.lastSound < samples;
    if (audible) this.lastSound = tick;
    if (!audible && !visible) {
      if (this.lastSound === -Infinity) return false;
      this.reset();
      return true;
    }

    if (elapsed >= samples) this.data.fill(0);
    else if (elapsed > 0) this.data.copyWithin(elapsed * 4, 0);
    const k = audible ? 255 / weight : 0;
    this.data[0] = Math.round(r * k);
    this.data[1] = Math.round(g * k);
    this.data[2] = Math.round(b * k);
    this.data[3] = audible ? Math.round(255 * peak) : 0;
    // Fill missed ticks with the latest reading. Under reduced motion the
    // floor reflects the current sound everywhere, with no travelling wave.
    const count = reduced ? samples : elapsed >= samples ? 1 : elapsed;
    for (let i = 1; i < count; i++) this.data.copyWithin(i * 4, 0, 4);
    if (reduced && !audible) this.lastSound = -Infinity;
    this.texture.needsUpdate = true;
    return !reduced;
  }

  dispose() { this.texture.dispose(); }
}

// Both materials sample the same light at ankle height. A pulse reaching
// the soles continues outwards across the base, even after the note changes.
const signal = `
  uniform sampler2D historyMap;
  uniform float seconds;
  uniform float motion;
  uniform float lightMode;
  vec4 signalAt(float delay) {
    return texture2D(historyMap, vec2((0.5 + delay * 30.0) / ${samples.toFixed(1)}, 0.5));
  }
  float wave(float delay) {
    return 1.0 - motion * (0.5 - 0.5 * cos(8.0 * (seconds - delay)));
  }
`;

export const bodyVertex = `
  varying vec3 localPosition, localRay, viewNormal, viewDirection;
  void main() {
    localPosition = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    viewNormal = normalMatrix * normal;
    viewDirection = -mv.xyz;
    // Inverse rotation on a direction. The body uses rigid transforms only.
    localRay = (vec4(mv.xyz, 0.0) * modelViewMatrix).xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

export const bodyFragment = signal + `
  uniform float energy[7];
  uniform vec3 colours[7], centres[7];
  varying vec3 localPosition, localRay, viewNormal, viewDirection;

  float contour(float phase) {
    float width = max(fwidth(phase), 0.0001);
    float d = abs(fract(phase - 0.5) - 0.5) / width;
    return (1.0 - smoothstep(0.0, 1.0, d)) * (1.0 - smoothstep(0.35, 0.9, width));
  }
  void main() {
    vec3 n = normalize(viewNormal);
    vec3 ray = normalize(localRay);
    float y = localPosition.y;
    float facing = clamp(abs(dot(n, normalize(viewDirection))), 0.0, 1.0);
    float rim = pow(1.0 - facing, 1.55);
    float edgeLight = smoothstep(0.55, 1.0, 1.0 - facing);
    float key = max(dot(n, vec3(-0.56, 0.77, 0.30)), 0.0);
    // Fine curved contour lines follow the actual torso and limbs.
    float layers = contour(48.0 * (y + 0.37 * localPosition.z
                      - 0.033 * cos(11.0 * localPosition.x + 3.0 * y)));
    vec3 base = mix(vec3(0.035, 0.049, 0.095), vec3(0.062, 0.056, 0.12), lightMode);
    vec3 silver = mix(vec3(0.53, 0.68, 1.0), vec3(0.055, 0.061, 0.16), lightMode);
    vec3 gold = mix(vec3(1.0, 0.78, 0.54), vec3(0.21, 0.13, 0.10), lightMode);
    vec3 edge = mix(silver, gold, key);
    vec3 colour = base + edge * (0.64 * rim + 0.053 * layers + 0.57 * edgeLight)
                       + gold * (0.115 * key * key);
    // Give the limbs enough substance to occlude the distant ridgeline.
    float opacity = 0.35 + 0.18 * (1.0 - smoothstep(-0.25, 0.12, y));
    float alpha = mix(opacity, 0.19, lightMode) + 0.39 * rim
                + 0.20 * edgeLight + 0.035 * layers + 0.10 * key;

    // Integrate soft ellipsoidal lights along the viewing ray. Their centres
    // are inside the mesh, and only fragments on the silhouette receive light.
    vec3 light = vec3(0.0);
    float density = 0.0;
    float core = 0.0;
    if (y > -0.36) {
      for (int i = 0; i < 7; i++) {
        float a = energy[i];
        vec3 delta = localPosition - centres[i];
        float radius = i < 4 ? 0.057 : (i == 4 ? 0.043 : 0.032);
        float depth = max(0.0, -dot(delta, ray));
        vec3 offset = (delta + ray * depth) / radius;
        // Taper the luminous centre and let the colour spread into the
        // surrounding silhouette as the sound gets stronger.
        float d2 = dot(offset, offset);
        float tail = exp(-0.80 * dot(offset.xz, offset.xz) - 0.27 * offset.y * offset.y);
        float centre = exp(-2.2 * d2);
        float shape = exp(-d2 / (1.13 + 2.8 * a));
        float scatter = exp(-dot(delta, delta) / (radius * radius * 9.0));
        float ripple = 1.0;
        if (a > 0.015) {
          float travel = length(delta) / radius;
          ripple -= motion * 0.20 * (0.5 + 0.5 * cos(4.0 * travel - seconds * 5.0));
        }
        float breath = 0.83 + 0.17 * motion * cos(1.2 * seconds - float(i) * 0.55);
        float beam = (0.33 * tail + 0.42 * centre) * (1.0 - 0.75 * a) * breath;
        float flux = beam + a * (1.5 * shape + 0.88 * scatter * ripple);
        light += colours[i] * flux;
        density += flux;
        core += centre * (0.20 + 0.76 * a);
      }
    }
    // Carry a time-delayed copy of the sound from the pelvis to the soles.
    float path = clamp((0.058 - y) / 0.958, 0.0, 1.0);
    float delay = path * 0.4;
    vec4 flow = signalAt(delay);
    float legs = 1.0 - smoothstep(0.19, 0.235, abs(localPosition.x));
    float stream = legs * smoothstep(0.0, 0.12, path) * flow.a
                 * (0.24 + 0.50 * pow(wave(delay), 3.0)) * (0.40 + 0.62 * rim + 0.36 * layers);
    light += flow.rgb * stream;
    density += stream;

    vec3 tint = light / max(density, 0.0001);
    tint *= mix(1.20, 0.64, lightMode);
    float blend = 1.0 - exp(-1.6 * density);
    colour = mix(colour, tint + edge * 0.18 * rim, blend);
    colour += min(1.0, core) * (1.0 - lightMode) * 0.62;
    alpha += 0.73 * blend;
    gl_FragColor = vec4(colour, min(alpha + lightMode * 0.18, 0.97));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const floorVertex = `
  varying vec2 plane;
  void main() {
    plane = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const floorFragment = signal + `
  varying vec2 plane;
  void main() {
    float r = length(plane);
    float aa = max(fwidth(r), 0.0001);
    // The projected water surface has no hard rim. Attenuate fine detail
    // near the horizon and break the reflected light into shallow ripples.
    float interior = 1.0 - smoothstep(0.28, 0.464, r);
    float feet = length(vec2(abs(plane.x) - 0.135, (plane.y + 0.03) * 0.64));
    float contact = exp(-105.0 * feet * feet);
    float time = seconds * motion;
    float surface = sin(plane.x * 32.0 + plane.y * 150.0 - time * 1.6)
                  * sin(plane.y * 88.0 + plane.x * 21.0 + time * 1.2);
    float detail = 1.0 - smoothstep(0.014, 0.043, aa);
    float rippleRadius = r + surface * 0.009 * detail;
    float rim = 1.0 - smoothstep(0.0002, aa + 0.004, abs(rippleRadius - 0.399));
    float delay = 0.4 + 0.48 * max(0.0, (r - 0.10) / 0.31);
    vec4 echo = signalAt(min(delay, 1.0));
    vec4 onset = signalAt(0.0);
    float crest = pow(wave(delay), 7.0);
    float fringe = 0.5 + 0.5 * cos(76.0 * rippleRadius - 13.0 * time);
    float ripples = motion * pow(fringe, 5.0) * smoothstep(0.10, 0.17, r);
    float sparkle = 1.0 + 0.48 * surface * detail;
    float halo = echo.a * (0.09 + 0.25 * crest + 0.38 * ripples + 0.34 * contact) * sparkle;
    float direct = onset.a * (0.28 * contact + 0.18 * rim);
    float shine = halo + direct;
    vec3 neutral = mix(vec3(0.68, 0.68, 0.84), vec3(0.14, 0.13, 0.18), lightMode);
    vec3 tint = (echo.rgb * halo + onset.rgb * direct) / max(shine, 0.0001);
    vec3 lit = mix(tint * (1.0 - 0.62 * lightMode), neutral, 0.12 + 0.26 * contact);
    vec3 colour = mix(neutral, lit, smoothstep(0.0, 0.12, shine));
    float alpha = interior * (rim * 0.31 + contact * 0.22 + 0.026 + shine);
    gl_FragColor = vec4(colour, min(alpha, 0.85));
    #include <colorspace_fragment>
  }
`;
