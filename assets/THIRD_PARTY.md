# Sonolux 3D body asset

The detailed human surface and pose data are adapted from MakeHuman Community's bundled graphical assets, released under **CC0 1.0 Universal**. This repository uses their data assets, not MakeHuman application code.

- Source revision: [a8bc2d54ff0ac92e78ff71431b1023eda42bf482](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482).
- Source files: `makehuman/data/3dobjs/base.obj`, `makehuman/data/rigs/default.mhskel`, `makehuman/data/rigs/default_weights.mhw`, and `makehuman/data/targets/macrodetails/caucasian-male-young.target`.
- Asset copyright acknowledgements: Data Collection AB, Joel Palmius and Jonas Hauquier. The [upstream licence](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.md) explicitly covers the base mesh and bundled graphical assets with CC0.
- Full CC0 text: [makehuman-cc0.txt](licenses/makehuman-cc0.txt).
- Adaptation: retain the body surface, apply the adult proportion target, remove all helper geometry, bake a calm standing pose with lowered shoulders, hanging hands, relaxed fingers and feet under the hips, normalize height to 1.8 metres, soften the inner brow and mouth corners with local millimetre-scale displacements, triangulate and calculate smooth vertex normals. No skin textures are used. Sonolux renders the figure as a translucent blue contour surface with no specular highlights, retaining its sound-region colours. A depth prepass restricts the colour pass to the nearest outer surface, preventing enclosed mouth and eye geometry from showing through the face.
- Output: `body3d.bin`, 13,380 vertices, 26,756 triangles, 642,208 bytes.
- Rebuild: `node scripts/generate-body-model.mjs`. Sources are pinned and SHA-256 checked; the first rebuild needs network access unless `.cache/makehuman/` is populated.

Three.js is distributed separately under the MIT licence in `js/vendor/three/LICENSE`.
