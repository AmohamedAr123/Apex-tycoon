import { BUILDINGS, RESOURCES } from '../data/catalog';
import {
  appendAiDecisionLog,
  createDefaultAiSettings,
  getSpotPrice,
} from '../sim/engine';
import type { GameState } from '../types';
import {
  callDecisionBrain,
  callPlannerBrain,
  fetchAiServerStatus,
  type AiServerStatus,
} from './clients';
import { buildCompactAiSnapshot } from './snapshot';
import { AI_TOOL_DECLARATIONS, executeAiTool } from './tools';
import type { AiCompanyState, AiTriggerEvent, PendingAiTrigger } from './types';

const DEBOUNCE_MS = 15_000;
const COOLDOWN_MS = 30_000;
const BUDGET_KEY = 'apex_ai_daily_budget_v1';

export class AiRivalController {
  private queue = new Map<string, PendingAiTrigger>();
  private inFlight = false;
  private callTimestamps: number[] = [];
  private timer: number | null = null;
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
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => void this.flush(), 2500);
  }

  public stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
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
        : event === 'CONTRACT_RECEIVED'
        ? 'high'
        : event === 'ECONOMY_PHASE_SHIFT' || event === 'DAILY_STRATEGIC_REVIEW'
        ? 'low'
        : 'normal';

    for (const id of ids) {
      const company = s.aiCompanies[id];
      if (!company) continue;
      const existing = this.queue.get(id);
      if (existing) {
        if (!existing.events.includes(event)) existing.events.push(event);
        if (priority === 'immediate') existing.priority = 'immediate';
        if (context) existing.context = { ...existing.context, ...context };
      } else {
        this.queue.set(id, {
          companyId: id,
          events: [event],
          priority,
          enqueuedAtMs: Date.now(),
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
    const existing = this.queue.get(company.id);
    if (existing) {
      if (!existing.events.includes('DAILY_STRATEGIC_REVIEW')) {
        existing.events.push('DAILY_STRATEGIC_REVIEW');
      }
      existing.priority = 'immediate';
      existing.enqueuedAtMs = Date.now();
    } else {
      this.queue.set(company.id, {
        companyId: company.id,
        events: ['DAILY_STRATEGIC_REVIEW'],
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

    // Pick highest priority eligible item
    const rank = { immediate: 0, high: 1, normal: 2, low: 3 };
    const candidates = Array.from(this.queue.values()).sort(
      (a, b) => rank[a.priority] - rank[b.priority] || a.enqueuedAtMs - b.enqueuedAtMs
    );

    const chosen = candidates.find((item) => {
      const company = s.aiCompanies![item.companyId];
      if (!company) return false;
      if (item.priority === 'immediate') return true;
      return now - item.enqueuedAtMs >= DEBOUNCE_MS && now >= company.cooldownUntilMs;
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

    company.cooldownUntilMs = now + COOLDOWN_MS;
    company.lastStatus = canCallLive ? 'thinking' : 'heuristic';
    this.onChanged();

    try {
      if (!canCallLive) {
        this.runHeuristic(s, company, chosen);
        company.lastStatus = company.enabled && aiMasterOn ? 'heuristic' : 'disabled';
        return;
      }

      const useFastTriage = s.aiSettings?.useFastTriage !== false;
      const needsPlanner =
        !useFastTriage ||
        chosen.events.includes('PLAYER_DM_RECEIVED') ||
        chosen.events.includes('DAILY_STRATEGIC_REVIEW') ||
        chosen.events.includes('ECONOMY_PHASE_SHIFT');

      if (!needsPlanner) {
        const snapshot = buildCompactAiSnapshot(s, company);
        const res = await callDecisionBrain(
          JSON.stringify({ events: chosen.events, snapshot }),
          [
            {
              id: 'next_action',
              type: 'choice',
              prompt: 'Pick the single best operational action for this company right now.',
              options: ['start_production', 'market_sell', 'upgrade_building', 'hold', 'escalate'],
            },
            {
              id: 'should_accept_contract',
              type: 'noul',
              prompt: 'If there is a pending_outgoing contract in openContracts, should the company accept it?',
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
          this.onToast(`${company.name} triage error: ${errMsg.slice(0, 90)}`, 'warn');
        } else if (res.answers.length === 0) {
          company.lastError = 'Decision API returned empty answers payload';
          appendAiDecisionLog(s, company, {
            brain: 'decision-2',
            event: chosen.events[0] ?? 'IDLE_PLOT_CHECK',
            action: 'triage_empty',
            rationale: 'Decision API returned empty answers payload',
            ok: false,
          });
        } else {
          this.recordApiCall(s);
          company.lastError = undefined;
          const actionAns = res.answers.find((a) => a.id === 'next_action');
          const contractAns = res.answers.find((a) => a.id === 'should_accept_contract');
          const choice = String(actionAns?.choice ?? actionAns?.value ?? 'hold');
          const prob = contractAns?.noul ?? contractAns?.probability ?? 0;
          if (chosen.events.includes('CONTRACT_RECEIVED') && contractAns && prob > 0) {
            const pending = s.contracts.find((c) => c.partnerId === company.id && c.status === 'pending_outgoing');
            if (pending) {
              const accept = prob >= 0.52;
              const tr = executeAiTool(s, company, accept ? 'accept_contract' : 'decline_contract', { contractId: pending.id }, this.onToast);
              appendAiDecisionLog(s, company, {
                brain: 'decision-2',
                event: 'CONTRACT_RECEIVED',
                action: accept ? 'accept_contract' : 'decline_contract',
                rationale: `p=${prob.toFixed(2)} (${tr.summary ?? tr.reason ?? ''})`,
                ok: tr.ok,
              });
            }
          }
          if (choice === 'escalate') {
            const planResult = await this.runPlanner(s, company, chosen, false);
            company.lastStatus = planResult.ok ? 'live' : 'error';
          } else {
            this.executeDecisionChoice(s, company, chosen, choice);
            company.lastStatus = 'live';
          }
          return;
        }
      }

      // Live planner / talking CEO (falls back to fallbackModel server-side on real HTTP 429 quota)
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
    const snapshot = buildCompactAiSnapshot(s, company);
    const isDm = trigger.events.includes('PLAYER_DM_RECEIVED');
    const systemInstruction =
      `You are the CEO of "${company.name}" in Apex Supply Tycoon. ` +
      `Personality: ${company.personality}. Specialty: ${company.specialty}. ` +
      `Stay concise, realistic, in-character, and use provided tools to take real game actions. ` +
      `Never invent prices or resources not in the snapshot. If replying to a player DM, always call send_dm with your answer.`;

    const prompt = isDm
      ? `The player sent you a DM: "${trigger.context?.dmText ?? ''}". State snapshot: ${JSON.stringify(snapshot)}`
      : `Events triggered: ${trigger.events.join(', ')}. Review your snapshot and take 1-2 smart actions (and update_long_term_plan if helpful). Snapshot: ${JSON.stringify(snapshot)}`;

    const plannerModel = s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
    const fallbackModel = s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite';
    const thinkingLevel = isDm
      ? (s.aiSettings?.dmThinkingLevel ?? 'minimal')
      : (s.aiSettings?.thinkingLevel ?? 'medium');

    let res = await callPlannerBrain({
      input: prompt,
      system_instruction: systemInstruction,
      tools: AI_TOOL_DECLARATIONS,
      previous_interaction_id: company.lastInteractionId,
      thinking_level: thinkingLevel,
      planner_model: plannerModel,
      fallback_model: fallbackModel,
      preferFallback,
    });

    // If an old/expired previous_interaction_id was rejected, clear it and retry once cleanly
    if (!res.ok && company.lastInteractionId && /interaction|not found|400|404/i.test(res.error ?? '')) {
      company.lastInteractionId = undefined;
      res = await callPlannerBrain({
        input: prompt,
        system_instruction: systemInstruction,
        tools: AI_TOOL_DECLARATIONS,
        thinking_level: thinkingLevel,
        planner_model: plannerModel,
        fallback_model: fallbackModel,
        preferFallback,
      });
    }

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
        event: trigger.events[0] ?? 'IDLE_PLOT_CHECK',
        action: 'api_error',
        rationale: errMsg.slice(0, 180),
        ok: false,
      });
      this.onToast(`${company.name} AI error: ${errMsg.slice(0, 90)}`, 'warn');
      this.runHeuristic(s, company, trigger);
      return { ok: false, error: errMsg };
    }

    this.recordApiCall(s);
    company.lastError = undefined;
    if (res.interactionId) {
      company.lastInteractionId = res.interactionId;
    }

    const brain =
      res.modelUsed === 'gemini-3.1-flash-lite'
        ? '3.1-flash-lite'
        : res.modelUsed === 'gemini-2.5-flash'
        ? '2.5-flash'
        : '3.5-flash-lite';
    let sentDm = false;

    for (const tc of res.toolCalls.slice(0, 4)) {
      const tr = executeAiTool(s, company, tc.name, tc.arguments, this.onToast);
      if (tc.name === 'send_dm' && tr.ok) sentDm = true;
      appendAiDecisionLog(s, company, {
        brain,
        event: trigger.events[0],
        action: tc.name,
        rationale: tr.summary ?? tr.reason ?? '',
        ok: tr.ok,
      });
    }

    if (isDm && !sentDm) {
      const reply = res.text?.trim() || `Thanks for the message from ${s.companyName}. We'll keep watching ${company.specialty} demand closely.`;
      const tr = executeAiTool(s, company, 'send_dm', { targetCompanyId: 'player', message: reply }, this.onToast);
      appendAiDecisionLog(s, company, {
        brain,
        event: 'PLAYER_DM_RECEIVED',
        action: 'send_dm',
        rationale: reply.slice(0, 110),
        ok: tr.ok,
      });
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
      const msg = `We're running ${company.specialty} in offline/heuristic mode right now (Trust: ${company.memory.playerTrust}). Send a contract anytime!`;
      executeAiTool(s, company, 'send_dm', { targetCompanyId: 'player', message: msg }, this.onToast);
      appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'send_dm', rationale: 'Auto-reply (AI offline/unconfigured).', ok: true });
      return;
    }

    if (ev === 'CONTRACT_RECEIVED') {
      const pending = s.contracts.find((c) => c.partnerId === company.id && c.status === 'pending_outgoing');
      if (pending) {
        const spot = getSpotPrice(s, pending.itemId, pending.quality);
        const fair = pending.direction === 'buy_from_player'
          ? pending.unitPrice <= spot * 1.05
          : pending.unitPrice >= spot * 0.94;
        const tr = executeAiTool(s, company, fair ? 'accept_contract' : 'decline_contract', { contractId: pending.id }, this.onToast);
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

    const idleProd = company.plots.find(
      (p) => p.buildingType && !p.construction && !p.production && !p.retail && (BUILDINGS[p.buildingType]?.recipes.length ?? 0) > 0
    );
    if (idleProd && idleProd.buildingType) {
      const rec = BUILDINGS[idleProd.buildingType].recipes[0];
      const tr = executeAiTool(s, company, 'start_production', { plotIndex: idleProd.index, recipeId: rec.id, qty: Math.max(1, Math.round(rec.outputQty)) }, this.onToast);
      if (tr.ok) {
        appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'start_production', rationale: tr.summary ?? '', ok: true });
        return;
      }
    }

    const surplus = company.inventory.find((l) => l.qty >= 25 && RESOURCES[l.itemId]);
    if (surplus) {
      const qty = Math.floor(surplus.qty * 0.4);
      const tr = executeAiTool(s, company, 'market_sell', { itemId: surplus.itemId, quality: surplus.quality, qty }, this.onToast);
      appendAiDecisionLog(s, company, { brain: 'heuristic', event: ev, action: 'market_sell', rationale: tr.summary ?? tr.reason ?? '', ok: tr.ok });
    }
  }
}
