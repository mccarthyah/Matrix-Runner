# Alternate unlockable characters

**Status:** the retarget tool is built and `cyberpunk_yiqi` ships as the first
playable alternate. Start with [Shipped: the retarget tool and the first playable
alternate](#shipped-the-retarget-tool-and-the-first-playable-alternate); the
sections below are the measurement work that produced it.

Every model in the Drive folder **Runner Models** was measured, and the plausible ones
were rendered. Numbers below come from parsing each GLB's JSON chunk
(triangle count, joint count, embedded texture bytes, clip names) and from a
headless three.js render (rest-pose height, material appearance).

## What "usable" means here

A character is only usable as a playable runner if it clears all of these:

1. **Skinned humanoid.** A skeleton with hips/legs/arms, not a static statue.
   A T-posed mesh with zero joints cannot run, jump, or slide.
2. **Five full-body clips.** The runtime contract needs `Idle`, `Run`, `Jump`,
   `SlideLeft`, `SlideRight`. Nothing in this folder has them; the shipped
   `cyberpunk_runner_animated.glb` is the only asset that does.
3. **Retargetable skeleton.** The slide pose is authored on the shipped rig, so
   the runtime needs to find the same bones on whatever rig is loaded. Lookups are
   by **role**, not by name (`importedBoneByRole` in `web/src/scene.js`):

   | Runtime role | Shipped bone | Resolved on alternates by alias |
   |---|---|---|
   | `head` | `head_05` | `head`, `mixamorigHead`, … |
   | magnet target | `spine3_03` | `spine3`, `spine_03`, … |
   | slide-pose contract | `hips_00`, `l foot_049`, `r foot_053` | `hips`, `leftfoot`, `rightfoot`, … |

   This is why measured results below matter: a rig that cannot resolve those
   roles cannot be driven, whatever its joint count.
4. **Same world scale.** The runner is normalised to 2.0625 units tall with
   feet at y = 0. Rest heights below range from 1.61 to 504.78 units.
5. **Texture budget.** Pages ships over a mobile connection; the current
   character already carries 5.8 MB of embedded texture.

## Initial shortlist (superseded, kept for the record)

Chosen for humanoid rig, sensible scale, animation readiness, and visual
variety against the blue/navy course palette.

| # | Model | Tris | Joints | Texture | Rest height | Clips | Why it works |
|---|---|---|---|---|---|---|---|
| 1 | `cyberpunk_girl_low-poly_3d_model` | 39,026 | 66 | 0.5 MB | 1.61 | `idle` | **The only one closest to drop-in.** Full Mixamo humanoid (65 `mixamorig*` bones), already has an `idle` clip, light textures, clear silhouette. Magenta/blue against navy reads instantly. |
| 2 | `cyberpunk_police_bot_animation_ready` | 30,104 | 66 | 6.3 MB | 504.78 | `Take 001` | Second Mixamo humanoid — retargets on the same binding as #1. A non-human silhouette for variety. **Rendered black in the viewer**, so its materials need checking before use, and its 505-unit rest height needs normalising. |
| 3 | `cyberpunk_yiqi` | 18,508 | 83 | 3.0 MB | 1.73 | mixamo layer | Clean Mixamo-named humanoid (`Hips`, `Spine`, `LeftUpLeg`…), near-correct scale. Black/yellow techwear is distinct from every other option. |
| 4 | `cyberpunk_guy` | 17,548 | 68 | 2.5 MB | 1.92 | none | Standard 68-joint humanoid, near game scale. Purple shirt, fur collar, cybernetic arm — reads strongly at distance. Rendering was clean and complete. |
| 5 | `cyberpunk_beauty_with_cat_ears` | 17,778 | 111 | 4.1 MB | 1.76 | none | Biped (`Bip001-*`) skeleton with real joints, correct scale, vivid purple/green. The 111 joints include a weapon and accessories, so the extra bones need stripping. |
| 6 | `cyberpunk_edgerunners_ii__talia_yang` | 72,075 | 55 | 1.0 MB | 3.4 | 2 clips | Clean humanoid chain (`hips_52`, `upper_leg.L_47`…). **Renders as a pure black silhouette** — no usable materials or textures. Needs a full retexture before it is worth adding. |
| 7 | `sci-fi_cyberpunk_astronaut` | 3,132 | 25 | 3.2 MB | 1.71 | walk cycle | Cheapest of the set and the only one that already ships a locomotion clip. Hard-surface suit, very distinct from every human option. The 25-joint rig is minimal though — it may not carry a convincing slide. |

## Ruled out, with reasons

- **Zero-joint statues** (cannot animate at all): `cyberpunk_warrior_ii` (9,986),
  `cyberpunkscifi_female_protagonist` (9,975), `stealth_man` (37,802),
  `cyberpunk_robot-saber` (77,010), `cyberpunk_man_helmet` (241,717),
  `cyberpunk_character (1)` (51,704), `cyberpunk_samurai` (92,585),
  `cyberpunk_sasha_stylized` (274,874).
- **Statues and far over budget**: `cyberpunk_female_character_warrior_girl`
  (489,978 tris / 31 MB), `cyberpunk_graffiti_artist` (560,377 tris / 34 MB),
  `cyberpunk_survivor` (673,131 tris / 21 MB), `cyberpunk_swordswoman_3d_model`
  (714,875 tris / 39 MB). Each is 4–7× the current character's triangle count
  and 3–5× its file size.
- **Not a humanoid**: `cool_cyberpunk_looking_dude_rigged` measures 184.76 ×
  175.98 units in rest pose (a scene, not a character), as does
  `cyberpunk_police_bot` before normalising.
- **Unusable rig layout**: `cyberpunk_assassin_girl_free_rigged` has 500 joints,
  a single `rig|rigAction` clip, and renders untextured grey. It is a posed
  prop, not a player character.
- **Face-rig only**: `cyberpunk_girl` has 143 joints concentrated in facial
  expressions (`RostoAni`, `Olho_Exprecoes`, `Boca_Gestos`); rest height 6.16.
- **Redundant**: `avatar_fullbody_-_ready_player_me` and
  `ankit_avatar_rigged_with_expression_shape_key` are the same 68-joint rig and
  body plan as `cyberpunk_guy`, with plainer looks. `cyberpunk_character.glb` is
  the shipped character without clips.
- **No rig data recoverable**: `cyberpunk-guy.zip` is a 5.9 MB archive.

## Verified by measurement: the animation data does retarget

Rather than assume, I built a retargeting harness (three.js `SkeletonUtils` plus a
rest-pose-delta path) and ran our authored `SlideRight` clip against every
candidate in a headless renderer.

**Two findings matter:**

1. **Plain `SkeletonUtils.retargetClip` is not enough.** It copies raw local bone
   rotations. Mapping succeeded (21 of 21 bones on the Mixamo-family rigs) and the
   clip produced motion, but the resulting pose was wrong — the character ended up
   on its back with splayed limbs, because the two rigs bind in different rest
   poses.
2. **Rest-pose-delta retargeting works.** Copying each bone's rotation *relative to
   its own rest pose*, then applying that delta to the target's rest pose, gives a
   readable slide: reclined, knees bent, head up, feet leading. This is the method
   an asset pipeline should use.

Verified results on the authored slide clip:

| Model | Bones mapped | Tracks | Retargeted slide reads correctly? |
|---|---|---|---|
| `cyberpunk_yiqi` | 21 | 21 | **Yes** — clean reclined slide, best of the set |
| `cyberpunk_girl_low-poly_3d_model` | 21 | 22 | **Yes** — correct pose, feet lead |
| `cyberpunk_guy` | 21 | 21 | **Yes** — correct pose (hyper-extended arm is a rest-pose quirk) |
| `sci-fi_cyberpunk_astronaut` | 20 | 21 | **Yes** — low crouch slide fits the hard-surface suit |
| `avatar_fullbody_-_ready_player_me` | 21 | 21 | **Yes** (same rig family as `cyberpunk_guy`) |
| `ankit_avatar_rigged_with_expression_shape_key` | 21 | 21 | **Yes** (same rig family) |
| `cool_cyberpunk_looking_dude_rigged` | 21 | 22 | Poses correctly, but it is a scene at 184 units — needs extraction |
| `cyberpunk_beauty_with_cat_ears` | 11 | 11 | **No** — legs unmapped, character folds at the waist |
| `cyberpunk_police_bot_animation_ready` | 21 | 21 | **No** — renders black (materials emit nothing) |
| `cyberpunk_edgerunners_ii__talia_yang` | 6 | 6 | **No** — arm/leg chains unmapped |
| `cyberpunk_assassin_girl_free_rigged` | 5 | 6 | **No** — 500-bone DEF rig, no usable leg mapping |
| `cyberpunk_girl` | 0 | 1 | **No** — facial rig only |

### Corrected recommendation

On measured evidence the six that both retarget **and** render correctly are:

1. `cyberpunk_yiqi` — cleanest retarget of all, correct slide pose
2. `cyberpunk_girl_low-poly_3d_model` — good retarget, lightest asset, has an idle clip
3. `cyberpunk_guy` — good retarget, distinct silhouette
4. `sci-fi_cyberpunk_astronaut` — good retarget, non-human look
5. `avatar_fullbody_-_ready_player_me` — good retarget
6. `ankit_avatar_rigged_with_expression_shape_key` — good retarget

The seventh slot is a genuine choice: `cool_cyberpunk_looking_dude_rigged` retargets
correctly but first needs its character extracted from a 184-unit scene, whereas
`cyberpunk_beauty_with_cat_ears` needs a leg-bone mapping fixed. Either is workable;
both need a fix before they ship.

Note this replaces the earlier list, which ranked `cyberpunk_police_bot` and
`cyberpunk_edgerunners_ii__talia_yang` on rig stats alone. Neither survives a real
pose test.

## Shipped: the retarget tool and the first playable alternate

The pipeline is no longer a proposal. Two files implement it, with no
dependencies beyond Node:

- `tools/prepare_alternate_character.mjs` — CLI:
  `node tools/prepare_alternate_character.mjs <in.glb> <out.glb>`. The bake is
  byte-for-byte deterministic: re-running it on the same input reproduces the
  shipped GLB exactly. It exits non-zero rather than writing a bad character, and
  that now includes a pose-fidelity check, not just a "does the clip play" check.
- `tools/lib/retarget-core.mjs` — the shared core (from here, the browser and the
  CLI use the same quaternion maths): `SHIPPED_CHAINS` (17 runtime roles plus
  aliases), `planRetarget`, `applyRetarget`, `writeGlb`.

The tool refuses to emit a bad asset. It fails the bake when fewer than 12 roles
map, when a required limb bone is missing, when any clip has fewer than 12
tracks, or when the peak rotation is under 0.25 rad (a clip that did nothing).

What it does per character: samples the authored clips at 30 Hz, converts each
sample to a **rest-pose delta** (`source_rest⁻¹ · source_q(t)`), reapplies it to
the target's own rest pose (`target_rest · delta`), keeps the authored hips
crouch, drops root translation, sample-and-holds before the clip starts rather
than after it ends so loops close, normalises the character to the game's 2.0625
units, and writes five clips (`Idle`, `Run`, `Jump`, `SlideLeft`, `SlideRight`)
straight into the GLB.

**`cyberpunk_yiqi` is now playable in-game** as the proof:

![yiqi running in the web edition](yiqi-run.png)

| Baked property | Measured value |
|---|---|
| File | `assets/models/alternates/yiqi.glb`, 4.7 MB |
| Roles mapped | 16 of 17 (`spine3_03` has no counterpart on this rig) |
| Fidelity | 9.6 deg mean, 15.4 deg worst vs the authored clips |
| Clips | 5 clips x 16 tracks |
| Skeleton | 83 joints, 10 skinned meshes |
| Normalised height | 2.0625 |
| Ground offset | 7.7e-11 |
| Triangles | 18,508 |

The browser test now asserts the whole path: the roster is locked on a fresh save,
unlocks at the shard threshold, the menu button is disabled while locked, the swap
loads the baked GLB, all five clips carry 16 tracks, the height and grounding hold,
the credit line and CC BY notice both follow the active character, the character
runs and slides in play, the choice persists across a reload, and an unknown saved
id falls back to the shipped operative.

### The retarget rule was wrong, twice, and the first fix shipped broken

The bake above passed every check the tool had - 16 tracks per clip, every bone
moving, a large rotation spread - and still produced a character that **did not
run**. Rendered in the game, the legs stayed together and the arms were pinned
out at the sides. Track counts prove a clip is *playing*; they say nothing about
whether the pose is *right*.

Measured with forward kinematics against the source clip, the shipped bake was
off by **mean 74 degrees / worst 174 degrees** per limb. Two independent bugs:

1. **The delta was applied in local space.** The old rule
   `target_local_rest * (source_local_rest^-1 * source_local(t))` ignores that a
   bone's parent is also rotating. A thigh's swing gets flattened by the hips'
   motion, which is exactly how a stride disappears.

2. **The two rigs' rest poses point differently and nothing corrected for it.**
   The shipped runner stands with its arms **down**; this candidate is modelled
   in a **T-pose**. Measured rest-limb directions:

   | bone | shipped | yiqi | mismatch |
   |---|---|---|---|
   | LeftArm | `(0.11,-0.95,-0.28)` | `(0.90,-0.17,0.40)` | 81.5 deg |
   | LeftForeArm | `(0.13,-0.99,0.00)` | `(0.24,0.53,0.81)` | 119.6 deg |
   | RightArm | `(-0.24,-0.96,-0.14)` | `(-0.20,0.34,0.92)` | 114.2 deg |

   Mean mismatch over 17 bones: **52.9 degrees**. A delta preserves *relative*
   motion, so that constant offset survives every frame and the arms stay stuck
   out sideways no matter how correct the delta is.

The corrected rule, now in `tools/lib/retarget-core.mjs`:

    R_i            = rotation taking target rest limb direction -> source's
    D_i(t)         = world_source_i(t) * world_rest_source_i^-1
    world_target_i(t) = D_i(t) * (R_i * world_rest_target_i)
    local_target_i(t) = world_target_parent_i(t)^-1 * world_target_i(t)

`solve` runs top-down because a bone's local value depends on its parents.

Results, measured by re-reading the animation tracks **out of the baked file**:

| clip | before (mean / worst) | after (mean / worst) |
|---|---|---|
| Idle | 53.2 / 163.1 | 10.6 / 38.2 |
| Run | 73.8 / 174.2 | 8.4 / 37.9 |
| Jump | 74.9 / 177.7 | 8.3 / 47.4 |
| SlideRight | 77.1 / 167.2 | 13.2 / 55.2 |

Motion shape now matches the source frame for frame. Hip-relative left-foot
height through the Run cycle (arbitrary units):

    source  -43.2  -79.7  -83.0  -77.7  -41.1  -19.1  -43.2
    baked   -0.38  -0.78  -0.81  -0.75  -0.35  -0.11  -0.38

**A fidelity gate now refuses this class of bake.** `measureFidelity` compares
hip-relative limb directions against the source and the tool aborts above 20 deg
mean or 70 deg worst. Verified in both directions: the shipped broken bake is
rejected (31.9 / 144.8), the corrected one is accepted (9.6 / 15.4).

### The bake was dropping half the animation: hips translation

Rotations are not the whole clip. Every authored clip also drives the **hips
translation**, and that track IS the slide's crouch and the jump's rise:

| clip | authored hips travel |
|---|---|
| Idle | 2.5 units |
| Run | 7.5 units |
| Jump | 44.9 units |
| SlideRight | 69.1 units |

The bake emitted rotation channels only, so the character slid and jumped with a
rigid, upright body - the legs bent but the character never dropped, which reads
as a stiff stance rather than a slide. `prepare_authored_runner_asset.mjs` had
already documented this for the shipped asset ("keep the authored hips
translation, which is the clip's vertical crouch/bob"); the alternate bake simply
never implemented it.

Two traps made the fix non-obvious:

- **Which axis is up.** The shipped rig sits under an armature carrying a -90
  degree X rotation, so its authored vertical lives on local **Z** while glTF is
  Y-up. Guessing a component yields a travel of exactly zero. The bake now takes
  the hips' **world height by forward kinematics** at each authored key, with that
  key's pose and its translation override.
- **Absolute versus relative units.** Converting travel with one scale factor
  silently produced a quarter-sized crouch. The runtime rescales every character
  to the same collision height, so travel is carried as a **fraction of body
  height** and applied in the target's own units.

Measured after the fix, the slide now reclines and drops like the source:

| | source | baked |
|---|---|---|
| hips height (slide) | 94.6 -> 42.0 -> 31.0 -> 42.0 | 1.60 -> 1.03 -> 0.92 -> 1.00 |
| torso from vertical (slide) | 20 -> 73 -> 78 -> 37 deg | 9 -> 60 -> 55 -> 24 deg |
| hips height (jump) | 88.7 -> 116.2 -> 133.4 -> 128.4 | 0.89 -> 1.18 -> 1.37 -> 1.31 |
| torso from vertical (jump) | 16 -> 17 -> 20 -> 27 deg | 20 -> 14 -> 19 -> 27 deg |

Only world vertical is carried across. Lateral and forward root motion stay
forbidden, and gameplay keeps ownership of ground height and the jump arc.

### Known limitation: the elbow

Forearms are the worst bone (worst 55 deg on the slide). The two rigs' forearms
rest nearly *antiparallel* (~100 deg apart), and a single shortest-arc alignment
can only match a bone's **axis** - it cannot express the twist about that axis.
Aligning the forearm is measurably better than inheriting the upper arm's
correction (55 deg vs 117 deg), so it keeps the alignment. Fixing it properly
needs a full swing-and-twist decomposition, which is not worth it for a runner
seen from behind at 18 m/s.

Related: rest-pose alignment is applied only to limbs whose axis means the same
thing on both rigs. The root is excluded - aligning the hips would spin the whole
body 180 degrees, because the shipped hips' first child is a leg and a Mixamo
hips' first child is the spine.

### The slide popped up to waist height

Reported after the facing fix: the slide lifted the character to waist height and
then dropped. The hips translation track was measured at the source and the bake,
and the shapes matched - same entry, same deep bottom, same recovery. The fault
was an offset, not a curve.

Travel was anchored on the clip's **lowest point**:

    const floor = Math.min(...heights);
    scaled = (heightAt - floor) * heightScale;

The comment claimed this put the lowest pose at rest height because "the rest pose
is the character standing". That is only true for a clip whose lowest pose is also
its first, which is exactly the jump's anticipation crouch. The slide starts
standing (94.6 of 167) and its lowest point is the deep crouch (28.3), so anchoring
the minimum lifted the entire clip by the difference - about 66 source units, which
lands at waist height on a normalised rig. It then dropped into the real slide and
climbed back to the elevated start: the reported pop, in both directions.

The entry frame is what "standing" means, so the entry is what the track is now
offset from. Measured on the feet rather than the hips, which is what a player
actually sees:

| clip | foot height before | after |
|---|---|---|
| Idle | 0.039 | 0.033 |
| Run | 0.150 | 0.129 |
| Jump | 0.206 | 0.206 (untouched) |
| Slide | **0.821** | **0.113** |

The slide had been running nearly a metre off the floor.

Jump is bit-for-bit unchanged, because for the jump the old anchor and the new one
coincide. Run and Idle sit about 2 cm lower at entry - their entries were slightly
floating too.

The existing test only checked travel magnitude, which stays correct under this
bug, so it could not catch it. There are now two more assertions: every clip must
start within 2 cm of Idle's entry height, and the slide must actually get down to
the floor. Both are verified to fail against the previous anchor.

### The character ran at the camera

The first bake of yiqi faced the opposite way to the shipped runner: from the
front she showed her back, and in play she sprinted straight at the camera.

Two separate mistakes, one hiding the other.

**The measurement was wrong first.** glTF lets a node carry its local transform
as a `matrix` instead of a `translation`/`rotation`/`scale` triple, and both rigs
do exactly that for their armature roots. `restLocals()` only ever read
`rotation`, so every `matrix` node measured as identity. That made the shipped
runner look like it faced one way and the candidate another, inconsistently, and
sent me chasing a rest-pose offset that was not the cause. Any world-space
measurement has to decode `matrix`; `localRotationOf()` now does.

**Then the frame itself.** The shipped file hides a -90 degree X rotation in its
armature chain; the candidate rig was authored straight in glTF space and has no
such node. Rotations retargeted against the shipped frame therefore land 180
degrees out. The fix is a single yaw, `measureFacingAlignment()`, derived from the
foot -> toe axis of each rig - a real parent/child pair, so it says which way the
skeleton is pointed, unlike head or hand positions which read backwards between
rigs. It is applied to the hips in the rest pose *and* to every sampled value of
the baked hips track, because the clips drive that rotation outright; a rest-only
fix leaves the character facing forward standing still and backwards in motion.

Two approaches that do not work, for the record:

- Rotating the mesh or armature nodes pre-rotates the skin while the bones keep
  their bind transforms. The character folds in half mid-stride.
- Matching the hips' full rest orientations instead of a yaw drags the shipped
  rig's -90 degree basis along and lays the character on its back.

Turning the hips bone is enough on its own: it is the skeleton root, so the body
follows, and every bone's own translation - the crouch, the slide, the jump rise -
is left untouched. Hips Y travel is identical before and after (Idle .03, Run .08,
Jump .48, Slide .74).

`web/tests/retarget.test.js` now pins the facing by comparing the committed bake
against the shipped runner's foot->toe axis. It fails on the previous asset at
164 degrees off, so it is a real guard rather than a smoke test.

### Two integration findings worth keeping

- **Optional meshes must be optional.** The shipped rig has `CPD_*` meshes that
  alternates do not. `shatter()`, the snapshot readout, and the gear-panel list all
  touched them directly, so loading an alternate threw on
  `undefined.isSkinnedMesh` / `null.roughness`. Each optional source now falls
  back, and the shatter uses whatever skinned meshes the loaded rig actually has.
- **Every character swap left a ghost.** `applyCharacter` built a replacement
  `Runner` without detaching the old one, so the previous character stayed
  parented to the course and rendered as a frozen copy in the middle lane -
  most visible when switching back to the original. A `teardownRunner` existed
  but was never called. Swaps now stop the old mixer, unparent the group, hide
  it, dispose geometry/skeletons, and null the reference; a test asserts exactly
  one runner group survives, including after repeated swaps.
- **The CC BY notice was never in the build.** The menu credit pointed at
  `../../assets/models/LICENSE-cyberpunk.txt`, which Vite never copies into
  `dist/`, so production served a dead link (and the browser test could not run
  without a repo-root server). `web/vite.config.js` now emits both notices into
  `assets/models/` at build time and serves the same paths in dev and preview.

## Remaining work per character

1. ~~One shared retarget binding.~~ **Done** — role lookups plus the alias table
   in `tools/lib/retarget-core.mjs`; the same bake works across rig families.
2. ~~A bake step per character.~~ **Done** — `prepare_alternate_character.mjs`
   normalises height, grounds the feet, keeps the authored hips crouch, and
   bakes the five clips into the GLB. Remaining work is per-character fixes
   (cat-ears leg mapping, police-bot materials, scene extraction for the dude).
3. **Texture budget.** The seven add roughly 21 MB of embedded texture on top of
   the existing 5.8 MB. Consider loading alternates on demand rather than
   bundling all seven.
4. **A retexture for Talia Yang**, and a material fix for the police bot, before
   either is presentable.

## Addendum: the slide orientation question

While checking `SlideLeft` / `SlideRight` for the feet-forward contract, all
three slide clips — the shipped pair and the original `Slide` in
`google_drive/cyberpunk_character_with_idle-run-slide-jump.glb` — turned out to
be **byte-identical**: 53/53 channels match exactly. `SlideLeft` is a straight
copy of `Slide`, not a mirrored pose, which is why the left lane is handled by
mirroring the model in presentation space rather than by a second authored clip.

## Addendum: one side memory for every mirror decision

The mirror used to be remembered twice, and the two memories disagreed in
the centre lane: the running model followed the side the runner *entered
from* (`mirrorSide`), while a centre-lane slide inherited the direction of
the *last slide anywhere* (`slideDirection`, initialised to "left"). After
one left slide, a centre slide presented mirrored even when the runner had
arrived from the right — and the spawn-centre slide was mirrored while the
running model was not. Measured per lane before the fix: centre-after-right
presented at `slideMirror = -1` for every character.

Now `slide()` reads the same memory as everything else: an outer lane sets
the direction outright, a centre slide inherits `mirrorSide`. From spawn
(no side visited) the centre slide is the unmirrored pose, matching the
model. The browser suite pins the travelled cases directly (stand in a
lane, slide in the centre, against a contradictory slide history).

## Addendum: yiqi's turned legs (measured, not estimated)

Yiqi read as running turned about 20 degrees to one side. Averaged in-browser
over 300 Run frames (world bone positions, operative measured identically as
the reference), the turn was **not** in her body:

| Axis (yiqi − operative) | Before | After |
| --- | --- | --- |
| Pelvis (hip-joint line) | −3.7° | −3.6° |
| Shoulders (humerus line) | +6.4° | +6.4° |
| Stride plane, left / right foot | +18.4° / +16.4° | −0.7° / −0.2° |
| Knee swing, left / right | +16.3° / +14.5° | −0.1° / −0.3° |

The leg chain — thigh, shin, foot — swung in a plane rotated ~16° from her own
pelvis, in every clip (Jump and Slide stride +16–17°, standing toes +15.7° off
the operative's). Rotating the **whole model** by −16° was measured too: the
stride went to ~0°, but the pelvis went to −20° and the shoulders to −10.5° —
it trades a turned stride for a turned body. So the bake turns only the leg
chain by the measured angle (`LEG_YAW_DEG=-16` in
`prepare_alternate_character.mjs`, `legYawDeg` in `applyRetarget`), at the hips,
leaving pelvis/torso/arms untouched. The stride regression, the leg-yaw scope,
and the operative lock are all pinned in `web/tests/retarget.test.js`.

Two more yiqi-only corrections followed, measured off the shoulder line
(arm joint to arm joint) against the pelvis line:

| Clip | Shoulder line, yiqi − operative | After |
|---|---|---|
| Idle | +3.3° | −2.2° |
| Run | +5.5° | 0.0° |
| Jump | +5.9° | +0.4° |

Her torso faced ~+3–6° off the operative's — a ~+9–10° twist on her own
pelvis. The bake turns the upper body — spine chain and arms as one unit,
head inheriting — by `TORSO_YAW_DEG=-5.5` (`torsoYawDeg` in `applyRetarget`;
pelvis and legs byte-identical, pinned by the torso-yaw scope test). The
turn targets the shoulder line, not the twist: her pelvis already faces
~4° closer to dead-ahead than the operative's pelvis, so copying the
operative's pelvis-relative twist (a −10° turn, tried first) squared the
twist but left her shoulders ~4° turned past straight in the Run — still
visibly turned. At −5.5° her Run shoulder line sits 0.4° off dead-ahead,
exactly the operative's 0.4°.

Her slide pose was also authored facing the operative's way, which put her
slides on the wrong side in every lane once the runtime's per-lane mirror
applied. The bake mirrors her two slide clips on their final track values
(`SLIDE_MIRROR=1`, `mirrorClipTracks`, applied inside `writeGlb` after the
hips frame turn — the reflection does not commute with that turn). The
runtime and its slide contract are untouched, so the operative slides
exactly as before; yiqi's deepest-slide head lean now measures −0.37
relative to her hips, against the operative's +49 (its own units, opposite
signs), feet forward in both. All three corrections reproduce with:

```
LEG_YAW_DEG=-16 TORSO_YAW_DEG=-5.5 SLIDE_MIRROR=1 \
  node tools/prepare_alternate_character.mjs \
  google_drive/cyberpunk_yiqi.glb assets/models/alternates/yiqi.glb
```

**The operative is locked.** Its two GLBs are SHA-256-pinned in that test file
and the bake tool refuses to write over them; verified unchanged (all operative
measurements within 0.1° before/after this bake).

**Yiqi is locked too.** With the leg, torso and slide corrections signed off
and the lane-mirror behaviour pinned in the browser suite, her baked GLB is
SHA-256-pinned alongside the operative's in `web/tests/retarget.test.js`, and
the bake tool refuses `assets/models/alternates/yiqi.glb` as an output.
Reproduce-then-compare is still possible against any other output path; the
pinned file itself only changes with a deliberate pin update in the same
commit.

## Addendum: the police bot, and the robot that isn't

`cyberpunk_police_bot_animation_ready.glb` (Mixamo rig, everlasting17th,
CC BY 4.0) bakes cleanly at 16/17 bones and ships as the roster's second
alternate, `assets/models/alternates/police-bot.glb`. Measured on the baked
GLB against the operative:

| Measure | Raw bake | Shipped bake |
|---|---|---|
| Run stride, L / R vs operative | −3.7° / −3.6° | unchanged (within tolerance) |
| Shoulder line, Run vs operative | −10.8° | +0.4° (`TORSO_YAW_DEG=-11`) |
| SlideRight head lean / feet | +33 / −63 | −35 / −63, mirrored at bake (`SLIDE_MIRROR=1`, as yiqi) |

Two measurement traps, both new with this rig. First, the hip-joint line is
useless here: the bot's hip joints sit diagonally in its authored rest
stance (left foot forward, product-shot style), so the joint line reads
−50° while the feet demonstrably run straight — facing was judged on the
stride plane and the shoulder line instead. Second, the torso yaw sign runs
opposite to yiqi's rig (+11° doubled the error to −22° before −11° zeroed
it): the solve-frame sign is per-rig and must be measured, never assumed.

`cyberpunk_robot-saber.glb` cannot be a character: it has no skeleton at all
(26 static meshes, zero skins). It would need a full rigging pass before the
retarget could use it, so it stays a prop candidate only.

## Addendum: the slide mirror mapping (restored), and the menu idle

**The slide mirrors with its lane - an inversion was tried and reverted.**
`slide()` takes its direction straight from the single side memory: the
left lane and a centre entered from the left present the mirrored pose,
the right side the unmirrored one, and from spawn the centre slide is the
unmirrored pose. That is the mapping the shipped slides were baked and
measured against (yiqi and the police bot both bake `SLIDE_MIRROR=1` for
it). An inverted mapping (slide opposite to its lane) shipped briefly and
was reverted: `slideMirror` is the model's *only* mirror scale, shared
with running and jumping, and `tick()` lerps it back to `mirrorSide`
whenever the runner is not sliding - so an inverted slide flipped the
model through a zero-scale squash every time a slide ended, and a jump
straight after a slide inherited the travelling mirror. Keeping slide,
jump and run on the one reflection is what makes the transitions seamless
for every character. The browser suite pins this with a mirror trail
across a whole slide (and, for the police bot, across slide + jump +
landing) that may never cross toward the other side.

**The menu has its own idle, and the runner faces the camera in it.**
`Runner animations/Idle-for-main.fbx` is a Mixamo idle (a `mixamorig` rig,
one ~2 s loop). Because the operative and yiqi GLBs are SHA-256 locked, the
clip is not baked into the character files: `tools/make_menu_idle.mjs`
retargets it - the same rest-delta solve as the character bake, plus the
hips weight-shift carried as height-scaled travel - onto each rig and
writes one animation-only GLB per character to
`assets/models/menu-idle/<id>.glb`, each holding a single `MenuIdle` clip
on that character's own bone names. The runtime attaches the clip beside
the character asset (`loadMenuIdleClip` / `attachMenuIdle`) and plays it
whenever the menu presentation is up.

The presentation itself: in the menu the runner stands turned 180 degrees
(`menuYaw = PI`, damped in `Runner.tick`) so its face is toward the camera.
Pressing start drops the presentation and the same damp unwinds the yaw to
zero while the run spins up - the character turns away from the screen and
starts running instead of snapping down-course. Returning to the menu
restores the face-to-camera idle. Reproduce the bakes with:

```sh
node tools/make_menu_idle.mjs google_drive/Idle-for-main.fbx
```

## Neon lighting across lanes

Slide orientation is corrected separately from lane mirroring. The shared
roster's `slide_pose_mirror` is -1 for Operative and Police Bot, and 1 for
Yiqi. Runtime skeletal reflection reverses the two requested slide poses,
preserves the source GLBs, and leaves running/jumping and the presentation
mirror unchanged. Partner limbs are reflected in character space with their
rest-frame alignment and each target limb's own length; source joint locals are restored before the next mixer
update. Choosing `SlideLeft` alone cannot fix this: both named clips carry
identical data in each shipped asset.

The character's warm, rim, key and blue fill lights follow its reflected
presentation. Mirroring only the model or only its point rim leaves other
light directions inconsistent, including the centre lane after a left-lane
visit. These lights have a shared profile in `assets/game_config.json` and
illuminate character render layer 2; world lights stay on layer 1. The web
compositor draws both layers into the same depth target before bloom.
Both light masks are explicit in the shared profile. Godot's default world
light mask includes every layer, so leaving it at the default reintroduces
fixed light directions on mirrored characters. The native personal key/fill
energy includes the former world contribution to preserve the right-lane look.
The menu's half-turn is excluded from the light transform so its front fill
continues to face the camera. Authored model assets remain unchanged.

The rendered `tests/lane_lighting_render_test.gd` exercises real right → left
→ centre → right transitions with bloom enabled and checks blue highlight
energy as well as corresponding pixel colours in matching authored poses,
with presentation sway frozen. It asserts world-light isolation and covers
the sliding pose. `web/tests/laneLighting.browser.mjs` runs the equivalent
test using the real web compositor, textures and bloom. This is
a desktop Mobile-renderer regression; it does not replace device validation.
