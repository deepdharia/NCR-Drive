/**
 * Phase 5 — Trouble chase helpers: the heat floor map and the scripted
 * DND roadblock. Both are pure and small on purpose: the WantedSystem
 * owns the level, the MissionFramework owns the mission, and this module
 * is the only place that knows which Trouble mission runs hot and where
 * the roadblock sits.
 *
 * Heat floor: while a chase/finale mission is active the wanted level
 * cannot decay below the floor (2 on the chase, 3 on the finale). The
 * Game sets it on accept and clears it on completion, failure or
 * recovery — the floor never survives the mission that set it. Lay Low
 * (tr-04) has no floor, which is what makes hiding work there.
 *
 * Roadblock: a one-shot warning. Armed on the finale accept, it fires
 * once when the player comes within 60 m of the DND flyway midpoint
 * while wanted level 2+. It changes nothing by itself — no fail state,
 * no forced heat — it is the toast that tells the player the flyway is
 * blocked and the back route is the way through. The Game disarms it
 * when the mission ends.
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';
import { TROUBLE_ROADBLOCK_POINT } from './TroubleChain';

export { TROUBLE_ROADBLOCK_POINT };

/** Wanted level the heat cannot decay below, per Trouble mission id. */
export const TROUBLE_HEAT_FLOOR: Record<string, number> = {
  'tr-03-highway-chase': 2,
  'tr-05-one-last-run': 3,
};

export function heatFloorForMission(missionId: string): number {
  return TROUBLE_HEAT_FLOOR[missionId] ?? 0;
}

/** The roadblock sits on the DND flyway midpoint (the Shaadi jam point). */
export const ROADBLOCK_POINT: Point = { ...TROUBLE_ROADBLOCK_POINT };
/** Fires when the player is this close to the roadblock. */
export const ROADBLOCK_RADIUS_M = 60;
/** Only a wanted player meets a roadblock — a clean driver just drives past. */
export const ROADBLOCK_MIN_WANTED = 2;

export class Roadblock {
  private armedValue = false;
  private triggeredValue = false;

  get armed(): boolean { return this.armedValue; }
  get triggered(): boolean { return this.triggeredValue; }

  arm(): void {
    this.armedValue = true;
    this.triggeredValue = false;
  }

  disarm(): void {
    this.armedValue = false;
    this.triggeredValue = false;
  }

  /**
   * Check once per step (the Game calls this at 10 Hz): true exactly
   * once, on the first step the player is inside the radius while
   * wanted at the minimum level. False in every other state, including
   * when disarmed or already triggered.
   */
  check(position: Point, wantedLevel: number): boolean {
    if (!this.armedValue || this.triggeredValue) return false;
    if (wantedLevel < ROADBLOCK_MIN_WANTED) return false;
    if (distance(position, ROADBLOCK_POINT) > ROADBLOCK_RADIUS_M) return false;
    this.triggeredValue = true;
    return true;
  }
}
