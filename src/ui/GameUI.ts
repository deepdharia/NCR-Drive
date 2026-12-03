import {distance} from '../core/math';
import type { InputController } from '../input/InputController';
import type { PlayerController } from '../player/PlayerController';
import type { VehicleController } from '../vehicle/VehicleController';
import type { InteractionSystem } from '../systems/InteractionSystem';
import { COURIER_TARGET } from '../systems/CourierMission';
import type { CourierMission } from '../systems/CourierMission';
import type { StoryMission } from '../systems/StoryMission';
import { MARKET, SUPPLY_TARGET } from '../systems/Neighborhood';
import type { Neighborhood } from '../systems/Neighborhood';
import {walkingRoute} from '../systems/WalkingNavigation';
import { roadRoute, routeLength, routeRoadNames } from '../systems/Navigation';
import { regionAt, regionLabels } from '../world/WorldRoads';
import { Minimap, MAP_SIZE, overviewClickToWorld } from './Minimap';
import { COMPASS_PX_PER_DEG, compassHeadingDeg, compassStripOffsetPx, headingLabel, SPEEDO_MAX_KMH, speedoNeedleDeg } from './HudGauges';
import type { Point } from '../core/math';
import type { Settings } from '../systems/ProgressStore';
import { nextQuality, QUALITY, resolvedQuality } from '../rendering/QualityProfile';
import { TIME_OF_DAY } from '../rendering/DaylightRig';
import type { TimeOfDayPreset } from '../rendering/DaylightRig';
import { CLUSTER_PLACES } from '../world/ClusterData';
import { goodsJobById } from '../world/ClusterData';
import type { GarageCarView } from '../systems/Garage';
import type { TaxiJob, TaxiState } from '../systems/TaxiJob';
import type { PeopleLoadProgress } from '../people/HumanoidView';
import { PHONE_CONTACTS } from '../systems/PhoneState';
import type { PhoneTab } from '../systems/PhoneState';
import type { WantedStatus } from '../systems/WantedSystem';
import { formatClock, presetForMinutes } from '../systems/GameClock';
import type { MissionFramework, MissionResult } from '../systems/MissionFramework';
import { DELIVERY_BOY_CHAIN, FIRST_CAR_NAME } from '../systems/DeliveryBoyChain';
import { ACT2_CHAINS, nextAct2Offered, act2LockReason } from '../systems/Act2Chains';
import { ACT3_CHAINS, nextTroubleOffered, troubleLockReason } from '../systems/Act3Chains';
import type { StreetRace } from '../systems/StreetRaces';

/** HUD glyph per time-of-day preset. */
export const TIME_OF_DAY_GLYPHS: Record<TimeOfDayPreset, string> = { morning: '☀', evening: '◐', dusk: '◐', night: '☾' };

/** Phase 5 — static speedometer dial markup (ticks + numbers). The needle
 *  is a single <line> rotated per update; nothing here re-renders. */
function speedoDial(): string {
  let ticks = '';
  for (let kmh = 0; kmh <= SPEEDO_MAX_KMH; kmh += 10) {
    const a = speedoNeedleDeg(kmh) * Math.PI / 180, major = kmh % 20 === 0;
    const x1 = 50 + 46 * Math.sin(a), y1 = 50 - 46 * Math.cos(a);
    const x2 = 50 + (major ? 39 : 43) * Math.sin(a), y2 = 50 - (major ? 39 : 43) * Math.cos(a);
    ticks += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="speedo-tick${major ? ' major' : ''}${kmh >= 120 ? ' red' : ''}"/>`;
    if (major) ticks += `<text x="${(50 + 30 * Math.sin(a)).toFixed(1)}" y="${(50 - 30 * Math.cos(a) + 3).toFixed(1)}" class="speedo-num${kmh >= 120 ? ' red' : ''}">${kmh}</text>`;
  }
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" class="speedo-face"/>${ticks}<line class="speedo-needle" x1="50" y1="50" x2="50" y2="17" transform="rotate(-120 50 50)"/><circle cx="50" cy="50" r="4" class="speedo-hub"/></svg>`;
}

interface UIActions { journey:()=>void; start:()=>void; phone:()=>void; phoneTab:(tab:PhoneTab)=>void; pause:()=>void; interact:()=>void; accept:()=>void; story:()=>void; cancelStory:()=>void; deliveryBoy:()=>void; act2:()=>void; downloadCard:()=>void; dismissResult:()=>void; quality:()=>void; timeOfDay:()=>void; recover:()=>void; sensitivity:(kind:'steeringSensitivity'|'cameraSensitivity',value:number)=>void; buy:()=>void; pay:()=>void; closeShop:()=>void; supply:()=>void; cancelSupply:()=>void; receive:()=>void; receiveGoods:()=>void; cancelGoods:()=>void; exitPhoto:()=>void; audio:()=>void; volume:(value:number)=>void; musicVolume:(value:number)=>void; waypoint:(point:Point)=>void; clearWaypoint:()=>void;
  /** Phase 3 — taxi job loop, garage, goods extra. */
  taxiAccept:()=>void; taxiCancel:()=>void; garageBuy:(carId:string)=>void; garageSelect:(carId:string)=>void; garageUpgrade:(carId:string,kind:'engine'|'handling')=>void; garageRoute:(carId:string)=>void; goodsExtraAccept:()=>void; goodsExtraDecline:()=>void;
  /** Phase 5 — Act 3, street races, goods replay. */
  act3:()=>void; raceAccept:()=>void; goodsReplay:()=>void }

const phoneIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/></svg>';

export class GameUI {
  private abort = new AbortController();
  private maps: Minimap[];
  private photo = false;
  private cachedRoute: {x:number;z:number}[]=[];
  private routeTarget: object | undefined;
  private routeTime=0;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  /** Phase 5 — cached gauge nodes so update() only writes transforms. */
  private speedo: HTMLElement | null = null;
  private needle: SVGLineElement | null = null;
  private compassStrip: HTMLElement | null = null;
  constructor(readonly root: HTMLElement, input: InputController, actions: UIActions) {
    root.innerHTML = `
      <section class="welcome" aria-label="Welcome to NCR Drive">
        <div class="welcome-top"><span class="brand-mark">N</span><span>NCR DRIVE <small>NEW DELHI, INDIA</small></span><span class="edition">OPEN WORLD / 01</span></div>
        <div class="welcome-copy"><span class="eyebrow">A CITY WITH A THOUSAND STORIES</span><h1>Your evening.<br>Your <em>Delhi.</em></h1><p>Walk beneath the arcades. Take the Parvaaz for a spin.<br>Visit Market Lane. Share a chai. Help your neighbors.</p><button class="primary" data-action="start">Explore the neighborhood <span>↗</span></button><div class="welcome-note">NO DOWNLOADS. NO KEYS. JUST THE CITY.</div><div class="people-progress" data-people-progress hidden><span data-people-label>Loading Delhi residents…</span><div class="people-progress-bar"><div data-people-bar></div></div></div></div>
        <div class="welcome-bottom"><span>25° golden hour · Connaught Place</span><span>WALK / DRIVE / HUSTLE</span></div>
      </section>
      <section class="game-ui" hidden aria-label="Game controls">
        <header class="location"><span class="eyebrow">NCR DRIVE / FREE ROAM</span><h1 data-region-title>Connaught Place · नई दिल्ली</h1><p data-region-detail>Inner Circle · A Delhi evening</p></header>
        <div class="top-actions"><div class="wallet"><strong data-cash>₹15,000</strong><span>DELHI WALLET</span></div><span class="wanted-chip" data-wanted-chip hidden aria-label="Wanted level"></span><button class="icon-button" data-action="timeOfDay" data-time-glyph aria-label="Change time of day">☀</button><button class="icon-button" data-action="phone" aria-label="Open DelhiOS phone">${phoneIcon}</button><button class="icon-button" data-action="pause" aria-label="Pause game">Ⅱ</button></div>
        <div class="compass" aria-hidden="true"><div class="compass-window"><div class="compass-strip" data-compass-strip></div></div><div class="compass-marker">▾</div><span data-compass-heading>N · 0°</span></div>
        <div class="radar"><canvas class="radar-map" aria-label="DelhiNav local minimap" role="img"></canvas><span>DELHINAV / LIVE</span></div>
        <button class="gig-tracker" data-action="phone" aria-label="Open current job in DelhiOS"><span>◈</span><div><strong data-job-title>Shivaji Stadium Courier Run</strong><small data-distance>Parcel collected · Follow the gold marker</small></div></button>
        <div class="mode-card"><div class="speedo" data-speedo hidden>${speedoDial()}<span>KM/H</span></div><div class="mode-text"><span data-mode>ON FOOT / EXPLORER</span><strong data-speed>Take the long way.</strong><small data-mode-detail>The city moves at your pace.</small></div></div>
        <button class="interaction" data-action="interact"><kbd>F</kbd><span data-prompt>Press [F] or Tap to Drive</span><span>↗</span></button>
        <div class="desktop-help"><span><kbd>W A S D</kbd> Move</span><span><kbd>SHIFT</kbd> Sprint</span><span><kbd>SPACE</kbd> Jump / brake</span><span><kbd>T</kbd> Time of day</span><span><kbd>DRAG</kbd> Camera</span><span><kbd>TAB</kbd> DelhiOS</span></div>
        <div class="touch-controls"><div class="joystick" role="group" aria-label="Movement joystick"><div class="joystick-cross"></div><div class="joystick-knob"></div></div><div class="touch-actions">
          <button data-hold="gas" data-driving aria-label="Accelerate">↑<small>ACCELERATE</small></button><button data-hold="brake" data-driving aria-label="Brake">↓<small>BRAKE</small></button>
          <button data-action="reverse" data-driving aria-label="Toggle reverse gear">R<small data-reverse>REVERSE</small></button>
          <button data-action="jump" data-foot aria-label="Jump">↑<small>JUMP</small></button><button data-hold="sprint" data-foot aria-label="Sprint">⇧<small>SPRINT</small></button>
          <button data-action="interact" class="touch-interact" aria-label="Enter vehicle">↗<small data-touch-interact>DRIVE</small></button>
        </div></div>
        <div class="toast" role="status" aria-live="polite" hidden></div>
      </section>
      <aside class="phone" hidden aria-label="DelhiOS smartphone" aria-modal="true" role="dialog">
        <div class="phone-notch"></div><header class="phone-header"><span>DelhiOS<small>CONNECTED TO YOUR CITY</small></span><button data-action="phone" aria-label="Close phone">×</button></header>
        <div class="phone-scroll"><h2>Good evening,<br><em>Delhi explorer.</em></h2><div class="phone-balance"><span>YOUR BALANCE</span><strong data-cash>₹15,000</strong><small data-save>Progress saved on this device</small><small data-career>Local helper · Building trust</small></div>
          <nav class="phone-tabs" aria-label="DelhiOS sections"><button data-action="phoneTab" data-tab="missions" class="active">Missions</button><button data-action="phoneTab" data-tab="contacts">Contacts</button><button data-action="phoneTab" data-tab="map">Map</button><button data-action="phoneTab" data-tab="wanted">Wanted</button><button data-action="phoneTab" data-tab="garage">Garage</button></nav>
          <div class="phone-panel" data-phone-panel="map" hidden>
          <div class="app-heading"><span>↗ DelhiNav</span><small>LIVE GPS</small></div><div class="phone-map"><canvas aria-label="DelhiNav GPS map — click anywhere to set a waypoint" role="img" style="cursor:crosshair" title="Click anywhere to set a waypoint"></canvas><div><span>●</span> <span data-map-region>Connaught Place</span> <small data-coordinates>New Delhi, India</small></div><button class="cancel-job" data-action="clearWaypoint" hidden>Clear waypoint</button></div>
          <div class="app-heading"><span>↗ Parks & Shopping</span><small>NEW PLACES</small></div><article class="activity-card"><h3>Parks, boulevards & a viewpoint</h3><p>Route to a usable arrival point — parking or gate, never a building centre. Drive in, park, walk around.</p>${CLUSTER_PLACES.map(p => `<button class="graphics-button" data-action="place" data-x="${p.arrival.x}" data-z="${p.arrival.z}">Route → ${p.name}</button>`).join('')}</article>
          </div>
          <div class="phone-panel" data-phone-panel="contacts" hidden>
          <div class="app-heading"><span>☏ Contacts</span><small>PEOPLE WHO CALL</small></div><ul class="phone-contacts">${PHONE_CONTACTS.map(c => `<li><strong>${c.name}</strong><span>${c.role}</span><small>${c.note}</small></li>`).join('')}</ul>
          <div class="app-heading"><span>↗ Neighborhood</span><small>LIVING DELHI</small></div><article class="activity-card"><h3>Market Lane · बाज़ार गली</h3><p>Head west from CP. Park, walk to Neem Chai, pay with fictional game currency, sit and drink. Visit Gali Baithak for local news and Nimbu Corner for a fruit supply job.</p><p data-neighborhood></p><button class="primary" data-action="receive" hidden>Confirm cold-store receipt · ₹650</button><button class="cancel-job" data-action="cancelSupply" hidden>Cancel supply delivery</button></article>
          </div>
          <div class="phone-panel" data-phone-panel="missions">
          <div class="app-heading"><span>↗ Missions</span><small>DELIVERY BOY · ACT 1</small></div><ul class="phone-mission-list" data-phone-missions></ul>
          <div class="app-heading"><span>↗ Delivery Boy</span><small>CHAIN 1 · 8 MISSIONS</small></div><article class="activity-card"><h3>Delivery Boy · Act 1</h3><p data-delivery-boy>Open DelhiOS to see the next delivery.</p><button class="primary" data-action="deliveryBoy">Accept next delivery →</button></article>
          <div class="app-heading"><span>↗ Act 2 · Party & Shaadi</span><small>CHAINS 2–4 · PARTY · BEER RUN · SHAADI</small></div><article class="activity-card"><h3>Party Night · Act 2</h3><p data-act2>Open DelhiOS to see the next Act 2 mission.</p><button class="primary" data-action="act2">Accept next Act 2 mission →</button></article>
          <div class="app-heading"><span>↗ Act 3 · Trouble</span><small>CHAIN 5 · WANTED · CHASES · FINALE</small></div><article class="activity-card"><h3>Trouble · Act 3</h3><p data-act3>Open DelhiOS to see the next Trouble mission.</p><button class="primary" data-action="act3">Accept next Trouble mission →</button></article>
          <div class="app-heading"><span>↗ Street races</span><small>SIDE ACTIVITY · CP NIGHT · NH-48 DRAG</small></div><article class="activity-card"><h3>Street races</h3><p data-race-status>Beat Vicky’s pace around the Inner Circle or down NH-48. Win pays every time.</p><button class="primary" data-action="raceAccept">Accept next race →</button></article>
          <div class="app-heading"><span>↗ Goods delivery</span><small>LOCAL JOBS</small></div><article class="activity-card"><h3 data-goods-title>No goods job yet</h3><p data-goods-status>Accept a prepared order at a cluster shop — flowers or cake — and hand it over at the destination counter.</p><button class="primary" data-action="receiveGoods" hidden>Confirm handover</button><button class="cancel-job" data-action="cancelGoods" hidden>Cancel goods delivery</button><button class="primary" data-action="goodsExtraAccept" hidden>Take the extra · +₹150</button><button class="cancel-job" data-action="goodsExtraDecline" hidden>Skip the extra</button></article>
          <div class="app-heading"><span>↗ Taxi</span><small>OPTIONAL JOB · NEVER FORCED</small></div><article class="activity-card"><h3>Taxi · Delhi Cabs</h3><p data-taxi-status>Pick up passengers, drop them off, earn steady money. One job at a time — take it when you want, ignore it when you don't.</p><button class="primary" data-action="taxiAccept">Accept taxi job →</button><button class="cancel-job" data-action="taxiCancel" hidden>Cancel taxi job</button></article>
          <div class="app-heading"><span>↗ City Stories</span><small>CHAPTER 01</small></div><article class="activity-card"><span class="story-tag" data-story-name>KABIR’S EVENING RUN</span><h3 data-story-description>One evening. Three stops.</h3><p data-story-status>Collect paperwork, cross the circle and finish a handover on foot. 4 minutes · ₹1,200.</p><button class="primary" data-action="story">Start chapter →</button><p>Kabir’s Regional Dispatch: Delhi pickup → Gurugram delivery. 12 minutes · ₹2,400. All three regions remain open for exploration.</p><button class="cancel-job" data-action="journey">Start regional dispatch →</button><button class="cancel-job" data-action="cancelStory" hidden>Abandon chapter</button></article>
          <div class="app-heading"><span>◈ Hustle</span><small>LOCAL GIGS</small></div><article class="gig-card"><span class="gig-tag">YOUR FIRST GIG</span><h3>Shivaji Stadium<br>Courier Run</h3><p>One parcel. A short drive through CP. Hand it over on foot at the stadium metro.</p><div class="gig-reward"><strong>₹750</strong><span>No time limit<br>Parcel included</span></div><button class="primary" data-action="accept">Accept delivery →</button></article>
          </div>
          <div class="phone-panel" data-phone-panel="wanted" hidden>
          <div class="app-heading"><span>★ Wanted</span><small>DELHI POLICE</small></div><div class="phone-wanted"><strong data-wanted-level>Clean · No heat</strong><p data-wanted-status>Lay low and the city forgets.</p></div>
          <div class="app-heading"><span>↗ Motor pool</span><small>THREE CARS · FREE TO DRIVE</small></div><article class="activity-card"><p>Gold Parvaaz: inner circle. Additional prototype cars: west/east approaches. Any stopped civilian car is usable. Approach its right-hand door and press F. Occupied cars need a short takeover. Taken cars remain in this session and are never recycled.</p></article>
          </div>
          <div class="phone-panel" data-phone-panel="garage" hidden>
          <div class="app-heading"><span>↗ Garage</span><small>YOUR CARS · UPGRADES</small></div><div data-garage></div>
          </div><p class="phone-footer">A little hustle. A bigger city.</p>
        </div><div class="phone-home"></div>
      </aside>
      <section class="pause-screen" hidden aria-label="Paused"><div><span class="eyebrow">TAKE A BREATHER</span><h2>Delhi can wait.</h2><p>Your drive will be right here.</p><button class="graphics-button" data-action="quality">Graphics: Detailed · Tap for performance</button>
        <button class="graphics-button" data-action="timeOfDay" data-time-label>Time of day: Late morning · Tap to change</button>
        <button class="graphics-button" data-action="audio">Sound: On</button><label>Sound volume <input aria-label="Sound volume" data-volume type="range" min="0" max="1" step="0.05" value="0.35"></label><label>Music volume <input aria-label="Music volume" data-music-volume type="range" min="0" max="1" step="0.05" value="0.5"></label><small data-render-stats aria-label="Rolling render statistics">Drive to collect frame statistics.</small><div class="control-settings"><label for="steering-sensitivity">Steering sensitivity <output data-steering-value>1.0×</output></label><input id="steering-sensitivity" type="range" min="0.5" max="1.5" step="0.1" value="1" data-setting="steeringSensitivity"><label for="camera-sensitivity">Camera sensitivity <output data-camera-value>1.0×</output></label><input id="camera-sensitivity" type="range" min="0.5" max="1.5" step="0.1" value="1" data-setting="cameraSensitivity"></div>
        <p class="recovery-note" id="recovery-policy">Stuck? Recovery is free. Your nearby car returns to a clear road.<br>Active jobs are cancelled without payout. Earned money is kept.</p><button class="graphics-button" data-action="recover" aria-describedby="recovery-policy">Recover to a clear road · Free</button><p data-recovery-status role="status"></p>
        <button class="primary" data-action="pause">Back to the city →</button></div></section>
      <section class="shop-modal" hidden role="dialog" aria-modal="true" aria-label="Neighborhood interaction"><div><span class="eyebrow">LIVING DELHI · GAME CURRENCY ONLY</span><h2 data-shop-title></h2><p data-shop-copy></p><button class="primary" data-action="buy" hidden>Order drink</button><button class="primary" data-action="pay" hidden>Confirm fictional UPI payment</button><button class="graphics-button" data-action="supply" hidden>Help with the fruit supply · ₹650</button><button class="graphics-button" data-action="goodsReplay" hidden>Replay goods run · ₹0 practice</button><button class="graphics-button" data-action="closeShop">Back to the street</button></div></section>
      <section class="photo-overlay" hidden aria-label="Photo stop"><div><span class="eyebrow">PHOTO STOP</span><h2 data-photo-title>Viewpoint</h2><p>HUD hidden. Take your screenshot, then exit.</p><button class="primary" data-action="exitPhoto">Exit photo stop →</button></div></section>
      <section class="mission-result" hidden role="dialog" aria-label="Mission result"><div><span class="eyebrow" data-result-eyebrow>DELIVERY COMPLETE</span><h2 data-result-title></h2><p class="result-stars" data-result-stars></p><p data-result-lines></p><button class="primary" data-action="downloadCard">Download finish card · PNG</button><button class="graphics-button" data-action="dismissResult">Continue driving →</button></div></section>`;
    const options = { signal: this.abort.signal };
    root.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
      if (!button || button.disabled) return;
      switch (button.dataset.action) {
        case 'start': actions.start(); break;
        case 'phone': actions.phone(); break;
        case 'phoneTab': { const tab = button.dataset.tab; if (tab === 'missions' || tab === 'contacts' || tab === 'map' || tab === 'wanted' || tab === 'garage') actions.phoneTab(tab); break; }
        case 'pause': actions.pause(); break;
        case 'quality': actions.quality(); break;
        case 'timeOfDay': actions.timeOfDay(); break;
        case 'recover': actions.recover(); break;
        case 'interact': actions.interact(); break;
        case 'accept': actions.accept(); break;
        case 'journey': actions.journey(); break;
        case 'story': actions.story(); break;
        case 'cancelStory': actions.cancelStory(); break;
        case 'deliveryBoy': actions.deliveryBoy(); break;
        case 'act2': actions.act2(); break;
        case 'act3': actions.act3(); break;
        case 'raceAccept': actions.raceAccept(); break;
        case 'goodsReplay': actions.goodsReplay(); break;
        case 'downloadCard': actions.downloadCard(); break;
        case 'dismissResult': actions.dismissResult(); break;
        case 'buy': actions.buy(); break;
        case 'pay': actions.pay(); break;
        case 'closeShop': actions.closeShop(); break;
        case 'supply': actions.supply(); break;
        case 'receive': actions.receive(); break;
        case 'receiveGoods': actions.receiveGoods(); break;
        case 'cancelGoods': actions.cancelGoods(); break;
        case 'goodsExtraAccept': actions.goodsExtraAccept(); break;
        case 'goodsExtraDecline': actions.goodsExtraDecline(); break;
        case 'taxiAccept': actions.taxiAccept(); break;
        case 'taxiCancel': actions.taxiCancel(); break;
        case 'garageBuy': { const id = button.dataset.car; if (id) actions.garageBuy(id); break; }
        case 'garageSelect': { const id = button.dataset.car; if (id) actions.garageSelect(id); break; }
        case 'garageEngine': { const id = button.dataset.car; if (id) actions.garageUpgrade(id, 'engine'); break; }
        case 'garageHandling': { const id = button.dataset.car; if (id) actions.garageUpgrade(id, 'handling'); break; }
        case 'garageRoute': { const id = button.dataset.car; if (id) actions.garageRoute(id); break; }
        case 'exitPhoto': actions.exitPhoto(); break;
        case 'cancelSupply': actions.cancelSupply(); break;
        case 'place': { const x = Number(button.dataset.x), z = Number(button.dataset.z); if (Number.isFinite(x) && Number.isFinite(z)) actions.waypoint({ x, z }); break; }
        case 'clearWaypoint': actions.clearWaypoint(); break;
        case 'audio': actions.audio(); break;
        case 'jump': input.requestJump(); break;
        case 'reverse': input.reverse = !input.reverse; this.text('[data-reverse]', input.reverse ? 'DRIVE' : 'REVERSE'); break;
      }
    }, options);
    root.addEventListener('change', event => {
      const slider = event.target as HTMLInputElement;
      if(slider.hasAttribute('data-volume'))actions.volume(Number(slider.value));
      if(slider.hasAttribute('data-music-volume'))actions.musicVolume(Number(slider.value));
      const kind = slider.dataset.setting;
      if (kind === 'steeringSensitivity' || kind === 'cameraSensitivity') actions.sensitivity(kind, Number(slider.value));
    }, options);
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-hold]')) {
      let pointer: number | null = null;
      const apply = (held: boolean): void => {
        button.classList.toggle('held', held);
        if (button.dataset.hold === 'gas') input.setGas(held);
        if (button.dataset.hold === 'brake') input.setBrake(held);
        if (button.dataset.hold === 'sprint') input.setSprint(held);
      };
      button.addEventListener('pointerdown', event => {
        if (pointer !== null) return;
        event.preventDefault(); pointer = event.pointerId; button.setPointerCapture(pointer); apply(true);
      }, options);
      const release = (event: PointerEvent): void => { if (event.pointerId === pointer) { pointer = null; apply(false); } };
      button.addEventListener('pointerup', release, options); button.addEventListener('pointercancel', release, options); button.addEventListener('lostpointercapture', release, options);
      window.addEventListener('blur', () => { pointer = null; apply(false); }, options);
    }
    const joystick = this.element<HTMLDivElement>('.joystick'), knob = this.element<HTMLDivElement>('.joystick-knob');
    let pointer: number | null = null;
    const reset = (): void => { pointer = null; input.setJoystick(0, 0); knob.style.transform = 'translate(0,0)'; };
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== pointer) return;
      const rect = joystick.getBoundingClientRect(), radius = rect.width / 3;
      const x = (event.clientX - rect.left - rect.width / 2) / radius, z = (event.clientY - rect.top - rect.height / 2) / radius;
      const length = Math.max(1, Math.hypot(x, z)); input.setJoystick(x / length, z / length);
      knob.style.transform = `translate(${x / length * radius}px,${z / length * radius}px)`;
    };
    joystick.addEventListener('pointerdown', event => { if (pointer !== null) return; event.preventDefault(); pointer = event.pointerId; joystick.setPointerCapture(pointer); move(event); }, options);
    joystick.addEventListener('pointermove', move, options);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) joystick.addEventListener(name, event => { if (event.pointerId === pointer) reset(); }, options);
    window.addEventListener('blur', reset, options);
    this.maps = [...root.querySelectorAll<HTMLCanvasElement>('canvas')].map((canvas, i) => new Minimap(canvas, i > 0));
    // Phase 5 — compass strip: three copies of the 360° labels (-360°..720°)
    // so the strip can slide to any heading without wrap math (see HudGauges).
    const strip = this.element<HTMLDivElement>('[data-compass-strip]');
    let labels = '';
    for (let deg = -360; deg <= 720; deg += 45) labels += `<span style="left:${(deg + 360) * COMPASS_PX_PER_DEG}px">${headingLabel(deg)}</span>`;
    strip.innerHTML = labels;
    this.speedo = this.root.querySelector<HTMLElement>('[data-speedo]');
    this.needle = this.root.querySelector<SVGLineElement>('.speedo-needle');
    this.compassStrip = strip;
    // Clicking anywhere on the full DelhiOS map drops a waypoint pin.
    const overviewCanvas = this.element<HTMLCanvasElement>('.phone-map canvas');
    overviewCanvas.addEventListener('click', event => {
      const rect = overviewCanvas.getBoundingClientRect();
      const px = (event.clientX - rect.left) * MAP_SIZE / rect.width;
      const pz = (event.clientY - rect.top) * MAP_SIZE / rect.height;
      actions.waypoint(overviewClickToWorld(px, pz));
    }, options);
  }

  private element<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector); if (!element) throw new Error(`Missing UI element: ${selector}`); return element;
  }
  private text(selector: string, value: string): void { this.root.querySelectorAll(selector).forEach(element => { if (element.textContent !== value) element.textContent = value; }); }
  screen(started: boolean, paused: boolean, phone: boolean): void {
    this.element('.welcome').hidden = started;
    this.element('.game-ui').hidden = !started || this.photo;
    this.element('.game-ui').classList.toggle('phone-open', phone);
    this.element('.pause-screen').hidden = !paused;
    const panel = this.element('.phone');
    if (panel.hidden === phone) {
      panel.hidden = !phone;
      if (phone) this.element<HTMLButtonElement>('[aria-label="Close phone"]').focus({ preventScroll: true });
      else if (started) this.element<HTMLButtonElement>('[aria-label="Open DelhiOS phone"]').focus({ preventScroll: true });
    }
  }
  update(player:PlayerController,car:VehicleController,interaction:InteractionSystem,mission:CourierMission,neighborhood:Neighborhood,saveAvailable:boolean,story:StoryMission,prompt?:string,locked=false,waypoint?:Point,framework?:MissionFramework,taxi?:TaxiJob,race?:StreetRace):void {
    const driving=car.driving,position=driving?car.position:player.position,region=regionAt(position);
    this.text('[data-region-title]',region==='delhi'?'Delhi · नई दिल्ली':regionLabels[region].split(' · ')[0]);
    this.text('[data-region-detail]',region==='delhi'&&position.x< -130?'Market Lane · बाज़ार गली':regionLabels[region]);this.text('[data-map-region]',regionLabels[region]);
    this.text('[data-cash]',`₹${mission.cash.toLocaleString('en-IN')}`);
    this.text('[data-mode]',driving?`${car.spec.name.toUpperCase()} / CIVILIAN`:'ON FOOT / EXPLORER');
    this.text('[data-speed]',driving?`${Math.round(car.kmh)} km/h`:'Take the long way.');
    // Phase 5 — analog speedometer + compass strip. Transform/attribute
    // writes only (the needle has a 0.12 s CSS transition, so the 10 Hz
    // update cadence still reads smooth). The dial hides on foot; the
    // existing text speed above stays the source of truth.
    const heading = compassHeadingDeg(driving ? car.yaw : player.yaw);
    if (this.speedo) this.speedo.hidden = !driving;
    if (driving) this.needle?.setAttribute('transform', `rotate(${speedoNeedleDeg(car.kmh)} 50 50)`);
    if (this.compassStrip) this.compassStrip.style.transform = `translateX(${compassStripOffsetPx(heading)}px)`;
    this.text('[data-compass-heading]', `${headingLabel(heading)} · ${heading.toFixed(0)}°`);
    this.text('[data-mode-detail]',driving?`${Math.abs(car.speed)<0.1?'IDLE':car.speed<0?'REVERSE':'DRIVE'} · HDG ${((car.yaw*180/Math.PI%360+360)%360).toFixed(0)}°`:'The city moves at your pace.');
    this.text('[data-prompt]',prompt??interaction.prompt);
    for(const button of this.root.querySelectorAll<HTMLButtonElement>('[data-action="interact"]')){button.disabled=locked||(!prompt&&!interaction.available);button.setAttribute('aria-label',driving?'Exit vehicle':'Interact nearby');}
    this.text('[data-touch-interact]',driving?'EXIT':'USE');
    this.root.querySelectorAll<HTMLElement>('[data-driving]').forEach(e=>{e.hidden=!driving;});this.root.querySelectorAll<HTMLElement>('[data-foot]').forEach(e=>{e.hidden=driving;});
    const courier=mission.state==='active',supply=neighborhood.active,receipt=neighborhood.job==='receipt';
    const goodsActive=neighborhood.goodsActive,goodsReceipt=neighborhood.goods==='receipt',supplyJob=neighborhood.job==='delivery'||neighborhood.job==='receipt';
    const fwActive=framework?.activeDef ?? null;
    const target=waypoint??(fwActive?framework!.activeObjective!.target:taxi?.active?taxi.target:story.active?story.step.target:courier?COURIER_TARGET:supply?(neighborhood.activeTarget??MARKET):MARKET);
    if(target!==this.routeTarget||performance.now()-this.routeTime>750){this.cachedRoute=driving?roadRoute(position,target):walkingRoute(position,target);this.routeTarget=target;this.routeTime=performance.now();}
    const route=this.cachedRoute,metres=Math.round(routeLength(route));
    // Named-road guidance: the real roads the route actually uses.
    const via=driving&&route.length?routeRoadNames(route).join(' → '):'';
    const withVia=(s:string)=>via?`${s} · via ${via}`:s;
    this.text('[data-job-title]',fwActive?fwActive.title:taxi?.active?(taxi.state==='pickup'?'Taxi · Pick up passenger':'Taxi · Passenger aboard'):story.active?story.step.title:courier?'Shivaji Stadium Courier Run':goodsActive?neighborhood.goodsName:receipt?'Cold-store receipt · Follow-up':supply?'Fruit crate → Delhi Cold Store':'Explore the neighborhood');
    this.text('[data-distance]',fwActive?withVia(`${metres} m · ${Math.ceil(framework!.activeRemaining)}s · ${framework!.activeObjective?.title ?? ''}`):taxi?.active?withVia(`${metres} m · ${taxi.state==='pickup'?'Pick up':'Drop off'} · ₹${taxi.fare} · ${Math.ceil(taxi.remaining)}s`):story.active?withVia(`${metres} m · ${Math.ceil(story.remaining)}s · ${story.step.mode==='foot'?'On-foot handover':'Stop in car'}`):courier?withVia(`${metres} m · Deliver on foot`):goodsReceipt?withVia(`${metres} m · Stop at the counter → DelhiOS → Confirm handover`):goodsActive?withVia(`${metres} m · Deliver the prepared order · ₹${neighborhood.goodsReward}`):receipt?withVia(`${metres} m · Stop by bay → DelhiOS → Confirm receipt`):supply?withVia(`${metres} m · Stop in the goods bay · ₹650`):`${metres} m · Visit Neem Chai on Market Lane`);
    this.text('[data-coordinates]',`${position.x.toFixed(1)}, ${position.z.toFixed(1)} · ${driving?'Driving':'On foot'}`);
    this.text('[data-save]',saveAvailable?'Progress saved on this device':'Saving unavailable · Purchases and neighborhood rewards require a successful save');
    this.text('[data-career]',`Neighborhood trust ${neighborhood.data.relationship} · ${neighborhood.data.completed?'Trusted local helper':'Local explorer'}`);
    this.text('[data-neighborhood]',`Bag: ${neighborhood.data.chai} chai · ${neighborhood.data.juice} juice · ${neighborhood.data.flowers} flowers · ${neighborhood.data.sweets} sweets · ${neighborhood.data.cake} cake. ${neighborhood.message}`);
    this.element('[data-action="cancelSupply"]').hidden=!supplyJob;
    const receive=this.element<HTMLButtonElement>('[data-action="receive"]');receive.hidden=!receipt;receive.disabled=distance(position,SUPPLY_TARGET)>5||(driving?car.kmh:player.speed*3.6)>2;
    const receiveGoods=this.element<HTMLButtonElement>('[data-action="receiveGoods"]');receiveGoods.hidden=!goodsReceipt;receiveGoods.disabled=!neighborhood.goodsDropoff||distance(position,neighborhood.goodsDropoff)>5||(driving?car.kmh:player.speed*3.6)>2;
    this.element('[data-action="cancelGoods"]').hidden=!goodsActive;
    // Phase 3 — Surprise extra: offered while the goods run is live, the
    // pitch comes from the job def; the buttons hide once taken/declined.
    const goodsExtraOffered = neighborhood.goodsExtra === 'offered';
    this.element('[data-action="goodsExtraAccept"]').hidden = !goodsExtraOffered;
    this.element('[data-action="goodsExtraDecline"]').hidden = !goodsExtraOffered;
    const goodsExtraPitch = goodsExtraOffered ? goodsJobById(neighborhood.goodsId ?? '')?.extra?.pitch : undefined;
    this.text('[data-goods-title]',goodsActive?neighborhood.goodsName:neighborhood.data.goodsDone.length?`Goods jobs complete · ${neighborhood.data.goodsDone.length}`:'No goods job yet');
    this.text('[data-goods-status]',goodsExtraPitch ?? (goodsActive?(goodsReceipt?'At the handover counter — confirm the receipt in DelhiOS.':'Deliver the prepared order to the destination counter.'):neighborhood.data.goodsDone.length?`Completed: ${neighborhood.data.goodsDone.join(', ')}. Replay any finished run for ₹0 practice at its shop.`:'Accept a prepared order at a cluster shop — flowers or cake — and hand it over at the destination counter.'));
    const busy=courier||story.active||supply||!!fwActive||!!taxi?.active||!!race?.active;
    this.element<HTMLButtonElement>('[data-action="accept"]').disabled=mission.state!=='available'||busy;
    this.text('[data-action="accept"]',mission.state==='completed'?'Delivery complete · ₹750 earned':courier?'Delivery in progress':'Accept delivery →');
    for(const action of ['story','journey'])this.element<HTMLButtonElement>(`[data-action="${action}"]`).disabled=busy;
    this.element('[data-action="cancelStory"]').hidden=!story.active;
    // Phase 2 — Delivery Boy card: next offered, in progress, or chain done.
    const nextDelivery = framework?.nextOffered(DELIVERY_BOY_CHAIN);
    const chainDone = framework?.isChainComplete(DELIVERY_BOY_CHAIN) ?? false;
    this.text('[data-delivery-boy]', fwActive
      ? `${fwActive.title} · ${framework!.activeObjective?.title ?? ''} · ${Math.ceil(framework!.activeRemaining)}s left`
      : chainDone
        ? `Chain complete — the ${FIRST_CAR_NAME} is yours! Find it in the Garage tab.`
        : nextDelivery
          ? `${nextDelivery.title} · ${nextDelivery.giver} · ₹${nextDelivery.baseReward} · ${Math.ceil(nextDelivery.timeLimitSeconds / 60)} min`
          : 'No deliveries right now.');
    const deliveryButton = this.element<HTMLButtonElement>('[data-action="deliveryBoy"]');
    deliveryButton.disabled = !!fwActive || !nextDelivery || busy;
    this.text('[data-action="deliveryBoy"]', chainDone ? 'Chain complete ✓' : fwActive ? 'Delivery in progress' : 'Accept next delivery →');
    // Phase 4 — Act 2 card: next offered across Party → Beer Run →
    // Shaadi in story order, the lock reason while Act 1 is unfinished,
    // or the Act 2 done line. Same button pattern as Delivery Boy.
    const nextAct2 = framework ? nextAct2Offered(framework) : undefined;
    const act2Done = framework ? ACT2_CHAINS.every(c => framework.isChainComplete(c)) : false;
    const act2Active = !!fwActive && (ACT2_CHAINS as readonly string[]).includes(fwActive.chain);
    this.text('[data-act2]', fwActive && act2Active
      ? `${fwActive.title} · ${framework!.activeObjective?.title ?? ''} · ${Math.ceil(framework!.activeRemaining)}s left`
      : act2Done
        ? 'Act 2 complete — you drove the baraat! Replay any mission for stars.'
        : nextAct2
          ? `${nextAct2.def.title} · ${nextAct2.def.giver} · ₹${nextAct2.def.baseReward} · ${Math.ceil(nextAct2.def.timeLimitSeconds / 60)} min`
          : (framework ? act2LockReason(framework) : undefined) ?? 'No Act 2 missions right now.');
    const act2Button = this.element<HTMLButtonElement>('[data-action="act2"]');
    act2Button.disabled = !!fwActive || !nextAct2 || busy;
    this.text('[data-action="act2"]', act2Done ? 'Act 2 complete ✓' : act2Active ? 'Act 2 mission in progress' : 'Accept next Act 2 mission →');
    // Phase 5 — Act 3 card: next Trouble mission in story order, the
    // lock reason while Act 2 is unfinished, or the Act 3 done line.
    // Same button pattern as Delivery Boy and Act 2.
    const nextTrouble = framework ? nextTroubleOffered(framework) : undefined;
    const troubleDone = framework ? ACT3_CHAINS.every(c => framework.isChainComplete(c)) : false;
    const troubleActive = !!fwActive && fwActive.chain === 'trouble';
    this.text('[data-act3]', fwActive && troubleActive
      ? `${fwActive.title} · ${framework!.activeObjective?.title ?? ''} · ${Math.ceil(framework!.activeRemaining)}s left`
      : troubleDone
        ? 'Act 3 complete — the last run is done, the city is yours! Replay any mission for stars.'
        : nextTrouble
          ? `${nextTrouble.def.title} · ${nextTrouble.def.giver} · ₹${nextTrouble.def.baseReward} · ${Math.ceil(nextTrouble.def.timeLimitSeconds / 60)} min`
          : (framework ? troubleLockReason(framework) : undefined) ?? 'No Trouble missions right now.');
    const act3Button = this.element<HTMLButtonElement>('[data-action="act3"]');
    act3Button.disabled = !!fwActive || !nextTrouble || busy;
    this.text('[data-action="act3"]', troubleDone ? 'Act 3 complete ✓' : troubleActive ? 'Trouble mission in progress' : 'Accept next Trouble mission →');
    // Phase 5 — street race card: the next race in rotation, the live
    // race while one runs, or the best time once a race is won.
    const nextRace = race?.next;
    const raceActive = !!race?.active && !!race.race;
    this.text('[data-race-status]', raceActive && race!.race
      ? `${race!.race.name} · checkpoint ${race!.checkpointIndex + 1}/${race!.race.checkpoints.length} · rival ${race!.race.rivalTimeSeconds}s · ${Math.ceil(race!.remaining)}s left`
      : nextRace
        ? `${nextRace.name} · starts at ${nextRace.startLabel} · rival ${nextRace.rivalTimeSeconds}s · win ₹${nextRace.reward}${race!.bestFor(nextRace.id) !== undefined ? ` · your best ${Math.round(race!.bestFor(nextRace.id)!)}s` : ''}`
        : 'No races right now.');
    const raceButton = this.element<HTMLButtonElement>('[data-action="raceAccept"]');
    raceButton.disabled = !!fwActive || !nextRace || busy;
    this.text('[data-action="raceAccept"]', raceActive ? 'Race in progress' : 'Accept next race →');
    this.text('[data-story-status]',story.active?`${story.index+1}/${story.steps.length} · ${story.step.title} · ${Math.ceil(story.remaining)}s remaining`:'Collect paperwork, cross the circle and finish on foot. 4 minutes · ₹1,200.');
    if(waypoint)this.text('[data-distance]',withVia(`${metres} m · Waypoint · Tap the map to move it`));
    this.element('[data-action="clearWaypoint"]').hidden=!waypoint;
    if(!route.length)this.text('[data-distance]','Walk to a signed roadway for a safe road route');
    if(prompt?.includes('Stand')||prompt?.includes('Standing'))this.text('[data-distance]','Enjoy the neighborhood · F to stand');
    this.maps.forEach(map=>map.draw(position,driving?car.yaw:player.yaw,car.position,target,route,false));
  }
  /**
   * Phase 1 — DelhiOS shell: switch the visible phone tab (Missions /
   * Contacts / Map / Wanted). State lives in PhoneState in the Game; this
   * only renders it. Unknown tabs are ignored by the caller.
   */
  setPhoneTab(tab: PhoneTab): void {
    this.root.querySelectorAll<HTMLButtonElement>('.phone-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    this.root.querySelectorAll<HTMLElement>('[data-phone-panel]').forEach(p => { p.hidden = p.dataset.phonePanel !== tab; });
  }
  /** Phase 1 — Missions tab list (v1 shell): live lines from the Game. */
  setPhoneMissions(items: string[]): void {
    const list = this.element('[data-phone-missions]');
    list.innerHTML = items.map(i => `<li>${i}</li>`).join('');
  }
  /**
   * Phase 3 — Garage tab: one card per roster car. Buttons carry
   * data-action + data-car; the Game re-validates every tap (cash,
   * ownership, lock), so a stale button can never spend. Re-rendered on
   * phone open and after every garage action; no persistent render cost
   * (plain DOM, only while the phone is open).
   */
  setGarage(cars: (GarageCarView & { parked: string })[], cash: number): void {
    const host = this.element('[data-garage]');
    host.innerHTML = `<p class="phone-balance"><span>YOUR BALANCE</span><strong>₹${cash.toLocaleString('en-IN')}</strong></p>` + cars.map(c => {
      const tiers = `Engine ${'●'.repeat(c.engine)}${'○'.repeat(3 - c.engine)} · Handling ${'●'.repeat(c.handling)}${'○'.repeat(3 - c.handling)}`;
      const status = c.locked
        ? `<p>${c.lockNote}</p>`
        : c.owned
          ? `<p>Yours${c.selected ? ' · Your ride ✓' : ''} · ${c.topSpeedKmh} km/h top · ${c.acceleration} m/s² · ${tiers}</p><p>Parked: ${c.parked}</p>`
          : `<p>₹${c.price.toLocaleString('en-IN')} · ${c.topSpeedKmh} km/h top · ${c.acceleration} m/s² · Parked: ${c.parked}</p>`;
      const actions = c.locked
        ? ''
        : !c.owned
          ? `<button class="primary" data-action="garageBuy" data-car="${c.id}" ${cash < c.price ? 'disabled' : ''}>Buy · ₹${c.price.toLocaleString('en-IN')}</button>`
          : `${c.selected ? '' : `<button class="graphics-button" data-action="garageSelect" data-car="${c.id}">Make it my ride</button>`}<button class="graphics-button" data-action="garageEngine" data-car="${c.id}" ${c.enginePrice === null ? 'disabled' : ''}>Engine ${c.engine + 1 > 3 ? 'MAX' : `tier ${c.engine + 1} · ₹${(c.enginePrice ?? 0).toLocaleString('en-IN')}`}</button><button class="graphics-button" data-action="garageHandling" data-car="${c.id}" ${c.handlingPrice === null ? 'disabled' : ''}>Handling ${c.handling + 1 > 3 ? 'MAX' : `tier ${c.handling + 1} · ₹${(c.handlingPrice ?? 0).toLocaleString('en-IN')}`}</button><button class="graphics-button" data-action="garageRoute" data-car="${c.id}">Route to my ride →</button>`;
      return `<article class="activity-card"><h3>${c.name} · ${c.role}</h3>${status}${actions}</article>`;
    }).join('');
  }
  /** Phase 3 — Taxi card in the Missions tab (rendered on phone open and
   * after taxi actions; the Game owns the state). */
  setTaxiCard(text: string, state: TaxiState, canAccept: boolean): void {
    this.text('[data-taxi-status]', text);
    this.element<HTMLButtonElement>('[data-action="taxiAccept"]').hidden = state !== 'available' || !canAccept;
    this.element<HTMLButtonElement>('[data-action="taxiCancel"]').hidden = state === 'available';
  }
  /** Phase 5 — street race card in the Missions tab (rendered on phone
   * open; the Game owns the state). The button hides while a race runs
   * or another job blocks it. */
  setRaceCard(text: string, state: 'idle' | 'active', canAccept: boolean): void {
    this.text('[data-race-status]', text);
    this.element<HTMLButtonElement>('[data-action="raceAccept"]').hidden = state !== 'idle' || !canAccept;
  }
  /**
   * Phase 2 — mission result card (stars, payout, time, care). Non-modal:
   * the payout is already applied; the player dismisses it and keeps
   * driving. The download button hands the Game's FinishRecord to the
   * ported canvas FinishCard via the `downloadCard` action.
   */
  showMissionResult(result: MissionResult): void {
    const card = this.element('.mission-result');
    // Phase 5 fix — the old eyebrow and Baaz line claimed every chain
    // completion was Delivery Boy (wrong for Act 2 already, and for the
    // Act 3 finale). The Game already toasts the correct chain message
    // (and the Baaz handover for Delivery Boy), so this card stays neutral.
    this.text('[data-result-eyebrow]', result.completed ? (result.chainComplete ? 'CHAIN COMPLETE' : 'DELIVERY COMPLETE') : 'DELIVERY FAILED');
    this.text('[data-result-title]', result.title);
    this.text('[data-result-stars]', result.completed ? '★'.repeat(result.stars) + '☆'.repeat(3 - result.stars) : '—');
    const mins = Math.floor(result.elapsedSeconds / 60), secs = Math.round(result.elapsedSeconds % 60);
    this.text('[data-result-lines]', result.completed
      ? `Payout ₹${result.payout.toLocaleString('en-IN')} (base ₹${result.baseReward} + care ₹${result.careBonus}) · ${mins}:${String(secs).padStart(2, '0')} · Care ${result.care}/100 · “${result.careTitle}”. ${result.explanation}`
      : (result.failText ?? 'Delivery failed. No payout.'));
    this.element<HTMLButtonElement>('[data-action="downloadCard"]').hidden = !result.completed;
    card.hidden = false;
  }
  hideMissionResult(): void {
    this.element('.mission-result').hidden = true;
  }
  /** Phase 1 — Wanted tab + HUD chip, from the live wanted level. */
  setWanted(level: number, status: WantedStatus): void {
    const chip = this.element('[data-wanted-chip]');
    chip.hidden = level === 0;
    chip.textContent = level === 0 ? '' : '★'.repeat(level) + '☆'.repeat(5 - level);
    chip.setAttribute('aria-label', level === 0 ? 'Wanted level: clean' : `Wanted level ${level} of 5`);
    this.text('[data-wanted-level]', level === 0 ? 'Clean · No heat' : `Wanted · Level ${level} ${'★'.repeat(level)}`);
    this.text('[data-wanted-status]', status === 'busted'
      ? 'Busted — the police caught up. Level cleared.'
      : status === 'escaped'
        ? 'You lost them. Level cleared.'
        : level === 0
          ? 'Lay low and the city forgets.'
          : level >= 3
            ? 'Multiple units pursuing. Break line of sight, then slow down in a quiet area.'
            : 'Police are looking for you. Break line of sight, then slow down.');
  }
  /** Phase 1 — running clock on the time-of-day button + pause label. */
  setClockTime(minutes: number): void {
    const preset = presetForMinutes(minutes), label = TIME_OF_DAY[preset].label, time = formatClock(minutes);
    this.text('[data-time-label]', `Time of day: ${label} · ${time} · Tap to change`);
    this.element('[data-time-glyph]').setAttribute('aria-label', `Change time of day (now ${label}, ${time})`);
  }
  setPhotoMode(show: boolean, name?: string): void {
    this.photo = show;
    this.element('.photo-overlay').hidden = !show;
    if (show && name) this.text('[data-photo-title]', name);
  }
  shop(title:string,copy:string,buy=false,pay=false,supply=false,supplyLabel?:string,replay=false):void {
    this.element('.shop-modal').hidden=false;this.text('[data-shop-title]',title);this.text('[data-shop-copy]',copy);
    for(const [action,show] of [['buy',buy],['pay',pay],['supply',supply],['goodsReplay',replay]] as const)this.element(`[data-action="${action}"]`).hidden=!show;
    if(supplyLabel)this.text('[data-action="supply"]',supplyLabel);else this.text('[data-action="supply"]','Help with the fruit supply · ₹650');
    this.element<HTMLButtonElement>(pay?'[data-action="pay"]':'[data-action="closeShop"]').focus();
  }
  closeShop():void {this.element('.shop-modal').hidden=true;}

  renderStats(value:string):void {this.text('[data-render-stats]',value);}

  /**
   * Phase 6 — character-load progress on the welcome screen. The game is
   * already playable while this shows: drivers and pedestrians stand in as
   * simple figures until the download finishes, then swap to the real rig.
   * Ready hides the line; failed leaves a plain-language note, never a
   * blocker. Driven by Game's subscription to the HumanoidView loader.
   */
  setPeopleProgress(progress: PeopleLoadProgress): void {
    const line = this.element('[data-people-progress]');
    if (progress.state === 'ready') { line.hidden = true; return; }
    line.hidden = false;
    const bar = this.element<HTMLDivElement>('[data-people-bar]');
    if (progress.state === 'failed') {
      this.text('[data-people-label]', 'Residents could not load — driving still works.');
      bar.style.width = '0%';
      bar.classList.remove('indeterminate');
      return;
    }
    bar.classList.toggle('indeterminate', progress.percent === null);
    bar.style.width = progress.percent === null ? '100%' : `${progress.percent}%`;
    this.text('[data-people-label]', progress.percent === null
      ? 'Loading Delhi residents…'
      : `Loading Delhi residents… ${progress.percent}%`);
  }

  setSettings(settings: Settings): void {
    this.text('[data-action="audio"]',settings.muted?'Sound: Muted':'Sound: On');
    this.element<HTMLInputElement>('[data-volume]').value=String(settings.volume??0.35);
    this.element<HTMLInputElement>('[data-music-volume]').value=String(settings.musicVolume??0.5);
    const quality = resolvedQuality(settings);
    this.text('[data-action="quality"]', `Graphics: ${QUALITY[quality].label} · Tap for ${QUALITY[nextQuality(quality)].label}`);
    const timeOfDay = settings.timeOfDay ?? 'morning';
    this.text('[data-time-label]', `Time of day: ${TIME_OF_DAY[timeOfDay].label} · Tap to change`);
    this.text('[data-time-glyph]', TIME_OF_DAY_GLYPHS[timeOfDay]);
    this.element('[data-time-glyph]').setAttribute('aria-label', `Change time of day (now ${TIME_OF_DAY[timeOfDay].label})`);
    this.element<HTMLInputElement>('[data-setting="steeringSensitivity"]').value = String(settings.steeringSensitivity);
    this.element<HTMLInputElement>('[data-setting="cameraSensitivity"]').value = String(settings.cameraSensitivity);
    this.text('[data-steering-value]', `${settings.steeringSensitivity.toFixed(1)}×`);
    this.text('[data-camera-value]', `${settings.cameraSensitivity.toFixed(1)}×`);
  }
  recoveryStatus(message: string): void { this.text('[data-recovery-status]', message); }
  toast(message: string): void {
    clearTimeout(this.toastTimer);
    const element = this.element('.toast'); element.textContent = message; element.hidden = false;
    this.toastTimer = setTimeout(() => { element.hidden = true; }, 5500);
  }
  dispose(): void { clearTimeout(this.toastTimer); this.abort.abort(); this.root.replaceChildren(); }
}
