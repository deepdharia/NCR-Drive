import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRupees, applyDelta, taxiFare, taxiTip, TAXI_CLEAN_BONUS } from '../src/systems/Economy';
import { Garage, freshGarageSave, loadGarageSave, MAX_UPGRADE_TIER } from '../src/systems/Garage';
import { TaxiJob, TAXI_STOPS, TAXI_PICKUP_SECONDS } from '../src/systems/TaxiJob';
import { VehicleController } from '../src/vehicle/VehicleController';
import { VEHICLE_SPECS } from '../src/vehicle/VehicleSpec';
import { Neighborhood, freshNeighborhood } from '../src/systems/Neighborhood';
import { GOODS_JOBS } from '../src/world/ClusterData';
import { loadProgress, writeProgress, PROGRESS_KEY } from '../src/systems/ProgressStore';

function memoryStorage(): { values: Map<string, string>; getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const values = new Map<string, string>();
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
}

/** Hold stopped at a point until the 2 s dwell lands. */
function dwellTaxi(taxi: TaxiJob, point: { x: number; z: number }, seconds = 2.5): string | null {
  let event: string | null = null;
  for (let t = 0; t < seconds; t += 0.5) event = taxi.update(0.5, point, true, 0) ?? event;
  return event;
}

// ── Economy ──────────────────────────────────────────────────────────────

test('economy: rupees format, clamped deltas, fare and tip math', () => {
  assert.equal(formatRupees(15000), '₹15,000');
  assert.equal(formatRupees(0), '₹0');
  assert.equal(applyDelta(100, 50), 150);
  assert.equal(applyDelta(100, -150), 0, 'a wallet never goes negative');
  assert.equal(applyDelta(100, -100), 0);
  assert.equal(applyDelta(Number.NaN, 5), 0);
  assert.equal(applyDelta(100, Number.NaN), 100, 'a bad delta leaves the balance alone');
  assert.equal(taxiFare(0), 60, 'flag-fall even for a zero-metre route');
  assert.equal(taxiFare(4200), 564, '₹60 + 4200 m × ₹0.12');
  assert.equal(taxiFare(-5), 60);
  assert.equal(taxiFare(Number.NaN), 60);
  assert.equal(taxiTip(500, 5), 50, '5 stars tip 10%');
  assert.equal(taxiTip(500, 4), 25, '4 stars tip 5%');
  assert.equal(taxiTip(500, 3), 0, '3 stars or fewer tip nothing');
  assert.equal(taxiTip(500, 1), 0);
  assert.equal(TAXI_CLEAN_BONUS, 50);
});

// ── Garage ───────────────────────────────────────────────────────────────

test('garage: starter car owned, Raahi buyable, Baaz locked until the chain', () => {
  const g = new Garage();
  assert.deepEqual(g.ownedIds, ['parvaaz']);
  assert.equal(g.selectedId, 'parvaaz');
  assert.equal(g.isLocked('baaz'), true);
  assert.equal(g.isLocked('raahi'), false);
  assert.equal(g.priceOf('raahi'), 22000);
  assert.equal(g.select('raahi'), false, 'cannot select a car you do not own');
  assert.equal(g.select('baaz'), false);
});

test('garage: buy refuses insufficient funds without spending, then pays exactly once', () => {
  const g = new Garage();
  const refused = g.buy('raahi', 15000);
  assert.equal(refused.success, false);
  assert.equal((refused as { reason: string }).reason, 'insufficient-funds');
  assert.deepEqual(g.ownedIds, ['parvaaz'], 'refusal changes nothing');
  const bought = g.buy('raahi', 22000);
  assert.equal(bought.success, true);
  assert.equal((bought as { success: true; cash: number }).cash, 0, 'exact price, exact deduction');
  assert.deepEqual(g.ownedIds, ['parvaaz', 'raahi']);
  assert.equal(g.selectedId, 'raahi', 'buying a car makes it your ride');
  const again = g.buy('raahi', 999999);
  assert.equal(again.success, false);
  assert.equal((again as { reason: string }).reason, 'already-owned');
  assert.equal(g.buy('baaz', 999999).success, false, 'Baaz is never for sale, at any price');
  assert.equal((g.buy('baaz', 999999) as { reason: string }).reason, 'locked');
  assert.equal(g.buy('nope', 100).success, false);
});

test('garage: chain unlock hands over the Baaz free and exactly once', () => {
  const g = new Garage();
  g.unlockBaaz();
  assert.equal(g.isLocked('baaz'), false);
  assert.ok(g.isOwned('baaz'));
  assert.equal(g.priceOf('baaz'), 85000, 'list price stays for display; the unlock pays ₹0');
  g.unlockBaaz();
  assert.equal(g.ownedIds.filter(id => id === 'baaz').length, 1, 'no duplicate Baaz');
  assert.equal(g.select('baaz'), true);
  // A save that already earned the unlock in Phase 2 grants it on load.
  const loaded = new Garage(freshGarageSave(), true);
  assert.ok(loaded.isOwned('baaz'));
});

test('garage: upgrades cost cash, cap at tier 3, and change real performance', () => {
  const g = new Garage();
  assert.equal(g.upgrade('raahi', 'engine', 100000).success, false, 'upgrade needs ownership first');
  assert.equal((g.upgrade('raahi', 'engine', 100000) as { reason: string }).reason, 'not-owned');
  g.buy('raahi', 22000);
  const poor = g.upgrade('raahi', 'engine', 3999);
  assert.equal(poor.success, false);
  assert.equal((poor as { reason: string }).reason, 'insufficient-funds');
  assert.equal(g.tierOf('raahi', 'engine'), 0, 'refusal buys no tier');
  const one = g.upgrade('raahi', 'engine', 4000);
  assert.equal(one.success, true);
  assert.equal((one as { success: true; cash: number }).cash, 0);
  assert.equal(g.tierOf('raahi', 'engine'), 1);
  const eff = g.effectiveSpec('raahi');
  // Raahi base: accel 4.1, top 40 m/s. Engine tier 1: +10% accel, +6% top.
  assert.ok(Math.abs(eff.acceleration - 4.51) < 1e-9);
  assert.ok(Math.abs(eff.maxSpeed - 42.4) < 1e-9);
  assert.equal(g.upgradePrice('raahi', 'engine'), 9000);
  g.upgrade('raahi', 'engine', 9000);
  g.upgrade('raahi', 'engine', 16000);
  assert.equal(g.tierOf('raahi', 'engine'), MAX_UPGRADE_TIER);
  assert.equal(g.upgradePrice('raahi', 'engine'), null);
  const maxed = g.upgrade('raahi', 'engine', 999999);
  assert.equal(maxed.success, false);
  assert.equal((maxed as { reason: string }).reason, 'maxed');
  // Handling stacks on top: tier 1 adds +5% accel, +2% top.
  const before = g.effectiveSpec('raahi');
  g.upgrade('raahi', 'handling', 3000);
  const after = g.effectiveSpec('raahi');
  assert.ok(after.acceleration > before.acceleration && after.maxSpeed > before.maxSpeed);
  assert.equal(g.cars().find(c => c.id === 'raahi')?.topSpeedKmh, Math.round(after.maxSpeed * 3.6));
});

test('garage: tolerant load drops unknown cars, clamps tiers, keeps the starter', () => {
  assert.deepEqual(loadGarageSave(null), freshGarageSave());
  assert.deepEqual(loadGarageSave('garbage'), freshGarageSave());
  const loaded = loadGarageSave({ version: 1, owned: ['raahi', 'nope'], selectedId: 'nope', upgrades: { raahi: { engine: 9, handling: -1 }, nope: { engine: 3, handling: 3 } }, baazUnlocked: false });
  assert.deepEqual(loaded.owned, ['parvaaz', 'raahi']);
  assert.equal(loaded.selectedId, 'parvaaz', 'unowned selection falls back to the starter');
  assert.deepEqual(loaded.upgrades, { raahi: { engine: 3, handling: 0 } });
  const unlocked = loadGarageSave({ version: 1, owned: ['parvaaz'], selectedId: 'parvaaz', upgrades: {}, baazUnlocked: true });
  assert.ok(unlocked.owned.includes('baaz'), 'unlocked flag re-grants the Baaz on load');
  const g = new Garage(loaded);
  assert.deepEqual(g.toSave(), loaded, 'save round-trips');
});

// ── Vehicle tuning ───────────────────────────────────────────────────────

test('garage tuning: retune changes the driven car, reset restores stock, bad values ignored', () => {
  const car = new VehicleController(VEHICLE_SPECS[0]); // Parvaaz: 4.8 m/s², 38 m/s
  assert.equal(car.effectiveAcceleration, 4.8);
  assert.equal(car.effectiveTopSpeed, 38);
  car.retune(6, 44);
  assert.equal(car.effectiveAcceleration, 6);
  assert.equal(car.effectiveTopSpeed, 44);
  car.retune(Number.NaN, -1);
  assert.equal(car.effectiveAcceleration, 6, 'bad retune values are ignored');
  assert.equal(car.effectiveTopSpeed, 44);
  car.resetTuning();
  assert.equal(car.effectiveAcceleration, 4.8);
  assert.equal(car.effectiveTopSpeed, 38);
});

// ── Taxi ─────────────────────────────────────────────────────────────────

test('taxi: stops are real places, fares scale with route length', () => {
  assert.equal(TAXI_STOPS.length, 8, '4 CP stands + 4 regional bays');
  const short = new TaxiJob(0); // Inner Circle → East arcade
  const long = new TaxiJob(4); // East arcade → IFFCO Chowk
  assert.ok(long.fare > short.fare, `regional fare ₹${long.fare} beats CP hop ₹${short.fare}`);
  assert.ok(short.fare >= 60 && long.fare > 300);
  assert.ok(long.routeMetres() > 2500, 'cross-city route is kilometres, not a straight line');
});

test('taxi: accept → pickup dwell → boarded → dropoff dwell → delivered, paid once', () => {
  const taxi = new TaxiJob(0);
  assert.equal(taxi.state, 'available');
  assert.equal(taxi.accept(), true);
  assert.equal(taxi.accept(), false, 'one job at a time');
  assert.equal(taxi.state, 'pickup');
  // Capture the fare now: after delivery `fare` is the NEXT trip's fare.
  const fare = taxi.fare;
  // Rolling through the stand does not collect the passenger.
  assert.equal(taxi.update(0.5, taxi.pickup, true, 30), null);
  assert.equal(dwellTaxi(taxi, taxi.pickup), 'boarded');
  assert.equal(taxi.state, 'dropoff');
  assert.equal(dwellTaxi(taxi, taxi.destination), 'delivered');
  assert.equal(taxi.state, 'available');
  assert.equal(taxi.completed, 1);
  assert.equal(taxi.lastRating, 5, 'clean, quick trip is 5 stars');
  assert.equal(taxi.lastReward, fare + TAXI_CLEAN_BONUS + Math.round(fare * 0.10), 'fare + clean bonus + 10% tip');
  // No double payout: further updates return nothing and change nothing.
  const reward = taxi.lastReward;
  assert.equal(taxi.update(0.5, taxi.destination, true, 0), null);
  assert.equal(taxi.lastReward, reward);
});

test('taxi: collisions cost the clean bonus and stars (fare never docked)', () => {
  const taxi = new TaxiJob(0);
  taxi.accept();
  const fare = taxi.fare; // capture before delivery: `fare` moves to the next trip after
  dwellTaxi(taxi, taxi.pickup);
  // Two knocks on the passenger leg, away from the destination.
  taxi.update(0.5, { x: 0, z: 0 }, true, 20, true);
  taxi.update(0.5, { x: 0, z: 0 }, true, 20, true);
  assert.equal(taxi.collisions, 2);
  assert.equal(dwellTaxi(taxi, taxi.destination), 'delivered');
  assert.equal(taxi.lastRating, 3, '5 − 2 collisions');
  assert.equal(taxi.lastReward, fare, 'fare only: no clean bonus, no tip at 3 stars');
  assert.equal(taxi.cleanBonus, 0);
});

test('taxi: pickup timeout ends the job with no fare', () => {
  const taxi = new TaxiJob(0);
  taxi.accept();
  assert.equal(taxi.update(TAXI_PICKUP_SECONDS + 1, { x: 0, z: 0 }, true, 0), 'timeout');
  assert.equal(taxi.state, 'available');
  assert.equal(taxi.lastReward, 0);
  assert.equal(taxi.completed, 0);
  // A fresh job can be accepted right after a timeout.
  assert.equal(taxi.accept(), true);
  taxi.cancel();
  assert.equal(taxi.state, 'available');
});

test('taxi: slow trip loses a star, on-foot arrival never boards', () => {
  const taxi = new TaxiJob(0);
  taxi.accept();
  dwellTaxi(taxi, taxi.pickup);
  // Burn 85% of the trip limit away from the destination, then deliver.
  const limit = taxi.tripLimitSeconds();
  assert.equal(taxi.update(limit * 0.85, { x: 0, z: 0 }, true, 0), null);
  assert.equal(dwellTaxi(taxi, taxi.destination), 'delivered');
  assert.equal(taxi.lastRating, 4, 'slow trip, no collisions: 5 − 1');
  const onFoot = new TaxiJob(0);
  onFoot.accept();
  // Standing at the stand on foot never boards — the passenger needs a car.
  let event: string | null = null;
  for (let t = 0; t < 2.5; t += 0.5) event = onFoot.update(0.5, onFoot.pickup, false, 0) ?? event;
  assert.equal(event, null);
  assert.equal(onFoot.state, 'pickup');
});

// ── Surprise / goods-extra ───────────────────────────────────────────────

test('goods extra: offered at pickup, carried extra + care pay once, replay pays nothing twice', () => {
  const job = GOODS_JOBS[0]; // flower-order, extra sweets box ₹150
  let persisted = { cash: 5000, neighborhood: freshNeighborhood() };
  const n = new Neighborhood(persisted, next => { persisted = structuredClone(next); return true; });
  assert.equal(n.acceptGoods(job), true);
  assert.equal(n.goodsExtra, 'offered');
  assert.equal(n.goodsExtraReward, 150);
  assert.equal(n.acceptGoodsExtra(), true);
  assert.equal(n.goodsExtra, 'carried');
  assert.equal(n.goodsReward, 550, 'base ₹400 + extra ₹150');
  assert.equal(n.updateGoods(job.dropoff, true, 0), true);
  assert.equal(n.confirmGoods(job.dropoff, 0, 80), true);
  // ₹400 base + ₹150 extra + ₹80 care, in one atomic commit.
  assert.equal(n.cash, 5000 + 630);
  assert.deepEqual(n.data.goodsDone, ['flower-order']);
  assert.deepEqual(n.data.surpriseDone, ['flower-order']);
  assert.deepEqual(n.lastGoodsSummary, { id: 'flower-order', total: 630, base: 400, extra: 150, care: 80, replay: false });
  assert.equal(n.confirmGoods(job.dropoff, 0, 80), false, 'no double pay');
  assert.equal(n.cash, 5630);
  // Replay: a practice run after the fares are earned pays nothing twice.
  assert.equal(n.acceptGoods(job, true), true, 'replay of a done job is allowed');
  assert.equal(n.updateGoods(job.dropoff, true, 0), true);
  assert.equal(n.confirmGoods(job.dropoff, 0, 80), true);
  assert.equal(n.cash, 5630, 'replay pays ₹0 — extra and care were once-ever');
  assert.equal(n.lastGoodsSummary?.total, 0);
});

test('goods extra: declining keeps the base fare and costs nothing', () => {
  const job = GOODS_JOBS[1]; // cake-order, extra sweets tray ₹150
  const n = new Neighborhood({ cash: 5000, neighborhood: freshNeighborhood() }, () => true);
  assert.equal(n.acceptGoods(job), true);
  n.declineGoodsExtra();
  assert.equal(n.goodsExtra, 'declined');
  assert.equal(n.acceptGoodsExtra(), false, 'declining is final for this run');
  assert.equal(n.updateGoods(job.dropoff, true, 0), true);
  assert.equal(n.confirmGoods(job.dropoff, 0), true);
  assert.equal(n.cash, 5500, 'base ₹500 only');
  assert.deepEqual(n.lastGoodsSummary, { id: 'cake-order', total: 500, base: 500, extra: 0, care: 0, replay: false });
  assert.deepEqual(n.data.surpriseDone, ['cake-order'], 'first completion still records the Surprise');
});

// ── ProgressStore: garage + surpriseDone ─────────────────────────────────

test('progress: pre-Phase-3 saves load with a fresh garage and empty surpriseDone; garage round-trips', () => {
  const storage = memoryStorage();
  const legacy = { version: 3, cash: 1234, courierCompleted: false, settings: {}, neighborhood: { chai: 1, juice: 0, relationship: 2, completed: false } };
  storage.values.set(PROGRESS_KEY, JSON.stringify(legacy));
  const loaded = loadProgress(storage);
  assert.equal(loaded.progress.cash, 1234);
  assert.equal(loaded.progress.garage, undefined, 'no garage key on a pre-Phase-3 save');
  assert.deepEqual(loaded.progress.neighborhood.surpriseDone, []);
  assert.deepEqual(loadGarageSave(loaded.progress.garage).owned, ['parvaaz']);
  // A save that carries a garage keeps it through write + read.
  const garage = new Garage();
  garage.buy('raahi', 22000);
  garage.upgrade('raahi', 'engine', 4000);
  assert.equal(writeProgress(storage, { ...loaded.progress, garage: garage.toSave() }), true);
  const reloaded = loadProgress(storage);
  assert.deepEqual(reloaded.progress.garage?.owned, ['parvaaz', 'raahi']);
  assert.equal(reloaded.progress.garage?.upgrades.raahi.engine, 1);
  assert.equal(reloaded.progress.garage?.selectedId, 'raahi');
});
