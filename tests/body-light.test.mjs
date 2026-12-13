import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Ray, Vector3 } from '../js/vendor/three/three.module.min.js';
import { BODY_POINTS, decodeBodyGeometry } from '../js/visual/Body3DRenderer.js';
import { BodyRenderer } from '../js/visual/BodyRenderer.js';
import { LightTrail } from '../js/visual/BodyLight.js';
import { SpectrumArc } from '../js/visual/SpectrumArc.js';

test('every projected light is inside the body and centred between the front and back faces', async () => {
  const bytes = await readFile(new URL('../assets/body3d.bin', import.meta.url));
  const { positions, indices } = decodeBodyGeometry(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), point = new Vector3();
  for (const [region, [x, y, z]] of Object.entries(BODY_POINTS)) {
    // Offset by a few micrometres to avoid double hits on a centre seam.
    const ray = new Ray(new Vector3(x + .000013, y, -1), new Vector3(0, 0, 1));
    const hits = [];
    for (let i = 0; i < indices.length; i += 3) {
      a.fromArray(positions, indices[i] * 3);
      b.fromArray(positions, indices[i + 1] * 3);
      c.fromArray(positions, indices[i + 2] * 3);
      if (ray.intersectTriangle(a, b, c, false, point)) hits.push(point.z);
    }
    const front = Math.max(...hits), back = Math.min(...hits);
    assert.ok(hits.filter(d => d < z).length % 2, region + ' must be inside the model');
    assert.ok(Math.min(z - back, front - z) > .025, region + ' must clear the surface');
    assert.ok(Math.abs((front + back) / 2 - z) < .003, region + ' must be near the midpoint');
  }
});

const colours = [{ r: 1, g: 0, b: 0 }, { r: 0, g: 0, b: 1 }];
const sample = (trail, i) => Array.from(trail.data.slice(4 * i, 4 * (i + 1)));

test('a change of note travels down to the base in 400 ms at different display rates', () => {
  for (const hz of [15, 30, 60, 120]) {
    const trail = new LightTrail();
    for (let frame = 0; frame <= hz; frame++) {
      const ms = frame * 1000 / hz;
      trail.update(ms, ms < 800 ? [1, 0] : [0, .6], colours, false);
    }
    assert.deepEqual(sample(trail, 0), [0, 0, 255, 153]);
    assert.deepEqual(sample(trail, 12), [255, 0, 0, 255]);
    trail.update(1000, [0, .6], colours, false);
    assert.deepEqual(sample(trail, 12), [255, 0, 0, 255], 'a screenshot must not advance the ripple');
    trail.update(2200, [0, 0], colours, false);
    assert.ok(trail.data.every(v => !v), 'silence clears every part of the floor');
    trail.dispose();
  }
});

test('motion reduction shows the level immediately and a seek removes the previous colour', () => {
  const trail = new LightTrail();
  trail.update(0, [0, .5], colours, true);
  assert.deepEqual(sample(trail, 0), [0, 0, 255, 128]);
  assert.deepEqual(sample(trail, 28), sample(trail, 0));
  trail.update(40, [0, 0], colours, true);
  assert.ok(trail.data.every(v => !v));
  trail.update(80, [1, 0], colours, false);
  trail.reset();
  trail.update(140, [0, 1], colours, false);
  assert.ok(trail.data.every((v, i) => i % 4 !== 0 || !v));
  assert.deepEqual(sample(trail, 12), [0, 0, 0, 0]);
  trail.dispose();
});

test('3D spectrum waves disappear in silence and move up for higher bands', () => {
  const arc = Object.assign(Object.create(SpectrumArc.prototype), {
    numBands: 64, smoothedData: Array(64).fill(0)
  });
  const side = x => Array.from({ length: 7 }, (_, i) => ({ x, y: 430 - 54 * i }));
  const paths = () => arc.spectrumWaves(side(195), side(117), 320);
  assert.deepEqual(paths(), { left: '', right: '' });
  arc.smoothedData[3] = .8;
  const bass = paths();
  arc.smoothedData[3] = 0;
  arc.smoothedData[56] = .8;
  const high = paths();
  const y = data => Number(data.match(/^M[\d.]+ ([\d.]+)c/)[1]);
  assert.ok(y(high.right) < y(bass.right));
  assert.equal(y(high.right), y(high.left));
  assert.doesNotMatch(high.left + high.right, /NaN|undefined|Infinity/);
});

test('the 2D floor follows the strongest active region and settles in silence', () => {
  const children = Array.from({ length: 3 }, () => ({ style: {}, setAttribute(k, v) { this[k] = v; } }));
  const ground = { style: {}, children };
  const view = Object.assign(Object.create(BodyRenderer.prototype), {
    ground, regions: { root: { glowHex: '#ff4444' }, heart: { glowHex: '#00ff99' } }
  });
  view.updateGround({ root: .5, heart: .2 });
  assert.equal(ground.style.stroke, '#ff4444');
  assert.equal(ground.style.opacity, '0.7');
  assert.ok(children[1].rx >= 12 && children[1].rx <= 39);
  view.updateGround({ heart: .8 });
  assert.equal(ground.style.stroke, '#00ff99');
  view.updateGround({});
  assert.equal(ground.style.opacity, '0');
});
