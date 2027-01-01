import {
  AVERAGE_SALARY,
  BASE_ROBOT_COST,
  BUILDINGS,
  ECONOMY_PHASE_META,
  EXCHANGE_MARKET_FEE_RATE,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  RESOURCES,
} from '../data/catalog';
import {
  AI_MAX_QUEUE_HOURS,
  estimateRetailUnitsPerHour,
  getAiAoPct,
  getAiCompanyValue,
  getAiEffectiveHourlyWage,
  getCompanyValue,
  getConstructionBreakdown,
  getMaxQueueHours,
  getMinRobotQuality,
  getRequiredRobotsCount,
  getSpotPrice,
  getTransportCost,
} from '../sim/engine';
import { getLiveExchangeState, hasLiveExchangeState } from '../sim/liveExchange';
import type { GameState, ResourceId } from '../types';
import {
  buildBuildingTypeDossier,
  buildStockMap,
  computeOwnedInputUsageMap,
  getCompanyFocusItems,
  getSpecialtyBuildingIndex,
  getStockFromMap,
  type BuildingRecipeDossier,
  type BuildingRetailItemDossier,
  type BuildingTypeDossier,
} from './buildingLibrary';
import { getCompanyStrategyProfile } from './routeSimulator';
import {
  DEFAULT_AI_BATCH_SIZE,
  type AiCompanyState,
  type AiStrategicMilestone,
  type AiStrategicPhase,
} from './types';

export type { BuildingRecipeDossier, BuildingRetailItemDossier, BuildingTypeDossier };

export interface EvaluatedContractView {
  id: string;
  source: 'player' | 'ai_peer';
  fromId: string;
  isPlayer: boolean;
  direction: 'buy_from_partner' | 'sell_to_partner';
  rawDirection: string;
  itemId: string;
  quality: number;
  qty: number;
  unitPrice: number;
  spotPriceAtQ: number;
  exchangeNetAfterFeeAndTransport: number;
  vsSpotPct: number;
  transportNeed: number;
  transportOwned: number;
  cashRequired: number;
  stockRequired: number;
  canExecute: boolean;
  blockerReason?: string;
  partnerTrust: number;
  verdictHint: 'win_win' | 'fair' | 'loss_vs_exchange' | 'blocked';
}

export interface PlotRunCostQuote {
  qty: number;
  wageCost: number;
  inputsBuyCostIfMissing: number;
  totalCashRequired: number;
  totalProductionCost: number;
  unitCost: number;
  affordableNow: boolean;
  inputsNeeded: Record<string, number>;
  missingToBuy?: Record<string, number>;
  // Omitted strictly when intendedUse === 'internal_input'
  estExchangeNetRev?: number;
  estProfitIfSold?: number;
  estMarginPct?: number;
}

export interface CompactDurationShortcut {
  qty: number;
  totalCashRequired: number;
  affordableNow: boolean;
  estProfitIfSold?: number;
}

export type RecipeRunQuoteSet = Record<
  string,
  {
    intendedUse: 'internal_input' | 'sellable_good';
    cost2h: CompactDurationShortcut;
    cost4h: PlotRunCostQuote;
    cost6h: CompactDurationShortcut;
  }
>;

export interface PlotInstanceView {
  index: number;
  buildingType: string | null;
  level: number;
  status: string;
  isEmpty: boolean;
  isIdle: boolean;
  remH: number;
  queueLen: number;
  queueHoursUsed: number;
  queueHoursFree: number;
  abundancePct?: number;
  hasRobots: boolean;
  robotsInstalled?: boolean;
  robotsRequired?: number;
  minRobotQ?: number;
  robotsCount?: number;
  robotsQuality?: number;
  effectiveSpeedMult?: number;
  effectiveWagePerHr?: number;
  upgradeCost?: number;
  upgradeTimeHrs?: number;
  upgradeAffordable?: boolean;
  upgradeCashGap?: number;
  robotsCost?: number;
  robotsAffordable?: boolean;
  activeOutput?: string;
  activeQuality?: number;
  activeQty?: number;
  retailItem?: string;
  retailQuality?: number;
  retailRemaining?: number;
  retailUnitPrice?: number;
  /** References top-level idleRunQuotes[quoteKey] — ZERO duplication across identical idle plots! */
  quoteKey?: string;
  /** Exact queued/running slots: [slotIdx, recipeId, quality, hrs, status, source] */
  qSlots?: Array<[number, string, number, number, string, string]>;
}

export interface ActiveForecastJob {
  plotIndex: number;
  buildingType: string;
  kind: 'production' | 'queued_production' | 'retail';
  itemId: string;
  quality: number;
  qty: number;
  hoursLeft: number;
  etaHoursFromNow: number;
  finishesWithin8h: boolean;
  intendedUse: 'internal_input' | 'sellable_good';
  estExchangeNetRev?: number;
  estProfitIfSold?: number;
}

export interface ActiveForecast8h {
  horizonHours: number;
  activeJobs: ActiveForecastJob[];
  finishingOutputs: Record<string, number>;
  totalProjectedSellRev8h: number;
  totalProjectedSellProfit8h: number;
  note: string;
}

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
    maxQueueHours: number;
    debt: number;
    creditRemaining: number;
    bondSlotsLeft: number;
    transportOwned: number;
    currentGoal: string;
    planSteps: string[];
    playerTrust: number;
    notesToSelf: string;
    lastDecisions: string[];
  };
  planningSummary: {
    totalPlots: number;
    idlePlotIndices: number[];
    emptyPlotIndices: number[];
    busyPlotIndices: number[];
    totalHourlyWageIfAllActive: number;
    totalBuyingPowerWithDebt: number;
    uniqueOwnedBuildingTypes: string[];
    nextUpgradeTargets: Array<{
      plotIndex: number;
      buildingType: string;
      targetLevel: number;
      cost: number;
      affordableNow: boolean;
      cashGap: number;
    }>;
    topOwnedRecipes: Array<{
      buildingType: string;
      recipeId: string;
      intendedUse: 'internal_input' | 'sellable_good';
      unitCostLv1: number;
      estProfitPerHrLv1?: number;
      estMarginPct?: number;
      canRun1BatchFromStock: boolean;
    }>;
  };
  /** Exact 8-hour ground-truth projection of ONLY currently active production & retail orders. */
  activeForecast8h: ActiveForecast8h;
  /** Deduplicated full building catalog keyed ONCE per OWNED buildingType. */
  buildingCatalog: Record<string, BuildingTypeDossier>;
  /** Deduplicated exact cost2h/cost4h/cost6h quotes keyed ONCE per unique IDLE (buildingType@L{level}{R?}). */
  idleRunQuotes: Record<string, RecipeRunQuoteSet>;
  /** Lightweight index of unowned specialty buildings available on-demand via lookup_building_library. */
  buildingLibraryAvailable: {
    count: number;
    buildingTypes: Array<{ id: string; name: string; category: string }>;
    hint: string;
  };
  /** Lean per-plot instance state referencing idleRunQuotes[quoteKey] when idle. */
  plots: PlotInstanceView[];
  inventory: Array<{ item: string; q: number; qty: number; avg: number }>;
  prices: Record<string, number>;
  marketOpportunities: Array<{
    itemId: string;
    quality: number;
    spotPrice: number;
    exchangeSellerNet: number;
    retailSpotAt108Pct?: number;
    estRetailUnitsPerHr?: number;
    speedPct?: number;
  }>;
  /** All pending incoming contracts (player + AI peers) pre-scored with exact Exchange comparison. */
  evaluatedContracts: EvaluatedContractView[];
  /** Outgoing offers sent BY this company (awaiting partner response). */
  outgoingContracts: Array<{
    id: string;
    toId: string;
    dir: string;
    item: string;
    q: number;
    qty: number;
    price: number;
    status: string;
  }>;
  ecosystemPeers: Array<{
    id: string;
    name: string;
    isPlayer: boolean;
    specialty: string;
    companyValue: number;
    sellsItems: string[];
    buysItems: string[];
    trust: number;
    dealsCompleted: number;
    dealsDeclined: number;
    activeAgreementSummary?: string;
  }>;
  recentDms: Array<{ from: string; text: string }>;
  olderDmMemory?: {
    omittedMessageCount: number;
    summaryLines: string[];
    note: string;
  };
  recentPeerDms: Array<{ fromId: string; toId: string; text: string }>;
  strategicContext: {
    strategicPlan: {
      phase: AiStrategicPhase;
      horizonHours: number;
      remainingMinutesUntilNextReview: number;
      milestones: AiStrategicMilestone[];
      preferredPartners: string[];
      fallbackAction: string;
    };
    recentFailures: string[];
    qualityUnlocks: Record<string, number>;
  };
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function evaluateContract(
  s: GameState,
  company: AiCompanyState,
  stockMap: Map<string, number>,
  trOwned: number,
  trSpot: number,
  params: {
    id: string;
    source: 'player' | 'ai_peer';
    fromId: string;
    isPlayer: boolean;
    companyIsSelling: boolean;
    rawDirection: string;
    itemId: ResourceId;
    quality: number;
    qty: number;
    unitPrice: number;
  }
): EvaluatedContractView {
  const { id, source, fromId, isPlayer, companyIsSelling, rawDirection, itemId, quality, qty, unitPrice } = params;
  const spotAtQ = getSpotPrice(s, itemId, quality);
  const trNeed = companyIsSelling ? getTransportCost(itemId, qty, true) : 0;
  const contractTrPerUnit = qty > 0 ? (getTransportCost(itemId, qty, true) * trSpot) / qty : 0;
  const exchTrPerUnit = qty > 0 ? (getTransportCost(itemId, qty, false) * trSpot) / qty : 0;
  const exchangeNet = round2(Math.max(0, spotAtQ * (1 - EXCHANGE_MARKET_FEE_RATE) - exchTrPerUnit));
  const vsSpotPct = round2(((unitPrice - spotAtQ) / Math.max(0.01, spotAtQ)) * 100);

  const cashRequired = companyIsSelling ? 0 : round2(qty * unitPrice);
  const stockRequired = companyIsSelling ? qty : 0;
  const stockHave = getStockFromMap(stockMap, itemId, quality);
  let minQHave = 0;
  for (const lot of company.inventory) {
    if (lot.itemId === itemId && lot.quality >= quality && lot.qty > 0) minQHave += lot.qty;
  }

  let canExecute = true;
  let blockerReason: string | undefined;
  if (companyIsSelling) {
    if (minQHave < qty) {
      canExecute = false;
      blockerReason = `Need ${qty} ${itemId} >=Q${quality} (have ${Math.floor(minQHave)})`;
    } else if (trNeed > 0 && trOwned < trNeed) {
      canExecute = false;
      blockerReason = `Need ${trNeed} transport (have ${trOwned})`;
    } else if (stockHave < qty && source === 'ai_peer') {
      canExecute = false;
      blockerReason = `Need ${qty} ${itemId} Q${quality} exact (have ${Math.floor(stockHave)})`;
    }
  } else {
    if (company.cash < cashRequired) {
      canExecute = false;
      blockerReason = `Need $${cashRequired.toLocaleString()} cash`;
    }
  }

  const rel = company.memory.partnerRelations?.[fromId];
  const trust = rel?.trust ?? (isPlayer ? company.memory.playerTrust : 0);

  let verdictHint: EvaluatedContractView['verdictHint'];
  if (!canExecute) {
    verdictHint = 'blocked';
  } else if (companyIsSelling) {
    const netReceived = unitPrice - contractTrPerUnit;
    const minAccept =
      trust >= 60 ? exchangeNet * 0.985 : trust >= 0 ? exchangeNet : exchangeNet * 1.02;
    if (netReceived >= exchangeNet && unitPrice <= spotAtQ) {
      verdictHint = 'win_win';
    } else if (netReceived >= minAccept) {
      verdictHint = 'fair';
    } else {
      verdictHint = 'loss_vs_exchange';
    }
  } else {
    const maxPay =
      trust >= 60 ? spotAtQ * 1.015 : trust >= 0 ? spotAtQ : spotAtQ * 0.98;
    if (unitPrice <= spotAtQ && unitPrice - contractTrPerUnit >= exchangeNet) {
      verdictHint = 'win_win';
    } else if (unitPrice <= maxPay) {
      verdictHint = 'fair';
    } else {
      verdictHint = 'loss_vs_exchange';
    }
  }

  return {
    id,
    source,
    fromId,
    isPlayer,
    direction: companyIsSelling ? 'sell_to_partner' : 'buy_from_partner',
    rawDirection,
    itemId,
    quality,
    qty,
    unitPrice,
    spotPriceAtQ: spotAtQ,
    exchangeNetAfterFeeAndTransport: exchangeNet,
    vsSpotPct,
    transportNeed: trNeed,
    transportOwned: trOwned,
    cashRequired,
    stockRequired,
    canExecute,
    blockerReason,
    partnerTrust: trust,
    verdictHint,
  };
}

export function buildCompactAiSnapshot(s: GameState, company: AiCompanyState): CompactAiSnapshot {
  const stockMap = buildStockMap(company);
  const trOwned = Math.floor(getStockFromMap(stockMap, 'transport'));
  const trSpot = getSpotPrice(s, 'transport', 0);
  const aoPct = getAiAoPct(company);
  const maxQueueHours = Math.max(AI_MAX_QUEUE_HOURS, Math.min(48, getMaxQueueHours(company.playerLevel)));

  // 1-hop specialty item neighborhood (focused, never dumping all 153 items unnecessarily)
  const focusItems = getCompanyFocusItems(company);

  // Group owned plots by unique buildingType (ZERO repetition across plots of the same type!)
  const ownedPlotsByType = new Map<string, number[]>();
  for (const p of company.plots) {
    if (!p.buildingType || !BUILDINGS[p.buildingType]) continue;
    const list = ownedPlotsByType.get(p.buildingType) ?? [];
    list.push(p.index);
    ownedPlotsByType.set(p.buildingType, list);
  }

  // Compute owned downstream input usage once so intermediate materials omit standalone sell profit everywhere
  const ownedInputUsage = computeOwnedInputUsageMap(company);

  // Deduplicated FULL buildingCatalog: ONLY owned building types (zero unowned bloat upfront!)
  const buildingCatalog: Record<string, BuildingTypeDossier> = {};
  for (const [bType, indices] of ownedPlotsByType.entries()) {
    const dossier = buildBuildingTypeDossier(
      s,
      company,
      bType,
      indices,
      focusItems,
      stockMap,
      trSpot,
      ownedInputUsage
    );
    if (dossier) buildingCatalog[bType] = dossier;
  }

  // Lightweight index of UNOWNED specialty buildings available on-demand via lookup_building_library
  const unownedLibrary = getSpecialtyBuildingIndex(company)
    .filter((entry) => !entry.owned)
    .map(({ id, name, category }) => ({ id, name, category }));
  const buildingLibraryAvailable = {
    count: unownedLibrary.length,
    buildingTypes: unownedLibrary,
    hint:
      unownedLibrary.length > 0
        ? 'Unowned specialty building specs are NOT preloaded. Call lookup_building_library(buildingTypes=[...]) ONLY when considering constructing or planning one.'
        : 'All curated specialty building types are already owned and present in buildingCatalog.',
  };

  // Collect exact (itemId, quality) price keys needed for catalog, inventory, and contracts
  const relevantItems = new Set<ResourceId>([...CORE_MATERIALS, ...focusItems]);
  const relevantQualities = new Map<ResourceId, Set<number>>();
  const addItemQ = (id: ResourceId, q: number) => {
    if (!RESOURCES[id] || NON_EXCHANGEABLE_ITEMS.has(id)) return;
    relevantItems.add(id);
    if (!relevantQualities.has(id)) relevantQualities.set(id, new Set([0]));
    relevantQualities.get(id)!.add(Math.max(0, Math.min(12, Math.floor(q))));
  };

  for (const id of relevantItems) addItemQ(id, 0);
  for (const lot of company.inventory) {
    if (lot.qty > 0) addItemQ(lot.itemId, lot.quality);
  }
  for (const [itemId, qUnlock] of Object.entries(company.qualityUnlocks)) {
    if (qUnlock > 0) addItemQ(itemId, qUnlock);
  }
  for (const dossier of Object.values(buildingCatalog)) {
    for (const r of dossier.recipes) {
      addItemQ(r.outputId, 0);
      for (const inp of r.inputs) addItemQ(inp.itemId, 0);
    }
    if (dossier.sellsItems) {
      for (const sid of dossier.sellsItems) addItemQ(sid, 0);
    }
  }
  for (const c of s.contracts) {
    if (c.partnerId === company.id) addItemQ(c.itemId, c.quality);
  }
  for (const c of s.aiContracts ?? []) {
    if (c.fromCompanyId === company.id || c.toCompanyId === company.id) {
      addItemQ(c.itemId, c.quality);
    }
  }

  const prices: Record<string, number> = {};
  for (const id of relevantItems) {
    if (!RESOURCES[id] || NON_EXCHANGEABLE_ITEMS.has(id)) continue;
    const qs = Array.from(relevantQualities.get(id) ?? [0]).sort((a, b) => a - b);
    for (const q of qs) {
      const p = getSpotPrice(s, id, q);
      if (q === 0) prices[id] = p;
      else prices[`${id}@Q${q}`] = p;
    }
  }

  const relevantModifiers = s.activeModifiers
    .filter((m) => relevantItems.has(m.itemId))
    .slice(0, 6)
    .map((m) => ({ itemId: m.itemId, speedPct: m.speedModifierPct }));

  // Build lean per-plot instance list (referencing buildingCatalog[buildingType])
  const plots: PlotInstanceView[] = [];
  const idlePlotIndices: number[] = [];
  const emptyPlotIndices: number[] = [];
  const busyPlotIndices: number[] = [];
  const upgradeCandidates: CompactAiSnapshot['planningSummary']['nextUpgradeTargets'] = [];
  let totalHourlyWageIfAllActive = 0;

  const activeJobs: ActiveForecastJob[] = [];
  const finishingOutputs: Record<string, number> = {};
  const idleRunQuotes: Record<string, RecipeRunQuoteSet> = {};
  let totalProjectedSellRev8h = 0;
  let totalProjectedSellProfit8h = 0;

  for (const p of company.plots) {
    if (!p.buildingType || !BUILDINGS[p.buildingType]) {
      emptyPlotIndices.push(p.index);
      plots.push({
        index: p.index,
        buildingType: null,
        level: 0,
        status: 'empty',
        isEmpty: true,
        isIdle: false,
        remH: 0,
        queueLen: 0,
        queueHoursUsed: 0,
        queueHoursFree: maxQueueHours,
        hasRobots: false,
      });
      continue;
    }

    const def = BUILDINGS[p.buildingType];
    const cu = Math.max(1, def.constructionUnits ?? 4);
    const nextLv = p.level + 1;
    const upgradeCost = Math.round(cu * 3450 * Math.pow(nextLv, 1.05));
    const upgradeTimeHrs = round2(Math.max(1, (def.buildTimeHrs ?? 2) * nextLv * 0.75));
    const upgradeCashGap = Math.max(0, Math.round(upgradeCost - company.cash));
    const abMult = def.hasAbundance && typeof p.abundance === 'number' ? Math.max(0.25, p.abundance) : 1;
    const effectiveSpeedMult = round2(Math.max(1, p.level) * abMult);
    const effectiveWagePerHr = round2(getAiEffectiveHourlyWage(company, p));
    totalHourlyWageIfAllActive = round2(totalHourlyWageIfAllActive + effectiveWagePerHr);

    const robotsRequired = def.eligibleForRobots ? getRequiredRobotsCount(p.buildingType, Math.max(1, p.level)) : undefined;
    const minRobotQ = def.eligibleForRobots ? getMinRobotQuality(Math.max(1, p.level)) : undefined;
    const robotsCost =
      def.eligibleForRobots && !p.robotsInstalled && !p.hasRobots && !p.robotInstall && robotsRequired !== undefined && minRobotQ !== undefined
        ? Math.round(robotsRequired * getSpotPrice(s, 'robots', minRobotQ))
        : undefined;

    let queueHoursUsed = 0;
    let status = 'idle';
    let remH = 0;
    let activeOutput: string | undefined;
    let activeQuality: number | undefined;
    let activeQty: number | undefined;
    let retailItem: string | undefined;
    let retailQuality: number | undefined;
    let retailRemaining: number | undefined;
    let retailUnitPrice: number | undefined;

    const pushProdForecast = (
      ord: NonNullable<typeof p.production>,
      kind: 'production' | 'queued_production',
      startOffsetHrs: number
    ): number => {
      const remB = Math.max(0, ord.batchesTotal - ord.batchesDone);
      const hrsLeft = Math.max(0, round2(remB * ord.hoursPerBatch - ord.hoursElapsed));
      const eta = round2(startOffsetHrs + hrsLeft);
      const qty = Math.max(
        1,
        Math.round(
          ord.isUnitScaled && ord.targetUnits
            ? ord.targetUnits
            : ord.targetUnits ?? (def.recipes.find((r) => r.id === ord.recipeId)?.outputQty ?? 1) * remB
        )
      );
      const usedInOwned = (ownedInputUsage.get(ord.outputId) ?? []).filter(
        (entry) => entry !== `${p.buildingType}:${ord.recipeId}`
      );
      const isInternalInput = usedInOwned.length > 0;
      const finishesWithin8h = eta <= 8.01;
      const job: ActiveForecastJob = {
        plotIndex: p.index,
        buildingType: p.buildingType!,
        kind,
        itemId: ord.outputId,
        quality: ord.quality,
        qty,
        hoursLeft: hrsLeft,
        etaHoursFromNow: eta,
        finishesWithin8h,
        intendedUse: isInternalInput ? 'internal_input' : 'sellable_good',
      };
      if (finishesWithin8h) {
        const key = ord.quality > 0 ? `${ord.outputId}@Q${ord.quality}` : ord.outputId;
        finishingOutputs[key] = (finishingOutputs[key] ?? 0) + qty;
        if (!isInternalInput) {
          const outSpot = getSpotPrice(s, ord.outputId, ord.quality);
          const outNonExch = NON_EXCHANGEABLE_ITEMS.has(ord.outputId);
          const trPerUnit = outNonExch ? 0 : (getTransportCost(ord.outputId, qty, false) * trSpot) / Math.max(1, qty);
          const estRev = round2(Math.max(0, outSpot * (outNonExch ? 1 : 1 - EXCHANGE_MARKET_FEE_RATE) - trPerUnit) * qty);
          const estCost = round2((ord.unitCostEstimate ?? 0) * qty);
          const estProf = round2(estRev - estCost);
          job.estExchangeNetRev = estRev;
          job.estProfitIfSold = estProf;
          totalProjectedSellRev8h = round2(totalProjectedSellRev8h + estRev);
          totalProjectedSellProfit8h = round2(totalProjectedSellProfit8h + estProf);
        }
      }
      activeJobs.push(job);
      return eta;
    };

    if (p.construction) {
      status = p.construction.kind;
      remH = Math.max(0, round2(p.construction.hoursTotal - p.construction.hoursElapsed));
      const postQ = (p.productionQueue ?? []).reduce(
        (sum, qOrd) => sum + Math.max(0, qOrd.batchesTotal * qOrd.hoursPerBatch),
        0
      );
      queueHoursUsed = round2(remH + postQ);
    } else if (p.production) {
      status = `prod:${p.production.outputId}`;
      const remB = Math.max(0, p.production.batchesTotal - p.production.batchesDone);
      remH = Math.max(0, round2(remB * p.production.hoursPerBatch - p.production.hoursElapsed));
      activeOutput = p.production.outputId;
      activeQuality = p.production.quality;
      activeQty = p.production.targetUnits;
      let offset = pushProdForecast(p.production, 'production', 0);
      for (const qOrd of p.productionQueue ?? []) {
        offset = pushProdForecast(qOrd, 'queued_production', offset);
      }
      queueHoursUsed = round2(offset);
    } else if (p.retail) {
      status = `retail:${p.retail.itemId}`;
      const rateHr = Math.max(0.05, estimateRetailUnitsPerHour(s, Math.max(1, p.level), p.retail.itemId, p.retail.quality, p.retail.unitPrice));
      const estHrsLeft = round2(p.retail.qtyRemaining / rateHr);
      const unitsIn8h = Math.min(p.retail.qtyRemaining, Math.round(rateHr * 8));
      const estRev8h = round2(unitsIn8h * p.retail.unitPrice);
      const estCost8h = round2(unitsIn8h * (p.retail.unitCostBasis ?? getSpotPrice(s, p.retail.itemId, p.retail.quality)) + effectiveWagePerHr * Math.min(8, estHrsLeft));
      const estProf8h = round2(estRev8h - estCost8h);
      remH = estHrsLeft;
      retailItem = p.retail.itemId;
      retailQuality = p.retail.quality;
      retailRemaining = p.retail.qtyRemaining;
      retailUnitPrice = p.retail.unitPrice;
      activeJobs.push({
        plotIndex: p.index,
        buildingType: p.buildingType,
        kind: 'retail',
        itemId: p.retail.itemId,
        quality: p.retail.quality,
        qty: p.retail.qtyRemaining,
        hoursLeft: estHrsLeft,
        etaHoursFromNow: estHrsLeft,
        finishesWithin8h: estHrsLeft <= 8.01,
        intendedUse: 'sellable_good',
        estExchangeNetRev: estRev8h,
        estProfitIfSold: estProf8h,
      });
      totalProjectedSellRev8h = round2(totalProjectedSellRev8h + estRev8h);
      totalProjectedSellProfit8h = round2(totalProjectedSellProfit8h + estProf8h);
    }

    const isIdle = !p.construction && !p.production && !p.retail && (def.recipes.length > 0 || Boolean(def.isRetail));
    if (isIdle) idlePlotIndices.push(p.index);
    else busyPlotIndices.push(p.index);

    const maxLv = typeof def.maxLevel === 'number' && Number.isFinite(def.maxLevel) ? def.maxLevel : Infinity;
    if (nextLv <= maxLv && !p.construction) {
      upgradeCandidates.push({
        plotIndex: p.index,
        buildingType: p.buildingType,
        targetLevel: nextLv,
        cost: upgradeCost,
        affordableNow: company.cash >= upgradeCost,
        cashGap: upgradeCashGap,
      });
    }

    const view: PlotInstanceView = {
      index: p.index,
      buildingType: p.buildingType,
      level: p.level,
      status,
      isEmpty: false,
      isIdle,
      remH,
      queueLen: p.productionQueue?.length ?? 0,
      queueHoursUsed,
      queueHoursFree: Math.max(0, round2(maxQueueHours - queueHoursUsed)),
      hasRobots: Boolean(p.hasRobots),
      effectiveSpeedMult,
      effectiveWagePerHr,
      upgradeCost,
      upgradeTimeHrs,
      upgradeAffordable: company.cash >= upgradeCost,
      upgradeCashGap,
    };
    if (p.robotsInstalled) view.robotsInstalled = true;
    if (robotsRequired !== undefined) view.robotsRequired = robotsRequired;
    if (minRobotQ !== undefined) view.minRobotQ = minRobotQ;
    if (typeof p.robotsCount === 'number' && p.robotsCount > 0) view.robotsCount = p.robotsCount;
    if (typeof p.robotsQuality === 'number') view.robotsQuality = p.robotsQuality;
    if (typeof p.abundance === 'number') view.abundancePct = Math.round(p.abundance * 100);
    if (robotsCost !== undefined) {
      view.robotsCost = robotsCost;
      view.robotsAffordable = company.cash >= robotsCost;
    }
    if (activeOutput !== undefined) view.activeOutput = activeOutput;
    if (activeQuality !== undefined) view.activeQuality = activeQuality;
    if (activeQty !== undefined) view.activeQty = activeQty;
    if (retailItem !== undefined) view.retailItem = retailItem;
    if (retailQuality !== undefined) view.retailQuality = retailQuality;
    if (retailRemaining !== undefined) view.retailRemaining = retailRemaining;
    if (retailUnitPrice !== undefined) view.retailUnitPrice = retailUnitPrice;
    if (Array.isArray(p.productionQueue) && p.productionQueue.length > 0) {
      view.qSlots = p.productionQueue.map((qOrd, idx) => [
        idx,
        qOrd.recipeId,
        qOrd.quality,
        round2(Math.max(0.1, qOrd.batchesTotal * qOrd.hoursPerBatch)),
        qOrd.status ?? 'committed',
        qOrd.source ?? 'daily_plan',
      ]);
    }

    // Compute exact cost2h/cost4h/cost6h quotes ONCE per unique idle (buildingType@L{level}{R?}) — zero duplication across plots!
    if (isIdle && def.recipes.length > 0) {
      const lv = Math.max(1, p.level);
      const quoteKey = `${p.buildingType}@L${lv}${p.hasRobots ? 'R' : ''}`;
      view.quoteKey = quoteKey;
      if (!idleRunQuotes[quoteKey]) {
        const robotMult = p.hasRobots ? 0.97 : 1;
        const targets: RecipeRunQuoteSet = {};
        const quoteRun = (r: (typeof def.recipes)[number], hrs: number, isInternalInput: boolean): PlotRunCostQuote => {
          const cap = p.buildingType === 'launch_pad' ? 30 : Infinity;
          const ratePerHrAtLv = (r.outputQty / Math.max(0.05, r.hoursPerBatch)) * lv;
          const qty = Math.min(cap, Math.max(1, Math.round(ratePerHrAtLv * hrs)));
          const ratio = qty / Math.max(0.01, r.outputQty);
          const actualHrs = (r.hoursPerBatch / lv) * ratio;
          const wageCost = Math.max(1, Math.round(getAiEffectiveHourlyWage(company, p) * actualHrs));
          let inputsBuyCostIfMissing = 0;
          let totalInputValue = 0;
          const inputsNeeded: Record<string, number> = {};
          const missingToBuy: Record<string, number> = {};
          let hasMissing = false;
          for (const inp of r.inputs) {
            const need =
              p.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
                ? Math.max(1, Math.ceil(qty * 0.125))
                : Math.max(1, Math.ceil(inp.qty * ratio));
            inputsNeeded[inp.itemId] = need;
            const have = Math.floor(getStockFromMap(stockMap, inp.itemId));
            const missing = Math.max(0, need - have);
            const sp0 = getSpotPrice(s, inp.itemId, 0);
            if (missing > 0) {
              hasMissing = true;
              missingToBuy[inp.itemId] = missing;
              inputsBuyCostIfMissing += round2(missing * sp0);
            }
            totalInputValue += round2(need * sp0);
          }
          const totalCashRequired = round2(wageCost + inputsBuyCostIfMissing);
          const totalProductionCost = round2(wageCost + totalInputValue);
          const unitCost = round2(totalProductionCost / Math.max(1, qty));
          const quote: PlotRunCostQuote = {
            qty,
            wageCost,
            inputsBuyCostIfMissing: round2(inputsBuyCostIfMissing),
            totalCashRequired,
            totalProductionCost,
            unitCost,
            affordableNow: company.cash >= totalCashRequired,
            inputsNeeded,
          };
          if (hasMissing) quote.missingToBuy = missingToBuy;
          if (!isInternalInput) {
            const outSpotQ0 = getSpotPrice(s, r.outputId, 0);
            const outNonExch = NON_EXCHANGEABLE_ITEMS.has(r.outputId);
            const trPerUnit = outNonExch
              ? 0
              : (getTransportCost(r.outputId, qty, false) * trSpot) / Math.max(1, qty);
            const netPerUnit = outNonExch ? outSpotQ0 : Math.max(0, outSpotQ0 * (1 - EXCHANGE_MARKET_FEE_RATE) - trPerUnit);
            const estExchangeNetRev = round2(netPerUnit * qty);
            const estProfitIfSold = round2(estExchangeNetRev - totalProductionCost);
            quote.estExchangeNetRev = estExchangeNetRev;
            quote.estProfitIfSold = estProfitIfSold;
            quote.estMarginPct = estExchangeNetRev > 0 ? round2((estProfitIfSold / estExchangeNetRev) * 100) : 0;
          }
          return quote;
        };
        for (const r of def.recipes) {
          const usedInOwned = (ownedInputUsage.get(r.outputId) ?? []).filter(
            (entry) => entry !== `${p.buildingType}:${r.id}`
          );
          const isInternalInput = usedInOwned.length > 0;
          const q2 = quoteRun(r, 2, isInternalInput);
          const q4 = quoteRun(r, 4, isInternalInput);
          const q6 = quoteRun(r, 6, isInternalInput);
          const c2: CompactDurationShortcut = { qty: q2.qty, totalCashRequired: q2.totalCashRequired, affordableNow: q2.affordableNow };
          const c6: CompactDurationShortcut = { qty: q6.qty, totalCashRequired: q6.totalCashRequired, affordableNow: q6.affordableNow };
          if (!isInternalInput) {
            c2.estProfitIfSold = q2.estProfitIfSold;
            c6.estProfitIfSold = q6.estProfitIfSold;
          }
          targets[r.id] = {
            intendedUse: isInternalInput ? 'internal_input' : 'sellable_good',
            cost2h: c2,
            cost4h: q4,
            cost6h: c6,
          };
        }
        idleRunQuotes[quoteKey] = targets;
      }
    }
    plots.push(view);
  }

  const activeForecast8h: ActiveForecast8h = {
    horizonHours: 8,
    activeJobs,
    finishingOutputs,
    totalProjectedSellRev8h,
    totalProjectedSellProfit8h,
    note:
      activeJobs.length === 0
        ? 'No active production or retail jobs are currently running; projected 8h profit from active jobs is $0.'
        : 'Computed strictly from currently running production, queued jobs, and retail. Never promise items, quantities, or profit outside activeForecast8h + inventory.',
  };

  // Rank next upgrade targets (never filter out unaffordable ones—show exact cashGap!)
  upgradeCandidates.sort((a, b) => a.cost - b.cost);

  // Rank top profitable recipes across all OWNED building types (never hidden by cash limit; internal inputs omit sell profit!)
  const topOwnedRecipes: CompactAiSnapshot['planningSummary']['topOwnedRecipes'] = [];
  for (const bType of ownedPlotsByType.keys()) {
    const dossier = buildingCatalog[bType];
    if (!dossier) continue;
    for (const r of dossier.recipes) {
      const missing = r.inputs.filter((inp) => inp.deficitPerBatch > 0);
      const entry: CompactAiSnapshot['planningSummary']['topOwnedRecipes'][number] = {
        buildingType: bType,
        recipeId: r.recipeId,
        intendedUse: r.intendedUse,
        unitCostLv1: r.unitCostLv1,
        canRun1BatchFromStock: missing.length === 0,
      };
      if (r.intendedUse === 'sellable_good') {
        entry.estProfitPerHrLv1 = r.estProfitPerHrLv1;
        entry.estMarginPct = r.estMarginPct;
      }
      topOwnedRecipes.push(entry);
    }
  }
  topOwnedRecipes.sort((a, b) => {
    const aSell = a.intendedUse === 'sellable_good' ? 1 : 0;
    const bSell = b.intendedUse === 'sellable_good' ? 1 : 0;
    if (aSell !== bSell) return bSell - aSell;
    if (aSell === 1) return (b.estProfitPerHrLv1 ?? 0) - (a.estProfitPerHrLv1 ?? 0);
    return a.unitCostLv1 - b.unitCostLv1;
  });

  // Top 5 market opportunities across specialty focus items & unlocked qualities
  const retailSellable = new Set<string>();
  for (const bType of ownedPlotsByType.keys()) {
    const def = BUILDINGS[bType];
    if (def?.isRetail && def.sellsItems) {
      for (const id of def.sellsItems) retailSellable.add(id);
    }
  }
  const oppCandidates: CompactAiSnapshot['marketOpportunities'] = [];
  for (const itemId of focusItems) {
    if (!RESOURCES[itemId]) continue;
    const maxQ = company.qualityUnlocks[itemId] ?? 0;
    const q = maxQ;
    const spotPrice = getSpotPrice(s, itemId, q);
    const exchTr = getTransportCost(itemId, 10, false) / 10;
    const exchangeSellerNet = NON_EXCHANGEABLE_ITEMS.has(itemId)
      ? spotPrice
      : round2(Math.max(0, spotPrice * (1 - EXCHANGE_MARKET_FEE_RATE) - exchTr * trSpot));
    const mod = s.activeModifiers.find((m) => m.itemId === itemId);
    const opp: CompactAiSnapshot['marketOpportunities'][number] = {
      itemId,
      quality: q,
      spotPrice,
      exchangeSellerNet,
      speedPct: mod?.speedModifierPct,
    };
    if (retailSellable.has(itemId)) {
      const rPrice = round2(spotPrice * 1.08);
      opp.retailSpotAt108Pct = rPrice;
      opp.estRetailUnitsPerHr = estimateRetailUnitsPerHour(s, 1, itemId, q, rPrice);
    }
    oppCandidates.push(opp);
  }
  oppCandidates.sort((a, b) => b.exchangeSellerNet - a.exchangeSellerNet);
  const marketOpportunities = oppCandidates.slice(0, 6);

  const inventory = company.inventory
    .filter((l) => l.qty > 0)
    .slice(0, 28)
    .map((l) => ({
      item: l.itemId,
      q: l.quality,
      qty: Math.round(l.qty),
      avg: round2(l.avgCost),
    }));

  const outgoingContracts: CompactAiSnapshot['outgoingContracts'] = [];
  for (const c of s.contracts) {
    if (c.partnerId === company.id && c.status !== 'pending_outgoing') {
      outgoingContracts.push({
        id: c.id,
        toId: 'player',
        dir: c.direction,
        item: c.itemId,
        q: c.quality,
        qty: c.qty,
        price: c.unitPrice,
        status: c.status,
      });
    }
  }
  for (const c of s.aiContracts ?? []) {
    if (c.fromCompanyId === company.id && c.status === 'pending') {
      outgoingContracts.push({
        id: c.id,
        toId: c.toCompanyId,
        dir: c.direction,
        item: c.itemId,
        q: c.quality,
        qty: c.qty,
        price: c.unitPrice,
        status: c.status,
      });
    }
  }

  // Pre-score all pending contracts targeted at this company
  const evaluatedContracts: EvaluatedContractView[] = [];
  for (const c of s.contracts) {
    if (c.partnerId !== company.id || c.status !== 'pending_outgoing') continue;
    evaluatedContracts.push(
      evaluateContract(s, company, stockMap, trOwned, trSpot, {
        id: c.id,
        source: 'player',
        fromId: 'player',
        isPlayer: true,
        companyIsSelling: c.direction === 'sell_to_player',
        rawDirection: c.direction,
        itemId: c.itemId,
        quality: c.quality,
        qty: c.qty,
        unitPrice: c.unitPrice,
      })
    );
  }
  for (const c of s.aiContracts ?? []) {
    if (c.toCompanyId !== company.id || c.status !== 'pending') continue;
    evaluatedContracts.push(
      evaluateContract(s, company, stockMap, trOwned, trSpot, {
        id: c.id,
        source: 'ai_peer',
        fromId: c.fromCompanyId,
        isPlayer: false,
        companyIsSelling: c.direction === 'buy_from_target',
        rawDirection: c.direction,
        itemId: c.itemId,
        quality: c.quality,
        qty: c.qty,
        unitPrice: c.unitPrice,
      })
    );
  }

  // Ecosystem Peers: player + top complementary/connected AI companies (capped to 7 total)
  const ecosystemPeers: CompactAiSnapshot['ecosystemPeers'] = [];
  const playerRel = company.memory.partnerRelations?.player;
  const playerProduces = Array.from(
    new Set(
      s.plots
        .filter((p) => p.buildingType)
        .flatMap((p) => BUILDINGS[p.buildingType!]?.recipes.slice(0, 2).map((r) => r.outputId) ?? [])
    )
  ).slice(0, 4);
  ecosystemPeers.push({
    id: 'player',
    name: s.companyName,
    isPlayer: true,
    specialty: 'Player Conglomerate',
    companyValue: getCompanyValue(s),
    sellsItems: playerProduces,
    buysItems: [],
    trust: playerRel?.trust ?? company.memory.playerTrust,
    dealsCompleted: playerRel?.dealsCompleted ?? 0,
    dealsDeclined: playerRel?.dealsDeclined ?? 0,
    activeAgreementSummary: playerRel?.activeAgreement?.summary,
  });

  if (s.aiCompanies) {
    const scoredPeers = Object.values(s.aiCompanies)
      .filter((peer) => peer.id !== company.id)
      .map((peer) => {
        const peerCatalog = PARTNERS.find((p) => p.id === peer.id);
        const rel = company.memory.partnerRelations?.[peer.id];
        const sells = (peerCatalog?.producesItems ?? peer.preferredItems).slice(0, 4);
        const buys = (peerCatalog?.needsItems ?? []).slice(0, 4);
        const overlap =
          sells.filter((id) => focusItems.has(id)).length +
          buys.filter((id) => focusItems.has(id)).length;
        const score = overlap * 10 + (rel?.dealsCompleted ?? 0) * 5 + (rel?.trust ?? 0);
        return { peer, rel, sells, buys, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    for (const { peer, rel, sells, buys } of scoredPeers) {
      ecosystemPeers.push({
        id: peer.id,
        name: peer.name,
        isPlayer: false,
        specialty: peer.specialty,
        companyValue: getAiCompanyValue(s, peer),
        sellsItems: sells,
        buysItems: buys,
        trust: rel?.trust ?? 0,
        dealsCompleted: rel?.dealsCompleted ?? 0,
        dealsDeclined: rel?.dealsDeclined ?? 0,
        activeAgreementSummary: rel?.activeAgreement?.summary,
      });
    }
  }

  const allPartnerDms = s.partnerMessages.filter((m) => m.partnerId === company.id);
  const RECENT_DM_WINDOW = 14;
  const recentDms = allPartnerDms
    .slice(-RECENT_DM_WINDOW)
    .map((m) => ({
      from: m.sender === 'player' ? 'player' : company.name,
      text: m.text.slice(0, 220),
    }));

  let olderDmMemory: CompactAiSnapshot['olderDmMemory'];
  if (allPartnerDms.length > RECENT_DM_WINDOW) {
    const older = allPartnerDms.slice(0, -RECENT_DM_WINDOW);
    const keyRegex = /(\d[\d,.]*\s*(?:k|m|%|h|hr|hrs|hour|hours|day|days|\$)?|\$|price|deal|contract|agree|promise|supply|daily|seed|discount|spot|deliver|order|trust|offer|buy|sell)/i;
    const scored = older.map((m, idx) => {
      const txt = m.text.replace(/\s+/g, ' ').trim();
      const score = (keyRegex.test(txt) ? 2 : 0) + (/\d/.test(txt) ? 2 : 0) + (m.sender === 'player' ? 1 : 0);
      return { idx, m, txt, score };
    });
    const picked = scored
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.idx - a.idx))
      .slice(0, 8)
      .sort((a, b) => a.idx - b.idx)
      .map(({ m, txt }) => `${m.sender === 'player' ? 'Player' : company.name} (D${m.day}): ${txt.slice(0, 110)}${txt.length > 110 ? '…' : ''}`);
    olderDmMemory = {
      omittedMessageCount: older.length,
      summaryLines: picked,
      note: 'Key excerpts from earlier conversation before the last 14 recentDms turns.',
    };
  }

  const recentPeerDms = (s.aiPeerMessages ?? [])
    .filter((m) => m.fromCompanyId === company.id || m.toCompanyId === company.id)
    .slice(-5)
    .map((m) => ({
      fromId: m.fromCompanyId,
      toId: m.toCompanyId,
      text: m.text.slice(0, 180),
    }));

  const cv = getAiCompanyValue(s, company);
  const debt = company.bondsIssued.reduce((a, b) => a + b.principal, 0);
  const bondSlotsLeft = Math.max(0, 3 - company.bondsIssued.length);
  const creditRemaining = bondSlotsLeft > 0 ? Math.max(0, Math.round(cv * 0.5 - debt)) : 0;

  const plan = company.memory.strategicPlan;
  const nowMs = Date.now();
  const remMin = plan ? Math.max(0, Math.round((plan.nextReviewAtMs - nowMs) / 60_000)) : 0;
  const recentFailures = company.decisionLog
    .filter((d) => !d.ok)
    .slice(0, 4)
    .map((d) => `${d.action}: ${d.rationale}`.slice(0, 140));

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
      companyValue: cv,
      playerLevel: company.playerLevel,
      maxQueueHours,
      debt: Math.round(debt),
      creditRemaining,
      bondSlotsLeft,
      transportOwned: trOwned,
      currentGoal: company.memory.currentGoal,
      planSteps: company.memory.planSteps.slice(0, 6),
      playerTrust: company.memory.playerTrust,
      notesToSelf: company.memory.notesToSelf.slice(0, 220),
      lastDecisions: company.memory.lastDecisions.slice(0, 6),
    },
    planningSummary: {
      totalPlots: plots.length,
      idlePlotIndices,
      emptyPlotIndices,
      busyPlotIndices,
      totalHourlyWageIfAllActive,
      totalBuyingPowerWithDebt: Math.round(company.cash) + creditRemaining,
      uniqueOwnedBuildingTypes: Array.from(ownedPlotsByType.keys()),
      nextUpgradeTargets: upgradeCandidates.slice(0, 6),
      topOwnedRecipes: topOwnedRecipes.slice(0, 10),
    },
    activeForecast8h,
    buildingCatalog,
    idleRunQuotes,
    buildingLibraryAvailable,
    plots,
    inventory,
    prices,
    marketOpportunities,
    evaluatedContracts,
    outgoingContracts: outgoingContracts.slice(0, 8),
    ecosystemPeers,
    recentDms,
    ...(olderDmMemory ? { olderDmMemory } : {}),
    recentPeerDms,
    strategicContext: {
      strategicPlan: {
        phase: plan?.phase ?? 'optimization',
        horizonHours: plan?.horizonHours ?? 4,
        remainingMinutesUntilNextReview: remMin,
        milestones: plan?.milestones ?? [],
        preferredPartners: plan?.preferredPartners ?? ['player'],
        fallbackAction: plan?.fallbackAction ?? 'Keep every plot active and trade surplus above Exchange net',
      },
      recentFailures,
      qualityUnlocks: company.qualityUnlocks,
    },
  };
}

export function isGemma4Model(model?: string): boolean {
  return typeof model === 'string' && model.startsWith('gemma-4-');
}

function getHoursUntilNextPhaseShift(s: GameState): number {
  const curWeekHr = ((Math.max(1, s.day) - 1) % 7) * 24 + (s.hour ?? 0);
  const fri15 = 4 * 24 + 15;
  let diff = fri15 - curWeekHr;
  if (diff <= 0) diff += 7 * 24;
  return round2(diff);
}

function buildActiveDisruptionTuples(s: GameState): Array<[string, string, number]> {
  const d = s.activeDisruption;
  if (!d || s.totalHours >= d.endsTotalHours) return [];
  const parts: string[] = [];
  if (d.transportMult && d.transportMult !== 1) parts.push(`${Math.round((d.transportMult - 1) * 100)}% tr`);
  if (d.prodSpeedMult && d.prodSpeedMult !== 1) parts.push(`${Math.round((d.prodSpeedMult - 1) * 100)}% spd`);
  if (d.retailSpeedMult && d.retailSpeedMult !== 1) parts.push(`${Math.round((d.retailSpeedMult - 1) * 100)}% ret`);
  if (d.priceMult && d.priceMult !== 1) parts.push(`${Math.round((d.priceMult - 1) * 100)}% px`);
  const rem = Math.max(0, round2(d.endsTotalHours - s.totalHours));
  return [[d.templateId || d.id, parts.join(' ') || d.title, rem]];
}

function buildStandingOrdersSummary(s: GameState): { count: number; nextDueHrs: number } | undefined {
  const list = s.standingOrders?.filter((o) => o.enabled !== false) ?? [];
  if (list.length === 0) return undefined;
  const hrsLeft = Math.max(0, round2(24 - (s.hour ?? 0)));
  return { count: list.length, nextDueHrs: hrsLeft };
}

function buildBuildingValue(company: AiCompanyState): number {
  let bv = 0;
  for (const p of company.plots) {
    if (!p.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def) continue;
    bv += Math.max(1, p.level) * 3450 * Math.max(1, def.constructionUnits ?? 4);
  }
  return Math.round(bv);
}

/**
 * Unified canonical tuple-encoded snapshot builder (ZERO per-request legend object!).
 * Uses one canonical key dictionary matching UNIFIED_PLANNER_SYSTEM_PROMPT:
 * cash, cv, bv, debt, ao, maxQ, phase, phaseMult, ev, inv, plots, qk, fc, ctr, dms, mem, qPlan, lib
 */
export function buildUnifiedCompactSnapshot(
  s: GameState,
  company: AiCompanyState
): Record<string, unknown> {
  const full = buildCompactAiSnapshot(s, company);
  const ao = getAiAoPct(company);
  const bv = buildBuildingValue(company);
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const ev = buildActiveDisruptionTuples(s);
  const so = buildStandingOrdersSummary(s);

  // Deduplicated owned building catalog using tight tuple rows
  const cat: Record<string, unknown> = {};
  const plotLevelByIdx = new Map<number, number>();
  for (const p of full.plots) plotLevelByIdx.set(p.index, p.level);

  for (const [bType, d] of Object.entries(full.buildingCatalog)) {
    const entry: Record<string, unknown> = {
      p: d.ownedPlotIndices,
      lv: d.ownedPlotIndices.map((idx) => plotLevelByIdx.get(idx) ?? 1),
      w1: round2(d.baseWagePerHrLv1),
      bC: Math.round(d.buildCostUsd),
      bH: round2(d.buildTimeHrs),
    };
    if (d.hasAbundance) entry.ab = 1;
    if (d.eligibleForRobots) entry.rob = 1;
    if (d.maxLevel !== null && d.maxLevel !== undefined) entry.mLv = d.maxLevel;
    if (d.recipes.length > 0) {
      entry.r = d.recipes.map((r) => [
        r.recipeId,
        r.outputId,
        Math.round(r.outputQty),
        round2(r.hoursPerBatchLv1),
        round2(r.unitsPerHrLv1),
        round2(r.unitCostLv1),
        r.intendedUse === 'internal_input' ? 'i' : 's',
        r.intendedUse === 'sellable_good' ? Math.round(r.estProfitPerHrLv1 ?? 0) : null,
        r.inputs.map((inp) => [inp.itemId, Math.round(inp.qtyPerBatch), Math.round(inp.deficitPerBatch)]),
      ]);
    }
    if (d.retailCatalog && d.retailCatalog.length > 0) {
      entry.ret = d.retailCatalog.map((it) => [
        it.itemId,
        round2(it.spotQ0),
        Math.floor(it.stockOwned),
        round2(it.estUnitsPerHrLv1At105Pct),
        Math.round(it.estProfitPerHrLv1At105Pct),
      ]);
    }
    cat[bType] = entry;
  }

  // Deduplicated idle run quotes (h2/h4/h6 compact tuples)
  const qk: Record<string, unknown> = {};
  for (const [quoteKey, set] of Object.entries(full.idleRunQuotes)) {
    const rMap: Record<string, unknown> = {};
    for (const [rid, q] of Object.entries(set)) {
      const c4 = q.cost4h;
      const isSell = q.intendedUse === 'sellable_good';
      const obj: Record<string, unknown> = {
        u: isSell ? 's' : 'i',
        h2: [Math.round(q.cost2h.qty), Math.round(q.cost2h.totalCashRequired), q.cost2h.affordableNow ? 1 : 0, isSell ? Math.round(q.cost2h.estProfitIfSold ?? 0) : null],
        h4: [Math.round(c4.qty), Math.round(c4.totalCashRequired), c4.affordableNow ? 1 : 0, Math.round(c4.wageCost), Math.round(c4.inputsBuyCostIfMissing), round2(c4.unitCost), isSell ? Math.round(c4.estProfitIfSold ?? 0) : null],
        h6: [Math.round(q.cost6h.qty), Math.round(q.cost6h.totalCashRequired), q.cost6h.affordableNow ? 1 : 0, isSell ? Math.round(q.cost6h.estProfitIfSold ?? 0) : null],
      };
      if (c4.missingToBuy && Object.keys(c4.missingToBuy).length > 0) {
        obj.m4 = c4.missingToBuy;
      }
      rMap[rid] = obj;
    }
    qk[quoteKey] = rMap;
  }

  // Header-first tuple arrays (TASK-08)
  const plots: unknown[] = [
    'i,bldg,lv,r,state,runItem,hrsLeft,qLen,qHrs,qk,qSlots,rob',
    ...full.plots.map((p) => [
      p.index,
      p.buildingType,
      p.level,
      p.hasRobots ? 1 : 0,
      p.status,
      p.activeOutput ?? p.retailItem ?? '',
      round2(p.remH),
      p.queueLen,
      round2(p.queueHoursUsed),
      p.quoteKey ?? '',
      p.qSlots ?? [],
      p.robotsRequired !== undefined ? [p.robotsRequired, p.minRobotQ ?? 0, p.robotsCount ?? 0] : '',
    ]),
  ];

  const inv: unknown[] = [
    'id,q,qty,avg',
    ...full.inventory.map((l) => [l.item, l.q, Math.round(l.qty), round2(l.avg)]),
  ];

  const fc: unknown[] = [
    'i,item,q,qty,hrsLeft,estProfit',
    ...full.activeForecast8h.activeJobs.map((j) => [
      j.plotIndex,
      j.itemId,
      j.quality,
      Math.round(j.qty),
      round2(j.hoursLeft),
      j.intendedUse === 'sellable_good' ? Math.round(j.estProfitIfSold ?? 0) : null,
    ]),
  ];

  const ctr: unknown[] = [
    'id,dir,item,q,qty,price,exchNet,verdict',
    ...full.evaluatedContracts.map((c) => [
      c.id,
      c.direction === 'buy_from_partner' ? 'buy' : 'sell',
      c.itemId,
      c.quality,
      Math.round(c.qty),
      round2(c.unitPrice),
      round2(c.exchangeNetAfterFeeAndTransport),
      c.verdictHint,
    ]),
  ];

  // Daily 24h queue plan summary
  let totalQueuedSlots = 0;
  let totalQueuedHrs = 0;
  let tentativeSlots = 0;
  let committedSlots = 0;
  let dmOverrides = 0;
  for (const p of company.plots) {
    for (const qOrd of p.productionQueue ?? []) {
      totalQueuedSlots += 1;
      totalQueuedHrs = round2(totalQueuedHrs + qOrd.batchesTotal * qOrd.hoursPerBatch);
      if (qOrd.status === 'tentative') tentativeSlots += 1;
      else committedSlots += 1;
      if (qOrd.source === 'dm_override') dmOverrides += 1;
    }
  }
  const qPlan = {
    slots: totalQueuedSlots,
    hrs: totalQueuedHrs,
    committed: committedSlots,
    tentative: tentativeSlots,
    dmOverrides,
  };

  // 24h Supply-Chain BOM & Make-vs-Buy Matrix (compact header-first tuples)
  const trSpot = getSpotPrice(s, 'transport', 0);
  const bomMap = new Map<string, {
    item: string;
    stock: number;
    need24: number;
    out24: number;
    makeC: number | null;
    buyC: number;
    hrsNeededPerUnit: number;
  }>();
  const ensureBom = (itemId: ResourceId) => {
    let row = bomMap.get(itemId);
    if (!row) {
      let stock = 0;
      for (const lot of company.inventory) {
        if (lot.itemId === itemId) stock += lot.qty;
      }
      row = {
        item: itemId,
        stock: Math.round(stock),
        need24: 0,
        out24: 0,
        makeC: null,
        buyC: round2(getSpotPrice(s, itemId, 0)),
        hrsNeededPerUnit: 0,
      };
      bomMap.set(itemId, row);
    }
    return row;
  };
  for (const p of company.plots) {
    if (!p.buildingType || p.construction || p.retail) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def || def.recipes.length === 0) continue;
    const lv = Math.max(1, p.level);
    const abMult = def.hasAbundance && typeof p.abundance === 'number' ? Math.max(0.1, p.abundance) : 1;
    const wageHr = getAiEffectiveHourlyWage(company, p);
    let bestRec = def.recipes[0];
    let bestProfHr = -Infinity;
    for (const r of def.recipes) {
      const hrs = Math.max(0.05, r.hoursPerBatch / (lv * abMult));
      const inpCost = r.inputs.reduce((sum, inp) => sum + inp.qty * getSpotPrice(s, inp.itemId, 0), 0);
      const outSpot = getSpotPrice(s, r.outputId, 0);
      const trUnit = NON_EXCHANGEABLE_ITEMS.has(r.outputId) ? 0 : (getTransportCost(r.outputId, r.outputQty, false) * trSpot) / Math.max(1, r.outputQty);
      const netRev = Math.max(0, outSpot * (NON_EXCHANGEABLE_ITEMS.has(r.outputId) ? 1 : 1 - EXCHANGE_MARKET_FEE_RATE) - trUnit) * r.outputQty;
      const profHr = (netRev - inpCost - wageHr * hrs) / hrs;
      if (profHr > bestProfHr) {
        bestProfHr = profHr;
        bestRec = r;
      }
      // Track internal make cost & 24h capacity for every producible item
      const unitMakeCost = round2((inpCost + wageHr * hrs) / Math.max(1, r.outputQty));
      const uPerHr = r.outputQty / hrs;
      const outRow = ensureBom(r.outputId);
      outRow.out24 += Math.round(uPerHr * 24);
      if (outRow.makeC === null || unitMakeCost < outRow.makeC) {
        outRow.makeC = unitMakeCost;
        outRow.hrsNeededPerUnit = 1 / Math.max(0.01, uPerHr);
      }
    }
    // Add 24h input demand from this plot's top profit/hr recipe
    const bestHrs = Math.max(0.05, bestRec.hoursPerBatch / (lv * abMult));
    const batches24 = 24 / bestHrs;
    for (const inp of bestRec.inputs) {
      const inRow = ensureBom(inp.itemId);
      inRow.need24 += Math.round(inp.qty * batches24);
    }
  }
  const bomEntries = Array.from(bomMap.values())
    .filter((r) => r.need24 > 0 || r.stock > 0)
    .sort((a, b) => (b.need24 - b.stock) - (a.need24 - a.stock) || b.need24 - a.need24)
    .slice(0, 10)
    .map((r) => {
      const deficit = Math.max(0, r.need24 - r.stock);
      let route: 'OK' | 'BUY' | 'MAKE' | 'SPLIT' = 'OK';
      let hrsMake = 0;
      if (deficit > 0) {
        if (r.makeC === null || r.out24 <= 0 || r.buyC <= r.makeC * 1.03) {
          route = 'BUY';
        } else if (r.out24 >= deficit) {
          route = 'MAKE';
          hrsMake = Math.min(24, round2(deficit * r.hrsNeededPerUnit));
        } else {
          route = 'SPLIT';
          hrsMake = 24;
        }
      }
      return [r.item, r.stock, r.need24, r.out24, r.makeC, r.buyC, route, hrsMake];
    });
  const bom: unknown[] = ['item,stock,need24,out24,makeC,buyC,route,hrsMake', ...bomEntries];

  // Building Upgrade & Robot ROI Matrix (matches upgrade_building & install_robots costs in tools.ts)
  const upgCandidates: Array<{ paybackSort: number; row: unknown[] }> = [];
  for (const p of company.plots) {
    if (!p.buildingType || !BUILDINGS[p.buildingType]) continue;
    const def = BUILDINGS[p.buildingType];
    const lv = Math.max(1, p.level);
    const nextLv = lv + 1;
    const maxLv = typeof def.maxLevel === 'number' && Number.isFinite(def.maxLevel) ? def.maxLevel : Infinity;
    if (nextLv > maxLv || p.construction) continue;

    const mult = nextLv <= 2 ? 1 : nextLv - 1;
    const bd = getConstructionBreakdown(s, p.buildingType, nextLv);
    const costUsd = Math.round(bd.marketCostUsd);
    const hrs = round2(Math.max(0.5, (def.buildTimeHrs ?? 2) * mult));
    const abMult = def.hasAbundance && typeof p.abundance === 'number' ? Math.max(0.1, p.abundance) : 1;
    const wageHr = getAiEffectiveHourlyWage(company, p);

    let gainProfHr = 0;
    if (def.recipes.length > 0) {
      let bestProfHr = -Infinity;
      for (const r of def.recipes) {
        const recHrs = Math.max(0.05, r.hoursPerBatch / (lv * abMult * Math.max(0.25, phaseMeta.prodMult)));
        const inpCost = r.inputs.reduce((sum, inp) => sum + inp.qty * getSpotPrice(s, inp.itemId, 0), 0);
        const outSpot = getSpotPrice(s, r.outputId, 0);
        const trUnit = NON_EXCHANGEABLE_ITEMS.has(r.outputId)
          ? 0
          : (getTransportCost(r.outputId, r.outputQty, false) * trSpot) / Math.max(1, r.outputQty);
        const netRev = Math.max(0, outSpot * (NON_EXCHANGEABLE_ITEMS.has(r.outputId) ? 1 : 1 - EXCHANGE_MARKET_FEE_RATE) - trUnit) * r.outputQty;
        const profHr = (netRev - inpCost - wageHr * recHrs) / recHrs;
        if (profHr > bestProfHr) bestProfHr = profHr;
      }
      gainProfHr = bestProfHr > 0 ? round2(bestProfHr / lv) : 0;
    } else if (def.isRetail) {
      const catEntry = full.buildingCatalog[p.buildingType];
      const topRet = catEntry?.retailCatalog?.[0];
      if (topRet && topRet.estProfitPerHrLv1At105Pct > 0) {
        gainProfHr = round2(topRet.estProfitPerHrLv1At105Pct * Math.max(0.25, phaseMeta.retailMult ?? 1));
      }
    }

    const paybackH = gainProfHr > 0.01 ? round2(costUsd / gainProfHr) : 0;
    const idle = !p.construction && !p.production && !p.retail ? 1 : 0;
    const afford = company.cash >= costUsd ? 1 : 0;
    const eligibleRob = Boolean(def.eligibleForRobots && !p.robotsInstalled && !p.hasRobots && !p.robotInstall);
    const reqRobQty = eligibleRob ? getRequiredRobotsCount(p.buildingType, lv) : 0;
    const reqRobMinQ = eligibleRob ? getMinRobotQuality(lv) : 0;
    const robCost = eligibleRob ? Math.round(reqRobQty * getSpotPrice(s, 'robots', reqRobMinQ)) : 0;
    const robSaveHr = eligibleRob ? wageHr * 0.03 : 0;
    const robPaybackH = eligibleRob && robSaveHr > 0.01 ? round2(robCost / robSaveHr) : 0;

    upgCandidates.push({
      paybackSort: paybackH > 0 ? paybackH : 999999 + costUsd * 0.001,
      row: [p.index, p.buildingType, lv, nextLv, costUsd, hrs, gainProfHr, paybackH, idle, afford, robCost, robPaybackH],
    });
  }
  upgCandidates.sort((a, b) => a.paybackSort - b.paybackSort);
  const upg: unknown[] = [
    'i,bldg,lv,nextLv,costUsd,hrs,gainProfHr,paybackH,idle,afford,robCost,robPaybackH',
    ...upgCandidates.slice(0, 8).map((x) => x.row),
  ];

  // Empty-Plot Expansion ROI Matrix (matches build_building cost & buildTimeHrs in tools.ts)
  const expCandidates: Array<{ paybackSort: number; row: unknown[] }> = [];
  if (full.planningSummary.emptyPlotIndices.length > 0) {
    const ownedSet = new Set(full.planningSummary.uniqueOwnedBuildingTypes);
    const hasBank = ownedSet.has('bank');
    const candidateIds = new Set<string>(ownedSet);
    // Add high-synergy unowned buildings that produce inputs we need or match our preferred items
    const wantedItems = new Set<string>([...company.preferredItems]);
    for (const r of bomEntries) wantedItems.add(String(r[0]));
    for (const [bId, bDef] of Object.entries(BUILDINGS)) {
      if (!bDef || bDef.maxLevel === 0) continue;
      if (bId === 'bank' && hasBank) continue;
      if (bDef.recipes.some((rec) => wantedItems.has(rec.outputId))) {
        candidateIds.add(bId);
      } else if (bDef.isRetail && bDef.sellsItems?.some((sid) => wantedItems.has(sid))) {
        candidateIds.add(bId);
      }
    }
    const baseWageLv1Mult = 1 + ao / 100;
    for (const bId of candidateIds) {
      const bDef = BUILDINGS[bId];
      if (!bDef) continue;
      if (bId === 'bank' && hasBank) continue;
      if (bDef.recipes.length === 0 && !bDef.isRetail) continue;
      const bd = getConstructionBreakdown(s, bId, 1);
      const costUsd = Math.round(bd.marketCostUsd);
      const buildHrs = round2(Math.max(0.5, bDef.buildTimeHrs ?? 2));
      const rem24h = round2(Math.max(0, 24 - buildHrs));
      const wageHrLv1 = (bDef.wagePerHr ?? 0) * baseWageLv1Mult;
      let bestProfHr = 0;
      if (bDef.recipes.length > 0) {
        let maxP = -Infinity;
        for (const r of bDef.recipes) {
          const recHrs = Math.max(0.05, r.hoursPerBatch / Math.max(0.25, phaseMeta.prodMult));
          const inpCost = r.inputs.reduce((sum, inp) => sum + inp.qty * getSpotPrice(s, inp.itemId, 0), 0);
          const outSpot = getSpotPrice(s, r.outputId, 0);
          const trUnit = NON_EXCHANGEABLE_ITEMS.has(r.outputId)
            ? 0
            : (getTransportCost(r.outputId, r.outputQty, false) * trSpot) / Math.max(1, r.outputQty);
          const netRev = Math.max(0, outSpot * (NON_EXCHANGEABLE_ITEMS.has(r.outputId) ? 1 : 1 - EXCHANGE_MARKET_FEE_RATE) - trUnit) * r.outputQty;
          const profHr = (netRev - inpCost - wageHrLv1 * recHrs) / recHrs;
          if (profHr > maxP) maxP = profHr;
        }
        bestProfHr = maxP > 0 ? round2(maxP) : 0;
      } else if (bDef.isRetail && bDef.sellsItems && bDef.sellsItems.length > 0) {
        let maxRet = 0;
        for (const sid of bDef.sellsItems.slice(0, 4)) {
          const sp = getSpotPrice(s, sid, 0);
          const rPrice = sp * 1.05;
          const uHr = estimateRetailUnitsPerHour(s, 1, sid, 0, rPrice) * Math.max(0.25, phaseMeta.retailMult ?? 1);
          const profHr = uHr * (rPrice - sp) - wageHrLv1;
          if (profHr > maxRet) maxRet = profHr;
        }
        bestProfHr = maxRet > 0 ? round2(maxRet) : 0;
      }
      const paybackH = bestProfHr > 0.01 ? round2(costUsd / bestProfHr) : 0;
      const afford = company.cash >= costUsd ? 1 : 0;
      expCandidates.push({
        paybackSort: paybackH > 0 ? paybackH : 999999 + costUsd * 0.001,
        row: [bId, costUsd, buildHrs, rem24h, bestProfHr, paybackH, afford],
      });
    }
    expCandidates.sort((a, b) => a.paybackSort - b.paybackSort);
  }
  const exp: unknown[] = [
    'bldg,costUsd,hrs,rem24h,profHrLv1,paybackH,afford',
    ...expCandidates.slice(0, 6).map((x) => x.row),
  ];

  // Compact prices rounded <= 2 decimals
  const px: Record<string, number> = {};
  for (const [k, v] of Object.entries(full.prices)) px[k] = round2(v);

  // Compact live exchange depth tuples for company-relevant items: [itemId, quality, openAskQty, waitingDemandQty, vol24h]
  const mkt: Array<[string, number, number, number, number]> = [];
  if (hasLiveExchangeState(s)) {
    const lex = getLiveExchangeState(s);
    const relevantItemQs = new Map<string, Set<number>>();
    const addRelQ = (itemId: string, q: number) => {
      if (!RESOURCES[itemId] || NON_EXCHANGEABLE_ITEMS.has(itemId)) return;
      if (!relevantItemQs.has(itemId)) relevantItemQs.set(itemId, new Set([0]));
      relevantItemQs.get(itemId)!.add(Math.max(0, Math.min(12, Math.floor(q))));
    };
    for (const id of company.preferredItems) addRelQ(id, company.qualityUnlocks[id] ?? 0);
    for (const l of full.inventory) addRelQ(l.item, l.q);
    for (const d of Object.values(full.buildingCatalog)) {
      for (const r of d.recipes) {
        addRelQ(r.outputId, company.qualityUnlocks[r.outputId] ?? 0);
        for (const inp of r.inputs) addRelQ(inp.itemId, 0);
      }
      if (d.sellsItems) {
        for (const sid of d.sellsItems) addRelQ(sid, 0);
      }
    }
    for (const p of full.plots) {
      if (p.activeOutput) addRelQ(p.activeOutput, p.activeQuality ?? 0);
      if (p.retailItem) addRelQ(p.retailItem, p.retailQuality ?? 0);
    }
    for (const [itemId, qs] of relevantItemQs.entries()) {
      for (const q of Array.from(qs).sort((a, b) => a - b)) {
        const book = lex.books[`${itemId}:Q${q}`];
        if (!book) continue;
        const openAskQty = Math.round(book.asks.reduce((sum, a) => sum + (a.qty > 0 ? a.qty : 0), 0));
        const waitingDemandQty = Math.round(book.waitingDemand.reduce((sum, w) => sum + (w.qty > 0 ? w.qty : 0), 0));
        const vol24h = Math.round(book.vol24h ?? 0);
        if (openAskQty > 0 || waitingDemandQty > 0 || vol24h > 0 || q === 0) {
          mkt.push([itemId, q, openAskQty, waitingDemandQty, vol24h]);
        }
      }
    }
  }

  const plan = full.strategicContext.strategicPlan;
  return {
    id: full.company.id,
    name: full.company.name,
    d: full.global.day,
    h: full.global.utcHour,
    sea: full.global.activeSeason,
    cash: Math.round(full.company.cash),
    cv: Math.round(full.company.companyValue),
    bv,
    debt: Math.round(full.company.debt),
    cred: Math.round(full.company.creditRemaining),
    bSlots: full.company.bondSlotsLeft,
    tr: Math.floor(full.company.transportOwned),
    ao,
    maxQ: full.company.maxQueueHours,
    phase: {
      id: s.economyPhase,
      spd: phaseMeta.prodMult,
      retailMult: phaseMeta.retailMult ?? 1,
      nextInHrs: getHoursUntilNextPhaseShift(s),
    },
    phaseMult: phaseMeta.prodMult,
    ev,
    ...(so ? { standingOrders: so } : {}),
    inv,
    bom,
    upg,
    ...(full.planningSummary.emptyPlotIndices.length > 0
      ? { emptyPlots: full.planningSummary.emptyPlotIndices, exp }
      : {}),
    plots,
    qk,
    fc,
    fcSum: {
      rev8: Math.round(full.activeForecast8h.totalProjectedSellRev8h),
      prof8: Math.round(full.activeForecast8h.totalProjectedSellProfit8h),
      fin: full.activeForecast8h.finishingOutputs,
    },
    ctr,
    ...(full.outgoingContracts.length > 0 ? { ctrOut: full.outgoingContracts.slice(0, 6) } : {}),
    dms: full.recentDms.map((m) => [m.from, m.text.slice(0, 160)]),
    ...(full.olderDmMemory ? { mem: full.olderDmMemory } : {}),
    qPlan,
    lib: full.buildingLibraryAvailable.buildingTypes.map((b) => b.id),
    cat,
    px,
    mkt,
    mod: full.global.relevantModifiers.map((m) => [m.itemId, m.speedPct]),
    opp: full.marketOpportunities.slice(0, 6).map((o) => [o.itemId, o.quality, round2(o.spotPrice), round2(o.exchangeSellerNet)]),
    peers: full.ecosystemPeers.map((p) => [p.id, p.name, p.isPlayer ? 1 : 0, p.trust, p.dealsCompleted]),
    ...(full.recentPeerDms.length > 0 ? { peerDms: full.recentPeerDms.map((m) => [m.fromId, m.toId, m.text.slice(0, 120)]) } : {}),
    goal: full.company.currentGoal,
    trust: full.company.playerTrust,
    notes: full.company.notesToSelf.slice(0, 160),
    strat: {
      ph: plan.phase,
      hr: plan.horizonHours,
      remM: plan.remainingMinutesUntilNextReview,
      fail: full.strategicContext.recentFailures,
      qU: full.strategicContext.qualityUnlocks,
    },
  };
}

export interface BatchedPlanningSnapshot {
  shared: {
    d: number;
    h: number;
    sea: GameState['activeSeason'];
    phase: {
      id: GameState['economyPhase'];
      spd: number;
      retailMult: number;
      nextInHrs: number;
    };
    ev: Array<[string, string, number]>;
    px: Record<string, number>;
    mkt: Array<[string, number, number, number, number]>;
    rules: {
      feeRate: number;
      b2bFeeRate: number;
      b2bTransportMult: number;
      maxBlockHrs: number;
    };
  };
  companies: Array<Record<string, unknown>>;
}

const SHARED_BATCH_OMIT_KEYS = new Set(['d', 'h', 'sea', 'phase', 'phaseMult', 'ev', 'px', 'mkt']);

/**
 * Shared-once snapshot builder for a configurable batch of AI companies (default DEFAULT_AI_BATCH_SIZE).
 * Emits global clock, economy phase, events, merged prices & live exchange depth once in `shared`,
 * and keeps each company's isolated planning slice keyed by `id`.
 */
export function buildBatchedPlanningSnapshot(
  s: GameState,
  companies: AiCompanyState[],
  batchSize: number = DEFAULT_AI_BATCH_SIZE,
  marketSourceState: GameState = s
): BatchedPlanningSnapshot {
  const limit = Math.max(1, Math.floor(batchSize));
  const batch = companies.filter(Boolean).slice(0, limit);
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const mergedPx: Record<string, number> = {};
  const mergedMktMap = new Map<string, [string, number, number, number, number]>();
  const isolatedCompanies: Array<Record<string, unknown>> = [];

  for (const co of batch) {
    const snap = buildUnifiedCompactSnapshot(marketSourceState, co);
    const px = snap.px as Record<string, number> | undefined;
    if (px && typeof px === 'object') {
      for (const [k, v] of Object.entries(px)) {
        if (typeof v === 'number') mergedPx[k] = v;
      }
    }
    const mktRows = snap.mkt as Array<[string, number, number, number, number]> | undefined;
    if (Array.isArray(mktRows)) {
      for (const row of mktRows) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const mKey = `${row[0]}:Q${row[1]}`;
        if (!mergedMktMap.has(mKey)) {
          mergedMktMap.set(mKey, row);
        }
      }
    }
    const strat = getCompanyStrategyProfile(co);
    const isolated: Record<string, unknown> = {
      id: snap.id ?? co.id,
      strat: {
        arch: strat.archetype,
        lbl: strat.label,
        pw: strat.profitWeight,
        iw: strat.independenceWeight,
      },
    };
    for (const [k, v] of Object.entries(snap)) {
      if (SHARED_BATCH_OMIT_KEYS.has(k) || k === 'id') continue;
      if (k === 'strat') {
        isolated.planMeta = v;
        continue;
      }
      isolated[k] = v;
    }
    isolatedCompanies.push(isolated);
  }

  // Ensure shared.mkt stays populated with real liquidity data (handles dry-run clones & fresh worlds)
  if (mergedMktMap.size < 12 && hasLiveExchangeState(marketSourceState)) {
    const lex = getLiveExchangeState(marketSourceState);
    const activeBooks = Object.values(lex.books)
      .map((book) => {
        const openAskQty = Math.round(book.asks.reduce((sum, a) => sum + (a.qty > 0 ? a.qty : 0), 0));
        const waitingDemandQty = Math.round(
          book.waitingDemand.reduce((sum, w) => sum + (w.qty > 0 ? w.qty : 0), 0)
        );
        const vol24h = Math.round(book.vol24h ?? 0);
        return {
          key: `${book.itemId}:Q${book.quality}`,
          row: [book.itemId, book.quality, openAskQty, waitingDemandQty, vol24h] as [
            string,
            number,
            number,
            number,
            number,
          ],
          score: vol24h + openAskQty * 2 + waitingDemandQty * 3,
        };
      })
      .filter((x) => x.score > 0 && RESOURCES[x.row[0]] && !NON_EXCHANGEABLE_ITEMS.has(x.row[0]))
      .sort((a, b) => b.score - a.score);
    for (const b of activeBooks) {
      if (mergedMktMap.size >= 30) break;
      if (!mergedMktMap.has(b.key)) {
        mergedMktMap.set(b.key, b.row);
      }
    }
  }

  // Fallback to legacy s.market order books when live exchange WeakMap isn't populated for this state
  if (mergedMktMap.size === 0 && marketSourceState.market) {
    const relevantItems = new Set<string>(Object.keys(mergedPx));
    for (const co of batch) {
      for (const id of co.preferredItems) relevantItems.add(id);
    }
    const candidates: Array<{ key: string; row: [string, number, number, number, number]; score: number }> = [];
    for (const [itemId, entry] of Object.entries(marketSourceState.market)) {
      if (!entry || !RESOURCES[itemId] || NON_EXCHANGEABLE_ITEMS.has(itemId)) continue;
      const openAskQty = Math.round((entry.asks ?? []).reduce((sum, a) => sum + (a.qty > 0 ? a.qty : 0), 0));
      const waitingDemandQty = Math.round((entry.bids ?? []).reduce((sum, b) => sum + (b.qty > 0 ? b.qty : 0), 0));
      const vol24h = Math.round(entry.volume24h ?? 0);
      const relevanceBoost = relevantItems.has(itemId) ? 100_000 : 0;
      const score = relevanceBoost + vol24h + openAskQty + waitingDemandQty;
      if (relevantItems.has(itemId) || openAskQty > 0 || waitingDemandQty > 0 || vol24h > 0) {
        candidates.push({
          key: `${itemId}:Q0`,
          row: [itemId, 0, openAskQty, waitingDemandQty, vol24h],
          score,
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates.slice(0, 30)) {
      mergedMktMap.set(c.key, c.row);
    }
  }

  return {
    shared: {
      d: s.day,
      h: Math.floor(s.hour),
      sea: s.activeSeason,
      phase: {
        id: s.economyPhase,
        spd: phaseMeta.prodMult,
        retailMult: phaseMeta.retailMult ?? 1,
        nextInHrs: getHoursUntilNextPhaseShift(s),
      },
      ev: buildActiveDisruptionTuples(s),
      px: mergedPx,
      mkt: Array.from(mergedMktMap.values()),
      rules: {
        feeRate: EXCHANGE_MARKET_FEE_RATE,
        b2bFeeRate: 0,
        b2bTransportMult: 0.5,
        maxBlockHrs: 4,
      },
    },
    companies: isolatedCompanies,
  };
}

/**
 * Lossless compact encoding for Gemma 4 26B / 31B and Flash-Lite (TASK-07, TASK-08, TASK-09).
 */
export function buildCompactAiSnapshotForGemma4(
  s: GameState,
  company: AiCompanyState
): Record<string, unknown> {
  return buildUnifiedCompactSnapshot(s, company);
}

/**
 * Lightweight snapshot for Gemma 4 26B simple DM routing using the exact same canonical key dictionary.
 */
export function buildGemmaSimpleSnapshot(
  s: GameState,
  company: AiCompanyState
): Record<string, unknown> {
  const full = buildCompactAiSnapshot(s, company);
  const playerPeer = full.ecosystemPeers.find((p) => p.isPlayer);
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const ao = getAiAoPct(company);
  const bv = buildBuildingValue(company);

  const keyPriceItems = new Set<string>(company.preferredItems.slice(0, 8));
  for (const lot of full.inventory.slice(0, 10)) keyPriceItems.add(lot.item);
  const px: Record<string, number> = {};
  for (const itemId of keyPriceItems) {
    if (typeof full.prices[itemId] === 'number') px[itemId] = round2(full.prices[itemId]);
  }

  return {
    id: full.company.id,
    name: full.company.name,
    cash: Math.round(full.company.cash),
    cv: Math.round(full.company.companyValue),
    bv,
    debt: Math.round(full.company.debt),
    ao,
    maxQ: full.company.maxQueueHours,
    trust: playerPeer?.trust ?? full.company.playerTrust,
    goal: full.company.currentGoal,
    ...(playerPeer?.activeAgreementSummary ? { agree: playerPeer.activeAgreementSummary } : {}),
    phase: { id: s.economyPhase, spd: phaseMeta.prodMult, nextInHrs: getHoursUntilNextPhaseShift(s) },
    phaseMult: phaseMeta.prodMult,
    ev: buildActiveDisruptionTuples(s),
    inv: ['id,q,qty,avg', ...full.inventory.slice(0, 12).map((l) => [l.item, l.q, Math.round(l.qty), round2(l.avg)])],
    plots: [
      'i,bldg,lv,r,state,runItem,hrsLeft,qLen,qHrs',
      ...full.plots.filter((p) => !p.isEmpty).map((p) => [p.index, p.buildingType, p.level, p.hasRobots ? 1 : 0, p.status, p.activeOutput ?? p.retailItem ?? '', round2(p.remH), p.queueLen, round2(p.queueHoursUsed)]),
    ],
    fc: [
      'i,item,q,qty,hrsLeft,estProfit',
      ...full.activeForecast8h.activeJobs.slice(0, 6).map((j) => [j.plotIndex, j.itemId, j.quality, Math.round(j.qty), round2(j.hoursLeft), j.intendedUse === 'sellable_good' ? Math.round(j.estProfitIfSold ?? 0) : null]),
    ],
    ctr: [
      'id,dir,item,q,qty,price,exchNet,verdict',
      ...full.evaluatedContracts.slice(0, 4).map((c) => [c.id, c.direction === 'buy_from_partner' ? 'buy' : 'sell', c.itemId, c.quality, Math.round(c.qty), round2(c.unitPrice), round2(c.exchangeNetAfterFeeAndTransport), c.verdictHint]),
    ],
    px,
    dms: full.recentDms.slice(-10).map((m) => [m.from, m.text.slice(0, 140)]),
    ...(full.olderDmMemory ? { mem: full.olderDmMemory } : {}),
  };
}


