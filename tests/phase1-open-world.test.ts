import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GameClock, presetForMinutes, formatClock, minutesToNextPreset, PRESET_ANCHOR_MINUTES } from '../src/systems/GameClock';
import { trafficTargetCount, pedestrianCountsFor, TRAFFIC_HARD_CAP, TRAFFIC_MIN_ACTIVE } from '../src/systems/TrafficDensity';
import { WantedSystem, WANTED_MAX_LEVEL, WANTED_MAX_PURSUERS } from '../src/systems/WantedSystem';
import { PhoneState, PHONE_CONTACTS, isPhoneTab } from '../src/systems/PhoneState';

// ── GameClock ────────────────────────────────────────────────────────────

test('clock: presets sit at their anchor times and bands tile the day', () => {
  assert.equal(presetForMinutes(PRESET_ANCHOR_MINUTES.morning), 'morning');
  assert.equal(presetForMinutes(PRESET_ANCHOR_MINUTES.evening), 'evening');
  assert.equal(presetForMinutes(PRESET_ANCHOR_MINUTES.dusk), 'dusk');
  assert.equal(presetForMinutes(PRESET_ANCHOR_MINUTES.night), 'night');
  assert.equal(presetForMinutes(0), 'night');
  assert.equal(presetForMinutes(4 * 60 + 59), 'night');
  assert.equal(presetForMinutes(5 * 60), 'morning');
  assert.equal(presetForMinutes(12 * 60), 'morning');
  assert.equal(presetForMinutes(16 * 60 + 30), 'evening');
  assert.equal(presetForMinutes(18 * 60 + 30), 'dusk');
  assert.equal(presetForMinutes(20 * 60 + 30), 'night');
  assert.equal(presetForMinutes(23 * 60 + 59), 'night');
  // Every minute of the day maps to exactly one band (no gaps).
  for (let m = 0; m < 1440; m += 37) assert.ok(['morning', 'evening', 'dusk', 'night'].includes(presetForMinutes(m)));
});

test('clock: advances at 1 game-min per 2 real seconds and wraps past midnight', () => {
  const clock = new GameClock(23 * 60 + 50);
  assert.equal(clock.advance(20), false); // +10 min, still night
  assert.equal(clock.label, '00:00');
  assert.equal(clock.preset, 'night');
  const morning = new GameClock(9 * 60);
  assert.equal(morning.advance(0), false);
  assert.equal(morning.advance(-5), false);
  assert.equal(morning.current, 9 * 60);
});

test('clock: advance reports preset changes; jumpToNextPreset cycles the T order', () => {
  const clock = new GameClock(10 * 60);
  assert.equal(clock.preset, 'morning');
  // 16:30 is 6.5h = 390 game-min = 780 real seconds away.
  assert.equal(clock.advance(780), true);
  assert.equal(clock.preset, 'evening');
  assert.equal(clock.jumpToNextPreset(), 'dusk');
  assert.equal(clock.current, PRESET_ANCHOR_MINUTES.dusk);
  assert.equal(clock.jumpToNextPreset(), 'night');
  assert.equal(clock.jumpToNextPreset(), 'morning');
});

test('clock: format is 24-hour HH:MM; minutes-to-next-preset is exact', () => {
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(9 * 60 + 5), '09:05');
  assert.equal(formatClock(22 * 60), '22:00');
  assert.equal(formatClock(1440 + 61), '01:01');
  assert.equal(minutesToNextPreset(10 * 60), 16 * 60 + 30 - 10 * 60);
  assert.equal(minutesToNextPreset(19 * 60), 90);
});

// ── TrafficDensity ───────────────────────────────────────────────────────

test('traffic density: never above the quality base or the hard cap, never below the floor', () => {
  for (const quality of ['low', 'balanced', 'high'] as const) {
    for (const region of ['delhi', 'gurgaon', 'noida', 'gurgaon-corridor', 'yamuna-corridor'] as const) {
      for (let hour = 0; hour < 24; hour++) {
        const n = trafficTargetCount({ quality, region, hour });
        assert.ok(n >= TRAFFIC_MIN_ACTIVE && n <= TRAFFIC_HARD_CAP, `${quality} ${region} ${hour} -> ${n}`);
      }
    }
  }
  // Quality base is the ceiling: high at rush hour in CP is the full 14.
  assert.equal(trafficTargetCount({ quality: 'high', region: 'delhi', hour: 9 }), 14);
  assert.equal(trafficTargetCount({ quality: 'low', region: 'delhi', hour: 9 }), 8);
  assert.equal(trafficTargetCount({ quality: 'balanced', region: 'delhi', hour: 9 }), 12);
});

test('traffic density: night halves the count, rush hour keeps it, corridors run quieter', () => {
  const day = trafficTargetCount({ quality: 'balanced', region: 'delhi', hour: 9 });
  const night = trafficTargetCount({ quality: 'balanced', region: 'delhi', hour: 2 });
  assert.ok(night < day);
  assert.equal(night, 6); // 12 * 1.0 * 0.5
  const corridor = trafficTargetCount({ quality: 'balanced', region: 'gurgaon-corridor', hour: 9 });
  assert.ok(corridor < day);
  assert.equal(corridor, 8); // floor(12 * 0.7)
  const noida = trafficTargetCount({ quality: 'balanced', region: 'noida', hour: 9 });
  assert.equal(noida, 9); // floor(12 * 0.8)
});

test('pedestrian density: all three footpath areas scale with quality', () => {
  assert.deepEqual(pedestrianCountsFor('low'), { cpRing: 2, mgRoad: 2, noida: 2 });
  assert.deepEqual(pedestrianCountsFor('balanced'), { cpRing: 4, mgRoad: 4, noida: 3 });
  assert.deepEqual(pedestrianCountsFor('high'), { cpRing: 6, mgRoad: 6, noida: 4 });
});

// ── WantedSystem ─────────────────────────────────────────────────────────

const IDLE: { hidden: boolean; speedKmh: number; nearestPursuerM: number } = { hidden: true, speedKmh: 0, nearestPursuerM: Infinity };

test('wanted: offenses raise the level by their points and cap at 5', () => {
  const w = new WantedSystem();
  assert.equal(w.level, 0);
  assert.equal(w.pursuers, 0);
  assert.equal(w.recordOffense('hitCar'), 1);
  assert.equal(w.pursuers, 1);
  assert.equal(w.recordOffense('hitPedestrian'), 3);
  assert.equal(w.pursuers, 3);
  w.recordOffense('speeding');
  assert.equal(w.level, 4);
  w.update(3, IDLE);
  w.recordOffense('hitCar');
  assert.equal(w.level, 5);
  assert.equal(w.pursuers, WANTED_MAX_PURSUERS);
  assert.equal(w.level, WANTED_MAX_LEVEL);
});

test('wanted: same-kind cooldown stops one crash stacking the level', () => {
  const w = new WantedSystem();
  w.recordOffense('hitCar');
  w.update(1, IDLE);
  assert.equal(w.recordOffense('hitCar'), 1); // inside the 3 s cooldown
  w.update(3, IDLE);
  assert.equal(w.recordOffense('hitCar'), 2); // cooldown expired
  // Speeding has a 20 s cooldown: two reports 5 s apart count once.
  w.recordOffense('speeding');
  w.update(5, IDLE);
  assert.equal(w.recordOffense('speeding'), 3);
});

test('wanted: decay only while hidden and slow; visible or fast never decays', () => {
  const w = new WantedSystem();
  w.recordOffense('hitCar'); // level 1
  assert.equal(w.update(30, { hidden: false, speedKmh: 0, nearestPursuerM: Infinity }), null);
  assert.equal(w.level, 1);
  assert.equal(w.update(30, { hidden: true, speedKmh: 60, nearestPursuerM: Infinity }), null);
  assert.equal(w.level, 1);
  // 12 s hidden and slow sheds the level — and fires 'escaped' once.
  assert.equal(w.update(12, IDLE), 'escaped');
  assert.equal(w.level, 0);
  assert.equal(w.status, 'escaped');
  assert.equal(w.update(12, IDLE), null);
  w.clearStatus();
  assert.equal(w.status, 'clean');
});

test('wanted: two levels need two full hidden windows to clear', () => {
  const w = new WantedSystem();
  w.recordOffense('hitPedestrian'); // level 2
  assert.equal(w.update(11, IDLE), null);
  assert.equal(w.level, 2);
  assert.equal(w.update(1, IDLE), null); // first 12 s window sheds one level
  assert.equal(w.level, 1);
  assert.equal(w.update(12, IDLE), 'escaped');
  assert.equal(w.level, 0);
});

test('wanted: pinned by a pursuer while slow busts; a fast escape breaks the pin', () => {
  const w = new WantedSystem();
  w.recordOffense('hitCar');
  const pinned = { hidden: false, speedKmh: 5, nearestPursuerM: 3 };
  assert.equal(w.update(2, pinned), null);
  assert.equal(w.update(1, { hidden: false, speedKmh: 40, nearestPursuerM: 3 }), null); // sped away: pin resets
  assert.equal(w.level, 1);
  assert.equal(w.update(2, pinned), null);
  assert.equal(w.update(1, pinned), 'busted');
  assert.equal(w.level, 0);
  assert.equal(w.status, 'busted');
  assert.equal(w.pursuers, 0);
  assert.equal(w.recordOffense('hitCar'), 0); // busted slate stays clear
  w.clearStatus();
  assert.equal(w.status, 'clean');
});

test('wanted: busted needs a pursuer close by — distance alone never busts', () => {
  const w = new WantedSystem();
  w.recordOffense('hitCar');
  assert.equal(w.update(30, { hidden: false, speedKmh: 0, nearestPursuerM: 50 }), null);
  assert.equal(w.level, 1);
});

// ── PhoneState ───────────────────────────────────────────────────────────

test('phone: opens, switches tabs, closes; tab switch is ignored while closed', () => {
  const phone = new PhoneState();
  assert.equal(phone.open, false);
  assert.equal(phone.selectTab('map'), false);
  phone.openPhone();
  assert.equal(phone.open, true);
  assert.equal(phone.tab, 'missions');
  assert.equal(phone.selectTab('wanted'), true);
  assert.equal(phone.tab, 'wanted');
  assert.equal(phone.selectTab('map'), true);
  phone.closePhone();
  assert.equal(phone.open, false);
  phone.togglePhone('contacts');
  assert.equal(phone.open, true);
  assert.equal(phone.tab, 'contacts');
  phone.togglePhone();
  assert.equal(phone.open, false);
});

test('phone: contacts are placeholders for people the game already knows', () => {
  assert.ok(PHONE_CONTACTS.length >= 3);
  assert.ok(PHONE_CONTACTS.some((c) => c.name === 'Kabir'));
  assert.ok(PHONE_CONTACTS.some((c) => c.name === 'Asha'));
  assert.ok(isPhoneTab('missions') && isPhoneTab('wanted'));
  assert.equal(isPhoneTab('radio'), false);
  assert.equal(isPhoneTab(undefined), false);
});

// ── ProgressStore: clock minutes persist ───────────────────────────────

import { loadProgress, writeProgress, defaultSettings } from '../src/systems/ProgressStore';

test('save: clock minutes round-trip; bad values fall back to the preset anchor', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const progress = { version: 3 as const, cash: 15000, courierCompleted: false, neighborhood: loadProgress(storage).progress.neighborhood, settings: { ...defaultSettings(), clockMinutes: 22 * 60 + 5, timeOfDay: 'night' as const } };
  assert.equal(writeProgress(storage, progress), true);
  assert.equal(loadProgress(storage).progress.settings.clockMinutes, 22 * 60 + 5);
  assert.equal(loadProgress(storage).progress.settings.timeOfDay, 'night');
  // An out-of-range clock is normalised to its preset anchor (10:00) on write…
  const bad = { ...progress, settings: { ...progress.settings, clockMinutes: 9999, timeOfDay: 'morning' as const } };
  assert.equal(writeProgress(storage, bad), true);
  assert.equal(loadProgress(storage).progress.settings.clockMinutes, 10 * 60);
  // …and a hand-edited bad value in storage falls back the same way on load.
  store.set('ncr-drive-career-v1', JSON.stringify({ ...bad, settings: { ...bad.settings, clockMinutes: -30 } }));
  assert.equal(loadProgress(storage).progress.settings.clockMinutes, 10 * 60);
});

import { TrafficSystem } from '../src/systems/TrafficSystem';
import { CollisionWorld } from '../src/core/CollisionWorld';
import { InteractionSystem } from '../src/systems/InteractionSystem';
import { PlayerController } from '../src/player/PlayerController';
import { VehicleController } from '../src/vehicle/VehicleController';
import { VEHICLE_SPECS } from '../src/vehicle/VehicleSpec';

test('traffic: setActiveLimit parks surplus cars in place and can raise them again', () => {
  const traffic = new TrafficSystem(4, { mixed: true });
  const world = new CollisionWorld();
  assert.equal(traffic.currentActiveLimit, 4);
  traffic.setActiveLimit(1);
  assert.equal(traffic.currentActiveLimit, 1);
  const before = traffic.cars.map((c) => ({ ...c.position }));
  for (let i = 0; i < 120; i++) traffic.update(1 / 60, world, []);
  // Car 0 drove on; cars 1-3 never moved (held, speed 0).
  assert.ok(Math.hypot(traffic.cars[0].position.x - before[0].x, traffic.cars[0].position.z - before[0].z) > 1);
  for (let i = 1; i < 4; i++) {
    assert.deepEqual(traffic.cars[i].position, before[i]);
    assert.equal(traffic.cars[i].speed, 0);
  }
  traffic.setActiveLimit(4);
  for (let i = 0; i < 120; i++) traffic.update(1 / 60, world, []);
  assert.ok(Math.hypot(traffic.cars[2].position.x - before[2].x, traffic.cars[2].position.z - before[2].z) > 1);
});

test('traffic: police cars leave their lanes and close on the pursuit target', () => {
  const traffic = new TrafficSystem(3, { mixed: true });
  const world = new CollisionWorld();
  const target = { x: 200, z: 200 };
  traffic.setPolice(2, target);
  assert.equal(traffic.policeCount, 2);
  assert.deepEqual(traffic.policeIndices(), [0, 1]);
  assert.equal(traffic.isPolice(2), false);
  const d0 = Math.hypot(traffic.cars[0].position.x - target.x, traffic.cars[0].position.z - target.z);
  const d2 = Math.hypot(traffic.cars[2].position.x - target.x, traffic.cars[2].position.z - target.z);
  for (let i = 0; i < 600; i++) traffic.update(1 / 60, world, []);
  const d0After = Math.hypot(traffic.cars[0].position.x - target.x, traffic.cars[0].position.z - target.z);
  assert.ok(d0After < d0 - 50, `police car closed from ${d0.toFixed(0)}m to ${d0After.toFixed(0)}m`);
  assert.ok(traffic.cars[0].speed > 0);
  // The non-police car kept lane-following, not chasing.
  const d2After = Math.hypot(traffic.cars[2].position.x - target.x, traffic.cars[2].position.z - target.z);
  assert.ok(Math.abs(d2After - d2) < d0 - d0After);
  // Clearing police returns the cars to lane traffic.
  traffic.setPolice(0, null);
  assert.equal(traffic.policeCount, 0);
});

test('traffic: police are exempt from the density hold', () => {
  const traffic = new TrafficSystem(3, { mixed: true });
  const world = new CollisionWorld();
  traffic.setActiveLimit(1);
  traffic.setPolice(2, { x: 300, z: 0 });
  const before = traffic.cars.map((c) => ({ ...c.position }));
  for (let i = 0; i < 120; i++) traffic.update(1 / 60, world, []);
  assert.ok(Math.hypot(traffic.cars[1].position.x - before[1].x, traffic.cars[1].position.z - before[1].z) > 0.5);
  assert.deepEqual(traffic.cars[2].position, before[2]); // held, not police
});

// ── Pedestrians: Noida footpaths join MG Road / CP ring (Phase 1 pass) ────

import { StreetPeople } from '../src/people/StreetPeople';

test('pedestrians: noida strollers walk the Outer Ring Road footpaths and stay off the carriageway', () => {
  const scene = new THREE.Scene();
  const street = new StreetPeople(scene, 'balanced');
  const noida = street.people.filter((p) => p.area === 'noida');
  assert.equal(noida.length, 3);
  assert.ok(noida.every((p) => p.id.startsWith('noida-stroller-')));
  // MG Road + CP ring counts are unchanged by the new area.
  assert.equal(street.people.filter((p) => p.area === 'mg-road').length, 4);
  assert.equal(street.people.filter((p) => p.area === 'cp-ring').length, 4);
  const world = new CollisionWorld();
  for (let i = 0; i < 3600; i++) street.update(1 / 60, world, [], { x: 2000, z: 1000 });
  // After a minute of walking, every Noida stroller is still on a footpath
  // band (within 2.5 m of its pavement segment) or inside the midpoint
  // zebra corridor (within 3.5 m of the crossing line) — never on the road.
  const segDist = (p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
  };
  for (const p of noida) {
    const onPath = segDist(p.position, p.route!.a, p.route!.b) <= 2.5;
    const crossing = segDist(p.position, p.mouth!, p.mouthOther!) <= 3.5;
    assert.ok(onPath || crossing, `${p.id} at (${p.position.x.toFixed(1)}, ${p.position.z.toFixed(1)}) off its footpath`);
  }
});

// ── On-foot: enter / exit / walk / re-enter anywhere (free roam) ─────────

test('on-foot: drive, exit, walk away on foot, re-enter the same car', () => {
  const world = new CollisionWorld();
  const car = new VehicleController(VEHICLE_SPECS[0]);
  car.position = { x: 0, z: 0 };
  car.yaw = 0;
  const player = new PlayerController();
  const interaction = new InteractionSystem(player, car, world, () => []);
  player.teleport({ x: interaction.door.x - 0.4, z: interaction.door.z });
  assert.equal(interaction.available, true);
  assert.equal(interaction.interact(), true);
  for (let i = 0; i < 80; i++) interaction.update(1 / 60);
  assert.equal(car.driving, true);
  assert.equal(player.active, false);
  // Exit: car is stopped, door is clear.
  assert.equal(interaction.available, true);
  assert.equal(interaction.interact(), true);
  for (let i = 0; i < 80; i++) interaction.update(1 / 60);
  assert.equal(car.driving, false);
  assert.equal(player.active, true);
  assert.equal(car.owner, 'parked');
  // Walk 30 m on foot, away from the car, on the open world (no market bounds).
  const exitSpot = { ...player.position };
  for (let i = 0; i < 600; i++) player.update(1 / 120, { x: 0, z: 1, sprint: true, jump: false }, 0, world, car.collider, []);
  assert.ok(Math.hypot(player.position.x - exitSpot.x, player.position.z - exitSpot.z) > 25);
  assert.ok(player.speed > 5); // sprint pace, not a stroll
  // Walk back to the door and get in again.
  player.teleport({ x: interaction.door.x - 0.4, z: interaction.door.z });
  assert.equal(interaction.available, true);
  assert.equal(interaction.interact(), true);
  for (let i = 0; i < 80; i++) interaction.update(1 / 60);
  assert.equal(car.driving, true);
});
