import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const origin = process.argv[2] || 'http://127.0.0.1:3355/';
const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const list = source.split('const ASSETS = [')[1].split('].map')[0];
const assets = [...list.matchAll(/'([^']*)'/g)].map(m => m[1]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
await Promise.all(assets.map(async asset => {
  const response = await fetch(new URL(asset, origin), { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, asset || 'homepage');
  const actual = Buffer.from(await response.arrayBuffer());
  const expected = await readFile(new URL('../' + (asset || 'index.html'), import.meta.url));
  assert.equal(hash(actual), hash(expected), 'Exact served asset: ' + asset);
}));
console.log(`${assets.length} public assets return HTTP 200 and match the local release exactly.`);
