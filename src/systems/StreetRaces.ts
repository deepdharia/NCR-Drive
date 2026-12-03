/**
 * Phase 5 — street races: CP at night, NH-48 drags. Always available,
 * between chains — a timed checkpoint race against a rival driver.
 *
 * The rival is a time, not a traffic AI: each race carries a rival
 * total time and a rival split per checkpoint ("Vicky's crew" set the
 * pace), and the live split at every checkpoint tells the player how
 * far ahead or behind that pace they are. Traffic cars are on the road
 * during the race — they are the field, not the rival — because making
 * traffic race-aware would mean a second traffic AI for two races.
 * No new car models: the player races in their own car.
 *
 * Pure: no DOM, no WebGL. The Game feeds it the same per-step
 * observation as the mission framework and applies the events. One
 * race at a time; it never starts while another job is active (the
 * Game's jobBusy gate) and it never forces itself on the player.
 * Checkpoints are drive-throughs (within 10 m, any speed — stopping
 * for a race checkpoint would be absurd); the timer is the only
 * pressure. A win pays the reward every time (like a taxi fare, not a
 * one-off mission payout); the best time per race persists.
 *
 * Races (checkpoints verified on the road graph — see the Phase 5 test):
 * - CP Night Circuit: 619 m around the Inner Circle (east → south →
 *   north → east), rival 55 s. Night race: starts at 22:00.
 * - NH-48 Drag: 1,724 m Garden Stop → IFFCO Chowk, rival 120 s.
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';

export const RACE_SAVE_KEY = 'ncr-drive-races-v1';
/** Drive-through radius at a checkpoint, metres. */
export const RACE_CHECKPOINT_RADIUS_M = 10;

export interface RaceDef {
  id: string;
  name: string;
  blurb: string;
  /** Start point (the player positions here before accepting). */
  start: Point;
  /** Human-readable start for the phone card. */
  startLabel: string;
  /** Checkpoints in order; the last one is the finish. */
  checkpoints: readonly Point[];
  /** Rival total time; finishing inside it wins. */
  rivalTimeSeconds: number;
  /** Rival split per checkpoint (cumulative seconds, same pace). */
  rivalSplitsSeconds: readonly number[];
  /** Hard fail when the timer hits zero. */
  timeLimitSeconds: number;
  /** Cash paid on a win, every win. */
  reward: number;
  /** Jump the in-game clock to this minute on accept (night races). */
  startClockMinutes?: number;
}

export const STREET_RACES: readonly RaceDef[] = [
  {
    id: 'cp-night-circuit',
    name: 'CP Night Circuit',
    blurb: 'Inner Circle after dark — east arcade, south market, north arcade, back to the east. Vicky’s crew set the pace at 55 seconds. Beat it.',
    start: { x: 92, z: 0 },
    startLabel: 'CP east arcade',
    checkpoints: [
      { x: 46, z: 79.67 },
      { x: -46, z: -79.67 },
      { x: 92, z: 0 },
    ],
    rivalTimeSeconds: 55,
    rivalSplitsSeconds: [15, 35, 55],
    timeLimitSeconds: 90,
    reward: 500,
    startClockMinutes: 22 * 60,
  },
  {
    id: 'nh48-drag',
    name: 'NH-48 Drag',
    blurb: 'Garden Stop to IFFCO Chowk, flat out on the highway. Two checkpoints on the way, 1.7 km, rival pace 2 minutes. Traffic is the field — the clock is the rival.',
    start: { x: -900, z: 700 },
    startLabel: 'Garden Stop lay-by',
    checkpoints: [
      { x: -1288, z: 1191 },
      { x: -1838, z: 1741 },
      { x: -1950, z: 2010 },
    ],
    rivalTimeSeconds: 120,
    rivalSplitsSeconds: [50, 105, 120],
    timeLimitSeconds: 210,
    reward: 800,
  },
];

export function raceById(id: string): RaceDef | undefined {
  return STREET_RACES.find(r => r.id === id);
}

export type RaceState = 'idle' | 'active';
export type RaceEvent = 'checkpoint' | 'finished' | 'timeout' | null;

export interface RaceResult {
  raceId: string;
  name: string;
  won: boolean;
  elapsedSeconds: number;
  rivalTimeSeconds: number;
  reward: number;
  /** Best time for this race after this run (seconds). */
  bestSeconds: number;
  /** True when this run set a new best. */
  newBest: boolean;
}

export interface RaceCheckpointInfo {
  index: number;
  total: number;
  /** Seconds ahead of the rival split (negative = behind). */
  aheadSeconds: number;
}

export interface RacesSave {
  version: 1;
  bests: Record<string, number>;
  completed: number;
  wins: number;
}

export function freshRacesSave(): RacesSave {
  return { version: 1, bests: {}, completed: 0, wins: 0 };
}

function isRacesSave(value: unknown): value is RacesSave {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<RacesSave>;
  if (s.version !== 1) return false;
  if (!s.bests || typeof s.bests !== 'object') return false;
  if (!Number.isSafeInteger(s.completed) || (s.completed as number) < 0) return false;
  if (!Number.isSafeInteger(s.wins) || (s.wins as number) < 0) return false;
  return Object.values(s.bests as Record<string, unknown>).every(v => typeof v === 'number' && Number.isFinite(v) && (v as number) > 0);
}

export function loadRacesSave(storage: Pick<Storage, 'getItem'>): RacesSave {
  try {
    const raw = JSON.parse(storage.getItem(RACE_SAVE_KEY) ?? 'null');
    if (!isRacesSave(raw)) return freshRacesSave();
    const bests: Record<string, number> = {};
    for (const [id, v] of Object.entries(raw.bests)) if (raceById(id)) bests[id] = v as number;
    return { version: 1, bests, completed: raw.completed, wins: Math.min(raw.wins, raw.completed) };
  } catch { return freshRacesSave(); }
}

export function saveRacesSave(storage: Pick<Storage, 'getItem' | 'setItem'>, save: RacesSave): boolean {
  try { storage.setItem(RACE_SAVE_KEY, JSON.stringify(save)); return true; }
  catch { return false; }
}

export class StreetRace {
  state: RaceState = 'idle';
  elapsed = 0;
  checkpointIndex = 0;
  /** Last checkpoint split, for the toast. */
  lastCheckpoint: RaceCheckpointInfo | null = null;
  /** Set once on the `finished` event; the Game applies it once. */
  lastResult: RaceResult | null = null;
  private def: RaceDef | null = null;
  private bests = new Map<string, number>();
  private completedValue = 0;
  private winsValue = 0;

  constructor(save: RacesSave = freshRacesSave()) {
    for (const [id, v] of Object.entries(save.bests)) this.bests.set(id, v);
    this.completedValue = save.completed;
    this.winsValue = save.wins;
  }

  get active(): boolean { return this.state === 'active'; }
  get race(): RaceDef | null { return this.def; }
  get completed(): number { return this.completedValue; }
  get wins(): number { return this.winsValue; }
  /** Next race in rotation (CP first, then the drag, then CP again). */
  get next(): RaceDef { return STREET_RACES[this.completedValue % STREET_RACES.length]; }
  /** Current checkpoint target, or null when idle. */
  get target(): Point | null { return this.def ? this.def.checkpoints[this.checkpointIndex] : null; }
  get remaining(): number { return this.def ? Math.max(0, this.def.timeLimitSeconds - this.elapsed) : 0; }
  bestFor(id: string): number | undefined { return this.bests.get(id); }

  accept(): RaceDef | null {
    if (this.active) return null;
    this.def = this.next;
    this.state = 'active';
    this.elapsed = 0;
    this.checkpointIndex = 0;
    this.lastCheckpoint = null;
    this.lastResult = null;
    return this.def;
  }

  cancel(): void {
    this.state = 'idle';
    this.def = null;
    this.checkpointIndex = 0;
    this.lastCheckpoint = null;
  }

  /**
   * Advance one step. Checkpoints are drive-throughs (within the
   * radius, driving, any speed). Returns the event that fired, if any.
   */
  update(dt: number, position: Point, driving: boolean): RaceEvent {
    if (!this.active || !this.def || !(dt > 0)) return null;
    this.elapsed += dt;
    if (this.elapsed >= this.def.timeLimitSeconds) {
      this.cancel();
      return 'timeout';
    }
    const checkpoint = this.def.checkpoints[this.checkpointIndex];
    if (driving && distance(position, checkpoint) <= RACE_CHECKPOINT_RADIUS_M) {
      const ahead = this.def.rivalSplitsSeconds[this.checkpointIndex] - this.elapsed;
      this.lastCheckpoint = { index: this.checkpointIndex, total: this.def.checkpoints.length, aheadSeconds: Math.round(ahead * 10) / 10 };
      this.checkpointIndex += 1;
      if (this.checkpointIndex >= this.def.checkpoints.length) return this.finish();
      return 'checkpoint';
    }
    return null;
  }

  private finish(): RaceEvent {
    const def = this.def;
    if (!def) return null;
    const won = this.elapsed <= def.rivalTimeSeconds;
    const previousBest = this.bests.get(def.id);
    const newBest = previousBest === undefined || this.elapsed < previousBest;
    if (newBest) this.bests.set(def.id, this.elapsed);
    this.completedValue += 1;
    if (won) this.winsValue += 1;
    this.lastResult = {
      raceId: def.id,
      name: def.name,
      won,
      elapsedSeconds: this.elapsed,
      rivalTimeSeconds: def.rivalTimeSeconds,
      reward: won ? def.reward : 0,
      bestSeconds: this.bests.get(def.id)!,
      newBest,
    };
    this.state = 'idle';
    this.def = null;
    this.checkpointIndex = 0;
    return 'finished';
  }

  toSave(): RacesSave {
    const bests: Record<string, number> = {};
    for (const [id, v] of this.bests) bests[id] = v;
    return { version: 1, bests, completed: this.completedValue, wins: this.winsValue };
  }
}
