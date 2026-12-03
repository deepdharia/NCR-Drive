# NCR Drive — Performance, Open-World Phase 6 (perf pass)

**Branch:** `open-world` @ `8793cf5` (Phase 5 pushed) + uncommitted Phase 6
perf changes · **Date:** 2026-12-03 · **Status: perf record, not a verdict.**
Nothing here is a measured frame rate — see §5.

**Reading guide:** every number below is labelled **measured** (read off
disk, or counted by running code in node) or **unmeasured**. No FPS,
draw-call, or triangle number in this file was observed in a running game.
This file covers PERF_AFTER.md §10 items **3** (120 Hz loop allocations)
and **4** (vehicle-body draw-call merge). Items 1, 2, 5, 6, 7, 8 are
phone-measured and are NOT this phase's work. This file does not edit
`PERF_BASELINE.md` or `PERF_AFTER.md` (repo root, historical records).

## 1. Before vs after — measured from disk

Build: `npm run build` (real exit code 0 both times; includes
`tsc --noEmit` and `check-production-assets`, which re-verified the
packaged GLB byte-for-byte, same SHA256). Tests: 340/340 before →
**353/353 after** (+13 new in `tests/openworld-phase6-perf.test.ts`).

| Asset | Before (Phase 5 HEAD `8793cf5`) | After (Phase 6 perf) | Delta |
|---|---|---|---|
| `index` JS raw / gzip | 414,413 / 132,454 B | 415,411 / 132,707 B | +998 / +253 B |
| `three` JS raw / gzip | 575,747 / 157,476 B | 575,747 / 157,476 B | 0 |
| `three-shaders` JS raw / gzip | 173,036 / 36,024 B | 173,036 / 36,024 B | 0 |
| All JS raw / gzip | 1,163,196 / 325,954 B | 1,164,194 / 326,207 B | +998 / +253 B |
| CSS raw / gzip | 19,566 / 4,948 B | 19,566 / 4,948 B | 0 |
| `dist/` total (incl. GLB copy) | 2,821,019 B | 2,822,017 B | +998 B |
| Character GLB | 1,632,396 B, SHA256 `150b3a8c…15fab`, deferred | identical bytes, same SHA256, deferred | 0 |
| Blocking first load, raw | 1,182,762 B (JS + CSS) | 1,183,760 B (JS + CSS) | +998 B |
| Blocking first load, gzip | 330,902 B | 331,155 B | +253 B |

The +998 B is the perf-pass code itself (scratch helpers + merge calls +
comments). The GLB is still deferred and still 1.6 MB of the 2.82 MB
`dist/` total; nothing in this phase moves it.

## 2. Vehicle-body mesh counts — measured in node, before vs after

Counted by building every kind with `buildVehicleBody` in node
(`tests/openworld-phase6-perf.test.ts` locks these numbers in).

| Kind | Detailed meshes before → after | Simple meshes before → after | Tris detailed / simple (unchanged) |
|---|---|---|---|
| compact-hatch | 53 → **30** | 41 → **21** | 4,320 / 3,256 |
| mini-hatch | 53 → **30** | 41 → **21** | 4,320 / 3,256 |
| boxy-offroader | 53 → **30** | 41 → **21** | 4,656 / 3,592 |
| mid-suv | 53 → **30** | 41 → **21** | 4,428 / 3,364 |
| large-suv | 53 → **30** | 41 → **21** | 4,452 / 3,388 |
| sedan-generic | 53 → **30** | 41 → **21** | 4,320 / 3,256 |
| auto | 35 → **20** | 32 → **17** | 1,964 / 1,868 |
| bus | 45 → **22** | 39 → **19** | 3,020 / 2,656 |
| bike | 25 → **15** | 24 → **14** | 1,068 / 1,036 |
| truck | 47 → **24** | 41 → **21** | 2,744 / 2,428 |

Every body stays under the 15k-tri budget (worst is the boxy-offroader at
4,656). Triangle counts are **identical before and after** — the merge
re-batches the same geometry, it does not change it.

What the merge actually was: the static coachwork was **already** merged
per material in Phase 3 (`mergeStaticMeshes(body)`), so there was no
unmerged static work left — the 25–53 meshes were 8 meshes per wheel
(tyre + rim + hub + 5 spokes), 5 per steering wheel, and 3 per door.
This phase merges per material **inside** each articulated spin group
only: wheel spin 8 → 3 meshes (rubber tyre / chrome rim+spokes / dark
hub), steering spin 5 → 2 (rubber rim / dark spokes+hub). The groups
themselves still spin, steer, and open exactly as before — `VehicleView`
only ever rotates the `pivot` / `spin` groups, never individual meshes,
and the tests assert a rotation still moves the merged meshes'
world matrices. Merged wheel/steering meshes keep `castShadow = true`
and do **not** gain `receiveShadow` (they never received shadows, so the
look is unchanged); the static body batches still receive shadows.

**Deliberately not merged:** door pivots (panel = paint, window = glass,
handle = chrome — three different materials, nothing to merge with);
the auto handlebar (bar = chrome, grips = rubber — different materials);
the bike handlebar (a single mesh). Merging any of these across materials
would need multi-material groups (more draw calls, not fewer) or would
change the look.

## 3. What changed — 120 Hz GC churn

PERF_AFTER.md §2.3 listed the churn; most of it was **already fixed** at
this HEAD by earlier open-world work (see §4). What this phase fixed:

| Site | Before | After |
|---|---|---|
| `Game.ts` — InteractionSystem solids supplier | `[...otherCars(), ...people.colliders, ...populations.flatMap(p => p.colliders)]` — three fresh arrays (+ a fresh Solid per person) per call, on every interact and every step of the 1.1 s entry/exit transition | `interactionSolids()` — one reused scratch array; `otherCars()` + `StreetPeople.fillColliders` + new `LocalPopulation.fillColliders` |
| `Game.ts` — `recover()` | `[...otherCars(), ...people.colliders]` fresh per recovery | `recoverSolids()` scratch; same set (other cars + Market Lane people only — populations / cast / animals NOT added, so recovery behaves identically) |
| `Game.ts` — `detectImpactOffense()` | `[...people.people, ...populations.flatMap(p => p.people)]` fresh per impact step | Plain loops over the same people, same vendor exclusion, same 1.2 m test |
| `Game.ts` — seated stand-up check (step loop) | `[...cars.map(c => c.collider), ...people.colliders]` fresh per step while standing | `standScratch` rebuilt in place |
| `Game.ts` — `nearbySeat()` | `[...people.people, ...populations.flatMap(p => p.people)]` fresh on every `refreshUI` (10 Hz) and every F press | Plain loops, same 0.75 m test |
| `InteractionSystem.clear()` | `[...obstacles(), car.collider]` fresh per call | `clearScratch` rebuilt in place; `isClear` only reads it synchronously, so reuse is safe |
| `StreetPeople.leaveSeat()` | `cars.map(c => c.collider)` fresh per call — and it is called per person per frame for every non-visible non-stroller person | Takes the `carSolids` array already built once at the top of `update()`; all 4 call sites pass it |
| `LocalPopulation.leaveSeat()` | Same `cars.map` per call | Same fix; plus a cached `colliderSolid` per person and a new `fillColliders(out)` (StreetPeople already had both) |
| `StreetPeople.setBaraatAnchor()` | `{...anchor}` fresh object per frame | Copies into a reused anchor object; never aliases the caller's point |

No gameplay, physics, mission, save, traffic, or control change:
collision sets are identical at every call site (verified by the new
tests: `fillColliders` output matches the old getter set element for
element, and the leaveSeat blocked/clear behaviour is asserted with real
cars). `otherCars()` / `stepSolidsWithPeople()` / `trafficObstacles()`
already returned shared scratch and are untouched.

## 4. What was already fixed before this phase (not re-done)

Recorded so the next reader does not re-fix — or re-report — it:

- `Game.otherCars()` already returned a shared `stepSolids` scratch;
  `stepSolidsWithPeople()` and `trafficObstacles()` already rebuilt
  shared arrays in place. The "otherCars() called twice per step" item
  is therefore already allocation-free (two refills of the same array,
  consumed synchronously each time).
- `StreetPeople.update()`'s `angles.map` allocation is already gone:
  the `AVOID_OFFSETS` loop + `motionScratch` (and the same in
  `LocalPopulation`) landed in an earlier open-world phase, as did the
  cached `colliderSolid` per person, the cached numeric id suffix, and
  `StreetPeople.fillColliders`.
- The `{...player.position}` spread per step named in §2.3 no longer
  exists in the step loop (the framework / traffic calls pass the live
  position references). The remaining spreads in `Game.ts` are event /
  10 Hz / one-shot sites (`{...focus}` at 10 Hz only while police
  pursue; `{...car.position}` for waypoint set; `teleport` copies) —
  left alone deliberately.

## 5. What was deliberately NOT changed, and why

| Not changed | Why |
|---|---|
| LOD distances (`vehicleDetail` 40/90/160 m, 450 m cull, scenery 400/550/700 m) | No phone numbers yet; re-tuning from guesses is forbidden. |
| Shadow-map sizes (0/1024/2048), PCF type | Within budget already. |
| AutoQuality thresholds (step-down 20 ms / step-up 13 ms / 5 s windows) | Estimates until the 9-number phone protocol runs (PERF_AFTER §10 item 8). |
| Texture atlas / KTX2 / basis | Textures are 256–512 px and few; no evidence of texture pressure (item 9). |
| GLB loading | Already lazy with real progress (Phase 6); untouched. |
| `CollisionWorld.isClear` / `moveCircle` internal spreads | They spread `[...query(...), ...extra]` per call, which is real churn inside the collision query — but it is outside this phase's listed scope (Game.ts + StreetPeople + VehicleBodies). Recorded here as the next candidate, not smuggled in. |
| Any gameplay, physics, mission, save, traffic, or control file | Out of scope; behaviour must be identical. |
| `package.json`, Capacitor config, `android/`, `public/` | Another worker owns those; untouched by this pass. |
| `PERF_BASELINE.md`, `PERF_AFTER.md` | Historical records; this file is the new record. |

## 6. Verification (gate)

- `npm run build`: **exit 0** (includes `tsc --noEmit` and
  `check-production-assets`: "Production character loadable: 1632396
  bytes, 21 clips, SHA256 150b3a8c…15fab").
- Full test suite: **353/353 pass, 0 fail** (was 340/340; +13 new in
  `tests/openworld-phase6-perf.test.ts`: mesh/tri tables per kind,
  wheel-spin 3-mesh + steering-spin 2-mesh structure, doors unmerged,
  rotation still moves merged meshes, lamp-material contract,
  cast/receive shadow flags, `mergeStaticMeshes` default, both
  `fillColliders` identity + getter parity, `isClear` set parity, both
  `leaveSeat` blocked/clear paths with real cars, InteractionSystem
  reused-supplier behaviour).
- New tests run in node with no DOM/WebGL beyond what existing tests
  already do. Same honest scoping note as Phase 6: `new Game()` cannot
  run in node, so the Game.ts scratch arrays are covered by `tsc` /
  build / full suite, not by a direct node test.
- Changes left **uncommitted** on `open-world` (coordinator commits);
  nothing pushed.

## 7. Honest statement: what is still unmeasured

- **FPS: unknown on every device, before and after.** No headless
  browser exists in this VM; nothing in this phase measures a frame.
  The merge removes up to 23 draw calls per detailed car at
  construction time (53 → 30 meshes) and the scratch arrays remove the
  known per-step allocations — but a draw call saved in a node count is
  not a frame saved on a phone, and no number here should be read as
  one.
- **Draw calls / triangles in a live frame: still unknown.** The counts
  in §2 are construction-time counts per object, not live
  `renderer.info` readings. The live numbers come from the on-screen
  stats line via the phone protocol in `docs/PERF_BUDGET.md` (CP →
  NH-48 → Gurugram, one run per tier, p95 at the three points). That
  protocol is still the arbitrator for whether the vehicle-body
  concentration ever mattered — and for the AutoQuality re-tune.
- **What *is* measured:** every disk number in §1, the per-object
  mesh/triangle counts in §2, and the 353/353 test gate. Everything else
  in this file is labelled unmeasured.
