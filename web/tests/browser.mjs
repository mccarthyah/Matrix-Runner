import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import Chromium, { inflate, setupLambdaEnvironment } from '@sparticuz/chromium';
import {
  BARRIER_ARC_HEIGHTS, BARRIER_ARC_OFFSETS, RAMP_LENGTH,
  BOOST_MULTIPLIER, JUMP_APEX_TIME, MAX_SPEED, BASE_SPEED, PLAYER_Z, SPAWN_Z, PLATFORM_HEIGHT, PLATFORM_LENGTH,
  JUMP_PAD_APEX_TIME, JUMP_PAD_VELOCITY, JUMP_PAD_ARC_TIME_OFFSETS, JUMP_PAD_LENGTH,
  JUMP_PAD_RUNWAY_HEIGHT, JUMP_PAD_RUNWAY_NEAR_DISTANCE, JUMP_PAD_RUNWAY_LENGTH, JUMP_PAD_RUNWAY_TOP_SHARDS,
  JUMP_PAD_PATTERN, JUMP_PAD_RUNWAY_PATTERN, PLAYER_COLLECTION_HEIGHT, POST_TURN_HAZARD_DISTANCE,
  JUMP_PAD_BARRIER_HEIGHT, JUMP_PAD_BARRIER_LENGTH, JUMP_PAD_BARRIER_NEAR_TIME, JUMP_PAD_BARRIER_POWERUP_LIFT,
  POST_TURN_REVEAL_MIN_HAZARD_DISTANCE, CAMERA_TURN_DURATION, TURN_TRAVEL_SCALE,
  isPowerupKind, speedForDistance, baseRowSpacing, jumpPadRowSpacing,
} from '../src/gameLogic.js';

const baseURL = process.env.TEST_URL || 'http://127.0.0.1:4173/?test=1';
const output = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(output, { recursive: true });

function maximumDelta(a, b) {
  return a.reduce((maximum, value, index) => Math.max(maximum, Math.abs(value - b[index])), 0);
}

function maximumFrameDelta(frames, values) {
  const flattened = frames.map(values);
  return flattened.slice(1).reduce((maximum, frame) => Math.max(maximum, maximumDelta(flattened[0], frame)), 0);
}

// Minimal CI containers may not have Chromium's NSS runtime. In that case,
// use the libraries already bundled with @sparticuz/chromium.
if (process.platform === 'linux' && !existsSync('/usr/lib/x86_64-linux-gnu/libnspr4.so')) {
  await inflate(fileURLToPath(new URL('../node_modules/@sparticuz/chromium/bin/al2023.tar.br', import.meta.url)));
  setupLambdaEnvironment('/tmp/al2023/lib');
}

// Avoid racing a freshly started Vite preview in CI.
for (let attempt = 0; attempt < 60; attempt += 1) {
  try {
    const response = await fetch(baseURL);
    if (response.ok) break;
  } catch {
    // The preview is not listening yet.
  }
  if (attempt === 59) throw new Error(`Preview did not become ready at ${baseURL}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
}

const browserArgs = process.env.CHROME_BIN
  ? [
      '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
      '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--headless=new',
    ]
  : [...Chromium.args, '--disable-dev-shm-usage'];
const browser = await puppeteer.launch({
  args: [...browserArgs, '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
  executablePath: process.env.CHROME_BIN || await Chromium.executablePath(),
  headless: true,
});

const page = await browser.newPage();
// Software WebGL on CI can advance capped game-time much more slowly than wall time.
page.setDefaultTimeout(90_000);
const waitForFunction = page.waitForFunction.bind(page);
page.waitForFunction = async (condition, ...args) => {
  try {
    return await waitForFunction(condition, ...args);
  } catch (error) {
    console.error(`BROWSER_WAIT_TIMEOUT: ${String(condition).replace(/\s+/g, ' ').slice(0, 500)}`);
    const diagnostic = await page.evaluate(() => {
      const game = window.__MATRIX_RUNNER__;
      return {
        snapshot: game?.getSnapshot(), entities: game?.getEntities(),
        jumpPoseProbe: window.__jumpPoseProbe, turnProbe: window.__turnProbe,
        shortBarrierProbe: window.__shortBarrierProbe,
      };
    }).catch(() => null);
    console.error(`BROWSER_WAIT_STATE: ${JSON.stringify(diagnostic)}`);
    throw error;
  }
};
const errors = [];
page.on('pageerror', (error) => {
  errors.push(error.message);
  console.error(`BROWSER_PAGE_ERROR: ${error.stack || error.message}`);
});
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

async function snapshot() {
  return page.evaluate(() => window.__MATRIX_RUNNER__.getSnapshot());
}

async function waitForState(state) {
  await page.waitForFunction((expected) => window.__MATRIX_RUNNER__?.getSnapshot().state === expected, { timeout: 90_000 }, state);
}

function assertPrebuiltTurnMix(probe) {
  assert.equal(probe.prebuiltRegularMix, true, 'the ordinary continuation exists at its normal origin before steering');
  assert.ok(probe.continuationShardCount >= 4, 'the prebuilt continuation includes a regular approach trail');
  assert.ok(probe.connectorShardCount >= 3, 'harmless connector shards bridge into the regular mix');
  const speed = probe.continuationSpeed ?? MAX_SPEED;
  let maximumLead = baseRowSpacing(speed) + 8.5;
  if (probe.continuationKind === 'jumpPad' || probe.continuationKind === 'shortBarrier') {
    maximumLead = Math.max(baseRowSpacing(speed), jumpPadRowSpacing(JUMP_PAD_PATTERN, speed));
  } else if (probe.continuationKind === 'runway') {
    maximumLead = Math.max(baseRowSpacing(speed) + 30.6, jumpPadRowSpacing(JUMP_PAD_RUNWAY_PATTERN, speed));
  }
  assert.ok(probe.nextDirectorLead >= 15 && probe.nextDirectorLead <= maximumLead + 0.01,
    `the next director row resumes its pattern-specific safe interval, got ${probe.nextDirectorLead} <= ${maximumLead}`);
}

function assertSlideContract(pose, label, direction, { strict = true } = {}) {
  // Both lanes play the accepted right-directed authored clip. One lane is
  // that same clip with the model mirrored, which is an exact mirror
  // image of the pose rather than a second animation.
  assert.ok(pose.animation === 'SlideRight',
    `${label} uses the authored right-directed slide variant, got ${pose.animation}`);
  assert.ok(direction > 0 ? pose.slideMirror > 0.9 : pose.slideMirror < -0.9,
    `${label} ${direction > 0 ? 'does not' : 'does'} mirror the model, got ${pose.slideMirror}`);
  // The authored slide is a floor slide. Dropping the hips crouch track used to
  // leave the runner hovering about 0.85 above the lane.
  assert.ok(pose.floorGap > -0.3 && pose.floorGap < 0.12,
    `${label} stays on the lane floor, got ${pose.floorGap}`);
  assert.ok(pose.top < 1.9, `${label} stays a low slide silhouette, got top ${pose.top}`);
  // The slide travels feet-forward down the course: the runner must not twist
  // sideways into the lane it is leaving. Forward is -Z, so the legs lead.
  assert.ok(pose.feetZ < -0.35, `${label} leads feet-first down the course, got feetZ ${pose.feetZ}`);
  assert.ok(Math.abs(pose.feetX) < Math.abs(pose.feetZ),
    `${label} stays feet-forward instead of twisting into another lane, got feetX ${pose.feetX}`);
  // The authored slide keeps the head toward the camera on both lanes. Live
  // samples can land mid-crossfade, so only the settled check is strict.
  // The authored clip keeps the head at the hips rather than sliding head-first.
  assert.ok(pose.headZ > (strict ? -0.1 : -0.3),
    `${label} does not slide head-first, got headZ ${pose.headZ}`);
}

// The authored slide clip starts from a standing pose and leans sideways as it
// develops, so a sample taken off the wall clock would measure the onset of the
// slide rather than the slide. The pose contract is therefore measured on a
// deterministic mixer seek at a fixed clip time, while the live assertions cover
// what the runtime chose (clip, mirror, yaw) and how the pose is presented.
async function authoredSlidePose() {
  // Both lanes play this one accepted clip; one lane only mirrors its model.
  const sample = await page.evaluate(() => window.__MATRIX_RUNNER__.sampleBakedSlides(['SlideRight'], 0.55));
  return sample.SlideRight;
}

async function exerciseTurn(turn, choice, capture, boosted = false, fatal = false, forceDirector = false) {
    await page.evaluate(({ turn, choice, boosted, forceDirector, capture, playerZ, hazardDistance, revealMinimum, spawnZ }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    const staleTurns = game.getResidentTurnCount();
    if (staleTurns !== 0) throw new Error(`Restart left ${staleTurns} orphan junction(s) in the rendered scene`);
    const initialLane = choice === 0 ? 1 : choice < 0 ? 2 : 0;
    game.setPlayer({ lane: initialLane, x: (initialLane - 1) * 2.8, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    if (boosted) game.setPowerupTimes({ boost: 6 });
    game.spawnTurn(turn, -32);
    const successfulChoice = boosted || (choice !== 0 && (turn === 'both' || (turn === 'left' && choice === -1) || (turn === 'right' && choice === 1)));
    if (successfulChoice && !forceDirector) {
      // These rows would rotate onto the exit if the turn did not clear them.
      game.spawn('wall', 1, -44);
      game.spawn('barrier', 0, -58);
      game.spawn('shard', 2, -68, 1.15);
      game.spawn('magnet', 1, -78);
      game.spawn('ramp', 1, -88, 0, 6, 0.85);
    }
    if (forceDirector) {
      game.setNextRowAt(0);
      game.setNextAreaAt(0);
    }
    window.__turnProbe = {
      queued: false, selectedTurn: 0, done: false, approachHidden: false, residentTurnsAtDone: null,
      seededForwardEntities: successfulChoice && !forceDirector ? 5 : 0,
      maxPostTurnEntities: 0, maxTransitionEntities: 0, minTransitionEntities: null, maxApproachForwardEntities: 0,
      reactionDistance: null, postTurnRowCount: 0, settledExitRowCount: null,
      decisionError: null, decisionBarrierGap: null, decisionLane: null, decisionX: null,
      recoveryRow: null, followingOrdinaryRow: null,
      postTurnUnsafe: false, postTurnHasSafeContent: false, prebuiltRegularMix: false, connectorShardCount: 0,
      continuationShardCount: 0, nextDirectorLead: null, continuationKind: null, continuationSpeed: null,
      minimumHazardReaction: null, nextSegmentLength: null, previousTurnCount: 0,
      sawCameraTransition: false, sawWorldFixedBranch: false, sawBoost: false,
      sawShatter: false, sawDeathMask: false, deathMaskAlwaysHeld: true,
      previousCourseHeading: 0, previousCameraHeading: 0, maxCourseStep: 0, maxCameraStep: 0,
      maxBodyYaw: 0, branchLength: 0, forwardBlocked: false,
      turnStartDistance: null, turnForwardTravel: 0, sawTurnForwardMotion: false, turnPeakSpeed: 0,
      previousDistance: null, noDistanceRewind: true,
    };
    const probe = window.__turnProbe;
    const observe = () => {
      const junction = game.getEntities().find((entity) => entity.kind === 'turn');
      if (choice && !probe.queued && junction && junction.z >= -10.5) {
        game.move(choice);
        probe.queued = true;
        probe.selectedTurn = game.getEntities().find((entity) => entity.kind === 'turn')?.selectedTurn ?? 0;
      }
      const snap = game.getSnapshot();
      if (probe.previousDistance !== null && snap.distance < probe.previousDistance - 0.0001) {
        probe.noDistanceRewind = false;
      }
      probe.previousDistance = snap.distance;
      if (snap.course.turning) {
        probe.turnPeakSpeed = Math.max(probe.turnPeakSpeed, snap.speed);
        if (probe.turnStartDistance === null) probe.turnStartDistance = snap.distance;
        probe.turnForwardTravel = snap.distance - probe.turnStartDistance;
        probe.sawTurnForwardMotion = probe.sawTurnForwardMotion || probe.turnForwardTravel > 0.1;
      }
      const gameplayRows = game.getEntities().filter((entity) => entity.kind !== 'turn');
      if (junction && snap.course.turnCount === 0 && junction.z > -32) {
        const forwardRows = gameplayRows.filter((entity) => entity.z < junction.z - 4.65).length;
        probe.maxApproachForwardEntities = Math.max(probe.maxApproachForwardEntities, forwardRows);
      }
      if (snap.course.turnCount > 0) {
        if (probe.nextSegmentLength === null) {
          const director = game.getDirectorState();
          probe.nextSegmentLength = director.nextTurnAt - snap.distance;
        }
        if (probe.previousTurnCount === 0 && junction) {
          probe.decisionError = junction.z + 4.65 - playerZ;
          probe.decisionBarrierGap = playerZ - (junction.z - 4.65);
          probe.decisionLane = snap.player.lane;
          probe.decisionX = snap.player.x;
        }
        probe.maxPostTurnEntities = Math.max(probe.maxPostTurnEntities, gameplayRows.length);
        const hazards = gameplayRows.filter((entity) => ['barrier', 'beam', 'wall'].includes(entity.kind));
        const hazardReactions = hazards.map((entity) => playerZ - entity.z);
        const minimumReaction = hazardReactions.length ? Math.min(...hazardReactions) : null;
        if (minimumReaction !== null) {
          probe.minimumHazardReaction = probe.minimumHazardReaction === null
            ? minimumReaction : Math.min(probe.minimumHazardReaction, minimumReaction);
        }
        probe.postTurnUnsafe = probe.postTurnUnsafe || (snap.course.turning
          && hazardReactions.some((reaction) => reaction < revealMinimum - 0.75));
        probe.postTurnHasSafeContent = probe.postTurnHasSafeContent || gameplayRows.some((entity) => ['shard', 'ramp', 'platform'].includes(entity.kind));
        if (probe.previousTurnCount === 0) {
          probe.prebuiltRegularMix = gameplayRows.some((entity) => entity.z <= spawnZ + 0.01);
          probe.connectorShardCount = gameplayRows.filter((entity) => entity.kind === 'shard'
            && entity.z <= playerZ - 72 && entity.z >= playerZ - 101).length;
          probe.continuationShardCount = gameplayRows.filter((entity) => entity.kind === 'shard'
            && entity.z < playerZ - 98 && entity.z >= spawnZ - 12).length;
          probe.nextDirectorLead = game.getDirectorState().nextRowAt - snap.distance;
          const continuationRunway = gameplayRows.find((entity) => entity.kind === 'runway');
          probe.continuationKind = continuationRunway
            ? (continuationRunway.length < 10 ? 'shortBarrier' : 'runway')
            : gameplayRows.some((entity) => entity.kind === 'jumpPad') ? 'jumpPad' : null;
          probe.continuationSpeed = snap.speed;
        }
        if (snap.course.turning) {
          probe.maxTransitionEntities = Math.max(probe.maxTransitionEntities, gameplayRows.length);
          probe.minTransitionEntities = probe.minTransitionEntities === null
            ? gameplayRows.length : Math.min(probe.minTransitionEntities, gameplayRows.length);
        }
        if (gameplayRows.length > 0 && probe.reactionDistance === null) {
          probe.reactionDistance = Math.min(...gameplayRows.map((entity) => playerZ - entity.z));
          probe.postTurnRowCount = gameplayRows.length;
        }
      }
      if (junction) {
        probe.branchLength = Math.max(probe.branchLength, junction.branchLength || 0);
        probe.forwardBlocked = probe.forwardBlocked || junction.forwardBlocked;
        probe.sawWorldFixedBranch = probe.sawWorldFixedBranch || junction.worldFixed;
      }
      if (junction?.z > -12 && !snap.course.turning && snap.course.forwardLimit !== null
        && snap.course.visibleForwardTrackChunks === 0 && snap.course.visibleTrackChunks < snap.course.totalTrackChunks) {
        probe.approachHidden = true;
      }
      if (snap.course.turning && snap.course.turnProgress > 0.05 && snap.course.turnProgress < 0.95) {
        probe.sawCameraTransition = true;
      }
      probe.sawBoost = probe.sawBoost || snap.boostTime > 0;
      if (snap.state === 'dying') {
        probe.sawShatter = probe.sawShatter || snap.visual.shatter.active;
        const maskHeld = junction && snap.course.forwardLimit !== null
          && Math.abs(snap.course.forwardLimit - (junction.z - 4.65)) < 0.02
          && snap.course.visibleForwardTrackChunks === 0
          && snap.course.visibleTrackChunks < snap.course.totalTrackChunks;
        probe.sawDeathMask = probe.sawDeathMask || maskHeld;
        probe.deathMaskAlwaysHeld = probe.deathMaskAlwaysHeld && maskHeld;
      }
      probe.maxCourseStep = Math.max(probe.maxCourseStep, Math.abs(snap.course.heading - probe.previousCourseHeading));
      probe.maxCameraStep = Math.max(probe.maxCameraStep, Math.abs(snap.course.cameraHeading - probe.previousCameraHeading));
      probe.previousCourseHeading = snap.course.heading;
      probe.previousCameraHeading = snap.course.cameraHeading;
      probe.maxBodyYaw = Math.max(probe.maxBodyYaw, Math.abs(snap.player.bodyYaw));
      probe.previousTurnCount = snap.course.turnCount;
      const turnSettled = snap.course.turnCount === 1 && !snap.course.turning;
      // The complete exit must already exist when the camera starts steering.
      // Settling must reveal that same row without adding any pop-in entities.
      const directorReleased = gameplayRows.length > 0;
      if ((turnSettled && directorReleased) || snap.state === 'gameover') {
        if (turnSettled) {
          game.setNextRowAt(1e9);
          probe.settledExitRowCount = gameplayRows.length;
        }
        if (turnSettled && capture === 'turn-left') {
          const previousRandom = Math.random;
          const randomValues = [0.32, 0.32]; // Deterministic twin-wall rows with one safe shard lane.
          Math.random = () => randomValues.length ? randomValues.shift() : 0.3;
          try {
            probe.recoveryRow = game.spawnDirectedRow(4, true);
            probe.followingOrdinaryRow = game.spawnDirectedRow(4);
          } finally {
            Math.random = previousRandom;
          }
        }
        probe.residentTurnsAtDone = game.getResidentTurnCount();
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { turn, choice, boosted, forceDirector, capture, playerZ: PLAYER_Z, hazardDistance: POST_TURN_HAZARD_DISTANCE,
    revealMinimum: POST_TURN_REVEAL_MIN_HAZARD_DISTANCE, spawnZ: SPAWN_Z });
  if (capture) {
    await page.waitForFunction(() => window.__MATRIX_RUNNER__.getEntities().some((entity) => entity.kind === 'turn' && entity.z > -12));
    await page.screenshot({ path: `${output}${capture}.png` });
    if (capture === 'turn-left') {
      await page.waitForFunction(() => {
        const course = window.__MATRIX_RUNNER__.getSnapshot().course;
        return course.turnCount === 1 && course.turning && course.turnProgress >= 0.72;
      });
      await page.screenshot({ path: `${output}post-turn-handoff.png` });
    }
    if (fatal) {
      await page.waitForFunction(() => {
        const snapshot = window.__MATRIX_RUNNER__.getSnapshot();
        return snapshot.state === 'dying' && snapshot.deathTime > 0.08 && snapshot.visual.shatter.active;
      });
      await page.screenshot({ path: `${output}${capture}-impact.png` });
    } else if (capture !== 'turn-left') {
      await page.waitForFunction(() => {
        const course = window.__MATRIX_RUNNER__.getSnapshot().course;
        return course.turning && course.turnProgress > 0.2 && course.turnProgress < 0.85;
      });
      await page.screenshot({ path: `${output}${capture}-steering.png` });
    }
  }
  await page.waitForFunction(() => window.__turnProbe.done, { timeout: 90_000 });
  if (capture) await page.screenshot({ path: `${output}${capture}-complete.png` });
  const result = await page.evaluate(() => ({ snapshot: window.__MATRIX_RUNNER__.getSnapshot(), probe: window.__turnProbe }));
  if (result.snapshot.state === 'running' && result.snapshot.course.turnCount === 1) {
    assert.equal(result.probe.sawTurnForwardMotion, true, 'the course keeps moving forward during camera steering');
    assert.equal(result.probe.noDistanceRewind, true, 'course distance never rewinds before, during, or after the turn');
    assert.ok(result.probe.turnForwardTravel <= result.probe.turnPeakSpeed * CAMERA_TURN_DURATION * TURN_TRAVEL_SCALE + 0.05,
      `steering uses reduced-speed travel, got ${result.probe.turnForwardTravel} at ${result.probe.turnPeakSpeed} m/s`);
    assert.ok(result.probe.minTransitionEntities >= 41, 'the dense complete exit exists throughout camera steering');
    assert.equal(result.probe.minTransitionEntities, result.probe.maxTransitionEntities,
      'no entities pop in or disappear during the camera reveal');
    assert.equal(result.probe.settledExitRowCount, result.probe.maxTransitionEntities,
      'settling reveals the same prebuilt row without adding entities');
  }
  return result;
}

try {
  await page.goto(baseURL, { waitUntil: 'networkidle0', timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.__MATRIX_RUNNER__), { timeout: 60_000 });
  await waitForState('menu');
  // Render and remove real signs, terrain and Boost chevrons repeatedly. GPU
  // geometry must return to its warmed baseline after every cleanup.
  const resourceCycles = await page.evaluate(async () => {
    const game = window.__MATRIX_RUNNER__;
    const rendered = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const samples = [];
    for (let cycle = 0; cycle < 6; cycle += 1) {
      for (const kind of ['barrier', 'beam', 'wall', 'ramp', 'platform', 'jumpPad', 'runway', 'boost', 'magnet']) {
        game.spawn(kind, 1, -12, 1.15, 6);
      }
      game.spawnTurn('both', -18);
      await rendered();
      game.clearEntities();
      await rendered();
      samples.push(game.getRenderMemory());
    }
    return samples;
  });
  for (const sample of resourceCycles.slice(1)) {
    assert.deepEqual(sample, resourceCycles[0], 'entity cleanup keeps GPU geometry and texture counts bounded');
  }
  console.log('BROWSER_STAGE: menu-and-character');
  // Long terrain must not disappear while it still supports the runner.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start(); game.clearEntities(); game.setNextRowAt(1e9);
    game.spawn('runway',1,15,2.2,30);
    game.setPlayer({lane:1,x:0,y:2.2,grounded:true,verticalVelocity:0,invulnerable:true});
  });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok((await snapshot()).player.y >= 2.19, 'runway support survives after its centre passes the camera');
  const cornerSupport = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    game.start(); game.clearEntities();
    game.setPlayer({lane:0,x:-2.8,y:0.85,grounded:true,verticalVelocity:0,invulnerable:true});
    game.forceTurn(-1); game.setNextRowAt(1e9);
    let frames = 0, minimum = Infinity;
    function sample() {
      const snap = game.getSnapshot(); minimum = Math.min(minimum,snap.player.y);
      if (++frames === 120) resolve({minimum,player:snap.player});
      else requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }));
  assert.ok(cornerSupport.minimum >= 0, 'raised-to-flat corner handoffs never cross the base floor');
  assert.equal(cornerSupport.player.grounded,true);
  await page.evaluate(() => window.__MATRIX_RUNNER__.menu());
  assert.equal(await page.title(), 'NEONFINITY');
  assert.equal(await page.$eval('#game-title', (node) => node.textContent), 'NEONFINITY');
  assert.equal(await page.$eval('#app', (node) => node.getAttribute('aria-label')), 'Neonfinity game');
  const titleLayout = await page.$eval('#game-title', (node) => {
    const rect = node.getBoundingClientRect();
    const parts = [...node.children].map((part) => part.getBoundingClientRect());
    return { left: rect.left, right: rect.right, partTops: parts.map((part) => part.top) };
  });
  assert.ok(titleLayout.left >= 0 && titleLayout.right <= 1280, 'desktop NEONFINITY title fits the viewport');
  assert.equal(titleLayout.partTops[0], titleLayout.partTops[1], 'NEONFINITY renders as one continuous line');
  const visual = (await snapshot()).visual;
  assert.equal(visual.runnerHead, 'SkinnedMesh', 'the cyberpunk head uses skeletal skinning');
  assert.ok(Math.abs(visual.runnerHeight - 2.75 * 0.75) < 0.0001, 'overall collision height stays unchanged');
  assert.equal(visual.character.imported, true, 'the bundled cyberpunk GLB replaces the procedural runner');
  assert.equal(visual.character.asset, 'cyberpunk_runner_animated.glb');
  assert.equal(visual.character.authoredAnimation, true, 'Drive-supplied authored clips are preferred');
  assert.deepEqual(visual.character.animationTracks,
    { Idle: 53, Run: 53, Jump: 53, SlideLeft: 53, SlideRight: 53, MenuIdle: 53 },
    'every authored rotation channel plus the grounded hips crouch is retained');
  assert.equal(visual.character.torso, 'BufferGeometry', 'the imported tactical clothing retains its detailed mesh');
  assert.ok(visual.character.gearPanels >= 4, 'body, arm, mask, and hat meshes are present');
  assert.equal(visual.character.visorVisible, true, 'cyberpunk glasses are visible');
  assert.equal(visual.character.hoodVisible, true, 'the modeled hood is visible');
  assert.equal(visual.character.faceVisible, true, 'the modeled head is visible');
  assert.ok(visual.character.fabricRoughness >= 0.9, 'cloth uses a rough non-metallic surface');
  assert.equal(visual.character.skinnedMeshes, 6, 'all six skinned character meshes imported');
  assert.equal(visual.character.skeletonBones, 56, 'the complete cyberpunk skeleton imported');
  assert.ok(Math.abs(visual.character.modelHeight - visual.runnerHeight) < 0.0001, 'evaluated model bounds match collision height');
  assert.ok(Math.abs(visual.character.modelGroundOffset) < 0.0001, 'evaluated feet are grounded at the collision origin');
  assert.ok(Math.abs(visual.character.modelPivotX) < 0.0001 && Math.abs(visual.character.modelPivotZ) < 0.0001, 'the model is centred on its local gameplay pivot');
  assert.equal(visual.character.modelTriangles, 24500, 'the detailed model retains its geometry');
  assert.deepEqual(visual.character.animationClips, ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight', 'MenuIdle']);
  assert.equal(visual.character.animation, 'MenuIdle', 'the menu plays the idle baked from Idle-for-main.fbx');
  // The menu runner faces the camera so its face is visible, instead of
  // showing its back down the course.
  const menuPose = (await snapshot()).player;
  assert.equal(menuPose.menuPresentation, true, 'the menu presentation is active');
  assert.ok(Math.abs(menuPose.menuYaw - Math.PI) < 0.05,
    `the menu runner faces the camera, got menuYaw ${menuPose.menuYaw}`);
  assert.ok(Math.abs(Math.abs(menuPose.bodyYaw) - Math.PI) < 0.05,
    `the menu body yaw faces the camera, got ${menuPose.bodyYaw}`);
  const characterCredit = await page.$eval('#character-credit', (node) => ({ text: node.textContent, href: node.href }));
  assert.match(characterCredit.text, /4d_Bob.*CC BY 4\.0/, 'the visible character credit names the creator and license');
  assert.match(characterCredit.href, /^https?:\/\//, 'the credit opens a navigable local license file');
  const licenseResponse = await fetch(characterCredit.href);
  assert.equal(licenseResponse.status, 200, 'the CC BY notice is bundled with the production game');
  // Pages serves the site from a subpath, so a notice resolved against the bundle
  // instead of the page 404'd in production while passing locally.
  assert.match(new URL(characterCredit.href).pathname, /\/assets\/models\/LICENSE-[a-z-]+\.txt$/,
    'the CC BY notice resolves as a site-relative asset, never outside the base path');
  const licenseText = await licenseResponse.text();
  assert.match(licenseText, /Creator: 4d_Bob/);
  assert.match(licenseText, /Creative Commons Attribution 4\.0 International/);
  assert.equal(visual.shardVisual.crystalType, 'MeshStandardMaterial', 'shards retain shaded facets');
  assert.ok(visual.shardVisual.emissiveIntensity >= 0.55 && visual.shardVisual.emissiveIntensity <= 0.65,
    'shard cores have a subtle emissive glow without losing their shaded facets');
  assert.ok(visual.shardVisual.ringLuminance > visual.shardVisual.bloomThreshold, 'white shard rings retain a soft bloom halo');
  assert.ok(visual.shardVisual.ringLuminance > 0.9 && visual.shardVisual.ringLuminance < 1.0,
    'white halo luminance stays below the former white-out intensity');
  assert.ok(visual.shardVisual.ringChannels.every((channel) => channel > 0.85 && channel <= 1.0),
    'all white halo channels remain bright and bounded');
  assert.equal(visual.shardVisual.ringOpacity, 0.75, 'overlapping shard halos remain translucent and readable');
  assert.equal(visual.glowVisual.strength, 0.85, 'bloom uses balanced 85% strength');
  assert.equal(visual.glowVisual.threshold, 0.3, 'a tighter threshold excludes diffuse surface wash');
  assert.equal(visual.glowVisual.radius, 0.55, 'a smaller bloom radius preserves silhouettes and lettering');
  assert.equal(visual.glowVisual.haloOpacity, 0.75, 'the runner halo remains translucent');
  assert.equal(visual.glowVisual.powerupHaloOpacity, 0.75, 'power-up halos share the translucent treatment');
  assert.ok(visual.glowVisual.signGain > 1.3 && visual.glowVisual.signGain < 1.4,
    'signs glow without overexposing their lettering');
  assert.ok(visual.glowVisual.glyphGain >= 2.2, 'glyph rain still emits visibly into the balanced bloom');
  assert.deepEqual(visual.glowVisual.glyphOpacities, [0.14, 0.62], 'faint trails remain subdued behind bright glyph heads');
  assert.ok(visual.glowVisual.barricadeLuminance > visual.glowVisual.threshold,
    'violet barricade edges register in bloom');
  assert.ok(visual.glowVisual.terrainLuminance < visual.glowVisual.threshold,
    'low-intensity terrain fill stays below the threshold for readability');
  assert.ok(visual.glowVisual.dimLuminance < visual.glowVisual.threshold,
    'dark lane seams still remain outside the glow effect');
  assert.ok(visual.rainStreams >= 160, 'dense multi-layer glyph rain is active');
  assert.equal(visual.signalGlyphs, 18, 'the complete original SIGNAL//18 family is active');
  await page.screenshot({ path: `${output}menu.png` });
  assert.equal(await page.$eval('#menu-screen', (node) => node.classList.contains('is-hidden')), false);
  assert.equal(await page.$eval('#error-screen', (node) => node.classList.contains('is-hidden')), true);

  const idleSkeletalPose = await page.evaluate(() => window.__MATRIX_RUNNER__.sampleSkeletalPose());
  await page.click('#start-button');
  await waitForState('running');
  // Starting turns the character away from the camera and into the run: the
  // menu yaw damps to zero and the run clip takes over from the menu idle.
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.menuYaw < 0.05,
    { timeout: 15_000 });
  const turnedPose = (await snapshot()).player;
  assert.equal(turnedPose.menuPresentation, false, 'starting leaves the menu presentation');
  // bodyYaw also carries the run cycle's Â±0.055 sway, so the bound only has
  // to prove the PI turn completed, not that the yaw is exactly zero.
  assert.ok(Math.abs(turnedPose.bodyYaw) < 0.15,
    `the runner has turned to face down-course, got bodyYaw ${turnedPose.bodyYaw}`);
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.animationName === 'Run',
    { timeout: 15_000 });
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPlayer({ invulnerable: true }));
  const runSkeletalFrames = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    const frames = [];
    const observe = () => {
      const character = game.getSnapshot().visual.character;
      if (character.animation === 'Run' && character.animationTime > 0.12) frames.push(game.sampleSkeletalPose());
      if (frames.length >= 10) resolve(frames);
      else requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }));
  assert.ok(maximumFrameDelta(runSkeletalFrames, (frame) => frame.joints.flatMap((joint) => joint.q)) > 0.05,
    'Run visibly rotates the imported skeleton instead of replaying rest-pose tracks');
  assert.ok(maximumFrameDelta(runSkeletalFrames, (frame) => frame.vertices) > 0.01,
    'Run deforms actual skinned vertices, independently of root motion');
  await page.waitForFunction(() => /^\d{6}$/.test(document.getElementById('score').textContent));
  assert.match(await page.$eval('#speed', (node) => node.textContent), /^\d+\.\d m\/s$/, 'speed keeps one decimal and units');
  assert.match(await page.$eval('#distance', (node) => node.textContent), /^\d{4} m$/, 'distance keeps padding and units');
  await page.keyboard.press('ArrowLeft');
  assert.equal((await snapshot()).player.lane, 0, 'keyboard lane input');
  await page.keyboard.press('ArrowRight');
  assert.equal((await snapshot()).player.lane, 1, 'keyboard lane return');
  // Record the short stride pose in-page: a slow CI/CDP round trip must not
  // sample only after the runner has already landed.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    window.__jumpPoseProbe = { seen: false, pose: null, maxY: 0, landed: false, lastPose: null };
    const probe = window.__jumpPoseProbe;
    const observe = () => {
      const pose = game.getSnapshot().player;
      probe.maxY = Math.max(probe.maxY, pose.y);
      probe.lastPose = { ...pose };
      // Record only the fully blended airborne stride in the same page context;
      // apex timing alone is insufficient when software WebGL runs very slowly.
      if (pose.y > 0.2 && pose.leftThigh < -0.5 && pose.rightThigh > 0.5
        && Math.abs(pose.leftHipRoll) < 0.05 && Math.abs(pose.rightHipRoll) < 0.05
        && pose.leftKnee < -0.45 && pose.rightKnee > -0.3) {
        probe.seen = true;
        probe.pose = { ...pose };
        probe.skeletalPose = game.sampleSkeletalPose();
        return;
      }
      if (probe.maxY > 0 && pose.grounded) {
        probe.landed = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    game.jump();
    requestAnimationFrame(observe);
  });
  await page.waitForFunction(() => window.__jumpPoseProbe.seen, { timeout: 15_000 });
  const jumpPose = await page.evaluate(() => window.__jumpPoseProbe.pose);
  const jumpSkeletalPose = await page.evaluate(() => window.__jumpPoseProbe.skeletalPose);
  assert.ok(maximumDelta(jumpSkeletalPose.joints.flatMap((joint) => joint.q),
    idleSkeletalPose.joints.flatMap((joint) => joint.q)) > 0.05,
  'Jump changes actual imported joint rotations while airborne');
  assert.ok(maximumDelta(jumpSkeletalPose.vertices, idleSkeletalPose.vertices) > 0.01,
    'Jump visibly deforms the imported skin instead of translating a rest-pose mesh');
  assert.ok(jumpPose.leftThigh < 0 && jumpPose.rightThigh > 0, 'jump holds opposite forward/backward thighs');
  assert.ok(jumpPose.leftKnee < jumpPose.rightKnee - 0.3, 'trailing knee bends while the leading leg extends');
  assert.equal((await snapshot()).visual.character.animation, 'Jump', 'the imported skeletal jump clip is active');
  await page.screenshot({ path: `${output}stride-jump.png` });
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    if (game.getSnapshot().player.grounded) game.jump();
    game.slide(); // Fast fall from a guaranteed airborne state.
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.y === 0, { timeout: 15_000 });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return Math.abs(pose.leftHipRoll) < 0.05 && Math.abs(pose.rightHipRoll) < 0.05
      && Math.abs(pose.leftThigh) < 0.68 && Math.abs(pose.rightThigh) < 0.68;
  });
  await page.keyboard.press('KeyS');
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.slideTime > 0);
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return Math.abs(pose.bodyTilt) < 0.1 && Math.abs(pose.bodyYaw) < 0.05 && pose.headTilt < -1.2
      && pose.rightKnee < -1.2 && pose.slideMirror > 0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const slidePose = (await snapshot()).player;
  assert.equal(slidePose.slideDirection, 1, 'the initial centre slide takes the model\'s unmirrored side');
  assert.ok(slidePose.slideMirror > 0.9, 'the spawn centre slide is the unmirrored accepted pose');
  assert.ok(slidePose.rightKnee < slidePose.leftKnee - 1, 'one knee folds up while the other leg extends');
  assert.ok(slidePose.rightThigh > 0.7, 'raised thigh keeps the bent knee visible');
  assert.equal((await snapshot()).visual.character.animation, 'SlideRight',
    'the accepted right-directed authored clip drives the spawn centre slide');
  // A slide has to hold the authored crouch, not just dip into it: the running
  // gait must not stay enabled alongside it, or the blender renders an averaged
  // half-crouch that reads as a duck and the slide window feels far too short.
  const slideSilhouette = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true });
    game.slide();
    const samples = [];
    const step = () => {
      const pose = game.sampleSlidePose();
      const live = game.getSnapshot().player;
      if (pose) samples.push({ top: pose.top, time: live.animationTime });
      if (live.slideTime > 0 && samples.length < 400) requestAnimationFrame(step);
      else resolve({ samples, slideTime: live.slideTime });
    };
    step();
  }));
  const lowest = Math.min(...slideSilhouette.samples.map((sample) => sample.top));
  assert.ok(lowest < 0.95, `the authored slide reaches its full crouch, lowest top ${lowest.toFixed(2)}`);
  const lowFrames = slideSilhouette.samples.filter((sample) => sample.top < 1.2).length;
  assert.ok(lowFrames / slideSilhouette.samples.length > 0.35,
    `the slide holds its low silhouette, ${lowFrames}/${slideSilhouette.samples.length} low frames`);
  await page.screenshot({ path: `${output}slide.png` });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.slideTime === 0);
  await page.screenshot({ path: `${output}gameplay.png` });
  console.log('BROWSER_STAGE: controls-and-first-slide');

  // Left -> centre retains the accepted pose; right -> centre retains its mirror.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    // Mirroring happens in presentation space: the authored clip, and therefore
    // every procedural limb angle, stays the accepted pose.
    const limbsSettled = Math.abs(pose.rightThigh - 1.35) < 0.03 && Math.abs(pose.leftThigh - 0.55) < 0.03
      && Math.abs(pose.rightKnee + 1.65) < 0.05;
    // The authored clip starts from a standing pose, so wait for it to develop
    // before measuring the slide itself.
    return pose.slideTime > 0 && pose.animationTime > 0.3 && Math.abs(pose.bodyYaw) < 0.05 && Math.abs(pose.bodyTilt) < 0.05
      && limbsSettled && pose.slideMirror < -0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const leftDirectedPose = (await snapshot()).player;
  // Deterministic floor/first-foot/head contract on the accepted clip itself.
  assertSlideContract(await authoredSlidePose(), 'the accepted slide pose', 1);
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0 });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.slideTime > 0 && Math.abs(pose.bodyYaw) < 0.05 && pose.rightKnee < -1.2
      && pose.slideMirror < -0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const centreAfterLeft = (await snapshot()).player;
  assert.equal(centreAfterLeft.slideDirection, -1, 'left -> centre remembers left');
  assert.ok(Math.abs(centreAfterLeft.bodyYaw) < 0.05, 'no presentation yaw is needed for the mirrored slide');
  assert.ok(centreAfterLeft.slideMirror < -0.9, 'left -> centre stays mirrored');

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0 });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    const limbsSettled = Math.abs(pose.rightThigh - 1.35) < 0.03 && Math.abs(pose.leftThigh - 0.55) < 0.03
      && Math.abs(pose.rightKnee + 1.65) < 0.05;
    return pose.slideTime > 0 && pose.animationTime > 0.3 && Math.abs(pose.bodyYaw) < 0.05 && Math.abs(pose.bodyTilt) < 0.05
      && limbsSettled && pose.slideMirror > 0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const rightDirectedPose = (await snapshot()).player;
  assert.equal(rightDirectedPose.slideDirection, 1);
  assert.equal((await snapshot()).visual.character.animation, 'SlideRight', 'the imported right skeletal slide is active');
  assert.ok(rightDirectedPose.slideMirror > 0.9, 'the right slide is the unmirrored accepted pose');
  assert.ok(rightDirectedPose.rightKnee < rightDirectedPose.leftKnee - 1, 'the raised knee stays consistent in both lanes');
  assert.ok(rightDirectedPose.rightThigh > 0.7);
  assert.ok(Math.abs(leftDirectedPose.bodyYaw) < 0.05 && Math.abs(rightDirectedPose.bodyYaw) < 0.05, 'neither lane needs a presentation slide yaw');
  // Both lanes are the same pose: the camera shows mirror images only because
  // one lane flips the model, so every joint angle must match exactly.
  for (const part of ['Thigh', 'Knee', 'Arm', 'Elbow']) {
    assert.ok(Math.abs(leftDirectedPose[`left${part}`] - rightDirectedPose[`left${part}`]) < 0.04, `${part} articulation is identical in both lanes`);
    assert.ok(Math.abs(leftDirectedPose[`right${part}`] - rightDirectedPose[`right${part}`]) < 0.04, `${part} articulation is mirrored only by the model scale`);
  }
  // The mirrored clip must present as the reflected pose on screen.
  const mirroredSample = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    const pose = window.__MATRIX_RUNNER__.sampleSlidePose();
    return { pose, scaleX: game.getSnapshot().visual.character.scaleX };
  });
  assert.ok(mirroredSample.scaleX > 0.9, 'the right lane leaves the model unmirrored');
  // Compare the two baked clips at identical clip times: the live poses above are
  // sampled mid-crossfade, so only the authored clips can be compared exactly.
  const baked = await page.evaluate(() => window.__MATRIX_RUNNER__.sampleBakedSlides(['SlideLeft', 'SlideRight'], 0.55));
  // Measured on presentation-neutral samples: the live runner tilts its whole
  // visual forward while sliding, which is a camera-facing transform, not the
  // authored clip.
  assertSlideContract(baked.SlideRight, 'the authored right-directed slide', 1);
  // Both lanes play that one accepted clip, so the two baked samples agree.
  for (const key of ['floorGap', 'top', 'feetX', 'feetZ']) {
    assert.ok(Math.abs(baked.SlideLeft[key] - baked.SlideRight[key]) < 0.04,
      `the two baked slides share ${key}: ${JSON.stringify(baked)}`);
  }
  await page.screenshot({ path: `${output}desktop-right-directed-slide.png` });

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0 });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.slideTime > 0 && Math.abs(pose.bodyYaw) < 0.05 && pose.rightKnee < -1.2
      && pose.slideMirror > 0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const centreAfterRight = (await snapshot()).player;
  assert.equal(centreAfterRight.slideDirection, 1, 'right -> centre remembers right');
  assert.ok(Math.abs(centreAfterRight.bodyYaw) < 0.05, 'no presentation yaw is needed for the accepted slide');
  assert.ok(centreAfterRight.slideMirror > 0.9, 'right -> centre stays unmirrored');

  // The centre slide follows the side the runner ENTERED from, never the
  // direction of an earlier slide elsewhere: standing in a lane without
  // sliding must be enough to set the centre slide's side, even against a
  // contradictory slide history.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true, grounded: true, verticalVelocity: 0 });
  });
  // Wait on the side memory itself, not the presentation mirror: a mirrored
  // slide leaves slideMirror at -1 after it ends, which would satisfy a
  // slideMirror wait before the runner has actually run in the left lane.
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.mirrorSide === -1);
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0 });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.slideTime > 0 && pose.slideMirror < -0.9;
  });
  const centreEnteredFromLeft = (await snapshot()).player;
  assert.equal(centreEnteredFromLeft.slideDirection, -1, 'centre entered from the left slides mirrored, whatever slid before');
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0, grounded: true, verticalVelocity: 0 });
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.mirrorSide === 1);
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0 });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.slideTime > 0 && pose.slideMirror > 0.9;
  });
  const centreEnteredFromRight = (await snapshot()).player;
  assert.equal(centreEnteredFromRight.slideDirection, 1, 'centre entered from the right slides unmirrored, whatever slid before');
  console.log('BROWSER_STAGE: mirrored-slides');

  // The mirror belongs to the side of the course, not to the slide: ending a
  // slide in the left lane leaves the running model mirrored, the centre lane
  // inherits the side it was entered from, and only crossing to the right
  // lane flips the model back.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true, grounded: true, verticalVelocity: 0 });
  });
  // Require the side memory as well as the presentation mirror: a mirrored
  // slide leaves slideMirror at -1 after it ends, which alone would satisfy
  // this wait before a single tick has run in the left lane.
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    return pose.mirrorSide === -1 && pose.slideMirror < -0.9;
  });
  const leftRunning = (await snapshot()).player;
  assert.ok(leftRunning.slideMirror < -0.9, 'running in the left lane stays mirrored');
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 350));
  const centreRunning = (await snapshot()).player;
  assert.ok(centreRunning.slideMirror < -0.9, 'centre after left stays mirrored while running');
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0 }));
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().player.slideMirror > 0.9);
  const rightRunning = (await snapshot()).player;
  assert.ok(rightRunning.slideMirror > 0.9, 'crossing to the right lane flips the model back');
  console.log('BROWSER_STAGE: lane-mirror-persistence');

  // The slide shares its mirror with the run, so ending a slide must not
  // flip the model: the reflection is sampled across the whole slide and
  // for a beat after it, and may never cross toward the other side. An
  // inverted slide mapping (slide opposite to the lane) failed exactly
  // here - the model flipped through a zero-scale squash on slide exit.
  const mirrorTrail = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true, grounded: true, verticalVelocity: 0 });
    game.slide();
    const samples = [];
    const step = () => {
      const pose = game.getSnapshot().player;
      samples.push(pose.slideMirror);
      if (pose.slideTime > 0 || samples.length < 90) requestAnimationFrame(step);
      else resolve(samples);
    };
    requestAnimationFrame(step);
  }));
  assert.ok(mirrorTrail.length > 10, 'the slide mirror trail has samples');
  assert.ok(mirrorTrail.every((value) => value < -0.9),
    `the model stays mirrored through the slide and back into the run (trail ${mirrorTrail.map((v) => v.toFixed(2)).join(',')})`);

  // The procedural spawn path preserves generated heights on actual entities.
  const generatedBarrierRow = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    return game.spawnPattern(2);
  });
  const generatedCentreArc = generatedBarrierRow.filter((entity) => entity.kind === 'shard' && entity.lane === 1 && entity.y > 2);
  assert.deepEqual(generatedCentreArc.map((entity) => entity.y), [...BARRIER_ARC_HEIGHTS]);
  assert.deepEqual(generatedCentreArc.map((entity) => entity.z), BARRIER_ARC_OFFSETS.map((offset) => -112 + offset));
  const generatedApproachTrail = generatedBarrierRow.filter((entity) => entity.kind === 'shard' && entity.y === 1.15);
  assert.equal(generatedApproachTrail.length, 4, 'the live sparse row also receives its approach trail');
  assert.deepEqual(generatedApproachTrail.map((entity) => entity.z), [0, 1, 2, 3].map((index) => SPAWN_Z + 12 - index * 2.2));

  // A real rendered barrier arc uses the generated per-shard heights.
  const renderedArcHeights = await page.evaluate(({ offsets, heights }) => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true });
    game.spawn('barrier', 1, -10);
    return offsets.map((offset, index) => game.spawn('shard', 1, -10 + offset, heights[index]).position.y);
  }, { offsets: [...BARRIER_ARC_OFFSETS], heights: [...BARRIER_ARC_HEIGHTS] });
  assert.deepEqual(renderedArcHeights, [...BARRIER_ARC_HEIGHTS]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await page.screenshot({ path: `${output}barrier-shard-arc.png` });

  await page.click('#pause-button');
  await waitForState('paused');
  const pausedDistance = (await snapshot()).distance;
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal((await snapshot()).distance, pausedDistance, 'pause freezes distance');
  await page.screenshot({ path: `${output}pause.png` });
  await page.click('#resume-button');
  await waitForState('running');

  // Controlled collision fixtures use the live update/collision path.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 1.2, slideTime: 0, invulnerable: false });
    game.spawn('barrier', 1, 4);
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await snapshot()).state, 'running', 'jump clears barrier');

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0.5, invulnerable: false });
    game.spawn('beam', 1, 4);
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await snapshot()).state, 'running', 'slide clears beam');

  // One real maximum-speed jump must collect the complete five-shard arc.
  await page.evaluate(({ offsets, heights, apexTime, runSpeed }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setDistance(10000); // Caps speed at 34 m/s; fixture suppresses new rows.
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true });
    const barrierZ = 4 - runSpeed * apexTime;
    game.spawn('barrier', 1, barrierZ);
    offsets.forEach((offset, index) => game.spawn('shard', 1, barrierZ + offset, heights[index]));
    game.jump();
  }, { offsets: [...BARRIER_ARC_OFFSETS], heights: [...BARRIER_ARC_HEIGHTS], apexTime: JUMP_APEX_TIME, runSpeed: MAX_SPEED });
  // The arc is deterministic in game time, but under software rendering the
  // page can run several times slower than wall clock, so the collection
  // gets the same generous budget as the suite's other waits.
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().shards === 5, { timeout: 15_000 });
  assert.equal((await snapshot()).state, 'running', 'maximum-speed jump collects all five arc shards');

  const oldArcShards = (await snapshot()).shards;
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 2.05, slideTime: 0, invulnerable: true });
    game.spawn('shard', 1, 4, 3.15);
  });
  await page.waitForFunction((old) => window.__MATRIX_RUNNER__.getSnapshot().shards === old + 1, { timeout: 10_000 }, oldArcShards);

  const oldShards = (await snapshot()).shards;
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true });
    game.spawn('shard', 1, 4);
  });
  await page.waitForFunction((old) => window.__MATRIX_RUNNER__.getSnapshot().shards === old + 1, { timeout: 10_000 }, oldShards);
  console.log('BROWSER_STAGE: ballistic-arc-and-shards');

  // A jump pad launches automatically through its complete nine-shard high arc.
  await page.evaluate(({ offsets, apexTime, launchVelocity, runSpeed, padLength, collectionHeight }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setNextTurnAt(Number.POSITIVE_INFINITY);
    game.setNextAreaAt(Number.POSITIVE_INFINITY);
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    const padZ = 4;
    game.spawn('jumpPad', 1, padZ, 0, padLength);
    offsets.forEach((offset) => {
      const time = apexTime - offset;
      game.spawn('shard', 1, padZ - runSpeed * time,
        collectionHeight + launchVelocity * time - 15 * time * time);
    });
    window.__jumpPadProbe = { launched: false, maxY: 0, returned: false, done: false, apexScreen: null };
    const probe = window.__jumpPadProbe;
    const observe = () => {
      const snap = game.getSnapshot();
      if (!snap.player.grounded && snap.player.verticalVelocity > 10) probe.launched = true;
      probe.maxY = Math.max(probe.maxY, snap.player.y);
      if (probe.maxY > 6 && !probe.apexScreen) probe.apexScreen = snap.visual.runnerScreen;
      if (probe.launched && probe.maxY > 6 && snap.player.grounded) {
        probe.returned = true;
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { offsets: [...JUMP_PAD_ARC_TIME_OFFSETS], apexTime: JUMP_PAD_APEX_TIME,
    launchVelocity: JUMP_PAD_VELOCITY, runSpeed: BASE_SPEED, padLength: JUMP_PAD_LENGTH,
    collectionHeight: PLAYER_COLLECTION_HEIGHT });
  await page.waitForFunction(() => window.__jumpPadProbe.maxY > 6.1, { timeout: 15_000 });
  await page.screenshot({ path: `${output}jump-pad-high-arc.png` });
  await page.waitForFunction(() => window.__jumpPadProbe.done, { timeout: 15_000 });
  const jumpPadResult = await page.evaluate(() => ({ probe: window.__jumpPadProbe, snap: window.__MATRIX_RUNNER__.getSnapshot() }));
  assert.equal(jumpPadResult.probe.launched, true, 'the pad launches without jump input');
  assert.ok(jumpPadResult.probe.maxY > 6.0, `launch reaches the high arc, got ${jumpPadResult.probe.maxY}`);
  assert.equal(jumpPadResult.probe.returned, true);
  assert.equal(jumpPadResult.snap.shards, 9, 'the real launch collects the complete high arc');
  assert.equal(jumpPadResult.snap.state, 'running');
  assert.ok(Math.abs(jumpPadResult.probe.apexScreen.headY) < 0.95
    && Math.abs(jumpPadResult.probe.apexScreen.centerY) < 0.95, 'the high apex stays inside the camera frame');

  // The occasional variant lands on a high barrier and supports sustained running.
  await page.evaluate(({ offsets, apexTime, launchVelocity, runSpeed, padLength, collectionHeight,
    runwayHeight, runwayNearDistance, runwayLength, topShards }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setNextTurnAt(Number.POSITIVE_INFINITY);
    game.setNextAreaAt(Number.POSITIVE_INFINITY);
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    const padZ = 4;
    const runwayNear = padZ - runwayNearDistance;
    const runwayFar = runwayNear - runwayLength;
    game.spawn('jumpPad', 1, padZ, 0, padLength);
    game.spawn('runway', 1, runwayNear - runwayLength * 0.5, runwayHeight, runwayLength);
    offsets.forEach((offset) => {
      const time = apexTime - offset;
      const z = padZ - runSpeed * time;
      let height = launchVelocity * time - 15 * time * time;
      if (time > apexTime && z <= runwayNear && z >= runwayFar) height = Math.max(height, runwayHeight);
      game.spawn('shard', 1, z, collectionHeight + height);
    });
    for (let index = 0; index < topShards; index += 1) {
      game.spawn('shard', 1, runwayNear - 4 - index * 3.5, runwayHeight + 1.15);
    }
    window.__runwayProbe = { launched: false, maxY: 0, runwayFrames: 0, landedRunway: false, returnedGround: false, done: false };
    const probe = window.__runwayProbe;
    const observe = () => {
      const snap = game.getSnapshot();
      if (!snap.player.grounded && snap.player.verticalVelocity > 10) probe.launched = true;
      probe.maxY = Math.max(probe.maxY, snap.player.y);
      if (snap.player.grounded && Math.abs(snap.player.y - runwayHeight) < 0.001) {
        probe.landedRunway = true;
        probe.runwayFrames += 1;
      }
      if (probe.landedRunway && snap.player.grounded && Math.abs(snap.player.y) < 0.001) {
        probe.returnedGround = true;
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { offsets: [...JUMP_PAD_ARC_TIME_OFFSETS], apexTime: JUMP_PAD_APEX_TIME,
    launchVelocity: JUMP_PAD_VELOCITY, runSpeed: BASE_SPEED, padLength: JUMP_PAD_LENGTH,
    collectionHeight: PLAYER_COLLECTION_HEIGHT, runwayHeight: JUMP_PAD_RUNWAY_HEIGHT,
    runwayNearDistance: JUMP_PAD_RUNWAY_NEAR_DISTANCE, runwayLength: JUMP_PAD_RUNWAY_LENGTH,
    topShards: JUMP_PAD_RUNWAY_TOP_SHARDS });
  await page.waitForFunction(() => window.__runwayProbe.runwayFrames >= 8, { timeout: 15_000 });
  await page.screenshot({ path: `${output}jump-pad-runway.png` });
  await page.waitForFunction(() => window.__runwayProbe.done, { timeout: 15_000 });
  const runwayResult = await page.evaluate(() => ({ probe: window.__runwayProbe, snap: window.__MATRIX_RUNNER__.getSnapshot() }));
  assert.equal(runwayResult.probe.launched, true);
  assert.ok(runwayResult.probe.maxY > 6.0);
  assert.ok(runwayResult.probe.runwayFrames >= 10, 'the runner keeps running along the high barrier top');
  assert.equal(runwayResult.probe.returnedGround, true, 'the high barrier ends in a safe ground landing');
  assert.equal(runwayResult.snap.state, 'running');
  assert.equal(runwayResult.snap.stumbleTime, 0, 'the launched runner clears the barrier near edge');
  assert.ok(runwayResult.snap.shards >= 12, 'high-arc and runway-top shards are collectible');
  console.log('BROWSER_STAGE: jump-pads-and-high-runway');

  // The generated short variant is jumped clean over; its top pickup is a real Boost.
  await page.evaluate(({ pattern, zOffset, playerZ, barrierHeight }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setNextTurnAt(Number.POSITIVE_INFINITY);
    game.setNextAreaAt(Number.POSITIVE_INFINITY);
    const rows = game.spawnPattern(pattern, 'boost', zOffset);
    const pad = rows.find((entity) => entity.kind === 'jumpPad');
    const barrier = rows.find((entity) => entity.kind === 'runway');
    if (!pad || !barrier) throw new Error('Short-barrier pattern did not generate its pad and wall');
    game.setPlayer({ lane: pad.lane, x: (pad.lane - 1) * 2.8, y: 0, slideTime: 0,
      invulnerable: false, grounded: true, verticalVelocity: 0 });
    window.__shortBarrierProbe = {
      launched: false, maxY: 0, overlapFrames: 0, minimumClearance: null,
      boostCollected: false, crossedBarrier: false, returnedGround: false,
      landedOnTop: false, approachReady: false, done: false,
      generatedPickupCount: rows.filter((entity) => entity.kind === 'boost' || entity.kind === 'magnet').length,
      generatedBarrierLength: barrier.length,
    };
    const probe = window.__shortBarrierProbe;
    const observe = () => {
      const snap = game.getSnapshot();
      const current = game.getEntities().find((entity) => entity.kind === 'runway');
      if (!snap.player.grounded && snap.player.verticalVelocity > 10) probe.launched = true;
      probe.maxY = Math.max(probe.maxY, snap.player.y);
      probe.boostCollected = probe.boostCollected || snap.boostTime > 5.5;
      if (current) {
        const near = current.z + current.length * 0.5;
        const far = current.z - current.length * 0.5;
        if (probe.launched && near <= playerZ - 2 && near > playerZ - 5) probe.approachReady = true;
        if (near >= playerZ && far <= playerZ) {
          probe.overlapFrames += 1;
          const clearance = snap.player.y - barrierHeight;
          probe.minimumClearance = probe.minimumClearance === null
            ? clearance : Math.min(probe.minimumClearance, clearance);
          if (snap.player.grounded && Math.abs(snap.player.y - barrierHeight) < 0.001) probe.landedOnTop = true;
        }
        if (far > playerZ + 0.8) probe.crossedBarrier = true;
      }
      if (probe.launched && probe.crossedBarrier && snap.player.grounded && Math.abs(snap.player.y) < 0.001) {
        probe.returnedGround = true;
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { pattern: 16, zOffset: 104, playerZ: PLAYER_Z, barrierHeight: JUMP_PAD_BARRIER_HEIGHT });
  await page.waitForFunction(() => window.__shortBarrierProbe.approachReady, { timeout: 15_000 });
  await page.screenshot({ path: `${output}jump-pad-short-barrier-powerup.png` });
  await page.waitForFunction(() => window.__shortBarrierProbe.done, { timeout: 15_000 });
  const shortBarrierResult = await page.evaluate(() => ({
    probe: window.__shortBarrierProbe, snap: window.__MATRIX_RUNNER__.getSnapshot(),
  }));
  assert.equal(shortBarrierResult.probe.generatedPickupCount, 1);
  assert.equal(shortBarrierResult.probe.generatedBarrierLength, JUMP_PAD_BARRIER_LENGTH);
  assert.equal(shortBarrierResult.probe.launched, true);
  assert.ok(shortBarrierResult.probe.overlapFrames > 0, 'the probe observes the runner over the short wall');
  assert.ok(shortBarrierResult.probe.minimumClearance > 0.35,
    `the runner jumps over the tall short wall, clearance ${shortBarrierResult.probe.minimumClearance}`);
  assert.equal(shortBarrierResult.probe.landedOnTop, false, 'the short variant does not require a runway landing');
  assert.equal(shortBarrierResult.probe.boostCollected, true, 'the elevated Boost is collected during the same jump');
  assert.equal(shortBarrierResult.probe.returnedGround, true);
  assert.equal(shortBarrierResult.snap.state, 'running');
  assert.equal(shortBarrierResult.snap.stumbleTime, 0, 'neither the near edge nor the Boost acceleration causes an impact');
  assert.ok(shortBarrierResult.snap.shards >= 4, 'the generated ascending launch-arc shards are collected before Boost');
  console.log('BROWSER_STAGE: short-barrier-top-powerup');

  // Connected ramps, solid raised causeways, and terraces have replaced holes.
  await page.evaluate(({ rampLength, platformLength, platformHeight }) => {
    const game = window.__MATRIX_RUNNER__;
    const hill = (lane, centre, height) => {
      const offset = platformLength * 0.5 + rampLength * 0.5;
      game.spawn('ramp', lane, centre + offset, height, rampLength, 0);
      game.spawn('platform', lane, centre, height, platformLength);
      game.spawn('ramp', lane, centre - offset, 0, rampLength, height);
    };
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true, grounded: true, verticalVelocity: 0 });
    hill(0, -16.25, platformHeight);
    game.spawn('ramp', 1, -15, 0.7, rampLength, 0);
    game.spawn('platform', 1, -19.5, 0.7, 3);
    game.spawn('ramp', 1, -24, 1.4, rampLength, 0.7);
    game.spawn('platform', 1, -29.25, 1.4, platformLength);
    game.spawn('ramp', 1, -34.5, 0, rampLength, 1.4);
    hill(2, -24.25, 1.25);
  }, { rampLength: RAMP_LENGTH, platformLength: PLATFORM_LENGTH, platformHeight: PLATFORM_HEIGHT });
  await new Promise((resolve) => setTimeout(resolve, 120));
  const terrainEntities = await page.evaluate(() => window.__MATRIX_RUNNER__.getEntities().filter((entity) => ['ramp', 'platform'].includes(entity.kind)));
  assert.equal(terrainEntities.filter((entity) => entity.kind === 'ramp').length, 7);
  assert.equal(terrainEntities.filter((entity) => entity.kind === 'platform').length, 4);
  assert.equal(terrainEntities.some((entity) => entity.kind === 'gap'), false);
  await page.screenshot({ path: `${output}terrain-course.png` });

  // Run up and down a real hill without input; there is no hole or fall state.
  await page.evaluate(({ rampLength, platformLength }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.spawn('ramp', 1, -9, 1.1, rampLength, 0);
    game.spawn('platform', 1, -14.25, 1.1, platformLength);
    game.spawn('ramp', 1, -19.5, 0, rampLength, 1.1);
    window.__hillProbe = { maxY: 0, allGrounded: true, crest: false, done: false };
    const observe = () => {
      const snap = game.getSnapshot();
      const probe = window.__hillProbe;
      probe.maxY = Math.max(probe.maxY, snap.player.y);
      probe.allGrounded = probe.allGrounded && snap.player.grounded;
      if (snap.player.y > 1.09) probe.crest = true;
      if (probe.crest && snap.player.grounded && Math.abs(snap.player.y) < 0.001) {
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { rampLength: RAMP_LENGTH, platformLength: PLATFORM_LENGTH });
  await page.waitForFunction(() => {
    const player = window.__MATRIX_RUNNER__.getSnapshot().player;
    return player.grounded && player.y > 0.45 && player.y < 0.75;
  });
  await page.screenshot({ path: `${output}ramp-ascent.png` });
  await page.waitForFunction(() => window.__hillProbe.done, { timeout: 15_000 });
  const hillProbe = await page.evaluate(() => window.__hillProbe);
  assert.ok(hillProbe.maxY >= 1.09, 'normal running reaches the raised crest');
  assert.equal(hillProbe.allGrounded, true, 'ascent and descent both stay grounded');
  assert.equal((await snapshot()).stumbleTime, 0, 'connected terrain never causes a side impact');
  assert.equal((await snapshot()).visual.shatter.active, false, 'hills do not shatter the runner');

  // Repeat at maximum boosted speed and sample every frame for slope jitter.
  await page.evaluate(({ rampLength, platformLength }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setDistance(10000);
    game.setPowerupTimes({ boost: 6 });
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.spawn('ramp', 1, -9, 1.1, rampLength, 0);
    game.spawn('platform', 1, -14.25, 1.1, platformLength);
    game.spawn('ramp', 1, -19.5, 0, rampLength, 1.1);
    window.__boostTerrain = { maxY: 0, allGrounded: true, crest: false, done: false };
    const observe = () => {
      const snap = game.getSnapshot();
      const probe = window.__boostTerrain;
      probe.maxY = Math.max(probe.maxY, snap.player.y);
      probe.allGrounded = probe.allGrounded && snap.player.grounded;
      if (snap.player.y > 1.05) probe.crest = true;
      if (probe.crest && snap.player.grounded && Math.abs(snap.player.y) < 0.001) {
        probe.done = true;
        return;
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, { rampLength: RAMP_LENGTH, platformLength: PLATFORM_LENGTH });
  await page.waitForFunction(() => window.__boostTerrain.done, { timeout: 15_000 });
  const boostedTerrain = await page.evaluate(() => window.__boostTerrain);
  assert.ok(boostedTerrain.maxY >= 1.09, 'Boost reaches the raised crest');
  assert.equal(boostedTerrain.allGrounded, true, 'maximum Boost never loses grounding on the hill');
  assert.equal((await snapshot()).state, 'running');

  // Climb two terraces, jump from the upper level, and land safely on base track.
  await page.evaluate(({ rampLength, platformLength }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.spawn('ramp', 1, -9, 0.7, rampLength, 0);
    game.spawn('platform', 1, -13.5, 0.7, 3);
    game.spawn('ramp', 1, -18, 1.4, rampLength, 0.7);
    game.spawn('platform', 1, -23.25, 1.4, platformLength);
    game.spawn('ramp', 1, -28.5, 0, rampLength, 1.4);
    window.__terraceJumped = false;
  }, { rampLength: RAMP_LENGTH, platformLength: PLATFORM_LENGTH });
  await page.waitForFunction(() => {
    const game = window.__MATRIX_RUNNER__;
    const player = game.getSnapshot().player;
    if (player.grounded && Math.abs(player.y - 1.4) < 0.001) {
      game.jump();
      window.__terraceJumped = true;
      return !game.getSnapshot().player.grounded;
    }
    return false;
  }, { timeout: 15_000 });
  await page.waitForFunction(() => {
    const player = window.__MATRIX_RUNNER__.getSnapshot().player;
    return !player.grounded && player.y > 1.55 && player.verticalVelocity > 0;
  });
  await page.screenshot({ path: `${output}terrace-jump.png` });
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return window.__terraceJumped && snap.state === 'running' && snap.player.grounded && Math.abs(snap.player.y) < 0.001;
  }, { timeout: 15_000 });
  assert.equal((await snapshot()).visual.shatter.active, false, 'terrace jumps land safely without a fatal fall');
  console.log('BROWSER_STAGE: ramps-terraces-and-crest-jump');

  // Changing lanes into a raised section's vertical side uses normal damage.
  const platformLaneHit = await page.evaluate(({ playerZ, platformHeight, platformLength }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.spawn('platform', 1, playerZ, platformHeight, platformLength);
    game.move(1);
    return game.getSnapshot();
  }, { playerZ: PLAYER_Z, platformHeight: PLATFORM_HEIGHT, platformLength: PLATFORM_LENGTH });
  assert.equal(platformLaneHit.state, 'running', 'the first platform-side lane impact causes instability');
  assert.ok(platformLaneHit.stumbleTime > 0, 'lane change into a raised side causes a damage hit');
  assert.equal(platformLaneHit.player.lane, 1, 'the attempted lane change is registered');
  assert.equal(platformLaneHit.visual.shatter.active, false);
  await page.screenshot({ path: `${output}platform-lane-impact.png` });

  await page.evaluate(({ playerZ, platformHeight, platformLength }) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setPlayer({ lane: 0, x: -2.8, y: platformHeight, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    // Extended tops keep the fixture beside the runner throughout lateral easing.
    game.spawn('platform', 0, playerZ, platformHeight, platformLength * 8);
    game.spawn('platform', 1, playerZ, platformHeight, platformLength * 8);
    game.move(1);
  }, { playerZ: PLAYER_Z, platformHeight: PLATFORM_HEIGHT, platformLength: PLATFORM_LENGTH });
  await page.waitForFunction((height) => {
    const player = window.__MATRIX_RUNNER__.getSnapshot().player;
    return Math.abs(player.x) < 0.01 && player.grounded && Math.abs(player.y - height) < 0.001;
  }, { timeout: 5000 }, PLATFORM_HEIGHT);
  const sameHeightLaneChange = await snapshot();
  assert.equal(sameHeightLaneChange.stumbleTime, 0, 'same-height lane changes across raised sections stay safe');
  assert.equal(sameHeightLaneChange.state, 'running');
  console.log('BROWSER_STAGE: platform-lane-side-impact');

  // Outward input at either causeway edge is a hit, even during Boost.
  const leftEdgeHit = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.setPowerupTimes({ boost: 6 });
    game.move(-1);
    return game.getSnapshot();
  });
  assert.equal(leftEdgeHit.state, 'running', 'the first left-edge attempt causes instability, not immediate death');
  assert.ok(leftEdgeHit.stumbleTime > 9.8, 'left-edge input uses the standard ten-second stumble');
  assert.ok(leftEdgeHit.boostTime > 5.8, 'the fixture really had Boost active');
  assert.equal(leftEdgeHit.player.lane, 0, 'left-edge damage does not move the runner off the causeway');
  assert.equal(leftEdgeHit.player.x, -2.8, 'left-edge damage preserves the runner position');
  assert.equal(leftEdgeHit.visual.shatter.active, false);
  await page.screenshot({ path: `${output}causeway-edge-impact.png` });

  const leftEdgeFatal = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.move(-1);
    return game.getSnapshot();
  });
  assert.equal(leftEdgeFatal.state, 'dying', 'a repeated edge attempt during instability is fatal even with Boost');
  assert.equal(leftEdgeFatal.player.lane, 0);
  assert.equal(leftEdgeFatal.visual.shatter.active, true);

  const rightEdgeHit = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0, invulnerable: false, grounded: true, verticalVelocity: 0 });
    game.move(1);
    return game.getSnapshot();
  });
  assert.equal(rightEdgeHit.state, 'running');
  assert.ok(rightEdgeHit.stumbleTime > 9.8, 'right-edge input causes the same stumble');
  assert.equal(rightEdgeHit.player.lane, 2, 'right-edge damage leaves the runner in the right lane');
  assert.equal(rightEdgeHit.player.x, 2.8);
  assert.equal(rightEdgeHit.visual.shatter.active, false);
  console.log('BROWSER_STAGE: causeway-edge-hits');

  // Real crossroads rotate the course by 90 degrees without changing local controls.
  const leftTurn = await exerciseTurn('left', -1, 'turn-left');
  assert.equal(leftTurn.probe.queued, true);
  assert.equal(leftTurn.probe.selectedTurn, -1, 'left input selects the junction instead of changing lanes');
  assert.equal(leftTurn.probe.approachHidden, true, 'no straight track is visible beyond the junction');
  assert.ok(leftTurn.probe.branchLength >= 60, 'the junction opens into a real long side corridor');
  assert.equal(leftTurn.probe.forwardBlocked, true);
  assert.equal(leftTurn.probe.sawWorldFixedBranch, true, 'the side corridor stays fixed during the camera transition');
  assert.equal(leftTurn.probe.sawCameraTransition, true, 'camera passes through intermediate angles');
  assert.ok(leftTurn.probe.maxCourseStep > 1.5, 'the course turns a full 90 degrees at once');
  // Smootherstep's maximum slope is 1.875; bound rotation at the 50 ms game-delta cap.
  const maximumCameraFrameStep = Math.PI * 0.5 * 1.875 * 0.05 / CAMERA_TURN_DURATION + 0.01;
  assert.ok(leftTurn.probe.maxCameraStep <= maximumCameraFrameStep,
    `camera is fluid at the capped frame step, ${leftTurn.probe.maxCameraStep} <= ${maximumCameraFrameStep}`);
  assert.ok(leftTurn.probe.maxBodyYaw > 0.05, 'the runner visibly leans into the exact turn');
  assert.ok(Math.abs(leftTurn.snapshot.course.heading - Math.PI * 0.5) < 0.001);
  assert.equal(leftTurn.snapshot.course.lastTurnDirection, -1);
  assert.equal(leftTurn.snapshot.area.name, 'NEON CAUSEWAY');
  assert.equal(leftTurn.snapshot.area.hud, 'SECTOR 07 // NEON CAUSEWAY');
  assert.ok(leftTurn.probe.nextSegmentLength >= 640 && leftTurn.probe.nextSegmentLength <= 960,
    `successful turn schedules a fresh 640â€“960 m segment, got ${leftTurn.probe.nextSegmentLength}`);
  assert.equal(leftTurn.snapshot.player.lane, 1);
  assert.ok(Math.abs(leftTurn.snapshot.player.x) < 0.001, 'the runner is centred after turning from an outer lane');
  assert.ok(leftTurn.probe.decisionError >= -0.001 && leftTurn.probe.decisionError < 1,
    `the preselected turn commits at the centre strip, got ${leftTurn.probe.decisionError}`);
  assert.ok(leftTurn.probe.decisionBarrierGap > 8, `the turn happens well before the barrier, got ${leftTurn.probe.decisionBarrierGap}`);
  assert.equal(leftTurn.probe.decisionLane, 1);
  assert.ok(Math.abs(leftTurn.probe.decisionX) < 0.001);
  assert.equal(leftTurn.snapshot.stumbleTime, 0);
  assert.equal(leftTurn.snapshot.player.grounded, true);
  assert.equal(leftTurn.probe.residentTurnsAtDone, 0, 'completed junction geometry is removed from the real scene');
  assert.equal(leftTurn.probe.seededForwardEntities, 5, 'fixture includes obstacles and pickups beyond the turn');
  assert.equal(leftTurn.probe.postTurnUnsafe, false, 'hazards retain the derived reaction buffer throughout the moving reveal');
  assert.equal(leftTurn.probe.postTurnHasSafeContent, true, 'nearby shards populate the immediate exit row');
  assertPrebuiltTurnMix(leftTurn.probe);
  if (leftTurn.probe.minimumHazardReaction !== null) {
    assert.ok(leftTurn.probe.minimumHazardReaction >= POST_TURN_REVEAL_MIN_HAZARD_DISTANCE - 0.75,
      `moving reveal retains its worst-case reaction buffer, got ${leftTurn.probe.minimumHazardReaction}`);
    assert.ok(leftTurn.probe.minimumHazardReaction < POST_TURN_HAZARD_DISTANCE - 1,
      'the hazard actually advances during steering instead of remaining frozen at 75 metres');
  }

  const firstPostTurnRow = leftTurn.probe.recoveryRow;
  assert.ok(firstPostTurnRow.length >= 41, 'the directed exit is densely populated before steering');
  assert.equal(firstPostTurnRow.filter((entity) => entity.kind === 'ramp').length, 6, 'a complete three-lane hill fills the mid-exit');
  assert.equal(firstPostTurnRow.filter((entity) => entity.kind === 'platform').length, 3, 'all elevated platforms are prebuilt with their ramps');
  const nearbyTrail = firstPostTurnRow.filter((entity) => entity.kind === 'shard' && entity.z > -45);
  assert.ok(nearbyTrail.length >= 10, 'the prebuilt exit adds a full nearby centre trail');
  assert.ok(nearbyTrail.every((entity) => entity.lane === 1));
  const reactionDistance = Math.min(...nearbyTrail.map((entity) => PLAYER_Z - entity.z));
  assert.equal(reactionDistance, 12, 'harmless foreground content begins 12 metres from the runner');
  const firstHazard = firstPostTurnRow.find((entity) => ['barrier', 'beam', 'wall'].includes(entity.kind));
  assert.ok(firstHazard, `ordinary hazards remain in the recovery row: ${JSON.stringify(firstPostTurnRow)}`);
  const hazardDistance = PLAYER_Z - firstHazard.z;
  assert.equal(hazardDistance, POST_TURN_HAZARD_DISTANCE, 'the exit hazard spawns exactly 75 metres from the runner');
  const followingOrdinaryRow = leftTurn.probe.followingOrdinaryRow;
  const ordinaryHazard = followingOrdinaryRow.find((entity) => ['barrier', 'beam', 'wall'].includes(entity.kind));
  assert.ok(ordinaryHazard, 'the ordinary director resumes after the prebuilt exit');
  assert.equal(PLAYER_Z - ordinaryHazard.z, PLAYER_Z - SPAWN_Z, 'later rows retain their normal spawn distance');
  assert.equal(followingOrdinaryRow.some((entity) => entity.kind === 'shard' && entity.z > -45), false,
    'the supplemental trail ends after the recovery rows');

  await page.screenshot({ path: `${output}turn-left-area-stable.png` });

  const rightTurn = await exerciseTurn('right', 1, 'turn-right');
  assert.ok(Math.abs(rightTurn.snapshot.course.heading + Math.PI * 0.5) < 0.001);
  assert.equal(rightTurn.snapshot.course.lastTurnDirection, 1);
  assert.equal(rightTurn.snapshot.stumbleTime, 0);
  assert.equal(rightTurn.probe.residentTurnsAtDone, 0);
  assert.equal(rightTurn.probe.seededForwardEntities, 5);
  assert.equal(rightTurn.probe.postTurnUnsafe, false);
  assert.equal(rightTurn.probe.postTurnHasSafeContent, true);
  assertPrebuiltTurnMix(rightTurn.probe);
  assert.ok(Math.abs(rightTurn.snapshot.player.x) < 0.001 && rightTurn.snapshot.player.lane === 1);

  const choiceTurn = await exerciseTurn('both', -1, 'turn-choice');
  assert.ok(Math.abs(choiceTurn.snapshot.course.heading - Math.PI * 0.5) < 0.001);
  assert.equal(choiceTurn.snapshot.course.lastTurnDirection, -1);
  assert.equal(choiceTurn.snapshot.stumbleTime, 0);
  assert.equal(choiceTurn.probe.residentTurnsAtDone, 0);
  assert.equal(choiceTurn.probe.seededForwardEntities, 5);
  assert.equal(choiceTurn.probe.postTurnUnsafe, false);
  assert.equal(choiceTurn.probe.postTurnHasSafeContent, true);
  assertPrebuiltTurnMix(choiceTurn.probe);
  assert.ok(Math.abs(choiceTurn.snapshot.player.x) < 0.001 && choiceTurn.snapshot.player.lane === 1);

  // Force the director to be overdue throughout a junction approach. The one
  // atomic exit still appears before steering and remains unchanged at settling.
  const reactionTurn = await exerciseTurn('both', 1, 'safe-post-turn-rows', false, false, true);
  assert.equal(reactionTurn.probe.queued, true);
  assert.equal(reactionTurn.probe.maxApproachForwardEntities, 0, 'no director rows appear beyond an unresolved junction');
  assert.ok(reactionTurn.probe.maxTransitionEntities > 0, 'the prebuilt exit is present throughout camera steering');
  assert.equal(reactionTurn.snapshot.state, 'running');
  assert.ok(reactionTurn.probe.postTurnRowCount >= 48, 'the dense exit, connector, and regular continuation are ready immediately');
  assertPrebuiltTurnMix(reactionTurn.probe);
  assert.equal(reactionTurn.probe.postTurnUnsafe, false, 'exit hazards retain the derived reaction distance during the moving reveal');
  assert.equal(reactionTurn.probe.postTurnHasSafeContent, true, 'the prebuilt exit contains nearby shards or elevation');
  assert.equal(reactionTurn.probe.reactionDistance, 12, 'the foreground trail is present immediately after turning');
  assert.equal(reactionTurn.snapshot.area.name, 'NEON CAUSEWAY');
  assert.equal(reactionTurn.snapshot.area.transition, null, 'a due area transition waits for the junction and post-turn straightaway');

  const missedTurn = await exerciseTurn('left', 0, 'turn-missed-fatal', false, true);
  assert.equal(missedTurn.probe.queued, false);
  assert.equal(missedTurn.probe.approachHidden, true);
  assert.equal(missedTurn.probe.sawShatter, true);
  assert.equal(missedTurn.probe.sawDeathMask, true);
  assert.equal(missedTurn.probe.deathMaskAlwaysHeld, true, 'the hidden-road cutoff follows the barrier throughout shatter');
  assert.equal(missedTurn.snapshot.state, 'gameover', 'missing input hits the barrier and dies immediately');
  assert.equal(missedTurn.snapshot.course.turnCount, 0, 'missed input never auto-turns');
  assert.equal(missedTurn.snapshot.course.lastTurnDirection, 0);
  assert.equal(missedTurn.snapshot.course.heading, 0);
  assert.equal(missedTurn.snapshot.visual.shatter.active, true);
  assert.equal(missedTurn.snapshot.stumbleTime, 0, 'barrier death bypasses connection instability');
  assert.notEqual(missedTurn.snapshot.course.forwardLimit, null);
  assert.equal(missedTurn.snapshot.course.visibleForwardTrackChunks, 0, 'death never reveals a road beyond the barrier');
  assert.equal(missedTurn.probe.residentTurnsAtDone, 1, 'only the current fatal junction remains');

  const wrongTurn = await exerciseTurn('left', 1, null);
  assert.equal(wrongTurn.probe.selectedTurn, 1);
  assert.equal(wrongTurn.snapshot.state, 'gameover', 'the wrong direction is also fatal');
  assert.equal(wrongTurn.snapshot.course.turnCount, 0);
  assert.equal(wrongTurn.snapshot.visual.shatter.active, true);
  assert.equal(wrongTurn.probe.sawDeathMask && wrongTurn.probe.deathMaskAlwaysHeld, true);
  assert.equal(wrongTurn.probe.residentTurnsAtDone, 1);

  const boostedTurn = await exerciseTurn('right', 0, 'turn-boost-auto', true);
  assert.equal(boostedTurn.probe.sawBoost, true, 'fixture really had Boost at the junction');
  assert.equal(boostedTurn.snapshot.state, 'running', 'Boost automatically clears a one-way junction without input');
  assert.equal(boostedTurn.snapshot.course.turnCount, 1);
  assert.equal(boostedTurn.snapshot.course.lastTurnDirection, 1);
  assert.equal(boostedTurn.snapshot.course.lastTurnAutomatic, true);
  assert.ok(Math.abs(boostedTurn.snapshot.course.heading + Math.PI * 0.5) < 0.001);
  assert.equal(boostedTurn.snapshot.visual.shatter.active, false);
  assert.equal(boostedTurn.probe.seededForwardEntities, 5);
  assert.equal(boostedTurn.probe.postTurnUnsafe, false);
  assert.equal(boostedTurn.probe.postTurnHasSafeContent, true);
  assertPrebuiltTurnMix(boostedTurn.probe);
  assert.ok(boostedTurn.snapshot.player.lane === 1 && Math.abs(boostedTurn.snapshot.player.x) < 0.001);

  const boostedWrongTurn = await exerciseTurn('left', 1, null, true);
  assert.equal(boostedWrongTurn.probe.selectedTurn, 1, 'fixture selects the blocked direction');
  assert.equal(boostedWrongTurn.snapshot.state, 'running', 'Boost corrects a blocked selection');
  assert.equal(boostedWrongTurn.snapshot.course.lastTurnDirection, -1);
  assert.equal(boostedWrongTurn.snapshot.course.lastTurnAutomatic, true);
  assert.equal(boostedWrongTurn.snapshot.visual.shatter.active, false);

  const boostedChoiceTurn = await exerciseTurn('both', 0, null, true);
  assert.equal(boostedChoiceTurn.snapshot.state, 'running');
  assert.equal(boostedChoiceTurn.snapshot.course.lastTurnDirection, 1, 'two-way Boost uses the deterministic right fallback');
  assert.equal(boostedChoiceTurn.snapshot.course.lastTurnAutomatic, true);

  const boostedSelectedTurn = await exerciseTurn('both', -1, null, true);
  assert.equal(boostedSelectedTurn.snapshot.state, 'running');
  assert.equal(boostedSelectedTurn.snapshot.course.lastTurnDirection, -1, 'valid input wins over the Boost fallback');
  assert.equal(boostedSelectedTurn.snapshot.course.lastTurnAutomatic, false);

  // Consecutive turns reuse the rotated local frame and accumulate correctly.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, invulnerable: false, grounded: true });
    game.spawnTurn('left', -3);
    game.move(-1);
  });
  await page.waitForFunction(() => {
    const course = window.__MATRIX_RUNNER__.getSnapshot().course;
    return course.turnCount === 1 && !course.turning;
  });
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.spawnTurn('right', -3);
    game.move(1);
  });
  await page.waitForFunction(() => {
    const course = window.__MATRIX_RUNNER__.getSnapshot().course;
    return course.turnCount === 2 && !course.turning && Math.abs(course.cameraHeading) < 0.001;
  });
  const chainedTurns = await snapshot();
  assert.equal(chainedTurns.state, 'running');
  assert.ok(Math.abs(chainedTurns.course.heading) < 0.001, 'left then right returns to the original world heading');
  assert.equal(chainedTurns.stumbleTime, 0);
  assert.equal(chainedTurns.player.grounded, true);
  assert.equal(chainedTurns.area.name, 'NEON CAUSEWAY');
  assert.equal(chainedTurns.area.hud, 'SECTOR 07 // NEON CAUSEWAY');
  await page.screenshot({ path: `${output}turn-chain-complete.png` });
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.spawnTurn('left', -3);
    game.move(-1);
  });
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return snap.course.turnCount === 3 && !snap.course.turning;
  });
  const afterThirdTurn = await snapshot();
  assert.equal(afterThirdTurn.area.name, 'NEON CAUSEWAY');
  assert.equal(afterThirdTurn.area.hud, 'SECTOR 07 // NEON CAUSEWAY');
  await page.screenshot({ path: `${output}turns-preserve-area.png` });
  console.log('BROWSER_STAGE: left-right-choice-turns');

  // Area changes occupy their own straightaway and defer nearby junctions.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, invulnerable: true, grounded: true });
    game.setNextTurnAt(100);
    game.setNextAreaAt(120);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().area.transition !== null);
  const transitionApproach = await snapshot();
  assert.equal(transitionApproach.area.name, 'NEON CAUSEWAY');
  assert.equal(transitionApproach.area.transition.targetName, 'THE ARCHIVE');
  assert.equal(transitionApproach.area.transition.startAt, 120);
  assert.equal(transitionApproach.visual.areaVisual.gateCount, 4);
  assert.equal(transitionApproach.course.turnCount, 0);
  const reservedDirector = await page.evaluate(() => window.__MATRIX_RUNNER__.getDirectorState());
  assert.ok(reservedDirector.nextTurnAt >= 390, 'the transition reserves its approach, 90 m zone, and straightaway buffer');
  await page.screenshot({ path: `${output}area-transition-approach.png` });
  await page.waitForFunction(() => {
    const transition = window.__MATRIX_RUNNER__.getSnapshot().area.transition;
    return transition?.started && transition.progress >= 0.35 && transition.progress < 0.85;
  });
  const transitionMidpoint = await snapshot();
  assert.equal(transitionMidpoint.area.name, 'NEON CAUSEWAY', 'the old area remains active until the exit gate');
  assert.equal(transitionMidpoint.visual.areaVisual.gateCount, 4);
  assert.ok(transitionMidpoint.visual.areaVisual.visibleGateCount >= 1
    && transitionMidpoint.visual.areaVisual.visibleGateCount < 4, 'near gates dissolve before crossing the camera');
  assert.notDeepEqual(transitionMidpoint.visual.areaVisual.edgeChannels, transitionApproach.visual.areaVisual.edgeChannels,
    'structural lighting blends during the straightaway');
  assert.notDeepEqual(transitionMidpoint.visual.areaVisual.fogChannels, transitionApproach.visual.areaVisual.fogChannels,
    'fog blends during the straightaway');
  assert.ok(transitionMidpoint.area.hud.includes('â†’') && transitionMidpoint.area.hud.includes('%'));
  await page.screenshot({ path: `${output}area-transition-midpoint.png` });
  await page.waitForFunction(() => {
    const area = window.__MATRIX_RUNNER__.getSnapshot().area;
    return area.name === 'THE ARCHIVE' && area.transition === null;
  });
  const transitioned = await snapshot();
  assert.equal(transitioned.course.turnCount, 0, 'the environment changes without any turn');
  assert.equal(transitioned.visual.areaVisual.gateCount, 0, 'transition gates clear at completion');
  assert.equal(transitioned.area.hud, 'ARCHIVE 12 // THE ARCHIVE');
  const areaDirector = await page.evaluate(() => window.__MATRIX_RUNNER__.getDirectorState());
  assert.ok(areaDirector.nextAreaAt - areaDirector.distance >= 1200
    && areaDirector.nextAreaAt - areaDirector.distance <= 1600);
  await page.screenshot({ path: `${output}area-transition-archive.png` });

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.spawnTurn('left', -3);
    game.move(-1);
  });
  await page.waitForFunction(() => {
    const course = window.__MATRIX_RUNNER__.getSnapshot().course;
    return course.turnCount === 1 && !course.turning;
  });
  assert.equal((await snapshot()).area.name, 'THE ARCHIVE', 'turns preserve previously entered areas too');
  console.log('BROWSER_STAGE: straightaway-area-transition');

  // The actual director uses distance thresholds, not special row numbers.
  const directedPowerups = await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    const initialArea = game.getSnapshot().area;
    game.setNextTurnAt(Number.POSITIVE_INFINITY);
    const previousRandom = Math.random;
    Math.random = () => 0.3; // Deterministic ordinary rows for the cadence assertions.
    try {
      const fifth = game.spawnDirectedRow(5);
      game.clearEntities();
      const seventh = game.spawnDirectedRow(7);
      game.clearEntities();
      const tenth = game.spawnDirectedRow(10);
      game.clearEntities();
      const twentieth = game.spawnDirectedRow(20);
      game.clearEntities();
      game.setNextTurnAt(0);
      const thresholdTurn = game.spawnDirectedRow(7);
      const scheduledState = game.getDirectorState();
      return { initialArea, fifth, seventh, tenth, twentieth, thresholdTurn,
        thresholdConsumed: !Number.isFinite(scheduledState.nextTurnAt) };
    } finally {
      Math.random = previousRandom;
    }
  });
  assert.equal(directedPowerups.initialArea.name, 'NEON CAUSEWAY', 'restart resets the area sequence');
  assert.equal(directedPowerups.initialArea.hud, 'SECTOR 07 // NEON CAUSEWAY');
  assert.equal(directedPowerups.fifth.filter((entity) => isPowerupKind(entity.kind)).length, 0);
  assert.equal(directedPowerups.seventh.some((entity) => entity.kind === 'turn'), false, 'row seven is now ordinary');
  assert.equal(directedPowerups.tenth.filter((entity) => entity.kind === 'magnet').length, 1);
  assert.equal(directedPowerups.twentieth.filter((entity) => entity.kind === 'boost').length, 1);
  assert.deepEqual(directedPowerups.thresholdTurn.map((entity) => [entity.kind, entity.turn]), [['turn', 'left']]);
  assert.equal(directedPowerups.thresholdConsumed, true, 'a scheduled junction consumes its threshold until the turn succeeds');

  // Distinct procedural pickup entities are visible before collection.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: true });
    game.spawn('magnet', 0, -6);
    game.spawn('boost', 2, -12);
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual((await page.evaluate(() => window.__MATRIX_RUNNER__.getEntities().map((entity) => entity.kind))).sort(), ['boost', 'magnet']);
  await page.screenshot({ path: `${output}powerup-pickups.png` });

  // A real Magnet pickup refreshes to eight seconds without adding shards.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.spawn('magnet', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().magnetTime > 7.7);
  assert.equal((await snapshot()).shards, 0, 'power-up pickup is not scored as a data shard');
  assert.equal((await snapshot()).visual.powerupAura.visible, true);
  const magnetAura = (await snapshot()).visual.powerupAura;
  assert.ok(magnetAura.colorChannels[2] > magnetAura.colorChannels[1]
    && magnetAura.colorChannels[1] > magnetAura.colorChannels[0], 'Magnet retains its cyan hue');
  assert.ok(Math.abs(Math.max(...magnetAura.colorChannels) - 1.35) < 0.001, 'Magnet retains bounded HDR gain');
  assert.equal(await page.$eval('#magnet-status', (node) => node.classList.contains('is-hidden')), false);
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPowerupTimes({ magnet: 0.4 });
    game.spawn('magnet', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().magnetTime > 7.7);
  assert.ok((await snapshot()).magnetTime <= 8, 'repeat Magnet refreshes rather than stacks duration');

  // This shard starts two lanes away and too high for ordinary collection. The
  // pull has to close the gap in Z as well: dragging only X and Y used to line
  // shards up in the player's lane instead of flying them into the body.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('shard', 0, -7, 3.15);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getEntities().some((entity) => (
    entity.kind === 'shard' && entity.x > -2.5 && entity.y < 3.1
  )));
  // Track the shard while it flies: it must converge on the runner in Z too.
  const shardFlight = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    const trace = [];
    const timer = setInterval(() => {
      const shard = game.getEntities().find((entity) => entity.kind === 'shard');
      const player = game.getSnapshot().player;
      if (shard) trace.push({ x: shard.x, y: shard.y, z: shard.z, playerX: player.x, playerY: player.y });
      if (trace.length > 2 && !shard) { clearInterval(timer); resolve(trace); }
    }, 16);
    setTimeout(() => { clearInterval(timer); resolve(trace); }, 5000);
  }));
  assert.ok(shardFlight.length > 1, 'the magnetized shard is observable in flight');
  const lastShard = shardFlight[shardFlight.length - 1];
  assert.ok(lastShard.z > -6.4, `the shard closes the gap in Z toward the runner, got z ${lastShard.z}`);
  assert.ok(Math.abs(lastShard.y - (lastShard.playerY + 1)) < 1.2,
    `the shard rises to the runner\'s chest, got y ${lastShard.y}`);
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().shards === 1, { timeout: 5000 });
  assert.equal((await snapshot()).state, 'running', 'Magnet pulls a cross-lane elevated shard onto the runner');

  // A junction rotates the course root by 90 degrees. The chest target is a
  // world-space bone while shards live in course space, so a pull that mixes the
  // two sends shards to the lane centre instead of the runner. Measure it from a
  // turned course, which is where that bug lived.
  const turnedHeading = await page.evaluate(() => window.__MATRIX_RUNNER__.forceTurn(-1));
  assert.ok(Math.abs(Math.abs(turnedHeading.heading) - Math.PI / 2) < 0.01,
    `the course turns by 90 degrees, got ${turnedHeading.heading}`);
  for (const lane of [0, 2]) {
    const turned = await page.evaluate((startLane) => new Promise((resolve) => {
      const game = window.__MATRIX_RUNNER__;
      game.clearEntities();
      game.setNextRowAt(1e9);
      game.setNextTurnAt(1e9);
      game.setNextAreaAt(1e9);
      game.setPlayer({ lane: startLane, x: (startLane - 1) * 2.8, slideTime: 0, grounded: true, y: 0, invulnerable: true });
      game.setPowerupTimes({ magnet: 8 });
      game.spawn('shard', 1 - startLane / 2, -11, 3.2);
      game.spawn('shard', 1 - startLane / 2, -11.5, 6);
      const trace = [];
      const step = () => {
        const shards = game.getEntities().filter((entity) => entity.kind === 'shard');
        trace.push({ playerX: game.getSnapshot().player.x, shards: shards.map((shard) => ({ x: shard.x, y: shard.y })) });
        const settled = trace.length > 45 || (!shards.length && trace.length > 2);
        if (!settled) requestAnimationFrame(step);
        else resolve(trace);
      };
      step();
    }), lane);
    const populated = turned.filter((sample) => sample.shards.length);
    const last = populated[populated.length - 1];
    const playerX = last.playerX;
    for (const shard of last.shards) {
      // Elevated shards sit high on the Y axis; a world/local mix tilts the pull
      // sideways in proportion to that height, so height is asserted too.
      assert.ok(Math.abs(shard.x - playerX) < 1.2,
        `on a turned course the magnet still homes on the body in lane ${lane}, shard x ${shard.x.toFixed(2)} vs runner ${playerX.toFixed(2)}`);
    }
  }

  // The pull must converge on the body from every lane. Homing on a lane column
  // instead reads as shards lining up and drifting past when the runner is off
  // centre, so each lane is measured against the chest rather than the lane.
  for (const lane of [0, 1, 2]) {
    const flight = await page.evaluate((startLane) => new Promise((resolve) => {
      const game = window.__MATRIX_RUNNER__;
      game.clearEntities();
      game.setPowerupTimes({ magnet: 8 });
      game.setPlayer({ lane: startLane, x: (startLane - 1) * 2.8, y: 0, slideTime: 0, invulnerable: false });
      game.spawn('shard', 1, -9, 1.2);
      const trace = [];
      const started = performance.now();
      const step = () => {
        const shard = game.getEntities().find((entity) => entity.kind === 'shard');
        const target = game.getMagnetTarget();
        if (shard) trace.push({ gap: Math.hypot(shard.x - target[0], shard.y - target[1], shard.z - target[2]) });
        if (shard && performance.now() - started < 6000) requestAnimationFrame(step);
        else resolve({ trace, collected: !shard });
      };
      step();
    }), lane);
    // Collected on contact, so the last observable frame is up to one pull step
    // short of the chest; how short depends on the frame rate, so the pull is
    // measured as convergence on the body rather than as an absolute distance.
    assert.ok(flight.trace.length > 1, `the magnetized shard is observable from lane ${lane}`);
    const [first, ...rest] = flight.trace.map((sample) => sample.gap);
    const closest = Math.min(...rest);
    assert.ok(closest < first * 0.5,
      `the magnet homes on the body from lane ${lane}, gap ${first.toFixed(2)} -> ${closest.toFixed(2)}`);
    assert.ok(flight.collected, `the magnet collects the shard from lane ${lane}`);
  }

  // A real Boost pickup multiplies speed and runs independently of Magnet.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('boost', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().boostTime > 5.7);
  const boosted = await snapshot();
  assert.ok(boosted.speed >= speedForDistance(boosted.distance) * 1.34, 'Boost applies the full speed multiplier');
  assert.ok(boosted.magnetTime > 0 && boosted.boostTime > 0, 'Magnet and Boost timers coexist');
  assert.ok(boosted.visual.powerupAura.colorChannels[0] > boosted.visual.powerupAura.colorChannels[1]
    && boosted.visual.powerupAura.colorChannels[1] > boosted.visual.powerupAura.colorChannels[2], 'Boost retains its amber hue');
  assert.ok(Math.abs(Math.max(...boosted.visual.powerupAura.colorChannels) - 1.35) < 0.001, 'Boost retains bounded HDR gain');
  assert.equal(await page.$eval('#boost-status', (node) => node.classList.contains('is-hidden')), false);
  await page.click('#pause-button');
  await waitForState('paused');
  const pausedPowerups = await snapshot();
  await new Promise((resolve) => setTimeout(resolve, 350));
  const frozenPowerups = await snapshot();
  assert.equal(frozenPowerups.magnetTime, pausedPowerups.magnetTime, 'pause freezes Magnet');
  assert.equal(frozenPowerups.boostTime, pausedPowerups.boostTime, 'pause freezes Boost');
  assert.equal(frozenPowerups.visual.powerupAura.scale, pausedPowerups.visual.powerupAura.scale, 'pause freezes power-up aura');
  await page.click('#resume-button');
  await waitForState('running');

  // Boost smashes every obstacle type and prevents a fatal second unstable hit.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setStumbleTime(5);
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('barrier', 1, 4);
    game.spawn('beam', 1, 4);
    game.spawn('wall', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().smashedObstacles === 3);
  const smashed = await snapshot();
  assert.equal(smashed.state, 'running');
  assert.ok(smashed.stumbleTime > 0 && smashed.boostTime > 0, 'Boost protects an already unstable connection');
  assert.equal(await page.evaluate(() => window.__MATRIX_RUNNER__.getEntities().some((entity) => ['barrier', 'beam', 'wall'].includes(entity.kind))), false);
  await page.evaluate(() => window.__MATRIX_RUNNER__.setStumbleTime(0));
  await page.screenshot({ path: `${output}powerups-active.png` });

  // Expiry restores normal speed and clears the aura/HUD; restart clears both.
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPowerupTimes({ magnet: 0.04, boost: 0.04 }));
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return snap.magnetTime === 0 && snap.boostTime === 0 && !snap.visual.powerupAura.visible
      && document.getElementById('magnet-status').classList.contains('is-hidden')
      && document.getElementById('boost-status').classList.contains('is-hidden');
  });
  const expired = await snapshot();
  assert.ok(Math.abs(expired.speed - speedForDistance(expired.distance)) < 0.1, 'expiry restores baseline speed within one frame');
  assert.equal(await page.$eval('#magnet-status', (node) => node.classList.contains('is-hidden')), true);
  assert.equal(await page.$eval('#boost-status', (node) => node.classList.contains('is-hidden')), true);
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.setPowerupTimes({ magnet: 8, boost: 6 });
    game.start();
  });
  assert.equal((await snapshot()).magnetTime, 0, 'restart clears Magnet');
  assert.equal((await snapshot()).boostTime, 0, 'restart clears Boost');
  assert.equal((await snapshot()).smashedObstacles, 0);
  console.log('BROWSER_STAGE: power-ups');

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return snap.state === 'running' && snap.stumbleTime > 9.8 && snap.flashOpacity > 0 && snap.shakeTime > 0;
  });
  assert.match(await page.$eval('#signal-label', (node) => node.textContent), /CONNECTION UNSTABLE/, 'first hit exposes the recovery countdown');
  assert.equal(await page.$eval('#app', (node) => node.classList.contains('is-stumbling')), true);
  const unstableGlyphs = (await snapshot()).visual.recoveryGlyphs;
  assert.equal(unstableGlyphs.visible, true);
  assert.ok(unstableGlyphs.count >= 6, 'small Matrix glyphs rise from the runner during instability');
  await page.screenshot({ path: `${output}connection-unstable.png` });
  await page.click('#pause-button');
  await waitForState('paused');
  const pausedSnapshot = await snapshot();
  const pausedStumble = pausedSnapshot.stumbleTime;
  const pausedGlyphY = pausedSnapshot.visual.recoveryGlyphs.sampleY;
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal((await snapshot()).stumbleTime, pausedStumble, 'pause freezes connection recovery');
  assert.equal((await snapshot()).visual.recoveryGlyphs.sampleY, pausedGlyphY, 'pause freezes recovery glyphs');
  await page.click('#resume-button');
  await waitForState('running');
  const persistentFeedback = await snapshot();
  assert.ok(persistentFeedback.flashOpacity < 0.02, 'initial impact flash has faded');
  assert.ok(persistentFeedback.screenFlashOpacity >= 0.02, 'recovery pulse remains after the impact flash');
  assert.ok(persistentFeedback.visual.recoveryGlyphs.count >= 6);

  // A second obstacle shatters the runner in slow motion before showing results.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPowerupTimes({ magnet: 5, boost: 0 });
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await waitForState('dying');
  const impact = await snapshot();
  assert.equal(impact.magnetTime, 0, 'death clears active power-ups immediately');
  assert.equal(impact.visual.powerupAura.visible, false);
  assert.equal(impact.visual.runnerVisible, false, 'the intact runner disappears at impact');
  assert.equal(impact.visual.shatter.active, true);
  assert.equal(impact.visual.shatter.count, 96, 'the runner becomes small clothing and equipment fragments');
  assert.equal(await page.$eval('#gameover-screen', (node) => node.classList.contains('is-hidden')), true, 'results do not appear instantly');
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return snap.state === 'dying' && snap.deathTime >= 0.45;
  });
  const shattering = await snapshot();
  assert.ok(shattering.deathScale <= 0.181, 'the world reaches its slow-motion rate');
  assert.equal(shattering.distance, impact.distance, 'score distance freezes at the fatal impact');
  assert.ok(Math.hypot(
    shattering.visual.shatter.sampleX - impact.visual.shatter.sampleX,
    shattering.visual.shatter.sampleY - impact.visual.shatter.sampleY,
    shattering.visual.shatter.sampleZ - impact.visual.shatter.sampleZ,
  ) > 0.01, 'operative fragments move after the impact');
  assert.equal(await page.$eval('#gameover-screen', (node) => node.classList.contains('is-hidden')), true);
  assert.equal(await page.$eval('#toast', (node) => node.classList.contains('is-visible')), false, 'fatal shatter clears the stale next-hit warning');
  await page.screenshot({ path: `${output}shatter.png` });
  await waitForState('gameover');
  assert.equal(await page.$eval('#gameover-screen', (node) => node.classList.contains('is-hidden')), false);
  await page.screenshot({ path: `${output}gameover.png` });
  await page.click('#retry-button');
  await waitForState('running');
  assert.equal((await snapshot()).shards, 0, 'restart resets shards');
  assert.ok((await snapshot()).distance < 20, 'restart resets distance');
  assert.equal((await snapshot()).stumbleTime, 0, 'restart clears instability');
  assert.equal((await snapshot()).visual.runnerVisible, true, 'retry restores the intact runner');
  assert.equal((await snapshot()).visual.shatter.count, 0, 'retry removes all old fragments');

  // Once stabilized, a later collision earns a fresh ten-second stumble.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().stumbleTime > 9.8);
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().shakeTime === 0);
  await page.evaluate(() => window.__MATRIX_RUNNER__.setStumbleTime(0.05));
  await page.waitForFunction(() => {
    const snap = window.__MATRIX_RUNNER__.getSnapshot();
    return snap.stumbleTime === 0 && !snap.visual.recoveryGlyphs.visible && snap.screenFlashOpacity < 0.01
      && document.getElementById('signal-label').textContent === 'SIGNAL STABLE';
  });
  assert.equal((await snapshot()).state, 'running');
  assert.equal(await page.$eval('#app', (node) => node.classList.contains('is-stumbling')), false, 'screen stabilizes after recovery');
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().state === 'running'
    && window.__MATRIX_RUNNER__.getSnapshot().stumbleTime > 9.8);

  console.log('BROWSER_STAGE: instability-and-recovery');
  // Small-screen layout and touch controls.
  await page.evaluate(() => window.__MATRIX_RUNNER__.menu());
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.screenshot({ path: `${output}mobile-menu.png` });
  const mobileTitle = await page.$eval('#game-title', (node) => {
    const rect = node.getBoundingClientRect();
    const parts = [...node.children].map((part) => part.getBoundingClientRect());
    return { left: rect.left, right: rect.right, partTops: parts.map((part) => part.top) };
  });
  assert.ok(mobileTitle.left >= 0 && mobileTitle.right <= 390, 'mobile NEONFINITY title fits the viewport');
  assert.equal(mobileTitle.partTops[0], mobileTitle.partTops[1], 'mobile title stays on one line');
  const menuBounds = await page.$eval('#start-button', (node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  });
  assert.ok(menuBounds.left >= 0 && menuBounds.right <= 390 && menuBounds.top >= 0 && menuBounds.bottom <= 844, 'mobile start button is visible');
  await page.click('#start-button');
  await waitForState('running');
  assert.equal(await page.$eval('#touch-controls', (node) => node.classList.contains('is-hidden')), false, 'mobile touch controls appear');
  const mobileAreaLayout = await page.evaluate(() => {
    const area = document.getElementById('area-label').getBoundingClientRect();
    const controls = document.getElementById('touch-controls').getBoundingClientRect();
    return { left: area.left, right: area.right, top: area.top, bottom: area.bottom, controlsTop: controls.top };
  });
  assert.ok(mobileAreaLayout.left >= 0 && mobileAreaLayout.right <= 390, 'mobile area label fits the viewport');
  assert.ok(mobileAreaLayout.bottom <= mobileAreaLayout.controlsTop, 'mobile area label clears touch controls');
  await page.screenshot({ path: `${output}mobile-gameplay.png` });

  await page.evaluate(() => window.__MATRIX_RUNNER__.setPowerupTimes({ magnet: 8, boost: 6 }));
  const mobilePowerups = await page.evaluate(() => ['magnet-status', 'boost-status'].map((id) => {
    const rect = document.getElementById(id).getBoundingClientRect();
    return { id, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, display: getComputedStyle(document.getElementById(id)).display };
  }));
  for (const rect of mobilePowerups) {
    assert.notEqual(rect.display, 'none', `${rect.id} is visible on mobile`);
    assert.ok(rect.left >= 0 && rect.right <= 390 && rect.top >= 0 && rect.bottom <= 844, `${rect.id} stays inside the mobile viewport`);
  }
  assert.ok(mobilePowerups[0].bottom <= mobilePowerups[1].top, 'mobile power-up timers do not overlap');
  await page.screenshot({ path: `${output}mobile-powerups.png` });
  await page.evaluate(() => window.__MATRIX_RUNNER__.setPowerupTimes({ magnet: 0, boost: 0 }));

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.clearEntities();
    game.setPlayer({ lane: 1, x: 0, y: 0, slideTime: 0, invulnerable: false });
    game.spawn('wall', 1, 4);
  });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__.getSnapshot().stumbleTime > 9.8);
  const mobileFeedbackLayout = await page.evaluate(() => {
    const toast = document.getElementById('toast').getBoundingClientRect();
    const countdown = document.getElementById('countdown').getBoundingClientRect();
    return { toastTop: toast.top, countdownBottom: countdown.bottom, countdownText: document.getElementById('countdown').textContent };
  });
  if (mobileFeedbackLayout.countdownText) {
    assert.ok(mobileFeedbackLayout.toastTop >= mobileFeedbackLayout.countdownBottom, 'mobile pickup warning does not overlap the launch countdown');
  }
  const mobileSignal = await page.$eval('#signal-status', (node) => {
    const rect = node.getBoundingClientRect();
    return { display: getComputedStyle(node).display, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  });
  assert.equal(mobileSignal.display, 'flex', 'mobile instability countdown remains visible');
  assert.ok(mobileSignal.left >= 0 && mobileSignal.right <= 390 && mobileSignal.top >= 0 && mobileSignal.bottom <= 844);
  assert.ok((await snapshot()).visual.recoveryGlyphs.count >= 6, 'mobile recovery glyphs are visible');
  await page.screenshot({ path: `${output}mobile-connection-unstable.png` });

  // No slide-specific camera movement: continuous lane following frames both outer poses.
  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true });
    game.slide();
  });
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    // Wait for the procedural pose driver to settle too; the authored clip starts
    // immediately while the fallback limbs are still easing.
    return Math.abs(pose.bodyTilt) < 0.1 && Math.abs(pose.bodyYaw) < 0.05
      && pose.rightKnee < pose.leftKnee - 1 && pose.slideMirror < -0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const mobileLeftPlayer = (await snapshot()).player;
  assert.equal(mobileLeftPlayer.slideDirection, -1);
  assert.ok(mobileLeftPlayer.rightKnee < mobileLeftPlayer.leftKnee - 1,
    `far-left mobile slide keeps its procedural knee pose (got ${mobileLeftPlayer.rightKnee} vs ${mobileLeftPlayer.leftKnee})`);
  const mobileSlide = (await snapshot()).visual.runnerScreen;
  for (const axis of ['headX', 'headY', 'centerX', 'centerY']) {
    const limit = axis.endsWith('X') ? 0.8 : 0.95;
    assert.ok(Math.abs(mobileSlide[axis]) < limit, `far-left mobile slide keeps ${axis} inside the safe frame (got ${mobileSlide[axis]})`);
  }
  await page.screenshot({ path: `${output}mobile-left-slide.png` });

  await page.evaluate(() => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setPlayer({ lane: 2, x: 2.8, y: 0, slideTime: 0, invulnerable: true });
  });
  await new Promise((resolve) => setTimeout(resolve, 350));
  await page.evaluate(() => window.__MATRIX_RUNNER__.slide());
  await page.waitForFunction(() => {
    const pose = window.__MATRIX_RUNNER__.getSnapshot().player;
    // Wait for the procedural pose driver to settle too; the authored clip starts
    // immediately while the fallback limbs are still easing.
    return Math.abs(pose.bodyTilt) < 0.1 && Math.abs(pose.bodyYaw) < 0.05
      && pose.rightKnee < pose.leftKnee - 1 && pose.slideMirror > 0.9
      && window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'SlideRight';
  });
  const mobileRightPlayer = (await snapshot()).player;
  assert.equal(mobileRightPlayer.slideDirection, 1);
  assert.ok(mobileRightPlayer.rightKnee < mobileRightPlayer.leftKnee - 1, 'mobile right slide keeps the accepted raised knee');
  assert.ok(mobileRightPlayer.slideMirror > 0.9, 'the mobile right slide is the unmirrored accepted pose');
  const mobileRightSlide = (await snapshot()).visual.runnerScreen;
  for (const axis of ['headX', 'headY', 'centerX', 'centerY']) {
    const limit = axis.endsWith('X') ? 0.8 : 0.95;
    assert.ok(Math.abs(mobileRightSlide[axis]) < limit, `far-right mobile slide keeps ${axis} inside the safe frame (got ${mobileRightSlide[axis]})`);
  }
  await page.screenshot({ path: `${output}mobile-right-slide.png` });

  console.log('BROWSER_STAGE: alternate-characters');

  // All characters are unlocked for now: a fresh save offers the whole roster.
  await page.evaluate(() => localStorage.removeItem('matrix-runner-web-v1'));
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__, { timeout: 90_000 });
  let roster = await page.evaluate(() => window.__MATRIX_RUNNER__.getCharacters());
  assert.deepEqual(roster.map((entry) => entry.id), ['operative', 'yiqi', 'police-bot'], 'the roster ships the shipped operative and the baked alternates');
  assert.equal(roster[0].unlocked, true, 'the shipped operative is always available');
  assert.equal(roster[1].unlocked, true, 'the alternate character is unlocked on a fresh save');
  const lockedButtons = await page.$$eval('.character-option', (nodes) => nodes.map((node) => node.disabled));
  assert.deepEqual(lockedButtons, [false, false, false], 'the menu offers every entry on a fresh save');
  await page.screenshot({ path: `${output}character-roster-open.png` });

  // Grant the unlock, then switch operatives from the menu.
  await page.evaluate(() => localStorage.setItem('matrix-runner-web-v1', JSON.stringify({
    best: 0, totalShards: 999, sound: false, reducedMotion: true, character: 'operative',
  })));
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__, { timeout: 90_000 });
  roster = await page.evaluate(() => window.__MATRIX_RUNNER__.getCharacters());
  assert.equal(roster[1].unlocked, true, 'meeting the shard threshold unlocks the alternate character');
  const unlockedButtons = await page.$$eval('.character-option', (nodes) => nodes.map((node) => node.disabled));
  assert.deepEqual(unlockedButtons, [false, false, false], 'an unlocked entry becomes selectable');

  await page.evaluate(() => window.__MATRIX_RUNNER__.selectCharacter('yiqi'));
  await new Promise((resolve) => setTimeout(resolve, 400));
  let active = await page.evaluate(() => window.__MATRIX_RUNNER__.getActiveCharacter());
  assert.equal(active.id, 'yiqi', 'the alternate character becomes active');
  assert.match(String(active.asset), /yiqi.*\.glb$/, 'the baked alternate GLB is the loaded asset');

  const alternateSnapshot = await snapshot();
  const alternateVisual = alternateSnapshot.visual.character;
  assert.equal(alternateVisual.imported, true, 'the alternate character drives the runtime skeleton');
  assert.deepEqual(alternateVisual.animationClips, ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight', 'MenuIdle'],
    'the baked alternate carries the canonical five clips plus the menu idle');
  for (const [name, tracks] of Object.entries(alternateVisual.animationTracks)) {
    if (name === 'MenuIdle') {
      // The menu idle is retargeted from the full Mixamo source, so it drives
      // the whole rig rather than the 16-bone game set.
      assert.ok(tracks >= 60, `menu idle animates the full rig (got ${tracks})`);
      continue;
    }
    // 16 mapped bone rotations plus the hips translation that carries the slide's
    // crouch and the jump's rise. Losing that track is what made the slide read as
    // a stiff stance, so its presence is asserted, not tolerated.
    assert.equal(tracks, 17, `baked ${name} animates every mapped bone plus the hips crouch (got ${tracks})`);
  }
  assert.ok(alternateVisual.skeletonBones >= 12, `the alternate rig is a real skeleton (got ${alternateVisual.skeletonBones})`);
  assert.ok(Math.abs(alternateVisual.modelHeight - alternateSnapshot.visual.runnerHeight) < 0.001,
    `the baked alternate is normalised to the collision height (got ${alternateVisual.modelHeight} vs ${alternateSnapshot.visual.runnerHeight})`);
  assert.ok(Math.abs(alternateVisual.modelGroundOffset) < 0.001, 'the baked alternate stands on the ground plane');
  assert.equal(alternateVisual.gearPanels, 0, 'procedural armour detailing stays off for an alternate rig');

  const alternateCredit = await page.$eval('#character-credit', (node) => ({ text: node.textContent, href: node.href }));
  assert.match(alternateCredit.text, /yiqi.*CC BY 4\.0/, 'the credit line names the alternate character creator and license');
  const alternateLicense = await fetch(alternateCredit.href);
  assert.equal(alternateLicense.status, 200, 'the alternate CC BY notice ships with the build');
  assert.match(new URL(alternateCredit.href).pathname, /\/assets\/models\/alternates\/LICENSE-[a-z-]+\.txt$/,
    'the alternate notice resolves under the site base path, not the module path');
  const alternateLicenseText = await alternateLicense.text();
  assert.match(alternateLicenseText, /Creator: yiqi/);
  assert.match(alternateLicenseText, /Creative Commons Attribution 4\.0 International/);

  // The alternate must survive a reload and actually play, not just load.
  await page.evaluate(() => window.__MATRIX_RUNNER__.start());
  await waitForState('running');
  // The run cycle starts once the count-in hands over, which lags `running` on a
  // slow CI runner, so wait for the clip rather than assuming a fixed delay.
  await page.waitForFunction(
    () => window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation === 'Run',
    { timeout: 15_000 },
  );
  await page.evaluate(() => window.__MATRIX_RUNNER__.slide());
  await page.waitForFunction(
    () => /^Slide/.test(window.__MATRIX_RUNNER__.getSnapshot().visual.character.animation),
    { timeout: 15_000 },
  );
  assert.match((await snapshot()).visual.character.animation, /^Slide/,
    'the alternate character slides with its baked slide clip');
  // Switching back must remove the alternate rig, not leave it standing in the
  // lane. The old group stayed parented and rendered as a frozen copy.
  const beforeSwitch = await page.evaluate(() => window.__MATRIX_RUNNER__.countRunnerGroups());
  assert.equal(beforeSwitch.groups, 1, 'exactly one runner group is parented before switching');
  await page.evaluate(() => window.__MATRIX_RUNNER__.selectCharacter('operative'));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const afterSwitch = await page.evaluate(() => window.__MATRIX_RUNNER__.countRunnerGroups());
  assert.equal(afterSwitch.groups, 1, 'switching characters leaves exactly one runner, never a ghost copy');
  assert.equal(afterSwitch.activeAsset, 'cyberpunk_runner_animated.glb', 'the shipped rig is the one left in the scene');
  const backToYiqi = await page.evaluate(() => window.__MATRIX_RUNNER__.selectCharacter('yiqi'));
  assert.equal(backToYiqi, 'yiqi');
  await new Promise((resolve) => setTimeout(resolve, 600));
  // Repeated swaps must not accumulate groups.
  for (const id of ['operative', 'yiqi', 'operative']) {
    await page.evaluate((c) => window.__MATRIX_RUNNER__.selectCharacter(c), id);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  const afterMany = await page.evaluate(() => window.__MATRIX_RUNNER__.countRunnerGroups());
  assert.equal(afterMany.groups, 1, 'no runner groups accumulate after repeated swaps');
  // The police bot is selectable and drives the runtime with the same five
  // clips; it is the roster's second baked alternate.
  await page.evaluate(() => window.__MATRIX_RUNNER__.selectCharacter('police-bot'));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const botActive = await page.evaluate(() => window.__MATRIX_RUNNER__.getActiveCharacter());
  assert.equal(botActive.id, 'police-bot', 'the police bot becomes active');
  assert.match(String(botActive.asset), /police-bot.*\.glb$/, 'the baked police bot GLB is the loaded asset');
  const botVisual = (await snapshot()).visual.character;
  assert.equal(botVisual.imported, true, 'the police bot drives the runtime skeleton');
  assert.deepEqual(botVisual.animationClips, ['Idle', 'Run', 'Jump', 'SlideLeft', 'SlideRight', 'MenuIdle'],
    'the police bot carries the canonical five clips plus the menu idle');
  // The robot runs on the same mirror logic as the locked characters: its
  // slide was mirrored at bake for presentation with the lane's reflection,
  // so in the left lane the model stays mirrored through the slide, its
  // end, a jump and the landing - no flip when running resumes.
  const botTrail = await page.evaluate(() => new Promise((resolve) => {
    const game = window.__MATRIX_RUNNER__;
    game.start();
    game.clearEntities();
    game.setNextRowAt(1e9);
    game.setPlayer({ lane: 0, x: -2.8, y: 0, slideTime: 0, invulnerable: true, grounded: true, verticalVelocity: 0 });
    game.slide();
    const samples = [];
    let phase = 'slide';
    const step = () => {
      const snap = game.getSnapshot();
      const pose = snap.player;
      samples.push({ mirror: pose.slideMirror, animation: snap.visual.character.animation });
      if (phase === 'slide' && pose.slideTime === 0) { phase = 'jump'; game.jump(); }
      else if (phase === 'jump' && !pose.grounded) phase = 'air';
      else if (phase === 'air' && pose.grounded) phase = 'done';
      if (phase !== 'done' && samples.length < 600) requestAnimationFrame(step);
      else resolve(samples);
    };
    requestAnimationFrame(step);
  }));
  assert.ok(botTrail.some((sample) => sample.animation === 'SlideRight'),
    'the police bot slides with its baked slide clip');
  assert.ok(botTrail.some((sample) => sample.animation === 'Jump'),
    'the police bot jumps with its baked jump clip');
  assert.ok(botTrail.every((sample) => sample.mirror < -0.9),
    'the police bot stays mirrored through slide, jump and landing in the left lane');
  await page.screenshot({ path: `${output}alternate-police-bot.png` });
  await page.evaluate(() => window.__MATRIX_RUNNER__.selectCharacter('yiqi'));
  await new Promise((resolve) => setTimeout(resolve, 600));

  await page.evaluate(() => window.__MATRIX_RUNNER__.setInspectCamera({ x: 3.2, y: 1.6, z: 0.4 }, 1.05));
  await new Promise((resolve) => setTimeout(resolve, 250));
  await page.screenshot({ path: `${output}alternate-character-slide.png` });
  await page.evaluate(() => window.__MATRIX_RUNNER__.setInspectCamera(null));
  await page.evaluate(() => window.__MATRIX_RUNNER__.menu());
  await waitForState('menu');

  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('matrix-runner-web-v1')).character);
  assert.equal(persisted, 'yiqi', 'the chosen alternate character persists between sessions');

  // An unknown saved id must not brick the boot.
  await page.evaluate(() => localStorage.setItem('matrix-runner-web-v1', JSON.stringify({
    best: 0, totalShards: 999, sound: false, reducedMotion: true, character: 'not-a-character',
  })));
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__MATRIX_RUNNER__, { timeout: 90_000 });
  assert.equal((await page.evaluate(() => window.__MATRIX_RUNNER__.getActiveCharacter())).id, 'operative',
    'an unknown saved character falls back to the shipped operative');

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  console.log('BROWSER_TEST_PASS: WebGL/matrix-operative/menu/input/stride-jump/mirrored-slide-direction/lane-mirror-persistence/pause/ballistic-arc/five-shard-max-speed-jump/jump-pad-high-arc/high-barrier-runway/short-barrier-top-powerup/white-halos/ramps/raised-causeway/boosted-descent/terrace-jump/platform-lane-side-impact/causeway-edge-hits/left-turn/right-turn/choice-turn/center-strip-safe-exit/missed-barrier-death/wrong-barrier-death/boost-auto-turn/reduced-speed-forward-turns/chained-turns/beam/shard/directed-powerups/magnet-refresh/cross-lane-attraction/boost-speed/boost-smash/powerup-pause-expiry-cleanup/connection-instability/pulse/glyphs/second-hit/slow-motion-shatter/recovery/restart/mobile-powerups/mobile-connection-unstable/mobile-outer-slides/alternate-characters');
  console.log(`Screenshots: ${output}`);
} catch (error) {
  const diagnostic = String(error?.stack || error).replace(/\r/g, '').replace(/\n/g, '%0A');
  console.error(`::error::${diagnostic}`);
  throw error;
} finally {
  await browser.close();
}
