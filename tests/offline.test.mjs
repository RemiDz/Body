import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile, access } from 'node:fs/promises';
const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');

function worker(overrides = {}, scope = 'https://sonolux.app/') {
  const handlers = {}, timers = [], deleted = [];
  const context = vm.createContext({
    URL, Request, Response, Promise,
    self: { registration: { scope }, location: { origin: 'https://sonolux.app' },
      addEventListener: (event, handler) => { handlers[event] = handler; },
      skipWaiting: async () => {}, clients: { claim: async () => {} } },
    caches: { keys: async () => ['resonance-v1.6.0', 'resonance-v1.8.0', 'resonance-v1.9.0', 'resonance-v1.9.1', 'resonance-v1.9.2', 'another-app'],
      delete: async name => deleted.push(name), match: async () => undefined,
      open: async () => ({ put: async () => {}, match: async () => undefined, addAll: async () => {} }) },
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
  for (const asset of ['body3d.bin', 'lake-portrait.webp', 'lake-wide.webp']) {
    assert.ok(assets.some(a => a.endsWith('/assets/' + asset)));
  }
  assert.ok(assets.some(a => a.endsWith('/js/vendor/three/three.core.min.js')));
  assert.ok(assets.some(a => a.endsWith('/js/visual/BodyView.js')));
});

test('updating Sonolux only removes its own old caches', async () => {
  const w = worker(); let done;
  w.handlers.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(w.deleted, ['resonance-v1.6.0', 'resonance-v1.8.0', 'resonance-v1.9.0', 'resonance-v1.9.1']);
});

test('an uncached request on a stalled network gets a finite response', async () => {
  const w = worker(); let response;
  w.handlers.fetch({ request: new Request('https://sonolux.app/assets/body3d.bin'),
    waitUntil() {}, respondWith: promise => { response = promise; } });
  w.timers[0]();
  assert.equal((await response).status, 503);
});

test('a rejected network request falls back to a cached asset', async () => {
  const w = worker({ fetch: async () => { throw new Error('offline'); },
    caches: { open: async () => ({ match: async () => new Response('cached body', { status: 200 }) }) } });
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


test('only app assets are intercepted and a sub-path has an isolated cache', async () => {
  const w = worker({}, 'https://sonolux.app/studio/');
  for (const address of ['other/app.js', 'studio/unrelated', 'studio/assets/song.wav',
    'studio/js/app.js?custom', 'studio-other/js/app.js']) {
    w.handlers.fetch({ request: new Request('https://sonolux.app/' + address),
      respondWith() { assert.fail(address); } });
  }
  w.handlers.fetch({ request: new Request('blob:https://sonolux.app/123'),
    respondWith() { assert.fail('local file'); } });
  let done;
  w.handlers.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(w.deleted, []);
});

test('a transient hosting failure uses this version’s cache and preserves the original error on miss', async () => {
  let hit = true;
  const w = worker({ fetch: async () => new Response('hosting error', {status: 502}),
    caches: { open: async name => {
      assert.equal(name, 'resonance-v1.9.2');
      return { match: async () => hit ? new Response('cached') : undefined };
    } } });
  const request = new Request('https://sonolux.app/js/app.js');
  let response;
  const event = { request, waitUntil() {}, respondWith: promise => { response = promise; } };
  w.handlers.fetch(event);
  assert.equal(await (await response).text(), 'cached');
  hit = false;
  w.handlers.fetch(event);
  assert.equal((await response).status, 502);
});

test('the offline shell contains every application module, local stylesheet and matching version', async () => {
  const { context } = worker();
  const assets = [...vm.runInContext('ASSETS', context)];
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('Sonolux ' + vm.runInContext('CACHE_NAME', context).split('-').at(-1)));
  for (const asset of assets) {
    if (!asset.endsWith('.js') && !asset.endsWith('.css') && !asset.endsWith('index.html')) continue;
    const source = await readFile(new URL('..' + new URL(asset).pathname, import.meta.url), 'utf8');
    for (const match of source.matchAll(/(?:from\s*|import\s*\(|url\(|(?:src|srcset|href)=)['"]([^'"]+)['"]/g)) {
      if (!/\.(?:css|js|svg|json|webp)$/.test(match[1])) continue;
      const path = new URL(match[1], asset).href;
      assert.ok(assets.includes(path), 'missing precache asset ' + path);
    }
  }
});
