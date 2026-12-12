# Live Godot MCP diagnostic — 12 December 2026

## Follow-up after fixes

The original measurements below are the baseline. A second desktop run used
the same Mobile renderer on the Microsoft Basic Render Driver and a standalone
Godot test scene. The readings describe this host, not an iPhone.

| Check | Original diagnostic | After fixes |
|---|---|---|
| Change characters nine times after warming the roster | +291.2 MiB of reported render memory | 269.25 MiB at each of four Police Bot checkpoints, no growth |
| Menu draw calls | About 949 | 151 |
| Gameplay draw calls before obstacles | 960–1,046 | Operative 148, Yiqi 148, Police Bot 141 |
| Portrait menu | Runner behind the controls | Full idle pose visible between title and controls |

Godot now shares converted textures only while assembling one character. The
old Operative torso material also held textures after switching to Yiqi. The
new native test follows weak references across all six texture slots and
checks that the previous model's maps are released. Web swaps release imported
textures and remove the old shatter group. The browser counted 38 textures
and nine geometries at each of four matching checkpoints.

The world uses separate road and city batches per chunk so turns can hide
only the road. Godot retains chunk-local emission and uses instance alpha for
rain brightness and near-camera fading. The web batches rain by material.

The new motion test caught a brief loss of highlights while the character's
horizontal scale passed through zero. Both editions now change reflection
at full width while easing the lane movement and lean. Fixed poses and nine
moving checkpoints per route passed on desktop, including slide entry, exit
and the centre lane after a left move. This checks sampled frames. A persistent
loss of lighting on TestFlight still needs device verification.

The parity workflow now runs rendered checks for both editions. For local web
verification, set `CHROME_BIN` and run `npm run test:rendered` in `web/`. The
command starts and closes its own local Vite server. CI checkouts omit the
locally installed editor toolkit, so the native workflows remove its missing
autoload and plugin references from their temporary project settings.

The local Android resource pack originally contained 399 files from
`godot_ai` and 11 from `godot_omni`. The Toolkit's own export strip excluded
its scripts but left nine class references. Both native presets now exclude
all three editor add-ons, tests and profiling tools. The rebuilt unsigned
Android and iOS ZIP resource packs each contain 126 files, with no add-on
scripts, class references or runtime autoload. All seven GLB imports and
compiled scenes, three licences, eight gameplay scripts and the shared
configuration were present. The Android pack shrank from 48,155,185 to
45,695,503 bytes in this local staging copy. CI already omits untracked
add-ons, so release size savings can differ.

Godot logged a safe-save error at editor startup during both exports. Both
commands exited successfully, both ZIP integrity checks passed, and both
packs booted for 15 frames in desktop headless Godot without errors. This
verification did not build or sign an APK, AAB or IPA, run GitHub Actions,
or deploy to TestFlight.

## Original live diagnostic

## Priority findings

### 1. High: character switching retains rendering memory

Using the running game's real character-selection path, three rounds of
Operative → Yiqi → Police Bot increased the player's texture cache on every
round. Measurements below compare the same final character, Police Bot.

| Checkpoint | Texture-cache entries | Reported render memory | Scene nodes | Orphan nodes |
|---|---:|---:|---:|---:|
| Before nine switches | 48 | 542.9 MiB | 1,141 | 0 |
| After round 1 | 80 | 651.8 MiB | 1,141 | 0 |
| After round 2 | 112 | 742.9 MiB | 1,141 | 0 |
| After round 3 | 144 | 834.0 MiB | 1,141 | 0 |

That is 96 additional cache entries and 291.2 MiB of reported rendering memory.
The second and third rounds each add about 91.1 MiB, so the growth continues
past the initial warmup. The visual root consistently contains two children:
one hidden procedural driver and one imported model. This is retained texture
resources, rather than accumulating character nodes.

In `scripts/player.gd`, `_sanitize_texture()` caches converted ImageTextures by
source instance ID. `_build_imported_runner()` frees the old model but does not
release the player's conversion cache. Reloaded character resources introduce
new IDs, and the cache continues holding old converted textures.

Recommended fix: scope the conversion cache to the active model, releasing old
entries when replacing the model while keeping the current model's RGBA8/mipmap
sanitisation. Add a repeated character-switch regression that asserts bounded
cache size after warmup. Verify rendering memory on a target device as well;
the exact MiB figures above come from this inspection host's software renderer.

### 2. Medium: substantial rendering submission cost before obstacles

The initial live menu contains 962 MeshInstance3D nodes, nine world chunks and
192 glyph streams. Landscape gameplay checkpoints with no entities spawned
report roughly 960–1,046 total frame draw calls. These totals include UI and
postprocessing, not just world geometry.

This is a useful optimisation target, not a measured iPhone FPS failure.
Consider merging static boxes by material within each world chunk, and batching
compatible rain instances. Preserve per-chunk materials and emission fades;
merging across those boundaries would change the approved glow behaviour.

### 3. High: visual and lifetime regressions are missing from CI

`.github/workflows/parity.yml` runs web unit tests/build and native headless
checks. It does not execute either rendered lighting regression. Neither the
existing roster test nor that workflow currently checks the texture cache over
repeated character switches.

The rendered lighting tests deliberately freeze presentation motion and sample
an authored pose. Keep that useful comparison, but add coverage for rendered
lane transitions, run-to-slide blending, slide exit and centre-after-left over
an actual frame timeline. The live checks here verify state at checkpoints;
they do not replace a continuous target-device rendering test.

### 4. Portrait usability: character preview is obscured

A real 720×1280 live menu capture shows readable controls and a fitting title,
but the dark overlay and controls largely hide the selected 3D character.
Selection works; the concern is that players cannot clearly preview the choice.
Reserve a visible preview area or provide portraits if that preview is intended.
Portrait gameplay framing and HUD fit the captured viewport.

### 5. Packaging follow-up

Two inactive editor addons, `godot_ai` and `godot_omni`, occupy about 3.60 MiB of
source files. Native presets use `all_resources` with no exclude filter. The
Toolkit has its own export-strip implementation, but the other addons' presence
in an actual release package was not verified. Inspect the package before
changing exclusions. No signing, export or publication was performed.

## Live checks completed through Godot MCP Toolkit

Toolkit 1.1.2 connected to graphical Godot 4.7.2 and the running game. The edited
scene is `res://scenes/main.tscn`: a `MatrixRunner` Node3D using `scripts/main.gd`.
Its empty editor hierarchy is expected because `_ready()` creates the game.

| Character | Imported meshes | Bones | Triangles | Unique materials |
|---|---:|---:|---:|---:|
| Operative | 9 | 56 | 24,500 | 4 |
| Yiqi | 10 | 83 | 18,508 | 9 |
| Police Bot | 3 | 66 | 29,596 | 2 |

For every character, six live checkpoints covered right running, left running,
centre after left, a centre slide after left, returning right and jumping.
The following invariants passed at all 18 checkpoints:

- World lights affect layer 1; all four character lights affect layer 2.
- Directional lights maintain surface-relative alignment above 0.99999; point
  lights have zero measured transform error. Light bases remain right-handed.
- Left-to-centre retains the negative reflection, and returning right restores
  the positive reflection. Glow stays enabled with intensity 0.77, strength
  1.12 and HDR threshold 0.3.
- All imported materials use back-face culling. Every present albedo texture is
  RGBA8, and no material uses its albedo as a forced emission texture. Some
  glasses/teeth materials legitimately have no albedo texture.
- Slides use the per-character correction only for Operative and Police Bot.
  After each slide, Run resumes and the temporary skeletal correction clears.
- Jumps reach the expected airborne state and return to grounded y=0.

Ten live Yiqi corner scenarios covered both turn directions from grounded,
raised, airborne, slightly penetrating and boosted starts. Every scenario
stayed at or above y=0 after stepping, settled its camera turn, and returned to
grounded y=0 without ending the run. This did not reproduce the reported fall.

Real Toolkit-injected Input Map events verified left/right movement, pause,
resume, jump and slide. Jump produced vertical velocity 11.5 and slide produced
the configured 1.15-second window. Both returned to Run and grounded y=0.

Landscape and 720×1280 portrait menu/gameplay screenshots were inspected.
The final recovered runtime log contained informational Toolkit traffic and no
warning/error entries. Earlier errors belong to connection setup or temporary
probe compilation, not a newly identified production-script failure.

## Automated checks completed in this audit

| Check | Result |
|---|---|
| Toolkit compile checks: all eight production GDScript files | Passed, no diagnostics |
| Web unit tests | 63 passed |
| Production web build | Passed; JavaScript 706.62 kB, gzip 188.08 kB |
| Native gameplay | SMOKE_TEST_PASS |
| Native layout | UI_LAYOUT_TEST_PASS |
| Native roster, animation, floor/corner and layout checks | PARITY_TEST_PASS |
| Cross-edition contract | Passed: 75 constants, roster/camera/input, 20 patterns, 60 physics, 18 turn and 12 death cases |

## Limits and cleanup

The actual adapter is **Microsoft Basic Render Driver**, using the Mobile
renderer. Observed 1–3 FPS and long frame times reflect software rendering and
inspection overhead; they are not an iOS performance measurement. Deterministic
fixed-step advancement was used for controlled scenarios, with real rendering
between checkpoints, rather than a continuous 60 FPS playthrough.

This connection inspects the Windows editor/game, not TestFlight. The live
lighting settings and texture formats are correct at the inspected checkpoints,
but iOS/MoltenVK lighting, thermal behaviour, physical touch/controller input
and a device soak test remain unverified. The memory defect is confirmed here;
its exact device cost is not.

Test mode suppressed saved-progress writes. The original window size and
Police Bot selection were restored before stopping the diagnostic playtest.
The diagnostic playtest was stopped and all four temporary probe scripts were
deleted and deindexed through the Toolkit.
No production gameplay script was changed. Existing edits to
`docs/PERFORMANCE.md` and `web/tests/browser.mjs` were preserved.

Raw results are in `test-results/mcp-diagnostic/`, notably `matrix-summary.json`,
`diagnostic-summary.json`, the three character matrices, `lifecycle.json`,
`corners.json`, `input-check.json` and the portrait captures' response records.
Toolkit PNG captures are under the game's `user://screenshots/` directory.
These local intermediates are diagnostic evidence, not release artifacts.
