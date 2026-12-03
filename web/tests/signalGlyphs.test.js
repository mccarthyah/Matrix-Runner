import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNAL_GLYPHS, SIGNAL_FRAME, drawSignalGlyph } from '../src/signalGlyphs.js';

test('SIGNAL//18 contains 18 distinct, named original glyphs', () => {
  assert.equal(SIGNAL_GLYPHS.length, 18);
  assert.equal(new Set(SIGNAL_GLYPHS.map((glyph) => glyph.id)).size, 18);
  assert.equal(new Set(SIGNAL_GLYPHS.map((glyph) => JSON.stringify(glyph.strokes))).size, 18);
  for (const glyph of SIGNAL_GLYPHS) {
    assert.match(glyph.id, /^[a-z]+$/);
    assert.ok(glyph.strokes.length >= 2, `${glyph.id} has a multi-stroke construction`);
  }
});

test('all vector geometry remains inside the shared design cell', () => {
  assert.equal(SIGNAL_FRAME.length, 4);
  for (const path of [...SIGNAL_FRAME, ...SIGNAL_GLYPHS.flatMap((glyph) => glyph.strokes)]) {
    assert.ok(path.length >= 2);
    for (const [x, y] of path) {
      assert.ok(Number.isFinite(x) && x >= 0 && x <= 100);
      assert.ok(Number.isFinite(y) && y >= 0 && y <= 100);
    }
  }
  for (const glyph of SIGNAL_GLYPHS) {
    for (const [x, y, radius] of glyph.dots) {
      assert.ok(x >= radius && x <= 100 - radius);
      assert.ok(y >= radius && y <= 100 - radius);
      assert.ok(radius > 0 && radius < 10);
    }
  }
});

function recordingContext() {
  const calls = [];
  return {
    calls,
    globalAlpha: 1,
    save: () => calls.push(['save']),
    restore: () => calls.push(['restore']),
    translate: (...args) => calls.push(['translate', ...args]),
    scale: (...args) => calls.push(['scale', ...args]),
    beginPath: () => calls.push(['beginPath']),
    moveTo: (...args) => calls.push(['moveTo', ...args]),
    lineTo: (...args) => calls.push(['lineTo', ...args]),
    arc: (...args) => calls.push(['arc', ...args]),
    stroke: () => calls.push(['stroke']),
    fill: () => calls.push(['fill']),
    fillText: () => calls.push(['fillText']),
  };
}

test('the runtime renderer traces vectors and never falls back to a font', () => {
  const context = recordingContext();
  drawSignalGlyph(context, 0, 48, 42, 57, '#59baff', 3);
  assert.equal(context.calls.filter(([name]) => name === 'stroke').length,
    SIGNAL_FRAME.length + SIGNAL_GLYPHS[0].strokes.length);
  assert.equal(context.calls.filter(([name]) => name === 'fill').length, SIGNAL_GLYPHS[0].dots.length);
  assert.equal(context.calls.some(([name]) => name === 'fillText'), false);
  assert.deepEqual(context.calls[0], ['save']);
  assert.deepEqual(context.calls.at(-1), ['restore']);
  assert.deepEqual(context.calls.find(([name]) => name === 'translate'), ['translate', 19.5, 13.5]);
});

test('glyph indexing wraps in both directions for rain and recovery reuse', () => {
  const first = recordingContext();
  const wrapped = recordingContext();
  drawSignalGlyph(first, 0, 50, 50, 100, '#fff');
  drawSignalGlyph(wrapped, -18, 50, 50, 100, '#fff');
  assert.deepEqual(wrapped.calls, first.calls);
});
