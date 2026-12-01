import './style.css';
import * as THREE from 'three';
import {
  BASE_SPEED, MAX_SPEED, PLAYER_Z, SPAWN_Z, STUMBLE_DURATION,
  BARRIER_ARC_HEIGHTS, BARRIER_ARC_OFFSETS, EntityKind,
  createPattern, resolveObstacleHit, scoreFor, speedForDistance, collidesWith,
} from './gameLogic.js';
import { DigitalWorld, Runner, RecoveryGlyphs, EntityFactory, ParticlePool, createRenderer } from './scene.js';
import { SynthAudio } from './audio.js';
import { loadProgress, saveProgress } from './storage.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const canvas = $('game-canvas');
const audio = new SynthAudio();
const progress = loadProgress();
const testMode = new URLSearchParams(location.search).has('test');

const State = Object.freeze({ MENU: 'menu', RUNNING: 'running', PAUSED: 'paused', GAME_OVER: 'gameover' });
let state = State.MENU;
let renderer;
let scene;
let camera;
let composer;
let bloom;
let world;
let player;
let recoveryGlyphs;
let particles;
let entityRoot;
const factory = new EntityFactory();
let entities = [];
let distance = 0;
let shards = 0;
let score = 0;
let speed = BASE_SPEED;
let nextRowAt = 24;
let rowIndex = 0;
let elapsed = 0;
let menuTime = 0;
let countdownTime = 0;
let toastTime = 0;
let shakeTime = 0;
let stumbleTime = 0;
let flashOpacity = 0;
let lastTime = performance.now();
let pointerStart = null;
let hudFrame = 0;

audio.enabled = progress.sound;

function setState(next) {
  state = next;
  app.dataset.state = next;
}

function formatScore(value) {
  return Math.max(0, Math.floor(value)).toString().padStart(6, '0');
}

function updateSettingsUI() {
  $('sound-button').textContent = `SOUND\u00a0 ${progress.sound ? 'ON' : 'OFF'}`;
  $('sound-button').setAttribute('aria-pressed', String(progress.sound));
  $('motion-button').textContent = `MOTION\u00a0 ${progress.reducedMotion ? 'LOW' : 'FULL'}`;
  $('motion-button').setAttribute('aria-pressed', String(progress.reducedMotion));
}

function showMenu() {
  clearEntities();
  setState(State.MENU);
  player.reset();
  recoveryGlyphs?.reset();
  $('menu-screen').classList.remove('is-hidden');
  $('hud').classList.add('is-hidden');
  $('pause-screen').classList.add('is-hidden');
  $('gameover-screen').classList.add('is-hidden');
  $('touch-controls').classList.add('is-hidden');
  $('menu-best').textContent = formatScore(progress.best);
  countdownTime = 0;
  toastTime = 0;
  shakeTime = 0;
  stumbleTime = 0;
  app.classList.remove('is-stumbling');
  $('toast').classList.remove('is-visible');
}

function startRun() {
  if (!player) return;
  clearEntities();
  distance = 0;
  shards = 0;
  score = 0;
  speed = BASE_SPEED;
  nextRowAt = 24;
  rowIndex = 0;
  elapsed = 0;
  shakeTime = 0;
  stumbleTime = 0;
  app.classList.remove('is-stumbling');
  countdownTime = 2.6;
  player.reset();
  recoveryGlyphs?.reset();
  player.enabled = true;
  setState(State.RUNNING);
  $('menu-screen').classList.add('is-hidden');
  $('hud').classList.remove('is-hidden');
  $('pause-screen').classList.add('is-hidden');
  $('gameover-screen').classList.add('is-hidden');
  updateTouchVisibility();
  updateHUD();
  audio.play('start');
  spawnEntity(EntityKind.SHARD, 1, -28);
  for (let i = 1; i < 5; i += 1) spawnEntity(EntityKind.SHARD, 1, -28 - i * 2.2);
  spawnBarrier(1, -48);
  for (let i = 0; i < 4; i += 1) spawnEntity(EntityKind.SHARD, 0, -59 - i * 2.2);
  spawnEntity(EntityKind.WALL, 1, -72);
  spawnEntity(EntityKind.BEAM, 0, -90);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function pauseRun() {
  if (state !== State.RUNNING) return;
  setState(State.PAUSED);
  $('pause-screen').classList.remove('is-hidden');
  $('touch-controls').classList.add('is-hidden');
  $('resume-button').focus({ preventScroll: true });
  audio.play('click');
}

function resumeRun() {
  if (state !== State.PAUSED) return;
  setState(State.RUNNING);
  $('pause-screen').classList.add('is-hidden');
  updateTouchVisibility();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  audio.play('click');
}

function endRun() {
  if (state !== State.RUNNING) return;
  setState(State.GAME_OVER);
  player.enabled = false;
  recoveryGlyphs?.reset();
  stumbleTime = 0;
  app.classList.remove('is-stumbling');
  shakeTime = progress.reducedMotion ? 0 : 0.45;
  flash(0.24);
  audio.play('hit');
  const oldBest = progress.best;
  progress.best = Math.max(progress.best, score);
  progress.totalShards += shards;
  saveProgress(progress);
  $('hud').classList.add('is-hidden');
  $('touch-controls').classList.add('is-hidden');
  $('gameover-screen').classList.remove('is-hidden');
  $('final-score').textContent = formatScore(score);
  $('final-distance').textContent = `${Math.floor(distance)} m`;
  $('final-shards').textContent = String(shards).padStart(2, '0');
  $('final-best').textContent = formatScore(progress.best);
  $('new-best').classList.toggle('is-hidden', !(score > oldBest && score > 0));
  $('retry-button').focus({ preventScroll: true });
}

function spawnEntity(kind, lane, z = SPAWN_Z, height = 1.15) {
  const entity = factory.create(kind, lane, z, height);
  entityRoot.add(entity);
  entities.push(entity);
  return entity;
}

function spawnBarrier(lane, z = SPAWN_Z) {
  spawnEntity(EntityKind.BARRIER, lane, z);
  for (let i = 0; i < BARRIER_ARC_OFFSETS.length; i += 1) {
    spawnEntity(EntityKind.SHARD, lane, z + BARRIER_ARC_OFFSETS[i], BARRIER_ARC_HEIGHTS[i]);
  }
}

function spawnPattern() {
  let pattern = Math.floor(Math.random() * 9);
  if (rowIndex < 2) pattern = [0, 6, 7][rowIndex];
  rowIndex += 1;
  for (const item of createPattern(pattern)) spawnEntity(item.kind, item.lane, item.z, item.y);
}

function clearEntities() {
  for (const entity of entities) {
    entityRoot?.remove(entity);
    // Geometry and materials are shared by design; do not dispose them here.
  }
  entities = [];
}

function collectShard(entity) {
  shards += 1;
  score = scoreFor(distance, shards);
  const position = entity.position.clone();
  particles.emit(position, 18, true);
  entityRoot.remove(entity);
  entities.splice(entities.indexOf(entity), 1);
  audio.play('pickup');
  flash(0.055);
  if (shards % 10 === 0) showToast(`DATA CHAIN  × ${String(shards).padStart(2, '0')}`);
}

function handleObstacleHit() {
  const result = resolveObstacleHit(stumbleTime);
  if (result.gameOver) {
    endRun();
    return;
  }
  stumbleTime = result.stumbleTime;
  shakeTime = progress.reducedMotion ? 0 : 0.65;
  flash(progress.reducedMotion ? 0.12 : 0.32);
  audio.play('hit');
  showToast('CONNECTION UNSTABLE // NEXT HIT LOST', 2.4);
  updateHUD();
}

function updateEntities(travel, delta) {
  for (let i = entities.length - 1; i >= 0; i -= 1) {
    const entity = entities[i];
    const previousZ = entity.position.z;
    factory.advance(entity, travel, delta);
    if (entity.position.z > 13) {
      entityRoot.remove(entity);
      entities.splice(i, 1);
      continue;
    }
    if (entity.userData.checked) continue;
    const crossedPlayer = previousZ <= PLAYER_Z && entity.position.z >= PLAYER_Z;
    if (!crossedPlayer) continue;
    entity.userData.checked = true;
    const dx = Math.abs(entity.position.x - player.group.position.x);
    if (entity.userData.kind === EntityKind.SHARD) {
      const dy = Math.abs(player.group.position.y + 1.1 - entity.position.y);
      if (dx < 0.9 && dy < 1.5) collectShard(entity);
      continue;
    }
    if (dx < 1.02 && !player.invulnerable && collidesWith(entity.userData.kind, {
      y: player.group.position.y,
      slideTime: player.slideTime,
    })) {
      handleObstacleHit();
      if (state !== State.RUNNING) return;
    }
  }
}

function updateCamera(delta) {
  const smoothing = 1 - Math.exp(-delta * 4);
  if (state === State.MENU) {
    const targetX = 1.2 + Math.sin(menuTime * 0.16) * (progress.reducedMotion ? 0 : 0.3);
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetX, 1 - Math.exp(-delta * 2));
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, 4.8, 1 - Math.exp(-delta * 2));
    camera.lookAt(0, 1.35, -7);
    return;
  }
  const laneFollow = camera.aspect < 0.8 ? 0.85 : 0.17;
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, player.group.position.x * laneFollow, smoothing);
  camera.position.y = THREE.MathUtils.lerp(camera.position.y, 5.1 + player.group.position.y * 0.14, 1 - Math.exp(-delta * 5));
  camera.fov = THREE.MathUtils.lerp(camera.fov, 62 + ((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)) * 5, 1 - Math.exp(-delta * 2));
  camera.updateProjectionMatrix();
  let shakeX = 0;
  let shakeY = 0;
  if (shakeTime > 0) {
    shakeTime = Math.max(0, shakeTime - delta);
    shakeX = (Math.random() - 0.5) * shakeTime * 0.25;
    shakeY = (Math.random() - 0.5) * shakeTime * 0.2;
  }
  if (stumbleTime > 0 && !progress.reducedMotion) {
    // A low tremor persists until recovery; the initial impact shake is stronger.
    const instability = 0.02 * (0.4 + 0.6 * (stumbleTime / STUMBLE_DURATION));
    shakeX += (Math.random() - 0.5) * instability * 2;
    shakeY += (Math.random() - 0.5) * instability * 1.5;
  }
  camera.lookAt(player.group.position.x * laneFollow + shakeX, 1.25 + player.group.position.y * 0.1 + shakeY, -7);
}

function updateHUD() {
  // output.value also replaces visible text; use textContent alone to preserve units/padding.
  $('score').textContent = formatScore(score);
  $('distance').textContent = `${Math.floor(distance).toString().padStart(4, '0')} m`;
  $('shards').textContent = String(shards).padStart(2, '0');
  $('speed').textContent = `${speed.toFixed(1)} m/s`;
  $('speed-fill').style.width = `${((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)) * 100}%`;
  const unstable = stumbleTime > 0 && state === State.RUNNING;
  app.classList.toggle('is-stumbling', unstable);
  $('signal-status').classList.toggle('is-unstable', unstable);
  $('signal-label').textContent = unstable ? `CONNECTION UNSTABLE // ${Math.ceil(stumbleTime)}s` : 'SIGNAL STABLE';
}

function showToast(text, duration = 1.2) {
  $('toast').textContent = text;
  $('toast').classList.add('is-visible');
  toastTime = duration;
}

function flash(amount) {
  flashOpacity = Math.max(flashOpacity, amount);
}

function updateOverlayEffects(delta) {
  if (countdownTime > 0 && state === State.RUNNING) {
    countdownTime -= delta;
    $('countdown').textContent = countdownTime > 1.65 ? 'JACK IN' : countdownTime > 0.75 ? 'FOLLOW THE SIGNAL' : countdownTime > 0 ? 'RUN.' : '';
  } else if (state !== State.RUNNING) {
    $('countdown').textContent = '';
  }
  if (toastTime > 0) {
    toastTime -= delta;
    if (toastTime <= 0) $('toast').classList.remove('is-visible');
  }
  flashOpacity = THREE.MathUtils.lerp(flashOpacity, 0, 1 - Math.exp(-delta * 9));
  const unstable = stumbleTime > 0 && state !== State.MENU && state !== State.GAME_OVER;
  const recoveryPulse = unstable
    ? progress.reducedMotion ? 0.025 : 0.025 + 0.035 * (0.5 + 0.5 * Math.sin(performance.now() * 0.006))
    : 0;
  $('impact-flash').style.opacity = Math.max(flashOpacity, recoveryPulse).toFixed(3);
}

function updateTouchVisibility() {
  const touchLayout = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 || window.innerWidth <= 760;
  $('touch-controls').classList.toggle('is-hidden', state !== State.RUNNING || !touchLayout);
}

function moveLane(direction) {
  if (state !== State.RUNNING) return;
  if (player.move(direction)) audio.play('move');
}

function jump() {
  if (state === State.RUNNING && player.jump()) audio.play('jump');
}

function slide() {
  if (state === State.RUNNING && player.slide()) audio.play('slide');
}

function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (state === State.MENU) {
    menuTime += delta;
    world.advance(delta * 2.2, delta);
    player.tick(delta, 0, menuTime);
    particles.tick(delta);
  } else if (state === State.RUNNING) {
    elapsed += delta;
    stumbleTime = Math.max(0, stumbleTime - delta);
    speed = speedForDistance(distance);
    const travel = speed * delta;
    distance += travel;
    score = scoreFor(distance, shards);
    world.advance(travel, delta);
    player.tick(delta, speed, elapsed);
    updateEntities(travel, delta);
    recoveryGlyphs.update(delta, stumbleTime > 0, progress.reducedMotion);
    if (state === State.RUNNING && distance >= nextRowAt) {
      spawnPattern();
      const spacing = THREE.MathUtils.lerp(24, 17, (speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED));
      nextRowAt = distance + spacing;
    }
    particles.trail(delta, player);
    particles.tick(delta);
    hudFrame += 1;
    if (hudFrame % 3 === 0) updateHUD();
  } else if (state === State.GAME_OVER) {
    world.advance(0, delta);
    player.tick(delta, 0, elapsed);
    particles.tick(delta);
  }
  if (state !== State.PAUSED) updateCamera(delta);
  updateOverlayEffects(delta);
  composer.render();
}

function bindControls() {
  $('start-button').addEventListener('click', startRun);
  $('retry-button').addEventListener('click', startRun);
  $('pause-restart-button').addEventListener('click', startRun);
  $('pause-button').addEventListener('click', pauseRun);
  $('resume-button').addEventListener('click', resumeRun);
  $('pause-menu-button').addEventListener('click', () => { showMenu(); audio.play('click'); });
  $('gameover-menu-button').addEventListener('click', () => { showMenu(); audio.play('click'); });
  $('sound-button').addEventListener('click', () => {
    progress.sound = !progress.sound;
    audio.enabled = progress.sound;
    updateSettingsUI();
    saveProgress(progress);
    audio.play('click');
  });
  $('motion-button').addEventListener('click', () => {
    progress.reducedMotion = !progress.reducedMotion;
    world.reducedMotion = progress.reducedMotion;
    updateSettingsUI();
    saveProgress(progress);
    audio.play('click');
  });
  const touchActions = [
    ['touch-left', () => moveLane(-1)], ['touch-right', () => moveLane(1)],
    ['touch-jump', jump], ['touch-slide', slide],
  ];
  for (const [id, action] of touchActions) {
    $(id).addEventListener('pointerdown', (event) => { event.preventDefault(); action(); });
  }
  window.addEventListener('keydown', (event) => {
    const controlled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'];
    if (controlled.includes(event.code)) event.preventDefault();
    if (event.repeat) return;
    if (event.code === 'Escape' || event.code === 'KeyP') {
      event.preventDefault();
      if (state === State.RUNNING) pauseRun();
      else if (state === State.PAUSED) resumeRun();
      return;
    }
    if (event.code === 'Enter') {
      if (state === State.MENU || state === State.GAME_OVER) startRun();
      else if (state === State.PAUSED) resumeRun();
      return;
    }
    if (event.code === 'KeyR' && state !== State.MENU) { startRun(); return; }
    if (state !== State.RUNNING) return;
    if (event.code === 'KeyA' || event.code === 'ArrowLeft') moveLane(-1);
    if (event.code === 'KeyD' || event.code === 'ArrowRight') moveLane(1);
    if (event.code === 'KeyW' || event.code === 'ArrowUp' || event.code === 'Space') jump();
    if (event.code === 'KeyS' || event.code === 'ArrowDown') slide();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (event) => {
    if (state !== State.RUNNING) return;
    pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointerStart || pointerStart.id !== event.pointerId) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    if (Math.hypot(dx, dy) > 50) {
      handleSwipe(dx, dy);
      pointerStart = null;
    }
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!pointerStart || pointerStart.id !== event.pointerId) return;
    handleSwipe(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
    pointerStart = null;
  });
  canvas.addEventListener('pointercancel', () => { pointerStart = null; });
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === State.RUNNING && !testMode) pauseRun();
  });
  window.addEventListener('blur', () => {
    if (state === State.RUNNING && !testMode) pauseRun();
  });
}

function handleSwipe(dx, dy) {
  if (state !== State.RUNNING || Math.hypot(dx, dy) < 24) return;
  if (Math.abs(dx) > Math.abs(dy)) moveLane(dx > 0 ? 1 : -1);
  else if (dy < 0) jump();
  else slide();
}

function resize() {
  if (!renderer) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
  renderer.setSize(width, height);
  composer.setSize(width, height);
  updateTouchVisibility();
}

function installTestHooks() {
  if (!testMode) return;
  window.__MATRIX_RUNNER__ = {
    getSnapshot: () => {
      const headScreen = player.head.getWorldPosition(new THREE.Vector3()).project(camera);
      const centerScreen = player.group.position.clone().add(new THREE.Vector3(0, player.height * 0.5, 0)).project(camera);
      return {
        state, distance, shards, score, speed, stumbleTime, shakeTime, flashOpacity,
        screenFlashOpacity: Number($('impact-flash').style.opacity), entityCount: entities.length,
        player: {
          lane: player.lane, x: player.group.position.x, y: player.group.position.y, slideTime: player.slideTime,
          slideDirection: player.slideDirection,
          bodyTilt: player.visual.rotation.x, bodyYaw: player.visual.rotation.y, headTilt: player.headPivot.rotation.x,
          leftKnee: player.leftLeg.userData.lowerPivot.rotation.x,
          rightKnee: player.rightLeg.userData.lowerPivot.rotation.x,
          leftThigh: player.leftLeg.rotation.x, rightThigh: player.rightLeg.rotation.x,
          leftHipRoll: player.leftLeg.rotation.z, rightHipRoll: player.rightLeg.rotation.z,
          leftArm: player.leftArm.rotation.x, rightArm: player.rightArm.rotation.x,
          leftElbow: player.leftArm.userData.lowerPivot.rotation.x,
          rightElbow: player.rightArm.userData.lowerPivot.rotation.x,
        },
        renderer: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
        visual: {
          rainStreams: world.streams.length, runnerHead: player.head.geometry.type,
          runnerHeight: player.height, headRadius: player.headRadius,
          recoveryGlyphs: {
            visible: recoveryGlyphs.group.visible,
            count: recoveryGlyphs.visibleCount(),
            sampleY: recoveryGlyphs.glyphs[0].sprite.position.y,
          },
          runnerScreen: {
            headX: headScreen.x, headY: headScreen.y,
            centerX: centerScreen.x, centerY: centerScreen.y,
          },
        },
        best: progress.best,
      };
    },
    start: startRun,
    pause: pauseRun,
    resume: resumeRun,
    menu: showMenu,
    move: moveLane,
    jump,
    slide,
    spawn: (kind, lane = 1, z = PLAYER_Z, height = 1.15) => spawnEntity(kind, lane, z, height),
    spawnPattern: (pattern) => createPattern(pattern).map((item) => {
      const entity = spawnEntity(item.kind, item.lane, item.z, item.y);
      return { kind: item.kind, lane: item.lane, y: entity.position.y, z: entity.position.z };
    }),
    clearEntities,
    setPlayer: ({ lane, x, y, slideTime, invulnerable }) => {
      if (lane !== undefined) player.lane = lane;
      if (x !== undefined) player.group.position.x = x;
      if (y !== undefined) player.group.position.y = y;
      if (slideTime !== undefined) player.slideTime = slideTime;
      if (invulnerable !== undefined) player.invulnerable = invulnerable;
    },
    setDistance: (value) => {
      distance = Math.max(0, Number(value) || 0);
      nextRowAt = distance + 24;
    },
    setStumbleTime: (value) => {
      stumbleTime = Math.max(0, Number(value) || 0);
      updateHUD();
    },
  };
}

async function init() {
  try {
    await document.fonts.ready;
    const rendering = createRenderer(canvas);
    renderer = rendering.renderer;
    scene = rendering.scene;
    camera = rendering.camera;
    composer = rendering.composer;
    bloom = rendering.bloom;
    world = new DigitalWorld(scene);
    world.reducedMotion = progress.reducedMotion;
      player = new Runner(scene);
      recoveryGlyphs = new RecoveryGlyphs(player.group);
      particles = new ParticlePool(scene);
    entityRoot = new THREE.Group();
    scene.add(entityRoot);
    updateSettingsUI();
    bindControls();
    showMenu();
    installTestHooks();
    composer.render();
    $('loading-screen').classList.add('is-ready');
    setTimeout(() => $('loading-screen').classList.add('is-hidden'), 600);
    lastTime = performance.now();
    requestAnimationFrame(animate);
  } catch (error) {
    console.error('Unable to initialize Matrix Runner:', error);
    $('loading-screen').classList.add('is-hidden');
    $('error-screen').classList.remove('is-hidden');
  }
}

init();
