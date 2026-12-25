import {
  AVERAGE_SALARY,
  BASE_PATENT_PROBABILITY,
  BASE_ROBOT_COST,
  BUILDINGS,
  EXEC_SCIENCE_PATENT_PROB_PER_POINT,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  REF_PRICES_Q0,
  RESOURCES,
  createExecutiveCandidate,
  getRequiredResearchItem,
  researchCostForQuality,
} from '../data/catalog';
import {
  fulfillContractSale,
  getMaxQueueHours,
  getQualityOrderBook,
  getSpotPrice,
  getTransportCost,
  incrementOfflineAiActionCount,
} from '../sim/engine';
import type { ExecutiveRole, GameState, InventoryLot, ResourceId } from '../types';
import type { AiCompanyState, AiToolResult } from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getStock(company: AiCompanyState, itemId: ResourceId, minQuality = 0): number {
  let sum = 0;
  for (const lot of company.inventory) {
    if (lot.itemId === itemId && lot.quality >= minQuality) sum += lot.qty;
  }
  return sum;
}

function addStock(company: AiCompanyState, itemId: ResourceId, quality: number, qty: number, unitCost: number): void {
  if (qty <= 0) return;
  const ex = company.inventory.find((l) => l.itemId === itemId && l.quality === quality);
  if (ex) {
    const total = ex.qty + qty;
    ex.avgCost = round2((ex.avgCost * ex.qty + unitCost * qty) / Math.max(1, total));
    ex.qty = total;
  } else {
    company.inventory.push({ itemId, quality, qty, avgCost: round2(unitCost) });
  }
}

function consumeStock(company: AiCompanyState, itemId: ResourceId, qty: number, minQuality = 0, exact = false): { ok: boolean; costBasis: number } {
  const candidates = company.inventory
    .filter((l) => l.itemId === itemId && (exact ? l.quality === minQuality : l.quality >= minQuality))
    .sort((a, b) => a.quality - b.quality);
  const avail = candidates.reduce((a, l) => a + l.qty, 0);
  if (avail < qty) return { ok: false, costBasis: 0 };
  let rem = qty;
  let cost = 0;
  for (const lot of candidates) {
    if (rem <= 0) break;
    const take = Math.min(lot.qty, rem);
    lot.qty -= take;
    cost += take * lot.avgCost;
    rem -= take;
  }
  company.inventory = company.inventory.filter((l: InventoryLot) => l.qty > 0.001);
  return { ok: true, costBasis: round2(cost) };
}

export const AI_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'construct_building',
    description: 'Construct a new building on an empty plot using valid cash/materials rules.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        buildingType: { type: 'string' },
        buyMissing: { type: 'boolean' },
      },
      required: ['plotIndex', 'buildingType'],
    },
  },
  {
    type: 'function',
    name: 'upgrade_building',
    description: 'Upgrade an idle building to the next level.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        buyMissing: { type: 'boolean' },
      },
      required: ['plotIndex'],
    },
  },
  {
    type: 'function',
    name: 'install_robots',
    description: 'Install automation robots on an eligible production building (-3% wages).',
    parameters: {
      type: 'object',
      properties: { plotIndex: { type: 'number' } },
      required: ['plotIndex'],
    },
  },
  {
    type: 'function',
    name: 'scrap_building',
    description: 'Demolish an idle building to recover Q0 construction materials.',
    parameters: {
      type: 'object',
      properties: { plotIndex: { type: 'number' } },
      required: ['plotIndex'],
    },
  },
  {
    type: 'function',
    name: 'start_production',
    description: 'Start or queue a production order on a building.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        recipeId: { type: 'string' },
        qty: { type: 'number' },
        quality: { type: 'number' },
      },
      required: ['plotIndex', 'recipeId', 'qty'],
    },
  },
  {
    type: 'function',
    name: 'cancel_production',
    description: 'Cancel active production on a building with 50% partial wage refund.',
    parameters: {
      type: 'object',
      properties: { plotIndex: { type: 'number' } },
      required: ['plotIndex'],
    },
  },
  {
    type: 'function',
    name: 'start_retail',
    description: 'Stock an eligible retail storefront plot with inventory to sell.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        itemId: { type: 'string' },
        quality: { type: 'number' },
        qty: { type: 'number' },
        unitPrice: { type: 'number' },
      },
      required: ['plotIndex', 'itemId', 'qty', 'unitPrice'],
    },
  },
  {
    type: 'function',
    name: 'cancel_retail',
    description: 'Cancel active retail sale and return remaining inventory.',
    parameters: {
      type: 'object',
      properties: { plotIndex: { type: 'number' } },
      required: ['plotIndex'],
    },
  },
  {
    type: 'function',
    name: 'market_buy',
    description: 'Buy exchangeable goods on the Exchange (0% buyer fee).',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        quality: { type: 'number' },
        qty: { type: 'number' },
      },
      required: ['itemId', 'qty'],
    },
  },
  {
    type: 'function',
    name: 'market_sell',
    description: 'Sell exchangeable goods on the Exchange (3% seller fee + transport).',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        quality: { type: 'number' },
        qty: { type: 'number' },
        unitPrice: { type: 'number' },
      },
      required: ['itemId', 'qty'],
    },
  },
  {
    type: 'function',
    name: 'send_contract',
    description: 'Send a B2B contract offer to the player.',
    parameters: {
      type: 'object',
      properties: {
        targetCompanyId: { type: 'string' },
        direction: { type: 'string', enum: ['buy_from_player', 'sell_to_player'] },
        itemId: { type: 'string' },
        quality: { type: 'number' },
        qty: { type: 'number' },
        unitPrice: { type: 'number' },
      },
      required: ['direction', 'itemId', 'qty', 'unitPrice'],
    },
  },
  {
    type: 'function',
    name: 'accept_contract',
    description: 'Accept a pending outgoing contract sent by the player.',
    parameters: {
      type: 'object',
      properties: { contractId: { type: 'string' } },
      required: ['contractId'],
    },
  },
  {
    type: 'function',
    name: 'decline_contract',
    description: 'Decline a pending outgoing contract from the player.',
    parameters: {
      type: 'object',
      properties: { contractId: { type: 'string' } },
      required: ['contractId'],
    },
  },
  {
    type: 'function',
    name: 'apply_research',
    description: 'Consume matching research items to earn patents and possibly unlock higher quality.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        researchQty: { type: 'number' },
      },
      required: ['itemId', 'researchQty'],
    },
  },
  {
    type: 'function',
    name: 'hire_executive',
    description: 'Hire an executive for an empty C-suite seat.',
    parameters: {
      type: 'object',
      properties: { role: { type: 'string', enum: ['COO', 'CFO', 'CMO', 'CTO'] } },
      required: ['role'],
    },
  },
  {
    type: 'function',
    name: 'train_executive',
    description: 'Start a training course for an existing executive.',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', enum: ['COO', 'CFO', 'CMO', 'CTO'] },
        course: { type: 'string', enum: ['management', 'accounting', 'communication', 'science'] },
      },
      required: ['role', 'course'],
    },
  },
  {
    type: 'function',
    name: 'issue_bond',
    description: 'Issue corporate bond debt within credit capacity.',
    parameters: {
      type: 'object',
      properties: {
        principal: { type: 'number' },
        ratePct: { type: 'number' },
        maturityDays: { type: 'number' },
      },
      required: ['principal'],
    },
  },
  {
    type: 'function',
    name: 'send_dm',
    description: 'Send a direct message to the player.',
    parameters: {
      type: 'object',
      properties: {
        targetCompanyId: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['message'],
    },
  },
  {
    type: 'function',
    name: 'update_long_term_plan',
    description: 'Persist strategic goal, plan steps, trust delta, and self-notes.',
    parameters: {
      type: 'object',
      properties: {
        currentGoal: { type: 'string' },
        planSteps: { type: 'array', items: { type: 'string' } },
        playerTrustDelta: { type: 'number' },
        notesToSelf: { type: 'string' },
      },
      required: ['currentGoal'],
    },
  },
];

export function executeAiTool(
  s: GameState,
  company: AiCompanyState,
  toolName: string,
  args: Record<string, unknown>,
  onNotify?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void
): AiToolResult {
  const num = (k: string, def = 0) => (typeof args[k] === 'number' && Number.isFinite(args[k] as number) ? (args[k] as number) : def);
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');

  switch (toolName) {
    case 'construct_building': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const bType = str('buildingType');
      const buyMissing = Boolean(args.buyMissing ?? true);
      const plot = company.plots[plotIndex];
      const def = BUILDINGS[bType];
      if (!plot || plot.buildingType) return { ok: false, reason: 'Invalid or occupied plot.' };
      if (!def) return { ok: false, reason: `Unknown buildingType: ${bType}` };
      if (bType === 'bank' && company.plots.some((p) => p.buildingType === 'bank')) {
        return { ok: false, reason: 'Only 1 Bank allowed per campus.' };
      }
      const cu = Math.max(1, def.constructionUnits ?? 4);
      const cost = Math.round(cu * 3450 * 0.9);
      if (buyMissing) {
        if (company.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} cash to construct ${def.name}.` };
        company.cash = round2(company.cash - cost);
      } else {
        const mats = Object.entries(MATERIALS_PER_COST_UNIT) as Array<[ResourceId, number]>;
        for (const [mId, perCu] of mats) {
          if (getStock(company, mId, 0) < perCu * cu) {
            return { ok: false, reason: `Missing construction material ${mId}.` };
          }
        }
        for (const [mId, perCu] of mats) consumeStock(company, mId, perCu * cu, 0, false);
      }
      plot.buildingType = bType;
      plot.level = 1;
      plot.abundance = def.hasAbundance ? round2(0.45 + Math.random() * 0.5) : null;
      plot.construction = {
        kind: 'building',
        targetLevel: 1,
        hoursTotal: Math.max(0.5, def.buildTimeHrs ?? 2),
        hoursElapsed: 0,
        costUsd: cost,
        refValueLoss: 0,
      };
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Started building ${def.name} on plot #${plotIndex + 1}.` };
    }

    case 'upgrade_building': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Empty plot.' };
      if (plot.construction || plot.production || plot.retail) return { ok: false, reason: 'Building is busy.' };
      const def = BUILDINGS[plot.buildingType];
      const nextLv = plot.level + 1;
      const cost = Math.round(Math.max(1, def.constructionUnits ?? 4) * 3450 * Math.pow(nextLv, 1.05));
      if (company.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} cash to upgrade to Lv.${nextLv}.` };
      company.cash = round2(company.cash - cost);
      plot.construction = {
        kind: 'upgrading',
        targetLevel: nextLv,
        hoursTotal: Math.max(1, (def.buildTimeHrs ?? 2) * nextLv * 0.75),
        hoursElapsed: 0,
        costUsd: cost,
        refValueLoss: 0,
      };
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Started upgrading ${def.name} to Lv.${nextLv}.` };
    }

    case 'install_robots': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Empty plot.' };
      const def = BUILDINGS[plot.buildingType];
      if (!def?.eligibleForRobots) return { ok: false, reason: 'Robots allowed on production buildings only.' };
      if (plot.hasRobots) return { ok: false, reason: 'Robots already installed.' };
      const cost = Math.max(BASE_ROBOT_COST, Math.round(BASE_ROBOT_COST * Math.max(1, plot.level)));
      if (company.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} cash for robots.` };
      company.cash = round2(company.cash - cost);
      plot.robotsInstalled = true;
      plot.hasRobots = true;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Installed robots on ${def.shortName} Lv.${plot.level}.` };
    }

    case 'scrap_building': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Empty plot.' };
      if (plot.construction || plot.production || plot.retail) return { ok: false, reason: 'Building is busy.' };
      const def = BUILDINGS[plot.buildingType];
      const cu = Math.max(1, def.constructionUnits ?? 4) * Math.max(1, plot.level);
      addStock(company, 'reinforced_concrete', 0, cu * MATERIALS_PER_COST_UNIT.reinforced_concrete, REF_PRICES_Q0.reinforced_concrete);
      addStock(company, 'bricks', 0, cu * MATERIALS_PER_COST_UNIT.bricks, REF_PRICES_Q0.bricks);
      addStock(company, 'planks', 0, cu * MATERIALS_PER_COST_UNIT.planks, REF_PRICES_Q0.planks);
      addStock(company, 'construction_units', 0, cu * MATERIALS_PER_COST_UNIT.construction_units, REF_PRICES_Q0.construction_units);
      plot.buildingType = null;
      plot.level = 0;
      plot.hasRobots = false;
      plot.robotsInstalled = false;
      plot.abundance = null;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Scrapped ${def.name} for Q0 construction materials.` };
    }

    case 'start_production': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const recipeId = str('recipeId');
      const qty = Math.max(1, Math.floor(num('qty', 10)));
      const q = Math.max(0, Math.min(12, Math.floor(num('quality', 0))));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType || plot.construction) return { ok: false, reason: 'Plot unavailable.' };
      const def = BUILDINGS[plot.buildingType];
      const recipe = def?.recipes.find((r) => r.id === recipeId) ?? def?.recipes.find((r) => r.outputId === recipeId);
      if (!recipe) return { ok: false, reason: `Recipe ${recipeId} not valid for ${def?.name ?? 'plot'}.` };
      if (plot.buildingType === 'launch_pad' && qty > 30) {
        return { ok: false, reason: 'Launch Pad limit is 30 rockets.' };
      }
      const isNursery = plot.buildingType === 'forest_nursery';
      const unlockedQ = isNursery ? 12 : (company.qualityUnlocks[recipe.outputId] ?? 0);
      if (q > unlockedQ) return { ok: false, reason: `Quality Q${q} not unlocked (max Q${unlockedQ}).` };

      const ratio = qty / Math.max(0.01, recipe.outputQty);
      const baseHrs = (isNursery ? recipe.hoursPerBatch * (1 + q * 0.25) : recipe.hoursPerBatch) / Math.max(1, plot.level);
      const totalHrs = baseHrs * ratio;
      const maxHrs = getMaxQueueHours(company.playerLevel);
      if (totalHrs > maxHrs) return { ok: false, reason: `Duration ${totalHrs.toFixed(1)}h exceeds ${maxHrs}h queue cap.` };

      const minInputQ = Math.max(0, q - 1);
      for (const inp of recipe.inputs) {
        const need = plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
          ? Math.max(1, Math.ceil(qty * 0.125))
          : Math.max(1, Math.ceil(inp.qty * ratio));
        if (getStock(company, inp.itemId, minInputQ) < need) {
          return { ok: false, reason: `Missing ${need} ${inp.itemId} (min Q${minInputQ}).` };
        }
      }
      const wage = Math.max(1, Math.round(AVERAGE_SALARY * (def.salaryModifier ?? 1) * plot.level * totalHrs * (plot.hasRobots ? 0.97 : 1)));
      if (company.cash < wage) return { ok: false, reason: `Need $${wage.toLocaleString()} wages.` };
      let inputCost = 0;
      for (const inp of recipe.inputs) {
        const need = plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
          ? Math.max(1, Math.ceil(qty * 0.125))
          : Math.max(1, Math.ceil(inp.qty * ratio));
        inputCost += consumeStock(company, inp.itemId, need, minInputQ, false).costBasis;
      }
      company.cash = round2(company.cash - wage);
      const order = {
        recipeId: recipe.id,
        outputId: recipe.outputId,
        quality: q,
        batchesTotal: 1,
        batchesDone: 0,
        hoursElapsed: 0,
        hoursPerBatch: totalHrs,
        unitCostEstimate: round2((inputCost + wage) / Math.max(1, qty)),
        upfrontWagesPaid: wage,
        batchLevel: plot.level,
        targetUnits: qty,
        isUnitScaled: true,
      };
      if (plot.production) {
        if (!Array.isArray(plot.productionQueue)) plot.productionQueue = [];
        if (plot.productionQueue.length >= 8) return { ok: false, reason: 'Queue full (8 jobs).' };
        plot.productionQueue.push(order);
      } else {
        plot.production = order;
      }
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Started producing ${qty} ${RESOURCES[recipe.outputId]?.name ?? recipe.outputId} Q${q}.` };
    }

    case 'cancel_production': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.production) return { ok: false, reason: 'No active production.' };
      const refund = plot.production.upfrontWagesPaid ? Math.round(plot.production.upfrontWagesPaid * 0.5) : 0;
      company.cash = round2(company.cash + refund);
      plot.production = plot.productionQueue?.shift() ?? null;
      return { ok: true, summary: `Cancelled production (+$${refund.toLocaleString()} refund).` };
    }

    case 'start_retail': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const itemId = str('itemId');
      const q = Math.max(0, Math.min(12, Math.floor(num('quality', 0))));
      const qty = Math.max(1, Math.floor(num('qty', 10)));
      const unitPrice = Math.max(0.05, num('unitPrice', getSpotPrice(s, itemId, q) * 1.12));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType || plot.retail || plot.construction) return { ok: false, reason: 'Plot unavailable for retail.' };
      const def = BUILDINGS[plot.buildingType];
      if (!def?.isRetail || !def.sellsItems?.includes(itemId)) {
        return { ok: false, reason: `${def?.name ?? 'Building'} cannot retail ${itemId}.` };
      }
      const taken = consumeStock(company, itemId, qty, q, true);
      if (!taken.ok) return { ok: false, reason: `Insufficient ${itemId} Q${q} in stock.` };
      plot.retail = {
        itemId,
        quality: q,
        qtyRemaining: qty,
        qtySold: 0,
        unitPrice: round2(unitPrice),
        progress: 0,
        unitCostBasis: round2(taken.costBasis / qty),
      };
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Stocked ${qty} ${RESOURCES[itemId]?.name ?? itemId} Q${q} at $${unitPrice.toFixed(2)}.` };
    }

    case 'cancel_retail': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.retail) return { ok: false, reason: 'No active retail sale.' };
      const r = plot.retail;
      addStock(company, r.itemId, r.quality, r.qtyRemaining, r.unitCostBasis ?? getSpotPrice(s, r.itemId, r.quality));
      plot.retail = null;
      return { ok: true, summary: `Returned ${r.qtyRemaining} unsold ${r.itemId} to warehouse.` };
    }

    case 'market_buy': {
      const itemId = str('itemId');
      const q = Math.max(0, Math.min(12, Math.floor(num('quality', 0))));
      const qty = Math.max(1, Math.floor(num('qty', 1)));
      if (!RESOURCES[itemId]) return { ok: false, reason: `Unknown item: ${itemId}` };
      if (NON_EXCHANGEABLE_ITEMS.has(itemId)) return { ok: false, reason: `${itemId} is non-exchangeable.` };
      const price = getSpotPrice(s, itemId, q);
      const total = round2(price * qty);
      if (company.cash < total) return { ok: false, reason: `Need $${total.toLocaleString()} cash to buy ${qty} ${itemId}.` };
      company.cash = round2(company.cash - total);
      addStock(company, itemId, q, qty, price);
      const qBook = getQualityOrderBook(s, itemId, q);
      qBook.bids.unshift({ price: round2(price * 0.99), qty, seller: company.name, quality: q });
      if (qBook.bids.length > 10) qBook.bids.length = 10;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Bought ${qty} ${RESOURCES[itemId].name} Q${q} for $${total.toLocaleString()}.` };
    }

    case 'market_sell': {
      const itemId = str('itemId');
      const q = Math.max(0, Math.min(12, Math.floor(num('quality', 0))));
      const qty = Math.max(1, Math.floor(num('qty', 1)));
      if (!RESOURCES[itemId]) return { ok: false, reason: `Unknown item: ${itemId}` };
      if (NON_EXCHANGEABLE_ITEMS.has(itemId)) return { ok: false, reason: `${itemId} is non-exchangeable.` };
      const trNeed = getTransportCost(itemId, qty, false);
      if (trNeed > 0 && getStock(company, 'transport', 0) < trNeed) {
        return { ok: false, reason: `Insufficient Transport units (${trNeed} required, ${Math.floor(getStock(company, 'transport', 0))} owned).` };
      }
      const taken = consumeStock(company, itemId, qty, q, true);
      if (!taken.ok) return { ok: false, reason: `Insufficient ${itemId} Q${q} in stock.` };
      if (trNeed > 0) consumeStock(company, 'transport', trNeed, 0, false);
      const price = Math.max(0.05, num('unitPrice', getSpotPrice(s, itemId, q)));
      const gross = round2(price * qty);
      const fee = round2(gross * 0.03);
      const net = Math.max(0, round2(gross - fee));
      company.cash = round2(company.cash + net);
      const qBook = getQualityOrderBook(s, itemId, q);
      qBook.asks.unshift({ price: round2(price), qty, seller: company.name, quality: q });
      qBook.asks.sort((a, b) => a.price - b.price);
      if (qBook.asks.length > 10) qBook.asks.length = 10;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Sold ${qty} ${RESOURCES[itemId].name} Q${q} on Exchange (+$${net.toLocaleString()} net${trNeed > 0 ? `, ${trNeed} tr` : ''}).` };
    }

    case 'send_contract': {
      const direction = str('direction') === 'sell_to_player' ? 'sell_to_player' : 'buy_from_player';
      const itemId = str('itemId');
      const q = Math.max(0, Math.min(12, Math.floor(num('quality', 0))));
      const qty = Math.max(1, Math.floor(num('qty', 10)));
      const unitPrice = Math.max(0.05, round2(num('unitPrice', getSpotPrice(s, itemId, q) * (direction === 'buy_from_player' ? 1.03 : 0.96))));
      if (!RESOURCES[itemId]) return { ok: false, reason: `Unknown item: ${itemId}` };
      if (direction === 'sell_to_player' && getStock(company, itemId, q) < qty) {
        return { ok: false, reason: `Insufficient ${itemId} Q${q} to offer to player.` };
      }
      if (direction === 'sell_to_player') {
        const trNeed = getTransportCost(itemId, qty, true);
        if (trNeed > 0 && getStock(company, 'transport', 0) < trNeed) {
          return { ok: false, reason: `Insufficient Transport units (${trNeed} required for contract).` };
        }
      }
      if (direction === 'buy_from_player' && company.cash < qty * unitPrice) {
        return { ok: false, reason: 'Insufficient cash to fund contract offer.' };
      }
      const id = `CTR-${s.nextContractSeq++}`;
      s.contracts.unshift({
        id,
        partnerId: company.id,
        direction,
        itemId,
        quality: q,
        qty,
        unitPrice,
        status: 'incoming',
        createdDay: s.day,
        expiresInHours: 24,
        isOutgoing: false,
      });
      onNotify?.(`${company.name} sent contract ${id}: ${qty} ${RESOURCES[itemId].name} Q${q} @ $${unitPrice}.`, 'info');
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Sent incoming contract ${id} to player.` };
    }

    case 'accept_contract': {
      const cid = str('contractId');
      const idx = s.contracts.findIndex((c) => c.id === cid && c.partnerId === company.id && c.status === 'pending_outgoing');
      if (idx < 0) return { ok: false, reason: `Pending outgoing contract ${cid} not found.` };
      const c = s.contracts[idx];
      const total = round2(c.qty * c.unitPrice);
      if (c.direction === 'buy_from_player') {
        if (company.cash < total) return { ok: false, reason: 'Insufficient AI cash to buy contract goods.' };
        if (!fulfillContractSale(s, c)) return { ok: false, reason: 'Player lacked stock or transport.' };
        company.cash = round2(company.cash - total);
        addStock(company, c.itemId, c.quality, c.qty, c.unitPrice);
      } else {
        const trNeed = getTransportCost(c.itemId, c.qty, true);
        if (trNeed > 0 && getStock(company, 'transport', 0) < trNeed) {
          return { ok: false, reason: `AI company lacked Transport units (${trNeed} required).` };
        }
        const taken = consumeStock(company, c.itemId, c.qty, c.quality, false);
        if (!taken.ok) return { ok: false, reason: 'AI company lacked contract stock.' };
        if (trNeed > 0) consumeStock(company, 'transport', trNeed, 0, false);
        if (s.cash < total && !s.devMode) return { ok: false, reason: 'Player lacked cash.' };
        if (!s.devMode) s.cash = round2(s.cash - total);
        company.cash = round2(company.cash + total);
        const ex = s.inventory.find((l) => l.itemId === c.itemId && l.quality === c.quality);
        if (ex) {
          ex.qty += c.qty;
        } else {
          s.inventory.push({ itemId: c.itemId, quality: c.quality, qty: c.qty, avgCost: c.unitPrice });
        }
      }
      c.status = 'completed';
      s.contracts.splice(idx, 1);
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
      company.memory.playerTrust = Math.min(100, company.memory.playerTrust + 4);
      onNotify?.(`${company.name} accepted your contract ${c.id}!`, 'good');
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Accepted contract ${cid} (+4 trust).` };
    }

    case 'decline_contract': {
      const cid = str('contractId');
      const idx = s.contracts.findIndex((c) => c.id === cid && c.partnerId === company.id && c.status === 'pending_outgoing');
      if (idx < 0) return { ok: false, reason: `Pending outgoing contract ${cid} not found.` };
      const [c] = s.contracts.splice(idx, 1);
      if (c.transportReserved && c.transportReserved > 0) {
        const ex = s.inventory.find((l) => l.itemId === 'transport' && l.quality === 0);
        if (ex) {
          ex.qty = round2(ex.qty + c.transportReserved);
        } else {
          s.inventory.push({ itemId: 'transport', quality: 0, qty: c.transportReserved, avgCost: s.market.transport?.price ?? 0.35 });
        }
        c.transportReserved = 0;
      }
      c.status = 'declined';
      s.contractHistory.unshift(c);
      if (s.contractHistory.length > 25) s.contractHistory.pop();
      onNotify?.(`${company.name} declined contract ${c.id}.`, 'warn');
      return { ok: true, summary: `Declined contract ${cid}.` };
    }

    case 'apply_research': {
      const itemId = str('itemId');
      const qty = Math.max(1, Math.floor(num('researchQty', 1)));
      if (!RESOURCES[itemId]) return { ok: false, reason: 'Unknown item.' };
      const resItem = getRequiredResearchItem(itemId);
      const taken = consumeStock(company, resItem, qty, 0, false);
      if (!taken.ok) return { ok: false, reason: `Need ${qty} ${resItem} in stock.` };
      const cto = company.executives.CTO?.skills?.science ?? company.executives.CTO?.skill ?? 0;
      const prob = Math.min(0.85, BASE_PATENT_PROBABILITY + cto * EXEC_SCIENCE_PATENT_PROB_PER_POINT);
      let gained = 0;
      for (let i = 0; i < qty; i++) {
        if (Math.random() < prob) gained += 1;
      }
      company.itemPatents[itemId] = (company.itemPatents[itemId] ?? 0) + gained;
      const nextQ = (company.qualityUnlocks[itemId] ?? 0) + 1;
      if (nextQ <= 12 && company.itemPatents[itemId] >= researchCostForQuality(nextQ).cash / 500) {
        company.qualityUnlocks[itemId] = nextQ;
      }
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Applied ${qty} ${resItem} on ${itemId} (+${gained} patents).` };
    }

    case 'hire_executive': {
      const role = str('role') as ExecutiveRole;
      if (!['COO', 'CFO', 'CMO', 'CTO'].includes(role)) return { ok: false, reason: 'Invalid role.' };
      if (company.executives[role]) return { ok: false, reason: `${role} already filled.` };
      const skill = Math.max(2, Math.round(company.playerLevel / 2));
      const cand = createExecutiveCandidate(
        `ai_${company.id}_${role}_${Date.now()}`,
        role,
        skill,
        Math.floor(Math.random() * 100)
      );
      if (company.cash < cand.hireCost) return { ok: false, reason: `Need $${cand.hireCost.toLocaleString()} to hire ${role}.` };
      company.cash = round2(company.cash - cand.hireCost);
      company.executives[role] = cand;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Hired ${cand.name} as ${role}.` };
    }

    case 'train_executive': {
      const role = str('role') as ExecutiveRole;
      const ex = company.executives[role];
      if (!ex) return { ok: false, reason: `No ${role} hired.` };
      const cost = 5000;
      if (company.cash < cost) return { ok: false, reason: 'Need $5,000 for executive training.' };
      company.cash = round2(company.cash - cost);
      ex.skill = Math.min(25, ex.skill + 1);
      return { ok: true, summary: `Trained ${ex.name} (${role}) to skill ${ex.skill}.` };
    }

    case 'issue_bond': {
      const principal = Math.max(5000, Math.min(100_000, Math.round(num('principal', 10_000))));
      const ratePct = Math.max(0.5, Math.min(2.0, num('ratePct', 0.85)));
      const maturityDays = Math.max(7, Math.min(30, Math.round(num('maturityDays', 14))));
      if (company.bondsIssued.length >= 3) return { ok: false, reason: 'Max 3 active bonds reached.' };
      company.cash = round2(company.cash + principal);
      company.bondsIssued.push({
        id: `AIBOND-${company.id}-${Date.now()}`,
        principal,
        dailyRatePct: ratePct,
        issuedDay: s.day,
        maturityCallDay: s.day + maturityDays,
        ratingAtIssue: 'A',
      });
      return { ok: true, summary: `Issued $${principal.toLocaleString()} bond at ${ratePct}%/day.` };
    }

    case 'send_dm': {
      const message = str('message').slice(0, 420);
      if (!message) return { ok: false, reason: 'Empty message.' };
      s.partnerMessages.push({
        id: `MSG-${s.nextMsgSeq++}`,
        partnerId: company.id,
        sender: 'partner',
        text: message,
        day: s.day,
        hour: Math.floor(s.hour),
      });
      if (s.partnerMessages.length > 120) s.partnerMessages = s.partnerMessages.slice(-120);
      onNotify?.(`DM from ${company.name}: ${message.slice(0, 72)}`, 'info');
      return { ok: true, summary: `Sent DM to player.` };
    }

    case 'update_long_term_plan': {
      const goal = str('currentGoal').slice(0, 180);
      if (goal) company.memory.currentGoal = goal;
      if (Array.isArray(args.planSteps)) {
        company.memory.planSteps = args.planSteps.map((x) => String(x).slice(0, 90)).slice(0, 5);
      }
      if (typeof args.playerTrustDelta === 'number' && Number.isFinite(args.playerTrustDelta)) {
        const delta = Math.max(-20, Math.min(20, Math.round(args.playerTrustDelta)));
        company.memory.playerTrust = Math.max(-100, Math.min(100, company.memory.playerTrust + delta));
      }
      const notes = str('notesToSelf').slice(0, 220);
      if (notes) company.memory.notesToSelf = notes;
      return { ok: true, summary: 'Updated long-term plan memory.' };
    }

    default:
      return { ok: false, reason: `Unknown tool: ${toolName}` };
  }
}
