#!/usr/bin/env node
/**
 * Bake the menu idle.
 *
 * `Idle-for-main.fbx` is a Mixamo idle (a `mixamorig` rig with the clip named
 * `mixamo.com`): a skinned source character plus one roughly two-second loop.
 * The game needs that motion on three different skeletons - the operative's
 * custom CPD rig and the two baked alternates - and two of those GLBs are
 * locked by SHA-256 pin, so the idle cannot be baked into the character files
 * themselves. Instead this tool emits one small animation-only GLB per
 * character (`assets/models/menu-idle/<id>.glb`) holding a single `MenuIdle`
 * clip whose tracks name that character's own bones. The runtime loads the
 * clip alongside the character and plays it only while the menu is up
 * (see `loadMenuIdleClip` / the menu presentation in web/src/scene.js).
 *
 * The retarget is the same rest-delta solve the alternate-character bake uses
 * (tools/lib/retarget-core.mjs), reimplemented on three.js objects because the
 * source here is an FBX rather than a GLB:
 *
 *   - each mapped bone's world rotation is `delta * alignment * restWorld`,
 *     where delta is how far the source bone has turned from its own rest;
 *   - limb bones (arms, forearms, thighs, shins, feet) first get a shortest-arc
 *     alignment carrying the target's rest limb direction onto the source's, so
 *     a differently-posed rest skeleton does not leak its A-pose into the clip;
 *   - the hips translation is carried as world travel scaled by the ratio of
 *     body heights, so the idle's weight shift survives on any rig size.
 *
 * Usage:
 *   node tools/make_menu_idle.mjs [path/to/Idle-for-main.fbx]
 *
 * The FBX defaults to the Google Drive download location and stays out of git;
 * the baked GLBs are the shipped artefacts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// three.js loaders/exporters expect a browser-ish global scope under Node.
globalThis.self = globalThis;
globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend?.();
      this.onload?.();
    });
  }

  readAsDataURL(blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
      this.onloadend?.();
      this.onload?.();
    });
  }
};

const THREE = await import('../web/node_modules/three/build/three.module.js');
const { FBXLoader } = await import('../web/node_modules/three/examples/jsm/loaders/FBXLoader.js');
const { GLTFLoader } = await import('../web/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
const { GLTFExporter } = await import('../web/node_modules/three/examples/jsm/exporters/GLTFExporter.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FPS = 30;

/** Characters receiving a menu idle: their shipped GLB and the output clip file. */
const TARGETS = [
  { id: 'operative', glb: 'assets/models/cyberpunk_runner_animated.glb' },
  { id: 'yiqi', glb: 'assets/models/alternates/yiqi.glb' },
  { id: 'police-bot', glb: 'assets/models/alternates/police-bot.glb' },
];

/**
 * Limb roles whose rest direction is unambiguous on both rigs, so the
 * shortest-arc rest alignment is meaningful. Everything else (spine, neck,
 * head, hands, fingers) inherits its parent chain's correction, mirroring
 * ALIGNED_ROLES in tools/lib/retarget-core.mjs.
 */
const ALIGNED_KEYS = new Set([
  'leftarm', 'leftforearm', 'rightarm', 'rightforearm',
  'leftupleg', 'leftleg', 'leftfoot', 'rightupleg', 'rightleg', 'rightfoot',
]);

/**
 * Reduce a bone name from any of the four rigs in play (Mixamo FBX, yiqi,
 * police bot, operative) to the shared Mixamo-style key: `hips`, `spine2`,
 * `leftforearm`, `righthandthumb1`, ...
 */
function boneKey(rawName) {
  // Every baked rig suffixes a node index (`Hips_87`, `mixamorigLeftArm_00`);
  // dropping it first keeps finger digits (`Thumb1`) intact.
  const base = String(rawName || '').replace(/_\d+$/, '');
  // The operative's rig uses compact `l_arm_028`-style names instead.
  const operative = base.match(/^([lr])_(.+)$/);
  if (operative) {
    const side = operative[1] === 'l' ? 'left' : 'right';
    const part = operative[2].toLowerCase().replace(/[^a-z0-9]/g, '');
    const parts = {
      shoulder: 'shoulder', arm: 'arm', forearm: 'forearm', hand: 'hand',
      leg: 'upleg', knee: 'leg', foot: 'foot', toes: 'toebase', elbow: 'elbow',
    };
    if (parts[part]) return side + parts[part];
    const finger = part.match(/^(thumb|index|middle|ring|pinky)(\d)$/);
    if (finger) return `${side}hand${finger[1]}${finger[2]}`;
    return side + part;
  }
  // The operative's spine chain is numbered one higher than Mixamo's.
  if (base === 'spine1') return 'spine';
  if (base === 'spine2') return 'spine1';
  if (base === 'spine3') return 'spine2';
  return base.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^mixamorig/, '');
}

async function parseGlb(relativePath) {
  const data = fs.readFileSync(path.join(ROOT, relativePath));
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(buffer, '', resolve, reject));
}

function collectBones(root) {
  const bones = [];
  root.traverse((node) => { if (node.isBone) bones.push(node); });
  return bones;
}

function restPose(root) {
  root.updateMatrixWorld(true);
  const pose = new Map();
  root.traverse((node) => {
    pose.set(node, {
      local: node.quaternion.clone(),
      world: node.getWorldQuaternion(new THREE.Quaternion()),
      position: node.getWorldPosition(new THREE.Vector3()),
    });
  });
  return pose;
}

function rigHeight(rest, bones) {
  const ys = bones.map((bone) => rest.get(bone).position.y);
  return Math.max(...ys) - Math.min(...ys) || 1;
}

/** The next bone along each aligned limb, by shared role key. */
const SUCCESSOR_PART = {
  arm: 'forearm', forearm: 'hand', upleg: 'leg', leg: 'foot', foot: 'toebase',
};

function successorKey(key) {
  const side = key.startsWith('left') ? 'left' : 'right';
  const part = SUCCESSOR_PART[key.slice(side.length)];
  return part ? side + part : null;
}

/**
 * Shortest-arc alignment from the target bone's rest limb direction onto
 * the source's. The limb direction must come from the successor bone
 * (arm -> forearm, upleg -> leg, ...), looked up by role: picking the
 * first bone child instead is rig-dependent - on the Mixamo source the
 * first child of an arm bone sits at the same origin (zero-length
 * direction, alignment silently identity), and on the RPM rig the
 * first child points down the arm's twist axis. With identity
 * alignment the retarget degenerated to rest-pose locals, which is
 * why the baked idles held both human rigs in their T bind pose and
 * only the robot (same rig family as the source, arms already down
 * at rest) looked right.
 */
function restAlignment(sourceNext, targetNext, sourceBone, targetBone, sourceRest, targetRest, frameQuat) {
  if (!sourceNext || !targetNext) return new THREE.Quaternion();
  const sourceDir = sourceRest.get(sourceNext).position.clone()
    .sub(sourceRest.get(sourceBone).position).applyQuaternion(frameQuat);
  const targetDir = targetRest.get(targetNext).position.clone()
    .sub(targetRest.get(targetBone).position);
  if (sourceDir.lengthSq() < 1e-10 || targetDir.lengthSq() < 1e-10) return new THREE.Quaternion();
  return new THREE.Quaternion().setFromUnitVectors(targetDir.normalize(), sourceDir.normalize());
}

function bakeMenuIdle({ sourceObject, sourceClip, target }) {
  const scene = target.scene;
  // The source "rest" the deltas are measured from must be the
  // clip's own first frame (its stance), captured explicitly.
  // Reading the FBX's current pose instead is order-dependent: the
  // first target baked saw the bind T-pose, so it received the
  // whole T-pose-to-stance swing (a 38-degree spine yaw) on top of
  // its already stance-like rest and came out twisted, while later
  // targets inherited the stance the previous mixer had left
  // behind and baked clean.
  const mixer = new THREE.AnimationMixer(sourceObject);
  const action = mixer.clipAction(sourceClip);
  action.play();
  mixer.setTime(0);
  const sourceRest = restPose(sourceObject);
  const targetRest = restPose(scene);
  const sourceBones = collectBones(sourceObject);
  const targetBones = collectBones(scene);

  const sourceByKey = new Map();
  for (const bone of sourceBones) {
    const key = boneKey(bone.name);
    if (!sourceByKey.has(key)) sourceByKey.set(key, bone);
  }
  const targetByKey = new Map();
  for (const bone of targetBones) {
    const key = boneKey(bone.name);
    if (!targetByKey.has(key)) targetByKey.set(key, bone);
  }
  // Limb directions must be matched in the TARGET's body frame, not in
  // raw world space: the source FBX faces +Z with its pelvis already
  // turned ~43 degrees in its stance, while the target rigs face -Z.
  // Matching world directions verbatim therefore rotated every
  // forward-pointing limb - the feet above all - by the facing
  // difference (~130 degrees: toes ended up pointing backwards under a
  // frontal pelvis). Downward-pointing limbs (arms, thighs) hid the
  // error, which is why only the stance read as twisted. Rotate the
  // source directions by the facing difference so a limb that points
  // forward-down from the source's pelvis points forward-down from the
  // target's.
  const facingYaw = (rest, byKey) => {
    const hips = byKey.get('hips');
    const chest = byKey.get('spine2');
    const left = byKey.get('leftupleg');
    const right = byKey.get('rightupleg');
    if (!hips || !chest || !left || !right) return 0;
    const up = rest.get(chest).position.clone().sub(rest.get(hips).position).normalize();
    const rightVec = rest.get(left).position.clone().sub(rest.get(right).position).normalize();
    const fwd = new THREE.Vector3().crossVectors(rightVec, up).normalize();
    return Math.atan2(fwd.x, fwd.z);
  };
  const frameQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    facingYaw(targetRest, targetByKey) - facingYaw(sourceRest, sourceByKey));
  const mapping = new Map(); // target bone -> { source, alignment }
  for (const bone of targetBones) {
    const key = boneKey(bone.name);
    const source = sourceByKey.get(key);
    if (!source) continue;
    const next = successorKey(key);
    mapping.set(bone, {
      source,
      key,
      alignment: ALIGNED_KEYS.has(key)
        ? restAlignment(
          next ? sourceByKey.get(next) : null,
          next ? targetByKey.get(next) : null,
          source, bone, sourceRest, targetRest, frameQuat)
        : new THREE.Quaternion(),
    });
  }

  const sourceHips = sourceByKey.get('hips');
  const targetHipsEntry = [...mapping.entries()].find(([, entry]) => entry.key === 'hips');
  const heightScale = rigHeight(targetRest, targetBones) / rigHeight(sourceRest, sourceBones);

  const duration = sourceClip.duration;
  const frameCount = Math.max(2, Math.round(duration * FPS));
  const times = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame += 1) times[frame] = frame / FPS;

  const values = new Map(); // target bone -> Float32Array(frameCount * 4)
  for (const bone of mapping.keys()) values.set(bone, new Float32Array(frameCount * 4));
  const hipsValues = targetHipsEntry ? new Float32Array(frameCount * 3) : null;

  // Nodes in traversal order, so every parent is solved before its children.
  const ordered = [];
  scene.traverse((node) => ordered.push(node));

  const identity = new THREE.Quaternion();
  const delta = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const parentInverse = new THREE.Quaternion();
  let firstHipsPosition = null;

  for (let frame = 0; frame < frameCount; frame += 1) {
    mixer.setTime(times[frame]);
    sourceObject.updateMatrixWorld(true);

    const solved = new Map([[scene, identity.clone()]]);
    for (const node of ordered) {
      const parentWorld = solved.get(node.parent) || identity;
      const entry = mapping.get(node);
      let nodeWorld;
      if (entry) {
        const sourceWorld = entry.source.getWorldQuaternion(new THREE.Quaternion());
        delta.copy(sourceWorld).multiply(sourceRest.get(entry.source).world.clone().invert());
        nodeWorld = delta.clone().multiply(entry.alignment).multiply(targetRest.get(node).world);
      } else {
        nodeWorld = parentWorld.clone().multiply(targetRest.get(node).local);
      }
      solved.set(node, nodeWorld);
      if (!entry) continue;
      parentInverse.copy(parentWorld).invert();
      const local = parentInverse.multiply(nodeWorld);
      values.get(node).set([local.x, local.y, local.z, local.w], frame * 4);
    }

    if (targetHipsEntry && hipsValues) {
      const [hipsBone] = targetHipsEntry;
      const hipsWorldPosition = sourceHips.getWorldPosition(new THREE.Vector3());
      if (!firstHipsPosition) firstHipsPosition = hipsWorldPosition.clone();
      const travel = hipsWorldPosition.sub(firstHipsPosition).multiplyScalar(heightScale)
        .applyQuaternion(frameQuat);
      const parentWorld = solved.get(hipsBone.parent) || identity;
      const localTravel = travel.applyQuaternion(parentWorld.clone().invert());
      // The track needs the bone's local rest translation, which is simply
      // its authored position.
      const restLocal = hipsBone.position;
      hipsValues.set([
        restLocal.x + localTravel.x,
        restLocal.y + localTravel.y,
        restLocal.z + localTravel.z,
      ], frame * 3);
    }
  }

  const tracks = [];
  let maxRotation = 0;
  for (const [bone, boneValues] of values) {
    const first = new THREE.Quaternion().fromArray(boneValues, 0);
    const current = new THREE.Quaternion();
    for (let frame = 0; frame < frameCount; frame += 1) {
      current.fromArray(boneValues, frame * 4);
      maxRotation = Math.max(maxRotation, first.angleTo(current));
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, boneValues));
  }
  if (targetHipsEntry && hipsValues) {
    const [hipsBone] = targetHipsEntry;
    tracks.push(new THREE.VectorKeyframeTrack(`${hipsBone.name}.position`, times, hipsValues));
  }
  const clip = new THREE.AnimationClip('MenuIdle', duration, tracks);
  return { clip, mapped: mapping.size, maxRotationDeg: THREE.MathUtils.radToDeg(maxRotation) };
}

/** Clone the node hierarchy without meshes, keeping rest transforms for the exporter. */
function bareHierarchy(node) {
  const copy = node.isBone ? new THREE.Bone() : new THREE.Object3D();
  copy.name = node.name;
  copy.position.copy(node.position);
  copy.quaternion.copy(node.quaternion);
  copy.scale.copy(node.scale);
  for (const child of node.children) {
    if (child.isMesh) continue;
    copy.add(bareHierarchy(child));
  }
  return copy;
}

async function exportClip(target, clip) {
  const exportScene = new THREE.Scene();
  for (const child of target.scene.children) exportScene.add(bareHierarchy(child));
  const exporter = new GLTFExporter();
  const buffer = await exporter.parseAsync(exportScene, { binary: true, animations: [clip] });
  return Buffer.from(buffer);
}

async function main() {
  const fbxPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(ROOT, 'google_drive/Idle-for-main.fbx');
  const fbx = fs.readFileSync(fbxPath);
  const sourceObject = new FBXLoader().parse(
    fbx.buffer.slice(fbx.byteOffset, fbx.byteOffset + fbx.byteLength), '',
  );
  const sourceClip = sourceObject.animations.find((clip) => clip.tracks.length);
  if (!sourceClip) throw new Error('Idle-for-main.fbx carries no animation tracks');
  console.log(`source: ${sourceClip.name} clip, ${sourceClip.duration.toFixed(2)}s, ${sourceClip.tracks.length} tracks`);

  const outDir = path.join(ROOT, 'assets/models/menu-idle');
  fs.mkdirSync(outDir, { recursive: true });
  for (const entry of TARGETS) {
    const target = await parseGlb(entry.glb);
    const { clip, mapped, maxRotationDeg } = bakeMenuIdle({ sourceObject, sourceClip, target });
    const buffer = await exportClip(target, clip);
    const outPath = path.join(outDir, `${entry.id}.glb`);
    fs.writeFileSync(outPath, buffer);
    console.log(`${entry.id}: ${mapped} bones mapped, max bone swing ${maxRotationDeg.toFixed(1)}deg, `
      + `${(buffer.length / 1024).toFixed(1)} KiB -> ${path.relative(ROOT, outPath)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
