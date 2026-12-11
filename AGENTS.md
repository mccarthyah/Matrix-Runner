# NEONFINITY development

Feature requests apply to both the Godot/iOS edition (`scripts/`) and the
Three.js web edition (`web/src/`). Implement and verify both before describing
a feature as complete. Explicit platform-specific requests can remain scoped.

Use `assets/game_config.json` for the shared roster, unlock policy, camera and
input settings. Preserve the original model assets and animation bake tests.
Model GLBs embed their textures (`gltf/embedded_image_handling=3` in their
`.import` files). The GLB artwork decodes to 24-bit RGB images, which Metal
(MoltenVK on iOS/macOS) cannot sample — there is no R8G8B8 pixel format —
so `player.gd` rebinds every model texture as an RGBA8 ImageTexture with
mipmaps at build time; do not remove that sanitising step. The parity
test asserts every roster character's albedos stay decodable, RGBA8,
and real artwork.
The plain-white models on device, however, were caused by material
processing, not textures: `player.gd` used to force white emission
sampled from each material's albedo (0.48), which blew the human
characters out to flat white (the robot's authored emissive look
masked the same wash). A build-29 diagnostic proved it — operative
with the override disabled textured correctly. Emission now stays
exactly as authored in the GLBs, as in the web edition; the parity
test asserts no material's emission texture is its albedo.
Character lighting: keep imported character materials at `CULL_BACK`.
The renderer already handles negative-scale winding. `CULL_DISABLED`
changes the visible normals in the left-lane reflection and makes Yiqi
and Police Bot catch blue rim light instead of their normal key light.
Do not replace back-face culling with double-sided shading as a mirror
fix. Culling alone does not preserve neon highlights: all four personal
lights must follow the reflected presentation, including the centre lane
after visiting the left lane. `assets/game_config.json` owns their profile.
Character meshes/lights use render layer 2; world lighting stays on layer 1.
Set world lights' cull masks explicitly from `world_layer_mask`: Godot's
default is every layer, which adds unreflected directional light back onto
the mirrored character. Native personal key/fill energy includes that former
world contribution so isolating the layers preserves the right-lane look.
The web compositor draws these layers with shared depth before bloom because
Three.js filters lights by camera layers. Preserve the menu's front fill.
The optional rendered regression is
`godot --path . --script res://tests/lane_lighting_render_test.gd`;
it requires the Mobile/Forward+ renderer, without `--headless`.
It compares matching authored poses pixel by pixel (presentation sway frozen)
and asserts world-light isolation. Web equivalent: start Vite, set `CHROME_BIN`
to a Chromium browser, then run `npm run test:lighting` in `web/`.
Menu idle: `tools/make_menu_idle.mjs` bakes the Mixamo idle onto each
rig; its rest-alignment must measure limb directions from the
successor bone by role key (arm->forearm, upleg->leg, ...). Picking
the first bone child instead silently produced identity alignment
(zero-length/twist-axis directions), so the baked clips held both
human rigs in their T bind pose and only the robot (arms already
down at rest) looked right. In Godot, `_attach_menu_idle` must
retarget the clip in world space (evaluate source world rotations,
solve bone locals top-down with a rest-measured frame alignment) —
node-local rotations pasted onto bones verbatim pose the human
rigs wrong because bone local frames differ from node frames. The
parity test asserts the menu idle lowers the right arm below 65
degrees from vertical on every character.
Do not reintroduce mesh readbacks inside per-vertex skin sampling.
Slide direction correction is per character in `slide_pose_mirror`:
Operative and Police Bot use -1; Yiqi uses 1. Reflect the skeletal slide
pose in character space with paired limbs/rest-frame alignment. Preserve each
target limb's rest length on asymmetric rigs, then restore
the source locals before the next animation update. Keep the lane/model
reflection unchanged so slide exit does not flip the model or lighting.

Run `npm test` and `npm run build` in `web/`, and run:

```
python tools/run_godot_checks.py --godot /path/to/godot
```

The latter runs Godot gameplay, layout and roster tests, then compares its
runtime contract with the web rules. Extend the contract or behavioural tests
when changing shared gameplay. Passing independent engine tests alone does not
establish feature parity. Inspect rendered menus in both orientations when
changing presentation.

GitHub Pages deploys separately from TestFlight. Compare releases built from
the same Git commit, and report device validation separately from desktop tests.

Android: the `Android` preset in `export_presets.cfg` (Gradle build,
arm64-v8a, package `top.velocedigital.neonfinity`) is consumed by
`.github/workflows/android.yml` on `ubuntu-24.04`, which always produces a
debug-signed APK artifact and — only when the `ANDROID_KEYSTORE_BASE64` /
`ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` (optional
`ANDROID_KEY_PASSWORD`) repository secrets exist — a signed release AAB
for Google Play. Godot 4.7.2's template pins OpenJDK 17, SDK platform 36,
build-tools 36.1.0 and NDK 29.0.14206865 (`platform/android/java/app/
config.gradle`); the exporter reads SDK paths from
`~/.config/godot/editor_settings-4.7.tres` (`export/android/java_sdk_path`,
`export/android/android_sdk_path`), which the workflow stamps after the
import step generates that file. Upgrading Godot means re-checking those
pins. The generated Gradle template directory (`android/`) and export
staging (`build/`) are gitignored.

HUD popups: the toast card sits below the top-left HUD stack (y=252) so it
never covers the magnet/boost progress bars, and the game-start countdown
renders near-white on a dark backing card — blue type over the blue course
is unreadable. The layout test asserts both.

Entity lifetime: entities despawn on their TRAILING edge
(`position.z - section_length * 0.5 > 13`), never their centre — a
30-unit runway otherwise vanishes while the player is still running
on it. Tall sections (PLATFORM, RUNWAY) get lit side stripes/ribs via
`_side_detail` so their flanks are not bare black walls. Halo-class
rings (shard ring, magnet/boost rings, the player's rings) carry
deliberately high emission energy so they read as blooming halos.
Both vertical controllers enforce the solid y=0 causeway even when a body
starts slightly below it. Keep explicit missing-support falls working. Corner
regressions cover grounded, elevated, airborne and penetrating start states
for every character; character selection must not change floor physics.

Near-camera bloom: Godot's glow is screen-space with no distance term,
so `world_environment.gd` fades emission by course-space distance to the
camera plane instead (`near_glow_scale`: full 30 units ahead of the
camera at z=12.5, floor 0.3 at the plane). Chunks carry per-chunk
material duplicates (`chunk_materials`, colours synced from the shared
materials on area changes) purely so their emission energy can be
chunk-local; glyph rain fades via per-instance transparency (its
materials stay shared); entities fade only after passing the player
(z > 6) so obstacle readability on approach is unaffected. The smoke
test pins the scale endpoints and both fades. Tune `NEAR_GLOW_FLOOR` /
`NEAR_GLOW_RANGE` for strength, not the global glow settings — distant
neon must keep the additive bloom the device testing approved.
