import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildVehicleBody, estimateTriangleCount, getVehicleBodyParts,
  TRAFFIC_BODY_KINDS,
} from '../src/world/VehicleBodies';
import type { VehicleBodyKind } from '../src/world/VehicleBodies';
import { mergeStaticMeshes } from '../src/rendering/MeshUtils';
import { collectVehicleLampMaterials } from '../src/rendering/NightLamps';
import { StreetPeople } from '../src/people/StreetPeople';
import { LocalPopulation } from '../src/people/LocalPopulation';
import { CLUSTERS } from '../src/world/ClusterData';
import { CollisionWorld } from '../src/core/CollisionWorld';
import type { Solid } from '../src/core/CollisionWorld';
import { VehicleController } from '../src/vehicle/VehicleController';
import { VEHICLE_SPECS } from '../src/vehicle/VehicleSpec';
import { PlayerController } from '../src/player/PlayerController';
import { InteractionSystem } from '../src/systems/InteractionSystem';

/** Open-world Phase 6 (perf pass) — Worker A.
 *
 * Two halves: (1) the vehicle-body draw-call merge — meshes inside each
 * wheel spin group and each steering spin group merged per material, with
 * triangle counts byte-identical to before the merge; (2) the 120 Hz
 * GC-churn fixes that ARE node-testable (fillColliders identity/parity,
 * leaveSeat running on the prebuilt car solids, InteractionSystem
 * consuming a reused supplier array synchronously).
 *
 * Honest scoping note (same as the Phase 6 record): `new Game()` cannot
 * run in node — it needs DOM + WebGLRenderer — so the Game.ts scratch
 * arrays (interactionSolids / recoverSolids / standScratch, the
 * detectImpactOffense + nearbySeat loop rewrites) are covered by
 * `tsc --noEmit` / `npm run build` and by the full suite staying green,
 * not by a direct node test. The StreetPeople `angles.map` allocation
 * from PERF_AFTER §2.3 was already gone at this HEAD (AVOID_OFFSETS loop
 * + motionScratch, landed in an earlier open-world phase); what this
 * phase fixed there is the leaveSeat `cars.map` per call and the
 * per-frame baraat-anchor spread. */

function countMeshes(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => { if (o instanceof THREE.Mesh) n++; });
  return n;
}

function spinMeshCount(group: THREE.Group): number {
  let n = 0;
  group.traverse((o) => { if (o instanceof THREE.Mesh) n++; });
  return n;
}

/** Measured BEFORE this phase (node, HEAD 8793cf5) — the merge must not
 * change geometry, only mesh count. */
const TRIS_BEFORE: Record<VehicleBodyKind, { detailed: number; simple: number }> = {
  'compact-hatch': { detailed: 4320, simple: 3256 },
  'mini-hatch': { detailed: 4320, simple: 3256 },
  'boxy-offroader': { detailed: 4656, simple: 3592 },
  'mid-suv': { detailed: 4428, simple: 3364 },
  'large-suv': { detailed: 4452, simple: 3388 },
  'sedan-generic': { detailed: 4320, simple: 3256 },
  auto: { detailed: 1964, simple: 1868 },
  bus: { detailed: 3020, simple: 2656 },
  bike: { detailed: 1068, simple: 1036 },
  truck: { detailed: 2744, simple: 2428 },
};

/** Measured AFTER this phase (node) — the improvement, locked in. */
const MESHES_AFTER: Record<VehicleBodyKind, { detailed: number; simple: number }> = {
  'compact-hatch': { detailed: 30, simple: 21 },
  'mini-hatch': { detailed: 30, simple: 21 },
  'boxy-offroader': { detailed: 30, simple: 21 },
  'mid-suv': { detailed: 30, simple: 21 },
  'large-suv': { detailed: 30, simple: 21 },
  'sedan-generic': { detailed: 30, simple: 21 },
  auto: { detailed: 20, simple: 17 },
  bus: { detailed: 22, simple: 19 },
  bike: { detailed: 15, simple: 14 },
  truck: { detailed: 24, simple: 21 },
};

const CAR_KINDS: VehicleBodyKind[] = [
  'compact-hatch', 'mini-hatch', 'boxy-offroader', 'mid-suv', 'large-suv', 'sedan-generic',
];

test('wheel + steering merge: mesh counts drop, triangle counts are byte-identical to before', () => {
  for (const kind of TRAFFIC_BODY_KINDS) {
    const detailed = buildVehicleBody(kind, 0x315c72, { detailed: true });
    const simple = buildVehicleBody(kind, 0x315c72, { detailed: false });
    assert.equal(countMeshes(detailed), MESHES_AFTER[kind].detailed, `${kind} detailed meshes`);
    assert.equal(countMeshes(simple), MESHES_AFTER[kind].simple, `${kind} simple meshes`);
    assert.equal(estimateTriangleCount(detailed), TRIS_BEFORE[kind].detailed, `${kind} detailed tris changed by the merge`);
    assert.equal(estimateTriangleCount(simple), TRIS_BEFORE[kind].simple, `${kind} simple tris changed by the merge`);
    assert.ok(estimateTriangleCount(detailed) < 15000, `${kind}: 15k tri budget`);
    // eslint-disable-next-line no-console
    console.log(`  ${kind}: detailed ${MESHES_AFTER[kind].detailed} meshes / ${TRIS_BEFORE[kind].detailed} tris (was ${kind === 'bike' ? 25 : kind === 'auto' ? 35 : kind === 'bus' ? 45 : kind === 'truck' ? 47 : 53}), simple ${MESHES_AFTER[kind].simple} meshes`);
  }
});

test('every wheel spin group holds exactly 3 merged meshes (rubber / chrome / dark)', () => {
  for (const kind of TRAFFIC_BODY_KINDS) {
    const parts = getVehicleBodyParts(buildVehicleBody(kind, 0x315c72, { detailed: true }))!;
    for (const wheel of parts.wheels) {
      assert.equal(spinMeshCount(wheel.spin), 3, `${kind}: wheel spin meshes`);
      const names = new Set<string>();
      wheel.spin.traverse((o) => { if (o instanceof THREE.Mesh) names.add((o.material as THREE.Material).name); });
      assert.deepEqual([...names].sort(), ['Alloy and chrome', 'Dark trim', 'Rubber and trim'], `${kind}: wheel materials`);
    }
  }
});

test('steering still articulates: car/bus/truck spin groups merge to 2 meshes, handlebars untouched', () => {
  for (const kind of CAR_KINDS) {
    const parts = getVehicleBodyParts(buildVehicleBody(kind, 0x315c72, { detailed: true }))!;
    assert.ok(parts.steeringWheel, `${kind}: steering wheel`);
    assert.equal(spinMeshCount(parts.steeringWheel!), 2, `${kind}: steering spin meshes (rim + spokes+hub)`);
  }
  for (const kind of ['bus', 'truck'] as const) {
    const parts = getVehicleBodyParts(buildVehicleBody(kind, 0x315c72, { detailed: true }))!;
    assert.equal(spinMeshCount(parts.steeringWheel!), 2, `${kind}: steering spin meshes`);
  }
  // Auto handlebar: bar (chrome) + 2 grips (rubber) — different materials,
  // nothing to merge with; bike handlebar is a single bar. Both stay as-is.
  const auto = getVehicleBodyParts(buildVehicleBody('auto', 0x315c72, { detailed: true }))!;
  assert.equal(spinMeshCount(auto.steeringWheel!), 3, 'auto handlebar meshes (unmerged by design)');
  const bike = getVehicleBodyParts(buildVehicleBody('bike', 0x315c72, { detailed: true }))!;
  assert.equal(spinMeshCount(bike.steeringWheel!), 1, 'bike handlebar meshes');
});

test('doors stay unmerged (panel / window / handle are three materials) but still articulate', () => {
  const parts = getVehicleBodyParts(buildVehicleBody('compact-hatch', 0x315c72, { detailed: true }))!;
  assert.equal(parts.doors.length, 2, 'two front-door pivots');
  for (const door of parts.doors) {
    assert.equal(spinMeshCount(door.pivot), 3, 'door meshes');
    const names = new Set<string>();
    door.pivot.traverse((o) => { if (o instanceof THREE.Mesh) names.add((o.material as THREE.Material).name); });
    assert.equal(names.size, 3, 'door meshes share no material, so no merge is possible');
  }
});

test('merged groups still animate: rotating a spin / pivot / steering group moves its meshes', () => {
  const group = buildVehicleBody('compact-hatch', 0x315c72, { detailed: true });
  const parts = getVehicleBodyParts(group)!;
  group.updateMatrixWorld(true);
  const worldOf = (o: THREE.Object3D): string => o.matrixWorld.elements.join(',');
  // Wheel spin.
  const wheelMesh = parts.wheels[0].spin.children.find((c) => c instanceof THREE.Mesh)! as THREE.Mesh;
  const beforeWheel = worldOf(wheelMesh);
  parts.wheels[0].spin.rotation.x = 1.0;
  parts.wheels[0].pivot.rotation.y = 0.4;
  group.updateMatrixWorld(true);
  assert.notEqual(worldOf(wheelMesh), beforeWheel, 'wheel spin/pivot rotation reaches the merged meshes');
  // Door pivot.
  const doorMesh = parts.doors[0].pivot.children.find((c) => c instanceof THREE.Mesh)! as THREE.Mesh;
  const beforeDoor = worldOf(doorMesh);
  parts.doors[0].pivot.rotation.y = 0.5;
  group.updateMatrixWorld(true);
  assert.notEqual(worldOf(doorMesh), beforeDoor, 'door pivot rotation reaches its meshes');
  // Steering spin.
  const steerMesh = parts.steeringWheel!.children.find((c) => c instanceof THREE.Mesh)! as THREE.Mesh;
  const beforeSteer = worldOf(steerMesh);
  parts.steeringWheel!.rotation.z = 0.5;
  group.updateMatrixWorld(true);
  assert.notEqual(worldOf(steerMesh), beforeSteer, 'steering rotation reaches the merged meshes');
  // Lamp contract survives the merge (NightLamps collects by material name).
  const collected = collectVehicleLampMaterials([group]);
  assert.ok(collected.headlamps.length >= 1, 'headlamps still collectable');
  assert.ok(collected.tails.length >= 1, 'tails still collectable');
});

test('merged wheel/steering meshes keep castShadow and do NOT gain receiveShadow (no look change)', () => {
  const parts = getVehicleBodyParts(buildVehicleBody('compact-hatch', 0x315c72, { detailed: true }))!;
  for (const wheel of parts.wheels) {
    wheel.spin.traverse((o) => {
      if (o instanceof THREE.Mesh) { assert.equal(o.castShadow, true); assert.equal(o.receiveShadow, false, 'wheel merged mesh must not receive shadows'); }
    });
  }
  parts.steeringWheel!.traverse((o) => {
    if (o instanceof THREE.Mesh) { assert.equal(o.castShadow, true); assert.equal(o.receiveShadow, false); }
  });
  // The static coachwork batches still receive shadows, as before.
  let bodyReceived = false;
  parts.body.traverse((o) => { if (o instanceof THREE.Mesh && o.receiveShadow) bodyReceived = true; });
  assert.ok(bodyReceived, 'static body batches still receive shadows');
});

test('mergeStaticMeshes receiveShadow option defaults to true (existing callers unchanged)', () => {
  const group = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedMat);
  b.position.x = 2;
  group.add(a, b);
  mergeStaticMeshes(group);
  assert.equal(group.children.length, 1, 'two same-material boxes merge to one');
  assert.equal((group.children[0] as THREE.Mesh).receiveShadow, true, 'default receives shadows');
  const group2 = new THREE.Group();
  const c = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  group2.add(c);
  mergeStaticMeshes(group2, { receiveShadow: false });
  assert.equal((group2.children[0] as THREE.Mesh).receiveShadow, false, 'opt-out respected');
});

test('StreetPeople.fillColliders reuses the same Solid objects and matches the getter set', () => {
  const sp = new StreetPeople(new THREE.Scene(), 'balanced');
  const out1: Solid[] = [];
  sp.fillColliders(out1);
  assert.ok(out1.length > 0, 'non-vendor people present');
  const out2: Solid[] = [];
  sp.fillColliders(out2);
  assert.equal(out2.length, out1.length, 'same set on a second fill');
  for (let i = 0; i < out1.length; i++) assert.equal(out2[i], out1[i], 'fillColliders returns the cached Solid, not a fresh object');
  // Parity with the (allocating) getter: same people, same positions.
  const got = sp.colliders;
  assert.equal(got.length, out1.length, 'getter and fillColliders agree on count');
  for (let i = 0; i < got.length; i++) {
    assert.equal(got[i].x, out1[i].x, 'same x');
    assert.equal(got[i].z, out1[i].z, 'same z');
  }
  // Moving a person refreshes the cached solid in place (no new object).
  const person = sp.people.find((p) => p.state !== 'vendor')!;
  person.position.x += 5;
  person.position.z -= 3;
  const out3: Solid[] = [];
  sp.fillColliders(out3);
  const moved = out3.find((s) => s.x === person.position.x && s.z === person.position.z);
  assert.ok(moved, 'cached solid follows the person');
  assert.equal(out3.length, out1.length, 'still the same set');
});

test('LocalPopulation.fillColliders reuses the same Solid objects and matches the getter set', () => {
  const pop = new LocalPopulation(new THREE.Scene(), CLUSTERS[0].population, 'test');
  const out1: Solid[] = [];
  pop.fillColliders(out1);
  assert.ok(out1.length > 0, 'non-vendor people present');
  const out2: Solid[] = [];
  pop.fillColliders(out2);
  assert.equal(out2.length, out1.length, 'same set on a second fill');
  for (let i = 0; i < out1.length; i++) assert.equal(out2[i], out1[i], 'fillColliders returns the cached Solid, not a fresh object');
  const got = pop.colliders;
  assert.equal(got.length, out1.length, 'getter and fillColliders agree on count');
  for (let i = 0; i < got.length; i++) {
    assert.equal(got[i].x, out1[i].x, 'same x');
    assert.equal(got[i].z, out1[i].z, 'same z');
  }
});

test('fillColliders output is the same collision set the old getter passed to isClear', () => {
  const world = new CollisionWorld();
  const sp = new StreetPeople(new THREE.Scene(), 'balanced');
  const person = sp.people.find((p) => p.state !== 'vendor')!;
  const filled: Solid[] = [];
  sp.fillColliders(filled);
  const atPerson = { x: person.position.x, z: person.position.z };
  assert.equal(world.isClear(atPerson, 0.32, 0, 1.8, sp.colliders), false, 'getter set blocks the person spot');
  assert.equal(world.isClear(atPerson, 0.32, 0, 1.8, filled), false, 'filled set blocks the person spot');
  assert.equal(world.isClear({ x: atPerson.x + 50, z: atPerson.z + 50 }, 0.32, 0, 1.8, filled), true, 'far spot stays clear');
});

test('StreetPeople.update leaveSeat consults the prebuilt car solids (blocked exits hold, clear exits release)', () => {
  const world = new CollisionWorld();
  const sp = new StreetPeople(new THREE.Scene(), 'balanced');
  // A market adult (non-stroller) in 'drink', far from the focus so the
  // not-visible branch — the per-frame leaveSeat path — runs.
  const person = sp.people.find((p) => !p.stroller && p.state !== 'vendor')!;
  const far = { x: 1000, z: 1000 };
  person.state = 'drink';
  person.position = { x: 0, z: 0 };
  sp.update(0.1, world, [], far, undefined, 'balanced');
  assert.equal(person.state, 'leave', 'clear exits: drinker leaves the seat');
  // Same setup, but a car parked on every exit (exits are p.position ±
  // the 0.8 / ±1.3 offsets in leaveSeat) — the drinker must stay seated.
  person.state = 'drink';
  person.position = { x: 0, z: 0 };
  const cars = [
    { x: 0, z: 0.8 }, { x: -1.3, z: 0.8 }, { x: 1.3, z: 0.8 },
  ].map((at) => {
    const car = new VehicleController(VEHICLE_SPECS[0]);
    car.position = { ...at };
    return car;
  });
  sp.update(0.1, world, cars, far, undefined, 'balanced');
  assert.equal(person.state, 'drink', 'blocked exits: drinker stays seated (car solids consulted)');
});

test('LocalPopulation.update leaveSeat consults the prebuilt car solids', () => {
  const world = new CollisionWorld();
  const spec = CLUSTERS[0].population;
  const pop = new LocalPopulation(new THREE.Scene(), spec, 'test');
  const person = pop.people.find((p) => p.state !== 'vendor')!;
  const far = { x: 1000, z: 1000 };
  person.state = 'drink';
  person.seat = spec.seats[0].id;
  person.position = { x: spec.seats[0].x, z: spec.seats[0].z };
  pop.update(0.1, world, [], far, undefined, 'balanced');
  assert.equal(person.state, 'leave', 'clear exits: drinker leaves the seat');
  // Block all three exits (computed from the seat, as leaveSeat does).
  person.state = 'drink';
  person.seat = spec.seats[0].id;
  person.position = { x: spec.seats[0].x, z: spec.seats[0].z };
  const seat = spec.seats[0];
  const facing = { x: Math.sin(seat.yaw), z: Math.cos(seat.yaw) };
  const side = { x: Math.cos(seat.yaw), z: -Math.sin(seat.yaw) };
  const cars = [0, -1.3, 1.3].map((o) => {
    const car = new VehicleController(VEHICLE_SPECS[0]);
    car.position = { x: seat.x + facing.x * 0.8 + side.x * o, z: seat.z + facing.z * 0.8 + side.z * o };
    return car;
  });
  pop.update(0.1, world, cars, far, undefined, 'balanced');
  assert.equal(person.state, 'drink', 'blocked exits: drinker stays seated (car solids consulted)');
});

test('InteractionSystem consumes a reused obstacles array synchronously (the Game scratch precondition)', () => {
  const player = new PlayerController();
  const car = new VehicleController(VEHICLE_SPECS[0]);
  const shared: Solid[] = [];
  const sys = new InteractionSystem(player, car, new CollisionWorld(), () => shared);
  player.teleport(sys.door);
  car.speed = 0;
  // Block the door with the shared array's current contents.
  shared.push({ x: sys.door.x, z: sys.door.z, width: 2, depth: 2, height: 2, yaw: 0 });
  assert.equal(sys.interact(), false, 'blocked door refuses entry');
  assert.match(sys.message, /Door blocked/);
  // Same array object, emptied in place: the next call must see the change.
  shared.length = 0;
  assert.equal(sys.interact(), true, 'cleared door allows entry with the same reused array');
});
