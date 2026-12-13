/**
 * Sonolux - Service Worker
 * Offline caching that works on GitHub Pages (repo sub-path) and any hosted scope.
 */

// Bump together with the version shown in index.html on each release
const scopePath = new URL(self.registration.scope).pathname;
const CACHE_PREFIX = scopePath === '/' ? 'resonance-v' : 'sonolux-' + scopePath + '-v';
const CACHE_NAME = CACHE_PREFIX + '1.9.2';

// Network-first: a slow network falls back to the cache after this long
const NETWORK_TIMEOUT_MS = 3000;

// Build fully-qualified URLs relative to the SW registration scope.
const toScopeUrl = (path) => new URL(path, self.registration.scope).toString();

const ASSETS = [
  '',
  'index.html',
  'manifest.json',
  'css/themes.css',
  'css/styles.css',
  'css/animations.css',
  'js/config.js',
  'js/app.js',
  'js/audio/AudioAnalyzer.js',
  'js/audio/FrequencyMapper.js',
  'js/audio/NoiseGate.js',
  'js/visual/BodyRenderer.js',
  'js/visual/Effects.js',
  'js/visual/BodyView.js',
  'js/visual/Body3DRenderer.js',
  'js/visual/BodyLight.js',
  'js/vendor/three/three.module.min.js',
  'js/vendor/three/three.core.min.js',
  'js/visual/GlowEngine.js',
  'js/visual/ParticleSystem.js',
  'js/visual/HarmonicCascade.js',
  'js/visual/CymaticsOverlay.js',
  'js/visual/HarmonicLines.js',
  'js/visual/ResonanceRings.js',
  'js/visual/SpectrumMeter.js',
  'js/ui/FrequencyDisplay.js',
  'js/ui/Controls.js',
  'js/ui/Calibration.js',
  'js/ui/WakeLock.js',
  'js/ui/SessionTimer.js',
  'js/ui/SessionRecorder.js',
  'js/ui/SessionSummary.js',
  'js/ui/Screenshot.js',
  'js/ui/FrequencyReference.js',
  'js/ui/InstrumentGuide.js',
  'js/ui/AudioFileInput.js',
  'js/ui/AudioTransport.js',
  'js/ui/DemoTrack.js',
  'js/utils/easing.js',
  'js/utils/math.js',
  'js/utils/ThemeManager.js',
  'assets/body.svg',
  'assets/body3d.bin',
  'assets/lake-portrait.webp',
  'assets/lake-wide.webp',
  'assets/icon.svg'
].map(toScopeUrl);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache: 'reload' bypasses the HTTP cache so the precache is fresh
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter(n => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;

  // Only serve the app shell and static assets. Local media, partial requests
  // and unrelated pages must never be copied into the offline cache.
  if (request.headers.has('range')) return;
  const url = new URL(request.url);
  const navigation = request.mode === 'navigate' || request.destination === 'document';
  if (navigation) url.search = '';
  if (!ASSETS.includes(url.href)) return;

  const network = fetch(request);
  // A slow cache write must not hold up the working network response.
  event.waitUntil(network.then(response => {
    if (response.status !== 200 || response.type !== 'basic' || response.redirected || request.url !== url.href) return;
    const copy = response.clone();
    return caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
  }).catch(() => {}));

  const fallback = async (failedResponse) => {
    try {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(url.href);
      if (cached) return cached;
      if (navigation) {
        const homepage = await cache.match(toScopeUrl('index.html'));
        if (homepage) return homepage;
      }
    } catch (_) { /* Cache storage may be unavailable. */ }
    return failedResponse || new Response('', { status: 503, statusText: 'Service Unavailable' });
  };

  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(fallback()), NETWORK_TIMEOUT_MS);
  });
  const result = network.then(response => response.status >= 500 ? fallback(response) : response,
    () => fallback());
  event.respondWith(Promise.race([result, timeout]).finally(() => clearTimeout(timer)));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
