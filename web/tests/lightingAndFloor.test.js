import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CharacterLightingPass, DigitalWorld, Runner } from '../src/scene.js';
import { CHARACTER_LIGHTING } from '../src/characters.js';
import { EntityKind, hasPassedCamera, stepVertical, supportHeightAt } from '../src/gameLogic.js';

test('world lights exclude the character layer and personal lights exclude the world', () => {
  assert.equal(CHARACTER_LIGHTING.world_layer_mask & CHARACTER_LIGHTING.layer_mask, 0);
  const scene = new THREE.Scene();
  DigitalWorld.prototype.setupLighting.call({ scene });
  const worldLights = scene.children.filter(node => node.isLight);
  assert.equal(worldLights.length, 3);
  for (const light of worldLights) assert.equal(light.layers.mask, CHARACTER_LIGHTING.world_layer_mask);
  const runner = new Runner(scene);
  for (const light of runner.group.children.filter(node => node.isLight)) {
    assert.equal(light.layers.mask, CHARACTER_LIGHTING.layer_mask);
  }
});

test('the complete neon rig follows left, centre-after-left and right presentation', () => {
  const runner = new Runner(new THREE.Group());
  runner.authoredAnimation = true;
  runner.enabled = true;
  runner.setMenuPresentation(false);
  for (let frame = 0; frame < 180; frame += 1) runner.tick(1 / 60, 18, frame / 60, 0);
  const normal = new THREE.Vector3(0.5, 0.3, 0.8).normalize();
  const point = new THREE.Vector3(0, 1.2, 0);
  let reference;
  for (const [lane, mirror] of [[2, 1], [0, -1], [1, -1], [2, 1]]) {
    runner.lane = lane;
    for (let frame = 0; frame < 90; frame += 1) {
      runner.tick(1 / 60, 18, frame / 60, 0);
      assert.equal(runner.visual.scale.x, mirror, 'the runner stays full width throughout the lane change');
    }
    assert.equal(runner.slideMirror, mirror);
    const surface = point.clone().applyMatrix4(runner.visual.matrix);
    const outward = normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(runner.visual.matrix)).normalize();
    const illumination = runner.characterLights.map(({ light }) => {
      assert.equal(light.layers.mask, CHARACTER_LIGHTING.layer_mask);
      const direction = light.isDirectionalLight
        ? light.position.clone().sub(light.target.position)
        : light.position.clone().sub(surface);
      return outward.dot(direction.normalize());
    });
    reference ??= illumination;
    illumination.forEach((value, index) => assert.ok(Math.abs(value - reference[index]) < 1e-5,
      `${runner.characterLights[index].light.name} keeps its surface-relative direction in lane ${lane}`));
  }
});

test('each sector batches all road boxes separately from its city', () => {
  const world = Object.create(DigitalWorld.prototype);
  world.random = () => 0.7;
  world.mats = Object.fromEntries(['floor', 'dark', 'building', 'edge', 'dim', 'window']
    .map(key => [key, new THREE.MeshBasicMaterial()]));
  const chunk = world.createChunk(0);
  const { track } = chunk.userData;
  assert.equal(track.children.length, 4);
  assert.ok(track.children.every(mesh => mesh.isInstancedMesh));
  assert.equal(track.children.reduce((sum, mesh) => sum + mesh.count, 0), 31);
  assert.equal(chunk.children.filter(node => node.isInstancedMesh).length, 3);
  world.chunks = [chunk];
  world.setForwardLimit(0);
  assert.equal(track.visible, false);
  assert.ok(chunk.children.filter(node => node !== track).every(node => node.visible));
});

test('a body below the solid causeway recovers instead of falling forever', () => {
  for (const y of [-0.03, -0.3, -2]) {
    let body = { y, verticalVelocity: -12, grounded: false };
    for (let frame = 0; frame < 120; frame += 1) {
      const next = stepVertical(body, 1 / 60, 0);
      body = { y: next.y, verticalVelocity: next.verticalVelocity, grounded: next.grounded };
      assert.equal(body.y, 0);
      assert.equal(body.grounded, true);
    }
  }
  assert.ok(stepVertical({ y: -0.3, verticalVelocity: -12, grounded: false }, 1 / 60, -Infinity).y < -0.3,
    'explicit missing support still behaves as a fall');
});

test('the menu keeps its front fill as the character faces the camera', () => {
  const runner = new Runner(new THREE.Group());
  runner.menuYaw = Math.PI;
  runner.visual.rotation.y = Math.PI;
  runner.updateCharacterLighting();
  const warm = runner.characterLights.find(({light}) => light.name === 'Character warm').light;
  assert.ok(warm.position.distanceTo(new THREE.Vector3(...CHARACTER_LIGHTING.warm.position)) < 1e-6);
});

test('world and character lighting render into the same depth target before bloom', () => {
  const scene = new THREE.Scene();
  const background = new THREE.Color('navy');
  scene.background = background;
  const camera = new THREE.PerspectiveCamera();
  camera.layers.enable(1);
  const target = {};
  const calls = [];
  const renderer = {
    autoClear:true, autoClearColor:true, autoClearDepth:true, autoClearStencil:true,
    setRenderTarget(value) {assert.equal(value,target);},
    clear(color,depth) {calls.push({clear:true,color,depth});},
    render(value,cam) {calls.push({mask:cam.layers.mask,background:value.background,autoClear:this.autoClear});},
  };
  new CharacterLightingPass(scene,camera).render(renderer,null,target,0,false);
  assert.deepEqual(calls,[{clear:true,color:true,depth:true},
    {mask:1,background,autoClear:false},{mask:2,background:null,autoClear:false}]);
  assert.equal(camera.layers.mask,3);
  assert.equal(scene.background,background);
  assert.equal(renderer.autoClear,true);
});

test('long terrain stays alive until its trailing edge passes the camera', () => {
  const runway = { kind: EntityKind.RUNWAY, lane: 1, z: 15, y: 2.2, length: 30 };
  assert.equal(hasPassedCamera(runway), false);
  assert.equal(supportHeightAt([runway].filter((entity) => !hasPassedCamera(entity)), 1, 4, 2.2), 2.2);
  runway.z = 28;
  assert.equal(hasPassedCamera(runway), false);
  runway.z = 28.01;
  assert.equal(hasPassedCamera(runway), true);
});
