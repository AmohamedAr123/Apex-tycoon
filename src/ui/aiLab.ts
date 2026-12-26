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
  GENERAL_GAME_MECHANICS_PROMPT,
} from '../ai/controller';
import { buildCompactAiSnapshot } from '../ai/snapshot';
import { AI_TOOL_CATEGORIES, AI_TOOL_DECLARATIONS, executeAiTool } from '../ai/tools';
import type {
  AiCompanyState,
  AiPlannerModel,
  AiThinkingLevel,
  DecisionAnswer,
  DecisionQuestion,
} from '../ai/types';
import { RESOURCES } from '../data/catalog';
import { getSpotPrice } from '../sim/engine';
import type { AiMessageEffect, EconomyPhase, GameState } from '../types';

export type AiLabMode = 'planner' | 'decision' | 'dm' | 'batch';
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
  effects?: AiMessageEffect;
}

export interface PersistedAiLabState {
  version: 1;
  mode: AiLabMode;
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
  dmTranscript: AiLabDmEntry[];
  runs: AiLabRunRecord[];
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
  return {
    version: 1,
    mode: lab.mode,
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
    dmTranscript: lab.dmTranscript.slice(-60),
    runs: trimmedRuns,
  };
}

export function hydrateAiLabState(lab: AiLabState, saved: unknown): void {
  if (!saved || typeof saved !== 'object') return;
  const p = saved as Partial<PersistedAiLabState>;
  if (p.mode === 'planner' || p.mode === 'decision' || p.mode === 'dm' || p.mode === 'batch') {
    lab.mode = p.mode;
  }
  if (typeof p.condition === 'string' && p.condition in CONDITION_LABELS) {
    lab.condition = p.condition as AiLabCondition;
  }
  if (typeof p.partnerId === 'string' && p.partnerId) lab.partnerId = p.partnerId;
  if (
    p.plannerModel === 'gemini-3.5-flash-lite' ||
    p.plannerModel === 'gemini-3.1-flash-lite' ||
    p.plannerModel === 'gemini-2.5-flash'
  ) {
    lab.plannerModel = p.plannerModel;
  }
  if (
    p.fallbackModel === 'gemini-3.5-flash-lite' ||
    p.fallbackModel === 'gemini-3.1-flash-lite' ||
    p.fallbackModel === 'gemini-2.5-flash'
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
  lab.selectedRunId =
    typeof p.selectedRunId === 'string' && lab.runs.some((r) => r.id === p.selectedRunId)
      ? p.selectedRunId
      : lab.runs[0]?.id ?? null;
  lab.promptDirty = false;
  if (lab.runs.length > 0 || lab.dmTranscript.length > 0) {
    lab.statusMessage = `Loaded ${lab.runs.length} saved run(s) & ${lab.dmTranscript.length} DM message(s).`;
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
  runs: AiLabRunRecord[];
  showAllToolsTable: boolean;
  showToolsJson: boolean;
  showRawJson: boolean;
}

export function createAiLabState(): AiLabState {
  return {
    status: null,
    lastSmokeTest: null,
    mode: 'planner',
    condition: 'DAILY_STRATEGIC_REVIEW',
    partnerId: 'verdant',
    plannerModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-3.1-flash-lite',
    thinkingLevel: 'medium',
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
    runs: [],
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
  global: 'Global Economy & Season',
  company: 'Company Identity, Cash, Debt & Memory',
  planningSummary: 'Planning Summary (Idle/Empty Plots & Top Recipes)',
  activeForecast8h: 'Active 8h Forecast (Exact Running Jobs & Profit Ground Truth)',
  buildingCatalog: 'Owned Building Catalog (Full Costs, Inputs & Conditional Profit)',
  idleRunQuotes: 'Deduplicated 2h/4h/6h Pre-Production Quotes (Keyed Once per Idle Type & Level)',
  buildingLibraryAvailable: 'On-Demand Specialty Building Library Index',
  plots: 'Physical Plots (Links to idleRunQuotes via quoteKey When Idle)',
  inventory: 'Current Inventory Stock',
  prices: 'Spot Prices (Relevant Neighborhood)',
  marketOpportunities: 'Market Opportunities',
  evaluatedContracts: 'Evaluated Incoming Contracts (Win-Win / Fair / Loss)',
  outgoingContracts: 'Outgoing Contracts Sent by This Company',
  ecosystemPeers: 'Ecosystem Peers (Player & Rival Companies)',
  recentDms: 'Recent Player DMs (Last 14 Turns)',
  olderDmMemory: 'Earlier DM Memory (Key Highlights Before Last 14 Turns)',
  recentPeerDms: 'Recent Peer DMs',
  strategicContext: 'Active Strategic Plan & Unlocks',
};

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

export function buildLabPromptPreview(s: GameState, lab: AiLabState): { systemPrompt: string; userPrompt: string } {
  const company = ensurePartnerId(s, lab);
  if (!company) {
    return { systemPrompt: '', userPrompt: 'No AI rival companies found in state.' };
  }
  const { simState, simCompany, eventName } = cloneStateForCondition(
    s,
    company.id,
    lab.mode === 'dm' ? 'PLAYER_DM_RECEIVED' : lab.condition,
    lab.dmMessage,
    lab.economyOverride,
    lab.cashOverride,
    lab.dmTranscript
  );
  const snapshot = buildCompactAiSnapshot(simState, simCompany);
  const systemPrompt = GENERAL_GAME_MECHANICS_PROMPT;

  if (lab.mode === 'decision') {
    return {
      systemPrompt: '(Decisions API uses structured questions instead of system_instruction)',
      userPrompt: JSON.stringify({ events: [eventName], snapshot }, null, 2),
    };
  }

  const isDm = lab.mode === 'dm' || lab.condition === 'PLAYER_DM_RECEIVED';
  const userPrompt = isDm
    ? `Event: PLAYER_DM_RECEIVED\nPlayer DM: "${lab.dmMessage}"\nCheck inventory, activeForecast8h, plots, evaluatedContracts, recentDms (last 14 turns), and olderDmMemory FIRST. Reply honestly in-character via send_dm(targetCompanyId="player", message=...) — NEVER promise quantities/timelines you do not have or cannot produce now, and quote profit STRICTLY from activeForecast8h.\nSnapshot: ${JSON.stringify(snapshot)}`
    : `Events: ${eventName}\nExecute your full coordinated 4–6h plan in ONE request: audit cash/plots/activeForecast8h/contracts, compare 2–3 strategic options, verify exact cost2h/cost4h/cost6h via idleRunQuotes[plot.quoteKey] on IDLE plots only, batch all tool calls (NEVER tiny 1-min batches), call lookup_building_library ONLY if constructing an unowned building, and record optionsConsidered + reasoningSummary in update_long_term_plan.\nSnapshot: ${JSON.stringify(snapshot)}`;

  return { systemPrompt, userPrompt };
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
  const snapshot = buildCompactAiSnapshot(simState, simCompany);
  const t0 = performance.now();

  if (opts.mode === 'decision') {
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

    const rec: AiLabRunRecord = {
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
    return rec;
  }

  // Planner / DM mode (stateless Interactions API)
  const defaultSystem = GENERAL_GAME_MECHANICS_PROMPT;

  const isDm = opts.mode === 'dm' || effectiveCondition === 'PLAYER_DM_RECEIVED';
  const defaultUser = isDm
    ? `Event: PLAYER_DM_RECEIVED\nPlayer DM: "${lab.dmMessage}"\nCheck inventory, activeForecast8h, plots, evaluatedContracts, recentDms (last 14 turns), and olderDmMemory FIRST. Reply honestly in-character via send_dm(targetCompanyId="player", message=...) — NEVER promise quantities/timelines you do not have or cannot produce now, and quote profit STRICTLY from activeForecast8h.\nSnapshot: ${JSON.stringify(snapshot)}`
    : `Events: ${eventName}\nExecute your full coordinated 4–6h plan in ONE request: audit cash/plots/activeForecast8h/contracts, compare 2–3 strategic options, verify exact cost2h/cost4h/cost6h via idleRunQuotes[plot.quoteKey] on IDLE plots only, batch all tool calls (NEVER tiny 1-min batches), call lookup_building_library ONLY if constructing an unowned building, and record optionsConsidered + reasoningSummary in update_long_term_plan.\nSnapshot: ${JSON.stringify(snapshot)}`;

  const systemInstruction = opts.useCustomPrompt && lab.customSystemPrompt.trim()
    ? lab.customSystemPrompt.trim()
    : defaultSystem;
  const userInput = opts.useCustomPrompt && lab.customUserPrompt.trim()
    ? lab.customUserPrompt.trim()
    : defaultUser;

  const toolsPayload = lab.includeTools ? AI_TOOL_DECLARATIONS : undefined;
  const reqPayload: Record<string, unknown> = {
    input: userInput,
    system_instruction: systemInstruction,
    thinking_level: lab.thinkingLevel,
    planner_model: lab.plannerModel,
    fallback_model: lab.fallbackModel,
    preferFallback: lab.preferFallback,
    store: false,
  };
  if (toolsPayload) reqPayload.tools = toolsPayload;

  const sysTok = estimateTokens(systemInstruction);
  const inputTok = estimateTokens(userInput);
  const toolsTok = toolsPayload ? estimateTokens(toolsPayload) : 0;

  const pass1T0 = performance.now();
  let res = await callPlannerBrain({
    input: userInput,
    system_instruction: systemInstruction,
    tools: toolsPayload,
    thinking_level: lab.thinkingLevel,
    planner_model: lab.plannerModel,
    fallback_model: lab.fallbackModel,
    preferFallback: lab.preferFallback,
  });
  const pass1DurationMs = Math.round(performance.now() - pass1T0);
  const requestBreakdown: AiLabRequestPass[] = [
    {
      pass: 1,
      endpoint: '/api/ai/plan',
      model: res.modelUsed ?? (lab.preferFallback ? lab.fallbackModel : lab.plannerModel),
      inputTokens: sysTok + inputTok + toolsTok,
      durationMs: pass1DurationMs,
      purpose: isDm ? 'DM Analysis & Reply' : 'Strategic Plan & Tool Batch',
    },
  ];
  const combinedThoughts: string[] = res.thoughts ? [res.thoughts] : [];

  const toolExecutions: AiLabToolExecution[] = [];
  const allToolCalls: PlanToolCall[] = [...(res.toolCalls ?? [])];
  const lookupRequested: string[] = [];
  const lookupBuildings: Record<string, unknown> = {};
  const lookupNotFound: string[] = [];
  const pass1Summaries: string[] = [];
  let followupInputTok = 0;

  const execState = lab.dryRun ? simState : baseState;
  const execCompany = lab.dryRun ? simCompany : realCompany;
  const beforeMem = captureCompanyMemorySnapshot(execCompany);
  const executedActions: string[] = [];

  if (res.ok && res.toolCalls.length > 0) {
    for (const tc of res.toolCalls) {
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

    // Bounded 2-pass stateless lookup loop (max 1 lean follow-up call without duplicating the full snapshot!)
    if (Object.keys(lookupBuildings).length > 0) {
      const followupContext = {
        companyId: execCompany.id,
        companyName: execCompany.name,
        cashNow: Math.round(execCompany.cash),
        emptyPlotIndices: execCompany.plots.filter((p) => !p.buildingType).map((p) => p.index),
        idlePlotIndices: execCompany.plots.filter((p) => p.buildingType && !p.construction && !p.production && !p.retail).map((p) => p.index),
        pass1Executed: pass1Summaries,
        lookupResult: { buildings: lookupBuildings, notFound: lookupNotFound },
      };
      const followupPrompt =
        `Pass 2 (finish plan — do NOT repeat pass1Executed actions and do NOT call lookup_building_library again).\n` +
        `Use lookupResult to construct any chosen unowned building(s), fill remaining idle plots for 2–6h, or update_long_term_plan.\n` +
        `Context: ${JSON.stringify(followupContext)}`;
      followupInputTok = estimateTokens(followupPrompt);
      const pass2T0 = performance.now();
      const res2 = await callPlannerBrain({
        input: followupPrompt,
        system_instruction: systemInstruction,
        tools: toolsPayload,
        thinking_level: lab.thinkingLevel,
        planner_model: lab.plannerModel,
        fallback_model: lab.fallbackModel,
        preferFallback: lab.preferFallback,
      });
      const pass2DurationMs = Math.round(performance.now() - pass2T0);
      requestBreakdown.push({
        pass: 2,
        endpoint: '/api/ai/plan',
        model: res2.modelUsed ?? (lab.preferFallback ? lab.fallbackModel : lab.plannerModel),
        inputTokens: sysTok + followupInputTok + toolsTok,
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

  const totalTok = sysTok + inputTok + toolsTok + followupInputTok;
  const rec: AiLabRunRecord = {
    id: `RUN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toLocaleTimeString(),
    label: `${opts.mode === 'dm' ? 'DM' : 'Plan'}: ${CONDITION_LABELS[effectiveCondition]}`,
    mode: opts.mode,
    condition: effectiveCondition,
    partnerId: realCompany.id,
    partnerName: realCompany.name,
    modelRequested: lab.preferFallback ? lab.fallbackModel : lab.plannerModel,
    modelUsed: res.modelUsed,
    fallbackTriggered: res.fallbackTriggered,
    thinkingLevel: lab.thinkingLevel,
    dryRun: lab.dryRun,
    durationMs,
    ok: res.ok,
    error: res.error,
    requestsSent: requestBreakdown.length,
    requestBreakdown,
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
      total: totalTok,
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
  return rec;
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
      lab.statusMessage = `Sending ${lab.mode} request to ${lab.mode === 'decision' ? 'gemini-decision-2' : lab.preferFallback ? lab.fallbackModel : lab.plannerModel}...`;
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
  lab.statusMessage = `Sending test DM to ${company.name}...`;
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
      effects: rec.result.effects,
    });
    if (lab.dmTranscript.length > 60) lab.dmTranscript = lab.dmTranscript.slice(-60);
    lab.statusMessage = rec.ok
      ? `DM reply received from ${company.name} in ${rec.durationMs}ms.`
      : `DM failed: ${rec.error ?? 'Unknown error'}`;
  } catch (err) {
    lab.statusMessage = `DM Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    lab.running = false;
    onProgress();
  }
}

export function renderAiLabTab(s: GameState, lab: AiLabState): string {
  ensurePartnerId(s, lab);
  if (!lab.promptDirty) {
    const preview = buildLabPromptPreview(s, lab);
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
            <span>1. Exact Prompt Sent to AI${selectedRun.tokens ? ` <span class="mono tiny muted" style="font-weight:500;">(~${selectedRun.tokens.total.toLocaleString()} tokens: sys ${selectedRun.tokens.system.toLocaleString()} · input ${selectedRun.tokens.input.toLocaleString()}${selectedRun.tokens.tools > 0 ? ` · tools ${selectedRun.tokens.tools.toLocaleString()}` : ''}${selectedRun.tokens.followupInput ? ` · pass2 ${selectedRun.tokens.followupInput.toLocaleString()}` : ''})</span>` : ''}</span>
            <button class="btn btn-xs" data-action="ailab-toggle-tools">${lab.showToolsJson ? 'Hide' : 'Show'} Tools JSON (${AI_TOOL_DECLARATIONS.length})</button>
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
                  <div class="tiny muted" style="font-weight:700;margin-bottom:4px;font-size:12px;">TOOLS SENT (${AI_TOOL_DECLARATIONS.length})</div>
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
                    <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-1);">AI Thought Process (Before Replying)</div>
                    <div style="font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto;color:var(--text-0);">${esc(selectedRun.reply.thoughts)}</div>
                  </div>`
                : selectedRun.ok
                ? `<div style="margin-bottom:10px;padding:8px 12px;background:var(--well-bg);border:1px dashed var(--border-strong);border-radius:6px;font-size:12.5px;color:var(--text-2);">
                    <strong>AI Thought Process:</strong> No thought summary was returned by the model for this call${selectedRun.thinkingLevel === 'minimal' ? ' (try thinking level <code>low</code>/<code>medium</code>/<code>high</code>)' : ' (this model/endpoint did not emit exposed <code>thought</code> steps; inspect <em>Show Raw SDK JSON</em> to confirm)'}.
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
                              <td class="mono">${esc(a.scores ? JSON.stringify(a.scores) : typeof a.probability === 'number' ? a.probability.toFixed(3) : '—')}</td>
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
        <div class="muted" style="font-size:13px;">Choose a mode and condition on the left, then click <strong>Run Experiment</strong> (or <strong>Run All 5 Conditions</strong>) to inspect the exact prompt sent, the raw Gemini reply, and the resulting tool execution.</div>
      </div>`;

  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <!-- Top Server Status & Smoke Test Bar -->
      <div class="panel">
        <div class="panel-header" style="flex-wrap:wrap;gap:8px;">
          <div>
            <div class="panel-title">AI Experiential Testing Lab</div>
            <div class="panel-sub">Inspect exact prompts, raw Gemini Interactions / Decisions API replies, and tool execution results across conditions.</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${statusBadge}
            <button class="btn btn-sm" data-action="ailab-toggle-all-tools">${lab.showAllToolsTable ? 'Hide' : 'Show'} All Tools (${AI_TOOL_DECLARATIONS.length})</button>
            <button class="btn btn-sm" data-action="ailab-refresh-status">Refresh Status</button>
            <button class="btn btn-sm btn-primary" data-action="ailab-smoke-test" ${lab.running ? 'disabled' : ''}>Run Smoke Test (/api/ai/test)</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:16px;padding:10px 14px;background:var(--well-bg);border-top:1px solid var(--border);font-size:12px;align-items:center;">
          <div><span class="muted">Key Source:</span> <strong class="mono">${esc(st?.keySource ?? 'none')}</strong></div>
          <div><span class="muted">Masked Key:</span> <strong class="mono">${esc(st?.keyMask ?? '—')}</strong></div>
          <div><span class="muted">Fast Model:</span> <strong class="mono">${esc(st?.fastModel ?? 'gemini-decision-2')}</strong></div>
          <div><span class="muted">Planner:</span> <strong class="mono">${esc(st?.plannerModel ?? 'gemini-3.5-flash-lite')}</strong></div>
          <div>${smokeHtml}</div>
        </div>
      </div>
      ${lab.showAllToolsTable ? renderAllToolsTableHtml() : ''}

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
                  <option value="dm" ${lab.mode === 'dm' ? 'selected' : ''}>DM Negotiation (Interactions API)</option>
                  <option value="batch" ${lab.mode === 'batch' ? 'selected' : ''}>Multi-Condition Batch (5 Runs)</option>
                </select>
              </div>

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
                        <label>Planner Model</label>
                        <select data-ailab="plannerModel">
                          <option value="gemini-3.5-flash-lite" ${lab.plannerModel === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite</option>
                          <option value="gemini-3.1-flash-lite" ${lab.plannerModel === 'gemini-3.1-flash-lite' ? 'selected' : ''}>gemini-3.1-flash-lite</option>
                          <option value="gemini-2.5-flash" ${lab.plannerModel === 'gemini-2.5-flash' ? 'selected' : ''}>gemini-2.5-flash</option>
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
                        Include Tools (${AI_TOOL_DECLARATIONS.length})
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
                      ${(() => {
                        const sysT = lab.mode !== 'decision' ? estimateTokens(lab.customSystemPrompt) : 0;
                        const userT = estimateTokens(lab.customUserPrompt);
                        const toolsT =
                          lab.mode === 'decision'
                            ? estimateTokens(DEFAULT_DECISION_QUESTIONS)
                            : lab.includeTools
                            ? estimateTokens(AI_TOOL_DECLARATIONS)
                            : 0;
                        const totalT = sysT + userT + toolsT;
                        return `<div class="mono" style="padding:8px 10px;background:var(--well-bg);border:1px solid var(--border);border-radius:6px;color:var(--text-1);font-size:13px;">Est. input: <strong>~${totalT.toLocaleString()} tokens</strong> (sys ${sysT.toLocaleString()} · input ${userT.toLocaleString()} · ${lab.mode === 'decision' ? 'questions' : 'tools'} ${toolsT.toLocaleString()})</div>`;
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

              <button class="btn btn-primary" data-action="ailab-run" ${lab.running ? 'disabled' : ''} style="width:100%;height:42px;font-weight:700;font-size:14px;">
                ${lab.running ? 'Running Experiment...' : lab.mode === 'batch' ? 'Run All 5 Conditions' : 'Run Experiment'}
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
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Can we set up a recurring bulk supply deal at 4% below Exchange spot price?">Bulk Discount</button>
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="I have surplus raw materials ready to sell fairly. What do you need most right now?">Supply Offer</button>
                <button class="btn btn-xs" data-action="ailab-dm-preset" data-msg="Calculate exactly how much you will make over the next 8 hours from your currently active plots only.">Exact 8h Profit</button>
              </div>
              <div style="display:flex;gap:8px;align-items:stretch;">
                <textarea data-ailab-input="dmMessage" rows="2" placeholder="Write a direct message to test this AI rival CEO..." style="flex:1;font-size:14px;line-height:1.45;padding:9px 11px;border-radius:6px;border:1px solid var(--border-strong);background:var(--input-bg);color:var(--text-0);resize:vertical;">${esc(lab.dmMessage)}</textarea>
                <button class="btn btn-primary" data-action="ailab-send-dm" ${lab.running ? 'disabled' : ''} style="padding:0 16px;font-weight:700;font-size:13.5px;white-space:nowrap;">Send Test DM</button>
              </div>
              ${
                lab.dmTranscript.length > 0
                  ? `<div style="display:flex;flex-direction:column;gap:8px;max-height:360px;overflow-y:auto;padding:8px;background:var(--well-bg);border:1px solid var(--border);border-radius:6px;">
                      ${lab.dmTranscript
                        .map(
                          (m) => `<div style="align-self:${m.from === 'player' ? 'flex-end' : 'flex-start'};max-width:90%;padding:9px 12px;border-radius:8px;background:${m.from === 'player' ? 'var(--primary-blue)' : m.ok ? 'var(--card-bg)' : 'var(--soft-danger-bg)'};color:${m.from === 'player' ? '#fff' : 'var(--text-0)'};border:1px solid ${m.from === 'player' ? 'transparent' : 'var(--border)'};font-size:14px;line-height:1.5;">
                            <div style="font-size:11px;opacity:0.85;margin-bottom:3px;font-weight:700;">${m.from === 'player' ? 'You' : esc(m.partnerName)} · ${esc(m.timestamp)}${m.from === 'ai' && m.requestsSent ? ` · ${m.requestsSent} req${m.requestsSent > 1 ? 's' : ''}` : ''}${m.from === 'ai' && m.tokens ? ` · ~${m.tokens.toLocaleString()} tok` : ''}</div>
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
                  : `<div style="font-size:13px;color:var(--text-2);padding:8px;text-align:center;border:1px dashed var(--border);border-radius:6px;">Send a test DM above to see how ${esc(partners.find((p) => p.id === lab.partnerId)?.name ?? 'this rival')} remembers the chat and responds honestly.</div>`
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
          <div style="padding:12px;">
            ${inspectorHtml}
          </div>
        </div>
      </div>
    </div>
  `;
}
