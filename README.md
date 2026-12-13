# Sonolux

A real-time sound visualizer for live instrument demonstrations, with an interactive 3D human body and a 2D fallback. The app is a static, installable PWA at [sonolux.app](https://sonolux.app).

## Local preview

The development scripts use Node.js 24. The site runs from static files without a build step.

```sh
node scripts/preview.mjs
```

Open http://127.0.0.1:3355 and choose **Play demo**. Seven tones travel from Root to Crown in 14 seconds. The browser generates the audio locally and plays it through the same analysis path as **Open audio file**. **Explore without microphone** opens the body without sound.

For a live session, choose **Use microphone** on localhost or HTTPS. In **Settings**, select **Calibrate** and keep the room quiet for three seconds. The level meter shows the strongest peak between 30 and 2000 Hz. The noise threshold marker helps you see when the app will respond. Turn on **Tuner** for pitch relative to A4 at 440 Hz.

- Drag the 3D body to turn it. Choose **Front** to reset the view.
- Pinch or scroll to zoom. Keyboard controls are arrows, +/− and Home.
- **Rotate** enables optional slow turning. Reduced-motion preferences disable automatic movement.
- **2D** shows the labelled SVG view. If the graphics context fails, the app switches to this view automatically.

In the 3D view, higher pitches produce waves higher up the body. Louder frequencies produce longer waves. A note colours the rim immediately. A second pulse travels down the legs, reaches the soles after 400 ms and spreads across the base. Reduced motion keeps the colour and strength response without the travelling pulse. The 2D view uses a simpler ripple in the colour of the strongest region.

## Local audio files

Choose an MP3, WAV or another audio format your browser supports. Use Play if playback does not start automatically. The player shows the file name, current position, duration, Play/Pause/Replay, a seek slider, volume and Change file. Close or the main Stop button ends the file session. Files stay on your device.

Volume changes what you hear independently of the visualization's sensitivity. The session timer and recording pause with playback. Silent passages count toward the session. Switching tabs or locking the screen pauses the file at its current position. Press **Play** when you return. **Replay** restarts the track and continues the session timer. The player shows the position within the track.

**Record session** logs pitch and region activity. It saves no raw audio. When recording ends, **Export JSON** saves the underlying samples. The camera button creates a PNG of the current view and reading, excluding the player controls and file name.

## Frequency regions

The colours are an artistic, chakra-inspired interpretation of sound. They carry no diagnostic meaning. The label at a shared boundary belongs to the higher region, while the glow blends across it. Crown includes 2000 Hz.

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
- Offline caching after a successful first load. The demo also works offline.
- WebGL 2 for the optional 3D view. The 3D loop is capped at 30 fps and pauses while the page is hidden. Device performance must be measured separately.

The body is adapted from MakeHuman Community’s CC0 mesh, with adult proportions, a relaxed pose, separate fingers and toes. Silver contours follow the surface. The seven lights sit midway between the front and back faces. The mesh has 13,380 vertices and 26,756 triangles. The model and Three.js are bundled locally. See [asset sources and licences](assets/THIRD_PARTY.md).

## Verification

```sh
node scripts/check.mjs
# With the local preview running:
node scripts/verify-preview.mjs
```

The regression suite covers frequency boundaries, low-frequency peak detection, audio cancellation, pause/resume/replay, seek bounds, separate playback volume, file cleanup, permission denial, recording silence and pause timing, view switching, geometry integrity, screenshot inputs and offline behaviour. These tests do not replace browser rendering or physical-device microphone checks.

For an optional Chromium walkthrough, run `node scripts/verify-browser.mjs` with the preview open, `playwright-core` on the Node module path and its matching Chromium installed. The check uses synthetic microphone input and a temporary browser profile.

See the [v1.9.0 quality review](docs/quality-review-2026-12-13.md) for before-and-after measurements and hardware checks still needed. The [September debugging review](docs/debug-review-2026-09-24.md) covers an earlier version.

## Development

Application modules are in `js/`; styles are in `css/`, and static assets in `assets/`. `js/visual/BodyView.js` coordinates the SVG and WebGL renderers. Both consume the same frequency intensities. The original SVG remains in `assets/body.svg`.

Regenerate the model with `node scripts/generate-body-model.mjs`. On its first run, the script downloads pinned, hash-checked CC0 data into `.cache/makehuman/`. It exports only the body surface and bakes the pose; the browser needs no rig or external model service.

The app instance remains available as `resonanceApp` in the browser console, including `getState()`, `testVisualization()` and `startCalibration()`. Existing storage keys are retained for compatibility.

## Hosting and installation

Serve the project as static files. The service worker supports both a domain root and a repository sub-path. Bump the service-worker cache version and the visible version in `index.html` together. Development scripts, tests and review notes are excluded from Vercel deployment by `.vercelignore`.

For alternative hosts, see [DEPLOYMENT.md](DEPLOYMENT.md). On iPad, open the HTTPS site in Safari and choose Share → Add to Home Screen.

## Licence

Created for sound healing demonstrations. Use freely for educational and wellness purposes. The human model is CC0; Three.js is MIT. Their full licence notices are included with the assets.
