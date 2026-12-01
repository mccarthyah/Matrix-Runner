import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import Chromium, { inflate, setupLambdaEnvironment } from '@sparticuz/chromium';

const baseURL = process.env.TEST_URL || 'http://127.0.0.1:4173/?test=1';
const output = new URL('../test-results/', import.meta.url).pathname;
await mkdir(output, { recursive: true });

// Minimal CI containers may not have Chromium's NSS runtime. In that case,
// use the libraries already bundled with @sparticuz/chromium.
if (process.platform === 'linux' && !existsSync('/usr/lib/x86_64-linux-gnu/libnspr4.so')) {
  await inflate(fileURLToPath(new URL('../node_modules/@sparticuz/chromium/bin/al2023.tar.br', import.meta.url)));
  setupLambdaEnvironment('/tmp/al2023/lib');
}

// Avoid racing a freshly started Vite preview in CI.
for (let attempt = 0; attempt < 60; attempt += 1) {
  try {
    const response = await fetch(baseURL);
    if (response.ok) break;
  } catch {
    // The preview is not listening yet.
  }
  if (attempt === 59) throw new Error(`Preview did not become ready at ${baseURL}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
}

const browserArgs = process.env.CHROME_BIN
  ? [
      '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
      '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--headless=new',
    ]
  : [...Chromium.args, '--disable-dev-shm-usage'];
const browser = await puppeteer.launch({
  args: [...browserArgs, '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  executablePath: process.env.CHROME_BIN || await Chromium.executablePath(),
  headless: true,
});

const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

async function snapshot() {
  return page.evaluate(() => window.__MATRIX_RUNNER__.getSnapshot());
}

async function waitForState(state) {
  await page.waitForFunction((expected) => window.__MATRIX_RUNNER__?.getSnapshot().state === expected, { timeout: 30_000 }, state);
}

try {
  await page.goto(baseURL, { waitUntil: 'networkidle0', timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__MATRIX_RUNNER__), { timeout: 60_000 });
  await waitForState('menu');
  const visual = (await snapshot()).visual;
  assert.equal(visual.runnerHead, 'SphereGeometry', 'runner has a volumetric spherical head');
  assert.ok(Math.abs(visual.runnerHeight - 2.75 * 0.75) < 0.0001, 'runner is exactly 25% shorter');
  assert.equal(visual.headRadius, 0.35, 'head radius stays unchanged');
  assert.ok(visual.rainStreams >= 160, 'dense multi-layer glyph rain is active');
  await page.screenshot({ path: `${output}menu.png` });
  assert.equal(await page.$eval('#menu-screen', (node) => node.classList.contains('is-hidden')), false);
  assert.equal(await page.$eval('#error-screen', (node) => node.classList.contains('is-hidden')), true);

  await page.click('#start-button');
  await waitForState('running');
  await page.waitForFunction(() => /^\d{6}$/.test(document.getElementById('score').textContent));
  assert.match(await page.$eval('#speed', (node) => node.textContent), /^\d+\.\d m\/s$/, 'speed keeps one decimal and units');
  assert.match(await page.$eval('#distance', (node) => node.textContent), /^\d{4} m$/, 'distance keeps padding and units');
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPlayer({ invulnerable: true }));
  await page.keyboard.press('ArrowLeft');
  assert.equal((await snapshot()).player.lane, 0, 'keyboard lane input');
  await page.keyboard.press('ArrowRight');
  assert.equal((await snapshot()).player.lane, 1, 'keyboard lane return');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.y > 0.05);
  await page.keyboard.press('KeyS'); // Fast fall from a jump.
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.y === 0, { timeout: 15_000 });
  await page.keyboard.press('KeyS');
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.slideTime > 0);
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.bodyTilt > 0.95 && pose.headTilt < -1.2 && pose.rightKnee < -1.2;
  });
  const slidePose = (await snapshot()).player;
  assert.ok(slidePose.rightKnee < slidePose.leftKnee - 1, 'one knee folds up while the other leg extends');
  assert.ok(slidePose.rightThigh > 0.7, 'raised thigh keeps the bent knee visible');
  await page.screenshot({ path: `${output}slide.png` });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.slideTime === 0);
  await page.screenshot({ path: `${output}gameplay.png` });

  await page.click('#pause-button');
  await waitForState('paused');
  const pausedDistance = (await snapshot()).distance;
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal((await snapshot()).distance, pausedDistance, 'pause freezes distance');
  await page.screenshot({ path: `${output}pause.png` });
  await page.click('#resume-button');
  await waitForState('running');

  // Controlled collision fixtures use the live update/collision path.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 1.2, slideTime: 0, invulnerable: false });
    game.spawn('barrier', 1, 4);
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await snapshot()).state, 'running', 'jump clears barrier');

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0.5, invulnerable: false });
    game.spawn('beam', 1, 4);
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await snapshot()).state, 'running', 'slide clears beam');

  const oldShards = (await snapshot()).shards;
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true });
    game.spawn('shard', 1, 4);
  });
  await page.waitForFunction((old) => window.__MATRIX_RUNNER__.getSnapshot().shards === old + 1, { timeout: 10_000 }, oldShards);

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await waitForState('gameover');
  await page.screenshot({ path: `${output}gameover.png` });
  assert.equal(await page.$eval('#gameover-screen', (node) => node.classList.contains('is-hidden')), false);
  await page.click('#retry-button');
  await waitForState('running');
  assert.equal((await snapshot()).shards, 0, 'restart resets shards');
  assert.ok((await snapshot()).distance < 20, 'restart resets distance');

  // Small-screen layout and touch controls.
  await page.evaluate(() => window.__MATRIX_RUNNER__.menu());
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.screenshot({ path: `${output}mobile-menu.png` });
  const menuBounds = await page.$eval('#start-button', (node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  });
  assert.ok(menuBounds.left >= 0 && menuBounds.right <= 390 && menuBounds.top >= 0 && menuBounds.bottom <= 844, 'mobile start button is visible');
  await page.click('#start-button');
  await waitForState('running');
  assert.equal(await page.$eval('#touch-controls', (node) => node.classList.contains('is-hidden')), false, 'mobile touch controls appear');
  await page.screenshot({ path: `${output}mobile-gameplay.png` });

  // The slide camera must remain lane-relative on a narrow portrait screen.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true });
    game.slide();
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.bodyTilt > 0.85);
  await new Promise((resolve) => setTimeout(resolve, 120));
  const mobileSlide = (await snapshot()).visual.runnerScreen;
  for (const axis of ['headX', 'headY', 'centerX', 'centerY']) {
    const limit = axis.endsWith('X') ? 0.8 : 0.95;
    assert.ok(Math.abs(mobileSlide[axis]) < limit, `far-left mobile slide keeps ${axis} inside the safe frame (got ${mobileSlide[axis]})`);
  }
  await page.screenshot({ path: `${output}mobile-left-slide.png` });

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0, invulnerable: true });
  });
  await new Promise((resolve) => setTimeout(resolve, 350));
  await page.evaluate(() => window.__MATRIX_RUNNER__.slide());
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.bodyTilt > 0.85);
  const mobileRightSlide = (await snapshot()).visual.runnerScreen;
  for (const axis of ['headX', 'headY', 'centerX', 'centerY']) {
    const limit = axis.endsWith('X') ? 0.8 : 0.95;
    assert.ok(Math.abs(mobileRightSlide[axis]) < limit, `far-right mobile slide keeps ${axis} inside the safe frame (got ${mobileRightSlide[axis]})`);
  }
  await page.screenshot({ path: `${output}mobile-right-slide.png` });

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  console.log('BROWSER_TEST_PASS: WebGL/menu/input/jump/slide/pause/barrier/beam/shard/collision/restart/mobile-outer-slides');
  console.log(`Screenshots: ${output}`);
} finally {
  await browser.close();
}
