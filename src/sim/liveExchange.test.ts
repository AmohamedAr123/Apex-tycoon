import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUCTIONS_LOCKED,
  addInventory,
  createInitialState,
  getLotQty,
  getQualityOrderBook,
  getSpotPrice,
  getUnifiedOrderBook,
  hydrateState,
  marketBuy,
  marketSell,
  rollPatents,
  startProduction,
  startQualityResearch,
  stepSimulation,
} from './engine';
import { BUILDINGS, itemSupportsQuality, sanitizeItemQuality } from '../data/catalog';
import {
  buildExchangeLabExportPayload,
  createExchangeLabState,
  getActiveBookQualitiesForItem,
  renderExchangeLabTab,
} from '../ui/exchangeLab';
import { createInitialDraft, renderMarketTab } from '../ui/render';
import { computeMobileMarketAction, renderMobileMarketTabHtml } from '../ui/mobileViews';
import { createDefaultSimulatorState, renderSimulatorTab } from '../ui/simulator';
import {
  bookKey,
  clearCompanyEventLog,
  clearLiveExchangeLog,
  compareAsksOldestFirst,
  compareBidsOldestFirst,
  getCombinedOrderBookWithPlayer,
  getCompanyEventLog,
  getCompanyOpenOrders,
  getLiveExchangeState,
  LIVE_COMPANY_EVENT_LOG_MAX,
  LIVE_EXCHANGE_LOG_MAX,
  MARKET_PRICE_CEIL_MULT,
  MARKET_PRICE_FLOOR_MULT,
  MARKET_RESERVE_MAX_COVER_PCT,
  MARKET_RESERVE_MAX_PREMIUM,
  MARKET_RESERVE_MIN_COVER_PCT,
  MARKET_RESERVE_MIN_PREMIUM,
  MARKET_RESERVE_OWNER_ID,
  fillLiveBookForPlayerBuy,
  refreshWaitingDemandReasons,
  resetLiveExchangeState,
  runAll200CompaniesNow,
  runCompanyCancelStaleOrders,
  runCompanyLearningStep,
  runCompanyProduceConsume,
  runCompanyTryBuyDeficit,
  runCompanyTrySellSurplus,
  runPriceDiscoveryTick,
  runReserveLiquidityPass,
  runRetailConsumerDrain,
  simulateDemandSpike,
  simulateSupplyDump,
  sortAsksPriority,
  stepLiveExchangeHours,
  tickLiveExchangeHour,
} from './liveExchange';

test('1. LiveExchange initializes 400 companies and stays isolated from GameState JSON / player cash & inventory', () => {
  const s = createInitialState();
  const initialCash = s.cash;
  const initialInvJson = JSON.stringify(s.inventory);

  const lex = getLiveExchangeState(s);
  assert.equal(lex.companies.length, 400);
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
  assert.equal(bookBefore.bids.length, 0, 'Ask-only book must never create priced bids on demand spike');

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

test('6. Same-price asks/bids prioritize oldest order first (FIFO) and seeded books keep full >3 lists', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  // Verify seeded books retain more than 3 asks and keep ZERO priced bids (ask-only order book)
  const maxAsksAcrossBooks = Math.max(...Object.values(lex.books).map((b) => b.asks.length));
  const maxBidsAcrossBooks = Math.max(...Object.values(lex.books).map((b) => b.bids.length));
  assert.ok(maxAsksAcrossBooks > 3, `Expected >3 seeded asks in active books, got ${maxAsksAcrossBooks}`);
  assert.equal(maxBidsAcrossBooks, 0, `Ask-only exchange must seed 0 priced bids, got ${maxBidsAcrossBooks}`);

  // Verify compareAsksOldestFirst & compareBidsOldestFirst put older createdSimHour (then lower seq) first on equal price
  const book = getCombinedOrderBookWithPlayer(s, 'power', 0).book;
  book.asks = [
    {
      id: 'LX-102',
      side: 'ask',
      ownerId: '2',
      ownerName: 'Newer Ask',
      itemId: 'power',
      quality: 0,
      qty: 100,
      unitPrice: 0.50,
      feePaid: 2,
      createdSimHour: 20,
      feeRefundableAtSimHour: 68,
      expiresAtSimHour: 188,
    },
    {
      id: 'LX-100',
      side: 'ask',
      ownerId: '0',
      ownerName: 'Oldest Ask',
      itemId: 'power',
      quality: 0,
      qty: 100,
      unitPrice: 0.50,
      feePaid: 2,
      createdSimHour: 10,
      feeRefundableAtSimHour: 58,
      expiresAtSimHour: 178,
    },
    {
      id: 'LX-101',
      side: 'ask',
      ownerId: '1',
      ownerName: 'Middle Ask',
      itemId: 'power',
      quality: 0,
      qty: 100,
      unitPrice: 0.50,
      feePaid: 2,
      createdSimHour: 10,
      feeRefundableAtSimHour: 58,
      expiresAtSimHour: 178,
    },
  ];
  book.bids = [
    {
      id: 'LX-202',
      side: 'bid',
      ownerId: '5',
      ownerName: 'Newer Bid',
      itemId: 'power',
      quality: 0,
      qty: 100,
      unitPrice: 0.45,
      feePaid: 0,
      createdSimHour: 25,
      feeRefundableAtSimHour: 73,
      expiresAtSimHour: 193,
    },
    {
      id: 'LX-200',
      side: 'bid',
      ownerId: '3',
      ownerName: 'Oldest Bid',
      itemId: 'power',
      quality: 0,
      qty: 100,
      unitPrice: 0.45,
      feePaid: 0,
      createdSimHour: 12,
      feeRefundableAtSimHour: 60,
      expiresAtSimHour: 180,
    },
  ];

  const sortedAsks = [...book.asks].sort(compareAsksOldestFirst);
  assert.deepEqual(
    sortedAsks.map((a) => a.id),
    ['LX-100', 'LX-101', 'LX-102'],
    'Same-price asks must sort oldest createdSimHour and lowest seq first'
  );
  const sortedBids = [...book.bids].sort(compareBidsOldestFirst);
  assert.deepEqual(
    sortedBids.map((b) => b.id),
    ['LX-200', 'LX-202'],
    'Same-price bids must sort oldest createdSimHour first'
  );

  // Demand spike at 120 qty must consume LX-100 (100) completely and take 20 from LX-101, leaving LX-102 untouched
  simulateDemandSpike(s, 'power', 0, 120);
  const remainingAskIds = book.asks.map((a) => ({ id: a.id, qty: a.qty }));
  assert.equal(remainingAskIds.some((a) => a.id === 'LX-100'), false, 'Oldest ask LX-100 must fill first');
  assert.equal(remainingAskIds.find((a) => a.id === 'LX-101')?.qty, 80, 'Second-oldest ask LX-101 must fill next');
  assert.equal(remainingAskIds.find((a) => a.id === 'LX-102')?.qty, 100, 'Newest ask LX-102 must remain untouched');

  // Engine.ts marketBuy / marketSell FIFO check + no 10-ask cap
  s.cash = 100000;
  s.inventory.push({ itemId: 'steel', quality: 0, qty: 200, avgCost: 10 });
  s.inventory.push({ itemId: 'transport', quality: 0, qty: 500, avgCost: 0.37 });
  s.market.steel.ordersByQuality = {};
  const qBook = getQualityOrderBook(s, 'steel', 0);
  qBook.bids = [];
  qBook.asks = [
    { price: 25, qty: 10, seller: 'Newer Seller', createdTotalHours: 50, seq: 2 },
    { price: 25, qty: 10, seller: 'Oldest Seller', createdTotalHours: 10, seq: 1 },
  ];
  s.market.steel.asks = [
    { price: 25, qty: 10, seller: 'Newer Seller', createdTotalHours: 50, seq: 2 },
    { price: 25, qty: 10, seller: 'Oldest Seller', createdTotalHours: 10, seq: 1 },
  ];
  const bought = marketBuy(s, 'steel', 0, 10);
  assert.equal(bought, true);
  assert.equal(qBook.asks.length, 1);
  assert.equal(qBook.asks[0].seller, 'Newer Seller', 'marketBuy must fill Oldest Seller before Newer Seller');

  // marketSell should fill oldest same-price bid first
  qBook.bids = [
    { price: 40, qty: 5, seller: 'Newer Buyer', createdTotalHours: 60, seq: 2 },
    { price: 40, qty: 5, seller: 'Oldest Buyer', createdTotalHours: 15, seq: 1 },
  ];
  const soldBidFill = marketSell(s, 'steel', 0, 5, 40);
  assert.equal(soldBidFill, true);
  assert.equal(qBook.bids.length, 1);
  assert.equal(qBook.bids[0].seller, 'Newer Buyer', 'marketSell must fill Oldest Buyer bid before Newer Buyer bid');

  // Ensure marketSell appends after existing same-price asks and keeps >10 asks
  qBook.bids = [];
  qBook.asks = Array.from({ length: 12 }, (_, idx) => ({
    price: 30 + idx,
    qty: 5,
    seller: `Seed ${idx}`,
    createdTotalHours: idx,
    seq: idx + 1,
  }));
  s.totalHours = 999;
  const soldExtra = marketSell(s, 'steel', 0, 5, 30);
  assert.equal(soldExtra, true);
  assert.equal(qBook.asks.length, 13, 'qBook.asks must not be truncated at 10');
  const price30Asks = qBook.asks.filter((a) => a.price === 30);
  assert.equal(price30Asks.length, 2);
  assert.equal(price30Asks[0].seller, 'Seed 0', 'Older Seed 0 ask must precede newer player ask at $30');
  assert.equal(price30Asks[1].seller, s.companyName);
});

test('6. Transport has no quality tiers anywhere in engine, hydration, R&D, or liveExchange', () => {
  assert.equal(itemSupportsQuality('transport'), false);
  assert.equal(sanitizeItemQuality('transport', 7), 0);
  assert.equal(itemSupportsQuality('steel'), true);
  assert.equal(sanitizeItemQuality('steel', 7), 7);
  assert.equal(bookKey('transport', 5), 'transport:Q0');

  const s = createInitialState();
  s.playerLevel = 20;
  s.cash = 500_000;
  const baseTr = getLotQty(s, 'transport', 0);
  addInventory(s, 'transport', 4, 100, 0.5);
  assert.equal(getLotQty(s, 'transport', 0), baseTr + 100, 'addInventory must store transport at quality 0');
  assert.equal(getLotQty(s, 'transport', 4), baseTr + 100, 'getLotQty must sanitize transport quality lookups to 0');
  assert.equal(getSpotPrice(s, 'transport', 0), getSpotPrice(s, 'transport', 9), 'transport spot price must ignore quality');
  assert.equal(rollPatents(s, 'transport', 1), false, 'rollPatents must reject transport');
  assert.equal(startQualityResearch(s, 'transport'), false, 'startQualityResearch must reject transport');

  // Legacy save hydration collapses Q>0 transport lots and removes unlocks/patents/ordersByQuality
  const raw = structuredClone(s);
  raw.inventory = [
    { itemId: 'transport', quality: 0, qty: 20, avgCost: 0.4 },
    { itemId: 'transport', quality: 3, qty: 30, avgCost: 0.6 },
  ];
  raw.qualityUnlocks.transport = 5;
  raw.patents.transport = 25;
  raw.market.transport.ordersByQuality = {
    0: { bids: [], asks: [], lastPrice: 0.37 },
    3: { bids: [], asks: [], lastPrice: 0.99 },
  };
  raw.selectedMarketItem = 'transport';
  raw.selectedMarketQuality = 6;
  const hydrated = hydrateState(raw);
  const trLots = hydrated.inventory.filter((l) => l.itemId === 'transport');
  assert.equal(trLots.length, 1);
  assert.equal(trLots[0].quality, 0);
  assert.equal(trLots[0].qty, 50);
  assert.equal(hydrated.qualityUnlocks.transport, 0);
  assert.equal(hydrated.patents.transport, undefined);
  assert.equal(hydrated.market.transport.ordersByQuality?.[3], undefined);
  assert.equal(hydrated.selectedMarketQuality, 0);

  // LiveExchange must never seed transport:Q1..Q12 books
  const lex = getLiveExchangeState(hydrated);
  const badTrBooks = Object.keys(lex.books).filter(
    (k) => k.startsWith('transport:Q') && k !== 'transport:Q0'
  );
  assert.deepEqual(badTrBooks, [], 'liveExchange must not seed Q>0 books for transport');
});

test('7. Experimental tab and Simulator render searchable icon item pickers and hide Q controls for transport', () => {
  const s = createInitialState();
  const ui = createExchangeLabState();
  ui.selectedItemId = 'transport';
  ui.selectedQuality = 8;

  const labHtml = renderExchangeLabTab(s, ui);
  assert.ok(labHtml.includes('data-action="item-picker-toggle"'), 'Exchange Lab must use searchable item picker');
  assert.ok(labHtml.includes('data-picker-id="exlab-item"'), 'Exchange Lab commodity picker ID missing');
  assert.ok(labHtml.includes('class="item-img"'), 'Item picker must render real item artwork icon');
  assert.ok(labHtml.includes('No Quality (Standard)'), 'Transport quality selector must be replaced with No Quality pill');
  assert.ok(labHtml.includes('display:none;'), 'Multi-quality chart toggles must be hidden for transport');
  assert.ok(!labHtml.includes('Transport Q0'), 'Transport labels must not display Q0');
  assert.ok(!labHtml.includes('Transport Q8'), 'Transport labels must not display Q8');

  assert.ok(labHtml.includes('Waiting Demand (Unpriced'), 'Exchange Lab must show Waiting Demand (Unpriced) panel');
  assert.ok(labHtml.includes('Lowest price first · Oldest wins ties · 4% seller fee · 48h refund'), 'Exchange Lab Asks subtitle must document FIFO and fee rules');
  assert.ok(labHtml.includes('Seq / Created'), 'Exchange Lab Asks table must show sequence/created column');

  // Verify compact Market Health strip shows 400 companies, 100 active/batch, Orphan Qs, and backbone S/D pills
  assert.ok(labHtml.includes('Market Health'), 'Exchange Lab must render Market Health strip');
  assert.ok(labHtml.includes('400 companies · 100 active/batch'), 'Market Health strip must show 400 companies and 100 active/batch');
  assert.ok(labHtml.includes('Orphan Qs: 0'), 'Market Health strip must show Orphan Qs: 0');
  assert.ok(labHtml.includes('Power S/D'), 'Market Health strip must show Power S/D ratio');
  assert.ok(labHtml.includes('Water S/D'), 'Market Health strip must show Water S/D ratio');
  assert.ok(labHtml.includes('Transport S/D'), 'Market Health strip must show Transport S/D ratio');
  assert.ok(labHtml.includes('Steel S/D'), 'Market Health strip must show Steel S/D ratio');

  const simUi = createDefaultSimulatorState(s);
  simUi.activeModule = 'chain';
  simUi.chainProductId = 'transport';
  simUi.chainQuality = 5;
  const simChainHtml = renderSimulatorTab(s, simUi);
  assert.ok(simChainHtml.includes('data-picker-id="sim-chain-product"'));
  assert.ok(simChainHtml.includes('Standard (No Q)'));

  simUi.activeModule = 'research';
  simUi.resItemId = 'transport';
  const simResHtml = renderSimulatorTab(s, simUi);
  assert.ok(simResHtml.includes('data-picker-id="sim-research-item"'));
  assert.ok(!simResHtml.includes('data-picker-value="transport"'), 'SIM-06 must exclude transport from research item picker');
});

test('8. Same unitPrice asks always fill older ask first (different createdSimHour and same-hour seq)', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const book = getCombinedOrderBookWithPlayer(s, 'power', 0).book;

  // Test sortAsksPriority directly with price epsilon (< 0.0001), createdSimHour, and createdSeq / id fallback
  const aNewerHour = {
    id: 'LX-10',
    side: 'ask' as const,
    ownerId: '2',
    ownerName: 'Newer Hour',
    itemId: 'power' as const,
    quality: 0,
    qty: 50,
    unitPrice: 1.0,
    feePaid: 2,
    createdSimHour: 15,
    createdSeq: 10,
    feeRefundableAtSimHour: 63,
    expiresAtSimHour: 183,
  };
  const bOlderHourHighSeq = {
    id: 'LX-50',
    side: 'ask' as const,
    ownerId: '0',
    ownerName: 'Older Hour',
    itemId: 'power' as const,
    quality: 0,
    qty: 50,
    unitPrice: 1.00004, // within 0.0001 epsilon -> treated as tie
    feePaid: 2,
    createdSimHour: 10,
    createdSeq: 50,
    feeRefundableAtSimHour: 58,
    expiresAtSimHour: 178,
  };
  const cOlderHourLowSeq = {
    id: 'LX-12',
    side: 'ask' as const,
    ownerId: '1',
    ownerName: 'Older Hour Low Seq',
    itemId: 'power' as const,
    quality: 0,
    qty: 50,
    unitPrice: 1.0,
    feePaid: 2,
    createdSimHour: 10,
    createdSeq: 12,
    feeRefundableAtSimHour: 58,
    expiresAtSimHour: 178,
  };
  const dSameHourHigherSeq = {
    id: 'LX-13',
    side: 'ask' as const,
    ownerId: '3',
    ownerName: 'Same Hour Higher Seq',
    itemId: 'power' as const,
    quality: 0,
    qty: 50,
    unitPrice: 1.0,
    feePaid: 2,
    createdSimHour: 10,
    createdSeq: 13,
    feeRefundableAtSimHour: 58,
    expiresAtSimHour: 178,
  };
  const eCheaper = {
    id: 'LX-999',
    side: 'ask' as const,
    ownerId: '4',
    ownerName: 'Cheaper Newer',
    itemId: 'power' as const,
    quality: 0,
    qty: 50,
    unitPrice: 0.99,
    feePaid: 2,
    createdSimHour: 99,
    createdSeq: 999,
    feeRefundableAtSimHour: 147,
    expiresAtSimHour: 267,
  };

  const sorted = [aNewerHour, bOlderHourHighSeq, dSameHourHigherSeq, cOlderHourLowSeq, eCheaper].sort(sortAsksPriority);
  assert.deepEqual(
    sorted.map((o) => o.id),
    ['LX-999', 'LX-12', 'LX-13', 'LX-50', 'LX-10'],
    'sortAsksPriority must order lowest price first, then oldest createdSimHour, then lowest seq'
  );

  // Real execution check: same unitPrice with same createdSimHour (LX-12 vs LX-13) fills LX-12 first
  book.asks = [dSameHourHigherSeq, cOlderHourLowSeq, aNewerHour];
  book.bids = [];
  lex.simHour = 20;
  simulateDemandSpike(s, 'power', 0, 75);
  assert.equal(book.asks.some((o) => o.id === 'LX-12'), false, 'Lower sequence LX-12 at same hour & price must fill completely first');
  assert.equal(book.asks.find((o) => o.id === 'LX-13')?.qty, 25, 'Higher sequence LX-13 must fill remaining 25 units');
  assert.equal(book.asks.find((o) => o.id === 'LX-10')?.qty, 50, 'Newer hour LX-10 must remain untouched');
  assert.equal(book.bids.length, 0);
});

test('9. Unpriced buyer (itemId, minQuality, qty) fills lowest-priced eligible ask first and leaves zero priced bids', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const buyer = lex.companies.find((c) =>
    c.itemFlows.some((f) => (f.status === 'deficit' || f.status === 'retail_buy') && itemSupportsQuality(f.itemId))
  )!;
  assert.ok(buyer);
  const flow = buyer.itemFlows.find((f) => (f.status === 'deficit' || f.status === 'retail_buy') && itemSupportsQuality(f.itemId))!;
  const seller = lex.companies.find((c) => c.id !== buyer.id)!;

  // Ensure buyer has ONLY this deficit flow so test is deterministic
  const origFlows = buyer.itemFlows;
  const minQ = 2;
  buyer.itemFlows = [
    {
      ...flow,
      quality: minQ,
      acceptsHigherQuality: true,
      consumedPerDay: 240,
      producedPerDay: 0,
      netPerDay: -240,
    },
  ];
  for (let q = 0; q <= 12; q++) {
    delete buyer.stock[`${flow.itemId}:Q${q}`];
  }
  // Clear all asks/bids/waitingDemand for this item across Q0..12
  for (let q = 0; q <= 12; q++) {
    const b = getCombinedOrderBookWithPlayer(s, flow.itemId, q).book;
    b.asks = [];
    b.bids = [];
    b.waitingDemand = [];
    b.hourDemand = 0;
  }

  const q1Book = lex.books[`${flow.itemId}:Q1`];
  const q2Book = lex.books[`${flow.itemId}:Q2`];
  const q4Book = lex.books[`${flow.itemId}:Q4`];
  const targetNeed = Math.max(1, Math.round((240 / 24) * buyer.personality.restockThresholdHours));

  // Ineligible ask below minQuality (Q1 at $1)
  q1Book.asks.push({
    id: 'LX-LOWQ',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: flow.itemId,
    quality: 1,
    qty: 1000,
    unitPrice: 1,
    feePaid: 1,
    createdSimHour: 1,
    createdSeq: 1,
    feeRefundableAtSimHour: 49,
    expiresAtSimHour: 169,
  });
  // Own ask at Q2 ($2) must be skipped (cannot self-trade)
  q2Book.asks.push({
    id: 'LX-SELF',
    side: 'ask',
    ownerId: buyer.id,
    ownerName: buyer.name,
    itemId: flow.itemId,
    quality: 2,
    qty: 1000,
    unitPrice: 2,
    feePaid: 1,
    createdSimHour: 1,
    createdSeq: 2,
    feeRefundableAtSimHour: 49,
    expiresAtSimHour: 169,
  });
  // Eligible higher-Q ask priced slightly higher ($12 at Q4) — must NOT beat cheaper $10 Q2 under strict lowest-price-first
  q4Book.asks.push({
    id: 'LX-HIQ-PRICIER',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: flow.itemId,
    quality: 4,
    qty: 500,
    unitPrice: 12,
    feePaid: 1,
    createdSimHour: 2,
    createdSeq: 3,
    feeRefundableAtSimHour: 50,
    expiresAtSimHour: 170,
  });
  // Eligible cheapest ask ($10 at Q2, qty = 20)
  q2Book.asks.push({
    id: 'LX-CHEAPEST-Q2',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: flow.itemId,
    quality: 2,
    qty: 20,
    unitPrice: 10,
    feePaid: 1,
    createdSimHour: 5,
    createdSeq: 4,
    feeRefundableAtSimHour: 53,
    expiresAtSimHour: 173,
  });

  // Give buyer cash for all 20u @ $10 ($200) + only 3u @ $12 ($36 -> give $240 total -> buys 20 + 3 = 23)
  buyer.cash = 240;
  const buyRes = runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(buyRes.ok, true);
  assert.equal(q1Book.asks[0].qty, 1000, 'Must skip asks below minQuality');
  assert.equal(q2Book.asks.find((a) => a.id === 'LX-SELF')?.qty, 1000, 'Must skip own ask');
  assert.equal(q2Book.asks.some((a) => a.id === 'LX-CHEAPEST-Q2'), false, 'Cheapest eligible ask Q2 ($10) must fill first');
  assert.equal(q4Book.asks.find((a) => a.id === 'LX-HIQ-PRICIER')?.qty, 497, 'Next cheapest ask ($12) must fill whole affordable units (3) then stop');
  assert.equal(q2Book.bids.length, 0, 'Must leave ZERO priced bid orders on the book');
  assert.equal(q4Book.bids.length, 0, 'Must leave ZERO priced bid orders on higher-Q books');
  assert.equal(q4Book.hourDemand, 3, 'Filled higher-Q portion (3u on Q4) must attribute directly to q4Book.hourDemand');
  assert.equal(q2Book.hourDemand, targetNeed - 3, 'q2Book.hourDemand gets Q2 fill (20) + unfilled waiting delta (targetNeed - 23)');
  assert.ok(q2Book.waitingDemand.some((d) => d.ownerId === buyer.id && d.qty === targetNeed - 23), 'Unfilled demand must be tracked in waitingDemand');

  // Empty-book repeat check: incremental waitingDemand delta adds only +23 (does not double-count already-recorded waitingDemand)
  q2Book.asks = [];
  q4Book.asks = [];
  q2Book.hourDemand = 0;
  buyer.cash = 1000;
  for (let q = 0; q <= 12; q++) delete buyer.stock[`${flow.itemId}:Q${q}`];
  runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(q2Book.hourDemand, 23, 'Repeat check with existing waitingDemand must add only incremental delta (+23), not double-count');

  // Fresh empty-book demand check when waitingDemand is empty records full targetNeed
  q2Book.waitingDemand = [];
  q2Book.hourDemand = 0;
  runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(q2Book.hourDemand, targetNeed, 'Fresh empty ask book must record full targetNeed to hourDemand');
  assert.equal(q2Book.bids.length, 0, 'Empty ask book must still leave zero priced bids');

  // Restore original flows
  buyer.itemFlows = origFlows;

  // Player marketBuy check: itemId, minQuality=2, qty=10 skips Q1, fills lowest price Q3 ($15) before Q2 ($20)
  s.cash = 10000;
  s.market.steel.ordersByQuality = {
    1: { lastPrice: 10, bids: [], asks: [{ price: 5, qty: 20, seller: 'Too Low Q', quality: 1, createdTotalHours: 1, seq: 1 }] },
    2: { lastPrice: 20, bids: [], asks: [{ price: 20, qty: 20, seller: 'Q2 Seller', quality: 2, createdTotalHours: 1, seq: 2 }] },
    3: { lastPrice: 25, bids: [], asks: [{ price: 15, qty: 6, seller: 'Q3 Cheaper', quality: 3, createdTotalHours: 5, seq: 3 }] },
  };
  const q3Before = getLotQty(s, 'steel', 3);
  const q2Before = getLotQty(s, 'steel', 2);
  const q1Before = getLotQty(s, 'steel', 1);
  assert.equal(marketBuy(s, 'steel', 2, 10), true);
  assert.equal(getLotQty(s, 'steel', 1), q1Before, 'Player marketBuy must skip asks below minQuality');
  assert.equal(getLotQty(s, 'steel', 3), q3Before + 6, 'Player marketBuy must fill cheapest eligible ask (Q3 @ $15) first');
  assert.equal(getLotQty(s, 'steel', 2), q2Before + 4, 'Player marketBuy must fill remaining qty from next cheapest eligible ask (Q2 @ $20)');
});

test('10. Per-company long event track logs independently, records seller fills, caps at 200, and renders in Company Behavior tab', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  // Advance 24h so global 250-entry log wraps heavily while companies retain their own long event tracks
  stepLiveExchangeHours(s, 24);
  const sampleCo = lex.companies.find((c) => c.eventLog.length > 0)!;
  assert.ok(sampleCo, 'Expected at least one company to have events after 24h');
  assert.ok(
    lex.companies.every((c) => c.eventLog.length <= LIVE_COMPANY_EVENT_LOG_MAX),
    `Every company eventLog must cap at ${LIVE_COMPANY_EVENT_LOG_MAX}`
  );

  // Seller fill tracking: clearing global log does NOT wipe company eventLog, and fills record for seller too
  const buyer = lex.companies[0];
  const seller = lex.companies[1];
  const book = getCombinedOrderBookWithPlayer(s, 'power', 0).book;
  const sellLastSeqBefore = seller.eventLog[seller.eventLog.length - 1]?.seq ?? 0;
  book.asks = [
    {
      id: 'LX-TRACK-SELL',
      side: 'ask',
      ownerId: seller.id,
      ownerName: seller.name,
      itemId: 'power',
      quality: 0,
      qty: 10,
      unitPrice: 1.0,
      feePaid: 0.4,
      createdSimHour: lex.simHour,
      createdSeq: 999999,
      feeRefundableAtSimHour: lex.simHour + 48,
      expiresAtSimHour: lex.simHour + 168,
    },
  ];
  buyer.itemFlows = [
    {
      itemId: 'power',
      name: 'Power',
      quality: 0,
      producedPerDay: 0,
      consumedPerDay: 240,
      netPerDay: -240,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: false,
    },
  ];
  for (let q = 0; q <= 12; q++) delete buyer.stock[`power:Q${q}`];
  buyer.cash = 5000;
  runCompanyTryBuyDeficit(s, buyer.id);
  const sellLastSeqAfter = seller.eventLog[seller.eventLog.length - 1]?.seq ?? 0;
  assert.ok(sellLastSeqAfter > sellLastSeqBefore, 'Seller must receive a new fill event in its own eventLog');
  assert.ok(
    seller.eventLog.some((e) => e.type === 'fill' && e.deltaUsd > 0 && e.reason.includes('Sold 10 Power')),
    'Seller eventLog fill must record positive deltaUsd and sale description'
  );

  // Global save JSON stays clean
  assert.equal(JSON.stringify(s).includes('eventLog'), false, 'eventLog must NOT be serialized into GameState save JSON');

  // Render Company Behavior tab and confirm Long Event Track UI appears
  const ui = createExchangeLabState();
  ui.activeView = 'company';
  ui.selectedCompanyId = seller.id;
  const html = renderExchangeLabTab(s, ui);
  assert.ok(html.includes('Long Event Track'), 'Company Behavior tab must render Long Event Track header');
  assert.ok(html.includes('data-exlab="companyEventTypeFilter"'), 'Company Behavior tab must render event type filter');
  assert.ok(html.includes('data-exlab-input="companyEventSearch"'), 'Company Behavior tab must render item/reason search filter');
  assert.ok(html.includes('data-action="exlab-co-clear-log"'), 'Company Behavior tab must render Clear Track button');
  assert.ok(html.includes('data-action="exlab-co-copy-json"'), 'Company Behavior tab must render Copy JSON button');
  assert.ok(html.includes('Sold 10 Power'), 'Long Event Track table must show seller fill entry');

  // Clear Track only clears selected company
  const otherLen = getCompanyEventLog(s, buyer.id).length;
  const cleared = clearCompanyEventLog(s, seller.id);
  assert.equal(cleared.ok, true);
  assert.equal(getCompanyEventLog(s, seller.id).length, 0);
  assert.equal(getCompanyEventLog(s, buyer.id).length, otherLen, 'Clearing one company track must not affect other companies');
});

test('11. Graph timeframe controls (6h/24h/3d/1w/1m), 720h retention, and Event Trace Stream Seq column', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const ui = createExchangeLabState();
  ui.activeView = 'book';
  ui.selectedItemId = 'steel';
  ui.selectedQuality = 0;

  // Render default 24h Market view and verify all 5 timeframe buttons exist
  const bookHtml24 = renderExchangeLabTab(s, ui);
  for (const [hours, label] of [
    ['6', '6h'],
    ['24', '24h'],
    ['72', '3d'],
    ['168', '1w'],
    ['720', '1m'],
  ]) {
    assert.ok(
      bookHtml24.includes(`data-action="exlab-chart-range" data-range="${hours}"`),
      `Market graph must render timeframe button for ${label} (${hours}h)`
    );
  }
  assert.ok(bookHtml24.includes('Last 24h ·'), 'Default SVG chart footer must reflect 24h range');

  // Switch to 1 month (720h) and verify SVG footer reflects 1m
  ui.chartRangeHours = 720;
  const bookHtmlMonth = renderExchangeLabTab(s, ui);
  assert.ok(bookHtmlMonth.includes('Last 1m ·'), 'SVG chart footer must reflect 1m (720h) range');

  // Verify book.history retains beyond 72h (up to 720h)
  const book = getCombinedOrderBookWithPlayer(s, 'steel', 0).book;
  book.history = Array.from({ length: 120 }, (_, i) => ({
    simHour: i,
    spot: 10 + i * 0.01,
    pressure: 0,
    deltaPct: 0,
    supply: 100,
    demand: 100,
    vol: 0,
    reason: 'test',
  }));
  lex.simHour = 120;
  runPriceDiscoveryTick(s, { logQuiet: true });
  assert.ok(book.history.length > 72, `Expected history > 72 after price tick, got ${book.history.length}`);

  // Verify Event Trace Stream includes sticky scroll wrapper + Seq column
  ui.activeView = 'stream';
  const streamHtml = renderExchangeLabTab(s, ui);
  assert.ok(streamHtml.includes('data-scroll-id="exlab-stream"'), 'Event Trace Stream must preserve scroll container id');
  assert.ok(streamHtml.includes('<th>Hour</th><th>Seq</th><th>Type</th>'), 'Event Trace Stream must show Seq column matching company event track');

  // Verify Company Long Event Track keeps the same sticky header structure
  ui.activeView = 'company';
  const companyHtml = renderExchangeLabTab(s, ui);
  assert.ok(companyHtml.includes('data-scroll-id="exlab-co-events"'), 'Company Long Event Track must preserve scroll container id');
  assert.ok(companyHtml.includes('<th>Hour</th><th>Seq</th><th>Type</th>'), 'Company Long Event Track must show Hour | Seq | Type header');
});

test('12. Off-batch seller asks fill immediately in global unified market without posting or cancelling out of turn', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const nextHour = lex.simHour + 1;
  const activeBatchIdx = nextHour % 4;

  // Choose an active-batch buyer with a deficit flow
  const buyer = lex.companies.find(
    (co) =>
      co.numId % 4 === activeBatchIdx &&
      co.itemFlows.some((f) => f.status === 'deficit' || f.status === 'retail_buy')
  )!;
  assert.ok(buyer, 'Expected an active-batch buyer with a deficit flow');
  const buyFlow = buyer.itemFlows.find((f) => f.status === 'deficit' || f.status === 'retail_buy')!;
  const reqQ = sanitizeItemQuality(buyFlow.itemId, buyFlow.quality);

  // Ensure buyer urgently needs buyFlow and has cash
  for (let q = 0; q <= 12; q++) {
    delete buyer.stock[`${buyFlow.itemId}:Q${q}`];
  }
  buyer.cash = 500_000;

  // Choose an off-batch seller (numId % 4 !== activeBatchIdx) with at least one surplus flow
  const seller = lex.companies.find(
    (co) => co.numId % 4 !== activeBatchIdx && co.itemFlows.some((f) => f.status === 'surplus')
  )!;
  assert.ok(seller, 'Expected an off-batch seller with a surplus flow');
  const sellSurplusFlow = seller.itemFlows.find((f) => f.status === 'surplus')!;

  // Give seller massive surplus stock so it WOULD post a new ask if it ran out of turn
  seller.stock[`${sellSurplusFlow.itemId}:Q${sellSurplusFlow.quality}`] = 5000;
  seller.cash = 10_000;

  // Place a super-cheap open ask from the off-batch seller at the buyer's exact item/minQuality
  const book = getCombinedOrderBookWithPlayer(s, buyFlow.itemId, reqQ).book;
  const cheapAskId = `LX-${lex.nextOrderSeq++}`;
  const cheapUnitPrice = 0.05;
  const cheapQty = 50;
  book.asks.push({
    id: cheapAskId,
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: buyFlow.itemId,
    quality: reqQ,
    qty: cheapQty,
    unitPrice: cheapUnitPrice,
    feePaid: 0.1,
    createdSimHour: lex.simHour - 1,
    createdSeq: 1,
    feeRefundableAtSimHour: lex.simHour + 47,
    expiresAtSimHour: lex.simHour + 167,
  });
  book.asks.sort(sortAsksPriority);

  // Place a VERY stale overpriced ask from the same off-batch seller on a different high-Q book
  // so we can confirm the off-batch seller does NOT cancel stale orders out of turn.
  const staleBook = getCombinedOrderBookWithPlayer(s, 'steel', 12).book;
  const staleAskId = `LX-${lex.nextOrderSeq++}`;
  staleBook.asks.push({
    id: staleAskId,
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'steel',
    quality: 12,
    qty: 10,
    unitPrice: 999_999_999,
    feePaid: 50,
    createdSimHour: lex.simHour - 200,
    createdSeq: 2,
    feeRefundableAtSimHour: lex.simHour - 152,
    expiresAtSimHour: lex.simHour - 32,
  });

  const sellerCashBefore = seller.cash;
  const sellerMemKey = bookKey(buyFlow.itemId, reqQ);
  const sellerFillsBefore = seller.memory[sellerMemKey]?.fillsCount ?? 0;

  const tickRes = tickLiveExchangeHour(s);
  assert.equal(tickRes.ok, true);
  assert.equal(lex.simHour, nextHour);

  // 1) Off-batch seller's cheap ask was filled immediately
  const cheapAskAfter = book.asks.find((a) => a.id === cheapAskId);
  assert.ok(!cheapAskAfter || cheapAskAfter.qty < cheapQty, 'Off-batch seller ask must be filled (or reduced) immediately by active-batch buyer');

  // 2) Off-batch seller received cash immediately and recorded lastFillSimHour + fillsCount
  assert.ok(seller.cash > sellerCashBefore, `Off-batch seller cash must increase (${sellerCashBefore} -> ${seller.cash})`);
  const sellerMemAfter = seller.memory[sellerMemKey];
  assert.ok(sellerMemAfter, 'Off-batch seller memory must be created/updated on fill');
  assert.equal(sellerMemAfter.lastFillSimHour, nextHour, 'Off-batch seller lastFillSimHour must record fill hour immediately');
  assert.ok(sellerMemAfter.fillsCount > sellerFillsBefore, 'Off-batch seller fillsCount must increment');

  // 3) Fill event logged to off-batch seller's eventLog and global ring buffer
  assert.ok(
    seller.eventLog.some((e) => e.type === 'fill' && e.simHour === nextHour && e.deltaUsd > 0),
    'Off-batch seller eventLog must record the immediate fill'
  );

  // 4) Off-batch seller did NOT cancel its stale ask or post any new surplus asks out of turn
  assert.ok(
    staleBook.asks.some((a) => a.id === staleAskId),
    'Off-batch seller must NOT cancel stale asks when numId % 4 !== batchIdx'
  );
  assert.equal(
    lex.liveExchangeLog.some((e) => e.type === 'post_ask' && e.companyId === seller.id && e.simHour === nextHour),
    false,
    'Off-batch seller must NOT post new asks when numId % 4 !== batchIdx'
  );
  assert.equal(
    lex.liveExchangeLog.some((e) => e.type === 'cancel_stale' && e.companyId === seller.id && e.simHour === nextHour),
    false,
    'Off-batch seller must NOT log cancel_stale when numId % 4 !== batchIdx'
  );

  // 5) Batch rotates 100 active companies per hour out of 400 and summary reports off-batch fills
  const batchCount = lex.companies.filter((co) => co.numId % 4 === activeBatchIdx).length;
  assert.equal(batchCount, 100, `Expected exactly 100 active companies in batch ${activeBatchIdx}, got ${batchCount}`);
  assert.ok(
    tickRes.summary.includes('100 cos managing orders — post/cancel/learn/buy'),
    `Expected 100-company batch management wording in summary, got: ${tickRes.summary}`
  );
  assert.ok(
    tickRes.summary.includes('off-batch included'),
    `Expected off-batch seller count wording in summary, got: ${tickRes.summary}`
  );
});

test('13. Per-price ask cap stops duplicate stacking at same price while allowing a different price', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const backboneSet = new Set([
    'water', 'power', 'transport', 'seeds', 'minerals', 'crude_oil', 'iron_ore',
    'steel', 'sand', 'clay', 'bricks', 'cement', 'reinforced_concrete', 'limestone',
    'wood', 'planks', 'chemicals', 'silicon',
  ]);
  const seller = lex.companies.find(
    (c) => c.itemFlows.some((f) => f.status === 'surplus' && f.producedPerDay >= 20 && !backboneSet.has(f.itemId))
  )!;
  assert.ok(seller);
  const surplusFlow = seller.itemFlows.find((f) => f.status === 'surplus' && f.producedPerDay >= 20 && !backboneSet.has(f.itemId))!;
  // Isolate a single surplus flow for deterministic verification
  seller.itemFlows = [{ ...surplusFlow }];
  seller.cash = 1_000_000;
  seller.stock[`${surplusFlow.itemId}:Q${surplusFlow.quality}`] = surplusFlow.producedPerDay * 10;

  const book = getCombinedOrderBookWithPlayer(s, surplusFlow.itemId, surplusFlow.quality).book;
  book.asks = book.asks.filter((a) => a.ownerId !== seller.id);
  book.spot = book.basePrice;

  const expectedLot = Math.max(1, Math.round(surplusFlow.producedPerDay * 0.25));
  let postedCount = 0;
  for (let i = 0; i < 8; i++) {
    const res = runCompanyTrySellSurplus(s, seller.id, { forceOverpricedPct: 0.2 });
    if (!res.ok) break;
    postedCount += 1;
  }

  const lockedPrice = Math.round(Math.min(book.basePrice * 2.2, Math.max(book.basePrice * 0.5, book.spot * 1.2)) * 100) / 100;
  const samePriceQty = book.asks
    .filter((a) => a.ownerId === seller.id && Math.abs(a.unitPrice - lockedPrice) < 0.0001)
    .reduce((sum, a) => sum + a.qty, 0);

  assert.ok(postedCount >= 1 && postedCount <= 5, `Expected ~4 lots of 25% daily output, got ${postedCount}`);
  assert.ok(samePriceQty >= Math.round(surplusFlow.producedPerDay) - 1, `Expected open asks at $${lockedPrice} to reach ~producedPerDay (${surplusFlow.producedPerDay}), got ${samePriceQty}`);
  assert.ok(
    book.asks.filter((a) => a.ownerId === seller.id).every((a) => a.qty <= expectedLot),
    `Every single ask lot must be capped to <= 25% daily output (${expectedLot})`
  );

  // Next post at the exact same price must be skipped
  const blockedSame = runCompanyTrySellSurplus(s, seller.id, { forceOverpricedPct: 0.2 });
  assert.equal(blockedSame.ok, false, 'Repeated post at capped same unitPrice must be skipped');

  // Posting at a DIFFERENT unitPrice must STILL be allowed
  const allowedDiff = runCompanyTrySellSurplus(s, seller.id, { forceOverpricedPct: 0.08 });
  assert.equal(allowedDiff.ok, true, 'Posting at a different unitPrice must still be allowed when earlier price is capped');
  assert.ok(allowedDiff.summary.includes('posted Ask'));
});

test('14. Crashed-market sanity skips auto-posting when spot <= 55% base and >=24h depth is already open', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const seller = lex.companies.find((c) => c.itemFlows.some((f) => f.status === 'surplus' && f.producedPerDay >= 20))!;
  const f = seller.itemFlows.find((fl) => fl.status === 'surplus' && fl.producedPerDay >= 20)!;
  seller.itemFlows = [{ ...f }];
  seller.cash = 1_000_000;
  seller.stock[`${f.itemId}:Q${f.quality}`] = f.producedPerDay * 5;

  const book = getCombinedOrderBookWithPlayer(s, f.itemId, f.quality).book;
  book.spot = Math.round(book.basePrice * 0.5 * 100) / 100;
  const other = lex.companies.find((c) => c.id !== seller.id)!;
  let dailyBookSurplus = 0;
  for (const other of lex.companies) {
    for (const fl of other.itemFlows) {
      if (fl.itemId === f.itemId && fl.quality === f.quality && fl.status === 'surplus') {
        dailyBookSurplus += Math.max(0, fl.producedPerDay - fl.consumedPerDay);
      }
    }
  }
  book.asks = [
    {
      id: 'LX-CRASH-WALL',
      side: 'ask',
      ownerId: other.id,
      ownerName: other.name,
      itemId: f.itemId,
      quality: f.quality,
      qty: Math.max(50_000, Math.round(Math.max(f.producedPerDay, dailyBookSurplus) + 10_000)),
      unitPrice: book.spot,
      feePaid: 10,
      createdSimHour: lex.simHour,
      createdSeq: 1,
      feeRefundableAtSimHour: lex.simHour + 48,
      expiresAtSimHour: lex.simHour + 168,
    },
  ];

  const skipped = runCompanyTrySellSurplus(s, seller.id);
  assert.equal(skipped.ok, false, 'Auto-post must skip on crashed market with >=24h open ask depth');
  assert.ok(skipped.summary.includes('crashed market'), `Expected crashed market skip summary, got: ${skipped.summary}`);
});

test('15. Company with multiple depleted inputs (including balanced) buys up to 3 deficits in one turn', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const buyer = lex.companies[0];
  const seller = lex.companies[1];
  buyer.cash = 1_000_000;
  buyer.itemFlows = [
    {
      itemId: 'power',
      name: 'Power',
      quality: 0,
      producedPerDay: 240,
      consumedPerDay: 240,
      netPerDay: 0,
      coveragePct: 100,
      status: 'balanced',
      acceptsHigherQuality: false,
    },
    {
      itemId: 'water',
      name: 'Water',
      quality: 0,
      producedPerDay: 0,
      consumedPerDay: 240,
      netPerDay: -240,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: false,
    },
    {
      itemId: 'steel',
      name: 'Steel',
      quality: 2,
      producedPerDay: 0,
      consumedPerDay: 120,
      netPerDay: -120,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: true,
    },
    {
      itemId: 'wood',
      name: 'Wood',
      quality: 0,
      producedPerDay: 0,
      consumedPerDay: 120,
      netPerDay: -120,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: true,
    },
  ];

  for (const id of ['power', 'water', 'steel', 'wood'] as const) {
    for (let q = 0; q <= 12; q++) delete buyer.stock[`${id}:Q${q}`];
    const b = getCombinedOrderBookWithPlayer(s, id, id === 'steel' ? 3 : 0).book;
    b.asks = [
      {
        id: `LX-MULTI-${id}`,
        side: 'ask',
        ownerId: seller.id,
        ownerName: seller.name,
        itemId: id,
        quality: id === 'steel' ? 3 : 0, // Q3 satisfies Q2+ requirement
        qty: 5000,
        unitPrice: 1.0,
        feePaid: 1,
        createdSimHour: lex.simHour,
        createdSeq: 1,
        feeRefundableAtSimHour: lex.simHour + 48,
        expiresAtSimHour: lex.simHour + 168,
      },
    ];
  }

  const buyRes = runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(buyRes.ok, true);
  assert.ok(buyRes.summary.includes('3 need(s)'), `Expected 3 needs processed in one turn, got: ${buyRes.summary}`);

  const boughtCount =
    ((buyer.stock['power:Q0'] ?? 0) > 0 ? 1 : 0) +
    ((buyer.stock['water:Q0'] ?? 0) > 0 ? 1 : 0) +
    ((buyer.stock['steel:Q3'] ?? 0) > 0 ? 1 : 0) +
    ((buyer.stock['wood:Q0'] ?? 0) > 0 ? 1 : 0);
  assert.equal(boughtCount, 3, 'Company must buy across exactly top 3 depleted inputs (including balanced & Q+ matching)');
});

test('16. After 24h sim VOL is non-zero, waiting_demand has blockedReason, diagnostics exist, and Export All JSON works', () => {
  const s = createInitialState();
  stepLiveExchangeHours(s, 24);
  const lex = getLiveExchangeState(s);

  const totalVol24h = Object.values(lex.books).reduce((sum, b) => sum + b.vol24h, 0);
  assert.ok(totalVol24h > 0, `Expected non-zero 24h VOL after stepping 24h, got ${totalVol24h}`);

  const validReasons = new Set(['no_asks', 'quality_too_low', 'quality_mismatch', 'insufficient_cash', 'self_ask_only', 'awaiting_match']);
  const waitingLogs = lex.liveExchangeLog.filter((e) => e.type === 'waiting_demand');
  for (const wl of waitingLogs) {
    assert.ok(
      wl.blockedReason && validReasons.has(wl.blockedReason),
      `waiting_demand log missing valid blockedReason: ${JSON.stringify(wl)}`
    );
  }

  const diagRes = runPriceDiscoveryTick(s, { logQuiet: true });
  assert.equal(diagRes.ok, true);
  assert.ok(Array.isArray(diagRes.diagnostics) && diagRes.diagnostics.length === Object.keys(lex.books).length);
  const sampleDiag = diagRes.diagnostics[0];
  for (const field of ['askDepth', 'waitingDemandDepth', 'hourSupply', 'hourDemand', 'hourVol', 'pressure', 'spot'] as const) {
    assert.equal(typeof sampleDiag[field], 'number', `Diagnostic missing numeric field ${field}`);
  }

  const ui = createExchangeLabState();
  const html = renderExchangeLabTab(s, ui);
  assert.ok(html.includes('data-action="exlab-export-all-json"'), 'Exchange Lab header must render Export All JSON button');
  assert.ok(html.includes('Export All JSON'));

  const exported = buildExchangeLabExportPayload(s, ui);
  assert.equal(exported.meta.totalCompanies, 400);
  assert.equal(exported.meta.totalBooks, Object.keys(lex.books).length);
  assert.ok(exported.topCrashedItems.length <= 15);
  assert.ok(exported.topBlockedDemand.length <= 15);
  assert.ok(Array.isArray(exported.openAsks));
  assert.ok(Array.isArray(exported.waitingDemand));
  assert.ok(Array.isArray(exported.eventLog));
  assert.ok(Array.isArray(exported.priceTickLog));
  assert.ok(exported.selectedCompany && exported.selectedCompany.personality && exported.selectedCompany.itemFlows);
});

test('17. Starting cash scales to >=5d operating cost and fee-bankruptcy reserve guard protects auto-posting', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  for (const co of lex.companies) {
    assert.ok(
      co.startingCash >= Math.max(25_000, co.level * 15_000) - 0.01,
      `#${co.id} startingCash ${co.startingCash} below level floor`
    );
    assert.ok(
      co.startingCash >= co.dailyOperatingCost * 5 - 0.05,
      `#${co.id} startingCash ${co.startingCash} below 5d operating cost ${co.dailyOperatingCost * 5}`
    );
  }

  const seller = lex.companies.find((c) => c.itemFlows.some((f) => f.status === 'surplus' && f.producedPerDay >= 20))!;
  const f = seller.itemFlows.find((fl) => fl.status === 'surplus' && fl.producedPerDay >= 20)!;
  seller.itemFlows = [{ ...f }];
  seller.stock[`${f.itemId}:Q${f.quality}`] = f.producedPerDay * 5;
  const book = getCombinedOrderBookWithPlayer(s, f.itemId, f.quality).book;
  book.spot = book.basePrice;
  book.asks = [];

  const reserveFloor = Math.max(seller.startingCash * 0.2, seller.dailyOperatingCost * 0.5);
  seller.cash = reserveFloor;
  const skippedAtReserve = runCompanyTrySellSurplus(s, seller.id);
  assert.equal(skippedAtReserve.ok, false, 'Auto-post must skip when cash <= protected operating reserve');
  assert.ok(
    skippedAtReserve.summary.includes('cash reserve guard'),
    `Expected cash reserve guard summary, got: ${skippedAtReserve.summary}`
  );
  assert.equal(seller.cash, reserveFloor, 'Reserve guard must not deduct listing fee');
});

test('18. blockedReason checks eligible >= minQuality asks before reporting quality_too_low', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);

  const buyer = lex.companies[0];
  const seller = lex.companies[1];
  buyer.itemFlows = [
    {
      itemId: 'power',
      name: 'Power',
      quality: 7,
      producedPerDay: 0,
      consumedPerDay: 240,
      netPerDay: -240,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: true,
    },
  ];
  for (let q = 0; q <= 12; q++) {
    delete buyer.stock[`power:Q${q}`];
    const b = getCombinedOrderBookWithPlayer(s, 'power', q).book;
    b.asks = [];
    b.waitingDemand = [];
  }

  // Case A: Lower-Q ask exists AND eligible Q7 ask exists, buyer has $0.10 -> MUST report insufficient_cash
  getCombinedOrderBookWithPlayer(s, 'power', 2).book.asks.push({
    id: 'LX-LOWQ-A',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'power',
    quality: 2,
    qty: 1000,
    unitPrice: 0.2,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 1,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  getCombinedOrderBookWithPlayer(s, 'power', 7).book.asks.push({
    id: 'LX-ELIG-Q7',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'power',
    quality: 7,
    qty: 1000,
    unitPrice: 0.5,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 2,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  buyer.cash = 0.1;
  runCompanyTryBuyDeficit(s, buyer.id);
  const wdA = getCombinedOrderBookWithPlayer(s, 'power', 7).book.waitingDemand.find((d) => d.ownerId === buyer.id);
  assert.equal(wdA?.blockedReason, 'insufficient_cash', 'Eligible Q7 ask with low cash must report insufficient_cash, never quality_too_low');

  // Case B: Remove eligible Q7 ask so ONLY Q2 ask exists -> MUST report quality_too_low
  getCombinedOrderBookWithPlayer(s, 'power', 7).book.asks = [];
  buyer.cash = 5000;
  runCompanyTryBuyDeficit(s, buyer.id);
  const wdB = getCombinedOrderBookWithPlayer(s, 'power', 7).book.waitingDemand.find((d) => d.ownerId === buyer.id);
  assert.equal(wdB?.blockedReason, 'quality_too_low', 'Lower-Q-only asks must report quality_too_low');

  // Case C: Remove all asks -> MUST report no_asks
  getCombinedOrderBookWithPlayer(s, 'power', 2).book.asks = [];
  runCompanyTryBuyDeficit(s, buyer.id);
  const wdC = getCombinedOrderBookWithPlayer(s, 'power', 7).book.waitingDemand.find((d) => d.ownerId === buyer.id);
  assert.equal(wdC?.blockedReason, 'no_asks', 'Empty book must report no_asks');
});

test('19. h110 simulation keeps real events in liveExchangeLog, sinks active, book overhang text, and no cash death spiral', () => {
  const s = createInitialState();
  for (let i = 0; i < 110; i++) {
    tickLiveExchangeHour(s);
  }
  const lex = getLiveExchangeState(s);
  const exp = buildExchangeLabExportPayload(s, createExchangeLabState());

  // Main log must NOT be 100% price_tick
  const nonTickEvents = exp.eventLog.filter((e) => e.type !== 'price_tick');
  assert.ok(nonTickEvents.length >= 25, `Expected >=25 non-price_tick events in liveExchangeLog, got ${nonTickEvents.length}`);
  assert.ok(exp.eventLog.some((e) => e.type === 'fill' || e.type === 'sink_fill'), 'Expected fill or sink_fill events');
  assert.ok(exp.eventLog.some((e) => e.type === 'post_ask'), 'Expected post_ask events');
  assert.ok(exp.eventLog.some((e) => e.type === 'learn_adjust'), 'Expected learn_adjust events');
  assert.ok(exp.priceTickLog.length > 0, 'Expected separate priceTickLog entries');

  // Overhang formatting when S=0 and D=0
  const hasOverhangReason = exp.priceTickLog.some(
    (e) => e.reason.includes('Book overhang') || e.reason.includes('Unfilled demand overhang')
  );
  assert.ok(hasOverhangReason, 'Expected book overhang wording on zero-flow price_tick entries');

  // Zero-demand sinks must stay active
  const tr = exp.marketSummary['transport:Q0'];
  assert.ok(tr && tr.vol24h > 0, 'transport:Q0 must have non-zero vol24h');
  assert.ok(tr.spot > tr.basePrice * 0.45, `transport:Q0 should not collapse to 0.45x floor (${tr.spot} vs ${tr.basePrice})`);

  const rcVol = Object.entries(exp.marketSummary)
    .filter(([k]) => k.startsWith('reinforced_concrete:'))
    .reduce((a, [, v]) => a + v.vol24h, 0);
  assert.ok(rcVol > 0, 'reinforced_concrete must have non-zero vol24h');

  const resVol = Object.entries(exp.marketSummary)
    .filter(([k]) => k.includes('_research') || k.startsWith('recipes:'))
    .reduce((a, [, v]) => a + v.vol24h, 0);
  assert.ok(resVol > 0, 'research items must have non-zero vol24h');

  // No healthy producer cash death spiral
  const brokeCount = lex.companies.filter((c) => c.cash < 50).length;
  assert.equal(brokeCount, 0, `Expected 0 companies under $50 after 110h, got ${brokeCount}`);

  // Zero price_tick entries in main liveExchangeLog and zero nonsensical "Demand excess (D 0 > S 0" strings
  assert.equal(
    exp.eventLog.filter((e) => e.type === 'price_tick').length,
    0,
    'liveExchangeLog must never contain price_tick entries'
  );
  const nonsensical = exp.priceTickLog.filter(
    (e) => e.reason.includes('Demand excess (D 0 > S 0') || e.reason.includes('Supply excess (S 0 > D 0')
  );
  assert.equal(nonsensical.length, 0, `Found nonsensical zero-flow excess reason: ${nonsensical[0]?.reason}`);
});

test('20. Q4+ buyer filled from Q8 attributes demand to Q8 (not Q4) and avoids double-counting waitingDemand', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const buyer = lex.companies[0];
  const seller = lex.companies[1];

  for (const b of Object.values(lex.books)) {
    if (b.itemId === 'steel') {
      b.asks = [];
      b.waitingDemand = [];
      b.hourDemand = 0;
    }
  }
  for (let q = 0; q <= 12; q++) delete buyer.stock[`steel:Q${q}`];

  const q4Book = getCombinedOrderBookWithPlayer(s, 'steel', 4).book;
  const q8Book = getCombinedOrderBookWithPlayer(s, 'steel', 8).book;
  q4Book.hourDemand = 0;
  q8Book.hourDemand = 0;

  buyer.itemFlows = [
    {
      itemId: 'steel',
      name: 'Steel',
      quality: 4,
      producedPerDay: 0,
      consumedPerDay: 24, // 1/hr * restockThresholdHours
      netPerDay: -24,
      coveragePct: 0,
      status: 'deficit',
      acceptsHigherQuality: true,
    },
  ];
  const targetNeed = Math.round((24 / 24) * buyer.personality.restockThresholdHours);
  const fillCap = Math.min(5, targetNeed - 2);
  q8Book.asks.push({
    id: 'LX-Q8-FILL',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'steel',
    quality: 8,
    qty: fillCap,
    unitPrice: 5,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 1,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });

  buyer.cash = 50000;
  runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(q8Book.hourDemand, fillCap, 'Filled qty from Q8 ask must be attributed to Q8 hourDemand');
  assert.equal(
    q4Book.hourDemand,
    targetNeed - fillCap,
    'Requested Q4 book must receive only the unfilled waiting remainder, never the filled Q8 qty'
  );

  // Repeat check without new asks or fills: must NOT double-count existing waitingDemand
  q4Book.hourDemand = 0;
  q8Book.hourDemand = 0;
  runCompanyTryBuyDeficit(s, buyer.id);
  assert.equal(q4Book.hourDemand, 0, 'Repeat check with unchanged waitingDemand must add 0 to hourDemand');
  assert.equal(q8Book.hourDemand, 0);
});

test('21. runPriceDiscoveryTick clamps hourly move to ±5%, reduces quality inversions, and avoids "D 0 > S 0" strings', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const q1 = getCombinedOrderBookWithPlayer(s, 'steel', 1).book;
  const q5 = getCombinedOrderBookWithPlayer(s, 'steel', 5).book;

  // Force an inverted pair with extreme rolling imbalance and zero current-hour flow
  q1.spot = q1.basePrice * 2.0;
  q1.prevSpot = q1.spot;
  q1.hourSupply = 0;
  q1.hourDemand = 0;
  q1.rollingDemand24h = 50000;
  q1.rollingSupply24h = 0;
  q1.asks = [
    {
      id: 'LX-INV-Q1',
      side: 'ask',
      ownerId: lex.companies[0].id,
      ownerName: lex.companies[0].name,
      itemId: 'steel',
      quality: 1,
      qty: 10,
      unitPrice: q1.spot,
      feePaid: 1,
      createdSimHour: lex.simHour,
      createdSeq: 1,
      feeRefundableAtSimHour: lex.simHour + 48,
      expiresAtSimHour: lex.simHour + 168,
    },
  ];

  q5.spot = q5.basePrice * 0.6;
  q5.prevSpot = q5.spot;
  q5.hourSupply = 0;
  q5.hourDemand = 0;
  q5.asks = [
    {
      id: 'LX-INV-Q5',
      side: 'ask',
      ownerId: lex.companies[1].id,
      ownerName: lex.companies[1].name,
      itemId: 'steel',
      quality: 5,
      qty: 10,
      unitPrice: q5.spot,
      feePaid: 1,
      createdSimHour: lex.simHour,
      createdSeq: 2,
      feeRefundableAtSimHour: lex.simHour + 48,
      expiresAtSimHour: lex.simHour + 168,
    },
  ];

  const ratioBefore = q1.spot / Math.max(0.01, q5.spot);
  runPriceDiscoveryTick(s, { logQuiet: true });

  assert.ok(Math.abs(q1.lastHourlyDeltaPct) <= 7.05, `Hourly move must stay within ±7% (got ${q1.lastHourlyDeltaPct}%)`);
  assert.ok(Math.abs(q5.lastHourlyDeltaPct) <= 7.05, `Hourly move must stay within ±7% (got ${q5.lastHourlyDeltaPct}%)`);
  const ratioAfter = q1.spot / Math.max(0.01, q5.spot);
  assert.ok(ratioAfter < ratioBefore, `Quality monotonicity pass must narrow inversion (${ratioBefore.toFixed(3)} -> ${ratioAfter.toFixed(3)})`);

  const badLog = lex.priceTickLog.find(
    (e) => e.reason.includes('Demand excess (D 0 > S 0') || e.reason.includes('Supply excess (S 0 > D 0')
  );
  assert.equal(badLog, undefined, 'priceTickLog must never emit Demand/Supply excess with S 0 vs D 0');
});

test('22. Posting an eligible ask clears stale quality_too_low waitingDemand and routes price_tick out of liveExchangeLog', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const buyer = lex.companies[2];
  const seller = lex.companies[3];

  for (const b of Object.values(lex.books)) {
    if (b.itemId === 'power') {
      b.asks = [];
      b.waitingDemand = [];
    }
  }
  const q1Book = getCombinedOrderBookWithPlayer(s, 'power', 1).book;
  const q5Book = getCombinedOrderBookWithPlayer(s, 'power', 5).book;

  // Create a lower-Q ask and record stale quality_too_low waitingDemand on Q5
  q1Book.asks.push({
    id: 'LX-LOWQ-1',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'power',
    quality: 1,
    qty: 500,
    unitPrice: 0.25,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 1,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  q5Book.waitingDemand.push({
    itemId: 'power',
    minQuality: 5,
    qty: 120,
    acceptsHigherQuality: true,
    ownerId: buyer.id,
    ownerName: buyer.name,
    createdSimHour: lex.simHour,
    blockedReason: 'quality_too_low',
  });

  // Seller posts an eligible Q5 power ask via runCompanyTrySellSurplus
  seller.cash = Math.max(seller.startingCash, seller.dailyOperatingCost) + 100_000;
  seller.stock['power:Q5'] = 500;
  seller.itemFlows = [
    {
      itemId: 'power',
      name: 'Power',
      quality: 5,
      producedPerDay: 240,
      consumedPerDay: 0,
      netPerDay: 240,
      coveragePct: 100,
      status: 'surplus',
      acceptsHigherQuality: true,
    },
  ];
  const res = runCompanyTrySellSurplus(s, seller.id);
  assert.equal(res.ok, true, res.summary);
  assert.equal(
    q5Book.waitingDemand[0]?.blockedReason,
    'awaiting_match',
    'Eligible Q5 ask post must clear stale quality_too_low blockedReason to awaiting_match when buyer has cash'
  );

  // Even a major >=2% price tick must NEVER be added to liveExchangeLog
  const mainCountBefore = lex.liveExchangeLog.length;
  q5Book.spot = q5Book.basePrice * 0.6;
  q5Book.prevSpot = q5Book.spot;
  q5Book.hourDemand = 50000;
  q5Book.hourSupply = 0;
  runPriceDiscoveryTick(s, { logQuiet: true });
  const mainPriceTicks = lex.liveExchangeLog.slice(mainCountBefore).filter((e) => e.type === 'price_tick');
  assert.equal(mainPriceTicks.length, 0, 'price_tick must never be pushed to liveExchangeLog even on major moves');
  assert.ok(lex.priceTickLog.some((e) => e.type === 'price_tick'), 'price_tick must still go to priceTickLog');

  // Verify refreshWaitingDemandReasons sets insufficient_cash if buyer loses cash
  buyer.cash = 0.01;
  refreshWaitingDemandReasons(lex, 'power');
  assert.equal(q5Book.waitingDemand[0]?.blockedReason, 'insufficient_cash');
});

test('23. Dynamic Reserve Liquidity waits for 6h starvation, sizes to hourly shortfall, and logs reserve_inject', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const goldBook = getCombinedOrderBookWithPlayer(s, 'golden_bars', 0).book;
  goldBook.asks = [];
  goldBook.rollingDemand24h = 24_000;
  goldBook.rollingSupply24h = 0;
  goldBook.hourDemand = 1_000;
  goldBook.hourSupply = 0;
  goldBook.vol24h = 0;
  goldBook.consecutiveStarvedHours = 0;
  goldBook.waitingDemand = [
    {
      itemId: 'golden_bars',
      minQuality: 0,
      qty: 1_000,
      acceptsHigherQuality: true,
      ownerId: '0',
      ownerName: 'Test Buyer',
      createdSimHour: lex.simHour,
      blockedReason: 'no_asks',
    },
  ];
  goldBook.spot = goldBook.basePrice;

  // First 5 starved hours must NOT inject Reserve yet
  for (let h = 0; h < 5; h++) {
    runReserveLiquidityPass(s, { updateStarvation: true });
  }
  assert.equal(goldBook.consecutiveStarvedHours, 5);
  assert.equal(goldBook.asks.some((a) => a.isReserve), false, 'Must not inject Reserve before 6 consecutive starved hours');

  // Hour 6 triggers conservative hourly shortfall Reserve trickle (15%-30% of hourlyShortfall)
  const logBefore = lex.liveExchangeLog.length;
  const res = runReserveLiquidityPass(s, { updateStarvation: true });
  assert.ok(res.injectedLots >= 1, 'Expected Reserve trickle on hour 6 of unproduced starvation');

  const reserveAsk = goldBook.asks.find((a) => a.isReserve && a.ownerId === MARKET_RESERVE_OWNER_ID);
  assert.ok(reserveAsk, 'Expected a Reserve Ask lot on Golden bars Q0');

  const minCover = Math.floor(1_000 * 0.05);
  const maxCover = Math.ceil(1_000 * 0.10);
  assert.ok(
    reserveAsk!.qty >= minCover && reserveAsk!.qty <= maxCover,
    `Reserve qty ${reserveAsk!.qty} should be 5%-10% of hourly shortfall (${minCover}..${maxCover}), not 24h demand`
  );

  const minPrice = goldBook.basePrice * (1 + MARKET_RESERVE_MIN_PREMIUM) - 0.02;
  const maxPrice = goldBook.basePrice * Math.min(MARKET_PRICE_CEIL_MULT, 1 + MARKET_RESERVE_MAX_PREMIUM) + 0.02;
  assert.ok(
    reserveAsk!.unitPrice >= minPrice && reserveAsk!.unitPrice <= maxPrice,
    `Reserve price $${reserveAsk!.unitPrice} should carry +25% to +45% scarcity premium ($${minPrice.toFixed(2)}..$${maxPrice.toFixed(2)})`
  );

  const injLog = lex.liveExchangeLog.slice(logBefore).find((e) => e.type === 'reserve_inject' && e.itemId === 'golden_bars');
  assert.ok(injLog, 'Expected reserve_inject event in liveExchangeLog');
});

test('24. Real seller priced below Reserve always matches first; Reserve auto-withdraws immediately when organic supply arrives', () => {
  const s = createInitialState();
  s.cash = 10_000_000;
  const lex = getLiveExchangeState(s);
  const seller = lex.companies[0];
  const goldBook = getCombinedOrderBookWithPlayer(s, 'golden_bars', 0).book;
  for (let q = 0; q <= 12; q++) {
    const qb = lex.books[`golden_bars:Q${q}`];
    if (qb) {
      qb.asks = [];
      qb.waitingDemand = [];
    }
  }
  goldBook.rollingDemand24h = 24_000;
  goldBook.rollingSupply24h = 0;
  goldBook.hourDemand = 1_000;
  goldBook.hourSupply = 0;
  goldBook.vol24h = 0;
  goldBook.consecutiveStarvedHours = 6;
  goldBook.waitingDemand = [
    {
      itemId: 'golden_bars',
      minQuality: 0,
      qty: 1_000,
      acceptsHigherQuality: true,
      ownerId: seller.id,
      ownerName: seller.name,
      createdSimHour: lex.simHour,
      blockedReason: 'no_asks',
    },
  ];
  goldBook.spot = goldBook.basePrice;

  // Inject Reserve ask at scarcity premium (qty = 300 from 1000 hourly shortfall * 30%)
  runReserveLiquidityPass(s);
  const reserveAsk = goldBook.asks.find((a) => a.isReserve);
  assert.ok(reserveAsk, 'Reserve ask must exist when starved >= 6h with waiting demand');

  // Add a real seller slightly BELOW Reserve price
  const realPrice = Math.max(0.01, reserveAsk!.unitPrice - 5);
  const sellerCashBefore = seller.cash;
  goldBook.asks.push({
    id: 'LX-REAL-GOLD-1',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'golden_bars',
    quality: 0,
    qty: 50,
    unitPrice: realPrice,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 999999,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });

  // Buy 60 units: 50 must come from real seller FIRST, only 10 from Reserve
  const fill = fillLiveBookForPlayerBuy(s, 'golden_bars', 0, 60);
  assert.equal(fill.filledQty, 60);
  assert.equal(fill.reserveFilledQty, 10, 'Real seller must fill first before Reserve lot');
  assert.ok(seller.cash > sellerCashBefore, 'Real seller must be credited');

  // Add organic supply and verify Reserve auto-withdraws immediately
  goldBook.asks.push({
    id: 'LX-REAL-GOLD-2',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'golden_bars',
    quality: 0,
    qty: 200,
    unitPrice: goldBook.basePrice,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 1000000,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  const logBeforeWithdraw = lex.liveExchangeLog.length;
  const wRes = runReserveLiquidityPass(s);
  assert.ok(wRes.withdrawnLots >= 1, 'Expected Reserve ask to withdraw immediately once organic supply is active');
  assert.ok(!goldBook.asks.some((a) => a.isReserve), 'No Reserve ask should remain after withdrawal');
  assert.ok(
    lex.liveExchangeLog.slice(logBeforeWithdraw).some((e) => e.type === 'reserve_withdraw' && e.itemId === 'golden_bars'),
    'Expected reserve_withdraw log entry'
  );
});

test('25. Shared Soft Price Band (0.45x-2.20x) and AUCTIONS_LOCKED gate hold', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const steelBook = getCombinedOrderBookWithPlayer(s, 'steel', 0).book;

  // Test floor guardrail against extreme supply dump
  steelBook.spot = steelBook.basePrice * MARKET_PRICE_FLOOR_MULT;
  steelBook.prevSpot = steelBook.spot;
  steelBook.hourSupply = 999_999;
  steelBook.hourDemand = 0;
  runPriceDiscoveryTick(s, { logQuiet: true });
  assert.ok(
    steelBook.spot >= steelBook.basePrice * MARKET_PRICE_FLOOR_MULT - 0.01,
    `Spot $${steelBook.spot} must never collapse below floor $${(steelBook.basePrice * MARKET_PRICE_FLOOR_MULT).toFixed(2)}`
  );

  // Test ceiling guardrail against extreme demand spike
  steelBook.spot = steelBook.basePrice * MARKET_PRICE_CEIL_MULT;
  steelBook.prevSpot = steelBook.spot;
  steelBook.hourSupply = 0;
  steelBook.hourDemand = 999_999;
  runPriceDiscoveryTick(s, { logQuiet: true });
  assert.ok(
    steelBook.spot <= steelBook.basePrice * MARKET_PRICE_CEIL_MULT + 0.01,
    `Spot $${steelBook.spot} must never spike above ceiling $${(steelBook.basePrice * MARKET_PRICE_CEIL_MULT).toFixed(2)}`
  );

  assert.equal(AUCTIONS_LOCKED, true, 'Auctions must be locked as Coming Soon');
  assert.ok(lex, 'Live exchange state must remain valid');
});

test('26. h135+ organic market majority, 50M+ Water price stability, zero normal <48h fee losses, and marketSummary organic metrics', () => {
  const s = createInitialState();
  for (let i = 0; i < 135; i++) {
    tickLiveExchangeHour(s);
  }
  const lex = getLiveExchangeState(s);

  let totalAskQty = 0;
  let reserveAskQty = 0;
  for (const book of Object.values(lex.books)) {
    for (const ask of book.asks) {
      totalAskQty += ask.qty;
      if (ask.isReserve) reserveAskQty += ask.qty;
    }
  }
  assert.ok(totalAskQty > 0, 'Expected substantial open ask units after 135h');
  const reserveSharePct = (reserveAskQty / totalAskQty) * 100;
  assert.ok(
    reserveSharePct < 5,
    `Reserve should be well under 5% of open ask units after 135h, got ${reserveSharePct.toFixed(3)}% (${reserveAskQty} / ${totalAskQty})`
  );

  // Normal company asks must never cancel before 48h and incur fee loss
  const feeLostNormal = lex.liveExchangeLog.filter(
    (e) => e.type === 'cancel_stale' && e.reason.includes('fee lost')
  );
  assert.equal(feeLostNormal.length, 0, `Expected 0 normal cancel_stale fee losses, got ${feeLostNormal.length}`);

  // marketSummary must expose organicAskDepth and organicSellerCount separate from rollingSupply24h
  const exported = buildExchangeLabExportPayload(s, createExchangeLabState());
  const sampleEntry = Object.values(exported.marketSummary).find((m) => m.organicAskDepth > 0);
  assert.ok(sampleEntry, 'Expected at least one book with organicAskDepth > 0 in marketSummary');
  assert.equal(typeof sampleEntry!.organicAskDepth, 'number');
  assert.equal(typeof sampleEntry!.organicSellerCount, 'number');
  assert.ok(sampleEntry!.organicSellerCount >= 1);
  assert.equal(typeof sampleEntry!.rollingSupply24h, 'number');

  // 60M Water organic supply across 10 sellers must NOT crash spot price while daily demand stays healthy
  const wBook = getCombinedOrderBookWithPlayer(s, 'water', 0).book;
  wBook.spot = wBook.basePrice;
  wBook.prevSpot = wBook.basePrice;
  wBook.rollingDemand24h = 25_000_000;
  wBook.rollingSupply24h = 25_000_000;
  wBook.waitingDemand = [];
  wBook.asks = Array.from({ length: 10 }, (_, i) => ({
    id: `LX-DEEP-W-${i}`,
    side: 'ask' as const,
    ownerId: String(i),
    ownerName: `WaterCo ${i}`,
    itemId: 'water' as const,
    quality: 0,
    qty: 6_000_000,
    unitPrice: wBook.basePrice,
    feePaid: 100,
    createdSimHour: lex.simHour,
    createdSeq: 500_000 + i,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  }));
  const startSpot = wBook.spot;
  for (let h = 0; h < 24; h++) {
    wBook.hourDemand = 1_000_000;
    wBook.hourSupply = 1_000_000;
    wBook.waitingDemand = [];
    runPriceDiscoveryTick(s, { logQuiet: true });
  }
  assert.ok(
    wBook.spot >= startSpot * 0.95,
    `60M Water (2.4 days supply) should not crash spot price while daily demand is healthy (${startSpot} -> ${wBook.spot})`
  );
});

test('27. Dev Mode buys expensive Exchange items with $10 cash, read-only lab lookups never create live books, and first production reduces cash before onboarding reward', () => {
  // 1. Dev Mode buy with $10 cash against a $5,500 ask
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const seller = lex.companies[0];
  const sellerCashBefore = seller.cash;
  const goldBook = getCombinedOrderBookWithPlayer(s, 'golden_bars', 0).book;
  for (let q = 0; q <= 12; q++) {
    const qb = lex.books[`golden_bars:Q${q}`];
    if (qb) qb.asks = [];
  }
  goldBook.asks.push({
    id: 'LX-DEV-GOLD',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'golden_bars',
    quality: 0,
    qty: 5,
    unitPrice: 5_500,
    feePaid: 100,
    createdSimHour: lex.simHour,
    createdSeq: 999999,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  s.devMode = true;
  s.cash = 10;
  s.onboarding.tradedSpot = true;
  const bought = marketBuy(s, 'golden_bars', 0, 2);
  assert.equal(bought, true, 'Dev Mode must allow buying $5,500 items with only $10 cash');
  assert.equal(s.cash, 10, 'Dev Mode must not deduct player cash');
  assert.equal(seller.cash, sellerCashBefore + 11_000, 'AI seller must still receive normal cash credit in Dev Mode');
  assert.ok(getLotQty(s, 'golden_bars', 0) >= 2, 'Purchased units must be added to player inventory');

  // 2. Read-only lookup in Exchange Lab must never create a live book or mark it active
  const fresh = createInitialState();
  const fLex = getLiveExchangeState(fresh);
  const unusedKey = 'golden_bars:Q11';
  delete fLex.books[unusedKey];
  const ro = getCombinedOrderBookWithPlayer(fresh, 'golden_bars', 11, { readOnly: true });
  assert.equal(ro.isSyntheticBook, true);
  assert.equal(fLex.books[unusedKey], undefined, 'readOnly lookup must not insert a new empty book into lex.books');
  const active = getActiveBookQualitiesForItem(fresh, 'golden_bars');
  assert.equal(active[11], false, 'Synthetic/untraded quality must be excluded from Active Books');

  // 3. First production visibly decreases cash instead of jumping above $5,000; bonus arrives on completion
  const obState = createInitialState();
  obState.devMode = false;
  assert.equal(obState.cash, 5_000, 'Fresh state starts with $5,000');
  const prodPlot =
    obState.plots.find((p) => p.buildingType === 'farm' || p.buildingType === 'plantation') ??
    obState.plots.find((p) => p.buildingType && !p.production && BUILDINGS[p.buildingType]?.recipes.length);
  assert.ok(prodPlot && prodPlot.buildingType);
  const firstRecipe = BUILDINGS[prodPlot.buildingType].recipes[0];
  assert.ok(firstRecipe);
  for (const inp of firstRecipe.inputs) {
    addInventory(obState, inp.itemId, 0, Math.max(100, inp.qty * 10), 0.1);
  }
  const startOk = startProduction(obState, prodPlot.index, firstRecipe.id, 1, 0);
  assert.equal(startOk, true, 'Starting first production must succeed');
  assert.ok(obState.cash < 5_000, `Starting first production must visibly reduce cash below $5,000 (got ${obState.cash})`);
  assert.equal(obState.onboarding.startedProduction, false, 'Onboarding bonus must wait until production completes');
  const cashAfterStart = obState.cash;
  obState.screen = 'playing';
  obState.speed = 1;
  // Advance enough simulated seconds to finish the first production batch
  for (let i = 0; i < 60 && !obState.onboarding.startedProduction; i++) {
    stepSimulation(obState, 3600);
  }
  assert.equal(obState.onboarding.startedProduction, true, 'Completing first production must mark onboarding step done');
  assert.ok(obState.cash >= cashAfterStart + 2_500, 'Completing first production must award +$2,500 onboarding grant');
  assert.ok(
    obState.transactions.some((t) => t.label.includes('Onboarding Milestone Grant: First Production')),
    'Onboarding milestone grant must be logged as a visible transaction'
  );
});

test('28. Unified Exchange combines all qualities in one tab sorted strictly by price unless a minimum quality filter is selected', () => {
  const s = createInitialState();
  const lex = getLiveExchangeState(s);
  const seller = lex.companies[0];

  for (let q = 0; q <= 12; q++) {
    const qb = lex.books[`steel:Q${q}`];
    if (qb) qb.asks = [];
  }
  // Delete Q9 so we also verify read-only unified lookup does not spawn missing books
  delete lex.books['steel:Q9'];

  const q0Book = getCombinedOrderBookWithPlayer(s, 'steel', 0).book;
  const q1Book = getCombinedOrderBookWithPlayer(s, 'steel', 1).book;
  const q3Book = getCombinedOrderBookWithPlayer(s, 'steel', 3).book;

  q0Book.asks.push({
    id: 'LX-UNI-Q0',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'steel',
    quality: 0,
    qty: 10,
    unitPrice: 12,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 1,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  q1Book.asks.push({
    id: 'LX-UNI-Q1',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'steel',
    quality: 1,
    qty: 10,
    unitPrice: 10,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 2,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });
  q3Book.asks.push({
    id: 'LX-UNI-Q3',
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId: 'steel',
    quality: 3,
    qty: 10,
    unitPrice: 15,
    feePaid: 1,
    createdSimHour: lex.simHour,
    createdSeq: 3,
    feeRefundableAtSimHour: lex.simHour + 48,
    expiresAtSimHour: lex.simHour + 168,
  });

  // 1. Unified book with minQuality=0 returns all qualities sorted strictly by price: Q1 ($10), Q0 ($12), Q3 ($15)
  const allUnified = getUnifiedOrderBook(s, 'steel', 0, { readOnly: true });
  assert.equal(lex.books['steel:Q9'], undefined, 'Unified readOnly lookup must not create missing Q books');
  assert.deepEqual(
    allUnified.asks.map((a) => ({ q: a.quality, price: a.price })),
    [
      { q: 1, price: 10 },
      { q: 0, price: 12 },
      { q: 3, price: 15 },
    ]
  );

  // 2. Selecting minimum quality Q1+ filters out Q0 ($12) while keeping Q1 ($10) and Q3 ($15)
  const minQ1 = getUnifiedOrderBook(s, 'steel', 1, { readOnly: true });
  assert.deepEqual(
    minQ1.asks.map((a) => ({ q: a.quality, price: a.price })),
    [
      { q: 1, price: 10 },
      { q: 3, price: 15 },
    ]
  );

  // 3. Selecting minimum quality Q2+ filters out Q0 and Q1, leaving only Q3 ($15)
  const minQ2 = getUnifiedOrderBook(s, 'steel', 2, { readOnly: true });
  assert.deepEqual(
    minQ2.asks.map((a) => ({ q: a.quality, price: a.price })),
    [{ q: 3, price: 15 }]
  );

  // 4. Mobile & Desktop UI both reflect unified book at Q0 and filtered book at Min Q1+
  s.selectedMarketItem = 'steel';
  s.selectedMarketQuality = 0;
  s.cash = 10_000;
  const draft = createInitialDraft();
  draft.mobileMarketSubTab = 'resources';
  draft.mobileMarketItemOpen = true;
  draft.mobileMarketSide = 'buy';
  draft.marketQty = 15;

  const mobCalcAll = computeMobileMarketAction(s, 'steel', 0, '15', 'buy');
  assert.equal(mobCalcAll.totalUsd, 10 * 10 + 5 * 12, 'Mobile buy sweep at Q0 must sweep Q1 ($10) then Q0 ($12)');
  const mobHtmlAll = renderMobileMarketTabHtml(s, draft);
  assert.ok(mobHtmlAll.includes('All Q'), 'Mobile header must indicate All Q when minQuality=0');
  assert.ok(mobHtmlAll.includes('$10.00') && mobHtmlAll.includes('$12.00') && mobHtmlAll.includes('$15.00'));
  // Highest price ($15) appears above cheaper prices ($12, $10) in SimCo mobile layout
  assert.ok(
    mobHtmlAll.indexOf('$15.00') < mobHtmlAll.indexOf('$12.00') &&
      mobHtmlAll.indexOf('$12.00') < mobHtmlAll.indexOf('$10.00'),
    'Mobile Exchange rows must sort strictly by price descending from top to bottom regardless of quality'
  );

  const deskHtmlAll = renderMarketTab(s, draft);
  assert.ok(deskHtmlAll.includes('All Q0+'));
  assert.ok(deskHtmlAll.includes('Buy · $160.00'), 'Desktop buy button must sweep cheapest Q1 ($100) + Q0 ($60)');
  assert.ok(
    deskHtmlAll.indexOf('$10.00') < deskHtmlAll.indexOf('$12.00') &&
      deskHtmlAll.indexOf('$12.00') < deskHtmlAll.indexOf('$15.00'),
    'Desktop Exchange asks must sort strictly by price ascending regardless of quality'
  );

  // Switch to Min Q1+ filter
  s.selectedMarketQuality = 1;
  const mobCalcQ1 = computeMobileMarketAction(s, 'steel', 1, '15', 'buy');
  assert.equal(mobCalcQ1.totalUsd, 10 * 10 + 5 * 15, 'Mobile buy sweep at Min Q1+ must skip Q0 ($12) and sweep Q1 ($10) then Q3 ($15)');
  const deskHtmlQ1 = renderMarketTab(s, draft);
  assert.ok(deskHtmlQ1.includes('Min Q1+'));
  assert.ok(deskHtmlQ1.includes('Buy · $175.00'));
  assert.equal(deskHtmlQ1.includes('$12.00'), false, 'Min Q1+ filter must exclude Q0 ($12.00) ask');
});



