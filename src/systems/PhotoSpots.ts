/**
 * Phase 5 — photo spots: India Gate, Cyber Hub, DND. Always available,
 * between chains. Drive to the spot, stop, frame the shot, collect the
 * photo. Three spots, one photo each, persisted across sessions.
 *
 * Spots sit on real roads near the landmarks (verified on the road
 * graph — see the Phase 5 test), not on the landmarks themselves: the
 * India Gate arch stands on its plaza off the carriageway, and the
 * Cyber City towers stand ~110 m west of the IFFCO bay. The spot is
 * where the car stops; the landmark is what the shot frames.
 *
 * Collection needs a stop (≤ 2 km/h, driving or on foot) inside 12 m —
 * a drive-by does not count as framing a shot. The photo itself is the
 * player's screenshot: the game already has a HUD-free photo mode (the
 * cluster viewpoints), so collecting a spot toasts the count and the
 * player frames the shot themselves. The FinishCard PNG pattern is for
 * mission results (a drawn card from a FinishRecord); a free-roam photo
 * has no result to draw, so no card is faked here.
 *
 * Pure: no DOM, no WebGL. The Game checks at 10 Hz (three distance
 * checks — no allocation, no per-frame work) and applies the toast.
 */

import { distance } from '../core/math';
import type { Point } from '../core/math';

export const PHOTO_SAVE_KEY = 'ncr-drive-photos-v1';
/** Stop inside this radius to collect the photo, metres. */
export const PHOTO_SPOT_RADIUS_M = 12;
/** Stopped means at or below this speed, km/h. */
export const PHOTO_STOP_KMH = 2;

export interface PhotoSpotDef {
  id: string;
  name: string;
  hint: string;
  target: Point;
}

export const PHOTO_SPOTS: readonly PhotoSpotDef[] = [
  {
    id: 'india-gate',
    name: 'India Gate',
    hint: 'The ceremonial arch, 30 m off the road — stop, frame the arch, take the shot.',
    target: { x: 60, z: -110 },
  },
  {
    id: 'cyber-hub',
    name: 'Cyber Hub',
    hint: 'Cyber City towers over Gurugram — stop by the IFFCO bay and frame the glass.',
    target: { x: -1950, z: 1980 },
  },
  {
    id: 'dnd',
    name: 'DND Flyway',
    hint: 'The flyway where the baraat jammed — stop and frame the highway.',
    target: { x: 1125, z: 1175 },
  },
];

export function photoSpotById(id: string): PhotoSpotDef | undefined {
  return PHOTO_SPOTS.find(s => s.id === id);
}

export interface PhotosSave {
  version: 1;
  collected: string[];
}

export function freshPhotosSave(): PhotosSave {
  return { version: 1, collected: [] };
}

export function loadPhotosSave(storage: Pick<Storage, 'getItem'>): PhotosSave {
  try {
    const raw: unknown = JSON.parse(storage.getItem(PHOTO_SAVE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object' || (raw as { version?: unknown }).version !== 1) return freshPhotosSave();
    const items: unknown[] = Array.isArray((raw as { collected?: unknown }).collected)
      ? (raw as { collected: unknown[] }).collected : [];
    const valid = items.filter((id): id is string => typeof id === 'string' && !!photoSpotById(id));
    return { version: 1, collected: [...new Set(valid)] };
  } catch { return freshPhotosSave(); }
}

export function savePhotosSave(storage: Pick<Storage, 'getItem' | 'setItem'>, save: PhotosSave): boolean {
  try { storage.setItem(PHOTO_SAVE_KEY, JSON.stringify(save)); return true; }
  catch { return false; }
}

export class PhotoSpots {
  private collectedValue = new Set<string>();

  constructor(save: PhotosSave = freshPhotosSave()) {
    for (const id of save.collected) this.collectedValue.add(id);
  }

  get total(): number { return PHOTO_SPOTS.length; }
  get count(): number { return this.collectedValue.size; }
  get allCollected(): boolean { return this.collectedValue.size >= PHOTO_SPOTS.length; }
  isCollected(id: string): boolean { return this.collectedValue.has(id); }
  get collectedIds(): string[] { return [...this.collectedValue]; }

  /**
   * Check one step: returns the spot collected on this step, or null.
   * Only a stop inside the radius collects — rolling through at speed
   * does not. Already-collected spots never re-fire.
   */
  check(position: Point, kmh: number): PhotoSpotDef | null {
    if (!Number.isFinite(kmh) || kmh > PHOTO_STOP_KMH) return null;
    for (const spot of PHOTO_SPOTS) {
      if (this.collectedValue.has(spot.id)) continue;
      if (distance(position, spot.target) <= PHOTO_SPOT_RADIUS_M) {
        this.collectedValue.add(spot.id);
        return spot;
      }
    }
    return null;
  }

  toSave(): PhotosSave {
    return { version: 1, collected: [...this.collectedValue] };
  }
}
