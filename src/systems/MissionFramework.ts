/**
 * Phase 2 (open world) — ONE mission framework; missions are content.
 *
 * Pure: no DOM, no WebGL, no imports from the game loop. The Game owns one
 * instance, feeds it a per-step observation, and applies the events it
 * returns (objective toast, completion payout, failure toast, finish card).
 * Cargo care is sampled here from the same observation (the ported
 * CargoCare module), so stars and the care bonus share one definition of
 * "drove gently".
 *
 * Lifecycle: offered → active → completed / failed. A chain unlocks in
 * order: the next mission is offered only when every earlier mission in
 * the chain is completed. A failed mission is offered again (retry, no
 * penalty). A completed mission can be replayed for a better star rating;
 * the best stars / best time are kept and the reward pays again.
 *
 * Fail states (all explicit, all in the briefing):
 * - too slow: the mission timer hits zero.
 * - wrecked: 3 hard impacts (a fresh collision at 36+ km/h) in one run.
 * - busted: the police bust the player mid-mission (Game reports it from
 *   the WantedSystem outcome — the level alone never fails a mission).
 *
 * Stars: 1 for finishing, +1 for finishing inside the par time, +1 for
 * cargo care ≥ 85/100. Payout = base reward + care bonus (₹0–100 from
 * the ported careBonus curve). Rewards pay once per completion event —
 * the framework returns the result exactly once; the Game applies it.
 *
 * Persistence: a separate versioned localStorage key
 * (`ncr-drive-missions-v1`, same storage as ProgressStore, same pattern
 * as Surprise's local bests). ProgressStore itself is untouched — the
 * money field (`cash`) already exists there, so no second currency and
 * no save-schema version bump. An interrupted active mission restores
 * with its remaining time, objective, damage and care condition.
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';
import { CargoCare, careBonus } from './CargoCare';

export const MISSION_SAVE_KEY = 'ncr-drive-missions-v1';

export type MissionObjectiveKind = 'reach' | 'pickup' | 'deliver';
export type MissionMode = 'drive' | 'foot';

export interface MissionObjectiveDef {
  id: string;
  kind: MissionObjectiveKind;
  title: string;
  target: Point;
  mode: MissionMode;
  /** Arrival radius in metres (default 5 driving, 3.5 on foot). */
  radius?: number;
  /** Seconds stopped inside the radius before the objective lands (default 1.5). */
  dwellSeconds?: number;
}

export interface MissionDef {
  id: string;
  chain: string;
  /** Order inside the chain (0-based); unlocks are sequential. */
  order: number;
  title: string;
  giver: string;
  briefing: string;
  failText: string;
  objectives: readonly MissionObjectiveDef[];
  /** Hard fail when the timer hits zero. */
  timeLimitSeconds: number;
  /** Finish inside this for the time star. */
  parSeconds: number;
  baseReward: number;
  /** Fragile cargo: the briefing stresses care; stars still use the same ≥85 rule. */
  fragile?: boolean;
  /** Jump the in-game clock to this minute on accept (night missions). */
  startClockMinutes?: number;
}

export type MissionStatus = 'offered' | 'active' | 'completed' | 'failed' | 'locked';

export interface MissionRecord {
  status: 'completed' | 'failed';
  stars: number;
  bestTimeSeconds?: number;
}

export interface MissionResult {
  missionId: string;
  title: string;
  giver: string;
  completed: boolean;
  /** 0 on failure, 1–3 on completion. */
  stars: number;
  payout: number;
  baseReward: number;
  careBonus: number;
  elapsedSeconds: number;
  care: number;
  careTitle: string;
  explanation: string;
  failReason?: 'timeout' | 'wrecked' | 'busted';
  failText?: string;
  /** True when this completion finished the whole chain. */
  chainComplete?: boolean;
}

export interface MissionUpdateInput {
  position: Point;
  driving: boolean;
  /** km/h, for the stopped check. */
  kmh: number;
  /** Signed m/s (car speed, or player speed on foot — unused on foot). */
  speed: number;
  steering: number;
  /** Signed m/s² from the vehicle model. */
  acceleration: number;
  /** Fresh collision this step (VehicleController.impact). */
  impact: boolean;
  /** True on the step the WantedSystem bust lands. */
  busted: boolean;
}

export type MissionEvent = 'objective' | 'completed' | 'failed';

/** Hard impacts that wreck the run (each is a fresh collision at 36+ km/h). */
export const WRECK_HARD_IMPACTS = 3;
/** Speed (m/s) at or above which a fresh impact counts as hard. */
export const HARD_IMPACT_SPEED = 10;
/** Care score at or above which the care star is earned. */
export const CARE_STAR_THRESHOLD = 85;

export interface MissionSave {
  version: 1;
  records: Record<string, MissionRecord>;
  active?: {
    id: string;
    objectiveIndex: number;
    remaining: number;
    elapsed: number;
    damage: number;
    hardImpacts: number;
    careCondition: number;
  };
  firstCarUnlocked: boolean;
}

export function freshMissionSave(): MissionSave {
  return { version: 1, records: {}, firstCarUnlocked: false };
}

function isRecord(value: unknown): value is MissionRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<MissionRecord>;
  if (r.status !== 'completed' && r.status !== 'failed') return false;
  if (!Number.isSafeInteger(r.stars) || (r.stars as number) < 0 || (r.stars as number) > 3) return false;
  if (r.bestTimeSeconds !== undefined && (!Number.isFinite(r.bestTimeSeconds) || (r.bestTimeSeconds as number) < 0)) return false;
  return true;
}

export function loadMissionSave(storage: Pick<Storage, 'getItem'>): MissionSave {
  try {
    const raw = JSON.parse(storage.getItem(MISSION_SAVE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || raw.version !== 1 || typeof raw.records !== 'object' || !raw.records) return freshMissionSave();
    const records: Record<string, MissionRecord> = {};
    for (const [id, v] of Object.entries(raw.records as Record<string, unknown>)) {
      if (typeof id === 'string' && isRecord(v)) records[id] = { status: v.status, stars: v.stars, ...(v.bestTimeSeconds !== undefined ? { bestTimeSeconds: v.bestTimeSeconds } : {}) };
    }
    let active: MissionSave['active'];
    const a = raw.active as Partial<NonNullable<MissionSave['active']>> | undefined;
    if (a && typeof a.id === 'string' && Number.isSafeInteger(a.objectiveIndex) && (a.objectiveIndex as number) >= 0
      && Number.isFinite(a.remaining) && (a.remaining as number) > 0 && Number.isFinite(a.elapsed) && (a.elapsed as number) >= 0
      && Number.isSafeInteger(a.damage) && Number.isSafeInteger(a.hardImpacts)
      && Number.isFinite(a.careCondition) && (a.careCondition as number) >= 0 && (a.careCondition as number) <= 100) {
      active = { id: a.id, objectiveIndex: a.objectiveIndex as number, remaining: a.remaining as number, elapsed: a.elapsed as number, damage: a.damage as number, hardImpacts: a.hardImpacts as number, careCondition: a.careCondition as number };
    }
    return { version: 1, records, ...(active ? { active } : {}), firstCarUnlocked: raw.firstCarUnlocked === true };
  } catch { return freshMissionSave(); }
}

export function saveMissionSave(storage: Pick<Storage, 'getItem' | 'setItem'>, save: MissionSave): boolean {
  try { storage.setItem(MISSION_SAVE_KEY, JSON.stringify(save)); return true; }
  catch { return false; }
}

interface ActiveRun {
  def: MissionDef;
  objectiveIndex: number;
  remaining: number;
  elapsed: number;
  dwell: number;
  damage: number;
  hardImpacts: number;
  care: CargoCare;
}

export class MissionFramework {
  private readonly defs: readonly MissionDef[];
  private readonly byId = new Map<string, MissionDef>();
  private records = new Map<string, MissionRecord>();
  private activeRun: ActiveRun | null = null;
  /** True once every mission in the first chain is completed. Set by the
   * Game when it applies a chain completion (the unlock flag itself lives
   * in the save). */
  firstCarUnlocked = false;
  /** The last result, for the finish card. Cleared when a new mission starts. */
  lastResult: MissionResult | null = null;

  constructor(defs: readonly MissionDef[], save: MissionSave = freshMissionSave()) {
    this.defs = [...defs].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    for (const def of this.defs) this.byId.set(def.id, def);
    for (const [id, record] of Object.entries(save.records)) if (this.byId.has(id)) this.records.set(id, record);
    this.firstCarUnlocked = save.firstCarUnlocked;
    if (save.active) {
      const def = this.byId.get(save.active.id);
      if (def && save.active.objectiveIndex < def.objectives.length) {
        const care = new CargoCare();
        care.condition = save.active.careCondition;
        this.activeRun = { def, objectiveIndex: save.active.objectiveIndex, remaining: save.active.remaining, elapsed: save.active.elapsed, dwell: 0, damage: save.active.damage, hardImpacts: save.active.hardImpacts, care };
      }
    }
  }

  get active(): ActiveRun | null { return this.activeRun; }
  get activeDef(): MissionDef | null { return this.activeRun?.def ?? null; }
  get activeObjective(): MissionObjectiveDef | null {
    return this.activeRun ? this.activeRun.def.objectives[this.activeRun.objectiveIndex] : null;
  }
  get activeRemaining(): number { return this.activeRun ? Math.max(0, this.activeRun.remaining) : 0; }
  get activeElapsed(): number { return this.activeRun ? this.activeRun.elapsed : 0; }

  statusOf(id: string): MissionStatus {
    if (this.activeRun?.def.id === id) return 'active';
    const record = this.records.get(id);
    if (record) return record.status;
    const def = this.byId.get(id);
    if (!def) return 'offered';
    const earlier = this.defs.filter(d => d.chain === def.chain && d.order < def.order);
    if (earlier.some(d => this.records.get(d.id)?.status !== 'completed')) return 'locked';
    return 'offered';
  }

  recordOf(id: string): MissionRecord | undefined { return this.records.get(id); }

  /** The next mission in chain order that is not completed and not active.
   * Failed missions come back as offered (retry). */
  nextOffered(chain?: string): MissionDef | undefined {
    const list = chain ? this.defs.filter(d => d.chain === chain) : this.defs;
    return list.find(d => d.id !== this.activeRun?.def.id && this.records.get(d.id)?.status !== 'completed');
  }

  /** All missions in the chain completed (the chain-completion unlock). */
  isChainComplete(chain: string): boolean {
    const list = this.defs.filter(d => d.chain === chain);
    return list.length > 0 && list.every(d => this.records.get(d.id)?.status === 'completed');
  }

  /**
   * Start a mission. The next offered mission in its chain can start, and
   * a completed mission can be replayed for a better star rating. Locked
   * missions (earlier chain missions incomplete) cannot start.
   */
  accept(id: string): MissionDef | null {
    if (this.activeRun) return null;
    const def = this.byId.get(id);
    if (!def) return null;
    const isNext = this.nextOffered(def.chain)?.id === id;
    const isReplay = this.records.get(id)?.status === 'completed';
    if (!isNext && !isReplay) return null;
    this.activeRun = { def, objectiveIndex: 0, remaining: def.timeLimitSeconds, elapsed: 0, dwell: 0, damage: 0, hardImpacts: 0, care: new CargoCare() };
    this.lastResult = null;
    return def;
  }

  /** Abandon the active mission (recovery, or the player walks away). No payout. */
  cancel(): boolean {
    if (!this.activeRun) return false;
    this.activeRun = null;
    return true;
  }

  /**
   * Advance the active mission by one fixed step. Returns the event that
   * fired on this step, if any. The Game applies the result exactly once:
   * completion pays out, failure toasts — this method only reports.
   */
  update(dt: number, input: MissionUpdateInput): MissionEvent | null {
    const run = this.activeRun;
    if (!run || !(dt > 0)) return null;

    // Cargo care samples the driven car only; on-foot legs drain nothing.
    if (input.driving) {
      run.care.sample(dt, { acceleration: input.acceleration, speed: input.speed, steering: input.steering, impact: input.impact });
    }

    // Busted by the police ends the run, whatever the timer says.
    if (input.busted) return this.finishRun(false, 'busted');

    // A fresh hard impact wrecks the cargo — three and the run is over.
    // Only while driving: a parked car's impact flag is always false.
    if (input.driving && input.impact && Math.abs(input.speed) >= HARD_IMPACT_SPEED) {
      run.hardImpacts += 1;
      run.damage = Math.min(100, run.damage + Math.ceil(100 / WRECK_HARD_IMPACTS));
      if (run.hardImpacts >= WRECK_HARD_IMPACTS) return this.finishRun(false, 'wrecked');
    }

    run.remaining -= dt;
    run.elapsed += dt;
    if (run.remaining <= 0) return this.finishRun(false, 'timeout');

    const objective = run.def.objectives[run.objectiveIndex];
    const radius = objective.radius ?? (objective.mode === 'drive' ? 5 : 3.5);
    const stopped = input.kmh <= 2;
    const modeOk = objective.mode === 'drive' ? input.driving : !input.driving;
    if (modeOk && stopped && distance(input.position, objective.target) <= radius) {
      run.dwell += dt;
      if (run.dwell >= (objective.dwellSeconds ?? 1.5)) {
        run.dwell = 0;
        if (run.objectiveIndex + 1 < run.def.objectives.length) {
          run.objectiveIndex += 1;
          return 'objective';
        }
        return this.finishRun(true);
      }
    } else {
      run.dwell = 0;
    }
    return null;
  }

  private finishRun(completed: boolean, failReason?: 'timeout' | 'wrecked' | 'busted'): MissionEvent {
    const run = this.activeRun;
    if (!run) return 'failed';
    this.activeRun = null;
    const care = Math.round(run.care.condition);
    const bonus = careBonus(run.care.condition);
    let stars = 0;
    if (completed) {
      stars = 1 + (run.elapsed <= run.def.parSeconds ? 1 : 0) + (care >= CARE_STAR_THRESHOLD ? 1 : 0);
      const previous = this.records.get(run.def.id);
      this.records.set(run.def.id, {
        status: 'completed',
        stars: Math.max(stars, previous?.stars ?? 0),
        bestTimeSeconds: previous?.bestTimeSeconds === undefined ? run.elapsed : Math.min(previous.bestTimeSeconds, run.elapsed),
      });
    } else {
      // A failed replay never erases an earlier completion.
      if (this.records.get(run.def.id)?.status !== 'completed') {
        this.records.set(run.def.id, { status: 'failed', stars: 0 });
      }
    }
    const chainComplete = completed && this.isChainComplete(run.def.chain);
    this.lastResult = {
      missionId: run.def.id,
      title: run.def.title,
      giver: run.def.giver,
      completed,
      stars,
      payout: completed ? run.def.baseReward + bonus : 0,
      baseReward: run.def.baseReward,
      careBonus: completed ? bonus : 0,
      elapsedSeconds: run.elapsed,
      care,
      careTitle: run.care.title,
      explanation: run.care.explanation,
      ...(failReason ? { failReason, failText: run.def.failText } : {}),
      ...(chainComplete ? { chainComplete: true } : {}),
    };
    return completed ? 'completed' : 'failed';
  }

  toSave(): MissionSave {
    const records: Record<string, MissionRecord> = {};
    for (const [id, record] of this.records) records[id] = record;
    const save: MissionSave = { version: 1, records, firstCarUnlocked: this.firstCarUnlocked };
    if (this.activeRun) {
      save.active = {
        id: this.activeRun.def.id,
        objectiveIndex: this.activeRun.objectiveIndex,
        remaining: this.activeRun.remaining,
        elapsed: this.activeRun.elapsed,
        damage: this.activeRun.damage,
        hardImpacts: this.activeRun.hardImpacts,
        careCondition: Math.round(this.activeRun.care.condition),
      };
    }
    return save;
  }
}
