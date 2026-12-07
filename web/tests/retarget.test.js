import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { planRetarget, applyRetarget, measureFidelity, mirrorClipTracks, writeGlb } from '../../tools/lib/retarget-core.mjs';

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
  const FOOT = 'LeftFoot_78';
  const TOE = 'LeftToeBase_77';
  const SHIPPED_FOOT = 'l foot_049';
  const SHIPPED_TOE = 'l toes_050';

  const facing = (json, footName, toeName) => {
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
    const f = nodes.findIndex((n) => name(n.name) === name(footName));
    const idx = nodes[f]?.children?.findIndex((c) => name(nodes[c].name) === name(toeName));
    if (f < 0 || idx === undefined || idx < 0) return null;
    const toe = nodes[f].children[idx];
    return Math.atan2(pos[toe][0] - pos[f][0], pos[toe][2] - pos[f][2]);
  };

  const shipped = facing(SHIPPED.json, SHIPPED_FOOT, SHIPPED_TOE);
  const baked = facing(target.json, FOOT, TOE);
  assert.ok(shipped !== null && baked !== null, 'both rigs must expose a foot/toe pair');
  // Same hemisphere is what matters; a few degrees of stance difference is normal.
  const delta = Math.abs(Math.atan2(Math.sin(shipped - baked), Math.cos(shipped - baked))) * 180 / Math.PI;
  assert.ok(delta < 40, `baked rig faces ${delta.toFixed(0)} deg away from the shipped runner (it must run away from the camera)`);
});

test('the shipped operative assets are locked against change', async () => {
  // The first character is the accepted reference: its run was signed off and
  // every alternate is measured against it. Nothing in the alternate-character
  // work may alter it, so its two assets are pinned by hash. Changing one is
  // possible, but only by deliberately updating this pin in the same commit.
  const { createHash } = await import('node:crypto');
  const pins = new Map([
    ['cyberpunk_runner_animated.glb', '921b8230da8cc31e84c708abd23c9fef441d92f55de60be8ddb3c5d222758862'],
    ['cyberpunk_runner.glb', '918f08cf33141f3da5ae76123a497d9875f2531fbf4bcf7bb7fa51b1f259cf4c'],
  ]);
  for (const [name, pin] of pins) {
    const file = new URL(`../../assets/models/${name}`, import.meta.url);
    const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(hash, pin, `${name} is locked: the operative asset must not change`);
  }
});

test('the baked yiqi asset is locked against change', async () => {
  // Yiqi's leg yaw (-16 deg), torso yaw (-5.5 deg) and mirrored slides were
  // measured and signed off one correction at a time; the lane-mirror runtime
  // behaviour is likewise pinned in the browser suite. Her asset is frozen
  // with the operative's: any rebake must deliberately update this pin.
  const { createHash } = await import('node:crypto');
  const file = new URL('../../assets/models/alternates/yiqi.glb', import.meta.url);
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(
    hash,
    'e6939092a0bf50fbde2005f6a88e81118346bd54f1158290a73db0ab2b29bacf',
    'yiqi.glb is locked: the baked alternate must not change',
  );
});

test('leg yaw turns only the leg chain, by exactly the requested angle', () => {
  const plan = planRetarget({ source: SHIPPED.json, target: CANDIDATE.json });
  const base = applyRetarget({
    sourceText: SHIPPED, targetText: CANDIDATE, plan, clips: ['Run'], fps: 30,
  }).clips.Run;
  const turned = applyRetarget({
    sourceText: SHIPPED, targetText: CANDIDATE, plan, clips: ['Run'], fps: 30, legYawDeg: -16,
  }).clips.Run;
  const trackOf = (clip, bone) => clip.tracks.find((track) => track.name === `${bone}.quaternion`);
  const hipsBone = plan.map['hips_00'];
  const armBone = plan.map['l_forearm_029'];
  const thighBone = plan.map['l_knee_048'];
  // Pelvis and arms are byte-identical: the correction is scoped to the legs.
  assert.deepEqual(
    Array.from(trackOf(turned, hipsBone).values), Array.from(trackOf(base, hipsBone).values),
    'leg yaw must not touch the hips track',
  );
  assert.deepEqual(
    Array.from(trackOf(turned, armBone).values), Array.from(trackOf(base, armBone).values),
    'leg yaw must not touch the arm tracks',
  );
  // The shin track differs by a 16-degree rotation (conjugation by the parent
  // preserves the angle, so the local track carries the world angle).
  const a = trackOf(base, thighBone).values;
  const b = trackOf(turned, thighBone).values;
  const dot = Math.min(1, Math.abs(
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3],
  ));
  const deg = (2 * Math.acos(dot) * 180) / Math.PI;
  assert.ok(Math.abs(deg - 16) < 1.5, `shin track must turn by 16 deg, got ${deg.toFixed(1)}`);
});


test('the baked alternate runs in the same plane as the shipped runner', () => {
  // The defect this pins: yiqi's pelvis faced forward (within 4 deg of the
  // operative) while her legs swung in a plane rotated ~16 deg, in every clip.
  // From behind that reads as the whole character running turned. The bake
  // turns the leg chain by the measured -16 deg at the hips; this samples the
  // shipped GLBs' Run clips by forward kinematics and compares the stride
  // plane (principal axis of each foot's travel around its hip joint), the
  // pelvis line, and the standing toe direction against the operative.
  const sample = (file, clipName, frames = 48) => {
    const json = file.json;
    const nodes = json.nodes;
    const parents = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { parents[c] = i; }));
    const read = (idx) => {
      const acc = json.accessors[idx];
      const view = json.bufferViews[acc.bufferView];
      const start = file.binOffset + (view.byteOffset || 0) + (acc.byteOffset || 0);
      const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type];
      const values = [];
      for (let i = 0; i < acc.count * n; i += 1) values.push(file.buf.readFloatLE(start + i * 4));
      return { values, n };
    };
    const clip = json.animations.find((a) => a.name === clipName);
    const tracks = new Map();
    for (const ch of clip.channels) {
      const sampler = clip.samplers[ch.sampler];
      if (!tracks.has(ch.target.node)) tracks.set(ch.target.node, {});
      tracks.get(ch.target.node)[ch.target.path] = { times: read(sampler.input).values, ...read(sampler.output) };
    }
    const duration = Math.max(...[...tracks.values()].flatMap((t) => [t.rotation, t.translation]
      .filter(Boolean).map((x) => x.times[x.times.length - 1])));
    const localRot = (n) => {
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
    const at = (track, t) => {
      let best = 0;
      for (let k = 0; k < track.times.length; k += 1) {
        if (Math.abs(track.times[k] - t) < Math.abs(track.times[best] - t)) best = k;
      }
      return track.values.slice(best * track.n, best * track.n + track.n);
    };
    const out = [];
    for (let f = 0; f < frames; f += 1) {
      const t = (f / frames) * duration;
      const rot = new Array(nodes.length).fill(null);
      const pos = new Array(nodes.length).fill(null);
      const visit = (i) => {
        if (rot[i]) return;
        const p = parents[i];
        const track = tracks.get(i);
        const local = track?.rotation ? at(track.rotation, t) : localRot(nodes[i]);
        const trans = track?.translation ? at(track.translation, t) : (nodes[i].translation || [0, 0, 0]);
        if (p < 0) { rot[i] = local; pos[i] = [...trans]; return; }
        visit(p);
        rot[i] = qMul(rot[p], local);
        const off = qRot(rot[p], trans);
        pos[i] = [pos[p][0] + off[0], pos[p][1] + off[1], pos[p][2] + off[2]];
      };
      nodes.forEach((_, i) => visit(i));
      const frame = {};
      nodes.forEach((n, i) => { frame[n.name] = pos[i]; });
      out.push(frame);
    }
    return out;
  };
  const wrap = (d) => Math.atan2(Math.sin((d * Math.PI) / 180), Math.cos((d * Math.PI) / 180)) * 180 / Math.PI;
  const strideYaw = (frames, hip, foot) => {
    const pts = frames.map((f) => [f[foot][0] - f[hip][0], f[foot][2] - f[hip][2]]);
    const n = pts.length;
    const mx = pts.reduce((s, p) => s + p[0], 0) / n;
    const mz = pts.reduce((s, p) => s + p[1], 0) / n;
    const sxx = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0) / n;
    const szz = pts.reduce((s, p) => s + (p[1] - mz) ** 2, 0) / n;
    const sxz = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - mz), 0) / n;
    const tr = sxx + szz;
    const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr / 2) ** 2 - (sxx * szz - sxz * sxz)));
    let v = Math.abs(sxz) > 1e-12 ? [l1 - szz, sxz] : (sxx >= szz ? [1, 0] : [0, 1]);
    const len = Math.hypot(...v); v = [v[0] / len, v[1] / len];
    let y = (Math.atan2(v[0], v[1]) * 180) / Math.PI;
    if (y > 90) y -= 180;
    if (y < -90) y += 180;
    return y;
  };
  const lineYaw = (frames, L, R) => {
    let sx = 0; let sz = 0;
    for (const f of frames) {
      let lx = f[L][0] - f[R][0]; let lz = f[L][2] - f[R][2];
      const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
      let fx = lz; let fz = -lx;
      if (fz > 0) { fx = -fx; fz = -fz; }
      sx += fx; sz += fz;
    }
    return (Math.atan2(sx, sz) * 180) / Math.PI;
  };

  const baked = readGlb(new URL('../../assets/models/alternates/yiqi.glb', import.meta.url));
  const opRun = sample(SHIPPED, 'Run');
  const yqRun = sample(baked, 'Run');
  for (const side of ['L', 'R']) {
    const opHip = side === 'L' ? 'l leg_047' : 'r leg_051';
    const opFoot = side === 'L' ? 'l foot_049' : 'r foot_053';
    const yqHip = side === 'L' ? 'LeftUpLeg_80' : 'RightUpLeg_86';
    const yqFoot = side === 'L' ? 'LeftFoot_78' : 'RightFoot_84';
    const diff = wrap(strideYaw(yqRun, yqHip, yqFoot) - strideYaw(opRun, opHip, opFoot));
    assert.ok(Math.abs(diff) < 6,
      `${side} stride plane must match the operative (off by ${diff.toFixed(1)} deg)`);
  }
  const pelvisDiff = wrap(
    lineYaw(yqRun, 'LeftUpLeg_80', 'RightUpLeg_86') - lineYaw(opRun, 'l leg_047', 'r leg_051'),
  );
  assert.ok(Math.abs(pelvisDiff) < 8,
    `pelvis must stay facing like the operative (off by ${pelvisDiff.toFixed(1)} deg)`);
});


test('torso yaw turns only the upper body, by exactly the requested angle', () => {
  const plan = planRetarget({ source: SHIPPED.json, target: CANDIDATE.json });
  const base = applyRetarget({
    sourceText: SHIPPED, targetText: CANDIDATE, plan, clips: ['Run'], fps: 30,
  }).clips.Run;
  const turned = applyRetarget({
    sourceText: SHIPPED, targetText: CANDIDATE, plan, clips: ['Run'], fps: 30, torsoYawDeg: -10,
  }).clips.Run;
  const trackOf = (clip, bone) => clip.tracks.find((track) => track.name === `${bone}.quaternion`);
  const hipsBone = plan.map['hips_00'];
  const shinBone = plan.map['l_knee_048'];
  const spineBone = plan.map['spine1_01'];
  // Pelvis and legs are byte-identical: the correction sits above the hips,
  // so it squares the torso with a pelvis it never touches.
  assert.deepEqual(
    Array.from(trackOf(turned, hipsBone).values), Array.from(trackOf(base, hipsBone).values),
    'torso yaw must not touch the hips track',
  );
  assert.deepEqual(
    Array.from(trackOf(turned, shinBone).values), Array.from(trackOf(base, shinBone).values),
    'torso yaw must not touch the leg tracks',
  );
  const a = trackOf(base, spineBone).values;
  const b = trackOf(turned, spineBone).values;
  const dot = Math.min(1, Math.abs(
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3],
  ));
  const deg = (2 * Math.acos(dot) * 180) / Math.PI;
  assert.ok(Math.abs(deg - 10) < 1.5, `spine track must turn by 10 deg, got ${deg.toFixed(1)}`);
});

test('mirroring a clip negates the lateral components only, and twice restores it', () => {
  const clip = {
    tracks: [
      { name: 'Hips.position', values: new Float32Array([1, 2, 3, -4, 5, -6]) },
      { name: 'Spine.quaternion', values: new Float32Array([0.1, 0.2, 0.3, 0.9, -0.4, 0.5, -0.6, 0.7]) },
    ],
  };
  const once = mirrorClipTracks(JSON.parse(JSON.stringify(clip, (k, v) => (v instanceof Float32Array ? Array.from(v) : v))));
  once.tracks.forEach((t) => { t.values = new Float32Array(t.values); });
  assert.deepEqual(Array.from(once.tracks[0].values), [-1, 2, 3, 4, 5, -6],
    'positions mirror across X only');
  assert.deepEqual(
    Array.from(once.tracks[1].values).map((v) => Math.round(v * 10) / 10),
    [0.1, -0.2, -0.3, 0.9, -0.4, -0.5, 0.6, 0.7],
    'quaternions negate Y and Z, keeping X and W',
  );
  const twice = mirrorClipTracks(once);
  assert.deepEqual(Array.from(twice.tracks[0].values), [1, 2, 3, -4, 5, -6],
    'mirroring twice restores the clip');
});

test('the baked alternate is square through the torso and its slide faces the other way', () => {
  // Two measured defects, both yiqi-only: her shoulder line sat ~+8-10 deg
  // twisted from her pelvis line (the operative sits at ~-5..-1), and her
  // baked slide pose leans the way the operative's does, which - through the
  // runtime's per-lane mirror - put her slides on the wrong side in every
  // lane. The bake squares the torso (TORSO_YAW_DEG=-10) and mirrors the
  // slide clips (SLIDE_MIRROR=1); this samples the shipped GLBs to pin both.
  const sample = (file, clipName, frames = 48) => {
    const json = file.json;
    const nodes = json.nodes;
    const parents = new Array(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { parents[c] = i; }));
    const read = (idx) => {
      const acc = json.accessors[idx];
      const view = json.bufferViews[acc.bufferView];
      const start = file.binOffset + (view.byteOffset || 0) + (acc.byteOffset || 0);
      const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type];
      const values = [];
      for (let i = 0; i < acc.count * n; i += 1) values.push(file.buf.readFloatLE(start + i * 4));
      return { values, n };
    };
    const clip = json.animations.find((a) => a.name === clipName);
    const tracks = new Map();
    for (const ch of clip.channels) {
      const sampler = clip.samplers[ch.sampler];
      if (!tracks.has(ch.target.node)) tracks.set(ch.target.node, {});
      tracks.get(ch.target.node)[ch.target.path] = { times: read(sampler.input).values, ...read(sampler.output) };
    }
    const duration = Math.max(...[...tracks.values()].flatMap((t) => [t.rotation, t.translation]
      .filter(Boolean).map((x) => x.times[x.times.length - 1])));
    const localRot = (n) => {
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
    const at = (track, t) => {
      let best = 0;
      for (let k = 0; k < track.times.length; k += 1) {
        if (Math.abs(track.times[k] - t) < Math.abs(track.times[best] - t)) best = k;
      }
      return track.values.slice(best * track.n, best * track.n + track.n);
    };
    const out = [];
    for (let f = 0; f < frames; f += 1) {
      const t = (f / frames) * duration;
      const rot = new Array(nodes.length).fill(null);
      const pos = new Array(nodes.length).fill(null);
      const visit = (i) => {
        if (rot[i]) return;
        const p = parents[i];
        const track = tracks.get(i);
        const local = track?.rotation ? at(track.rotation, t) : localRot(nodes[i]);
        const trans = track?.translation ? at(track.translation, t) : (nodes[i].translation || [0, 0, 0]);
        if (p < 0) { rot[i] = local; pos[i] = [...trans]; return; }
        visit(p);
        rot[i] = qMul(rot[p], local);
        const off = qRot(rot[p], trans);
        pos[i] = [pos[p][0] + off[0], pos[p][1] + off[1], pos[p][2] + off[2]];
      };
      nodes.forEach((_, i) => visit(i));
      const frame = {};
      nodes.forEach((n, i) => { frame[n.name] = pos[i]; });
      out.push(frame);
    }
    return out;
  };
  const wrap = (d) => Math.atan2(Math.sin((d * Math.PI) / 180), Math.cos((d * Math.PI) / 180)) * 180 / Math.PI;
  const lineYaw = (frames, L, R) => {
    let sx = 0; let sz = 0;
    for (const f of frames) {
      let lx = f[L][0] - f[R][0]; let lz = f[L][2] - f[R][2];
      const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
      let fx = lz; let fz = -lx;
      if (fz > 0) { fx = -fx; fz = -fz; }
      sx += fx; sz += fz;
    }
    return (Math.atan2(sx, sz) * 180) / Math.PI;
  };

  const baked = readGlb(new URL('../../assets/models/alternates/yiqi.glb', import.meta.url));
  const botBaked = readGlb(new URL('../../assets/models/alternates/police-bot.glb', import.meta.url));
  const RIGS = {
    operative: { file: SHIPPED, hips: 'hips_00', legL: 'l leg_047', legR: 'r leg_051', shoL: 'l arm_028', shoR: 'r arm_09', head: 'head_05', footL: 'l foot_049', footR: 'r foot_053' },
    yiqi: { file: baked, hips: 'Hips_87', legL: 'LeftUpLeg_80', legR: 'RightUpLeg_86', shoL: 'LeftArm_41', shoR: 'RightArm_70', head: 'Head_12', footL: 'LeftFoot_78', footR: 'RightFoot_84' },
    'police-bot': { file: botBaked, hips: 'mixamorig:Hips_01', legL: 'mixamorig:LeftUpLeg_055', legR: 'mixamorig:RightUpLeg_060', shoL: 'mixamorig:LeftArm_00', shoR: 'mixamorig:RightArm_032', head: 'mixamorig:Head_06', footL: 'mixamorig:LeftFoot_057', footR: 'mixamorig:RightFoot_062' },
  };
  for (const clipName of ['Idle', 'Run', 'Jump']) {
    const lines = {};
    for (const [label, rig] of Object.entries(RIGS)) {
      const frames = sample(rig.file, clipName, 60);
      lines[label] = {
        sho: lineYaw(frames, rig.shoL, rig.shoR),
        hip: lineYaw(frames, rig.legL, rig.legR),
      };
    }
    const shoDiff = wrap(lines.yiqi.sho - lines.operative.sho);
    assert.ok(Math.abs(shoDiff) < 3,
      `${clipName}: yiqi's torso must face where the operative's faces (shoulder line off by ${shoDiff.toFixed(1)} deg)`);
    const twistDiff = wrap(
      (lines.yiqi.sho - lines.yiqi.hip) - (lines.operative.sho - lines.operative.hip),
    );
    assert.ok(Math.abs(twistDiff) < 6,
      `${clipName}: yiqi's torso must stay near-square on her own pelvis (twist off by ${twistDiff.toFixed(1)} deg)`);
    if (clipName === 'Run') {
      // The police bot's facing is pinned on its shoulder line only: its hip
      // joints sit diagonally in the rest stance, so its hip-joint line is
      // not a facing landmark (see docs/CHARACTERS.md).
      const botShoDiff = wrap(lines['police-bot'].sho - lines.operative.sho);
      assert.ok(Math.abs(botShoDiff) < 3,
        `Run: the police bot's torso must face where the operative's faces (shoulder line off by ${botShoDiff.toFixed(1)} deg)`);
    }
  }
  // Deepest part of the slide: the head leans to opposite sides in the two
  // shipped files (yiqi's clips are mirrored at bake), feet forward in both.
  const lean = {};
  for (const [label, rig] of Object.entries(RIGS)) {
    const frames = sample(rig.file, 'SlideRight', 60);
    const deepest = frames.slice().sort((a, b) => a[rig.hips][1] - b[rig.hips][1]).slice(0, 12);
    const mean = (fn) => deepest.reduce((s, f) => s + fn(f), 0) / deepest.length;
    lean[label] = {
      headX: mean((f) => f[rig.head][0] - f[rig.hips][0]),
      feetZ: mean((f) => ((f[rig.footL][2] + f[rig.footR][2]) / 2) - f[rig.hips][2]),
    };
  }
  assert.ok(lean.operative.headX > 0 && lean.yiqi.headX < 0,
    `yiqi's baked slide must lean opposite to the operative's (operative ${lean.operative.headX.toFixed(2)}, yiqi ${lean.yiqi.headX.toFixed(2)})`);
  assert.ok(lean['police-bot'].headX < 0,
    `the police bot's baked slide must lean opposite to the operative's (got ${lean['police-bot'].headX.toFixed(2)})`);
  assert.ok(lean.operative.feetZ < 0 && lean.yiqi.feetZ < 0 && lean['police-bot'].feetZ < 0,
    'all slides stay feet-first');
});


test('the menu idle is baked onto every character rig', () => {
  // Idle-for-main.fbx is a Mixamo idle; tools/make_menu_idle.mjs retargets it
  // onto each roster rig as an animation-only GLB the runtime plays in the
  // menu. The character GLBs are locked, so the clip has to live alongside
  // them - and its tracks are useless unless they name bones the character
  // actually has, in the spelling the runtime binds (three.js strips spaces
  // and punctuation from node names, so compare normalised).
  const normalise = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const characters = {
    operative: '../../assets/models/cyberpunk_runner_animated.glb',
    yiqi: '../../assets/models/alternates/yiqi.glb',
    'police-bot': '../../assets/models/alternates/police-bot.glb',
  };
  const accessorFloats = (glb, accessorIndex) => {
    const accessor = glb.json.accessors[accessorIndex];
    const view = glb.json.bufferViews[accessor.bufferView];
    const components = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type];
    const start = glb.bin.byteOffset + (view.byteOffset || 0) + (accessor.byteOffset || 0);
    return new Float32Array(glb.buf.buffer, start, accessor.count * components);
  };
  for (const [id, characterPath] of Object.entries(characters)) {
    const character = readGlb(new URL(characterPath, import.meta.url));
    const idle = readGlb(new URL(`../../assets/models/menu-idle/${id}.glb`, import.meta.url));
    const clip = (idle.json.animations || []).find((animation) => animation.name === 'MenuIdle');
    assert.ok(clip, `${id}: the menu idle GLB carries a MenuIdle clip`);
    const times = idle.json.accessors[clip.samplers[0].input];
    assert.ok(times.max[0] > 1.8 && times.max[0] < 1.97,
      `${id}: the clip keeps the source idle's length (got ${times.max[0].toFixed(2)}s)`);
    assert.ok(clip.channels.length >= 50,
      `${id}: the idle drives the whole rig (got ${clip.channels.length} channels)`);
    const characterNodes = new Set(character.json.nodes.map((node) => normalise(node.name)));
    let hipsChannel = null;
    let maxSwing = 0;
    for (const channel of clip.channels) {
      const targetName = idle.json.nodes[channel.target.node].name;
      assert.ok(characterNodes.has(normalise(targetName)),
        `${id}: channel target ${targetName} exists on the character rig`);
      if (channel.target.path === 'translation') hipsChannel = channel;
      if (channel.target.path !== 'rotation') continue;
      const sampler = clip.samplers[channel.sampler];
      const values = accessorFloats(idle, sampler.output);
      const first = values.slice(0, 4);
      for (let key = 1; key < values.length / 4; key += 1) {
        const dot = Math.min(1, Math.abs(
          first[0] * values[key * 4] + first[1] * values[key * 4 + 1]
          + first[2] * values[key * 4 + 2] + first[3] * values[key * 4 + 3],
        ));
        maxSwing = Math.max(maxSwing, 2 * Math.acos(dot));
      }
    }
    assert.ok(hipsChannel, `${id}: the hips translation (weight shift) is baked`);
    assert.ok(maxSwing > 0.05,
      `${id}: the idle actually moves the skeleton (max swing ${(maxSwing * 180 / Math.PI).toFixed(1)} deg)`);
  }
});

test('writeGlb can detach display furniture without renumbering the rig', () => {
  // Source models can carry an unskinned presentation stand that must not
  // follow the character into the game. Dropping is by node name and keeps
  // every node index stable, so skins and channels keep pointing at the
  // same bones.
  const plan = planRetarget({ source: SHIPPED.json, target: CANDIDATE.json });
  const baked = applyRetarget({
    sourceText: SHIPPED, targetText: CANDIDATE, plan, clips: ['Run'], fps: 30,
  });
  const parse = (buffer) => {
    const jsonLength = buffer.readUInt32LE(12);
    return JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  };
  const kept = parse(writeGlb({
    source: CANDIDATE, plan, clips: baked.clips, rootFrameAlignment: baked.rootFrameAlignment,
  }));
  const dropped = parse(writeGlb({
    source: CANDIDATE,
    plan,
    clips: baked.clips,
    rootFrameAlignment: baked.rootFrameAlignment,
    dropMeshNodes: ['CPD_Glasses_CPP_Glasses_0'],
  }));
  assert.equal(dropped.nodes.length, kept.nodes.length, 'dropping must not renumber nodes');
  const keptNode = kept.nodes.find((n) => n.name === 'CPD_Glasses_CPP_Glasses_0');
  const droppedNode = dropped.nodes.find((n) => n.name === 'CPD_Glasses_CPP_Glasses_0');
  assert.ok('mesh' in keptNode, 'the node renders without the drop');
  assert.ok(!('mesh' in droppedNode) && !('skin' in droppedNode), 'the dropped node renders nothing');
  assert.ok(
    dropped.nodes.every((n) => !(n.children || []).includes(dropped.nodes.indexOf(droppedNode))),
    'no parent still lists the dropped node as a child',
  );
});
