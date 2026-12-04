#!/usr/bin/env node
/**
 * Normalize the authored clips without changing the mesh or bone rotations.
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
const remainingChunks = source.subarray(20 + jsonLength);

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
const slide = authored.get('Slide');
const normalized = [
  withoutRootMotion(authored.get('Idle-loop'), 'Idle'),
  withoutRootMotion(authored.get('Run-loop'), 'Run'),
  withoutRootMotion(authored.get('Jump'), 'Jump'),
  withoutRootMotion(slide, 'SlideLeft'),
  // Both directions retain the authored motion. Runtime body yaw supplies the
  // established left/right direction without duplicating animation samples.
  withoutRootMotion(slide, 'SlideRight'),
];
for (const clip of normalized) {
  if (clip.channels.length !== 52) throw new Error(`${clip.name} lost authored rotation channels`);
}
gltf.animations = [authored.get('A-pose'), ...normalized].filter(Boolean);
gltf.asset.extras = {
  ...gltf.asset.extras,
  runnerDerivative: 'Authored Idle-loop, Run-loop, Jump and Slide clips normalized to the NEONFINITY animation contract; mesh-node labels normalized.',
  runnerAnimations: ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'],
  runnerAnimationSource: 'cyberpunk_character_with_idle-run-slide-jump.glb',
  runnerRootMotion: 'hips_00 translation tracks removed from normalized clips; gameplay owns grounding and travel.',
};

const json = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPadding = (4 - (json.length % 4)) % 4;
const jsonChunk = Buffer.concat([
  Buffer.alloc(8), json, Buffer.alloc(jsonPadding, 0x20),
]);
jsonChunk.writeUInt32LE(json.length + jsonPadding, 0);
jsonChunk.writeUInt32LE(0x4e4f534a, 4);
const outputBytes = Buffer.concat([
  Buffer.alloc(12), jsonChunk, remainingChunks,
]);
outputBytes.write('glTF', 0, 4, 'ascii');
outputBytes.writeUInt32LE(2, 4);
outputBytes.writeUInt32LE(outputBytes.length, 8);
fs.writeFileSync(output, outputBytes);
console.log(`Wrote ${output} (${outputBytes.length} bytes): ${normalized.map((clip) => clip.name).join(', ')}`);
