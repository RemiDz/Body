import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Body3DRenderer, decodeBodyGeometry, clampView, BODY_POINTS } from '../js/visual/Body3DRenderer.js';
import { LightTrail } from '../js/visual/BodyLight.js';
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
  for (const part of ['positions', 'normals', 'indices']) {
    const copy = buffer.slice(0);
    decodeBodyGeometry(copy)[part][0] = part === 'indices' ? model.positions.length : NaN;
    assert.throws(() => decodeBodyGeometry(copy), /geometry/);
  }
});

test('a stationary reduced-motion scene renders on sound or capture, without redundant GPU passes', t => {
  const previous = globalThis.document;
  globalThis.document = { hidden: false, body: { classList: { contains: () => false } } };
  t.after(() => { globalThis.document = previous; });
  let draws = 0;
  const renderer = Object.assign(Object.create(Body3DRenderer.prototype), {
    trail: new LightTrail(), idle: true, motionQuery: { matches: true }, intensities: {}, palette: [],
    renderer: { render() { draws++; } }, body: { rotation: { set() {} } },
    view: { pitch: 0, yaw: 0, zoom: 1 }, camera: { zoom: 1 },
    material: { uniforms: {
      motion: { value: 0 }, seconds: { value: 0 },
      lightMode: { value: 0 }, energy: { value: new Float32Array(7) },
      colours: { value: Array.from({ length: 7 }, () => ({ set() {} })) },
    } },
  });
  renderer.draw(0);
  for (let frame = 1; frame <= 60; frame++) renderer.draw(frame * 16.67, false);
  assert.equal(draws, 1);
  renderer.intensities = { heart: .7 };
  renderer.draw(1100, false);
  renderer.draw(1200, false);
  assert.equal(draws, 2);
  renderer.captureCanvas();
  assert.equal(draws, 3);
  globalThis.document.hidden = true;
  renderer.draw(1300);
  assert.equal(draws, 3);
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

test('HD capture uses a bounded temporary drawing buffer and immediately restores the live view', async () => {
  const calls = [];
  const scene = Object.assign(Object.create(Body3DRenderer.prototype), {
    active: true,
    container: { getBoundingClientRect: () => ({ width: 800, height: 1250 }) },
    renderer: {
      getPixelRatio: () => 1,
      domElement: { width: 1600, height: 2500 },
      setViewport: (...args) => assert.deepEqual(args, [0, 0, 800, 1250]),
      setDrawingBufferSize: (w, h, ratio) => calls.push(w * h * ratio * ratio),
    },
    draw: () => calls.push('draw'),
    resize: () => calls.push('restore'),
  });
  scene.captureCanvas(4);
  assert.deepEqual(calls, [4_000_000, 'draw']);
  await Promise.resolve();
  assert.deepEqual(calls, [4_000_000, 'draw', 'restore', 'draw']);
});

test('a fixed WebGL surface keeps its backing store through layout changes and capture', t => {
  const previous = globalThis.window;
  globalThis.window = { innerWidth: 393, innerHeight: 675, devicePixelRatio: 3 };
  t.after(() => { globalThis.window = previous; });
  const box = { width: 360, height: 270 };
  const canvas = {};
  const allocations = [];
  const scene = Object.assign(Object.create(Body3DRenderer.prototype), {
    fixedSurface: true, active: true,
    container: { getBoundingClientRect: () => box },
    renderer: {
      domElement: canvas, setViewport() {},
      setDrawingBufferSize(w, h, ratio) {
        canvas.width = Math.floor(w * ratio);
        canvas.height = Math.floor(h * ratio);
        allocations.push([canvas.width, canvas.height]);
      },
    },
    camera: { position: {}, updateProjectionMatrix() {}, updateMatrixWorld() {} },
    draw() {},
  });
  scene.resize();
  for (const [width, height] of [[360, 370], [360, 295], [388, 330]]) {
    Object.assign(box, { width, height });
    scene.resize();
    assert.equal(scene.camera.aspect, width / height);
    assert.equal(scene.captureCanvas(4), canvas);
  }
  assert.deepEqual(allocations, [[786, 1350]]);
});

test('portrait PNG exports keep side labels inside the image without shrinking 3D', () => {
  for (const [width, height] of [[320, 568], [390, 844], [768, 1024]]) {
    const stage = { width: width - 32, height: height * .42 };
    const fit = Screenshot.stageScale(stage, width, height, false, '2d');
    assert.ok(stage.width * fit <= width * .96 + 1e-6);
    assert.ok(stage.height * fit <= height * .69 + 1e-6);
    assert.ok(Screenshot.stageScale(stage, width, height, false, '3d') > fit);
  }
});

test('2D screenshots include the rendered SVG body', async t => {
  const source = { getBoundingClientRect: () => ({ left: 12, top: 20, width: 250, height: 400 }) };
  const image = {};
  t.mock.method(Screenshot, 'svgImage', async value => { assert.equal(value, source); return image; });
  const calls = [];
  await Screenshot.drawBody({ drawImage(...args) { calls.push(args); } }, { mode: '2d', svgElement: source }, { left: 0, top: 0 });
  assert.deepEqual(calls, [[image, 12, 20, 250, 400]]);
});
