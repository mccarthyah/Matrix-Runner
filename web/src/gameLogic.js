export const LANES = Object.freeze([-2.8, 0, 2.8]);
export const PLAYER_Z = 4;
export const SPAWN_Z = -112;
export const BASE_SPEED = 18;
export const MAX_SPEED = 34;
export const STUMBLE_DURATION = 10;
export const SHARD_HEIGHT = 1.15;
export const JUMP_VELOCITY = 11.5;
export const GRAVITY = 30;
export const JUMP_APEX_TIME = JUMP_VELOCITY / GRAVITY;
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
});

export function speedForDistance(distance) {
  return Math.min(MAX_SPEED, BASE_SPEED + Math.max(0, distance) * 0.0075);
}

export function scoreFor(distance, shards) {
  return Math.floor(Math.max(0, distance) * 10) + Math.max(0, shards) * 100;
}

export function clampLane(lane) {
  return Math.max(0, Math.min(2, Math.trunc(lane)));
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
 * Nine readable rows. Every row has a lane or a universal action that survives.
 * The returned plain data is shared by the renderer and the rules tests.
 */
export function createPattern(pattern, random = Math.random) {
  const lane = () => Math.floor(random() * 3);
  const a = lane();
  const b = (a + 1 + Math.floor(random() * 2)) % 3;
  const safe = 3 - a - b;
  const rows = [];
  const add = (kind, laneIndex, z = SPAWN_Z, y) => rows.push({
    kind, lane: laneIndex, z, ...(y === undefined ? {} : { y }),
  });
  const shards = (laneIndex, z, count = 4) => {
    for (let i = 0; i < count; i += 1) add(EntityKind.SHARD, laneIndex, z - i * 2.2, SHARD_HEIGHT);
  };
  const barrier = (laneIndex, z = SPAWN_Z) => {
    add(EntityKind.BARRIER, laneIndex, z);
    // Approach from +Z: rise over the solid, then descend beyond it.
    for (let i = 0; i < BARRIER_ARC_OFFSETS.length; i += 1) {
      add(EntityKind.SHARD, laneIndex, z + BARRIER_ARC_OFFSETS[i], BARRIER_ARC_HEIGHTS[i]);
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
    default:
      add(EntityKind.BEAM, a); shards((a + 2) % 3, SPAWN_Z + 4); break;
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
  const hazards = rows.filter((entity) => entity.kind !== EntityKind.SHARD && entity.z === SPAWN_Z);
  if (hazards.length === 0) return true;
  for (let lane = 0; lane < 3; lane += 1) {
    const laneHazards = hazards.filter((entity) => entity.lane === lane);
    if (laneHazards.length === 0) return true;
    if (laneHazards.every((entity) => entity.kind === EntityKind.BARRIER)) return true;
    if (laneHazards.every((entity) => entity.kind === EntityKind.BEAM)) return true;
  }
  return false;
}
