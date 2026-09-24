/**
 * Resonance Body Map - Service Worker
 * Offline caching that works on GitHub Pages (repo sub-path) and any hosted scope.
 */

// Bump together with the version shown in index.html on each release
const CACHE_NAME = 'resonance-v1.8.0';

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
  'js/visual/BodyView.js',
  'js/visual/Body3DRenderer.js',
  'js/vendor/three/three.module.min.js',
  'js/vendor/three/three.core.min.js',
  'js/visual/GlowEngine.js',
  'js/visual/ParticleSystem.js',
  'js/visual/AmbientEffects.js',
  'js/visual/HarmonicCascade.js',
  'js/visual/CymaticsOverlay.js',
  'js/visual/HarmonicLines.js',
  'js/visual/ResonanceRings.js',
  'js/visual/SpectrumArc.js',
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
  'js/utils/easing.js',
  'js/utils/math.js',
  'js/utils/ThemeManager.js',
  'assets/body.svg',
  'assets/body3d.bin',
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
      .then((names) => Promise.all(names.filter(n => n.startsWith('resonance-v') && n !== CACHE_NAME).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Skip cross-origin requests (e.g., Google Fonts)
  if (new URL(event.request.url).origin !== self.location.origin) return;

  // Network-first so deployed fixes reach installed PWAs without a sw.js
  // change (cache-first served stale modules forever); cache when offline.
  const request = event.request;

  const fromNetwork = fetch(request).then(async (response) => {
    if (response && response.status === 200 && response.type === 'basic') {
      const cloned = response.clone();
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, cloned);
      } catch (_) { /* Storage eviction must not break a working network response. */ }
    }
    return response;
  });
  event.waitUntil(fromNetwork.catch(() => {}));

  const fromCache = () => caches.match(request).then((cached) => {
    if (cached) return cached;
    // Offline fallback for navigation
    if (request.mode === 'navigate' || request.destination === 'document') {
      return caches.match(toScopeUrl('index.html'));
    }
    return undefined;
  });

  const offline = () => new Response('', { status: 503, statusText: 'Service Unavailable' });

  event.respondWith(new Promise((resolve) => {
    let settled = false;
    const finish = (response) => {
      if (!settled && response) {
        settled = true;
        resolve(response);
      }
    };

    // Slow network: serve the cached copy, the fetch still refreshes the cache
    const timer = setTimeout(() => fromCache().then(cached => finish(cached || offline())).catch(() => finish(offline())), NETWORK_TIMEOUT_MS);

    fromNetwork
      .then((response) => {
        clearTimeout(timer);
        finish(response);
      })
      .catch(() => {
        clearTimeout(timer);
        fromCache().then((cached) => finish(cached || offline())).catch(() => finish(offline()));
      });
  }));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
