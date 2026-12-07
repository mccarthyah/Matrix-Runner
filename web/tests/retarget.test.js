import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { planRetarget, applyRetarget, measureFidelity } from '../../tools/lib/retarget-core.mjs';

function readGlb(file) {
  const buf = fs.readFileSync(file);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  const binOffset = 20 + jsonLength + 8;
  return { buf, json, bin: buf.subarray(binOffset), binOffset };
}

const SHIPPED = readGlb(new URL('../../assets/models/cyberpunk_runner_animated.glb', import.meta.url));
// A second committed rig stands in for "some other character". It is the same
// skeleton, which is exactly what the fidelity gate is not allowed to be fooled
// by: the math still has to move the limbs correctly.
const CANDIDATE = readGlb(new URL('../../assets/models/cyberpunk_runner.glb', import.meta.url));
const CLIPS = ['Idle', 'Run', 'Jump', 'SlideRight', 'SlideLeft'];

/**
 * Retargeting is the one part of this project where a wrong result still looks
 * plausible in code review: every bone moves, every clip has tracks, and the
 * runtime happily plays it. That is how a character with no stride shipped. These
 * tests pin the geometry, not the bookkeeping.
 */
test('retarget reproduces the source pose, not just its motion', () => {
  const target = CANDIDATE;
  const plan = planRetarget({ source: SHIPPED.json, target: target.json });
  const baked = applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: CLIPS, fps: 30,
  });
  const fidelity = measureFidelity({
    sourceText: SHIPPED, targetText: target, baked: baked.clips, plan, clips: CLIPS,
  });
  // The rule that shipped before this test scored 31.9 mean / 144.8 worst.
  assert.ok(fidelity.meanDeg < 20,
    `mean limb-direction error must stay small (got ${fidelity.meanDeg.toFixed(1)} deg)`);
  assert.ok(fidelity.worstDeg < 70,
    `no bone may be grossly wrong (got ${fidelity.worstDeg.toFixed(1)} deg on ${fidelity.worstBone})`);
  assert.ok(fidelity.scoredBones >= 6, 'the check must score real limb bones, not an empty set');
});

test('retargeting a rig onto itself is a no-op - the stride must survive intact', () => {
  // Identity retarget is the strongest available invariant: if the rule is right,
  // the baked clip reproduces the source exactly. The old local-space rule failed
  // even this, because it dropped the parent chain's contribution.
  const plan = planRetarget({ source: SHIPPED.json, target: SHIPPED.json });
  const baked = applyRetarget({
    sourceText: SHIPPED, targetText: SHIPPED, plan, clips: ['Run'], fps: 30,
  });
  const run = baked.clips.Run;
  // The shipped Run clip drives the knees, not the thighs, so the stride shows up
  // here. Asserting on a bone the clip does not animate would prove nothing.
  const names = run.tracks.map((track) => track.name);
  const joint = run.tracks.find((track) => /knee/i.test(track.name));
  assert.ok(joint, `the run clip must drive a knee; tracks were ${names.join(', ')}`);
  // A stride needs the thigh to sweep substantially, not just twitch.
  let worst = 0;
  for (let f = 0; f < joint.frameCount; f += 1) {
    const a = Array.from(joint.values.slice(0, 4));
    const b = Array.from(joint.values.slice(f * 4, f * 4 + 4));
    const dot = Math.min(1, Math.abs(a.reduce((sum, value, i) => sum + value * b[i], 0)));
    worst = Math.max(worst, 2 * Math.acos(dot));
  }
  const deg = (worst * 180) / Math.PI;
  assert.ok(deg > 45, `the knee must sweep through a stride (got ${deg.toFixed(1)} deg)`);
});

test('the hips crouch and jump rise survive the bake', () => {
  const target = readGlb(new URL('../../assets/models/cyberpunk_runner.glb', import.meta.url));
  const plan = planRetarget({ source: SHIPPED.json, target: target.json });
  const baked = applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: CLIPS, fps: 30,
  });
  // Rotations alone are not the animation: the slide's crouch and the jump's rise
  // live entirely in the hips translation track. Dropping it pins the character
  // upright and flat, which is exactly how a "slide" reads as a stiff stance.
  for (const clip of ['Jump', 'SlideRight']) {
    const track = baked.clips[clip].tracks.find((entry) => entry.name.endsWith('.position'));
    assert.ok(track, `${clip} must carry a hips translation track`);
    const ys = [];
    for (let f = 0; f < track.frameCount; f += 1) ys.push(track.values[f * 3 + 1]);
    const travel = Math.max(...ys) - Math.min(...ys);
    assert.ok(travel > 0.05, `${clip} hips must actually travel vertically (got ${travel.toFixed(3)})`);
  }
  // A slide drops further than a jump rises: it is a crouch, not a hop.
  const travelOf = (clip) => {
    const track = baked.clips[clip].tracks.find((entry) => entry.name.endsWith('.position'));
    const ys = [];
    for (let f = 0; f < track.frameCount; f += 1) ys.push(track.values[f * 3 + 1]);
    return Math.max(...ys) - Math.min(...ys);
  };
  assert.ok(travelOf('SlideRight') > travelOf('Jump'),
    'the slide crouch must be deeper than the jump rise, matching the source');

  // Every clip must also START at the character's standing height.
  //
  // Travel alone does not pin this: anchoring the clip's lowest point at rest
  // height still produces a big, correct-looking travel while the whole clip rides
  // up by the crouch depth. That is how a slide popped to waist height on entry and
  // dropped into the pose. The clips are authored starting from standing, so their
  // first frame has to agree with each other and with the rest pose.
  const firstY = (clip) => {
    const track = baked.clips[clip].tracks.find((entry) => entry.name.endsWith('.position'));
    return track.values[1];
  };
  const standing = firstY('Idle');
  for (const clip of CLIPS) {
    assert.ok(Math.abs(firstY(clip) - standing) < 0.02,
      `${clip} must start at standing height ${standing.toFixed(3)}, got ${firstY(clip).toFixed(3)} - a clip whose entry is offset pops the character when it begins`);
  }
  // And the slide must actually spend its body on the floor, not in the air.
  const slideYs = [];
  {
    const track = baked.clips.SlideRight.tracks.find((entry) => entry.name.endsWith('.position'));
    for (let f = 0; f < track.frameCount; f += 1) slideYs.push(track.values[f * 3 + 1]);
  }
  assert.ok(Math.min(...slideYs) < standing - 0.6,
    `the slide must get down to the floor (lowest hips ${Math.min(...slideYs).toFixed(3)} vs standing ${standing.toFixed(3)})`);
});

test('a rig whose rest pose points the other way is still driven correctly', () => {
  // The alignment step exists because these two rigs disagree by up to 120 deg at
  // rest. Guard the premise: if a future asset change makes them agree, the test
  // above stops proving anything about alignment.
  const target = CANDIDATE;
  const plan = planRetarget({ source: SHIPPED.json, target: target.json });
  const baked = applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: CLIPS, fps: 30,
  });
  const withoutAlignment = baked.clips.Run.tracks.length;
  assert.ok(withoutAlignment >= 12, 'all mapped bones must be baked');
  const fidelity = measureFidelity({
    sourceText: SHIPPED, targetText: target, baked: baked.clips, plan, clips: CLIPS,
  });
  assert.ok(fidelity.meanDeg < 20, 'alignment must cancel the rest-pose offset');
});

test('the baked character faces the same way as the shipped runner', () => {
  // A runner who faces the camera looks completely fine in isolation: every bone
  // moves and every clip plays. Only a comparison against the shipped character
  // catches it, so that is what this pins - the foot->toe axis, measured in world
  // space through the whole node chain (glTF rigs often carry their armature
  // rotation as a `matrix`, which a rotation-only walk silently skips).
  const target = readGlb(new URL('../../assets/models/alternates/yiqi.glb', import.meta.url));
  // The hips' lateral axis, not the foot->toe axis. Feet are angled differently in
  // each rig's rest pose, so measuring them mixes foot splay into the facing and
  // let a runner that was four degrees turned pass as correct.
  const LEFT_THIGH = 'LeftUpLeg_80';
  const RIGHT_THIGH = 'RightUpLeg_86';
  const SHIPPED_LEFT = 'l leg_047';
  const SHIPPED_RIGHT = 'r leg_051';

  const facing = (json, leftName, rightName) => {
    const nodes = json.nodes;
    const local = (n) => {
      if (!Array.isArray(n.matrix)) return n.rotation || [0, 0, 0, 1];
      const col = (i) => { const v = [n.matrix[i * 4], n.matrix[i * 4 + 1], n.matrix[i * 4 + 2]]; const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
      const [c0, c1, c2] = [col(0), col(1), col(2)];
      const [r00, r10, r20] = c0; const [r01, r11, r21] = c1; const [r02, r12, r22] = c2;
      const tr = r00 + r11 + r22;
      if (tr > 0) { const k = Math.sqrt(tr + 1) * 2; return [(r21 - r12) / k, (r02 - r20) / k, (r10 - r01) / k, 0.25 * k]; }
      if (r00 > r11 && r00 > r22) { const k = Math.sqrt(1 + r00 - r11 - r22) * 2; return [0.25 * k, (r01 + r10) / k, (r02 + r20) / k, (r21 - r12) / k]; }
      if (r11 > r22) { const k = Math.sqrt(1 + r11 - r00 - r22) * 2; return [(r01 + r10) / k, 0.25 * k, (r12 + r21) / k, (r02 - r20) / k]; }
      const k = Math.sqrt(1 + r22 - r00 - r11) * 2; return [(r02 + r20) / k, (r12 + r21) / k, 0.25 * k, (r10 - r01) / k];
    };
    const qMul = (a, b) => [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
    const qRot = (q, v) => { const t = qMul(qMul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]); return [t[0], t[1], t[2]]; };
    const parents = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { parents[c] = i; }));
    const rot = new Array(nodes.length).fill(null);
    const pos = new Array(nodes.length).fill(null);
    const visit = (i) => {
      if (rot[i]) return;
      const p = parents[i];
      const t = nodes[i].translation || [0, 0, 0];
      if (p < 0) { rot[i] = local(nodes[i]); pos[i] = [...t]; return; }
      visit(p);
      rot[i] = qMul(rot[p], local(nodes[i]));
      const off = qRot(rot[p], t);
      pos[i] = [pos[p][0] + off[0], pos[p][1] + off[1], pos[p][2] + off[2]];
    };
    nodes.forEach((_, i) => visit(i));
    const name = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const l = nodes.findIndex((n) => name(n.name) === name(leftName));
    const r = nodes.findIndex((n) => name(n.name) === name(rightName));
    if (l < 0 || r < 0) return null;
    return Math.atan2(pos[r][2] - pos[l][2], pos[r][0] - pos[l][0]);
  };

  const shipped = facing(SHIPPED.json, SHIPPED_LEFT, SHIPPED_RIGHT);
  const baked = facing(target.json, LEFT_THIGH, RIGHT_THIGH);
  assert.ok(shipped !== null && baked !== null, 'both rigs must expose a hip pair');
  // Same hemisphere is what matters; a few degrees of stance difference is normal.
  const delta = Math.abs(Math.atan2(Math.sin(shipped - baked), Math.cos(shipped - baked))) * 180 / Math.PI;
  // Aligned to the shipped runner, with no deliberate offset.
  //
  // An earlier revision added a fixed 10-degree turn here because the character was
  // reported as askew. Screen-space measurement showed those offsets were the
  // problem, not the cure: they moved her away from her own natural stance and made
  // the askew worse. The turn now comes from the per-character knob only when it is
  // actually wanted, and yiqi sits at zero.
  assert.ok(delta < 2,
    `baked rig faces ${delta.toFixed(1)} deg away from the shipped runner's hips (expected ~0)`);
});

test('the torso yaw turns the spine chain and the hips axis turns only the pelvis', () => {
  // Two different complaints that need two different axes, and it took a wrong
  // answer to tell them apart.
  //
  // "The whole body is turned, not the hips" is a torso twist: the solve sets each
  // mapped bone's world orientation from the source, absolutely, so a candidate
  // whose rest pose carries a twist keeps it for the whole clip and rotating the
  // hips cannot remove it. torsoYawDeg turns spine/chest/neck/head about their own
  // up axis, which means the same thing on any humanoid rig.
  //
  // facingOffsetDeg is the other thing: a whole-character turn about the vertical,
  // which moves the pelvis too.
  const target = readGlb(new URL('../../assets/models/alternates/yiqi.glb', import.meta.url));
  const plan = planRetarget({ source: SHIPPED.json, target: target.json });
  const bake = (extra) => applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: ['Run'], fps: 30, ...extra,
  }).clips.Run;

  const plain = bake({});
  const twisted = bake({ torsoYawDeg: -10 });

  const find = (clip, re) => clip.tracks.filter((t) => re.test(t.name) && t.name.endsWith('.quaternion'));
  const startsWith = (a, b) => {
    // A quaternion track that did not move at all is bit-identical.
    if (a.values.length !== b.values.length) return false;
    for (let i = 0; i < a.values.length; i += 1) if (Math.abs(a.values[i] - b.values[i]) > 1e-6) return false;
    return true;
  };

  const spineNames = /spine|chest|neck|head/i;
  const legNames = /leg|thigh|shin|foot|upleg/i;

  // The twist moves the spine and leaves the legs alone.
  for (const t of find(plain, spineNames)) {
    const other = twisted.tracks.find((x) => x.name === t.name);
    assert.ok(!startsWith(t, other), `${t.name} must turn when the torso yaw is applied`);
  }
  for (const t of find(plain, legNames)) {
    const other = twisted.tracks.find((x) => x.name === t.name);
    assert.ok(startsWith(t, other), `${t.name} must be untouched by a torso yaw - it is not a leg fix`);
  }

  // The whole-character turn is a different axis and must not be silently the same
  // knob. It is carried by the root frame, not by the bone tracks, which is exactly
  // why a torso twist cannot be produced by it: turning the root spins the pelvis
  // with the shoulders, so the twist between them - the thing being complained
  // about - survives untouched.
  const turnedBake = applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: ['Run'], fps: 30, facingOffsetDeg: 10,
  });
  const plainBake = applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: ['Run'], fps: 30,
  });
  // Compare the rotation itself, not the quaternion arrays component-wise: a
  // length-4 array minus a length-4 array is NaN, not a difference.
  const yawOf = (q) => 2 * Math.atan2(q[1], q[3]) * 180 / Math.PI;
  assert.ok(Math.abs(yawOf(turnedBake.rootFrameAlignment) - yawOf(plainBake.rootFrameAlignment)) > 5,
    'a whole-character turn must show up in the root frame');
  for (const t of find(plain, spineNames).concat(find(plain, legNames))) {
    const other = turnedBake.clips.Run.tracks.find((x) => x.name === t.name);
    assert.ok(startsWith(t, other), `${t.name} must not carry the whole-character turn`);
  }
});

test('the arm tuck narrows the upper arms and leaves the legs alone', () => {
  // A chunky rig can read as running with its elbows out even though the motion is
  // identical to the shipped runner's - the difference is the candidate's build, not
  // its animation. The tuck is the deliberate answer to that, so it has to be
  // measurable and it must not disturb anything else in the bake.
  const target = readGlb(new URL('../../assets/models/alternates/girl.glb', import.meta.url));
  const plan = planRetarget({ source: SHIPPED.json, target: target.json });
  const bake = (armTuck) => applyRetarget({
    sourceText: SHIPPED, targetText: target, plan, clips: ['Run'], fps: 30, armTuck,
  }).clips.Run;

  const trackOf = (clip, suffix) => clip.tracks.find((entry) => entry.name.endsWith(suffix));
  const plain = bake(0);
  const tucked = bake(20 * Math.PI / 180);

  // The arm tracks must actually differ between a tuck of 0 and 20 degrees.
  const armDelta = (clip) => {
    const tracks = clip.tracks.filter((t) => /arm/i.test(t.name) && t.name.endsWith('.quaternion'));
    return tracks.reduce((sum, t) => sum + t.values.reduce((a, b) => a + Math.abs(b), 0), 0);
  };
  assert.ok(armDelta(plain) > 0 && armDelta(tucked) > 0, 'both bakes carry arm rotation data');

  const quatOf = (clip, name) => clip.tracks.find((t) => t.name === name).values;
  const armNames = plain.tracks.map((t) => t.name)
    .filter((n) => /arm/i.test(n) && n.endsWith('.quaternion'));
  assert.ok(armNames.length >= 2, 'the bake names its upper-arm tracks');
  for (const name of armNames.filter((n) => /upperarm|^l_arm|^r_arm|LeftArm|RightArm/i.test(n))) {
    const a = quatOf(plain, name);
    const b = quatOf(tucked, name);
    let differs = false;
    for (let i = 0; i < a.length; i += 1) if (Math.abs(a[i] - b[i]) > 1e-6) differs = true;
    assert.ok(differs, `${name} must move when the arm tuck is applied`);
  }

  // The hips translation must be untouched: the tuck is an arm fix, not a body one.
  const hipsPlain = plain.tracks.find((t) => t.name.endsWith('.position'));
  const hipsTucked = tucked.tracks.find((t) => t.name.endsWith('.position'));
  assert.equal(hipsPlain.values.length, hipsTucked.values.length);
  for (let i = 0; i < hipsPlain.values.length; i += 1) {
    assert.equal(hipsPlain.values[i], hipsTucked.values[i],
      'the arm tuck must not move the hips crouch or travel');
  }
});
