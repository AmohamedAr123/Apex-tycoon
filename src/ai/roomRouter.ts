import { callDecisionBrain } from './clients';
import {
  ROSTER_BASE_EPOCH_MS,
  estimateTokens,
  formatRoster200Table,
  type RosterCompany,
} from './roster200';
import type { DecisionQuestion } from './types';

export const STAGE1_MAX_TOTAL_TOKENS = 10_000;
export const STAGE1_MAX_AVG_TOKENS_PER_COMPANY = 50;
export const DEFAULT_DECISION_THRESHOLD = 0.5;

export const ROOM_ROUTER_SYSTEM_PROMPT = [
  'Stage-1 chat room router. Decide which of the 200 companies would realistically reply to MSG in CHANNEL right now.',
  'Row format: id|lv|cash|buys|sells|trust|idleM|trait',
  'Offer format in buys/sells: Item Qn[+][ qty/d] (Q+ = min Q, accepts higher Q; qty/d = 24h volume).',
  'Match buying/selling needs, quality fit (Q/Q+), 24h volume, trade intent, level fit, cash affordability, trust, idleM, and trait.',
].join('\n');

export interface RoomRouteContext {
  channel: 'general' | 'trade' | 'help';
  playerName: string;
  playerLevel: number;
  playerCash: number;
  message: string;
  recentLines: string[]; // up to last 4 lines
  nowMs?: number;
}

export interface RoomRouteCompanySummary {
  id: string;
  name: string;
  specialty: string;
  level: number;
  cash: number;
  buyingTags: string[];
  sellingTags: string[];
  trait: string;
  probability?: number;
}

export interface RoomRouteNoSummary {
  id: string;
  name: string;
  specialty: string;
  probability?: number;
}

export interface RoomRouteDiagnostic {
  messageId: string;
  channel: 'general' | 'trade' | 'help';
  playerText: string;
  timestampMs: number;
  status: 'pending' | 'ok' | 'error';
  modelUsed: string;
  latencyMs: number;
  threshold: number;
  rawJson: string;
  error?: string;
  inputTokensEst: number;
  outputTokensEst: number;
  totalTokensEst: number;
  avgTokensPerCompany: number;
  payloadOverBudget: boolean;
  questionCount: number;
  usage?: Record<string, unknown>;
  yesCompanies: RoomRouteCompanySummary[];
  noCompanies: RoomRouteNoSummary[];
  lastSpokeUpdated: boolean;
}

export interface ParsedRoomRouteJson {
  ok: boolean;
  yesIds: string[];
  invalidEntries: string[];
  error?: string;
}

/** Build the exact Stage-1 shared prompt input sent to Gemini Decision 2. */
export function buildRoomRouterPayload(
  ctx: RoomRouteContext,
  roster: readonly RosterCompany[]
): string {
  const nowMs = ctx.nowMs ?? ROSTER_BASE_EPOCH_MS;
  const recent = ctx.recentLines.slice(-4);
  const recentBlock = recent.length > 0 ? recent.join('\n') : '(none)';
  const table = formatRoster200Table(roster, nowMs);

  return [
    ROOM_ROUTER_SYSTEM_PROMPT,
    '',
    `CHANNEL: ${ctx.channel}`,
    `PLAYER: ${ctx.playerName} (lv ${Math.round(ctx.playerLevel)}, $${Math.round(ctx.playerCash)})`,
    `MSG: ${ctx.message.trim()}`,
    'RECENT:',
    recentBlock,
    'COMPANIES:',
    table,
  ].join('\n');
}

/**
 * Build 200 independent batched `noul` questions over the shared input payload.
 * Gemini Decision 2 evaluates all questions in ONE API call sharing input tokens once
 * and returns calibrated P(true) in [0, 1] with 0 generated output tokens.
 * Note: the model does NOT see question `id` keys, so `instructions` explicitly names `id=<id>`.
 */
export function buildRoomRouterQuestions(roster: readonly RosterCompany[]): DecisionQuestion[] {
  return roster.map((c) => ({
    id: `c_${c.id}`,
    type: 'noul',
    prompt: `Reply id=${c.id}?`,
  }));
}

/**
 * Strict sparse JSON parser for `{"y":["14","87"]}` format.
 * Validates IDs against the roster (default "0".."199"), deduplicates, and rejects malformed JSON.
 */
export function parseRoomRouteJson(
  raw: string,
  validIds?: ReadonlySet<string>
): ParsedRoomRouteJson {
  const allowed =
    validIds ?? new Set<string>(Array.from({ length: 200 }, (_, i) => String(i)));

  let cleaned = (raw ?? '').trim();
  if (!cleaned) {
    return { ok: false, yesIds: [], invalidEntries: [], error: 'Empty router output' };
  }
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      yesIds: [],
      invalidEntries: [],
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, yesIds: [], invalidEntries: [], error: 'Expected JSON object {"y":[...]}' };
  }

  const y = (parsed as Record<string, unknown>).y;
  if (!Array.isArray(y)) {
    return { ok: false, yesIds: [], invalidEntries: [], error: 'Missing array field "y"' };
  }

  const seen = new Set<string>();
  const yesIds: string[] = [];
  const invalidEntries: string[] = [];

  for (const entry of y) {
    const str = typeof entry === 'string' ? entry.trim() : typeof entry === 'number' && Number.isInteger(entry) ? String(entry) : '';
    if (!str || !allowed.has(str)) {
      invalidEntries.push(String(entry));
      continue;
    }
    if (!seen.has(str)) {
      seen.add(str);
      yesIds.push(str);
    }
  }

  yesIds.sort((a, b) => Number(a) - Number(b));
  return { ok: true, yesIds, invalidEntries };
}

export function partitionRosterByYesIds(
  roster: readonly RosterCompany[],
  yesIds: readonly string[],
  probabilitiesById: Record<string, number> = {}
): { yesCompanies: RoomRouteCompanySummary[]; noCompanies: RoomRouteNoSummary[] } {
  const yesSet = new Set(yesIds);
  const yesCompanies: RoomRouteCompanySummary[] = [];
  const noCompanies: RoomRouteNoSummary[] = [];

  for (const c of roster) {
    const prob = probabilitiesById[c.id];
    if (yesSet.has(c.id)) {
      yesCompanies.push({
        id: c.id,
        name: c.name,
        specialty: c.specialty,
        level: c.level,
        cash: c.cash,
        buyingTags: c.buyingTags,
        sellingTags: c.sellingTags,
        trait: c.trait,
        probability: prob,
      });
    } else {
      noCompanies.push({
        id: c.id,
        name: c.name,
        specialty: c.specialty,
        probability: prob,
      });
    }
  }

  return { yesCompanies, noCompanies };
}

/**
 * Execute Stage-1 Gemini Decision 2 room routing for all 200 companies.
 * Does NOT generate any Stage-2 replies and NEVER fabricates fallback YES/NO answers on error.
 */
export async function routeRoomMessage(params: {
  messageId: string;
  ctx: RoomRouteContext;
  roster: readonly RosterCompany[];
  threshold?: number;
}): Promise<RoomRouteDiagnostic> {
  const { messageId, ctx, roster } = params;
  const threshold = params.threshold ?? DEFAULT_DECISION_THRESHOLD;
  const payload = buildRoomRouterPayload(ctx, roster);
  const questions = buildRoomRouterQuestions(roster);

  const inputTokensEst = estimateTokens(payload);
  const avgTokensPerCompany = Number((inputTokensEst / Math.max(1, roster.length)).toFixed(2));
  const payloadOverBudget =
    inputTokensEst > STAGE1_MAX_TOTAL_TOKENS ||
    avgTokensPerCompany > STAGE1_MAX_AVG_TOKENS_PER_COMPANY;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const res = await callDecisionBrain(payload, questions);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const latencyMs = Math.max(0, Math.round(t1 - t0));

  if (!res.ok) {
    const diag: RoomRouteDiagnostic = {
      messageId,
      channel: ctx.channel,
      playerText: ctx.message,
      timestampMs: Date.now(),
      status: 'error',
      modelUsed: res.modelUsed ?? 'gemini-decision-2',
      latencyMs,
      threshold,
      rawJson: '',
      error: res.error ?? 'Decision API call failed',
      inputTokensEst,
      outputTokensEst: 0,
      totalTokensEst: inputTokensEst,
      avgTokensPerCompany,
      payloadOverBudget,
      questionCount: questions.length,
      yesCompanies: [],
      noCompanies: [],
      lastSpokeUpdated: false,
    };
    console.debug('[RoomRouter Stage-1 Error]', diag);
    return diag;
  }

  const probabilitiesById: Record<string, number> = {};
  const matchedIds: string[] = [];

  for (const ans of res.answers) {
    const id = ans.id.startsWith('c_') ? ans.id.slice(2) : ans.id;
    const p =
      typeof ans.noul === 'number'
        ? ans.noul
        : typeof ans.probability === 'number'
        ? ans.probability
        : undefined;
    if (typeof p === 'number' && Number.isFinite(p)) {
      probabilitiesById[id] = p;
      if (p >= threshold) matchedIds.push(id);
    }
  }

  matchedIds.sort((a, b) => Number(a) - Number(b));
  const sparseJson = JSON.stringify({ y: matchedIds });
  const parsed = parseRoomRouteJson(
    sparseJson,
    new Set(roster.map((c) => c.id))
  );

  const outputTokensEst = estimateTokens(sparseJson);
  const totalTokensEst = inputTokensEst + outputTokensEst;
  const { yesCompanies, noCompanies } = partitionRosterByYesIds(
    roster,
    parsed.yesIds,
    probabilitiesById
  );

  // Sort YES list by calibrated probability descending (tie-break by numeric ID).
  yesCompanies.sort((a, b) => {
    const pa = a.probability ?? 0;
    const pb = b.probability ?? 0;
    if (pb !== pa) return pb - pa;
    return Number(a.id) - Number(b.id);
  });

  const usage =
    res.rawResult && typeof res.rawResult === 'object' && 'usage' in res.rawResult
      ? ((res.rawResult as Record<string, unknown>).usage as Record<string, unknown> | undefined)
      : undefined;

  const diag: RoomRouteDiagnostic = {
    messageId,
    channel: ctx.channel,
    playerText: ctx.message,
    timestampMs: Date.now(),
    status: parsed.ok ? 'ok' : 'error',
    modelUsed: res.modelUsed ?? 'gemini-decision-2',
    latencyMs,
    threshold,
    rawJson: sparseJson,
    error: parsed.ok ? undefined : parsed.error,
    inputTokensEst,
    outputTokensEst: usage ? 0 : outputTokensEst,
    totalTokensEst,
    avgTokensPerCompany,
    payloadOverBudget,
    questionCount: questions.length,
    usage,
    yesCompanies,
    noCompanies,
    lastSpokeUpdated: false,
  };

  console.debug('[RoomRouter Stage-1]', {
    model: diag.modelUsed,
    latencyMs: diag.latencyMs,
    inputTokensEst: diag.inputTokensEst,
    avgTokensPerCompany: diag.avgTokensPerCompany,
    yesCount: diag.yesCompanies.length,
    noCount: diag.noCompanies.length,
    sparseJson: diag.rawJson,
    usage: diag.usage,
    yesCompanies: diag.yesCompanies,
  });

  return diag;
}
