import type {
  Executive,
  ExecutiveRole,
  InventoryLot,
  IssuedBond,
  PlotState,
  ResourceId,
} from '../types';

export type AiTriggerEvent =
  | 'BUILDING_FINISHED'
  | 'UPGRADE_FINISHED'
  | 'PRODUCTION_FINISHED'
  | 'RETAIL_SOLD_OUT'
  | 'CONTRACT_RECEIVED'
  | 'AI_CONTRACT_RECEIVED'
  | 'PLAYER_DM_RECEIVED'
  | 'AI_DM_RECEIVED'
  | 'ECONOMY_PHASE_SHIFT'
  | 'DAILY_STRATEGIC_REVIEW'
  | 'PLAN_REVIEW_DUE'
  | 'PLAN_BLOCKED'
  | 'IDLE_PLOT_CHECK';

export type AiRuntimeStatus = 'live' | 'thinking' | 'heuristic' | 'error' | 'disabled';

export type AiPlannerModel =
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.1-flash-lite'
  | 'gemma-4-26b-a4b-it'
  | 'gemma-4-31b-it';

export type AiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AiTokenBreakdownMeta {
  sysTok: number;
  toolTok: number;
  wrapTok: number;
  snapTok: number;
  totalEstTok: number;
}

export interface QueuedProductionSlot {
  slotId: string;
  recipeId: string;
  outputId: ResourceId;
  quality: number;
  hours: number;
  targetUnits?: number;
  source: 'daily_plan' | 'dm_override';
  status?: 'active' | 'committed' | 'tentative';
  buyMissingInputs?: boolean;
  upfrontWagesPaid: number;
}

export interface AiDecisionLogEntry {
  id: string;
  day: number;
  hour: number;
  timestampMs: number;
  brain:
    | 'decision-2'
    | '3.5-flash-lite'
    | '3.1-flash-lite'
    | '2.5-flash'
    | 'gemma-4-26b'
    | 'gemma-4-31b'
    | 'heuristic';
  event: AiTriggerEvent;
  action: string;
  rationale: string;
  ok: boolean;
  meta?: AiTokenBreakdownMeta;
}

export interface AiPartnerAgreement {
  direction: 'buy' | 'sell';
  itemId: ResourceId;
  quality: number;
  targetQtyPerDay: number;
  targetPriceVsSpotPct: number;
  expiresDay?: number;
  summary: string;
}

export interface AiPartnerRelation {
  partnerId: string;
  isPlayer: boolean;
  trust: number;
  dealsCompleted: number;
  dealsDeclined: number;
  lastDealDay?: number;
  lastInteractionAtMs?: number;
  notes: string;
  activeAgreement?: AiPartnerAgreement;
}

export type AiStrategicPhase = 'expansion' | 'optimization' | 'research' | 'liquidity' | 'retail_push';

export interface AiStrategicMilestone {
  id: string;
  action: string;
  targetMetric: string;
  status: 'pending' | 'in_progress' | 'done' | 'blocked';
}

export interface AiStrategicPlan {
  currentGoal: string;
  horizonHours: number;
  createdAtMs: number;
  nextReviewAtMs: number;
  phase: AiStrategicPhase;
  milestones: AiStrategicMilestone[];
  preferredPartners: string[];
  fallbackAction: string;
  reasoningSummary?: string;
  optionsConsidered?: string[];
}

export interface AiPeerContract {
  id: string;
  fromCompanyId: string;
  toCompanyId: string;
  direction: 'buy_from_target' | 'sell_to_target';
  itemId: ResourceId;
  quality: number;
  qty: number;
  unitPrice: number;
  status: 'pending' | 'completed' | 'declined' | 'expired';
  createdDay: number;
  createdAtMs: number;
  expiresInHours: number;
}

export interface AiPeerMessage {
  id: string;
  fromCompanyId: string;
  toCompanyId: string;
  text: string;
  day: number;
  hour: number;
  timestampMs: number;
}

export interface AiCompanyMemory {
  currentGoal: string;
  planSteps: string[];
  playerTrust: number; // -100 to +100
  notesToSelf: string;
  lastDecisions: string[]; // rolling cap 8
  partnerRelations?: Record<string, AiPartnerRelation>;
  strategicPlan?: AiStrategicPlan;
}

export interface AiCompanyState {
  id: string;
  name: string;
  personality: string;
  specialty: string;
  preferredItems: ResourceId[];
  enabled: boolean;
  cash: number;
  playerLevel: number;
  plots: PlotState[];
  inventory: InventoryLot[];
  qualityUnlocks: Record<ResourceId, number>;
  itemPatents: Record<ResourceId, number>;
  executives: Record<ExecutiveRole, Executive | null>;
  bondsIssued: IssuedBond[];
  memory: AiCompanyMemory;
  decisionLog: AiDecisionLogEntry[];
  cvHistory?: { day: number; value: number }[];
  lastDecisionAtMs: number;
  cooldownUntilMs: number;
  lastBlockedPlannerAtMs?: number;
  lastStatus?: AiRuntimeStatus;
  lastError?: string;
  lastInteractionId?: string;
  lastInsight?: import('../types').AiMessageInsight;
}

export interface AiSettings {
  enabled: boolean;
  dailyBudget?: number; // deprecated — no longer enforced
  callsToday: number;
  callsDayKey: string;
  plannerModel?: AiPlannerModel;
  fallbackModel?: AiPlannerModel;
  thinkingLevel?: AiThinkingLevel;
  dmThinkingLevel?: AiThinkingLevel;
  useFastTriage?: boolean;
}

export interface AiToolResult {
  ok: boolean;
  summary?: string;
  reason?: string;
  data?: Record<string, unknown>;
}

export interface PendingAiTrigger {
  companyId: string;
  events: AiTriggerEvent[];
  priority: 'immediate' | 'high' | 'normal' | 'low';
  enqueuedAtMs: number;
  context?: {
    contractId?: string;
    dmText?: string;
    plotIndex?: number;
    offlineElapsedHours?: number;
  };
}

export interface DecisionQuestion {
  id: string;
  type: 'noul' | 'choice' | 'score';
  prompt: string;
  options?: string[];
  criteria?: Record<string, string>;
  levels?: string[];
}

export interface DecisionAnswer {
  id: string;
  type: 'noul' | 'choice' | 'score';
  noul?: number;
  choice?: string;
  score?: number | string;
  probability?: number;
  confidence?: number;
  value?: boolean | string | number;
  scores?: Record<string, number>;
}

export const DEFAULT_AI_BATCH_SIZE = 10;

export interface AiBatchPromptSections {
  header: string;
  sharedTokens: number;
  companiesTokens: number;
  totalEstTokens: number;
  rawHeader: string;
  sharedJson: string;
  companiesJson: string;
}

export interface AiBatchToolCallTrace {
  companyId: string | number;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  resultSummary: string;
}

export interface AiBatchB2BMatch {
  sellerId: string;
  buyerId: string;
  itemId: string;
  dailyQty: number;
  quality: number;
}

export type AiStrategyArchetype =
  | 'profit_maximizer'
  | 'market_trader'
  | 'balanced_operator'
  | 'vertical_integrator'
  | 'quality_specialist';

export interface AiStrategyProfile {
  archetype: AiStrategyArchetype;
  label: string;
  profitWeight: number;
  independenceWeight: number;
  description: string;
}

export interface AiSimulatedRouteTrace {
  id: string;
  label: string;
  rationale: string;
  buildings: import('./roster200').RosterBuilding[];
  itemFlows: import('./roster200').ItemFlowBalance[];
  buyingTags: string[];
  sellingTags: string[];
  buyingOffers: import('./roster200').RosterTradeOffer[];
  sellingOffers: import('./roster200').RosterTradeOffer[];
  estRevenue24h: number;
  estInputCost24h: number;
  estNetProfit24h: number;
  balanceScore: number;
  strategyScore?: number;
  profitScore?: number;
  independenceScore?: number;
  selfSufficiencyPct?: number;
  bottlenecks: string[];
  isBest: boolean;
  plannedActions?: string;
  plannedUpgrades?: string[];
}

export interface AiCompanyRouteSimTrace {
  companyId: string;
  companyName: string;
  companyThought?: string;
  strategy?: AiStrategyProfile;
  planSource?: 'ai' | 'partial' | 'fallback';
  routes: AiSimulatedRouteTrace[];
  bestRouteId: string;
  baselineRoute?: AiSimulatedRouteTrace;
  deltaVsLive?: {
    profit24hDelta: number;
    rev24hDelta: number;
    cost24hDelta: number;
    balanceScoreDelta: number;
    deficitsDelta: number;
  };
  deltaVsPass1Best?: {
    profit24hDelta: number;
    balanceScoreDelta: number;
    deficitsDelta: number;
  };
}

export interface AiBatchPassTrace {
  pass: 1 | 2 | 3;
  label: string;
  promptSections: AiBatchPromptSections;
  rawOutput: string;
  parsedSummary?: string;
  reasoningNotes?: string;
  toolCalls?: AiBatchToolCallTrace[];
  routeSimulations?: AiCompanyRouteSimTrace[];
  b2bMatches?: AiBatchB2BMatch[];
  parseWarnings?: string[];
  durationMs: number;
  modelUsed?: string;
  ok: boolean;
  error?: string;
}

export interface AiBatchRunTrace {
  id: string;
  simHour: number;
  startedAtMs: number;
  totalDurationMs: number;
  companyIds: Array<string | number>;
  companyNames: string[];
  passes: AiBatchPassTrace[];
  rpdUsed: number;
  savedRpdVsSingle: number;
}
