import * as THREE from 'three';

/**
 * Phase 1B — Mixamo clip import path for people.
 *
 * The Quaternius CC0 GLB (`delhi-adult.glb`, 21 clips) stays the
 * automatic fallback for every action. Mixamo clips are an optional
 * override for the three locomotion actions only (walk / run / idle):
 * when Deep drops a clip file in and flips its manifest entry on, the
 * loader retargets it onto the Quaternius rig and the override replaces
 * the Quaternius clip for that action on every live view. A missing
 * file, a failed download, or a clip that does not retarget cleanly
 * leaves the Quaternius clip in place — never a broken game.
 *
 * Why retargeting is a name map, not magic: Mixamo skeletons are named
 * `mixamorig:Hips`, `mixamorig:LeftUpLeg`, … while the Quaternius rig
 * is `pelvis`, `thigh_l`, … The bone sets match 1:1 for the body
 * (Hips → pelvis; the Quaternius `root` bone has no Mixamo equivalent
 * and keeps its Quaternius motion). Rotations are copied as-is: both
 * rigs are roughly T-pose humanoids, but if arms read wrong on the
 * phone check the fix is a rest-pose offset, not a re-download.
 *
 * Positions need a unit fix: Mixamo FBX files come in centimetres
 * (armature scale 0.01). `chooseMixamoPositionScale` detects cm vs m
 * from the Hips height track instead of assuming.
 *
 * File facts (verified 2026-12-03): Mixamo is Adobe's free service,
 * free with an Adobe ID, no Creative Cloud subscription needed,
 * royalty-free for personal and commercial games including video
 * games, browser-only (no API). Every downloaded FBX names its clip
 * `mixamo.com` — the loader renames it to the manifest action.
 * Download settings that matter: walk/run with **In Place** ticked,
 * animations **Without Skin**, 30 fps.
 */
export const MIXAMO_MANIFEST_URL = '/assets/people/mixamo/manifest.json';

export type MixamoAction = 'walk' | 'run' | 'idle';
export const MIXAMO_ACTIONS: readonly MixamoAction[] = ['walk', 'run', 'idle'];

export interface MixamoManifestEntry {
  /** Human-readable clip name, e.g. 'mixamo-walk'. */
  clip: string;
  /** Absolute repo path, e.g. '/assets/people/mixamo/walk.fbx'. */
  file: string;
  action: MixamoAction;
  /** Off until Deep has actually uploaded the file. */
  enabled: boolean;
}

export interface MixamoManifestResult {
  entries: MixamoManifestEntry[];
  warnings: string[];
}

function isMixamoAction(value: unknown): value is MixamoAction {
  return value === 'walk' || value === 'run' || value === 'idle';
}

/**
 * Parse `public/assets/people/mixamo/manifest.json`. Malformed entries
 * are dropped with a warning, never thrown: a bad manifest degrades to
 * all-Quaternius, never breaks boot.
 */
export function parseMixamoManifest(data: unknown): MixamoManifestResult {
  const warnings: string[] = [];
  const entries: MixamoManifestEntry[] = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { entries, warnings: ['mixamo manifest is not an object — all actions stay Quaternius'] };
  }
  const clips = (data as { clips?: unknown }).clips;
  if (!Array.isArray(clips)) {
    return { entries, warnings: ['mixamo manifest has no clips array — all actions stay Quaternius'] };
  }
  const seen = new Set<string>();
  for (const raw of clips) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push('dropped a mixamo manifest entry that is not an object');
      continue;
    }
    const entry = raw as { clip?: unknown; file?: unknown; action?: unknown; enabled?: unknown };
    if (typeof entry.clip !== 'string' || !entry.clip.trim()) {
      warnings.push('dropped a mixamo manifest entry with no clip name');
      continue;
    }
    if (typeof entry.file !== 'string' || !/\.fbx$|\.glb$/i.test(entry.file)) {
      warnings.push(`dropped mixamo manifest entry ${entry.clip}: file must end .fbx or .glb`);
      continue;
    }
    if (!isMixamoAction(entry.action)) {
      warnings.push(`dropped mixamo manifest entry ${entry.clip}: action must be walk, run or idle`);
      continue;
    }
    if (seen.has(entry.action)) {
      warnings.push(`dropped duplicate mixamo manifest entry for action ${entry.action} (${entry.clip})`);
      continue;
    }
    seen.add(entry.action);
    entries.push({
      clip: entry.clip,
      file: entry.file,
      action: entry.action,
      enabled: entry.enabled === true,
    });
  }
  return { entries, warnings };
}

/**
 * Mixamo bone → Quaternius bone. Verified against the actual GLB bone
 * list (`root, pelvis, spine_01/02/03, neck_01, Head, clavicle_*,
 * upperarm_*, lowerarm_*, hand_*, thumb/index/middle/ring/pinky_0*_*
 * thigh_*, calf_*, foot_*, ball_*`). Mixamo has no `root` equivalent:
 * Hips maps to `pelvis` and `root` keeps its Quaternius motion.
 */
export const MIXAMO_BONE_MAP: Record<string, string> = {
  Hips: 'pelvis',
  Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03',
  Neck: 'neck_01', Head: 'Head',
  LeftShoulder: 'clavicle_l', LeftArm: 'upperarm_l', LeftForeArm: 'lowerarm_l', LeftHand: 'hand_l',
  RightShoulder: 'clavicle_r', RightArm: 'upperarm_r', RightForeArm: 'lowerarm_r', RightHand: 'hand_r',
  LeftUpLeg: 'thigh_l', LeftLeg: 'calf_l', LeftFoot: 'foot_l', LeftToeBase: 'ball_l',
  RightUpLeg: 'thigh_r', RightLeg: 'calf_r', RightFoot: 'foot_r', RightToeBase: 'ball_r',
  LeftHandThumb1: 'thumb_01_l', LeftHandThumb2: 'thumb_02_l', LeftHandThumb3: 'thumb_03_l',
  LeftHandIndex1: 'index_01_l', LeftHandIndex2: 'index_02_l', LeftHandIndex3: 'index_03_l',
  LeftHandMiddle1: 'middle_01_l', LeftHandMiddle2: 'middle_02_l', LeftHandMiddle3: 'middle_03_l',
  LeftHandRing1: 'ring_01_l', LeftHandRing2: 'ring_02_l', LeftHandRing3: 'ring_03_l',
  LeftHandPinky1: 'pinky_01_l', LeftHandPinky2: 'pinky_02_l', LeftHandPinky3: 'pinky_03_l',
  RightHandThumb1: 'thumb_01_r', RightHandThumb2: 'thumb_02_r', RightHandThumb3: 'thumb_03_r',
  RightHandIndex1: 'index_01_r', RightHandIndex2: 'index_02_r', RightHandIndex3: 'index_03_r',
  RightHandMiddle1: 'middle_01_r', RightHandMiddle2: 'middle_02_r', RightHandMiddle3: 'middle_03_r',
  RightHandRing1: 'ring_01_r', RightHandRing2: 'ring_02_r', RightHandRing3: 'ring_03_r',
  RightHandPinky1: 'pinky_01_r', RightHandPinky2: 'pinky_02_r', RightHandPinky3: 'pinky_03_r',
};

/** Strip the `mixamorig:` prefix (if present) and map to the Quaternius bone, or undefined. */
export function mixamoTargetBone(mixamoBone: string): string | undefined {
  const bare = mixamoBone.includes(':') ? mixamoBone.split(':').pop()! : mixamoBone;
  return MIXAMO_BONE_MAP[bare];
}

function hipsPositionTrack(clip: THREE.AnimationClip): THREE.VectorKeyframeTrack | undefined {
  return clip.tracks.find(
    (t): t is THREE.VectorKeyframeTrack =>
      t instanceof THREE.VectorKeyframeTrack &&
      (t.name === 'mixamorig:Hips.position' || t.name === 'Hips.position'),
  );
}

/**
 * Detect the clip's position units from the Hips height: ~90 means
 * centimetres (Mixamo's usual export) → 0.01; ~0.9 means metres → 1.
 * No Hips position track: assume centimetres (the Mixamo default).
 */
export function chooseMixamoPositionScale(clip: THREE.AnimationClip): number {
  const track = hipsPositionTrack(clip);
  if (!track) return 0.01;
  let maxAbs = 0;
  for (let i = 1; i < track.values.length; i += 3) maxAbs = Math.max(maxAbs, Math.abs(track.values[i]));
  return maxAbs > 5 ? 0.01 : 1;
}

export interface MixamoRetargetResult {
  /** The retargeted clip (named after the action), or null when validation failed. */
  clip: THREE.AnimationClip | null;
  mappedTracks: number;
  totalTracks: number;
  dropped: string[];
  reason?: string;
}

/** Locomotion core: a clip without these bones cannot drive a walk/run. */
const RETARGET_CORE_BONES = ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r'];

/**
 * Retarget one Mixamo clip onto the Quaternius bone names, renaming the
 * clip to the action it drives. Position tracks are scaled to metres;
 * rotation/scale tracks are copied. Tracks for bones with no Quaternius
 * equivalent are dropped. Validation: at least half the tracks must
 * map, at least 8 distinct bones must map, and all five core bones
 * must be present — otherwise the clip is rejected and the caller keeps
 * the Quaternius original.
 */
export function retargetMixamoClip(
  source: THREE.AnimationClip,
  action: MixamoAction,
  positionScale?: number,
): MixamoRetargetResult {
  const scale = positionScale ?? chooseMixamoPositionScale(source);
  const tracks: THREE.KeyframeTrack[] = [];
  const dropped: string[] = [];
  const mappedBones = new Set<string>();
  for (const track of source.tracks) {
    const dot = track.name.indexOf('.');
    if (dot < 0) {
      dropped.push(track.name);
      continue;
    }
    const target = mixamoTargetBone(track.name.slice(0, dot));
    if (!target) {
      dropped.push(track.name);
      continue;
    }
    const property = track.name.slice(dot + 1);
    const newName = `${target}.${property}`;
    if (track instanceof THREE.VectorKeyframeTrack && property === 'position') {
      const values = new Float32Array(track.values.length);
      for (let i = 0; i < values.length; i++) values[i] = track.values[i] * scale;
      tracks.push(new THREE.VectorKeyframeTrack(newName, track.times, values));
    } else if (track instanceof THREE.VectorKeyframeTrack) {
      tracks.push(new THREE.VectorKeyframeTrack(newName, track.times, track.values.slice()));
    } else if (track instanceof THREE.QuaternionKeyframeTrack) {
      tracks.push(new THREE.QuaternionKeyframeTrack(newName, track.times, track.values.slice()));
    } else {
      dropped.push(track.name);
      continue;
    }
    mappedBones.add(target);
  }
  const mappedTracks = tracks.length;
  const totalTracks = source.tracks.length;
  const missingCore = RETARGET_CORE_BONES.filter((bone) => !mappedBones.has(bone));
  if (mappedTracks === 0) {
    return { clip: null, mappedTracks, totalTracks, dropped, reason: 'no tracks mapped to the Quaternius rig' };
  }
  if (mappedTracks < totalTracks * 0.5) {
    return { clip: null, mappedTracks, totalTracks, dropped, reason: `only ${mappedTracks}/${totalTracks} tracks mapped` };
  }
  if (mappedBones.size < 8) {
    return { clip: null, mappedTracks, totalTracks, dropped, reason: `only ${mappedBones.size} bones mapped` };
  }
  if (missingCore.length > 0) {
    return { clip: null, mappedTracks, totalTracks, dropped, reason: `missing locomotion bones: ${missingCore.join(', ')}` };
  }
  return { clip: new THREE.AnimationClip(action, source.duration, tracks), mappedTracks, totalTracks, dropped };
}

export interface MixamoClipLoad {
  action: MixamoAction;
  clip: THREE.AnimationClip;
}

export interface MixamoLoadResult {
  loaded: MixamoClipLoad[];
  /** Entries skipped because the file was missing or the load failed. Absence is normal — never an error. */
  skipped: { clip: string; reason: string }[];
  /** Entries whose file loaded but could not be retargeted. Worth a warning: Deep uploaded a file that does nothing. */
  rejected: { clip: string; reason: string }[];
}

export type MixamoManifestFetch = () => Promise<unknown | null>;
export type MixamoClipFileLoad = (file: string) => Promise<THREE.AnimationClip[]>;

async function defaultFetchManifest(): Promise<unknown | null> {
  try {
    const response = await fetch(MIXAMO_MANIFEST_URL);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Default clip loader: FBX via a dynamic import (kept out of the main
 * bundle — it only loads when a Mixamo clip is actually present), GLB
 * via the existing GLTFLoader path. FBX clips arrive named `mixamo.com`;
 * the caller renames them via retargeting.
 */
async function defaultLoadClipFile(file: string): Promise<THREE.AnimationClip[]> {
  if (/\.fbx$/i.test(file)) {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const group = await new FBXLoader().loadAsync(file);
    return group.animations;
  }
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(file);
  return gltf.animations;
}

/**
 * Load every enabled manifest entry, retarget it, and return the clips
 * ready to install (the caller passes them to HumanoidView's
 * `installMixamoClips`). Never throws for a missing manifest, a missing
 * file, or a bad clip — those all degrade to the Quaternius fallback.
 * A file that loads but fails retargeting is reported in `rejected`
 * (and warned once, so an uploaded-but-useless file is visible).
 */
export async function loadMixamoClips(
  fetchManifest: MixamoManifestFetch = defaultFetchManifest,
  loadClipFile: MixamoClipFileLoad = defaultLoadClipFile,
): Promise<MixamoLoadResult> {
  const loaded: MixamoClipLoad[] = [];
  const skipped: MixamoLoadResult['skipped'] = [];
  const rejected: MixamoLoadResult['rejected'] = [];
  const manifest = await fetchManifest();
  if (manifest === null) return { loaded, skipped, rejected };
  const { entries, warnings } = parseMixamoManifest(manifest);
  for (const warning of warnings) console.warn(`Mixamo manifest: ${warning}`);
  for (const entry of entries) {
    if (!entry.enabled) continue;
    let clips: THREE.AnimationClip[];
    try {
      clips = await loadClipFile(entry.file);
    } catch {
      skipped.push({ clip: entry.clip, reason: `could not load ${entry.file}` });
      continue;
    }
    const source = clips[0];
    if (!source || !source.tracks.length) {
      rejected.push({ clip: entry.clip, reason: `${entry.file} has no animation tracks` });
      continue;
    }
    const retargeted = retargetMixamoClip(source, entry.action);
    if (!retargeted.clip) {
      rejected.push({ clip: entry.clip, reason: retargeted.reason ?? 'retarget failed' });
      continue;
    }
    loaded.push({ action: entry.action, clip: retargeted.clip });
  }
  for (const rejection of rejected) {
    console.warn(`Mixamo clip ${rejection.clip} rejected (${rejection.reason}) — Quaternius fallback kept`);
  }
  return { loaded, skipped, rejected };
}
