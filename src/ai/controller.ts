import { BUILDINGS, RESOURCES } from '../data/catalog';
import {
  appendAiDecisionLog,
  createDefaultAiSettings,
  getAiMinRemainingQueueHours,
  getSpotPrice,
} from '../sim/engine';
import type { AiMessageEffect, AiMessageInsight, GameState } from '../types';
import {
  callDecisionBrain,
  callPlannerBrain,
  fetchAiServerStatus,
  type AiServerStatus,
} from './clients';
import {
  parseBatchCandidateRoutes,
  simulateBatchRoutes,
} from './routeSimulator';
import {
  buildBatchedPlanningSnapshot,
  buildCompactAiSnapshot,
  buildCompactAiSnapshotForGemma4,
  isGemma4Model,
} from './snapshot';
import {
  AI_TOOL_DECLARATIONS,
  SUBMIT_BATCH_ROUTES_TOOL_NAME,
  executeAiTool,
  executeBatchedAiTool,
  getBatchedToolsForCommit,
  getToolsForIntent,
} from './tools';
import {
  DEFAULT_AI_BATCH_SIZE,
  type AiBatchPassTrace,
  type AiBatchRunTrace,
  type AiBatchToolCallTrace,
  type AiCompanyState,
  type AiDecisionLogEntry,
  type AiPlannerModel,
  type AiSimulatedRouteTrace,
  type AiThinkingLevel,
  type AiTokenBreakdownMeta,
  type AiTriggerEvent,
  type PendingAiTrigger,
} from './types';

export { DEFAULT_AI_BATCH_SIZE };

const FAST_DEBOUNCE_MS = 75_000;
const FAST_TRIAGE_COOLDOWN_MS = 300_000;
const PLAN_REVIEW_CHECK_MS = 60_000;
const PLAN_BLOCKED_COOLDOWN_MS = 1_800_000;
const HOUR_MS = 3_600_000;
const BUDGET_KEY = 'apex_ai_daily_budget_v1';

export const UNIFIED_PLANNER_SYSTEM_PROMPT = [
  'ROLE: Apex Supply Tycoon CEO AI. Decide strictly from DATA; never invent stock, prices, recipes, or ETAs.',
  '1) AUDIT BOM, UPGRADES & EXPANSION: Check bom["item,stock,need24,out24,makeC,buyC,route,hrsMake"], upg["i,bldg,lv,nextLv,costUsd,hrs,gainProfHr,paybackH,idle,afford,robCost,robPaybackH"], & exp["bldg,costUsd,hrs,rem24h,profHrLv1,paybackH,afford"] when emptyPlots>0. Quantify 24h inputs, stock, makeC (aoPct+robots) vs buyC, deficit $, & payback hrs.',
  '2) COMPARE ROUTES: Draft A (Self-sufficient: MAKE cheaper inputs), B (Max profit/hr: BUY inputs), C (Growth: upgrade_building idle best-ROI plot or install_robots if faster payback), D (Expand: build_building on emptyPlots when exp paybackH strong & cash safe). Pick winner & save math in update_long_term_plan(currentGoal,horizonHours:24,optionsConsidered,reasoningSummary,planSteps).',
  '3) EXACT 24H QUEUE (MAX 4H/BLOCK, INCL. POST-BUILD/UPGRADE): Do NOT repeat 12x2h or exceed 4h/block! When upgrading (upg.hrs) or building (exp.hrs), compute exact rem24=24-hrs and queue varied blocks (hours:1..4, max 4h) totaling rem24 on that plot via set_daily_queue in the SAME turn (tentative $0, auto-starts at targetLevel after construction!). Diversify sibling plots.',
  'DM PIVOT: On PLAYER_DM_RECEIVED, use full BOM/upgrade/expansion/planning system, reply via send_dm with numbers, & call replace_queued_operations / set_daily_queue / upgrade_building / build_building / trade tools in the SAME turn without canceling running jobs unless requested.',
  'FORMULAS: wage/hr=baseWageL1*lvl*(1+aoPct/100)*(robots?0.97:1); out/hr=outL1*lvl*(abund?max(0.10,abund):1)*phaseSpeedMult*speedBonus; inputQ>=targetQ-1; cancel=50% wage refund; Bonds L10+ 80% BV; XP: 12/hr run, 36*hrs upg, 36.5*hrs build; phase Fri 15:00 UTC.',
  'FEES & TRUST: Exch buy 0%/0tr, sell 4%/1tr; B2B 0%/0.5tr; fair [spot*0.96-tr,spot]; trust>=60 -1.5%, 0..59>=exch net, <0>=+2%. Never ghost; accept or decline_contract w/ reason.',
  'KEYS: cash,cv,bv,debt,ao,maxQ,phase,phaseMult,ev,inv,bom,upg,emptyPlots,exp,plots,qk,fc,fcSum,ctr,dms,mem,qPlan,lib,cat,px.',
  'TRUTH: Report profit/ETA strictly from fc+fcSum+inv+bom+upg+exp. Batch all calls in 1 turn.',
].join('\n');

export const GENERAL_GAME_MECHANICS_PROMPT = UNIFIED_PLANNER_SYSTEM_PROMPT;
export const GEMMA4_COMPACT_SYSTEM_PROMPT = UNIFIED_PLANNER_SYSTEM_PROMPT;

function estTok(val: unknown): number {
  const s = typeof val === 'string' ? val : JSON.stringify(val);
  return Math.max(1, Math.ceil(s.length / 4));
}

export function sortToolCallsForSingleTurnPivot<T extends { name: string }>(calls: T[]): T[] {
  const rank = (name: string): number => {
    switch (name) {
      case 'remove_robots':
        return 1;
      case 'upgrade_building':
      case 'construct_building':
        return 2;
      case 'market_buy':
        return 3;
      case 'apply_research':
        return 4;
      case 'install_robots':
        return 5;
      case 'send_contract':
      case 'accept_contract':
      case 'decline_contract':
      case 'market_sell':
        return 6;
      case 'start_production':
      case 'set_daily_queue':
      case 'start_retail':
      case 'replace_queued_operations':
        return 7;
      case 'update_long_term_plan':
        return 8;
      case 'send_dm':
        return 9;
      default:
        return 6;
    }
  };
  return [...calls].sort((a, b) => rank(a.name) - rank(b.name));
}

function modelToBrainLabel(model?: string): AiDecisionLogEntry['brain'] {
  if (model === 'gemini-3.1-flash-lite') return '3.1-flash-lite';
  if (model === 'gemma-4-26b-a4b-it') return 'gemma-4-26b';
  if (model === 'gemma-4-31b-it') return 'gemma-4-31b';
  return '3.5-flash-lite';
}

export interface CompanyMemorySnapshot {
  trust: number;
  goal: string;
  notesToSelf: string;
  planPhase: string;
  planStepsKey: string;
  milestonesCount: number;
  agreementSummary: string;
  partnerNotes: string;
  peerTrusts: Record<string, number>;
}

export function captureCompanyMemorySnapshot(company: AiCompanyState): CompanyMemorySnapshot {
  const peerTrusts: Record<string, number> = {};
  for (const [pid, rel] of Object.entries(company.memory.partnerRelations ?? {})) {
    if (pid === 'player') continue;
    peerTrusts[pid] = rel.trust;
  }
  const playerRel = company.memory.partnerRelations?.player;
  return {
    trust: playerRel?.trust ?? company.memory.playerTrust,
    goal: company.memory.currentGoal ?? '',
    notesToSelf: company.memory.notesToSelf ?? '',
    planPhase: company.memory.strategicPlan?.phase ?? '',
    planStepsKey: (company.memory.planSteps ?? []).join('|'),
    milestonesCount: (company.memory.strategicPlan?.milestones ?? []).length,
    agreementSummary: playerRel?.activeAgreement?.summary ?? '',
    partnerNotes: playerRel?.notes ?? '',
    peerTrusts,
  };
}

export function computeAiMessageEffect(
  before: CompanyMemorySnapshot,
  after: CompanyMemorySnapshot,
  actionsTaken: string[]
): AiMessageEffect {
  const memoryChanges: string[] = [];
  if (after.goal !== before.goal && after.goal.trim()) {
    memoryChanges.push(`Goal: ${after.goal.slice(0, 90)}`);
  }
  if (after.notesToSelf !== before.notesToSelf && after.notesToSelf.trim()) {
    memoryChanges.push(`Notes: ${after.notesToSelf.slice(0, 90)}`);
  }
  if (after.agreementSummary !== before.agreementSummary) {
    memoryChanges.push(after.agreementSummary ? `Agreement: ${after.agreementSummary}` : 'Agreement cleared');
  }
  if (after.partnerNotes !== before.partnerNotes && after.partnerNotes.trim()) {
    memoryChanges.push(`Relation note: ${after.partnerNotes.slice(0, 80)}`);
  }
  if (after.planPhase !== before.planPhase && after.planPhase) {
    memoryChanges.push(`Phase: ${after.planPhase}`);
  }
  if (after.planStepsKey !== before.planStepsKey) {
    memoryChanges.push('Plan steps updated');
  }
  if (after.milestonesCount !== before.milestonesCount) {
    memoryChanges.push(`Milestones: ${before.milestonesCount} → ${after.milestonesCount}`);
  }
  for (const [pid, nextTrust] of Object.entries(after.peerTrusts)) {
    const prevTrust = before.peerTrusts[pid] ?? 0;
    if (nextTrust !== prevTrust) {
      memoryChanges.push(`Peer trust (${pid}): ${prevTrust} → ${nextTrust}`);
    }
  }
  return {
    trustBefore: before.trust,
    trustAfter: after.trust,
    trustDelta: after.trust - before.trust,
    memoryChanges,
    actionsTaken,
  };
}

function isStrategicDue(company: AiCompanyState, now: number): boolean {
  const nextAt = company.memory.strategicPlan?.nextReviewAtMs ?? 0;
  return now >= nextAt;
}

function advanceStrategicReviewWindow(company: AiCompanyState, now: number, fallbackHours = 4): void {
  const existing = company.memory.strategicPlan;
  const hours = Math.max(2, Math.min(6, existing?.horizonHours ?? fallbackHours));
  if (existing) {
    existing.createdAtMs = now;
    existing.nextReviewAtMs = now + hours * HOUR_MS;
  } else {
    company.memory.strategicPlan = {
      currentGoal: company.memory.currentGoal,
      horizonHours: hours,
      createdAtMs: now,
      nextReviewAtMs: now + hours * HOUR_MS,
      phase: 'optimization',
      milestones: [],
      preferredPartners: ['player'],
      fallbackAction: 'Keep core plots producing and trade surplus profitably',
    };
  }
}

export class AiRivalController {
  private queue = new Map<string, PendingAiTrigger>();
  private inFlight = false;
  private callTimestamps: number[] = [];
  private timer: number | null = null;
  private planCheckTimer: number | null = null;
  private offlineFlushTimer: number | null = null;
  private serverReady = false;
  private pendingOfflineWakeups: Array<{
    eventsByCompany: Map<string, AiTriggerEvent[]>;
    elapsedSec: number;
  }> = [];
  public serverStatus: AiServerStatus = {
    configured: false,
    fastModel: 'gemini-decision-2',
    plannerModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-3.1-flash-lite',
  };

  constructor(
    private getState: () => GameState,
    private onChanged: () => void,
    private onToast: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void
  ) {}

  public async init(): Promise<void> {
    this.serverStatus = await fetchAiServerStatus();
    this.serverReady = true;
    this.syncBudgetFromStorage(this.getState());
    if (this.pendingOfflineWakeups.length > 0) {
      const buffered = this.pendingOfflineWakeups.splice(0);
      for (const item of buffered) {
        this.handleOfflineWakeup(item.eventsByCompany, item.elapsedSec);
      }
    }
    this.onChanged();
  }

  public start(): void {
    if (this.timer === null) {
      this.timer = window.setInterval(() => void this.flush(), 2500);
    }
    if (this.planCheckTimer === null) {
      this.planCheckTimer = window.setInterval(() => this.checkDueStrategicPlans(), PLAN_REVIEW_CHECK_MS);
    }
  }

  public stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.planCheckTimer !== null) {
      window.clearInterval(this.planCheckTimer);
      this.planCheckTimer = null;
    }
    if (this.offlineFlushTimer !== null) {
      window.clearTimeout(this.offlineFlushTimer);
      this.offlineFlushTimer = null;
    }
  }

  private checkDueStrategicPlans(): void {
    const s = this.getState();
    if (s.screen !== 'playing' || !s.aiCompanies || !s.aiSettings?.enabled) return;
    const now = Date.now();
    for (const company of Object.values(s.aiCompanies)) {
      if (!company.enabled) continue;
      if (isStrategicDue(company, now)) {
        this.enqueue(company.id, 'PLAN_REVIEW_DUE');
      }
    }
  }

  private syncBudgetFromStorage(s: GameState): void {
    if (!s.aiSettings) s.aiSettings = createDefaultAiSettings();
    const today = new Date().toISOString().slice(0, 10);
    try {
      const raw = window.localStorage.getItem(BUDGET_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { dayKey?: string; callsToday?: number };
        if (parsed.dayKey === today && Number.isFinite(parsed.callsToday)) {
          s.aiSettings.callsToday = Math.max(s.aiSettings.callsToday, parsed.callsToday!);
          s.aiSettings.callsDayKey = today;
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  private recordApiCall(s: GameState): void {
    if (!s.aiSettings) s.aiSettings = createDefaultAiSettings();
    const today = new Date().toISOString().slice(0, 10);
    if (s.aiSettings.callsDayKey !== today) {
      s.aiSettings.callsDayKey = today;
      s.aiSettings.callsToday = 0;
    }
    s.aiSettings.callsToday += 1;
    this.callTimestamps.push(Date.now());
    try {
      window.localStorage.setItem(BUDGET_KEY, JSON.stringify({ dayKey: today, callsToday: s.aiSettings.callsToday }));
    } catch {
      // Ignore storage errors
    }
  }

  public enqueue(
    companyId: string,
    event: AiTriggerEvent,
    context?: PendingAiTrigger['context']
  ): void {
    const s = this.getState();
    if (!s.aiCompanies) return;
    const ids = companyId === '__ALL__' ? Object.keys(s.aiCompanies) : [companyId];
    const priority: PendingAiTrigger['priority'] =
      event === 'PLAYER_DM_RECEIVED'
        ? 'immediate'
        : event === 'CONTRACT_RECEIVED' || event === 'AI_CONTRACT_RECEIVED' || event === 'AI_DM_RECEIVED'
        ? 'high'
        : event === 'ECONOMY_PHASE_SHIFT' ||
          event === 'DAILY_STRATEGIC_REVIEW' ||
          event === 'PLAN_REVIEW_DUE' ||
          event === 'PLAN_BLOCKED'
        ? 'low'
        : 'normal';

    const now = Date.now();
    for (const id of ids) {
      const company = s.aiCompanies[id];
      if (!company) continue;

      // Do not burst DAILY_STRATEGIC_REVIEW onto companies whose 2-6h plan window is still active
      if (event === 'DAILY_STRATEGIC_REVIEW' && !isStrategicDue(company, now)) {
        continue;
      }

      const existing = this.queue.get(id);
      if (existing) {
        if (!existing.events.includes(event)) existing.events.push(event);
        if (priority === 'immediate') existing.priority = 'immediate';
        else if (priority === 'high' && existing.priority !== 'immediate') existing.priority = 'high';
        if (context) existing.context = { ...existing.context, ...context };
      } else {
        this.queue.set(id, {
          companyId: id,
          events: [event],
          priority,
          enqueuedAtMs: now,
          context,
        });
      }
    }

    if (priority === 'immediate') {
      void this.flush();
    }
  }

  public triggerTestPlan(companyId: string): void {
    const s = this.getState();
    if (!s.aiCompanies) return;
    const company = s.aiCompanies[companyId] ?? Object.values(s.aiCompanies)[0];
    if (!company) return;

    company.cooldownUntilMs = 0;
    if (company.memory.strategicPlan) {
      company.memory.strategicPlan.nextReviewAtMs = 0;
    }
    const existing = this.queue.get(company.id);
    if (existing) {
      if (!existing.events.includes('PLAN_REVIEW_DUE')) {
        existing.events.push('PLAN_REVIEW_DUE');
      }
      existing.priority = 'immediate';
      existing.enqueuedAtMs = Date.now();
    } else {
      this.queue.set(company.id, {
        companyId: company.id,
        events: ['PLAN_REVIEW_DUE'],
        priority: 'immediate',
        enqueuedAtMs: Date.now(),
      });
    }
    void this.flush();
  }

  /**
   * Handles a single consolidated catch-up wakeup after offline elapsed time or time-skip.
   * Buffers if /api/ai/status hasn't resolved yet, deduplicates per company into one queue
   * entry, skips companies with zero triggers, staggers sequentially via inFlight, and
   * returns each company to dormant cooldown afterwards.
   */
  public handleOfflineWakeup(
    eventsByCompany: Map<string, AiTriggerEvent[]>,
    elapsedSec: number
  ): void {
    if (!this.serverReady) {
      this.pendingOfflineWakeups.push({
        eventsByCompany: new Map(
          Array.from(eventsByCompany.entries()).map(([k, v]) => [k, [...v]])
        ),
        elapsedSec,
      });
      return;
    }
    const s = this.getState();
    if (!s.aiCompanies || elapsedSec <= 0) return;

    const offlineHours = Math.round((elapsedSec / 3600) * 100) / 100;
    const priorityRank: Record<PendingAiTrigger['priority'], number> = {
      immediate: 0,
      high: 1,
      normal: 2,
      low: 3,
    };

    let queuedAny = false;
    for (const [companyId, rawEvents] of eventsByCompany.entries()) {
      if (!rawEvents || rawEvents.length === 0) continue;
      const company = s.aiCompanies[companyId];
      if (!company || !company.enabled) continue;

      const dedupedEvents = Array.from(new Set(rawEvents));
      let bestPriority: PendingAiTrigger['priority'] = 'normal';
      for (const ev of dedupedEvents) {
        const p: PendingAiTrigger['priority'] =
          ev === 'PLAYER_DM_RECEIVED'
            ? 'immediate'
            : ev === 'CONTRACT_RECEIVED' || ev === 'AI_CONTRACT_RECEIVED' || ev === 'AI_DM_RECEIVED'
            ? 'high'
            : ev === 'ECONOMY_PHASE_SHIFT' ||
              ev === 'DAILY_STRATEGIC_REVIEW' ||
              ev === 'PLAN_REVIEW_DUE' ||
              ev === 'PLAN_BLOCKED'
            ? 'low'
            : 'normal';
        if (priorityRank[p] < priorityRank[bestPriority]) bestPriority = p;
      }

      // Clear stale cooldown ONLY for companies that actually had offline triggers
      company.cooldownUntilMs = 0;

      const existing = this.queue.get(companyId);
      if (existing) {
        for (const ev of dedupedEvents) {
          if (!existing.events.includes(ev)) existing.events.push(ev);
        }
        if (priorityRank[bestPriority] < priorityRank[existing.priority]) {
          existing.priority = bestPriority;
        }
        existing.enqueuedAtMs = 0; // Bypass debounce for single catch-up reaction
        existing.context = { ...existing.context, offlineElapsedHours: offlineHours };
      } else {
        this.queue.set(companyId, {
          companyId,
          events: dedupedEvents,
          priority: bestPriority,
          enqueuedAtMs: 0, // Bypass debounce for single catch-up reaction
          context: { offlineElapsedHours: offlineHours },
        });
      }
      queuedAny = true;
    }

    if (queuedAny) {
      void this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.inFlight || this.queue.size === 0) return;
    const s = this.getState();
    if (s.screen !== 'playing' || !s.aiCompanies) return;
    const now = Date.now();
    this.callTimestamps = this.callTimestamps.filter((t) => now - t < 60_000);

    const rank = { immediate: 0, high: 1, normal: 2, low: 3 };
    const candidates = Array.from(this.queue.values()).sort(
      (a, b) => rank[a.priority] - rank[b.priority] || a.enqueuedAtMs - b.enqueuedAtMs
    );

    const chosen = candidates.find((item) => {
      const company = s.aiCompanies![item.companyId];
      if (!company) return false;
      if (item.priority === 'immediate') return true;
      return now - item.enqueuedAtMs >= FAST_DEBOUNCE_MS && now >= company.cooldownUntilMs;
    });
    if (!chosen) return;

    const company = s.aiCompanies[chosen.companyId];
    this.queue.delete(chosen.companyId);
    if (!company) return;

    this.inFlight = true;
    const aiMasterOn = Boolean(s.aiSettings?.enabled);
    const canCallLive =
      aiMasterOn &&
      company.enabled &&
      this.serverStatus.configured;

    company.cooldownUntilMs = now + FAST_TRIAGE_COOLDOWN_MS;
    company.lastStatus = canCallLive ? 'thinking' : 'heuristic';
    this.onChanged();

    try {
      if (!canCallLive) {
        this.runHeuristic(s, company, chosen);
        company.lastStatus = company.enabled && aiMasterOn ? 'heuristic' : 'disabled';
        return;
      }

      // Daily Trigger Cadence (TASK-15): skip routine API calls while valid 24h queue has >= 4h left
      const isUrgentEvent =
        chosen.events.includes('PLAYER_DM_RECEIVED') ||
        chosen.events.includes('CONTRACT_RECEIVED') ||
        chosen.events.includes('AI_CONTRACT_RECEIVED') ||
        chosen.events.includes('ECONOMY_PHASE_SHIFT') ||
        chosen.events.includes('PLAN_BLOCKED');
      const remainingQueueHrs = getAiMinRemainingQueueHours(company);
      if (remainingQueueHrs >= 4 && !isUrgentEvent) {
        company.lastStatus = 'live';
        return;
      }

      const planDueNow = isStrategicDue(company, now);
      const blockedAllowed = now - (company.lastBlockedPlannerAtMs ?? 0) >= PLAN_BLOCKED_COOLDOWN_MS;
      const shouldRunPlanner =
        chosen.events.includes('PLAYER_DM_RECEIVED') ||
        chosen.events.includes('ECONOMY_PHASE_SHIFT') ||
        (chosen.events.includes('PLAN_REVIEW_DUE') && (planDueNow || chosen.priority === 'immediate')) ||
        (chosen.events.includes('DAILY_STRATEGIC_REVIEW') && planDueNow) ||
        (chosen.events.includes('PLAN_BLOCKED') && blockedAllowed);

      if (!shouldRunPlanner) {
        const useFastTriage = s.aiSettings?.useFastTriage !== false;
        if (!useFastTriage) {
          // Respect 2-6h planner cadence: never run heavy planner on routine events
          this.runHeuristic(s, company, chosen);
          company.lastStatus = 'live';
          return;
        }

        const snapshot = buildCompactAiSnapshot(s, company);
        const res = await callDecisionBrain(
          JSON.stringify({ events: chosen.events, snapshot }),
          [
            {
              id: 'next_action',
              type: 'choice',
              prompt: 'Pick the single best routine operational action for this company right now.',
              criteria: {
                start_production: 'At least one plot is idle and affordable inputs/cash exist for a profitable 2-6h production batch.',
                market_sell: 'Excess finished goods are sitting in inventory and should be sold on the Exchange for cash flow.',
                upgrade_building: 'Cash reserves exceed construction cost and upgrading a bottleneck building beats starting a new batch.',
                hold: 'All key plots are already running cleanly or cash/inputs are too tight to act right now.',
                escalate: 'Strategic situation changed materially (major surplus, bottleneck, blocked plan, or multi-step pivot needed) — run the full planner.',
              },
            },
            {
              id: 'should_accept_contract',
              type: 'noul',
              prompt: 'Look at evaluatedContracts (win_win/fair vs loss_vs_exchange/blocked). Should the company accept the first pending contract?',
            },
            {
              id: 'urgency',
              type: 'score',
              prompt: 'How urgently does this company need strategic replanning?',
              levels: ['low', 'medium', 'high'],
            },
          ]
        );
        if (!res.ok) {
          const errMsg = res.error ?? 'Decision API returned an error';
          company.lastError = errMsg;
          console.error(`[AI decision error] ${company.name}:`, errMsg);
          appendAiDecisionLog(s, company, {
            brain: 'decision-2',
            event: chosen.events[0] ?? 'IDLE_PLOT_CHECK',
            action: 'triage_error',
            rationale: errMsg.slice(0, 180),
            ok: false,
          });
          this.runHeuristic(s, company, chosen);
          company.lastStatus = 'error';
          return;
        }
        if (res.answers.length === 0) {
          company.lastError = 'Decision API returned empty answers payload';
          appendAiDecisionLog(s, company, {
            brain: 'decision-2',
            event: chosen.events[0] ?? 'IDLE_PLOT_CHECK',
            action: 'triage_empty',
            rationale: 'Decision API returned empty answers payload',
            ok: false,
          });
          this.runHeuristic(s, company, chosen);
          company.lastStatus = 'live';
          return;
        }

        this.recordApiCall(s);
        company.lastError = undefined;
        const actionAns = res.answers.find((a) => a.id === 'next_action');
        const contractAns = res.answers.find((a) => a.id === 'should_accept_contract');
        const choice = String(actionAns?.choice ?? actionAns?.value ?? 'hold');
        const prob = contractAns?.noul ?? contractAns?.probability ?? 0;

        if (chosen.events.includes('CONTRACT_RECEIVED') || chosen.events.includes('AI_CONTRACT_RECEIVED')) {
          const firstEval = snapshot.evaluatedContracts[0];
          if (firstEval) {
            const accept =
              firstEval.canExecute &&
              firstEval.verdictHint !== 'loss_vs_exchange' &&
              (firstEval.verdictHint === 'win_win' || prob >= 0.52);
            const reason = !firstEval.canExecute
              ? firstEval.blockerReason ?? 'Unable to fulfill stock/cash/transport requirements.'
              : firstEval.verdictHint === 'loss_vs_exchange'
              ? `Offer $${firstEval.unitPrice.toFixed(2)} underperforms Exchange net $${firstEval.exchangeNetAfterFeeAndTransport.toFixed(2)}.`
              : `Declined after evaluation (p=${prob.toFixed(2)}).`;
            const tr = executeAiTool(
              s,
              company,
              accept ? 'accept_contract' : 'decline_contract',
              accept ? { contractId: firstEval.id } : { contractId: firstEval.id, reason },
              this.onToast,
              (tid, ev, ctx) => this.enqueue(tid, ev, ctx)
            );
            appendAiDecisionLog(s, company, {
              brain: 'decision-2',
              event: firstEval.source === 'ai_peer' ? 'AI_CONTRACT_RECEIVED' : 'CONTRACT_RECEIVED',
              action: accept ? 'accept_contract' : 'decline_contract',
              rationale: `p=${prob.toFixed(2)} [${firstEval.verdictHint}] (${tr.summary ?? tr.reason ?? ''})`,
              ok: tr.ok,
            });
          }
        }

        if (chosen.events.includes('AI_DM_RECEIVED')) {
          appendAiDecisionLog(s, company, {
            brain: 'decision-2',
            event: 'AI_DM_RECEIVED',
            action: 'review_peer_dm',
            rationale: (chosen.context?.dmText ?? 'Peer DM logged in recentPeerDms.').slice(0, 120),
            ok: true,
          });
        }

        if (choice === 'escalate' && (planDueNow || blockedAllowed)) {
          company.lastBlockedPlannerAtMs = now;
          const planResult = await this.runPlanner(s, company, chosen, false);
          company.lastStatus = planResult.ok ? 'live' : 'error';
        } else {
          this.executeDecisionChoice(s, company, chosen, choice === 'escalate' ? 'start_production' : choice);
          company.lastStatus = 'live';
        }
        return;
      }

      if (chosen.events.includes('PLAN_BLOCKED')) {
        company.lastBlockedPlannerAtMs = now;
      }
      const planResult = await this.runPlanner(s, company, chosen, false);
      company.lastStatus = planResult.ok ? 'live' : 'error';
    } finally {
      this.inFlight = false;
      this.onChanged();
      // Gently stagger any remaining offline catch-up wakeups sequentially
      if (this.queue.size > 0 && Array.from(this.queue.values()).some((q) => q.enqueuedAtMs === 0)) {
        if (this.offlineFlushTimer !== null) window.clearTimeout(this.offlineFlushTimer);
        this.offlineFlushTimer = window.setTimeout(() => {
          this.offlineFlushTimer = null;
          void this.flush();
        }, 400);
      }
    }
  }

  private async runPlanner(
    s: GameState,
    company: AiCompanyState,
    trigger: PendingAiTrigger,
    preferFallback: boolean
  ): Promise<{ ok: boolean; error?: string; fallbackTriggered?: boolean }> {
    const now = Date.now();
    const isDm = trigger.events.includes('PLAYER_DM_RECEIVED');
    const dmText = trigger.context?.dmText ?? '';

    const plannerModel: AiPlannerModel = s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
    const fallbackModel: AiPlannerModel = s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite';
    const targetModel = preferFallback ? fallbackModel : plannerModel;
    const useGemma4 = isGemma4Model(targetModel);
    const hasEmptyPlots = company.plots.some((p) => !p.buildingType);
    // Feed the exact unified AI system (full BOM, full tools, full thinking) for BOTH strategic reviews AND Chat tab DMs.
    const systemInstruction = UNIFIED_PLANNER_SYSTEM_PROMPT;
    const snapshotPayload = buildCompactAiSnapshotForGemma4(s, company);
    const bomRows = Array.isArray(snapshotPayload.bom) ? (snapshotPayload.bom as unknown[]) : undefined;
    const upgRows = Array.isArray(snapshotPayload.upg) ? (snapshotPayload.upg as unknown[]) : undefined;
    const expRows = Array.isArray(snapshotPayload.exp) ? (snapshotPayload.exp as unknown[]) : undefined;
    const toolsPayload = useGemma4
      ? getToolsForIntent('pass2')
      : getToolsForIntent('plan_review', { hasEmptyPlots });
    const maxToolCalls = 20;
    const offlineTag =
      typeof trigger.context?.offlineElapsedHours === 'number' && trigger.context.offlineElapsedHours > 0
        ? ` OFF:${trigger.context.offlineElapsedHours.toFixed(1)}h`
        : '';

    const snapStr = JSON.stringify(snapshotPayload);
    const wrapHeader = isDm
      ? `EV:DM_UNIFIED${offlineTag}\nDM:"${dmText}"\nDO:answer using exact BOM/upgrade/expansion ROI/build time/ETA math from DATA, save plan if changed, and take any needed tool actions (upgrade_building/build_building/install_robots/post-build 1-4h queue, max 4h)\nDATA:`
      : `EV:${trigger.events.join(',')}${offlineTag}\nDO:audit bom+upg(cost/hrs/paybackH/idle/robots)+exp(emptyPlots/cost/hrs/rem24h/paybackH)->compare routes->update_long_term_plan+upgrade_building/build_building/install_robots+set_daily_queue(fill 24h incl. post-upgrade/post-build rem24, varied 1-4h blocks, max 4h)\nDATA:`;
    const prompt = `${wrapHeader}${snapStr}`;

    const tokenMeta: AiTokenBreakdownMeta = {
      sysTok: estTok(systemInstruction),
      toolTok: estTok(toolsPayload),
      wrapTok: estTok(wrapHeader),
      snapTok: estTok(snapStr),
      totalEstTok: 0,
    };
    tokenMeta.totalEstTok = tokenMeta.sysTok + tokenMeta.toolTok + tokenMeta.wrapTok + tokenMeta.snapTok;

    const thinkingLevel = s.aiSettings?.thinkingLevel ?? 'high';

    const res = await callPlannerBrain({
      input: prompt,
      system_instruction: systemInstruction,
      tools: toolsPayload,
      thinking_level: thinkingLevel,
      planner_model: plannerModel,
      fallback_model: fallbackModel,
      preferFallback,
    });

    if (!res.ok) {
      const errMsg = res.error ?? 'Unknown planner API error';
      company.lastError = errMsg;
      company.lastStatus = 'error';
      console.error(`[AI planner error] ${company.name}:`, errMsg);
      appendAiDecisionLog(s, company, {
        brain: modelToBrainLabel(targetModel),
        event: trigger.events[0] ?? 'PLAN_REVIEW_DUE',
        action: 'api_error',
        rationale: errMsg.slice(0, 180),
        ok: false,
      });
      this.onToast(`${company.name} AI error: ${errMsg.slice(0, 90)}`, 'warn');
      advanceStrategicReviewWindow(company, now, 4);
      this.runHeuristic(s, company, trigger);
      return { ok: false, error: errMsg };
    }

    this.recordApiCall(s);
    company.lastError = undefined;
    company.lastInteractionId = undefined;

    let finalRes = res;
    if (finalRes.toolCalls.length === 0 && !finalRes.text) {
      console.warn(
        `[AI planner empty response] ${company.name} (${trigger.events.join(', ')}): model=${finalRes.modelUsed ?? plannerModel} returned no text and no tool calls.`
      );
      if (isDm && !preferFallback && targetModel.startsWith('gemma-4-')) {
        const retryRes = await callPlannerBrain({
          input: prompt,
          system_instruction: GENERAL_GAME_MECHANICS_PROMPT,
          tools: AI_TOOL_DECLARATIONS,
          thinking_level: s.aiSettings?.dmThinkingLevel ?? 'low',
          planner_model: 'gemini-3.5-flash-lite',
          fallback_model: fallbackModel,
          preferFallback: false,
        });
        if (retryRes.ok && (retryRes.toolCalls.length > 0 || retryRes.text)) {
          this.recordApiCall(s);
          finalRes = retryRes;
        }
      }
    }

    const brain = modelToBrainLabel(finalRes.modelUsed ?? targetModel);
    let sentDm = false;
    let updatedPlan = false;
    let totalExecCount = 0;
    const beforeMem = captureCompanyMemorySnapshot(company);
    const executedActions: string[] = [];
    const preMsgCount = s.partnerMessages.length;
    const pass1Summaries: string[] = [];
    const lookupBuildings: Record<string, unknown> = {};
    const lookupNotFound: string[] = [];
    const combinedThoughts: string[] = finalRes.thoughts ? [finalRes.thoughts] : [];
    const toolCallDetails: Array<{ name: string; ok: boolean; summary: string }> = [];
    let planOptions: string[] | undefined;
    let planReasoning: string | undefined;

    // Single-request DM + Replan order (TASK-20): queue/production/contract -> update_long_term_plan -> send_dm
    const orderedCalls = sortToolCallsForSingleTurnPivot(finalRes.toolCalls.slice(0, maxToolCalls));
    for (const tc of orderedCalls) {
      totalExecCount += 1;
      const tr = executeAiTool(
        s,
        company,
        tc.name,
        tc.arguments,
        this.onToast,
        (tid, ev, ctx) => this.enqueue(tid, ev, ctx)
      );
      if (tc.name === 'send_dm' && tr.ok) sentDm = true;
      if (tc.name === 'update_long_term_plan' && tr.ok) {
        updatedPlan = true;
        if (Array.isArray(tc.arguments.optionsConsidered)) {
          planOptions = tc.arguments.optionsConsidered.map((x) => String(x));
        }
        if (typeof tc.arguments.reasoningSummary === 'string') {
          planReasoning = tc.arguments.reasoningSummary;
        }
      }
      toolCallDetails.push({
        name: tc.name,
        ok: tr.ok,
        summary: tr.summary ?? tr.reason ?? (tr.ok ? 'ok' : 'failed'),
      });
      if (tr.ok && tc.name !== 'send_dm' && tc.name !== 'lookup_building_library') {
        executedActions.push(`${tc.name}: ${tr.summary ?? 'ok'}`);
      }
      if (tc.name === 'lookup_building_library' && tr.ok && tr.data) {
        const bMap = tr.data.buildings as Record<string, unknown> | undefined;
        if (bMap && typeof bMap === 'object') Object.assign(lookupBuildings, bMap);
        const nf = tr.data.notFound as string[] | undefined;
        if (Array.isArray(nf)) lookupNotFound.push(...nf);
      } else {
        pass1Summaries.push(`${tc.name}: ${tr.ok ? (tr.summary ?? 'ok') : `FAILED (${tr.reason ?? 'err'})`}`);
      }
      appendAiDecisionLog(s, company, {
        brain,
        event: trigger.events[0] ?? 'PLAN_REVIEW_DUE',
        action: tc.name,
        rationale: tr.summary ?? tr.reason ?? '',
        ok: tr.ok,
        meta: tokenMeta,
      });
    }

    // Bounded Pass 2 (TASK-06): minimal 2-line system instruction & excludes lookup_building_library
    if (!useGemma4 && Object.keys(lookupBuildings).length > 0 && totalExecCount < maxToolCalls) {
      const followupContext = {
        id: company.id,
        cash: Math.round(company.cash),
        empty: company.plots.filter((p) => !p.buildingType).map((p) => p.index),
        idle: company.plots.filter((p) => p.buildingType && !p.construction && !p.production && !p.retail).map((p) => p.index),
        pass1Executed: pass1Summaries,
        lookupResult: { buildings: lookupBuildings, notFound: lookupNotFound },
      };
      const pass2Sys = 'Pass 2: finish the 1-turn plan using lookupResult. Do not repeat pass1Executed.';
      const pass2Tools = getToolsForIntent('pass2');
      const followupPrompt = `DATA:${JSON.stringify(followupContext)}`;

      const res2 = await callPlannerBrain({
        input: followupPrompt,
        system_instruction: pass2Sys,
        tools: pass2Tools,
        thinking_level: thinkingLevel,
        planner_model: plannerModel,
        fallback_model: fallbackModel,
        preferFallback,
      });
      if (res2.ok) {
        this.recordApiCall(s);
        if (res2.thoughts) combinedThoughts.push(`--- Pass 2 Thought ---\n${res2.thoughts}`);
        const brain2 = modelToBrainLabel(res2.modelUsed ?? targetModel);
        const pass2Meta: AiTokenBreakdownMeta = {
          sysTok: estTok(pass2Sys),
          toolTok: estTok(pass2Tools),
          wrapTok: estTok('DATA:'),
          snapTok: estTok(followupPrompt) - estTok('DATA:'),
          totalEstTok: estTok(pass2Sys) + estTok(pass2Tools) + estTok(followupPrompt),
        };
        for (const tc of sortToolCallsForSingleTurnPivot(res2.toolCalls)) {
          if (totalExecCount >= 20) break;
          if (tc.name === 'lookup_building_library') continue;
          totalExecCount += 1;
          const tr = executeAiTool(
            s,
            company,
            tc.name,
            tc.arguments,
            this.onToast,
            (tid, ev, ctx) => this.enqueue(tid, ev, ctx)
          );
          if (tc.name === 'send_dm' && tr.ok) sentDm = true;
          if (tc.name === 'update_long_term_plan' && tr.ok) {
            updatedPlan = true;
            if (Array.isArray(tc.arguments.optionsConsidered)) {
              planOptions = tc.arguments.optionsConsidered.map((x) => String(x));
            }
            if (typeof tc.arguments.reasoningSummary === 'string') {
              planReasoning = tc.arguments.reasoningSummary;
            }
          }
          toolCallDetails.push({
            name: tc.name,
            ok: tr.ok,
            summary: tr.summary ?? tr.reason ?? (tr.ok ? 'ok' : 'failed'),
          });
          if (tr.ok && tc.name !== 'send_dm') {
            executedActions.push(`${tc.name}: ${tr.summary ?? 'ok'}`);
          }
          appendAiDecisionLog(s, company, {
            brain: brain2,
            event: trigger.events[0] ?? 'PLAN_REVIEW_DUE',
            action: tc.name,
            rationale: tr.summary ?? tr.reason ?? '',
            ok: tr.ok,
            meta: pass2Meta,
          });
        }
      }
    }

    // Always advance the 2-6h review timer on strategic review calls even if planner skipped update_long_term_plan
    if (!updatedPlan && !isDm) {
      advanceStrategicReviewWindow(company, now, 4);
    }

    if (isDm && !sentDm) {
      const reply = finalRes.text?.trim() || `Thanks for the message from ${s.companyName}. We'll keep watching ${company.specialty} demand closely.`;
      const tr = executeAiTool(
        s,
        company,
        'send_dm',
        { targetCompanyId: 'player', message: reply },
        this.onToast,
        (tid, ev, ctx) => this.enqueue(tid, ev, ctx)
      );
      appendAiDecisionLog(s, company, {
        brain,
        event: 'PLAYER_DM_RECEIVED',
        action: 'send_dm',
        rationale: reply.slice(0, 110),
        ok: tr.ok,
      });
    }

    // Persist full deep thoughts, BOM calculations, compared options, and tool call details
    const insight: AiMessageInsight = {
      modelUsed: finalRes.modelUsed ?? targetModel,
      thinkingLevel,
      event: trigger.events[0] ?? 'PLAN_REVIEW_DUE',
      timestampMs: Date.now(),
      thoughts: combinedThoughts.join('\n\n').trim() || undefined,
      bomRows,
      upgRows,
      expRows,
      optionsConsidered: planOptions ?? company.memory.strategicPlan?.optionsConsidered,
      reasoningSummary: planReasoning ?? company.memory.strategicPlan?.reasoningSummary,
      toolCalls: toolCallDetails,
    };
    company.lastInsight = insight;

    // Attach trust, memory effects & full AI insight to the newly sent partner DM message(s)
    if ((isDm || sentDm) && s.partnerMessages.length >= preMsgCount) {
      const effects = computeAiMessageEffect(beforeMem, captureCompanyMemorySnapshot(company), executedActions);
      for (let i = s.partnerMessages.length - 1; i >= Math.max(0, preMsgCount - 1); i--) {
        const pm = s.partnerMessages[i];
        if (pm.partnerId === company.id && pm.sender === 'partner' && !pm.effects) {
          pm.effects = effects;
          pm.insight = insight;
          break;
        }
      }
    }
    return { ok: true, fallbackTriggered: finalRes.fallbackTriggered };
  }

  private executeDecisionChoice(
    s: GameState,
    company: AiCompanyState,
    trigger: PendingAiTrigger,
    choice: string
  ): void {
    const ev = trigger.events[0] ?? 'IDLE_PLOT_CHECK';
    if (choice === 'start_production') {
      const eligible = company.plots.filter(
        (p) => p.buildingType && !p.construction && !p.retail && (BUILDINGS[p.buildingType]?.recipes.length ?? 0) > 0 && (!p.production || (p.productionQueue?.length ?? 0) < 5)
      );
      if (eligible.length > 0) {
        const patterns = [
          [2, 4, 3, 4, 2, 3, 4, 2],
          [3, 4, 2, 4, 3, 4, 2, 2],
          [1, 3, 4, 2, 4, 3, 4, 3],
        ];
        const schedules = eligible.map((p, idx) => {
          const def = BUILDINGS[p.buildingType!];
          const primaryRec = def.recipes[0];
          const altRec = def.recipes[Math.min(idx % def.recipes.length, def.recipes.length - 1)] ?? primaryRec;
          const usedHrs = p.production ? Math.max(0, p.production.hoursPerBatch - p.production.hoursElapsed) : 0;
          let rem = Math.max(0, Math.round(24 - usedHrs));
          const pat = patterns[idx % patterns.length];
          const blocks: Array<{ recipeId: string; quality: number; hours: number; buyMissingInputs: boolean }> = [];
          for (let bi = 0; bi < pat.length && rem >= 1; bi++) {
            const h = Math.min(4, Math.max(1, pat[bi] <= rem ? pat[bi] : rem));
            blocks.push({ recipeId: bi === 0 && idx % 2 === 1 ? altRec.id : primaryRec.id, quality: 0, hours: h, buyMissingInputs: true });
            rem -= h;
          }
          return {
            plotIndex: p.index,
            mode: p.production ? 'append' : 'replace_queued',
            blocks,
          };
        }).filter((sc) => sc.blocks.length > 0);
        const tr = executeAiTool(s, company, 'set_daily_queue', { horizonHours: 24, strategyNote: 'decision-2 varied 24h fill (max 4h)', schedules }, this.onToast);
        appendAiDecisionLog(s, company, { brain: 'decision-2', event: ev, action: 'set_daily_queue', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
        return;
      }
    }
    if (choice === 'market_sell') {
      const lot = company.inventory.find((l) => l.qty >= 10 && !l.itemId.includes('research'));
      if (lot) {
        const tr = executeAiTool(s, company, 'market_sell', { itemId: lot.itemId, quality: lot.quality, qty: Math.floor(lot.qty * 0.5) }, this.onToast);
        appendAiDecisionLog(s, company, { brain: 'decision-2', event: ev, action: 'market_sell', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
        return;
      }
    }
    if (choice === 'upgrade_building') {
      const idle = company.plots.find((p) => p.buildingType && !p.construction && !p.production && !p.retail && p.level < 8);
      if (idle) {
        const tr = executeAiTool(s, company, 'upgrade_building', { plotIndex: idle.index, buyMissing: true }, this.onToast);
        appendAiDecisionLog(s, company, { brain: 'decision-2', event: ev, action: 'upgrade_building', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
        return;
      }
    }
    appendAiDecisionLog(s, company, {
      brain: 'decision-2',
      event: ev,
      action: 'hold',
      rationale: 'Maintained current operations.',
      ok: true,
    });
  }

  public runHeuristic(s: GameState, company: AiCompanyState, trigger: PendingAiTrigger): void {
    const ev = trigger.events[0] ?? 'IDLE_PLOT_CHECK';
    if (ev === 'PLAYER_DM_RECEIVED') {
      const msg = `We're running ${company.specialty} in offline/heuristic mode right now (Trust: ${company.memory.playerTrust}). Send a fair contract anytime!`;
      executeAiTool(s, company, 'send_dm', { targetCompanyId: 'player', message: msg }, this.onToast);
      appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'send_dm', rationale: 'Auto-reply (AI offline/unconfigured).', ok: true });
      return;
    }

    if (ev === 'CONTRACT_RECEIVED' || ev === 'AI_CONTRACT_RECEIVED') {
      const snap = buildCompactAiSnapshot(s, company);
      const evalC = snap.evaluatedContracts[0];
      if (evalC) {
        const accept = evalC.canExecute && (evalC.verdictHint === 'win_win' || evalC.verdictHint === 'fair');
        const reason = !evalC.canExecute
          ? evalC.blockerReason ?? 'Missing stock/cash/transport.'
          : `Offer $${evalC.unitPrice.toFixed(2)} vs Exchange net $${evalC.exchangeNetAfterFeeAndTransport.toFixed(2)}.`;
        const tr = executeAiTool(
          s,
          company,
          accept ? 'accept_contract' : 'decline_contract',
          accept ? { contractId: evalC.id } : { contractId: evalC.id, reason },
          this.onToast,
          (tid, e, ctx) => this.enqueue(tid, e, ctx)
        );
        appendAiDecisionLog(s, company, {
          brain: 'heuristic',
          event: ev,
          action: accept ? 'accept_contract' : 'decline_contract',
          rationale: `[${evalC.verdictHint}] Spot $${evalC.spotPriceAtQ.toFixed(2)} vs offer $${evalC.unitPrice.toFixed(2)}`,
          ok: tr.ok,
        });
        return;
      }
      const pending = s.contracts.find((c) => c.partnerId === company.id && c.status === 'pending_outgoing');
      if (pending) {
        const spot = getSpotPrice(s, pending.itemId, pending.quality);
        const fair = pending.direction === 'buy_from_player'
          ? pending.unitPrice <= spot * 1.02
          : pending.unitPrice >= spot * 0.96;
        const tr = executeAiTool(s, company, fair ? 'accept_contract' : 'decline_contract', { contractId: pending.id, reason: `Spot $${spot.toFixed(2)} vs offer $${pending.unitPrice.toFixed(2)}` }, this.onToast);
        appendAiDecisionLog(s, company, {
          brain: 'heuristic',
          event: ev,
          action: fair ? 'accept_contract' : 'decline_contract',
          rationale: `Spot $${spot.toFixed(2)} vs offer $${pending.unitPrice.toFixed(2)}`,
          ok: tr.ok,
        });
        return;
      }
    }

    // Deep 24h Supply-Chain BOM & Varied Multi-Route Planner (heuristic/offline fallback)
    const snap = buildCompactAiSnapshot(s, company);
    let actionsTaken = 0;

    // 1) Stock any idle retail plot first
    for (const pView of snap.plots) {
      if (!pView.isIdle || !pView.buildingType) continue;
      const dossier = snap.buildingCatalog[pView.buildingType];
      if (!dossier?.isRetail || !dossier.retailCatalog || dossier.retailCatalog.length === 0) continue;
      const bestStocked = dossier.retailCatalog.find((ri) => ri.stockOwned > 0);
      if (bestStocked) {
        const qty = Math.max(1, Math.min(bestStocked.stockOwned, Math.ceil(bestStocked.estUnitsPerHrLv1At105Pct * pView.level * 6)));
        const tr = executeAiTool(
          s,
          company,
          'start_retail',
          { plotIndex: pView.index, itemId: bestStocked.itemId, quality: 0, qty, unitPrice: Math.round(bestStocked.spotQ0 * 1.05 * 100) / 100 },
          this.onToast
        );
        if (tr.ok) {
          actionsTaken += 1;
          appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'start_retail', rationale: tr.summary ?? '', ok: true });
        }
      }
    }

    // 2) Compute real 24h BOM (need24 vs stock vs internal makeC vs Exchange buyC)
    type ScoredRecipe = {
      recipeId: string;
      outputId: string;
      profitPerHr: number;
      unitMakeCost: number;
      unitsPerHr: number;
      inputs: Array<{ itemId: string; qtyPerBatch: number; deficitPerBatch: number }>;
    };
    const plotCandidates: Array<{
      plotIndex: number;
      buildingType: string;
      freeHrs: number;
      isRunning: boolean;
      ranked: ScoredRecipe[];
    }> = [];
    const inputDemand24 = new Map<string, number>();
    const inputBestMakeCost = new Map<string, number>();
    const inputCanMakeByType = new Map<string, string>();
    const invStock = (id: string) => company.inventory.filter((l) => l.itemId === id).reduce((a, l) => a + l.qty, 0);

    for (const pView of snap.plots) {
      if (!pView.buildingType || pView.queueHoursFree < 2) continue;
      const plotObj = company.plots[pView.index];
      if (!plotObj || plotObj.construction || plotObj.retail) continue;
      const dossier = snap.buildingCatalog[pView.buildingType];
      if (!dossier || dossier.recipes.length === 0) continue;
      const lv = Math.max(1, pView.level);
      const ab = BUILDINGS[pView.buildingType]?.hasAbundance && typeof plotObj.abundance === 'number' ? Math.max(0.1, plotObj.abundance) : 1;
      const ranked: ScoredRecipe[] = dossier.recipes
        .map((r) => {
          const hrs = Math.max(0.05, r.hoursPerBatchLv1 / (lv * ab));
          const spot = Math.max(0.01, getSpotPrice(s, r.outputId, 0));
          const inputCost = r.inputs.reduce((sum, inp) => sum + inp.qtyPerBatch * getSpotPrice(s, inp.itemId, 0), 0);
          const wageBatch = r.wagePerBatchLv1 * lv * hrs / Math.max(0.05, r.hoursPerBatchLv1);
          const unitMakeCost = (inputCost + wageBatch) / Math.max(1, r.outputQty);
          const profitPerHr = (r.outputQty * spot * 0.97 - inputCost - wageBatch) / hrs;
          const prevMake = inputBestMakeCost.get(r.outputId);
          if (prevMake === undefined || unitMakeCost < prevMake) {
            inputBestMakeCost.set(r.outputId, unitMakeCost);
            inputCanMakeByType.set(r.outputId, r.recipeId);
          }
          return {
            recipeId: r.recipeId,
            outputId: r.outputId,
            profitPerHr,
            unitMakeCost,
            unitsPerHr: r.outputQty / hrs,
            inputs: r.inputs,
          };
        })
        .sort((a, b) => b.profitPerHr - a.profitPerHr);

      // Accumulate 24h BOM inputs needed by top recipe on each plot
      const top = ranked[0];
      if (top) {
        const batches24 = pView.queueHoursFree / Math.max(0.05, top.unitsPerHr > 0 ? 1 : 1);
        const recDef = BUILDINGS[pView.buildingType]?.recipes.find((rr) => rr.id === top.recipeId);
        if (recDef) {
          const realHrs = Math.max(0.05, recDef.hoursPerBatch / (lv * ab));
          for (const inp of recDef.inputs) {
            inputDemand24.set(inp.itemId, (inputDemand24.get(inp.itemId) ?? 0) + Math.round(inp.qty * (pView.queueHoursFree / realHrs)));
          }
        }
        void batches24;
      }
      plotCandidates.push({
        plotIndex: pView.index,
        buildingType: pView.buildingType,
        freeHrs: Math.min(24, Math.floor(pView.queueHoursFree)),
        isRunning: Boolean(plotObj.production),
        ranked,
      });
    }

    // Decide MAKE vs BUY for each required input
    const makeInputNotes: string[] = [];
    const inputsToSelfMake = new Map<string, number>(); // itemId -> hours to allocate across eligible plots
    for (const [itemId, need] of inputDemand24.entries()) {
      const stock = Math.round(invStock(itemId));
      const deficit = Math.max(0, need - stock);
      if (deficit <= 0) continue;
      const buyC = getSpotPrice(s, itemId, 0);
      const makeC = inputBestMakeCost.get(itemId);
      if (makeC !== undefined && makeC < buyC * 0.97) {
        inputsToSelfMake.set(itemId, deficit);
        makeInputNotes.push(`${itemId}: need ${need}, have ${stock} → MAKE (make $${makeC.toFixed(2)} < buy $${buyC.toFixed(2)})`);
      } else {
        makeInputNotes.push(`${itemId}: need ${need}, have ${stock} → BUY ($${buyC.toFixed(2)} vs make ${makeC !== undefined ? `$${makeC.toFixed(2)}` : 'n/a'})`);
      }
    }

    // Build varied non-repetitive block duration schedules (1..4h max, summing cleanly to freeHrs)
    const durationPatterns = [
      [2, 4, 3, 4, 2, 3, 4, 2],
      [3, 4, 2, 4, 3, 4, 2, 2],
      [1, 3, 4, 2, 4, 3, 4, 3],
      [4, 2, 3, 4, 2, 3, 3, 3],
      [2, 3, 4, 3, 4, 2, 4, 2],
      [3, 2, 4, 3, 2, 4, 3, 3],
    ];
    const buildHoursList = (total: number, seed: number): number[] => {
      const pat = durationPatterns[seed % durationPatterns.length];
      const out: number[] = [];
      let rem = Math.max(0, Math.round(total));
      let idx = 0;
      while (rem >= 1 && out.length < 16) {
        const pref = pat[idx % pat.length];
        const h = rem <= 4 ? rem : Math.min(4, Math.max(1, pref));
        out.push(h);
        rem -= h;
        idx += 1;
      }
      return out;
    };

    const siblingCount = new Map<string, number>();
    const queueSchedules: Array<{
      plotIndex: number;
      mode: 'append' | 'replace_queued';
      blocks: Array<{ recipeId: string; quality: number; hours: number; buyMissingInputs: boolean }>;
    }> = [];
    const routeHighlights: string[] = [];
    const compactForBom = buildCompactAiSnapshotForGemma4(s, company);
    const bomRows = Array.isArray(compactForBom.bom) ? (compactForBom.bom as unknown[]) : undefined;
    const upgRows = Array.isArray(compactForBom.upg) ? (compactForBom.upg as unknown[]) : undefined;
    const expRows = Array.isArray(compactForBom.exp) ? (compactForBom.exp as unknown[]) : undefined;
    const emptyPlotList = Array.isArray(compactForBom.emptyPlots) ? (compactForBom.emptyPlots as number[]) : [];
    const calcThoughtLines: string[] = [
      `=== 24H SUPPLY-CHAIN, UPGRADE & EXPANSION AUDIT (${company.name}) ===`,
      `Cash: $${Math.round(company.cash).toLocaleString()} | Phase: ${s.economyPhase} (${String(compactForBom.phaseMult ?? 1)}x speed) | Ready Plots: ${plotCandidates.length} | Empty Plots: ${emptyPlotList.length}${emptyPlotList.length > 0 ? ` (${emptyPlotList.map((i) => `P${i}`).join(',')})` : ''}`,
      ``,
      `1) PLOT PROFIT/HR RANKINGS:`,
    ];
    for (const pc of plotCandidates) {
      const top3 = pc.ranked
        .slice(0, 3)
        .map((r) => `${r.outputId} ($${r.profitPerHr.toFixed(1)}/h, make $${r.unitMakeCost.toFixed(2)}/u, ${r.unitsPerHr.toFixed(1)}u/h)`)
        .join(' | ');
      calcThoughtLines.push(`  • P${pc.plotIndex} ${pc.buildingType} (${pc.freeHrs}h free): ${top3}`);
    }
    calcThoughtLines.push(``, `2) 24H BOM & MAKE-VS-BUY CALCULATIONS:`);
    if (makeInputNotes.length > 0) {
      for (const note of makeInputNotes) calcThoughtLines.push(`  • ${note}`);
    } else {
      calcThoughtLines.push(`  • Zero input deficits across all planned 24h runs.`);
    }

    // 2b) Evaluate Building Upgrade, Robot & New-Plot Expansion ROI (exact build/upgrade duration + post-construction 24h window!)
    const extraToolCalls: Array<{ name: string; ok: boolean; summary: string }> = [];
    const constructingPlotExtras: Array<{
      plotIndex: number;
      buildingType: string;
      constKind: 'building' | 'upgrading';
      constHrsLeft: number;
      targetLevel: number;
      postFreeHrs: number;
    }> = [];
    let upgradeDecisionNote = 'No eligible idle upgrade or expansion met ROI + cash reserve threshold.';
    const upgData = Array.isArray(upgRows) && upgRows.length > 1
      ? upgRows.slice(1).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 12)
      : [];
    const expData = Array.isArray(expRows) && expRows.length > 1
      ? expRows.slice(1).filter((r): r is unknown[] => Array.isArray(r) && r.length >= 7)
      : [];

    calcThoughtLines.push(``, `2b) UPGRADE, ROBOT & NEW-PLOT EXPANSION ROI AUDIT:`);
    if (upgData.length === 0 && expData.length === 0) {
      calcThoughtLines.push(`  • No upgrade or expansion candidates available.`);
    } else {
      for (const r of upgData.slice(0, 5)) {
        const pi = Number(r[0]);
        const bldg = String(r[1]);
        const lv = Number(r[2]);
        const nextLv = Number(r[3]);
        const costUsd = Number(r[4]);
        const hrs = Number(r[5]);
        const gainHr = Number(r[6]);
        const paybackH = Number(r[7]);
        const isIdle = Number(r[8]) === 1;
        const afford = Number(r[9]) === 1;
        const robCost = Number(r[10]);
        const robPaybackH = Number(r[11]);
        const rem24 = Math.max(0, 24 - hrs).toFixed(1);
        const robPart = robCost > 0 ? ` | Robots $${robCost.toLocaleString()} (${robPaybackH > 0 ? `${robPaybackH.toFixed(0)}h payback` : 'n/a'})` : '';
        calcThoughtLines.push(
          `  • UPG P${pi} ${bldg} Lv.${lv}→${nextLv}: $${costUsd.toLocaleString()} (${hrs.toFixed(1)}h build → ${rem24}h left in 24h), +$${gainHr.toFixed(2)}/h, ${paybackH > 0 ? `${paybackH.toFixed(0)}h payback` : 'low/zero gain'} [${isIdle ? 'IDLE' : 'BUSY'}, ${afford ? 'AFFORD' : 'SHORT'}]${robPart}`
        );
      }
      if (expData.length > 0 && emptyPlotList.length > 0) {
        for (const r of expData.slice(0, 4)) {
          const bId = String(r[0]);
          const costUsd = Number(r[1]);
          const hrs = Number(r[2]);
          const rem24 = Number(r[3]);
          const profHr = Number(r[4]);
          const paybackH = Number(r[5]);
          const afford = Number(r[6]) === 1;
          calcThoughtLines.push(
            `  • NEW PLOT ${bId} Lv.1 (empty ${emptyPlotList.map((i) => `P${i}`).join(',')}): $${costUsd.toLocaleString()} (${hrs.toFixed(1)}h build → ${rem24.toFixed(1)}h left in 24h), +$${profHr.toFixed(2)}/h, ${paybackH > 0 ? `${paybackH.toFixed(0)}h payback` : 'n/a'} [${afford ? 'AFFORD' : 'SHORT'}]`
          );
        }
      }

      // Evaluate best idle upgrade
      const bestIdleUpg = upgData.find((r) => {
        const costUsd = Number(r[4]);
        const paybackH = Number(r[7]);
        const isIdle = Number(r[8]) === 1;
        const afford = Number(r[9]) === 1;
        return isIdle && afford && paybackH > 0 && paybackH <= 180 && company.cash - costUsd >= Math.max(1500, costUsd * 0.25);
      });
      // Evaluate best robot install
      const bestRobot = upgData
        .filter((r) => {
          const robCost = Number(r[10]);
          const robPaybackH = Number(r[11]);
          return robCost > 0 && robPaybackH > 0 && robPaybackH <= 220 && company.cash - robCost >= Math.max(1500, robCost * 0.3);
        })
        .sort((a, b) => Number(a[11]) - Number(b[11]))[0];
      // Evaluate best new-plot expansion build
      const bestNewBuild =
        emptyPlotList.length > 0
          ? expData.find((r) => {
              const costUsd = Number(r[1]);
              const paybackH = Number(r[5]);
              const afford = Number(r[6]) === 1;
              return afford && paybackH > 0 && paybackH <= 200 && company.cash - costUsd >= Math.max(2000, costUsd * 0.3);
            })
          : undefined;

      const upgPayback = bestIdleUpg ? Number(bestIdleUpg[7]) : Infinity;
      const robPayback = bestRobot ? Number(bestRobot[11]) : Infinity;
      const expPayback = bestNewBuild ? Number(bestNewBuild[5]) : Infinity;
      const notes: string[] = [];

      // Choose the best ROI expansion or upgrade (and if cash is huge, we can expand AND upgrade!)
      let didUpgrade = false;
      let didBuild = false;

      if (bestNewBuild && expPayback <= upgPayback && expPayback <= robPayback) {
        const targetPlotIdx = emptyPlotList[0];
        const bId = String(bestNewBuild[0]);
        const buildHrs = Number(bestNewBuild[2]);
        const costUsd = Number(bestNewBuild[1]);
        const trBuild = executeAiTool(s, company, 'build_building', { plotIndex: targetPlotIdx, buildingType: bId, buyMissing: true }, this.onToast);
        extraToolCalls.push({ name: 'build_building', ok: trBuild.ok, summary: trBuild.summary ?? trBuild.reason ?? '' });
        if (trBuild.ok) {
          actionsTaken += 1;
          didBuild = true;
          notes.push(`BUILT ${bId} on P${targetPlotIdx} ($${costUsd.toLocaleString()}, ${buildHrs.toFixed(1)}h build → ${Math.max(0, 24 - buildHrs).toFixed(1)}h post-build, ${expPayback.toFixed(0)}h payback)`);
          appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'build_building', rationale: notes[notes.length - 1], ok: true });
        }
      }

      if (!didBuild && bestIdleUpg && upgPayback <= robPayback) {
        const targetIdx = Number(bestIdleUpg[0]);
        const targetBldg = String(bestIdleUpg[1]);
        const nextLv = Number(bestIdleUpg[3]);
        const upgHrs = Number(bestIdleUpg[5]);
        const costUsd = Number(bestIdleUpg[4]);
        const trUpg = executeAiTool(s, company, 'upgrade_building', { plotIndex: targetIdx, buyMissing: true }, this.onToast);
        extraToolCalls.push({ name: 'upgrade_building', ok: trUpg.ok, summary: trUpg.summary ?? trUpg.reason ?? '' });
        if (trUpg.ok) {
          actionsTaken += 1;
          didUpgrade = true;
          notes.push(`UPGRADED P${targetIdx} ${targetBldg} → Lv.${nextLv} ($${costUsd.toLocaleString()}, ${upgHrs.toFixed(1)}h upgrade → ${Math.max(0, 24 - upgHrs).toFixed(1)}h post-upgrade, ${upgPayback.toFixed(0)}h payback)`);
          appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'upgrade_building', rationale: notes[notes.length - 1], ok: true });
        }
      } else if (!didBuild && !didUpgrade && bestRobot) {
        const targetIdx = Number(bestRobot[0]);
        const targetBldg = String(bestRobot[1]);
        const trRob = executeAiTool(s, company, 'install_robots', { plotIndex: targetIdx }, this.onToast);
        extraToolCalls.push({ name: 'install_robots', ok: trRob.ok, summary: trRob.summary ?? trRob.reason ?? '' });
        if (trRob.ok) {
          actionsTaken += 1;
          notes.push(`INSTALLED ROBOTS on P${targetIdx} ${targetBldg} (-3% wages, ${robPayback.toFixed(0)}h payback, $${Number(bestRobot[10]).toLocaleString()})`);
          appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'install_robots', rationale: notes[notes.length - 1], ok: true });
        }
      }

      if (notes.length > 0) {
        upgradeDecisionNote = notes.join(' | ');
      } else if (expData.length > 0 && emptyPlotList.length > 0 && Number(expData[0][5]) > 0 && Number(expData[0][6]) === 1) {
        upgradeDecisionNote = `Deferred expansion (${expData[0][0]}, ${Number(expData[0][5]).toFixed(0)}h payback) to protect cash buffer`;
      } else if (upgData.length > 0) {
        const topRow = upgData[0];
        const reason =
          Number(topRow[8]) === 0
            ? `top ROI P${topRow[0]} ${topRow[1]} Lv.${topRow[2]}→${topRow[3]} (${Number(topRow[7]).toFixed(0)}h payback, ${Number(topRow[5]).toFixed(1)}h build) is currently busy — hold until idle`
            : Number(topRow[9]) === 0
            ? `need $${Math.max(0, Math.round(Number(topRow[4]) - company.cash)).toLocaleString()} more cash for P${topRow[0]} ${topRow[1]} Lv.${topRow[3]}`
            : `preserving cash buffer ahead of ${Number(topRow[7]).toFixed(0)}h payback`;
        upgradeDecisionNote = `Deferred upgrade: ${reason}`;
      }
      calcThoughtLines.push(`  → Decision: ${upgradeDecisionNote}`);
    }

    // Collect EVERY plot currently constructing/upgrading (newly started OR already in progress!) to plan the EXACT remaining 24h window AFTER it finishes!
    const activeConstPlotSet = new Set<number>();
    for (const p of company.plots) {
      if (!p.buildingType || !p.construction) continue;
      const def = BUILDINGS[p.buildingType];
      if (!def || def.recipes.length === 0) continue;
      activeConstPlotSet.add(p.index);
      const constHrsLeft = Math.max(0.1, p.construction.hoursTotal - p.construction.hoursElapsed);
      const existingPostQ = (p.productionQueue ?? []).reduce(
        (sum, qOrd) => sum + Math.max(0, qOrd.batchesTotal * qOrd.hoursPerBatch),
        0
      );
      const postFreeHrs = Math.max(0, Math.round(24 - constHrsLeft - existingPostQ));
      if (postFreeHrs >= 1) {
        constructingPlotExtras.push({
          plotIndex: p.index,
          buildingType: p.buildingType,
          constKind: p.construction.kind === 'upgrading' ? 'upgrading' : 'building',
          constHrsLeft,
          targetLevel: p.construction.targetLevel,
          postFreeHrs,
        });
      }
    }

    const activePlotCandidates = plotCandidates.filter((pc) => !activeConstPlotSet.has(pc.plotIndex));
    for (let pi = 0; pi < activePlotCandidates.length; pi++) {
      const pc = activePlotCandidates[pi];
      const sibIdx = siblingCount.get(pc.buildingType) ?? 0;
      siblingCount.set(pc.buildingType, sibIdx + 1);
      const hrsList = buildHoursList(pc.freeHrs, pi + sibIdx);
      if (hrsList.length === 0) continue;

      const primary = pc.ranked[0];
      const secondary = pc.ranked.find((r) => r.recipeId !== primary.recipeId && r.profitPerHr >= Math.max(0, primary.profitPerHr * 0.65)) ?? pc.ranked[1] ?? primary;
      const selfMakeRec = pc.ranked.find((r) => inputsToSelfMake.has(r.outputId));
      const blocks: Array<{ recipeId: string; quality: number; hours: number; buyMissingInputs: boolean }> = [];

      let allocatedInputHrs = 0;
      const desiredInputHrs =
        selfMakeRec && (inputsToSelfMake.get(selfMakeRec.outputId) ?? 0) > 0
          ? Math.min(4, Math.max(1, Math.round((inputsToSelfMake.get(selfMakeRec.outputId) ?? 0) / Math.max(0.5, selfMakeRec.unitsPerHr))))
          : 0;

      for (let bi = 0; bi < hrsList.length; bi++) {
        const h = hrsList[bi];
        let pick = primary;
        if (selfMakeRec && allocatedInputHrs < desiredInputHrs && bi === 0) {
          pick = selfMakeRec;
          allocatedInputHrs += h;
          const remDef = Math.max(0, (inputsToSelfMake.get(selfMakeRec.outputId) ?? 0) - selfMakeRec.unitsPerHr * h);
          inputsToSelfMake.set(selfMakeRec.outputId, remDef);
        } else if (secondary.recipeId !== primary.recipeId && (bi % 3 === (sibIdx % 2 === 0 ? 2 : 1) || (sibIdx >= 1 && bi === hrsList.length - 1))) {
          pick = secondary;
        }
        const unlockedQ = Math.min(company.qualityUnlocks[pick.outputId] ?? 0, 12);
        const recInputs = pick.inputs.length;
        const q = recInputs === 0 ? unlockedQ : 0;
        blocks.push({ recipeId: pick.recipeId, quality: q, hours: h, buyMissingInputs: true });
      }

      if (blocks.length > 0) {
        queueSchedules.push({
          plotIndex: pc.plotIndex,
          mode: pc.isRunning ? 'append' : 'replace_queued',
          blocks,
        });
        routeHighlights.push(`P${pc.plotIndex}:${blocks.map((b) => `${b.recipeId.replace(/^rec_/, '')}(${b.hours}h)`).join('+')}`);
      }
    }

    // Add post-upgrade / post-build production schedules sized at targetLevel for the EXACT remaining 24h window!
    for (let ci = 0; ci < constructingPlotExtras.length; ci++) {
      const ce = constructingPlotExtras[ci];
      const def = BUILDINGS[ce.buildingType];
      if (!def || def.recipes.length === 0) continue;
      const hrsList = buildHoursList(ce.postFreeHrs, ci + activePlotCandidates.length);
      if (hrsList.length === 0) continue;
      const scoredPost = def.recipes
        .map((r) => {
          const hrs = Math.max(0.05, r.hoursPerBatch / Math.max(1, ce.targetLevel));
          const spot = Math.max(0.01, getSpotPrice(s, r.outputId, 0));
          const inpC = r.inputs.reduce((sum, inp) => sum + inp.qty * getSpotPrice(s, inp.itemId, 0), 0);
          return { r, profHr: (r.outputQty * spot * 0.97 - inpC) / hrs };
        })
        .sort((a, b) => b.profHr - a.profHr);
      const primary = scoredPost[0].r;
      const secondary = scoredPost[1]?.r ?? primary;
      const blocks = hrsList.map((h, bi) => {
        const pick = secondary.id !== primary.id && bi % 3 === 1 ? secondary : primary;
        const unlockedQ = Math.min(company.qualityUnlocks[pick.outputId] ?? 0, 12);
        return { recipeId: pick.id, quality: pick.inputs.length === 0 ? unlockedQ : 0, hours: h, buyMissingInputs: true };
      });
      queueSchedules.push({
        plotIndex: ce.plotIndex,
        mode: 'append',
        blocks,
      });
      const tag = ce.constKind === 'upgrading' ? `UPG→Lv${ce.targetLevel}(${ce.constHrsLeft.toFixed(1)}h)` : `BUILD(${ce.constHrsLeft.toFixed(1)}h)`;
      routeHighlights.push(`P${ce.plotIndex}[${tag}→${blocks.map((b) => `${b.recipeId.replace(/^rec_/, '')}(${b.hours}h)`).join('+')}]`);
    }

    if (queueSchedules.length > 0 || extraToolCalls.length > 0) {
      const bomSummary = makeInputNotes.length > 0 ? makeInputNotes.join('; ') : 'Self-sufficient / zero input deficit';
      const optionsConsidered = [
        'A) Self-sufficient: produce all cheaper inputs internally before selling finished goods',
        'B) Max-margin: buy all inputs on Exchange and dedicate every plot to #1 profit/hr item',
        `C) Growth + Post-Build 24h (chosen): ${upgradeDecisionNote}; MAKE inputs where makeC < buyC, BUY deficits, fill 24h incl. post-upgrade/build window (max 4h blocks)`,
      ];
      const reasoningSummary = `Upgrade/Expand: ${upgradeDecisionNote}. BOM: ${bomSummary}.${routeHighlights.length > 0 ? ` Schedule: ${routeHighlights.join(' | ')}` : ''}`;
      calcThoughtLines.push(``, `3) SCHEDULE CHOSEN (24H INCL. POST-BUILD/UPGRADE, MAX 4H BLOCKS):`);
      if (routeHighlights.length > 0) {
        for (const rh of routeHighlights) calcThoughtLines.push(`  • ${rh}`);
      } else {
        calcThoughtLines.push(`  • Construction fills the full 24h window.`);
      }

      executeAiTool(
        s,
        company,
        'update_long_term_plan',
        {
          currentGoal: `24h growth+hybrid route (${upgradeDecisionNote.slice(0, 52)})`,
          horizonHours: 24,
          phase: 'optimization',
          optionsConsidered,
          reasoningSummary,
          planSteps: [upgradeDecisionNote, ...routeHighlights].slice(0, 6),
        },
        this.onToast
      );
      const toolCallsOut: Array<{ name: string; ok: boolean; summary: string }> = [
        ...extraToolCalls,
        { name: 'update_long_term_plan', ok: true, summary: `Saved compared routes + BOM, upgrade & expansion ROI audit` },
      ];
      if (queueSchedules.length > 0) {
        const tr = executeAiTool(
          s,
          company,
          'set_daily_queue',
          { horizonHours: 24, strategyNote: `Growth+Hybrid 24h plan (incl. post-build/upgrade, max 4h): ${bomSummary}`, schedules: queueSchedules },
          this.onToast
        );
        toolCallsOut.push({ name: 'set_daily_queue', ok: tr.ok, summary: tr.summary ?? tr.reason ?? '' });
        if (tr.ok) {
          actionsTaken += queueSchedules.length;
          appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'set_daily_queue', rationale: tr.summary ?? '', ok: true });
        }
      }
      company.lastInsight = {
        modelUsed: 'heuristic',
        thinkingLevel: 'local-bom',
        event: ev,
        timestampMs: Date.now(),
        thoughts: calcThoughtLines.join('\n'),
        bomRows,
        upgRows,
        expRows,
        optionsConsidered,
        reasoningSummary,
        toolCalls: toolCallsOut,
      };
    }
    if (actionsTaken > 0) return;

    const surplus = company.inventory.find((l) => l.qty >= 25 && RESOURCES[l.itemId]);
    if (surplus) {
      const qty = Math.floor(surplus.qty * 0.4);
      const tr = executeAiTool(s, company, 'market_sell', { itemId: surplus.itemId, quality: surplus.quality, qty }, this.onToast);
      appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'market_sell', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
    }
  }

  public async runBatchedReview(
    companies?: AiCompanyState[],
    options?: {
      batchSize?: number;
      plannerModel?: AiPlannerModel;
      fallbackModel?: AiPlannerModel;
      thinkingLevel?: AiThinkingLevel;
      preferFallback?: boolean;
      dryRun?: boolean;
    }
  ): Promise<AiBatchRunTrace> {
    const s = this.getState();
    const list =
      companies && companies.length > 0
        ? companies
        : Object.values(s.aiCompanies ?? {}).filter((c) => c.enabled);
    return runBatchedStrategicReview(s, list, {
      ...options,
      onToast: this.onToast,
      onAiEvent: (tid, ev, ctx) => this.enqueue(tid, ev, ctx),
      onApiCall: () => this.recordApiCall(s),
    });
  }
}

const BATCH_PASS1_SYSTEM_PROMPT = [
  'ROLE: Multi-Company Supply-Chain & Growth Strategist (Pass 1 of 2 — Full Audit & 3 Candidate Routes JSON ONLY, NO tools).',
  'INPUT: shared{d,h,sea,phase{id,spd,retailMult,nextInHrs},ev,px,mkt[item,q,openAsk,waitDem,vol24h],rules} + isolated companies[id,strat{arch,lbl,pw,iw},...].',
  'STRATEGY RULE: Respect EACH company\'s own `strat` weights! `pw`=profit weight, `iw`=self-independence weight. Do NOT force self-sufficiency on profit-focused firms (pw>=0.70): let them buy cheap Exchange/B2B inputs and specialize plots on highest-margin outputs. Only `vertical_integrator` firms (iw>=0.60) strongly prioritize in-house supply.',
  'GROWTH & CAPEX AUDIT: Actively evaluate ALL growth levers using cash, bom, upg, exp, emptyPlots, inv, ctr, live mkt depth:',
  '- Construct new buildings on `emptyPlots` when `exp` paybackH is strong and cash buffer is safe.',
  '- Upgrade existing buildings via `upg` when ROI justifies downtime.',
  '- ROBOTS & UPGRADE LOCK RULE: `install_robots` gives ~3% wage discount on mature plots, BUT robotized buildings CANNOT be upgraded directly — you MUST plan `remove_robots` first (50% Q0 refund) before `upgrade_building` on that plot!',
  '- R&D QUALITY UNLOCKS: Evaluate buying research units (`plant_research`, `energy_research`, `mining_research`, `electronics_research`, `automotive_research`, `fashion_research`, `aerospace_research`, `chemistry_research`) + `apply_research` when higher quality unlocks strong margins.',
  'AMENITY/SERVICE RULE: Do NOT assign a `targetItemId` (e.g. "power") to non-production amenity/service buildings (`park`, `lake`, `temple`, `bank`, `academy`). Omit/use "" for their item slot.',
  'IDLE & HARD PROFIT RULE: If any building has no profitable recipe under live market prices, set its `activeHours: 0` (idle) instead of bleeding cash 24h/day. Plots intentionally set to `activeHours: 0` (including `launch_pad`, `sales_offices`, or unprofitable stores/labs) stay idle without item substitution. NEVER submit a winning plan with negative total Net/24h (< $0), and do NOT sacrifice major profit (>20% lower Net/24h) solely for higher self-sufficiency.',
  'FORMULAS: wage/hr=baseWageL1*lv*(1+ao/100)*(robots?0.97:1); inputQ>=targetQ-1; Exch buy 0%/0tr, sell 4%/1tr; B2B 0%/0.5tr; max 4h/block. Never invent items, prices, recipes, or plot indices.',
  'TUPLE SCHEMA (EXACTLY 7 elements — do NOT include a robots flag and do NOT put daily output in q!):',
  '[plotIdx, buildingType, level, targetItemId, stageRole, qualityInt0to12, activeHours0to24]',
  'Concrete example: [0,"farm",5,"apples","o",0,24]  (stageRole legend: "i"=input, "m"=mid, "o"=output, "r"=retail, "d"=research; `launch_pad` is always "d").',
  'OUTPUT: ONE MINIFIED SINGLE-LINE STRICT RFC-8259 JSON OBJECT (NO prose, NO trailing commas, NO comments):',
  '{"c":[{"id":"<exact id>","th":"<1 concise sentence covering strat + growth/upgrades/robots/R&D>","r":[["A","<3-5 words>","<4-8 words>",[[0,"farm",5,"apples","o",0,24],[1,"reservoir",2,"water","i",0,24]],"<short>",0],["B",...],["C",...]]}]}',
  'FULL-CAMPUS REQUIREMENT: Each route MUST assign ALL owned non-empty plots (and may include planned new builds on emptyPlots when cash allows). Do NOT emit a 1-building stub when the company owns multiple plots — list one 7-element tuple per active plot.',
  'Include ALL companies in the batch with 3 GENUINELY DISTINCT routes each: A=Immediate Profit/Specialization/B2B, B=Balanced Growth/Upgrades/Constructs (respecting remove_robots before upgrading robotized plots), C=Long-Term Compounding (vertical supply, R&D quality push, or install_robots on mature plots). Route C MUST differ from Route A by changing at least 1 building\'s targetItemId, level, activeHours, or adding/removing a plot! NEVER duplicate A into C or emit 3 identical routes. Keep strings ultra-short (3-6 words) so ALL companies fit without truncation.',
].join('\n');

const BATCH_PASS2_SYSTEM_PROMPT = [
  'ROLE: Portfolio Optimizer & Commit Engine (Pass 2 of 2 — Structured Routes via `submit_batch_routes` + ALL Operational Tool Calls in ONE SINGLE TURN).',
  'INPUT: shared + companies (each with `strat{arch,lbl,pw,iw}`) + pass1Simulations (score, pScore, iScore, selfPct, rev24, cost24, prof24, flows, bn) + b2bMatches.',
  'CRITICAL SINGLE-TURN PARALLEL RULE: Emit ALL tool calls in THIS SAME response (parallel function calls): call `submit_batch_routes` AND emit operational tool calls for ALL companies in `ALLOWED_COMPANIES`! Do NOT stop after `submit_batch_routes` alone.',
  'OPTIMIZATION RULE: Optimize EACH company for its OWN `strat` weights (NOT blind autarky!):',
  '- profit_maximizer / market_trader / quality_specialist (pw>=0.70): PRIORITIZE HIGHER net profit (`prof24`). Do NOT add low-margin upstream buildings if buying inputs on Exchange/B2B makes more money! Keep or beat Pass 1 BEST `prof24`.',
  '- balanced_operator: weigh profit and supply risk evenly.',
  '- vertical_integrator (iw>=0.60): improve self-sufficiency while avoiding steep profit drops.',
  '- Exploit profitable cross-company `b2bMatches` with `send_contract`.',
  'GROWTH & ROBOTS RULES:',
  '- Actively plan `construct_building` on `emptyPlots` (`exp`), `upgrade_building` (`upg`), `install_robots` (~3% wage discount on mature plots), and R&D quality unlocks (`market_buy` research units like `plant_research`, `energy_research`, `mining_research`, `electronics_research`, `automotive_research`, `fashion_research`, `aerospace_research`, `chemistry_research` + `apply_research`).',
  '- QUALITY UNLOCK RULE: NEVER set `quality` above the company\'s unlocked `planMeta.qU` value for that item without actually planning/emitting `apply_research` first! Setting un-unlocked Q1+ is clamped back to unlocked Q in simulation.',
  '- UPGRADE LOCK: Robotized buildings CANNOT be upgraded directly! Always emit `remove_robots` (50% Q0 refund) BEFORE `upgrade_building` on the same plot, and only emit `install_robots` AFTER upgrades.',
  '- Do NOT assign `targetItemId` (e.g. "power") to amenity/service buildings (`park`, `lake`, `temple`, `bank`, `academy`).',
  '- IDLE & HARD PROFIT RULE: If any building has no profitable recipe under live market prices, set its `hours: 0` (idle) instead of bleeding cash 24h/day; Pass 1 plots with `hours: 0` stay idle unless explicitly changed. NEVER submit a winning plan with negative total Net/24h (< $0), NEVER drop more than 5% (or $2,500/24h) below Pass 1 BEST `prof24` (a small dip is allowed only for strategic gains), and do NOT sacrifice major profit solely for higher self-sufficiency.',
  'ROUTE SUBMISSION (`submit_batch_routes` — required for ALL companies in `ALLOWED_COMPANIES`):',
  '- EXACT SHAPE (use `companyId`, NOT `id`!): {"companies":[{"companyId":"<exact id>","thought":"<1-2 sentences>","routes":[{"id":"A2","from":"A","label":"<short>","rationale":"<1 sentence>","changes":[{"plotIndex":0,"buildingType":"farm","level":6,"targetItemId":"seeds","stageRole":"output","quality":0,"hours":24}],"plannedUpgrades":["..."]},{"id":"B2",...},{"id":"C2",...}]}]}',
  '- Keep `rationale`, `label`, and `thought` plain text with NO raw braces (`{}`), brackets (`[]`), or unescaped double quotes (`"`) inside strings so JSON never splices across companies.',
  '- Submit 3 GENUINELY DISTINCT improved routes (`A2`, `B2`, `C2`) and a concise `thought` per company:',
  '  * `A2`: Immediate profit / specialization / B2B trade.',
  '  * `B2`: Balanced growth / upgrades / new builds (respecting `remove_robots` before upgrading robotized plots).',
  '  * `C2`: Long-term compounding via vertical supply, R&D quality push, or `install_robots` on mature plots.',
  '- Use exact field name `from` (NOT `type`!) when patching from a Pass 1 route ("A", "B", or "C"). NEVER emit bare `{id, label, rationale, from}` stubs or duplicate routes! Always provide either full `buildings` OR `from` + non-empty `changes`/`remove`. Use `plannedUpgrades` to note concrete capex/robot/R&D steps.',
  '- Use `stageRole` from `input|mid|output|retail|research` (`launch_pad` is always `research`) and integer `quality` 0..12 within `planMeta.qU` (NOT daily output).',
  'OPERATIONAL TOOL CALLS (required `companyId` on every call — emit in the SAME turn alongside `submit_batch_routes`, executed in this exact dependency order):',
  '1) `remove_robots` (before `upgrade_building` on any robotized plot)',
  '2) `upgrade_building` & `construct_building`',
  '3) `market_buy` (needed inputs + research units)',
  '4) `apply_research` (R&D quality unlocks)',
  '5) `install_robots` (only on mature plots AFTER upgrades)',
  '6) `send_contract` / `accept_contract` (profitable `b2bMatches`)',
  '7) `start_production` / `set_daily_queue` / `start_retail` (keep all plots busy, max 4h/block)',
  '8) `update_long_term_plan` LAST per company.',
].join('\n');

function buildCompactSimDigestForPass2(
  sims: readonly import('./types').AiCompanyRouteSimTrace[]
): Array<Record<string, unknown>> {
  return sims.map((sim) => ({
    companyId: sim.companyId,
    strat: sim.strategy
      ? { arch: sim.strategy.archetype, pw: sim.strategy.profitWeight, iw: sim.strategy.independenceWeight }
      : undefined,
    planSource: sim.planSource,
    bestRouteId: sim.bestRouteId,
    routes: sim.routes.map((r) => ({
      id: r.id,
      lbl: r.label,
      isBest: r.isBest ? 1 : 0,
      score: r.balanceScore,
      pScore: r.profitScore,
      iScore: r.independenceScore,
      selfPct: r.selfSufficiencyPct,
      rev24: r.estRevenue24h,
      cost24: r.estInputCost24h,
      prof24: r.estNetProfit24h,
      buy: r.buyingTags,
      sell: r.sellingTags,
      bn: r.bottlenecks.slice(0, 5),
      flows: r.itemFlows.map((f) => [
        f.itemId,
        f.producedPerDay,
        f.consumedPerDay,
        f.netPerDay,
        f.coveragePct,
        f.quality,
        f.status,
      ]),
    })),
  }));
}

/**
 * Runs a 2-pass full-request batched strategic review with deterministic route simulation in between
 * (2 API requests total for a configurable batch, default DEFAULT_AI_BATCH_SIZE = 10):
 * - Pass 1: Full batch audit & 3 candidate routes per company (A, B, C) — NO mutating tools
 * - Local Sim (0 API calls): computeCompanyItemFlows + deriveCompanyTags + B2B match detection
 * - Pass 2: Full batch review, 3 improved routes (A2, B2, C2) + real scoped tool commits
 */
export async function runBatchedStrategicReview(
  s: GameState,
  companies: AiCompanyState[],
  options?: {
    batchSize?: number;
    plannerModel?: AiPlannerModel;
    fallbackModel?: AiPlannerModel;
    thinkingLevel?: AiThinkingLevel;
    preferFallback?: boolean;
    dryRun?: boolean;
    onToast?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
    onAiEvent?: (companyId: string, event: AiTriggerEvent, context?: PendingAiTrigger['context']) => void;
    onApiCall?: () => void;
    plannerCaller?: typeof callPlannerBrain;
  }
): Promise<AiBatchRunTrace> {
  const tStart = performance.now();
  const now = Date.now();
  const isDryRun = Boolean(options?.dryRun);
  const workState = isDryRun ? (JSON.parse(JSON.stringify(s)) as GameState) : s;
  const batchSize = Math.max(1, Math.floor(options?.batchSize ?? DEFAULT_AI_BATCH_SIZE));
  const inputBatch = companies.filter(Boolean).slice(0, batchSize);
  const batch = isDryRun
    ? inputBatch.map((c) => workState.aiCompanies?.[c.id] ?? c)
    : inputBatch;
  const companyIds = batch.map((c) => c.id);
  const companyNames = batch.map((c) => c.name);
  const allowedCompanyIds = new Set<string>(companyIds);
  const invokePlanner = options?.plannerCaller ?? callPlannerBrain;

  const plannerModel: AiPlannerModel =
    options?.plannerModel ?? s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
  const fallbackModel: AiPlannerModel =
    options?.fallbackModel ?? s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite';
  const thinkingLevel: AiThinkingLevel =
    options?.thinkingLevel ?? s.aiSettings?.thinkingLevel ?? 'high';
  const preferFallback = Boolean(options?.preferFallback);

  const simHour = Math.round(workState.totalHours * 100) / 100;
  const passes: AiBatchPassTrace[] = [];

  if (batch.length === 0) {
    return {
      id: `BATCH-${now}-${Math.floor(Math.random() * 1000)}`,
      simHour,
      startedAtMs: now,
      totalDurationMs: 0,
      companyIds: [],
      companyNames: [],
      passes: [],
      rpdUsed: 0,
      savedRpdVsSingle: 0,
    };
  }

  const batchSnap = buildBatchedPlanningSnapshot(workState, batch, batchSize, s);
  const sharedJson = JSON.stringify(batchSnap.shared);
  const companiesJson1 = JSON.stringify(batchSnap.companies);
  const pass1Header = `BATCH(${batch.length} companies, 3 full-campus routes each A/B/C): ${companyIds.join(', ')}`;
  const pass1Prompt = `${pass1Header}\nDATA:${JSON.stringify(batchSnap)}`;

  // Pass 1: Full Batch Audit & 3 Candidate Routes per Company (NO tools)
  const p1Start = performance.now();
  const res1 = await invokePlanner({
    input: pass1Prompt,
    system_instruction: BATCH_PASS1_SYSTEM_PROMPT,
    thinking_level: thinkingLevel,
    planner_model: plannerModel,
    fallback_model: fallbackModel,
    preferFallback,
  });
  const p1Dur = Math.round(performance.now() - p1Start);
  if (res1.ok) options?.onApiCall?.();

  if (!res1.ok) {
    const pass1Error = res1.error ?? 'Pass 1 API call failed';
    passes.push({
      pass: 1,
      label: 'Pass 1 — Full Audit & 3 Simulated Routes (No Tools)',
      promptSections: {
        header: BATCH_PASS1_SYSTEM_PROMPT,
        sharedTokens: estTok(sharedJson),
        companiesTokens: estTok(companiesJson1),
        totalEstTokens: estTok(BATCH_PASS1_SYSTEM_PROMPT) + estTok(pass1Prompt),
        rawHeader: `${BATCH_PASS1_SYSTEM_PROMPT}\n\n${pass1Header}`,
        sharedJson,
        companiesJson: companiesJson1,
      },
      rawOutput: res1.text ?? '',
      reasoningNotes: res1.thoughts,
      durationMs: p1Dur,
      modelUsed: res1.modelUsed ?? (preferFallback ? fallbackModel : plannerModel),
      ok: false,
      error: pass1Error,
    });
    for (const co of batch) {
      advanceStrategicReviewWindow(co, now, 4);
    }
    return {
      id: `BATCH-${now}-${Math.floor(Math.random() * 1000)}`,
      simHour,
      startedAtMs: now,
      totalDurationMs: Math.round(performance.now() - tStart),
      companyIds,
      companyNames,
      passes,
      rpdUsed: passes.length,
      savedRpdVsSingle: Math.max(0, batch.length - passes.length),
    };
  }

  // Deterministic Production-Line Simulation Step (0 API calls)
  const p1Parsed = parseBatchCandidateRoutes(res1.text ?? '', batch, ['A', 'B', 'C']);
  const p1Sim = simulateBatchRoutes(workState, batch, p1Parsed.byCompanyId, {
    thoughtsByCompanyId: p1Parsed.thoughtsByCompanyId,
    fallbackRouteId: 'A',
  });
  const p1Warnings = [...p1Parsed.warnings, ...p1Sim.warnings];
  const p1BestByCompanyId = new Map<string, AiSimulatedRouteTrace>();
  const p1RoutesByCompanyId = new Map<string, readonly AiSimulatedRouteTrace[]>();
  for (const sim of p1Sim.simulations) {
    const best = sim.routes.find((r) => r.isBest) ?? sim.routes[0];
    if (best) p1BestByCompanyId.set(sim.companyId, best);
    p1RoutesByCompanyId.set(sim.companyId, sim.routes);
  }
  const p1AiCount = p1Sim.simulations.filter((sim) => sim.planSource !== 'fallback').length;

  const pass1Trace: AiBatchPassTrace = {
    pass: 1,
    label: 'Pass 1 — Full Audit & 3 Simulated Routes (No Tools)',
    promptSections: {
      header: BATCH_PASS1_SYSTEM_PROMPT,
      sharedTokens: estTok(sharedJson),
      companiesTokens: estTok(companiesJson1),
      totalEstTokens: estTok(BATCH_PASS1_SYSTEM_PROMPT) + estTok(pass1Prompt),
      rawHeader: `${BATCH_PASS1_SYSTEM_PROMPT}\n\n${pass1Header}`,
      sharedJson,
      companiesJson: companiesJson1,
    },
    rawOutput: res1.text ?? '',
    parsedSummary: `${p1AiCount}/${p1Sim.simulations.length} AI planned (${p1Sim.simulations.reduce((n, s) => n + s.routes.length, 0)} routes) · ${p1Sim.b2bMatches.length} B2B match(es)`,
    reasoningNotes: res1.thoughts,
    routeSimulations: p1Sim.simulations,
    b2bMatches: p1Sim.b2bMatches,
    ...(p1Warnings.length > 0 ? { parseWarnings: p1Warnings } : {}),
    durationMs: p1Dur,
    modelUsed: res1.modelUsed ?? (preferFallback ? fallbackModel : plannerModel),
    ok: true,
  };
  passes.push(pass1Trace);

  // Pass 2: Full Batch Review, 3 Improved Routes (A2/B2/C2) & Real Tool Commits
  const commitTools = getBatchedToolsForCommit();
  const p1Digest = buildCompactSimDigestForPass2(p1Sim.simulations);
  const pass2CompaniesPayloadObj = {
    companies: batchSnap.companies,
    pass1Simulations: p1Digest,
    b2bMatches: p1Sim.b2bMatches,
    flowCols: 'item,prod24,cons24,net24,covPct,q,status',
  };
  const pass2CompaniesJson = JSON.stringify(pass2CompaniesPayloadObj);
  const pass2Header = `ALLOWED_COMPANIES:${JSON.stringify(companyIds)}\nTASK: Emit ALL tool calls in THIS SAME TURN (parallel function calls): submit_batch_routes (3 DISTINCT routes A2/B2/C2 with real buildings or from+changes/remove — NO bare stubs, use field name \`from\` NOT \`type\`) AND operational tool calls for ALL companies (remove_robots before upgrade_building on robotized plots, construct_building, market_buy inputs/research, apply_research, install_robots after upgrades, send_contract for b2bMatches, start_production/set_daily_queue/start_retail, update_long_term_plan last).`;
  const pass2Prompt = `${pass2Header}\nSHARED:${sharedJson}\nPAYLOAD:${pass2CompaniesJson}`;

  const p2Start = performance.now();
  const res2 = await invokePlanner({
    input: pass2Prompt,
    system_instruction: BATCH_PASS2_SYSTEM_PROMPT,
    tools: commitTools,
    thinking_level: thinkingLevel,
    planner_model: plannerModel,
    fallback_model: fallbackModel,
    preferFallback,
  });
  const p2Dur = Math.round(performance.now() - p2Start);
  if (res2.ok) options?.onApiCall?.();

  const pass2ToolTraces: AiBatchToolCallTrace[] = [];
  const brain2 = modelToBrainLabel(res2.modelUsed ?? (preferFallback ? fallbackModel : plannerModel));
  const companyMap = new Map(batch.map((c) => [c.id, c]));
  const maxBatchToolCalls = Math.max(80, batch.length * 10);

  // Separate structured `submit_batch_routes` tool calls from operational mutating tools
  const submitRouteCalls = res2.ok
    ? res2.toolCalls.filter((tc) => tc.name === SUBMIT_BATCH_ROUTES_TOOL_NAME)
    : [];
  const operationalCalls = res2.ok
    ? res2.toolCalls.filter((tc) => tc.name !== SUBMIT_BATCH_ROUTES_TOOL_NAME)
    : [];

  let submittedRoutesJson = '';
  if (submitRouteCalls.length > 0) {
    const mergedCompanies: unknown[] = [];
    for (const sc of submitRouteCalls) {
      const argCompanies = sc.arguments?.companies;
      if (Array.isArray(argCompanies)) {
        mergedCompanies.push(...argCompanies);
      } else if (argCompanies && typeof argCompanies === 'object') {
        for (const [cid, val] of Object.entries(argCompanies as Record<string, unknown>)) {
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            mergedCompanies.push({ companyId: cid, ...(val as Record<string, unknown>) });
          } else if (Array.isArray(val)) {
            mergedCompanies.push({ companyId: cid, routes: val });
          }
        }
      }
    }
    submittedRoutesJson =
      mergedCompanies.length > 0
        ? JSON.stringify({ companies: mergedCompanies })
        : JSON.stringify(submitRouteCalls[0].arguments ?? {});
  }

  // Simulate Pass 2 improved routes (A2/B2/C2) BEFORE executing operational tool calls on workState!
  let p2Sim: ReturnType<typeof simulateBatchRoutes> | undefined;
  let p2Warnings: string[] = [];
  const p2RouteSourceText = submittedRoutesJson || res2.text || '';
  if (res2.ok) {
    const p2Parsed = parseBatchCandidateRoutes(p2RouteSourceText, batch, ['A2', 'B2', 'C2']);
    p2Sim = simulateBatchRoutes(workState, batch, p2Parsed.byCompanyId, {
      pass1BestByCompanyId: p1BestByCompanyId,
      pass1RoutesByCompanyId: p1RoutesByCompanyId,
      thoughtsByCompanyId: p2Parsed.thoughtsByCompanyId,
      fallbackRouteId: 'A2',
    });
    p2Warnings = [...p2Parsed.warnings, ...p2Sim.warnings];

    if (submitRouteCalls.length > 0) {
      const aiPlanned = p2Sim.simulations.filter((sim) => sim.planSource !== 'fallback').length;
      const topKeys = Object.keys(submitRouteCalls[0].arguments ?? {});
      if (aiPlanned === 0) {
        // Surface raw emitted arguments cleanly in AI Lab traces when schema parsing yielded 0 planned companies
        submittedRoutesJson = JSON.stringify(submitRouteCalls[0].arguments ?? {}, null, 2);
        p2Warnings.push(
          `submit_batch_routes schema parse yielded 0/${batch.length} planned companies (arg keys: ${topKeys.join(', ') || 'none'}).`
        );
      }
      pass2ToolTraces.push({
        companyId: 'BATCH',
        name: SUBMIT_BATCH_ROUTES_TOOL_NAME,
        args: { companiesCount: p2Parsed.byCompanyId.size, topKeys },
        ok: aiPlanned > 0,
        resultSummary:
          aiPlanned > 0
            ? `Captured structured A2/B2/C2 routes for ${aiPlanned}/${batch.length} companies (simulated pre-mutation).`
            : `Schema parse error: 0/${batch.length} companies parsed from submit_batch_routes (keys: ${topKeys.join(', ') || 'none'}).`,
      });
      if (operationalCalls.length === 0) {
        if (aiPlanned > 0) {
          // Deterministic fallback commit: persist each AI-planned company's winning route into its strategic plan
          let fallbackCommitted = 0;
          for (const sim of p2Sim.simulations) {
            if (sim.planSource === 'fallback') continue;
            const best = sim.routes.find((r) => r.isBest) ?? sim.routes[0];
            if (!best) continue;
            const planSteps = [
              ...(best.plannedUpgrades ?? []),
              ...(best.plannedActions ? [best.plannedActions] : []),
              `Execute ${best.id} (${best.label}) — est net $${best.estNetProfit24h.toLocaleString()}/24h`,
            ].slice(0, 6);
            const fallbackArgs = {
              companyId: sim.companyId,
              currentGoal: `[${best.id}] ${best.label}`.slice(0, 120),
              horizonHours: 24,
              phase: 'optimization',
              optionsConsidered: sim.routes
                .map((r) => `${r.id}: ${r.label} (net $${r.estNetProfit24h}, score ${r.balanceScore})`)
                .join(' | ')
                .slice(0, 300),
              reasoningSummary: (sim.companyThought || best.rationale || best.label).slice(0, 240),
              planSteps,
            };
            const tr = executeBatchedAiTool(
              workState,
              allowedCompanyIds,
              sim.companyId,
              'update_long_term_plan',
              fallbackArgs,
              undefined,
              undefined
            );
            if (tr.ok) fallbackCommitted++;
            pass2ToolTraces.push({
              companyId: sim.companyId,
              name: 'update_long_term_plan',
              args: fallbackArgs,
              ok: tr.ok,
              resultSummary: `[Deterministic Fallback] ${tr.ok ? (tr.summary ?? 'Plan updated') : (tr.reason ?? 'Failed')}`,
            });
            const matchedCo = companyMap.get(sim.companyId);
            if (matchedCo) {
              appendAiDecisionLog(workState, matchedCo, {
                brain: brain2,
                event: 'DAILY_STRATEGIC_REVIEW',
                action: 'update_long_term_plan',
                rationale: `[Batch 2-Pass Fallback] Committed ${best.id} (${best.label})`.slice(0, 180),
                ok: tr.ok,
              });
            }
          }
          p2Warnings.push(
            `Pass 2 called submit_batch_routes but emitted 0 operational tool calls in the same turn; applied deterministic fallback update_long_term_plan commit for ${fallbackCommitted}/${aiPlanned} company(ies).`
          );
        } else {
          p2Warnings.push(
            'Pass 2 called submit_batch_routes but emitted 0 operational tool calls in the same turn.'
          );
        }
      }
    }
  }

  // Now execute operational tool calls against workState
  if (res2.ok && operationalCalls.length > 0) {
    const orderedCalls = sortToolCallsForSingleTurnPivot(operationalCalls.slice(0, maxBatchToolCalls));
    for (const tc of orderedCalls) {
      const rawCid = tc.arguments?.companyId;
      const cid: string | number =
        typeof rawCid === 'string' || typeof rawCid === 'number' ? rawCid : '';
      const tr = executeBatchedAiTool(
        workState,
        allowedCompanyIds,
        cid,
        tc.name,
        tc.arguments ?? {},
        isDryRun ? undefined : options?.onToast,
        isDryRun ? undefined : options?.onAiEvent
      );
      const matchedCo = companyMap.get(String(cid).trim());
      pass2ToolTraces.push({
        companyId: String(cid).trim() || '(missing)',
        name: tc.name,
        args: tc.arguments ?? {},
        ok: tr.ok,
        resultSummary: tr.ok ? (tr.summary ?? 'Executed') : (tr.reason ?? 'Failed'),
      });
      if (matchedCo) {
        appendAiDecisionLog(workState, matchedCo, {
          brain: brain2,
          event: 'DAILY_STRATEGIC_REVIEW',
          action: tc.name,
          rationale: `[Batch 2-Pass] ${tr.summary ?? tr.reason ?? (tr.ok ? 'ok' : 'failed')}`.slice(0, 180),
          ok: tr.ok,
        });
      }
    }
  }

  // Always advance strategic review windows for all companies in the batch regardless of update_long_term_plan
  for (const co of batch) {
    advanceStrategicReviewWindow(co, now, 4);
    const coCalls = pass2ToolTraces.filter((t) => String(t.companyId) === co.id);
    const coP2Best = p2Sim?.simulations.find((sim) => sim.companyId === co.id);
    const bestSummary = coP2Best
      ? `Best ${coP2Best.bestRouteId}: score ${coP2Best.routes.find((r) => r.isBest)?.balanceScore ?? 0}, net24 $${coP2Best.routes.find((r) => r.isBest)?.estNetProfit24h ?? 0}`
      : '';
    if (coCalls.length > 0 || bestSummary) {
      co.lastInsight = {
        modelUsed: res2.modelUsed ?? res1.modelUsed ?? plannerModel,
        thinkingLevel,
        event: 'DAILY_STRATEGIC_REVIEW',
        timestampMs: Date.now(),
        thoughts: [res1.thoughts, res2.thoughts].filter(Boolean).join('\n\n--- Pass 2 ---\n\n') || undefined,
        reasoningSummary: bestSummary || (res2.text ?? '').slice(0, 420),
        toolCalls: coCalls.map((t) => ({
          name: t.name,
          ok: t.ok,
          summary: t.resultSummary,
        })),
      };
    }
  }

  const okCalls = pass2ToolTraces.filter((t) => t.ok).length;
  const p2AiCount = p2Sim ? p2Sim.simulations.filter((sim) => sim.planSource !== 'fallback').length : 0;
  const pass2Trace: AiBatchPassTrace = {
    pass: 2,
    label: 'Pass 2 — Improved Routes (A2/B2/C2) & Scoped Commits',
    promptSections: {
      header: BATCH_PASS2_SYSTEM_PROMPT,
      sharedTokens: estTok(sharedJson),
      companiesTokens: estTok(pass2CompaniesJson),
      totalEstTokens: estTok(BATCH_PASS2_SYSTEM_PROMPT) + estTok(pass2Prompt) + estTok(commitTools),
      rawHeader: `${BATCH_PASS2_SYSTEM_PROMPT}\n\n${pass2Header}`,
      sharedJson,
      companiesJson: pass2CompaniesJson,
    },
    rawOutput: submittedRoutesJson
      ? res2.text?.trim()
        ? `${submittedRoutesJson}\n\n${res2.text.trim()}`
        : submittedRoutesJson
      : res2.text ?? '',
    parsedSummary: `${p2AiCount}/${batch.length} AI planned · ${okCalls}/${pass2ToolTraces.length} tool call(s) succeeded${p2Sim ? ` · ${p2Sim.b2bMatches.length} B2B match(es)` : ''}`,
    reasoningNotes: res2.thoughts,
    toolCalls: pass2ToolTraces,
    ...(p2Sim ? { routeSimulations: p2Sim.simulations, b2bMatches: p2Sim.b2bMatches } : {}),
    ...(p2Warnings.length > 0 ? { parseWarnings: p2Warnings } : {}),
    durationMs: p2Dur,
    modelUsed: res2.modelUsed ?? (preferFallback ? fallbackModel : plannerModel),
    ok: res2.ok,
    error: !res2.ok ? res2.error ?? 'Pass 2 API call failed' : undefined,
  };
  passes.push(pass2Trace);

  return {
    id: `BATCH-${now}-${Math.floor(Math.random() * 1000)}`,
    simHour,
    startedAtMs: now,
    totalDurationMs: Math.round(performance.now() - tStart),
    companyIds,
    companyNames,
    passes,
    rpdUsed: passes.length,
    savedRpdVsSingle: Math.max(0, batch.length - passes.length),
  };
}
