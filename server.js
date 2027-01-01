import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envFile of ['.env.local', '.env']) {
  const full = path.join(__dirname, envFile);
  if (!fs.existsSync(full)) continue;
  for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]]) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '').trim();
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '1mb' }));

const FAST_MODEL = 'gemini-decision-2';
const PLANNER_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const ALLOWED_PLANNER_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
]);
const ALLOWED_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high']);

function isValidSecretString(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  if (upper === 'MY_GEMINI_API_KEY' || upper === 'NO KEY SELECTED' || upper === 'UNDEFINED' || upper === 'NULL') {
    return false;
  }
  return true;
}

function maskKey(key) {
  if (!key || typeof key !== 'string') return null;
  const len = key.length;
  if (len <= 8) return `${'*'.repeat(len)} (${len} chars)`;
  return `${key.slice(0, 4)}...${key.slice(-4)} (${len} chars)`;
}

function getApiKeyInfo() {
  const candidates = [
    ['GEMINI_API_KEY', process.env.GEMINI_API_KEY],
    ['API', process.env.API],
    ['Api', process.env.Api],
  ];
  for (const [name, raw] of candidates) {
    if (isValidSecretString(raw)) {
      return { name, key: raw.trim().replace(/^['"]|['"]$/g, '') };
    }
  }
  return { name: '', key: '' };
}

function getApiKey() {
  return getApiKeyInfo().key;
}

function getClients() {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  const standard = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const decisions = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return { standard, decisions };
}

function parseErrorBodyMessage(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    const obj = Array.isArray(raw) ? raw[0] : raw;
    const nested = obj?.error?.message ?? obj?.message;
    if (typeof nested === 'string' && nested.trim()) {
      const code = obj?.error?.code ?? obj?.error?.status;
      return code ? `${nested.trim()} (${code})` : nested.trim();
    }
    try {
      return JSON.stringify(raw);
    } catch {
      return String(raw);
    }
  }
  const text = String(raw).trim();
  if (!text) return '';
  try {
    const parsed = JSON.parse(text);
    const obj = Array.isArray(parsed) ? parsed[0] : parsed;
    const nested = obj?.error?.message ?? obj?.message;
    if (typeof nested === 'string' && nested.trim()) {
      const code = obj?.error?.code ?? obj?.error?.status;
      return code ? `${nested.trim()} (${code})` : nested.trim();
    }
    return JSON.stringify(parsed);
  } catch {
    return text;
  }
}

async function extractSdkErrorDetails(err) {
  const candidates = [];

  if (err?.body !== undefined && err?.body !== null && err?.body !== '') {
    candidates.push(parseErrorBodyMessage(err.body));
  }
  if (err?.data$ !== undefined && err?.data$ !== null) {
    candidates.push(parseErrorBodyMessage(err.data$));
  }
  if (err?.error !== undefined && err?.error !== null) {
    candidates.push(parseErrorBodyMessage(err.error));
  }
  if (err?.cause?.message) {
    candidates.push(String(err.cause.message).trim());
  }

  let httpResponseStatus;
  let httpResponseText = '';
  const resp = err?.httpMeta?.response;
  if (resp) {
    if (typeof resp.status === 'number') httpResponseStatus = resp.status;
    if (typeof resp.clone === 'function') {
      try {
        httpResponseText = await resp.clone().text();
        if (httpResponseText) {
          candidates.unshift(parseErrorBodyMessage(httpResponseText));
        }
      } catch (readErr) {
        console.error('[AI SDK error body read failed]', readErr);
      }
    }
  }

  const rawMsg = err instanceof Error ? err.message : String(err ?? '');
  const looksLikeUselessHttpMeta =
    !rawMsg ||
    /httpMeta/i.test(rawMsg) ||
    rawMsg === '[object Object]';

  const bestBodyMsg = candidates.find((c) => typeof c === 'string' && c.trim().length > 0 && !/^\{\s*\}$/.test(c.trim()));
  const readableMessage = bestBodyMsg || (!looksLikeUselessHttpMeta ? rawMsg.trim() : 'Google API request failed.');
  const status = safeErrorStatus(err, httpResponseStatus, readableMessage);

  return {
    status,
    message: readableMessage.slice(0, 600),
    rawBody: httpResponseText ? httpResponseText.slice(0, 2000) : undefined,
  };
}

function isQuotaError(err, messageOverride = '') {
  const status = err?.httpMeta?.response?.status ?? err?.status ?? err?.statusCode ?? err?.code;
  if (status === 429 || status === 'RESOURCE_EXHAUSTED') return true;
  const msg = String(messageOverride || err?.message || '').toLowerCase();
  return msg.includes('429') || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource_exhausted');
}

function safeErrorStatus(err, httpResponseStatus, messageOverride = '') {
  const s = Number(httpResponseStatus ?? err?.httpMeta?.response?.status ?? err?.status ?? err?.statusCode);
  if (Number.isInteger(s) && s >= 400 && s < 600) return s;
  if (isQuotaError(err, messageOverride)) return 429;
  return 500;
}

function formatInteractionsInput(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(input) && input.length > 0) {
    return input;
  }
  return null;
}

function normalizeDecisionQuestions(rawQuestions) {
  if (!rawQuestions) return null;
  if (!Array.isArray(rawQuestions) && typeof rawQuestions === 'object') {
    const entries = Object.entries(rawQuestions);
    if (entries.length === 0 || entries.length > 250) return null;
    return rawQuestions;
  }
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0 || rawQuestions.length > 250) {
    return null;
  }
  const out = {};
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    if (!q || typeof q !== 'object') continue;
    const rawId = typeof q.id === 'string' ? q.id.replace(/[^A-Za-z0-9_-]/g, '_') : `q_${i}`;
    const id = rawId.slice(0, 64) || `q_${i}`;
    const instructions = String(q.instructions ?? q.prompt ?? '').trim();
    if (!instructions) continue;

    if (q.type === 'choice') {
      let criteria = q.criteria;
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)) {
        const opts = Array.isArray(q.options) ? q.options : [];
        criteria = {};
        for (const opt of opts) {
          const key = String(opt).trim();
          if (key) criteria[key] = '';
        }
      }
      if (Object.keys(criteria).length >= 2) {
        out[id] = { type: 'choice', instructions, criteria };
      }
    } else if (q.type === 'score') {
      const criteria = Array.isArray(q.criteria)
        ? q.criteria
        : Array.isArray(q.levels)
        ? q.levels
        : [];
      if (criteria.length >= 2) {
        out[id] = { type: 'score', instructions, criteria: criteria.map((c) => String(c)) };
      }
    } else {
      const entry = { type: 'noul', instructions };
      if (q.criteria && typeof q.criteria === 'object' && !Array.isArray(q.criteria)) {
        entry.criteria = q.criteria;
      }
      out[id] = entry;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

app.get('/api/ai/status', (_req, res) => {
  const info = getApiKeyInfo();
  res.json({
    configured: Boolean(info.key),
    keySource: info.name || null,
    keyMask: maskKey(info.key),
    fastModel: FAST_MODEL,
    plannerModel: PLANNER_MODEL,
    fallbackModel: FALLBACK_MODEL,
    availablePlannerModels: [...ALLOWED_PLANNER_MODELS],
    availableThinkingLevels: [...ALLOWED_THINKING_LEVELS],
  });
});

app.post('/api/ai/test', async (req, res) => {
  const info = getApiKeyInfo();
  const keySource = info.name || null;
  const keyMask = maskKey(info.key);
  const clients = getClients();
  if (!clients) {
    res.status(503).json({
      ok: false,
      keySource,
      keyMask,
      status: 503,
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }
  const requested = req.body?.planner_model;
  const requestedPlanner = ALLOWED_PLANNER_MODELS.has(requested) ? requested : PLANNER_MODEL;
  try {
    await clients.standard.interactions.create({
      model: requestedPlanner,
      input: 'Reply with OK',
      store: false,
    });
    res.json({
      ok: true,
      keySource,
      keyMask,
      modelUsed: requestedPlanner,
    });
  } catch (err) {
    const details = await extractSdkErrorDetails(err);
    console.error(`[AI test error] ${JSON.stringify({
      model: requestedPlanner,
      keySource,
      keyMask,
      status: details.status,
      message: details.message,
    })}`);
    res.status(details.status).json({
      ok: false,
      keySource,
      keyMask,
      status: details.status,
      error: details.message,
    });
  }
});

app.post('/api/ai/decision', async (req, res) => {
  const clients = getClients();
  if (!clients) {
    res.status(503).json({ ok: false, error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  const { input, questions } = req.body ?? {};
  const formattedInput = formatInteractionsInput(input);
  const normalizedQuestions = normalizeDecisionQuestions(questions);
  if (!formattedInput || !normalizedQuestions) {
    res.status(400).json({ ok: false, error: 'Invalid decision payload: non-empty input and valid questions (1-250) are required.' });
    return;
  }
  const payload = {
    model: FAST_MODEL,
    input: formattedInput,
    questions: normalizedQuestions,
  };
  try {
    const result = await clients.decisions.decisions.create(payload);
    res.json({ ok: true, modelUsed: FAST_MODEL, result });
  } catch (err) {
    const details = await extractSdkErrorDetails(err);
    console.error(`[AI decision error] ${JSON.stringify({
      model: FAST_MODEL,
      status: details.status,
      message: details.message,
      payloadKeys: Object.keys(payload),
    })}`);
    res.status(details.status).json({ ok: false, error: details.message });
  }
});

app.post('/api/ai/plan', async (req, res) => {
  const clients = getClients();
  if (!clients) {
    res.status(503).json({ ok: false, error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  const {
    input,
    system_instruction,
    tools,
    previous_interaction_id,
    thinking_level,
    preferFallback,
    planner_model,
    fallback_model,
  } = req.body ?? {};

  const formattedInput = formatInteractionsInput(input);
  if (!formattedInput) {
    res.status(400).json({ ok: false, error: 'Invalid plan payload: input must be a non-empty string or content array.' });
    return;
  }

  const level = ALLOWED_THINKING_LEVELS.has(thinking_level) ? thinking_level : 'minimal';
  const requestedPlanner = ALLOWED_PLANNER_MODELS.has(planner_model) ? planner_model : PLANNER_MODEL;
  const requestedFallback = ALLOWED_PLANNER_MODELS.has(fallback_model) ? fallback_model : FALLBACK_MODEL;

  const baseParams = {
    input: formattedInput,
  };
  if (typeof system_instruction === 'string' && system_instruction.trim()) {
    baseParams.system_instruction = system_instruction.trim();
  }
  if (Array.isArray(tools) && tools.length > 0) {
    baseParams.tools = tools;
  }
  if (typeof previous_interaction_id === 'string' && previous_interaction_id.trim()) {
    baseParams.previous_interaction_id = previous_interaction_id.trim();
  }

  const buildPlanPayload = (model, includeSummaries = true, includeMaxTokens = true) => {
    const payload = { model, ...baseParams };
    if (!baseParams.previous_interaction_id) {
      payload.store = false;
    }
    if (model.startsWith('gemma-4-')) {
      payload.generation_config = includeMaxTokens
        ? { thinking_level: level === 'minimal' ? 'minimal' : 'high', max_output_tokens: 32768 }
        : { thinking_level: level === 'minimal' ? 'minimal' : 'high' };
    } else {
      const cfg = includeSummaries
        ? { thinking_level: level, thinking_summaries: 'auto' }
        : { thinking_level: level };
      if (includeMaxTokens) cfg.max_output_tokens = 32768;
      payload.generation_config = cfg;
    }
    return payload;
  };

  const primary = preferFallback ? requestedFallback : requestedPlanner;
  const primaryPayload = buildPlanPayload(primary, true, true);
  try {
    const interaction = await clients.standard.interactions.create(primaryPayload);
    res.json({ ok: true, modelUsed: primary, interaction });
  } catch (err) {
    const details = await extractSdkErrorDetails(err);
    const badSummaries = /thinking_summaries/i.test(details.message);
    const badMaxTokens = /max_output_tokens/i.test(details.message);
    if (details.status === 400 && (badSummaries || badMaxTokens)) {
      try {
        const retryPayload = buildPlanPayload(primary, !badSummaries, !badMaxTokens);
        const interaction = await clients.standard.interactions.create(retryPayload);
        res.json({ ok: true, modelUsed: primary, interaction });
        return;
      } catch (retryErr) {
        const retryDetails = await extractSdkErrorDetails(retryErr);
        res.status(retryDetails.status).json({ ok: false, error: retryDetails.message });
        return;
      }
    }
    const modelUnavailable = details.status === 404 || /no longer available|not found/i.test(details.message);
    const gemmaTransientFailure =
      primary.startsWith('gemma-4-') &&
      (details.status === 400 || details.status === 500 || details.status === 503);
    const fallbackModelToUse = gemmaTransientFailure ? PLANNER_MODEL : requestedFallback;
    if (
      !preferFallback &&
      fallbackModelToUse !== primary &&
      (isQuotaError(err, details.message) || modelUnavailable || gemmaTransientFailure)
    ) {
      const fallbackPayload = buildPlanPayload(fallbackModelToUse);
      try {
        const interaction = await clients.standard.interactions.create(fallbackPayload);
        res.json({ ok: true, modelUsed: fallbackModelToUse, fallbackTriggered: true, interaction });
        return;
      } catch (fallbackErr) {
        const fbDetails = await extractSdkErrorDetails(fallbackErr);
        console.error(`[AI planner fallback error] ${JSON.stringify({
          model: fallbackModelToUse,
          status: fbDetails.status,
          message: fbDetails.message,
          payloadKeys: Object.keys(fallbackPayload),
        })}`);
        res.status(fbDetails.status).json({ ok: false, error: fbDetails.message });
        return;
      }
    }
    console.error(`[AI planner error] ${JSON.stringify({
      model: primary,
      status: details.status,
      message: details.message,
      payloadKeys: Object.keys(primaryPayload),
    })}`);
    res.status(details.status).json({ ok: false, error: details.message });
  }
});

app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use(
  '/dist',
  express.static(path.join(__dirname, 'dist'), {
    etag: false,
    maxAge: 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
    },
  })
);

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/assets/') || req.path.startsWith('/dist/') || req.path.startsWith('/api/')) {
    res.status(404).end();
    return;
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  const info = getApiKeyInfo();
  console.log(`Apex Supply Tycoon running at http://${HOST}:${PORT}`);
  console.log(`AI Live Mode: ${info.key ? `CONFIGURED (${info.name} ${maskKey(info.key)})` : 'OFFLINE HEURISTIC (GEMINI_API_KEY / API / Api missing)'}`);
});
