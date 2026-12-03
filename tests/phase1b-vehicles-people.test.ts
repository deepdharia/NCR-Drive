import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import {
  buildVehicleBody, estimateTriangleCount, getVehicleBodyParts,
} from '../src/world/VehicleBodies';
import type { VehicleBodyKind } from '../src/world/VehicleBodies';
import {
  VEHICLE_MODEL_SLOTS,
  checkModelTriangleBudget,
  parseVehicleModelManifest,
  resolveVehicleModel,
} from '../src/vehicle/VehicleModelRegistry';
import {
  getInstalledVehicleModel,
  loadVehicleModels,
  resetVehicleModelsForTest,
  vehicleModelIssues,
} from '../src/vehicle/VehicleModelLoader';
import { vehicleLodTier, peopleLodTier } from '../src/vehicle/VehicleLod';
import {
  applySharedEnvironment,
  applyVehiclePbr,
  skyGradientLuminance,
  skyGradientStops,
} from '../src/rendering/VehicleEnvironment';
import {
  chooseMixamoPositionScale,
  loadMixamoClips,
  parseMixamoManifest,
  retargetMixamoClip,
} from '../src/people/MixamoClips';
import {
  HumanoidView,
  installMixamoClips,
  mixamoOverrideFor,
  resetMixamoOverridesForTest,
} from '../src/people/HumanoidView';

/** Phase 1B (real cars + real people): model registry / fallback, triangle
 * budgets, LOD tiers, PBR env helpers, Mixamo manifest + retarget. DOM-free
 * throughout: VehicleView construction itself is still node-untestable
 * (canvas number plates) and is covered by `tsc --noEmit` / build. */

test('registry resolves procedural when the file is absent, imported when present', () => {
  const absent = resolveVehicleModel('compact-hatch', () => false);
  assert.equal(absent.source, 'procedural');
  assert.match(absent.reason, /no file at \/assets\/vehicles\/compact-hatch\.glb/);
  const present = resolveVehicleModel('bus', () => true);
  assert.equal(present.source, 'imported');
  if (present.source === 'imported') assert.equal(present.path, '/assets/vehicles/bus.glb');
  const unknown = resolveVehicleModel('rocket' as VehicleBodyKind, () => true);
  assert.equal(unknown.source, 'procedural');
  // Every kind has a slot with a .glb path under public/assets/vehicles.
  for (const kind of Object.keys(VEHICLE_MODEL_SLOTS) as VehicleBodyKind[]) {
    assert.equal(VEHICLE_MODEL_SLOTS[kind].file, `${kind}.glb`);
    assert.ok(VEHICLE_MODEL_SLOTS[kind].path.startsWith('/assets/vehicles/'));
  }
});

test('triangle budget: hero cars 15k, bus/truck 25k, over-budget reports the excess', () => {
  assert.equal(checkModelTriangleBudget('compact-hatch', 15000).withinBudget, true);
  const over = checkModelTriangleBudget('compact-hatch', 15001);
  assert.equal(over.withinBudget, false);
  assert.equal(over.overBy, 1);
  assert.equal(checkModelTriangleBudget('bus', 25000).withinBudget, true);
  assert.equal(checkModelTriangleBudget('bus', 25001).withinBudget, false);
  assert.equal(checkModelTriangleBudget('bike', 10000).withinBudget, true);
  assert.equal(checkModelTriangleBudget('bike', 10001).withinBudget, false);
});

test('vehicle manifest parse: valid entries kept, bad kind/file/dup dropped with warnings', () => {
  const { entries, warnings } = parseVehicleModelManifest({
    version: 1,
    models: [
      { kind: 'compact-hatch', file: 'compact-hatch.glb', enabled: true },
      { kind: 'rocket', file: 'rocket.glb', enabled: true },
      { kind: 'bus', file: 'bus.png', enabled: true },
      { kind: 'bus', file: 'bus.glb', enabled: false, yawOffset: 180 },
      { kind: 'bus', file: 'bus.glb', enabled: true },
    ],
  });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, 'compact-hatch');
  assert.equal(entries[0].enabled, true);
  assert.equal(entries[0].wheelsIncluded, undefined, 'no wheelsIncluded in the entry means the slot default applies');
  assert.equal(entries[1].kind, 'bus');
  assert.equal(entries[1].yawOffset, 180);
  assert.ok(warnings.length >= 3, `expected 3+ warnings, got ${warnings.join(' | ')}`);
  assert.equal(parseVehicleModelManifest(null).entries.length, 0);
  assert.equal(parseVehicleModelManifest({}).entries.length, 0);
  assert.equal(parseVehicleModelManifest({ models: 'nope' }).entries.length, 0);
});

test('LOD tiers follow the detail distances (40/90/160) with a 2x mid band', () => {
  // low: near <40, mid <80, far >=80.
  assert.equal(vehicleLodTier(39, 'low'), 'near');
  assert.equal(vehicleLodTier(40, 'low'), 'mid');
  assert.equal(vehicleLodTier(79, 'low'), 'mid');
  assert.equal(vehicleLodTier(80, 'low'), 'far');
  // balanced: near <90, mid <180, far >=180.
  assert.equal(vehicleLodTier(89, 'balanced'), 'near');
  assert.equal(vehicleLodTier(90, 'balanced'), 'mid');
  assert.equal(vehicleLodTier(179, 'balanced'), 'mid');
  assert.equal(vehicleLodTier(180, 'balanced'), 'far');
  // high: near <160, mid <320, far >=320.
  assert.equal(vehicleLodTier(159, 'high'), 'near');
  assert.equal(vehicleLodTier(160, 'high'), 'mid');
  assert.equal(vehicleLodTier(319, 'high'), 'mid');
  assert.equal(vehicleLodTier(320, 'high'), 'far');
  // People use the same distances; default quality is balanced.
  assert.equal(peopleLodTier(89), 'near');
  assert.equal(peopleLodTier(90), 'mid');
  assert.equal(peopleLodTier(90, 'balanced'), 'mid');
  assert.equal(peopleLodTier(39, 'low'), 'near');
  assert.equal(peopleLodTier(160, 'high'), 'mid');
});

test('PBR: paint gets full clearcoat, glass goes near-mirror, env intensity is set', () => {
  const parts = getVehicleBodyParts(buildVehicleBody('compact-hatch', 0x315c72))!;
  applyVehiclePbr(parts);
  assert.equal(parts.paint.clearcoat, 1);
  assert.equal(parts.paint.clearcoatRoughness, 0.08);
  assert.equal(parts.paint.metalness, 0.1);
  assert.equal(parts.paint.roughness, 0.3);
  assert.equal(parts.paint.envMapIntensity, 1);
  assert.equal(parts.glass.metalness, 0.85);
  assert.equal(parts.glass.roughness, 0.05);
  assert.equal(parts.glass.envMapIntensity, 1.5);
});

test('sky gradient stops: morning is brighter than night, offsets ascend', () => {
  for (const preset of ['morning', 'evening', 'dusk', 'night'] as const) {
    const stops = skyGradientStops(preset);
    assert.equal(stops.length, 4);
    for (let i = 1; i < stops.length; i++) assert.ok(stops[i].offset > stops[i - 1].offset);
  }
  const morning = skyGradientLuminance(skyGradientStops('morning'));
  const night = skyGradientLuminance(skyGradientStops('night'));
  assert.ok(morning > night * 3, `morning ${morning} should be far brighter than night ${night}`);
  assert.ok(night < 0.15, `night luminance ${night} should be near-black`);
});

test('shared environment: imported materials are pointed at the one env map', () => {
  const material = new THREE.MeshStandardMaterial({ envMapIntensity: 0.2 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  const root = new THREE.Group();
  root.add(mesh);
  applySharedEnvironment(root, 1);
  assert.equal(material.envMapIntensity, 1);
});

test('polished procedural bodies still fit the triangle budget', () => {
  const kinds: VehicleBodyKind[] = [
    'compact-hatch', 'boxy-offroader', 'mid-suv', 'large-suv', 'mini-hatch',
    'auto', 'bus', 'bike', 'truck', 'sedan-generic',
  ];
  for (const kind of kinds) {
    const tris = estimateTriangleCount(buildVehicleBody(kind, 0x315c72, { detailed: true }));
    const check = checkModelTriangleBudget(kind, tris);
    assert.ok(check.withinBudget, `${kind}: ${tris} tris exceeds its ${check.budget} budget`);
    // eslint-disable-next-line no-console
    console.log(`  ${kind}: detailed=${tris} tris (budget ${check.budget})`);
  }
});

test('mixamo manifest parse: valid entries kept, bad action/file/dup dropped', () => {
  const { entries, warnings } = parseMixamoManifest({
    version: 1,
    clips: [
      { clip: 'mixamo-walk', file: '/assets/people/mixamo/walk.fbx', action: 'walk', enabled: false },
      { clip: 'mixamo-run', file: '/assets/people/mixamo/run.fbx', action: 'run', enabled: true },
      { clip: 'bad-action', file: '/assets/people/mixamo/x.fbx', action: 'dance', enabled: true },
      { clip: 'bad-file', file: '/assets/people/mixamo/x.png', action: 'idle', enabled: true },
      { clip: 'dup-walk', file: '/assets/people/mixamo/walk2.fbx', action: 'walk', enabled: true },
    ],
  });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].clip, 'mixamo-walk');
  assert.equal(entries[0].enabled, false);
  assert.equal(entries[1].action, 'run');
  assert.ok(warnings.length >= 3, `expected 3+ warnings, got ${warnings.join(' | ')}`);
  assert.equal(parseMixamoManifest(null).entries.length, 0);
  assert.equal(parseMixamoManifest({}).entries.length, 0);
});

/** Fake Mixamo clip: Hips height in centimetres (~95), the usual export. */
function fakeMixamoClip(): THREE.AnimationClip {
  const rotation = (name: string) =>
    new THREE.QuaternionKeyframeTrack(name, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
  return new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.VectorKeyframeTrack('mixamorig:Hips.position', [0, 0.5, 1], [0, 95, 0, 0, 92, 0, 0, 95, 0]),
    rotation('mixamorig:Hips.quaternion'),
    rotation('mixamorig:Spine.quaternion'),
    rotation('mixamorig:Spine1.quaternion'),
    rotation('mixamorig:LeftUpLeg.quaternion'),
    rotation('mixamorig:RightUpLeg.quaternion'),
    rotation('mixamorig:LeftLeg.quaternion'),
    rotation('mixamorig:RightLeg.quaternion'),
    rotation('mixamorig:LeftArm.quaternion'),
    rotation('mixamorig:RightArm.quaternion'),
    rotation('mixamorig:LeftFoot.quaternion'),
    rotation('mixamorig:RightFoot.quaternion'),
    rotation('mixamorig:Head.quaternion'),
    rotation('mixamorig:JunkBone.quaternion'),
  ]);
}

test('mixamo position scale: centimetres shrink, metres pass through', () => {
  assert.equal(chooseMixamoPositionScale(fakeMixamoClip()), 0.01);
  const metres = new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.VectorKeyframeTrack('mixamorig:Hips.position', [0, 1], [0, 0.95, 0, 0, 0.92, 0]),
  ]);
  assert.equal(chooseMixamoPositionScale(metres), 1);
  assert.equal(chooseMixamoPositionScale(new THREE.AnimationClip('empty', 1, [])), 0.01);
});

test('mixamo retarget: bones renamed to the Quaternius rig, positions scaled, junk dropped', () => {
  const source = fakeMixamoClip();
  const result = retargetMixamoClip(source, 'walk');
  assert.ok(result.clip, `retarget rejected: ${result.reason}`);
  assert.equal(result.clip!.name, 'walk');
  assert.equal(result.totalTracks, 14);
  assert.equal(result.mappedTracks, 13);
  assert.ok(result.dropped.some((name) => name.includes('JunkBone')));
  const names = result.clip!.tracks.map((t) => t.name);
  assert.ok(names.includes('pelvis.position'), 'Hips.position should become pelvis.position');
  assert.ok(names.includes('pelvis.quaternion'), 'Hips.quaternion should become pelvis.quaternion');
  assert.ok(names.includes('thigh_l.quaternion'), 'LeftUpLeg should become thigh_l');
  assert.ok(names.includes('calf_r.quaternion'), 'RightLeg should become calf_r');
  assert.ok(names.includes('spine_02.quaternion'), 'Spine1 should become spine_02');
  assert.ok(!names.some((n) => n.startsWith('mixamorig:')), 'no Mixamo bone names should survive');
  const pelvis = result.clip!.tracks.find((t) => t.name === 'pelvis.position') as THREE.VectorKeyframeTrack;
  assert.ok(Math.abs(pelvis.values[1] - 0.95) < 0.001, `Hips Y 95 cm should retarget to 0.95 m, got ${pelvis.values[1]}`);
});

test('mixamo retarget rejects a clip without the locomotion core', () => {
  const thin = new THREE.AnimationClip('mixamo.com', 1, [
    new THREE.QuaternionKeyframeTrack('mixamorig:Hips.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new THREE.QuaternionKeyframeTrack('mixamorig:Spine.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
  const result = retargetMixamoClip(thin, 'walk');
  assert.equal(result.clip, null);
  assert.match(result.reason ?? '', /bones mapped/);
});

test('mixamo loader: missing manifest is empty, disabled entries skip, failed loads skip, never throws', async () => {
  const empty = await loadMixamoClips(async () => null, async () => { throw new Error('unreachable'); });
  assert.deepEqual(empty.loaded, []);
  assert.deepEqual(empty.skipped, []);
  assert.deepEqual(empty.rejected, []);

  const manifest = {
    clips: [
      { clip: 'mixamo-walk', file: '/assets/people/mixamo/walk.fbx', action: 'walk', enabled: true },
      { clip: 'mixamo-run', file: '/assets/people/mixamo/run.fbx', action: 'run', enabled: false },
      { clip: 'mixamo-idle', file: '/assets/people/mixamo/idle.fbx', action: 'idle', enabled: true },
    ],
  };
  const loaded = await loadMixamoClips(async () => manifest, async () => [fakeMixamoClip()]);
  assert.equal(loaded.loaded.length, 2);
  assert.equal(loaded.loaded[0].action, 'walk');
  assert.equal(loaded.loaded[0].clip.name, 'walk');
  assert.equal(loaded.loaded[1].action, 'idle');
  assert.deepEqual(loaded.skipped, []);

  const failed = await loadMixamoClips(async () => manifest, async () => { throw new Error('404'); });
  assert.deepEqual(failed.loaded, []);
  assert.equal(failed.skipped.length, 2);
});

test('vehicle loader: no manifest is all-procedural; in-budget installs, over-budget rejects', async () => {
  resetVehicleModelsForTest();
  const empty = await loadVehicleModels(async () => null, async () => { throw new Error('unreachable'); });
  assert.deepEqual(empty.installed, []);
  assert.equal(getInstalledVehicleModel('compact-hatch'), undefined);

  resetVehicleModelsForTest();
  const small = new THREE.Group();
  small.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
  const big = new THREE.Group();
  big.add(new THREE.Mesh(new THREE.SphereGeometry(1, 200, 200), new THREE.MeshStandardMaterial()));
  const manifest = {
    models: [
      { kind: 'compact-hatch', file: 'compact-hatch.glb', enabled: true },
      { kind: 'bus', file: 'bus.glb', enabled: true },
    ],
  };
  const result = await loadVehicleModels(
    async () => manifest,
    async (path: string) => ({ scene: path.includes('bus') ? big : small, animations: [] }) as unknown as GLTF,
  );
  assert.deepEqual(result.installed, ['compact-hatch']);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].kind, 'bus');
  assert.match(result.rejected[0].reason, /exceeds the 25000 budget/);
  assert.ok(getInstalledVehicleModel('compact-hatch'));
  assert.equal(getInstalledVehicleModel('compact-hatch')!.wheelsIncluded, true, 'slot default: welded Kenney-style shell');
  assert.equal(getInstalledVehicleModel('bus'), undefined);
  assert.ok(vehicleModelIssues().length >= 1);
  resetVehicleModelsForTest();
  assert.equal(getInstalledVehicleModel('compact-hatch'), undefined);
});

test('people LOD + mixamo overrides are safe on placeholder views', () => {
  const view = new HumanoidView();
  assert.equal(view.ready, false);
  assert.equal(view.lod, 'near');
  view.setLod('far');
  assert.equal(view.lod, 'far');
  view.update(0.016, 'idle');
  view.setLod('mid');
  view.update(0.016, 'walk', 1.2);
  assert.equal(view.applyMixamoOverride('walk'), false, 'no rig, no override yet');
  const retargeted = retargetMixamoClip(fakeMixamoClip(), 'walk');
  assert.ok(retargeted.clip);
  const installed = installMixamoClips([{ action: 'walk', clip: retargeted.clip! }]);
  assert.deepEqual(installed, ['walk']);
  assert.equal(mixamoOverrideFor('walk'), retargeted.clip);
  assert.equal(view.applyMixamoOverride('walk'), false, 'still no rig to swap on');
  view.dispose();
  resetMixamoOverridesForTest();
  assert.equal(mixamoOverrideFor('walk'), undefined);
});
