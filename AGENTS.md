# NEONFINITY development

Feature requests apply to both the Godot/iOS edition (`scripts/`) and the
Three.js web edition (`web/src/`). Implement and verify both before describing
a feature as complete. Explicit platform-specific requests can remain scoped.

Use `assets/game_config.json` for the shared roster, unlock policy, camera and
input settings. Preserve the original model assets and animation bake tests.
Model GLBs embed their textures (`gltf/embedded_image_handling=3` in their
`.import` files); never switch them back to texture extraction — the extracted
texture files were the step that lost the models' textures in Godot builds,
leaving plain white characters. The parity test asserts every roster
character's albedos stay embedded, decodable, and real artwork.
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
