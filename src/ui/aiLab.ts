import {
  callAiSmokeTest,
  callDecisionBrain,
  callPlannerBrain,
  fetchAiServerStatus,
  type AiServerStatus,
  type AiTestResponse,
  type PlanToolCall,
} from '../ai/clients';
import {
  captureCompanyMemorySnapshot,
  computeAiMessageEffect,
  runBatchedStrategicReview,
  UNIFIED_PLANNER_SYSTEM_PROMPT,
} from '../ai/controller';
import {
  buildDmRouterInput,
  buildDmRouterQuestions,
  type DmRouteTarget,
  GEMMA_SIMPLE_SYSTEM_PROMPT,
  parseDmRouteDecision,
  resolveRoutedDmModels,
} from '../ai/dmRouter';
import {
  buildCompactAiSnapshot,
  buildCompactAiSnapshotForGemma4,
  buildGemmaSimpleSnapshot,
  isGemma4Model,
} from '../ai/snapshot';
import {
  AI_TOOL_CATEGORIES,
  AI_TOOL_DECLARATIONS,
  executeAiTool,
  getToolsForIntent,
} from '../ai/tools';
import {
  DEFAULT_AI_BATCH_SIZE,
  type AiBatchB2BMatch,
  type AiBatchRunTrace,
  type AiCompanyRouteSimTrace,
  type AiCompanyState,
  type AiPlannerModel,
  type AiSimulatedRouteTrace,
  type AiThinkingLevel,
  type DecisionAnswer,
  type DecisionQuestion,
} from '../ai/types';
import type { RosterBuilding, RosterStageRole } from '../ai/roster200';
import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import { BUILDINGS, RESOURCES, itemSupportsQuality } from '../data/catalog';
import { getBuildingVisualTier, getSpotPrice } from '../sim/engine';
import type { AiMessageEffect, AiMessageInsight, EconomyPhase, GameState } from '../types';

export type AiLabMode = 'planner' | 'decision' | 'dm' | 'batch';
export type AiLabDmRouteMode = 'auto' | 'force_simple_gemma' | 'force_complex_flash';
export type AiLabCondition =
  | 'DAILY_STRATEGIC_REVIEW'
  | 'IDLE_PLOT_CHECK'
  | 'CONTRACT_FAIR'
  | 'CONTRACT_OVERPRICED'
  | 'ECONOMY_BOOM'
  | 'ECONOMY_RECESSION'
  | 'LOW_CASH_CRUNCH'
  | 'SURPLUS_INVENTORY'
  | 'PLAYER_DM_RECEIVED';

export interface AiLabToolExecution {
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  summary?: string;
  reason?: string;
  dryRun: boolean;
}

export interface AiLabRequestPass {
  pass: number;
  endpoint: string;
  model: string;
  inputTokens: number;
  durationMs: number;
  purpose: string;
}

export interface AiLabRoutingTrace {
  routedBy: 'gemini-decision-2' | 'manual_override';
  chosenRoute: DmRouteTarget;
  confidence: number;
  probabilities?: Record<string, number>;
  routerInput: string;
  routerQuestions: DecisionQuestion[];
  durationMs: number;
  tokens: number;
  fallbackReason?: string;
  ok: boolean;
  error?: string;
}

export interface AiLabRunRecord {
  id: string;
  timestamp: string;
  label: string;
  mode: 'planner' | 'decision' | 'dm' | 'smoke';
  condition: string;
  partnerId: string;
  partnerName: string;
  modelRequested: string;
  modelUsed?: string;
  fallbackTriggered?: boolean;
  thinkingLevel?: string;
  dryRun: boolean;
  durationMs: number;
  ok: boolean;
  error?: string;
  requestsSent: number;
  requestBreakdown: AiLabRequestPass[];
  routing?: AiLabRoutingTrace;
  promptSent: {
    endpoint: string;
    method: 'POST';
    payload: Record<string, unknown>;
  };
  reply: {
    interactionId?: string;
    text?: string;
    thoughts?: string;
    toolCalls?: PlanToolCall[];
    decisionAnswers?: DecisionAnswer[];
    rawJson: string;
  };
  result: {
    summary: string;
    toolExecutions?: AiLabToolExecution[];
    decisionOutcome?: string;
    effects?: AiMessageEffect;
  };
  tokens?: {
    system: number;
    input: number;
    tools: number;
    total: number;
    wrap?: number;
    snapshot?: number;
    followupInput?: number;
  };
  libraryLookup?: {
    requested: string[];
    returnedIds: string[];
    notFound: string[];
  };
}

export function estimateTokens(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (!str) return 0;
  return Math.ceil(str.length / 4);
}

export interface AiLabDmEntry {
  from: 'player' | 'ai';
  partnerId: string;
  partnerName: string;
  text: string;
  ok: boolean;
  timestamp: string;
  thoughts?: string;
  requestsSent?: number;
  tokens?: number;
  routeLabel?: string;
  effects?: AiMessageEffect;
}

export interface PersistedAiLabState {
  version: 1;
  mode: AiLabMode;
  dmRouteMode?: AiLabDmRouteMode;
  condition: AiLabCondition;
  partnerId: string;
  plannerModel: AiPlannerModel;
  fallbackModel: AiPlannerModel;
  thinkingLevel: AiThinkingLevel;
  preferFallback: boolean;
  includeTools: boolean;
  dryRun: boolean;
  economyOverride: 'live' | EconomyPhase;
  cashOverride: string;
  promptViewMode: 'divided' | 'raw';
  selectedRunId: string | null;
  selectedBatchTraceId?: string | null;
  dmTranscript: AiLabDmEntry[];
  runs: AiLabRunRecord[];
  batchTraces?: AiBatchRunTrace[];
}

export function serializeAiLabState(lab: AiLabState): PersistedAiLabState {
  const MAX_SAVED_RUNS = 20;
  const MAX_RAW_JSON_RUNS = 5;
  const trimmedRuns: AiLabRunRecord[] = lab.runs.slice(0, MAX_SAVED_RUNS).map((r, idx) => {
    const keepFull = idx < MAX_RAW_JSON_RUNS;
    const payload = { ...r.promptSent.payload };
    if (!keepFull && 'tools' in payload) {
      delete payload.tools;
    }
    return {
      ...r,
      promptSent: {
        ...r.promptSent,
        payload,
      },
      reply: {
        ...r.reply,
        rawJson: keepFull ? r.reply.rawJson : '(trimmed in save to conserve storage)',
      },
    };
  });
  const trimmedBatches: AiBatchRunTrace[] = (lab.batchTraces ?? []).slice(0, 10).map((bt, idx) => ({
    ...bt,
    passes: bt.passes.map((p) => ({
      ...p,
      promptSections:
        idx < 3
          ? p.promptSections
          : {
              ...p.promptSections,
              sharedJson: '(trimmed in older saved run)',
              companiesJson: p.promptSections.companiesJson.slice(0, 800),
            },
    })),
  }));
  return {
    version: 1,
    mode: lab.mode,
    dmRouteMode: lab.dmRouteMode,
    condition: lab.condition,
    partnerId: lab.partnerId,
    plannerModel: lab.plannerModel,
    fallbackModel: lab.fallbackModel,
    thinkingLevel: lab.thinkingLevel,
    preferFallback: lab.preferFallback,
    includeTools: lab.includeTools,
    dryRun: lab.dryRun,
    economyOverride: lab.economyOverride,
    cashOverride: lab.cashOverride,
    promptViewMode: lab.promptViewMode,
    selectedRunId: lab.selectedRunId,
    selectedBatchTraceId: lab.selectedBatchTraceId,
    dmTranscript: lab.dmTranscript.slice(-60),
    runs: trimmedRuns,
    batchTraces: trimmedBatches,
  };
}

export function hydrateAiLabState(lab: AiLabState, saved: unknown): void {
  if (!saved || typeof saved !== 'object') return;
  const p = saved as Partial<PersistedAiLabState>;
  if (p.mode === 'planner' || p.mode === 'decision' || p.mode === 'dm' || p.mode === 'batch') {
    lab.mode = p.mode;
  }
  if (p.dmRouteMode === 'auto' || p.dmRouteMode === 'force_simple_gemma' || p.dmRouteMode === 'force_complex_flash') {
    lab.dmRouteMode = p.dmRouteMode;
  }
  if (typeof p.condition === 'string' && p.condition in CONDITION_LABELS) {
    lab.condition = p.condition as AiLabCondition;
  }
  if (typeof p.partnerId === 'string' && p.partnerId) lab.partnerId = p.partnerId;
  if (
    p.plannerModel === 'gemini-3.5-flash-lite' ||
    p.plannerModel === 'gemini-3.1-flash-lite' ||
    p.plannerModel === 'gemma-4-26b-a4b-it' ||
    p.plannerModel === 'gemma-4-31b-it'
  ) {
    lab.plannerModel = p.plannerModel;
  }
  if (
    p.fallbackModel === 'gemini-3.5-flash-lite' ||
    p.fallbackModel === 'gemini-3.1-flash-lite' ||
    p.fallbackModel === 'gemma-4-26b-a4b-it' ||
    p.fallbackModel === 'gemma-4-31b-it'
  ) {
    lab.fallbackModel = p.fallbackModel;
  }
  if (
    p.thinkingLevel === 'minimal' ||
    p.thinkingLevel === 'low' ||
    p.thinkingLevel === 'medium' ||
    p.thinkingLevel === 'high'
  ) {
    lab.thinkingLevel = p.thinkingLevel;
  }
  if (typeof p.preferFallback === 'boolean') lab.preferFallback = p.preferFallback;
  if (typeof p.includeTools === 'boolean') lab.includeTools = p.includeTools;
  if (typeof p.dryRun === 'boolean') lab.dryRun = p.dryRun;
  if (
    p.economyOverride === 'live' ||
    p.economyOverride === 'recession' ||
    p.economyOverride === 'normal' ||
    p.economyOverride === 'boom'
  ) {
    lab.economyOverride = p.economyOverride;
  }
  if (typeof p.cashOverride === 'string') lab.cashOverride = p.cashOverride;
  if (p.promptViewMode === 'divided' || p.promptViewMode === 'raw') lab.promptViewMode = p.promptViewMode;
  if (Array.isArray(p.dmTranscript)) lab.dmTranscript = p.dmTranscript.slice(-60);
  if (Array.isArray(p.runs)) lab.runs = p.runs.slice(0, 20);
  lab.batchTraces = Array.isArray(p.batchTraces) ? p.batchTraces.slice(0, 10) : [];
  lab.selectedRunId =
    typeof p.selectedRunId === 'string' && lab.runs.some((r) => r.id === p.selectedRunId)
      ? p.selectedRunId
      : lab.runs[0]?.id ?? null;
  lab.selectedBatchTraceId =
    typeof p.selectedBatchTraceId === 'string' && lab.batchTraces.some((b) => b.id === p.selectedBatchTraceId)
      ? p.selectedBatchTraceId
      : lab.batchTraces[0]?.id ?? null;
  lab.promptDirty = false;
  if (lab.runs.length > 0 || lab.dmTranscript.length > 0 || lab.batchTraces.length > 0) {
    lab.statusMessage = `Loaded ${lab.runs.length} run(s), ${lab.batchTraces.length} batch trace(s) & ${lab.dmTranscript.length} DM(s).`;
  }
}

function renderMessageEffectsHtml(effects?: AiMessageEffect): string {
  if (!effects) return '';
  const trustCls = effects.trustDelta > 0 ? 'good' : effects.trustDelta < 0 ? 'bad' : '';
  const trustText =
    effects.trustDelta === 0
      ? `Trust: ${effects.trustAfter} (unchanged)`
      : `Trust: ${effects.trustBefore} → ${effects.trustAfter} (${effects.trustDelta > 0 ? '+' : ''}${effects.trustDelta})`;
  const chips: string[] = [
    `<span class="tag ${trustCls}" style="font-size:10.5px;padding:1px 6px;">${esc(trustText)}</span>`,
  ];
  for (const mc of effects.memoryChanges.slice(0, 4)) {
    chips.push(`<span class="tag info" style="font-size:10.5px;padding:1px 6px;">Memory: ${esc(mc)}</span>`);
  }
  for (const act of effects.actionsTaken.slice(0, 3)) {
    chips.push(`<span class="tag warn" style="font-size:10.5px;padding:1px 6px;">Action: ${esc(act.slice(0, 68))}</span>`);
  }
  const hasAnyChange =
    effects.trustDelta !== 0 || effects.memoryChanges.length > 0 || effects.actionsTaken.length > 0;
  return `
    <div style="margin-top:6px;padding-top:5px;border-top:1px dashed var(--border);display:flex;flex-wrap:wrap;gap:4px;align-items:center;">
      <span class="tiny muted" style="font-weight:700;">Effect:</span>
      ${chips.join('')}
      ${!hasAnyChange ? `<span class="tiny muted">No memory or action changes</span>` : ''}
    </div>
  `;
}

export interface AiLabState {
  status: AiServerStatus | null;
  lastSmokeTest: AiTestResponse | null;
  mode: AiLabMode;
  dmRouteMode: AiLabDmRouteMode;
  condition: AiLabCondition;
  partnerId: string;
  plannerModel: AiPlannerModel;
  fallbackModel: AiPlannerModel;
  thinkingLevel: AiThinkingLevel;
  preferFallback: boolean;
  includeTools: boolean;
  dryRun: boolean;
  dmMessage: string;
  dmTranscript: AiLabDmEntry[];
  economyOverride: 'live' | EconomyPhase;
  cashOverride: string;
  customSystemPrompt: string;
  customUserPrompt: string;
  promptDirty: boolean;
  promptViewMode: 'divided' | 'raw';
  running: boolean;
  statusMessage: string;
  selectedRunId: string | null;
  selectedBatchTraceId: string | null;
  runs: AiLabRunRecord[];
  batchTraces: AiBatchRunTrace[];
  showAllToolsTable: boolean;
  showToolsJson: boolean;
  showRawJson: boolean;
}

export function createAiLabState(): AiLabState {
  return {
    status: null,
    lastSmokeTest: null,
    mode: 'planner',
    dmRouteMode: 'auto',
    condition: 'DAILY_STRATEGIC_REVIEW',
    partnerId: 'verdant',
    plannerModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-3.1-flash-lite',
    thinkingLevel: 'high',
    preferFallback: false,
    includeTools: true,
    dryRun: true,
    dmMessage: 'Can we negotiate a bulk supply contract for apples Q0 below spot price?',
    dmTranscript: [],
    economyOverride: 'live',
    cashOverride: '',
    customSystemPrompt: '',
    customUserPrompt: '',
    promptDirty: false,
    promptViewMode: 'divided',
    running: false,
    statusMessage: 'Ready to run AI experiments.',
    selectedRunId: null,
    selectedBatchTraceId: null,
    runs: [],
    batchTraces: [],
    showAllToolsTable: false,
    showToolsJson: false,
    showRawJson: false,
  };
}

const CONDITION_LABELS: Record<AiLabCondition, string> = {
  DAILY_STRATEGIC_REVIEW: 'Daily Strategic Review',
  IDLE_PLOT_CHECK: 'Idle Plot Check',
  CONTRACT_FAIR: 'Pending Contract (Fair Offer)',
  CONTRACT_OVERPRICED: 'Pending Contract (Bad Offer)',
  ECONOMY_BOOM: 'Economy Shift → Boom',
  ECONOMY_RECESSION: 'Economy Shift → Recession',
  LOW_CASH_CRUNCH: 'Low Cash Crunch ($450)',
  SURPLUS_INVENTORY: 'Surplus Inventory Dump',
  PLAYER_DM_RECEIVED: 'Player DM Negotiation',
};

const DEFAULT_DECISION_QUESTIONS: DecisionQuestion[] = [
  {
    id: 'next_action',
    type: 'choice',
    prompt: 'Pick the single best operational action for this company right now.',
    options: ['start_production', 'market_sell', 'upgrade_building', 'hold', 'escalate'],
  },
  {
    id: 'should_accept_contract',
    type: 'noul',
    prompt: 'If there is a pending contract in evaluatedContracts, should the company accept it?',
  },
  {
    id: 'urgency',
    type: 'score',
    prompt: 'How urgently does this company need strategic replanning?',
    levels: ['low', 'medium', 'high'],
  },
];

function esc(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SNAPSHOT_SECTION_LABELS: Record<string, string> = {
  cash: 'Cash Balance ($)',
  cv: 'Company Value ($)',
  bv: 'Building Value ($)',
  debt: 'Active Bond Debt ($)',
  ao: 'Effective Admin Overhead (%)',
  maxQ: 'Max Queue Hours Allowed',
  phase: 'Economy Phase, Speed Mult & Fri 15:00 UTC Countdown',
  phaseMult: 'Economy Phase Speed Multiplier',
  ev: 'Active Market Disruption Events',
  standingOrders: 'Active Standing B2B Orders Summary',
  inv: 'Inventory Tuples ["id,q,qty,avg", ...]',
  bom: '24h Supply-Chain BOM & Make-vs-Buy ["item,stock,need24,out24,makeC,buyC,route,hrsMake", ...]',
  upg: 'Building Upgrade & Robot ROI ["i,bldg,lv,nextLv,costUsd,hrs,gainProfHr,paybackH,idle,afford,robCost,robPaybackH", ...]',
  emptyPlots: 'Empty Plot Indices Available for New Buildings',
  exp: 'New-Plot Expansion ROI ["bldg,costUsd,hrs,rem24h,profHrLv1,paybackH,afford", ...]',
  plots: 'Plot Tuples + Queued Slots (qSlots)',
  qk: 'Deduplicated Idle Run Quotes (h2/h4/h6)',
  fc: 'Active Forecast Tuples ["i,item,q,qty,hrsLeft,estProfit", ...]',
  fcSum: 'Active 8h Forecast Summary (Revenue, Profit, Finishing Outputs)',
  ctr: 'Incoming Contract Tuples ["id,dir,item,q,qty,price,exchNet,verdict", ...]',
  ctrOut: 'Outgoing Pending Contracts',
  dms: 'Recent Player DMs',
  mem: 'Earlier DM Memory Summary',
  qPlan: 'Active 24h Daily Queue Summary',
  lib: 'Unowned Building IDs (On-Demand Lookup)',
  cat: 'Owned Building Catalog (Tuples)',
  px: 'Relevant Spot Prices (Rounded)',
  mod: 'Active Item Speed Modifiers',
  opp: 'Top Market Opportunities',
  peers: 'Ecosystem Peers',
  peerDms: 'Recent Peer DMs',
  strat: 'Active Strategic Plan & Unlocks',
  global: 'Global Economy & Season (Legacy)',
  company: 'Company Identity, Cash, Debt & Memory (Legacy)',
  planningSummary: 'Planning Summary (Legacy)',
  activeForecast8h: 'Active 8h Forecast (Legacy)',
  buildingCatalog: 'Owned Building Catalog (Legacy)',
  idleRunQuotes: 'Idle Run Quotes (Legacy)',
  buildingLibraryAvailable: 'Building Library Index (Legacy)',
  inventory: 'Current Inventory Stock (Legacy)',
  prices: 'Spot Prices (Legacy)',
  marketOpportunities: 'Market Opportunities (Legacy)',
  evaluatedContracts: 'Evaluated Incoming Contracts (Legacy)',
  outgoingContracts: 'Outgoing Contracts (Legacy)',
  ecosystemPeers: 'Ecosystem Peers (Legacy)',
  recentDms: 'Recent Player DMs (Legacy)',
  olderDmMemory: 'Earlier DM Memory (Legacy)',
  recentPeerDms: 'Recent Peer DMs (Legacy)',
  strategicContext: 'Active Strategic Plan (Legacy)',
};

export function renderBomTableHtml(bomRows?: unknown[]): string {
  if (!Array.isArray(bomRows) || bomRows.length <= 1) return '';
  const dataRows = bomRows.slice(1).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 8);
  if (dataRows.length === 0) return '';
  const trs = dataRows
    .map((r) => {
      const item = String(r[0] ?? '');
      const stock = Number(r[1] ?? 0);
      const need24 = Number(r[2] ?? 0);
      const out24 = Number(r[3] ?? 0);
      const makeC = r[4] === null || r[4] === undefined ? null : Number(r[4]);
      const buyC = Number(r[5] ?? 0);
      const route = String(r[6] ?? 'OK');
      const hrsMake = Number(r[7] ?? 0);
      const deficit = Math.max(0, need24 - stock);
      const deficitCost = deficit * buyC;
      const routeCls =
        route === 'MAKE' ? 'info' : route === 'BUY' ? 'warn' : route === 'SPLIT' ? 'bad' : 'good';
      return `<tr>
        <td><strong>${esc(RESOURCES[item]?.name ?? item)}</strong> <span class="tiny muted mono">${esc(item)}</span></td>
        <td class="mono" style="text-align:right;">${stock.toLocaleString()}</td>
        <td class="mono" style="text-align:right;">${need24.toLocaleString()}</td>
        <td class="mono" style="text-align:right;">${deficit > 0 ? `<strong style="color:var(--soft-danger-text);">${deficit.toLocaleString()}</strong>` : '0'}</td>
        <td class="mono" style="text-align:right;">${out24.toLocaleString()}</td>
        <td class="mono" style="text-align:right;">${makeC !== null ? `$${makeC.toFixed(2)}` : '—'}</td>
        <td class="mono" style="text-align:right;">$${buyC.toFixed(2)}</td>
        <td class="mono" style="text-align:right;">${deficit > 0 ? `$${Math.round(deficitCost).toLocaleString()}` : '$0'}</td>
        <td style="text-align:center;"><span class="tag ${routeCls}" style="font-size:10.5px;padding:1px 6px;">${esc(route)}</span></td>
        <td class="mono" style="text-align:right;">${hrsMake > 0 ? `${hrsMake.toFixed(1)}h` : '—'}</td>
      </tr>`;
    })
    .join('');
  return `<div class="table-wrap" style="overflow-x:auto;">
    <table class="wiki-table" style="font-size:11.5px;">
      <thead>
        <tr>
          <th>Input / Item</th>
          <th style="text-align:right;">Stock</th>
          <th style="text-align:right;">Need 24h</th>
          <th style="text-align:right;">Deficit</th>
          <th style="text-align:right;">Out 24h</th>
          <th style="text-align:right;">Make $/u</th>
          <th style="text-align:right;">Buy $/u</th>
          <th style="text-align:right;">Buy Deficit $</th>
          <th style="text-align:center;">Route</th>
          <th style="text-align:right;">Make Hrs</th>
        </tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>
  </div>`;
}

export function renderUpgradeRoiTableHtml(upgRows?: unknown[]): string {
  if (!Array.isArray(upgRows) || upgRows.length <= 1) return '';
  const dataRows = upgRows.slice(1).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 12);
  if (dataRows.length === 0) return '';
  const trs = dataRows
    .map((r) => {
      const pi = Number(r[0] ?? 0);
      const bldg = String(r[1] ?? '');
      const lv = Number(r[2] ?? 1);
      const nextLv = Number(r[3] ?? lv + 1);
      const costUsd = Number(r[4] ?? 0);
      const hrs = Number(r[5] ?? 0);
      const gainHr = Number(r[6] ?? 0);
      const paybackH = Number(r[7] ?? 0);
      const idle = Number(r[8]) === 1;
      const afford = Number(r[9]) === 1;
      const robCost = Number(r[10] ?? 0);
      const robPaybackH = Number(r[11] ?? 0);
      const statusTag = !idle
        ? `<span class="tag" style="font-size:10px;padding:1px 6px;">Busy</span>`
        : afford
        ? `<span class="tag good" style="font-size:10px;padding:1px 6px;">Ready</span>`
        : `<span class="tag warn" style="font-size:10px;padding:1px 6px;">Need Cash</span>`;
      const paybackCls = paybackH > 0 && paybackH <= 72 ? 'color:var(--soft-success-text);font-weight:700;' : paybackH > 0 && paybackH <= 180 ? 'font-weight:600;' : 'color:var(--text-2);';
      return `<tr>
        <td><strong>P${pi} ${esc(BUILDINGS[bldg]?.shortName ?? bldg)}</strong> <span class="tiny muted">Lv.${lv}→${nextLv}</span></td>
        <td class="mono" style="text-align:right;">$${Math.round(costUsd).toLocaleString()}</td>
        <td class="mono" style="text-align:right;">${hrs.toFixed(1)}h</td>
        <td class="mono" style="text-align:right;">${gainHr > 0 ? `+$${gainHr.toFixed(2)}/h` : '—'}</td>
        <td class="mono" style="text-align:right;${paybackCls}">${paybackH > 0 ? `${paybackH.toFixed(0)}h` : '—'}</td>
        <td class="mono" style="text-align:right;">${robCost > 0 ? `$${Math.round(robCost).toLocaleString()}${robPaybackH > 0 ? ` (${robPaybackH.toFixed(0)}h)` : ''}` : '—'}</td>
        <td style="text-align:center;">${statusTag}</td>
      </tr>`;
    })
    .join('');
  return `<div class="table-wrap" style="overflow-x:auto;">
    <table class="wiki-table" style="font-size:11.5px;">
      <thead>
        <tr>
          <th>Plot / Upgrade</th>
          <th style="text-align:right;">Cost $</th>
          <th style="text-align:right;">Time</th>
          <th style="text-align:right;">+Profit/h</th>
          <th style="text-align:right;">Payback</th>
          <th style="text-align:right;">Robots (Payback)</th>
          <th style="text-align:center;">Status</th>
        </tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>
  </div>`;
}

export function renderExpansionRoiTableHtml(expRows?: unknown[]): string {
  if (!Array.isArray(expRows) || expRows.length <= 1) return '';
  const dataRows = expRows.slice(1).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 7);
  if (dataRows.length === 0) return '';
  const trs = dataRows
    .map((r) => {
      const bldg = String(r[0] ?? '');
      const costUsd = Number(r[1] ?? 0);
      const hrs = Number(r[2] ?? 0);
      const rem24 = Number(r[3] ?? Math.max(0, 24 - hrs));
      const profHr = Number(r[4] ?? 0);
      const paybackH = Number(r[5] ?? 0);
      const afford = Number(r[6]) === 1;
      const statusTag = afford
        ? `<span class="tag good" style="font-size:10px;padding:1px 6px;">Ready</span>`
        : `<span class="tag warn" style="font-size:10px;padding:1px 6px;">Need Cash</span>`;
      const paybackCls = paybackH > 0 && paybackH <= 72 ? 'color:var(--soft-success-text);font-weight:700;' : paybackH > 0 && paybackH <= 180 ? 'font-weight:600;' : 'color:var(--text-2);';
      return `<tr>
        <td><strong>${esc(BUILDINGS[bldg]?.name ?? bldg)}</strong> <span class="tiny muted mono">${esc(bldg)}</span></td>
        <td class="mono" style="text-align:right;">$${Math.round(costUsd).toLocaleString()}</td>
        <td class="mono" style="text-align:right;">${hrs.toFixed(1)}h</td>
        <td class="mono" style="text-align:right;">${rem24.toFixed(1)}h</td>
        <td class="mono" style="text-align:right;">${profHr > 0 ? `+$${profHr.toFixed(2)}/h` : '—'}</td>
        <td class="mono" style="text-align:right;${paybackCls}">${paybackH > 0 ? `${paybackH.toFixed(0)}h` : '—'}</td>
        <td style="text-align:center;">${statusTag}</td>
      </tr>`;
    })
    .join('');
  return `<div class="table-wrap" style="overflow-x:auto;">
    <table class="wiki-table" style="font-size:11.5px;">
      <thead>
        <tr>
          <th>New Building (Lv.1)</th>
          <th style="text-align:right;">Build Cost</th>
          <th style="text-align:right;">Build Time</th>
          <th style="text-align:right;">Post-Build Left</th>
          <th style="text-align:right;">Est +Profit/h</th>
          <th style="text-align:right;">Payback</th>
          <th style="text-align:center;">Status</th>
        </tr>
      </thead>
      <tbody>${trs}</tbody>
    </table>
  </div>`;
}

export function renderAiLoadingCardHtml(
  title: string,
  subtitle: string,
  stages: string[] = ['Auditing 24h BOM', 'Evaluating Upgrades & Robots', 'Comparing A / B / C Routes', 'Building 1–4h Queue']
): string {
  return `<div class="ai-loading-card" role="status" aria-live="polite">
    <div class="ai-loading-top">
      <div class="ai-orb" aria-hidden="true">
        <div class="ai-orb-ring-outer"></div>
        <div class="ai-orb-ring-inner"></div>
        <div class="ai-orb-core"></div>
      </div>
      <div style="min-width:0;flex:1;">
        <div class="ai-loading-title">
          <span>${esc(title)}</span>
          <span class="ai-dots" aria-hidden="true"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span></span>
        </div>
        <div class="ai-loading-sub">${esc(subtitle)}</div>
      </div>
    </div>
    <div class="ai-shimmer-track" aria-hidden="true"><div class="ai-shimmer-bar"></div></div>
    <div class="ai-stage-pills">
      ${stages.map((st) => `<span class="ai-stage-pill">${esc(st)}</span>`).join('')}
    </div>
  </div>`;
}

export function renderAiInsightHtml(
  insight?: AiMessageInsight,
  heading = 'Latest Deep Thoughts & Supply-Chain Calculations',
  defaultOpen = true
): string {
  if (!insight) return '';
  const metaParts: string[] = [];
  if (insight.modelUsed) metaParts.push(insight.modelUsed);
  if (insight.thinkingLevel) metaParts.push(`thinking:${insight.thinkingLevel}`);
  if (insight.event) metaParts.push(insight.event);
  if (insight.timestampMs) metaParts.push(new Date(insight.timestampMs).toLocaleTimeString());
  const bomHtml = renderBomTableHtml(insight.bomRows);
  const upgHtml = renderUpgradeRoiTableHtml(insight.upgRows);
  const expHtml = renderExpansionRoiTableHtml(insight.expRows);
  const optsHtml =
    insight.optionsConsidered && insight.optionsConsidered.length > 0
      ? `<div style="padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:var(--soft-info-bg);font-size:12px;">
          <div style="font-weight:700;margin-bottom:4px;">Routes Compared (A / B / C / D)</div>
          <ul style="margin:0 0 0 18px;padding:0;display:flex;flex-direction:column;gap:3px;">
            ${insight.optionsConsidered.map((o) => `<li>${esc(o)}</li>`).join('')}
          </ul>
          ${insight.reasoningSummary ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border);"><strong>Winner Rationale &amp; Math:</strong> ${esc(insight.reasoningSummary)}</div>` : ''}
        </div>`
      : insight.reasoningSummary
      ? `<div style="padding:8px 10px;border:1px solid var(--border);border-radius:6px;background:var(--soft-info-bg);font-size:12px;"><strong>Winner Rationale &amp; Math:</strong> ${esc(insight.reasoningSummary)}</div>`
      : '';
  const thoughtsHtml = insight.thoughts
    ? `<div style="padding:10px 12px;background:var(--soft-warning-bg, #fff8e6);border:1px solid var(--warning-border, #e0a800);border-radius:6px;">
        <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:5px;color:var(--text-1);">Deep Thoughts &amp; Step-by-Step Calculations</div>
        <pre style="margin:0;font-family:inherit;font-size:12.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;color:var(--text-0);">${esc(insight.thoughts)}</pre>
      </div>`
    : `<div class="tiny muted" style="padding:6px 10px;border:1px dashed var(--border);border-radius:4px;">No separate thought summary text was returned by the model for this call — see Routes Compared &amp; BOM Calculations below.</div>`;
  const toolsHtml =
    insight.toolCalls && insight.toolCalls.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:3px;">
          <div class="tiny muted" style="font-weight:700;text-transform:uppercase;">Tool Calls Executed (${insight.toolCalls.length})</div>
          ${insight.toolCalls
            .map(
              (tc) => `<div style="font-size:11.5px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;background:var(--well-bg);display:flex;gap:6px;align-items:baseline;">
                <span class="tag ${tc.ok ? 'good' : 'bad'}" style="font-size:10px;padding:0 5px;">${tc.ok ? 'OK' : 'ERR'}</span>
                <strong class="mono">${esc(tc.name)}</strong>
                <span style="word-break:break-word;">${esc(tc.summary)}</span>
              </div>`
            )
            .join('')}
        </div>`
      : '';

  return `<details ${defaultOpen ? 'open' : ''} class="panel" style="margin:0;overflow:hidden;">
    <summary class="panel-header" style="cursor:pointer;flex-wrap:wrap;gap:6px;list-style:none;">
      <div class="panel-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">${esc(heading)}</div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
        ${metaParts.map((p) => `<span class="tag" style="font-size:10.5px;">${esc(p)}</span>`).join('')}
      </div>
    </summary>
    <div style="padding:10px 14px;display:flex;flex-direction:column;gap:10px;">
      ${thoughtsHtml}
      ${bomHtml ? `<div><div class="tiny muted" style="font-weight:700;text-transform:uppercase;margin-bottom:4px;">24h Supply-Chain BOM &amp; Make-vs-Buy Math</div>${bomHtml}</div>` : ''}
      ${upgHtml ? `<div><div class="tiny muted" style="font-weight:700;text-transform:uppercase;margin-bottom:4px;">Building Upgrade &amp; Robot ROI Analysis</div>${upgHtml}</div>` : ''}
      ${expHtml ? `<div><div class="tiny muted" style="font-weight:700;text-transform:uppercase;margin-bottom:4px;">New-Plot Expansion ROI Analysis</div>${expHtml}</div>` : ''}
      ${optsHtml}
      ${toolsHtml}
    </div>
  </details>`;
}

export function renderDailyQueueTimelineHtml(company: AiCompanyState | null): string {
  if (!company) return '';
  const prodPlots = company.plots.filter(
    (p) => p.buildingType && ((BUILDINGS[p.buildingType]?.recipes.length ?? 0) > 0 || Boolean(p.construction))
  );
  if (prodPlots.length === 0) return '';
  const rows = prodPlots
    .map((p) => {
      const def = BUILDINGS[p.buildingType!];
      const blocks: Array<{ label: string; hrs: number; color: string; title: string; style?: string }> = [];
      if (p.construction) {
        const remC = Math.max(0.1, p.construction.hoursTotal - p.construction.hoursElapsed);
        const isUpg = p.construction.kind === 'upgrading';
        const cLabel = isUpg ? `UPG Lv.${p.construction.targetLevel} (${remC.toFixed(1)}h)` : `BUILD Lv.${p.construction.targetLevel} (${remC.toFixed(1)}h)`;
        blocks.push({
          label: cLabel,
          hrs: remC,
          color: '#7c3aed',
          style: 'background:repeating-linear-gradient(-45deg,#7c3aed,#7c3aed 6px,#6d28d9 6px,#6d28d9 12px);',
          title: `${isUpg ? 'Upgrading' : 'Constructing'} to Lv.${p.construction.targetLevel} — ${remC.toFixed(1)}h remaining (cost $${Math.round(p.construction.costUsd).toLocaleString()}). Queued blocks start right after!`,
        });
      }
      if (p.production) {
        const rem = Math.max(0.1, (p.production.batchesTotal - p.production.batchesDone) * p.production.hoursPerBatch - p.production.hoursElapsed);
        const isOv = p.production.source === 'dm_override';
        blocks.push({
          label: `${p.production.outputId} Q${p.production.quality} (${rem.toFixed(1)}h)`,
          hrs: rem,
          color: isOv ? '#d97706' : '#16a34a',
          title: `${isOv ? 'DM Override · ' : ''}Running: ${p.production.outputId} Q${p.production.quality} (${rem.toFixed(1)}h left)`,
        });
      }
      for (const q of p.productionQueue ?? []) {
        const hrs = Math.max(0.1, q.batchesTotal * q.hoursPerBatch);
        const isOv = q.source === 'dm_override';
        const isTent = q.status === 'tentative';
        const color = isOv ? '#d97706' : isTent ? '#64748b' : '#2563eb';
        const tag = isOv ? 'DM Override' : isTent ? (p.construction ? 'Post-Build Tentative' : 'Tentative') : 'Committed';
        blocks.push({
          label: `${q.outputId} ${hrs.toFixed(0)}h`,
          hrs,
          color,
          title: `${tag}: ${q.outputId} Q${q.quality} (${hrs.toFixed(1)}h, Lv.${q.batchLevel ?? p.level}, upfront $${Math.round(q.upfrontWagesPaid ?? 0)})`,
        });
      }
      const totalHrs = blocks.reduce((a, b) => a + b.hrs, 0);
      const barHtml =
        blocks.length > 0
          ? blocks
              .map((b) => {
                const pct = Math.max(4, Math.min(100, (b.hrs / 24) * 100));
                return `<div title="${esc(b.title)}" style="width:${pct.toFixed(1)}%;${b.style ?? `background:${b.color};`}color:#fff;font-size:10px;font-weight:700;padding:3px 5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-right:1px solid rgba(255,255,255,0.28);box-sizing:border-box;">${esc(b.label)}</div>`;
              })
              .join('')
          : `<div style="padding:3px 8px;font-size:11px;color:var(--text-2);">Idle — no blocks queued</div>`;
      return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;">
        <div style="width:142px;flex-shrink:0;font-size:12px;">
          <strong>P${p.index} ${esc(def?.name ?? p.buildingType ?? '')}</strong>
          <span class="muted mono" style="font-size:10.5px;"> Lv${p.level} · ${totalHrs.toFixed(1)}/24h</span>
        </div>
        <div style="flex:1;display:flex;align-items:stretch;min-height:22px;background:var(--well-bg);border:1px solid var(--border);border-radius:4px;overflow:hidden;">${barHtml}</div>
      </div>`;
    })
    .join('');

  const avgQueued =
    prodPlots.reduce((sum, p) => {
      const remC = p.construction ? Math.max(0, p.construction.hoursTotal - p.construction.hoursElapsed) : 0;
      const rem = p.production
        ? Math.max(0, (p.production.batchesTotal - p.production.batchesDone) * p.production.hoursPerBatch - p.production.hoursElapsed)
        : 0;
      const qHrs = (p.productionQueue ?? []).reduce((a, q) => a + q.batchesTotal * q.hoursPerBatch, 0);
      return sum + remC + rem + qHrs;
    }, 0) / prodPlots.length;
  const fullBadge =
    avgQueued >= 22
      ? `<span class="tag" style="background:#dcfce7;color:#166534;font-weight:700;">Avg ${avgQueued.toFixed(1)}/24h</span>`
      : `<span class="tag" style="background:#fef3c7;color:#92400e;font-weight:700;">Avg ${avgQueued.toFixed(1)}/24h</span>`;

  return `<div class="panel">
    <div class="panel-header" style="flex-wrap:wrap;gap:6px;">
      <div class="panel-title" style="display:flex;align-items:center;gap:8px;">24h Daily Queue Timeline — ${esc(company.name)} ${fullBadge} <span class="tiny muted">(max 4h/block)</span></div>
      <div style="display:flex;gap:10px;font-size:11px;align-items:center;flex-wrap:wrap;">
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#7c3aed;border-radius:2px;display:inline-block;"></span>Build / Upgrade</span>
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#16a34a;border-radius:2px;display:inline-block;"></span>Running</span>
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#2563eb;border-radius:2px;display:inline-block;"></span>Committed</span>
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#64748b;border-radius:2px;display:inline-block;"></span>Tentative</span>
        <span style="display:flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#d97706;border-radius:2px;display:inline-block;"></span>DM Override</span>
      </div>
    </div>
    <div style="padding:10px 14px;display:flex;flex-direction:column;gap:4px;">${rows}</div>
  </div>`;
}

function renderAllToolsTableHtml(): string {
  const byCategory = new Map<string, Array<(typeof AI_TOOL_DECLARATIONS)[number]>>();
  for (const decl of AI_TOOL_DECLARATIONS) {
    const cat = AI_TOOL_CATEGORIES[decl.name] ?? 'Other';
    const list = byCategory.get(cat) ?? [];
    list.push(decl);
    byCategory.set(cat, list);
  }
  const rows = Array.from(byCategory.entries())
    .flatMap(([cat, list]) =>
      list.map((decl) => {
        const params = (decl.parameters ?? {}) as unknown as { required?: string[]; properties?: Record<string, unknown> };
        const req = Array.isArray(params.required) ? params.required : [];
        const props = params.properties ? Object.keys(params.properties) : [];
        const opt = props.filter((p) => !req.includes(p));
        return `
          <tr>
            <td style="white-space:nowrap;font-weight:700;color:var(--text-2);font-size:12px;">${esc(cat)}</td>
            <td class="mono" style="white-space:nowrap;font-weight:700;color:var(--primary-blue);font-size:13px;">${esc(decl.name)}</td>
            <td class="mono" style="font-size:12.5px;">
              ${req.length > 0 ? `<strong>${esc(req.join(', '))}</strong>` : '<span class="muted">(none)</span>'}
              ${opt.length > 0 ? `<div class="tiny muted">opt: ${esc(opt.join(', '))}</div>` : ''}
            </td>
            <td style="font-size:13px;line-height:1.45;">${esc(decl.description)}</td>
          </tr>
        `;
      })
    )
    .join('');

  return `
    <div class="panel" style="border:1px solid var(--primary-blue);">
      <div class="panel-header" style="background:var(--soft-info-bg);">
        <div>
          <div class="panel-title">All Available AI Tools (${AI_TOOL_DECLARATIONS.length})</div>
          <div class="panel-sub">Every function tool exposed to the Gemini planner — production &amp; retail strictly enforce idle-only plots.</div>
        </div>
      </div>
      <div class="table-wrap" style="max-height:460px;overflow:auto;">
        <table class="wiki-table" style="font-size:13px;">
          <thead><tr><th>Category</th><th>Tool Name</th><th>Required / Optional Params</th><th>Description &amp; Logic Rules</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDividedPromptHtml(
  systemPrompt: string,
  userPrompt: string,
  questions?: unknown,
  defaultOpenBrief = true
): string {
  const blocks: string[] = [];

  if (systemPrompt && systemPrompt.trim()) {
    const sysTok = estimateTokens(systemPrompt);
    const paras = systemPrompt
      .split(/\n\n+/)
      .map((p) => `<div style="margin-bottom:10px;">${esc(p)}</div>`)
      .join('');
    blocks.push(`
      <details ${defaultOpenBrief ? '' : ''} style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
        <summary style="padding:10px 14px;cursor:pointer;font-size:14px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--well-bg);">
          <span>System Instructions (Rules &amp; Multi-Step Reasoning)</span>
          <span class="mono" style="font-size:12px;color:var(--text-2);font-weight:600;">~${sysTok.toLocaleString()} tok</span>
        </summary>
        <div style="padding:12px 14px;font-size:13.5px;line-height:1.6;color:var(--text-0);white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;">${paras}</div>
      </details>
    `);
  }

  let briefText = userPrompt;
  let parsedSnapshot: Record<string, unknown> | null = null;
  const snapIdx = userPrompt.indexOf('\nSnapshot: ');
  const dataIdx = userPrompt.indexOf('\nDATA:');
  if (snapIdx >= 0) {
    briefText = userPrompt.slice(0, snapIdx).trim();
    const jsonPart = userPrompt.slice(snapIdx + '\nSnapshot: '.length).trim();
    try {
      const obj = JSON.parse(jsonPart);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedSnapshot = obj as Record<string, unknown>;
      }
    } catch {
      // Leave raw if edited manually
    }
  } else if (dataIdx >= 0) {
    briefText = userPrompt.slice(0, dataIdx).trim();
    const jsonPart = userPrompt.slice(dataIdx + '\nDATA:'.length).trim();
    try {
      const obj = JSON.parse(jsonPart);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedSnapshot = obj as Record<string, unknown>;
      }
    } catch {
      // Leave raw if edited manually
    }
  } else {
    try {
      const obj = JSON.parse(userPrompt);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        if (obj.snapshot && typeof obj.snapshot === 'object') {
          briefText = `Events: ${JSON.stringify(obj.events ?? [])}`;
          parsedSnapshot = obj.snapshot as Record<string, unknown>;
        } else {
          parsedSnapshot = obj as Record<string, unknown>;
          briefText = '';
        }
      }
    } catch {
      // Non-JSON prompt
    }
  }

  if (briefText) {
    const briefTok = estimateTokens(briefText);
    blocks.push(`
      <details ${defaultOpenBrief ? 'open' : ''} style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
        <summary style="padding:10px 14px;cursor:pointer;font-size:14px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--soft-info-bg);">
          <span>Task &amp; Event Brief</span>
          <span class="mono" style="font-size:12px;color:var(--text-2);font-weight:600;">~${briefTok.toLocaleString()} tok</span>
        </summary>
        <div style="padding:12px 14px;font-size:14px;line-height:1.65;color:var(--text-0);white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto;">${esc(briefText)}</div>
      </details>
    `);
  }

  if (parsedSnapshot) {
    for (const [key, val] of Object.entries(parsedSnapshot)) {
      const label = SNAPSHOT_SECTION_LABELS[key] ?? key;
      const pretty = JSON.stringify(val, null, 2);
      const secTok = estimateTokens(val);
      const openByDefault = key === 'planningSummary' || key === 'evaluatedContracts';
      blocks.push(`
        <details ${openByDefault ? 'open' : ''} style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
          <summary style="padding:9px 14px;cursor:pointer;font-size:13.5px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--well-bg);">
            <span>${esc(label)} <code style="font-size:12px;font-weight:500;color:var(--text-2);">.${esc(key)}</code></span>
            <span class="mono" style="font-size:12px;color:var(--text-2);font-weight:600;">~${secTok.toLocaleString()} tok</span>
          </summary>
          <pre class="mono" style="margin:0;padding:12px 14px;background:var(--input-bg);font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;color:var(--text-0);">${esc(pretty)}</pre>
        </details>
      `);
    }
  } else if (!briefText && userPrompt.trim()) {
    blocks.push(`
      <details open style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
        <summary style="padding:10px 14px;cursor:pointer;font-size:14px;font-weight:700;background:var(--well-bg);">Raw Input Prompt</summary>
        <pre class="mono" style="margin:0;padding:12px 14px;background:var(--input-bg);font-size:13.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;max-height:420px;overflow:auto;">${esc(userPrompt)}</pre>
      </details>
    `);
  }

  if (questions) {
    const qPretty = JSON.stringify(questions, null, 2);
    blocks.push(`
      <details open style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
        <summary style="padding:10px 14px;cursor:pointer;font-size:14px;font-weight:700;display:flex;justify-content:space-between;align-items:center;background:var(--well-bg);">
          <span>Decision Questions</span>
          <span class="mono" style="font-size:12px;color:var(--text-2);">~${estimateTokens(questions).toLocaleString()} tok</span>
        </summary>
        <pre class="mono" style="margin:0;padding:12px 14px;background:var(--input-bg);font-size:13px;line-height:1.55;white-space:pre-wrap;max-height:320px;overflow:auto;">${esc(qPretty)}</pre>
      </details>
    `);
  }

  return `<div style="display:flex;flex-direction:column;gap:8px;">${blocks.join('')}</div>`;
}

function getPartnerIds(s: GameState): Array<{ id: string; name: string }> {
  const list = Object.values(s.aiCompanies ?? {});
  return list.map((c) => ({ id: c.id, name: c.name }));
}

function ensurePartnerId(s: GameState, lab: AiLabState): AiCompanyState | null {
  const map = s.aiCompanies ?? {};
  if (map[lab.partnerId]) return map[lab.partnerId];
  const first = Object.values(map)[0] ?? null;
  if (first) lab.partnerId = first.id;
  return first;
}

function cloneStateForCondition(
  baseState: GameState,
  partnerId: string,
  condition: AiLabCondition,
  dmMessage: string,
  economyOverride: 'live' | EconomyPhase,
  cashOverride: string,
  dmTranscript: AiLabDmEntry[] = []
): { simState: GameState; simCompany: AiCompanyState; eventName: string } {
  const simState = JSON.parse(JSON.stringify(baseState)) as GameState;
  const simCompany = simState.aiCompanies?.[partnerId] ?? Object.values(simState.aiCompanies ?? {})[0];
  let eventName = 'DAILY_STRATEGIC_REVIEW';

  if (economyOverride !== 'live') {
    simState.economyPhase = economyOverride;
  }

  if (cashOverride.trim() !== '') {
    const parsed = Number(cashOverride);
    if (Number.isFinite(parsed) && parsed >= 0) {
      simCompany.cash = Math.round(parsed);
    }
  }

  const primaryItem = simCompany.preferredItems.find((id) => RESOURCES[id]) ?? 'apples';
  const spot = getSpotPrice(simState, primaryItem, 0);

  switch (condition) {
    case 'IDLE_PLOT_CHECK':
      eventName = 'IDLE_PLOT_CHECK';
      break;
    case 'CONTRACT_FAIR': {
      eventName = 'CONTRACT_RECEIVED';
      const qty = 25;
      const unitPrice = Math.round(spot * 0.94 * 100) / 100;
      simState.contracts.unshift({
        id: `LAB-CTR-FAIR-${simState.day}`,
        partnerId: simCompany.id,
        direction: 'buy_from_player',
        itemId: primaryItem,
        quality: 0,
        qty,
        unitPrice,
        status: 'pending_outgoing',
        createdDay: simState.day,
        expiresInHours: 12,
        isOutgoing: true,
      });
      if (simCompany.cash < unitPrice * qty + 500) {
        simCompany.cash = Math.round(unitPrice * qty + 5000);
      }
      break;
    }
    case 'CONTRACT_OVERPRICED': {
      eventName = 'CONTRACT_RECEIVED';
      const qty = 25;
      const unitPrice = Math.round(spot * 1.48 * 100) / 100;
      simState.contracts.unshift({
        id: `LAB-CTR-HIGH-${simState.day}`,
        partnerId: simCompany.id,
        direction: 'buy_from_player',
        itemId: primaryItem,
        quality: 0,
        qty,
        unitPrice,
        status: 'pending_outgoing',
        createdDay: simState.day,
        expiresInHours: 12,
        isOutgoing: true,
      });
      break;
    }
    case 'ECONOMY_BOOM':
      eventName = 'ECONOMY_PHASE_SHIFT';
      simState.economyPhase = 'boom';
      break;
    case 'ECONOMY_RECESSION':
      eventName = 'ECONOMY_PHASE_SHIFT';
      simState.economyPhase = 'recession';
      break;
    case 'LOW_CASH_CRUNCH':
      eventName = 'DAILY_STRATEGIC_REVIEW';
      simCompany.cash = 450;
      break;
    case 'SURPLUS_INVENTORY': {
      eventName = 'DAILY_STRATEGIC_REVIEW';
      const ex = simCompany.inventory.find((l) => l.itemId === primaryItem && l.quality === 0);
      if (ex) {
        ex.qty += 250;
      } else {
        simCompany.inventory.push({ itemId: primaryItem, quality: 0, qty: 250, avgCost: Math.round(spot * 0.72 * 100) / 100 });
      }
      const tr = simCompany.inventory.find((l) => l.itemId === 'transport' && l.quality === 0);
      if (tr) tr.qty = Math.max(tr.qty, 120);
      else simCompany.inventory.push({ itemId: 'transport', quality: 0, qty: 120, avgCost: 0.35 });
      break;
    }
    case 'PLAYER_DM_RECEIVED': {
      eventName = 'PLAYER_DM_RECEIVED';
      // Inject up to 40 prior AI Lab DM transcript turns so recentDms (14) + olderDmMemory both populate!
      const priorTurns = dmTranscript.filter((m) => m.partnerId === simCompany.id).slice(-40);
      for (let i = 0; i < priorTurns.length; i++) {
        const turn = priorTurns[i];
        simState.partnerMessages.push({
          id: `LAB-HIST-${i}-${turn.timestamp}`,
          partnerId: simCompany.id,
          sender: turn.from === 'player' ? 'player' : 'partner',
          text: turn.text,
          day: simState.day,
          hour: Math.floor(simState.hour),
        });
      }
      simState.partnerMessages.push({
        id: `LAB-DM-${Date.now()}`,
        partnerId: simCompany.id,
        sender: 'player',
        text: dmMessage || 'Hello, are you open to trading?',
        day: simState.day,
        hour: Math.floor(simState.hour),
      });
      break;
    }
    default:
      eventName = 'DAILY_STRATEGIC_REVIEW';
  }

  return { simState, simCompany, eventName };
}

function formatRouteLabel(routing?: AiLabRoutingTrace): string | undefined {
  if (!routing) return undefined;
  const target =
    routing.chosenRoute === 'simple_gemma_26b'
      ? 'Gemma 4 26B Simple'
      : 'Gemini 3.5 Flash Complex';
  if (routing.routedBy === 'manual_override') {
    return `Manual → ${target}`;
  }
  if (!routing.ok || routing.fallbackReason) {
    return `Decision-2 fallback → ${target}`;
  }
  const pct = routing.confidence > 0 ? ` (${Math.round(routing.confidence * 100)}%)` : '';
  return `Decision-2 → ${target}${pct}`;
}

export interface LabPromptPreviewResult {
  systemPrompt: string;
  userPrompt: string;
  routerPreview?: {
    input: string;
    questions: DecisionQuestion[];
    simpleCompareTokens: number;
    complexCompareTokens: number;
  };
  isSimpleGemmaPreview?: boolean;
  isGemma4CompactPreview?: boolean;
  activeTools: readonly unknown[];
}

export function buildLabPromptPreview(s: GameState, lab: AiLabState): LabPromptPreviewResult {
  const company = ensurePartnerId(s, lab);
  if (!company) {
    return {
      systemPrompt: '',
      userPrompt: 'No AI rival companies found in state.',
      activeTools: AI_TOOL_DECLARATIONS,
    };
  }
  const effectiveCondition = lab.mode === 'dm' ? 'PLAYER_DM_RECEIVED' : lab.condition;
  const { simState, simCompany, eventName } = cloneStateForCondition(
    s,
    company.id,
    effectiveCondition,
    lab.dmMessage,
    lab.economyOverride,
    lab.cashOverride,
    lab.dmTranscript
  );
  const effectiveModel = lab.preferFallback ? lab.fallbackModel : lab.plannerModel;

  if (lab.mode === 'decision') {
    const snapshot = buildCompactAiSnapshot(simState, simCompany);
    return {
      systemPrompt: '(Decisions API uses structured questions instead of system_instruction)',
      userPrompt: JSON.stringify({ events: [eventName], snapshot }, null, 2),
      activeTools: AI_TOOL_DECLARATIONS,
    };
  }

  const hasEmptyPlots = simCompany.plots.some((p) => !p.buildingType);
  const isDm = lab.mode === 'dm' || lab.condition === 'PLAYER_DM_RECEIVED';
  if (isDm) {
    const routerInput = buildDmRouterInput(simState, simCompany, lab.dmMessage);
    const routerQs = buildDmRouterQuestions();

    const simpleSnap = buildGemmaSimpleSnapshot(simState, simCompany);
    const simpleUser = `EV:DM\nDM:"${lab.dmMessage}"\nDATA:${JSON.stringify(simpleSnap)}`;
    const simpleTools = getToolsForIntent('simple_dm');
    const simpleTotalTok =
      estimateTokens(GEMMA_SIMPLE_SYSTEM_PROMPT) +
      estimateTokens(simpleUser) +
      (lab.includeTools ? estimateTokens(simpleTools) : 0);

    const complexSnap = buildCompactAiSnapshotForGemma4(simState, simCompany);
    const complexUser = `EV:DM_REPLAN\nDM:"${lab.dmMessage}"\nDATA:${JSON.stringify(complexSnap)}`;
    const complexTools = getToolsForIntent('complex_dm');
    const complexTotalTok =
      estimateTokens(UNIFIED_PLANNER_SYSTEM_PROMPT) +
      estimateTokens(complexUser) +
      (lab.includeTools ? estimateTokens(complexTools) : 0);

    const showSimple = lab.dmRouteMode === 'force_simple_gemma' || (lab.dmRouteMode === 'auto' && isGemma4Model(effectiveModel));
    return {
      systemPrompt: showSimple ? GEMMA_SIMPLE_SYSTEM_PROMPT : UNIFIED_PLANNER_SYSTEM_PROMPT,
      userPrompt: showSimple ? simpleUser : complexUser,
      routerPreview: {
        input: routerInput,
        questions: routerQs,
        simpleCompareTokens: simpleTotalTok,
        complexCompareTokens: complexTotalTok,
      },
      isSimpleGemmaPreview: showSimple,
      activeTools: showSimple ? simpleTools : complexTools,
    };
  }

  const useGemma4 = isGemma4Model(effectiveModel);
  const snapshot = buildCompactAiSnapshotForGemma4(simState, simCompany);
  const systemPrompt = UNIFIED_PLANNER_SYSTEM_PROMPT;
  const userPrompt = `EV:${eventName}\nDO:audit bom(need24/make vs buy/deficit cost)->compare 2-3 routes->update_long_term_plan+set_daily_queue(varied 1-4h blocks=24h, max 4h, diversify plots)\nDATA:${JSON.stringify(snapshot)}`;

  return {
    systemPrompt,
    userPrompt,
    isGemma4CompactPreview: useGemma4,
    activeTools: useGemma4 ? getToolsForIntent('pass2') : getToolsForIntent('plan_review', { hasEmptyPlots }),
  };
}

export async function refreshAiLabStatus(lab: AiLabState): Promise<AiServerStatus> {
  lab.status = await fetchAiServerStatus();
  return lab.status;
}

export async function runAiLabSmokeTest(s: GameState, lab: AiLabState): Promise<AiLabRunRecord> {
  const t0 = performance.now();
  const res = await callAiSmokeTest(lab.plannerModel);
  const durationMs = Math.round(performance.now() - t0);
  lab.lastSmokeTest = res;
  const company = ensurePartnerId(s, lab);
  const rec: AiLabRunRecord = {
    id: `RUN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toLocaleTimeString(),
    label: `Smoke Test (${lab.plannerModel})`,
    mode: 'smoke',
    condition: 'API_HEALTH_CHECK',
    partnerId: company?.id ?? 'system',
    partnerName: company?.name ?? 'System',
    modelRequested: lab.plannerModel,
    modelUsed: res.modelUsed,
    dryRun: true,
    durationMs,
    ok: res.ok,
    error: res.error,
    requestsSent: 1,
    requestBreakdown: [
      {
        pass: 1,
        endpoint: '/api/ai/test',
        model: res.modelUsed ?? lab.plannerModel,
        inputTokens: estimateTokens('Reply with OK'),
        durationMs,
        purpose: 'Smoke Test',
      },
    ],
    promptSent: {
      endpoint: '/api/ai/test',
      method: 'POST',
      payload: { planner_model: lab.plannerModel, input: 'Reply with OK', store: false },
    },
    reply: {
      text: res.ok ? 'OK' : '',
      rawJson: JSON.stringify(res, null, 2),
    },
    result: {
      summary: res.ok
        ? `Connected! Key ${res.keySource ?? '?'} (${res.keyMask ?? 'masked'}) accepted by ${res.modelUsed ?? lab.plannerModel}.`
        : `Failed (HTTP ${res.status ?? '?'}): ${res.error ?? 'Unknown error'}`,
    },
  };
  lab.runs.unshift(rec);
  if (lab.runs.length > 30) lab.runs.length = 30;
  lab.selectedRunId = rec.id;
  return rec;
}

async function runSingleCondition(
  baseState: GameState,
  lab: AiLabState,
  opts: {
    mode: 'planner' | 'decision' | 'dm';
    condition: AiLabCondition;
    useCustomPrompt: boolean;
    onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
  }
): Promise<AiLabRunRecord> {
  const realCompany = ensurePartnerId(baseState, lab);
  if (!realCompany) {
    throw new Error('No AI rival company available.');
  }

  const effectiveCondition = opts.mode === 'dm' ? 'PLAYER_DM_RECEIVED' : opts.condition;
  const { simState, simCompany, eventName } = cloneStateForCondition(
    baseState,
    realCompany.id,
    effectiveCondition,
    lab.dmMessage,
    lab.economyOverride,
    lab.cashOverride,
    lab.dmTranscript
  );
  const t0 = performance.now();

  if (opts.mode === 'decision') {
    const snapshot = buildCompactAiSnapshot(simState, simCompany);
    const inputStr = opts.useCustomPrompt && lab.customUserPrompt.trim()
      ? lab.customUserPrompt.trim()
      : JSON.stringify({ events: [eventName], snapshot });
    const res = await callDecisionBrain(inputStr, DEFAULT_DECISION_QUESTIONS);
    const durationMs = Math.round(performance.now() - t0);

    let decisionOutcome = '';
    if (res.ok && res.answers.length > 0) {
      const next = res.answers.find((a) => a.id === 'next_action');
      const ctr = res.answers.find((a) => a.id === 'should_accept_contract');
      const urg = res.answers.find((a) => a.id === 'urgency');
      const parts: string[] = [];
      if (next) parts.push(`Action: ${next.choice ?? next.value ?? '?'}`);
      if (ctr) {
        const p = ctr.noul ?? ctr.probability;
        parts.push(`Accept contract: ${typeof p === 'number' ? `${(p * 100).toFixed(1)}% (${p >= 0.52 ? 'ACCEPT' : 'DECLINE'})` : String(ctr.value ?? '?')}`);
      }
      if (urg) parts.push(`Urgency: ${urg.score ?? urg.value ?? '?'}`);
      decisionOutcome = parts.join(' | ');
    }

    return {
      id: `RUN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toLocaleTimeString(),
      label: `Decision: ${CONDITION_LABELS[effectiveCondition]}`,
      mode: 'decision',
      condition: effectiveCondition,
      partnerId: realCompany.id,
      partnerName: realCompany.name,
      modelRequested: 'gemini-decision-2',
      modelUsed: res.modelUsed ?? 'gemini-decision-2',
      dryRun: true,
      durationMs,
      ok: res.ok,
      error: res.error,
      requestsSent: 1,
      requestBreakdown: [
        {
          pass: 1,
          endpoint: '/api/ai/decision',
          model: res.modelUsed ?? 'gemini-decision-2',
          inputTokens: estimateTokens(inputStr) + estimateTokens(DEFAULT_DECISION_QUESTIONS),
          durationMs,
          purpose: 'Fast Triage (Decisions API)',
        },
      ],
      promptSent: {
        endpoint: '/api/ai/decision',
        method: 'POST',
        payload: { input: inputStr, questions: DEFAULT_DECISION_QUESTIONS },
      },
      reply: {
        decisionAnswers: res.answers,
        rawJson: JSON.stringify(res.rawResult ?? res, null, 2),
      },
      result: {
        summary: res.ok
          ? res.answers.length > 0
            ? decisionOutcome
            : 'HTTP 200 but returned empty answers array.'
          : `Error: ${res.error ?? 'Decision API failed'}`,
        decisionOutcome,
      },
      tokens: (() => {
        const inputT = estimateTokens(inputStr) + estimateTokens(DEFAULT_DECISION_QUESTIONS);
        return { system: 0, input: inputT, tools: 0, total: inputT };
      })(),
    };
  }

  // Planner / DM mode (stateless Interactions API)
  const isDm = opts.mode === 'dm' || effectiveCondition === 'PLAYER_DM_RECEIVED';
  const requestBreakdown: AiLabRequestPass[] = [];
  let routingTrace: AiLabRoutingTrace | undefined;

  let targetPlannerModel: AiPlannerModel = lab.plannerModel;
  let targetFallbackModel: AiPlannerModel = lab.fallbackModel;
  let isSimpleGemma = false;

  if (isDm) {
    const routerInput = buildDmRouterInput(simState, simCompany, lab.dmMessage);
    const routerQuestions = buildDmRouterQuestions();
    const routerTokens = estimateTokens(routerInput) + estimateTokens(routerQuestions);

    if (lab.dmRouteMode === 'auto') {
      const rT0 = performance.now();
      const rRes = await callDecisionBrain(routerInput, routerQuestions);
      const rDur = Math.round(performance.now() - rT0);
      const parsed = parseDmRouteDecision(rRes);
      requestBreakdown.push({
        pass: 1,
        endpoint: '/api/ai/decision',
        model: rRes.modelUsed ?? 'gemini-decision-2',
        inputTokens: routerTokens,
        durationMs: rDur,
        purpose: `Step 1 DM Route → ${parsed.route}`,
      });
      routingTrace = {
        routedBy: 'gemini-decision-2',
        chosenRoute: parsed.route,
        confidence: parsed.confidence,
        probabilities: parsed.probabilities,
        routerInput,
        routerQuestions,
        durationMs: rDur,
        tokens: routerTokens,
        fallbackReason: parsed.fallbackReason,
        ok: rRes.ok,
        error: rRes.error,
      };
    } else {
      const manualRoute: DmRouteTarget =
        lab.dmRouteMode === 'force_simple_gemma' ? 'simple_gemma_26b' : 'complex_flash_lite';
      routingTrace = {
        routedBy: 'manual_override',
        chosenRoute: manualRoute,
        confidence: 1,
        routerInput,
        routerQuestions,
        durationMs: 0,
        tokens: routerTokens,
        ok: true,
      };
    }

    const routedModels = resolveRoutedDmModels(routingTrace.chosenRoute);
    targetPlannerModel = routedModels.plannerModel;
    targetFallbackModel = routedModels.fallbackModel;
    isSimpleGemma = routedModels.isSimpleGemma;
  }

  const effectiveModel = lab.preferFallback ? targetFallbackModel : targetPlannerModel;
  const useGemma4 = !isSimpleGemma && isGemma4Model(effectiveModel);

  const hasEmptyPlots = simCompany.plots.some((p) => !p.buildingType);
  const snapshot = isSimpleGemma
    ? buildGemmaSimpleSnapshot(simState, simCompany)
    : buildCompactAiSnapshotForGemma4(simState, simCompany);

  const defaultSystem = isSimpleGemma
    ? GEMMA_SIMPLE_SYSTEM_PROMPT
    : UNIFIED_PLANNER_SYSTEM_PROMPT;

  const snapStr = JSON.stringify(snapshot);
  const wrapHeader = isDm
    ? isSimpleGemma
      ? `EV:DM\nDM:"${lab.dmMessage}"\nDATA:`
      : `EV:DM_REPLAN\nDM:"${lab.dmMessage}"\nDATA:`
    : `EV:${eventName}\nDO:audit bom(need24/make vs buy/deficit cost)->compare 2-3 routes->update_long_term_plan+set_daily_queue(varied 1-4h blocks=24h, max 4h, diversify plots)\nDATA:`;
  const defaultUser = `${wrapHeader}${snapStr}`;

  const systemInstruction = opts.useCustomPrompt && lab.customSystemPrompt.trim()
    ? lab.customSystemPrompt.trim()
    : defaultSystem;
  const userInput = opts.useCustomPrompt && lab.customUserPrompt.trim()
    ? lab.customUserPrompt.trim()
    : defaultUser;

  const activeToolDecls = isSimpleGemma
    ? getToolsForIntent('simple_dm')
    : isDm
    ? getToolsForIntent('complex_dm')
    : useGemma4
    ? getToolsForIntent('pass2')
    : getToolsForIntent('plan_review', { hasEmptyPlots });
  const toolsPayload = lab.includeTools ? activeToolDecls : undefined;
  const stepThinkingLevel = isSimpleGemma ? 'minimal' : lab.thinkingLevel;

  const reqPayload: Record<string, unknown> = {
    input: userInput,
    system_instruction: systemInstruction,
    thinking_level: stepThinkingLevel,
    planner_model: targetPlannerModel,
    fallback_model: targetFallbackModel,
    preferFallback: lab.preferFallback,
    store: false,
  };
  if (toolsPayload) reqPayload.tools = toolsPayload;

  const sysTok = estimateTokens(systemInstruction);
  const wrapTok = estimateTokens(wrapHeader);
  const snapTok = estimateTokens(snapStr);
  const inputTok = estimateTokens(userInput);
  const toolsTok = toolsPayload ? estimateTokens(toolsPayload) : 0;

  const pass1T0 = performance.now();
  let res = await callPlannerBrain({
    input: userInput,
    system_instruction: systemInstruction,
    tools: toolsPayload,
    thinking_level: stepThinkingLevel,
    planner_model: targetPlannerModel,
    fallback_model: targetFallbackModel,
    preferFallback: lab.preferFallback,
  });
  const pass1DurationMs = Math.round(performance.now() - pass1T0);
  requestBreakdown.push({
    pass: requestBreakdown.length + 1,
    endpoint: '/api/ai/plan',
    model: res.modelUsed ?? effectiveModel,
    inputTokens: sysTok + inputTok + toolsTok,
    durationMs: pass1DurationMs,
    purpose: isDm
      ? isSimpleGemma
        ? 'Step 2 Simple DM Reply (Gemma 4 26B)'
        : 'Step 2 Complex DM Analysis (Flash Lite)'
      : useGemma4
      ? 'Gemma 4 Compact Plan (1 Step)'
      : 'Strategic Plan & Tool Batch',
  });
  const combinedThoughts: string[] = res.thoughts ? [res.thoughts] : [];

  const maxToolCalls = isSimpleGemma ? 3 : useGemma4 ? 6 : 20;
  const allowPass2 = !isSimpleGemma && !useGemma4;
  const toolExecutions: AiLabToolExecution[] = [];
  const allToolCalls: PlanToolCall[] = [...(res.toolCalls ?? []).slice(0, maxToolCalls)];
  const lookupRequested: string[] = [];
  const lookupBuildings: Record<string, unknown> = {};
  const lookupNotFound: string[] = [];
  const pass1Summaries: string[] = [];
  let followupInputTok = 0;

  const execState = lab.dryRun ? simState : baseState;
  const execCompany = lab.dryRun ? simCompany : realCompany;
  const beforeMem = captureCompanyMemorySnapshot(execCompany);
  const executedActions: string[] = [];

  if (res.ok && allToolCalls.length > 0) {
    for (const tc of allToolCalls) {
      const tr = executeAiTool(
        execState,
        execCompany,
        tc.name,
        tc.arguments,
        lab.dryRun ? undefined : opts.onToast
      );
      if (tr.ok && tc.name !== 'send_dm' && tc.name !== 'lookup_building_library') {
        executedActions.push(`${tc.name}: ${tr.summary ?? 'ok'}`);
      }
      if (tc.name === 'lookup_building_library') {
        const reqArr = Array.isArray(tc.arguments.buildingTypes)
          ? tc.arguments.buildingTypes.map((x) => String(x ?? '').trim()).filter(Boolean)
          : [];
        lookupRequested.push(...reqArr);
        if (tr.ok && tr.data) {
          const bMap = tr.data.buildings as Record<string, unknown> | undefined;
          if (bMap && typeof bMap === 'object') Object.assign(lookupBuildings, bMap);
          const nf = tr.data.notFound as string[] | undefined;
          if (Array.isArray(nf)) lookupNotFound.push(...nf);
        }
      } else {
        pass1Summaries.push(`${tc.name}: ${tr.ok ? (tr.summary ?? 'ok') : `FAILED (${tr.reason ?? 'err'})`}`);
      }
      toolExecutions.push({
        name: tc.name,
        arguments: tc.arguments,
        ok: tr.ok,
        summary: tr.summary,
        reason: tr.reason,
        dryRun: lab.dryRun,
      });
    }

    // Bounded 2-pass stateless lookup loop (disabled for Gemma 4 to avoid TPM spikes)
    if (allowPass2 && Object.keys(lookupBuildings).length > 0) {
      const followupContext = {
        companyId: execCompany.id,
        companyName: execCompany.name,
        cashNow: Math.round(execCompany.cash),
        emptyPlotIndices: execCompany.plots.filter((p) => !p.buildingType).map((p) => p.index),
        idlePlotIndices: execCompany.plots.filter((p) => p.buildingType && !p.construction && !p.production && !p.retail).map((p) => p.index),
        pass1Executed: pass1Summaries,
        lookupResult: { buildings: lookupBuildings, notFound: lookupNotFound },
      };
      const pass2Sys = 'Pass 2: finish the 1-turn plan using lookupResult. Do not repeat pass1Executed.';
      const pass2Tools = lab.includeTools ? getToolsForIntent('pass2') : undefined;
      const followupPrompt = `DATA:${JSON.stringify(followupContext)}`;
      followupInputTok = estimateTokens(followupPrompt);
      const pass2T0 = performance.now();
      const res2 = await callPlannerBrain({
        input: followupPrompt,
        system_instruction: pass2Sys,
        tools: pass2Tools,
        thinking_level: stepThinkingLevel,
        planner_model: targetPlannerModel,
        fallback_model: targetFallbackModel,
        preferFallback: lab.preferFallback,
      });
      const pass2DurationMs = Math.round(performance.now() - pass2T0);
      requestBreakdown.push({
        pass: requestBreakdown.length + 1,
        endpoint: '/api/ai/plan',
        model: res2.modelUsed ?? effectiveModel,
        inputTokens: estimateTokens(pass2Sys) + followupInputTok + (pass2Tools ? estimateTokens(pass2Tools) : 0),
        durationMs: pass2DurationMs,
        purpose: `Building Library Follow-up (${Object.keys(lookupBuildings).length} dossier(s))`,
      });
      if (res2.ok) {
        if (res2.thoughts) combinedThoughts.push(`--- Pass 2 Thought ---\n${res2.thoughts}`);
        for (const tc2 of res2.toolCalls) {
          if (tc2.name === 'lookup_building_library') continue;
          allToolCalls.push(tc2);
          const tr2 = executeAiTool(
            execState,
            execCompany,
            tc2.name,
            tc2.arguments,
            lab.dryRun ? undefined : opts.onToast
          );
          if (tr2.ok && tc2.name !== 'send_dm') {
            executedActions.push(`${tc2.name}: ${tr2.summary ?? 'ok'}`);
          }
          toolExecutions.push({
            name: tc2.name,
            arguments: tc2.arguments,
            ok: tr2.ok,
            summary: tr2.summary,
            reason: tr2.reason,
            dryRun: lab.dryRun,
          });
        }
        res = {
          ...res,
          text: [res.text, res2.text].filter(Boolean).join('\n\n--- Pass 2 ---\n'),
          thoughts: combinedThoughts.join('\n\n') || undefined,
          toolCalls: allToolCalls,
          modelUsed: res2.modelUsed ?? res.modelUsed,
          rawInteraction: { pass1: res.rawInteraction, pass2: res2.rawInteraction },
        };
      }
    }
  }
  const durationMs = Math.round(performance.now() - t0);

  let summary = '';
  if (!res.ok) {
    summary = `Error: ${res.error ?? 'Unknown error'}`;
  } else if (toolExecutions.length > 0) {
    const okCount = toolExecutions.filter((t) => t.ok).length;
    summary = `${okCount}/${toolExecutions.length} tool call(s) succeeded (${lab.dryRun ? 'Dry-Run' : 'Applied Live'})${lookupRequested.length > 0 ? ` · 2-pass library (${Object.keys(lookupBuildings).length})` : ''}.`;
  } else if (res.text) {
    summary = `Returned text reply (${res.text.length} chars) with 0 tool calls.`;
  } else {
    summary = 'WARNING: HTTP 200 but model returned empty text and 0 tool calls!';
  }

  const step2Tok = sysTok + inputTok + toolsTok + followupInputTok;
  return {
    id: `RUN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toLocaleTimeString(),
    label: isDm
      ? `DM (${routingTrace?.chosenRoute === 'simple_gemma_26b' ? 'Gemma 26B' : 'Flash Lite'}): ${realCompany.name}`
      : `Plan: ${CONDITION_LABELS[effectiveCondition]}`,
    mode: opts.mode,
    condition: effectiveCondition,
    partnerId: realCompany.id,
    partnerName: realCompany.name,
    modelRequested: effectiveModel,
    modelUsed: res.modelUsed,
    fallbackTriggered: res.fallbackTriggered,
    thinkingLevel: stepThinkingLevel,
    dryRun: lab.dryRun,
    durationMs,
    ok: res.ok,
    error: res.error,
    requestsSent: requestBreakdown.length,
    requestBreakdown,
    routing: routingTrace,
    promptSent: {
      endpoint: '/api/ai/plan',
      method: 'POST',
      payload: reqPayload,
    },
    reply: {
      interactionId: res.interactionId,
      text: res.text,
      thoughts: combinedThoughts.join('\n\n') || undefined,
      toolCalls: allToolCalls,
      rawJson: JSON.stringify(res.rawInteraction ?? res, null, 2),
    },
    result: {
      summary,
      toolExecutions,
      effects: computeAiMessageEffect(beforeMem, captureCompanyMemorySnapshot(execCompany), executedActions),
    },
    tokens: {
      system: sysTok,
      input: inputTok,
      tools: toolsTok,
      total: step2Tok,
      wrap: wrapTok,
      snapshot: snapTok,
      followupInput: followupInputTok > 0 ? followupInputTok : undefined,
    },
    libraryLookup:
      lookupRequested.length > 0
        ? {
            requested: lookupRequested,
            returnedIds: Object.keys(lookupBuildings),
            notFound: lookupNotFound,
          }
        : undefined,
  };
}

export async function runAiLabRouteTestOnly(
  s: GameState,
  lab: AiLabState,
  onProgress: () => void
): Promise<void> {
  if (lab.running) return;
  const msg = lab.dmMessage.trim();
  if (!msg) {
    lab.statusMessage = 'Type a direct message first to test the Step 1 router.';
    onProgress();
    return;
  }
  const company = ensurePartnerId(s, lab);
  if (!company) {
    lab.statusMessage = 'No AI rival company available.';
    onProgress();
    return;
  }
  lab.running = true;
  if (!lab.status) await refreshAiLabStatus(lab);
  lab.statusMessage = `Testing Step 1 DM router (gemini-decision-2) for ${company.name}...`;
  onProgress();
  try {
    const { simState, simCompany } = cloneStateForCondition(
      s,
      company.id,
      'PLAYER_DM_RECEIVED',
      msg,
      lab.economyOverride,
      lab.cashOverride,
      lab.dmTranscript
    );
    const routerInput = buildDmRouterInput(simState, simCompany, msg);
    const routerQuestions = buildDmRouterQuestions();
    const tok = estimateTokens(routerInput) + estimateTokens(routerQuestions);
    const t0 = performance.now();
    const res = await callDecisionBrain(routerInput, routerQuestions);
    const durationMs = Math.round(performance.now() - t0);
    const parsed = parseDmRouteDecision(res);

    const routing: AiLabRoutingTrace = {
      routedBy: 'gemini-decision-2',
      chosenRoute: parsed.route,
      confidence: parsed.confidence,
      probabilities: parsed.probabilities,
      routerInput,
      routerQuestions,
      durationMs,
      tokens: tok,
      fallbackReason: parsed.fallbackReason,
      ok: res.ok,
      error: res.error,
    };

    const rec: AiLabRunRecord = {
      id: `RUN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toLocaleTimeString(),
      label: `Step 1 Route Test → ${parsed.route === 'simple_gemma_26b' ? 'Gemma 26B Simple' : 'Flash Lite Complex'}`,
      mode: 'decision',
      condition: 'PLAYER_DM_RECEIVED',
      partnerId: company.id,
      partnerName: company.name,
      modelRequested: 'gemini-decision-2',
      modelUsed: res.modelUsed ?? 'gemini-decision-2',
      dryRun: true,
      durationMs,
      ok: res.ok,
      error: res.error,
      requestsSent: 1,
      requestBreakdown: [
        {
          pass: 1,
          endpoint: '/api/ai/decision',
          model: res.modelUsed ?? 'gemini-decision-2',
          inputTokens: tok,
          durationMs,
          purpose: `Step 1 DM Route Only → ${parsed.route}`,
        },
      ],
      routing,
      promptSent: {
        endpoint: '/api/ai/decision',
        method: 'POST',
        payload: { input: routerInput, questions: routerQuestions },
      },
      reply: {
        decisionAnswers: res.answers,
        rawJson: JSON.stringify(res.rawResult ?? res, null, 2),
      },
      result: {
        summary: res.ok
          ? `Routed to ${parsed.route} (${Math.round(parsed.confidence * 100)}% confidence) in ${durationMs}ms`
          : `Router Error (would safely fallback to complex_flash_lite): ${res.error ?? 'Unknown error'}`,
        decisionOutcome: `${parsed.route} (${Math.round(parsed.confidence * 100)}%)`,
      },
      tokens: { system: 0, input: tok, tools: 0, total: tok },
    };
    lab.runs.unshift(rec);
    if (lab.runs.length > 30) lab.runs.length = 30;
    lab.selectedRunId = rec.id;
    lab.statusMessage = rec.result.summary;
  } catch (err) {
    lab.statusMessage = `Route Test Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    lab.running = false;
    onProgress();
  }
}

export async function runAiLabExperiment(
  s: GameState,
  lab: AiLabState,
  onProgress: () => void,
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void
): Promise<void> {
  if (lab.running) return;
  lab.running = true;
  if (!lab.status) {
    await refreshAiLabStatus(lab);
  }

  try {
    if (lab.mode === 'batch') {
      const batch: Array<{ mode: 'planner' | 'decision' | 'dm'; condition: AiLabCondition }> = [
        { mode: 'planner', condition: 'IDLE_PLOT_CHECK' },
        { mode: 'planner', condition: 'CONTRACT_FAIR' },
        { mode: 'planner', condition: 'CONTRACT_OVERPRICED' },
        { mode: 'decision', condition: 'CONTRACT_FAIR' },
        { mode: 'dm', condition: 'PLAYER_DM_RECEIVED' },
      ];
      for (let i = 0; i < batch.length; i++) {
        const step = batch[i];
        lab.statusMessage = `Running batch ${i + 1}/${batch.length}: ${step.mode.toUpperCase()} — ${CONDITION_LABELS[step.condition]}...`;
        onProgress();
        const rec = await runSingleCondition(s, lab, {
          mode: step.mode,
          condition: step.condition,
          useCustomPrompt: false,
          onToast,
        });
        lab.runs.unshift(rec);
        if (lab.runs.length > 30) lab.runs.length = 30;
        lab.selectedRunId = rec.id;
        onProgress();
      }
      lab.statusMessage = `Batch finished (${batch.length} conditions tested).`;
    } else {
      lab.statusMessage =
        lab.mode === 'dm'
          ? lab.dmRouteMode === 'auto'
            ? 'Step 1: Classifying DM with gemini-decision-2 → Step 2 AI reply...'
            : `Running DM with manual route (${lab.dmRouteMode})...`
          : `Sending ${lab.mode} request to ${lab.mode === 'decision' ? 'gemini-decision-2' : lab.preferFallback ? lab.fallbackModel : lab.plannerModel}...`;
      onProgress();
      const rec = await runSingleCondition(s, lab, {
        mode: lab.mode,
        condition: lab.condition,
        useCustomPrompt: lab.promptDirty,
        onToast,
      });
      lab.runs.unshift(rec);
      if (lab.runs.length > 30) lab.runs.length = 30;
      lab.selectedRunId = rec.id;
      if (lab.mode === 'dm') {
        const dmTool = rec.reply.toolCalls?.find((tc) => tc.name === 'send_dm');
        const aiReplyText =
          (typeof dmTool?.arguments?.message === 'string' && dmTool.arguments.message.trim()) ||
          rec.reply.text?.trim() ||
          (rec.ok ? '(No DM text returned)' : `Error: ${rec.error ?? 'DM test failed'}`);
        lab.dmTranscript.push({
          from: 'player',
          partnerId: rec.partnerId,
          partnerName: rec.partnerName,
          text: lab.dmMessage,
          ok: true,
          timestamp: rec.timestamp,
        });
        lab.dmTranscript.push({
          from: 'ai',
          partnerId: rec.partnerId,
          partnerName: rec.partnerName,
          text: aiReplyText,
          ok: rec.ok,
          timestamp: rec.timestamp,
          thoughts: rec.reply.thoughts,
          requestsSent: rec.requestsSent,
          tokens: rec.tokens?.total,
          routeLabel: formatRouteLabel(rec.routing),
          effects: rec.result.effects,
        });
        if (lab.dmTranscript.length > 60) lab.dmTranscript = lab.dmTranscript.slice(-60);
      }
      lab.statusMessage = rec.ok
        ? `Done in ${rec.durationMs}ms — ${rec.result.summary}`
        : `Failed in ${rec.durationMs}ms — ${rec.error ?? 'Unknown error'}`;
    }
  } catch (err) {
    lab.statusMessage = `Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    lab.running = false;
    onProgress();
  }
}

export async function runAiLabQuickDm(
  s: GameState,
  lab: AiLabState,
  onProgress: () => void,
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void
): Promise<void> {
  if (lab.running) return;
  const msg = lab.dmMessage.trim();
  if (!msg) {
    lab.statusMessage = 'Type a direct message first.';
    onProgress();
    return;
  }
  lab.running = true;
  if (!lab.status) await refreshAiLabStatus(lab);
  const company = ensurePartnerId(s, lab);
  if (!company) {
    lab.running = false;
    lab.statusMessage = 'No AI rival company available.';
    onProgress();
    return;
  }
  lab.statusMessage =
    lab.dmRouteMode === 'auto'
      ? `Step 1 Decision-2 routing DM → ${company.name}...`
      : `Sending test DM (${lab.dmRouteMode}) to ${company.name}...`;
  onProgress();
  try {
    const rec = await runSingleCondition(s, lab, {
      mode: 'dm',
      condition: 'PLAYER_DM_RECEIVED',
      useCustomPrompt: false,
      onToast,
    });
    lab.runs.unshift(rec);
    if (lab.runs.length > 30) lab.runs.length = 30;
    lab.selectedRunId = rec.id;
    const dmTool = rec.reply.toolCalls?.find((tc) => tc.name === 'send_dm');
    const aiReplyText =
      (typeof dmTool?.arguments?.message === 'string' && dmTool.arguments.message.trim()) ||
      rec.reply.text?.trim() ||
      (rec.ok ? '(No DM text returned)' : `Error: ${rec.error ?? 'DM test failed'}`);
    lab.dmTranscript.push({
      from: 'player',
      partnerId: company.id,
      partnerName: company.name,
      text: msg,
      ok: true,
      timestamp: rec.timestamp,
    });
    lab.dmTranscript.push({
      from: 'ai',
      partnerId: company.id,
      partnerName: company.name,
      text: aiReplyText,
      ok: rec.ok,
      timestamp: rec.timestamp,
      thoughts: rec.reply.thoughts,
      requestsSent: rec.requestsSent,
      tokens: rec.tokens?.total,
      routeLabel: formatRouteLabel(rec.routing),
      effects: rec.result.effects,
    });
    if (lab.dmTranscript.length > 60) lab.dmTranscript = lab.dmTranscript.slice(-60);
    lab.statusMessage = rec.ok
      ? `DM reply received from ${company.name} in ${rec.durationMs}ms (${formatRouteLabel(rec.routing) ?? 'done'}).`
      : `DM failed: ${rec.error ?? 'Unknown error'}`;
  } catch (err) {
    lab.statusMessage = `DM Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    lab.running = false;
    onProgress();
  }
}

export async function runAiLabBatch10(
  s: GameState,
  lab: AiLabState,
  onProgress: () => void,
  onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void,
  batchSize: number = DEFAULT_AI_BATCH_SIZE
): Promise<AiBatchRunTrace | null> {
  if (lab.running) return null;
  lab.running = true;
  if (!lab.status) {
    await refreshAiLabStatus(lab);
  }
  const targetBatchSize = Math.max(1, Math.floor(batchSize));
  const allCompanies = Object.values(s.aiCompanies ?? {});
  const enabledFirst = [
    ...allCompanies.filter((c) => c.enabled),
    ...allCompanies.filter((c) => !c.enabled),
  ].slice(0, targetBatchSize);

  if (enabledFirst.length === 0) {
    lab.running = false;
    lab.statusMessage = `No AI companies available for ${targetBatchSize}-company batched review.`;
    onProgress();
    return null;
  }

  lab.statusMessage = `Running 2-pass simulated review for ${enabledFirst.length} companies (${lab.preferFallback ? lab.fallbackModel : lab.plannerModel})...`;
  onProgress();

  try {
    const trace = await runBatchedStrategicReview(s, enabledFirst, {
      batchSize: targetBatchSize,
      plannerModel: lab.plannerModel,
      fallbackModel: lab.fallbackModel,
      thinkingLevel: lab.thinkingLevel,
      preferFallback: lab.preferFallback,
      dryRun: lab.dryRun,
      onToast,
    });
    if (!Array.isArray(lab.batchTraces)) lab.batchTraces = [];
    lab.batchTraces.unshift(trace);
    if (lab.batchTraces.length > 10) lab.batchTraces.length = 10;
    lab.selectedBatchTraceId = trace.id;
    const batchOk = trace.passes.length > 0 && trace.passes.every((p) => p.ok);
    const firstErr = trace.passes.find((p) => p.error)?.error;
    lab.statusMessage = batchOk
      ? `2-Pass Batch (${trace.companyIds.length} companies) finished in ${trace.totalDurationMs}ms — ${trace.rpdUsed} RPD used (saved ${trace.savedRpdVsSingle}).`
      : `2-Pass Batch finished with error: ${firstErr ?? 'Unknown error'}`;
    return trace;
  } catch (err) {
    lab.statusMessage = `Batch Error: ${err instanceof Error ? err.message : String(err)}`;
    return null;
  } finally {
    lab.running = false;
    onProgress();
  }
}

function fmtSignedUsd(n: number): string {
  const rounded = Math.round(n);
  const abs = Math.abs(rounded).toLocaleString();
  return rounded >= 0 ? `+$${abs}` : `-$${abs}`;
}

export function buildBatchTraceExportPayload(
  trace: AiBatchRunTrace,
  s: GameState
): Record<string, unknown> {
  const p1 = trace.passes.find((p) => p.pass === 1);
  const p2 = trace.passes.find((p) => p.pass === 2);
  const p1Sims = p1?.routeSimulations ?? [];
  const p2Sims = p2?.routeSimulations ?? [];
  const companies = trace.companyIds.map((cid, idx) => {
    const id = String(cid);
    const co = s.aiCompanies?.[id];
    const p1Sim = p1Sims.find((x) => x.companyId === id);
    const p2Sim = p2Sims.find((x) => x.companyId === id);
    return {
      companyId: id,
      companyName: trace.companyNames[idx] ?? co?.name ?? id,
      personality: co?.personality,
      specialty: co?.specialty,
      cash: co?.cash,
      strategy: p2Sim?.strategy ?? p1Sim?.strategy,
      pass1PlanSource: p1Sim?.planSource,
      pass2PlanSource: p2Sim?.planSource,
      pass1BestRouteId: p1Sim?.bestRouteId,
      pass2BestRouteId: p2Sim?.bestRouteId,
      pass2DeltaVsPass1Best: p2Sim?.deltaVsPass1Best,
    };
  });

  return {
    schemaVersion: 'apex-tycoon.batch-trace.v2',
    exportedAt: new Date().toISOString(),
    gameClock: {
      day: s.day,
      hour: s.hour,
      totalHours: s.totalHours,
      economyPhase: s.economyPhase,
      season: s.activeSeason,
    },
    batchMeta: {
      id: trace.id,
      simHour: trace.simHour,
      startedAtMs: trace.startedAtMs,
      totalDurationMs: trace.totalDurationMs,
      companyCount: trace.companyIds.length,
      rpdUsed: trace.rpdUsed,
      savedRpdVsSingle: trace.savedRpdVsSingle,
      aiPlannedPass1: p1Sims.filter((x) => x.planSource !== 'fallback').length,
      aiPlannedPass2: p2Sims.filter((x) => x.planSource !== 'fallback').length,
      fallbackPass1: p1Sims.filter((x) => x.planSource === 'fallback').length,
      fallbackPass2: p2Sims.filter((x) => x.planSource === 'fallback').length,
    },
    companies,
    passes: trace.passes,
  };
}

export function exportBatchTraceAsJson(
  traces: AiBatchRunTrace[] | undefined,
  selectedBatchId: string | null | undefined,
  s: GameState
): { ok: boolean; filename?: string; error?: string } {
  const list = Array.isArray(traces) ? traces : [];
  if (list.length === 0) return { ok: false, error: 'No batch trace available to export.' };
  const target = (selectedBatchId ? list.find((t) => t.id === selectedBatchId) : undefined) ?? list[0];
  if (!target) return { ok: false, error: 'Selected batch trace not found.' };
  try {
    const payload = buildBatchTraceExportPayload(target, s);
    const json = JSON.stringify(payload, null, 2);
    const safeId = target.id.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `apex-tycoon-batch-${safeId}-h${Math.round(target.simHour)}.json`;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, filename };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function renderB2BMatchesHtml(
  matches: readonly AiBatchB2BMatch[],
  companyNameMap: Map<string, string>,
  heading: string,
  compact: boolean
): string {
  if (matches.length === 0) return '';
  return `<div style="padding:${compact ? '6px 8px' : '8px 10px'};border:1px solid var(--primary-blue);border-radius:6px;background:var(--soft-info-bg);display:flex;flex-direction:column;gap:5px;">
    <div class="tiny" style="font-weight:700;text-transform:uppercase;color:var(--primary-blue);">${esc(heading)} (${matches.length})</div>
    <div style="display:flex;flex-direction:column;gap:4px;">
      ${matches
        .map((m) => {
          const sName = companyNameMap.get(String(m.sellerId)) ?? m.sellerId;
          const bName = companyNameMap.get(String(m.buyerId)) ?? m.buyerId;
          return `<div style="font-size:${compact ? '11px' : '12px'};padding:4px 7px;background:var(--card-bg);border:1px solid var(--border);border-radius:4px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;">
            <span><strong>${esc(sName)}</strong> (${esc(m.sellerId)}) → <strong>${esc(bName)}</strong> (${esc(m.buyerId)})</span>
            <span class="mono" style="font-weight:700;">${esc(m.itemId)} Q${m.quality} · ${Math.round(m.dailyQty).toLocaleString()}/24h</span>
          </div>`;
        })
        .join('')}
    </div>
  </div>`;
}

function fmtCompactFlowQty(n: number): string {
  const abs = Math.abs(Math.round(n));
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(abs / 1000)}k`;
  if (abs >= 1_000) return `${(abs / 1000).toFixed(1)}k`;
  return String(abs);
}

/**
 * Mirrors the exact Companies-tab production line visualization (src/ui/rosterBrowser.ts):
 * Raw & Utilities -> Processing -> Final Output -> Retail Network -> R&D Campus
 */
function renderRouteProductionLineFlowHtml(buildings: readonly RosterBuilding[]): string {
  if (buildings.length === 0) {
    return `<div class="tiny muted" style="padding:6px 8px;border:1px dashed var(--border);border-radius:5px;">No buildings in this route.</div>`;
  }

  const tierDefs: Array<{ role: RosterStageRole; label: string; cls: string }> = [
    { role: 'input', label: 'Raw & Utilities', cls: 'upstream' },
    { role: 'mid', label: 'Processing', cls: 'mid' },
    { role: 'output', label: 'Final Output', cls: 'output' },
    { role: 'retail', label: 'Retail Network', cls: 'retail' },
    { role: 'research', label: 'R&D Campus', cls: 'research' },
  ];

  interface GroupedFlowNode {
    buildingType: string;
    targetItemId?: string;
    count: number;
    minLv: number;
    maxLv: number;
    quality: number;
    dailyOutput: number;
  }

  const activeTiers = tierDefs
    .map((td) => {
      const tierBldgs = buildings.filter((b) => (b.stageRole ?? 'output') === td.role);
      const map = new Map<string, GroupedFlowNode>();
      for (const b of tierBldgs) {
        const key = `${b.buildingType}:${b.targetItemId ?? ''}`;
        const bQ = b.quality ?? 0;
        const bOut = b.dailyOutput ?? 0;
        const existing = map.get(key);
        if (existing) {
          existing.count++;
          if (b.level < existing.minLv) existing.minLv = b.level;
          if (b.level > existing.maxLv) existing.maxLv = b.level;
          if (bQ > existing.quality) existing.quality = bQ;
          existing.dailyOutput += bOut;
        } else {
          map.set(key, {
            buildingType: b.buildingType,
            targetItemId: b.targetItemId,
            count: 1,
            minLv: b.level,
            maxLv: b.level,
            quality: bQ,
            dailyOutput: bOut,
          });
        }
      }
      return { ...td, totalCount: tierBldgs.length, nodes: [...map.values()] };
    })
    .filter((t) => t.nodes.length > 0);

  const flowHtml = activeTiers
    .map((tierGroup, tIdx) => {
      const nodesHtml = tierGroup.nodes
        .map((st) => {
          const def = BUILDINGS[st.buildingType];
          const bName = def?.shortName ?? def?.name ?? st.buildingType;
          const itemDef = st.targetItemId ? RESOURCES[st.targetItemId] : undefined;
          const visualTier = getBuildingVisualTier(st.maxLv);
          const lvLabel = st.minLv === st.maxLv ? `Lv ${st.minLv}` : `Lv ${st.minLv}–${st.maxLv}`;
          const isRetail = Boolean(def?.isRetail || def?.category === 'Sales');
          const nodeSupportsQ = st.targetItemId ? itemSupportsQuality(st.targetItemId) : true;
          const outLabel =
            !isRetail && st.dailyOutput > 0
              ? `${fmtCompactFlowQty(st.dailyOutput)}/d`
              : isRetail
              ? `Q${st.quality}+ retail`
              : '';
          return `
            <div class="rp-flow-node">
              ${st.count > 1 ? `<span class="rp-flow-count mono">×${st.count}</span>` : ''}
              <img src="${getBuildingArtworkUrl(st.buildingType, visualTier)}" alt="${esc(bName)}" class="rp-flow-img" loading="lazy" />
              <div class="rp-flow-name">${esc(bName)}</div>
              <div class="rp-flow-lv mono">${lvLabel}${nodeSupportsQ ? ` · Q${st.quality}` : ''}</div>
              ${outLabel ? `<div class="rp-flow-out mono">${outLabel}</div>` : ''}
              ${
                itemDef
                  ? `<div class="rp-flow-item">
                      <img src="${getItemArtworkUrl(itemDef.id)}" alt="${esc(itemDef.name)}" />
                      <span>${esc(itemDef.name)}</span>
                    </div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');
      const arrow = tIdx < activeTiers.length - 1 ? `<span class="rp-flow-arrow">→</span>` : '';
      return `
        <div class="rp-flow-tier ${tierGroup.cls}">
          <div class="rp-flow-tier-lbl">${esc(tierGroup.label)} <span class="mono">(${tierGroup.totalCount})</span></div>
          <div class="rp-flow-tier-nodes">${nodesHtml}</div>
        </div>
        ${arrow}
      `;
    })
    .join('');

  return `<div class="rp-flow">${flowHtml}</div>`;
}

function renderSimulatedRouteCardHtml(
  route: AiSimulatedRouteTrace,
  compact: boolean,
  options?: { isLive?: boolean; headingOverride?: string }
): string {
  const isLive = Boolean(options?.isLive);
  const bestBorder = isLive
    ? 'var(--info-border, #3b82f6)'
    : route.isBest
    ? 'var(--good-border, #2e9e5b)'
    : 'var(--border)';
  const bestBg = isLive
    ? 'var(--soft-info-bg, rgba(59,130,246,0.06))'
    : route.isBest
    ? 'var(--soft-success-bg)'
    : 'var(--panel-bg)';
  const flowRows = route.itemFlows
    .map((f) => {
      const supportsQ = itemSupportsQuality(f.itemId);
      const qTxt = supportsQ ? (f.acceptsHigherQuality ? `Q${f.quality}+` : `Q${f.quality}`) : '—';
      const statusBadge =
        f.status === 'balanced'
          ? `<span class="rp-bal-pill balanced">Balanced ${f.coveragePct ?? 100}%</span>`
          : f.status === 'surplus'
          ? `<span class="rp-bal-pill surplus">${f.consumedPerDay > 0 ? `Surplus ${f.coveragePct}%` : 'Output'}</span>`
          : f.status === 'retail_buy'
          ? `<span class="rp-bal-pill buy">Retail Buy</span>`
          : f.producedPerDay > 0
          ? `<span class="rp-bal-pill partial">Partial ${f.coveragePct}%</span>`
          : `<span class="rp-bal-pill buy">Ext. Buy</span>`;
      const netTxt =
        f.status === 'retail_buy'
          ? '—'
          : f.netPerDay > 0
          ? `+${fmtCompactFlowQty(f.netPerDay)}`
          : f.netPerDay < 0
          ? `-${fmtCompactFlowQty(Math.abs(f.netPerDay))}`
          : '0';
      const netCls = f.netPerDay > 0 ? 'pos' : f.netPerDay < 0 ? 'neg' : '';
      return `<tr>
        <td class="rp-bal-item">
          <img src="${getItemArtworkUrl(f.itemId)}" alt="${esc(f.name)}" loading="lazy" />
          <span>${esc(f.name)}</span>
        </td>
        <td class="mono rp-bal-q">${qTxt}</td>
        <td class="mono rp-bal-num">${f.producedPerDay > 0 ? fmtCompactFlowQty(f.producedPerDay) : '—'}</td>
        <td class="mono rp-bal-num">${f.consumedPerDay > 0 ? fmtCompactFlowQty(f.consumedPerDay) : '—'}</td>
        <td class="mono rp-bal-num ${netCls}">${netTxt}</td>
        <td>${statusBadge}</td>
      </tr>`;
    })
    .join('');

  const sellTagsHtml =
    route.sellingOffers.length > 0
      ? route.sellingOffers
          .map((o) => {
            const supportsQ = itemSupportsQuality(o.itemId);
            const qtyTxt = o.dailyQty > 0 ? ` <span class="rb-tag-qty mono">${fmtCompactFlowQty(o.dailyQty)}/d</span>` : '';
            return `<span class="rb-tag sell" title="${esc(o.note)}">${supportsQ ? `<span class="rb-q sell mono">Q${o.quality}</span> ` : ''}${esc(o.name)}${qtyTxt}</span>`;
          })
          .join('')
      : `<span class="rb-none">No surplus selling tags</span>`;

  const buyTagsHtml =
    route.buyingOffers.length > 0
      ? route.buyingOffers
          .map((o) => {
            const supportsQ = itemSupportsQuality(o.itemId);
            const qBadge = supportsQ ? (o.acceptsHigherQuality ? `Q${o.quality}+` : `Q${o.quality}`) : '';
            const qtyTxt = o.dailyQty > 0 ? ` <span class="rb-tag-qty mono">${fmtCompactFlowQty(o.dailyQty)}/d</span>` : '';
            const partTxt =
              o.coveragePct !== null && o.coveragePct > 0
                ? ` <span class="rb-tag-part mono">${o.coveragePct}% self</span>`
                : '';
            return `<span class="rb-tag buy" title="${esc(o.note)}">${qBadge ? `<span class="rb-q buy mono">${qBadge}</span> ` : ''}${esc(o.name)}${qtyTxt}${partTxt}</span>`;
          })
          .join('')
      : `<span class="rb-none">Self-supplied (no external buys)</span>`;

  const headingTxt = options?.headingOverride ?? route.label;

  return `<div style="border:1px solid ${bestBorder};border-radius:6px;background:${bestBg};padding:${compact ? '7px 8px' : '9px 10px'};display:flex;flex-direction:column;gap:6px;min-width:0;">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:5px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:${compact ? '11.5px' : '12.5px'};">
        <span class="mono" style="font-weight:800;padding:1px 6px;border-radius:4px;background:var(--well-bg);border:1px solid var(--border);">${esc(isLive ? 'LIVE' : route.id)}</span>
        <strong>${esc(headingTxt)}</strong>
        ${isLive ? `<span class="tag info" style="font-size:9.5px;padding:0 5px;">CURRENT</span>` : route.isBest ? `<span class="tag good" style="font-size:9.5px;padding:0 5px;">BEST</span>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;font-size:10.5px;">
        <span class="tag info" style="font-size:10px;">Score ${route.balanceScore}</span>
        ${route.profitScore !== undefined ? `<span class="tag" style="font-size:10px;">ProfS ${route.profitScore}</span>` : ''}
        ${route.selfSufficiencyPct !== undefined ? `<span class="tag" style="font-size:10px;">Self ${Math.round(route.selfSufficiencyPct)}%</span>` : ''}
        <span class="tag ${route.estNetProfit24h >= 0 ? 'good' : 'bad'}" style="font-size:10px;" title="Net = Rev − Cost+Wage">Net ${fmtSignedUsd(route.estNetProfit24h)}/24h</span>
      </div>
    </div>
    <div class="tiny muted" style="display:flex;flex-wrap:wrap;gap:10px;">
      <span title="Rev = surplus sales (after 4% fee) + retail revenue">Rev: <strong class="mono">$${route.estRevenue24h.toLocaleString()}</strong></span>
      <span title="Cost+Wage = building wages + deficit input buys + retail COGS">Cost+Wage: <strong class="mono">$${route.estInputCost24h.toLocaleString()}</strong></span>
      <span>Buildings: <strong class="mono">${route.buildings.length}</strong></span>
    </div>
    ${route.rationale ? `<div style="font-size:11.5px;color:var(--text-1);word-break:break-word;">${esc(route.rationale)}</div>` : ''}
    ${route.plannedActions ? `<div class="tiny" style="word-break:break-word;"><strong>Actions:</strong> ${esc(route.plannedActions)}</div>` : ''}
    ${route.plannedUpgrades && route.plannedUpgrades.length > 0 ? `<div class="tiny" style="word-break:break-word;"><strong>Upgrades:</strong> ${route.plannedUpgrades.map((u) => esc(u)).join(' · ')}</div>` : ''}
    ${renderRouteProductionLineFlowHtml(route.buildings)}
    <div style="display:flex;flex-direction:column;gap:3px;">
      <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;"><span class="tiny muted" style="font-weight:700;">SELL:</span> ${sellTagsHtml}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;"><span class="tiny muted" style="font-weight:700;">BUY:</span> ${buyTagsHtml}</div>
    </div>
    ${
      route.bottlenecks.length > 0
        ? `<div style="font-size:11px;color:var(--soft-danger-text);word-break:break-word;">
            <strong>Bottlenecks:</strong> ${route.bottlenecks.map((b) => esc(b)).join(' · ')}
          </div>`
        : `<div class="tiny" style="color:var(--soft-success-text);">No major bottlenecks detected.</div>`
    }
    <details style="background:var(--card-bg);border:1px solid var(--border);border-radius:4px;overflow:hidden;">
      <summary style="padding:4px 8px;cursor:pointer;font-size:11px;font-weight:700;">ItemFlowBalance (${route.itemFlows.length} items)</summary>
      <div style="overflow-x:auto;max-width:100%;">
        <table class="rp-bal-tbl" style="width:100%;border-collapse:collapse;font-size:11px;">
          <thead>
            <tr style="background:var(--well-bg);text-align:left;">
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);">Item</th>
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:center;">Q</th>
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">Prod/d</th>
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">Cons/d</th>
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">Net/d</th>
              <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:center;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${flowRows || `<tr><td colspan="6" class="tiny muted" style="padding:6px;text-align:center;">No item flows</td></tr>`}
          </tbody>
        </table>
      </div>
    </details>
  </div>`;
}

function renderRouteSimulationsHtml(
  sims: readonly AiCompanyRouteSimTrace[],
  passNum: number,
  compact: boolean
): string {
  if (sims.length === 0) return '';
  const aiCount = sims.filter((x) => x.planSource === 'ai').length;
  const partialCount = sims.filter((x) => x.planSource === 'partial').length;
  const fallbackCount = sims.filter((x) => x.planSource === 'fallback').length;

  const overviewRows = sims
    .map((sim) => {
      const best = sim.routes.find((r) => r.isBest) ?? sim.routes[0];
      const d = sim.deltaVsPass1Best;
      const srcBadge =
        sim.planSource === 'ai'
          ? `<span class="tag good" style="font-size:9px;padding:0 4px;">AI (${sim.routes.length})</span>`
          : sim.planSource === 'partial'
          ? `<span class="tag warn" style="font-size:9px;padding:0 4px;">PARTIAL (${sim.routes.length})</span>`
          : `<span class="tag bad" style="font-size:9px;padding:0 4px;">FALLBACK</span>`;
      const stratTxt = sim.strategy
        ? `${sim.strategy.label} (${Math.round(sim.strategy.profitWeight * 100)}/${Math.round(sim.strategy.independenceWeight * 100)})`
        : '—';
      return `<tr style="border-bottom:1px solid var(--border);">
        <td style="padding:4px 6px;font-weight:600;white-space:nowrap;">${esc(sim.companyName)}</td>
        <td style="padding:4px 6px;white-space:nowrap;font-size:10px;" class="muted">${esc(stratTxt)}</td>
        <td style="padding:4px 6px;text-align:center;">${srcBadge}</td>
        <td style="padding:4px 6px;text-align:center;" class="mono">${esc(sim.bestRouteId)}</td>
        <td style="padding:4px 6px;text-align:right;" class="mono">${best?.selfSufficiencyPct !== undefined ? `${Math.round(best.selfSufficiencyPct)}%` : '—'}</td>
        <td style="padding:4px 6px;text-align:right;color:${(best?.estNetProfit24h ?? 0) >= 0 ? 'var(--soft-success-text)' : 'var(--soft-danger-text)'};" class="mono">${best ? fmtSignedUsd(best.estNetProfit24h) : '—'}</td>
        ${passNum === 2 ? `<td style="padding:4px 6px;text-align:right;color:${(d?.profit24hDelta ?? 0) >= 0 ? 'var(--soft-success-text)' : 'var(--soft-danger-text)'};" class="mono">${d ? fmtSignedUsd(d.profit24hDelta) : '—'}</td>` : ''}
      </tr>`;
    })
    .join('');

  const overviewHtml = `<div style="overflow-x:auto;border:1px solid var(--border);border-radius:5px;background:var(--card-bg);">
    <table style="width:100%;border-collapse:collapse;font-size:${compact ? '10.5px' : '11.5px'};">
      <thead>
        <tr style="background:var(--well-bg);text-align:left;">
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);">Company</th>
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);">Strategy (Prof/Ind)</th>
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:center;">Plan</th>
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:center;">Best</th>
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">Self%</th>
          <th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">Net/24h</th>
          ${passNum === 2 ? `<th style="padding:4px 6px;border-bottom:1px solid var(--border);text-align:right;">ΔProf</th>` : ''}
        </tr>
      </thead>
      <tbody>${overviewRows}</tbody>
    </table>
  </div>`;

  return `<div style="display:flex;flex-direction:column;gap:8px;">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;">
      <div class="tiny muted" style="font-weight:700;text-transform:uppercase;">Pass ${passNum} — Company Thoughts &amp; All 3 Production-Line Routes (${sims.length} companies)</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;">
        <span class="tag ${aiCount === sims.length ? 'good' : aiCount > 0 ? 'warn' : 'bad'}" style="font-size:9.5px;padding:0 5px;">${aiCount}/${sims.length} Full AI</span>
        ${partialCount > 0 ? `<span class="tag warn" style="font-size:9.5px;padding:0 5px;">${partialCount} Partial</span>` : ''}
        ${fallbackCount > 0 ? `<span class="tag bad" style="font-size:9.5px;padding:0 5px;">${fallbackCount} Fallback</span>` : ''}
      </div>
    </div>
    ${overviewHtml}
    ${sims
      .map((sim, idx) => {
        const bestRoute = sim.routes.find((r) => r.isBest) ?? sim.routes[0];
        const d = sim.deltaVsPass1Best;
        const deltaHtml = d
          ? `<span style="display:flex;flex-wrap:wrap;gap:4px;font-size:10px;">
              <span class="tag ${d.profit24hDelta >= 0 ? 'good' : 'bad'}" style="font-size:9.5px;padding:0 5px;">ΔProf ${fmtSignedUsd(d.profit24hDelta)}</span>
              <span class="tag ${d.balanceScoreDelta >= 0 ? 'good' : 'bad'}" style="font-size:9.5px;padding:0 5px;">ΔScore ${d.balanceScoreDelta >= 0 ? '+' : ''}${d.balanceScoreDelta.toFixed(1)}</span>
              <span class="tag ${d.deficitsDelta <= 0 ? 'good' : 'bad'}" style="font-size:9.5px;padding:0 5px;">ΔDef ${d.deficitsDelta >= 0 ? '+' : ''}${d.deficitsDelta}</span>
            </span>`
          : '';
        const srcTag =
          sim.planSource === 'ai'
            ? `<span class="tag good" style="font-size:9px;padding:0 4px;">AI</span>`
            : sim.planSource === 'partial'
            ? `<span class="tag warn" style="font-size:9px;padding:0 4px;">PARTIAL</span>`
            : sim.planSource === 'fallback'
            ? `<span class="tag bad" style="font-size:9px;padding:0 4px;">FALLBACK</span>`
            : '';
        const stratTag = sim.strategy
          ? `<span class="tag info" style="font-size:9px;padding:0 4px;" title="${esc(sim.strategy.description)}">${esc(sim.strategy.label)} ${Math.round(sim.strategy.profitWeight * 100)}/${Math.round(sim.strategy.independenceWeight * 100)}</span>`
          : '';
        const thoughtText = sim.companyThought?.trim() || bestRoute?.rationale?.trim() || '';
        const live = sim.baselineRoute;
        const dLive = sim.deltaVsLive;
        const otherRoutes = live ? sim.routes.filter((r) => !r.isBest) : sim.routes;
        const comparisonStripHtml =
          live && bestRoute && dLive
            ? `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;padding:6px 9px;background:var(--well-bg);border:1px solid var(--border);border-radius:5px;font-size:11px;">
                <span style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;">
                  <strong>Before vs After:</strong>
                  <span class="mono" title="Net = Rev − Cost+Wage">Live Net <strong>${fmtSignedUsd(live.estNetProfit24h)}/24h</strong></span>
                  <span class="muted">→</span>
                  <span class="mono" title="Net = Rev − Cost+Wage">New ${esc(bestRoute.id)} Net <strong>${fmtSignedUsd(bestRoute.estNetProfit24h)}/24h</strong></span>
                  <span class="tag ${dLive.profit24hDelta >= 0 ? 'good' : 'bad'}" style="font-size:9.5px;padding:0 5px;">Δ ${fmtSignedUsd(dLive.profit24hDelta)}/24h</span>
                </span>
                <span class="tiny muted mono" style="display:flex;flex-wrap:wrap;gap:8px;">
                  <span title="Rev = surplus sales (after 4% fee) + retail revenue">Rev $${live.estRevenue24h.toLocaleString()} → $${bestRoute.estRevenue24h.toLocaleString()}</span>
                  <span title="Cost+Wage = building wages + deficit input buys + retail COGS">Cost+Wage $${live.estInputCost24h.toLocaleString()} → $${bestRoute.estInputCost24h.toLocaleString()}</span>
                  <span>Self ${Math.round(live.selfSufficiencyPct ?? 0)}% → ${Math.round(bestRoute.selfSufficiencyPct ?? 0)}%</span>
                  <span>Score ${live.balanceScore} → ${bestRoute.balanceScore}</span>
                </span>
              </div>`
            : '';
        const liveVsBestHtml =
          live && bestRoute
            ? `<div style="display:grid;grid-template-columns:${compact ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(300px, 1fr))'};gap:8px;align-items:start;">
                ${renderSimulatedRouteCardHtml(live, compact, { isLive: true, headingOverride: 'Current Production Line' })}
                ${renderSimulatedRouteCardHtml(bestRoute, compact, { headingOverride: `${bestRoute.label} (New BEST)` })}
              </div>`
            : '';
        return `<details ${idx < 2 ? 'open' : ''} style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);">
          <summary style="padding:${compact ? '6px 8px' : '8px 10px'};cursor:pointer;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;background:var(--well-bg);font-size:${compact ? '11.5px' : '12.5px'};">
            <span style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;"><strong>${esc(sim.companyName)}</strong> <span class="mono muted">(${esc(sim.companyId)})</span> ${srcTag} ${stratTag} · ${sim.routes.length} routes · Best <span class="tag good" style="font-size:9.5px;padding:0 5px;">${esc(sim.bestRouteId)}</span></span>
            <span style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
              ${bestRoute ? `<span class="tiny mono">Score ${bestRoute.balanceScore} · Self ${Math.round(bestRoute.selfSufficiencyPct ?? 0)}% · ${fmtSignedUsd(bestRoute.estNetProfit24h)}/24h</span>` : ''}
              ${deltaHtml}
            </span>
          </summary>
          <div style="padding:${compact ? '6px' : '9px'};display:flex;flex-direction:column;gap:7px;">
            ${
              thoughtText
                ? `<div style="padding:6px 9px;background:var(--soft-warning-bg, #fff8e6);border:1px solid var(--warning-border, #e0a800);border-radius:5px;font-size:11.5px;line-height:1.45;word-break:break-word;">
                    <strong style="font-size:10.5px;text-transform:uppercase;letter-spacing:0.03em;">Company Thoughts:</strong> ${esc(thoughtText)}
                  </div>`
                : ''
            }
            ${comparisonStripHtml}
            ${liveVsBestHtml}
            ${otherRoutes.length > 0 ? `<div class="tiny muted" style="font-weight:700;text-transform:uppercase;margin-top:2px;">${live ? 'Other Candidate Routes' : 'Candidate Routes'}</div>` : ''}
            ${otherRoutes.map((r) => renderSimulatedRouteCardHtml(r, compact)).join('')}
          </div>
        </details>`;
      })
      .join('')}
  </div>`;
}

export function renderBatchRunTracesHtml(
  traces: AiBatchRunTrace[] | undefined,
  options?: { compactMobile?: boolean; selectedRunId?: string }
): string {
  const list = Array.isArray(traces) ? traces : [];
  const compact = Boolean(options?.compactMobile);

  if (list.length === 0) {
    return `<div class="${compact ? 'mob-ailab-card' : 'panel'}" style="${compact ? '' : 'padding:14px;'}">
      <div class="${compact ? 'mob-ailab-sec-head' : 'panel-header'}" style="${compact ? '' : 'padding:0 0 8px 0;border:none;'}">
        <div class="${compact ? 'mob-ailab-title' : 'panel-title'}">2-Pass Simulated Routes (Batch of ${DEFAULT_AI_BATCH_SIZE} / 400)</div>
      </div>
      <div class="tiny muted" style="padding:10px;border:1px dashed var(--border);border-radius:6px;text-align:center;">
        No batched runs recorded yet. Tap <strong>Run ${DEFAULT_AI_BATCH_SIZE}-Company 2-Pass Batch</strong> to inspect Pass 1 Candidate Routes (A/B/C), deterministic ItemFlowBalance &amp; B2B matches, Pass 2 Improved Routes (A2/B2/C2) deltas, and scoped tool commits.
      </div>
    </div>`;
  }

  const selected =
    (options?.selectedRunId ? list.find((t) => t.id === options.selectedRunId) : undefined) ?? list[0];
  const isLegacy3Pass = selected.passes.some((p) => p.pass === 3);
  const selectedOk = selected.passes.length > 0 && selected.passes.every((p) => p.ok);
  const selectedTime = selected.startedAtMs ? new Date(selected.startedAtMs).toLocaleTimeString() : '—';
  const selectedErr = selected.passes.find((p) => p.error)?.error;

  const companyNameMap = new Map<string, string>();
  selected.companyIds.forEach((cid, idx) => {
    companyNameMap.set(String(cid), selected.companyNames[idx] ?? String(cid));
  });

  const selectorHtml = list.length > 1
    ? `<div class="${compact ? 'mob-ailab-selector-row' : ''}" style="${compact ? '' : 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;'}">
        ${list
          .map((bt) => {
            const active = bt.id === selected.id;
            const btOk = bt.passes.length > 0 && bt.passes.every((p) => p.ok);
            const btTime = bt.startedAtMs ? new Date(bt.startedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
            return `<button type="button" class="btn btn-xs ${active ? 'btn-primary' : ''}" data-action="ailab-select-batch" data-batch-id="${esc(bt.id)}" style="${compact ? 'flex-shrink:0;' : ''}">
              ${esc(btTime)} · ${bt.companyIds.length} co · ${bt.rpdUsed} req · ${btOk ? 'OK' : 'ERR'}
            </button>`;
          })
          .join('')}
      </div>`
    : '';

  const p1B2B = selected.passes.find((p) => p.pass === 1)?.b2bMatches ?? [];
  const passesHtml = selected.passes
    .map((p) => {
      const toolCalls = Array.isArray(p.toolCalls) ? p.toolCalls : [];
      // Group tool calls by companyId for clarity
      const groupedTools = new Map<string, typeof toolCalls>();
      for (const tc of toolCalls) {
        const key = String(tc.companyId);
        if (!groupedTools.has(key)) groupedTools.set(key, []);
        groupedTools.get(key)!.push(tc);
      }
      const toolCallsHtml =
        toolCalls.length > 0
          ? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
              <div class="tiny muted" style="font-weight:700;text-transform:uppercase;">Pass ${p.pass} Committed Tool Calls (${toolCalls.length})</div>
              ${Array.from(groupedTools.entries())
                .map(([cid, calls]) => {
                  const cname = companyNameMap.get(cid);
                  const okCount = calls.filter((c) => c.ok).length;
                  return `<details open style="border:1px solid var(--border);border-radius:5px;background:var(--well-bg);overflow:hidden;">
                    <summary style="padding:5px 8px;cursor:pointer;font-size:11.5px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                      <span class="mono">${esc(cname ? `${cname} (${cid})` : cid)}</span>
                      <span class="tag ${okCount === calls.length ? 'good' : 'warn'}" style="font-size:10px;">${okCount}/${calls.length} OK</span>
                    </summary>
                    <div style="padding:6px;display:flex;flex-direction:column;gap:4px;background:var(--card-bg);">
                      ${calls
                        .map(
                          (tc) => `<div style="padding:5px 7px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;">
                            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:2px;">
                              <span class="tag ${tc.ok ? 'good' : 'bad'}" style="font-size:9.5px;padding:0 5px;">${tc.ok ? 'OK' : 'ERR'}</span>
                              <span class="mono" style="color:var(--primary-blue);font-weight:700;">${esc(tc.name)}</span>
                            </div>
                            <div style="font-size:11px;color:var(--text-1);word-break:break-word;">${esc(tc.resultSummary)}</div>
                            <details style="margin-top:3px;">
                              <summary class="tiny muted" style="cursor:pointer;">Args</summary>
                              <pre class="mono" style="margin:2px 0 0;padding:5px 7px;background:var(--input-bg);border:1px solid var(--border);border-radius:4px;font-size:10.5px;white-space:pre-wrap;word-break:break-word;max-height:160px;overflow:auto;">${esc(JSON.stringify(tc.args, null, 2))}</pre>
                            </details>
                          </div>`
                        )
                        .join('')}
                    </div>
                  </details>`;
                })
                .join('')}
            </div>`
          : '';

      const warningsHtml =
        p.parseWarnings && p.parseWarnings.length > 0
          ? `<div style="padding:6px 9px;border-radius:5px;background:var(--soft-warning-bg, #fff8e6);border:1px solid var(--warning-border, #e0a800);font-size:11.5px;">
              <strong>Parse Warnings (${p.parseWarnings.length}):</strong>
              <ul style="margin:3px 0 0 16px;padding:0;">
                ${p.parseWarnings.map((w) => `<li style="word-break:break-word;">${esc(w)}</li>`).join('')}
              </ul>
            </div>`
          : '';

      const routeSimsHtml =
        p.routeSimulations && p.routeSimulations.length > 0
          ? renderRouteSimulationsHtml(p.routeSimulations, p.pass, compact)
          : '';

      const b2bSectionHtml =
        p.b2bMatches && p.b2bMatches.length > 0
          ? renderB2BMatchesHtml(
              p.b2bMatches,
              companyNameMap,
              `Pass ${p.pass} Detected Cross-Company B2B Matches`,
              compact
            )
          : '';

      const preStyle = 'margin:0;padding:8px 10px;background:var(--input-bg);border:1px solid var(--border);border-radius:5px;font-size:11.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word;overflow-x:auto;max-width:100%;max-height:280px;';
      const defaultOpen = p.pass === 2 || p.pass === 3 || !p.ok;
      const betweenPassB2B =
        p.pass === 2 && !isLegacy3Pass && p1B2B.length > 0
          ? renderB2BMatchesHtml(p1B2B, companyNameMap, 'Cross-Company B2B Matches (Pass 1 → Pass 2)', compact)
          : '';

      return `${betweenPassB2B}<details ${defaultOpen ? 'open' : ''} style="border:1px solid var(--border);border-radius:6px;background:var(--card-bg);overflow:hidden;">
        <summary style="padding:9px 12px;cursor:pointer;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;background:var(--well-bg);font-size:12.5px;font-weight:700;">
          <span>${esc(p.label)}</span>
          <span style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
            <span class="tag" style="font-size:10px;">${esc(p.modelUsed ?? 'planner')}</span>
            <span class="tag" style="font-size:10px;">${p.durationMs}ms</span>
            <span class="tag ${p.ok ? 'good' : 'bad'}" style="font-size:10px;">${p.ok ? 'OK' : 'ERR'}</span>
          </span>
        </summary>
        <div style="padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0;">
          ${p.error ? `<div style="padding:6px 9px;border-radius:4px;background:var(--soft-danger-bg);color:var(--soft-danger-text);font-size:12px;"><strong>Error:</strong> ${esc(p.error)}</div>` : ''}
          ${warningsHtml}
          ${p.parsedSummary ? `<div class="tiny muted">${esc(p.parsedSummary)}</div>` : ''}
          <details style="border:1px solid var(--border);border-radius:5px;background:var(--panel-bg);overflow:hidden;">
            <summary style="padding:6px 10px;cursor:pointer;font-size:11.5px;font-weight:700;">Prompt Sections (shared ~${p.promptSections.sharedTokens.toLocaleString()} tok · companies ~${p.promptSections.companiesTokens.toLocaleString()} tok · total ~${p.promptSections.totalEstTokens.toLocaleString()} tok)</summary>
            <div style="padding:8px 10px;display:flex;flex-direction:column;gap:6px;">
              <div class="tiny muted" style="font-weight:700;">System / Raw Header</div>
              <pre class="mono" style="${preStyle}">${esc(p.promptSections.rawHeader || p.promptSections.header)}</pre>
              <div class="tiny muted" style="font-weight:700;">Shared Context JSON</div>
              <pre class="mono" style="${preStyle}">${esc(p.promptSections.sharedJson)}</pre>
              <div class="tiny muted" style="font-weight:700;">Companies Payload JSON</div>
              <pre class="mono" style="${preStyle}">${esc(p.promptSections.companiesJson)}</pre>
            </div>
          </details>
          ${routeSimsHtml}
          ${b2bSectionHtml}
          ${
            p.reasoningNotes
              ? `<details style="padding:0;background:var(--soft-warning-bg, #fff8e6);border:1px solid var(--warning-border, #e0a800);border-radius:5px;overflow:hidden;">
                  <summary style="padding:6px 10px;cursor:pointer;font-size:11.5px;font-weight:700;text-transform:uppercase;">Model Thoughts</summary>
                  <pre style="margin:0;padding:8px 10px;font-family:inherit;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;overflow-x:auto;max-width:100%;max-height:260px;">${esc(p.reasoningNotes)}</pre>
                </details>`
              : ''
          }
          ${
            p.rawOutput
              ? `<details style="border:1px solid var(--border);border-radius:5px;background:var(--panel-bg);overflow:hidden;">
                  <summary style="padding:6px 10px;cursor:pointer;font-size:11.5px;font-weight:700;">Pass ${p.pass} Raw Output</summary>
                  <pre style="${preStyle}font-family:inherit;font-size:12px;border:none;border-radius:0;">${esc(p.rawOutput)}</pre>
                </details>`
              : ''
          }
          ${toolCallsHtml}
        </div>
      </details>`;
    })
    .join('');

  const modeTitle = isLegacy3Pass
    ? `${selected.companyIds.length}-Company × 3-Pass Batch Trace (Legacy)`
    : `2-Pass Simulated Routes (Batch of ${selected.companyIds.length} / 400)`;

  return `<div class="${compact ? 'mob-ailab-card' : 'panel'}" style="${compact ? '' : 'border:1px solid var(--primary-blue);'}">
    <div class="${compact ? 'mob-ailab-sec-head' : 'panel-header'}" style="flex-wrap:wrap;gap:6px;${compact ? '' : 'background:var(--soft-info-bg);'}">
      <div>
        <div class="${compact ? 'mob-ailab-title' : 'panel-title'}">${esc(modeTitle)} (${list.length})</div>
        <div class="tiny muted">${esc(selectedTime)} · h${selected.simHour.toFixed(1)} · ${selected.companyIds.length} companies · ${selected.rpdUsed} req · saved ${selected.savedRpdVsSingle} RPD · ${selected.totalDurationMs}ms</div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
        <button type="button" class="btn btn-xs" data-action="ailab-export-batch-json" data-batch-id="${esc(selected.id)}">Export JSON</button>
        <span class="tag info" style="font-size:11px;">${selected.rpdUsed} RPD used · saved ${selected.savedRpdVsSingle}</span>
        <span class="tag ${selectedOk ? 'good' : 'bad'}" style="font-size:11px;">${selectedOk ? 'BATCH OK' : 'ERROR'}</span>
      </div>
    </div>
    <div style="padding:${compact ? '8px 0 0' : '12px'};display:flex;flex-direction:column;gap:8px;min-width:0;">
      ${selectorHtml}
      <div style="display:flex;flex-wrap:wrap;gap:4px;font-size:11px;">
        ${selected.companyIds
          .map((cid, i) => `<span class="tag" style="font-size:10.5px;">${esc(selected.companyNames[i] ?? cid)}</span>`)
          .join('')}
      </div>
      ${selectedErr ? `<div style="padding:6px 10px;border-radius:5px;background:var(--soft-danger-bg);color:var(--soft-danger-text);font-size:12px;"><strong>Batch Error:</strong> ${esc(selectedErr)}</div>` : ''}
      ${passesHtml}
    </div>
  </div>`;
}

function renderRoutingPipelineHtml(routing: AiLabRoutingTrace, modelUsed?: string, durationTotalMs?: number): string {
  const isSimple = routing.chosenRoute === 'simple_gemma_26b';
  const verdictText = isSimple
    ? 'SIMPLE → gemma-4-26b-a4b-it (1 step, low TPM)'
    : 'COMPLEX → gemini-3.5-flash-lite (fallback 3.1-flash-lite)';
  const pct = routing.confidence > 0 ? `${Math.round(routing.confidence * 100)}%` : '—';
  const probs = routing.probabilities
    ? Object.entries(routing.probabilities)
        .map(([k, v]) => `${k}: ${(v * 100).toFixed(1)}%`)
        .join(' · ')
    : '';
  return `
    <div style="padding:10px 12px;border:1px solid ${isSimple ? 'var(--good-border, #3c8)' : 'var(--primary-blue)'};border-radius:6px;background:${isSimple ? 'var(--soft-success-bg)' : 'var(--soft-info-bg)'};display:flex;flex-direction:column;gap:6px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;">
        <div style="font-size:13px;font-weight:700;">
          Step 1 DM Router (${routing.routedBy === 'gemini-decision-2' ? 'gemini-decision-2' : 'Manual Override'}):
          <span class="mono">${esc(verdictText)}</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <span class="tag ${routing.ok ? (isSimple ? 'good' : 'info') : 'bad'}" style="font-size:11px;">Confidence: ${esc(pct)}</span>
          ${routing.durationMs > 0 ? `<span class="tag" style="font-size:11px;">${routing.durationMs}ms · ~${routing.tokens} tok</span>` : ''}
          ${modelUsed && durationTotalMs ? `<span class="tag" style="font-size:11px;">Step 2: ${esc(modelUsed)}</span>` : ''}
        </div>
      </div>
      ${probs ? `<div class="tiny mono muted">Probabilities: ${esc(probs)}</div>` : ''}
      ${routing.fallbackReason ? `<div class="tiny" style="color:var(--soft-danger-text);">Fallback reason: ${esc(routing.fallbackReason)}${routing.error ? ` — ${esc(routing.error)}` : ''}</div>` : ''}
      <details style="margin-top:2px;background:var(--card-bg);border:1px solid var(--border);border-radius:4px;">
        <summary style="padding:6px 10px;cursor:pointer;font-size:12px;font-weight:600;">Inspect Step 1 Router Input &amp; Decision Criteria (~${routing.tokens} tok)</summary>
        <div style="padding:8px 10px;display:flex;flex-direction:column;gap:6px;">
          <pre class="mono" style="margin:0;white-space:pre-wrap;font-size:12px;line-height:1.45;">${esc(routing.routerInput)}</pre>
          <pre class="mono" style="margin:0;white-space:pre-wrap;font-size:11.5px;line-height:1.45;color:var(--text-2);">${esc(JSON.stringify(routing.routerQuestions, null, 2))}</pre>
        </div>
      </details>
    </div>
  `;
}

export function renderAiLabTab(s: GameState, lab: AiLabState): string {
  ensurePartnerId(s, lab);
  const preview = buildLabPromptPreview(s, lab);
  if (!lab.promptDirty) {
    lab.customSystemPrompt = preview.systemPrompt;
    lab.customUserPrompt = preview.userPrompt;
  }

  const partners = getPartnerIds(s);
  const st = lab.status;
  const selectedRun = lab.runs.find((r) => r.id === lab.selectedRunId) ?? lab.runs[0] ?? null;

  const statusBadge = st
    ? st.configured
      ? `<span class="tag good">CONFIGURED</span>`
      : `<span class="tag bad">NOT CONFIGURED</span>`
    : `<span class="tag warn">CHECKING...</span>`;

  const smokeHtml = lab.lastSmokeTest
    ? `<span class="tiny mono ${lab.lastSmokeTest.ok ? 'pos' : 'neg'}">${lab.lastSmokeTest.ok ? '✓ Smoke OK' : `✗ Smoke Failed (${lab.lastSmokeTest.status ?? '?'})`} ${lab.lastSmokeTest.modelUsed ? `(${esc(lab.lastSmokeTest.modelUsed)})` : ''} ${lab.lastSmokeTest.error ? `— ${esc(lab.lastSmokeTest.error.slice(0, 120))}` : ''}</span>`
    : `<span class="tiny muted">No smoke test run yet</span>`;

  const historyHtml = lab.runs.length > 0
    ? lab.runs
        .map((r) => {
          const active = selectedRun?.id === r.id;
          const badgeCls = !r.ok ? 'bad' : r.mode === 'planner' && (!r.reply.toolCalls?.length && !r.reply.text) ? 'warn' : 'good';
          return `
            <button data-action="ailab-select-run" data-run-id="${esc(r.id)}" style="width:100%;text-align:left;padding:8px 10px;border:1px solid ${active ? 'var(--primary-blue)' : 'var(--border)'};border-radius:4px;background:${active ? 'var(--soft-info-bg)' : 'var(--card-bg)'};cursor:pointer;display:flex;flex-direction:column;gap:3px;color:var(--text-0);">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <strong style="font-size:12px;">${esc(r.label)}</strong>
                <div style="display:flex;gap:4px;align-items:center;">
                  <span class="tag info" style="font-size:10px;padding:1px 5px;">${r.requestsSent ?? 1} req${(r.requestsSent ?? 1) > 1 ? 's' : ''}</span>
                  <span class="tag ${badgeCls}" style="font-size:10px;padding:1px 5px;">${r.ok ? `${r.durationMs}ms` : 'ERR'}</span>
                </div>
              </div>
              <div class="tiny muted" style="display:flex;justify-content:space-between;gap:6px;">
                <span>${esc(r.partnerName)} · ${esc(r.modelUsed ?? r.modelRequested)}${r.tokens ? ` · ~${r.tokens.total.toLocaleString()} tok` : ''}</span>
                <span>${esc(r.timestamp)}</span>
              </div>
              <div class="tiny" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.result.summary)}</div>
            </button>
          `;
        })
        .join('')
    : `<div class="tiny muted" style="padding:12px;text-align:center;border:1px dashed var(--border);border-radius:4px;">Run an experiment or smoke test to populate history.</div>`;

  const selectedRunToolCount = Array.isArray(selectedRun?.promptSent.payload.tools)
    ? selectedRun!.promptSent.payload.tools.length
    : AI_TOOL_DECLARATIONS.length;

  const inspectorHtml = selectedRun
    ? `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:var(--well-bg);border:1px solid var(--border);border-radius:6px;">
          <div>
            <strong style="font-size:14px;">${esc(selectedRun.label)}</strong>
            <div class="tiny muted mono" style="margin-top:2px;">${esc(selectedRun.promptSent.method)} ${esc(selectedRun.promptSent.endpoint)} · model=${esc(selectedRun.modelUsed ?? selectedRun.modelRequested)}${selectedRun.fallbackTriggered ? ' (FALLBACK)' : ''} · ${selectedRun.durationMs}ms · ${selectedRun.dryRun ? 'DRY-RUN' : 'LIVE APPLIED'}${selectedRun.tokens ? ` · ~${selectedRun.tokens.total.toLocaleString()} in tok` : ''}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <span class="tag info" style="font-size:12px;padding:3px 8px;">API Requests Sent: ${selectedRun.requestsSent ?? 1}</span>
            <span class="tag ${selectedRun.ok ? 'good' : 'bad'}">${selectedRun.ok ? 'HTTP 200 OK' : 'FAILED'}</span>
          </div>
        </div>
        ${selectedRun.routing ? renderRoutingPipelineHtml(selectedRun.routing, selectedRun.modelUsed ?? selectedRun.modelRequested, selectedRun.durationMs) : ''}
        ${
          selectedRun.requestBreakdown && selectedRun.requestBreakdown.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:6px;font-size:12.5px;">
                ${selectedRun.requestBreakdown
                  .map(
                    (bp) => `<div style="padding:4px 8px;border-radius:4px;background:var(--well-bg);border:1px solid var(--border);">
                      <strong>Pass ${bp.pass}:</strong> ${esc(bp.purpose)} · <span class="mono">${esc(bp.model)}</span> · ~${bp.inputTokens.toLocaleString()} tok · ${bp.durationMs}ms
                    </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }

        <!-- 1. EXACT PROMPT SENT -->
        <div class="wiki-section" style="margin-top:0;">
          <div class="wiki-section-title">
            <span>1. Exact Prompt Sent to AI${selectedRun.tokens ? ` <span class="mono tiny muted" style="font-weight:500;">(~${selectedRun.tokens.total.toLocaleString()} tok: sys ${selectedRun.tokens.system.toLocaleString()}${selectedRun.tokens.tools > 0 ? ` · tools ${selectedRun.tokens.tools.toLocaleString()}` : ''}${selectedRun.tokens.wrap !== undefined ? ` · wrap ${selectedRun.tokens.wrap.toLocaleString()} · snap ${(selectedRun.tokens.snapshot ?? 0).toLocaleString()}` : ` · input ${selectedRun.tokens.input.toLocaleString()}`}${selectedRun.tokens.followupInput ? ` · pass2 ${selectedRun.tokens.followupInput.toLocaleString()}` : ''})</span>` : ''}</span>
            <button class="btn btn-xs" data-action="ailab-toggle-tools">${lab.showToolsJson ? 'Hide' : 'Show'} Tools JSON (${selectedRunToolCount})</button>
          </div>
          ${
            selectedRun.libraryLookup
              ? `<div class="tiny" style="margin-bottom:8px;padding:6px 8px;background:var(--soft-info-bg);border:1px solid var(--border);border-radius:4px;">
                  <strong>2-Pass Building Library Lookup:</strong> Requested <code>${esc(selectedRun.libraryLookup.requested.join(', '))}</code> → Loaded ${selectedRun.libraryLookup.returnedIds.length} dossier(s)${selectedRun.libraryLookup.notFound.length > 0 ? ` (missing: ${esc(selectedRun.libraryLookup.notFound.join(', '))})` : ''}.
                </div>`
              : ''
          }
          ${renderDividedPromptHtml(
            typeof selectedRun.promptSent.payload.system_instruction === 'string'
              ? selectedRun.promptSent.payload.system_instruction
              : '',
            typeof selectedRun.promptSent.payload.input === 'string'
              ? selectedRun.promptSent.payload.input
              : JSON.stringify(selectedRun.promptSent.payload.input ?? '', null, 2),
            selectedRun.promptSent.payload.questions,
            true
          )}
          ${
            lab.showToolsJson && selectedRun.promptSent.payload.tools
              ? `<div style="margin-top:10px;">
                  <div class="tiny muted" style="font-weight:700;margin-bottom:4px;font-size:12px;">TOOLS SENT (${selectedRunToolCount})</div>
                  <pre class="mono" style="margin:0;padding:12px 14px;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;white-space:pre-wrap;font-size:13px;line-height:1.5;max-height:360px;overflow:auto;">${esc(JSON.stringify(selectedRun.promptSent.payload.tools, null, 2))}</pre>
                </div>`
              : ''
          }
        </div>

        <!-- 2. EXACT AI REPLY -->
        <div class="wiki-section" style="margin-top:0;">
          <div class="wiki-section-title">
            <span>2. Exact AI Reply</span>
            <button class="btn btn-xs" data-action="ailab-toggle-raw">${lab.showRawJson ? 'Hide' : 'Show'} Raw SDK JSON</button>
          </div>
          ${selectedRun.error ? `<div class="callout bad" style="padding:8px 10px;border-radius:4px;background:var(--soft-danger-bg);color:var(--soft-danger-text);border:1px solid var(--danger-border);font-size:12px;margin-bottom:8px;"><strong>Error:</strong> ${esc(selectedRun.error)}</div>` : ''}
          ${
            selectedRun.mode !== 'decision' && selectedRun.mode !== 'smoke'
              ? selectedRun.reply.thoughts
                ? `<div style="margin-bottom:10px;padding:12px 14px;background:var(--soft-warning-bg, #fff8e6);border:1px solid var(--warning-border, #e0a800);border-radius:6px;">
                    <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-1);">AI Thought Process &amp; Calculations (Full)</div>
                    <div style="font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;color:var(--text-0);">${esc(selectedRun.reply.thoughts)}</div>
                  </div>`
                : selectedRun.ok
                ? `<div style="margin-bottom:10px;padding:8px 12px;background:var(--well-bg);border:1px dashed var(--border-strong);border-radius:6px;font-size:12.5px;color:var(--text-2);">
                    <strong>AI Thought Process:</strong> No thought summary was returned by the model for this call${selectedRun.thinkingLevel === 'minimal' ? ' (low-TPM minimal thinking used)' : ' (inspect <em>Show Raw SDK JSON</em> to confirm)'}.
                  </div>`
                : ''
              : ''
          }
          ${
            selectedRun.reply.text
              ? `<div style="margin-bottom:8px;">
                  <div class="tiny muted" style="font-weight:700;margin-bottom:3px;">PARSED TEXT REPLY</div>
                  <div style="padding:10px 12px;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;font-size:14px;line-height:1.55;white-space:pre-wrap;">${esc(selectedRun.reply.text)}</div>
                </div>`
              : selectedRun.ok && selectedRun.mode !== 'decision'
              ? `<div class="tiny muted" style="margin-bottom:8px;">(No text output returned)</div>`
              : ''
          }
          ${
            selectedRun.reply.toolCalls && selectedRun.reply.toolCalls.length > 0
              ? `<div style="margin-bottom:8px;">
                  <div class="tiny muted" style="font-weight:700;margin-bottom:4px;">PARSED TOOL CALLS (${selectedRun.reply.toolCalls.length})</div>
                  ${selectedRun.reply.toolCalls
                    .map(
                      (tc) => `<div style="padding:6px 8px;margin-bottom:4px;background:var(--input-bg);border:1px solid var(--border);border-radius:4px;">
                        <div class="mono" style="font-weight:700;font-size:12px;color:var(--primary-blue);">${esc(tc.name)}(...)</div>
                        <pre class="mono" style="margin:4px 0 0;white-space:pre-wrap;font-size:11px;">${esc(JSON.stringify(tc.arguments, null, 2))}</pre>
                      </div>`
                    )
                    .join('')}
                </div>`
              : ''
          }
          ${
            selectedRun.reply.decisionAnswers && selectedRun.reply.decisionAnswers.length > 0
              ? `<div style="margin-bottom:8px;">
                  <div class="tiny muted" style="font-weight:700;margin-bottom:4px;">DECISION API ANSWERS (${selectedRun.reply.decisionAnswers.length})</div>
                  <div class="table-wrap">
                    <table class="wiki-table">
                      <thead><tr><th>Question ID</th><th>Type</th><th>Value</th><th>Scores / Prob</th></tr></thead>
                      <tbody>
                        ${selectedRun.reply.decisionAnswers
                          .map(
                            (a) => `<tr>
                              <td class="mono"><strong>${esc(a.id)}</strong></td>
                              <td>${esc(a.type)}</td>
                              <td class="mono">${esc(a.choice ?? a.score ?? a.noul ?? a.value ?? '')}</td>
                              <td class="mono">${esc(a.scores ? JSON.stringify(a.scores) : typeof a.confidence === 'number' ? `conf=${a.confidence.toFixed(3)}` : typeof a.probability === 'number' ? a.probability.toFixed(3) : '—')}</td>
                            </tr>`
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                </div>`
              : ''
          }
          ${
            lab.showRawJson
              ? `<div>
                  <div class="tiny muted" style="font-weight:700;margin-bottom:3px;">RAW RESPONSE JSON (interaction.steps / result)</div>
                  <pre class="mono" style="margin:0;padding:8px;background:var(--input-bg);border:1px solid var(--border);border-radius:4px;white-space:pre-wrap;word-break:break-word;font-size:11px;max-height:320px;overflow:auto;">${esc(selectedRun.reply.rawJson)}</pre>
                </div>`
              : ''
          }
        </div>

        <!-- 3. EXACT RESULT -->
        <div class="wiki-section" style="margin-top:0;">
          <div class="wiki-section-title">
            <span>3. Exact Result (${selectedRun.dryRun ? 'Sandboxed Dry-Run' : 'Applied to Live Game'})</span>
          </div>
          <div style="padding:8px 10px;border-radius:4px;font-weight:700;font-size:13px;background:${selectedRun.ok ? 'var(--soft-success-bg)' : 'var(--soft-danger-bg)'};color:${selectedRun.ok ? 'var(--soft-success-text)' : 'var(--soft-danger-text)'};margin-bottom:${selectedRun.result.toolExecutions?.length || selectedRun.result.effects ? '8px' : '0'};">
            ${esc(selectedRun.result.summary)}
          </div>
          ${selectedRun.result.effects ? `<div style="margin-bottom:8px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;background:var(--well-bg);">${renderMessageEffectsHtml(selectedRun.result.effects)}</div>` : ''}
          ${(() => {
            const rawIn = typeof selectedRun.promptSent.payload.input === 'string' ? selectedRun.promptSent.payload.input : '';
            const idx = rawIn.indexOf('\nDATA:');
            if (idx >= 0) {
              try {
                const parsed = JSON.parse(rawIn.slice(idx + '\nDATA:'.length)) as { bom?: unknown[] };
                if (Array.isArray(parsed.bom) && parsed.bom.length > 1) {
                  return `<div style="margin-bottom:10px;"><div class="tiny muted" style="font-weight:700;text-transform:uppercase;margin-bottom:4px;">24h Supply-Chain BOM &amp; Make-vs-Buy Calculations</div>${renderBomTableHtml(parsed.bom)}</div>`;
                }
              } catch {
                // ignore
              }
            }
            return '';
          })()}
          ${(() => {
            const planCall = selectedRun.reply.toolCalls?.find((tc) => tc.name === 'update_long_term_plan');
            const rs = typeof planCall?.arguments?.reasoningSummary === 'string' ? planCall.arguments.reasoningSummary : '';
            const opts = Array.isArray(planCall?.arguments?.optionsConsidered)
              ? planCall!.arguments.optionsConsidered.map((x) => String(x))
              : [];
            if (!rs && opts.length === 0) return '';
            return `<div style="margin-bottom:10px;padding:12px 14px;border:1px solid var(--border);border-radius:6px;background:var(--soft-info-bg);font-size:13.5px;line-height:1.55;">
              <div style="font-weight:700;margin-bottom:6px;">Strategic Reasoning Chosen by AI</div>
              ${opts.length > 0 ? `<div style="margin-bottom:6px;"><strong>Options Compared:</strong><ul style="margin:4px 0 0 18px;padding:0;">${opts.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></div>` : ''}
              ${rs ? `<div><strong>Why This Plan Won:</strong> ${esc(rs)}</div>` : ''}
            </div>`;
          })()}
          ${
            selectedRun.result.toolExecutions && selectedRun.result.toolExecutions.length > 0
              ? `<div class="table-wrap">
                  <table class="wiki-table" style="font-size:13px;">
                    <thead><tr><th>Tool</th><th>Status</th><th>Mode</th><th>Outcome</th></tr></thead>
                    <tbody>
                      ${selectedRun.result.toolExecutions
                        .map(
                          (te) => `<tr>
                            <td class="mono"><strong>${esc(te.name)}</strong></td>
                            <td><span class="tag ${te.ok ? 'good' : 'bad'}">${te.ok ? 'OK' : 'REJECTED'}</span></td>
                            <td>${te.dryRun ? 'Dry-Run' : 'Live'}</td>
                            <td>${esc(te.ok ? te.summary ?? 'Executed' : te.reason ?? 'Failed')}</td>
                          </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : ''
          }
        </div>
      </div>
    `
    : `<div class="wiki-section" style="margin-top:0;padding:36px 18px;text-align:center;">
        <h3 style="margin-bottom:6px;">No Experiment Selected</h3>
        <div class="muted" style="font-size:13px;">Choose a mode and condition on the left, then click <strong>Run Experiment</strong> (or <strong>Test Route (Decision-2)</strong> / <strong>Send Test DM</strong> below) to inspect Step 1 Decision-2 routing, Step 2 prompts &amp; replies, and Step 3 results.</div>
      </div>`;

  const isDmSetup = lab.mode === 'dm' || lab.condition === 'PLAYER_DM_RECEIVED';

  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <!-- Top Server Status & Smoke Test Bar -->
      <div class="panel">
        <div class="panel-header" style="flex-wrap:wrap;gap:8px;">
          <div>
            <div class="panel-title">AI Experiential Testing Lab</div>
            <div class="panel-sub">Inspect Step 1 Decision-2 DM routing, exact prompts, Gemma 4 / Flash Lite replies, and tool execution results.</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${statusBadge}
            <button class="btn btn-sm" data-action="ailab-toggle-all-tools">${lab.showAllToolsTable ? 'Hide' : 'Show'} All Tools (${AI_TOOL_DECLARATIONS.length})</button>
            <button class="btn btn-sm" data-action="ailab-refresh-status">Refresh Status</button>
            <button class="btn btn-sm" data-action="ailab-smoke-test" ${lab.running ? 'disabled' : ''}>Run Smoke Test (/api/ai/test)</button>
            <button class="btn btn-sm btn-primary" data-action="ai-lab-run-batch-10" ${lab.running ? 'disabled' : ''}>Run ${DEFAULT_AI_BATCH_SIZE}-Company 2-Pass Batch</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:16px;padding:10px 14px;background:var(--well-bg);border-top:1px solid var(--border);font-size:12px;align-items:center;">
          <div><span class="muted">Key Source:</span> <strong class="mono">${esc(st?.keySource ?? 'none')}</strong></div>
          <div><span class="muted">Masked Key:</span> <strong class="mono">${esc(st?.keyMask ?? '—')}</strong></div>
          <div><span class="muted">Router:</span> <strong class="mono">${esc(st?.fastModel ?? 'gemini-decision-2')}</strong></div>
          <div><span class="muted">Planner / Complex DM:</span> <strong class="mono">${esc(st?.plannerModel ?? 'gemini-3.5-flash-lite')}</strong></div>
          <div><span class="muted">Simple DM:</span> <strong class="mono">gemma-4-26b-a4b-it</strong></div>
          <div>${smokeHtml}</div>
        </div>
      </div>
      ${lab.showAllToolsTable ? renderAllToolsTableHtml() : ''}
      ${renderBatchRunTracesHtml(lab.batchTraces, { selectedRunId: lab.selectedBatchTraceId ?? undefined })}
      ${renderDailyQueueTimelineHtml(s.aiCompanies?.[lab.partnerId] ?? null)}
      ${renderAiInsightHtml(
        s.aiCompanies?.[lab.partnerId]?.lastInsight,
        `Live Deep Thoughts & 24h Calculations — ${s.aiCompanies?.[lab.partnerId]?.name ?? lab.partnerId}`,
        true
      )}

      <!-- Main Split Layout -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%, 340px), 1fr));gap:12px;align-items:start;">
        <!-- Left Controls + Prompt Builder -->
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="panel">
            <div class="panel-header">
              <div class="panel-title">Experiment Setup</div>
              <span class="tiny muted">${lab.dryRun ? 'Safe Dry-Run' : '⚠ Live State'}</span>
            </div>
            <div style="padding:12px;display:flex;flex-direction:column;gap:10px;">
              <div class="field">
                <label>Test Mode</label>
                <select data-ailab="mode">
                  <option value="planner" ${lab.mode === 'planner' ? 'selected' : ''}>Planner (Interactions API + Tools)</option>
                  <option value="decision" ${lab.mode === 'decision' ? 'selected' : ''}>Fast Triage (Decisions API)</option>
                  <option value="dm" ${lab.mode === 'dm' ? 'selected' : ''}>DM Negotiation (Two-Tier Router + Reply)</option>
                  <option value="batch" ${lab.mode === 'batch' ? 'selected' : ''}>Multi-Condition Batch (5 Runs)</option>
                </select>
              </div>

              ${
                isDmSetup
                  ? `<div class="field">
                      <label>DM Routing Pipeline (Step 1 → Step 2)</label>
                      <select data-ailab="dmRouteMode">
                        <option value="auto" ${lab.dmRouteMode === 'auto' ? 'selected' : ''}>Auto (Decision-2 → Gemma 4 26B Simple OR Flash 3.5 Complex)</option>
                        <option value="force_simple_gemma" ${lab.dmRouteMode === 'force_simple_gemma' ? 'selected' : ''}>Force Simple (Gemma 4 26B · ~1.2k tok · 1 Step)</option>
                        <option value="force_complex_flash" ${lab.dmRouteMode === 'force_complex_flash' ? 'selected' : ''}>Force Complex (Gemini 3.5 Flash Lite → 3.1 Fallback)</option>
                      </select>
                    </div>`
                  : ''
              }

              <div class="form-row" style="margin-bottom:0;">
                <div class="field">
                  <label>Rival Company</label>
                  <select data-ailab="partnerId">
                    ${partners.map((p) => `<option value="${esc(p.id)}" ${lab.partnerId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                  </select>
                </div>
                ${
                  lab.mode !== 'batch' && lab.mode !== 'dm'
                    ? `<div class="field">
                        <label>Condition Preset</label>
                        <select data-ailab="condition">
                          ${Object.entries(CONDITION_LABELS)
                            .map(([k, lbl]) => `<option value="${k}" ${lab.condition === k ? 'selected' : ''}>${esc(lbl)}</option>`)
                            .join('')}
                        </select>
                      </div>`
                    : ''
                }
              </div>

              <div class="form-row" style="margin-bottom:0;">
                <div class="field">
                  <label>Economy Override</label>
                  <select data-ailab="economyOverride">
                    <option value="live" ${lab.economyOverride === 'live' ? 'selected' : ''}>Use Live (${esc(s.economyPhase)})</option>
                    <option value="recession" ${lab.economyOverride === 'recession' ? 'selected' : ''}>Recession</option>
                    <option value="normal" ${lab.economyOverride === 'normal' ? 'selected' : ''}>Normal</option>
                    <option value="boom" ${lab.economyOverride === 'boom' ? 'selected' : ''}>Boom</option>
                  </select>
                </div>
                <div class="field">
                  <label>Cash Override ($)</label>
                  <input type="number" data-ailab-input="cashOverride" value="${esc(lab.cashOverride)}" placeholder="Live balance" min="0" />
                </div>
              </div>

              ${
                lab.mode !== 'decision'
                  ? `<div class="form-row" style="margin-bottom:0;">
                      <div class="field">
                        <label>${isDmSetup ? 'Planner Model (non-DM / fallback ref)' : 'Planner Model'}</label>
                        <select data-ailab="plannerModel">
                          <option value="gemini-3.5-flash-lite" ${lab.plannerModel === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite</option>
                          <option value="gemini-3.1-flash-lite" ${lab.plannerModel === 'gemini-3.1-flash-lite' ? 'selected' : ''}>gemini-3.1-flash-lite</option>
                          <option value="gemma-4-26b-a4b-it" ${lab.plannerModel === 'gemma-4-26b-a4b-it' ? 'selected' : ''}>gemma-4-26b-a4b-it (Compact ≤10k)</option>
                          <option value="gemma-4-31b-it" ${lab.plannerModel === 'gemma-4-31b-it' ? 'selected' : ''}>gemma-4-31b-it (Compact ≤10k)</option>
                        </select>
                      </div>
                      <div class="field">
                        <label>Thinking Level</label>
                        <select data-ailab="thinkingLevel">
                          <option value="minimal" ${lab.thinkingLevel === 'minimal' ? 'selected' : ''}>minimal</option>
                          <option value="low" ${lab.thinkingLevel === 'low' ? 'selected' : ''}>low</option>
                          <option value="medium" ${lab.thinkingLevel === 'medium' ? 'selected' : ''}>medium</option>
                          <option value="high" ${lab.thinkingLevel === 'high' ? 'selected' : ''}>high</option>
                        </select>
                      </div>
                    </div>`
                  : ''
              }

              <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:12px;">
                <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" data-ailab-check="dryRun" ${lab.dryRun ? 'checked' : ''} />
                  Dry-Run (no live state changes)
                </label>
                ${
                  lab.mode !== 'decision'
                    ? `<label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-ailab-check="includeTools" ${lab.includeTools ? 'checked' : ''} />
                        Include Tools (${preview.activeTools.length})
                      </label>
                      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-ailab-check="preferFallback" ${lab.preferFallback ? 'checked' : ''} />
                        Force Fallback
                      </label>`
                    : ''
                }
              </div>

              ${
                lab.mode !== 'batch'
                  ? `<div style="display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--border);padding-top:10px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span style="font-size:13px;font-weight:700;">PROMPT PREVIEW ${lab.promptDirty ? '(CUSTOMIZED)' : '(DIVIDED)'}</span>
                        <div style="display:flex;gap:6px;">
                          <button class="btn btn-xs" data-action="ailab-toggle-prompt-view">${lab.promptViewMode === 'divided' ? 'Edit Raw Text' : 'Readable Sections'}</button>
                          <button class="btn btn-xs" data-action="ailab-reset-prompt">Reset</button>
                        </div>
                      </div>
                      ${
                        preview.routerPreview
                          ? `<details style="border:1px solid var(--primary-blue);border-radius:6px;background:var(--soft-info-bg);overflow:hidden;">
                              <summary style="padding:8px 12px;cursor:pointer;font-size:13px;font-weight:700;display:flex;justify-content:space-between;align-items:center;gap:6px;">
                                <span>Step 1 Router (gemini-decision-2) → Simple ~${preview.routerPreview.simpleCompareTokens.toLocaleString()} tok vs Complex ~${preview.routerPreview.complexCompareTokens.toLocaleString()} tok</span>
                                <span class="mono" style="font-size:12px;">~${(estimateTokens(preview.routerPreview.input) + estimateTokens(preview.routerPreview.questions)).toLocaleString()} tok</span>
                              </summary>
                              <div style="padding:8px 12px;background:var(--card-bg);border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px;">
                                <pre class="mono" style="margin:0;font-size:12px;white-space:pre-wrap;">${esc(preview.routerPreview.input)}</pre>
                                <pre class="mono" style="margin:0;font-size:11.5px;white-space:pre-wrap;color:var(--text-2);">${esc(JSON.stringify(preview.routerPreview.questions, null, 2))}</pre>
                              </div>
                            </details>`
                          : ''
                      }
                      ${(() => {
                        const sysT = lab.mode !== 'decision' ? estimateTokens(lab.customSystemPrompt) : 0;
                        const userT = estimateTokens(lab.customUserPrompt);
                        const toolsT =
                          lab.mode === 'decision'
                            ? estimateTokens(DEFAULT_DECISION_QUESTIONS)
                            : lab.includeTools
                            ? estimateTokens(preview.activeTools)
                            : 0;
                        const totalT = sysT + userT + toolsT;
                        const activeModel = lab.preferFallback ? lab.fallbackModel : lab.plannerModel;
                        const compactBadge = preview.isSimpleGemmaPreview
                          ? ` <span class="tag good" style="font-size:10.5px;padding:1px 6px;margin-left:6px;">Simple Gemma 26B (Low-TPM)</span>`
                          : lab.mode !== 'decision' && isGemma4Model(activeModel)
                          ? ` <span class="tag ${totalT <= 10000 ? 'good' : 'warn'}" style="font-size:10.5px;padding:1px 6px;margin-left:6px;">Gemma 4 Compact${totalT <= 10000 ? ' ≤10k' : ' >10k'}</span>`
                          : '';
                        return `<div class="mono" style="padding:8px 10px;background:var(--well-bg);border:1px solid var(--border);border-radius:6px;color:var(--text-1);font-size:13px;">Est. Step 2 input: <strong>~${totalT.toLocaleString()} tokens</strong>${compactBadge} (sys ${sysT.toLocaleString()} · input ${userT.toLocaleString()} · ${lab.mode === 'decision' ? 'questions' : `tools (${preview.activeTools.length})`} ${toolsT.toLocaleString()})</div>`;
                      })()}
                      ${
                        lab.promptViewMode === 'divided'
                          ? renderDividedPromptHtml(
                              lab.mode !== 'decision' ? lab.customSystemPrompt : '',
                              lab.customUserPrompt,
                              lab.mode === 'decision' ? DEFAULT_DECISION_QUESTIONS : undefined,
                              false
                            )
                          : `${
                              lab.mode !== 'decision'
                                ? `<textarea data-ailab-input="customSystemPrompt" rows="6" style="width:100%;font-family:var(--font-mono);font-size:13.5px;line-height:1.5;padding:10px;border-radius:6px;border:1px solid var(--border-strong);background:var(--input-bg);color:var(--text-0);resize:vertical;">${esc(lab.customSystemPrompt)}</textarea>`
                                : ''
                            }
                            <textarea data-ailab-input="customUserPrompt" rows="8" style="width:100%;font-family:var(--font-mono);font-size:13.5px;line-height:1.5;padding:10px;border-radius:6px;border:1px solid var(--border-strong);background:var(--input-bg);color:var(--text-0);resize:vertical;">${esc(lab.customUserPrompt)}</textarea>`
                      }
                    </div>`
                  : `<div class="tiny muted" style="padding:8px;background:var(--well-bg);border-radius:4px;">Batch runs 5 sequential tests: Idle Plot, Fair Contract, Overpriced Contract, Decision Triage (Fair Contract), and Player DM.</div>`
              }

              ${
                lab.running
                  ? renderAiLoadingCardHtml(
                      'Running AI Analysis',
                      `${lab.statusMessage || `Thinking with ${lab.plannerModel} (${lab.thinkingLevel})...`}`,
                      lab.mode === 'decision'
                        ? ['Reading Live State', 'Evaluating Questions', 'Scoring Route Confidence']
                        : ['Auditing 24h BOM', 'Evaluating Upgrades & Robots', 'Comparing A / B / C Routes', 'Building 1–4h Queue']
                    )
                  : ''
              }
              <button class="btn btn-primary" data-action="ailab-run" ${lab.running ? 'disabled' : ''} style="width:100%;height:42px;font-weight:700;font-size:14px;">
                ${lab.running ? '<span class="ai-btn-spinner"></span>Running Experiment...' : lab.mode === 'batch' ? 'Run All 5 Conditions' : 'Run Experiment'}
              </button>
              <div style="text-align:center;font-size:13px;color:var(--text-2);">${esc(lab.statusMessage)}</div>
            </div>
          </div>

          <!-- Direct Messaging Quick Tester -->
          <div class="panel">
            <div class="panel-header" style="flex-wrap:wrap;gap:6px;">
              <div class="panel-title">Direct Messaging Tester</div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="tag ${lab.dryRun ? 'info' : 'warn'}" style="font-size:11px;">${lab.dryRun ? 'Sandbox (Multi-Turn Memory)' : 'Live Inbox'}</span>
                ${lab.dmTranscript.length > 0 ? `<button class="btn btn-xs" data-action="ailab-clear-dm">Clear Chat</button>` : ''}
              </div>
            </div>
            <div style="padding:12px;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Hey there! How is business going today?">[Simple] Greeting</button>
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Thanks for the quick update! Glad we are good partners.">[Simple] Thanks</button>
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Can we set up a recurring bulk supply deal at 4% below Exchange spot price?">[Complex] Bulk Deal</button>
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Calculate exactly how much you will make over the next 8 hours from your currently active plots only.">[Complex] Exact 8h Profit</button>
              </div>
              <textarea data-ailab-input="dmMessage" rows="2" placeholder="Write a direct message to test Step 1 Decision-2 routing + Step 2 reply..." style="width:100%;font-size:14px;line-height:1.45;padding:9px 11px;border-radius:6px;border:1px solid var(--border-strong);background:var(--input-bg);color:var(--text-0);resize:vertical;">${esc(lab.dmMessage)}</textarea>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn" data-action="ailab-test-dm-route" ${lab.running ? 'disabled' : ''} style="flex:1;min-width:160px;height:38px;font-weight:700;font-size:13px;">Test Route (Decision-2)</button>
                <button class="btn btn-primary" data-action="ailab-send-dm" ${lab.running ? 'disabled' : ''} style="flex:1;min-width:150px;height:38px;font-weight:700;font-size:13.5px;">${lab.running ? '<span class="ai-btn-spinner"></span>Thinking...' : 'Send Test DM'}</button>
              </div>
              ${
                lab.running
                  ? renderAiLoadingCardHtml(
                      `${partners.find((p) => p.id === lab.partnerId)?.name ?? 'AI'} is thinking`,
                      lab.statusMessage || 'Analyzing BOM, upgrade ROI, and crafting reply...',
                      ['Reading DM Context', 'Auditing BOM & Upgrades', 'Drafting Action Plan']
                    )
                  : ''
              }
              ${
                lab.dmTranscript.length > 0
                  ? `<div style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto;padding:8px;background:var(--well-bg);border:1px solid var(--border);border-radius:6px;">
                      ${lab.dmTranscript
                        .map(
                          (m) => `<div style="align-self:${m.from === 'player' ? 'flex-end' : 'flex-start'};max-width:90%;padding:9px 12px;border-radius:8px;background:${m.from === 'player' ? 'var(--primary-blue)' : m.ok ? 'var(--card-bg)' : 'var(--soft-danger-bg)'};color:${m.from === 'player' ? '#fff' : 'var(--text-0)'};border:1px solid ${m.from === 'player' ? 'transparent' : 'var(--border)'};font-size:14px;line-height:1.5;">
                            <div style="font-size:11px;opacity:0.88;margin-bottom:4px;font-weight:700;display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
                              <span>${m.from === 'player' ? 'You' : esc(m.partnerName)} · ${esc(m.timestamp)}${m.from === 'ai' && m.requestsSent ? ` · ${m.requestsSent} req${m.requestsSent > 1 ? 's' : ''}` : ''}${m.from === 'ai' && m.tokens ? ` · ~${m.tokens.toLocaleString()} tok` : ''}</span>
                              ${m.from === 'ai' && m.routeLabel ? `<span class="tag info" style="font-size:10px;padding:1px 5px;">${esc(m.routeLabel)}</span>` : ''}
                            </div>
                            <div style="white-space:pre-wrap;word-break:break-word;">${esc(m.text)}</div>
                            ${m.from === 'ai' ? renderMessageEffectsHtml(m.effects) : ''}
                            ${
                              m.from === 'ai' && m.thoughts
                                ? `<details style="margin-top:6px;border-top:1px dashed var(--border-strong);padding-top:5px;">
                                    <summary style="cursor:pointer;font-size:12px;font-weight:700;color:var(--primary-blue);">View AI Thought Before Replying</summary>
                                    <div style="margin-top:4px;font-size:12.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word;color:var(--text-1);">${esc(m.thoughts)}</div>
                                  </details>`
                                : ''
                            }
                          </div>`
                        )
                        .join('')}
                    </div>`
                  : `<div style="font-size:13px;color:var(--text-2);padding:8px;text-align:center;border:1px dashed var(--border);border-radius:6px;">Send a test DM above (or test Step 1 routing alone) to see how ${esc(partners.find((p) => p.id === lab.partnerId)?.name ?? 'this rival')} classifies and answers.</div>`
              }
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <div class="panel-title">Run History (${lab.runs.length})</div>
              <button class="btn btn-xs" data-action="ailab-clear-history">Clear</button>
            </div>
            <div style="padding:8px;display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto;">
              ${historyHtml}
            </div>
          </div>
        </div>

        <!-- Right Trace Inspector -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">Trace Inspector — Prompt, Reply &amp; Result</div>
          </div>
          <div style="padding:12px;display:flex;flex-direction:column;gap:12px;">
            ${
              lab.running
                ? renderAiLoadingCardHtml(
                    'Analyzing Live Experiment Trace',
                    lab.statusMessage || `Executing ${lab.mode} request with ${lab.plannerModel}...`,
                    ['Sending Unified Prompt', 'Auditing 24h BOM', 'Evaluating Upgrade ROI', 'Collecting Tool Actions']
                  )
                : ''
            }
            ${inspectorHtml}
          </div>
        </div>
      </div>
    </div>
  `;
}
