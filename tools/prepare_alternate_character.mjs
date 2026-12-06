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

// Optional arm tuck, in degrees. A chunky rig can read as running with its elbows
// out even when the motion is identical; this pulls the upper arms toward the ribs.
const armTuck = Number(process.env.ARM_TUCK_DEG || 0) * Math.PI / 180;
// A deliberate per-character turn, on top of matching the shipped runner. Positive
// turns the character toward the player's right as seen from behind.
const facingOffsetDeg = Number(process.env.FACING_OFFSET_DEG || 0);
// Torso yaw, in degrees. Turns the spine/chest/neck about the body's up axis, for a
// candidate whose rest pose carries a twist that reads as being permanently turned at
// the waist. Positive turns the upper body toward the player's right.
const torsoYawDeg = Number(process.env.TORSO_YAW_DEG || 0);
const baked = applyRetarget({
  armTuck,
  facingOffsetDeg,
  torsoYawDeg,
  sourceText: source,
  targetText: target,
  plan,
  clips: ['Idle', 'Run', 'Jump', 'SlideRight', 'SlideLeft'],
  fps: 30,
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
const glb = writeGlb({ source: target, plan, clips: baked.clips, rootFrameAlignment: baked.rootFrameAlignment });
fs.writeFileSync(output, glb);

const sizeMB = (glb.length / 1048576).toFixed(2);
console.log(`${path.basename(output)}`);
console.log(`  bones mapped   ${plan.mapped}/${plan.total}${plan.missing.length ? ` (missing ${plan.missing.join(', ')})` : ''}`);
console.log(`  height         ${baked.height.toFixed(3)} units (normalised to 2.0625)`);
console.log(`  clips          ${Object.entries(baked.clips).map(([k, v]) => `${k}:${v.tracks.length}`).join(' ')}`);
console.log(`  size           ${sizeMB} MB`);
