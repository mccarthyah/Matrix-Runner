import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  EntityKind, RAMP_LENGTH, JUMP_VELOCITY, LANES, PLAYER_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH, SPAWN_Z,
  TURN_CENTER_OFFSET, isPowerupKind, isTerrainKind, stepVertical,
} from './gameLogic.js';
import { CAMERA, CHARACTER_LIGHTING, CHARACTERS } from './characters.js';
import { SlidePoseReflection } from './slidePose.js';
import { SIGNAL_GLYPHS, drawSignalGlyph } from './signalGlyphs.js';

const BLUE = 0x43a5ff;
const PALE = 0xd5eaff;
// Broad, color-preserving neon bloom includes the glyph rain as well as trim,
// signs, and halos. Faint background layers remain below the HDR threshold.
export const GLOW_STRENGTH = 0.85;
export const GLOW_THRESHOLD = 0.3;
export const GLOW_RADIUS = 0.55;
export const SIGN_HDR_GAIN = 1.35;
export const GLYPH_HDR_GAIN = 2.2;
export const HALO_OPACITY = 0.75;
export const AREA_PROFILES = Object.freeze([
  { name: 'NEON CAUSEWAY', code: 'SECTOR 07', accent: 0x2b8cff, window: 0x1d78d1, dim: 0x164b8c, fog: 0x050d22, background: 0x01040d },
  { name: 'THE ARCHIVE', code: 'ARCHIVE 12', accent: 0x36d6c8, window: 0x2a9fa5, dim: 0x15505d, fog: 0x061a1d, background: 0x020b0e },
  { name: 'REACTOR', code: 'REACTOR 03', accent: 0xff9b58, window: 0xd16b35, dim: 0x683720, fog: 0x1b0d09, background: 0x0d0503 },
  { name: 'CORE', code: 'CORE 00', accent: 0xb48cff, window: 0x8158d1, dim: 0x3f2868, fog: 0x120a20, background: 0x07030f },
]);
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_SPHERE = new THREE.SphereGeometry(1, 18, 14);
const RAIN_PLANE = new THREE.PlaneGeometry(1, 1);
const SHATTER_GEOMETRY = new THREE.TetrahedronGeometry(1, 0);
const RUNNER_HEIGHT = 2.75 * 0.75;
const HEAD_RADIUS = 0.145;
const BODY_SCALE = RUNNER_HEIGHT / 2.0625;
const HEAD_Y = 1.86 * BODY_SCALE;
const HEAD_OFFSET = HEAD_Y - 1.69 * BODY_SCALE;
// The slide window and the authored clip's driven length are deliberately equal:
// the clip dips into its crouch and comes back up, so stretching it across the
// whole slide is what makes the runner hold a low silhouette for the sliding
// duration instead of dipping once and popping back to the run.
const SLIDE_DURATION = 1.15;
const SLIDE_CLIP_LENGTH = SLIDE_DURATION;
const JUMP_STRIDE_ANGLE = 0.72;
const JUMP_LEAD_KNEE_BEND = -0.12;
const JUMP_TRAIL_KNEE_BEND = -0.68;
const bodyY = (value) => value * BODY_SCALE;

// Three.js filters lights by camera layers, not by a mesh's lighting mask.
// Draw the two layers into the same depth/colour target before bloom so the
// character receives its reflected rig while scenery keeps its own lighting.
export class CharacterLightingPass extends RenderPass {
  render(renderer, writeBuffer, readBuffer, delta, maskActive) {
    const mask = this.camera.layers.mask;
    const background = this.scene.background;
    const autoClear = renderer.autoClear;
    try {
      this.camera.layers.mask = CHARACTER_LIGHTING.world_layer_mask;
      super.render(renderer, writeBuffer, readBuffer, delta, maskActive);
      this.camera.layers.mask = CHARACTER_LIGHTING.layer_mask;
      this.scene.background = null;
      renderer.autoClear = false;
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.render(this.scene, this.camera);
    } finally {
      this.camera.layers.mask = mask;
      this.scene.background = background;
      renderer.autoClear = autoClear;
    }
  }
}

/**
 * Load an alternate character baked by tools/prepare_alternate_character.mjs.
 *
 * These carry the same five clip names with tracks on their own bone names, so
 * the runtime treats them exactly like the authored asset. They are validated
 * against the clip contract but not the CPD_* mesh names, which only the
 * original character has.
 */
export async function loadCharacterModel(url) {
  const loader = new GLTFLoader();
  if (!url) return null;
  try {
    const asset = await loader.loadAsync(url);
    const clips = new Set(asset.animations.map((animation) => animation.name));
    const requiredClips = ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'];
    const missing = requiredClips.filter((name) => !clips.has(name));
    if (missing.length) throw new Error(`missing clips: ${missing.join(', ')}`);
    let bones = 0;
    asset.scene.traverse((node) => { if (node.isBone) bones += 1; });
    if (bones < 12) throw new Error(`only ${bones} bones; not a skinned character`);
    asset.runnerAssetName = url.split('/').pop();
    asset.authoredAnimation = true;
    // Alternate rigs have no CPD_* meshes, so armour detailing stays off.
    asset.alternate = true;
    return asset;
  } catch (error) {
    console.warn('Alternate character unavailable; keeping the operative', error);
    return null;
  }
}

/**
 * Load one character's menu idle: an animation-only GLB baked by
 * tools/make_menu_idle.mjs from the Mixamo `Idle-for-main.fbx`, holding a
 * single `MenuIdle` clip on that character's own bone names. Returns just the
 * clip so the caller can push it onto the character asset's animation list;
 * any failure keeps the character's built-in Idle as the menu pose.
 */
export async function loadMenuIdleClip(url) {
  if (!url) return null;
  try {
    const asset = await new GLTFLoader().loadAsync(url);
    const clip = asset.animations.find((animation) => animation.name === 'MenuIdle');
    if (!clip) throw new Error('menu idle GLB has no MenuIdle clip');
    return clip;
  } catch (error) {
    console.warn('Menu idle unavailable; keeping the built-in idle', error);
    return null;
  }
}

export async function loadRunnerModel() {
  const loader = new GLTFLoader();
  const candidates = [
    {
      url: new URL('../../assets/models/cyberpunk_runner_animated.glb', import.meta.url).href,
      name: 'cyberpunk_runner_animated.glb', authoredAnimation: true,
    },
    {
      url: new URL('../../assets/models/cyberpunk_runner.glb', import.meta.url).href,
      name: 'cyberpunk_runner.glb', authoredAnimation: false,
    },
  ];
  for (const candidate of candidates) {
    try {
      const asset = await loader.loadAsync(candidate.url);
      const clips = new Set(asset.animations.map((animation) => animation.name));
      const requiredClips = ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight'];
      const requiredMeshes = ['CPD_Head_CPD_0', 'CPD_Body_CPD_0', 'CPD_Hood_CPP_0',
        'CPD_Glasses_CPP_Glasses_0', 'CPD_Hat_CPP_0', 'CPD_Mask_CPD_0', 'CPD_Arm_CPP_0'];
      if (requiredClips.some((name) => !clips.has(name))
        || requiredMeshes.some((name) => !asset.scene.getObjectByName(name))) {
        throw new Error(`${candidate.name} does not satisfy the runner asset contract`);
      }
      asset.runnerAssetName = candidate.name;
      asset.authoredAnimation = candidate.authoredAnimation;
      return asset;
    } catch (error) {
      console.warn(`Runner asset unavailable; trying the next fallback: ${candidate.name}`, error);
    }
  }
  return null;
}

function material(color, emissive = 0x000000, intensity = 0, roughness = 0.65) {
  return new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity: intensity, roughness, metalness: 0.3,
  });
}

function neon(color = BLUE, intensity = 2) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
}

function box(parent, position, size, mat) {
  const mesh = new THREE.Mesh(UNIT_BOX, mat);
  mesh.position.set(...position);
  mesh.scale.set(...size);
  parent.add(mesh);
  return mesh;
}

// Keep track visibility independent of the city when a junction hides the road.
function batchBoxes(parent) {
  const groups = new Map();
  for (const mesh of parent.children) {
    if (mesh.geometry !== UNIT_BOX) continue;
    if (!groups.has(mesh.material)) groups.set(mesh.material, []);
    groups.get(mesh.material).push(mesh);
  }
  for (const [mat, boxes] of groups) {
    const batch = new THREE.InstancedMesh(UNIT_BOX, mat, boxes.length);
    boxes.forEach((mesh, index) => {
      mesh.updateMatrix();
      batch.setMatrixAt(index, mesh.matrix);
      mesh.removeFromParent();
    });
    parent.add(batch);
  }
}

function terrainWedge(parent, width, length, startHeight, endHeight, mat) {
  const half = width * 0.5;
  const near = length * 0.5;
  const far = -near;
  const positions = [
    -half, startHeight, near, half, startHeight, near, -half, endHeight, far, half, endHeight, far,
    -half, -0.08, near, half, -0.08, near, -half, -0.08, far, half, -0.08, far,
  ];
  const indices = [
    0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7,
    0, 4, 1, 1, 4, 5, 2, 3, 6, 3, 7, 6,
    0, 2, 4, 2, 6, 4, 1, 5, 3, 3, 5, 7,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  parent.add(mesh);
  return mesh;
}

function sphere(parent, position, scale, mat) {
  const mesh = new THREE.Mesh(UNIT_SPHERE, mat);
  mesh.position.set(...position);
  const dimensions = Array.isArray(scale) ? scale : [scale, scale, scale];
  mesh.scale.set(...dimensions);
  parent.add(mesh);
  return mesh;
}

function tailored(parent, sections, mat, segments = 24) {
  // Smooth elliptical rings produce contoured clothing instead of blocky armor.
  const positions = [];
  const indices = [];
  for (const [y, radiusX, radiusZ, offsetZ = 0] of sections) {
    for (let segment = 0; segment < segments; segment += 1) {
      const angle = (segment / segments) * Math.PI * 2;
      positions.push(Math.cos(angle) * radiusX, y, Math.sin(angle) * radiusZ + offsetZ);
    }
  }
  for (let ring = 0; ring < sections.length - 1; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const a = ring * segments + segment;
      const b = ring * segments + next;
      const c = (ring + 1) * segments + segment;
      const d = (ring + 1) * segments + next;
      indices.push(a, c, b, b, c, d);
    }
  }
  const bottom = positions.length / 3;
  positions.push(0, sections[0][0], sections[0][3] || 0);
  const top = positions.length / 3;
  const last = sections[sections.length - 1];
  positions.push(0, last[0], last[3] || 0);
  for (let segment = 0; segment < segments; segment += 1) {
    const next = (segment + 1) % segments;
    indices.push(bottom, segment, next);
    indices.push(top, (sections.length - 1) * segments + next, (sections.length - 1) * segments + segment);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  parent.add(mesh);
  return mesh;
}

function seededRandom(seed = 0x4d415452) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class DigitalWorld {
  constructor(scene) {
    this.scene = scene;
    this.areaIndex = 0;
    this.area = AREA_PROFILES[0];
    this.random = seededRandom();
    this.chunks = [];
    this.streams = [];
    this.rainMaps = [];
    this.transitionGates = [];
    this.transitionGateMaterial = null;
    this.glyphCount = SIGNAL_GLYPHS.length;
    this.reducedMotion = false;
    this.mats = {
      floor: material(0x030914, 0x000a24, 0.5, 0.78),
      dark: material(0x02050d, 0x000000, 0, 0.9),
      building: material(0x020817, 0x000d29, 0.45, 0.9),
      edge: neon(0x2b8cff, 1.8),
      dim: neon(0x164b8c, 1.1),
      window: neon(0x1d78d1, 1.35),
    };
    this.setupLighting();
    for (let i = 0; i < 9; i += 1) {
      const chunk = this.createChunk(i);
      chunk.position.z = 12 - i * 24;
      scene.add(chunk);
      this.chunks.push(chunk);
    }
    this.createRain();
    this.createHorizon();
    this.setArea(0);
  }

  setArea(index) {
    this.clearAreaTransition();
    this.areaIndex = ((Math.trunc(index) % AREA_PROFILES.length) + AREA_PROFILES.length) % AREA_PROFILES.length;
    this.area = AREA_PROFILES[this.areaIndex];
    const profile = this.area;
    this.scene.background.set(profile.background);
    this.scene.fog.color.set(profile.fog);
    this.mats.edge.color.set(profile.accent).multiplyScalar(1.8);
    this.mats.dim.color.set(profile.dim).multiplyScalar(1.1);
    this.mats.window.color.set(profile.window).multiplyScalar(1.35);
    this.drawHorizon(profile);
  }

  setAreaTransition(index, progress) {
    const targetIndex = ((Math.trunc(index) % AREA_PROFILES.length) + AREA_PROFILES.length) % AREA_PROFILES.length;
    const target = AREA_PROFILES[targetIndex];
    const source = this.area;
    const linear = Math.max(0, Math.min(1, progress));
    const t = linear * linear * (3 - 2 * linear);
    const blend = (material, key, gain) => {
      material.color.set(source[key]).lerp(new THREE.Color(target[key]), t).multiplyScalar(gain);
    };
    this.scene.background.set(source.background).lerp(new THREE.Color(target.background), t);
    this.scene.fog.color.set(source.fog).lerp(new THREE.Color(target.fog), t);
    blend(this.mats.edge, 'accent', 1.8);
    blend(this.mats.dim, 'dim', 1.1);
    blend(this.mats.window, 'window', 1.35);
    this.drawHorizon(t < 0.5 ? source : target);
  }

  createAreaTransition(index, startAt, currentDistance) {
    this.clearAreaTransition();
    const target = AREA_PROFILES[index];
    const color = `#${target.accent.toString(16).padStart(6, '0')}`;
    this.transitionGateMaterial = neon(target.accent, 1.2);
    for (let section = 0; section < 4; section += 1) {
      const gate = new THREE.Group();
      gate.name = `AreaTransition${section}`;
      gate.position.z = PLAYER_Z - (startAt - currentDistance) - section * 30;
      const gateMaterial = this.transitionGateMaterial.clone();
      gateMaterial.transparent = true;
      gateMaterial.depthWrite = false;
      gate.userData.transitionMaterial = gateMaterial;
      gate.userData.transitionLabels = [];
      for (const side of [-1, 1]) {
        box(gate, [side * 4.65, 2.15, 0], [0.11, 4.3, 0.11], gateMaterial);
      }
      box(gate, [0, 4.3, 0], [9.4, 0.11, 0.11], gateMaterial);
      box(gate, [0, 0.025, 0], [9.3, 0.035, 0.2], gateMaterial);
      if (section === 0) gate.userData.transitionLabels.push(label(gate, `${target.name} // TRANSITION`, [0, 4.85, 0.04], [7.2, 0.65], color));
      if (section === 3) gate.userData.transitionLabels.push(label(gate, `${target.name} // ONLINE`, [0, 4.85, 0.04], [7.2, 0.65], color));
      this.scene.add(gate);
      this.transitionGates.push(gate);
    }
  }

  clearAreaTransition() {
    for (const gate of this.transitionGates) {
      disposeEntity(gate);
      gate.userData.transitionMaterial.dispose();
    }
    this.transitionGates = [];
    this.transitionGateMaterial?.dispose();
    this.transitionGateMaterial = null;
  }

  setupLighting() {
    this.scene.background = new THREE.Color(0x01040d);
    this.scene.fog = new THREE.FogExp2(0x050d22, 0.013);
    const ambient = new THREE.HemisphereLight(0x9acaff, 0x01030a, 1.05);
    ambient.layers.mask = CHARACTER_LIGHTING.world_layer_mask;
    this.scene.add(ambient);
    const key = new THREE.DirectionalLight(0xb0d7ff, 1.25);
    key.layers.mask = CHARACTER_LIGHTING.world_layer_mask;
    key.position.set(-8, 18, 10);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x267dff, 0.7);
    rim.layers.mask = CHARACTER_LIGHTING.world_layer_mask;
    rim.position.set(10, 7, -20);
    this.scene.add(rim);
  }

  createChunk(index) {
    const chunk = new THREE.Group();
    chunk.name = `Sector${index}`;
    const track = new THREE.Group();
    track.name = 'StraightTrack';
    chunk.add(track);
    chunk.userData.track = track;
    box(track, [0, -0.3, 0], [9.6, 0.55, 24], this.mats.floor);
    for (const x of [-4.75, -1.4, 1.4, 4.75]) {
      box(track, [x, 0.005, 0], [0.035, 0.025, 24], Math.abs(x) < 4 ? this.mats.dim : this.mats.edge);
    }
    for (const z of [-11.8, 0, 11.8]) box(track, [0, 0.008, z], [9.6, 0.018, 0.035], this.mats.dim);
    for (const lane of LANES) {
      for (const z of [-8, 0, 8]) box(track, [lane, 0.018, z], [0.2, 0.022, 1.15], this.mats.dim);
    }
    for (const side of [-1, 1]) {
      box(track, [side * 5.05, -0.8, 0], [0.35, 1.25, 24], this.mats.dark);
      box(track, [side * 5.15, 0.18, 0], [0.06, 0.08, 24], this.mats.edge);
      for (const z of [-10, -5, 0, 5, 10]) box(track, [side * 5.15, 0.05, z], [0.12, 0.38, 0.12], this.mats.dim);
      this.createCitySide(chunk, side, index);
    }
    batchBoxes(track);
    batchBoxes(chunk);
    return chunk;
  }

  setForwardLimit(limit = null) {
    this.forwardLimit = limit;
    for (const chunk of this.chunks) {
      // Hide the whole straddling sector; the junction's solid apron covers its near end.
      chunk.userData.track.visible = limit === null || chunk.position.z - 12 >= limit;
    }
    if (this.horizon) this.horizon.visible = limit === null;
  }

  forwardTrackChunkCount() {
    if (this.forwardLimit === null || this.forwardLimit === undefined) return 0;
    return this.chunks.filter((chunk) => chunk.userData.track.visible && chunk.position.z - 12 < this.forwardLimit - 0.001).length;
  }

  createCitySide(chunk, side, index) {
    for (let j = 0; j < 3; j += 1) {
      const height = 5 + this.random() * 14;
      const width = 3 + this.random() * 3;
      const depth = 4.5 + this.random() * 3;
      const x = side * (10 + this.random() * 9);
      const z = -8 + j * 8 + (this.random() - 0.5) * 3;
      box(chunk, [x, height * 0.5 - 2, z], [width, height, depth], this.mats.building);
      for (let y = 1; y < height; y += 2) {
        if (this.random() > 0.35) {
          box(chunk, [x - side * (width * 0.5 + 0.015), y - 1.8, z], [0.025, 0.055, depth * 0.72], this.random() > 0.6 ? this.mats.window : this.mats.dim);
        }
      }
      for (const localZ of [-depth * 0.42, depth * 0.42]) {
        box(chunk, [x - side * (width * 0.5 + 0.025), height * 0.5 - 2, z + localZ], [0.035, height * 0.92, 0.045], this.mats.dim);
      }
      if ((index + j) % 2 === 0) box(chunk, [x, height - 0.8, z], [0.045, 3, 0.045], this.mats.dim);
    }
  }

  createRain() {
    // SIGNAL//18 is drawn as vectors, never substituted with a system font.
    // These cells mirror tools/build_signal_glyphs.py for the Godot edition.
    const materials = [];
    const rainPalette = [[40, 137, 255], [67, 168, 255], [91, 195, 255], [28, 105, 238]];
    for (let variant = 0; variant < SIGNAL_GLYPHS.length; variant += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 1024;
      const context = canvas.getContext('2d');
      for (let row = 0; row < 12; row += 1) {
        const glyphIndex = (row * 7 + variant * 5) % SIGNAL_GLYPHS.length;
        const isHead = row === (variant * 7) % 12;
        const rgb = isHead ? [200, 239, 255] : rainPalette[(row + variant) % rainPalette.length];
        const alpha = isHead ? 245 : Math.max(76, 216 - row * 9);
        context.shadowColor = '#2b8cff';
        context.shadowBlur = isHead ? 9 : 2;
        drawSignalGlyph(context, glyphIndex, 48, 42 + row * 84, 57,
          `rgba(${rgb.join(',')},${alpha / 255})`, isHead ? 3.4 : 2.7);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapT = THREE.RepeatWrapping;
      texture.offset.y = this.random();
      this.rainMaps.push({ texture, speed: 0.045 + this.random() * 0.065 });
      materials.push([0.14, 0.32, 0.62].map((opacity) => new THREE.MeshBasicMaterial({
        map: texture, color: new THREE.Color(0xffffff).multiplyScalar(GLYPH_HDR_GAIN),
        transparent: true, opacity, depthWrite: false, fog: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      })));
    }

    const groups = new Map();
    // Side streams frame the runner; the deeper curtain fills the skyline.
    for (let i = 0; i < 192; i += 1) {
      const deep = i >= 108;
      const variant = i % materials.length;
      const brightness = deep ? Math.floor(this.random() * 2) : 1 + Math.floor(this.random() * 2);
      const material = materials[variant][brightness];
      if (!groups.has(material)) groups.set(material, []);
      const stream = new THREE.Object3D();
      const side = i % 2 === 0 ? -1 : 1;
      const curtainWidth = this.random() < 0.65 ? 18 : 44;
      const x = deep ? (this.random() - 0.5) * curtainWidth : side * (6 + this.random() * 13);
      const y = 3 + this.random() * 15;
      const z = deep ? -26 - this.random() * 116 : -150 + this.random() * 162;
      stream.position.set(x, y, z);
      stream.scale.set(0.65 + this.random() * 0.6, 12 + this.random() * 12, 1);
      stream.rotation.y = deep ? 0 : side * -0.08;
      const data = { pose: stream, speed: 2.2 + this.random() * 4.8, resetY: 17 + this.random() * 12 };
      groups.get(material).push(data);
      this.streams.push(data);
    }
    for (const [material, streams] of groups) {
      const batch = new THREE.InstancedMesh(RAIN_PLANE, material, streams.length);
      // Positions wrap across the full course, outside the initial bounding sphere.
      batch.frustumCulled = false;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      material.forceSinglePass = true;
      streams.forEach((stream, index) => {
        stream.batch = batch;
        stream.index = index;
        stream.pose.updateMatrix();
        batch.setMatrixAt(index, stream.pose.matrix);
      });
      this.scene.add(batch);
    }
  }

  createHorizon() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    this.horizonContext = canvas.getContext('2d');
    this.horizonTexture = new THREE.CanvasTexture(canvas);
    this.horizonTexture.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(18, 9), new THREE.MeshBasicMaterial({
      map: this.horizonTexture, color: new THREE.Color(0xffffff).multiplyScalar(SIGN_HDR_GAIN),
      transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sign.position.set(0, 9, -155);
    this.scene.add(sign);
    this.horizon = sign;
    this.horizonProfile = null;
    this.drawHorizon(this.area);
  }

  drawHorizon(profile) {
    if (!this.horizonContext || this.horizonProfile === profile) return;
    this.horizonProfile = profile;
    const context = this.horizonContext;
    const accent = `#${profile.accent.toString(16).padStart(6, '0')}`;
    context.clearRect(0, 0, 512, 256);
    context.textAlign = 'center';
    context.fillStyle = accent;
    context.shadowColor = accent;
    context.shadowBlur = 18;
    context.font = '20px "DejaVu Mono", monospace';
    context.fillText(profile.code.split('').join(' '), 256, 104);
    context.font = '12px "DejaVu Mono", monospace';
    context.fillText(`${profile.name} // DATA STREAM`, 256, 139);
    this.horizonTexture.needsUpdate = true;
  }

  advance(distance, delta) {
    for (const gate of this.transitionGates) {
      gate.position.z += distance;
      // Dissolve before crossing the camera plane; a near gate must never
      // become a full-screen white bar or hide the next gameplay row.
      const fade = THREE.MathUtils.clamp((-gate.position.z - 1) / 12, 0, 1);
      gate.visible = fade > 0.01;
      gate.userData.transitionMaterial.opacity = fade;
      for (const sign of gate.userData.transitionLabels) sign.material.opacity = fade * 0.9;
    }
    for (const chunk of this.chunks) {
      chunk.position.z += distance;
      if (chunk.position.z > 36) chunk.position.z -= 24 * this.chunks.length;
    }
    this.setForwardLimit(this.forwardLimit ?? null);
    for (const stream of this.streams) {
      const { pose, batch, index } = stream;
      pose.position.z += distance * 0.35;
      if (pose.position.z > 14) pose.position.z -= 164;
      if (!this.reducedMotion) {
        pose.position.y -= stream.speed * delta;
        if (pose.position.y < -12) pose.position.y = stream.resetY;
      }
      pose.updateMatrix();
      batch.setMatrixAt(index, pose.matrix);
      if (index === 0) batch.instanceMatrix.needsUpdate = true;
    }
    if (!this.reducedMotion) {
      for (const rain of this.rainMaps) rain.texture.offset.y -= delta * rain.speed;
    }
  }
}

export class Runner {
  constructor(scene, runnerAsset = null) {
    this.scene = scene;
    this.group = new THREE.Group();
    // Tagged so the swap path can prove exactly one runner is ever parented.
    this.group.userData.runnerGroup = true;
    this.group.position.set(0, 0, 4);
    scene.add(this.group);
    this.visual = new THREE.Group();
    this.group.add(this.visual);
    this.lane = 1;
    this.verticalVelocity = 0;
    this.grounded = true;
    this.groundHeight = 0;
    this.shatterFloor = 0;
    this.slideTime = 0;
    this.slideDirection = 1;
    this.runTime = 0;
    // Menu presentation: the runner stands facing the camera (a PI yaw) so
    // its face is visible, and turns away to run when a run begins. menuYaw
    // is damped toward PI in the menu and toward 0 in a run, which is what
    // makes the turn on start read as a turn rather than a snap.
    this.menuPresentation = true;
    this.menuYaw = Math.PI;
    this.enabled = false;
    this.invulnerable = false;
    this.turnYaw = 0;
    this.height = RUNNER_HEIGHT;
    this.headRadius = HEAD_RADIUS;
    // Layered tactical fabrics, visible skin, and restrained cybernetic accents.
    this.fabricMat = material(0x293338, 0x020807, 0.08, 0.94);
    this.fabricMat.metalness = 0;
    this.vestMat = material(0x3b4541, 0x030a08, 0.06, 0.82);
    this.vestMat.metalness = 0.04;
    this.pantsMat = material(0x1c2529, 0x020605, 0.05, 0.96);
    this.pantsMat.metalness = 0;
    this.suitMat = material(0x11191c, 0x020605, 0.06, 0.86);
    this.suitMat.metalness = 0;
    this.skinMat = material(0x9b6b50, 0x160b06, 0.05, 0.88);
    this.skinMat.metalness = 0;
    this.soleMat = material(0x747c76, 0x080b09, 0.03, 0.78);
    this.soleMat.metalness = 0;
    this.accentMat = material(0xff7040, 0xc9370d, 0.78, 0.46);
    this.accentMat.metalness = 0.12;
    this.visorMat = material(0x071719, 0x072c52, 0.52, 0.16);
    this.visorMat.metalness = 0.68;
    this.gearPanels = [];
    this.shatterRoot = new THREE.Group();
    this.shatterRoot.name = 'Shattered runner clothing and equipment';
    this.shatterRoot.visible = false;
    scene.add(this.shatterRoot);
    this.shatterPieces = [];
    this.shatterActive = false;
    this.shatterTime = 0;
    this.imported = false;
    this.model = null;
    this.mixer = null;
    this.currentAction = null;
    this.animationName = 'procedural';
    this.animationClips = [];
    this.build();
    this.visual.traverse((node) => { if (node.isMesh) node.layers.set(1); });
    if (runnerAsset) this.buildImported(runnerAsset);
  }

  buildCharacterLights() {
    this.characterLights = [];
    this.characterLightMatrix = new THREE.Matrix4();
    for (const role of ['warm', 'rim', 'key', 'fill']) {
      const profile = CHARACTER_LIGHTING[role];
      const light = role === 'warm' || role === 'rim'
        ? new THREE.PointLight(`#${profile.color}`, profile.web_intensity, profile.range, 2)
        : new THREE.DirectionalLight(`#${profile.color}`, profile.web_intensity);
      light.name = `Character ${role}`;
      light.layers.set(1);
      const rest = new THREE.Vector3(...(profile.web_position ?? profile.position));
      if (light.isDirectionalLight) this.group.add(light.target);
      this.group.add(light);
      this.characterLights.push({ light, rest });
    }
    const ambient = CHARACTER_LIGHTING.ambient;
    const fill = new THREE.HemisphereLight(`#${ambient.sky}`, `#${ambient.ground}`, ambient.web_intensity);
    fill.layers.set(1);
    this.group.add(fill);
    this.updateCharacterLighting();
  }

  updateCharacterLighting() {
    this.visual.updateMatrix();
    this.characterLightMatrix.makeRotationY(-this.menuYaw).multiply(this.visual.matrix);
    for (const { light, rest } of this.characterLights) {
      light.position.copy(rest).applyMatrix4(this.characterLightMatrix);
      if (light.isDirectionalLight) light.target.position.copy(this.visual.position);
    }
  }

  // Fallback bone lookup by semantic role, used by baked alternate characters.
  importedBoneByRole(role) {
    if (!this.imported || !this.model) return null;
    const want = String(role).toLowerCase().replace(/[^a-z0-9]/g, '');
    let found = null;
    this.model.traverse((node) => {
      if (found || !node.isBone) return;
      if (node.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(want)) found = node;
    });
    return found;
  }

  importedBone(name) {
    const runtimeName = name.replace(/\s+/g, '_');
    let match = null;
    this.model.traverse((node) => {
      if (!match && node.isBone && (node.name === name || node.name === runtimeName)) match = node;
    });
    return match;
  }

  importedBounds(meshes = this.modelMeshes) {
    const bounds = new THREE.Box3();
    const point = new THREE.Vector3();
    this.model.updateMatrixWorld(true);
    for (const mesh of meshes) {
      if (mesh.isSkinnedMesh) mesh.skeleton.update();
      const positions = mesh.geometry.attributes.position;
      for (let index = 0; index < positions.count; index += 1) {
        if (mesh.isSkinnedMesh) mesh.getVertexPosition(index, point);
        else point.fromBufferAttribute(positions, index);
        mesh.localToWorld(point);
        bounds.expandByPoint(point);
      }
    }
    return bounds;
  }

  buildImported(asset) {
    // Retain the old rig as a non-rendered pose driver and a safe fallback.
    this.proceduralRoot = new THREE.Group();
    this.proceduralRoot.name = 'Hidden procedural animation driver';
    const oldChildren = [...this.visual.children];
    this.visual.add(this.proceduralRoot);
    for (const child of oldChildren) this.proceduralRoot.add(child);
    this.proceduralRoot.visible = false;

    this.model = asset.scene;
    this.assetName = asset.runnerAssetName || 'cyberpunk_runner.glb';
    this.authoredAnimation = Boolean(asset.authoredAnimation);
    this.model.name = 'Cyberpunk operative — 4d_Bob / CC BY 4.0';
    this.visual.add(this.model);
    this.modelMeshes = [];
    this.skinnedMeshCount = 0;
    this.modelTriangles = 0;
    this.skeletonBoneCount = 0;
    const materials = new Set();
    this.model.traverse((node) => {
      if (!node.isMesh) return;
      this.modelMeshes.push(node);
      node.layers.set(1);
      if (node.isSkinnedMesh) {
        this.skinnedMeshCount += 1;
        this.skeletonBoneCount = Math.max(this.skeletonBoneCount, node.skeleton.bones.length);
        node.frustumCulled = false;
      }
      this.modelTriangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3;
      const nodeMaterials = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of nodeMaterials) materials.add(mat);
    });
    for (const mat of materials) {
      if ('roughness' in mat) mat.roughness = Math.max(0.9, mat.roughness || 0);
      if ('metalness' in mat) mat.metalness = Math.min(0.45, mat.metalness || 0);
      if (mat.map && 'emissive' in mat) {
        mat.emissive.set(0xffffff);
        mat.emissiveMap = mat.map;
        mat.emissiveIntensity = 0.48;
      }
      mat.envMapIntensity = 0.7;
    }

    this.slidePoseReflection = new SlidePoseReflection(this.model);
    this.slidePoseMirror = CHARACTERS.find(entry => entry.model.endsWith('/' + asset.runnerAssetName))?.slide_pose_mirror ?? 1;
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const name of ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight']) {
      const clip = asset.animations.find((animation) => animation.name === name);
      if (!clip) throw new Error(`Cyberpunk runner is missing the ${name} animation`);
      const action = this.mixer.clipAction(clip);
      const looping = name === 'Idle' || name === 'Run';
      action.setLoop(looping ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = true;
      this.actions[name] = action;
      this.animationClips.push(name);
    }
    // The menu-only idle, retargeted from Idle-for-main.fbx onto this rig by
    // tools/make_menu_idle.mjs and attached by the loader path. Optional: a
    // character without one keeps its built-in Idle in the menu.
    const menuIdleClip = asset.animations.find((animation) => animation.name === 'MenuIdle');
    if (menuIdleClip) {
      const menuAction = this.mixer.clipAction(menuIdleClip);
      menuAction.setLoop(THREE.LoopRepeat, Infinity);
      menuAction.clampWhenFinished = true;
      this.actions.MenuIdle = menuAction;
      this.animationClips.push('MenuIdle');
    }
    this.imported = true;
    this.playImportedAnimation(this.actions.MenuIdle ? 'MenuIdle' : 'Idle', 0);
    this.mixer.update(0);

    // Normalize against the pose the menu actually renders, not a different
    // source A-pose. This preserves authored posture without drifting feet.
    const initialBounds = this.importedBounds();
    const initialSize = initialBounds.getSize(new THREE.Vector3());
    const scale = RUNNER_HEIGHT / initialSize.y;
    this.model.scale.multiplyScalar(scale);

    // GLTF skeletons can produce pre-transform bounds on their first manual
    // evaluation. Re-evaluate after scaling, then ground and centre in runner
    // local space. This keeps the z=4 gameplay offset and the slide/turn pivot
    // out of the asset transform without changing collision dimensions.
    this.visual.updateWorldMatrix(true, false);
    const toVisual = this.visual.matrixWorld.clone().invert();
    const groundedBounds = this.importedBounds().applyMatrix4(toVisual);
    const groundedCenter = groundedBounds.getCenter(new THREE.Vector3());
    this.model.position.sub(new THREE.Vector3(groundedCenter.x, groundedBounds.min.y, groundedCenter.z));
    this.modelScale = scale;
    const normalizedBounds = this.importedBounds();
    this.modelHeight = normalizedBounds.getSize(new THREE.Vector3()).y;
    const normalizedLocal = normalizedBounds.clone().applyMatrix4(toVisual);
    const normalizedCenter = normalizedLocal.getCenter(new THREE.Vector3());
    this.modelGroundOffset = normalizedLocal.min.y;
    this.modelPivotX = normalizedCenter.x;
    this.modelPivotZ = normalizedCenter.z;

    // Bone lookups fall back to any bone whose name carries the role, so a baked
    // alternate character (different rig, retargeted clips) drives the same
    // magnet and slide contract as the authored asset.
    this.importedHeadBone = this.importedBone('head_05') || this.importedBoneByRole('head');
    this.importedHipsBone = this.importedBone('hips_00') || this.importedBoneByRole('hips');
    this.importedFootBones = [
      this.importedBone('l_foot_049') || this.importedBoneByRole('leftfoot'),
      this.importedBone('r_foot_053') || this.importedBoneByRole('rightfoot'),
    ];
    // Magnet shards home on the runner's chest, which is what makes them land
    // on the body instead of lining up in the lane.
    this.importedChestBone = this.importedBone('spine3_03')
      || this.importedBoneByRole('spine3') || this.importedBoneByRole('spine2')
      || this.importedHeadBone;
    this.head = this.model.getObjectByName('CPD_Head_CPD_0');
    this.torso = this.model.getObjectByName('CPD_Body_CPD_0');
    this.hood = this.model.getObjectByName('CPD_Hood_CPP_0');
    this.visor = this.model.getObjectByName('CPD_Glasses_CPP_Glasses_0');
    this.backpack = this.model.getObjectByName('CPD_Hat_CPP_0');
    this.mask = this.model.getObjectByName('CPD_Mask_CPD_0');
    this.armMesh = this.model.getObjectByName('CPD_Arm_CPP_0');
    this.gearPanels = [this.torso, this.armMesh, this.mask, this.backpack].filter(Boolean);
    // Alternate rigs keep their own painted look; armour detailing stays off.
    if (asset.alternate) this.gearPanels = [];
    const torsoMaterial = this.torso ? this.torso.material : null;
    this.fabricMat = Array.isArray(torsoMaterial) ? torsoMaterial[0] : torsoMaterial;
    this.headRadius = HEAD_RADIUS;

  }

  playImportedAnimation(name, fade = 0.1) {
    if (!this.imported || (this.animationName === name && this.currentAction)) return;
    const next = this.actions[name];
    if (!next) return;
    const previous = this.currentAction;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (previous && previous !== next && fade > 0) next.crossFadeFrom(previous, fade, false);
    this.currentAction = next;
    this.animationName = name;
  }

  updateImportedAnimation(delta, speed, sliding, airborne, running) {
    if (!this.imported) return;
    this.slidePoseReflection.restore();
    // Both lanes use the same baked clip. Correct its pose per character below;
    // the model keeps its normal lane reflection throughout the slide.
    // The menu idle holds while the menu is up and through the first half of
    // the turn away from the camera, so pressing start turns the character
    // first and only then breaks into the run.
    const inMenuPose = Boolean(this.actions.MenuIdle)
      && (this.menuPresentation || Math.abs(this.menuYaw) > 1.35);
    const name = sliding
      ? 'SlideRight'
      : airborne ? 'Jump' : inMenuPose ? 'MenuIdle' : running ? 'Run' : 'Idle';
    if (name === 'Run') {
      this.actions.Run.setEffectiveTimeScale((7.5 + speed * 0.12) * this.actions.Run.getClip().duration / (Math.PI * 2));
    } else if (this.authoredAnimation && name === 'SlideRight') {
      // The authored clip enters and exits its crouch, so it is driven across the
      // whole slide rather than once: a short playback read as a single dip.
      this.actions[name].setEffectiveTimeScale(this.actions[name].getClip().duration / SLIDE_CLIP_LENGTH);
    } else {
      this.actions[name].setEffectiveTimeScale(1);
    }
    if (this.restartSlideClip && name === 'SlideRight') {
      // A fresh slide always plays from the top of the accepted clip. The other
      // actions have to be stopped as well: the running gait is still playing at
      // full weight, and three.js blends every enabled action, so the slide would
      // render as a half-weighted crouch instead of the authored pose.
      this.restartSlideClip = false;
      this.mixer.stopAllAction();
      const action = this.actions[name];
      action.reset();
      action.enabled = true;
      action.setEffectiveWeight(1);
      action.play();
      this.currentAction = action;
      this.animationName = name;
    }
    this.playImportedAnimation(name);
    this.mixer.update(delta);
    if (sliding && this.slidePoseMirror === -1) this.slidePoseReflection.apply();
  }

  // Magnet target: the runner's chest in world space. Shards home here so they
  // converge on the body rather than on the lane centre.
  magnetTarget() {
    const bone = this.importedChestBone || this.importedHeadBone;
    if (bone) return bone.getWorldPosition(new THREE.Vector3());
    return this.group.position.clone().add(new THREE.Vector3(0, 1.1, 0));
  }

  gear(mesh) {
    this.gearPanels.push(mesh);
    return mesh;
  }

  build() {
    const jacket = tailored(this.visual, [
      [bodyY(0.98), 0.16, 0.105], [bodyY(1.08), 0.175, 0.115],
      [bodyY(1.32), 0.205, 0.12], [bodyY(1.52), 0.235, 0.125],
      [bodyY(1.60), 0.20, 0.105], [bodyY(1.64), 0.10, 0.085],
    ], this.fabricMat);
    jacket.name = 'Contoured hooded jacket';
    this.torso = tailored(this.visual, [
      [bodyY(1.12), 0.177, 0.121, -0.005], [bodyY(1.34), 0.21, 0.132, -0.005],
      [bodyY(1.50), 0.225, 0.135, -0.005], [bodyY(1.55), 0.19, 0.12, -0.005],
    ], this.vestMat);
    this.torso.name = 'Fitted tactical vest';
    this.gear(this.torso);
    box(this.visual, [0, bodyY(1.34), -0.139], [0.012, 0.39, 0.012], this.suitMat);
    this.gear(box(this.visual, [0, bodyY(1.18), -0.148], [0.15, 0.10, 0.035], this.vestMat));
    for (const x of [-0.145, 0.145]) {
      box(this.visual, [x, bodyY(1.46), -0.112], [0.034, 0.24, 0.025], this.suitMat);
      box(this.visual, [x, bodyY(1.43), 0.133], [0.034, 0.26, 0.020], this.suitMat);
    }
    tailored(this.visual, [
      [bodyY(0.96), 0.158, 0.105], [bodyY(1.0), 0.165, 0.11], [bodyY(1.04), 0.16, 0.105],
    ], this.suitMat, 20);
    tailored(this.visual, [
      [bodyY(0.84), 0.15, 0.095], [bodyY(0.94), 0.17, 0.11], [bodyY(1.02), 0.16, 0.105],
    ], this.pantsMat, 24);
    this.backpack = box(this.visual, [0, bodyY(1.36), 0.142], [0.19, 0.30, 0.035], this.suitMat);
    this.backpack.name = 'Low-profile illuminated power spine';
    this.gear(this.backpack);
    box(this.visual, [0, bodyY(1.36), 0.165], [0.12, 0.24, 0.018], this.visorMat);
    for (const x of [-0.055, 0.055]) {
      box(this.visual, [x, bodyY(1.36), 0.180], [0.012, 0.20, 0.012], this.accentMat);
    }
    box(this.visual, [-0.11, bodyY(1.44), -0.145], [0.032, 0.018, 0.012], this.accentMat);
    sphere(this.visual, [0, bodyY(1.65), 0], [0.065, 0.085, 0.06], this.skinMat);

    // A human-sized face sits inside a cloth hood, with only a narrow eye visor.
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, bodyY(1.69), 0);
    this.visual.add(this.headPivot);
    this.hood = sphere(this.headPivot, [0, HEAD_OFFSET, 0.015], [0.176, 0.2025, 0.165], this.fabricMat);
    this.hood.name = 'Tailored cloth hood';
    this.head = sphere(this.headPivot, [0, HEAD_OFFSET - 0.01, -0.105], [HEAD_RADIUS, 0.155, 0.075], this.skinMat);
    this.head.name = 'Human face';
    this.visor = sphere(this.headPivot, [0, HEAD_OFFSET + 0.035, -0.171], [0.139, 0.042, 0.027], this.visorMat);
    this.visor.name = 'Narrow wraparound eye visor';
    sphere(this.headPivot, [0, HEAD_OFFSET - 0.015, -0.184], [0.022, 0.035, 0.018], this.skinMat);
    box(this.headPivot, [0, HEAD_OFFSET - 0.075, -0.178], [0.045, 0.006, 0.006], this.suitMat);
    const hoodRim = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.014, 10, 40), this.suitMat);
    hoodRim.position.set(0, HEAD_OFFSET - 0.005, -0.128);
    hoodRim.scale.set(0.9, 1.15, 1);
    this.headPivot.add(hoodRim);
    box(this.headPivot, [0, HEAD_OFFSET, 0.180], [0.015, 0.24, 0.015], this.suitMat);
    for (const x of [-0.165, 0.165]) {
      box(this.headPivot, [x, HEAD_OFFSET + 0.02, 0], [0.012, 0.04, 0.025], this.accentMat);
    }
    for (const x of [-0.055, 0.055]) {
      box(this.visual, [x, bodyY(1.52), -0.12], [0.008, 0.18, 0.008], this.suitMat);
    }

    this.leftArm = this.limb([-0.235, bodyY(1.53), 0], false);
    this.rightArm = this.limb([0.235, bodyY(1.53), 0], false);
    this.leftLeg = this.limb([-0.105, bodyY(0.96), 0], true);
    this.rightLeg = this.limb([0.105, bodyY(0.96), 0], true);

    this.buildCharacterLights();
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.58, depthWrite: false });
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.64, 32), shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.group.add(this.shadow);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xff6a32).multiplyScalar(1.6),
      transparent: true, opacity: HALO_OPACITY, side: THREE.DoubleSide,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.745, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.group.add(this.ring);
    this.powerupRingMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x59ddff).multiplyScalar(1.35),
      transparent: true, opacity: HALO_OPACITY, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.powerupRing = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.035, 8, 48), this.powerupRingMaterial);
    this.powerupRing.rotation.x = Math.PI / 2;
    this.powerupRing.position.y = 0.18;
    this.powerupRing.visible = false;
    this.group.add(this.powerupRing);
    this.powerupTime = 0;
    this.magnetActive = false;
    this.boostActive = false;
    // The accepted authored slide is the right-directed pose. A hard slide to
    // the left plays that same clip with the model mirrored, which is an exact
    // mirror image of the pose rather than a different animation.
    this.slideMirror = 1;
    // Which side of the course the model's presentation belongs to: the model
    // stays mirrored the whole time it is in the left lane, and in the centre
    // lane when it came from the left. +1 until the runner first goes left.
    this.mirrorSide = 1;
    this.restartSlideClip = false;
  }

  limb(position, leg) {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    this.visual.add(pivot);
    const upperLength = (leg ? 0.44 : 0.32) * BODY_SCALE;
    const lowerLength = (leg ? 0.44 : 0.30) * BODY_SCALE;
    const upperMat = leg ? this.pantsMat : this.fabricMat;
    tailored(pivot, leg ? [
      [-upperLength, 0.058, 0.065], [-upperLength * 0.78, 0.075, 0.078],
      [-upperLength * 0.35, 0.098, 0.088], [-upperLength * 0.08, 0.09, 0.082], [0, 0.082, 0.078],
    ] : [
      [-upperLength, 0.043, 0.045], [-upperLength * 0.75, 0.05, 0.052],
      [-upperLength * 0.3, 0.066, 0.06], [0, 0.070, 0.063],
    ], upperMat, 20);
    sphere(pivot, [0, -0.01, 0], leg ? [0.085, 0.075, 0.08] : [0.072, 0.07, 0.065], upperMat);
    const side = Math.sign(position[0]);
    box(pivot, [side * (leg ? 0.072 : 0.052), -upperLength * 0.48, 0],
      [0.008, upperLength * 0.55, 0.012], this.vestMat);

    const lowerPivot = new THREE.Group();
    lowerPivot.position.y = -upperLength;
    lowerPivot.rotation.x = leg ? -0.08 : 0.65;
    pivot.add(lowerPivot);
    tailored(lowerPivot, leg ? [
      [-lowerLength, 0.048, 0.052], [-lowerLength * 0.55, 0.068, 0.065], [0, 0.058, 0.060],
    ] : [
      [-lowerLength, 0.032, 0.034], [-lowerLength * 0.52, 0.05, 0.045], [0, 0.047, 0.045],
    ], upperMat, 20);
    sphere(lowerPivot, [0, 0, 0], leg ? [0.059, 0.055, 0.06] : [0.047, 0.045, 0.045], upperMat);

    if (leg) {
      const foot = sphere(lowerPivot, [0, -lowerLength - 0.025, -0.07], [0.073, 0.06, 0.155], this.suitMat);
      foot.name = 'Contoured running shoe';
      box(lowerPivot, [0, -lowerLength - 0.075, -0.075], [0.15, 0.025, 0.31], this.soleMat);
      sphere(lowerPivot, [0, -lowerLength - 0.02, -0.17], [0.074, 0.04, 0.07], this.fabricMat);
      for (const z of [-0.12, -0.08, -0.04]) {
        box(lowerPivot, [0, -lowerLength + 0.025, z], [0.08, 0.008, 0.012], this.soleMat);
      }
      box(lowerPivot, [0, -lowerLength - 0.01, 0.083], [0.07, 0.025, 0.012], this.accentMat);
      pivot.userData.boot = foot;
    } else {
      const glove = sphere(lowerPivot, [0, -lowerLength - 0.035, 0], [0.048, 0.065, 0.033], this.suitMat);
      glove.name = 'Articulated tactical glove';
      for (const x of [-0.027, -0.009, 0.009, 0.027]) {
        const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.025, 3, 6), this.suitMat);
        finger.position.set(x, -lowerLength - 0.095, -0.005);
        lowerPivot.add(finger);
      }
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.03, 3, 6), this.suitMat);
      thumb.position.set(side * 0.05, -lowerLength - 0.04, -0.005);
      thumb.rotation.z = side * 0.65;
      lowerPivot.add(thumb);
      box(lowerPivot, [0, -lowerLength + 0.005, 0.036], [0.04, 0.012, 0.008], this.accentMat);
      pivot.userData.glove = glove;
    }
    pivot.userData.lowerPivot = lowerPivot;
    return pivot;
  }

  dispose() {
    this.mixer?.stopAllAction();
    this.clearShatter();
    this.shatterRoot.removeFromParent();
    this.group.removeFromParent();
    const resources = new Set();
    this.group.traverse((node) => {
      if (node.skeleton) resources.add(node.skeleton);
      if (node.isMesh && node.geometry !== UNIT_BOX && node.geometry !== UNIT_SPHERE) {
        resources.add(node.geometry);
      }
      if (!node.material) return;
      for (const mat of [node.material].flat()) resources.add(mat);
    });
    // GLB textures are owned by this load. Recovery sprites use a shared
    // glyph cache, so only collect textures from imported materials.
    for (const mesh of this.modelMeshes ?? []) {
      for (const mat of [mesh.material].flat()) {
        for (const value of Object.values(mat)) if (value?.isTexture) resources.add(value);
      }
    }
    for (const resource of resources) resource.dispose();
  }

  clearShatter() {
    for (const piece of this.shatterPieces) this.shatterRoot.remove(piece.mesh);
    this.shatterPieces = [];
    this.shatterActive = false;
    this.shatterTime = 0;
    this.shatterFloor = 0;
    this.shatterRoot.visible = false;
  }

  shatter(reducedMotion = false, floorY = 0) {
    this.clearShatter();
    this.shatterFloor = floorY;
    this.group.updateMatrixWorld(true);
    if (this.imported) this.model.traverse((node) => { if (node.isSkinnedMesh) node.skeleton.update(); });
    const sources = [];
    const sourceRoot = this.imported ? this.model : this.visual;
    sourceRoot.traverse((node) => { if (node.isMesh) sources.push(node); });
    // Weight the hood, face, and torso so every body region contributes fragments.
    // Alternate characters have no CPD_* meshes and no procedural hood, so every
    // optional source is filtered - a single undefined here throws on geometry.
    const weightedSources = [...sources];
    const optional = [this.hood, this.head, this.torso, this.visor, this.backpack]
      .filter((node) => node && node.geometry && node.geometry.attributes.position);
    const hood = optional.includes(this.hood) ? this.hood : sources[0];
    const face = optional.includes(this.head) ? this.head : sources[0];
    const body = optional.includes(this.torso) ? this.torso : sources[0];
    for (let i = 0; i < 6; i += 1) weightedSources.push(hood);
    for (let i = 0; i < 10; i += 1) weightedSources.push(face);
    for (let i = 0; i < 8; i += 1) weightedSources.push(body);
    weightedSources.push(...optional.filter((node) => node !== hood && node !== face && node !== body));
    if (!weightedSources.length) return;
    const center = this.group.position.clone().add(new THREE.Vector3(0, this.height * 0.48, 0));
    const motionScale = reducedMotion ? 0.35 : 1;
    for (let i = 0; i < 96; i += 1) {
      const source = weightedSources[i % weightedSources.length];
      const positions = source.geometry.attributes.position;
      const vertexIndex = Math.floor(Math.random() * positions.count);
      const local = new THREE.Vector3();
      if (source.isSkinnedMesh) source.getVertexPosition(vertexIndex, local);
      else local.fromBufferAttribute(positions, vertexIndex);
      const position = source.localToWorld(local);
      const sourceMaterial = Array.isArray(source.material) ? source.material[0] : source.material;
      const mesh = new THREE.Mesh(SHATTER_GEOMETRY, sourceMaterial);
      mesh.layers.set(1);
      const size = 0.04 + Math.random() * 0.06;
      mesh.position.copy(position);
      mesh.scale.set(size * (0.65 + Math.random()), size * (0.8 + Math.random()), size * (0.65 + Math.random()));
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      this.shatterRoot.add(mesh);
      const direction = position.clone().sub(center);
      if (direction.lengthSq() < 0.0001) direction.set(Math.random() - 0.5, 0.3, 0.5);
      direction.normalize();
      const velocity = direction.multiplyScalar(1.2 + Math.random() * 2.4).add(new THREE.Vector3(
        (Math.random() - 0.5) * 1.1,
        1.3 + Math.random() * 2.1,
        0.4 + Math.random() * 1.8,
      )).multiplyScalar(motionScale);
      const spin = new THREE.Vector3(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
      ).multiplyScalar(motionScale);
      this.shatterPieces.push({ mesh, velocity, spin });
    }
    this.visual.visible = false;
    this.shadow.visible = false;
    this.ring.visible = false;
    this.powerupRing.visible = false;
    this.shatterRoot.visible = true;
    this.shatterActive = true;
  }

  tickShatter(delta) {
    if (!this.shatterActive) return;
    this.shatterTime += delta;
    for (const piece of this.shatterPieces) {
      piece.velocity.y -= 7.5 * delta;
      piece.mesh.position.addScaledVector(piece.velocity, delta);
      piece.mesh.rotation.x += piece.spin.x * delta;
      piece.mesh.rotation.y += piece.spin.y * delta;
      piece.mesh.rotation.z += piece.spin.z * delta;
      if (piece.mesh.position.y < this.shatterFloor + 0.035) {
        piece.mesh.position.y = this.shatterFloor + 0.035;
        if (piece.velocity.y < 0) piece.velocity.y *= -0.28;
        piece.velocity.x *= 0.78;
        piece.velocity.z *= 0.78;
      }
    }
  }

  reset() {
    this.slidePoseReflection?.restore();
    this.clearShatter();
    this.visual.visible = true;
    this.shadow.visible = true;
    this.ring.visible = true;
    this.lane = 1;
    this.group.position.set(0, 0, 4);
    this.verticalVelocity = 0;
    this.grounded = true;
    this.groundHeight = 0;
    this.slideTime = 0;
    this.slideDirection = 1;
    this.slideMirror = 1;
    this.mirrorSide = 1;
    this.enabled = false;
    this.invulnerable = false;
    this.turnYaw = 0;
    this.visual.rotation.set(0, 0, 0);
    // In the menu the runner faces the camera; keep that facing across the
    // reset so returning to the menu never flashes the runner's back.
    if (this.menuPresentation) this.visual.rotation.y = this.menuYaw;
    this.visual.position.set(0, 0, 0);
    this.visual.scale.x = 1;
    this.updateCharacterLighting();
    this.restartSlideClip = false;
    this.headPivot.rotation.set(0, 0, 0);
    this.powerupTime = 0;
    this.magnetActive = false;
    this.boostActive = false;
    this.powerupRing.visible = false;
    if (this.imported) {
      this.mixer.stopAllAction();
      this.currentAction = null;
      this.animationName = '';
      this.playImportedAnimation(
        this.menuPresentation && this.actions?.MenuIdle ? 'MenuIdle' : 'Idle', 0,
      );
      this.mixer.update(0);
    }
  }

  /**
   * Switch the menu presentation. Entering the menu snaps the runner around
   * to face the camera (the screen change hides the snap) and starts the
   * menu idle; leaving it keeps the current menuYaw so tick() can damp the
   * turn away from the camera while the run spins up.
   */
  setMenuPresentation(on) {
    this.menuPresentation = Boolean(on);
    if (this.menuPresentation) {
      this.menuYaw = Math.PI;
      this.visual.rotation.y = this.menuYaw;
      if (this.imported && this.actions?.MenuIdle) this.playImportedAnimation('MenuIdle', 0);
    } else {
      this.visual.rotation.y = this.menuYaw;
    }
  }

  updatePowerups(delta, magnetActive, boostActive, reducedMotion) {
    this.magnetActive = magnetActive;
    this.boostActive = boostActive;
    this.powerupRing.visible = magnetActive || boostActive;
    if (!this.powerupRing.visible) {
      this.powerupTime = 0;
      return;
    }
    this.powerupTime += delta;
    this.powerupRingMaterial.color.setHex(boostActive ? 0xffbd59 : 0x59ddff).multiplyScalar(1.35);
    const pulse = reducedMotion ? 1 : 1 + Math.sin(this.powerupTime * (boostActive ? 12 : 6)) * 0.09;
    this.powerupRing.scale.setScalar(pulse);
    if (!reducedMotion) this.powerupRing.rotation.z += delta * (boostActive ? 3.2 : 1.4);
  }

  move(direction) {
    const previous = this.lane;
    this.lane = Math.max(0, Math.min(2, this.lane + direction));
    return previous !== this.lane;
  }

  jump() {
    const atBaseGround = this.group.position.y <= 0.02 && Math.abs(this.verticalVelocity) < 0.01;
    if (!this.enabled || (!this.grounded && !atBaseGround)) return false;
    this.verticalVelocity = JUMP_VELOCITY;
    this.grounded = false;
    this.slideTime = 0;
    return true;
  }

  launch(velocity) {
    if (!this.enabled || this.group.position.y > 0.35) return false;
    this.verticalVelocity = velocity;
    this.grounded = false;
    this.slideTime = 0;
    return true;
  }

  slide() {
    if (!this.enabled) return false;
    if (!this.grounded && this.group.position.y > 0.02) {
      this.verticalVelocity = Math.min(this.verticalVelocity, -15);
      return false;
    }
    // One side memory drives every mirror decision: an outer lane sets the
    // direction outright, and a centre-lane slide inherits the side the
    // runner entered the centre from (mirrorSide) - never the direction of
    // some earlier slide elsewhere on the course. From spawn, with no side
    // visited, the centre slide is the unmirrored pose, like the model.
    //
    // The slide's direction MATCHES the side memory - the same reflection
    // the running model already carries in that lane. This is the mapping
    // the shipped characters' slides were baked and measured against
    // (yiqi and the police bot both bake SLIDE_MIRROR=1 for it), and it
    // matters beyond the slide itself: slideMirror is the model's only
    // mirror scale, shared with running and jumping, and tick() lerps it
    // back to mirrorSide whenever the runner is not sliding. An inverted
    // slide therefore flipped the model through a zero-scale squash every
    // time a slide ended and running resumed. Keeping slide, jump and run
    // on the one reflection is what makes the transitions seamless for
    // every character, the robot included.
    if (this.lane !== 1) this.slideDirection = this.lane === 0 ? -1 : 1;
    else this.slideDirection = this.mirrorSide;
    // Both lanes share one authored clip, so a repeat slide has to restart its
    // action explicitly; otherwise it would resume wherever it left off.
    this.restartSlideClip = true;
    // The pose is a mirror image of the other lane, so the flip and the slide yaw
    // snap immediately: easing them would flip the runner through a half-turn and
    // read as a twist into the lane being left.
    if (this.authoredAnimation) {
      this.slideMirror = this.slideDirection < 0 ? -1 : 1;
      this.visual.scale.x = this.slideMirror;
    }
    this.slideTime = SLIDE_DURATION;
    return true;
  }

  tick(delta, speed, time = 0, supportHeight = 0) {
    this.runTime += delta * (this.enabled ? 7.5 + speed * 0.12 : 1.4);
    const smoothing = 1 - Math.exp(-delta * 15);
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, LANES[this.lane], smoothing);
    this.groundHeight = supportHeight;
    if (this.enabled) {
      const vertical = stepVertical({
        y: this.group.position.y,
        verticalVelocity: this.verticalVelocity,
        grounded: this.grounded,
      }, delta, supportHeight);
      this.group.position.y = vertical.y;
      this.verticalVelocity = vertical.verticalVelocity;
      this.grounded = vertical.grounded;
    }
    this.slideTime = Math.max(0, this.slideTime - delta);
    const sliding = this.slideTime > 0;
    const airborne = this.enabled && !sliding && !this.grounded;
    const running = this.enabled && this.grounded && !sliding;
    const swing = running ? Math.sin(this.runTime) * 0.85 : 0;
    const poseBlend = 1 - Math.exp(-delta * 20);
    // For the authored clip both lanes play the one accepted pose and the left
    // lane mirrors the model, so the pose driver keeps that pose. The procedural
    // fallback has no authored clip to mirror, so it keeps its lane mirroring.
    const mirrorSlide = sliding && !this.authoredAnimation && this.slideDirection > 0;
    const raiseLeft = sliding && mirrorSlide;
    const raiseRight = sliding && !mirrorSlide;
    const leftThighTarget = airborne ? -JUMP_STRIDE_ANGLE : raiseLeft ? 1.35 : sliding ? 0.55 : -swing * 0.78;
    const rightThighTarget = airborne ? JUMP_STRIDE_ANGLE : raiseRight ? 1.35 : sliding ? 0.55 : swing * 0.78;
    const leftShinTarget = airborne ? JUMP_TRAIL_KNEE_BEND : raiseLeft ? -1.65 : sliding ? 0.05 : running ? -0.12 - Math.max(0, swing) * 0.82 - Math.max(0, -swing) * 0.22 : -0.12;
    const rightShinTarget = airborne ? JUMP_LEAD_KNEE_BEND : raiseRight ? -1.65 : sliding ? 0.05 : running ? -0.12 - Math.max(0, -swing) * 0.82 - Math.max(0, swing) * 0.22 : -0.12;
    const leftHipTarget = raiseLeft ? -0.55 : 0;
    const rightHipTarget = raiseRight ? 0.55 : 0;
    const leftArmTarget = airborne ? 0.55 : sliding ? (mirrorSlide ? -0.7 : -0.5) : swing;
    const rightArmTarget = airborne ? -0.55 : sliding ? (mirrorSlide ? -0.5 : -0.7) : -swing;
    const leftElbowTarget = airborne ? 0.65 : sliding ? (mirrorSlide ? -0.55 : -0.45) : running ? 0.85 + Math.max(0, -swing) * 0.25 : 0.12;
    const rightElbowTarget = airborne ? 0.65 : sliding ? (mirrorSlide ? -0.45 : -0.55) : running ? 0.85 + Math.max(0, swing) * 0.25 : 0.12;

    // Slides recline; the normal gait leans slightly into the run.
    this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, leftArmTarget, poseBlend);
    this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, rightArmTarget, poseBlend);
    this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, leftThighTarget, poseBlend);
    this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, rightThighTarget, poseBlend);
    // Airborne hips stay neutral while the thighs hold a fore-aft running stride.
    this.leftLeg.rotation.z = THREE.MathUtils.lerp(this.leftLeg.rotation.z, leftHipTarget, poseBlend);
    this.rightLeg.rotation.z = THREE.MathUtils.lerp(this.rightLeg.rotation.z, rightHipTarget, poseBlend);
    this.leftLeg.userData.lowerPivot.rotation.x = THREE.MathUtils.lerp(this.leftLeg.userData.lowerPivot.rotation.x, leftShinTarget, poseBlend);
    this.rightLeg.userData.lowerPivot.rotation.x = THREE.MathUtils.lerp(this.rightLeg.userData.lowerPivot.rotation.x, rightShinTarget, poseBlend);
    this.leftArm.userData.lowerPivot.rotation.x = THREE.MathUtils.lerp(this.leftArm.userData.lowerPivot.rotation.x, leftElbowTarget, poseBlend);
    this.rightArm.userData.lowerPivot.rotation.x = THREE.MathUtils.lerp(this.rightArm.userData.lowerPivot.rotation.x, rightElbowTarget, poseBlend);
    this.updateImportedAnimation(delta, speed, sliding, airborne, running);

    // Tuck the head forward relative to the reclined torso, not head-first.
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, sliding ? -1.4 : 0, poseBlend);
    // The authored slide already reclines the runner onto the lane, so it owns
    // the slide tilt. Adding the procedural recliner on top of it sank the body
    // through the floor and read as an extra twist.
    const targetTilt = sliding
      ? (this.authoredAnimation ? 0 : 1.0)
      : this.enabled ? -0.08 : 0;
    this.visual.rotation.x = THREE.MathUtils.lerp(this.visual.rotation.x, targetTilt, poseBlend);
    // Menu presentation: face the camera while the menu is up (menuYaw = PI)
    // and turn away when a run begins. The damp rate is deliberately slower
    // than the pose blend below so pressing start reads as the character
    // turning around and then running, not snapping to face down-course.
    this.menuYaw = THREE.MathUtils.damp(
      this.menuYaw, this.menuPresentation ? Math.PI : 0, CAMERA.menu_turn_rate, delta,
    );
    if (Math.abs(this.menuYaw - (this.menuPresentation ? Math.PI : 0)) < 0.01) {
      this.menuYaw = this.menuPresentation ? Math.PI : 0;
    }
    // The authored clips carry the slide orientation in the hips track: the
    // slide runs feet-forward down the course. Preserve the established ±1
    // radian pose for the procedural rig and apply ±90° when only the older
    // imported clip is available.
    const slideYaw = this.authoredAnimation
      ? 0
      : this.imported
        ? this.slideDirection * Math.PI / 2
        : this.slideDirection;
    const targetYaw = (sliding ? slideYaw : running ? Math.sin(this.runTime) * 0.055 : 0)
      + this.turnYaw + this.menuYaw;
    // A mirrored slide snaps its yaw with the flip; easing it would sweep the
    // model through a half-turn while it is already reflected.
    this.visual.rotation.y = sliding && this.authoredAnimation
      ? targetYaw
      : THREE.MathUtils.lerp(this.visual.rotation.y, targetYaw, poseBlend);
    const targetY = sliding
      ? (this.authoredAnimation ? 0 : 0.16)
      : running ? Math.abs(Math.sin(this.runTime)) * 0.045 : this.enabled ? 0 : Math.sin(time * 1.2) * 0.025;
    this.visual.position.y = THREE.MathUtils.lerp(this.visual.position.y, targetY, 1 - Math.exp(-delta * 15));
    // Mirror bookkeeping: mirrorSide remembers which side of the course the
    // runner is on - set by the outer lanes, inherited by the centre - and
    // every mirror decision reads it. For the authored rigs the model stays
    // mirrored for as long as it is on the left side (running, jumping,
    // idle), flipping only when it crosses to the right lane; a slide keeps
    // the direction slide() snapped from the same memory until it ends.
    if (this.lane === 0) this.mirrorSide = -1;
    else if (this.lane === 2) this.mirrorSide = 1;
    // Ease the lane movement and lean. Interpolating a reflection through
    // zero squashes the runner and the lighting rig during the lane change.
    if (this.authoredAnimation && !sliding) this.slideMirror = this.mirrorSide;
    this.visual.scale.x = this.slideMirror;
    const laneLean = (LANES[this.lane] - this.group.position.x) * -0.07;
    const targetRoll = laneLean + this.turnYaw * 0.18 + (running ? Math.sin(this.runTime) * 0.018 : 0);
    this.visual.rotation.z = THREE.MathUtils.lerp(this.visual.rotation.z, targetRoll, 1 - Math.exp(-delta * 10));
    this.updateCharacterLighting();
    const hasFloor = Number.isFinite(supportHeight);
    this.shadow.visible = hasFloor;
    this.ring.visible = hasFloor;
    const floorHeight = hasFloor ? supportHeight : 0;
    this.shadow.position.y = -this.group.position.y + floorHeight + 0.035;
    this.ring.position.y = -this.group.position.y + floorHeight + 0.04;
    const shadowScale = 1 - Math.min(Math.max(0, this.group.position.y - floorHeight) * 0.1, 0.45);
    this.shadow.scale.setScalar(shadowScale);
    this.ring.scale.setScalar(1 + Math.sin(time * 3) * 0.07);
  }
}

const labelCache = new Map();
function labelTexture(text, color = '#8bcaff') {
  const key = `${text}:${color}`;
  if (labelCache.has(key)) return labelCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, 512, 256);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = color;
  context.shadowColor = color;
  context.shadowBlur = 8;
  const lines = text.split('\n');
  context.font = `700 ${lines.length > 1 ? 57 : 68}px "DejaVu Mono", monospace`;
  lines.forEach((line, index) => context.fillText(line, 256, 128 + (index - (lines.length - 1) / 2) * 75));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  labelCache.set(key, texture);
  return texture;
}

function label(parent, text, position, size, color) {
  const mesh = new THREE.Mesh(RAIN_PLANE, new THREE.MeshBasicMaterial({
    map: labelTexture(text, color), color: new THREE.Color(0xffffff).multiplyScalar(SIGN_HDR_GAIN),
    transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  mesh.userData.ownedLabelMaterial = true;
  mesh.scale.set(size[0], size[1], 1);
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function billboardLabel(parent, text, position, size, color) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: labelTexture(text, color), color: new THREE.Color(0xffffff).multiplyScalar(SIGN_HDR_GAIN),
    transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, fog: false,
    blending: THREE.AdditiveBlending,
  }));
  sprite.userData.ownedLabelMaterial = true;
  sprite.position.set(...position);
  sprite.scale.set(size[0], size[1], 1);
  sprite.renderOrder = 4;
  parent.add(sprite);
  return sprite;
}

// Removing a mesh from the scene does not release its GPU resources. Signs
// own their materials; their plane/sprite geometry and cached textures are
// shared. Terrain wedges are the only geometry owned by an individual entity.
export function disposeEntity(entity) {
  entity.parent?.remove(entity);
  entity.userData.ownedGeometry?.dispose();
  entity.traverse((node) => {
    if (node.userData.ownedLabelMaterial) node.material.dispose();
  });
}

const recoveryTextureCache = new Map();
function recoveryGlyphTexture(glyphIndex) {
  if (recoveryTextureCache.has(glyphIndex)) return recoveryTextureCache.get(glyphIndex);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.shadowColor = '#2b8cff';
  context.shadowBlur = 8;
  drawSignalGlyph(context, glyphIndex, 64, 64, 104, '#6cc6ff', 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  recoveryTextureCache.set(glyphIndex, texture);
  return texture;
}

export class RecoveryGlyphs {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.visible = false;
    parent.add(this.group);
    this.glyphs = [];
    this.time = 0;
    const glyphCount = 10;
    for (let index = 0; index < glyphCount; index += 1) {
      const material = new THREE.SpriteMaterial({
        map: recoveryGlyphTexture(index), transparent: true, opacity: 0,
        depthWrite: false, depthTest: false, fog: false, blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(0.3, 0.3, 1);
      sprite.renderOrder = 6;
      this.group.add(sprite);
      this.glyphs.push({ sprite, phase: index / glyphCount, angle: index * 2.4 });
    }
  }

  reset() {
    this.time = 0;
    this.group.visible = false;
  }

  update(delta, active, reducedMotion) {
    if (!active) {
      this.reset();
      return;
    }
    this.group.visible = true;
    this.time += delta;
    for (const glyph of this.glyphs) {
      const phase = reducedMotion ? glyph.phase : (this.time * 0.5 + glyph.phase) % 1;
      const angle = glyph.angle + (reducedMotion ? 0 : this.time * 0.35);
      glyph.sprite.position.set(
        Math.sin(angle) * 0.48,
        0.55 + phase * 2.9,
        0.2 + Math.cos(angle) * 0.3,
      );
      glyph.sprite.material.opacity = reducedMotion ? 0.55 : Math.sin(phase * Math.PI) * 0.72;
    }
  }

  visibleCount() {
    return this.glyphs.filter((glyph) => glyph.sprite.material.opacity > 0.05).length;
  }
}

// Jump-pad launch arrow: two bars swept like a chevron standing on the ramp so
// the arrowhead points up (and, in perspective, away from the runner).
const LAUNCH_ARROW_SWEEP = Math.PI * 0.25;
const LAUNCH_ARROW_THICKNESS = 0.05;
const LAUNCH_ARROW_Y = 0.34;
const LAUNCH_ARROW_SIZE = 0.72;

export class EntityFactory {
  constructor() {
    this.dark = material(0x030814, 0x001538, 0.5);
    this.glow = neon(0x2b8cff, 2.4);
    this.terrainGlow = neon(0x478dca, 0.9);
    this.danger = neon(0xb48cff, 1.8);
    // A shaded core and bounded white ring halo keep overlapping arcs
    // luminous without turning the whole column into a white flare.
    this.shard = material(0x9cc9e8, 0x347ebd, 0.6, 0.58);
    this.shardRing = neon(0xf4f8ff, 1.0);
    this.shardRing.transparent = true;
    this.shardRing.opacity = HALO_OPACITY;
    this.shardRing.depthWrite = false;
    this.shardGeometry = new THREE.OctahedronGeometry(0.43, 0);
    this.ringGeometry = new THREE.TorusGeometry(0.38, 0.025, 8, 32);
    this.powerupRingGeometry = new THREE.TorusGeometry(0.52, 0.035, 8, 40);
    this.powerupCoreGeometry = new THREE.OctahedronGeometry(0.32, 0);
    this.boostChevronGeometry = new THREE.ConeGeometry(0.22, 0.38, 3);
    this.magnetGlow = neon(0x59ddff, 2.1);
    this.boostGlow = neon(0xffbd59, 2.1);
    this.jumpPadGlow = neon(0x67ffac, 1.35);
    this.platformTop = material(0x070d1c, 0x001338, 0.35, 0.82);
  }

  create(kind, lane, z = SPAWN_Z, height, length, startHeight = 0, turn = '') {
    const group = new THREE.Group();
    const sectionHeight = height ?? (isTerrainKind(kind) ? PLATFORM_HEIGHT : 1.15);
    const sectionLength = length ?? (kind === EntityKind.RAMP ? RAMP_LENGTH : PLATFORM_LENGTH);
    group.position.set(LANES[lane], 0, z);
    group.userData = {
      kind, lane, spin: Math.random() * 4,
      ...(isTerrainKind(kind) ? { height: sectionHeight, length: sectionLength, startHeight } : {}),
      ...(kind === EntityKind.TURN ? { turn, selectedTurn: 0 } : {}),
    };
    if (kind === EntityKind.BARRIER) this.barrier(group);
    if (kind === EntityKind.BEAM) this.beam(group);
    if (kind === EntityKind.WALL) this.wall(group);
    if (kind === EntityKind.SHARD) this.dataShard(group, sectionHeight);
    if (isPowerupKind(kind)) this.powerup(group, kind, sectionHeight);
    if (kind === EntityKind.RAMP) this.ramp(group, startHeight, sectionHeight, sectionLength);
    if (kind === EntityKind.PLATFORM) this.platform(group, sectionHeight, sectionLength);
    if (kind === EntityKind.TURN) this.turn(group, turn);
    if (kind === EntityKind.JUMP_PAD) this.jumpPad(group, sectionLength);
    if (kind === EntityKind.RUNWAY) this.runway(group, sectionHeight, sectionLength);
    return group;
  }

  barrier(group) {
    box(group, [0, 0.5, 0], [2.15, 0.9, 0.52], this.dark);
    for (const x of [-1.03, 1.03]) box(group, [x, 0.52, 0], [0.07, 1.05, 0.58], this.danger);
    for (const y of [0.12, 0.48, 0.9]) box(group, [0, y, 0.29], [2.12, 0.055, 0.04], this.danger);
    label(group, '↑   ↑   ↑', [0, 0.51, 0.325], [1.6, 0.65], '#d7c5ff');
  }

  beam(group) {
    for (const x of [-1.04, 1.04]) {
      box(group, [x, 1.3, 0], [0.13, 2.6, 0.2], this.dark);
      box(group, [x, 1.3, 0.12], [0.04, 2.6, 0.04], this.danger);
    }
    box(group, [0, 1.55, 0], [2.18, 0.55, 0.48], this.danger);
    box(group, [0, 1.93, 0], [2.25, 0.06, 0.56], this.danger);
    label(group, 'TRACE', [0, 1.56, 0.255], [1.55, 0.52], '#0b071a');
  }

  wall(group) {
    box(group, [0, 1.5, 0], [2.2, 3, 0.65], this.dark);
    for (const x of [-1.06, 1.06]) box(group, [x, 1.5, 0.35], [0.055, 3, 0.04], this.danger);
    for (const y of [0.1, 0.65, 1.2, 1.75, 2.3, 2.9]) box(group, [0, y, 0.35], [2.16, 0.035, 0.04], this.danger);
    for (const x of [-0.65, 0, 0.65]) box(group, [x, 1.5, 0.35], [0.025, 2.8, 0.04], this.danger);
    label(group, 'ACCESS\nDENIED', [0, 1.6, 0.39], [1.65, 0.9], '#d7c5ff');
  }

  ramp(group, startHeight, endHeight, length) {
    const wedge = terrainWedge(group, 2.35, length, startHeight, endHeight, this.platformTop);
    group.userData.ownedGeometry = wedge.geometry;
    const slope = Math.atan2(endHeight - startHeight, length);
    const surfaceLength = Math.hypot(length, endHeight - startHeight);
    const centreHeight = (startHeight + endHeight) * 0.5;
    for (const x of [-1.15, 1.15]) {
      const edge = box(group, [x, centreHeight + 0.025, 0], [0.045, 0.035, surfaceLength], this.terrainGlow);
      edge.rotation.x = slope;
    }
    const centre = box(group, [0, centreHeight + 0.018, 0], [0.035, 0.022, surfaceLength], this.terrainGlow);
    centre.rotation.x = slope;
    label(group, endHeight > startHeight ? '↑  UP' : '↓  DOWN',
      [0, startHeight + 0.22, length * 0.5 - 0.35], [1.65, 0.45]);
  }

  platform(group, height, length) {
    // Raised causeway sections are solid to the base track, not floating islands.
    box(group, [0, (height - 0.08) * 0.5, 0], [2.35, height + 0.08, length], this.platformTop);
    box(group, [0, height + 0.012, 0], [0.035, 0.022, length], this.terrainGlow);
    for (const x of [-1.15, 1.15]) {
      box(group, [x, height + 0.015, 0], [0.045, 0.035, length], this.terrainGlow);
    }
    for (const z of [-length * 0.5, length * 0.5]) {
      box(group, [0, height + 0.025, z], [2.35, 0.045, 0.075], this.terrainGlow);
    }
    label(group, '↑  DATA', [0, height + 0.22, length * 0.5 - 0.35], [1.55, 0.45]);
  }

  jumpPad(group, length) {
    box(group, [0, 0.035, 0], [2.35, 0.07, length], this.platformTop);
    for (const x of [-1.14, 1.14]) box(group, [x, 0.09, 0], [0.055, 0.055, length], this.jumpPadGlow);
    // Up-pointing chevrons on the launch ramp. The previous pair lay flat like an
    // inverted V, which read as an arrow pointing back at the runner.
    for (const z of [-0.9, 0, 0.9]) {
      for (const side of [-1, 1]) {
        const arrow = box(group, [side * 0.26, LAUNCH_ARROW_Y, z], [LAUNCH_ARROW_SIZE, LAUNCH_ARROW_THICKNESS, LAUNCH_ARROW_THICKNESS], this.jumpPadGlow);
        arrow.rotation.z = -side * LAUNCH_ARROW_SWEEP;
      }
    }
    label(group, 'LAUNCH', [0, 0.2, length * 0.5 - 0.16], [1.7, 0.55], '#8fffc1');
  }

  runway(group, height, length) {
    // A tall firewall whose broad illuminated top is a real running surface.
    box(group, [0, (height - 0.08) * 0.5, 0], [2.35, height + 0.08, length], this.dark);
    const near = length * 0.5 + 0.015;
    for (const x of [-1.08, -0.54, 0, 0.54, 1.08]) {
      box(group, [x, height * 0.5, near], [0.035, height, 0.04], this.danger);
    }
    for (let y = 0.35; y < height; y += 0.7) {
      box(group, [0, y, near], [2.25, 0.035, 0.04], this.danger);
    }
    for (const x of [-1.15, 1.15, 0]) {
      box(group, [x, height + 0.02, 0], [0.045, 0.035, length], x === 0 ? this.jumpPadGlow : this.terrainGlow);
    }
    for (const x of [-1.15, 1.15]) box(group, [x, height + 0.09, 0], [0.06, 0.16, length], this.platformTop);
    label(group, 'HIGH\nBARRIER', [0, height * 0.52, near + 0.035], [1.75, 1.0], '#d7c5ff');
    label(group, 'RUNWAY  →', [0, height + 0.42, length * 0.5 - 0.7], [1.8, 0.5], '#8fffc1');
  }

  turn(group, direction) {
    // The straight road ends here. Long, fixed side corridors are the only routes onward.
    const branchLength = 72;
    box(group, [0, -0.27, 7], [25, 0.5, 24], this.platformTop);
    // Preselected turns commit at this amber centre-lane strip, not at impact.
    box(group, [0, 0.035, TURN_CENTER_OFFSET], [2.35, 0.04, 0.16], this.boostGlow);
    const barrier = new THREE.Group();
    barrier.name = 'ClosedForwardPath';
    group.add(barrier);
    box(barrier, [0, 1.05, -4.65], [9.6, 2.1, 0.35], this.dark);
    for (const x of [-4.65, 0, 4.65]) {
      box(barrier, [x, 1.1, -4.42], [0.07, 2.2, 0.07], this.boostGlow);
    }
    for (const y of [0.15, 2.1]) {
      box(barrier, [0, y, -4.42], [9.6, 0.07, 0.07], this.boostGlow);
    }
    let branchCount = 0;
    for (const side of [-1, 1]) {
      const open = direction === 'both' || (direction === 'left' && side < 0) || (direction === 'right' && side > 0);
      if (open) {
        branchCount += 1;
        const centre = side * (branchLength * 0.5 + 4);
        box(group, [centre, -0.27, 0], [branchLength, 0.5, 9.6], this.platformTop);
        for (const z of [-4.75, -1.4, 1.4, 4.75]) {
          box(group, [centre, 0.02, z], [branchLength, 0.035, 0.055], Math.abs(z) > 4 ? this.glow : this.terrainGlow);
        }
        for (let d = 8; d <= branchLength; d += 8) {
          box(group, [side * d, 0.012, 0], [0.035, 0.02, 9.6], this.terrainGlow);
          for (const z of [-2.8, 0, 2.8]) box(group, [side * (d - 3), 0.025, z], [1.15, 0.025, 0.2], this.terrainGlow);
          for (const z of [-5.12, 5.12]) box(group, [side * d, 0.25, z], [0.12, 0.5, 0.12], this.glow);
        }
      } else {
        box(group, [side * 5.2, 0.7, 0], [0.3, 1.4, 9.6], this.dark);
      }
      const text = open ? (side < 0 ? '←  LEFT PATH' : 'RIGHT PATH  →') : 'NO PATH';
      label(barrier, text, [side * 2.65, 1.25, -4.38], [4.5, 1.05], open ? '#ffd166' : '#526780');
    }
    label(barrier, direction === 'both' ? 'TURN LEFT OR RIGHT' : `TURN ${direction.toUpperCase()}  //  90°`,
      [0, 2.75, -4.4], [7.2, 0.8], '#ffd166');
    group.userData.forwardBarrier = barrier;
    group.userData.branchLength = branchLength;
    group.userData.branchCount = branchCount;
    group.userData.forwardBlocked = true;
  }

  dataShard(group, height) {
    group.position.y = height;
    const crystal = new THREE.Mesh(this.shardGeometry, this.shard);
    crystal.scale.y = 1.35;
    group.add(crystal);
    const ring = new THREE.Mesh(this.ringGeometry, this.shardRing);
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
  }

  powerup(group, kind, height) {
    group.position.y = height;
    const glow = kind === EntityKind.MAGNET ? this.magnetGlow : this.boostGlow;
    const visual = new THREE.Group();
    group.add(visual);
    group.userData.powerupVisual = visual;
    const outerRing = new THREE.Mesh(this.powerupRingGeometry, glow);
    visual.add(outerRing);
    if (kind === EntityKind.MAGNET) {
      // An open, squared horseshoe inside a cyan data field.
      box(visual, [-0.23, 0, 0], [0.13, 0.52, 0.14], glow);
      box(visual, [0.23, 0, 0], [0.13, 0.52, 0.14], glow);
      box(visual, [0, -0.22, 0], [0.52, 0.13, 0.14], glow);
      box(visual, [-0.23, 0.25, 0], [0.18, 0.1, 0.19], this.shard);
      box(visual, [0.23, 0.25, 0], [0.18, 0.1, 0.19], this.shard);
    } else {
      const core = new THREE.Mesh(this.powerupCoreGeometry, glow);
      core.scale.set(0.75, 1.35, 0.75);
      visual.add(core);
      for (const y of [-0.38, 0.38]) {
        const chevron = new THREE.Mesh(this.boostChevronGeometry, glow);
        chevron.position.set(0, y, 0.08);
        visual.add(chevron);
      }
    }
    billboardLabel(group, kind === EntityKind.MAGNET ? 'MAGNET' : 'BOOST', [0, 1.05, 0.03], [2.2, 1.0],
      kind === EntityKind.MAGNET ? '#78e7ff' : '#ffd166');
  }

  advance(entity, distance, delta) {
    entity.position.z += distance;
    entity.userData.spin += delta;
    if (entity.userData.kind === EntityKind.SHARD) {
      entity.rotation.y = entity.userData.spin * 2.4;
      entity.children[0].position.y = Math.sin(entity.userData.spin * 4) * 0.16;
      entity.children[1].rotation.z = entity.userData.spin * 1.6;
    } else if (isPowerupKind(entity.userData.kind)) {
      const visual = entity.userData.powerupVisual;
      visual.rotation.y = entity.userData.spin * 1.4;
      visual.rotation.z = Math.sin(entity.userData.spin * 2) * 0.12;
      visual.position.y = Math.sin(entity.userData.spin * 3) * 0.12;
    }
  }
}

export class ParticlePool {
  constructor(scene, max = 320) {
    this.max = max;
    this.particles = [];
    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({ size: 0.1, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(this.geometry, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.trailAccumulator = 0;
  }

  emit(position, count, burst = false, color = 0x43a5ff) {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count && this.particles.length < this.max; i += 1) {
      const life = burst ? 0.45 + Math.random() * 0.25 : 0.45 + Math.random() * 0.3;
      this.particles.push({
        position: position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.6, 0)),
        velocity: burst ? new THREE.Vector3((Math.random() - 0.5) * 5, Math.random() * 4, (Math.random() - 0.5) * 5) : new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.2, 1.5 + Math.random() * 2),
        life, maxLife: life, burst, tint,
      });
    }
  }

  trail(delta, player) {
    this.trailAccumulator += delta;
    const interval = player.boostActive ? 0.024 : 0.045;
    if (this.trailAccumulator > interval && player.enabled) {
      this.trailAccumulator = 0;
      const position = player.group.position.clone().add(new THREE.Vector3(0, 1.1, 0.35));
      const color = player.boostActive ? 0xffbd59 : player.magnetActive ? 0x59ddff : 0x43a5ff;
      this.emit(position, player.boostActive ? 5 : 2, false, color);
    }
  }

  tick(delta) {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const particle = this.particles[i];
      particle.life -= delta;
      if (particle.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (particle.burst) particle.velocity.y -= 5 * delta;
      particle.position.addScaledVector(particle.velocity, delta);
    }
    this.particles.forEach((particle, index) => {
      const alpha = particle.life / particle.maxLife;
      this.positions[index * 3] = particle.position.x;
      this.positions[index * 3 + 1] = particle.position.y;
      this.positions[index * 3 + 2] = particle.position.z;
      this.colors[index * 3] = particle.tint.r * alpha * 1.5;
      this.colors[index * 3 + 1] = particle.tint.g * alpha * 1.5;
      this.colors[index * 3 + 2] = particle.tint.b * alpha * 1.5;
    });
    this.geometry.setDrawRange(0, this.particles.length);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, window.innerWidth / window.innerHeight, 0.1, 240);
  camera.layers.enable(1); // Character lighting is isolated from the world.
  camera.position.set(1.2, CAMERA.menu_height, CAMERA.menu_distance);
  camera.lookAt(0, 1.35, -7);
  const composer = new EffectComposer(renderer);
  composer.addPass(new CharacterLightingPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    GLOW_STRENGTH, GLOW_RADIUS, GLOW_THRESHOLD,
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { renderer, scene, camera, composer, bloom };
}
