/**
 * Pure retargeting math for baking alternate characters.
 *
 * Deliberately dependency-free so the same code runs in Node (the bake tool) and
 * in the browser test harness where the result is verified against a render.
 *
 * The core rule, arrived at by testing (see docs/CHARACTERS.md):
 *
 *     target_q(t) = target_rest * (source_rest^-1 * source_q(t))
 *
 * Copying local quaternions directly fails whenever two rigs bind differently.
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

/**
 * Build target-space clips. Returns tracks in three.js naming
 * ("<bone>.quaternion"), which the runtime can play directly.
 */
export function applyRetarget({ sourceText, targetText, plan, clips, fps = 30 }) {
  // `source`/`target` are the parsed file wrappers; the JSON is what we traverse.
  const source = sourceText.json;
  const target = targetText.json;
  const sourceNodes = source.nodes || [];
  const targetNodes = target.nodes || [];
  const sourceIndex = (name) => sourceNodes.findIndex((n) => normalise(n.name) === normalise(name));
  const targetRest = (name) => targetNodes.find((n) => n.name === name)?.rotation || [0, 0, 0, 1];

  const baked = {};
  let height = 0;

  for (const name of clips) {
    const clip = (source.animations || []).find((a) => a.name === name);
    if (!clip) throw new Error(`Source asset has no clip named ${name}`);

    const pairs = [];
    for (const [shipped, candidate] of Object.entries(plan.map)) {
      const sourceNode = sourceIndex(shipped);
      if (sourceNode < 0) continue;
      const track = rotationTrack(sourceText, clip, sourceNode);
      if (!track || track.length < 2) continue;
      pairs.push({
        candidate,
        // Retarget rule: target_rest * (source_rest^-1 * source_t)
        sourceRest: sourceNodes[sourceNode].rotation || [0, 0, 0, 1],
        targetRest: targetRest(candidate),
        track,
      });
    }
    if (!pairs.length) throw new Error(`${name}: no retargetable rotation tracks`);

    const duration = Math.max(...pairs.map((p) => p.track[p.track.length - 1].t));
    const frames = Math.max(2, Math.round(duration * fps));
    const tracks = [];
    let maxRotation = 0;

    for (const pair of pairs) {
      const times = new Float32Array(frames);
      const values = new Float32Array(frames * 4);
      let first = null;
      for (let f = 0; f < frames; f += 1) {
        const t = (f / (frames - 1)) * duration;
        // Nearest authored keyframe keeps the bake honest about the source timing.
        const key = pair.track.reduce((best, k) => (Math.abs(k.t - t) < Math.abs(best.t - t) ? k : best), pair.track[0]);
        const delta = qMul(qConj(pair.sourceRest), key.q);
        const out = qMul(pair.targetRest, delta);
        times[f] = t;
        values.set(out, f * 4);
        if (!first) first = out;
        // How far this bone departs from its own first frame: the check that a
        // clip is really driving the skeleton rather than sitting on a T-pose.
        maxRotation = Math.max(maxRotation, qAngle(out, first));
      }
      tracks.push({ name: `${pair.candidate}.quaternion`, times, values, frameCount: frames });
    }

    baked[name] = { tracks, duration, fps, maxRotationRad: maxRotation };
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
  return { clips: baked, height };
}

/**
 * Serialise retargeted clips onto the candidate GLB as real animations, in place
 * of whatever it shipped with. The runtime then treats it exactly like the
 * authored asset: same clip names, same bone tracks.
 */
export function writeGlb({ source, plan, clips }) {
  const json = JSON.parse(JSON.stringify(source.json));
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
      const boneName = track.name.replace(/\.quaternion$/, '');
      const node = nodeIndex(boneName);
      if (node < 0) continue;
      const input = addAccessor(Array.from(track.times), 'SCALAR', 1);
      const output = addAccessor(Array.from(track.values), 'VEC4', 4);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node, path: 'rotation' } });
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

export const __internal = { qMul, qConj, qAngle, normalise };
