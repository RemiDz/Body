# Sonolux

A real-time sound visualizer for live instrument demonstrations, with an interactive 3D human body and a 2D fallback. The app is a static, installable PWA at [sonolux.app](https://sonolux.app).

## Local preview

Node.js 24 is used for the development scripts; the deployed app has no server or build step.

```sh
node scripts/preview.mjs
```

Open http://127.0.0.1:3355. Choose **Explore without microphone** to inspect the body, or start listening to grant microphone access. Open a local audio file with the music-note button beside Settings (or from Settings). Microphone access requires HTTPS or localhost.

- Drag the 3D body to rotate; choose **Front** to restore its initial orientation.
- Pinch or scroll to zoom. Keyboard controls are arrows, +/− and Home.
- **Rotate** enables optional slow turning. Reduced-motion preferences disable automatic movement.
- **2D** returns to the original SVG view. A model or graphics failure automatically uses this view.

## Local audio files

Choose an MP3, WAV or another audio format your browser supports. Use Play if playback does not start automatically. The player shows the file name, current position, duration, Play/Pause/Replay, a seek slider, volume and Change file. Close or the main Stop button ends the file session. Files stay on your device.

Volume changes what you hear without changing the visualization's sensitivity. The session timer and any recording pause with playback; actual silent passages remain part of the recording. Switching tabs or locking the screen pauses the file at its current position; press Play when you return. When a file finishes, Replay starts it again without reloading it.

## Frequency regions

The colours are an artistic, chakra-inspired mapping, not a measurement of organs or health. Shared boundaries belong to the next region; 2000 Hz is included in Crown.

| Region | Frequency range | Colour |
| --- | --- | --- |
| Root | 30–<98 Hz | Red |
| Sacral | 98–<165 Hz | Orange |
| Solar Plexus | 165–<247 Hz | Gold |
| Heart | 247–<370 Hz | Green |
| Throat | 370–<494 Hz | Cyan |
| Third Eye | 494–<740 Hz | Indigo |
| Crown | 740–2000 Hz | Violet |

For example, a 65 Hz monochord fundamental lights Root, a 262 Hz C4 bowl lights Heart, 440 Hz lights Throat, and 1000 Hz lights Crown. Overtones can illuminate additional regions.

## Features and implementation

- Microphone and local audio-file input, FFT analysis, sensitivity and noise-gate controls.
- Seven sound-driven body regions, glow, particles, harmonic connections and spectrum effects.
- Session recording, timer, summaries and image export.
- Themes, saved settings, a musical reference and an instrument guide.
- Offline caching after a successful first load; install from the browser’s Add to Home Screen menu.
- WebGL 2 for the optional 3D view. The 3D loop is capped at 30 fps and pauses while the page is hidden. Device performance must be measured separately.

The body is adapted from MakeHuman Community’s CC0 mesh, with adult proportions, a relaxed pose, separate fingers and toes. A translucent blue contour surface replaces skin-like shading and highlights. It has 13,380 vertices and 26,756 triangles. The model and Three.js are bundled locally. See [asset sources and licences](assets/THIRD_PARTY.md).

## Verification

```sh
node scripts/check.mjs
# With the local preview running:
node scripts/verify-preview.mjs
```

The regression suite covers frequency boundaries, low-frequency peak detection, audio cancellation, pause/resume/replay, seek bounds, separate playback volume, file cleanup, permission denial, recording silence and pause timing, view switching, geometry integrity, screenshot inputs and offline behaviour. These tests do not replace browser rendering or physical-device microphone checks.

The [debugging review](docs/debug-review-2026-09-24.md) records verified fixes, remaining validation and improvement opportunities.

## Development

Application modules are in `js/`; styles are in `css/`, and static assets in `assets/`. `js/visual/BodyView.js` coordinates the SVG and WebGL renderers. Both consume the same frequency intensities. The original SVG remains in `assets/body.svg`.

Regenerate the model with `node scripts/generate-body-model.mjs`. On its first run, the script downloads pinned, hash-checked CC0 data into `.cache/makehuman/`. It exports only the body surface and bakes the pose; the browser needs no rig or external model service.

The app instance remains available as `resonanceApp` in the browser console, including `getState()`, `testVisualization()` and `startCalibration()`. Existing storage keys are retained for compatibility.

## Hosting and installation

Serve the project as static files. The service worker supports both a domain root and a repository sub-path. Bump the service-worker cache version and the visible version in `index.html` together. Development scripts, tests and review notes are excluded from Vercel deployment by `.vercelignore`.

For alternative hosts, see [DEPLOYMENT.md](DEPLOYMENT.md). On iPad, open the HTTPS site in Safari and choose Share → Add to Home Screen.

## Licence

Created for sound healing demonstrations. Use freely for educational and wellness purposes. The human model is CC0; Three.js is MIT. Their full licence notices are included with the assets.
