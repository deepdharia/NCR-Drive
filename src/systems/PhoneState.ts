/**
 * Phase 1 (open world) — in-game phone (DelhiOS) state machine.
 *
 * Pure: no DOM. The Game owns one instance; GameUI renders the tab the
 * state names. The phone is a shell in v1: real mission content lands in
 * Phase 2, so the Missions tab lists whatever the mission framework
 * reports right now (story / courier / neighbourhood jobs) plus a
 * placeholder line, Contacts are placeholder contacts, Map reuses the
 * existing DelhiNav overview, and Wanted shows the live wanted level.
 *
 * The game pauses while the phone is open — that is Game's frame loop
 * (it returns early while `phone` is true), not this module.
 */

export type PhoneTab = 'missions' | 'contacts' | 'map' | 'wanted' | 'garage';

export const PHONE_TABS: readonly PhoneTab[] = ['missions', 'contacts', 'map', 'wanted', 'garage'];

export const PHONE_TAB_LABELS: Record<PhoneTab, string> = {
  missions: 'Missions',
  contacts: 'Contacts',
  map: 'Map',
  wanted: 'Wanted',
  garage: 'Garage',
};

export interface PhoneContact {
  name: string;
  role: string;
  note: string;
}

/**
 * Placeholder contacts (v1 shell). Names are people the game already
 * knows: Kabir runs the story dispatch, Asha runs Neem Chai. The cold
 * store is a business contact, not a person. Real call/text content
 * arrives with the Phase 2 mission framework.
 */
export const PHONE_CONTACTS: readonly PhoneContact[] = [
  { name: 'Kabir', role: 'Dispatch · Evening Run', note: 'Calls when a delivery needs a driver.' },
  { name: 'Asha', role: 'Neem Chai · Market Lane', note: 'Chai, gossip, and the odd favour.' },
  { name: 'Delhi Cold Store', role: 'Supply jobs', note: 'Fruit crates in, cold drinks out.' },
];

export function isPhoneTab(value: unknown): value is PhoneTab {
  return value === 'missions' || value === 'contacts' || value === 'map' || value === 'wanted' || value === 'garage';
}

export class PhoneState {
  private openValue = false;
  private tabValue: PhoneTab = 'missions';

  get open(): boolean { return this.openValue; }
  get tab(): PhoneTab { return this.tabValue; }

  openPhone(tab: PhoneTab = 'missions'): void {
    this.openValue = true;
    this.tabValue = tab;
  }

  closePhone(): void {
    this.openValue = false;
  }

  togglePhone(tab?: PhoneTab): void {
    if (this.openValue) this.closePhone();
    else this.openPhone(tab);
  }

  /** Switch tab; ignored while closed or for an unknown tab. */
  selectTab(tab: PhoneTab): boolean {
    if (!this.openValue || !isPhoneTab(tab)) return false;
    this.tabValue = tab;
    return true;
  }
}
