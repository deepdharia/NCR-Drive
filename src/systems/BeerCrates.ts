/**
 * Phase 4 — Beer Run bottles.
 *
 * Pure: no DOM, no WebGL. One crate, 12 bottles. The Game feeds it the
 * same fresh impacts the mission framework already samples for care, so
 * bottles and care can never disagree: a hard impact (fresh collision
 * at 36+ km/h — the framework's HARD_IMPACT_SPEED) breaks 2 bottles, a
 * soft knock breaks 1. Three hard impacts wreck the run in the
 * framework, so at most 6 bottles can break before the run fails — the
 * crate can never hit zero mid-run, and the count is a reading of the
 * care story, not a second fail state.
 *
 * The mapping is the point: care 100 → 82 after two hard impacts is
 * exactly "4 bottles broken, care star lost". The finish card shows the
 * care; the Game toasts the bottles.
 */

export const BEER_CRATE_BOTTLES = 12;
export const BEER_HARD_IMPACT_BREAKS = 2;
export const BEER_SOFT_IMPACT_BREAKS = 1;

export class BeerCrates {
  private brokenValue = 0;

  get broken(): number { return this.brokenValue; }
  get intact(): number { return BEER_CRATE_BOTTLES - this.brokenValue; }
  get allIntact(): boolean { return this.brokenValue === 0; }

  /** Record one fresh impact. Returns bottles broken by this impact. */
  recordImpact(hard: boolean): number {
    const breaks = hard ? BEER_HARD_IMPACT_BREAKS : BEER_SOFT_IMPACT_BREAKS;
    this.brokenValue = Math.min(BEER_CRATE_BOTTLES, this.brokenValue + breaks);
    return breaks;
  }

  reset(): void { this.brokenValue = 0; }
}
