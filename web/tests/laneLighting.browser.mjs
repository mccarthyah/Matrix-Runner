import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN,
  headless: true,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 640, height: 640, deviceScaleFactor: 1 },
});
try {
  const page = await browser.newPage();
  await page.goto(`${process.env.TEST_URL || 'http://127.0.0.1:4173'}/tests/laneLighting.html`);
  await page.waitForFunction(() => window.__LIGHTING_RESULT__ || window.__LIGHTING_ERROR__, { timeout: 180000 });
  const error = await page.evaluate(() => window.__LIGHTING_ERROR__);
  assert.equal(error, undefined, error);
  const { results, images } = await page.evaluate(() => window.__LIGHTING_RESULT__);
  const output = new URL('../../test-results/web-lighting/', import.meta.url);
  await mkdir(output, { recursive: true });
  for (const image of images) await writeFile(new URL(`${image.name}.png`, output), Buffer.from(image.data.split(',')[1], 'base64'));
  await writeFile(new URL('results.json', output), JSON.stringify(results, null, 2));
  for (const state of results) {
    console.log(JSON.stringify(state));
    assert.ok((state.frame !== undefined || (Number.isFinite(state.error) && state.error < 0.08))
      && Number.isFinite(state.neon) && state.neon > 0.7,
      `Lighting changed: ${JSON.stringify(state)}`);
  }
  console.log('WEB_LIGHTING_RENDER_TEST_PASS');
} finally {
  await browser.close();
}
