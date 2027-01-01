import {
  ABUNDANCE_SPECS,
  ACCOUNTING_OVERHEAD_TIERS,
  AUCTION_DURATION_HOURS,
  AUCTION_EXTRA_LISTING_COSTS,
  AUCTION_MIN_ABUNDANCE,
  AUCTION_MIN_BUILDING_LEVEL,
  AUCTION_SELLER_FEE_RATE,
  AUCTION_SIMILAR_LOOKUP_SB,
  AUCTION_UNLOCK_LEVEL,
  AVERAGE_SALARY,
  BASE_PATENT_PROBABILITY,
  BASE_ROBOT_COST,
  BASE_STARTING_SLOTS,
  BOND_INCREMENT_USD,
  BOND_MATURITY_DAYS,
  BOND_MAX_RATE_PCT,
  BOND_MIN_RATE_PCT,
  BONDS_UNLOCK_LEVEL,
  BUILDING_LIST,
  BUILDINGS,
  BUY_ORDER_BOOST_COST,
  BUY_ORDER_UNLOCK_LEVEL,
  CONTRACT_UNLOCK_LEVEL,
  CREDIT_RATINGS,
  DISRUPTION_EVENT_TEMPLATES,
  ECONOMY_PHASE_META,
  EXEC_ACCOUNTING_TAX_THRESHOLD_PER_POINT,
  EXEC_COMMUNICATION_RETAIL_SPEED_PER_POINT,
  EXEC_MANAGEMENT_AO_REDUCTION_PER_POINT,
  EXEC_MAX_TRAININGS,
  EXEC_SCIENCE_PATENT_PROB_PER_POINT,
  EXEC_SEVERANCE_DAYS,
  EXEC_TRAINING_COST_USD,
  EXEC_TRAINING_HOURS,
  EXCHANGE_FEE_REFUND_DELAY_HOURS,
  EXCHANGE_MARKET_FEE_RATE,
  ICE_CREAM_DECAY_PER_HOUR,
  LEGACY_ITEM_IDS,
  LEVEL_UP_SPEED_REALIGN_SB,
  LEVEL_XP_TABLE,
  MATERIALS_PER_COST_UNIT,
  MAX_BUILDING_PLOTS,
  MAX_WEATHER_SPEED_MULTIPLIER,
  MIN_WEATHER_SPEED_MULTIPLIER,
  NEW_PLAYER_SPEEDUP_MAX_LEVEL,
  NEW_PLAYER_SPEEDUP_MULT,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  PATENTS_PER_QUALITY,
  POACH_RETAIN_RATIO,
  POACH_TRAINING_REIMBURSE_USD,
  POACH_TRAINING_WINDOW_DAYS,
  POACH_TRIGGER_RAISE_RATIO,
  POACH_WINDOW_HOURS,
  PRODUCTION_SPEED_MODIFIER_DAYS,
  PRODUCTION_SPEED_MODIFIER_RESOURCES,
  REALM_MODIFIER_SNAPSHOTS,
  RECREATION_BUILDINGS,
  RECREATION_CYCLE_HOURS,
  RECREATION_MAX_BONUS,
  RECREATION_MAX_LEVEL,
  RECREATION_UPKEEP_BOOSTS,
  RECREATION_XP_PER_HOUR,
  REF_PRICES_Q0,
  REPOSITION_QUEUE_MAX,
  RESEARCH_TYPE_CV,
  RESEARCH_UNLOCK_LEVEL,
  RESOURCE_LIST,
  RESOURCES,
  RESTAURANT_MENU_CATEGORIES,
  SALARY_MID,
  SALES_OFFICE_PRODUCTS,
  SEASONAL_CALENDAR,
  SIMBOOST_CASH_EXCHANGE_DAILY_CAP,
  SIMBOOST_EXTRA_BUILDING_SLOTS,
  SIMBOOST_EXTRA_STAFF_SLOTS,
  SIMBOOST_NAME_CHANGE_COST,
  SLOTS_UNLOCKED_PER_5_LEVELS,
  TAG_EXPIRY_DAYS,
  TUTORIAL_FINISHED_REWARD_USD,
  createDefaultGameSettings,
  createExecutiveCandidate,
  getMaxBondInvestorPct,
  getOpenExchangeOrderLimit,
  getRequiredResearchItem,
  getResearchTypeForItem,
  getRetailCurveForItem,
  itemSupportsQuality,
  researchCostForQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import { ACHIEVEMENT_DEFS } from '../data/libraryGuides';
import type {
  AiCompanyState,
  AiDecisionLogEntry,
  AiPlannerModel,
  AiSettings,
  AiThinkingLevel,
  AiTriggerEvent,
} from '../ai/types';
import {
  MARKET_MAX_TICK_MOVE_PCT,
  MARKET_PRICE_CEIL_MULT,
  MARKET_PRICE_FLOOR_MULT,
  type LivePendingDemandEntry,
  compareAskPriceTime,
  fillLiveBookForPlayerBuy,
  getPhaseAdjustedRefPrice,
  getUnifiedLiveOrderBookWithPlayer,
  hasLiveExchangeState,
  isTradeableOnExchange,
  liveOrderToBookLevel,
  recordPlayerExchangeImpact,
  tickLiveExchangeHour,
} from './liveExchange';
import type {
  AccountingLedger,
  ActiveDisruptionEvent,
  ActiveModifier,
  B2BContract,
  BondMarketListing,
  BuildingAuction,
  BuildingType,
  CampusZoneLabel,
  CertificateEntry,
  CollectibleEntry,
  ContractDirection,
  ContractTemplate,
  CreditRating,
  DailyStatementSnapshot,
  EconomyPhase,
  ExchangeOrder,
  Executive,
  ExecutiveRole,
  ExecutiveSkills,
  GameSettings,
  GameState,
  GovernmentOrder,
  InventoryLot,
  MarketEntry,
  NewsEntry,
  NewspaperIssue,
  OfflineSummary,
  OrderBookLevel,
  PartnerMessage,
  PlayerChatMessage,
  PlotState,
  PriceAlertRule,
  QualityOrderBook,
  RealmId,
  RepositionQueueItem,
  ResourceId,
  SeasonId,
  StandingOrder,
  TimelineSnapshot,
  TransactionCategory,
} from '../types';

export interface SimCallbacks {
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
  onSfx?: (sfx: 'click' | 'cash' | 'build' | 'contract' | 'research' | 'error') => void;
  onAiTrigger?: (companyId: string, event: AiTriggerEvent, context?: { contractId?: string; dmText?: string; plotIndex?: number }) => void;
  onOfflineAiWakeup?: (eventsByCompany: Map<string, AiTriggerEvent[]>, elapsedSec: number) => void;
}

// Temporary counters used while catching up offline wall-clock time
let activeOfflineAccum: {
  productionFinished: number;
  buildingsFinished: number;
  upgradesFinished: number;
  retailUnitsSold: number;
  contractsCompleted: number;
  contractsExpired: number;
  taxesAndInterestPaid: number;
  aiActionsTaken: number;
  auctionsSettled: number;
  eventsTriggered: number;
  standingOrdersFilled: number;
  iceCreamDecayed: number;
} | null = null;

// Reference baseline wage (SALARY_MID explicitly wired into economy baseline calculations)
export function getSalaryReferenceMidpoint(buildingType?: BuildingType): number {
  const mod = buildingType ? (BUILDINGS[buildingType]?.salaryModifier ?? 1) : 1;
  return round2(SALARY_MID * mod);
}

// 1 real second = 1 game second (1 hour = 3600 seconds)
export const HOURS_PER_REAL_SEC = 1 / 3600;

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
    cogs: 0,
    recruitingFees: 0,
    trainingExpense: 0,
  };
}

function compareBookAsksOldestFirst(a: OrderBookLevel, b: OrderBookLevel): number {
  return compareAskPriceTime(
    a.price,
    a.createdTotalHours ?? 0,
    a.seq ?? 0,
    b.price,
    b.createdTotalHours ?? 0,
    b.seq ?? 0
  );
}

function compareBookBidsOldestFirst(a: OrderBookLevel, b: OrderBookLevel): number {
  if (Math.abs(a.price - b.price) >= 0.0001) {
    return b.price - a.price;
  }
  if ((a.createdTotalHours ?? 0) !== (b.createdTotalHours ?? 0)) {
    return (a.createdTotalHours ?? 0) - (b.createdTotalHours ?? 0);
  }
  return (a.seq ?? 0) - (b.seq ?? 0);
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
      createdTotalHours: 0,
      seq: i,
    });
    asks.push({
      price: round2(mid * (1 + i * 0.008)),
      qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45))),
      seller: SELLER_NAMES[(i * 3 + 1) % SELLER_NAMES.length],
      quality: i === 1 ? 0 : Math.min(3, i - 1),
      createdTotalHours: 0,
      seq: i,
    });
  }
  return { bids, asks };
}

function createMarketEntryFor(r: { id: ResourceId; basePrice: number; volatility: number }): MarketEntry {
  const history: number[] = [];
  let p = r.basePrice;
  for (let i = 0; i < 72; i++) {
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

export function rollGaussianAbundance(): number {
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

function defaultExecSkills(role: ExecutiveRole, primarySkill: number): ExecutiveSkills {
  const base = Math.max(1, Math.floor(primarySkill * 0.35));
  return {
    management: role === 'COO' ? primarySkill : base,
    accounting: role === 'CFO' ? primarySkill : base,
    communication: role === 'CMO' ? primarySkill : base,
    science: role === 'CTO' ? primarySkill : base,
  };
}

export function xpForNextLevel(level: number): number {
  if (level >= 24) return 400_000;
  return LEVEL_XP_TABLE[Math.max(1, Math.floor(level))] ?? 400_000;
}

export function getMaxQueueHours(playerLevel: number): number {
  // Scales up to max 48h combined queued + in-progress at player level 15+
  if (playerLevel >= 15) return 48;
  return Math.min(48, Math.round(10 + (playerLevel - 1) * 2.75));
}

export function getLevelUpProdSpeedBonus(s: GameState): number {
  return Math.max(0, s.prodSpeedLevels ?? 0) * 0.01;
}

export function getLevelUpSalesSpeedBonus(s: GameState): number {
  return Math.max(0, s.salesSpeedLevels ?? 0) * 0.01;
}

export function chooseLevelUpSpeedBonus(
  s: GameState,
  choice: 'prod' | 'sales',
  cb?: SimCallbacks
): boolean {
  const pending = Math.max(0, s.pendingSpeedChoices ?? 0);
  if (pending <= 0) {
    cb?.onToast?.('No pending level-up speed bonus choices available.', 'warn');
    return false;
  }
  s.pendingSpeedChoices = pending - 1;
  if (choice === 'prod') {
    s.prodSpeedLevels = (s.prodSpeedLevels ?? 0) + 1;
    cb?.onToast?.(`Allocated +1% Production Speed (total +${s.prodSpeedLevels}%).`, 'good');
  } else {
    s.salesSpeedLevels = (s.salesSpeedLevels ?? 0) + 1;
    cb?.onToast?.(`Allocated +1% Sales Speed (total +${s.salesSpeedLevels}%).`, 'good');
  }
  cb?.onSfx?.('click');
  return true;
}

export function realignLevelUpSpeedBonuses(
  s: GameState,
  newProdLevels: number,
  cb?: SimCallbacks
): boolean {
  const total = Math.max(0, (s.prodSpeedLevels ?? 0) + (s.salesSpeedLevels ?? 0));
  if (total <= 0) return false;
  const clampedProd = Math.max(0, Math.min(total, Math.floor(newProdLevels)));
  if (clampedProd === (s.prodSpeedLevels ?? 0)) return false;
  if (!spendBoosts(s, LEVEL_UP_SPEED_REALIGN_SB)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${LEVEL_UP_SPEED_REALIGN_SB} Sim Boosts to realign level-up speed bonuses.`, 'bad');
    return false;
  }
  s.prodSpeedLevels = clampedProd;
  s.salesSpeedLevels = total - clampedProd;
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Realigned speed bonuses: +${s.prodSpeedLevels}% Production / +${s.salesSpeedLevels}% Sales (-${LEVEL_UP_SPEED_REALIGN_SB} SB).`,
    'good'
  );
  return true;
}

export function grantPlayerXp(s: GameState, amount: number, cb?: SimCallbacks): void {
  if (amount <= 0) return;
  s.playerXp += Math.round(amount);
  while (s.playerLevel < 60 && s.playerXp >= xpForNextLevel(s.playerLevel)) {
    s.playerXp -= xpForNextLevel(s.playerLevel);
    s.playerLevel += 1;
    // D-45 / D-72: Unlock +2 building slots every 5 company levels up to MAX_BUILDING_PLOTS
    let slotMsg = '';
    if (s.playerLevel % 5 === 0 && s.unlockedSlots < MAX_BUILDING_PLOTS) {
      const gained = Math.min(SLOTS_UNLOCKED_PER_5_LEVELS, MAX_BUILDING_PLOTS - s.unlockedSlots);
      s.unlockedSlots += gained;
      slotMsg = `, +${gained} building slots`;
    }
    // D-46: Grant +1 permanent level-up speed choice (+1% Production OR +1% Sales)
    s.pendingSpeedChoices = (s.pendingSpeedChoices ?? 0) + 1;
    const boostReward = Math.min(20, 2 + Math.floor(s.playerLevel / 5) * 2);
    s.simBoosts = Math.max(0, Math.round(s.simBoosts + boostReward));
    cb?.onToast?.(
      `Level Up! Company Level ${s.playerLevel} (+${boostReward} Boosts, +1% Speed Choice${slotMsg}).`,
      'good'
    );
    addNews(
      s,
      'CORP',
      `Company Level ${s.playerLevel} Reached`,
      `${s.companyName} expanded operations (+${boostReward} SB${slotMsg}) and earned a +1% Production vs Sales Speed choice.`
    );
  }
}

export function getDayOfWeekLabel(day: number): string {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return days[(Math.max(1, day) - 1) % 7];
}

export function getSeasonForCalendarMonth(date: Date = new Date()): SeasonId {
  const m = date.getUTCMonth(); // 0=Jan..11=Dec
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  if (m >= 8 && m <= 10) return 'halloween';
  return 'xmas';
}

export function getSeasonForDay(day: number): SeasonId {
  // Rotates every 14 sim days across the 4 seasonal windows
  const cycle = Math.floor((Math.max(1, day) - 1) / 14) % 4;
  return SEASONAL_CALENDAR[cycle].id;
}

export function createInitialState(): GameState {
  const plots: PlotState[] = Array.from({ length: MAX_BUILDING_PLOTS }, (_, index) => ({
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

  // Starter facilities: Water Reservoir (idle — no started operations before player acts), Farm (ready), Grocery Store (ready)
  plots[0] = {
    index: 0,
    buildingType: 'reservoir',
    customName: null,
    level: 1,
    hasRobots: false,
    abundance: null,
    construction: null,
    production: null,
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

  // D-71: Contracts unlock at Level 5 (CONTRACT_UNLOCK_LEVEL). Do not spawn at Level 1.
  const starterContracts: B2BContract[] = [];

  const now = new Date();
  const utcDayOfWeek = (now.getUTCDay() + 6) % 7; // 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun
  const utcHour = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
  const initialDay = utcDayOfWeek + 1;
  const initialHour = round2(utcHour);
  const initialTotalHours = round2(utcDayOfWeek * 24 + utcHour);

  const initialState: GameState = {
    schemaVersion: 3,
    screen: 'title',
    companyName: 'Apex Supply Corp',
    realm: 0,
    theme: 'light',
    day: initialDay,
    hour: initialHour,
    totalHours: initialTotalHours,
    speed: 1,
    economyPhase: 'normal',
    activeSeason: getSeasonForCalendarMonth(now),
    activeModifiers: getModifiersForRealm(0, initialDay),
    cash: 5000,
    simBoosts: 20, // D-69: new-player parity (prevents instant paid slot unlocks on Day 1)
    devMode: false,
    playerLevel: 1,
    playerXp: 0,
    unlockedSlots: BASE_STARTING_SLOTS,
    prodSpeedLevels: 0,
    salesSpeedLevels: 0,
    pendingSpeedChoices: 0,
    tutorialFinishedAwarded: false,
    lifetimeRevenue: 0,
    lifetimeProfit: 0,
    dailyRevenue: 0,
    dailyExpenses: 0,
    accounting: emptyLedger(),
    accountingYesterday: emptyLedger(),
    plots,
    inventory: [
      { itemId: 'water', quality: 0, qty: 800, avgCost: 0.4 },
      { itemId: 'seeds', quality: 0, qty: 300, avgCost: 0.3 },
      { itemId: 'power', quality: 0, qty: 1000, avgCost: 0.25 },
      { itemId: 'apples', quality: 0, qty: 90, avgCost: 1.9 },
      { itemId: 'bread', quality: 0, qty: 4, avgCost: 224.0 },
      { itemId: 'transport', quality: 0, qty: 400, avgCost: 0.37 },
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
        day: initialDay,
        hour: Math.floor(initialHour),
        tag: 'TIMES',
        title: 'Markets Open in Normal Economy Phase',
        body: 'Analysts expect balanced retail demand and baseline production speeds ahead of Friday 15:00 UTC economy phase roll. Watch active 21-day speed modifiers in HQ → Economy.',
      },
      {
        id: 'NEWS-2',
        day: initialDay,
        hour: Math.floor(initialHour),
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
    // Aspects 5–11 defaults
    exchangeOrders: [],
    marketSaturation: (() => {
      const sat: Record<ResourceId, number> = {};
      for (const r of RESOURCE_LIST) {
        sat[r.id] = getRetailCurveForItem(r.id, r.basePrice, r.retailBaseDemandPerHr).defaultS;
      }
      return sat;
    })(),
    patents: {},
    achievements: { scientist: false, knowItAll: false },
    issuedBonds: [],
    purchasedBonds: [],
    missedInterestDays: 0,
    extraStaffSlots: 0,
    apprentices: [],
    cvHistory: [],
    lastPartnerContractPrice: {},
    nextOrderSeq: 1,
    nextBondSeq: 1,
    lastAccountingOverheadPaid: 0,
    lastRealTimestampMs: Date.now(),
    lockedInventoryKeys: {},
    companyBio: 'Emerging supply-chain corporation building from Level 1 toward industrial excellence.',
    companyTags: ['producer', 'agriculture'],
    companyLogoColor: '#2f7bb5',
    companyLogoIcon: '🏢',
    transactions: [],
    statementHistory: [],
    certificates: [],
    collectibles: [],
    auctions: [],
    govOrders: [],
    bondMarketListings: [],
    newspaperArchive: [
      {
        id: 'PAPER-1',
        issueNumber: 1,
        day: initialDay,
        title: `Company Times #1 — Day ${initialDay} Opening Edition`,
        summary: 'Real-time markets are live in a Normal economy phase. Watch Friday 15:00 UTC for the next phase shift roll.',
        highlights: [
          'Exchange buyer fees remain 0% with zero buyer transport units.',
          'High-abundance mining sites rotate daily in Building Auctions.',
          'Check the Encyclopedia Wiki for live recipe trees and Profit/Hr calculators.',
        ],
        phase: 'normal',
      },
    ],
    partnerMessages: [
      {
        id: 'MSG-SEED-1',
        partnerId: 'verdant',
        sender: 'partner',
        text: 'Welcome to the realm! Reach out anytime if you want to negotiate bulk crop or seed deliveries.',
        day: initialDay,
        hour: Math.floor(initialHour),
      },
    ],
    chatMessages: [
      {
        id: 'CHAT-SEED-1',
        channel: 'general',
        authorName: 'Verdant Agro',
        text: 'Morning everyone! Normal economy phase feels steady this week.',
        day: initialDay,
        hour: Math.floor(initialHour),
        isPlayer: false,
      },
      {
        id: 'CHAT-SEED-2',
        channel: 'trade',
        authorName: 'Solstice Grocers',
        text: 'Buying :apples: Q0+ and :bread: Q0+ via B2B contracts at 50% transport!',
        day: initialDay,
        hour: Math.floor(initialHour),
        isPlayer: false,
        itemTag: 'apples',
      },
      {
        id: 'CHAT-SEED-3',
        channel: 'help',
        authorName: 'Clearstream Utilities',
        text: 'Tip: Open Encyclopedia Wiki on any item to check "Used In" reverse-lookup recipes and live Profit/Hr.',
        day: initialDay,
        hour: Math.floor(initialHour),
        isPlayer: false,
      },
    ],
    totalRetailUnitsSold: 0,
    totalContractsCompleted: 0,
    totalRocketsLaunched: 0,
    maxAbundanceRolled: 0,
    nextTxSeq: 1,
    nextAuctionSeq: 1,
    nextMsgSeq: 4,
    nextNewspaperSeq: 2,
    aiCompanies: createDefaultAiCompanies(),
    aiSettings: createDefaultAiSettings(),
    aiContracts: [],
    aiPeerMessages: [],
    roster200Seed: Math.floor(Math.random() * 2_000_000_000) + 1,
    contractTemplates: [],
    pendingOfflineSummary: null,
    execCompetingOffer: null,
    settings: createDefaultGameSettings(),
    activeDisruption: null,
    nextDisruptionTotalHours: 48 + Math.floor(Math.random() * 48),
    standingOrders: [],
    timelineSnapshots: [],
    lastTimelineSnapshotHours: 0,
    priceAlerts: [],
    nextAlertSeq: 1,
    campusZoneLabels: [],
    repositionQueue: [],
    simBoostCashDay: initialDay,
    simBoostCashToday: 0,
    lastIceCreamDecayHours: 0,
    simcalcLastScenario: undefined,
    execTrainingTimestamps: {},
    extraAuctionSlotsUsed: 0,
    govOrderForfeitedDeposits: 0,
    retailXpAccumHours: 0,
    prodXpAccumHours: 0,
    rdXpAccumHours: 0,
    evaScore: 0,
  };
  generateBondMarketListings(initialState);
  generateDailyAuctions(initialState);
  generateGovOrders(initialState);
  const initBv = Math.round(getBuildingValue(initialState));
  const initInv = Math.round(getInventoryValue(initialState));
  const initCv = Math.round(initialState.cash + initBv + initInv);
  initialState.cvHistory = [
    { day: initialDay, value: initCv, cv: initCv, cash: initialState.cash, bv: initBv, inv: initInv },
  ];
  return initialState;
}

export function hydrateState(raw: unknown): GameState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<GameState>;
  if (r.schemaVersion !== 1 && r.schemaVersion !== 2 && r.schemaVersion !== 3 && r.schemaVersion !== 4 && r.schemaVersion !== 5) return base;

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
    Array.isArray(r.plots) && r.plots.length >= 12
      ? Array.from({ length: Math.max(MAX_BUILDING_PLOTS, r.plots.length) }, (_, idx) => {
          const p = r.plots?.[idx];
          if (!p) {
            return {
              index: idx,
              buildingType: null,
              customName: null,
              level: 0,
              hasRobots: false,
              abundance: null,
              construction: null,
              production: null,
              retail: null,
            };
          }
          return {
            ...p,
            index: idx,
            buildingType: p.buildingType && BUILDINGS[p.buildingType] ? p.buildingType : null,
            customName: p.customName ?? null,
            hasRobots: Boolean(p.hasRobots),
            abundance: typeof p.abundance === 'number' ? p.abundance : null,
            construction: p.construction ?? null,
            inAuction: Boolean(p.inAuction),
          };
        })
      : base.plots;

  const selectedMarketItem =
    r.selectedMarketItem && RESOURCES[r.selectedMarketItem] ? r.selectedMarketItem : base.selectedMarketItem;

  const realm: RealmId = r.realm === 1 ? 1 : 0;

  const lockedKeys =
    r.lockedInventoryKeys && typeof r.lockedInventoryKeys === 'object'
      ? { ...r.lockedInventoryKeys }
      : {};
  const syncedInv = validInv.map((l) => {
    const k = `${l.itemId}:${l.quality}`;
    const isLocked = typeof l.isLocked === 'boolean' ? l.isLocked : Boolean(lockedKeys[k]);
    if (isLocked) lockedKeys[k] = true;
    return {
      ...l,
      isBlocked: Boolean(l.isBlocked),
      isLocked,
      displayOnProfile: Boolean(l.displayOnProfile),
    };
  });

  const hydrated: GameState = {
    ...base,
    ...r,
    schemaVersion: 3,
    screen: 'title',
    companyName: typeof r.companyName === 'string' && r.companyName.trim() ? r.companyName.trim() : base.companyName,
    realm,
    theme: r.theme === 'dark' ? 'dark' : r.theme === 'light' ? 'light' : base.theme,
    economyPhase: r.economyPhase === 'recession' || r.economyPhase === 'boom' ? r.economyPhase : 'normal',
    activeSeason: r.activeSeason ?? getSeasonForDay(r.day ?? 1),
    activeModifiers: Array.isArray(r.activeModifiers) && r.activeModifiers.length > 0 ? r.activeModifiers : getModifiersForRealm(realm, r.day ?? 1),
    cash: Number.isFinite(r.cash) ? (r.cash as number) : base.cash,
    simBoosts: Number.isFinite(r.simBoosts) ? (r.simBoosts as number) : base.simBoosts,
    devMode: Boolean(r.devMode),
    playerLevel: Number.isFinite(r.playerLevel) ? Math.max(1, Math.min(60, r.playerLevel as number)) : base.playerLevel,
    playerXp: Number.isFinite(r.playerXp) ? Math.max(0, r.playerXp as number) : base.playerXp,
    unlockedSlots: Number.isFinite(r.unlockedSlots)
      ? Math.max(4, Math.min(MAX_BUILDING_PLOTS, r.unlockedSlots as number))
      : base.unlockedSlots,
    day: Number.isFinite(r.day) ? Math.max(1, r.day as number) : base.day,
    hour: Number.isFinite(r.hour) ? (r.hour as number) : base.hour,
    totalHours: Number.isFinite(r.totalHours) ? (r.totalHours as number) : base.totalHours,
    accounting: r.accounting ? { ...emptyLedger(), ...r.accounting } : emptyLedger(),
    accountingYesterday: r.accountingYesterday ? { ...emptyLedger(), ...r.accountingYesterday } : emptyLedger(),
    plots: validPlots,
    inventory: syncedInv,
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
    exchangeOrders: Array.isArray(r.exchangeOrders) ? r.exchangeOrders : [],
    marketSaturation: r.marketSaturation ? { ...base.marketSaturation, ...r.marketSaturation } : base.marketSaturation,
    patents: r.patents && typeof r.patents === 'object' ? { ...r.patents } : {},
    achievements: r.achievements ? { ...base.achievements, ...r.achievements } : base.achievements,
    issuedBonds: Array.isArray(r.issuedBonds) ? r.issuedBonds : [],
    purchasedBonds: Array.isArray(r.purchasedBonds) ? r.purchasedBonds : [],
    missedInterestDays: Number.isFinite(r.missedInterestDays) ? (r.missedInterestDays as number) : 0,
    extraStaffSlots: Number.isFinite(r.extraStaffSlots) ? (r.extraStaffSlots as number) : 0,
    apprentices: Array.isArray(r.apprentices) ? r.apprentices : [],
    cvHistory: Array.isArray(r.cvHistory) && r.cvHistory.length > 0 ? r.cvHistory : base.cvHistory,
    lastPartnerContractPrice:
      r.lastPartnerContractPrice && typeof r.lastPartnerContractPrice === 'object'
        ? { ...r.lastPartnerContractPrice }
        : {},
    nextOrderSeq: Number.isFinite(r.nextOrderSeq) ? (r.nextOrderSeq as number) : 1,
    nextBondSeq: Number.isFinite(r.nextBondSeq) ? (r.nextBondSeq as number) : 1,
    lastAccountingOverheadPaid: Number.isFinite(r.lastAccountingOverheadPaid)
      ? (r.lastAccountingOverheadPaid as number)
      : 0,
    speed: 1,
    lastRealTimestampMs: Number.isFinite(r.lastRealTimestampMs)
      ? (r.lastRealTimestampMs as number)
      : Date.now(),
    lockedInventoryKeys: lockedKeys,
    companyBio: typeof r.companyBio === 'string' ? r.companyBio : base.companyBio,
    companyTags: Array.isArray(r.companyTags) ? r.companyTags.slice(0, 5) : base.companyTags,
    companyLogoColor: typeof r.companyLogoColor === 'string' ? r.companyLogoColor : base.companyLogoColor,
    companyLogoIcon: typeof r.companyLogoIcon === 'string' ? r.companyLogoIcon : base.companyLogoIcon,
    transactions: Array.isArray(r.transactions) ? r.transactions.slice(0, 250) : [],
    statementHistory: Array.isArray(r.statementHistory) ? r.statementHistory.slice(-30) : [],
    certificates: Array.isArray(r.certificates) ? r.certificates : [],
    collectibles: Array.isArray(r.collectibles) ? r.collectibles : [],
    auctions: Array.isArray(r.auctions) && r.auctions.length > 0 ? r.auctions : base.auctions,
    govOrders: Array.isArray(r.govOrders) && r.govOrders.length > 0 ? r.govOrders : base.govOrders,
    bondMarketListings:
      Array.isArray(r.bondMarketListings) && r.bondMarketListings.length > 0
        ? r.bondMarketListings
        : base.bondMarketListings,
    newspaperArchive:
      Array.isArray(r.newspaperArchive) && r.newspaperArchive.length > 0
        ? r.newspaperArchive
        : base.newspaperArchive,
    partnerMessages: Array.isArray(r.partnerMessages) ? r.partnerMessages : base.partnerMessages,
    chatMessages: Array.isArray(r.chatMessages) && r.chatMessages.length > 0 ? r.chatMessages : base.chatMessages,
    totalRetailUnitsSold: Number.isFinite(r.totalRetailUnitsSold) ? (r.totalRetailUnitsSold as number) : 0,
    totalContractsCompleted: Number.isFinite(r.totalContractsCompleted) ? (r.totalContractsCompleted as number) : 0,
    totalRocketsLaunched: Number.isFinite(r.totalRocketsLaunched) ? (r.totalRocketsLaunched as number) : 0,
    maxAbundanceRolled: Number.isFinite(r.maxAbundanceRolled) ? (r.maxAbundanceRolled as number) : 0,
    nextTxSeq: Number.isFinite(r.nextTxSeq) ? (r.nextTxSeq as number) : 1,
    nextAuctionSeq: Number.isFinite(r.nextAuctionSeq) ? (r.nextAuctionSeq as number) : base.nextAuctionSeq,
    nextMsgSeq: Number.isFinite(r.nextMsgSeq) ? (r.nextMsgSeq as number) : base.nextMsgSeq,
    nextNewspaperSeq: Number.isFinite(r.nextNewspaperSeq) ? (r.nextNewspaperSeq as number) : base.nextNewspaperSeq,
    aiCompanies: hydrateAiCompanies(r.aiCompanies),
    aiSettings: hydrateAiSettings(r.aiSettings),
    aiContracts: Array.isArray(r.aiContracts)
      ? r.aiContracts.filter((c) => c && RESOURCES[c.itemId]).slice(0, 60)
      : [],
    aiPeerMessages: Array.isArray(r.aiPeerMessages) ? r.aiPeerMessages.slice(-120) : [],
    roster200Seed:
      typeof r.roster200Seed === 'number' && Number.isFinite(r.roster200Seed) && r.roster200Seed > 0
        ? Math.floor(r.roster200Seed)
        : 20261231,
    roster200Overrides: (() => {
      if (!r.roster200Overrides || typeof r.roster200Overrides !== 'object') return undefined;
      const clean: Record<string, { trust?: number; lastSpokeMs?: number }> = {};
      for (const [k, v] of Object.entries(r.roster200Overrides as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const ov = v as Record<string, unknown>;
        const entry: { trust?: number; lastSpokeMs?: number } = {};
        if (typeof ov.trust === 'number' && Number.isFinite(ov.trust)) entry.trust = Math.max(-100, Math.min(100, Math.round(ov.trust)));
        if (typeof ov.lastSpokeMs === 'number' && Number.isFinite(ov.lastSpokeMs)) entry.lastSpokeMs = ov.lastSpokeMs;
        if (entry.trust !== undefined || entry.lastSpokeMs !== undefined) clean[k] = entry;
      }
      return Object.keys(clean).length > 0 ? clean : undefined;
    })(),
    contractTemplates: Array.isArray(r.contractTemplates) ? r.contractTemplates : [],
    pendingOfflineSummary: r.pendingOfflineSummary && typeof r.pendingOfflineSummary === 'object' ? (r.pendingOfflineSummary as OfflineSummary) : null,
    execCompetingOffer: r.execCompetingOffer && typeof r.execCompetingOffer === 'object' ? (r.execCompetingOffer as GameState['execCompetingOffer']) : null,
    settings: (() => {
      const def = createDefaultGameSettings();
      const rawSet = r.settings as Partial<GameSettings> | undefined;
      if (!rawSet || typeof rawSet !== 'object') return def;
      return {
        gfx: { ...def.gfx, ...(rawSet.gfx ?? {}) },
        map: { ...def.map, ...(rawSet.map ?? {}) },
        gameplay: { ...def.gameplay, ...(rawSet.gameplay ?? {}) },
        timeline: { ...def.timeline, ...(rawSet.timeline ?? {}) },
        qol: { ...def.qol, ...(rawSet.qol ?? {}) },
        sim: { ...def.sim, ...(rawSet.sim ?? {}) },
        simcalc: { ...(def.simcalc ?? { defaultPriceSource: 'live', includeAoDefault: true, autoSaveLastScenario: true }), ...(rawSet.simcalc ?? {}) },
      };
    })(),
    activeDisruption: r.activeDisruption && typeof r.activeDisruption === 'object' ? (r.activeDisruption as ActiveDisruptionEvent) : null,
    nextDisruptionTotalHours: Number.isFinite(r.nextDisruptionTotalHours) ? (r.nextDisruptionTotalHours as number) : 48,
    standingOrders: Array.isArray(r.standingOrders) ? r.standingOrders : [],
    timelineSnapshots: Array.isArray(r.timelineSnapshots) ? r.timelineSnapshots.slice(-180) : [],
    lastTimelineSnapshotHours: Number.isFinite(r.lastTimelineSnapshotHours) ? (r.lastTimelineSnapshotHours as number) : 0,
    priceAlerts: Array.isArray(r.priceAlerts) ? r.priceAlerts : [],
    nextAlertSeq: Number.isFinite(r.nextAlertSeq) ? (r.nextAlertSeq as number) : 1,
    campusZoneLabels: Array.isArray(r.campusZoneLabels) ? r.campusZoneLabels : [],
    repositionQueue: Array.isArray(r.repositionQueue) ? r.repositionQueue.slice(0, REPOSITION_QUEUE_MAX) : [],
    simBoostCashDay: Number.isFinite(r.simBoostCashDay) ? (r.simBoostCashDay as number) : (r.day ?? 1),
    simBoostCashToday: Number.isFinite(r.simBoostCashToday) ? (r.simBoostCashToday as number) : 0,
    lastIceCreamDecayHours: Number.isFinite(r.lastIceCreamDecayHours) ? (r.lastIceCreamDecayHours as number) : (r.totalHours ?? 0),
    simcalcLastScenario: r.simcalcLastScenario && typeof r.simcalcLastScenario === 'object' ? r.simcalcLastScenario : undefined,
    execTrainingTimestamps: r.execTrainingTimestamps && typeof r.execTrainingTimestamps === 'object' ? { ...r.execTrainingTimestamps } : {},
    extraAuctionSlotsUsed: Number.isFinite(r.extraAuctionSlotsUsed) ? (r.extraAuctionSlotsUsed as number) : 0,
    govOrderForfeitedDeposits: Number.isFinite(r.govOrderForfeitedDeposits) ? (r.govOrderForfeitedDeposits as number) : 0,
    retailXpAccumHours: Number.isFinite(r.retailXpAccumHours) ? (r.retailXpAccumHours as number) : 0,
    prodXpAccumHours: Number.isFinite(r.prodXpAccumHours) ? (r.prodXpAccumHours as number) : 0,
    rdXpAccumHours: Number.isFinite(r.rdXpAccumHours) ? (r.rdXpAccumHours as number) : 0,
    evaScore: Number.isFinite(r.evaScore) ? (r.evaScore as number) : 0,
  };
  if (hydrated.bondMarketListings.length === 0) generateBondMarketListings(hydrated);
  if (hydrated.auctions.length === 0) generateDailyAuctions(hydrated);
  if (hydrated.govOrders.length === 0) generateGovOrders(hydrated);

  // Strip any legacy quality tiers from no-quality items (e.g. transport)
  const cleanLockedKeys: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(hydrated.lockedInventoryKeys ?? {})) {
    const [itemPart, qPart] = k.split(':');
    const cleanQ = sanitizeItemQuality(itemPart, Number(qPart ?? 0));
    if (v) cleanLockedKeys[`${itemPart}:${cleanQ}`] = true;
  }
  hydrated.lockedInventoryKeys = cleanLockedKeys;

  const mergedInvMap = new Map<string, InventoryLot>();
  for (const lot of hydrated.inventory) {
    const cleanQ = sanitizeItemQuality(lot.itemId, lot.quality);
    const key = `${lot.itemId}:${cleanQ}`;
    const existing = mergedInvMap.get(key);
    if (!existing) {
      mergedInvMap.set(key, {
        ...lot,
        quality: cleanQ,
        isLocked: Boolean(lot.isLocked || cleanLockedKeys[key]),
      });
    } else {
      const totalQty = round2(existing.qty + lot.qty);
      existing.avgCost = totalQty > 0 ? round2((existing.avgCost * existing.qty + lot.avgCost * lot.qty) / totalQty) : existing.avgCost;
      existing.qty = totalQty;
      existing.isLocked = Boolean(existing.isLocked || lot.isLocked || cleanLockedKeys[key]);
      existing.isBlocked = Boolean(existing.isBlocked && lot.isBlocked);
      existing.displayOnProfile = Boolean(existing.displayOnProfile || lot.displayOnProfile);
    }
  }
  hydrated.inventory = Array.from(mergedInvMap.values()).sort(
    (a, b) => a.itemId.localeCompare(b.itemId) || a.quality - b.quality
  );

  for (const r of RESOURCE_LIST) {
    if (itemSupportsQuality(r.id)) continue;
    hydrated.qualityUnlocks[r.id] = 0;
    delete hydrated.patents[r.id];
    const mEntry = hydrated.market[r.id];
    if (mEntry?.ordersByQuality) {
      const q0Book = mEntry.ordersByQuality[0];
      mEntry.ordersByQuality = q0Book ? { 0: q0Book } : undefined;
    }
  }
  if (hydrated.activeResearch && !itemSupportsQuality(hydrated.activeResearch.itemId)) {
    hydrated.activeResearch = null;
  }
  if (!itemSupportsQuality(hydrated.selectedMarketItem)) {
    hydrated.selectedMarketQuality = 0;
  } else {
    hydrated.selectedMarketQuality = sanitizeItemQuality(hydrated.selectedMarketItem, hydrated.selectedMarketQuality);
  }
  for (const p of hydrated.plots) {
    if (p.production && !itemSupportsQuality(p.production.outputId)) p.production.quality = 0;
    if (Array.isArray(p.productionQueue)) {
      for (const qOrd of p.productionQueue) {
        if (!itemSupportsQuality(qOrd.outputId)) qOrd.quality = 0;
      }
    }
  }
  for (const o of hydrated.exchangeOrders) o.quality = sanitizeItemQuality(o.itemId, o.quality);
  for (const c of hydrated.contracts) c.quality = sanitizeItemQuality(c.itemId, c.quality);
  for (const c of hydrated.contractHistory) c.quality = sanitizeItemQuality(c.itemId, c.quality);
  for (const so of hydrated.standingOrders ?? []) so.quality = sanitizeItemQuality(so.itemId, so.quality);
  for (const tpl of hydrated.contractTemplates ?? []) tpl.quality = sanitizeItemQuality(tpl.itemId, tpl.quality);

  return hydrated;
}

// ---------- Aspect 2: Economy Phase & Temporary Modifiers ----------

export function getEconomyPhaseMult(
  s: GameState,
  kind: 'prod' | 'retail' | 'retailPrice',
  itemId?: ResourceId
): number {
  const meta = ECONOMY_PHASE_META[s.economyPhase];
  if (kind === 'prod') {
    if (!itemId) return meta.prodMult;
    const it = RESOURCES[itemId];
    const isLaborIntensive = it?.category === 'raw' || it?.category === 'agriculture';
    if (s.economyPhase === 'recession') return isLaborIntensive ? 1.083 : 1.025;
    if (s.economyPhase === 'boom') return isLaborIntensive ? 0.928 : 0.975;
    return 1.0;
  }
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
  const remaining = s.activeModifiers.filter((m) => s.day < m.untilDay);
  if ((s.day - 1) % TAG_EXPIRY_DAYS === 0 || remaining.length < 9) {
    const needed = Math.min(PRODUCTION_SPEED_MODIFIER_RESOURCES, 9 - remaining.length);
    if (needed > 0) {
      const used = new Set(remaining.map((m) => m.itemId));
      const pool = RESOURCE_LIST.filter((r) => !used.has(r.id) && r.category !== 'research');
      for (let i = 0; i < needed && pool.length > 0; i++) {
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
      }
      s.activeModifiers = remaining;
      addNews(s, 'EVENT', 'New 21-Day Production Modifiers Wave', 'Global supply shifts updated active temporary production speed modifiers for 3 key industries.');
      return;
    }
  }
  s.activeModifiers = remaining;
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
  inflationCost: number; // CMP-014: marketCostUsd - (l1Ref * mult)
  scrapValueLoss: number; // CMP-014: L3+ non-recoverable (mult - 1) * l1Ref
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
  // CMP-089: New-player speedup (2x faster construction when playerLevel <= 5)
  const speedupMult = s.playerLevel <= NEW_PLAYER_SPEEDUP_MAX_LEVEL ? NEW_PLAYER_SPEEDUP_MULT : 1.0;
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
    const estCost = round2(missing * unitPrice);
    missingCostUsd += estCost;
    missingItems.push({ itemId: k, name: RESOURCES[k]?.name ?? k, need, have, missing, estCost });
  }
  const targetRef = l1Ref * mult;
  const inflationCost = round2(marketCostUsd - targetRef);
  const scrapValueLoss = targetLevel <= 2 ? 0 : Math.max(0, round2((mult - 1) * l1Ref));
  const refDeltaUsd = inflationCost;
  const incomeStatementLoss = targetLevel <= 2 ? 0 : Math.max(0, round2(marketCostUsd - l1Ref));
  const salaryMod = def?.salaryModifier ?? ((def?.wagePerHr ?? 0) / AVERAGE_SALARY);
  const hourlyWage = round2(AVERAGE_SALARY * salaryMod * targetLevel);

  const rawBuildHrs = (l1BuildHrs * mult) / speedupMult;
  const buildDurationHours = Math.max(0.5, round2(rawBuildHrs));

  return {
    costUnits,
    upgradeMultiplier: mult,
    targetLevel,
    buildDurationHours,
    materials,
    l1ReferenceValueUsd: l1Ref,
    targetReferenceValueUsd: targetRef,
    marketCostUsd: round2(marketCostUsd),
    missingCostUsd: round2(missingCostUsd),
    missingItems,
    refDeltaUsd,
    inflationCost,
    scrapValueLoss,
    incomeStatementLoss,
    hourlyWage,
  };
}

// ---------- Aspect 4: Administration Overhead (AO), Wages, & Speed ----------

export function getTotalBuildingLevels(s: GameState): number {
  let sum = 0;
  for (const p of s.plots) {
    if (p.buildingType && !p.inAuction) sum += p.level;
  }
  // D-11: Reposition queue buildings count toward AO while queued
  if (Array.isArray(s.repositionQueue)) {
    for (const q of s.repositionQueue) {
      if (q.buildingType && q.level > 0) sum += q.level;
    }
  }
  return Math.max(1, sum);
}

export function getBaseAoPct(s: GameState): number {
  return round2(((getTotalBuildingLevels(s) - 1) / 170) * 100);
}

// ---------- Aspect 9: Diminishing Returns & Cross-Slot Effective Executive Skills ----------

function applyDiminishingReturns(raw: number): number {
  if (raw <= 60) return round2(raw);
  if (raw <= 80) return round2(60 + (raw - 60) * 0.5);
  return round2(70 + (raw - 80) * 0.25);
}

export function getAcademyApprenticeSlots(s: GameState): number {
  let levels = 0;
  for (const p of s.plots) {
    if (p.buildingType === 'academy') levels += p.level;
  }
  return Math.min(4, Math.floor(levels / 5));
}

export function getEffectiveExecSkill(s: GameState, targetRole: ExecutiveRole): number {
  const skillKey: keyof ExecutiveSkills =
    targetRole === 'COO'
      ? 'management'
      : targetRole === 'CFO'
        ? 'accounting'
        : targetRole === 'CMO'
          ? 'communication'
          : 'science';
  const execBoost = 1 + getAcademyExecBonus(s);
  let raw = 0;
  for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
    const ex = s.executives[role];
    if (!ex || ex.onStrike) continue;
    const sk = ex.skills ?? defaultExecSkills(role, ex.skill);
    const val = sk[skillKey];
    const mult = role === targetRole ? 1.0 : 0.25; // primary 100%, other 3 slots 25%
    raw += val * mult * execBoost;
  }
  // Academy apprentices contribute 50% of their matching skill only
  for (const app of s.apprentices) {
    if (app.apprenticeRole === targetRole && !app.onStrike) {
      const sk = app.skills ?? defaultExecSkills(targetRole, app.skill);
      raw += sk[skillKey] * 0.5;
    }
  }
  return applyDiminishingReturns(raw);
}

export function getEffectiveManagementSkill(s: GameState): number {
  return getEffectiveExecSkill(s, 'COO');
}

export function getEffectiveAccountingSkill(s: GameState): number {
  return getEffectiveExecSkill(s, 'CFO');
}

export function getEffectiveCommunicationSkill(s: GameState): number {
  return getEffectiveExecSkill(s, 'CMO');
}

export function getEffectiveScienceSkill(s: GameState): number {
  return getEffectiveExecSkill(s, 'CTO');
}

export function getEffectiveAoPct(s: GameState): number {
  const base = getBaseAoPct(s);
  const skill = getEffectiveManagementSkill(s);
  return Math.max(0, round2(base * (1 - skill / 100)));
}

export function getEffectiveHourlyWage(s: GameState, plot: PlotState): number {
  if (!plot.buildingType) return 0;
  const def = BUILDINGS[plot.buildingType];
  if (!def) return 0;
  const salaryMod = def.salaryModifier ?? ((def.wagePerHr ?? 0) / AVERAGE_SALARY);
  // Restaurants received +18% wages in Phase 1 Dec 2026
  const restaurantAdj = plot.buildingType === 'restaurant' ? 1.18 : 1.0;
  const baseHourly = AVERAGE_SALARY * salaryMod * restaurantAdj;
  const aoPct = getEffectiveAoPct(s);
  const robotMult = plot.hasRobots ? 0.97 : 1.0;
  return round2(baseHourly * plot.level * (1 + aoPct / 100) * robotMult);
}

export function getRequiredRobotsCount(buildingType: BuildingType, level: number): number {
  const def = BUILDINGS[buildingType];
  if (!def?.eligibleForRobots) return 0;
  return Math.max(1, Math.round(def.robotsPerLevel ?? 1)) * Math.max(1, Math.floor(level));
}

export function getMinRobotQuality(level: number): number {
  return Math.floor(Math.max(1, Math.floor(level)) / 4);
}

export function getRobotInstallDurationMs(buildingType: BuildingType, level: number): number {
  const def = BUILDINGS[buildingType];
  const l1BuildHrs = Math.max(0.5, def?.buildTimeHrs ?? 2);
  const targetLevel = Math.max(1, Math.floor(level)) + 1;
  const mult = targetLevel <= 2 ? 1 : targetLevel - 1;
  const rawHrs = l1BuildHrs * mult;
  return Math.round(rawHrs * 3_600_000);
}

export function getInstalledRobotsRefundOnRemove(plot: PlotState): number {
  return Math.floor(Math.max(0, plot.robotsCount ?? 0) * 0.5);
}

export function getRobotInstallRemainingMs(s: GameState, plot: PlotState): number {
  if (!plot.robotInstall) return 0;
  return Math.max(0, plot.robotInstall.endsAt - s.totalHours * 3_600_000);
}

export function getRobotInstallCost(plot: PlotState): number {
  if (!plot.buildingType) return Math.round(BASE_ROBOT_COST * Math.max(1, plot.level));
  const qty = getRequiredRobotsCount(plot.buildingType, plot.level);
  const unitPrice = RESOURCES.robots?.basePrice ?? BASE_ROBOT_COST;
  return Math.round(qty * unitPrice);
}

// ---------- Campus Facility Bonuses (Recreation, Bank, Academy) ----------

export function getRecreationSpeedBonus(s: GameState): number {
  let bonus = 0;
  const seen = new Set<string>();
  for (const p of s.plots) {
    if (!p.buildingType || p.inAuction) continue;
    if (!RECREATION_BUILDINGS.has(p.buildingType)) continue;
    if (seen.has(p.buildingType)) continue; // max 1 per rec type
    if (p.recreation?.active === false) continue; // D-17: require active 40 SB weekly upkeep
    const def = BUILDINGS[p.buildingType];
    if (def?.speedBonusPerLevel) {
      seen.add(p.buildingType);
      bonus += def.speedBonusPerLevel * Math.min(RECREATION_MAX_LEVEL, p.level);
    }
  }
  return Math.min(RECREATION_MAX_BONUS, bonus);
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

export function getBankAccountingLift(s: GameState): number {
  // CMP-023: Bank L1-40 adds +$50k * skill/lvl to AO threshold; L41-50 adds +$25k * skill/lvl
  const skill = getEffectiveAccountingSkill(s);
  if (skill <= 0) return 0;
  let lift = 0;
  for (const p of s.plots) {
    if (p.buildingType !== 'bank' || p.level <= 0) continue;
    const lvl = Math.min(50, p.level);
    const basePart = Math.min(40, lvl) * 50_000 * skill;
    const highPart = Math.max(0, lvl - 40) * 25_000 * skill;
    lift += basePart + highPart;
  }
  return Math.round(lift);
}

export function getBankUpkeepReduction(_s: GameState): number {
  // CMP-023: Bank no longer reduces upkeep or Exchange fees; it amplifies CFO accounting overhead lift.
  return 0;
}

// ---------- Executive & Campus Multipliers ----------

export function getProductionSpeedMult(s: GameState): number {
  // CMP-020: COO reduces AO/wages only, NOT production speed directly.
  const econMult = getEconomyPhaseMult(s, 'prod');
  const dis = getDisruptionModifiers(s);
  return (1 + getRecreationSpeedBonus(s) + getLevelUpProdSpeedBonus(s)) * econMult * dis.prodSpeedMult;
}

export function getEffectiveProductionSpeed(s: GameState, plot: PlotState, itemId: ResourceId): number {
  const def = plot.buildingType ? BUILDINGS[plot.buildingType] : undefined;
  const isLab = def?.category === 'Research';
  let baseMult = isLab
    ? getProductionSpeedMult(s) * (1 + getEffectiveScienceSkill(s) * 0.02)
    : getProductionSpeedMult(s);
  if (plot.buildingType === 'forest_nursery') {
    const plantQ = s.qualityUnlocks.tree ?? 0;
    baseMult *= 1 + plantQ * 0.04;
  }
  const modPct = getItemSpeedModifierPct(s, itemId);
  const modMult = Math.min(
    MAX_WEATHER_SPEED_MULTIPLIER,
    Math.max(MIN_WEATHER_SPEED_MULTIPLIER, 1 + modPct / 100)
  );
  const abundanceMult = def?.hasAbundance ? Math.max(0.1, plot.abundance ?? 0.6) : 1.0;
  return baseMult * modMult * abundanceMult;
}

export function getMarketFeeRate(_s: GameState): number {
  // D-05: Exchange seller fee is flat 4%, unaffected by CFO or Bank.
  return EXCHANGE_MARKET_FEE_RATE;
}

export function getUpkeepMult(_s: GameState): number {
  // D-06: CFO governs Accounting Overhead exemption only, not building upkeep.
  return 1.0;
}

export function getRetailSpeedBonusFraction(s: GameState): number {
  // CMO communication skill + permanent level-up sales speed bonus
  return (
    getEffectiveCommunicationSkill(s) * EXEC_COMMUNICATION_RETAIL_SPEED_PER_POINT +
    getLevelUpSalesSpeedBonus(s)
  );
}

export function getRetailSpeedMult(s: GameState): number {
  const dis = getDisruptionModifiers(s);
  return (1 + getRetailSpeedBonusFraction(s)) * getEconomyPhaseMult(s, 'retail') * dis.retailSpeedMult;
}

export function getRetailMarginBonus(s: GameState): number {
  // D-07: CMO boosts retail speed & restaurant rating only, not direct retail margin.
  return getEconomyPhaseMult(s, 'retailPrice');
}

export function getPatentProbability(s: GameState): number {
  // Base 6.25% + CTO Science skill bonus
  return BASE_PATENT_PROBABILITY + getEffectiveScienceSkill(s) * EXEC_SCIENCE_PATENT_PROB_PER_POINT;
}

export function getRdSpeedMult(s: GameState): number {
  return 1 + getEffectiveScienceSkill(s) * 0.02;
}

export function getRdCostMult(_s: GameState): number {
  // D-08: CTO boosts lab speed & patent conversion rate, not direct R&D cash discounts.
  return 1.0;
}

export function getEffectiveSeasonalLevel(s: GameState, plot: PlotState): number {
  if (plot.seasonalLockedLevel && plot.seasonalLockedLevel >= 1) return plot.seasonalLockedLevel;
  if (s.playerLevel >= 2 && s.playerLevel <= 4) return 1;
  return Math.max(1, Math.floor(s.playerLevel / 5));
}

// ---------- Aspect 10: Accounting Overhead, Credit Rating, Bonds & Valuation ----------

export function getBondsPurchasedTotal(s: GameState): number {
  return s.purchasedBonds.reduce((acc, b) => acc + b.principal, 0);
}

export function getBondsSoldTotal(s: GameState): number {
  return s.issuedBonds.reduce((acc, b) => acc + b.principal, 0);
}

export function getExchangeBuyOrderEscrowTotal(s: GameState): number {
  let escrow = 0;
  for (const ord of s.exchangeOrders) {
    if (ord.type === 'BUY' && ord.status === 'OPEN') {
      escrow += Math.max(0, ord.quantity * ord.unitPrice);
    }
  }
  return round2(escrow);
}

export function getAccountingOverheadBreakdown(s: GameState): {
  base: number;
  cfoLift: number;
  bankLift: number;
  totalLift: number;
  buyEscrow: number;
  dailyFee: number;
} {
  const cfoLift = getEffectiveAccountingSkill(s) * EXEC_ACCOUNTING_TAX_THRESHOLD_PER_POINT;
  const bankLift = getBankAccountingLift(s);
  const totalLift = cfoLift + bankLift;
  const buyEscrow = getExchangeBuyOrderEscrowTotal(s);
  // D-53: include Exchange buy-order escrow cash in AO base
  const rawBase = getBondsPurchasedTotal(s) - getBondsSoldTotal(s) + s.cash + buyEscrow - totalLift;
  const base = Math.max(0, rawBase);
  let fee = 0;
  for (const tier of ACCOUNTING_OVERHEAD_TIERS) {
    if (base <= tier.min) continue;
    const upper = tier.max === null ? base : Math.min(base, tier.max);
    fee += (upper - tier.min) * tier.rate;
  }
  // D-54: return cfoLift and bankLift separately with explicit totalLift
  return {
    base: Math.round(base),
    cfoLift: Math.round(cfoLift),
    bankLift: Math.round(bankLift),
    totalLift: Math.round(totalLift),
    buyEscrow: Math.round(buyEscrow),
    dailyFee: Math.ceil(fee),
  };
}

export function getPatentCompanyValue(s: GameState): number {
  let cv = 0;
  for (const [itemId, count] of Object.entries(s.patents)) {
    if (count <= 0) continue;
    const cat = RESOURCES[itemId]?.category ?? 'materials';
    const rType = getResearchTypeForItem(cat);
    cv += count * (RESEARCH_TYPE_CV[rType] ?? 1800);
  }
  return Math.round(cv);
}

export function getCreditRating(s: GameState): {
  rating: CreditRating;
  fairRatePct: number;
  recoveryPct: number;
} {
  const bv = Math.max(1, getBuildingValue(s));
  const debtRatio = getBondsSoldTotal(s) / bv;
  let idx = Math.floor(debtRatio * 10);
  if (s.missedInterestDays > 0) idx += s.missedInterestDays * 4;
  if (s.cash < 5000) idx += 2;
  // D-36: soften or penalize index slightly using recent net profit trend
  const recentProfit = s.dailyRevenue - s.dailyExpenses;
  if (recentProfit > 5000) idx -= 1;
  else if (recentProfit < -10000) idx += 1;
  idx = Math.max(0, Math.min(CREDIT_RATINGS.length - 1, idx));
  const entry = CREDIT_RATINGS[idx];
  return {
    rating: entry.rating as CreditRating,
    fairRatePct: entry.fairRatePct,
    recoveryPct: entry.recoveryPct,
  };
}

// ---------- Valuation ----------

export function getQualityOrderBook(s: GameState, itemId: ResourceId, quality = 0): QualityOrderBook {
  const q = sanitizeItemQuality(itemId, quality);
  const entry = s.market[itemId];
  const basePrice = entry ? entry.price : RESOURCES[itemId]?.basePrice ?? 1;
  const qCurve = q === 0 ? 1 : 1 + Math.log1p(q * 0.45) * 0.22 + q * 0.03;
  const derivedPrice = round2(basePrice * qCurve);
  if (!entry) {
    return { bids: [], asks: [], lastPrice: derivedPrice };
  }
  if (!entry.ordersByQuality) entry.ordersByQuality = {};
  if (!entry.ordersByQuality[q]) {
    if (q === 0) {
      entry.ordersByQuality[0] = {
        bids: entry.bids.map((b) => ({ ...b, quality: 0 })),
        asks: entry.asks.map((a) => ({ ...a, quality: 0 })),
        lastPrice: entry.price,
      };
    } else {
      const baseDepth = Math.max(6, Math.round(500 / Math.sqrt(Math.max(0.25, RESOURCES[itemId]?.basePrice ?? 1)) / (1 + q * 0.35)));
      const book = buildOrderBook(derivedPrice, baseDepth);
      entry.ordersByQuality[q] = {
        bids: book.bids.map((b) => ({ ...b, quality: q })),
        asks: book.asks.map((a) => ({ ...a, quality: q })),
        lastPrice: derivedPrice,
      };
    }
  }
  return entry.ordersByQuality[q];
}

export function getUnifiedOrderBook(
  s: GameState,
  itemId: ResourceId,
  minQuality = 0,
  options?: { readOnly?: boolean }
): QualityOrderBook & { waitingDemand: LivePendingDemandEntry[] } {
  const minQ = sanitizeItemQuality(itemId, minQuality);
  const maxQ = itemSupportsQuality(itemId) ? 12 : 0;
  const spotPrice = getSpotPrice(s, itemId, minQ);

  if (hasLiveExchangeState(s) && isTradeableOnExchange(itemId)) {
    const snap = getUnifiedLiveOrderBookWithPlayer(s, itemId, minQ, { readOnly: options?.readOnly ?? true });
    const asks = snap.asks.map((o) => liveOrderToBookLevel(s, o)).sort(compareBookAsksOldestFirst);
    const bids = snap.bids.map((o) => liveOrderToBookLevel(s, o)).sort(compareBookBidsOldestFirst);
    return {
      lastPrice: spotPrice,
      bids,
      asks,
      waitingDemand: snap.waitingDemand,
    };
  }

  const entry = s.market[itemId];
  if (!entry) {
    return { lastPrice: spotPrice, bids: [], asks: [], waitingDemand: [] };
  }
  const hasAnyQBook = Boolean(entry.ordersByQuality && Object.keys(entry.ordersByQuality).length > 0);
  const asks: OrderBookLevel[] = [];
  const bids: OrderBookLevel[] = [];
  for (let q = minQ; q <= maxQ; q++) {
    const qb =
      entry.ordersByQuality?.[q] ??
      (q === 0 && !hasAnyQBook ? getQualityOrderBook(s, itemId, 0) : undefined);
    if (!qb) continue;
    for (const a of qb.asks) {
      if (a.qty > 0) asks.push({ ...a, quality: a.quality ?? q });
    }
    for (const b of qb.bids) {
      if (b.qty > 0) bids.push({ ...b, quality: b.quality ?? q });
    }
  }
  if (!hasAnyQBook && minQ === 0 && asks.length === 0 && bids.length === 0) {
    for (const a of entry.asks) {
      if (a.qty > 0) asks.push({ ...a, quality: a.quality ?? 0 });
    }
    for (const b of entry.bids) {
      if (b.qty > 0) bids.push({ ...b, quality: b.quality ?? 0 });
    }
  }
  asks.sort(compareBookAsksOldestFirst);
  bids.sort(compareBookBidsOldestFirst);
  return {
    lastPrice: spotPrice,
    bids,
    asks,
    waitingDemand: [],
  };
}

export function getSpotPrice(s: GameState, itemId: ResourceId, quality = 0): number {
  const entry = s.market[itemId];
  const q = sanitizeItemQuality(itemId, quality);
  if (q === 0) {
    const base = entry ? entry.price : RESOURCES[itemId]?.basePrice ?? 1;
    return round2(base);
  }
  const qBook = entry?.ordersByQuality?.[q];
  if (qBook && Number.isFinite(qBook.lastPrice) && qBook.lastPrice > 0) {
    return round2(qBook.lastPrice);
  }
  const base = entry ? entry.price : RESOURCES[itemId]?.basePrice ?? 1;
  // Non-linear diminishing/demand quality curve per RD-02 (no fixed linear +18%/star)
  const qCurve = 1 + Math.log1p(q * 0.45) * 0.22 + q * 0.03;
  return round2(base * qCurve);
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
  return Math.round(
    s.cash +
      getBuildingValue(s) +
      getInventoryValue(s) +
      getPatentCompanyValue(s) +
      getBondsPurchasedTotal(s) -
      getBondsSoldTotal(s)
  );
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
    if (lot.itemId === itemId && lot.quality >= minQuality && !lot.isBlocked) sum += lot.qty;
  }
  return round2(sum);
}

export function getTotalOwnedQty(s: GameState, itemId: ResourceId): number {
  let sum = 0;
  for (const lot of s.inventory) {
    if (lot.itemId === itemId) sum += lot.qty;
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
  const q = sanitizeItemQuality(itemId, quality);
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === q);
  return lot ? lot.qty : 0;
}

export const TRANSPORT_EXEMPT_ITEMS = new Set<string>([
  'power',
  'water',
  'transport',
  'construction_units',
]);

export function isTransportExempt(itemId: ResourceId): boolean {
  if (TRANSPORT_EXEMPT_ITEMS.has(itemId)) return true;
  const def = RESOURCES[itemId];
  return !def || def.transportPerUnit <= 0;
}

export function getTransportCost(itemId: ResourceId, qty: number, isContract: boolean): number {
  if (isTransportExempt(itemId)) return 0;
  const def = RESOURCES[itemId];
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
  const q = sanitizeItemQuality(itemId, quality);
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
  const q = sanitizeItemQuality(itemId, quality);
  const idx = s.inventory.findIndex((l) => l.itemId === itemId && l.quality === q && !l.isBlocked);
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
    .filter((l) => l.itemId === itemId && !l.isBlocked)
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

export function consumeInventoryMinQuality(
  s: GameState,
  itemId: ResourceId,
  qty: number,
  minQuality = 0
): { ok: boolean; costBasis: number } {
  if (getStockQty(s, itemId, minQuality) < qty) return { ok: false, costBasis: 0 };
  let rem = qty;
  let costBasis = 0;
  const matching = s.inventory
    .filter((l) => l.itemId === itemId && l.quality >= minQuality && !l.isBlocked)
    .sort((a, b) => a.quality - b.quality);
  for (const lot of matching) {
    if (rem <= 0) break;
    const take = Math.min(lot.qty, rem);
    lot.qty = round2(lot.qty - take);
    costBasis += take * lot.avgCost;
    rem = round2(rem - take);
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0.001);
  return { ok: rem <= 0.001, costBasis };
}

export function inventoryLockKey(itemId: ResourceId, quality: number): string {
  return `${itemId}:${sanitizeItemQuality(itemId, quality)}`;
}

export function isInventoryLocked(s: GameState, itemId: ResourceId, quality: number): boolean {
  const q = sanitizeItemQuality(itemId, quality);
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === q);
  return Boolean(lot?.isLocked || s.lockedInventoryKeys?.[inventoryLockKey(itemId, q)]);
}

export function toggleInventoryLock(s: GameState, itemId: ResourceId, quality: number): boolean {
  return toggleLotLocked(s, itemId, quality);
}

export function toggleLotLocked(s: GameState, itemId: ResourceId, quality: number): boolean {
  if (!s.lockedInventoryKeys) s.lockedInventoryKeys = {};
  const q = sanitizeItemQuality(itemId, quality);
  const k = inventoryLockKey(itemId, q);
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === q);
  const next = !(lot?.isLocked || Boolean(s.lockedInventoryKeys[k]));
  if (lot) lot.isLocked = next;
  if (next) s.lockedInventoryKeys[k] = true;
  else delete s.lockedInventoryKeys[k];
  return next;
}

export function toggleLotBlocked(s: GameState, itemId: ResourceId, quality: number): boolean {
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
  if (!lot) return false;
  lot.isBlocked = !lot.isBlocked;
  return Boolean(lot.isBlocked);
}

export function toggleLotShowcase(s: GameState, itemId: ResourceId, quality: number): boolean {
  const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
  if (!lot) return false;
  lot.displayOnProfile = !lot.displayOnProfile;
  return Boolean(lot.displayOnProfile);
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
    s.cash = round2(s.cash + bonus);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + bonus);
    recordTransaction(s, 'revenue', `Onboarding Milestone Grant: ${key === 'startedProduction' ? 'First Production' : key === 'startedRetail' ? 'First Retail' : key === 'tradedSpot' ? 'First Exchange Trade' : 'First Contract'}`, bonus);
    cb?.onToast?.(`Milestone completed! +$${bonus.toLocaleString()} corporate grant.`, 'good');
  }
  // D-73: Award $12,000 Tutorial Finished reward once all 4 tutorial steps are complete
  if (
    !s.tutorialFinishedAwarded &&
    s.onboarding.startedProduction &&
    s.onboarding.startedRetail &&
    s.onboarding.tradedSpot &&
    s.onboarding.signedContract
  ) {
    s.tutorialFinishedAwarded = true;
    s.cash = round2(s.cash + TUTORIAL_FINISHED_REWARD_USD);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + TUTORIAL_FINISHED_REWARD_USD);
    recordTransaction(s, 'revenue', 'Tutorial Finished Achievement Reward', TUTORIAL_FINISHED_REWARD_USD);
    cb?.onToast?.(
      `Tutorial Finished! Awarded $${TUTORIAL_FINISHED_REWARD_USD.toLocaleString()} bonus.`,
      'good'
    );
  }
}

// ---------- Slot Unlocking ----------

export function getNextSlotBoostCost(unlockedSlots: number): number {
  const extraIdx = Math.max(0, unlockedSlots - 8);
  return SIMBOOST_EXTRA_BUILDING_SLOTS[Math.min(SIMBOOST_EXTRA_BUILDING_SLOTS.length - 1, extraIdx)] ?? 500;
}

export function hasEnoughCash(s: GameState, cost: number): boolean {
  return Boolean(s.devMode) || s.cash >= cost;
}

export function deductCash(s: GameState, cost: number): void {
  if (!s.devMode && cost > 0) {
    s.cash = round2(s.cash - cost);
  }
}

export function hasEnoughBoosts(s: GameState, cost: number): boolean {
  return Boolean(s.devMode) || s.simBoosts >= cost;
}

export function spendBoosts(s: GameState, cost: number): boolean {
  if (!hasEnoughBoosts(s, cost)) return false;
  if (!s.devMode) {
    s.simBoosts = Math.max(0, Math.round(s.simBoosts - cost));
  }
  return true;
}

export function toggleDevMode(s: GameState, cb?: SimCallbacks): boolean {
  s.devMode = !s.devMode;
  cb?.onSfx?.('click');
  cb?.onToast?.(
    s.devMode
      ? 'Dev Mode ON — Unlimited Cash & Sim Boosts (∞) active.'
      : 'Dev Mode OFF — Normal Cash & Sim Boost consumption restored.',
    s.devMode ? 'good' : 'info'
  );
  return Boolean(s.devMode);
}

export function unlockPlotWithBoosts(s: GameState, cb?: SimCallbacks): boolean {
  if (s.unlockedSlots >= MAX_BUILDING_PLOTS) return false;
  const cost = getNextSlotBoostCost(s.unlockedSlots);
  if (!spendBoosts(s, cost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${cost} Sim Boosts to unlock Plot #${s.unlockedSlots + 1}.`, 'bad');
    return false;
  }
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
  if (RECREATION_BUILDINGS.has(type) && s.plots.some((p) => p.buildingType === type)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Limit 1 ${def.name} per company (D-17).`, 'warn');
    return false;
  }

  const bd = getConstructionBreakdown(s, type, 1);
  if (bd.missingCostUsd > 0) {
    if (!buyMissing) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Missing construction materials (${fmtShort(bd.missingCostUsd)} buyout needed).`, 'bad');
      return false;
    }
    if (!hasEnoughCash(s, bd.missingCostUsd)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${bd.missingCostUsd.toLocaleString()} to buy missing materials.`, 'bad');
      return false;
    }
    deductCash(s, bd.missingCostUsd);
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
  plot.robotsInstalled = false;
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
    const abPct = Math.round((plot.abundance ?? 0.6) * 1000) / 10;
    s.maxAbundanceRolled = Math.max(s.maxAbundanceRolled ?? 0, abPct);
    cb?.onToast?.(
      `Started building ${def.name}! Rolled ${abPct.toFixed(1)}% abundance (${bd.buildDurationHours}h).`,
      'good'
    );
  } else {
    // D-01: XP (~36.5/hr) is awarded ONCE upon completion in completeConstruction(), not on start.
    cb?.onToast?.(`Construction started: ${def.name} on Plot #${plotIndex + 1} (${bd.buildDurationHours}h).`, 'good');
  }
  recordTransaction(s, 'construction', `Constructed ${def.name} (Plot #${plotIndex + 1})`, -bd.missingCostUsd, undefined, undefined, {
    buildingType: type,
    buildingName: def.name,
    buildingLevel: 1,
  });
  checkAchievements(s, cb);
  checkCertificates(s, cb);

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
  if (!plot || !plot.buildingType || plot.construction || plot.inAuction) return false;
  if (plot.robotInstall) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Wait for robot installation to complete before upgrading.', 'warn');
    return false;
  }
  if (plot.production || plot.retail) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Cancel or finish active production/retail before upgrading this facility.', 'warn');
    return false;
  }
  const targetLvl = plot.level + 1;
  const defCheck = BUILDINGS[plot.buildingType];
  // D-17: Recreation buildings capped at Level 3
  if (RECREATION_BUILDINGS.has(plot.buildingType) && targetLvl > RECREATION_MAX_LEVEL) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${defCheck.name} has reached the maximum recreation level (Lv.${RECREATION_MAX_LEVEL}).`, 'warn');
    return false;
  }
  // CMP-084: Enforce per-building maxLevel cap (e.g., Bank L50, Research Lab, etc.)
  if (defCheck?.maxLevel && targetLvl > defCheck.maxLevel) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${defCheck.name} has reached its maximum level (Lv.${defCheck.maxLevel}).`, 'warn');
    return false;
  }
  // D-10: Upgrading a robot-equipped building requires scaling robots (+1 set per added level)
  let extraRobotsNeeded = 0;
  let extraRobotQuality = 0;
  if (plot.robotsInstalled || plot.hasRobots) {
    const newReq = getRequiredRobotsCount(plot.buildingType, targetLvl);
    const currentCnt = Math.max(0, plot.robotsCount ?? getRequiredRobotsCount(plot.buildingType, plot.level));
    extraRobotsNeeded = Math.max(0, newReq - currentCnt);
    extraRobotQuality = getMinRobotQuality(targetLvl);
    if (extraRobotsNeeded > 0 && getStockQty(s, 'robots', extraRobotQuality) < extraRobotsNeeded) {
      if (!buyMissing) {
        cb?.onSfx?.('error');
        cb?.onToast?.(
          `Upgrading with robots requires +${extraRobotsNeeded}x Robots (min Q${extraRobotQuality}) in warehouse.`,
          'warn'
        );
        return false;
      }
      const robotCost = round2(extraRobotsNeeded * getSpotPrice(s, 'robots', extraRobotQuality));
      if (!hasEnoughCash(s, robotCost)) {
        cb?.onSfx?.('error');
        cb?.onToast?.(`Need $${robotCost.toLocaleString()} for extra robots on upgrade.`, 'bad');
        return false;
      }
      deductCash(s, robotCost);
      s.dailyExpenses = round2(s.dailyExpenses + robotCost);
      addInventory(s, 'robots', extraRobotQuality, extraRobotsNeeded, robotCost / extraRobotsNeeded);
    }
  }
  const bd = getConstructionBreakdown(s, plot.buildingType, targetLvl);
  if (bd.missingCostUsd > 0) {
    if (!buyMissing) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Missing upgrade materials (${fmtShort(bd.missingCostUsd)} buyout needed).`, 'bad');
      return false;
    }
    if (!hasEnoughCash(s, bd.missingCostUsd)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${bd.missingCostUsd.toLocaleString()} to buy missing upgrade materials.`, 'bad');
      return false;
    }
    deductCash(s, bd.missingCostUsd);
    s.dailyExpenses = round2(s.dailyExpenses + bd.missingCostUsd);
    for (const mi of bd.missingItems) {
      if (mi.missing > 0) {
        addInventory(s, mi.itemId, 0, mi.missing, mi.estCost / mi.missing);
      }
    }
  }
  // D-63: Prefer Q0 construction materials explicitly before falling back to higher-Q lots
  for (const mi of bd.missingItems) {
    const q0ExactQty = Math.floor(s.inventory.find((l) => l.itemId === mi.itemId && l.quality === 0 && !l.isBlocked)?.qty ?? 0);
    const q0Avail = Math.min(mi.need, q0ExactQty);
    if (q0Avail > 0) consumeInventoryExact(s, mi.itemId, 0, q0Avail);
    const rem = mi.need - q0Avail;
    if (rem > 0) consumeInventoryAnyQuality(s, mi.itemId, rem);
  }
  if (extraRobotsNeeded > 0) {
    consumeInventoryMinQuality(s, 'robots', extraRobotsNeeded, extraRobotQuality);
    plot.robotsCount = (plot.robotsCount ?? 0) + extraRobotsNeeded;
    plot.robotsQuality = Math.max(plot.robotsQuality ?? 0, extraRobotQuality);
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
  const def = BUILDINGS[plot.buildingType];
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
    if (!spendBoosts(s, boostCost)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${boostCost} Sim Boosts to rush construction.`, 'bad');
      return false;
    }
    completeConstruction(s, plot, cb);
    cb?.onSfx?.('build');
    cb?.onToast?.(
      s.devMode ? 'Rushed completion (Dev Mode ∞).' : `Rushed completion (-${boostCost} Sim Boost${boostCost === 1 ? '' : 's'}).`,
      'info'
    );
    return true;
  }

  if (plot.production) {
    const ord = plot.production;
    const def = BUILDINGS[plot.buildingType];
    const rec = def?.recipes.find((r) => r.id === ord.recipeId);
    const effSpeed = getEffectiveProductionSpeed(s, plot, ord.outputId);
    const remBatches = Math.max(0, ord.batchesTotal - ord.batchesDone);
    const realRemHrs = Math.max(
      0.1,
      (remBatches * ord.hoursPerBatch - ord.hoursElapsed) / Math.max(0.1, effSpeed)
    );
    const boostCost = Math.max(1, Math.ceil(realRemHrs * 1.5));
    if (!spendBoosts(s, boostCost)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${boostCost} Sim Boosts to rush production.`, 'bad');
      return false;
    }
    if (rec) {
      const producedQty = ord.isUnitScaled
        ? ord.targetUnits
          ? Math.max(1, Math.round((ord.targetUnits * remBatches) / Math.max(1, ord.batchesTotal)))
          : Math.max(1, Math.round(rec.outputQty * remBatches))
        : Math.max(1, Math.round(rec.outputQty * (ord.batchLevel ?? plot.level) * remBatches));
      addInventory(s, ord.outputId, ord.quality, producedQty, ord.unitCostEstimate);
      // D-44: Grant XP strictly for un-elapsed remaining production hours skipped by rush
      const completionXp = Math.max(0, Math.round(realRemHrs * 12));
      if (completionXp > 0) grantPlayerXp(s, completionXp, cb);
      cb?.onToast?.(
        `Rushed (${s.devMode ? 'DEV ∞' : `-${boostCost} ◆`})! Collected ${producedQty} ${RESOURCES[ord.outputId]?.name ?? ord.outputId} (Q${ord.quality}).`,
        'good'
      );
    }
    plot.production = null;
    cb?.onSfx?.('cash');
    return true;
  }

  if (plot.buildingType === 'sales_offices' && plot.salesOffice?.searching) {
    const remHrs = Math.max(0.1, plot.salesOffice.searchHoursTotal - plot.salesOffice.searchHoursElapsed);
    const boostCost = Math.max(1, Math.ceil(remHrs * 0.5));
    if (!spendBoosts(s, boostCost)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${boostCost} Sim Boosts to rush aerospace search.`, 'bad');
      return false;
    }
    plot.salesOffice.searchHoursElapsed = plot.salesOffice.searchHoursTotal;
    stepSimulation(s, 0.01, cb);
    cb?.onSfx?.('contract');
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
  if (Array.isArray(plot.productionQueue) && plot.productionQueue.length > 0) {
    plot.production = plot.productionQueue.shift() ?? null;
    if (plot.production) {
      cb?.onToast?.(`Auto-started next queued batch: ${RESOURCES[plot.production.outputId]?.name ?? plot.production.outputId} (Q${plot.production.quality}).`, 'info');
    }
  } else {
    plot.production = null;
  }
  cb?.onSfx?.('click');
}

export function cancelQueuedProduction(s: GameState, plotIndex: number, queueIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !Array.isArray(plot.productionQueue)) return false;
  if (queueIndex < 0 || queueIndex >= plot.productionQueue.length) return false;
  const [ord] = plot.productionQueue.splice(queueIndex, 1);
  if (!ord) return false;
  const refund = ord.upfrontWagesPaid ? Math.round(ord.upfrontWagesPaid * 0.5) : 0;
  if (refund > 0) s.cash = round2(s.cash + refund);
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Removed queued ${RESOURCES[ord.outputId]?.name ?? ord.outputId}${refund > 0 ? ` (+$${refund.toLocaleString()} wage refund)` : ''}.`,
    'warn'
  );
  return true;
}

function completeConstruction(s: GameState, plot: PlotState, cb?: SimCallbacks): void {
  if (!plot.construction || !plot.buildingType) return;
  const def = BUILDINGS[plot.buildingType];
  const job = plot.construction;
  plot.level = job.targetLevel;
  plot.construction = null;
  if (activeOfflineAccum) {
    if (job.kind === 'upgrading') activeOfflineAccum.upgradesFinished += 1;
    else activeOfflineAccum.buildingsFinished += 1;
  }
  const abSpec = job.kind === 'building' ? ABUNDANCE_SPECS[plot.buildingType] : undefined;
  if (abSpec) {
    grantPlayerXp(s, abSpec.prospectingXp, cb);
    cb?.onToast?.(
      `${def.name} ready! (${((plot.abundance ?? 0.6) * 100).toFixed(1)}% abundance, +${abSpec.prospectingXp} prospecting XP)`,
      'good'
    );
  } else {
    // D-01: Award ~36.5 XP/hr once on new construction finish, 36 XP/hr on upgrade finish
    const xpRate = job.kind === 'upgrading' ? 36 : 36.5;
    const xpAward = Math.max(8, Math.round(xpRate * job.hoursTotal));
    grantPlayerXp(s, xpAward, cb);
    cb?.onToast?.(
      `${job.kind === 'upgrading' ? `Upgraded ${def.name} to Lv.${plot.level}` : `${def.name} ready for operations`} (+${xpAward} XP)!`,
      'good'
    );
  }
  recordTransaction(
    s,
    'construction',
    job.kind === 'upgrading' ? `Building upgrade finished` : `Building expansion finished`,
    0,
    undefined,
    undefined,
    {
      buildingType: plot.buildingType,
      buildingName: plot.customName ?? def.name,
      buildingLevel: plot.level,
      allowZero: true,
    }
  );
}

export function demolishBuilding(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  if (plot.inAuction) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Cannot scrap a building while it is listed on Auction.', 'warn');
    return false;
  }
  if (plot.robotsInstalled || plot.hasRobots || plot.robotInstall) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Cannot scrap while robots are installed. Remove robots first (50% returned as Q0).', 'warn');
    return false;
  }
  if (plot.construction || plot.production || plot.retail) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Cancel or finish active construction, production, or retail before scrapping.', 'warn');
    return false;
  }
  const def = BUILDINGS[plot.buildingType];
  const costUnits = Math.max(1, def.constructionUnits ?? 4);
  const lvl = Math.max(1, plot.level);
  // CMP-015: Bond collateral rule — remaining BV must stay >= 80% of issued bonds
  const bondsTotal = getBondsSoldTotal(s);
  const scrapValCheck = lvl * 3450 * costUnits;
  if (bondsTotal > 0 && getBuildingValue(s) - scrapValCheck < bondsTotal * 0.8) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Cannot scrap: remaining Building Value must stay ≥ 80% of outstanding bonds ($${Math.ceil(bondsTotal * 0.8).toLocaleString()}).`,
      'bad'
    );
    return false;
  }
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
  plot.robotsInstalled = false;
  plot.robotsCount = 0;
  plot.robotsQuality = undefined;
  plot.robotInstall = null;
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

export function moveBuilding(
  s: GameState,
  fromPlotIndex: number,
  toPlotIndex: number,
  cb?: SimCallbacks
): boolean {
  const maxUnlocked = Math.min(s.unlockedSlots, s.plots.length);
  if (
    fromPlotIndex < 0 ||
    toPlotIndex < 0 ||
    fromPlotIndex >= maxUnlocked ||
    toPlotIndex >= maxUnlocked ||
    fromPlotIndex === toPlotIndex
  ) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Invalid destination slot.', 'warn');
    return false;
  }
  const from = s.plots[fromPlotIndex];
  const to = s.plots[toPlotIndex];
  if (!from || !to || !from.buildingType) {
    cb?.onSfx?.('error');
    cb?.onToast?.('No building on the source slot to move.', 'warn');
    return false;
  }

  const fromName = from.customName || BUILDINGS[from.buildingType]?.name || from.buildingType;
  const hadTarget = Boolean(to.buildingType);
  const toName = to.buildingType
    ? to.customName || BUILDINGS[to.buildingType]?.name || to.buildingType
    : '';

  const swappedFrom = { ...to, index: fromPlotIndex };
  const swappedTo = { ...from, index: toPlotIndex };
  s.plots[fromPlotIndex] = swappedFrom;
  s.plots[toPlotIndex] = swappedTo;

  // Keep any active player auction listings pointing at the moved building's new plot index
  for (const auc of s.auctions) {
    if (!auc.isPlayerListing) continue;
    if (auc.playerPlotIndex === fromPlotIndex) {
      auc.playerPlotIndex = toPlotIndex;
    } else if (auc.playerPlotIndex === toPlotIndex) {
      auc.playerPlotIndex = fromPlotIndex;
    }
  }

  cb?.onSfx?.('build');
  cb?.onToast?.(
    hadTarget
      ? `Swapped ${fromName} (Slot #${fromPlotIndex + 1}) with ${toName} (Slot #${toPlotIndex + 1}).`
      : `Moved ${fromName} to Slot #${toPlotIndex + 1}.`,
    'good'
  );
  return true;
}

export function installRobots(
  s: GameState,
  plotIndex: number,
  selectedQuality?: number,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  const def = BUILDINGS[plot.buildingType];
  if (!def?.eligibleForRobots) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Robots can only be installed on production buildings.', 'warn');
    return false;
  }
  if (plot.production || plot.construction || plot.robotInstall || plot.retail) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Facility must be idle (no active production, construction, or robot install) to install robots.', 'warn');
    return false;
  }
  if (plot.robotsInstalled || plot.hasRobots) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Robots are already installed on ${def.shortName}.`, 'warn');
    return false;
  }

  const qty = getRequiredRobotsCount(plot.buildingType, plot.level);
  const minQ = getMinRobotQuality(plot.level);
  let chosenQ: number | undefined;

  if (typeof selectedQuality === 'number' && Number.isFinite(selectedQuality)) {
    const q = Math.floor(selectedQuality);
    if (q < minQ) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Lv.${plot.level} ${def.shortName} requires at least Q${minQ} Robots (cannot install Q${q}).`, 'bad');
      return false;
    }
    const lot = s.inventory.find((l) => l.itemId === 'robots' && l.quality === q && !l.isBlocked);
    if (!lot || Math.floor(lot.qty) < qty) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${qty}x Q${q} Robots in warehouse (have ${Math.floor(lot?.qty ?? 0)}x Q${q}).`, 'bad');
      return false;
    }
    chosenQ = q;
  } else {
    const candidates = s.inventory
      .filter((l) => l.itemId === 'robots' && !l.isBlocked && l.quality >= minQ && Math.floor(l.qty) >= qty)
      .sort((a, b) => a.quality - b.quality);
    if (candidates.length === 0) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${qty}x Q${minQ}+ Robots in a single quality stack in warehouse.`, 'bad');
      return false;
    }
    chosenQ = candidates[0].quality;
  }

  const consumed = consumeInventoryExact(s, 'robots', chosenQ, qty);
  if (!consumed.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${qty}x Q${chosenQ} Robots in warehouse.`, 'bad');
    return false;
  }

  const totalMs = getRobotInstallDurationMs(plot.buildingType, plot.level);
  const endsAt = s.totalHours * 3_600_000 + totalMs;
  plot.robotsInstalled = true;
  plot.hasRobots = false;
  plot.robotsCount = qty;
  plot.robotsQuality = chosenQ;
  plot.robotInstall = { endsAt, totalMs, count: qty, quality: chosenQ };

  const durHrs = round2(totalMs / 3_600_000);
  cb?.onSfx?.('build');
  cb?.onToast?.(`Installing ${qty}x Q${chosenQ} Robots on ${def.shortName} (${durHrs}h downtime, then -3% wage).`, 'info');
  return true;
}

export function removeRobots(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  if (!plot.robotsInstalled && !plot.hasRobots && !plot.robotInstall) {
    cb?.onSfx?.('error');
    cb?.onToast?.('No robots installed on this facility.', 'warn');
    return false;
  }
  if (plot.production || plot.construction) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Cancel or finish active production/construction before removing robots.', 'warn');
    return false;
  }
  const installedCount =
    typeof plot.robotsCount === 'number' && plot.robotsCount > 0
      ? plot.robotsCount
      : plot.robotInstall?.count ?? getRequiredRobotsCount(plot.buildingType, plot.level);
  const refund = Math.floor(installedCount * 0.5);
  if (refund > 0) {
    addInventory(s, 'robots', 0, refund, RESOURCES.robots?.basePrice ?? BASE_ROBOT_COST);
  }
  plot.hasRobots = false;
  plot.robotsInstalled = false;
  plot.robotsCount = 0;
  plot.robotsQuality = undefined;
  plot.robotInstall = null;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Removed robots. Returned ${refund}x Q0 Robots to warehouse.`, 'info');
  return true;
}

export function toggleRobots(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || plot.inAuction) return false;
  // D-28: In Classic Sim Companies mode robots cannot be freely toggled on/off
  if (!s.settings?.gameplay?.allowRobotToggle && !s.devMode && (plot.robotsInstalled || plot.hasRobots || plot.robotInstall)) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Robots cannot be toggled in Classic mode (scrap or auction building to remove, or enable in Settings).', 'warn');
    return false;
  }
  if (plot.robotsInstalled || plot.hasRobots || plot.robotInstall) {
    return removeRobots(s, plotIndex, cb);
  }
  return installRobots(s, plotIndex, undefined, cb);
}

export function getPlotQueuedHours(s: GameState, plot: PlotState): number {
  let hrs = 0;
  if (plot.production) {
    const eff = Math.max(0.2, getEffectiveProductionSpeed(s, plot, plot.production.outputId));
    const remBatches = Math.max(0, plot.production.batchesTotal - plot.production.batchesDone);
    const remBase = Math.max(0, remBatches * plot.production.hoursPerBatch - plot.production.hoursElapsed);
    hrs += remBase / eff;
  }
  if (Array.isArray(plot.productionQueue)) {
    for (const qOrd of plot.productionQueue) {
      const eff = Math.max(0.2, getEffectiveProductionSpeed(s, plot, qOrd.outputId));
      hrs += (qOrd.batchesTotal * qOrd.hoursPerBatch) / eff;
    }
  }
  return hrs;
}

export function startProduction(
  s: GameState,
  plotIndex: number,
  recipeId: string,
  batches: number,
  quality: number,
  cb?: SimCallbacks,
  targetUnitsOverride?: number
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || plot.construction || plot.robotInstall || plot.inAuction) return false;
  const def = BUILDINGS[plot.buildingType];
  const recipe = def?.recipes.find((r) => r.id === recipeId);
  if (!recipe) return false;
  const isQueueing = Boolean(plot.production);
  // D-24: Gate player multi-job queue behind Settings toggle (except Launch Pad rocket queue)
  if (
    isQueueing &&
    plot.buildingType !== 'launch_pad' &&
    !s.settings?.gameplay?.allowProductionQueue &&
    !s.devMode
  ) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Classic mode allows 1 active production batch per building (except Launch Pad). Enable queue in Settings.', 'warn');
    return false;
  }
  if (isQueueing && (plot.productionQueue?.length ?? 0) >= 8) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Maximum 8 queued jobs per building reached.', 'warn');
    return false;
  }

  const isForestNursery = plot.buildingType === 'forest_nursery';
  const unlockedQ = !itemSupportsQuality(recipe.outputId)
    ? 0
    : isForestNursery
      ? 12
      : (s.qualityUnlocks[recipe.outputId] ?? 0);
  const q = sanitizeItemQuality(recipe.outputId, Math.max(0, Math.min(unlockedQ, quality)));

  const levelScale = Math.max(1, plot.level);
  const baseBatchHrsRaw = isForestNursery
    ? round2(recipe.hoursPerBatch * (1 + q * 0.25))
    : recipe.hoursPerBatch;
  // Level 2+ makes 1 batch (base recipe output) take 1/level of the time (e.g., 2h -> 1h at Lv.2)
  const levelBatchHrs = baseBatchHrsRaw / levelScale;

  let batchRatio: number;
  let totalUnits: number;
  let batchesTotal: number;
  let hoursPerBatch: number;
  let exactTargetUnits: number | undefined;

  if (typeof targetUnitsOverride === 'number' && targetUnitsOverride > 0) {
    totalUnits = Math.max(1, Math.round(targetUnitsOverride));
    batchRatio = totalUnits / Math.max(0.01, recipe.outputQty);
    batchesTotal = 1;
    hoursPerBatch = levelBatchHrs * batchRatio;
    exactTargetUnits = totalUnits;
  } else {
    const count = Math.max(1, Math.min(200, Math.floor(batches)));
    if (plot.buildingType === 'launch_pad' && count > 30) {
      cb?.onSfx?.('error');
      cb?.onToast?.('Launch Pad queue limit is 30 rockets maximum.', 'warn');
      return false;
    }
    batchRatio = count;
    batchesTotal = count;
    hoursPerBatch = levelBatchHrs;
    totalUnits = Math.max(1, Math.round(recipe.outputQty * count));
  }

  if (plot.buildingType === 'launch_pad' && totalUnits > 30 * Math.max(1, recipe.outputQty)) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Launch Pad queue limit is 30 rockets maximum.', 'warn');
    return false;
  }

  const maxQueueHrs = getMaxQueueHours(s.playerLevel);
  const existingQueuedHrs = getPlotQueuedHours(s, plot);
  const totalBaseHours = levelBatchHrs * batchRatio;
  const estDurationHrs = totalBaseHours / Math.max(0.2, getEffectiveProductionSpeed(s, plot, recipe.outputId));
  if (existingQueuedHrs + estDurationHrs > maxQueueHrs + 0.05) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      isQueueing
        ? `Combined queue (${(existingQueuedHrs + estDurationHrs).toFixed(1)}h) exceeds ${maxQueueHrs}h limit.`
        : `Queue limit is ${maxQueueHrs}h at Level ${s.playerLevel}. Reduce quantity.`,
      'warn'
    );
    return false;
  }

  const requiredInputQ = q >= 1 ? q - 1 : 0;

  for (const inp of recipe.inputs) {
    const need =
      plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
        ? Math.max(1, Math.ceil(totalUnits * 0.125))
        : Math.max(1, Math.ceil(inp.qty * batchRatio));
    if (getStockQty(s, inp.itemId, requiredInputQ) < need) {
      cb?.onSfx?.('error');
      const qLabel = requiredInputQ > 0 ? ` (min Q${requiredInputQ})` : '';
      cb?.onToast?.(`Need ${need} ${RESOURCES[inp.itemId]?.name ?? inp.itemId}${qLabel} in Warehouse.`, 'bad');
      return false;
    }
  }

  // PROD-02: full hourly wage scaled by AO & robots; quality does NOT increase worker wages
  const hourlyWage = getEffectiveHourlyWage(s, plot);
  const totalWage = Math.max(1, Math.round(hourlyWage * totalBaseHours));
  if (!hasEnoughCash(s, totalWage)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalWage.toLocaleString()} for upfront shift wages.`, 'bad');
    return false;
  }

  let inputCost = 0;
  for (const inp of recipe.inputs) {
    const need =
      plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
        ? Math.max(1, Math.ceil(totalUnits * 0.125))
        : Math.max(1, Math.ceil(inp.qty * batchRatio));
    const res = consumeInventoryMinQuality(s, inp.itemId, need, requiredInputQ);
    inputCost += res.costBasis;
  }
  deductCash(s, totalWage);
  s.dailyExpenses = round2(s.dailyExpenses + totalWage);
  s.accounting.wagesExpense = round2(s.accounting.wagesExpense + totalWage);

  const newOrder = {
    recipeId: recipe.id,
    outputId: recipe.outputId,
    quality: q,
    batchesTotal,
    batchesDone: 0,
    hoursElapsed: 0,
    hoursPerBatch,
    unitCostEstimate: round2((inputCost + totalWage) / Math.max(1, totalUnits)),
    upfrontWagesPaid: totalWage,
    batchLevel: plot.level,
    targetUnits: exactTargetUnits,
    isUnitScaled: true,
  };
  if (isQueueing) {
    if (!Array.isArray(plot.productionQueue)) plot.productionQueue = [];
    plot.productionQueue.push(newOrder);
    cb?.onSfx?.('click');
    cb?.onToast?.(
      `Queued #${plot.productionQueue.length}: ${totalUnits} ${RESOURCES[recipe.outputId].name} (Q${q}) on ${plot.customName ?? def.shortName}.`,
      'info'
    );
  } else {
    plot.production = newOrder;
    cb?.onSfx?.('click');
    cb?.onToast?.(
      `Started ${totalUnits} ${RESOURCES[recipe.outputId].name} (Q${q}) on ${plot.customName ?? def.shortName}.`,
      'info'
    );
  }
  recordTransaction(
    s,
    'expense',
    `Production of ${RESOURCES[recipe.outputId]?.name ?? recipe.outputId}`,
    -totalWage,
    recipe.outputId,
    totalUnits,
    {
      quality: q,
      unitPrice: newOrder.unitCostEstimate,
      buildingType: plot.buildingType,
      buildingName: plot.customName ?? def.name,
      buildingLevel: plot.level,
    }
  );
  // Defer the +$2,500 onboarding grant until the first production actually completes
  // so starting production visibly deducts its cost instead of jumping cash above $5,000.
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
  if (!plot || !plot.buildingType || plot.retail || plot.construction || plot.inAuction) return false;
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
    unitCostBasis: round2(res.costBasis / count),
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
    addInventory(s, r.itemId, r.quality, r.qtyRemaining, r.unitCostBasis ?? getSpotPrice(s, r.itemId, r.quality));
  }
  plot.retail = null;
  cb?.onSfx?.('click');
  cb?.onToast?.('Returned unsold shelf stock to Warehouse.', 'info');
}

export function estimateRetailSecondsPerUnit(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  unitPrice: number
): number {
  const def = RESOURCES[itemId];
  const curve = getRetailCurveForItem(itemId, def?.basePrice ?? 10, def?.retailBaseDemandPerHr ?? 8);
  const rawS = Math.max(0.1, s.marketSaturation[itemId] ?? curve.defaultS);
  // D-60: Smoothly scale effective saturation reduction across Q0-Q12 without an artificial Q1.6 (0.38) cap
  const qReduction = Math.max(0, Math.min(12, quality)) * 0.08;
  const effS = Math.max(0.02, rawS - qReduction);
  const term = unitPrice * curve.A + (-curve.C + (effS - 0.5) / curve.B);
  const clampedTerm = term < 0 ? term * 0.55 : term;
  return Math.max(5, clampedTerm * clampedTerm * curve.D + curve.E);
}

export function estimateRetailUnitsPerHour(
  s: GameState,
  plotLevel: number,
  itemId: ResourceId,
  quality: number,
  unitPrice: number
): number {
  const secs = estimateRetailSecondsPerUnit(s, itemId, quality, unitPrice);
  const econRetailMult = getEconomyPhaseMult(s, 'retail');
  let seasonalMult = 1.0;
  const matchingSeasonEntry = SEASONAL_CALENDAR.find((sc) => sc.items.includes(itemId));
  if (matchingSeasonEntry) {
    // D-60: Scale seasonal demand dynamically with current economy phase
    seasonalMult =
      matchingSeasonEntry.id === s.activeSeason
        ? round2(1.28 * econRetailMult)
        : round2(0.28 * econRetailMult);
  }
  const perLevel =
    (3600 / Math.max(1, secs)) *
    (1 + getRetailSpeedBonusFraction(s)) *
    econRetailMult *
    seasonalMult;
  return round2(Math.max(0.05, perLevel * Math.max(1, plotLevel)));
}

export function getExchangeBreakEvenPrice(s: GameState, itemId: ResourceId, sourcingCost: number): number {
  const trUnit = s.market.transport?.price ?? 0.37;
  const trCost = (RESOURCES[itemId]?.transportPerUnit ?? 0) * trUnit;
  const feeRate = getMarketFeeRate(s);
  return round2((sourcingCost + trCost) / Math.max(0.1, 1 - feeRate));
}

export function getContractBreakEvenPrice(s: GameState, itemId: ResourceId, sourcingCost: number): number {
  const trUnit = s.market.transport?.price ?? 0.37;
  const trCost = 0.5 * (RESOURCES[itemId]?.transportPerUnit ?? 0) * trUnit;
  return round2(sourcingCost + trCost);
}

export function getPartnerLastContractPrice(
  s: GameState,
  partnerId: string,
  itemId: ResourceId,
  quality: number
): number | null {
  const val = s.lastPartnerContractPrice[`${partnerId}:${itemId}:${quality}`];
  return Number.isFinite(val) ? val : null;
}

// ---------- Spot Market Trading (0% Buyer Fee, 3% Seller Fee + Transport) ----------

export function marketBuy(
  s: GameState,
  itemId: ResourceId,
  minQuality: number,
  qty: number,
  cb?: SimCallbacks
): boolean {
  const reqQ = sanitizeItemQuality(itemId, minQuality);
  if (NON_EXCHANGEABLE_ITEMS.has(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} cannot be traded on the Exchange (use Sales Office or Contracts).`, 'warn');
    return false;
  }
  const count = Math.max(1, Math.floor(qty));
  const entry = s.market[itemId];
  const reqBook = getQualityOrderBook(s, itemId, reqQ);
  const supportsQ = itemSupportsQuality(itemId);
  const maxQ = supportsQ ? 12 : 0;

  let rem = count;
  let filledQty = 0;
  let totalCost = 0;
  let reserveFilledQty = 0;
  const filledByQ = new Map<number, { qty: number; cost: number }>();

  const useLiveBook = hasLiveExchangeState(s) && isTradeableOnExchange(itemId);
  if (useLiveBook) {
    const liveFill = fillLiveBookForPlayerBuy(s, itemId, reqQ, count);
    if (liveFill.filledQty <= 0) {
      const minAskPrice = liveFill.minAskPrice || getSpotPrice(s, itemId, reqQ);
      cb?.onSfx?.('error');
      cb?.onToast?.(
        liveFill.remaining > 0 && !s.devMode && s.cash < minAskPrice
          ? `Need at least $${minAskPrice.toFixed(2)} for 1 ${RESOURCES[itemId].name}.`
          : `No open asks available for ${RESOURCES[itemId].name}${supportsQ ? ` Q${reqQ}+` : ''}.`,
        'bad'
      );
      return false;
    }
    deductCash(s, liveFill.totalCost);
    for (const [q, slice] of liveFill.filledByQ.entries()) {
      addInventory(s, itemId, q, slice.qty, slice.cost / Math.max(1, slice.qty));
      filledByQ.set(q, slice);
    }
    filledQty = liveFill.filledQty;
    totalCost = liveFill.totalCost;
    rem = liveFill.remaining;
    reserveFilledQty = liveFill.reserveFilledQty;
    if (entry) {
      entry.volume24h += filledQty;
    }
  } else {
    // Gather eligible asks across reqQ..maxQ (pure ask-book execution: lowest price first, oldest first on ties)
    const candidates: Array<{ book: QualityOrderBook; q: number; ask: OrderBookLevel }> = [];
    for (let q = reqQ; q <= maxQ; q++) {
      const qb = q === reqQ ? reqBook : entry?.ordersByQuality?.[q];
      if (!qb || qb.asks.length === 0) continue;
      for (const ask of qb.asks) {
        if (ask.qty <= 0) continue;
        candidates.push({ book: qb, q, ask });
      }
    }
    candidates.sort((a, b) => compareBookAsksOldestFirst(a.ask, b.ask));

    if (candidates.length > 0) {
      for (const cand of candidates) {
        if (rem <= 0) break;
        const askPrice = Math.max(0.01, cand.ask.price);
        const take = s.devMode
          ? Math.min(cand.ask.qty, rem)
          : (() => {
              if (s.cash < askPrice) return 0;
              const maxAfford = Math.floor(s.cash / askPrice);
              return Math.min(cand.ask.qty, rem, maxAfford);
            })();
        if (take <= 0) break;
        const sliceCost = round2(take * askPrice);
        deductCash(s, sliceCost);
        addInventory(s, itemId, cand.q, take, askPrice);
        cand.ask.qty -= take;
        if (cand.ask.isReserve) reserveFilledQty += take;
        rem -= take;
        filledQty += take;
        totalCost = round2(totalCost + sliceCost);
        const prev = filledByQ.get(cand.q) ?? { qty: 0, cost: 0 };
        filledByQ.set(cand.q, { qty: prev.qty + take, cost: round2(prev.cost + sliceCost) });
      }
    } else {
      // Fallback if book had zero asks at purchase time: buy at current spot price
      const unitPrice = getSpotPrice(s, itemId, reqQ);
      const estCost = round2(unitPrice * count);
      if (!hasEnoughCash(s, estCost)) {
        cb?.onSfx?.('error');
        cb?.onToast?.(`Need $${estCost.toLocaleString()} for market purchase.`, 'bad');
        return false;
      }
      deductCash(s, estCost);
      addInventory(s, itemId, reqQ, count, unitPrice);
      filledQty = count;
      totalCost = estCost;
      filledByQ.set(reqQ, { qty: count, cost: estCost });
    }

    if (filledQty <= 0) {
      const minAskPrice = candidates[0]?.ask.price ?? getSpotPrice(s, itemId, reqQ);
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need at least $${minAskPrice.toFixed(2)} for 1 ${RESOURCES[itemId].name}.`, 'bad');
      return false;
    }

    if (entry) {
      entry.volume24h += filledQty;
      for (let q = reqQ; q <= maxQ; q++) {
        const qb = q === reqQ ? reqBook : entry.ordersByQuality?.[q];
        if (!qb) continue;
        qb.asks = qb.asks.filter((a) => a.qty > 0);
        qb.asks.sort(compareBookAsksOldestFirst);
        if (q === 0) {
          entry.asks = qb.asks.map((a) => ({ ...a }));
        }
      }
      if (entry.asks.length === 0) {
        const fresh = buildOrderBook(
          entry.price,
          Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, RESOURCES[itemId].basePrice))))
        );
        entry.asks = fresh.asks;
      }
      if (reqBook.asks.length === 0) {
        const freshQ = buildOrderBook(
          reqBook.lastPrice,
          Math.max(8, Math.round(500 / Math.sqrt(Math.max(0.25, RESOURCES[itemId].basePrice)) / (1 + reqQ * 0.35)))
        );
        reqBook.asks = freshQ.asks.map((a) => ({ ...a, quality: reqQ }));
        if (reqQ === 0) {
          entry.asks = reqBook.asks.map((a) => ({ ...a }));
        }
      }
      // ECON-02: Value-scaled price impact clamped to shared stability band
      const liquidityUsd = Math.max(25000, RESOURCES[itemId].basePrice * 18000);
      const impact = Math.min(MARKET_MAX_TICK_MOVE_PCT, totalCost / liquidityUsd);
      if (reqQ === 0) {
        entry.price = round2(Math.min(RESOURCES[itemId].basePrice * MARKET_PRICE_CEIL_MULT, entry.price * (1 + impact)));
        reqBook.lastPrice = entry.price;
      } else {
        const baseQ = getSpotPrice(s, itemId, 0) * (1 + Math.log1p(reqQ * 0.45) * 0.22 + reqQ * 0.03);
        reqBook.lastPrice = round2(Math.min(baseQ * MARKET_PRICE_CEIL_MULT, reqBook.lastPrice * (1 + impact * 1.25)));
      }
    }
  }

  const avgPrice = round2(totalCost / Math.max(1, filledQty));
  const qLabel = supportsQ ? ` Q${reqQ}+` : '';
  recordTransaction(s, 'trade', `Bought ${filledQty} ${RESOURCES[itemId].name}${qLabel}`, -totalCost, itemId, filledQty, {
    quality: reqQ,
    unitPrice: avgPrice,
  });
  recordPlayerExchangeImpact(s, {
    action: 'buy',
    itemId,
    quality: reqQ,
    qty: filledQty,
    price: avgPrice,
    reason: `Player bought ${filledQty} ${RESOURCES[itemId].name}${qLabel} @ avg $${avgPrice.toFixed(2)}${rem > 0 ? ` (${rem} unfilled)` : ''}`,
  });
  cb?.onSfx?.('cash');
  const reserveNote = reserveFilledQty > 0 ? ` · ${reserveFilledQty.toLocaleString()} from Central Reserve` : '';
  cb?.onToast?.(
    rem > 0
      ? `Bought ${filledQty}/${count} ${RESOURCES[itemId].name}${qLabel} for $${totalCost.toLocaleString()}${reserveNote} (${rem} unfilled — low cash or asks depleted).`
      : `Bought ${filledQty} ${RESOURCES[itemId].name}${qLabel} for $${totalCost.toLocaleString()}${reserveNote} (0% buyer fee).`,
    'good'
  );
  checkOnboarding(s, 'tradedSpot', cb);
  checkAchievements(s, cb);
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
  quality = sanitizeItemQuality(itemId, quality);
  const count = Math.max(1, Math.floor(qty));
  if (NON_EXCHANGEABLE_ITEMS.has(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} cannot be traded on the Exchange (use Sales Office or Contracts).`, 'warn');
    return false;
  }
  if (isInventoryLocked(s, itemId, quality)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} (Q${quality}) is locked in Warehouse. Unlock it before selling.`, 'warn');
    return false;
  }
  const transportNeed = getTransportCost(itemId, count, false);
  const transportHave = Math.floor(getStockQty(s, 'transport', 0));
  if (transportNeed > 0 && transportNeed > transportHave && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need ${transportNeed.toLocaleString()} Transport units in Warehouse to sell on the Exchange (have ${transportHave.toLocaleString()}).`,
      'bad'
    );
    return false;
  }

  const res = consumeInventoryExact(s, itemId, quality, count);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Insufficient ${RESOURCES[itemId].name} (Q${quality}) to sell.`, 'bad');
    return false;
  }
  const usedTransport = transportNeed > 0 ? Math.min(transportNeed, transportHave) : 0;
  if (usedTransport > 0) {
    consumeInventoryAnyQuality(s, 'transport', usedTransport);
  }
  const transportValueUsed = round2(usedTransport * (s.market.transport?.price ?? 0.37));
  if (transportValueUsed > 0) {
    s.accounting.transportCosts = round2(s.accounting.transportCosts + transportValueUsed);
  }

  if (LEGACY_ITEM_IDS.has(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} is a legacy item and cannot be newly listed on the Exchange.`, 'warn');
    return false;
  }
  const spot = getSpotPrice(s, itemId, quality);
  const unitPrice = round2(customPrice ? Math.max(0.05, customPrice) : spot);
  const feeRate = getMarketFeeRate(s);
  const qBook = getQualityOrderBook(s, itemId, quality);
  // D-22: Match sell order against existing buy bids priced >= unitPrice first
  let filledQty = 0;
  let filledGross = 0;
  if (qBook.bids.length > 0) {
    qBook.bids.sort(compareBookBidsOldestFirst);
    for (let i = 0; i < qBook.bids.length && filledQty < count; ) {
      const bid = qBook.bids[i];
      if (bid.price < unitPrice) break;
      const take = Math.min(count - filledQty, bid.qty);
      filledQty += take;
      filledGross = round2(filledGross + take * bid.price);
      bid.qty -= take;
      if (bid.qty <= 0) qBook.bids.splice(i, 1);
      else i += 1;
    }
  }
  const remQty = count - filledQty;
  const filledFee = round2(filledGross * feeRate);
  const filledTr = count > 0 ? Math.round((usedTransport * filledQty) / count) : 0;
  const remTr = usedTransport - filledTr;
  const trUnitBasis = usedTransport > 0 ? round2(transportValueUsed / usedTransport) : round2(s.market.transport?.price ?? 0.37);

  // Post any unmatched remainder as an OPEN limit ask order on the Exchange
  if (remQty > 0) {
    const openCount = s.exchangeOrders.filter((o) => o.status === 'OPEN').length;
    const limit = getOpenExchangeOrderLimit(s.playerLevel);
    if (filledQty === 0 && openCount >= limit) {
      addInventory(s, itemId, quality, count, res.costBasis / count);
      if (usedTransport > 0) addInventory(s, 'transport', 0, usedTransport, trUnitBasis);
      cb?.onSfx?.('error');
      cb?.onToast?.(`Open Exchange order limit reached (${openCount}/${limit} at Lv.${s.playerLevel}).`, 'warn');
      return false;
    }
    if (openCount < limit) {
      const remGross = round2(remQty * unitPrice);
      const remFee = round2(remGross * feeRate);
      const order: ExchangeOrder = {
        id: `ORD-${s.nextOrderSeq++}`,
        type: 'SELL',
        itemId,
        quality,
        quantity: remQty,
        unitPrice,
        feePaid: remFee,
        transportReserved: remTr,
        transportUnitCostBasis: trUnitBasis,
        createdTotalHours: s.totalHours,
        feeRefundableAtTotalHours: s.totalHours + EXCHANGE_FEE_REFUND_DELAY_HOURS,
        expiresAtTotalHours: s.totalHours + 168,
        status: 'OPEN',
      };
      s.exchangeOrders.unshift(order);
      s.accounting.marketFees = round2(s.accounting.marketFees + remFee);
      deductCash(s, remFee);
      qBook.asks.push({
        price: unitPrice,
        qty: remQty,
        seller: s.companyName,
        quality,
        createdTotalHours: s.totalHours,
        seq: s.nextOrderSeq,
      });
      qBook.asks.sort(compareBookAsksOldestFirst);
      if (filledQty === 0) {
        recordPlayerExchangeImpact(s, {
          action: 'sell',
          itemId,
          quality,
          qty: remQty,
          price: unitPrice,
          feeUsd: remFee,
          reason: `Player listed Sell Order ${order.id}: ${remQty} ${RESOURCES[itemId].name} Q${quality} @ $${unitPrice.toFixed(2)}`,
        });
        cb?.onSfx?.('click');
        cb?.onToast?.(
          `Listed Sell Order ${order.id}: ${remQty} ${RESOURCES[itemId].name} Q${quality} @ $${unitPrice.toFixed(2)} (fee refunds after 48h on cancel).`,
          'info'
        );
        return true;
      }
    } else {
      // Order book limit reached after partial bid fill: return unfilled stock & transport
      addInventory(s, itemId, quality, remQty, res.costBasis / count);
      if (remTr > 0) addInventory(s, 'transport', 0, remTr, trUnitBasis);
    }
  }

  // Book proceeds strictly for the immediately filled portion against live bids
  if (filledQty > 0) {
    const filledCostBasis = round2((res.costBasis * filledQty) / count);
    const filledTrCost = round2(filledTr * trUnitBasis);
    const proceeds = round2(filledGross - filledFee);
    s.cash = round2(s.cash + proceeds);
    s.dailyRevenue = round2(s.dailyRevenue + proceeds);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + proceeds);
    s.lifetimeProfit = round2(s.lifetimeProfit + (proceeds - filledCostBasis - filledTrCost));
    s.accounting.exchangeRevenue = round2(s.accounting.exchangeRevenue + filledGross);
    s.accounting.marketFees = round2(s.accounting.marketFees + filledFee);
    s.accounting.cogs = round2(s.accounting.cogs + filledCostBasis);

    const entry = s.market[itemId];
    if (entry) {
      entry.volume24h += filledQty;
      const liquidityUsd = Math.max(25000, RESOURCES[itemId].basePrice * 18000);
      const impact = Math.min(MARKET_MAX_TICK_MOVE_PCT, filledGross / liquidityUsd);
      if (quality === 0) {
        entry.price = round2(
          Math.max(RESOURCES[itemId].basePrice * MARKET_PRICE_FLOOR_MULT, entry.price * (1 - impact))
        );
        qBook.lastPrice = entry.price;
      } else {
        const baseQ = getSpotPrice(s, itemId, 0) * (1 + Math.log1p(quality * 0.45) * 0.22 + quality * 0.03);
        qBook.lastPrice = round2(Math.max(baseQ * MARKET_PRICE_FLOOR_MULT, qBook.lastPrice * (1 - impact * 1.25)));
      }
    }

    const avgSellPrice = filledQty > 0 ? round2(filledGross / filledQty) : unitPrice;
    recordTransaction(s, 'trade', `${RESOURCES[itemId].name} market order filled`, filledGross, itemId, filledQty, {
      quality,
      unitPrice: avgSellPrice,
    });
    if (filledFee >= 0.01) {
      recordTransaction(s, 'expense', `Market fees selling ${RESOURCES[itemId].name}`, -filledFee, itemId, filledQty, {
        quality,
      });
    }
    cb?.onSfx?.('cash');
    cb?.onToast?.(
      remQty > 0
        ? `Matched ${filledQty} @ bid ($${proceeds.toLocaleString()} net); listed remaining ${remQty} as OPEN ask.`
        : `Sold ${filledQty} ${RESOURCES[itemId].name} (Q${quality}) for $${proceeds.toLocaleString()}${filledTr > 0 ? ` (${filledTr} tr)` : ''}.`,
      'good'
    );
    checkOnboarding(s, 'tradedSpot', cb);
    checkAchievements(s, cb);
  }
  recordPlayerExchangeImpact(s, {
    action: 'sell',
    itemId,
    quality,
    qty: count,
    price: unitPrice,
    feeUsd: round2(count * unitPrice * feeRate),
    reason: `Player sold/listed ${count} ${RESOURCES[itemId].name} Q${quality} @ $${unitPrice.toFixed(2)}`,
  });
  return true;
}

// ---------- Aspect 5: Limit Buy/Sell Orders & Escrow Cancel ----------

export function placeExchangeBuyOrder(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  qty: number,
  unitPrice: number,
  cb?: SimCallbacks
): boolean {
  quality = sanitizeItemQuality(itemId, quality);
  if (s.playerLevel < BUY_ORDER_UNLOCK_LEVEL) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Limit Buy Orders unlock at Company Level ${BUY_ORDER_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  if (NON_EXCHANGEABLE_ITEMS.has(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Aerospace end products cannot be traded on the Exchange.`, 'warn');
    return false;
  }
  const count = Math.max(1, Math.floor(qty));
  const totalCash = round2(count * unitPrice);
  if (!hasEnoughBoosts(s, BUY_ORDER_BOOST_COST)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${BUY_ORDER_BOOST_COST} Sim Boost to post a Buy Order.`, 'bad');
    return false;
  }
  if (!hasEnoughCash(s, totalCash)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${totalCash.toLocaleString()} cash to escrow Buy Order.`, 'bad');
    return false;
  }
  const openCount = s.exchangeOrders.filter((o) => o.status === 'OPEN').length;
  const limit = getOpenExchangeOrderLimit(s.playerLevel);
  if (openCount >= limit) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Open Exchange order limit reached (${openCount}/${limit} at Lv.${s.playerLevel}).`, 'warn');
    return false;
  }
  spendBoosts(s, BUY_ORDER_BOOST_COST);
  deductCash(s, totalCash);
  const order: ExchangeOrder = {
    id: `ORD-${s.nextOrderSeq++}`,
    type: 'BUY',
    itemId,
    quality,
    quantity: count,
    unitPrice: round2(unitPrice),
    feePaid: 0,
    transportReserved: 0,
    createdTotalHours: s.totalHours,
    feeRefundableAtTotalHours: s.totalHours,
    expiresAtTotalHours: s.totalHours + 168,
    status: 'OPEN',
  };
  s.exchangeOrders.unshift(order);
  recordPlayerExchangeImpact(s, {
    action: 'place_buy_order',
    itemId,
    quality,
    qty: count,
    price: order.unitPrice,
    reason: `Player posted Buy Order ${order.id}: ${count} ${RESOURCES[itemId]?.name ?? itemId} Q${quality} @ $${order.unitPrice.toFixed(2)}`,
  });
  cb?.onSfx?.('click');
  cb?.onToast?.(`Posted Buy Order ${order.id}: ${count} ${RESOURCES[itemId]?.name} @ $${order.unitPrice}.`, 'info');
  return true;
}

export function cancelExchangeOrder(s: GameState, orderId: string, cb?: SimCallbacks): void {
  const ord = s.exchangeOrders.find((o) => o.id === orderId && o.status === 'OPEN');
  if (!ord) return;
  ord.status = 'CANCELLED';
  const age = Math.max(0, Math.round(s.totalHours - ord.createdTotalHours));
  if (ord.type === 'BUY') {
    const refund = round2(ord.quantity * ord.unitPrice);
    s.cash = round2(s.cash + refund);
    recordPlayerExchangeImpact(s, {
      action: 'cancel_order',
      itemId: ord.itemId,
      quality: ord.quality,
      qty: ord.quantity,
      price: ord.unitPrice,
      reason: `Player cancelled Buy Order ${ord.id} after ${age}h`,
    });
    cb?.onToast?.(`Cancelled Buy Order ${ord.id}: refunded $${refund.toLocaleString()}.`, 'info');
  } else {
    addInventory(s, ord.itemId, ord.quality, ord.quantity, ord.unitPrice);
    // CMP-081: Refund exact transport unit cost basis reserved at listing time
    if (ord.transportReserved > 0) {
      addInventory(s, 'transport', 0, ord.transportReserved, ord.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37));
    }
    const feeReady = s.totalHours >= ord.feeRefundableAtTotalHours;
    if (feeReady && ord.feePaid > 0) {
      s.cash = round2(s.cash + ord.feePaid);
    }
    recordPlayerExchangeImpact(s, {
      action: 'cancel_order',
      itemId: ord.itemId,
      quality: ord.quality,
      qty: ord.quantity,
      price: ord.unitPrice,
      feeUsd: ord.feePaid,
      reason: feeReady
        ? `Player cancelled Sell Order ${ord.id} after ${age}h (>=48h, $${ord.feePaid.toFixed(2)} fee refunded)`
        : `Player cancelled Sell Order ${ord.id} after ${age}h (<48h, $${ord.feePaid.toFixed(2)} fee forfeited)`,
    });
    cb?.onToast?.(
      feeReady
        ? `Cancelled ${ord.id}. Goods & fee refunded.`
        : `Cancelled ${ord.id}. Goods returned (fee refunds after 48h delay).`,
      'info'
    );
  }
  cb?.onSfx?.('click');
}

export function cancelOutgoingContract(s: GameState, contractId: string, cb?: SimCallbacks): void {
  const idx = s.contracts.findIndex((c) => c.id === contractId && c.status === 'pending_outgoing');
  if (idx < 0) return;
  const c = s.contracts[idx];
  if (c.escrowedQty && c.escrowedQty > 0) {
    addInventory(s, c.itemId, c.quality, c.escrowedQty, c.escrowedUnitCost ?? getSpotPrice(s, c.itemId, c.quality));
    c.escrowedQty = 0;
    c.escrowedUnitCost = undefined;
  }
  if (c.transportReserved && c.transportReserved > 0) {
    const trUnitCost = c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37);
    addInventory(s, 'transport', 0, c.transportReserved, trUnitCost);
    c.transportReserved = 0;
    c.transportUnitCostBasis = undefined;
  }
  c.status = 'declined';
  s.contracts.splice(idx, 1);
  s.contractHistory.unshift(c);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Cancelled outgoing contract ${c.id} (escrowed goods & transport returned).`, 'info');
}

// ---------- Aspect 10: Corporate Bonds Actions ----------

export function issueBond(
  s: GameState,
  principal: number,
  cb?: SimCallbacks,
  ratePct?: number
): boolean {
  if (s.playerLevel < BONDS_UNLOCK_LEVEL) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Corporate Bonds unlock at Company Level ${BONDS_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  // CMP-044: Bonds strictly in $5,000 increments, 0.50%-2.00%/d coupon, fixed 14d call lock
  const amt = Math.max(BOND_INCREMENT_USD, Math.round(principal / BOND_INCREMENT_USD) * BOND_INCREMENT_USD);
  // D-25: Align bond BV cap ratio with the 80% scrap collateral floor in demolishBuilding()
  const maxAllowed = Math.max(0, Math.floor((getBuildingValue(s) * 0.8) / BOND_INCREMENT_USD) * BOND_INCREMENT_USD);
  const currentDebt = getBondsSoldTotal(s);
  if (currentDebt + amt > maxAllowed) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Max total bond issuance based on Building Value (80% collateral cap) is $${maxAllowed.toLocaleString()}.`, 'bad');
    return false;
  }
  const cr = getCreditRating(s);
  const finalRate =
    typeof ratePct === 'number' && Number.isFinite(ratePct)
      ? Math.max(BOND_MIN_RATE_PCT, Math.min(BOND_MAX_RATE_PCT, Math.round(ratePct * 100) / 100))
      : Math.max(BOND_MIN_RATE_PCT, Math.min(BOND_MAX_RATE_PCT, cr.fairRatePct));
  // D-59: Remove no-op maturityDays ternary — Sim Companies bonds use fixed 14-day maturity
  const finalMaturity = BOND_MATURITY_DAYS;
  s.issuedBonds.push({
    id: `BND-${s.nextBondSeq++}`,
    principal: amt,
    dailyRatePct: finalRate,
    issuedDay: s.day,
    maturityCallDay: s.day + finalMaturity,
    ratingAtIssue: cr.rating,
  });
  s.cash = round2(s.cash + amt);
  recordTransaction(s, 'bond', `Issued bond $${amt.toLocaleString()} @ ${finalRate}%/d (${finalMaturity}d)`, amt);
  checkAchievements(s, cb);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`Issued $${amt.toLocaleString()} bond at ${finalRate}%/day (${cr.rating}, callable Day ${s.day + finalMaturity}).`, 'good');
  return true;
}

export function callIssuedBond(s: GameState, bondId: string, cb?: SimCallbacks): boolean {
  const idx = s.issuedBonds.findIndex((b) => b.id === bondId);
  if (idx < 0) return false;
  const b = s.issuedBonds[idx];
  if (s.day < b.maturityCallDay) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Bond ${b.id} locked until Day ${b.maturityCallDay}.`, 'warn');
    return false;
  }
  if (!hasEnoughCash(s, b.principal)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${b.principal.toLocaleString()} to call bond ${b.id}.`, 'bad');
    return false;
  }
  deductCash(s, b.principal);
  s.issuedBonds.splice(idx, 1);
  recordTransaction(s, 'bond', `Called issued bond ${b.id}`, -b.principal);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Called bond ${b.id} (-$${b.principal.toLocaleString()}).`, 'info');
  return true;
}

export function buyNpcBond(
  s: GameState,
  issuerName: string,
  principal: number,
  ratePct: number,
  rating: CreditRating,
  cb?: SimCallbacks
): boolean {
  if (s.playerLevel < BONDS_UNLOCK_LEVEL) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Corporate Bonds unlock at Company Level ${BONDS_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  const amt = Math.max(BOND_INCREMENT_USD, Math.round(principal / BOND_INCREMENT_USD) * BOND_INCREMENT_USD);
  const nw = getNetWorth(s);
  // CMP-069: Single-issuer investor cap via getMaxBondInvestorPct()
  const capPct = getMaxBondInvestorPct(s.playerLevel);
  const maxSingle = Math.max(BOND_INCREMENT_USD, Math.floor((nw * capPct) / BOND_INCREMENT_USD) * BOND_INCREMENT_USD);
  if (amt > maxSingle) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Single-issuer cap at Lv.${s.playerLevel} is ${(capPct * 100).toFixed(0)}% of NW ($${maxSingle.toLocaleString()}).`, 'warn');
    return false;
  }
  if (!hasEnoughCash(s, amt)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${amt.toLocaleString()} to purchase bond.`, 'bad');
    return false;
  }
  deductCash(s, amt);
  s.purchasedBonds.push({
    id: `INV-${s.nextBondSeq++}`,
    issuerName,
    principal: amt,
    dailyRatePct: ratePct,
    purchasedDay: s.day,
    rating,
  });
  recordTransaction(s, 'bond', `Purchased ${issuerName} bond (${rating})`, -amt);
  checkAchievements(s, cb);
  cb?.onSfx?.('contract');
  cb?.onToast?.(`Purchased $${amt.toLocaleString()} bond from ${issuerName} (${ratePct}%/day).`, 'good');
  return true;
}

// ---------- Aspect 11: Sales Office, Restaurant & Recreation Actions ----------

export function startSalesOfficeSearch(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || plot.buildingType !== 'sales_offices' || plot.inAuction) return false;
  if (!plot.salesOffice) {
    plot.salesOffice = { searching: false, searchHoursElapsed: 0, searchHoursTotal: 47, orders: [] };
  }
  if (plot.salesOffice.searching) return false;
  // D-18 & D-62: Exact formula (1 - salesSpeed) accrued hourly instead of upfront 47h deduction
  const hourlyWageCost = round2(getEffectiveHourlyWage(s, plot) * Math.max(0.1, 1 - getRetailSpeedBonusFraction(s)));
  if (!hasEnoughCash(s, hourlyWageCost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need at least $${Math.ceil(hourlyWageCost).toLocaleString()} cash to start Sales Office search wages.`, 'bad');
    return false;
  }
  plot.salesOffice.searching = true;
  plot.salesOffice.searchHoursElapsed = 0;
  plot.salesOffice.searchHoursTotal = 47;
  plot.salesOffice.searchWageCostPerHr = hourlyWageCost;
  plot.salesOffice.searchWagesPaid = 0;
  const estTotal = Math.round(hourlyWageCost * 47);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Sales Office started 47h search (est. ~$${estTotal.toLocaleString()} accrued hourly).`, 'info');
  return true;
}

export function deliverSalesOfficeOrder(s: GameState, plotIndex: number, orderId: string, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  const so = plot?.salesOffice;
  if (!plot || !so) return false;
  const ord = so.orders.find((o) => o.id === orderId && o.status === 'open');
  if (!ord) return false;
  const res = consumeInventoryExact(s, ord.itemId, ord.quality, ord.qty);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${ord.qty} ${RESOURCES[ord.itemId]?.name ?? ord.itemId} (Q${ord.quality}) to deliver.`, 'bad');
    return false;
  }
  const payout = round2(ord.qty * ord.rewardPerUnit);
  s.cash = round2(s.cash + payout);
  s.accounting.contractRevenue = round2(s.accounting.contractRevenue + payout);
  s.dailyRevenue = round2(s.dailyRevenue + payout);
  s.lifetimeRevenue = round2(s.lifetimeRevenue + payout);
  ord.status = 'delivered';
  s.totalContractsCompleted = (s.totalContractsCompleted ?? 0) + 1;
  recordTransaction(s, 'revenue', `Sales Office delivery: ${ord.qty} ${RESOURCES[ord.itemId]?.name ?? ord.itemId}`, payout, ord.itemId, ord.qty);
  // Aspect 8: 564 / sales_office_level XP per delivered order
  const xp = Math.round(564 / Math.max(1, plot.level));
  grantPlayerXp(s, xp, cb);
  checkAchievements(s, cb);
  checkCertificates(s, cb);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`Delivered Aerospace order (+$${payout.toLocaleString()}, +${xp} XP)!`, 'good');
  return true;
}

export function rejectSalesOfficeOrder(s: GameState, plotIndex: number, orderId: string, cb?: SimCallbacks): void {
  const so = s.plots[plotIndex]?.salesOffice;
  if (!so) return;
  const ord = so.orders.find((o) => o.id === orderId && o.status === 'open');
  if (ord) {
    ord.status = 'rejected';
    cb?.onSfx?.('click');
  }
}

export function startRestaurantCycle(
  s: GameState,
  plotIndex: number,
  menuPrice: number,
  saladItem: ResourceId,
  mainItem: ResourceId,
  drinkItem: ResourceId,
  qualityMode: 'low' | 'high',
  autoRenew: boolean,
  cb?: SimCallbacks
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || plot.buildingType !== 'restaurant' || plot.inAuction) return false;
  if (!plot.restaurant) {
    plot.restaurant = {
      style: 'economy',
      rating: 0,
      activeCycle: false,
      cycleHoursElapsed: 0,
      cycleHoursTotal: 12,
      expectedRevenue: 0,
      lastOccupancyPct: 0,
      menu: { saladItemId: saladItem, mainItemId: mainItem, drinkItemId: drinkItem, menuPrice: Math.max(60, Math.min(350, menuPrice)), qualityMode, autoRenew },
    };
  }
  const rest = plot.restaurant;
  if (rest.activeCycle || rest.reconstructingTo) return false;
  const clampedPrice = Math.max(60, Math.min(350, Math.round(menuPrice)));
  const seats = (rest.style === 'economy' ? 1000 : 500) * Math.max(1, plot.level);
  const itemsNeeded = Math.max(1, Math.ceil(seats / 25));
  const wages = Math.round(getEffectiveHourlyWage(s, plot) * 12);
  // D-61: Guard cash for 12h wages BEFORE consuming food
  if (!hasEnoughCash(s, wages)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${wages.toLocaleString()} cash to cover 12h restaurant wages.`, 'bad');
    return false;
  }
  // D-61: Validate total available inventory and consume strictly honoring qualityMode ('high' vs 'low')
  const menuIds = [saladItem, mainItem, drinkItem];
  for (const id of menuIds) {
    const avail = s.inventory
      .filter((l) => l.itemId === id && !l.isBlocked)
      .reduce((acc, l) => acc + l.qty, 0);
    if (avail < itemsNeeded) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need ${itemsNeeded} ${RESOURCES[id]?.name ?? id} unblocked in Warehouse to start 12h cycle.`, 'bad');
      return false;
    }
  }
  // D-19: Record exact consumed (itemId, quality, qty, unitCost) lots for quality-preserving return
  const consumedLots: Array<{ itemId: ResourceId; quality: number; qty: number; unitCost: number }> = [];
  let weightedQSum = 0;
  let totalQtyConsumed = 0;
  for (const id of menuIds) {
    let rem = itemsNeeded;
    const lots = s.inventory
      .filter((l) => l.itemId === id && !l.isBlocked && l.qty > 0)
      .sort((a, b) => (qualityMode === 'high' ? b.quality - a.quality : a.quality - b.quality));
    for (const lot of lots) {
      if (rem <= 0) break;
      const take = Math.min(lot.qty, rem);
      lot.qty = round2(lot.qty - take);
      consumedLots.push({ itemId: id, quality: lot.quality, qty: take, unitCost: lot.avgCost });
      weightedQSum += lot.quality * take;
      totalQtyConsumed += take;
      rem = round2(rem - take);
    }
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0.001);
  deductCash(s, wages);
  s.accounting.wagesExpense = round2(s.accounting.wagesExpense + wages);
  rest.menu = { saladItemId: saladItem, mainItemId: mainItem, drinkItemId: drinkItem, menuPrice: clampedPrice, qualityMode, autoRenew };
  rest.consumedLots = consumedLots;

  // D-30: Uncommon menu item bonus (Dec 7, 2026 Phase One)
  const commonSalad: string[] = ['salad', 'apples'];
  const commonMain: string[] = ['bread', 'pasta'];
  const commonDrink: string[] = ['water', 'coffee'];
  const uncommonCount =
    (!commonSalad.includes(saladItem) ? 1 : 0) +
    (!commonMain.includes(mainItem) ? 1 : 0) +
    (!commonDrink.includes(drinkItem) ? 1 : 0);
  const avgMenuQ = totalQtyConsumed > 0 ? weightedQSum / totalQtyConsumed : 0;

  const cmoBoost = 1 + getEffectiveCommunicationSkill(s) * 0.0075; // 0.75% per skill (Dec 2026 Phase 2)
  const styleBonus = rest.style === 'luxury' ? 1.18 : 1.0;
  const salesBonus = getRetailSpeedBonusFraction(s) * 0.02;
  const effRating = Math.min(5, (rest.rating + salesBonus + avgMenuQ * 0.12 + uncommonCount * 0.08) * cmoBoost * styleBonus + 0.8);
  const occPct = Math.min(98, Math.max(18, Math.round(78 + effRating * 8 - (clampedPrice - 120) * 0.22)));
  rest.lastOccupancyPct = occPct;
  rest.expectedRevenue = round2(seats * (occPct / 100) * clampedPrice * 0.14);
  rest.activeCycle = true;
  rest.cycleHoursElapsed = 0;
  rest.cycleHoursTotal = 12;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Restaurant open for 12h (non-cancellable, avg Q${avgMenuQ.toFixed(1)}, ${uncommonCount} uncommon). Est. occ: ${occPct}%.`, 'info');
  return true;
}

export function reconstructRestaurantStyle(s: GameState, plotIndex: number, cb?: SimCallbacks): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || plot.buildingType !== 'restaurant' || !plot.restaurant) return false;
  const rest = plot.restaurant;
  if (rest.activeCycle || rest.reconstructingTo) return false;
  const target: 'economy' | 'luxury' = rest.style === 'economy' ? 'luxury' : 'economy';
  const bv = plot.level * 3450 * Math.max(1, BUILDINGS.restaurant?.constructionUnits ?? 4);
  const cost = Math.round(bv * 0.15); // Dec 7, 2026 update: 15% of BV (was 50%)
  if (!hasEnoughCash(s, cost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${cost.toLocaleString()} (15% of BV) to reconstruct seating.`, 'bad');
    return false;
  }
  deductCash(s, cost);
  s.accounting.constructionLoss = round2(s.accounting.constructionLoss + cost);
  rest.reconstructingTo = target;
  rest.reconstructHoursElapsed = 0;
  rest.reconstructHoursTotal = Math.max(1, plot.level); // 1h per level
  cb?.onSfx?.('build');
  cb?.onToast?.(`Reconstructing restaurant to ${target} (${plot.level}h).`, 'info');
  return true;
}

export function toggleRecreationAutoRenew(s: GameState, plotIndex: number, cb?: SimCallbacks): void {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType || !RECREATION_BUILDINGS.has(plot.buildingType)) return;
  if (!plot.recreation) {
    plot.recreation = { cycleHoursElapsed: 0, cycleHoursTotal: RECREATION_CYCLE_HOURS, autoRenew: true, active: true };
  } else {
    plot.recreation.autoRenew = !plot.recreation.autoRenew;
  }
  cb?.onSfx?.('click');
}

export function trainExecutive(
  s: GameState,
  role: ExecutiveRole,
  cb?: SimCallbacks,
  course?: keyof ExecutiveSkills
): boolean {
  const ex = s.executives[role];
  if (!ex) return false;
  // D-57: Executives on strike cannot attend training seminars
  if (ex.onStrike) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${ex.name} is on strike and cannot attend training until paid.`, 'warn');
    return false;
  }
  if ((ex.trainingsUsed ?? 0) >= EXEC_MAX_TRAININGS) {
    cb?.onToast?.(`${ex.name} already completed max ${EXEC_MAX_TRAININGS} trainings.`, 'warn');
    return false;
  }
  if ((ex.trainingHoursLeft ?? 0) > 0) return false;
  if (!hasEnoughCash(s, EXEC_TRAINING_COST_USD)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${EXEC_TRAINING_COST_USD.toLocaleString()} for executive training.`, 'bad');
    return false;
  }
  const chosenCourse: keyof ExecutiveSkills =
    course ??
    (role === 'COO' ? 'management' : role === 'CFO' ? 'accounting' : role === 'CMO' ? 'communication' : 'science');
  const courseToRole: Record<keyof ExecutiveSkills, ExecutiveRole> = {
    management: 'COO',
    accounting: 'CFO',
    communication: 'CMO',
    science: 'CTO',
  };
  deductCash(s, EXEC_TRAINING_COST_USD);
  // D-57: Book seminar spend separately under trainingExpense instead of executiveSalaries
  s.accounting.trainingExpense = round2((s.accounting.trainingExpense ?? 0) + EXEC_TRAINING_COST_USD);
  ex.trainingHoursLeft = EXEC_TRAINING_HOURS;
  ex.trainingCategory = courseToRole[chosenCourse];
  if (!Array.isArray(ex.trainingTimestamps)) ex.trainingTimestamps = [];
  ex.trainingTimestamps.push(s.day);
  if (!s.execTrainingTimestamps) s.execTrainingTimestamps = {};
  if (!s.execTrainingTimestamps[role]) s.execTrainingTimestamps[role] = [];
  s.execTrainingTimestamps[role].push(s.day);
  recordTransaction(s, 'exec', `Training ${ex.name} (${chosenCourse})`, -EXEC_TRAINING_COST_USD);
  s.achievements.trainer = true;
  checkAchievements(s, cb);
  cb?.onSfx?.('research');
  cb?.onToast?.(`Enrolled ${ex.name} in ${chosenCourse.toUpperCase()} seminar (27h, $${EXEC_TRAINING_COST_USD.toLocaleString()}).`, 'info');
  return true;
}

export function unlockExtraStaffSlot(s: GameState, cb?: SimCallbacks): boolean {
  const cost = SIMBOOST_EXTRA_STAFF_SLOTS[s.extraStaffSlots];
  if (!cost) {
    cb?.onToast?.('All extra executive staff slots already unlocked.', 'info');
    return false;
  }
  if (!spendBoosts(s, cost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${cost} Sim Boosts for extra staff slot.`, 'bad');
    return false;
  }
  s.extraStaffSlots += 1;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Unlocked extra executive staff slot (#${s.extraStaffSlots}).`, 'good');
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

export function fulfillContractSale(
  s: GameState,
  c: B2BContract,
  cb?: SimCallbacks
): boolean {
  if (isInventoryLocked(s, c.itemId, c.quality)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[c.itemId]?.name ?? c.itemId} (Q${c.quality}) is locked in Warehouse.`, 'warn');
    return false;
  }
  const total = round2(c.qty * c.unitPrice);
  const trNeed = getTransportCost(c.itemId, c.qty, true);
  const reserved = Math.max(0, Math.floor(c.transportReserved ?? 0));
  const extraTrNeed = Math.max(0, trNeed - reserved);
  const trHave = Math.floor(getStockQty(s, 'transport', 0));
  if (extraTrNeed > 0 && extraTrNeed > trHave && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need ${trNeed.toLocaleString()} Transport units in Warehouse to deliver ${c.id} (have ${(trHave + reserved).toLocaleString()}).`,
      'bad'
    );
    return false;
  }

  const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need ${c.qty} ${RESOURCES[c.itemId].name} (Q${c.quality}) in Warehouse to fulfill ${c.id}.`,
      'bad'
    );
    return false;
  }
  const consumeExtra = extraTrNeed > 0 ? Math.min(extraTrNeed, trHave) : 0;
  let extraTrCost = 0;
  if (consumeExtra > 0) {
    const trRes = consumeInventoryAnyQuality(s, 'transport', consumeExtra);
    extraTrCost = trRes.costBasis;
  }
  const reservedCost = reserved > 0 ? reserved * (c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37)) : 0;
  const trCostVal = round2(reservedCost + extraTrCost);
  if (trCostVal > 0) {
    s.accounting.transportCosts = round2(s.accounting.transportCosts + trCostVal);
  }
  c.transportReserved = 0;
  c.transportUnitCostBasis = undefined;

  s.cash = round2(s.cash + total);
  s.dailyRevenue = round2(s.dailyRevenue + total);
  s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
  s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis - trCostVal));
  s.accounting.contractRevenue = round2(s.accounting.contractRevenue + total);
  s.accounting.cogs = round2(s.accounting.cogs + res.costBasis);
  return true;
}

export function acceptIncomingContract(s: GameState, contractId: string, cb?: SimCallbacks): boolean {
  const idx = s.contracts.findIndex((c) => c.id === contractId && c.status === 'incoming');
  if (idx < 0) return false;
  const c = s.contracts[idx];
  const total = round2(c.qty * c.unitPrice);

  if (c.direction === 'buy_from_player') {
    const trNeed = getTransportCost(c.itemId, c.qty, true);
    if (!fulfillContractSale(s, c, cb)) return false;
    cb?.onToast?.(`Fulfilled B2B ${c.id}: +$${total.toLocaleString()} (0% fee, ${trNeed} tr)!`, 'good');
  } else {
    if (!hasEnoughCash(s, total)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${total.toLocaleString()} to accept ${c.id}.`, 'bad');
      return false;
    }
    deductCash(s, total);
    addInventory(s, c.itemId, c.quality, c.qty, c.unitPrice);
    cb?.onToast?.(`Purchased ${c.qty} ${RESOURCES[c.itemId].name} via B2B ${c.id}!`, 'good');
  }

  c.status = 'completed';
  s.contracts.splice(idx, 1);
  s.contractHistory.unshift(c);
  if (s.contractHistory.length > 25) s.contractHistory.pop();
  s.lastPartnerContractPrice[`${c.partnerId}:${c.itemId}:${c.quality}`] = c.unitPrice;
  s.totalContractsCompleted = (s.totalContractsCompleted ?? 0) + 1;
  recordTransaction(
    s,
    'trade',
    `Contract ${c.id}: ${c.direction === 'buy_from_player' ? 'Sold' : 'Bought'} ${c.qty} ${RESOURCES[c.itemId].name}`,
    c.direction === 'buy_from_player' ? total : -total,
    c.itemId,
    c.qty
  );

  // CMP-076: B2B contract sales award NO player XP
  checkAchievements(s, cb);
  checkCertificates(s, cb);
  cb?.onSfx?.('contract');
  checkOnboarding(s, 'signedContract', cb);
  return true;
}

export function declineContract(s: GameState, contractId: string, cb?: SimCallbacks): void {
  const idx = s.contracts.findIndex((c) => c.id === contractId);
  if (idx < 0) return;
  const c = s.contracts[idx];
  if (c.escrowedQty && c.escrowedQty > 0) {
    addInventory(s, c.itemId, c.quality, c.escrowedQty, c.escrowedUnitCost ?? getSpotPrice(s, c.itemId, c.quality));
    c.escrowedQty = 0;
    c.escrowedUnitCost = undefined;
  }
  if (c.transportReserved && c.transportReserved > 0) {
    addInventory(s, 'transport', 0, c.transportReserved, c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37));
    c.transportReserved = 0;
    c.transportUnitCostBasis = undefined;
  }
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
  quality = sanitizeItemQuality(itemId, quality);
  // D-55: Enforce CONTRACT_UNLOCK_LEVEL (Lv.5) on outgoing contracts
  if (s.playerLevel < CONTRACT_UNLOCK_LEVEL && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`B2B Contracts unlock at Company Level ${CONTRACT_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  const count = Math.max(1, Math.floor(qty));
  const price = Math.max(0.05, round2(unitPrice));
  let escrowedQty = 0;
  let escrowedUnitCost: number | undefined;
  let reservedTransport = 0;
  let reservedTransportUnitCost: number | undefined;
  if (direction === 'buy_from_player') {
    if (getLotQty(s, itemId, quality) < count) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Not enough ${RESOURCES[itemId].name} (Q${quality}) in Warehouse.`, 'bad');
      return false;
    }
    const trNeed = getTransportCost(itemId, count, true);
    const trHave = Math.floor(getStockQty(s, 'transport', 0));
    if (trNeed > 0 && trNeed > trHave && !s.devMode) {
      cb?.onSfx?.('error');
      cb?.onToast?.(
        `Need ${trNeed.toLocaleString()} Transport units in Warehouse to send this sell contract (have ${trHave.toLocaleString()}).`,
        'bad'
      );
      return false;
    }
    // D-55: Escrow offered goods to prevent double-selling while contract awaits response
    const goodsEscrow = consumeInventoryExact(s, itemId, quality, count);
    if (!goodsEscrow.ok) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Could not escrow ${RESOURCES[itemId].name} (Q${quality}) for contract.`, 'bad');
      return false;
    }
    escrowedQty = count;
    escrowedUnitCost = round2(goodsEscrow.costBasis / count);
    if (trNeed > 0 && trHave > 0) {
      reservedTransport = Math.min(trNeed, trHave);
      const trRes = consumeInventoryAnyQuality(s, 'transport', reservedTransport);
      reservedTransportUnitCost = reservedTransport > 0 ? round2(trRes.costBasis / reservedTransport) : undefined;
    }
  }
  if (direction === 'sell_to_player' && !hasEnoughCash(s, count * price)) {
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
    expiresInHours: 168, // CMP-083: 7-day outgoing contract expiry
    isOutgoing: true,
    transportReserved: reservedTransport > 0 ? reservedTransport : undefined,
    transportUnitCostBasis: reservedTransportUnitCost,
    escrowedQty: escrowedQty > 0 ? escrowedQty : undefined,
    escrowedUnitCost,
  };
  s.contracts.unshift(offer);
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Sent B2B offer ${id} to partner${escrowedQty > 0 ? ` (${escrowedQty} escrowed)` : ''}${reservedTransport > 0 ? `, ${reservedTransport} tr reserved` : ''}. Awaiting response...`,
    'info'
  );
  return true;
}

function spawnIncomingContract(s: GameState): void {
  // D-71: Do not spawn incoming B2B contracts before Lv.5 unlock
  if (s.playerLevel < CONTRACT_UNLOCK_LEVEL && !s.devMode) return;
  const incomingCount = s.contracts.filter((c) => c.status === 'incoming').length;
  if (incomingCount >= 6) return;
  const partner = PARTNERS[Math.floor(Math.random() * PARTNERS.length)];
  const validItems = partner.preferredItems.filter((id) => Boolean(RESOURCES[id]) && !LEGACY_ITEM_IDS.has(id));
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

// ---------- R&D & Quality (Q0-Q12) & Instant Patent Rolling ----------

export function rollPatents(
  s: GameState,
  itemId: ResourceId,
  units: number,
  cb?: SimCallbacks
): boolean {
  if (!itemSupportsQuality(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} has no quality tiers and cannot be researched.`, 'info');
    return false;
  }
  // D-03: Enforce Level 10 unlock gate on Research & Patents
  if (s.playerLevel < RESEARCH_UNLOCK_LEVEL && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Research & Patents unlock at Company Level ${RESEARCH_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  const currentQ = s.qualityUnlocks[itemId] ?? 0;
  if (currentQ >= 12) {
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} is already at maximum Q12.`, 'info');
    return false;
  }
  const reqResearchId = getRequiredResearchItem(itemId);
  const count = Math.max(1, Math.floor(units));
  const owned = Math.floor(getStockQty(s, reqResearchId, 0));
  if (owned < count) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need ${count} ${RESOURCES[reqResearchId]?.name ?? reqResearchId} in Warehouse (produce in Research Lab or buy on Exchange).`,
      'bad'
    );
    return false;
  }
  consumeInventoryAnyQuality(s, reqResearchId, count);
  const prob = getPatentProbability(s);
  let newPatents = 0;
  for (let i = 0; i < count; i++) {
    if (Math.random() < prob) newPatents++;
  }
  s.patents[itemId] = (s.patents[itemId] ?? 0) + newPatents;
  if (newPatents > 0) s.achievements.scientist = true;

  // Check cumulative patent threshold for unlocking higher quality stars
  let q = currentQ;
  let totalPatents = s.patents[itemId] ?? 0;
  let cumulativeReq = 0;
  for (let lvl = 1; lvl <= 12; lvl++) {
    cumulativeReq += PATENTS_PER_QUALITY[lvl] ?? 10000;
    if (totalPatents >= cumulativeReq && q < lvl) {
      q = lvl;
    }
  }
  const unlocked = q > currentQ;
  if (unlocked) {
    s.qualityUnlocks[itemId] = q;
  }
  checkAchievements(s, cb);
  checkCertificates(s, cb);
  cb?.onSfx?.(unlocked || newPatents > 0 ? 'research' : 'click');
  cb?.onToast?.(
    unlocked
      ? `Breakthrough! +${newPatents} patent(s) rolled -> ${RESOURCES[itemId]?.name} unlocked Q${q}!`
      : `Applied ${count} ${RESOURCES[reqResearchId]?.name}: rolled +${newPatents} patent(s) (${totalPatents} total).`,
    unlocked ? 'good' : 'info'
  );
  return true;
}

export function startQualityResearch(
  s: GameState,
  itemId: ResourceId,
  cb?: SimCallbacks
): boolean {
  if (!itemSupportsQuality(itemId)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${RESOURCES[itemId]?.name ?? itemId} has no quality tiers and cannot be researched.`, 'info');
    return false;
  }
  // D-03: Enforce Level 10 unlock gate on Research & Patents
  if (s.playerLevel < RESEARCH_UNLOCK_LEVEL && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Research & Patents unlock at Company Level ${RESEARCH_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  // D-09: Gate legacy guaranteed timed research behind Settings toggle in Classic mode
  if (!s.settings?.gameplay?.allowLegacyQualityResearch && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Classic mode uses Patent Rolls (roll research points). Enable Legacy Timed R&D in Settings to use this.', 'warn');
    return false;
  }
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
  const reqResearchId = getRequiredResearchItem(itemId);
  const rpOwned = Math.floor(getStockQty(s, reqResearchId, 0));

  let extraCashForRp = 0;
  let rpToConsume = rpCost;
  if (rpOwned < rpCost) {
    // D-64: Require owning RP in Warehouse unless Research Auto-Buy toggle is enabled
    if (!s.settings?.gameplay?.allowResearchAutoBuy && !s.devMode) {
      cb?.onSfx?.('error');
      cb?.onToast?.(
        `Need ${rpCost} ${RESOURCES[reqResearchId]?.name ?? reqResearchId} in Warehouse (have ${rpOwned}). Source via labs, contracts, or Exchange.`,
        'bad'
      );
      return false;
    }
    const missing = rpCost - rpOwned;
    rpToConsume = rpOwned;
    extraCashForRp = Math.round(missing * getSpotPrice(s, reqResearchId, 0) * 1.05);
  }
  const totalCash = cashCost + extraCashForRp;

  if (!hasEnoughCash(s, totalCash)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need $${totalCash.toLocaleString()} (or stock ${RESOURCES[reqResearchId]?.name ?? reqResearchId}).`,
      'bad'
    );
    return false;
  }

  if (rpToConsume > 0) {
    consumeInventoryAnyQuality(s, reqResearchId, rpToConsume);
  }
  deductCash(s, totalCash);
  s.dailyExpenses = round2(s.dailyExpenses + totalCash);
  s.accounting.rdExpense = round2(s.accounting.rdExpense + totalCash);
  s.activeResearch = {
    itemId,
    targetQuality: targetQ,
    hoursTotal: base.hours,
    hoursElapsed: 0,
  };
  cb?.onSfx?.('research');
  cb?.onToast?.(
    `Started Q${targetQ} R&D for ${RESOURCES[itemId].name} (${RESOURCES[reqResearchId]?.name}).`,
    'info'
  );
  return true;
}

// ---------- Executives ----------

export function hireExecutive(s: GameState, candidateId: string, cb?: SimCallbacks): boolean {
  const idx = s.candidates.findIndex((c) => c.id === candidateId);
  if (idx < 0) return false;
  const cand = s.candidates[idx];
  if (!hasEnoughCash(s, cand.hireCost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${cand.hireCost.toLocaleString()} signing bonus.`, 'bad');
    return false;
  }
  deductCash(s, cand.hireCost);
  s.dailyExpenses = round2(s.dailyExpenses + cand.hireCost);
  s.accounting.recruitingFees = round2(s.accounting.recruitingFees + cand.hireCost);
  s.executives[cand.role] = {
    ...cand,
    skills: cand.skills ?? defaultExecSkills(cand.role, cand.skill),
    xp: 0,
    daysEmployed: 0,
    age: 26 + Math.floor(Math.random() * 14),
    trainingsUsed: 0,
    trainingHoursLeft: 0,
    onStrike: false,
    strikeDays: 0,
  };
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
  const severance = ex.dailySalary * EXEC_SEVERANCE_DAYS;
  deductCash(s, severance);
  s.dailyExpenses = round2(s.dailyExpenses + severance);
  s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + severance);
  s.executives[role] = null;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Dismissed ${ex.name} (${role}). Severance: -$${severance.toLocaleString()}.`, 'info');
}

export function refreshCandidates(s: GameState, cb?: SimCallbacks): void {
  const fee = 1500;
  if (!hasEnoughCash(s, fee)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${fee.toLocaleString()} recruiting fee.`, 'bad');
    return;
  }
  deductCash(s, fee);
  s.dailyExpenses = round2(s.dailyExpenses + fee);
  s.accounting.recruitingFees = round2(s.accounting.recruitingFees + fee);
  s.candidates = createInitialCandidates(s.day + Math.floor(Math.random() * 50) + 2);
  cb?.onSfx?.('click');
  cb?.onToast?.('Executive search complete: 4 new candidates available.', 'info');
}

// ---------- Simulation Tick & Scheduled Daily/Weekly UTC Events ----------

function tickMarketHour(s: GameState): void {
  const liveActive = hasLiveExchangeState(s);
  if (liveActive) {
    tickLiveExchangeHour(s);
  }
  for (const r of RESOURCE_LIST) {
    if (liveActive && isTradeableOnExchange(r.id)) continue;
    const entry = s.market[r.id];
    if (!entry) continue;
    entry.prevPrice = entry.price;
    const refPrice = getPhaseAdjustedRefPrice(s, r.basePrice);
    const reversion = (refPrice - entry.price) * 0.08;
    const shock = (Math.random() * 2 - 1) * r.volatility * refPrice * 0.35;
    const next = Math.max(
      r.basePrice * MARKET_PRICE_FLOOR_MULT,
      Math.min(r.basePrice * MARKET_PRICE_CEIL_MULT, entry.price + reversion + shock)
    );
    entry.price = round2(next);
    entry.history.push(entry.price);
    if (entry.history.length > 168) entry.history.shift();
    const book = buildOrderBook(
      entry.price,
      Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, r.basePrice))))
    );
    entry.bids = book.bids;
    entry.asks = book.asks;
    if (entry.ordersByQuality) {
      entry.ordersByQuality[0] = {
        bids: book.bids.map((b) => ({ ...b, quality: 0 })),
        asks: book.asks.map((a) => ({ ...a, quality: 0 })),
        lastPrice: entry.price,
      };
      for (const qKey of Object.keys(entry.ordersByQuality)) {
        const q = Number(qKey);
        if (!Number.isInteger(q) || q <= 0) continue;
        if (!itemSupportsQuality(r.id)) {
          delete entry.ordersByQuality[q];
          continue;
        }
        const qb = entry.ordersByQuality[q];
        const anchor = round2(entry.price * (1 + Math.log1p(q * 0.45) * 0.22 + q * 0.03));
        const rev = (anchor - qb.lastPrice) * 0.12;
        const shk = (Math.random() * 2 - 1) * r.volatility * anchor * 0.25;
        qb.lastPrice = round2(Math.max(anchor * 0.65, Math.min(anchor * 1.45, qb.lastPrice + rev + shk)));
        const freshQ = buildOrderBook(
          qb.lastPrice,
          Math.max(6, Math.round(500 / Math.sqrt(Math.max(0.25, r.basePrice)) / (1 + q * 0.35)))
        );
        qb.bids = freshQ.bids.map((b) => ({ ...b, quality: q }));
        qb.asks = freshQ.asks.map((a) => ({ ...a, quality: q }));
      }
    }
  }
}

function tickUtcEventsForHour(s: GameState, hourOfDay: number, cb?: SimCallbacks): void {
  const dayIdx = (s.day - 1) % 7; // 0=Mon, 3=Thu, 4=Fri

  if (hourOfDay === 0) {
    // 00:00 UTC: daily accounting overhead, bond interest, abundance decay, CV history snapshot
    let upkeep = 0;
    const classicNoUpkeep = s.settings?.gameplay?.classicNoStandardUpkeep !== false;
    const upkeepMult = getUpkeepMult(s);
    for (const p of s.plots) {
      if (!p.buildingType || !BUILDINGS[p.buildingType] || p.inAuction) continue;
      const def = BUILDINGS[p.buildingType];
      // D-14: Standard buildings incur NO fixed daily upkeep in Classic Sim Companies mode
      if (!classicNoUpkeep) {
        upkeep += def.dailyUpkeep * (1 + (p.level - 1) * 0.45) * upkeepMult;
      }
      if (def.hasAbundance && typeof p.abundance === 'number') {
        // D-02: Preserve 6 decimal places so daily 0.032% decay does not round away to zero
        p.abundance = Math.max(0.1, Math.round(p.abundance * 0.99968 * 1e6) / 1e6);
      }
    }
    const aoInfo = getAccountingOverheadBreakdown(s);
    const bondInterestPaid = Math.round(s.issuedBonds.reduce((a, b) => a + b.principal * (b.dailyRatePct / 100), 0));
    const bondInterestEarned = Math.round(s.purchasedBonds.reduce((a, b) => a + b.principal * (b.dailyRatePct / 100), 0));
    const totalUpkeep = Math.round(upkeep) + aoInfo.dailyFee + bondInterestPaid;

    snapshotDailyStatement(s, s.accounting);
    s.accountingYesterday = { ...s.accounting };
    s.accounting = emptyLedger();
    s.lastAccountingOverheadPaid = aoInfo.dailyFee;
    s.dailyRevenue = 0;
    s.dailyExpenses = 0;

    if (bondInterestEarned > 0) {
      s.cash = round2(s.cash + bondInterestEarned);
      s.dailyRevenue = round2(s.dailyRevenue + bondInterestEarned);
      s.accounting.contractRevenue = round2(s.accounting.contractRevenue + bondInterestEarned);
      recordTransaction(s, 'bond', `Daily bond coupon income`, bondInterestEarned);
    }
    if (totalUpkeep > 0) {
      if (hasEnoughCash(s, bondInterestPaid)) {
        s.missedInterestDays = 0;
      } else if (bondInterestPaid > 0) {
        s.missedInterestDays += 1;
        cb?.onToast?.(`Missed bond interest payment! (${s.missedInterestDays}/3 days before liquidation)`, 'bad');
      }
      deductCash(s, totalUpkeep);
      s.dailyExpenses = round2(s.dailyExpenses + totalUpkeep);
      s.accounting.upkeepAndBondInterest = totalUpkeep;
      recordTransaction(s, 'tax', `00:00 UTC upkeep, AO & bond interest`, -totalUpkeep);
      cb?.onToast?.(`00:00 UTC: Overhead & interest settled (-$${totalUpkeep.toLocaleString()}).`, 'info');
    }

    const cvNow = getCompanyValue(s);
    s.cvHistory.push({
      day: s.day,
      value: cvNow,
      cv: cvNow,
      cash: round2(s.cash),
      bv: round2(getBuildingValue(s)),
      inv: round2(getInventoryValue(s)),
    });
    if (s.cvHistory.length > 30) s.cvHistory.shift();

    s.activeSeason = getSeasonForDay(s.day);
    rotateExpiredModifiers(s);
    generateBondMarketListings(s);
    generateDailyAuctions(s);
    generateGovOrders(s);
    awardSeasonalCollectible(s, cb);
    checkAchievements(s, cb);
    checkCertificates(s, cb);
    spawnIncomingContract(s);
    // Reset daily SB->Cash cap & compute EVA
    if ((s.simBoostCashDay ?? 0) !== s.day) {
      s.simBoostCashDay = s.day;
      s.simBoostCashToday = 0;
    }
    s.evaScore = computeEvaScore(s);
    // F-014: Execute active Standing Orders once per day
    processDailyStandingOrders(s, cb);
    // F-025: Record daily Empire Growth Timeline snapshot
    recordTimelineSnapshot(s);
    // F-032: Check price alerts
    evaluatePriceAlerts(s, cb);
  } else if (hourOfDay === 4) {
    // 04:00 UTC: Executive salaries & strike rule
    // D-04: Never retroactively slash contracted executive salaries; cap applies only on hire/poach offers
    let salaries = 0;
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (ex) {
        salaries += ex.dailySalary;
        ex.daysEmployed = (ex.daysEmployed ?? 0) + 1;
        if (ex.daysEmployed % 2 === 0) ex.age = (ex.age ?? 30) + 1;
      }
    }
    if (salaries > 0) {
      if (hasEnoughCash(s, salaries)) {
        deductCash(s, salaries);
        s.dailyExpenses = round2(s.dailyExpenses + salaries);
        s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + salaries);
        for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
          const ex = s.executives[role];
          if (ex) { ex.onStrike = false; ex.strikeDays = 0; }
        }
        cb?.onToast?.(`04:00 UTC: Executive salaries paid (-$${Math.round(salaries).toLocaleString()}).`, 'info');
      } else {
        for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
          const ex = s.executives[role];
          if (ex) {
            ex.onStrike = true;
            ex.strikeDays = (ex.strikeDays ?? 0) + 1;
            if (ex.strikeDays >= 2) {
              addNews(s, 'BOARD', `${ex.name} Resigned`, `${ex.name} left after 2 consecutive unpaid strike days.`);
              s.executives[role] = null;
            }
          }
        }
        cb?.onToast?.(`04:00 UTC: Insufficient cash! Executives went on strike (benefits paused).`, 'bad');
      }
    }
  } else if (hourOfDay === 8) {
    // D-32: Tie retirement probability to executive age (ramping smoothly after age 60)
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (!ex) continue;
      const age = ex.age ?? 35;
      if (age < 60) continue;
      const retireProb = Math.min(0.35, 0.004 * (age - 59) + (age >= 70 ? 0.04 : 0));
      if (Math.random() < retireProb) {
        addNews(s, 'BOARD', `${ex.name} (${role}) Retired`, `At age ${age} after ${ex.daysEmployed ?? 0} days leading operations, ${ex.name} retired from the board.`);
        s.executives[role] = null;
        cb?.onToast?.(`08:00 UTC: ${ex.name} (${role}, age ${age}) retired.`, 'warn');
      }
    }
  } else if (hourOfDay === 14) {
    // CMP-004: 14:00 UTC talent-based executive daily XP roll; D-15: no artificial 25/20 skill cap
    for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
      const ex = s.executives[role];
      if (!ex || ex.onStrike) continue;
      const talentRoll = Math.round(8 + Math.random() * 14 + (ex.skill <= 5 ? 6 : 0));
      ex.xp = (ex.xp ?? 0) + talentRoll;
      if (ex.xp >= 100 && ex.skill < 99) {
        ex.xp -= 100;
        ex.skill += 1;
        if (!ex.skills) ex.skills = defaultExecSkills(role, ex.skill);
        const skKey: keyof ExecutiveSkills =
          role === 'COO' ? 'management' : role === 'CFO' ? 'accounting' : role === 'CMO' ? 'communication' : 'science';
        ex.skills[skKey] += 1;
        cb?.onToast?.(`14:00 UTC: ${ex.name} (${role}) leveled up to Skill Lv.${ex.skill}!`, 'good');
      }
    }
    // Apprentice/staff slot gains 50% accelerated talent roll
    if (Array.isArray(s.apprentices)) {
      for (const app of s.apprentices) {
        app.xp = (app.xp ?? 0) + Math.round((8 + Math.random() * 14) * 1.5);
        if (app.xp >= 100 && app.skill < 99) {
          app.xp -= 100;
          app.skill += 1;
        }
      }
    }
  } else if (hourOfDay === 15 && dayIdx === 4) {
    // Friday 15:00 UTC: Economy phase shift roll
    rollEconomyPhase(s, cb);
  } else if (hourOfDay === 16 && dayIdx === 3) {
    // Thursday 16:00 UTC: Newspaper published & archived
    archiveNewspaperIssue(s);
    const meta = ECONOMY_PHASE_META[s.economyPhase];
    addNews(
      s,
      'TIMES',
      `Weekly Times — Day ${s.day} Edition`,
      `Current Economy: ${meta.label}. Company Value: $${Math.round(getCompanyValue(s)).toLocaleString()}. Active AO: ${getEffectiveAoPct(s).toFixed(2)}%. Credit Rating: ${getCreditRating(s).rating}.`
    );
  } else if (hourOfDay === 23) {
    // Aspect 6 & D-34: 23:00 UTC daily marketSaturation recalc incorporating recent retail volume pressure
    const aiVolBoost = Math.min(0.06, (s.aiRetailUnitsSoldToday ?? 0) / 10000);
    s.aiRetailUnitsSoldToday = 0;
    for (const r of RESOURCE_LIST) {
      if (!r.retailEligible) continue;
      const cur = s.marketSaturation[r.id] ?? 0.55;
      const delta =
        (Math.random() - 0.5) * 0.08 +
        (s.economyPhase === 'recession' ? 0.03 : s.economyPhase === 'boom' ? -0.03 : 0) +
        aiVolBoost;
      s.marketSaturation[r.id] = Math.round(Math.max(0.1, Math.min(2.2, cur + delta)) * 1000) / 1000;
    }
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

  // 1. Construction, Upgrade & Robot Install Jobs
  for (const plot of s.plots) {
    if (!plot.buildingType) continue;
    if (plot.construction) {
      plot.construction.hoursElapsed += dtHours;
      if (plot.construction.hoursElapsed >= plot.construction.hoursTotal) {
        completeConstruction(s, plot, cb);
      }
    }
    if (plot.robotInstall && s.totalHours * 3_600_000 >= plot.robotInstall.endsAt) {
      const inst = plot.robotInstall;
      plot.robotInstall = null;
      plot.robotsInstalled = true;
      plot.hasRobots = true;
      plot.robotsCount = inst.count;
      plot.robotsQuality = inst.quality;
      const def = BUILDINGS[plot.buildingType];
      cb?.onSfx?.('build');
      cb?.onToast?.(`Robots active on ${def?.shortName ?? plot.buildingType} (${inst.count}x Q${inst.quality}, -3% wage).`, 'good');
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
    // CMP-072: Running production accumulates 12 XP/hr continuously
    s.prodXpAccumHours = (s.prodXpAccumHours ?? 0) + dtHours;
    if (s.prodXpAccumHours >= 1) {
      const wholeHrs = Math.floor(s.prodXpAccumHours);
      s.prodXpAccumHours -= wholeHrs;
      grantPlayerXp(s, wholeHrs * 12, cb);
    }
    while (order.hoursElapsed >= order.hoursPerBatch && order.batchesDone < order.batchesTotal) {
      order.hoursElapsed -= order.hoursPerBatch;
      order.batchesDone += 1;
      const producedQty = order.isUnitScaled
        ? order.targetUnits
          ? Math.max(1, Math.round(order.targetUnits))
          : Math.max(1, Math.round(recipe.outputQty))
        : Math.max(1, Math.round(recipe.outputQty * (order.batchLevel ?? plot.level)));
      addInventory(s, order.outputId, order.quality, producedQty, order.unitCostEstimate);
      if (!Array.isArray(plot.recentOutputs)) plot.recentOutputs = [];
      plot.recentOutputs.unshift({
        itemId: order.outputId,
        qty: producedQty,
        quality: order.quality,
        totalHours: s.totalHours,
      });
      if (plot.recentOutputs.length > 3) plot.recentOutputs.length = 3;
      if (order.batchesDone >= order.batchesTotal) {
        if (plot.buildingType === 'launch_pad') {
          s.totalRocketsLaunched = (s.totalRocketsLaunched ?? 0) + Math.max(1, order.batchesTotal);
        }
        // D-43: Abundance production awards strictly 12 XP/hr (no extra completion bonus)
        if (activeOfflineAccum) activeOfflineAccum.productionFinished += 1;
        cb?.onToast?.(
          `${plot.customName ?? def.shortName} finished ${RESOURCES[order.outputId].name} (Q${order.quality}).`,
          'good'
        );
        if (Array.isArray(plot.productionQueue) && plot.productionQueue.length > 0) {
          plot.production = plot.productionQueue.shift() ?? null;
        } else {
          plot.production = null;
        }
        checkOnboarding(s, 'startedProduction', cb);
        checkAchievements(s, cb);
        checkCertificates(s, cb);
        break;
      }
    }
  }

  // 3. Retail Sales (RETAIL-01: deducts active hourly wages; CMP-077: 12 XP/hr running retail)
  for (const plot of s.plots) {
    if (!plot.buildingType || !plot.retail) continue;
    const def = BUILDINGS[plot.buildingType];
    if (!def?.isRetail) continue;
    const r = plot.retail;
    s.retailXpAccumHours = (s.retailXpAccumHours ?? 0) + dtHours;
    if (s.retailXpAccumHours >= 1) {
      const wholeHrs = Math.floor(s.retailXpAccumHours);
      s.retailXpAccumHours -= wholeHrs;
      grantPlayerXp(s, wholeHrs * 12, cb);
    }
    const retailWage = round2(getEffectiveHourlyWage(s, plot) * dtHours);
    if (retailWage > 0) {
      deductCash(s, retailWage);
      s.dailyExpenses = round2(s.dailyExpenses + retailWage);
      s.accounting.wagesExpense = round2(s.accounting.wagesExpense + retailWage);
    }
    const unitsPerHr = estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice);
    r.progress += unitsPerHr * dtHours;
    const wholeSold = Math.min(r.qtyRemaining, Math.floor(r.progress));
    if (wholeSold > 0) {
      r.progress -= wholeSold;
      r.qtyRemaining -= wholeSold;
      r.qtySold += wholeSold;
      const rev = round2(wholeSold * r.unitPrice);
      const soldCogs = round2((r.unitCostBasis ?? 0) * wholeSold);
      s.cash = round2(s.cash + rev);
      s.dailyRevenue = round2(s.dailyRevenue + rev);
      s.lifetimeRevenue = round2(s.lifetimeRevenue + rev);
      s.lifetimeProfit = round2(s.lifetimeProfit + (rev - soldCogs));
      s.accounting.retailRevenue = round2(s.accounting.retailRevenue + rev);
      s.accounting.cogs = round2(s.accounting.cogs + soldCogs);
      s.totalRetailUnitsSold = (s.totalRetailUnitsSold ?? 0) + wholeSold;
      if (activeOfflineAccum) activeOfflineAccum.retailUnitsSold += wholeSold;
      if (r.qtyRemaining <= 0) {
        recordTransaction(s, 'revenue', `Retail sold out: ${r.qtySold} ${RESOURCES[r.itemId].name}`, round2(r.qtySold * r.unitPrice), r.itemId, r.qtySold);
        checkAchievements(s, cb);
        cb?.onSfx?.('cash');
        cb?.onToast?.(`${plot.customName ?? def.name} sold out ${r.qtySold} ${RESOURCES[r.itemId].name}!`, 'good');
        plot.retail = null;
      }
    }
  }

  // 4. Active R&D Research (awards patents + CV + 12 XP/hr running R&D)
  if (s.activeResearch) {
    s.rdXpAccumHours = (s.rdXpAccumHours ?? 0) + dtHours;
    if (s.rdXpAccumHours >= 1) {
      const wholeHrs = Math.floor(s.rdXpAccumHours);
      s.rdXpAccumHours -= wholeHrs;
      grantPlayerXp(s, wholeHrs * 12, cb);
    }
    s.activeResearch.hoursElapsed += dtHours * getRdSpeedMult(s);
    if (s.activeResearch.hoursElapsed >= s.activeResearch.hoursTotal) {
      const done = s.activeResearch;
      s.qualityUnlocks[done.itemId] = done.targetQuality;
      const gainedPatents = PATENTS_PER_QUALITY[done.targetQuality] ?? 12;
      s.patents[done.itemId] = (s.patents[done.itemId] ?? 0) + gainedPatents;
      s.achievements.scientist = true;
      s.activeResearch = null;
      cb?.onSfx?.('research');
      cb?.onToast?.(`R&D Breakthrough! ${RESOURCES[done.itemId].name} Q${done.targetQuality} unlocked (+${gainedPatents.toLocaleString()} patents)!`, 'good');
    }
  }

  // 4b. Executive Training, Recreation 7-Day Cycles, Sales Offices & Restaurants
  for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
    const ex = s.executives[role];
    if (ex && (ex.trainingHoursLeft ?? 0) > 0) {
      ex.trainingHoursLeft = Math.max(0, (ex.trainingHoursLeft ?? 0) - dtHours);
      if (ex.trainingHoursLeft <= 0) {
        ex.trainingsUsed = (ex.trainingsUsed ?? 0) + 1;
        // D-15: Remove artificial 25 skill cap on training completion
        ex.skill = Math.min(99, ex.skill + 1);
        if (!ex.skills) ex.skills = defaultExecSkills(role, ex.skill);
        const targetRole = ex.trainingCategory && ex.trainingCategory !== 'wide' ? ex.trainingCategory : role;
        const skKey: keyof ExecutiveSkills =
          targetRole === 'COO' ? 'management' : targetRole === 'CFO' ? 'accounting' : targetRole === 'CMO' ? 'communication' : 'science';
        ex.skills[skKey] += 1;
        ex.trainingCategory = null;
        cb?.onToast?.(`${ex.name} (${role}) finished ${skKey.toUpperCase()} training! (+1 ${skKey})`, 'good');
      }
    }
  }

  for (const plot of s.plots) {
    if (!plot.buildingType) continue;
    // Recreation 7-day cycle (120 XP/hr = 20,160 XP payout at end of 168h)
    if (RECREATION_BUILDINGS.has(plot.buildingType)) {
      if (!plot.recreation) {
        plot.recreation = { cycleHoursElapsed: 0, cycleHoursTotal: RECREATION_CYCLE_HOURS, autoRenew: true, active: true };
      }
      if (plot.recreation.active) {
        plot.recreation.cycleHoursElapsed += dtHours;
        if (plot.recreation.cycleHoursElapsed >= plot.recreation.cycleHoursTotal) {
          grantPlayerXp(s, RECREATION_XP_PER_HOUR * RECREATION_CYCLE_HOURS, cb);
          cb?.onToast?.(`${BUILDINGS[plot.buildingType]?.name} completed 7-day cycle (+20,160 XP)!`, 'good');
          if (plot.recreation.autoRenew && spendBoosts(s, RECREATION_UPKEEP_BOOSTS)) {
            plot.recreation.cycleHoursElapsed = 0;
          } else {
            plot.recreation.active = false;
            plot.recreation.cycleHoursElapsed = 0;
          }
        }
      }
    }
    // Sales Office 47h search (D-62: wages accrued hourly)
    if (plot.buildingType === 'sales_offices' && plot.salesOffice?.searching) {
      const hourlySearchWage =
        plot.salesOffice.searchWageCostPerHr ??
        round2(getEffectiveHourlyWage(s, plot) * Math.max(0.1, 1 - getRetailSpeedBonusFraction(s)));
      const wageChunk = round2(hourlySearchWage * dtHours);
      if (wageChunk > 0) {
        deductCash(s, wageChunk);
        s.dailyExpenses = round2(s.dailyExpenses + wageChunk);
        s.accounting.wagesExpense = round2(s.accounting.wagesExpense + wageChunk);
        plot.salesOffice.searchWagesPaid = round2((plot.salesOffice.searchWagesPaid ?? 0) + wageChunk);
      }
      plot.salesOffice.searchHoursElapsed += dtHours;
      if (plot.salesOffice.searchHoursElapsed >= plot.salesOffice.searchHoursTotal) {
        plot.salesOffice.searching = false;
        plot.salesOffice.searchHoursElapsed = 0;
        const slots = Math.max(1, plot.level);
        const orders = Array.from({ length: slots }, (_, idx) => {
          const itemId = SALES_OFFICE_PRODUCTS[(Math.floor(Math.random() * SALES_OFFICE_PRODUCTS.length) + idx) % SALES_OFFICE_PRODUCTS.length];
          const q = Math.floor(Math.random() * 4);
          const spot = getSpotPrice(s, itemId, q);
          return {
            id: `SO-${s.nextOrderSeq++}`,
            itemId,
            quality: q,
            qty: 1 + Math.floor(Math.random() * 3),
            rewardPerUnit: round2(spot * (1.12 + q * 0.05)),
            status: 'open' as const,
          };
        });
        plot.salesOffice.orders = orders;
        cb?.onSfx?.('contract');
        cb?.onToast?.(`Sales Office found ${orders.length} aerospace order(s)!`, 'good');
      }
    }
    // Restaurant 12h cycle & seating reconstruction
    if (plot.buildingType === 'restaurant' && plot.restaurant) {
      const rest = plot.restaurant;
      if (rest.reconstructingTo) {
        rest.reconstructHoursElapsed = (rest.reconstructHoursElapsed ?? 0) + dtHours;
        if (rest.reconstructHoursElapsed >= (rest.reconstructHoursTotal ?? 1)) {
          rest.style = rest.reconstructingTo;
          rest.reconstructingTo = null;
          rest.reconstructHoursElapsed = 0;
          cb?.onToast?.(`Restaurant converted to ${rest.style} seating!`, 'good');
        }
      } else if (rest.activeCycle) {
        rest.cycleHoursElapsed += dtHours;
        if (rest.cycleHoursElapsed >= rest.cycleHoursTotal) {
          const rev = rest.expectedRevenue;
          s.cash = round2(s.cash + rev);
          s.dailyRevenue = round2(s.dailyRevenue + rev);
          s.lifetimeRevenue = round2(s.lifetimeRevenue + rev);
          s.accounting.retailRevenue = round2(s.accounting.retailRevenue + rev);
          // D-19: Return unused food preserving original quality/cost basis from consumedLots
          const returnRatio = Math.max(0, (1 - (rest.lastOccupancyPct ?? 80) / 100) * 0.5);
          let totalReturned = 0;
          if (returnRatio > 0) {
            if (Array.isArray(rest.consumedLots) && rest.consumedLots.length > 0) {
              for (const lot of rest.consumedLots) {
                const back = Math.floor(lot.qty * returnRatio);
                if (back > 0 && RESOURCES[lot.itemId]) {
                  addInventory(s, lot.itemId, lot.quality, back, lot.unitCost);
                  totalReturned += back;
                }
              }
            } else if (rest.menu) {
              const seats = (rest.style === 'economy' ? 1000 : 500) * Math.max(1, plot.level);
              const itemsNeeded = Math.max(1, Math.ceil(seats / 25));
              const returnedQty = Math.floor(returnRatio * itemsNeeded);
              for (const id of [rest.menu.saladItemId, rest.menu.mainItemId, rest.menu.drinkItemId]) {
                if (returnedQty > 0 && RESOURCES[id]) {
                  addInventory(s, id, 0, returnedQty, getSpotPrice(s, id, 0));
                  totalReturned += returnedQty;
                }
              }
            }
          }
          // D-20 & D-30: Compute dynamic target rating from menu quality, price competitiveness, style, and uncommon dishes
          const avgQ =
            Array.isArray(rest.consumedLots) && rest.consumedLots.length > 0
              ? rest.consumedLots.reduce((a, l) => a + l.quality * l.qty, 0) /
                Math.max(1, rest.consumedLots.reduce((a, l) => a + l.qty, 0))
              : 0;
          const price = rest.menu?.menuPrice ?? 120;
          const targetPrice = rest.style === 'luxury' ? 210 + avgQ * 14 : 115 + avgQ * 8;
          const priceFactor = Math.max(-1.6, Math.min(0.8, ((targetPrice - price) / Math.max(40, targetPrice)) * 2.2));
          const commonItems = new Set(['salad', 'apples', 'bread', 'pasta', 'water', 'coffee']);
          const uncommonBonus = rest.menu
            ? ([rest.menu.saladItemId, rest.menu.mainItemId, rest.menu.drinkItemId].filter((id) => !commonItems.has(id)).length * 0.2)
            : 0;
          const targetRating = Math.max(
            0.2,
            Math.min(5, 2.2 + avgQ * 0.35 + (rest.style === 'luxury' ? 0.55 : 0) + priceFactor + uncommonBonus)
          );
          rest.rating = round2(Math.max(0, Math.min(5, rest.rating + (targetRating - rest.rating) * 0.25)));
          rest.consumedLots = undefined;
          rest.activeCycle = false;
          rest.cycleHoursElapsed = 0;
          grantPlayerXp(s, 144, cb);
          cb?.onSfx?.('cash');
          cb?.onToast?.(
            `Restaurant 12h cycle closed: +$${rev.toLocaleString()}${totalReturned > 0 ? ` (+${totalReturned} unused food returned)` : ''} (Rating ${rest.rating.toFixed(2)} → target ${targetRating.toFixed(2)})!`,
            'good'
          );
        }
      }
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
          // D-55: Use escrowed lot directly on outgoing sale acceptance; refund on decline/expiry
          if (c.escrowedQty && c.escrowedQty > 0) {
            const cogsBasis = round2(c.escrowedQty * (c.escrowedUnitCost ?? 0));
            const trUsed = c.transportReserved ?? 0;
            const trBasis = c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37);
            const trCost = round2(trUsed * trBasis);
            s.cash = round2(s.cash + total);
            s.dailyRevenue = round2(s.dailyRevenue + total);
            s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
            s.lifetimeProfit = round2(s.lifetimeProfit + (total - cogsBasis - trCost));
            s.accounting.contractRevenue = round2(s.accounting.contractRevenue + total);
            s.accounting.cogs = round2(s.accounting.cogs + cogsBasis);
            if (trCost > 0) s.accounting.transportCosts = round2(s.accounting.transportCosts + trCost);
            s.totalContractsCompleted = (s.totalContractsCompleted ?? 0) + 1;
            s.lastPartnerContractPrice[`${c.partnerId}:${c.itemId}:${c.quality}`] = c.unitPrice;
            recordTransaction(s, 'trade', `Contract ${c.id}: Sold ${c.qty} ${RESOURCES[c.itemId].name}`, total, c.itemId, c.qty);
            c.escrowedQty = 0;
            c.escrowedUnitCost = undefined;
            c.transportReserved = 0;
            c.transportUnitCostBasis = undefined;
            c.status = 'completed';
            cb?.onSfx?.('contract');
            cb?.onToast?.(`Partner accepted ${c.id}! +$${total.toLocaleString()} (50% transport applied).`, 'good');
            checkOnboarding(s, 'signedContract', cb);
          } else if (fulfillContractSale(s, c, cb)) {
            c.status = 'completed';
            cb?.onSfx?.('contract');
            cb?.onToast?.(`Partner accepted ${c.id}! +$${total.toLocaleString()} (50% transport applied).`, 'good');
            checkOnboarding(s, 'signedContract', cb);
          } else {
            if (c.transportReserved && c.transportReserved > 0) {
              const trUnitCost = c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37);
              addInventory(s, 'transport', 0, c.transportReserved, trUnitCost);
              c.transportReserved = 0;
              c.transportUnitCostBasis = undefined;
            }
            c.status = 'expired';
            cb?.onToast?.(`Offer ${c.id} failed: warehouse stock or transport unavailable.`, 'warn');
          }
        } else {
          if (hasEnoughCash(s, total)) {
            deductCash(s, total);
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
        if (c.escrowedQty && c.escrowedQty > 0) {
          addInventory(s, c.itemId, c.quality, c.escrowedQty, c.escrowedUnitCost ?? getSpotPrice(s, c.itemId, c.quality));
          c.escrowedQty = 0;
          c.escrowedUnitCost = undefined;
        }
        if (c.transportReserved && c.transportReserved > 0) {
          const trUnitCost = c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37);
          addInventory(s, 'transport', 0, c.transportReserved, trUnitCost);
          c.transportReserved = 0;
          c.transportUnitCostBasis = undefined;
        }
        c.status = 'declined';
        cb?.onToast?.(`Partner declined outgoing offer ${c.id} (escrowed goods returned).`, 'warn');
      }
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
    } else if (c.status === 'incoming' && c.expiresInHours <= 0) {
      c.status = 'expired';
      if (activeOfflineAccum) activeOfflineAccum.contractsExpired += 1;
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
    } else {
      remainingContracts.push(c);
    }
  }
  s.contracts = remainingContracts;

  if (Array.isArray(s.aiContracts) && s.aiContracts.length > 0) {
    for (const ac of s.aiContracts) {
      if (ac.status === 'pending') {
        ac.expiresInHours -= dtHours;
        if (ac.expiresInHours <= 0) ac.status = 'expired';
      }
    }
    if (s.aiContracts.length > 50) {
      const pending = s.aiContracts.filter((c) => c.status === 'pending');
      const closed = s.aiContracts.filter((c) => c.status !== 'pending').slice(0, 30);
      s.aiContracts = [...pending, ...closed];
    }
  }

  // 6. Hourly Market, AI Company Timers & UTC Scheduled Events
  const newHourFloor = Math.floor(s.totalHours);
  if (newHourFloor > prevHourFloor) {
    const hoursPassed = Math.min(24, newHourFloor - prevHourFloor);
    for (let i = 1; i <= hoursPassed; i++) {
      tickMarketHour(s);
      if (Math.random() < 0.22) spawnIncomingContract(s);
      const hr = (prevHourFloor + i) % 24;
      tickUtcEventsForHour(s, hr, cb);
      tickPlayerAuctionRivalBids(s, cb);
      // CMP-088: Ice cream spoilage 5%/hr
      tickIceCreamDecay(s, 1, cb);
      // D-31: Optional Restaurant Phase 3 general food spoilage (0.25%/hr)
      tickRestaurantFoodSpoilage(s, 1, cb);
      // CMP-082: Return expired 7d open Exchange orders
      tickExpiredExchangeOrders(s, cb);
      // F-013: Dynamic Market Disruption Events
      tickDisruptionEvents(s, 1, cb);
      // F-032: Smart Price Alerts
      evaluatePriceAlerts(s, cb);
      if (hr === 0) {
        cb?.onAiTrigger?.('__ALL__', 'DAILY_STRATEGIC_REVIEW');
      }
      if (hr === 15 && (s.day - 1) % 7 === 4) {
        cb?.onAiTrigger?.('__ALL__', 'ECONOMY_PHASE_SHIFT');
      }
    }
  }

  // 6a. Expire executive poaching competing offer window (26h) & settle outgoing poach offers (D-58)
  if (s.execCompetingOffer && typeof s.execCompetingOffer.totalHours === 'number' && s.totalHours >= s.execCompetingOffer.totalHours) {
    respondToCompetingOffer(s, s.execCompetingOffer.role, 'let_go', cb);
  }
  settlePendingPoachOffers(s, cb);

  // 6b. Advance persistent AI company timers (production/construction/contracts)
  tickAiCompaniesProgress(s, dtHours, cb);

  // 7. Settle expired building auctions & government orders
  settleExpiredAuctionsAndGovOrders(s, cb);
}

// TIME-01: Catch up offline / backgrounded real-world wall-clock time in safe chunks
export function syncRealTimeClock(s: GameState, cb?: SimCallbacks): number {
  const nowMs = Date.now();
  const prevMs = Number.isFinite(s.lastRealTimestampMs) ? s.lastRealTimestampMs : nowMs;
  const elapsedSec = Math.min(7 * 86400, Math.max(0, (nowMs - prevMs) / 1000));
  s.lastRealTimestampMs = nowMs;
  if (s.screen !== 'playing' || elapsedSec < 1) return 0;

  const cashBefore = s.cash;
  const contractsCompletedBefore = s.totalContractsCompleted ?? 0;
  const prevTaxes = s.lastAccountingOverheadPaid ?? 0;
  const phaseBefore = s.economyPhase;
  const captureReport = elapsedSec >= 300;
  if (captureReport) {
    activeOfflineAccum = {
      productionFinished: 0,
      buildingsFinished: 0,
      upgradesFinished: 0,
      retailUnitsSold: 0,
      contractsCompleted: 0,
      contractsExpired: 0,
      taxesAndInterestPaid: 0,
      aiActionsTaken: 0,
      auctionsSettled: 0,
      eventsTriggered: 0,
      standingOrdersFilled: 0,
      iceCreamDecayed: 0,
    };
  }

  // Deduplicated offline AI trigger collector (expands '__ALL__' to enabled AI companies)
  const collectedEvents = new Map<string, Set<AiTriggerEvent>>();
  const recordOfflineTrigger = (companyId: string, event: AiTriggerEvent) => {
    if (!s.aiCompanies) return;
    if (companyId === '__ALL__') {
      for (const comp of Object.values(s.aiCompanies)) {
        if (!comp.enabled) continue;
        let set = collectedEvents.get(comp.id);
        if (!set) {
          set = new Set();
          collectedEvents.set(comp.id, set);
        }
        set.add(event);
      }
      return;
    }
    const comp = s.aiCompanies[companyId];
    if (!comp || !comp.enabled) return;
    let set = collectedEvents.get(comp.id);
    if (!set) {
      set = new Set();
      collectedEvents.set(comp.id, set);
    }
    set.add(event);
  };

  // Silent catch-up callback: suppresses noisy live toasts/SFX and collects AI triggers instead of dropping them
  const offlineCb: SimCallbacks = {
    onToast: undefined,
    onSfx: undefined,
    onAiTrigger: (companyId, event) => recordOfflineTrigger(companyId, event),
  };

  let remaining = elapsedSec;
  const chunkSec = 300; // 5-minute steps ensure hourly & UTC events fire in exact order
  while (remaining > 0) {
    const step = Math.min(chunkSec, remaining);
    stepSimulation(s, step, offlineCb);
    remaining -= step;
  }

  const economyPhaseChanged = s.economyPhase !== phaseBefore;
  if (economyPhaseChanged) {
    recordOfflineTrigger('__ALL__', 'ECONOMY_PHASE_SHIFT');
  }

  // Post-loop check: wake up enabled AI companies whose 2-6h strategic review timer expired while away
  if (s.aiCompanies) {
    for (const comp of Object.values(s.aiCompanies)) {
      if (!comp.enabled) continue;
      const nextReviewAtMs = comp.memory.strategicPlan?.nextReviewAtMs ?? 0;
      if (nowMs >= nextReviewAtMs) {
        recordOfflineTrigger(comp.id, 'PLAN_REVIEW_DUE');
      }
    }
  }

  const eventsByCompany = new Map<string, AiTriggerEvent[]>();
  for (const [cid, evSet] of collectedEvents.entries()) {
    if (evSet.size > 0) {
      eventsByCompany.set(cid, Array.from(evSet));
    }
  }
  const triggeredIds = Array.from(eventsByCompany.keys());

  if (captureReport && activeOfflineAccum) {
    const taxesDelta = Math.max(0, (s.lastAccountingOverheadPaid ?? 0) - prevTaxes);
    s.pendingOfflineSummary = {
      elapsedSeconds: Math.round(elapsedSec),
      elapsedHours: round2(elapsedSec / 3600),
      cashDelta: round2(s.cash - cashBefore),
      productionFinished: activeOfflineAccum.productionFinished,
      buildingsFinished: activeOfflineAccum.buildingsFinished,
      upgradesFinished: activeOfflineAccum.upgradesFinished,
      retailUnitsSold: activeOfflineAccum.retailUnitsSold,
      contractsCompleted: Math.max(0, (s.totalContractsCompleted ?? 0) - contractsCompletedBefore),
      contractsExpired: activeOfflineAccum.contractsExpired,
      taxesAndInterestPaid: round2(taxesDelta + activeOfflineAccum.taxesAndInterestPaid),
      aiActionsTaken: activeOfflineAccum.aiActionsTaken,
      economyPhaseChanged,
      aiWakeupsTriggered: triggeredIds.length,
      aiTriggeredCompanies: triggeredIds,
      recordedAtMs: nowMs,
      auctionsSettled: activeOfflineAccum.auctionsSettled,
      eventsTriggered: activeOfflineAccum.eventsTriggered,
      standingOrdersFilled: activeOfflineAccum.standingOrdersFilled,
      iceCreamDecayed: activeOfflineAccum.iceCreamDecayed,
    };
    activeOfflineAccum = null;
  } else {
    activeOfflineAccum = null;
  }

  // Emit ONE consolidated post-catch-up batch wakeup call (never per-chunk onAiTrigger)
  if (eventsByCompany.size > 0) {
    cb?.onOfflineAiWakeup?.(eventsByCompany, elapsedSec);
  }

  if (elapsedSec >= 60) {
    const mins = Math.round(elapsedSec / 60);
    cb?.onToast?.(
      mins >= 60
        ? `Offline progress caught up (${(mins / 60).toFixed(1)}h real time).`
        : `Offline progress caught up (${mins}m real time).`,
      'info'
    );
  }
  return elapsedSec;
}

/**
 * Testing time-skip helper: rewinds lastRealTimestampMs and runs the exact same
 * silent offline catch-up + deduplicated AI wake-up pipeline for both player and AI rivals.
 */
export function advanceGameTime(s: GameState, skipSeconds: number, cb?: SimCallbacks): number {
  const clampedSec = Math.min(7 * 86400, Math.max(0, skipSeconds));
  if (clampedSec < 1 || s.screen !== 'playing') return 0;
  s.lastRealTimestampMs = Date.now() - clampedSec * 1000;
  // Also advance AI strategic plan review timers & cooldowns so skipped hours reflect realistic AI cadence
  if (s.aiCompanies) {
    const shiftMs = clampedSec * 1000;
    for (const comp of Object.values(s.aiCompanies)) {
      if (comp.cooldownUntilMs > 0) comp.cooldownUntilMs = Math.max(0, comp.cooldownUntilMs - shiftMs);
      if (comp.memory.strategicPlan && comp.memory.strategicPlan.nextReviewAtMs > 0) {
        comp.memory.strategicPlan.nextReviewAtMs -= shiftMs;
      }
      if (comp.lastBlockedPlannerAtMs && comp.lastBlockedPlannerAtMs > 0) {
        comp.lastBlockedPlannerAtMs -= shiftMs;
      }
    }
  }
  return syncRealTimeClock(s, cb);
}

function fmtShort(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `$${Math.round(n).toLocaleString()}`;
  return `$${n.toFixed(2)}`;
}

// ---------- v2 Transactions, Statements, Achievements, Certificates & Collectibles ----------

export function recordTransaction(
  s: GameState,
  category: TransactionCategory,
  label: string,
  amountUsd: number,
  itemId?: ResourceId,
  qty?: number,
  meta?: {
    quality?: number;
    unitPrice?: number;
    buildingType?: BuildingType;
    buildingName?: string;
    buildingLevel?: number;
    allowZero?: boolean;
  }
): void {
  if (!Array.isArray(s.transactions)) s.transactions = [];
  const amt = round2(amountUsd);
  if (Math.abs(amt) < 0.01 && category !== 'trade' && !meta?.allowZero) return;
  s.transactions.unshift({
    id: `TX-${s.nextTxSeq++}`,
    timestampMs: Date.now(),
    day: s.day,
    hour: s.hour,
    category,
    label,
    amountUsd: amt,
    balanceAfterUsd: round2(s.cash),
    itemId,
    qty,
    quality: meta?.quality,
    unitPrice: meta?.unitPrice,
    buildingType: meta?.buildingType,
    buildingName: meta?.buildingName,
    buildingLevel: meta?.buildingLevel,
  });
  if (s.transactions.length > 250) s.transactions.length = 250;
}

export function snapshotDailyStatement(s: GameState, ledger: AccountingLedger): void {
  if (!Array.isArray(s.statementHistory)) s.statementHistory = [];
  const rev = ledger.retailRevenue + ledger.exchangeRevenue + ledger.contractRevenue;
  const exp =
    ledger.wagesExpense +
    ledger.constructionLoss +
    ledger.marketFees +
    ledger.transportCosts +
    ledger.executiveSalaries +
    ledger.upkeepAndBondInterest +
    ledger.rdExpense +
    ledger.cogs +
    ledger.recruitingFees;
  const snap: DailyStatementSnapshot = {
    day: s.day,
    ledger: { ...ledger },
    cashEnd: round2(s.cash),
    inventoryValueEnd: round2(getInventoryValue(s)),
    buildingValueEnd: round2(getBuildingValue(s)),
    patentValueEnd: round2(getPatentCompanyValue(s)),
    bondsLiabilityEnd: round2(getBondsSoldTotal(s)),
    netWorthEnd: round2(getNetWorth(s)),
    dailyProfit: round2(rev - exp),
    dailyTaxesOverhead: round2(ledger.upkeepAndBondInterest),
  };
  s.statementHistory.push(snap);
  if (s.statementHistory.length > 30) s.statementHistory.shift();
}

export function getAchievementProgress(
  s: GameState,
  key: keyof typeof s.achievements
): { current: number; target: number; unlocked: boolean } {
  const unlocked = Boolean(s.achievements?.[key]);
  const totalPatents = Object.values(s.patents ?? {}).reduce((a, b) => a + b, 0);
  const q1Count = Object.values(s.qualityUnlocks ?? {}).filter((q) => q >= 1).length;
  const maxQ = Math.max(0, ...Object.values(s.qualityUnlocks ?? {}));
  const cv = getCompanyValue(s);
  const occupiedPlots = s.plots.filter((p) => p.buildingType !== null).length;

  switch (key) {
    case 'scientist':
      return { current: Math.min(1, totalPatents), target: 1, unlocked };
    case 'knowItAll':
      return {
        current: Math.max(totalPatents, Math.round((q1Count / 10) * 50)),
        target: 50,
        unlocked,
      };
    case 'millionaire':
      return { current: Math.round(cv), target: 1_000_000, unlocked };
    case 'tycoon10m':
      return { current: Math.round(cv), target: 10_000_000, unlocked };
    case 'retailer':
      return { current: s.totalRetailUnitsSold ?? 0, target: 1000, unlocked };
    case 'industrialist':
      return { current: s.totalContractsCompleted ?? 0, target: 25, unlocked };
    case 'bondHolder':
      return { current: s.purchasedBonds.length > 0 || unlocked ? 1 : 0, target: 1, unlocked };
    case 'bondIssuer':
      return { current: s.issuedBonds.length > 0 || unlocked ? 1 : 0, target: 1, unlocked };
    case 'prospector':
      return { current: Math.round(s.maxAbundanceRolled ?? 0), target: 85, unlocked };
    case 'trainer':
      return { current: unlocked ? 1 : 0, target: 1, unlocked };
    case 'rocketLauncher':
      return { current: s.totalRocketsLaunched ?? 0, target: 1, unlocked };
    case 'perfectionistQ5':
      return { current: maxQ, target: 5, unlocked };
    case 'perfectionistQ10':
      return { current: maxQ, target: 10, unlocked };
    case 'fullCampus':
      return { current: occupiedPlots, target: 12, unlocked };
    default:
      return { current: 0, target: 1, unlocked };
  }
}

export function checkAchievements(s: GameState, cb?: SimCallbacks): void {
  if (!s.achievements) s.achievements = { scientist: false, knowItAll: false };
  if (!s.achievements.unlockedDays) s.achievements.unlockedDays = {};

  const totalPatents = Object.values(s.patents ?? {}).reduce((a, b) => a + b, 0);
  const q1Count = Object.values(s.qualityUnlocks ?? {}).filter((q) => q >= 1).length;
  const maxQ = Math.max(0, ...Object.values(s.qualityUnlocks ?? {}));
  const cv = getCompanyValue(s);
  const occupiedPlots = s.plots.filter((p) => p.buildingType !== null).length;

  const conditions: Record<string, boolean> = {
    scientist: totalPatents >= 1,
    knowItAll: q1Count >= 10 || totalPatents >= 50,
    millionaire: cv >= 1_000_000,
    tycoon10m: cv >= 10_000_000,
    retailer: (s.totalRetailUnitsSold ?? 0) >= 1000,
    industrialist: (s.totalContractsCompleted ?? 0) >= 25,
    bondHolder: s.purchasedBonds.length > 0,
    bondIssuer: s.issuedBonds.length > 0,
    prospector: (s.maxAbundanceRolled ?? 0) >= 85,
    trainer: Boolean(s.achievements.trainer),
    rocketLauncher: (s.totalRocketsLaunched ?? 0) >= 1,
    perfectionistQ5: maxQ >= 5,
    perfectionistQ10: maxQ >= 10,
    fullCampus: occupiedPlots >= 12,
  };

  for (const def of ACHIEVEMENT_DEFS) {
    if (!s.achievements[def.key] && conditions[def.key]) {
      s.achievements[def.key] = true;
      s.achievements.unlockedDays[def.key] = s.day;
      s.simBoosts += def.boostReward;
      cb?.onSfx?.('research');
      cb?.onToast?.(`Achievement Unlocked: ${def.icon} ${def.title} (+${def.boostReward} Sim Boosts)!`, 'good');
    }
  }
}

export function checkCertificates(s: GameState, cb?: SimCallbacks): void {
  if (!Array.isArray(s.certificates)) s.certificates = [];
  const hasCert = (id: string) => s.certificates.some((c) => c.id === id);
  const award = (cert: CertificateEntry) => {
    if (hasCert(cert.id)) return;
    s.certificates.push(cert);
    cb?.onToast?.(`Certificate Earned: ${cert.title} (${cert.tier.toUpperCase()})!`, 'good');
  };
  const cv = getCompanyValue(s);
  if (cv >= 250_000) {
    award({ id: 'cv_250k', title: 'Quarter-Million Growth', awardedDay: s.day, tier: 'bronze', description: 'Reached $250,000 Company Value.' });
  }
  if (cv >= 1_000_000) {
    award({ id: 'cv_1m', title: 'Million-Dollar Enterprise', awardedDay: s.day, tier: 'silver', description: 'Reached $1,000,000 Company Value.' });
  }
  if (cv >= 10_000_000) {
    award({ id: 'cv_10m', title: 'Conglomerate Charter', awardedDay: s.day, tier: 'gold', description: 'Reached $10,000,000 Company Value.' });
  }
  if ((s.totalContractsCompleted ?? 0) >= 100) {
    award({ id: 'contracts_100', title: 'Master Negotiator', awardedDay: s.day, tier: 'gold', description: 'Completed 100 B2B/Sales Office contracts.' });
  }
  if (s.plots.some((p) => p.buildingType === 'launch_pad' && p.level >= 10)) {
    award({ id: 'launch_pad_10', title: 'Orbital Launch Authority', awardedDay: s.day, tier: 'platinum', description: 'Upgraded a Launch Pad to max Level 10.' });
  }
}

export function awardSeasonalCollectible(s: GameState, cb?: SimCallbacks): void {
  if (s.activeSeason === 'none') return;
  if (!Array.isArray(s.collectibles)) s.collectibles = [];
  const catalog: Record<string, { id: string; name: string; rarity: CollectibleEntry['rarity']; description: string }> = {
    halloween: { id: 'col_halloween', name: 'Gilded Jack-o’-Lantern Trophy', rarity: 'rare', description: 'Awarded for operating during Halloween Market.' },
    xmas: { id: 'col_xmas', name: 'Holiday Gift Basket', rarity: 'rare', description: 'Festive holiday basket delivered during Xmas Market.' },
    spring: { id: 'col_spring', name: 'Crystal Easter Egg', rarity: 'epic', description: 'Spring Market seasonal commemorative keepsake.' },
    summer: { id: 'col_summer', name: 'Golden Pool Flamingo', rarity: 'rare', description: 'Summer Pool Market executive collectible.' },
  };
  const info = catalog[s.activeSeason];
  if (!info) return;
  const existing = s.collectibles.find((c) => c.id === info.id);
  if (existing) {
    if (existing.acquiredDay + 7 <= s.day) {
      existing.ownedQty += 1;
      existing.acquiredDay = s.day;
      cb?.onToast?.(`Seasonal Collectible received: ${info.name}!`, 'info');
    }
    return;
  }
  s.collectibles.push({
    id: info.id,
    name: info.name,
    season: s.activeSeason,
    rarity: info.rarity,
    ownedQty: 1,
    acquiredDay: s.day,
    description: info.description,
  });
  cb?.onToast?.(`Seasonal Collectible received: ${info.name}!`, 'good');
}

// ---------- FIX-02: Academy Apprentices ----------

const APPRENTICE_HIRE_COST = 2500;
const APPRENTICE_TRAIN_COST = 3500;

export function hireApprentice(s: GameState, role: ExecutiveRole, cb?: SimCallbacks): boolean {
  const slots = getAcademyApprenticeSlots(s);
  if (s.apprentices.length >= slots) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      slots === 0
        ? 'Build & upgrade an Academy (5 combined levels per slot) to recruit apprentices.'
        : `All ${slots} Academy apprentice slot(s) are occupied.`,
      'warn'
    );
    return false;
  }
  if (!hasEnoughCash(s, APPRENTICE_HIRE_COST)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${APPRENTICE_HIRE_COST.toLocaleString()} to recruit an apprentice.`, 'bad');
    return false;
  }
  deductCash(s, APPRENTICE_HIRE_COST);
  s.accounting.recruitingFees = round2(s.accounting.recruitingFees + APPRENTICE_HIRE_COST);
  const id = `APP-${s.nextTxSeq++}`;
  const baseSkill = 2 + Math.floor(Math.random() * 3);
  const app = createExecutiveCandidate(id, role, baseSkill, s.nextTxSeq + 3);
  app.isApprentice = true;
  app.apprenticeRole = role;
  app.dailySalary = 120 + baseSkill * 60;
  app.skills = defaultExecSkills(role, baseSkill);
  app.trainingsUsed = 0;
  s.apprentices.push(app);
  recordTransaction(s, 'exec', `Recruited ${app.name} as ${role} apprentice`, -APPRENTICE_HIRE_COST);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Recruited apprentice ${app.name} (${role}, Skill Lv.${baseSkill}, 50% passive bonus).`, 'good');
  return true;
}

export function trainApprentice(
  s: GameState,
  appId: string,
  course: keyof ExecutiveSkills,
  cb?: SimCallbacks
): boolean {
  const app = s.apprentices.find((a) => a.id === appId);
  if (!app) return false;
  if ((app.trainingsUsed ?? 0) >= 10) {
    cb?.onToast?.(`${app.name} completed max apprentice trainings.`, 'warn');
    return false;
  }
  if (!hasEnoughCash(s, APPRENTICE_TRAIN_COST)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${APPRENTICE_TRAIN_COST.toLocaleString()} to train apprentice.`, 'bad');
    return false;
  }
  deductCash(s, APPRENTICE_TRAIN_COST);
  s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + APPRENTICE_TRAIN_COST);
  if (!app.skills) app.skills = defaultExecSkills(app.role, app.skill);
  app.skills[course] += 1;
  app.trainingsUsed = (app.trainingsUsed ?? 0) + 1;
  app.skill = Math.max(app.skills.management, app.skills.accounting, app.skills.communication, app.skills.science);
  recordTransaction(s, 'exec', `Trained apprentice ${app.name} (+1 ${course})`, -APPRENTICE_TRAIN_COST);
  s.achievements.trainer = true;
  checkAchievements(s, cb);
  cb?.onSfx?.('research');
  cb?.onToast?.(`${app.name} gained +1 ${course.toUpperCase()} (50% shared to ${app.role})!`, 'good');
  return true;
}

export function promoteApprenticeToExec(s: GameState, appId: string, cb?: SimCallbacks): boolean {
  const idx = s.apprentices.findIndex((a) => a.id === appId);
  if (idx < 0) return false;
  const app = s.apprentices[idx];
  const role = app.role;
  const old = s.executives[role];
  if (old) {
    const sev = old.dailySalary * EXEC_SEVERANCE_DAYS;
    if (!hasEnoughCash(s, sev)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${sev.toLocaleString()} severance to replace ${old.name}.`, 'bad');
      return false;
    }
    deductCash(s, sev);
    s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + sev);
    recordTransaction(s, 'exec', `Severance paid to ${old.name} (${role})`, -sev);
  }
  app.isApprentice = false;
  app.apprenticeRole = null;
  app.dailySalary = Math.max(280, app.skill * 200);
  s.executives[role] = app;
  s.apprentices.splice(idx, 1);
  cb?.onSfx?.('contract');
  cb?.onToast?.(`Promoted ${app.name} to ${role}!`, 'good');
  return true;
}

export function dismissApprentice(s: GameState, appId: string, cb?: SimCallbacks): void {
  const idx = s.apprentices.findIndex((a) => a.id === appId);
  if (idx < 0) return;
  const app = s.apprentices[idx];
  s.apprentices.splice(idx, 1);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Dismissed apprentice ${app.name}.`, 'info');
}

// ---------- FIX-05: Executive Strike Resolution ----------

export function resolveExecutiveStrike(
  s: GameState,
  role: ExecutiveRole,
  cbOrRaisePct?: SimCallbacks | number,
  maybeCb?: SimCallbacks
): boolean {
  const raisePct = typeof cbOrRaisePct === 'number' ? Math.max(0, Math.min(50, cbOrRaisePct)) : 5;
  const cb = typeof cbOrRaisePct === 'number' ? maybeCb : cbOrRaisePct;
  const ex = s.executives[role];
  if (!ex || !ex.onStrike) return false;
  const settleCost = Math.round(ex.dailySalary * (raisePct >= 10 ? 1.0 : 1.5));
  if (!hasEnoughCash(s, settleCost)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${settleCost.toLocaleString()} to settle back pay & end strike.`, 'bad');
    return false;
  }
  deductCash(s, settleCost);
  s.accounting.executiveSalaries = round2(s.accounting.executiveSalaries + settleCost);
  ex.onStrike = false;
  ex.strikeDays = 0;
  ex.dailySalary = Math.round(ex.dailySalary * (1 + raisePct / 100));
  recordTransaction(s, 'exec', `Settled ${ex.name} (${role}) strike (+${raisePct}%)`, -settleCost);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`${ex.name} (${role}) ended strike and resumed duties (+${raisePct}% salary).`, 'good');
  return true;
}

// ---------- FIX-04: Dynamic Bond Market & Secondary Sale ----------

export function generateBondMarketListings(s: GameState): void {
  const ratings: CreditRating[] = ['AAA', 'AA+', 'AA', 'A+', 'A', 'BBB+', 'BBB', 'BB+', 'BB', 'B'];
  const issuers = [
    'Verdant Agro Holdings',
    'Ironclad Mining Corp',
    'NovaTech Circuits',
    'Orbital Dynamics Group',
    'Solstice Grocers',
    'Clearstream Utilities',
    'Vanguard Mobility',
    'Atelier Luxe Retail',
  ];
  const listings: BondMarketListing[] = [];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const rating = ratings[(i + s.day) % ratings.length];
    const meta = CREDIT_RATINGS.find((c) => c.rating === rating) ?? CREDIT_RATINGS[2];
    const issuerName = issuers[(i + s.day * 2) % issuers.length];
    const principalOptions = [5000, 10000, 25000, 50000];
    const principal = principalOptions[(i + Math.floor(Math.random() * principalOptions.length)) % principalOptions.length];
    const rateJitter = (Math.random() - 0.45) * 0.12;
    const dailyRatePct = Math.round(Math.max(0.45, meta.fairRatePct + rateJitter) * 100) / 100;
    const maturities = [7, 14, 30];
    const maturityDays = maturities[(i + s.day) % maturities.length];
    listings.push({
      id: `BMKT-${s.day}-${i + 1}`,
      issuerName,
      rating,
      principal,
      dailyRatePct,
      maturityDays,
      recoveryPct: meta.recoveryPct,
      createdDay: s.day,
    });
  }
  s.bondMarketListings = listings;
}

export function buyBondFromListing(s: GameState, listingId: string, cb?: SimCallbacks): boolean {
  const idx = s.bondMarketListings.findIndex((b) => b.id === listingId);
  if (idx < 0) return false;
  const b = s.bondMarketListings[idx];
  const ok = buyNpcBond(s, b.issuerName, b.principal, b.dailyRatePct, b.rating, cb);
  if (ok) {
    s.bondMarketListings.splice(idx, 1);
  }
  return ok;
}

export function sellHeldBond(s: GameState, bondId: string, cb?: SimCallbacks): boolean {
  // D-59: Real Sim Companies has no secondary bond resale market (gated in Classic mode)
  if (!s.settings?.gameplay?.allowBondSecondaryResale && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Secondary bond resale is disabled in Classic mode. Hold bonds until called or enable in Settings.', 'warn');
    return false;
  }
  const idx = s.purchasedBonds.findIndex((b) => b.id === bondId);
  if (idx < 0) return false;
  const b = s.purchasedBonds[idx];
  const heldDays = Math.max(0, s.day - b.purchasedDay);
  // Early sale applies a 2% liquidity fee unless held 14+ days
  const payout = heldDays >= 14 ? b.principal : round2(b.principal * 0.98);
  s.cash = round2(s.cash + payout);
  s.purchasedBonds.splice(idx, 1);
  recordTransaction(s, 'bond', `Sold held bond ${b.issuerName} (${heldDays}d held)`, payout);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`Sold bond ${b.id} for $${payout.toLocaleString()}${heldDays < 14 ? ' (2% early liquidity fee)' : ''}.`, 'info');
  return true;
}

// ---------- TABS-04: Building Auctions & Government Orders ----------

export function getBuildingScrapValue(buildingType: BuildingType, level: number): number {
  const def = BUILDINGS[buildingType];
  const cu = Math.max(1, def?.constructionUnits ?? 4);
  return Math.round(Math.max(1, Math.floor(level)) * 3450 * cu);
}

export function generateDailyAuctions(s: GameState): void {
  // D-47: Enforce Lv.5+ OR >=95% abundance eligibility rule on every NPC auction lot
  const pool: Array<{ type: BuildingType; abRange?: [number, number]; lvRange: [number, number]; tierMult: number; note: string }> = [
    { type: 'mine', abRange: [0.95, 0.99], lvRange: [3, 6], tierMult: 1.25, note: 'Verified high-grade ore vein (95%+ ab.).' },
    { type: 'oil_rig', abRange: [0.95, 0.99], lvRange: [2, 5], tierMult: 1.32, note: 'Prime offshore reserve (95%+ ab.).' },
    { type: 'quarry', abRange: [0.95, 0.99], lvRange: [3, 6], tierMult: 1.18, note: 'Rich aggregate deposit (95%+ ab.).' },
    { type: 'farm', lvRange: [5, 8], tierMult: 1.05, note: 'Pre-upgraded agricultural plot (Lv.5+).' },
    { type: 'electronics_factory', lvRange: [5, 7], tierMult: 1.22, note: 'Turnkey cleanroom facility (Lv.5+).' },
    { type: 'aerospace_factory', lvRange: [5, 6], tierMult: 1.38, note: 'Certified airframe assembly bay (Lv.5+).' },
  ];
  const sellers = ['Ironclad Liquidations', 'NovaTech Surplus', 'Crestline Estates', 'Verdant Capital', 'Orbital Holdings'];
  const list: BuildingAuction[] = [];
  for (let i = 0; i < 4; i++) {
    const spec = pool[(i + s.day) % pool.length];
    if (!BUILDINGS[spec.type]) continue;
    const lv = spec.lvRange[0] + Math.floor(Math.random() * (spec.lvRange[1] - spec.lvRange[0] + 1));
    const ab = spec.abRange
      ? Math.round((spec.abRange[0] + Math.random() * (spec.abRange[1] - spec.abRange[0])) * 1000) / 1000
      : null;
    if (lv < AUCTION_MIN_BUILDING_LEVEL && (ab === null || ab < AUCTION_MIN_ABUNDANCE)) continue;
    // D-48: Start bid equals actual building scrap value (bv)
    const startBid = getBuildingScrapValue(spec.type, lv);
    // D-52: Scale AI bidder count & multipliers by building tier, level, and abundance percentile
    const bidderCount = Math.min(8, Math.max(3, 2 + Math.floor(lv / 2) + (ab && ab >= 0.96 ? 2 : 1)));
    const abMult = ab ? 1 + (ab - 0.9) * 4.5 : 1;
    const aiSealedBids = Array.from({ length: bidderCount }, (_, bIdx) => ({
      bidder: PARTNERS[(i + bIdx) % PARTNERS.length].name,
      amount: Math.round(
        startBid * spec.tierMult * abMult * (0.94 + Math.random() * 0.24 + (bIdx === 0 ? 0.08 : 0))
      ),
    }));
    list.push({
      id: `AUC-${s.nextAuctionSeq++}`,
      buildingType: spec.type,
      level: lv,
      abundance: ab,
      currentBidUsd: startBid,
      startingBidUsd: startBid,
      buyNowUsd: 0, // CMP-079: Sealed-bid Vickrey auctions have no Buy Now
      highestBidder: 'Sealed Auction',
      playerIsHighest: false,
      endsTotalHours: s.totalHours + AUCTION_DURATION_HOURS,
      sellerName: sellers[(i + s.day + 1) % sellers.length],
      notes: `${spec.note} · Sealed-bid Vickrey (pay 2nd highest)`,
      isSealedBid: true,
      feeRate: AUCTION_SELLER_FEE_RATE,
      bidCount: bidderCount,
      aiSealedBids,
    });
  }
  s.auctions = list;
}

function awardAuctionPlot(s: GameState, auc: BuildingAuction, pricePaid: number, cb?: SimCallbacks): boolean {
  const emptyPlot = s.plots.find((p, i) => i < s.unlockedSlots && p.buildingType === null);
  if (!emptyPlot) {
    cb?.onToast?.(`Auction won (${BUILDINGS[auc.buildingType]?.name}), but no open unlocked plot! Refunded $${pricePaid.toLocaleString()}.`, 'warn');
    s.cash = round2(s.cash + pricePaid);
    return false;
  }
  emptyPlot.buildingType = auc.buildingType;
  emptyPlot.level = auc.level;
  emptyPlot.abundance = auc.abundance ?? null;
  emptyPlot.hasRobots = false;
  emptyPlot.robotsInstalled = false;
  emptyPlot.construction = null;
  emptyPlot.production = null;
  emptyPlot.retail = null;
  if (typeof auc.abundance === 'number') {
    s.maxAbundanceRolled = Math.max(s.maxAbundanceRolled ?? 0, Math.round(auc.abundance * 1000) / 10);
  }
  recordTransaction(s, 'construction', `Auction win: Lv.${auc.level} ${BUILDINGS[auc.buildingType]?.name}`, -pricePaid);
  checkAchievements(s, cb);
  checkCertificates(s, cb);
  cb?.onSfx?.('build');
  cb?.onToast?.(
    `Won ${BUILDINGS[auc.buildingType]?.name} Lv.${auc.level}${auc.abundance ? ` (${(auc.abundance * 100).toFixed(1)}% ab.)` : ''} -> placed on Plot #${emptyPlot.index + 1}!`,
    'good'
  );
  return true;
}

/** UI feature gate for Building Auctions while Live Exchange stabilizes. Engine auction functions remain intact for save/load & invariants. */
export const AUCTIONS_LOCKED = true;

export function placeAuctionBid(s: GameState, auctionId: string, bidUsd: number, cb?: SimCallbacks): boolean {
  if (s.playerLevel < AUCTION_UNLOCK_LEVEL && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Building Auctions unlock at Company Level ${AUCTION_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  const auc = s.auctions.find((a) => a.id === auctionId);
  if (!auc) return false;
  const minBid = Math.max(1, auc.startingBidUsd ?? auc.currentBidUsd);
  const roundedBid = Math.round(bidUsd);
  // D-49: Reject bids below minimum rather than silently bumping up
  if (!Number.isFinite(roundedBid) || roundedBid < minBid) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Bid rejected: must be at least $${minBid.toLocaleString()} (minimum scrap value).`, 'warn');
    return false;
  }
  if (auc.isSealedBid) {
    // D-49 & D-50: Do not leak highest-bidder status and defer cash check to settlement
    auc.playerSealedBidUsd = roundedBid;
    auc.mySealedBidUsd = roundedBid;
    auc.playerIsHighest = false;
    cb?.onSfx?.('click');
    cb?.onToast?.(
      `Sealed Vickrey bid recorded: $${roundedBid.toLocaleString()} (cash checked at settlement; pay 2nd-highest if you win).`,
      'info'
    );
    return true;
  }
  // Legacy non-sealed auction fallback (deprecated — Classic parity uses sealed Vickrey auctions)
  const minNextBid = Math.max(minBid, Math.ceil(auc.currentBidUsd * 1.05));
  if (roundedBid < minNextBid) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Bid rejected: must be at least $${minNextBid.toLocaleString()} (+5% over current bid).`, 'warn');
    return false;
  }
  if (!hasEnoughCash(s, roundedBid)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${roundedBid.toLocaleString()} cash to bid.`, 'bad');
    return false;
  }
  auc.currentBidUsd = roundedBid;
  auc.highestBidder = s.companyName;
  auc.playerIsHighest = true;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Bid placed: $${auc.currentBidUsd.toLocaleString()} on ${BUILDINGS[auc.buildingType]?.name} Lv.${auc.level}.`, 'info');
  return true;
}

export function withdrawAuctionBid(s: GameState, auctionId: string, cb?: SimCallbacks): boolean {
  const auc = s.auctions.find((a) => a.id === auctionId);
  if (!auc || !auc.isSealedBid) return false;
  if (!auc.playerSealedBidUsd && !auc.mySealedBidUsd) {
    cb?.onToast?.('No active sealed bid to withdraw.', 'warn');
    return false;
  }
  auc.playerSealedBidUsd = undefined;
  auc.mySealedBidUsd = undefined;
  auc.playerIsHighest = false;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Withdrew sealed bid on ${auc.id}.`, 'info');
  return true;
}

export function unlockSimilarAuctions(s: GameState, buildingType: BuildingType, cb?: SimCallbacks): boolean {
  if (!s.similarAuctionUnlocks) s.similarAuctionUnlocks = {};
  const existingExp = s.similarAuctionUnlocks[buildingType] ?? 0;
  if (existingExp > s.totalHours) {
    cb?.onToast?.(`Similar Auctions for ${BUILDINGS[buildingType]?.name ?? buildingType} is already unlocked.`, 'info');
    return true;
  }
  if (!spendBoosts(s, AUCTION_SIMILAR_LOOKUP_SB)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${AUCTION_SIMILAR_LOOKUP_SB} Sim Boosts to unlock 24h Similar Auctions history.`, 'bad');
    return false;
  }
  s.similarAuctionUnlocks[buildingType] = s.totalHours + 24;
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Unlocked 24h Similar Auctions history for ${BUILDINGS[buildingType]?.name ?? buildingType} (-${AUCTION_SIMILAR_LOOKUP_SB} SB).`,
    'good'
  );
  return true;
}

export function buyNowAuction(_s: GameState, _auctionId: string, cb?: SimCallbacks): boolean {
  // CMP-079: Sealed-bid Vickrey auctions do not support Buy Now.
  cb?.onSfx?.('error');
  cb?.onToast?.('Auctions use 24h sealed-bid Vickrey bidding (no Buy Now). Submit a sealed bid instead.', 'warn');
  return false;
}

export function generateGovOrders(s: GameState): void {
  const agencies = ['National Infrastructure Board', 'Federal Agri Reserve', 'Orbital Procurement Office', 'Civic Energy Authority'];
  const items: ResourceId[] = ['reinforced_concrete', 'bricks', 'water', 'power', 'apples', 'bread', 'steel', 'electronic_components', 'sub_orbital_rocket'];
  const list: GovernmentOrder[] = [];
  for (let i = 0; i < 3; i++) {
    const itemId = items[(i + s.day * 2) % items.length];
    if (!RESOURCES[itemId]) continue;
    const minQuality = Math.min(3, Math.floor((s.playerLevel - 1) / 8) + (i === 2 ? 1 : 0));
    const bonusPct = 6 + Math.floor(Math.random() * 7); // +6%..+12%
    const spot = getSpotPrice(s, itemId, minQuality);
    const qty = Math.max(2, Math.min(500, Math.round(600 / Math.max(1, Math.sqrt(RESOURCES[itemId].basePrice)))));
    list.push({
      id: `GOV-${s.day}-${i + 1}`,
      agencyName: agencies[(i + s.day) % agencies.length],
      itemId,
      minQuality,
      qty,
      rewardPerUnit: round2(spot * (1 + bonusPct / 100)),
      bonusPctOverSpot: bonusPct,
      deadlineTotalHours: s.totalHours + 36 + i * 24,
      status: 'open',
    });
  }
  s.govOrders = list;
}

export function fulfillGovOrder(s: GameState, orderId: string, cb?: SimCallbacks): boolean {
  const ord = s.govOrders.find((o) => o.id === orderId && o.status === 'open');
  if (!ord) return false;
  const res = consumeInventoryMinQuality(s, ord.itemId, ord.qty, ord.minQuality);
  if (!res.ok) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${ord.qty} ${RESOURCES[ord.itemId]?.name} (Q${ord.minQuality}+, unblocked).`, 'bad');
    return false;
  }
  const payout = round2(ord.qty * ord.rewardPerUnit);
  s.cash = round2(s.cash + payout);
  s.dailyRevenue = round2(s.dailyRevenue + payout);
  s.lifetimeRevenue = round2(s.lifetimeRevenue + payout);
  s.lifetimeProfit = round2(s.lifetimeProfit + (payout - res.costBasis));
  s.accounting.contractRevenue = round2(s.accounting.contractRevenue + payout);
  s.accounting.cogs = round2(s.accounting.cogs + res.costBasis);
  s.totalContractsCompleted = (s.totalContractsCompleted ?? 0) + 1;
  ord.status = 'fulfilled';
  recordTransaction(s, 'revenue', `Gov Order ${ord.id}: ${ord.qty} ${RESOURCES[ord.itemId]?.name}`, payout, ord.itemId, ord.qty);
  checkAchievements(s, cb);
  checkCertificates(s, cb);
  cb?.onSfx?.('contract');
  cb?.onToast?.(`Fulfilled ${ord.agencyName} tender (+$${payout.toLocaleString()}, +${ord.bonusPctOverSpot}% bonus)!`, 'good');
  return true;
}

export function commitGovOrder(s: GameState, orderId: string, cb?: SimCallbacks): boolean {
  const ord = s.govOrders.find((o) => o.id === orderId && o.status === 'open');
  if (!ord) return false;
  if (ord.playerCommitted) {
    cb?.onToast?.(`Already committed to ${ord.id}.`, 'info');
    return true;
  }
  ord.playerCommitted = true;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Committed to ${ord.agencyName} tender ${ord.id}. 5% deposit forfeited if missed!`, 'info');
  return true;
}

function settleExpiredAuctionsAndGovOrders(s: GameState, cb?: SimCallbacks): void {
  const remAuc: BuildingAuction[] = [];
  for (const auc of s.auctions) {
    if (s.totalHours >= auc.endsTotalHours) {
      if (activeOfflineAccum) activeOfflineAccum.auctionsSettled += 1;
      if (auc.isPlayerListing) {
        const plotIdx = auc.playerPlotIndex ?? -1;
        const plot = s.plots[plotIdx];
        const minBid = auc.startingBidUsd ?? auc.currentBidUsd;
        const sealedEntries = (Array.isArray(auc.aiSealedBids) ? auc.aiSealedBids : [])
          .map((b) => (typeof b === 'number' ? { bidder: 'Rival Corp', amount: b } : b))
          .filter((b) => b.amount >= minBid)
          .sort((a, b) => b.amount - a.amount);
        // D-12 & D-51: Vickrey second-price settlement for player listings; NPC buyout at 0.80 * minBid if unbid
        let winnerName = 'NPC Liquidator';
        let grossPrice = Math.round(minBid * (1 - (auc.feeRate ?? AUCTION_SELLER_FEE_RATE)));
        let fee = 0;
        let netProceeds = grossPrice;
        if (sealedEntries.length > 0) {
          winnerName = sealedEntries[0].bidder;
          grossPrice = sealedEntries.length >= 2 ? Math.max(minBid, sealedEntries[1].amount) : minBid;
          fee = round2(grossPrice * (auc.feeRate ?? AUCTION_SELLER_FEE_RATE));
          netProceeds = round2(grossPrice - fee);
        }
        s.cash = round2(s.cash + netProceeds);
        s.dailyRevenue = round2(s.dailyRevenue + netProceeds);
        s.lifetimeRevenue = round2(s.lifetimeRevenue + netProceeds);
        if (fee > 0) s.accounting.marketFees = round2(s.accounting.marketFees + fee);
        recordTransaction(
          s,
          'trade',
          sealedEntries.length > 0
            ? `Auction sold Lv.${auc.level} ${BUILDINGS[auc.buildingType]?.shortName ?? auc.buildingType} to ${winnerName} (-20% fee)`
            : `Auction NPC buyout Lv.${auc.level} ${BUILDINGS[auc.buildingType]?.shortName ?? auc.buildingType} (80% min bid)`,
          netProceeds
        );
        if (plot && plot.index === plotIdx && plot.buildingType === auc.buildingType) {
          plot.buildingType = null;
          plot.customName = null;
          plot.level = 0;
          plot.hasRobots = false;
          plot.robotsInstalled = false;
          plot.robotsCount = 0;
          plot.robotsQuality = undefined;
          plot.robotInstall = null;
          plot.abundance = null;
          plot.construction = null;
          plot.production = null;
          plot.productionQueue = [];
          plot.retail = null;
          plot.inAuction = false;
        }
        cb?.onSfx?.('cash');
        cb?.onToast?.(
          sealedEntries.length > 0
            ? `Auction closed! ${winnerName} won your Lv.${auc.level} ${BUILDINGS[auc.buildingType]?.name ?? auc.buildingType} at Vickrey price $${grossPrice.toLocaleString()} (net $${netProceeds.toLocaleString()}).`
            : `No bids on ${auc.id}: NPC bought out your building at $${netProceeds.toLocaleString()} (min bid - 20%).`,
          sealedEntries.length > 0 ? 'good' : 'info'
        );
      } else if (auc.isSealedBid && (auc.playerSealedBidUsd ?? 0) > 0) {
        // CMP-079: Vickrey second-price auction settlement
        const playerBid = auc.playerSealedBidUsd ?? 0;
        const aiBids = Array.isArray(auc.aiSealedBids) && auc.aiSealedBids.length > 0
          ? auc.aiSealedBids.map((b) => (typeof b === 'number' ? b : b.amount))
          : [auc.currentBidUsd];
        const maxAi = Math.max(...aiBids);
        if (playerBid > maxAi) {
          const clearingPrice = Math.min(playerBid, Math.max(auc.startingBidUsd ?? auc.currentBidUsd, maxAi));
          if (hasEnoughCash(s, clearingPrice)) {
            deductCash(s, clearingPrice);
            const hasEmpty = s.plots.some((p, i) => i < s.unlockedSlots && p.buildingType === null);
            if (hasEmpty) {
              awardAuctionPlot(s, auc, clearingPrice, cb);
            } else {
              // CMP-079: Send won building to Reposition Queue (max 35)
              if (!Array.isArray(s.repositionQueue)) s.repositionQueue = [];
              if (s.repositionQueue.length < REPOSITION_QUEUE_MAX) {
                s.repositionQueue.push({
                  id: `REP-${Date.now()}-${Math.floor(Math.random() * 999)}`,
                  buildingType: auc.buildingType,
                  level: auc.level,
                  abundance: auc.abundance ?? null,
                  acquiredDay: s.day,
                  source: `Auction ${auc.id}`,
                });
                recordTransaction(s, 'construction', `Auction win (queued): Lv.${auc.level} ${BUILDINGS[auc.buildingType]?.name}`, -clearingPrice);
                cb?.onToast?.(`Won Vickrey auction ${auc.id} at 2nd-highest price $${clearingPrice.toLocaleString()} -> sent to Reposition Queue!`, 'good');
              } else {
                s.cash = round2(s.cash + clearingPrice);
                cb?.onToast?.(`Reposition Queue full (35/35). Refunded $${clearingPrice.toLocaleString()}.`, 'warn');
              }
            }
          } else {
            cb?.onToast?.(`Won auction ${auc.id} but lacked $${clearingPrice.toLocaleString()} cash at settlement.`, 'bad');
          }
        } else {
          cb?.onToast?.(`Outbid on sealed auction ${auc.id} (winning bid exceeded $${playerBid.toLocaleString()}).`, 'info');
        }
      } else if (auc.playerIsHighest && hasEnoughCash(s, auc.currentBidUsd)) {
        deductCash(s, auc.currentBidUsd);
        awardAuctionPlot(s, auc, auc.currentBidUsd, cb);
      } else if (auc.playerIsHighest) {
        cb?.onToast?.(`Lost auction ${auc.id}: insufficient cash for winning bid.`, 'bad');
      }
    } else {
      remAuc.push(auc);
    }
  }
  s.auctions = remAuc;

  for (const o of s.govOrders) {
    if (o.status === 'open' && s.totalHours >= o.deadlineTotalHours) {
      o.status = 'expired';
      // D-56: Only forfeit 5% deposit on orders the player actually committed to
      if (o.playerCommitted) {
        const deposit = round2(o.qty * o.rewardPerUnit * 0.05);
        s.govOrderForfeitedDeposits = round2((s.govOrderForfeitedDeposits ?? 0) + deposit);
        s.accounting.constructionLoss = round2(s.accounting.constructionLoss + deposit);
        cb?.onToast?.(`Missed committed Gov Order ${o.id}: forfeited $${deposit.toLocaleString()} deposit.`, 'bad');
      }
    }
  }
}

// ---------- TABS-05: Chat Channels, Trade Tags, Partner DMs & Newspaper Archive ----------

export function postChatMessage(
  s: GameState,
  channel: 'general' | 'trade' | 'help',
  rawText: string,
  cb?: SimCallbacks
): boolean {
  const text = rawText.trim();
  if (!text) return false;
  const tagMatch = text.match(/:([a-z0-9_]+):/i);
  const tagId = tagMatch && RESOURCES[tagMatch[1].toLowerCase()] ? tagMatch[1].toLowerCase() : undefined;
  const msg: PlayerChatMessage = {
    id: `CHAT-${s.nextMsgSeq++}`,
    channel,
    authorName: s.companyName,
    text,
    day: s.day,
    hour: Math.floor(s.hour),
    isPlayer: true,
    itemTag: tagId,
  };
  s.chatMessages.push(msg);
  if (s.chatMessages.length > 80) s.chatMessages.shift();

  // Trade ads with :item: tag occasionally spark a matching incoming B2B offer
  if (channel === 'trade' && tagId && Math.random() < 0.65) {
    const partner = PARTNERS.find((p) => p.preferredItems.includes(tagId)) ?? PARTNERS[Math.floor(Math.random() * PARTNERS.length)];
    const spot = getSpotPrice(s, tagId, 0);
    const qty = Math.max(5, Math.min(200, Math.round(120 / Math.sqrt(Math.max(0.5, RESOURCES[tagId].basePrice)))));
    s.contracts.unshift({
      id: `CTR-${s.nextContractSeq++}`,
      partnerId: partner.id,
      direction: 'buy_from_player',
      itemId: tagId,
      quality: 0,
      qty,
      unitPrice: round2(spot * (1.03 + Math.random() * 0.05)),
      status: 'incoming',
      createdDay: s.day,
      expiresInHours: 24,
      isOutgoing: false,
    });
    cb?.onToast?.(`${partner.name} spotted your trade ad and sent an incoming offer for ${RESOURCES[tagId].name}!`, 'good');
  }
  cb?.onSfx?.('click');
  return true;
}

export function sendPartnerDm(
  s: GameState,
  partnerId: string,
  rawText: string,
  cb?: SimCallbacks
): boolean {
  const partner = PARTNERS.find((p) => p.id === partnerId);
  const text = rawText.trim();
  if (!partner || !text) return false;
  s.partnerMessages.push({
    id: `MSG-${s.nextMsgSeq++}`,
    partnerId,
    sender: 'player',
    text,
    day: s.day,
    hour: Math.floor(s.hour),
  });
  const isAiLive = Boolean(s.aiSettings?.enabled && s.aiCompanies?.[partnerId]?.enabled);
  if (isAiLive && cb?.onAiTrigger) {
    cb.onAiTrigger(partnerId, 'PLAYER_DM_RECEIVED', { dmText: text });
    cb?.onSfx?.('click');
    return true;
  }
  const replyPool = [
    `Thanks for reaching out from ${s.companyName}! We are actively sourcing ${RESOURCES[partner.preferredItems[0]]?.name ?? 'goods'}.`,
    `Appreciated — send an outgoing contract at fair market value and our team will review it quickly.`,
    `Always good hearing from you. Our reliability stands at ${partner.reliability}% this quarter.`,
  ];
  s.partnerMessages.push({
    id: `MSG-${s.nextMsgSeq++}`,
    partnerId,
    sender: 'partner',
    text: replyPool[s.nextMsgSeq % replyPool.length],
    day: s.day,
    hour: Math.floor(s.hour),
  });
  if (s.partnerMessages.length > 120) s.partnerMessages = s.partnerMessages.slice(-120);
  cb?.onSfx?.('click');
  return true;
}

export function archiveNewspaperIssue(s: GameState): void {
  if (!Array.isArray(s.newspaperArchive)) s.newspaperArchive = [];
  const meta = ECONOMY_PHASE_META[s.economyPhase];
  const issueNum = s.nextNewspaperSeq++;
  const modList = s.activeModifiers.slice(0, 3).map((m) => `${m.itemName} (${m.speedModifierPct > 0 ? '+' : ''}${m.speedModifierPct}%)`);
  const issue: NewspaperIssue = {
    id: `PAPER-${issueNum}`,
    issueNumber: issueNum,
    day: s.day,
    title: `Company Times #${issueNum} — Day ${s.day} (${meta.label})`,
    summary: `Economy stands in ${meta.label}. Your Company Value is $${Math.round(getCompanyValue(s)).toLocaleString()} with ${getEffectiveAoPct(s).toFixed(2)}% AO.`,
    highlights: [
      `Credit Rating: ${getCreditRating(s).rating}`,
      `Active Modifiers: ${modList.join(', ') || 'None'}`,
      `Active Season: ${s.activeSeason.toUpperCase()}`,
    ],
    phase: s.economyPhase,
  };
  s.newspaperArchive.unshift(issue);
  if (s.newspaperArchive.length > 20) s.newspaperArchive.length = 20;
}

// ---------- TABS-03: Company Profile & Realm Rankings ----------

export function updateCompanyProfile(
  s: GameState,
  updates: { name?: string; bio?: string; tags?: string[]; logoColor?: string; logoIcon?: string },
  cb?: SimCallbacks
): void {
  if (typeof updates.name === 'string' && updates.name.trim()) {
    const nextName = updates.name.trim().slice(0, 40);
    // CMP-090: Charge 15 Sim Boosts when changing company name
    if (nextName !== s.companyName) {
      if (!spendBoosts(s, SIMBOOST_NAME_CHANGE_COST)) {
        cb?.onSfx?.('error');
        cb?.onToast?.(`Need ${SIMBOOST_NAME_CHANGE_COST} Sim Boosts to change company name.`, 'bad');
        return;
      }
      s.companyName = nextName;
    }
  }
  if (typeof updates.bio === 'string') {
    s.companyBio = updates.bio.trim().slice(0, 240);
  }
  if (Array.isArray(updates.tags)) {
    s.companyTags = updates.tags
      .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9+_-]/g, ''))
      .filter(Boolean)
      .slice(0, 5);
  }
  if (updates.logoColor) s.companyLogoColor = updates.logoColor;
  if (updates.logoIcon) s.companyLogoIcon = updates.logoIcon;
  cb?.onSfx?.('click');
  cb?.onToast?.('Company profile updated.', 'good');
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  specialty: string;
  cv: number;
  isPlayer: boolean;
  rating: string;
  partnerId?: string;
}

export function getLeaderboardEntries(s: GameState): LeaderboardEntry[] {
  const playerCv = getCompanyValue(s);
  const rivals: Array<{ name: string; specialty: string; cv: number; rating: string; partnerId: string }> =
    PARTNERS.map((p) => ({
      partnerId: p.id,
      name: p.name,
      specialty: p.specialty,
      cv: p.cv ?? 1_000_000,
      rating: p.rating ?? 'A',
    }));
  const merged: LeaderboardEntry[] = [
    ...rivals.map((r) => ({ ...r, rank: 0, isPlayer: false })),
    {
      rank: 0,
      name: s.companyName,
      specialty: s.companyTags.length ? s.companyTags.map((t) => `#${t}`).join(' ') : 'Independent',
      cv: playerCv,
      isPlayer: true,
      rating: getCreditRating(s).rating,
    },
  ];
  merged.sort((a, b) => b.cv - a.cv);
  merged.forEach((e, i) => { e.rank = i + 1; });
  return merged;
}

// ---------- WIKI-01 & FIX-07: Building Visual Tiers & Clickable Wiki Calculators ----------

export function getBuildingVisualTier(level: number): 1 | 2 | 3 | 4 | 5 | 6 {
  if (level > 20) return 6;
  if (level >= 17) return 5;
  if (level >= 13) return 4;
  if (level >= 8) return 3;
  if (level >= 4) return 2;
  return 1;
}

export interface WikiRecipeLink {
  buildingType: BuildingType;
  buildingName: string;
  recipeId: string;
  outputId: ResourceId;
  outputName: string;
  qtyPerOutput: number;
  outputSpotPrice: number;
}

export function getWikiItemDetails(s: GameState, itemId: ResourceId) {
  const item = RESOURCES[itemId];
  if (!item) return null;
  let producerBuildingType: BuildingType | null = null;
  let producerRecipe = null;
  const usedIn: WikiRecipeLink[] = [];
  const soldAtBuildings: Array<{ buildingType: BuildingType; buildingName: string }> = [];

  for (const b of BUILDING_LIST) {
    for (const r of b.recipes) {
      if (r.outputId === itemId && !producerBuildingType) {
        producerBuildingType = b.type;
        producerRecipe = r;
      }
      for (const inp of r.inputs) {
        if (inp.itemId === itemId) {
          usedIn.push({
            buildingType: b.type,
            buildingName: b.name,
            recipeId: r.id,
            outputId: r.outputId,
            outputName: RESOURCES[r.outputId]?.name ?? r.outputId,
            qtyPerOutput: r.outputQty > 0 ? Math.round((inp.qty / r.outputQty) * 1000) / 1000 : inp.qty,
            outputSpotPrice: getSpotPrice(s, r.outputId, 0),
          });
        }
      }
    }
    if (b.isRetail && b.sellsItems?.includes(itemId)) {
      soldAtBuildings.push({ buildingType: b.type, buildingName: b.name });
    }
  }

  const reqResearchItemId = getRequiredResearchItem(itemId);
  const supportsQ = itemSupportsQuality(itemId);
  const ownedPatents = supportsQ ? (s.patents[itemId] ?? 0) : 0;
  const unlockedQ = supportsQ ? (s.qualityUnlocks[itemId] ?? 0) : 0;
  let cumulativeNext = 0;
  if (supportsQ) {
    for (let q = 1; q <= Math.min(12, unlockedQ + 1); q++) {
      cumulativeNext += PATENTS_PER_QUALITY[q] ?? 10000;
    }
  }

  const activeMod = s.activeModifiers.find((m) => m.itemId === itemId) ?? null;
  const ownedPlot = s.plots.find(
    (p) => p.buildingType === producerBuildingType && p.production?.outputId === itemId
  ) ?? s.plots.find((p) => p.buildingType === producerBuildingType) ?? null;

  return {
    item,
    isExchangeable: !NON_EXCHANGEABLE_ITEMS.has(itemId),
    totalOwnedQty: getTotalOwnedQty(s, itemId),
    activeMod,
    producerBuildingType,
    producerBuilding: producerBuildingType ? BUILDINGS[producerBuildingType] : null,
    producerRecipe,
    usedIn,
    soldAtBuildings,
    reqResearchItemId,
    ownedPatents,
    unlockedQ,
    patentsForNextQ: cumulativeNext,
    patentProbPct: round2(getPatentProbability(s) * 100),
    ownedPlot,
    entry: s.market[itemId],
  };
}

export function computeWikiProfitPerHour(
  s: GameState,
  itemId: ResourceId,
  level: number,
  quality: number,
  withRobots: boolean,
  sourceMode: 'own' | 'spot',
  channel: 'exchange' | 'contract' | 'retail'
): {
  unitsPerHr: number;
  revenuePerHr: number;
  inputCostPerHr: number;
  wagePerHr: number;
  feeAndTrPerHr: number;
  profitPerHr: number;
  marginPct: number;
  breakEven: number;
} | null {
  const details = getWikiItemDetails(s, itemId);
  if (!details || !details.producerBuilding || !details.producerRecipe) return null;
  const b = details.producerBuilding;
  const r = details.producerRecipe;
  const lv = Math.max(1, level);
  const q = sanitizeItemQuality(itemId, quality);
  const reqInQ = Math.max(0, q - 1);

  const l1Uph = r.l1UnitsPerHour ?? (r.outputQty / Math.max(0.1, r.hoursPerBatch));
  const modPct = getItemSpeedModifierPct(s, itemId);
  const modMult = Math.min(MAX_WEATHER_SPEED_MULTIPLIER, Math.max(MIN_WEATHER_SPEED_MULTIPLIER, 1 + modPct / 100));
  const unitsPerHr = l1Uph * lv * getProductionSpeedMult(s) * modMult;

  const baseWage = AVERAGE_SALARY * (b.salaryModifier ?? 1) * lv;
  const aoMult = 1 + getEffectiveAoPct(s) / 100;
  const robotMult = withRobots && b.eligibleForRobots ? 0.97 : 1;
  const wagePerHr = baseWage * aoMult * robotMult;

  let inputCostPerUnit = 0;
  for (const inp of r.inputs) {
    const qtyPerOut = inp.qty / Math.max(1, r.outputQty);
    const lot = s.inventory.find((l) => l.itemId === inp.itemId && l.quality >= reqInQ);
    const unitCost =
      sourceMode === 'own' && lot ? lot.avgCost : getSpotPrice(s, inp.itemId, reqInQ);
    inputCostPerUnit += qtyPerOut * unitCost;
  }
  const inputCostPerHr = inputCostPerUnit * unitsPerHr;

  const spotSell = getSpotPrice(s, itemId, q);
  const trUnit = s.market.transport?.price ?? 0.37;
  const unitSalePrice = channel === 'retail' ? spotSell * 1.18 * getRetailMarginBonus(s) : spotSell;
  // D-67: Use live Exchange fee rate (4%) and route transport through getTransportCost() / isTransportExempt()
  const feeRate = channel === 'exchange' ? getMarketFeeRate(s) : 0;
  const trUnitsPerItem = channel === 'retail' ? 0 : getTransportCost(itemId, 1, channel === 'contract');
  const trCostPerUnit = trUnitsPerItem * trUnit;

  const revenuePerHr = unitSalePrice * unitsPerHr;
  const feeAndTrPerHr = (unitSalePrice * feeRate + trCostPerUnit) * unitsPerHr;
  const profitPerHr = revenuePerHr - inputCostPerHr - wagePerHr - feeAndTrPerHr;
  const marginPct = revenuePerHr > 0 ? (profitPerHr / revenuePerHr) * 100 : 0;
  const breakEven = unitsPerHr > 0 ? (inputCostPerHr + wagePerHr + trCostPerUnit * unitsPerHr) / (unitsPerHr * (1 - feeRate)) : 0;

  return {
    unitsPerHr: round2(unitsPerHr),
    revenuePerHr: round2(revenuePerHr),
    inputCostPerHr: round2(inputCostPerHr),
    wagePerHr: round2(wagePerHr),
    feeAndTrPerHr: round2(feeAndTrPerHr),
    profitPerHr: round2(profitPerHr),
    marginPct: round2(marginPct),
    breakEven: round2(breakEven),
  };
}

export function getWikiBuildingDetails(s: GameState, buildingType: BuildingType) {
  const def = BUILDINGS[buildingType];
  if (!def) return null;
  const ownedPlots = s.plots.filter((p) => p.buildingType === buildingType);
  const maxLevel = def.maxLevel ?? Infinity;
  const baseWageL1 = AVERAGE_SALARY * (def.salaryModifier ?? 1);
  return {
    def,
    maxLevel,
    baseWageL1: round2(baseWageL1),
    ownedPlots,
    aoPct: getEffectiveAoPct(s),
    tiers: [1, 2, 3, 6, 10, 15, 25, 50],
  };
}

// =========================================================================
// v4: Persistent AI Rival Companies, Auctions, Poaching, Templates, Offline
// =========================================================================

const AI_PERSONALITIES: Record<string, string> = {
  verdant: 'Steady agri-commodities producer; values reliable long-term contracts and low debt.',
  ironclad: 'Aggressive industrial expansionist; hoards raw ores, builds high-level mines, prices firmly.',
  novatech: 'Quality perfectionist; pushes R&D patents aggressively and targets high-margin electronics.',
  orbital_dynamics: 'High-risk aerospace pioneer; invests heavily in rockets, bonds, and elite executives.',
  meridian: 'Fast-turnover food processor; prefers balanced cash flow and frequent spot trades.',
  solstice: 'High-volume grocery & dining retailer; secures fresh farm/bakery contracts at steady margins.',
  vanguard_auto: 'Vertically integrated automaker; protects supply chains with strong trust-based partnerships.',
  crestline: 'Conservative cash-hoarder and energy wholesaler; buys dips on the Exchange and supplies fuels.',
  atelier_luxe: 'Luxury retail strategist; seeks Q4+ fashion goods and high-margin storefront sales.',
  clearstream: 'Analytical utilities & logistics operator; maximizes power, water, and transport reliability.',
};

const DEFAULT_ENABLED_AI_IDS = new Set(['verdant', 'ironclad', 'novatech', 'orbital_dynamics']);

function buildInitialPartnerRelations(partner: (typeof PARTNERS)[number], playerTrust: number) {
  const relations: Record<string, NonNullable<AiCompanyState['memory']['partnerRelations']>[string]> = {
    player: {
      partnerId: 'player',
      isPlayer: true,
      trust: playerTrust,
      dealsCompleted: 0,
      dealsDeclined: 0,
      notes: 'Primary realm trade counterparty.',
    },
  };
  const myProduces = new Set(partner.producesItems ?? partner.preferredItems);
  const myNeeds = new Set(partner.needsItems ?? []);
  for (const other of PARTNERS) {
    if (other.id === partner.id) continue;
    const otherProduces = other.producesItems ?? other.preferredItems;
    const otherNeeds = other.needsItems ?? [];
    const complementary =
      otherProduces.some((id) => myNeeds.has(id)) || otherNeeds.some((id) => myProduces.has(id));
    relations[other.id] = {
      partnerId: other.id,
      isPlayer: false,
      trust: complementary ? 12 : 0,
      dealsCompleted: 0,
      dealsDeclined: 0,
      notes: complementary ? `Complementary supply chain (${other.specialty}).` : '',
    };
  }
  return relations;
}

function buildInitialStrategicPlan(
  partner: (typeof PARTNERS)[number],
  nowMs: number,
  staggerMinutes: number
): NonNullable<AiCompanyState['memory']['strategicPlan']> {
  const primaryItem = RESOURCES[partner.preferredItems[0]]?.name ?? 'specialty goods';
  const partnerPeers = PARTNERS.filter(
    (o) =>
      o.id !== partner.id &&
      ((o.producesItems ?? []).some((id) => (partner.needsItems ?? []).includes(id)) ||
        (o.needsItems ?? []).some((id) => (partner.producesItems ?? []).includes(id)))
  )
    .slice(0, 2)
    .map((o) => o.id);
  return {
    currentGoal: `Grow ${partner.specialty} output and trade ${primaryItem} profitably.`,
    horizonHours: 4,
    createdAtMs: nowMs,
    nextReviewAtMs: nowMs + staggerMinutes * 60_000,
    phase: 'optimization',
    milestones: [
      {
        id: 'M1',
        action: `Keep core ${partner.specialty} plots actively producing`,
        targetMetric: '0 idle production plots',
        status: 'in_progress',
      },
      {
        id: 'M2',
        action: 'Negotiate fair win-win B2B supply contracts and maintain cash buffer',
        targetMetric: 'Cash > $25,000',
        status: 'pending',
      },
    ],
    preferredPartners: ['player', ...partnerPeers],
    fallbackAction: `Produce ${primaryItem} and sell surplus above Exchange net`,
  };
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

const ALLOWED_AI_MODELS: AiPlannerModel[] = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
];
const ALLOWED_AI_THINKING: AiThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];

export function createDefaultAiSettings(): AiSettings {
  return {
    enabled: true,
    callsToday: 0,
    callsDayKey: todayKey(),
    plannerModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-3.1-flash-lite',
    thinkingLevel: 'high',
    dmThinkingLevel: 'medium',
    useFastTriage: true,
  };
}

export function hydrateAiSettings(raw: unknown): AiSettings {
  const base = createDefaultAiSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<AiSettings>;
  const dayKey = todayKey();
  const sameDay = r.callsDayKey === dayKey;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    callsToday: sameDay && Number.isFinite(r.callsToday) ? Math.max(0, Math.round(r.callsToday!)) : 0,
    callsDayKey: dayKey,
    plannerModel: r.plannerModel && ALLOWED_AI_MODELS.includes(r.plannerModel) ? r.plannerModel : base.plannerModel,
    fallbackModel: r.fallbackModel && ALLOWED_AI_MODELS.includes(r.fallbackModel) ? r.fallbackModel : base.fallbackModel,
    thinkingLevel: r.thinkingLevel && ALLOWED_AI_THINKING.includes(r.thinkingLevel) ? r.thinkingLevel : base.thinkingLevel,
    dmThinkingLevel: r.dmThinkingLevel && ALLOWED_AI_THINKING.includes(r.dmThinkingLevel) ? r.dmThinkingLevel : base.dmThinkingLevel,
    useFastTriage: typeof r.useFastTriage === 'boolean' ? r.useFastTriage : base.useFastTriage,
  };
}

export function updateAiModelSettings(
  s: GameState,
  patch: Partial<Pick<AiSettings, 'plannerModel' | 'fallbackModel' | 'thinkingLevel' | 'dmThinkingLevel' | 'useFastTriage'>>
): AiSettings {
  if (!s.aiSettings) s.aiSettings = createDefaultAiSettings();
  if (patch.plannerModel && ALLOWED_AI_MODELS.includes(patch.plannerModel)) {
    s.aiSettings.plannerModel = patch.plannerModel;
  }
  if (patch.fallbackModel && ALLOWED_AI_MODELS.includes(patch.fallbackModel)) {
    s.aiSettings.fallbackModel = patch.fallbackModel;
  }
  if (patch.thinkingLevel && ALLOWED_AI_THINKING.includes(patch.thinkingLevel)) {
    s.aiSettings.thinkingLevel = patch.thinkingLevel;
  }
  if (patch.dmThinkingLevel && ALLOWED_AI_THINKING.includes(patch.dmThinkingLevel)) {
    s.aiSettings.dmThinkingLevel = patch.dmThinkingLevel;
  }
  if (typeof patch.useFastTriage === 'boolean') {
    s.aiSettings.useFastTriage = patch.useFastTriage;
  }
  return s.aiSettings;
}

function createInitialAiPlots(partner: (typeof PARTNERS)[number]): PlotState[] {
  const plots: PlotState[] = Array.from({ length: 10 }, (_, idx) => {
    const bp = partner.builtPlots?.[idx];
    if (!bp || !BUILDINGS[bp.buildingType]) {
      return {
        index: idx,
        buildingType: null,
        level: 0,
        production: null,
        productionQueue: [],
        retail: null,
      };
    }
    const def = BUILDINGS[bp.buildingType];
    return {
      index: idx,
      buildingType: bp.buildingType,
      level: Math.max(1, bp.level),
      hasRobots: bp.level >= 4 && Boolean(def.eligibleForRobots),
      robotsInstalled: bp.level >= 4 && Boolean(def.eligibleForRobots),
      robotsCount: bp.level >= 4 && Boolean(def.eligibleForRobots) ? getRequiredRobotsCount(bp.buildingType, Math.max(1, bp.level)) : 0,
      robotsQuality: bp.level >= 4 && Boolean(def.eligibleForRobots) ? getMinRobotQuality(Math.max(1, bp.level)) : undefined,
      robotInstall: null,
      abundance: typeof bp.abundancePct === 'number' ? Math.max(0.1, Math.min(1, bp.abundancePct / 100)) : def.hasAbundance ? 0.8 : null,
      construction: null,
      production: null,
      productionQueue: [],
      retail: null,
    };
  });
  return plots;
}

export function createDefaultAiCompanies(): Record<string, AiCompanyState> {
  const map: Record<string, AiCompanyState> = {};
  const nowMs = Date.now();
  let enabledIdx = 0;
  let disabledIdx = 0;

  for (const p of PARTNERS) {
    const baseCv = p.cv ?? 120_000;
    const inv = p.preferredItems.slice(0, 3).map((itemId) => ({
      itemId,
      quality: 0,
      qty: Math.max(15, Math.round(350 / Math.sqrt(Math.max(0.25, RESOURCES[itemId]?.basePrice ?? 1)))),
      avgCost: RESOURCES[itemId]?.basePrice ?? 1,
    }));
    const nameBase = Math.abs(p.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0));
    const executives: Record<ExecutiveRole, Executive | null> = {
      COO: createExecutiveCandidate(`ai_${p.id}_coo`, 'COO', Math.max(2, Math.round(baseCv / 180_000)), nameBase),
      CFO: baseCv > 180_000 ? createExecutiveCandidate(`ai_${p.id}_cfo`, 'CFO', 3, nameBase + 7) : null,
      CMO: null,
      CTO: p.id === 'novatech' || p.id === 'orbital_dynamics' ? createExecutiveCandidate(`ai_${p.id}_cto`, 'CTO', 4, nameBase + 13) : null,
    };
    const isEnabled = DEFAULT_ENABLED_AI_IDS.has(p.id);
    const staggerMin = isEnabled ? 2 + enabledIdx++ * 12 : 45 + disabledIdx++ * 12;
    const playerTrust = Math.round((p.reliability - 70) * 0.8);
    const strategicPlan = buildInitialStrategicPlan(p, nowMs, staggerMin);
    const partnerRelations = buildInitialPartnerRelations(p, playerTrust);

    map[p.id] = {
      id: p.id,
      name: p.name,
      personality: AI_PERSONALITIES[p.id] ?? 'Balanced industrial competitor.',
      specialty: p.specialty,
      preferredItems: [...p.preferredItems],
      enabled: isEnabled,
      cash: Math.round(Math.max(45_000, baseCv * 0.22)),
      playerLevel: Math.max(3, Math.min(25, Math.round(baseCv / 80_000))),
      plots: createInitialAiPlots(p),
      inventory: inv,
      qualityUnlocks: {},
      itemPatents: {},
      executives,
      bondsIssued: [],
      memory: {
        currentGoal: strategicPlan.currentGoal,
        planSteps: ['Keep core plots producing', 'Sell surplus at fair margin', 'Build trust with strong B2B partners'],
        playerTrust,
        notesToSelf: 'Monitor Exchange prices and B2B contract offers.',
        lastDecisions: [],
        partnerRelations,
        strategicPlan,
      },
      decisionLog: [],
      cvHistory: [{ day: 1, value: Math.round(baseCv) }],
      lastDecisionAtMs: 0,
      cooldownUntilMs: 0,
      lastBlockedPlannerAtMs: 0,
      lastStatus: isEnabled ? 'live' : 'heuristic',
    };
  }
  return map;
}

export function hydrateAiCompanies(raw: unknown): Record<string, AiCompanyState> {
  const base = createDefaultAiCompanies();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, Partial<AiCompanyState>>;
  for (const id of Object.keys(base)) {
    const incoming = r[id];
    if (!incoming || typeof incoming !== 'object') continue;
    const playerTrust =
      incoming.memory && Number.isFinite(incoming.memory.playerTrust)
        ? Math.max(-100, Math.min(100, incoming.memory.playerTrust))
        : base[id].memory.playerTrust;

    const mergedRelations = {
      ...(base[id].memory.partnerRelations ?? {}),
      ...(incoming.memory?.partnerRelations && typeof incoming.memory.partnerRelations === 'object'
        ? incoming.memory.partnerRelations
        : {}),
    };
    if (mergedRelations.player) {
      mergedRelations.player = { ...mergedRelations.player, trust: playerTrust };
    }

    const incomingPlan = incoming.memory?.strategicPlan;
    const mergedPlan =
      incomingPlan && typeof incomingPlan === 'object'
        ? {
            ...base[id].memory.strategicPlan!,
            ...incomingPlan,
            horizonHours: Math.max(2, Math.min(6, Number(incomingPlan.horizonHours ?? 4))),
          }
        : base[id].memory.strategicPlan;

    base[id] = {
      ...base[id],
      ...incoming,
      id,
      name: typeof incoming.name === 'string' && incoming.name ? incoming.name : base[id].name,
      personality: AI_PERSONALITIES[id] ?? base[id].personality,
      enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : base[id].enabled,
      cash: Number.isFinite(incoming.cash) ? Math.max(0, incoming.cash!) : base[id].cash,
      plots: Array.isArray(incoming.plots) && incoming.plots.length > 0 ? incoming.plots : base[id].plots,
      inventory: Array.isArray(incoming.inventory) ? incoming.inventory : base[id].inventory,
      qualityUnlocks: incoming.qualityUnlocks && typeof incoming.qualityUnlocks === 'object' ? { ...incoming.qualityUnlocks } : {},
      itemPatents: incoming.itemPatents && typeof incoming.itemPatents === 'object' ? { ...incoming.itemPatents } : {},
      executives: incoming.executives && typeof incoming.executives === 'object'
        ? { ...base[id].executives, ...incoming.executives }
        : base[id].executives,
      bondsIssued: Array.isArray(incoming.bondsIssued) ? incoming.bondsIssued : [],
      memory: incoming.memory && typeof incoming.memory === 'object'
        ? {
            currentGoal: typeof incoming.memory.currentGoal === 'string' ? incoming.memory.currentGoal : base[id].memory.currentGoal,
            planSteps: Array.isArray(incoming.memory.planSteps) ? incoming.memory.planSteps.slice(0, 6) : base[id].memory.planSteps,
            playerTrust,
            notesToSelf: typeof incoming.memory.notesToSelf === 'string' ? incoming.memory.notesToSelf : base[id].memory.notesToSelf,
            lastDecisions: Array.isArray(incoming.memory.lastDecisions) ? incoming.memory.lastDecisions.slice(0, 8) : [],
            partnerRelations: mergedRelations,
            strategicPlan: mergedPlan,
          }
        : base[id].memory,
      decisionLog: Array.isArray(incoming.decisionLog) ? incoming.decisionLog.slice(0, 30) : [],
      cvHistory: Array.isArray(incoming.cvHistory) && incoming.cvHistory.length > 0 ? incoming.cvHistory.slice(-30) : base[id].cvHistory,
      lastDecisionAtMs: Number.isFinite(incoming.lastDecisionAtMs) ? incoming.lastDecisionAtMs! : 0,
      cooldownUntilMs: Number.isFinite(incoming.cooldownUntilMs) ? incoming.cooldownUntilMs! : 0,
      lastBlockedPlannerAtMs: Number.isFinite(incoming.lastBlockedPlannerAtMs) ? incoming.lastBlockedPlannerAtMs! : 0,
    };
  }
  return base;
}

export function getAiCompanyValue(s: GameState, company: AiCompanyState): number {
  let bv = 0;
  for (const p of company.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def) continue;
    bv += Math.max(1, p.level) * 3450 * Math.max(1, def.constructionUnits ?? 4);
  }
  let inv = 0;
  for (const lot of company.inventory) {
    inv += lot.qty * getSpotPrice(s, lot.itemId, lot.quality);
  }
  const debt = company.bondsIssued.reduce((acc, b) => acc + b.principal, 0);
  return Math.max(0, Math.round(company.cash + bv + inv - debt));
}

export function appendAiDecisionLog(
  s: GameState,
  company: AiCompanyState,
  entry: Omit<AiDecisionLogEntry, 'id' | 'day' | 'hour' | 'timestampMs'>
): void {
  const full: AiDecisionLogEntry = {
    id: `AILOG-${Date.now()}-${Math.floor(Math.random() * 9999)}`,
    day: s.day,
    hour: Math.floor(s.hour),
    timestampMs: Date.now(),
    ...entry,
  };
  company.decisionLog.unshift(full);
  if (company.decisionLog.length > 30) company.decisionLog.length = 30;
  company.memory.lastDecisions.unshift(`${entry.action}: ${entry.rationale}`.slice(0, 140));
  if (company.memory.lastDecisions.length > 8) company.memory.lastDecisions.length = 8;
  company.lastDecisionAtMs = full.timestampMs;
}

export function toggleAiMaster(s: GameState, enabled?: boolean): boolean {
  if (!s.aiSettings) s.aiSettings = createDefaultAiSettings();
  s.aiSettings.enabled = typeof enabled === 'boolean' ? enabled : !s.aiSettings.enabled;
  return s.aiSettings.enabled;
}

export function toggleAiRival(s: GameState, rivalId: string, enabled?: boolean): boolean {
  if (!s.aiCompanies) s.aiCompanies = createDefaultAiCompanies();
  const c = s.aiCompanies[rivalId];
  if (!c) return false;
  c.enabled = typeof enabled === 'boolean' ? enabled : !c.enabled;
  c.lastStatus = c.enabled ? 'live' : 'heuristic';
  return c.enabled;
}

export function setAiDailyBudget(_s: GameState, _budget: number): void {
  // Deprecated — daily AI call cap removed; rely on real server HTTP 429 quota fallback.
}

export const AI_MAX_QUEUE_SLOTS = 16;
export const AI_MAX_QUEUE_HOURS = 24;

export function getAiAoPct(company: AiCompanyState): number {
  let levels = 0;
  for (const p of company.plots) {
    if (p.buildingType) levels += Math.max(1, p.level);
  }
  const base = round2(((Math.max(1, levels) - 1) / 170) * 100);
  const execBoost = 1 + Math.min(
    0.4,
    company.plots.reduce((acc, p) => {
      if (!p.buildingType) return acc;
      const b = BUILDINGS[p.buildingType]?.execBonusPerLevel ?? 0;
      return acc + b * p.level;
    }, 0)
  );
  let rawMgmt = 0;
  for (const role of ['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]) {
    const ex = company.executives?.[role];
    if (!ex || ex.onStrike) continue;
    const sk = ex.skills ?? defaultExecSkills(role, ex.skill);
    rawMgmt += sk.management * (role === 'COO' ? 1.0 : 0.25) * execBoost;
  }
  const effMgmt = Math.min(95, applyDiminishingReturns(rawMgmt));
  return round2(base * (1 - effMgmt / 100));
}

export function getAiEffectiveHourlyWage(company: AiCompanyState, plot: PlotState): number {
  if (!plot.buildingType) return 0;
  const def = BUILDINGS[plot.buildingType];
  if (!def) return 0;
  const salaryMod = def.salaryModifier ?? ((def.wagePerHr ?? 0) / AVERAGE_SALARY);
  const restaurantAdj = plot.buildingType === 'restaurant' ? 1.18 : 1.0;
  const baseHourly = AVERAGE_SALARY * salaryMod * restaurantAdj;
  const aoPct = getAiAoPct(company);
  const robotMult = plot.hasRobots ? 0.97 : 1.0;
  return round2(baseHourly * Math.max(1, plot.level) * (1 + aoPct / 100) * robotMult);
}

export function getAiPlotQueuedHours(plot: PlotState): number {
  let hrs = 0;
  if (plot.construction) {
    hrs += Math.max(0, plot.construction.hoursTotal - plot.construction.hoursElapsed);
  }
  if (plot.production) {
    const ord = plot.production;
    hrs += Math.max(0, (ord.batchesTotal - ord.batchesDone) * ord.hoursPerBatch - ord.hoursElapsed);
  }
  if (Array.isArray(plot.productionQueue)) {
    for (const q of plot.productionQueue) {
      hrs += Math.max(0, q.batchesTotal * q.hoursPerBatch);
    }
  }
  return round2(hrs);
}

export function getAiMinRemainingQueueHours(company: AiCompanyState): number {
  let hasActiveOrQueued = false;
  let totalRemaining = 0;
  let activePlotCount = 0;
  for (const p of company.plots) {
    if (!p.buildingType || p.construction || p.retail) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def || def.recipes.length === 0) continue;
    activePlotCount += 1;
    const hrs = getAiPlotQueuedHours(p);
    if (hrs > 0) hasActiveOrQueued = true;
    totalRemaining += hrs;
  }
  if (activePlotCount === 0) return 0;
  if (!hasActiveOrQueued) return 0;
  return round2(totalRemaining / activePlotCount);
}

export function promoteNextAiQueuedProduction(
  s: GameState,
  company: AiCompanyState,
  plot: PlotState,
  cb?: SimCallbacks
): { started: boolean; blocked: boolean; reason?: string } {
  const queue = plot.productionQueue;
  if (!Array.isArray(queue) || queue.length === 0) {
    plot.production = null;
    return { started: false, blocked: false };
  }
  const next = queue.shift()!;
  if (next.status !== 'tentative') {
    next.status = 'active';
    plot.production = next;
    return { started: true, blocked: false };
  }

  // Tentative slot: re-verify inputs & wages at boundary before promoting to active.
  if (!plot.buildingType) {
    plot.production = null;
    return { started: false, blocked: true, reason: 'no_building' };
  }
  const def = BUILDINGS[plot.buildingType];
  const rec = def?.recipes.find((r) => r.id === next.recipeId);
  if (!rec) {
    plot.production = null;
    cb?.onAiTrigger?.(company.id, 'PLAN_BLOCKED', { plotIndex: plot.index });
    return { started: false, blocked: true, reason: 'invalid_recipe' };
  }

  const slotHours = Math.max(0.1, next.batchesTotal * next.hoursPerBatch);
  const totalUnits = Math.max(1, Math.round(next.targetUnits ?? rec.outputQty * next.batchesTotal));
  const scale = totalUnits / Math.max(1, rec.outputQty);
  const upfrontWages = round2(getAiEffectiveHourlyWage(company, plot) * slotHours);
  const minInputQ = Math.max(0, next.quality - 1);
  const allowBuy = next.buyMissingInputs !== false;

  // Simulate input consumption & missing spot buys first.
  const consumes: Array<{ itemId: ResourceId; quality: number; qty: number; avgCost: number }> = [];
  const buys: Array<{ itemId: ResourceId; quality: number; qty: number; unitPrice: number }> = [];
  let buyCost = 0;
  let inputCost = 0;

  for (const inp of rec.inputs) {
    const needTotal = Math.max(1, Math.ceil(inp.qty * scale));
    let remaining = needTotal;
    const qualifying = company.inventory
      .filter((l) => l.itemId === inp.itemId && l.quality >= minInputQ && l.qty > 0)
      .sort((a, b) => a.quality - b.quality);
    for (const lot of qualifying) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lot.qty);
      consumes.push({ itemId: inp.itemId, quality: lot.quality, qty: take, avgCost: lot.avgCost });
      inputCost += take * lot.avgCost;
      remaining -= take;
    }
    if (remaining > 0) {
      if (!allowBuy) {
        plot.production = null;
        cb?.onAiTrigger?.(company.id, 'PLAN_BLOCKED', { plotIndex: plot.index });
        return { started: false, blocked: true, reason: `missing_${inp.itemId}` };
      }
      const unitPrice = Math.max(0.01, getSpotPrice(s, inp.itemId, minInputQ));
      buyCost += remaining * unitPrice;
      inputCost += remaining * unitPrice;
      buys.push({ itemId: inp.itemId, quality: minInputQ, qty: remaining, unitPrice });
    }
  }

  const totalCashNeeded = round2(upfrontWages + buyCost);
  if (company.cash < totalCashNeeded) {
    plot.production = null;
    cb?.onAiTrigger?.(company.id, 'PLAN_BLOCKED', { plotIndex: plot.index });
    return { started: false, blocked: true, reason: `low_cash_${totalCashNeeded}` };
  }

  // Commit consumption & cash deduction
  const reserved: Array<{ itemId: ResourceId; quality: number; qty: number; unitCost: number }> = [];
  for (const c of consumes) {
    const lot = company.inventory.find((l) => l.itemId === c.itemId && l.quality === c.quality);
    if (!lot) continue;
    lot.qty -= c.qty;
    reserved.push({ itemId: c.itemId, quality: c.quality, qty: c.qty, unitCost: c.avgCost });
  }
  company.inventory = company.inventory.filter((l) => l.qty > 0);
  for (const b of buys) {
    reserved.push({ itemId: b.itemId, quality: b.quality, qty: b.qty, unitCost: b.unitPrice });
  }
  company.cash = round2(company.cash - totalCashNeeded);
  next.upfrontWagesPaid = upfrontWages;
  next.reservedInputs = reserved;
  next.unitCostEstimate = round2((inputCost + upfrontWages) / Math.max(1, totalUnits));
  next.status = 'active';
  plot.production = next;
  return { started: true, blocked: false };
}

export function tickAiCompaniesProgress(s: GameState, dtHours: number, cb?: SimCallbacks): void {
  if (!s.aiCompanies) return;
  for (const company of Object.values(s.aiCompanies)) {
    for (const plot of company.plots) {
      if (!plot.buildingType) continue;
      if (plot.construction) {
        plot.construction.hoursElapsed += dtHours;
        if (plot.construction.hoursElapsed >= plot.construction.hoursTotal) {
          const wasUpgrade = plot.construction.kind === 'upgrading';
          plot.level = plot.construction.targetLevel;
          plot.construction = null;
          if (Array.isArray(plot.productionQueue) && plot.productionQueue.length > 0 && !plot.production && !plot.retail) {
            promoteNextAiQueuedProduction(s, company, plot, cb);
          }
          cb?.onAiTrigger?.(company.id, wasUpgrade ? 'UPGRADE_FINISHED' : 'BUILDING_FINISHED', { plotIndex: plot.index });
        }
      }
      if (plot.robotInstall && s.totalHours * 3_600_000 >= plot.robotInstall.endsAt) {
        const inst = plot.robotInstall;
        plot.robotInstall = null;
        plot.robotsInstalled = true;
        plot.hasRobots = true;
        plot.robotsCount = inst.count;
        plot.robotsQuality = inst.quality;
      }
      if (plot.production) {
        const ord = plot.production;
        const def = BUILDINGS[plot.buildingType];
        const rec = def?.recipes.find((r) => r.id === ord.recipeId);
        if (!rec) {
          plot.production = null;
          continue;
        }
        const abMult = def?.hasAbundance && typeof plot.abundance === 'number' ? Math.max(0.25, plot.abundance) : 1;
        ord.hoursElapsed += dtHours * abMult;
        while (ord.hoursElapsed >= ord.hoursPerBatch && ord.batchesDone < ord.batchesTotal) {
          ord.hoursElapsed -= ord.hoursPerBatch;
          ord.batchesDone += 1;
          const qty = ord.targetUnits ?? Math.max(1, Math.round(rec.outputQty));
          const existing = company.inventory.find((l) => l.itemId === ord.outputId && l.quality === ord.quality);
          if (existing) {
            const total = existing.qty + qty;
            existing.avgCost = round2((existing.avgCost * existing.qty + ord.unitCostEstimate * qty) / Math.max(1, total));
            existing.qty = total;
          } else {
            company.inventory.push({ itemId: ord.outputId, quality: ord.quality, qty, avgCost: ord.unitCostEstimate });
          }
          if (ord.batchesDone >= ord.batchesTotal) {
            promoteNextAiQueuedProduction(s, company, plot, cb);
            cb?.onAiTrigger?.(company.id, 'PRODUCTION_FINISHED', { plotIndex: plot.index });
            break;
          }
        }
      } else if (Array.isArray(plot.productionQueue) && plot.productionQueue.length > 0 && !plot.construction && !plot.retail) {
        promoteNextAiQueuedProduction(s, company, plot, cb);
      }
      if (plot.retail) {
        const r = plot.retail;
        const unitsPerHr = Math.max(0.2, estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice) * 0.7);
        r.progress += unitsPerHr * dtHours;
        const sold = Math.min(r.qtyRemaining, Math.floor(r.progress));
        if (sold > 0) {
          r.progress -= sold;
          r.qtyRemaining -= sold;
          r.qtySold += sold;
          company.cash = round2(company.cash + sold * r.unitPrice);
          if (r.qtyRemaining <= 0) {
            plot.retail = null;
            cb?.onAiTrigger?.(company.id, 'RETAIL_SOLD_OUT', { plotIndex: plot.index });
          }
        }
      }
    }
    // Lightweight CV tracking once per day boundary
    const cvHist = company.cvHistory ?? (company.cvHistory = []);
    const lastDay = cvHist.length > 0 ? cvHist[cvHist.length - 1].day : -1;
    if (lastDay !== s.day) {
      cvHist.push({ day: s.day, value: getAiCompanyValue(s, company) });
      if (cvHist.length > 30) cvHist.shift();
    }
  }
}

export function dismissOfflineSummary(s: GameState): void {
  s.pendingOfflineSummary = null;
}

export function incrementOfflineAiActionCount(): void {
  if (activeOfflineAccum) activeOfflineAccum.aiActionsTaken += 1;
}

// ---------- MISS-03: List Player's Own Building for Auction ----------

export function listBuildingForAuction(
  s: GameState,
  plotIndex: number,
  startingBidUsd: number,
  _durationHours = AUCTION_DURATION_HOURS,
  cb?: SimCallbacks
): boolean {
  // CMP-079: Gate player listings behind L20 + (Lv.5 building OR >=95% abundance) + extra slot fees
  if (s.playerLevel < AUCTION_UNLOCK_LEVEL && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Building Auctions unlock at Company Level ${AUCTION_UNLOCK_LEVEL}.`, 'warn');
    return false;
  }
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Select an occupied plot to auction.', 'warn');
    return false;
  }
  const ab = typeof plot.abundance === 'number' ? plot.abundance : 0;
  if (plot.level < AUCTION_MIN_BUILDING_LEVEL && ab < AUCTION_MIN_ABUNDANCE && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Building must be Lv.${AUCTION_MIN_BUILDING_LEVEL}+ or have ≥${Math.round(AUCTION_MIN_ABUNDANCE * 100)}% abundance to auction.`, 'warn');
    return false;
  }
  if (plot.construction || plot.production || plot.retail || (plot.productionQueue?.length ?? 0) > 0) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Building must be completely idle (no construction, queue, or retail) before auctioning.', 'warn');
    return false;
  }
  const activeOwnListings = s.auctions.filter((a) => a.isPlayerListing).length;
  if (activeOwnListings >= 1) {
    const slotCost = AUCTION_EXTRA_LISTING_COSTS[Math.min(activeOwnListings - 1, AUCTION_EXTRA_LISTING_COSTS.length - 1)] ?? 30;
    if (!spendBoosts(s, slotCost)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Extra auction listing slot costs ${slotCost} Sim Boosts.`, 'bad');
      return false;
    }
    s.extraAuctionSlotsUsed = (s.extraAuctionSlotsUsed ?? 0) + 1;
  }
  if (s.auctions.some((a) => a.isPlayerListing && a.playerPlotIndex === plotIndex)) {
    cb?.onSfx?.('error');
    cb?.onToast?.('This building is already listed for auction.', 'warn');
    return false;
  }
  const def = BUILDINGS[plot.buildingType];
  if (!def) return false;
  if (plot.inAuction) {
    cb?.onSfx?.('error');
    cb?.onToast?.('This building is already locked in an active auction.', 'warn');
    return false;
  }
  const bv = getBuildingScrapValue(plot.buildingType, plot.level);
  // D-48: Enforce minimum starting bid >= actual building scrap value (bv)
  const minBid = Math.max(bv, Math.round(startingBidUsd || bv));
  const dur = AUCTION_DURATION_HOURS;
  const abBonus = typeof plot.abundance === 'number' ? 1 + Math.max(0, plot.abundance - 0.5) * 1.4 : 1;
  const estMarket = Math.round(bv * abBonus);

  // D-51: Lock listed building immediately so it is excluded from AO, demolish, production, and retail
  plot.inAuction = true;

  s.auctions.unshift({
    id: `AUC-P-${s.nextAuctionSeq++}`,
    buildingType: plot.buildingType,
    level: plot.level,
    abundance: plot.abundance ?? null,
    currentBidUsd: minBid,
    buyNowUsd: 0,
    highestBidder: 'Sealed Auction',
    playerIsHighest: false,
    endsTotalHours: s.totalHours + dur,
    sellerName: s.companyName,
    notes: `Player listing (Plot #${plotIndex + 1}) · 20% seller fee · Min BV ${fmtShort(bv)} (Est. ${fmtShort(estMarket)})`,
    isPlayerListing: true,
    playerPlotIndex: plotIndex,
    startingBidUsd: minBid,
    isSealedBid: true,
    aiSealedBids: [],
    bidCount: 0,
    feeRate: AUCTION_SELLER_FEE_RATE,
  });
  cb?.onSfx?.('build');
  cb?.onToast?.(`Listed Lv.${plot.level} ${def.name} for ${dur}h sealed Vickrey auction (min $${minBid.toLocaleString()}, building locked).`, 'good');
  return true;
}

function tickPlayerAuctionRivalBids(s: GameState, _cb?: SimCallbacks): void {
  // D-12: Silently record rival sealed bids without revealing live amounts/toasts before close
  for (const auc of s.auctions) {
    if (!auc.isPlayerListing) continue;
    const def = BUILDINGS[auc.buildingType];
    if (!def) continue;
    const minBid = auc.startingBidUsd ?? getBuildingScrapValue(auc.buildingType, auc.level);
    const bv = getBuildingScrapValue(auc.buildingType, auc.level);
    const ab = typeof auc.abundance === 'number' ? auc.abundance : 0;
    const abBonus = ab >= 0.7 ? 1 + (ab - 0.55) * 1.65 : ab > 0 ? 0.92 + ab * 0.25 : 1;
    const maxWilling = Math.round(bv * abBonus * (0.98 + Math.random() * 0.34));
    if (maxWilling < minBid) continue;
    if (!Array.isArray(auc.aiSealedBids)) auc.aiSealedBids = [];
    if (auc.aiSealedBids.length >= 6) continue;
    const bidChance = auc.endsTotalHours - s.totalHours <= 2 ? 0.45 : 0.22;
    if (Math.random() < bidChance) {
      const bidder = PARTNERS[Math.floor(Math.random() * PARTNERS.length)];
      const sealedBid = Math.round(minBid + Math.random() * Math.max(0, maxWilling - minBid));
      auc.aiSealedBids.push({ bidder: bidder.name, amount: sealedBid });
      auc.bidCount = auc.aiSealedBids.length;
    }
  }
}

// ---------- MISS-04: Executive Poaching & Competing Offers ----------

export function getMaxExecutiveSalaryOffer(s: GameState): number {
  const grossProfitRef = Math.max(
    0,
    (s.accountingYesterday?.retailRevenue ?? 0) +
      (s.accountingYesterday?.contractRevenue ?? 0) +
      (s.accountingYesterday?.exchangeRevenue ?? 0) -
      (s.accountingYesterday?.cogs ?? 0)
  );
  return Math.max(25000, Math.round(grossProfitRef * 0.25));
}

function settlePendingPoachOffers(s: GameState, cb?: SimCallbacks): void {
  if (!Array.isArray(s.pendingPoachOffers) || s.pendingPoachOffers.length === 0) return;
  const remaining: NonNullable<GameState['pendingPoachOffers']> = [];
  for (const offer of s.pendingPoachOffers) {
    if (s.totalHours < offer.expiresTotalHours) {
      remaining.push(offer);
      continue;
    }
    const rival = s.aiCompanies?.[offer.targetCompanyId];
    const target = rival?.executives?.[offer.execRole];
    if (!rival || !target || s.executives[offer.execRole]) {
      cb?.onToast?.(`Poach offer for ${offer.execName} (${offer.execRole}) lapsed.`, 'info');
      continue;
    }
    const ratio = offer.offeredSalary / Math.max(100, target.dailySalary);
    const successChance = Math.min(0.92, Math.max(0.18, (ratio - 0.95) * 1.25));
    if (Math.random() < successChance) {
      if (!hasEnoughCash(s, offer.reimburseFee)) {
        cb?.onToast?.(`Insufficient cash ($${offer.reimburseFee.toLocaleString()}) to reimburse ${rival.name} for ${target.name}.`, 'bad');
        continue;
      }
      deductCash(s, offer.reimburseFee);
      s.accounting.recruitingFees = round2(s.accounting.recruitingFees + offer.reimburseFee);
      rival.executives[offer.execRole] = null;
      s.executives[offer.execRole] = {
        ...target,
        dailySalary: offer.offeredSalary,
        daysEmployed: 0,
        onStrike: false,
        strikeDays: 0,
      };
      recordTransaction(s, 'exec', `Poached ${offer.execRole} ${target.name} from ${rival.name}`, -offer.reimburseFee);
      s.partnerMessages.push({
        id: `MSG-${s.nextMsgSeq++}`,
        partnerId: rival.id,
        sender: 'partner',
        text: `After our 26h retention window, ${target.name} accepted your offer. Training reimbursement: $${offer.reimburseFee.toLocaleString()}.`,
        day: s.day,
        hour: Math.floor(s.hour),
      });
      cb?.onSfx?.('cash');
      cb?.onToast?.(`Poached ${target.name} (${offer.execRole}, Skill ${target.skill}) from ${rival.name} (-$${offer.reimburseFee.toLocaleString()} reimbursement)!`, 'good');
    } else {
      s.partnerMessages.push({
        id: `MSG-${s.nextMsgSeq++}`,
        partnerId: rival.id,
        sender: 'partner',
        text: `We countered your offer and ${target.name} chose to stay with ${rival.name}.`,
        day: s.day,
        hour: Math.floor(s.hour),
      });
      cb?.onToast?.(`${rival.name} countered and retained ${target.name} (${offer.execRole}).`, 'warn');
    }
  }
  s.pendingPoachOffers = remaining;
}

export function poachExecutive(
  s: GameState,
  rivalCompanyId: string,
  role: ExecutiveRole,
  offerSalary: number,
  cb?: SimCallbacks
): boolean {
  if (!s.aiCompanies) s.aiCompanies = createDefaultAiCompanies();
  const rival = s.aiCompanies[rivalCompanyId];
  if (!rival) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Rival company not found.', 'bad');
    return false;
  }
  const target = rival.executives[role];
  if (!target) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`${rival.name} has no ${role} to poach.`, 'warn');
    return false;
  }
  if (s.executives[role]) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Dismiss your current ${role} before poaching a replacement.`, 'warn');
    return false;
  }
  // D-04 & D-58: Enforce gross-profit salary cap on poaching offer
  const maxOfferCap = getMaxExecutiveSalaryOffer(s);
  const salary = Math.max(target.dailySalary, Math.round(offerSalary || target.dailySalary * 1.25));
  if (salary > maxOfferCap && !s.devMode) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Salary offer $${salary.toLocaleString()}/d exceeds your gross-profit cap ($${maxOfferCap.toLocaleString()}/d).`, 'warn');
    return false;
  }
  // D-13: Compute poaching fee from recent 42-day trainings × $30,000 reimbursement
  const execTrainingDays = Array.isArray(target.trainingTimestamps)
    ? target.trainingTimestamps
    : (s.execTrainingTimestamps?.[`${rivalCompanyId}:${role}`] ?? []);
  const recentTrainings42d = execTrainingDays.filter((d) => s.day - d <= POACH_TRAINING_WINDOW_DAYS).length;
  const reimburseFee = recentTrainings42d * POACH_TRAINING_REIMBURSE_USD;
  if (reimburseFee > 0 && !hasEnoughCash(s, reimburseFee)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(
      `Need $${reimburseFee.toLocaleString()} (${recentTrainings42d} training(s) in last ${POACH_TRAINING_WINDOW_DAYS}d × $${POACH_TRAINING_REIMBURSE_USD.toLocaleString()}) to poach ${target.name}.`,
      'bad'
    );
    return false;
  }
  // Trust penalty & queue 26h counter-offer window (D-58)
  if (!Array.isArray(s.pendingPoachOffers)) s.pendingPoachOffers = [];
  if (s.pendingPoachOffers.some((p) => p.targetCompanyId === rivalCompanyId && p.execRole === role)) {
    cb?.onToast?.(`A poaching offer for ${target.name} is already pending counter-offer response.`, 'warn');
    return false;
  }
  rival.memory.playerTrust = Math.max(-100, rival.memory.playerTrust - 18);
  s.pendingPoachOffers.push({
    id: `POACH-${s.nextMsgSeq++}`,
    targetCompanyId: rivalCompanyId,
    execRole: role,
    execName: target.name,
    execSkill: target.skill,
    execAge: target.age ?? 35,
    currentSalary: target.dailySalary,
    offeredSalary: salary,
    reimburseFee,
    createdTotalHours: s.totalHours,
    expiresTotalHours: s.totalHours + POACH_WINDOW_HOURS,
  });
  appendAiDecisionLog(s, rival, {
    brain: 'heuristic',
    event: 'PLAYER_DM_RECEIVED',
    action: 'poach_notice',
    rationale: `Received ${POACH_WINDOW_HOURS}h poaching notice for ${role} ${target.name} (-18 trust).`,
    ok: true,
  });
  cb?.onSfx?.('click');
  cb?.onToast?.(
    `Sent poaching offer ($${salary.toLocaleString()}/d, $${reimburseFee.toLocaleString()} training reimb.) to ${target.name}. ${POACH_WINDOW_HOURS}h counter-offer window started.`,
    'info'
  );
  return true;
}

export function respondToCompetingOffer(
  s: GameState,
  role: ExecutiveRole,
  action: 'match' | 'raise10' | 'let_go',
  cb?: SimCallbacks
): boolean {
  const offer = s.execCompetingOffer;
  if (!offer || offer.role !== role) return false;
  const ex = s.executives[role];
  if (!ex) {
    s.execCompetingOffer = null;
    return false;
  }
  if (action === 'let_go') {
    // CMP-042: Reimburse $30,000 per training completed in the last 6 weeks (42 days)
    const stamps = s.execTrainingTimestamps?.[role] ?? [];
    const recentCount = stamps.filter((d) => s.day - d <= POACH_TRAINING_WINDOW_DAYS).length;
    const reimburse = recentCount * POACH_TRAINING_REIMBURSE_USD;
    if (reimburse > 0) {
      s.cash = round2(s.cash + reimburse);
      s.accounting.contractRevenue = round2(s.accounting.contractRevenue + reimburse);
      recordTransaction(s, 'exec', `Training reimbursement (${recentCount} courses) for ${ex.name}`, reimburse);
    }
    s.executives[role] = null;
    s.execCompetingOffer = null;
    cb?.onToast?.(
      `${ex.name} (${role}) departed to join ${offer.rivalName}${reimburse > 0 ? ` (+$${reimburse.toLocaleString()} training reimbursement)` : ''}.`,
      'warn'
    );
    cb?.onSfx?.('click');
    return true;
  }
  // CMP-042: Retain executive by paying 75% of the competing offer salary (or 10% raise)
  const newSalary = action === 'match'
    ? Math.max(ex.dailySalary, Math.round(offer.offerSalary * POACH_RETAIN_RATIO))
    : Math.round(ex.dailySalary * 1.1);
  const bonus = Math.round(newSalary * 1.5);
  if (!hasEnoughCash(s, bonus)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need $${bonus.toLocaleString()} retention bonus to keep ${ex.name}.`, 'bad');
    return false;
  }
  deductCash(s, bonus);
  ex.dailySalary = newSalary;
  s.execCompetingOffer = null;
  recordTransaction(s, 'exec', `Retention counter-offer for ${ex.name} (${role})`, -bonus);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`${ex.name} (${role}) retained at $${newSalary.toLocaleString()}/day (75% match rule)!`, 'good');
  return true;
}

export function triggerExecutivePoachOfferOnPlayer(
  s: GameState,
  role: ExecutiveRole,
  rivalName: string,
  offerSalary: number,
  cb?: SimCallbacks
): boolean {
  const ex = s.executives[role];
  if (!ex || s.execCompetingOffer) return false;
  // CMP-042: Offer must be >= 33% higher to trigger 26h competing offer window
  if (offerSalary < ex.dailySalary * POACH_TRIGGER_RAISE_RATIO) return false;
  const recentTrainings = (s.execTrainingTimestamps?.[role] ?? []).filter((d) => s.day - d <= POACH_TRAINING_WINDOW_DAYS).length;
  s.execCompetingOffer = {
    role,
    rivalId: rivalName.toLowerCase().replace(/\s+/g, '_'),
    rivalName,
    offerSalary: Math.round(offerSalary),
    expiresInHours: POACH_WINDOW_HOURS,
    expiresDay: s.day + 1,
    totalHours: s.totalHours + POACH_WINDOW_HOURS,
    trainingReimbursementUsd: recentTrainings * POACH_TRAINING_REIMBURSE_USD,
  };
  cb?.onToast?.(`${rivalName} made a $${Math.round(offerSalary).toLocaleString()}/d offer for your ${role} ${ex.name}! Respond within ${POACH_WINDOW_HOURS}h.`, 'warn');
  return true;
}

// ---------- MISS-05: Recurring / Favorite Contract Templates ----------

export function saveContractTemplate(
  s: GameState,
  contract: Pick<B2BContract, 'partnerId' | 'direction' | 'itemId' | 'quality' | 'qty' | 'unitPrice'>,
  customName?: string,
  cb?: SimCallbacks
): ContractTemplate | null {
  if (!Array.isArray(s.contractTemplates)) s.contractTemplates = [];
  const itemName = RESOURCES[contract.itemId]?.name ?? contract.itemId;
  const partnerName = PARTNERS.find((p) => p.id === contract.partnerId)?.name ?? contract.partnerId;
  const tpl: ContractTemplate = {
    id: `TPL-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    name: (customName || `${contract.direction === 'buy_from_player' ? 'Sell' : 'Buy'} ${contract.qty} ${itemName} Q${contract.quality} ↔ ${partnerName}`).slice(0, 60),
    partnerId: contract.partnerId,
    direction: contract.direction,
    itemId: contract.itemId,
    quality: contract.quality,
    qty: contract.qty,
    unitPrice: contract.unitPrice,
    createdDay: s.day,
  };
  s.contractTemplates.unshift(tpl);
  if (s.contractTemplates.length > 20) s.contractTemplates.length = 20;
  cb?.onSfx?.('click');
  cb?.onToast?.(`Saved contract template: ${tpl.name}`, 'good');
  return tpl;
}

export function deleteContractTemplate(s: GameState, templateId: string): boolean {
  if (!Array.isArray(s.contractTemplates)) return false;
  const before = s.contractTemplates.length;
  s.contractTemplates = s.contractTemplates.filter((t) => t.id !== templateId);
  return s.contractTemplates.length < before;
}

export function resendContractTemplate(s: GameState, templateId: string, cb?: SimCallbacks): boolean {
  const tpl = s.contractTemplates?.find((t) => t.id === templateId);
  if (!tpl) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Template not found.', 'bad');
    return false;
  }
  return sendOutgoingContract(s, tpl.partnerId, tpl.direction, tpl.itemId, tpl.quality, tpl.qty, tpl.unitPrice, cb);
}


// ---------- v5 Parity & New Systems (JSON Complete Database) ----------

export function computeEvaScore(s: GameState): number {
  const cv = getCompanyValue(s);
  const netRev =
    (s.accountingYesterday?.retailRevenue ?? 0) +
    (s.accountingYesterday?.contractRevenue ?? 0) +
    (s.accountingYesterday?.exchangeRevenue ?? 0);
  const costs =
    (s.accountingYesterday?.cogs ?? 0) +
    (s.accountingYesterday?.wagesExpense ?? 0) +
    (s.accountingYesterday?.upkeepAndBondInterest ?? 0) +
    (s.accountingYesterday?.executiveSalaries ?? 0) +
    (s.accountingYesterday?.marketFees ?? 0);
  const nopat = netRev - costs;
  const costOfCapital = cv * 0.01;
  return round2(nopat - costOfCapital);
}

// CMP-088: Ice cream spoilage 5% per hour
function tickIceCreamDecay(s: GameState, hours: number, cb?: SimCallbacks): void {
  const items: ResourceId[] = ['chocolate_icecream', 'apple_icecream'];
  const factor = Math.pow(1 - ICE_CREAM_DECAY_PER_HOUR, Math.max(1, hours));
  let totalLost = 0;
  for (const lot of s.inventory) {
    if (!items.includes(lot.itemId) || lot.qty <= 0) continue;
    const nextQty = Math.floor(lot.qty * factor);
    const lost = lot.qty - nextQty;
    if (lost > 0) {
      lot.qty = nextQty;
      totalLost += lost;
    }
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0);
  if (totalLost > 0) {
    if (activeOfflineAccum) activeOfflineAccum.iceCreamDecayed += totalLost;
    cb?.onToast?.(`Spoilage: ${totalLost} unit(s) of Ice Cream melted (-5%/hr).`, 'warn');
  }
  s.lastIceCreamDecayHours = s.totalHours;
}

// D-31: Optional Restaurant Phase 3 general food spoilage (0.25%/hr — 20x slower than ice cream)
const RESTAURANT_SPOILAGE_ITEMS = new Set<string>([
  ...RESTAURANT_MENU_CATEGORIES.salad,
  ...RESTAURANT_MENU_CATEGORIES.main,
  ...RESTAURANT_MENU_CATEGORIES.drink,
].filter((id) => id !== 'water'));

function tickRestaurantFoodSpoilage(s: GameState, hours: number, _cb?: SimCallbacks): void {
  if (s.settings?.gameplay?.restaurantFoodSpoilage === false) return;
  const factor = Math.pow(1 - 0.0025, Math.max(1, hours));
  for (const lot of s.inventory) {
    if (!RESTAURANT_SPOILAGE_ITEMS.has(lot.itemId) || lot.qty <= 0) continue;
    lot.qty = round2(lot.qty * factor);
  }
  s.inventory = s.inventory.filter((l) => l.qty > 0.001);
  s.lastRestaurantSpoilageHours = s.totalHours;
}

// CMP-082: Return expired 7d open Exchange orders
function tickExpiredExchangeOrders(s: GameState, cb?: SimCallbacks): void {
  for (const ord of s.exchangeOrders) {
    if (ord.status !== 'OPEN') continue;
    const exp = ord.expiresAtTotalHours ?? (ord.createdTotalHours + 168);
    if (s.totalHours < exp) continue;
    ord.status = 'RETURNED';
    if (ord.type === 'BUY') {
      const refund = round2(ord.quantity * ord.unitPrice);
      s.cash = round2(s.cash + refund);
      cb?.onToast?.(`Expired Buy Order ${ord.id} returned $${refund.toLocaleString()} cash.`, 'info');
    } else {
      addInventory(s, ord.itemId, ord.quality, ord.quantity, ord.unitPrice);
      if (ord.transportReserved > 0) {
        addInventory(s, 'transport', 0, ord.transportReserved, ord.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37));
      }
      if (ord.feePaid > 0 && s.totalHours >= ord.feeRefundableAtTotalHours) {
        s.cash = round2(s.cash + ord.feePaid);
      }
      cb?.onToast?.(`Expired Sell Order ${ord.id}: goods returned to Warehouse.`, 'info');
    }
  }
}

// CMP-087: Sim Boosts -> Cash exchange ($10,000/day cap)
export function exchangeSimBoostsForCash(s: GameState, boosts: number, cb?: SimCallbacks): boolean {
  const count = Math.max(1, Math.floor(boosts));
  if ((s.simBoostCashDay ?? 0) !== s.day) {
    s.simBoostCashDay = s.day;
    s.simBoostCashToday = 0;
  }
  const usdPerBoost = 500;
  const maxRemaining = Math.max(0, SIMBOOST_CASH_EXCHANGE_DAILY_CAP - (s.simBoostCashToday ?? 0));
  const usd = Math.min(maxRemaining, count * usdPerBoost);
  if (usd <= 0) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Daily Sim Boost → Cash cap reached ($${SIMBOOST_CASH_EXCHANGE_DAILY_CAP.toLocaleString()}/day).`, 'warn');
    return false;
  }
  const actualBoosts = Math.ceil(usd / usdPerBoost);
  if (!spendBoosts(s, actualBoosts)) {
    cb?.onSfx?.('error');
    cb?.onToast?.(`Need ${actualBoosts} Sim Boosts.`, 'bad');
    return false;
  }
  s.cash = round2(s.cash + usd);
  s.simBoostCashToday = round2((s.simBoostCashToday ?? 0) + usd);
  recordTransaction(s, 'revenue', `Exchanged ${actualBoosts} Sim Boosts for cash`, usd);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`Converted ${actualBoosts} ◆ into $${usd.toLocaleString()} (${s.simBoostCashToday.toLocaleString()}/${SIMBOOST_CASH_EXCHANGE_DAILY_CAP.toLocaleString()} daily cap).`, 'good');
  return true;
}

// F-013: Dynamic Market Disruption Events
export function getDisruptionModifiers(s: GameState): {
  prodSpeedMult: number;
  retailSpeedMult: number;
  transportMult: number;
} {
  const d = s.activeDisruption;
  if (!d || s.totalHours >= d.endsTotalHours) {
    return { prodSpeedMult: 1, retailSpeedMult: 1, transportMult: 1 };
  }
  const severityScale = Math.max(0.25, Math.min(1.5, s.settings?.sim?.disruptionSeverity ?? 1));
  const intensity = (d.severity ?? 1) * severityScale;
  return {
    prodSpeedMult: d.prodSpeedMult ? 1 + (d.prodSpeedMult - 1) * intensity : 1,
    retailSpeedMult: d.retailSpeedMult ? 1 + (d.retailSpeedMult - 1) * intensity : 1,
    transportMult: d.transportMult ? 1 + (d.transportMult - 1) * intensity : 1,
  };
}

export function triggerDisruptionEvent(s: GameState, templateId?: string, cb?: SimCallbacks): ActiveDisruptionEvent | null {
  const tpl = templateId
    ? DISRUPTION_EVENT_TEMPLATES.find((t) => t.id === templateId) ?? DISRUPTION_EVENT_TEMPLATES[0]
    : DISRUPTION_EVENT_TEMPLATES[Math.floor(Math.random() * DISRUPTION_EVENT_TEMPLATES.length)];
  if (!tpl) return null;
  const ev: ActiveDisruptionEvent = {
    id: `DIS-${s.day}-${Math.floor(Math.random() * 999)}`,
    templateId: tpl.id,
    title: tpl.title,
    summary: tpl.summary,
    tone: tpl.tone,
    affectedCategory: tpl.affectedCategory,
    priceMult: tpl.priceMult,
    prodSpeedMult: tpl.prodSpeedMult,
    retailSpeedMult: tpl.retailSpeedMult,
    transportMult: tpl.transportMult,
    severity: 1,
    startedDay: s.day,
    startedTotalHours: s.totalHours,
    endsTotalHours: s.totalHours + tpl.durationHours,
  };
  s.activeDisruption = ev;
  if (ev.priceMult && ev.affectedCategory) {
    for (const r of RESOURCE_LIST) {
      if (ev.affectedCategory === 'all' || r.category === ev.affectedCategory) {
        const entry = s.market[r.id];
        if (entry) entry.price = round2(entry.price * ev.priceMult);
      }
    }
  }
  if (activeOfflineAccum) activeOfflineAccum.eventsTriggered += 1;
  addNews(s, 'EVENT', `Market Disruption: ${ev.title}`, ev.summary ?? ev.description ?? '');
  if (s.settings?.qol?.eventPopupsEnabled !== false) {
    cb?.onToast?.(`${ev.title}: ${ev.summary ?? ev.description ?? ''}`, ev.tone === 'good' ? 'good' : 'warn');
  }
  return ev;
}

function tickDisruptionEvents(s: GameState, _hours: number, cb?: SimCallbacks): void {
  const enabled = s.settings?.sim?.disruptionsEnabled !== false;
  const freq = s.settings?.sim?.disruptionFrequency ?? s.settings?.gameplay?.disruptionFrequency ?? 'normal';
  if (s.activeDisruption && s.totalHours >= s.activeDisruption.endsTotalHours) {
    const title = s.activeDisruption.title;
    s.activeDisruption = null;
    cb?.onToast?.(`Market Disruption ended: ${title}.`, 'info');
  }
  if (!enabled || freq === 'off' || s.activeDisruption) return;
  if (s.totalHours < (s.nextDisruptionTotalHours ?? 48)) return;
  const gapBase = freq === 'high' || freq === 'frequent' ? 72 : freq === 'rare' ? 336 : 168;
  s.nextDisruptionTotalHours = s.totalHours + gapBase + Math.floor(Math.random() * Math.max(24, Math.floor(gapBase * 0.35)));
  triggerDisruptionEvent(s, undefined, cb);
}

// F-014: Automated Standing B2B Contracts
export function createStandingOrder(
  s: GameState,
  order: Omit<StandingOrder, 'id' | 'createdDay' | 'lastExecutedDay' | 'missedCount'>,
  cb?: SimCallbacks
): StandingOrder {
  if (!Array.isArray(s.standingOrders)) s.standingOrders = [];
  const next: StandingOrder = {
    ...order,
    quality: sanitizeItemQuality(order.itemId, order.quality),
    id: `STD-${s.nextContractSeq++}`,
    createdDay: s.day,
    lastExecutedDay: 0,
    missedCount: 0,
  };
  s.standingOrders.unshift(next);
  cb?.onSfx?.('contract');
  cb?.onToast?.(`Standing Order ${next.id} created (${next.dailyQty} ${RESOURCES[next.itemId]?.name ?? next.itemId}/day).`, 'good');
  return next;
}

export function toggleStandingOrder(s: GameState, id: string): void {
  const o = s.standingOrders?.find((x) => x.id === id);
  if (o) o.enabled = !o.enabled;
}

export function deleteStandingOrder(s: GameState, id: string): void {
  if (!Array.isArray(s.standingOrders)) return;
  s.standingOrders = s.standingOrders.filter((x) => x.id !== id);
}

function processDailyStandingOrders(s: GameState, cb?: SimCallbacks): void {
  if (s.settings?.sim?.standingOrdersEnabled === false) return;
  if (!Array.isArray(s.standingOrders) || s.standingOrders.length === 0) return;
  const enforcePenalty = s.settings?.sim?.standingOrderAutoPayPenalty !== false;
  for (const o of s.standingOrders) {
    if (!o.enabled || o.lastExecutedDay === s.day) continue;
    o.lastExecutedDay = s.day;
    const total = round2(o.dailyQty * o.unitPrice);
    if (o.direction === 'buy_from_player') {
      const trNeed = getTransportCost(o.itemId, o.dailyQty, true);
      const trHave = Math.floor(getStockQty(s, 'transport', 0));
      const res = consumeInventoryExact(s, o.itemId, o.quality, o.dailyQty);
      if (!res.ok || (trNeed > 0 && trHave < trNeed && !s.devMode)) {
        if (res.ok) addInventory(s, o.itemId, o.quality, o.dailyQty, res.costBasis / Math.max(1, o.dailyQty));
        o.missedCount += 1;
        if (enforcePenalty) {
          const penalty = round2(total * 0.05);
          deductCash(s, penalty);
          s.accounting.marketFees = round2(s.accounting.marketFees + penalty);
          recordTransaction(s, 'expense', `Missed Standing Order ${o.id} penalty`, -penalty, o.itemId);
          cb?.onToast?.(`Missed Standing Order ${o.id}: -$${penalty.toLocaleString()} penalty.`, 'warn');
        } else {
          cb?.onToast?.(`Missed Standing Order ${o.id}: delivery skipped.`, 'warn');
        }
        continue;
      }
      if (trNeed > 0 && trHave > 0) consumeInventoryAnyQuality(s, 'transport', Math.min(trNeed, trHave));
      s.cash = round2(s.cash + total);
      s.dailyRevenue = round2(s.dailyRevenue + total);
      s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
      s.accounting.contractRevenue = round2(s.accounting.contractRevenue + total);
      s.accounting.cogs = round2(s.accounting.cogs + res.costBasis);
      s.totalContractsCompleted = (s.totalContractsCompleted ?? 0) + 1;
      if (activeOfflineAccum) activeOfflineAccum.standingOrdersFilled += 1;
      recordTransaction(s, 'trade', `Standing Order ${o.id}: Sold ${o.dailyQty} ${RESOURCES[o.itemId]?.name}`, total, o.itemId, o.dailyQty);
    } else {
      if (!hasEnoughCash(s, total)) {
        o.missedCount += 1;
        cb?.onToast?.(`Standing Order ${o.id} skipped: insufficient cash.`, 'warn');
        continue;
      }
      deductCash(s, total);
      addInventory(s, o.itemId, o.quality, o.dailyQty, o.unitPrice);
      if (activeOfflineAccum) activeOfflineAccum.standingOrdersFilled += 1;
      recordTransaction(s, 'trade', `Standing Order ${o.id}: Bought ${o.dailyQty} ${RESOURCES[o.itemId]?.name}`, -total, o.itemId, o.dailyQty);
    }
  }
}

// F-025: Historical Empire Growth Timeline Snapshots
export function recordTimelineSnapshot(s: GameState): void {
  if (!Array.isArray(s.timelineSnapshots)) s.timelineSnapshots = [];
  const cap = s.settings?.timeline?.maxSnapshots ?? 120;
  const rev =
    (s.accountingYesterday?.retailRevenue ?? 0) +
    (s.accountingYesterday?.contractRevenue ?? 0) +
    (s.accountingYesterday?.exchangeRevenue ?? 0);
  const exp =
    (s.accountingYesterday?.cogs ?? 0) +
    (s.accountingYesterday?.wagesExpense ?? 0) +
    (s.accountingYesterday?.upkeepAndBondInterest ?? 0) +
    (s.accountingYesterday?.executiveSalaries ?? 0) +
    (s.accountingYesterday?.marketFees ?? 0);
  s.timelineSnapshots.push({
    day: s.day,
    totalHours: Math.round(s.totalHours),
    companyValue: round2(getCompanyValue(s)),
    cash: round2(s.cash),
    buildingValue: round2(getBuildingValue(s)),
    inventoryValue: round2(getInventoryValue(s)),
    dailyProfit: round2(rev - exp),
    economyPhase: s.economyPhase,
    level: s.playerLevel,
  });
  if (s.timelineSnapshots.length > cap) {
    s.timelineSnapshots.splice(0, s.timelineSnapshots.length - cap);
  }
  s.lastTimelineSnapshotHours = s.totalHours;
}

// F-031: One-Click Restock Missing Inputs
export function restockMissingProductionInputs(
  s: GameState,
  plotIndex: number,
  recipeId: string,
  batches: number,
  cb?: SimCallbacks,
  confirmed = false
): boolean {
  const plot = s.plots[plotIndex];
  if (!plot || !plot.buildingType) return false;
  const def = BUILDINGS[plot.buildingType];
  const recipe = def?.recipes.find((r) => r.id === recipeId);
  if (!recipe) return false;
  const priority = s.settings?.qol?.restockSourcePriority ?? s.settings?.gameplay?.restockSourcePriority ?? 'cheapest';
  const confirmAbove = s.settings?.qol?.restockConfirmAboveUsd ?? 10000;
  const mult = Math.max(1, Math.floor(batches)) * Math.max(1, plot.level);
  const plan: Array<{ itemId: ResourceId; missing: number; unitPrice: number; cost: number }> = [];
  let projectedTotal = 0;
  for (const inp of recipe.inputs) {
    const need = Math.ceil(inp.qty * mult);
    const have = Math.floor(getStockQty(s, inp.itemId, 0));
    const missing = Math.max(0, need - have);
    if (missing <= 0) continue;
    const spot = getSpotPrice(s, inp.itemId, 0);
    const unitPrice =
      priority === 'contracts'
        ? round2(spot * 0.97)
        : priority === 'cheapest'
          ? round2(spot * 0.96)
          : spot;
    const cost = round2(missing * unitPrice);
    plan.push({ itemId: inp.itemId, missing, unitPrice, cost });
    projectedTotal = round2(projectedTotal + cost);
  }
  if (plan.length === 0) {
    cb?.onToast?.('All required inputs are already stocked in Warehouse.', 'info');
    return true;
  }
  if (!confirmed && projectedTotal >= confirmAbove && confirmAbove >= 0) {
    cb?.onToast?.(
      `Restock costs $${projectedTotal.toLocaleString()} (threshold $${confirmAbove.toLocaleString()}). Click Restock again to confirm.`,
      'warn'
    );
    return false;
  }
  let totalSpent = 0;
  let boughtItems = 0;
  for (const step of plan) {
    if (!hasEnoughCash(s, step.cost)) {
      cb?.onSfx?.('error');
      cb?.onToast?.(`Need $${step.cost.toLocaleString()} to restock ${step.missing} ${RESOURCES[step.itemId]?.name ?? step.itemId}.`, 'bad');
      return false;
    }
    deductCash(s, step.cost);
    addInventory(s, step.itemId, 0, step.missing, step.unitPrice);
    s.accounting.cogs = round2(s.accounting.cogs + step.cost);
    totalSpent = round2(totalSpent + step.cost);
    boughtItems += 1;
  }
  if (boughtItems === 0) {
    cb?.onToast?.('All required inputs are already stocked in Warehouse.', 'info');
    return true;
  }
  recordTransaction(s, 'trade', `Quick restock for ${def.shortName} (${boughtItems} item(s))`, -totalSpent);
  cb?.onSfx?.('cash');
  cb?.onToast?.(`Restocked ${boughtItems} missing input(s) for $${totalSpent.toLocaleString()}!`, 'good');
  return true;
}

// F-032: Smart Price Alerts
export function addPriceAlert(
  s: GameState,
  itemId: ResourceId,
  condition: 'above' | 'below',
  targetPrice: number,
  cb?: SimCallbacks
): PriceAlertRule {
  if (!Array.isArray(s.priceAlerts)) s.priceAlerts = [];
  const rule: PriceAlertRule = {
    id: `ALT-${s.nextAlertSeq ?? 1}`,
    itemId,
    condition,
    targetPrice: Math.max(0.01, round2(targetPrice)),
    enabled: true,
    lastTriggeredDay: 0,
  };
  s.nextAlertSeq = (s.nextAlertSeq ?? 1) + 1;
  s.priceAlerts.unshift(rule);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Price alert set: ${RESOURCES[itemId]?.name ?? itemId} ${condition} $${rule.targetPrice}.`, 'good');
  return rule;
}

export function togglePriceAlert(s: GameState, id: string): void {
  const a = s.priceAlerts?.find((x) => x.id === id);
  if (a) a.enabled = !a.enabled;
}

export function deletePriceAlert(s: GameState, id: string): void {
  if (!Array.isArray(s.priceAlerts)) return;
  s.priceAlerts = s.priceAlerts.filter((x) => x.id !== id);
}

function evaluatePriceAlerts(s: GameState, cb?: SimCallbacks): void {
  const enabled = (s.settings?.qol?.smartAlertsEnabled ?? s.settings?.qol?.priceAlertsEnabled) !== false;
  if (!enabled || !Array.isArray(s.priceAlerts) || s.priceAlerts.length === 0) return;
  const playSound = s.settings?.qol?.smartAlertSound !== undefined
    ? s.settings.qol.smartAlertSound
    : s.settings?.qol?.priceAlertSoundMuted !== true;
  for (const a of s.priceAlerts) {
    if (!a.enabled || a.lastTriggeredDay === s.day) continue;
    const spot = getSpotPrice(s, a.itemId, 0);
    const hit = a.condition === 'above' ? spot >= a.targetPrice : spot <= a.targetPrice;
    if (hit) {
      a.lastTriggeredDay = s.day;
      if (playSound) cb?.onSfx?.('contract');
      cb?.onToast?.(
        `Price Alert: ${RESOURCES[a.itemId]?.name ?? a.itemId} is $${spot.toFixed(2)} (${a.condition} $${a.targetPrice.toFixed(2)})!`,
        'warn'
      );
    }
  }
}

// F-036: Persistent Settings & Graphics Presets
export function updateGameSetting(
  s: GameState,
  path: string,
  value: unknown,
  cb?: SimCallbacks
): void {
  if (!s.settings) s.settings = createDefaultGameSettings();
  if (!s.settings.simcalc) {
    s.settings.simcalc = { defaultPriceSource: s.settings.sim.defaultPriceSource, includeAoDefault: true, autoSaveLastScenario: true };
  }
  const [section, key] = path.split('.');
  if (!section || !key) return;
  const bucket = (s.settings as unknown as Record<string, Record<string, unknown>>)[section];
  if (!bucket) return;
  bucket[key] = value;

  // Keep canonical Detailed Settings Spec keys and legacy alias fields synchronized.
  if (path === 'gfx.qualityPreset' || path === 'gfx.preset') {
    applyGraphicsPreset(s, String(value) as 'low' | 'balanced' | 'high');
  } else if (path === 'sim.disruptionFrequency') {
    s.settings.gameplay.disruptionFrequency = value as GameSettings['gameplay']['disruptionFrequency'];
  } else if (path === 'gameplay.disruptionFrequency') {
    s.settings.sim.disruptionFrequency = value as GameSettings['sim']['disruptionFrequency'];
  } else if (path === 'qol.smartAlertsEnabled') {
    s.settings.qol.priceAlertsEnabled = Boolean(value);
  } else if (path === 'qol.priceAlertsEnabled') {
    s.settings.qol.smartAlertsEnabled = Boolean(value);
  } else if (path === 'qol.smartAlertSound') {
    s.settings.qol.priceAlertSoundMuted = !Boolean(value);
  } else if (path === 'qol.priceAlertSoundMuted') {
    s.settings.qol.smartAlertSound = !Boolean(value);
  } else if (path === 'qol.restockSourcePriority') {
    s.settings.gameplay.restockSourcePriority = value as GameSettings['gameplay']['restockSourcePriority'];
  } else if (path === 'gameplay.restockSourcePriority') {
    s.settings.qol.restockSourcePriority = value as GameSettings['qol']['restockSourcePriority'];
  } else if (path === 'qol.accountingDiffDefaultMode') {
    s.settings.gameplay.accountingDiffDefaultMode = value as GameSettings['gameplay']['accountingDiffDefaultMode'];
  } else if (path === 'gameplay.accountingDiffDefaultMode') {
    s.settings.qol.accountingDiffDefaultMode = value as GameSettings['qol']['accountingDiffDefaultMode'];
  } else if (path === 'simcalc.defaultPriceSource') {
    s.settings.sim.defaultPriceSource = value as GameSettings['sim']['defaultPriceSource'];
  } else if (path === 'sim.defaultPriceSource') {
    s.settings.simcalc.defaultPriceSource = value as NonNullable<GameSettings['simcalc']>['defaultPriceSource'];
  } else if (path === 'simcalc.autoSaveLastScenario') {
    s.settings.sim.persistLastScenario = Boolean(value);
  } else if (path === 'sim.persistLastScenario') {
    s.settings.simcalc.autoSaveLastScenario = Boolean(value);
  } else if (path === 'sim.standingOrdersEnabled') {
    s.settings.gameplay.standingOrdersAutoRenew = Boolean(value);
  } else if (path === 'gameplay.standingOrdersAutoRenew') {
    s.settings.sim.standingOrdersEnabled = Boolean(value);
  }
  cb?.onSfx?.('click');
}

export function applyGraphicsPreset(s: GameState, preset: 'low' | 'balanced' | 'high'): void {
  if (!s.settings) s.settings = createDefaultGameSettings();
  s.settings.gfx.preset = preset;
  s.settings.gfx.qualityPreset = preset;
  if (preset === 'low') {
    s.settings.gfx.buildingTierTextures = false;
    s.settings.gfx.groundTileEvolution = false;
    s.settings.gfx.constructionScaffolding = false;
    s.settings.gfx.tierTransitionVfx = false;
    s.settings.gfx.abundanceOverlays = true;
    s.settings.gfx.robotSkinOverlay = false;
    s.settings.map.trafficDensity = 'off';
    s.settings.map.weatherAtmosphere = false;
    s.settings.map.weatherIntensity = 0;
  } else if (preset === 'balanced') {
    s.settings.gfx.buildingTierTextures = true;
    s.settings.gfx.groundTileEvolution = true;
    s.settings.gfx.constructionScaffolding = true;
    s.settings.gfx.tierTransitionVfx = true;
    s.settings.gfx.abundanceOverlays = true;
    s.settings.gfx.robotSkinOverlay = true;
    s.settings.map.trafficDensity = 'low';
    s.settings.map.weatherAtmosphere = true;
    s.settings.map.weatherIntensity = 0.55;
  } else {
    s.settings.gfx.buildingTierTextures = true;
    s.settings.gfx.groundTileEvolution = true;
    s.settings.gfx.constructionScaffolding = true;
    s.settings.gfx.tierTransitionVfx = true;
    s.settings.gfx.abundanceOverlays = true;
    s.settings.gfx.robotSkinOverlay = true;
    s.settings.map.trafficDensity = 'high';
    s.settings.map.weatherAtmosphere = true;
    s.settings.map.weatherIntensity = 0.9;
  }
}

export function resetGameSettings(s: GameState, cb?: SimCallbacks): void {
  s.settings = createDefaultGameSettings();
  cb?.onSfx?.('click');
  cb?.onToast?.('All settings restored to defaults.', 'info');
}

// F-009: Cosmetic Drag-to-Rearrange & Campus Zone Labels (ZERO bonus)
export function reorderPlot(s: GameState, fromIndex: number, toIndex: number, cb?: SimCallbacks): boolean {
  if (fromIndex === toIndex) return false;
  const a = s.plots[fromIndex];
  const b = s.plots[toIndex];
  if (!a || !b) return false;
  if (fromIndex >= s.unlockedSlots || toIndex >= s.unlockedSlots) return false;
  const swapKeys: Array<keyof PlotState> = [
    'buildingType', 'customName', 'level', 'abundance', 'hasRobots', 'robotsInstalled',
    'robotsCount', 'robotsQuality', 'robotInstall',
    'seasonalLockedLevel', 'construction', 'production', 'productionQueue', 'retail',
    'salesOffice', 'restaurant', 'recreation',
  ];
  for (const k of swapKeys) {
    const tmp = a[k];
    (a as unknown as Record<string, unknown>)[k] = b[k];
    (b as unknown as Record<string, unknown>)[k] = tmp;
  }
  cb?.onSfx?.('click');
  cb?.onToast?.(`Rearranged Plot #${fromIndex + 1} ↔ Plot #${toIndex + 1} (cosmetic only).`, 'info');
  return true;
}

export function setCampusZoneLabel(
  s: GameState,
  row: number,
  label: string,
  color = '#2e7bb5',
  cb?: SimCallbacks
): void {
  if (!Array.isArray(s.campusZoneLabels)) s.campusZoneLabels = [];
  const trimmed = label.trim().slice(0, 28);
  const existing = s.campusZoneLabels.findIndex((z) => z.row === row);
  if (!trimmed) {
    if (existing >= 0) s.campusZoneLabels.splice(existing, 1);
    return;
  }
  const entry: CampusZoneLabel = { id: `ZONE-${row}`, row, label: trimmed, color };
  if (existing >= 0) s.campusZoneLabels[existing] = entry;
  else s.campusZoneLabels.push(entry);
  cb?.onSfx?.('click');
  cb?.onToast?.(`Zone label updated: Row ${row + 1} → "${trimmed}" (cosmetic).`, 'info');
}

// CMP-079: Reposition Queue placement
export function placeFromRepositionQueue(s: GameState, queueId: string, plotIndex: number, cb?: SimCallbacks): boolean {
  if (!Array.isArray(s.repositionQueue)) return false;
  const idx = s.repositionQueue.findIndex((q) => q.id === queueId);
  if (idx < 0) return false;
  const plot = s.plots[plotIndex];
  if (!plot || plotIndex >= s.unlockedSlots || plot.buildingType !== null) {
    cb?.onSfx?.('error');
    cb?.onToast?.('Choose an empty unlocked plot to place from Reposition Queue.', 'warn');
    return false;
  }
  const item: RepositionQueueItem = s.repositionQueue.splice(idx, 1)[0];
  const def = BUILDINGS[item.buildingType];
  // D-11: Preserve robots & enforce level * base_build_time commissioning duration
  const hasRobots = Boolean(item.hasRobots || item.robotsInstalled);
  const commissionHrs = Math.max(0.5, round2(item.level * (def?.buildTimeHrs ?? 2)));
  plot.buildingType = item.buildingType;
  plot.level = item.level;
  plot.abundance = item.abundance ?? null;
  plot.hasRobots = hasRobots;
  plot.robotsInstalled = hasRobots;
  plot.robotsCount = item.robotsCount ?? (hasRobots ? getRequiredRobotsCount(item.buildingType, item.level) : 0);
  plot.robotsQuality = item.robotsQuality;
  plot.robotInstall = null;
  plot.construction = {
    kind: 'building',
    targetLevel: item.level,
    hoursTotal: commissionHrs,
    hoursElapsed: 0,
    costUsd: 0,
    refValueLoss: 0,
  };
  plot.production = null;
  plot.retail = null;
  plot.inAuction = false;
  cb?.onSfx?.('build');
  cb?.onToast?.(`Placed ${def?.name ?? item.buildingType} Lv.${item.level} on Plot #${plotIndex + 1} (commissioning ${commissionHrs}h).`, 'good');
  return true;
}

// F-033: Side-by-Side Accounting Diff
export function getAccountingDiff(s: GameState, mode: 'today_vs_yesterday' | 'today_vs_7d' | 'by_stream'): {
  rows: Array<{ label: string; current: number; reference: number; delta: number }>;
} {
  const cur = s.accounting;
  const y = s.accountingYesterday;
  const last7 = (s.statementHistory ?? []).slice(-7);
  const avg = (fn: (l: DailyStatementSnapshot) => number) =>
    last7.length > 0 ? round2(last7.reduce((a, b) => a + fn(b), 0) / last7.length) : 0;

  if (mode === 'by_stream') {
    return {
      rows: [
        { label: 'Retail Revenue', current: cur.retailRevenue, reference: y.retailRevenue, delta: round2(cur.retailRevenue - y.retailRevenue) },
        { label: 'B2B Contracts', current: cur.contractRevenue, reference: y.contractRevenue, delta: round2(cur.contractRevenue - y.contractRevenue) },
        { label: 'Exchange Sales', current: cur.exchangeRevenue, reference: y.exchangeRevenue, delta: round2(cur.exchangeRevenue - y.exchangeRevenue) },
        { label: 'Cost of Goods (COGS)', current: -cur.cogs, reference: -y.cogs, delta: round2(y.cogs - cur.cogs) },
        { label: 'Wages & AO/Interest', current: -(cur.wagesExpense + cur.upkeepAndBondInterest), reference: -(y.wagesExpense + y.upkeepAndBondInterest), delta: round2((y.wagesExpense + y.upkeepAndBondInterest) - (cur.wagesExpense + cur.upkeepAndBondInterest)) },
        { label: 'Market Fees & Transport', current: -(cur.marketFees + cur.transportCosts), reference: -(y.marketFees + y.transportCosts), delta: round2((y.marketFees + y.transportCosts) - (cur.marketFees + cur.transportCosts)) },
      ],
    };
  }
  const curRev = cur.retailRevenue + cur.contractRevenue + cur.exchangeRevenue;
  const curExp = cur.cogs + cur.wagesExpense + cur.upkeepAndBondInterest + cur.executiveSalaries + (cur.trainingExpense ?? 0) + cur.marketFees + cur.transportCosts + cur.constructionLoss;
  const refRev = mode === 'today_vs_7d'
    ? avg((d) => d.ledger.retailRevenue + d.ledger.contractRevenue + d.ledger.exchangeRevenue)
    : y.retailRevenue + y.contractRevenue + y.exchangeRevenue;
  const refExp = mode === 'today_vs_7d'
    ? avg((d) => d.ledger.cogs + d.ledger.wagesExpense + d.ledger.upkeepAndBondInterest + d.ledger.executiveSalaries + (d.ledger.trainingExpense ?? 0) + d.ledger.marketFees + d.ledger.transportCosts + d.ledger.constructionLoss)
    : y.cogs + y.wagesExpense + y.upkeepAndBondInterest + y.executiveSalaries + (y.trainingExpense ?? 0) + y.marketFees + y.transportCosts + y.constructionLoss;
  return {
    rows: [
      { label: 'Total Revenue', current: round2(curRev), reference: round2(refRev), delta: round2(curRev - refRev) },
      { label: 'Total Expenses', current: round2(curExp), reference: round2(refExp), delta: round2(refExp - curExp) },
      { label: 'Net Operating Profit', current: round2(curRev - curExp), reference: round2(refRev - refExp), delta: round2((curRev - curExp) - (refRev - refExp)) },
      { label: 'Retail Stream', current: round2(cur.retailRevenue), reference: round2(y.retailRevenue), delta: round2(cur.retailRevenue - y.retailRevenue) },
      { label: 'B2B Contracts', current: round2(cur.contractRevenue), reference: round2(y.contractRevenue), delta: round2(cur.contractRevenue - y.contractRevenue) },
      { label: 'Exchange Gross', current: round2(cur.exchangeRevenue), reference: round2(y.exchangeRevenue), delta: round2(cur.exchangeRevenue - y.exchangeRevenue) },
    ],
  };
}

// F-012: Milestone Statues & Trophy Props
export function getMilestoneStatues(s: GameState): Array<{ id: string; label: string; icon: string; unlocked: boolean }> {
  const cv = getCompanyValue(s);
  return [
    { id: 'st_1m', label: '$1M Value Obelisk', icon: '🏛️', unlocked: cv >= 1_000_000 },
    { id: 'st_5m', label: '$5M Golden Spire', icon: '🗼', unlocked: cv >= 5_000_000 },
    { id: 'st_lvl15', label: 'Lv.15 Founder Bust', icon: '🗿', unlocked: s.playerLevel >= 15 },
    { id: 'st_rocket', label: 'Orbital Launch Monument', icon: '🚀', unlocked: (s.totalRocketsLaunched ?? 0) >= 1 },
    { id: 'st_ab', label: 'Rich Vein Emblem (95%+)', icon: '💎', unlocked: (s.maxAbundanceRolled ?? 0) >= 95 },
    { id: 'st_ctr', label: 'Trade Guild Arch (50+ CTR)', icon: '⚖️', unlocked: (s.totalContractsCompleted ?? 0) >= 50 },
  ];
}
