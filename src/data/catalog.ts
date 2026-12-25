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
    preferredItems: ['grain', 'apples', 'oranges', 'grapes', 'sugar_cane', 'cotton', 'vegetables', 'wood'],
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

export const ROLE_META: Record<
  ExecutiveRole,
  { title: string; shortEffect: string; color: string }
> = {
  COO: {
    title: 'Chief Operating Officer',
    shortEffect: '+7% production speed per skill level',
    color: '#10b981',
  },
  CFO: {
    title: 'Chief Financial Officer',
    shortEffect: '-14% market fees & -5% upkeep per skill level',
    color: '#06b6d4',
  },
  CMO: {
    title: 'Chief Marketing Officer',
    shortEffect: '+9% retail sales speed & +3% margin per skill level',
    color: '#f59e0b',
  },
  CTO: {
    title: 'Chief Technology Officer',
    shortEffect: '+12% R&D speed & -6% R&D cost per skill level',
    color: '#a78bfa',
  },
};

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
export const SALARY_MID: Record<0 | 1 | 2, number> = {
  0: 655,
  1: 700,
  2: 745,
};
export const PRODUCTION_SPEED_MODIFIER_DAYS = 21;
export const PRODUCTION_SPEED_MODIFIER_RESOURCES = 3;
export const MIN_WEATHER_SPEED_MULTIPLIER = 0.3;
export const MAX_WEATHER_SPEED_MULTIPLIER = 1.7;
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
