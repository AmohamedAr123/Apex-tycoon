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
}

export interface RetailOrder {
  itemId: ResourceId;
  quality: number;
  qtyRemaining: number;
  qtySold: number;
  unitPrice: number;
  progress: number;
}

export interface PlotState {
  index: number;
  buildingType: BuildingType | null;
  customName?: string | null;
  level: number;
  hasRobots?: boolean;
  abundance?: number | null; // 0.10..1.00 for Mine/Quarry/Oil Rig
  construction?: ConstructionJob | null;
  production: ProductionOrder | null;
  retail: RetailOrder | null;
}

export interface InventoryLot {
  itemId: ResourceId;
  quality: number; // 0..12
  qty: number;
  avgCost: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  seller?: string;
  quality?: number;
}

export interface MarketEntry {
  itemId: ResourceId;
  price: number;
  prevPrice: number;
  history: number[];
  volume24h: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

export interface PartnerCompany {
  id: string;
  name: string;
  specialty: string;
  preferredItems: ResourceId[];
  reliability: number; // 0..100
  priceBias: number;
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
}

export interface ActiveResearch {
  itemId: ResourceId;
  targetQuality: number;
  hoursTotal: number;
  hoursElapsed: number;
}

export type ExecutiveRole = 'COO' | 'CFO' | 'CMO' | 'CTO';

export interface Executive {
  id: string;
  name: string;
  role: ExecutiveRole;
  skill: number; // 1..20 (management/role skill points)
  dailySalary: number;
  hireCost: number;
  bio: string;
  xp?: number;
  daysEmployed?: number;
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
  | 'encyclopedia'
  | 'chat';

export type HqSubTab = 'overview' | 'accounting' | 'rd' | 'economy';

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
