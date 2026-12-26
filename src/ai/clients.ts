import type { AiPlannerModel, AiThinkingLevel, DecisionAnswer, DecisionQuestion } from './types';

export interface AiServerStatus {
  configured: boolean;
  keySource?: string | null;
  keyMask?: string | null;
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
  thoughts?: string;
  toolCalls: PlanToolCall[];
  rawInteraction?: Record<string, unknown>;
  error?: string;
}

export interface DecisionResponse {
  ok: boolean;
  modelUsed?: string;
  answers: DecisionAnswer[];
  rawResult?: Record<string, unknown>;
  error?: string;
}

export interface AiTestResponse {
  ok: boolean;
  keySource?: string | null;
  keyMask?: string | null;
  modelUsed?: string;
  status?: number;
  error?: string;
}

export async function fetchAiServerStatus(): Promise<AiServerStatus> {
  try {
    const res = await fetch('/api/ai/status', { method: 'GET' });
    if (!res.ok) {
      return { configured: false, keySource: null, keyMask: null, fastModel: 'gemini-decision-2', plannerModel: 'gemini-3.5-flash-lite', fallbackModel: 'gemini-3.1-flash-lite' };
    }
    const data = (await res.json()) as Partial<AiServerStatus>;
    return {
      configured: Boolean(data.configured),
      keySource: typeof data.keySource === 'string' ? data.keySource : null,
      keyMask: typeof data.keyMask === 'string' ? data.keyMask : null,
      fastModel: data.fastModel ?? 'gemini-decision-2',
      plannerModel: data.plannerModel ?? 'gemini-3.5-flash-lite',
      fallbackModel: data.fallbackModel ?? 'gemini-3.1-flash-lite',
      availablePlannerModels: Array.isArray(data.availablePlannerModels) ? data.availablePlannerModels : undefined,
      availableThinkingLevels: Array.isArray(data.availableThinkingLevels) ? data.availableThinkingLevels : undefined,
    };
  } catch {
    return { configured: false, keySource: null, keyMask: null, fastModel: 'gemini-decision-2', plannerModel: 'gemini-3.5-flash-lite', fallbackModel: 'gemini-3.1-flash-lite' };
  }
}

export async function callAiSmokeTest(plannerModel?: AiPlannerModel): Promise<AiTestResponse> {
  try {
    const res = await fetch('/api/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(plannerModel ? { planner_model: plannerModel } : {}),
    });
    const data = (await res.json()) as Partial<AiTestResponse>;
    return {
      ok: Boolean(data.ok),
      keySource: typeof data.keySource === 'string' ? data.keySource : null,
      keyMask: typeof data.keyMask === 'string' ? data.keyMask : null,
      modelUsed: typeof data.modelUsed === 'string' ? data.modelUsed : undefined,
      status: typeof data.status === 'number' ? data.status : res.status,
      error: typeof data.error === 'string' ? data.error : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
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
    const data = (await res.json()) as {
      ok?: boolean;
      modelUsed?: string;
      result?: { answers?: Record<string, Record<string, unknown>> | DecisionAnswer[] };
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, answers: [], rawResult: data.result as Record<string, unknown> | undefined, error: data.error ?? `HTTP ${res.status}` };
    }
    const rawAnswers = data.result?.answers;
    let answers: DecisionAnswer[] = [];
    if (Array.isArray(rawAnswers)) {
      answers = rawAnswers;
    } else if (rawAnswers && typeof rawAnswers === 'object') {
      answers = Object.entries(rawAnswers).map(([id, val]) => ({
        id,
        type: (val?.type as DecisionAnswer['type']) ?? 'choice',
        noul: typeof val?.noul === 'number' ? val.noul : undefined,
        choice: typeof val?.choice === 'string' ? val.choice : undefined,
        score: typeof val?.score === 'number' || typeof val?.score === 'string' ? val.score : undefined,
        probability:
          typeof val?.noul === 'number'
            ? val.noul
            : typeof val?.probability === 'number'
            ? val.probability
            : undefined,
        confidence: typeof val?.confidence === 'number' ? val.confidence : undefined,
        value: (val?.choice ?? val?.score ?? val?.noul ?? val?.value) as DecisionAnswer['value'],
        scores:
          val?.scores && typeof val.scores === 'object'
            ? (val.scores as Record<string, number>)
            : val?.probabilities && typeof val.probabilities === 'object'
            ? (val.probabilities as Record<string, number>)
            : undefined,
      }));
    }
    return {
      ok: true,
      modelUsed: data.modelUsed ?? 'gemini-decision-2',
      answers,
      rawResult: data.result as Record<string, unknown> | undefined,
    };
  } catch (err) {
    return { ok: false, answers: [], error: err instanceof Error ? err.message : 'Network error' };
  }
}

function extractThoughtChunk(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const entry of raw) {
      if (typeof entry === 'string' && entry.trim()) {
        parts.push(entry.trim());
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        if (typeof obj.text === 'string' && obj.text.trim()) {
          parts.push(obj.text.trim());
        } else if (typeof obj.summary === 'string' && obj.summary.trim()) {
          parts.push(obj.summary.trim());
        }
      }
    }
    return parts.join('\n').trim();
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text.trim();
    if (obj.summary !== undefined) return extractThoughtChunk(obj.summary);
  }
  return '';
}

export function extractInteractionOutput(interaction: Record<string, unknown>): {
  text: string;
  thoughts: string;
  toolCalls: PlanToolCall[];
} {
  const items = Array.isArray(interaction.steps)
    ? interaction.steps
    : Array.isArray(interaction.outputs)
    ? interaction.outputs
    : [];
  const textParts: string[] = [];
  const thoughtParts: string[] = [];
  const toolCalls: PlanToolCall[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    if (item.type === 'function_call' && typeof item.name === 'string') {
      toolCalls.push({
        id: typeof item.id === 'string' ? item.id : undefined,
        name: item.name,
        arguments:
          item.arguments && typeof item.arguments === 'object'
            ? (item.arguments as Record<string, unknown>)
            : {},
      });
    } else if (item.type === 'thought' || item.type === 'reasoning') {
      const extracted =
        extractThoughtChunk(item.summary) ||
        extractThoughtChunk(item.text) ||
        extractThoughtChunk(item.thought) ||
        extractThoughtChunk(item.content);
      if (extracted) thoughtParts.push(extracted);
    } else if (item.type === 'text' && typeof item.text === 'string') {
      if (item.thought === true) {
        if (item.text.trim()) thoughtParts.push(item.text.trim());
      } else {
        textParts.push(item.text);
      }
    } else if (item.type === 'model_output' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (!part || typeof part !== 'object') continue;
        const p = part as Record<string, unknown>;
        if (p.thought === true || p.type === 'thought' || p.type === 'reasoning') {
          const extracted =
            extractThoughtChunk(p.summary) ||
            extractThoughtChunk(p.text) ||
            extractThoughtChunk(p.thought);
          if (extracted) thoughtParts.push(extracted);
        } else if (p.type === 'text' && typeof p.text === 'string') {
          textParts.push(p.text);
        }
      }
    }
  }
  if (thoughtParts.length === 0) {
    const topThought =
      extractThoughtChunk(interaction.thought_summary) ||
      extractThoughtChunk(interaction.thoughts);
    if (topThought) thoughtParts.push(topThought);
  }
  if (textParts.length === 0 && typeof interaction.output_text === 'string') {
    const outText = interaction.output_text.trim();
    if (outText) textParts.push(outText);
  }
  return {
    text: textParts.join('\n').trim(),
    thoughts: thoughtParts.join('\n\n').trim(),
    toolCalls,
  };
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
    const body: Record<string, unknown> = {
      input: params.input,
    };
    if (params.system_instruction !== undefined) body.system_instruction = params.system_instruction;
    if (params.tools !== undefined) body.tools = params.tools;
    if (typeof params.previous_interaction_id === 'string' && params.previous_interaction_id.trim()) {
      body.previous_interaction_id = params.previous_interaction_id.trim();
    }
    if (params.thinking_level !== undefined) body.thinking_level = params.thinking_level;
    if (params.planner_model !== undefined) body.planner_model = params.planner_model;
    if (params.fallback_model !== undefined) body.fallback_model = params.fallback_model;
    if (params.preferFallback !== undefined) body.preferFallback = params.preferFallback;

    const res = await fetch('/api/ai/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
    const { text, thoughts, toolCalls } = extractInteractionOutput(data.interaction);
    return {
      ok: true,
      modelUsed: data.modelUsed ?? params.planner_model ?? 'gemini-3.5-flash-lite',
      fallbackTriggered: data.fallbackTriggered,
      interactionId: typeof data.interaction.id === 'string' ? data.interaction.id : undefined,
      text,
      thoughts: thoughts || undefined,
      toolCalls,
      rawInteraction: data.interaction,
    };
  } catch (err) {
    return { ok: false, toolCalls: [], error: err instanceof Error ? err.message : 'Network error' };
  }
}
