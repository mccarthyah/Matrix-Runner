import './style.css';
import * as THREE from 'three';
import {
  BASE_SPEED, MAX_SPEED, PLAYER_Z, SPAWN_Z, STUMBLE_DURATION,
  BARRIER_ARC_HEIGHTS, BARRIER_ARC_OFFSETS, BOOST_MULTIPLIER, STANDARD_PATTERN_COUNT,
  BASE_PATTERN_COUNT, TURN_PATTERN_START, JUMP_PAD_VELOCITY,
  DEATH_DURATION, DEATH_SLOW_SCALE, REDUCED_DEATH_DURATION, TURN_INPUT_DISTANCE,
  TURN_BARRIER_OFFSET, TURN_CENTER_OFFSET,
  CAMERA_TURN_DURATION, TURN_TRAVEL_SCALE, MAGNET_PULL, MAGNET_RANGE, MAGNET_COLLECT_RADIUS, EntityKind,
  AREA_TRANSITION_LEAD, AREA_TRANSITION_LENGTH, FIRST_AREA_TRANSITION_AT,
  areaTransitionProgress, createPattern, createPostTurnConnectorRows, createPostTurnDetailRows, createPostTurnExitRow, deathTimeScale, isObstacleKind, isPowerupKind, powerupDuration, powerupForRow,
  resolveObstacleHit, resolveTurn, scoreFor, speedForDistance, collidesWith, laneForX,
  hitsRaisedPlatformSide, supportHeightAt, terrainDepth, turnEase, nextAreaDistance, nextTurnDistance, wouldLeaveCauseway,
  baseRowSpacing, jumpPadTerrainExtra,
} from './gameLogic.js';
import {
  AREA_PROFILES, DigitalWorld, Runner, RecoveryGlyphs, EntityFactory, ParticlePool, createRenderer,
  loadRunnerModel, loadCharacterModel, loadMenuIdleClip,
} from './scene.js';
import { SynthAudio } from './audio.js';
import { loadProgress, saveProgress } from './storage.js';
import { CAMERA, INPUT, CHARACTERS, isUnlocked, characterById, licenseUrl } from './characters.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const canvas = $('game-canvas');
const audio = new SynthAudio();
const progress = loadProgress();
const testMode = new URLSearchParams(location.search).has('test');
// Ship the CC BY notice with the production bundle and keep the visible menu
// credit functional on both GitHub Pages and local previews.
function syncCharacterCredit(character) {
  $('character-credit').textContent = character.credit;
  $('character-credit').href = licenseUrl(character);
}

const State = Object.freeze({ MENU: 'menu', RUNNING: 'running', DYING: 'dying', PAUSED: 'paused', GAME_OVER: 'gameover' });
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
let courseRoot;
let entityRoot;
let courseHeading = 0;
let cameraHeading = 0;
let turnCount = 0;
let lastTurnDirection = 0;
let lastTurnAutomatic = false;
let activeTurn = null;
const factory = new EntityFactory();
let entities = [];
let distance = 0;
let shards = 0;
let score = 0;
let speed = BASE_SPEED;
let nextRowAt = 24;
let nextTurnAt = Number.POSITIVE_INFINITY;
let nextAreaAt = Number.POSITIVE_INFINITY;
let areaTransition = null;
let areaNotBefore = 0;
let rowTerrainExtra = 0;
let rowIndex = 0;
let elapsed = 0;
let menuTime = 0;
let countdownTime = 0;
let toastTime = 0;
let shakeTime = 0;
let stumbleTime = 0;
let magnetTime = 0;
let boostTime = 0;
let deathTime = 0;
let deathScale = 1;
let deathOldBest = 0;
let smashedObstacles = 0;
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

function resetPowerups() {
  magnetTime = 0;
  boostTime = 0;
  player?.updatePowerups(0, false, false, true);
  app.classList.remove('is-magnetized', 'is-boosting');
}

function updateAreaHUD() {
  if (areaTransition) {
    const target = AREA_PROFILES[areaTransition.targetIndex];
    $('area-label').textContent = distance < areaTransition.startAt
      ? `${target.code} // LINK IN ${Math.ceil(areaTransition.startAt - distance)} M`
      : `${world.area.name} → ${target.name} // ${Math.round(areaTransition.progress * 100)}%`;
  } else {
    $('area-label').textContent = `${world.area.code} // ${world.area.name}`;
  }
}

function updateAreaDirector() {
  if (!areaTransition && Number.isFinite(nextAreaAt) && !hasPendingTurn()
    && distance >= Math.max(areaNotBefore, nextAreaAt - AREA_TRANSITION_LEAD)) {
    const startAt = distance <= nextAreaAt ? nextAreaAt : distance + AREA_TRANSITION_LEAD;
    const targetIndex = (world.areaIndex + 1) % AREA_PROFILES.length;
    areaTransition = { targetIndex, startAt, progress: 0, started: false };
    // Reserve the whole straightaway before creating its gates. A junction can
    // neither spawn nor resolve inside the approach/transition section.
    if (Number.isFinite(nextTurnAt)) {
      nextTurnAt = Math.max(nextTurnAt, startAt + AREA_TRANSITION_LENGTH + 180);
    }
    world.createAreaTransition(targetIndex, startAt, distance);
    showToast(`${AREA_PROFILES[targetIndex].name} // TRANSITION AHEAD`, 1.5);
  }
  if (!areaTransition) return;
  areaTransition.progress = areaTransitionProgress(distance, areaTransition.startAt);
  if (distance >= areaTransition.startAt) {
    if (!areaTransition.started) {
      areaTransition.started = true;
      showToast(`${AREA_PROFILES[areaTransition.targetIndex].name} // LINKING`, 1.2);
    }
    world.setAreaTransition(areaTransition.targetIndex, areaTransition.progress);
  }
  if (areaTransition.progress >= 1) {
    const targetIndex = areaTransition.targetIndex;
    areaTransition = null;
    world.setArea(targetIndex);
    nextAreaAt = nextAreaDistance(distance);
    showToast(`${world.area.name} // ONLINE`, 1.4);
  }
  updateAreaHUD();
}

function resetCourse() {
  courseRoot.position.set(0, 0, 0);
  courseRoot.quaternion.identity();
  courseRoot.updateMatrixWorld(true);
  courseHeading = 0;
  cameraHeading = 0;
  turnCount = 0;
  lastTurnDirection = 0;
  lastTurnAutomatic = false;
  activeTurn = null;
  areaTransition = null;
  nextAreaAt = Number.POSITIVE_INFINITY;
  areaNotBefore = 0;
  player.turnYaw = 0;
  world.setArea(0);
  updateAreaHUD();
  world.setForwardLimit(null);
  camera.position.set(1.2, CAMERA.menu_height, CAMERA.menu_distance);
  camera.lookAt(0, 1.35, -7);
}

function beginTurn(direction, junction, automatic = false) {
  const index = entities.indexOf(junction);
  if (index >= 0) entities.splice(index, 1);
  // Never carry pre-spawned rows onto the new heading. The complete exit is
  // built before the camera swings, with its hazards exactly 75 metres away.
  clearEntities();
  player.lane = 1;
  player.group.position.x = 0;
  // The route turns exactly 90 degrees now; only the camera eases afterward.
  scene.attach(junction);
  junction.userData.worldFixed = true;
  junction.userData.forwardBarrier.visible = false;
  const angle = -direction * Math.PI * 0.5;
  const pivot = player.group.getWorldPosition(new THREE.Vector3());
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
  const relativeOrigin = courseRoot.position.clone().sub(pivot).applyQuaternion(rotation);
  courseRoot.position.copy(pivot).add(relativeOrigin);
  courseRoot.quaternion.premultiply(rotation);
  courseRoot.updateMatrixWorld(true);
  courseHeading += angle;
  turnCount += 1;
  areaNotBefore = distance + 180;
  nextTurnAt = nextTurnDistance(distance);
  lastTurnDirection = direction;
  lastTurnAutomatic = automatic;
  activeTurn = {
    entity: junction, direction, elapsed: 0, progress: 0,
    cameraStart: cameraHeading, cameraTarget: courseHeading,
  };
  spawnPattern(true);
  scheduleNextRow();
  world.setForwardLimit(null);
  showToast(automatic
    ? `BOOST // ${direction < 0 ? 'LEFT' : 'RIGHT'} AUTO-TURN`
    : `${direction < 0 ? 'LEFT' : 'RIGHT'} TURN // 90°`, 1.2);
  audio.play('move');
}

function updateTurn(delta, travel) {
  if (!activeTurn) {
    player.turnYaw = 0;
    return;
  }
  const turn = activeTurn;
  turn.elapsed += delta;
  const linearProgress = Math.min(1, turn.elapsed / CAMERA_TURN_DURATION);
  const progress = turnEase(linearProgress);
  turn.progress = progress;
  cameraHeading = THREE.MathUtils.lerp(turn.cameraStart, turn.cameraTarget, progress);
  turn.entity.position.add(new THREE.Vector3(0, 0, travel).applyAxisAngle(new THREE.Vector3(0, 1, 0), courseHeading));
  player.turnYaw = -turn.direction * Math.sin(progress * Math.PI) * 0.24;

  if (linearProgress >= 1) {
    cameraHeading = turn.cameraTarget;
    // The junction is behind the runner once the reveal completes. Remove it
    // now rather than relying on a later travel frame to clean it up.
    turn.entity.parent?.remove(turn.entity);
    turn.entity.userData.ownedGeometry?.dispose();
    activeTurn = null;
    player.turnYaw = 0;
  }
}

function hasPendingTurn() {
  return Boolean(activeTurn) || entities.some((entity) => entity.userData.kind === EntityKind.TURN && !entity.userData.checked);
}

function updateJunctionVisibility() {
  if (activeTurn) return;
  const junction = entities.find((entity) => entity.userData.kind === EntityKind.TURN && !entity.userData.checked);
  world.setForwardLimit(junction ? junction.position.z - TURN_BARRIER_OFFSET : null);
}

/**
 * Rebuild the runner with another character's asset.
 *
 * Alternate characters are baked with the same five clip names on their own bone
 * names, so the only thing that changes is the loaded GLB. The old visual is
 * removed so the two skeletons cannot both drive the same Runner.
 */
let activeCharacter = null;

/**
 * Detach the current runner from the scene and drop its GPU resources.
 *
 * Every swap used to leave the previous group parented to the course, so choosing
 * the original character left a frozen copy of the alternate standing in the
 * middle lane. Unparenting is the part that matters; the mixer is stopped so a
 * still-referenced action cannot keep posing a detached rig.
 */
function teardownRunner() {
  if (!player) return;
  player.mixer?.stopAllAction();
  recoveryGlyphs?.reset();
  const parent = player.group.parent;
  if (parent) parent.remove(player.group);
  player.group.visible = false;
  player.group.traverse((node) => {
    if (node.isSkinnedMesh) {
      node.skeleton?.dispose();
      // A shared skeleton is disposed once; the second call is a no-op in three.
      node.skeleton = null;
    }
    if (node.geometry) node.geometry.dispose();
    const material = node.material;
    if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
    else if (material) material.dispose();
  });
  player = null;
}

/**
 * Attach the character's menu idle (the `MenuIdle` clip baked from
 * Idle-for-main.fbx) to a loaded character asset, so buildImported can offer
 * it as an action. A missing clip is not an error: the menu then keeps the
 * character's built-in Idle.
 */
async function attachMenuIdle(asset, character) {
  if (!asset || !character?.menuIdleUrl) return;
  const clip = await loadMenuIdleClip(character.menuIdleUrl);
  if (clip && !asset.animations.some((animation) => animation.name === 'MenuIdle')) {
    asset.animations.push(clip);
  }
}

async function applyCharacter(id) {
  const character = characterById(id);
  const asset = character.url ? await loadCharacterModel(character.url) : await loadRunnerModel();
  await attachMenuIdle(asset, character);
  const previous = player;
  // Remove the outgoing rig BEFORE building the replacement, or the old group
  // stays parented and renders as a frozen copy in the lane.
  teardownRunner();
  player = new Runner(courseRoot, asset);
  // Keep the live pose across the swap so a mid-run change never teleports the
  // runner to the lane centre or drops him out of a slide.
  if (previous) {
    player.group.position.copy(previous.group.position);
    player.lane = previous.lane;
    player.slideTime = previous.slideTime;
    player.verticalVelocity = previous.verticalVelocity;
    player.grounded = previous.grounded;
    player.enabled = previous.enabled;
    // A swap must not spin the runner around: keep whichever way the
    // outgoing runner was facing (menu face or down-course).
    player.menuPresentation = previous.menuPresentation;
    player.menuYaw = previous.menuYaw;
    player.visual.rotation.y = previous.visual.rotation.y;
  }
  recoveryGlyphs = new RecoveryGlyphs(player.group);
  activeCharacter = character;
  syncCharacterCredit(character);
  return player;
}

function renderCharacterPicker() {
  const host = $('character-options');
  if (!host) return;
  host.textContent = '';
  for (const character of CHARACTERS) {
    const unlocked = isUnlocked(character, progress);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'character-option';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(progress.character === character.id));
    button.disabled = !unlocked;
    button.dataset.character = character.id;
    const label = document.createElement('span');
    label.textContent = character.name;
    const subtitle = document.createElement('span');
    subtitle.className = 'character-subtitle';
    subtitle.textContent = unlocked ? character.subtitle : character.unlockLabel;
    button.append(label, subtitle);
    button.addEventListener('click', async () => {
      if (!unlocked || progress.character === character.id) return;
      audio.play('click');
      progress.character = character.id;
      saveProgress(progress);
      await applyCharacter(character.id);
      renderCharacterPicker();
    });
    host.append(button);
  }
}

function showMenu() {
  clearEntities();
  resetCourse();
  setState(State.MENU);
  player.reset();
  // Face the camera so the character's face is visible in the menu, idling
  // with the MenuIdle clip baked from Idle-for-main.fbx.
  player.setMenuPresentation(true);
  recoveryGlyphs?.reset();
  $('menu-screen').classList.remove('is-hidden');
  $('hud').classList.add('is-hidden');
  $('pause-screen').classList.add('is-hidden');
  $('gameover-screen').classList.add('is-hidden');
  $('touch-controls').classList.add('is-hidden');
  $('menu-best').textContent = formatScore(progress.best);
  renderCharacterPicker();
  countdownTime = 0;
  deathTime = 0;
  deathScale = 1;
  toastTime = 0;
  shakeTime = 0;
  stumbleTime = 0;
  smashedObstacles = 0;
  resetPowerups();
  app.classList.remove('is-stumbling');
  $('toast').classList.remove('is-visible');
}

function startRun() {
  if (!player) return;
  clearEntities();
  resetCourse();
  distance = 0;
  shards = 0;
  score = 0;
  speed = BASE_SPEED;
  nextRowAt = testMode ? Number.POSITIVE_INFINITY : 24;
  nextTurnAt = testMode ? Number.POSITIVE_INFINITY : nextTurnDistance(0);
  nextAreaAt = testMode ? Number.POSITIVE_INFINITY : FIRST_AREA_TRANSITION_AT;
  rowTerrainExtra = 0;
  rowIndex = 0;
  elapsed = 0;
  shakeTime = 0;
  stumbleTime = 0;
  smashedObstacles = 0;
  resetPowerups();
  app.classList.remove('is-stumbling');
  countdownTime = 2.6;
  deathTime = 0;
  deathScale = 1;
  player.reset();
  recoveryGlyphs?.reset();
  player.enabled = true;
  // Stop facing the camera: tick() damps menuYaw to zero, so the character
  // turns away from the screen and breaks into the run.
  player.setMenuPresentation(false);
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
  setState(State.DYING);
  deathTime = 0;
  deathScale = 1;
  deathOldBest = progress.best;
  player.enabled = false;
  player.shatter(progress.reducedMotion, 0);
  recoveryGlyphs?.reset();
  stumbleTime = 0;
  toastTime = 0;
  $('toast').classList.remove('is-visible');
  $('countdown').textContent = '';
  resetPowerups();
  app.classList.remove('is-stumbling');
  shakeTime = progress.reducedMotion ? 0 : 0.45;
  flash(0.24);
  audio.play('hit');
  progress.best = Math.max(progress.best, score);
  progress.totalShards += shards;
  saveProgress(progress);
  $('touch-controls').classList.add('is-hidden');
  $('gameover-screen').classList.add('is-hidden');
  updateHUD();
}

function finishEndRun() {
  if (state !== State.DYING) return;
  setState(State.GAME_OVER);
  $('hud').classList.add('is-hidden');
  $('gameover-screen').classList.remove('is-hidden');
  $('final-score').textContent = formatScore(score);
  $('final-distance').textContent = `${Math.floor(distance)} m`;
  $('final-shards').textContent = String(shards).padStart(2, '0');
  $('final-best').textContent = formatScore(progress.best);
  $('new-best').classList.toggle('is-hidden', !(score > deathOldBest && score > 0));
  $('retry-button').focus({ preventScroll: true });
}

function spawnEntity(kind, lane, z = SPAWN_Z, height, length, startHeight = 0, turn = '') {
  const entity = factory.create(kind, lane, z, height, length, startHeight, turn);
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

function spawnPattern(postTurnExit = false, includeContinuation = true) {
  const scheduledTurn = !postTurnExit && !areaTransition && distance >= nextTurnAt ? TURN_PATTERN_START + (turnCount % 3) : null;
  if (scheduledTurn !== null) nextTurnAt = Number.POSITIVE_INFINITY;
  let pattern = scheduledTurn ?? Math.floor(Math.random() * (postTurnExit ? BASE_PATTERN_COUNT : STANDARD_PATTERN_COUNT));
  if (scheduledTurn === null && rowIndex < 2) pattern = [0, 6, 7][rowIndex];
  const powerup = powerupForRow(rowIndex);
  rowIndex += 1;
  const generated = createPattern(pattern, Math.random, powerup, speed);
  const exitRows = postTurnExit
    ? [...createPostTurnExitRow(generated), ...createPostTurnDetailRows(Math.random)]
    : generated;
  let continuation = null;
  let continuationPattern = null;
  if (postTurnExit && includeContinuation) {
    // Build the first ordinary row now, not one interval after the camera turn.
    // It remains at the normal origin so subsequent row spacing stays unchanged.
    continuationPattern = Math.floor(Math.random() * STANDARD_PATTERN_COUNT);
    const continuationPowerup = powerupForRow(rowIndex);
    rowIndex += 1;
    continuation = createPattern(continuationPattern, Math.random, continuationPowerup, speed);
  }
  const rows = continuation
    ? [...exitRows, ...createPostTurnConnectorRows(exitRows, continuation), ...continuation]
    : exitRows;
  // Additional safe exit detail must not delay the ordinary director cadence.
  rowTerrainExtra = Math.max(
    Math.max(0, terrainDepth(continuation ?? generated) - 17),
    jumpPadTerrainExtra(continuationPattern ?? pattern, speed),
  );
  for (const item of rows) {
    spawnEntity(item.kind, item.lane, item.z, item.y, item.length, item.startY, item.turn);
  }
}

function scheduleNextRow() {
  nextRowAt = distance + baseRowSpacing(speed) + rowTerrainExtra;
}

function clearEntities() {
  if (activeTurn) {
    activeTurn.entity.parent?.remove(activeTurn.entity);
    activeTurn.entity.userData.ownedGeometry?.dispose();
    activeTurn = null;
  }
  for (const entity of entities) {
    entity.parent?.remove(entity);
    entity.userData.ownedGeometry?.dispose();
    // Shared geometry and materials remain owned by the factory.
  }
  entities = [];
  player.turnYaw = 0;
  world?.setForwardLimit(null);
}

function removeEntity(entity) {
  entity.parent?.remove(entity);
  entity.userData.ownedGeometry?.dispose();
  const index = entities.indexOf(entity);
  if (index >= 0) entities.splice(index, 1);
}

function collectPowerup(entity) {
  const kind = entity.userData.kind;
  const duration = powerupDuration(kind);
  if (kind === EntityKind.MAGNET) magnetTime = duration;
  if (kind === EntityKind.BOOST) boostTime = duration;
  speed = speedForDistance(distance, boostTime);
  player.updatePowerups(0, magnetTime > 0, boostTime > 0, progress.reducedMotion);
  const position = entity.position.clone();
  removeEntity(entity);
  particles.emit(position, 28, true, kind === EntityKind.MAGNET ? 0x59ddff : 0xffbd59);
  flash(0.12);
  audio.play('powerup');
  showToast(kind === EntityKind.MAGNET ? 'MAGNET // DATA ATTRACTION' : 'BOOST // OVERCLOCK + INVULNERABLE', 1.8);
  updateHUD();
}

function smashObstacle(entity) {
  const position = entity.position.clone().add(new THREE.Vector3(0, 1, 0));
  removeEntity(entity);
  smashedObstacles += 1;
  particles.emit(position, 30, true, 0xffbd59);
  flash(0.075);
  audio.play('smash');
}

function collectShard(entity) {
  shards += 1;
  score = scoreFor(distance, shards);
  const position = entity.position.clone();
  particles.emit(position, 18, true);
  removeEntity(entity);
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
    const kind = entity.userData.kind;
    const previousZ = entity.position.z;
    factory.advance(entity, travel, delta);
    if (kind === EntityKind.SHARD && magnetTime > 0) {
      const distanceAhead = PLAYER_Z - entity.position.z;
      if (distanceAhead >= 0 && distanceAhead <= MAGNET_RANGE) {
        // Home on the runner's chest in all three axes. Leaning on X/Y alone
        // only pulled shards into the player's lane, where they scrolled past
        // as a column instead of flying into the body.
        //
        // The chest is a world-space bone position, but shards live in course
        // space: a junction rotates the course root by 90 degrees. Mixing the two
        // spaces sends the pull sideways, and because the world offset grows with
        // a shard's height the error reads as "worse when the shard is higher".
        // Converting the target into course space keeps the pull identical from
        // any heading.
        const target = entityRoot.worldToLocal(player.magnetTarget());
        const offset = target.sub(entity.position);
        const distance = offset.length();
        if (distance < MAGNET_COLLECT_RADIUS) {
          collectShard(entity);
          continue;
        }
        const pull = 1 - Math.exp(-delta * MAGNET_PULL);
        entity.position.add(offset.multiplyScalar(pull));
      }
    }
    if (entity.position.z > 13) {
      removeEntity(entity);
      continue;
    }
    const dx = Math.abs(entity.position.x - player.group.position.x);
    if (kind === EntityKind.TURN) {
      const previousBarrierZ = previousZ - TURN_BARRIER_OFFSET;
      const barrierZ = entity.position.z - TURN_BARRIER_OFFSET;
      const crossedBarrier = previousBarrierZ <= PLAYER_Z && barrierZ >= PLAYER_Z;
      const reachedCenter = entity.position.z + TURN_CENTER_OFFSET >= PLAYER_Z;
      const result = resolveTurn(entity.userData.turn, entity.userData.selectedTurn, boostTime > 0);
      if (reachedCenter && result.valid && !entity.userData.checked) {
        entity.userData.checked = true;
        beginTurn(result.direction, entity, result.automatic);
        return;
      }
      // Without Boost, invalid or missing input still meets the real barrier.
      // A late valid selection before impact turns instead of being ignored.
      if (crossedBarrier && !entity.userData.checked) {
        endRun();
        showToast('BARRIER IMPACT // SIGNAL LOST', 1.8);
        return;
      }
      continue;
    }
    const crossedPlayer = previousZ <= PLAYER_Z && entity.position.z >= PLAYER_Z;
    if (kind === EntityKind.JUMP_PAD) {
      if (crossedPlayer && !entity.userData.checked) {
        entity.userData.checked = true;
        if (dx < 1.02 && player.launch(JUMP_PAD_VELOCITY)) {
          audio.play('jump');
          showToast('LAUNCH // HIGH ARC', 1.2);
          particles.emit(player.group.position.clone().add(new THREE.Vector3(0, 0.2, 0)), 18, true, 0x67ffac);
        }
      }
      continue;
    }
    if ((kind === EntityKind.PLATFORM || kind === EntityKind.RUNWAY) && !entity.userData.checked) {
      const halfLength = entity.userData.length * 0.5;
      const crossedNearEdge = previousZ + halfLength <= PLAYER_Z && entity.position.z + halfLength >= PLAYER_Z;
      if (crossedNearEdge) {
        entity.userData.checked = true;
        const hitSide = dx < 1.02 && player.group.position.y < entity.userData.height - 0.12;
        if (hitSide && boostTime <= 0 && !player.invulnerable) {
          handleObstacleHit();
          if (state !== State.RUNNING) return;
        }
      }
    }
    if (!crossedPlayer) continue;
    if (kind === EntityKind.SHARD || isPowerupKind(kind)) {
      const dy = Math.abs(player.group.position.y + 1.1 - entity.position.y);
      if (dx < 0.9 && dy < 1.5) {
        if (kind === EntityKind.SHARD) collectShard(entity);
        else collectPowerup(entity);
      }
      continue;
    }
    if (!isObstacleKind(kind) || entity.userData.checked) continue;
    entity.userData.checked = true;
    const collision = dx < 1.02 && collidesWith(kind, {
      y: player.group.position.y,
      slideTime: player.slideTime,
    });
    if (collision && boostTime > 0) {
      smashObstacle(entity);
      continue;
    }
    if (collision && !player.invulnerable) {
      handleObstacleHit();
      if (state !== State.RUNNING) return;
    }
  }
}

let inspectCamera = null;

function updateCamera(delta) {
  const smoothing = 1 - Math.exp(-delta * (activeTurn ? 12 : 4));
  if (inspectCamera) {
    const origin = player.group.getWorldPosition(new THREE.Vector3());
    camera.position.copy(origin).add(inspectCamera.offset);
    camera.lookAt(origin.x, origin.y + inspectCamera.lookY, origin.z);
    return;
  }
  if (state === State.MENU) {
    const targetX = 1.2 + Math.sin(menuTime * 0.16) * (progress.reducedMotion ? 0 : 0.3);
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetX, 1 - Math.exp(-delta * 2));
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, CAMERA.menu_height, 1 - Math.exp(-delta * 2));
    camera.lookAt(0, 1.35, -7);
    return;
  }
  const laneFollow = camera.aspect < 0.8 ? 0.92 : 0.17;
  const centre = courseRoot.localToWorld(new THREE.Vector3(0, 0, PLAYER_Z));
  const runnerPosition = player.group.getWorldPosition(new THREE.Vector3());
  const base = centre.clone().lerp(runnerPosition, laneFollow);
  const highArcLift = Math.max(0, runnerPosition.y - 2) * 0.55;
  const cameraOffset = new THREE.Vector3(0, CAMERA.height + runnerPosition.y * 0.14 + highArcLift - base.y, CAMERA.chase_distance)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), cameraHeading);
  camera.position.lerp(base.clone().add(cameraOffset), smoothing);
  camera.fov = THREE.MathUtils.lerp(camera.fov, CAMERA.fov + ((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)) * 5, 1 - Math.exp(-delta * 2));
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
  const lookOffset = new THREE.Vector3(shakeX, 1.25 + runnerPosition.y * 0.1 + highArcLift - base.y + shakeY, -11)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), cameraHeading);
  camera.lookAt(base.clone().add(lookOffset));
}

function updateHUD() {
  // output.value also replaces visible text; use textContent alone to preserve units/padding.
  $('score').textContent = formatScore(score);
  $('distance').textContent = `${Math.floor(distance).toString().padStart(4, '0')} m`;
  $('shards').textContent = String(shards).padStart(2, '0');
  $('speed').textContent = `${speed.toFixed(1)} m/s`;
  $('speed-fill').style.width = `${Math.min(100, ((speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)) * 100)}%`;
  const powerupsVisible = state !== State.MENU && state !== State.DYING && state !== State.GAME_OVER;
  for (const [kind, remaining] of [[EntityKind.MAGNET, magnetTime], [EntityKind.BOOST, boostTime]]) {
    const active = remaining > 0 && powerupsVisible;
    $(`${kind}-status`).classList.toggle('is-hidden', !active);
    $(`${kind}-time`).textContent = `${Math.ceil(remaining)}s`;
    $(`${kind}-fill`).style.width = `${(remaining / powerupDuration(kind)) * 100}%`;
  }
  app.classList.toggle('is-magnetized', magnetTime > 0 && state === State.RUNNING);
  app.classList.toggle('is-boosting', boostTime > 0 && state === State.RUNNING);
  const unstable = stumbleTime > 0 && state === State.RUNNING;
  app.classList.toggle('is-stumbling', unstable);
  $('signal-status').classList.toggle('is-unstable', unstable);
  $('signal-label').textContent = unstable ? `CONNECTION UNSTABLE // ${Math.ceil(stumbleTime)}s` : 'SIGNAL STABLE';
  updateAreaHUD();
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
  const unstable = stumbleTime > 0 && state !== State.MENU && state !== State.DYING && state !== State.GAME_OVER;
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
  if (state !== State.RUNNING || activeTurn) return;
  const junction = entities.find((entity) => entity.userData.kind === EntityKind.TURN
    && !entity.userData.checked
    && entity.position.z - TURN_BARRIER_OFFSET >= PLAYER_Z - TURN_INPUT_DISTANCE
    && entity.position.z - TURN_BARRIER_OFFSET <= PLAYER_Z + 0.75);
  if (junction) {
    junction.userData.selectedTurn = direction;
    showToast(`${direction < 0 ? 'LEFT' : 'RIGHT'} PATH // SELECTED`, 0.9);
    audio.play('move');
    return;
  }
  // Course boundaries are not ordinary obstacles: Boost cannot excuse driving
  // beyond the causeway. The first attempt destabilizes; a repeated hit is fatal.
  if (wouldLeaveCauseway(player.lane, direction)) {
    handleObstacleHit();
    return;
  }
  if (!player.move(direction)) return;
  const hitSide = hitsRaisedPlatformSide(entities, player.lane, PLAYER_Z, player.group.position.y);
  if (hitSide && boostTime <= 0 && !player.invulnerable) {
    handleObstacleHit();
    return;
  }
  audio.play('move');
}

function jump() {
  if (state === State.RUNNING && player.jump()) audio.play('jump');
}

function slide() {
  if (state === State.RUNNING && player.slide()) audio.play('slide');
}

function animate(now) {
  requestAnimationFrame(animate);
  // A RAF timestamp may precede initialization's performance.now() by a few
  // milliseconds. Never let that first negative step advance timers backwards.
  const delta = Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
  lastTime = now;
  if (state === State.MENU) {
    menuTime += delta;
    world.advance(delta * 2.2, delta);
    player.tick(delta, 0, menuTime);
    particles.tick(delta);
  } else if (state === State.RUNNING) {
    elapsed += delta;
    stumbleTime = Math.max(0, stumbleTime - delta);
    magnetTime = Math.max(0, magnetTime - delta);
    boostTime = Math.max(0, boostTime - delta);
    speed = speedForDistance(distance, boostTime);
    // The exit is already built before steering. Reduced forward travel avoids
    // a stop/rewind beat while preserving a generous post-turn reaction buffer.
    // Clamp the settling frame so discrete steps cannot exceed the safety budget.
    const steeringDelta = activeTurn
      ? Math.min(delta, Math.max(0, CAMERA_TURN_DURATION - activeTurn.elapsed)) : delta;
    const travel = speed * steeringDelta * (activeTurn ? TURN_TRAVEL_SCALE : 1);
    distance += travel;
    score = scoreFor(distance, shards);
    world.advance(travel, delta);
    updateTurn(delta, travel);
    const supportHeight = supportHeightAt(
      entities, laneForX(player.group.position.x), PLAYER_Z, player.group.position.y, travel,
    );
    player.tick(delta, speed, elapsed, supportHeight);
    player.updatePowerups(delta, magnetTime > 0, boostTime > 0, progress.reducedMotion);
    updateEntities(travel, delta);
    if (state === State.RUNNING) updateAreaDirector();
    updateJunctionVisibility();
    recoveryGlyphs.update(delta, stumbleTime > 0, progress.reducedMotion);
    if (state === State.RUNNING && distance >= nextRowAt && !hasPendingTurn()) {
      spawnPattern();
      scheduleNextRow();
    }
    particles.trail(delta, player);
    particles.tick(delta);
    hudFrame += 1;
    if (hudFrame % 3 === 0) updateHUD();
  } else if (state === State.DYING) {
    deathTime += delta;
    deathScale = deathTimeScale(deathTime, progress.reducedMotion);
    const slowedDelta = delta * deathScale;
    const travel = speed * slowedDelta;
    world.advance(travel, slowedDelta);
    for (const entity of entities) factory.advance(entity, travel, slowedDelta);
    updateJunctionVisibility();
    player.tickShatter(slowedDelta);
    particles.tick(slowedDelta);
    const duration = progress.reducedMotion ? REDUCED_DEATH_DURATION : DEATH_DURATION;
    if (deathTime >= duration) finishEndRun();
  } else if (state === State.GAME_OVER) {
    world.advance(0, delta * deathScale);
    player.tickShatter(delta * deathScale);
    particles.tick(delta * deathScale);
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
    if (Math.hypot(dx, dy) > INPUT.swipe_drag_threshold) {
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
  if (state !== State.RUNNING || Math.hypot(dx, dy) < INPUT.swipe_release_threshold) return;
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
    // Test-only measurements of the actual runtime skeleton and deformed mesh.
    // Clip names and action clocks alone cannot detect rest-pose animation data.
    sampleSkeletalPose: () => {
      if (!player.imported) return null;
      player.model.updateMatrixWorld(true);
      const joints = ['l leg_047', 'r leg_051', 'l knee_048', 'r knee_052', 'l arm_028', 'r arm_09'].map((name) => {
        const bone = player.importedBone(name);
        return { name, q: bone.quaternion.toArray(), p: bone.position.toArray() };
      });
      const mesh = player.torso?.isSkinnedMesh ? player.torso : player.modelMeshes.find((node) => node.isSkinnedMesh);
      mesh.skeleton.update();
      const vertices = [];
      const point = new THREE.Vector3();
      const count = mesh.geometry.attributes.position.count;
      for (const index of [0, Math.floor(count * 0.25), Math.floor(count * 0.5), Math.floor(count * 0.75), count - 1]) {
        mesh.getVertexPosition(index, point);
        vertices.push(...point.toArray());
      }
      return { joints, vertices };
    },
    // Test-only bone snapshot in world space, for mirror checks between the two
    // authored slide clips.
    sampleBonePositions: (names) => {
      if (!player.imported) return null;
      player.model.updateMatrixWorld(true);
      return Object.fromEntries(names.map((name) => {
        const bone = player.importedBone(name);
        return [name, bone.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(4))];
      }));
    },
    // Test-only authored slide contract: the pose must stay low on the floor and
    // travel feet-first down the course, with presentation transforms neutralized
    // so a lean or lane roll cannot be mistaken for the authored clip.
    sampleSlidePose: () => {
      if (!player.imported) return null;
      const presentation = player.visual.rotation.clone();
      player.visual.rotation.set(0, 0, 0);
      player.visual.updateMatrixWorld(true);
      const point = new THREE.Vector3();
      const bounds = player.importedBounds();
      const hips = player.importedHipsBone.getWorldPosition(new THREE.Vector3());
      const feet = player.importedFootBones[0].getWorldPosition(point.clone())
        .add(player.importedFootBones[1].getWorldPosition(new THREE.Vector3()))
        .multiplyScalar(0.5);
      const head = player.importedHeadBone.getWorldPosition(new THREE.Vector3());
      // Measured from the runner's own support height so ramps and platforms
      // are not mistaken for a hovering slide.
      const support = player.group.position.y;
      const sample = {
        animation: player.animationName,
        animationTime: player.currentAction?.time ?? 0,
        slideMirror: player.slideMirror,
        floorGap: bounds.min.y - support,
        top: bounds.max.y - support,
        // Runner-local offsets from the hips, so lane translation cannot skew them.
        feetX: feet.x - hips.x, feetZ: feet.z - hips.z,
        headX: head.x - hips.x, headZ: head.z - hips.z,
      };
      player.visual.rotation.copy(presentation);
      player.visual.updateMatrixWorld(true);
      return sample;
    },
    // Test-only deterministic comparison of the two baked slide clips. Both are
    // sampled from one support snapshot and with the presentation transform
    // neutralized: lane roll and body tilt are not mirror-symmetric, so they must
    // not leak into a comparison of the authored clips themselves.
    sampleBakedSlides: (names, time) => {
      if (!player.imported) return null;
      const previous = player.currentAction;
      const presentation = player.visual.rotation.clone();
      player.visual.rotation.set(0, 0, 0);
      player.visual.updateMatrixWorld(true);
      // The runner's own support height: ramps and platforms are not hovering.
      const support = player.group.position.y;
      const point = new THREE.Vector3();
      const sample = (name) => {
        const action = player.actions[name];
        player.mixer.stopAllAction();
        action.reset();
        action.setEffectiveWeight(1);
        action.setEffectiveTimeScale(1);
        action.play();
        player.mixer.setTime(time);
        player.model.updateMatrixWorld(true);
        const bounds = player.importedBounds();
        const hips = player.importedHipsBone.getWorldPosition(new THREE.Vector3());
        const feet = player.importedFootBones[0].getWorldPosition(point.clone())
          .add(player.importedFootBones[1].getWorldPosition(new THREE.Vector3()))
          .multiplyScalar(0.5);
        const head = player.importedHeadBone.getWorldPosition(new THREE.Vector3());
        return {
          animation: name,
          animationTime: time,
          // These samples neutralize presentation, so report the pose unmirrored.
          slideMirror: 1,
          floorGap: bounds.min.y - support,
          top: bounds.max.y - support,
          feetX: feet.x - hips.x, feetZ: feet.z - hips.z,
          headX: head.x - hips.x, headZ: head.z - hips.z,
        };
      };
      try {
        return Object.fromEntries(names.map((name) => [name, sample(name)]));
      } finally {
        player.mixer.stopAllAction();
        if (previous) {
          previous.reset();
          previous.setEffectiveWeight(1);
          previous.play();
        }
        player.visual.rotation.copy(presentation);
        player.visual.updateMatrixWorld(true);
      }
    },
    // Test/debug-only: which way the authored pose actually faces. Feet lead the
    // slide lane, chest should follow, and the head should look where the feet go.
    sampleSlideOrientation: (names, time) => {
      if (!player.imported) return null;
      const previous = player.currentAction;
      const presentation = player.visual.rotation.clone();
      player.visual.rotation.set(0, 0, 0);
      player.visual.updateMatrixWorld(true);
      const deg = (v) => Math.round(Math.atan2(v.x, -v.z) * 180 / Math.PI);
      const sample = (name) => {
        const action = player.actions[name];
        player.mixer.stopAllAction();
        action.reset(); action.setEffectiveWeight(1); action.setEffectiveTimeScale(1); action.play();
        player.mixer.setTime(time);
        player.model.updateMatrixWorld(true);
        const get = (n) => player.importedBone(n).getWorldPosition(new THREE.Vector3());
        const hips = get('hips_00'), head = get('head_05'), neck = get('neck_04'), spine = get('spine3_03');
        const lf = get('l_foot_049'), rf = get('r_foot_053');
        const feet = lf.clone().add(rf).multiplyScalar(0.5);
        const toFeet = feet.clone().sub(hips);
        const toHead = head.clone().sub(hips);
        // Chest facing: up is hips->spine, right is left-foot->right-foot.
        const up = spine.clone().sub(hips).normalize();
        const right = rf.clone().sub(lf).normalize();
        const chest = new THREE.Vector3().crossVectors(up, right).normalize();
        const headDir = head.clone().sub(neck);
        return {
          animation: name,
          feetHeadingDeg: deg(new THREE.Vector3(toFeet.x, 0, toFeet.z).normalize()),
          chestHeadingDeg: deg(new THREE.Vector3(chest.x, 0, chest.z).normalize()),
          chestUpY: +chest.y.toFixed(2),
          headUpY: +headDir.clone().normalize().y.toFixed(2),
          headHeadingDeg: deg(new THREE.Vector3(headDir.x, 0, headDir.z).normalize()),
          hipsY: +hips.y.toFixed(2), headY: +head.y.toFixed(2), topY: +Math.max(head.y, hips.y).toFixed(2),
        };
      };
      try {
        return Object.fromEntries(names.map((n) => [n, sample(n)]));
      } finally {
        player.mixer.stopAllAction();
        if (previous) { previous.reset(); previous.setEffectiveWeight(1); previous.play(); }
        player.visual.rotation.copy(presentation);
        player.visual.updateMatrixWorld(true);
      }
    },
    getSnapshot: () => {
      const headScreen = (player.importedHeadBone || player.head).getWorldPosition(new THREE.Vector3()).project(camera);
      const centerScreen = player.group.getWorldPosition(new THREE.Vector3())
        .add(new THREE.Vector3(0, player.height * 0.5, 0)).project(camera);
      return {
        state, distance, shards, score, speed, stumbleTime, magnetTime, boostTime, smashedObstacles, shakeTime, flashOpacity,
        deathTime, deathScale,
        area: {
          index: world.areaIndex, code: world.area.code, name: world.area.name, hud: $('area-label').textContent,
          transition: areaTransition ? {
            targetIndex: areaTransition.targetIndex, targetName: AREA_PROFILES[areaTransition.targetIndex].name,
            startAt: areaTransition.startAt, progress: areaTransition.progress, started: areaTransition.started,
          } : null,
        },
        course: {
          heading: courseHeading, cameraHeading, turnCount, lastTurnDirection, lastTurnAutomatic,
          turning: Boolean(activeTurn), turnProgress: activeTurn?.progress ?? 0,
          turnDuration: CAMERA_TURN_DURATION, forwardLimit: world.forwardLimit ?? null,
          visibleForwardTrackChunks: world.forwardTrackChunkCount(),
          visibleTrackChunks: world.chunks.filter((chunk) => chunk.userData.track.visible).length,
          totalTrackChunks: world.chunks.length,
        },
        screenFlashOpacity: Number($('impact-flash').style.opacity), entityCount: entities.length,
        player: {
          lane: player.lane, x: player.group.position.x, y: player.group.position.y, slideTime: player.slideTime,
          grounded: player.grounded, groundHeight: player.groundHeight, verticalVelocity: player.verticalVelocity,
          slideDirection: player.slideDirection,
          slideMirror: player.slideMirror,
          mirrorSide: player.mirrorSide,
          animationName: player.animationName,
          menuYaw: player.menuYaw,
          menuPresentation: player.menuPresentation,
          animationTime: player.currentAction?.time ?? 0,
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
          areaVisual: {
            gateCount: world.transitionGates.length,
            visibleGateCount: world.transitionGates.filter((gate) => gate.visible).length,
            edgeChannels: [world.mats.edge.color.r, world.mats.edge.color.g, world.mats.edge.color.b],
            fogChannels: [world.scene.fog.color.r, world.scene.fog.color.g, world.scene.fog.color.b],
          },
          rainStreams: world.streams.length, signalGlyphs: world.glyphCount,
          // Alternate characters have no CPD_* meshes, so these stay optional.
          runnerHead: player.head
            ? (player.head.isSkinnedMesh ? 'SkinnedMesh' : player.head.geometry.type)
            : 'none',
          runnerHeight: player.height, headRadius: player.headRadius, runnerVisible: player.visual.visible,
          shatter: {
            active: player.shatterActive,
            count: player.shatterPieces.length,
            floor: player.shatterFloor,
            sampleX: player.shatterPieces[0]?.mesh.position.x ?? 0,
            sampleY: player.shatterPieces[0]?.mesh.position.y ?? 0,
            sampleZ: player.shatterPieces[0]?.mesh.position.z ?? 0,
          },
          character: {
            imported: player.imported,
            scaleX: player.visual.scale.x,
            asset: player.imported ? player.assetName : 'procedural-fallback',
            authoredAnimation: player.authoredAnimation === true,
            animationTracks: Object.fromEntries(Object.entries(player.actions || {})
              .map(([name, action]) => [name, action.getClip().tracks.length])),
            animationTimeScale: player.currentAction?.timeScale ?? 0,
            torso: player.torso?.geometry.type ?? 'none',
            gearPanels: player.gearPanels.length,
            visorVisible: player.visor?.visible ?? false,
            hoodVisible: player.hood?.visible ?? false,
            faceVisible: player.head?.visible ?? false,
            fabricRoughness: player.fabricMat?.roughness ?? null,
            skinnedMeshes: player.skinnedMeshCount || 0,
            skeletonBones: player.skeletonBoneCount || 0,
            modelHeight: player.modelHeight || player.height,
            modelGroundOffset: player.modelGroundOffset ?? 0,
            modelPivotX: player.modelPivotX ?? 0,
            modelPivotZ: player.modelPivotZ ?? 0,
            modelTriangles: player.modelTriangles || 0,
            animation: player.animationName,
            animationTime: player.currentAction?.time || 0,
            animationClips: [...player.animationClips],
          },
          recoveryGlyphs: {
            visible: recoveryGlyphs.group.visible,
            count: recoveryGlyphs.visibleCount(),
            sampleY: recoveryGlyphs.glyphs[0].sprite.position.y,
          },
          powerupAura: {
            visible: player.powerupRing.visible,
            colorChannels: [player.powerupRingMaterial.color.r, player.powerupRingMaterial.color.g, player.powerupRingMaterial.color.b],
            scale: player.powerupRing.scale.x,
          },
          shardVisual: {
            crystalType: factory.shard.type,
            emissiveIntensity: factory.shard.emissiveIntensity,
            ringBrightness: Math.max(factory.shardRing.color.r, factory.shardRing.color.g, factory.shardRing.color.b),
            ringChannels: [factory.shardRing.color.r, factory.shardRing.color.g, factory.shardRing.color.b],
            ringLuminance: factory.shardRing.color.r * 0.2126 + factory.shardRing.color.g * 0.7152 + factory.shardRing.color.b * 0.0722,
            ringOpacity: factory.shardRing.opacity,
            bloomThreshold: bloom.threshold,
          },
          glowVisual: {
            strength: bloom.strength, threshold: bloom.threshold, radius: bloom.radius,
            haloOpacity: player.ring.material.opacity,
            powerupHaloOpacity: player.powerupRingMaterial.opacity,
            signGain: world.horizon.material.color.r,
            glyphGain: Math.max(...world.streams.map((stream) => stream.mesh.material.color.r)),
            glyphOpacities: [Math.min(...world.streams.map((stream) => stream.mesh.material.opacity)),
              Math.max(...world.streams.map((stream) => stream.mesh.material.opacity))],
            barricadeLuminance: factory.danger.color.r * 0.2126 + factory.danger.color.g * 0.7152 + factory.danger.color.b * 0.0722,
            terrainLuminance: factory.terrainGlow.color.r * 0.2126 + factory.terrainGlow.color.g * 0.7152 + factory.terrainGlow.color.b * 0.0722,
            dimLuminance: world.mats.dim.color.r * 0.2126 + world.mats.dim.color.g * 0.7152 + world.mats.dim.color.b * 0.0722,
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
    spawn: (kind, lane = 1, z = PLAYER_Z, height, length, startHeight = 0) => spawnEntity(kind, lane, z, height, length, startHeight),
    spawnTurn: (turn, z = SPAWN_Z) => spawnEntity(EntityKind.TURN, 1, z, 0, 0, 0, turn),
    spawnPattern: (pattern, powerup = null, zOffset = 0) => createPattern(pattern, Math.random, powerup, speed).map((item) => {
      const entity = spawnEntity(item.kind, item.lane, item.z + zOffset, item.y, item.length, item.startY, item.turn);
      return {
        kind: item.kind, lane: item.lane, y: entity.userData.height ?? entity.position.y, z: entity.position.z,
        ...(entity.userData.length === undefined ? {} : { length: entity.userData.length }),
        ...(entity.userData.startHeight === undefined ? {} : { startY: entity.userData.startHeight }),
        ...(entity.userData.turn === undefined ? {} : { turn: entity.userData.turn }),
      };
    }),
    spawnDirectedRow: (row, postTurnExit = false) => {
      rowIndex = Math.max(0, Math.trunc(row));
      const before = entities.length;
      spawnPattern(postTurnExit, false);
      return entities.slice(before).map((entity) => ({
        kind: entity.userData.kind, lane: entity.userData.lane,
        y: entity.userData.height ?? entity.position.y, z: entity.position.z,
        ...(entity.userData.length === undefined ? {} : { length: entity.userData.length }),
        ...(entity.userData.turn === undefined ? {} : { turn: entity.userData.turn }),
      }));
    },
    clearEntities,
    getResidentTurnCount: () => {
      let count = 0;
      scene.traverse((object) => {
        if (object.userData.kind === EntityKind.TURN) count += 1;
      });
      return count;
    },
    getEntities: () => [...entities, ...(activeTurn ? [activeTurn.entity] : [])].map((entity) => ({
      kind: entity.userData.kind, lane: entity.userData.lane,
      x: entity.position.x, y: entity.userData.height ?? entity.position.y, z: entity.position.z,
      ...(entity.userData.length === undefined ? {} : { length: entity.userData.length }),
      ...(entity.userData.startHeight === undefined ? {} : { startY: entity.userData.startHeight }),
      ...(entity.userData.turn === undefined ? {} : {
        turn: entity.userData.turn, selectedTurn: entity.userData.selectedTurn,
        branchLength: entity.userData.branchLength, branchCount: entity.userData.branchCount,
        forwardBlocked: entity.userData.forwardBlocked, worldFixed: Boolean(entity.userData.worldFixed),
      }),
    })),
    setPlayer: ({ lane, x, y, slideTime, invulnerable, grounded, verticalVelocity }) => {
      if (lane !== undefined) player.lane = lane;
      if (x !== undefined) player.group.position.x = x;
      if (y !== undefined) player.group.position.y = y;
      if (slideTime !== undefined) player.slideTime = slideTime;
      if (invulnerable !== undefined) player.invulnerable = invulnerable;
      if (grounded !== undefined) player.grounded = grounded;
      if (verticalVelocity !== undefined) player.verticalVelocity = verticalVelocity;
    },
    setDistance: (value) => {
      distance = Math.max(0, Number(value) || 0);
      nextRowAt = distance + 24;
    },
    // Test-only: the course heading after junction turns. The magnet pull runs in
    // course space, so a turned course is the case that exposes a world/local mix.
    getCourseHeading: () => ({ heading: courseHeading, turns: turnCount }),
    // Test-only: rotate the course exactly as a junction does, so course-space
    // logic (the magnet pull) can be checked from a non-zero heading.
    forceTurn: (direction = 1) => {
      beginTurn(direction, spawnEntity(EntityKind.TURN, 1, SPAWN_Z), false);
      return { heading: courseHeading, turns: turnCount };
    },
    // Test-only: the roster, unlock state, and the live character for assertions.
    getCharacters: () => CHARACTERS.map((character) => ({
      id: character.id, name: character.name, unlocked: isUnlocked(character, progress),
      selected: progress.character === character.id, hasAsset: Boolean(character.url),
    })),
    // Test-only: how many runner groups are actually parented to the course.
    // A swap must leave exactly one, or the previous character renders as a ghost.
    countRunnerGroups: () => {
      let groups = 0;
      let skinned = 0;
      courseRoot.traverse((node) => {
        if (node.userData?.runnerGroup) groups += 1;
        if (node.isSkinnedMesh && node.visible) skinned += 1;
      });
      return { groups, skinned, activeAsset: player?.assetName ?? null };
    },
    getActiveCharacter: () => ({
      id: activeCharacter?.id ?? null,
      asset: player?.imported ? player.assetName ?? null : null,
      animationClips: player?.animationClips ?? [],
      bones: player?.skeletonBoneCount ?? 0,
    }),
    selectCharacter: async (id) => {
      const character = characterById(id);
      if (!isUnlocked(character, progress)) throw new Error(`${id} is locked`);
      progress.character = character.id;
      saveProgress(progress);
      await applyCharacter(character.id);
      renderCharacterPicker();
      return character.id;
    },
    // Test-only: freeze the chase camera and inspect the runner from an angle.
    setInspectCamera: (offset, lookY = 1.1) => { inspectCamera = offset ? { offset, lookY } : null; },
    setNextRowAt: (value) => {
      nextRowAt = Math.max(0, Number(value) || 0);
    },
    getDirectorState: () => ({
      nextRowAt, nextTurnAt, nextAreaAt, areaNotBefore,
      areaTransitionStart: areaTransition?.startAt ?? null, rowIndex, distance,
    }),
    setNextTurnAt: (value) => {
      nextTurnAt = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : Number.POSITIVE_INFINITY;
    },
    setNextAreaAt: (value) => {
      nextAreaAt = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : Number.POSITIVE_INFINITY;
    },
    setStumbleTime: (value) => {
      stumbleTime = Math.max(0, Number(value) || 0);
      updateHUD();
    },
    // The magnet homes on the runner's chest, so tests can compare a shard's
    // flight against the body rather than against a lane column.
    getMagnetTarget: () => player.magnetTarget().toArray(),
    setPowerupTimes: ({ magnet, boost }) => {
      if (magnet !== undefined) magnetTime = Math.max(0, Number(magnet) || 0);
      if (boost !== undefined) boostTime = Math.max(0, Number(boost) || 0);
      player.updatePowerups(0, magnetTime > 0, boostTime > 0, progress.reducedMotion);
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
    courseRoot = new THREE.Group();
    courseRoot.name = 'ContinuousCourse';
    scene.add(courseRoot);
    world = new DigitalWorld(courseRoot);
    world.reducedMotion = progress.reducedMotion;
    // Validate the saved character before it is used, so a save written by an
    // older build can never boot into a character that no longer exists.
    const savedCharacter = characterById(progress.character);
    if (!isUnlocked(savedCharacter, progress)) progress.character = 'operative';
    const runnerAsset = progress.character === 'operative'
      ? await loadRunnerModel()
      : (await loadCharacterModel(characterById(progress.character).url)) || await loadRunnerModel();
    await attachMenuIdle(runnerAsset, characterById(progress.character));
    activeCharacter = characterById(progress.character);
    syncCharacterCredit(activeCharacter);
    player = new Runner(courseRoot, runnerAsset);
    recoveryGlyphs = new RecoveryGlyphs(player.group);
    particles = new ParticlePool(courseRoot);
    entityRoot = new THREE.Group();
    courseRoot.add(entityRoot);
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
    console.error('Unable to initialize Neonfinity:', error);
    $('loading-screen').classList.add('is-hidden');
    $('error-screen').classList.remove('is-hidden');
  }
}

init();
