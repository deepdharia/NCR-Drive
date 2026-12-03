import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MissionFramework, loadMissionSave, saveMissionSave, freshMissionSave, MISSION_SAVE_KEY } from '../src/systems/MissionFramework';
import type { MissionUpdateInput } from '../src/systems/MissionFramework';
import { DELIVERY_BOY_MISSIONS, DELIVERY_BOY_CHAIN, FIRST_CAR_NAME } from '../src/systems/DeliveryBoyChain';
import { roadRoute, routeLength } from '../src/systems/Navigation';
import { CollisionWorld } from '../src/core/CollisionWorld';
import { createDistrictLayout } from '../src/world/DistrictLayout';

function memoryStorage(): { values: Map<string, string>; getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const values = new Map<string, string>();
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}

const idle: MissionUpdateInput = { position: { x: 0, z: 0 }, driving: false, kmh: 0, speed: 0, steering: 0, acceleration: 0, impact: false, busted: false };
const at = (x: number, z: number, driving: boolean): MissionUpdateInput => ({ ...idle, position: { x, z }, driving, kmh: 0, speed: 0 });
/** Hold still at the objective until the dwell lands (default 1.5 s). */
function dwell(fw: MissionFramework, input: MissionUpdateInput, seconds = 2): string | null {
  let event: string | null = null;
  for (let t = 0; t < seconds; t += 0.5) event = fw.update(0.5, input) ?? event;
  return event;
}
/** Complete a mission by visiting each objective in order. */
function complete(fw: MissionFramework, id: string): void {
  assert.equal(fw.accept(id)?.id, id);
  const def = DELIVERY_BOY_MISSIONS.find(d => d.id === id)!;
  for (const objective of def.objectives) {
    const event = dwell(fw, at(objective.target.x, objective.target.z, objective.mode === 'drive'));
    assert.ok(event === 'objective' || event === 'completed', `${id} ${objective.id} -> ${event}`);
  }
  assert.equal(fw.statusOf(id), 'completed');
}

// ── Lifecycle ────────────────────────────────────────────────────────────

test('missions: sequential unlock — only the next mission in the chain is offered', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  assert.equal(fw.statusOf('db-01-lunch-rush'), 'offered');
  assert.equal(fw.statusOf('db-02-noida-parcel'), 'locked');
  assert.equal(fw.statusOf('db-08-first-car'), 'locked');
  assert.equal(fw.nextOffered(DELIVERY_BOY_CHAIN)?.id, 'db-01-lunch-rush');
  assert.equal(fw.accept('db-02-noida-parcel'), null, 'cannot skip ahead');
  assert.equal(fw.accept('db-01-lunch-rush')?.id, 'db-01-lunch-rush');
  assert.equal(fw.statusOf('db-01-lunch-rush'), 'active');
  assert.equal(fw.accept('db-01-lunch-rush'), null, 'cannot start twice');
  assert.equal(fw.accept('db-02-noida-parcel'), null, 'cannot start another while active');
});

test('missions: objectives advance in order and completion pays once', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fw.accept('db-01-lunch-rush');
  // Wrong mode does not advance: the pickup is on foot.
  assert.equal(dwell(fw, at(-164, -14, true)), null);
  assert.equal(fw.activeObjective?.id, 'pickup');
  // Right place, wrong speed does not advance either.
  assert.equal(fw.update(0.5, { ...at(-164, -14, false), kmh: 30 }), null);
  assert.equal(dwell(fw, at(-164, -14, false)), 'objective');
  assert.equal(fw.activeObjective?.id, 'deliver');
  assert.equal(dwell(fw, at(92, 0, true)), 'completed');
  const result = fw.lastResult!;
  assert.equal(result.completed, true);
  assert.equal(result.payout, result.baseReward + result.careBonus);
  assert.ok(result.stars >= 1 && result.stars <= 3);
  // The framework reports the result exactly once.
  assert.equal(fw.update(0.5, idle), null);
  assert.equal(fw.active, null);
  assert.equal(fw.recordOf('db-01-lunch-rush')?.status, 'completed');
  assert.equal(fw.nextOffered(DELIVERY_BOY_CHAIN)?.id, 'db-02-noida-parcel');
});

test('missions: cancel abandons with no payout and the mission is offered again', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fw.accept('db-01-lunch-rush');
  assert.equal(fw.cancel(), true);
  assert.equal(fw.active, null);
  assert.equal(fw.lastResult, null);
  assert.equal(fw.statusOf('db-01-lunch-rush'), 'offered');
  assert.equal(fw.cancel(), false);
});

// ── Fail states ──────────────────────────────────────────────────────────

test('missions: timeout fails the run with the mission fail text', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fw.accept('db-01-lunch-rush');
  assert.equal(fw.update(301, idle), 'failed');
  const result = fw.lastResult!;
  assert.equal(result.completed, false);
  assert.equal(result.failReason, 'timeout');
  assert.equal(result.payout, 0);
  assert.equal(result.stars, 0);
  assert.ok(result.failText?.includes('tiffins'));
  assert.equal(fw.statusOf('db-01-lunch-rush'), 'failed');
  assert.equal(fw.nextOffered(DELIVERY_BOY_CHAIN)?.id, 'db-01-lunch-rush', 'failed missions retry');
});

test('missions: three hard impacts wreck the run; soft bumps do not', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fw.accept('db-01-lunch-rush');
  const hardHit: MissionUpdateInput = { ...idle, driving: true, speed: 12, impact: true };
  assert.equal(fw.update(0.1, hardHit), null);
  assert.equal(fw.update(0.1, hardHit), null);
  // A slow bump (under 36 km/h) is not a hard impact.
  assert.equal(fw.update(0.1, { ...idle, driving: true, speed: 5, impact: true }), null);
  // An impact flag while on foot counts for nothing.
  assert.equal(fw.update(0.1, { ...idle, driving: false, speed: 12, impact: true }), null);
  assert.equal(fw.update(0.1, hardHit), 'failed');
  assert.equal(fw.lastResult?.failReason, 'wrecked');
});

test('missions: busted by the police fails the run', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fw.accept('db-01-lunch-rush');
  assert.equal(fw.update(0.1, { ...idle, busted: true }), 'failed');
  assert.equal(fw.lastResult?.failReason, 'busted');
});

// ── Stars and care ───────────────────────────────────────────────────────

test('missions: stars — time star needs the par time, care star needs care ≥ 85', () => {
  // Fast + gentle: 3 stars.
  const fast = new MissionFramework(DELIVERY_BOY_MISSIONS);
  fast.accept('db-01-lunch-rush');
  dwell(fast, at(-164, -14, false));
  dwell(fast, at(92, 0, true));
  assert.equal(fast.lastResult?.stars, 3, 'inside par with perfect care is 3 stars');

  // Slow + gentle: 2 stars (time star lost, care star kept).
  const slow = new MissionFramework(DELIVERY_BOY_MISSIONS);
  slow.accept('db-01-lunch-rush');
  assert.equal(slow.update(200, idle), null); // burn 200 s > par 180 s
  dwell(slow, at(-164, -14, false));
  dwell(slow, at(92, 0, true));
  assert.equal(slow.lastResult?.stars, 2);

  // Fast + rough: 2 stars (care star lost). Two low-speed knocks drop
  // care 100 → 82 without wrecking the run.
  const rough = new MissionFramework(DELIVERY_BOY_MISSIONS);
  rough.accept('db-01-lunch-rush');
  rough.update(0.1, { ...idle, driving: true, speed: 5, impact: true });
  rough.update(0.1, { ...idle, driving: true, speed: 5, impact: true });
  dwell(rough, at(-164, -14, false));
  dwell(rough, at(92, 0, true));
  assert.equal(rough.lastResult?.stars, 2);
  assert.equal(rough.lastResult?.care, 82);
});

test('missions: care bonus pays on top of the base reward; best stars and time are kept', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  complete(fw, 'db-01-lunch-rush');
  const first = fw.lastResult!;
  assert.equal(first.payout, 300 + 100, 'perfect care pays the full ₹100 bonus');
  assert.equal(first.stars, 3);
  const bestTime = fw.recordOf('db-01-lunch-rush')?.bestTimeSeconds;
  assert.ok(bestTime !== undefined && bestTime > 0);
  // Replay and fail: the completion, stars and best time survive.
  fw.accept('db-01-lunch-rush');
  assert.equal(fw.update(301, idle), 'failed');
  assert.equal(fw.recordOf('db-01-lunch-rush')?.status, 'completed');
  assert.equal(fw.recordOf('db-01-lunch-rush')?.stars, 3);
  assert.equal(fw.recordOf('db-01-lunch-rush')?.bestTimeSeconds, bestTime);
});

// ── Save / load ──────────────────────────────────────────────────────────

test('missions: save round-trips records, the active run and the unlock; bad data is fresh', () => {
  const storage = memoryStorage();
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  complete(fw, 'db-01-lunch-rush');
  fw.accept('db-02-noida-parcel');
  fw.update(60, idle); // 60 s into mission 2
  dwell(fw, at(92, 0, true)); // pickup done
  fw.firstCarUnlocked = true;
  assert.equal(saveMissionSave(storage, fw.toSave()), true);
  const restored = new MissionFramework(DELIVERY_BOY_MISSIONS, loadMissionSave(storage));
  assert.equal(restored.statusOf('db-01-lunch-rush'), 'completed');
  assert.equal(restored.recordOf('db-01-lunch-rush')?.stars, 3);
  assert.equal(restored.statusOf('db-02-noida-parcel'), 'active');
  assert.equal(restored.activeObjective?.id, 'deliver');
  assert.ok(Math.abs(restored.activeRemaining - (480 - 60 - 2)) < 1, `remaining ${restored.activeRemaining}`);
  assert.equal(restored.firstCarUnlocked, true);

  storage.setItem(MISSION_SAVE_KEY, '{"version":99,"records":{}}');
  assert.deepEqual(loadMissionSave(storage), freshMissionSave());
  storage.setItem(MISSION_SAVE_KEY, 'garbage{');
  assert.deepEqual(loadMissionSave(storage), freshMissionSave());
});

// ── Chain definitions ────────────────────────────────────────────────────

test('missions: the Delivery Boy chain is 8 missions in order, each with a giver and fail text', () => {
  assert.equal(DELIVERY_BOY_MISSIONS.length, 8);
  assert.equal(FIRST_CAR_NAME, 'Baaz');
  const ids = new Set<string>();
  DELIVERY_BOY_MISSIONS.forEach((def, i) => {
    assert.equal(def.chain, DELIVERY_BOY_CHAIN);
    assert.equal(def.order, i);
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`);
    ids.add(def.id);
    assert.ok(def.title.length > 0 && def.giver.length > 0);
    assert.ok(def.briefing.length > 50, `${def.id} briefing too short to be clear`);
    assert.ok(def.failText.length > 20, `${def.id} fail text too short`);
    assert.ok(def.objectives.length >= 2, `${def.id} needs at least pickup + deliver`);
    assert.ok(def.timeLimitSeconds > def.parSeconds, `${def.id}: limit must exceed par`);
    assert.ok(def.baseReward > 0);
  });
  assert.equal(DELIVERY_BOY_MISSIONS.filter(d => d.fragile).length, 1, 'exactly one fragile mission');
  assert.equal(DELIVERY_BOY_MISSIONS.filter(d => d.startClockMinutes !== undefined).length, 1, 'exactly one night mission');
  assert.equal(DELIVERY_BOY_MISSIONS.find(d => d.startClockMinutes !== undefined)?.startClockMinutes, 22 * 60);
});

test('missions: every driving leg routes on the real road graph; every foot target is approachable', () => {
  const world = new CollisionWorld(createDistrictLayout().solids);
  // The player may accept from anywhere, so a drive leg is checked from
  // the previous drive target (where the car actually is) — a foot
  // objective in between never starts a drive leg from the counter.
  const CP_EAST = { x: 92, z: 0 };
  for (const def of DELIVERY_BOY_MISSIONS) {
    let lastDrive = CP_EAST;
    for (const objective of def.objectives) {
      if (objective.mode === 'drive') {
        const route = roadRoute(lastDrive, objective.target);
        assert.ok(route.length > 0, `${def.id}: no road route ${JSON.stringify(lastDrive)} -> ${JSON.stringify(objective.target)}`);
        assert.ok(routeLength(route) > 0);
        lastDrive = objective.target;
      } else {
        // Foot legs need no road route — the player walks directly (the
        // DelhiNav walking graph only covers Market Lane). What matters is
        // clear ground within the objective radius of the target.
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

test('missions: completing all 8 finishes the chain and flags the first-car unlock', () => {
  const fw = new MissionFramework(DELIVERY_BOY_MISSIONS);
  for (const def of DELIVERY_BOY_MISSIONS) complete(fw, def.id);
  assert.equal(fw.isChainComplete(DELIVERY_BOY_CHAIN), true);
  assert.equal(fw.lastResult?.chainComplete, true);
  assert.equal(fw.nextOffered(DELIVERY_BOY_CHAIN), undefined);
  assert.equal(fw.statusOf('db-08-first-car'), 'completed');
});
