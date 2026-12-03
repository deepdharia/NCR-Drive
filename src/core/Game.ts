import * as THREE from 'three';
import { FrameMetrics, AutoQuality, TIER_ORDER } from './FrameMetrics';
import { Effects } from '../effects/Effects';
import { Headlights } from '../rendering/Headlights';
import { TIME_OF_DAY } from '../rendering/DaylightRig';
import type { TimeOfDayPreset } from '../rendering/DaylightRig';
import { collectVehicleLampMaterials, applyVehicleLamps } from '../rendering/NightLamps';
import type { VehicleLampMaterials } from '../rendering/NightLamps';
import { PostGrade } from '../rendering/PostGrade';
import { vibrateTap } from '../systems/Haptics';
import type { QualityPreset } from '../rendering/QualityProfile';
import { CollisionWorld } from './CollisionWorld';
import type { Solid } from './CollisionWorld';
import { PlayerController } from '../player/PlayerController';
import { PlayerView } from '../player/PlayerView';
import { VehicleController } from '../vehicle/VehicleController';
import { VEHICLE_SPECS } from '../vehicle/VehicleSpec';
import { TrafficSystem } from '../systems/TrafficSystem';
import { StoryMission, REGIONAL_JOURNEY } from '../systems/StoryMission';
import { distance, localToWorld } from './math';
import type { Point } from './math';
import { VehicleView } from '../vehicle/VehicleView';
import { CameraRig } from '../camera/CameraRig';
import { InputController } from '../input/InputController';
import { InteractionSystem } from '../systems/InteractionSystem';
import { CourierMission, COURIER_TARGET } from '../systems/CourierMission';
import { Neighborhood, MARKET, shops, seats, freshNeighborhood } from '../systems/Neighborhood';
import { MarketView } from '../world/MarketView';
import { StreetPeople } from '../people/StreetPeople';
import { onPeopleProgress, onPeopleReady } from '../people/HumanoidView';
import { StreetAudio } from '../systems/StreetAudio';
import type { WalletSnapshot } from '../systems/Neighborhood';
import { defaultSettings, loadProgress, writeProgress } from '../systems/ProgressStore';
import { recoverToRoad } from '../systems/RecoverySystem';
import { createDistrictLayout } from '../world/DistrictLayout';
import { roadRoute } from '../systems/Navigation';
import { motorPoolBays, roadsideRetreat, nearestRoad, projection, ends, regionAt } from '../world/WorldRoads';
import { RegionalView } from '../world/RegionalView';
import { RegionalScenery } from '../world/RegionalScenery';
import { ShowcaseView } from '../world/ShowcaseView';
import { DistrictView } from '../world/DistrictView';
import { NcrLandmarks } from '../world/NcrLandmarks';
import { RoadDetail } from '../world/RoadDetail';
import { StreetProps } from '../world/StreetProps';
import { BuildingKit } from '../world/BuildingKit';
import { CentralDelhiView } from '../world/CentralDelhiView';
import { nextQuality, QUALITY, resolvedQuality } from '../rendering/QualityProfile';
import { GameUI } from '../ui/GameUI';
import { GameClock, PRESET_ANCHOR_MINUTES } from '../systems/GameClock';
import { trafficTargetCount } from '../systems/TrafficDensity';
import { WantedSystem } from '../systems/WantedSystem';
import { PhoneState } from '../systems/PhoneState';
import type { PhoneTab } from '../systems/PhoneState';
import { MissionFramework, loadMissionSave, saveMissionSave, freshMissionSave, HARD_IMPACT_SPEED, CARE_STAR_THRESHOLD } from '../systems/MissionFramework';
import type { MissionResult } from '../systems/MissionFramework';
import { DELIVERY_BOY_CHAIN, FIRST_CAR_NAME } from '../systems/DeliveryBoyChain';
import { SHAADI_MISSIONS } from '../systems/ShaadiChain';
import {
  ACT2_CHAINS, ACT2_CHAIN_BONUS, ACT2_CHAIN_COMPLETE_MESSAGE,
  nextAct2Offered, act2LockReason,
} from '../systems/Act2Chains';
import {
  ACT3_CHAINS, ALL_STORY_MISSION_DEFS, TROUBLE_CHAIN_BONUS, TROUBLE_CHAIN_COMPLETE_MESSAGE,
  nextTroubleOffered, troubleLockReason, storyChainLabel, storyMissionChain,
} from '../systems/Act3Chains';
import { Roadblock, heatFloorForMission } from '../systems/TroubleChase';
import { StreetRace, loadRacesSave, saveRacesSave } from '../systems/StreetRaces';
import { PhotoSpots, loadPhotosSave, savePhotosSave } from '../systems/PhotoSpots';
import { ChaiStalls, loadChaiSave, saveChaiSave } from '../systems/ChaiStalls';
import { DailyChallenges, dateKeyFor, loadDailiesSave, saveDailiesSave, freshDailiesSave } from '../systems/DailyChallenges';
import { BeerCrates } from '../systems/BeerCrates';
import { planBaraatCrowd, baraatTooFast } from '../systems/BaraatCrowd';
import { loadBests, recordBest, payoffLines } from '../systems/Surprise';
import type { FinishRecord } from '../systems/Surprise';
import { Garage, freshGarageSave } from '../systems/Garage';
import type { GarageCarView } from '../systems/Garage';
import { TaxiJob } from '../systems/TaxiJob';
import { CargoCare, careBonus } from '../systems/CargoCare';
import { applyDelta } from '../systems/Economy';
import { downloadFinishCard } from '../ui/FinishCard';
import { ClusterView } from '../world/ClusterView';
import { LocalPopulation } from '../people/LocalPopulation';
import { StoryCast } from '../people/StoryCast';
import { AmbientLife } from '../people/AmbientLife';
import { CLUSTERS, CLUSTER_SHOPS, goodsJobById, shopLabel } from '../world/ClusterData';
import type { Cluster, ClusterShop } from '../world/ClusterData';
import { Reservations } from '../systems/Neighborhood';

/** DaylightRig preset → PostGrade preset (names differ: evening = golden hour). */
const GRADE_PRESET = { morning: 'late-morning', evening: 'golden-hour', dusk: 'dusk', night: 'night' } as const;

/** One owner for simulation, rendering, DOM controls and their lifecycle. */
export class Game {
  private renderer: THREE.WebGLRenderer;
  private metrics = new FrameMetrics();
  private scene = new THREE.Scene();
  private player = new PlayerController();
  private fleet = VEHICLE_SPECS.map(spec => new VehicleController(spec));
  private selected = 0;
  /** All cars, built once: the fleet + traffic rosters are fixed at
   * construction (the one civilian push happens in the constructor), so
   * the old getter re-spread them into a fresh array on EVERY `car`
   * access — dozens of allocations per 120 Hz step. */
  private cars: VehicleController[] = [];
  private get car(): VehicleController { return this.cars[this.selected]; }
  private traffic = new TrafficSystem(12, { mixed: true });
  private story = new StoryMission();
  private playerView = new PlayerView();
  private fleetViews = VEHICLE_SPECS.map((spec, i) => new VehicleView(spec, `DL 1C AB ${4092 + i}`, { allowImported: false }));
  private trafficViews = this.traffic.cars.map((car, i) => new VehicleView(car.spec, `DL 2C CD ${1200 + i}`));
  private world: CollisionWorld;
  private district: DistrictView;
  private central: CentralDelhiView;
  private regional: RegionalView;
  /** Phase 2 ports (PR #13 / PR #14): CP showcase arcade, regional
   * corridor scenery, story cast, ambient birds + animals. */
  private showcase: ShowcaseView;
  private scenery: RegionalScenery;
  private cast: StoryCast;
  private life: AmbientLife;
  /** Cached collider references (positions are static for the cast and
   * mutated in place for animals — same objects, so caching the arrays
   * once adds no per-step allocation). */
  private castColliders: Solid[] = [];
  private lifeColliders: Solid[] = [];
  private landmarks: NcrLandmarks;
  private roadDetail!: RoadDetail;
  private streetProps!: StreetProps;
  private buildingKit!: BuildingKit;
  private camera: CameraRig;
  private input: InputController;
  private interaction: InteractionSystem;
  private mission = new CourierMission();
  private neighborhood!:Neighborhood;
  private market!:MarketView;private people!:StreetPeople;private audio=new StreetAudio();
  private headlights = new Headlights();
  private vehicleLamps: VehicleLampMaterials = { headlamps: [], tails: [] };
  private effects!: Effects;
  private postGrade!: PostGrade;
  private autoQuality = new AutoQuality();
  private autoQualityTier: QualityPreset | undefined;
  private headlightCar = -1;
  private clusters!:ClusterView;private populations:LocalPopulation[]=[];
  private clusterShop?:ClusterShop;private seatReservations?:Reservations;
  private photoMode=false;private circuit?:{cluster:Cluster;next:number;saveFailed?:boolean};
  private photoPose?:{position:THREE.Vector3;lookAt:THREE.Vector3};
  private modal=false;private shopIndex=0;private payment:number|undefined;
  private seated:string|undefined;private drinkTime=0;private standing=0;private consumedAtSeat=false;private rewardRetry=0;private handover=0;
  private waypoint?:Point;
  private get jobBusy():boolean{return !!this.framework.active||this.story.active||this.mission.state==='active'||this.neighborhood.active||this.taxi.active||this.race.active;}
  private saveAvailable = true;
  private saveWritable = true;
  private settings = defaultSettings();
  /** Phase 1 — running in-game clock (the presets are times on it now),
   * wanted system, and the DelhiOS phone state machine. */
  private clock: GameClock;
  private wanted = new WantedSystem();
  private phoneState = new PhoneState();
  /** Phase 2 — the Delivery Boy mission framework (one framework, the
   * chain is content) and the last finish-card record for download. */
  private framework!: MissionFramework;
  private missionBusted = false;
  private lastFinish?: FinishRecord;
  /** Phase 3 — garage + car ownership, the taxi job loop, and cargo-care
   * sampling for goods runs (the Surprise care bonus). */
  private garage!: Garage;
  private taxi = new TaxiJob();
  private goodsCare = new CargoCare();
  /** Phase 4 — Beer Run bottles (same impacts as care, counted as
   * bottles) and the baraat crowd latch (dancers follow the car only
   * once it reaches the assembly) + pace-warning throttle. */
  private beerCrates = new BeerCrates();
  private baraatFollowing = false;
  private baraatWarnTimer = 0;
  /** Phase 5 — Trouble chase (heat floor + DND roadblock), street races,
   * photo spots, chai stalls, daily challenges. Pure modules; the Game
   * owns one instance of each and applies their events once. */
  private roadblock = new Roadblock();
  private race!: StreetRace;
  private photos!: PhotoSpots;
  private chai!: ChaiStalls;
  private dailies!: DailyChallenges;
  /** Phase 1 — sustained-speeding timer (10 Hz block, seconds over the limit). */
  private speedTimer = 0;
  private ui: GameUI;
  private started = false;
  private paused = false;
  private phone = false;
  private accumulator = 0;
  private uiElapsed = 0;
  private lastTime = performance.now();
  private frameId = 0;
  private abort = new AbortController();
  private disposed = false;

  constructor(private root: HTMLElement) {
    try {
      const loaded = loadProgress(localStorage), saved = loaded.progress;
      this.saveWritable = loaded.writable;
      this.saveAvailable = loaded.writable;
      this.settings = saved.settings;
      this.mission.cash = saved.cash;
      this.mission.state = saved.courierCompleted ? 'completed' : 'available';
      this.neighborhood = new Neighborhood({cash:saved.cash,neighborhood:saved.neighborhood},next=>this.commitNeighborhood(next));
      // Phase 2 — mission state restores from its own versioned key (same
      // storage as ProgressStore); a bad or missing save starts fresh.
      let missionSave = freshMissionSave();
      try { missionSave = loadMissionSave(localStorage); } catch { /* fresh */ }
      this.framework = new MissionFramework(ALL_STORY_MISSION_DEFS, missionSave);
      this.saveProgress();
    } catch { this.saveAvailable = this.saveWritable = false; }
    this.framework ??= new MissionFramework(ALL_STORY_MISSION_DEFS);
    // Phase 5 — side activities restore from their own versioned keys
    // (same storage as missions); a bad or missing save starts fresh,
    // and a stale daily (yesterday's key) loads as a fresh day.
    try { this.race = new StreetRace(loadRacesSave(localStorage)); } catch { this.race = new StreetRace(); }
    try { this.photos = new PhotoSpots(loadPhotosSave(localStorage)); } catch { this.photos = new PhotoSpots(); }
    try { this.chai = new ChaiStalls(loadChaiSave(localStorage)); } catch { this.chai = new ChaiStalls(); }
    try { this.dailies = new DailyChallenges(loadDailiesSave(localStorage, dateKeyFor(new Date()))); } catch { this.dailies = new DailyChallenges(freshDailiesSave(dateKeyFor(new Date()))); }
    this.neighborhood ??= new Neighborhood({cash:this.mission.cash,neighborhood:freshNeighborhood()},next=>this.commitNeighborhood(next));
    // Phase 3 — the garage restores from the same save (a missing `garage`
    // key loads fresh); a Phase 2 chain completion already on record
    // grants the Baaz here, so the unlock is never lost before the first
    // garage visit. Tuning applies to the fleet controllers immediately.
    let garageSave = freshGarageSave();
    try { garageSave = loadProgress(localStorage).progress.garage ?? freshGarageSave(); } catch { /* fresh garage */ }
    this.garage = new Garage(garageSave, this.framework.firstCarUnlocked);
    this.applyGarageTuning();
    // Phase 1 — the clock resumes from the saved time (or its preset anchor).
    this.clock = new GameClock(this.settings.clockMinutes ?? PRESET_ANCHOR_MINUTES[this.settings.timeOfDay ?? 'morning']);
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.25 : 1.5));
    this.renderer.setSize(root.clientWidth, root.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.0;
    // Explicit, not assumed: three r152+ defaults to sRGB output, but the
    // grade depends on it — pin it here so a default change can't silently
    // wash the scene out. (Verified: ACES + sRGB were both already set.)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.className = 'game-canvas'; this.renderer.domElement.setAttribute('aria-label', 'NCR Drive 3D district');
    const overlay = document.createElement('div'); overlay.className = 'overlay';
    root.replaceChildren(this.renderer.domElement, overlay);
    const layout = createDistrictLayout(); this.world = new CollisionWorld(layout.solids);
    this.district = new DistrictView(this.scene, layout, this.renderer);
    this.central = new CentralDelhiView(this.scene, this.district.lighting);
    this.showcase = new ShowcaseView(this.scene);
    this.regional = new RegionalView(this.scene, this.district.lighting);
    this.scenery = new RegionalScenery(this.scene);
    this.cast = new StoryCast(this.scene);
    this.life = new AmbientLife(this.scene);
    this.castColliders = this.cast.colliders;
    this.lifeColliders = this.life.colliders;
    this.landmarks = new NcrLandmarks(this.scene, this.district.lighting);
    this.roadDetail = new RoadDetail(this.scene);
    this.streetProps = new StreetProps(this.scene, this.district.lighting);
    this.buildingKit = new BuildingKit(this.scene, this.district.lighting);
    this.effects = new Effects(this.scene);
    this.regional.roadMaterials.forEach(material => this.effects.registerRoadMaterial(material));
    this.postGrade = new PostGrade(this.renderer, root, GRADE_PRESET[this.district.lighting.currentTimeOfDay]);
    this.traffic.onHonk = () => this.audio.horn();
    this.traffic.applyQuality(resolvedQuality(this.settings));
    this.market=new MarketView(this.scene);this.people=new StreetPeople(this.scene, resolvedQuality(this.settings));
    this.clusters=new ClusterView(this.scene);this.populations=CLUSTERS.map(c=>new LocalPopulation(this.scene,c.population,c.id));
    // Phase 4 — a save reloaded mid-baraat restores the crowd with the mission.
    if (this.framework.activeDef?.id === 'sh-02-baraat') this.spawnBaraat();
    motorPoolBays.forEach((bay,i)=>{this.fleet[i+1].position={x:bay.x,z:bay.z};this.fleet[i+1].yaw=bay.yaw;});
    const civilian=new VehicleController(VEHICLE_SPECS[0]);civilian.position={x:-182,z:12.5};civilian.yaw=Math.PI/2;civilian.occupant=`driver-${civilian.id}`;this.fleet.push(civilian);this.fleetViews.push(new VehicleView(civilian.spec,'DL 4C LM 5831',{allowImported:false}));
    this.cars = [...this.fleet, ...this.traffic.cars];
    this.scene.add(this.playerView.group, ...this.fleetViews.map(v => v.group), ...this.trafficViews.map(v => v.group));
    // Phase 1 — collect the vehicle lamp materials once (named materials on
    // the merged car bodies); night running lights are applied from
    // applySettings / updateViews without touching VehicleView.
    this.vehicleLamps = collectVehicleLampMaterials([...this.fleetViews.map(v => v.group), ...this.trafficViews.map(v => v.group)]);
    this.camera = new CameraRig(root.clientWidth / root.clientHeight);
    this.interaction = new InteractionSystem(this.player, this.car, this.world, () => this.interactionSolids());
    this.interaction.onDisplaced=(id,point)=>{const target=roadsideRetreat(point);this.people.displace(id,point,this.world.isClear(target,0.35,0,1.8,this.otherCars())?target:point);this.ui.toast('Driver retreats. Nearby neighbors are startled.');};
    this.interaction.onTransferred=()=>{this.input.reset();this.input.reverse=false;if(this.car.driving)this.camera.enterVehicle();this.refreshUI();};
    this.player.teleport({ x: this.interaction.door.x - 0.45, z: this.interaction.door.z });
    this.input = new InputController(this.renderer.domElement, {
      interact: () => this.interact(), phone: () => this.togglePhone(), pause: () => this.togglePause(), horn: () => this.audio.horn(), timeOfDay: () => this.cycleTimeOfDay(),
      rotate: (dx, dy) => this.camera.rotate(dx * this.settings.cameraSensitivity, dy * this.settings.cameraSensitivity, this.car.driving), tap: (x, y) => this.tapCar(x, y),
    });
    this.ui = new GameUI(overlay, this.input, {
      start: () => { this.started = true; this.audio.start(); this.syncScreen(); }, phone: () => this.togglePhone(),
      pause: () => this.togglePause(), interact: () => this.interact(),
      quality: () => {
        this.settings.graphicsQuality = nextQuality(resolvedQuality(this.settings));
        this.settings.performanceMode = this.settings.graphicsQuality === 'low';
        this.autoQualityTier = undefined; this.autoQuality.reset();
        this.applySettings(); this.saveProgress(); this.refreshUI();
        this.renderer.render(this.scene, this.camera.camera);
      },
      timeOfDay: () => this.cycleTimeOfDay(),
      sensitivity: (kind, value) => {
        if (!Number.isFinite(value) || value < 0.5 || value > 1.5) return;
        this.settings[kind] = value; this.applySettings(); this.saveProgress(); this.refreshUI();
      },
      recover: () => this.recover(),
      phoneTab: (tab: PhoneTab) => { if (this.phoneState.selectTab(tab)) this.ui.setPhoneTab(tab); },
      deliveryBoy: () => {
        if (this.jobBusy) return;
        const next = this.framework.nextOffered(DELIVERY_BOY_CHAIN);
        if (!next) return;
        const def = this.framework.accept(next.id);
        if (!def) return;
        // A night mission starts at night: jump the running clock.
        if (def.startClockMinutes !== undefined) {
          this.clock.setMinutes(def.startClockMinutes);
          this.settings.timeOfDay = this.clock.preset;
          this.settings.clockMinutes = this.clock.current;
          this.applySettings();
        }
        this.phone = false; this.syncScreen();
        this.saveMissions(); this.saveProgress();
        this.ui.toast(`${def.title} — ${def.objectives[0].title} · ${Math.ceil(def.timeLimitSeconds / 60)} min on the clock.`);
      },
      // Phase 4 — Act 2 (Party Night → Beer Run → Shaadi, in story order).
      // One button for all three chains: the registry picks the next
      // offered mission and the prerequisite gate lives there, so the
      // button and the Missions tab can never disagree.
      act2: () => {
        if (this.jobBusy) return;
        const next = nextAct2Offered(this.framework);
        if (!next) return;
        const def = this.framework.accept(next.def.id);
        if (!def) return;
        if (def.startClockMinutes !== undefined) {
          this.clock.setMinutes(def.startClockMinutes);
          this.settings.timeOfDay = this.clock.preset;
          this.settings.clockMinutes = this.clock.current;
          this.applySettings();
        }
        if (def.chain === 'beer-run') this.beerCrates.reset();
        if (def.id === 'sh-02-baraat') this.spawnBaraat();
        this.phone = false; this.syncScreen();
        this.saveMissions(); this.saveProgress();
        this.ui.toast(`${def.title} — ${def.objectives[0].title} · ${Math.ceil(def.timeLimitSeconds / 60)} min on the clock.`);
      },
      // Phase 5 — Act 3 (Trouble, the finale). Same one-button pattern
      // as Act 2; the chase/finale missions run under a heat floor and
      // the finale arms the DND roadblock. Missions with no floor pass
      // 0, which is exactly WantedSystem v1 behaviour.
      act3: () => {
        if (this.jobBusy) return;
        const next = nextTroubleOffered(this.framework);
        if (!next) return;
        const def = this.framework.accept(next.def.id);
        if (!def) return;
        if (def.startClockMinutes !== undefined) {
          this.clock.setMinutes(def.startClockMinutes);
          this.settings.timeOfDay = this.clock.preset;
          this.settings.clockMinutes = this.clock.current;
          this.applySettings();
        }
        this.wanted.setHeatFloor(heatFloorForMission(def.id));
        if (def.id === 'tr-05-one-last-run') this.roadblock.arm();
        this.phone = false; this.syncScreen();
        this.saveMissions(); this.saveProgress();
        this.ui.toast(`${def.title} — ${def.objectives[0].title} · ${Math.ceil(def.timeLimitSeconds / 60)} min on the clock.`);
      },
      // Phase 5 — street races (optional, never forced; jobBusy blocks
      // it while any other job runs, and it blocks other jobs while active).
      raceAccept: () => {
        if (this.jobBusy) return;
        const def = this.race.accept();
        if (!def) return;
        if (def.startClockMinutes !== undefined) {
          this.clock.setMinutes(def.startClockMinutes);
          this.settings.timeOfDay = this.clock.preset;
          this.settings.clockMinutes = this.clock.current;
          this.applySettings();
        }
        this.phone = false; this.syncScreen();
        this.ui.toast(`${def.name} — first checkpoint in the gold marker · rival ${def.rivalTimeSeconds}s · win pays ₹${def.reward}.`);
        this.refreshUI();
      },
      downloadCard: () => {
        const record = this.lastFinish;
        if (!record) return;
        try {
          downloadFinishCard(record, loadBests(localStorage)[record.jobId]);
          this.ui.toast('Finish card downloaded · PNG');
        } catch { this.ui.toast('Finish card could not be drawn on this device.'); }
      },
      dismissResult: () => this.ui.hideMissionResult(),
      // Phase 3 — taxi job loop (optional, never forced; jobBusy blocks it
      // while any other job runs, and it blocks other jobs while active).
      taxiAccept: () => {
        if (this.jobBusy) return;
        if (!this.taxi.accept()) return;
        this.phone = false; this.syncScreen();
        this.ui.toast(`Taxi job — pick up at ${this.taxi.pickup.name} · ${Math.ceil(this.taxi.remaining)}s to get there.`);
        this.refreshUI();
      },
      taxiCancel: () => {
        if (!this.taxi.active) return;
        this.taxi.cancel();
        this.ui.toast('Taxi job cancelled. No fare, no penalty.');
        this.syncPhonePanel(); this.refreshUI();
      },
      // Phase 3 — garage: buy / select / upgrade / route to your ride.
      // Every action re-validates cash inside the Garage, so a tap can
      // never spend money the wallet does not have.
      garageBuy: (id: string) => {
        const result = this.garage.buy(id, this.mission.cash);
        if (result.success) { this.mission.cash = result.cash; this.applyGarageTuning(); this.saveProgress(); }
        this.ui.toast(result.message);
        this.syncPhonePanel(); this.refreshUI();
      },
      garageSelect: (id: string) => {
        if (!this.garage.select(id)) return;
        this.saveProgress();
        this.ui.toast(`${this.garage.cars().find(c => c.id === id)?.name ?? id} is your ride — use “Route to my ride” to find it.`);
        this.syncPhonePanel(); this.refreshUI();
      },
      garageUpgrade: (id: string, kind: 'engine' | 'handling') => {
        const result = this.garage.upgrade(id, kind, this.mission.cash);
        if (result.success) { this.mission.cash = result.cash; this.applyGarageTuning(); this.saveProgress(); }
        this.ui.toast(result.message);
        this.syncPhonePanel(); this.refreshUI();
      },
      garageRoute: (id: string) => {
        const car = this.fleetCar(id);
        if (!car) return;
        this.waypoint = { ...car.position };
        this.phone = false; this.syncScreen();
        this.ui.toast('Waypoint set — follow the gold marker to your ride.');
        this.refreshUI();
      },
      goodsExtraAccept: () => {
        if (this.neighborhood.acceptGoodsExtra()) this.ui.toast(this.neighborhood.message);
        this.refreshUI();
      },
      goodsExtraDecline: () => {
        this.neighborhood.declineGoodsExtra();
        this.ui.toast(this.neighborhood.message);
        this.refreshUI();
      },
      // Phase 5 — goods replay surfacing: a finished goods job can be
      // run again from its shop as a ₹0 practice run (the replay path
      // is module-level in Neighborhood; this is only the button).
      goodsReplay: () => {
        const shop = this.clusterShop;
        if (!shop?.goodsJob) return;
        const job = goodsJobById(shop.goodsJob);
        if (!job || this.jobBusy) return;
        if (!this.neighborhood.acceptGoods(job, true)) return;
        this.goodsCare.reset();
        this.closeShop();
        this.ui.toast(this.neighborhood.message);
      },
      accept: () => {
        if (!this.jobBusy && this.mission.accept()) { this.phone = false; this.syncScreen(); this.ui.toast('Parcel collected. Follow DelhiNav and deliver on foot.'); }
      },
      journey: () => {
        if (this.jobBusy) return;
        this.story = new StoryMission(REGIONAL_JOURNEY, 720, 2400); this.story.accept(); this.phone=false; this.syncScreen(); this.ui.toast(this.story.step.dialogue);
      },
      story: () => {
        if (!this.story.active) this.story = new StoryMission();
        if (!this.jobBusy && this.story.accept()) { this.phone = false; this.syncScreen(); this.ui.toast(this.story.step.dialogue); }
      },
      cancelStory: () => { this.story.cancel(); this.refreshUI(); },
      buy:()=>this.clusterShop?this.orderClusterItem():this.orderDrink(),pay:()=>this.pay(),closeShop:()=>this.closeShop(),
      supply:()=>{if(this.clusterShop?.goodsJob){const job=goodsJobById(this.clusterShop.goodsJob);if(job&&!this.jobBusy&&this.neighborhood.acceptGoods(job)){this.goodsCare.reset();this.closeShop();this.ui.toast(this.neighborhood.message);}}else if(!this.jobBusy&&this.neighborhood.accept()){this.closeShop();this.ui.toast(this.neighborhood.message);}},
      receive:()=>{const position=this.car.driving?this.car.position:this.player.position;this.neighborhood.cash=this.mission.cash;if(this.neighborhood.confirm(position,this.car.driving?this.car.kmh:this.player.speed*3.6)){this.mission.cash=this.neighborhood.cash;this.phone=false;this.syncScreen();}this.ui.toast(this.neighborhood.message);this.refreshUI();},
      cancelSupply:()=>{this.neighborhood.cancelJob();this.refreshUI();},
      receiveGoods:()=>{const position=this.car.driving?this.car.position:this.player.position;this.neighborhood.cash=this.mission.cash;
        // Phase 3 — Surprise payoff: the goods run's care bonus rides in
        // the same atomic commit as the fare (Neighborhood.confirmGoods),
        // and the handover counter answers with the payoff dialogue.
        const goodsId=this.neighborhood.goodsId;const care=Math.round(this.goodsCare.condition);
        const extraCarried=this.neighborhood.goodsExtra==='carried';
        if(this.neighborhood.confirmGoods(position,this.car.driving?this.car.kmh:this.player.speed*3.6,careBonus(this.goodsCare.condition))){this.mission.cash=this.neighborhood.cash;this.phone=false;this.syncScreen();this.goodsCare.reset();}
        let toast=this.neighborhood.message;
        if(goodsId&&this.neighborhood.lastGoodsSummary?.id===goodsId){const lines=payoffLines({jobId:goodsId,extra:extraCarried,condition:care});if(lines.length)toast+=` ${lines[0].text}`;}
        this.ui.toast(toast);this.refreshUI();},
      cancelGoods:()=>{this.neighborhood.cancelGoods();this.refreshUI();},
      exitPhoto:()=>this.exitPhotoMode(),
      waypoint:(point)=>{const road=nearestRoad(point);const snap=projection(point,...ends(road));if(snap.distance>60){this.ui.toast('Tap on a road to set a waypoint.');return;}const from=this.car.driving?this.car.position:this.player.position;if(!roadRoute(from,snap.point).length){this.ui.toast('No route from here — drive closer first.');return;}this.waypoint=snap.point;vibrateTap();this.ui.toast('Waypoint set — follow the gold marker.');this.refreshUI();},
      clearWaypoint:()=>{this.waypoint=undefined;this.ui.toast('Waypoint cleared.');this.refreshUI();},
      audio:()=>{this.settings.muted=!this.settings.muted;this.applySettings();this.saveProgress();},
      volume:value=>{if(Number.isFinite(value)&&value>=0&&value<=1){this.settings.volume=value;this.applySettings();this.saveProgress();}},
      // Phase 5 — music volume slider (pause screen). Same guard + save path as master volume.
      musicVolume:value=>{if(Number.isFinite(value)&&value>=0&&value<=1){this.settings.musicVolume=value;this.applySettings();this.saveProgress();}},
    });
    // Phase 6 — character GLB loads in the background (main.ts started it);
    // the welcome screen shows real download progress, and drivers /
    // pedestrians upgrade from placeholders when it lands. No gameplay
    // waits on it: HumanoidView builds a placeholder until the rig arrives.
    onPeopleProgress((progress) => this.ui.setPeopleProgress(progress));
    onPeopleReady(() => { if (this.started) this.ui.toast('Delhi residents have arrived.'); });
    this.applySettings(); this.syncScreen(); this.updateViews(1); this.renderer.render(this.scene, this.camera.camera);
    window.addEventListener('resize', this.resize, { signal: this.abort.signal });
    window.addEventListener('blur',()=>{if(this.started){if(this.modal)this.closeShop();this.paused=true;this.phone=false;this.syncScreen();}}, {signal:this.abort.signal});
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.started) { if(this.modal)this.closeShop();this.paused = true; this.phone = false; this.syncScreen(); }
    }, { signal: this.abort.signal });
    this.renderer.domElement.addEventListener('webglcontextlost', event => {
      event.preventDefault(); this.paused = true; this.syncScreen();
      this.ui.toast('Graphics interrupted. Reload this page to continue.');
    }, { signal: this.abort.signal });
    this.frameId = requestAnimationFrame(this.frame);
  }

  private syncScreen(): void {
    this.input.reset(); this.input.enabled = this.started && !this.paused && !this.phone && !this.modal && !this.photoMode;
    if(this.paused||this.phone||this.modal)this.interaction.cancel();
    this.audio.settings(this.settings,!this.started||this.paused||this.phone);
    this.accumulator = 0; this.ui.screen(this.started, this.paused, this.phone); this.refreshUI();
  }
  private applySettings(): void {
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.input.steeringSensitivity = this.settings.steeringSensitivity;
    const quality = this.autoQualityTier ?? resolvedQuality(this.settings), profile = QUALITY[quality];
    this.renderer.shadowMap.enabled = profile.shadowSize > 0;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? Math.min(1.25, profile.pixelRatio) : profile.pixelRatio));
    this.district.setQuality(quality); this.central.setQuality(quality); this.regional.setQuality(quality); this.scenery.setQuality(quality); this.landmarks.setQuality(quality);
    this.traffic.applyQuality(quality);
    this.roadDetail.setQuality(quality); this.streetProps.setQuality(quality); this.buildingKit.setQuality(quality);
    this.district.lighting.setTimeOfDay(this.clock.preset);
    this.headlights.setActive(this.district.lighting.headlightsOn);
    applyVehicleLamps(this.vehicleLamps, this.district.lighting.headlightsOn);
    this.postGrade.setPreset(GRADE_PRESET[this.district.lighting.currentTimeOfDay]);
    this.postGrade.setQuality(quality);
    this.ui.setSettings(this.settings);this.audio.settings(this.settings,!this.started||this.paused||this.phone);
  }
  private recover(): void {
    if (!this.started || !this.paused) return;
    if (!recoverToRoad(this.world, this.car, this.player, this.recoverSolids(), this.mission, this.neighborhood, this.story)) {
      this.ui.recoveryStatus('No clear recovery space. Resume and move a blocking car, then try again.'); return;
    }
    this.framework.cancel(); this.saveMissions();
    // Phase 5 — a recovery ends a chase too: the heat floor, the
    // roadblock and any live race are cleared with the mission.
    this.wanted.clearHeatFloor(); this.roadblock.disarm(); this.race.cancel();
    this.people.clearBaraat(); this.baraatFollowing = false;
    this.interaction.cancel();this.stand(true);this.input.reset(); this.input.reverse = false; this.interaction.message = '';
    this.circuit=undefined;this.exitPhotoMode(true);
    this.camera.reset(); this.saveProgress(); this.paused = false;
    this.syncScreen(); this.updateViews(1); this.renderer.render(this.scene, this.camera.camera);
    this.ui.toast('Back on a clear road. Recovery is free; active jobs cancelled with no payout.');
  }
  /** Phase 1 — the T key / HUD button now jumps the running clock to the
   * next preset's anchor time (morning 10:00 → evening 17:30 → dusk 19:15
   * → night 22:00), instead of swapping a static preset. The clock keeps
   * advancing from there; the saved preset stays in sync. */
  private cycleTimeOfDay(): void {
    const next: TimeOfDayPreset = this.clock.jumpToNextPreset();
    this.settings.timeOfDay = next;
    this.settings.clockMinutes = this.clock.current;
    this.applySettings(); this.saveProgress(); this.refreshUI();
    this.ui.toast(`Time of day: ${TIME_OF_DAY[next].label} · ${this.clock.label}.`);
    this.renderer.render(this.scene, this.camera.camera);
  }
  private togglePhone(): void {
    if (!this.started || this.paused || this.modal || this.interaction.busy || this.handover>0) return;
    this.phoneState.togglePhone();
    this.phone = this.phoneState.open;
    if (this.phone) this.syncPhonePanel();
    this.syncScreen();
  }
  /** Fill the DelhiOS shell with live state when it opens (the sim is
   * paused while the phone is open, so the 10 Hz refresh can't do it). */
  private syncPhonePanel(): void {
    this.ui.setPhoneTab(this.phoneState.tab);
    this.ui.setWanted(this.wanted.level, this.wanted.status);
    this.ui.setPhoneMissions(this.missionLines());
    this.ui.setClockTime(this.clock.current);
    // Phase 3 — garage + taxi live in the phone too; both re-render on
    // open and after every garage/taxi action (the sim is paused here).
    this.ui.setGarage(this.garageView(), this.mission.cash);    this.ui.setTaxiCard(this.taxiCardText(), this.taxi.state, !this.jobBusy);
    // Phase 5 — street races live in the phone too; re-rendered on open
    // (the sim is paused here, like the garage and taxi cards).
    this.ui.setRaceCard(this.raceCardText(), this.race.state, !this.jobBusy);
  }
  private raceCardText(): string {
    const race = this.race;
    if (race.state === 'active' && race.race) return `${race.race.name} · checkpoint ${race.checkpointIndex + 1}/${race.race.checkpoints.length} · rival ${race.race.rivalTimeSeconds}s · ${Math.ceil(race.remaining)}s left.`;
    const next = race.next;
    const best = race.bestFor(next.id);
    return `${next.name} · starts at ${next.startLabel} · rival ${next.rivalTimeSeconds}s · win ₹${next.reward}${best !== undefined ? ` · your best ${Math.round(best)}s` : ''} · ${race.wins} win${race.wins === 1 ? '' : 's'} so far.`;
  }
  /** Phase 3 — one garage row per roster car, with its parked location. */
  private garageView(): (GarageCarView & { parked: string })[] {
    return this.garage.cars().map(c => {
      const car = this.fleetCar(c.id);
      const parked = car ? `${regionAt(car.position)} · ${Math.round(car.position.x)}, ${Math.round(car.position.z)}` : 'Motor pool';
      return { ...c, parked };
    });
  }
  private taxiCardText(): string {
    const taxi = this.taxi;
    if (taxi.state === 'pickup') return `Taxi · pick up at ${taxi.pickup.name} · ${Math.ceil(taxi.remaining)}s left · fare ₹${taxi.fare} · stop in the gold marker.`;
    if (taxi.state === 'dropoff') return `Taxi · passenger aboard → ${taxi.destination.name} · ₹${taxi.fare} + clean bonus ₹${taxi.cleanBonus} · ${Math.ceil(taxi.remaining)}s left.`;
    return `Taxi · next fare ${taxi.pickup.name} → ${taxi.destination.name} · about ₹${taxi.fare} · ${Math.ceil(taxi.routeMetres())} m · timer starts when you accept.`;
  }
  /** Missions tab: the real Delivery Boy chain first, then the older live
   * jobs. The "arrives in Phase 2" line is gone — the chain is here. */
  private missionLines(): string[] {
    const lines: string[] = [];
    const fw = this.framework;
    if (fw.activeDef) {
      lines.push(`▶ ${fw.activeDef.title} — ${fw.activeObjective?.title ?? ''} · ${Math.ceil(fw.activeRemaining)}s left`);
      lines.push(fw.activeDef.briefing);
    } else {
      const next = fw.nextOffered(DELIVERY_BOY_CHAIN);
      if (next) {
        lines.push(`${next.title} — ${next.giver} · ₹${next.baseReward} · ${Math.ceil(next.timeLimitSeconds / 60)} min · Accept below`);
        lines.push(next.briefing);
      } else if (fw.isChainComplete(DELIVERY_BOY_CHAIN)) {
        lines.push(`Delivery Boy chain complete — the ${FIRST_CAR_NAME} is yours! Find it in the Garage tab.`);
      }
      // Phase 4 — the next Act 2 mission in story order, its briefing,
      // the lock reason while Act 1 is unfinished, or the Act 2 done line.
      const nextAct2 = nextAct2Offered(fw);
      if (nextAct2) {
        lines.push(`${nextAct2.def.title} — ${nextAct2.def.giver} · ₹${nextAct2.def.baseReward} · ${Math.ceil(nextAct2.def.timeLimitSeconds / 60)} min · Accept below`);
        lines.push(nextAct2.def.briefing);
      } else if (ACT2_CHAINS.every(c => fw.isChainComplete(c))) {
        lines.push('Act 2 complete — you drove the baraat! Replay any Party, Beer Run or Shaadi mission for stars.');
      } else {
        const reason = act2LockReason(fw);
        if (reason) lines.push(reason);
      }
      // Phase 5 — the next Trouble mission in story order, its briefing,
      // the lock reason while Act 2 is unfinished, or the Act 3 done line.
      const nextTrouble = nextTroubleOffered(fw);
      if (nextTrouble) {
        lines.push(`${nextTrouble.def.title} — ${nextTrouble.def.giver} · ₹${nextTrouble.def.baseReward} · ${Math.ceil(nextTrouble.def.timeLimitSeconds / 60)} min · Accept below`);
        lines.push(nextTrouble.def.briefing);
      } else if (ACT3_CHAINS.every(c => fw.isChainComplete(c))) {
        lines.push('Act 3 complete — the last run is done, the city is yours! Replay any Trouble mission for stars.');
      } else {
        const reason = troubleLockReason(fw);
        if (reason) lines.push(reason);
      }
    }
    // Phase 5 — side quests, always visible: photos, chai stalls, today.
    lines.push(`Side quests — Photos ${this.photos.count}/${this.photos.total} · Chai stalls ${this.chai.count}/${this.chai.total} · ${this.dailies.describe()}`);
    if (this.taxi.active) {
      lines.push(this.taxiCardText());
    }
    for (const def of ALL_STORY_MISSION_DEFS) {
      const record = fw.recordOf(def.id);
      if (record?.status === 'completed') {
        lines.push(`${def.title} — ${'★'.repeat(record.stars)}${'☆'.repeat(3 - record.stars)} · best ${Math.round(record.bestTimeSeconds ?? 0)}s`);
      } else if (record?.status === 'failed') {
        lines.push(`${def.title} — failed · retry available`);
      }
    }
    if (this.story.active) lines.push(`${this.story.step.title} — ${Math.ceil(this.story.remaining)}s left`);
    else lines.push('Kabir’s Evening Run — available in City Stories below');
    if (this.mission.state === 'active') lines.push('Shivaji Stadium Courier Run — parcel in hand, deliver on foot');
    else if (this.mission.state === 'available') lines.push('Shivaji Stadium Courier Run — available in Hustle below');
    else lines.push('Shivaji Stadium Courier Run — delivered · ₹750 earned');
    if (this.neighborhood.active) lines.push('Neighbourhood job in progress — see the job card below');
    return lines;
  }
  /**
   * Phase 1 — impact offenses. Called once per step while the driven car
   * reports a hard jolt. A pedestrian within 1.2 m is a hit (+2); another
   * car within 3 m is a collision (+1); a wall scrape with nobody near
   * is not an offense. The WantedSystem's per-kind cooldowns stop one
   * crash stacking the level across consecutive steps.
   */
  private detectImpactOffense(): void {
    const pos = this.car.position;
    // Phase 6 (open-world perf): the old `[...people, ...populations]`
    // spread allocated a fresh array per impact step. Plain loops over
    // the same people, same vendor exclusion, same 1.2 m test.
    let hitPerson = false;
    for (const p of this.people.people) {
      if (p.state !== 'vendor' && distance(p.position, pos) < 1.2) { hitPerson = true; break; }
    }
    if (!hitPerson) {
      for (const pop of this.populations) {
        for (const p of pop.people) {
          if (p.state !== 'vendor' && distance(p.position, pos) < 1.2) { hitPerson = true; break; }
        }
        if (hitPerson) break;
      }
    }
    if (hitPerson) {
      const before = this.wanted.level;
      if (this.wanted.recordOffense('hitPedestrian') > before) this.ui.toast('You hit a pedestrian! The police are coming.');
      return;
    }
    const hitCar = this.otherCars().some(c => distance({ x: c.x, z: c.z }, pos) < 3);
    if (hitCar) this.wanted.recordOffense('hitCar');
  }
  private togglePause(): void {
    if (!this.started) return;
    if(this.photoMode){this.exitPhotoMode();return;}
    if(this.modal){this.closeShop();return;}
    if (this.phone) this.phone = false;
    else this.paused = !this.paused;
    this.syncScreen();
  }
  private interact(): void {
    if (!this.input.enabled) return;
    if(this.interaction.busy||this.handover>0)return;
    if(this.seated){if(!this.standing)this.stand();return;}
    if(!this.car.driving){
      const shop=shops.findIndex(s=>distance(s,this.player.position)<2.6);
      if(shop>=0){this.openShop(shop);return;}
      const clusterShop=CLUSTER_SHOPS.find(s=>distance(s.counter,this.player.position)<2.6);
      if(clusterShop){this.openClusterShop(clusterShop);return;}
      const boardCluster=CLUSTERS.find(c=>c.board&&distance(c.board,this.player.position)<2.2);
      if(boardCluster){this.startCircuit(boardCluster);return;}
      const photoCluster=CLUSTERS.find(c=>c.photo&&distance(c.photo,this.player.position)<2.2);
      if(photoCluster){this.enterPhotoMode(photoCluster);return;}
      const seat=this.nearbySeat();
      if(seat){this.seated=seat.id;this.seatReservations?.reserve(seat.id,'player');this.player.teleport(seat);this.player.yaw=seat.yaw;this.player.speed=0;this.playerView.overrideAnimation='sit_down';this.drinkTime=0;this.consumedAtSeat=false;this.refreshUI();return;}
    }
    this.selectNearbyCar();
    if (this.interaction.interact()) {
      this.input.reset(); this.input.reverse = false;
      if (this.car.driving) this.camera.enterVehicle();
    }
    this.refreshUI();
  }
  private tapCar(x: number, y: number): void {
    if (this.car.driving || !this.input.enabled) return;
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x - bounds.left) / bounds.width * 2 - 1, -(y - bounds.top) / bounds.height * 2 + 1), this.camera.camera);
    if (ray.intersectObject((this.selected<this.fleet.length?this.fleetViews[this.selected]:this.trafficViews[this.selected-this.fleet.length]).group, true).length) this.interact();
  }
  private refreshUI(): void {
    this.selectNearbyCar();
    const focus=this.car.driving?this.car.position:this.player.position;
    if(this.waypoint&&distance(focus,this.waypoint)<15){this.waypoint=undefined;vibrateTap();this.ui.toast('Waypoint reached.');}
    const target = this.waypoint??(this.framework.activeObjective?.target ?? (this.race.active && this.race.target ? this.race.target : (this.taxi.active ? this.taxi.target : (this.story.active ? this.story.step.target : this.mission.state==='active'?COURIER_TARGET:this.neighborhood.active?(this.neighborhood.activeTarget??MARKET):MARKET))));
    this.district.delivery.visible = distance(target,this.car.driving?this.car.position:this.player.position)>20 || this.jobBusy;
    this.district.delivery.position.set(target.x, 0, target.z);

    this.ui.update(this.player, this.car, this.interaction, this.mission, this.neighborhood, this.saveAvailable, this.story,this.contextPrompt(),this.interaction.busy||this.handover>0,this.waypoint,this.framework,this.taxi,this.race);
    this.ui.setClockTime(this.clock.current);
    this.ui.setWanted(this.wanted.level, this.wanted.status);
  }
  private updateViews(dt: number): void {
    if(this.handover>0)this.playerView.overrideAnimation='pay';else if(this.interaction.busy)this.playerView.overrideAnimation=this.interaction.animation;else if(!this.seated&&!this.modal)this.playerView.overrideAnimation=undefined;
    this.playerView.updatePlayer(this.player, dt);
    if(this.interaction.busy){const t=this.interaction.progress,door=this.interaction.door,seat=localToWorld({x:-0.35,z:-0.2},this.car.position,this.car.yaw),f=this.interaction.occupiedEntry?0:this.interaction.exiting?1-t:t;this.playerView.group.visible=true;this.playerView.group.position.set(door.x+(seat.x-door.x)*f,0.045*(1-f)+0.18*f,door.z+(seat.z-door.z)*f);this.playerView.group.rotation.y=this.car.yaw+(this.interaction.occupiedEntry?Math.PI/2:0);}
    const focus=this.car.driving ? this.car.position : this.player.position;
    // Phase 7 (QA): vehicle detail must follow the *effective* tier, not
    // the manual setting — applySettings() already applies AutoQuality's
    // step-down to pixel ratio / shadows / scenery, but updateViews read
    // resolvedQuality() directly, so a stepped-down tier still drew
    // detailed bodies out to the higher tier's distance. Same expression
    // as applySettings(); AutoQuality never persists, so nothing is saved.
    const quality = this.autoQualityTier ?? resolvedQuality(this.settings);
    this.fleetViews.forEach((view,i)=>{view.group.visible=distance(this.fleet[i].position,focus)<450;if(view.group.visible){view.update(this.fleet[i],dt);view.setDetail(distance(this.fleet[i].position,focus),quality);}});
    this.trafficViews.forEach((view,i)=>{view.group.visible=distance(this.traffic.cars[i].position,focus)<450;if(view.group.visible){view.update(this.traffic.cars[i],dt);view.setDetail(distance(this.traffic.cars[i].position,focus),quality);view.setPolice(this.traffic.isPolice(i));const side=this.traffic.indicatorSide(i);view.setIndicator(this.traffic.isPolice(i)?'hazard':side==='none'?'off':side);}});
    this.central.update(focus);this.showcase.update(focus);this.scenery.update(focus, dt);this.cast.update(dt, focus);this.life.update(dt, focus, this.cars);this.market.update(dt,focus);
    this.clusters.update(focus);
    // Nearest audible AI car, without the per-frame filter+sort allocation.
    let audible: VehicleController | undefined;
    if (this.car.driving) audible = this.car;
    else {
      let nearest = 90;
      for (const c of this.cars) {
        if (c.owner !== 'ai' || Math.abs(c.speed) <= 0.1) continue;
        const d = distance(c.position, focus);
        if (d < nearest) { nearest = d; audible = c; }
      }
    }
    this.audio.update(focus,this.camera.yaw,audible?.position??this.car.position,audible?.speed??0,!!audible,audible?.braking??false,audible?.steering??0);
    this.regional.update(this.car.driving ? this.car.position : this.player.position);
    this.effects.update(dt, this.car);
    if (this.selected !== this.headlightCar) {
      this.headlightCar = this.selected;
      const view = this.selected < this.fleetViews.length ? this.fleetViews[this.selected] : this.trafficViews[this.selected - this.fleetViews.length];
      if (view) this.headlights.attachTo(view.group); else this.headlights.detach();
    }
    this.landmarks.update(this.car.driving ? this.car.position : this.player.position);
    this.roadDetail.update(this.car.driving ? this.car.position : this.player.position);
    this.streetProps.update(this.car.driving ? this.car.position : this.player.position);
    this.buildingKit.update(this.car.driving ? this.car.position : this.player.position);
    this.district.update(this.car.driving ? this.car.position : this.player.position); this.camera.update(dt, this.player, this.car, this.world);
    // Phase 1 — VehicleView.update rewrites the tail-lamp material every
    // frame, so the night running-light floor is re-raised here, after it.
    // Scalar writes only; no-op by day (applyVehicleLamps only raises tails at night).
    applyVehicleLamps(this.vehicleLamps, this.district.lighting.headlightsOn);
  }
  private frame = (time: number): void => {
    const frameMs=time-this.lastTime;
    const dt = Math.min(0.1, frameMs / 1000); this.lastTime = time;
    this.frameId = requestAnimationFrame(this.frame);
    // Retain the scene under menus. No GPU work competes with phone scrolling.
    if (!this.started || this.paused || this.phone) return;
    if(this.photoMode){this.framePhoto();return;}
    if(this.modal){this.people.update(dt,this.world,this.cars,this.player.position,this.player.position,this.autoQualityTier ?? resolvedQuality(this.settings));this.populations.forEach(p=>p.update(dt,this.world,this.cars,this.player.position,this.player.position,this.autoQualityTier ?? resolvedQuality(this.settings)));this.updateViews(dt);this.renderer.render(this.scene,this.camera.camera);return;}
    this.metrics.add(frameMs);
    // Phase 1 — the clock runs while playing (never while paused, phoned
    // or in a menu: the loop returns early there). A preset-band change
    // re-applies lighting / headlights and persists the time.
    if (this.clock.advance(dt)) {
      this.settings.timeOfDay = this.clock.preset;
      this.settings.clockMinutes = this.clock.current;
      this.applySettings();
      this.saveProgress();
    }
    const step = 1 / 120;
    this.accumulator = Math.min(0.1, this.accumulator + dt);
    while (this.accumulator >= step) {
      this.handover=Math.max(0,this.handover-step);this.interaction.update(step);
      if (!this.car.driving && !this.seated && !this.interaction.busy && this.handover<=0) this.player.update(step, this.input.foot(), this.camera.yaw, this.world, this.car.collider, this.stepSolidsWithPeople());
      if(!this.interaction.busy)this.car.update(step, this.input.drive(), this.world, this.stepSolidsWithPeople());
      // Phase 1 — wanted offenses from impacts: only the driven car's hard
      // jolt counts, and only when a person or another car is actually
      // touching it (a wall scrape is not an offense).
      if (this.car.driving && this.car.impact) this.detectImpactOffense();
      this.traffic.update(step, this.world, this.trafficObstacles(), this.car.driving ? this.car.position : this.player.position);
      const focus=this.car.driving?this.car.position:this.player.position;

      if(this.seated&&this.standing>0){this.standing-=step;if(this.standing<=0){const exits=[{x:this.player.position.x,z:this.player.position.z+0.85},{x:this.player.position.x-1,z:this.player.position.z+0.6}];const standSolids=this.standScratch;standSolids.length=0;for(const c of this.cars)standSolids.push(c.collider);this.people.fillColliders(standSolids);const clear=exits.find(p=>this.world.isClear(p,0.32,0,1.8,standSolids));if(clear){this.stand(true);this.player.teleport(clear);}else{this.standing=0;this.playerView.overrideAnimation='sit';this.ui.toast('Someone is in front of the seat. Wait, then press F to stand.');}}}
      if(this.seated&&!this.standing){this.drinkTime+=step;if(this.drinkTime>=1&&!this.consumedAtSeat){this.consumedAtSeat=true;this.neighborhood.cash=this.mission.cash;const drink=this.neighborhood.drink();this.mission.cash=this.neighborhood.cash;this.playerView.overrideAnimation=drink?'sit_drink':'sit';if(drink)this.ui.toast(`Enjoying ${drink}. Press F to stand.`);}if(this.drinkTime>5)this.playerView.overrideAnimation='sit';}
      this.neighborhood.cash=this.mission.cash;
      this.rewardRetry-=step;
      if(this.rewardRetry<=0&&this.neighborhood.update(focus,this.car.driving,this.car.kmh)){this.mission.cash=this.neighborhood.cash;this.ui.toast(this.neighborhood.message);this.refreshUI();}if(this.rewardRetry<=0&&this.neighborhood.updateGoods(focus,this.car.driving,this.car.kmh)){this.mission.cash=this.neighborhood.cash;this.ui.toast(this.neighborhood.message);this.refreshUI();}if(this.rewardRetry<=0)this.rewardRetry=1;
      const storyEvent = this.story.update(step, this.car.driving ? this.car.position : this.player.position, this.car.driving, this.car.driving ? this.car.kmh : this.player.speed * 3.6);
      if (storyEvent === 'step') this.ui.toast(this.story.step.dialogue);
      if (storyEvent === 'failed') this.ui.toast('Time ran out. Retry Kabir’s Evening Run in DelhiOS.');
      if (storyEvent === 'completed') { this.mission.cash += this.story.reward; this.saveProgress(); this.ui.toast(`Kabir: Delivered. ₹${this.story.reward} added. Explore the connected NCR world.`); }

      // Phase 2 — the mission framework runs on the same step. The car
      // observation (speed/steering/acceleration/impact) is the CargoCare
      // sample too; the busted flag comes from the 10 Hz wanted block.
      const fwEvent = this.framework.update(step, {
        position: this.car.driving ? this.car.position : this.player.position,
        driving: this.car.driving,
        kmh: this.car.driving ? this.car.kmh : this.player.speed * 3.6,
        speed: this.car.driving ? this.car.speed : this.player.speed,
        steering: this.car.steering,
        acceleration: this.car.acceleration,
        impact: this.car.impact,
        busted: this.missionBusted,
      });
      this.missionBusted = false;
      if (fwEvent === 'objective') this.ui.toast(this.framework.activeObjective?.title ?? 'Objective complete');
      if (fwEvent === 'completed' || fwEvent === 'failed') this.applyMissionResult();

      // Phase 4 — Beer Run bottles: the same fresh impacts that drain
      // care break bottles (2 per hard impact, 1 per soft knock). The
      // run may already have failed on this step — then there is no
      // active mission and nothing to count.
      if (this.framework.activeDef?.chain === 'beer-run' && this.car.driving && this.car.impact) {
        const broke = this.beerCrates.recordImpact(Math.abs(this.car.speed) >= HARD_IMPACT_SPEED);
        if (broke > 0) this.ui.toast(`A bottle broke! ${this.beerCrates.intact}/12 left — drive it like glass.`);
      }

      // Phase 5 — street races run on the same step. Checkpoint splits
      // compare against the rival pace; the finish pays once, on the
      // `finished` event, and only for a win (a loss pays nothing).
      const raceEvent = this.race.update(step, focus, this.car.driving);
      if (raceEvent === 'checkpoint' && this.race.lastCheckpoint) {
        const cp = this.race.lastCheckpoint;
        this.ui.toast(`Checkpoint ${cp.index + 1}/${cp.total} — ${cp.aheadSeconds >= 0 ? `${cp.aheadSeconds}s ahead of` : `${-cp.aheadSeconds}s behind`} Vicky's pace.`);
      }
      if (raceEvent === 'finished' && this.race.lastResult) {
        const result = this.race.lastResult;
        if (result.won) {
          this.mission.cash = applyDelta(this.mission.cash, result.reward);
          const dailyReward = this.dailies.record('race-win');
          if (dailyReward > 0) this.mission.cash = applyDelta(this.mission.cash, dailyReward);
          this.saveProgress(); this.saveSide();
          this.ui.toast(`${result.name} — you beat Vicky's ${result.rivalTimeSeconds}s in ${Math.round(result.elapsedSeconds)}s! ₹${result.reward} added${dailyReward > 0 ? ` · daily challenge done (+₹${dailyReward})` : ''}${result.newBest ? ' · new best!' : ''}`);
        } else {
          this.saveSide();
          this.ui.toast(`${result.name} — ${Math.round(result.elapsedSeconds)}s, rival pace was ${result.rivalTimeSeconds}s. Run it again from DelhiOS.`);
        }
        this.refreshUI();
      }
      if (raceEvent === 'timeout') { this.ui.toast('Race over — the clock beat you. Run it again from DelhiOS.'); this.refreshUI(); }

      // Phase 3 — goods-run cargo care samples the same driven-car
      // observation as the framework (only while a goods run is live);
      // the care bonus rides into confirmGoods at handover.
      if (this.neighborhood.goods === 'delivery' && this.car.driving) {
        this.goodsCare.sample(step, { acceleration: this.car.acceleration, speed: this.car.speed, steering: this.car.steering, impact: this.car.impact });
      }
      // Phase 3 — taxi job loop. The fare pays exactly once, on the
      // `delivered` event; timeout pays nothing.
      const taxiEvent = this.taxi.update(step, this.car.driving ? this.car.position : this.player.position, this.car.driving, this.car.driving ? this.car.kmh : this.player.speed * 3.6, this.car.impact);
      if (taxiEvent === 'boarded') this.ui.toast(`Passenger aboard — ${this.taxi.destination.name} · ₹${this.taxi.fare} fare · ${Math.ceil(this.taxi.remaining)}s on the clock.`);
      if (taxiEvent === 'delivered') {
        this.mission.cash = applyDelta(this.mission.cash, this.taxi.lastReward);
        // Phase 5 — a taxi trip counts toward today's daily, if it is one.
        const dailyReward = this.dailies.record('taxi-trip');
        if (dailyReward > 0) this.mission.cash = applyDelta(this.mission.cash, dailyReward);
        this.saveProgress(); this.saveSide();
        this.ui.toast(`Fare paid · ₹${this.taxi.lastReward} (${this.taxi.lastRating}★ passenger) added to your Delhi Wallet.${dailyReward > 0 ? ` Daily challenge done (+₹${dailyReward}).` : ''}`);
        this.refreshUI();
      }
      if (taxiEvent === 'timeout') { this.ui.toast('The passenger gave up and walked away — no fare.'); this.refreshUI(); }

      if (this.mission.update(this.car.driving ? this.car.position : this.player.position, !this.car.driving)) {
        this.saveProgress(); this.ui.toast('Parcel delivered. ₹750 added to your Delhi Wallet.'); this.refreshUI();
      }
      this.accumulator -= step;
    }
    // Phase 4 — the baraat follows the car once it reaches the assembly
    // (latched: once engaged it stays engaged until the mission ends;
    // before that the dancers hold at their assembly slots and dance).
    const baraatDef = this.framework.activeDef?.id === 'sh-02-baraat'
      ? SHAADI_MISSIONS.find(d => d.id === 'sh-02-baraat')
      : undefined;
    if (!baraatDef) this.baraatFollowing = false;
    else if (!this.baraatFollowing) {
      const anchorFocus = this.car.driving ? this.car.position : this.player.position;
      if (distance(anchorFocus, baraatDef.objectives[0].target) < 120) this.baraatFollowing = true;
    }
    this.people.setBaraatAnchor(this.baraatFollowing ? (this.car.driving ? this.car.position : this.player.position) : null);
    this.people.update(dt,this.world,this.cars,this.car.driving?this.car.position:this.player.position,this.car.driving?undefined:this.player.position,this.autoQualityTier ?? resolvedQuality(this.settings));
    this.populations.forEach(p=>p.update(dt,this.world,this.cars,this.car.driving?this.car.position:this.player.position,this.car.driving?undefined:this.player.position,this.autoQualityTier ?? resolvedQuality(this.settings)));
    this.updateCircuit();
    this.updateViews(dt); this.renderer.render(this.scene, this.camera.camera);
    this.uiElapsed += dt;
    if (this.uiElapsed > 0.1) { this.uiElapsed = 0; this.refreshUI();
      // Phase 1 — 10 Hz is enough for all of this (nearestRoad is O(roads),
      // and none of it needs per-step precision): living traffic density
      // by district + clock hour, sustained speeding, wanted decay and
      // police assignment.
      const focus = this.car.driving ? this.car.position : this.player.position;
      const effectiveQuality = this.autoQualityTier ?? resolvedQuality(this.settings);
      this.traffic.setActiveLimit(trafficTargetCount({ quality: effectiveQuality, region: regionAt(focus), hour: Math.floor(this.clock.current / 60) }));
      if (this.car.driving) {
        const limit = nearestRoad(focus).speedKmh;
        if (this.car.kmh > limit + 20) {
          this.speedTimer += 0.1;
          if (this.speedTimer >= 2) { this.speedTimer = 0; this.wanted.recordOffense('speeding'); }
        } else this.speedTimer = 0;
      } else this.speedTimer = 0;
      const policeIdx = this.traffic.policeIndices();
      const nearestPursuer = policeIdx.length ? Math.min(...policeIdx.map(i => distance(this.traffic.cars[i].position, focus))) : Infinity;
      const outcome = this.wanted.update(0.1, { hidden: nearestPursuer > 60, speedKmh: this.car.driving ? this.car.kmh : this.player.speed * 3.6, nearestPursuerM: nearestPursuer });
      if (outcome === 'busted') { this.ui.toast('Busted! The police caught up — wanted level cleared.'); this.wanted.clearStatus(); this.missionBusted = true; }
      else if (outcome === 'escaped') { this.ui.toast('You lost them. Wanted level cleared.'); this.wanted.clearStatus(); }
      this.traffic.setPolice(this.wanted.pursuers, this.wanted.pursuers > 0 ? { ...focus } : null);
      // Phase 4 — baraat pace: over 12 km/h the dancers fall behind.
      // Throttled to one toast per 5 s so the warning never spams.
      if (this.framework.activeDef?.id === 'sh-02-baraat' && this.car.driving && baraatTooFast(this.car.kmh)) {
        this.baraatWarnTimer -= 0.1;
        if (this.baraatWarnTimer <= 0) { this.baraatWarnTimer = 5; this.ui.toast('Slow down — the baraat dances beside you, not behind you.'); }
      } else this.baraatWarnTimer = 0;
      // Phase 5 — Trouble roadblock (one-shot warning on the finale),
      // photo spots (a stop inside the radius collects) and chai stalls
      // (drive-by). All cheap distance checks at 10 Hz; nothing here
      // allocates in the step loop.
      if (this.roadblock.check(focus, this.wanted.level)) this.ui.toast('Roadblock on the DND — cut across to the back route by Crumb & Co., do not stop!');
      const spot = this.photos.check(focus, this.car.driving ? this.car.kmh : this.player.speed * 3.6);
      if (spot) {
        const dailyReward = this.dailies.record('photo');
        if (dailyReward > 0) { this.mission.cash = applyDelta(this.mission.cash, dailyReward); this.saveProgress(); }
        this.saveSide();
        this.ui.toast(`Photo collected — ${spot.name} (${this.photos.count}/${this.photos.total}). Frame the shot in photo mode.${dailyReward > 0 ? ` Daily challenge done (+₹${dailyReward}).` : ''}`);
        this.refreshUI();
      }
      const stall = this.chai.check(focus, this.car.driving);
      if (stall) {
        if (stall.milestoneReward > 0) { this.mission.cash = applyDelta(this.mission.cash, stall.milestoneReward); this.saveProgress(); }
        const dailyReward = this.dailies.record('chai');
        if (dailyReward > 0) { this.mission.cash = applyDelta(this.mission.cash, dailyReward); this.saveProgress(); }
        this.saveSide();
        this.ui.toast(`Chai stall ${stall.count}/${this.chai.total}${stall.milestoneReward > 0 ? ` — milestone! +₹${stall.milestoneReward}.` : '.'}${dailyReward > 0 ? ` Daily challenge done (+₹${dailyReward}).` : ''}`);
        this.refreshUI();
      }
      const frames=this.metrics.percentiles,info=this.renderer.info;
      this.ui.renderStats(`Frame ms p50 ${frames.p50.toFixed(1)} / p95 ${frames.p95.toFixed(1)} · ${info.render.calls} draws · ${info.render.triangles} triangles · ${info.memory.geometries} geometries / ${info.memory.textures} textures`);
      const ceiling = resolvedQuality(this.settings), current = this.autoQualityTier ?? ceiling;
      const action = this.autoQuality.evaluate(frames.p95, current, ceiling, time);
      if (action === 'step-down' || action === 'step-up') { const index = TIER_ORDER.indexOf(current); this.autoQualityTier = TIER_ORDER[index + (action === 'step-down' ? -1 : 1)]; this.applySettings(); } }
  };
  /** Step-loop scratch: the 120 Hz loop rebuilds these arrays in place
   * every step and never retains them past the call that asked for them.
   * The old code spread fresh arrays (plus filter/map and a fresh Solid
   * per car per read) two to three times per step. */
  private stepSolids: Solid[] = [];
  private stepObstacles: Solid[] = [];
  private pedestrianSolid: Solid = { x: 0, z: 0, width: 0.8, depth: 0.8, height: 1.8, yaw: 0 };
  /** Interaction-door clearance set (other cars + all pedestrians).
   * The InteractionSystem supplier runs on every interact and on every
   * step of the 1.1 s entry/exit transition; the old supplier spread
   * three fresh arrays per call. Same set, rebuilt in place. */
  private interactionScratch: Solid[] = [];
  private interactionSolids(): Solid[] {
    const out = this.interactionScratch; out.length = 0;
    const others = this.otherCars();
    for (const s of others) out.push(s);
    this.people.fillColliders(out);
    for (const p of this.populations) p.fillColliders(out);
    return out;
  }
  /** Recovery clearance set (other cars + Market Lane pedestrians only —
   * exactly the set recoverToRoad took before; populations / cast /
   * animals are NOT added, so recovery behaves identically). */
  private recoverScratch: Solid[] = [];
  private recoverSolids(): Solid[] {
    const out = this.recoverScratch; out.length = 0;
    const others = this.otherCars();
    for (const s of others) out.push(s);
    this.people.fillColliders(out);
    return out;
  }
  /** Stand-up clearance set (all cars + Market Lane pedestrians), for
   * the seated-standing check in the step loop. */
  private standScratch: Solid[] = [];
  private otherCars(): Solid[] {
    // Shared scratch: every caller spreads or consumes it immediately
    // (interact / recover / the step loop); nothing holds it across a step.
    const out = this.stepSolids; out.length = 0;
    for (const c of this.cars) if (c !== this.car) out.push(c.collider);
    return out;
  }
  /** Other cars + Market Lane pedestrians + story cast + ambient animals,
   * for player/car collision. Cast/animal colliders are cached arrays. */
  private stepSolidsWithPeople(): Solid[] {
    const out = this.otherCars();
    this.people.fillColliders(out);
    for (const s of this.castColliders) out.push(s);
    for (const s of this.lifeColliders) out.push(s);
    return out;
  }
  /** Fleet (including the driven car) + pedestrians + cast + animals + the
   * on-foot player solid when not driving, for traffic's obstacle set. */
  private trafficObstacles(): Solid[] {
    const out = this.stepObstacles; out.length = 0;
    for (const c of this.fleet) out.push(c.collider);
    this.people.fillColliders(out);
    for (const s of this.castColliders) out.push(s);
    for (const s of this.lifeColliders) out.push(s);
    if (!this.car.driving) { this.pedestrianSolid.x = this.player.position.x; this.pedestrianSolid.z = this.player.position.z; out.push(this.pedestrianSolid); }
    return out;
  }
  private selectNearbyCar(): void {
    if (this.car.driving || this.interaction.busy || this.seated) return;
    // Phase 3 — your garage ride wins when it is close: pressing F then
    // enters your own car, not the nearest stranger's. Far away, the
    // nearest car still wins (use “Route to my ride” in the Garage tab).
    const ride = this.garage ? this.fleetCar(this.garage.selectedId) : undefined;
    if (ride && this.garage.isOwned(this.garage.selectedId) && distance(this.player.position, ride.position) < 25) {
      const index = this.cars.indexOf(ride);
      if (index >= 0) { this.selected = index; this.interaction.car = this.car; return; }
    }
    let best = this.selected, nearest = Infinity;
    this.cars.forEach((car, i) => {
      this.interaction.car = car;
      const d = distance(this.player.position, this.interaction.door);
      if (d < nearest) { nearest = d; best = i; }
    });
    this.selected = best; this.interaction.car = this.car;
  }
  private saveMissions(): void {
    if (!this.saveWritable) return;
    try { saveMissionSave(localStorage, this.framework.toSave()); } catch { /* missions keep the last good save */ }
  }
  /** Phase 5 — persist the side-activity saves (own versioned keys). */
  private saveSide(): void {
    if (!this.saveWritable) return;
    try { saveRacesSave(localStorage, this.race.toSave()); } catch { /* side saves keep the last good state */ }
    try { savePhotosSave(localStorage, this.photos.toSave()); } catch { /* side saves keep the last good state */ }
    try { saveChaiSave(localStorage, this.chai.toSave()); } catch { /* side saves keep the last good state */ }
    try { saveDailiesSave(localStorage, this.dailies.toSave()); } catch { /* side saves keep the last good state */ }
  }
  /**
   * Phase 2 — apply a mission result exactly once. Completion pays into
   * the Delhi Wallet (the existing `cash` field — no second currency),
   * records the local-best care for the finish card, and flags the
   * first-car unlock on chain completion. Failure pays nothing.
   */
  private applyMissionResult(): void {
    const result: MissionResult | null = this.framework.lastResult;
    if (!result) return;
    const chain = storyMissionChain(result.missionId);
    if (result.completed) {
      this.mission.cash += result.payout;
      try { recordBest(localStorage, result.missionId, result.care, result.careTitle); } catch { /* bests are a bonus */ }
      const record = this.framework.recordOf(result.missionId);
      this.lastFinish = {
        jobId: result.missionId, jobName: result.title,
        routeLabel: `${result.giver} · ${storyChainLabel(chain ?? '')}`,
        extra: false, extraLabel: '',
        condition: result.care, title: result.careTitle, explanation: result.explanation,
        base: result.baseReward, extraReward: 0, care: result.careBonus, total: result.payout,
        replay: (record?.bestTimeSeconds ?? result.elapsedSeconds) < result.elapsedSeconds,
      };
      if (result.chainComplete && chain === DELIVERY_BOY_CHAIN && !this.framework.firstCarUnlocked) {
        this.framework.firstCarUnlocked = true;
        // Phase 3 — the Baaz stops being a dead flag: the garage hands
        // over the keys free, right now, and it can be driven/upgraded.
        this.garage.unlockBaaz();
        this.applyGarageTuning();
        this.ui.toast(`Chain complete — the ${FIRST_CAR_NAME} is yours! Find it in the Garage tab.`);
      }
      // Phase 4 — Act 2 chain completion pays its one-time bonus into
      // the same wallet (the framework fires the result exactly once,
      // so the bonus can never pay twice). Phase 5 — the same rule
      // pays the Trouble bonus (₹3,500) on the Act 3 finale.
      if (result.chainComplete && chain && chain !== DELIVERY_BOY_CHAIN) {
        const bonus = ACT2_CHAIN_BONUS[chain] ?? TROUBLE_CHAIN_BONUS[chain] ?? 0;
        if (bonus > 0) {
          this.mission.cash = applyDelta(this.mission.cash, bonus);
          this.ui.toast(ACT2_CHAIN_COMPLETE_MESSAGE[chain] ?? TROUBLE_CHAIN_COMPLETE_MESSAGE[chain] ?? `Chain complete — bonus ₹${bonus}.`);
        }
      }
      // Phase 5 — a clean finish (care 85+) counts toward today's daily.
      if (result.completed && result.care >= CARE_STAR_THRESHOLD) {
        const dailyReward = this.dailies.record('clean-delivery');
        if (dailyReward > 0) {
          this.mission.cash = applyDelta(this.mission.cash, dailyReward);
          this.ui.toast(`Daily challenge done — clean deliveries +₹${dailyReward}.`);
        }
      }
      // Phase 3 — the fragile-cake run IS the Surprise: the Halwai
      // counter answers the handover with the payoff dialogue, using the
      // mission's real care score (the care bonus already paid above).
      if (result.completed && result.missionId === 'db-05-fragile-cake') {
        const lines = payoffLines({ jobId: 'cake-order', extra: false, condition: result.care });
        if (lines.length) this.ui.toast(lines[0].text);
      }
      // Phase 4 — the Beer Run reports its bottles with the result.
      if (result.completed && chain === 'beer-run') {
        this.ui.toast(`Crates delivered — ${this.beerCrates.intact}/12 bottles intact.`);
      }
    }
    // Phase 5 — the heat floor and the roadblock never survive the
    // Trouble mission that set them, completed or failed.
    if (chain === 'trouble') {
      this.wanted.clearHeatFloor();
      this.roadblock.disarm();
    }
    // Phase 4 — the baraat crowd leaves with the mission, completed or failed.
    if (result.missionId === 'sh-02-baraat') {
      this.people.clearBaraat();
      this.baraatFollowing = false;
    }
    this.saveSide();
    this.saveMissions(); this.saveProgress();
    this.ui.showMissionResult(result);
    this.refreshUI();
  }
  private saveProgress(): void {
    if (!this.saveWritable) { this.saveAvailable = false; return; }
    try {
      this.saveAvailable = writeProgress(localStorage, { version: 3, cash: this.mission.cash, neighborhood:this.neighborhood.data, courierCompleted: this.mission.state === 'completed', settings: this.settings, ...(this.garage ? { garage: this.garage.toSave() } : {}) });
    } catch { this.saveAvailable = false; }
  }
  private commitNeighborhood(next:WalletSnapshot):boolean {
    if(!this.saveWritable)return false;
    try{this.saveAvailable=writeProgress(localStorage,{version:3,cash:next.cash,neighborhood:next.neighborhood,courierCompleted:this.mission.state==='completed',settings:this.settings, ...(this.garage ? { garage: this.garage.toSave() } : {})});}catch{this.saveAvailable=false;}
    return this.saveAvailable;
  }
  /** Phase 3 — apply garage tuning to the fleet controllers (engine /
   * handling upgrades change acceleration + top speed, nothing else).
   * The civilian duplicate (fleet[3]) keeps stock tuning. */
  private applyGarageTuning(): void {
    if (!this.garage) return;
    for (let i = 0; i < 3 && i < this.fleet.length; i++) {
      const spec = VEHICLE_SPECS[i];
      const eff = this.garage.effectiveSpec(spec.id);
      this.fleet[i].retune(eff.acceleration, eff.maxSpeed);
    }
  }
  /** Fleet controller for a roster car id (fleet[0..2] follow
   * VEHICLE_SPECS order); undefined for unknown ids. */
  private fleetCar(id: string): VehicleController | undefined {
    const index = VEHICLE_SPECS.findIndex(s => s.id === id);
    return index >= 0 ? this.fleet[index] : undefined;
  }
  /** Phase 4 — spawn the baraat crowd for sh-02 at the procession
   * assembly (the route start, CP east arcade). The quality tier caps
   * the crowd (12 / 18 / 24); the anchor latch in the frame loop drives
   * the follow. */
  private spawnBaraat(): void {
    const def = SHAADI_MISSIONS.find(d => d.id === 'sh-02-baraat');
    if (!def) return;
    const route = roadRoute(def.objectives[0].target, def.objectives[def.objectives.length - 1].target);
    const assembly = route.length ? route[0] : def.objectives[0].target;
    this.baraatFollowing = false;
    this.people.spawnBaraat(planBaraatCrowd(assembly, this.autoQualityTier ?? resolvedQuality(this.settings)));
  }
  private contextPrompt():string|undefined {
    if(this.handover>0)return 'Collecting your cup…';
    if(this.interaction.busy)return undefined;
    if(this.seated)return this.standing?'Standing up…':'Press F · Stand up';
    if(this.car.driving)return undefined;
    if(this.circuit?.saveFailed)return 'Park visit not saved · Press F at the board to retry';
    if(this.circuit)return `Park circuit · ${this.circuit.next}/${this.circuit.cluster.circuit?.length??0} stops · Return to the board`;
    const clusterShop=CLUSTER_SHOPS.find(s=>distance(s.counter,this.player.position)<2.6);if(clusterShop)return `Press F · Visit ${shopLabel(clusterShop)}`;
    const boardCluster=CLUSTERS.find(c=>c.board&&distance(c.board,this.player.position)<2.2);if(boardCluster)return 'Press F · Start park circuit';
    const photoCluster=CLUSTERS.find(c=>c.photo&&distance(c.photo,this.player.position)<2.2);if(photoCluster)return 'Press F · Photo stop';
    const shop=shops.find(s=>distance(s,this.player.position)<2.6);if(shop)return `Press F · Visit ${shop.name}`;
    if(this.nearbySeat())return 'Press F · Sit and enjoy a drink';
    return undefined;
  }
  private nearbySeat(){
    if(!this.player.grounded||this.player.y>=0.15)return undefined;
    // Phase 6 (open-world perf): the old `[...people, ...populations]`
    // spread allocated a fresh array on every refreshUI (10 Hz) and every
    // F press. Plain loops over the same people, same 0.75 m test.
    const clear=(s:{id:string;x:number;z:number;yaw:number})=>{
      if(this.people.reservations.owner(s.id)||this.populations.some(p=>p.reservations.owner(s.id)))return false;
      for(const p of this.people.people)if(distance(p.position,s)<0.75)return false;
      for(const pop of this.populations)for(const p of pop.people)if(distance(p.position,s)<0.75)return false;
      return this.cars.every(c=>distance(c.position,s)>Math.hypot(c.width,c.length)/2+0.5);
    };
    const market=seats.find(s=>distance(s,this.player.position)<1.7&&clear(s));
    if(market){this.seatReservations=this.people.reservations;return market;}
    for(const pop of this.populations){const seat=pop.seats.find(s=>distance(s,this.player.position)<1.7&&clear(s));if(seat){this.seatReservations=pop.reservations;return seat;}}
    return undefined;
  }
  private stand(force=false):void {if(!this.seated)return;if(!force){this.standing=1;this.playerView.overrideAnimation='stand';return;}this.standing=0;this.seatReservations?.release('player');this.seatReservations=undefined;this.seated=undefined;this.drinkTime=0;this.playerView.overrideAnimation=undefined;this.player.speed=0;}
  private openShop(index:number):void {
    this.shopIndex=index;this.modal=true;this.player.speed=0;this.player.yaw=Math.PI;this.playerView.overrideAnimation='talk';
    const shop=shops[index];this.ui.shop(shop.name,index===1?'Asha: The new cold store is at the west end. Nimbu Corner needs a fruit crate delivered. Speak to them; they pay in game currency.':'Welcome, neighbor. Drinks are optional. Pay only with fictional Delhi Wallet currency. Nothing here connects to a real bank.',index!==1,false,index===2&&!this.jobBusy&&this.neighborhood.job==='available');this.syncScreen();this.updateViews(0.2);this.renderer.render(this.scene,this.camera.camera);
  }
  private orderDrink():void {
    const shop=shops[this.shopIndex];if(!('item' in shop)||this.payment!==undefined)return;
    this.neighborhood.cash=this.mission.cash;this.payment=this.neighborhood.order(shop.item);if(this.payment===undefined)return;
    this.playerView.overrideAnimation='pay';this.ui.shop('Delhi Wallet · Fictional UPI',`${shop.item.toUpperCase()} · ₹${shop.price}. Confirm to pay and receive one cup. This uses game currency only. Cancel leaves your balance unchanged.`,false,true,false);this.updateViews(0.2);this.renderer.render(this.scene,this.camera.camera);
  }
  private pay():void {if(this.payment===undefined)return;const id=this.payment;this.payment=undefined;const paid=this.neighborhood.pay(id);this.mission.cash=this.neighborhood.cash;const clusterShop=this.clusterShop;this.closeShop();if(paid){this.handover=1.2;vibrateTap();if(clusterShop){const ci=CLUSTERS.findIndex(c=>c.id===clusterShop.cluster);const shopIndex=CLUSTERS[ci]?.shops.findIndex(s=>s.id===clusterShop.id)??-1;if(shopIndex>=0)this.populations[ci]?.serve(shopIndex);}else this.people.serve(this.shopIndex);}this.ui.toast(this.neighborhood.message);}
  private closeShop():void {this.neighborhood.cancel();this.payment=undefined;this.modal=false;this.clusterShop=undefined;this.playerView.overrideAnimation=undefined;this.ui.closeShop();this.syncScreen();this.updateViews(0.02);this.renderer.render(this.scene,this.camera.camera);}
  private openClusterShop(shop:ClusterShop):void {
    this.clusterShop=shop;
    this.modal=true;this.player.speed=0;this.player.yaw=shop.frontYaw;this.playerView.overrideAnimation='talk';
    const job=shop.goodsJob?goodsJobById(shop.goodsJob):undefined;
    const jobAvailable=job&&!this.neighborhood.data.goodsDone.includes(job.id)&&!this.neighborhood.goodsActive&&!this.jobBusy;
    // Phase 5 — a finished goods job offers a ₹0 practice replay here.
    const jobReplayable=job&&this.neighborhood.data.goodsDone.includes(job.id)&&!this.neighborhood.goodsActive&&!this.jobBusy;
    const copy=`${shop.blurb}${job?` ${job.brief}`:''}${!shop.item&&!job?' Browse the collection; no purchase is needed here.':''}`;
    this.ui.shop(`${shopLabel(shop)} · ${shop.hindi}`,copy,!!shop.item,false,!!jobAvailable,!!job?`${job.name} · ₹${job.reward}`:undefined,!!jobReplayable);
    this.syncScreen();this.updateViews(0.2);this.renderer.render(this.scene,this.camera.camera);
  }
  private orderClusterItem():void {
    const shop=this.clusterShop;if(!shop?.item||this.payment!==undefined)return;
    this.neighborhood.cash=this.mission.cash;this.payment=this.neighborhood.order(shop.item,shop.price);if(this.payment===undefined)return;
    this.playerView.overrideAnimation='pay';this.ui.shop('Delhi Wallet · Fictional UPI',`${shop.item.toUpperCase()} · ₹${shop.price}. Confirm to pay and receive one item. This uses game currency only. Cancel leaves your balance unchanged.`,false,true,false);this.updateViews(0.2);this.renderer.render(this.scene,this.camera.camera);
  }
  private startCircuit(cluster:Cluster):void {
    if(!cluster.circuit||!cluster.board)return;
    if(this.circuit?.saveFailed){this.finishCircuit();return;}
    if(this.circuit){this.ui.toast(`Park circuit · ${this.circuit.next}/${cluster.circuit.length} stops · Return to the board.`);return;}
    this.circuit={cluster,next:0};
    this.ui.toast(this.neighborhood.data.parkCircuit?'Park circuit — walk it again for the views. Already recorded.':'Park circuit started — walk the loop, pass 4 stops, return to the board. No timer.');
    this.refreshUI();
  }
  private updateCircuit():void {
    if(!this.circuit||this.circuit.saveFailed||this.car.driving||this.seated)return;
    const {cluster}=this.circuit,board=cluster.board,points=cluster.circuit;if(!board||!points)return;
    if(this.circuit.next<points.length){
      if(distance(this.player.position,points[this.circuit.next])<3){this.circuit.next++;this.ui.toast(`Park circuit · ${this.circuit.next}/${points.length} stops`);this.refreshUI();}
    }else if(distance(this.player.position,board)<3){
      this.finishCircuit();
    }
  }
  private finishCircuit():void {
    const result=this.neighborhood.completeParkCircuit();
    if(result==='save-failed'){if(this.circuit)this.circuit.saveFailed=true;}
    else this.circuit=undefined;
    this.ui.toast(this.neighborhood.message);this.refreshUI();
  }
  private enterPhotoMode(cluster:Cluster):void {
    if(!cluster.photo)return;
    this.photoMode=true;this.photoPose={position:new THREE.Vector3(cluster.photo.x-Math.sin(cluster.photoYaw??0)*3.5,1.7,cluster.photo.z-Math.cos(cluster.photoYaw??0)*3.5),lookAt:new THREE.Vector3(cluster.photo.x+Math.sin(cluster.photoYaw??0)*12,0.8,cluster.photo.z+Math.cos(cluster.photoYaw??0)*12)};
    this.ui.setPhotoMode(true,cluster.name);this.syncScreen();
  }
  private exitPhotoMode(silent=false):void {
    if(!this.photoMode)return;
    this.photoMode=false;this.photoPose=undefined;this.ui.setPhotoMode(false);
    if(!silent){this.neighborhood.markPhoto();this.ui.toast(this.neighborhood.message);}
    this.camera.reset();this.syncScreen();this.updateViews(0.02);this.renderer.render(this.scene,this.camera.camera);
  }
  private framePhoto():void {
    if(!this.photoPose)return;
    this.camera.camera.position.copy(this.photoPose.position);this.camera.camera.lookAt(this.photoPose.lookAt);
    this.renderer.render(this.scene,this.camera.camera);
  }
  private resize = (): void => {
    const width = this.root.clientWidth, height = this.root.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height); this.camera.resize(width, height);
    this.renderer.render(this.scene, this.camera.camera);
  };
  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.headlights.dispose(); this.effects.dispose(); this.postGrade.dispose();
    this.audio.dispose();this.people.dispose();this.cast.dispose();this.life.dispose();this.populations.forEach(p=>p.dispose());this.playerView.dispose();this.fleetViews.forEach(v=>v.dispose());this.trafficViews.forEach(v=>v.dispose());this.interaction.cancel();cancelAnimationFrame(this.frameId); this.abort.abort(); this.input.dispose(); this.ui.dispose();
    const skeletons=new Set<THREE.Skeleton>();
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
    this.scene.traverse(object => {
      if(object instanceof THREE.SkinnedMesh)skeletons.add(object.skeleton);
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
      }
      if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          materials.add(material);
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
        }
      }
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    skeletons.forEach(s=>s.dispose());geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
    this.district.lighting.dispose(); this.scene.environment = null;
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.root.replaceChildren();
  }
}
