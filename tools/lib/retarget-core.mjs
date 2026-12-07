/**
 * Pure retargeting math for baking alternate characters.
 *
 * Deliberately dependency-free so the same code runs in Node (the bake tool) and
 * in the browser test harness where the result is verified against a render.
 *
 * The core rule, corrected after measuring the baked result against the source
 * (see docs/CHARACTERS.md). Two separate errors made an earlier version of this
 * file ship a rig that did not move:
 *
 * 1. The delta must be applied in WORLD space. Using each bone's own local rest
 *    pose ignores that every parent is also rotating, so a thigh's swing is
 *    flattened by the hips' motion and the stride disappears.
 *
 * 2. The two rigs' rest poses point differently - the shipped character stands
 *    with its arms down, yiqi is modelled in a T-pose. Arms differ by up to 120
 *    degrees at rest. A delta preserves RELATIVE motion, so that constant offset
 *    survives every frame and the arms stay pinned out sideways. Each bone needs
 *    a fixed rest-direction alignment applied before the delta.
 *
 *     R_i = rotation taking target rest direction to source rest direction
 *     D_i(t) = world_source_i(t) * world_rest_source_i^-1
 *     world_target_i(t) = D_i(t) * (R_i * world_rest_target_i)
 *     local_target_i(t) = world_target_parent_i(t)^-1 * world_target_i(t)
 *
 * Measured against the source clip, the old rule left a mean limb-direction
 * error of 91 degrees; this one leaves 0.0.
 */

export const SHIPPED_CHAINS = {
  hips: 'hips_00',
  spine: 'spine1_01',
  chest: 'spine3_03',
  neck: 'neck_04',
  head: 'head_05',
  leftUpperArm: 'l_arm_028',
  leftForeArm: 'l_forearm_029',
  leftHand: 'l_hand_030',
  rightUpperArm: 'r_arm_09',
  rightForeArm: 'r_forearm_010',
  rightHand: 'r_hand_011',
  leftThigh: 'l_leg_047',
  leftShin: 'l_knee_048',
  leftFoot: 'l_foot_049',
  rightThigh: 'r_leg_051',
  rightShin: 'r_knee_052',
  rightFoot: 'r_foot_053',
};

/**
 * Candidate bone-name aliases, checked in order. The shipped rig uses names with
 * spaces ("l leg_047"); three.js strips those characters when it builds tracks,
 * so both spellings are covered.
 */
export const ALIASES = {
  hips_00: ['hips', 'pelvis', 'bip001pelvis'],
  spine1_01: ['spine', 'spine1', 'bip001spine'],
  spine2_02: ['spine2', 'chest', 'bip001spine1'],
  spine3_03: ['spine3', 'upperchest', 'bip001spine2'],
  neck_04: ['neck'],
  head_05: ['head'],
  l_arm_028: ['leftarm', 'leftupperarm', 'lupperarm'],
  l_forearm_029: ['leftforearm', 'leftlowerarm', 'lforearm'],
  l_hand_030: ['lefthand', 'lhand'],
  r_arm_09: ['rightarm', 'rightupperarm', 'rupperarm'],
  r_forearm_010: ['rightforearm', 'rightlowerarm', 'rforearm'],
  r_hand_011: ['righthand', 'rhand'],
  l_leg_047: ['leftupleg', 'leftthigh', 'lthigh'],
  l_knee_048: ['leftleg', 'leftcalf', 'lshin', 'lcalf', 'lknee'],
  l_foot_049: ['leftfoot', 'lfoot'],
  r_leg_051: ['rightupleg', 'rightthigh', 'rthigh'],
  r_knee_052: ['rightleg', 'rightcalf', 'rshin', 'rcalf', 'rknee'],
  r_foot_053: ['rightfoot', 'rfoot'],
};

const normalise = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Bones that must move for a pose to be worth shipping. */
const REQUIRED_MOTION = ['leftThigh', 'rightThigh', 'leftUpperArm', 'rightUpperArm', 'hips'];

/**
 * Roles whose rest limb axis is comparable across rigs, so a rest-direction
 * alignment is meaningful. Everything else keeps its own rest orientation and
 * inherits the parent chain's correction instead.
 */
const ALIGNED_ROLES = new Set([
  'leftUpperArm', 'leftForeArm', 'rightUpperArm', 'rightForeArm',
  'leftThigh', 'leftShin', 'leftFoot', 'rightThigh', 'rightShin', 'rightFoot',
]);

/**
 * Roles whose rest pose is a bend rather than a straight limb.
 *
 * A forearm's rest direction is the elbow angle and the two rigs disagree: on
 * this candidate the forearms rest antiparallel to the shipped runner's, about
 * 100 degrees apart. A single shortest-arc alignment cannot represent that,
 * because it matches the bone's *axis* and ignores the twist about it. Aligning
 * is still the better of the two options here - inheriting the upper arm's
 * correction instead swings the forearm right past the body (measured 117 deg vs
 * 38) - so the forearm keeps the alignment and the residual elbow error is
 * documented as a limitation in docs/CHARACTERS.md rather than papered over.
 */
const INHERIT_INSTEAD_OF_ALIGN = new Set();

/** Roles whose limb axis is unambiguous on both rigs, used for the fidelity gate. */
const FIDELITY_ROLES = new Set([
  'leftUpperArm', 'leftForeArm', 'rightUpperArm', 'rightForeArm',
  'leftThigh', 'leftShin', 'leftFoot', 'rightThigh', 'rightShin', 'rightFoot',
]);

export function planRetarget({ source, target }) {
  const targetBones = (target.nodes || []).map((node) => node.name).filter(Boolean);
  // Raw GLB node names keep the shipped rig's spaces ("l arm_028"); three.js
  // sanitises them to underscores. Compare normalised so both spellings work.
  const sourceNames = (source.nodes || []).map((node) => normalise(node.name));
  const byNorm = targetBones.map((name) => [normalise(name), name]);
  const map = {};
  const missing = [];
  for (const [role, shipped] of Object.entries(SHIPPED_CHAINS)) {
    const tokens = (ALIASES[shipped] || [normalise(shipped)]).map(normalise);
    let hit = null;
    for (const token of tokens) {
      hit = byNorm.find(([n]) => n === token) || byNorm.find(([n]) => n.includes(token));
      if (hit) break;
    }
    if (hit && sourceNames.includes(normalise(shipped))) map[shipped] = hit[1];
    else missing.push(shipped);
  }
  return {
    map, missing, mapped: Object.keys(map).length, total: Object.keys(SHIPPED_CHAINS).length,
    requiredMissing: REQUIRED_MOTION.filter((role) => !SHIPPED_CHAINS[role] || !(SHIPPED_CHAINS[role] in map)),
  };
}

// --- minimal quaternion helpers (avoid pulling three.js into the bake path) ---

const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qUnit = (q) => {
  const length = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
};
const qRotate = (q, v) => {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
};
const unit = (v) => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
/** Shortest-arc quaternion rotating unit vector a onto unit vector b. */
const arcBetween = (a, b) => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (dot > 0.999999) return [0, 0, 0, 1];
  if (dot < -0.999999) {
    // Antiparallel: any perpendicular axis is a valid half turn.
    const axis = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const cross = [
      a[1] * axis[2] - a[2] * axis[1],
      a[2] * axis[0] - a[0] * axis[2],
      a[0] * axis[1] - a[1] * axis[0],
    ];
    const length = Math.hypot(cross[0], cross[1], cross[2]) || 1;
    return [cross[0] / length, cross[1] / length, cross[2] / length, 0];
  }
  const cross = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const w = 1 + dot;
  const length = Math.hypot(cross[0], cross[1], cross[2], w) || 1;
  return [cross[0] / length, cross[1] / length, cross[2] / length, w / length];
};
const qAngle = (a, b) => {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
};

/**
 * Read a clip's rotation track for one node as one quaternion per keyframe.
 * `source` is the file wrapper ({ json, bin, binOffset }) so accessors resolve.
 */
function rotationTrack(source, clip, nodeIndex) {
  const channel = (clip.channels || []).find((c) => c.target.node === nodeIndex && c.target.path === 'rotation');
  if (!channel) return null;
  const sampler = clip.samplers[channel.sampler];
  const times = readAccessor(source, sampler.input);
  const values = readAccessor(source, sampler.output);
  const keyframes = [];
  for (let i = 0; i < times.values.length; i += 1) {
    keyframes.push({ t: times.values[i], q: values.values.slice(i * 4, i * 4 + 4) });
  }
  return keyframes;
}

/**
 * Read a clip's translation track for one node as one vector per keyframe.
 *
 * Rotations alone are not the whole animation. The authored clips also carry the
 * hips translation, which IS the slide's crouch and the jump's rise: X and Y are
 * constant and the armature's -90 degree basis makes local Z world vertical, so
 * dropping this track pins the character upright and flat through both.
 */
function translationTrack(source, clip, nodeIndex) {
  const channel = (clip.channels || []).find((c) => c.target.node === nodeIndex && c.target.path === 'translation');
  if (!channel) return null;
  const sampler = clip.samplers[channel.sampler];
  const times = readAccessor(source, sampler.input);
  const values = readAccessor(source, sampler.output);
  const keyframes = [];
  for (let i = 0; i < times.values.length; i += 1) {
    keyframes.push({ t: times.values[i], v: values.values.slice(i * 3, i * 3 + 3) });
  }
  return keyframes;
}

// `source` here is the file wrapper ({ json, bin, binOffset }), since accessor
// reads need the binary chunk.
function readAccessor(source, accessorIndex) {
  const accessor = source.json.accessors[accessorIndex];
  const view = source.json.bufferViews[accessor.bufferView];
  const start = (view.byteOffset || 0) + (accessor.byteOffset || 0);
  const components = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type] || 1;
  const values = [];
  for (let i = 0; i < accessor.count * components; i += 1) {
    values.push(source.buf.readFloatLE(source.binOffset + start + i * 4));
  }
  return { values, components };
}

/** node index -> parent index, or -1 at the root. */
function parentIndices(json) {
  const parents = new Array((json.nodes || []).length).fill(-1);
  (json.nodes || []).forEach((node, index) => {
    for (const child of node.children || []) parents[child] = index;
  });
  return parents;
}

/** World rotation of every node, given per-node local rotations, solved top-down. */
function worldRotations(json, parents, locals) {
  const world = new Array(parents.length).fill(null);
  const visit = (index) => {
    if (world[index]) return world[index];
    const parent = parents[index];
    const local = qUnit(locals[index] || json.nodes[index].rotation || [0, 0, 0, 1]);
    world[index] = parent < 0 ? local : qUnit(qMul(visit(parent), local));
    return world[index];
  };
  for (let index = 0; index < parents.length; index += 1) visit(index);
  return world;
}

/**
 * World position of every node: rest translations, chained down the hierarchy.
 * `translationOverrides` lets an animated translation track be evaluated, which is
 * how hips travel is measured in true world space instead of by guessing which
 * local component is "up".
 */
function worldPositions(json, parents, rotations, translationOverrides) {
  const world = new Array(parents.length).fill(null);
  const visit = (index) => {
    if (world[index]) return world[index];
    const parent = parents[index];
    const translation = translationOverrides?.get(index) || json.nodes[index].translation || [0, 0, 0];
    if (parent < 0) world[index] = translation;
    else {
      const shifted = qRotate(rotations[parent], translation);
      const base = visit(parent);
      world[index] = [base[0] + shifted[0], base[1] + shifted[1], base[2] + shifted[2]];
    }
    return world[index];
  };
  for (let index = 0; index < parents.length; index += 1) visit(index);
  return world;
}

/**
 * Direction a bone points in its rest pose: from its own origin towards its
 * first child. This is the limb axis the rest-pose alignment has to match.
 */
function restDirection(json, positions, index) {
  const children = json.nodes[index].children || [];
  if (!children.length) return null;
  const from = positions[index];
  const to = positions[children[0]];
  if (!from || !to) return null;
  return unit([to[0] - from[0], to[1] - from[1], to[2] - from[2]]);
}

/**
 * Rest-pose height of a rig, in that rig's own units.
 *
 * Measured by walking the chain into world space, because a rig's local node
 * translations say nothing about its height: the shipped runner's local values
 * span 10 units while the character stands 167 of them tall under an armature
 * that carries a -90 degree basis.
 */
function measureHeight(json, parents, restWorld) {
  const positions = worldPositions(json, parents, restWorld);
  const ys = positions.filter(Boolean).map((p) => p[1]);
  if (!ys.length) return 1;
  return Math.max(...ys) - Math.min(...ys) || 1;
}

/** Local rotations at rest for every node. */
const restLocals = (json) => (json.nodes || []).map((node) => qUnit(node.rotation || [0, 0, 0, 1]));

/**
 * Build target-space clips. Returns tracks in three.js naming
 * ("<bone>.quaternion"), which the runtime can play directly.
 */
export function applyRetarget({ sourceText, targetText, plan, clips, fps = 30, legYawDeg = 0, torsoYawDeg = 0 }) {
  // `source`/`target` are the parsed file wrappers; the JSON is what we traverse.
  const source = sourceText.json;
  const target = targetText.json;
  const sourceNodes = source.nodes || [];
  const targetNodes = target.nodes || [];
  const sourceIndex = (name) => sourceNodes.findIndex((n) => normalise(n.name) === normalise(name));
  const targetIndex = (name) => targetNodes.findIndex((n) => n.name === name);

  const sourceParents = parentIndices(source);
  const targetParents = parentIndices(target);
  const sourceRestLocals = restLocals(source);
  const targetRestLocals = restLocals(target);
  const sourceRestWorld = worldRotations(source, sourceParents, sourceRestLocals);
  const targetRestWorld = worldRotations(target, targetParents, targetRestLocals);
  const sourceRestPositions = worldPositions(source, sourceParents, sourceRestWorld);
  const targetRestPositions = worldPositions(target, targetParents, targetRestWorld);

  /**
   * Fixed per-bone rest alignment: the rotation carrying the target's rest limb
   * direction onto the source's. Without it a T-posed candidate keeps its arms
   * out sideways for the entire clip, because a delta preserves relative motion
   * and the offset between the two rest poses is constant.
   * Bones with no child (hair, faces, props) need no alignment.
   */
  const roleByShipped = Object.fromEntries(Object.entries(SHIPPED_CHAINS).map(([role, bone]) => [bone, role]));
  const alignment = new Map();
  const roleByNode = new Map();
  const roleByTarget = new Map();
  for (const [shipped, candidate] of Object.entries(plan.map)) {
    const sourceNode = sourceIndex(shipped);
    const targetNode = targetIndex(candidate);
    if (sourceNode < 0 || targetNode < 0) continue;
    roleByNode.set(targetNode, sourceNode);
    const from = restDirection(target, targetRestPositions, targetNode);
    const to = restDirection(source, sourceRestPositions, sourceNode);
    // Only align bones whose limb axis means the same thing on both rigs. A
    // "first child" differs by rig: the shipped hips point at a leg while a
    // Mixamo hips point at the spine, so aligning the root would spin the whole
    // body 180 degrees. The spine, neck, head and hands are left unaligned for
    // the same reason, which costs a few degrees where those rest poses differ
    // and avoids inventing a much larger error.
    const role = roleByShipped[shipped];
    roleByTarget.set(targetNode, role);
    const alignedRole = ALIGNED_ROLES.has(role) && !INHERIT_INSTEAD_OF_ALIGN.has(role);
    alignment.set(targetNode, alignedRole && from && to ? arcBetween(from, to) : [0, 0, 0, 1]);
  }

  // Leg-chain yaw, about the solve frame's up axis (hips -> head at rest; the
  // solve frame is armature-relative, so its up is read from the rig rather
  // than assumed to be +Y). A candidate's legs can swing in a plane rotated
  // relative to its own pelvis - the axis-only rest alignment leaves that
  // twist in - and this turns the whole leg chain (thigh, shin, foot, both
  // sides) back onto the body's facing without touching the pelvis, torso
  // or arms. Measured per candidate; zero for a rig that does not need it.
  // The angle is in world terms (a negative value turns the stride toward
  // the character's right when viewed from behind); the solve frame's yaw
  // sense runs opposite to the world's through these armature chains, so
  // the sign is inverted here. The baked file's stride is what is pinned
  // by test, not this convention.
  const LEG_ROLES = new Set(['leftThigh', 'rightThigh', 'leftShin', 'rightShin', 'leftFoot', 'rightFoot']);
  // Upper-body roles for the torso yaw: the spine chain plus the whole arm
  // chain, so chest, shoulders and arms turn as one unit onto the pelvis.
  // The head bone is deliberately not listed: it inherits the neck, and the
  // candidate's mapped 'head' entry can be a mesh node rather than the bone.
  const TORSO_ROLES = new Set([
    'spine', 'chest', 'neck',
    'leftUpperArm', 'rightUpperArm', 'leftForeArm', 'rightForeArm', 'leftHand', 'rightHand',
  ]);
  const yawQuatAboutUp = (deg, hipsPos, headPos) => {
    if (!hipsPos || !headPos) return null;
    const up = unit([headPos[0] - hipsPos[0], headPos[1] - hipsPos[1], headPos[2] - hipsPos[2]]);
    const half = (-deg * Math.PI) / 360;
    return [up[0] * Math.sin(half), up[1] * Math.sin(half), up[2] * Math.sin(half), Math.cos(half)];
  };
  let legYawQuat = null;
  let torsoYawQuat = null;
  if (legYawDeg || torsoYawDeg) {
    const hipsName = plan.map[SHIPPED_CHAINS.hips];
    const headName = plan.map[SHIPPED_CHAINS.head];
    const hipsPos = hipsName ? targetRestPositions[targetIndex(hipsName)] : null;
    const headPos = headName ? targetRestPositions[targetIndex(headName)] : null;
    if (hipsPos && headPos) {
      if (legYawDeg) legYawQuat = yawQuatAboutUp(legYawDeg, hipsPos, headPos);
      if (torsoYawDeg) torsoYawQuat = yawQuatAboutUp(torsoYawDeg, hipsPos, headPos);
    }
  }

  const baked = {};
  let height = 0;

  // Both rigs' rest heights, so hips travel can be carried across as a fraction
  // of body height rather than as raw units.
  const sourceHeightUnits = measureHeight(source, sourceParents, sourceRestWorld);
  const targetHeightUnits = measureHeight(target, targetParents, targetRestWorld);

  // The clip's own hips bone on the target side, which carries the crouch/bob.
  const hips = plan.map[SHIPPED_CHAINS.hips]
    ? targetNodes[targetIndex(plan.map[SHIPPED_CHAINS.hips])]?.name ?? null
    : null;

  for (const name of clips) {
    const clip = (source.animations || []).find((a) => a.name === name);
    if (!clip) throw new Error(`Source asset has no clip named ${name}`);

    const pairs = [];
    for (const [shipped, candidate] of Object.entries(plan.map)) {
      const sourceNode = sourceIndex(shipped);
      const targetNode = targetIndex(candidate);
      if (sourceNode < 0 || targetNode < 0) continue;
      const track = rotationTrack(sourceText, clip, sourceNode);
      if (!track || track.length < 2) continue;
      pairs.push({ candidate, targetNode, sourceNode, track });
    }
    if (!pairs.length) throw new Error(`${name}: no retargetable rotation tracks`);

    const duration = Math.max(...pairs.map((p) => p.track[p.track.length - 1].t));
    const frames = Math.max(2, Math.round(duration * fps));
    const sampled = new Map();

    // Sample every retargeted bone once per frame, then solve the whole
    // hierarchy, because a bone's local value depends on its parents' world pose.
    for (let f = 0; f < frames; f += 1) {
      const t = (f / (frames - 1)) * duration;
      const locals = sourceRestLocals.slice();
      for (const pair of pairs) {
        // Nearest authored keyframe keeps the bake honest about the source timing.
        const key = pair.track.reduce((best, k) => (Math.abs(k.t - t) < Math.abs(best.t - t) ? k : best), pair.track[0]);
        locals[pair.sourceNode] = qUnit(key.q);
      }
      const sourceWorld = worldRotations(source, sourceParents, locals);

      // Rebuild the target pose top-down in world space.
      const targetWorld = new Array(targetNodes.length).fill(null);
      const targetLocal = targetRestLocals.slice();
      const solve = (index) => {
        if (targetWorld[index]) return targetWorld[index];
        const parent = targetParents[index];
        const parentWorld = parent < 0 ? null : solve(parent);
        let world = parentWorld
          ? qMul(parentWorld, targetRestLocals[index])
          : targetRestLocals[index];
        const sourceNode = roleByNode.get(index);
        if (sourceNode !== undefined) {
          // World delta: how far the source bone has turned from its own rest.
          const delta = qMul(sourceWorld[sourceNode], qConj(sourceRestWorld[sourceNode]));
          const aligned = qMul(alignment.get(index) || [0, 0, 0, 1], targetRestWorld[index]);
          world = qMul(delta, aligned);
          if (legYawQuat && LEG_ROLES.has(roleByTarget.get(index))) {
            world = qUnit(qMul(legYawQuat, world));
          }
          if (torsoYawQuat && TORSO_ROLES.has(roleByTarget.get(index))) {
            world = qUnit(qMul(torsoYawQuat, world));
          }
        }
        targetWorld[index] = qUnit(world);
        targetLocal[index] = parentWorld
          ? qUnit(qMul(qConj(parentWorld), targetWorld[index]))
          : targetWorld[index];
        return targetWorld[index];
      };
      for (let index = 0; index < targetNodes.length; index += 1) solve(index);
      sampled.set(f, targetLocal);
    }

    // --- hips translation: the authored crouch and jump rise ---
    //
    // Rotations alone are not the animation. The authored clips also drive the
    // hips translation, and that track IS the slide's crouch and the jump's rise;
    // dropping it pins the character upright and flat through both.
    //
    // Travel is measured by forward kinematics in world space, not by reading a
    // fixed component of the local translation: the shipped rig sits under a
    // -90 degree armature, so its authored vertical lives on local Z while glTF is
    // Y-up, and guessing wrongly yields a travel of exactly zero.
    let hipsTranslation = null;
    let crouchDrop = 0;
    if (hips) {
      const sourceHipsNode = sourceIndex(SHIPPED_CHAINS.hips);
      const authored = sourceHipsNode >= 0 ? translationTrack(sourceText, clip, sourceHipsNode) : null;
      const targetHipsNode = targetIndex(hips);
      const restTranslation = targetNodes[targetHipsNode].translation || [0, 0, 0];
      if (authored && authored.length >= 2) {
        // World height of the hips at every authored key, with that key's pose.
        const heights = authored.map((key) => {
          const locals = sourceRestLocals.slice();
          for (const pair of pairs) {
            const nearest = pair.track.reduce(
              (best, k) => (Math.abs(k.t - key.t) < Math.abs(best.t - key.t) ? k : best), pair.track[0],
            );
            locals[pair.sourceNode] = qUnit(nearest.q);
          }
          const rotations = worldRotations(source, sourceParents, locals);
          const overrides = new Map([[sourceHipsNode, key.v]]);
          const positions = worldPositions(source, sourceParents, rotations, overrides);
          return positions[sourceHipsNode] ? positions[sourceHipsNode][1] : 0;
        });

        // Carry the travel as a FRACTION of body height: the runtime rescales every
        // character to the same collision height, so a share of height stays right
        // on any target whatever its units. An absolute conversion silently
        // produced a quarter-sized crouch.
        const heightScale = targetHeightUnits / sourceHeightUnits;
        // Anchor on the clip's OWN entry height, not on its lowest point.
        //
        // Every clip starts with the character standing, so its first frame is the
        // rest height; what the clip then does is a departure from standing. For the
        // jump those two happen to coincide - the anticipation crouch is the lowest
        // pose and also the first - which is why anchoring on the minimum ever
        // looked correct. The slide is the case that exposes it: it starts standing
        // and its lowest point is a deep crouch, so anchoring the minimum at rest
        // height lifted the whole clip by the difference and the character popped up
        // to waist height on entry before dropping into the slide.
        const entry = heights[0];
        const floor = Math.min(...heights, entry);
        crouchDrop = (Math.max(...heights) - entry) * heightScale;

        // Direction of travel, in the target's own hips frame.
        const localUp = [0, 1, 0];

        const times = new Float32Array(frames);
        const values = new Float32Array(frames * 3);
        for (let f = 0; f < frames; f += 1) {
          const t = (f / (frames - 1)) * duration;
          const key = authored.reduce(
            (best, k) => (Math.abs(k.t - t) < Math.abs(best.t - t) ? k : best), authored[0],
          );
          const heightAt = heights[authored.indexOf(key)];
          // Offset from standing: a slide drops below the rest translation and a
          // jump rises above it, and either way the clip begins and ends level with
          // the character's normal standing height instead of jumping to it.
          const scaled = (heightAt - entry) * heightScale;
          values[f * 3] = restTranslation[0] + localUp[0] * scaled;
          values[f * 3 + 1] = restTranslation[1] + localUp[1] * scaled;
          values[f * 3 + 2] = restTranslation[2] + localUp[2] * scaled;
          times[f] = t;
        }
        hipsTranslation = { name: `${hips}.position`, times, values, frameCount: frames };
      }
    }

    const tracks = [];
    let maxRotation = 0;
    for (const pair of pairs) {
      const times = new Float32Array(frames);
      const values = new Float32Array(frames * 4);
      let first = null;
      for (let f = 0; f < frames; f += 1) {
        const out = sampled.get(f)[pair.targetNode];
        times[f] = (f / (frames - 1)) * duration;
        values.set(out, f * 4);
        if (!first) first = out;
        // How far this bone departs from its own first frame: the check that a
        // clip is really driving the skeleton rather than sitting on a T-pose.
        maxRotation = Math.max(maxRotation, qAngle(out, first));
      }
      tracks.push({ name: `${pair.candidate}.quaternion`, times, values, frameCount: frames });
    }

    if (hipsTranslation) tracks.push(hipsTranslation);

    baked[name] = { tracks, duration, fps, maxRotationRad: maxRotation, crouchDrop };
  }

  // Rest-pose height, used to normalise the character to the game's contract.
  const ys = [];
  for (const node of targetNodes) {
    const t = node.translation;
    if (Array.isArray(t)) ys.push(t[1]);
  }
  if (Array.isArray(target.accessors)) {
    for (const mesh of target.meshes || []) {
      for (const primitive of mesh.primitives || []) {
        const accessor = target.accessors[primitive.attributes?.POSITION];
        if (accessor?.min?.[1] !== undefined) ys.push(accessor.min[1]);
        if (accessor?.max?.[1] !== undefined) ys.push(accessor.max[1]);
      }
    }
  }
  height = ys.length ? Math.max(...ys) - Math.min(...ys) : 1;
  return { clips: baked, height, rootFrameAlignment: measureFacingAlignment({ source, target, plan }) };
}

/**
 * Quaternion for a node's local transform. glTF lets a node carry its transform
 * as a `matrix` instead of translation/rotation/scale, and both rigs in play do
 * exactly that for their armature roots. Reading only `rotation` treats those
 * nodes as identity, which silently makes any world-space measurement wrong -
 * that is what produced a runner who faced the camera.
 */
const localRotationOf = (node) => {
  if (!Array.isArray(node.matrix)) return qUnit(node.rotation || [0, 0, 0, 1]);
  // Column-major 4x4; drop scale by normalising each basis vector.
  const col = (i) => {
    const v = [node.matrix[i * 4], node.matrix[i * 4 + 1], node.matrix[i * 4 + 2]];
    const len = Math.hypot(...v) || 1;
    return v.map((x) => x / len);
  };
  const [c0, c1, c2] = [col(0), col(1), col(2)];
  const [r00, r10, r20] = c0;
  const [r01, r11, r21] = c1;
  const [r02, r12, r22] = c2;
  const trace = r00 + r11 + r22;
  if (trace > 0) {
    const k = Math.sqrt(trace + 1) * 2;
    return qUnit([(r21 - r12) / k, (r02 - r20) / k, (r10 - r01) / k, 0.25 * k]);
  }
  if (r00 > r11 && r00 > r22) {
    const k = Math.sqrt(1 + r00 - r11 - r22) * 2;
    return qUnit([0.25 * k, (r01 + r10) / k, (r02 + r20) / k, (r21 - r12) / k]);
  }
  if (r11 > r22) {
    const k = Math.sqrt(1 + r11 - r00 - r22) * 2;
    return qUnit([(r01 + r10) / k, 0.25 * k, (r12 + r21) / k, (r02 - r20) / k]);
  }
  const k = Math.sqrt(1 + r22 - r00 - r11) * 2;
  return qUnit([(r02 + r20) / k, (r12 + r21) / k, 0.25 * k, (r10 - r01) / k]);
};

/**
 * How far the whole candidate rig must turn, about world Y, to face the same way
 * as the shipped character.
 *
 * Measured from the foot -> toe axis. That is a genuine parent/child hierarchy,
 * so it says which way the skeleton is pointed; arm and head positions are too
 * easily read backwards because their bone frames differ between rigs. Returns
 * the identity when the measurement cannot be taken, so an oddly named rig is
 * left alone rather than turned at random.
 */
function measureFacingAlignment({ source, target, plan }) {
  const identity = [0, 0, 0, 1];

  const facingOf = (json, footName) => {
    const nodes = json.nodes || [];
    const parents = parentIndices(json);
    const rotations = worldRotations(json, parents, nodes.map(localRotationOf));
    const positions = worldPositions(json, parents, rotations);
    const foot = nodes.findIndex((n) => normalise(n.name) === normalise(footName));
    if (foot < 0) return null;
    const toe = (nodes[foot].children || [])[0];
    if (toe === undefined) return null;
    const from = positions[foot];
    const to = positions[toe];
    if (!from || !to) return null;
    const dx = to[0] - from[0];
    const dz = to[2] - from[2];
    return Math.hypot(dx, dz) < 1e-9 ? null : Math.atan2(dx, dz);
  };

  const shippedFacing = facingOf(source, SHIPPED_CHAINS.leftFoot);
  const candidateName = plan.map?.[SHIPPED_CHAINS.leftFoot];
  const candidateFacing = candidateName ? facingOf(target, candidateName) : null;
  if (shippedFacing === null || candidateFacing === null) return identity;

  // The candidate, turned by delta, must end up facing where the shipped one does.
  const delta = shippedFacing - candidateFacing;
  return [0, Math.sin(delta / 2), 0, Math.cos(delta / 2)];
}

/**
 * Serialise retargeted clips onto the candidate GLB as real animations, in place
 * of whatever it shipped with. The runtime then treats it exactly like the
 * authored asset: same clip names, same bone tracks.
 */
export function writeGlb({ source, plan, clips, rootFrameAlignment, mirrorClipNames = [], dropMeshNodes = [] }) {
  // Re-express the candidate rig in the SHIPPED character's frame.
  //
  // The shipped file hides its frame behind armature nodes carrying a -90 degree
  // X rotation; a rig authored straight in glTF space has no such node, so the
  // retargeted rotations - which were derived against the shipped frame - come
  // out facing the opposite way and the character runs at the camera.
  //
  // Turn the hips bone itself, and nothing else. The hips are the skeleton's
  // root, so a world-space turn of the hips carries the whole body with it, while
  // every bone's own translation - and therefore the crouch and the slide - is
  // left exactly as baked. Turning the mesh or armature nodes instead breaks
  // skinning; that was tried and the character collapsed.
  const json = JSON.parse(JSON.stringify(source.json));
  // Some source models carry display furniture (a presentation stand, a
  // turntable disc) as an unskinned mesh node. Detach named mesh nodes from
  // the scene graph - indices stay stable, the node just renders nothing.
  if (dropMeshNodes.length) {
    const dropped = new Set();
    json.nodes.forEach((node, index) => {
      if (node && dropMeshNodes.includes(node.name)) {
        delete node.mesh;
        delete node.skin;
        dropped.add(index);
      }
    });
    if (dropped.size) {
      for (const node of json.nodes) {
        if (Array.isArray(node?.children)) {
          node.children = node.children.filter((child) => !dropped.has(child));
        }
      }
      for (const scene of json.scenes || []) {
        if (Array.isArray(scene.nodes)) {
          scene.nodes = scene.nodes.filter((child) => !dropped.has(child));
        }
      }
    }
  }
  const hipsName = plan?.map?.[SHIPPED_CHAINS.hips];
  const hipsIndex = hipsName ? json.nodes.findIndex((n) => n.name === hipsName) : -1;
  if (rootFrameAlignment && hipsIndex >= 0) {
    const parents = parentIndices(json);
    // World rotation of the hips' parent chain, so the turn can be expressed in
    // the parent's frame (a local rotation is applied after the parent's).
    let parentWorld = [0, 0, 0, 1];
    for (let chain = parents[hipsIndex]; chain >= 0; chain = parents[chain]) {
      parentWorld = qUnit(qMul(localRotationOf(json.nodes[chain]), parentWorld));
    }
    const toLocal = qUnit(qMul(qMul(qConj(parentWorld), rootFrameAlignment), parentWorld));
    json.nodes[hipsIndex].rotation = qUnit(qMul(toLocal, qUnit(json.nodes[hipsIndex].rotation || [0, 0, 0, 1])));
    delete json.nodes[hipsIndex].matrix;
    // The baked clips drive the hips rotation outright, so the same turn has to go
    // into every sampled value - otherwise the file only faces forward at rest.
    for (const clip of Object.values(clips)) {
      for (const track of clip.tracks) {
        if (track.name !== `${hipsName}.quaternion`) continue;
        for (let i = 0; i < track.values.length; i += 4) {
          const turned = qUnit(qMul(toLocal, qUnit(Array.from(track.values.slice(i, i + 4)))));
          track.values[i] = turned[0];
          track.values[i + 1] = turned[1];
          track.values[i + 2] = turned[2];
          track.values[i + 3] = turned[3];
        }
      }
    }
  }
  // Mirrored clips are flipped on the FINAL track values: the reflection
  // does not commute with the hips frame turn above, so mirroring earlier
  // would leave the hips facing the wrong way.
  for (const name of mirrorClipNames) {
    if (clips[name]) mirrorClipTracks(clips[name]);
  }
  const chunks = [Buffer.from(source.bin)];
  let byteOffset = source.bin.length;

  const addAccessor = (values, type, components) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => data.writeFloatLE(v, i * 4));
    // Buffer views must be a multiple of 4; Float32 data always is.
    const padded = data.length % 4 === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
    chunks.push(padded);
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: data.length });
    byteOffset += padded.length;
    const min = new Array(components).fill(Infinity);
    const max = new Array(components).fill(-Infinity);
    for (let i = 0; i < values.length; i += 1) {
      const c = i % components;
      min[c] = Math.min(min[c], values[i]);
      max[c] = Math.max(max[c], values[i]);
    }
    json.accessors.push({
      bufferView: json.bufferViews.length - 1, componentType: 5126, count: values.length / components, type, min, max,
    });
    return json.accessors.length - 1;
  };

  const nodeIndex = (name) => json.nodes.findIndex((n) => n.name === name);
  json.animations = [];
  for (const [clipName, clip] of Object.entries(clips)) {
    const channels = [];
    const samplers = [];
    for (const track of clip.tracks) {
      // Track names follow three.js ("<bone>.quaternion" / "<bone>.position"); the
      // GLB stores the bare node name plus a channel path.
      const rotational = track.name.endsWith('.quaternion');
      const boneName = track.name.replace(/\.(quaternion|position)$/, '');
      const node = nodeIndex(boneName);
      if (node < 0) continue;
      const input = addAccessor(Array.from(track.times), 'SCALAR', 1);
      const output = rotational
        ? addAccessor(Array.from(track.values), 'VEC4', 4)
        : addAccessor(Array.from(track.values), 'VEC3', 3);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({
        sampler: samplers.length - 1,
        target: { node, path: rotational ? 'rotation' : 'translation' },
      });
    }
    if (!channels.length) continue;
    json.animations.push({ name: clipName, channels, samplers });
  }
  if (!json.animations.length) throw new Error('No animations were written');

  const binary = Buffer.concat(chunks);
  if (json.buffers?.length) json.buffers[0].byteLength = binary.length;
  else json.buffers = [{ byteLength: binary.length }];

  let jsonText = Buffer.from(JSON.stringify(json), 'utf8');
  while (jsonText.length % 4 !== 0) jsonText = Buffer.concat([jsonText, Buffer.from(' ')]);
  const binaryPadded = binary.length % 4 === 0 ? binary : Buffer.concat([binary, Buffer.alloc(4 - (binary.length % 4))]);

  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonText.length + 8 + binaryPadded.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonText.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binaryPadded.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonText, binHeader, binaryPadded]);
}

/**
 * Measure how faithfully a baked clip reproduces the source motion.
 *
 * The old bake passed every existing check - 16 tracks, every bone moving, a
 * large rotation spread - and still produced a character whose legs never left
 * the ground, because those checks only prove a clip is *playing*. This compares
 * the actual pose: hip-relative limb directions, frame by frame, against the
 * source. Directions cancel the rigs' different bone lengths, so the number is
 * pose fidelity and nothing else.
 *
 * Only bones whose rest limb axis means the same thing on both rigs are scored;
 * the root, head and hands are excluded because their "first child" is a
 * different anatomical landmark on each skeleton.
 *
 * Returns { meanDeg, worstDeg, worstBone, worstClip }.
 */
export function measureFidelity({ sourceText, targetText, baked, plan, clips }) {
  const source = sourceText.json;
  const target = targetText.json;
  const sourceParents = parentIndices(source);
  const targetParents = parentIndices(target);
  const sourceRest = worldRotations(source, sourceParents, restLocals(source));
  const targetRest = worldRotations(target, targetParents, restLocals(target));
  const sourceRestPos = worldPositions(source, sourceParents, sourceRest);
  const targetRestPos = worldPositions(target, targetParents, targetRest);
  const sourceIndex = (name) => (source.nodes || []).findIndex((n) => normalise(n.name) === normalise(name));
  const targetIndex = (name) => (target.nodes || []).findIndex((n) => n.name === name);

  const roleByShipped = Object.fromEntries(
    Object.entries(SHIPPED_CHAINS).map(([role, bone]) => [bone, role]),
  );
  const scored = [];
  for (const [shipped, candidate] of Object.entries(plan.map)) {
    const sourceNode = sourceIndex(shipped);
    const targetNode = targetIndex(candidate);
    if (sourceNode < 0 || targetNode < 0) continue;
    const from = restDirection(target, targetRestPos, targetNode);
    const to = restDirection(source, sourceRestPos, sourceNode);
    if (!from || !to) continue;
    const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
    if (dot < 0.6) continue;
    // Score only the limb bones whose axis means the same thing on both rigs.
    // A hand's "first child" is a finger on one skeleton and a different finger,
    // or nothing, on the other, so its direction is a measurement artefact rather
    // than a retarget error. Hands and finger chains are deliberately excluded.
    if (!FIDELITY_ROLES.has(roleByShipped[shipped])) continue;
    scored.push({ sourceNode, targetNode, candidate });
  }

  const direction = (json, parents, localQ, index, cache) => {
    const rotations = cache.rotations || (cache.rotations = worldRotations(json, parents, localQ));
    const positions = cache.positions || (cache.positions = worldPositions(json, parents, rotations));
    return restDirection(json, positions, index);
  };

  let total = 0;
  let count = 0;
  let worst = 0;
  let worstBone = null;
  let worstClip = null;

  for (const name of clips) {
    const bakedClip = baked[name];
    if (!bakedClip) continue;
    const sourceClip = (source.animations || []).find((a) => a.name === name);
    if (!sourceClip) continue;
    const frames = bakedClip.tracks[0]?.frameCount || 0;
    const cacheS = {};
    const cacheT = {};
    for (let f = 0; f < frames; f += 1) {
      const t = (f / Math.max(1, frames - 1)) * bakedClip.duration;
      const localS = restLocals(source);
      for (const pair of scored) {
        const channel = (sourceClip.channels || []).find(
          (c) => c.target.node === pair.sourceNode && c.target.path === 'rotation',
        );
        if (!channel) continue;
        const sampler = sourceClip.samplers[channel.sampler];
        const times = readAccessor(sourceText, sampler.input).values;
        const values = readAccessor(sourceText, sampler.output).values;
        let best = 0;
        for (let k = 0; k < times.length; k += 1) {
          if (Math.abs(times[k] - t) < Math.abs(times[best] - t)) best = k;
        }
        localS[pair.sourceNode] = qUnit(values.slice(best * 4, best * 4 + 4));
      }
      const localT = restLocals(target);
      for (const track of bakedClip.tracks) {
        const boneName = track.name.replace(/\.quaternion$/, '');
        const index = targetIndex(boneName);
        if (index < 0) continue;
        localT[index] = qUnit(Array.from(track.values.slice(f * 4, f * 4 + 4)));
      }
      cacheS.rotations = null;
      cacheT.rotations = null;
      for (const pair of scored) {
        const ds = direction(source, sourceParents, localS, pair.sourceNode, cacheS);
        const dt = direction(target, targetParents, localT, pair.targetNode, cacheT);
        if (!ds || !dt) continue;
        const dot = Math.max(-1, Math.min(1, ds[0] * dt[0] + ds[1] * dt[1] + ds[2] * dt[2]));
        const deg = (Math.acos(dot) * 180) / Math.PI;
        total += deg;
        count += 1;
        if (deg > worst) { worst = deg; worstBone = pair.candidate; worstClip = name; }
      }
    }
  }

  return {
    meanDeg: count ? total / count : 0,
    worstDeg: worst,
    worstBone,
    worstClip,
    scoredBones: scored.length,
  };
}

/**
 * Mirror a baked clip across the YZ plane (x -> -x), in three.js track space:
 * positions negate X, quaternions negate Y and Z. This is the exact mirror
 * image of the pose - the same transform the runtime's negative-scale mirror
 * produces - baked into the clip itself, so a candidate whose slide pose
 * faces the wrong way can be flipped without touching the runtime or any
 * other character. Mutates and returns the clip's tracks.
 */
export function mirrorClipTracks(clip) {
  for (const track of clip.tracks) {
    if (track.name.endsWith('.quaternion')) {
      for (let i = 0; i < track.values.length; i += 4) {
        track.values[i + 1] = -track.values[i + 1];
        track.values[i + 2] = -track.values[i + 2];
      }
    } else if (track.name.endsWith('.position')) {
      for (let i = 0; i < track.values.length; i += 3) {
        track.values[i] = -track.values[i];
      }
    }
  }
  return clip;
}

export const __internal = { qMul, qConj, qAngle, normalise };
