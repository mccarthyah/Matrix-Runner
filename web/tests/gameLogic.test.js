import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_SPEED, MAX_SPEED, BARRIER_ARC_HEIGHTS, BARRIER_ARC_OFFSETS,
  BARRIER_ARC_REFERENCE_SPEED, BOOST_DURATION, BOOST_MULTIPLIER,
  DEATH_DURATION, DEATH_SLOW_SCALE, REDUCED_DEATH_DURATION,
  JUMP_APEX_TIME, MAGNET_DURATION, MAGNET_PULL, MAGNET_RANGE,
  PLAYER_COLLECTION_HEIGHT, POWERUP_ROW_INTERVAL, POWERUP_Z_OFFSET,
  STUMBLE_DURATION, EntityKind, GROUND_SNAP_DISTANCE, RAMP_LENGTH,
  PATTERN_COUNT, PLATFORM_HEIGHT, STANDARD_PATTERN_COUNT, TERRAIN_POWERUP_Z_OFFSET, TURN_MIN_DISTANCE, TURN_MAX_DISTANCE,
  BASE_PATTERN_COUNT, JUMP_PAD_PATTERN, JUMP_PAD_RUNWAY_PATTERN, TURN_PATTERN_START,
  JUMP_PAD_BARRIER_PATTERN, JUMP_PAD_BARRIER_POWERUP_PATTERN,
  JUMP_PAD_BARRIER_HEIGHT, JUMP_PAD_BARRIER_LENGTH, JUMP_PAD_BARRIER_NEAR_TIME, JUMP_PAD_BARRIER_POWERUP_LIFT,
  TURN_TRAVEL_SCALE, POST_TURN_REVEAL_MIN_HAZARD_DISTANCE,
  JUMP_PAD_VELOCITY, JUMP_PAD_APEX_TIME, JUMP_PAD_FLIGHT_TIME, JUMP_PAD_LENGTH,
  JUMP_PAD_ARC_TIME_OFFSETS, JUMP_PAD_RUNWAY_HEIGHT, JUMP_PAD_RUNWAY_LENGTH,
  JUMP_PAD_RUNWAY_NEAR_DISTANCE, JUMP_PAD_RUNWAY_TOP_SHARDS, JUMP_PAD_ROW_MARGIN,
  SPAWN_Z, POST_TURN_SAFE_SPAWN_Z, POST_TURN_RECOVERY_SHARDS, POST_TURN_HAZARD_DISTANCE,
  POST_TURN_DETAIL_HILL_Z, POST_TURN_DETAIL_SHARDS_PER_LANE,
  POST_TURN_CONNECTOR_Z, POST_TURN_CONNECTOR_SPACING, POST_TURN_CONNECTOR_SHARDS_PER_LANE,
  CAMERA_TURN_DURATION, TURN_BARRIER_OFFSET, PLAYER_Z,
  AREA_TRANSITION_LENGTH, AREA_TRANSITION_LEAD, AREA_MIN_DISTANCE, AREA_MAX_DISTANCE, FIRST_AREA_TRANSITION_AT,
  clampLane, collidesWith, createPattern, createPostTurnConnectorRows, createPostTurnDetailRows, createPostTurnExitRow, deathTimeScale,
  isObstacleKind, isPowerupKind, isTerrainKind, jumpHeightAt,
  powerupDuration, powerupForRow, resolveTurn, turnAllows, turnEase, areaTransitionProgress, nextAreaDistance, nextTurnDistance,
  resolveObstacleHit, rowHasSolution, scoreFor, shardIntersectsSolid,
  shardsClearSolids, speedForDistance, stepVertical, hitsRaisedPlatformSide, supportHeightAt, terrainDepth, terrainSurfaceHeightAt,
  wouldLeaveCauseway, baseRowSpacing, jumpPadRowSpacing, jumpPadTerrainExtra,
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

test('lane movement stays on the causeway and identifies outward edge hits', () => {
  assert.equal(clampLane(-1), 0);
  assert.equal(clampLane(1.8), 1);
  assert.equal(clampLane(3), 2);
  assert.equal(wouldLeaveCauseway(0, -1), true, 'left of the left lane is a hit');
  assert.equal(wouldLeaveCauseway(2, 1), true, 'right of the right lane is a hit');
  assert.equal(wouldLeaveCauseway(0, 1), false, 'inward movement from the left edge stays safe');
  assert.equal(wouldLeaveCauseway(2, -1), false, 'inward movement from the right edge stays safe');
  assert.equal(wouldLeaveCauseway(1, -1), false);
  assert.equal(wouldLeaveCauseway(1, 1), false);
  assert.equal(wouldLeaveCauseway(1, 0), false, 'a neutral input is not an edge hit');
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

test('all twenty procedural patterns always have a solution', () => {
  for (let pattern = 0; pattern < PATTERN_COUNT; pattern += 1) {
    for (let sample = 0; sample < 500; sample += 1) {
      const rows = createPattern(pattern);
      assert.equal(rowHasSolution(rows), true, `pattern ${pattern} generated an impossible row`);
    }
  }
});

test('post-turn exit is one atomic populated row with hazards exactly 75 metres away', () => {
  assert.equal(POST_TURN_HAZARD_DISTANCE, 75);
  assert.ok(POST_TURN_SAFE_SPAWN_Z > PLAYER_Z - POST_TURN_HAZARD_DISTANCE, 'safe shards are closer than hazards');
  const offset = PLAYER_Z - POST_TURN_HAZARD_DISTANCE - SPAWN_Z;
  for (let pattern = 0; pattern < BASE_PATTERN_COUNT; pattern += 1) {
    const original = createPattern(pattern, () => 0.42, EntityKind.MAGNET);
    const snapshot = structuredClone(original);
    const expected = original.filter((entity) => !entity.gapFill).map((entity) => ({ ...entity, z: entity.z + offset }));
    const exit = createPostTurnExitRow(original);
    assert.deepEqual(original, snapshot, 'building the exit does not mutate the source pattern');
    assert.deepEqual(exit.slice(0, expected.length), expected, `pattern ${pattern} moves every authored ordinary element together`);
    assert.equal(exit.length, expected.length + POST_TURN_RECOVERY_SHARDS);
    assert.equal(exit.some((entity) => entity.gapFill), false, 'ordinary fillers do not dilute the dedicated dense exit');
    const trail = exit.slice(expected.length);
    trail.forEach((entity, index) => {
      assert.equal(entity.kind, EntityKind.SHARD);
      assert.equal(entity.lane, 1, 'the re-centred runner receives a readable centre trail');
      assert.equal(entity.y, 1.15);
      assert.ok(Math.abs(entity.z - (POST_TURN_SAFE_SPAWN_Z - index * 2.2)) < 1e-9);
    });
    const hazards = exit.filter((entity) => isObstacleKind(entity.kind));
    for (const hazard of hazards) {
      assert.equal(PLAYER_Z - hazard.z, POST_TURN_HAZARD_DISTANCE, `pattern ${pattern} places hazards at 75 metres`);
    }
    assert.equal(shardsClearSolids(exit), true, `pattern ${pattern} preserves collectible alignment and clearance`);
  }
  for (let pattern = STANDARD_PATTERN_COUNT; pattern < PATTERN_COUNT; pattern += 1) {
    const exit = createPostTurnExitRow(createPattern(pattern, () => 0.42));
    assert.equal(exit.some((entity) => entity.kind === EntityKind.TURN), false, 'an exit never contains another junction');
    assert.equal(exit.length, POST_TURN_RECOVERY_SHARDS);
  }
});

test('post-turn detail densely fills the safe approach without adding hazards', () => {
  const details = createPostTurnDetailRows(() => 0.32);
  assert.equal(details.some((entity) => isObstacleKind(entity.kind) || entity.kind === EntityKind.TURN), false);
  assert.equal(details.filter((entity) => entity.kind === EntityKind.RAMP).length, 6);
  assert.equal(details.filter((entity) => entity.kind === EntityKind.PLATFORM).length, 3);
  assert.ok(details.filter((entity) => entity.kind === EntityKind.SHARD).length >= 12 + 4);
  const trailEnd = POST_TURN_SAFE_SPAWN_Z - (POST_TURN_RECOVERY_SHARDS - 1) * 2.2;
  assert.ok(details.every((entity) => entity.z < trailEnd), 'detail continues beyond the close trail without overlap');
  assert.ok(details.every((entity) => PLAYER_Z - entity.z < POST_TURN_HAZARD_DISTANCE));
  assert.equal(details.filter((entity) => entity.kind === EntityKind.PLATFORM)
    .every((entity) => entity.z === POST_TURN_DETAIL_HILL_Z), true);
  for (let lane = 0; lane < 3; lane += 1) {
    assert.ok(details.filter((entity) => entity.kind === EntityKind.SHARD && entity.lane === lane).length
      >= POST_TURN_DETAIL_SHARDS_PER_LANE);
  }
});

test('post-turn connectors fill the handoff with safe, evenly spaced shards', () => {
  const connectors = createPostTurnConnectorRows([], []);
  assert.equal(connectors.length, 3 * POST_TURN_CONNECTOR_SHARDS_PER_LANE);
  for (let lane = 0; lane < 3; lane += 1) {
    const trail = connectors.filter((entity) => entity.lane === lane);
    assert.equal(trail.length, POST_TURN_CONNECTOR_SHARDS_PER_LANE);
    trail.forEach((entity, index) => {
      assert.equal(entity.kind, EntityKind.SHARD);
      assert.equal(entity.y, 1.15);
      assert.equal(entity.postTurnConnector, true);
      assert.ok(Math.abs(entity.z - (POST_TURN_CONNECTOR_Z - lane * 0.7 - index * POST_TURN_CONNECTOR_SPACING)) < 1e-9);
      assert.ok(entity.z < PLAYER_Z - 70 && entity.z > SPAWN_Z + 10, 'connector remains between exit detail and the ordinary origin');
    });
  }
});

test('post-turn connectors skip every occupied lane and preserve solid clearance', () => {
  const blockers = [
    { kind: EntityKind.WALL, lane: 0, z: -77 },
    { kind: EntityKind.RAMP, lane: 1, z: -84, length: RAMP_LENGTH, startY: 0, y: 0.85 },
    { kind: EntityKind.SHARD, lane: 2, z: -95, y: 1.15 },
    { kind: EntityKind.MAGNET, lane: 2, z: -77, y: 1.1 },
    { kind: EntityKind.PLATFORM, lane: 0, z: -95, length: 4.5, y: PLATFORM_HEIGHT },
  ];
  const connectors = createPostTurnConnectorRows(blockers.slice(0, 3), blockers.slice(3));
  assert.ok(connectors.length > 0 && connectors.length < 15);
  for (const connector of connectors) {
    for (const blocker of blockers) {
      if (connector.lane !== blocker.lane) continue;
      const separation = Math.abs(connector.z - blocker.z);
      if (isObstacleKind(blocker.kind)) assert.ok(separation >= 2);
      if (isPowerupKind(blocker.kind)) assert.ok(separation >= 2.5);
      if (isTerrainKind(blocker.kind)) assert.ok(separation > blocker.length * 0.5 + 0.75 - 1e-9);
      if (blocker.kind === EntityKind.SHARD) assert.ok(separation >= 1.4);
      if (isObstacleKind(blocker.kind)) assert.equal(shardIntersectsSolid(connector, blocker), false);
    }
  }
});

test('sparse ordinary rows gain a short, safely separated approach trail', () => {
  for (let pattern = 0; pattern <= 8; pattern += 1) {
    for (let sample = 0; sample < 100; sample += 1) {
      const rows = createPattern(pattern);
      const fillers = rows.filter((entity) => entity.gapFill);
      assert.equal(fillers.length, 4, `pattern ${pattern} receives four approach shards`);
      assert.equal(new Set(fillers.map((entity) => entity.lane)).size, 1);
      fillers.forEach((entity, index) => {
        assert.equal(entity.kind, EntityKind.SHARD);
        assert.equal(entity.y, 1.15);
        assert.ok(Math.abs(entity.z - (SPAWN_Z + 12 - index * 2.2)) < 1e-9);
      });
      assert.equal(shardsClearSolids(rows), true, `pattern ${pattern} fillers never intersect solids`);
      assert.equal(rowHasSolution(rows), true);
    }
  }
  for (let pattern = 9; pattern < PATTERN_COUNT; pattern += 1) {
    assert.equal(createPattern(pattern).some((entity) => entity.gapFill), false,
      'terrain and junction layouts retain their authored composition');
  }
});

test('power-ups alternate on their own cadence, independently of junction timing', () => {
  assert.equal(POWERUP_ROW_INTERVAL, 10);
  assert.equal(powerupForRow(0), null);
  assert.equal(powerupForRow(5), null);
  assert.equal(powerupForRow(9), null);
  assert.equal(powerupForRow(10), EntityKind.MAGNET);
  assert.equal(powerupForRow(20), EntityKind.BOOST);
  assert.equal(powerupForRow(30), EntityKind.MAGNET);
  assert.equal(powerupForRow(60), EntityKind.BOOST);
  assert.equal(powerupForRow(70), EntityKind.MAGNET);
  assert.equal(powerupForRow(80), EntityKind.BOOST);
  assert.equal(powerupForRow(90), EntityKind.MAGNET);
  assert.equal(powerupForRow(100), EntityKind.BOOST);
  assert.equal(powerupForRow(140), EntityKind.BOOST);
  assert.equal(powerupForRow(150), EntityKind.MAGNET);
  assert.equal(powerupForRow(160), EntityKind.BOOST);
  assert.equal(powerupDuration(EntityKind.MAGNET), MAGNET_DURATION);
  assert.equal(powerupDuration(EntityKind.BOOST), BOOST_DURATION);
  assert.equal(powerupDuration(EntityKind.SHARD), 0);
});

test('director randomizes long junction distances and retains all three turn types', () => {
  assert.equal(TURN_MIN_DISTANCE, 640);
  assert.equal(TURN_MAX_DISTANCE, 960);
  assert.equal(nextTurnDistance(100, () => 0), 740);
  assert.equal(nextTurnDistance(100, () => 1), 1060);
  assert.equal(nextTurnDistance(0, () => 0.5), 800);
  const values = [0, 0.25, 0.5, 0.75, 0.999];
  const scheduled = values.map((value) => nextTurnDistance(200, () => value));
  assert.equal(new Set(scheduled).size, values.length, 'successive segments are not a fixed interval');
  assert.ok(scheduled.every((value) => value - 200 >= 640 && value - 200 <= 960));
  assert.equal(BASE_PATTERN_COUNT, 13);
  assert.equal(STANDARD_PATTERN_COUNT, 17);
  assert.equal(TURN_PATTERN_START, 17);
  for (const [pattern, turn] of [[17, 'left'], [18, 'right'], [19, 'both']]) {
    const rows = createPattern(pattern, Math.random, EntityKind.MAGNET);
    assert.deepEqual(rows, [{ kind: EntityKind.TURN, lane: 1, z: -112, turn }]);
  }
});

test('area transitions use an independent slow cadence and a 90 metre straightaway', () => {
  assert.equal(FIRST_AREA_TRANSITION_AT, 900);
  assert.equal(AREA_TRANSITION_LEAD, 120);
  assert.equal(AREA_TRANSITION_LENGTH, 90);
  assert.equal(AREA_MIN_DISTANCE, 1200);
  assert.equal(AREA_MAX_DISTANCE, 1600);
  assert.equal(nextAreaDistance(100, () => 0), 1300);
  assert.equal(nextAreaDistance(100, () => 1), 1700);
  assert.equal(nextAreaDistance(0, () => 0.5), 1400);
  const scheduled = [0, 0.25, 0.5, 0.75, 0.999].map((value) => nextAreaDistance(500, () => value));
  assert.equal(new Set(scheduled).size, 5);
  assert.ok(scheduled.every((value) => value - 500 >= 1200 && value - 500 <= 1600));
  assert.equal(areaTransitionProgress(99, 100), 0);
  assert.equal(areaTransitionProgress(100, 100), 0);
  assert.equal(areaTransitionProgress(145, 100), 0.5);
  assert.equal(areaTransitionProgress(190, 100), 1);
  assert.equal(areaTransitionProgress(250, 100), 1);
});

test('reduced-speed turn motion eases smoothly through the exact 90-degree course change', () => {
  assert.equal(TURN_BARRIER_OFFSET, 4.65);
  assert.equal(CAMERA_TURN_DURATION, 0.72);
  assert.equal(TURN_TRAVEL_SCALE, 0.45);
  assert.ok(Math.abs(POST_TURN_REVEAL_MIN_HAZARD_DISTANCE
    - (POST_TURN_HAZARD_DISTANCE - MAX_SPEED * BOOST_MULTIPLIER * CAMERA_TURN_DURATION * TURN_TRAVEL_SCALE)) < 1e-9);
  assert.equal(turnEase(0), 0);
  assert.equal(turnEase(1), 1);
  assert.equal(turnEase(-1), 0);
  assert.equal(turnEase(2), 1);
  assert.ok(Math.abs(turnEase(0.5) - 0.5) < 0.0001);
  assert.ok(turnEase(0.1) < 0.01 && 1 - turnEase(0.9) < 0.01,
    'smootherstep softens both acceleration and deceleration');
  let previous = 0;
  let largestStep = 0;
  for (let frame = 1; frame <= 120; frame += 1) {
    const current = turnEase(frame / 120);
    assert.ok(current >= previous);
    largestStep = Math.max(largestStep, current - previous);
    previous = current;
  }
  assert.ok(largestStep < 0.02, 'no single frame performs a dramatic snap');
});

test('turn choices accept only explicit open branches and reject every other input', () => {
  assert.equal(turnAllows('left', -1), true);
  assert.equal(turnAllows('left', 1), false);
  assert.equal(turnAllows('right', 1), true);
  assert.equal(turnAllows('right', -1), false);
  assert.equal(turnAllows('both', -1), true);
  assert.equal(turnAllows('both', 1), true);
  assert.equal(turnAllows('both', 0), false);
  assert.deepEqual(resolveTurn('left', -1), { valid: true, direction: -1, automatic: false });
  assert.deepEqual(resolveTurn('right', 0), { valid: false, direction: 0, automatic: false });
  assert.deepEqual(resolveTurn('left', 1), { valid: false, direction: 0, automatic: false });
  assert.deepEqual(resolveTurn('both', 0), { valid: false, direction: 0, automatic: false });
});

test('Boost automatically resolves missing and wrong turn input', () => {
  assert.deepEqual(resolveTurn('left', 0, true), { valid: true, direction: -1, automatic: true });
  assert.deepEqual(resolveTurn('right', 0, true), { valid: true, direction: 1, automatic: true });
  assert.deepEqual(resolveTurn('left', 1, true), { valid: true, direction: -1, automatic: true });
  assert.deepEqual(resolveTurn('right', -1, true), { valid: true, direction: 1, automatic: true });
  assert.deepEqual(resolveTurn('both', 0, true), { valid: true, direction: 1, automatic: true });
  assert.deepEqual(resolveTurn('both', -1, true), { valid: true, direction: -1, automatic: false },
    'a valid player selection takes priority over the two-way fallback');
});

test('generated power-ups are readable, unobstructed pickups rather than hazards', () => {
  for (let pattern = 0; pattern < PATTERN_COUNT; pattern += 1) {
    for (const kind of [EntityKind.MAGNET, EntityKind.BOOST]) {
      for (let sample = 0; sample < 100; sample += 1) {
        const rows = createPattern(pattern, Math.random, kind);
        const pickups = rows.filter((entity) => isPowerupKind(entity.kind));
        if (rows.some((entity) => entity.kind === EntityKind.TURN)) {
          assert.equal(pickups.length, 0, 'junctions do not distract with power-ups');
          continue;
        }
        assert.equal(pickups.length, 1);
        const pickup = pickups[0];
        assert.equal(pickup.kind, kind);
        if (pattern === JUMP_PAD_BARRIER_POWERUP_PATTERN) {
          const barrier = rows.find((entity) => entity.kind === EntityKind.RUNWAY);
          assert.ok(barrier, 'the scheduled power-up has a short barrier beneath it');
          assert.equal(pickup.lane, barrier.lane);
          assert.equal(pickup.z, barrier.z);
          assert.equal(pickup.y, JUMP_PAD_BARRIER_HEIGHT + JUMP_PAD_BARRIER_POWERUP_LIFT);
          assert.equal(rowHasSolution(rows), true);
          continue;
        }
        assert.equal(pickup.y, 1.15);
        const hasTerrain = rows.some((entity) => isTerrainKind(entity.kind));
        assert.equal(pickup.z, -112 + (hasTerrain ? TERRAIN_POWERUP_Z_OFFSET : POWERUP_Z_OFFSET));
        assert.equal(isObstacleKind(pickup.kind), false);
        assert.equal(rowHasSolution(rows), true);
        assert.equal(rows.some((entity) => entity !== pickup && entity.lane === pickup.lane
          && Math.abs(entity.z - pickup.z) < 2.5), false, 'pickup overlaps another entity');
        assert.equal(rows.some((entity) => entity.kind === EntityKind.WALL && entity.lane === pickup.lane), false,
          'pickup must not require passing through a firewall');
        assert.equal(rows.some((entity) => isTerrainKind(entity.kind)
          && entity.lane === pickup.lane && Math.abs(entity.z - pickup.z) <= entity.length * 0.5 + 0.75), false,
        'pickup stays on flat track before terrain geometry');
      }
    }
  }
});

test('every barrier has a five-shard jump arc and all shards clear non-slidable solids', () => {
  for (let pattern = 0; pattern < PATTERN_COUNT; pattern += 1) {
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

test('jump pads author nine speed-aligned high-arc shards and an occasional runnable barrier', () => {
  assert.equal(JUMP_PAD_VELOCITY, 20);
  assert.equal(JUMP_PAD_ARC_TIME_OFFSETS.length, 9);
  for (const speed of [BASE_SPEED, 24, MAX_SPEED]) {
    const rows = createPattern(JUMP_PAD_PATTERN, () => 0.42, null, speed);
    const pad = rows.find((entity) => entity.kind === EntityKind.JUMP_PAD);
    assert.ok(pad);
    assert.equal(pad.y, 0);
    assert.equal(pad.length, JUMP_PAD_LENGTH);
    const arc = rows.filter((entity) => entity.kind === EntityKind.SHARD && entity.lane === pad.lane);
    assert.equal(arc.length, 9);
    arc.forEach((shard, index) => {
      const time = JUMP_PAD_APEX_TIME - JUMP_PAD_ARC_TIME_OFFSETS[index];
      assert.ok(Math.abs(shard.z - (pad.z - speed * time)) < 1e-9);
      assert.ok(Math.abs(shard.y - (PLAYER_COLLECTION_HEIGHT + jumpHeightAt(time, JUMP_PAD_VELOCITY))) < 1e-9);
      assert.ok(shard.y > 5, 'every launch-arc shard is far above an ordinary jump');
    });
    assert.ok(Math.max(...arc.map((entity) => entity.y)) > 7.7);
    assert.equal(rows.some((entity) => entity.kind === EntityKind.RUNWAY), false);

    const runwayRows = createPattern(JUMP_PAD_RUNWAY_PATTERN, () => 0.42, null, speed);
    const runway = runwayRows.find((entity) => entity.kind === EntityKind.RUNWAY);
    assert.ok(runway, 'the second jump-pad variant adds the high barrier');
    assert.equal(runway.y, JUMP_PAD_RUNWAY_HEIGHT);
    assert.equal(runway.length, JUMP_PAD_RUNWAY_LENGTH);
    const runwayNear = runway.z + runway.length * 0.5;
    const runwayPad = runwayRows.find((entity) => entity.kind === EntityKind.JUMP_PAD);
    assert.equal(runwayPad.z - runwayNear, JUMP_PAD_RUNWAY_NEAR_DISTANCE);
    assert.equal(runwayRows.filter((entity) => entity.kind === EntityKind.SHARD && entity.lane === runway.lane
      && Math.abs(entity.y - (JUMP_PAD_RUNWAY_HEIGHT + 1.15)) < 1e-9
      && entity.z <= runwayNear - 3.9).length, JUMP_PAD_RUNWAY_TOP_SHARDS);
    assert.equal(rowHasSolution(runwayRows), true, 'other lanes remain available at ground level');

    const shortRows = createPattern(JUMP_PAD_BARRIER_PATTERN, () => 0.42, null, speed);
    const short = shortRows.find((entity) => entity.kind === EntityKind.RUNWAY);
    const shortPad = shortRows.find((entity) => entity.kind === EntityKind.JUMP_PAD);
    assert.ok(short && shortPad);
    assert.equal(short.y, JUMP_PAD_BARRIER_HEIGHT);
    assert.equal(short.length, JUMP_PAD_BARRIER_LENGTH);
    assert.ok(Math.abs(shortPad.z - (short.z + short.length * 0.5) - speed * JUMP_PAD_BARRIER_NEAR_TIME) < 1e-9);
    assert.equal(shortRows.filter((entity) => isPowerupKind(entity.kind)).length, 0);
    assert.equal(rowHasSolution(shortRows), true, 'the short barrier leaves two ordinary ground lanes');

    const topRows = createPattern(JUMP_PAD_BARRIER_POWERUP_PATTERN, () => 0.42, EntityKind.BOOST, speed);
    const topBarrier = topRows.find((entity) => entity.kind === EntityKind.RUNWAY);
    const pickups = topRows.filter((entity) => isPowerupKind(entity.kind));
    assert.equal(pickups.length, 1, 'the scheduled pickup moves to the top instead of duplicating on the approach');
    assert.equal(pickups[0].kind, EntityKind.BOOST);
    assert.equal(pickups[0].lane, topBarrier.lane);
    assert.equal(pickups[0].z, topBarrier.z);
    assert.equal(pickups[0].y, JUMP_PAD_BARRIER_HEIGHT + JUMP_PAD_BARRIER_POWERUP_LIFT);
    const centreTime = JUMP_PAD_BARRIER_NEAR_TIME + JUMP_PAD_BARRIER_LENGTH * 0.5 / speed;
    const centreHeight = PLAYER_COLLECTION_HEIGHT + jumpHeightAt(centreTime, JUMP_PAD_VELOCITY);
    assert.ok(Math.abs(centreHeight - pickups[0].y) < 1.5, `the top pickup is collectible at ${speed} m/s`);
  }
});

test('short tall barriers are cleared ballistically without landing on their tops', () => {
  for (const speed of [BASE_SPEED, MAX_SPEED, MAX_SPEED * BOOST_MULTIPLIER]) {
    const near = PLAYER_Z - speed * JUMP_PAD_BARRIER_NEAR_TIME;
    const barrier = {
      kind: EntityKind.RUNWAY, lane: 1,
      z: near - JUMP_PAD_BARRIER_LENGTH * 0.5,
      y: JUMP_PAD_BARRIER_HEIGHT, length: JUMP_PAD_BARRIER_LENGTH,
    };
    let body = { y: 0, verticalVelocity: JUMP_PAD_VELOCITY, grounded: false };
    let z = PLAYER_Z;
    let overlapFrames = 0;
    let minimumClearance = Infinity;
    let landedOnTop = false;
    for (let frame = 0; frame < 2 * 240; frame += 1) {
      z -= speed / 240;
      assert.equal(hitsRaisedPlatformSide([barrier], 1, z, body.y), false,
        `the short-barrier side is already cleared at ${speed} m/s`);
      const support = supportHeightAt([barrier], 1, z, body.y);
      body = { ...body, ...stepVertical(body, 1 / 240, support) };
      if (Math.abs(z - barrier.z) <= barrier.length * 0.5) {
        overlapFrames += 1;
        minimumClearance = Math.min(minimumClearance, body.y - JUMP_PAD_BARRIER_HEIGHT);
        if (body.grounded && Math.abs(body.y - JUMP_PAD_BARRIER_HEIGHT) < 1e-9) landedOnTop = true;
      }
    }
    assert.ok(overlapFrames > 0);
    assert.ok(minimumClearance > 0.4, `the full body clears the short wall at ${speed} m/s`);
    assert.equal(landedOnTop, false, 'this variant is jumped over rather than requiring a runway landing');
    assert.equal(body.grounded, true);
    assert.ok(Math.abs(body.y) < 1e-9, 'the launch returns safely to base track');
  }
});

test('jump-pad spacing reserves flight, barrier running, and the final drop', () => {
  for (const speed of [BASE_SPEED, 24, MAX_SPEED]) {
    const launchSpacing = Math.max(baseRowSpacing(speed), jumpPadRowSpacing(JUMP_PAD_PATTERN, speed));
    assert.ok(launchSpacing + 12 >= speed * JUMP_PAD_FLIGHT_TIME + JUMP_PAD_ROW_MARGIN);
    assert.ok(jumpPadTerrainExtra(JUMP_PAD_PATTERN, speed) >= 0);
    for (const pattern of [JUMP_PAD_BARRIER_PATTERN, JUMP_PAD_BARRIER_POWERUP_PATTERN]) {
      assert.equal(jumpPadRowSpacing(pattern, speed), jumpPadRowSpacing(JUMP_PAD_PATTERN, speed));
      assert.equal(jumpPadTerrainExtra(pattern, speed), jumpPadTerrainExtra(JUMP_PAD_PATTERN, speed));
    }

    const rows = createPattern(JUMP_PAD_RUNWAY_PATTERN, () => 0.42, null, speed);
    const ordinarySpacing = baseRowSpacing(speed) + Math.max(0, terrainDepth(rows) - 17);
    const runwaySpacing = Math.max(ordinarySpacing, jumpPadRowSpacing(JUMP_PAD_RUNWAY_PATTERN, speed));
    const dropTime = Math.sqrt(2 * JUMP_PAD_RUNWAY_HEIGHT / 30);
    assert.ok(runwaySpacing + 12 >= JUMP_PAD_RUNWAY_NEAR_DISTANCE + JUMP_PAD_RUNWAY_LENGTH
      + speed * dropTime + JUMP_PAD_ROW_MARGIN);
  }
});

test('high barrier tops catch the launch at every speed and return safely to base track', () => {
  const runway = {
    kind: EntityKind.RUNWAY, lane: 1,
    z: PLAYER_Z - JUMP_PAD_RUNWAY_NEAR_DISTANCE - JUMP_PAD_RUNWAY_LENGTH * 0.5,
    y: JUMP_PAD_RUNWAY_HEIGHT, length: JUMP_PAD_RUNWAY_LENGTH,
  };
  assert.equal(supportHeightAt([runway], 1, runway.z, JUMP_PAD_RUNWAY_HEIGHT), JUMP_PAD_RUNWAY_HEIGHT);
  assert.equal(supportHeightAt([runway], 1, runway.z, 0), 0, 'a low runner cannot teleport onto the barrier');
  assert.equal(hitsRaisedPlatformSide([runway], 1, runway.z, 0), true);
  assert.equal(hitsRaisedPlatformSide([runway], 1, runway.z, JUMP_PAD_RUNWAY_HEIGHT), false);
  for (const speed of [BASE_SPEED, 24, MAX_SPEED]) {
    let body = { y: 0, verticalVelocity: JUMP_PAD_VELOCITY, grounded: false };
    let z = PLAYER_Z;
    let ranOnTop = false;
    for (let frame = 0; frame < 6 * 240; frame += 1) {
      z -= speed / 240;
      const support = supportHeightAt([runway], 1, z, body.y);
      body = { ...body, ...stepVertical(body, 1 / 240, support) };
      if (body.grounded && Math.abs(body.y - JUMP_PAD_RUNWAY_HEIGHT) < 1e-9) ranOnTop = true;
    }
    assert.equal(ranOnTop, true, `the runner lands and runs on the high barrier at ${speed} m/s`);
    assert.equal(body.grounded, true);
    assert.ok(Math.abs(body.y) < 1e-9, `the runway ends with a safe base-track landing at ${speed} m/s`);
  }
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

test('support height follows uphill, downhill, and raised causeway surfaces', () => {
  const ascent = { kind: EntityKind.RAMP, lane: 1, z: 4, length: RAMP_LENGTH, startY: 0, y: 1.2 };
  const descent = { ...ascent, startY: 1.2, y: 0 };
  assert.equal(supportHeightAt([], 1, 4, 0), 0);
  assert.equal(supportHeightAt([ascent], 0, 4, 0), 0, 'other lanes remain on the base causeway');
  assert.equal(terrainSurfaceHeightAt(ascent, 7), 0);
  assert.equal(terrainSurfaceHeightAt(ascent, 4), 0.6);
  assert.equal(terrainSurfaceHeightAt(ascent, 1), 1.2);
  assert.equal(terrainSurfaceHeightAt(descent, 4), 0.6);
  assert.equal(supportHeightAt([ascent], 1, 4, 0.6), 0.6);
  assert.equal(supportHeightAt([ascent], 1, 11, 1.2), 0, 'base track resumes beyond the near edge');

  const platform = { kind: EntityKind.PLATFORM, lane: 1, z: 4, length: 4.5, y: PLATFORM_HEIGHT };
  assert.equal(supportHeightAt([platform], 1, 4, 0), 0, 'a raised side approached below does not teleport the runner');
  assert.equal(supportHeightAt([platform], 1, 4, PLATFORM_HEIGHT), PLATFORM_HEIGHT);
});

test('low lane changes into raised platform sides collide without blocking jumps or other lanes', () => {
  const platform = { kind: EntityKind.PLATFORM, lane: 1, z: 4, length: 4.5, y: PLATFORM_HEIGHT };
  assert.equal(hitsRaisedPlatformSide([platform], 1, 4, 0), true);
  assert.equal(hitsRaisedPlatformSide([platform], 1, 6.25, 0), true, 'the near edge is included');
  assert.equal(hitsRaisedPlatformSide([platform], 1, 6.26, 0), false, 'past the near edge is not beside the platform');
  assert.equal(hitsRaisedPlatformSide([platform], 0, 4, 0), false, 'moving within another lane is safe');
  assert.equal(hitsRaisedPlatformSide([platform], 1, 4, PLATFORM_HEIGHT), false, 'same-height traversal is safe');
  assert.equal(hitsRaisedPlatformSide([platform], 1, 4, PLATFORM_HEIGHT + 0.5), false, 'jumping over the side is safe');
  const ramp = { ...platform, kind: EntityKind.RAMP, startY: 0 };
  assert.equal(hitsRaisedPlatformSide([ramp], 1, 4, 0), false, 'sloped approaches remain traversable');
});

test('vertical physics follows slopes, preserves jumps, and drops safely onto base track', () => {
  const landing = stepVertical({ y: 1, verticalVelocity: -2, grounded: false }, 0.1, PLATFORM_HEIGHT);
  assert.equal(landing.y, PLATFORM_HEIGHT);
  assert.equal(landing.verticalVelocity, 0);
  assert.equal(landing.grounded, true);
  assert.equal(landing.landed, true);

  const platformJump = stepVertical({ y: PLATFORM_HEIGHT, verticalVelocity: 11.5, grounded: false }, 1 / 60, PLATFORM_HEIGHT);
  assert.ok(platformJump.y > PLATFORM_HEIGHT, 'jump velocity is unchanged on raised terrain');
  assert.equal(platformJump.grounded, false);

  const slopeStep = stepVertical({ y: 0.45, verticalVelocity: 0, grounded: true }, 0.05, 0.82);
  assert.equal(slopeStep.y, 0.82);
  assert.equal(slopeStep.grounded, true, 'grounded movement follows a gradual downhill');

  const edgeDrop = stepVertical({ y: 1.4, verticalVelocity: 0, grounded: true }, 1 / 60, 0);
  assert.ok(edgeDrop.y < 1.4, 'a large terrace edge starts an ordinary drop');
  assert.equal(edgeDrop.grounded, false);
  const groundLanding = stepVertical({ y: 0.1, verticalVelocity: -1, grounded: false }, 0.1, 0);
  assert.equal(groundLanding.y, 0);
  assert.equal(groundLanding.grounded, true);
});

test('terrain patterns provide continuous hills, split elevations, and terraces without holes', () => {
  for (let sample = 0; sample < 100; sample += 1) {
    const hill = createPattern(9);
    assert.equal(hill.filter((entity) => entity.kind === EntityKind.RAMP).length, 2);
    assert.equal(hill.filter((entity) => entity.kind === EntityKind.PLATFORM).length, 1);

    const fullHill = createPattern(10);
    assert.equal(fullHill.filter((entity) => entity.kind === EntityKind.RAMP).length, 6);
    assert.equal(fullHill.filter((entity) => entity.kind === EntityKind.PLATFORM).length, 3);
    assert.equal(rowHasSolution(fullHill), true);

    const split = createPattern(11);
    assert.deepEqual(split.filter((entity) => entity.kind === EntityKind.PLATFORM).map((entity) => entity.y).sort(), [0.85, 1.25]);

    const terrace = createPattern(12);
    assert.equal(terrace.filter((entity) => entity.kind === EntityKind.RAMP).length, 9);
    assert.equal(terrace.filter((entity) => entity.kind === EntityKind.PLATFORM).length, 6);
    assert.equal(terrainDepth(terrace), 25.5);
    for (let lane = 0; lane < 3; lane += 1) {
      assert.deepEqual(terrace.filter((entity) => entity.kind === EntityKind.PLATFORM && entity.lane === lane)
        .map((entity) => entity.y).sort(), [0.7, 1.4]);
    }

    for (const rows of [hill, fullHill, split, terrace]) {
      assert.equal(rows.some((entity) => entity.kind === 'gap'), false, 'terrain contains no holes');
      assert.equal(rows.filter((entity) => isTerrainKind(entity.kind)).every((entity) => entity.y >= 0 && (entity.startY ?? 0) >= 0), true);
    }
  }
});

test('every terrain route remains grounded at maximum boosted frame travel', () => {
  const frameTravel = MAX_SPEED * BOOST_MULTIPLIER * 0.05;
  for (let pattern = 9; pattern < JUMP_PAD_PATTERN; pattern += 1) {
    const rows = createPattern(pattern);
    for (let lane = 0; lane < 3; lane += 1) {
      const terrain = rows.filter((entity) => isTerrainKind(entity.kind) && entity.lane === lane);
      if (terrain.length === 0) continue;
      const near = Math.max(...terrain.map((entity) => entity.z + entity.length * 0.5));
      const far = Math.min(...terrain.map((entity) => entity.z - entity.length * 0.5));
      let y = 0;
      for (let z = near; z >= far; z -= frameTravel) {
        const support = supportHeightAt(rows, lane, z, y);
        assert.ok(Number.isFinite(support) && support >= 0, 'the base causeway is always present');
        const vertical = stepVertical({ y, verticalVelocity: 0, grounded: true }, 0.05, support);
        assert.equal(vertical.grounded, true, `pattern ${pattern} lane ${lane} loses grounding on a slope`);
        y = vertical.y;
      }
      assert.equal(supportHeightAt(rows, lane, far - 1, 0), 0);
    }
  }
});

test('a row of full firewalls is correctly rejected', () => {
  const rows = [0, 1, 2].map((lane) => ({ kind: EntityKind.WALL, lane, z: -112 }));
  assert.equal(rowHasSolution(rows), false);
});
