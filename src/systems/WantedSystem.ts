/**
 * Phase 1 (open world) — wanted system v1.
 *
 * Pure: no DOM, no WebGL, no imports from the game loop. The Game feeds it
 * offense events (detected from collisions / speed / signals) and a
 * per-frame visibility snapshot; this module owns the level, the decay,
 * the busted/escaped outcomes and how many police cars pursue.
 *
 * Offense list (small and explicit — v1):
 * - hitPedestrian: the driven car touches a pedestrian ......... +2 levels
 * - hitCar: the driven car hits another car hard enough to jolt +1 level
 * - speeding: sustained 20+ km/h over the road limit ........... +1 level
 * Deliberately NOT in v1: running a red light. The 15 junction signals
 * are static visuals (StreetProps: highway approaches show green,
 * main-road approaches show red, permanently — no cycle state), so there
 * is no honest way to tell a red-light run from normal driving yet. A
 * cycling signal state is a later-phase job; until then the offense
 * would fire at every main-road junction and is left out.
 * Each offense kind has its own cooldown so one crash cannot stack the
 * level in a single frame. Level caps at 5.
 *
 * Decay: the level only falls while the player is hidden — no police car
 * in sight (Game reports `hidden`) and moving slowly or on foot. One
 * level per 12 s hidden. Waiting in the open does not decay: the cops
 * can still see you.
 *
 * Outcomes: busted when a pursuer is on top of the player while the
 * player is slow (Game reports the nearest pursuer distance + speed);
 * escaped fires once when the level decays back to 0 after being wanted.
 * Both are minimal in v1: busted clears the level and the player keeps
 * playing (no jail sequence yet); escaped is a toast, not a reward.
 *
 * Phase 5 — heat floor. A chase mission can set a floor (2 on the
 * highway chase, 3 on the finale): while the floor is set, decay stops
 * at the floor — hiding sheds heat down to the floor, never below it,
 * so the run is ended by outrunning, not by waiting. The floor is 0 by
 * default, which is exactly v1 behaviour; the Game sets it on accept
 * and clears it when the mission ends. A bust still clears the level
 * to 0 (the mission fails with it, and the Game clears the floor).
 */

export type WantedOffense = 'hitPedestrian' | 'hitCar' | 'speeding';

export const WANTED_MAX_LEVEL = 5;
/** Police pursuers at level L (0 at level 0, up to 3). */
export const WANTED_MAX_PURSUERS = 3;

const OFFENSE_POINTS: Record<WantedOffense, number> = {
  hitPedestrian: 2,
  hitCar: 1,
  speeding: 1,
};

/** Seconds before the same offense kind can raise the level again. */
const OFFENSE_COOLDOWN_S: Record<WantedOffense, number> = {
  hitPedestrian: 3,
  hitCar: 3,
  speeding: 20,
};

/** Seconds hidden to shed one wanted level. */
export const WANTED_DECAY_SECONDS = 12;
/** A pursuer this close while the player is slow counts as caught. */
export const BUSTED_DISTANCE_M = 4.5;
export const BUSTED_SPEED_KMH = 8;
/** Seconds pinned by a pursuer before the bust lands. */
export const BUSTED_HOLD_SECONDS = 3;

export type WantedStatus = 'clean' | 'wanted' | 'busted' | 'escaped';

export interface WantedSnapshot {
  level: number;
  status: WantedStatus;
  pursuers: number;
}

/**
 * Visibility + movement snapshot the Game supplies every step.
 * - hidden: no police car within sight (Game: no pursuer within 60 m).
 * - speedKmh: the player's current speed (driving or on foot).
 * - nearestPursuerM: distance to the closest police car, or Infinity.
 */
export interface WantedUpdateInput {
  hidden: boolean;
  speedKmh: number;
  nearestPursuerM: number;
}

export class WantedSystem {
  private levelValue = 0;
  private statusValue: WantedStatus = 'clean';
  private elapsed = 0;
  private hiddenTime = 0;
  private pinnedTime = 0;
  private escapedNotified = false;
  private lastOffenseAt = new Map<WantedOffense, number>();
  /** Phase 5 — heat floor (0 = no floor, v1 behaviour). */
  private heatFloorValue = 0;

  get level(): number { return this.levelValue; }
  /** The level decay cannot go below while the floor is set. */
  get heatFloor(): number { return this.heatFloorValue; }

  /** Set the heat floor (clamped 0..5). 0 removes it. */
  setHeatFloor(level: number): void {
    this.heatFloorValue = Math.max(0, Math.min(WANTED_MAX_LEVEL, Math.floor(level)));
  }

  /** Remove the heat floor; decay can reach 0 again. */
  clearHeatFloor(): void {
    this.heatFloorValue = 0;
  }
  get status(): WantedStatus { return this.statusValue; }
  /** Police cars pursuing right now (0 when clean). */
  get pursuers(): number {
    return this.levelValue === 0 ? 0 : Math.min(this.levelValue, WANTED_MAX_PURSUERS);
  }
  get snapshot(): WantedSnapshot {
    return { level: this.levelValue, status: this.statusValue, pursuers: this.pursuers };
  }

  /**
   * Record an offense. Returns the new level. Ignored while the same
   * kind is inside its cooldown, and ignored entirely while busted
   * (the bust clears the slate first — see update()).
   */
  recordOffense(kind: WantedOffense): number {
    if (this.statusValue === 'busted') return this.levelValue;
    const last = this.lastOffenseAt.get(kind);
    if (last !== undefined && this.elapsed - last < OFFENSE_COOLDOWN_S[kind]) return this.levelValue;
    this.lastOffenseAt.set(kind, this.elapsed);
    this.levelValue = Math.min(WANTED_MAX_LEVEL, this.levelValue + OFFENSE_POINTS[kind]);
    if (this.levelValue > 0) {
      this.statusValue = 'wanted';
      this.escapedNotified = false;
    }
    return this.levelValue;
  }

  /**
   * Advance the clock. Returns 'busted' | 'escaped' when that outcome
   * fires on this call, otherwise null. Decay and the bust timer both
   * live here so the Game only passes observations.
   */
  update(dt: number, input: WantedUpdateInput): 'busted' | 'escaped' | null {
    if (!Number.isFinite(dt) || dt <= 0) return null;
    this.elapsed += dt;
    if (this.statusValue === 'busted') return null;

    // Busted: a pursuer pinned on a slow player for BUSTED_HOLD_SECONDS.
    if (this.levelValue > 0 && input.nearestPursuerM <= BUSTED_DISTANCE_M && input.speedKmh < BUSTED_SPEED_KMH) {
      this.pinnedTime += dt;
      if (this.pinnedTime >= BUSTED_HOLD_SECONDS) {
        this.levelValue = 0;
        this.hiddenTime = 0;
        this.pinnedTime = 0;
        this.statusValue = 'busted';
        return 'busted';
      }
    } else {
      this.pinnedTime = 0;
    }

    // Decay: hidden and slow (or on foot) sheds one level per window,
    // down to the heat floor — never below it while the floor is set.
    // Time hidden AT the floor does not bank: it must not shed two
    // levels the moment the floor clears.
    if (this.levelValue > 0 && input.hidden && input.speedKmh < 15) {
      if (this.levelValue > this.heatFloorValue) {
        this.hiddenTime += dt;
        while (this.hiddenTime >= WANTED_DECAY_SECONDS && this.levelValue > this.heatFloorValue) {
          this.hiddenTime -= WANTED_DECAY_SECONDS;
          this.levelValue -= 1;
        }
      } else {
        this.hiddenTime = 0;
      }
      if (this.levelValue === 0 && !this.escapedNotified) {
        this.escapedNotified = true;
        this.statusValue = 'escaped';
        return 'escaped';
      }
    } else {
      this.hiddenTime = 0;
    }
    return null;
  }

  /** Player acknowledges the busted/escaped banner; back to clean. */
  clearStatus(): void {
    if (this.statusValue === 'busted' || this.statusValue === 'escaped') this.statusValue = 'clean';
  }

  /** Test / debug hook: set the level directly (clamped 0..5). */
  debugSetLevel(level: number): void {
    this.levelValue = Math.max(0, Math.min(WANTED_MAX_LEVEL, Math.floor(level)));
    this.statusValue = this.levelValue > 0 ? 'wanted' : 'clean';
    this.hiddenTime = 0;
    this.pinnedTime = 0;
  }
}
