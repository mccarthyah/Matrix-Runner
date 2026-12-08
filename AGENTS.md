# NEONFINITY development

Feature requests apply to both the Godot/iOS edition (`scripts/`) and the
Three.js web edition (`web/src/`). Implement and verify both before describing
a feature as complete. Explicit platform-specific requests can remain scoped.

Use `assets/game_config.json` for the shared roster, unlock policy, camera and
input settings. Preserve the original model assets and animation bake tests.
Model GLBs embed their textures (`gltf/embedded_image_handling=3` in their
`.import` files). The GLB artwork decodes to 24-bit RGB images, which Metal
(MoltenVK on iOS/macOS) cannot sample — the renderer substitutes a white
texture, so textured models came out plain white in Godot builds while
three.js (which converts internally) showed them fine. `player.gd`
therefore rebinds every model texture as an RGBA8 ImageTexture with
mipmaps at build time; do not remove that sanitising step. The parity
test asserts every roster character's albedos stay decodable, RGBA8,
and real artwork.
Texture format alone was not the whole story: the operative GLB also
carries TEXCOORD_1/TEXCOORD_2 sets, which Godot stores as UV2 and
CUSTOM0 vertex attributes. No material map reads them (all textures
sample the primary UVs), but their presence breaks texture sampling
on Metal/MoltenVK — the operative stayed flat white after the RGBA8
fix while the single-UV-set police bot textured correctly. `player.gd`
therefore also rebuilds imported surfaces without UV2/custom
attributes at build time; do not remove that normalising step either.
The parity test asserts the stripped vertex layout per character.
Godot loads animation-only menu tracks onto each character's named skeleton.
Do not reintroduce mesh readbacks inside per-vertex skin sampling.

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
