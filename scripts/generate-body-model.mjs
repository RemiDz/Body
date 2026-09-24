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
const descends = (name, ancestor) => {
  while (name) { if (name === ancestor) return true; name = rig.bones[name]?.parent; }
  return false;
};
const totalWeight = new Float64Array(vertices.length);
for (const entries of Object.values(weights)) for (const [id, weight] of entries) totalWeight[id] += weight;
const posed = vertices.map(p => [...p]);
for (const side of ['L', 'R']) {
  const shoulder = average(rig.joints[rig.bones['upperarm01.' + side].head]);
  const elbow = average(rig.joints[rig.bones['lowerarm01.' + side].head]);
  const upper = new Float64Array(vertices.length), lower = new Float64Array(vertices.length);
  for (const [name, entries] of Object.entries(weights)) {
    for (const [id, weight] of entries) {
      if (descends(name, 'upperarm01.' + side)) upper[id] += weight;
      if (descends(name, 'lowerarm01.' + side)) lower[id] += weight;
    }
  }
  // Lower the shoulders by 20 degrees and relax the forward bend of the elbows.
  // Bake the weighted pose once; no skeleton or deformation runs on the visitor's device.
  const angle = (side === 'L' ? -1 : 1) * .35;
  const rotateShoulder = p => {
    const x = p[0] - shoulder[0], y = p[1] - shoulder[1];
    return [shoulder[0] + x * Math.cos(angle) - y * Math.sin(angle),
      shoulder[1] + x * Math.sin(angle) + y * Math.cos(angle), p[2]];
  };
  const rotateElbow = p => {
    const y = p[1] - elbow[1], z = p[2] - elbow[2];
    return [p[0], elbow[1] + y * Math.cos(.48) - z * Math.sin(.48),
      elbow[2] + y * Math.sin(.48) + z * Math.cos(.48)];
  };
  for (const id of ids) {
    if (!upper[id]) continue;
    const p = vertices[id], u = upper[id] / totalWeight[id], l = lower[id] / totalWeight[id];
    const a = rotateShoulder(p), b = rotateShoulder(rotateElbow(p));
    posed[id] = p.map((value, axis) => value * (1 - u) + a[axis] * (u - l) + b[axis] * l);
  }
}
const bottom = Math.min(...ids.map(id => posed[id][1]));
const top = Math.max(...ids.map(id => posed[id][1]));
const points = ids.map(id => posed[id].map((value, axis) =>
  (value - (axis === 1 ? bottom : axis === 2 ? .25 : 0)) * 1.8 / (top - bottom)));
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
