import {
  ABUNDANCE_SPECS,
  AVERAGE_SALARY,
  BASE_ROBOT_COST,
  BUILDINGS,
  ECONOMY_PHASE_META,
  MATERIALS_PER_COST_UNIT,
  PARTNERS,
  PRODUCTION_SPEED_MODIFIER_DAYS,
  REALM_MODIFIER_SNAPSHOTS,
  REF_PRICES_Q0,
  RESOURCE_LIST,
  RESOURCES,
  SEASONAL_CALENDAR,
  SIMBOOST_EXTRA_BUILDING_SLOTS,
  createExecutiveCandidate,
  qualityMultiplier,
  researchCostForQuality,
} from '../data/catalog';
import type {
  AccountingLedger,
  ActiveModifier,
  B2BContract,
  BuildingType,
  ContractDirection,
  EconomyPhase,
  Executive,
  ExecutiveRole,
  GameState,
  MarketEntry,
  NewsEntry,
  OrderBookLevel,
  PlotState,
  RealmId,
  ResourceId,
  SeasonId,
} from '../types';

export interface SimCallbacks {
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
  onSfx?: (sfx: 'click' | 'cash' | 'build' | 'contract' | 'research' | 'error') => void;
}

// 1 in-game hour = 1.5 real seconds at 1x speed (1 day = 36s at 1x, 9s at 4x)
export const HOURS_PER_REAL_SEC = 1 / 1.5;

const SELLER_NAMES = [
  'Verdant Agro',
  'Meridian Foods',
  'Ironclad Corp',
  'NovaTech Ltd',
  'Vanguard Auto',
  'Orbital Dyn.',
  'Crestline Bulk',
  'Atelier Luxe',
  'Solaris Power',
  'Clearstream',
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function emptyLedger(): AccountingLedger {
  return {
    retailRevenue: 0,
    exchangeRevenue: 0,
    contractRevenue: 0,
    wagesExpense: 0,
    constructionLoss: 0,
    marketFees: 0,
    transportCosts: 0,
    executiveSalaries: 0,
    upkeepAndBondInterest: 0,
    rdExpense: 0,
  };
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
      seller: SELLER_NAMES[(i * 2) % SELLER_NAMES.length],
      quality: i === 1 ? 0 : Math.min(3, i - 1),
    });
    asks.push({
      price: round2(mid * (1 + i * 0.008)),
      qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45))),
      seller: SELLER_NAMES[(i * 3 + 1) % SELLER_NAMES.length],
      quality: i === 1 ? 0 : Math.min(3, i - 1),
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
    const skill = 1 + ((seed + i) % 4);
    const base = createExecutiveCandidate(`cand_${seed}_${i}`, roles[i], skill, seed * 3 + i);
    list.push({ ...base, xp: 0, daysEmployed: 0 });
  }
  return list;
}

function getModifiersForRealm(realm: RealmId, baseDay = 1): ActiveModifier[] {
  return REALM_MODIFIER_SNAPSHOTS[realm].map((m) => ({
    itemId: m.itemId,
    itemName: m.itemName,
    speedModifierPct: m.speedModifierPct,
    sinceDay: baseDay,
    untilDay: baseDay + Math.max(1, m.untilDay - m.sinceDay),
  }));
}

function rollGaussianAbundance(): number {
  // Box-Muller transform: min(1.0, max(0.1, gauss(mu=0.60, sigma=0.15)))
  const u1 = Math.max(1e-6, Math.random());
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const val = 0.6 + z * 0.15;
  return Math.round(Math.min(1.0, Math.max(0.1, val)) * 1000) / 1000;
}

function addNews(s: GameState, tag: NewsEntry['tag'], title: string, body: string): void {
  const id = `NEWS-${s.nextNewsSeq++}`;
  s.newsFeed.unshift({ id, day: s.day, hour: Math.floor(s.hour), tag, title, body });
  if (s.newsFeed.length > 40) s.newsFeed.pop();
}

export function xpForNextLevel(level: number): number {
  return Math.round(180 + level * level * 42);
}

export function getMaxQueueHours(playerLevel: number): number {
  // Scales up to max 48h combined queued + in-progress at player level 15+
  if (playerLevel >= 15) return 48;
  return Math.min(48, Math.round(10 + (playerLevel - 1) * 2.75));
}

export function grantPlayerXp(s: GameState, amount: number, cb?: SimCallbacks): void {
  if (amount <= 0) return;
  s.playerXp += Math.round(amount);
  while (s.playerLevel < 60 && s.playerXp >= xpForNextLevel(s.playerLevel)) {
    s.playerXp -= xpForNextLevel(s.playerLevel);
    s.playerLevel += 1;
    // Unlock extra plots naturally as player levels up
    if (s.unlockedSlots < 12 && s.playerLevel % 2 === 0) {
      s.unlockedSlots = Math.min(12, s.unlockedSlots + 1);
    }
    const boostReward = 15 + Math.floor(s.playerLevel / 5) * 5;
    s.simBoosts += boostReward;
    cb?.onToast?.(`Level Up! Reached Company Level ${s.playerLevel} (+${boostReward} Boosts).`, 'good');
    addNews(
      s,
      'CORP',
      `Company Level ${s.playerLevel} Reached`,
      `${s.companyName} expanded operations and unlocked a +${boostReward} Sim Boost grant. Max production queue is now ${getMaxQueueHours(s.playerLevel)}h.`
    );
  }
}

export function getDayOfWeekLabel(day: number): string {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return days[(Math.max(1, day) - 1) % 7];
}

export function getSeasonForDay(day: number): SeasonId {
  // Rotates every 14 sim days across the 4 seasonal windows
  const cycle = Math.floor((Math.max(1, day) - 1) / 14) % 4;
  return SEASONAL_CALENDAR[cycle].id;
}

export function createInitialState(): GameState {
  const plots: PlotState[] = Array.from({ length: 12 }, (_, index) => ({
    index,
    buildingType: null,
    customName: null,
    level: 0,
    hasRobots: false,
    abundance: null,
    construction: null,
    production: null,
    retail: null,
  }));

  // Starter facilities: Water Reservoir (actively pumping), Farm (ready), Grocery Store (ready)
  plots[0] = {
    index: 0,
    buildingType: 'reservoir',
    customName: null,
    level: 1,
    hasRobots: false,
    abundance: null,
    construction: null,
    production: {
      recipeId: 'pump_water',
      outputId: 'water',
      quality: 0,
      batchesTotal: 3,
      batchesDone: 0,
      hoursElapsed: 0.6,
      hoursPerBatch: 2,
      unitCostEstimate: 0.21,
      upfrontWagesPaid: 310,
    },
    retail: null,
  };
  plots[1] = {
    index: 1,
    buildingType: 'farm',
    customName: null,
    level: 1,
    hasRobots: false,
    abundance: null,
    construction: null,
    production: null,
    retail: null,
  };
  plots[2] = {
    index: 2,
    buildingType: 'grocery',
    customName: null,
    level: 1,
    hasRobots: false,
    abundance: null,
    construction: null,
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
    schemaVersion: 2,
    screen: 'title',
    companyName: 'Apex Supply Corp',
    realm: 0,
    theme: 'dark',
    day: 1,
    hour: 8,
    totalHours: 8,
    speed: 1,
    economyPhase: 'normal',
    activeSeason: 'xmas',
    activeModifiers: getModifiersForRealm(0, 1),
    cash: 75000,
    simBoosts: 150,
    playerLevel: 5,
    playerXp: 120,
    unlockedSlots: 10,
    lifetimeRevenue: 0,
    lifetimeProfit: 0,
    dailyRevenue: 0,
    dailyExpenses: 0,
    accounting: emptyLedger(),
    accountingYesterday: emptyLedger(),
    plots,
    inventory: [
      { itemId: 'water', quality: 0, qty: 800, avgCost: 0.25 },
      { itemId: 'seeds', quality: 0, qty: 300, avgCost: 1.45 },
      { itemId: 'power', quality: 0, qty: 1000, avgCost: 0.22 },
      { itemId: 'apples', quality: 0, qty: 90, avgCost: 2.35 },
      { itemId: 'bread', quality: 0, qty: 40, avgCost: 7.2 },
      // Starter construction materials so players can immediately inspect/use construction dialog
      { itemId: 'reinforced_concrete', quality: 0, qty: 40, avgCost: REF_PRICES_Q0.reinforced_concrete },
      { itemId: 'bricks', quality: 0, qty: 550, avgCost: REF_PRICES_Q0.bricks },
      { itemId: 'planks', quality: 0, qty: 160, avgCost: REF_PRICES_Q0.planks },
      { itemId: 'construction_units', quality: 0, qty: 10, avgCost: REF_PRICES_Q0.construction_units },
      { itemId: 'transport', quality: 0, qty: 400, avgCost: 0.35 },
    ],
    market,
    contracts: starterContracts,
    contractHistory: [],
    qualityUnlocks,
    activeResearch: null,
    executives: { COO: null, CFO: null, CMO: null, CTO: null },
    candidates: createInitialCandidates(1),
    newsFeed: [
      {
        id: 'NEWS-1',
        day: 1,
        hour: 8,
        tag: 'TIMES',
        title: 'Markets Open in Normal Economy Phase',
        body: 'Analysts expect balanced retail demand and baseline production speeds ahead of Friday 15:00 UTC economy phase roll. Watch active 21-day speed modifiers in HQ → Economy.',
      },
      {
        id: 'NEWS-2',
        day: 1,
        hour: 8,
        tag: 'SEASON',
        title: 'Holiday Xmas Market Window Active',
        body: 'Seasonal markets are open! Xmas crackers, ornaments, and Forest Nursery trees enjoy strong seasonal demand.',
      },
    ],
    onboarding: {
      dismissed: false,
      startedProduction: false,
      startedRetail: false,
      tradedSpot: false,
      signedContract: false,
    },
    selectedTab: 'map',
    selectedHqSubTab: 'overview',
    selectedPlot: 1,
    selectedMarketItem: 'apples',
    selectedMarketQuality: 0,
    nextContractSeq: 104,
    nextNewsSeq: 3,
    notificationsRead: 0,
  };
}

export function hydrateState(raw: unknown): GameState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<GameState>;
  if (r.schemaVersion !== 1 && r.schemaVersion !== 2) return base;

  const mergedMarket: Record<ResourceId, MarketEntry> = { ...base.market };
  if (r.market && typeof r.market === 'object') {
    for (const [k, v] of Object.entries(r.market)) {
      if (RESOURCES[k] && v && Number.isFinite(v.price)) {
        mergedMarket[k] = v;
      }
    }
  }

  const validInv = Array.isArray(r.inventory)
    ? r.inventory.filter((l) => l && RESOURCES[l.itemId] && Number.isFinite(l.qty) && l.qty > 0)
    : base.inventory;

  const validPlots: PlotState[] =
    Array.isArray(r.plots) && r.plots.length === 12
      ? r.plots.map((p, idx) => ({
          ...p,
          index: idx,
          buildingType: p.buildingType && BUILDINGS[p.buildingType] ? p.buildingType : null,
          customName: p.customName ?? null,
          hasRobots: Boolean(p.hasRobots),
          abundance: typeof p.abundance === 'number' ? p.abundance : null,
          construction: p.construction ?? null,
        }))
      : base.plots;

  const selectedMarketItem =
    r.selectedMarketItem && RESOURCES[r.selectedMarketItem] ? r.selectedMarketItem : base.selectedMarketItem;

  const realm: RealmId = r.realm === 1 ? 1 : 0;

  return {
    ...base,
    ...r,
    schemaVersion: 2,
    screen: 'title',
    companyName: typeof r.companyName === 'string' && r.companyName.trim() ? r.companyName.trim() : base.companyName,
    realm,
    theme: r.theme === 'light' ? 'light' : 'dark',
    economyPhase: r.economyPhase === 'recession' || r.economyPhase === 'boom' ? r.economyPhase : 'normal',
    activeSeason: r.activeSeason ?? getSeasonForDay(r.day ?? 1),
    activeModifiers: Array.isArray(r.activeModifiers) && r.activeModifiers.length > 0 ? r.activeModifiers : getModifiersForRealm(realm, r.day ?? 1),
    cash: Number.isFinite(r.cash) ? (r.cash as number) : base.cash,
    simBoosts: Number.isFinite(r.simBoosts) ? (r.simBoosts as number) : base.simBoosts,
    playerLevel: Number.isFinite(r.playerLevel) ? Math.max(1, Math.min(60, r.playerLevel as number)) : base.playerLevel,
    playerXp: Number.isFinite(r.playerXp) ? Math.max(0, r.playerXp as number) : base.playerXp,
    unlockedSlots: Number.isFinite(r.unlockedSlots) ? Math.max(4, Math.min(12, r.unlockedSlots as number)) : base.unlockedSlots,
    day: Number.isFinite(r.day) ? Math.max(1, r.day as number) : base.day,
    hour: Number.isFinite(r.hour) ? (r.hour as number) : base.hour,
    totalHours: Number.isFinite(r.totalHours) ? (r.totalHours as number) : base.totalHours,
    accounting: r.accounting ? { ...emptyLedger(), ...r.accounting } : emptyLedger(),
    accountingYesterday: r.accountingYesterday ? { ...emptyLedger(), ...r.accountingYesterday } : emptyLedger(),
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
    newsFeed: Array.isArray(r.newsFeed) && r.newsFeed.length > 0 ? r.newsFeed : base.newsFeed,
    onboarding: r.onboarding ? { ...base.onboarding, ...r.onboarding } : base.onboarding,
    selectedMarketItem,
    selectedHqSubTab: r.selectedHqSubTab ?? 'overview',
    selectedTab: r.selectedTab ?? 'map',
  };
}

// ---------- Aspect 2: Economy Phase & Temporary Modifiers ----------

export function getEconomyPhaseMult(s: GameState, kind: 'prod' | 'retail' | 'retailPrice'): number {
  const meta = ECONOMY_PHASE_META[s.economyPhase];
  if (kind === 'prod') return meta.prodMult;
  if (kind === 'retail') return meta.retailMult;
  return meta.retailPriceBias;
}

export function getItemSpeedModifierPct(s: GameState, itemId: ResourceId): number {
  const mod = s.activeModifiers.find((m) => m.itemId === itemId);
  return mod ? mod.speedModifierPct : 0;
}

export function switchRealm(s: GameState, realm: RealmId, cb?: SimCallbacks): void {
  if (s.realm === realm) return;
  s.realm = realm;
  s.activeModifiers = getModifiersForRealm(realm, s.day);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Switched to Realm ${realm} (${realm === 0 ? 'Magnates' : 'Entrepreneurs'}). Event modifiers updated.`, 'info');
  addNews(
    s,
    'EVENT',
    `Switched to Realm ${realm}`,
    `Active 21-day production modifiers synchronized with Realm ${realm === 0 ? '0 (Magnates)' : '1 (Entrepreneurs)'}.`
  );
}

function rollEconomyPhase(s: GameState, cb?: SimCallbacks): void {
  const allowed: Record<EconomyPhase, EconomyPhase[]> = {
    recession: ['recession', 'normal'],
    normal: ['recession', 'normal', 'boom'],
    boom: ['normal', 'boom'],
  };
  const choices = allowed[s.economyPhase];
  const next = choices[Math.floor(Math.random() * choices.length)];
  const prev = s.economyPhase;
  s.economyPhase = next;
  const meta = ECONOMY_PHASE_META[next];
  if (next !== prev) {
    cb?.onToast?.(`Economy Phase Shift: ${ECONOMY_PHASE_META[prev].label} → ${meta.label}!`, next === 'boom' ? 'good' : next === 'recession' ? 'warn' : 'info');
    addNews(s, 'ECONOMY', `Economy Shifts to ${meta.label}`, `${meta.summary} Next phase roll: Friday 15:00 UTC.`);
  }
}

function rotateExpiredModifiers(s: GameState): void {
  let changed = false;
  const remaining = s.activeModifiers.filter((m) => s.day < m.untilDay);
  if (remaining.length < 9) {
    const used = new Set(remaining.map((m) => m.itemId));
    const pool = RESOURCE_LIST.filter((r) => !used.has(r.id));
    while (remaining.length < 9 && pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length);
      const picked = pool.splice(idx, 1)[0];
      const pct = Math.random() < 0.25 ? Math.round(10 + Math.random() * 20) : -Math.round(16 + Math.random() * 14);
      remaining.push({
        itemId: picked.id,
        itemName: picked.name,
        speedModifierPct: pct,
        sinceDay: s.day,
        untilDay: s.day + PRODUCTION_SPEED_MODIFIER_DAYS,
      });
      changed = true;
    }
  }
  s.activeModifiers = remaining;
  if (changed) {
    addNews(s, 'EVENT', 'New 21-Day Production Modifiers Wave', 'Global supply shifts updated active temporary production speed modifiers.');
  }
}

// ---------- Aspect 3: Construction & Upgrade Material Formulas ----------

export interface ConstructionBreakdown {
  costUnits: number;
  upgradeMultiplier: number;
  targetLevel: number;
  buildDurationHours: number;
  materials: Record<'reinforced_concrete' | 'bricks' | 'planks' | 'construction_units', number>;
  l1ReferenceValueUsd: number;
  targetReferenceValueUsd: number;
  marketCostUsd: number;
  missingCostUsd: number;
  missingItems: Array<{ itemId: ResourceId; name: string; need: number; have: number; missing: number; estCost: number }>;
  refDeltaUsd: number; // marketCost - targetReferenceValueUsd (positive = inflation loss, negative = savings)
  incomeStatementLoss: number;
  hourlyWage: number;
}

export function getConstructionBreakdown(
  s: GameState,
  type: BuildingType,
  targetLevel: number
): ConstructionBreakdown {
  const def = BUILDINGS[type];
  const costUnits = Math.max(1, def?.constructionUnits ?? 4);
  const mult = targetLevel <= 2 ? 1 : targetLevel - 1;
  const l1Ref = 3450 * costUnits;
  const l1BuildHrs = Math.max(0.5, def?.buildTimeHrs ?? 2);
  const materials = {
    reinforced_concrete: MATERIALS_PER_COST_UNIT.reinforced_concrete * costUnits * mult,
    bricks: MATERIALS_PER_COST_UNIT.bricks * costUnits * mult,
    planks: MATERIALS_PER_COST_UNIT.planks * costUnits * mult,
    construction_units: MATERIALS_PER_COST_UNIT.construction_units * costUnits * mult,
  };
  const keys = ['reinforced_concrete', 'bricks', 'planks', 'construction_units'] as const;
  let marketCostUsd = 0;
  let missingCostUsd = 0;
  const missingItems: ConstructionBreakdown['missingItems'] = [];
  for (const k of keys) {
    const need = materials[k];
    const have = Math.floor(getStockQty(s, k, 0));
    const missing = Math.max(0, need - have);
    const unitPrice = s.market[k]?.price ?? REF_PRICES_Q0[k];
    marketCostUsd += need * unitPrice;
    const estCost = round2(missing * unitPrice * (1 + getMarketFeeRate(s)));
    missingCostUsd += estCost;
    missingItems.push({ itemId: k, name: RESOURCES[k]?.name ?? k, need, have, missing, estCost });
  }
  const refDeltaUsd = round2(marketCostUsd - l1Ref);
  const incomeStatementLoss = targetLevel <= 2 ? 0 : Math.max(0, round2(marketCostUsd - l1Ref));
  const salaryMod = def?.salaryModifier ?? ((def?.wagePerHr ?? 0) / AVERAGE_SALARY);
  const hourlyWage = round2(AVERAGE_SALARY * salaryMod * targetLevel);

  return {
    costUnits,
    upgradeMultiplier: mult,
    targetLevel,
    buildDurationHours: round2(l1BuildHrs * mult),
    materials,
    l1ReferenceValueUsd: l1Ref,
    targetReferenceValueUsd: l1Ref * mult,
    marketCostUsd: round2(marketCostUsd),
    missingCostUsd: round2(missingCostUsd),
    missingItems,
    refDeltaUsd,
    incomeStatementLoss,
    hourlyWage,
  };
}

// ---------- Aspect 4: Administration Overhead (AO), Wages, & Speed ----------

export function getTotalBuildingLevels(s: GameState): number {
  let sum = 0;
  for (const p of s.plots) {
    if (p.buildingType) sum += p.level;
  }
  return Math.max(1, sum);
}

export function getBaseAoPct(s: GameState): number {
  return round2(((getTotalBuildingLevels(s) - 1) / 170) * 100);
}

export function getEffectiveManagementSkill(s: GameState): number {
  // COO skill scaled by Academy + executive experience; diminishing returns above 60 and 80 skill points
  const execBoost = 1 + getAcademyExecBonus(s);
  const rawSkill =
    (s.executives.COO?.skill ?? 0) * 6 * execBoost +
    (s.executives.CFO?.skill ?? 0) * 2 * execBoost +
    Math.min(20, s.playerLevel * 0.4);
  if (rawSkill <= 60) return round2(rawSkill);
  if (rawSkill <= 80) return round2(60 + (rawSkill - 60) * 0.6);
  return round2(72 + (rawSkill - 80) * 0.3);
}

export function getEffectiveAoPct(s: GameState): number {
  const base = getBaseAoPct(s);
  const skill = Math.min(95, getEffectiveManagementSkill(s));
  return round2(base * (1 - skill / 100));
}

export function getEffectiveHourlyWage(s: GameState, plot: PlotState): number {
  if (!plot.buildingType) return 0;
  const def = BUILDINGS[plot.buildingType];
  if (!def) return 0;
  const salaryMod = def.salaryModifier ?? ((def.wagePerHr ?? 0) / AVERAGE_SALARY);
  const baseHourly = AVERAGE_SALARY * salaryMod;
  const aoPct = getEffectiveAoPct(s);
  const robotMult = plot.hasRobots ? 0.97 : 1.0;
  return round2(baseHourly * plot.level * (1 + aoPct / 100) * robotMult);
}

export function getRobotInstallCost(plot: PlotState): number {
  return Math.round(BASE_ROBOT_COST * Math.max(1, plot.level));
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
  const econMult = getEconomyPhaseMult(s, 'prod');
  return (1 + (s.executives.COO?.skill ?? 0) * 0.05 * execBoost + getRecreationSpeedBonus(s)) * econMult;
}

export function getEffectiveProductionSpeed(s: GameState, plot: PlotState, itemId: ResourceId): number {
  const baseMult = getProductionSpeedMult(s);
  const modPct = getItemSpeedModifierPct(s, itemId);
  const modMult = Math.max(0.25, 1 + modPct / 100);
  const def = plot.buildingType ? BUILDINGS[plot.buildingType] : undefined;
  const abundanceMult = def?.hasAbundance ? Math.max(0.1, plot.abundance ?? 0.6) : 1.0;
  return baseMult * modMult * abundanceMult;
}

export function getMarketFeeRate(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  const cfoFactor = Math.max(0.2, 1 - (s.executives.CFO?.skill ?? 0) * 0.1 * execBoost);
  return Math.max(0.005, 0.03 * cfoFactor * (1 - getBankUpkeepReduction(s) * 0.5));
}

export function getUpkeepMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  const cfoRed = (s.executives.CFO?.skill ?? 0) * 0.04 * execBoost;
  return Math.max(0.35, 1 - cfoRed - getBankUpkeepReduction(s));
}

export function getRetailSpeedMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return (
    (1 + (s.executives.CMO?.skill ?? 0) * 0.07 * execBoost + getRecreationSpeedBonus(s)) *
    getEconomyPhaseMult(s, 'retail')
  );
}

export function getRetailMarginBonus(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return (1 + (s.executives.CMO?.skill ?? 0) * 0.03 * execBoost) * getEconomyPhaseMult(s, 'retailPrice');
}

export function getRdSpeedMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return 1 + (s.executives.CTO?.skill ?? 0) * 0.1 * execBoost;
}

export function getRdCostMult(s: GameState): number {
  const execBoost = 1 + getAcademyExecBonus(s);
  return Math.max(0.5, 1 - (s.executives.CTO?.skill ?? 0) * 0.05 * execBoost);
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
    const costUnits = Math.max(1, def.constructionUnits ?? 4);
    total += p.level * 3450 * costUnits;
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
  const cu = Math.max(1, def.constructionUnits ?? 4);
  const mult = currentLevel + 1 <= 2 ? 1 : currentLevel;
  return Math.round(3450 * cu * mult);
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

export function getTransportCost(itemId: ResourceId, qty: number, isContract: boolean): number {
  const def = RESOURCES[itemId];
  if (!def || def.transportPerUnit <= 0) return 0;
  const mult = isContract ? 0.5 : 1.0;
  return Math.ceil(def.transportPerUnit * qty * mult);
}

export function addInventory(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number,
  unitCost: number
): void {
  if (qty <= 0 || !RESOURCES[itemId]) return;
  const q = Math.max(0, Math.min(12, Math.floor(quality)));
  const existing = s.inventory.find((l) => l.itemId === itemId && l.quality === q);
  if (existing) {
    const totalQty = round2(existing.qty + qty);
    existing.avgCost = round2((existing.avgCost * existing.qty + unitCost * qty) / totalQty);
    existing.qty = totalQty;
  } else {
    s.inventory.push({ itemId, quality: q, qty: round2(qty), avgCost: round2(unitCost) });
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

// ---------- Slot Unlocking ----------

export function getNextSlotBoostCost(unlockedSlots: number): number {
  const extraIdx = Math.max(0, unlockedSlots - 8);
  return SIMBOOST_EXTRA_BUILDING_SLOTS[Math.min(SIMBOOST_EXTRA_BUILDING_SLOTS.length - 1, extraIdx)] ?? 500;
}

export function unlockPlotWithBoosts(s: GameState, cb?: SimCallbacks): boolean {
  if (s.unlockedSlots >= 12) return false;
  const cost = getNextSlotBoostCost(s.unlockedSlots);
  if (s.simBoosts < cost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${cost} Sim Boosts to unlock Plot #${s.unlockedSlots + 1}.`, 'bad');
    return false;
  }
  s.simBoosts -= cost;
  s.unlockedSlots += 1;
  cb?.onSfx?.('build');
  cb?.onToast?.(`Unlocked Plot #${s.unlockedSlots}!`, 'good');
  return true;
}

// ---------- Actions: Build, Upgrade, Scrap, Rename, Robots, Rush ----------

export function constructBuilding(
  s: GameState,
  plotIndex: number,
  type: BuildingType,
  buyMissing = false,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || plot.buildingType) return false;
  if (plotIndex >= s.unlockedSlots) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Plot #${plotIndex + 1} is locked. Unlock it with Sim Boosts or level up.`, 'warn');
    return false;
  }
  const def = BUILDINGS[type];
  if (!def) return false;
  if (type === 'bank' && s.plots.some((p) => p.buildingType === 'bank')) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Limit 1 Bank per company.', 'warn');
    return false;
  }

  const bd = getConstructionBreakdown(s, type, 1);
  if (bd.missingCostUsd > 0) {
    if (!buyMissing) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Missing construction materials (${fmtShort(bd.missingCostUsd)} buyout needed).`, 'bad');
      return false;
    }
    if (s.cash < bd.missingCostUsd) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${bd.missingCostUsd.toLocaleString()} to buy missing materials.`, 'bad');
      return false;
    }
    s.cash = round2(s.cash - bd.missingCostUsd);
    s.dailyExpenses = round2(s.dailyExpenses + bd.missingCostUsd);
    for (const mi of bd.missingItems) {
      if (mi.missing > 0) {
        addInventory(s, mi.itemId, 0, mi.missing, mi.estCost / mi.missing);
      }
    }
  }

  // Consume required construction materials
  for (const mi of bd.missingItems) {
    consumeInventoryAnyQuality(s, mi.itemId, mi.need);
  }

  plot.buildingType = type;
  plot.customName = null;
  plot.level = 1;
  plot.hasRobots = false;
  plot.abundance = def.hasAbundance ? rollGaussianAbundance() : null;
  plot.production = null;
  plot.retail = null;
  plot.construction = {
    kind: 'building',
    targetLevel: 1,
    hoursTotal: bd.buildDurationHours,
    hoursElapsed: 0,
    costUsd: bd.marketCostUsd,
    refValueLoss: 0,
  };

  const abSpec = ABUNDANCE_SPECS[type];
  if (abSpec) {
    grantPlayerXp(s, abSpec.prospectingXp, cb);
    cb?.onToast?.(
      `Started building ${def.name}! Rolled ${((plot.abundance ?? 0.6) * 100).toFixed(1)}% abundance (+${abSpec.prospectingXp} XP).`,
      'good'
    );
  } else {
    grantPlayerXp(s, 30, cb);
    cb?.onToast?.(`Construction started: ${def.name} on Plot #${plotIndex + 1} (${bd.buildDurationHours}h).`, 'good');
  }

  cb?.onSfx?.('build');
  return true;
}

export function upgradeBuilding(
  s: GameState,
  plotIndex: number,
  buyMissing = false,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || plot.construction) return false;
  const def = BUILDINGS[plot.buildingType];
  const maxLvl = def?.maxLevel ?? 100;
  if (plot.level >= maxLvl) {
    cb?.onToast?.(`Facility is already at maximum Level ${maxLvl}.`, 'warn');
    return false;
  }
  const targetLvl = plot.level + 1;
  const bd = getConstructionBreakdown(s, plot.buildingType, targetLvl);
  if (bd.missingCostUsd > 0) {
    if (!buyMissing) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Missing upgrade materials (${fmtShort(bd.missingCostUsd)} buyout needed).`, 'bad');
      return false;
    }
    if (s.cash < bd.missingCostUsd) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${bd.missingCostUsd.toLocaleString()} to buy missing upgrade materials.`, 'bad');
      return false;
    }
    s.cash = round2(s.cash - bd.missingCostUsd);
    s.dailyExpenses = round2(s.dailyExpenses + bd.missingCostUsd);
    for (const mi of bd.missingItems) {
      if (mi.missing > 0) {
        addInventory(s, mi.itemId, 0, mi.missing, mi.estCost / mi.missing);
      }
    }
  }
  for (const mi of bd.missingItems) {
    consumeInventoryAnyQuality(s, mi.itemId, mi.need);
  }

  // Income statement loss rule: L1->L2 has 0 loss, L3+ immediately recognizes upgradeCost - l1_ref_value
  if (bd.incomeStatementLoss > 0) {
    s.accounting.constructionLoss = round2(s.accounting.constructionLoss + bd.incomeStatementLoss);
  }

  plot.construction = {
    kind: 'upgrading',
    targetLevel: targetLvl,
    hoursTotal: bd.buildDurationHours,
    hoursElapsed: 0,
    costUsd: bd.marketCostUsd,
    refValueLoss: bd.incomeStatementLoss,
  };
  cb?.onSfx?.('build');
  cb?.onToast?.(`Upgrading ${def.shortName} to Lv.${targetLvl} (${bd.buildDurationHours}h)...`, 'info');
  return true;
}

export function rushPlotJob(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;

  if (plot.construction) {
    const remHrs = Math.max(0.1, plot.construction.hoursTotal - plot.construction.hoursElapsed);
    const boostCost = Math.max(1, Math.ceil(remHrs * 2));
    if (s.simBoosts < boostCost) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${boostCost} Sim Boosts to rush construction.`, 'bad');
      return false;
    }
    s.simBoosts -= boostCost;
    completeConstruction(s, plot, cb);
    cb?.onSfx?.('build');
    return true;
  }

  if (plot.production) {
    const ord = plot.production;
    const def = BUILDINGS[plot.buildingType];
    const rec = def?.recipes.find((r) => r.id === ord.recipeId);
    const remBatches = Math.max(0, ord.batchesTotal - ord.batchesDone);
    const remHrs = Math.max(0.1, remBatches * ord.hoursPerBatch - ord.hoursElapsed);
    const boostCost = Math.max(1, Math.ceil(remHrs * 1.5));
    if (s.simBoosts < boostCost) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${boostCost} Sim Boosts to rush production.`, 'bad');
      return false;
    }
    s.simBoosts -= boostCost;
    if (rec) {
      const producedQty = round2(rec.outputQty * plot.level * remBatches);
      addInventory(s, ord.outputId, ord.quality, producedQty, ord.unitCostEstimate);
      grantPlayerXp(s, Math.max(10, Math.round(remHrs * 6)), cb);
      cb?.onToast?.(`Rushed! Collected ${producedQty} ${RESOURCES[ord.outputId]?.name ?? ord.outputId} (Q${ord.quality}).`, 'good');
    }
    plot.production = null;
    cb?.onSfx?.('cash');
    return true;
  }

  return false;
}

export function cancelProduction(s: GameState, plotIndex: number, cb?: SimCallbacks): void {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.production) return;
  const ord = plot.production;
  const remBatches = Math.max(0, ord.batchesTotal - ord.batchesDone);
  if (remBatches > 0 && ord.upfrontWagesPaid) {
    const refund = Math.round((ord.upfrontWagesPaid * remBatches) / Math.max(1, ord.batchesTotal) * 0.5);
    s.cash = round2(s.cash + refund);
    cb?.onToast?.(`Production cancelled (+$${refund.toLocaleString()} partial wage refund).`, 'warn');
  } else {
    cb?.onToast?.('Production cancelled.', 'warn');
  }
  plot.production = null;
  cb?.onSfx?.('click');
}

function completeConstruction(s: GameState, plot: PlotState, cb?: SimCallbacks): void {
  if (!plot.construction || !plot.buildingType) return;
  const def = BUILDINGS[plot.buildingType];
  const job = plot.construction;
  plot.level = job.targetLevel;
  plot.construction = null;
  grantPlayerXp(s, job.kind === 'upgrading' ? 40 * job.targetLevel : 25, cb);
  cb?.onToast?.(
    `${job.kind === 'upgrading' ? `Upgraded ${def.name} to Lv.${plot.level}` : `${def.name} ready for operations`}!`,
    'good'
  );
}

export function demolishBuilding(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  const def = BUILDINGS[plot.buildingType];
  const costUnits = Math.max(1, def.constructionUnits ?? 4);
  const lvl = Math.max(1, plot.level);
  // Scrap returns currentLevel * l1_materials as Q0 construction materials (per Aspect 3 spec)
  const rc = MATERIALS_PER_COST_UNIT.reinforced_concrete * costUnits * lvl;
  const br = MATERIALS_PER_COST_UNIT.bricks * costUnits * lvl;
  const pl = MATERIALS_PER_COST_UNIT.planks * costUnits * lvl;
  const cu = MATERIALS_PER_COST_UNIT.construction_units * costUnits * lvl;
  addInventory(s, 'reinforced_concrete', 0, rc, REF_PRICES_Q0.reinforced_concrete);
  addInventory(s, 'bricks', 0, br, REF_PRICES_Q0.bricks);
  addInventory(s, 'planks', 0, pl, REF_PRICES_Q0.planks);
  addInventory(s, 'construction_units', 0, cu, REF_PRICES_Q0.construction_units);
  const scrapVal = lvl * 3450 * costUnits;

  plot.buildingType = null;
  plot.customName = null;
  plot.level = 0;
  plot.hasRobots = false;
  plot.abundance = null;
  plot.construction = null;
  plot.production = null;
  plot.retail = null;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Scrapped ${def.name}: recovered ${fmtShort(scrapVal)} worth of Q0 construction materials.`, 'info');
  return true;
}

export function renameBuilding(s: GameState, plotIndex: number, name: string): void {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return;
  const clean = name.trim().slice(0, 28);
  plot.customName = clean || null;
}

export function toggleRobots(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  const def = BUILDINGS[plot.buildingType];
  if (!def?.eligibleForRobots) {
    cb?.onToast?.('Robots can only be installed on production buildings.', 'warn');
    return false;
  }
  if (plot.hasRobots) {
    plot.hasRobots = false;
    cb?.onSfx?.('click');
    cb?.onToast?.(`Robots disabled on ${def.shortName}.`, 'info');
    return true;
  }
  const cost = getRobotInstallCost(plot);
  if (s.cash < cost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${cost.toLocaleString()} to install automation robots.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - cost);
  s.dailyExpenses = round2(s.dailyExpenses + cost);
  s.accounting.constructionLoss = round2(s.accounting.constructionLoss + cost);
  plot.hasRobots = true;
  cb?.onSfx?.('build');
  cb?.onToast?.(`Installed automation robots on ${def.shortName} (-3% wage cost).`, 'good');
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
  if (!plot || !plot.buildingType || plot.production || plot.construction) return false;
  const def = BUILDINGS[plot.buildingType];
  const recipe = def?.recipes.find((r) => r.id === recipeId);
  if (!recipe) return false;

  const isForestNursery = plot.buildingType === 'forest_nursery';
  const unlockedQ = isForestNursery ? 12 : (s.qualityUnlocks[recipe.outputId] ?? 0);
  const q = Math.max(0, Math.min(unlockedQ, quality));
  const maxQueueHrs = getMaxQueueHours(s.playerLevel);
  const count = Math.max(1, Math.min(200, Math.floor(batches)));
  const estDurationHrs = (recipe.hoursPerBatch * count) / Math.max(0.2, getEffectiveProductionSpeed(s, plot, recipe.outputId));
  if (estDurationHrs > maxQueueHrs + 0.05) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Queue limit is ${maxQueueHrs}h at Level ${s.playerLevel}. Reduce quantity.`, 'warn');
    return false;
  }

  const scale = plot.level;
  for (const inp of recipe.inputs) {
    const need = Math.max(1, Math.ceil(inp.qty * scale * count));
    if (getStockQty(s, inp.itemId, 0) < need) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${need} ${RESOURCES[inp.itemId]?.name ?? inp.itemId} in Warehouse.`, 'bad');
      return false;
    }
  }
  const aoMult = 1 + getEffectiveAoPct(s) / 100;
  const robotMult = plot.hasRobots ? 0.97 : 1.0;
  const totalWage = Math.round(recipe.wageCostPerBatch * scale * count * aoMult * robotMult * (1 + q * 0.06));
  if (s.cash < totalWage) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalWage.toLocaleString()} for upfront shift wages.`, 'bad');
    return false;
  }

  let inputCost = 0;
  for (const inp of recipe.inputs) {
    const need = Math.max(1, Math.ceil(inp.qty * scale * count));
    const res = consumeInventoryAnyQuality(s, inp.itemId, need);
    inputCost += res.costBasis;
  }
  s.cash = round2(s.cash - totalWage);
  s.dailyExpenses = round2(s.dailyExpenses + totalWage);
  s.accounting.wagesExpense = round2(s.accounting.wagesExpense + totalWage);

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
    upfrontWagesPaid: totalWage,
  };

  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Queued ${totalUnits} ${RESOURCES[recipe.outputId].name} (Q${q}) on ${plot.customName ?? def.shortName}.`,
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
  if (!plot || !plot.buildingType || plot.retail || plot.construction) return false;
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
    `Stocked ${count} ${RESOURCES[itemId].name} (Q${quality}) at $${price.toFixed(2)} in ${plot.customName ?? def.name}.`,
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

// ---------- Spot Market Trading (with Transport Units & 3% Exchange Fee) ----------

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
  const fee = round2(unitPrice * count * feeRate);
  const totalCost = round2(unitPrice * count + fee);
  if (s.cash < totalCost) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalCost.toLocaleString()} for market purchase.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash - totalCost);
  s.dailyExpenses = round2(s.dailyExpenses + totalCost);
  s.accounting.marketFees = round2(s.accounting.marketFees + fee);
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
  customPrice?: number,
  cb?: SimCallbacks
): boolean {
  const count = Math.max(1, Math.floor(qty));
  const transportNeed = getTransportCost(itemId, count, false);
  const transportHave = Math.floor(getStockQty(s, 'transport', 0));
  let transportCashBuyout = 0;
  if (transportNeed > transportHave) {
    const missingTr = transportNeed - transportHave;
    transportCashBuyout = round2(missingTr * (s.market.transport?.price ?? 0.35));
    if (s.cash < transportCashBuyout) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${transportNeed} Transport units (or $${transportCashBuyout} buyout).`, 'bad');
      return false;
    }
  }

  const res = consumeInventoryExact(s, itemId, quality, count);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Insufficient ${RESOURCES[itemId].name} (Q${quality}) to sell.`, 'bad');
    return false;
  }
  if (transportNeed > 0) {
    const useStock = Math.min(transportNeed, transportHave);
    if (useStock > 0) consumeInventoryAnyQuality(s, 'transport', useStock);
    if (transportCashBuyout > 0) {
      s.cash = round2(s.cash - transportCashBuyout);
      s.dailyExpenses = round2(s.dailyExpenses + transportCashBuyout);
    }
    s.accounting.transportCosts = round2(s.accounting.transportCosts + transportCashBuyout);
  }

  const unitPrice = customPrice ? Math.max(0.05, customPrice) : getSpotPrice(s, itemId, quality);
  const feeRate = getMarketFeeRate(s);
  const gross = round2(unitPrice * count);
  const fee = round2(gross * feeRate);
  const proceeds = round2(gross - fee);
  s.cash = round2(s.cash + proceeds);
  s.dailyRevenue = round2(s.dailyRevenue + proceeds);
  s.lifetimeRevenue = round2(s.lifetimeRevenue + proceeds);
  s.lifetimeProfit = round2(s.lifetimeProfit + (proceeds - res.costBasis - transportCashBuyout));
  s.accounting.exchangeRevenue = round2(s.accounting.exchangeRevenue + gross);
  s.accounting.marketFees = round2(s.accounting.marketFees + fee);

  const entry = s.market[itemId];
  if (entry) {
    entry.volume24h += count;
    entry.price = round2(
      Math.max(RESOURCES[itemId].basePrice * 0.55, entry.price * (1 - Math.min(0.025, count / 18000)))
    );
  }

  grantPlayerXp(s, Math.max(2, Math.round(Math.sqrt(proceeds) * 0.15)), cb);
  cb?.onSfx?.('cash');
  cb?.onToast?.(
    `Sold ${count} ${RESOURCES[itemId].name} (Q${quality}) for $${proceeds.toLocaleString()}${transportNeed > 0 ? ` (${transportNeed} tr)` : ''}.`,
    'good'
  );
  checkOnboarding(s, 'tradedSpot', cb);
  return true;
}

// ---------- B2B Contracts (50% Transport, 0% Fee) ----------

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
    const trNeed = getTransportCost(c.itemId, c.qty, true);
    const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
    if (!res.ok) {
      cb?.onSfx?.('error');
      cb?.onToast?.(
        `Need ${c.qty} ${RESOURCES[c.itemId].name} (Q${c.quality}) in Warehouse to fulfill ${c.id}.`,
        'bad'
      );
      return false;
    }
    const trHave = Math.floor(getStockQty(s, 'transport', 0));
    if (trNeed > 0) {
      const useStock = Math.min(trNeed, trHave);
      if (useStock > 0) consumeInventoryAnyQuality(s, 'transport', useStock);
      const missingTr = Math.max(0, trNeed - trHave);
      if (missingTr > 0) {
        const trCost = round2(missingTr * (s.market.transport?.price ?? 0.35));
        s.cash = round2(s.cash - trCost);
        s.accounting.transportCosts = round2(s.accounting.transportCosts + trCost);
      }
    }
    s.cash = round2(s.cash + total);
    s.dailyRevenue = round2(s.dailyRevenue + total);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
    s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis));
    s.accounting.contractRevenue = round2(s.accounting.contractRevenue + total);
    cb?.onToast?.(`Fulfilled B2B ${c.id}: +$${total.toLocaleString()} (0% fee, ${trNeed} tr)!`, 'good');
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

  grantPlayerXp(s, 18, cb);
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

// ---------- R&D & Quality (Q0-Q12) ----------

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
  if (currentQ >= 12) {
    cb?.onToast?.(`${RESOURCES[itemId].name} is already at maximum Q12.`, 'info');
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
  s.accounting.rdExpense = round2(s.accounting.rdExpense + totalCash);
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
  s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + cand.hireCost);
  s.executives[cand.role] = { ...cand, xp: 0, daysEmployed: 0 };
  s.candidates.splice(idx, 1);
  s.candidates.push({
    ...createExecutiveCandidate(
      `cand_${s.day}_${Math.floor(Math.random() * 9999)}`,
      cand.role,
      1 + Math.floor(Math.random() * 5),
      Math.floor(Math.random() * 100)
    ),
    xp: 0,
    daysEmployed: 0,
  });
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

// ---------- Simulation Tick & Scheduled Daily/Weekly UTC Events ----------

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

function tickUtcEventsForHour(s: GameState, hourOfDay: number, cb?: SimCallbacks): void {
  const dayIdx = (s.day - 1) % 7; // 0=Mon, 3=Thu, 4=Fri

  if (hourOfDay === 0) {
    // 00:00 UTC: daily accounting overhead & bond interest checks + abundance decay
    let upkeep = 0;
    const upkeepMult = getUpkeepMult(s);
    for (const p of s.plots) {
      if (!p.buildingType || !BUILDINGS[p.buildingType]) continue;
      const def = BUILDINGS[p.buildingType];
      upkeep += def.dailyUpkeep * (1 + (p.level - 1) * 0.45) * upkeepMult;
      // Abundance decays 0.032% per day even when idle (Aspect 4)
      if (def.hasAbundance && typeof p.abundance === 'number') {
        p.abundance = Math.max(0.1, Math.round(p.abundance * (1 - 0.00032) * 1000) / 1000);
      }
    }
    const totalUpkeep = Math.round(upkeep);
    s.accountingYesterday = { ...s.accounting };
    s.accounting = emptyLedger();
    if (totalUpkeep > 0) {
      s.cash = round2(s.cash - totalUpkeep);
      s.accounting.upkeepAndBondInterest = totalUpkeep;
      cb?.onToast?.(`00:00 UTC: Overhead & upkeep settled (-$${totalUpkeep.toLocaleString()}).`, 'info');
    }
    s.dailyRevenue = 0;
    s.dailyExpenses = 0;
    s.activeSeason = getSeasonForDay(s.day);
    rotateExpiredModifiers(s);
    spawnIncomingContract(s);
  } else if (hourOfDay === 4) {
    // 04:00 UTC: Executive salaries paid automatically
    let salaries = 0;
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (ex) {
        salaries += ex.dailySalary;
        ex.daysEmployed = (ex.daysEmployed ?? 0) + 1;
      }
    }
    if (salaries > 0) {
      s.cash = round2(s.cash - salaries);
      s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + salaries);
      cb?.onToast?.(`04:00 UTC: Executive salaries paid (-$${Math.round(salaries).toLocaleString()}).`, 'info');
    }
  } else if (hourOfDay === 8) {
    // 08:00 UTC: Executive retirements check (after 30+ sim days)
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (ex && (ex.daysEmployed ?? 0) > 30 && Math.random() < 0.05) {
        addNews(s, 'BOARD', `${ex.name} (${role}) Retired`, `After ${ex.daysEmployed} days leading operations, ${ex.name} retired from the board.`);
        s.executives[role] = null;
        cb?.onToast?.(`08:00 UTC: ${ex.name} (${role}) retired.`, 'warn');
      }
    }
  } else if (hourOfDay === 14) {
    // 14:00 UTC: Executive daily XP gain
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (ex) {
        ex.xp = (ex.xp ?? 0) + 25;
        if (ex.xp >= 100 && ex.skill < 20) {
          ex.xp -= 100;
          ex.skill += 1;
          cb?.onToast?.(`14:00 UTC: ${ex.name} (${role}) leveled up to Skill Lv.${ex.skill}!`, 'good');
        }
      }
    }
  } else if (hourOfDay === 15 && dayIdx === 4) {
    // Friday 15:00 UTC: Economy phase shift roll
    rollEconomyPhase(s, cb);
  } else if (hourOfDay === 16 && dayIdx === 3) {
    // Thursday 16:00 UTC: Newspaper published
    const meta = ECONOMY_PHASE_META[s.economyPhase];
    addNews(
      s,
      'TIMES',
      `Weekly Times — Day ${s.day} Edition`,
      `Current Economy: ${meta.label}. Company Net Worth: $${Math.round(getNetWorth(s)).toLocaleString()}. Active AO: ${getEffectiveAoPct(s).toFixed(2)}%. Next Economy Phase roll Friday 15:00 UTC.`
    );
  }
}

export function stepSimulation(s: GameState, realDtSeconds: number, cb?: SimCallbacks): void {
  if (s.screen !== 'playing' || s.speed === 0 || realDtSeconds <= 0) return;

  const dtHours = realDtSeconds * HOURS_PER_REAL_SEC * s.speed;
  const prevHourFloor = Math.floor(s.totalHours);

  s.totalHours += dtHours;
  s.hour += dtHours;
  while (s.hour >= 24) {
    s.hour -= 24;
    s.day += 1;
  }

  // 1. Construction & Upgrade Jobs
  for (const plot of s.plots) {
    if (!plot.buildingType || !plot.construction) continue;
    plot.construction.hoursElapsed += dtHours;
    if (plot.construction.hoursElapsed >= plot.construction.hoursTotal) {
      completeConstruction(s, plot, cb);
    }
  }

  // 2. Production Orders (incorporating Economy Phase, Temporary Modifiers, Abundance, Forest Nursery scaling)
  for (const plot of s.plots) {
    if (!plot.buildingType || !plot.production) continue;
    const order = plot.production;
    const def = BUILDINGS[plot.buildingType];
    const recipe = def?.recipes.find((r) => r.id === order.recipeId);
    if (!recipe) {
      plot.production = null;
      continue;
    }
    const effSpeed = getEffectiveProductionSpeed(s, plot, order.outputId);
    order.hoursElapsed += dtHours * effSpeed;
    while (order.hoursElapsed >= order.hoursPerBatch && order.batchesDone < order.batchesTotal) {
      order.hoursElapsed -= order.hoursPerBatch;
      order.batchesDone += 1;
      const producedQty = round2(recipe.outputQty * plot.level);
      addInventory(s, order.outputId, order.quality, producedQty, order.unitCostEstimate);
      if (order.batchesDone >= order.batchesTotal) {
        const abSpec = ABUNDANCE_SPECS[plot.buildingType];
        grantPlayerXp(s, abSpec ? abSpec.normalXp : Math.max(8, Math.round(order.batchesTotal * order.hoursPerBatch * 2.5)), cb);
        cb?.onToast?.(
          `${plot.customName ?? def.shortName} finished ${RESOURCES[order.outputId].name} (Q${order.quality}).`,
          'good'
        );
        plot.production = null;
        break;
      }
    }
  }

  // 3. Retail Sales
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
      s.accounting.retailRevenue = round2(s.accounting.retailRevenue + rev);
      if (r.qtyRemaining <= 0) {
        grantPlayerXp(s, Math.max(6, Math.round(r.qtySold * 0.25)), cb);
        cb?.onSfx?.('cash');
        cb?.onToast?.(`${plot.customName ?? def.name} sold out ${r.qtySold} ${RESOURCES[r.itemId].name}!`, 'good');
        plot.retail = null;
      }
    }
  }

  // 4. Active R&D Research
  if (s.activeResearch) {
    s.activeResearch.hoursElapsed += dtHours * getRdSpeedMult(s);
    if (s.activeResearch.hoursElapsed >= s.activeResearch.hoursTotal) {
      const done = s.activeResearch;
      s.qualityUnlocks[done.itemId] = done.targetQuality;
      s.activeResearch = null;
      grantPlayerXp(s, 35 * done.targetQuality, cb);
      cb?.onSfx?.('research');
      cb?.onToast?.(`R&D Breakthrough! ${RESOURCES[done.itemId].name} upgraded to Q${done.targetQuality}!`, 'good');
    }
  }

  // 5. B2B Contract Timers & Outgoing Evaluations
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
            s.accounting.contractRevenue = round2(s.accounting.contractRevenue + total);
            c.status = 'completed';
            grantPlayerXp(s, 18, cb);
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

  // 6. Hourly Market & UTC Scheduled Events
  const newHourFloor = Math.floor(s.totalHours);
  if (newHourFloor > prevHourFloor) {
    const hoursPassed = Math.min(24, newHourFloor - prevHourFloor);
    for (let i = 1; i <= hoursPassed; i++) {
      tickMarketHour(s);
      if (Math.random() < 0.22) spawnIncomingContract(s);
      const hr = (prevHourFloor + i) % 24;
      tickUtcEventsForHour(s, hr, cb);
    }
  }
}

function fmtShort(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `$${Math.round(n).toLocaleString()}`;
  return `$${n.toFixed(2)}`;
}
