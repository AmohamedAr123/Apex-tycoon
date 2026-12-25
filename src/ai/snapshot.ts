import { BUILDINGS, ECONOMY_PHASE_META, NON_EXCHANGEABLE_ITEMS, RESOURCES } from '../data/catalog';
import type { GameState, ResourceId } from '../types';
import { getAiCompanyValue, getSpotPrice } from '../sim/engine';
import type { AiCompanyState } from './types';

export interface CompactAiSnapshot {
  global: {
    day: number;
    utcHour: number;
    economyPhase: string;
    activeSeason: string;
    relevantModifiers: Array<{ itemId: string; speedPct: number }>;
  };
  company: {
    id: string;
    name: string;
    personality: string;
    specialty: string;
    cash: number;
    companyValue: number;
    playerLevel: number;
    debt: number;
    currentGoal: string;
    planSteps: string[];
    playerTrust: number;
    notesToSelf: string;
    lastDecisions: string[];
  };
  plots: Array<{
    i: number;
    type: string | null;
    lv: number;
    status: string;
    remH: number;
    ab?: number;
    robots?: boolean;
  }>;
  inventory: Array<{ item: string; q: number; qty: number; avg: number }>;
  prices: Record<string, number>;
  openContracts: Array<{
    id: string;
    dir: string;
    item: string;
    q: number;
    qty: number;
    price: number;
    status: string;
  }>;
  recentDms: Array<{ from: string; text: string }>;
}

const CORE_MATERIALS: ResourceId[] = [
  'transport',
  'reinforced_concrete',
  'bricks',
  'planks',
  'construction_units',
  'power',
  'water',
];

export function buildCompactAiSnapshot(s: GameState, company: AiCompanyState): CompactAiSnapshot {
  const relevantItems = new Set<ResourceId>([...CORE_MATERIALS, ...company.preferredItems]);

  for (const lot of company.inventory) {
    if (lot.qty > 0) relevantItems.add(lot.itemId);
  }
  for (const p of company.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def) continue;
    for (const r of def.recipes.slice(0, 3)) {
      relevantItems.add(r.outputId);
      for (const inp of r.inputs) relevantItems.add(inp.itemId);
    }
  }

  const prices: Record<string, number> = {};
  let count = 0;
  for (const id of relevantItems) {
    if (count >= 28) break;
    if (!RESOURCES[id] || NON_EXCHANGEABLE_ITEMS.has(id)) continue;
    prices[id] = getSpotPrice(s, id, 0);
    count += 1;
  }

  const relevantModifiers = s.activeModifiers
    .filter((m) => relevantItems.has(m.itemId))
    .slice(0, 3)
    .map((m) => ({ itemId: m.itemId, speedPct: m.speedModifierPct }));

  const plots = company.plots.slice(0, 12).map((p) => {
    let status = 'idle';
    let remH = 0;
    if (p.construction) {
      status = p.construction.kind;
      remH = Math.max(0, Math.round((p.construction.hoursTotal - p.construction.hoursElapsed) * 10) / 10);
    } else if (p.production) {
      status = `prod:${p.production.outputId}`;
      const remB = Math.max(0, p.production.batchesTotal - p.production.batchesDone);
      remH = Math.max(0, Math.round((remB * p.production.hoursPerBatch - p.production.hoursElapsed) * 10) / 10);
    } else if (p.retail) {
      status = `retail:${p.retail.itemId}`;
      remH = p.retail.qtyRemaining;
    }
    const row: CompactAiSnapshot['plots'][number] = {
      i: p.index,
      type: p.buildingType,
      lv: p.level,
      status,
      remH,
    };
    if (typeof p.abundance === 'number') row.ab = Math.round(p.abundance * 100);
    if (p.hasRobots) row.robots = true;
    return row;
  });

  const inventory = company.inventory
    .filter((l) => l.qty > 0)
    .slice(0, 24)
    .map((l) => ({
      item: l.itemId,
      q: l.quality,
      qty: Math.round(l.qty),
      avg: Math.round(l.avgCost * 100) / 100,
    }));

  const openContracts = s.contracts
    .filter((c) => c.partnerId === company.id)
    .slice(0, 6)
    .map((c) => ({
      id: c.id,
      dir: c.direction,
      item: c.itemId,
      q: c.quality,
      qty: c.qty,
      price: c.unitPrice,
      status: c.status,
    }));

  const recentDms = s.partnerMessages
    .filter((m) => m.partnerId === company.id)
    .slice(-5)
    .map((m) => ({
      from: m.sender === 'player' ? 'player' : company.name,
      text: m.text.slice(0, 180),
    }));

  const debt = company.bondsIssued.reduce((a, b) => a + b.principal, 0);

  return {
    global: {
      day: s.day,
      utcHour: Math.floor(s.hour),
      economyPhase: ECONOMY_PHASE_META[s.economyPhase].label,
      activeSeason: s.activeSeason,
      relevantModifiers,
    },
    company: {
      id: company.id,
      name: company.name,
      personality: company.personality,
      specialty: company.specialty,
      cash: Math.round(company.cash),
      companyValue: getAiCompanyValue(s, company),
      playerLevel: company.playerLevel,
      debt: Math.round(debt),
      currentGoal: company.memory.currentGoal,
      planSteps: company.memory.planSteps.slice(0, 4),
      playerTrust: company.memory.playerTrust,
      notesToSelf: company.memory.notesToSelf.slice(0, 180),
      lastDecisions: company.memory.lastDecisions.slice(0, 5),
    },
    plots,
    inventory,
    prices,
    openContracts,
    recentDms,
  };
}
