/**
 * Phase 5 — daily challenges: one small rotating challenge per day,
 * date-keyed, no server. Five challenges rotate by calendar day, so
 * the same challenge never repeats two days running and the pool is
 * small enough to learn. Progress comes from things the player already
 * does (missions, taxi, races, chai, photos) — the Game feeds events
 * in; this module only counts the one that is today's challenge.
 *
 * The reward pays once per day, automatically, the moment the target
 * is hit: `record()` returns the reward (₹150–400) exactly once, and
 * 0 afterwards — there is no claim button to forget and no second
 * payout to guard. A new day resets progress (the stored date key is
 * compared to today's on load; a mismatch loads fresh for today).
 * Old or corrupt saves load as a fresh day, never a throw.
 */

export const DAILY_SAVE_KEY = 'ncr-drive-dailies-v1';

export type DailyEventKind = 'clean-delivery' | 'taxi-trip' | 'race-win' | 'chai' | 'photo';

export interface DailyChallengeDef {
  id: string;
  kind: DailyEventKind;
  text: string;
  target: number;
  reward: number;
}

export const DAILY_CHALLENGES: readonly DailyChallengeDef[] = [
  { id: 'clean-three', kind: 'clean-delivery', text: '3 clean deliveries (care 85+)', target: 3, reward: 300 },
  { id: 'taxi-two', kind: 'taxi-trip', text: '2 taxi trips', target: 2, reward: 200 },
  { id: 'race-win', kind: 'race-win', text: 'Win a street race', target: 1, reward: 400 },
  { id: 'chai-five', kind: 'chai', text: 'Collect 5 chai stalls', target: 5, reward: 150 },
  { id: 'photo-one', kind: 'photo', text: 'Snap a photo spot', target: 1, reward: 200 },
];

/** Local calendar day, YYYY-MM-DD. */
export function dateKeyFor(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today's challenge, by rotation: days since the epoch mod pool size. */
export function challengeForDate(dateKey: string): DailyChallengeDef {
  const [y, m, d] = dateKey.split('-').map(Number);
  const days = Math.floor(Date.UTC(y, (m ?? 1) - 1, d ?? 1) / 86400000);
  const index = ((days % DAILY_CHALLENGES.length) + DAILY_CHALLENGES.length) % DAILY_CHALLENGES.length;
  return DAILY_CHALLENGES[index];
}

export interface DailiesSave {
  version: 1;
  dateKey: string;
  challengeId: string;
  progress: number;
  claimed: boolean;
}

export function freshDailiesSave(dateKey: string): DailiesSave {
  const def = challengeForDate(dateKey);
  return { version: 1, dateKey, challengeId: def.id, progress: 0, claimed: false };
}

export function loadDailiesSave(storage: Pick<Storage, 'getItem'>, dateKey: string): DailiesSave {
  try {
    const raw = JSON.parse(storage.getItem(DAILY_SAVE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || raw.version !== 1 || raw.dateKey !== dateKey) return freshDailiesSave(dateKey);
    const def = challengeForDate(dateKey);
    if (raw.challengeId !== def.id) return freshDailiesSave(dateKey);
    const progress = Number.isSafeInteger(raw.progress) ? Math.min(def.target, Math.max(0, raw.progress as number)) : 0;
    return { version: 1, dateKey, challengeId: def.id, progress, claimed: raw.claimed === true };
  } catch { return freshDailiesSave(dateKey); }
}

export function saveDailiesSave(storage: Pick<Storage, 'getItem' | 'setItem'>, save: DailiesSave): boolean {
  try { storage.setItem(DAILY_SAVE_KEY, JSON.stringify(save)); return true; }
  catch { return false; }
}

export class DailyChallenges {
  private readonly def: DailyChallengeDef;
  private readonly dateKeyValue: string;
  private progressValue = 0;
  private claimedValue = false;

  constructor(save: DailiesSave) {
    this.dateKeyValue = save.dateKey;
    this.def = challengeForDate(save.dateKey);
    this.progressValue = Math.min(this.def.target, save.progress);
    this.claimedValue = save.claimed;
  }

  get dateKey(): string { return this.dateKeyValue; }
  get challenge(): DailyChallengeDef { return this.def; }
  get progress(): number { return this.progressValue; }
  get done(): boolean { return this.progressValue >= this.def.target; }
  get claimed(): boolean { return this.claimedValue; }

  /** One line for the Missions tab: today's challenge + progress. */
  describe(): string {
    const status = this.claimedValue
      ? 'done · claimed'
      : this.done
        ? 'done'
        : `${this.progressValue}/${this.def.target}`;
    return `Today: ${this.def.text} — ${status} · ₹${this.def.reward}`;
  }

  /**
   * Feed one event. Returns the reward (₹) only on the step the target
   * is hit for the first time today; 0 for every other event — wrong
   * kind, already done, already claimed. The Game pays the returned
   * amount once, into the existing wallet.
   */
  record(kind: DailyEventKind): number {
    if (kind !== this.def.kind || this.claimedValue || this.progressValue >= this.def.target) return 0;
    this.progressValue += 1;
    if (this.progressValue < this.def.target) return 0;
    this.claimedValue = true;
    return this.def.reward;
  }

  toSave(): DailiesSave {
    return { version: 1, dateKey: this.dateKeyValue, challengeId: this.def.id, progress: this.progressValue, claimed: this.claimedValue };
  }
}
