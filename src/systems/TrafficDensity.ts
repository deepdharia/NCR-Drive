import { countForQuality } from './TrafficBehaviour';
import { PEDESTRIAN_COUNTS } from '../world/PedestrianVariants';
import type { QualityPreset } from '../rendering/QualityProfile';
import type { RegionId } from '../world/WorldRoads';

/**
 * Phase 1 (open world) — living traffic density.
 *
 * Pure: given quality tier, district and clock hour, how many of the
 * (fixed, capped) traffic cars should be active. The hard cap of 14 is
 * never raised (DECISIONS.md #19); density only ever moves *down* from the
 * quality base — night and quiet districts run fewer cars, rush hour runs
 * the full tier. TrafficSystem applies the number as an active limit: cars
 * past the limit hold where they are (parked), they are never despawned
 * or teleported, so the count can rise again without a respawn burst.
 *
 * Pedestrian density uses the same inputs through
 * `pedestrianCountsFor`; StreetPeople reads it at construction (counts are
 * construction-time only — changing quality live does not respawn
 * strollers, DECISIONS.md #21).
 */

export const TRAFFIC_HARD_CAP = 14;
/** Active traffic never drops below this: the city is never empty. */
export const TRAFFIC_MIN_ACTIVE = 4;

/** District factor: CP is the busiest, corridors the quietest. */
export const DISTRICT_TRAFFIC_FACTOR: Record<RegionId, number> = {
  delhi: 1.0,
  gurgaon: 0.9,
  noida: 0.8,
  'gurgaon-corridor': 0.7,
  'yamuna-corridor': 0.7,
};

/** Hour-of-day factor (hour = 0..23, local clock time). */
export function hourTrafficFactor(hour: number): number {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 22 || h < 5) return 0.5; // deep night: half the cars
  if (h >= 8 && h < 10) return 1.0; // morning rush
  if (h >= 17 && h < 20) return 1.0; // evening rush
  if (h >= 12 && h < 16) return 0.85; // midday lull
  return 0.9;
}

export interface TrafficDensityInput {
  quality: QualityPreset;
  region: RegionId;
  /** Clock hour 0..23 (from GameClock). */
  hour: number;
}

/**
 * How many traffic cars are active right now. Always within
 * [TRAFFIC_MIN_ACTIVE, TRAFFIC_HARD_CAP] and never above the quality
 * base (low 8 / balanced 12 / high 14).
 */
export function trafficTargetCount(input: TrafficDensityInput): number {
  const base = countForQuality(input.quality);
  const scaled = base * (DISTRICT_TRAFFIC_FACTOR[input.region] ?? 0.8) * hourTrafficFactor(input.hour);
  return Math.max(TRAFFIC_MIN_ACTIVE, Math.min(TRAFFIC_HARD_CAP, Math.floor(scaled)));
}

export interface PedestrianDensity {
  cpRing: number;
  mgRoad: number;
  noida: number;
}

/**
 * Pedestrian stroller counts per footpath area, by quality tier.
 * Market Lane (10 adults + 6 strollers) is identical on every tier and is
 * not in here. Noida joins the CP ring and MG Road in Phase 1 (Outer Ring
 * Road footpaths, Sector 18 side). Single source of truth is
 * PEDESTRIAN_COUNTS in PedestrianVariants — this re-exports it so the
 * density module and the people system can never disagree.
 */
export const PEDESTRIAN_DENSITY = PEDESTRIAN_COUNTS;

export function pedestrianCountsFor(quality: QualityPreset): PedestrianDensity {
  return PEDESTRIAN_DENSITY[quality] ?? PEDESTRIAN_DENSITY.balanced;
}
