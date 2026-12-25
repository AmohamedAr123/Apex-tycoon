import {
  BUILDINGS,
  PARTNERS,
  RESOURCE_LIST,
  RESOURCES,
  createExecutiveCandidate,
  qualityMultiplier,
  researchCostForQuality,
} from '../data/catalog';
import type {
  B2BContract,
  BuildingType,
  ContractDirection,
  Executive,
  ExecutiveRole,
  GameState,
  MarketEntry,
  OrderBookLevel,
  PlotState,
  ResourceId,
} from '../types';

export interface SimCallbacks {
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
  onSfx?: (sfx: 'click' | 'cash' | 'build' | 'contract' | 'research' | 'error') => void;
}

// 1 in-game hour = 1.5 real seconds at 1x speed (1 day = 36s at 1x, 9s at 4x)
export const HOURS_PER_REAL_SEC = 1 / 1.5;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function buildOrderBook(mid: number, baseQty: number): {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
} {
  const bids: OrderBookLevel[] = [];
  const asks: OrderBookLevel[] = [];
  for (let i = 1; i <= 4; i++) {
    bids.push({
      price: round2(mid * (1 - i * 0.008)),
      qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45))),
    });
    asks.push({
      price: round2(mid * (1 + i * 0.008)),
      qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45))),
    });
  }
  return { bids, asks };
}

function createMarketEntryFor(r: { id: ResourceId; basePrice: number; volatility: number }): MarketEntry {
  const history: number[] = [];
  let p = r.basePrice;
  for (let i = 0; i < 20; i++) {
    const drift =
      (r.basePrice - p) * 0.12 +
      Math.sin(i * 0.7 + r.basePrice) * r.volatility * r.basePrice * 0.25;
    p = Math.max(r.basePrice * 0.65, Math.min(r.basePrice * 1.45, p + drift));
    history.push(round2(p));
  }
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const book = buildOrderBook(last, Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, r.basePrice)))));
  return {
    itemId: r.id,
    price: last,
    prevPrice: prev,
    history,
    volume24h: Math.max(20, Math.round(1200 / Math.sqrt(Math.max(0.25, r.basePrice)))),
    bids: book.bids,
    asks: book.asks,
  };
}

function createInitialMarket(): Record<ResourceId, MarketEntry> {
  const market = {} as Record<ResourceId, MarketEntry>;
  for (const r of RESOURCE_LIST) {
    market[r.id] = createMarketEntryFor(r);
  }
  return market;
}

function createInitialCandidates(seed = 1): Executive[] {
  const roles: ExecutiveRole[] = ['COO', 'CFO', 'CMO', 'CTO'];
  const list: Executive[] = [];
  for (let i = 0; i < 4; i++) {
    const skill = 1 + ((seed + i) % 3);
    list.push(createExecutiveCandidate(`cand_${seed}_${i}`, roles[i], skill, seed * 3 + i));
  }
  return list;
}

export function createInitialState(): GameState {
  const plots: PlotState[] = Array.from({ length: 12 }, (_, index) => ({
    index,
    buildingType: null,
    level: 0,
    production: null,
    retail: null,
  }));

  // Starter facilities: Water Reservoir (actively pumping), Farm (ready), Grocery Store (ready)
  plots[0] = {
    index: 0,
    buildingType: 'reservoir',
    level: 1,
    production: {
      recipeId: 'pump_water',
      outputId: 'water',
      quality: 0,
      batchesTotal: 3,
      batchesDone: 0,
      hoursElapsed: 0.6,
      hoursPerBatch: 2,
      unitCostEstimate: 0.21,
    },
    retail: null,
  };
  plots[1] = {
    index: 1,
    buildingType: 'farm',
    level: 1,
    production: null,
    retail: null,
  };
  plots[2] = {
    index: 2,
    buildingType: 'grocery',
    level: 1,
    production: null,
    retail: null,
  };

  const qualityUnlocks = {} as Record<ResourceId, number>;
  for (const r of RESOURCE_LIST) {
    qualityUnlocks[r.id] = 0;
  }

  const market = createInitialMarket();

  const starterContracts: B2BContract[] = [
    {
      id: 'CTR-101',
      partnerId: 'solstice',
      direction: 'buy_from_player',
      itemId: 'apples',
      quality: 0,
      qty: 50,
      unitPrice: round2(market.apples.price * 1.09),
      status: 'incoming',
      createdDay: 1,
      expiresInHours: 36,
      isOutgoing: false,
    },
    {
      id: 'CTR-102',
      partnerId: 'clearstream',
      direction: 'sell_to_player',
      itemId: 'seeds',
      quality: 0,
      qty: 120,
      unitPrice: round2(market.seeds.price * 0.88),
      status: 'incoming',
      createdDay: 1,
      expiresInHours: 36,
      isOutgoing: false,
    },
    {
      id: 'CTR-103',
      partnerId: 'crestline',
      direction: 'buy_from_player',
      itemId: 'bread',
      quality: 0,
      qty: 25,
      unitPrice: round2(market.bread.price * 1.08),
      status: 'incoming',
      createdDay: 1,
      expiresInHours: 48,
      isOutgoing: false,
    },
  ];

  return {
    schemaVersion: 1,
    screen: 'title',
    day: 1,
    hour: 8,
    totalHours: 8,
    speed: 1,
    cash: 75000,
    lifetimeRevenue: 0,
    lifetimeProfit: 0,
    dailyRevenue: 0,
    dailyExpenses: 0,
    plots,
    inventory: [
      { itemId: 'water', quality: 0, qty: 800, avgCost: 0.25 },
      { itemId: 'seeds', quality: 0, qty: 300, avgCost: 1.45 },
      { itemId: 'power', quality: 0, qty: 1000, avgCost: 0.22 },
      { itemId: 'apples', quality: 0, qty: 90, avgCost: 2.35 },
      { itemId: 'bread', quality: 0, qty: 40, avgCost: 7.2 },
    ],
    market,
    contracts: starterContracts,
    contractHistory: [],
    qualityUnlocks,
    activeResearch: null,
    executives: { COO: null, CFO: null, CMO: null, CTO: null },
    candidates: createInitialCandidates(1),
    onboarding: {
      dismissed: false,
      startedProduction: false,
      startedRetail: false,
      tradedSpot: false,
      signedContract: false,
    },
    selectedTab: 'map',
    selectedPlot: 1,
    selectedMarketItem: 'apples',
    selectedMarketQuality: 0,
    nextContractSeq: 104,
  };
}

export function hydrateState(raw: unknown): GameState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<GameState>;
  if (r.schemaVersion !== 1) return base;

  // Merge market entries so newly added items always exist on older saves
  const mergedMarket: Record<ResourceId, MarketEntry> = { ...base.market };
  if (r.market && typeof r.market === 'object') {
    for (const [k, v] of Object.entries(r.market)) {
      if (RESOURCES[k] && v && Number.isFinite(v.price)) {
        mergedMarket[k] = v;
      }
    }
  }

  // Filter inventory & contracts to valid items
  const validInv = Array.isArray(r.inventory)
    ? r.inventory.filter((l) => l && RESOURCES[l.itemId] && Number.isFinite(l.qty) && l.qty > 0)
    : base.inventory;

  const validPlots =
    Array.isArray(r.plots) && r.plots.length === 12
      ? r.plots.map((p, idx) => ({
          ...p,
          index: idx,
          buildingType: p.buildingType && BUILDINGS[p.buildingType] ? p.buildingType : null,
        }))
      : base.plots;

  const selectedMarketItem =
    r.selectedMarketItem && RESOURCES[r.selectedMarketItem] ? r.selectedMarketItem : base.selectedMarketItem;

  return {
    ...base,
    ...r,
    screen: 'title',
    cash: Number.isFinite(r.cash) ? (r.cash as number) : base.cash,
    day: Number.isFinite(r.day) ? Math.max(1, r.day as number) : base.day,
    hour: Number.isFinite(r.hour) ? (r.hour as number) : base.hour,
    totalHours: Number.isFinite(r.totalHours) ? (r.totalHours as number) : base.totalHours,
    plots: validPlots,
    inventory: validInv,
    market: mergedMarket,
    contracts: Array.isArray(r.contracts) ? r.contracts.filter((c) => c && RESOURCES[c.itemId]) : base.contracts,
    contractHistory: Array.isArray(r.contractHistory)
      ? r.contractHistory.filter((c) => c && RESOURCES[c.itemId])
      : base.contractHistory,
    qualityUnlocks: r.qualityUnlocks ? { ...base.qualityUnlocks, ...r.qualityUnlocks } : base.qualityUnlocks,
    executives: r.executives ? { ...base.executives, ...r.executives } : base.executives,
    candidates: Array.isArray(r.candidates) && r.candidates.length > 0 ? r.candidates : base.candidates,
    onboarding: r.onboarding ? { ...base.onboarding, ...r.onboarding } : base.onboarding,
    selectedMarketItem,
  };
}

// ---------- Campus Facility Bonuses (Recreation, Bank, Academy) ----------

export function getRecreationSpeedBonus(s: GameState): number {
  let bonus = 0;
  for (const p of s.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (def?.speedBonusPerLevel) {
      bonus += def.speedBonusPerLevel * p.level;
    }
  }
  return Math.min(0.75, bonus);
}

export function getAcademyExecBonus(s: GameState): number {
  let bonus = 0;
  for (const p of s.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (def?.execBonusPerLevel) {
      bonus += def.execBonusPerLevel * p.level;
    }
  }
  return Math.min(0.4, bonus);
}

export function getBankUpkeepReduction(s: GameState): number {
  let red = 0;
  for (const p of s.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (def?.upkeepReductionPerLevel) {
      red += def.upkeepReductionPerLevel * p.level;
    }
  }
  return Math.min(0.5, red);
}

// ---------- Executive & Campus Multipliers ----------

export function getProductionSpeedMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return 1 + (s.executives.COO?.skill ?? 0) * 0.07 * execBoost + getRecreationSpeedBonus(s);
}

export function getMarketFeeRate(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  const cfoFactor = Math.max(0.2, 1 - (s.executives.CFO?.skill ?? 0) * 0.14 * execBoost);
  return Math.max(0.005, 0.03 * cfoFactor * (1 - getBankUpkeepReduction(s) * 0.5));
}

export function getUpkeepMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  const cfoRed = (s.executives.CFO?.skill ?? 0) * 0.05 * execBoost;
  return Math.max(0.35, 1 - cfoRed - getBankUpkeepReduction(s));
}

export function getRetailSpeedMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return 1 + (s.executives.CMO?.skill ?? 0) * 0.09 * execBoost + getRecreationSpeedBonus(s);
}

export function getRetailMarginBonus(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return 1 + (s.executives.CMO?.skill ?? 0) * 0.03 * execBoost;
}

export function getRdSpeedMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return 1 + (s.executives.CTO?.skill ?? 0) * 0.12 * execBoost;
}

export function getRdCostMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return Math.max(0.5, 1 - (s.executives.CTO?.skill ?? 0) * 0.06 * execBoost);
}

// ---------- Valuation ----------

export function getSpotPrice(s: GameState, itemId: ResourceId, quality = 0): number {
  const entry = s.market[itemId];
  const base = entry ? entry.price : RESOURCES[itemId]?.basePrice ?? 1;
  return round2(base * qualityMultiplier(quality));
}

export function getBuildingValue(s: GameState): number {
  let total = 0;
  for (const p of s.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def) continue;
    let invested = def.buildCost;
    for (let lvl = 2; lvl <= p.level; lvl++) {
      invested += Math.round(def.upgradeBaseCost * Math.pow(1.45, lvl - 2));
    }
    total += invested * 0.85;
  }
  return Math.round(total);
}

export function getInventoryValue(s: GameState): number {
  let total = 0;
  for (const lot of s.inventory) {
    total += lot.qty * getSpotPrice(s, lot.itemId, lot.quality);
  }
  return Math.round(total);
}

export function getCompanyValue(s: GameState): number {
  return Math.round(s.cash + getBuildingValue(s) + getInventoryValue(s));
}

export function getNetWorth(s: GameState): number {
  return getCompanyValue(s);
}

export function getUpgradeCost(type: BuildingType, currentLevel: number): number {
  const def = BUILDINGS[type];
  if (!def) return 10000;
  return Math.round(def.upgradeBaseCost * Math.pow(1.45, Math.max(0, currentLevel - 1)));
}

// ---------- Inventory Helpers ----------

export function getStockQty(s: GameState, itemId: ResourceId, minQuality = 0): number {
  let sum = 0;
  for (const lot of s.inventory) {
    if (lot.itemId === itemId && lot.quality >= minQuality) sum += lot.qty;
  }
  return round2(sum);
}

export function getTotalResearchPoints(s: GameState): number {
  let sum = 0;
  for (const lot of s.inventory) {
    if (RESOURCES[lot.itemId]?.category === 'research') {
      sum += lot.qty;
    }
  }
  return Math.floor(sum);
}

export function getLotQty(s: GameState, itemId: ResourceId, quality: number): number {
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
  return lot ? lot.qty : 0;
}

export function addInventory(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number,
  unitCost: number
): void {
  if (qty <= 0 || !RESOURCES[itemId]) return;
  const existing = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
  if (existing) {
    const totalQty = round2(existing.qty + qty);
    existing.avgCost = round2((existing.avgCost * existing.qty + unitCost * qty) / totalQty);
    existing.qty = totalQty;
  } else {
    s.inventory.push({ itemId, quality, qty: round2(qty), avgCost: round2(unitCost) });
    s.inventory.sort((a, b) => a.itemId.localeCompare(b.itemId) || a.quality - b.quality);
  }
}

export function consumeInventoryExact(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number
): { ok: boolean; costBasis: number } {
  const idx = s.inventory.findIndex((l) => l.itemId === itemId && l.quality === quality);
  if (idx < 0 || s.inventory[idx].qty < qty) return { ok: false, costBasis: 0 };
  const lot = s.inventory[idx];
  const costBasis = lot.avgCost * qty;
  lot.qty = round2(lot.qty - qty);
  if (lot.qty <= 0.001) s.inventory.splice(idx, 1);
  return { ok: true, costBasis };
}

export function consumeInventoryAnyQuality(
  s: GameState,
  itemId: ResourceId,
  qty: number
): { ok: boolean; costBasis: number } {
  if (getStockQty(s, itemId, 0) < qty) return { ok: false, costBasis: 0 };
  let rem = qty;
  let costBasis = 0;
  const matching = s.inventory
    .filter((l) => l.itemId === itemId)
    .sort((a, b) => a.quality - b.quality);
  for (const lot of matching) {
    if (rem <= 0) break;
    const take = Math.min(lot.qty, rem);
    lot.qty = round2(lot.qty - take);
    costBasis += take * lot.avgCost;
    rem = round2(rem - take);
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0.001);
  return { ok: true, costBasis };
}

function consumeAnyResearchPoints(s: GameState, qty: number): void {
  let rem = qty;
  const matching = s.inventory
    .filter((l) => RESOURCES[l.itemId]?.category === 'research')
    .sort((a, b) => a.quality - b.quality);
  for (const lot of matching) {
    if (rem <= 0) break;
    const take = Math.min(lot.qty, rem);
    lot.qty = round2(lot.qty - take);
    rem = round2(rem - take);
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0.001);
}

// ---------- Onboarding Reward Helper ----------

function checkOnboarding(
  s: GameState,
  key: keyof GameState['onboarding'],
  cb?: SimCallbacks
): void {
  if (key === 'dismissed') return;
  if (!s.onboarding[key]) {
    s.onboarding[key] = true;
    const bonus = 2500;
    s.cash += bonus;
    s.lifetimeRevenue += bonus;
    cb?.onToast?.(`Milestone completed! +$${bonus.toLocaleString()} corporate grant.`, 'good');
  }
}

// ---------- Actions ----------

export function constructBuilding(
  s: GameState,
  plotIndex: number,
  type: BuildingType,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || plot.buildingType) return false;
  const def = BUILDINGS[type];
  if (!def) return false;
  if (type === 'bank' && s.plots.some((p) => p.buildingType === 'bank')) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Limit 1 Bank per company.', 'warn');
    return false;
  }
  if (s.cash < def.buildCost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Insufficient cash. Need $${def.buildCost.toLocaleString()}.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - def.buildCost);
  s.dailyExpenses = round2(s.dailyExpenses + def.buildCost);
  plot.buildingType = type;
  plot.level = 1;
  plot.production = null;
  plot.retail = null;
  cb?.onSfx?.('build');
  cb?.onToast?.(`Constructed ${def.name} on Plot #${plotIndex + 1}.`, 'good');
  return true;
}

export function upgradeBuilding(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  if (plot.level >= 8) {
    cb?.onToast?.('Facility is already at maximum Level 8.', 'warn');
    return false;
  }
  const cost = getUpgradeCost(plot.buildingType, plot.level);
  if (s.cash < cost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${cost.toLocaleString()} to upgrade.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - cost);
  s.dailyExpenses = round2(s.dailyExpenses + cost);
  plot.level += 1;
  cb?.onSfx?.('build');
  cb?.onToast?.(`Upgraded ${BUILDINGS[plot.buildingType].shortName} to Lv.${plot.level}!`, 'good');
  return true;
}

export function demolishBuilding(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  const def = BUILDINGS[plot.buildingType];
  const refund = Math.round(def.buildCost * 0.4);
  s.cash = round2(s.cash + refund);
  plot.buildingType = null;
  plot.level = 0;
  plot.production = null;
  plot.retail = null;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Cleared Plot #${plotIndex + 1} (+$${refund.toLocaleString()} salvage).`, 'info');
  return true;
}

export function startProduction(
  s: GameState,
  plotIndex: number,
  recipeId: string,
  batches: number,
  quality: number,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || plot.production) return false;
  const def = BUILDINGS[plot.buildingType];
  const recipe = def?.recipes.find((r) => r.id === recipeId);
  if (!recipe) return false;

  const unlockedQ = s.qualityUnlocks[recipe.outputId] ?? 0;
  const q = Math.max(0, Math.min(unlockedQ, quality));
  const count = Math.max(1, Math.min(20, Math.floor(batches)));
  const scale = plot.level;

  for (const inp of recipe.inputs) {
    const need = round2(inp.qty * scale * count);
    if (getStockQty(s, inp.itemId, 0) < need) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${need} ${RESOURCES[inp.itemId]?.name ?? inp.itemId} in Warehouse.`, 'bad');
      return false;
    }
  }
  const totalWage = Math.round(recipe.wageCostPerBatch * scale * count * (1 + q * 0.08));
  if (s.cash < totalWage) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalWage.toLocaleString()} for shift wages.`, 'bad');
    return false;
  }

  let inputCost = 0;
  for (const inp of recipe.inputs) {
    const res = consumeInventoryAnyQuality(s, inp.itemId, round2(inp.qty * scale * count));
    inputCost += res.costBasis;
  }
  s.cash = round2(s.cash - totalWage);
  s.dailyExpenses = round2(s.dailyExpenses + totalWage);

  const totalUnits = round2(recipe.outputQty * scale * count);
  plot.production = {
    recipeId: recipe.id,
    outputId: recipe.outputId,
    quality: q,
    batchesTotal: count,
    batchesDone: 0,
    hoursElapsed: 0,
    hoursPerBatch: recipe.hoursPerBatch,
    unitCostEstimate: round2((inputCost + totalWage) / Math.max(0.01, totalUnits)),
  };

  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Queued ${totalUnits} ${RESOURCES[recipe.outputId].name} (Q${q}) on Plot #${plotIndex + 1}.`,
    'info'
  );
  checkOnboarding(s, 'startedProduction', cb);
  return true;
}

export function startRetail(
  s: GameState,
  plotIndex: number,
  itemId: ResourceId,
  quality: number,
  qty: number,
  unitPrice: number,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || plot.retail) return false;
  const def = BUILDINGS[plot.buildingType];
  if (!def?.isRetail) return false;
  if (def.sellsItems && !def.sellsItems.includes(itemId)) return false;
  if (!RESOURCES[itemId]?.retailEligible) return false;

  const count = Math.max(1, Math.floor(qty));
  const price = Math.max(0.1, round2(unitPrice));
  const res = consumeInventoryExact(s, itemId, quality, count);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Not enough ${RESOURCES[itemId].name} (Q${quality}) in Warehouse.`, 'bad');
    return false;
  }
  plot.retail = {
    itemId,
    quality,
    qtyRemaining: count,
    qtySold: 0,
    unitPrice: price,
    progress: 0,
  };
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Stocked ${count} ${RESOURCES[itemId].name} (Q${quality}) at $${price.toFixed(2)} in ${def.name}.`,
    'info'
  );
  checkOnboarding(s, 'startedRetail', cb);
  return true;
}

export function cancelRetail(s: GameState, plotIndex: number, cb?: SimCallbacks): void {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.retail) return;
  const r = plot.retail;
  if (r.qtyRemaining > 0) {
    addInventory(s, r.itemId, r.quality, r.qtyRemaining, getSpotPrice(s, r.itemId, r.quality) * 0.8);
  }
  plot.retail = null;
  cb?.onSfx?.('click');
  cb?.onToast?.('Returned unsold shelf stock to Warehouse.', 'info');
}

export function estimateRetailUnitsPerHour(
  s: GameState,
  plotLevel: number,
  itemId: ResourceId,
  quality: number,
  unitPrice: number
): number {
  const def = RESOURCES[itemId];
  const fairPrice = getSpotPrice(s, itemId, quality) * 1.18 * getRetailMarginBonus(s);
  const ratio = unitPrice / Math.max(0.1, fairPrice);
  const priceFactor =
    ratio <= 1 ? Math.pow(1 / Math.max(0.5, ratio), 1.35) : Math.pow(1 / ratio, 2.8);
  const levelMult = 1 + (plotLevel - 1) * 0.65;
  const qDemandBonus = 1 + quality * 0.1;
  return round2(
    Math.max(
      0.2,
      (def?.retailBaseDemandPerHr ?? 8) * priceFactor * levelMult * qDemandBonus * getRetailSpeedMult(s)
    )
  );
}

// ---------- Spot Market Trading ----------

export function marketBuy(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number,
  cb?: SimCallbacks
): boolean {
  const count = Math.max(1, Math.floor(qty));
  const unitPrice = getSpotPrice(s, itemId, quality);
  const feeRate = getMarketFeeRate(s);
  const totalCost = round2(unitPrice * count * (1 + feeRate));
  if (s.cash < totalCost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalCost.toLocaleString()} for market purchase.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - totalCost);
  s.dailyExpenses = round2(s.dailyExpenses + totalCost);
  addInventory(s, itemId, quality, count, unitPrice * (1 + feeRate));

  const entry = s.market[itemId];
  if (entry) {
    entry.volume24h += count;
    entry.price = round2(
      Math.min(RESOURCES[itemId].basePrice * 1.65, entry.price * (1 + Math.min(0.025, count / 18000)))
    );
  }

  cb?.onSfx?.('cash');
  cb?.onToast?.(`Bought ${count} ${RESOURCES[itemId].name} (Q${quality}) for $${totalCost.toLocaleString()}.`, 'good');
  checkOnboarding(s, 'tradedSpot', cb);
  return true;
}

export function marketSell(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number,
  cb?: SimCallbacks
): boolean {
  const count = Math.max(1, Math.floor(qty));
  const res = consumeInventoryExact(s, itemId, quality, count);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Insufficient ${RESOURCES[itemId].name} (Q${quality}) to sell.`, 'bad');
    return false;
  }
  const unitPrice = getSpotPrice(s, itemId, quality);
  const feeRate = getMarketFeeRate(s);
  const proceeds = round2(unitPrice * count * (1 - feeRate));
  s.cash = round2(s.cash + proceeds);
  s.dailyRevenue = round2(s.dailyRevenue + proceeds);
  s.lifetimeRevenue = round2(s.lifetimeRevenue + proceeds);
  s.lifetimeProfit = round2(s.lifetimeProfit + (proceeds - res.costBasis));

  const entry = s.market[itemId];
  if (entry) {
    entry.volume24h += count;
    entry.price = round2(
      Math.max(RESOURCES[itemId].basePrice * 0.55, entry.price * (1 - Math.min(0.025, count / 18000)))
    );
  }

  cb?.onSfx?.('cash');
  cb?.onToast?.(`Sold ${count} ${RESOURCES[itemId].name} (Q${quality}) for $${proceeds.toLocaleString()}.`, 'good');
  checkOnboarding(s, 'tradedSpot', cb);
  return true;
}

// ---------- B2B Contracts ----------

export function estimateContractAcceptance(
  s: GameState,
  partnerId: string,
  direction: ContractDirection,
  itemId: ResourceId,
  quality: number,
  unitPrice: number
): number {
  const partner = PARTNERS.find((p) => p.id === partnerId) ?? PARTNERS[0];
  const spot = getSpotPrice(s, itemId, quality);
  const preferredBonus = partner.preferredItems.includes(itemId) ? partner.priceBias : 1.0;
  if (direction === 'buy_from_player') {
    const ratio = unitPrice / (spot * preferredBonus);
    if (ratio <= 0.96) return 98;
    if (ratio <= 1.02) return 85;
    if (ratio <= 1.08) return 58;
    if (ratio <= 1.15) return 24;
    return 5;
  } else {
    const ratio = unitPrice / (spot / preferredBonus);
    if (ratio >= 1.04) return 98;
    if (ratio >= 0.98) return 82;
    if (ratio >= 0.92) return 52;
    if (ratio >= 0.85) return 20;
    return 5;
  }
}

export function acceptIncomingContract(s: GameState, contractId: string, cb?: SimCallbacks): boolean {
  const idx = s.contracts.findIndex((c) => c.id === contractId && c.status === 'incoming');
  if (idx < 0) return false;
  const c = s.contracts[idx];
  const total = round2(c.qty * c.unitPrice);

  if (c.direction === 'buy_from_player') {
    const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
    if (!res.ok) {
      cb?.onSfx?.('error');
      cb?.onToast?.(
        `Need ${c.qty} ${RESOURCES[c.itemId].name} (Q${c.quality}) in Warehouse to fulfill ${c.id}.`,
        'bad'
      );
      return false;
    }
    s.cash = round2(s.cash + total);
    s.dailyRevenue = round2(s.dailyRevenue + total);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
    s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis));
    cb?.onToast?.(`Fulfilled B2B ${c.id}: +$${total.toLocaleString()} (0% fee)!`, 'good');
  } else {
    if (s.cash < total) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${total.toLocaleString()} to accept ${c.id}.`, 'bad');
      return false;
    }
    s.cash = round2(s.cash - total);
    s.dailyExpenses = round2(s.dailyExpenses + total);
    addInventory(s, c.itemId, c.quality, c.qty, c.unitPrice);
    cb?.onToast?.(`Purchased ${c.qty} ${RESOURCES[c.itemId].name} via B2B ${c.id}!`, 'good');
  }

  c.status = 'completed';
  s.contracts.splice(idx, 1);
  s.contractHistory.unshift(c);
  if (s.contractHistory.length > 25) s.contractHistory.pop();

  cb?.onSfx?.('contract');
  checkOnboarding(s, 'signedContract', cb);
  return true;
}

export function declineContract(s: GameState, contractId: string, cb?: SimCallbacks): void {
  const idx = s.contracts.findIndex((c) => c.id === contractId);
  if (idx < 0) return;
  const c = s.contracts[idx];
  c.status = 'declined';
  s.contracts.splice(idx, 1);
  s.contractHistory.unshift(c);
  if (s.contractHistory.length > 25) s.contractHistory.pop();
  cb?.onSfx?.('click');
}

export function sendOutgoingContract(
  s: GameState,
  partnerId: string,
  direction: ContractDirection,
  itemId: ResourceId,
  quality: number,
  qty: number,
  unitPrice: number,
  cb?: SimCallbacks
): boolean {
  const count = Math.max(1, Math.floor(qty));
  const price = Math.max(0.05, round2(unitPrice));
  if (direction === 'buy_from_player' && getLotQty(s, itemId, quality) < count) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Not enough ${RESOURCES[itemId].name} (Q${quality}) in Warehouse.`, 'bad');
    return false;
  }
  if (direction === 'sell_to_player' && s.cash < count * price) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Insufficient cash for outgoing buy offer ($${round2(count * price).toLocaleString()}).`, 'bad');
    return false;
  }

  const id = `CTR-${s.nextContractSeq++}`;
  const offer: B2BContract = {
    id,
    partnerId,
    direction,
    itemId,
    quality,
    qty: count,
    unitPrice: price,
    status: 'pending_outgoing',
    createdDay: s.day,
    expiresInHours: 2,
    isOutgoing: true,
  };
  s.contracts.unshift(offer);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Sent B2B offer ${id} to partner. Awaiting response...`, 'info');
  return true;
}

function spawnIncomingContract(s: GameState): void {
  const incomingCount = s.contracts.filter((c) => c.status === 'incoming').length;
  if (incomingCount >= 6) return;
  const partner = PARTNERS[Math.floor(Math.random() * PARTNERS.length)];
  const validItems = partner.preferredItems.filter((id) => Boolean(RESOURCES[id]));
  if (validItems.length === 0) return;
  const itemId = validItems[Math.floor(Math.random() * validItems.length)];
  const direction: ContractDirection = Math.random() < 0.62 ? 'buy_from_player' : 'sell_to_player';
  const maxQ = s.qualityUnlocks[itemId] ?? 0;
  const quality = direction === 'buy_from_player' ? Math.min(maxQ, Math.floor(Math.random() * (maxQ + 1))) : 0;
  const spot = getSpotPrice(s, itemId, quality);
  const priceFactor =
    direction === 'buy_from_player'
      ? 1.03 + Math.random() * 0.08
      : 0.86 + Math.random() * 0.08;
  const qty = Math.max(1, Math.round((20 + Math.random() * 60) * (12 / Math.max(2, Math.sqrt(spot)))));
  const contract: B2BContract = {
    id: `CTR-${s.nextContractSeq++}`,
    partnerId: partner.id,
    direction,
    itemId,
    quality,
    qty,
    unitPrice: round2(spot * priceFactor),
    status: 'incoming',
    createdDay: s.day,
    expiresInHours: 24 + Math.floor(Math.random() * 24),
    isOutgoing: false,
  };
  s.contracts.push(contract);
}

// ---------- R&D & Quality ----------

export function startQualityResearch(
  s: GameState,
  itemId: ResourceId,
  cb?: SimCallbacks
): boolean {
  if (s.activeResearch) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Another R&D project is already in progress.', 'warn');
    return false;
  }
  const currentQ = s.qualityUnlocks[itemId] ?? 0;
  if (currentQ >= 5) {
    cb?.onToast?.(`${RESOURCES[itemId].name} is already at maximum Q5.`, 'info');
    return false;
  }
  const targetQ = currentQ + 1;
  const base = researchCostForQuality(targetQ);
  const costMult = getRdCostMult(s);
  const cashCost = Math.round(base.cash * costMult);
  const rpCost = Math.max(1, Math.round(base.researchPts * costMult));
  const rpOwned = getTotalResearchPoints(s);

  let extraCashForRp = 0;
  let rpToConsume = rpCost;
  if (rpOwned < rpCost) {
    const missing = rpCost - rpOwned;
    rpToConsume = rpOwned;
    extraCashForRp = Math.round(missing * getSpotPrice(s, 'research', 0) * 1.05);
  }
  const totalCash = cashCost + extraCashForRp;

  if (s.cash < totalCash) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalCash.toLocaleString()} (or build a Research Lab for Research Points).`, 'bad');
    return false;
  }

  if (rpToConsume > 0) {
    consumeAnyResearchPoints(s, rpToConsume);
  }
  s.cash = round2(s.cash - totalCash);
  s.dailyExpenses = round2(s.dailyExpenses + totalCash);
  s.activeResearch = {
    itemId,
    targetQuality: targetQ,
    hoursTotal: base.hours,
    hoursElapsed: 0,
  };
  cb?.onSfx?.('research');
  cb?.onToast?.(`Started Q${targetQ} R&D for ${RESOURCES[itemId].name}.`, 'info');
  return true;
}

// ---------- Executives ----------

export function hireExecutive(s: GameState, candidateId: string, cb?: SimCallbacks): boolean {
  const idx = s.candidates.findIndex((c) => c.id === candidateId);
  if (idx < 0) return false;
  const cand = s.candidates[idx];
  if (s.cash < cand.hireCost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${cand.hireCost.toLocaleString()} signing bonus.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - cand.hireCost);
  s.dailyExpenses = round2(s.dailyExpenses + cand.hireCost);
  s.executives[cand.role] = cand;
  s.candidates.splice(idx, 1);
  s.candidates.push(
    createExecutiveCandidate(
      `cand_${s.day}_${Math.floor(Math.random() * 9999)}`,
      cand.role,
      1 + Math.floor(Math.random() * 4),
      Math.floor(Math.random() * 100)
    )
  );
  cb?.onSfx?.('contract');
  cb?.onToast?.(`Hired ${cand.name} as ${cand.role} (Skill Lv.${cand.skill}).`, 'good');
  return true;
}

export function dismissExecutive(s: GameState, role: ExecutiveRole, cb?: SimCallbacks): void {
  const ex = s.executives[role];
  if (!ex) return;
  s.executives[role] = null;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Dismissed ${ex.name} (${role}).`, 'info');
}

export function refreshCandidates(s: GameState, cb?: SimCallbacks): void {
  const fee = 1500;
  if (s.cash < fee) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${fee.toLocaleString()} recruiting fee.`, 'bad');
    return;
  }
  s.cash = round2(s.cash - fee);
  s.dailyExpenses = round2(s.dailyExpenses + fee);
  s.candidates = createInitialCandidates(s.day + Math.floor(Math.random() * 50) + 2);
  cb?.onSfx?.('click');
  cb?.onToast?.('Executive search complete: 4 new candidates available.', 'info');
}

// ---------- Simulation Tick ----------

function tickMarketHour(s: GameState): void {
  for (const r of RESOURCE_LIST) {
    const entry = s.market[r.id];
    if (!entry) continue;
    entry.prevPrice = entry.price;
    const reversion = (r.basePrice - entry.price) * 0.08;
    const shock = (Math.random() * 2 - 1) * r.volatility * r.basePrice * 0.35;
    const next = Math.max(r.basePrice * 0.6, Math.min(r.basePrice * 1.55, entry.price + reversion + shock));
    entry.price = round2(next);
    entry.history.push(entry.price);
    if (entry.history.length > 24) entry.history.shift();
    const book = buildOrderBook(
      entry.price,
      Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, r.basePrice))))
    );
    entry.bids = book.bids;
    entry.asks = book.asks;
  }
}

function tickDailySettlement(s: GameState, cb?: SimCallbacks): void {
  let upkeep = 0;
  const upkeepMult = getUpkeepMult(s);
  for (const p of s.plots) {
    if (p.buildingType && BUILDINGS[p.buildingType]) {
      upkeep += BUILDINGS[p.buildingType].dailyUpkeep * (1 + (p.level - 1) * 0.45) * upkeepMult;
    }
  }
  let salaries = 0;
  for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
    const ex = s.executives[role];
    if (ex) salaries += ex.dailySalary;
  }
  const totalFixed = Math.round(upkeep + salaries);
  if (totalFixed > 0) {
    s.cash = round2(s.cash - totalFixed);
    s.dailyExpenses = round2(s.dailyExpenses + totalFixed);
    cb?.onToast?.(`Day ${s.day} overhead settled: -$${totalFixed.toLocaleString()} (upkeep & salaries).`, 'info');
  }
  s.dailyRevenue = 0;
  s.dailyExpenses = 0;
  spawnIncomingContract(s);
}

export function stepSimulation(s: GameState, realDtSeconds: number, cb?: SimCallbacks): void {
  if (s.screen !== 'playing' || s.speed === 0 || realDtSeconds <= 0) return;

  const dtHours = realDtSeconds * HOURS_PER_REAL_SEC * s.speed;
  const prevHourFloor = Math.floor(s.totalHours);
  const prevDay = s.day;

  s.totalHours += dtHours;
  s.hour += dtHours;
  while (s.hour >= 24) {
    s.hour -= 24;
    s.day += 1;
  }

  // 1. Production Orders
  const prodSpeed = getProductionSpeedMult(s);
  for (const plot of s.plots) {
    if (!plot.buildingType || !plot.production) continue;
    const order = plot.production;
    const def = BUILDINGS[plot.buildingType];
    const recipe = def?.recipes.find((r) => r.id === order.recipeId);
    if (!recipe) {
      plot.production = null;
      continue;
    }
    order.hoursElapsed += dtHours * prodSpeed;
    while (order.hoursElapsed >= order.hoursPerBatch && order.batchesDone < order.batchesTotal) {
      order.hoursElapsed -= order.hoursPerBatch;
      order.batchesDone += 1;
      const producedQty = round2(recipe.outputQty * plot.level);
      addInventory(s, order.outputId, order.quality, producedQty, order.unitCostEstimate);
      if (order.batchesDone >= order.batchesTotal) {
        cb?.onToast?.(
          `Plot #${plot.index + 1} finished ${RESOURCES[order.outputId].name} (Q${order.quality}).`,
          'good'
        );
        plot.production = null;
        break;
      }
    }
  }

  // 2. Retail Sales (all Sales & Seasonal buildings)
  for (const plot of s.plots) {
    if (!plot.buildingType || !plot.retail) continue;
    const def = BUILDINGS[plot.buildingType];
    if (!def?.isRetail) continue;
    const r = plot.retail;
    const unitsPerHr = estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice);
    r.progress += unitsPerHr * dtHours;
    const wholeSold = Math.min(r.qtyRemaining, Math.floor(r.progress));
    if (wholeSold > 0) {
      r.progress -= wholeSold;
      r.qtyRemaining -= wholeSold;
      r.qtySold += wholeSold;
      const rev = round2(wholeSold * r.unitPrice);
      s.cash = round2(s.cash + rev);
      s.dailyRevenue = round2(s.dailyRevenue + rev);
      s.lifetimeRevenue = round2(s.lifetimeRevenue + rev);
      if (r.qtyRemaining <= 0) {
        cb?.onSfx?.('cash');
        cb?.onToast?.(
          `${def.name} sold out ${r.qtySold} ${RESOURCES[r.itemId].name}!`,
          'good'
        );
        plot.retail = null;
      }
    }
  }

  // 3. Active R&D Research
  if (s.activeResearch) {
    s.activeResearch.hoursElapsed += dtHours * getRdSpeedMult(s);
    if (s.activeResearch.hoursElapsed >= s.activeResearch.hoursTotal) {
      const done = s.activeResearch;
      s.qualityUnlocks[done.itemId] = done.targetQuality;
      s.activeResearch = null;
      cb?.onSfx?.('research');
      cb?.onToast?.(
        `R&D Breakthrough! ${RESOURCES[done.itemId].name} upgraded to Q${done.targetQuality}!`,
        'good'
      );
    }
  }

  // 4. B2B Contract Timers & Outgoing Evaluations
  const remainingContracts: B2BContract[] = [];
  for (const c of s.contracts) {
    c.expiresInHours -= dtHours;
    if (c.status === 'pending_outgoing' && c.expiresInHours <= 0) {
      const chance = estimateContractAcceptance(s, c.partnerId, c.direction, c.itemId, c.quality, c.unitPrice);
      const accepted = Math.random() * 100 < chance;
      if (accepted) {
        const total = round2(c.qty * c.unitPrice);
        if (c.direction === 'buy_from_player') {
          const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
          if (res.ok) {
            s.cash = round2(s.cash + total);
            s.dailyRevenue = round2(s.dailyRevenue + total);
            s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
            s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis));
            c.status = 'completed';
            cb?.onSfx?.('contract');
            cb?.onToast?.(`Partner accepted ${c.id}! +$${total.toLocaleString()}.`, 'good');
            checkOnboarding(s, 'signedContract', cb);
          } else {
            c.status = 'expired';
            cb?.onToast?.(`Offer ${c.id} failed: warehouse stock no longer available.`, 'warn');
          }
        } else {
          if (s.cash >= total) {
            s.cash = round2(s.cash - total);
            s.dailyExpenses = round2(s.dailyExpenses + total);
            addInventory(s, c.itemId, c.quality, c.qty, c.unitPrice);
            c.status = 'completed';
            cb?.onSfx?.('contract');
            cb?.onToast?.(`Partner accepted ${c.id}! Delivered ${c.qty} ${RESOURCES[c.itemId].name}.`, 'good');
            checkOnboarding(s, 'signedContract', cb);
          } else {
            c.status = 'expired';
            cb?.onToast?.(`Offer ${c.id} failed: insufficient cash.`, 'warn');
          }
        }
      } else {
        c.status = 'declined';
        cb?.onToast?.(`Partner declined outgoing offer ${c.id}. Try a closer price to spot.`, 'warn');
      }
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
    } else if (c.status === 'incoming' && c.expiresInHours <= 0) {
      c.status = 'expired';
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
    } else {
      remainingContracts.push(c);
    }
  }
  s.contracts = remainingContracts;

  // 5. Hourly Market Tick
  const newHourFloor = Math.floor(s.totalHours);
  if (newHourFloor > prevHourFloor) {
    const hoursPassed = Math.min(24, newHourFloor - prevHourFloor);
    for (let i = 0; i < hoursPassed; i++) {
      tickMarketHour(s);
      if (Math.random() < 0.22) spawnIncomingContract(s);
    }
  }

  // 6. Daily Settlement
  if (s.day > prevDay) {
    tickDailySettlement(s, cb);
  }
}
