# MATRIX // RUNNER

A playable endless-runner prototype set inside a cascading stream of green code. Sprint along a three-lane data causeway, avoid the system's firewalls, and collect data shards as the simulation accelerates. Includes parallel **Godot 4.7.2** and **WebGL** editions.

## Play on the web

**[Play MATRIX // RUNNER on GitHub Pages](https://mccarthyah.github.io/Matrix-Runner/)**

The browser edition is a real-time Three.js/WebGL game with the same obstacle grammar, scoring, procedural generation, controls, and visual direction as the Godot edition. It is deployed automatically by `.github/workflows/pages.yml` after unit, production-build, and real-browser WebGL tests pass.

## Run the Godot edition

1. Open `project.godot` in **Godot 4.7.2 stable** (standard, not .NET).
2. Press **F6/F5** with `scenes/main.tscn` as the main scene, or press **F5** from the project manager.
3. Click **Enter the Matrix**.

From a terminal:

```bash
/path/to/Godot_v4.7.2-stable_linux.x86_64 --path .
```

The project uses the **GL Compatibility** renderer and requires no plugins, external models, network access, or C# support. All geometry, animation, UI, particles, and sound effects are created locally. Fonts are included with their licenses.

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

- **Matrix operative** with matching articulated human models in both editions: a naturally proportioned head and partially visible face inside a tailored cloth hood, layered dark jacket and fitted tactical vest, contoured trousers and sleeves, fingered gloves, running shoes, a narrow eye visor, and subtle orange technology accents. Smooth clothing surfaces, restrained running lean, arm counter-swing, and bent elbows replace the former bulky ceramic armor. An airborne running-stride jump pose keeps one leg forward and the other trailing back with a bent knee; the feet-first slide is unchanged. The runner retains its 2.0625-unit collision height, while its head radius is now 0.145 units; right slides mirror the left pose, and centre slides remember the most recent outer-lane direction.
- **Three obstacle responses:** jump low data barriers, slide under overhead trace beams, and change lanes around full-height firewalls.
- **Exact 90-degree junctions:** the straight road visibly ends at each crossroads, with long illuminated side corridors and no route visible past the barrier. Every seventh director row cycles through left-only, right-only, and two-way choices. A valid left/right selection turns the course and runner exactly 90° at the barrier; only the chase camera eases into the new heading over 0.9 seconds while the junction stays world-fixed. Missing input or a blocked choice causes immediate fatal barrier impact—never an automatic turn—and neither connection instability nor Boost can prevent it. The forward-road cutoff follows the barrier throughout the impact and shatter sequence. The director spawns no new gameplay rows beyond an unresolved junction or during its camera transition. Successful turns clear every pre-spawned obstacle, pickup, shard, and terrain entity instead of carrying it onto the exit; the next director row leaves at least 96 metres of clear reaction space—more than two seconds even at maximum Boost. Turns never introduce voids or fall deaths.
- **Up/down terrain:** a continuous causeway rises through 6-metre ramps into solid raised sections, then descends back to base level. Encounters include an optional 0.85-metre hill, a full-width 1.1-metre rise, split-height lanes, and a two-level terrace reaching 1.4 metres. Grounded movement follows gradual slopes at normal and boosted speeds; jumping, landing, sliding, and fast-fall input retain their existing behavior. There are no holes, voids, or fatal terrain falls.
- **Magnet and Boost pickups:** cyan Magnet attracts nearby shards across lanes and heights for 8 seconds; amber Boost grants 6 seconds of 1.35× speed and invulnerability to ordinary obstacles, smashing them on contact. Junction barriers remain fatal without a valid turn selection. Every tenth procedural row alternates the two pickups, half the former frequency, and junction rows contain no power-ups. Repeat pickups refresh rather than stack duration, and independent HUD timers freeze on pause. Both effects clear on restart, menu, or death.
- **Connection instability:** the first obstacle hit causes a 10-second unstable-connection state instead of ending the run. An amber pulse and small Matrix glyphs rising from the runner persist throughout recovery. A second hit before recovery ends the run unless Boost is active; once stable, the allowance recharges. Pausing freezes the timer and glyphs, while reduced motion suppresses camera shake and glyph movement.
- **Slow-motion shatter:** a fatal hit breaks the runner into 96 small fabric, skin, visor, and orange-accent fragments sampled from its current pose. The world eases to 18% speed for a 1.4-second shatter with spinning, falling, and lightly bouncing pieces before the results panel appears. Scoring and collisions stop at impact; best-score progress is saved immediately, and retry or menu return removes every fragment. Reduced motion uses a shorter 0.75-second sequence with softer fragment movement.
- **Procedural pattern director** with a deliberately readable opening, thirteen obstacle/terrain patterns plus three junction types, vertical encounters, breather rows, and guaranteed safe responses. Speed rises from 18 to 34 m/s.
- **Data shards** worth 100 points, with shaded mint cores and bright white halos whose bloom intensity is bounded to preserve track visibility. Five-shard arcs are sampled from the runner’s actual ballistic jump over every low barrier, allowing all five to be collected in one jump. No trails are embedded in non-slidable solids. Includes particle bursts, synthesized sound effects, and chain notifications every ten shards.
- **Score and progression:** distance earns 10 points per metre; best score and lifetime shard count are saved in `user://matrix_runner.cfg`.
- **Complete flow:** animated menu, launch prompt, HUD, pause/resume, signal-lost summary, retry, and return to menu.
- **Matrix-inspired world:** 192 layered streams of Japanese katakana and symbolic 3D glyph rain in both editions, recycled neon road sectors, wireframe architecture, fog, circuit seams, and scanlines.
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
assets/rain/                  Shared native glyph-strip textures
tests/                        Godot headless smoke and layout checks
web/                          Parallel Three.js/Vite browser edition
web/src/gameLogic.js          Shared web scoring, speed, collision and pattern rules
web/src/scene.js              WebGL world, runner, entities and particles
web/src/main.js               Browser game state, input, HUD and persistence
web/tests/                   Rules tests and real-browser WebGL smoke test
.github/workflows/pages.yml   Test, build and deploy the web edition
```

## Validation

Tested with `4.7.2.stable.official.ed1daf0bf`, using the Linux build supplied in Google Drive.

```bash
GODOT_BIN=/path/to/Godot_v4.7.2-stable_linux.x86_64 ./tests/run_tests.sh
```

The gameplay smoke test covers start, lane input, jumping over barriers, sliding under beams, ground and elevated shard collection, every procedural pattern, pause/resume, first-hit connection instability, duplicate-contact prevention, persistent pulse and glyph feedback, second-hit shatter, delayed results, frozen scoring, fragment motion, timed recovery, recharged grace, and restart cleanup. Power-up tests exercise directed spawn cadence, Magnet refresh and cross-lane/elevated attraction, independent timers, pause, expiry, cleanup, Boost’s speed multiplier, and boosted contact with all three obstacle types during instability. Character checks verify the smooth contoured clothing, human head proportions, visible hood and face, narrow visor, non-metallic fabric, fitted equipment, power spine, gloves, running shoes, fore-aft running-stride jump pose with neutral hips, and landing recovery alongside the mirrored-slide articulation. Ballistic tests verify that all five barrier-arc shards align with one jump at minimum, reference, and maximum speeds. Terrain rules tests cover interpolated ramp heights, raised landings, safe edge drops, continuous support, all sixteen pattern solutions, terrace spacing, and flat power-up approaches. Native and browser gameplay tests ascend and descend real hills at normal and maximum boosted speeds without losing grounding, then jump from a two-level terrace and land safely on base track. Turn tests cover real left/right/two-way selections, queued input, consecutive exact 90° course changes, and fluid intermediate camera angles with bounded per-frame rotation. Missed input, wrong-direction input, and missed input with Boost must all shatter immediately without rotating the course. Turn fixtures also seed a wall, barrier, shard, Magnet, and ramp beyond valid junctions and require every one to be cleared from the exit. A separate overdue-director fixture requires zero new rows beyond the junction during approach and zero rows throughout the camera transition, then verifies that generation resumes afterward; the earliest subsequent director row must provide at least 96 metres and more than two seconds of maximum-Boost reaction time. Tests require hidden forward track on approach, a barrier-relative cutoff throughout every observed death frame, long world-fixed side corridors, and real-scene junction cleanup after completion and across restarts; WebGL captures include approaches, mid-camera transitions, completed headings, and fatal barrier shatter. Browser tests additionally collect all five barrier-arc shards in a real maximum-speed jump, verify the actual procedural director’s reduced-frequency Magnet/Boost rows, and capture desktop/mobile power-up and connection-unstable feedback plus both mobile outer-lane slides. The layout test checks power-up timers, the HUD, instability countdown, dialogs, and touch controls against viewport bounds. Test runs never overwrite player saves.

## Design notes

See [`docs/DESIGN.md`](docs/DESIGN.md) for the gameplay rules, visual pillars, and suggested next milestones.

## Font licenses

- DotGothic16: SIL Open Font License, included at `assets/fonts/DotGothic16-OFL.txt`.
- DejaVu fonts: license included at `assets/fonts/DejaVu-LICENSE.txt`.
