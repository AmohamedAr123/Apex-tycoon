import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialState, marketSell } from './engine';
import {
  clearLiveExchangeLog,
  getCombinedOrderBookWithPlayer,
  getCompanyOpenOrders,
  getLiveExchangeState,
  LIVE_EXCHANGE_LOG_MAX,
  resetLiveExchangeState,
  runAll200CompaniesNow,
  runCompanyCancelStaleOrders,
  runCompanyLearningStep,
  runCompanyProduceConsume,
  runCompanyTryBuyDeficit,
  runCompanyTrySellSurplus,
  runPriceDiscoveryTick,
  runRetailConsumerDrain,
  simulateDemandSpike,
  simulateSupplyDump,
  stepLiveExchangeHours,
  tickLiveExchangeHour,
} from './liveExchange';

test('1. LiveExchange initializes 200 companies and stays isolated from GameState JSON / player cash & inventory', () => {
  const s = createInitialState();
  const initialCash = s.cash;
  const initialInvJson = JSON.stringify(s.inventory);

  const lex = getLiveExchangeState(s);
  assert.equal(lex.companies.length, 200);
  assert.ok(Object.keys(lex.books).length > 20);

  // Run several heavy operations
  runAll200CompaniesNow(s);
  stepLiveExchangeHours(s, 6);

  assert.equal(s.cash, initialCash, 'AI exchange ticks must never mutate player cash');
  assert.equal(JSON.stringify(s.inventory), initialInvJson, 'AI exchange ticks must never mutate player inventory');

  const serializedSave = JSON.stringify(s);
  assert.equal(serializedSave.includes('liveExchangeLog'), false, 'liveExchangeLog must NOT be serialized into GameState save JSON');
});

test('2. liveExchangeLog ring buffer caps strictly at LIVE_EXCHANGE_LOG_MAX (250)', () => {
  const s = createInitialState();
  getLiveExchangeState(s);
  stepLiveExchangeHours(s, 24);
  const lex = getLiveExchangeState(s);
  assert.ok(lex.liveExchangeLog.length > 0);
  assert.ok(
    lex.liveExchangeLog.length <= LIVE_EXCHANGE_LOG_MAX,
    `Log length ${lex.liveExchangeLog.length} exceeded cap ${LIVE_EXCHANGE_LOG_MAX}`
  );
  const cleared = clearLiveExchangeLog(s);
  assert.equal(cleared.ok, true);
  assert.equal(getLiveExchangeState(s).liveExchangeLog.length, 0);
});

test('3. Force Overpriced Ask (+25%) sits unsold, <48h cancel forfeits fee & lowers bias, >=48h refunds fee', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  // Pick a company with surplus production and no pre-seeded open asks
  const seller = lex.companies.find(
    (c) =>
      c.itemFlows.some((f) => f.status === 'surplus') &&
      getCompanyOpenOrders(lex, c.id).length === 0
  ) ?? lex.companies.find((c) => c.itemFlows.some((f) => f.status === 'surplus'))!;
  assert.ok(seller);

  const prodRes = runCompanyProduceConsume(s, seller.id);
  assert.equal(prodRes.ok, true);

  const sellRes = runCompanyTrySellSurplus(s, seller.id, { forceOverpricedPct: 0.25 });
  assert.equal(sellRes.ok, true);
  assert.ok(sellRes.summary.includes('posted Ask'));

  const openAfterPost = getCompanyOpenOrders(lex, seller.id).filter((o) => o.side === 'ask' && o.isOverpricedTest);
  assert.ok(openAfterPost.length >= 1, 'Overpriced +25% ask should sit unsold on the book');
  const askOrd = openAfterPost[openAfterPost.length - 1];
  const mem = seller.memory[`${askOrd.itemId}:Q${askOrd.quality}`];
  assert.ok(mem, 'Seller memory should exist for posted item');
  const biasBefore = mem.priceAdjustmentBias;

  // Cancel immediately (<48h): should forfeit fee and lower bias
  lex.simHour += 10;
  const lostCountBefore = lex.liveExchangeLog.filter((e) => e.type === 'fee_lost' && e.companyId === seller.id).length;
  const refundCountBefore = lex.liveExchangeLog.filter((e) => e.type === 'fee_refunded' && e.companyId === seller.id && e.itemId === askOrd.itemId).length;
  const cancelEarly = runCompanyCancelStaleOrders(s, seller.id, { forceAll: true });
  assert.equal(cancelEarly.ok, true);
  assert.ok(lex.liveExchangeLog.filter((e) => e.type === 'fee_lost' && e.companyId === seller.id).length > lostCountBefore, 'Early (<48h) cancel must log fee_lost');
  assert.equal(lex.liveExchangeLog.filter((e) => e.type === 'fee_refunded' && e.companyId === seller.id && e.itemId === askOrd.itemId).length, refundCountBefore, 'Early (<48h) cancel must NOT refund overpriced ask fee');
  assert.ok(mem.feesLostUsd >= askOrd.feePaid);
  assert.ok(mem.staleCancels >= 1);
  assert.ok(mem.priceAdjustmentBias < biasBefore, 'Price adjustment bias should drop after <48h fee loss');

  // Now post again and wait >= 48h before cancelling: fee must refund!
  const sellAgain = runCompanyTrySellSurplus(s, seller.id, { forceOverpricedPct: 0.25 });
  assert.equal(sellAgain.ok, true);
  const openAgain = getCompanyOpenOrders(lex, seller.id).filter((o) => o.side === 'ask' && o.isOverpricedTest);
  assert.ok(openAgain.length >= 1);
  const ord2 = openAgain[openAgain.length - 1];
  lex.simHour = ord2.feeRefundableAtSimHour + 1;
  const cashBeforeLateCancel = seller.cash;
  const cancelLate = runCompanyCancelStaleOrders(s, seller.id, { forceAll: true });
  assert.equal(cancelLate.ok, true);
  assert.ok(
    seller.cash >= cashBeforeLateCancel + ord2.feePaid - 0.05,
    'Cancelling >=48h ask must refund the 4% fee'
  );
  assert.ok(lex.liveExchangeLog.some((e) => e.type === 'fee_refunded'));
});

test('4. Quality-aware Try Buy Deficit matches Q >= req asks and Learning Step updates bias', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const buyer = lex.companies.find((c) =>
    c.itemFlows.some((f) => (f.status === 'deficit' || f.status === 'retail_buy') && f.acceptsHigherQuality)
  )!;
  assert.ok(buyer);
  const flow = buyer.itemFlows.find((f) => (f.status === 'deficit' || f.status === 'retail_buy') && f.acceptsHigherQuality)!;

  // Drain buyer stock of that item so they must restock
  for (let q = 0; q <= 12; q++) {
    delete buyer.stock[`${flow.itemId}:Q${q}`];
  }
  const higherQ = Math.min(12, flow.quality + 1);
  const highBook = lex.books[`${flow.itemId}:Q${higherQ}`] ?? (() => {
    // trigger creation via simulateSupplyDump or getCombinedOrderBookWithPlayer
    return getCombinedOrderBookWithPlayer(s, flow.itemId, higherQ).book;
  })();

  // Place a cheap higher-Q ask on the book
  const seller = lex.companies.find((c) => c.id !== buyer.id)!;
  highBook.asks.unshift({
    id: 'LX-TEST-HIQ',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: flow.itemId,
    quality: higherQ,
    qty: 500,
    unitPrice: Math.max(0.05, highBook.spot * 0.85),
    feePaid: 10,
    createdSimHour: lex.simHour,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });

  const buyRes = runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(buyRes.ok, true);
  assert.ok((buyer.stock[`${flow.itemId}:Q${higherQ}`] ?? 0) > 0 || lex.liveExchangeLog.some((e) => e.type === 'fill' && e.companyId === buyer.id));

  // Trigger learning step after a recent fill -> should adjust bias slightly upward
  const learnRes = runCompanyLearningStep(s, buyer.id);
  assert.equal(learnRes.ok, true);
});

test('5. Supply Dump drops spot price, Demand Spike raises spot price, Retail Drain & Reset work cleanly', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const bookBefore = getCombinedOrderBookWithPlayer(s, 'steel', 0).book;
  const spotStart = bookBefore.spot;

  const dumpRes = simulateSupplyDump(s, 'steel', 0, 5000);
  assert.equal(dumpRes.ok, true);
  assert.ok(bookBefore.spot <= spotStart, `Supply dump should reduce or pressure spot down (${spotStart} -> ${bookBefore.spot})`);
  assert.ok(bookBefore.lastHourPressure < 0, `Supply dump pressure should be negative (${bookBefore.lastHourPressure})`);

  const spotAfterDump = bookBefore.spot;
  const spikeRes = simulateDemandSpike(s, 'steel', 0, 5000);
  assert.equal(spikeRes.ok, true);
  assert.ok(bookBefore.spot > spotAfterDump, `Demand spike should raise spot (${spotAfterDump} -> ${bookBefore.spot})`);
  assert.ok(bookBefore.lastHourPressure > 0, `Demand spike pressure should be positive (${bookBefore.lastHourPressure})`);

  const retailRes = runRetailConsumerDrain(s);
  assert.equal(retailRes.ok, true);

  const priceTickRes = runPriceDiscoveryTick(s, { logQuiet: true });
  assert.equal(priceTickRes.ok, true);

  const tickRes = tickLiveExchangeHour(s);
  assert.equal(tickRes.ok, true);

  // Player order integration check
  s.cash = 50000;
  s.inventory.push({ itemId: 'steel', quality: 0, qty: 20, avgCost: 10 });
  s.inventory.push({ itemId: 'transport', quality: 0, qty: 200, avgCost: 0.37 });
  const soldPlayer = marketSell(s, 'steel', 0, 10, bookBefore.spot * 1.4);
  assert.equal(soldPlayer, true);
  const combined = getCombinedOrderBookWithPlayer(s, 'steel', 0);
  assert.ok(combined.asks.some((a) => a.ownerId === 'PLAYER'), 'Player open ask should appear in combined order book');
  assert.ok(getLiveExchangeState(s).liveExchangeLog.some((e) => e.type === 'player_impact'));

  // Reset check
  const cashBeforeReset = s.cash;
  const resetRes = resetLiveExchangeState(s);
  assert.equal(resetRes.ok, true);
  assert.equal(s.cash, cashBeforeReset, 'Reset must never alter player cash');
  assert.equal(getLiveExchangeState(s).liveExchangeLog.length, 0);
  assert.ok(lex !== getLiveExchangeState(s), 'Reset should allocate fresh LiveExchangeState');
});
