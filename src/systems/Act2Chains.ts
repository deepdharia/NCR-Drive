/**
 * Phase 4 — Act 2 chain registry: story order, gating, labels, rewards.
 *
 * Pure: no DOM, no WebGL. The MissionFramework only enforces order
 * *inside* a chain, so the *between*-chain story order lives here: Act 2
 * unlocks after Act 1 (Delivery Boy complete), then Party → Beer Run →
 * Shaadi in order. The Game and the phone UI both read the same helper,
 * so the accept button and the Missions tab can never disagree about
 * what is offered.
 *
 * Chain-completion rewards (no new currency — the existing `cash` wallet,
 * paid once by the Game on the framework's chainComplete event):
 * - Party Night: ₹1,000 + the Beer Run unlocks (the 9 PM call).
 * - Beer Run: ₹1,500 + the Shaadi unlocks.
 * - Shaadi: ₹2,500 + Act 2 complete.
 * The "small unlock" is the next chain + the bonus + the phone message;
 * there is no paint system in the garage to hang a party paint on, so
 * no paint is promised (see DECISIONS.md Phase 4).
 */

import type { MissionDef } from './MissionFramework';
import { DELIVERY_BOY_CHAIN, DELIVERY_BOY_MISSIONS } from './DeliveryBoyChain';
import { PARTY_NIGHT_CHAIN, PARTY_NIGHT_MISSIONS } from './PartyNightChain';
import { BEER_RUN_CHAIN, BEER_RUN_MISSIONS } from './BeerRunChain';
import { SHAADI_CHAIN, SHAADI_MISSIONS } from './ShaadiChain';

export { PARTY_NIGHT_CHAIN, BEER_RUN_CHAIN, SHAADI_CHAIN };

/** Act 2 chains in story order. */
export const ACT2_CHAINS: readonly string[] = [PARTY_NIGHT_CHAIN, BEER_RUN_CHAIN, SHAADI_CHAIN];

/** What must be complete before a chain is offered. */
export const ACT2_PREREQUISITE: Record<string, string> = {
  [PARTY_NIGHT_CHAIN]: DELIVERY_BOY_CHAIN,
  [BEER_RUN_CHAIN]: PARTY_NIGHT_CHAIN,
  [SHAADI_CHAIN]: BEER_RUN_CHAIN,
};

export const ACT2_MISSIONS: readonly MissionDef[] = [
  ...PARTY_NIGHT_MISSIONS,
  ...BEER_RUN_MISSIONS,
  ...SHAADI_MISSIONS,
];

export const ALL_MISSION_DEFS: readonly MissionDef[] = [
  ...DELIVERY_BOY_MISSIONS,
  ...ACT2_MISSIONS,
];

export const CHAIN_LABELS: Record<string, string> = {
  [DELIVERY_BOY_CHAIN]: 'Delivery Boy · Act 1',
  [PARTY_NIGHT_CHAIN]: 'Party Night · Act 2',
  [BEER_RUN_CHAIN]: 'Beer Run · Act 2',
  [SHAADI_CHAIN]: 'The Shaadi · Act 2',
};

export function chainLabel(chain: string): string {
  return CHAIN_LABELS[chain] ?? chain;
}

export function missionChain(missionId: string): string | undefined {
  return ALL_MISSION_DEFS.find(d => d.id === missionId)?.chain;
}

/** One-time cash bonus on chain completion (Act 2 only — Delivery Boy
 * pays its unlock as the Baaz, handled by the Game). */
export const ACT2_CHAIN_BONUS: Record<string, number> = {
  [PARTY_NIGHT_CHAIN]: 1000,
  [BEER_RUN_CHAIN]: 1500,
  [SHAADI_CHAIN]: 2500,
};

export const ACT2_CHAIN_COMPLETE_MESSAGE: Record<string, string> = {
  [PARTY_NIGHT_CHAIN]: 'Party Night complete — the crew made it home! Chain bonus ₹1,000. Rohan is calling about beer…',
  [BEER_RUN_CHAIN]: 'Beer Run complete — cold beer, cold ice, no cops! Chain bonus ₹1,500. Ayaan needs a driver for Saturday…',
  [SHAADI_CHAIN]: 'The Shaadi complete — you drove the baraat! Chain bonus ₹2,500. Act 2 complete.',
};

/** The smallest surface the gating needs: the framework satisfies it. */
export interface ChainStatus {
  isChainComplete(chain: string): boolean;
  nextOffered(chain: string): MissionDef | undefined;
}

/** True when the chain's prerequisite chain is complete. */
export function act2ChainAvailable(chain: string, status: ChainStatus): boolean {
  const prereq = ACT2_PREREQUISITE[chain];
  if (!prereq) return true;
  return status.isChainComplete(prereq);
}

/**
 * The next Act 2 mission in story order, or undefined when nothing is
 * offered (a prerequisite is incomplete, or Act 2 is done). A failed
 * mission comes back as offered (framework retry rule).
 */
export function nextAct2Offered(status: ChainStatus): { chain: string; def: MissionDef } | undefined {
  for (const chain of ACT2_CHAINS) {
    if (!act2ChainAvailable(chain, status)) return undefined;
    const def = status.nextOffered(chain);
    if (def) return { chain, def };
  }
  return undefined;
}

/** Why nothing is offered (undefined when a mission is offered or Act 2
 * is fully complete — callers check completion first). */
export function act2LockReason(status: ChainStatus): string | undefined {
  for (const chain of ACT2_CHAINS) {
    if (!act2ChainAvailable(chain, status)) {
      const prereq = ACT2_PREREQUISITE[chain];
      return `Finish the ${chainLabel(prereq)} chain to unlock ${chainLabel(chain)}.`;
    }
    if (status.nextOffered(chain)) return undefined;
  }
  return undefined;
}
