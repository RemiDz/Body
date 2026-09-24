# Sonolux debugging and 3D preview

Status: local v1.7.4 preview. Not published. The existing live app remains unchanged.

## Confirmed defects fixed

- **Cancelled audio could restart.** A microphone request or file `play()` promise could resolve after Stop and set the app to running again. Session generations now invalidate late work, and late microphone streams are stopped. Regression tests reproduce both failures and rapid replacement of a pending session.
- **Boundary labels disagreed with the body.** At 98, 165, 247, 370, 494 and 740 Hz, shared helpers selected the lower region while the mapper selected the higher one. One canonical half-open mapping now serves both, with 2000 Hz included in Crown.
- **Low notes were skipped with the iPad FFT size.** The peak loop started two bins beyond the configured lower bound, excluding the roughly 32 Hz bin. The loop now includes valid edge bins and rejects interpolated results outside 30–2000 Hz.
- **Quieter notes caused a brightness dip.** Decay approached zero even when the new target was nonzero. It now approaches the actual target, avoiding an undershoot followed by recovery.
- **Screenshots omitted the body.** The previous code only drew a text card. Capture now copies the current 3D frame or styled SVG, sound overlays and the displayed reading. Actual browser download/rendering still needs verification.
- **Permission denial was retried.** A refused microphone request triggered a second default request. Only unsupported optional constraints can now trigger the fallback. Desktop error text no longer directs everyone to Safari settings.
- **Dismissal unexpectedly requested the microphone.** Tapping the welcome backdrop started listening. It now dismisses the overlay, and an explicit “Explore without microphone” action lets people inspect the body first. Pending starts have a Cancel action; button accessibility labels track the current action.
- **Stopped and silent readings left a stale tuner value.** The tuner is reset when the session stops or sound falls below the gate.
- **First-use file playback lacked the spectrum overlay.** It now creates the same spectrum module as microphone input. Settings close when playback starts, and the listening state is only shown after playback succeeds.
- **Recording omitted silent samples.** Silence now appears in the timeline. Animation deltas are bounded so returning from a background tab cannot count the entire absence as active sound.
- **Offline requests could wait indefinitely.** An uncached request on a stalled connection now returns a finite failure after the timeout, allowing the 3D view to fall back. Updates remove only Sonolux’s old caches. The model and both Three.js modules are precached.
- **Public branding still said Resonance.** Visible titles, the install manifest and image exports now use Sonolux. Existing storage keys are retained so saved settings survive.

## 3D implementation

The body uses MakeHuman Community’s detailed CC0 human surface, with a sculpted face, ears, separate fingers and toes. The adult proportion target reduces the original chest/hip emphasis, and a translucent blue surface with subtle contour lines replaces the solid mannequin material. Specular highlights are removed. Its calm standing pose is baked from the original rig weights: shoulders lowered, hands hanging beside the thighs, reduced finger spread, and feet closer together. A depth prepass hides internal mouth/eye cavities that otherwise appear through a translucent face. A localized facial refinement eases the brow ridge and downturned mouth corners; the maximum displacement is 4.31 mm and no coordinates below the face changed. Helper meshes are removed and the body is normalized to 1.8 metres. The final asset has 13,380 vertices and 26,756 triangles and is 642,208 bytes. It is an artistic sound visualization, not a medical model. Source revision, licence and adaptations are documented in `assets/THIRD_PARTY.md`.

Drag or use arrow keys to turn it, pinch/scroll or use +/− to zoom, and choose Front or press Home to reset. Rotate offers optional slow automatic turning. Reduced-motion preferences suppress automatic movement. The 2D view remains available, and graphics/model failures return to it without stopping the audio session.

Both views consume the same measured frequency intensities and theme colours. Sound overlays use projected region positions. The graphics loop is capped at 30 frames per second, pauses while hidden, and limits render pixel density; these are implementation limits, not measured device-performance claims.

Three.js 0.183.2 is bundled locally with its MIT licence in `js/vendor/three/`. The model can be regenerated with `node scripts/generate-body-model.mjs`; the first run needs network access for its pinned, SHA-256-checked source assets unless they are already cached. Its binary header and geometry are validated before rendering. The original SVG is unchanged.

Reference: [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html), [ShaderMaterial](https://threejs.org/docs/pages/ShaderMaterial.html), and [resource disposal](https://threejs.org/manual/pages/how-to-dispose-of-objects.html).

## Verification and limits

The current suite has 29 passing regression tests. Correctness lint found no errors in 30 application modules. All 41 precached URLs return HTTP 200 and match the local file bytes. `git diff --check` passes. Run `node scripts/check.mjs` for regression tests and `node scripts/preview.mjs` for the local preview at http://127.0.0.1:3355. With the preview running, `node scripts/verify-preview.mjs` checks every precached asset against local bytes.

The mesh has also been inspected through a software-rendered front, three-quarter and side view. This confirms its geometry, not the appearance of the live WebGL shader. The connected browser was unavailable during this session, so browser rendering, touch controls, PNG exports, graphics-context recovery, real microphone behaviour and physical-device performance remain unverified. Review on desktop and iPad/iPhone before publication.

## Best next improvements

1. **Audio-file transport:** show the file name, playback position, pause/resume, seek and an explicit volume control. Currently the file can be opened and stopped, but has no transport panel.
2. **Microphone selection and calibration:** expose the existing device-enumeration and calibration logic in Settings. Useful when an iPad or laptop has an external microphone attached.
3. **A microphone-free demonstration:** a clearly labelled short synthetic sweep would let visitors understand how frequencies map to light without granting microphone access or finding a local audio file.
4. **Clearer treatment of gongs and noisy sounds:** distinguish a stable pitched tone from a broad spectrum instead of always encouraging interpretation of one dominant note. This needs reference recordings and accuracy measurements before changing detection.
5. **Saved sessions and presets:** let practitioners name useful instrument settings and keep a small local session library, with explicit export/restore. Current settings persist, but session results primarily rely on manual JSON export.
6. **Modal accessibility:** add consistent focus trapping, return focus and Escape handling to Settings, the instrument guide and session summaries.

These are opportunities, not features claimed to be implemented in this preview.
