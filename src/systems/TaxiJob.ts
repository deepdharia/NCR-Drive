/**
 * Phase 3 (open world) — taxi as an optional job loop.
 *
 * Ported by file content (never merged) from the reference
 * `TaxiMission.ts` in `improve/connected-ncr-world` history (the later
 * branch version: CP stops + regional `destinations`, route-length fares,
 * cached fare per trip), then adapted:
 * - Fares rescaled to the Phase 3 economy (₹60 flag-fall + 12p/m via
 *   Economy.taxiFare, not the old ₹300 + 80% of route metres) so a taxi
 *   run pays like a short delivery, not like a lottery win.
 * - Timer pressure the reference never had: 240 s to reach the pickup,
 *   then a trip limit from the route length. A timeout ends the job with
 *   no fare — the passenger gives up and walks.
 * - A 1–5 star passenger rating: collisions on the passenger leg and a
 *   slow trip cost stars; the rating sets the tip (Economy.taxiTip).
 *   The fare itself is never docked — a rough ride costs the tip and the
 *   clean bonus, never the fare.
 * - `lastReward` is set exactly once, on the `delivered` event; the Game
 *   applies it once. After delivery the job is `available` and a second
 *   update returns null, so there is no path to a double payout.
 *
 * Pure: no DOM, no WebGL. The Game feeds it the same per-step
 * observation as the mission framework and applies the events. One taxi
 * job at a time; it never starts while another job is active (the Game's
 * jobBusy gate) and it never forces itself on the player — taxi stays a
 * job you choose, which settles PR #8.
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';
import { roadRoute, routeLength } from './Navigation';
import { destinations } from '../world/WorldRoads';
import { taxiFare, taxiTip, TAXI_CLEAN_BONUS } from './Economy';

/** CP taxi stands from the reference, then the regional bays the story
 * missions already drive to (IFFCO Chowk, MG Road, Sector 18, Sector
 * Gardens) — every stop sits on a road the missions verified. */
export const TAXI_STOPS = [
  { name: 'Inner Circle taxi stand', x: -44, z: 0 },
  { name: 'East arcade approach', x: 92, z: 0 },
  { name: 'South market approach', x: 46, z: 79.67 },
  { name: 'North arcade approach', x: -46, z: -79.67 },
  ...destinations.map(d => ({ name: d.name, x: d.x, z: d.z })),
] as const;

/** Trip rotation: CP hops first, then cross-city runs. Indices 4–7 are
 * the regional destinations above. */
const TRIPS = [[0, 1], [1, 3], [3, 2], [2, 0], [1, 4], [4, 6], [6, 5], [5, 7], [7, 0]] as const;

export const TAXI_PICKUP_SECONDS = 240;
/** Trip limit: 90 s slack + the route at a relaxed 8 m/s. */
export const TAXI_TRIP_BASE_SECONDS = 90;
export const TAXI_TRIP_SPEED = 8;

export type TaxiState = 'available' | 'pickup' | 'dropoff';
export type TaxiEvent = 'boarded' | 'delivered' | 'timeout' | null;

export class TaxiJob {
  state: TaxiState = 'available';
  dwell = 0;
  elapsed = 0;
  /** Seconds in the current leg (pickup, then dropoff after boarding). */
  legElapsed = 0;
  collisions = 0;
  /** Fare + clean bonus + tip, set once on delivery. 0 until then. */
  lastReward = 0;
  /** 1–5 rating of the last completed trip (5 before any trip). */
  lastRating = 5;
  private fareKey = '';
  private fareValue = 0;
  private selectedTrip: readonly [number, number] | undefined;

  constructor(public completed = 0) {}

  get trip(): readonly [number, number] {
    return this.selectedTrip ?? TRIPS[this.completed % TRIPS.length];
  }
  get pickup(): { name: string; x: number; z: number } { return TAXI_STOPS[this.trip[0]]; }
  get destination(): { name: string; x: number; z: number } { return TAXI_STOPS[this.trip[1]]; }
  get target(): Point { return this.state === 'dropoff' ? this.destination : this.pickup; }
  get active(): boolean { return this.state !== 'available'; }

  /** Route metres pickup → destination (straight-line × 1.4 fallback
   * when the road graph has no route — a fare is always computable). */
  routeMetres(): number {
    const route = roadRoute(this.pickup, this.destination);
    if (route.length) return routeLength(route);
    return distance(this.pickup, this.destination) * 1.4;
  }

  /** Fare for this trip, cached per trip key like the reference. */
  get fare(): number {
    const key = this.trip.join(':');
    if (key !== this.fareKey) {
      this.fareKey = key;
      this.fareValue = taxiFare(this.routeMetres());
    }
    return this.fareValue;
  }

  get cleanBonus(): number { return this.collisions === 0 ? TAXI_CLEAN_BONUS : 0; }
  /** Seconds left in the current leg (pickup patience, then trip limit). */
  get remaining(): number {
    if (this.state === 'pickup') return Math.max(0, TAXI_PICKUP_SECONDS - this.legElapsed);
    if (this.state === 'dropoff') return Math.max(0, this.tripLimitSeconds() - this.legElapsed);
    return 0;
  }
  tripLimitSeconds(): number {
    return TAXI_TRIP_BASE_SECONDS + this.routeMetres() / TAXI_TRIP_SPEED;
  }

  /** Offer one named trip (the phone offers the next in rotation). */
  accept(): boolean {
    if (this.active) return false;
    this.state = 'pickup';
    this.dwell = 0; this.elapsed = 0; this.legElapsed = 0; this.collisions = 0; this.lastReward = 0;
    return true;
  }

  cancel(): void {
    this.state = 'available';
    this.dwell = 0; this.legElapsed = 0;
  }

  /**
   * Advance one step. A rolling drive-through cannot collect a passenger
   * or complete a fare (same dwell rule as the reference: stopped, within
   * 5 m, 2 s). Collisions count only on the passenger leg. Timeout ends
   * the job with no fare.
   */
  update(dt: number, position: Point, driving: boolean, kmh: number, impact = false): TaxiEvent {
    if (!this.active || !(dt > 0)) return null;
    this.elapsed += dt;
    this.legElapsed += dt;
    if (this.state === 'pickup' && this.legElapsed >= TAXI_PICKUP_SECONDS) {
      this.cancel();
      return 'timeout';
    }
    if (this.state === 'dropoff' && this.legElapsed >= this.tripLimitSeconds()) {
      this.cancel();
      return 'timeout';
    }
    if (impact && this.state === 'dropoff') this.collisions++;
    // A rolling drive-through cannot collect a passenger or complete a fare.
    if (!driving || kmh > 2 || distance(position, this.target) > 5) { this.dwell = 0; return null; }
    this.dwell += dt;
    if (this.dwell < 2) return null;
    this.dwell = 0;
    if (this.state === 'pickup') {
      this.state = 'dropoff';
      this.legElapsed = 0;
      return 'boarded';
    }
    // Delivery: rating from collisions + pace, then the one payout.
    let rating = 5 - this.collisions;
    if (this.legElapsed > this.tripLimitSeconds() * 0.8) rating -= 1;
    this.lastRating = Math.min(5, Math.max(1, rating));
    this.lastReward = this.fare + this.cleanBonus + taxiTip(this.fare, this.lastRating);
    this.completed++;
    this.selectedTrip = undefined;
    this.state = 'available';
    return 'delivered';
  }
}
