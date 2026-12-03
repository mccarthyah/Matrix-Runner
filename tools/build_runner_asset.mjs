#!/usr/bin/env node
/**
 * Build the shared Matrix Runner character from the CC BY cyberpunk GLB.
 * Usage: node tools/build_runner_asset.mjs input.glb assets/models/cyberpunk_runner.glb
 * Requires `npm ci` in web/ because the build uses Three.js quaternion math.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from '../web/node_modules/three/build/three.module.js';

const [input, output = 'assets/models/cyberpunk_runner.glb'] = process.argv.slice(2);
if (!input) throw new Error('Provide the source cyberpunk_character.glb path');
const source = fs.readFileSync(input);
if (source.toString('utf8', 0, 4) !== 'glTF') throw new Error('Source is not a binary glTF 2.0 file');
const jsonLength = source.readUInt32LE(12);
const gltf = JSON.parse(source.subarray(20, 20 + jsonLength).toString('utf8'));
let binaryOffset = 20 + jsonLength;
let binary = Buffer.alloc(0);
while (binaryOffset < source.length) {
  const length = source.readUInt32LE(binaryOffset);
  const type = source.readUInt32LE(binaryOffset + 4);
  const chunk = source.subarray(binaryOffset + 8, binaryOffset + 8 + length);
  if (type === 0x004e4942) binary = Buffer.from(chunk);
  binaryOffset += 8 + length;
}

const parents = new Map();
gltf.nodes.forEach((node, index) => (node.children || []).forEach((child) => parents.set(child, index)));
function localMatrix(node) {
  if (node.matrix) return new THREE.Matrix4().fromArray(node.matrix);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...(node.translation || [0, 0, 0])),
    new THREE.Quaternion(...(node.rotation || [0, 0, 0, 1])),
    new THREE.Vector3(...(node.scale || [1, 1, 1])),
  );
}
const worldMatrices = new Map();
function worldMatrix(index) {
  if (worldMatrices.has(index)) return worldMatrices.get(index);
  const local = localMatrix(gltf.nodes[index]);
  const parent = parents.get(index);
  const world = parent === undefined ? local : new THREE.Matrix4().multiplyMatrices(worldMatrix(parent), local);
  worldMatrices.set(index, world);
  return world;
}

// Replace Sketchfab's generic Object_N mesh-node labels with stable semantic names.
for (const node of gltf.nodes) {
  if (node.mesh !== undefined && /^Object_\d+$/.test(node.name || '')) {
    node.name = gltf.meshes[node.mesh].name;
  }
}

const bones = new Map();
gltf.nodes.forEach((node, index) => {
  if (!/^(head_05|[lr] (arm|forearm|leg|knee)_)/.test(node.name || '')) return;
  const globalRotation = new THREE.Quaternion();
  worldMatrix(index).decompose(new THREE.Vector3(), globalRotation, new THREE.Vector3());
  bones.set(node.name, {
    index,
    globalRotation,
    rest: new THREE.Quaternion(...(node.rotation || [0, 0, 0, 1])),
  });
});
const requiredBones = [
  'head_05', 'l arm_028', 'r arm_09', 'l forearm_029', 'r forearm_010',
  'l leg_047', 'r leg_051', 'l knee_048', 'r knee_052',
];
for (const name of requiredBones) if (!bones.has(name)) throw new Error(`Missing required bone: ${name}`);

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
function posedQuaternion(name, pose = {}) {
  const bone = bones.get(name);
  const worldDelta = new THREE.Quaternion().setFromAxisAngle(X, pose.x || 0);
  if (pose.z) worldDelta.multiply(new THREE.Quaternion().setFromAxisAngle(Z, pose.z));
  const inverseRest = bone.globalRotation.clone().invert();
  const localDelta = inverseRest.multiply(worldDelta).multiply(bone.globalRotation).normalize();
  return bone.rest.clone().multiply(localDelta).normalize();
}

function runPose(phase) {
  const swing = Math.sin(phase) * 0.85;
  return {
    'l leg_047': { x: -swing * 0.78 },
    'r leg_051': { x: swing * 0.78 },
    'l knee_048': { x: -0.12 - Math.max(0, swing) * 0.82 - Math.max(0, -swing) * 0.22 },
    'r knee_052': { x: -0.12 - Math.max(0, -swing) * 0.82 - Math.max(0, swing) * 0.22 },
    'l arm_028': { x: swing },
    'r arm_09': { x: -swing },
    'l forearm_029': { x: 0.85 + Math.max(0, -swing) * 0.25 },
    'r forearm_010': { x: 0.85 + Math.max(0, swing) * 0.25 },
    head_05: {},
  };
}
const jumpPose = {
  'l leg_047': { x: -0.72 }, 'r leg_051': { x: 0.72 },
  'l knee_048': { x: -0.68 }, 'r knee_052': { x: -0.12 },
  'l arm_028': { x: 0.55 }, 'r arm_09': { x: -0.55 },
  'l forearm_029': { x: 0.65 }, 'r forearm_010': { x: 0.65 }, head_05: {},
};
function slidePose(direction) {
  const mirrored = direction > 0;
  return {
    'l leg_047': { x: mirrored ? 1.35 : 0.55, z: mirrored ? -0.55 : 0 },
    'r leg_051': { x: mirrored ? 0.55 : 1.35, z: mirrored ? 0 : 0.55 },
    'l knee_048': { x: mirrored ? -1.65 : 0.05 },
    'r knee_052': { x: mirrored ? 0.05 : -1.65 },
    'l arm_028': { x: mirrored ? -0.7 : -0.5 },
    'r arm_09': { x: mirrored ? -0.5 : -0.7 },
    'l forearm_029': { x: mirrored ? -0.55 : -0.45 },
    'r forearm_010': { x: mirrored ? -0.45 : -0.55 },
    head_05: { x: -1.4 },
  };
}

function appendBuffer(data) {
  const padding = (4 - (binary.length % 4)) % 4;
  if (padding) binary = Buffer.concat([binary, Buffer.alloc(padding)]);
  const offset = binary.length;
  binary = Buffer.concat([binary, data]);
  const view = gltf.bufferViews.length;
  gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length });
  return view;
}
function appendAccessor(data, type, componentCount, minMax = false) {
  const count = data.length / componentCount;
  const bytes = Buffer.allocUnsafe(data.length * 4);
  data.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  const accessor = {
    bufferView: appendBuffer(bytes), componentType: 5126, count, type,
  };
  if (minMax) {
    const values = Array.from(data);
    accessor.min = [Math.min(...values)];
    accessor.max = [Math.max(...values)];
  }
  const index = gltf.accessors.length;
  gltf.accessors.push(accessor);
  return index;
}
function addClip(name, duration, frameCount, poseAt) {
  const times = Array.from({ length: frameCount }, (_, frame) => frameCount === 1 ? 0 : duration * frame / (frameCount - 1));
  const input = appendAccessor(times, 'SCALAR', 1, true);
  const channels = [];
  const samplers = [];
  for (const boneName of requiredBones) {
    const values = [];
    let maximumDelta = 0;
    for (let frame = 0; frame < frameCount; frame += 1) {
      const pose = poseAt(times[frame], frame)[boneName] || {};
      const quaternion = posedQuaternion(boneName, pose);
      const rest = bones.get(boneName).rest;
      maximumDelta = Math.max(maximumDelta,
        Math.abs(quaternion.x - rest.x), Math.abs(quaternion.y - rest.y),
        Math.abs(quaternion.z - rest.z), Math.abs(quaternion.w - rest.w));
      values.push(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
    }
    if (name !== 'Idle' && boneName !== 'head_05' && maximumDelta < 0.01) {
      throw new Error(`${name}/${boneName} is static; expected visible skeletal motion`);
    }
    const outputAccessor = appendAccessor(values, 'VEC4', 4);
    samplers.push({ input, output: outputAccessor, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: bones.get(boneName).index, path: 'rotation' } });
  }
  gltf.animations.push({ name, channels, samplers });
}

addClip('Idle', 1, 2, () => ({}));
addClip('Run', 0.8, 33, (time) => runPose(time / 0.8 * Math.PI * 2));
addClip('Jump', 0.25, 2, () => jumpPose);
addClip('SlideLeft', 0.25, 2, () => slidePose(-1));
addClip('SlideRight', 0.25, 2, () => slidePose(1));

gltf.asset.extras = {
  ...gltf.asset.extras,
  runnerDerivative: 'Idle, Run, Jump, SlideLeft and SlideRight skeletal clips added for MATRIX // RUNNER; mesh-node labels normalized.',
  runnerAnimations: ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'],
};
gltf.buffers[0].byteLength = binary.length;
const jsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPadding = (4 - (jsonBytes.length % 4)) % 4;
const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPadding, 0x20)]);
const binaryPadding = (4 - (binary.length % 4)) % 4;
const binaryChunk = Buffer.concat([binary, Buffer.alloc(binaryPadding)]);
const header = Buffer.alloc(20);
header.write('glTF', 0, 4, 'utf8');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(header.length + jsonChunk.length + 8 + binaryChunk.length, 8);
header.writeUInt32LE(jsonChunk.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binaryChunk.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, Buffer.concat([header, jsonChunk, binHeader, binaryChunk]));
console.log(`Wrote ${output}: ${fs.statSync(output).size} bytes, ${gltf.animations.length} clips, ${bones.size} mapped bones`);
