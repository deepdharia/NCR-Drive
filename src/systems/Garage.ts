/**
 * Phase 3 (open world) — garage + car ownership.
 *
 * Pure: no DOM, no WebGL. The Game owns one instance, persists it inside
 * the existing ProgressStore save (optional `garage` field — old saves
 * without it load with a fresh garage), and applies the tuning to the
 * fleet VehicleControllers.
 *
 * Ownership model (decided for Phase 3, see DECISIONS.md):
 * - The motor pool stays free to drive — every fleet car can still be
 *   entered on foot, as before. Ownership is what the garage sells: an
 *   owned car can be upgraded, is "your ride" for routing, and is the
 *   only way to own the Baaz.
 * - Parvaaz is the starter car: owned from the first save.
 * - Raahi is bought with cash (₹22,000).
 * - Baaz is NOT bought: finishing the Delivery Boy chain unlocks it and
 *   the garage hands over the keys free ("Finish this and the Baaz is
 *   yours" — db-08). Before the chain completes it is locked, never
 *   purchasable. A save that already has the Phase 2 unlock flag grants
 *   it on load.
 *
 * Upgrades are per owned car, two tracks, three tiers each, bought with
 * cash. They change only the performance numbers — acceleration and top
 * speed — through VehicleController.retune(); width/length/height (the
 * collider and the body) never change. Engine is power + top speed;
 * handling is grip + launch (a smaller acceleration/top-speed bump).
 * Every purchase re-checks cash, so an insufficient-funds tap can never
 * spend money the wallet does not have.
 */

import { VEHICLE_SPECS } from '../vehicle/VehicleSpec';
import type { VehicleSpec } from '../vehicle/VehicleSpec';

export type UpgradeKind = 'engine' | 'handling';
export const MAX_UPGRADE_TIER = 3;

export interface CarUpgrades { engine: number; handling: number }

export interface GarageSave {
  version: 1;
  owned: string[];
  selectedId: string;
  upgrades: Record<string, CarUpgrades>;
  baazUnlocked: boolean;
}

export interface GarageCarView {
  id: string;
  name: string;
  role: string;
  owned: boolean;
  /** Locked cars cannot be bought at any price (Baaz before the chain). */
  locked: boolean;
  lockNote: string;
  price: number;
  selected: boolean;
  engine: number;
  handling: number;
  /** Next-tier price, or null when maxed / not owned. */
  enginePrice: number | null;
  handlingPrice: number | null;
  /** Effective performance with upgrades applied. */
  topSpeedKmh: number;
  acceleration: number;
}

export const GARAGE_PRICES: Record<string, number> = {
  parvaaz: 0,
  raahi: 22000,
  baaz: 85000,
};

/** Per-tier prices, index = tier being bought (tier 1, 2, 3). */
export const UPGRADE_PRICES: Record<UpgradeKind, readonly number[]> = {
  engine: [4000, 9000, 16000],
  handling: [3000, 7000, 13000],
};

/** Multiplicative bonuses per tier (cumulative): [accel, top speed]. */
export const UPGRADE_BONUSES: Record<UpgradeKind, readonly (readonly [number, number])[]> = {
  engine: [[0.10, 0.06], [0.22, 0.13], [0.35, 0.22]],
  handling: [[0.05, 0.02], [0.11, 0.05], [0.18, 0.08]],
};

export const BAAZ_ID = 'baaz';
export const STARTER_CAR_ID = 'parvaaz';

export function freshGarageSave(): GarageSave {
  return { version: 1, owned: [STARTER_CAR_ID], selectedId: STARTER_CAR_ID, upgrades: {}, baazUnlocked: false };
}

function isCarId(value: unknown): value is string {
  return typeof value === 'string' && VEHICLE_SPECS.some(s => s.id === value);
}

function cleanUpgrades(value: unknown): Record<string, CarUpgrades> {
  const out: Record<string, CarUpgrades> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [id, v] of Object.entries(value as Record<string, unknown>)) {
    if (!isCarId(id)) continue;
    const u = v as Partial<CarUpgrades>;
    const engine = Number.isSafeInteger(u.engine) ? Math.min(MAX_UPGRADE_TIER, Math.max(0, u.engine as number)) : 0;
    const handling = Number.isSafeInteger(u.handling) ? Math.min(MAX_UPGRADE_TIER, Math.max(0, u.handling as number)) : 0;
    if (engine > 0 || handling > 0) out[id] = { engine, handling };
  }
  return out;
}

/** Tolerant load: garbage, old saves and unknown car ids all degrade to
 * a fresh garage instead of throwing. Never throws. */
export function loadGarageSave(value: unknown): GarageSave {
  const fresh = freshGarageSave();
  if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 1) return fresh;
  const raw = value as Partial<GarageSave>;
  const owned = Array.isArray(raw.owned) ? raw.owned.filter(isCarId) : [];
  if (!owned.includes(STARTER_CAR_ID)) owned.unshift(STARTER_CAR_ID);
  const baazUnlocked = raw.baazUnlocked === true;
  if (baazUnlocked && !owned.includes(BAAZ_ID)) owned.push(BAAZ_ID);
  const upgrades = cleanUpgrades(raw.upgrades);
  // Upgrades on a car you do not own are dropped — they cannot exist.
  for (const id of Object.keys(upgrades)) if (!owned.includes(id)) delete upgrades[id];
  const selectedId = isCarId(raw.selectedId) && owned.includes(raw.selectedId as string)
    ? (raw.selectedId as string) : STARTER_CAR_ID;
  return { version: 1, owned, selectedId, upgrades, baazUnlocked };
}

export type GarageResult =
  | { success: true; cash: number; message: string }
  | { success: false; reason: 'insufficient-funds' | 'already-owned' | 'locked' | 'not-owned' | 'maxed' | 'unknown-car'; message: string };

export function specById(id: string): VehicleSpec | undefined {
  return VEHICLE_SPECS.find(s => s.id === id);
}

export class Garage {
  private save: GarageSave;

  /**
   * @param save persisted garage state (fresh when the save predates it).
   * @param baazUnlocked the Phase 2 chain-completion flag — a save that
   * already earned the Baaz grants it here, so the unlock is never lost
   * between Phase 2 and the first garage visit.
   */
  constructor(save: GarageSave = freshGarageSave(), baazUnlocked = false) {
    this.save = loadGarageSave(save);
    if (baazUnlocked) this.unlockBaaz();
  }

  get selectedId(): string { return this.save.selectedId; }
  get baazUnlocked(): boolean { return this.save.baazUnlocked; }
  get ownedIds(): string[] { return [...this.save.owned]; }

  isOwned(id: string): boolean { return this.save.owned.includes(id); }
  isLocked(id: string): boolean { return id === BAAZ_ID && !this.save.baazUnlocked; }
  priceOf(id: string): number { return GARAGE_PRICES[id] ?? 0; }

  /** Chain completion hands over the keys free. Idempotent — calling it
   * twice still owns exactly one Baaz. */
  unlockBaaz(): void {
    this.save.baazUnlocked = true;
    if (!this.save.owned.includes(BAAZ_ID)) this.save.owned.push(BAAZ_ID);
  }

  /** Buy an owned-list car with cash. Returns the new balance on success;
   * on refusal the balance is untouched. */
  buy(id: string, cash: number): GarageResult {
    if (!specById(id)) return { success: false, reason: 'unknown-car', message: `No car called ${id} in the garage.` };
    if (this.isOwned(id)) return { success: false, reason: 'already-owned', message: `${specById(id)!.name} is already yours.` };
    if (this.isLocked(id)) return { success: false, reason: 'locked', message: 'The Baaz unlocks when you finish the Delivery Boy chain — it cannot be bought.' };
    const price = this.priceOf(id);
    if (!Number.isFinite(cash) || cash < price) return { success: false, reason: 'insufficient-funds', message: `Not enough cash — the ${specById(id)!.name} costs ₹${price.toLocaleString('en-IN')}.` };
    this.save.owned.push(id);
    this.save.selectedId = id;
    return { success: true, cash: cash - price, message: `${specById(id)!.name} is yours! ₹${price.toLocaleString('en-IN')} paid. It is parked in the motor pool — route to it from the Garage tab.` };
  }

  /** Pick your ride: the owned car the phone routes you to, and the car
   * selectNearbyCar prefers when it is close. Never spends cash. */
  select(id: string): boolean {
    if (!this.isOwned(id)) return false;
    this.save.selectedId = id;
    return true;
  }

  upgradePrice(id: string, kind: UpgradeKind): number | null {
    if (!this.isOwned(id)) return null;
    const tier = this.tierOf(id, kind);
    if (tier >= MAX_UPGRADE_TIER) return null;
    return UPGRADE_PRICES[kind][tier];
  }

  tierOf(id: string, kind: UpgradeKind): number {
    return this.save.upgrades[id]?.[kind] ?? 0;
  }

  /** Buy the next tier of one track. Refusals never spend. */
  upgrade(id: string, kind: UpgradeKind, cash: number): GarageResult {
    if (!specById(id)) return { success: false, reason: 'unknown-car', message: `No car called ${id} in the garage.` };
    if (!this.isOwned(id)) return { success: false, reason: 'not-owned', message: `Buy the ${specById(id)!.name} before upgrading it.` };
    const price = this.upgradePrice(id, kind);
    if (price === null) return { success: false, reason: 'maxed', message: `${specById(id)!.name} ${kind} is already at max tier.` };
    if (!Number.isFinite(cash) || cash < price) return { success: false, reason: 'insufficient-funds', message: `Not enough cash — ${kind} tier ${this.tierOf(id, kind) + 1} costs ₹${price.toLocaleString('en-IN')}.` };
    const next = { ...(this.save.upgrades[id] ?? { engine: 0, handling: 0 }) };
    next[kind] += 1;
    this.save.upgrades[id] = next;
    const eff = this.effectiveSpec(id);
    return { success: true, cash: cash - price, message: `${specById(id)!.name} ${kind} tier ${next[kind]} fitted · top speed now ${Math.round(eff.maxSpeed * 3.6)} km/h.` };
  }

  /** Effective performance with upgrades applied (m/s, as VehicleSpec). */
  effectiveSpec(id: string): { acceleration: number; maxSpeed: number } {
    const base = specById(id);
    if (!base) return { acceleration: 0, maxSpeed: 0 };
    const u = this.save.upgrades[id] ?? { engine: 0, handling: 0 };
    let accelBonus = 0, topBonus = 0;
    for (const kind of ['engine', 'handling'] as const) {
      const tier = u[kind];
      if (tier > 0) {
        const [a, t] = UPGRADE_BONUSES[kind][tier - 1];
        accelBonus += a; topBonus += t;
      }
    }
    return { acceleration: base.acceleration * (1 + accelBonus), maxSpeed: base.maxSpeed * (1 + topBonus) };
  }

  /** One row per roster car, for the phone Garage tab. */
  cars(): GarageCarView[] {
    return VEHICLE_SPECS.map(spec => {
      const owned = this.isOwned(spec.id);
      const locked = this.isLocked(spec.id);
      const eff = this.effectiveSpec(spec.id);
      return {
        id: spec.id,
        name: spec.name,
        role: spec.role,
        owned,
        locked,
        lockNote: locked ? 'Finish the Delivery Boy chain — the Baaz is yours free, it is never for sale.' : '',
        price: this.priceOf(spec.id),
        selected: this.save.selectedId === spec.id,
        engine: this.tierOf(spec.id, 'engine'),
        handling: this.tierOf(spec.id, 'handling'),
        enginePrice: this.upgradePrice(spec.id, 'engine'),
        handlingPrice: this.upgradePrice(spec.id, 'handling'),
        topSpeedKmh: Math.round(eff.maxSpeed * 3.6),
        acceleration: Math.round(eff.acceleration * 10) / 10,
      };
    });
  }

  toSave(): GarageSave {
    return {
      version: 1,
      owned: [...this.save.owned],
      selectedId: this.save.selectedId,
      upgrades: Object.fromEntries(Object.entries(this.save.upgrades).map(([id, u]) => [id, { ...u }])),
      baazUnlocked: this.save.baazUnlocked,
    };
  }
}
