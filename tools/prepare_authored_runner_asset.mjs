#!/usr/bin/env node
/**
 * Normalize the authored clips and bake the mirrored slide direction.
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
function withoutRootMotion(clip, name) {
  return {
    ...clip,
    name,
    // Gameplay owns lane/forward travel, grounding, and ballistic jump height.
    // Keep every authored bone rotation but no independent hips translation.
    channels: clip.channels.filter((channel) => channel.target.path !== 'translation'
      || gltf.nodes[channel.target.node]?.name !== 'hips_00'),
  };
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
function readFloatAccessor(index) {
  const accessor = gltf.accessors[index];
  if (accessor.componentType !== 5126 || accessor.type !== 'VEC4' || accessor.bufferView === undefined) {
    throw new Error('Slide rotation output is not a float VEC4 accessor');
  }
  const view = gltf.bufferViews[accessor.bufferView];
  const offset = view.byteOffset + (accessor.byteOffset || 0);
  return {
    accessor,
    values: new Float32Array(binary.buffer, binary.byteOffset + offset, accessor.count * 4),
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
function withSlideTurn(clip, name, turnAngle) {
  const hipsNode = gltf.nodes.findIndex((node) => node.name === 'hips_00');
  if (hipsNode < 0) throw new Error('Missing hips_00 node');
  const hipsChannel = clip.channels.find((channel) => channel.target.node === hipsNode && channel.target.path === 'rotation');
  if (!hipsChannel) throw new Error(`${clip.name} is missing its hips_00 rotation channel`);
  const sourceSampler = clip.samplers[hipsChannel.sampler];
  const { accessor, values } = readFloatAccessor(sourceSampler.output);
  const half = turnAngle / 2;
  // The source model uses a -90-degree armature X rotation, so glTF parent
  // local Z is world vertical. Rotate both slide clips around that parent axis.
  const turn = [0, 0, Math.sin(half), Math.cos(half)];
  const turned = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 4) {
    const q = multiplyQuaternion(turn, [values[index], values[index + 1], values[index + 2], values[index + 3]]);
    turned.set(q, index);
  }
  const output = appendAccessor(accessor.componentType, accessor.count, accessor.type, turned);
  const samplers = [...clip.samplers, { ...sourceSampler, output }];
  const sampler = samplers.length - 1;
  return {
    ...clip,
    name,
    samplers,
    // Bake the established mirrored -90/+90 degree parent-space slide yaw into
    // the hips track instead of adding a duplicate runtime model rotation.
    channels: clip.channels
      .filter((channel) => channel.target.path !== 'translation' || channel.target.node !== hipsNode)
      .map((channel) => (channel === hipsChannel ? { ...channel, sampler } : channel)),
  };
}
const slide = authored.get('Slide');
const normalized = [
  withoutRootMotion(authored.get('Idle-loop'), 'Idle'),
  withoutRootMotion(authored.get('Run-loop'), 'Run'),
  withoutRootMotion(authored.get('Jump'), 'Jump'),
  withSlideTurn(slide, 'SlideLeft', -Math.PI / 2),
  // Mirror the authored slide 90 degrees to the left/right instead of keeping
  // duplicate runtime yaw for the baked clips.
  withSlideTurn(slide, 'SlideRight', Math.PI / 2),
];
for (const clip of normalized) {
  if (clip.channels.length !== 52) throw new Error(`${clip.name} lost authored rotation channels`);
}
gltf.animations = [authored.get('A-pose'), ...normalized].filter(Boolean);
gltf.asset.extras = {
  ...gltf.asset.extras,
  runnerDerivative: 'Authored Idle-loop, Run-loop, Jump and Slide clips normalized to the NEONFINITY animation contract; mesh-node labels normalized; mirrored slide yaw baked into SlideLeft and SlideRight.',
  runnerAnimations: ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'],
  runnerAnimationSource: 'cyberpunk_character_with_idle-run-slide-jump.glb',
  runnerRootMotion: 'hips_00 translation tracks removed from normalized clips; gameplay owns grounding and travel.',
  runnerSlideTurn: 'SlideLeft and SlideRight offset the hips rotation by -90/+90 degrees in parent space; runtimes do not add a second authored slide yaw.',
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
