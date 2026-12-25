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
  'gemini-2.5-flash',
]);
const ALLOWED_THINKING_LEVELS = new Set(['minimal', 'low', 'medium', 'high']);

function getApiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' ? key.trim() : '';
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

app.get('/api/ai/status', (_req, res) => {
  res.json({
    configured: Boolean(getApiKey()),
    fastModel: FAST_MODEL,
    plannerModel: PLANNER_MODEL,
    fallbackModel: FALLBACK_MODEL,
    availablePlannerModels: [...ALLOWED_PLANNER_MODELS],
    availableThinkingLevels: [...ALLOWED_THINKING_LEVELS],
  });
});

app.post('/api/ai/decision', async (req, res) => {
  const clients = getClients();
  if (!clients) {
    res.status(503).json({ ok: false, error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  const { input, questions } = req.body ?? {};
  const formattedInput = formatInteractionsInput(input);
  if (!formattedInput || !Array.isArray(questions) || questions.length === 0) {
    res.status(400).json({ ok: false, error: 'Invalid decision payload: non-empty input and questions[] are required.' });
    return;
  }
  if (questions.length > 32) {
    res.status(400).json({ ok: false, error: 'Too many decision questions in a single batch.' });
    return;
  }
  const payload = {
    model: FAST_MODEL,
    input: formattedInput,
    questions,
  };
  try {
    const result = await clients.decisions.decisions.create(payload);
    res.json({ ok: true, modelUsed: FAST_MODEL, result });
  } catch (err) {
    const details = await extractSdkErrorDetails(err);
    console.error('[AI decision error]', {
      model: FAST_MODEL,
      status: details.status,
      message: details.message,
      payloadKeys: Object.keys(payload),
      rawBody: details.rawBody,
      err,
    });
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

  const buildPlanPayload = (model) => {
    const payload = { model, ...baseParams };
    if (model !== 'gemini-2.5-flash') {
      payload.generation_config = { thinking_level: level };
    }
    return payload;
  };

  const primary = preferFallback ? requestedFallback : requestedPlanner;
  const primaryPayload = buildPlanPayload(primary);
  try {
    const interaction = await clients.standard.interactions.create(primaryPayload);
    res.json({ ok: true, modelUsed: primary, interaction });
  } catch (err) {
    const details = await extractSdkErrorDetails(err);
    if (!preferFallback && requestedFallback !== primary && isQuotaError(err, details.message)) {
      const fallbackPayload = buildPlanPayload(requestedFallback);
      try {
        const interaction = await clients.standard.interactions.create(fallbackPayload);
        res.json({ ok: true, modelUsed: requestedFallback, fallbackTriggered: true, interaction });
        return;
      } catch (fallbackErr) {
        const fbDetails = await extractSdkErrorDetails(fallbackErr);
        console.error('[AI planner fallback error]', {
          model: requestedFallback,
          status: fbDetails.status,
          message: fbDetails.message,
          payloadKeys: Object.keys(fallbackPayload),
          rawBody: fbDetails.rawBody,
          err: fallbackErr,
        });
        res.status(fbDetails.status).json({ ok: false, error: fbDetails.message });
        return;
      }
    }
    console.error('[AI planner error]', {
      model: primary,
      status: details.status,
      message: details.message,
      payloadKeys: Object.keys(primaryPayload),
      rawBody: details.rawBody,
      err,
    });
    res.status(details.status).json({ ok: false, error: details.message });
  }
});

app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use('/dist', express.static(path.join(__dirname, 'dist')));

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
  console.log(`Apex Supply Tycoon running at http://${HOST}:${PORT}`);
  console.log(`AI Live Mode: ${getApiKey() ? 'CONFIGURED (GEMINI_API_KEY found)' : 'OFFLINE HEURISTIC (GEMINI_API_KEY missing)'}`);
});
