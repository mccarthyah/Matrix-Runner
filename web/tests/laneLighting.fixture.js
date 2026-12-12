import * as THREE from 'three';
import { Runner, DigitalWorld, createRenderer, loadRunnerModel, loadCharacterModel } from '../src/scene.js';
import { CHARACTERS, CHARACTER_LIGHTING } from '../src/characters.js';

const SIZE = 640;

function compare(actual, reference, mirrored) {
  let error = 0, energy = 0, blue = 0, referenceBlue = 0;
  for (let y = 0; y < SIZE; y += 2) {
    for (let x = 0; x < SIZE; x += 2) {
      const a = (y * SIZE + (mirrored ? SIZE - x - 1 : x)) * 4;
      const b = (y * SIZE + x) * 4;
      error += Math.hypot(actual[a] - reference[b], actual[a + 1] - reference[b + 1], actual[a + 2] - reference[b + 2]);
      energy += Math.hypot(reference[b], reference[b + 1], reference[b + 2]);
      blue += Math.max(0, actual[a + 2] - actual[a]);
      referenceBlue += Math.max(0, reference[b + 2] - reference[b]);
    }
  }
  return { error: error / energy, neon: blue / referenceBlue };
}

async function run() {
  const canvas = document.querySelector('canvas');
  const { renderer, scene, camera, composer } = createRenderer(canvas);
  renderer.setSize(SIZE, SIZE); composer.setSize(SIZE, SIZE);
  camera.aspect = 1; camera.updateProjectionMatrix();
  // Exercise the production world lights and two-layer compositor with bloom.
  DigitalWorld.prototype.setupLighting.call({ scene });
  scene.background.setRGB(0.02, 0.02, 0.02); scene.fog = null;
  for (const light of scene.children.filter(node => node.isLight)) {
    if (light.layers.mask & CHARACTER_LIGHTING.layer_mask) throw new Error('World light reaches character layer');
  }
  const results = [], images = [];
  for (const entry of CHARACTERS) {
    const asset = entry.id === 'operative' ? await loadRunnerModel() : await loadCharacterModel(entry.url);
    if (!asset) throw new Error(`Missing model: ${entry.id}`);
    const runner = new Runner(scene, asset);
    for (const pose of ['Run', 'SlideRight']) {
      runner.reset(); runner.setMenuPresentation(false); runner.menuYaw = 0;
      runner.enabled = false; // Match authored poses independently of presentation sway.
      let reference;
      for (const lane of [2, 0, 1, 2]) {
        runner.lane = lane; runner.slideTime = 0; runner.runTime = 0;
        for (let frame = 0; frame < 90; frame++) runner.tick(1 / 60, 18, 0, 0);
        for (const node of [runner.ring, runner.shadow, runner.powerupRing, runner.trail]) if (node) node.visible = false;
        runner.mixer.stopAllAction(); runner.animationName = '';
        runner.playImportedAnimation(pose, 0);
        runner.currentAction.time = 0.2; runner.mixer.update(0);
        if (pose === 'SlideRight' && runner.slidePoseMirror === -1) runner.slidePoseReflection.apply();
        camera.position.copy(runner.group.position).add(new THREE.Vector3(0, 1.8, 6));
        camera.lookAt(runner.group.position.clone().add(new THREE.Vector3(0, 1.05, 0)));
        composer.render(0);
        const pixels = new Uint8Array(SIZE * SIZE * 4);
        renderer.getContext().readPixels(0, 0, SIZE, SIZE, renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, pixels);
        images.push({ name: `${entry.id}-${pose}-${images.length}-lane${lane}`, data: canvas.toDataURL('image/png') });
        if (reference) results.push({ id: entry.id, pose, lane, ...compare(pixels, reference, lane !== 2) });
        else reference = pixels;
      }
    }
    const baseline = new Map();
    for (const lane of [2, 0]) {
      runner.reset(); runner.setMenuPresentation(false); runner.enabled = true;
      for (let frame = 0; frame < 120; frame++) runner.tick(1 / 60, 18);
      runner.lane = lane;
      for (let frame = 0; frame <= 130; frame++) {
        if (frame === 18) runner.lane = 1;
        if (frame === 36) runner.slide();
        runner.tick(1 / 60, 18);
        if (![2, 10, 21, 32, 40, 62, 106, 113, 130].includes(frame)) continue;
        const pose = frame >= 36 && frame < 105 ? 'SlideRight' : 'Run';
        if (runner.animationName !== pose || runner.mirrorSide !== lane - 1) {
          throw new Error(`Unexpected motion state ${entry.id} ${frame}: ${runner.animationName} ${runner.mirrorSide}`);
        }
        for (const node of [runner.ring, runner.shadow, runner.powerupRing]) node.visible = false;
        camera.position.copy(runner.group.position).add(new THREE.Vector3(0, 1.8, 6));
        camera.lookAt(runner.group.position.clone().add(new THREE.Vector3(0, 1.05, 0)));
        composer.render(1 / 60);
        const gl = renderer.getContext();
        const pixels = new Uint8Array(SIZE * SIZE * 4);
        gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let energy = 0;
        for (let i = 0; i < pixels.length; i += 4) energy += Math.max(0, pixels[i + 2] - pixels[i]);
        if (energy < 255) throw new Error(`Blank motion frame: ${entry.id} ${frame}`);
        if (lane === 2) baseline.set(frame, energy);
        else results.push({ id: entry.id, pose, frame, neon: energy / baseline.get(frame) });
      }
    }
    runner.dispose();
  }
  window.__LIGHTING_RESULT__ = { results, images };
}

run().catch(error => { window.__LIGHTING_ERROR__ = error.stack; });
