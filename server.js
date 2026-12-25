import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '1mb' }));

const FAST_MODEL = 'gemini-decision-2';
const PLANNER_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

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

function isQuotaError(err) {
  const status = err?.status ?? err?.statusCode ?? err?.code;
  if (status === 429 || status === 'RESOURCE_EXHAUSTED') return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('429') || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource_exhausted');
}

function safeErrorStatus(err) {
  const s = Number(err?.status ?? err?.statusCode);
  if (Number.isInteger(s) && s >= 400 && s < 600) return s;
  if (isQuotaError(err)) return 429;
  return 500;
}

app.get('/api/ai/status', (_req, res) => {
  res.json({
    configured: Boolean(getApiKey()),
    fastModel: FAST_MODEL,
    plannerModel: PLANNER_MODEL,
    fallbackModel: FALLBACK_MODEL,
  });
});

app.post('/api/ai/decision', async (req, res) => {
  const clients = getClients();
  if (!clients) {
    res.status(503).json({ ok: false, error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  const { input, questions } = req.body ?? {};
  if ((typeof input !== 'string' && !Array.isArray(input)) || !Array.isArray(questions) || questions.length === 0) {
    res.status(400).json({ ok: false, error: 'Invalid decision payload: input and non-empty questions[] are required.' });
    return;
  }
  if (questions.length > 32) {
    res.status(400).json({ ok: false, error: 'Too many decision questions in a single batch.' });
    return;
  }
  try {
    const result = await clients.decisions.decisions.create({
      model: FAST_MODEL,
      input,
      questions,
    });
    res.json({ ok: true, modelUsed: FAST_MODEL, result });
  } catch (err) {
    const status = safeErrorStatus(err);
    const message = err instanceof Error ? err.message : 'Decision request failed.';
    res.status(status).json({ ok: false, error: message });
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
  } = req.body ?? {};

  if (typeof input !== 'string' && !Array.isArray(input)) {
    res.status(400).json({ ok: false, error: 'Invalid plan payload: input must be a string or content array.' });
    return;
  }

  const level = thinking_level === 'high' || thinking_level === 'medium' || thinking_level === 'minimal'
    ? thinking_level
    : 'minimal';

  const baseParams = {
    input,
    generation_config: {
      thinking_level: level,
    },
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

  const primary = preferFallback ? FALLBACK_MODEL : PLANNER_MODEL;
  try {
    const interaction = await clients.standard.interactions.create({
      model: primary,
      ...baseParams,
    });
    res.json({ ok: true, modelUsed: primary, interaction });
  } catch (err) {
    if (!preferFallback && isQuotaError(err)) {
      try {
        const interaction = await clients.standard.interactions.create({
          model: FALLBACK_MODEL,
          ...baseParams,
        });
        res.json({ ok: true, modelUsed: FALLBACK_MODEL, fallbackTriggered: true, interaction });
        return;
      } catch (fallbackErr) {
        const status = safeErrorStatus(fallbackErr);
        const message = fallbackErr instanceof Error ? fallbackErr.message : 'Fallback planner request failed.';
        res.status(status).json({ ok: false, error: message });
        return;
      }
    }
    const status = safeErrorStatus(err);
    const message = err instanceof Error ? err.message : 'Planner request failed.';
    res.status(status).json({ ok: false, error: message });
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
});
