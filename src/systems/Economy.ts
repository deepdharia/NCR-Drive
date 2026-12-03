/**
 * Phase 3 (open world) — economy money math, one place, no state.
 *
 * The wallet itself is the existing `cash` field in ProgressStore — no
 * second currency, no new storage key. This module is the pure math every
 * earner/spender shares: rupee formatting, clamped wallet deltas, taxi
 * fares and tips. The Game applies the numbers exactly once per event
 * (mission completion, taxi delivery, garage purchase); nothing here
 * touches storage, so a failed save can never double-spend.
 */

/** Indian formatting, as the HUD already shows it (`₹15,000`). */
export function formatRupees(n: number): string {
  return `₹${Math.trunc(n).toLocaleString('en-IN')}`;
}

/**
 * Apply a signed delta to a wallet balance. Result is an integer ≥ 0 and
 * ≤ 1e9 (the ProgressStore cash bound). Non-finite inputs leave the
 * balance untouched — a bad fare or price can never corrupt the wallet.
 */
export function applyDelta(cash: number, delta: number): number {
  if (!Number.isFinite(cash) || !Number.isFinite(delta)) return Number.isSafeInteger(cash) ? cash : 0;
  return Math.min(1e9, Math.max(0, Math.trunc(cash + delta)));
}

/** Taxi fare: ₹60 flag-fall + 12 paise per route metre. A 4.2 km CP→Noida
 * run pays ~₹564; a short Inner Circle hop ~₹80. Fares scale with the
 * road route, never with straight-line distance alone. */
export const TAXI_BASE_FARE = 60;
export const TAXI_PER_METRE = 0.12;
export function taxiFare(routeMetres: number): number {
  if (!Number.isFinite(routeMetres) || routeMetres < 0) return TAXI_BASE_FARE;
  return TAXI_BASE_FARE + Math.round(routeMetres * TAXI_PER_METRE);
}

/** No collisions on the passenger leg: a clean ₹50 on top of the fare. */
export const TAXI_CLEAN_BONUS = 50;

/**
 * Tip for the passenger rating (1–5 stars): 5% of the fare per star
 * above 3, so 5 stars tip 10% and 3 stars or fewer tip nothing. A rough
 * ride costs the tip, never the fare.
 */
export function taxiTip(fare: number, rating: number): number {
  if (!Number.isFinite(fare) || fare <= 0) return 0;
  const stars = Math.min(5, Math.max(1, Math.floor(rating)));
  return stars > 3 ? Math.round(fare * 0.05 * (stars - 3)) : 0;
}
