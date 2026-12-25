import type {
  BuildingDef,
  BuildingType,
  Executive,
  ExecutiveRole,
  PartnerCompany,
  ResourceDef,
  ResourceId,
} from '../types';
import { buildCatalogData } from './industryData';

const built = buildCatalogData();

export const RESOURCES: Record<ResourceId, ResourceDef> = built.resources;
export const RESOURCE_LIST: ResourceDef[] = Object.values(RESOURCES);

export const BUILDINGS: Record<BuildingType, BuildingDef> = built.buildings;
export const BUILDING_LIST: BuildingDef[] = Object.values(BUILDINGS);

export const PARTNERS: PartnerCompany[] = [
  {
    id: 'verdant',
    name: 'Verdant Agro Holdings',
    specialty: 'Fresh Crops & Orchards',
    preferredItems: ['grain', 'apples', 'oranges', 'grapes', 'sugarcane', 'cotton', 'vegetables', 'wood'],
    reliability: 96,
    priceBias: 1.05,
  },
  {
    id: 'meridian',
    name: 'Meridian Foodworks',
    specialty: 'Milled, Dairy & Food Processing',
    preferredItems: ['flour', 'sugar', 'grain', 'cocoa', 'coffee_beans', 'dough', 'butter', 'cheese', 'pasta'],
    reliability: 94,
    priceBias: 1.06,
  },
  {
    id: 'solstice',
    name: 'Solstice Grocers Group',
    specialty: 'Retail Groceries & Dining',
    preferredItems: ['bread', 'apple_pie', 'apple_cider', 'coffee', 'chocolate', 'apples', 'oranges', 'steak', 'sausages', 'frozen_pizza'],
    reliability: 98,
    priceBias: 1.07,
  },
  {
    id: 'clearstream',
    name: 'Clearstream Utilities',
    specialty: 'Power, Water & Seeds',
    preferredItems: ['water', 'power', 'seeds', 'transport'],
    reliability: 99,
    priceBias: 1.03,
  },
  {
    id: 'ironclad',
    name: 'Ironclad Materials & Mining',
    specialty: 'Ores, Metals & Construction',
    preferredItems: ['iron_ore', 'bauxite', 'steel', 'aluminium', 'silicon', 'chemicals', 'cement', 'bricks', 'reinforced_concrete', 'beams'],
    reliability: 95,
    priceBias: 1.05,
  },
  {
    id: 'novatech',
    name: 'NovaTech Circuits',
    specialty: 'Electronics & Robotics',
    preferredItems: ['electronic_components', 'processors', 'displays', 'batteries', 'smart_phones', 'laptops', 'monitors', 'robots'],
    reliability: 93,
    priceBias: 1.07,
  },
  {
    id: 'vanguard_auto',
    name: 'Vanguard Mobility Corp',
    specialty: 'Automotive & Propulsion',
    preferredItems: ['car_body', 'basic_interior', 'electric_motor', 'combustion_engine', 'economy_car', 'economy_e_car', 'luxury_e_car', 'truck'],
    reliability: 94,
    priceBias: 1.06,
  },
  {
    id: 'orbital_dynamics',
    name: 'Orbital Dynamics Group',
    specialty: 'Aerospace & Launch Systems',
    preferredItems: ['carbon_composite', 'fuselage', 'wing', 'cockpit', 'flight_computer', 'satellite', 'single_engine_plane', 'sub_orbital_rocket'],
    reliability: 91,
    priceBias: 1.09,
  },
  {
    id: 'atelier_luxe',
    name: 'Atelier Luxe Retail',
    specialty: 'Fashion & Apparel',
    preferredItems: ['fabric', 'leather', 'dress', 'sneakers', 'handbags', 'luxury_watch', 'necklace'],
    reliability: 95,
    priceBias: 1.06,
  },
  {
    id: 'crestline',
    name: 'Crestline Wholesale',
    specialty: 'Bulk Commodities & Fuels',
    preferredItems: ['water', 'power', 'crude_oil', 'petrol', 'diesel', 'plastic', 'grain', 'flour', 'bread'],
    reliability: 95,
    priceBias: 1.04,
  },
];

export const EXECUTIVE_NAMES = [
  'Elena Vance',
  'Marcus Sterling',
  'Priya Nair',
  'Henrik Lindqvist',
  'Sora Takahashi',
  'Devon Morales',
  'Camille Laurent',
  'Tariq Al-Mansoor',
  'Nadia Kovacs',
  'Julian Mercer',
  'Mei-Ling Zhou',
  'Rafael Ocampo',
];

export const EXEC_MANAGEMENT_AO_REDUCTION_PER_POINT = 0.01;
export const EXEC_ACCOUNTING_TAX_THRESHOLD_PER_POINT = 500000;
export const EXEC_COMMUNICATION_RETAIL_SPEED_PER_POINT = 0.0075;
export const EXEC_SCIENCE_PATENT_PROB_PER_POINT = 0.0025;

export const ROLE_META: Record<
  ExecutiveRole,
  { title: string; shortEffect: string; color: string }
> = {
  COO: {
    title: 'Chief Operating Officer',
    shortEffect: `-${(EXEC_MANAGEMENT_AO_REDUCTION_PER_POINT * 100).toFixed(0)}% Accounting Overhead per Management point`,
    color: '#10b981',
  },
  CFO: {
    title: 'Chief Financial Officer',
    shortEffect: `+$${(EXEC_ACCOUNTING_TAX_THRESHOLD_PER_POINT / 1000).toFixed(0)}k cash tax threshold per Accounting point`,
    color: '#06b6d4',
  },
  CMO: {
    title: 'Chief Marketing Officer',
    shortEffect: `+${(EXEC_COMMUNICATION_RETAIL_SPEED_PER_POINT * 100).toFixed(2)}% retail speed per Communication point`,
    color: '#f59e0b',
  },
  CTO: {
    title: 'Chief Technology Officer',
    shortEffect: `+${(EXEC_SCIENCE_PATENT_PROB_PER_POINT * 100).toFixed(2)}% patent conversion prob per Science point`,
    color: '#a78bfa',
  },
};

export function getRequiredResearchItem(itemId: ResourceId): ResourceId {
  const item = RESOURCES[itemId];
  if (!item) return 'plant_research';
  if (itemId === 'seeds' || itemId === 'sugarcane' || itemId === 'apple_juice') {
    return 'plant_research';
  }
  switch (item.category) {
    case 'agriculture':
      return 'plant_research';
    case 'raw':
      if (itemId === 'power') return 'energy_research';
      return 'mining_research';
    case 'food':
      if (itemId === 'steak' || itemId === 'sausages' || itemId === 'eggs' || itemId === 'milk') {
        return 'breeding_research';
      }
      return 'recipes';
    case 'seasonal':
      return 'recipes';
    case 'materials':
    case 'construction':
      if (
        itemId === 'chemicals' ||
        itemId === 'plastic' ||
        itemId === 'petrol' ||
        itemId === 'diesel' ||
        itemId === 'pharmaceuticals'
      ) {
        return 'chemistry_research';
      }
      return 'materials_research';
    case 'electronics':
      return 'electronics_research';
    case 'automotive':
      return 'automotive_research';
    case 'aerospace':
      return 'aerospace_research';
    case 'fashion':
      return 'fashion_research';
    default:
      if (itemId === 'software' || itemId === 'operating_system') return 'software';
      return 'plant_research';
  }
}

export function createExecutiveCandidate(
  id: string,
  role: ExecutiveRole,
  skill: number,
  nameIdx: number
): Executive {
  const name = EXECUTIVE_NAMES[nameIdx % EXECUTIVE_NAMES.length];
  const dailySalary = 280 + skill * 220;
  const hireCost = 3500 + skill * 3800;
  const bios: Record<ExecutiveRole, string> = {
    COO: 'Streamlines multi-industry throughput and factory shift schedules.',
    CFO: 'Optimizes exchange clearing fees and corporate overhead.',
    CMO: 'Drives foot traffic and premium brand pricing across retail channels.',
    CTO: 'Accelerates R&D labs and Q1–Q5 product quality breakthroughs.',
  };
  return {
    id,
    name,
    role,
    skill,
    dailySalary,
    hireCost,
    bio: bios[role],
  };
}

export function qualityMultiplier(q: number): number {
  return 1 + Math.max(0, Math.min(12, q)) * 0.18;
}

export function researchCostForQuality(targetQuality: number): {
  cash: number;
  researchPts: number;
  hours: number;
} {
  const q = Math.max(1, Math.min(12, targetQuality));
  return {
    cash: Math.round(4500 * Math.pow(1.68, q - 1)),
    researchPts: Math.round(12 * Math.pow(1.55, q - 1)),
    hours: Math.min(48, 6 + q * 3),
  };
}

// Verified constants from Sim Companies clean-room specification (Aspects 2, 3, 4)
export const AVERAGE_SALARY = 345;
export const BASE_ROBOT_COST = 940;
export const PRODUCTION_SPEED_MODIFIER_DAYS = 21;
export const PRODUCTION_SPEED_MODIFIER_RESOURCES = 3;
export const TAG_EXPIRY_DAYS = 7;

export const MATERIALS_PER_COST_UNIT = {
  reinforced_concrete: 4,
  bricks: 55,
  planks: 16,
  construction_units: 1,
} as const;

export const REF_PRICES_Q0 = {
  reinforced_concrete: 166.66,
  bricks: 2.16,
  planks: 9.08,
  construction_units: 2501.71,
} as const;

export const SIMBOOST_EXTRA_BUILDING_SLOTS = [50, 100, 500, 500];

export const ECONOMY_PHASE_META = {
  recession: {
    id: 0,
    label: 'Recession',
    color: '#d9534f',
    prodMult: 1.08,
    retailMult: 0.88,
    retailPriceBias: 0.92,
    summary: 'Higher production speed (+8%), lower worker cost/u, slower retail sales (-12%).',
  },
  normal: {
    id: 1,
    label: 'Normal',
    color: '#5bc0de',
    prodMult: 1.0,
    retailMult: 1.0,
    retailPriceBias: 1.0,
    summary: 'Balanced baseline between production speed and retail demand.',
  },
  boom: {
    id: 2,
    label: 'Boom',
    color: '#62b144',
    prodMult: 0.93,
    retailMult: 1.14,
    retailPriceBias: 1.1,
    summary: 'Slower production speed (-7%), higher retail demand (+14%) & optimal prices.',
  },
} as const;

export const REALM_MODIFIER_SNAPSHOTS: Record<
  0 | 1,
  Array<{ itemId: string; itemName: string; speedModifierPct: number; sinceDay: number; untilDay: number }>
> = {
  0: [
    { itemId: 'salad', itemName: 'Salad', speedModifierPct: -29, sinceDay: 1, untilDay: 22 },
    { itemId: 'coffee', itemName: 'Coffee powder', speedModifierPct: -23, sinceDay: 1, untilDay: 22 },
    { itemId: 'golden_bars', itemName: 'Golden bars', speedModifierPct: -22, sinceDay: 1, untilDay: 22 },
    { itemId: 'meat_balls', itemName: 'Meat balls', speedModifierPct: -25, sinceDay: 1, untilDay: 18 },
    { itemId: 'sauce', itemName: 'Sauce', speedModifierPct: -20, sinceDay: 1, untilDay: 18 },
    { itemId: 'cocktails', itemName: 'Cocktails', speedModifierPct: -27, sinceDay: 1, untilDay: 18 },
    { itemId: 'cement', itemName: 'Cement', speedModifierPct: -24, sinceDay: 1, untilDay: 10 },
    { itemId: 'chocolate', itemName: 'Chocolate', speedModifierPct: -23, sinceDay: 1, untilDay: 10 },
    { itemId: 'luxury_e_car', itemName: 'Luxury e-car', speedModifierPct: -22, sinceDay: 1, untilDay: 10 },
  ],
  1: [
    { itemId: 'carbon_fibers', itemName: 'Carbon fibers', speedModifierPct: -18, sinceDay: 1, untilDay: 22 },
    { itemId: 'chocolate', itemName: 'Chocolate', speedModifierPct: -21, sinceDay: 1, untilDay: 22 },
    { itemId: 'heat_shield', itemName: 'Heat shield', speedModifierPct: 28, sinceDay: 1, untilDay: 22 },
    { itemId: 'bulldozer', itemName: 'Bulldozer', speedModifierPct: -29, sinceDay: 1, untilDay: 18 },
    { itemId: 'aerospace_research', itemName: 'Aerospace research', speedModifierPct: -26, sinceDay: 1, untilDay: 18 },
    { itemId: 'recipes', itemName: 'Recipes', speedModifierPct: -18, sinceDay: 1, untilDay: 18 },
    { itemId: 'mining_research', itemName: 'Mining research', speedModifierPct: -26, sinceDay: 1, untilDay: 10 },
    { itemId: 'truck', itemName: 'Truck', speedModifierPct: -19, sinceDay: 1, untilDay: 10 },
    { itemId: 'cocoa', itemName: 'Cocoa', speedModifierPct: -18, sinceDay: 1, untilDay: 10 },
  ],
};

export const SEASONAL_CALENDAR = [
  { id: 'halloween' as const, label: 'Halloween', market: 'Halloween Market', marketId: 'halloween_market', items: ['pumpkin', 'jack_olantern', 'witch_costume'] },
  { id: 'xmas' as const, label: 'Xmas', market: 'Xmas Market', marketId: 'xmas_market', items: ['xmas_crackers', 'xmas_ornament', 'tree'] },
  { id: 'spring' as const, label: 'Spring', market: 'Spring Market', marketId: 'spring_market', items: ['easter_bunny', 'cream_egg'] },
  { id: 'summer' as const, label: 'Summer', market: 'Pool Market', marketId: 'pool_market', items: ['chocolate_icecream', 'apple_icecream'] },
];

export const UTC_TICKS_SCHEDULE = [
  { timeUtc: '00:00', event: 'Bond interest deductions & daily accounting overhead checks' },
  { timeUtc: '04:00', event: 'Executive salaries paid automatically' },
  { timeUtc: '08:00', event: 'Executive retirements processed' },
  { timeUtc: '14:00', event: 'Executive daily experience gain' },
  { timeUtc: '15:00 (Fri)', event: 'Economy phase shift roll (Recession <-> Normal <-> Boom)' },
  { timeUtc: '16:00 (Thu)', event: 'Company Times newspaper publishing' },
];

export const ABUNDANCE_SPECS: Record<string, { prospectingHrs: number; prospectingXp: number; normalXp: number }> = {
  mine: { prospectingHrs: 4, prospectingXp: 146, normalXp: 48 },
  oil_rig: { prospectingHrs: 4, prospectingXp: 146, normalXp: 48 },
  quarry: { prospectingHrs: 3, prospectingXp: 110, normalXp: 36 },
};

// ---------- Aspects 5–11 Clean-Room Specification Constants ----------

export const EXCHANGE_MARKET_FEE_RATE = 0.03;
export const EXCHANGE_FEE_REFUND_DELAY_HOURS = 48;
export const BUY_ORDER_UNLOCK_LEVEL = 25;
export const BUY_ORDER_BOOST_COST = 1;
export const CONTRACT_UNLOCK_LEVEL = 5;
export const RESEARCH_UNLOCK_LEVEL = 10;
export const BONDS_UNLOCK_LEVEL = 10;
export const EXECUTIVES_UNLOCK_LEVEL = 15;

export const NON_EXCHANGEABLE_ITEMS = new Set<string>([
  'sub_orbital_rocket',
  'bfr',
  'jumbo_jet',
  'luxury_jet',
  'single_engine_plane',
  'satellite',
]);

export const SALES_OFFICE_PRODUCTS: string[] = [
  'sub_orbital_rocket',
  'bfr',
  'jumbo_jet',
  'luxury_jet',
  'single_engine_plane',
  'satellite',
];

export const BASE_PATENT_PROBABILITY = 0.0625;
export const EXPECTED_RESEARCH_PER_PATENT = 16;

export const PATENTS_PER_QUALITY: Record<number, number> = {
  1: 12,
  2: 50,
  3: 500,
  4: 2000,
  5: 5000,
  6: 10000,
  7: 10000,
  8: 10000,
  9: 10000,
  10: 10000,
  11: 50000,
  12: 50000,
};

export const RESEARCH_TYPE_CV: Record<string, number> = {
  Plant: 1368,
  Energy: 2160,
  Mining: 2160,
  Electronics: 2592,
  Breeding: 1584,
  Chemistry: 1296,
  Software: 1260,
  Automotive: 1440,
  Fashion: 720,
  Aerospace: 2440.8,
  Materials: 1800,
  Recipes: 1728,
};

export function getResearchTypeForItem(category: string): string {
  switch (category) {
    case 'agriculture':
      return 'Plant';
    case 'raw':
      return 'Mining';
    case 'electronics':
      return 'Electronics';
    case 'automotive':
      return 'Automotive';
    case 'aerospace':
      return 'Aerospace';
    case 'fashion':
      return 'Fashion';
    case 'food':
    case 'seasonal':
      return 'Recipes';
    case 'construction':
    case 'materials':
      return 'Materials';
    default:
      return 'Chemistry';
  }
}

export const LEVEL_XP_TABLE: Record<number, number> = {
  1: 5, 2: 10, 3: 20, 4: 30, 5: 50, 6: 80, 7: 130, 8: 210, 9: 340, 10: 550,
  11: 890, 12: 1430, 13: 2320, 14: 3750, 15: 6000, 16: 10000, 17: 16000, 18: 26000,
  19: 42000, 20: 68000, 21: 110000, 22: 170000, 23: 280000, 24: 400000,
};

export const RECREATION_BUILDINGS = new Set(['park', 'lake', 'castle']);
export const RECREATION_XP_PER_HOUR = 120;
export const RECREATION_CYCLE_HOURS = 168; // 7 days
export const RECREATION_UPKEEP_BOOSTS = 40;
export const SIMBOOST_EXTRA_STAFF_SLOTS = [50, 100, 200, 400, 500];

export const FEATURE_UNLOCK_MILESTONES = [
  { level: 5, label: 'Contracts' },
  { level: 10, label: 'Research & Bonds' },
  { level: 15, label: 'Executives' },
  { level: 25, label: 'Exchange Limit Buy Orders' },
];

export const ACCOUNTING_OVERHEAD_TIERS: Array<{ min: number; max: number | null; rate: number }> = [
  { min: 0, max: 3_000_000, rate: 0.0 },
  { min: 3_000_000, max: 6_000_000, rate: 0.005 },
  { min: 6_000_000, max: 9_000_000, rate: 0.01 },
  { min: 9_000_000, max: 12_000_000, rate: 0.015 },
  { min: 12_000_000, max: 15_000_000, rate: 0.02 },
  { min: 15_000_000, max: null, rate: 0.03 },
];

export const CREDIT_RATINGS: Array<{
  rating: string;
  recoveryPct: number;
  fairRatePct: number;
}> = [
  { rating: 'AAA', recoveryPct: 0.6, fairRatePct: 0.5 },
  { rating: 'AA+', recoveryPct: 0.56, fairRatePct: 0.59 },
  { rating: 'AA', recoveryPct: 0.52, fairRatePct: 0.68 },
  { rating: 'AA-', recoveryPct: 0.48, fairRatePct: 0.76 },
  { rating: 'A+', recoveryPct: 0.44, fairRatePct: 0.85 },
  { rating: 'A', recoveryPct: 0.4, fairRatePct: 0.94 },
  { rating: 'A-', recoveryPct: 0.36, fairRatePct: 1.03 },
  { rating: 'BBB+', recoveryPct: 0.32, fairRatePct: 1.12 },
  { rating: 'BBB', recoveryPct: 0.28, fairRatePct: 1.21 },
  { rating: 'BBB-', recoveryPct: 0.24, fairRatePct: 1.29 },
  { rating: 'BB+', recoveryPct: 0.2, fairRatePct: 1.38 },
  { rating: 'BB', recoveryPct: 0.16, fairRatePct: 1.47 },
  { rating: 'BB-', recoveryPct: 0.12, fairRatePct: 1.56 },
  { rating: 'B+', recoveryPct: 0.04, fairRatePct: 1.65 },
  { rating: 'B', recoveryPct: 0.04, fairRatePct: 1.74 },
  { rating: 'B-', recoveryPct: 0.04, fairRatePct: 1.82 },
  { rating: 'C', recoveryPct: 0.04, fairRatePct: 1.91 },
  { rating: 'D', recoveryPct: 0.04, fairRatePct: 2.0 },
];

export interface RetailCurveParam {
  A: number;
  B: number;
  C: number;
  D: number;
  E: number;
  defaultS: number;
}

// Verified exact Smartphones constants from Times #139 / Aspect 6
export const SMARTPHONE_RETAIL_CURVE: RetailCurveParam = {
  A: 1.101282,
  B: 0.013748,
  C: 705.174461,
  D: 0.05348,
  E: 1139.813186,
  defaultS: 0.612789,
};

export function getRetailCurveForItem(itemId: ResourceId, basePrice: number, baseDemandPerHr: number): RetailCurveParam {
  if (itemId === 'smart_phones') return SMARTPHONE_RETAIL_CURVE;
  const targetPrice = Math.max(0.5, basePrice * 1.18);
  const baseSec = Math.max(60, 3600 / Math.max(0.25, baseDemandPerHr));
  return {
    A: 1.05,
    B: 0.025,
    C: targetPrice,
    D: Math.max(0.0005, 0.25 / Math.max(1, targetPrice * 0.15)),
    E: baseSec * 0.65,
    defaultS: 0.55,
  };
}

export const RESTAURANT_MENU_CATEGORIES = {
  salad: ['salad', 'apples', 'oranges', 'vegetables', 'cheese'],
  main: ['steak', 'sausages', 'pasta', 'frozen_pizza', 'bread', 'meat_balls'],
  drink: ['coffee', 'apple_cider', 'apple_juice', 'orange_juice', 'cocktails', 'water'],
} as const;

export const EXEC_TRAINING_COST_USD = 10000;
export const EXEC_TRAINING_HOURS = 27;
export const EXEC_MAX_TRAININGS = 20;
export const EXEC_SEVERANCE_DAYS = 3;

