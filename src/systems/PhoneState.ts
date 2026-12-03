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
 *
 * Phase 5 adds the Act 3 caller — Vicky, the rival whose parcel went
 * to the wrong man — whose call is the tr-02 briefing.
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
 * store is a business contact, not a person. Phase 2 added real
 * call/text content through the mission framework; Phase 4 adds the
 * Act 2 callers — Rohan, Arjun and Sameer (the Party Night crew) and
 * Ayaan (the groom) — whose calls are the Party / Beer Run / Shaadi
 * briefings.
 */
export const PHONE_CONTACTS: readonly PhoneContact[] = [
  { name: 'Kabir', role: 'Dispatch · Evening Run', note: 'Calls when a delivery needs a driver.' },
  { name: 'Asha', role: 'Neem Chai · Market Lane', note: 'Chai, gossip, and the odd favour.' },
  { name: 'Delhi Cold Store', role: 'Supply jobs', note: 'Fruit crates in, cold drinks out.' },
  { name: 'Rohan', role: 'Friend · Connaught Place', note: 'Calls when the crew needs a driver — first pickup, always CP.' },
  { name: 'Arjun', role: 'Friend · Gurugram', note: 'Lives by IFFCO Chowk. Never on time, always hungry.' },
  { name: 'Sameer', role: 'Friend · Noida', note: 'Sector 18. Brings the playlist, forgets the snacks.' },
  { name: 'Ayaan', role: 'The groom · Getting married Saturday', note: 'You are driving the baraat. Do not be late.' },
  { name: 'Vicky', role: 'Rival · MG Road', note: 'Runs the crew whose parcel went to the wrong man. Do not keep him waiting.' },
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
