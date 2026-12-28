import {
  AVERAGE_SALARY,
  BASE_PATENT_PROBABILITY,
  BASE_ROBOT_COST,
  BOND_INCREMENT_USD,
  BOND_MATURITY_DAYS,
  BOND_MAX_RATE_PCT,
  BOND_MIN_RATE_PCT,
  BUILDINGS,
  CREDIT_RATINGS,
  EXEC_MAX_TRAININGS,
  EXEC_SCIENCE_PATENT_PROB_PER_POINT,
  EXEC_TRAINING_COST_USD,
  EXEC_TRAINING_HOURS,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  PATENTS_PER_QUALITY,
  REF_PRICES_Q0,
  RESOURCES,
  createExecutiveCandidate,
  getRequiredResearchItem,
} from '../data/catalog';
import {
  fulfillContractSale,
  getConstructionBreakdown,
  getMaxQueueHours,
  getQualityOrderBook,
  getSpotPrice,
  getTransportCost,
  incrementOfflineAiActionCount,
  rollGaussianAbundance,
} from '../sim/engine';
import type { ExecutiveRole, GameState, InventoryLot, ResourceId } from '../types';
import { computeOwnedInputUsageMap, lookupBuildingLibraryEntries } from './buildingLibrary';
import type {
  AiCompanyState,
  AiPartnerAgreement,
  AiPartnerRelation,
  AiStrategicMilestone,
  AiStrategicPhase,
  AiToolResult,
  AiTriggerEvent,
  PendingAiTrigger,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function getStock(company: AiCompanyState, itemId: ResourceId, minQuality = 0, exact = false): number {
  let sum = 0;
  for (const lot of company.inventory) {
    if (lot.itemId === itemId && (exact ? lot.quality === minQuality : lot.quality >= minQuality)) {
      sum += lot.qty;
    }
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

function ensureRelation(company: AiCompanyState, partnerId: string): AiPartnerRelation {
  if (!company.memory.partnerRelations) company.memory.partnerRelations = {};
  let rel = company.memory.partnerRelations[partnerId];
  if (!rel) {
    rel = {
      partnerId,
      isPlayer: partnerId === 'player',
      trust: partnerId === 'player' ? company.memory.playerTrust : 0,
      dealsCompleted: 0,
      dealsDeclined: 0,
      notes: '',
    };
    company.memory.partnerRelations[partnerId] = rel;
  }
  return rel;
}

const VALID_PHASES: AiStrategicPhase[] = ['expansion', 'optimization', 'research', 'liquidity', 'retail_push'];
const HOUR_MS = 3_600_000;
const TEN_MIN_MS = 600_000;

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
    name: 'toggle_robots',
    description: 'Enable or disable already-installed automation robots on a production building.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        enabled: { type: 'boolean' },
      },
      required: ['plotIndex', 'enabled'],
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
    name: 'lookup_building_library',
    description: 'Look up FULL detailed specifications (all recipes, qtyFor2hLv1/4h/6h, wages, build materials, robot cost, retailCatalog) for up to 8 unowned specialty buildings listed in buildingLibraryAvailable. Call ONLY when considering constructing or planning an unowned building type.',
    parameters: {
      type: 'object',
      properties: {
        buildingTypes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of buildingType IDs from buildingLibraryAvailable.buildingTypes (max 8 per call).',
        },
      },
      required: ['buildingTypes'],
    },
  },
  {
    type: 'function',
    name: 'start_production',
    description: 'Start a production order on an IDLE building (plot MUST NOT be producing, retailing, or constructing — cancel first if busy). PREFERRED: pass targetHours (2 to 6, capped to maxQueueHours) to auto-size qty realistically for this plot level. Check exact costs in idleRunQuotes[plot.quoteKey][recipeId].cost2h/cost4h/cost6h FIRST; pass dryRun=true for a quote without spending cash.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        recipeId: { type: 'string' },
        targetHours: { type: 'number', description: 'Target duration in real hours (2 to 6 recommended, capped to maxQueueHours).' },
        qty: { type: 'number', description: 'Optional explicit output quantity if targetHours is not provided.' },
        quality: { type: 'number' },
        buyMissing: { type: 'boolean' },
        dryRun: { type: 'boolean', description: 'If true, returns exact cost/yield quote without modifying state (allowed even on busy plots).' },
      },
      required: ['plotIndex', 'recipeId'],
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
    description: 'Stock an IDLE eligible retail storefront plot with inventory to sell (must NOT be producing, retailing, or constructing). Set buyMissing=true to purchase missing stock at Exchange spot price automatically.',
    parameters: {
      type: 'object',
      properties: {
        plotIndex: { type: 'number' },
        itemId: { type: 'string' },
        quality: { type: 'number' },
        qty: { type: 'number' },
        unitPrice: { type: 'number' },
        buyMissing: { type: 'boolean' },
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
    description: 'Send a fair B2B contract offer to the player (targetCompanyId="player") or another AI company from ecosystemPeers.',
    parameters: {
      type: 'object',
      properties: {
        targetCompanyId: { type: 'string' },
        direction: { type: 'string', enum: ['buy_from_player', 'sell_to_player', 'buy_from_target', 'sell_to_target'] },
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
    description: 'Accept a pending B2B contract from the player or another AI company.',
    parameters: {
      type: 'object',
      properties: { contractId: { type: 'string' } },
      required: ['contractId'],
    },
  },
  {
    type: 'function',
    name: 'decline_contract',
    description: 'Decline a pending B2B contract from the player or another AI company with an optional brief reason.',
    parameters: {
      type: 'object',
      properties: {
        contractId: { type: 'string' },
        reason: { type: 'string' },
      },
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
    description: 'Issue corporate bond debt within credit capacity (max 3 active bonds).',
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
    name: 'repay_bond',
    description: 'Repay an active bond early using cash to eliminate daily interest and free a bond slot.',
    parameters: {
      type: 'object',
      properties: {
        bondId: { type: 'string', description: 'Optional bond ID; if omitted, repays the highest-interest active bond.' },
      },
    },
  },
  {
    type: 'function',
    name: 'send_dm',
    description: 'Send a direct message to the player (targetCompanyId="player") or another AI company.',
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
    description: 'Persist strategic goal, 2-6h review horizon, phase, milestones, partner trust updates, and fallback action.',
    parameters: {
      type: 'object',
      properties: {
        currentGoal: { type: 'string' },
        horizonHours: { type: 'number' },
        phase: { type: 'string', enum: ['expansion', 'optimization', 'research', 'liquidity', 'retail_push'] },
        planSteps: { type: 'array', items: { type: 'string' } },
        milestones: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              action: { type: 'string' },
              targetMetric: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'blocked'] },
            },
          },
        },
        preferredPartners: { type: 'array', items: { type: 'string' } },
        partnerTrustUpdates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              partnerId: { type: 'string' },
              trustDelta: { type: 'number' },
              notes: { type: 'string' },
              activeAgreement: {
                type: 'object',
                properties: {
                  direction: { type: 'string', enum: ['buy', 'sell'] },
                  itemId: { type: 'string' },
                  quality: { type: 'number' },
                  targetQtyPerDay: { type: 'number' },
                  targetPriceVsSpotPct: { type: 'number' },
                  expiresDay: { type: 'number' },
                  summary: { type: 'string' },
                },
              },
            },
          },
        },
        fallbackAction: { type: 'string' },
        reasoningSummary: {
          type: 'string',
          description: 'Concise multi-step reasoning explaining why this plan beat the alternatives over the next 2-6h+.',
        },
        optionsConsidered: {
          type: 'array',
          items: { type: 'string' },
          description: '2-3 competing strategic options evaluated before selecting the best plan.',
        },
        playerTrustDelta: { type: 'number' },
        notesToSelf: { type: 'string' },
      },
      required: ['currentGoal'],
    },
  },
];

/** Ultra-lean toolset for Gemma 4 26B simple DM / chatter & lightweight agreement turns (~350 tok vs 2,200+ tok). */
export const GEMMA_SIMPLE_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'send_dm',
    description: 'Reply to the player DM (targetCompanyId="player"). Keep messages concise and honest.',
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
    name: 'accept_contract',
    description: 'Accept a fair pending incoming contract from evaluatedContracts.',
    parameters: {
      type: 'object',
      properties: { contractId: { type: 'string' } },
      required: ['contractId'],
    },
  },
  {
    type: 'function',
    name: 'decline_contract',
    description: 'Decline a pending contract with a brief reason.',
    parameters: {
      type: 'object',
      properties: { contractId: { type: 'string' }, reason: { type: 'string' } },
      required: ['contractId'],
    },
  },
  {
    type: 'function',
    name: 'update_long_term_plan',
    description: 'Optional: update playerTrustDelta (-5..+5) or brief notesToSelf.',
    parameters: {
      type: 'object',
      properties: {
        currentGoal: { type: 'string' },
        playerTrustDelta: { type: 'number' },
        notesToSelf: { type: 'string' },
      },
      required: ['currentGoal'],
    },
  },
];

/** Single-pass planner toolset for Gemma 4 (omits lookup_building_library to avoid multi-pass TPM spikes). */
export const GEMMA_PLANNER_TOOL_DECLARATIONS = AI_TOOL_DECLARATIONS.filter(
  (t) => t.name !== 'lookup_building_library'
).map((t) => ({
  ...t,
  description: t.description.slice(0, 120),
}));

export const AI_TOOL_CATEGORIES: Record<string, string> = {
  construct_building: 'Building & Plots',
  upgrade_building: 'Building & Plots',
  install_robots: 'Building & Plots',
  toggle_robots: 'Building & Plots',
  scrap_building: 'Building & Plots',
  lookup_building_library: 'Strategy & Library',
  start_production: 'Production',
  cancel_production: 'Production',
  start_retail: 'Retail & Market',
  cancel_retail: 'Retail & Market',
  market_buy: 'Retail & Market',
  market_sell: 'Retail & Market',
  send_contract: 'B2B & Diplomacy',
  accept_contract: 'B2B & Diplomacy',
  decline_contract: 'B2B & Diplomacy',
  send_dm: 'B2B & Diplomacy',
  apply_research: 'R&D, Execs & Finance',
  hire_executive: 'R&D, Execs & Finance',
  train_executive: 'R&D, Execs & Finance',
  issue_bond: 'R&D, Execs & Finance',
  repay_bond: 'R&D, Execs & Finance',
  update_long_term_plan: 'Strategy & Library',
};

export function executeAiTool(
  s: GameState,
  company: AiCompanyState,
  toolName: string,
  args: Record<string, unknown>,
  onNotify?: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void,
  onAiEvent?: (companyId: string, event: AiTriggerEvent, context?: PendingAiTrigger['context']) => void
): AiToolResult {
  const num = (k: string, def = 0) => (typeof args[k] === 'number' && Number.isFinite(args[k] as number) ? (args[k] as number) : def);
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  const nowMs = Date.now();

  switch (toolName) {
    case 'lookup_building_library': {
      const raw = Array.isArray(args.buildingTypes)
        ? args.buildingTypes.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
      if (raw.length === 0) {
        return { ok: false, reason: 'Provide non-empty buildingTypes array from buildingLibraryAvailable.' };
      }
      const result = lookupBuildingLibraryEntries(s, company, raw);
      const foundIds = Object.keys(result.buildings);
      return {
        ok: foundIds.length > 0,
        summary:
          foundIds.length > 0
            ? `Loaded ${foundIds.length} building dossier(s): ${foundIds.join(', ')}${result.notFound.length > 0 ? ` (not found: ${result.notFound.join(', ')})` : ''}.`
            : `No matching buildings found for: ${result.notFound.join(', ')}.`,
        reason: foundIds.length === 0 ? `Unknown buildingTypes: ${result.notFound.join(', ')}` : undefined,
        data: result as unknown as Record<string, unknown>,
      };
    }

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
      const bd = getConstructionBreakdown(s, bType, 1);
      const cu = bd.costUnits;
      const cost = Math.round(bd.marketCostUsd);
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
      // CMP-052: Reuse Gaussian abundance generator
      plot.abundance = def.hasAbundance ? rollGaussianAbundance() : null;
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
      if (def.maxLevel && nextLv > def.maxLevel) {
        return { ok: false, reason: `${def.name} is already at max level Lv.${def.maxLevel}.` };
      }
      // CMP-053: Use mult = nextLv <= 2 ? 1 : nextLv - 1 for cost and duration
      const mult = nextLv <= 2 ? 1 : nextLv - 1;
      const bd = getConstructionBreakdown(s, plot.buildingType, nextLv);
      const cost = Math.round(bd.marketCostUsd);
      if (company.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} cash to upgrade to Lv.${nextLv}.` };
      company.cash = round2(company.cash - cost);
      plot.construction = {
        kind: 'upgrading',
        targetLevel: nextLv,
        hoursTotal: Math.max(0.5, (def.buildTimeHrs ?? 2) * mult),
        hoursElapsed: 0,
        costUsd: cost,
        refValueLoss: bd.incomeStatementLoss,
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
      if (plot.robotsInstalled || plot.hasRobots) return { ok: false, reason: 'Robots already installed.' };
      const cost = Math.max(BASE_ROBOT_COST, Math.round(BASE_ROBOT_COST * Math.max(1, plot.level)));
      if (company.cash < cost) return { ok: false, reason: `Need $${cost.toLocaleString()} cash for robots.` };
      company.cash = round2(company.cash - cost);
      plot.robotsInstalled = true;
      plot.hasRobots = true;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Installed robots on ${def.shortName} Lv.${plot.level}.` };
    }

    case 'toggle_robots': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const enabled = Boolean(args.enabled);
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Empty plot.' };
      if (!plot.robotsInstalled && !plot.hasRobots) {
        return { ok: false, reason: 'No robots installed on this plot. Call install_robots first.' };
      }
      plot.robotsInstalled = true;
      plot.hasRobots = enabled;
      return { ok: true, summary: `${enabled ? 'Enabled' : 'Disabled'} robots on plot #${plotIndex + 1}.` };
    }

    case 'scrap_building': {
      const plotIndex = Math.floor(num('plotIndex', -1));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Empty plot.' };
      if (plot.construction || plot.production || plot.retail) return { ok: false, reason: 'Building is busy.' };
      const def = BUILDINGS[plot.buildingType];
      const cu = Math.max(1, def.constructionUnits ?? 4) * Math.max(1, plot.level);
      // CMP-055: Enforce 80% bond collateral rule before scrapping
      const bondsTotal = company.bondsIssued.reduce((a, b) => a + b.principal, 0);
      const totalBv = company.plots.reduce((a, p) => {
        if (!p.buildingType) return a;
        const pDef = BUILDINGS[p.buildingType];
        return a + Math.max(1, pDef?.constructionUnits ?? 4) * Math.max(1, p.level) * 3450;
      }, 0);
      if (bondsTotal > 0 && totalBv - cu * 3450 < bondsTotal * 0.8) {
        return { ok: false, reason: 'Cannot scrap: remaining Building Value would drop below 80% of issued bonds.' };
      }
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
      const q = clamp(Math.floor(num('quality', 0)), 0, 12);
      const plot = company.plots[plotIndex];
      const isDryRun = Boolean(args.dryRun ?? false);
      if (!plot || !plot.buildingType) return { ok: false, reason: 'Plot is empty or invalid.' };
      if (!isDryRun && (plot.construction || plot.production || plot.retail)) {
        const busyState = plot.construction
          ? plot.construction.kind
          : plot.production
          ? `producing ${plot.production.outputId}`
          : `retailing ${plot.retail?.itemId}`;
        return {
          ok: false,
          reason: `Plot #${plotIndex + 1} is NOT idle (currently ${busyState}). Cancel it first or wait until it finishes before starting a new production.`,
        };
      }
      const def = BUILDINGS[plot.buildingType];
      const recipe = def?.recipes.find((r) => r.id === recipeId) ?? def?.recipes.find((r) => r.outputId === recipeId);
      if (!recipe) return { ok: false, reason: `Recipe ${recipeId} not valid for ${def?.name ?? 'plot'}.` };
      const isNursery = plot.buildingType === 'forest_nursery';
      const unlockedQ = isNursery ? 12 : (company.qualityUnlocks[recipe.outputId] ?? 0);
      if (q > unlockedQ) return { ok: false, reason: `Quality Q${q} not unlocked (max Q${unlockedQ}).` };

      const maxHrs = getMaxQueueHours(company.playerLevel);
      const baseHrs = (isNursery ? recipe.hoursPerBatch * (1 + q * 0.25) : recipe.hoursPerBatch) / Math.max(1, plot.level);
      const unitsPerHr = recipe.outputQty / Math.max(0.01, baseHrs);

      const rawTargetHours = typeof args.targetHours === 'number' && Number.isFinite(args.targetHours) && args.targetHours > 0
        ? args.targetHours
        : 0;
      const hasExplicitQty = typeof args.qty === 'number' && Number.isFinite(args.qty) && args.qty > 0;

      let qty: number;
      if (rawTargetHours > 0) {
        const effectiveTargetHrs = Math.min(rawTargetHours, Math.max(0.25, maxHrs));
        qty = Math.max(1, Math.round(unitsPerHr * effectiveTargetHrs));
        if (plot.buildingType === 'launch_pad') qty = Math.min(30, qty);
      } else if (hasExplicitQty) {
        qty = Math.max(1, Math.floor(args.qty as number));
      } else {
        const defaultHrs = Math.min(4, Math.max(0.25, maxHrs));
        qty = Math.max(1, Math.round(unitsPerHr * defaultHrs));
        if (plot.buildingType === 'launch_pad') qty = Math.min(30, qty);
      }

      if (plot.buildingType === 'launch_pad' && qty > 30) {
        return { ok: false, reason: 'Launch Pad limit is 30 rockets.' };
      }

      const ratio = qty / Math.max(0.01, recipe.outputQty);
      const totalHrs = baseHrs * ratio;
      if (totalHrs > maxHrs + 0.05) {
        return {
          ok: false,
          reason: `Duration ${totalHrs.toFixed(1)}h exceeds max single-run limit of ${maxHrs}h.`,
        };
      }

      const buyMissing = Boolean(args.buyMissing ?? false);
      const minInputQ = Math.max(0, q - 1);
      const needs: Array<{ itemId: ResourceId; need: number; have: number; missing: number; buyUnitPrice: number }> = [];
      let totalMissingBuyCost = 0;
      let totalInputValue = 0;

      for (const inp of recipe.inputs) {
        const need = plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
          ? Math.max(1, Math.ceil(qty * 0.125))
          : Math.max(1, Math.ceil(inp.qty * ratio));
        const have = getStock(company, inp.itemId, minInputQ);
        const missing = Math.max(0, Math.ceil(need - have));
        const spotP = getSpotPrice(s, inp.itemId, minInputQ);
        totalInputValue += round2(need * spotP);
        if (missing > 0) {
          if (!buyMissing && !isDryRun) {
            return { ok: false, reason: `Missing ${missing} ${inp.itemId} (min Q${minInputQ}). Pass buyMissing=true or buy via market_buy.` };
          }
          if (NON_EXCHANGEABLE_ITEMS.has(inp.itemId) && !isDryRun) {
            return { ok: false, reason: `Missing ${missing} non-exchangeable ${inp.itemId}; cannot buy on Exchange.` };
          }
          const buyUnitPrice = spotP;
          totalMissingBuyCost += round2(missing * buyUnitPrice);
          needs.push({ itemId: inp.itemId, need, have, missing, buyUnitPrice });
        } else {
          needs.push({ itemId: inp.itemId, need, have, missing: 0, buyUnitPrice: 0 });
        }
      }

      const wage = Math.max(1, Math.round(AVERAGE_SALARY * (def.salaryModifier ?? 1) * plot.level * totalHrs * (plot.hasRobots ? 0.97 : 1)));
      const totalCashNeeded = round2(wage + totalMissingBuyCost);
      const totalProdCost = round2(wage + totalInputValue);
      const unitCost = round2(totalProdCost / Math.max(1, qty));

      if (isDryRun) {
        const ownedInputUsage = computeOwnedInputUsageMap(company);
        const usedInOwned = (ownedInputUsage.get(recipe.outputId) ?? []).filter(
          (entry) => entry !== `${plot.buildingType}:${recipe.id}`
        );
        const isInternalInput = usedInOwned.length > 0;
        const quoteData: Record<string, unknown> = {
          dryRun: true,
          plotIndex,
          recipeId: recipe.id,
          outputId: recipe.outputId,
          qty,
          durationHrs: round2(totalHrs),
          wageCost: wage,
          inputsBuyCostIfMissing: round2(totalMissingBuyCost),
          totalCashRequired: totalCashNeeded,
          totalProductionCost: totalProdCost,
          unitCost,
          affordableNow: company.cash >= totalCashNeeded,
          intendedUse: isInternalInput ? 'internal_input' : 'sellable_good',
          inputs: needs.map((n) => ({ itemId: n.itemId, need: n.need, have: Math.floor(n.have), missing: n.missing })),
        };
        if (!isInternalInput) {
          const outSpot = getSpotPrice(s, recipe.outputId, q);
          const trSpot = getSpotPrice(s, 'transport', 0);
          const outNonExch = NON_EXCHANGEABLE_ITEMS.has(recipe.outputId);
          const trPerUnit = outNonExch ? 0 : (getTransportCost(recipe.outputId, qty, false) * trSpot) / Math.max(1, qty);
          const netRev = round2(Math.max(0, outSpot * (outNonExch ? 1 : 0.97) - trPerUnit) * qty);
          quoteData.estExchangeNetRev = netRev;
          quoteData.estProfitIfSold = round2(netRev - totalProdCost);
        }
        return {
          ok: true,
          summary: `QUOTE: ${qty} ${RESOURCES[recipe.outputId]?.name ?? recipe.outputId} (${totalHrs.toFixed(2)}h) — Cash req $${Math.round(totalCashNeeded).toLocaleString()} ($${wage.toLocaleString()} wages + $${Math.round(totalMissingBuyCost).toLocaleString()} buy), unit cost $${unitCost.toFixed(2)}${isInternalInput ? ' [internal input — no sell profit]' : `, est sell profit $${Math.round((quoteData.estProfitIfSold as number) ?? 0).toLocaleString()}`}.`,
          data: quoteData,
        };
      }

      if (company.cash < totalCashNeeded) {
        return {
          ok: false,
          reason: `Need $${totalCashNeeded.toLocaleString()} cash ($${wage.toLocaleString()} wages + $${Math.round(totalMissingBuyCost).toLocaleString()} missing inputs); have $${Math.round(company.cash).toLocaleString()}.`,
        };
      }

      // Atomic deduction: buy missing inputs at real Exchange spot price, then consume inputs + wages
      for (const n of needs) {
        if (n.missing > 0) {
          company.cash = round2(company.cash - round2(n.missing * n.buyUnitPrice));
          addStock(company, n.itemId, minInputQ, n.missing, n.buyUnitPrice);
        }
      }
      let inputCost = 0;
      for (const n of needs) {
        inputCost += consumeStock(company, n.itemId, n.need, minInputQ, false).costBasis;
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
      plot.production = order;
      incrementOfflineAiActionCount();
      const shortRunWarn =
        totalHrs < 0.25 && plot.buildingType !== 'launch_pad'
          ? ` [NOTE: tiny ${Math.max(1, Math.round(totalHrs * 60))}m run — prefer targetHours=2..6 or qty=${Math.max(1, Math.round(unitsPerHr * 4))} for 4h next time]`
          : '';
      return {
        ok: true,
        summary: `Started ${qty} ${RESOURCES[recipe.outputId]?.name ?? recipe.outputId} Q${q} (${totalHrs.toFixed(2)}h, $${wage.toLocaleString()} wages${totalMissingBuyCost > 0 ? `, bought $${Math.round(totalMissingBuyCost).toLocaleString()} inputs` : ''}).${shortRunWarn}`,
      };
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
      const q = clamp(Math.floor(num('quality', 0)), 0, 12);
      const qty = Math.max(1, Math.floor(num('qty', 10)));
      const buyMissing = Boolean(args.buyMissing ?? false);
      const spot = getSpotPrice(s, itemId, q);
      const unitPrice = Math.max(0.05, num('unitPrice', spot * 1.12));
      const plot = company.plots[plotIndex];
      if (!plot || !plot.buildingType || plot.retail || plot.production || plot.construction) {
        const busyState = plot?.construction
          ? plot.construction.kind
          : plot?.production
          ? `producing ${plot.production.outputId}`
          : plot?.retail
          ? `retailing ${plot.retail.itemId}`
          : 'empty/invalid';
        return { ok: false, reason: `Plot #${plotIndex + 1} is NOT idle for retail (${busyState}).` };
      }
      const def = BUILDINGS[plot.buildingType];
      if (!def?.isRetail || !def.sellsItems?.includes(itemId)) {
        return { ok: false, reason: `${def?.name ?? 'Building'} cannot retail ${itemId}.` };
      }
      const haveExact = getStock(company, itemId, q, true);
      const missing = Math.max(0, Math.ceil(qty - haveExact));
      let boughtCost = 0;
      if (missing > 0) {
        if (!buyMissing) {
          return { ok: false, reason: `Insufficient ${itemId} Q${q} in stock (need ${missing} more). Pass buyMissing=true or buy via market_buy.` };
        }
        if (NON_EXCHANGEABLE_ITEMS.has(itemId)) {
          return { ok: false, reason: `Missing ${missing} non-exchangeable ${itemId}; cannot buy on Exchange.` };
        }
        boughtCost = round2(missing * spot);
        if (company.cash < boughtCost) {
          return { ok: false, reason: `Need $${boughtCost.toLocaleString()} cash to buy ${missing} missing ${itemId} Q${q}.` };
        }
        company.cash = round2(company.cash - boughtCost);
        addStock(company, itemId, q, missing, spot);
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
      return {
        ok: true,
        summary: `Stocked ${qty} ${RESOURCES[itemId]?.name ?? itemId} Q${q} at $${unitPrice.toFixed(2)}${boughtCost > 0 ? ` (bought $${Math.round(boughtCost).toLocaleString()} stock)` : ''}.`,
      };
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
      const q = clamp(Math.floor(num('quality', 0)), 0, 12);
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
      const q = clamp(Math.floor(num('quality', 0)), 0, 12);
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
      const targetId = str('targetCompanyId') || 'player';
      if (targetId === company.id) return { ok: false, reason: 'Cannot send a contract to yourself.' };
      const rawDir = str('direction');
      const isBuyingFromTarget = rawDir === 'buy_from_player' || rawDir === 'buy_from_target';
      const itemId = str('itemId');
      const q = clamp(Math.floor(num('quality', 0)), 0, 12);
      const qty = Math.max(1, Math.floor(num('qty', 10)));
      if (!RESOURCES[itemId]) return { ok: false, reason: `Unknown item: ${itemId}` };
      const spotAtQ = getSpotPrice(s, itemId, q);
      const unitPrice = Math.max(0.05, round2(num('unitPrice', spotAtQ * (isBuyingFromTarget ? 1.01 : 0.98))));

      if (!isBuyingFromTarget) {
        if (getStock(company, itemId, q, targetId !== 'player') < qty) {
          return { ok: false, reason: `Insufficient ${itemId} Q${q} to offer.` };
        }
        const trNeed = getTransportCost(itemId, qty, true);
        if (trNeed > 0 && getStock(company, 'transport', 0) < trNeed) {
          return { ok: false, reason: `Insufficient Transport units (${trNeed} required for contract).` };
        }
      } else if (company.cash < qty * unitPrice) {
        return { ok: false, reason: 'Insufficient cash to fund contract offer.' };
      }

      if (targetId === 'player') {
        const direction = isBuyingFromTarget ? 'buy_from_player' : 'sell_to_player';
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
        ensureRelation(company, 'player').lastInteractionAtMs = nowMs;
        onNotify?.(`${company.name} sent contract ${id}: ${qty} ${RESOURCES[itemId].name} Q${q} @ $${unitPrice}.`, 'info');
        incrementOfflineAiActionCount();
        return { ok: true, summary: `Sent incoming contract ${id} to player.` };
      }

      // AI-to-AI contract
      const targetCompany = s.aiCompanies?.[targetId];
      if (!targetCompany) return { ok: false, reason: `Unknown targetCompanyId: ${targetId}` };
      if (!s.aiContracts) s.aiContracts = [];

      const pairContracts = s.aiContracts.filter(
        (c) =>
          (c.fromCompanyId === company.id && c.toCompanyId === targetId) ||
          (c.fromCompanyId === targetId && c.toCompanyId === company.id)
      );
      const recent1h = pairContracts.filter((c) => nowMs - c.createdAtMs < HOUR_MS).length;
      if (recent1h >= 2) {
        return { ok: false, reason: `Rate limit: max 2 contract offers per hour with ${targetCompany.name}.` };
      }
      const hasPendingOr10m = pairContracts.some(
        (c) => c.status === 'pending' || nowMs - c.createdAtMs < TEN_MIN_MS
      );
      if (hasPendingOr10m) {
        return { ok: false, reason: `Cooldown: pending or recent (<10m) peer contract exists with ${targetCompany.name}.` };
      }

      const id = `AICTR-${s.nextContractSeq++}`;
      const peerDir = isBuyingFromTarget ? 'buy_from_target' : 'sell_to_target';
      s.aiContracts.unshift({
        id,
        fromCompanyId: company.id,
        toCompanyId: targetId,
        direction: peerDir,
        itemId,
        quality: q,
        qty,
        unitPrice,
        status: 'pending',
        createdDay: s.day,
        createdAtMs: nowMs,
        expiresInHours: 12,
      });
      ensureRelation(company, targetId).lastInteractionAtMs = nowMs;
      incrementOfflineAiActionCount();
      onAiEvent?.(targetId, 'AI_CONTRACT_RECEIVED', { contractId: id });
      return { ok: true, summary: `Sent peer contract ${id} (${peerDir} ${qty} ${itemId} Q${q} @ $${unitPrice}) to ${targetCompany.name}.` };
    }

    case 'accept_contract': {
      const cid = str('contractId');
      const idx = s.contracts.findIndex((c) => c.id === cid && c.partnerId === company.id && c.status === 'pending_outgoing');
      if (idx >= 0) {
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
        company.memory.playerTrust = clamp(company.memory.playerTrust + 4, -100, 100);
        const rel = ensureRelation(company, 'player');
        rel.trust = company.memory.playerTrust;
        rel.dealsCompleted += 1;
        rel.lastDealDay = s.day;
        rel.lastInteractionAtMs = nowMs;
        onNotify?.(`${company.name} accepted your contract ${c.id}!`, 'good');
        incrementOfflineAiActionCount();
        return { ok: true, summary: `Accepted player contract ${cid} (+4 trust).` };
      }

      // Check AI-to-AI contracts
      const aiIdx = (s.aiContracts ?? []).findIndex(
        (c) => c.id === cid && c.toCompanyId === company.id && c.status === 'pending'
      );
      if (aiIdx < 0) return { ok: false, reason: `Pending contract ${cid} not found.` };
      const ac = s.aiContracts![aiIdx];
      const fromCompany = s.aiCompanies?.[ac.fromCompanyId];
      if (!fromCompany) return { ok: false, reason: `Originating AI company ${ac.fromCompanyId} not found.` };

      const seller = ac.direction === 'buy_from_target' ? company : fromCompany;
      const buyer = ac.direction === 'buy_from_target' ? fromCompany : company;
      const total = round2(ac.qty * ac.unitPrice);

      if (buyer.cash < total) {
        return { ok: false, reason: `${buyer.name} lacks $${total.toLocaleString()} cash to settle ${cid}.` };
      }
      const trNeed = getTransportCost(ac.itemId, ac.qty, true);
      if (trNeed > 0 && getStock(seller, 'transport', 0) < trNeed) {
        return { ok: false, reason: `${seller.name} lacks ${trNeed} Transport units for ${cid}.` };
      }
      if (getStock(seller, ac.itemId, ac.quality, true) < ac.qty) {
        return { ok: false, reason: `${seller.name} lacks ${ac.qty} ${ac.itemId} Q${ac.quality} in stock.` };
      }

      const taken = consumeStock(seller, ac.itemId, ac.qty, ac.quality, true);
      if (!taken.ok) return { ok: false, reason: `${seller.name} lacked stock for ${cid}.` };
      if (trNeed > 0) consumeStock(seller, 'transport', trNeed, 0, false);

      buyer.cash = round2(buyer.cash - total);
      seller.cash = round2(seller.cash + total);
      addStock(buyer, ac.itemId, ac.quality, ac.qty, ac.unitPrice);
      ac.status = 'completed';

      const myRel = ensureRelation(company, fromCompany.id);
      myRel.trust = clamp(myRel.trust + 4, -100, 100);
      myRel.dealsCompleted += 1;
      myRel.lastDealDay = s.day;
      myRel.lastInteractionAtMs = nowMs;

      const theirRel = ensureRelation(fromCompany, company.id);
      theirRel.trust = clamp(theirRel.trust + 4, -100, 100);
      theirRel.dealsCompleted += 1;
      theirRel.lastDealDay = s.day;
      theirRel.lastInteractionAtMs = nowMs;

      incrementOfflineAiActionCount();
      return { ok: true, summary: `Accepted peer contract ${cid} with ${fromCompany.name} (+4 trust).` };
    }

    case 'decline_contract': {
      const cid = str('contractId');
      const reason = str('reason').slice(0, 140);
      const idx = s.contracts.findIndex((c) => c.id === cid && c.partnerId === company.id && c.status === 'pending_outgoing');
      if (idx >= 0) {
        const [c] = s.contracts.splice(idx, 1);
        if (c.transportReserved && c.transportReserved > 0) {
          const unitCost = c.transportUnitCostBasis ?? (s.market.transport?.price ?? 0.37);
          const ex = s.inventory.find((l) => l.itemId === 'transport' && l.quality === 0);
          if (ex) {
            const totalQty = ex.qty + c.transportReserved;
            ex.avgCost = totalQty > 0 ? round2((ex.qty * ex.avgCost + c.transportReserved * unitCost) / totalQty) : unitCost;
            ex.qty = round2(totalQty);
          } else {
            s.inventory.push({ itemId: 'transport', quality: 0, qty: c.transportReserved, avgCost: unitCost });
          }
          c.transportReserved = 0;
          c.transportUnitCostBasis = undefined;
        }
        c.status = 'declined';
        s.contractHistory.unshift(c);
        if (s.contractHistory.length > 25) s.contractHistory.pop();
        const rel = ensureRelation(company, 'player');
        rel.dealsDeclined += 1;
        rel.lastInteractionAtMs = nowMs;
        if (reason) rel.notes = reason;
        onNotify?.(`${company.name} declined contract ${c.id}${reason ? `: ${reason}` : '.'}`, 'warn');
        return { ok: true, summary: `Declined player contract ${cid}${reason ? ` (${reason})` : ''}.` };
      }

      const aiContract = (s.aiContracts ?? []).find(
        (c) => c.id === cid && c.toCompanyId === company.id && c.status === 'pending'
      );
      if (!aiContract) return { ok: false, reason: `Pending contract ${cid} not found.` };
      aiContract.status = 'declined';

      const myRel = ensureRelation(company, aiContract.fromCompanyId);
      myRel.dealsDeclined += 1;
      myRel.lastInteractionAtMs = nowMs;
      if (reason) myRel.notes = reason;

      const peer = s.aiCompanies?.[aiContract.fromCompanyId];
      if (peer) {
        const theirRel = ensureRelation(peer, company.id);
        theirRel.dealsDeclined += 1;
        theirRel.lastInteractionAtMs = nowMs;
      }
      return { ok: true, summary: `Declined peer contract ${cid}${reason ? ` (${reason})` : ''}.` };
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
      // CMP-059: Use cumulative PATENTS_PER_QUALITY sum
      const totalPatents = company.itemPatents[itemId] ?? 0;
      let curQ = company.qualityUnlocks[itemId] ?? 0;
      let cumReq = 0;
      for (let lvl = 1; lvl <= 12; lvl++) {
        cumReq += PATENTS_PER_QUALITY[lvl] ?? 10000;
        if (totalPatents >= cumReq && curQ < lvl) curQ = lvl;
      }
      company.qualityUnlocks[itemId] = curQ;
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Applied ${qty} ${resItem} on ${itemId} (+${gained} patents, Q${curQ}).` };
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
      // CMP-060: $10,000 cost, 27h timer, max 20 trainings
      if ((ex.trainingsUsed ?? 0) >= EXEC_MAX_TRAININGS) {
        return { ok: false, reason: `${ex.name} already reached max ${EXEC_MAX_TRAININGS} trainings.` };
      }
      if ((ex.trainingHoursLeft ?? 0) > 0) {
        return { ok: false, reason: `${ex.name} is currently in training (${Math.ceil(ex.trainingHoursLeft ?? 0)}h left).` };
      }
      if (company.cash < EXEC_TRAINING_COST_USD) {
        return { ok: false, reason: `Need $${EXEC_TRAINING_COST_USD.toLocaleString()} for executive training.` };
      }
      company.cash = round2(company.cash - EXEC_TRAINING_COST_USD);
      ex.trainingHoursLeft = EXEC_TRAINING_HOURS;
      ex.trainingsUsed = (ex.trainingsUsed ?? 0) + 1;
      ex.trainingCategory = role;
      return { ok: true, summary: `Enrolled ${ex.name} (${role}) in ${EXEC_TRAINING_HOURS}h seminar ($${EXEC_TRAINING_COST_USD.toLocaleString()}).` };
    }

    case 'issue_bond': {
      // CMP-061: $5,000 increments, 0.5-2.0%/d, fixed 14d maturity, dynamic rating from debt/BV
      const principal = clamp(Math.round(num('principal', 10_000) / BOND_INCREMENT_USD) * BOND_INCREMENT_USD, BOND_INCREMENT_USD, 100_000);
      const ratePct = clamp(num('ratePct', 0.85), BOND_MIN_RATE_PCT, BOND_MAX_RATE_PCT);
      const maturityDays = BOND_MATURITY_DAYS;
      if (company.bondsIssued.length >= 3) return { ok: false, reason: 'Max 3 active bonds reached.' };
      const bv = Math.max(1, company.plots.reduce((a, p) => {
        if (!p.buildingType) return a;
        return a + Math.max(1, BUILDINGS[p.buildingType]?.constructionUnits ?? 4) * Math.max(1, p.level) * 3450;
      }, 0));
      const existingDebt = company.bondsIssued.reduce((a, b) => a + b.principal, 0);
      const ratio = (existingDebt + principal) / bv;
      const rIdx = Math.max(0, Math.min(CREDIT_RATINGS.length - 1, Math.floor(ratio * 10) + (company.cash < 5000 ? 2 : 0)));
      const rating = CREDIT_RATINGS[rIdx].rating as import('../types').CreditRating;
      company.cash = round2(company.cash + principal);
      company.bondsIssued.push({
        id: `AIBOND-${company.id}-${Date.now()}`,
        principal,
        dailyRatePct: ratePct,
        issuedDay: s.day,
        maturityCallDay: s.day + maturityDays,
        ratingAtIssue: rating,
      });
      return { ok: true, summary: `Issued $${principal.toLocaleString()} bond at ${ratePct}%/day (${rating}, ${maturityDays}d call lock).` };
    }

    case 'repay_bond': {
      if (company.bondsIssued.length === 0) return { ok: false, reason: 'No active bonds to repay.' };
      const reqId = str('bondId');
      let idx = reqId ? company.bondsIssued.findIndex((b) => b.id === reqId) : -1;
      if (reqId && idx < 0) return { ok: false, reason: `Bond ${reqId} not found.` };
      if (idx < 0) {
        idx = 0;
        for (let i = 1; i < company.bondsIssued.length; i++) {
          if (company.bondsIssued[i].dailyRatePct > company.bondsIssued[idx].dailyRatePct) idx = i;
        }
      }
      const bond = company.bondsIssued[idx];
      // CMP-062: Enforce 14-day maturity call lock
      if (s.day < bond.maturityCallDay) {
        return { ok: false, reason: `Bond ${bond.id} is locked until Day ${bond.maturityCallDay}.` };
      }
      if (company.cash < bond.principal) {
        return { ok: false, reason: `Need $${bond.principal.toLocaleString()} cash to repay bond ${bond.id}.` };
      }
      company.cash = round2(company.cash - bond.principal);
      company.bondsIssued.splice(idx, 1);
      incrementOfflineAiActionCount();
      return { ok: true, summary: `Repaid bond ${bond.id} ($${bond.principal.toLocaleString()}, freed 1 bond slot).` };
    }

    case 'send_dm': {
      const targetId = str('targetCompanyId') || 'player';
      const message = str('message').slice(0, 420);
      if (!message) return { ok: false, reason: 'Empty message.' };
      if (targetId === company.id) return { ok: false, reason: 'Cannot DM yourself.' };

      if (targetId === 'player') {
        s.partnerMessages.push({
          id: `MSG-${s.nextMsgSeq++}`,
          partnerId: company.id,
          sender: 'partner',
          text: message,
          day: s.day,
          hour: Math.floor(s.hour),
        });
        if (s.partnerMessages.length > 120) s.partnerMessages = s.partnerMessages.slice(-120);
        ensureRelation(company, 'player').lastInteractionAtMs = nowMs;
        onNotify?.(`DM from ${company.name}: ${message.slice(0, 72)}`, 'info');
        return { ok: true, summary: 'Sent DM to player.' };
      }

      const targetCompany = s.aiCompanies?.[targetId];
      if (!targetCompany) return { ok: false, reason: `Unknown targetCompanyId: ${targetId}` };
      if (!s.aiPeerMessages) s.aiPeerMessages = [];
      const recent1h = s.aiPeerMessages.filter(
        (m) =>
          nowMs - m.timestampMs < HOUR_MS &&
          ((m.fromCompanyId === company.id && m.toCompanyId === targetId) ||
            (m.fromCompanyId === targetId && m.toCompanyId === company.id))
      ).length;
      if (recent1h >= 2) {
        return { ok: false, reason: `Rate limit: max 2 DMs per hour with ${targetCompany.name}.` };
      }

      s.aiPeerMessages.push({
        id: `AIDM-${s.nextMsgSeq++}`,
        fromCompanyId: company.id,
        toCompanyId: targetId,
        text: message,
        day: s.day,
        hour: Math.floor(s.hour),
        timestampMs: nowMs,
      });
      if (s.aiPeerMessages.length > 120) s.aiPeerMessages = s.aiPeerMessages.slice(-120);
      ensureRelation(company, targetId).lastInteractionAtMs = nowMs;
      onAiEvent?.(targetId, 'AI_DM_RECEIVED', { dmText: message });
      return { ok: true, summary: `Sent peer DM to ${targetCompany.name}.` };
    }

    case 'update_long_term_plan': {
      const goal = str('currentGoal').slice(0, 260);
      if (goal) company.memory.currentGoal = goal;
      if (Array.isArray(args.planSteps)) {
        company.memory.planSteps = args.planSteps.map((x) => String(x).slice(0, 140)).slice(0, 10);
      }
      if (typeof args.playerTrustDelta === 'number' && Number.isFinite(args.playerTrustDelta)) {
        const delta = clamp(Math.round(args.playerTrustDelta), -20, 20);
        company.memory.playerTrust = clamp(company.memory.playerTrust + delta, -100, 100);
        ensureRelation(company, 'player').trust = company.memory.playerTrust;
      }
      const notes = str('notesToSelf').slice(0, 320);
      if (notes) company.memory.notesToSelf = notes;

      const horizonHours = clamp(Math.round(num('horizonHours', company.memory.strategicPlan?.horizonHours ?? 4) * 10) / 10, 2, 6);
      const rawPhase = str('phase') as AiStrategicPhase;
      const phase: AiStrategicPhase = VALID_PHASES.includes(rawPhase)
        ? rawPhase
        : company.memory.strategicPlan?.phase ?? 'optimization';

      const milestones: AiStrategicMilestone[] = Array.isArray(args.milestones)
        ? args.milestones
            .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
            .slice(0, 10)
            .map((m, idx) => {
              const st = String(m.status ?? 'pending');
              const validSt: AiStrategicMilestone['status'] =
                st === 'in_progress' || st === 'done' || st === 'blocked' ? st : 'pending';
              return {
                id: typeof m.id === 'string' && m.id ? m.id.slice(0, 24) : `M${idx + 1}`,
                action: String(m.action ?? '').slice(0, 160),
                targetMetric: String(m.targetMetric ?? '').slice(0, 100),
                status: validSt,
              };
            })
        : company.memory.strategicPlan?.milestones ?? [];

      const preferredPartners = Array.isArray(args.preferredPartners)
        ? args.preferredPartners.map((p) => String(p).trim()).filter(Boolean).slice(0, 6)
        : company.memory.strategicPlan?.preferredPartners ?? ['player'];

      const fallbackAction =
        str('fallbackAction').slice(0, 140) ||
        company.memory.strategicPlan?.fallbackAction ||
        'Produce specialty goods and trade surplus on Exchange';
      const reasoningSummary =
        str('reasoningSummary').slice(0, 420) ||
        company.memory.strategicPlan?.reasoningSummary;
      const optionsConsidered = Array.isArray(args.optionsConsidered)
        ? args.optionsConsidered.map((x) => String(x).slice(0, 160)).filter(Boolean).slice(0, 5)
        : company.memory.strategicPlan?.optionsConsidered;

      company.memory.strategicPlan = {
        currentGoal: company.memory.currentGoal,
        horizonHours,
        createdAtMs: nowMs,
        nextReviewAtMs: nowMs + horizonHours * HOUR_MS,
        phase,
        milestones,
        preferredPartners,
        fallbackAction,
        reasoningSummary,
        optionsConsidered,
      };

      if (Array.isArray(args.partnerTrustUpdates)) {
        for (const upd of args.partnerTrustUpdates.slice(0, 8)) {
          if (!upd || typeof upd !== 'object') continue;
          const u = upd as Record<string, unknown>;
          const pid = typeof u.partnerId === 'string' ? u.partnerId.trim() : '';
          if (!pid || pid === company.id) continue;
          const rel = ensureRelation(company, pid);
          if (typeof u.trustDelta === 'number' && Number.isFinite(u.trustDelta)) {
            const delta = clamp(Math.round(u.trustDelta), -20, 20);
            rel.trust = clamp(rel.trust + delta, -100, 100);
            if (pid === 'player') company.memory.playerTrust = rel.trust;
          }
          if (typeof u.notes === 'string' && u.notes.trim()) {
            rel.notes = u.notes.trim().slice(0, 160);
          }
          if (u.activeAgreement && typeof u.activeAgreement === 'object') {
            const ag = u.activeAgreement as Record<string, unknown>;
            if (typeof ag.itemId === 'string' && RESOURCES[ag.itemId]) {
              const agreement: AiPartnerAgreement = {
                direction: ag.direction === 'sell' ? 'sell' : 'buy',
                itemId: ag.itemId,
                quality: clamp(Math.floor(Number(ag.quality ?? 0)), 0, 12),
                targetQtyPerDay: Math.max(1, Math.round(Number(ag.targetQtyPerDay ?? 10))),
                targetPriceVsSpotPct: clamp(Number(ag.targetPriceVsSpotPct ?? 0), -25, 25),
                expiresDay: typeof ag.expiresDay === 'number' ? Math.round(ag.expiresDay) : undefined,
                summary: String(ag.summary ?? '').slice(0, 120),
              };
              rel.activeAgreement = agreement;
            }
          }
        }
      }

      return {
        ok: true,
        summary: `Updated ${horizonHours}h strategic plan (${phase}); next review in ${horizonHours}h.`,
      };
    }

    default:
      return { ok: false, reason: `Unknown tool: ${toolName}` };
  }
}
