import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const output = new URL('../../test-results/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN,
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 390, height: 844, deviceScaleFactor: 1 },
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${process.env.TEST_URL || 'http://127.0.0.1:4173'}/?test=1`);
  await page.waitForFunction(() => window.__MATRIX_RUNNER__, { timeout: 90000 });
  const samples = await page.evaluate(async () => {
    const game = window.__MATRIX_RUNNER__;
    const samples = [];
    for (let cycle = 0; cycle < 4; cycle++) {
      for (const id of ['operative', 'yiqi', 'police-bot']) {
        await game.selectCharacter(id);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const groups = game.countRunnerGroups();
        if (groups.groups !== 1 || groups.shatterRoots !== 1 || game.getActiveCharacter().id !== id) {
          throw new Error(`Runner replacement failed: ${id} ${JSON.stringify(groups)}`);
        }
      }
      samples.push(game.getRenderMemory());
    }
    return samples;
  });
  console.log('WEB_ROSTER_MEMORY', samples);
  for (const sample of samples.slice(1)) assert.deepEqual(sample, samples[0]);
  for (const [width, height] of [[390, 844], [320, 568], [720, 1280], [1280, 720]]) {
    await page.setViewport({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: fileURLToPath(new URL(`web-menu-${width}.png`, output)) });
    const layout = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const { headY, centerY } = window.__MATRIX_RUNNER__.getSnapshot().visual.runnerScreen;
      return {
        head: (1 - headY) * window.innerHeight / 2, center: (1 - centerY) * window.innerHeight / 2,
        title: rect('h1').bottom, start: rect('#start-button').top,
        credit: rect('#character-credit').bottom, panel: rect('.menu-panel').width,
      };
    });
    if (width < height) {
      assert.ok(layout.title < height * 0.29 && layout.start >= height * 0.56, JSON.stringify(layout));
      assert.ok(layout.head > height * 0.29 && layout.head < layout.center && layout.center < height * 0.56,
        `Runner should be visible in the preview: ${JSON.stringify(layout)}`);
      assert.equal(layout.panel, width);
    } else assert.ok(layout.panel < width / 2);
    assert.ok(layout.credit <= height, JSON.stringify({ width, height, layout }));
  }
  assert.deepEqual(errors, []);
  console.log('WEB_MENU_TEST_PASS');
} finally {
  await browser.close();
}
