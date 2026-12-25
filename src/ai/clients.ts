import type { AiPlannerModel, AiThinkingLevel, DecisionAnswer, DecisionQuestion } from './types';

export interface AiServerStatus {
  configured: boolean;
  fastModel: string;
  plannerModel: string;
  fallbackModel: string;
  availablePlannerModels?: AiPlannerModel[];
  availableThinkingLevels?: AiThinkingLevel[];
}

export interface PlanToolCall {
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface PlanResponse {
  ok: boolean;
  modelUsed?: AiPlannerModel;
  fallbackTriggered?: boolean;
  interactionId?: string;
  text?: string;
  toolCalls: PlanToolCall[];
  error?: string;
}

export interface DecisionResponse {
  ok: boolean;
  answers: DecisionAnswer[];
  error?: string;
}

export async function fetchAiServerStatus(): Promise<AiServerStatus> {
  try {
    const res = await fetch('/api/ai/status', { method: 'GET' });
    if (!res.ok) {
      return { configured: false, fastModel: 'gemini-decision-2', plannerModel: 'gemini-3.5-flash-lite', fallbackModel: 'gemini-3.1-flash-lite' };
    }
    const data = (await res.json()) as Partial<AiServerStatus>;
    return {
      configured: Boolean(data.configured),
      fastModel: data.fastModel ?? 'gemini-decision-2',
      plannerModel: data.plannerModel ?? 'gemini-3.5-flash-lite',
      fallbackModel: data.fallbackModel ?? 'gemini-3.1-flash-lite',
      availablePlannerModels: Array.isArray(data.availablePlannerModels) ? data.availablePlannerModels : undefined,
      availableThinkingLevels: Array.isArray(data.availableThinkingLevels) ? data.availableThinkingLevels : undefined,
    };
  } catch {
    return { configured: false, fastModel: 'gemini-decision-2', plannerModel: 'gemini-3.5-flash-lite', fallbackModel: 'gemini-3.1-flash-lite' };
  }
}

export async function callDecisionBrain(
  input: string,
  questions: DecisionQuestion[]
): Promise<DecisionResponse> {
  try {
    const res = await fetch('/api/ai/decision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, questions }),
    });
    const data = (await res.json()) as { ok?: boolean; result?: { answers?: DecisionAnswer[] }; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, answers: [], error: data.error ?? `HTTP ${res.status}` };
    }
    return { ok: true, answers: Array.isArray(data.result?.answers) ? data.result!.answers! : [] };
  } catch (err) {
    return { ok: false, answers: [], error: err instanceof Error ? err.message : 'Network error' };
  }
}

function extractInteractionOutput(interaction: Record<string, unknown>): {
  text: string;
  toolCalls: PlanToolCall[];
} {
  const outputs = Array.isArray(interaction.outputs) ? interaction.outputs : [];
  const textParts: string[] = [];
  const toolCalls: PlanToolCall[] = [];
  for (const out of outputs) {
    if (!out || typeof out !== 'object') continue;
    const item = out as Record<string, unknown>;
    if (item.type === 'text' && typeof item.text === 'string') {
      textParts.push(item.text);
    } else if (item.type === 'function_call' && typeof item.name === 'string') {
      toolCalls.push({
        id: typeof item.id === 'string' ? item.id : undefined,
        name: item.name,
        arguments: item.arguments && typeof item.arguments === 'object' ? (item.arguments as Record<string, unknown>) : {},
      });
    }
  }
  return { text: textParts.join('\n').trim(), toolCalls };
}

export async function callPlannerBrain(params: {
  input: string | Array<Record<string, unknown>>;
  system_instruction?: string;
  tools?: Array<Record<string, unknown>>;
  previous_interaction_id?: string;
  thinking_level?: AiThinkingLevel;
  planner_model?: AiPlannerModel;
  fallback_model?: AiPlannerModel;
  preferFallback?: boolean;
}): Promise<PlanResponse> {
  try {
    const res = await fetch('/api/ai/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      modelUsed?: AiPlannerModel;
      fallbackTriggered?: boolean;
      interaction?: Record<string, unknown>;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.interaction) {
      return { ok: false, toolCalls: [], error: data.error ?? `HTTP ${res.status}` };
    }
    const { text, toolCalls } = extractInteractionOutput(data.interaction);
    return {
      ok: true,
      modelUsed: data.modelUsed ?? params.planner_model ?? 'gemini-3.5-flash-lite',
      fallbackTriggered: data.fallbackTriggered,
      interactionId: typeof data.interaction.id === 'string' ? data.interaction.id : undefined,
      text,
      toolCalls,
    };
  } catch (err) {
    return { ok: false, toolCalls: [], error: err instanceof Error ? err.message : 'Network error' };
  }
}
