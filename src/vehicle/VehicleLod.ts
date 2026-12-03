import { QUALITY } from '../rendering/QualityProfile';
import type { QualityPreset } from '../rendering/QualityProfile';

/**
 * Phase 1B — LOD tiers for vehicles and people.
 *
 * Both reuse the existing `vehicleDetail` distances from QualityProfile
 * (low 40 m / balanced 90 m / high 160 m) so the tiers stay in step with
 * the quality presets and the AutoQuality step-down, exactly as
 * VehicleView.setDetail already did for its two tiers. The only new
 * number is the mid-band multiplier: mid runs to 2x the detail distance.
 *
 * - near: full model (detailed procedural body / full rig, animated).
 * - mid: simplified model (non-detailed procedural body / rig animated
 *   at a reduced mixer rate — see HumanoidView.setLod).
 * - far: cheapest representation (two-box distant proxy / rig frozen).
 *
 * Pure scalar math, no allocation, safe to call per vehicle / person
 * per frame.
 */
export type LodTier = 'near' | 'mid' | 'far';

/** Mid band ends at this multiple of the detail distance. */
export const LOD_MID_MULTIPLIER = 2;

export function lodTierForDistance(distance: number, quality: QualityPreset): LodTier {
  const detail = QUALITY[quality].vehicleDetail;
  if (distance < detail) return 'near';
  if (distance < detail * LOD_MID_MULTIPLIER) return 'mid';
  return 'far';
}

/** Vehicle LOD tier: near = detailed body, mid = simplified body, far = distant proxy. */
export function vehicleLodTier(distance: number, quality: QualityPreset): LodTier {
  return lodTierForDistance(distance, quality);
}

/**
 * People LOD tier, on the same distances as vehicles so a pedestrian
 * standing next to a car degrades in step with it. `quality` defaults
 * to 'balanced' for callers that do not track the effective tier.
 */
export function peopleLodTier(distance: number, quality: QualityPreset = 'balanced'): LodTier {
  return lodTierForDistance(distance, quality);
}
