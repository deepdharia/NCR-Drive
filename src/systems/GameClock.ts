import type { TimeOfDayPreset } from '../rendering/DaylightRig';

/**
 * Phase 1 (open world) — the running in-game clock.
 *
 * Pure: no DOM, no WebGL, no timers of its own. The Game owns one instance,
 * advances it with real dt while playing, and maps the clock onto the
 * existing DaylightRig presets (the presets become times on the clock, not
 * a separate toggle). Headlights / lit windows / streetlights keep following
 * the rig preset, so this module never touches rendering.
 *
 * Rate: 1 in-game minute per 2 real seconds (a full day = 48 real minutes
 * of play). Slow enough that a mission never outruns the sun, fast enough
 * that a free-roam session sees the light change.
 */
export const MINUTES_PER_DAY = 1440;
/** In-game minutes advanced per real second of play. */
export const CLOCK_RATE_MIN_PER_SEC = 0.5;

/** Preset anchor times: where each DaylightRig preset sits on the clock. */
export const PRESET_ANCHOR_MINUTES: Record<TimeOfDayPreset, number> = {
  morning: 10 * 60,
  evening: 17 * 60 + 30,
  dusk: 19 * 60 + 15,
  night: 22 * 60,
};

export interface ClockBand {
  preset: TimeOfDayPreset;
  /** Inclusive start, in minutes since midnight. Bands tile the whole day. */
  start: number;
  end: number;
}

/**
 * Clock bands, in order. Morning is the long day band; evening is the
 * golden hour; dusk is the short lamp-lighting band; night is the rest.
 * End is exclusive except the last band, which wraps past midnight.
 */
export const CLOCK_BANDS: readonly ClockBand[] = [
  { preset: 'night', start: 0, end: 5 * 60 },
  { preset: 'morning', start: 5 * 60, end: 16 * 60 + 30 },
  { preset: 'evening', start: 16 * 60 + 30, end: 18 * 60 + 30 },
  { preset: 'dusk', start: 18 * 60 + 30, end: 20 * 60 + 30 },
  { preset: 'night', start: 20 * 60 + 30, end: MINUTES_PER_DAY },
];

export function normalizeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return PRESET_ANCHOR_MINUTES.morning;
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

export function isValidClockMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < MINUTES_PER_DAY;
}

/** Which DaylightRig preset the clock shows at `minutes` past midnight. */
export function presetForMinutes(minutes: number): TimeOfDayPreset {
  const m = normalizeMinutes(minutes);
  for (const band of CLOCK_BANDS) if (m >= band.start && m < band.end) return band.preset;
  return 'night';
}

/** Minutes until the clock leaves its current preset band. */
export function minutesToNextPreset(minutes: number): number {
  const m = normalizeMinutes(minutes);
  for (const band of CLOCK_BANDS) {
    if (m >= band.start && m < band.end) return band.end - m;
  }
  return MINUTES_PER_DAY - m;
}

/** Next preset after `current`, in the T-key cycle order. */
export const PRESET_CYCLE_ORDER: readonly TimeOfDayPreset[] = ['morning', 'evening', 'dusk', 'night'];

export function nextPreset(current: TimeOfDayPreset): TimeOfDayPreset {
  const i = PRESET_CYCLE_ORDER.indexOf(current);
  return PRESET_CYCLE_ORDER[(i + 1) % PRESET_CYCLE_ORDER.length];
}

/** "22:05" style 24-hour label for the HUD / pause menu. */
export function formatClock(minutes: number): string {
  const m = Math.floor(normalizeMinutes(minutes));
  const hh = Math.floor(m / 60), mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** True when the clock sits in a headlights band (dusk or night). */
export function clockNeedsHeadlights(minutes: number): boolean {
  const p = presetForMinutes(minutes);
  return p === 'dusk' || p === 'night';
}

export class GameClock {
  private minutes: number;

  constructor(startMinutes: number = PRESET_ANCHOR_MINUTES.morning) {
    this.minutes = normalizeMinutes(startMinutes);
  }

  get current(): number { return this.minutes; }
  get preset(): TimeOfDayPreset { return presetForMinutes(this.minutes); }
  get label(): string { return formatClock(this.minutes); }
  get headlights(): boolean { return clockNeedsHeadlights(this.minutes); }

  /** Advance by real seconds of play. Returns true if the preset changed. */
  advance(realSeconds: number): boolean {
    if (!Number.isFinite(realSeconds) || realSeconds <= 0) return false;
    const before = this.preset;
    this.minutes = normalizeMinutes(this.minutes + realSeconds * CLOCK_RATE_MIN_PER_SEC);
    return this.preset !== before;
  }

  /** Jump to a preset's anchor time (the T key / preset picker). */
  jumpToPreset(preset: TimeOfDayPreset): void {
    this.minutes = PRESET_ANCHOR_MINUTES[preset];
  }

  /** Jump to the next preset in the cycle; returns the preset landed on. */
  jumpToNextPreset(): TimeOfDayPreset {
    const next = nextPreset(this.preset);
    this.jumpToPreset(next);
    return next;
  }

  setMinutes(minutes: number): void {
    this.minutes = normalizeMinutes(minutes);
  }
}
