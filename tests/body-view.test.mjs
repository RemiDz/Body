import test from 'node:test';
import assert from 'node:assert/strict';
import { BodyView } from '../js/visual/BodyView.js';

function makeView() {
  const view = Object.create(BodyView.prototype);
  const saved = new Map();
  globalThis.localStorage = { setItem: (k, v) => saved.set(k, v) };
  Object.assign(view, {
    mode: '2d', requestId: 0, destroyed: false, isLoaded: false,
    currentIntensities: { heart: .6 }, buttons: {}, status: { textContent: '' },
    container: { parentElement: { classList: { toggle() {} } }, setAttribute() {} },
    sceneContainer: { hidden: true, remove() {} },
    three: { setActive(active) { this.active = active; }, destroy() { this.destroyed = true; },
      motionQuery: { matches: false } },
    threePromise: Promise.resolve(),
  });
  return { view, saved };
}

test('switching to 3D retains the current sound state and saves the preference', async () => {
  const { view, saved } = makeView();
  await view.selectMode('3d');
  assert.equal(view.mode, '3d');
  assert.equal(view.sceneContainer.hidden, false);
  assert.equal(view.three.active, true);
  assert.equal(view.three.intensities.heart, .6);
  assert.equal(saved.get('sonolux-body-view'), '3d');
});

test('choosing 2D while the model loads prevents a late switch back to 3D', async () => {
  const { view } = makeView(); let resolve;
  view.threePromise = new Promise(r => { resolve = r; });
  const loading = view.selectMode('3d');
  await view.selectMode('2d'); resolve(); await loading;
  assert.equal(view.mode, '2d');
  assert.equal(view.three.active, false);
  assert.equal(view.sceneContainer.hidden, true);
});

test('a graphics failure returns to the working 2D view and releases resources', () => {
  const { view } = makeView();
  const renderer = view.three;
  view.mode = '3d';
  view.fallback(new Error('Context lost'));
  assert.equal(view.mode, '2d');
  assert.equal(renderer.active, false);
  assert.equal(renderer.destroyed, true);
  assert.equal(view.three, null);
  assert.match(view.status.textContent, /2D body is ready/);
});

test('blocked browser storage does not prevent changing views', async () => {
  const { view } = makeView();
  globalThis.localStorage = { setItem() { throw new Error('Storage blocked'); } };
  await view.selectMode('3d');
  assert.equal(view.mode, '3d');
});

test('a failed 3D load after choosing 2D releases its resources and permits retry', async () => {
  const { view } = makeView();
  const renderer = view.three;
  let reject;
  view.threePromise = new Promise((_, fail) => { reject = fail; });
  const loading = view.selectMode('3d');
  await view.selectMode('2d');
  const message = view.status.textContent;
  reject(new Error('Model timed out'));
  await loading;
  assert.equal(view.mode, '2d');
  assert.equal(renderer.destroyed, true);
  assert.equal(view.threePromise, null);
  assert.equal(view.status.textContent, message);
});
