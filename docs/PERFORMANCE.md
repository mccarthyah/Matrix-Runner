# Performance review — 9 December 2026

## Changes

- Godot now writes chunk/entity emission energy only when its distance fade
  changes. Distant objects keep full brightness without repeated material
  updates. Recycled objects restore their original energy. Fade distances,
  colours, bloom settings and gameplay rules are unchanged.
- Web obstacle signs share one plane geometry. Boost chevrons share one cone
  geometry instead of allocating two cones for every pickup. Entity removal,
  run cleanup and completed turns now dispose sign-owned materials and terrain
  wedges while retaining shared geometry and cached textures. Transition gates
  use the same ownership rules and dispose each gate material once.
- Native smoke coverage checks fade restoration. The browser suite now checks
  GPU geometry/texture counts across repeated spawn/render/cleanup cycles.

## CPU measurements

Godot 4.7.2 standard Windows binary, headless, on an Intel64 Family 6 Model 183
host. A deterministic stress workload advances nine world chunks, 192 rain
streams and 150 entities (100 shards, 50 barriers) at 34 metres/second with
fixed 1/60-second simulation steps. Each trial excludes 60 warmup updates and
times 600 updates; three trials run before and after the change.

| Trial | Before average | After average | Before p95 | After p95 |
|---|---:|---:|---:|---:|
| 1 | 1.419 ms | 0.579 ms | 3.675 ms | 1.252 ms |
| 2 | 1.037 ms | 0.788 ms | 2.141 ms | 2.053 ms |
| 3 | 1.331 ms | 0.575 ms | 3.438 ms | 1.170 ms |

Mean update time fell from 1.262 ms to 0.647 ms, approximately 49%. These are
CPU subsystem timings, not complete frames or a device FPS measurement. This
shared host has scheduling noise; compare repeated runs on the same machine.
The full frame budget at 60 FPS is 16.67 ms and must also include gameplay,
animation, render submission and GPU work. Mobile GPU/thermal headroom still
requires a release build on the target device.

Reproduce the current workload (optional final argument: entity count):

```sh
godot --headless --path . --script res://tools/profile_world_updates.gd -- 150
```

## Validation

- Web Node tests: 54 passed; JavaScript syntax checks passed.
- Native gameplay, layout, roster and cross-edition contract checks passed.
- Production web build: passed after dependencies were installed.
- Fixed the browser runner's Windows output path: file URLs now use
  `fileURLToPath` instead of `.pathname`, which produced `C:\C:\...` paths.
- The browser regression remains unverified locally because this execution
  sandbox denies loopback connections (`EACCES` on `127.0.0.1`), including a
  preview server running in the same process. No web FPS or GPU improvement is
  claimed. Run the remaining browser check outside this sandbox:

```powershell
# Terminal 1, from web/
npm run preview

# Terminal 2, also from web/
$env:CHROME_BIN = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
npm run test:browser
```
