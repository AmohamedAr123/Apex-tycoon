import {
  BASE_STARTING_SLOTS,
  BUILDINGS,
  LEGACY_ITEM_IDS,
  MAX_BUILDING_PLOTS,
  NON_EXCHANGEABLE_ITEMS,
  RESOURCES,
  SLOTS_UNLOCKED_PER_5_LEVELS,
  itemSupportsQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import type { BuildingType, ResourceId } from '../types';

export type RosterSpecialty =
  | 'Agriculture & Farming'
  | 'Food Processing & Bakery'
  | 'Raw Extraction'
  | 'Energy, Water & Logistics'
  | 'Construction & Contracting'
  | 'Basic Materials & Refining'
  | 'Electronics & Robotics'
  | 'Automotive Manufacturing'
  | 'Aerospace & Launch'
  | 'Fashion & Luxury'
  | 'Retail Chains'
  | 'Research & Software'
  | 'Conglomerate Trader';

export type RosterStageRole = 'input' | 'mid' | 'output' | 'retail' | 'research';

export interface RosterBuilding {
  buildingType: BuildingType;
  level: number;
  targetItemId?: ResourceId;
  stageRole?: RosterStageRole;
  quality?: number; // 0..12 target production/retail quality
  dailyOutput?: number; // theoretical 24h output units at 100% base speed
  activeHours?: number; // 0..24 active hours for simulation preservation
}

export interface ItemFlowBalance {
  itemId: ResourceId;
  name: string;
  producedPerDay: number;
  consumedPerDay: number;
  netPerDay: number; // produced - consumed
  status: 'balanced' | 'surplus' | 'deficit' | 'retail_buy';
  coveragePct: number | null; // produced / consumed * 100 when consumed > 0
  quality: number; // output Q (balanced/surplus) or min required buy Q (deficit/retail_buy)
  acceptsHigherQuality: boolean; // true for buy items ("Q2+ · accepts higher Q if cost-effective")
}

export interface RosterTradeOffer {
  itemId: ResourceId;
  name: string;
  quality: number; // 0..12
  acceptsHigherQuality: boolean; // true on buying items
  dailyQty: number; // theoretical 24h buy need (deficit/retail) or sellable surplus
  coveragePct: number | null; // non-null when company partially makes this item internally
  note: string;
}

export interface Roster200Override {
  trust?: number;
  lastSpokeMs?: number;
}

export interface RosterCompany {
  id: string; // "0" .. "399"
  name: string;
  level: number; // 1..45
  unlockedSlots: number; // exact game rule: 6 base, +2 every 5 levels, max 20
  cash: number; // exact real integer USD (no tier codes)
  cv: number; // real Company Value = cash + estimated facility value
  rating: string; // AAA .. C
  logoIcon: string;
  logoColor: string;
  specialty: RosterSpecialty;
  productionLineId: string;
  productionLineName: string;
  productionChain: string; // e.g. "Water, Power, Grain → Flour → Bread"
  bio: string;
  buildings: RosterBuilding[];
  itemFlows: ItemFlowBalance[]; // full 24h theoretical material balance per item
  buyingOffers: RosterTradeOffer[]; // rich buy entries with min quality & daily qty
  sellingOffers: RosterTradeOffer[]; // rich sell entries with quality & daily surplus
  totalDailyOutputUnits: number; // theoretical 24h sum across all production/research buildings
  buyingTags: string[]; // real RESOURCES[id].name strings, capped <= 5, strictly disjoint from sellingTags
  sellingTags: string[]; // real RESOURCES[id].name strings, capped <= 5, strictly disjoint from buyingTags
  trait: string; // compact 2-word persona tag
  trust: number; // -100..100
  lastSpokeMs: number;
  isExpanding: boolean;
}

export interface TagDerivationOptions {
  maxPerSide?: number;
  includeTransportBuy?: boolean;
  includeConstructionBuy?: boolean;
  constructionItems?: ResourceId[];
}

export interface RosterTokenStats {
  companyCount: number;
  totalChars: number;
  totalTokensEst: number;
  avgCharsPerCompany: number;
  avgTokensPerCompany: number;
  maxTokensSingleRow: number;
  minTokensSingleRow: number;
}

// Fixed baseline timestamp so tests are deterministic and idle minutes stay sensible.
export const ROSTER_BASE_EPOCH_MS = 1_767_168_000_000; // 2026-12-31T08:00:00Z
export const DEFAULT_ROSTER_SEED = 20261231;
export const ROSTER_SIZE = 400;
export const MAX_TAGS_PER_SIDE = 5;

export const BACKBONE_ITEM_IDS: readonly ResourceId[] = [
  'power',
  'water',
  'transport',
  'bricks',
  'cement',
  'reinforced_concrete',
  'steel',
  'silicon',
  'chemicals',
  'crude_oil',
  'wood',
  'planks',
];

export interface BackboneItemHealth {
  itemId: ResourceId;
  name: string;
  surplus: number;
  deficit: number;
  ratio: number;
}

export interface OrphanQualityEntry {
  itemId: ResourceId;
  quality: number;
  deficit: number;
  maxSupplierQ: number;
}

export interface RosterMarketHealth {
  companyCount: number;
  activePerBatch: number;
  orphanCount: number;
  orphans: OrphanQualityEntry[];
  backbone: Record<string, BackboneItemHealth>;
}

function isTradeableRosterItem(itemId: ResourceId): boolean {
  return Boolean(RESOURCES[itemId]) && !NON_EXCHANGEABLE_ITEMS.has(itemId) && !LEGACY_ITEM_IDS.has(itemId);
}

const RESOURCE_NAME_SET: Set<string> = new Set(Object.values(RESOURCES).map((r) => r.name));

export function isValidResourceName(name: string): boolean {
  return RESOURCE_NAME_SET.has(name);
}

/** Deterministic seeded PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Exact game rule: BASE_STARTING_SLOTS (6) + 2 slots every 5 company levels, capped at MAX_BUILDING_PLOTS (20). */
export function getCompanyUnlockedSlots(level: number): number {
  const safeLv = Math.max(1, Math.floor(level));
  return Math.min(
    MAX_BUILDING_PLOTS,
    BASE_STARTING_SLOTS + Math.floor(safeLv / 5) * SLOTS_UNLOCKED_PER_5_LEVELS
  );
}

/** Character-based token estimator matching prompt spec (chars / 4). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const PERSONA_TRAITS: readonly string[] = [
  'bulk seller',
  'price hawk',
  'fast payer',
  'quiet whale',
  'deal hunter',
  'steady buyer',
  'loyal trader',
  'margin chaser',
  'quality freak',
  'newbie curious',
  'spot sniper',
  'contract fan',
  'chatty broker',
  'risk taker',
  'value seeker',
  'strict grader',
  'local grower',
  'cash rich',
  'lean operator',
  'friendly peer',
];

const CONSTRUCTION_ITEM_IDS: readonly ResourceId[] = [
  'bricks',
  'cement',
  'planks',
  'reinforced_concrete',
  'construction_units',
];

const SPECIALTY_META: Record<RosterSpecialty, { icon: string; color: string }> = {
  'Agriculture & Farming': { icon: '🌾', color: '#2e7d32' },
  'Food Processing & Bakery': { icon: '🥖', color: '#c77c02' },
  'Raw Extraction': { icon: '⛏️', color: '#57534e' },
  'Energy, Water & Logistics': { icon: '⚡', color: '#0284c7' },
  'Construction & Contracting': { icon: '🧱', color: '#b45309' },
  'Basic Materials & Refining': { icon: '🏭', color: '#475569' },
  'Electronics & Robotics': { icon: '🔌', color: '#4f46e5' },
  'Automotive Manufacturing': { icon: '🚗', color: '#dc2626' },
  'Aerospace & Launch': { icon: '🚀', color: '#1d4ed8' },
  'Fashion & Luxury': { icon: '👗', color: '#be185d' },
  'Retail Chains': { icon: '🏪', color: '#0d9488' },
  'Research & Software': { icon: '🔬', color: '#7c3aed' },
  'Conglomerate Trader': { icon: '🌐', color: '#334155' },
};

interface ProductionStageSpec {
  buildingType: BuildingType;
  items: readonly ResourceId[]; // picks targetItemId(s) per stage instance
  tier: 'input' | 'mid' | 'output' | 'retail' | 'research';
  minCount?: number; // optional minimum buildings at this stage when unlocked
  weight?: number; // relative weight when scaling up building count
}

interface ProductionLineDef {
  id: string;
  name: string;
  specialty: RosterSpecialty;
  mode: 'production' | 'retail' | 'research';
  stages: readonly ProductionStageSpec[]; // ordered upstream -> mid -> downstream
  prefixes: readonly string[];
  cores: readonly string[];
  suffixes: readonly string[];
  levelBias: 'early' | 'mid' | 'high' | 'mixed';
  cashMult: number;
}

const SUFFIXES_GEN = ['Co', 'LLC', 'Group', 'Holdings', 'Ltd', 'Inc', 'Corp'] as const;

const PRODUCTION_LINES: readonly ProductionLineDef[] = [
  // --- Agriculture & Farming ---
  {
    id: 'orchard_apples',
    name: 'Orchard & Fruit Growing',
    specialty: 'Agriculture & Farming',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'farm', items: ['seeds'], tier: 'input', weight: 0.9 },
      { buildingType: 'farm', items: ['apples', 'oranges', 'grapes'], tier: 'output', weight: 2.2 },
    ],
    prefixes: ['Sunridge', 'Golden', 'Briar', 'Clover', 'Meadow', 'Valley', 'Crest', 'Willow'],
    cores: ['Orchards', 'Groves', 'Fruits', 'Harvest', 'Estates'],
    suffixes: SUFFIXES_GEN,
    levelBias: 'early',
    cashMult: 0.72,
  },
  {
    id: 'staple_crops',
    name: 'Grain & Field Crops',
    specialty: 'Agriculture & Farming',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'farm', items: ['seeds'], tier: 'input', weight: 0.8 },
      { buildingType: 'farm', items: ['grain'], tier: 'output', weight: 1.5 },
      { buildingType: 'farm', items: ['cotton'], tier: 'output', weight: 1.1 },
      { buildingType: 'farm', items: ['vegetables', 'sugarcane', 'pumpkin'], tier: 'output', weight: 1.6 },
    ],
    prefixes: ['Greenacre', 'Prairie', 'Riverbend', 'Redbarn', 'Oakwood', 'Plainview', 'Harvest'],
    cores: ['Farms', 'Fields', 'Crops', 'Agro', 'Growers'],
    suffixes: SUFFIXES_GEN,
    levelBias: 'early',
    cashMult: 0.7,
  },
  {
    id: 'seed_nursery',
    name: 'Seeds & Forestry',
    specialty: 'Agriculture & Farming',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'forest_nursery', items: ['tree'], tier: 'mid', weight: 1.0 },
      { buildingType: 'farm', items: ['seeds'], tier: 'output', weight: 1.6 },
      { buildingType: 'farm', items: ['wood'], tier: 'output', weight: 1.0 },
    ],
    prefixes: ['Cedar', 'Pine', 'Timberline', 'Sprout', 'Deepwood', 'Alder', 'Fern'],
    cores: ['Nursery', 'Timber', 'Seeds', 'Forestry', 'Botanics'],
    suffixes: SUFFIXES_GEN,
    levelBias: 'early',
    cashMult: 0.75,
  },
  {
    id: 'specialty_beans',
    name: 'Coffee & Cocoa Estates',
    specialty: 'Agriculture & Farming',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'farm', items: ['seeds'], tier: 'input', weight: 0.8 },
      { buildingType: 'farm', items: ['cocoa', 'coffee_beans'], tier: 'output', weight: 2.2 },
    ],
    prefixes: ['Highland', 'Roast', 'Amber', 'Terra', 'Tropic', 'Mesa', 'Cloud'],
    cores: ['Beans', 'Estates', 'Plantations', 'Growers', 'Agro'],
    suffixes: SUFFIXES_GEN,
    levelBias: 'early',
    cashMult: 0.78,
  },
  {
    id: 'livestock_ranch',
    name: 'Livestock & Dairy Ranch',
    specialty: 'Agriculture & Farming',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'farm', items: ['grain'], tier: 'input', weight: 0.9 },
      { buildingType: 'mill', items: ['fodder'], tier: 'mid', weight: 1.0 },
      { buildingType: 'ranch', items: ['leather'], tier: 'output', weight: 1.1 },
      { buildingType: 'ranch', items: ['cows', 'pigs', 'milk', 'eggs'], tier: 'output', weight: 1.6 },
    ],
    prefixes: ['Lonepine', 'Ironwood', 'Bluegrass', 'Saddle', 'Meadow', 'Westfield', 'Bar'],
    cores: ['Ranch', 'Livestock', 'Pastures', 'Dairy', 'Herd'],
    suffixes: SUFFIXES_GEN,
    levelBias: 'early',
    cashMult: 0.8,
  },

  // --- Food Processing & Bakery ---
  {
    id: 'grain_mill_bakery',
    name: 'Grain → Flour → Bakery',
    specialty: 'Food Processing & Bakery',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.8 },
      { buildingType: 'farm', items: ['grain', 'apples'], tier: 'input', weight: 1.3 },
      { buildingType: 'mill', items: ['flour', 'coffee'], tier: 'mid', weight: 1.2 },
      { buildingType: 'bakery', items: ['bread', 'dough', 'apple_pie'], tier: 'output', weight: 1.7 },
    ],
    prefixes: ['Hearth', 'Millstone', 'Crumb', 'Saffron', 'Bakers', 'Golden', 'Crust'],
    cores: ['Bakery', 'Milling', 'Loaves', 'Foods', 'Kitchens'],
    suffixes: ['Co', 'Works', 'LLC', 'Group', 'Ltd', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.88,
  },
  {
    id: 'orchard_beverage',
    name: 'Fruit → Juice & Beverage',
    specialty: 'Food Processing & Bakery',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.9 },
      { buildingType: 'farm', items: ['apples', 'oranges', 'sugarcane'], tier: 'input', weight: 1.4 },
      { buildingType: 'food_processing_plant', items: ['sugar'], tier: 'mid', weight: 0.9 },
      { buildingType: 'beverage_factory', items: ['ethanol'], tier: 'output', weight: 0.9 },
      { buildingType: 'beverage_factory', items: ['apple_juice', 'apple_cider', 'orange_juice', 'ginger_beer'], tier: 'output', weight: 1.4 },
    ],
    prefixes: ['Crisp', 'Pressed', 'Frosty', 'Citrus', 'Amber', 'Orchard', 'Clear'],
    cores: ['Beverage', 'Cider', 'Juices', 'Bottling', 'Drinks'],
    suffixes: ['Co', 'Works', 'Group', 'LLC', 'Ltd', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.9,
  },
  {
    id: 'dairy_pantry',
    name: 'Dairy → Cheese & Sweets',
    specialty: 'Food Processing & Bakery',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.7 },
      { buildingType: 'ranch', items: ['milk', 'eggs'], tier: 'input', weight: 1.3 },
      { buildingType: 'farm', items: ['sugarcane', 'cocoa'], tier: 'mid', weight: 1.0 },
      { buildingType: 'food_processing_plant', items: ['butter', 'cheese', 'chocolate', 'apple_icecream', 'pasta'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Maple', 'Velvet', 'Clover', 'Sweet', 'Pantry', 'Kettle', 'Alpine'],
    cores: ['Creamery', 'Foods', 'Provisions', 'Confectionery', 'Dairy'],
    suffixes: ['Co', 'Works', 'Group', 'LLC', 'Ltd', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.92,
  },
  {
    id: 'meat_packing',
    name: 'Ranch → Meat Packing',
    specialty: 'Food Processing & Bakery',
    mode: 'production',
    stages: [
      { buildingType: 'farm', items: ['grain'], tier: 'input', weight: 0.9 },
      { buildingType: 'mill', items: ['fodder'], tier: 'mid', weight: 0.9 },
      { buildingType: 'ranch', items: ['cows', 'pigs'], tier: 'mid', weight: 1.3 },
      { buildingType: 'slaughterhouse', items: ['steak', 'sausages'], tier: 'output', weight: 1.6 },
    ],
    prefixes: ['Prime', 'Hickory', 'Smokehouse', 'Redrock', 'Butcher', 'Prairie'],
    cores: ['Meats', 'Packing', 'Provisions', 'Cuts', 'Foods'],
    suffixes: ['Co', 'Works', 'LLC', 'Group', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.92,
  },
  {
    id: 'catering_kitchen',
    name: 'Prepared Meals & Catering',
    specialty: 'Food Processing & Bakery',
    mode: 'production',
    stages: [
      { buildingType: 'farm', items: ['vegetables', 'grain'], tier: 'input', weight: 1.0 },
      { buildingType: 'ranch', items: ['milk', 'cows'], tier: 'input', weight: 1.0 },
      { buildingType: 'food_processing_plant', items: ['cheese', 'pasta', 'vegetable_oil'], tier: 'mid', weight: 1.1 },
      { buildingType: 'catering', items: ['cocktails', 'hamburger', 'lasagna', 'meat_balls', 'salad', 'samosa', 'sauce'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Bistro', 'Savory', 'Copper', 'Table', 'Metro', 'Gourmet', 'Kettle'],
    cores: ['Catering', 'Meals', 'Kitchens', 'Culinary', 'Foods'],
    suffixes: ['Co', 'Group', 'LLC', 'Inc', 'Ltd'],
    levelBias: 'mid',
    cashMult: 0.94,
  },

  // --- Raw Extraction ---
  {
    id: 'metal_mining',
    name: 'Metal Ore Mining',
    specialty: 'Raw Extraction',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 1.0 },
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.8 },
      { buildingType: 'mine', items: ['gold_ore'], tier: 'output', weight: 1.5 },
      { buildingType: 'mine', items: ['iron_ore', 'bauxite', 'minerals'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Ironbark', 'Deepvein', 'Granite', 'Strata', 'Core', 'Pickaxe', 'Ridge'],
    cores: ['Mining', 'Minerals', 'Ore', 'Extraction', 'Resources'],
    suffixes: ['Corp', 'Ltd', 'Partners', 'LLC', 'Group', 'Inc'],
    levelBias: 'mid',
    cashMult: 1.05,
  },
  {
    id: 'oil_gas_drilling',
    name: 'Oil & Gas Drilling',
    specialty: 'Raw Extraction',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 1.1 },
      { buildingType: 'oil_rig', items: ['crude_oil', 'methane'], tier: 'output', weight: 2.6 },
    ],
    prefixes: ['Blackgold', 'Shale', 'Drillpoint', 'Canyon', 'Basin', 'Wildcat', 'Gusher'],
    cores: ['Oil', 'Petroleum', 'Drilling', 'Energy', 'Exploration'],
    suffixes: ['Corp', 'Ltd', 'Partners', 'LLC', 'Group', 'Inc'],
    levelBias: 'mid',
    cashMult: 1.1,
  },
  {
    id: 'quarry_aggregates',
    name: 'Sand, Clay & Limestone Quarry',
    specialty: 'Raw Extraction',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 0.9 },
      { buildingType: 'quarry', items: ['limestone'], tier: 'output', weight: 1.5 },
      { buildingType: 'quarry', items: ['sand'], tier: 'output', weight: 1.3 },
      { buildingType: 'quarry', items: ['clay'], tier: 'output', weight: 0.9 },
    ],
    prefixes: ['Basalt', 'Redrock', 'Chalk', 'Gravel', 'Stonewall', 'Flint', 'Bluff'],
    cores: ['Quarry', 'Aggregates', 'Stone', 'Resources', 'Materials'],
    suffixes: ['Corp', 'Ltd', 'LLC', 'Group', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.95,
  },

  // --- Energy, Water & Logistics ---
  {
    id: 'power_generation',
    name: 'Power Generation Grid',
    specialty: 'Energy, Water & Logistics',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'output', weight: 1.0 },
    ],
    prefixes: ['Voltline', 'Gridcore', 'Turbine', 'Current', 'Beacon', 'Spark', 'Megawatt'],
    cores: ['Power', 'Utilities', 'Energy', 'Grid', 'Electric'],
    suffixes: ['Corp', 'Co', 'LLC', 'Group', 'Inc'],
    levelBias: 'high',
    cashMult: 1.05,
  },
  {
    id: 'water_utility',
    name: 'Water Reservoir Utility',
    specialty: 'Energy, Water & Logistics',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'output', weight: 1.0 },
    ],
    prefixes: ['Clearflow', 'Aqueduct', 'Spring', 'Purestream', 'Cascade', 'Bluewell'],
    cores: ['Water', 'Utilities', 'Hydro', 'Reservoirs', 'Supply'],
    suffixes: ['Corp', 'Co', 'LLC', 'Group', 'Inc'],
    levelBias: 'early',
    cashMult: 0.85,
  },
  {
    id: 'freight_logistics',
    name: 'Shipping & Freight Logistics',
    specialty: 'Energy, Water & Logistics',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 0.8 },
      { buildingType: 'oil_rig', items: ['crude_oil'], tier: 'input', weight: 0.9 },
      { buildingType: 'refinery', items: ['diesel', 'petrol'], tier: 'mid', weight: 1.1 },
      { buildingType: 'shipping_depot', items: ['transport'], tier: 'output', weight: 2.0 },
    ],
    prefixes: ['Swiftway', 'Harbor', 'Cargo', 'Transpo', 'Route', 'Express', 'Convey'],
    cores: ['Logistics', 'Freight', 'Shipping', 'Haulage', 'Transit'],
    suffixes: ['Corp', 'Lines', 'LLC', 'Group', 'Inc'],
    levelBias: 'mid',
    cashMult: 0.95,
  },

  // --- Construction & Contracting ---
  {
    id: 'concrete_masonry',
    name: 'Quarry → Concrete & Bricks',
    specialty: 'Construction & Contracting',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 0.8 },
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.7 },
      { buildingType: 'quarry', items: ['sand', 'clay', 'limestone'], tier: 'mid', weight: 1.3 },
      { buildingType: 'concrete_plant', items: ['cement'], tier: 'output', weight: 1.5 },
      { buildingType: 'concrete_plant', items: ['bricks', 'reinforced_concrete'], tier: 'output', weight: 1.3 },
    ],
    prefixes: ['Mortar', 'Brickyard', 'Keystone', 'Cornerstone', 'Trowel', 'Kiln'],
    cores: ['Concrete', 'Masonry', 'Materials', 'Works', 'Builders'],
    suffixes: ['LLC', 'Inc', 'Group', 'Co', 'Ltd'],
    levelBias: 'mid',
    cashMult: 1.0,
  },
  {
    id: 'timber_construction',
    name: 'Timber & Structural Supplies',
    specialty: 'Construction & Contracting',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.7 },
      { buildingType: 'forest_nursery', items: ['tree'], tier: 'input', weight: 0.9 },
      { buildingType: 'farm', items: ['wood'], tier: 'mid', weight: 1.1 },
      { buildingType: 'construction_factory', items: ['beams', 'planks', 'tools', 'windows'], tier: 'output', weight: 1.9 },
    ],
    prefixes: ['Plumbline', 'Beamwork', 'Scaffold', 'Skyframe', 'Timber', 'Steelbeam'],
    cores: ['Construction', 'Struct', 'Frame', 'Supplies', 'Materials'],
    suffixes: ['LLC', 'Inc', 'Group', 'Co', 'Ltd'],
    levelBias: 'mid',
    cashMult: 1.02,
  },
  {
    id: 'general_contracting',
    name: 'Full-Stack Contracting Line',
    specialty: 'Construction & Contracting',
    mode: 'production',
    stages: [
      { buildingType: 'quarry', items: ['sand', 'limestone'], tier: 'input', weight: 1.0 },
      { buildingType: 'concrete_plant', items: ['reinforced_concrete', 'bricks'], tier: 'mid', weight: 1.2 },
      { buildingType: 'construction_factory', items: ['planks', 'beams'], tier: 'mid', weight: 1.2 },
      { buildingType: 'general_contractor', items: ['construction_units'], tier: 'output', weight: 1.6 },
    ],
    prefixes: ['Skyline', 'Buildright', 'Foundry', 'Ironframe', 'Turnkey', 'Civic'],
    cores: ['Contractors', 'Builders', 'Construction', 'Projects', 'Build'],
    suffixes: ['LLC', 'Inc', 'Group', 'Corp', 'Partners'],
    levelBias: 'mid',
    cashMult: 1.08,
  },

  // --- Basic Materials & Refining ---
  {
    id: 'mine_to_steel',
    name: 'Ore → Steel & Aluminium',
    specialty: 'Basic Materials & Refining',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 1.0 },
      { buildingType: 'mine', items: ['iron_ore', 'bauxite', 'gold_ore'], tier: 'mid', weight: 1.5 },
      { buildingType: 'factory', items: ['steel'], tier: 'output', weight: 1.6 },
      { buildingType: 'factory', items: ['aluminium', 'golden_bars'], tier: 'output', weight: 1.1 },
    ],
    prefixes: ['Crucible', 'Smelter', 'Anvil', 'Alloy', 'Forge', 'Billet', 'Ingot'],
    cores: ['Steel', 'Metals', 'Smelting', 'Alloys', 'Industries'],
    suffixes: ['Corp', 'Works', 'Inc', 'Ltd', 'Group'],
    levelBias: 'mid',
    cashMult: 1.15,
  },
  {
    id: 'chemicals_glass',
    name: 'Chemicals, Glass & Silicon',
    specialty: 'Basic Materials & Refining',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 0.9 },
      { buildingType: 'quarry', items: ['sand'], tier: 'input', weight: 1.0 },
      { buildingType: 'mine', items: ['minerals'], tier: 'mid', weight: 1.0 },
      { buildingType: 'factory', items: ['chemicals', 'glass', 'silicon', 'carbon_composite'], tier: 'output', weight: 2.0 },
    ],
    prefixes: ['Catalyst', 'Quartz', 'Pyro', 'Silica', 'Prism', 'Reagent'],
    cores: ['Chemicals', 'Materials', 'Glass', 'Industrial', 'Works'],
    suffixes: ['Corp', 'Inc', 'Ltd', 'Group', 'LLC'],
    levelBias: 'mid',
    cashMult: 1.12,
  },
  {
    id: 'crude_refining',
    name: 'Crude Oil → Fuel & Plastics',
    specialty: 'Basic Materials & Refining',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 0.9 },
      { buildingType: 'oil_rig', items: ['crude_oil', 'methane'], tier: 'mid', weight: 1.6 },
      { buildingType: 'refinery', items: ['petrol', 'diesel', 'plastic', 'carbon_fibers', 'rocket_fuel'], tier: 'output', weight: 2.0 },
    ],
    prefixes: ['Refined', 'Polymer', 'Octane', 'Petro', 'Carbon', 'Crack'],
    cores: ['Refining', 'Refinery', 'Fuels', 'Polymers', 'Petrochem'],
    suffixes: ['Corp', 'Inc', 'Ltd', 'Group', 'LLC'],
    levelBias: 'mid',
    cashMult: 1.18,
  },

  // --- Electronics & Robotics ---
  {
    id: 'components_fab',
    name: 'Ore → Silicon → Chips & E-Comps',
    specialty: 'Electronics & Robotics',
    mode: 'production',
    stages: [
      { buildingType: 'mine', items: ['minerals', 'gold_ore'], tier: 'input', weight: 1.0 },
      { buildingType: 'factory', items: ['silicon', 'chemicals'], tier: 'mid', weight: 1.4 },
      { buildingType: 'electronics_factory', items: ['electronic_components'], tier: 'output', weight: 1.4 },
      { buildingType: 'electronics_factory', items: ['processors', 'batteries'], tier: 'output', weight: 1.4 },
      { buildingType: 'electronics_factory', items: ['high_grade_e_comps', 'on_board_computer'], tier: 'output', weight: 1.0 },
    ],
    prefixes: ['Silicon', 'Circuit', 'Logic', 'Diode', 'Micro', 'Wafer', 'Signal'],
    cores: ['Semicon', 'Circuits', 'Electronics', 'Systems', 'Tech'],
    suffixes: ['Inc', 'Corp', 'Labs', 'Ltd', 'Group'],
    levelBias: 'mid',
    cashMult: 1.24,
  },
  {
    id: 'consumer_electronics',
    name: 'Silicon → E-Comps → Devices & Robotics',
    specialty: 'Electronics & Robotics',
    mode: 'production',
    stages: [
      { buildingType: 'factory', items: ['silicon', 'aluminium', 'chemicals'], tier: 'input', weight: 1.1 },
      { buildingType: 'electronics_factory', items: ['processors', 'electronic_components', 'displays', 'batteries'], tier: 'mid', weight: 1.9 },
      { buildingType: 'electronics_factory', items: ['smart_phones', 'laptops', 'tablets', 'monitors', 'televisions', 'robots'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Quantum', 'Pulse', 'Optic', 'Relay', 'Servo', 'Vector', 'Byte'],
    cores: ['Devices', 'Robotics', 'Electronics', 'Controls', 'Hardware'],
    suffixes: ['Inc', 'Corp', 'Tech', 'Ltd', 'Group'],
    levelBias: 'high',
    cashMult: 1.32,
  },

  // --- Automotive Manufacturing ---
  {
    id: 'auto_parts_assembly',
    name: 'Metals → Engines → Vehicles',
    specialty: 'Automotive Manufacturing',
    mode: 'production',
    stages: [
      { buildingType: 'mine', items: ['iron_ore', 'bauxite'], tier: 'input', weight: 0.9 },
      { buildingType: 'factory', items: ['steel', 'aluminium', 'glass'], tier: 'mid', weight: 1.2 },
      { buildingType: 'propulsion_factory', items: ['combustion_engine', 'electric_motor'], tier: 'mid', weight: 1.1 },
      { buildingType: 'car_factory', items: ['car_body', 'basic_interior', 'luxury_car_interior', 'economy_car', 'economy_e_car', 'luxury_car', 'luxury_e_car', 'truck', 'bulldozer'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Torque', 'Axle', 'Revline', 'Piston', 'Chassis', 'Turbo', 'Drive', 'Vanguard'],
    cores: ['Motors', 'Automotive', 'Coachworks', 'Vehicles', 'Carworks'],
    suffixes: ['Corp', 'Inc', 'Group', 'Ltd', 'Motors'],
    levelBias: 'high',
    cashMult: 1.38,
  },

  // --- Aerospace & Launch ---
  {
    id: 'aero_propulsion_line',
    name: 'Materials → Avionics → Spacecraft',
    specialty: 'Aerospace & Launch',
    mode: 'production',
    stages: [
      { buildingType: 'factory', items: ['aluminium', 'carbon_composite', 'steel'], tier: 'input', weight: 1.1 },
      { buildingType: 'propulsion_factory', items: ['jet_engine', 'rocket_engine', 'solid_fuel_booster', 'ion_drive'], tier: 'mid', weight: 1.2 },
      { buildingType: 'aerospace_electronics', items: ['attitude_control', 'flight_computer', 'cockpit', 'satellite', 'quadcopter'], tier: 'mid', weight: 1.2 },
      { buildingType: 'aerospace_factory', items: ['fuselage', 'wing', 'heat_shield', 'orbital_booster', 'starship', 'sub_orbital_2nd_stage'], tier: 'output', weight: 1.7 },
    ],
    prefixes: ['Orbital', 'Apogee', 'Strato', 'Zephyr', 'Thruster', 'Astro', 'Nova', 'Helios'],
    cores: ['Aerospace', 'Propulsion', 'Dynamics', 'Avionics', 'Skyworks'],
    suffixes: ['Corp', 'Systems', 'Inc', 'Group', 'Industries'],
    levelBias: 'high',
    cashMult: 1.75,
  },
  {
    id: 'aviation_hangar',
    name: 'Propulsion → Aircraft & Rockets',
    specialty: 'Aerospace & Launch',
    mode: 'production',
    stages: [
      { buildingType: 'refinery', items: ['carbon_fibers', 'rocket_fuel'], tier: 'input', weight: 1.0 },
      { buildingType: 'aerospace_factory', items: ['wing', 'fuselage', 'propellant_tank'], tier: 'mid', weight: 1.3 },
      { buildingType: 'hangar', items: ['jumbo_jet', 'luxury_jet', 'single_engine_plane'], tier: 'output', weight: 1.3 },
      { buildingType: 'vertical_integration_facility', items: ['bfr', 'sub_orbital_rocket'], tier: 'output', weight: 1.0 },
    ],
    prefixes: ['Zenith', 'Cosmo', 'Flight', 'Mach', 'Aero', 'Altitude'],
    cores: ['Aviation', 'Hangar', 'Spacecraft', 'Flightworks', 'Launch'],
    suffixes: ['Corp', 'Systems', 'Inc', 'Group', 'Ltd'],
    levelBias: 'high',
    cashMult: 1.85,
  },

  // --- Fashion & Luxury ---
  {
    id: 'cotton_to_apparel',
    name: 'Cotton → Fabric → Apparel',
    specialty: 'Fashion & Luxury',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 0.7 },
      { buildingType: 'farm', items: ['cotton'], tier: 'input', weight: 1.2 },
      { buildingType: 'fashion_factory', items: ['fabric'], tier: 'mid', weight: 1.5 },
      { buildingType: 'fashion_factory', items: ['dress', 'sneakers', 'gloves', 'underwear'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Linen', 'Thread', 'Loom', 'Marigold', 'Tailor', 'Moda', 'Weave'],
    cores: ['Textiles', 'Apparel', 'Garments', 'Fashion', 'Studio'],
    suffixes: ['Co', 'Studio', 'Group', 'Ltd', 'House'],
    levelBias: 'mid',
    cashMult: 0.92,
  },
  {
    id: 'luxury_goods_house',
    name: 'Gold & Leather → Luxury Goods',
    specialty: 'Fashion & Luxury',
    mode: 'production',
    stages: [
      { buildingType: 'mine', items: ['gold_ore'], tier: 'input', weight: 0.9 },
      { buildingType: 'ranch', items: ['leather'], tier: 'input', weight: 1.0 },
      { buildingType: 'factory', items: ['golden_bars'], tier: 'mid', weight: 1.0 },
      { buildingType: 'fashion_factory', items: ['luxury_watch', 'handbags', 'necklace', 'stiletto_heel'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Velvet', 'Atelier', 'Silk', 'Satin', 'Ivory', 'Vogue', 'Opal'],
    cores: ['Couture', 'Luxury', 'House', 'Fashion', 'Design'],
    suffixes: ['Studio', 'House', 'Group', 'Ltd', 'Paris'],
    levelBias: 'high',
    cashMult: 1.15,
  },

  // --- Retail Chains (Pure B2B Buyers -> NPC Sales) ---
  {
    id: 'grocery_chain',
    name: 'Grocery Retail Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'grocery', items: ['apples', 'oranges', 'bread', 'cheese', 'coffee', 'chocolate', 'eggs', 'sausages'], tier: 'retail', weight: 2.2 },
    ],
    prefixes: ['Corner', 'Fresh', 'Mainstreet', 'Market', 'Union', 'Town', 'Value'],
    cores: ['Grocers', 'Market', 'Mart', 'Foods', 'Pantry'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Chains'],
    levelBias: 'mixed',
    cashMult: 0.98,
  },
  {
    id: 'restaurant_chain',
    name: 'Restaurant & Dining Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'restaurant', items: ['steak', 'cocktails', 'apple_pie', 'apple_cider', 'coffee', 'cheese', 'bread'], tier: 'retail', weight: 1.8 },
      { buildingType: 'grocery', items: ['apples', 'eggs', 'chocolate'], tier: 'retail', weight: 0.8 },
    ],
    prefixes: ['Harbor', 'Golden', 'Lantern', 'Metro', 'Grand', 'Bistro', 'Civic'],
    cores: ['Dining', 'Restaurants', 'Grille', 'Hospitality', 'Table'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Ltd'],
    levelBias: 'mid',
    cashMult: 1.05,
  },
  {
    id: 'electronics_retail',
    name: 'Electronics Retail Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'electronics_store', items: ['smart_phones', 'laptops', 'tablets', 'monitors', 'televisions', 'quadcopter'], tier: 'retail', weight: 2.2 },
    ],
    prefixes: ['Bright', 'Circuit', 'City', 'Prime', 'Digital', 'Metro', 'Pixel'],
    cores: ['Electronics', 'Stores', 'Outlets', 'TechMart', 'Retail'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Chains'],
    levelBias: 'mixed',
    cashMult: 1.08,
  },
  {
    id: 'hardware_gas_retail',
    name: 'Hardware & Fuel Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'hardware_store', items: ['bricks', 'cement', 'planks', 'tools', 'windows'], tier: 'retail', weight: 1.4 },
      { buildingType: 'gas_station', items: ['diesel', 'petrol'], tier: 'retail', weight: 1.2 },
    ],
    prefixes: ['Roadside', 'Builder', 'Highway', 'Depot', 'Supply', 'Corner', 'Pump'],
    cores: ['Hardware', 'Supply', 'Stations', 'Fuels', 'Mart'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Chains'],
    levelBias: 'mixed',
    cashMult: 0.96,
  },
  {
    id: 'auto_fashion_retail',
    name: 'Dealership & Fleet Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'car_dealership', items: ['economy_car', 'economy_e_car', 'luxury_car', 'luxury_e_car', 'truck'], tier: 'retail', weight: 1.8 },
      { buildingType: 'gas_station', items: ['diesel', 'petrol'], tier: 'retail', weight: 0.7 },
    ],
    prefixes: ['Showroom', 'Prime', 'Metro', 'Crown', 'Grand', 'AutoMall', 'Prestige'],
    cores: ['Dealers', 'Motors', 'Showrooms', 'Sales', 'AutoGroup'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Ltd'],
    levelBias: 'high',
    cashMult: 1.25,
  },
  {
    id: 'fashion_retail_chain',
    name: 'Fashion Boutique Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'fashion_store', items: ['dress', 'sneakers', 'handbags', 'luxury_watch', 'necklace', 'gloves', 'underwear'], tier: 'retail', weight: 2.2 },
    ],
    prefixes: ['Chic', 'Style', 'Runway', 'Avenue', 'Plaza', 'Moda', 'Silk'],
    cores: ['Boutiques', 'Apparel', 'Retail', 'Stores', 'Fashion'],
    suffixes: ['Group', 'Inc', 'Co', 'LLC', 'Chains'],
    levelBias: 'mid',
    cashMult: 0.98,
  },
  {
    id: 'aero_sales_office',
    name: 'Aerospace Sales Network',
    specialty: 'Retail Chains',
    mode: 'retail',
    stages: [
      { buildingType: 'sales_offices', items: ['bfr', 'jumbo_jet', 'luxury_jet', 'satellite', 'single_engine_plane', 'sub_orbital_rocket'], tier: 'retail', weight: 2.0 },
    ],
    prefixes: ['Apex', 'Meridian', 'Global', 'Summit', 'Atlas', 'Crown', 'Skyline'],
    cores: ['AeroSales', 'Brokerage', 'Leasing', 'Jets', 'Offices'],
    suffixes: ['Group', 'Corp', 'Inc', 'Ltd', 'Partners'],
    levelBias: 'high',
    cashMult: 1.65,
  },

  // --- Research & Software ---
  {
    id: 'agri_bio_rd',
    name: 'Agri & Bio Research Campus',
    specialty: 'Research & Software',
    mode: 'research',
    stages: [
      { buildingType: 'rd_lab', items: ['agri_research'], tier: 'research', weight: 1.4 },
      { buildingType: 'plant_research_center', items: ['plant_research'], tier: 'research', weight: 1.2 },
      { buildingType: 'breeding_laboratory', items: ['breeding_research'], tier: 'research', weight: 1.1 },
    ],
    prefixes: ['Helix', 'Bio', 'SeedLab', 'Verdant', 'Genom', 'Flora', 'Veritas'],
    cores: ['Research', 'BioLabs', 'Science', 'Discovery', 'Institute'],
    suffixes: ['Labs', 'Inc', 'Group', 'Ltd', 'Corp'],
    levelBias: 'mixed',
    cashMult: 1.05,
  },
  {
    id: 'physics_chem_rd',
    name: 'Physics, Chem & Software Campus',
    specialty: 'Research & Software',
    mode: 'research',
    stages: [
      { buildingType: 'physics_laboratory', items: ['electronics_research', 'energy_research', 'mining_research'], tier: 'research', weight: 1.4 },
      { buildingType: 'chemistry_laboratory', items: ['chemistry_research', 'materials_research'], tier: 'research', weight: 1.2 },
      { buildingType: 'software_rd', items: ['software'], tier: 'research', weight: 1.2 },
    ],
    prefixes: ['Cortex', 'Axiom', 'Sigma', 'Cipher', 'Lambda', 'Nexus', 'Bayes', 'Delta'],
    cores: ['Labs', 'Science', 'Software', 'Analytics', 'R&D'],
    suffixes: ['Labs', 'Inc', 'Group', 'Ltd', 'Corp'],
    levelBias: 'mixed',
    cashMult: 1.12,
  },
  {
    id: 'specialty_design_rd',
    name: 'Auto, Aero & Culinary R&D Campus',
    specialty: 'Research & Software',
    mode: 'research',
    stages: [
      { buildingType: 'automotive_rd', items: ['automotive_research'], tier: 'research', weight: 1.1 },
      { buildingType: 'launch_pad', items: ['aerospace_research'], tier: 'research', weight: 1.0 },
      { buildingType: 'fashion_design', items: ['fashion_research'], tier: 'research', weight: 1.0 },
      { buildingType: 'kitchen', items: ['recipes'], tier: 'research', weight: 1.0 },
    ],
    prefixes: ['Prism', 'Synth', 'Nova', 'Vector', 'Atelier', 'Forge', 'Pilot'],
    cores: ['Design', 'R&D', 'Foundry', 'Studios', 'Labs'],
    suffixes: ['Labs', 'Inc', 'Group', 'Ltd', 'LLC'],
    levelBias: 'high',
    cashMult: 1.15,
  },

  // --- Conglomerate Trader (Full vertical chains) ---
  {
    id: 'industrial_conglom',
    name: 'Integrated Industrial Group',
    specialty: 'Conglomerate Trader',
    mode: 'production',
    stages: [
      { buildingType: 'power_plant', items: ['power'], tier: 'input', weight: 1.1 },
      { buildingType: 'mine', items: ['iron_ore', 'bauxite', 'minerals'], tier: 'mid', weight: 1.4 },
      { buildingType: 'factory', items: ['steel', 'aluminium', 'silicon', 'chemicals'], tier: 'output', weight: 1.9 },
    ],
    prefixes: ['Meridian', 'Summit', 'Pacific', 'Atlas', 'Northstar', 'Titan', 'Omni'],
    cores: ['Holdings', 'Industries', 'Ventures', 'Capital', 'Global'],
    suffixes: ['Group', 'Corp', 'Ltd', 'Inc', 'Holdings'],
    levelBias: 'high',
    cashMult: 1.4,
  },
  {
    id: 'agri_food_conglom',
    name: 'Farm-to-Table Holding Group',
    specialty: 'Conglomerate Trader',
    mode: 'production',
    stages: [
      { buildingType: 'reservoir', items: ['water'], tier: 'input', weight: 1.0 },
      { buildingType: 'farm', items: ['grain', 'apples', 'sugarcane', 'cocoa'], tier: 'mid', weight: 1.5 },
      { buildingType: 'mill', items: ['flour'], tier: 'mid', weight: 1.0 },
      { buildingType: 'food_processing_plant', items: ['sugar', 'pasta', 'cheese', 'chocolate'], tier: 'output', weight: 1.8 },
    ],
    prefixes: ['Crossroads', 'Crown', 'Harborview', 'Key', 'Bridge', 'Alliance'],
    cores: ['Trading', 'Commerce', 'Syndicate', 'Enterprises', 'Partners'],
    suffixes: ['Group', 'Corp', 'Ltd', 'Inc', 'Holdings'],
    levelBias: 'high',
    cashMult: 1.32,
  },
];

// Realistic economic-pyramid specialty distribution quotas totaling exactly 400 companies per save.
export const SPECIALTY_QUOTAS: readonly { specialty: RosterSpecialty; count: number }[] = [
  { specialty: 'Energy, Water & Logistics', count: 64 },
  { specialty: 'Construction & Contracting', count: 44 },
  { specialty: 'Raw Extraction', count: 40 },
  { specialty: 'Basic Materials & Refining', count: 38 },
  { specialty: 'Agriculture & Farming', count: 36 },
  { specialty: 'Electronics & Robotics', count: 34 },
  { specialty: 'Retail Chains', count: 32 },
  { specialty: 'Food Processing & Bakery', count: 26 },
  { specialty: 'Fashion & Luxury', count: 22 },
  { specialty: 'Automotive Manufacturing', count: 22 },
  { specialty: 'Conglomerate Trader', count: 18 },
  { specialty: 'Research & Software', count: 14 },
  { specialty: 'Aerospace & Launch', count: 10 },
];

const LINES_BY_SPECIALTY = new Map<RosterSpecialty, ProductionLineDef[]>();
for (const line of PRODUCTION_LINES) {
  const arr = LINES_BY_SPECIALTY.get(line.specialty) ?? [];
  arr.push(line);
  // Boost backbone utility/extraction/construction line shares inside fixed specialty quotas
  // so deep organic orderbooks exist without changing SPECIALTY_QUOTAS counts.
  if (
    line.id === 'power_generation' ||
    line.id === 'water_utility' ||
    line.id === 'freight_logistics' ||
    line.id === 'quarry_aggregates' ||
    line.id === 'metal_mining' ||
    line.id === 'concrete_masonry' ||
    line.id === 'seed_nursery' ||
    line.id === 'mine_to_steel' ||
    line.id === 'chemicals_glass'
  ) {
    arr.push(line);
  }
  LINES_BY_SPECIALTY.set(line.specialty, arr);
}

function sampleLevel(rng: () => number, bias: ProductionLineDef['levelBias']): number {
  const u = rng();
  let base: number;
  if (u < 0.16) base = randInt(rng, 1, 6);
  else if (u < 0.66) base = randInt(rng, 7, 19);
  else if (u < 0.9) base = randInt(rng, 20, 30);
  else base = randInt(rng, 31, 45);

  if (bias === 'early') return clamp(base - randInt(rng, 0, 5), 1, 28);
  if (bias === 'high') return clamp(base + randInt(rng, 3, 9), 8, 45);
  return base;
}

function sampleCash(rng: () => number, level: number, mult: number): number {
  const curve = 9000 * Math.pow(level, 1.82);
  const jitter = 0.55 + rng() * 1.15;
  const raw = Math.round(curve * mult * jitter);
  return Math.max(2500, Math.round(raw / 10) * 10);
}

function computeFacilityValue(buildings: readonly RosterBuilding[]): number {
  let sum = 0;
  for (const b of buildings) {
    const def = BUILDINGS[b.buildingType];
    if (!def) continue;
    const base = def.buildCost || 10_000;
    const upg = def.upgradeBaseCost || base * 0.75;
    sum += base + Math.max(0, b.level - 1) * upg * (1 + b.level * 0.08);
  }
  return Math.round(sum);
}

function computeRating(cv: number, level: number, trust: number): string {
  const score = Math.log10(Math.max(10_000, cv)) * 18 + level * 0.9 + trust * 0.15;
  if (score >= 160) return 'AAA';
  if (score >= 146) return 'AA';
  if (score >= 132) return 'A+';
  if (score >= 118) return 'A';
  if (score >= 104) return 'BBB';
  if (score >= 90) return 'BB';
  if (score >= 76) return 'B';
  return 'C';
}

function buildUniqueName(rng: () => number, line: ProductionLineDef, used: Set<string>): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    const p = pick(rng, line.prefixes);
    const c = pick(rng, line.cores);
    const s = pick(rng, line.suffixes);
    const candidate = rng() < 0.25 ? `${p} ${c}` : `${p} ${c} ${s}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  const fallbackBase = `${pick(rng, line.prefixes)} ${pick(rng, line.cores)}`;
  const regions = ['North', 'West', 'East', 'South', 'Central', 'Metro', 'Pacific', 'Atlas', 'Valley', 'Ridge', 'Sierra', 'Harbor'];
  for (const r of regions) {
    const candidate = `${r} ${fallbackBase}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  let idx = 2;
  while (used.has(`${fallbackBase} ${idx}`)) idx++;
  const finalName = `${fallbackBase} ${idx}`;
  used.add(finalName);
  return finalName;
}

function sampleLineBuildings(
  rng: () => number,
  line: ProductionLineDef,
  level: number
): { buildings: RosterBuilding[]; unlockedSlots: number } {
  const unlockedSlots = getCompanyUnlockedSlots(level);
  // Follow real game slot progression: almost every company fills most of its unlocked plots.
  // Lv 1-2: 3..5 | Lv 3-4: 4..6 | Lv 5+: (unlocked-2)..unlocked (e.g. Lv13 -> 8..10, Lv22 -> 12..14, Lv35+ -> 18..20)
  const minFill = level <= 2 ? 3 : level <= 4 ? 4 : Math.max(5, unlockedSlots - 2);
  const maxFill = level <= 2 ? Math.min(5, unlockedSlots) : unlockedSlots;
  const targetCount = clamp(randInt(rng, minFill, maxFill), 1, MAX_BUILDING_PLOTS);

  const stages = line.stages.filter((st) => Boolean(BUILDINGS[st.buildingType]));
  if (stages.length === 0) return { buildings: [], unlockedSlots };

  // Lower-level companies may run the downstream 1-2 stages first; higher-level companies run ALL stages.
  const activeStages =
    stages.length <= 2 || level >= 10
      ? stages
      : stages.slice(Math.max(0, stages.length - (level <= 4 ? 2 : 3)));

  const out: RosterBuilding[] = [];

  // Pass 1: Place at least 1 building for every active stage so the full vertical chain exists.
  for (let i = 0; i < activeStages.length && out.length < targetCount; i++) {
    const st = activeStages[i];
    const targetItemId = pick(rng, st.items);
    const bLvl = clamp(Math.round(level * (0.38 + rng() * 0.42)), 1, 20);
    out.push({
      buildingType: st.buildingType,
      level: bLvl,
      targetItemId,
      stageRole: st.tier,
    });
  }

  // Pass 2: Scale out remaining unlocked plots weighted by stage importance (more output/mid capacity).
  const totalWeight = activeStages.reduce((acc, s) => acc + (s.weight ?? 1), 0);
  while (out.length < targetCount) {
    let r = rng() * totalWeight;
    let pickIdx = activeStages.length - 1;
    for (let i = 0; i < activeStages.length; i++) {
      r -= activeStages[i].weight ?? 1;
      if (r <= 0) {
        pickIdx = i;
        break;
      }
    }
    const st = activeStages[pickIdx];
    const existingItems = new Set(
      out.filter((b) => b.buildingType === st.buildingType && b.stageRole === st.tier).map((b) => b.targetItemId)
    );
    const unusedItems = st.items.filter((x) => !existingItems.has(x));
    const targetItemId = unusedItems.length > 0 && rng() < 0.72 ? pick(rng, unusedItems) : pick(rng, st.items);
    const bLvl = clamp(Math.round(level * (0.28 + rng() * 0.45)), 1, 20);
    out.push({
      buildingType: st.buildingType,
      level: bLvl,
      targetItemId,
      stageRole: st.tier,
    });
  }

  // Sort upstream -> mid -> output (keeping retail/research grouped cleanly).
  const tierOrder = (r?: RosterStageRole) =>
    r === 'input' ? 0 : r === 'mid' ? 1 : r === 'output' ? 2 : r === 'retail' ? 3 : 4;
  out.sort((a, b) => tierOrder(a.stageRole) - tierOrder(b.stageRole));

  return { buildings: out, unlockedSlots };
}

function getBuildingRecipe(b: RosterBuilding) {
  const def = BUILDINGS[b.buildingType];
  if (!def || def.isRetail || def.category === 'Sales' || !def.recipes?.length) return undefined;
  return (b.targetItemId ? def.recipes.find((r) => r.outputId === b.targetItemId) : undefined) ?? def.recipes[0];
}

/** Exact game rule (src/sim/engine.ts:2530): producing Q>=1 requires every input at Q-1 or higher. */
export function getRequiredInputQuality(outputQuality: number): number {
  const q = clamp(Math.floor(outputQuality), 0, 12);
  return q >= 1 ? q - 1 : 0;
}

/** Theoretical 24h output & input consumption for a single building at 100% baseline speed. */
export function computeBuildingDailyStats(b: RosterBuilding): {
  outputItemId?: ResourceId;
  dailyOutput: number;
  inputsPerDay: Array<{ itemId: ResourceId; qty: number }>;
} {
  const recipe = getBuildingRecipe(b);
  if (!recipe) return { dailyOutput: 0, inputsPerDay: [] };
  const levelScale = Math.max(1, b.level);
  const q = clamp(Math.floor(b.quality ?? 0), 0, 12);
  const baseUph = recipe.l1UnitsPerHour ?? recipe.outputQty / Math.max(0.01, recipe.hoursPerBatch);
  // Forest Nursery batch time scales by (1 + q * 0.25) in engine.ts:2479
  const qualityTimeMult = b.buildingType === 'forest_nursery' ? 1 + q * 0.25 : 1;
  const dailyOutput = (baseUph * levelScale * 24) / qualityTimeMult;
  const batchesPerDay = dailyOutput / Math.max(0.01, recipe.outputQty);
  const inputsPerDay = recipe.inputs.map((inp) => ({
    itemId: inp.itemId,
    qty:
      b.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
        ? dailyOutput * 0.125
        : inp.qty * batchesPerDay,
  }));
  return { outputItemId: recipe.outputId, dailyOutput, inputsPerDay };
}

function sampleBaseOutputQuality(rng: () => number, companyLevel: number, trait: string): number {
  // Consolidate liquidity heavily into Q0-Q3 like Sim Companies; Q4-Q5 only for high-level specialists.
  const isSpecialist = trait === 'quality freak' || trait === 'strict grader';
  let base: number;
  if (companyLevel <= 6) base = rng() < 0.7 ? 0 : 1;
  else if (companyLevel <= 16) base = randInt(rng, 0, 2);
  else if (companyLevel <= 27) base = randInt(rng, 1, 3);
  else if (companyLevel <= 36) base = randInt(rng, 2, 3);
  else base = randInt(rng, 2, 4);
  const bonus = isSpecialist && companyLevel >= 20 ? 1 : 0;
  return clamp(base + bonus, 0, 12);
}

/**
 * Compute full 24h theoretical item balance, classify balanced/surplus/deficit/retail_buy,
 * and determine exact quality requirement per item (buy items accept higher Q if cost-effective).
 */
export function computeCompanyItemFlows(buildings: readonly RosterBuilding[]): ItemFlowBalance[] {
  const prod = new Map<ResourceId, number>();
  const cons = new Map<ResourceId, number>();
  const outQual = new Map<ResourceId, number>();
  const minBuyQual = new Map<ResourceId, number>();
  const retailItems = new Set<ResourceId>();
  const retailQual = new Map<ResourceId, number>();

  for (const b of buildings) {
    const def = BUILDINGS[b.buildingType];
    if (!def) continue;
    const bQ = clamp(Math.floor(b.quality ?? 0), 0, 12);
    if (def.isRetail || def.category === 'Sales') {
      const targetId =
        b.targetItemId && def.sellsItems?.includes(b.targetItemId)
          ? b.targetItemId
          : def.sellsItems?.[0];
      if (targetId) {
        retailItems.add(targetId);
        retailQual.set(targetId, Math.max(retailQual.get(targetId) ?? 0, bQ));
      }
      continue;
    }
    const stats = computeBuildingDailyStats(b);
    if (stats.outputItemId && stats.dailyOutput > 0) {
      prod.set(stats.outputItemId, (prod.get(stats.outputItemId) ?? 0) + stats.dailyOutput);
      outQual.set(stats.outputItemId, Math.max(outQual.get(stats.outputItemId) ?? 0, bQ));
    }
    const reqInQ = getRequiredInputQuality(bQ);
    for (const inp of stats.inputsPerDay) {
      cons.set(inp.itemId, (cons.get(inp.itemId) ?? 0) + inp.qty);
      minBuyQual.set(inp.itemId, Math.max(minBuyQual.get(inp.itemId) ?? 0, reqInQ));
    }
  }

  const allIds = new Set<ResourceId>([...prod.keys(), ...cons.keys(), ...retailItems]);
  const flows: ItemFlowBalance[] = [];

  for (const itemId of allIds) {
    const def = RESOURCES[itemId];
    if (!def) continue;
    const produced = Math.round(prod.get(itemId) ?? 0);
    const consumed = Math.round(cons.get(itemId) ?? 0);
    const net = produced - consumed;

    let status: ItemFlowBalance['status'];
    let coveragePct: number | null = null;
    let quality = 0;
    let acceptsHigherQuality = false;

    if (retailItems.has(itemId) && produced === 0 && consumed === 0) {
      status = 'retail_buy';
      quality = retailQual.get(itemId) ?? 0;
      acceptsHigherQuality = true;
    } else if (consumed > 0 && produced > 0) {
      coveragePct = Math.round((produced / consumed) * 100);
      if (coveragePct < 85) {
        status = 'deficit';
        quality = minBuyQual.get(itemId) ?? 0;
        acceptsHigherQuality = true;
      } else if (coveragePct <= 145) {
        status = 'balanced';
        quality = outQual.get(itemId) ?? minBuyQual.get(itemId) ?? 0;
      } else {
        status = 'surplus';
        quality = outQual.get(itemId) ?? 0;
      }
    } else if (consumed > 0 && produced === 0) {
      status = 'deficit';
      coveragePct = 0;
      quality = minBuyQual.get(itemId) ?? 0;
      acceptsHigherQuality = true;
    } else {
      status = 'surplus';
      quality = outQual.get(itemId) ?? 0;
    }

    const supportsQ = itemSupportsQuality(itemId);
    if (!supportsQ) {
      quality = 0;
      acceptsHigherQuality = false;
    }

    flows.push({
      itemId,
      name: def.name,
      producedPerDay: produced,
      consumedPerDay: consumed,
      netPerDay: net,
      status,
      coveragePct,
      quality,
      acceptsHigherQuality,
    });
  }

  const order: Record<ItemFlowBalance['status'], number> = {
    surplus: 0,
    balanced: 1,
    deficit: 2,
    retail_buy: 3,
  };
  flows.sort((a, b) => order[a.status] - order[b.status] || Math.abs(b.netPerDay) - Math.abs(a.netPerDay));
  return flows;
}

/**
 * Balance upstream building levels against downstream daily consumption (near-balanced by default,
 * with realistic partial self-supply and occasional surplus exporters) and propagate exact Q rules.
 */
function balanceAndGradeBuildings(
  rng: () => number,
  buildings: RosterBuilding[],
  companyLevel: number,
  trait: string
): RosterBuilding[] {
  const maxLv = clamp(Math.max(3, Math.round(companyLevel * 0.85) + 2), 3, 20);
  const baseQ = sampleBaseOutputQuality(rng, companyLevel, trait);
  const graded = buildings.map((b) => {
    const r = getBuildingRecipe(b);
    const q = r && !itemSupportsQuality(r.outputId) ? 0 : baseQ;
    return { ...b, quality: q };
  });

  // Assign a company-wide supply balance style per internal item:
  // ~65% balanced/near-balanced (0.95..1.25x), ~25% partial self-supply (0.42..0.76x, buys rest), ~10% surplus exporter (1.55..1.9x).
  const itemRatioTarget = new Map<ResourceId, number>();
  const getTargetRatio = (itemId: ResourceId) => {
    let ratio = itemRatioTarget.get(itemId);
    if (ratio === undefined) {
      const roll = rng();
      ratio =
        roll < 0.65
          ? 0.96 + rng() * 0.28
          : roll < 0.9
            ? 0.44 + rng() * 0.32
            : 1.55 + rng() * 0.35;
      itemRatioTarget.set(itemId, ratio);
    }
    return ratio;
  };

  // Bottom-up level balance (2 passes so mid->input and water->power converge).
  const rolePriority = (r?: RosterStageRole) =>
    r === 'output' || r === 'research' ? 0 : r === 'mid' ? 1 : r === 'input' ? 2 : 3;

  for (let pass = 0; pass < 2; pass++) {
    const demand = new Map<ResourceId, number>();
    for (const b of graded) {
      const stats = computeBuildingDailyStats(b);
      for (const inp of stats.inputsPerDay) {
        demand.set(inp.itemId, (demand.get(inp.itemId) ?? 0) + inp.qty);
      }
    }

    const producersByItem = new Map<ResourceId, RosterBuilding[]>();
    for (const b of graded) {
      const r = getBuildingRecipe(b);
      if (!r) continue;
      const list = producersByItem.get(r.outputId) ?? [];
      list.push(b);
      producersByItem.set(r.outputId, list);
    }

    // Balance mid-stage first, then upstream input stages (so e.g. reservoir sees final farm+mill water need).
    const itemsToBalance = [...producersByItem.keys()].sort((a, b) => {
      const ra = Math.min(...(producersByItem.get(a) ?? []).map((x) => rolePriority(x.stageRole)));
      const rb = Math.min(...(producersByItem.get(b) ?? []).map((x) => rolePriority(x.stageRole)));
      return ra - rb;
    });

    for (const itemId of itemsToBalance) {
      const need = demand.get(itemId) ?? 0;
      if (need <= 0) continue;
      const prods = producersByItem.get(itemId) ?? [];
      if (prods.length === 0) continue;
      // Don't crush primary output-stage buildings that also happen to be consumed by a sibling.
      if (prods.every((p) => p.stageRole === 'output' || p.stageRole === 'research')) continue;

      const oneLvStats = computeBuildingDailyStats({ ...prods[0], level: 1 });
      if (oneLvStats.dailyOutput <= 0) continue;

      const targetRatio = getTargetRatio(itemId);
      const desiredTotalLevels = (need * targetRatio) / oneLvStats.dailyOutput;
      const totalLevels = clamp(Math.round(desiredTotalLevels), prods.length, prods.length * maxLv);

      const baseShare = Math.floor(totalLevels / prods.length);
      let remainder = totalLevels - baseShare * prods.length;
      for (const p of prods) {
        p.level = clamp(baseShare + (remainder > 0 ? 1 : 0), 1, maxLv);
        if (remainder > 0) remainder--;
      }
    }
  }

  // Exact game-rule quality propagation (backwards from consumers to upstream producers).
  // Output/research/retail start at baseQ; upstream producer gets at least max(consumerQ - 1, 0).
  for (let pass = 0; pass < 3; pass++) {
    const reqQByItem = new Map<ResourceId, number>();
    for (const b of graded) {
      const r = getBuildingRecipe(b);
      if (!r) continue;
      const reqInQ = getRequiredInputQuality(b.quality ?? 0);
      for (const inp of r.inputs) {
        if (!itemSupportsQuality(inp.itemId)) continue;
        reqQByItem.set(inp.itemId, Math.max(reqQByItem.get(inp.itemId) ?? 0, reqInQ));
      }
    }
    for (const b of graded) {
      const r = getBuildingRecipe(b);
      if (!r) continue;
      if (!itemSupportsQuality(r.outputId)) {
        b.quality = 0;
        continue;
      }
      const needed = reqQByItem.get(r.outputId);
      if (needed !== undefined) {
        // Keep upstream at needed Q (or baseQ-1 if pure primary, never below required input Q).
        const curQ = b.quality ?? 0;
        const targetUpstream =
          b.stageRole === 'output' || b.stageRole === 'research'
            ? Math.max(curQ, needed)
            : needed;
        b.quality = clamp(targetUpstream, 0, 12);
      }
    }
  }

  // Stamp final theoretical 24h output onto every building (reflecting final level & quality).
  for (const b of graded) {
    const stats = computeBuildingDailyStats(b);
    b.dailyOutput = Math.round(stats.dailyOutput);
  }

  return graded;
}

function buildChainSummary(buildings: readonly RosterBuilding[]): string {
  const tierMap: Array<{ role: RosterStageRole; items: Set<string> }> = [
    { role: 'input', items: new Set() },
    { role: 'mid', items: new Set() },
    { role: 'output', items: new Set() },
    { role: 'retail', items: new Set() },
    { role: 'research', items: new Set() },
  ];
  for (const b of buildings) {
    const bucket = tierMap.find((t) => t.role === b.stageRole) ?? tierMap[2];
    const label = b.targetItemId
      ? RESOURCES[b.targetItemId]?.name ?? b.targetItemId
      : BUILDINGS[b.buildingType]?.shortName ?? b.buildingType;
    bucket.items.add(label);
  }
  return tierMap
    .filter((t) => t.items.size > 0)
    .map((t) => [...t.items].slice(0, 4).join(', '))
    .join(' → ');
}

function addUniqueDisjoint(
  list: string[],
  seen: Set<string>,
  blocked: Set<string>,
  itemId: ResourceId,
  maxLen: number
): boolean {
  if (list.length >= maxLen) return false;
  const def = RESOURCES[itemId];
  if (!def || !def.name) return false;
  if (seen.has(def.name) || blocked.has(def.name)) return false;
  seen.add(def.name);
  list.push(def.name);
  return true;
}

function fmtCompactQty(n: number): string {
  const abs = Math.abs(Math.round(n));
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(abs / 1000)}k`;
  if (abs >= 1_000) return `${(abs / 1000).toFixed(1)}k`;
  return String(abs);
}

/**
 * Automatically derive realistic, strictly disjoint buyingTags/sellingTags & quality-tagged offers
 * from a company's balanced 24h production line:
 * - Surplus items (`produced > 145% of consumed`, or pure output) -> sellingTags/sellingOffers ONLY.
 * - Balanced internal items (`85%..145%` coverage) -> kept INTERNAL (neither tag).
 * - Deficit items (`0%..84%` coverage, partial self-supply or external input) -> buyingTags/buyingOffers ONLY.
 * - Retail goods -> buyingTags/buyingOffers ONLY (never sellingTags).
 * - Invariant: buyingTags ∩ sellingTags === ∅ (zero overlap guaranteed).
 */
export function deriveCompanyTags(
  buildings: readonly RosterBuilding[],
  opts: TagDerivationOptions = {}
): {
  buyingTags: string[];
  sellingTags: string[];
  buyingOffers: RosterTradeOffer[];
  sellingOffers: RosterTradeOffer[];
  itemFlows: ItemFlowBalance[];
} {
  const maxPerSide = clamp(opts.maxPerSide ?? MAX_TAGS_PER_SIDE, 1, MAX_TAGS_PER_SIDE);
  const itemFlows = computeCompanyItemFlows(buildings);
  const buying: string[] = [];
  const selling: string[] = [];
  const buyingOffers: RosterTradeOffer[] = [];
  const sellingOffers: RosterTradeOffer[] = [];
  const buySeen = new Set<string>();
  const sellSeen = new Set<string>();
  const blockedFromBuy = new Set<string>();

  // Balanced & surplus internally-made items must never appear in buyingTags.
  for (const f of itemFlows) {
    if (f.status === 'balanced' || f.status === 'surplus') {
      blockedFromBuy.add(f.name);
    }
  }

  // Pass 1: Claim surplus outputs into sellingTags (prioritize primary output/research items first).
  const roleByItem = new Map<ResourceId, RosterStageRole>();
  for (const b of buildings) {
    const r = getBuildingRecipe(b);
    if (r && !roleByItem.has(r.outputId)) roleByItem.set(r.outputId, b.stageRole ?? 'output');
  }
  const surplusFlows = itemFlows
    .filter((f) => f.status === 'surplus')
    .sort((a, b) => {
      const rank = (id: ResourceId) => {
        const sr = roleByItem.get(id);
        return sr === 'output' || sr === 'research' ? 0 : sr === 'mid' ? 1 : 2;
      };
      return rank(a.itemId) - rank(b.itemId) || b.netPerDay - a.netPerDay;
    });

  for (const f of surplusFlows) {
    if (addUniqueDisjoint(selling, sellSeen, buySeen, f.itemId, maxPerSide)) {
      const cleanQ = sanitizeItemQuality(f.itemId, f.quality);
      sellingOffers.push({
        itemId: f.itemId,
        name: f.name,
        quality: cleanQ,
        acceptsHigherQuality: false,
        dailyQty: Math.max(0, f.netPerDay),
        coveragePct: f.coveragePct,
        note: itemSupportsQuality(f.itemId)
          ? `Q${cleanQ} · ${fmtCompactQty(f.netPerDay)}/day`
          : `${fmtCompactQty(f.netPerDay)}/day`,
      });
    }
  }

  // Pass 2: Add external inputs, partial-self-supply deficits, and retail target goods to buyingTags.
  const buyFlows = itemFlows
    .filter((f) => f.status === 'deficit' || f.status === 'retail_buy')
    .sort((a, b) => {
      // Prioritize partial self-supply deficits and higher volume needs first.
      const pa = a.status === 'retail_buy' ? 0 : 1;
      const pb = b.status === 'retail_buy' ? 0 : 1;
      return pa - pb || Math.abs(b.netPerDay) - Math.abs(a.netPerDay);
    });

  for (const f of buyFlows) {
    if (addUniqueDisjoint(buying, buySeen, blockedFromBuy, f.itemId, maxPerSide)) {
      const deficitQty = f.status === 'retail_buy' ? 0 : Math.max(0, f.consumedPerDay - f.producedPerDay);
      const cleanQ = sanitizeItemQuality(f.itemId, f.quality);
      const supportsQ = itemSupportsQuality(f.itemId);
      const acceptsHigher = supportsQ && f.acceptsHigherQuality;
      const qTxt = acceptsHigher ? `Q${cleanQ}+` : `Q${cleanQ}`;
      buyingOffers.push({
        itemId: f.itemId,
        name: f.name,
        quality: cleanQ,
        acceptsHigherQuality: acceptsHigher,
        dailyQty: deficitQty,
        coveragePct: f.coveragePct,
        note: !supportsQ
          ? deficitQty > 0
            ? `${fmtCompactQty(deficitQty)}/day`
            : 'logistics'
          : f.status === 'retail_buy'
            ? `${qTxt} (higher Q OK at good cost)`
            : `${qTxt} · ${fmtCompactQty(deficitQty)}/day (higher Q OK at good cost)`,
      });
    }
  }

  // Pass 3: For pure retail lines only, fill additional stocked items from sellsItems up to maxPerSide.
  for (const b of buildings) {
    const def = BUILDINGS[b.buildingType];
    if (!def || !(def.isRetail || def.category === 'Sales')) continue;
    const bQ = clamp(Math.floor(b.quality ?? 0), 0, 12);
    for (const itemId of def.sellsItems ?? []) {
      if (buying.length >= maxPerSide) break;
      if (addUniqueDisjoint(buying, buySeen, sellSeen, itemId, maxPerSide)) {
        buyingOffers.push({
          itemId,
          name: RESOURCES[itemId].name,
          quality: bQ,
          acceptsHigherQuality: true,
          dailyQty: 0,
          coveragePct: null,
          note: `Q${bQ}+ (higher Q OK at good cost)`,
        });
      }
    }
  }

  // Transport buy for non-shipping B2B sellers (no quality tiers for Transport).
  const hasShipping = buildings.some((b) => b.buildingType === 'shipping_depot');
  if (opts.includeTransportBuy && !hasShipping && selling.length > 0 && buying.length < maxPerSide) {
    if (addUniqueDisjoint(buying, buySeen, blockedFromBuy, 'transport', maxPerSide)) {
      buyingOffers.push({
        itemId: 'transport',
        name: RESOURCES.transport.name,
        quality: 0,
        acceptsHigherQuality: false,
        dailyQty: 0,
        coveragePct: null,
        note: 'shipping',
      });
    }
  }

  // Construction items for expanding companies only (always Q0).
  if (opts.includeConstructionBuy && opts.constructionItems?.length) {
    for (const cid of opts.constructionItems) {
      if (buying.length >= maxPerSide) break;
      if (addUniqueDisjoint(buying, buySeen, blockedFromBuy, cid, maxPerSide)) {
        buyingOffers.push({
          itemId: cid,
          name: RESOURCES[cid].name,
          quality: 0,
          acceptsHigherQuality: false,
          dailyQty: 0,
          coveragePct: null,
          note: 'Q0 (expansion)',
        });
      }
    }
  }

  // Final defensive invariant: strictly disjoint buy/sell tags.
  const finalBuying = buying.filter((t) => !sellSeen.has(t));
  const finalBuyOffers = buyingOffers.filter((o) => !sellSeen.has(o.name));
  return {
    buyingTags: finalBuying,
    sellingTags: selling,
    buyingOffers: finalBuyOffers,
    sellingOffers,
    itemFlows,
  };
}

function buildCompanyBio(c: {
  name: string;
  specialty: RosterSpecialty;
  productionLineName: string;
  buyingOffers: RosterTradeOffer[];
  sellingOffers: RosterTradeOffer[];
  totalDailyOutputUnits: number;
  trait: string;
  buildings: RosterBuilding[];
  isExpanding: boolean;
}): string {
  const bCount = c.buildings.length;
  const sellPart =
    c.sellingOffers.length > 0
      ? `supplying ${c.sellingOffers.map((o) => `Q${o.quality} ${o.name}`).join(', ')}`
      : 'operating retail storefronts directly for consumers';
  const buyPart =
    c.buyingOffers.length > 0
      ? `sourcing ${c.buyingOffers.map((o) => `${o.acceptsHigherQuality ? `Q${o.quality}+` : `Q${o.quality}`} ${o.name}`).join(', ')}`
      : 'self-supplied across its internal line';
  const outPart =
    c.totalDailyOutputUnits > 0
      ? ` Theoretical capacity: ~${fmtCompactQty(c.totalDailyOutputUnits)} units/24h.`
      : '';
  const expPart = c.isExpanding ? ' Currently expanding facility capacity.' : '';
  return `${c.name} operates a ${bCount}-building ${c.productionLineName} line (${c.specialty}), ${sellPart} while ${buyPart}.${outPart} Known on the trade floor as a ${c.trait}.${expPart}`;
}

const rosterCache = new Map<number, RosterCompany[]>();

function propagateCompanyQualitiesBackward(buildings: RosterBuilding[]): void {
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    const reqQByItem = new Map<ResourceId, number>();
    for (const b of buildings) {
      const r = getBuildingRecipe(b);
      if (!r) continue;
      const reqInQ = getRequiredInputQuality(b.quality ?? 0);
      for (const inp of r.inputs) {
        if (!itemSupportsQuality(inp.itemId)) continue;
        const prev = reqQByItem.get(inp.itemId) ?? 0;
        if (reqInQ > prev) reqQByItem.set(inp.itemId, reqInQ);
      }
    }
    for (const b of buildings) {
      const r = getBuildingRecipe(b);
      if (!r) continue;
      if (!itemSupportsQuality(r.outputId)) {
        if (b.quality !== 0) {
          b.quality = 0;
          changed = true;
        }
        continue;
      }
      const needed = reqQByItem.get(r.outputId);
      if (needed !== undefined && (b.quality ?? 0) < needed) {
        b.quality = clamp(needed, 0, 12);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

function recomputeCompanyDerived(c: RosterCompany): void {
  for (const b of c.buildings) {
    const stats = computeBuildingDailyStats(b);
    b.dailyOutput = Math.round(stats.dailyOutput);
  }
  const totalDailyOutputUnits = Math.round(
    c.buildings.reduce((acc, b) => acc + (b.dailyOutput ?? 0), 0)
  );
  const includeTransportBuy = c.buyingOffers.some((o) => o.itemId === 'transport');
  const constrItems: ResourceId[] = c.isExpanding
    ? c.buyingOffers
        .filter((o) => o.note === 'Q0 (expansion)')
        .map((o) => o.itemId)
    : [];
  const maxPerSide = c.isExpanding ? 5 : 4;
  const derived = deriveCompanyTags(c.buildings, {
    maxPerSide,
    includeTransportBuy,
    includeConstructionBuy: c.isExpanding && constrItems.length > 0,
    constructionItems: constrItems,
  });

  c.itemFlows = derived.itemFlows;
  c.buyingOffers = derived.buyingOffers;
  c.sellingOffers = derived.sellingOffers;
  c.buyingTags = derived.buyingTags;
  c.sellingTags = derived.sellingTags;
  c.totalDailyOutputUnits = totalDailyOutputUnits;
  c.cv = c.cash + computeFacilityValue(c.buildings);
  c.rating = computeRating(c.cv, c.level, c.trust);
  c.productionChain = buildChainSummary(c.buildings);
  c.bio = buildCompanyBio({
    name: c.name,
    specialty: c.specialty,
    productionLineName: c.productionLineName,
    buyingOffers: c.buyingOffers,
    sellingOffers: c.sellingOffers,
    totalDailyOutputUnits: c.totalDailyOutputUnits,
    trait: c.trait,
    buildings: c.buildings,
    isExpanding: c.isExpanding,
  });
}

function aggregateMarketFlows(
  companies: ReadonlyArray<Pick<RosterCompany, 'itemFlows'>>
): {
  surplusByItemQ: Map<ResourceId, Map<number, number>>;
  deficitByItemQ: Map<ResourceId, Map<number, number>>;
  producerMaxQ: Map<ResourceId, number>;
  surplusMaxQ: Map<ResourceId, number>;
  totalSurplusByItem: Map<ResourceId, number>;
  totalDeficitByItem: Map<ResourceId, number>;
} {
  const surplusByItemQ = new Map<ResourceId, Map<number, number>>();
  const deficitByItemQ = new Map<ResourceId, Map<number, number>>();
  const producerMaxQ = new Map<ResourceId, number>();
  const surplusMaxQ = new Map<ResourceId, number>();
  const totalSurplusByItem = new Map<ResourceId, number>();
  const totalDeficitByItem = new Map<ResourceId, number>();

  for (const c of companies) {
    for (const f of c.itemFlows) {
      if (!isTradeableRosterItem(f.itemId)) continue;
      const q = itemSupportsQuality(f.itemId) ? sanitizeItemQuality(f.itemId, f.quality) : 0;

      if (f.producedPerDay > 0) {
        const curMax = producerMaxQ.get(f.itemId) ?? -1;
        if (q > curMax) producerMaxQ.set(f.itemId, q);
      }

      if (f.status === 'surplus' && f.netPerDay > 0) {
        const curSMax = surplusMaxQ.get(f.itemId) ?? -1;
        if (q > curSMax) surplusMaxQ.set(f.itemId, q);

        let qMap = surplusByItemQ.get(f.itemId);
        if (!qMap) {
          qMap = new Map();
          surplusByItemQ.set(f.itemId, qMap);
        }
        qMap.set(q, (qMap.get(q) ?? 0) + f.netPerDay);
        totalSurplusByItem.set(f.itemId, (totalSurplusByItem.get(f.itemId) ?? 0) + f.netPerDay);
      } else if (f.status === 'deficit' && f.consumedPerDay > f.producedPerDay) {
        const gap = f.consumedPerDay - f.producedPerDay;
        let qMap = deficitByItemQ.get(f.itemId);
        if (!qMap) {
          qMap = new Map();
          deficitByItemQ.set(f.itemId, qMap);
        }
        qMap.set(q, (qMap.get(q) ?? 0) + gap);
        totalDeficitByItem.set(f.itemId, (totalDeficitByItem.get(f.itemId) ?? 0) + gap);
      }
    }
  }

  return {
    surplusByItemQ,
    deficitByItemQ,
    producerMaxQ,
    surplusMaxQ,
    totalSurplusByItem,
    totalDeficitByItem,
  };
}

/** Compute live global market health metrics (orphan qualities + backbone supply/demand ratios). */
export function computeRosterMarketHealth(
  companies: ReadonlyArray<Pick<RosterCompany, 'itemFlows'>>,
  activePerBatch?: number
): RosterMarketHealth {
  const agg = aggregateMarketFlows(companies);
  const orphans: OrphanQualityEntry[] = [];

  for (const [itemId, qMap] of agg.deficitByItemQ) {
    const maxSupplierQ = agg.producerMaxQ.get(itemId) ?? -1;
    for (const [reqQ, deficit] of qMap) {
      if (deficit <= 0) continue;
      if (maxSupplierQ < reqQ) {
        orphans.push({
          itemId,
          quality: reqQ,
          deficit: Math.round(deficit),
          maxSupplierQ,
        });
      }
    }
  }

  orphans.sort((a, b) => b.deficit - a.deficit || b.quality - a.quality);

  const backbone: Record<string, BackboneItemHealth> = {};
  for (const itemId of BACKBONE_ITEM_IDS) {
    const def = RESOURCES[itemId];
    if (!def) continue;
    const surplus = Math.round(agg.totalSurplusByItem.get(itemId) ?? 0);
    const deficit = Math.round(agg.totalDeficitByItem.get(itemId) ?? 0);
    const ratio = deficit > 0 ? surplus / deficit : surplus > 0 ? Infinity : 1;
    backbone[itemId] = { itemId, name: def.name, surplus, deficit, ratio };
  }

  return {
    companyCount: companies.length,
    activePerBatch: activePerBatch ?? Math.ceil(companies.length / 4),
    orphanCount: orphans.length,
    orphans,
    backbone,
  };
}

function getSupplyAtOrAboveQ(
  surplusByItemQ: Map<ResourceId, Map<number, number>>,
  itemId: ResourceId,
  reqQ: number
): number {
  const qMap = surplusByItemQ.get(itemId);
  if (!qMap) return 0;
  let sum = 0;
  for (const [q, qty] of qMap) {
    if (q >= reqQ) sum += qty;
  }
  return sum;
}

/**
 * Global post-generation market rebalancer:
 * - Pass 1: Aggregate global supply/demand per (itemId, Q)
 * - Pass 2: Eliminate orphan qualities (upgrade 1-3 top producers with backward Q-1 propagation,
 *           or step down extreme outlier consumers; rescue missing tradeable item producers)
 * - Pass 3: Gently nudge core backbone items into a soft 0.75x..1.35x macro S/D band
 */
export function rebalanceRosterMarket(companies: RosterCompany[], rng: () => number): void {
  const getValidBuildingTypes = (itemId: ResourceId): Set<BuildingType> => {
    const out = new Set<BuildingType>();
    for (const [bt, def] of Object.entries(BUILDINGS)) {
      if (def.isRetail || def.category === 'Sales') continue;
      if (def.recipes?.some((r) => r.outputId === itemId)) {
        out.add(bt as BuildingType);
      }
    }
    return out;
  };

  // Track rescued/repurposed building slots and sole-producer items so fixing one orphan never creates another
  const repurposedSlots = new Set<string>();

  // Pass 2 (iterative convergence so backward Q-1 propagation never leaves new orphans)
  for (let iter = 0; iter < 8; iter++) {
    const agg = aggregateMarketFlows(companies);
    const dirty = new Set<RosterCompany>();
    const itemProducerCounts = new Map<ResourceId, number>();
    for (const c of companies) {
      for (const b of c.buildings) {
        const oid = getBuildingRecipe(b)?.outputId;
        if (oid) itemProducerCounts.set(oid, (itemProducerCounts.get(oid) ?? 0) + 1);
      }
    }

    const entries: Array<{ itemId: ResourceId; reqQ: number; deficit: number }> = [];
    for (const [itemId, qMap] of agg.deficitByItemQ) {
      for (const [reqQ, deficit] of qMap) {
        if (deficit > 0) entries.push({ itemId, reqQ, deficit });
      }
    }
    // Fix highest qualities first so backward propagation naturally satisfies lower Qs
    entries.sort((a, b) => b.reqQ - a.reqQ || b.deficit - a.deficit);

    for (const { itemId, reqQ, deficit } of entries) {
      const supportsQ = itemSupportsQuality(itemId);
      const effectiveReqQ = supportsQ ? reqQ : 0;
      const producerCos = companies.filter((c) =>
        c.buildings.some((b) => getBuildingRecipe(b)?.outputId === itemId)
      );

      // Rescue completely unproduced tradeable items by repurposing one non-sole-producer building slot
      if (producerCos.length === 0) {
        const validTypes = getValidBuildingTypes(itemId);
        let bestCo: RosterCompany | null = null;
        let bestIdx = -1;
        let bestScore = -1;
        for (const c of companies) {
          const typeCounts = new Map<BuildingType, number>();
          for (const b of c.buildings) {
            typeCounts.set(b.buildingType, (typeCounts.get(b.buildingType) ?? 0) + 1);
          }
          for (let i = 0; i < c.buildings.length; i++) {
            const slotKey = `${c.id}:${i}`;
            if (repurposedSlots.has(slotKey)) continue;
            const b = c.buildings[i];
            if (!validTypes.has(b.buildingType)) continue;
            const curOut = getBuildingRecipe(b)?.outputId;
            if (
              curOut &&
              (itemProducerCounts.get(curOut) ?? 0) <= 1 &&
              (agg.totalDeficitByItem.get(curOut) ?? 0) > 0
            ) {
              continue;
            }
            const dupBonus = (typeCounts.get(b.buildingType) ?? 0) > 1 ? 100 : 0;
            const roleBonus = b.stageRole === 'output' ? 20 : b.stageRole === 'mid' ? 10 : 0;
            const score = dupBonus + roleBonus + c.level;
            if (score > bestScore) {
              bestScore = score;
              bestCo = c;
              bestIdx = i;
            }
          }
        }
        if (bestCo && bestIdx >= 0) {
          const prevOut = getBuildingRecipe(bestCo.buildings[bestIdx])?.outputId;
          if (prevOut) {
            itemProducerCounts.set(prevOut, Math.max(0, (itemProducerCounts.get(prevOut) ?? 1) - 1));
          }
          bestCo.buildings[bestIdx].targetItemId = itemId;
          bestCo.buildings[bestIdx].quality = supportsQ ? effectiveReqQ : 0;
          itemProducerCounts.set(itemId, (itemProducerCounts.get(itemId) ?? 0) + 1);
          repurposedSlots.add(`${bestCo.id}:${bestIdx}`);
          propagateCompanyQualitiesBackward(bestCo.buildings);
          dirty.add(bestCo);
          continue;
        }
      }

      const maxProdQ = agg.producerMaxQ.get(itemId) ?? -1;
      const supplyAtOrAboveQ = getSupplyAtOrAboveQ(agg.surplusByItemQ, itemId, effectiveReqQ);
      const hasProducerAtOrAboveQ = maxProdQ >= effectiveReqQ;
      const isCoreInput =
        itemId === 'power' || itemId === 'water' || itemId === 'seeds' || itemId === 'gold_ore';
      const hasDirectSurplusSupplier =
        (agg.surplusByItemQ.get(itemId)?.get(effectiveReqQ) ?? 0) > 0;

      const minCoverage = isCoreInput ? 0.75 : 0.55;
      if (
        hasProducerAtOrAboveQ &&
        supplyAtOrAboveQ >= deficit * minCoverage &&
        (!isCoreInput || hasDirectSurplusSupplier || supplyAtOrAboveQ >= deficit * 0.9)
      ) {
        continue;
      }

      const demandCos = companies.filter((c) =>
        c.itemFlows.some(
          (f) =>
            f.itemId === itemId &&
            f.status === 'deficit' &&
            f.consumedPerDay > f.producedPerDay &&
            (supportsQ ? sanitizeItemQuality(itemId, f.quality) : 0) === effectiveReqQ
        )
      );

      const isExtremeOutlier =
        !hasProducerAtOrAboveQ &&
        demandCos.length > 0 &&
        demandCos.length <= 2 &&
        maxProdQ >= 0 &&
        effectiveReqQ > maxProdQ + 1;

      if (!isExtremeOutlier && producerCos.length > 0) {
        // Prefer surplus exporters, then highest-level producers, then closest existing Q
        const rankedProds = [...producerCos].sort((a, b) => {
          const aSurp = a.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus') ? 1 : 0;
          const bSurp = b.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus') ? 1 : 0;
          if (bSurp !== aSurp) return bSurp - aSurp;
          if (b.level !== a.level) return b.level - a.level;
          const aMax = Math.max(
            0,
            ...a.buildings
              .filter((bl) => getBuildingRecipe(bl)?.outputId === itemId)
              .map((bl) => bl.quality ?? 0)
          );
          const bMax = Math.max(
            0,
            ...b.buildings
              .filter((bl) => getBuildingRecipe(bl)?.outputId === itemId)
              .map((bl) => bl.quality ?? 0)
          );
          return bMax - aMax;
        });

        const maxUpgradeCos = isCoreInput ? 6 : 3;
        let upgraded = 0;
        let boosted = 0;
        for (const sup of rankedProds) {
          if (upgraded >= maxUpgradeCos && boosted >= maxUpgradeCos) break;
          let touched = false;
          for (const b of sup.buildings) {
            if (getBuildingRecipe(b)?.outputId !== itemId) continue;
            const curQ = b.quality ?? 0;
            if (supportsQ && curQ < effectiveReqQ && upgraded < maxUpgradeCos) {
              b.quality = effectiveReqQ;
              touched = true;
            }
            // For severely under-supplied core inputs, gently boost matching surplus producer levels (cap 20)
            if (
              isCoreInput &&
              supplyAtOrAboveQ < deficit * minCoverage &&
              (b.quality ?? 0) >= effectiveReqQ &&
              b.level < 20 &&
              boosted < maxUpgradeCos
            ) {
              b.level = Math.min(20, b.level + 2);
              touched = true;
              boosted += 1;
            }
          }
          if (touched) {
            propagateCompanyQualitiesBackward(sup.buildings);
            dirty.add(sup);
            upgraded += 1;
          }
        }
        if (upgraded > 0) continue;
      }

      // If still orphaned or extreme outlier, step down consumer building quality so reqInQ <= maxProdQ
      const capProdQ = Math.max(0, maxProdQ);
      if (!hasProducerAtOrAboveQ && supportsQ) {
        for (const cons of demandCos) {
          let touched = false;
          const maxConsumerQ = Math.min(12, capProdQ + 1);
          for (const b of cons.buildings) {
            const rec = getBuildingRecipe(b);
            if (!rec) continue;
            if (rec.inputs.some((inp) => inp.itemId === itemId)) {
              const bQ = b.quality ?? 0;
              if (getRequiredInputQuality(bQ) > capProdQ) {
                b.quality = Math.min(bQ, maxConsumerQ);
                touched = true;
              }
            }
          }
          if (touched) dirty.add(cons);
        }
      }
    }

    if (dirty.size === 0) break;
    for (const c of dirty) {
      for (let qPass = 0; qPass < 4; qPass++) {
        let changed = false;
        const maxOutQ = new Map<ResourceId, number>();
        for (const b of c.buildings) {
          const st = computeBuildingDailyStats(b);
          if (st.outputItemId) {
            maxOutQ.set(st.outputItemId, Math.max(maxOutQ.get(st.outputItemId) ?? 0, b.quality ?? 0));
          }
        }
        for (const b of c.buildings) {
          const st = computeBuildingDailyStats(b);
          const q = b.quality ?? 0;
          const reqIn = getRequiredInputQuality(q);
          for (const inp of st.inputsPerDay) {
            const internalQ = maxOutQ.get(inp.itemId);
            if (internalQ !== undefined && internalQ < reqIn) {
              b.quality = Math.min(q, internalQ + 1);
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
      recomputeCompanyDerived(c);
    }
  }

  // Final strict safety guarantee: zero remaining orphan qualities
  for (let pass = 0; pass < 4; pass++) {
    const agg = aggregateMarketFlows(companies);
    const dirty = new Set<RosterCompany>();
    for (const [itemId, qMap] of agg.deficitByItemQ) {
      const supportsQ = itemSupportsQuality(itemId);
      if (!supportsQ) continue;
      const maxProdQ = agg.producerMaxQ.get(itemId) ?? -1;
      for (const [reqQ, deficit] of qMap) {
        if (deficit <= 0 || maxProdQ >= reqQ) continue;
        const capQ = Math.max(0, maxProdQ);
        for (const c of companies) {
          let touched = false;
          for (const b of c.buildings) {
            const rec = getBuildingRecipe(b);
            if (!rec || !rec.inputs.some((inp) => inp.itemId === itemId)) continue;
            if (getRequiredInputQuality(b.quality ?? 0) > capQ) {
              b.quality = Math.min(b.quality ?? 0, Math.min(12, capQ + 1));
              touched = true;
            }
          }
          if (touched) dirty.add(c);
        }
      }
    }
    if (dirty.size === 0) break;
    for (const c of dirty) {
      for (let qPass = 0; qPass < 4; qPass++) {
        let changed = false;
        const maxOutQ = new Map<ResourceId, number>();
        for (const b of c.buildings) {
          const st = computeBuildingDailyStats(b);
          if (st.outputItemId) {
            maxOutQ.set(st.outputItemId, Math.max(maxOutQ.get(st.outputItemId) ?? 0, b.quality ?? 0));
          }
        }
        for (const b of c.buildings) {
          const st = computeBuildingDailyStats(b);
          const q = b.quality ?? 0;
          const reqIn = getRequiredInputQuality(q);
          for (const inp of st.inputsPerDay) {
            const internalQ = maxOutQ.get(inp.itemId);
            if (internalQ !== undefined && internalQ < reqIn) {
              b.quality = Math.min(q, internalQ + 1);
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
      recomputeCompanyDerived(c);
    }
  }

  // Pass 3: Soft macro supply/demand band for core backbone + critical inputs.
  // High-volume backbone staples get a deeper [0.90x .. 1.55x] buffer so live books stay full without Reserve.
  // Process industrial/materials first and utilities (water, power) last so downstream adjustments settle first.
  const HIGH_VOLUME_PASS3 = new Set<ResourceId>([
    'water',
    'power',
    'transport',
    'seeds',
    'minerals',
    'crude_oil',
    'iron_ore',
    'gold_ore',
    'steel',
    'sand',
    'clay',
    'bricks',
    'cement',
    'reinforced_concrete',
    'limestone',
    'wood',
    'planks',
    'chemicals',
    'silicon',
    'carbon_fibers',
  ]);
  const pass3Order: ResourceId[] = Array.from(
    new Set<ResourceId>([
      ...BACKBONE_ITEM_IDS.filter((id) => id !== 'water' && id !== 'power'),
      'grain',
      'cotton',
      'leather',
      'fabric',
      'limestone',
      'sand',
      'electronic_components',
      'processors',
      'batteries',
      'displays',
      'seeds',
      'gold_ore',
      'ethanol',
      'water',
      'power',
    ])
  );
  for (const itemId of pass3Order) {
    if (!RESOURCES[itemId]) continue;
    const exporters = companies.filter((c) =>
      c.buildings.some((b) => getBuildingRecipe(b)?.outputId === itemId)
    );
    if (exporters.length === 0) continue;

    const isBackbone = HIGH_VOLUME_PASS3.has(itemId);
    const minRatio = isBackbone ? 0.9 : 0.75;
    const maxRatio = isBackbone ? 1.55 : 1.35;

    for (let step = 0; step < 100; step++) {
      const agg = aggregateMarketFlows(companies);
      const totalDef = agg.totalDeficitByItem.get(itemId) ?? 0;
      const totalSup = agg.totalSurplusByItem.get(itemId) ?? 0;
      if (totalDef <= 0) break;
      const ratio = totalSup / totalDef;
      if (ratio >= minRatio && ratio <= maxRatio) break;

      const growing = ratio < minRatio;
      const candidates = exporters
        .filter((c) => {
          const matchingBldgs = c.buildings.filter((b) => getBuildingRecipe(b)?.outputId === itemId);
          const canMove = matchingBldgs.some((b) => (growing ? b.level < 20 : b.level > 1));
          if (!canMove) return false;
          if (growing) return true;
          return c.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus');
        })
        .sort((a, b) => {
          const aSurp = a.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus') ? 1 : 0;
          const bSurp = b.itemFlows.some((f) => f.itemId === itemId && f.status === 'surplus') ? 1 : 0;
          if (bSurp !== aSurp) return bSurp - aSurp;
          const aLv = a.buildings.find((bl) => getBuildingRecipe(bl)?.outputId === itemId)?.level ?? 1;
          const bLv = b.buildings.find((bl) => getBuildingRecipe(bl)?.outputId === itemId)?.level ?? 1;
          return growing ? aLv - bLv : bLv - aLv;
        });
      if (candidates.length === 0) break;

      const pickCount = Math.min(isBackbone ? 16 : 12, candidates.length);
      let anyChanged = false;
      const deltaMag = randInt(rng, 1, 3);
      for (let i = 0; i < pickCount; i++) {
        const co = candidates[i];
        let touched = 0;
        for (const b of co.buildings) {
          if (getBuildingRecipe(b)?.outputId !== itemId) continue;
          const nextLv = clamp(b.level + (growing ? deltaMag : -deltaMag), 1, 20);
          if (nextLv !== b.level) {
            b.level = nextLv;
            touched += 1;
            if (touched >= 3) break;
          }
        }
        if (touched > 0) {
          recomputeCompanyDerived(co);
          anyChanged = true;
        }
      }
      if (!anyChanged) break;
    }
  }
}

/** Generate a seeded 400-company roster with balanced, quality-graded production lines and IDs "0".."399". */
export function generateRoster200(seed = DEFAULT_ROSTER_SEED): RosterCompany[] {
  const normSeed = Number.isFinite(seed) && seed > 0 ? Math.floor(seed) : DEFAULT_ROSTER_SEED;
  const rng = mulberry32(normSeed);
  const usedNames = new Set<string>();
  const companies: RosterCompany[] = [];
  let seq = 0;

  for (const quota of SPECIALTY_QUOTAS) {
    const lines = LINES_BY_SPECIALTY.get(quota.specialty) ?? [];
    if (lines.length === 0) continue;

    for (let i = 0; i < quota.count && seq < ROSTER_SIZE; i++) {
      const id = String(seq++);
      const line = lines[(i + randInt(rng, 0, lines.length - 1)) % lines.length];
      const name = buildUniqueName(rng, line, usedNames);
      const level = sampleLevel(rng, line.levelBias);
      const cash = sampleCash(rng, level, line.cashMult);
      const trait = pick(rng, PERSONA_TRAITS);
      const { buildings: rawBuildings, unlockedSlots } = sampleLineBuildings(rng, line, level);
      const buildings = balanceAndGradeBuildings(rng, rawBuildings, level, trait);
      const totalDailyOutputUnits = Math.round(
        buildings.reduce((acc, b) => acc + (b.dailyOutput ?? 0), 0)
      );

      const isExpanding = rng() < 0.16;
      const includeTransportBuy = rng() < 0.3;
      const constrPick: ResourceId[] = isExpanding ? [pick(rng, CONSTRUCTION_ITEM_IDS)] : [];

      const maxPerSide = isExpanding ? 5 : 4;
      const { buyingTags, sellingTags, buyingOffers, sellingOffers, itemFlows } = deriveCompanyTags(buildings, {
        maxPerSide,
        includeTransportBuy,
        includeConstructionBuy: isExpanding,
        constructionItems: constrPick,
      });

      const trust = randInt(rng, -25, 50);
      const cv = cash + computeFacilityValue(buildings);
      const rating = computeRating(cv, level, trust);
      const meta = SPECIALTY_META[line.specialty];
      const productionChain = buildChainSummary(buildings);
      const bio = buildCompanyBio({
        name,
        specialty: line.specialty,
        productionLineName: line.name,
        buyingOffers,
        sellingOffers,
        totalDailyOutputUnits,
        trait,
        buildings,
        isExpanding,
      });

      const idleBucket = rng();
      const idleMinutes =
        idleBucket < 0.25
          ? randInt(rng, 2, 45)
          : idleBucket < 0.65
            ? randInt(rng, 46, 360)
            : idleBucket < 0.9
              ? randInt(rng, 361, 1440)
              : randInt(rng, 1441, 5760);

      companies.push({
        id,
        name,
        level,
        unlockedSlots,
        cash,
        cv,
        rating,
        logoIcon: meta.icon,
        logoColor: meta.color,
        specialty: line.specialty,
        productionLineId: line.id,
        productionLineName: line.name,
        productionChain,
        bio,
        buildings,
        itemFlows,
        buyingOffers,
        sellingOffers,
        totalDailyOutputUnits,
        buyingTags,
        sellingTags,
        trait,
        trust,
        lastSpokeMs: ROSTER_BASE_EPOCH_MS - idleMinutes * 60_000,
        isExpanding,
      });
    }
  }

  rebalanceRosterMarket(companies, rng);
  return companies;
}

export function getRoster200(seed = DEFAULT_ROSTER_SEED): RosterCompany[] {
  const normSeed = Number.isFinite(seed) && seed > 0 ? Math.floor(seed) : DEFAULT_ROSTER_SEED;
  let cached = rosterCache.get(normSeed);
  if (!cached) {
    if (rosterCache.size > 8) rosterCache.clear();
    cached = generateRoster200(normSeed);
    rosterCache.set(normSeed, cached);
  }
  return cached;
}

export function applyRoster200Overrides(
  roster: readonly RosterCompany[],
  overrides?: Record<string, Roster200Override>
): RosterCompany[] {
  if (!overrides) return roster.map((c) => ({ ...c }));
  return roster.map((c) => {
    const ov = overrides[c.id];
    if (!ov) return { ...c };
    return {
      ...c,
      trust: typeof ov.trust === 'number' && Number.isFinite(ov.trust) ? clamp(Math.round(ov.trust), -100, 100) : c.trust,
      lastSpokeMs: typeof ov.lastSpokeMs === 'number' && Number.isFinite(ov.lastSpokeMs) ? ov.lastSpokeMs : c.lastSpokeMs,
    };
  });
}

export function formatIdleMinutes(lastSpokeMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - lastSpokeMs) / 60_000));
}

function formatStage1Offer(offer: RosterTradeOffer): string {
  const qTag = `Q${offer.quality}${offer.acceptsHigherQuality ? '+' : ''}`;
  return offer.dailyQty > 0
    ? `${offer.name} ${qTag} ${fmtCompactQty(offer.dailyQty)}/d`
    : `${offer.name} ${qTag}`;
}

/**
 * Exact Stage-1 row format (NO trReady, NO cash tier codes, NO item codes):
 * id|lv|cash|buys|sells|trust|idleM|trait
 * Offers in buys/sells encode RosterTradeOffer fields: Item Qn[+][ qty/d]
 */
export function formatRoster200Row(company: RosterCompany, nowMs = ROSTER_BASE_EPOCH_MS): string {
  const buys =
    company.buyingOffers.length > 0
      ? company.buyingOffers.map(formatStage1Offer).join(',')
      : company.buyingTags.length > 0
        ? company.buyingTags.join(',')
        : '-';
  const sells =
    company.sellingOffers.length > 0
      ? company.sellingOffers.map(formatStage1Offer).join(',')
      : company.sellingTags.length > 0
        ? company.sellingTags.join(',')
        : '-';
  const idleM = formatIdleMinutes(company.lastSpokeMs, nowMs);
  return `${company.id}|${company.level}|${Math.round(company.cash)}|${buys}|${sells}|${Math.round(company.trust)}|${idleM}|${company.trait}`;
}

export function formatRoster200Table(roster: readonly RosterCompany[], nowMs = ROSTER_BASE_EPOCH_MS): string {
  return roster.map((c) => formatRoster200Row(c, nowMs)).join('\n');
}

export function measureRosterTokens(
  roster: readonly RosterCompany[],
  nowMs = ROSTER_BASE_EPOCH_MS
): RosterTokenStats {
  let totalChars = 0;
  let maxRow = 0;
  let minRow = Number.POSITIVE_INFINITY;
  for (let i = 0; i < roster.length; i++) {
    const row = formatRoster200Row(roster[i], nowMs);
    const len = row.length + (i < roster.length - 1 ? 1 : 0);
    totalChars += len;
    const tok = estimateTokens(row);
    if (tok > maxRow) maxRow = tok;
    if (tok < minRow) minRow = tok;
  }
  const count = roster.length || 1;
  const totalTokensEst = estimateTokens('x'.repeat(totalChars));
  return {
    companyCount: roster.length,
    totalChars,
    totalTokensEst,
    avgCharsPerCompany: Number((totalChars / count).toFixed(1)),
    avgTokensPerCompany: Number((totalTokensEst / count).toFixed(2)),
    maxTokensSingleRow: maxRow,
    minTokensSingleRow: Number.isFinite(minRow) ? minRow : 0,
  };
}
