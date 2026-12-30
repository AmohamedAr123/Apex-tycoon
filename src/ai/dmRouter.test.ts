import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILDINGS } from '../data/catalog';
import { createInitialState, tickAiCompaniesProgress } from '../sim/engine';
import {
  GEMMA4_COMPACT_SYSTEM_PROMPT,
  GENERAL_GAME_MECHANICS_PROMPT,
  UNIFIED_PLANNER_SYSTEM_PROMPT,
} from './controller';
import {
  buildDmRouterInput,
  buildDmRouterQuestions,
  GEMMA_SIMPLE_SYSTEM_PROMPT,
  parseDmRouteDecision,
  resolveRoutedDmModels,
} from './dmRouter';
import {
  buildCompactAiSnapshot,
  buildCompactAiSnapshotForGemma4,
  buildGemmaSimpleSnapshot,
} from './snapshot';
import {
  AI_TOOL_DECLARATIONS,
  executeAiTool,
  GEMMA_PLANNER_TOOL_DECLARATIONS,
  GEMMA_SIMPLE_TOOL_DECLARATIONS,
  getToolsForIntent,
} from './tools';

function estTok(val: unknown): number {
  const s = typeof val === 'string' ? val : JSON.stringify(val);
  return Math.ceil(s.length / 4);
}

test('prompt and tool schema length budgets satisfy CSV targets', () => {
  assert.equal(GENERAL_GAME_MECHANICS_PROMPT, UNIFIED_PLANNER_SYSTEM_PROMPT);
  assert.equal(GEMMA4_COMPACT_SYSTEM_PROMPT, UNIFIED_PLANNER_SYSTEM_PROMPT);
  assert.ok(
    UNIFIED_PLANNER_SYSTEM_PROMPT.length <= 2400,
    `UNIFIED_PLANNER_SYSTEM_PROMPT length ${UNIFIED_PLANNER_SYSTEM_PROMPT.length} > 2400`
  );
  assert.ok(
    GEMMA_SIMPLE_SYSTEM_PROMPT.length <= 500,
    `GEMMA_SIMPLE_SYSTEM_PROMPT length ${GEMMA_SIMPLE_SYSTEM_PROMPT.length} > 500`
  );
  const fullToolChars = JSON.stringify(AI_TOOL_DECLARATIONS).length;
  assert.ok(
    fullToolChars <= 6800,
    `AI_TOOL_DECLARATIONS length ${fullToolChars} > 6800`
  );
  assert.ok(UNIFIED_PLANNER_SYSTEM_PROMPT.includes('aoPct'), 'must include AO% wage formula');
  assert.ok(UNIFIED_PLANNER_SYSTEM_PROMPT.includes('set_daily_queue'), 'must include daily queue guidance');
  assert.ok(UNIFIED_PLANNER_SYSTEM_PROMPT.includes('replace_queued_operations'), 'must include DM pivot guidance');
});

test('getToolsForIntent returns exact pruned tool subsets', () => {
  const simple = getToolsForIntent('simple_dm').map((t) => t.name).sort();
  assert.deepEqual(simple, ['accept_contract', 'decline_contract', 'send_dm']);

  const complex = getToolsForIntent('complex_dm').map((t) => t.name).sort();
  assert.deepEqual(
    complex,
    [
      'accept_contract',
      'cancel_production',
      'decline_contract',
      'market_sell',
      'replace_queued_operations',
      'send_contract',
      'send_dm',
      'set_daily_queue',
      'start_production',
      'update_long_term_plan',
    ].sort()
  );

  const pass2 = getToolsForIntent('pass2');
  assert.equal(pass2.some((t) => t.name === 'lookup_building_library'), false);
  assert.equal(pass2.length, AI_TOOL_DECLARATIONS.length - 1);

  const planNoEmpty = getToolsForIntent('plan_review', { hasEmptyPlots: false });
  assert.equal(planNoEmpty.some((t) => t.name === 'lookup_building_library'), false);

  const planWithEmpty = getToolsForIntent('plan_review', { hasEmptyPlots: true });
  assert.equal(planWithEmpty.some((t) => t.name === 'lookup_building_library'), true);
});

test('buildDmRouterQuestions exposes both simple_gemma_26b and complex_flash_lite criteria', () => {
  const qs = buildDmRouterQuestions();
  assert.equal(qs.length, 1);
  assert.equal(qs[0].id, 'dm_route');
  assert.equal(qs[0].type, 'choice');
  assert.ok(qs[0].criteria);
  assert.ok(typeof qs[0].criteria.simple_gemma_26b === 'string' && qs[0].criteria.simple_gemma_26b.length > 20);
  assert.ok(qs[0].criteria.complex_flash_lite.includes('mid-day plan pivots'));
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

test('unified tuple snapshot eliminates legend and drops >=35% size vs verbose snapshot', () => {
  const state = createInitialState();
  const companies = Object.values(state.aiCompanies ?? {});
  assert.ok(companies.length >= 1);

  for (const company of companies) {
    const verboseLen = JSON.stringify(buildCompactAiSnapshot(state, company)).length;
    const compactSnap = buildCompactAiSnapshotForGemma4(state, company);
    const compactLen = JSON.stringify(compactSnap).length;
    assert.equal('legend' in compactSnap, false, 'unified snapshot must omit per-request legend object');
    assert.ok(Array.isArray(compactSnap.inv), 'inv must be tuple array');
    assert.ok(Array.isArray(compactSnap.plots), 'plots must be tuple array');
    assert.ok(Array.isArray(compactSnap.fc), 'fc must be tuple array');
    assert.ok(Array.isArray(compactSnap.ctr), 'ctr must be tuple array');
    assert.ok(typeof compactSnap.ao === 'number', 'ao% must be present');
    assert.ok(compactSnap.phase && typeof compactSnap.phase === 'object', 'phase countdown must be present');
    assert.ok(
      compactLen <= verboseLen * 0.65,
      `Expected >=35% snapshot compression for ${company.name}, got ${compactLen}/${verboseLen} (${Math.round((1 - compactLen / verboseLen) * 100)}%)`
    );

    const simpleSnap = buildGemmaSimpleSnapshot(state, company);
    const simpleUser = `EV:DM\nDM:"Hey!"\nDATA:${JSON.stringify(simpleSnap)}`;
    const simpleTokens =
      estTok(GEMMA_SIMPLE_SYSTEM_PROMPT) +
      estTok(simpleUser) +
      estTok(GEMMA_SIMPLE_TOOL_DECLARATIONS);
    assert.ok(simpleTokens <= 2500, `Simple DM tokens ${simpleTokens} > 2500`);

    const compactTokens =
      estTok(GEMMA4_COMPACT_SYSTEM_PROMPT) +
      estTok(JSON.stringify(compactSnap)) +
      estTok(GEMMA_PLANNER_TOOL_DECLARATIONS);
    assert.ok(compactTokens <= 10000, `Compact planner tokens ${compactTokens} > 10000`);
  }
});

test('set_daily_queue schedules 12x2h blocks with free tentative slots and auto-advances in simulation', () => {
  const state = createInitialState();
  const company = Object.values(state.aiCompanies ?? {})[0];
  assert.ok(company);

  const plot = company.plots.find((p) => p.buildingType && (BUILDINGS[p.buildingType]?.recipes.length ?? 0) > 0);
  assert.ok(plot && plot.buildingType);
  const def = BUILDINGS[plot.buildingType];
  const recipe = def.recipes[0];
  const altRecipe = def.recipes[Math.min(1, def.recipes.length - 1)];

  plot.production = null;
  plot.productionQueue = [];
  plot.retail = null;
  plot.construction = null;
  company.cash = 500_000;

  const cashBefore = company.cash;
  const blocks = Array.from({ length: 12 }, () => ({ recipeId: recipe.id, quality: 0, hours: 2, buyMissingInputs: true }));
  const res = executeAiTool(state, company, 'set_daily_queue', {
    horizonHours: 24,
    schedules: [{ plotIndex: plot.index, mode: 'replace_all', blocks }],
  });

  const livePlot = () => company.plots[plot.index];
  assert.equal(res.ok, true, res.reason);
  const p0 = livePlot().production;
  assert.ok(p0, 'slot 0 should start immediately');
  assert.equal(p0.status, 'active');
  assert.equal(livePlot().productionQueue?.length, 11, '11 queued slots should remain for 12x2h total');

  // Slot 1 is committed, slots 2..11 are tentative ($0 upfront!)
  const qList = livePlot().productionQueue ?? [];
  assert.equal(qList[0].status, 'committed');
  assert.ok((qList[0].upfrontWagesPaid ?? 0) > 0);
  for (let i = 1; i < qList.length; i++) {
    assert.equal(qList[i].status, 'tentative', `slot ${i + 1} must be tentative`);
    assert.equal(qList[i].upfrontWagesPaid, 0, `tentative slot ${i + 1} must cost $0 upfront`);
  }
  assert.ok(company.cash < cashBefore, 'slots 0 and 1 should deduct upfront cash');

  // Advance simulation past slot 0 and slot 1 -> tentative slot 2 auto-promotes!
  tickAiCompaniesProgress(state, p0.hoursPerBatch + 0.05);
  const p1 = livePlot().production;
  assert.ok(p1, 'slot 1 should promote after slot 0');
  assert.equal(p1.status, 'active');
  assert.equal(livePlot().productionQueue?.length, 10);

  const cashBeforeTentative = company.cash;
  tickAiCompaniesProgress(state, p1.hoursPerBatch + 0.05);
  const p2 = livePlot().production;
  assert.ok(p2, 'tentative slot 2 should promote');
  assert.equal(p2.status, 'active');
  assert.ok(company.cash < cashBeforeTentative, 'promoting tentative slot should deduct its wages/inputs at boundary');
  assert.equal(livePlot().productionQueue?.length, 9);

  // Mid-day DM pivot replaces queued slots at fromQueueIndex=0 WITHOUT canceling running job!
  const runningSlotId = p2.slotId;
  const pivotRes = executeAiTool(state, company, 'replace_queued_operations', {
    plotIndex: plot.index,
    fromQueueIndex: 0,
    source: 'dm_override',
    newBlocks: [
      { recipeId: altRecipe.id, quality: 0, hours: 2, buyMissingInputs: true },
      { recipeId: altRecipe.id, quality: 0, hours: 2, buyMissingInputs: true },
    ],
  });
  assert.equal(pivotRes.ok, true, pivotRes.reason);
  assert.equal(livePlot().production?.slotId, runningSlotId, 'running batch must remain untouched');
  const pivotedQ = livePlot().productionQueue ?? [];
  assert.equal(pivotedQ.length, 2);
  assert.equal(pivotedQ[0].source, 'dm_override');
  assert.equal(pivotedQ[0].outputId, altRecipe.outputId);
});

