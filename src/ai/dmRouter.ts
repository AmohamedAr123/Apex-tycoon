import type { GameState } from '../types';
import type { DecisionResponse } from './clients';
import type { AiCompanyState, AiPlannerModel, DecisionQuestion } from './types';

export type DmRouteTarget = 'simple_gemma_26b' | 'complex_flash_lite';

export const GEMMA_SIMPLE_MODEL: AiPlannerModel = 'gemma-4-26b-a4b-it';
export const COMPLEX_PRIMARY_MODEL: AiPlannerModel = 'gemini-3.5-flash-lite';
export const COMPLEX_FALLBACK_MODEL: AiPlannerModel = 'gemini-3.1-flash-lite';

export const GEMMA_SIMPLE_SYSTEM_PROMPT = [
  'You are a friendly, realistic B2B CEO in Apex Supply Tycoon.',
  'Handle simple chatter, greetings, status updates, and lightweight contract replies in ONE fast step.',
  'RULES: Check `inv`, `ops.running`, `ctrIn`, `recentDms`, and `olderDmMemory` first. Reply naturally via `send_dm(targetCompanyId="player", message=...)` in 1-3 crisp sentences (keep tool calls <= 2). Never invent stock, profits, or production timelines not in `inv`/`ops.running`. If the player asks for deep calculations, custom multi-hour production chains, or heavy forecasts, be honest about what you have in stock now and ask them to send exact terms or wait for your next operational review.',
].join('\n');

export interface DmRouteDecisionResult {
  route: DmRouteTarget;
  confidence: number;
  probabilities?: Record<string, number>;
  fallbackReason?: string;
}

/**
 * Single two-way choice question for `gemini-decision-2`.
 * Note: Decision API sorts keys alphabetically (`complex_flash_lite`, `simple_gemma_26b`).
 */
export function buildDmRouterQuestions(): DecisionQuestion[] {
  return [
    {
      id: 'dm_route',
      type: 'choice',
      prompt:
        'Route this player direct message to either the simple conversational model (simple_gemma_26b) or the deep analytical/planning model (complex_flash_lite).',
      criteria: {
        complex_flash_lite:
          'Needs exact financial/profit calculations, checking active building progress/ETAs/production chains, starting or changing production/retail, evaluating multi-hour supply capacity, or multi-step planning.',
        simple_gemma_26b:
          'Simple chatter, greetings, thank-yous, casual relationship talk, quick acknowledgements, or brief questions answerable from basic stock/status without deep calculation or production chain planning.',
      },
    },
  ];
}

/**
 * Minimal Decision API input payload (<400 tok) containing recent 4-turn DM context + the new message.
 */
export function buildDmRouterInput(
  s: GameState,
  company: AiCompanyState,
  dmText: string
): string {
  const recent4 = s.partnerMessages
    .filter((m) => m.partnerId === company.id)
    .slice(-4)
    .map((m) => ({
      from: m.sender === 'player' ? 'player' : company.name,
      text: m.text.slice(0, 160),
    }));

  const agreement = company.memory.partnerRelations?.player?.activeAgreement?.summary;

  return JSON.stringify({
    company: {
      name: company.name,
      specialty: company.specialty,
      trust: company.memory.partnerRelations?.player?.trust ?? company.memory.playerTrust,
      ...(agreement ? { activeAgreement: agreement } : {}),
    },
    recentConversation: recent4,
    newPlayerMessage: dmText,
  });
}

export function parseDmRouteDecision(res: DecisionResponse): DmRouteDecisionResult {
  if (!res.ok || !Array.isArray(res.answers) || res.answers.length === 0) {
    return {
      route: 'complex_flash_lite',
      confidence: 0,
      fallbackReason: res.error ?? 'empty_decision_response',
    };
  }
  const ans = res.answers.find((a) => a.id === 'dm_route') ?? res.answers[0];
  const rawChoice = String(ans.choice ?? ans.value ?? '').trim();
  const probs = ans.scores;
  let confidence = typeof ans.confidence === 'number' ? ans.confidence : 0;
  if (confidence === 0 && probs && typeof probs === 'object') {
    const pickedProb = probs[rawChoice];
    if (typeof pickedProb === 'number') confidence = pickedProb;
  }

  if (rawChoice === 'simple_gemma_26b') {
    return {
      route: 'simple_gemma_26b',
      confidence,
      probabilities: probs,
    };
  }
  if (rawChoice === 'complex_flash_lite') {
    return {
      route: 'complex_flash_lite',
      confidence,
      probabilities: probs,
    };
  }
  return {
    route: 'complex_flash_lite',
    confidence,
    probabilities: probs,
    fallbackReason: `unrecognized_choice:${rawChoice || 'empty'}`,
  };
}

export function resolveRoutedDmModels(route: DmRouteTarget): {
  plannerModel: AiPlannerModel;
  fallbackModel: AiPlannerModel;
  isSimpleGemma: boolean;
} {
  if (route === 'simple_gemma_26b') {
    return {
      plannerModel: GEMMA_SIMPLE_MODEL,
      fallbackModel: COMPLEX_PRIMARY_MODEL,
      isSimpleGemma: true,
    };
  }
  return {
    plannerModel: COMPLEX_PRIMARY_MODEL,
    fallbackModel: COMPLEX_FALLBACK_MODEL,
    isSimpleGemma: false,
  };
}
