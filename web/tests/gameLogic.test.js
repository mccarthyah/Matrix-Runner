import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_SPEED, MAX_SPEED, BARRIER_ARC_HEIGHTS, BARRIER_ARC_OFFSETS,
  BARRIER_ARC_REFERENCE_SPEED, BOOST_DURATION, BOOST_MULTIPLIER,
  DEATH_DURATION, DEATH_SLOW_SCALE, REDUCED_DEATH_DURATION,
  JUMP_APEX_TIME, MAGNET_DURATION, MAGNET_PULL, MAGNET_RANGE,
  PLAYER_COLLECTION_HEIGHT, POWERUP_ROW_INTERVAL, POWERUP_Z_OFFSET,
  STUMBLE_DURATION, EntityKind, clampLane, collidesWith, createPattern, deathTimeScale,
  isObstacleKind, isPowerupKind, jumpHeightAt, powerupDuration, powerupForRow,
  resolveObstacleHit, rowHasSolution, scoreFor, shardIntersectsSolid,
  shardsClearSolids, speedForDistance,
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

test('boost multiplies normal speed only while active and preserves its cap relationship', () => {
  assert.equal(speedForDistance(500, 0), speedForDistance(500));
  assert.equal(speedForDistance(0, 2), BASE_SPEED * BOOST_MULTIPLIER);
  assert.equal(speedForDistance(1e9, 2), MAX_SPEED * BOOST_MULTIPLIER);
  assert.equal(BOOST_DURATION, 6);
  assert.equal(MAGNET_DURATION, 8);
  assert.equal(MAGNET_RANGE, 14);
  assert.ok(MAGNET_PULL > 0);
  const pullTime = MAGNET_RANGE / (MAX_SPEED * BOOST_MULTIPLIER);
  const remainingOffset = Math.exp(-MAGNET_PULL * pullTime);
  assert.ok(5.6 * remainingOffset < 0.9, 'Magnet converges across two lanes even at maximum boosted speed');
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

test('one unstable-connection window is allowed, a second hit loses, and recovery recharges it', () => {
  assert.equal(STUMBLE_DURATION, 10);
  assert.deepEqual(resolveObstacleHit(0), { gameOver: false, stumbleTime: 10 });
  assert.deepEqual(resolveObstacleHit(9.99), { gameOver: true, stumbleTime: 0 });
  assert.deepEqual(resolveObstacleHit(0.01), { gameOver: true, stumbleTime: 0 });
  assert.deepEqual(resolveObstacleHit(-0.01), { gameOver: false, stumbleTime: 10 });
});

test('fatal shatter eases into slow motion and offers a softer reduced-motion sequence', () => {
  assert.equal(deathTimeScale(0), 1);
  assert.equal(deathTimeScale(-1), 1);
  assert.ok(deathTimeScale(0.11) < 1 && deathTimeScale(0.11) > DEATH_SLOW_SCALE);
  assert.equal(deathTimeScale(0.22), DEATH_SLOW_SCALE);
  assert.equal(deathTimeScale(DEATH_DURATION), DEATH_SLOW_SCALE);
  assert.equal(deathTimeScale(REDUCED_DEATH_DURATION, true), 0.45);
  assert.ok(REDUCED_DEATH_DURATION < DEATH_DURATION);
});

test('all nine procedural patterns always have a solution', () => {
  for (let pattern = 0; pattern < 9; pattern += 1) {
    for (let sample = 0; sample < 500; sample += 1) {
      const rows = createPattern(pattern);
      assert.equal(rowHasSolution(rows), true, `pattern ${pattern} generated an impossible row`);
    }
  }
});

test('power-ups alternate on every fifth procedural row', () => {
  assert.equal(POWERUP_ROW_INTERVAL, 5);
  assert.equal(powerupForRow(0), null);
  assert.equal(powerupForRow(4), null);
  assert.equal(powerupForRow(5), EntityKind.MAGNET);
  assert.equal(powerupForRow(10), EntityKind.BOOST);
  assert.equal(powerupForRow(15), EntityKind.MAGNET);
  assert.equal(powerupDuration(EntityKind.MAGNET), MAGNET_DURATION);
  assert.equal(powerupDuration(EntityKind.BOOST), BOOST_DURATION);
  assert.equal(powerupDuration(EntityKind.SHARD), 0);
});

test('generated power-ups are readable, unobstructed pickups rather than hazards', () => {
  for (let pattern = 0; pattern < 9; pattern += 1) {
    for (const kind of [EntityKind.MAGNET, EntityKind.BOOST]) {
      for (let sample = 0; sample < 100; sample += 1) {
        const rows = createPattern(pattern, Math.random, kind);
        const pickups = rows.filter((entity) => isPowerupKind(entity.kind));
        assert.equal(pickups.length, 1);
        const pickup = pickups[0];
        assert.equal(pickup.kind, kind);
        assert.equal(pickup.y, 1.15);
        assert.equal(pickup.z, -112 + POWERUP_Z_OFFSET);
        assert.equal(isObstacleKind(pickup.kind), false);
        assert.equal(rowHasSolution(rows), true);
        assert.equal(rows.some((entity) => entity !== pickup && entity.lane === pickup.lane
          && Math.abs(entity.z - pickup.z) < 2.5), false, 'pickup overlaps another entity');
        assert.equal(rows.some((entity) => entity.kind === EntityKind.WALL && entity.lane === pickup.lane), false,
          'pickup must not require passing through a firewall');
      }
    }
  }
});

test('every barrier has a five-shard jump arc and all shards clear non-slidable solids', () => {
  for (let pattern = 0; pattern < 9; pattern += 1) {
    for (let sample = 0; sample < 500; sample += 1) {
      const rows = createPattern(pattern);
      assert.equal(shardsClearSolids(rows), true, `pattern ${pattern} embedded a shard in a solid`);
      const barriers = rows.filter((entity) => entity.kind === EntityKind.BARRIER);
      for (const barrier of barriers) {
        for (let i = 0; i < BARRIER_ARC_OFFSETS.length; i += 1) {
          const arcShard = rows.find((entity) => entity.kind === EntityKind.SHARD
            && entity.lane === barrier.lane
            && Math.abs(entity.z - (barrier.z + BARRIER_ARC_OFFSETS[i])) < 0.0001);
          assert.ok(arcShard, `pattern ${pattern} barrier is missing arc shard ${i}`);
          assert.ok(Math.abs(arcShard.y - BARRIER_ARC_HEIGHTS[i]) < 0.0001, `arc shard ${i} has the wrong height`);
        }
      }
    }
  }
});

test('all five arc shards follow the ballistic jump and are collectible together at every speed', () => {
  assert.deepEqual(BARRIER_ARC_HEIGHTS.map((height) => Number(height.toFixed(2))), [2.70, 3.15, 3.30, 3.15, 2.70]);
  for (const speed of [BASE_SPEED, BARRIER_ARC_REFERENCE_SPEED, MAX_SPEED]) {
    for (let i = 0; i < BARRIER_ARC_OFFSETS.length; i += 1) {
      const secondsFromApex = Math.abs(BARRIER_ARC_OFFSETS[i] / speed);
      const playerCenter = PLAYER_COLLECTION_HEIGHT + jumpHeightAt(JUMP_APEX_TIME - secondsFromApex);
      const collectionError = Math.abs(playerCenter - BARRIER_ARC_HEIGHTS[i]);
      assert.ok(collectionError < 0.55, `arc shard ${i} misses the jump at ${speed} m/s by ${collectionError}`);
    }
  }
  assert.ok(jumpHeightAt(JUMP_APEX_TIME) > 0.82, 'the same apex clears the barrier');
});

test('solid clearance includes shard geometry and permits only the high point above a barrier', () => {
  const wall = { kind: EntityKind.WALL, lane: 1, z: -20 };
  const barrier = { kind: EntityKind.BARRIER, lane: 1, z: -20 };
  const beam = { kind: EntityKind.BEAM, lane: 1, z: -20 };
  assert.equal(shardIntersectsSolid({ kind: EntityKind.SHARD, lane: 1, z: -20 }, wall), true);
  assert.equal(shardIntersectsSolid({ kind: EntityKind.SHARD, lane: 1, z: -20 }, barrier), true);
  assert.equal(shardIntersectsSolid({ kind: EntityKind.SHARD, lane: 1, z: -20, y: 3.15 }, barrier), false);
  assert.equal(shardIntersectsSolid({ kind: EntityKind.SHARD, lane: 1, z: -20 }, beam), false, 'slidable beam lines stay low');
  assert.equal(shardIntersectsSolid({ kind: EntityKind.SHARD, lane: 0, z: -20 }, wall), false);
});

test('a row of full firewalls is correctly rejected', () => {
  const rows = [0, 1, 2].map((lane) => ({ kind: EntityKind.WALL, lane, z: -112 }));
  assert.equal(rowHasSolution(rows), false);
});
