/**
 * Phase 5 — collectibles: 50 chai stalls across the map. Drive-by
 * collection, always available between chains. No meshes, no markers
 * in the world — the stalls are the city's own chai points, and the
 * count is the collection. (A visible stall prop per stop would be 50
 * new draw calls against the perf budget; the count + the toast is the
 * collection, not a render.)
 *
 * Placement is deterministic, from the real road graph: lane midpoints
 * (length ≥ 60 m), sorted by road, picked on a stride across the whole
 * network and deduplicated to 15 m apart, so the 50 spread across all
 * five regions instead of clustering in CP. Every stall sits on a lane
 * centreline offset — a car driving its lane passes within ~4 m — and
 * the collection radius is 8 m. Verified by the Phase 5 test: exactly
 * 50, all routable from CP, all in distinct spots.
 *
 * Collection is drive-by: driving, any speed, within 8 m. Old saves
 * load with 0 (tolerant load — unknown indices and garbage degrade to
 * an empty set, never a throw). Milestone rewards pay once, into the
 * existing `cash` wallet, by the Game: ₹200 at 10, ₹500 at 25, ₹1,000
 * at all 50 (₹1,700 total for the full round).
 *
 * Pure: no DOM, no WebGL. The Game checks at 10 Hz (50 distance checks
 * against a precomputed array — no allocation, no per-frame work).
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';
import { lanes } from '../world/WorldRoads';

export const CHAI_SAVE_KEY = 'ncr-drive-chai-v1';
export const CHAI_TOTAL = 50;
/** Drive-by collection radius, metres. */
export const CHAI_COLLECT_RADIUS_M = 8;
/** Minimum separation between stalls, metres. */
export const CHAI_MIN_SEPARATION_M = 15;

export interface ChaiStall {
  x: number;
  z: number;
  road: string;
  region: string;
}

function generateChaiStalls(): readonly ChaiStall[] {
  const mids = lanes
    .filter(l => l.length >= 60)
    .map(l => ({
      x: Math.round(((l.start.x + l.end.x) / 2) * 10) / 10,
      z: Math.round(((l.start.z + l.end.z) / 2) * 10) / 10,
      road: l.road.id,
      region: l.road.region,
    }))
    .sort((a, b) => a.road.localeCompare(b.road) || a.x - b.x || a.z - b.z);
  const picked: ChaiStall[] = [];
  const farEnough = (c: ChaiStall): boolean =>
    picked.every(p => distance(p, c) > CHAI_MIN_SEPARATION_M);
  // Stride across the sorted list first (spread over all roads), then
  // fill in order until the round 50 — the fill pass is what the
  // dedupe needs, since the stride alone lands 48 after dedupe.
  const step = mids.length / CHAI_TOTAL;
  for (let i = 0; i < CHAI_TOTAL && picked.length < CHAI_TOTAL; i++) {
    const c = mids[Math.floor(i * step)];
    if (c && farEnough(c)) picked.push(c);
  }
  for (const c of mids) {
    if (picked.length >= CHAI_TOTAL) break;
    if (farEnough(c)) picked.push(c);
  }
  return picked;
}

/** The 50 stalls, computed once at import from the road graph. */
export const CHAI_STALLS: readonly ChaiStall[] = generateChaiStalls();

/** Milestone rewards: paid once when the count crosses the threshold. */
export const CHAI_MILESTONES: readonly { at: number; reward: number }[] = [
  { at: 10, reward: 200 },
  { at: 25, reward: 500 },
  { at: 50, reward: 1000 },
];

export interface ChaiSave {
  version: 1;
  collected: number[];
}

export function freshChaiSave(): ChaiSave {
  return { version: 1, collected: [] };
}

export function loadChaiSave(storage: Pick<Storage, 'getItem'>): ChaiSave {
  try {
    const raw: unknown = JSON.parse(storage.getItem(CHAI_SAVE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || (raw as { version?: unknown }).version !== 1) return freshChaiSave();
    const items: unknown[] = Array.isArray((raw as { collected?: unknown }).collected)
      ? (raw as { collected: unknown[] }).collected : [];
    const valid = items.filter((i): i is number =>
      Number.isSafeInteger(i) && (i as number) >= 0 && (i as number) < CHAI_STALLS.length);
    const collected = [...new Set(valid)].sort((a, b) => a - b);
    return { version: 1, collected };
  } catch { return freshChaiSave(); }
}

export function saveChaiSave(storage: Pick<Storage, 'getItem' | 'setItem'>, save: ChaiSave): boolean {
  try { storage.setItem(CHAI_SAVE_KEY, JSON.stringify(save)); return true; }
  catch { return false; }
}

export interface ChaiCollect {
  index: number;
  stall: ChaiStall;
  count: number;
  /** Milestone reward crossed by this collection (0 when none). */
  milestoneReward: number;
}

export class ChaiStalls {
  private collectedValue = new Set<number>();

  constructor(save: ChaiSave = freshChaiSave()) {
    for (const i of save.collected) this.collectedValue.add(i);
  }

  get total(): number { return CHAI_STALLS.length; }
  get count(): number { return this.collectedValue.size; }
  isCollected(index: number): boolean { return this.collectedValue.has(index); }

  /**
   * Check one step: returns the stall collected on this step, or null.
   * Drive-by only — the player must be driving. One stall per check at
   * most (a step cannot collect two stalls 15 m apart).
   */
  check(position: Point, driving: boolean): ChaiCollect | null {
    if (!driving) return null;
    for (let i = 0; i < CHAI_STALLS.length; i++) {
      if (this.collectedValue.has(i)) continue;
      if (distance(position, CHAI_STALLS[i]) <= CHAI_COLLECT_RADIUS_M) {
        const before = this.collectedValue.size;
        this.collectedValue.add(i);
        const after = this.collectedValue.size;
        const milestone = CHAI_MILESTONES.find(m => before < m.at && after >= m.at);
        return { index: i, stall: CHAI_STALLS[i], count: after, milestoneReward: milestone?.reward ?? 0 };
      }
    }
    return null;
  }

  toSave(): ChaiSave {
    return { version: 1, collected: [...this.collectedValue].sort((a, b) => a - b) };
  }
}
