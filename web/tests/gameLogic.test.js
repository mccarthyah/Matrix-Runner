import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_SPEED, MAX_SPEED, EntityKind, clampLane, collidesWith,
  createPattern, rowHasSolution, scoreFor, speedForDistance,
} from '../src/gameLogic.js';

test('score combines distance and data shards', () => {
  assert.equal(scoreFor(100.9, 4), 1409);
  assert.equal(scoreFor(0, 0), 0);
});

test('speed increases smoothly and remains capped', () => {
  assert.equal(speedForDistance(0), BASE_SPEED);
  assert.equal(speedForDistance(-10), BASE_SPEED);
  assert.ok(speedForDistance(500) > BASE_SPEED);
  assert.equal(speedForDistance(1e9), MAX_SPEED);
});

test('lane movement cannot leave the causeway', () => {
  assert.equal(clampLane(-1), 0);
  assert.equal(clampLane(1.8), 1);
  assert.equal(clampLane(3), 2);
});

test('each hazard enforces its distinct response', () => {
  assert.equal(collidesWith(EntityKind.BARRIER, { y: 0.1, slideTime: 0 }), true);
  assert.equal(collidesWith(EntityKind.BARRIER, { y: 1.2, slideTime: 0 }), false);
  assert.equal(collidesWith(EntityKind.BEAM, { y: 0, slideTime: 0 }), true);
  assert.equal(collidesWith(EntityKind.BEAM, { y: 0, slideTime: 0.3 }), false);
  assert.equal(collidesWith(EntityKind.WALL, { y: 10, slideTime: 1 }), true);
});

test('all nine procedural patterns always have a solution', () => {
  for (let pattern = 0; pattern < 9; pattern += 1) {
    for (let sample = 0; sample < 500; sample += 1) {
      const rows = createPattern(pattern);
      assert.equal(rowHasSolution(rows), true, `pattern ${pattern} generated an impossible row`);
    }
  }
});

test('a row of full firewalls is correctly rejected', () => {
  const rows = [0, 1, 2].map((lane) => ({ kind: EntityKind.WALL, lane, z: -112 }));
  assert.equal(rowHasSolution(rows), false);
});
