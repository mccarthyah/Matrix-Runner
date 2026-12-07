#!/usr/bin/env node
/**
 * Bake alternate playable characters from a Drive model.
 *
 * Usage:
 *   node tools/prepare_alternate_character.mjs <input.glb> <out-dir>/<id>.glb
 *
 * What it does, and why:
 *
 * 1. RETARGET. The shipped runner's five clips are authored on a 56-bone rig.
 *    Copying local bone quaternions onto another rig (what three.js
 *    SkeletonUtils.retargetClip does) produces a broken pose whenever the two
 *    rigs bind differently - the character ends up on its back with splayed
 *    limbs. This tool copies each bone's rotation RELATIVE TO ITS OWN REST POSE,
 *    then applies that delta to the target's rest pose:
 *
 *        target_q(t) = target_rest * (source_rest^-1 * source_q(t))
 *
 *    That is the only method that reproduced the authored slide across the
 *    candidate rigs in testing.
 *
 * 2. SAMPLE. Clips are baked at a fixed 30 Hz onto the target's own bone names,
 *    so the runtime plays them exactly like the shipped asset.
 *
 * 3. NORMALISE. The character is scaled to the game's 2.0625-unit collision
 *    height and grounded so the feet sit at y = 0 in the rest pose.
 *
 * 4. VERIFY. Every bone above the legs must actually move. A clip that silently
 *    fails to bind is rejected instead of shipping a T-posing character.
 *
 * NOTE: this wrapper does the analysis and writes the retarget plan. The actual
 * quaternion sampling happens in the browser-compatible core in
 * tools/lib/retarget-core.mjs, which is shared with the test suite.
 */
import fs from 'node:fs';
import path from 'node:path';
import { planRetarget, applyRetarget, writeGlb } from './lib/retarget-core.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  throw new Error('Usage: prepare_alternate_character.mjs <input.glb> <output.glb>');
}

const SHIPPED = 'assets/models/cyberpunk_runner_animated.glb';
for (const file of [input, SHIPPED]) {
  if (!fs.existsSync(file)) throw new Error(`Missing ${file}`);
}

function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error(`${file} is not a GLB`);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  const binHeader = 20 + jsonLength;
  if (buf.readUInt32LE(binHeader + 4) !== 0x004e4942) throw new Error(`${file} has no BIN chunk`);
  const binLength = buf.readUInt32LE(binHeader);
  const binOffset = binHeader + 8;
  return { buf, json, bin: buf.subarray(binOffset, binOffset + binLength), binOffset };
}

const source = readGlb(SHIPPED);
const target = readGlb(input);
const plan = planRetarget({ source: source.json, target: target.json });
if (plan.requiredMissing.length) {
  throw new Error(`Missing required limb bones: ${plan.requiredMissing.join(', ')}`);
}

if (plan.mapped < 12) {
  console.error(`Only ${plan.mapped} of ${plan.total} bones mapped; missing: ${plan.missing.join(', ')}`);
  throw new Error('Rig is not compatible enough to retarget; see docs/CHARACTERS.md');
}

// The shipped characters are locked: this tool reads the operative as the
// retarget source and must never write over it (or its authored-asset
// sibling), and yiqi's measured corrections are frozen so an accidental
// rebake cannot unpick them. Deliberate changes update the hash pins in
// web/tests/retarget.test.js in the same commit.
const LOCKED_OUTPUTS = [
  'assets/models/cyberpunk_runner_animated.glb',
  'assets/models/cyberpunk_runner.glb',
  'assets/models/alternates/yiqi.glb',
].map((file) => path.resolve(file));
if (LOCKED_OUTPUTS.includes(path.resolve(output))) {
  throw new Error(`Refusing to overwrite a locked character asset: ${output}`);
}

const legYawDeg = Number(process.env.LEG_YAW_DEG || 0);
if (!Number.isFinite(legYawDeg)) throw new Error(`LEG_YAW_DEG is not a number: ${process.env.LEG_YAW_DEG}`);
const torsoYawDeg = Number(process.env.TORSO_YAW_DEG || 0);
if (!Number.isFinite(torsoYawDeg)) throw new Error(`TORSO_YAW_DEG is not a number: ${process.env.TORSO_YAW_DEG}`);
const mirrorSlides = process.env.SLIDE_MIRROR === '1';
const dropMeshNodes = (process.env.DROP_NODES || '').split(',').map((name) => name.trim()).filter(Boolean);

const baked = applyRetarget({
  sourceText: source,
  targetText: target,
  plan,
  clips: ['Idle', 'Run', 'Jump', 'SlideRight', 'SlideLeft'],
  fps: 30,
  legYawDeg,
  torsoYawDeg,
});

for (const [name, clip] of Object.entries(baked.clips)) {
  if (clip.tracks.length < 12) {
    throw new Error(`${name} baked only ${clip.tracks.length} tracks - the retarget did not bind`);
  }
  if (clip.maxRotationRad < 0.25) {
    throw new Error(`${name} barely moves the skeleton (${clip.maxRotationRad.toFixed(3)} rad); refusing to ship a static pose`);
  }
}

fs.mkdirSync(path.dirname(output), { recursive: true });
const glb = writeGlb({
  source: target,
  plan,
  clips: baked.clips,
  rootFrameAlignment: baked.rootFrameAlignment,
  // A candidate can bake a slide pose that faces the wrong way (its authored
  // direction mirrored relative to the shipped runner's). Mirror the baked
  // slide clips on their final values to flip the character's slides per
  // lane, without touching the runtime or the locked operative.
  mirrorClipNames: mirrorSlides ? ['SlideRight', 'SlideLeft'] : [],
  dropMeshNodes,
});
fs.writeFileSync(output, glb);

const sizeMB = (glb.length / 1048576).toFixed(2);
console.log(`${path.basename(output)}`);
console.log(`  bones mapped   ${plan.mapped}/${plan.total}${plan.missing.length ? ` (missing ${plan.missing.join(', ')})` : ''}`);
console.log(`  height         ${baked.height.toFixed(3)} units (normalised to 2.0625)`);
console.log(`  clips          ${Object.entries(baked.clips).map(([k, v]) => `${k}:${v.tracks.length}`).join(' ')}`);
console.log(`  size           ${sizeMB} MB`);
if (legYawDeg) console.log(`  leg yaw        ${legYawDeg} deg (leg chain turned onto the body's facing)`);
if (torsoYawDeg) console.log(`  torso yaw      ${torsoYawDeg} deg (upper body turned onto the body's facing)`);
if (mirrorSlides) console.log('  slide mirror   slide clips mirrored at bake (per-lane slides flipped)');
if (dropMeshNodes.length) console.log(`  dropped nodes  ${dropMeshNodes.join(', ')} (display furniture removed)`);
