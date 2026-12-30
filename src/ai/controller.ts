import { BUILDINGS, RESOURCES } from '../data/catalog';
import {
  appendAiDecisionLog,
  createDefaultAiSettings,
  getAiMinRemainingQueueHours,
  getSpotPrice,
} from '../sim/engine';
import type { AiMessageEffect, GameState } from '../types';
import {
  callDecisionBrain,
  callPlannerBrain,
  fetchAiServerStatus,
  type AiServerStatus,
} from './clients';
import {
  buildDmRouterInput,
  buildDmRouterQuestions,
  GEMMA_SIMPLE_SYSTEM_PROMPT,
  parseDmRouteDecision,
  resolveRoutedDmModels,
} from './dmRouter';
import {
  buildCompactAiSnapshot,
  buildCompactAiSnapshotForGemma4,
  buildGemmaSimpleSnapshot,
  isGemma4Model,
} from './snapshot';
import {
  AI_TOOL_DECLARATIONS,
  executeAiTool,
  getToolsForIntent,
} from './tools';
import type { AiCompanyState, AiDecisionLogEntry, AiPlannerModel, AiTokenBreakdownMeta, AiTriggerEvent, PendingAiTrigger } from './types';

const FAST_DEBOUNCE_MS = 75_000;
const FAST_TRIAGE_COOLDOWN_MS = 300_000;
const PLAN_REVIEW_CHECK_MS = 60_000;
const PLAN_BLOCKED_COOLDOWN_MS = 1_800_000;
const HOUR_MS = 3_600_000;
const BUDGET_KEY = 'apex_ai_daily_budget_v1';

export const UNIFIED_PLANNER_SYSTEM_PROMPT = [
  'ROLE: Apex Supply Tycoon CEO AI. Act strictly from DATA; never invent stock, prices, recipes, or ETAs.',
  'FORMULAS: wage/hr=baseWageL1*lvl*(1+aoPct/100)*(robots?0.97:1); out/hr=outL1*lvl*(abund?max(0.10,abund):1)*phaseSpeedMult*speedBonus; quality: inputQ>=targetQ-1; cancel_production refunds 50% wages; maxLevel enforced (LaunchPad 10, Bank 50); Bonds L10+ 80% BV scrap lock; XP: 12/hr running, 36*hrs upgrade, 36.5*hrs build, 0 from Exchange/Contracts; phase shifts Fri 15:00 UTC; ice cream decays 5%/hr; restaurant 50% fixed+50% occupancy.',
  'FEES & TRUST: Exch buyer 0%/0tr, seller 3%/1.0tr; B2B 0%/0.5tr; fair [spot*0.97-tr, spot]; trust>=60 up to -1.5%, 0..59>=exch net, <0>=+2%. Never ghost; accept or decline_contract w/ reason.',
  'DAILY QUEUE (1 REQ): Use set_daily_queue to schedule up to 24h in 2h ops per building (<=maxQ & <=12 slots). Slots 0-1 commit cash/inputs; slots 2+ are free tentative until promoted. Skip tiny 1-min batches. On PLAYER_DM_RECEIVED, reply via send_dm AND call replace_queued_operations in the SAME request to pivot unstarted 2h slots without canceling running jobs unless explicitly requested.',
  'KEYS: cash,cv,bv,debt,ao,maxQ,phase{id,spd,nextInHrs},phaseMult,ev[[id,eff,hrs]],inv["id,q,qty,avg",...],plots["i,bldg,lv,r,state,runItem,hrsLeft,qLen,qHrs,qk,qSlots",...],qk(h2/h4/h6),fc["i,item,q,qty,hrsLeft,estProfit",...],ctr["id,dir,item,q,qty,price,exchNet,verdict",...],dms,mem,qPlan,lib(unowned IDs for lookup_building_library).',
  'TRUTH: Report profit/ETA strictly from fc+fcSum+inv. Never promise unowned/unscheduled output. Batch all calls in 1 turn and save goal/options in update_long_term_plan.',
].join('\n');

export const GENERAL_GAME_MECHANICS_PROMPT = UNIFIED_PLANNER_SYSTEM_PROMPT;
export const GEMMA4_COMPACT_SYSTEM_PROMPT = UNIFIED_PLANNER_SYSTEM_PROMPT;

function estTok(val: unknown): number {
  const s = typeof val === 'string' ? val : JSON.stringify(val);
  return Math.max(1, Math.ceil(s.length / 4));
}

function sortToolCallsForSingleTurnPivot<T extends { name: string }>(calls: T[]): T[] {
  const rank = (name: string): number => {
    if (name === 'send_dm') return 3;
    if (name === 'update_long_term_plan') return 2;
    return 1;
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

    let plannerModel: AiPlannerModel = s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
    let fallbackModel: AiPlannerModel = s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite';
    let isSimpleGemmaDm = false;

    if (isDm) {
      const routeInput = buildDmRouterInput(s, company, dmText);
      const routeRes = await callDecisionBrain(routeInput, buildDmRouterQuestions());
      const routed = parseDmRouteDecision(routeRes);
      if (routeRes.ok) {
        this.recordApiCall(s);
      }
      const mapped = resolveRoutedDmModels(routed.route);
      plannerModel = mapped.plannerModel;
      fallbackModel = mapped.fallbackModel;
      isSimpleGemmaDm = mapped.isSimpleGemma;

      if (!routeRes.ok) {
        this.onToast(
          `DM router (gemini-decision-2) error for ${company.name} — falling back to ${plannerModel}.`,
          'warn'
        );
      }

      appendAiDecisionLog(s, company, {
        brain: 'decision-2',
        event: 'PLAYER_DM_RECEIVED',
        action: isSimpleGemmaDm ? 'route:gemma-4-26b-simple' : 'route:3.5-flash-lite-complex',
        rationale: routeRes.ok
          ? `conf=${(routed.confidence * 100).toFixed(0)}%${routed.fallbackReason ? ` (${routed.fallbackReason})` : ''}`
          : `router_err=${routed.fallbackReason ?? 'err'} → default 3.5-flash-lite`,
        ok: routeRes.ok,
      });
    }

    const targetModel = preferFallback ? fallbackModel : plannerModel;
    const useGemma4 = isGemma4Model(targetModel);
    const hasEmptyPlots = company.plots.some((p) => !p.buildingType);
    const systemInstruction = isSimpleGemmaDm
      ? GEMMA_SIMPLE_SYSTEM_PROMPT
      : UNIFIED_PLANNER_SYSTEM_PROMPT;
    const snapshotPayload = isSimpleGemmaDm
      ? buildGemmaSimpleSnapshot(s, company)
      : buildCompactAiSnapshotForGemma4(s, company);
    const toolsPayload = isSimpleGemmaDm
      ? getToolsForIntent('simple_dm')
      : isDm
      ? getToolsForIntent('complex_dm')
      : useGemma4
      ? getToolsForIntent('pass2')
      : getToolsForIntent('plan_review', { hasEmptyPlots });
    const maxToolCalls = isSimpleGemmaDm ? 3 : 20;
    const offlineTag =
      typeof trigger.context?.offlineElapsedHours === 'number' && trigger.context.offlineElapsedHours > 0
        ? ` OFF:${trigger.context.offlineElapsedHours.toFixed(1)}h`
        : '';

    const snapStr = JSON.stringify(snapshotPayload);
    const wrapHeader = isDm
      ? isSimpleGemmaDm
        ? `EV:DM${offlineTag}\nDM:"${dmText}"\nDATA:`
        : `EV:DM_REPLAN${offlineTag}\nDM:"${dmText}"\nDATA:`
      : `EV:${trigger.events.join(',')}${offlineTag}\nDATA:`;
    const prompt = `${wrapHeader}${snapStr}`;

    const tokenMeta: AiTokenBreakdownMeta = {
      sysTok: estTok(systemInstruction),
      toolTok: estTok(toolsPayload),
      wrapTok: estTok(wrapHeader),
      snapTok: estTok(snapStr),
      totalEstTok: 0,
    };
    tokenMeta.totalEstTok = tokenMeta.sysTok + tokenMeta.toolTok + tokenMeta.wrapTok + tokenMeta.snapTok;

    const thinkingLevel = isSimpleGemmaDm
      ? 'minimal'
      : isDm
      ? (s.aiSettings?.dmThinkingLevel ?? 'low')
      : (s.aiSettings?.thinkingLevel ?? 'medium');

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
      if (tc.name === 'update_long_term_plan' && tr.ok) updatedPlan = true;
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
    if (!isSimpleGemmaDm && !useGemma4 && Object.keys(lookupBuildings).length > 0 && totalExecCount < maxToolCalls) {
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
          if (tc.name === 'update_long_term_plan' && tr.ok) updatedPlan = true;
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

    // Attach trust & memory effects to the newly sent partner DM message(s)
    if ((isDm || sentDm) && s.partnerMessages.length >= preMsgCount) {
      const effects = computeAiMessageEffect(beforeMem, captureCompanyMemorySnapshot(company), executedActions);
      for (let i = s.partnerMessages.length - 1; i >= Math.max(0, preMsgCount - 1); i--) {
        const pm = s.partnerMessages[i];
        if (pm.partnerId === company.id && pm.sender === 'partner' && !pm.effects) {
          pm.effects = effects;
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
      const idle = company.plots.find((p) => p.buildingType && !p.construction && !p.production && !p.retail && (BUILDINGS[p.buildingType]?.recipes.length ?? 0) > 0);
      if (idle && idle.buildingType) {
        const rec = BUILDINGS[idle.buildingType].recipes[0];
        const tr = executeAiTool(s, company, 'start_production', { plotIndex: idle.index, recipeId: rec.id, qty: Math.max(1, Math.round(rec.outputQty)) }, this.onToast);
        appendAiDecisionLog(s, company, { brain: 'decision-2', event: ev, action: 'start_production', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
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

    // Keep EVERY idle production/retail plot busy with the best realistic long-run recipe or retail stock
    const snap = buildCompactAiSnapshot(s, company);
    let actionsTaken = 0;
    for (const pView of snap.plots) {
      if (!pView.isIdle || !pView.buildingType) continue;
      const dossier = snap.buildingCatalog[pView.buildingType];
      if (!dossier) continue;
      if (dossier.isRetail && dossier.retailCatalog && dossier.retailCatalog.length > 0) {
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
        continue;
      }
      if (dossier.recipes.length > 0) {
        const best = dossier.recipes.find((r) => r.inputs.every((i) => i.deficitPerBatch === 0));
        if (best) {
          const targetHrs = Math.min(pView.queueHoursFree, 6);
          const speedHrsPerBatch = best.hoursPerBatchLv1 / Math.max(1, pView.level);
          const maxBatchesByTime = Math.max(1, Math.floor(targetHrs / Math.max(0.05, speedHrsPerBatch)));
          const maxBatchesByStock = best.inputs.reduce((acc, inp) => {
            const have = company.inventory
              .filter((l) => l.itemId === inp.itemId)
              .reduce((sum, l) => sum + l.qty, 0);
            return Math.min(acc, Math.floor(have / Math.max(0.01, inp.qtyPerBatch)));
          }, maxBatchesByTime);
          const maxBatchesByCash = Math.floor((company.cash * 0.6) / Math.max(1, best.wagePerBatchLv1));
          const batches = Math.max(1, Math.min(maxBatchesByTime, maxBatchesByStock, maxBatchesByCash));
          const qty = Math.max(1, Math.round(best.outputQty * batches));
          const actualHrs = speedHrsPerBatch * (qty / Math.max(0.01, best.outputQty));
          const tr = executeAiTool(
            s,
            company,
            'start_production',
            actualHrs < 2 && pView.queueHoursFree >= 2
              ? { plotIndex: pView.index, recipeId: best.recipeId, targetHours: Math.min(4, pView.queueHoursFree), buyMissing: true }
              : { plotIndex: pView.index, recipeId: best.recipeId, qty },
            this.onToast
          );
          if (tr.ok) {
            actionsTaken += 1;
            appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'start_production', rationale: tr.summary ?? '', ok: true });
          }
        }
      }
    }
    if (actionsTaken > 0) return;

    const surplus = company.inventory.find((l) => l.qty >= 25 && RESOURCES[l.itemId]);
    if (surplus) {
      const qty = Math.floor(surplus.qty * 0.4);
      const tr = executeAiTool(s, company, 'market_sell', { itemId: surplus.itemId, quality: surplus.quality, qty }, this.onToast);
      appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'market_sell', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
    }
  }
}
