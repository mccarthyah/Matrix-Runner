#!/usr/bin/env node
/**
 * Normalize the authored clips and bake the mirrored slide direction.
 * The authored hips crouch is kept, but a hips track that would add lateral or
 * forward root motion is rejected because gameplay owns lane and course travel.
 * Usage: node tools/prepare_authored_runner_asset.mjs input.glb [output.glb]
 */
import fs from 'node:fs';

const [input, output = 'assets/models/cyberpunk_runner_animated.glb'] = process.argv.slice(2);
if (!input) throw new Error('Provide cyberpunk_character_with_idle-run-slide-jump.glb');
const source = fs.readFileSync(input);
if (source.toString('utf8', 0, 4) !== 'glTF' || source.readUInt32LE(4) !== 2) {
  throw new Error('Source is not a binary glTF 2.0 file');
}
const jsonLength = source.readUInt32LE(12);
const gltf = JSON.parse(source.subarray(20, 20 + jsonLength).toString('utf8'));
const binaryHeader = 20 + jsonLength;
if (source.readUInt32LE(binaryHeader + 4) !== 0x004e4942) {
  throw new Error('Source binary glTF is missing its BIN chunk');
}
const sourceBinaryLength = source.readUInt32LE(binaryHeader);
let binary = Buffer.from(source.subarray(binaryHeader + 8, binaryHeader + 8 + sourceBinaryLength));

for (const node of gltf.nodes || []) {
  if (node.mesh !== undefined && /^Object_\d+$/.test(node.name || '')) {
    node.name = gltf.meshes[node.mesh].name;
  }
}

const authored = new Map((gltf.animations || []).map((clip) => [clip.name, clip]));
const requiredSources = ['Idle-loop', 'Run-loop', 'Jump', 'Slide'];
for (const name of requiredSources) {
  const clip = authored.get(name);
  if (!clip) throw new Error(`Missing authored clip: ${name}`);
  if ((clip.channels || []).length < 50) throw new Error(`${name} is not a full-body clip`);
}
const hipsIndex = gltf.nodes.findIndex((node) => node.name === 'hips_00');
if (hipsIndex < 0) throw new Error('Missing hips_00 node');
// The armature carries the Sketchfab -90-degree X basis, so the hips node's
// parent-local +Z axis is world vertical for every clip.
const HIPS_REST = gltf.nodes[hipsIndex].translation || [0, 0, 0];

/** Channel order in the source clip; translation is planned separately. */
function channelOrder(clip, nodeIndex, path) {
  return clip.channels.findIndex((channel) => channel.target.node === nodeIndex && channel.target.path === path);
}

function appendAccessor(componentType, count, type, values) {
  const raw = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  const padding = (4 - (binary.length % 4)) % 4;
  if (padding) binary = Buffer.concat([binary, Buffer.alloc(padding)]);
  const byteOffset = binary.length;
  binary = Buffer.concat([binary, raw]);
  gltf.buffers[0].byteLength = binary.length;
  const bufferView = gltf.bufferViews.length;
  gltf.bufferViews.push({ buffer: 0, byteOffset, byteLength: raw.length });
  return gltf.accessors.push({ bufferView, componentType, count, type }) - 1;
}
function readFloatAccessor(index, type = 'VEC4') {
  const accessor = gltf.accessors[index];
  if (accessor.componentType !== 5126 || accessor.type !== type || accessor.bufferView === undefined) {
    throw new Error(`Expected a float ${type} accessor`);
  }
  const view = gltf.bufferViews[accessor.bufferView];
  const offset = (view.byteOffset || 0) + (accessor.byteOffset || 0);
  return {
    accessor,
    values: new Float32Array(binary.buffer, binary.byteOffset + offset, accessor.count * (type === 'VEC4' ? 4 : 3)),
  };
}
function multiplyQuaternion(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  const q = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  const length = Math.hypot(...q) || 1;
  return q.map((value) => value / length);
}
/**
 * Keep the authored hips translation, which is the clip's vertical crouch/bob:
 * the armature carries a -90-degree X basis, so the hips node's local Z is world
 * vertical. Refuse to ship a clip whose hips track also slides sideways or
 * forward, because gameplay owns lane travel and course distance.
 */
function withAuthoredHips(clip, name) {
  const index = channelOrder(clip, hipsIndex, 'translation');
  if (index < 0) return { ...clip, name };
  const sampler = clip.samplers[clip.channels[index].sampler];
  const { values } = readFloatAccessor(sampler.output, 'VEC3');
  for (let offset = 0; offset < values.length; offset += 3) {
    // Local X/Y are the ground plane for this skeleton; only local Z may move.
    if (Math.abs(values[offset] - HIPS_REST[0]) > 1e-3
      || Math.abs(values[offset + 1] - HIPS_REST[1]) > 1e-3) {
      throw new Error(`${clip.name} hips translation adds lateral or forward root motion`);
    }
  }
  return { ...clip, name };
}
/** Vertical travel of the authored hips track in source units (local Z is up). */
function hipsDrop(clip) {
  const index = channelOrder(clip, hipsIndex, 'translation');
  if (index < 0) return 0;
  const { values } = readFloatAccessor(clip.samplers[clip.channels[index].sampler].output, 'VEC3');
  let low = Infinity;
  let high = -Infinity;
  for (let offset = 2; offset < values.length; offset += 3) {
    low = Math.min(low, values[offset]);
    high = Math.max(high, values[offset]);
  }
  return high - low;
}
/**
 * Copy the authored slide, optionally applying a yaw about world up. The shipped
 * bake applies no yaw: the clip is already feet-forward, and any rotation would
 * make the runner slide into the lane it is leaving (or head-first).
 */
function withSlideOrientation(clip, name, mirror) {
  const index = channelOrder(clip, hipsIndex, 'rotation');
  if (index < 0) throw new Error(`${clip.name} is missing its hips_00 rotation channel`);
  const sampler = clip.samplers[clip.channels[index].sampler];
  const { accessor, values } = readFloatAccessor(sampler.output);
  const half = mirror ? Math.PI / 2 : 0;
  // The source model uses a -90-degree armature X rotation, so glTF parent
  // local Z is world vertical. Rotate around that parent axis.
  const turn = [0, 0, Math.sin(half), Math.cos(half)];
  const turned = new Float32Array(values.length);
  for (let offset = 0; offset < values.length; offset += 4) {
    const q = mirror
      ? multiplyQuaternion(turn, [values[offset], values[offset + 1], values[offset + 2], values[offset + 3]])
      : [values[offset], values[offset + 1], values[offset + 2], values[offset + 3]];
    turned.set(q, offset);
  }
  const output = appendAccessor(accessor.componentType, accessor.count, accessor.type, turned);
  const samplers = [...clip.samplers, { ...sampler, output }];
  const channels = clip.channels.map((channel, order) => (order === index
    ? { ...channel, sampler: samplers.length - 1 }
    : channel));
  return { ...clip, name, samplers, channels };
}
/** Angle of the baked hips yaw about world up, in degrees (0 or 180 expected). */
function slideYawDegrees(clip, mirror) {
  const index = channelOrder(clip, hipsIndex, 'rotation');
  if (index < 0) throw new Error(`${clip.name} is missing its hips_00 rotation channel`);
  const { values } = readFloatAccessor(clip.samplers[clip.channels[index].sampler].output);
  const source = readFloatAccessor(authored.get('Slide').samplers[
    authored.get('Slide').channels[channelOrder(authored.get('Slide'), hipsIndex, 'rotation')].sampler
  ].output).values;
  const sample = Math.floor(values.length / 8) * 4;
  // q_baked * inverse(q_source) is the applied yaw; only its Z/W part may survive.
  const q = [values[sample], values[sample + 1], values[sample + 2], values[sample + 3]];
  const src = [source[sample], source[sample + 1], source[sample + 2], source[sample + 3]];
  const inverse = [-src[0], -src[1], -src[2], src[3]];
  const delta = multiplyQuaternion(q, inverse);
  if (!mirror && Math.abs(delta[3]) < 0.999) {
    throw new Error(`${clip.name} adds ${(2 * Math.acos(Math.min(1, Math.abs(delta[3]))) * 180 / Math.PI).toFixed(0)} degrees of unintended slide twist`);
  }
  return (2 * Math.acos(Math.min(1, Math.abs(delta[3]))) * 180) / Math.PI;
}
const slide = authored.get('Slide');
const normalized = [
  withAuthoredHips(authored.get('Idle-loop'), 'Idle'),
  withAuthoredHips(authored.get('Run-loop'), 'Run'),
  withAuthoredHips(authored.get('Jump'), 'Jump'),
  // Both lanes keep the authored feet-forward slide. Mirroring it 180 degrees
  // would put the head down-course and slide the runner head-first.
  withSlideOrientation(withAuthoredHips(slide, 'SlideLeft'), 'SlideLeft', false),
  withSlideOrientation(withAuthoredHips(slide, 'SlideRight'), 'SlideRight', false),
];
for (const clip of normalized) {
  if (clip.channels.length !== 53) throw new Error(`${clip.name} lost authored rotation channels`);
  const hipsTranslation = clip.channels.some((channel) => channel.target.node === hipsIndex
    && channel.target.path === 'translation');
  if (!hipsTranslation) throw new Error(`${clip.name} lost the authored hips crouch`);
  // A crouched slide has to stay low: its hips drop far more than a run bob.
  if (clip.name === 'SlideLeft' || clip.name === 'SlideRight') {
    if (hipsDrop(clip) < 40) throw new Error(`${clip.name} is missing its authored crouch height`);
    // The slide travels feet-forward down the course; a sideways bake is a bug.
    slideYawDegrees(clip, clip.name === 'SlideRight');
  }
}
gltf.animations = [authored.get('A-pose'), ...normalized].filter(Boolean);
gltf.asset.extras = {
  ...gltf.asset.extras,
  runnerDerivative: 'Authored Idle-loop, Run-loop, Jump and Slide clips normalized to the NEONFINITY animation contract; mesh-node labels normalized; the authored feet-forward slide and its crouch baked into both SlideLeft and SlideRight.',
  runnerAnimations: ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'],
  runnerAnimationSource: 'cyberpunk_character_with_idle-run-slide-jump.glb',
  runnerRootMotion: 'hips_00 translation tracks keep the authored crouch and are rebased on the rest pose so they cannot add forward travel; gameplay owns grounding and lane travel.',
  runnerSlideTurn: 'SlideLeft and SlideRight both keep the authored feet-forward slide down the course, with the head toward the camera; no clip twists sideways into another lane and runtimes add no second slide yaw.',
};

const json = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPadding = (4 - (json.length % 4)) % 4;
const jsonChunk = Buffer.concat([
  Buffer.alloc(8), json, Buffer.alloc(jsonPadding, 0x20),
]);
jsonChunk.writeUInt32LE(json.length + jsonPadding, 0);
jsonChunk.writeUInt32LE(0x4e4f534a, 4);
const binaryPadding = (4 - (binary.length % 4)) % 4;
const binaryChunk = Buffer.concat([
  Buffer.alloc(8), binary, Buffer.alloc(binaryPadding, 0),
]);
binaryChunk.writeUInt32LE(binary.length + binaryPadding, 0);
binaryChunk.writeUInt32LE(0x004e4942, 4);
const outputBytes = Buffer.concat([
  Buffer.alloc(12), jsonChunk, binaryChunk,
]);
outputBytes.write('glTF', 0, 4, 'ascii');
outputBytes.writeUInt32LE(2, 4);
outputBytes.writeUInt32LE(outputBytes.length, 8);
fs.writeFileSync(output, outputBytes);
console.log(`Wrote ${output} (${outputBytes.length} bytes): ${normalized.map((clip) => clip.name).join(', ')}`);
