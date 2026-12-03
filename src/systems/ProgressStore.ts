import { isQualityPreset } from '../rendering/QualityProfile';
import type { QualityPreset } from '../rendering/QualityProfile';
import { isTimeOfDayPreset } from '../rendering/DaylightRig';
import type { TimeOfDayPreset } from '../rendering/DaylightRig';
import { isValidClockMinutes, PRESET_ANCHOR_MINUTES } from './GameClock';
export interface Settings {
  performanceMode: boolean;
  graphicsQuality?: QualityPreset;
  timeOfDay?: TimeOfDayPreset;
  /** Phase 1 — running in-game clock, minutes since midnight (0..1440).
   * Authoritative for the time of day; `timeOfDay` stays as the saved
   * preset anchor for back-compat and for the rig's band lookup. */
  clockMinutes?: number;
  steeringSensitivity: number;
  cameraSensitivity: number;
  muted?: boolean; volume?: number;
  /** Phase 5 — generative music loop volume (0 = off). Master mute still wins. */
  musicVolume?: number;
}
import { freshNeighborhood } from './Neighborhood';
import type { NeighborhoodSave } from './Neighborhood';
import { loadGarageSave, freshGarageSave } from './Garage';
import type { GarageSave } from './Garage';
export interface Progress { version: 3; cash: number; courierCompleted: boolean; settings: Settings; neighborhood: NeighborhoodSave;
  /** Phase 3 — garage + car ownership. OPTIONAL on purpose: saves that
   * predate Phase 3 have no `garage` key, and the career round-trip test
   * deep-equals a Progress literal built without it — so parse() only
   * includes the field when the stored save actually carries one. The
   * Game always writes it; a missing field loads as a fresh garage. */
  garage?: GarageSave }
export const PROGRESS_KEY = 'ncr-drive-career-v1'; // Stable key; schema version lives in the payload.
export const BACKUP_KEY = `${PROGRESS_KEY}-backup`;
export const defaultSettings = (): Settings => ({ performanceMode: false, timeOfDay:'morning', clockMinutes: PRESET_ANCHOR_MINUTES.morning, steeringSensitivity: 1, cameraSensitivity: 1, muted:false, volume:0.35, musicVolume:0.5 });
const freshProgress = (): Progress => ({ version: 3, cash: 15000, neighborhood: freshNeighborhood(), courierCompleted: false, settings: defaultSettings(), garage: freshGarageSave() });
type Reader = Pick<Storage, 'getItem'>;
export interface LoadedProgress { progress: Progress; writable: boolean; source: 'current' | 'legacy' | 'backup' | 'fresh' | 'unavailable' | 'invalid' | 'unsupported' }

function parse(value: string | null): Progress | null {
  try {
    const p = JSON.parse(value ?? 'null');
    if (!p || (p.version !== 1 && p.version !== 2 && p.version !== 3) || !Number.isSafeInteger(p.cash) || p.cash < 0 || p.cash > 1e9 ||
      typeof p.courierCompleted !== 'boolean') return null;
    const sensitivity = (n: unknown): number => typeof n === 'number' && Number.isFinite(n) && n >= 0.5 && n <= 1.5 ? n : 1;
    const n = p.version === 3 ? p.neighborhood : freshNeighborhood();
    if (!n || !['chai','juice','relationship'].every(k=>Number.isSafeInteger(n[k]) && n[k]>=0 && n[k] <= (k==='relationship'?100:9)) || typeof n.completed!=='boolean') return null;
    const count = (v: unknown): number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 9 ? (v as number) : 0;
    const flag = (v: unknown): boolean => v === true;
    const goodsDone = Array.isArray(n.goodsDone) ? n.goodsDone.filter((x: unknown): x is string => typeof x === 'string') : [];
    const surpriseDone = Array.isArray(n.surpriseDone) ? n.surpriseDone.filter((x: unknown): x is string => typeof x === 'string') : [];
    const tod: TimeOfDayPreset = isTimeOfDayPreset(p.settings?.timeOfDay) ? p.settings.timeOfDay : 'morning';
    return { version: 3, cash: p.cash, neighborhood: {chai:n.chai,juice:n.juice,relationship:n.relationship,completed:n.completed,flowers:count(n.flowers),sweets:count(n.sweets),cake:count(n.cake),parkCircuit:flag(n.parkCircuit),photoViewpoint:flag(n.photoViewpoint),goodsDone,surpriseDone}, courierCompleted: p.courierCompleted,
      // Phase 3 garage: only carried when the stored save has one, so
      // pre-Phase-3 saves round-trip byte-for-byte identical.
      ...(p.garage && typeof p.garage === 'object' ? { garage: loadGarageSave(p.garage) } : {}),
      settings: {
      muted: p.settings?.muted === true, volume: typeof p.settings?.volume === 'number' && p.settings.volume>=0 && p.settings.volume<=1 ? p.settings.volume : 0.35,
      musicVolume: typeof p.settings?.musicVolume === 'number' && p.settings.musicVolume>=0 && p.settings.musicVolume<=1 ? p.settings.musicVolume : 0.5,
      performanceMode: p.version >= 2 && p.settings?.performanceMode === true,
      ...(p.version >= 2 && isQualityPreset(p.settings?.graphicsQuality) ? { graphicsQuality: p.settings.graphicsQuality, performanceMode: p.settings.graphicsQuality === 'low' } : {}),
      timeOfDay: tod,
      clockMinutes: isValidClockMinutes(p.settings?.clockMinutes) ? p.settings.clockMinutes : PRESET_ANCHOR_MINUTES[tod],
      steeringSensitivity: sensitivity(p.version >= 2 ? p.settings?.steeringSensitivity : undefined),
      cameraSensitivity: sensitivity(p.version >= 2 ? p.settings?.cameraSensitivity : undefined),
    } };
  } catch { return null; }
}
function unsupported(value: string | null): boolean {
  try { const p = JSON.parse(value ?? 'null'); return p && typeof p.version === 'number' && p.version !== 1 && p.version !== 2 && p.version !== 3; }
  catch { return false; }
}
export function loadProgress(storage: Reader): LoadedProgress {
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    if (unsupported(raw)) return { progress: freshProgress(), writable: false, source: 'unsupported' };
    const primary = parse(raw);
    if (primary) return { progress: primary, writable: true, source: JSON.parse(raw!).version < 3 ? 'legacy' : 'current' };
    const backup = parse(storage.getItem(BACKUP_KEY));
    if (backup) return { progress: backup, writable: true, source: 'backup' };
    return { progress: freshProgress(), writable: raw === null, source: raw === null ? 'fresh' : 'invalid' };
  } catch { return { progress: freshProgress(), writable: false, source: 'unavailable' }; }
}
export function readProgress(storage: Reader): Progress { return loadProgress(storage).progress; }
export function writeProgress(storage: Reader & Pick<Storage, 'setItem'>, progress: Progress): boolean {
  try {
    const next = parse(JSON.stringify(progress));
    if (!next || progress.version !== 3) return false;
    const previous = storage.getItem(PROGRESS_KEY);
    if (unsupported(previous)) return false;
    // Back up only validated data, so a damaged primary never replaces a good backup.
    if (parse(previous)) storage.setItem(BACKUP_KEY, previous!);
    storage.setItem(PROGRESS_KEY, JSON.stringify(next));
    return true;
  } catch { return false; }
}
