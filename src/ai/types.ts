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
  | 'PLAYER_DM_RECEIVED'
  | 'ECONOMY_PHASE_SHIFT'
  | 'DAILY_STRATEGIC_REVIEW'
  | 'IDLE_PLOT_CHECK';

export type AiRuntimeStatus = 'live' | 'thinking' | 'heuristic' | 'error' | 'disabled';

export type AiPlannerModel =
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.1-flash-lite'
  | 'gemini-2.5-flash';

export type AiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AiDecisionLogEntry {
  id: string;
  day: number;
  hour: number;
  timestampMs: number;
  brain: 'decision-2' | '3.5-flash-lite' | '3.1-flash-lite' | '2.5-flash' | 'heuristic';
  event: AiTriggerEvent;
  action: string;
  rationale: string;
  ok: boolean;
}

export interface AiCompanyMemory {
  currentGoal: string;
  planSteps: string[];
  playerTrust: number; // -100 to +100
  notesToSelf: string;
  lastDecisions: string[]; // rolling cap 8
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
  lastStatus?: AiRuntimeStatus;
  lastError?: string;
  lastInteractionId?: string;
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
  };
}

export interface DecisionQuestion {
  id: string;
  type: 'noul' | 'choice' | 'score';
  prompt: string;
  options?: string[];
  levels?: string[];
}

export interface DecisionAnswer {
  id: string;
  type: 'noul' | 'choice' | 'score';
  noul?: number;
  choice?: string;
  score?: number | string;
  probability?: number;
  value?: boolean | string | number;
  scores?: Record<string, number>;
}
