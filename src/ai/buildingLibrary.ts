import {
  AVERAGE_SALARY,
  BASE_ROBOT_COST,
  BUILDINGS,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  RESOURCES,
} from '../data/catalog';
import {
  estimateRetailUnitsPerHour,
  getSpotPrice,
  getTransportCost,
} from '../sim/engine';
import type { GameState, ResourceId } from '../types';
import type { AiCompanyState } from './types';

export interface BuildingRecipeDossier {
  recipeId: string;
  outputId: string;
  outputName: string;
  outputQty: number;
  hoursPerBatchLv1: number;
  unitsPerHrLv1: number;
  maxUnlockedQ: number;
  wagePerBatchLv1: number;
  wagePerUnitLv1: number;
  inputs: Array<{
    itemId: string;
    qtyPerBatch: number;
    deficitPerBatch: number;
    estBuyCostPerBatch: number;
  }>;
  inputCostPerBatchQ0: number;
  totalCostPerBatchLv1: number;
  unitCostLv1: number;
  cashNeeded1BatchFromStockLv1: number;
  intendedUse: 'internal_input' | 'sellable_good';
  usedAsInputInOwned?: string[];
  outputExchTrPerUnit?: number;
  outputExchNetPerUnit?: number;
  estProfitPerBatchLv1?: number;
  estProfitPerHrLv1?: number;
  estMarginPct?: number;
  isSpecialty: boolean;
}

export interface BuildingRetailItemDossier {
  itemId: string;
  name: string;
  spotQ0: number;
  maxUnlockedQ: number;
  stockOwned: number;
  estUnitsPerHrLv1At105Pct: number;
  estUnitsPerHrLv1At112Pct: number;
  estRevPerHrLv1At105Pct: number;
  estProfitPerHrLv1At105Pct: number;
}

export interface BuildingTypeDossier {
  buildingType: string;
  name: string;
  category: string;
  ownedPlotIndices: number[];
  isExpansionOption: boolean;
  maxLevel: number | null;
  buildCostUsd: number;
  buildTimeHrs: number;
  constructionUnits: number;
  buildMaterials: {
    reinforced_concrete: number;
    bricks: number;
    planks: number;
    construction_units: number;
  };
  salaryModifier: number;
  baseWagePerHrLv1: number;
  eligibleForRobots: boolean;
  robotBaseCost: number;
  robotWageSavingPct: number;
  hasAbundance: boolean;
  isRetail: boolean;
  sellsItems?: string[];
  retailCatalog?: BuildingRetailItemDossier[];
  recipes: BuildingRecipeDossier[];
}

export interface SpecialtyLibraryIndexEntry {
  id: string;
  name: string;
  category: string;
  owned: boolean;
}

/** Curated specialty building libraries per AI company (all verified buildingType keys in catalog.ts). */
export const SPECIALTY_BUILDING_GROUPS: Record<string, string[]> = {
  verdant: [
    'farm',
    'plantation',
    'forest_nursery',
    'reservoir',
    'power_plant',
    'mill',
    'ranch',
    'grocery',
    'rd_lab',
    'plant_research_center',
    'shipping_depot',
    'park',
  ],
  meridian: [
    'mill',
    'food_processing_plant',
    'bakery',
    'ranch',
    'beverage_factory',
    'slaughterhouse',
    'farm',
    'plantation',
    'reservoir',
    'grocery',
    'restaurant',
    'catering',
    'kitchen',
    'breeding_laboratory',
    'shipping_depot',
  ],
  solstice: [
    'grocery',
    'restaurant',
    'catering',
    'kitchen',
    'bakery',
    'beverage_factory',
    'food_processing_plant',
    'slaughterhouse',
    'shipping_depot',
    'park',
    'hardware_store',
    'electronics_store',
    'fashion_store',
  ],
  clearstream: [
    'power_plant',
    'reservoir',
    'shipping_depot',
    'plantation',
    'bank',
    'oil_rig',
    'refinery',
    'gas_station',
    'farm',
    'concrete_plant',
    'construction_factory',
    'plant_research_center',
  ],
  ironclad: [
    'mine',
    'quarry',
    'concrete_plant',
    'construction_factory',
    'factory',
    'general_contractor',
    'hardware_store',
    'power_plant',
    'reservoir',
    'oil_rig',
    'refinery',
    'chemistry_laboratory',
    'shipping_depot',
    'vertical_integration_facility',
  ],
  novatech: [
    'electronics_factory',
    'electronics_store',
    'physics_laboratory',
    'software_rd',
    'factory',
    'aerospace_electronics',
    'mine',
    'power_plant',
    'shipping_depot',
    'vertical_integration_facility',
    'academy',
  ],
  vanguard_auto: [
    'car_factory',
    'propulsion_factory',
    'car_dealership',
    'automotive_rd',
    'factory',
    'electronics_factory',
    'refinery',
    'gas_station',
    'shipping_depot',
    'academy',
    'vertical_integration_facility',
  ],
  orbital_dynamics: [
    'aerospace_factory',
    'aerospace_electronics',
    'hangar',
    'launch_pad',
    'sales_offices',
    'propulsion_factory',
    'physics_laboratory',
    'software_rd',
    'refinery',
    'factory',
    'temple',
    'vertical_integration_facility',
  ],
  atelier_luxe: [
    'fashion_factory',
    'fashion_store',
    'fashion_design',
    'plantation',
    'ranch',
    'factory',
    'chemistry_laboratory',
    'shipping_depot',
    'lake',
    'park',
  ],
  crestline: [
    'oil_rig',
    'refinery',
    'gas_station',
    'shipping_depot',
    'power_plant',
    'reservoir',
    'factory',
    'mine',
    'quarry',
    'chemistry_laboratory',
    'concrete_plant',
    'hardware_store',
  ],
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildStockMap(company: AiCompanyState): Map<string, number> {
  const byKey = new Map<string, number>();
  for (const l of company.inventory) {
    if (l.qty <= 0) continue;
    byKey.set(l.itemId, (byKey.get(l.itemId) ?? 0) + l.qty);
    byKey.set(`${l.itemId}:${l.quality}`, (byKey.get(`${l.itemId}:${l.quality}`) ?? 0) + l.qty);
  }
  return byKey;
}

export function getStockFromMap(stockMap: Map<string, number>, itemId: ResourceId, q?: number): number {
  if (typeof q === 'number') return stockMap.get(`${itemId}:${q}`) ?? 0;
  return stockMap.get(itemId) ?? 0;
}

export function getCompanyFocusItems(company: AiCompanyState): Set<ResourceId> {
  const partnerDef = PARTNERS.find((p) => p.id === company.id);
  const focusItems = new Set<ResourceId>([
    ...company.preferredItems,
    ...(partnerDef?.producesItems ?? []),
    ...(partnerDef?.needsItems ?? []),
  ]);
  for (const lot of company.inventory) {
    if (lot.qty > 0) focusItems.add(lot.itemId);
  }
  return focusItems;
}

/** Returns map of itemId -> owned buildingType:recipeId pairs that consume this item as an input. */
export function computeOwnedInputUsageMap(company: AiCompanyState): Map<string, string[]> {
  const usage = new Map<string, Set<string>>();
  const ownedTypes = new Set<string>();
  for (const p of company.plots.slice(0, 12)) {
    if (p.buildingType && BUILDINGS[p.buildingType]) ownedTypes.add(p.buildingType);
  }
  for (const bType of ownedTypes) {
    const def = BUILDINGS[bType];
    if (!def) continue;
    for (const r of def.recipes) {
      for (const inp of r.inputs) {
        let set = usage.get(inp.itemId);
        if (!set) {
          set = new Set<string>();
          usage.set(inp.itemId, set);
        }
        set.add(`${bType}:${r.id}`);
      }
    }
  }
  const result = new Map<string, string[]>();
  for (const [itemId, set] of usage.entries()) {
    result.set(itemId, Array.from(set).slice(0, 6));
  }
  return result;
}

export function buildBuildingTypeDossier(
  s: GameState,
  company: AiCompanyState,
  bType: string,
  ownedPlotIndices: number[],
  focusItems: Set<ResourceId>,
  stockMap: Map<string, number>,
  trSpot: number,
  ownedInputUsage?: Map<string, string[]>
): BuildingTypeDossier | null {
  const def = BUILDINGS[bType];
  if (!def) return null;
  const cu = Math.max(1, def.constructionUnits ?? 4);
  const salaryModifier = def.salaryModifier ?? 1;
  const baseWagePerHrLv1 = Math.round(AVERAGE_SALARY * salaryModifier);
  const isNursery = bType === 'forest_nursery';
  const inputUsageMap = ownedInputUsage ?? computeOwnedInputUsageMap(company);

  const recipesSorted = [...def.recipes].sort((a, b) => {
    const aSpec = focusItems.has(a.outputId) ? 1 : 0;
    const bSpec = focusItems.has(b.outputId) ? 1 : 0;
    return bSpec - aSpec;
  });

  // Include ALL recipes for this building type — zero truncation, zero duplication across plots
  const recipes: BuildingRecipeDossier[] = recipesSorted.map((r) => {
    const outSpotQ0 = getSpotPrice(s, r.outputId, 0);
    const usedInOwned = (inputUsageMap.get(r.outputId) ?? []).filter(
      (entry) => entry !== `${bType}:${r.id}`
    );
    const isInternalInput = usedInOwned.length > 0;

    let inputCostPerBatchQ0 = 0;
    let missingBuyCostPerBatch = 0;
    const inputs = r.inputs.map((inp) => {
      const sp0 = getSpotPrice(s, inp.itemId, 0);
      const owned = Math.round(getStockFromMap(stockMap, inp.itemId));
      const deficitPerBatch = Math.max(0, Math.ceil(inp.qty) - owned);
      const costBatch = round2(inp.qty * sp0);
      const buyCost = round2(deficitPerBatch * sp0);
      inputCostPerBatchQ0 += costBatch;
      missingBuyCostPerBatch += buyCost;
      return {
        itemId: inp.itemId,
        qtyPerBatch: inp.qty,
        deficitPerBatch,
        estBuyCostPerBatch: buyCost,
      };
    });

    const unitsPerHrLv1 = round2(r.outputQty / Math.max(0.05, r.hoursPerBatch));
    const wagePerBatchLv1 = round2(baseWagePerHrLv1 * r.hoursPerBatch);
    const wagePerUnitLv1 = round2(wagePerBatchLv1 / Math.max(0.01, r.outputQty));
    const totalCostBatch = round2(inputCostPerBatchQ0 + wagePerBatchLv1);
    const unitCostLv1 = round2(totalCostBatch / Math.max(0.01, r.outputQty));
    const cashNeeded1BatchFromStockLv1 = round2(wagePerBatchLv1 + missingBuyCostPerBatch);

    const dossier: BuildingRecipeDossier = {
      recipeId: r.id,
      outputId: r.outputId,
      outputName: RESOURCES[r.outputId]?.name ?? r.outputId,
      outputQty: r.outputQty,
      hoursPerBatchLv1: r.hoursPerBatch,
      unitsPerHrLv1,
      maxUnlockedQ: isNursery ? 12 : (company.qualityUnlocks[r.outputId] ?? 0),
      wagePerBatchLv1,
      wagePerUnitLv1,
      inputs,
      inputCostPerBatchQ0: round2(inputCostPerBatchQ0),
      totalCostPerBatchLv1: totalCostBatch,
      unitCostLv1,
      cashNeeded1BatchFromStockLv1,
      intendedUse: isInternalInput ? 'internal_input' : 'sellable_good',
      isSpecialty: focusItems.has(r.outputId),
    };

    if (isInternalInput) {
      // Strictly omit standalone sell profit estimates for intermediate materials consumed in downstream production
      dossier.usedAsInputInOwned = usedInOwned;
    } else {
      const outNonExch = NON_EXCHANGEABLE_ITEMS.has(r.outputId);
      const outExchTrPerUnit = outNonExch
        ? 0
        : round2((getTransportCost(r.outputId, r.outputQty, false) * trSpot) / Math.max(1, r.outputQty));
      const outExchNetPerUnit = outNonExch
        ? outSpotQ0
        : round2(Math.max(0, outSpotQ0 * 0.97 - outExchTrPerUnit));
      const outRevPerBatch = outExchNetPerUnit * r.outputQty;
      const estProfitPerBatchLv1 = round2(outRevPerBatch - totalCostBatch);
      dossier.outputExchTrPerUnit = outExchTrPerUnit;
      dossier.outputExchNetPerUnit = outExchNetPerUnit;
      dossier.estProfitPerBatchLv1 = estProfitPerBatchLv1;
      dossier.estProfitPerHrLv1 = round2(estProfitPerBatchLv1 / Math.max(0.05, r.hoursPerBatch));
      dossier.estMarginPct = outRevPerBatch > 0 ? round2((estProfitPerBatchLv1 / outRevPerBatch) * 100) : 0;
    }

    return dossier;
  });

  recipes.sort((a, b) => {
    const aSell = a.intendedUse === 'sellable_good' ? 1 : 0;
    const bSell = b.intendedUse === 'sellable_good' ? 1 : 0;
    if (aSell !== bSell) return bSell - aSell;
    if (aSell === 1) return (b.estProfitPerHrLv1 ?? 0) - (a.estProfitPerHrLv1 ?? 0);
    return a.unitCostLv1 - b.unitCostLv1;
  });

  let retailCatalog: BuildingRetailItemDossier[] | undefined;
  if (def.isRetail && def.sellsItems && def.sellsItems.length > 0) {
    retailCatalog = def.sellsItems
      .map((itemId) => {
        const sp0 = getSpotPrice(s, itemId, 0);
        const stockOwned = Math.round(getStockFromMap(stockMap, itemId));
        const p105 = round2(sp0 * 1.05);
        const p112 = round2(sp0 * 1.12);
        const u105 = estimateRetailUnitsPerHour(s, 1, itemId, 0, p105);
        const u112 = estimateRetailUnitsPerHour(s, 1, itemId, 0, p112);
        return {
          itemId,
          name: RESOURCES[itemId]?.name ?? itemId,
          spotQ0: sp0,
          maxUnlockedQ: company.qualityUnlocks[itemId] ?? 0,
          stockOwned,
          estUnitsPerHrLv1At105Pct: u105,
          estUnitsPerHrLv1At112Pct: u112,
          estRevPerHrLv1At105Pct: round2(u105 * p105),
          estProfitPerHrLv1At105Pct: round2(u105 * (p105 - sp0) - baseWagePerHrLv1),
        };
      })
      .sort((a, b) => {
        const aOwned = a.stockOwned > 0 ? 1 : 0;
        const bOwned = b.stockOwned > 0 ? 1 : 0;
        if (aOwned !== bOwned) return bOwned - aOwned;
        return b.estProfitPerHrLv1At105Pct - a.estProfitPerHrLv1At105Pct;
      });
  }

  return {
    buildingType: bType,
    name: def.name,
    category: def.category,
    ownedPlotIndices,
    isExpansionOption: ownedPlotIndices.length === 0,
    maxLevel: typeof def.maxLevel === 'number' && Number.isFinite(def.maxLevel) ? def.maxLevel : null,
    buildCostUsd: Math.round(cu * 3450 * 0.9),
    buildTimeHrs: Math.max(0.5, def.buildTimeHrs ?? 2),
    constructionUnits: cu,
    buildMaterials: {
      reinforced_concrete: cu * MATERIALS_PER_COST_UNIT.reinforced_concrete,
      bricks: cu * MATERIALS_PER_COST_UNIT.bricks,
      planks: cu * MATERIALS_PER_COST_UNIT.planks,
      construction_units: cu * MATERIALS_PER_COST_UNIT.construction_units,
    },
    salaryModifier,
    baseWagePerHrLv1,
    eligibleForRobots: Boolean(def.eligibleForRobots),
    robotBaseCost: BASE_ROBOT_COST,
    robotWageSavingPct: 3,
    hasAbundance: Boolean(def.hasAbundance),
    isRetail: Boolean(def.isRetail),
    sellsItems: def.sellsItems ? [...def.sellsItems] : undefined,
    retailCatalog,
    recipes,
  };
}

export function getSpecialtyBuildingTypes(company: AiCompanyState): string[] {
  const curated = SPECIALTY_BUILDING_GROUPS[company.id];
  if (curated && curated.length > 0) {
    return curated.filter((bType) => Boolean(BUILDINGS[bType]));
  }
  const partnerDef = PARTNERS.find((p) => p.id === company.id);
  const focusItems = getCompanyFocusItems(company);
  const matched = new Set<string>();
  for (const bp of partnerDef?.builtPlots ?? []) {
    if (BUILDINGS[bp.buildingType]) matched.add(bp.buildingType);
  }
  for (const [bType, def] of Object.entries(BUILDINGS)) {
    if (def.category === 'Seasonal') continue;
    const touches =
      def.recipes.some((r) => focusItems.has(r.outputId) || r.inputs.some((i) => focusItems.has(i.itemId))) ||
      (def.sellsItems?.some((id) => focusItems.has(id)) ?? false);
    if (touches) matched.add(bType);
  }
  return Array.from(matched).slice(0, 14);
}

/** Lightweight ID/name/category index for this company's specialty building library (NO recipes or specs dumped upfront). */
export function getSpecialtyBuildingIndex(company: AiCompanyState): SpecialtyLibraryIndexEntry[] {
  const ownedSet = new Set<string>();
  for (const p of company.plots.slice(0, 12)) {
    if (p.buildingType) ownedSet.add(p.buildingType);
  }
  const seen = new Set<string>();
  const entries: SpecialtyLibraryIndexEntry[] = [];
  for (const bType of getSpecialtyBuildingTypes(company)) {
    if (seen.has(bType)) continue;
    seen.add(bType);
    const def = BUILDINGS[bType];
    if (!def) continue;
    entries.push({
      id: bType,
      name: def.name,
      category: def.category,
      owned: ownedSet.has(bType),
    });
  }
  return entries;
}

/** On-demand full, deduplicated dossiers for requested building types (capped at 8 per lookup call). */
export function lookupBuildingLibraryEntries(
  s: GameState,
  company: AiCompanyState,
  requestedTypes: string[]
): { buildings: Record<string, BuildingTypeDossier>; notFound: string[] } {
  const stockMap = buildStockMap(company);
  const trSpot = getSpotPrice(s, 'transport', 0);
  const focusItems = getCompanyFocusItems(company);

  const ownedPlotsByType = new Map<string, number[]>();
  for (const p of company.plots.slice(0, 12)) {
    if (!p.buildingType || !BUILDINGS[p.buildingType]) continue;
    const list = ownedPlotsByType.get(p.buildingType) ?? [];
    list.push(p.index);
    ownedPlotsByType.set(p.buildingType, list);
  }

  const buildings: Record<string, BuildingTypeDossier> = {};
  const notFound: string[] = [];
  const uniqueRequested = Array.from(
    new Set(
      requestedTypes
        .map((t) => String(t ?? '').trim())
        .filter(Boolean)
    )
  ).slice(0, 8);

  const ownedInputUsage = computeOwnedInputUsageMap(company);
  for (const bType of uniqueRequested) {
    if (!BUILDINGS[bType]) {
      notFound.push(bType);
      continue;
    }
    const dossier = buildBuildingTypeDossier(
      s,
      company,
      bType,
      ownedPlotsByType.get(bType) ?? [],
      focusItems,
      stockMap,
      trSpot,
      ownedInputUsage
    );
    if (dossier) {
      buildings[bType] = dossier;
    } else {
      notFound.push(bType);
    }
  }

  return { buildings, notFound };
}
