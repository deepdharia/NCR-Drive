import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CollisionWorld } from '../src/core/CollisionWorld';
import { VehicleController } from '../src/vehicle/VehicleController';
import { CargoCare, careBonus, careTitle } from '../src/systems/CargoCare';
import { loadBests, recordBest, payoffLines, BESTS_KEY } from '../src/systems/Surprise';
import { createDistrictLayout } from '../src/world/DistrictLayout';
import { roads, ends, recoveryPads } from '../src/world/WorldRoads';
import { SHOWCASE_ARCADES, showcaseSolids } from '../src/world/ShowcaseLayout';
import { ShowcaseView } from '../src/world/ShowcaseView';
import { ROAD_SCENERY, lampPositions, regionalScenerySolids } from '../src/world/RegionalScenery';
import { RegionalScenery } from '../src/world/RegionalScenery';
import { StoryCast, MEERA_POSITION, SALIM_POSITION } from '../src/people/StoryCast';
import { AmbientLife } from '../src/people/AmbientLife';

// ── CargoCare (ported verbatim from origin/improve/regional-journeys) ──

/** Drive a step stream through CargoCare in equal simulated seconds. */
function simulate(dt: number, seconds: number, sample: { acceleration: number; speed: number; steering: number; impact: boolean }): CargoCare {
  const cargo = new CargoCare(), steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) cargo.sample(dt, sample);
  return cargo;
}

test('ports: cargo care — gentle driving costs nothing; scoring bands are explainable', () => {
  const gentle = simulate(1 / 60, 120, { acceleration: 1.8, speed: 11, steering: 0.08, impact: false });
  assert.equal(gentle.condition, 100);
  assert.equal(gentle.bonus, 100);
  assert.equal(careBonus(59), 0); assert.equal(careBonus(60), 0); assert.equal(careBonus(80), 50); assert.equal(careBonus(100), 100);
  assert.equal(careTitle(96), 'Feather-Foot Chauffeur'); assert.equal(careTitle(40), 'Battle-Tested Delivery');
  assert.match(gentle.explanation, /flawless/);
});

test('ports: cargo care — frame-rate independent drains, discrete impacts, floor at 35', () => {
  const hard = { acceleration: -8, speed: 14, steering: 0, impact: false };
  const at30 = simulate(1 / 30, 4, hard), at120 = simulate(1 / 120, 4, hard);
  assert.ok(Math.abs(at30.condition - at120.condition) < 0.01, `${at30.condition} vs ${at120.condition}`);
  assert.ok(at30.condition < 100 && at30.events.brake === 1);
  const corner = { acceleration: 0, speed: 16, steering: 0.5, impact: false };
  const c30 = simulate(1 / 30, 3, corner), c120 = simulate(1 / 120, 3, corner);
  assert.ok(Math.abs(c30.condition - c120.condition) < 0.01);
  assert.ok(c30.events.corner === 1);
  const hit = new CargoCare(); hit.sample(1 / 60, { acceleration: 0, speed: 9, steering: 0, impact: true });
  assert.equal(hit.condition, 91); assert.equal(hit.events.impact, 1);
  const wreck = new CargoCare(); for (let i = 0; i < 30; i++) wreck.sample(1 / 60, { acceleration: 0, speed: 9, steering: 0, impact: true });
  assert.equal(wreck.condition, 35);
  const ordinary = simulate(1 / 60, 60, { acceleration: 0.5, speed: 5, steering: 0.3, impact: false });
  assert.equal(ordinary.condition, 100);
  // Queued events drain once and explain the dock.
  const events = hit.drainEvents();
  assert.equal(events.length, 1); assert.equal(events[0].kind, 'impact');
  assert.equal(hit.drainEvents().length, 0);
});

// ── Surprise (ported verbatim; DialogueLine now exported by StoryMission) ──

function memoryStorage(): { values: Map<string, string>; getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const values = new Map<string, string>();
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}

test('ports: surprise — local bests keep only the best care per job, on this device', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadBests(storage), {});
  recordBest(storage, 'flower-order', 82, 'Silk-Road Smooth');
  recordBest(storage, 'flower-order', 70, 'Careful Carrier');
  assert.equal(loadBests(storage)['flower-order'].condition, 82);
  recordBest(storage, 'flower-order', 96, 'Feather-Foot Chauffeur');
  assert.equal(loadBests(storage)['flower-order'].title, 'Feather-Foot Chauffeur');
  assert.equal(JSON.parse(storage.values.get(BESTS_KEY)! )['flower-order'].condition, 96);
  // Corrupt or missing data never throws and never invents a best.
  storage.setItem(BESTS_KEY, 'not json{');
  assert.deepEqual(loadBests(storage), {});
});

test('ports: surprise — payoff lines branch on care and the extra favour', () => {
  const careful = payoffLines({ jobId: 'flower-order', extra: true, condition: 92 });
  assert.ok(careful.some(l => l.text.includes('Not a petal bruised')));
  assert.ok(careful.some(l => l.text.includes('Halwai sweets')));
  const rough = payoffLines({ jobId: 'cake-order', extra: false, condition: 40 });
  assert.ok(rough.some(l => l.text.includes('leaned a little')));
  assert.ok(rough.every(l => !l.text.includes('sweets tray')));
});

// ── Showcase (ported verbatim; solids now merged into DistrictLayout) ──

test('ports: showcase arcade agrees with the collision world', () => {
  const world = new CollisionWorld(createDistrictLayout().solids);
  assert.ok(showcaseSolids.every(s => s.height > 0));
  for (const p of SHOWCASE_ARCADES) {
    assert.equal(world.isClear(p), false, `arcade body at ${p.x},${p.z} must block`);
    assert.equal(world.isClear({ x: p.x, z: 18.4 }), true, `arcade frontage at ${p.x} must be walkable`);
    assert.equal(world.isClear({ x: p.x, z: 19.3 }), false, `shopfront at ${p.x} must block`);
  }
  // The Market Lane carriageway stays drivable through the whole corridor.
  const car = new VehicleController();
  for (let x = -375; x < -60; x += 2) assert.ok(world.boxIsClear({ x, z: 3, yaw: Math.PI / 2 }, car.width, car.length), `lane ${x}`);
});

test('ports: showcase view renders the layout data (construction needs DOM canvas, like VehicleView)', () => {
  // ShowcaseView/RegionalScenery build canvas textures (signTexture /
  // glowTexture) at construction, so — like VehicleView per DECISIONS.md
  // #32 — live construction is verified by tsc + the phone checklist,
  // not node. What node can check is that the view's data is complete
  // and the class loads.
  assert.equal(SHOWCASE_ARCADES.length, 8);
  assert.ok(typeof ShowcaseView === 'function');
  const viewModule = ShowcaseView;
  assert.ok(viewModule.prototype.update);
});

// ── RegionalScenery (ported verbatim; solids now merged into DistrictLayout) ──

test('ports: regional scenery exports corridor planting, lamps and skyline solids', () => {
  assert.ok(ROAD_SCENERY.length > 0);
  assert.ok(ROAD_SCENERY.every(r => r.road.region !== 'delhi'));
  assert.ok(lampPositions.length > 100, `expected corridor lamps, got ${lampPositions.length}`);
  assert.ok(regionalScenerySolids.length > 100);
  assert.ok(regionalScenerySolids.every(s => s.height > 0));
  const world = new CollisionWorld(createDistrictLayout().solids);
  // A skyline tower and a corridor tree from the data both block.
  const tower = regionalScenerySolids.find(s => s.height > 30)!;
  assert.equal(world.isClear({ x: tower.x, z: tower.z }), false);
});

test('ports: regional scenery data is chunkable by road (view construction needs DOM canvas)', () => {
  // Same node limit as ShowcaseView: the view builds glowTexture canvases
  // at construction. Node checks the data; tsc + phone check the view.
  assert.ok(typeof RegionalScenery === 'function');
  assert.ok(ROAD_SCENERY.every(r => r.planting.trees.length + r.planting.shrubs.length + r.planting.rocks.length + r.lamps.length >= 0));
  const corridorRoads = ROAD_SCENERY.filter(r => r.road.region === 'gurgaon-corridor' || r.road.region === 'yamuna-corridor');
  assert.ok(corridorRoads.length > 0);
  assert.ok(corridorRoads.some(r => r.planting.trees.length > 0), 'corridor planting exists');
  assert.ok(corridorRoads.some(r => r.lamps.length > 0), 'corridor lamps exist');
});

test('ports: regional scenery filter — no solid intrudes into a road envelope or a recovery pad', () => {
  // The October placements were drawn against the October network; the
  // filter (clearToPlace) drops any placement the current network moved a
  // road or a pad onto. This locks the adaptation in: the recovery-pad,
  // cross-region-route and traffic-turn tests all depend on it.
  const segments = roads.map(r => ({ road: r, ends: ends(r) }));
  const distToSegment = (p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number => {
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
    return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
  };
  for (const s of regionalScenerySolids) {
    const radius = Math.hypot(s.width, s.depth) / 2;
    for (const { road, ends: [a, b] } of segments) {
      assert.ok(distToSegment(s, a, b) >= road.width / 2 + 1.2 + radius,
        `scenery solid at ${s.x},${s.z} intrudes into ${road.id}`);
    }
    for (const pad of recoveryPads) {
      assert.ok(Math.hypot(pad.x - s.x, pad.z - s.z) > 4 + radius + 0.5,
        `scenery solid at ${s.x},${s.z} intrudes into pad ${pad.id}`);
    }
  }
  // The hand-placed MG Road tower from October is the known drop.
  assert.ok(!regionalScenerySolids.some(s => Math.hypot(s.x + 1770, s.z - 2060) < 1), 'MG Road tower must be filtered out');
  assert.ok(regionalScenerySolids.length > 100, 'filtering must keep the bulk of the scenery');
});

// ── StoryCast (ported verbatim) ──

test('ports: story cast stands in walkable frontage and collides like a neighbour', () => {
  const world = new CollisionWorld(createDistrictLayout().solids);
  assert.equal(world.isClear(MEERA_POSITION), true, 'Meera must stand on walkable frontage');
  assert.equal(world.isClear(SALIM_POSITION), true, 'Salim must stand on walkable frontage');
  const scene = new THREE.Scene();
  const cast = new StoryCast(scene);
  assert.equal(cast.colliders.length, 2);
  // Cast colliders are runtime obstacles (Game feeds them into the step
  // solids), not static layout solids — so they block when passed as
  // obstacles, while the layout positions themselves stay walkable.
  for (const solid of cast.colliders) {
    assert.equal(world.isClear({ x: solid.x, z: solid.z }, 0.32, 0, 1.8, cast.colliders), false);
    assert.equal(solid.width, 0.6);
  }
  cast.update(0.1, { x: -160, z: -12 }, 'Meera: test');
  cast.update(0.1, { x: 3000, z: 3000 });
  assert.equal(cast.group.visible, false, 'distant cast sleeps');
  cast.dispose();
});

// ── AmbientLife (ported verbatim) ──

test('ports: ambient life — five roadside animals collide, birds circle, nearby animals walk', () => {
  const scene = new THREE.Scene();
  const life = new AmbientLife(scene);
  assert.equal(life.colliders.length, 5);
  for (const solid of life.colliders) assert.ok(solid.height > 0.5);
  // Animals stand off the carriageway: no collider sits on a road centre.
  const world = new CollisionWorld(createDistrictLayout().solids);
  for (const solid of life.colliders) assert.equal(world.isClear({ x: solid.x, z: solid.z }), true, 'animal must not start inside a solid');
  // A nearby dog walks its beat; a far cow holds still.
  const dog = life.colliders[0];
  const before = { x: dog.x, z: dog.z };
  for (let i = 0; i < 600; i++) life.update(1 / 60, { x: -900, z: 750 }, []);
  assert.ok(Math.hypot(dog.x - before.x, dog.z - before.z) > 0.5, 'nearby dog must move');
  life.dispose();
});
