# MATRIX // RUNNER — Prototype Design

## High concept

An endless runner about escaping an all-seeing simulation. The player does not need a combat system: mastery comes from reading the data stream and reacting cleanly at increasing speed.

## Design pillars

1. **The world is code.** Motion, scenery, pickups, obstacles, and sound all reinforce a living digital system.
2. **Readable at speed.** Each hazard has a unique silhouette, height, colour treatment, and response. Procedural rows always leave a solvable route.
3. **One more run.** Restarts are immediate, scores are legible, and a persistent personal best provides the initial progression goal.
4. **Neon with restraint.** Near-black blue-green surfaces carry the scene; bright green is reserved for pathways, feedback, and threats.

## Core loop

**Read row → choose lane/action → collect shards → survive acceleration → beat best score → restart.**

The opening is authored to teach the visual language without a separate tutorial: a centre-lane shard trail, a low barrier with a jump-over shard arc, a side-lane trail, a full firewall, then an overhead trace beam. Subsequent rows are selected procedurally.

## Obstacle grammar

| Entity | Silhouette | Required response |
|---|---|---|
| Data barrier | Waist-high horizontal grid with upward arrows | Jump, or avoid its lane |
| Trace beam | Two posts and a bright overhead bar | Slide, or avoid its lane |
| Firewall | Full-height grid marked `ACCESS DENIED` | Change lane |
| Data shard | Shaded mint prism and dim rotating ring, kept below bloom thresholds | Collect for 100 points |
| Magnet | Cyan horseshoe inside a rotating field | Attract nearby shards for 8 seconds |
| Boost | Amber core and chevrons | Gain 6 seconds of speed and invulnerability |

Pattern types include single hazards, mixed hazards, twin firewalls with one opening, all-lane jump rows, all-lane slide rows, and collectible-only breathers. Every low barrier carries a five-shard arc (`2.70 → 3.15 → 3.30 → 3.15 → 2.70` units high, rounded) sampled from the actual ballistic equation `11.5t − 15t²` around the jump apex. The spatial samples use a 24 m/s reference speed; collection tests verify the complete arc remains collectible in one jump from 18 through 34 m/s, including a live maximum-speed browser jump. Full firewalls never contain shard trails; ground-level trails may remain beneath slidable trace beams. Placement tests use conservative shard and obstacle bounds to preserve these clearances. Spacing contracts gradually as speed increases.

## Power-up pickups

Every fifth procedural row contains one power-up, alternating Magnet then Boost. The pickup sits behind the obstacle-response row in a lane that does not overlap another entity or require passing through a firewall. Pickups are collected automatically on contact and do not count as data shards.

**Magnet** lasts **8 seconds**. Shards within 14 metres ahead of the runner curve toward its collection centre, including shards in other lanes and above ground level. The attraction is strong enough to converge across all three lanes at maximum boosted speed. A cyan runner ring and particle trail reinforce the active HUD timer.

**Boost** lasts **6 seconds**, multiplies normal speed by **1.35×**, and grants temporary invulnerability. Contact with a barrier, trace beam, or firewall destroys that obstacle in an amber burst instead of causing instability or a fatal second hit. Avoiding an obstacle cleanly by jumping or sliding does not count as contact. Boost does not award obstacle-destruction points or compress row spacing beyond the normal maximum-speed spacing. An amber aura, denser trail, speed treatment, and HUD timer communicate the effect.

Magnet and Boost operate independently and can be active together. Collecting the same type again resets its duration rather than adding time or stacking its effect. Pausing freezes both timers and aura animation; expiry restores normal speed and effects. Restarting, returning to the menu, or dying clears both power-ups. Reduced motion keeps a steady aura rather than pulsing it.

## Holes, platforms, and vertical movement

The director adds four terrain patterns to the original nine rows: a single-lane hole, a full-width hole, an optional platform island over a long void, and an optional ascending sequence with a raised section, short gap, and higher landing platform. Standard holes are **5.4 metres** long and use the same ballistic shard arc as low barriers. Long islands sit inside **14-metre** voids; their **0.85-metre** tops and elevated shard lines reward taking the platform route while another lane remains safely on the causeway. The ascending sequence uses **0.75-metre** and **1.15-metre** platforms around a **4-metre** gap. Power-ups move to clean track ahead of vertical rows instead of spawning inside terrain.

Support is evaluated independently per lane and longitudinal terrain band. Ordinary track supports at zero; holes remove support; platform tops support only runners approaching at or above landing height. Vertical movement retains the established **11.5 m/s** jump velocity and **30 m/s²** gravity. Descending across a platform top lands exactly at that height, where normal running, jumping, sliding, and fast-fall input work again. Walking off any edge begins a natural fall instead of snapping to a lower surface. Moving between lanes changes support as the runner’s actual lateral position crosses the lane midpoint.

Hitting a platform’s vertical near edge uses the normal connection-instability response. Boost protects against that contact, but terrain is not a destructible obstacle and Boost never suspends the runner over a hole. Falling below **-0.9 metres** is fatal regardless of invulnerability. It enters the same delayed 96-piece slow-motion shatter as other fatal losses, with the fragment floor lowered so pieces continue into the void rather than bouncing on invisible track. Pause, restart, menu cleanup, scoring freezes, and delayed results behave the same as obstacle deaths.

## Connection instability and recovery

The first obstacle collision while stable causes a **CONNECTION UNSTABLE** state, not an immediate loss. The screen flashes, an impact shake settles into a subtle tremor, and the HUD displays an amber 10-second recovery countdown alongside a `NEXT HIT LOST` warning. A restrained amber pulse continues throughout recovery, and ten small katakana/binary glyphs rise and fade around the runner as a persistent world-space indicator. Movement, scoring, and speed continue normally. A different obstacle hit during that window terminates the run unless Boost is active; each individual obstacle can resolve only once, so overlapping frames cannot cause an unfair double hit.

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

The chase camera sits above and behind a **Matrix operative** whose human proportions and layered tactical clothing contrast with the oversized ceramic armor of the earlier prototype. Smooth elliptical-ring meshes contour the jacket, fitted vest, trousers, and sleeves; separate gloves include fingers and thumbs, while running shoes have shaped uppers, light soles, laces, and restrained orange heel tabs. A tailored cloth hood frames a partially visible human face with a nose and mouth. Only a narrow dark eye visor crosses the face, and a low-profile rear power spine plus small orange tabs provide technology accents without turning the clothing back into armor.

Both editions retain the established **2.0625-unit collision height**, but the head radius is now **0.145 units**. Rough, non-metallic fabric, articulated elbows and knees, arm counter-swing, a small forward lean, torso roll, and running bounce give the figure a more natural gait. During airborne jumps, the legs hold a fore-aft running stride with neutral hips: one thigh rotates 0.72 radians forward, the other 0.72 radians backward, and the trailing knee bends while the leading leg stays nearly extended. The normal running gait resumes on landing; there is no sideways split. The runner slides feet first on a slight diagonal, extending one leg, raising the other knee, and tucking the hooded head forward from a neck pivot. Left-lane slides retain the original pose; right-lane slides mirror its body yaw and every articulated limb. Centre-lane slides inherit the most recent outer-lane direction, defaulting deterministically to the left-directed pose. The diagonal pose keeps the knee readable without any slide-specific camera movement. Narrow screens instead use gentle, continuous lane following to keep both outer lanes framed.

A suspended three-lane causeway disappears into green fog. Reusable track sectors carry illuminated seams and dashed lane marks. Recessed black terrain volumes and amber lips make holes readable, while thin dark platform slabs use green landing edges, amber side rails, underside supports, and elevated data trails. Procedural towers form a dark architectural canyon while 192 layered streams of katakana/symbol glyphs fall through 3D space at different speeds. Native glyph-strip textures keep the dense rain efficient.

The UI uses monospaced typography, thin one-pixel borders, small system annotations, and generous negative space. Menus intentionally leave most of the animated world visible. A restrained scanline/vignette pass unifies the scene without obscuring hazards.

## Suggested next milestones

1. **Game feel pass:** coyote time, input buffering, near-miss bonuses, footstep sounds, and a music layer.
2. **Run variety:** branching elevated sectors, moving sentinels, curved-track illusions, and timed firewall warnings.
3. **Progression:** unlockable runner palettes, shard-powered abilities, daily seeded runs, and local achievements.
4. **Content:** additional environment profiles (archive, reactor, core) while preserving the same green-code visual grammar.
5. **Release hardening:** on-device performance profiling, object pooling, gamepad navigation, localisation, and export presets for desktop/mobile.
