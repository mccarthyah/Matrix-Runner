import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import config from '../../assets/game_config.json' with { type: 'json' };
import { CAMERA, CHARACTERS, UNLOCK_ALL, characterById, isUnlocked } from '../src/characters.js';

test('the shared roster resolves every model, menu animation and attribution', () => {
  assert.equal(CHARACTERS.length, 3);
  assert.deepEqual(CHARACTERS.map(({ id }) => id), ['operative', 'yiqi', 'police-bot']);
  assert.deepEqual(CHARACTERS.map(({ slide_pose_mirror }) => slide_pose_mirror), [-1, 1, -1]);
  for (const entry of CHARACTERS) {
    for (const path of [entry.model, entry.menu_idle, `assets/models/${entry.license}`]) {
      assert(existsSync(new URL(`../../${path}`, import.meta.url)), `${entry.id}: ${path}`);
    }
    assert(entry.menuIdleUrl.endsWith(entry.menu_idle));
    if (entry.url) assert(entry.url.endsWith(entry.model));
    const data = readFileSync(new URL(`../../${entry.menu_idle}`, import.meta.url));
    const json = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString('utf8'));
    assert(json.animations.some(({ name }) => name === 'MenuIdle'));
    assert.match(entry.credit, /CC BY 4\.0/);
  }
});

test('all characters are available now; invalid saved IDs recover to the operative', () => {
  assert.equal(UNLOCK_ALL, true);
  for (const entry of CHARACTERS) assert(isUnlocked(entry, { totalShards: 0, best: 0 }));
  assert.equal(characterById('deleted-character').id, 'operative');
});

test('both screen orientations use the shared camera specification', () => {
  assert.deepEqual(CAMERA, config.camera);
  assert.equal(CAMERA.fov, 52);
  assert.equal(CAMERA.chase_distance, 8.5);
});
