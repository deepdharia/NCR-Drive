# NCR Drive — Decisions Log

Decisions made during the graphics upgrade, in order. Each entry: what was decided, why, and what it rules out.

## Phase 0 — Audit (2026-11-17)

1. **Branch: work on `map/graphics-and-feel`, not `map-graphics-and-feel`.** The brief wrote the branch name with hyphens; the real branch (local + remote @ `2a0497a2`, preview live) uses slashes. No new branch created; the hyphenated name does not exist anywhere. Main is never touched.
2. **Stack is vanilla TS + Three.js, not React.** The brief assumed React; `package.json` has no React and `src/main.ts` mounts a plain `Game` class with hand-built DOM UI. All later phases must work in vanilla TS/DOM — no React components, no framework migration.
3. **Build on the existing 9-phase upgrade, don't rebuild it.** Lighting presets, driving feel, terrain, buildings, effects, post-grade and the AutoQuality gate already exist and are verified (147/147 tests). The brief's Phase 1 and Phase 5 are therefore refinement scopes, and the new work concentrates on vehicles, street density and measurement.
4. **No live FPS/draw-call/triangle numbers exist, and none are claimed.** This VM has no headless browser (no Chromium/Chrome/Firefox binary, no Puppeteer/Playwright). `PERF_BASELINE.md` labels every number measured, estimated or unmeasurable, and measurement reuses the existing phone protocol in `docs/PERF_BUDGET.md` instead of inventing a new one.
5. **Before screenshots are deferred, not faked.** `docs/graphics/before/` holds a README with the 4 spots and the capture method (Vercel preview + phone). No rendered or placeholder image is committed as a screenshot.
6. **Procedural vehicles are the default; external models the exception.** The existing `VehicleView` already builds a good clearcoat/glass car from primitives. CC0 imports are allowed only if they match the style and the <15k-triangle budget, and must be logged in `ASSETS.md` first.
7. **Density rises only on measured headroom.** Traffic/people density increases are gated on the phone protocol (p95 ≤ 20 ms on balanced), not on the plan's say-so. If the budget breaks, density and bloom are the first cuts.

## Phase 1 — Lighting & atmosphere (2026-11-17)

8. **Bloom skipped.** The stack has no EffectComposer; a bloom pass would add a render target + fullscreen pass against the 60 fps / <250-draw-call budget for a mostly-night payoff. ACES + per-preset exposure + vignette + grain already carry the grade.
9. **Time-of-day toggle in-game** (pause menu + HUD button + `T` key), cycling the existing presets live and persisting via the existing `settings.timeOfDay` save path. Lit-window / shop-sign emissive is now gated on the active preset (fixes the faint-noon glow); dusk fog warmed, night fog thinned so headlight beams read further.
10. **Zero new lights in Phase 1.** Night lighting is emissive-only on top of the existing 2 pooled headlight spots (taillights/headlamps raised via the NightLamps traversal). Cost is ~30 scalar emissive writes per frame.

## Phase 2 — Roads & environment (2026-11-17)

11. **Metro viaduct extension skipped.** The viaduct already spans NH-48 CP→Gurugram with pillars every 25 m; a second line has no alignment data and would be invented geography.
12. **No speed breakers on highways, no zebras on bridge decks.** Expressways (100–120 km/h) don't have breakers; NH-9 Akshardham + DND approaches are bridge decks where pedestrians cross on land.
13. **Low tier hides fine detail only** (manholes/wear/slabs/verge, chai stalls/auto stands/billboards, AC units/hoardings/wires). Structural items (zebras, breakers, curbs, signals, bus stops, signboards, building bodies, tanks) stay at every tier.

## Phase 3 — Vehicles (2026-11-17)

14. **One large-SUV body serves both Scorpio/Fortuner proportions** (brief allowed this); a second body would be near-duplicate parts for no visible gain at game distance.
15. **Damage is paint tint + roughness + one smoke puff, no dent geometry.** Dented panels would cost a second mesh set per kind for a detail visible only after a crash.
16. **Procedural throughout, no external models.** No CC0 vehicle asset was needed; nothing to log in `ASSETS.md` for this phase. Generic internal kind names only; real-car references live only in code comments.
17. **Bike rider reuses the existing HumanoidView driver figure** seated on the bike rather than a bespoke rider pose.

## Phase 4 — People & traffic (2026-11-17)

18. **Mixed roster is opt-in (`{ mixed: true }`), legacy roster stays the default.** Protects the phase-5-tested legacy behaviour; the Game wiring switches mixed on.
19. **Hard traffic cap of 14 is never raised.** Density scales by quality (low 8 / balanced 12 / high 14) and hold radius only; any rise needs measured headroom from the phone protocol.
20. **No Mixamo, no new InstancedMesh.** Mixamo's license was unverified and unnecessary — the Quaternius CC0 GLB's own 21 clips cover walk/idle/react/flee. Nothing Phase 4 added is static geometry, so no new instancing was warranted.
21. **CP-ring strollers never cross** (no zebra on the ring by design); MG Road strollers cross only at the segment-midpoint zebra on a clear gap. Pedestrian counts are construction-time only — changing quality live does not respawn strollers.

## Phase 5 — Game feel (2026-11-18)

24. **Music is synthesized, not a licensed track** — a deterministic WebAudio loop ships in-code (no binary, no download); a real CC0 track would need the user to upload it via github.com and was judged unnecessary.
25. **Analog speedo + compass ride the existing 10 Hz HUD cadence (transform/text only)** — no new per-frame DOM work.
26. **Touch targets were already ≥44 px, so only small enlargements (pedals, joystick)** — no redesign.

## Phase 6 — Optimization (2026-11-18)

27. **GLB lazy-load uses placeholder-swap, not deferred construction** — figures stand/walk as ~444-tri placeholders and upgrade in place when the rig lands, so the game is drivable during download and a failed load no longer kills boot.
28. **Vehicle-body merging was reported, not fixed** — only vehicles inside detail range draw detailed; the phone protocol arbitrates.
29. **Game.ts 120 Hz loop and StreetPeople per-frame allocations were found, not fixed (out of ownership)** — recorded in PERF_AFTER.md for a later phase.

## Phase 7 — QA & review (2026-11-18)

30. **No screenshot, FPS, draw-call or triangle number is claimed.** This VM has no headless browser (verified: no browser binary, no Playwright/Puppeteer), so `docs/graphics/after/README.md` holds the capture protocol and the phone QA checklist instead of images, and PERF_AFTER.md marks every live number as still unmeasured. A faked render would be worse than a missing one.
31. **Vehicle detail distance follows the effective tier, not the manual tier.** Phase 7 found `Game.updateViews` reading `resolvedQuality(settings)` while `applySettings` applied the AutoQuality step-down — a stepped-down tier still drew detailed bodies to the higher tier's distance. Fixed with the same `autoQualityTier ?? resolvedQuality(settings)` expression `applySettings` uses; AutoQuality stays transient (never saved).
32. **Menu/settings transitions are tested at the state level in node, not by driving the DOM.** `GameUI` needs a DOM and `Game` needs DOM + WebGL, so `tests/phase7-qa.test.ts` replays the pause-menu tap sequence through the same pure functions the handlers call (`nextQuality`, `nextTimeOfDayPreset`, `resolvedQuality`) and the save they write through — the DOM half is verified by `tsc --noEmit` plus the phone checklist, and is labelled as such rather than pretended-tested.
33. **The two `console.error` sites are legitimate, not noise.** Both live in `src/main.ts` catch paths (character-load failure, startup failure) and fire at most once per boot; there are no `console.warn`/`console.log` calls anywhere in `src/`, and no per-frame logging path exists.
34. **Evening and dusk share the half-sun HUD glyph.** Both are low-sun presets and the pause-menu labels differ, so this is a recorded cosmetic, not a fix — changing it needs a design call, not a QA one.
35. **`TrafficSystem.indicatorFor().lit` is dead data.** The view blinks indicators internally at ~1.6 Hz in `VehicleView.update`; Game passes only the side, so the 1 Hz `lit` value nothing reads is redundant. Left as-is (removing it is a cleanup, not a fix); left/right indicators still need a live-screen check.

## Next-10 #3 — Hot-loop GC churn (2026-11-18)

36. **The named sites are gone; the fix is allocation-only, no behavior change.** `Game.ts` no longer re-spreads the car list on every `car` access (roster is fixed at construction — one `cars` field), the step loop reuses two scratch arrays + one pedestrian Solid instead of 2–3 fresh arrays per step, `StreetPeople`/`LocalPopulation` evaluate avoidance angles in an explicit loop over a shared offset table with one car-collider build per frame (was 7 arrays + 7 motion objects + 7 collider arrays per moving person), and `VehicleController.collider` / `InputController.foot()` / `drive()` return cached objects refreshed in place (verified: no caller mutates or retains any of them; the collider cache is test-covered). Same first-clear-angle selection, same obstacle sets, same 120 Hz fixed-step semantics.
37. **CollisionWorld internals deliberately left unfixed.** `query()` (Set + spread), `isClear()` (spread + per-solid `localToWorld`), `moveCircle()`/`moveBox()` (result + per-sub-step temp points) still allocate on every call, as do the `position = {x, z}` reassignments in `VehicleController`/`PlayerController.update`. Removing those means rewriting the shared collision core and the position-identity contract (e.g. `moveCircle` must return a fresh Point today because callers store it as `p.position`) — a dedicated pass with its own tests, not a safe hoist. Residual estimate: each `moveCircle` still allocates ~1 result + 2 temps per sub-step plus the `isClear` spreads; that is now the dominant hot-loop churn and the next target.
38. **Conditional/rare allocations left as-is.** `TrafficSystem` junction-reservation candidate sort (only near outer junctions, only until a lease is taken), recycle-branch `lanes.filter`, `StreetPeople`/`LocalPopulation.leaveSeat` exits, `Game` seated-standing exits, `FrameMetrics.percentiles` (10 Hz), and the `localToWorld` in `InteractionSystem.door` (only while a transition is active) all allocate only on transitions or at 10 Hz — not in the per-step/per-frame hot path.

## Phase 1 — Open world foundation (2026-12-03, branch `open-world`)

39. **The clock replaces the preset toggle; presets become anchor times.** Morning 10:00, evening 17:30, dusk 19:15, night 22:00; T jumps to the next anchor and the clock keeps running from there (1 game-min per 2 real seconds, a full day = 48 real minutes). `timeOfDay` stays in the save as the preset anchor; `clockMinutes` is authoritative and falls back to the anchor on bad data.
40. **Density only ever moves down from the quality base.** Traffic target = quality base (8/12/14) × district factor × hour factor, floored at 4, capped at 14. Surplus cars hold in place as parked cars (never despawned); police are exempt from the hold. Pedestrian counts are construction-time only, as before.
41. **No red-light offense in v1.** The 15 junction signals are static visuals (highway green, main-road red, permanently — no cycle state), so a red-light offense would fire at every main-road junction. It stays out until a cycling signal state exists.
42. **Wanted v1 is driving offenses only, with per-kind cooldowns.** Hit pedestrian +2, hit car +1, sustained speeding (20+ km/h over the limit for 2 s) +1. Decay only while hidden (no pursuer within 60 m) and slow; busted needs a pursuer within 4.5 m of a slow player for 3 s. Police are the first N traffic cars, white paint + hazard flashers, pursuing off-lane; no new mesh or texture.
43. **The phone is a tabbed shell over the existing DelhiOS.** Missions / Contacts / Map / Wanted; the map reuses the existing DelhiNav overview, contacts are placeholders for people the game already knows (Kabir, Asha), missions list live framework state. The game already paused while the phone was open (frame loop early-return) — that behaviour is kept, not reimplemented.
44. **On-foot enter/exit was already complete.** PlayerController walk/run, InteractionSystem door-side entry, CameraRig on-foot follow and the driving↔walking HUD switch all predate this phase; Phase 1 verified them with a drive → exit → walk 30 m → re-enter test and changed nothing in them.

## Phase 1B — Real cars + real people (2026-12-03, branch `open-world`)

45. **Imported vehicle models are traffic-only.** Player fleet views are built with `allowImported: false`; only traffic views upgrade to an imported GLB shell. A welded import has no spinning wheels, no opening doors and no steering wheel, so it must never replace a hero car the player stares at.
46. **No model file is ever required.** Both manifests ship with every entry `enabled: false`; the loaders fetch the manifest once in the background, and a missing manifest, a disabled entry, a failed download or an over-budget model all resolve to the procedural body / Quaternius clip. Missing is the normal state, never an error.
47. **Triangle budgets enforced in code at load time:** hero cars <15k, bus/truck <25k, auto/bike <10k. An over-budget model is rejected with a console warning and the procedural body stays.
48. **The env map follows the time-of-day sky.** DaylightRig PMREMs the active preset's sky (zenith/horizon/ground + sun glow) into the one shared scene environment and regenerates it only when the preset actually changes — never per frame, never per vehicle. The old fixed morning gradient is gone.
49. **Vehicle PBR values live in one place (`VehicleEnvironment`).** Paint: metalness 0.1, roughness 0.3, clearcoat 1.0, clearcoatRoughness 0.08, envMapIntensity 1. Glass: metalness 0.85, roughness 0.05, envMapIntensity 1.5. Imported shells are normalised to envMapIntensity 1 by traversal.
50. **Three LOD tiers on the existing detail distances (40/90/160 m).** Near = detailed body, mid = the existing simplified `{ detailed: false }` body, far = the two-box proxy; mid band runs to 2x the detail distance. People LOD reuses the same distances and steps the mixer at half rate (mid) / quarter rate (far) with accumulated time — no capsule swap for far people yet; a frozen-pose far tier is still open.
51. **Mixamo supersedes DECISIONS.md #20.** Mixamo is Adobe's free service — free with an Adobe ID, no Creative Cloud needed, royalty-free for personal and commercial games — so Mixamo clips may override walk/run/idle. Retargeting is a bone-name map (Mixamo `mixamorig:Hips` → Quaternius `pelvis`, verified against the real GLB bone list); rotations are copied as-is and positions auto-detect cm vs m from the Hips height. Known limit: no rest-pose correction — if arms read wrong on the phone check, that is the fix, not a re-download. FBXLoader is dynamically imported so it stays out of the main bundle.
52. **Kenney Car Kit is the verified CC0 vehicle source** (kenney.nl/assets/car-kit, CC0, v3.1 ZIP). KayKit has no car pack and no specific Quaternius vehicle pack was verified — neither is listed as a car source. No verified free CC0 auto-rickshaw model exists: the auto stays procedural.
53. **Kenney GLBs need their colormap texture beside them** (the pack keeps colours in `Textures/colormap.png`) and their wheels are part of the shell (`wheelsIncluded`, default true) — imported traffic cars do not get spinning wheels. A wheel-less model flips `wheelsIncluded: false` in the manifest and the game attaches its procedural wheels; a backwards-facing model gets `yawOffset: 180`.

## Phase 2 — Mission framework + Delivery Boy chain (2026-12-03, branch `open-world`)

54. **Mission state persists in its own versioned key (`ncr-drive-missions-v1`), not in ProgressStore.** The money field (`cash`) already exists there, so no second currency and no save-schema version bump (bumping would have broken the version-3 save tests). Same storage, same pattern as Surprise's local bests. An interrupted active mission restores with remaining time, objective, damage and care.
55. **RegionalScenery October placements are filtered against the CURRENT road network (`clearToPlace`).** The branch's skyline tower stood on MG Road and corridor trees/lamps sat on parallel roads and a recovery pad under the current real-NCR network — 3 existing tests failed until the filter landed. Filtering happens at data-build time, so a dropped placement neither draws nor blocks (render and collision stay in agreement). Locked in by a test that re-checks every solid against every road envelope and pad.
56. **HUD Lottie animation system NOT ported.** `HudAnimationManager` + `AnimationRegistry` need the `@lottiefiles/dotlottie-web` npm package (a new dependency, against the zero-new-deps rule) and `public/animations/*.json` files that don't exist in the tree. The pure `HudStateAdapter` (cues + route direction) ported as-is with its test; the Lottie player is a later call, not a silent dep add.
57. **Goods-extra / Surprise payoff integration NOT ported.** The branch's Neighborhood diverged from the current tree (`goodsExtra`, `acceptGoodsExtra`, replay + care-bonus `confirmGoods`, `CP_SHOWCASE` dialogue/choice StoryMission). Porting the branch tests would have meant merging two evolved Neighborhoods. The modules are in and tested (`CargoCare`, `Surprise`, `FinishCard`); wiring the extra-favour flow into goods jobs is a later goods pass, not Phase 2 scope.
58. **No bike exists in the fleet, so no mission gates on vehicle type.** `VEHICLE_SPECS` is Parvaaz / Raahi / Baaz — all cars. The bike → car progression is length and difficulty instead, and chain completion unlocks the Baaz as a flag + phone message. The garage that hands over keys is Phase 3.
59. **Wrecked = 3 hard impacts (a fresh collision at 36+ km/h in one run); busted fails only on the WantedSystem bust outcome.** The wanted level alone never fails a mission — you can be chased and still deliver. Stars: 1 for finishing, +1 inside the par time, +1 for cargo care ≥ 85. Payout = base + care bonus (₹0–100), paid exactly once per completion event.
60. **ShowcaseView / RegionalScenery cannot be constructed in node (canvas textures), same as VehicleView per #32.** Verified by `tsc` + the phone checklist; node tests cover their data (solids vs collision world, filter) instead.
61. **Foot objectives need no road route.** The DelhiNav walking graph covers Market Lane only; outside it `walkingRoute` falls back to `roadRoute`, which fails for off-road counters. The chain test instead checks clear approach ground within the objective radius of every foot target (the bakery and Halwai counters sit inside their shop solids, approachable from ~2 m).

22. **Push manifests must be explicit per-phase file lists.** The Phase 3 push used a three-dot `git diff A...HEAD` manifest, which resolves to the merge-base diff and pulled P4's then-uncommitted `TrafficSystem.ts`/`StreetPeople.ts` into the remote snapshot while their imports (`TrafficBehaviour.ts`, `PedestrianVariants.ts`) were not in the manifest — the remote preview build was broken until a corrective push restored the missing files. Lesson: never derive a push manifest from a three-dot diff; list the phase's files explicitly.
23. **P2 module constructors take `THREE.Object3D`, not `THREE.Group`.** The workers typed the parent param as `Group`; `Game` passes `this.scene` (a `Scene`, not a `Group`), which failed `tsc` at integration. The modules only call `parent.add()`, so `Object3D` is the correct type. Fixed by the coordinator at integration, amended into the Phase 2 commit.
