# NEONFINITY — Prototype Design

## High concept

An endless runner about escaping an all-seeing simulation. The player does not need a combat system: mastery comes from reading the data stream and reacting cleanly at increasing speed.

## Design pillars

1. **The world is code.** Motion, scenery, pickups, obstacles, and sound all reinforce a living digital system.
2. **Readable at speed.** Each hazard has a unique silhouette, height, colour treatment, and response. Procedural rows always leave a solvable route.
3. **One more run.** Restarts are immediate, scores are legible, and a persistent personal best provides the initial progression goal.
4. **Neon with restraint.** Near-black navy surfaces carry the scene; electric blue identifies pathways and system feedback, violet identifies hazards, and amber/cyan retain their turn, Boost, and Magnet meanings.

## Core loop

**Read row → choose lane/action → collect shards → survive acceleration → beat best score → restart.**

The opening is authored to teach the visual language without a separate tutorial: a centre-lane shard trail, a low barrier with a jump-over shard arc, a side-lane trail, a full firewall, then an overhead trace beam. Subsequent rows are selected procedurally.

Lane input is bounded by the causeway, but outward input at an edge is not a silent no-op. Attempting to leave the left or right lane causes the ordinary connection-instability hit while preserving the current lane and position; another hit during recovery is fatal. Boost protects against ordinary obstacles, not course boundaries, so it does not suppress edge damage. Inputs near a junction continue to select a branch instead of causing an ordinary lane/edge action.

## Obstacle grammar

| Entity | Silhouette | Required response |
|---|---|---|
| Data barrier | Waist-high horizontal grid with upward arrows | Jump, or avoid its lane |
| Trace beam | Two posts and a bright overhead bar | Slide, or avoid its lane |
| Firewall | Full-height grid marked `ACCESS DENIED` | Change lane |
| Data shard | Shaded ice-blue prism with a bright but bounded white halo | Collect for 100 points |
| Magnet | Cyan horseshoe inside a rotating field | Attract nearby shards for 8 seconds |
| Boost | Amber core and chevrons | Gain 6 seconds of speed and ordinary-obstacle invulnerability |
| Junction | Closed straight road, amber signs, and long illuminated side corridors | Select an open left/right branch; missing or wrong input is fatal |

Pattern types include single hazards, mixed hazards, twin firewalls with one opening, all-lane jump rows, all-lane slide rows, and collectible-only breathers. Every low barrier carries a five-shard arc (`2.70 → 3.15 → 3.30 → 3.15 → 2.70` units high, rounded) sampled from the actual ballistic equation `11.5t − 15t²` around the jump apex. The spatial samples use a 24 m/s reference speed; collection tests verify the complete arc remains collectible in one jump from 18 through 34 m/s, including a live maximum-speed browser jump. Full firewalls never contain shard trails; ground-level trails may remain beneath slidable trace beams. The nine sparse ordinary patterns also add a marked **four-shard approach trail** in a safe lane, beginning 12 metres before the row origin and spaced 2.2 metres apart. These fillers populate otherwise empty-looking stretches without moving any hazard; dedicated post-turn exits exclude them in favor of their denser authored approach. Placement tests use conservative shard and obstacle bounds to preserve these clearances. Spacing contracts gradually as speed increases.

## Power-up pickups

Every tenth procedural row contains one power-up, alternating Magnet then Boost. This row-based cadence is independent of the distance-based junction schedule; a junction row itself contains no power-up. The pickup sits behind the obstacle-response row in a lane that does not overlap another entity or require passing through a firewall. Pickups are collected automatically on contact and do not count as data shards.

**Magnet** lasts **8 seconds**. Shards within 14 metres ahead of the runner curve toward its collection centre, including shards in other lanes and above ground level. The attraction is strong enough to converge across all three lanes at maximum boosted speed. A cyan runner ring and particle trail reinforce the active HUD timer.

**Boost** lasts **6 seconds**, multiplies normal speed by **1.35×**, and grants temporary invulnerability. Contact with an ordinary barrier, trace beam, or firewall destroys that obstacle in an amber burst instead of causing instability or a fatal second hit. At a closed junction, active Boost instead selects an open branch automatically at the decision point and retracts the barrier as part of that successful turn. Without Boost, a missing or blocked selection remains fatal. Avoiding an obstacle cleanly by jumping or sliding does not count as contact. Boost does not award obstacle-destruction points or compress row spacing beyond the normal maximum-speed spacing. An amber aura, denser trail, speed treatment, and HUD timer communicate the effect.

Magnet and Boost operate independently and can be active together. Collecting the same type again resets its duration rather than adding time or stacking its effect. Pausing freezes both timers and aura animation; expiry restores normal speed and effects. Restarting, returning to the menu, or dying clears both power-ups. Reduced motion keeps a steady aura rather than pulsing it.

## 90-degree junctions

Junctions are triggered by travelled distance rather than a special row number. At run start, the director uniformly randomizes the first junction threshold between **640 and 960 metres**. The threshold is consumed when its junction row spawns, and another independent 640–960 metre segment is selected from the current distance after each successful turn. Junction types cycle deterministically through **left-only**, **right-only**, and **two-way** so all three appear regularly without making every run identical. Amber forward barriers close the straight route, while large arrows and open side branches communicate the permitted turns. The three junction patterns bring the total pattern count to sixteen, but ordinary random rows still draw from the original thirteen.

The input window opens **22 metres** before the physical forward barrier and closes at its crossing plane. Within that window, left/right keyboard, swipe, or touch input selects a branch instead of changing lanes. A two-way junction accepts either direction; a one-way junction accepts only its open direction. Each open branch is a **72-metre** side corridor with its own floor, lane markings, edge lights, and cross seams. Straight track sectors beyond the closure are hidden throughout the approach, so no forward route remains visible past the junction.

A preselected valid turn resolves at the amber centre-lane strip **4.65 metres on the approach side of the junction centre**, which is **9.3 metres before the physical barrier**. The barrier retracts and the entire course, including the runner, rotates by exactly **90° in one step** around the runner. The runner also snaps to the centre lane, including when the selection began in an outer lane. A later valid selection before impact still turns immediately rather than being ignored. There is no curved course or gradual runner heading. Only the chase camera eases from the old heading to the new exact heading over **1.15 seconds** using smootherstep interpolation, with zero angular speed and acceleration at both ends. A restrained residual runner lean does not change the course heading. The junction remains world-fixed during the camera transition, the new straight sectors are revealed immediately in the rotated course, ordinary lane input is suspended until the camera settles, and consecutive turns accumulate correctly. Jumping, sliding, terrain support, scoring, and collisions retain their existing local rules.

While any junction is unresolved, the director pauses all new gameplay-row generation. No obstacles, pickups, shards, ramps, platforms, or other rows can appear beyond the junction during its approach. A successful turn clears every other pre-spawned gameplay entity—obstacles, pickups, shards, and terrain—rather than rotating those rows onto the new straightaway. Before the camera starts steering, the director atomically builds one complete exit row. It shifts every authored ordinary pattern element together from the normal **−112 metre** origin to **−71 metres**, excluding the marked sparse-row approach fillers, placing every damaging obstacle exactly **75 metres** from the runner while preserving obstacle, collectible, power-up, and terrain alignment. A **sixteen-shard centre-lane trail** at **−8 metres** begins only **12 metres** ahead and extends to 45 metres. A complete three-lane hill at **−51 metres** and three staggered four-shard trails at **−61.5 metres** fill the remaining safe approach without adding damaging obstacles. The first ordinary continuation is generated atomically with the exit at the normal **−112-metre** origin. Up to **fifteen connector shards**—five per lane, beginning at **−77 metres** with **4.5-metre** spacing—bridge the detail trails into that continuation. Candidate positions overlapping terrain, hazards, power-ups, or existing shards are omitted. Course travel and scoring pause during the **1.15-second** camera swing; the entire exit, connector, and continuation already exist throughout the reveal and remain unchanged at settling, preventing visible pop-in and keeping every hazard at least 75 metres away. The ordinary director then resumes with normal row spacing, spawn distances, and the continuation's existing terrain-depth allowance.

Without Boost, missing input or selecting a blocked branch hits the forward barrier and enters the fatal shatter sequence immediately; junctions do not auto-correct or consume connection instability. Active Boost is the explicit exception: it automatically chooses the only open branch at a one-way junction or a deterministic right branch at a two-way junction. A valid player selection takes priority, and Boost remains active under its normal timer after the turn. During an unboosted fatal sequence, the forward-track cutoff continues to follow the moving barrier so slow-motion travel and chunk recycling cannot expose a road beyond it. Junctions never create void/fall deaths, and no power-up competes for attention on a junction row.

## Ramps, raised causeways, and vertical movement

The director adds four continuous terrain patterns to the original nine rows: an optional **0.85-metre** hill, a full-width **1.1-metre** rise and descent, split-height lanes at **0.85** and **1.25 metres**, and a two-level terrace at **0.7** then **1.4 metres**. Standard ramps are **6 metres** long and raised sections are **4.5 metres** long; the lower terrace uses a 3-metre section. Every raised surface connects to the base causeway through solid ramps. There are no holes, floating islands, voids, or fatal terrain falls. Power-ups spawn **18 metres** ahead of the terrain row centre, on flat track before the first uphill face.

Support is evaluated independently per lane and longitudinal terrain band. Ordinary track always supports at zero. Ramp height interpolates from its near start height to its far end height, while raised sections retain a flat top. Grounded movement follows gradual height changes up to **0.6 metres per frame**, including the steepest descent at maximum Boost and the largest capped browser frame step. Vertical movement retains the established **11.5 m/s** jump velocity and **30 m/s²** gravity. Raised surfaces support normal running, jumping, sliding, and fast-fall input; descending onto them lands at their actual height. Larger edge transitions begin an ordinary drop onto the continuous base track rather than a fatal fall. Moving between lanes changes support as the runner’s actual lateral position crosses the lane midpoint. A lane change into a raised section whose longitudinal band overlaps the runner collides with its vertical side when the runner’s feet are more than **0.12 units** below the top, using the ordinary connection-instability/second-hit damage rule. Moving away, changing between equal-height sections, or jumping above the side remains safe.

Terrain is not a destructible obstacle. Exact near-edge crossing checks preserve ordinary side-contact instability without falsely hitting a valid ramp climb. Normal hills occupy **16.5 metres** end to end; the two-level terrace occupies **25.5 metres**, so its director row reserves an additional **8.5 metres** of spacing at every speed. Thin, dim edge strips reveal slope shape without washing out the runner or the track.

## Connection instability and recovery

The first obstacle collision while stable causes a **CONNECTION UNSTABLE** state, not an immediate loss. The screen flashes, an impact shake settles into a subtle tremor, and the HUD displays an amber 10-second recovery countdown alongside a `NEXT HIT LOST` warning. A restrained amber pulse continues throughout recovery, and ten small original SIGNAL//18 glyphs rise and fade around the runner as a persistent world-space indicator. Movement, scoring, and speed continue normally. A different obstacle hit during that window terminates the run unless Boost is active; each individual obstacle can resolve only once, so overlapping frames cannot cause an unfair double hit.

After exactly 10 seconds of active gameplay, the tremor and pulse stop, the glyphs disappear, the stable signal treatment returns, and the allowance recharges. Pausing freezes recovery and the glyph stream; restarting or returning to the menu clears them. Reduced-motion mode keeps a steady low-intensity warning and static glyphs but disables camera shake and glyph movement.

## Fatal shatter and results

A fatal collision enters a distinct **dying** state instead of immediately opening the results panel. The intact runner is replaced by **96 small tetrahedral/box fragments** sampled from the actual posed operative meshes in the WebGL and Godot editions respectively. Dark fabric, skin, visor, sole, and orange-accent materials are retained. Pieces burst outward, spin, fall under light gravity, and bounce softly on the causeway.

The sequence lasts **1.4 seconds** at full motion. World travel, entity animation, particles, and fragment physics ease from normal speed to **18% speed** over the first 0.22 seconds, while score distance, spawning, collection, collisions, and recovery timers stop at impact. Power-ups and recovery glyphs clear immediately; best-score progress is saved at impact. Only after the shatter does the results panel appear. Quick restart and menu return clear all fragments and restore the intact runner. Reduced motion shortens the sequence to **0.75 seconds**, bottoms out at 45% speed, and reduces fragment velocity and spin to 35%.

## Scoring and difficulty

- Distance: **10 points / metre**.
- Data shard: **100 points**.
- Speed: **18 m/s**, increasing by **0.0075 m/s per metre travelled**, normally capped at **34 m/s**. Boost temporarily multiplies this by **1.35×** (up to **45.9 m/s**).
- Best score, lifetime shards, sound, and reduced-motion preferences persist locally.

## Visual direction

The chase camera sits above and behind a **cyberpunk Matrix operative** rendered from the same bundled CC BY 4.0 character in both editions. The source is **“Cyberpunk character” by 4d_Bob**; the local derivative retains its detailed geometry, embedded textures, skeleton, A-pose, and attribution metadata. Nine character meshes include six skinned meshes, totaling **24,500 triangles** and **56 bones**. Rough materials, neutral fill, and a restrained blue rim preserve readability without replacing the original texture work with the emissive treatment used by world geometry.

Five generated skeletal clips drive **Idle**, **Run**, **Jump**, **SlideLeft**, and **SlideRight**. The clips animate the head, upper arms, forearms, thighs, and knees; WebGL crossfades between actions while Godot uses `AnimationPlayer` blending. The hidden procedural rig remains as a pose driver and fallback. Its existing body tilt, yaw, lean, and bounce provide presentation transforms independently of the imported skeleton.

Both editions retain the established **2.0625-unit collision height** and **0.145-unit head-radius contract**. Scale, grounding, and centering are calculated from evaluated skinned vertices, converted into runner-local space before changing the model transform. This preserves the collision position and rotation pivot through slides and exact 90° turns rather than baking the runner’s world offset into the asset. During airborne jumps, the legs hold a fore-aft running stride with neutral hips: one thigh rotates 0.72 radians forward, the other 0.72 radians backward, and the trailing knee bends while the leading leg stays nearly extended. The runner slides feet first on a slight diagonal, extending one leg, raising the other knee, and tucking the head forward. Left-lane slides retain the original pose; right-lane slides mirror its body yaw and every articulated limb. Centre-lane slides inherit the most recent outer-lane direction, defaulting deterministically to the left-directed pose. The diagonal pose keeps the knee readable without any slide-specific camera movement. Narrow screens instead use gentle, continuous lane following to keep both outer lanes framed.

Four initial environment areas—**Neon Causeway** (electric blue), **The Archive** (cyan-teal), **Reactor** (amber), and **Core** (violet)—use an independent distance director rather than turn events. The first transition targets **900 metres**; subsequent transitions are uniformly randomized **1200–1600 metres** apart. A transition is reserved **120 metres** ahead when no junction is pending, then occupies a **90-metre straightaway** marked by four illuminated gates at 30-metre intervals. Structural colors, windows, fog, and background ease from the old profile to the new one with smoothstep interpolation; the HUD counts down the link and reports blend progress before the new area comes online at the exit gate. Gates dissolve during their final **12 metres** of approach at a bounded **1.2× glow gain**, preventing near-camera bars from obscuring gameplay.

Turns never change the environment. A due transition waits for an existing junction and a further **180-metre** post-turn straightaway buffer; reserving a transition defers the next junction until its approach, 90-metre zone, and another 180-metre buffer can complete. Restarting returns to Neon Causeway. These profiles establish the area framework and visual identities while retaining the same reusable track grammar. Ice-blue shards, cyan Magnet, amber Boost/turn cues, violet obstacles, and electric-blue glyph rain keep their established colors in every area.

A suspended three-lane causeway disappears into colored fog. Reusable track sectors carry illuminated seams and dashed lane marks. Solid dark ramps and raised causeway blocks use thin, dim blue edge strips and `UP` / `DOWN` markers to reveal their slopes without obscuring the runner; elevated data trails mark optional routes. Procedural towers form a dark architectural canyon while 192 layered streams of original SIGNAL//18 glyphs fall through 3D space at different speeds. The glyphs are an invented geometric writing system: open registration frames, circuit-like strokes, nodes, and diamonds, with no font dependency. WebGL traces the shared vectors into Canvas textures; deterministic Pillow-generated strips keep the native rain efficient. Individual matching sprites reinforce connection recovery. Electric-blue rain and track lighting contrast with violet obstacle grids, ice-blue shard facets, cyan Magnet fields, and amber Boost/turn cues.

Glow is balanced for legibility at **85% bloom strength**, a **0.3 HDR threshold**, and a tighter **0.55 radius** in WebGL, with matching strength and threshold in Godot. Glyph rain remains explicitly emissive with a **2.2× HDR/emission gain**, so bright and mid-level streams still bloom while faint trails remain subdued. Violet obstacle trim, blue structural edges, windows, and signs participate, but low-intensity terrain fill and dark lane seams remain below the threshold. Holographic labels use **1.35× HDR gain** to preserve their lettering. Shard rings are capped at **1.0 luminance** and **0.75 opacity**; player and power-up halos also use **0.75 opacity** with reduced colored emission. This keeps overlapping shard trails from merging into opaque white columns while retaining the neon treatment.

The UI uses monospaced typography, thin one-pixel borders, small system annotations, and generous negative space. Menus intentionally leave most of the animated world visible. A restrained scanline/vignette pass unifies the scene without obscuring hazards.

## Suggested next milestones

1. **Game feel pass:** coyote time, input buffering, near-miss bonuses, footstep sounds, and a music layer.
2. **Run variety:** branching elevated sectors, moving sentinels, curved-track illusions, and timed firewall warnings.
3. **Progression:** unlockable runner palettes, shard-powered abilities, daily seeded runs, and local achievements.
4. **Content:** area-specific architecture, set pieces, and encounter families that build on the initial Causeway/Archive/Reactor/Core profiles while preserving the same gameplay color language.
5. **Release hardening:** on-device performance profiling, object pooling, gamepad navigation, localisation, and export presets for desktop/mobile.
