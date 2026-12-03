/**
 * Phase 2 — Chain 1, Act 1: Delivery Boy (8 missions).
 *
 * The tutorial in disguise: each mission teaches one district or skill,
 * in the order a new driver would actually learn the city. All pickup /
 * dropoff points were verified against the real road graph (`roadRoute`
 * returns a route for every driving leg; foot legs use `walkingRoute`).
 * Drive targets sit on or within a few metres of a lane; counters and
 * shopfronts are finished on foot, like the story missions.
 *
 * Timer fairness (measured road lengths, not guesses):
 * - limits assume ~9 m/s average (32 km/h with traffic and stops);
 * - par times assume ~13–20 m/s (brisk highway driving) — 3 stars take
 *   real driving, 1 star takes just finishing.
 * Route lengths: M1 336 m · M2 4,189 m · M3 ~370 m on foot · M4 3,241 m ·
 * M5 7,232 m · M6 4,688 m · M7 1,273 + 1,724 m · M8 3,279 + 5,721 + 1,585 m.
 *
 * Vehicles: the fleet has no bike (Parvaaz / Raahi / Baaz are all cars),
 * so no mission gates on a vehicle type in Phase 2 — the progression is
 * length and difficulty, and the chain completion unlocks the first owned
 * car (the Baaz). The garage itself is Phase 3.
 */

import type { MissionDef } from './MissionFramework';

export const DELIVERY_BOY_CHAIN = 'delivery-boy';

/** The car the chain unlocks (flag + phone message in Phase 2; the
 * garage that hands over the keys is Phase 3). */
export const FIRST_CAR_NAME = 'Baaz';

export const DELIVERY_BOY_MISSIONS: readonly MissionDef[] = [
  {
    id: 'db-01-lunch-rush',
    chain: DELIVERY_BOY_CHAIN,
    order: 0,
    title: 'First Order — CP Lunch Rush',
    giver: 'Kabir',
    briefing: 'Kabir: First order, easy one. Walk into Neem Chai on Market Lane, pick up the lunch tiffins, then drive them to the east arcade. Stop in the gold marker and wait a beat. 5 minutes on the clock. 3 hard crashes wreck the run — no payout.',
    failText: 'Kabir: The tiffins went cold. The customer cancelled — no payout. Retry it in DelhiOS.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the tiffins at Neem Chai', target: { x: -164, z: -14 }, mode: 'foot', radius: 3.5 },
      { id: 'deliver', kind: 'deliver', title: 'Deliver to the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 300,
    parSeconds: 180,
    baseReward: 300,
  },
  {
    id: 'db-02-noida-parcel',
    chain: DELIVERY_BOY_CHAIN,
    order: 1,
    title: 'Parcel to Noida',
    giver: 'Kabir',
    briefing: 'Kabir: A parcel for Sector 18, Noida. Pick it up at the east arcade, then take the highway east — Yamuna Expressway side, follow DelhiNav. 4.2 km, 8 minutes. Keep it smooth: no hard crashes, and mind the speed limit or the cops will notice.',
    failText: 'Kabir: The parcel is late — the customer took their business elsewhere. No payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the parcel at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'deliver', kind: 'deliver', title: 'Deliver to Noida · Sector 18', target: { x: 1700, z: 960 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 480,
    parSeconds: 300,
    baseReward: 600,
  },
  {
    id: 'db-03-old-delhi',
    chain: DELIVERY_BOY_CHAIN,
    order: 2,
    title: 'Old Delhi Shortcuts',
    giver: 'Asha',
    briefing: 'Asha: Three regulars on Market Lane want their orders, and the lanes are too tight to drive. Park the car, do it on foot — Neem Chai, then Gali Baithak, then Nimbu Corner, and finish at the cold store. Shortcuts beat speed here. 7 minutes.',
    failText: 'Asha: The regulars waited too long — they went to the next stall. No payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the orders at Neem Chai', target: { x: -164, z: -14 }, mode: 'foot', radius: 3.5 },
      { id: 'drop-1', kind: 'deliver', title: 'Drop 1 · Gali Baithak', target: { x: -190, z: -14 }, mode: 'foot', radius: 3.5 },
      { id: 'drop-2', kind: 'deliver', title: 'Drop 2 · Nimbu Corner', target: { x: -218, z: -14 }, mode: 'foot', radius: 3.5 },
      { id: 'drop-3', kind: 'deliver', title: 'Drop 3 · Delhi Cold Store', target: { x: -342, z: 4 }, mode: 'foot', radius: 3.5 },
    ],
    timeLimitSeconds: 420,
    parSeconds: 300,
    baseReward: 450,
  },
  {
    id: 'db-04-medicine-run',
    chain: DELIVERY_BOY_CHAIN,
    order: 3,
    title: 'Late-Night Medicine Run',
    giver: 'Salim',
    briefing: 'Salim: My cold store keeps the clinic’s medicine chilled — and the clinic at IFFCO Chowk just called, they’re out. It’s 10 PM, the roads are empty and your headlights are on. Pick up at the cold store, drive NH-48 to IFFCO Chowk. 3.2 km, 7 minutes. Don’t rush the dark.',
    failText: 'Salim: The clinic found another courier for the night. No payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the medicine at the cold store', target: { x: -342, z: 4 }, mode: 'drive', radius: 5 },
      { id: 'deliver', kind: 'deliver', title: 'Deliver to Gurugram · IFFCO Chowk', target: { x: -1950, z: 2010 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 420,
    parSeconds: 270,
    baseReward: 700,
    startClockMinutes: 22 * 60,
  },
  {
    id: 'db-05-fragile-cake',
    chain: DELIVERY_BOY_CHAIN,
    order: 4,
    title: 'Fragile: Cake to Garden Stop',
    giver: 'Asha',
    briefing: 'Asha: A celebration cake from Crumb & Co. in Noida, riding to Halwai Corner at Garden Stop — 7.2 km with a cake on board. Drive to the bakery, carry the box out on foot, then glide to the Outer Ring Road lay-by and hand it over on foot. Gentle brakes, wide slow corners: care over 85 keeps the icing perfect and the stars full. 13 minutes.',
    failText: 'Asha: The cake arrived a mess — or not at all. The celebration went ahead without it. No payout.',
    objectives: [
      { id: 'drive-pickup', kind: 'reach', title: 'Drive to Crumb & Co., Noida', target: { x: 2050, z: 1130 }, mode: 'drive', radius: 5 },
      { id: 'pickup', kind: 'pickup', title: 'Pick up the cake on foot', target: { x: 2050, z: 1174 }, mode: 'foot', radius: 3.5 },
      { id: 'drive-drop', kind: 'reach', title: 'Drive to the Garden Stop lay-by', target: { x: -1300, z: 1150 }, mode: 'drive', radius: 5 },
      { id: 'deliver', kind: 'deliver', title: 'Hand over at Halwai Corner', target: { x: -1391.3, z: 1213.2 }, mode: 'foot', radius: 3.5 },
    ],
    timeLimitSeconds: 780,
    parSeconds: 540,
    baseReward: 800,
    fragile: true,
  },
  {
    id: 'db-06-vip-dnd',
    chain: DELIVERY_BOY_CHAIN,
    order: 5,
    title: 'VIP Drop — DND Speed Run',
    giver: 'Meera',
    briefing: 'Meera: A VIP guest is landing at the Sector Gardens farmhouse and the car is late. East arcade to Noida Gardens, 4.7 km on the DND — 6 minutes, hard deadline, no excuses. Fast, clean, and don’t let the cops see you rushing.',
    failText: 'Meera: The VIP took another car. A hard deadline is a hard deadline — no payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the VIP at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'deliver', kind: 'deliver', title: 'Drop the VIP at Sector Gardens', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 360,
    parSeconds: 240,
    baseReward: 900,
  },
  {
    id: 'db-07-rush-hour',
    chain: DELIVERY_BOY_CHAIN,
    order: 6,
    title: 'Rush-Hour Parcels',
    giver: 'Kabir',
    briefing: 'Kabir: Evening rush, three drops, one run. East arcade pickup, then the Garden Stop lay-by on NH-48 — walk the parcel into the stop — then IFFCO Chowk before the offices empty. Traffic is the boss here, not the clock. 10 minutes.',
    failText: 'Kabir: Rush hour ate the run — the parcels went back to the depot. No payout.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the parcels at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'drop-1', kind: 'deliver', title: 'Drop 1 · Garden Stop lay-by', target: { x: -900, z: 700 }, mode: 'drive', radius: 5 },
      { id: 'drop-1-foot', kind: 'deliver', title: 'Walk the parcel into Garden Stop', target: { x: -912, z: 812 }, mode: 'foot', radius: 3.5 },
      { id: 'drop-2', kind: 'deliver', title: 'Drop 2 · IFFCO Chowk', target: { x: -1950, z: 2010 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 600,
    parSeconds: 420,
    baseReward: 850,
  },
  {
    id: 'db-08-first-car',
    chain: DELIVERY_BOY_CHAIN,
    order: 7,
    title: 'The Big One — First Car Run',
    giver: 'Kabir',
    briefing: 'Kabir: Last one, and it’s the whole city. East arcade to MG Road in Gurugram, then across to Sector Gardens in Noida, then back to Sector 18 — 10.6 km, three drops, 20 minutes. Finish this and the Baaz is yours. That’s not a promise, that’s the deal.',
    failText: 'Kabir: The big run fell apart — the Baaz stays parked. Retry it in DelhiOS.',
    objectives: [
      { id: 'pickup', kind: 'pickup', title: 'Pick up the load at the east arcade', target: { x: 92, z: 0 }, mode: 'drive', radius: 5 },
      { id: 'drop-1', kind: 'deliver', title: 'Drop 1 · Gurugram MG Road', target: { x: -1800, z: 2190 }, mode: 'drive', radius: 5 },
      { id: 'drop-2', kind: 'deliver', title: 'Drop 2 · Noida Sector Gardens', target: { x: 2200, z: 1210 }, mode: 'drive', radius: 5 },
      { id: 'drop-3', kind: 'deliver', title: 'Drop 3 · Noida Sector 18', target: { x: 1700, z: 960 }, mode: 'drive', radius: 5 },
    ],
    timeLimitSeconds: 1200,
    parSeconds: 840,
    baseReward: 1500,
  },
];
