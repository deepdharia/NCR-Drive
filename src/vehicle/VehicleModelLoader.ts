import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { estimateTriangleCount } from '../world/VehicleBodies';
import type { VehicleBodyKind } from '../world/VehicleBodies';
import {
  VEHICLE_MODEL_MANIFEST_URL,
  VEHICLE_MODEL_SLOTS,
  checkModelTriangleBudget,
  parseVehicleModelManifest,
} from './VehicleModelRegistry';

/**
 * Phase 1B — vehicle model loader (manifest → GLB → validated template).
 *
 * Mirrors the proven people pattern (HumanoidView.loadPeople): the game
 * boots on procedural bodies, the manifest is fetched once in the
 * background, and any model that lands upgrades the existing views in
 * place. Nothing here ever throws for a missing file: no manifest, no
 * enabled entries, or a failed download all resolve to "procedural".
 *
 * Guards, in order, per enabled entry:
 * 1. Manifest entry must parse (unknown kind / non-GLB dropped).
 * 2. GLB must load (network or parse failure → skip, procedural kept).
 * 3. Triangle count must fit the kind's budget (over-budget → the model
 *    is rejected, logged in `vehicleModelIssues()` and warned once, so
 *    an uploaded-but-too-heavy file is visible instead of silently
 *    ignored — the game still runs on the procedural body).
 *
 * Only a model that passes all three becomes a template, and only
 * traffic views (`allowImported`) ever use one.
 */
export type VehicleModelListener = (kind: VehicleBodyKind) => void;

/** An installed model: the parsed GLB plus its manifest import options. */
export interface InstalledVehicleModel {
  gltf: GLTF;
  yawOffset: number;
  wheelsIncluded: boolean;
}

export interface VehicleModelLoadResult {
  installed: VehicleBodyKind[];
  rejected: { kind: VehicleBodyKind; reason: string }[];
}

export type VehicleManifestFetch = () => Promise<unknown | null>;
export type VehicleGltfLoad = (path: string) => Promise<GLTF>;

const templates = new Map<VehicleBodyKind, InstalledVehicleModel>();
const listeners = new Set<VehicleModelListener>();
const issues: string[] = [];
let loadPromise: Promise<VehicleModelLoadResult> | null = null;
let loaded = false;

async function defaultFetchManifest(): Promise<unknown | null> {
  try {
    const response = await fetch(VEHICLE_MODEL_MANIFEST_URL);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function defaultLoadGltf(path: string): Promise<GLTF> {
  return new GLTFLoader().loadAsync(path);
}

/** Installed template for a kind, if a model passed every guard. */
export function getInstalledVehicleModel(kind: VehicleBodyKind): InstalledVehicleModel | undefined {
  return templates.get(kind);
}

/** True once a model for this kind is installed. */
export function hasInstalledVehicleModel(kind: VehicleBodyKind): boolean {
  return templates.has(kind);
}

/** Rejection reasons for models that existed but were refused (over budget, unloadable). Empty when nothing was ever rejected. */
export function vehicleModelIssues(): readonly string[] {
  return issues;
}

/** Subscribe to per-kind installs; the returned function unsubscribes. Fires only for new installs. */
export function onVehicleModelInstalled(listener: VehicleModelListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyInstalled(kind: VehicleBodyKind): void {
  for (const listener of [...listeners]) listener(kind);
}

/**
 * Fetch the manifest once and install every enabled, in-budget model.
 * Single-flight: concurrent calls share one run, and a second call
 * after completion replays the cached result. Never rejects for missing
 * files — it resolves with whatever installed (possibly nothing).
 */
export function loadVehicleModels(
  fetchManifest: VehicleManifestFetch = defaultFetchManifest,
  loadGltf: VehicleGltfLoad = defaultLoadGltf,
): Promise<VehicleModelLoadResult> {
  if (loadPromise) return loadPromise;
  if (loaded) {
    return Promise.resolve({
      installed: [...templates.keys()],
      rejected: [],
    });
  }
  const run = (async (): Promise<VehicleModelLoadResult> => {
    const installed: VehicleBodyKind[] = [];
    const rejected: VehicleModelLoadResult['rejected'] = [];
    const manifest = await fetchManifest();
    if (manifest === null) {
      loaded = true;
      return { installed, rejected };
    }
    const { entries, warnings } = parseVehicleModelManifest(manifest);
    for (const warning of warnings) console.warn(`Vehicle manifest: ${warning}`);
    for (const entry of entries) {
      if (!entry.enabled) continue;
      const slot = VEHICLE_MODEL_SLOTS[entry.kind];
      const path = entry.file.startsWith('/') ? entry.file : `${slot.path.slice(0, slot.path.lastIndexOf('/') + 1)}${entry.file}`;
      let gltf: GLTF;
      try {
        gltf = await loadGltf(path);
      } catch {
        issues.push(`${entry.kind}: could not load ${path}`);
        continue;
      }
      const triangles = estimateTriangleCount(gltf.scene);
      const check = checkModelTriangleBudget(entry.kind, triangles);
      if (!check.withinBudget) {
        const reason = `${entry.kind}: ${triangles} triangles exceeds the ${check.budget} budget by ${check.overBy}`;
        issues.push(reason);
        rejected.push({ kind: entry.kind, reason });
        continue;
      }
      templates.set(entry.kind, {
        gltf,
        yawOffset: entry.yawOffset ?? 0,
        wheelsIncluded: entry.wheelsIncluded ?? slot.wheelsIncluded,
      });
      installed.push(entry.kind);
      notifyInstalled(entry.kind);
    }
    for (const rejection of rejected) {
      console.warn(`Vehicle model ${rejection.reason} — procedural body kept`);
    }
    loaded = true;
    return { installed, rejected };
  })();
  loadPromise = run;
  return run;
}

/** Test-only: drop every installed template and listener so a fresh load path can be exercised in-process. */
export function resetVehicleModelsForTest(): void {
  templates.clear();
  listeners.clear();
  issues.length = 0;
  loadPromise = null;
  loaded = false;
}
