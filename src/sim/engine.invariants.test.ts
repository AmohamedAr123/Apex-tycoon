import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUCTION_UNLOCK_LEVEL,
  BUILDINGS,
  EXCHANGE_MARKET_FEE_RATE,
  REF_PRICES_Q0,
  RESOURCES,
} from '../data/catalog';
import {
  advanceGameTime,
  computeWikiProfitPerHour,
  constructBuilding,
  createInitialState,
  estimateRetailSecondsPerUnit,
  getBuildingValue,
  getInventoryValue,
  getMarketFeeRate,
  getTransportCost,
  placeAuctionBid,
  rushPlotJob,
  withdrawAuctionBid,
  xpForNextLevel,
} from './engine';

test('1. createInitialState() matches dynamic cvHistory[0] and keeps starter inventory realistic', () => {
  const s = createInitialState();
  const bv = Math.round(getBuildingValue(s));
  const inv = Math.round(getInventoryValue(s));
  const expectedCv = Math.round(s.cash + bv + inv);

  assert.equal(s.cvHistory.length, 1);
  assert.ok(Math.abs(s.cvHistory[0].cv! - expectedCv) <= 1, `cv mismatch: ${s.cvHistory[0].cv} vs ${expectedCv}`);
  assert.ok(Math.abs(s.cvHistory[0].value - expectedCv) <= 1, `value mismatch: ${s.cvHistory[0].value} vs ${expectedCv}`);
  assert.equal(s.cvHistory[0].cash, s.cash);
  assert.equal(s.cvHistory[0].bv, bv);
  assert.equal(s.cvHistory[0].inv, inv);

  // Day-1 inventory must not flood a $5,000 cash start (no free construction_units bundle or 40x bread)
  assert.ok(inv > 0 && inv < s.cash * 1.5, `starter inventory value ($${inv}) should be realistic for $${s.cash} cash`);
  assert.equal(s.inventory.find((l) => l.itemId === 'construction_units'), undefined);
  for (const lot of s.inventory) {
    assert.equal(
      lot.avgCost,
      RESOURCES[lot.itemId].basePrice,
      `${lot.itemId} avgCost (${lot.avgCost}) should match basePrice (${RESOURCES[lot.itemId].basePrice})`
    );
  }
});

test('2. EXCHANGE_MARKET_FEE_RATE is 0.04 and profit calculator uses getMarketFeeRate(s)', () => {
  const s = createInitialState();
  assert.equal(EXCHANGE_MARKET_FEE_RATE, 0.04);
  assert.equal(getMarketFeeRate(s), 0.04);

  const exch = computeWikiProfitPerHour(s, 'apples', 1, 0, false, 'spot', 'exchange');
  const ctr = computeWikiProfitPerHour(s, 'apples', 1, 0, false, 'spot', 'contract');
  assert.ok(exch && ctr);

  const trUnit = s.market.transport?.price ?? 0.37;
  const exTrHr = getTransportCost('apples', 1, false) * trUnit * exch.unitsPerHr;
  const ctrTrHr = getTransportCost('apples', 1, true) * trUnit * ctr.unitsPerHr;
  const expectedExFeeHr = exch.revenuePerHr * getMarketFeeRate(s);

  assert.ok(
    Math.abs((exch.feeAndTrPerHr - exTrHr) - expectedExFeeHr) < 0.05,
    `exchange fee should match getMarketFeeRate(s) (got ${exch.feeAndTrPerHr - exTrHr}, expected ${expectedExFeeHr})`
  );
  assert.ok(
    Math.abs((ctr.feeAndTrPerHr - ctrTrHr) - 0) < 0.05,
    `contract fee should be 0 (got ${ctr.feeAndTrPerHr - ctrTrHr})`
  );
});

test('3. getTransportCost() halves transport for contracts and rounds up', () => {
  const base = RESOURCES.apples.transportPerUnit;
  assert.ok(base > 0);

  for (const qty of [1, 3, 7, 25, 100]) {
    assert.equal(getTransportCost('apples', qty, false), Math.ceil(base * qty));
    assert.equal(getTransportCost('apples', qty, true), Math.ceil(base * qty * 0.5));
  }
  assert.equal(getTransportCost('power', 50, false), 0);
  assert.equal(getTransportCost('water', 50, true), 0);
});

test('4. Golden bars basePrice is in 6500-7200 and Reinforced concrete matches REF_PRICES_Q0 (166.66)', () => {
  const goldBase = RESOURCES.golden_bars.basePrice;
  assert.ok(goldBase >= 6500 && goldBase <= 7200, `Golden bars basePrice out of range: ${goldBase}`);
  assert.equal(RESOURCES.reinforced_concrete.basePrice, 166.66);
  assert.equal(REF_PRICES_Q0.reinforced_concrete, 166.66);
});

test('5. Construction XP is not double-counted, abundance grants no completion XP bonus, and rushPlotJob() awards only remaining XP', () => {
  // Construction XP: none on start, once on completion
  const sBuild = createInitialState();
  sBuild.screen = 'playing';
  sBuild.speed = 1;
  sBuild.devMode = true;
  const emptyPlotIdx = sBuild.plots.findIndex((p, i) => i < sBuild.unlockedSlots && !p.buildingType);
  assert.ok(emptyPlotIdx >= 0);

  const totalXp = (s: { playerLevel: number; playerXp: number }) => {
    let acc = s.playerXp;
    for (let lv = 1; lv < s.playerLevel; lv++) acc += xpForNextLevel(lv);
    return acc;
  };
  const xpBeforeStart = totalXp(sBuild);
  assert.equal(constructBuilding(sBuild, emptyPlotIdx, 'farm', true), true);
  assert.equal(totalXp(sBuild), xpBeforeStart, 'constructBuilding() must not award XP on start');
  const buildHoursTotal = sBuild.plots[emptyPlotIdx].construction!.hoursTotal;
  advanceGameTime(sBuild, Math.ceil((buildHoursTotal + 0.1) * 3600));
  assert.equal(sBuild.plots[emptyPlotIdx].construction, null);
  const expectedBuildXp = Math.max(8, Math.round(36.5 * buildHoursTotal));
  assert.equal(totalXp(sBuild) - xpBeforeStart, expectedBuildXp, 'completeConstruction() must award build XP once');

  // Abundance production: strictly 12 XP/hr running, no extra completion XP bonus
  const sAb = createInitialState();
  sAb.screen = 'playing';
  sAb.speed = 1;
  sAb.playerLevel = 1;
  sAb.playerXp = 0;
  const mineRec = BUILDINGS.mine.recipes[0];
  sAb.plots[0] = {
    index: 0,
    buildingType: 'mine',
    level: 1,
    abundance: 1.0,
    construction: null,
    retail: null,
    production: {
      recipeId: mineRec.id,
      outputId: mineRec.outputId,
      quality: 0,
      batchesTotal: 1,
      batchesDone: 0,
      hoursPerBatch: 1,
      hoursElapsed: 0,
      unitCostEstimate: 10,
    },
  };
  advanceGameTime(sAb, Math.ceil(1.1 * 3600));
  assert.equal(sAb.plots[0].production, null);
  assert.equal(totalXp(sAb), 12, 'Abundance production must award strictly 12 XP/hr with no completion bonus');

  // rushPlotJob(): awards XP strictly for remaining un-elapsed hours
  const sRush = createInitialState();
  sRush.simBoosts = 100;
  sRush.playerLevel = 1;
  sRush.playerXp = 0;
  const farmRec = BUILDINGS.farm.recipes[0];
  const farmPlot = sRush.plots.find((p) => p.buildingType === 'farm') ?? sRush.plots[0];
  farmPlot.buildingType = 'farm';
  farmPlot.level = 1;
  farmPlot.construction = null;
  farmPlot.retail = null;
  farmPlot.production = {
    recipeId: farmRec.id,
    outputId: farmRec.outputId,
    quality: 0,
    batchesTotal: 4,
    batchesDone: 1,
    hoursPerBatch: 1,
    hoursElapsed: 0.5, // 2.5h remaining out of 4h total
    unitCostEstimate: 1.5,
  };
  assert.equal(rushPlotJob(sRush, farmPlot.index), true);
  const rushedXp = totalXp(sRush);
  assert.ok(rushedXp > 0 && rushedXp < 4 * 12, `rushPlotJob XP (${rushedXp}) should only cover remaining hours (<48)`);
});

test('6. placeAuctionBid() rejects < minBid, keeps playerIsHighest=false on sealed bids, guards non-sealed, and withdrawAuctionBid() clears cleanly', () => {
  const s = createInitialState();
  s.playerLevel = Math.max(s.playerLevel, AUCTION_UNLOCK_LEVEL);
  s.cash = 100_000;
  s.auctions = [
    {
      id: 'AUC-SEALED-TEST',
      buildingType: 'farm',
      level: 5,
      sellerName: 'Test Corp',
      startingBidUsd: 20_000,
      currentBidUsd: 20_000,
      buyNowUsd: 50_000,
      highestBidder: 'None',
      playerIsHighest: false,
      endsTotalHours: s.totalHours + 24,
      isSealedBid: true,
    },
    {
      id: 'AUC-OPEN-TEST',
      buildingType: 'mill',
      level: 3,
      sellerName: 'Legacy Corp',
      startingBidUsd: 10_000,
      currentBidUsd: 10_000,
      buyNowUsd: 25_000,
      highestBidder: 'Rival',
      playerIsHighest: false,
      endsTotalHours: s.totalHours + 24,
      isSealedBid: false,
    },
  ];

  // Sealed bid checks
  assert.equal(placeAuctionBid(s, 'AUC-SEALED-TEST', 19_999), false);
  assert.equal(s.auctions[0].playerSealedBidUsd, undefined);

  assert.equal(placeAuctionBid(s, 'AUC-SEALED-TEST', 25_000), true);
  assert.equal(s.auctions[0].playerSealedBidUsd, 25_000);
  assert.equal(s.auctions[0].mySealedBidUsd, 25_000);
  assert.equal(s.auctions[0].playerIsHighest, false);

  assert.equal(withdrawAuctionBid(s, 'AUC-SEALED-TEST'), true);
  assert.equal(s.auctions[0].playerSealedBidUsd, undefined);
  assert.equal(s.auctions[0].mySealedBidUsd, undefined);
  assert.equal(s.auctions[0].playerIsHighest, false);
  assert.equal(withdrawAuctionBid(s, 'AUC-SEALED-TEST'), false);

  // Legacy non-sealed fallback must reject bids below +5% instead of silently bumping
  assert.equal(placeAuctionBid(s, 'AUC-OPEN-TEST', 10_200), false);
  assert.equal(s.auctions[1].currentBidUsd, 10_000);
  assert.equal(placeAuctionBid(s, 'AUC-OPEN-TEST', 10_500), true);
  assert.equal(s.auctions[1].currentBidUsd, 10_500);
});

test('7. estimateRetailSecondsPerUnit() scales continuously across Q0, Q2, Q5, and Q10 without capping at ~Q1.6', () => {
  const s = createInitialState();
  const item = 'smart_phones';
  const basePrice = RESOURCES[item].basePrice;
  const price = basePrice * 1.4;
  s.marketSaturation[item] = 0.9;

  const tQ0 = estimateRetailSecondsPerUnit(s, item, 0, price);
  const tQ2 = estimateRetailSecondsPerUnit(s, item, 2, price);
  const tQ5 = estimateRetailSecondsPerUnit(s, item, 5, price);
  const tQ10 = estimateRetailSecondsPerUnit(s, item, 10, price);

  assert.ok(tQ0 > tQ2, `Expected Q0 (${tQ0}) > Q2 (${tQ2})`);
  assert.ok(tQ2 > tQ5, `Expected Q2 (${tQ2}) > Q5 (${tQ5})`);
  assert.ok(tQ5 > tQ10, `Expected Q5 (${tQ5}) > Q10 (${tQ10})`);
});
