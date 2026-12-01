export const LANES = Object.freeze([-2.8, 0, 2.8]);
export const PLAYER_Z = 4;
export const SPAWN_Z = -112;
export const BASE_SPEED = 18;
export const MAX_SPEED = 34;
export const STUMBLE_DURATION = 10;
export const MAGNET_DURATION = 8;
export const BOOST_DURATION = 6;
export const BOOST_MULTIPLIER = 1.35;
export const MAGNET_RANGE = 14;
export const MAGNET_PULL = 12;
export const POWERUP_ROW_INTERVAL = 5;
export const POWERUP_Z_OFFSET = -10;
export const SHARD_HEIGHT = 1.15;
export const JUMP_VELOCITY = 11.5;
export const GRAVITY = 30;
export const DEATH_DURATION = 1.4;
export const REDUCED_DEATH_DURATION = 0.75;
export const DEATH_SLOW_SCALE = 0.18;
export const JUMP_APEX_TIME = JUMP_VELOCITY / GRAVITY;
export const PATTERN_COUNT = 13;
export const GAP_LENGTH = 5.4;
export const LONG_GAP_LENGTH = 14;
export const MAX_JUMPABLE_GAP = 8;
export const PLATFORM_LENGTH = 4.5;
export const PLATFORM_HEIGHT = 0.85;
export const FALL_DEATH_Y = -0.9;

export function deathTimeScale(elapsed, reducedMotion = false) {
  const ramp = reducedMotion ? 0.12 : 0.22;
  const target = reducedMotion ? 0.45 : DEATH_SLOW_SCALE;
  const progress = Math.min(1, Math.max(0, elapsed) / ramp);
  if (progress === 0) return 1;
  if (progress === 1) return target;
  return 1 + (target - 1) * progress;
}
export const PLAYER_COLLECTION_HEIGHT = 1.1;
export const BARRIER_ARC_TIME_OFFSETS = Object.freeze([0.2, 0.1, 0, -0.1, -0.2]);
export const BARRIER_ARC_REFERENCE_SPEED = 24;
export const BARRIER_ARC_OFFSETS = Object.freeze(BARRIER_ARC_TIME_OFFSETS.map((time) => time * BARRIER_ARC_REFERENCE_SPEED));
export function jumpHeightAt(time) {
  return JUMP_VELOCITY * time - 0.5 * GRAVITY * time * time;
}
export const BARRIER_ARC_HEIGHTS = Object.freeze(BARRIER_ARC_TIME_OFFSETS.map((offset) => (
  PLAYER_COLLECTION_HEIGHT + jumpHeightAt(JUMP_APEX_TIME - offset)
)));

export const EntityKind = Object.freeze({
  BARRIER: 'barrier',
  BEAM: 'beam',
  WALL: 'wall',
  SHARD: 'shard',
  MAGNET: 'magnet',
  BOOST: 'boost',
  GAP: 'gap',
  PLATFORM: 'platform',
});

export function isTerrainKind(kind) {
  return kind === EntityKind.GAP || kind === EntityKind.PLATFORM;
}

export function isPowerupKind(kind) {
  return kind === EntityKind.MAGNET || kind === EntityKind.BOOST;
}

export function isCollectibleKind(kind) {
  return kind === EntityKind.SHARD || isPowerupKind(kind);
}

export function isObstacleKind(kind) {
  return kind === EntityKind.BARRIER || kind === EntityKind.BEAM || kind === EntityKind.WALL;
}

export function powerupForRow(rowIndex) {
  if (rowIndex <= 0 || rowIndex % POWERUP_ROW_INTERVAL !== 0) return null;
  return (rowIndex / POWERUP_ROW_INTERVAL) % 2 === 1 ? EntityKind.MAGNET : EntityKind.BOOST;
}

export function powerupDuration(kind) {
  if (kind === EntityKind.MAGNET) return MAGNET_DURATION;
  if (kind === EntityKind.BOOST) return BOOST_DURATION;
  return 0;
}

export function speedForDistance(distance, boostTime = 0) {
  const baseSpeed = Math.min(MAX_SPEED, BASE_SPEED + Math.max(0, distance) * 0.0075);
  return baseSpeed * (boostTime > 0 ? BOOST_MULTIPLIER : 1);
}

export function scoreFor(distance, shards) {
  return Math.floor(Math.max(0, distance) * 10) + Math.max(0, shards) * 100;
}

export function clampLane(lane) {
  return Math.max(0, Math.min(2, Math.trunc(lane)));
}

export function laneForX(x) {
  return clampLane(Math.round((x - LANES[0]) / (LANES[1] - LANES[0])));
}

/**
 * Advance only vertical movement. Support is -Infinity over a hole. A grounded
 * runner walks off higher/lower edges instead of snapping to a new height.
 */
export function stepVertical(body, delta, supportHeight = 0) {
  let { y, verticalVelocity, grounded } = body;
  const previousY = y;
  const hasSupport = Number.isFinite(supportHeight);
  if (grounded) {
    if (!hasSupport || Math.abs(supportHeight - y) > 0.08) grounded = false;
    else {
      y = supportHeight;
      verticalVelocity = 0;
    }
  }
  let landed = false;
  if (!grounded) {
    verticalVelocity -= GRAVITY * delta;
    y += verticalVelocity * delta;
    if (verticalVelocity <= 0 && hasSupport && previousY >= supportHeight - 0.02 && y <= supportHeight) {
      y = supportHeight;
      verticalVelocity = 0;
      grounded = true;
      landed = true;
    }
  }
  return { y, verticalVelocity, grounded, landed };
}

function terrainKind(entity) {
  return entity.userData?.kind ?? entity.kind;
}

function terrainLane(entity) {
  return entity.userData?.lane ?? entity.lane;
}

function terrainZ(entity) {
  return entity.position?.z ?? entity.z;
}

function terrainLength(entity) {
  return entity.userData?.length ?? entity.length
    ?? (terrainKind(entity) === EntityKind.GAP ? GAP_LENGTH : PLATFORM_LENGTH);
}

function terrainHeight(entity) {
  return entity.userData?.height ?? entity.y ?? PLATFORM_HEIGHT;
}

function inTerrainBand(entity, lane, z, travel = 0) {
  return terrainLane(entity) === lane
    && Math.abs(terrainZ(entity) + travel - z) <= terrainLength(entity) * 0.5;
}

/** Return the surface under a lane, ignoring platform tops approached below. */
export function supportHeightAt(entities, lane, z, currentY = 0, travel = 0) {
  let platformHeight = -Infinity;
  let hasGap = false;
  for (const entity of entities) {
    if (!inTerrainBand(entity, lane, z, travel)) continue;
    const kind = terrainKind(entity);
    if (kind === EntityKind.GAP) hasGap = true;
    if (kind === EntityKind.PLATFORM && currentY >= terrainHeight(entity) - 0.12) {
      platformHeight = Math.max(platformHeight, terrainHeight(entity));
    }
  }
  if (Number.isFinite(platformHeight)) return platformHeight;
  return hasGap ? -Infinity : 0;
}

export function collidesWith(kind, player) {
  if (kind === EntityKind.BARRIER) return player.y < 0.82;
  if (kind === EntityKind.BEAM) return player.slideTime <= 0;
  if (kind === EntityKind.WALL) return true;
  return false;
}

export function resolveObstacleHit(stumbleTime) {
  if (stumbleTime > 0) return { gameOver: true, stumbleTime: 0 };
  return { gameOver: false, stumbleTime: STUMBLE_DURATION };
}

/**
 * Thirteen readable rows. Every row has a lane or a universal action that survives.
 * The returned plain data is shared by the renderer and the rules tests.
 */
export function createPattern(pattern, random = Math.random, powerup = null) {
  const lane = () => Math.floor(random() * 3);
  const a = lane();
  const b = (a + 1 + Math.floor(random() * 2)) % 3;
  const safe = 3 - a - b;
  const rows = [];
  const add = (kind, laneIndex, z = SPAWN_Z, y, length) => rows.push({
    kind, lane: laneIndex, z,
    ...(y === undefined ? {} : { y }),
    ...(length === undefined ? {} : { length }),
  });
  const shards = (laneIndex, z, count = 4) => {
    for (let i = 0; i < count; i += 1) add(EntityKind.SHARD, laneIndex, z - i * 2.2, SHARD_HEIGHT);
  };
  const jumpArc = (laneIndex, z) => {
    // Approach from +Z: rise over the response, then descend beyond it.
    for (let i = 0; i < BARRIER_ARC_OFFSETS.length; i += 1) {
      add(EntityKind.SHARD, laneIndex, z + BARRIER_ARC_OFFSETS[i], BARRIER_ARC_HEIGHTS[i]);
    }
  };
  const barrier = (laneIndex, z = SPAWN_Z) => {
    add(EntityKind.BARRIER, laneIndex, z);
    jumpArc(laneIndex, z);
  };
  const gap = (laneIndex, z = SPAWN_Z, length = GAP_LENGTH, withShards = true) => {
    add(EntityKind.GAP, laneIndex, z, undefined, length);
    if (withShards) jumpArc(laneIndex, z);
  };
  const platform = (laneIndex, z, height = PLATFORM_HEIGHT, length = PLATFORM_LENGTH) => {
    add(EntityKind.PLATFORM, laneIndex, z, height, length);
    for (let i = 0; i < 5; i += 1) {
      add(EntityKind.SHARD, laneIndex, z + 1.8 - i * 0.9, height + SHARD_HEIGHT);
    }
  };

  switch (pattern) {
    case 0:
      add(EntityKind.WALL, a); shards(b, SPAWN_Z + 4); break;
    case 1:
      add(EntityKind.WALL, a); barrier(b); shards(safe, SPAWN_Z + 3); break;
    case 2:
      for (let i = 0; i < 3; i += 1) barrier(i);
      break;
    case 3:
      for (let i = 0; i < 3; i += 1) add(EntityKind.BEAM, i);
      shards(a, SPAWN_Z + 5, 3); break;
    case 4:
      add(EntityKind.WALL, a); add(EntityKind.WALL, b); shards(safe, SPAWN_Z + 4); break;
    case 5:
      add(EntityKind.BEAM, a); add(EntityKind.WALL, b); shards(safe, SPAWN_Z + 3); break;
    case 6:
      shards(a, SPAWN_Z + 4, 7); break;
    case 7:
      barrier(a); shards((a + 1) % 3, SPAWN_Z + 4); break;
    case 8:
      add(EntityKind.BEAM, a); shards((a + 2) % 3, SPAWN_Z + 4); break;
    case 9: // One lane drops away; jump it or choose either solid lane.
      gap(a); shards(b, SPAWN_Z + 4); break;
    case 10: // A full-width break makes jumping the universal response.
      for (let i = 0; i < 3; i += 1) gap(i);
      break;
    case 11: // Optional elevated data route on an island over a long void.
      gap(a, SPAWN_Z, LONG_GAP_LENGTH, false);
      platform(a, SPAWN_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH);
      shards(b, SPAWN_Z + 4);
      break;
    case 12: // Raised section, short gap, then a higher landing platform.
      platform(a, SPAWN_Z + 4, 0.75, 6);
      gap(a, SPAWN_Z - 4, 4, false);
      platform(a, SPAWN_Z - 10, 1.15, 5);
      shards(b, SPAWN_Z + 4);
      break;
    default:
      throw new RangeError(`Unknown pattern: ${pattern}`);
  }

  if (isPowerupKind(powerup)) {
    // Vertical rows reserve clean track before their near edge. Other rows use
    // the established pickup position behind the response row.
    const z = SPAWN_Z + (rows.some((entity) => isTerrainKind(entity.kind)) ? 12 : POWERUP_Z_OFFSET);
    const firstLane = lane();
    const candidates = Array.from({ length: 3 }, (_, index) => (firstLane + index) % 3);
    const clearLane = (candidate, avoidWalls) => !rows.some((entity) => entity.lane === candidate && (
      Math.abs(entity.z - z) < 2.5 || (avoidWalls && entity.kind === EntityKind.WALL)
    ));
    const pickupLane = candidates.find((candidate) => clearLane(candidate, true))
      ?? candidates.find((candidate) => clearLane(candidate, false));
    if (pickupLane !== undefined) add(powerup, pickupLane, z, SHARD_HEIGHT);
  }
  return rows;
}

export function shardIntersectsSolid(shard, solid) {
  if (shard.kind !== EntityKind.SHARD || shard.lane !== solid.lane) return false;
  if (solid.kind !== EntityKind.BARRIER && solid.kind !== EntityKind.WALL) return false;
  // Conservative bounds include shard depth, half-height and idle bob.
  const solidHalfDepth = solid.kind === EntityKind.BARRIER ? 0.31 : 0.37;
  if (Math.abs(shard.z - solid.z) > solidHalfDepth + 0.43) return false;
  const y = shard.y ?? SHARD_HEIGHT;
  const solidTop = solid.kind === EntityKind.BARRIER ? 1.05 : 3.02;
  return y - 0.75 < solidTop && y + 0.75 > 0;
}

export function shardsClearSolids(rows) {
  const shards = rows.filter((entity) => entity.kind === EntityKind.SHARD);
  const solids = rows.filter((entity) => entity.kind === EntityKind.BARRIER || entity.kind === EntityKind.WALL);
  return shards.every((shard) => solids.every((solid) => !shardIntersectsSolid(shard, solid)));
}

export function gapCrossable(gap, rows) {
  if ((gap.length ?? GAP_LENGTH) <= MAX_JUMPABLE_GAP) return true;
  // A long void needs an intermediate landing island in the same lane.
  return rows.some((entity) => entity.kind === EntityKind.PLATFORM && entity.lane === gap.lane
    && Math.abs(entity.z - gap.z) + (entity.length ?? PLATFORM_LENGTH) * 0.5 < (gap.length ?? GAP_LENGTH) * 0.5);
}

export function rowHasSolution(rows) {
  const hazards = rows.filter((entity) => isObstacleKind(entity.kind) && entity.z === SPAWN_Z);
  const gaps = rows.filter((entity) => entity.kind === EntityKind.GAP && entity.z === SPAWN_Z);
  for (let lane = 0; lane < 3; lane += 1) {
    const laneHazards = hazards.filter((entity) => entity.lane === lane);
    const laneGaps = gaps.filter((entity) => entity.lane === lane);
    const terrainPassable = laneGaps.every((gap) => gapCrossable(gap, rows));
    const obstaclesPassable = laneHazards.length === 0
      || (laneGaps.length === 0 && laneHazards.every((entity) => entity.kind === EntityKind.BEAM))
      || laneHazards.every((entity) => entity.kind === EntityKind.BARRIER);
    if (terrainPassable && obstaclesPassable) return true;
  }
  return false;
}
