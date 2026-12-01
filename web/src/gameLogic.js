export const LANES = Object.freeze([-2.8, 0, 2.8]);
export const PLAYER_Z = 4;
export const SPAWN_Z = -112;
export const BASE_SPEED = 18;
export const MAX_SPEED = 34;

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
  const add = (kind, laneIndex, z = SPAWN_Z) => rows.push({ kind, lane: laneIndex, z });
  const shards = (laneIndex, z, count = 4) => {
    for (let i = 0; i < count; i += 1) add(EntityKind.SHARD, laneIndex, z - i * 2.2);
  };

  switch (pattern) {
    case 0:
      add(EntityKind.WALL, a); shards(b, SPAWN_Z + 4); break;
    case 1:
      add(EntityKind.WALL, a); add(EntityKind.BARRIER, b); shards(safe, SPAWN_Z + 3); break;
    case 2:
      for (let i = 0; i < 3; i += 1) add(EntityKind.BARRIER, i);
      shards(a, SPAWN_Z + 5, 3); break;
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
      add(EntityKind.BARRIER, a); shards((a + 1) % 3, SPAWN_Z + 4); break;
    default:
      add(EntityKind.BEAM, a); shards((a + 2) % 3, SPAWN_Z + 4); break;
  }
  return rows;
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
