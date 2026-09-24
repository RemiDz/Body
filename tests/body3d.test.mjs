import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeBodyGeometry, clampView, BODY_POINTS } from '../js/visual/Body3DRenderer.js';
import { Screenshot } from '../js/ui/Screenshot.js';

const bytes = await readFile(new URL('../assets/body3d.bin', import.meta.url));
const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const model = decodeBodyGeometry(buffer);

test('the body is a bounded, finite 3D mesh within the mobile triangle budget', () => {
  assert.ok(model.indices.length / 3 < 60000);
  assert.ok(model.positions.every(Number.isFinite));
  assert.ok(model.normals.every(Number.isFinite));
  assert.ok(model.indices.every(i => i < model.positions.length / 3));
  for (let i = 0; i < model.normals.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(...model.normals.subarray(i, i + 3)) - 1) < .001);
  }
  const extents = [0, 1, 2].map(axis => {
    let min = Infinity, max = -Infinity;
    for (let i = axis; i < model.positions.length; i += 3) {
      min = Math.min(min, model.positions[i]); max = Math.max(max, model.positions[i]);
    }
    return max - min;
  });
  assert.ok(extents[0] > .45 && extents[0] < .9);
  assert.ok(extents[1] > 1.7 && extents[1] < 1.9);
  assert.ok(extents[2] > .16 && extents[2] < .4, 'body has actual depth');
});

test('the mannequin is one connected, watertight surface', () => {
  const edges = new Map();
  const parents = Array.from({ length: model.positions.length / 3 }, (_, i) => i);
  const root = i => { while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; } return i; };
  for (let i = 0; i < model.indices.length; i += 3) {
    const tri = [...model.indices.subarray(i, i + 3)];
    for (let j = 0; j < 3; j++) {
      const a = tri[j], b = tri[(j + 1) % 3], key = a < b ? a + ':' + b : b + ':' + a;
      edges.set(key, (edges.get(key) || 0) + 1); parents[root(a)] = root(b);
    }
  }
  assert.ok([...edges.values()].every(count => count === 2));
  assert.equal(new Set(parents.map((_, i) => root(i))).size, 1);
});

test('damaged models fail before allocating a graphics scene', () => {
  assert.throws(() => decodeBodyGeometry(new ArrayBuffer(4)), /Incomplete/);
  assert.throws(() => decodeBodyGeometry(new ArrayBuffer(16)), /Invalid/);
  assert.throws(() => decodeBodyGeometry(buffer.slice(0, -4)), /Invalid/);
});

test('all seven sound regions have ordered 3D anchors', () => {
  const points = Object.values(BODY_POINTS);
  assert.equal(points.length, 7);
  assert.ok(points.every(p => p.every(Number.isFinite)));
  assert.ok(points.slice(1).every((p, i) => p[1] > points[i][1]));
});

test('drag and zoom limits keep the body upright and recoverable', () => {
  assert.deepEqual(clampView({ yaw: 3, pitch: 9, zoom: 10 }), { yaw: 3, pitch: .42, zoom: 1.6 });
  assert.deepEqual(clampView({ yaw: NaN, pitch: -9, zoom: .1 }), { yaw: 0, pitch: -.42, zoom: .85 });
});

test('3D screenshots contain a freshly rendered body canvas at its real position', async () => {
  const calls = [];
  const source = { getBoundingClientRect: () => ({ left: 30, top: 80, width: 300, height: 450 }) };
  const renderer = { mode: '3d', three: { captureCanvas() { calls.push('render'); return source; } } };
  await Screenshot.drawBody({ drawImage(...args) { calls.push(args); } }, renderer, { left: 10, top: 20 });
  assert.deepEqual(calls, ['render', [source, 20, 60, 300, 450]]);
});

test('2D screenshots include the rendered SVG body', async t => {
  const source = { getBoundingClientRect: () => ({ left: 12, top: 20, width: 250, height: 400 }) };
  const image = {};
  t.mock.method(Screenshot, 'svgImage', async value => { assert.equal(value, source); return image; });
  const calls = [];
  await Screenshot.drawBody({ drawImage(...args) { calls.push(args); } }, { mode: '2d', svgElement: source }, { left: 0, top: 0 });
  assert.deepEqual(calls, [[image, 12, 20, 250, 400]]);
});
