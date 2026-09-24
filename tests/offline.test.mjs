import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile, access } from 'node:fs/promises';
const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');

function worker(overrides = {}) {
  const handlers = {}, timers = [], deleted = [];
  const scope = 'https://sonolux.app/';
  const context = vm.createContext({
    URL, Request, Response, Promise,
    self: { registration: { scope }, location: { origin: 'https://sonolux.app' },
      addEventListener: (event, handler) => { handlers[event] = handler; },
      skipWaiting: async () => {}, clients: { claim: async () => {} } },
    caches: { keys: async () => ['resonance-v1.6.0', 'resonance-v1.8.0', 'another-app'],
      delete: async name => deleted.push(name), match: async () => undefined,
      open: async () => ({ put: async () => {}, addAll: async () => {} }) },
    fetch: () => new Promise(() => {}),
    setTimeout: callback => { timers.push(callback); return timers.length; }, clearTimeout: () => {},
    ...overrides,
  });
  vm.runInContext(source, context);
  return { context, handlers, timers, deleted };
}

test('offline installation includes every local 3D dependency', async () => {
  const { context } = worker();
  const assets = [...vm.runInContext('ASSETS', context)];
  for (const asset of assets) {
    const pathname = new URL(asset).pathname.slice(1);
    if (pathname) await access(new URL('../' + pathname, import.meta.url));
  }
  assert.ok(assets.some(a => a.endsWith('/assets/body3d.bin')));
  assert.ok(assets.some(a => a.endsWith('/js/vendor/three/three.core.min.js')));
  assert.ok(assets.some(a => a.endsWith('/js/visual/BodyView.js')));
});

test('updating Sonolux only removes its own old caches', async () => {
  const w = worker(); let done;
  w.handlers.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(w.deleted, ['resonance-v1.6.0']);
});

test('an uncached request on a stalled network gets a finite response', async () => {
  const w = worker(); let response;
  w.handlers.fetch({ request: new Request('https://sonolux.app/assets/missing.bin'),
    waitUntil() {}, respondWith: promise => { response = promise; } });
  w.timers[0]();
  assert.equal((await response).status, 503);
});

test('a rejected network request falls back to a cached asset', async () => {
  const w = worker({ fetch: async () => { throw new Error('offline'); },
    caches: { match: async () => new Response('cached body', { status: 200 }) } });
  let response;
  w.handlers.fetch({ request: new Request('https://sonolux.app/assets/body3d.bin'),
    waitUntil() {}, respondWith: promise => { response = promise; } });
  assert.equal(await (await response).text(), 'cached body');
});

test('cross-origin requests are not intercepted', () => {
  const w = worker(); let intercepted = false;
  w.handlers.fetch({ request: new Request('https://sonolux.app.example.invalid/font'),
    waitUntil() {}, respondWith() { intercepted = true; } });
  assert.equal(intercepted, false);
});
