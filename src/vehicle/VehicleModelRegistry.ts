import type { VehicleBodyKind } from '../world/VehicleBodies';

/**
 * Phase 1B — vehicle model import registry.
 *
 * Each body kind has one optional GLB slot under `public/assets/vehicles/`.
 * The registry is pure data + pure selection logic: it never touches the
 * network or the disk, so it is fully testable in node.
 *
 * Rules (hard):
 * - No model file is ever required. A kind with no file on disk, or a
 *   file that fails to load or breaks its triangle budget, renders the
 *   existing procedural body — see VehicleModelLoader.
 * - Generic badges only: no logos, no real-brand marks. Any model
 *   carrying a real brand mark must not be uploaded (see the Phase 1B
 *   asset list).
 * - Hero cars stay under 15,000 triangles. The bigger vehicles get a
 *   larger budget because they are physically bigger, not because the
 *   perf budget moved: bus/truck 25,000, auto/bike 10,000.
 * - Imported models are traffic-only by design (VehicleView
 *   `allowImported: false` on the player fleet). A welded import has no
 *   spinning wheels, no opening doors and no steering wheel, so it must
 *   never replace a hero car the player stares at.
 */
export const VEHICLE_MODEL_DIR = '/assets/vehicles';
export const VEHICLE_MODEL_MANIFEST_URL = '/assets/vehicles/manifest.json';

export interface VehicleModelSlot {
  kind: VehicleBodyKind;
  /** File Deep drops into `public/assets/vehicles/` (via github.com). */
  file: string;
  /** URL the loader fetches. */
  path: string;
  /** Maximum triangles the loader accepts for this kind. */
  triangleBudget: number;
  /**
   * True when the model's wheels are part of its shell (welded mesh, as
   * in the Kenney Car Kit): the loader then skips the procedural wheel
   * set instead of doubling the wheels. False means the shell has no
   * wheels and the procedural set is attached at the kind's axle
   * positions.
   */
  wheelsIncluded: boolean;
  notes: string;
}

function slot(kind: VehicleBodyKind, triangleBudget: number, wheelsIncluded: boolean, notes: string): VehicleModelSlot {
  const file = `${kind}.glb`;
  return { kind, file, path: `${VEHICLE_MODEL_DIR}/${file}`, triangleBudget, wheelsIncluded, notes };
}

/** One slot per buildable body kind. Paths are slots, not assets: most are empty until Deep uploads a file. */
export const VEHICLE_MODEL_SLOTS: Record<VehicleBodyKind, VehicleModelSlot> = {
  'compact-hatch': slot('compact-hatch', 15000, true, 'Swift-like hatch. Kenney Car Kit: pick a small hatchback GLB.'),
  'mini-hatch': slot('mini-hatch', 15000, true, 'Alto-like hatch. Kenney Car Kit: pick the smallest hatchback GLB.'),
  'boxy-offroader': slot('boxy-offroader', 15000, true, 'Thar-like off-roader. Kenney Car Kit: pick a jeep/4x4 GLB.'),
  'mid-suv': slot('mid-suv', 15000, true, 'Creta-like crossover. Kenney Car Kit: pick an SUV/crossover GLB.'),
  'large-suv': slot('large-suv', 15000, true, 'Scorpio/Fortuner-like SUV. Kenney Car Kit: pick the largest SUV GLB.'),
  'sedan-generic': slot('sedan-generic', 15000, true, 'Long low saloon. Kenney Car Kit: pick a sedan GLB.'),
  auto: slot('auto', 10000, true, 'Delhi auto-rickshaw. No verified free CC0 auto model found — stays procedural unless Deep sources one.'),
  bus: slot('bus', 25000, true, 'Green city bus. Kenney Car Kit: pick a bus GLB.'),
  truck: slot('truck', 25000, true, 'Delivery truck. Kenney Car Kit: pick a truck GLB.'),
  bike: slot('bike', 10000, true, 'Two-wheeler. Kenney Car Kit: pick a motorcycle GLB.'),
};

export type VehicleModelSource =
  | { source: 'imported'; path: string }
  | { source: 'procedural'; reason: string };

/**
 * Pick the model source for a kind. `fileExists` is injected so tests
 * can answer without a filesystem and the loader can answer from its
 * manifest instead of probing the network per kind.
 */
export function resolveVehicleModel(
  kind: VehicleBodyKind,
  fileExists: (path: string) => boolean,
): VehicleModelSource {
  const entry = VEHICLE_MODEL_SLOTS[kind];
  if (!entry) return { source: 'procedural', reason: `no model slot for kind ${String(kind)}` };
  if (!fileExists(entry.path)) return { source: 'procedural', reason: `no file at ${entry.path}` };
  return { source: 'imported', path: entry.path };
}

export interface TriangleBudgetCheck {
  kind: VehicleBodyKind;
  triangles: number;
  budget: number;
  withinBudget: boolean;
  /** Triangles over budget (0 when inside). */
  overBy: number;
}

/** Enforce the per-kind triangle budget in code. Over-budget models are skipped by the loader, never rendered. */
export function checkModelTriangleBudget(kind: VehicleBodyKind, triangles: number): TriangleBudgetCheck {
  const budget = VEHICLE_MODEL_SLOTS[kind]?.triangleBudget ?? 15000;
  const withinBudget = triangles <= budget;
  return { kind, triangles, budget, withinBudget, overBy: withinBudget ? 0 : triangles - budget };
}

/** One manifest entry: which file drives which kind, and whether it is switched on. */
export interface VehicleManifestEntry {
  kind: VehicleBodyKind;
  file: string;
  enabled: boolean;
  /** Yaw correction in degrees if the model faces backwards (default 0). Applied at import time. */
  yawOffset?: number;
  /**
   * False when the shell has NO wheels and the procedural wheel set
   * should be attached (default: the slot value, true for Kenney-style
   * welded shells whose wheels are part of the mesh).
   */
  wheelsIncluded?: boolean;
}

export interface VehicleManifestResult {
  entries: VehicleManifestEntry[];
  warnings: string[];
}

const KNOWN_KINDS: readonly string[] = Object.keys(VEHICLE_MODEL_SLOTS);

/**
 * Parse `public/assets/vehicles/manifest.json`. Unknown kinds, non-GLB
 * files and malformed entries are dropped with a warning, never thrown:
 * a bad manifest must degrade to all-procedural, never break boot.
 */
export function parseVehicleModelManifest(data: unknown): VehicleManifestResult {
  const warnings: string[] = [];
  const entries: VehicleManifestEntry[] = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { entries, warnings: ['vehicle manifest is not an object — all kinds stay procedural'] };
  }
  const models = (data as { models?: unknown }).models;
  if (!Array.isArray(models)) {
    return { entries, warnings: ['vehicle manifest has no models array — all kinds stay procedural'] };
  }
  const seen = new Set<string>();
  for (const raw of models) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push('dropped a vehicle manifest entry that is not an object');
      continue;
    }
    const entry = raw as { kind?: unknown; file?: unknown; enabled?: unknown; yawOffset?: unknown; wheelsIncluded?: unknown };
    if (typeof entry.kind !== 'string' || !KNOWN_KINDS.includes(entry.kind)) {
      warnings.push(`dropped vehicle manifest entry with unknown kind ${String(entry.kind)}`);
      continue;
    }
    if (typeof entry.file !== 'string' || !entry.file.toLowerCase().endsWith('.glb')) {
      warnings.push(`dropped vehicle manifest entry for ${entry.kind}: file must be a .glb path`);
      continue;
    }
    if (seen.has(entry.kind)) {
      warnings.push(`dropped duplicate vehicle manifest entry for ${entry.kind}`);
      continue;
    }
    seen.add(entry.kind);
    const yawOffset = typeof entry.yawOffset === 'number' && Number.isFinite(entry.yawOffset)
      ? entry.yawOffset
      : undefined;
    const wheelsIncluded = typeof entry.wheelsIncluded === 'boolean' ? entry.wheelsIncluded : undefined;
    entries.push({
      kind: entry.kind as VehicleBodyKind,
      file: entry.file,
      enabled: entry.enabled === true,
      ...(yawOffset !== undefined ? { yawOffset } : {}),
      ...(wheelsIncluded !== undefined ? { wheelsIncluded } : {}),
    });
  }
  return { entries, warnings };
}
