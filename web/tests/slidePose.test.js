import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Runner } from '../src/scene.js';
import { CHARACTERS } from '../src/characters.js';

async function loadRig(entry) {
  const bytes = await readFile(new URL(`../../${entry.model}`, import.meta.url));
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString());
  // Keep the real geometry, bind poses and animations. Textures are irrelevant
  // to a skeletal test and require browser image decoding, so omit only maps.
  json.materials = json.materials.map(material => ({ name: material.name }));
  delete json.images; delete json.textures; delete json.samplers;
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(text.length / 4) * 4, 32);
  text.copy(padded);
  const tail = bytes.subarray(20 + length);
  const data = Buffer.alloc(20 + padded.length + tail.length);
  data.writeUInt32LE(0x46546c67, 0); data.writeUInt32LE(2, 4); data.writeUInt32LE(data.length, 8);
  data.writeUInt32LE(padded.length, 12); data.writeUInt32LE(0x4e4f534a, 16);
  padded.copy(data, 20); tail.copy(data, 20 + padded.length);
  const asset = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
  asset.authoredAnimation = true;
  asset.alternate = entry.id !== 'operative';
  asset.runnerAssetName = entry.model.split('/').pop();
  return asset;
}

function sample(runner) {
  runner.model.updateWorldMatrix(true, true);
  const hips = runner.importedHipsBone.getWorldPosition(new THREE.Vector3());
  const head = runner.importedHeadBone.getWorldPosition(new THREE.Vector3()).sub(hips);
  const feet = runner.importedFootBones.map(bone => bone.getWorldPosition(new THREE.Vector3()));
  const lengths = new Map();
  runner.model.traverse(bone => {
    if (bone.isBone && bone.parent.isBone && bone !== runner.importedHipsBone) lengths.set(bone.name,
      bone.getWorldPosition(new THREE.Vector3()).distanceTo(bone.parent.getWorldPosition(new THREE.Vector3())));
  });
  return { head, feet: feet[0].add(feet[1]).multiplyScalar(0.5).sub(hips), lengths };
}

function slide(runner, mirror, lane) {
  runner.reset(); runner.setMenuPresentation(false); runner.menuYaw = 0;
  runner.visual.rotation.set(0, 0, 0);
  runner.enabled = true; runner.lane = lane; runner.group.position.x = (lane - 1) * 2.8;
  runner.mirrorSide = lane === 2 ? 1 : -1; // Centre case inherits the left.
  runner.slideMirror = runner.mirrorSide;
  runner.slidePoseMirror = mirror;
  runner.slide(); runner.tick(0.55, 18, 0.55, 0);
  return sample(runner);
}

for (const entry of CHARACTERS) {
  test(`${entry.id}: slide correction reverses only the requested skeletal pose`, async () => {
    const runner = new Runner(new THREE.Group(), await loadRig(entry));
    for (const lane of [2, 0, 1]) {
      const original = slide(runner, 1, lane);
      const corrected = slide(runner, entry.slide_pose_mirror, lane);
      if (entry.id === 'yiqi') assert.ok(original.head.distanceTo(corrected.head) < 1e-5, 'Yiqi stays unchanged');
      else {
        assert.ok(original.head.x * corrected.head.x < 0, `head lean reverses: ${original.head.x} -> ${corrected.head.x}`);
        for (const [bone, length] of original.lengths) {
          assert.ok(Math.abs(length - corrected.lengths.get(bone)) < 1e-4, `${bone} keeps its own limb length`);
        }
      }
      assert.ok(corrected.feet.z < -0.35, `feet still lead down the course: ${corrected.feet.z}`);
      assert.ok(Math.abs(corrected.feet.x) < Math.abs(corrected.feet.z), 'the slide points down the course');
      assert.ok(corrected.head.z > corrected.feet.z, 'the upper body stays behind the leading feet');
      const side = lane === 2 ? 1 : -1;
      assert.equal(runner.slideMirror, side, 'the lane presentation never flips for the correction');
      assert.equal(runner.mirrorSide, side);
      runner.tick(1.2, 18, 1.75, 0);
      assert.equal(runner.animationName, 'Run');
      assert.equal(runner.slidePoseReflection.source, null, 'a finished slide restores its unmodified source pose');
      assert.equal(runner.slideMirror, side, 'returning to run does not unwind through a model flip');
    }
  });
}
