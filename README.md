# NEONFINITY

A playable endless-runner prototype set inside a cascading stream of original signal glyphs. Sprint along a three-lane data causeway, avoid the system's firewalls, and collect data shards as the simulation accelerates. Includes parallel **Godot 4.7.2** and **WebGL** editions.

## Play on the web

**[Play NEONFINITY on GitHub Pages](https://mccarthyah.github.io/Matrix-Runner/)**

The browser edition is a real-time Three.js/WebGL game with the same obstacle grammar, scoring, procedural generation, controls, and visual direction as the Godot edition. It is deployed automatically by `.github/workflows/pages.yml` after unit, production-build, and real-browser WebGL tests pass.

## Run the Godot edition

1. Open `project.godot` in **Godot 4.7.2 stable** (standard, not .NET).
2. Press **F6/F5** with `scenes/main.tscn` as the main scene, or press **F5** from the project manager.
3. Click **Enter Neonfinity**.

From a terminal:

```bash
/path/to/Godot_v4.7.2-stable_linux.x86_64 --path .
```

The project uses the **Mobile** renderer (Vulkan/MoltenVK on iOS) and requires no plugins, network access, or C# support. The cyberpunk character is bundled locally as a GLB with its skeleton, textures, animations, and CC BY 4.0 notice. Fonts are included with their licenses.

## Keeping iOS and web aligned

Both editions offer Operative, Yiqi and Police Bot, with saved selection, the
character-specific `MenuIdle` animation, a camera-facing menu and a turn into
the run. All characters are currently unlocked. Character credits open the
bundled attribution in Godot; the web links to the same notices.

`assets/game_config.json` is shared by both engines for the roster, unlock
policy, camera framing and swipe thresholds. Asset URLs remain static in the
web loader so Vite can package them correctly. Gameplay code is still separate;
new features must be implemented and tested in both engines.

Run the full Godot and cross-edition checks with Python and Node installed:

```bash
python tools/run_godot_checks.py --godot /path/to/godot
```

The checks exercise all three rigs, menu animation, slides, jumps, chest targets,
death fragments, repeated swaps, save/load and both layouts. They also compare
75 gameplay constants, all 20 obstacle pattern geometries, swipe thresholds,
vertical physics, turn decisions and death timing against the JavaScript rules.
Execution is bounded and missing pass markers or
script errors fail validation. The same checks run in the parity workflow and
before a TestFlight export. The existing web tests and browser workflow remain
in place.

Pages and TestFlight have separate release triggers. Compare builds from the
same commit; a newly deployed website does not update an installed iOS build.
Rendering still uses different engines, so these checks establish covered
features and rules, rather than pixel-identical output or iOS device validation.

## Run the web edition locally

```bash
cd web
npm ci
npm run dev
```

Create and serve the production bundle with `npm run build && npm run preview`. The Vite base is relative, so the same artifact works at the repository's `/Matrix-Runner/` Pages path and in local preview.

Web validation:

```bash
npm test                 # Scoring, terrain physics, collision and procedural-pattern rules
npm run build
npm run preview          # Keep running in another terminal
npm run test:browser     # Real Chromium/WebGL gameplay and responsive-layout checks
```

Set `TEST_URL` to test a different deployed URL, or `CHROME_BIN` to use an installed Chromium executable. Browser screenshots are written to `web/test-results/`.

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Switch lane / select a nearby turn | `A` / `D` or `←` / `→` | Swipe left/right or arrow buttons |
| Jump | `W`, `↑`, or `Space` | Swipe up or **Jump** |
| Slide / fast fall | `S` or `↓` | Swipe down or **Slide** |
| Pause / resume | `Esc` or `P` | Pause button |
| Start / retry | `Enter` | Menu button |
| Quick restart | `R` | Pause/results button |

## Game systems

- **Cyberpunk Matrix operative:** both editions render the same bundled, textured 24,500-triangle character with a 56-bone skeleton and six skinned meshes. The Drive-supplied authored clips drive idle, running, fore-aft jumping, and feet-first sliding, with crossfades in WebGL and animation blending in Godot. One accepted slide pose drives both lanes: a hard slide to the left is that pose mirrored through the runner's centre line, so the two lanes are exact mirror images. The slide holds that crouch for its full 1.15-second window in both editions. The model is normalized from evaluated skinned vertices in runner-local space, preserving the established 2.0625-unit collision height and all movement/turn gameplay. The previous procedural rig remains as a hidden pose driver and fallback. The operative’s original materials are retained with roughness and restrained emissive fill for readability against the blue world.
- **Three obstacle responses:** jump low data barriers, slide under overhead trace beams, and change lanes around full-height firewalls.
- **Causeway-edge hits:** attempting to move left from the left lane or right from the right lane causes the standard connection hit instead of being silently ignored. The runner stays in its current lane; a second hit during instability is fatal. Boost protects against ordinary obstacles but does not bypass course boundaries.
- **Exact 90-degree junctions:** the straight road visibly ends at each crossroads, with long illuminated side corridors and no route visible past the barrier. Junctions are scheduled by travelled distance rather than row count: the opening segment and every segment after a successful turn receive a fresh uniformly randomized length of 640–960 metres. Junction types cycle through left-only, right-only, and two-way choices. A preselected valid turn commits at the amber centre-lane strip, 9.3 metres before the physical barrier; the course turns exactly 90°, the runner recentres even from an outer lane, and only the chase camera eases into the new heading over 0.72 seconds while the junction stays world-fixed. Positional camera follow tightens during steering to avoid a lag-and-catch-up beat. A later valid selection still turns immediately before impact. Without Boost, missing input or a blocked choice causes fatal barrier impact, and connection instability cannot prevent it. Active Boost automatically selects an open branch at the decision point: the only branch at one-way junctions or a deterministic right fallback at two-way junctions, while valid player input retains priority. The forward-road cutoff follows the barrier throughout the impact and shatter sequence. The director spawns no new gameplay rows beyond an unresolved junction. A successful turn clears every pre-spawned entity and atomically builds the complete exit before camera steering. Every ordinary pattern element moves together so its hazards begin exactly 75 metres from the runner, while a sixteen-shard centre-lane trail begins 12 metres away, a complete three-lane hill fills the mid-exit, and three staggered shard trails continue toward the hazard line. The first ordinary continuation is generated at the same time, at its normal −112-metre origin; up to fifteen connector shards (five per lane, beginning at −77 metres with 4.5-metre spacing) bridge the remaining handoff while skipping occupied terrain, hazards, pickups, and existing shards. The entire combined exit is prebuilt before steering. Course movement continues at 45% speed during the 0.72-second camera swing, so those same entities advance naturally without pop-in, a frozen beat, or a forward-motion restart. Hazards still begin 75 metres away and retain at least approximately 60.13 metres even at maximum Boost during the reveal. The ordinary director then resumes with its normal spawn distances and the continuation's existing terrain-depth allowance. Turns never introduce voids or fall deaths.
- **Up/down terrain:** a continuous causeway rises through 6-metre ramps into solid raised sections, then descends back to base level. Encounters include an optional 0.85-metre hill, a full-width 1.1-metre rise, split-height lanes, and a two-level terrace reaching 1.4 metres. Grounded movement follows gradual slopes at normal and boosted speeds; jumping, landing, sliding, and fast-fall input retain their existing behavior. Attempting a low lane change into the vertical side of an overlapping raised section causes a normal damage hit; same-height movement and jumps above the side remain safe. There are no holes, voids, or fatal terrain falls.
- **Magnet and Boost pickups:** cyan Magnet pulls nearby shards across lanes and heights onto the runner's chest for 8 seconds—the pull homes on the body in all three axes from every lane and collects on contact, so shards fly into the operative instead of lining up in his lane; amber Boost grants 6 seconds of 1.35× speed and invulnerability to ordinary obstacles, smashing them on contact. At junctions, active Boost automatically turns through an open branch instead of hitting the barrier; without Boost, missing or blocked selections remain fatal. Every tenth procedural row alternates the two pickups independently of distance-based junction timing, and junction rows contain no power-ups. Repeat pickups refresh rather than stack duration, and independent HUD timers freeze on pause. Both effects clear on restart, menu, or death.
- **Connection instability:** the first obstacle hit causes a 10-second unstable-connection state instead of ending the run. An amber pulse and small SIGNAL//18 glyphs rising from the runner persist throughout recovery. A second hit before recovery ends the run unless Boost is active; once stable, the allowance recharges. Pausing freezes the timer and glyphs, while reduced motion suppresses camera shake and glyph movement.
- **Slow-motion shatter:** a fatal hit breaks the runner into 96 small fabric, skin, visor, and orange-accent fragments sampled from its current pose. The world eases to 18% speed for a 1.4-second shatter with spinning, falling, and lightly bouncing pieces before the results panel appears. Scoring and collisions stop at impact; best-score progress is saved immediately, and retry or menu return removes every fragment. Reduced motion uses a shorter 0.75-second sequence with softer fragment movement.
- **Jump pads, high runways, and short tall barriers:** four additional ordinary patterns add mint launch pads that automatically propel the runner at 20 m/s through a nine-shard high arc. Each pad carries a stack of up-pointing chevrons that read as an arrow above the deck from the chase camera, so the launch direction never reads as pointing back at the runner. One variant places a 4.5-metre-high, 30-metre-long barrier in the launch lane; the runner lands on its illuminated top, keeps running, then drops safely back to the base causeway. Two shorter variants instead place a 4.8-metre-high, 4.5-metre-long wall on the ascending launch path, so the runner jumps cleanly over it without needing to land on top. One short-barrier variant carries a Magnet or Boost pickup 1.5 metres above its top; a scheduled power-up moves there instead of duplicating on the ground. Alternate lanes remain at ground level, ordinary ground power-ups stay on flat approaches, and the director reserves the full flight plus any runway and landing corridor before spawning the next row. High-arc camera lift keeps the runner framed.
- **Procedural pattern director** with a deliberately readable opening, seventeen obstacle/terrain/launch patterns plus three junction types, vertical encounters, breather rows, and guaranteed safe responses. The nine sparse ordinary patterns include a four-shard safe-approach trail to prevent empty-looking stretches; dedicated post-turn exits retain their separate dense composition. Speed rises from 18 to 34 m/s.
- **Straightaway environment transitions:** Neon Causeway, The Archive, Reactor, and Core no longer change at turns. An independent distance director introduces the next area through a gated 90-metre straightaway section with a 120-metre approach, gradual structural/fog blending, and a persistent HUD transition readout. The first transition targets 900 metres; later transitions are 1200–1600 metres apart. Nearby junctions are deferred, and turns always preserve the current area. Gates dissolve before reaching the camera, while shard, power-up, obstacle, and glyph-rain colors retain their established meanings.
- **Data shards** worth 100 points, with shaded ice-blue cores and bright white halos whose bloom intensity is bounded to preserve track visibility. Five-shard arcs are sampled from the runner’s actual ballistic jump over every low barrier, allowing all five to be collected in one jump. No trails are embedded in non-slidable solids. Includes particle bursts, synthesized sound effects, and chain notifications every ten shards.
- **Score and progression:** distance earns 10 points per metre; best score and lifetime shard count are saved in `user://matrix_runner.cfg`.
- **Complete flow:** animated menu, launch prompt, HUD, pause/resume, signal-lost summary, retry, and return to menu.
- **Matrix-inspired world:** 192 layered streams of original **SIGNAL//18** vector glyphs in both editions, an electric-blue world with violet hazards, recycled neon road sectors, wireframe architecture, fog, circuit seams, and scanlines. The glyph family uses open registration frames, circuit strokes, nodes, and diamonds rather than font characters. WebGL draws the canonical vectors directly; Godot uses deterministically generated textures from the same source.
- **Readable neon glow:** both editions use **85% bloom strength** with a **0.3 HDR threshold** and a tighter radius. Glyph rain remains emissive at 2.2× gain, while violet barricade trim, blue rails, signs, and halos glow without a full-screen wash. Signs use a restrained 1.35× HDR lift. Shard, player, and power-up halos use **0.75 opacity**, shard-ring luminance is capped at 1.0, and reduced player/power-up emission preserves silhouettes and lettering. Faint glyph trails, low-intensity terrain fill, and dark lane seams remain subdued.
- **Accessibility:** sound toggle, reduced-motion mode, keyboard focus styling, automatic pause on focus loss, and touch controls.

## Project map

```text
project.godot                  Engine and display configuration
scenes/main.tscn               Main scene
scripts/main.gd                State machine, director, collisions, scoring, saves
scripts/world_environment.gd   Recycled track, city geometry, digital rain
scripts/player.gd              Runner model, movement and animation
scripts/entities.gd            Obstacles and collectibles
scripts/hud.gd                 Menus, HUD, touch UI and feedback
scripts/synth_audio.gd         Procedurally synthesized sound palette
assets/fonts/                 Bundled open-licensed fonts
assets/rain/                  Shared native SIGNAL//18 rain-strip textures
assets/glyphs/                Individual SIGNAL//18 recovery sprites
docs/signal-glyphs.svg        Reusable glyph atlas and semantic palette
tools/build_signal_glyphs.py Deterministic Pillow-based glyph texture builder
assets/models/               Shared cyberpunk GLB, import settings and CC BY notice
tools/build_runner_asset.mjs Reproducible skeletal-animation derivative builder
tests/                        Godot headless smoke and layout checks
web/                          Parallel Three.js/Vite browser edition
web/src/gameLogic.js          Shared web scoring, speed, collision and pattern rules
web/src/scene.js              WebGL world, runner, entities and particles
web/src/signalGlyphs.js       Canonical SIGNAL//18 vector definitions and Canvas renderer
web/src/main.js               Browser game state, input, HUD and persistence
web/tests/                   Rules tests and real-browser WebGL smoke test
.github/workflows/pages.yml   Test, build and deploy the web edition
```

## Custom glyph assets

`web/src/signalGlyphs.js` is the canonical source for all 18 glyphs. To regenerate the Godot rain strips, recovery sprites, and SVG atlas after editing the vectors, install Pillow and run:

```bash
python3 -m pip install Pillow
python3 tools/build_signal_glyphs.py
```

The generator is deterministic and writes 96 × 1024 rain strips, 128 × 128 transparent sprites, and [`docs/signal-glyphs.svg`](docs/signal-glyphs.svg). No network font or runtime asset service is involved.

## Validation

Tested with `4.7.2.stable.official.ed1daf0bf`, using the Linux build supplied in Google Drive.

```bash
GODOT_BIN=/path/to/Godot_v4.7.2-stable_linux.x86_64 ./tests/run_tests.sh
```

Both native and browser fixtures exercise left- and right-edge attempts, fixed lane/position after impact, fatal repeated hits, and the lack of Boost immunity at a course boundary. The gameplay smoke test covers start, lane input, jumping over barriers, sliding under beams, ground and elevated shard collection, every procedural pattern, pause/resume, first-hit connection instability, duplicate-contact prevention, persistent pulse and glyph feedback, second-hit shatter, delayed results, frozen scoring, fragment motion, timed recovery, recharged grace, and restart cleanup. Power-up tests exercise directed spawn cadence, Magnet refresh and cross-lane/elevated attraction, independent timers, pause, expiry, cleanup, Boost’s speed multiplier, and boosted contact with all three obstacle types during instability. Character checks verify the imported mesh and triangle counts, six skinned meshes, 56-bone skeleton, evaluated normalized height, all five canonical authored animation clips, active jump and mirrored-slide clip selection, and the retained procedural pose driver alongside landing recovery and mirrored-slide articulation. Ballistic tests verify that all five barrier-arc shards align with one jump at minimum, reference, and maximum speeds. Terrain rules tests cover interpolated ramp heights, raised landings, safe edge drops, continuous support, all twenty pattern solutions, terrace spacing, and flat or barrier-top power-up approaches. Jump-pad tests verify nine speed-aligned high-arc shards, full flight/runway/drop spacing, simulated long-runway landings, and short-barrier clearance at minimum, maximum, and maximum Boost speed. Native and browser fixtures launch without jump input, collect the real high arc, keep running on the long barrier, and return safely to ground. Both editions also traverse the generated short barrier, collect its real elevated Boost without a side impact or top landing, and return safely to ground; WebGL checks apex framing and captures the launch, runway, and short-barrier power-up. Native and browser gameplay tests ascend and descend real hills at normal and maximum boosted speeds without losing grounding, then jump from a two-level terrace and land safely on base track. Platform-side fixtures verify that a low lane change into an overlapping raised section triggers ordinary damage, a second such hit shatters, and same-height lateral traversal remains safe. Turn tests cover real left/right/two-way selections, queued input, center-strip commit positions, recentering from outer lanes, consecutive exact 90° course changes, and fluid intermediate camera angles with bounded per-frame rotation. Missed input and wrong-direction input without Boost must shatter immediately without rotating the course. Active Boost fixtures verify automatic one-way turns, correction of blocked selections, deterministic two-way fallback, valid-input priority, centered exits, and safe post-turn rows without shattering. Turn fixtures also seed a wall, barrier, shard, Magnet, and ramp beyond valid junctions and require every one to be cleared from the exit. A separate overdue-director fixture requires zero new rows beyond the junction during approach, then verifies that the complete exit exists throughout the camera transition. Native and browser probes require forward course travel throughout steering, no backward distance step, and travel bounded by the 45% turn-speed rule. They require a constant entity count during steering and at settling, proving that no entities pop in or disappear. They also require the first regular continuation and shard connector to exist before steering, with at least four continuation shards and a normal subsequent director interval including authored terrain depth and launch-variant spacing. Directed mixed rows must place every exit hazard exactly 75 metres away while preserving obstacle/shard/terrain alignment and adding the nearby centre trail. Live monitoring rejects any exit or continuation hazard that crosses the derived approximately 60.13-metre worst-case buffer before the camera settles; the following ordinary row must retain its normal spawn distance. Shared connector tests verify five-shard lane spacing and conservative overlap rejection for terrain, hazards, power-ups, and existing shards. Tests require hidden forward track on approach, a barrier-relative cutoff throughout every observed death frame, long world-fixed side corridors, and real-scene junction cleanup after completion and across restarts; WebGL captures include approaches, mid-camera transitions, completed headings, and fatal barrier shatter. Browser tests additionally collect all five barrier-arc shards in a real maximum-speed jump, verify safe sparse-row approach trails and the actual procedural director’s distance-triggered junctions and independent Magnet/Boost rows, check area preservation across consecutive turns, exercise a complete gated straightaway transition without a turn, verify deferred junctions and blended fog/structural colors, and capture desktop/mobile environments, power-up and connection-unstable feedback, plus both mobile outer-lane slides. Shared tests bound randomized junction targets to 640–960 metres and subsequent area-transition spacing to 1200–1600 metres. The layout test checks power-up timers, the HUD, instability countdown, dialogs, and touch controls against viewport bounds. Test runs never overwrite player saves.

## Design notes

See [`docs/DESIGN.md`](docs/DESIGN.md) for the gameplay rules, visual pillars, and suggested next milestones.

## Character attribution

**“Cyberpunk character” by [4d_Bob](https://sketchfab.com/3d_Bob)** is licensed under **[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)**. [Original model on Sketchfab](https://sketchfab.com/3d-models/cyberpunk-character-019f4b3fd3c74ed0bc6c8dbe9cd50d51).

The bundled `assets/models/cyberpunk_runner.glb` is a derivative with semantic mesh-node labels and five added skeletal animation clips; the original A-pose and attribution metadata remain. Both editions load this local file—never Google Drive or another runtime asset service. See [`assets/models/LICENSE-cyberpunk.txt`](assets/models/LICENSE-cyberpunk.txt) for the redistribution notice and modification details. To rebuild the derivative from the original GLB, run `node tools/build_runner_asset.mjs path/to/cyberpunk_character.glb assets/models/cyberpunk_runner.glb` after `npm ci` in `web/`. The preferred `assets/models/cyberpunk_runner_animated.glb` is built from the Drive-authored `cyberpunk_character_with_idle-run-slide-jump.glb` with `node tools/prepare_authored_runner_asset.mjs cyberpunk_character_with_idle-run-slide-jump.glb assets/models/cyberpunk_runner_animated.glb`; the script keeps the authored hips crouch (removing it left the slide hovering above the lane), keeps the authored feet-forward slide for both slide clips, and refuses a hips track that would add forward or lateral root motion.

## Font licenses

- DotGothic16: SIL Open Font License, included at `assets/fonts/DotGothic16-OFL.txt`.
- DejaVu fonts: license included at `assets/fonts/DejaVu-LICENSE.txt`.
