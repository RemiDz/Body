# Sonolux 1.9.2 · The lake at dawn

## Visual changes

The iPhone screenshot showed overlapping rectangles behind the controls and a stack of clipped wave lines beside the head. Three independently blurred, animated colour layers and a bounded glow sat over the previous background. The old spectrum drew up to four pairs of curves per active band. This release removes those layers and curves.

The scene now follows the bottom of the body area as the microphone, player and tuner change the layout. The selected landscape also appears in saved PNGs. The body retains its internal lights. A note travels down the legs, reaches the soles after about 400 ms and spreads across the water. With reduced motion enabled, the colour changes immediately.

A small 64-band spectrum sits beside the active source. A sustained pitch produces a compact cymatics pattern at the corresponding region or the centre, according to Settings. Broadband sound can still light the body without assigning a stable pitch. The tuner reserves its space until a note arrives, so the figure stays still.

## Verification

- All 115 Node tests passed. The browser check also covered both offline images, all seven demo tones, rotation, the two floor animations, recording, replay, seek, PNG capture, simulated microphone input and keyboard focus.
- Mobile layout checks included a 393 × 675 CSS pixel viewport based on the submitted screenshot. The separate layout sweep checked 19 sizes across the welcome screen, exploration and the combined controls. Ten axe scans reported no violations.
- Chromium exercised quiet, broadband noise and pitched audio through a synthetic microphone. Firefox tested offline playback. Windows WebKit tested rendering, rotation, changing layouts, 2D and 3D switching, PNG export and the fallback for unavailable Web Audio. That WebKit port uses a stable WebGL surface because resizing its drawing buffer could leave a blank figure.
- Real iPhone Safari and a physical microphone still need a device check. Open the microphone in a quiet room, enable the tuner, then play or sing a high note and turn the model. Check the edges of the sky and the area above the shoulders. Confirm the microphone timer, pitch and controls remain visible.

## Artwork

Both images were generated with the built-in ImageGen tool and encoded as WebP at their original dimensions. The wide image used the portrait generation as its reference. The app serves these two files locally and the service worker caches them for offline use.

| File relative to the project root | Pixels | Bytes |
| --- | ---: | ---: |
| [assets/lake-portrait.webp](../assets/lake-portrait.webp) | 941 × 1672 | 89,356 |
| [assets/lake-wide.webp](../assets/lake-wide.webp) | 1672 × 941 | 114,734 |

### Portrait prompt

```text
Use case: photorealistic-natural
Asset type: Full-bleed vertical 9:16 high-definition photographic background for a contemplative sound and meditation experience. Generate ONLY the landscape photograph, no UI.
An ethereal, beautifully realistic long-exposure photograph taken just above a calm alpine lake in a remote Himalayan valley in the very last moments of blue hour before dawn. Vast ink-indigo night sky, delicate pin-sharp scattered stars and a fine, faint misty Milky Way dust lane along the upper LEFT side fading into blue-violet, gentle wisps of high cloud. Very distant layered mountain ridges on left and right with a few craggy snow-touched summits catching the first cool light, and thin bands of silvery low mist along their bases. In the gap between the mountains sits a restrained horizontal wash of soft apricot and dusty mauve where the night meets the distant horizon, reflected in still, very dark blue water with fine horizontal ripples. No visible sun or moon. Sacred stillness, atmospheric depth, tranquil, cinematic, art-directed natural colour grading, detailed fine photographic grain. Real optical lighting.
Composition: portrait phone wallpaper, horizon 61 percent of the way down from the top. The central third of the picture is open dark negative space throughout, with no central peak, no glowing orb, no central subject. The sky occupies most of the picture. The highest ridges on the outer edges start about 45 percent of the way down. Bottom quarter of the picture fades gradually to near black water. Keep the top 20 percent dark and quiet. Subtle and low-key but beautifully resolved; true realistic natural night photography, not a digital illustration.
Do not include people, silhouettes of people, figurines, structures, boats, high foreground rocks or trees, city lights, typography, decorative geometry, glowing lines, radial graphics, photographic borders, graphics, interface, text or watermark. No teal or mint cast, no saturated neon colours or lightning.
```

### Landscape prompt

```text
Use case: photorealistic-natural
Asset type: Full-bleed high-definition landscape photograph for wide screens. The supplied vertical alpine photograph is the approved portrait version. Create a cinematic widescreen LANDSCAPE 16:9 horizontal companion by outpainting this scenery on both sides. Preserve this location and atmosphere: the same dark midnight indigo sky full of pin-sharp scattered stars, the faint Milky Way sweeping from upper-left, the calm alpine lake, delicate horizontal mist, snow-touched blue mountains, a glimmer of pale apricot and dusty mauve just at the horizon, quiet ripples in dark blue water below. Capture much more distant mountain detail on the left and right edges fading into the dark, layered ridges and depth. Restrained, subtle, spiritual, incredibly detailed and realistic long-exposure natural photographic lighting. Keep the centre open, dark and serene, lightly glowing only on the horizon. The waterline must be about 66 percent down the frame. The upper half is mostly dark open sky. The bottom edges fade into very dark midnight blue.
No silhouettes of people, human forms, statues, sun, moon, circles, boats, trees, structures, signs of civilization, foreground rocks, glowing lines, decorative shapes, borders, graphics, interface, text or watermark. No saturated neon colours or teal. Only the photograph in a wide landscape 16:9 format.
```
