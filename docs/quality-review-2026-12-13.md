# Sonolux v1.9.0 quality review

13 December 2026 · Local Windows build · Starting revision `9794dfe`

The biggest change is visible on the first screen. **Play demo** sends seven locally generated tones through the file player and analyser. It takes 14 seconds to see every region respond, without granting microphone access. Open the [local preview](http://127.0.0.1:3355/) while the preview server is running. Production remains unchanged.

## Visual follow-up in v1.9.1

The original 3D markers sat just beyond the mesh, most visibly in profile. The updated renderer locates each light between the front and back surfaces and shades the visible body directly. A geometry test casts rays through all seven heights and checks that each point lies inside the model, within 3 mm of the cross-section midpoint. The revised 3D frame takes three draw calls in the tested scene.

The interface now uses ivory, silver and gold on a dark neutral background. The active spectrum replaces the decorative backdrop. Pitch controls vertical position, and level controls how far the lines spread. The floor responds in both views. The 3D renderer keeps a short colour history so a change of note can travel down the legs and across the base. Reduced motion applies the colour immediately. Tests cover 15, 30, 60 and 120 updates per second, including silence, resets and changes of note.

## Measurements for v1.9.0

| Check | Starting build | Local v1.9.0 |
| --- | ---: | ---: |
| Synthetic steady pitches within 0.1 Hz | 92 of 130 | 130 of 130 |
| Isolated in-band bins represented on the spectrum arc | 57 of 336 | 336 of 336 |
| Draw calls for the tested 3D frame | 10 | 4 |
| Idle 3D renders in 1.5 seconds with reduced motion | 31 | 0 |
| SVG rectangles in the one-hour, fully active timeline fixture | 50,400 | 1,631 |

The [pitch test](../tests/audio-accuracy.test.mjs) generates 26 steady sine tones spanning 30–2000 Hz, including the endpoints and shared region boundaries. Each runs at 44.1 and 48 kHz with 4,096 and 8,192 samples, and at 96 kHz with 8,192 samples. A Blackman window and independent frequency-bin calculation supply the analyser inputs. Separate Web Audio renders in Chromium and Firefox also placed all 130 readings in each engine within 0.1 Hz.

In 50 seeded broadband noise cases the analyser withheld a note in all 50. Strong noise can still produce light. These controlled tests do not establish microphone accuracy in a room. Several instruments, percussion and strong overtones can make a single dominant note ambiguous. The colours are an artistic interpretation of pitch and have no diagnostic meaning.

## Findings and changes

| Problem observed | Change and verification |
| --- | --- |
| Low notes, octaves and changes of pitch could produce jumps or stale notes. | Refined peak interpolation and period estimation, checked harmonic evidence and reset pitch history on silence or seek. Tests include 30 Hz, a missing fundamental, unrelated peaks, 432 to 440 Hz and a zero-padded tail. |
| Counting the main pitch twice made the glow jump at region edges. Some guide examples disagreed with the map. | The label follows the higher region at each shared edge. The light blends continuously. Guide examples use the same unrounded boundaries as the live view. |
| A threshold could hide the room noise needed for calibration. | The live peak meter reads before gating. Three seconds of samples set sensitivity and threshold together. Digital silence retains the previous settings. |
| Cancelled input requests, backgrounding and interrupted playback could leave old sessions running or the player waiting indefinitely. | Late microphone streams are released. Playback can recover with Play. Pauses exclude background time, silent passages remain in the session, and seeking clears old effects. |
| A long recording could produce tens of thousands of chart elements. | The timeline averages values into up to 232 columns. Export JSON retains every recorded sample. A region's percentage measures its active time, so overlapping regions can total more than 100%. |
| The previous entry screen hid the body and file option. Small screens had little room for tuning and playback. | The new interface offers microphone, file, demo and silent exploration up front. A labelled 2D map, keyboard-accessible dialogs, light and dark palettes and a landscape layout support different viewing conditions. |
| Effects could detach from a moving model. Image exports could lose detail or crop labels. | Markers and effects follow the projected positions. PNGs preserve the view and current reading, omit private file names and use a separate resolution budget. The corrected 390 × 844 phone export measured 780 × 1688 pixels and showed all seven labels. |

## Browser and release checks

- **107 regression tests passed** with no skips. All 45 cached resources returned HTTP 200 and matched the working files by SHA-256. ESLint reported no findings in 52 first-party scripts and test files.
- **Chromium and Firefox** reopened offline, retained settings, switched 2D and 3D views, played the demo, paused and resumed. Windows WebKit reopened offline with the test server dropping requests and showed the expected audio-unavailable message. That WebKit build lacked Web Audio.
- **End-to-end recording** in Chromium resolved C2, C3, G3, E4, A4, C5 and C6 in order. The sample recording contained 27 entries over approximately 14 seconds. Replay, seek, 2D and 3D PNG downloads, simulated microphone calibration and dialog focus return passed. No external HTTP requests appeared during the checked flows.
- **Layout and accessibility** checks covered 19 simulated viewport sizes from 320 × 568 to 1920 × 1080, including short landscape screens. After layout settled, the tested interactive controls were reachable and fit the viewport. Automated axe checks reported no violations in 10 states. Automated scans cover only part of accessibility.
- **Remaining validation** includes physical iOS and Android devices, screen-reader use, real microphones, live instruments and sustained mobile battery and thermal behaviour. For a live check, calibrate in a quiet room, play a known 440 Hz reference and a low drone, then repeat after locking and unlocking the device. Confirm that file playback waits for Play after returning.

## Repeat the checks

Run `node scripts/check.mjs` from the project directory. Start `node scripts/preview.mjs` in another terminal for the remaining checks.

```sh
node scripts/verify-preview.mjs
node scripts/verify-browser.mjs
```

The optional browser check requires a locally resolvable `playwright-core` with its matching Chromium. It uses a fresh browser profile, a synthetic microphone and muted audio. It reloads offline, tests the seven-tone recording, replay, seek and downloads, then restores connectivity inside the browser context for the microphone and dialog checks. No browser dependency ships with the web app.
