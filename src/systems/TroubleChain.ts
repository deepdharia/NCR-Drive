/**
 * Phase 5 — Chain 5, Act 3 finale: Trouble (5 missions).
 *
 * The wanted system becomes the story. A delivery goes wrong, a rival
 * gang, police chases across the highway, lay low in Old Delhi, one
 * final run to settle it. The chain closes Act 3 — and the story.
 *
 * How each part is built — no new systems, the existing ones do the work:
 * - The cops: the WantedSystem already raises heat for speeding and
 *   collisions. tr-03 and tr-05 run under a heat floor (see
 *   TroubleChase.heatFloorForMission + WantedSystem.setHeatFloor): the
 *   level cannot decay below 2 on the chase / 3 on the finale, so
 *   hiding does not end those runs — outrunning does. The floor is set
 *   by the Game on accept and cleared on completion, failure or
 *   recovery; it never changes v1 behaviour while it is 0.
 * - The roadblock: tr-05 crosses the DND flyway bottleneck (the same
 *   1125,1175 point the Shaadi jammed on) and the Roadblock fires once
 *   there — a warning + the back route via Crumb & Co., not a fail
 *   state. The wanted level alone never fails a mission; only a bust
 *   does (framework rule).
 * - Laying low: tr-04 carries NO floor, so the heat the chase built
 *   actually decays while you hide at Neem Chai. The breather works
 *   because the floor is off, not because of a new mechanic.
 *
 * Timer fairness (measured road lengths, same rule as Phases 2/4 —
 * limits assume ~9 m/s average, pars ~13 m/s, chain-continuous starts
 * from the CP east arcade hub):
 * - tr-01: CP→Sector 18 4,189 m. Limit 540 s, par 360 s.
 * - tr-02: Sector 18→MG Road 4,216 m + MG Road→Garden Stop 2,009 m =
 *   6,225 m + a short walk to face Vicky. Limit 780 s, par 540 s.
 * - tr-03: Garden Stop→IFFCO 1,724 m + IFFCO→Garden Stop 2,215 m =
 *   3,939 m. Limit 540 s, par 360 s.
 * - tr-04: Garden Stop→Market Lane 1,704 m + ~8 m on foot to Neem
 *   Chai. Limit 300 s, par 180 s (a breather, not a sprint).
 * - tr-05: Market Lane→DND jam 2,852 m + jam→Crumb & Co. 1,319 m +
 *   Crumb & Co.→farmhouse 1,892 m + farmhouse→MG Road 4,778 m =
 *   10,841 m. Limit 1,320 s, par 900 s.
 */

import type { MissionDef } from './MissionFramework';

export const TROUBLE_CHAIN = 'trouble';

/** The DND roadblock — the flyway midpoint the Shaadi jammed on. */
export const TROUBLE_ROADBLOCK_POINT = { x: 1125, z: 1175 };

export const TROUBLE_MISSIONS: readonly MissionDef[] = [
  {
    id: 'tr-01-the-wrong-parcel',
    chain: TROUBLE_CHAIN,
    order: 0,
    title: 'The Wrong Parcel',
    giver: 'Kabir',
    briefing: 'Kabir: A parcel for Sector 18, Noida — pick it up at the east arcade and drop it off. Easy money. But the addressee takes one look at the label and goes pale. Deliver it anyway — a job is a job. 9 minutes.',
    failText: 'Kabir: The parcel never made it to Sector 18. Whatever was in it, it is still your problem — no payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the parcel at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'deliver', kind: 'deliver', title: 'Deliver to Noida · Sector 18', target: { x: 1700, z: 960 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 540,
    parSeconds: 360,
    baseReward: 1000,
  },
  {
    id: 'tr-02-vickys-crew',
    chain: TROUBLE_CHAIN,
    order: 1,
    title: "Vicky's Crew",
    giver: 'Vicky',
    briefing: 'Vicky: That parcel was MINE, driver — and you delivered it to the wrong man. MG Road, my turf, 9 PM. Come on foot, no car between us, and we talk. Then drive — fast — before my crew changes its mind about talking. 13 minutes.',
    failText: 'Vicky: You never showed on MG Road. His crew is still looking for you — no payout.',
    objectives: [
      { id: 'drive-mg-road', kind: 'reach', title: 'Drive to MG Road · Vicky’s turf', target: { x: -1800, z: 2190 }, mode: 'drive', radius: 5 },
      { id: 'face-crew', kind: 'pickup', title: 'Face Vicky’s crew on foot', target: { x: -1800, z: 2190 }, mode: 'foot', radius: 3.5 },
      { id: 'escape', kind: 'deliver', title: 'Get out · Garden Stop lay-by', target: { x: -900, z: 700 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 780,
    parSeconds: 540,
    baseReward: 1200,
    startClockMinutes: 21 * 60,
  },
  {
    id: 'tr-03-highway-chase',
    chain: TROUBLE_CHAIN,
    order: 2,
    title: 'Highway Chase',
    giver: 'Kabir',
    briefing: 'Kabir: They are following you — Vicky’s boys AND the cops. NH-48, do not stop: Garden Stop to IFFCO Chowk and back, and lose them on the highway. The heat will not die down while they can see you — outrun them, then break away. 9 minutes.',
    failText: 'Kabir: The chase ended with you cornered, not clear. No payout.',
    objectives: [
      { id: 'out-iffco', kind: 'reach', title: 'Outrun them · IFFCO Chowk', target: { x: -1950, z: 2010 }, mode: 'drive', radius: 5 },
      { id: 'back-garden-stop', kind: 'deliver', title: 'Break away · Garden Stop lay-by', target: { x: -900, z: 700 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 540,
    parSeconds: 360,
    baseReward: 1500,
  },
  {
    id: 'tr-04-lay-low',
    chain: TROUBLE_CHAIN,
    order: 3,
    title: 'Lay Low in Old Delhi',
    giver: 'Asha',
    briefing: 'Asha: Everyone is looking for you, so stop being findable. Drive to Market Lane, park the car, and walk into Neem Chai on foot. Sit. Drink chai. Let the city forget your number plate. 5 minutes — the heat dies here, not on the highway.',
    failText: 'Asha: You never made it to Neem Chai. The city is still looking — no payout.',
    objectives: [
      { id: 'drive-market-lane', kind: 'reach', title: 'Drive to Market Lane', target: { x: -164, z: -6 }, mode: 'drive', radius: 5 },
      { id: 'hideout', kind: 'deliver', title: 'Hide out at Neem Chai, on foot', target: { x: -164, z: -14 }, mode: 'foot', radius: 3.5 },
    ],
    timeLimitSeconds: 300,
    parSeconds: 180,
    baseReward: 800,
  },
  {
    id: 'tr-05-one-last-run',
    chain: TROUBLE_CHAIN,
    order: 4,
    title: 'One Last Run',
    giver: 'Kabir',
    briefing: 'Kabir: One last run and this is over. The real parcel goes to the farmhouse in Sector Gardens — but the DND is roadblocked and the cops are out in force. Cross the flyway, cut to the back route by Crumb & Co., settle it at the farmhouse, then get out to MG Road before anyone closes in. 22 minutes. Drive like the story ends tonight — because it does.',
    failText: 'Kabir: The last run fell apart — the parcel, the cops, all of it. No payout.',
    objectives: [
      { id: 'roadblock', kind: 'reach', title: 'Cross the roadblock · DND Flyway', target: { x: 1125, z: 1175 }, mode: 'drive', radius: 5 },
      { id: 'back-route', kind: 'reach', title: 'Back route · Crumb & Co.', target: { x: 2050, z: 1130 }, mode: 'drive', radius: 5 },
      { id: 'settle', kind: 'deliver', title: 'Settle it · Sector Gardens farmhouse', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
      { id: 'getaway', kind: 'deliver', title: 'Getaway · MG Road hotel', target: { x: -1800, z: 2190 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1320,
    parSeconds: 900,
    baseReward: 2000,
    startClockMinutes: 22 * 60,
  },
];
