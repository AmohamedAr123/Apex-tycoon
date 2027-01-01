export type ResourceId = string;

export type ResourceCategory =
  | 'raw'
  | 'agriculture'
  | 'food'
  | 'materials'
  | 'construction'
  | 'electronics'
  | 'automotive'
  | 'aerospace'
  | 'fashion'
  | 'seasonal'
  | 'research';

export type EconomyPhase = 'recession' | 'normal' | 'boom';
export type SeasonId = 'none' | 'halloween' | 'xmas' | 'spring' | 'summer';
export type ThemeMode = 'dark' | 'light';
export type RealmId = 0 | 1;
export type PlotStatus = 'idle' | 'building' | 'upgrading' | 'producing' | 'selling';

export interface ResourceDef {
  id: ResourceId;
  name: string;
  category: ResourceCategory;
  basePrice: number;
  volatility: number;
  retailEligible: boolean;
  retailBaseDemandPerHr: number;
  transportPerUnit: number;
  soldAt?: string;
  color: string;
}

export type BuildingType = string;

export type BuildingCategory =
  | 'Production'
  | 'Research'
  | 'Sales'
  | 'Seasonal'
  | 'Recreation'
  | 'Other';

export interface RecipeInput {
  itemId: ResourceId;
  qty: number;
}

export interface ProductionRecipe {
  id: string;
  outputId: ResourceId;
  outputQty: number;
  inputs: RecipeInput[];
  hoursPerBatch: number;
  wageCostPerBatch: number;
  l1UnitsPerHour?: number;
}

export interface BuildingDef {
  type: BuildingType;
  name: string;
  shortName: string;
  category: BuildingCategory;
  description: string;
  buildCost: number;
  upgradeBaseCost: number;
  dailyUpkeep: number;
  buildTimeHrs?: number;
  wagePerHr?: number;
  constructionUnits?: number;
  color: string;
  recipes: ProductionRecipe[];
  isRetail?: boolean;
  sellsItems?: ResourceId[];
  hasTexture?: boolean;
  speedBonusPerLevel?: number;
  upkeepReductionPerLevel?: number;
  execBonusPerLevel?: number;
  notes?: string;
  hasAbundance?: boolean;
  eligibleForRobots?: boolean;
  robotsPerLevel?: number;
  salaryModifier?: number;
  maxLevel?: number;
}

export interface ActiveModifier {
  itemId: ResourceId;
  itemName: string;
  speedModifierPct: number;
  sinceDay: number;
  untilDay: number;
}

export interface ConstructionJob {
  kind: 'building' | 'upgrading';
  targetLevel: number;
  hoursTotal: number;
  hoursElapsed: number;
  costUsd: number;
  refValueLoss: number;
  inflationCost?: number;
  scrapValueLoss?: number;
}

export interface ReservedProductionInput {
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitCost: number;
}

export interface ProductionOrder {
  recipeId: string;
  outputId: ResourceId;
  quality: number;
  batchesTotal: number;
  batchesDone: number;
  hoursElapsed: number;
  hoursPerBatch: number;
  unitCostEstimate: number;
  upfrontWagesPaid?: number;
  batchLevel?: number;
  targetUnits?: number;
  isUnitScaled?: boolean;
  slotId?: string;
  source?: 'daily_plan' | 'dm_override';
  status?: 'active' | 'committed' | 'tentative';
  buyMissingInputs?: boolean;
  reservedInputs?: ReservedProductionInput[];
}

export interface RetailOrder {
  itemId: ResourceId;
  quality: number;
  qtyRemaining: number;
  qtySold: number;
  unitPrice: number;
  progress: number;
  unitCostBasis?: number;
}

export interface SalesOfficeOrder {
  id: string;
  itemId: ResourceId;
  quality: number;
  qty: number;
  rewardPerUnit: number;
  status: 'open' | 'delivered' | 'rejected';
}

export interface SalesOfficeState {
  searching: boolean;
  searchHoursElapsed: number;
  searchHoursTotal: number;
  orders: SalesOfficeOrder[];
  searchWageCostPerHr?: number;
  searchWagesPaid?: number;
}

export interface RestaurantMenuConfig {
  saladItemId: ResourceId;
  mainItemId: ResourceId;
  drinkItemId: ResourceId;
  menuPrice: number; // 60..350
  qualityMode: 'low' | 'high';
  autoRenew: boolean;
}

export interface RestaurantConsumedLot {
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitCost: number;
}

export interface RestaurantState {
  style: 'economy' | 'luxury';
  rating: number; // starts at 0
  activeCycle: boolean;
  cycleHoursElapsed: number;
  cycleHoursTotal: number; // 12h
  expectedRevenue: number;
  lastOccupancyPct: number;
  menu: RestaurantMenuConfig;
  consumedLots?: RestaurantConsumedLot[];
  reconstructingTo?: 'economy' | 'luxury' | null;
  reconstructHoursElapsed?: number;
  reconstructHoursTotal?: number;
}

export interface RecreationState {
  cycleHoursElapsed: number;
  cycleHoursTotal: number; // 168h (7 days)
  autoRenew: boolean;
  active: boolean;
}

export interface PlotState {
  index: number;
  buildingType: BuildingType | null;
  customName?: string | null;
  level: number;
  hasRobots?: boolean;
  robotsInstalled?: boolean;
  robotsCount?: number;
  robotsQuality?: number;
  robotInstall?: { endsAt: number; totalMs: number; count: number; quality: number } | null;
  abundance?: number | null; // 0.10..1.00 for Mine/Quarry/Oil Rig
  construction?: ConstructionJob | null;
  production: ProductionOrder | null;
  productionQueue?: ProductionOrder[];
  retail: RetailOrder | null;
  salesOffice?: SalesOfficeState | null;
  restaurant?: RestaurantState | null;
  recreation?: RecreationState | null;
  seasonalLockedLevel?: number | null;
  inAuction?: boolean;
  recentOutputs?: Array<{
    itemId: ResourceId;
    qty: number;
    quality: number;
    totalHours: number;
  }>;
}

export interface InventoryLot {
  itemId: ResourceId;
  quality: number; // 0..12
  qty: number;
  avgCost: number;
  isBlocked?: boolean;
  isLocked?: boolean;
  displayOnProfile?: boolean;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  seller?: string;
  quality?: number;
  createdTotalHours?: number;
  seq?: number;
  isReserve?: boolean;
}

export interface QualityOrderBook {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  lastPrice: number;
}

export interface MarketEntry {
  itemId: ResourceId;
  price: number;
  prevPrice: number;
  history: number[];
  volume24h: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  ordersByQuality?: Record<number, QualityOrderBook>;
}

export interface PartnerBuiltPlot {
  buildingType: BuildingType;
  level: number;
  itemId?: ResourceId;
  abundancePct?: number;
}

export interface PartnerCompany {
  id: string;
  name: string;
  specialty: string;
  preferredItems: ResourceId[];
  reliability: number; // 0..100
  priceBias: number;
  logoIcon?: string;
  logoColor?: string;
  bio?: string;
  rating?: string;
  cv?: number;
  tags?: string[];
  builtPlots?: PartnerBuiltPlot[];
  producesItems?: ResourceId[];
  needsItems?: ResourceId[];
}

export type ContractDirection = 'buy_from_player' | 'sell_to_player';
export type ContractStatus =
  | 'incoming'
  | 'pending_outgoing'
  | 'active'
  | 'completed'
  | 'declined'
  | 'expired';

export interface B2BContract {
  id: string;
  partnerId: string;
  direction: ContractDirection;
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitPrice: number;
  status: ContractStatus;
  createdDay: number;
  expiresInHours: number;
  isOutgoing: boolean;
  transportReserved?: number;
  transportUnitCostBasis?: number;
  escrowedQty?: number;
  escrowedUnitCost?: number;
}

export interface ActiveResearch {
  itemId: ResourceId;
  targetQuality: number;
  hoursTotal: number;
  hoursElapsed: number;
}

export type ExecutiveRole = 'COO' | 'CFO' | 'CMO' | 'CTO';

export interface ExecutiveSkills {
  management: number;
  accounting: number;
  communication: number;
  science: number;
}

export interface Executive {
  id: string;
  name: string;
  role: ExecutiveRole;
  skill: number; // primary skill level (kept in sync for convenience)
  skills?: ExecutiveSkills;
  dailySalary: number;
  hireCost: number;
  bio: string;
  xp?: number;
  daysEmployed?: number;
  age?: number;
  trainingsUsed?: number; // max 20
  trainingHoursLeft?: number;
  trainingCategory?: ExecutiveRole | 'wide' | null;
  onStrike?: boolean;
  strikeDays?: number;
  isApprentice?: boolean;
  apprenticeRole?: ExecutiveRole | null;
  trainingTimestamps?: number[]; // days when training completed (42d poach reimbursement window)
}

export interface ExchangeOrder {
  id: string;
  type: 'SELL' | 'BUY';
  itemId: ResourceId;
  quality: number;
  quantity: number;
  unitPrice: number;
  feePaid: number;
  transportReserved: number;
  transportUnitCostBasis?: number;
  createdTotalHours: number;
  expiresAtTotalHours?: number;
  feeRefundableAtTotalHours: number;
  status: 'OPEN' | 'CANCELLED' | 'FILLED' | 'RETURNED';
}

export type CreditRating =
  | 'AAA' | 'AA+' | 'AA' | 'AA-'
  | 'A+' | 'A' | 'A-'
  | 'BBB+' | 'BBB' | 'BBB-'
  | 'BB+' | 'BB' | 'BB-'
  | 'B+' | 'B' | 'B-'
  | 'C' | 'D';

export interface IssuedBond {
  id: string;
  principal: number;
  dailyRatePct: number; // 0.5..2.0
  issuedDay: number;
  maturityCallDay: number; // issuedDay + 14
  ratingAtIssue: CreditRating;
}

export interface PurchasedBond {
  id: string;
  issuerName: string;
  principal: number;
  dailyRatePct: number;
  purchasedDay: number;
  rating: CreditRating;
}

export interface CompanyValuePoint {
  day: number;
  value: number;
  cv?: number;
  cash?: number;
  bv?: number;
  inv?: number;
}

export interface AchievementsState {
  scientist: boolean;
  knowItAll: boolean;
  millionaire?: boolean;
  tycoon10m?: boolean;
  retailer?: boolean;
  industrialist?: boolean;
  bondHolder?: boolean;
  bondIssuer?: boolean;
  prospector?: boolean;
  trainer?: boolean;
  rocketLauncher?: boolean;
  perfectionistQ5?: boolean;
  perfectionistQ10?: boolean;
  fullCampus?: boolean;
  unlockedDays?: Record<string, number>;
}

export type TransactionCategory =
  | 'revenue'
  | 'expense'
  | 'trade'
  | 'bond'
  | 'tax'
  | 'exec'
  | 'rd'
  | 'construction';

export interface TransactionEntry {
  id: string;
  timestampMs: number;
  day: number;
  hour: number;
  category: TransactionCategory;
  label: string;
  amountUsd: number;
  balanceAfterUsd: number;
  itemId?: ResourceId;
  qty?: number;
  quality?: number;
  unitPrice?: number;
  buildingType?: BuildingType;
  buildingName?: string;
  buildingLevel?: number;
}

export interface DailyStatementSnapshot {
  day: number;
  ledger: AccountingLedger;
  cashEnd: number;
  inventoryValueEnd: number;
  buildingValueEnd: number;
  patentValueEnd: number;
  bondsLiabilityEnd: number;
  netWorthEnd: number;
  dailyProfit: number;
  dailyTaxesOverhead: number;
}

export interface CertificateEntry {
  id: string;
  title: string;
  awardedDay: number;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  description: string;
}

export interface CollectibleEntry {
  id: string;
  name: string;
  season: SeasonId;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  ownedQty: number;
  acquiredDay: number;
  description: string;
}

export interface BuildingAuction {
  id: string;
  buildingType: BuildingType;
  level: number;
  abundance?: number | null;
  currentBidUsd: number;
  buyNowUsd: number;
  highestBidder: string;
  playerIsHighest: boolean;
  endsTotalHours: number;
  sellerName: string;
  notes?: string;
  isPlayerListing?: boolean;
  playerPlotIndex?: number;
  startingBidUsd?: number;
  isSealedBid?: boolean;
  playerSealedBidUsd?: number;
  mySealedBidUsd?: number;
  bidCount?: number;
  aiSealedBids?: Array<{ bidder: string; amount: number } | number>;
  feeRate?: number; // 0.20 (20% seller fee)
}

export interface RepositionQueueItem {
  id: string;
  buildingType: BuildingType;
  level: number;
  abundance?: number | null;
  customName?: string | null;
  addedDay?: number;
  acquiredDay?: number;
  source: string;
  hasRobots?: boolean;
  robotsInstalled?: boolean;
  robotsCount?: number;
  robotsQuality?: number;
}

export interface ContractTemplate {
  id: string;
  name: string;
  partnerId: string;
  direction: ContractDirection;
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitPrice: number;
  createdDay: number;
}

export interface OfflineSummary {
  elapsedSeconds: number;
  elapsedHours: number;
  cashDelta: number;
  productionFinished: number;
  retailUnitsSold: number;
  contractsCompleted: number;
  contractsExpired: number;
  taxesAndInterestPaid: number;
  aiActionsTaken: number;
  recordedAtMs: number;
  buildingsFinished?: number;
  upgradesFinished?: number;
  economyPhaseChanged?: boolean;
  aiWakeupsTriggered?: number;
  aiTriggeredCompanies?: string[];
  auctionsSettled?: number;
  eventsTriggered?: number | string[];
  standingOrdersFilled?: number;
  iceCreamDecayed?: number;
}

export interface ExecCompetingOffer {
  role: ExecutiveRole;
  rivalId: string;
  rivalName: string;
  offerSalary: number;
  expiresInHours: number;
  expiresDay?: number;
  totalHours?: number;
  trainingReimbursementUsd?: number;
}

export interface ActiveDisruptionEvent {
  id: string;
  templateId?: string;
  kind?: 'port_strike' | 'copper_shortage' | 'holiday_rush' | 'heatwave';
  title: string;
  summary?: string;
  description?: string;
  tone?: 'good' | 'warn' | 'bad' | 'info';
  affectedCategory?: string;
  priceMult?: number;
  prodSpeedMult?: number;
  retailSpeedMult?: number;
  transportMult?: number;
  severity?: number;
  startedDay?: number;
  startedTotalHours: number;
  endsTotalHours: number;
}

export interface StandingOrder {
  id: string;
  partnerId: string;
  direction: ContractDirection;
  itemId: ResourceId;
  quality: number;
  dailyQty: number;
  unitPrice: number;
  enabled: boolean;
  lastExecutedDay: number;
  missedCount: number;
  createdDay: number;
  qtyPerDay?: number;
  priceMode?: 'fixed' | 'market_discount';
  fixedPrice?: number;
  discountPct?: number;
  penaltyPct?: number;
  active?: boolean;
  lastRunDay?: number;
  fillsCount?: number;
  missesCount?: number;
}

export interface TimelineSnapshot {
  day: number;
  hour?: number;
  totalHours: number;
  cv?: number;
  companyValue: number;
  cash: number;
  buildingValue: number;
  inventoryValue: number;
  dailyProfit: number;
  economyPhase: EconomyPhase;
  level: number;
  buildingsCount?: number;
  plots?: Array<{
    index: number;
    buildingType: BuildingType | null;
    level: number;
    tier: number;
  }>;
}

export interface PriceAlertRule {
  id: string;
  itemId: ResourceId;
  condition: 'above' | 'below';
  targetPrice: number;
  enabled: boolean;
  lastTriggeredDay: number;
  quality?: number;
  operator?: 'lte' | 'gte';
  lastTriggeredMs?: number;
  label?: string;
}

export interface CampusZoneLabel {
  id: string;
  row: number;
  label: string;
  color: string;
}

export type GraphicsQualityPreset = 'low' | 'balanced' | 'high';
export type DayNightMode = 'auto' | 'day' | 'night' | 'auto_utc' | 'always_day' | 'always_night' | 'off';
export type TrafficDensity = 'off' | 'low' | 'medium' | 'high';
export type DisruptionFrequency = 'off' | 'rare' | 'normal' | 'high' | 'frequent';
export type RestockSourcePriority = 'exchange_first' | 'cheapest' | 'exchange' | 'contracts';
export type AccountingDiffMode = 'today_vs_yesterday' | 'today_vs_7d' | 'avg_7d' | 'by_stream';
export type OfflineBriefingMin = number;
export type SimCalcPriceSource = 'live' | 'base' | 'warehouse_avg' | 'custom';

export interface GameSettings {
  gfx: {
    preset: GraphicsQualityPreset;
    buildingTierTextures: boolean;
    groundTileEvolution: boolean;
    constructionScaffolding: boolean;
    tierTransitionVfx: boolean;
    abundanceOverlays: boolean;
    robotSkinOverlay: boolean;
    qualityPreset?: GraphicsQualityPreset;
  };
  map: {
    dayNightMode: DayNightMode;
    trafficDensity: TrafficDensity;
    weatherAtmosphere: boolean;
    weatherIntensity: number; // 0..1
    allowDragRearrange: boolean;
    showZoneLabels: boolean;
    inspectorMicroViews: boolean;
    showMilestoneStatues: boolean;
  };
  gameplay: {
    disruptionFrequency: DisruptionFrequency;
    standingOrdersAutoRenew: boolean;
    restockSourcePriority: RestockSourcePriority;
    accountingDiffDefaultMode: AccountingDiffMode;
    allowLegacyQualityResearch?: boolean;
    allowResearchAutoBuy?: boolean;
    allowProductionQueue?: boolean;
    allowRobotToggle?: boolean;
    allowBondSecondaryResale?: boolean;
    classicNoStandardUpkeep?: boolean;
    restaurantFoodSpoilage?: boolean;
  };
  timeline: {
    recordingEnabled: boolean;
    snapshotIntervalHours: number;
    maxSnapshots: number; // 30..365
  };
  qol: {
    eventPopupsEnabled: boolean;
    offlineBriefingEnabled: boolean;
    offlineBriefingMinMinutes: OfflineBriefingMin;
    keyboardShortcutsEnabled: boolean;
    priceAlertSoundMuted: boolean;
    priceAlertsEnabled: boolean;
    restockSourcePriority?: RestockSourcePriority;
    restockConfirmAboveUsd?: number;
    smartAlertsEnabled?: boolean;
    smartAlertSound?: boolean;
    accountingDiffDefaultMode?: AccountingDiffMode;
    mobileMode?: boolean;
  };
  sim: {
    defaultPriceSource: SimCalcPriceSource;
    defaultIncludeTransport: boolean;
    persistLastScenario: boolean;
    disruptionsEnabled?: boolean;
    disruptionFrequency?: DisruptionFrequency;
    disruptionSeverity?: number;
    standingOrdersEnabled?: boolean;
    standingOrderAutoPayPenalty?: boolean;
  };
  simcalc?: {
    defaultPriceSource: SimCalcPriceSource;
    includeAoDefault: boolean;
    autoSaveLastScenario: boolean;
  };
}

export interface SimCalcScenarioSave {
  id?: string;
  module?: string;
  name?: string;
  payload?: unknown;
  savedAtDay?: number;
  activeModule?: 'SIM-01' | 'SIM-02' | 'SIM-03' | 'SIM-04' | 'SIM-05' | 'SIM-06' | 'SIM-07';
  targetItemId?: ResourceId;
  productId?: ResourceId;
  quality?: number;
  qty?: number;
  buildingType?: BuildingType;
  startLevel?: number;
  targetLevel?: number;
  buildingCount?: number;
  robots?: boolean;
  phase?: EconomyPhase;
  priceSource?: SimCalcPriceSource;
  makeSet?: Record<string, boolean>;
}

export interface GovernmentOrder {
  id: string;
  agencyName: string;
  itemId: ResourceId;
  minQuality: number;
  qty: number;
  rewardPerUnit: number;
  bonusPctOverSpot: number;
  deadlineTotalHours: number;
  status: 'open' | 'fulfilled' | 'expired';
  playerCommitted?: boolean;
}

export interface BondMarketListing {
  id: string;
  issuerName: string;
  rating: CreditRating;
  principal: number;
  dailyRatePct: number;
  maturityDays: number;
  recoveryPct: number;
  createdDay: number;
}

export interface NewspaperIssue {
  id: string;
  issueNumber: number;
  day: number;
  title: string;
  summary: string;
  highlights: string[];
  phase: EconomyPhase;
}

export interface AiMessageEffect {
  trustBefore: number;
  trustAfter: number;
  trustDelta: number;
  memoryChanges: string[];
  actionsTaken: string[];
}

export interface AiMessageInsight {
  modelUsed?: string;
  thinkingLevel?: string;
  event?: string;
  timestampMs: number;
  thoughts?: string;
  bomRows?: unknown[];
  upgRows?: unknown[];
  expRows?: unknown[];
  optionsConsidered?: string[];
  reasoningSummary?: string;
  toolCalls?: Array<{ name: string; ok: boolean; summary: string }>;
}

export interface PartnerMessage {
  id: string;
  partnerId: string;
  sender: 'player' | 'partner';
  text: string;
  day: number;
  hour: number;
  channel?: 'general' | 'trade' | 'help' | 'dms';
  authorName?: string;
  effects?: AiMessageEffect;
  insight?: AiMessageInsight;
}

export interface PlayerChatMessage {
  id: string;
  channel: 'general' | 'trade' | 'help';
  authorName: string;
  text: string;
  day: number;
  hour: number;
  isPlayer: boolean;
  itemTag?: ResourceId;
}

export interface AccountingLedger {
  retailRevenue: number;
  exchangeRevenue: number;
  contractRevenue: number;
  wagesExpense: number;
  constructionLoss: number;
  marketFees: number;
  transportCosts: number;
  executiveSalaries: number;
  upkeepAndBondInterest: number;
  rdExpense: number;
  cogs: number;
  recruitingFees: number;
  trainingExpense?: number;
}

export interface NewsEntry {
  id: string;
  day: number;
  hour: number;
  tag: 'TIMES' | 'ECONOMY' | 'EVENT' | 'SEASON' | 'CORP' | 'BOARD';
  title: string;
  body: string;
}

export interface OnboardingState {
  dismissed: boolean;
  startedProduction: boolean;
  startedRetail: boolean;
  tradedSpot: boolean;
  signedContract: boolean;
}

export interface ActivityToast {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'warn' | 'bad';
  ttl: number;
}

export type TabId =
  | 'map'
  | 'warehouse'
  | 'market'
  | 'hq'
  | 'contracts'
  | 'executives'
  | 'simulator'
  | 'encyclopedia'
  | 'library'
  | 'auctions'
  | 'profile'
  | 'chat'
  | 'settings'
  | 'ai_lab'
  | 'exchange_lab';

export type HqSubTab =
  | 'overview'
  | 'accounting'
  | 'transactions'
  | 'statements'
  | 'bonds'
  | 'rd'
  | 'economy'
  | 'achievements';

export interface GameState {
  schemaVersion: number;
  screen: 'title' | 'playing';
  companyName: string;
  realm: RealmId;
  theme: ThemeMode;
  day: number;
  hour: number; // 0..23.99
  totalHours: number;
  speed: 0 | 1 | 2 | 4;
  economyPhase: EconomyPhase;
  activeSeason: SeasonId;
  activeModifiers: ActiveModifier[];
  cash: number;
  simBoosts: number;
  devMode?: boolean;
  playerLevel: number;
  playerXp: number;
  unlockedSlots: number;
  lifetimeRevenue: number;
  lifetimeProfit: number;
  dailyRevenue: number;
  dailyExpenses: number;
  accounting: AccountingLedger;
  accountingYesterday: AccountingLedger;
  plots: PlotState[];
  inventory: InventoryLot[];
  market: Record<ResourceId, MarketEntry>;
  contracts: B2BContract[];
  contractHistory: B2BContract[];
  qualityUnlocks: Record<ResourceId, number>;
  activeResearch: ActiveResearch | null;
  executives: Record<ExecutiveRole, Executive | null>;
  candidates: Executive[];
  newsFeed: NewsEntry[];
  onboarding: OnboardingState;
  selectedTab: TabId;
  selectedHqSubTab: HqSubTab;
  selectedPlot: number;
  selectedMarketItem: ResourceId;
  selectedMarketQuality: number;
  nextContractSeq: number;
  nextNewsSeq: number;
  notificationsRead: number;
  // Aspects 5–11 persistent fields
  exchangeOrders: ExchangeOrder[];
  marketSaturation: Record<ResourceId, number>;
  patents: Record<ResourceId, number>;
  achievements: AchievementsState;
  issuedBonds: IssuedBond[];
  purchasedBonds: PurchasedBond[];
  missedInterestDays: number;
  extraStaffSlots: number;
  apprentices: Executive[];
  cvHistory: CompanyValuePoint[];
  lastPartnerContractPrice: Record<string, number>; // `${partnerId}:${itemId}:${quality}` -> price
  nextOrderSeq: number;
  nextBondSeq: number;
  lastAccountingOverheadPaid: number;
  lastRealTimestampMs: number;
  lockedInventoryKeys: Record<string, boolean>;
  // v2 Wiki, Profile, History, Auctions & Social fields (all optional-safe on hydrate)
  companyBio: string;
  companyTags: string[];
  companyLogoColor: string;
  companyLogoIcon: string;
  transactions: TransactionEntry[];
  statementHistory: DailyStatementSnapshot[];
  certificates: CertificateEntry[];
  collectibles: CollectibleEntry[];
  auctions: BuildingAuction[];
  govOrders: GovernmentOrder[];
  bondMarketListings: BondMarketListing[];
  newspaperArchive: NewspaperIssue[];
  partnerMessages: PartnerMessage[];
  chatMessages: PlayerChatMessage[];
  totalRetailUnitsSold: number;
  totalContractsCompleted: number;
  totalRocketsLaunched: number;
  maxAbundanceRolled: number;
  nextTxSeq: number;
  nextAuctionSeq: number;
  nextMsgSeq: number;
  nextNewspaperSeq: number;
  // v4 Autonomous AI Rivals & Final Parity fields (all optional-safe on hydrate)
  aiCompanies?: Record<string, import('./ai/types').AiCompanyState>;
  aiSettings?: import('./ai/types').AiSettings;
  aiContracts?: import('./ai/types').AiPeerContract[];
  aiPeerMessages?: import('./ai/types').AiPeerMessage[];
  roster200Seed?: number;
  roster200Overrides?: Record<string, import('./ai/roster200').Roster200Override>;
  aiLabSave?: unknown;
  contractTemplates?: ContractTemplate[];
  pendingOfflineSummary?: OfflineSummary | null;
  execCompetingOffer?: ExecCompetingOffer | null;
  // v5 Full Database Spec fields (all optional-safe on hydrate)
  settings?: GameSettings;
  activeDisruption?: ActiveDisruptionEvent | null;
  nextDisruptionTotalHours?: number;
  standingOrders?: StandingOrder[];
  timelineSnapshots?: TimelineSnapshot[];
  lastTimelineSnapshotHours?: number;
  priceAlerts?: PriceAlertRule[];
  nextAlertSeq?: number;
  campusZoneLabels?: CampusZoneLabel[];
  repositionQueue?: RepositionQueueItem[];
  simBoostCashDay?: number;
  simBoostCashToday?: number;
  lastIceCreamDecayHours?: number;
  simcalcLastScenario?: SimCalcScenarioSave;
  simSavedScenarios?: SimCalcScenarioSave[];
  execTrainingTimestamps?: Record<string, number[]>; // timestamps in days for 6-week (42d) reimbursement
  extraAuctionSlotsUsed?: number;
  govOrderForfeitedDeposits?: number;
  retailXpAccumHours?: number;
  prodXpAccumHours?: number;
  rdXpAccumHours?: number;
  evaScore?: number;
  // v6 Audit Parity Fields (all optional-safe on hydrate)
  prodSpeedLevels?: number;
  salesSpeedLevels?: number;
  pendingSpeedChoices?: number;
  tutorialFinishedAwarded?: boolean;
  similarAuctionUnlocks?: Record<string, number>; // buildingType -> expiry totalHours
  pendingPoachOffers?: Array<{
    id: string;
    targetCompanyId: string;
    execRole: ExecutiveRole;
    execName: string;
    execSkill: number;
    execAge: number;
    currentSalary: number;
    offeredSalary: number;
    reimburseFee: number;
    createdTotalHours: number;
    expiresTotalHours: number;
  }>;
  lastRestaurantSpoilageHours?: number;
  aiRetailUnitsSoldToday?: number;
}

export interface GameHandle {
  state: {
    screen: 'title' | 'playing' | 'gameover';
    score: number;
    lives: number;
    cash: number;
    companyValue: number;
    netWorth: number;
    day: number;
    hour: number;
    speed: number;
    tab: TabId;
    economyPhase: EconomyPhase;
    activeSeason: SeasonId;
    playerLevel: number;
    player: { x: number; y: number };
  };
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  selectTab(tab: TabId): void;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}
