import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILDINGS,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  RESOURCES,
  itemSupportsQuality,
} from '../data/catalog';
import {
  ROSTER_BASE_EPOCH_MS,
  SPECIALTY_QUOTAS,
  applyRoster200Overrides,
  computeBuildingDailyStats,
  computeRosterMarketHealth,
  deriveCompanyTags,
  estimateTokens,
  formatRoster200Row,
  generateRoster200,
  getCompanyUnlockedSlots,
  getRequiredInputQuality,
  isValidResourceName,
  measureRosterTokens,
} from './roster200';
import {
  STAGE1_MAX_AVG_TOKENS_PER_COMPANY,
  STAGE1_MAX_TOTAL_TOKENS,
  buildRoomRouterPayload,
  buildRoomRouterQuestions,
  parseRoomRouteJson,
  partitionRosterByYesIds,
} from './roomRouter';

test('roster200 generates 400 deterministic unique companies with valid catalog buildings', () => {
  const r1 = generateRoster200();
  const r2 = generateRoster200();

  assert.equal(r1.length, 400);
  assert.deepEqual(r1, r2, 'roster generation must be deterministic');

  const ids = new Set<string>();
  const names = new Set<string>();
  const specialties = new Set<string>();

  for (let i = 0; i < r1.length; i++) {
    const c = r1[i];
    assert.equal(c.id, String(i), `expected sequential short ID "${i}"`);
    assert.ok(!ids.has(c.id));
    ids.add(c.id);

    assert.ok(c.name.length >= 4 && !/^Company\s+\d+$/i.test(c.name), `generic name detected: ${c.name}`);
    assert.ok(!names.has(c.name), `duplicate company name: ${c.name}`);
    names.add(c.name);

    assert.ok(Number.isInteger(c.level) && c.level >= 1 && c.level <= 45, `bad level for ${c.id}: ${c.level}`);
    assert.ok(Number.isInteger(c.cash) && c.cash > 0, `cash must be positive integer for ${c.id}: ${c.cash}`);
    assert.ok(Number.isInteger(c.trust) && c.trust >= -100 && c.trust <= 100);
    assert.ok(c.trait.trim().split(/\s+/).length === 2, `trait should be 2 words: "${c.trait}"`);
    assert.ok(c.buildings.length > 0, `company ${c.id} has no buildings`);
    specialties.add(c.specialty);

    for (const b of c.buildings) {
      assert.ok(Boolean(BUILDINGS[b.buildingType]), `invalid buildingType "${b.buildingType}" on company ${c.id}`);
      assert.ok(b.level >= 1);
      if (b.targetItemId) {
        assert.ok(Boolean(RESOURCES[b.targetItemId]), `invalid targetItemId "${b.targetItemId}" on company ${c.id}`);
      }
    }
  }

  assert.ok(specialties.size >= 10, `expected broad Sim Companies verticals, got ${specialties.size}`);
});

test('building counts and unlocked slots follow exact game progression rules with multi-tier lines', () => {
  assert.equal(getCompanyUnlockedSlots(1), 6);
  assert.equal(getCompanyUnlockedSlots(4), 6);
  assert.equal(getCompanyUnlockedSlots(5), 8);
  assert.equal(getCompanyUnlockedSlots(10), 10);
  assert.equal(getCompanyUnlockedSlots(13), 10);
  assert.equal(getCompanyUnlockedSlots(20), 14);
  assert.equal(getCompanyUnlockedSlots(22), 14);
  assert.equal(getCompanyUnlockedSlots(35), 20);
  assert.equal(getCompanyUnlockedSlots(45), 20);

  for (const seed of [undefined, 111111, 999999]) {
    const roster = generateRoster200(seed);
    for (const c of roster) {
      const expectedSlots = getCompanyUnlockedSlots(c.level);
      assert.equal(c.unlockedSlots, expectedSlots, `slot mismatch on #${c.id} lv${c.level}`);
      assert.ok(c.unlockedSlots <= 20, `unlockedSlots > 20 on #${c.id}`);
      assert.ok(
        c.buildings.length >= 1 && c.buildings.length <= c.unlockedSlots,
        `buildings ${c.buildings.length} out of bounds for ${c.unlockedSlots} slots on #${c.id} lv${c.level}`
      );
      if (c.level >= 10) {
        assert.ok(
          c.buildings.length >= expectedSlots - 2,
          `Lv${c.level} #${c.id} only has ${c.buildings.length}/${expectedSlots} buildings`
        );
        const isPureSpecialist =
          c.productionLineId === 'power_generation' ||
          c.productionLineId === 'water_utility' ||
          c.buildings.every((b) => b.stageRole === 'retail') ||
          c.buildings.every((b) => b.stageRole === 'research');
        if (!isPureSpecialist) {
          const tiers = new Set(c.buildings.map((b) => b.stageRole ?? 'output'));
          assert.ok(
            tiers.size >= 2,
            `Lv${c.level} #${c.id} (${c.productionLineName}) should have >= 2 tiers, got ${tiers.size}`
          );
        }
      }
      if (c.level >= 13) {
        assert.ok(c.buildings.length >= 8, `Lv${c.level} #${c.id} should have >= 8 buildings, got ${c.buildings.length}`);
      }
      if (c.level >= 22) {
        assert.ok(c.buildings.length >= 12, `Lv${c.level} #${c.id} should have >= 12 buildings, got ${c.buildings.length}`);
      }
    }
  }
});

test('balanced production lines, exact quality propagation (Q-1 inputs), and theoretical 24h output', () => {
  assert.equal(getRequiredInputQuality(0), 0);
  assert.equal(getRequiredInputQuality(1), 0);
  assert.equal(getRequiredInputQuality(2), 1);
  assert.equal(getRequiredInputQuality(5), 4);
  assert.equal(getRequiredInputQuality(12), 11);

  const roster = generateRoster200();
  let balancedInternalCount = 0;
  let partialSelfSupplyCount = 0;

  for (const c of roster) {
    assert.ok(Array.isArray(c.itemFlows));
    assert.ok(Array.isArray(c.buyingOffers));
    assert.ok(Array.isArray(c.sellingOffers));

    // Theoretical daily output equals sum of building daily outputs.
    const sumBldg = Math.round(c.buildings.reduce((acc, b) => acc + (b.dailyOutput ?? 0), 0));
    assert.equal(c.totalDailyOutputUnits, sumBldg, `totalDailyOutputUnits mismatch on #${c.id}`);
    const hasProd = c.buildings.some((b) => b.stageRole !== 'retail');
    if (hasProd) {
      assert.ok(c.totalDailyOutputUnits > 0, `production company #${c.id} must have >0 daily output`);
    }

    // Quality bounds & exact game rule: every internal producer satisfies consumer's requiredInputQ = max(0, Q-1).
    const maxOutQ = new Map<string, number>();
    for (const b of c.buildings) {
      const q = b.quality ?? 0;
      assert.ok(Number.isInteger(q) && q >= 0 && q <= 12, `invalid building quality ${q} on #${c.id}`);
      const st = computeBuildingDailyStats(b);
      if (st.outputItemId) {
        maxOutQ.set(st.outputItemId, Math.max(maxOutQ.get(st.outputItemId) ?? 0, q));
      }
    }
    for (const b of c.buildings) {
      const q = b.quality ?? 0;
      const reqIn = getRequiredInputQuality(q);
      const st = computeBuildingDailyStats(b);
      for (const inp of st.inputsPerDay) {
        const internalQ = maxOutQ.get(inp.itemId);
        if (internalQ !== undefined) {
          assert.ok(
            internalQ >= reqIn,
            `#${c.id} internal ${inp.itemId} Q${internalQ} < required Q${reqIn} for consumer Q${q}`
          );
        }
      }
    }

    // Buying offers must declare acceptsHigherQuality=true for production/retail goods (false for Q0 transport/construction).
    for (const o of c.buyingOffers) {
      assert.ok(o.quality >= 0 && o.quality <= 12);
      if (o.itemId === 'transport') {
        assert.equal(o.quality, 0);
        assert.equal(o.acceptsHigherQuality, false);
      }
    }
    for (const o of c.sellingOffers) {
      assert.ok(o.quality >= 0 && o.quality <= 12);
      assert.ok(o.dailyQty > 0, `sell offer ${o.name} on #${c.id} must have positive dailyQty`);
    }

    // Disjoint invariant holds for offers too.
    const buyOfferNames = new Set(c.buyingOffers.map((o) => o.name));
    assert.deepEqual(
      c.sellingOffers.map((o) => o.name).filter((n) => buyOfferNames.has(n)),
      [],
      `offer overlap on #${c.id}`
    );

    for (const f of c.itemFlows) {
      if (f.status === 'balanced') balancedInternalCount++;
      if (f.status === 'deficit' && f.producedPerDay > 0) partialSelfSupplyCount++;
    }
  }

  assert.ok(balancedInternalCount >= 40, `expected balanced internal items across roster, got ${balancedInternalCount}`);
  assert.ok(partialSelfSupplyCount >= 10, `expected partial self-supply items across roster, got ${partialSelfSupplyCount}`);
});

test('automatic buy/sell tags use real resource names, cap at 5, and keep retail goods out of sellingTags', () => {
  const roster = generateRoster200();

  for (const c of roster) {
    assert.ok(c.buyingTags.length <= 5, `${c.id} buyingTags > 5`);
    assert.ok(c.sellingTags.length <= 5, `${c.id} sellingTags > 5`);

    for (const tag of [...c.buyingTags, ...c.sellingTags]) {
      assert.ok(isValidResourceName(tag), `tag "${tag}" is not a real RESOURCES[*].name`);
      assert.ok(tag.length >= 3, `suspiciously short tag "${tag}"`);
    }
  }

  // Pure retail company (Grocery Store) must put sellsItems in buyingTags, NOT sellingTags
  const retailTags = deriveCompanyTags([{ buildingType: 'grocery', level: 5, targetItemId: 'apples' }], {
    includeTransportBuy: true,
  });
  assert.ok(retailTags.buyingTags.includes('Apples'), 'grocery should buy Apples');
  assert.equal(retailTags.sellingTags.length, 0, 'pure retail grocery must have zero B2B sellingTags');

  // Production building puts output in sellingTags and inputs in buyingTags
  const farmTags = deriveCompanyTags([{ buildingType: 'farm', level: 4, targetItemId: 'apples' }]);
  assert.equal(farmTags.sellingTags[0], 'Apples', 'targetItemId should be prioritized first in sellingTags');
  assert.ok(farmTags.buyingTags.includes('Water'), 'farm recipe input Water should be in buyingTags');
  assert.ok(farmTags.buyingTags.includes('Seeds'), 'farm recipe input Seeds should be in buyingTags');

  // Research lab puts research output in sellingTags
  const rdTags = deriveCompanyTags([{ buildingType: 'rd_lab', level: 3 }]);
  assert.ok(rdTags.sellingTags.length >= 1, 'rd_lab should sell research points');

  // Strict invariant: NO company in the 200-company roster may have the same tag in both buyingTags and sellingTags
  for (const c of roster) {
    const buySet = new Set(c.buyingTags);
    const overlap = c.sellingTags.filter((t) => buySet.has(t));
    assert.deepEqual(
      overlap,
      [],
      `company #${c.id} (${c.name}) has overlapping buy/sell tags: ${overlap.join(', ')}`
    );
  }

  // Self-supply edge case: farm selling Seeds + farm growing Grain (which consumes Seeds) + reservoir (Water)
  const selfSupply = deriveCompanyTags([
    { buildingType: 'farm', level: 5, targetItemId: 'seeds', stageRole: 'input' },
    { buildingType: 'farm', level: 4, targetItemId: 'grain', stageRole: 'output' },
    { buildingType: 'reservoir', level: 3, targetItemId: 'water', stageRole: 'input' },
  ]);
  assert.ok(selfSupply.sellingTags.includes('Grain'), 'should sell final output Grain');
  assert.ok(!selfSupply.buyingTags.includes('Seeds'), 'must NOT also buy Seeds');
  assert.ok(!selfSupply.buyingTags.includes('Water'), 'must NOT also buy Water');
  assert.deepEqual(
    selfSupply.sellingTags.filter((t) => new Set(selfSupply.buyingTags).has(t)),
    []
  );

  // Verify multiple random save seeds generate distinct rosters, all with 0 overlapping tags & valid profile data
  const seedA = generateRoster200(111111);
  const seedB = generateRoster200(999999);
  assert.notEqual(
    seedA.slice(0, 10).map((c) => c.name).join('|'),
    seedB.slice(0, 10).map((c) => c.name).join('|'),
    'different save seeds must produce different random companies'
  );
  for (const list of [seedA, seedB]) {
    assert.equal(list.length, 400);
    for (const c of list) {
      assert.ok(c.productionLineId && c.productionLineName && c.productionChain && c.bio);
      assert.ok(c.cv >= c.cash, `CV must be >= cash for #${c.id}`);
      assert.ok(c.rating.length >= 1);
      const bSet = new Set(c.buyingTags);
      assert.deepEqual(
        c.sellingTags.filter((t) => bSet.has(t)),
        [],
        `overlap in random seed on #${c.id}`
      );
    }
  }
});

test('Stage-1 row format matches spec and fits within scaled 400-company token budget / 50 avg tokens per company', () => {
  const roster = generateRoster200();
  const stats = measureRosterTokens(roster, ROSTER_BASE_EPOCH_MS);

  for (const c of roster) {
    const row = formatRoster200Row(c, ROSTER_BASE_EPOCH_MS);
    const parts = row.split('|');
    assert.equal(parts.length, 8, `expected 8 pipe fields in row: ${row}`);
    assert.equal(parts[0], c.id);
    assert.match(parts[1], /^\d+$/, 'level must be numeric');
    assert.match(parts[2], /^\d+$/, 'cash must be exact integer with no tier codes');
    assert.match(parts[5], /^-?\d+$/, 'trust must be integer');
    assert.match(parts[6], /^\d+$/, 'idleM must be non-negative integer');
    assert.ok(!row.includes('trReady'), 'row must not include trReady');

    for (const o of c.buyingOffers) {
      const qMarker = `Q${o.quality}${o.acceptsHigherQuality ? '+' : ''}`;
      assert.ok(parts[3].includes(`${o.name} ${qMarker}`), `buy offer ${o.name} missing ${qMarker} in ${parts[3]}`);
      if (o.dailyQty > 0) {
        assert.ok(parts[3].includes('/d'), `buy offer ${o.name} with dailyQty>0 missing /d in ${parts[3]}`);
      }
    }
    for (const o of c.sellingOffers) {
      const qMarker = `Q${o.quality}${o.acceptsHigherQuality ? '+' : ''}`;
      assert.ok(parts[4].includes(`${o.name} ${qMarker}`), `sell offer ${o.name} missing ${qMarker} in ${parts[4]}`);
      if (o.dailyQty > 0) {
        assert.ok(parts[4].includes('/d'), `sell offer ${o.name} with dailyQty>0 missing /d in ${parts[4]}`);
      }
    }
  }

  const payload = buildRoomRouterPayload(
    {
      channel: 'trade',
      playerName: 'Apex Test Corp',
      playerLevel: 12,
      playerCash: 185000,
      message: 'Selling 2000 :apples: Q1 at $1.75 contract',
      recentLines: [
        'Greenacre: Buying bulk Power under $0.24',
        'Crucible: Anyone have Q2 Aluminium?',
      ],
      nowMs: ROSTER_BASE_EPOCH_MS,
    },
    roster
  );

  const payloadTokens = estimateTokens(payload);
  const avgWithWrapper = payloadTokens / roster.length;

  const totalBudget = STAGE1_MAX_TOTAL_TOKENS * 2;
  assert.ok(stats.avgTokensPerCompany <= STAGE1_MAX_AVG_TOKENS_PER_COMPANY, `roster avg ${stats.avgTokensPerCompany} > 50`);
  assert.ok(payloadTokens <= totalBudget, `total payload tokens ${payloadTokens} > ${totalBudget}`);
  assert.ok(avgWithWrapper <= STAGE1_MAX_AVG_TOKENS_PER_COMPANY, `payload avg ${avgWithWrapper} > 50`);

  const qs = buildRoomRouterQuestions(roster);
  assert.equal(qs.length, 400);
  const questionTokensEst = estimateTokens(qs.map((q) => q.prompt).join('\n'));
  assert.ok(questionTokensEst <= 1600, `expected shortened questions <= 1600 tokens, got ${questionTokensEst}`);
  assert.ok(payloadTokens + questionTokensEst <= totalBudget, `combined tokens ${payloadTokens + questionTokensEst} > ${totalBudget}`);
  for (let i = 0; i < qs.length; i++) {
    assert.equal(qs[i].type, 'noul');
    assert.equal(qs[i].prompt, `Reply id=${i}?`);
  }
});

test('applyRoster200Overrides clamps trust and preserves immutability', () => {
  const base = generateRoster200();
  const origTrust = base[5].trust;
  const patched = applyRoster200Overrides(base, {
    '5': { trust: 150, lastSpokeMs: ROSTER_BASE_EPOCH_MS - 60_000 },
    '12': { trust: -999 },
  });
  assert.equal(patched[5].trust, 100);
  assert.equal(patched[5].lastSpokeMs, ROSTER_BASE_EPOCH_MS - 60_000);
  assert.equal(patched[12].trust, -100);
  assert.equal(base[5].trust, origTrust, 'base roster must not be mutated');
});

test('parseRoomRouteJson validates sparse JSON {"y":[...]} and partitionRosterByYesIds splits all 400', () => {
  const empty = parseRoomRouteJson('{"y":[]}');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.yesIds, []);

  const valid = parseRoomRouteJson('{"y":["87","14","14","999","abc",3]}');
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.yesIds, ['3', '14', '87']);
  assert.deepEqual(valid.invalidEntries, ['999', 'abc']);

  const fenced = parseRoomRouteJson('```json\n{"y":["0","199"]}\n```');
  assert.equal(fenced.ok, true);
  assert.deepEqual(fenced.yesIds, ['0', '199']);

  const badJson = parseRoomRouteJson('not json at all');
  assert.equal(badJson.ok, false);
  assert.ok(badJson.error);

  const missingY = parseRoomRouteJson('{"yes":["1"]}');
  assert.equal(missingY.ok, false);

  const roster = generateRoster200();
  const { yesCompanies, noCompanies } = partitionRosterByYesIds(roster, ['14', '87'], {
    '14': 0.91,
    '87': 0.72,
    '0': 0.08,
  });
  assert.equal(yesCompanies.length, 2);
  assert.equal(noCompanies.length, 398);
  assert.equal(yesCompanies.length + noCompanies.length, 400);
  assert.equal(yesCompanies[0].id, '14');
  assert.equal(yesCompanies[0].probability, 0.91);
});

test('SPECIALTY_QUOTAS sums to exactly 400 with realistic economic-pyramid ordering', () => {
  const quotaSum = SPECIALTY_QUOTAS.reduce((acc, q) => acc + q.count, 0);
  assert.equal(quotaSum, 400, `Expected SPECIALTY_QUOTAS sum to equal 400, got ${quotaSum}`);

  const quotaMap = new Map(SPECIALTY_QUOTAS.map((q) => [q.specialty, q.count]));
  const energy = quotaMap.get('Energy, Water & Logistics') ?? 0;
  const retail = quotaMap.get('Retail Chains') ?? 0;
  const food = quotaMap.get('Food Processing & Bakery') ?? 0;
  const aero = quotaMap.get('Aerospace & Launch') ?? 0;

  assert.equal(energy, 64);
  assert.equal(retail, 32);
  assert.equal(food, 26);
  assert.equal(aero, 10);
  assert.ok(energy > retail && retail > food && food > aero, 'Expected economic pyramid ordering');

  const roster = generateRoster200();
  assert.equal(roster.length, 400);
  const actualCounts = new Map<string, number>();
  for (const c of roster) {
    actualCounts.set(c.specialty, (actualCounts.get(c.specialty) ?? 0) + 1);
  }
  for (const q of SPECIALTY_QUOTAS) {
    assert.equal(actualCounts.get(q.specialty), q.count, `Mismatch for specialty ${q.specialty}`);
  }
});

test('Zero Orphan Qualities holds across all 400 companies and multiple seeds', () => {
  for (const seed of [undefined, 111111, 999999]) {
    const roster = generateRoster200(seed);
    assert.equal(roster.length, 400);

    const health = computeRosterMarketHealth(roster);
    assert.equal(
      health.orphanCount,
      0,
      `Seed ${seed ?? 'default'} has orphan qualities: ${JSON.stringify(health.orphans.slice(0, 5))}`
    );

    // Independently verify every quality-enabled tradeable (itemId, reqQ) with active deficit
    // has at least one supplier company producing itemId at Q >= reqQ.
    const maxProducedQ = new Map<string, number>();
    for (const c of roster) {
      for (const f of c.itemFlows) {
        if (f.producedPerDay <= 0) continue;
        const effQ = itemSupportsQuality(f.itemId) ? f.quality : 0;
        maxProducedQ.set(f.itemId, Math.max(maxProducedQ.get(f.itemId) ?? -1, effQ));
      }
    }

    for (const c of roster) {
      for (const f of c.itemFlows) {
        if (f.status !== 'deficit' && f.status !== 'retail_buy') continue;
        const activeDeficit = f.consumedPerDay - f.producedPerDay;
        if (activeDeficit <= 0) continue;
        if (NON_EXCHANGEABLE_ITEMS.has(f.itemId) || LEGACY_ITEM_IDS.has(f.itemId)) continue;
        const reqQ = itemSupportsQuality(f.itemId) ? f.quality : 0;
        const maxSupQ = maxProducedQ.get(f.itemId) ?? -1;
        assert.ok(
          maxSupQ >= reqQ,
          `Seed ${seed ?? 'default'}: #${c.id} demands ${f.itemId} Q${reqQ} (${activeDeficit}/d) but max producer Q is ${maxSupQ}`
        );
      }
    }
  }
});
