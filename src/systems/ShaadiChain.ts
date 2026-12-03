/**
 * Phase 4 — Chain 4, Act 2 finale: The Shaadi (5 stages, the set-piece).
 *
 * Ayaan is getting married on Saturday and you are driving the baraat.
 * The chain is the Act 2 finale: pick up the groom, drive the baraat,
 * hit the jam on the DND, find the back route, reach the venue on time,
 * then the getaway drive. This is the mission people clip and share —
 * it has to feel big, not just be long.
 *
 * The crowd: sh-02 runs with the baraat crowd (see BaraatCrowd +
 * StreetPeople.spawnBaraat) — up to 24 dancers reusing the 8 existing
 * pedestrian variants, flanking the car as it processes around CP.
 * The procession is deliberately short (413 m around the Inner Circle)
 * so the crowd can actually keep up: dancers walk at 2.6 m/s and the
 * pace warning fires over 12 km/h. A cross-city procession at walking
 * pace would take 30+ minutes and strand the dancers — the long drive
 * is sh-03/sh-04 instead, where the jam and the clock do the work.
 *
 * The pace rule, stated honestly: the framework awards the time star
 * for finishing inside par, so a driver who floors it still earns it.
 * Speed is governed by what the player can see — the pace warning toast
 * and the dancers falling behind — not by a fail state. The playtest
 * judges whether that feels right.
 *
 * Timer fairness (measured road lengths, same rule as Phase 2):
 * - sh-01: CP→MG Road 3,279 m + return 3,274 m = 6,553 m.
 *   Limit 780 s, par 540 s.
 * - sh-02: east arcade→south market 158 m + →north arcade 255 m =
 *   413 m, procession pace. Limit 600 s, par 420 s (generous by
 *   design — the crowd sets the pace, not the clock).
 * - sh-03: north arcade→DND jam 2,731 m + back route to Crumb & Co.
 *   1,319 m = 4,050 m. Limit 540 s, par 360 s.
 * - sh-04: Crumb & Co.→farmhouse venue 1,892 m + ~44 m on foot to
 *   the mandap. Limit 420 s, par 300 s.
 * - sh-05: farmhouse→MG Road hotel 4,778 m. Limit 600 s, par 360 s.
 *
 * Jam point: the DND Flyway midpoint between Sarai Kale Khan
 * (950, 1250) and Outer SE (1300, 1100) — (1125, 1175), on the road
 * graph (CP→jam routes at 2,763 m). The back route runs via the
 * Yamuna Expressway side (Crumb & Co., 2050, 1130).
 */

import type { MissionDef } from './MissionFramework';

export const SHAADI_CHAIN = 'shaadi';

/** The DND traffic jam — DND Flyway midpoint, Sarai Kale Khan → Outer SE. */
export const SHAADI_JAM_POINT = { x: 1125, z: 1175 };

export const SHAADI_MISSIONS: readonly MissionDef[] = [
  {
    id: 'sh-01-pick-up-the-groom',
    chain: SHAADI_CHAIN,
    order: 0,
    title: 'Pick Up the Groom',
    giver: 'Ayaan',
    briefing: 'Ayaan: It is my wedding day and you are my driver. Pick me up at MG Road in Gurugram, then bring me to the baraat assembly at the CP east arcade. 13 minutes — the groom cannot be late to his own baraat.',
    failText: 'Ayaan: The groom arrived in a cab. A cab. No payout.',
    objectives: [
      { id: 'pickup-groom', kind: 'pickup', title: 'Pick up Ayaan · MG Road', target: { x: -1800, z: 2190 }, mode: 'drive', radius: 5 },
      { id: 'assembly', kind: 'deliver', title: 'Baraat assembly · CP east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 780,
    parSeconds: 540,
    baseReward: 1200,
    startClockMinutes: 17 * 60,
  },
  {
    id: 'sh-02-baraat',
    chain: SHAADI_CHAIN,
    order: 1,
    title: 'The Baraat',
    giver: 'Ayaan',
    briefing: 'Ayaan: The baraat is moving! Drive the procession around the Inner Circle — east arcade to the south market, then to the north arcade. SLOW: the dancers walk beside you, the music is loud, and nobody is in a hurry except the clock. Keep it under 12 km/h or you leave your own baraat behind. 10 minutes.',
    failText: 'Ayaan: The baraat scattered — dancers everywhere, groom nowhere. No payout.',
    objectives: [
      { id: 'procession-south', kind: 'reach', title: 'Procession · south market', target: { x: 46, z: 79.67 }, mode: 'drive', radius: 5 },
      { id: 'procession-north', kind: 'reach', title: 'Procession · north arcade', target: { x: -46, z: -79.67 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 600,
    parSeconds: 420,
    baseReward: 1500,
    startClockMinutes: 18 * 60,
  },
  {
    id: 'sh-03-dnd-jam',
    chain: SHAADI_CHAIN,
    order: 2,
    title: 'Traffic Jam on the DND',
    giver: 'Ayaan',
    briefing: 'Ayaan: The DND is jammed solid — wedding traffic, of course. Do NOT sit in it: cut across to the back route by the Yamuna Expressway, past Crumb & Co. The venue will not wait. 9 minutes.',
    failText: 'Ayaan: The baraat is still on the DND. The venue started without us — no payout.',
    objectives: [
      { id: 'jam', kind: 'reach', title: 'Reach the jam · DND Flyway', target: { x: 1125, z: 1175 }, mode: 'drive', radius: 5 },
      { id: 'back-route', kind: 'reach', title: 'Back route · Crumb & Co.', target: { x: 2050, z: 1130 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 540,
    parSeconds: 360,
    baseReward: 1300,
  },
  {
    id: 'sh-04-venue-on-time',
    chain: SHAADI_CHAIN,
    order: 3,
    title: 'Reach the Venue on Time',
    giver: 'Ayaan',
    briefing: 'Ayaan: The farmhouse is right there — Sector Gardens, ten minutes away if the roads behave. Drive in, park, and walk me to the mandap on foot. The pandit is already looking at his watch. 7 minutes.',
    failText: 'Ayaan: We missed the muhurat. The pandit has seen things. No payout.',
    objectives: [
      { id: 'venue', kind: 'reach', title: 'Drive to the venue · Sector Gardens', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
      { id: 'mandap', kind: 'deliver', title: 'Walk Ayaan to the mandap', target: { x: 2200, z: 1254 }, mode: 'foot', radius: 3.5 },
    ],
    timeLimitSeconds: 420,
    parSeconds: 300,
    baseReward: 1500,
  },
  {
    id: 'sh-05-getaway-drive',
    chain: SHAADI_CHAIN,
    order: 4,
    title: 'The Getaway Drive',
    giver: 'Ayaan',
    briefing: 'Ayaan: Married! Now get us out of here — the farmhouse to the hotel on MG Road, 10 PM, just married, just us. Drive it like the end of a film: fast where the road is empty, gentle where it matters. 10 minutes.',
    failText: 'Ayaan: The getaway became a traffic jam with flowers on it. No payout.',
    objectives: [
      { id: 'getaway', kind: 'deliver', title: 'Getaway · farmhouse to MG Road hotel', target: { x: -1800, z: 2190 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 600,
    parSeconds: 360,
    baseReward: 1800,
    startClockMinutes: 22 * 60,
  },
];
