import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialState } from '../sim/engine';
import {
  DEFAULT_AI_BATCH_SIZE,
  runBatchedStrategicReview,
  sortToolCallsForSingleTurnPivot,
} from './controller';
import { computeCompanyItemFlows, deriveCompanyTags } from './roster200';
import {
  detectBatchB2BMatches,
  getCompanyStrategyProfile,
  parseBatchCandidateRoutes,
  simulateBatchRoutes,
  simulateCandidateRoute,
} from './routeSimulator';
import { buildBatchedPlanningSnapshot } from './snapshot';
import { SUBMIT_BATCH_ROUTES_TOOL_NAME } from './tools';
import type { AiCompanyState } from './types';

function makeBatchCompanies(s: ReturnType<typeof createInitialState>, count: number): AiCompanyState[] {
  const existing = Object.values(s.aiCompanies ?? {});
  assert.ok(existing.length > 0, 'Expected at least 1 initial AI company');
  const out: AiCompanyState[] = [];
  for (let i = 0; i < count; i++) {
    const base = existing[i % existing.length];
    const cloned = JSON.parse(JSON.stringify(base)) as AiCompanyState;
    cloned.id = i < existing.length ? base.id : `synth_co_${i}`;
    cloned.name = i < existing.length ? base.name : `Synth Corp ${i}`;
    cloned.enabled = true;
    if (!s.aiCompanies) s.aiCompanies = {};
    s.aiCompanies[cloned.id] = cloned;
    out.push(cloned);
  }
  return out;
}

test('1. DEFAULT_AI_BATCH_SIZE is 10 and buildBatchedPlanningSnapshot scales to larger batchSize (15)', () => {
  assert.equal(DEFAULT_AI_BATCH_SIZE, 10);
  const s = createInitialState();
  const list15 = makeBatchCompanies(s, 15);

  const snapDefault = buildBatchedPlanningSnapshot(s, list15);
  assert.equal(snapDefault.companies.length, 10);

  const snap15 = buildBatchedPlanningSnapshot(s, list15, 15);
  assert.equal(snap15.companies.length, 15);
  assert.equal(snap15.companies[14].id, 'synth_co_14');
});

test('2. parseBatchCandidateRoutes handles valid 3-route JSON, fenced JSON, and partial/malformed fallbacks with warnings', () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 3);
  const [c0, c1, c2] = batch;

  // Valid fenced JSON with all 3 companies
  const validPayload = {
    companies: [
      {
        companyId: c0.id,
        routes: [
          {
            id: 'A',
            label: 'Vertical Power',
            rationale: 'Self-supply power.',
            buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
            plannedActions: 'Run power plant',
            cashImpactEst: 0,
          },
          {
            id: 'B',
            label: 'Water + Power',
            rationale: 'Internal water feed.',
            buildings: [
              { plotIndex: 0, buildingType: 'reservoir', level: 1, targetItemId: 'water', stageRole: 'input', quality: 0, hours: 24 },
              { plotIndex: 1, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 },
            ],
            cashImpactEst: -500,
          },
          {
            id: 'C',
            label: 'Expand Power',
            rationale: 'Scale output.',
            buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 3, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 20 }],
            cashImpactEst: -1000,
          },
        ],
      },
      {
        companyId: c1.id,
        routes: [{ id: 'A', label: 'Only One', rationale: 'Partial', buildings: [{ buildingType: 'farm', level: 1, targetItemId: 'grain' }] }],
      },
      {
        companyId: 'outside_batch_id',
        routes: [{ id: 'A', label: 'Rogue', rationale: 'Ignore', buildings: [{ buildingType: 'farm', level: 1, targetItemId: 'grain' }] }],
      },
    ],
  };

  const parsed = parseBatchCandidateRoutes('```json\n' + JSON.stringify(validPayload) + '\n```', batch);
  assert.equal(parsed.byCompanyId.get(c0.id)?.length, 3);
  assert.equal(parsed.byCompanyId.get(c1.id)?.length, 1);
  assert.equal(parsed.byCompanyId.has('outside_batch_id'), false);
  assert.equal(parsed.byCompanyId.has(c2.id), false);
  assert.ok(parsed.warnings.some((w) => w.includes('outside_batch_id')));
  assert.ok(parsed.warnings.some((w) => w.includes('only 1/3')));
  assert.ok(parsed.warnings.some((w) => w.includes(c2.id)));

  // Malformed JSON fallback
  const bad = parseBatchCandidateRoutes('{not valid json', batch);
  assert.equal(bad.byCompanyId.size, 0);
  assert.ok(bad.warnings.length > 0);
});

test('3. simulateCandidateRoute reuses computeCompanyItemFlows and deriveCompanyTags identically', () => {
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);
  co.cash = 100_000;

  const sim = simulateCandidateRoute(s, co, {
    id: 'A',
    label: 'Farm + Mill',
    rationale: 'Balanced grain to flour chain',
    buildings: [
      { plotIndex: 0, buildingType: 'reservoir', level: 1, targetItemId: 'water', stageRole: 'input', quality: 0, hours: 24 },
      { plotIndex: 1, buildingType: 'farm', level: 2, targetItemId: 'grain', stageRole: 'mid', quality: 0, hours: 24 },
      { plotIndex: 2, buildingType: 'mill', level: 1, targetItemId: 'flour', stageRole: 'output', quality: 0, hours: 24 },
    ],
    cashImpactEst: -1000,
  });

  const expectedFlows = computeCompanyItemFlows(sim.buildings);
  const expectedTags = deriveCompanyTags(sim.buildings);

  assert.deepEqual(sim.itemFlows, expectedFlows);
  assert.deepEqual(sim.buyingTags, expectedTags.buyingTags);
  assert.deepEqual(sim.sellingTags, expectedTags.sellingTags);
  assert.equal(sim.estNetProfit24h, sim.estRevenue24h - sim.estInputCost24h);
  assert.ok(sim.balanceScore >= 0 && sim.balanceScore <= 100);
});

test('4. detectBatchB2BMatches identifies cross-company surplus -> deficit matches across a 10-company batch', () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 10);
  const parsed = new Map();

  // Company 0 produces surplus power
  parsed.set(batch[0].id, [
    {
      id: 'A',
      label: 'Power Exporter',
      rationale: 'Sell power',
      buildings: [{ buildingType: 'power_plant', level: 5, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
    },
  ]);
  // Company 1 consumes power heavily via water_reservoir
  parsed.set(batch[1].id, [
    {
      id: 'A',
      label: 'Water Pump',
      rationale: 'Needs power',
      buildings: [{ buildingType: 'reservoir', level: 4, targetItemId: 'water', stageRole: 'output', quality: 0, hours: 24 }],
    },
  ]);

  const res = simulateBatchRoutes(s, batch, parsed);
  assert.equal(res.simulations.length, 10);
  const match = res.b2bMatches.find(
    (m) => m.sellerId === batch[0].id && m.buyerId === batch[1].id && m.itemId === 'power'
  );
  assert.ok(match, 'Expected cross-company power B2B match between batch[0] and batch[1]');
  assert.ok(match!.dailyQty > 0);
  assert.equal(detectBatchB2BMatches(res.simulations).length, res.b2bMatches.length);
});

test('5. 2-pass runBatchedStrategicReview uses exactly 2 requests, computes Pass 2 vs Pass 1 deltas, scales batchSize, and keeps dryRun isolated', async () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 15);
  const origCash0 = batch[0].cash;

  let callCount = 0;
  let capturedPass2Prompt = '';
  const stubCaller = async (params: { input: string | Record<string, unknown>[]; tools?: Record<string, unknown>[] }) => {
    callCount += 1;
    if (callCount === 1) {
      assert.equal(params.tools, undefined, 'Pass 1 must NOT pass mutating tools');
      const companies = batch.map((co, i) => ({
        companyId: co.id,
        routes: [
          {
            id: 'A',
            label: 'Base',
            rationale: 'Single plant',
            buildings:
              i === 0
                ? [{ plotIndex: 0, buildingType: 'reservoir', level: 2, targetItemId: 'water', stageRole: 'output', quality: 0, hours: 18 }]
                : [{ plotIndex: 0, buildingType: 'power_plant', level: 3, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
            cashImpactEst: 0,
          },
          { id: 'B', label: 'Alt B', rationale: 'Buy input', buildings: [{ plotIndex: 0, buildingType: 'farm', level: 1, targetItemId: 'grain', hours: 20 }] },
          { id: 'C', label: 'Alt C', rationale: 'Expand', buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 1, targetItemId: 'power', hours: 24 }] },
        ],
      }));
      return {
        ok: true,
        modelUsed: 'gemini-3.5-flash-lite' as const,
        text: JSON.stringify({ companies }),
        thoughts: 'Pass 1 reasoning',
        toolCalls: [],
      };
    }

    capturedPass2Prompt = typeof params.input === 'string' ? params.input : JSON.stringify(params.input);
    assert.ok(Array.isArray(params.tools) && params.tools.length > 0, 'Pass 2 MUST pass commit tools');
    // Improve company 0 by adding its own power_plant (eliminates power deficit & idle hours)
    const companies = batch.map((co, i) => ({
      companyId: co.id,
      routes: [
        {
          id: 'A2',
          label: 'Self-Powered Water',
          rationale: 'Fixes power deficit',
          buildings:
            i === 0
              ? [
                  { plotIndex: 0, buildingType: 'power_plant', level: 1, targetItemId: 'power', stageRole: 'input', quality: 0, hours: 24 },
                  { plotIndex: 1, buildingType: 'reservoir', level: 2, targetItemId: 'water', stageRole: 'output', quality: 0, hours: 24 },
                ]
              : [{ plotIndex: 0, buildingType: 'power_plant', level: 4, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
          plannedActions: 'Run full 24h',
          cashImpactEst: 0,
        },
        { id: 'B2', label: 'Alt B2', rationale: 'Buy inputs', buildings: [{ plotIndex: 0, buildingType: 'farm', level: 1, targetItemId: 'grain', hours: 24 }] },
        { id: 'C2', label: 'Alt C2', rationale: 'Scale', buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', hours: 24 }] },
      ],
    }));

    return {
      ok: true,
      modelUsed: 'gemini-3.5-flash-lite' as const,
      text: JSON.stringify({ companies }),
      thoughts: 'Pass 2 reasoning',
      toolCalls: [
        {
          name: 'update_long_term_plan',
          arguments: {
            companyId: batch[0].id,
            currentGoal: 'Self-powered water line',
            horizonHours: 24,
            phase: 'optimization',
            planSteps: ['Keep power & water balanced'],
          },
        },
      ],
    };
  };

  let apiCounter = 0;
  const trace = await runBatchedStrategicReview(s, batch, {
    batchSize: 15,
    dryRun: true,
    plannerCaller: stubCaller,
    onApiCall: () => {
      apiCounter += 1;
    },
  });

  assert.equal(callCount, 2);
  assert.equal(apiCounter, 2);
  assert.equal(trace.passes.length, 2);
  assert.equal(trace.rpdUsed, 2);
  assert.equal(trace.companyIds.length, 15);
  assert.equal(trace.savedRpdVsSingle, 13);
  assert.ok(capturedPass2Prompt.includes('pass1Simulations'));
  assert.ok(capturedPass2Prompt.includes('b2bMatches'));

  const p2Sims = trace.passes[1].routeSimulations;
  assert.ok(p2Sims && p2Sims.length === 15);
  const co0Delta = p2Sims![0].deltaVsPass1Best;
  assert.ok(co0Delta, 'Expected Pass 2 deltaVsPass1Best on company 0');
  assert.ok(co0Delta!.deficitsDelta <= 0, `Expected deficitsDelta <= 0, got ${co0Delta!.deficitsDelta}`);
  assert.equal(trace.passes[1].toolCalls?.length, 1);
  assert.equal(trace.passes[1].toolCalls?.[0].ok, true);
  // Dry-run must not mutate original state cash
  assert.equal(s.aiCompanies![batch[0].id].cash, origCash0);
});

test('6. parseBatchCandidateRoutes repairs trailing commas/unquoted keys/comments, salvages truncated JSON, and captures per-company thoughts', () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 3);
  const [c0, c1, c2] = batch;

  // Trailing comma + JS comment + unquoted key
  const messyJson = `{
    companies: [
      {
        companyId: "${c0.id}",
        thought: "Focus on self-supplying power before scaling water.",
        // three routes
        routes: [
          { id: "A", label: "Self", rationale: "Balanced", buildings: [{ buildingType: "power_plant", level: 1, targetItemId: "power" }], },
          { id: "B", label: "Buy", rationale: "Fast", buildings: [{ buildingType: "reservoir", level: 1, targetItemId: "water" }] },
          { id: "C", label: "Grow", rationale: "Expand", buildings: [{ buildingType: "power_plant", level: 2, targetItemId: "power" }] },
        ],
      },
      {
        companyId: "${c1.id}",
        thought: "Buy grain cheaply on Exchange.",
        routes: [
          { id: "A", label: "R1", rationale: "Ok", buildings: [{ buildingType: "farm", level: 1, targetItemId: "grain" }] },
          { id: "B", label: "R2", rationale: "Ok", buildings: [{ buildingType: "mill", level: 1, targetItemId: "flour" }] },
          { id: "C", label: "R3", rationale: "Ok", buildings: [{ buildingType: "farm", level: 2, targetItemId: "grain" }] },
        ]
      },
    ],
  }`;

  const repaired = parseBatchCandidateRoutes(messyJson, batch);
  assert.equal(repaired.byCompanyId.get(c0.id)?.length, 3);
  assert.equal(repaired.byCompanyId.get(c1.id)?.length, 3);
  assert.equal(repaired.thoughtsByCompanyId.get(c0.id), 'Focus on self-supplying power before scaling water.');
  assert.equal(repaired.thoughtsByCompanyId.get(c1.id), 'Buy grain cheaply on Exchange.');

  // Truncated mid-company JSON (c0 complete, c1 cut off mid-object)
  const truncated = `{"companies":[
    {"companyId":"${c0.id}","thought":"Keep power full","routes":[
      {"id":"A","label":"A","rationale":"r","buildings":[{"buildingType":"power_plant","level":1,"targetItemId":"power"}]},
      {"id":"B","label":"B","rationale":"r","buildings":[{"buildingType":"farm","level":1,"targetItemId":"grain"}]},
      {"id":"C","label":"C","rationale":"r","buildings":[{"buildingType":"reservoir","level":1,"targetItemId":"water"}]}
    ]},
    {"companyId":"${c1.id}","thought":"Cut off mid-str`;

  const salvaged = parseBatchCandidateRoutes(truncated, batch);
  assert.equal(salvaged.byCompanyId.get(c0.id)?.length, 3);
  assert.equal(salvaged.thoughtsByCompanyId.get(c0.id), 'Keep power full');
  assert.equal(salvaged.byCompanyId.has(c2.id), false);
  assert.ok(salvaged.warnings.length > 0);
});

test('7. Compact tuple JSON, Pass 2 patch resolution, and differentiated profit-vs-independence strategies', () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 2);
  const [profitCo, selfCo] = batch;
  profitCo.id = 'ironclad';
  profitCo.name = 'Ironclad';
  profitCo.personality = 'Aggressive industrial expansionist; profit focused.';
  selfCo.id = 'vanguard_auto';
  selfCo.name = 'Vanguard Auto';
  selfCo.personality = 'Vertically integrated automaker; protects supply chains.';
  s.aiCompanies![profitCo.id] = profitCo;
  s.aiCompanies![selfCo.id] = selfCo;

  const profitStrat = getCompanyStrategyProfile(profitCo);
  const selfStrat = getCompanyStrategyProfile(selfCo);
  assert.ok(profitStrat.profitWeight > selfStrat.profitWeight);
  assert.ok(selfStrat.independenceWeight > profitStrat.independenceWeight);

  // Ultra-compact minified tuple JSON covering both companies
  const compactJson = JSON.stringify({
    c: [
      {
        id: 'IRONCLAD', // verify case-insensitive match
        th: 'Specialize in higher-margin output and buy power cheaply.',
        r: [
          ['A', 'Buy Input High Profit', 'Max $/d', [[0, 'reservoir', 3, 'water', 'o', 0, 24]], 'Run water', 0],
          ['B', 'Self Powered', 'Integrated', [[0, 'power_plant', 1, 'power', 'i', 0, 24], [1, 'reservoir', 1, 'water', 'o', 0, 24]], 'Self power', 0],
          ['C', 'Mid', 'Balanced', [[0, 'reservoir', 2, 'water', 'o', 0, 24]], 'Scale', 0],
        ],
      },
      {
        id: 'vanguard_auto',
        th: 'Prioritize vertical integration and in-house inputs.',
        r: [
          ['A', 'Buy Input High Profit', 'Max $/d', [[0, 'reservoir', 3, 'water', 'o', 0, 24]], 'Run water', 0],
          ['B', 'Self Powered', 'Integrated', [[0, 'power_plant', 1, 'power', 'i', 0, 24], [1, 'reservoir', 1, 'water', 'o', 0, 24]], 'Self power', 0],
          ['C', 'Mid', 'Balanced', [[0, 'reservoir', 2, 'water', 'o', 0, 24]], 'Scale', 0],
        ],
      },
    ],
  });

  const parsed1 = parseBatchCandidateRoutes(compactJson, batch, ['A', 'B', 'C']);
  assert.equal(parsed1.byCompanyId.get(profitCo.id)?.length, 3);
  assert.equal(parsed1.byCompanyId.get(selfCo.id)?.length, 3);
  assert.equal(parsed1.thoughtsByCompanyId.get(profitCo.id), 'Specialize in higher-margin output and buy power cheaply.');

  const sim1 = simulateBatchRoutes(s, batch, parsed1.byCompanyId, {
    thoughtsByCompanyId: parsed1.thoughtsByCompanyId,
  });
  const profitSim = sim1.simulations.find((x) => x.companyId === profitCo.id)!;
  const selfSim = sim1.simulations.find((x) => x.companyId === selfCo.id)!;
  assert.equal(profitSim.planSource, 'ai');
  assert.equal(selfSim.planSource, 'ai');

  // Verify self-sufficiency % is higher on Route B (self-powered) than Route A (buy-input)
  const routeA = profitSim.routes.find((r) => r.id === 'A')!;
  const routeB = profitSim.routes.find((r) => r.id === 'B')!;
  assert.ok((routeB.selfSufficiencyPct ?? 0) > (routeA.selfSufficiencyPct ?? 0));

  // Verify Pass 2 delta patch ("from": "A", "changes": [...]) resolves cleanly without re-sending all plots
  const p1RoutesMap = new Map(sim1.simulations.map((x) => [x.companyId, x.routes]));
  const p1BestMap = new Map(sim1.simulations.map((x) => [x.companyId, x.routes.find((r) => r.isBest)!]));
  const patchJson = JSON.stringify({
    c: [
      {
        id: 'ironclad',
        th: 'Patched Route A upward.',
        r: [
          { id: 'A2', from: 'A', lbl: 'Upgraded Water', rat: 'More profit', changes: [[0, 'reservoir', 4, 'water', 'o', 0, 24]] },
          { id: 'B2', from: 'B', lbl: 'Keep B', rat: 'Alt', changes: [] },
          { id: 'C2', from: 'C', lbl: 'Keep C', rat: 'Alt', changes: [] },
        ],
      },
    ],
  });
  const parsed2 = parseBatchCandidateRoutes(patchJson, [profitCo], ['A2', 'B2', 'C2']);
  const sim2 = simulateBatchRoutes(s, [profitCo], parsed2.byCompanyId, {
    pass1BestByCompanyId: p1BestMap,
    pass1RoutesByCompanyId: p1RoutesMap,
    thoughtsByCompanyId: parsed2.thoughtsByCompanyId,
  });
  const a2 = sim2.simulations[0].routes.find((r) => r.id === 'A2')!;
  assert.equal(a2.buildings.length, 1);
  assert.equal(a2.buildings[0].level, 4);
  assert.ok(sim2.simulations[0].deltaVsPass1Best);
});

test('8. 8-element tuple with robots flag shifts targetItemId, strips pipe placeholder, and resets >12 quality to Q0', () => {
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);

  const payload = JSON.stringify({
    c: [
      {
        id: co.id,
        th: 'Copied robots flag into tuple.',
        r: [
          ['A', 'Apples', 'Grow apples', [[0, 'farm', 5, 1, 'apples', 'i|m|o|r|d', 404, 24]], 'Run', 0],
          ['B', 'Grain', 'Invalid item warns', [[0, 'farm', 2, 'nonexistent_item', 'o', 0, 24]], 'Run', 0],
          ['C', 'Water', 'Standard tuple', [[0, 'reservoir', 2, 'water', 'i', 1, 20]], 'Run', 0],
        ],
      },
    ],
  });

  const parsed = parseBatchCandidateRoutes(payload, [co], ['A', 'B', 'C']);
  const routeA = parsed.byCompanyId.get(co.id)?.find((r) => r.id === 'A')!;
  assert.equal(routeA.buildings[0].targetItemId, 'apples');
  assert.equal(routeA.buildings[0].quality, 0, '404 dailyOutput must reset to Q0, NOT clamp to Q12');
  assert.equal(routeA.buildings[0].stageRole, undefined, 'Literal pipe placeholder must normalize to undefined');
  assert.equal(routeA.buildings[0].hours, 24);
  assert.ok(parsed.warnings.some((w) => w.includes('404') && w.includes('reset to Q0')));

  const sim = simulateBatchRoutes(s, [co], parsed.byCompanyId, {
    thoughtsByCompanyId: parsed.thoughtsByCompanyId,
  });
  const simA = sim.simulations[0].routes.find((r) => r.id === 'A')!;
  assert.equal(simA.buildings[0].targetItemId, 'apples');
  assert.equal(simA.buildings[0].quality, 0);
  assert.equal(simA.buildings[0].stageRole, 'output');
  // Route B had nonexistent_item -> warning must be emitted rather than silently substituting
  assert.ok(sim.warnings.some((w) => w.includes('nonexistent_item') && w.includes(co.id) && w.includes('farm')));
});

test('9. Half-quoted key repair (,r":[ -> ,"r":[ and ,"r:[ -> ,"r":[) recovers solstice', () => {
  const s = createInitialState();
  const [solstice] = makeBatchCompanies(s, 1);
  solstice.id = 'solstice';
  solstice.name = 'Solstice';
  s.aiCompanies![solstice.id] = solstice;

  const malformed = `{"c":[{"id":"solstice","th":"Keep fresh supply",r":[["A","Grocery","Sell apples",[[0,"grocery_store",2,"apples","r",0,24]],"Sell",0],["B","Farm","Grow grain",[[0,"farm",2,"grain","o",0,24]],"Grow",0],["C","Mill","Mill flour",[[0,"mill",1,"flour","o",0,24]],"Mill",0]]}]}`;
  const parsed = parseBatchCandidateRoutes(malformed, [solstice], ['A', 'B', 'C']);
  assert.equal(parsed.byCompanyId.get('solstice')?.length, 3);
  assert.equal(parsed.thoughtsByCompanyId.get('solstice'), 'Keep fresh supply');

  const missingClose = `{"c":[{"id":"solstice","th":"Missing close quote","r:[["A","Farm","Grow",[[0,"farm",1,"grain","o",0,24]],"Grow",0],["B","Farm","Grow2",[[0,"farm",2,"grain","o",0,24]],"Grow",0],["C","Water","Pump",[[0,"reservoir",1,"water","i",0,24]],"Pump",0]]}]}`;
  const parsed2 = parseBatchCandidateRoutes(missingClose, [solstice], ['A', 'B', 'C']);
  assert.equal(parsed2.byCompanyId.get('solstice')?.length, 3);
});

test('10. Retail-only losing route does NOT get independenceScore 100 or beat a profitable manufacturing route', () => {
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);
  co.id = 'vanguard_auto';
  co.name = 'Vanguard Auto';
  co.cash = 500_000;
  s.aiCompanies![co.id] = co;

  const parsed = new Map();
  parsed.set(co.id, [
    {
      id: 'A',
      label: 'Losing Car Dealership',
      rationale: 'Retail only',
      buildings: [
        { plotIndex: 0, buildingType: 'car_dealership', level: 1, targetItemId: 'economy_e_car', stageRole: 'retail', quality: 0, hours: 24 },
      ],
    },
    {
      id: 'B',
      label: 'Profitable EV Manufacturing',
      rationale: 'Produce high-margin cars',
      buildings: [
        { plotIndex: 0, buildingType: 'car_factory', level: 3, targetItemId: 'economy_e_car', stageRole: 'output', quality: 0, hours: 24 },
      ],
    },
  ]);

  const res = simulateBatchRoutes(s, [co], parsed);
  const sim = res.simulations[0];
  const dealership = sim.routes.find((r) => r.id === 'A')!;
  const factory = sim.routes.find((r) => r.id === 'B')!;
  assert.ok((dealership.selfSufficiencyPct ?? 100) < 100, `Expected retail-only selfSufficiencyPct < 100, got ${dealership.selfSufficiencyPct}`);
  assert.ok((dealership.independenceScore ?? 100) < 100, `Expected retail-only independenceScore < 100, got ${dealership.independenceScore}`);
  if (dealership.estNetProfit24h < 0 && factory.estNetProfit24h > dealership.estNetProfit24h) {
    assert.equal(sim.bestRouteId, 'B', `Profitable route B should beat losing retail-only route A (A score=${dealership.balanceScore}, B score=${factory.balanceScore})`);
  }
});

test('11. Pass 2 submit_batch_routes tool call + empty raw text achieves 10/10 AI planned and simulates pre-mutation', async () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 10);
  // Ensure every company has a baseline plot
  for (const co of batch) {
    co.cash = 200_000;
  }
  const origCash0 = batch[0].cash;

  let callCount = 0;
  const trace = await runBatchedStrategicReview(s, batch, {
    batchSize: 10,
    dryRun: true,
    plannerCaller: async (params) => {
      callCount++;
      if (callCount === 1) {
        const c = batch.map((co) => ({
          id: co.id,
          th: 'Pass 1 full campus',
          r: [
            ['A', 'Profit', 'Sell output', [[0, 'power_plant', 2, 'power', 'o', 0, 24]], 'Run', 0],
            ['B', 'Balanced', 'Mixed line', [[0, 'reservoir', 1, 'water', 'i', 0, 24], [1, 'power_plant', 1, 'power', 'o', 0, 24]], 'Run', 0],
            ['C', 'Scale', 'Higher level', [[0, 'power_plant', 3, 'power', 'o', 0, 24]], 'Run', 0],
          ],
        }));
        return {
          ok: true,
          modelUsed: 'gemini-3.5-flash-lite' as const,
          text: JSON.stringify({ c }),
          thoughts: 'Pass 1 thoughts',
          toolCalls: [],
        };
      }

      // Pass 2: verify submit_batch_routes is declared and return empty text + structured tool call + operational tool call
      const toolNames = (params.tools ?? []).map((t) => String((t as { name?: string }).name));
      assert.ok(toolNames.includes(SUBMIT_BATCH_ROUTES_TOOL_NAME), 'Pass 2 tools must include submit_batch_routes');

      const submittedCompanies = batch.map((co) => ({
        id: co.id,
        thought: `Improved ${co.name} via submit_batch_routes`,
        routes: [
          {
            id: 'A2',
            from: 'A',
            label: 'Boosted Power',
            rationale: 'Higher profit',
            changes: [{ plotIndex: 0, buildingType: 'power_plant', level: 3, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
            cashImpactEst: -1000,
          },
          { id: 'B2', from: 'B', label: 'Keep B', rationale: 'Balanced', changes: [] },
          { id: 'C2', from: 'C', label: 'Keep C', rationale: 'Scale', changes: [] },
        ],
      }));

      return {
        ok: true,
        modelUsed: 'gemini-3.5-flash-lite' as const,
        text: '', // Simulates Gemini emitting tool calls with empty text!
        thoughts: 'Pass 2 structured submit',
        toolCalls: [
          {
            name: SUBMIT_BATCH_ROUTES_TOOL_NAME,
            arguments: { companies: submittedCompanies },
          },
          {
            name: 'update_long_term_plan',
            arguments: {
              companyId: batch[0].id,
              currentGoal: 'Execute A2 boosted power',
              horizonHours: 24,
              phase: 'optimization',
              planSteps: ['Keep power maxed'],
            },
          },
        ],
      };
    },
  });

  assert.equal(trace.rpdUsed, 2);
  const p2 = trace.passes[1];
  assert.ok(p2.rawOutput.includes(batch[0].id), 'Pass 2 rawOutput should capture submitted JSON');
  const p2Sims = p2.routeSimulations ?? [];
  assert.equal(p2Sims.length, 10);
  const aiPlannedCount = p2Sims.filter((sim) => sim.planSource === 'ai').length;
  assert.equal(aiPlannedCount, 10, `Expected 10/10 AI-planned companies in Pass 2, got ${aiPlannedCount}`);
  assert.equal(p2Sims[0].companyThought, `Improved ${batch[0].name} via submit_batch_routes`);
  // Dry-run state remains isolated
  assert.equal(s.aiCompanies![batch[0].id].cash, origCash0);
  // Check shared.mkt is populated in batch snapshot even on fresh/dry-run states
  const parsedShared = JSON.parse(trace.passes[0].promptSections.sharedJson) as { mkt?: unknown[] };
  assert.ok(Array.isArray(parsedShared.mkt) && parsedShared.mkt.length > 0, 'Expected shared.mkt to be populated');
});

test('12. Pass 2 type alias clones exact Pass 1 route, warns on bare/identical stubs, strips amenity targetItemId, and preserves plannedUpgrades', () => {
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);
  co.cash = 300_000;

  // Pass 1 has 3 distinct routes including a temple with dummy targetItemId: "power"
  const p1Raw = JSON.stringify({
    c: [
      {
        id: co.id,
        th: 'Initial campus',
        r: [
          ['A', 'Power 1', 'Sell power', [[0, 'power_plant', 1, 'power', 'o', 0, 24], [1, 'temple', 2, 'power', 'o', 0, 24]], 'Run', 0],
          ['B', 'Water 2', 'Pump water', [[0, 'reservoir', 2, 'water', 'o', 0, 24]], 'Run', 0],
          ['C', 'Farm 3', 'Grow grain', [[0, 'farm', 3, 'grain', 'o', 0, 24]], 'Run', 0],
        ],
      },
    ],
  });
  const p1Parsed = parseBatchCandidateRoutes(p1Raw, [co], ['A', 'B', 'C']);
  const p1Sim = simulateBatchRoutes(s, [co], p1Parsed.byCompanyId);
  const p1Routes = p1Sim.simulations[0].routes;
  const p1Best = p1Routes.find((r) => r.isBest)!;

  // Amenity building must NOT keep dummy "power" targetItemId
  const p1Temple = p1Routes.find((r) => r.id === 'A')!.buildings.find((b) => b.buildingType === 'temple');
  assert.ok(p1Temple, 'Expected temple in route A');
  assert.equal(p1Temple!.targetItemId, undefined, 'temple must not have dummy targetItemId "power"');
  assert.equal(p1Temple!.dailyOutput, 0);

  // Case A: Pass 2 uses `type: "A"/"B"/"C"` with NO changes -> clones each specific route (NOT always isBest) AND warns on bare stubs
  const bareTypePayload = JSON.stringify({
    companies: [
      {
        id: co.id,
        thought: 'Reused type field without changes',
        routes: [
          { id: 'A2', type: 'A', label: 'A copy', rationale: 'Clone A' },
          { id: 'B2', type: 'B', label: 'B copy', rationale: 'Clone B' },
          { id: 'C2', type: 'C', label: 'C copy', rationale: 'Clone C' },
        ],
      },
    ],
  });
  const bareParsed = parseBatchCandidateRoutes(bareTypePayload, [co], ['A2', 'B2', 'C2']);
  const bareSim = simulateBatchRoutes(s, [co], bareParsed.byCompanyId, {
    pass1BestByCompanyId: new Map([[co.id, p1Best]]),
    pass1RoutesByCompanyId: new Map([[co.id, p1Routes]]),
  });
  assert.equal(bareSim.simulations[0].routes.find((r) => r.id === 'A2')!.buildings[0].buildingType, 'power_plant');
  assert.equal(bareSim.simulations[0].routes.find((r) => r.id === 'B2')!.buildings[0].buildingType, 'reservoir');
  assert.equal(bareSim.simulations[0].routes.find((r) => r.id === 'C2')!.buildings[0].buildingType, 'farm');
  assert.ok(
    bareSim.warnings.some((w) => w.includes('bare route stubs')),
    'Expected bare route stubs warning when all 3 Pass 2 routes omit buildings and changes'
  );

  // Case B: Pass 2 uses `from` + concrete `changes` + `plannedUpgrades` -> 3 distinct routes
  // Unlock grain Q1 explicitly so quality clamping lets an unlocked R&D quality push simulate at Q1.
  co.qualityUnlocks = { ...(co.qualityUnlocks ?? {}), grain: 1 };
  const distinctPayload = JSON.stringify({
    companies: [
      {
        id: co.id,
        thought: 'Distinct growth options',
        routes: [
          {
            id: 'A2',
            from: 'A',
            label: 'Boost Power',
            rationale: 'Max immediate profit',
            changes: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
          },
          {
            id: 'B2',
            from: 'B',
            label: 'Upgrade Water',
            rationale: 'Balanced expansion',
            changes: [{ plotIndex: 0, buildingType: 'reservoir', level: 3, targetItemId: 'water', stageRole: 'output', quality: 0, hours: 24 }],
            plannedUpgrades: ['remove_robots plot 0', 'upgrade_building plot 0 L2->L3'],
          },
          {
            id: 'C2',
            from: 'C',
            label: 'R&D Grain Q1',
            rationale: 'Long-term quality push',
            changes: [{ plotIndex: 0, buildingType: 'farm', level: 3, targetItemId: 'grain', stageRole: 'output', quality: 1, hours: 24 }],
            plannedUpgrades: ['apply_research plant_research'],
          },
        ],
      },
    ],
  });
  const distinctParsed = parseBatchCandidateRoutes(distinctPayload, [co], ['A2', 'B2', 'C2']);
  const distinctSim = simulateBatchRoutes(s, [co], distinctParsed.byCompanyId, {
    pass1BestByCompanyId: new Map([[co.id, p1Best]]),
    pass1RoutesByCompanyId: new Map([[co.id, p1Routes]]),
  });
  const [a2, b2, c2] = distinctSim.simulations[0].routes;
  assert.equal(a2.buildings[0].level, 2);
  assert.equal(b2.buildings[0].level, 3);
  assert.deepEqual(b2.plannedUpgrades, ['remove_robots plot 0', 'upgrade_building plot 0 L2->L3']);
  assert.equal(c2.buildings[0].quality, 1);
  assert.ok(!distinctSim.warnings.some((w) => w.includes('identical building assignments')));

  // Case C: 3 identical Pass 2 routes cloning Pass 1 BEST must NOT produce an artificial negative balanceScoreDelta
  const identicalPayload = JSON.stringify({
    companies: [
      {
        id: co.id,
        thought: 'Identical clone check',
        routes: [
          { id: 'A2', from: p1Best.id, label: 'Clone 1', rationale: 'Same' },
          { id: 'B2', from: p1Best.id, label: 'Clone 2', rationale: 'Same' },
          { id: 'C2', from: p1Best.id, label: 'Clone 3', rationale: 'Same' },
        ],
      },
    ],
  });
  const idParsed = parseBatchCandidateRoutes(identicalPayload, [co], ['A2', 'B2', 'C2']);
  const idSim = simulateBatchRoutes(s, [co], idParsed.byCompanyId, {
    pass1BestByCompanyId: new Map([[co.id, p1Best]]),
    pass1RoutesByCompanyId: new Map([[co.id, p1Routes]]),
  });
  assert.equal(
    idSim.simulations[0].deltaVsPass1Best?.balanceScoreDelta,
    0,
    'Identical Pass 2 routes (spread === 0) must have balanceScoreDelta === 0 vs Pass 1 BEST'
  );
  assert.ok(
    idSim.warnings.some((w) => w.includes('identical building assignments')),
    'Expected warning when all 3 Pass 2 routes resolve to identical layouts'
  );
});

test('13. sortToolCallsForSingleTurnPivot enforces exact capex/robots/R&D/production dependency order', () => {
  const input = [
    { name: 'update_long_term_plan' },
    { name: 'set_daily_queue' },
    { name: 'start_production' },
    { name: 'send_contract' },
    { name: 'install_robots' },
    { name: 'apply_research' },
    { name: 'market_buy' },
    { name: 'construct_building' },
    { name: 'upgrade_building' },
    { name: 'remove_robots' },
  ];
  const sorted = sortToolCallsForSingleTurnPivot(input).map((c) => c.name);
  assert.equal(sorted.indexOf('remove_robots'), 0);
  assert.ok(sorted.indexOf('upgrade_building') > sorted.indexOf('remove_robots'));
  assert.ok(sorted.indexOf('construct_building') > sorted.indexOf('remove_robots'));
  assert.ok(sorted.indexOf('market_buy') > sorted.indexOf('upgrade_building'));
  assert.ok(sorted.indexOf('market_buy') > sorted.indexOf('construct_building'));
  assert.ok(sorted.indexOf('apply_research') > sorted.indexOf('market_buy'));
  assert.ok(sorted.indexOf('install_robots') > sorted.indexOf('apply_research'));
  assert.ok(sorted.indexOf('send_contract') > sorted.indexOf('install_robots'));
  assert.ok(sorted.indexOf('start_production') > sorted.indexOf('send_contract'));
  assert.ok(sorted.indexOf('set_daily_queue') > sorted.indexOf('send_contract'));
  assert.equal(sorted[sorted.length - 1], 'update_long_term_plan');
});

test('14. runBatchedStrategicReview defaults thinkingLevel to high and warns when Pass 2 emits 0 operational tool calls', async () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 2);
  const thinkingLevelsSeen: string[] = [];
  let callCount = 0;

  const trace = await runBatchedStrategicReview(s, batch, {
    batchSize: 2,
    dryRun: true,
    plannerCaller: async (params) => {
      callCount++;
      thinkingLevelsSeen.push(String(params.thinking_level));
      if (callCount === 1) {
        return {
          ok: true,
          modelUsed: 'gemini-3.5-flash-lite' as const,
          text: JSON.stringify({
            c: batch.map((co) => ({
              id: co.id,
              th: 'Pass 1',
              r: [
                ['A', 'Power', 'Sell power', [[0, 'power_plant', 1, 'power', 'o', 0, 24]], 'Run', 0],
                ['B', 'Water', 'Sell water', [[0, 'reservoir', 1, 'water', 'o', 0, 24]], 'Run', 0],
                ['C', 'Farm', 'Sell grain', [[0, 'farm', 1, 'grain', 'o', 0, 24]], 'Run', 0],
              ],
            })),
          }),
          toolCalls: [],
        };
      }
      return {
        ok: true,
        modelUsed: 'gemini-3.5-flash-lite' as const,
        text: '',
        toolCalls: [
          {
            name: SUBMIT_BATCH_ROUTES_TOOL_NAME,
            arguments: {
              companies: batch.map((co) => ({
                id: co.id,
                thought: 'No operational calls emitted',
                routes: [
                  {
                    id: 'A2',
                    from: 'A',
                    label: 'Power 2',
                    rationale: 'Upgrade',
                    changes: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
                  },
                  { id: 'B2', from: 'B', label: 'Water 1', rationale: 'Alt' },
                  { id: 'C2', from: 'C', label: 'Farm 1', rationale: 'Alt' },
                ],
              })),
            },
          },
        ],
      };
    },
  });

  assert.deepEqual(thinkingLevelsSeen, ['high', 'high']);
  assert.ok(
    (trace.passes[1].parseWarnings ?? []).some((w) => w.includes('0 operational tool calls')),
    'Expected warning when submit_batch_routes ran with 0 operational tool calls'
  );
  // Deterministic fallback commits update_long_term_plan for each AI-planned company
  const fallbackTraces = (trace.passes[1].toolCalls ?? []).filter(
    (tc) => tc.name === 'update_long_term_plan' && tc.resultSummary.includes('[Deterministic Fallback]')
  );
  assert.equal(fallbackTraces.length, 2, 'Expected deterministic fallback commit for both AI-planned companies');
  assert.ok(fallbackTraces.every((tc) => tc.ok));
});

test('15. parseBatchCandidateRoutes accepts companyId, company_id, id, company, nested wrapper, object-map, and logs keys when missing', async () => {
  const s = createInitialState();
  const batch = makeBatchCompanies(s, 5);
  const [c0, c1, c2, c3, c4] = batch;
  c0.id = 'verdant';
  c0.name = 'Verdant Foods';
  s.aiCompanies![c0.id] = c0;

  const mkRoutes = (lvl: number) => [
    { id: 'A2', label: 'A', rationale: 'r', buildings: [{ buildingType: 'farm', level: lvl, targetItemId: 'grain' }] },
    { id: 'B2', label: 'B', rationale: 'r', buildings: [{ buildingType: 'reservoir', level: lvl, targetItemId: 'water' }] },
    { id: 'C2', label: 'C', rationale: 'r', buildings: [{ buildingType: 'power_plant', level: lvl, targetItemId: 'power' }] },
  ];

  // Array covering companyId, company_id, id, company (string), nested company object, and 1 broken entry without identifier
  const mixedPayload = JSON.stringify({
    companies: [
      { companyId: c0.id, thought: 'via companyId', routes: mkRoutes(1) },
      { company_id: c1.id, thought: 'via company_id', routes: mkRoutes(2) },
      { id: c2.id, thought: 'via id', routes: mkRoutes(3) },
      { company: c3.id, thought: 'via company string', routes: mkRoutes(4) },
      { company: { companyId: c4.id, thought: 'via nested company', routes: mkRoutes(5) } },
      { foo: 'bar', routes: mkRoutes(1) },
    ],
  });
  const parsedMixed = parseBatchCandidateRoutes(mixedPayload, batch, ['A2', 'B2', 'C2']);
  for (const co of batch) {
    assert.equal(parsedMixed.byCompanyId.get(co.id)?.length, 3, `Expected 3 routes for ${co.id}`);
  }
  assert.ok(
    parsedMixed.warnings.some((w) => w.includes('missing companyId') && w.includes('foo')),
    `Expected missing companyId warning to list keys (foo), got: ${JSON.stringify(parsedMixed.warnings)}`
  );

  // Direct object-map shape: { verdant: { routes: [...] }, ... }
  const objMapPayload = JSON.stringify({
    verdant: { thought: 'map shape', routes: mkRoutes(2) },
    [c1.id]: { thought: 'map shape 2', routes: mkRoutes(3) },
  });
  const parsedMap = parseBatchCandidateRoutes(objMapPayload, batch, ['A2', 'B2', 'C2']);
  assert.equal(parsedMap.byCompanyId.get('verdant')?.length, 3);
  assert.equal(parsedMap.byCompanyId.get(c1.id)?.length, 3);
  assert.equal(parsedMap.thoughtsByCompanyId.get('verdant'), 'map shape');

  // Verify runBatchedStrategicReview supports object-map `companies` inside submit_batch_routes
  // and surfaces raw arguments when aiPlanned === 0
  let callNum = 0;
  const traceBad = await runBatchedStrategicReview(s, [c0], {
    batchSize: 1,
    dryRun: true,
    plannerCaller: async () => {
      callNum++;
      if (callNum === 1) {
        return {
          ok: true,
          modelUsed: 'gemini-3.5-flash-lite' as const,
          text: JSON.stringify({
            c: [{ id: c0.id, th: 'p1', r: [['A', 'Farm', 'r', [[0, 'farm', 1, 'grain', 'o', 0, 24]], 'Run', 0]] }],
          }),
          toolCalls: [],
        };
      }
      return {
        ok: true,
        modelUsed: 'gemini-3.5-flash-lite' as const,
        text: '',
        toolCalls: [
          {
            name: SUBMIT_BATCH_ROUTES_TOOL_NAME,
            arguments: { badWrapperKey: [{ nope: 1 }] },
          },
        ],
      };
    },
  });
  const p2Bad = traceBad.passes[1];
  assert.equal(p2Bad.toolCalls?.[0].ok, false);
  assert.ok(p2Bad.rawOutput.includes('badWrapperKey'), 'rawOutput must surface emitted arguments when aiPlanned === 0');
  assert.ok((p2Bad.parseWarnings ?? []).some((w) => w.includes('badWrapperKey')));
});

test('16. Recipe economics audit has zero inverted recipes (>1.25x) and simulateBatchRoutes populates baselineRoute + deltaVsLive', async () => {
  const { BUILDINGS, RESOURCES, AVERAGE_SALARY } = await import('../data/catalog');
  const flagged: string[] = [];
  for (const [bId, b] of Object.entries(BUILDINGS)) {
    for (const r of b.recipes ?? []) {
      const outPrice = RESOURCES[r.outputId]?.basePrice ?? 0;
      const inCost = r.inputs.reduce((sum, inp) => sum + (RESOURCES[inp.itemId]?.basePrice ?? 0) * inp.qty, 0);
      const costPerUnit = inCost / Math.max(0.0001, r.outputQty);
      if (costPerUnit > outPrice * 1.25) {
        flagged.push(`${bId}/${r.outputId}: in $${costPerUnit.toFixed(2)} > 1.25 * out $${outPrice.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(flagged, [], `Found inverted recipes: ${flagged.join('; ')}`);

  // Specifically verify Launch Pad / Aerospace research is economically viable
  const launchRec = BUILDINGS.launch_pad.recipes.find((r) => r.outputId === 'aerospace_research');
  assert.ok(launchRec, 'Expected aerospace_research recipe on launch_pad');
  const launchIn = launchRec!.inputs.reduce((sum, inp) => sum + (RESOURCES[inp.itemId]?.basePrice ?? 0) * inp.qty, 0);
  const launchInPerUnit = launchIn / Math.max(1, launchRec!.outputQty);
  const launchWagePerUnit = (AVERAGE_SALARY * (BUILDINGS.launch_pad.salaryModifier ?? 1)) / Math.max(0.1, launchRec!.l1UnitsPerHour ?? 1);
  assert.ok(launchInPerUnit < RESOURCES.aerospace_research.basePrice, `Launch Pad input/unit $${launchInPerUnit.toFixed(2)} should be < base price $${RESOURCES.aerospace_research.basePrice}`);
  assert.ok(launchInPerUnit + launchWagePerUnit < RESOURCES.aerospace_research.basePrice * 0.96, 'Launch Pad should be profitable at baseline after 4% fee');

  // Verify baselineRoute + deltaVsLive are populated in simulateBatchRoutes
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);
  const parsed = new Map([
    [
      co.id,
      [
        {
          id: 'A',
          label: 'Boosted Power',
          rationale: 'Higher level',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 4, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'B',
          label: 'Water Line',
          rationale: 'Pump water',
          buildings: [{ plotIndex: 0, buildingType: 'reservoir', level: 2, targetItemId: 'water', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'C',
          label: 'Farm Line',
          rationale: 'Grow grain',
          buildings: [{ plotIndex: 0, buildingType: 'farm', level: 2, targetItemId: 'grain', stageRole: 'output', quality: 0, hours: 24 }],
        },
      ],
    ],
  ]);
  const res = simulateBatchRoutes(s, [co], parsed);
  const sim = res.simulations[0];
  assert.ok(sim.baselineRoute, 'Expected baselineRoute to be populated');
  assert.equal(sim.baselineRoute!.id, 'LIVE');
  assert.ok(sim.deltaVsLive, 'Expected deltaVsLive to be populated');
  const best = sim.routes.find((r) => r.isBest)!;
  assert.equal(sim.deltaVsLive!.profit24hDelta, Math.round(best.estNetProfit24h - sim.baselineRoute!.estNetProfit24h));
  assert.equal(sim.deltaVsLive!.rev24hDelta, Math.round(best.estRevenue24h - sim.baselineRoute!.estRevenue24h));
  assert.equal(sim.deltaVsLive!.cost24hDelta, Math.round(best.estInputCost24h - sim.baselineRoute!.estInputCost24h));
});

test('17. Higher profit beats high Self% even for Self-Reliant firms, and no winning plan is ever net negative', () => {
  const s = createInitialState();
  const [co, lossCo] = makeBatchCompanies(s, 2);
  co.id = 'vanguard_auto';
  co.name = 'Vanguard Auto';
  co.cash = 1_000_000;
  s.aiCompanies![co.id] = co;

  // Case A: Lower-profit high-self route vs much higher-profit lower-self route on a vertical_integrator
  const simProfit = simulateBatchRoutes(
    s,
    [co],
    new Map([
      [
        co.id,
        [
          {
            id: 'A',
            label: 'Self-Sufficient Low Profit',
            rationale: 'Makes its own water and power',
            buildings: [
              { plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'input', quality: 0, hours: 24 },
              { plotIndex: 1, buildingType: 'reservoir', level: 2, targetItemId: 'water', stageRole: 'input', quality: 0, hours: 24 },
              { plotIndex: 2, buildingType: 'farm', level: 5, targetItemId: 'grain', stageRole: 'output', quality: 0, hours: 24 },
            ],
          },
          {
            id: 'B',
            label: 'Specialized High Profit',
            rationale: 'Buys inputs to maximize daily net profit',
            buildings: [
              { plotIndex: 0, buildingType: 'electronics_factory', level: 8, targetItemId: 'smart_phones', stageRole: 'output', quality: 0, hours: 24 },
              { plotIndex: 1, buildingType: 'electronics_factory', level: 8, targetItemId: 'laptops', stageRole: 'output', quality: 0, hours: 24 },
            ],
          },
        ],
      ],
    ])
  ).simulations[0];
  const routeA = simProfit.routes.find((r) => r.id === 'A')!;
  const routeB = simProfit.routes.find((r) => r.id === 'B')!;
  assert.ok(routeB.estNetProfit24h > routeA.estNetProfit24h * 1.4, `Expected B net (${routeB.estNetProfit24h}) >> A net (${routeA.estNetProfit24h})`);
  assert.ok((routeB.profitScore ?? 0) > (routeA.profitScore ?? 0), `Expected non-saturating profitScore B (${routeB.profitScore}) > A (${routeA.profitScore})`);
  assert.equal(simProfit.bestRouteId, 'B', `Much higher profit route B (score ${routeB.balanceScore}, net ${routeB.estNetProfit24h}) must beat lower-profit route A (score ${routeA.balanceScore}, net ${routeA.estNetProfit24h})`);

  // Case B: All submitted routes are strictly net negative (e.g. research labs burning high wages with no offset)
  const lossRes = simulateBatchRoutes(
    s,
    [lossCo],
    new Map([
      [
        lossCo.id,
        [
          {
            id: 'A',
            label: 'Loss Lab 1',
            rationale: 'Burns wages',
            buildings: [
              { plotIndex: 0, buildingType: 'physics_laboratory', level: 4, targetItemId: 'energy_research', stageRole: 'research', quality: 0, hours: 24 },
            ],
          },
          {
            id: 'B',
            label: 'Loss Lab 2',
            rationale: 'Burns even more wages',
            buildings: [
              { plotIndex: 0, buildingType: 'physics_laboratory', level: 6, targetItemId: 'mining_research', stageRole: 'research', quality: 0, hours: 24 },
            ],
          },
        ],
      ],
    ])
  );
  const lossSim = lossRes.simulations[0];
  const lossBest = lossSim.routes.find((r) => r.isBest)!;
  assert.ok(lossBest.estNetProfit24h >= 0, `Winning plan must NEVER be net negative, got ${lossBest.estNetProfit24h}`);
  assert.ok(
    lossRes.warnings.some((w) => w.includes('auto-repaired winning plan')),
    'Expected warning explaining auto-repair of all-negative routes'
  );
});

test('18. Regression guards for BATCH-1798812688695-516: duplicate pairs, hours:0 preservation, amenity/research roles, Q unlock cap, rationale leak & splice guards', () => {
  const s = createInitialState();
  const [verdant, ironclad] = makeBatchCompanies(s, 2);
  verdant.id = 'verdant';
  verdant.name = 'Verdant Agro Holdings';
  verdant.qualityUnlocks = {};
  ironclad.id = 'ironclad';
  ironclad.name = 'Ironclad Industrial';
  ironclad.qualityUnlocks = {};
  s.aiCompanies![verdant.id] = verdant;
  s.aiCompanies![ironclad.id] = ironclad;

  // 1) Pass 1 duplicate route pair (A === C), intentionally idled launch_pad/sales_offices with no item,
  //    amenity park at hours:0, and launch_pad mistakenly tagged stageRole: "r"
  const p1Raw = JSON.stringify({
    c: [
      {
        id: 'verdant',
        th: 'Pass 1 test',
        r: [
          [
            'A',
            'Base Farm',
            'Apples + idle park + launch pad',
            [
              [0, 'farm', 5, 'apples', 'o', 0, 24],
              [1, 'park', 2, '', 'r', 0, 0],
              [2, 'launch_pad', 2, '', 'r', 0, 0],
              [3, 'sales_offices', 2, '', 'r', 0, 0],
              [4, 'grocery', 2, 'apples', 'r', 0, 0],
            ],
            'Run',
            0,
          ],
          [
            'B',
            'Alt Water',
            'Pump water',
            [
              [0, 'reservoir', 3, 'water', 'i', 0, 24],
              [1, 'park', 2, '', 'o', 0, 0],
            ],
            'Run',
            0,
          ],
          [
            'C',
            'Duplicate Of A',
            'Copied A',
            [
              [0, 'farm', 5, 'apples', 'o', 0, 24],
              [1, 'park', 2, '', 'r', 0, 0],
              [2, 'launch_pad', 2, '', 'r', 0, 0],
              [3, 'sales_offices', 2, '', 'r', 0, 0],
              [4, 'grocery', 2, 'apples', 'r', 0, 0],
            ],
            'Run',
            0,
          ],
        ],
      },
    ],
  });
  const p1Parsed = parseBatchCandidateRoutes(p1Raw, [verdant], ['A', 'B', 'C']);
  const p1Sim = simulateBatchRoutes(s, [verdant], p1Parsed.byCompanyId, {
    thoughtsByCompanyId: p1Parsed.thoughtsByCompanyId,
  });
  const p1A = p1Sim.simulations[0].routes.find((r) => r.id === 'A')!;

  // Duplicate pair A === C warned in Pass 1
  assert.ok(
    p1Sim.warnings.some((w) => w.includes('Pass 1') && w.includes('A === C')),
    `Expected Pass 1 duplicate route pair warning (A === C), got: ${JSON.stringify(p1Sim.warnings)}`
  );
  // Idled launch_pad and sales_offices produce no noisy substitution warning and stay unassigned
  assert.ok(
    !p1Sim.warnings.some((w) => w.includes('substituted') && (w.includes('launch_pad') || w.includes('sales_offices'))),
    `Expected no substitution warning for intentionally idled launch_pad/sales_offices, got: ${JSON.stringify(p1Sim.warnings)}`
  );
  const p1Park = p1A.buildings.find((b) => b.buildingType === 'park')!;
  const p1LaunchPad = p1A.buildings.find((b) => b.buildingType === 'launch_pad')!;
  const p1Grocery = p1A.buildings.find((b) => b.buildingType === 'grocery')!;
  assert.equal(p1Park.stageRole, 'output', 'park must never classify as retail');
  assert.equal(p1LaunchPad.stageRole, 'research', 'launch_pad must always classify as research, never retail');
  assert.equal(p1LaunchPad.activeHours, 0);
  assert.equal(p1Grocery.activeHours, 0);
  // Idle hours bottleneck should count launch_pad (24) + sales_offices (24) + grocery (24) = 72h, NOT park
  assert.ok(
    p1A.bottlenecks.some((bn) => bn.includes('72h/24h')),
    `Expected park hours:0 to be excluded from idlePenalty (72h total), got: ${JSON.stringify(p1A.bottlenecks)}`
  );

  // 2) Pass 2 malformed rationale leak, >3 spliced routes, duplicate route IDs,
  //    hours:0 preservation, un-unlocked Q1 clamping, and cross-company buildingType overwrite rejection
  const p2Corrupted = JSON.stringify({
    companies: [
      {
        companyId: 'verdant',
        thought: 'Patched A2 while keeping idled plots at 0h',
        routes: [
          {
            id: 'A2',
            from: 'A',
            label: 'Un-unlocked Q1 Attempt',
            rationale: 'Upgrade apples without R&D',
            changes: [
              // Same buildingType (farm) with un-unlocked quality: 1 -> clamped to Q0
              { plotIndex: 0, buildingType: 'farm', level: 5, targetItemId: 'apples', stageRole: 'output', quality: 1 },
              // Cross-company spliced plot overwrite (mine overwriting park on plot 1) -> rejected!
              { plotIndex: 1, buildingType: 'mine', level: 6, targetItemId: 'iron_ore', stageRole: 'input', quality: 0, hours: 24 },
            ],
          },
          {
            id: 'B2',
            from: 'B',
            label: 'Keep B2',
            rationale: 'Alternative water route',
            changes: [{ plotIndex: 0, buildingType: 'reservoir', level: 4, targetItemId: 'water', stageRole: 'input', quality: 0, hours: 24 }],
          },
          {
            id: 'C2',
            from: 'C',
            label: 'Corrupted Tail',
            rationale: 'Sustainable long-term yield.}],thought:"ironclad"',
            changes: [{ plotIndex: 0, buildingType: 'farm', level: 6, targetItemId: 'apples', stageRole: 'output', quality: 0, hours: 24 }],
          },
          // Duplicate route ID and extra spliced routes beyond 3 -> dropped with warnings
          { id: 'A2', from: 'A', label: 'Ironclad Ore Maximize', rationale: 'Spliced' },
          { id: 'D2', from: 'A', label: 'Ironclad Steel Factory', rationale: 'Spliced' },
        ],
      },
    ],
  });
  const p2Parsed = parseBatchCandidateRoutes(p2Corrupted, [verdant, ironclad], ['A2', 'B2', 'C2']);
  const vRoutes = p2Parsed.byCompanyId.get('verdant')!;
  assert.equal(vRoutes.length, 3, 'Verdant must be capped at 3 deduplicated routes');
  assert.equal(vRoutes.find((r) => r.id === 'C2')!.rationale, 'Sustainable long-term yield.');
  assert.ok(p2Parsed.warnings.some((w) => w.includes('malformed JSON fragment')));
  assert.ok(p2Parsed.warnings.some((w) => w.includes('duplicate route ID "A2"')));
  assert.ok(p2Parsed.warnings.some((w) => w.includes('extra route "D2"')));

  const p2Sim = simulateBatchRoutes(s, [verdant], p2Parsed.byCompanyId, {
    pass1BestByCompanyId: new Map([['verdant', p1Sim.simulations[0].routes.find((r) => r.isBest)!]]),
    pass1RoutesByCompanyId: new Map([['verdant', p1Sim.simulations[0].routes]]),
    thoughtsByCompanyId: p2Parsed.thoughtsByCompanyId,
  });
  const a2 = p2Sim.simulations[0].routes.find((r) => r.id === 'A2')!;
  const a2Farm = a2.buildings.find((b) => b.buildingType === 'farm')!;
  const a2Grocery = a2.buildings.find((b) => b.buildingType === 'grocery')!;
  const a2LaunchPad = a2.buildings.find((b) => b.buildingType === 'launch_pad')!;
  assert.equal(a2Farm.quality, 0, 'Un-unlocked Q1 must be clamped back to Q0');
  assert.equal(a2Grocery.activeHours, 0, 'Pass 1 idled grocery (hours: 0) must stay 0h in Pass 2');
  assert.equal(a2LaunchPad.activeHours, 0, 'Pass 1 idled launch_pad (hours: 0) must stay 0h in Pass 2');
  assert.ok(!a2.buildings.some((b) => b.buildingType === 'mine'), 'Cross-company mine patch must not overwrite park');
  assert.ok(p2Sim.warnings.some((w) => w.includes('above unlocked Q0')));
  assert.ok(p2Sim.warnings.some((w) => w.includes('Rejected patch on plot 1')));
});

test('19. Pass 2 profit-regression guard prevents big profit drops vs Pass 1 BEST while allowing small dips', () => {
  const s = createInitialState();
  const [co] = makeBatchCompanies(s, 1);
  // Give the company a high-profit Pass 1 plan on power_plant Lv 10
  co.plots = [
    { index: 0, buildingType: 'power_plant', level: 10, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 },
  ];
  const p1Parsed = new Map([
    [
      co.id,
      [
        {
          id: 'A',
          label: 'Power Lv10',
          rationale: 'Strong baseline',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 10, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'B',
          label: 'Power Lv9',
          rationale: 'Alt',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 9, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'C',
          label: 'Power Lv8',
          rationale: 'Alt',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 8, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
      ],
    ],
  ]);
  const p1Sim = simulateBatchRoutes(s, [co], p1Parsed);
  const p1Best = p1Sim.simulations[0].routes.find((r) => r.isBest)!;
  assert.ok(p1Best.estNetProfit24h > 0, `Expected positive P1 best, got ${p1Best.estNetProfit24h}`);

  // Case A: ALL Pass 2 routes drop hugely (Lv 10 -> Lv 1) -> must keep Pass 1 best as *_KEEP with warning
  const p2BigDropParsed = new Map([
    [
      co.id,
      [
        {
          id: 'A2',
          label: 'Tiny Power 1',
          rationale: 'Way worse',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 1, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'B2',
          label: 'Tiny Power 2',
          rationale: 'Still way worse',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'C2',
          label: 'Tiny Power 3',
          rationale: 'Still worse',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 3, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
      ],
    ],
  ]);
  const p2BigDropSim = simulateBatchRoutes(s, [co], p2BigDropParsed, {
    pass1BestByCompanyId: new Map([[co.id, p1Best]]),
    pass1RoutesByCompanyId: new Map([[co.id, p1Sim.simulations[0].routes]]),
  });
  const keptBest = p2BigDropSim.simulations[0].routes.find((r) => r.isBest)!;
  assert.ok(keptBest.id.endsWith('_KEEP'), `Expected *_KEEP fallback on huge profit drop, got ${keptBest.id}`);
  assert.equal(keptBest.estNetProfit24h, p1Best.estNetProfit24h);
  assert.ok(
    p2BigDropSim.warnings.some((w) => w.includes('below Pass 1 best') || w.includes('preserved Pass 1 best')),
    `Expected profit-regression warning, got: ${JSON.stringify(p2BigDropSim.warnings)}`
  );

  // Case B: One Pass 2 route stays within small dip (same Lv 10) while another drops hugely -> picks the non-regressing sibling
  const p2MixedParsed = new Map([
    [
      co.id,
      [
        {
          id: 'A2',
          label: 'Keep Lv10',
          rationale: 'Equal profit',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 10, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'B2',
          label: 'Drop Lv1',
          rationale: 'Bad',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 1, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
        {
          id: 'C2',
          label: 'Drop Lv2',
          rationale: 'Bad',
          buildings: [{ plotIndex: 0, buildingType: 'power_plant', level: 2, targetItemId: 'power', stageRole: 'output', quality: 0, hours: 24 }],
        },
      ],
    ],
  ]);
  const p2MixedSim = simulateBatchRoutes(s, [co], p2MixedParsed, {
    pass1BestByCompanyId: new Map([[co.id, p1Best]]),
    pass1RoutesByCompanyId: new Map([[co.id, p1Sim.simulations[0].routes]]),
  });
  const mixedBest = p2MixedSim.simulations[0].routes.find((r) => r.isBest)!;
  assert.equal(mixedBest.id, 'A2', 'Expected A2 (non-regressing) to win without needing _KEEP');
});
