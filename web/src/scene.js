import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { EntityKind, GRAVITY, JUMP_VELOCITY, LANES, SPAWN_Z, isPowerupKind } from './gameLogic.js';

const GREEN = 0x42ff91;
const PALE = 0xc6ffdd;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_SPHERE = new THREE.SphereGeometry(1, 18, 14);
const RAIN_PLANE = new THREE.PlaneGeometry(1, 1);
const SHATTER_GEOMETRY = new THREE.TetrahedronGeometry(1, 0);
const GLYPHS = '01アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワンΞΣΦΨΩ';
const RUNNER_HEIGHT = 2.75 * 0.75;
const HEAD_RADIUS = 0.35;
const BODY_SCALE = (RUNNER_HEIGHT - HEAD_RADIUS * 2) / (2.4 - HEAD_RADIUS);
const HEAD_Y = RUNNER_HEIGHT - HEAD_RADIUS;
const HEAD_OFFSET = HEAD_Y - 2.06 * BODY_SCALE;
const JUMP_STRIDE_ANGLE = 0.72;
const JUMP_LEAD_KNEE_BEND = -0.12;
const JUMP_TRAIL_KNEE_BEND = -0.68;
const bodyY = (value) => value * BODY_SCALE;

function material(color, emissive = 0x000000, intensity = 0, roughness = 0.65) {
  return new THREE.MeshStandardMaterial({
    color, emissive, emissiveIntensity: intensity, roughness, metalness: 0.3,
  });
}

function neon(color = GREEN, intensity = 2) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
}

function box(parent, position, size, mat) {
  const mesh = new THREE.Mesh(UNIT_BOX, mat);
  mesh.position.set(...position);
  mesh.scale.set(...size);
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
    this.random = seededRandom();
    this.chunks = [];
    this.streams = [];
    this.rainMaps = [];
    this.reducedMotion = false;
    this.mats = {
      floor: material(0x03120e, 0x00140b, 0.5, 0.78),
      dark: material(0x020906, 0x000000, 0, 0.9),
      building: material(0x020d0a, 0x00170d, 0.45, 0.9),
      edge: neon(0x28ff7d, 1.8),
      dim: neon(0x0b6d3a, 1.1),
      window: neon(0x13bd61, 1.35),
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
  }

  setupLighting() {
    this.scene.background = new THREE.Color(0x010806);
    this.scene.fog = new THREE.FogExp2(0x031b11, 0.013);
    const ambient = new THREE.HemisphereLight(0x7dffb2, 0x010604, 1.05);
    this.scene.add(ambient);
    const key = new THREE.DirectionalLight(0x8affbb, 1.25);
    key.position.set(-8, 18, 10);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x0cff72, 0.7);
    rim.position.set(10, 7, -20);
    this.scene.add(rim);
  }

  createChunk(index) {
    const chunk = new THREE.Group();
    chunk.name = `Sector${index}`;
    box(chunk, [0, -0.3, 0], [9.6, 0.55, 24], this.mats.floor);
    for (const x of [-4.75, -1.4, 1.4, 4.75]) {
      box(chunk, [x, 0.005, 0], [0.035, 0.025, 24], Math.abs(x) < 4 ? this.mats.dim : this.mats.edge);
    }
    for (const z of [-11.8, 0, 11.8]) box(chunk, [0, 0.008, z], [9.6, 0.018, 0.035], this.mats.dim);
    for (const lane of LANES) {
      for (const z of [-8, 0, 8]) box(chunk, [lane, 0.018, z], [0.2, 0.022, 1.15], this.mats.dim);
    }
    for (const side of [-1, 1]) {
      box(chunk, [side * 5.05, -0.8, 0], [0.35, 1.25, 24], this.mats.dark);
      box(chunk, [side * 5.15, 0.18, 0], [0.06, 0.08, 24], this.mats.edge);
      for (const z of [-10, -5, 0, 5, 10]) box(chunk, [side * 5.15, 0.05, z], [0.12, 0.38, 0.12], this.mats.dim);
      this.createCitySide(chunk, side, index);
    }
    return chunk;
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
    // Share a small texture pool so the denser rain stays inexpensive on mobile.
    const materials = [];
    for (let variant = 0; variant < 18; variant += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 1024;
      const context = canvas.getContext('2d');
      const length = 20 + Math.floor(this.random() * 9);
      const spacing = 1024 / length;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = `${38 + Math.floor(this.random() * 9)}px DotGothic, monospace`;
      for (let j = 0; j < length; j += 1) {
        const alpha = Math.max(0.12, 1 - j / length);
        context.fillStyle = j === 0 ? '#e1ffea' : `rgba(42, 255, 123, ${alpha})`;
        context.shadowColor = '#20ff77';
        context.shadowBlur = j === 0 ? 12 : 3;
        const glyph = GLYPHS[Math.floor(this.random() * GLYPHS.length)];
        context.fillText(glyph, 48, j * spacing + spacing * 0.5);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapT = THREE.RepeatWrapping;
      texture.offset.y = this.random();
      this.rainMaps.push({ texture, speed: 0.045 + this.random() * 0.065 });
      materials.push([0.14, 0.32, 0.62].map((opacity) => new THREE.MeshBasicMaterial({
        map: texture, transparent: true, opacity, depthWrite: false, fog: false,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      })));
    }

    // Side streams frame the runner; the deeper curtain fills the skyline.
    for (let i = 0; i < 192; i += 1) {
      const deep = i >= 108;
      const variant = i % materials.length;
      const brightness = deep ? Math.floor(this.random() * 2) : 1 + Math.floor(this.random() * 2);
      const stream = new THREE.Mesh(RAIN_PLANE, materials[variant][brightness]);
      const side = i % 2 === 0 ? -1 : 1;
      const curtainWidth = this.random() < 0.65 ? 18 : 44;
      const x = deep ? (this.random() - 0.5) * curtainWidth : side * (6 + this.random() * 13);
      const y = 3 + this.random() * 15;
      const z = deep ? -26 - this.random() * 116 : -150 + this.random() * 162;
      stream.position.set(x, y, z);
      stream.scale.set(0.65 + this.random() * 0.6, 12 + this.random() * 12, 1);
      stream.rotation.y = deep ? 0 : side * -0.08;
      this.scene.add(stream);
      this.streams.push({ mesh: stream, speed: 2.2 + this.random() * 4.8, resetY: 17 + this.random() * 12 });
    }
  }

  createHorizon() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const context = canvas.getContext('2d');
    context.textAlign = 'center';
    context.fillStyle = '#43ff93';
    context.shadowColor = '#20ff77';
    context.shadowBlur = 18;
    context.font = '20px "DejaVu Mono", monospace';
    context.fillText('S I M U L A T I O N   0 7', 256, 104);
    context.fillStyle = '#1b7b45';
    context.font = '12px "DejaVu Mono", monospace';
    context.fillText('REALITY IS JUST ANOTHER STREAM', 256, 139);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(18, 9), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    sign.position.set(0, 9, -155);
    this.scene.add(sign);
  }

  advance(distance, delta) {
    for (const chunk of this.chunks) {
      chunk.position.z += distance;
      if (chunk.position.z > 36) chunk.position.z -= 24 * this.chunks.length;
    }
    for (const stream of this.streams) {
      stream.mesh.position.z += distance * 0.35;
      if (stream.mesh.position.z > 14) stream.mesh.position.z -= 164;
      if (!this.reducedMotion) {
        stream.mesh.position.y -= stream.speed * delta;
        if (stream.mesh.position.y < -12) stream.mesh.position.y = stream.resetY;
      }
    }
    if (!this.reducedMotion) {
      for (const rain of this.rainMaps) rain.texture.offset.y -= delta * rain.speed;
    }
  }
}

export class Runner {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.position.set(0, 0, 4);
    scene.add(this.group);
    this.visual = new THREE.Group();
    this.group.add(this.visual);
    this.lane = 1;
    this.verticalVelocity = 0;
    this.slideTime = 0;
    this.slideDirection = -1;
    this.runTime = 0;
    this.enabled = false;
    this.invulnerable = false;
    this.height = RUNNER_HEIGHT;
    this.headRadius = HEAD_RADIUS;
    // Ivory ceramic armor, a graphite pressure suit, and orange power conduits.
    this.bodyMat = material(0xe9eee8, 0x302d25, 0.18, 0.34);
    this.bodyMat.metalness = 0.22;
    this.suitMat = material(0x111b1c, 0x03110f, 0.18, 0.72);
    this.suitMat.metalness = 0.16;
    this.accentMat = material(0xff682e, 0xc9370d, 1.15, 0.3);
    this.accentMat.metalness = 0.28;
    this.visorMat = material(0x061416, 0x063b35, 0.62, 0.12);
    this.visorMat.metalness = 0.85;
    this.armorPanels = [];
    this.shatterRoot = new THREE.Group();
    this.shatterRoot.name = 'Shattered runner armor';
    this.shatterRoot.visible = false;
    scene.add(this.shatterRoot);
    this.shatterPieces = [];
    this.shatterActive = false;
    this.shatterTime = 0;
    this.build();
  }

  armor(mesh) {
    this.armorPanels.push(mesh);
    return mesh;
  }

  armorCylinder(parent, position, topRadius, bottomRadius, height, mat, depthScale = 0.85) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(topRadius, bottomRadius, height, 8), mat);
    mesh.position.set(...position);
    mesh.scale.z = depthScale;
    parent.add(mesh);
    return this.armor(mesh);
  }

  build() {
    this.torso = this.armorCylinder(this.visual, [0, bodyY(1.56), 0], 0.29, 0.2, 0.68 * BODY_SCALE, this.bodyMat, 0.66);
    this.torso.name = 'Layered ceramic torso';
    // Separate floating plates keep the silhouette human rather than robotic.
    this.armor(box(this.visual, [0, bodyY(1.6), -0.16], [0.39, 0.4 * BODY_SCALE, 0.065], this.bodyMat));
    this.backpack = box(this.visual, [0, bodyY(1.57), 0.165], [0.3, 0.44 * BODY_SCALE, 0.105], this.suitMat);
    this.backpack.name = 'Illuminated power spine';
    this.armor(box(this.visual, [0, bodyY(1.57), 0.224], [0.18, 0.32 * BODY_SCALE, 0.025], this.visorMat));
    for (const x of [-0.105, 0.105]) {
      box(this.visual, [x, bodyY(1.57), 0.247], [0.026, 0.3 * BODY_SCALE, 0.018], this.accentMat);
    }
    box(this.visual, [0, bodyY(1.25), 0.02], [0.38, 0.055, 0.26], this.accentMat);
    sphere(this.visual, [0, bodyY(1.06), 0], [0.23, 0.15, 0.17], this.suitMat);
    this.armor(sphere(this.visual, [0, bodyY(1.08), 0.11], [0.19, 0.12, 0.08], this.bodyMat));
    this.armorCylinder(this.visual, [0, bodyY(2.01), 0], 0.105, 0.115, 0.16, this.suitMat, 1);

    // The original head volume is retained as a closed, human-sized helmet.
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, bodyY(2.06), 0);
    this.visual.add(this.headPivot);
    this.head = sphere(this.headPivot, [0, HEAD_OFFSET, 0], HEAD_RADIUS, this.bodyMat);
    this.head.name = 'Cybernetic helmet';
    this.visor = sphere(this.headPivot, [0, HEAD_OFFSET + 0.035, -0.294], [0.295, 0.14, 0.105], this.visorMat);
    this.visor.name = 'Wraparound dark visor';
    for (const x of [-0.326, 0.326]) {
      sphere(this.headPivot, [x, HEAD_OFFSET + 0.01, 0], [0.045, 0.115, 0.13], this.suitMat);
      sphere(this.headPivot, [x * 1.015, HEAD_OFFSET + 0.01, 0.015], [0.018, 0.055, 0.055], this.accentMat);
    }
    box(this.headPivot, [0, HEAD_OFFSET + 0.02, 0.327], [0.22, 0.15, 0.035], this.suitMat);
    box(this.headPivot, [0, HEAD_OFFSET + 0.025, 0.35], [0.04, 0.09, 0.018], this.accentMat);
    const helmetBand = new THREE.Mesh(new THREE.TorusGeometry(0.315, 0.018, 8, 32), this.suitMat);
    helmetBand.rotation.x = Math.PI / 2;
    helmetBand.position.set(0, HEAD_OFFSET - 0.13, 0);
    this.headPivot.add(helmetBand);

    this.leftArm = this.limb([-0.32, bodyY(1.94), 0], false);
    this.rightArm = this.limb([0.32, bodyY(1.94), 0], false);
    this.leftLeg = this.limb([-0.16, bodyY(1.01), 0], true);
    this.rightLeg = this.limb([0.16, bodyY(1.01), 0], true);

    const warmLight = new THREE.PointLight(0xffa36b, 8, 7, 2);
    warmLight.position.set(0, 2.6, 1.6);
    this.group.add(warmLight);
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.58, depthWrite: false });
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(0.64, 32), shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.group.add(this.shadow);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff6a32, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.745, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.group.add(this.ring);
    this.powerupRingMaterial = new THREE.MeshBasicMaterial({
      color: 0x59ddff, transparent: true, opacity: 0.72, depthWrite: false,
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
  }

  limb(position, leg) {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    this.visual.add(pivot);
    const upperLength = (leg ? 0.43 : 0.35) * BODY_SCALE;
    const lowerLength = (leg ? 0.43 : 0.34) * BODY_SCALE;
    const radius = leg ? 0.09 : 0.076;
    const upper = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius, upperLength - radius * 2, 5, 12), this.suitMat,
    );
    upper.position.y = -upperLength * 0.5;
    pivot.add(upper);
    this.armorCylinder(pivot, [0, -upperLength * 0.43, 0], radius * 1.34, radius * 1.08,
      upperLength * 0.64, this.bodyMat, 0.88);
    box(pivot, [0, -upperLength * 0.43, radius * 0.93], [radius * 0.42, upperLength * 0.38, 0.025], this.accentMat);
    sphere(pivot, [0, 0, 0], radius * 1.4, this.suitMat);
    this.armor(sphere(pivot, [0, -0.025, 0], leg ? [radius * 1.3, radius * 0.95, radius * 1.15]
      : [radius * 1.72, radius * 1.12, radius * 1.45], this.bodyMat));

    const lowerPivot = new THREE.Group();
    lowerPivot.position.y = -upperLength;
    lowerPivot.rotation.x = leg ? -0.08 : -0.3;
    pivot.add(lowerPivot);
    sphere(lowerPivot, [0, 0, 0], radius * 1.18, this.suitMat);
    this.armor(sphere(lowerPivot, [0, -0.018, -radius * 0.72],
      [radius * 1.18, radius * 0.88, radius * 0.62], this.bodyMat));
    const lower = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius * 0.9, lowerLength - radius * 1.8, 5, 12), this.suitMat,
    );
    lower.position.y = -lowerLength * 0.5;
    lowerPivot.add(lower);
    this.armorCylinder(lowerPivot, [0, -lowerLength * 0.5, 0], radius * 1.13, radius * 0.88,
      lowerLength * 0.68, this.bodyMat, 0.86);
    box(lowerPivot, [0, -lowerLength * 0.48, radius * 0.83], [radius * 0.36, lowerLength * 0.38, 0.022], this.accentMat);

    if (leg) {
      const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.18, 5, 12), this.suitMat);
      foot.rotation.x = Math.PI / 2;
      foot.position.set(0, -lowerLength - 0.025, -0.1);
      foot.name = 'Armored running boot';
      lowerPivot.add(foot);
      box(lowerPivot, [0, -lowerLength - 0.09, -0.11], [0.19, 0.035, 0.32], this.accentMat);
      this.armor(box(lowerPivot, [0, -lowerLength + 0.005, 0.025], [0.17, 0.12, 0.16], this.bodyMat));
      pivot.userData.boot = foot;
    } else {
      const glove = sphere(lowerPivot, [0, -lowerLength - 0.012, 0], [0.095, 0.115, 0.088], this.suitMat);
      glove.name = 'Graphite glove';
      this.armorCylinder(lowerPivot, [0, -lowerLength + 0.045, 0], 0.094, 0.086, 0.065, this.accentMat, 1);
      pivot.userData.glove = glove;
    }
    pivot.userData.lowerPivot = lowerPivot;
    return pivot;
  }

  clearShatter() {
    for (const piece of this.shatterPieces) this.shatterRoot.remove(piece.mesh);
    this.shatterPieces = [];
    this.shatterActive = false;
    this.shatterTime = 0;
    this.shatterRoot.visible = false;
  }

  shatter(reducedMotion = false) {
    this.clearShatter();
    this.group.updateMatrixWorld(true);
    const sources = [];
    this.visual.traverse((node) => { if (node.isMesh) sources.push(node); });
    // Weight the broad helmet and torso so every body region contributes fragments.
    const weightedSources = [...sources];
    for (let i = 0; i < 10; i += 1) weightedSources.push(this.head);
    for (let i = 0; i < 8; i += 1) weightedSources.push(this.torso);
    weightedSources.push(this.visor, this.backpack);
    const center = this.group.position.clone().add(new THREE.Vector3(0, this.height * 0.48, 0));
    const motionScale = reducedMotion ? 0.35 : 1;
    for (let i = 0; i < 96; i += 1) {
      const source = weightedSources[i % weightedSources.length];
      if (!source.geometry.boundingBox) source.geometry.computeBoundingBox();
      const bounds = source.geometry.boundingBox;
      const local = new THREE.Vector3(
        THREE.MathUtils.lerp(bounds.min.x, bounds.max.x, Math.random()),
        THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, Math.random()),
        THREE.MathUtils.lerp(bounds.min.z, bounds.max.z, Math.random()),
      );
      const position = source.localToWorld(local);
      const mesh = new THREE.Mesh(SHATTER_GEOMETRY, source.material);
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
      if (piece.mesh.position.y < 0.035) {
        piece.mesh.position.y = 0.035;
        if (piece.velocity.y < 0) piece.velocity.y *= -0.28;
        piece.velocity.x *= 0.78;
        piece.velocity.z *= 0.78;
      }
    }
  }

  reset() {
    this.clearShatter();
    this.visual.visible = true;
    this.shadow.visible = true;
    this.ring.visible = true;
    this.lane = 1;
    this.group.position.set(0, 0, 4);
    this.verticalVelocity = 0;
    this.slideTime = 0;
    this.slideDirection = -1;
    this.enabled = false;
    this.invulnerable = false;
    this.visual.rotation.set(0, 0, 0);
    this.visual.position.set(0, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);
    this.powerupTime = 0;
    this.magnetActive = false;
    this.boostActive = false;
    this.powerupRing.visible = false;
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
    this.powerupRingMaterial.color.setHex(boostActive ? 0xffbd59 : 0x59ddff);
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
    if (!this.enabled || this.group.position.y > 0.02) return false;
    this.verticalVelocity = JUMP_VELOCITY;
    this.slideTime = 0;
    return true;
  }

  slide() {
    if (!this.enabled) return false;
    if (this.group.position.y > 0.05) {
      this.verticalVelocity = Math.min(this.verticalVelocity, -15);
      return false;
    }
    if (this.lane !== 1) this.slideDirection = this.lane === 0 ? -1 : 1;
    this.slideTime = 0.78;
    return true;
  }

  tick(delta, speed, time = 0) {
    this.runTime += delta * (this.enabled ? 7.5 + speed * 0.12 : 1.4);
    const smoothing = 1 - Math.exp(-delta * 15);
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, LANES[this.lane], smoothing);
    if (this.enabled && (this.group.position.y > 0 || this.verticalVelocity > 0)) {
      this.verticalVelocity -= GRAVITY * delta;
      this.group.position.y += this.verticalVelocity * delta;
      if (this.group.position.y <= 0) {
        this.group.position.y = 0;
        this.verticalVelocity = 0;
      }
    }
    this.slideTime = Math.max(0, this.slideTime - delta);
    const sliding = this.slideTime > 0;
    const airborne = this.enabled && !sliding && (this.group.position.y > 0.02 || Math.abs(this.verticalVelocity) > 0.01);
    const running = this.enabled && this.group.position.y < 0.05 && !sliding;
    const swing = running ? Math.sin(this.runTime) * 0.85 : 0;
    const poseBlend = 1 - Math.exp(-delta * 20);
    const mirrorSlide = sliding && this.slideDirection > 0;
    const raiseLeft = sliding && mirrorSlide;
    const raiseRight = sliding && !mirrorSlide;
    const leftThighTarget = airborne ? -JUMP_STRIDE_ANGLE : raiseLeft ? 1.35 : sliding ? 0.55 : -swing * 0.72;
    const rightThighTarget = airborne ? JUMP_STRIDE_ANGLE : raiseRight ? 1.35 : sliding ? 0.55 : swing * 0.72;
    const leftShinTarget = airborne ? JUMP_TRAIL_KNEE_BEND : raiseLeft ? -1.65 : sliding ? 0.05 : running ? -0.08 - Math.max(0, swing) * 0.72 : -0.08;
    const rightShinTarget = airborne ? JUMP_LEAD_KNEE_BEND : raiseRight ? -1.65 : sliding ? 0.05 : running ? -0.08 - Math.max(0, -swing) * 0.72 : -0.08;
    const leftHipTarget = raiseLeft ? -0.55 : 0;
    const rightHipTarget = raiseRight ? 0.55 : 0;
    const leftArmTarget = sliding ? (mirrorSlide ? -0.7 : -0.5) : swing;
    const rightArmTarget = sliding ? (mirrorSlide ? -0.5 : -0.7) : -swing;
    const leftElbowTarget = sliding ? (mirrorSlide ? -0.55 : -0.45) : -0.3 - Math.max(0, -swing) * 0.25;
    const rightElbowTarget = sliding ? (mirrorSlide ? -0.45 : -0.55) : -0.3 - Math.max(0, swing) * 0.25;

    // Positive body tilt sends the feet forward and shoulders back.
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

    // Tuck the head forward relative to the reclined torso, not head-first.
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, sliding ? -1.4 : 0, poseBlend);
    const targetTilt = sliding ? 1.0 : this.enabled ? 0.1 : 0;
    this.visual.rotation.x = THREE.MathUtils.lerp(this.visual.rotation.x, targetTilt, poseBlend);
    const targetYaw = sliding ? this.slideDirection : running ? Math.sin(this.runTime) * 0.035 : 0;
    this.visual.rotation.y = THREE.MathUtils.lerp(this.visual.rotation.y, targetYaw, poseBlend);
    const targetY = sliding ? 0.16 : running ? Math.abs(Math.sin(this.runTime)) * 0.035 : this.enabled ? 0 : Math.sin(time * 1.2) * 0.025;
    this.visual.position.y = THREE.MathUtils.lerp(this.visual.position.y, targetY, 1 - Math.exp(-delta * 15));
    this.visual.rotation.z = THREE.MathUtils.lerp(this.visual.rotation.z, (LANES[this.lane] - this.group.position.x) * -0.07, 1 - Math.exp(-delta * 10));
    this.shadow.position.y = -this.group.position.y + 0.035;
    this.ring.position.y = -this.group.position.y + 0.04;
    const shadowScale = 1 - Math.min(this.group.position.y * 0.1, 0.45);
    this.shadow.scale.setScalar(shadowScale);
    this.ring.scale.setScalar(1 + Math.sin(time * 3) * 0.07);
  }
}

const labelCache = new Map();
function labelTexture(text, color = '#76ffad') {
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
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ map: labelTexture(text, color), transparent: true, depthWrite: false }));
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function billboardLabel(parent, text, position, size, color) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: labelTexture(text, color), transparent: true, depthWrite: false, depthTest: false, fog: false,
  }));
  sprite.position.set(...position);
  sprite.scale.set(size[0], size[1], 1);
  sprite.renderOrder = 4;
  parent.add(sprite);
  return sprite;
}

const recoveryTextureCache = new Map();
function recoveryGlyphTexture(glyph) {
  if (recoveryTextureCache.has(glyph)) return recoveryTextureCache.get(glyph);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = '72px DotGothic, monospace';
  context.fillStyle = '#74ffad';
  context.shadowColor = '#35ff8b';
  context.shadowBlur = 8;
  context.fillText(glyph, 64, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  recoveryTextureCache.set(glyph, texture);
  return texture;
}

export class RecoveryGlyphs {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.visible = false;
    parent.add(this.group);
    this.glyphs = [];
    this.time = 0;
    const characters = ['0', '1', 'ア', 'イ', 'カ', 'キ', 'Σ', 'Ψ', 'Ω', 'シ'];
    characters.forEach((character, index) => {
      const material = new THREE.SpriteMaterial({
        map: recoveryGlyphTexture(character), transparent: true, opacity: 0,
        depthWrite: false, depthTest: false, fog: false, blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(0.3, 0.3, 1);
      sprite.renderOrder = 6;
      this.group.add(sprite);
      this.glyphs.push({ sprite, phase: index / characters.length, angle: index * 2.4 });
    });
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

export class EntityFactory {
  constructor() {
    this.dark = material(0x03140c, 0x002d15, 0.5);
    this.glow = neon(0x35ff8b, 1.8);
    this.danger = neon(0xb4ff38, 1.7);
    this.shard = neon(0xc4ffe6, 2.2);
    this.shardGeometry = new THREE.OctahedronGeometry(0.43, 0);
    this.ringGeometry = new THREE.TorusGeometry(0.38, 0.025, 8, 32);
    this.powerupRingGeometry = new THREE.TorusGeometry(0.52, 0.035, 8, 40);
    this.powerupCoreGeometry = new THREE.OctahedronGeometry(0.32, 0);
    this.magnetGlow = neon(0x59ddff, 2.1);
    this.boostGlow = neon(0xffbd59, 2.1);
  }

  create(kind, lane, z = SPAWN_Z, height = 1.15) {
    const group = new THREE.Group();
    group.position.set(LANES[lane], 0, z);
    group.userData = { kind, lane, spin: Math.random() * 4 };
    if (kind === EntityKind.BARRIER) this.barrier(group);
    if (kind === EntityKind.BEAM) this.beam(group);
    if (kind === EntityKind.WALL) this.wall(group);
    if (kind === EntityKind.SHARD) this.dataShard(group, height);
    if (isPowerupKind(kind)) this.powerup(group, kind, height);
    return group;
  }

  barrier(group) {
    box(group, [0, 0.5, 0], [2.15, 0.9, 0.52], this.dark);
    for (const x of [-1.03, 1.03]) box(group, [x, 0.52, 0], [0.07, 1.05, 0.58], this.glow);
    for (const y of [0.12, 0.48, 0.9]) box(group, [0, y, 0.29], [2.12, 0.055, 0.04], this.glow);
    label(group, '↑   ↑   ↑', [0, 0.51, 0.325], [1.6, 0.65]);
  }

  beam(group) {
    for (const x of [-1.04, 1.04]) {
      box(group, [x, 1.3, 0], [0.13, 2.6, 0.2], this.dark);
      box(group, [x, 1.3, 0.12], [0.04, 2.6, 0.04], this.glow);
    }
    box(group, [0, 1.55, 0], [2.18, 0.55, 0.48], this.danger);
    box(group, [0, 1.93, 0], [2.25, 0.06, 0.56], this.glow);
    label(group, 'TRACE', [0, 1.56, 0.255], [1.55, 0.52], '#102208');
  }

  wall(group) {
    box(group, [0, 1.5, 0], [2.2, 3, 0.65], this.dark);
    for (const x of [-1.06, 1.06]) box(group, [x, 1.5, 0.35], [0.055, 3, 0.04], this.glow);
    for (const y of [0.1, 0.65, 1.2, 1.75, 2.3, 2.9]) box(group, [0, y, 0.35], [2.16, 0.035, 0.04], this.glow);
    for (const x of [-0.65, 0, 0.65]) box(group, [x, 1.5, 0.35], [0.025, 2.8, 0.04], this.glow);
    label(group, 'ACCESS\nDENIED', [0, 1.6, 0.39], [1.65, 0.9]);
  }

  dataShard(group, height) {
    group.position.y = height;
    const crystal = new THREE.Mesh(this.shardGeometry, this.shard);
    crystal.scale.y = 1.35;
    group.add(crystal);
    const ring = new THREE.Mesh(this.ringGeometry, this.glow);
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
        const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.38, 3), glow);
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

  emit(position, count, burst = false, color = 0x40ffa6) {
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
      const color = player.boostActive ? 0xffbd59 : player.magnetActive ? 0x59ddff : 0x40ffa6;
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
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 240);
  camera.position.set(1.2, 4.8, 12.5);
  camera.lookAt(0, 1.35, -7);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.62, 0.55, 0.7);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { renderer, scene, camera, composer, bloom };
}
