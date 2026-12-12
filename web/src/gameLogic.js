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
// Once a pulled shard is this close to the runner's chest it is inside the body
// and counts as collected, so it visibly lands on the runner.
export const MAGNET_COLLECT_RADIUS = 0.55;
export const POWERUP_ROW_INTERVAL = 10;
export const TURN_MIN_DISTANCE = 640;
export const TURN_MAX_DISTANCE = 960;
export const AREA_TRANSITION_LENGTH = 90;
export const AREA_TRANSITION_LEAD = 120;
export const AREA_MIN_DISTANCE = 1200;
export const AREA_MAX_DISTANCE = 1600;
export const FIRST_AREA_TRANSITION_AT = 900;
export const TURN_INPUT_DISTANCE = 22;
export const TURN_BARRIER_OFFSET = 4.65;
// The amber centre-lane strip sits on the approach side of the junction.
// Preselected turns commit here, 9.3 m before the physical barrier.
export const TURN_CENTER_OFFSET = 4.65;
export const POST_TURN_HAZARD_DISTANCE = 75;
export const POST_TURN_HAZARD_Z = PLAYER_Z - POST_TURN_HAZARD_DISTANCE;
export const POST_TURN_SAFE_SPAWN_Z = -8;
export const POST_TURN_RECOVERY_SHARDS = 16;
export const POST_TURN_DETAIL_HILL_Z = -51;
export const POST_TURN_DETAIL_SHARD_Z = -61.5;
export const POST_TURN_DETAIL_SHARDS_PER_LANE = 4;
export const POST_TURN_CONNECTOR_Z = -77;
export const POST_TURN_CONNECTOR_SPACING = 4.5;
export const POST_TURN_CONNECTOR_SHARDS_PER_LANE = 5;
export const CAMERA_TURN_DURATION = 0.72;
export const TURN_TRAVEL_SCALE = 0.45;
export const POST_TURN_REVEAL_MIN_HAZARD_DISTANCE = POST_TURN_HAZARD_DISTANCE
  - MAX_SPEED * BOOST_MULTIPLIER * CAMERA_TURN_DURATION * TURN_TRAVEL_SCALE;
export const POWERUP_Z_OFFSET = -10;
export const SHARD_HEIGHT = 1.15;
export const JUMP_VELOCITY = 11.5;
export const JUMP_PAD_VELOCITY = 20;
export const GRAVITY = 30;
export const DEATH_DURATION = 1.4;
export const REDUCED_DEATH_DURATION = 0.75;
export const DEATH_SLOW_SCALE = 0.18;
export const JUMP_APEX_TIME = JUMP_VELOCITY / GRAVITY;
export const JUMP_PAD_APEX_TIME = JUMP_PAD_VELOCITY / GRAVITY;
export const JUMP_PAD_FLIGHT_TIME = JUMP_PAD_APEX_TIME * 2;
export const JUMP_PAD_Z = SPAWN_Z + 12;
export const JUMP_PAD_LENGTH = 3.2;
export const JUMP_PAD_REFERENCE_SPEED = 24;
export const JUMP_PAD_RUNWAY_HEIGHT = 4.5;
export const JUMP_PAD_RUNWAY_NEAR_DISTANCE = 16;
export const JUMP_PAD_RUNWAY_LENGTH = 30;
export const JUMP_PAD_RUNWAY_TOP_SHARDS = 7;
export const JUMP_PAD_BARRIER_HEIGHT = 4.8;
export const JUMP_PAD_BARRIER_LENGTH = 4.5;
export const JUMP_PAD_BARRIER_NEAR_TIME = 0.45;
export const JUMP_PAD_BARRIER_POWERUP_LIFT = 1.5;
export const JUMP_PAD_ROW_MARGIN = 10;
export const JUMP_PAD_ARC_TIME_OFFSETS = Object.freeze([0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.2, -0.3, -0.4]);
export const BASE_PATTERN_COUNT = 13;
export const JUMP_PAD_PATTERN = 13;
export const JUMP_PAD_RUNWAY_PATTERN = 14;
export const JUMP_PAD_BARRIER_PATTERN = 15;
export const JUMP_PAD_BARRIER_POWERUP_PATTERN = 16;
export const STANDARD_PATTERN_COUNT = 17;
export const TURN_PATTERN_START = 17;
export const PATTERN_COUNT = 20;
export const RAMP_LENGTH = 6;
export const PLATFORM_LENGTH = 4.5;
export const PLATFORM_HEIGHT = 0.85;
export const GROUND_SNAP_DISTANCE = 0.6;
export const TERRAIN_POWERUP_Z_OFFSET = 18;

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
export function jumpHeightAt(time, velocity = JUMP_VELOCITY) {
  return velocity * time - 0.5 * GRAVITY * time * time;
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
  RAMP: 'ramp',
  PLATFORM: 'platform',
  TURN: 'turn',
  JUMP_PAD: 'jumpPad',
  RUNWAY: 'runway',
});

export function isTerrainKind(kind) {
  return kind === EntityKind.RAMP || kind === EntityKind.PLATFORM
    || kind === EntityKind.JUMP_PAD || kind === EntityKind.RUNWAY;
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

/** Build the whole exit before the camera turns so no entity pops into view. */
export function createPostTurnExitRow(rows) {
  const offset = POST_TURN_HAZARD_Z - SPAWN_Z;
  const exit = rows
    .filter((entity) => entity.kind !== EntityKind.TURN && !entity.gapFill)
    .map((entity) => ({ ...entity, z: entity.z + offset }));
  const trail = Array.from({ length: POST_TURN_RECOVERY_SHARDS }, (_, index) => ({
    kind: EntityKind.SHARD,
    lane: 1,
    z: POST_TURN_SAFE_SPAWN_Z - index * 2.2,
    y: SHARD_HEIGHT,
  }));
  return [...exit, ...trail];
}

/** Fill the space before the first hazard with coherent, non-damaging detail. */
export function createPostTurnDetailRows(random = Math.random) {
  const hill = createPattern(10, random).map((entity) => ({
    ...entity, z: entity.z + POST_TURN_DETAIL_HILL_Z - SPAWN_Z,
  }));
  const trails = [];
  for (let lane = 0; lane < 3; lane += 1) {
    for (let index = 0; index < POST_TURN_DETAIL_SHARDS_PER_LANE; index += 1) {
      trails.push({
        kind: EntityKind.SHARD, lane,
        z: POST_TURN_DETAIL_SHARD_Z - lane * 0.6 - index * 2.2,
        y: SHARD_HEIGHT,
      });
    }
  }
  return [...hill, ...trails];
}

/** Bridge the dense exit to a continuation row already built at the normal origin. */
export function createPostTurnConnectorRows(exitRows, continuationRows) {
  const blockers = [...exitRows, ...continuationRows];
  const rows = [];
  for (let lane = 0; lane < 3; lane += 1) {
    for (let index = 0; index < POST_TURN_CONNECTOR_SHARDS_PER_LANE; index += 1) {
      const z = POST_TURN_CONNECTOR_Z - lane * 0.7 - index * POST_TURN_CONNECTOR_SPACING;
      const blocked = blockers.some((entity) => {
        if (entity.lane !== lane) return false;
        const separation = Math.abs(entity.z - z);
        if (isTerrainKind(entity.kind)) return separation <= (entity.length ?? PLATFORM_LENGTH) * 0.5 + 0.75;
        if (isPowerupKind(entity.kind)) return separation < 2.5;
        if (isObstacleKind(entity.kind)) return separation < 2;
        return entity.kind === EntityKind.SHARD && separation < 1.4;
      });
      if (!blocked) rows.push({ kind: EntityKind.SHARD, lane, z, y: SHARD_HEIGHT, postTurnConnector: true });
    }
  }
  return rows;
}

/** Select another long junction segment after the opening or a successful turn. */
export function nextTurnDistance(fromDistance, random = Math.random) {
  return fromDistance + TURN_MIN_DISTANCE + random() * (TURN_MAX_DISTANCE - TURN_MIN_DISTANCE);
}

/** Area changes have their own much slower distance cadence, independent of turns. */
export function nextAreaDistance(fromDistance, random = Math.random) {
  return fromDistance + AREA_MIN_DISTANCE + random() * (AREA_MAX_DISTANCE - AREA_MIN_DISTANCE);
}

export function areaTransitionProgress(distance, startAt) {
  return Math.max(0, Math.min(1, (distance - startAt) / AREA_TRANSITION_LENGTH));
}

export function turnAllows(turn, direction) {
  if (direction !== -1 && direction !== 1) return false;
  return turn === 'both' || (turn === 'left' && direction === -1) || (turn === 'right' && direction === 1);
}

/** Smooth camera-only motion, with zero speed and acceleration at both ends. */
export function turnEase(progress) {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Valid input wins; active Boost selects an open branch when input is absent or wrong. */
export function resolveTurn(turn, selectedDirection = 0, boostActive = false) {
  const selected = turnAllows(turn, selectedDirection);
  const fallback = turn === 'left' ? -1 : turn === 'right' || turn === 'both' ? 1 : 0;
  const automatic = !selected && boostActive && fallback !== 0;
  return {
    valid: selected || automatic,
    direction: selected ? selectedDirection : automatic ? fallback : 0,
    automatic,
  };
}

export function powerupForRow(rowIndex) {
  if (rowIndex <= 0 || rowIndex % POWERUP_ROW_INTERVAL !== 0) return null;
  const pickupIndex = rowIndex / POWERUP_ROW_INTERVAL - 1;
  return pickupIndex % 2 === 0 ? EntityKind.MAGNET : EntityKind.BOOST;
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

export function baseRowSpacing(speed) {
  const progression = Math.max(0, Math.min(1, (speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)));
  return 24 + (17 - 24) * progression;
}

/** Reserve the entire automatic flight and optional runway/drop before the next row. */
export function jumpPadRowSpacing(pattern, speed) {
  const approach = JUMP_PAD_Z - SPAWN_Z;
  const safeSpeed = Math.max(0, speed);
  if (pattern === JUMP_PAD_PATTERN || pattern === JUMP_PAD_BARRIER_PATTERN || pattern === JUMP_PAD_BARRIER_POWERUP_PATTERN) {
    return Math.max(0, safeSpeed * JUMP_PAD_FLIGHT_TIME + JUMP_PAD_ROW_MARGIN - approach);
  }
  if (pattern === JUMP_PAD_RUNWAY_PATTERN) {
    const runwayFar = JUMP_PAD_RUNWAY_NEAR_DISTANCE + JUMP_PAD_RUNWAY_LENGTH;
    const dropTime = Math.sqrt(2 * JUMP_PAD_RUNWAY_HEIGHT / GRAVITY);
    return Math.max(0, runwayFar + safeSpeed * dropTime + JUMP_PAD_ROW_MARGIN - approach);
  }
  return 0;
}

export function jumpPadTerrainExtra(pattern, speed) {
  return Math.max(0, jumpPadRowSpacing(pattern, speed) - baseRowSpacing(speed));
}

export function scoreFor(distance, shards) {
  return Math.floor(Math.max(0, distance) * 10) + Math.max(0, shards) * 100;
}

export function clampLane(lane) {
  return Math.max(0, Math.min(2, Math.trunc(lane)));
}

/** Outward input at a course edge is a hit, not a silently clamped move. */
export function wouldLeaveCauseway(lane, direction) {
  return (direction < 0 && lane <= 0) || (direction > 0 && lane >= LANES.length - 1);
}

export function laneForX(x) {
  return clampLane(Math.round((x - LANES[0]) / (LANES[1] - LANES[0])));
}

/** Follow gradual terrain slopes while retaining ballistic jumps and edge falls. */
export function stepVertical(body, delta, supportHeight = 0) {
  let { y, verticalVelocity, grounded } = body;
  const previousY = y;
  const hasSupport = Number.isFinite(supportHeight);
  if (grounded) {
    if (!hasSupport || Math.abs(supportHeight - y) > GROUND_SNAP_DISTANCE) grounded = false;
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
  // A continuous causeway cannot be missed permanently if a handoff starts
  // just below its surface. Preserve falling only when support is absent.
  if (hasSupport && y < 0) {
    y = 0;
    verticalVelocity = Math.max(0, verticalVelocity);
    grounded = verticalVelocity === 0;
    landed = grounded;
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
    ?? (terrainKind(entity) === EntityKind.RAMP ? RAMP_LENGTH : PLATFORM_LENGTH);
}

export function hasPassedCamera(entity) {
  const length = isTerrainKind(terrainKind(entity)) ? terrainLength(entity) : 0;
  return terrainZ(entity) - length * 0.5 > 13;
}

function terrainHeight(entity) {
  return entity.userData?.height ?? entity.y ?? PLATFORM_HEIGHT;
}

function terrainStartHeight(entity) {
  return entity.userData?.startHeight ?? entity.startY ?? 0;
}

function inTerrainBand(entity, lane, z, travel = 0) {
  return terrainLane(entity) === lane
    && Math.abs(terrainZ(entity) + travel - z) <= terrainLength(entity) * 0.5;
}

export function terrainSurfaceHeightAt(entity, z, travel = 0) {
  const endHeight = terrainHeight(entity);
  if (terrainKind(entity) !== EntityKind.RAMP) return endHeight;
  const length = terrainLength(entity);
  const nearEdge = terrainZ(entity) + travel + length * 0.5;
  const progress = Math.max(0, Math.min(1, (nearEdge - z) / length));
  return terrainStartHeight(entity) + (endHeight - terrainStartHeight(entity)) * progress;
}

/** Return the continuous causeway or raised surface under a lane. */
export function supportHeightAt(entities, lane, z, currentY = 0, travel = 0) {
  let support = 0;
  for (const entity of entities) {
    if (!isTerrainKind(terrainKind(entity)) || !inTerrainBand(entity, lane, z, travel)) continue;
    const surface = terrainSurfaceHeightAt(entity, z, travel);
    if (currentY >= surface - GROUND_SNAP_DISTANCE) support = Math.max(support, surface);
  }
  return support;
}

/** A low lane change into an overlapping raised section meets its vertical side. */
export function hitsRaisedPlatformSide(entities, lane, z, currentY = 0, travel = 0) {
  return entities.some((entity) => (terrainKind(entity) === EntityKind.PLATFORM || terrainKind(entity) === EntityKind.RUNWAY)
    && inTerrainBand(entity, lane, z, travel)
    && currentY < terrainHeight(entity) - 0.12);
}

export function terrainDepth(rows) {
  const terrain = rows.filter((entity) => isTerrainKind(entity.kind));
  if (terrain.length === 0) return 0;
  const near = Math.max(...terrain.map((entity) => entity.z + entity.length * 0.5));
  const far = Math.min(...terrain.map((entity) => entity.z - entity.length * 0.5));
  return near - far;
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
 * Seventeen obstacle/terrain rows plus left, right, and two-way junctions.
 * The returned plain data is shared by the renderer and the rules tests.
 */
export function createPattern(pattern, random = Math.random, powerup = null, jumpSpeed = JUMP_PAD_REFERENCE_SPEED) {
  const lane = () => Math.floor(random() * 3);
  const a = lane();
  const b = (a + 1 + Math.floor(random() * 2)) % 3;
  const safe = 3 - a - b;
  const rows = [];
  const add = (kind, laneIndex, z = SPAWN_Z, y, length, startY) => rows.push({
    kind, lane: laneIndex, z,
    ...(y === undefined ? {} : { y }),
    ...(length === undefined ? {} : { length }),
    ...(startY === undefined ? {} : { startY }),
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
  const ramp = (laneIndex, z, startHeight, endHeight, length = RAMP_LENGTH) => {
    add(EntityKind.RAMP, laneIndex, z, endHeight, length, startHeight);
  };
  const platform = (laneIndex, z, height = PLATFORM_HEIGHT, length = PLATFORM_LENGTH, withShards = true) => {
    add(EntityKind.PLATFORM, laneIndex, z, height, length);
    if (withShards) {
      const count = Math.max(3, Math.floor(length));
      for (let i = 0; i < count; i += 1) {
        add(EntityKind.SHARD, laneIndex, z + (count - 1) * 0.45 - i * 0.9, height + SHARD_HEIGHT);
      }
    }
  };
  const hill = (laneIndex, z, height = PLATFORM_HEIGHT, withShards = true) => {
    const rampOffset = PLATFORM_LENGTH * 0.5 + RAMP_LENGTH * 0.5;
    ramp(laneIndex, z + rampOffset, 0, height);
    platform(laneIndex, z, height, PLATFORM_LENGTH, withShards);
    ramp(laneIndex, z - rampOffset, height, 0);
  };
  const terrace = (laneIndex, z, withShards = false) => {
    ramp(laneIndex, z + 9.75, 0, 0.7);
    platform(laneIndex, z + 5.25, 0.7, 3, withShards);
    ramp(laneIndex, z + 0.75, 0.7, 1.4);
    platform(laneIndex, z - 4.5, 1.4, PLATFORM_LENGTH, withShards);
    ramp(laneIndex, z - 9.75, 1.4, 0);
  };
  const jumpPad = (laneIndex, mode = 'none') => {
    const padZ = JUMP_PAD_Z;
    const launchSpeed = Math.max(1, jumpSpeed);
    const apexZ = padZ - launchSpeed * JUMP_PAD_APEX_TIME;
    const withRunway = mode === 'runway';
    const runwayNear = padZ - JUMP_PAD_RUNWAY_NEAR_DISTANCE;
    const runwayFar = runwayNear - JUMP_PAD_RUNWAY_LENGTH;
    add(EntityKind.JUMP_PAD, laneIndex, padZ, 0, JUMP_PAD_LENGTH);
    for (const offset of JUMP_PAD_ARC_TIME_OFFSETS) {
      const time = JUMP_PAD_APEX_TIME - offset;
      const z = apexZ + offset * launchSpeed;
      let height = jumpHeightAt(time, JUMP_PAD_VELOCITY);
      if (withRunway && time > JUMP_PAD_APEX_TIME && z <= runwayNear && z >= runwayFar) {
        height = Math.max(height, JUMP_PAD_RUNWAY_HEIGHT);
      }
      add(EntityKind.SHARD, laneIndex, z, PLAYER_COLLECTION_HEIGHT + height);
    }
    if (withRunway) {
      add(EntityKind.RUNWAY, laneIndex, runwayNear - JUMP_PAD_RUNWAY_LENGTH * 0.5,
        JUMP_PAD_RUNWAY_HEIGHT, JUMP_PAD_RUNWAY_LENGTH);
      for (let index = 0; index < JUMP_PAD_RUNWAY_TOP_SHARDS; index += 1) {
        add(EntityKind.SHARD, laneIndex, runwayNear - 4 - index * 3.5,
          JUMP_PAD_RUNWAY_HEIGHT + SHARD_HEIGHT);
      }
    } else if (mode === 'barrier' || mode === 'powerup') {
      const near = padZ - launchSpeed * JUMP_PAD_BARRIER_NEAR_TIME;
      const centre = near - JUMP_PAD_BARRIER_LENGTH * 0.5;
      add(EntityKind.RUNWAY, laneIndex, centre, JUMP_PAD_BARRIER_HEIGHT, JUMP_PAD_BARRIER_LENGTH);
      if (mode === 'powerup') {
        const topKind = isPowerupKind(powerup) ? powerup : random() < 0.5 ? EntityKind.MAGNET : EntityKind.BOOST;
        add(topKind, laneIndex, centre, JUMP_PAD_BARRIER_HEIGHT + JUMP_PAD_BARRIER_POWERUP_LIFT);
      }
    }
    shards((laneIndex + 1) % 3, padZ + 4, 5);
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
    case 9: // Optional low hill; the other lanes remain on the base causeway.
      hill(a, SPAWN_Z, PLATFORM_HEIGHT);
      shards(b, SPAWN_Z + 4);
      break;
    case 10: // The whole causeway rises, crests, and descends without a break.
      for (let i = 0; i < 3; i += 1) hill(i, SPAWN_Z, 1.1, i === a);
      break;
    case 11: // Split-height routes introduce two elevations alongside a flat lane.
      hill(a, SPAWN_Z, PLATFORM_HEIGHT);
      hill(b, SPAWN_Z, 1.25, false);
      shards(safe, SPAWN_Z + 4);
      break;
    case 12: // A two-level terrace climbs twice before returning to ground level.
      for (let i = 0; i < 3; i += 1) terrace(i, SPAWN_Z, i === a);
      break;
    case JUMP_PAD_PATTERN:
      jumpPad(a);
      break;
    case JUMP_PAD_RUNWAY_PATTERN:
      jumpPad(a, 'runway');
      break;
    case JUMP_PAD_BARRIER_PATTERN:
      jumpPad(a, 'barrier');
      break;
    case JUMP_PAD_BARRIER_POWERUP_PATTERN:
      jumpPad(a, 'powerup');
      break;
    case 17:
    case 18:
    case 19:
      rows.push({ kind: EntityKind.TURN, lane: 1, z: SPAWN_Z, turn: ['left', 'right', 'both'][pattern - TURN_PATTERN_START] });
      break;
    default:
      throw new RangeError(`Unknown pattern: ${pattern}`);
  }

  // Sparse obstacle rows receive a short approach trail. These marked filler
  // shards are excluded from turn exits, which have their own dense layout.
  if (pattern <= 8) {
    const gapLane = [safe, safe, a, (a + 1) % 3, safe, safe, (a + 1) % 3, (a + 2) % 3, (a + 1) % 3][pattern];
    const firstFiller = rows.length;
    shards(gapLane, SPAWN_Z + 12, 4);
    for (let index = firstFiller; index < rows.length; index += 1) rows[index].gapFill = true;
  }

  if (isPowerupKind(powerup) && pattern !== JUMP_PAD_BARRIER_POWERUP_PATTERN
    && !rows.some((entity) => entity.kind === EntityKind.TURN)) {
    // Terrain rows reserve flat track before their first uphill face.
    const z = SPAWN_Z + (rows.some((entity) => isTerrainKind(entity.kind))
      ? TERRAIN_POWERUP_Z_OFFSET : POWERUP_Z_OFFSET);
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

export function rowHasSolution(rows) {
  const hazards = rows.filter((entity) => isObstacleKind(entity.kind) && entity.z === SPAWN_Z);
  for (let lane = 0; lane < 3; lane += 1) {
    const laneHazards = hazards.filter((entity) => entity.lane === lane);
    const obstaclesPassable = laneHazards.length === 0
      || laneHazards.every((entity) => entity.kind === EntityKind.BEAM)
      || laneHazards.every((entity) => entity.kind === EntityKind.BARRIER);
    if (obstaclesPassable) return true;
  }
  return false;
}
