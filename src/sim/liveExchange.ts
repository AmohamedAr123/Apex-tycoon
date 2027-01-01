import { getRoster200, type ItemFlowBalance, type RosterCompany } from '../ai/roster200';
import {
  EXCHANGE_FEE_REFUND_DELAY_HOURS,
  EXCHANGE_MARKET_FEE_RATE,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  RESOURCE_LIST,
  RESOURCES,
  itemSupportsQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import type { GameState, OrderBookLevel, ResourceId } from '../types';

export const LIVE_EXCHANGE_LOG_MAX = 400;
export const LIVE_PRICE_TICK_LOG_MAX = 200;
export const LIVE_COMPANY_EVENT_LOG_MAX = 200;

// Shared market stability & Dynamic Reserve Liquidity guardrails (also imported by engine.ts)
export const MARKET_PRICE_FLOOR_MULT = 0.45;
export const MARKET_PRICE_CEIL_MULT = 2.20;
export const MARKET_MAX_TICK_MOVE_PCT = 0.07; // max ±7% move per clearing tick
export const MARKET_MEAN_REV_HIGH_RATIO = 1.35;
export const MARKET_MEAN_REV_LOW_RATIO = 0.70;
export const MARKET_MEAN_REV_DAILY_PULL_MIN = 0.02; // 2% per simulated day when drifting past threshold
export const MARKET_MEAN_REV_DAILY_PULL_MAX = 0.05; // 5% per simulated day at extreme drift

export const MARKET_RESERVE_OWNER_ID = 'RESERVE';
export const MARKET_RESERVE_OWNER_NAME = 'Central Reserve Liquidity';
export const MARKET_RESERVE_TRIGGER_RATIO = 0.15;
export const MARKET_RESERVE_WITHDRAW_RATIO = 0.40;
export const MARKET_RESERVE_MIN_PREMIUM = 0.25; // +25% scarcity premium over reference/base
export const MARKET_RESERVE_MAX_PREMIUM = 0.45; // +45% scarcity premium at 0 supply
export const MARKET_RESERVE_MIN_COVER_PCT = 0.20; // cover 20%..35% of shortfall per clearing window
export const MARKET_RESERVE_MAX_COVER_PCT = 0.35;

export type LiveExchangeEventType =
  | 'produce'
  | 'consume'
  | 'retail_drain'
  | 'sink_fill'
  | 'post_ask'
  | 'post_bid'
  | 'waiting_demand'
  | 'fill'
  | 'cancel_stale'
  | 'fee_lost'
  | 'fee_refunded'
  | 'learn_adjust'
  | 'price_tick'
  | 'player_impact'
  | 'reserve_inject'
  | 'reserve_withdraw';

export type LiveWaitingDemandReason =
  | 'no_asks'
  | 'quality_too_low'
  | 'quality_mismatch'
  | 'insufficient_cash'
  | 'self_ask_only'
  | 'awaiting_match';

export interface LiveExchangeLogEntry {
  seq: number;
  type: LiveExchangeEventType;
  simHour: number;
  companyId: string | null;
  companyName: string;
  itemId: ResourceId | null;
  quality: number | null;
  qty: number;
  price: number;
  feeUsd: number;
  deltaUsd: number;
  blockedReason?: LiveWaitingDemandReason;
  reason: string;
}

export interface LiveCompanyPersonality {
  pricingBias: number; // -0.06 .. +0.08 initial ask/bid offset
  patienceHours: number; // hours before cancelling unfilled orders (18..72)
  restockThresholdHours: number; // coverage hours triggering buy deficit
  sellTriggerHours: number; // surplus coverage hours before listing asks
  maxOverpayPct: number; // max overpay allowed above spot / Q-adjusted fair price
  learningRate: number; // 0.15 .. 0.45
}

export interface LiveCompanyItemMemory {
  itemId: ResourceId;
  quality: number;
  staleCancels: number;
  feesLostUsd: number;
  feesRefundedUsd: number;
  fillsCount: number;
  lastFillSimHour: number | null;
  priceAdjustmentBias: number; // adaptive bias (-0.20 .. +0.20)
  lastNote: string;
}

export interface LiveExchangeCompany {
  id: string; // "0" .. "399"
  numId: number;
  name: string;
  level: number;
  specialty: string;
  trait: string;
  cash: number;
  startingCash: number;
  dailyOperatingCost: number;
  stock: Record<string, number>; // `${itemId}:Q${q}` -> units (may carry fractional production)
  itemFlows: ItemFlowBalance[];
  personality: LiveCompanyPersonality;
  memory: Record<string, LiveCompanyItemMemory>; // `${itemId}:Q${q}`
  eventLog: LiveExchangeLogEntry[]; // Per-company ring buffer (max LIVE_COMPANY_EVENT_LOG_MAX)
}

export interface LiveExchangeOrder {
  id: string;
  side: 'ask' | 'bid';
  ownerId: string; // "0".."399" or "PLAYER"
  ownerName: string;
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitPrice: number;
  feePaid: number;
  createdSimHour: number;
  createdSeq?: number;
  feeRefundableAtSimHour: number;
  expiresAtSimHour: number;
  isOverpricedTest?: boolean;
  isReserve?: boolean;
}

export interface LivePendingDemandEntry {
  itemId: ResourceId;
  minQuality: number;
  qty: number;
  acceptsHigherQuality: boolean;
  ownerId: string;
  ownerName: string;
  createdSimHour: number;
  blockedReason?: LiveWaitingDemandReason;
  eligibleAskQty?: number;
}

export interface LivePriceHistoryPoint {
  simHour: number;
  spot: number;
  pressure: number;
  deltaPct: number;
  supply: number;
  demand: number;
  vol: number;
  reason: string;
}

export interface LiveQualityBook {
  key: string; // `${itemId}:Q${quality}`
  itemId: ResourceId;
  quality: number;
  basePrice: number;
  spot: number;
  prevSpot: number;
  lastHourPressure: number; // -1 .. +1
  lastHourlyDeltaPct: number;
  rollingSupply24h: number;
  rollingDemand24h: number;
  vol24h: number;
  vwap24h: number;
  hourlySupplyWindow: number[];
  hourlyDemandWindow: number[];
  hourlyVolWindow: number[];
  hourlyNotionalWindow: number[];
  hourSupply: number;
  hourDemand: number;
  hourVol: number;
  hourNotional: number;
  asks: LiveExchangeOrder[];
  bids: LiveExchangeOrder[]; // Deprecated empty array kept for backwards compatibility (ask-only book)
  waitingDemand: LivePendingDemandEntry[];
  consecutiveStarvedHours: number;
  pinnedHighHours?: number;
  history: LivePriceHistoryPoint[];
}

export interface LiveExchangeState {
  seed: number;
  simHour: number;
  nextOrderSeq: number;
  nextLogSeq: number;
  pendingTransportSink: number;
  companies: LiveExchangeCompany[];
  companyMap: Record<string, LiveExchangeCompany>;
  books: Record<string, LiveQualityBook>; // `${itemId}:Q${quality}`
  liveExchangeLog: LiveExchangeLogEntry[];
  priceTickLog: LiveExchangeLogEntry[];
}

export interface LivePriceDiscoveryDiagnostic {
  key: string;
  itemId: ResourceId;
  quality: number;
  askDepth: number;
  organicAskDepth: number;
  organicSellerCount: number;
  waitingDemandDepth: number;
  hourSupply: number;
  hourDemand: number;
  hourVol: number;
  pressure: number;
  spot: number;
}

export interface LiveTriggerResult {
  ok: boolean;
  summary: string;
  details?: string;
  diagnostics?: LivePriceDiscoveryDiagnostic[];
}

const stateStore = new WeakMap<GameState, LiveExchangeState>();

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function r4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function orderSeqNum(id: string): number {
  const m = id.match(/(\d+)$/);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * Shared strict price-time priority comparator for ask levels:
 * 1) Lowest price first (with 0.0001 epsilon)
 * 2) Oldest creation hour first
 * 3) Lowest numeric sequence first
 */
export function compareAskPriceTime(
  priceA: number,
  hourA: number,
  seqA: number,
  priceB: number,
  hourB: number,
  seqB: number
): number {
  if (Math.abs(priceA - priceB) >= 0.0001) {
    return priceA - priceB;
  }
  if (hourA !== hourB) {
    return hourA - hourB;
  }
  return seqA - seqB;
}

export function sortAsksPriority(a: LiveExchangeOrder, b: LiveExchangeOrder): number {
  return compareAskPriceTime(
    a.unitPrice,
    a.createdSimHour,
    a.createdSeq ?? orderSeqNum(a.id),
    b.unitPrice,
    b.createdSimHour,
    b.createdSeq ?? orderSeqNum(b.id)
  );
}

export const compareAsksOldestFirst = sortAsksPriority;

export function compareBidsOldestFirst(a: LiveExchangeOrder, b: LiveExchangeOrder): number {
  if (Math.abs(a.unitPrice - b.unitPrice) >= 0.0001) {
    return b.unitPrice - a.unitPrice;
  }
  if (a.createdSimHour !== b.createdSimHour) {
    return a.createdSimHour - b.createdSimHour;
  }
  return (a.createdSeq ?? orderSeqNum(a.id)) - (b.createdSeq ?? orderSeqNum(b.id));
}

function recordWaitingDemand(
  book: LiveQualityBook,
  entry: LivePendingDemandEntry
): void {
  const idx = book.waitingDemand.findIndex(
    (d) =>
      d.ownerId === entry.ownerId &&
      d.itemId === entry.itemId &&
      d.minQuality === entry.minQuality &&
      d.acceptsHigherQuality === entry.acceptsHigherQuality
  );
  if (entry.qty < 1) {
    if (idx >= 0) book.waitingDemand.splice(idx, 1);
    return;
  }
  const normalized: LivePendingDemandEntry = {
    ...entry,
    qty: Math.round(entry.qty),
  };
  if (idx >= 0) {
    book.waitingDemand[idx] = normalized;
  } else {
    book.waitingDemand.push(normalized);
  }
}

export function refreshWaitingDemandReasons(
  lex: LiveExchangeState,
  itemId?: ResourceId
): void {
  const allBooks = Object.values(lex.books);
  for (const book of allBooks) {
    if (itemId && book.itemId !== itemId) continue;
    if (book.waitingDemand.length === 0) continue;

    const supportsQ = itemSupportsQuality(book.itemId);
    for (const wd of book.waitingDemand) {
      if (wd.qty < 1) continue;
      const maxQ = wd.acceptsHigherQuality && supportsQ ? 12 : wd.minQuality;
      let minEligiblePrice = Infinity;
      let eligibleAskQty = 0;
      let hasEligibleAsk = false;
      let hasSelfAsk = false;
      let hasLowerQAsk = false;
      let hasHigherQMismatchAsk = false;

      for (let q = wd.minQuality; q <= maxQ; q++) {
        const qb = lex.books[bookKey(wd.itemId, q)];
        if (!qb || qb.asks.length === 0) continue;
        for (const ask of qb.asks) {
          if (ask.qty <= 0) continue;
          if (ask.ownerId === wd.ownerId) {
            hasSelfAsk = true;
            continue;
          }
          hasEligibleAsk = true;
          eligibleAskQty += ask.qty;
          if (ask.unitPrice < minEligiblePrice) {
            minEligiblePrice = ask.unitPrice;
          }
        }
      }

      if (!hasEligibleAsk && supportsQ && wd.minQuality > 0) {
        for (let q = 0; q < wd.minQuality; q++) {
          const qb = lex.books[bookKey(wd.itemId, q)];
          if (qb && qb.asks.some((a) => a.qty > 0 && a.ownerId !== wd.ownerId)) {
            hasLowerQAsk = true;
            break;
          }
        }
      }

      if (!hasEligibleAsk && !hasLowerQAsk && supportsQ && !wd.acceptsHigherQuality) {
        for (let q = wd.minQuality + 1; q <= 12; q++) {
          const qb = lex.books[bookKey(wd.itemId, q)];
          if (qb && qb.asks.some((a) => a.qty > 0 && a.ownerId !== wd.ownerId)) {
            hasHigherQMismatchAsk = true;
            break;
          }
        }
      }

      wd.eligibleAskQty = Math.round(eligibleAskQty);
      if (hasEligibleAsk) {
        const buyer = lex.companyMap[wd.ownerId];
        if (buyer && buyer.cash < minEligiblePrice) {
          wd.blockedReason = 'insufficient_cash';
        } else {
          // Matching ask now exists and buyer has cash; mark awaiting match instead of leaving stale block labels or undefined
          wd.blockedReason = 'awaiting_match';
        }
      } else if (hasSelfAsk) {
        wd.blockedReason = 'self_ask_only';
      } else if (hasLowerQAsk) {
        wd.blockedReason = 'quality_too_low';
      } else if (hasHigherQMismatchAsk) {
        wd.blockedReason = 'quality_mismatch';
      } else {
        wd.blockedReason = 'no_asks';
      }
    }
  }
}

export function qualityMultiplier(quality: number): number {
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
  return q === 0 ? 1 : 1 + Math.log1p(q * 0.45) * 0.22 + q * 0.03;
}

export function getPhaseAdjustedRefPrice(s: GameState, basePrice: number): number {
  const phase = s.economyPhase;
  const mult = phase === 'recession' ? 0.92 : phase === 'boom' ? 1.10 : 1.0;
  return r2(Math.max(0.01, basePrice * mult));
}

export function bookKey(itemId: ResourceId, quality: number): string {
  const q = sanitizeItemQuality(itemId, quality);
  return `${itemId}:Q${q}`;
}

export function isTradeableOnExchange(itemId: ResourceId): boolean {
  return Boolean(RESOURCES[itemId]) && !NON_EXCHANGEABLE_ITEMS.has(itemId) && !LEGACY_ITEM_IDS.has(itemId);
}

function derivePersonality(c: RosterCompany, numId: number): LiveCompanyPersonality {
  const t = c.trait.toLowerCase();
  let pricingBias = ((numId % 9) - 4) * 0.008; // -0.032 .. +0.032
  // Keep normal ask patience >= EXCHANGE_FEE_REFUND_DELAY_HOURS (48h) to avoid forfeiting 4% listing fees
  let patienceHours = EXCHANGE_FEE_REFUND_DELAY_HOURS + (numId % 5) * 12; // 48, 60, 72, 84, 96
  let restockThresholdHours = 16 + (numId % 4) * 6; // 16..34
  let sellTriggerHours = 3 + (numId % 4) * 2; // 3..9
  let maxOverpayPct = 0.08 + (numId % 5) * 0.03; // 8%..20%
  let learningRate = 0.2 + (numId % 5) * 0.05; // 0.20..0.40

  if (t.includes('aggressive') || t.includes('volume') || t.includes('fast')) {
    pricingBias -= 0.015;
    patienceHours = Math.max(EXCHANGE_FEE_REFUND_DELAY_HOURS, patienceHours - 12);
    sellTriggerHours = Math.max(2, sellTriggerHours - 1);
  }
  if (t.includes('premium') || t.includes('luxury') || t.includes('margin') || t.includes('patient')) {
    pricingBias += 0.02;
    patienceHours = Math.min(96, patienceHours + 12);
    maxOverpayPct += 0.03;
  }
  if (t.includes('cautious') || t.includes('lean')) {
    restockThresholdHours = Math.max(10, restockThresholdHours - 4);
    learningRate = Math.min(0.45, learningRate + 0.05);
  }

  return {
    pricingBias: r4(pricingBias),
    patienceHours,
    restockThresholdHours,
    sellTriggerHours,
    maxOverpayPct: r4(maxOverpayPct),
    learningRate: r4(learningRate),
  };
}

function getOrCreateMemory(
  co: LiveExchangeCompany,
  itemId: ResourceId,
  quality: number
): LiveCompanyItemMemory {
  const k = bookKey(itemId, quality);
  let m = co.memory[k];
  if (!m) {
    m = {
      itemId,
      quality,
      staleCancels: 0,
      feesLostUsd: 0,
      feesRefundedUsd: 0,
      fillsCount: 0,
      lastFillSimHour: null,
      priceAdjustmentBias: 0,
      lastNote: 'Initialized baseline',
    };
    co.memory[k] = m;
  }
  return m;
}

export function getCompanyStock(co: LiveExchangeCompany, itemId: ResourceId, quality: number): number {
  return co.stock[bookKey(itemId, quality)] ?? 0;
}

function addCompanyStock(co: LiveExchangeCompany, itemId: ResourceId, quality: number, qty: number): void {
  if (qty <= 0) return;
  const k = bookKey(itemId, quality);
  co.stock[k] = r4((co.stock[k] ?? 0) + qty);
}

function consumeCompanyStockExact(co: LiveExchangeCompany, itemId: ResourceId, quality: number, qty: number): number {
  if (qty <= 0) return 0;
  const k = bookKey(itemId, quality);
  const have = co.stock[k] ?? 0;
  const take = Math.min(have, qty);
  const rem = r4(have - take);
  if (rem <= 0.0001) delete co.stock[k];
  else co.stock[k] = rem;
  return take;
}

function consumeCompanyStockAtLeastQ(
  co: LiveExchangeCompany,
  itemId: ResourceId,
  minQ: number,
  qty: number
): { taken: number; avgQ: number } {
  let rem = qty;
  let weightedQ = 0;
  let takenTotal = 0;
  for (let q = Math.max(0, Math.floor(minQ)); q <= 12 && rem > 0.0001; q++) {
    const k = bookKey(itemId, q);
    const have = co.stock[k] ?? 0;
    if (have <= 0) continue;
    const take = Math.min(have, rem);
    const left = r4(have - take);
    if (left <= 0.0001) delete co.stock[k];
    else co.stock[k] = left;
    rem -= take;
    takenTotal += take;
    weightedQ += take * q;
  }
  return {
    taken: r4(takenTotal),
    avgQ: takenTotal > 0 ? weightedQ / takenTotal : minQ,
  };
}

function getCompanyTotalStockAtLeastQ(co: LiveExchangeCompany, itemId: ResourceId, minQ: number): number {
  let total = 0;
  for (let q = Math.max(0, Math.floor(minQ)); q <= 12; q++) {
    total += co.stock[bookKey(itemId, q)] ?? 0;
  }
  return total;
}

function appendCompanyEvent(co: LiveExchangeCompany, entry: LiveExchangeLogEntry): void {
  co.eventLog.push(entry);
  if (co.eventLog.length > LIVE_COMPANY_EVENT_LOG_MAX) {
    co.eventLog.splice(0, co.eventLog.length - LIVE_COMPANY_EVENT_LOG_MAX);
  }
}

function pushCompanyOnlyLog(
  lex: LiveExchangeState,
  co: LiveExchangeCompany,
  entry: Omit<LiveExchangeLogEntry, 'seq'>
): LiveExchangeLogEntry {
  const full: LiveExchangeLogEntry = {
    seq: lex.nextLogSeq++,
    ...entry,
    qty: r2(entry.qty),
    price: r2(entry.price),
    feeUsd: r2(entry.feeUsd),
    deltaUsd: r2(entry.deltaUsd),
  };
  appendCompanyEvent(co, full);
  return full;
}

export function pushLiveLog(
  lex: LiveExchangeState,
  entry: Omit<LiveExchangeLogEntry, 'seq'>,
  options?: { majorPriceMove?: boolean; priceTickOnly?: boolean }
): LiveExchangeLogEntry {
  const full: LiveExchangeLogEntry = {
    seq: lex.nextLogSeq++,
    ...entry,
    qty: r2(entry.qty),
    price: r2(entry.price),
    feeUsd: r2(entry.feeUsd),
    deltaUsd: r2(entry.deltaUsd),
  };
  if (entry.type === 'price_tick') {
    lex.priceTickLog.push(full);
    if (lex.priceTickLog.length > LIVE_PRICE_TICK_LOG_MAX) {
      lex.priceTickLog.splice(0, lex.priceTickLog.length - LIVE_PRICE_TICK_LOG_MAX);
    }
    return full;
  }
  lex.liveExchangeLog.push(full);
  if (lex.liveExchangeLog.length > LIVE_EXCHANGE_LOG_MAX) {
    lex.liveExchangeLog.splice(0, lex.liveExchangeLog.length - LIVE_EXCHANGE_LOG_MAX);
  }
  if (full.companyId) {
    const co = lex.companyMap[full.companyId];
    if (co) appendCompanyEvent(co, full);
  }
  return full;
}

export function getOrCreateBook(
  lex: LiveExchangeState,
  s: GameState,
  itemId: ResourceId,
  quality: number
): LiveQualityBook {
  const q = sanitizeItemQuality(itemId, quality);
  const key = bookKey(itemId, q);
  const existing = lex.books[key];
  if (existing) return existing;

  const r = RESOURCES[itemId];
  const baseQ0 = r?.basePrice ?? 1;
  const qMult = qualityMultiplier(q);
  const derivedBase = r2(baseQ0 * qMult);
  const mktEntry = s.market[itemId];
  const mktSpot =
    q === 0
      ? mktEntry?.price ?? derivedBase
      : mktEntry?.ordersByQuality?.[q]?.lastPrice ?? r2((mktEntry?.price ?? derivedBase) * qMult);

  const seedDepth = Math.max(20, Math.round(450 / Math.sqrt(Math.max(0.25, baseQ0)) / (1 + q * 0.35)));
  const seedSupply24 = seedDepth * 3;
  const seedDemand24 = seedDepth * 3;
  const hourlySup = Array.from({ length: 24 }, () => Math.round(seedSupply24 / 24));
  const hourlyDem = Array.from({ length: 24 }, () => Math.round(seedDemand24 / 24));
  const hourlyVol = Array.from({ length: 24 }, () => Math.max(1, Math.round(seedDepth / 8)));
  const hourlyNot = hourlyVol.map((v) => r2(v * mktSpot));

  const book: LiveQualityBook = {
    key,
    itemId,
    quality: q,
    basePrice: derivedBase,
    spot: r2(mktSpot),
    prevSpot: r2(mktSpot),
    lastHourPressure: 0,
    lastHourlyDeltaPct: 0,
    rollingSupply24h: seedSupply24,
    rollingDemand24h: seedDemand24,
    vol24h: hourlyVol.reduce((a, b) => a + b, 0),
    vwap24h: r2(mktSpot),
    hourlySupplyWindow: hourlySup,
    hourlyDemandWindow: hourlyDem,
    hourlyVolWindow: hourlyVol,
    hourlyNotionalWindow: hourlyNot,
    hourSupply: 0,
    hourDemand: 0,
    hourVol: 0,
    hourNotional: 0,
    asks: [],
    bids: [],
    waitingDemand: [],
    consecutiveStarvedHours: 0,
    pinnedHighHours: 0,
    history: [
      {
        simHour: lex.simHour,
        spot: r2(mktSpot),
        pressure: 0,
        deltaPct: 0,
        supply: seedSupply24,
        demand: seedDemand24,
        vol: hourlyVol[23],
        reason: 'Initialized from Exchange baseline',
      },
    ],
  };
  lex.books[key] = book;
  return book;
}

function seedInitialBookLiquidity(lex: LiveExchangeState, s: GameState): void {
  // Collect real roster sellers and buyers per (itemId, quality)
  const sellersByKey: Record<string, Array<{ co: LiveExchangeCompany; flow: ItemFlowBalance }>> = {};
  const buyersByKey: Record<string, Array<{ co: LiveExchangeCompany; flow: ItemFlowBalance }>> = {};

  for (const co of lex.companies) {
    for (const f of co.itemFlows) {
      if (!isTradeableOnExchange(f.itemId)) continue;
      if (f.status === 'surplus') {
        const k = bookKey(f.itemId, f.quality);
        if (!sellersByKey[k]) sellersByKey[k] = [];
        sellersByKey[k].push({ co, flow: f });
      } else if (f.status === 'deficit' || f.status === 'retail_buy') {
        const k = bookKey(f.itemId, f.quality);
        if (!buyersByKey[k]) buyersByKey[k] = [];
        buyersByKey[k].push({ co, flow: f });
      }
    }
  }

  for (const r of RESOURCE_LIST) {
    if (!isTradeableOnExchange(r.id)) continue;
    const book = getOrCreateBook(lex, s, r.id, 0);
    // Also ensure active qualities observed in roster get books
    const activeQs = new Set<number>([0]);
    if (itemSupportsQuality(r.id)) {
      for (const k of Object.keys(sellersByKey)) {
        if (k.startsWith(`${r.id}:Q`)) activeQs.add(Number(k.split(':Q')[1]) || 0);
      }
      for (const k of Object.keys(buyersByKey)) {
        if (k.startsWith(`${r.id}:Q`)) activeQs.add(Number(k.split(':Q')[1]) || 0);
      }
    }

    for (const q of activeQs) {
      const qb = q === 0 ? book : getOrCreateBook(lex, s, r.id, q);
      const k = qb.key;
      const sellers = sellersByKey[k] ?? [];

      // Baseline AI asks from all matching roster producers (no artificial 3-row cap)
      const isBackbone = HIGH_VOLUME_BACKBONE_ITEMS.has(r.id);
      const maxSellers = sellers.length;
      for (let i = 0; i < maxSellers; i++) {
        const { co, flow } = sellers[i];
        const targetShare = isBackbone ? 0.65 : 0.28;
        const stockCap = isBackbone ? 0.75 : 0.5;
        const qty = Math.max(
          5,
          Math.min(
            Math.round(flow.netPerDay * targetShare),
            Math.floor(getCompanyStock(co, r.id, q) * stockCap) || Math.round(flow.netPerDay * (isBackbone ? 0.45 : 0.15))
          )
        );
        const price = r2(qb.spot * (1 + 0.006 * ((i % 8) + 1) + Math.max(0, co.personality.pricingBias * 0.4)));
        const fee = r2(qty * price * EXCHANGE_MARKET_FEE_RATE);
        const createdH = Math.max(0, lex.simHour - Math.max(1, maxSellers - i));
        if (qty > 0 && co.cash >= fee) {
          consumeCompanyStockExact(co, r.id, q, qty);
          co.cash = r2(co.cash - fee);
          getOrCreateMemory(co, r.id, q);
          const seq = lex.nextOrderSeq++;
          qb.asks.push({
            id: `LX-${seq}`,
            side: 'ask',
            ownerId: co.id,
            ownerName: co.name,
            itemId: r.id,
            quality: q,
            qty,
            unitPrice: price,
            feePaid: fee,
            createdSimHour: createdH,
            createdSeq: seq,
            feeRefundableAtSimHour: createdH + EXCHANGE_FEE_REFUND_DELAY_HOURS,
            expiresAtSimHour: createdH + 168,
          });
        }
      }

      // If no specific roster seller for Q0 item, ensure Conglomerate Traders provide depth
      if (qb.asks.length === 0 && q === 0) {
        for (let i = 0; i < 6; i++) {
          const idx = (Math.floor(r.basePrice * 7) + i * 17 + lex.companies.length) % lex.companies.length;
          const co = lex.companies[idx] ?? lex.companies[0];
          const qty = Math.max(15, Math.round(250 / Math.sqrt(Math.max(0.25, r.basePrice))));
          const price = r2(qb.spot * (1 + 0.006 * (i + 1)));
          const fee = r2(qty * price * EXCHANGE_MARKET_FEE_RATE);
          const seq = lex.nextOrderSeq++;
          const createdH = Math.max(0, lex.simHour - (6 - i));
          getOrCreateMemory(co, r.id, 0);
          qb.asks.push({
            id: `LX-${seq}`,
            side: 'ask',
            ownerId: co.id,
            ownerName: co.name,
            itemId: r.id,
            quality: 0,
            qty,
            unitPrice: price,
            feePaid: fee,
            createdSimHour: createdH,
            createdSeq: seq,
            feeRefundableAtSimHour: createdH + EXCHANGE_FEE_REFUND_DELAY_HOURS,
            expiresAtSimHour: createdH + 168,
          });
        }
      }

      // Ask-only order book: never seed priced buyer limit bids
      qb.bids = [];
      qb.asks.sort(sortAsksPriority);
    }
  }
}

export function createLiveExchangeState(s: GameState): LiveExchangeState {
  const seed = s.roster200Seed ?? 20261231;
  const roster = getRoster200(seed);
  const companies: LiveExchangeCompany[] = [];
  const companyMap: Record<string, LiveExchangeCompany> = {};

  for (const rc of roster) {
    const numId = Number(rc.id) || 0;
    const stock: Record<string, number> = {};
    const flows: ItemFlowBalance[] = rc.itemFlows.map((f) => {
      if (f.status === 'retail_buy' && f.consumedPerDay <= 0) {
        const retailDaily = Math.max(
          8,
          Math.round((280 / Math.sqrt(Math.max(0.5, RESOURCES[f.itemId]?.basePrice ?? 5))) * (1 + rc.level * 0.06))
        );
        return {
          ...f,
          consumedPerDay: retailDaily,
          netPerDay: -retailDaily,
        };
      }
      return { ...f };
    });
    for (const f of flows) {
      if (f.producedPerDay > 0) {
        const isBackbone = HIGH_VOLUME_BACKBONE_ITEMS.has(f.itemId);
        const seedMult = isBackbone ? 1.5 : 0.4;
        const seedProd = Math.max(1, Math.round(f.producedPerDay * seedMult));
        const k = bookKey(f.itemId, f.quality);
        stock[k] = (stock[k] ?? 0) + seedProd;
      }
      if (f.consumedPerDay > 0) {
        const seedNeed = Math.max(1, Math.round(f.consumedPerDay * 0.35));
        const k = bookKey(f.itemId, f.quality);
        stock[k] = (stock[k] ?? 0) + seedNeed;
      }
    }
    let dailyOperatingCost = 0;
    for (const f of flows) {
      if (f.consumedPerDay > 0 && f.status !== 'surplus') {
        const rate =
          f.status === 'balanced' || f.status === 'retail_buy'
            ? f.consumedPerDay
            : Math.max(0, f.consumedPerDay - f.producedPerDay);
        const unitBase = (RESOURCES[f.itemId]?.basePrice ?? 1) * qualityMultiplier(f.quality);
        dailyOperatingCost += rate * unitBase;
      }
    }
    const levelFloor = Math.max(25_000, rc.level * 15_000);
    const startingCash = r2(Math.max(rc.cash, levelFloor, dailyOperatingCost * 5));

    const co: LiveExchangeCompany = {
      id: rc.id,
      numId,
      name: rc.name,
      level: rc.level,
      specialty: rc.specialty,
      trait: rc.trait,
      cash: startingCash,
      startingCash,
      dailyOperatingCost: r2(dailyOperatingCost),
      stock,
      itemFlows: flows,
      personality: derivePersonality(rc, numId),
      memory: {},
      eventLog: [],
    };
    for (const f of co.itemFlows) {
      getOrCreateMemory(co, f.itemId, f.quality);
    }
    companies.push(co);
    companyMap[co.id] = co;
  }

  const lex: LiveExchangeState = {
    seed,
    simHour: Math.max(0, Math.floor(s.totalHours || 0)),
    nextOrderSeq: 1,
    nextLogSeq: 1,
    pendingTransportSink: 0,
    companies,
    companyMap,
    books: {},
    liveExchangeLog: [],
    priceTickLog: [],
  };

  seedInitialBookLiquidity(lex, s);
  stateStore.set(s, lex);
  return lex;
}

export function hasLiveExchangeState(s: GameState): boolean {
  return stateStore.has(s);
}

export function getLiveExchangeState(s: GameState): LiveExchangeState {
  const existing = stateStore.get(s);
  if (existing && existing.seed === (s.roster200Seed ?? 20261231)) {
    return existing;
  }
  return createLiveExchangeState(s);
}

export function resetLiveExchangeState(s: GameState): LiveTriggerResult {
  const lex = createLiveExchangeState(s);
  return {
    ok: true,
    summary: `Reset Live Exchange state cleanly (${lex.companies.length} companies, ${Object.keys(lex.books).length} quality books, 0 logs). Player save untouched.`,
  };
}

export function clearLiveExchangeLog(s: GameState): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const count = lex.liveExchangeLog.length;
  lex.liveExchangeLog = [];
  lex.priceTickLog = [];
  return {
    ok: true,
    summary: `Cleared ${count} trace log entries.`,
  };
}

export function getCompanyEventLog(s: GameState, companyId: string): LiveExchangeLogEntry[] {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  return co ? co.eventLog : [];
}

export function clearCompanyEventLog(s: GameState, companyId: string): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };
  const count = co.eventLog.length;
  co.eventLog = [];
  return {
    ok: true,
    summary: `Cleared ${count} event track entries for #${co.id} ${co.name}.`,
  };
}

export function getCompanyOpenOrders(
  lex: LiveExchangeState,
  companyId: string,
  candidateBooks?: Iterable<LiveQualityBook>
): LiveExchangeOrder[] {
  const out: LiveExchangeOrder[] = [];
  const books = candidateBooks ?? Object.values(lex.books);
  for (const b of books) {
    for (let i = 0; i < b.asks.length; i++) {
      const a = b.asks[i];
      if (a.ownerId === companyId) out.push(a);
    }
    for (let i = 0; i < b.bids.length; i++) {
      const bid = b.bids[i];
      if (bid.ownerId === companyId) out.push(bid);
    }
  }
  return out.sort((a, b) => a.createdSimHour - b.createdSimHour);
}

function buildReadOnlyStubBook(
  lex: LiveExchangeState,
  s: GameState,
  itemId: ResourceId,
  q: number
): LiveQualityBook {
  const key = bookKey(itemId, q);
  const r = RESOURCES[itemId];
  const baseQ0 = r?.basePrice ?? 1;
  const qMult = qualityMultiplier(q);
  const derivedBase = r2(baseQ0 * qMult);
  const mktEntry = s.market[itemId];
  const mktSpot =
    q === 0
      ? mktEntry?.price ?? derivedBase
      : mktEntry?.ordersByQuality?.[q]?.lastPrice ?? r2((mktEntry?.price ?? derivedBase) * qMult);
  return {
    key,
    itemId,
    quality: q,
    basePrice: derivedBase,
    spot: r2(mktSpot),
    prevSpot: r2(mktSpot),
    lastHourPressure: 0,
    lastHourlyDeltaPct: 0,
    rollingSupply24h: 0,
    rollingDemand24h: 0,
    vol24h: 0,
    vwap24h: r2(mktSpot),
    hourlySupplyWindow: [],
    hourlyDemandWindow: [],
    hourlyVolWindow: [],
    hourlyNotionalWindow: [],
    hourSupply: 0,
    hourDemand: 0,
    hourVol: 0,
    hourNotional: 0,
    asks: [],
    bids: [],
    waitingDemand: [],
    consecutiveStarvedHours: 0,
    pinnedHighHours: 0,
    history: [
      {
        simHour: lex.simHour,
        spot: r2(mktSpot),
        pressure: 0,
        deltaPct: 0,
        supply: 0,
        demand: 0,
        vol: 0,
        reason: 'No trade history yet — synthetic Q-curve baseline',
      },
    ],
  };
}

export function getCombinedOrderBookWithPlayer(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  options?: { readOnly?: boolean }
): {
  book: LiveQualityBook;
  asks: LiveExchangeOrder[];
  bids: LiveExchangeOrder[];
  waitingDemand: LivePendingDemandEntry[];
  isSyntheticBook: boolean;
} {
  const lex = getLiveExchangeState(s);
  const q = sanitizeItemQuality(itemId, quality);
  const key = bookKey(itemId, q);
  const existing = lex.books[key];
  const isSyntheticBook = Boolean(options?.readOnly && !existing);
  const book = options?.readOnly
    ? existing ?? buildReadOnlyStubBook(lex, s, itemId, q)
    : getOrCreateBook(lex, s, itemId, q);
  const playerAsks: LiveExchangeOrder[] = [];

  for (const ord of s.exchangeOrders) {
    if (ord.status !== 'OPEN' || ord.itemId !== itemId || ord.quality !== q || ord.type !== 'SELL') continue;
    playerAsks.push({
      id: ord.id,
      side: 'ask',
      ownerId: 'PLAYER',
      ownerName: `PLAYER (${s.companyName})`,
      itemId: ord.itemId,
      quality: ord.quality,
      qty: ord.quantity,
      unitPrice: ord.unitPrice,
      feePaid: ord.feePaid,
      createdSimHour: Math.floor(ord.createdTotalHours),
      createdSeq: orderSeqNum(ord.id),
      feeRefundableAtSimHour: Math.floor(ord.feeRefundableAtTotalHours),
      expiresAtSimHour: Math.floor(ord.expiresAtTotalHours ?? (ord.createdTotalHours + 168)),
    });
  }

  const asks = [...book.asks, ...playerAsks].sort(sortAsksPriority);
  return { book, asks, bids: [], waitingDemand: book.waitingDemand, isSyntheticBook };
}

export function liveOrderToBookLevel(s: GameState, o: LiveExchangeOrder): OrderBookLevel {
  return {
    price: o.unitPrice,
    qty: Math.max(1, Math.round(o.qty)),
    seller: o.isReserve
      ? MARKET_RESERVE_OWNER_NAME
      : o.ownerId === 'PLAYER'
        ? s.companyName
        : `${o.ownerName} (#${o.ownerId})`,
    quality: o.quality,
    createdTotalHours: o.createdSimHour,
    seq: o.createdSeq ?? orderSeqNum(o.id),
    ...(o.isReserve ? { isReserve: true } : {}),
  };
}

export function getUnifiedLiveOrderBookWithPlayer(
  s: GameState,
  itemId: ResourceId,
  minQuality = 0,
  options?: { readOnly?: boolean }
): {
  asks: LiveExchangeOrder[];
  bids: LiveExchangeOrder[];
  waitingDemand: LivePendingDemandEntry[];
  hasLiveBooks: boolean;
} {
  const lex = getLiveExchangeState(s);
  const minQ = sanitizeItemQuality(itemId, minQuality);
  const maxQ = itemSupportsQuality(itemId) ? 12 : 0;
  const readOnly = options?.readOnly ?? true;
  const asks: LiveExchangeOrder[] = [];
  const bids: LiveExchangeOrder[] = [];
  const waitingDemand: LivePendingDemandEntry[] = [];
  let hasLiveBooks = false;

  for (let q = minQ; q <= maxQ; q++) {
    const key = bookKey(itemId, q);
    const book = readOnly ? lex.books[key] : getOrCreateBook(lex, s, itemId, q);
    if (!book) continue;
    hasLiveBooks = true;
    for (const a of book.asks) {
      if (a.qty > 0) asks.push({ ...a, quality: a.quality ?? q });
    }
    for (const b of book.bids) {
      if (b.qty > 0) bids.push({ ...b, quality: b.quality ?? q });
    }
    for (const wd of book.waitingDemand) {
      if (wd.qty > 0) waitingDemand.push(wd);
    }
  }

  for (const ord of s.exchangeOrders) {
    if (ord.status !== 'OPEN' || ord.itemId !== itemId || ord.type !== 'SELL') continue;
    const ordQ = sanitizeItemQuality(ord.itemId, ord.quality);
    if (ordQ < minQ) continue;
    asks.push({
      id: ord.id,
      side: 'ask',
      ownerId: 'PLAYER',
      ownerName: `PLAYER (${s.companyName})`,
      itemId: ord.itemId,
      quality: ordQ,
      qty: ord.quantity,
      unitPrice: ord.unitPrice,
      feePaid: ord.feePaid,
      createdSimHour: Math.floor(ord.createdTotalHours),
      createdSeq: orderSeqNum(ord.id),
      feeRefundableAtSimHour: Math.floor(ord.feeRefundableAtTotalHours),
      expiresAtSimHour: Math.floor(ord.expiresAtTotalHours ?? (ord.createdTotalHours + 168)),
    });
  }

  asks.sort(sortAsksPriority);
  bids.sort(compareBidsOldestFirst);
  return { asks, bids, waitingDemand, hasLiveBooks };
}

function syncBookToGameMarket(s: GameState, book: LiveQualityBook, syncOrders = true): void {
  const entry = s.market[book.itemId];
  if (!entry) return;

  if (!entry.ordersByQuality) entry.ordersByQuality = {};
  const existingQBook = entry.ordersByQuality[book.quality];
  const needOrders = syncOrders || !existingQBook;

  let mappedBids: OrderBookLevel[] | undefined;
  let mappedAsks: OrderBookLevel[] | undefined;

  if (needOrders) {
    const playerAsks: LiveExchangeOrder[] = [];
    for (const ord of s.exchangeOrders) {
      if (ord.status !== 'OPEN' || ord.type !== 'SELL') continue;
      if (ord.itemId !== book.itemId || sanitizeItemQuality(ord.itemId, ord.quality) !== book.quality) continue;
      playerAsks.push({
        id: ord.id,
        side: 'ask',
        ownerId: 'PLAYER',
        ownerName: `PLAYER (${s.companyName})`,
        itemId: ord.itemId,
        quality: book.quality,
        qty: ord.quantity,
        unitPrice: ord.unitPrice,
        feePaid: ord.feePaid,
        createdSimHour: Math.floor(ord.createdTotalHours),
        createdSeq: orderSeqNum(ord.id),
        feeRefundableAtSimHour: Math.floor(ord.feeRefundableAtTotalHours),
        expiresAtSimHour: Math.floor(ord.expiresAtTotalHours ?? ord.createdTotalHours + 168),
      });
    }
    const sortedAsks =
      playerAsks.length > 0
        ? [...book.asks, ...playerAsks].sort(sortAsksPriority)
        : [...book.asks].sort(sortAsksPriority);
    mappedBids = [];
    mappedAsks = sortedAsks.map((o) => liveOrderToBookLevel(s, o));
  }

  if (book.quality === 0) {
    entry.prevPrice = entry.price;
    entry.price = book.spot;
    entry.volume24h = Math.max(1, Math.round(book.vol24h));
    entry.history.push(entry.price);
    if (entry.history.length > 168) entry.history.shift();
    if (mappedBids && mappedAsks) {
      entry.bids = mappedBids;
      entry.asks = mappedAsks;
    }
  }

  if (mappedBids && mappedAsks) {
    entry.ordersByQuality[book.quality] = {
      lastPrice: book.spot,
      bids: mappedBids,
      asks: mappedAsks,
    };
  } else if (existingQBook) {
    existingQBook.lastPrice = book.spot;
  }
}

export function syncAllBooksToGameMarket(s: GameState, syncOrders = true): void {
  const lex = getLiveExchangeState(s);
  for (const book of Object.values(lex.books)) {
    syncBookToGameMarket(s, book, syncOrders);
  }
}

export function manageReserveLiquidityForBook(
  lex: LiveExchangeState,
  s: GameState,
  book: LiveQualityBook,
  options?: { updateStarvation?: boolean }
): { injected: number; withdrawn: number } {
  if (!isTradeableOnExchange(book.itemId)) return { injected: 0, withdrawn: 0 };

  const organicAskQty = book.asks.reduce((sum, a) => (!a.isReserve && a.qty > 0 ? sum + a.qty : sum), 0);
  const waitingQty = book.waitingDemand.reduce((sum, d) => sum + Math.max(0, d.qty), 0);

  if (options?.updateStarvation) {
    if (organicAskQty > 0 || book.hourSupply > 0 || book.vol24h > 0) {
      book.consecutiveStarvedHours = 0;
    } else if (waitingQty > 0) {
      book.consecutiveStarvedHours = (book.consecutiveStarvedHours ?? 0) + 1;
    } else {
      book.consecutiveStarvedHours = 0;
    }
  }

  const existingReserveIdx = book.asks.findIndex((a) => a.isReserve);
  const rollingSupply = Math.max(0, book.rollingSupply24h);
  const rollingDemand = Math.max(0, book.rollingDemand24h);
  const isUnproducedStarved =
    waitingQty > 0 &&
    organicAskQty === 0 &&
    rollingSupply === 0 &&
    (book.consecutiveStarvedHours ?? 0) >= 6;
  const isChronicExtremeShortage =
    waitingQty > 0 &&
    rollingDemand > 0 &&
    organicAskQty + rollingSupply < rollingDemand * 0.03 &&
    (book.consecutiveStarvedHours ?? 0) >= 12;

  // Auto-withdraw immediately once real companies list or supply recovers (no Reserve flooding)
  if (!isUnproducedStarved && !isChronicExtremeShortage) {
    if (existingReserveIdx >= 0 && (organicAskQty > 0 || waitingQty <= 0 || rollingSupply >= rollingDemand * 0.15)) {
      let removedQty = 0;
      for (let i = book.asks.length - 1; i >= 0; i--) {
        if (book.asks[i].isReserve) {
          removedQty += book.asks[i].qty;
          book.asks.splice(i, 1);
        }
      }
      if (removedQty > 0) {
        pushLiveLog(lex, {
          type: 'reserve_withdraw',
          simHour: lex.simHour,
          companyId: MARKET_RESERVE_OWNER_ID,
          companyName: MARKET_RESERVE_OWNER_NAME,
          itemId: book.itemId,
          quality: book.quality,
          qty: removedQty,
          price: book.spot,
          feeUsd: 0,
          deltaUsd: 0,
          reason: `Withdrew ${Math.round(removedQty).toLocaleString()} Reserve ${RESOURCES[book.itemId]?.name ?? book.itemId}${itemSupportsQuality(book.itemId) ? ` Q${book.quality}` : ''} — organic supply active (${Math.round(organicAskQty).toLocaleString()} resting, ${Math.round(rollingSupply).toLocaleString()} 24h new).`,
        });
        syncBookToGameMarket(s, book, true);
        return { injected: 0, withdrawn: removedQty };
      }
    }
    return { injected: 0, withdrawn: 0 };
  }

  // Size Reserve conservatively as a tiny temporary floor (5%..10% of hourly shortfall)
  const hourlyDemandRef = book.hourDemand > 0 ? book.hourDemand : Math.max(1, rollingDemand / 24);
  const hourlyShortfall = Math.max(1, Math.min(waitingQty, hourlyDemandRef));
  const supplyRatio = rollingDemand > 0 ? (organicAskQty + rollingSupply) / rollingDemand : 0;
  const severity = clamp(1 - supplyRatio / 0.03, 0, 1);
  const coverPct = 0.05 + severity * 0.05; // 5%..10% of hourly shortfall
  const targetQty = Math.max(1, Math.round(hourlyShortfall * coverPct));
  const premium =
    MARKET_RESERVE_MIN_PREMIUM + severity * (MARKET_RESERVE_MAX_PREMIUM - MARKET_RESERVE_MIN_PREMIUM);
  const floor = book.basePrice * MARKET_PRICE_FLOOR_MULT;
  const ceil = book.basePrice * MARKET_PRICE_CEIL_MULT;
  let reservePrice = r2(clamp(book.basePrice * (1 + premium), floor, ceil));

  if (existingReserveIdx >= 0) {
    const existing = book.asks[existingReserveIdx];
    const wouldUndercutReal = book.asks.some(
      (a) => !a.isReserve && a.qty > 0 && a.unitPrice < existing.unitPrice && a.unitPrice >= reservePrice
    );
    if (wouldUndercutReal) {
      reservePrice = existing.unitPrice;
    }
    const qtyDeltaPct = Math.abs(targetQty - existing.qty) / Math.max(1, existing.qty);
    const priceDeltaPct = Math.abs(reservePrice - existing.unitPrice) / Math.max(0.01, existing.unitPrice);
    if (qtyDeltaPct < 0.10 && priceDeltaPct < 0.02) {
      return { injected: 0, withdrawn: 0 };
    }
    existing.qty = targetQty;
    existing.unitPrice = reservePrice;
    existing.createdSimHour = lex.simHour;
    existing.expiresAtSimHour = lex.simHour + 12;
  } else {
    const seq = lex.nextOrderSeq++;
    book.asks.push({
      id: `RES-${seq}`,
      side: 'ask',
      ownerId: MARKET_RESERVE_OWNER_ID,
      ownerName: MARKET_RESERVE_OWNER_NAME,
      itemId: book.itemId,
      quality: book.quality,
      qty: targetQty,
      unitPrice: reservePrice,
      feePaid: 0,
      createdSimHour: lex.simHour,
      createdSeq: seq,
      feeRefundableAtSimHour: lex.simHour + 9999,
      expiresAtSimHour: lex.simHour + 12,
      isReserve: true,
    });
  }
  book.asks.sort(sortAsksPriority);

  pushLiveLog(lex, {
    type: 'reserve_inject',
    simHour: lex.simHour,
    companyId: MARKET_RESERVE_OWNER_ID,
    companyName: MARKET_RESERVE_OWNER_NAME,
    itemId: book.itemId,
    quality: book.quality,
    qty: targetQty,
    price: reservePrice,
    feeUsd: 0,
    deltaUsd: 0,
    reason: `Reserve trickle ${targetQty.toLocaleString()} ${RESOURCES[book.itemId]?.name ?? book.itemId}${itemSupportsQuality(book.itemId) ? ` Q${book.quality}` : ''} @ $${reservePrice.toFixed(2)} (+${Math.round(premium * 100)}% scarcity; starved ${book.consecutiveStarvedHours}h, waiting ${Math.round(waitingQty).toLocaleString()}).`,
  });
  syncBookToGameMarket(s, book, true);
  return { injected: targetQty, withdrawn: 0 };
}

export function runReserveLiquidityPass(
  s: GameState,
  options?: { updateStarvation?: boolean }
): { injectedLots: number; withdrawnLots: number } {
  const lex = getLiveExchangeState(s);
  let injectedLots = 0;
  let withdrawnLots = 0;
  for (const book of Object.values(lex.books)) {
    const res = manageReserveLiquidityForBook(lex, s, book, options);
    if (res.injected > 0) injectedLots += 1;
    if (res.withdrawn > 0) withdrawnLots += 1;
  }
  return { injectedLots, withdrawnLots };
}

export function fillLiveBookForPlayerBuy(
  s: GameState,
  itemId: ResourceId,
  minQuality: number,
  qty: number
): {
  filledQty: number;
  totalCost: number;
  filledByQ: Map<number, { qty: number; cost: number }>;
  remaining: number;
  minAskPrice: number;
  reserveFilledQty: number;
} {
  const lex = getLiveExchangeState(s);
  const reqQ = sanitizeItemQuality(itemId, minQuality);
  const supportsQ = itemSupportsQuality(itemId);
  const maxQ = supportsQ ? 12 : 0;
  const reqBook = getOrCreateBook(lex, s, itemId, reqQ);
  void reqBook;

  const candidates: Array<{ book: LiveQualityBook; q: number; ask: LiveExchangeOrder }> = [];
  for (let q = reqQ; q <= maxQ; q++) {
    const qb = lex.books[bookKey(itemId, q)];
    if (!qb || qb.asks.length === 0) continue;
    for (const ask of qb.asks) {
      if (ask.qty <= 0 || ask.ownerId === 'PLAYER') continue;
      candidates.push({ book: qb, q, ask });
    }
  }
  // Strict price-time priority guarantees real sellers below Reserve price ALWAYS fill FIRST
  candidates.sort((a, b) => sortAsksPriority(a.ask, b.ask));

  let rem = Math.max(1, Math.floor(qty));
  let filledQty = 0;
  let totalCost = 0;
  let reserveFilledQty = 0;
  const filledByQ = new Map<number, { qty: number; cost: number }>();
  const touchedBooks = new Set<LiveQualityBook>();

  for (const cand of candidates) {
    if (rem <= 0) break;
    const askPrice = Math.max(0.01, cand.ask.unitPrice);
    const take = s.devMode
      ? Math.min(cand.ask.qty, rem)
      : (() => {
          if (s.cash - totalCost < askPrice) return 0;
          const maxAfford = Math.floor((s.cash - totalCost) / askPrice);
          return Math.min(cand.ask.qty, rem, maxAfford);
        })();
    if (take <= 0) break;

    const sliceCost = r2(take * askPrice);
    cand.ask.qty = Math.round(cand.ask.qty - take);
    if (cand.ask.qty <= 0) {
      const idx = cand.book.asks.indexOf(cand.ask);
      if (idx >= 0) cand.book.asks.splice(idx, 1);
    }

    if (cand.ask.isReserve) {
      reserveFilledQty += take;
    } else {
      const seller = lex.companyMap[cand.ask.ownerId];
      if (seller) {
        seller.cash = r2(seller.cash + sliceCost);
        const sMem = getOrCreateMemory(seller, cand.ask.itemId, cand.ask.quality);
        sMem.fillsCount += 1;
        sMem.lastFillSimHour = lex.simHour;
        sMem.lastNote = `Sold ${take}u to Player @ $${askPrice.toFixed(2)}`;
        pushCompanyOnlyLog(lex, seller, {
          type: 'fill',
          simHour: lex.simHour,
          companyId: seller.id,
          companyName: seller.name,
          itemId: cand.ask.itemId,
          quality: cand.ask.quality,
          qty: take,
          price: askPrice,
          feeUsd: 0,
          deltaUsd: sliceCost,
          reason: `Sold ${take} ${RESOURCES[cand.ask.itemId]?.name ?? cand.ask.itemId}${supportsQ ? ` Q${cand.ask.quality}` : ''} ask to PLAYER @ $${askPrice.toFixed(2)}`,
        });
      }
    }

    cand.book.hourVol += take;
    cand.book.hourNotional = r2(cand.book.hourNotional + sliceCost);
    cand.book.hourDemand += take;
    touchedBooks.add(cand.book);

    rem -= take;
    filledQty += take;
    totalCost = r2(totalCost + sliceCost);
    const prev = filledByQ.get(cand.q) ?? { qty: 0, cost: 0 };
    filledByQ.set(cand.q, { qty: prev.qty + take, cost: r2(prev.cost + sliceCost) });
  }

  for (const b of touchedBooks) {
    syncBookToGameMarket(s, b, true);
  }
  const minAskPrice = candidates[0]?.ask.unitPrice ?? reqBook.spot;
  return { filledQty, totalCost, filledByQ, remaining: rem, minAskPrice, reserveFilledQty };
}

function executeFillOnAsk(
  lex: LiveExchangeState,
  s: GameState,
  book: LiveQualityBook,
  askIdx: number,
  buyer: LiveExchangeCompany,
  qtyWanted: number,
  options?: { recordDemand?: boolean; onSellerFilled?: (sellerId: string) => void }
): { filled: number; spent: number; avgPrice: number } {
  const ask = book.asks[askIdx];
  if (!ask || ask.qty <= 0 || qtyWanted <= 0) return { filled: 0, spent: 0, avgPrice: 0 };

  const reserveFloor = ask.isReserve
    ? Math.max(50, Math.min(buyer.startingCash * 0.05, buyer.dailyOperatingCost * 0.05))
    : 0;
  const spendableCash = ask.isReserve ? Math.max(0, buyer.cash - reserveFloor) : buyer.cash;
  const maxAffordable = Math.floor(spendableCash / Math.max(0.01, ask.unitPrice));
  const fillQty = Math.min(ask.qty, Math.floor(qtyWanted), maxAffordable);
  if (fillQty <= 0) return { filled: 0, spent: 0, avgPrice: 0 };

  const gross = r2(fillQty * ask.unitPrice);
  buyer.cash = r2(buyer.cash - gross);
  addCompanyStock(buyer, ask.itemId, ask.quality, fillQty);

  const seller = lex.companyMap[ask.ownerId];
  if (seller) {
    seller.cash = r2(seller.cash + gross);
    const sMem = getOrCreateMemory(seller, ask.itemId, ask.quality);
    sMem.fillsCount += 1;
    sMem.lastFillSimHour = lex.simHour;
    sMem.lastNote = `Filled ${fillQty}u ask @ $${ask.unitPrice.toFixed(2)}`;
  }

  const bMem = getOrCreateMemory(buyer, ask.itemId, ask.quality);
  bMem.fillsCount += 1;
  bMem.lastFillSimHour = lex.simHour;
  bMem.lastNote = `Bought ${fillQty}u Q${ask.quality} @ $${ask.unitPrice.toFixed(2)}`;

  ask.qty = Math.round(ask.qty - fillQty);
  if (ask.qty <= 0) {
    book.asks.splice(askIdx, 1);
  }

  book.hourVol += fillQty;
  book.hourNotional = r2(book.hourNotional + gross);
  if (options?.recordDemand !== false) {
    book.hourDemand += fillQty;
  }
  if (ask.itemId !== 'transport') {
    const trFactor = Math.max(0.05, Math.min(2, RESOURCES[ask.itemId]?.transportPerUnit ?? 0.5));
    lex.pendingTransportSink += Math.max(1, Math.round(fillQty * trFactor));
  }

  pushLiveLog(lex, {
    type: 'fill',
    simHour: lex.simHour,
    companyId: buyer.id,
    companyName: buyer.name,
    itemId: ask.itemId,
    quality: ask.quality,
    qty: fillQty,
    price: ask.unitPrice,
    feeUsd: 0,
    deltaUsd: -gross,
    reason: `#${buyer.id} ${buyer.name} bought ${fillQty} ${RESOURCES[ask.itemId]?.name ?? ask.itemId}${itemSupportsQuality(ask.itemId) ? ` Q${ask.quality}` : ''} from #${ask.ownerId} @ $${ask.unitPrice.toFixed(2)}`,
  });

  if (seller) {
    pushCompanyOnlyLog(lex, seller, {
      type: 'fill',
      simHour: lex.simHour,
      companyId: seller.id,
      companyName: seller.name,
      itemId: ask.itemId,
      quality: ask.quality,
      qty: fillQty,
      price: ask.unitPrice,
      feeUsd: 0,
      deltaUsd: gross,
      reason: `Sold ${fillQty} ${RESOURCES[ask.itemId]?.name ?? ask.itemId}${itemSupportsQuality(ask.itemId) ? ` Q${ask.quality}` : ''} ask to #${buyer.id} ${buyer.name} @ $${ask.unitPrice.toFixed(2)}`,
    });
  }

  options?.onSellerFilled?.(ask.ownerId);
  syncBookToGameMarket(s, book);
  return { filled: fillQty, spent: gross, avgPrice: ask.unitPrice };
}

export function runCompanyProduceConsume(
  s: GameState,
  companyId: string,
  options?: { logEntries?: boolean }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };
  const doLog = options?.logEntries !== false;

  // Determine input bottleneck factor (if company needs inputs for production)
  let efficiency = 1.0;
  const inputs = co.itemFlows.filter((f) => f.consumedPerDay > 0 && f.status !== 'retail_buy');
  for (const inp of inputs) {
    const needHr = inp.consumedPerDay / 24;
    if (needHr <= 0) continue;
    const avail = getCompanyTotalStockAtLeastQ(co, inp.itemId, inp.quality);
    if (avail < needHr) {
      efficiency = Math.min(efficiency, Math.max(0.25, avail / needHr));
    }
  }

  let consumedUnits = 0;
  let producedUnits = 0;
  const prodSummary: string[] = [];

  for (const inp of inputs) {
    const want = r4((inp.consumedPerDay / 24) * efficiency);
    if (want <= 0) continue;
    const res = consumeCompanyStockAtLeastQ(co, inp.itemId, inp.quality, want);
    if (res.taken > 0) {
      consumedUnits += res.taken;
      if (res.taken >= 0.05) {
        const logEntry = {
          type: 'consume' as const,
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: inp.itemId,
          quality: inp.quality,
          qty: res.taken,
          price: 0,
          feeUsd: 0,
          deltaUsd: 0,
          reason: `#${co.id} consumed ${res.taken.toFixed(1)} ${inp.name}${itemSupportsQuality(inp.itemId) ? ` (Q${inp.quality}+ req)` : ''}`,
        };
        if (doLog) pushLiveLog(lex, logEntry);
        else pushCompanyOnlyLog(lex, co, logEntry);
      }
    }
  }

  const outputs = co.itemFlows.filter((f) => f.producedPerDay > 0);
  for (const out of outputs) {
    const qty = r4((out.producedPerDay / 24) * efficiency);
    if (qty <= 0) continue;
    addCompanyStock(co, out.itemId, out.quality, qty);
    producedUnits += qty;
    prodSummary.push(`${qty.toFixed(1)} ${out.name}${itemSupportsQuality(out.itemId) ? ` Q${out.quality}` : ''}`);
    if (qty >= 0.05) {
      const logEntry = {
        type: 'produce' as const,
        simHour: lex.simHour,
        companyId: co.id,
        companyName: co.name,
        itemId: out.itemId,
        quality: out.quality,
        qty,
        price: 0,
        feeUsd: 0,
        deltaUsd: 0,
        reason: `#${co.id} produced ${qty.toFixed(1)} ${out.name}${itemSupportsQuality(out.itemId) ? ` Q${out.quality}` : ''} (${Math.round(efficiency * 100)}% eff)`,
      };
      if (doLog) pushLiveLog(lex, logEntry);
      else pushCompanyOnlyLog(lex, co, logEntry);
    }
  }

  if (producedUnits === 0 && consumedUnits === 0) {
    return {
      ok: false,
      summary: `Skipped: #${co.id} ${co.name} has no production/input flows (retail-only).`,
    };
  }

  return {
    ok: true,
    summary: `#${co.id} ${co.name}: produced ${producedUnits.toFixed(1)}u, consumed ${consumedUnits.toFixed(1)}u (${Math.round(efficiency * 100)}% eff).`,
    details: prodSummary.slice(0, 4).join(', '),
  };
}

export function runRetailConsumerDrain(
  s: GameState,
  targetCompanyId?: string,
  options?: { logEntries?: boolean }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const doLog = options?.logEntries !== false;
  const targets = targetCompanyId
    ? lex.companyMap[targetCompanyId]
      ? [lex.companyMap[targetCompanyId]]
      : []
    : lex.companies;

  let totalDrained = 0;
  let totalRev = 0;
  let storesHit = 0;

  for (const co of targets) {
    const retailFlows = co.itemFlows.filter((f) => f.status === 'retail_buy' && f.consumedPerDay > 0);
    if (retailFlows.length === 0) continue;
    let coDrained = 0;
    for (const rf of retailFlows) {
      const want = rf.consumedPerDay / 24;
      const res = consumeCompanyStockAtLeastQ(co, rf.itemId, rf.quality, want);
      if (res.taken <= 0.001) continue;
      const b = getOrCreateBook(lex, s, rf.itemId, Math.round(res.avgQ));
      const retailPrice = r2(b.spot * 1.18);
      const rev = r2(res.taken * retailPrice);
      co.cash = r2(co.cash + rev);
      b.hourDemand += res.taken * 0.5;
      totalDrained += res.taken;
      totalRev += rev;
      coDrained += res.taken;
      if (res.taken >= 0.1) {
        const logEntry = {
          type: 'retail_drain' as const,
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: rf.itemId,
          quality: Math.round(res.avgQ),
          qty: res.taken,
          price: retailPrice,
          feeUsd: 0,
          deltaUsd: rev,
          reason: `Consumers bought ${res.taken.toFixed(1)} ${rf.name}${itemSupportsQuality(rf.itemId) ? ` Q${Math.round(res.avgQ)}` : ''} @ $${retailPrice.toFixed(2)} retail (+$${rev.toLocaleString()})`,
        };
        if (doLog) pushLiveLog(lex, logEntry);
        else pushCompanyOnlyLog(lex, co, logEntry);
      }
    }
    if (coDrained > 0) storesHit += 1;
  }

  if (totalDrained <= 0) {
    return {
      ok: false,
      summary: 'Skipped: no retail stock available to drain right now.',
    };
  }
  return {
    ok: true,
    summary: `Retail drain: ${totalDrained.toFixed(1)} units sold across ${storesHit} companies (+$${Math.round(totalRev).toLocaleString()} retail rev).`,
  };
}

const HIGH_VOLUME_BACKBONE_ITEMS = new Set<ResourceId>([
  'water',
  'power',
  'transport',
  'seeds',
  'minerals',
  'crude_oil',
  'iron_ore',
  'steel',
  'sand',
  'clay',
  'bricks',
  'cement',
  'reinforced_concrete',
  'limestone',
  'wood',
  'planks',
  'chemicals',
  'silicon',
]);

const STAPLE_INPUT_ITEMS = new Set<ResourceId>([
  'power',
  'water',
  'cement',
  'steel',
  'seeds',
  'gold_ore',
  'ethanol',
]);

export function runCompanyTrySellSurplus(
  s: GameState,
  companyId: string,
  options?: { forceOverpricedPct?: number }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  const forcePct = options?.forceOverpricedPct;
  const sellCandidates: Array<{
    itemId: ResourceId;
    quality: number;
    excess: number;
    producedPerDay: number;
    name: string;
    waitingQty: number;
    askDepth: number;
    shortageRatio: number;
    isShortage: boolean;
    isStapleStarved: boolean;
  }> = [];

  const getCandidateMarketMetrics = (itemId: ResourceId, quality: number, producedPerDay: number) => {
    const q = sanitizeItemQuality(itemId, quality);
    const supportsQ = itemSupportsQuality(itemId);
    const candBook = lex.books[bookKey(itemId, q)];
    const askDepth = candBook ? candBook.asks.reduce((sum, a) => sum + a.qty, 0) : 0;
    let waitingQty = 0;
    for (const b of Object.values(lex.books)) {
      if (b.itemId !== itemId || b.waitingDemand.length === 0) continue;
      for (const wd of b.waitingDemand) {
        if (wd.qty <= 0) continue;
        const maxQ = wd.acceptsHigherQuality && supportsQ ? 12 : wd.minQuality;
        if (q >= wd.minQuality && q <= maxQ) {
          waitingQty += wd.qty;
        }
      }
    }
    const shortageRatio = waitingQty / (askDepth + 10);
    const isShortage = waitingQty > askDepth;
    const isStapleStarved =
      STAPLE_INPUT_ITEMS.has(itemId) &&
      (waitingQty > 0 || askDepth < Math.max(10, producedPerDay * 0.25));
    return { waitingQty, askDepth, shortageRatio, isShortage, isStapleStarved };
  };

  for (const f of co.itemFlows) {
    if (!isTradeableOnExchange(f.itemId)) continue;
    if (f.status !== 'surplus' && !forcePct) continue;
    const stockQty = getCompanyStock(co, f.itemId, f.quality);
    const keepBuffer =
      f.consumedPerDay > 0 ? (f.consumedPerDay / 24) * 4 : Math.max(0, (f.netPerDay / 24) * 0.5);
    let excess = Math.floor(stockQty - keepBuffer);
    // For manual Force Overpriced Ask test, allow selling from current stock (or 1 batch if produced item is temporarily < 1)
    if (forcePct && excess < 1 && f.producedPerDay > 0) {
      excess = Math.floor(stockQty);
      if (excess < 1) {
        const seedTestBatch = Math.max(5, Math.min(200, Math.round(f.producedPerDay * 0.2)));
        addCompanyStock(co, f.itemId, f.quality, seedTestBatch);
        excess = seedTestBatch;
      }
    }
    if (excess >= 1) {
      const m = getCandidateMarketMetrics(f.itemId, f.quality, f.producedPerDay);
      sellCandidates.push({
        itemId: f.itemId,
        quality: f.quality,
        excess,
        producedPerDay: f.producedPerDay,
        name: f.name,
        ...m,
      });
    }
  }

  // Fallback: check any loose stock in inventory if forcePct was triggered
  if (sellCandidates.length === 0 && forcePct) {
    for (const [k, qty] of Object.entries(co.stock)) {
      if (qty < 1) continue;
      const [idPart, qPart] = k.split(':Q');
      const itemId = idPart as ResourceId;
      const q = Number(qPart) || 0;
      if (!isTradeableOnExchange(itemId)) continue;
      const m = getCandidateMarketMetrics(itemId, q, 0);
      sellCandidates.push({
        itemId,
        quality: q,
        excess: Math.floor(qty),
        producedPerDay: 0,
        name: RESOURCES[itemId]?.name ?? itemId,
        ...m,
      });
      break;
    }
  }

  if (sellCandidates.length === 0) {
    return {
      ok: false,
      summary: `Skipped: #${co.id} ${co.name} has no sellable surplus stock above buffer.`,
    };
  }

  // Prioritize shortage & starved staple inputs before notional value so low-price inputs aren't starved
  sellCandidates.sort((a, b) => {
    const scoreA = (a.isShortage ? 1000 : 0) + (a.isStapleStarved ? 250 : 0) + a.shortageRatio * 10;
    const scoreB = (b.isShortage ? 1000 : 0) + (b.isStapleStarved ? 250 : 0) + b.shortageRatio * 10;
    if (Math.abs(scoreB - scoreA) >= 0.01) {
      return scoreB - scoreA;
    }
    const lotA = a.producedPerDay > 0 ? Math.min(a.excess, Math.max(1, Math.round(a.producedPerDay * 0.25))) : a.excess;
    const lotB = b.producedPerDay > 0 ? Math.min(b.excess, Math.max(1, Math.round(b.producedPerDay * 0.25))) : b.excess;
    const va = lotA * (RESOURCES[a.itemId]?.basePrice ?? 1);
    const vb = lotB * (RESOURCES[b.itemId]?.basePrice ?? 1);
    return vb - va;
  });

  const maxPosts = forcePct ? 1 : 2;
  const postedSummaries: string[] = [];
  let lastSkipReason = '';

  for (const cand of sellCandidates) {
    if (postedSummaries.length >= maxPosts) break;
    // Allow second item per turn ONLY when it is in shortage (waitingDemand > askDepth)
    if (postedSummaries.length === 1 && !cand.isShortage) {
      continue;
    }

    const candBook = getOrCreateBook(lex, s, cand.itemId, cand.quality);
    const mem = getOrCreateMemory(co, cand.itemId, cand.quality);
    const pctOffset =
      typeof forcePct === 'number' ? forcePct : co.personality.pricingBias + mem.priceAdjustmentBias;
    const minClamp = candBook.basePrice * MARKET_PRICE_FLOOR_MULT;
    const maxClamp = candBook.basePrice * MARKET_PRICE_CEIL_MULT;
    const candPrice = r2(clamp(candBook.spot * (1 + pctOffset), minClamp, maxClamp));

    // Crashed-market sanity: skip auto-posting new asks when spot <= 55% base and >=24h depth is already sitting
    if (!forcePct && candBook.spot <= candBook.basePrice * 0.55) {
      const totalOpenAskDepth = candBook.asks.reduce((sum, o) => sum + o.qty, 0);
      let dailyBookSurplus = 0;
      for (const other of lex.companies) {
        for (const fl of other.itemFlows) {
          if (fl.itemId === cand.itemId && fl.quality === cand.quality && fl.status === 'surplus') {
            dailyBookSurplus += Math.max(0, fl.producedPerDay - fl.consumedPerDay);
          }
        }
      }
      const dailyDepthThreshold = Math.max(cand.producedPerDay, dailyBookSurplus);
      if (dailyDepthThreshold > 0 && totalOpenAskDepth >= dailyDepthThreshold) {
        lastSkipReason = `crashed market (${cand.name} spot $${candBook.spot.toFixed(2)} <= 55% base, depth ${Math.round(totalOpenAskDepth)} >= 24h)`;
        continue;
      }
    }

    // Cap open asks ONLY at the same price per (itemId, quality, unitPrice)
    let alreadyListedAtSamePrice = 0;
    for (const o of candBook.asks) {
      if (
        o.ownerId === co.id &&
        o.itemId === cand.itemId &&
        o.quality === cand.quality &&
        Math.abs(o.unitPrice - candPrice) < 0.0001
      ) {
        alreadyListedAtSamePrice += o.qty;
      }
    }

    const maxListable =
      cand.producedPerDay > 0
        ? Math.max(0, Math.round(cand.producedPerDay - alreadyListedAtSamePrice))
        : cand.excess;
    if (maxListable < 1) {
      lastSkipReason = `already listed ${Math.round(alreadyListedAtSamePrice)}/${Math.round(cand.producedPerDay)} ${cand.name} @ $${candPrice.toFixed(2)}`;
      continue;
    }

    // Realistic lot size: high-volume backbone keeps deeper standing shelves (50% daily output), others 25%
    const lotPct = HIGH_VOLUME_BACKBONE_ITEMS.has(cand.itemId) ? 0.50 : 0.25;
    const lotCap =
      cand.producedPerDay > 0 ? Math.max(1, Math.round(cand.producedPerDay * lotPct)) : cand.excess;
    let candQty = Math.floor(Math.min(cand.excess, lotCap, maxListable));

    // Fee-bankruptcy reserve guard: never let 4% auto-post fees drain cash below protected operating reserve
    const reserveFloor = Math.max(co.startingCash * 0.2, co.dailyOperatingCost * 0.5);
    if (!forcePct) {
      const feeBudget = Math.max(0, co.cash - reserveFloor);
      const feePerUnit = Math.max(0.0001, candPrice * EXCHANGE_MARKET_FEE_RATE);
      const maxUnitsByReserve = Math.floor(feeBudget / feePerUnit);
      if (maxUnitsByReserve < 1) {
        lastSkipReason = `cash reserve guard ($${co.cash.toFixed(0)} <= $${reserveFloor.toFixed(0)} reserve)`;
        continue;
      }
      candQty = Math.min(candQty, maxUnitsByReserve);
    } else if (co.cash > 0) {
      // Even on manual overpriced tests, keep ultra-high-value lot sizes proportional to cash available
      const feePerUnit = Math.max(0.0001, candPrice * EXCHANGE_MARKET_FEE_RATE);
      const maxUnitsByCash = Math.floor(co.cash / feePerUnit);
      candQty = Math.min(candQty, maxUnitsByCash);
    }

    if (candQty < 1) continue;

    // Ask-only order book: skip matching against priced bids; sellers always post Asks (4% fee, 48h refund threshold)
    const fee = r2(candQty * candPrice * EXCHANGE_MARKET_FEE_RATE);
    if (co.cash < fee) {
      lastSkipReason = `has insufficient cash ($${co.cash.toFixed(0)}) for $${fee.toFixed(2)} Exchange fee.`;
      continue;
    }

    consumeCompanyStockExact(co, cand.itemId, cand.quality, candQty);
    co.cash = r2(co.cash - fee);
    const seq = lex.nextOrderSeq++;
    const ord: LiveExchangeOrder = {
      id: `LX-${seq}`,
      side: 'ask',
      ownerId: co.id,
      ownerName: co.name,
      itemId: cand.itemId,
      quality: cand.quality,
      qty: candQty,
      unitPrice: candPrice,
      feePaid: fee,
      createdSimHour: lex.simHour,
      createdSeq: seq,
      feeRefundableAtSimHour: lex.simHour + EXCHANGE_FEE_REFUND_DELAY_HOURS,
      expiresAtSimHour: lex.simHour + 168,
      isOverpricedTest: typeof forcePct === 'number' && forcePct >= 0.15,
    };
    candBook.asks.push(ord);
    candBook.asks.sort(sortAsksPriority);
    candBook.hourSupply += candQty;
    refreshWaitingDemandReasons(lex, cand.itemId);
    syncBookToGameMarket(s, candBook);

    const pctDiff = Math.round(((candPrice - candBook.spot) / Math.max(0.01, candBook.spot)) * 100);
    const sign = pctDiff >= 0 ? '+' : '';
    pushLiveLog(lex, {
      type: 'post_ask',
      simHour: lex.simHour,
      companyId: co.id,
      companyName: co.name,
      itemId: cand.itemId,
      quality: cand.quality,
      qty: candQty,
      price: candPrice,
      feeUsd: fee,
      deltaUsd: -fee,
      reason: `Company #${co.id} posted Ask: ${candQty} ${cand.name}${itemSupportsQuality(cand.itemId) ? ` Q${cand.quality}` : ''} @ $${candPrice.toFixed(2)} (${sign}${pctDiff}% vs spot $${candBook.spot.toFixed(2)}, fee $${fee.toFixed(2)})`,
    });

    postedSummaries.push(
      `Company #${co.id} posted Ask: ${candQty} ${cand.name}${itemSupportsQuality(cand.itemId) ? ` Q${cand.quality}` : ''} @ $${candPrice.toFixed(2)} (${sign}${pctDiff}% vs spot)`
    );
  }

  if (postedSummaries.length === 0) {
    return {
      ok: false,
      summary: `Skipped: #${co.id} ${co.name} ${lastSkipReason || 'has no eligible ask lot to post.'}`,
    };
  }

  return {
    ok: true,
    summary: postedSummaries.join(' | '),
  };
}

export function runCompanyTryBuyDeficit(
  s: GameState,
  companyId: string,
  options?: { fillStats?: { fills: number; filledSellers: Set<string> } }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  // Allow ANY company whose actual current stock of a consumed input falls below targetStock (including 'balanced').
  const deficits: Array<{ flow: ItemFlowBalance; needQty: number; urgency: number }> = [];
  for (const f of co.itemFlows) {
    if (!isTradeableOnExchange(f.itemId)) continue;
    if (f.consumedPerDay <= 0 || f.status === 'surplus') continue;
    const ratePerDay =
      f.status === 'balanced'
        ? f.consumedPerDay
        : Math.max(0, f.consumedPerDay - f.producedPerDay) || f.consumedPerDay;
    const targetStock = (Math.max(1, ratePerDay) / 24) * co.personality.restockThresholdHours;
    const reqQ = sanitizeItemQuality(f.itemId, f.quality);
    const have = getCompanyTotalStockAtLeastQ(co, f.itemId, reqQ);
    if (have < targetStock) {
      const gap = Math.max(1, Math.round(targetStock - have));
      deficits.push({ flow: f, needQty: gap, urgency: (targetStock - have) / Math.max(1, targetStock) });
    }
  }

  if (deficits.length === 0) {
    return {
      ok: false,
      summary: `Skipped: #${co.id} ${co.name} has sufficient stock across all inputs & retail lines.`,
    };
  }

  deficits.sort((a, b) => b.urgency - a.urgency);
  const targets = deficits.slice(0, 3);

  let grandBought = 0;
  let grandSpent = 0;
  let grandWaiting = 0;
  const summaries: string[] = [];

  const onSellerFilled = options?.fillStats
    ? (sellerId: string) => {
        options.fillStats!.fills += 1;
        options.fillStats!.filledSellers.add(sellerId);
      }
    : undefined;

  for (const target of targets) {
    const f = target.flow;
    const reqQ = sanitizeItemQuality(f.itemId, f.quality);
    const supportsQ = itemSupportsQuality(f.itemId);
    const reqBook = getOrCreateBook(lex, s, f.itemId, reqQ);

    // Unified global ask book: gather ALL open eligible asks across all 400 companies (never filtered by batchIdx or seller ID)
    // Quality matching defaults to acceptsHigherQuality=true for all quality-enabled inputs.
    const acceptsHigher = supportsQ ? f.acceptsHigherQuality !== false : false;
    const maxQ = acceptsHigher ? 12 : reqQ;
    const prevWaitingEntry = reqBook.waitingDemand.find(
      (d) =>
        d.ownerId === co.id &&
        d.itemId === f.itemId &&
        d.minQuality === reqQ &&
        d.acceptsHigherQuality === acceptsHigher
    );
    const prevWaitingQty = prevWaitingEntry ? prevWaitingEntry.qty : 0;

    const candidateAsks: Array<{
      book: LiveQualityBook;
      ask: LiveExchangeOrder;
    }> = [];
    let hasSelfAsk = false;
    let hasLowerQAsk = false;

    for (let q = reqQ; q <= maxQ; q++) {
      const k = bookKey(f.itemId, q);
      const qb = lex.books[k];
      if (!qb || qb.asks.length === 0) continue;
      for (const ask of qb.asks) {
        if (ask.qty <= 0) continue;
        if (ask.ownerId === co.id) {
          hasSelfAsk = true;
          continue;
        }
        candidateAsks.push({ book: qb, ask });
      }
    }

    if (supportsQ && reqQ > 0) {
      for (let q = 0; q < reqQ; q++) {
        const qb = lex.books[bookKey(f.itemId, q)];
        if (qb && qb.asks.some((a) => a.qty > 0 && a.ownerId !== co.id)) {
          hasLowerQAsk = true;
          break;
        }
      }
    }

    // Strict price-time priority: lowest unitPrice first, oldest first on ties
    candidateAsks.sort((a, b) => sortAsksPriority(a.ask, b.ask));

    let remNeed = target.needQty;
    let totalBought = 0;
    let totalSpent = 0;
    const boughtQualities = new Set<number>();

    for (const cand of candidateAsks) {
      if (remNeed <= 0 || co.cash < cand.ask.unitPrice) break;
      const idx = cand.book.asks.indexOf(cand.ask);
      if (idx < 0) continue;
      // Attribute each filled portion directly to the actual filled ask's quality book
      const res = executeFillOnAsk(lex, s, cand.book, idx, co, remNeed, {
        recordDemand: true,
        onSellerFilled,
      });
      if (res.filled > 0) {
        remNeed -= res.filled;
        totalBought += res.filled;
        totalSpent = r2(totalSpent + res.spent);
        boughtQualities.add(cand.ask.quality);
      }
    }

    // Attribute only incremental unfilled waiting demand delta to reqBook.hourDemand so repeated checks do not double-count
    const remRounded = Math.max(0, Math.round(remNeed));
    const incrementalWaiting = Math.max(0, remRounded - prevWaitingQty);
    if (incrementalWaiting > 0) {
      reqBook.hourDemand += incrementalWaiting;
    }

    let blockedReason: LiveWaitingDemandReason | undefined;
    let eligibleAskQty = 0;
    if (remNeed >= 1) {
      const anyEligibleAskExisted = candidateAsks.length > 0;
      const remainingEligible = candidateAsks.filter((c) => c.ask.qty > 0);
      eligibleAskQty = Math.round(remainingEligible.reduce((sum, c) => sum + c.ask.qty, 0));
      let hasHigherQMismatchAsk = false;
      if (!anyEligibleAskExisted && !hasLowerQAsk && supportsQ && !acceptsHigher) {
        for (let q = reqQ + 1; q <= 12; q++) {
          const qb = lex.books[bookKey(f.itemId, q)];
          if (qb && qb.asks.some((a) => a.qty > 0 && a.ownerId !== co.id)) {
            hasHigherQMismatchAsk = true;
            break;
          }
        }
      }
      if (remainingEligible.length > 0 && co.cash < remainingEligible[0].ask.unitPrice) {
        blockedReason = 'insufficient_cash';
      } else if (!anyEligibleAskExisted && hasSelfAsk) {
        blockedReason = 'self_ask_only';
      } else if (!anyEligibleAskExisted && hasLowerQAsk) {
        blockedReason = 'quality_too_low';
      } else if (!anyEligibleAskExisted && hasHigherQMismatchAsk) {
        blockedReason = 'quality_mismatch';
      } else {
        blockedReason = 'no_asks';
      }
    }

    // Ask-only order book: never create priced limit bids or escrow buyer cash.
    // Track any unfilled quantity as unpriced waiting demand.
    recordWaitingDemand(reqBook, {
      itemId: f.itemId,
      minQuality: reqQ,
      qty: remNeed,
      acceptsHigherQuality: acceptsHigher,
      ownerId: co.id,
      ownerName: co.name,
      createdSimHour: lex.simHour,
      blockedReason,
      eligibleAskQty,
    });

    grandBought += totalBought;
    grandSpent = r2(grandSpent + totalSpent);
    grandWaiting += remNeed;

    const qTag = supportsQ ? ` Q${reqQ}${acceptsHigher ? '+' : ''}` : '';
    if (remNeed >= 1) {
      pushLiveLog(lex, {
        type: 'waiting_demand',
        simHour: lex.simHour,
        companyId: co.id,
        companyName: co.name,
        itemId: f.itemId,
        quality: reqQ,
        qty: remNeed,
        price: 0,
        feeUsd: 0,
        deltaUsd: 0,
        blockedReason,
        reason: `Company #${co.id} waiting demand (unpriced): ${remNeed} ${f.name}${qTag} [${blockedReason}]${totalBought > 0 ? ` (after filling ${totalBought})` : ''}`,
      });
      summaries.push(
        totalBought > 0
          ? `${totalBought} ${f.name} bought + ${remNeed} waiting [${blockedReason}]`
          : `${remNeed} ${f.name} waiting [${blockedReason}]`
      );
    } else if (totalBought > 0) {
      summaries.push(
        `${totalBought} ${f.name}${supportsQ ? ` (Q${[...boughtQualities].join(',Q')})` : ''} for $${totalSpent.toLocaleString()}`
      );
    }
  }

  if (grandWaiting >= 1) {
    return {
      ok: true,
      summary:
        grandBought > 0
          ? `#${co.id} bought ${grandBought}u ($${grandSpent.toLocaleString()}) across ${targets.length} need(s), ${grandWaiting} waiting.`
          : `#${co.id} waiting demand (unpriced): ${grandWaiting}u across ${targets.length} need(s) (no priced bid created).`,
      details: summaries.join(' | '),
    };
  }

  return {
    ok: grandBought > 0,
    summary:
      grandBought > 0
        ? `#${co.id} bought ${grandBought}u for $${grandSpent.toLocaleString()} (${targets.length} need(s)).`
        : `Skipped: #${co.id} ${co.name} could not fill buy request.`,
    details: summaries.join(' | '),
  };
}

export function runCompanyCancelStaleOrders(
  s: GameState,
  companyId: string,
  options?: { forceAll?: boolean; candidateBooks?: Iterable<LiveQualityBook> }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };
  const forceAll = Boolean(options?.forceAll);

  let cancelledCount = 0;
  let feesLost = 0;
  let feesRefunded = 0;
  const reasons: string[] = [];
  const books = options?.candidateBooks ?? Object.values(lex.books);

  for (const book of books) {
    if (book.asks.length === 0 && book.bids.length === 0) continue;
    // Check Asks
    for (let i = book.asks.length - 1; i >= 0; i--) {
      const ord = book.asks[i];
      if (ord.ownerId !== companyId || ord.isReserve) continue;
      const age = Math.max(0, lex.simHour - ord.createdSimHour);
      const isExpired = lex.simHour >= ord.expiresAtSimHour;
      const minPatience = ord.isOverpricedTest
        ? co.personality.patienceHours
        : Math.max(EXCHANGE_FEE_REFUND_DELAY_HOURS, co.personality.patienceHours);
      const isStale = age >= minPatience || isExpired;
      if (!forceAll && !isStale) continue;

      book.asks.splice(i, 1);
      addCompanyStock(co, ord.itemId, ord.quality, ord.qty);
      cancelledCount += 1;

      const feeRefundable = lex.simHour >= ord.feeRefundableAtSimHour;
      const mem = getOrCreateMemory(co, ord.itemId, ord.quality);

      if (feeRefundable) {
        co.cash = r2(co.cash + ord.feePaid);
        feesRefunded = r2(feesRefunded + ord.feePaid);
        mem.feesRefundedUsd = r2(mem.feesRefundedUsd + ord.feePaid);
        mem.lastNote = `Refunded $${ord.feePaid.toFixed(0)} fee after ${age}h (>=48h)`;
        const msg = `Cancelled ask after ${age}h (>=48h) — refunded $${ord.feePaid.toFixed(0)} fee`;
        reasons.push(msg);
        pushLiveLog(lex, {
          type: 'cancel_stale',
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: ord.itemId,
          quality: ord.quality,
          qty: ord.qty,
          price: ord.unitPrice,
          feeUsd: ord.feePaid,
          deltaUsd: ord.feePaid,
          reason: msg,
        });
        if (ord.feePaid > 0) {
          pushLiveLog(lex, {
            type: 'fee_refunded',
            simHour: lex.simHour,
            companyId: co.id,
            companyName: co.name,
            itemId: ord.itemId,
            quality: ord.quality,
            qty: ord.qty,
            price: ord.unitPrice,
            feeUsd: ord.feePaid,
            deltaUsd: ord.feePaid,
            reason: `Refunded 4% fee ($${ord.feePaid.toFixed(2)}) on ${RESOURCES[ord.itemId]?.name ?? ord.itemId} Q${ord.quality} after ${age}h`,
          });
        }
      } else {
        feesLost = r2(feesLost + ord.feePaid);
        mem.staleCancels += 1;
        mem.feesLostUsd = r2(mem.feesLostUsd + ord.feePaid);
        const beforeBias = mem.priceAdjustmentBias;
        const drop = clamp(0.015 + co.personality.learningRate * 0.04, 0.015, 0.045);
        mem.priceAdjustmentBias = r4(clamp(beforeBias - drop, -0.2, 0.2));
        mem.lastNote = `Lost $${ord.feePaid.toFixed(0)} fee (<48h); bias ${mem.priceAdjustmentBias >= 0 ? '+' : ''}${mem.priceAdjustmentBias.toFixed(3)}`;

        const msg = `Cancelled ${ord.isOverpricedTest ? 'overpriced ' : ''}ask after ${age}h (<48h) — lost $${ord.feePaid.toFixed(0)} fee; bias ${mem.priceAdjustmentBias >= 0 ? '+' : ''}${mem.priceAdjustmentBias.toFixed(3)}`;
        reasons.push(msg);

        pushLiveLog(lex, {
          type: 'cancel_stale',
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: ord.itemId,
          quality: ord.quality,
          qty: ord.qty,
          price: ord.unitPrice,
          feeUsd: ord.feePaid,
          deltaUsd: -ord.feePaid,
          reason: msg,
        });
        if (ord.feePaid > 0) {
          pushLiveLog(lex, {
            type: 'fee_lost',
            simHour: lex.simHour,
            companyId: co.id,
            companyName: co.name,
            itemId: ord.itemId,
            quality: ord.quality,
            qty: ord.qty,
            price: ord.unitPrice,
            feeUsd: ord.feePaid,
            deltaUsd: -ord.feePaid,
            reason: `Forfeited 4% fee ($${ord.feePaid.toFixed(2)}) cancelling after ${age}h (<48h)`,
          });
        }
        if (Math.abs(mem.priceAdjustmentBias - beforeBias) >= 0.015) {
          pushLiveLog(lex, {
            type: 'learn_adjust',
            simHour: lex.simHour,
            companyId: co.id,
            companyName: co.name,
            itemId: ord.itemId,
            quality: ord.quality,
            qty: 0,
            price: ord.unitPrice,
            feeUsd: 0,
            deltaUsd: 0,
            reason: `Bias ${beforeBias >= 0 ? '+' : ''}${beforeBias.toFixed(3)} → ${mem.priceAdjustmentBias >= 0 ? '+' : ''}${mem.priceAdjustmentBias.toFixed(3)} after <48h fee loss`,
          });
        }
      }
      syncBookToGameMarket(s, book);
    }

    // Check Bids
    for (let i = book.bids.length - 1; i >= 0; i--) {
      const ord = book.bids[i];
      if (ord.ownerId !== companyId) continue;
      const age = Math.max(0, lex.simHour - ord.createdSimHour);
      const isExpired = lex.simHour >= ord.expiresAtSimHour;
      const isStale = age >= co.personality.patienceHours || isExpired;
      if (!forceAll && !isStale) continue;

      book.bids.splice(i, 1);
      const refund = r2(ord.qty * ord.unitPrice);
      co.cash = r2(co.cash + refund);
      cancelledCount += 1;
      const msg = `Cancelled bid for ${ord.qty} ${RESOURCES[ord.itemId]?.name ?? ord.itemId} Q${ord.quality} after ${age}h (+$${refund.toFixed(0)} escrow returned)`;
      reasons.push(msg);
      pushLiveLog(lex, {
        type: 'cancel_stale',
        simHour: lex.simHour,
        companyId: co.id,
        companyName: co.name,
        itemId: ord.itemId,
        quality: ord.quality,
        qty: ord.qty,
        price: ord.unitPrice,
        feeUsd: 0,
        deltaUsd: refund,
        reason: msg,
      });
      syncBookToGameMarket(s, book);
    }
  }

  if (cancelledCount === 0) {
    return {
      ok: false,
      summary: `Skipped: #${co.id} ${co.name} has no ${forceAll ? 'open' : 'stale'} orders to cancel.`,
    };
  }

  return {
    ok: true,
    summary: `#${co.id} cancelled ${cancelledCount} order(s) — fees lost $${feesLost.toFixed(2)}, fees refunded $${feesRefunded.toFixed(2)}.`,
    details: reasons.join(' | '),
  };
}

export function runCompanyLearningStep(
  s: GameState,
  companyId: string,
  options?: { candidateBooks?: Iterable<LiveQualityBook> }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  const openOrders = getCompanyOpenOrders(lex, companyId, options?.candidateBooks);
  const transitions: string[] = [];

  for (const mem of Object.values(co.memory)) {
    const before = mem.priceAdjustmentBias;
    let next = before;
    let why = '';

    const k = bookKey(mem.itemId, mem.quality);
    const book = lex.books[k];
    const openAsk = openOrders.find((o) => o.side === 'ask' && o.itemId === mem.itemId && o.quality === mem.quality);
    const openAskOverSpot = book && openAsk ? (openAsk.unitPrice - book.spot) / Math.max(0.01, book.spot) : 0;

    if (openAsk && openAskOverSpot > 0.06 && lex.simHour - openAsk.createdSimHour >= 6) {
      // Unsold overpriced ask still sitting on book -> lower ask bias
      const step = clamp(0.012 * co.personality.learningRate * 2, 0.008, 0.035);
      next = r4(clamp(before - step, -0.2, 0.2));
      why = `unsold ask +${Math.round(openAskOverSpot * 100)}% over spot`;
    } else if (mem.feesLostUsd > 0 && (mem.lastFillSimHour === null || lex.simHour - mem.lastFillSimHour > 8)) {
      const step = clamp(0.01 * co.personality.learningRate, 0.005, 0.025);
      next = r4(clamp(before - step, -0.2, 0.2));
      why = `recovering from $${mem.feesLostUsd.toFixed(0)} fee loss`;
    } else if (mem.lastFillSimHour !== null && lex.simHour - mem.lastFillSimHour <= 12) {
      const step = clamp(0.008 * co.personality.learningRate * 1.5, 0.004, 0.02);
      next = r4(clamp(before + step, -0.2, 0.2));
      why = `fast fills within ${lex.simHour - mem.lastFillSimHour}h`;
    } else if (Math.abs(before) > 0.002) {
      // Gradual mean reversion toward 0
      next = r4(before * 0.9);
      why = 'idle decay toward neutral';
    }

    if (Math.abs(next - before) >= 0.0005) {
      mem.priceAdjustmentBias = next;
      mem.lastNote = `${before >= 0 ? '+' : ''}${before.toFixed(3)} → ${next >= 0 ? '+' : ''}${next.toFixed(3)} (${why})`;
      transitions.push(`${RESOURCES[mem.itemId]?.name ?? mem.itemId} Q${mem.quality}: ${mem.lastNote}`);
      if (Math.abs(next - before) >= 0.015) {
        pushLiveLog(lex, {
          type: 'learn_adjust',
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: mem.itemId,
          quality: mem.quality,
          qty: 0,
          price: book?.spot ?? 0,
          feeUsd: 0,
          deltaUsd: 0,
          reason: `#${co.id} bias ${mem.lastNote}`,
        });
      }
    }
  }

  if (transitions.length === 0) {
    // Force a diagnostic nudge on first flow item if company had zero triggers yet, or report steady
    const firstFlow = co.itemFlows[0];
    if (firstFlow) {
      const mem = getOrCreateMemory(co, firstFlow.itemId, firstFlow.quality);
      return {
        ok: true,
        summary: `#${co.id} ${co.name} learning steady (${firstFlow.name} Q${firstFlow.quality} bias ${mem.priceAdjustmentBias >= 0 ? '+' : ''}${mem.priceAdjustmentBias.toFixed(3)} — no recent losses or fast fills).`,
      };
    }
    return { ok: false, summary: `Skipped: #${co.id} has no tracked item memory.` };
  }

  return {
    ok: true,
    summary: `#${co.id} updated ${transitions.length} bias(es): ${transitions[0]}`,
    details: transitions.join(' | '),
  };
}

export function runPriceDiscoveryTick(s: GameState, options?: { logQuiet?: boolean }): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  let movedCount = 0;
  let topUp = { key: '', pct: 0 };
  let topDown = { key: '', pct: 0 };
  const diagnostics: LivePriceDiscoveryDiagnostic[] = [];

  const staged: Array<{
    book: LiveQualityBook;
    askDepth: number;
    organicAskDepth: number;
    organicSellerCount: number;
    waitingDemandDepth: number;
    pressure: number;
    isActive: boolean;
    revPct: number;
    preMonoSpot: number;
  }> = [];

  for (const book of Object.values(lex.books)) {
    book.hourlySupplyWindow.shift();
    book.hourlySupplyWindow.push(r2(book.hourSupply));
    book.hourlyDemandWindow.shift();
    book.hourlyDemandWindow.push(r2(book.hourDemand));
    book.hourlyVolWindow.shift();
    book.hourlyVolWindow.push(r2(book.hourVol));
    book.hourlyNotionalWindow.shift();
    book.hourlyNotionalWindow.push(r2(book.hourNotional));

    book.rollingSupply24h = r2(book.hourlySupplyWindow.reduce((a, b) => a + b, 0));
    book.rollingDemand24h = r2(book.hourlyDemandWindow.reduce((a, b) => a + b, 0));
    book.vol24h = r2(book.hourlyVolWindow.reduce((a, b) => a + b, 0));
    const sumNotional = book.hourlyNotionalWindow.reduce((a, b) => a + b, 0);
    book.vwap24h = book.vol24h > 0 ? r2(sumNotional / book.vol24h) : book.spot;

    const askDepth = book.asks.reduce((a, o) => a + o.qty, 0);
    let realAskDepth = 0;
    const organicSellers = new Set<string>();
    for (const o of book.asks) {
      if (!o.isReserve && o.qty > 0) {
        realAskDepth += o.qty;
        organicSellers.add(o.ownerId);
      }
    }
    const waitingDemandDepth = book.waitingDemand.reduce((a, d) => a + d.qty, 0);
    const isActive =
      askDepth > 0 ||
      waitingDemandDepth > 0 ||
      book.hourSupply > 0 ||
      book.hourDemand > 0 ||
      book.hourVol > 0 ||
      (book.history.length > 1 && book.vol24h > 0);

    // Sim-Companies style book coverage deadband (0.5..3.0 days of demand = healthy equilibrium, 0 downward pressure)
    const daysOfSupply =
      book.rollingDemand24h > 0 ? realAskDepth / Math.max(1, book.rollingDemand24h) : 1.0;
    let bookImbalance = 0;
    if (daysOfSupply > 3.0) {
      bookImbalance = -clamp(Math.log1p(daysOfSupply - 3.0) * 0.16, 0, 0.50);
    } else if (daysOfSupply < 0.5) {
      bookImbalance = clamp((0.5 - daysOfSupply) * 0.70 + (waitingDemandDepth > 0 ? 0.20 : 0), 0, 0.75);
    } else if (waitingDemandDepth > 0 && realAskDepth === 0) {
      bookImbalance = 0.55;
    }

    const logSupply = Math.log1p(Math.max(0, book.hourSupply));
    const logDemand = Math.log1p(Math.max(0, book.hourDemand));
    const hasHourFlow = book.hourSupply > 0 || book.hourDemand > 0;
    const rawFlowImbalance = hasHourFlow ? (logDemand - logSupply) / Math.max(1, logDemand + logSupply) : 0;
    // Count absorbed resting asks (vol24h) as real fulfilled supply so healthy resting books don't pin at 2.2x
    const effectiveSupply24h = Math.max(book.rollingSupply24h, book.vol24h);
    const rawRollingImbalance =
      (book.rollingDemand24h - effectiveSupply24h) /
      Math.max(100, book.rollingDemand24h + effectiveSupply24h);

    // When demand is fully cleared (0 waiting) and resting supply is inside the healthy 0.5..3.0 day band,
    // damp upward drift so balanced books breathe around fair value instead of pegging at the 2.2x ceiling.
    const inHealthyEquilibrium = waitingDemandDepth === 0 && daysOfSupply >= 0.5 && daysOfSupply <= 3.0;
    const flowImbalance = inHealthyEquilibrium ? rawFlowImbalance * 0.25 : rawFlowImbalance;
    const rollingImbalance = inHealthyEquilibrium ? rawRollingImbalance * 0.35 : rawRollingImbalance;

    const pressure = clamp(
      flowImbalance * 0.35 + rollingImbalance * 0.45 + bookImbalance * 0.20,
      -0.95,
      0.95
    );
    book.lastHourPressure = r4(pressure);

    const vol = RESOURCES[book.itemId]?.volatility ?? 0.04;
    const phaseRef = getPhaseAdjustedRefPrice(s, book.basePrice);
    const ratio = book.spot / Math.max(0.01, phaseRef);
    // Soft mean-reversion (2%–5% per simulated day) when drifting outside 0.70x..1.35x reference,
    // with stronger ceiling elasticity when price nears 2.2x AND organic supply is active.
    let dailyPull = 0;
    if (ratio > MARKET_MEAN_REV_HIGH_RATIO) {
      const dist = clamp((ratio - MARKET_MEAN_REV_HIGH_RATIO) / (MARKET_PRICE_CEIL_MULT - MARKET_MEAN_REV_HIGH_RATIO), 0, 1);
      dailyPull = MARKET_MEAN_REV_DAILY_PULL_MIN + dist * (MARKET_MEAN_REV_DAILY_PULL_MAX - MARKET_MEAN_REV_DAILY_PULL_MIN);
      if (ratio >= 1.85 && (realAskDepth > 0 || waitingDemandDepth === 0)) {
        dailyPull += (ratio - 1.85) / (MARKET_PRICE_CEIL_MULT - 1.85) * 0.14;
      }
    } else if (ratio < MARKET_MEAN_REV_LOW_RATIO) {
      const dist = clamp((MARKET_MEAN_REV_LOW_RATIO - ratio) / (MARKET_MEAN_REV_LOW_RATIO - MARKET_PRICE_FLOOR_MULT), 0, 1);
      dailyPull = MARKET_MEAN_REV_DAILY_PULL_MIN + dist * (MARKET_MEAN_REV_DAILY_PULL_MAX - MARKET_MEAN_REV_DAILY_PULL_MIN);
    }
    const hourlyRevWeight = dailyPull / 24;
    const revForce = (phaseRef - book.spot) / Math.max(0.01, phaseRef);
    const sensitivity = clamp(0.018 + vol * 0.45, 0.018, MARKET_MAX_TICK_MOVE_PCT);
    const revPct = revForce * hourlyRevWeight;
    const pctMove = clamp(pressure * sensitivity + revPct, -MARKET_MAX_TICK_MOVE_PCT, MARKET_MAX_TICK_MOVE_PCT);

    book.prevSpot = book.spot;
    const rawNext = book.spot * (1 + pctMove);
    const nextSpot = r2(
      clamp(rawNext, book.basePrice * MARKET_PRICE_FLOOR_MULT, book.basePrice * MARKET_PRICE_CEIL_MULT)
    );
    book.spot = nextSpot;

    if (nextSpot >= book.basePrice * 2.15 && realAskDepth === 0) {
      book.pinnedHighHours = (book.pinnedHighHours ?? 0) + 1;
    } else if (nextSpot < book.basePrice * 1.95 || realAskDepth > 0) {
      book.pinnedHighHours = 0;
    }

    staged.push({
      book,
      askDepth,
      organicAskDepth: realAskDepth,
      organicSellerCount: organicSellers.size,
      waitingDemandDepth,
      pressure,
      isActive,
      revPct,
      preMonoSpot: nextSpot,
    });
  }

  // Light cross-quality monotonicity pass per quality-enabled item
  const activeByItem = new Map<ResourceId, LiveQualityBook[]>();
  for (const item of staged) {
    if (!item.isActive || !itemSupportsQuality(item.book.itemId)) continue;
    let list = activeByItem.get(item.book.itemId);
    if (!list) {
      list = [];
      activeByItem.set(item.book.itemId, list);
    }
    list.push(item.book);
  }
  for (const qBooks of activeByItem.values()) {
    if (qBooks.length < 2) continue;
    qBooks.sort((a, b) => a.quality - b.quality);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < qBooks.length; i++) {
        for (let j = i + 1; j < qBooks.length; j++) {
          const lower = qBooks[i];
          const higher = qBooks[j];
          if (lower.spot > higher.spot * 1.02) {
            const mid = (lower.spot + higher.spot) * 0.5;
            const targetLower = mid * 0.99;
            const targetHigher = mid * 1.01;
            const pulledLower = lower.spot + (targetLower - lower.spot) * 0.3;
            const pulledHigher = higher.spot + (targetHigher - higher.spot) * 0.3;
            const lowerFloor = Math.max(lower.basePrice * MARKET_PRICE_FLOOR_MULT, lower.prevSpot * (1 - MARKET_MAX_TICK_MOVE_PCT));
            const lowerCeil = Math.min(lower.basePrice * MARKET_PRICE_CEIL_MULT, lower.prevSpot * (1 + MARKET_MAX_TICK_MOVE_PCT));
            const higherFloor = Math.max(higher.basePrice * MARKET_PRICE_FLOOR_MULT, higher.prevSpot * (1 - MARKET_MAX_TICK_MOVE_PCT));
            const higherCeil = Math.min(higher.basePrice * MARKET_PRICE_CEIL_MULT, higher.prevSpot * (1 + MARKET_MAX_TICK_MOVE_PCT));
            lower.spot = r2(clamp(pulledLower, lowerFloor, lowerCeil));
            higher.spot = r2(clamp(pulledHigher, higherFloor, higherCeil));
          }
        }
      }
    }
  }

  for (const entry of staged) {
    const { book, askDepth, waitingDemandDepth, pressure } = entry;
    const nextSpot = book.spot;
    book.lastHourlyDeltaPct = r2(((nextSpot - book.prevSpot) / Math.max(0.01, book.prevSpot)) * 100);

    diagnostics.push({
      key: book.key,
      itemId: book.itemId,
      quality: book.quality,
      askDepth: Math.round(askDepth),
      organicAskDepth: Math.round(entry.organicAskDepth),
      organicSellerCount: entry.organicSellerCount,
      waitingDemandDepth: Math.round(waitingDemandDepth),
      hourSupply: r2(book.hourSupply),
      hourDemand: r2(book.hourDemand),
      hourVol: r2(book.hourVol),
      pressure: book.lastHourPressure,
      spot: nextSpot,
    });

    let why: string;
    const roundSupply = Math.round(book.hourSupply);
    const roundDemand = Math.round(book.hourDemand);
    if (roundSupply === 0 && roundDemand === 0) {
      if (pressure > 0.03 && waitingDemandDepth > askDepth) {
        why = `Unfilled demand overhang (wait ${Math.round(waitingDemandDepth).toLocaleString()}, S 0 vs D 0, P +${pressure.toFixed(2)})`;
      } else if (pressure > 0.03) {
        why = `Rolling demand drift (S 0 vs D 0, 24h D ${Math.round(book.rollingDemand24h).toLocaleString()} > S ${Math.round(book.rollingSupply24h).toLocaleString()}, P +${pressure.toFixed(2)})`;
      } else if (pressure < -0.03 && askDepth > waitingDemandDepth) {
        why = `Book overhang (asks ${Math.round(askDepth).toLocaleString()}, S 0 vs D 0, P ${pressure.toFixed(2)})`;
      } else if (pressure < -0.03) {
        why = `Rolling supply drift (S 0 vs D 0, 24h S ${Math.round(book.rollingSupply24h).toLocaleString()} > D ${Math.round(book.rollingDemand24h).toLocaleString()}, P ${pressure.toFixed(2)})`;
      } else {
        why = `Balanced flow (S 0 vs D 0, asks ${Math.round(askDepth).toLocaleString()})`;
      }
    } else if (Math.abs(pressure) < 0.03) {
      why = `Balanced flow (S ${roundSupply} vs D ${roundDemand}, asks ${Math.round(askDepth).toLocaleString()})`;
    } else if (pressure > 0) {
      why = `Demand excess (D ${roundDemand} > S ${roundSupply}, P +${pressure.toFixed(2)})`;
    } else {
      why = `Supply excess (S ${roundSupply} > D ${roundDemand}, asks ${Math.round(askDepth).toLocaleString()}, P ${pressure.toFixed(2)})`;
    }

    if (Math.abs(nextSpot - entry.preMonoSpot) >= 0.005) {
      const monoDeltaPct = ((nextSpot - entry.preMonoSpot) / Math.max(0.01, entry.preMonoSpot)) * 100;
      why += ` · Q-clamp ${monoDeltaPct >= 0 ? '+' : ''}${monoDeltaPct.toFixed(2)}%`;
    }
    if (
      ((pressure > 0.03 && book.lastHourlyDeltaPct < 0) || (pressure < -0.03 && book.lastHourlyDeltaPct > 0)) &&
      Math.abs(entry.revPct) > 0.0001
    ) {
      why += ` · mean-rev ${entry.revPct >= 0 ? '+' : ''}${(entry.revPct * 100).toFixed(2)}%`;
    }

    book.history.push({
      simHour: lex.simHour,
      spot: nextSpot,
      pressure: book.lastHourPressure,
      deltaPct: book.lastHourlyDeltaPct,
      supply: r2(book.hourSupply),
      demand: r2(book.hourDemand),
      vol: r2(book.hourVol),
      reason: why,
    });
    if (book.history.length > 720) book.history.shift();

    if (Math.abs(book.lastHourlyDeltaPct) >= 0.05) {
      movedCount += 1;
      if (book.lastHourlyDeltaPct > topUp.pct) topUp = { key: book.key, pct: book.lastHourlyDeltaPct };
      if (book.lastHourlyDeltaPct < topDown.pct) topDown = { key: book.key, pct: book.lastHourlyDeltaPct };
    }

    const isMajorMove = Math.abs(book.lastHourlyDeltaPct) >= 2.0;
    const isTickLogWorthy = Boolean(options?.logQuiet) || Math.abs(book.lastHourlyDeltaPct) >= 0.5;
    if (isMajorMove || isTickLogWorthy) {
      pushLiveLog(
        lex,
        {
          type: 'price_tick',
          simHour: lex.simHour,
          companyId: null,
          companyName: 'Exchange Engine',
          itemId: book.itemId,
          quality: book.quality,
          qty: book.hourVol,
          price: nextSpot,
          feeUsd: 0,
          deltaUsd: r2(nextSpot - book.prevSpot),
          reason: `${RESOURCES[book.itemId]?.name ?? book.itemId} Q${book.quality} $${book.prevSpot.toFixed(2)} → $${nextSpot.toFixed(2)} (${book.lastHourlyDeltaPct >= 0 ? '+' : ''}${book.lastHourlyDeltaPct.toFixed(2)}%) · ${why}`,
        },
        { majorPriceMove: isMajorMove, priceTickOnly: true }
      );
    }

    book.hourSupply = 0;
    book.hourDemand = 0;
    book.hourVol = 0;
    book.hourNotional = 0;
    syncBookToGameMarket(s, book, false);
  }

  const moverText = [
    topUp.key ? `↑ ${topUp.key} +${topUp.pct.toFixed(2)}%` : '',
    topDown.key ? `↓ ${topDown.key} ${topDown.pct.toFixed(2)}%` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const diagSummary = diagnostics
    .filter((d) => d.hourVol > 0 || d.hourSupply > 0 || d.hourDemand > 0 || d.waitingDemandDepth > 0)
    .sort((a, b) => b.hourVol + b.hourDemand - (a.hourVol + a.hourDemand))
    .slice(0, 6)
    .map(
      (d) =>
        `${d.key}[ask=${d.askDepth},wait=${d.waitingDemandDepth},S=${Math.round(d.hourSupply)},D=${Math.round(d.hourDemand)},vol=${Math.round(d.hourVol)},P=${d.pressure.toFixed(2)},$${d.spot.toFixed(2)}]`
    )
    .join(' | ');

  return {
    ok: true,
    summary: `Price discovery tick @ h${lex.simHour}: updated ${Object.keys(lex.books).length} quality books (${movedCount} moved${moverText ? ` · ${moverText}` : ''}).`,
    details: diagSummary || undefined,
    diagnostics,
  };
}

function buildCompanyOrderBookIndex(lex: LiveExchangeState): Map<string, Set<LiveQualityBook>> {
  const map = new Map<string, Set<LiveQualityBook>>();
  for (const book of Object.values(lex.books)) {
    for (let i = 0; i < book.asks.length; i++) {
      const oid = book.asks[i].ownerId;
      let set = map.get(oid);
      if (!set) {
        set = new Set();
        map.set(oid, set);
      }
      set.add(book);
    }
    for (let i = 0; i < book.bids.length; i++) {
      const oid = book.bids[i].ownerId;
      let set = map.get(oid);
      if (!set) {
        set = new Set();
        map.set(oid, set);
      }
      set.add(book);
    }
  }
  return map;
}

function shuffleForSimHour<T>(items: T[], seed: number, simHour: number): T[] {
  const arr = [...items];
  // Deterministic per-hour Fisher-Yates shuffle (mulberry32) so #0 doesn't always buy before #4, #8, etc.
  let state = (seed ^ Math.imul(simHour + 1, 2654435761)) >>> 0;
  const nextRand = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function runCompanyTradeCycle(
  s: GameState,
  co: LiveExchangeCompany,
  coBooks: Set<LiveQualityBook> | undefined,
  fillStats: { fills: number; filledSellers: Set<string> }
): { fills: number; cancels: number; learns: number } {
  const fillsBefore = fillStats.fills;
  // Active batch management order:
  // 1) Cancel stale asks  2) Learn from recent fills (incl. off-batch sales) & losses
  // 3) Post new surplus asks with updated bias  4) Buy deficits from the ENTIRE global ask book
  const cancelRes = runCompanyCancelStaleOrders(s, co.id, { forceAll: false, candidateBooks: coBooks ?? [] });
  const learnRes = runCompanyLearningStep(s, co.id, { candidateBooks: coBooks ?? [] });
  runCompanyTrySellSurplus(s, co.id);
  runCompanyTryBuyDeficit(s, co.id, { fillStats });
  return {
    fills: fillStats.fills - fillsBefore,
    cancels: cancelRes.ok ? 1 : 0,
    learns: learnRes.ok && learnRes.summary.includes('updated') ? 1 : 0,
  };
}

const CONSTRUCTION_SINK_ITEMS = new Set<ResourceId>([
  'reinforced_concrete',
  'bricks',
  'planks',
  'construction_units',
  'cement',
  'beams',
  'windows',
  'tools',
]);

function isResearchSinkItem(itemId: ResourceId): boolean {
  return itemId === 'recipes' || itemId.endsWith('_research');
}

function fillBookAsksWithSink(
  lex: LiveExchangeState,
  s: GameState,
  book: LiveQualityBook,
  sinkLabel: string,
  targetQty: number,
  logSink: boolean,
  maxUnitPrice = Infinity
): number {
  if (targetQty < 1 || book.asks.length === 0) return 0;
  book.asks.sort(sortAsksPriority);
  let rem = Math.floor(targetQty);
  let totalFilled = 0;
  let totalPaid = 0;
  let sellerFills = 0;

  for (let i = 0; i < book.asks.length && rem > 0; ) {
    const ask = book.asks[i];
    if (ask.qty <= 0) {
      book.asks.splice(i, 1);
      continue;
    }
    if (ask.isReserve) {
      // NPC sinks must never drain temporary Central Reserve Liquidity lots
      i += 1;
      continue;
    }
    if (ask.unitPrice > maxUnitPrice) {
      break; // sorted lowest-price first, so remaining asks are also above cap
    }
    const fillQty = Math.min(ask.qty, rem);
    const gross = r2(fillQty * ask.unitPrice);
    const seller = lex.companyMap[ask.ownerId];
    if (seller) {
      seller.cash = r2(seller.cash + gross);
      const sMem = getOrCreateMemory(seller, ask.itemId, ask.quality);
      sMem.fillsCount += 1;
      sMem.lastFillSimHour = lex.simHour;
      sMem.lastNote = `${sinkLabel}: sold ${fillQty}u @ $${ask.unitPrice.toFixed(2)}`;
      pushCompanyOnlyLog(lex, seller, {
        type: 'sink_fill',
        simHour: lex.simHour,
        companyId: seller.id,
        companyName: seller.name,
        itemId: ask.itemId,
        quality: ask.quality,
        qty: fillQty,
        price: ask.unitPrice,
        feeUsd: 0,
        deltaUsd: gross,
        reason: `${sinkLabel} absorbed ${fillQty} ${RESOURCES[ask.itemId]?.name ?? ask.itemId}${itemSupportsQuality(ask.itemId) ? ` Q${ask.quality}` : ''} @ $${ask.unitPrice.toFixed(2)} (+$${gross.toLocaleString()})`,
      });
    }
    ask.qty = Math.round(ask.qty - fillQty);
    if (ask.qty <= 0) book.asks.splice(i, 1);
    else i += 1;

    rem -= fillQty;
    totalFilled += fillQty;
    totalPaid = r2(totalPaid + gross);
    sellerFills += 1;
  }

  if (totalFilled > 0) {
    book.hourVol += totalFilled;
    book.hourNotional = r2(book.hourNotional + totalPaid);
    book.hourDemand += totalFilled;
    syncBookToGameMarket(s, book, false);
    if (logSink) {
      pushLiveLog(lex, {
        type: 'sink_fill',
        simHour: lex.simHour,
        companyId: null,
        companyName: sinkLabel,
        itemId: book.itemId,
        quality: book.quality,
        qty: totalFilled,
        price: r2(totalPaid / totalFilled),
        feeUsd: 0,
        deltaUsd: totalPaid,
        reason: `${sinkLabel} cleared ${totalFilled.toLocaleString()} ${RESOURCES[book.itemId]?.name ?? book.itemId}${itemSupportsQuality(book.itemId) ? ` Q${book.quality}` : ''} across ${sellerFills} ask(s) ($${totalPaid.toLocaleString()})`,
      });
    }
  }
  return totalFilled;
}

export function runSystemMarketSinksTick(s: GameState): {
  transportFilled: number;
  constructionFilled: number;
  researchFilled: number;
  endMarketFilled: number;
} {
  const lex = getLiveExchangeState(s);
  let transportFilled = 0;
  let constructionFilled = 0;
  let researchFilled = 0;
  let endMarketFilled = 0;

  // 1. Transport sink: pending shipment demand from all Exchange trade fills + gentle export baseline
  const trBook = lex.books[bookKey('transport', 0)];
  if (trBook && trBook.asks.length > 0) {
    const trAskDepth = trBook.asks.reduce((sum, a) => sum + a.qty, 0);
    const pending = Math.max(0, Math.round(lex.pendingTransportSink));
    const exportBaseline = Math.max(250, Math.round(trAskDepth * 0.04));
    const targetTr = Math.min(trAskDepth, Math.max(pending, exportBaseline));
    transportFilled = fillBookAsksWithSink(lex, s, trBook, 'Logistics Sink', targetTr, true);
    lex.pendingTransportSink = Math.max(0, lex.pendingTransportSink - transportFilled);
  }

  // 2. Construction, Research, and Finished-Goods/Export NPC revenue exit sinks (FIFO lowest-price first)
  let loggedConst = 0;
  let loggedRes = 0;
  for (const book of Object.values(lex.books)) {
    if (book.itemId === 'transport' || book.asks.length === 0) continue;
    const askDepth = book.asks.reduce((sum, a) => sum + a.qty, 0);
    if (askDepth < 1) continue;

    if (CONSTRUCTION_SINK_ITEMS.has(book.itemId)) {
      const targetQty = Math.max(10, Math.round(askDepth * 0.055));
      const filled = fillBookAsksWithSink(lex, s, book, 'Infrastructure Sink', targetQty, loggedConst < 3);
      if (filled > 0) {
        constructionFilled += filled;
        loggedConst += 1;
      }
      continue;
    }

    if (isResearchSinkItem(book.itemId)) {
      const targetQty = Math.max(5, Math.round(askDepth * 0.06));
      const filled = fillBookAsksWithSink(lex, s, book, 'R&D Patent Sink', targetQty, loggedRes < 3);
      if (filled > 0) {
        researchFilled += filled;
        loggedRes += 1;
      }
      continue;
    }

    // Gentle end-market / export revenue exit so unsold finished/surplus inventory converts back to cash
    const hasAgedOrGlutAsk =
      book.spot <= book.basePrice * 0.85 ||
      book.asks.some((a) => lex.simHour - a.createdSimHour >= 6);
    if (hasAgedOrGlutAsk) {
      const rate = book.spot <= book.basePrice * 0.65 ? 0.045 : 0.025;
      const targetQty = Math.max(1, Math.round(askDepth * rate));
      const fairPriceCap =
        Math.max(book.spot, book.basePrice * qualityMultiplier(book.quality)) * 1.35;
      endMarketFilled += fillBookAsksWithSink(
        lex,
        s,
        book,
        'End-Market Exit',
        targetQty,
        false,
        fairPriceCap
      );
    }
  }

  return { transportFilled, constructionFilled, researchFilled, endMarketFilled };
}

function runHighMarginSupplyResponse(lex: LiveExchangeState, s: GameState): void {
  const highMarginBooks: Array<{ book: LiveQualityBook; waitingQty: number; organicAskQty: number }> = [];
  for (const book of Object.values(lex.books)) {
    if (!isTradeableOnExchange(book.itemId)) continue;
    const waitingQty = book.waitingDemand.reduce((sum, d) => sum + Math.max(0, d.qty), 0);
    if (waitingQty <= 0) continue;
    const organicAskQty = book.asks.reduce((sum, a) => (!a.isReserve && a.qty > 0 ? sum + a.qty : sum), 0);
    const effectiveSup = Math.max(book.rollingSupply24h, book.vol24h);
    const isPinnedHigh = (book.pinnedHighHours ?? 0) >= 6 && organicAskQty < Math.max(10, waitingQty * 0.25);
    const isChronicDeficit =
      book.rollingDemand24h > Math.max(100, effectiveSup) * 2 &&
      (book.consecutiveStarvedHours ?? 0) >= 12 &&
      organicAskQty < waitingQty * 0.15;
    if (!isPinnedHigh && !isChronicDeficit) continue;
    highMarginBooks.push({ book, waitingQty, organicAskQty });
  }
  if (highMarginBooks.length === 0) return;

  // Address the worst bottlenecks first across up to 80 books per hour so shortages clear over multi-day trends
  highMarginBooks.sort((a, b) => b.waitingQty - a.waitingQty);
  const maxBooksPerHour = 80;

  for (let i = 0; i < Math.min(maxBooksPerHour, highMarginBooks.length); i++) {
    const { book, waitingQty } = highMarginBooks[i];
    const supportsQ = itemSupportsQuality(book.itemId);
    // Avoid spawning dead high-Q books from expansion
    if (supportsQ && book.quality >= 4 && book.rollingDemand24h < 500) continue;

    // Prefer real companies already producing this item at the target quality (or close to it)
    const producers = lex.companies.filter((co) =>
      co.itemFlows.some(
        (f) =>
          f.itemId === book.itemId &&
          f.producedPerDay > 0 &&
          (!supportsQ || (f.quality >= book.quality && f.quality <= book.quality + 1))
      )
    );
    // Fallback to any producer of the same item so starved Q0..Q3 upstream staples still recover
    const eligibleProducers =
      producers.length > 0
        ? producers
        : !supportsQ || book.quality <= 3
          ? lex.companies.filter((co) => co.itemFlows.some((f) => f.itemId === book.itemId && f.producedPerDay > 0))
          : [];
    if (eligibleProducers.length === 0) continue;

    // Price clearly below ceiling to attract buyers and relieve ceiling pinning
    const targetPrice = r2(
      clamp(
        Math.max(book.basePrice * 1.10, book.spot * 0.88),
        book.basePrice * MARKET_PRICE_FLOOR_MULT,
        book.basePrice * MARKET_PRICE_CEIL_MULT
      )
    );
    const hourlyDemandRef = book.hourDemand > 0 ? book.hourDemand : Math.max(10, book.rollingDemand24h / 24);
    const targetBatchTotal = Math.max(5, Math.min(waitingQty * 0.55, Math.max(hourlyDemandRef * 2.5, waitingQty * 0.30)));
    const picks = eligibleProducers.slice(0, 6);
    const perSellerQty = Math.max(1, Math.round(targetBatchTotal / picks.length));

    for (const co of picks) {
      const feeUsd = r2(perSellerQty * targetPrice * EXCHANGE_MARKET_FEE_RATE);
      const canPayFee = co.cash > feeUsd * 2 + 100;
      if (canPayFee) co.cash = r2(co.cash - feeUsd);

      const seq = lex.nextOrderSeq++;
      book.asks.push({
        id: `LX-${seq}`,
        side: 'ask',
        ownerId: co.id,
        ownerName: co.name,
        itemId: book.itemId,
        quality: book.quality,
        qty: perSellerQty,
        unitPrice: targetPrice,
        feePaid: canPayFee ? feeUsd : 0,
        createdSimHour: lex.simHour,
        createdSeq: seq,
        feeRefundableAtSimHour: lex.simHour + EXCHANGE_FEE_REFUND_DELAY_HOURS,
        expiresAtSimHour: lex.simHour + 168,
      });
      book.hourSupply = r2(book.hourSupply + perSellerQty);
    }
    book.asks.sort(sortAsksPriority);
    syncBookToGameMarket(s, book, true);
  }
}

export function tickLiveExchangeHour(s: GameState, options?: { allBatches?: boolean }): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  lex.simHour += 1;
  const batchIdx = lex.simHour % 4;
  const logProd = Boolean(options?.allBatches);

  // 1. All 400 companies produce/consume 1h of material flows
  for (const co of lex.companies) {
    runCompanyProduceConsume(s, co.id, { logEntries: logProd && co.numId < 8 });
  }

  // 2. Retail consumer drain across retail companies
  runRetailConsumerDrain(s, undefined, { logEntries: true });

  // 3. Index open order books per company once (O(orders) instead of O(companies * books))
  const orderBookIndex = buildCompanyOrderBookIndex(lex);

  // 4. Staggered active management batch (100 cos per hour, or all 400 if forced).
  //    Execution order is deterministically shuffled per hour so low IDs don't always act first.
  //    Selling/filling stays GLOBAL: any company's open asks (all 400 + player) can fill in ANY hour.
  const rawBatch = options?.allBatches
    ? lex.companies
    : lex.companies.filter((co) => co.numId % 4 === batchIdx);
  const activeBatch = shuffleForSimHour(rawBatch, lex.seed, lex.simHour);

  const fillStats = { fills: 0, filledSellers: new Set<string>() };
  let cancels = 0;
  let learns = 0;
  for (const co of activeBatch) {
    const res = runCompanyTradeCycle(s, co, orderBookIndex.get(co.id), fillStats);
    cancels += res.cancels;
    learns += res.learns;
  }

  // 5. Periodic system sinks (transport shipments, infrastructure construction, R&D patents, end-market revenue exit)
  runSystemMarketSinksTick(s);

  // 5b. High-margin NPC supply expansion: when books stay pinned >= 2.15x with 0 organic asks >= 6h,
  //     existing producers expand output/listings toward that item to relieve bottlenecks (like Sim Companies).
  runHighMarginSupplyResponse(lex, s);

  // 5c. Dynamic Reserve Liquidity (only genuinely starved/unproduced books, hourly trickle)
  runReserveLiquidityPass(s, { updateStarvation: true });

  // 6. Refresh waitingDemand blockedReason labels across all books after batch fills, posts, sinks, and reserve
  refreshWaitingDemandReasons(lex);

  // 7. Keep unified shared order books synced to s.market across all items before price discovery
  for (const book of Object.values(lex.books)) {
    syncBookToGameMarket(s, book, true);
  }

  // 8. Price discovery (all price_tick entries go exclusively to priceTickLog, never liveExchangeLog)
  const priceRes = runPriceDiscoveryTick(s);

  const uniqueSellers = fillStats.filledSellers.size;
  let offBatchSellers = 0;
  if (!options?.allBatches) {
    for (const sid of fillStats.filledSellers) {
      if (sid === 'PLAYER') {
        offBatchSellers += 1;
        continue;
      }
      const sellerCo = lex.companyMap[sid];
      if (sellerCo && sellerCo.numId % 4 !== batchIdx) {
        offBatchSellers += 1;
      }
    }
  }

  const batchLabel = options?.allBatches
    ? `All ${activeBatch.length} companies managing orders (post/cancel/learn/buy)`
    : `1h tick (batch ${batchIdx + 1}/4: ${activeBatch.length} cos managing orders — post/cancel/learn/buy)`;
  const fillLabel = options?.allBatches
    ? `${fillStats.fills} fills across ${uniqueSellers} sellers`
    : `${fillStats.fills} fills across ${uniqueSellers} sellers (${offBatchSellers} off-batch included)`;

  return {
    ok: true,
    summary: `${batchLabel} @ h${lex.simHour}: ${fillLabel}, ${cancels} stale cancels, ${learns} bias updates.`,
    details: priceRes.summary,
  };
}

export function runAll200CompaniesNow(s: GameState): LiveTriggerResult {
  return tickLiveExchangeHour(s, { allBatches: true });
}

export function stepLiveExchangeHours(s: GameState, hours: number): LiveTriggerResult {
  const count = Math.max(1, Math.min(48, Math.floor(hours)));
  const lex = getLiveExchangeState(s);
  const startSpots: Record<string, number> = {};
  for (const [k, b] of Object.entries(lex.books)) {
    startSpots[k] = b.spot;
  }
  const startLogSeq = lex.nextLogSeq;

  for (let i = 0; i < count; i++) {
    tickLiveExchangeHour(s);
  }

  const newLogs = lex.liveExchangeLog.filter((l) => l.seq >= startLogSeq);
  const fills = newLogs.filter((l) => l.type === 'fill').length;
  const learns = newLogs.filter((l) => l.type === 'learn_adjust').length;
  const cancels = newLogs.filter((l) => l.type === 'cancel_stale').length;

  let biggestUp = { key: '', pct: 0 };
  let biggestDown = { key: '', pct: 0 };
  for (const [k, b] of Object.entries(lex.books)) {
    const prev = startSpots[k] ?? b.spot;
    const pct = ((b.spot - prev) / Math.max(0.01, prev)) * 100;
    if (pct > biggestUp.pct) biggestUp = { key: k, pct };
    if (pct < biggestDown.pct) biggestDown = { key: k, pct };
  }

  const moves = [
    biggestUp.key ? `↑ ${biggestUp.key} +${biggestUp.pct.toFixed(1)}%` : '',
    biggestDown.key ? `↓ ${biggestDown.key} ${biggestDown.pct.toFixed(1)}%` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return {
    ok: true,
    summary: `Stepped +${count}h (to h${lex.simHour}): ${fills} fills, ${cancels} stale cancels, ${learns} lessons learned${moves ? ` · Net moves: ${moves}` : ''}.`,
  };
}

export function simulateSupplyDump(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty = 5000
): LiveTriggerResult {
  if (!isTradeableOnExchange(itemId)) {
    return { ok: false, summary: `Skipped: ${RESOURCES[itemId]?.name ?? itemId} is not Exchange-tradeable.` };
  }
  const lex = getLiveExchangeState(s);
  const book = getOrCreateBook(lex, s, itemId, quality);
  const spotBefore = book.spot;
  const seller =
    lex.companies.find((c) => c.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus')) ??
    lex.companies[0];

  const dumpQty = Math.max(1, Math.floor(qty));
  const askPrice = r2(Math.max(book.basePrice * 0.5, spotBefore * 0.94));
  const fee = r2(dumpQty * askPrice * EXCHANGE_MARKET_FEE_RATE);
  seller.cash = r2(Math.max(0, seller.cash - fee));
  const seq = lex.nextOrderSeq++;
  book.asks.push({
    id: `LX-${seq}`,
    side: 'ask',
    ownerId: seller.id,
    ownerName: seller.name,
    itemId,
    quality: book.quality,
    qty: dumpQty,
    unitPrice: askPrice,
    feePaid: fee,
    createdSimHour: lex.simHour,
    createdSeq: seq,
    feeRefundableAtSimHour: lex.simHour + EXCHANGE_FEE_REFUND_DELAY_HOURS,
    expiresAtSimHour: lex.simHour + 168,
  });
  book.asks.sort(sortAsksPriority);
  pushLiveLog(lex, {
    type: 'post_ask',
    simHour: lex.simHour,
    companyId: seller.id,
    companyName: seller.name,
    itemId,
    quality: book.quality,
    qty: dumpQty,
    price: askPrice,
    feeUsd: fee,
    deltaUsd: -fee,
    reason: `Stress supply dump: #${seller.id} listed ${dumpQty.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId}${itemSupportsQuality(itemId) ? ` Q${book.quality}` : ''} @ $${askPrice.toFixed(2)}`,
  });

  book.hourSupply += dumpQty;
  syncBookToGameMarket(s, book);
  runPriceDiscoveryTick(s, { logQuiet: true });

  const spotAfter = book.spot;
  const pct = ((spotAfter - spotBefore) / Math.max(0.01, spotBefore)) * 100;
  return {
    ok: true,
    summary: `Supply dump (+${dumpQty.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId}${itemSupportsQuality(itemId) ? ` Q${book.quality}` : ''}): listed ${dumpQty.toLocaleString()} @ $${askPrice.toFixed(2)} · spot $${spotBefore.toFixed(2)} → $${spotAfter.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%).`,
  };
}

export function simulateDemandSpike(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty = 5000
): LiveTriggerResult {
  if (!isTradeableOnExchange(itemId)) {
    return { ok: false, summary: `Skipped: ${RESOURCES[itemId]?.name ?? itemId} is not Exchange-tradeable.` };
  }
  const lex = getLiveExchangeState(s);
  const book = getOrCreateBook(lex, s, itemId, quality);
  const spotBefore = book.spot;
  const buyer =
    lex.companies.find((c) => c.itemFlows.some((f) => f.itemId === itemId && (f.status === 'deficit' || f.status === 'retail_buy'))) ??
    lex.companies[1];

  const spikeQty = Math.max(1, Math.floor(qty));
  // Temporarily ensure buyer has sufficient stress-test purchasing power so slippage is measurable
  const stressBudget = Math.max(buyer.cash, spikeQty * spotBefore * 1.5);
  const prevCash = buyer.cash;
  buyer.cash = r2(stressBudget);

  let rem = spikeQty;
  let filled = 0;
  let spent = 0;

  book.asks.sort(sortAsksPriority);
  for (let i = 0; i < book.asks.length && rem > 0; ) {
    const ask = book.asks[i];
    const res = executeFillOnAsk(lex, s, book, i, buyer, rem, { recordDemand: false });
    if (res.filled <= 0) {
      i += 1;
      continue;
    }
    rem -= res.filled;
    filled += res.filled;
    spent = r2(spent + res.spent);
    if (i < book.asks.length && book.asks[i] === ask && ask.qty > 0) i += 1;
  }

  if (rem > 0) {
    const blockedReason: LiveWaitingDemandReason =
      book.asks.length > 0 ? 'insufficient_cash' : 'no_asks';
    // Ask-only order book: record unfilled spike demand as unpriced waiting demand (no priced bid created)
    recordWaitingDemand(book, {
      itemId,
      minQuality: book.quality,
      qty: rem,
      acceptsHigherQuality: false,
      ownerId: buyer.id,
      ownerName: buyer.name,
      createdSimHour: lex.simHour,
      blockedReason,
    });
    pushLiveLog(lex, {
      type: 'waiting_demand',
      simHour: lex.simHour,
      companyId: buyer.id,
      companyName: buyer.name,
      itemId,
      quality: book.quality,
      qty: rem,
      price: 0,
      feeUsd: 0,
      deltaUsd: 0,
      blockedReason,
      reason: `Stress demand spike: #${buyer.id} waiting demand (unpriced) for ${rem.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId}${itemSupportsQuality(itemId) ? ` Q${book.quality}` : ''} [${blockedReason}]`,
    });
  } else {
    recordWaitingDemand(book, {
      itemId,
      minQuality: book.quality,
      qty: 0,
      acceptsHigherQuality: false,
      ownerId: buyer.id,
      ownerName: buyer.name,
      createdSimHour: lex.simHour,
    });
  }

  // Keep buyer cash realistic (restore original cash minus up to half, never inflating free money)
  buyer.cash = r2(Math.max(0, prevCash - Math.min(prevCash * 0.5, spent)));

  book.hourDemand += spikeQty;
  runPriceDiscoveryTick(s, { logQuiet: true });

  const spotAfter = book.spot;
  const avgFill = filled > 0 ? spent / filled : spotBefore;
  const slippagePct = ((avgFill - spotBefore) / Math.max(0.01, spotBefore)) * 100;
  const pct = ((spotAfter - spotBefore) / Math.max(0.01, spotBefore)) * 100;
  return {
    ok: true,
    summary: `Demand spike (+${spikeQty.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId}${itemSupportsQuality(itemId) ? ` Q${book.quality}` : ''}): swept ${filled.toLocaleString()} asks (avg $${avgFill.toFixed(2)}, ${slippagePct >= 0 ? '+' : ''}${slippagePct.toFixed(2)}% slippage), ${rem.toLocaleString()} waiting demand · spot $${spotBefore.toFixed(2)} → $${spotAfter.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%).`,
  };
}

export function recordPlayerExchangeImpact(
  s: GameState,
  opts: {
    action: 'buy' | 'sell' | 'place_buy_order' | 'cancel_order';
    itemId: ResourceId;
    quality: number;
    qty: number;
    price: number;
    feeUsd?: number;
    reason: string;
  }
): void {
  // Only trace if liveExchange is already active or lazily initialized safely (never mutates player s.cash / s.inventory)
  if (!stateStore.has(s)) return;
  const lex = getLiveExchangeState(s);
  const q = sanitizeItemQuality(opts.itemId, opts.quality);
  const book = getOrCreateBook(lex, s, opts.itemId, q);
  if (opts.action === 'buy') {
    book.hourDemand += opts.qty;
    book.hourVol += opts.qty;
    book.hourNotional = r2(book.hourNotional + opts.qty * opts.price);
  } else if (opts.action === 'sell') {
    book.hourSupply += opts.qty;
    book.hourVol += opts.qty;
    book.hourNotional = r2(book.hourNotional + opts.qty * opts.price);
  }
  pushLiveLog(lex, {
    type: 'player_impact',
    simHour: lex.simHour,
    companyId: 'PLAYER',
    companyName: s.companyName || 'Player',
    itemId: opts.itemId,
    quality: q,
    qty: opts.qty,
    price: opts.price,
    feeUsd: opts.feeUsd ?? 0,
    deltaUsd: opts.action === 'buy' ? -r2(opts.qty * opts.price) : r2(opts.qty * opts.price),
    reason: opts.reason,
  });
}
