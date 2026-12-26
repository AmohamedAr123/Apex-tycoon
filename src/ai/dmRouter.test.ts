import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialState } from '../sim/engine';
import { GEMMA4_COMPACT_SYSTEM_PROMPT } from './controller';
import {
  buildDmRouterInput,
  buildDmRouterQuestions,
  GEMMA_SIMPLE_SYSTEM_PROMPT,
  parseDmRouteDecision,
  resolveRoutedDmModels,
} from './dmRouter';
import { buildCompactAiSnapshotForGemma4, buildGemmaSimpleSnapshot } from './snapshot';
import { GEMMA_PLANNER_TOOL_DECLARATIONS, GEMMA_SIMPLE_TOOL_DECLARATIONS } from './tools';

function estTok(val: unknown): number {
  const s = typeof val === 'string' ? val : JSON.stringify(val);
  return Math.ceil(s.length / 4);
}

test('buildDmRouterQuestions exposes both simple_gemma_26b and complex_flash_lite criteria', () => {
  const qs = buildDmRouterQuestions();
  assert.equal(qs.length, 1);
  assert.equal(qs[0].id, 'dm_route');
  assert.equal(qs[0].type, 'choice');
  assert.ok(qs[0].criteria);
  assert.ok(typeof qs[0].criteria.simple_gemma_26b === 'string' && qs[0].criteria.simple_gemma_26b.length > 20);
  assert.ok(typeof qs[0].criteria.complex_flash_lite === 'string' && qs[0].criteria.complex_flash_lite.length > 20);
});

test('buildDmRouterInput stays compact (<500 tokens) and caps prior DM context to 4 turns', () => {
  const state = createInitialState();
  const company = Object.values(state.aiCompanies ?? {})[0];
  assert.ok(company);

  for (let i = 0; i < 40; i++) {
    state.partnerMessages.push({
      id: `M-${i}`,
      partnerId: company.id,
      sender: i % 2 === 0 ? 'player' : 'partner',
      text: `Message number ${i} discussing general partnership updates and supply reliability.`,
      day: state.day,
      hour: i % 24,
    });
  }

  const raw = buildDmRouterInput(state, company, 'Hey there! Just checking in.');
  assert.ok(estTok(raw) < 500, `Expected router input <500 tokens, got ${estTok(raw)}`);
  const parsed = JSON.parse(raw) as { recentConversation: Array<{ text: string }>; newPlayerMessage: string };
  assert.equal(parsed.recentConversation.length, 4);
  assert.equal(parsed.newPlayerMessage, 'Hey there! Just checking in.');
});

test('parseDmRouteDecision maps simple and complex answers cleanly and falls back safely', () => {
  const simple = parseDmRouteDecision({
    ok: true,
    answers: [
      {
        id: 'dm_route',
        type: 'choice',
        choice: 'simple_gemma_26b',
        confidence: 0.94,
        scores: { simple_gemma_26b: 0.94, complex_flash_lite: 0.06 },
      },
    ],
  });
  assert.equal(simple.route, 'simple_gemma_26b');
  assert.equal(simple.confidence, 0.94);
  assert.equal(simple.fallbackReason, undefined);

  const complex = parseDmRouteDecision({
    ok: true,
    answers: [
      {
        id: 'dm_route',
        type: 'choice',
        choice: 'complex_flash_lite',
        scores: { complex_flash_lite: 0.88, simple_gemma_26b: 0.12 },
      },
    ],
  });
  assert.equal(complex.route, 'complex_flash_lite');
  assert.equal(complex.confidence, 0.88);

  const errored = parseDmRouteDecision({ ok: false, answers: [], error: '503 missing key' });
  assert.equal(errored.route, 'complex_flash_lite');
  assert.equal(errored.fallbackReason, '503 missing key');
});

test('resolveRoutedDmModels maps routes to the exact requested primary and fallback models', () => {
  const simple = resolveRoutedDmModels('simple_gemma_26b');
  assert.deepEqual(simple, {
    plannerModel: 'gemma-4-26b-a4b-it',
    fallbackModel: 'gemini-3.5-flash-lite',
    isSimpleGemma: true,
  });

  const complex = resolveRoutedDmModels('complex_flash_lite');
  assert.deepEqual(complex, {
    plannerModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-3.1-flash-lite',
    isSimpleGemma: false,
  });
});

test('Gemma simple DM and Gemma 4 compact planner stay well within ultra-low TPM budgets across all AI rivals', () => {
  const state = createInitialState();
  const companies = Object.values(state.aiCompanies ?? {});
  assert.ok(companies.length >= 1);

  assert.equal(
    GEMMA_SIMPLE_TOOL_DECLARATIONS.some((t) => t.name === 'send_dm'),
    true
  );
  assert.equal(
    GEMMA_SIMPLE_TOOL_DECLARATIONS.some((t) => t.name === 'lookup_building_library'),
    false
  );
  assert.equal(
    GEMMA_PLANNER_TOOL_DECLARATIONS.some((t) => t.name === 'lookup_building_library'),
    false
  );

  for (const company of companies) {
    const simpleSnap = buildGemmaSimpleSnapshot(state, company);
    const simpleUser = `Event: PLAYER_DM_RECEIVED\nPlayer DM: "Hey!"\nReply honestly in 1-3 sentences.\nSnapshot: ${JSON.stringify(simpleSnap)}`;
    const simpleTokens =
      estTok(GEMMA_SIMPLE_SYSTEM_PROMPT) +
      estTok(simpleUser) +
      estTok(GEMMA_SIMPLE_TOOL_DECLARATIONS);
    assert.ok(
      simpleTokens <= 2500,
      `Expected Gemma simple DM total tokens <=2500 for ${company.name}, got ${simpleTokens}`
    );

    const compactSnap = buildCompactAiSnapshotForGemma4(state, company);
    const compactTokens =
      estTok(GEMMA4_COMPACT_SYSTEM_PROMPT) +
      estTok(JSON.stringify(compactSnap)) +
      estTok(GEMMA_PLANNER_TOOL_DECLARATIONS);
    assert.ok(
      compactTokens <= 10000,
      `Expected Gemma 4 compact planner tokens <=10000 for ${company.name}, got ${compactTokens}`
    );
  }
});
