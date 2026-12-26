import { BUILDINGS, RESOURCES } from '../data/catalog';
import {
  appendAiDecisionLog,
  createDefaultAiSettings,
  getSpotPrice,
} from '../sim/engine';
import type { AiMessageEffect, GameState } from '../types';
import {
  callDecisionBrain,
  callPlannerBrain,
  fetchAiServerStatus,
  type AiServerStatus,
} from './clients';
import { buildCompactAiSnapshot } from './snapshot';
import { AI_TOOL_DECLARATIONS, executeAiTool } from './tools';
import type { AiCompanyState, AiTriggerEvent, PendingAiTrigger } from './types';

const FAST_DEBOUNCE_MS = 75_000;
const FAST_TRIAGE_COOLDOWN_MS = 300_000;
const PLAN_REVIEW_CHECK_MS = 60_000;
const PLAN_BLOCKED_COOLDOWN_MS = 1_800_000;
const HOUR_MS = 3_600_000;
const BUDGET_KEY = 'apex_ai_daily_budget_v1';

export const GENERAL_GAME_MECHANICS_PROMPT = [
  'You are an elite, long-sighted CEO AI in Apex Supply Tycoon.',
  'FORMULAS & IDLE-ONLY PLOT RULES: `wagePerHr = baseWagePerHrLv1 * level * (hasRobots ? 0.97 : 1)`. `outputPerHr = unitsPerHrLv1 * level * (hasAbundance ? max(0.25, abundance) : 1)`. `start_production` and `start_retail` require an **IDLE** plot (NOT producing, retailing, or constructing). Never try to start production on a busy plot unless you intentionally call `cancel_production` first (50% wage refund). Use `toggle_robots` to enable/disable installed robots and `repay_bond` to pay down debt early.',
  'HOW TO READ YOUR SNAPSHOT (ZERO DUPLICATION): `buildingCatalog` lists ONLY your currently OWNED unique buildingTypes, each ONCE with full specs and `intendedUse` (`"internal_input"` or `"sellable_good"`). Standalone sell profit is intentionally omitted for `internal_input` items consumed by another owned building — judge them purely by `unitCost` vs Exchange/partners. `idleRunQuotes` holds exact `cost2h`/`cost4h`/`cost6h` quotes (`qty`, `wageCost`, `inputsBuyCostIfMissing`, `totalCashRequired`, `totalProductionCost`, `unitCost`, `affordableNow`, `inputsNeeded`, `missingToBuy`) keyed ONCE per unique idle `buildingType@L{level}{R?}` — look up each idle plot via `plot.quoteKey`. `activeForecast8h` shows the ground truth of EVERY currently running/queued production and retail job finishing within 8 hours.',
  'ON-DEMAND SPECIALTY BUILDING LIBRARY: Unowned specialty building details are NOT preloaded. Check `buildingLibraryAvailable` for allowed unowned IDs. Call `lookup_building_library(buildingTypes=[...])` ONLY when you genuinely plan to construct/compare an unowned building this turn (up to 8 IDs in one call). Never guess recipes or costs for unowned buildings.',
  'STRICT TRUTH & DM ANTI-HALLUCINATION RULES: Whenever replying to a DM or answering questions about stock, orders, timelines, or future profit, read `inventory`, `plots`, `activeForecast8h`, `recentDms` (last 14 turns), and `olderDmMemory` (earlier highlights) FIRST. **NEVER** promise an item, quantity, or delivery time (e.g., "100k seeds in 8h") unless you actually own it, it is already in `activeForecast8h.finishingOutputs`, OR you actually execute `start_production` / `send_contract` right now — otherwise state your real capacity/stock limit honestly! When asked how much profit you will make in X hours, report **strictly** from `activeForecast8h` (exact active items, quantities, hours left, and `totalProjectedSellProfit8h` — never invent crops or profit from things you are not growing!).',
  'MULTI-STEP REASONING IN ONE REQUEST: Before calling ANY tools, think step-by-step inside your reasoning pass:\n1. **Audit**: Check `company` cash/credit/debt/transport, `planningSummary.idlePlotIndices`/`emptyPlotIndices`, `activeForecast8h`, pending `evaluatedContracts`, and `recentDms`.\n2. **Compare 2–3 Options**: Weigh vertical integration (`internal_input` cost savings) vs 4–6h high-margin `sellable_good` runs vs upgrades, robots (-3% wages), retail, R&D, or bond-funded expansion.\n3. **Verify Exact Costs**: Confirm `totalCashRequired <= company.cash` from `cost2h`/`cost4h`/`cost6h`. NEVER queue tiny 1-min runs (like 50 seeds) — pick **2 to 6 real hours** (up to `company.maxQueueHours`).\n4. **Execute Everything in ONE Turn**: Batch ALL coordinated tool calls together in this single request to minimize API calls, and save `optionsConsidered` + `reasoningSummary` inside `update_long_term_plan`.',
  'EXCHANGE VS B2B CONTRACTS & GOLDEN RULE: Exchange buyers pay 0% fee and 0 transport; Exchange sellers pay 3% fee + 1.0x Transport. B2B contracts (player or `ecosystemPeers`) pay 0% fee + 0.5x Transport. Non-exchangeable items must be sold via Sales Office, retail, or B2B contracts. Fair deals sit between Exchange seller net (`spot * 0.97 - transport`) and Exchange buyer spot (`spot * 1.00`). High trust (>=60): up to 1.5% concession; neutral (0..59): >= Exchange net; low trust (<0): >= +2% buffer. Never ghost a partner—accept fair deals or `decline_contract` with a brief reason/counter-offer. Always reply to a player DM via `send_dm(targetCompanyId="player", message=...)`.',
  'LONG-SIGHTED ROADMAP: Use `horizonHours` between 4 and 6 (unless an urgent pivot needs 2–3h), rich `planSteps`, `milestones`, `optionsConsidered`, `reasoningSummary`, `preferredPartners`, `partnerTrustUpdates`, and `fallbackAction`. Never invent prices, items, or `recipeId`s missing from `buildingCatalog` or a library lookup result.',
].join('\n\n');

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
    this.syncBudgetFromStorage(this.getState());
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
              options: ['start_production', 'market_sell', 'upgrade_building', 'hold', 'escalate'],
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
    }
  }

  private async runPlanner(
    s: GameState,
    company: AiCompanyState,
    trigger: PendingAiTrigger,
    preferFallback: boolean
  ): Promise<{ ok: boolean; error?: string; fallbackTriggered?: boolean }> {
    const now = Date.now();
    const snapshot = buildCompactAiSnapshot(s, company);
    const isDm = trigger.events.includes('PLAYER_DM_RECEIVED');

    const prompt = isDm
      ? `Event: PLAYER_DM_RECEIVED\nPlayer DM: "${trigger.context?.dmText ?? ''}"\nCheck inventory, activeForecast8h, plots, evaluatedContracts, recentDms (last 14 turns), and olderDmMemory FIRST. Reply honestly in-character via send_dm(targetCompanyId="player", message=...) — NEVER promise quantities/timelines you do not have or cannot produce now, and quote profit STRICTLY from activeForecast8h.\nSnapshot: ${JSON.stringify(snapshot)}`
      : `Events: ${trigger.events.join(', ')}\nExecute your full coordinated 4–6h plan in ONE request: audit cash/plots/activeForecast8h/contracts, compare 2–3 strategic options, verify exact cost2h/cost4h/cost6h via idleRunQuotes[plot.quoteKey] on IDLE plots only, batch all tool calls (NEVER tiny 1-min batches), call lookup_building_library ONLY if constructing an unowned building, and record optionsConsidered + reasoningSummary in update_long_term_plan.\nSnapshot: ${JSON.stringify(snapshot)}`;

    const plannerModel = s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
    const fallbackModel = s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite';
    const thinkingLevel = isDm
      ? (s.aiSettings?.dmThinkingLevel ?? 'low')
      : (s.aiSettings?.thinkingLevel ?? 'medium');

    const res = await callPlannerBrain({
      input: prompt,
      system_instruction: GENERAL_GAME_MECHANICS_PROMPT,
      tools: AI_TOOL_DECLARATIONS,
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
        brain:
          plannerModel === 'gemini-3.1-flash-lite'
            ? '3.1-flash-lite'
            : plannerModel === 'gemini-2.5-flash'
            ? '2.5-flash'
            : '3.5-flash-lite',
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

    if (res.toolCalls.length === 0 && !res.text) {
      console.warn(
        `[AI planner empty response] ${company.name} (${trigger.events.join(', ')}): model=${res.modelUsed ?? plannerModel} returned no text and no tool calls.`
      );
    }

    const brain =
      res.modelUsed === 'gemini-3.1-flash-lite'
        ? '3.1-flash-lite'
        : res.modelUsed === 'gemini-2.5-flash'
        ? '2.5-flash'
        : '3.5-flash-lite';
    let sentDm = false;
    let updatedPlan = false;
    let totalExecCount = 0;
    const beforeMem = captureCompanyMemorySnapshot(company);
    const executedActions: string[] = [];
    const preMsgCount = s.partnerMessages.length;
    const pass1Summaries: string[] = [];
    const lookupBuildings: Record<string, unknown> = {};
    const lookupNotFound: string[] = [];

    for (const tc of res.toolCalls.slice(0, 20)) {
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
      });
    }

    // Bounded 2-pass stateless loop (max 1 follow-up call) when the AI requests unowned specialty building specs
    if (Object.keys(lookupBuildings).length > 0 && totalExecCount < 20) {
      const followupContext = {
        companyId: company.id,
        companyName: company.name,
        cashNow: Math.round(company.cash),
        emptyPlotIndices: company.plots.filter((p) => !p.buildingType).map((p) => p.index),
        idlePlotIndices: company.plots.filter((p) => p.buildingType && !p.construction && !p.production && !p.retail).map((p) => p.index),
        pass1Executed: pass1Summaries,
        lookupResult: { buildings: lookupBuildings, notFound: lookupNotFound },
      };
      const followupPrompt =
        `Pass 2 (finish plan — do NOT repeat pass1Executed actions and do NOT call lookup_building_library again).\n` +
        `Use lookupResult to construct any chosen unowned building(s), fill remaining idle plots for 2–6h, or update_long_term_plan.\n` +
        `Context: ${JSON.stringify(followupContext)}`;

      const res2 = await callPlannerBrain({
        input: followupPrompt,
        system_instruction: GENERAL_GAME_MECHANICS_PROMPT,
        tools: AI_TOOL_DECLARATIONS,
        thinking_level: thinkingLevel,
        planner_model: plannerModel,
        fallback_model: fallbackModel,
        preferFallback,
      });
      if (res2.ok) {
        this.recordApiCall(s);
        const brain2 =
          res2.modelUsed === 'gemini-3.1-flash-lite'
            ? '3.1-flash-lite'
            : res2.modelUsed === 'gemini-2.5-flash'
            ? '2.5-flash'
            : '3.5-flash-lite';
        for (const tc of res2.toolCalls) {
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
          });
        }
      }
    }

    // Always advance the 2-6h review timer on strategic review calls even if planner skipped update_long_term_plan
    if (!updatedPlan && !isDm) {
      advanceStrategicReviewWindow(company, now, 4);
    }

    if (isDm && !sentDm) {
      const reply = res.text?.trim() || `Thanks for the message from ${s.companyName}. We'll keep watching ${company.specialty} demand closely.`;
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
    return { ok: true, fallbackTriggered: res.fallbackTriggered };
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
