// Adapt MakeHuman's CC0 human mesh into Sonolux's compact static body asset.
// Run: node scripts/generate-body-model.mjs
// Source assets are pinned, hash-checked and cached locally. No external runtime requests.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const revision = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482';
const upstream = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/' + revision + '/';
const cache = new URL('../.cache/makehuman/', import.meta.url);
await mkdir(cache, { recursive: true });
async function source(name, path, hash) {
  const file = new URL(name, cache);
  let bytes;
  try { bytes = await readFile(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(upstream + path, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Model source download failed: ' + path);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('Model source changed: ' + name);
  await writeFile(file, bytes);
  return bytes.toString('utf8');
}
const [obj, rigText, weightsText, licence, adultTarget] = await Promise.all([
  source('base.obj', 'makehuman/data/3dobjs/base.obj', '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c'),
  source('default.mhskel', 'makehuman/data/rigs/default.mhskel', '99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24'),
  source('default_weights.mhw', 'makehuman/data/rigs/default_weights.mhw', '0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625'),
  source('LICENSE.ASSETS.md', 'LICENSE.ASSETS.md', 'f6089cba01cb570a24712b41ab8a586ccd3cc5ef53dc266ca50b95c288956d2c'),
  source('caucasian-male-young.target', 'makehuman/data/targets/macrodetails/caucasian-male-young.target', '70e228ba7164737dae664454394536fc5935fa48d333c1a97d77e2dc6eacc5f5'),
]);
const rig = JSON.parse(rigText), weights = JSON.parse(weightsText).weights;
const vertices = [], faces = [];
let group = '';
for (const line of obj.split(/\r?\n/)) {
  const fields = line.trim().split(/\s+/);
  if (fields[0] === 'v') vertices.push(fields.slice(1).map(Number));
  else if (fields[0] === 'g') group = fields[1];
  else if (fields[0] === 'f' && group === 'body') faces.push(fields.slice(1).map(s => parseInt(s, 10) - 1));
}
// Apply the adult proportion target before posing, including the rig markers.
// The presentation is an abstract sound figure; it does not render skin or sex-specific detail.
for (const line of adultTarget.split(/\r?\n/)) {
  if (!/^\d/.test(line)) continue;
  const [id, ...offset] = line.trim().split(/\s+/).map(Number);
  for (let axis = 0; axis < 3; axis++) vertices[id][axis] += offset[axis];
}
// Export the actual surface only: no rig markers, clothing cages or other helper meshes.
const ids = [...new Set(faces.flat())];
const remap = new Map(ids.map((id, i) => [id, i]));
const average = list => [0, 1, 2].map(axis => list.reduce((sum, id) => sum + vertices[id][axis], 0) / list.length);
// Bake a calm standing pose with the source rig's weights. The arms hang closer
// to the torso, fingers rest together, and the feet sit approximately under the hips.
const unit = vector => { const length = Math.hypot(...vector); return vector.map(v => v / length); };
const bonePoint = (name, end = 'head') => average(rig.joints[rig.bones[name][end]]);
const boneDirection = name => unit(bonePoint(name, 'tail').map((v, i) => v - bonePoint(name)[i]));
const poses = new Map();
function rotation(name, axis, angle) {
  const list = poses.get(name) || [];
  list.push({ pivot: bonePoint(name), axis: unit(axis), angle }); poses.set(name, list);
}
function aim(name, direction, strength) {
  const from = boneDirection(name), to = unit(from.map((v, i) => v * (1 - strength) + direction[i] * strength));
  const axis = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]];
  if (Math.hypot(...axis) < 0.0001) return;
  rotation(name, axis, Math.acos(Math.max(-1, Math.min(1, from.reduce((sum, v, i) => sum + v * to[i], 0)))));
}
for (const side of ['L', 'R']) {
  const sign = side === 'L' ? 1 : -1;
  poses.set('clavicle.' + side, [{ offset: [0, -.10, 0] }]);
  rotation('upperarm01.' + side, [0, 0, 1], -sign * .52);
  rotation('lowerarm01.' + side, [1, 0, 0], .62);
  rotation('wrist.' + side, [1, 0, 0], .28);
  // Bring the legs inward and counter-rotate the feet so their soles stay level.
  rotation('upperleg01.' + side, [0, 0, 1], -sign * .08);
  rotation('foot.' + side, [0, 0, 1], sign * .08);
  const relaxedDirection = boneDirection('finger3-1.' + side);
  for (const finger of [2, 3, 4, 5]) aim('finger' + finger + '-1.' + side, relaxedDirection, .65);
  aim('finger1-1.' + side, relaxedDirection, .48);
}
function transform(point, operation) {
  if (operation.offset) return point.map((v, i) => v + operation.offset[i]);
  const { pivot, axis: a, angle } = operation;
  const p = point.map((v, i) => v - pivot[i]);
  const dot = p.reduce((sum, v, i) => sum + v * a[i], 0), c = Math.cos(angle), s = Math.sin(angle);
  const cross = [a[1] * p[2] - a[2] * p[1], a[2] * p[0] - a[0] * p[2], a[0] * p[1] - a[1] * p[0]];
  return p.map((v, i) => pivot[i] + v * c + cross[i] * s + a[i] * dot * (1 - c));
}
const posed = vertices.map(() => [0, 0, 0]), totalWeight = new Float64Array(vertices.length);
for (const [bone, entries] of Object.entries(weights)) {
  const operations = [];
  for (let ancestor = bone; ancestor; ancestor = rig.bones[ancestor]?.parent) {
    operations.push(...(poses.get(ancestor) || []));
  }
  for (const [id, weight] of entries) {
    const point = operations.reduce(transform, vertices[id]);
    for (let axis = 0; axis < 3; axis++) posed[id][axis] += point[axis] * weight;
    totalWeight[id] += weight;
  }
}
for (const id of ids) posed[id] = totalWeight[id] ? posed[id].map(v => v / totalWeight[id]) : vertices[id];
const bottom = Math.min(...ids.map(id => posed[id][1]));
const top = Math.max(...ids.map(id => posed[id][1]));
const points = ids.map(id => posed[id].map((value, axis) =>
  (value - (axis === 1 ? bottom : axis === 2 ? .25 : 0)) * 1.8 / (top - bottom)));
// A neutral resting expression: ease the brow ridge and downturned lip corners.
// Millimetre-scale, smooth displacements affect only the front of the face;
// the accepted body coordinates and standing pose stay unchanged.
const smooth = (low, high, value) => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
for (const point of points) {
  const [x, y, z] = point, ax = Math.abs(x);
  const face = smooth(1.590, 1.605, y) * smooth(.075, .108, z);
  if (!face) continue;
  const patch = (cx, cy, sx, sy) => Math.exp(-.5 * (((ax - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));
  const innerBrow = patch(.018, 1.710, .018, .018);
  const browRidge = patch(.030, 1.709, .023, .014);
  const mouthCorner = patch(.024, 1.620, .011, .018) * smooth(.010, .020, ax);
  point[1] += face * (.004 * innerBrow + .004 * mouthCorner);
  point[2] -= face * .002 * browRidge;
}
const triangles = [];
for (const face of faces) for (let j = 1; j < face.length - 1; j++) {
  triangles.push([face[0], face[j], face[j + 1]].map(id => remap.get(id)));
}
const normals = points.map(() => [0, 0, 0]);
for (const triangle of triangles) {
  const [p, q, r] = triangle.map(id => points[id]);
  const u = q.map((n, i) => n - p[i]), v = r.map((n, i) => n - p[i]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  for (const id of triangle) for (let axis = 0; axis < 3; axis++) normals[id][axis] += n[axis];
}
const positions = new Float32Array(points.flat());
const smoothNormals = new Float32Array(normals.flatMap(n => {
  const length = Math.hypot(...n);
  if (!length) throw new Error('Invalid body normal');
  return n.map(value => value / length);
}));
const indices = new Uint32Array(triangles.flat());
const header = new Uint32Array([0x534f4e4f, 1, points.length, indices.length]);
const output = Buffer.concat([Buffer.from(header.buffer), Buffer.from(positions.buffer),
  Buffer.from(smoothNormals.buffer), Buffer.from(indices.buffer)]);
await writeFile(new URL('../assets/body3d.bin', import.meta.url), output);
await mkdir(new URL('../assets/licenses/', import.meta.url), { recursive: true });
await writeFile(new URL('../assets/licenses/makehuman-cc0.txt', import.meta.url), licence);
console.log(JSON.stringify({ vertices: points.length, triangles: triangles.length, bytes: output.length, source: revision }));
