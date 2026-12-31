import { getRoster200, type ItemFlowBalance, type RosterCompany } from '../ai/roster200';
import {
  EXCHANGE_FEE_REFUND_DELAY_HOURS,
  EXCHANGE_MARKET_FEE_RATE,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  RESOURCE_LIST,
  RESOURCES,
} from '../data/catalog';
import type { GameState, OrderBookLevel, ResourceId } from '../types';

export const LIVE_EXCHANGE_LOG_MAX = 250;

export type LiveExchangeEventType =
  | 'produce'
  | 'consume'
  | 'retail_drain'
  | 'post_ask'
  | 'post_bid'
  | 'fill'
  | 'cancel_stale'
  | 'fee_lost'
  | 'fee_refunded'
  | 'learn_adjust'
  | 'price_tick'
  | 'player_impact';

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
  id: string; // "0" .. "199"
  numId: number;
  name: string;
  level: number;
  specialty: string;
  trait: string;
  cash: number;
  stock: Record<string, number>; // `${itemId}:Q${q}` -> units (may carry fractional production)
  itemFlows: ItemFlowBalance[];
  personality: LiveCompanyPersonality;
  memory: Record<string, LiveCompanyItemMemory>; // `${itemId}:Q${q}`
}

export interface LiveExchangeOrder {
  id: string;
  side: 'ask' | 'bid';
  ownerId: string; // "0".."199" or "PLAYER"
  ownerName: string;
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitPrice: number;
  feePaid: number;
  createdSimHour: number;
  feeRefundableAtSimHour: number;
  expiresAtSimHour: number;
  isOverpricedTest?: boolean;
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
  bids: LiveExchangeOrder[];
  history: LivePriceHistoryPoint[];
}

export interface LiveExchangeState {
  seed: number;
  simHour: number;
  nextOrderSeq: number;
  nextLogSeq: number;
  companies: LiveExchangeCompany[];
  companyMap: Record<string, LiveExchangeCompany>;
  books: Record<string, LiveQualityBook>; // `${itemId}:Q${quality}`
  liveExchangeLog: LiveExchangeLogEntry[];
}

export interface LiveTriggerResult {
  ok: boolean;
  summary: string;
  details?: string;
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

export function qualityMultiplier(quality: number): number {
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
  return q === 0 ? 1 : 1 + Math.log1p(q * 0.45) * 0.22 + q * 0.03;
}

export function bookKey(itemId: ResourceId, quality: number): string {
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
  return `${itemId}:Q${q}`;
}

export function isTradeableOnExchange(itemId: ResourceId): boolean {
  return Boolean(RESOURCES[itemId]) && !NON_EXCHANGEABLE_ITEMS.has(itemId) && !LEGACY_ITEM_IDS.has(itemId);
}

function derivePersonality(c: RosterCompany, numId: number): LiveCompanyPersonality {
  const t = c.trait.toLowerCase();
  let pricingBias = ((numId % 9) - 4) * 0.008; // -0.032 .. +0.032
  let patienceHours = 24 + (numId % 5) * 12; // 24, 36, 48, 60, 72
  let restockThresholdHours = 16 + (numId % 4) * 6; // 16..34
  let sellTriggerHours = 5 + (numId % 4) * 3; // 5..14
  let maxOverpayPct = 0.08 + (numId % 5) * 0.03; // 8%..20%
  let learningRate = 0.2 + (numId % 5) * 0.05; // 0.20..0.40

  if (t.includes('aggressive') || t.includes('volume') || t.includes('fast')) {
    pricingBias -= 0.015;
    patienceHours = Math.max(18, patienceHours - 12);
    sellTriggerHours = Math.max(3, sellTriggerHours - 2);
  }
  if (t.includes('premium') || t.includes('luxury') || t.includes('margin') || t.includes('patient')) {
    pricingBias += 0.02;
    patienceHours = Math.min(72, patienceHours + 12);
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

export function pushLiveLog(
  lex: LiveExchangeState,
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
  lex.liveExchangeLog.push(full);
  if (lex.liveExchangeLog.length > LIVE_EXCHANGE_LOG_MAX) {
    lex.liveExchangeLog.splice(0, lex.liveExchangeLog.length - LIVE_EXCHANGE_LOG_MAX);
  }
  return full;
}

export function getOrCreateBook(
  lex: LiveExchangeState,
  s: GameState,
  itemId: ResourceId,
  quality: number
): LiveQualityBook {
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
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
    for (const k of Object.keys(sellersByKey)) {
      if (k.startsWith(`${r.id}:Q`)) activeQs.add(Number(k.split(':Q')[1]) || 0);
    }
    for (const k of Object.keys(buyersByKey)) {
      if (k.startsWith(`${r.id}:Q`)) activeQs.add(Number(k.split(':Q')[1]) || 0);
    }

    for (const q of activeQs) {
      const qb = q === 0 ? book : getOrCreateBook(lex, s, r.id, q);
      const k = qb.key;
      const sellers = sellersByKey[k] ?? [];
      const buyers = buyersByKey[k] ?? [];

      // Up to 3 baseline AI asks from actual producers
      const maxSellers = Math.min(3, sellers.length);
      for (let i = 0; i < maxSellers; i++) {
        const { co, flow } = sellers[i];
        const qty = Math.max(5, Math.min(Math.round(flow.netPerDay * 0.2), Math.floor(getCompanyStock(co, r.id, q) * 0.5) || Math.round(flow.netPerDay * 0.15)));
        const price = r2(qb.spot * (1 + 0.008 * (i + 1) + Math.max(0, co.personality.pricingBias * 0.5)));
        const fee = r2(qty * price * EXCHANGE_MARKET_FEE_RATE);
        if (qty > 0 && co.cash >= fee) {
          consumeCompanyStockExact(co, r.id, q, qty);
          co.cash = r2(co.cash - fee);
          qb.asks.push({
            id: `LX-${lex.nextOrderSeq++}`,
            side: 'ask',
            ownerId: co.id,
            ownerName: co.name,
            itemId: r.id,
            quality: q,
            qty,
            unitPrice: price,
            feePaid: fee,
            createdSimHour: Math.max(0, lex.simHour - (i + 1) * 4),
            feeRefundableAtSimHour: Math.max(0, lex.simHour - (i + 1) * 4) + EXCHANGE_FEE_REFUND_DELAY_HOURS,
            expiresAtSimHour: Math.max(0, lex.simHour - (i + 1) * 4) + 168,
          });
        }
      }

      // If no specific roster seller for Q0 item, ensure a Conglomerate Trader provides depth
      if (qb.asks.length === 0 && q === 0) {
        const idx = Math.floor(r.basePrice * 7 + lex.companies.length) % lex.companies.length;
        const co = lex.companies[idx] ?? lex.companies[0];
        const qty = Math.max(15, Math.round(250 / Math.sqrt(Math.max(0.25, r.basePrice))));
        const price = r2(qb.spot * 1.012);
        const fee = r2(qty * price * EXCHANGE_MARKET_FEE_RATE);
        getOrCreateMemory(co, r.id, 0);
        qb.asks.push({
          id: `LX-${lex.nextOrderSeq++}`,
          side: 'ask',
          ownerId: co.id,
          ownerName: co.name,
          itemId: r.id,
          quality: 0,
          qty,
          unitPrice: price,
          feePaid: fee,
          createdSimHour: 0,
          feeRefundableAtSimHour: EXCHANGE_FEE_REFUND_DELAY_HOURS,
          expiresAtSimHour: 168,
        });
      }

      // Up to 3 baseline AI bids from actual buyers
      const maxBuyers = Math.min(3, buyers.length);
      for (let i = 0; i < maxBuyers; i++) {
        const { co, flow } = buyers[i];
        const rawQty = Math.max(5, Math.round(flow.consumedPerDay * 0.2));
        const price = r2(qb.spot * (1 - 0.008 * (i + 1)));
        const maxAffordable = Math.floor((co.cash * 0.25) / Math.max(0.01, price));
        const qty = Math.min(rawQty, maxAffordable);
        if (qty >= 1) {
          co.cash = r2(co.cash - qty * price);
          qb.bids.push({
            id: `LX-${lex.nextOrderSeq++}`,
            side: 'bid',
            ownerId: co.id,
            ownerName: co.name,
            itemId: r.id,
            quality: q,
            qty,
            unitPrice: price,
            feePaid: 0,
            createdSimHour: Math.max(0, lex.simHour - (i + 1) * 3),
            feeRefundableAtSimHour: 0,
            expiresAtSimHour: Math.max(0, lex.simHour - (i + 1) * 3) + 168,
          });
        }
      }

      if (qb.bids.length === 0 && q === 0) {
        const idx = Math.floor(r.basePrice * 13 + 5) % lex.companies.length;
        const co = lex.companies[idx] ?? lex.companies[1];
        const qty = Math.max(15, Math.round(220 / Math.sqrt(Math.max(0.25, r.basePrice))));
        const price = r2(qb.spot * 0.988);
        if (co.cash >= qty * price) {
          co.cash = r2(co.cash - qty * price);
          getOrCreateMemory(co, r.id, 0);
          qb.bids.push({
            id: `LX-${lex.nextOrderSeq++}`,
            side: 'bid',
            ownerId: co.id,
            ownerName: co.name,
            itemId: r.id,
            quality: 0,
            qty,
            unitPrice: price,
            feePaid: 0,
            createdSimHour: 0,
            feeRefundableAtSimHour: 0,
            expiresAtSimHour: 168,
          });
        }
      }

      qb.asks.sort((a, b) => a.unitPrice - b.unitPrice);
      qb.bids.sort((a, b) => b.unitPrice - a.unitPrice);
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
        const seedProd = Math.max(1, Math.round(f.producedPerDay * 0.25));
        const k = bookKey(f.itemId, f.quality);
        stock[k] = (stock[k] ?? 0) + seedProd;
      }
      if (f.consumedPerDay > 0) {
        const seedNeed = Math.max(1, Math.round(f.consumedPerDay * 0.33));
        const k = bookKey(f.itemId, f.quality);
        stock[k] = (stock[k] ?? 0) + seedNeed;
      }
    }
    const co: LiveExchangeCompany = {
      id: rc.id,
      numId,
      name: rc.name,
      level: rc.level,
      specialty: rc.specialty,
      trait: rc.trait,
      cash: r2(rc.cash),
      stock,
      itemFlows: flows,
      personality: derivePersonality(rc, numId),
      memory: {},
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
    companies,
    companyMap,
    books: {},
    liveExchangeLog: [],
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
  return {
    ok: true,
    summary: `Cleared ${count} trace log entries.`,
  };
}

export function getCompanyOpenOrders(lex: LiveExchangeState, companyId: string): LiveExchangeOrder[] {
  const out: LiveExchangeOrder[] = [];
  for (const b of Object.values(lex.books)) {
    for (const a of b.asks) {
      if (a.ownerId === companyId) out.push(a);
    }
    for (const bid of b.bids) {
      if (bid.ownerId === companyId) out.push(bid);
    }
  }
  return out.sort((a, b) => a.createdSimHour - b.createdSimHour);
}

export function getCombinedOrderBookWithPlayer(
  s: GameState,
  itemId: ResourceId,
  quality: number
): {
  book: LiveQualityBook;
  asks: LiveExchangeOrder[];
  bids: LiveExchangeOrder[];
} {
  const lex = getLiveExchangeState(s);
  const book = getOrCreateBook(lex, s, itemId, quality);
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
  const playerAsks: LiveExchangeOrder[] = [];
  const playerBids: LiveExchangeOrder[] = [];

  for (const ord of s.exchangeOrders) {
    if (ord.status !== 'OPEN' || ord.itemId !== itemId || ord.quality !== q) continue;
    const mapped: LiveExchangeOrder = {
      id: ord.id,
      side: ord.type === 'SELL' ? 'ask' : 'bid',
      ownerId: 'PLAYER',
      ownerName: `PLAYER (${s.companyName})`,
      itemId: ord.itemId,
      quality: ord.quality,
      qty: ord.quantity,
      unitPrice: ord.unitPrice,
      feePaid: ord.feePaid,
      createdSimHour: Math.floor(ord.createdTotalHours),
      feeRefundableAtSimHour: Math.floor(ord.feeRefundableAtTotalHours),
      expiresAtSimHour: Math.floor(ord.expiresAtTotalHours ?? (ord.createdTotalHours + 168)),
    };
    if (mapped.side === 'ask') playerAsks.push(mapped);
    else playerBids.push(mapped);
  }

  const asks = [...book.asks, ...playerAsks].sort((a, b) => a.unitPrice - b.unitPrice);
  const bids = [...book.bids, ...playerBids].sort((a, b) => b.unitPrice - a.unitPrice);
  return { book, asks, bids };
}

function syncBookToGameMarket(s: GameState, book: LiveQualityBook): void {
  const entry = s.market[book.itemId];
  if (!entry) return;

  const toLevel = (o: LiveExchangeOrder): OrderBookLevel => ({
    price: o.unitPrice,
    qty: Math.max(1, Math.round(o.qty)),
    seller: o.ownerId === 'PLAYER' ? s.companyName : `${o.ownerName} (#${o.ownerId})`,
    quality: o.quality,
  });

  if (book.quality === 0) {
    entry.prevPrice = entry.price;
    entry.price = book.spot;
    entry.volume24h = Math.max(1, Math.round(book.vol24h));
    entry.history.push(entry.price);
    if (entry.history.length > 168) entry.history.shift();
    entry.bids = book.bids.slice(0, 8).map(toLevel);
    entry.asks = book.asks.slice(0, 8).map(toLevel);
  }

  if (!entry.ordersByQuality) entry.ordersByQuality = {};
  entry.ordersByQuality[book.quality] = {
    lastPrice: book.spot,
    bids: book.bids.slice(0, 8).map(toLevel),
    asks: book.asks.slice(0, 8).map(toLevel),
  };
}

function executeFillOnAsk(
  lex: LiveExchangeState,
  s: GameState,
  book: LiveQualityBook,
  askIdx: number,
  buyer: LiveExchangeCompany,
  qtyWanted: number
): { filled: number; spent: number; avgPrice: number } {
  const ask = book.asks[askIdx];
  if (!ask || ask.qty <= 0 || qtyWanted <= 0) return { filled: 0, spent: 0, avgPrice: 0 };

  const maxAffordable = Math.floor(buyer.cash / Math.max(0.01, ask.unitPrice));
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
  book.hourDemand += fillQty;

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
    reason: `#${buyer.id} ${buyer.name} bought ${fillQty} ${RESOURCES[ask.itemId]?.name ?? ask.itemId} Q${ask.quality} from #${ask.ownerId} @ $${ask.unitPrice.toFixed(2)}`,
  });

  syncBookToGameMarket(s, book);
  return { filled: fillQty, spent: gross, avgPrice: ask.unitPrice };
}

function executeFillOnBid(
  lex: LiveExchangeState,
  s: GameState,
  book: LiveQualityBook,
  bidIdx: number,
  seller: LiveExchangeCompany,
  qtyOffered: number
): { filled: number; gross: number; fee: number } {
  const bid = book.bids[bidIdx];
  if (!bid || bid.qty <= 0 || qtyOffered <= 0) return { filled: 0, gross: 0, fee: 0 };

  const fillQty = Math.min(bid.qty, Math.floor(qtyOffered));
  if (fillQty <= 0) return { filled: 0, gross: 0, fee: 0 };

  const gross = r2(fillQty * bid.unitPrice);
  const fee = r2(gross * EXCHANGE_MARKET_FEE_RATE);
  const net = r2(gross - fee);
  seller.cash = r2(seller.cash + net);

  const buyer = lex.companyMap[bid.ownerId];
  if (buyer) {
    addCompanyStock(buyer, bid.itemId, bid.quality, fillQty);
    const bMem = getOrCreateMemory(buyer, bid.itemId, bid.quality);
    bMem.fillsCount += 1;
    bMem.lastFillSimHour = lex.simHour;
    bMem.lastNote = `Bid filled ${fillQty}u @ $${bid.unitPrice.toFixed(2)}`;
  }

  const sMem = getOrCreateMemory(seller, bid.itemId, bid.quality);
  sMem.fillsCount += 1;
  sMem.lastFillSimHour = lex.simHour;
  sMem.lastNote = `Sold ${fillQty}u into bid @ $${bid.unitPrice.toFixed(2)}`;

  bid.qty = Math.round(bid.qty - fillQty);
  if (bid.qty <= 0) {
    book.bids.splice(bidIdx, 1);
  }

  book.hourVol += fillQty;
  book.hourNotional = r2(book.hourNotional + gross);
  book.hourSupply += fillQty;

  pushLiveLog(lex, {
    type: 'fill',
    simHour: lex.simHour,
    companyId: seller.id,
    companyName: seller.name,
    itemId: bid.itemId,
    quality: bid.quality,
    qty: fillQty,
    price: bid.unitPrice,
    feeUsd: fee,
    deltaUsd: net,
    reason: `#${seller.id} ${seller.name} sold ${fillQty} ${RESOURCES[bid.itemId]?.name ?? bid.itemId} Q${bid.quality} into #${bid.ownerId} bid @ $${bid.unitPrice.toFixed(2)} (fee $${fee.toFixed(2)})`,
  });

  syncBookToGameMarket(s, book);
  return { filled: fillQty, gross, fee };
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
      if (isTradeableOnExchange(inp.itemId)) {
        const b = getOrCreateBook(lex, s, inp.itemId, inp.quality);
        b.hourDemand += res.taken * 0.25;
      }
      if (doLog && res.taken >= 0.05) {
        pushLiveLog(lex, {
          type: 'consume',
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: inp.itemId,
          quality: inp.quality,
          qty: res.taken,
          price: 0,
          feeUsd: 0,
          deltaUsd: 0,
          reason: `#${co.id} consumed ${res.taken.toFixed(1)} ${inp.name} (Q${inp.quality}+ req)`,
        });
      }
    }
  }

  const outputs = co.itemFlows.filter((f) => f.producedPerDay > 0);
  for (const out of outputs) {
    const qty = r4((out.producedPerDay / 24) * efficiency);
    if (qty <= 0) continue;
    addCompanyStock(co, out.itemId, out.quality, qty);
    producedUnits += qty;
    prodSummary.push(`${qty.toFixed(1)} ${out.name} Q${out.quality}`);
    if (isTradeableOnExchange(out.itemId)) {
      const b = getOrCreateBook(lex, s, out.itemId, out.quality);
      b.hourSupply += qty * 0.25;
    }
    if (doLog && qty >= 0.05) {
      pushLiveLog(lex, {
        type: 'produce',
        simHour: lex.simHour,
        companyId: co.id,
        companyName: co.name,
        itemId: out.itemId,
        quality: out.quality,
        qty,
        price: 0,
        feeUsd: 0,
        deltaUsd: 0,
        reason: `#${co.id} produced ${qty.toFixed(1)} ${out.name} Q${out.quality} (${Math.round(efficiency * 100)}% eff)`,
      });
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
      if (doLog && res.taken >= 0.1) {
        pushLiveLog(lex, {
          type: 'retail_drain',
          simHour: lex.simHour,
          companyId: co.id,
          companyName: co.name,
          itemId: rf.itemId,
          quality: Math.round(res.avgQ),
          qty: res.taken,
          price: retailPrice,
          feeUsd: 0,
          deltaUsd: rev,
          reason: `Consumers bought ${res.taken.toFixed(1)} ${rf.name} Q${Math.round(res.avgQ)} @ $${retailPrice.toFixed(2)} retail (+$${rev.toLocaleString()})`,
        });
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

export function runCompanyTrySellSurplus(
  s: GameState,
  companyId: string,
  options?: { forceOverpricedPct?: number }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  const forcePct = options?.forceOverpricedPct;
  const sellCandidates: Array<{ itemId: ResourceId; quality: number; sellQty: number; name: string }> = [];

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
      sellCandidates.push({
        itemId: f.itemId,
        quality: f.quality,
        sellQty: Math.min(excess, Math.max(10, Math.round(f.producedPerDay * 0.5) || excess)),
        name: f.name,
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
      sellCandidates.push({
        itemId,
        quality: q,
        sellQty: Math.floor(qty),
        name: RESOURCES[itemId]?.name ?? itemId,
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

  // Pick largest notional candidate
  sellCandidates.sort((a, b) => {
    const va = a.sellQty * (RESOURCES[a.itemId]?.basePrice ?? 1);
    const vb = b.sellQty * (RESOURCES[b.itemId]?.basePrice ?? 1);
    return vb - va;
  });

  const pick = sellCandidates[0];
  const book = getOrCreateBook(lex, s, pick.itemId, pick.quality);
  const mem = getOrCreateMemory(co, pick.itemId, pick.quality);
  const pctOffset =
    typeof forcePct === 'number' ? forcePct : co.personality.pricingBias + mem.priceAdjustmentBias;
  const minClamp = book.basePrice * 0.5;
  const maxClamp = book.basePrice * 2.2;
  const unitPrice = r2(clamp(book.spot * (1 + pctOffset), minClamp, maxClamp));

  let qtyRem = Math.floor(pick.sellQty);
  consumeCompanyStockExact(co, pick.itemId, pick.quality, qtyRem);

  let filledTotal = 0;
  let grossTotal = 0;

  // Match against bids priced >= unitPrice (skip matching if testing forced overpriced ask unless bid is insanely high)
  book.bids.sort((a, b) => b.unitPrice - a.unitPrice);
  for (let i = 0; i < book.bids.length && qtyRem > 0; ) {
    const bid = book.bids[i];
    if (bid.ownerId === co.id) {
      i += 1;
      continue;
    }
    if (bid.unitPrice < unitPrice) break;
    const res = executeFillOnBid(lex, s, book, i, co, qtyRem);
    if (res.filled <= 0) {
      i += 1;
      continue;
    }
    qtyRem -= res.filled;
    filledTotal += res.filled;
    grossTotal = r2(grossTotal + res.gross);
    if (i < book.bids.length && book.bids[i] === bid && bid.qty > 0) i += 1;
  }

  if (qtyRem > 0) {
    const fee = r2(qtyRem * unitPrice * EXCHANGE_MARKET_FEE_RATE);
    if (co.cash < fee) {
      // Return unsold stock
      addCompanyStock(co, pick.itemId, pick.quality, qtyRem);
      return {
        ok: filledTotal > 0,
        summary:
          filledTotal > 0
            ? `#${co.id} filled ${filledTotal} ${pick.name} Q${pick.quality}; remaining ${qtyRem} skipped (insufficient cash for $${fee.toFixed(2)} fee).`
            : `Skipped: #${co.id} ${co.name} has insufficient cash ($${co.cash.toFixed(0)}) for $${fee.toFixed(2)} Exchange fee.`,
      };
    }

    co.cash = r2(co.cash - fee);
    const ord: LiveExchangeOrder = {
      id: `LX-${lex.nextOrderSeq++}`,
      side: 'ask',
      ownerId: co.id,
      ownerName: co.name,
      itemId: pick.itemId,
      quality: pick.quality,
      qty: qtyRem,
      unitPrice,
      feePaid: fee,
      createdSimHour: lex.simHour,
      feeRefundableAtSimHour: lex.simHour + EXCHANGE_FEE_REFUND_DELAY_HOURS,
      expiresAtSimHour: lex.simHour + 168,
      isOverpricedTest: typeof forcePct === 'number' && forcePct >= 0.15,
    };
    book.asks.push(ord);
    book.asks.sort((a, b) => a.unitPrice - b.unitPrice);
    book.hourSupply += qtyRem;
    syncBookToGameMarket(s, book);

    const pctDiff = Math.round(((unitPrice - book.spot) / Math.max(0.01, book.spot)) * 100);
    const sign = pctDiff >= 0 ? '+' : '';
    pushLiveLog(lex, {
      type: 'post_ask',
      simHour: lex.simHour,
      companyId: co.id,
      companyName: co.name,
      itemId: pick.itemId,
      quality: pick.quality,
      qty: qtyRem,
      price: unitPrice,
      feeUsd: fee,
      deltaUsd: -fee,
      reason: `Company #${co.id} posted Ask: ${qtyRem} ${pick.name} Q${pick.quality} @ $${unitPrice.toFixed(2)} (${sign}${pctDiff}% vs spot $${book.spot.toFixed(2)}, fee $${fee.toFixed(2)})`,
    });

    return {
      ok: true,
      summary: `Company #${co.id} posted Ask: ${qtyRem} ${pick.name} Q${pick.quality} @ $${unitPrice.toFixed(2)} (${sign}${pctDiff}% above spot${filledTotal > 0 ? `; also filled ${filledTotal}` : ''})`,
    };
  }

  return {
    ok: true,
    summary: `Company #${co.id} sold ${filledTotal} ${pick.name} Q${pick.quality} immediately into bids ($${grossTotal.toFixed(2)} gross).`,
  };
}

export function runCompanyTryBuyDeficit(s: GameState, companyId: string): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  const deficits: Array<{ flow: ItemFlowBalance; needQty: number; urgency: number }> = [];
  for (const f of co.itemFlows) {
    if (!isTradeableOnExchange(f.itemId)) continue;
    if (f.status !== 'deficit' && f.status !== 'retail_buy') continue;
    const netNeedPerDay = Math.max(1, f.consumedPerDay - f.producedPerDay);
    const targetStock = (netNeedPerDay / 24) * co.personality.restockThresholdHours;
    const have = getCompanyTotalStockAtLeastQ(co, f.itemId, f.quality);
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
  const target = deficits[0];
  const f = target.flow;
  const reqQ = f.quality;
  const reqBook = getOrCreateBook(lex, s, f.itemId, reqQ);
  const mem = getOrCreateMemory(co, f.itemId, reqQ);

  // Gather candidate asks from reqQ..12 if acceptsHigherQuality else exact reqQ
  const maxQ = f.acceptsHigherQuality ? 12 : reqQ;
  const candidateAsks: Array<{
    book: LiveQualityBook;
    ask: LiveExchangeOrder;
    effectiveScore: number;
  }> = [];

  const maxSpendPerUnit = reqBook.spot * (1 + co.personality.maxOverpayPct + Math.max(0, mem.priceAdjustmentBias));

  for (let q = reqQ; q <= maxQ; q++) {
    const k = bookKey(f.itemId, q);
    const qb = lex.books[k];
    if (!qb || qb.asks.length === 0) continue;
    // Value ratio: higher Q is worth slightly more if cost-effective
    const qValueBonus = qualityMultiplier(q) / Math.max(0.1, qualityMultiplier(reqQ));
    for (const ask of qb.asks) {
      if (ask.ownerId === co.id || ask.qty <= 0) continue;
      const adjustedUnitCost = ask.unitPrice / qValueBonus;
      if (adjustedUnitCost <= maxSpendPerUnit) {
        candidateAsks.push({ book: qb, ask, effectiveScore: adjustedUnitCost });
      }
    }
  }

  candidateAsks.sort((a, b) => a.effectiveScore - b.effectiveScore);

  let remNeed = target.needQty;
  let totalBought = 0;
  let totalSpent = 0;
  const boughtQualities = new Set<number>();

  for (const cand of candidateAsks) {
    if (remNeed <= 0 || co.cash < cand.ask.unitPrice) break;
    const idx = cand.book.asks.indexOf(cand.ask);
    if (idx < 0) continue;
    const res = executeFillOnAsk(lex, s, cand.book, idx, co, remNeed);
    if (res.filled > 0) {
      remNeed -= res.filled;
      totalBought += res.filled;
      totalSpent = r2(totalSpent + res.spent);
      boughtQualities.add(cand.ask.quality);
    }
  }

  // If deficit still remains, post a limit bid on reqQ
  if (remNeed >= 1) {
    const bidPrice = r2(
      clamp(
        reqBook.spot * (1 - 0.015 + co.personality.pricingBias * 0.4 - mem.priceAdjustmentBias * 0.3),
        reqBook.basePrice * 0.5,
        reqBook.basePrice * 1.9
      )
    );
    const maxAfford = Math.floor((co.cash * 0.6) / Math.max(0.01, bidPrice));
    const bidQty = Math.min(remNeed, maxAfford);
    if (bidQty >= 1) {
      const escrow = r2(bidQty * bidPrice);
      co.cash = r2(co.cash - escrow);
      reqBook.bids.push({
        id: `LX-${lex.nextOrderSeq++}`,
        side: 'bid',
        ownerId: co.id,
        ownerName: co.name,
        itemId: f.itemId,
        quality: reqQ,
        qty: bidQty,
        unitPrice: bidPrice,
        feePaid: 0,
        createdSimHour: lex.simHour,
        feeRefundableAtSimHour: lex.simHour,
        expiresAtSimHour: lex.simHour + 168,
      });
      reqBook.bids.sort((a, b) => b.unitPrice - a.unitPrice);
      reqBook.hourDemand += bidQty;
      syncBookToGameMarket(s, reqBook);

      pushLiveLog(lex, {
        type: 'post_bid',
        simHour: lex.simHour,
        companyId: co.id,
        companyName: co.name,
        itemId: f.itemId,
        quality: reqQ,
        qty: bidQty,
        price: bidPrice,
        feeUsd: 0,
        deltaUsd: -escrow,
        reason: `Company #${co.id} posted Bid: ${bidQty} ${f.name} Q${reqQ}+ @ $${bidPrice.toFixed(2)} (escrow $${escrow.toLocaleString()})`,
      });

      return {
        ok: true,
        summary:
          totalBought > 0
            ? `#${co.id} bought ${totalBought} ${f.name} (Q${[...boughtQualities].join(',Q')}) + posted Bid for ${bidQty} Q${reqQ} @ $${bidPrice.toFixed(2)}.`
            : `#${co.id} posted Bid: ${bidQty} ${f.name} Q${reqQ}+ @ $${bidPrice.toFixed(2)} (no cheap asks under $${maxSpendPerUnit.toFixed(2)}).`,
      };
    } else if (totalBought === 0) {
      return {
        ok: false,
        summary: `Skipped: #${co.id} ${co.name} has insufficient cash ($${co.cash.toFixed(0)}) to buy ${f.name} Q${reqQ}+.`,
      };
    }
  }

  return {
    ok: totalBought > 0,
    summary:
      totalBought > 0
        ? `#${co.id} bought ${totalBought} ${f.name} (Q${[...boughtQualities].join(',Q')}) for $${totalSpent.toLocaleString()}.`
        : `Skipped: #${co.id} ${co.name} could not place buy order.`,
  };
}

export function runCompanyCancelStaleOrders(
  s: GameState,
  companyId: string,
  options?: { forceAll?: boolean }
): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };
  const forceAll = Boolean(options?.forceAll);

  let cancelledCount = 0;
  let feesLost = 0;
  let feesRefunded = 0;
  const reasons: string[] = [];

  for (const book of Object.values(lex.books)) {
    // Check Asks
    for (let i = book.asks.length - 1; i >= 0; i--) {
      const ord = book.asks[i];
      if (ord.ownerId !== companyId) continue;
      const age = Math.max(0, lex.simHour - ord.createdSimHour);
      const isExpired = lex.simHour >= ord.expiresAtSimHour;
      const isStale = age >= co.personality.patienceHours || isExpired;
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

export function runCompanyLearningStep(s: GameState, companyId: string): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[companyId];
  if (!co) return { ok: false, summary: `Company #${companyId} not found.` };

  const openOrders = getCompanyOpenOrders(lex, companyId);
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
    const bidDepth = book.bids.reduce((a, o) => a + o.qty, 0);
    const bookImbalance = (bidDepth - askDepth) / Math.max(10, bidDepth + askDepth);
    const flowImbalance =
      (book.hourDemand - book.hourSupply) / Math.max(25, book.hourDemand + book.hourSupply);
    const rollingImbalance =
      (book.rollingDemand24h - book.rollingSupply24h) /
      Math.max(100, book.rollingDemand24h + book.rollingSupply24h);

    const pressure = clamp(
      flowImbalance * 0.65 + bookImbalance * 0.25 + rollingImbalance * 0.1,
      -1,
      1
    );
    book.lastHourPressure = r4(pressure);

    const vol = RESOURCES[book.itemId]?.volatility ?? 0.04;
    const revForce = (book.basePrice - book.spot) / Math.max(0.01, book.basePrice);
    const sensitivity = clamp(0.03 + vol * 0.65, 0.03, 0.11);
    const pctMove = pressure * sensitivity + revForce * 0.04;

    book.prevSpot = book.spot;
    const rawNext = book.spot * (1 + pctMove);
    const nextSpot = r2(clamp(rawNext, book.basePrice * 0.45, book.basePrice * 2.4));
    book.spot = nextSpot;
    book.lastHourlyDeltaPct = r2(((nextSpot - book.prevSpot) / Math.max(0.01, book.prevSpot)) * 100);

    const why =
      Math.abs(pressure) < 0.03
        ? `Balanced flow (S ${Math.round(book.hourSupply)} vs D ${Math.round(book.hourDemand)})`
        : pressure > 0
          ? `Demand excess (D ${Math.round(book.hourDemand)} > S ${Math.round(book.hourSupply)}, P +${pressure.toFixed(2)})`
          : `Supply excess (S ${Math.round(book.hourSupply)} > D ${Math.round(book.hourDemand)}, P ${pressure.toFixed(2)})`;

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
    if (book.history.length > 72) book.history.shift();

    if (Math.abs(book.lastHourlyDeltaPct) >= 0.05) {
      movedCount += 1;
      if (book.lastHourlyDeltaPct > topUp.pct) topUp = { key: book.key, pct: book.lastHourlyDeltaPct };
      if (book.lastHourlyDeltaPct < topDown.pct) topDown = { key: book.key, pct: book.lastHourlyDeltaPct };
    }

    if (options?.logQuiet || Math.abs(book.lastHourlyDeltaPct) >= 0.25 || book.hourVol >= 25) {
      pushLiveLog(lex, {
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
      });
    }

    book.hourSupply = 0;
    book.hourDemand = 0;
    book.hourVol = 0;
    book.hourNotional = 0;
    syncBookToGameMarket(s, book);
  }

  const moverText = [
    topUp.key ? `↑ ${topUp.key} +${topUp.pct.toFixed(2)}%` : '',
    topDown.key ? `↓ ${topDown.key} ${topDown.pct.toFixed(2)}%` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return {
    ok: true,
    summary: `Price discovery tick @ h${lex.simHour}: updated ${Object.keys(lex.books).length} quality books (${movedCount} moved${moverText ? ` · ${moverText}` : ''}).`,
  };
}

function runCompanyTradeCycle(
  s: GameState,
  co: LiveExchangeCompany
): { fills: number; cancels: number; learns: number } {
  const beforeLen = getLiveExchangeState(s).liveExchangeLog.length;
  runCompanyTryBuyDeficit(s, co.id);
  runCompanyTrySellSurplus(s, co.id);
  const cancelRes = runCompanyCancelStaleOrders(s, co.id, { forceAll: false });
  const learnRes = runCompanyLearningStep(s, co.id);
  const afterLogs = getLiveExchangeState(s).liveExchangeLog.slice(beforeLen);
  const fills = afterLogs.filter((l) => l.type === 'fill').length;
  return {
    fills,
    cancels: cancelRes.ok ? 1 : 0,
    learns: learnRes.ok && learnRes.summary.includes('updated') ? 1 : 0,
  };
}

export function tickLiveExchangeHour(s: GameState, options?: { allBatches?: boolean }): LiveTriggerResult {
  const lex = getLiveExchangeState(s);
  lex.simHour += 1;
  const batchIdx = lex.simHour % 4;
  const logProd = Boolean(options?.allBatches);

  // 1. All 200 companies produce/consume 1h of material flows
  for (const co of lex.companies) {
    runCompanyProduceConsume(s, co.id, { logEntries: logProd && co.numId < 8 });
  }

  // 2. Retail consumer drain across retail companies
  runRetailConsumerDrain(s, undefined, { logEntries: true });

  // 3. Staggered trade/cancel/learn batch (50 companies per hour, or all 200 if forced)
  let activeCompanies = 0;
  let fills = 0;
  let cancels = 0;
  let learns = 0;
  for (const co of lex.companies) {
    if (!options?.allBatches && co.numId % 4 !== batchIdx) continue;
    activeCompanies += 1;
    const res = runCompanyTradeCycle(s, co);
    fills += res.fills;
    cancels += res.cancels;
    learns += res.learns;
  }

  // 4. Price discovery
  const priceRes = runPriceDiscoveryTick(s);

  return {
    ok: true,
    summary: `${options?.allBatches ? 'All 200 companies' : `1h tick (batch ${batchIdx + 1}/4: ${activeCompanies} cos)`} @ h${lex.simHour}: ${fills} fills, ${cancels} stale cancels, ${learns} bias updates.`,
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
  let rem = dumpQty;
  let filled = 0;

  book.bids.sort((a, b) => b.unitPrice - a.unitPrice);
  for (let i = 0; i < book.bids.length && rem > 0; ) {
    const bid = book.bids[i];
    if (bid.unitPrice < askPrice) break;
    const res = executeFillOnBid(lex, s, book, i, seller, rem);
    if (res.filled <= 0) {
      i += 1;
      continue;
    }
    rem -= res.filled;
    filled += res.filled;
    if (i < book.bids.length && book.bids[i] === bid && bid.qty > 0) i += 1;
  }

  if (rem > 0) {
    const fee = r2(rem * askPrice * EXCHANGE_MARKET_FEE_RATE);
    seller.cash = r2(Math.max(0, seller.cash - fee));
    book.asks.push({
      id: `LX-${lex.nextOrderSeq++}`,
      side: 'ask',
      ownerId: seller.id,
      ownerName: seller.name,
      itemId,
      quality: book.quality,
      qty: rem,
      unitPrice: askPrice,
      feePaid: fee,
      createdSimHour: lex.simHour,
      feeRefundableAtSimHour: lex.simHour + EXCHANGE_FEE_REFUND_DELAY_HOURS,
      expiresAtSimHour: lex.simHour + 168,
    });
    book.asks.sort((a, b) => a.unitPrice - b.unitPrice);
    pushLiveLog(lex, {
      type: 'post_ask',
      simHour: lex.simHour,
      companyId: seller.id,
      companyName: seller.name,
      itemId,
      quality: book.quality,
      qty: rem,
      price: askPrice,
      feeUsd: fee,
      deltaUsd: -fee,
      reason: `Stress supply dump: #${seller.id} listed ${rem.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId} Q${book.quality} @ $${askPrice.toFixed(2)}`,
    });
  }

  book.hourSupply += dumpQty;
  runPriceDiscoveryTick(s, { logQuiet: true });

  const spotAfter = book.spot;
  const pct = ((spotAfter - spotBefore) / Math.max(0.01, spotBefore)) * 100;
  return {
    ok: true,
    summary: `Supply dump (+${dumpQty.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId} Q${book.quality}): filled ${filled.toLocaleString()}, listed ${rem.toLocaleString()} @ $${askPrice.toFixed(2)} · spot $${spotBefore.toFixed(2)} → $${spotAfter.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%).`,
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

  book.asks.sort((a, b) => a.unitPrice - b.unitPrice);
  for (let i = 0; i < book.asks.length && rem > 0; ) {
    const ask = book.asks[i];
    const res = executeFillOnAsk(lex, s, book, i, buyer, rem);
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
    const bidPrice = r2(Math.min(book.basePrice * 2.2, spotBefore * 1.08));
    book.bids.push({
      id: `LX-${lex.nextOrderSeq++}`,
      side: 'bid',
      ownerId: buyer.id,
      ownerName: buyer.name,
      itemId,
      quality: book.quality,
      qty: rem,
      unitPrice: bidPrice,
      feePaid: 0,
      createdSimHour: lex.simHour,
      feeRefundableAtSimHour: lex.simHour,
      expiresAtSimHour: lex.simHour + 168,
    });
    book.bids.sort((a, b) => b.unitPrice - a.unitPrice);
    pushLiveLog(lex, {
      type: 'post_bid',
      simHour: lex.simHour,
      companyId: buyer.id,
      companyName: buyer.name,
      itemId,
      quality: book.quality,
      qty: rem,
      price: bidPrice,
      feeUsd: 0,
      deltaUsd: -r2(rem * bidPrice),
      reason: `Stress demand spike: #${buyer.id} bid ${rem.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId} Q${book.quality} @ $${bidPrice.toFixed(2)}`,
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
    summary: `Demand spike (+${spikeQty.toLocaleString()} ${RESOURCES[itemId]?.name ?? itemId} Q${book.quality}): swept ${filled.toLocaleString()} asks (avg $${avgFill.toFixed(2)}, ${slippagePct >= 0 ? '+' : ''}${slippagePct.toFixed(2)}% slippage), bid ${rem.toLocaleString()} · spot $${spotBefore.toFixed(2)} → $${spotAfter.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%).`,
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
  const book = getOrCreateBook(lex, s, opts.itemId, opts.quality);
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
    quality: opts.quality,
    qty: opts.qty,
    price: opts.price,
    feeUsd: opts.feeUsd ?? 0,
    deltaUsd: opts.action === 'buy' ? -r2(opts.qty * opts.price) : r2(opts.qty * opts.price),
    reason: opts.reason,
  });
}
