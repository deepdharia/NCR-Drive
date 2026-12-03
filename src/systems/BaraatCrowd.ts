/**
 * Phase 4 — the baraat crowd planner (pure: no DOM, no WebGL, no scene).
 *
 * The Shaadi's set-piece is the most NPCs on screen at once in the
 * whole game, so the crowd is planned, not spawned blindly:
 *
 * - Caps per quality tier: low 12, balanced 18, high 24 dancers. That
 *   is the whole crowd — no extra allocations, no extra variants.
 * - Variants: the 8 existing pedestrian variants, cycled
 *   deterministically (dancer i gets variant i % 8), so all 8 read on
 *   screen at balanced and above. No new variant, no new mesh, no new
 *   texture — dancers render through the existing HumanoidView, which
 *   already shares geometry and materials across actors, and the
 *   existing people LOD tiers apply to them.
 * - Slots are precomputed once at stage start (home position + offset
 *   from the procession anchor). The per-frame update only moves dancers
 *   toward anchor + offset — no per-frame allocation in the hot path
 *   (StreetPeople writes target x/z in place).
 * - Pace: the procession runs at ~9 km/h (2.5 m/s) and dancers walk at
 *   2.6 m/s, so the crowd keeps up. Over 12 km/h the Game warns — the
 *   dancers fall behind visibly if the player speeds off.
 *
 * Perf budget note (honest): each dancer is one skinned HumanoidView,
 * so the crowd costs up to 24 draw calls at high tier on top of the
 * existing pedestrians. The budget (<250 draws, <300k tris) is judged
 * on the phone playtest — if the Shaadi breaks it, the fix is the cap
 * (low tier is 12), not the graphics. No FPS number is claimed here:
 * this VM has no headless browser.
 */

import type { Point } from '../core/math';
import type { QualityPreset } from '../rendering/QualityProfile';
import { PEDESTRIAN_VARIANTS } from '../world/PedestrianVariants';

/** One dancer: where they gather, and where they stand relative to the car. */
export interface BaraatSlot {
  /** Assembly position (assembly point + offset). */
  home: Point;
  /** Offset from the procession anchor (the car): x = lateral, z = along. */
  offset: Point;
  /** Index into PEDESTRIAN_VARIANTS (0–7). */
  variantIndex: number;
  /** Dance phase (seconds offset into the sway). */
  phase: number;
}

/** Dancers per quality tier — the hard cap, not a target. */
export const BARAAT_CROWD_CAPS: Record<QualityPreset, number> = {
  low: 12,
  balanced: 18,
  high: 24,
};

/** Procession pace (km/h) and the speed that triggers the pace warning. */
export const BARAAT_PROCESSION_KMH = 9;
export const BARAAT_TOO_FAST_KMH = 12;
/** Dancer walk speed (m/s) — just above procession pace, so the crowd
 * keeps up without teleporting. */
export const BARAAT_DANCER_SPEED = 2.6;

export function baraatTooFast(kmh: number): boolean {
  return kmh > BARAAT_TOO_FAST_KMH;
}

/**
 * Plan the crowd once, at stage start. Dancers flank the car in two
 * lanes (±3.5 m, ±5.5 m lateral) spread −8…+8 m along the procession,
 * so the car drives through its own crowd, not ahead of it.
 * Deterministic for a given (assembly, quality): same seed, same crowd.
 */
export function planBaraatCrowd(assembly: Point, quality: QualityPreset): readonly BaraatSlot[] {
  const count = BARAAT_CROWD_CAPS[quality];
  const slots: BaraatSlot[] = [];
  for (let i = 0; i < count; i++) {
    const flank = i % 2 === 0 ? 1 : -1;
    const lane = Math.floor(i / 2) % 2 === 0 ? 3.5 : 5.5;
    const along = -8 + (i % 5) * 4;
    const offset: Point = { x: flank * lane, z: along };
    slots.push({
      home: { x: assembly.x + offset.x, z: assembly.z + offset.z },
      offset,
      variantIndex: i % PEDESTRIAN_VARIANTS.length,
      phase: (i % PEDESTRIAN_VARIANTS.length) * 0.9,
    });
  }
  return slots;
}
