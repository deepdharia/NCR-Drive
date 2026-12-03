/**
 * Phase 4 — Chain 2, Act 2: Beer Run (2 missions).
 *
 * Deep's idea, kept exactly as specified in the plan (§4 Chain 2): 9 PM,
 * the friends call — the party has no beer. The theka closes at 10.
 * Grab the crates, beat the clock, cops on the route, and don't crash.
 *
 * How each part is built — no new systems, the existing ones do the work:
 * - The clock: br-01 starts at 21:00 (startClockMinutes), br-02 at 21:30.
 * - The cops: the WantedSystem already raises heat for speeding (+1 per
 *   sustained 20+ km/h over the limit) and collisions (+1 hit car, +2 hit
 *   pedestrian). The tight timers push the player to speed, so heat rises
 *   on this run exactly when the player rushes. The wanted level alone
 *   never fails the mission — only a bust does (framework rule).
 * - The bottles: the framework's care already drops 9 points per impact
 *   and wrecks the run on 3 hard impacts; BeerCrates (same impacts, same
 *   step) counts the bottles — 2 broken per hard impact, 1 per soft
 *   knock, 12 in the crate. Lose the care star and you lose bottles;
 *   break bottles and the care star goes with them. One mechanic, two
 *   readings — they can never disagree.
 *
 * ⚠️ Rating flag (decided in the plan, not re-decided here): a mission
 * built around buying alcohol pushes the Play Store content rating to
 * Mature/16+. The mission is built as specified; the rating call is
 * Deep's.
 *
 * Timer fairness (measured road lengths, same rule as Phase 2):
 * - br-01: CP→Garden Stop lay-by 1,273 m (accepting from the hub),
 *   ~113 m on foot to the theka counter, return 4,476 m; from the
 *   farmhouse the legs are 3,543 m out + 4,476 m back = 8,019 m.
 *   Limit 1,020 s (the walk eats ~80 s), par 660 s.
 * - br-02: farmhouse→Delhi Cold Store 4,012 m, ice on foot at the
 *   counter, return 5,037 m = 9,049 m driving. Limit 1,080 s, par 720 s.
 */

import type { MissionDef } from './MissionFramework';

export const BEER_RUN_CHAIN = 'beer-run';

export const BEER_RUN_MISSIONS: readonly MissionDef[] = [
  {
    id: 'br-01-the-theka-run',
    chain: BEER_RUN_CHAIN,
    order: 0,
    title: 'The Theka Run',
    giver: 'Rohan',
    briefing: 'Rohan: 9 PM, the party has NO beer. The theka by Garden Stop closes at 10 — drive there, carry the crates out on foot, and get back to the farmhouse. Beat the clock, mind the cops — they are out tonight and speeding draws heat — and drive it like glass: hard knocks break bottles, broken bottles cost stars. 17 minutes.',
    failText: 'Rohan: The theka shut before you got back. Warm cola it is — no payout.',
    objectives: [
      { id: 'drive-theka', kind: 'reach', title: 'Drive to the theka · Garden Stop', target: { x: -900, z: 700 }, mode: 'drive', radius: 5 },
      { id: 'pickup-crates', kind: 'pickup', title: 'Pick up the crates on foot', target: { x: -912, z: 812 }, mode: 'foot', radius: 3.5 },
      { id: 'back-farmhouse', kind: 'deliver', title: 'Back to the farmhouse — crates intact', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1020,
    parSeconds: 660,
    baseReward: 1200,
    fragile: true,
    startClockMinutes: 21 * 60,
  },
  {
    id: 'br-02-ice-before-it-melts',
    chain: BEER_RUN_CHAIN,
    order: 1,
    title: 'Ice Before It Melts',
    giver: 'Arjun',
    briefing: 'Arjun: Beer’s here, ice isn’t. Salim’s cold store on Market Lane has the ice — drive there, grab it on foot, and get back before it melts. It is past 9:30 and the cops are still out: speed and they will notice, crawl and the ice won’t make it. 18 minutes.',
    failText: 'Arjun: The ice came back as water. The party drank warm beer — no payout.',
    objectives: [
      { id: 'drive-cold-store', kind: 'reach', title: 'Drive to Delhi Cold Store', target: { x: -342, z: 4 }, mode: 'drive', radius: 5 },
      { id: 'pickup-ice', kind: 'pickup', title: 'Pick up the ice on foot', target: { x: -342, z: 4 }, mode: 'foot', radius: 3.5 },
      { id: 'back-farmhouse', kind: 'deliver', title: 'Back to the farmhouse', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1080,
    parSeconds: 720,
    baseReward: 1000,
    startClockMinutes: 21 * 60 + 30,
  },
];
