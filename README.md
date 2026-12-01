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
npm test                 # Scoring, speed, collision and procedural-pattern rules
npm run build
npm run preview          # Keep running in another terminal
npm run test:browser     # Real Chromium/WebGL gameplay and responsive-layout checks
```

Set `TEST_URL` to test a different deployed URL, or `CHROME_BIN` to use an installed Chromium executable. Browser screenshots are written to `web/test-results/`.

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Switch lane | `A` / `D` or `←` / `→` | Swipe left/right or arrow buttons |
| Jump | `W`, `↑`, or `Space` | Swipe up or **Jump** |
| Slide / fast fall | `S` or `↓` | Swipe down or **Slide** |
| Pause / resume | `Esc` or `P` | Pause button |
| Start / retry | `Enter` | Menu button |
| Quick restart | `R` | Pause/results button |

## Game systems

- **Three-lane movement** with smooth lateral interpolation and a matching articulated ivory-and-orange stick figure in both editions. The runner is 25% shorter (2.0625 units tall), retains a 0.35-unit spherical head radius, and slides feet first with one knee raised and the head tucked forward. Right slides mirror the left pose; centre slides remember the most recent outer-lane direction.
- **Three obstacle responses:** jump low data barriers, slide under overhead trace beams, and change lanes around full-height firewalls.
- **One-stumble recovery:** the first obstacle hit flashes and shakes the screen but continues the run with a 10-second instability countdown. A second hit before recovery ends the run; once stable, the stumble allowance recharges. Pausing freezes the timer, and reduced motion suppresses camera shake while retaining the warning and countdown.
- **Procedural pattern director** with a deliberately readable opening, nine pattern types, breather rows, and guaranteed safe responses. Speed rises from 18 to 34 m/s.
- **Data shards** worth 100 points, with five-shard jump arcs over every low barrier and no trails embedded in non-slidable solids. Includes particle bursts, synthesized sound effects, and chain notifications every ten shards.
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

The gameplay smoke test covers start, lane input, jumping over barriers, sliding under beams, ground and elevated shard collection, every procedural pattern, pause/resume, first-hit stumble, duplicate-contact prevention, second-hit game over, timed recovery, recharged grace, and restart. It also checks the spherical head, exact height reduction, rain density, raised-knee slide, forward head tuck, fully mirrored right-slide articulation, left/right-to-centre direction memory, and barrier-arc clearance. Browser tests exercise the same direction and stumble sequences, verify that pausing freezes recovery, and capture desktop/mobile stumble feedback plus both mobile outer-lane slides. The layout test checks the HUD, stumble countdown, dialogs, and touch controls against viewport bounds. Test runs never overwrite player saves.

## Design notes

See [`docs/DESIGN.md`](docs/DESIGN.md) for the gameplay rules, visual pillars, and suggested next milestones.

## Font licenses

- DotGothic16: SIL Open Font License, included at `assets/fonts/DotGothic16-OFL.txt`.
- DejaVu fonts: license included at `assets/fonts/DejaVu-LICENSE.txt`.
