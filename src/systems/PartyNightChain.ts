/**
 * Phase 4 — Chain 3, Act 2: Party Night (3 missions).
 *
 * The crew, the car, the farmhouse. Rohan (CP), Arjun (Gurugram) and
 * Sameer (Noida) all call on the same evening — the party is at the
 * Sector Gardens farmhouse and you are the driver. The call-outs come
 * through the existing phone flow: the friends are contacts in DelhiOS
 * (see PhoneState.PHONE_CONTACTS) and each briefing is their call.
 *
 * Timer fairness (measured road lengths, same rule as Phase 2 — limits
 * assume ~9 m/s average, pars ~13 m/s):
 * - pn-01: CP→IFFCO 2,989 m + IFFCO→Sector 18 5,627 m + Sector 18→
 *   farmhouse 1,533 m = 10,149 m. Limit 1,200 s, par 780 s.
 * - pn-02: farmhouse→Garden Stop lay-by 7,427 m, ~111 m on foot to
 *   Halwai Corner, farmhouse return 4,972 m = 12,399 m driving.
 *   Limit 1,500 s (the walk eats ~80 s), par 960 s.
 * - pn-03: farmhouse→Sector 18 1,585 m + →IFFCO 4,127 m + →CP
 *   3,480 m = 9,192 m. Limit 1,200 s, par 780 s.
 *
 * "Keep the car clean" is the chain's care theme: pn-03 is fragile
 * (sleeping friends — gentle brakes, wide slow corners), and every
 * mission scores care the same way Delivery Boy does (≥85 keeps the
 * care star). The chain completes into the Beer Run — the party is
 * where the 9 PM call comes from.
 */

import type { MissionDef } from './MissionFramework';

export const PARTY_NIGHT_CHAIN = 'party-night';

export const PARTY_NIGHT_MISSIONS: readonly MissionDef[] = [
  {
    id: 'pn-01-pick-up-the-crew',
    chain: PARTY_NIGHT_CHAIN,
    order: 0,
    title: 'Pick Up the Crew',
    giver: 'Rohan',
    briefing: 'Rohan: Party tonight, farmhouse in Sector Gardens, and you are driving. Pick me up at the east arcade, then Arjun at IFFCO Chowk, then Sameer in Sector 18 — three corners of the city, one car. Get us all to the farmhouse before midnight. 20 minutes on the clock.',
    failText: 'Rohan: The crew gave up waiting and took cabs. The party started without its driver — no payout.',
    objectives: [
      { id: 'pickup-rohan', kind: 'pickup', title: 'Pick up Rohan at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'pickup-arjun', kind: 'pickup', title: 'Pick up Arjun at IFFCO Chowk', target: { x: -1950, z: 2010 }, mode: 'drive', radius: 5 },
      { id: 'pickup-sameer', kind: 'pickup', title: 'Pick up Sameer in Sector 18', target: { x: 1700, z: 960 }, mode: 'drive', radius: 5 },
      { id: 'farmhouse', kind: 'deliver', title: 'Reach the farmhouse · Sector Gardens', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1200,
    parSeconds: 780,
    baseReward: 1000,
    startClockMinutes: 19 * 60,
  },
  {
    id: 'pn-02-midnight-snack-run',
    chain: PARTY_NIGHT_CHAIN,
    order: 1,
    title: 'The Midnight Snack Run',
    giver: 'Sameer',
    briefing: 'Sameer: The party is starving and the snacks are gone. Halwai Corner at Garden Stop does late-night jalebis — drive to the lay-by, walk them over on foot, and bring the boxes back to the farmhouse. 25 minutes, and keep it smooth — the boxes are open.',
    failText: 'Sameer: The jalebis went to someone else’s party. No payout.',
    objectives: [
      { id: 'drive-halwai', kind: 'reach', title: 'Drive to the Garden Stop lay-by', target: { x: -1300, z: 1150 }, mode: 'drive', radius: 5 },
      { id: 'pickup-snacks', kind: 'pickup', title: 'Pick up the snacks at Halwai Corner', target: { x: -1391.3, z: 1213.2 }, mode: 'foot', radius: 3.5 },
      { id: 'back-farmhouse', kind: 'deliver', title: 'Back to the farmhouse', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1500,
    parSeconds: 960,
    baseReward: 900,
  },
  {
    id: 'pn-03-after-party-drop',
    chain: PARTY_NIGHT_CHAIN,
    order: 2,
    title: 'After-Party Drop',
    giver: 'Arjun',
    briefing: 'Arjun: Party is done, everyone is asleep in the back seat. Drop Sameer in Sector 18, then me at IFFCO Chowk, then Rohan at CP — and drive like they are made of glass. Gentle brakes, wide slow corners: care over 85 keeps them asleep and the stars full. 20 minutes.',
    failText: 'Arjun: Someone woke up carsick and the drop turned into a scene. No payout.',
    objectives: [
      { id: 'drop-sameer', kind: 'deliver', title: 'Drop Sameer · Sector 18', target: { x: 1700, z: 960 }, mode: 'drive', radius: 5 },
      { id: 'drop-arjun', kind: 'deliver', title: 'Drop Arjun · IFFCO Chowk', target: { x: -1950, z: 2010 }, mode: 'drive', radius: 5 },
      { id: 'drop-rohan', kind: 'deliver', title: 'Drop Rohan · CP east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1200,
    parSeconds: 780,
    baseReward: 1100,
    fragile: true,
    startClockMinutes: 23 * 60,
  },
];
