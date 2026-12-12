import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as rules from '../web/src/gameLogic.js';
import { CAMERA, CHARACTER_LIGHTING, INPUT, CHARACTERS, UNLOCK_ALL, isUnlocked } from '../web/src/characters.js';

const path = process.argv[2];
assert(path, 'Usage: node tools/check_parity.mjs <Godot contract JSON>');
const actual = JSON.parse(readFileSync(path, 'utf8'));
function close(a, b, label) {
  if (Array.isArray(a)) {
    assert.equal(a.length, b.length, label);
    a.forEach((value, index) => close(value, b[index], `${label}[${index}]`));
  } else if (typeof a === 'number') {
    assert(Math.abs(a - b) < 1e-5, `${label}: Godot=${a}, web=${b}`);
  } else assert.deepEqual(a, b, label);
}

let checked = 0;
for (const [name, value] of Object.entries(actual.constants)) {
  const key = name === 'LANE_X' ? 'LANES' : name;
  if (!(key in rules)) continue;
  close(value, rules[key], key);
  checked += 1;
}
assert(checked >= 75, `Only ${checked} shared gameplay constants checked`);
assert.deepEqual(actual.camera, CAMERA, 'Camera configuration');
assert.deepEqual(actual.lighting, CHARACTER_LIGHTING, 'Character lighting configuration');
assert.deepEqual(actual.input, INPUT, 'Swipe thresholds');
assert.deepEqual(actual.roster, CHARACTERS.map(({ id, model, menu_idle, slide_pose_mirror }) => ({ id, model, menu_idle, slide_pose_mirror })));
assert.equal(actual.unlock_all, UNLOCK_ALL);
for (const character of CHARACTERS) {
  assert(character.menuIdleUrl.endsWith(character.menu_idle), 'Menu asset URL matches shared manifest');
  if (character.url) assert(character.url.endsWith(character.model), 'Character URL matches shared manifest');
  assert.equal(isUnlocked(character, { totalShards: 0, best: 0 }), true, 'Full roster available');
}
for (const sample of actual.vertical) {
  const expected = rules.stepVertical({ y: sample.y, verticalVelocity: sample.velocity, grounded: false },
    1 / 60, sample.support < -1000 ? -Infinity : sample.support);
  close(sample.result.y, expected.y, 'Vertical position');
  close(sample.result.velocity, expected.verticalVelocity, 'Vertical velocity');
  assert.equal(sample.result.grounded, expected.grounded);
  assert.equal(sample.result.landed, expected.landed);
}
for (const sample of actual.turns) {
  assert.deepEqual(sample.result, rules.resolveTurn(sample.turn, sample.direction, sample.boost), 'Turn decision');
}
for (const sample of actual.death) {
  close(sample.scale, rules.deathTimeScale(sample.elapsed, sample.reduced), 'Death slowdown');
}
const normalizedShapes = (rows) => rows.map((row) => row.map((value) => (
  typeof value === 'number' ? Math.round(value * 1e5) / 1e5 : value
))).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
assert.equal(actual.patterns.length, rules.PATTERN_COUNT);
for (const [pattern, shapes] of actual.patterns.entries()) {
  const rows = rules.createPattern(pattern, () => 0.25, rules.EntityKind.MAGNET, 24);
  const expected = rows.map((row) => {
    const terrain = rules.isTerrainKind(row.kind);
    return [row.kind, row.z, row.y ?? 0, terrain ? row.length ?? 0 : 0, row.startY ?? 0, row.turn ?? ''];
  });
  assert.deepEqual(normalizedShapes(shapes), normalizedShapes(expected), `Spawned geometry for pattern ${pattern}`);
}
console.log(`CROSS_EDITION_PARITY_PASS: ${checked} constants, roster, camera, swipe thresholds, 20 patterns, ${actual.vertical.length} physics, ${actual.turns.length} turn, ${actual.death.length} death cases`);
