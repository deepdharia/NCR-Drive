/**
 * Phase 5 — Act 3 chain registry: story order, gating, labels, rewards.
 *
 * Same shape as Act2Chains (Phase 4): the MissionFramework only
 * enforces order *inside* a chain, so the *between*-chain story order
 * lives here. Trouble unlocks after Act 2 (the Shaadi complete) and is
 * the last story chain — finishing it closes Act 3 and the story.
 * The Game and the phone UI both read the same helper, so the accept
 * button and the Missions tab can never disagree about what is offered.
 *
 * Chain-completion reward (no new currency — the existing `cash` wallet,
 * paid once by the Game on the framework's chainComplete event):
 * - Trouble: ₹3,500 + Act 3 complete.
 * The "small unlock" is the bonus + the phone message; there is no
 * paint system in the garage to hang a finale paint on, so no paint is
 * promised (same call as Phase 4, see DECISIONS.md).
 */

import type { MissionDef } from './MissionFramework';
import { ALL_MISSION_DEFS, SHAADI_CHAIN, chainLabel as act2ChainLabel, missionChain as act2MissionChain } from './Act2Chains';
import { TROUBLE_CHAIN, TROUBLE_MISSIONS } from './TroubleChain';

export { TROUBLE_CHAIN, TROUBLE_MISSIONS };

/** Act 3 chains in story order (one chain — the finale). */
export const ACT3_CHAINS: readonly string[] = [TROUBLE_CHAIN];

/** What must be complete before a chain is offered. */
export const ACT3_PREREQUISITE: Record<string, string> = {
  [TROUBLE_CHAIN]: SHAADI_CHAIN,
};

export const ACT3_MISSIONS: readonly MissionDef[] = [...TROUBLE_MISSIONS];

/** Every story mission: Delivery Boy + Act 2 + Act 3. The Game builds
 * its framework from this list (Act2Chains.ALL_MISSION_DEFS is the
 * Act 1 + Act 2 subset and stays untouched). */
export const ALL_STORY_MISSION_DEFS: readonly MissionDef[] = [
  ...ALL_MISSION_DEFS,
  ...TROUBLE_MISSIONS,
];

export const ACT3_CHAIN_LABELS: Record<string, string> = {
  [TROUBLE_CHAIN]: 'Trouble · Act 3',
};

export function storyChainLabel(chain: string): string {
  return ACT3_CHAIN_LABELS[chain] ?? act2ChainLabel(chain);
}

export function storyMissionChain(missionId: string): string | undefined {
  if (TROUBLE_MISSIONS.some(d => d.id === missionId)) return TROUBLE_CHAIN;
  return act2MissionChain(missionId);
}

/** One-time cash bonus on chain completion (Trouble only). */
export const TROUBLE_CHAIN_BONUS: Record<string, number> = {
  [TROUBLE_CHAIN]: 3500,
};

export const TROUBLE_CHAIN_COMPLETE_MESSAGE: Record<string, string> = {
  [TROUBLE_CHAIN]: 'Trouble complete — the last run is done, the city is yours! Chain bonus ₹3,500. Act 3 complete — that is the whole story.',
};

/** The smallest surface the gating needs: the framework satisfies it. */
export interface ChainStatus {
  isChainComplete(chain: string): boolean;
  nextOffered(chain: string): MissionDef | undefined;
}

/** True when the chain's prerequisite chain is complete. */
export function act3ChainAvailable(chain: string, status: ChainStatus): boolean {
  const prereq = ACT3_PREREQUISITE[chain];
  if (!prereq) return true;
  return status.isChainComplete(prereq);
}

/**
 * The next Act 3 mission in story order, or undefined when nothing is
 * offered (a prerequisite is incomplete, or Act 3 is done). A failed
 * mission comes back as offered (framework retry rule).
 */
export function nextTroubleOffered(status: ChainStatus): { chain: string; def: MissionDef } | undefined {
  for (const chain of ACT3_CHAINS) {
    if (!act3ChainAvailable(chain, status)) return undefined;
    const def = status.nextOffered(chain);
    if (def) return { chain, def };
  }
  return undefined;
}

/** Why nothing is offered (undefined when a mission is offered or Act 3
 * is fully complete — callers check completion first). */
export function troubleLockReason(status: ChainStatus): string | undefined {
  for (const chain of ACT3_CHAINS) {
    if (!act3ChainAvailable(chain, status)) {
      const prereq = ACT3_PREREQUISITE[chain];
      return `Finish the ${act2ChainLabel(prereq)} chain to unlock ${ACT3_CHAIN_LABELS[chain]}.`;
    }
    if (status.nextOffered(chain)) return undefined;
  }
  return undefined;
}
