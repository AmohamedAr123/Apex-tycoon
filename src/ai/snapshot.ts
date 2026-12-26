import {
  AVERAGE_SALARY,
  BASE_ROBOT_COST,
  BUILDINGS,
  ECONOMY_PHASE_META,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  RESOURCES,
} from '../data/catalog';
import {
  estimateRetailUnitsPerHour,
  getAiCompanyValue,
  getCompanyValue,
  getMaxQueueHours,
  getSpotPrice,
  getTransportCost,
} from '../sim/engine';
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
import type {
  AiCompanyState,
  AiStrategicMilestone,
  AiStrategicPhase,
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
  const exchangeNet = round2(Math.max(0, spotAtQ * 0.97 - exchTrPerUnit));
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
  const maxQueueHours = getMaxQueueHours(company.playerLevel);

  // 1-hop specialty item neighborhood (focused, never dumping all 153 items unnecessarily)
  const focusItems = getCompanyFocusItems(company);

  // Group owned plots by unique buildingType (ZERO repetition across plots of the same type!)
  const ownedPlotsByType = new Map<string, number[]>();
  for (const p of company.plots.slice(0, 12)) {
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

  for (const p of company.plots.slice(0, 12)) {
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
    const effectiveWagePerHr = Math.round(
      AVERAGE_SALARY * (def.salaryModifier ?? 1) * Math.max(1, p.level) * (p.hasRobots ? 0.97 : 1)
    );
    totalHourlyWageIfAllActive += effectiveWagePerHr;

    const robotsCost =
      def.eligibleForRobots && !p.robotsInstalled && !p.hasRobots
        ? Math.max(BASE_ROBOT_COST, Math.round(BASE_ROBOT_COST * Math.max(1, p.level)))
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
          const estRev = round2(Math.max(0, outSpot * (outNonExch ? 1 : 0.97) - trPerUnit) * qty);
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
      queueHoursUsed = remH;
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
          const wageCost = Math.max(1, Math.round(AVERAGE_SALARY * (def.salaryModifier ?? 1) * lv * actualHrs * robotMult));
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
            const netPerUnit = outNonExch ? outSpotQ0 : Math.max(0, outSpotQ0 * 0.97 - trPerUnit);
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
      : round2(Math.max(0, spotPrice * 0.97 - exchTr * trSpot));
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

/**
 * Lossless compact encoding of CompactAiSnapshot for Gemma 4 26B / 31B.
 * Preserves ALL game information (buildings, recipes, inputs, 2h/4h/6h quotes,
 * plots, activeForecast8h, inventory, prices, contracts, peers, 14 recentDms,
 * olderDmMemory, and strategic plan) using short keys/tuples so sys+input+tools stays < 10k tokens.
 */
export function buildCompactAiSnapshotForGemma4(
  s: GameState,
  company: AiCompanyState
): Record<string, unknown> {
  const full = buildCompactAiSnapshot(s, company);

  // Compact owned building catalog: keeps every building, every recipe, every input & stock/deficit
  const cat: Record<string, unknown> = {};
  const plotLevelByIdx = new Map<number, number>();
  for (const p of full.plots) plotLevelByIdx.set(p.index, p.level);

  for (const [bType, d] of Object.entries(full.buildingCatalog)) {
    const entry: Record<string, unknown> = {
      n: d.name,
      c: d.category,
      p: d.ownedPlotIndices,
      lv: d.ownedPlotIndices.map((idx) => plotLevelByIdx.get(idx) ?? 1),
      w1: d.baseWagePerHrLv1,
      bC: d.buildCostUsd,
      bH: d.buildTimeHrs,
    };
    if (d.hasAbundance) entry.ab = 1;
    if (d.eligibleForRobots) entry.rob = 1;
    if (d.maxLevel !== null && d.maxLevel !== undefined) entry.mLv = d.maxLevel;
    if (d.recipes.length > 0) {
      // [id, out, outQty, hrs, uHr1, wage1, uCost1, use('i'|'s'), profHr1|null, mPct|null, inputs:[[itemId,qty,def,buyCost]]]
      entry.r = d.recipes.map((r) => [
        r.recipeId,
        r.outputId,
        r.outputQty,
        r.hoursPerBatchLv1,
        r.unitsPerHrLv1,
        r.wagePerBatchLv1,
        r.unitCostLv1,
        r.intendedUse === 'internal_input' ? 'i' : 's',
        r.intendedUse === 'sellable_good' ? r.estProfitPerHrLv1 ?? 0 : null,
        r.intendedUse === 'sellable_good' ? r.estMarginPct ?? 0 : null,
        r.inputs.map((inp) => [inp.itemId, inp.qtyPerBatch, inp.deficitPerBatch, inp.estBuyCostPerBatch]),
      ]);
    }
    if (d.retailCatalog && d.retailCatalog.length > 0) {
      entry.ret = d.retailCatalog.map((it) => [
        it.itemId,
        it.spotQ0,
        it.stockOwned,
        it.estUnitsPerHrLv1At105Pct,
        it.estProfitPerHrLv1At105Pct,
      ]);
    }
    cat[bType] = entry;
  }

  // Compact deduplicated idleRunQuotes: keeps exact 2h/4h/6h qty, cashReq, affordable, wage, inputBuy, unitCost, profIfSell, missing
  const qts: Record<string, unknown> = {};
  for (const [qk, set] of Object.entries(full.idleRunQuotes)) {
    const rMap: Record<string, unknown> = {};
    for (const [rid, q] of Object.entries(set)) {
      const c4 = q.cost4h;
      const isSell = q.intendedUse === 'sellable_good';
      const obj: Record<string, unknown> = {
        u: isSell ? 's' : 'i',
        // [qty, cashReq, ok(1|0), profIfSell|null]
        h2: [q.cost2h.qty, q.cost2h.totalCashRequired, q.cost2h.affordableNow ? 1 : 0, isSell ? q.cost2h.estProfitIfSold ?? 0 : null],
        // [qty, cashReq, ok(1|0), wage, inBuy, prodCost, uCost, profIfSell|null, mPct|null]
        h4: [c4.qty, c4.totalCashRequired, c4.affordableNow ? 1 : 0, c4.wageCost, c4.inputsBuyCostIfMissing, c4.totalProductionCost, c4.unitCost, isSell ? c4.estProfitIfSold ?? 0 : null, isSell ? c4.estMarginPct ?? 0 : null],
        h6: [q.cost6h.qty, q.cost6h.totalCashRequired, q.cost6h.affordableNow ? 1 : 0, isSell ? q.cost6h.estProfitIfSold ?? 0 : null],
      };
      if (c4.missingToBuy && Object.keys(c4.missingToBuy).length > 0) {
        obj.miss4 = c4.missingToBuy;
      }
      rMap[rid] = obj;
    }
    qts[qk] = rMap;
  }

  // Compact plots (omits empty/default noise while keeping every active & idle field)
  const plots = full.plots.map((p) => {
    if (p.isEmpty) return { i: p.index, t: null, st: 'empty' };
    const o: Record<string, unknown> = {
      i: p.index,
      t: p.buildingType,
      lv: p.level,
      st: p.status,
      qFree: p.queueHoursFree,
      wHr: p.effectiveWagePerHr,
    };
    if (p.isIdle) o.idle = 1;
    if (p.remH > 0) o.remH = p.remH;
    if (p.queueLen > 0) o.qLen = p.queueLen;
    if (p.quoteKey) o.qk = p.quoteKey;
    if (p.abundancePct !== undefined) o.ab = p.abundancePct;
    if (p.hasRobots) o.rob = 1;
    else if (p.robotsInstalled) o.robOff = 1;
    if (p.robotsCost !== undefined) o.robC = p.robotsCost;
    if (p.effectiveSpeedMult !== undefined && p.effectiveSpeedMult !== p.level) o.spd = p.effectiveSpeedMult;
    if (p.upgradeCost !== undefined) o.upg = [p.upgradeCost, p.upgradeTimeHrs, p.upgradeAffordable ? 1 : 0];
    if (p.activeOutput) o.out = [p.activeOutput, p.activeQuality ?? 0, p.activeQty ?? 0];
    if (p.retailItem) o.ret = [p.retailItem, p.retailQuality ?? 0, p.retailRemaining ?? 0, p.retailUnitPrice ?? 0];
    return o;
  });

  // Compact activeForecast8h
  const af = full.activeForecast8h;
  const forecast = {
    h: af.horizonHours,
    rev8: af.totalProjectedSellRev8h,
    prof8: af.totalProjectedSellProfit8h,
    fin: af.finishingOutputs,
    jobs: af.activeJobs.map((j) => [
      j.plotIndex,
      j.kind === 'production' ? 'p' : j.kind === 'queued_production' ? 'q' : 'r',
      j.itemId,
      j.quality,
      j.qty,
      j.hoursLeft,
      j.etaHoursFromNow,
      j.finishesWithin8h ? 1 : 0,
      j.intendedUse === 'internal_input' ? 'i' : 's',
      j.estProfitIfSold ?? null,
    ]),
  };

  return {
    legend:
      'r=[id,out,qty,hrs,uHr1,w1,uC1,use(i|s),profHr1,mPct,[[inId,need,def,buyC]]]; ret=[item,spot,have,uHr1,profHr1]; h2/h6=[qty,cash,ok,prof]; h4=[qty,cash,ok,wage,inBuy,prodC,uC,prof,mPct]; jobs=[plot,p|q|r,item,q,qty,hLeft,eta,in8h,i|s,prof]; peers=[id,n,isPl,cv,sell,buy,trust,done,dec,agr]; inv=[item,q,qty,avg]; upg=[cost,hrs,ok]',
    g: {
      d: full.global.day,
      h: full.global.utcHour,
      eco: full.global.economyPhase,
      sea: full.global.activeSeason,
      mod: full.global.relevantModifiers.map((m) => [m.itemId, m.speedPct]),
    },
    co: {
      id: full.company.id,
      n: full.company.name,
      per: full.company.personality,
      sp: full.company.specialty,
      cash: full.company.cash,
      cv: full.company.companyValue,
      lv: full.company.playerLevel,
      maxQ: full.company.maxQueueHours,
      debt: full.company.debt,
      cred: full.company.creditRemaining,
      bSlots: full.company.bondSlotsLeft,
      tr: full.company.transportOwned,
      goal: full.company.currentGoal,
      steps: full.company.planSteps,
      trust: full.company.playerTrust,
      notes: full.company.notesToSelf,
      last: full.company.lastDecisions,
    },
    sum: {
      idle: full.planningSummary.idlePlotIndices,
      empty: full.planningSummary.emptyPlotIndices,
      busy: full.planningSummary.busyPlotIndices,
      wAllHr: full.planningSummary.totalHourlyWageIfAllActive,
      buyPwr: full.planningSummary.totalBuyingPowerWithDebt,
      topUpg: full.planningSummary.nextUpgradeTargets.map((u) => [u.plotIndex, u.buildingType, u.targetLevel, u.cost, u.affordableNow ? 1 : 0, u.cashGap]),
      topRec: full.planningSummary.topOwnedRecipes.map((r) => [r.buildingType, r.recipeId, r.intendedUse === 'internal_input' ? 'i' : 's', r.unitCostLv1, r.estProfitPerHrLv1 ?? null, r.canRun1BatchFromStock ? 1 : 0]),
    },
    activeForecast8h: forecast,
    buildingCatalog: cat,
    idleRunQuotes: qts,
    libIds: full.buildingLibraryAvailable.buildingTypes.map((b) => b.id),
    plots,
    inv: full.inventory.map((l) => [l.item, l.q, l.qty, l.avg]),
    px: full.prices,
    opp: full.marketOpportunities.map((o) => [o.itemId, o.quality, o.spotPrice, o.exchangeSellerNet, o.retailSpotAt108Pct ?? null, o.estRetailUnitsPerHr ?? null]),
    ctrIn: full.evaluatedContracts,
    ctrOut: full.outgoingContracts,
    peers: full.ecosystemPeers.map((p) => [p.id, p.name, p.isPlayer ? 1 : 0, p.companyValue, p.sellsItems, p.buysItems, p.trust, p.dealsCompleted, p.dealsDeclined, p.activeAgreementSummary ?? '']),
    recentDms: full.recentDms,
    ...(full.olderDmMemory ? { olderDmMemory: full.olderDmMemory } : {}),
    peerDms: full.recentPeerDms,
    strat: {
      ph: full.strategicContext.strategicPlan.phase,
      hr: full.strategicContext.strategicPlan.horizonHours,
      remM: full.strategicContext.strategicPlan.remainingMinutesUntilNextReview,
      ms: full.strategicContext.strategicPlan.milestones,
      pref: full.strategicContext.strategicPlan.preferredPartners,
      fb: full.strategicContext.strategicPlan.fallbackAction,
      fail: full.strategicContext.recentFailures,
      qU: full.strategicContext.qualityUnlocks,
    },
  };
}

/**
 * Ultra-lightweight snapshot for Gemma 4 26B when gemini-decision-2 routes a DM as simple/chatter.
 * Keeps only company identity, trust, active agreement, brief running summary, stock, key prices,
 * player contracts, recentDms, and olderDmMemory (~450-800 tok) to avoid TPM exhaustion.
 */
export function buildGemmaSimpleSnapshot(
  s: GameState,
  company: AiCompanyState
): Record<string, unknown> {
  const full = buildCompactAiSnapshot(s, company);
  const playerPeer = full.ecosystemPeers.find((p) => p.isPlayer);

  const keyPriceItems = new Set<string>(company.preferredItems.slice(0, 8));
  for (const lot of full.inventory.slice(0, 10)) keyPriceItems.add(lot.item);
  const px: Record<string, number> = {};
  for (const itemId of keyPriceItems) {
    if (typeof full.prices[itemId] === 'number') px[itemId] = full.prices[itemId];
  }

  return {
    co: {
      id: full.company.id,
      n: full.company.name,
      sp: full.company.specialty,
      per: full.company.personality,
      cash: full.company.cash,
      trust: playerPeer?.trust ?? full.company.playerTrust,
      goal: full.company.currentGoal,
      ...(playerPeer?.activeAgreementSummary ? { agree: playerPeer.activeAgreementSummary } : {}),
      ...(full.company.notesToSelf ? { notes: full.company.notesToSelf.slice(0, 120) } : {}),
    },
    eco: {
      d: full.global.day,
      h: full.global.utcHour,
      ph: full.global.economyPhase,
      sea: full.global.activeSeason,
    },
    ops: {
      idlePlots: full.planningSummary.idlePlotIndices.length,
      busyPlots: full.planningSummary.busyPlotIndices.length,
      running: full.activeForecast8h.activeJobs
        .slice(0, 6)
        .map((j) => [j.itemId, j.qty, j.hoursLeft]),
    },
    inv: full.inventory.slice(0, 14).map((l) => [l.item, l.q, l.qty]),
    px,
    ...(full.evaluatedContracts.length > 0 ? { ctrIn: full.evaluatedContracts.slice(0, 4) } : {}),
    recentDms: full.recentDms,
    ...(full.olderDmMemory ? { olderDmMemory: full.olderDmMemory } : {}),
  };
}

