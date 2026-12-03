import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MissionFramework } from '../src/systems/MissionFramework';
import type { MissionDef, MissionUpdateInput } from '../src/systems/MissionFramework';
import { DELIVERY_BOY_MISSIONS, DELIVERY_BOY_CHAIN } from '../src/systems/DeliveryBoyChain';
import { PARTY_NIGHT_MISSIONS, PARTY_NIGHT_CHAIN } from '../src/systems/PartyNightChain';
import { BEER_RUN_MISSIONS, BEER_RUN_CHAIN } from '../src/systems/BeerRunChain';
import { SHAADI_MISSIONS, SHAADI_CHAIN, SHAADI_JAM_POINT } from '../src/systems/ShaadiChain';
import {
  ACT2_CHAINS, ACT2_MISSIONS, ALL_MISSION_DEFS, ACT2_CHAIN_BONUS,
  chainLabel, missionChain, nextAct2Offered, act2LockReason, act2ChainAvailable,
} from '../src/systems/Act2Chains';
import type { ChainStatus } from '../src/systems/Act2Chains';
import { BeerCrates, BEER_CRATE_BOTTLES } from '../src/systems/BeerCrates';
import { planBaraatCrowd, baraatTooFast, BARAAT_CROWD_CAPS, BARAAT_PROCESSION_KMH, BARAAT_TOO_FAST_KMH } from '../src/systems/BaraatCrowd';
import { WantedSystem } from '../src/systems/WantedSystem';
import { roadRoute, routeLength } from '../src/systems/Navigation';
import { CollisionWorld } from '../src/core/CollisionWorld';
import { createDistrictLayout } from '../src/world/DistrictLayout';

const idle: MissionUpdateInput = { position: { x: 0, z: 0 }, driving: false, kmh: 0, speed: 0, steering: 0, acceleration: 0, impact: false, busted: false };
const at = (x: number, z: number, driving: boolean): MissionUpdateInput => ({ ...idle, position: { x, z }, driving, kmh: 0, speed: 0 });
function dwell(fw: MissionFramework, input: MissionUpdateInput, seconds = 2): string | null {
  let event: string | null = null;
  for (let t = 0; t < seconds; t += 0.5) event = fw.update(0.5, input) ?? event;
  return event;
}
function complete(fw: MissionFramework, def: MissionDef): void {
  assert.equal(fw.accept(def.id)?.id, def.id);
  for (const objective of def.objectives) {
    const event = dwell(fw, at(objective.target.x, objective.target.z, objective.mode === 'drive'));
    assert.ok(event === 'objective' || event === 'completed', `${def.id} ${objective.id} -> ${event}`);
  }
  assert.equal(fw.statusOf(def.id), 'completed');
}
function completeChain(fw: MissionFramework, defs: readonly MissionDef[]): void {
  for (const def of defs) complete(fw, def);
}

/** Stub ChainStatus for the gating tests: completed chains + next defs. */
function stubStatus(completed: string[]): ChainStatus {
  const done = new Set(completed);
  const all: Record<string, readonly MissionDef[]> = {
    [DELIVERY_BOY_CHAIN]: DELIVERY_BOY_MISSIONS,
    [PARTY_NIGHT_CHAIN]: PARTY_NIGHT_MISSIONS,
    [BEER_RUN_CHAIN]: BEER_RUN_MISSIONS,
    [SHAADI_CHAIN]: SHAADI_MISSIONS,
  };
  return {
    isChainComplete: (chain: string) => done.has(chain),
    nextOffered: (chain: string) => (done.has(chain) ? undefined : all[chain]?.[0]),
  };
}

// ── Chain definitions ────────────────────────────────────────────────────

test('act2: three chains, 10 missions, story order party → beer → shaadi', () => {
  assert.deepEqual([...ACT2_CHAINS], ['party-night', 'beer-run', 'shaadi']);
  assert.equal(PARTY_NIGHT_MISSIONS.length, 3);
  assert.equal(BEER_RUN_MISSIONS.length, 2);
  assert.equal(SHAADI_MISSIONS.length, 5);
  assert.equal(ACT2_MISSIONS.length, 10);
  assert.equal(ALL_MISSION_DEFS.length, 18, '8 delivery + 10 act 2');
  const ids = new Set<string>();
  for (const def of ALL_MISSION_DEFS) {
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`);
    ids.add(def.id);
    assert.ok(def.title.length > 0 && def.giver.length > 0);
    assert.ok(def.briefing.length > 50, `${def.id} briefing too short to be clear`);
    assert.ok(def.failText.length > 20, `${def.id} fail text too short`);
    assert.ok(def.objectives.length >= 1, `${def.id} needs at least one objective`);
    assert.ok(def.timeLimitSeconds > def.parSeconds, `${def.id}: limit must exceed par`);
    assert.ok(def.baseReward > 0);
  }
  for (const [defs, chain] of [[PARTY_NIGHT_MISSIONS, PARTY_NIGHT_CHAIN], [BEER_RUN_MISSIONS, BEER_RUN_CHAIN], [SHAADI_MISSIONS, SHAADI_CHAIN]] as const) {
    defs.forEach((def, i) => {
      assert.equal(def.chain, chain);
      assert.equal(def.order, i);
    });
  }
  assert.equal(ACT2_MISSIONS.filter(d => d.fragile).length, 2, 'exactly two fragile Act 2 missions (beer crates, sleeping friends)');
  assert.deepEqual(ACT2_MISSIONS.filter(d => d.fragile).map(d => d.id).sort(), ['br-01-the-theka-run', 'pn-03-after-party-drop']);
  assert.equal(PARTY_NIGHT_MISSIONS[0].startClockMinutes, 19 * 60, 'party pickups start 7 PM');
  assert.equal(BEER_RUN_MISSIONS[0].startClockMinutes, 21 * 60, 'the theka call comes at 9 PM');
  assert.equal(BEER_RUN_MISSIONS[1].startClockMinutes, 21 * 60 + 30);
  assert.equal(SHAADI_MISSIONS[0].startClockMinutes, 17 * 60, 'groom pickup 5 PM');
  assert.equal(SHAADI_MISSIONS[4].startClockMinutes, 22 * 60, 'getaway at 10 PM');
  assert.equal(missionChain('br-01-the-theka-run'), 'beer-run');
  assert.equal(missionChain('sh-02-baraat'), 'shaadi');
  assert.equal(missionChain('db-01-lunch-rush'), 'delivery-boy');
  assert.equal(chainLabel('shaadi'), 'The Shaadi · Act 2');
  assert.equal(chainLabel('party-night'), 'Party Night · Act 2');
  assert.deepEqual(ACT2_CHAIN_BONUS, { 'party-night': 1000, 'beer-run': 1500, 'shaadi': 2500 });
});

test('act2: story gating — nothing offered until Act 1 is done, then one chain at a time', () => {
  assert.equal(nextAct2Offered(stubStatus([])), undefined, 'Act 2 locked before Delivery Boy');
  assert.ok(act2LockReason(stubStatus([]))?.includes('Delivery Boy'));
  assert.equal(act2ChainAvailable('party-night', stubStatus([])), false);
  assert.equal(nextAct2Offered(stubStatus(['delivery-boy']))?.def.id, 'pn-01-pick-up-the-crew');
  assert.equal(nextAct2Offered(stubStatus(['delivery-boy', 'party-night']))?.def.id, 'br-01-the-theka-run');
  assert.equal(nextAct2Offered(stubStatus(['delivery-boy', 'party-night', 'beer-run']))?.def.id, 'sh-01-pick-up-the-groom');
  assert.equal(nextAct2Offered(stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi'])), undefined, 'Act 2 done');
  assert.equal(act2LockReason(stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi'])), undefined);
});

// ── Framework lifecycle per chain ────────────────────────────────────────

test('act2: sequential unlock inside each chain; a failed mission retries', () => {
  const fw = new MissionFramework(ALL_MISSION_DEFS);
  assert.equal(fw.statusOf('pn-01-pick-up-the-crew'), 'offered');
  assert.equal(fw.statusOf('pn-02-midnight-snack-run'), 'locked');
  assert.equal(fw.accept('pn-02-midnight-snack-run'), null, 'cannot skip ahead');
  assert.equal(fw.statusOf('br-01-the-theka-run'), 'offered', 'framework does not gate across chains — Act2Chains does');
  assert.equal(fw.statusOf('sh-05-getaway-drive'), 'locked');
  complete(fw, PARTY_NIGHT_MISSIONS[0]);
  assert.equal(fw.nextOffered(PARTY_NIGHT_CHAIN)?.id, 'pn-02-midnight-snack-run');
  fw.accept('pn-02-midnight-snack-run');
  assert.equal(fw.update(1501, idle), 'failed');
  assert.equal(fw.lastResult?.failReason, 'timeout');
  assert.equal(fw.nextOffered(PARTY_NIGHT_CHAIN)?.id, 'pn-02-midnight-snack-run', 'failed missions retry');
});

test('act2: completing a chain flags chainComplete on the last result', () => {
  const fw = new MissionFramework(ALL_MISSION_DEFS);
  completeChain(fw, PARTY_NIGHT_MISSIONS);
  assert.equal(fw.isChainComplete(PARTY_NIGHT_CHAIN), true);
  assert.equal(fw.lastResult?.chainComplete, true);
  completeChain(fw, BEER_RUN_MISSIONS);
  assert.equal(fw.isChainComplete(BEER_RUN_CHAIN), true);
  assert.equal(fw.lastResult?.chainComplete, true);
  completeChain(fw, SHAADI_MISSIONS);
  assert.equal(fw.isChainComplete(SHAADI_CHAIN), true);
  assert.equal(fw.lastResult?.chainComplete, true);
  assert.equal(fw.nextOffered(SHAADI_CHAIN), undefined);
});

test('act2: shaadi stages progress in order — groom, baraat, jam, venue, getaway', () => {
  const fw = new MissionFramework(ALL_MISSION_DEFS);
  const order = SHAADI_MISSIONS.map(d => d.id);
  assert.deepEqual(order, ['sh-01-pick-up-the-groom', 'sh-02-baraat', 'sh-03-dnd-jam', 'sh-04-venue-on-time', 'sh-05-getaway-drive']);
  for (const def of SHAADI_MISSIONS) {
    assert.equal(fw.nextOffered(SHAADI_CHAIN)?.id, def.id, `next should be ${def.id}`);
    complete(fw, def);
  }
  assert.equal(fw.statusOf('sh-05-getaway-drive'), 'completed');
});

// ── Routes + timers ──────────────────────────────────────────────────────

test('act2: every driving leg routes on the real road graph; every foot target is approachable', () => {
  const world = new CollisionWorld(createDistrictLayout().solids);
  const CP_EAST = { x: 92, z: 0 };
  for (const def of ACT2_MISSIONS) {
    let lastDrive = CP_EAST;
    for (const objective of def.objectives) {
      if (objective.mode === 'drive') {
        if (objective.target.x === lastDrive.x && objective.target.z === lastDrive.z) continue; // already there
        const route = roadRoute(lastDrive, objective.target);
        assert.ok(route.length > 0, `${def.id}: no road route ${JSON.stringify(lastDrive)} -> ${JSON.stringify(objective.target)}`);
        assert.ok(routeLength(route) > 0);
        lastDrive = objective.target;
      } else {
        const radius = objective.radius ?? 3.5;
        let approach = false;
        for (let a = 0; a < 16 && !approach; a++) {
          const ang = a / 16 * Math.PI * 2;
          for (const r of [1, 2, radius]) {
            if (world.isClear({ x: objective.target.x + Math.cos(ang) * r, z: objective.target.z + Math.sin(ang) * r }, 0.32, 0, 1.8)) { approach = true; break; }
          }
        }
        assert.ok(approach, `${def.id}: no clear approach within ${radius} m of ${JSON.stringify(objective.target)}`);
      }
    }
  }
});

test('act2: timers are fair — the limit allows a 9 m/s average, the par never demands over 20 m/s', () => {
  // Chain-continuous starts: a mission begins where the previous mission
  // in its chain ended (a chain's first mission starts at the CP east
  // arcade, the mission hub). The player positions for the first
  // objective before accepting — the timer only runs after accept.
  const CP_EAST = { x: 92, z: 0 };
  for (const defs of [PARTY_NIGHT_MISSIONS, BEER_RUN_MISSIONS, SHAADI_MISSIONS]) {
    let lastDrive = CP_EAST;
    for (const def of defs) {
      let totalDrive = 0;
      for (const objective of def.objectives) {
        if (objective.mode !== 'drive') continue;
        if (objective.target.x === lastDrive.x && objective.target.z === lastDrive.z) continue;
        const route = roadRoute(lastDrive, objective.target);
        assert.ok(route.length > 0, `${def.id}: no route for timer check`);
        totalDrive += routeLength(route);
        lastDrive = objective.target;
      }
      assert.ok(def.timeLimitSeconds * 9 >= totalDrive, `${def.id}: limit ${def.timeLimitSeconds}s too tight for ${Math.round(totalDrive)} m at 9 m/s`);
      assert.ok(def.parSeconds * 20 >= totalDrive, `${def.id}: par ${def.parSeconds}s demands over 20 m/s for ${Math.round(totalDrive)} m`);
      assert.ok(def.parSeconds < def.timeLimitSeconds);
    }
  }
});

test('act2: the shaadi jam point sits on the DND flyway', () => {
  assert.deepEqual(SHAADI_JAM_POINT, { x: 1125, z: 1175 });
  const toJam = roadRoute({ x: 92, z: 0 }, SHAADI_JAM_POINT);
  assert.ok(toJam.length > 0 && routeLength(toJam) > 2000, 'jam reachable from CP');
  const fromJam = roadRoute(SHAADI_JAM_POINT, { x: 2050, z: 1130 });
  assert.ok(fromJam.length > 0, 'back route leaves the jam');
});

// ── Beer Run: bottles, care, cops ────────────────────────────────────────

test('beer: crates count bottles — 2 per hard impact, 1 per soft knock, 12 in the crate', () => {
  const crates = new BeerCrates();
  assert.equal(crates.intact, BEER_CRATE_BOTTLES);
  assert.equal(crates.allIntact, true);
  assert.equal(crates.recordImpact(true), 2);
  assert.equal(crates.intact, 10);
  assert.equal(crates.recordImpact(false), 1);
  assert.equal(crates.broken, 3);
  assert.equal(crates.allIntact, false);
  crates.reset();
  assert.equal(crates.intact, 12);
  // Even six hard impacts cannot empty the crate — the run wrecks at three.
  for (let i = 0; i < 6; i++) crates.recordImpact(true);
  assert.equal(crates.broken, 12);
  assert.equal(crates.intact, 0);
});

test('beer: two hard impacts cost the care star (care 82) but not the run; the third wrecks it', () => {
  const fw = new MissionFramework(ALL_MISSION_DEFS);
  fw.accept('br-01-the-theka-run');
  const hardHit: MissionUpdateInput = { ...idle, driving: true, speed: 12, impact: true };
  assert.equal(fw.update(0.1, hardHit), null);
  assert.equal(fw.update(0.1, hardHit), null);
  // Fast + 2 hard impacts: time star kept, care star lost (100 − 9 − 9 = 82).
  const def = BEER_RUN_MISSIONS[0];
  for (const objective of def.objectives) {
    const event = dwell(fw, at(objective.target.x, objective.target.z, objective.mode === 'drive'));
    assert.ok(event === 'objective' || event === 'completed');
  }
  assert.equal(fw.lastResult?.care, 82);
  assert.equal(fw.lastResult?.stars, 2, 'time star kept, care star lost');
  assert.equal(fw.lastResult?.payout, 1200 + 55, 'care bonus at 82 is ₹55');

  const wrecked = new MissionFramework(ALL_MISSION_DEFS);
  wrecked.accept('br-01-the-theka-run');
  assert.equal(wrecked.update(0.1, hardHit), null);
  assert.equal(wrecked.update(0.1, hardHit), null);
  assert.equal(wrecked.update(0.1, hardHit), 'failed');
  assert.equal(wrecked.lastResult?.failReason, 'wrecked');
  assert.equal(wrecked.lastResult?.payout, 0);
});

test('beer: speeding raises wanted heat mid-mission, but heat alone never fails it — only a bust does', () => {
  const wanted = new WantedSystem();
  const fw = new MissionFramework(ALL_MISSION_DEFS);
  fw.accept('br-01-the-theka-run');
  // Sustained speeding: two offenses past the 20 s cooldown.
  assert.equal(wanted.recordOffense('speeding'), 1);
  wanted.update(21, { hidden: false, speedKmh: 90, nearestPursuerM: Infinity });
  assert.equal(wanted.recordOffense('speeding'), 2, 'heat rises when the player rushes the theka run');
  assert.equal(wanted.pursuers, 2);
  // Heat alone: the mission keeps running.
  assert.equal(fw.update(0.1, { ...idle, busted: false }), null);
  assert.equal(fw.activeDef?.id, 'br-01-the-theka-run');
  // A bust ends it.
  assert.equal(fw.update(0.1, { ...idle, busted: true }), 'failed');
  assert.equal(fw.lastResult?.failReason, 'busted');
});

// ── Baraat crowd ─────────────────────────────────────────────────────────

test('baraat: crowd caps per tier, all 8 variants in use, deterministic slots flanking the car', () => {
  assert.deepEqual(BARAAT_CROWD_CAPS, { low: 12, balanced: 18, high: 24 });
  const assembly = { x: 92, z: 0 };
  const low = planBaraatCrowd(assembly, 'low');
  const balanced = planBaraatCrowd(assembly, 'balanced');
  const high = planBaraatCrowd(assembly, 'high');
  assert.equal(low.length, 12);
  assert.equal(balanced.length, 18);
  assert.equal(high.length, 24);
  // Deterministic: same input, same crowd.
  assert.deepEqual(planBaraatCrowd(assembly, 'balanced'), balanced);
  // All 8 pedestrian variants read at balanced and above.
  const variants = new Set(balanced.map(s => s.variantIndex));
  assert.equal(variants.size, 8, 'all 8 variants cycle through the crowd');
  assert.ok(balanced.every(s => s.variantIndex >= 0 && s.variantIndex < 8));
  // Flanks: lateral ±3.5 / ±5.5 m, along −8…+8 m, homes within 10 m of assembly.
  for (const slot of balanced) {
    assert.ok(Math.abs(slot.offset.x) === 3.5 || Math.abs(slot.offset.x) === 5.5, `lateral ${slot.offset.x}`);
    assert.ok(slot.offset.z >= -8 && slot.offset.z <= 8, `along ${slot.offset.z}`);
    assert.ok(Math.hypot(slot.home.x - assembly.x, slot.home.z - assembly.z) <= 10);
    assert.ok(Number.isFinite(slot.phase) && slot.phase >= 0);
  }
});

test('baraat: procession pace is a walk, the warning fires over 12 km/h', () => {
  assert.equal(BARAAT_PROCESSION_KMH, 9);
  assert.equal(BARAAT_TOO_FAST_KMH, 12);
  assert.equal(baraatTooFast(9), false);
  assert.equal(baraatTooFast(12), false);
  assert.equal(baraatTooFast(13), true);
  assert.equal(baraatTooFast(30), true);
});
