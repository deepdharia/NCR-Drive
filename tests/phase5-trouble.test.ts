import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MissionFramework } from '../src/systems/MissionFramework';
import type { MissionDef, MissionUpdateInput } from '../src/systems/MissionFramework';
import { DELIVERY_BOY_MISSIONS, DELIVERY_BOY_CHAIN } from '../src/systems/DeliveryBoyChain';
import { PARTY_NIGHT_MISSIONS, PARTY_NIGHT_CHAIN } from '../src/systems/PartyNightChain';
import { BEER_RUN_MISSIONS, BEER_RUN_CHAIN } from '../src/systems/BeerRunChain';
import { SHAADI_MISSIONS, SHAADI_CHAIN } from '../src/systems/ShaadiChain';
import { TROUBLE_MISSIONS, TROUBLE_CHAIN, TROUBLE_ROADBLOCK_POINT } from '../src/systems/TroubleChain';
import {
  ACT3_CHAINS, ACT3_MISSIONS, ALL_STORY_MISSION_DEFS, TROUBLE_CHAIN_BONUS,
  storyChainLabel, storyMissionChain, nextTroubleOffered, troubleLockReason, act3ChainAvailable,
} from '../src/systems/Act3Chains';
import type { ChainStatus } from '../src/systems/Act3Chains';
import { WantedSystem } from '../src/systems/WantedSystem';
import { Roadblock, heatFloorForMission, ROADBLOCK_POINT, ROADBLOCK_RADIUS_M, ROADBLOCK_MIN_WANTED } from '../src/systems/TroubleChase';
import {
  STREET_RACES, StreetRace, raceById, freshRacesSave, loadRacesSave, saveRacesSave, RACE_SAVE_KEY,
} from '../src/systems/StreetRaces';
import {
  PHOTO_SPOTS, PhotoSpots, photoSpotById, freshPhotosSave, loadPhotosSave, savePhotosSave, PHOTO_SAVE_KEY,
} from '../src/systems/PhotoSpots';
import {
  CHAI_STALLS, CHAI_TOTAL, CHAI_MILESTONES, ChaiStalls, freshChaiSave, loadChaiSave, saveChaiSave, CHAI_SAVE_KEY,
} from '../src/systems/ChaiStalls';
import {
  DAILY_CHALLENGES, DailyChallenges, dateKeyFor, challengeForDate, freshDailiesSave, loadDailiesSave, saveDailiesSave, DAILY_SAVE_KEY,
} from '../src/systems/DailyChallenges';
import { Neighborhood, freshNeighborhood } from '../src/systems/Neighborhood';
import { GOODS_JOBS } from '../src/world/ClusterData';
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

/** In-memory Storage for the save round-trip tests. */
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
}

/** Stub ChainStatus for the gating tests: completed chains + next defs. */
function stubStatus(completed: string[]): ChainStatus {
  const done = new Set(completed);
  const all: Record<string, readonly MissionDef[]> = {
    [DELIVERY_BOY_CHAIN]: DELIVERY_BOY_MISSIONS,
    [PARTY_NIGHT_CHAIN]: PARTY_NIGHT_MISSIONS,
    [BEER_RUN_CHAIN]: BEER_RUN_MISSIONS,
    [SHAADI_CHAIN]: SHAADI_MISSIONS,
    [TROUBLE_CHAIN]: TROUBLE_MISSIONS,
  };
  return {
    isChainComplete: (chain: string) => done.has(chain),
    nextOffered: (chain: string) => (done.has(chain) ? undefined : all[chain]?.[0]),
  };
}

// ── Trouble chain definitions ────────────────────────────────────────────

test('trouble: five missions, story order wrong-parcel → crew → chase → lay-low → last-run', () => {
  assert.deepEqual([...ACT3_CHAINS], ['trouble']);
  assert.equal(TROUBLE_MISSIONS.length, 5);
  assert.equal(ACT3_MISSIONS.length, 5);
  assert.equal(ALL_STORY_MISSION_DEFS.length, 23, '8 delivery + 10 act 2 + 5 trouble');
  const ids = new Set<string>();
  for (const def of ALL_STORY_MISSION_DEFS) {
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`);
    ids.add(def.id);
    assert.ok(def.title.length > 0 && def.giver.length > 0);
    assert.ok(def.briefing.length > 50, `${def.id} briefing too short to be clear`);
    assert.ok(def.failText.length > 20, `${def.id} fail text too short`);
    assert.ok(def.objectives.length >= 1, `${def.id} needs at least one objective`);
    assert.ok(def.timeLimitSeconds > def.parSeconds, `${def.id}: limit must exceed par`);
    assert.ok(def.baseReward > 0);
  }
  TROUBLE_MISSIONS.forEach((def, i) => {
    assert.equal(def.chain, TROUBLE_CHAIN);
    assert.equal(def.order, i);
  });
  assert.deepEqual(TROUBLE_MISSIONS.map(d => d.id), [
    'tr-01-the-wrong-parcel', 'tr-02-vickys-crew', 'tr-03-highway-chase', 'tr-04-lay-low', 'tr-05-one-last-run',
  ]);
  assert.equal(TROUBLE_MISSIONS[1].startClockMinutes, 21 * 60, 'the crew meet is 9 PM');
  assert.equal(TROUBLE_MISSIONS[4].startClockMinutes, 22 * 60, 'the finale runs at night');
  assert.equal(storyMissionChain('tr-03-highway-chase'), 'trouble');
  assert.equal(storyMissionChain('db-01-lunch-rush'), 'delivery-boy');
  assert.equal(storyMissionChain('sh-02-baraat'), 'shaadi');
  assert.equal(storyChainLabel('trouble'), 'Trouble · Act 3');
  assert.equal(storyChainLabel('shaadi'), 'The Shaadi · Act 2');
  assert.deepEqual(TROUBLE_CHAIN_BONUS, { trouble: 3500 });
  assert.deepEqual(TROUBLE_ROADBLOCK_POINT, { x: 1125, z: 1175 }, 'roadblock is the Shaadi jam point');
});

test('trouble: story gating — locked until the Shaadi is done, then one chain', () => {
  assert.equal(nextTroubleOffered(stubStatus([])), undefined, 'Trouble locked before Act 2');
  assert.equal(nextTroubleOffered(stubStatus(['delivery-boy', 'party-night', 'beer-run'])), undefined, 'Trouble locked before the Shaadi');
  assert.ok(troubleLockReason(stubStatus(['delivery-boy', 'party-night', 'beer-run']))?.includes('Shaadi'));
  assert.equal(act3ChainAvailable('trouble', stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi'])), true);
  assert.equal(nextTroubleOffered(stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi']))?.def.id, 'tr-01-the-wrong-parcel');
  assert.equal(nextTroubleOffered(stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi', 'trouble'])), undefined, 'Act 3 done');
  assert.equal(troubleLockReason(stubStatus(['delivery-boy', 'party-night', 'beer-run', 'shaadi', 'trouble'])), undefined);
});

test('trouble: sequential unlock inside the chain; completing it flags chainComplete', () => {
  const fw = new MissionFramework(ALL_STORY_MISSION_DEFS);
  assert.equal(fw.statusOf('tr-01-the-wrong-parcel'), 'offered');
  assert.equal(fw.statusOf('tr-02-vickys-crew'), 'locked');
  assert.equal(fw.accept('tr-02-vickys-crew'), null, 'cannot skip ahead');
  completeChain(fw, TROUBLE_MISSIONS);
  assert.equal(fw.isChainComplete(TROUBLE_CHAIN), true);
  assert.equal(fw.lastResult?.chainComplete, true);
  assert.equal(fw.nextOffered(TROUBLE_CHAIN), undefined);
});

test('trouble: every driving leg routes on the real road graph; every foot target is approachable', () => {
  const world = new CollisionWorld(createDistrictLayout().solids);
  const CP_EAST = { x: 92, z: 0 };
  for (const def of TROUBLE_MISSIONS) {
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

test('trouble: timers are fair — the limit allows a 9 m/s average, the par never demands over 20 m/s', () => {
  const CP_EAST = { x: 92, z: 0 };
  let lastDrive = CP_EAST;
  for (const def of TROUBLE_MISSIONS) {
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
});

// ── Heat floor + roadblock ───────────────────────────────────────────────

test('trouble: heat floor map — chase 2, finale 3, everything else 0', () => {
  assert.equal(heatFloorForMission('tr-03-highway-chase'), 2);
  assert.equal(heatFloorForMission('tr-05-one-last-run'), 3);
  assert.equal(heatFloorForMission('tr-01-the-wrong-parcel'), 0);
  assert.equal(heatFloorForMission('tr-04-lay-low'), 0, 'laying low works because there is no floor');
  assert.equal(heatFloorForMission('db-01-lunch-rush'), 0);
  assert.equal(heatFloorForMission('no-such-mission'), 0);
});

test('wanted: heat floor stops decay at the floor; clearing it resumes decay; floor 0 is v1', () => {
  const wanted = new WantedSystem();
  wanted.debugSetLevel(3);
  wanted.setHeatFloor(2);
  assert.equal(wanted.heatFloor, 2);
  // Hidden and slow for 24 s would shed two levels in v1 — here it stops at 2.
  assert.equal(wanted.update(12, { hidden: true, speedKmh: 0, nearestPursuerM: Infinity }), null);
  assert.equal(wanted.level, 2);
  assert.equal(wanted.update(12, { hidden: true, speedKmh: 0, nearestPursuerM: Infinity }), null, 'no escaped event at the floor');
  assert.equal(wanted.level, 2);
  wanted.clearHeatFloor();
  assert.equal(wanted.heatFloor, 0);
  assert.equal(wanted.update(12, { hidden: true, speedKmh: 0, nearestPursuerM: Infinity }), null);
  assert.equal(wanted.level, 1);
  assert.equal(wanted.update(12, { hidden: true, speedKmh: 0, nearestPursuerM: Infinity }), 'escaped', 'decay reaches 0 again once the floor is cleared');
  assert.equal(wanted.level, 0);
});

test('wanted: a bust still clears the level even under a floor', () => {
  const wanted = new WantedSystem();
  wanted.debugSetLevel(3);
  wanted.setHeatFloor(3);
  assert.equal(wanted.update(3.1, { hidden: false, speedKmh: 0, nearestPursuerM: 2 }), 'busted');
  assert.equal(wanted.level, 0);
});

test('trouble: heat rises mid-chase and the floor holds it, but heat alone never fails the run — only a bust does', () => {
  const wanted = new WantedSystem();
  const fw = new MissionFramework(ALL_STORY_MISSION_DEFS);
  completeChain(fw, TROUBLE_MISSIONS.slice(0, 2));
  fw.accept('tr-03-highway-chase');
  wanted.setHeatFloor(heatFloorForMission('tr-03-highway-chase'));
  assert.equal(wanted.recordOffense('speeding'), 1);
  wanted.update(21, { hidden: false, speedKmh: 90, nearestPursuerM: Infinity });
  assert.equal(wanted.recordOffense('speeding'), 2, 'heat rises when the player rushes the chase');
  assert.equal(wanted.pursuers, 2);
  // Hidden decay stops at the floor — the chase does not end by hiding.
  wanted.update(12, { hidden: true, speedKmh: 0, nearestPursuerM: Infinity });
  assert.equal(wanted.level, 2);
  // Heat alone: the mission keeps running.
  assert.equal(fw.update(0.1, { ...idle, busted: false }), null);
  assert.equal(fw.activeDef?.id, 'tr-03-highway-chase');
  // A bust ends it.
  assert.equal(fw.update(0.1, { ...idle, busted: true }), 'failed');
  assert.equal(fw.lastResult?.failReason, 'busted');
});

test('roadblock: fires once, only when armed, wanted 2+, and inside 60 m', () => {
  assert.deepEqual(ROADBLOCK_POINT, { x: 1125, z: 1175 });
  assert.equal(ROADBLOCK_RADIUS_M, 60);
  assert.equal(ROADBLOCK_MIN_WANTED, 2);
  const rb = new Roadblock();
  assert.equal(rb.check(ROADBLOCK_POINT, 5), false, 'disarmed never fires');
  rb.arm();
  assert.equal(rb.armed, true);
  assert.equal(rb.check(ROADBLOCK_POINT, 1), false, 'a clean driver just drives past');
  assert.equal(rb.check({ x: 0, z: 0 }, 5), false, 'far away never fires');
  assert.equal(rb.check(ROADBLOCK_POINT, 2), true, 'fires at the minimum wanted level');
  assert.equal(rb.triggered, true);
  assert.equal(rb.check(ROADBLOCK_POINT, 5), false, 'fires exactly once');
  rb.disarm();
  assert.equal(rb.armed, false);
  assert.equal(rb.triggered, false, 'disarm resets the trigger');
  rb.arm();
  assert.equal(rb.check({ x: ROADBLOCK_POINT.x + 59, z: ROADBLOCK_POINT.z }, 3), true, 'inside the radius fires');
});

// ── Street races ─────────────────────────────────────────────────────────

test('races: two races, CP night circuit + NH-48 drag, rivals beatable at highway pace', () => {
  assert.equal(STREET_RACES.length, 2);
  assert.deepEqual(STREET_RACES.map(r => r.id), ['cp-night-circuit', 'nh48-drag']);
  assert.equal(raceById('cp-night-circuit')?.startClockMinutes, 22 * 60, 'CP race runs at night');
  assert.equal(raceById('nh48-drag')?.startClockMinutes, undefined, 'the drag runs in daylight');
  for (const race of STREET_RACES) {
    assert.ok(race.rivalTimeSeconds < race.timeLimitSeconds);
    assert.equal(race.rivalSplitsSeconds.length, race.checkpoints.length);
    assert.equal(race.rivalSplitsSeconds.at(-1), race.rivalTimeSeconds, 'last split is the rival total');
    for (let i = 1; i < race.rivalSplitsSeconds.length; i++) {
      assert.ok(race.rivalSplitsSeconds[i] > race.rivalSplitsSeconds[i - 1], 'splits increase');
    }
    assert.ok(race.reward > 0);
  }
  // Every leg routes: start → each checkpoint in order.
  for (const race of STREET_RACES) {
    let from = race.start;
    let total = 0;
    for (const cp of race.checkpoints) {
      const route = roadRoute(from, cp);
      assert.ok(route.length > 0, `${race.id}: no route to checkpoint ${JSON.stringify(cp)}`);
      total += routeLength(route);
      from = cp;
    }
    assert.ok(race.timeLimitSeconds * 9 >= total, `${race.id}: limit too tight for ${Math.round(total)} m at 9 m/s`);
    assert.ok(race.rivalTimeSeconds * 20 >= total, `${race.id}: rival demands over 20 m/s for ${Math.round(total)} m`);
  }
});

test('races: checkpoints in order, splits vs the rival pace, win pays, best persists', () => {
  const storage = new MemoryStorage();
  const race = new StreetRace(loadRacesSave(storage));
  assert.equal(race.next.id, 'cp-night-circuit', 'CP race first');
  assert.equal(race.accept()?.id, 'cp-night-circuit');
  assert.equal(race.state, 'active');
  assert.equal(race.accept(), null, 'one race at a time');
  // 5 s at the start, then the first checkpoint: 15 s split − 5.1 s = 9.9 s ahead.
  assert.equal(race.update(5, { x: 92, z: 0 }, true), null);
  assert.equal(race.update(0.1, { x: 46, z: 79.67 }, true), 'checkpoint');
  assert.deepEqual(race.lastCheckpoint, { index: 0, total: 3, aheadSeconds: 9.9 });
  assert.equal(race.update(5, { x: -46, z: -79.67 }, true), 'checkpoint');
  assert.equal(race.update(5, { x: 92, z: 0 }, true), 'finished');
  const result = race.lastResult!;
  assert.equal(result.won, true, '15.2 s beats the 55 s rival');
  assert.equal(result.reward, 500);
  assert.equal(result.bestSeconds, result.elapsedSeconds);
  assert.equal(result.newBest, true);
  assert.equal(race.wins, 1);
  assert.equal(race.completed, 1);
  assert.equal(race.next.id, 'nh48-drag', 'rotation moves to the drag');
  // Best persists across a reload; a slower win does not overwrite it.
  assert.equal(saveRacesSave(storage, race.toSave()), true);
  assert.equal(storage.getItem(RACE_SAVE_KEY)?.includes('cp-night-circuit'), true);
  const reloaded = new StreetRace(loadRacesSave(storage));
  assert.equal(reloaded.bestFor('cp-night-circuit'), result.elapsedSeconds);
  // A rolling drive-through cannot collect a checkpoint on foot.
  const foot = new StreetRace(freshRacesSave());
  foot.accept();
  assert.equal(foot.update(0.1, { x: 46, z: 79.67 }, false), null, 'on foot does not count');
});

test('races: a slow run loses, the timer ends the race, and garbage saves load fresh', () => {
  const race = new StreetRace(freshRacesSave());
  race.accept();
  // Crawl through the checkpoints after the rival time: finished, not won.
  assert.equal(race.update(40, { x: 46, z: 79.67 }, true), 'checkpoint');
  assert.equal(race.update(20, { x: -46, z: -79.67 }, true), 'checkpoint');
  assert.equal(race.update(20, { x: 92, z: 0 }, true), 'finished');
  assert.equal(race.lastResult?.won, false, '80 s loses to a 55 s rival');
  assert.equal(race.lastResult?.reward, 0, 'a loss pays nothing');
  assert.equal(race.wins, 0);
  assert.equal(race.completed, 1);

  const timeout = new StreetRace(freshRacesSave());
  timeout.accept();
  assert.equal(timeout.update(91, { x: 92, z: 0 }, true), 'timeout');
  assert.equal(timeout.state, 'idle');
  assert.equal(timeout.lastResult, null, 'a timeout is not a finish');

  const bad = new MemoryStorage();
  bad.setItem(RACE_SAVE_KEY, '{"version":99,"bests":{"cp-night-circuit":-5}}');
  assert.deepEqual(loadRacesSave(bad), freshRacesSave(), 'garbage save loads fresh');
});

// ── Photo spots ──────────────────────────────────────────────────────────

test('photos: three spots, all routable from CP, collect on a stop only', () => {
  assert.equal(PHOTO_SPOTS.length, 3);
  assert.deepEqual(PHOTO_SPOTS.map(s => s.id), ['india-gate', 'cyber-hub', 'dnd']);
  assert.deepEqual(photoSpotById('india-gate')?.target, { x: 60, z: -110 }, 'arch 30 m off the road');
  assert.deepEqual(photoSpotById('cyber-hub')?.target, { x: -1950, z: 1980 }, 'towers ~110 m west of the bay');
  assert.deepEqual(photoSpotById('dnd')?.target, { x: 1125, z: 1175 }, 'the flyway where the baraat jammed');
  for (const spot of PHOTO_SPOTS) {
    const route = roadRoute({ x: 92, z: 0 }, spot.target);
    assert.ok(route.length > 0, `${spot.id}: no road route from CP`);
  }
  const photos = new PhotoSpots(freshPhotosSave());
  assert.equal(photos.total, 3);
  assert.equal(photos.count, 0);
  // Rolling through at speed does not collect.
  assert.equal(photos.check({ x: 60, z: -110 }, 30), null);
  // Stopped inside the radius collects, exactly once.
  assert.equal(photos.check({ x: 60, z: -110 }, 0)?.id, 'india-gate');
  assert.equal(photos.check({ x: 60, z: -110 }, 0), null, 'already collected never re-fires');
  assert.equal(photos.count, 1);
  assert.equal(photos.isCollected('india-gate'), true);
  assert.equal(photos.check({ x: -1950, z: 1980 }, 2)?.id, 'cyber-hub', '2 km/h still counts as stopped');
  assert.equal(photos.check({ x: 1125, z: 1175 }, 0)?.id, 'dnd');
  assert.equal(photos.allCollected, true);
  // Round-trip + tolerant load.
  const storage = new MemoryStorage();
  assert.equal(savePhotosSave(storage, photos.toSave()), true);
  assert.equal(new PhotoSpots(loadPhotosSave(storage)).count, 3);
  storage.setItem(PHOTO_SAVE_KEY, 'not json');
  assert.equal(new PhotoSpots(loadPhotosSave(storage)).count, 0, 'corrupt save loads with 0');
});

// ── Chai stalls ──────────────────────────────────────────────────────────

test('chai: exactly 50 stalls, spread out, every one routable from CP', () => {
  assert.equal(CHAI_STALLS.length, 50);
  assert.equal(CHAI_TOTAL, 50);
  for (let i = 0; i < CHAI_STALLS.length; i++) {
    for (let j = i + 1; j < CHAI_STALLS.length; j++) {
      const d = Math.hypot(CHAI_STALLS[i].x - CHAI_STALLS[j].x, CHAI_STALLS[i].z - CHAI_STALLS[j].z);
      assert.ok(d > 15, `stalls ${i} and ${j} only ${d.toFixed(1)} m apart`);
    }
  }
  const regions = new Set(CHAI_STALLS.map(s => s.region));
  assert.ok(regions.size >= 4, `stalls cover ${[...regions].join(', ')}`);
  for (const stall of CHAI_STALLS) {
    assert.ok(roadRoute({ x: 92, z: 0 }, stall).length > 0, `stall at ${stall.x},${stall.z} (${stall.road}) is not routable from CP`);
  }
});

test('chai: drive-by collection, milestones pay once, old saves load with 0', () => {
  assert.deepEqual(CHAI_MILESTONES, [{ at: 10, reward: 200 }, { at: 25, reward: 500 }, { at: 50, reward: 1000 }]);
  const chai = new ChaiStalls(freshChaiSave());
  assert.equal(chai.total, 50);
  assert.equal(chai.count, 0);
  // On foot does not collect — it is a drive-by.
  assert.equal(chai.check(CHAI_STALLS[0], false), null);
  // Driving through the first stall collects it, exactly once.
  const first = chai.check(CHAI_STALLS[0], true);
  assert.equal(first?.index, 0);
  assert.equal(first?.count, 1);
  assert.equal(first?.milestoneReward, 0);
  assert.equal(chai.check(CHAI_STALLS[0], true), null, 'already collected never re-fires');
  // Collect the rest in order: milestones at 10 / 25 / 50, once each.
  let milestoneTotal = 0;
  for (let i = 1; i < 50; i++) {
    const hit = chai.check(CHAI_STALLS[i], true);
    assert.ok(hit, `stall ${i} should collect`);
    milestoneTotal += hit.milestoneReward;
    if (hit.count === 10) assert.equal(hit.milestoneReward, 200);
    else if (hit.count === 25) assert.equal(hit.milestoneReward, 500);
    else if (hit.count === 50) assert.equal(hit.milestoneReward, 1000);
    else assert.equal(hit.milestoneReward, 0);
  }
  assert.equal(milestoneTotal, 1700, '₹200 + ₹500 + ₹1,000 for the full round');
  assert.equal(chai.count, 50);
  // Round-trip + tolerant load: bad indices are dropped, never a throw.
  const storage = new MemoryStorage();
  assert.equal(saveChaiSave(storage, chai.toSave()), true);
  assert.equal(new ChaiStalls(loadChaiSave(storage)).count, 50);
  storage.setItem(CHAI_SAVE_KEY, JSON.stringify({ version: 1, collected: [0, 999, -1, 'x', 3, 3] }));
  assert.deepEqual(new ChaiStalls(loadChaiSave(storage)).toSave(), { version: 1, collected: [0, 3] });
  storage.setItem(CHAI_SAVE_KEY, '{"version":2,"collected":[]}');
  assert.equal(new ChaiStalls(loadChaiSave(storage)).count, 0, 'old saves load with 0');
});

// ── Daily challenges ─────────────────────────────────────────────────────

test('dailies: date-keyed rotation — five challenges, no repeat for five days, then it repeats', () => {
  assert.equal(dateKeyFor(new Date(2026, 11, 3)), '2026-12-03');
  assert.equal(dateKeyFor(new Date(2027, 0, 5)), '2027-01-05');
  const ids = new Set<string>();
  for (let d = 3; d < 8; d++) ids.add(challengeForDate(`2026-12-${String(d).padStart(2, '0')}`).id);
  assert.equal(ids.size, 5, 'five consecutive days cover all five challenges');
  assert.equal(challengeForDate('2026-12-03').id, challengeForDate('2026-12-08').id, 'the pool repeats every five days');
  assert.equal(DAILY_CHALLENGES.length, 5);
  for (const def of DAILY_CHALLENGES) {
    assert.ok(def.target >= 1 && def.reward > 0);
  }
});

test('dailies: only today’s kind counts, the reward pays exactly once per day', () => {
  const key = '2026-12-03';
  const def = challengeForDate(key);
  const otherKind = DAILY_CHALLENGES.find(c => c.kind !== def.kind)!.kind;
  const daily = new DailyChallenges(freshDailiesSave(key));
  assert.equal(daily.challenge.id, def.id);
  assert.equal(daily.describe().includes(def.text), true);
  assert.equal(daily.record(otherKind), 0, 'the wrong kind never counts');
  assert.equal(daily.progress, 0);
  for (let i = 0; i < def.target - 1; i++) assert.equal(daily.record(def.kind), 0, 'no payout before the target');
  assert.equal(daily.progress, def.target - 1);
  assert.equal(daily.record(def.kind), def.reward, 'the reward pays on the step the target is hit');
  assert.equal(daily.done, true);
  assert.equal(daily.claimed, true);
  assert.equal(daily.record(def.kind), 0, 'no second payout the same day');
  // Round-trip: a claimed day stays claimed.
  const storage = new MemoryStorage();
  assert.equal(saveDailiesSave(storage, daily.toSave()), true);
  const reloaded = new DailyChallenges(loadDailiesSave(storage, key));
  assert.equal(reloaded.claimed, true);
  assert.equal(reloaded.record(def.kind), 0);
});

test('dailies: a stale date loads a fresh day; garbage loads fresh', () => {
  const storage = new MemoryStorage();
  const yesterday = new DailyChallenges(freshDailiesSave('2026-12-03'));
  yesterday.record(challengeForDate('2026-12-03').kind);
  saveDailiesSave(storage, yesterday.toSave());
  const today = new DailyChallenges(loadDailiesSave(storage, '2026-12-04'));
  assert.equal(today.dateKey, '2026-12-04');
  assert.equal(today.progress, 0, 'a new day resets progress');
  assert.equal(today.claimed, false);
  storage.setItem(DAILY_SAVE_KEY, 'garbage');
  assert.equal(new DailyChallenges(loadDailiesSave(storage, '2026-12-04')).progress, 0);
});

// ── Goods replay (Phase 5 surfacing) ─────────────────────────────────────

test('goods replay: a finished job replays for ₹0 — the button the Game surfaces', () => {
  const job = GOODS_JOBS[0]; // flower-order
  let persisted = { cash: 5000, neighborhood: freshNeighborhood() };
  const n = new Neighborhood(persisted, next => { persisted = structuredClone(next); return true; });
  // Standard run first: earns the fare once.
  assert.equal(n.acceptGoods(job), true);
  assert.equal(n.updateGoods(job.dropoff, true, 0), true);
  assert.equal(n.confirmGoods(job.dropoff, 0, 0), true);
  const earned = n.cash;
  assert.ok(earned > 5000);
  // The standard path is now closed; the replay path is open, for ₹0.
  assert.equal(n.acceptGoods(job), false, 'a done job cannot be taken again for pay');
  assert.equal(n.acceptGoods(job, true), true, 'the replay path is open');
  assert.equal(n.goodsReward, 0, 'replay reward is ₹0');
  assert.equal(n.updateGoods(job.dropoff, true, 0), true);
  assert.equal(n.confirmGoods(job.dropoff, 0, 0), true);
  assert.equal(n.cash, earned, 'replay pays nothing twice');
  assert.equal(n.lastGoodsSummary?.replay, true);
});
