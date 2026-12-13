/** Optional end-to-end check using Playwright's Chromium and a synthetic microphone. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3355/';
const browser = await chromium.launch({ args: [
  '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream', '--mute-audio'
] });

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', request => {
    const url = request.url();
    if (/^https?:/.test(url) && !url.startsWith(origin)) errors.push('External request to ' + url);
  });
  const click = selector => page.locator(selector).click();
  const ready = () => page.waitForFunction(() => window.resonanceApp?.isInitialized);
  const note = expected => page.waitForFunction(value =>
    document.querySelector('#freqNote').textContent === value, expected);
  const download = async selector => {
    const result = page.waitForEvent('download');
    await click(selector);
    return readFile(await (await result).path());
  };

  await page.goto(origin);
  await ready();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await ready();
  await page.waitForFunction(() => window.resonanceApp.bodyRenderer.mode === '3d');
  const checkLake = async name => {
    const lake = page.locator('#lakeImage');
    await lake.evaluate(image => image.decode());
    assert.ok(await lake.evaluate((image, file) => image.currentSrc.endsWith(file), name));
  };
  await checkLake('lake-wide.webp');
  await click('#demoBtn');
  await page.waitForFunction(() => window.resonanceApp.isRunning);
  await click('#recordBtn');
  await note('C2');
  await page.waitForFunction(() => Number(document.querySelector('#spectrumTrace').getAttribute('opacity')) > .38);
  await page.waitForFunction(() => {
    const scene = window.resonanceApp.bodyRenderer.three;
    return scene.trail.data[3] > 0 && scene.trail.data[3] === scene.trail.data[51]
      && scene.material.uniforms.motion.value === 0;
  });
  const canvas = page.locator('.body-3d-canvas');
  for (let i = 0; i < 13; i++) await canvas.press('ArrowRight');
  await page.waitForFunction(() => Math.abs(window.resonanceApp.bodyRenderer.three.view.yaw - Math.PI / 2) < .02);
  for (const pitch of ['C3', 'G3', 'E4', 'A4', 'C5', 'C6']) await note(pitch);
  await page.waitForSelector('.session-summary-overlay[open]');
  const session = JSON.parse((await download('.summary-export-btn')).toString());
  assert.ok(session.totalDurationMs > 11000 && session.totalDurationMs < 17000);
  assert.ok(session.frequencyHistory.length >= 15);
  await page.keyboard.press('Escape');
  await click('#fileToggleBtn');
  await note('C2');
  await click('#fileToggleBtn');
  await page.waitForFunction(() => window.resonanceApp._filePaused);
  await page.waitForFunction(() => window.resonanceApp.bodyRenderer.three.trail.data.every(v => !v));
  await page.setViewportSize({ width: 390, height: 844 });
  await click('#body2dBtn');
  await checkLake('lake-portrait.webp');
  await page.locator('#fileSeek').evaluate(input => {
    input.value = '6.1';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  });
  await click('#fileToggleBtn');
  await note('E4');
  await page.waitForFunction(() => Number(document.querySelector('#ground-pulse').style.opacity) > .1);
  const png = await download('#screenshotBtn');
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 780);
  assert.equal(png.readUInt32BE(20), 1688);
  await click('#fileCloseBtn');
  await context.setOffline(false);
  await click('#mainBtn');
  await page.waitForFunction(() => window.resonanceApp.isRunning && !window.resonanceApp._fileElement);
  await click('#settingsBtn');
  await click('#calibrateBtn');
  await page.waitForFunction(() => !document.querySelector('#calibrateBtn').disabled);
  assert.match(await page.locator('#calibrationStatus').textContent(), /Set to .* dB/);
  await click('#instrumentGuideBtn');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.instrument-guide-overlay', { state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'instrumentGuideBtn');
  await page.keyboard.press('Escape');
  await click('#mainBtn');
  assert.deepEqual(errors, []);
  console.log('Both offline lake images, spectrum meter, seven notes, side view, both floor effects, recording, JSON, replay, seek, PNG, simulated microphone and focus passed.');
} finally {
  await browser.close();
}
