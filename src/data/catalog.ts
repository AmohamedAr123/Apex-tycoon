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

export function getBuildingRobotsPerLevel(buildingType: BuildingType): number {
  const def = BUILDINGS[buildingType];
  if (!def?.eligibleForRobots) return 0;
  return Math.max(1, Math.round(def.robotsPerLevel ?? 1));
}

export const PARTNERS: PartnerCompany[] = [
  {
    id: 'verdant',
    name: 'Verdant Agro Holdings',
    specialty: 'Fresh Crops & Orchards',
    preferredItems: ['grain', 'apples', 'oranges', 'grapes', 'sugarcane', 'cotton', 'vegetables', 'wood'],
    reliability: 96,
    priceBias: 1.05,
    logoIcon: '🌱',
    logoColor: '#2e7d32',
    rating: 'BBB',
    cv: 420_000,
    tags: ['#agriculture', '#producer', '#bulk'],
    bio: 'Large-scale farms, orchards, and nurseries supplying staple crops and sugarcane across the realm.',
    builtPlots: [
      { buildingType: 'farm', level: 5, itemId: 'grain' },
      { buildingType: 'farm', level: 4, itemId: 'apples' },
      { buildingType: 'farm', level: 4, itemId: 'sugarcane' },
      { buildingType: 'farm', level: 3, itemId: 'cocoa' },
      { buildingType: 'forest_nursery', level: 3, itemId: 'wood' },
      { buildingType: 'reservoir', level: 3, itemId: 'water' },
    ],
    producesItems: ['grain', 'apples', 'oranges', 'grapes', 'sugarcane', 'cotton', 'vegetables', 'seeds', 'cocoa', 'wood'],
    needsItems: ['water', 'seeds', 'power', 'transport'],
  },
  {
    id: 'meridian',
    name: 'Meridian Foodworks',
    specialty: 'Milled, Dairy & Food Processing',
    preferredItems: ['flour', 'sugar', 'grain', 'cocoa', 'coffee_beans', 'dough', 'butter', 'cheese', 'pasta'],
    reliability: 94,
    priceBias: 1.06,
    logoIcon: '🌾',
    logoColor: '#c77c02',
    rating: 'A-',
    cv: 2_900_000,
    tags: ['#food', '#processing', '#wholesale'],
    bio: 'High-volume flour mills, creameries, bakeries, and food plants converting raw harvests into pantry goods.',
    builtPlots: [
      { buildingType: 'mill', level: 6, itemId: 'flour' },
      { buildingType: 'food_processing_plant', level: 5, itemId: 'sugar' },
      { buildingType: 'bakery', level: 4, itemId: 'bread' },
      { buildingType: 'ranch', level: 4, itemId: 'milk' },
      { buildingType: 'beverage_factory', level: 3, itemId: 'apple_cider' },
      { buildingType: 'slaughterhouse', level: 3, itemId: 'steak' },
    ],
    producesItems: ['flour', 'sugar', 'dough', 'butter', 'cheese', 'chocolate', 'pasta', 'bread', 'sausages'],
    needsItems: ['grain', 'sugarcane', 'cocoa', 'coffee_beans', 'water', 'power', 'vegetables', 'apples'],
  },
  {
    id: 'solstice',
    name: 'Solstice Grocers Group',
    specialty: 'Retail Groceries & Dining',
    preferredItems: ['bread', 'apple_pie', 'apple_cider', 'coffee', 'chocolate', 'apples', 'oranges', 'steak', 'sausages', 'frozen_pizza'],
    reliability: 98,
    priceBias: 1.07,
    logoIcon: '🏪',
    logoColor: '#0284c7',
    rating: 'A+',
    cv: 12_400_000,
    tags: ['#retailer', '#groceries', '#dining'],
    bio: 'Premier retail grocery chain and restaurant operator constantly buying fresh produce, baked goods, and gourmet entrees.',
    builtPlots: [
      { buildingType: 'grocery', level: 8, itemId: 'apples' },
      { buildingType: 'grocery', level: 7, itemId: 'bread' },
      { buildingType: 'restaurant', level: 5, itemId: 'steak' },
      { buildingType: 'catering', level: 4, itemId: 'frozen_pizza' },
      { buildingType: 'kitchen', level: 4 },
      { buildingType: 'park', level: 2 },
    ],
    producesItems: ['transport', 'catering'],
    needsItems: ['apples', 'oranges', 'bread', 'apple_pie', 'apple_cider', 'coffee', 'chocolate', 'steak', 'sausages', 'frozen_pizza', 'cheese', 'butter'],
  },
  {
    id: 'clearstream',
    name: 'Clearstream Utilities',
    specialty: 'Power, Water & Seeds',
    preferredItems: ['water', 'power', 'seeds', 'transport'],
    reliability: 99,
    priceBias: 1.03,
    logoIcon: '⚡',
    logoColor: '#0891b2',
    rating: 'BBB-',
    cv: 185_000,
    tags: ['#utilities', '#power', '#water'],
    bio: 'Reliable municipal-scale utility provider delivering cheap Power, Water, Transport, and Hybrid Agri-Seeds.',
    builtPlots: [
      { buildingType: 'power_plant', level: 7, itemId: 'power' },
      { buildingType: 'reservoir', level: 6, itemId: 'water' },
      { buildingType: 'shipping_depot', level: 5, itemId: 'transport' },
      { buildingType: 'farm', level: 3, itemId: 'seeds' },
      { buildingType: 'bank', level: 1 },
    ],
    producesItems: ['water', 'power', 'transport', 'seeds'],
    needsItems: ['reinforced_concrete', 'bricks', 'planks', 'construction_units', 'diesel'],
  },
  {
    id: 'ironclad',
    name: 'Ironclad Materials & Mining',
    specialty: 'Ores, Metals & Construction',
    preferredItems: ['iron_ore', 'bauxite', 'steel', 'aluminium', 'silicon', 'chemicals', 'cement', 'bricks', 'reinforced_concrete', 'beams'],
    reliability: 95,
    priceBias: 1.05,
    logoIcon: '⛏️',
    logoColor: '#475569',
    rating: 'AA-',
    cv: 24_800_000,
    tags: ['#mining', '#construction', '#metals'],
    bio: 'Heavy extraction and materials giant operating high-abundance mines, quarries, concrete plants, and steel mills.',
    builtPlots: [
      { buildingType: 'mine', level: 7, itemId: 'iron_ore', abundancePct: 91 },
      { buildingType: 'mine', level: 6, itemId: 'bauxite', abundancePct: 84 },
      { buildingType: 'quarry', level: 6, itemId: 'clay', abundancePct: 88 },
      { buildingType: 'concrete_plant', level: 5, itemId: 'reinforced_concrete' },
      { buildingType: 'construction_factory', level: 5, itemId: 'bricks' },
      { buildingType: 'factory', level: 6, itemId: 'steel' },
    ],
    producesItems: ['iron_ore', 'bauxite', 'steel', 'aluminium', 'silicon', 'chemicals', 'cement', 'bricks', 'reinforced_concrete', 'planks', 'beams', 'construction_units'],
    needsItems: ['power', 'water', 'diesel', 'bulldozers', 'transport'],
  },
  {
    id: 'novatech',
    name: 'NovaTech Circuits',
    specialty: 'Electronics & Robotics',
    preferredItems: ['electronic_components', 'processors', 'displays', 'batteries', 'smart_phones', 'laptops', 'monitors', 'robots'],
    reliability: 93,
    priceBias: 1.07,
    logoIcon: '🔬',
    logoColor: '#7c3aed',
    rating: 'AA',
    cv: 41_900_000,
    tags: ['#electronics', '#tech', '#robotics'],
    bio: 'Semiconductor and consumer hardware pioneer producing processors, displays, batteries, smartphones, and factory robots.',
    builtPlots: [
      { buildingType: 'electronics_factory', level: 7, itemId: 'processors' },
      { buildingType: 'electronics_factory', level: 6, itemId: 'displays' },
      { buildingType: 'electronics_store', level: 6, itemId: 'smart_phones' },
      { buildingType: 'physics_laboratory', level: 4 },
      { buildingType: 'software_rd', level: 4 },
      { buildingType: 'factory', level: 5, itemId: 'robots' },
    ],
    producesItems: ['electronic_components', 'processors', 'displays', 'batteries', 'smart_phones', 'laptops', 'monitors', 'robots'],
    needsItems: ['silicon', 'aluminium', 'chemicals', 'plastic', 'power', 'golden_bars', 'transport'],
  },
  {
    id: 'vanguard_auto',
    name: 'Vanguard Mobility Corp',
    specialty: 'Automotive & Propulsion',
    preferredItems: ['car_body', 'basic_interior', 'electric_motor', 'combustion_engine', 'economy_car', 'economy_e_car', 'luxury_e_car', 'truck'],
    reliability: 94,
    priceBias: 1.06,
    logoIcon: '⚙️',
    logoColor: '#dc2626',
    rating: 'AA+',
    cv: 68_200_000,
    tags: ['#automotive', '#manufacturing', '#ev'],
    bio: 'Global vehicle assembler with dedicated car factories, propulsion lines, EV R&D, and flagship dealerships.',
    builtPlots: [
      { buildingType: 'car_factory', level: 8, itemId: 'luxury_e_car' },
      { buildingType: 'car_factory', level: 6, itemId: 'economy_e_car' },
      { buildingType: 'propulsion_factory', level: 6, itemId: 'electric_motor' },
      { buildingType: 'car_dealership', level: 7, itemId: 'economy_car' },
      { buildingType: 'automotive_rd', level: 5 },
      { buildingType: 'academy', level: 4 },
    ],
    producesItems: ['car_body', 'basic_interior', 'electric_motor', 'combustion_engine', 'economy_car', 'economy_e_car', 'luxury_e_car', 'truck'],
    needsItems: ['steel', 'aluminium', 'batteries', 'displays', 'electronic_components', 'leather', 'plastic', 'power'],
  },
  {
    id: 'orbital_dynamics',
    name: 'Orbital Dynamics Group',
    specialty: 'Aerospace & Launch Systems',
    preferredItems: ['carbon_composite', 'fuselage', 'wing', 'cockpit', 'flight_computer', 'satellite', 'single_engine_plane', 'sub_orbital_rocket'],
    reliability: 91,
    priceBias: 1.09,
    logoIcon: '🚀',
    logoColor: '#1d4ed8',
    rating: 'AAA',
    cv: 124_500_000,
    tags: ['#aerospace', '#rockets', '#q3+'],
    bio: 'Premier aerospace conglomerate running launch pads, hangars, and avionics plants for high-margin non-exchangeable craft.',
    builtPlots: [
      { buildingType: 'aerospace_factory', level: 8, itemId: 'fuselage' },
      { buildingType: 'aerospace_electronics', level: 7, itemId: 'flight_computer' },
      { buildingType: 'hangar', level: 6, itemId: 'single_engine_plane' },
      { buildingType: 'launch_pad', level: 6, itemId: 'sub_orbital_rocket' },
      { buildingType: 'sales_offices', level: 5 },
      { buildingType: 'temple', level: 2 },
    ],
    producesItems: ['carbon_composite', 'fuselage', 'wing', 'cockpit', 'flight_computer', 'satellite', 'single_engine_plane', 'sub_orbital_rocket'],
    needsItems: ['aluminium', 'steel', 'processors', 'displays', 'batteries', 'power', 'carbon_fibers', 'rocket_fuel'],
  },
  {
    id: 'atelier_luxe',
    name: 'Atelier Luxe Retail',
    specialty: 'Fashion & Apparel',
    preferredItems: ['fabric', 'leather', 'dress', 'sneakers', 'handbags', 'luxury_watch', 'necklace'],
    reliability: 95,
    priceBias: 1.06,
    logoIcon: '💎',
    logoColor: '#db2777',
    rating: 'A',
    cv: 6_750_000,
    tags: ['#fashion', '#retailer', '#luxury'],
    bio: 'High-margin fashion house operating couture studios, garment factories, and luxury boutiques.',
    builtPlots: [
      { buildingType: 'fashion_factory', level: 6, itemId: 'dress' },
      { buildingType: 'fashion_factory', level: 5, itemId: 'handbags' },
      { buildingType: 'fashion_store', level: 7, itemId: 'luxury_watch' },
      { buildingType: 'fashion_design', level: 4 },
      { buildingType: 'lake', level: 2 },
    ],
    producesItems: ['fabric', 'leather', 'dress', 'sneakers', 'handbags', 'luxury_watch', 'necklace'],
    needsItems: ['cotton', 'plastic', 'golden_bars', 'chemicals', 'power', 'transport'],
  },
  {
    id: 'crestline',
    name: 'Crestline Wholesale',
    specialty: 'Bulk Commodities & Fuels',
    preferredItems: ['water', 'power', 'crude_oil', 'petrol', 'diesel', 'plastic', 'grain', 'flour', 'bread'],
    reliability: 95,
    priceBias: 1.04,
    logoIcon: '🛢️',
    logoColor: '#0f766e',
    rating: 'BBB+',
    cv: 1_150_000,
    tags: ['#fuels', '#wholesale', '#commodities'],
    bio: 'Integrated energy trader and bulk commodities wholesaler operating oil rigs, refineries, and highway gas stations.',
    builtPlots: [
      { buildingType: 'oil_rig', level: 6, itemId: 'crude_oil', abundancePct: 87 },
      { buildingType: 'refinery', level: 5, itemId: 'petrol' },
      { buildingType: 'refinery', level: 4, itemId: 'diesel' },
      { buildingType: 'gas_station', level: 6, itemId: 'petrol' },
      { buildingType: 'shipping_depot', level: 4, itemId: 'transport' },
    ],
    producesItems: ['crude_oil', 'petrol', 'diesel', 'plastic', 'rocket_fuel', 'transport'],
    needsItems: ['water', 'power', 'grain', 'flour', 'bread', 'steel', 'chemicals'],
  },
];

const PARTNER_ALIAS_MAP: Record<string, string> = {
  'verdant agro': 'verdant',
  'verdant capital': 'verdant',
  'meridian foods': 'meridian',
  'solstice grocers': 'solstice',
  'clearstream': 'clearstream',
  'solaris power': 'clearstream',
  'ironclad corp': 'ironclad',
  'ironclad liquidations': 'ironclad',
  'novatech ltd': 'novatech',
  'novatech surplus': 'novatech',
  'vanguard auto': 'vanguard_auto',
  'orbital dyn.': 'orbital_dynamics',
  'orbital holdings': 'orbital_dynamics',
  'atelier luxe': 'atelier_luxe',
  'crestline bulk': 'crestline',
  'crestline estates': 'crestline',
};

export function resolvePartnerByName(nameOrId?: string | null): PartnerCompany | undefined {
  if (!nameOrId) return undefined;
  const trimmed = nameOrId.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const byId = PARTNERS.find((p) => p.id.toLowerCase() === lower);
  if (byId) return byId;
  const aliasId = PARTNER_ALIAS_MAP[lower];
  if (aliasId) return PARTNERS.find((p) => p.id === aliasId);
  const byExact = PARTNERS.find((p) => p.name.toLowerCase() === lower);
  if (byExact) return byExact;
  const firstWord = lower.split(/\s+/)[0];
  return PARTNERS.find(
    (p) => p.name.toLowerCase().includes(lower) || (firstWord.length >= 4 && p.name.toLowerCase().startsWith(firstWord))
  );
}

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
export const EXEC_COMMUNICATION_RETAIL_SPEED_PER_POINT = 1 / 300; // 0.3333%/pt (CMP-028)
export const EXEC_SCIENCE_PATENT_PROB_PER_POINT = 0.000625; // 1% of 6.25% base post-Issue #361 (CMP-031)

export const ROLE_META: Record<
  ExecutiveRole,
  { title: string; shortEffect: string; color: string }
> = {
  COO: {
    title: 'Chief Operating Officer',
    shortEffect: `-${(EXEC_MANAGEMENT_AO_REDUCTION_PER_POINT * 100).toFixed(0)}% Administration Overhead (AO) per Management point`,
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
    shortEffect: `+${(EXEC_SCIENCE_PATENT_PROB_PER_POINT * 100).toFixed(4)}% patent conversion prob per Science point`,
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

/**
 * @deprecated Legacy linear approximation (+18%/Q). Prefer live order-book prices (`getSpotPrice`).
 */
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
export const SALARY_MID = AVERAGE_SALARY;
export const MIN_WEATHER_SPEED_MULTIPLIER = 0.3;
export const MAX_WEATHER_SPEED_MULTIPLIER = 1.7;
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
export const BASE_STARTING_SLOTS = 6;
export const MAX_BUILDING_PLOTS = 20;
export const SLOTS_UNLOCKED_PER_5_LEVELS = 2;
export const LEVEL_UP_SPEED_REALIGN_SB = 75;
export const TUTORIAL_FINISHED_REWARD_USD = 12000;

export const ECONOMY_PHASE_META = {
  recession: {
    id: 0,
    label: 'Recession',
    color: '#d9534f',
    prodMult: 1.054,
    retailMult: 0.88,
    retailPriceBias: 0.92,
    summary: 'Higher production speed (+5.4%), lower worker cost/u, slower retail sales (-12%).',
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
    prodMult: 0.951,
    retailMult: 1.14,
    retailPriceBias: 1.1,
    summary: 'Slower production speed (-4.9%), higher retail demand (+14%) & optimal prices.',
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

export const EXCHANGE_MARKET_FEE_RATE = 0.04;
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

export const NO_QUALITY_ITEMS = new Set<string>(['transport']);

export function itemSupportsQuality(itemId: ResourceId): boolean {
  return !NO_QUALITY_ITEMS.has(itemId);
}

export function sanitizeItemQuality(itemId: ResourceId, quality: number): number {
  if (!itemSupportsQuality(itemId)) return 0;
  return Math.max(0, Math.min(12, Math.floor(Number.isFinite(quality) ? quality : 0)));
}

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

export const RECREATION_BUILDINGS = new Set(['park', 'lake', 'temple']);
export const RECREATION_MAX_LEVEL = 3;
export const RECREATION_MAX_BONUS = 0.09;
export const RECREATION_XP_PER_HOUR = 120;
export const RECREATION_CYCLE_HOURS = 168; // 7 days
export const RECREATION_UPKEEP_BOOSTS = 40;
export { LEGACY_ITEM_IDS } from './industryData';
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

// Calibrated per-item retail elasticity curves (Times #139 smart_phones exact + category benchmarks)
export const RETAIL_CURVE_TABLE: Record<string, RetailCurveParam> = {
  // Electronics
  smart_phones: SMARTPHONE_RETAIL_CURVE,
  tablets: { A: 1.09, B: 0.015, C: 912, D: 0.042, E: 1480, defaultS: 0.58 },
  laptops: { A: 1.08, B: 0.016, C: 1320, D: 0.031, E: 1920, defaultS: 0.56 },
  monitors: { A: 1.07, B: 0.019, C: 470, D: 0.068, E: 1120, defaultS: 0.54 },
  televisions: { A: 1.08, B: 0.017, C: 1080, D: 0.036, E: 1640, defaultS: 0.57 },
  quadcopter: { A: 1.09, B: 0.014, C: 1040, D: 0.038, E: 2100, defaultS: 0.59 },
  // Grocery
  apples: { A: 1.06, B: 0.028, C: 3.15, D: 1.95, E: 26, defaultS: 0.52 },
  oranges: { A: 1.06, B: 0.028, C: 3.45, D: 1.82, E: 28, defaultS: 0.52 },
  grapes: { A: 1.07, B: 0.026, C: 3.95, D: 1.65, E: 31, defaultS: 0.53 },
  sausages: { A: 1.07, B: 0.024, C: 17.5, D: 0.42, E: 88, defaultS: 0.54 },
  steak: { A: 1.08, B: 0.022, C: 58.0, D: 0.14, E: 210, defaultS: 0.55 },
  eggs: { A: 1.05, B: 0.031, C: 2.05, D: 2.45, E: 19, defaultS: 0.5 },
  cheese: { A: 1.07, B: 0.022, C: 158.0, D: 0.095, E: 185, defaultS: 0.55 },
  chocolate: { A: 1.09, B: 0.02, C: 342.0, D: 0.062, E: 290, defaultS: 0.58 },
  coffee: { A: 1.08, B: 0.022, C: 36.0, D: 0.24, E: 95, defaultS: 0.55 },
  // Hardware
  bricks: { A: 1.05, B: 0.03, C: 2.85, D: 1.6, E: 42, defaultS: 0.5 },
  planks: { A: 1.06, B: 0.026, C: 12.2, D: 0.48, E: 64, defaultS: 0.52 },
  tools: { A: 1.08, B: 0.021, C: 204.0, D: 0.072, E: 340, defaultS: 0.57 },
  windows: { A: 1.07, B: 0.022, C: 152.0, D: 0.088, E: 295, defaultS: 0.56 },
  // Fashion
  underwear: { A: 1.06, B: 0.027, C: 11.4, D: 0.58, E: 48, defaultS: 0.52 },
  gloves: { A: 1.07, B: 0.026, C: 16.5, D: 0.46, E: 56, defaultS: 0.53 },
  dress: { A: 1.08, B: 0.024, C: 28.5, D: 0.31, E: 74, defaultS: 0.55 },
  stiletto_heel: { A: 1.09, B: 0.021, C: 58.0, D: 0.16, E: 128, defaultS: 0.57 },
  handbags: { A: 1.1, B: 0.019, C: 146.0, D: 0.085, E: 245, defaultS: 0.58 },
  sneakers: { A: 1.08, B: 0.023, C: 36.5, D: 0.25, E: 92, defaultS: 0.54 },
  luxury_watch: { A: 1.11, B: 0.014, C: 1180.0, D: 0.032, E: 1950, defaultS: 0.6 },
  necklace: { A: 1.11, B: 0.015, C: 1640.0, D: 0.024, E: 2400, defaultS: 0.6 },
  // Gas Station
  petrol: { A: 1.06, B: 0.026, C: 48.0, D: 0.21, E: 84, defaultS: 0.54 },
  diesel: { A: 1.06, B: 0.026, C: 46.0, D: 0.22, E: 86, defaultS: 0.54 },
  // Dealership
  economy_car: { A: 1.08, B: 0.015, C: 2450, D: 0.019, E: 2200, defaultS: 0.56 },
  economy_e_car: { A: 1.09, B: 0.014, C: 3150, D: 0.016, E: 2600, defaultS: 0.58 },
  luxury_car: { A: 1.1, B: 0.013, C: 5800, D: 0.011, E: 4100, defaultS: 0.59 },
  luxury_e_car: { A: 1.11, B: 0.012, C: 7400, D: 0.009, E: 4600, defaultS: 0.61 },
  truck: { A: 1.09, B: 0.014, C: 4950, D: 0.012, E: 3800, defaultS: 0.58 },
};

export function getRetailCurveForItem(itemId: ResourceId, basePrice: number, baseDemandPerHr: number): RetailCurveParam {
  if (RETAIL_CURVE_TABLE[itemId]) return RETAIL_CURVE_TABLE[itemId];
  const targetPrice = Math.max(0.5, basePrice * 1.18);
  const baseSec = Math.max(60, 3600 / Math.max(0.25, baseDemandPerHr));
  return {
    A: 1.06,
    B: 0.023,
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

// v5 Full Parity & Approved Feature Constants
export const SIMBOOST_CASH_EXCHANGE_DAILY_CAP = 10000; // CMP-087 ($10k/day)
export const SIMBOOST_NAME_CHANGE_COST = 15; // CMP-090
export const ICE_CREAM_DECAY_PER_HOUR = 0.05; // CMP-088 (5%/hr)
export const NEW_PLAYER_SPEEDUP_MAX_LEVEL = 5; // CMP-089
export const NEW_PLAYER_SPEEDUP_MULT = 2.0;
export const AUCTION_UNLOCK_LEVEL = 20; // CMP-079
export const AUCTION_MIN_BUILDING_LEVEL = 5;
export const AUCTION_MIN_ABUNDANCE = 0.95;
export const AUCTION_DURATION_HOURS = 24;
export const AUCTION_SELLER_FEE_RATE = 0.2;
export const AUCTION_EXTRA_LISTING_COSTS = [15, 30];
export const AUCTION_SIMILAR_LOOKUP_SB = 10;
export const REPOSITION_QUEUE_MAX = 35;
export const BOND_INCREMENT_USD = 5000; // CMP-044
export const BOND_MIN_RATE_PCT = 0.5;
export const BOND_MAX_RATE_PCT = 2.0;
export const BOND_MATURITY_DAYS = 14;
export const POACH_TRIGGER_RAISE_RATIO = 1.33; // CMP-042
export const POACH_WINDOW_HOURS = 26;
export const POACH_RETAIN_RATIO = 0.75;
export const POACH_TRAINING_REIMBURSE_USD = 30000;
export const POACH_TRAINING_WINDOW_DAYS = 42; // 6 weeks

export interface BuildingTierMeta {
  tier: 1 | 2 | 3 | 4 | 5 | 6;
  name: string;
  minLevel: number;
  maxLevel: number | null;
  groundStyle: string;
  accentColor: string;
  summary: string;
}

export const BUILDING_TIERS: BuildingTierMeta[] = [
  { tier: 1, name: 'Starter', minLevel: 1, maxLevel: 2, groundStyle: 'dirt/gravel', accentColor: '#94a3b8', summary: 'Corrugated metal, cinderblock, gravel yard, tarp, flickering light, pallets' },
  { tier: 2, name: 'Industrial', minLevel: 3, maxLevel: 5, groundStyle: 'asphalt', accentColor: '#f59e0b', summary: 'Red brick, weathered concrete, painted steel roof, forklift, chimney puff, safety stripes' },
  { tier: 3, name: 'Commercial', minLevel: 6, maxLevel: 9, groundStyle: 'concrete plaza', accentColor: '#38bdf8', summary: 'Precast concrete, tinted glass, brand accents, loading bay truck, lit logo, HVAC' },
  { tier: 4, name: 'Corporate', minLevel: 10, maxLevel: 14, groundStyle: 'landscaped courtyard', accentColor: '#10b981', summary: 'Brushed aluminum, curtain-wall glass, hedges, solar arrays, rooftop helipad/antenna' },
  { tier: 5, name: 'Hi-Tech', minLevel: 15, maxLevel: 19, groundStyle: 'tech pad', accentColor: '#818cf8', summary: 'Matte obsidian/titanium, hex panels, LED trim, glowing coolant pipes, delivery drones, airlocks' },
  { tier: 6, name: 'Megacorp Monument', minLevel: 20, maxLevel: null, groundStyle: 'glowing grid plaza', accentColor: '#facc15', summary: 'White marble/carbon-composite, skylight dome, gold/neon trim, holographic emblem, sky-bridge' },
];

export function getBuildingTierMeta(level: number): BuildingTierMeta {
  const lv = Math.max(1, Math.floor(level));
  if (lv >= 20) return BUILDING_TIERS[5];
  if (lv >= 15) return BUILDING_TIERS[4];
  if (lv >= 10) return BUILDING_TIERS[3];
  if (lv >= 6) return BUILDING_TIERS[2];
  if (lv >= 3) return BUILDING_TIERS[1];
  return BUILDING_TIERS[0];
}

export const DISRUPTION_EVENT_TEMPLATES = [
  {
    id: 'port_strike',
    kind: 'port_strike' as const,
    title: 'Global Port Strike',
    summary: 'Container backlogs push transport costs sharply higher across shipping lanes.',
    description: 'Container backlogs push transport costs sharply higher across shipping lanes.',
    tone: 'warn' as const,
    affectedCategory: 'energy',
    priceMult: 1.0,
    prodSpeedMult: 0.92,
    retailSpeedMult: 1.0,
    transportMult: 1.4,
    durationHours: 24,
  },
  {
    id: 'copper_shortage',
    kind: 'copper_shortage' as const,
    title: 'Copper & Minerals Shortage',
    summary: 'Refinery outages tighten ore and metal supply across electronics and construction.',
    description: 'Refinery outages tighten ore and metal supply across electronics and construction.',
    tone: 'bad' as const,
    affectedCategory: 'resources',
    priceMult: 1.3,
    prodSpeedMult: 0.9,
    retailSpeedMult: 1.0,
    transportMult: 1.0,
    durationHours: 24,
  },
  {
    id: 'holiday_rush',
    kind: 'holiday_rush' as const,
    title: 'Retail Holiday Rush',
    summary: 'Consumer foot traffic surges across retail storefronts and dining outlets.',
    description: 'Consumer foot traffic surges across retail storefronts and dining outlets.',
    tone: 'good' as const,
    affectedCategory: 'all',
    priceMult: 1.0,
    prodSpeedMult: 1.0,
    retailSpeedMult: 1.25,
    transportMult: 1.0,
    durationHours: 24,
  },
  {
    id: 'heatwave',
    kind: 'heatwave' as const,
    title: 'Continental Heatwave',
    summary: 'Record temperatures spike cooling demand for power and water utilities.',
    description: 'Record temperatures spike cooling demand for power and water utilities.',
    tone: 'warn' as const,
    affectedCategory: 'energy',
    priceMult: 1.25,
    prodSpeedMult: 0.96,
    retailSpeedMult: 1.08,
    transportMult: 1.0,
    durationHours: 24,
  },
];

export function createDefaultGameSettings(): import('../types').GameSettings {
  return {
    gfx: {
      preset: 'balanced',
      buildingTierTextures: true,
      groundTileEvolution: true,
      constructionScaffolding: true,
      tierTransitionVfx: true,
      abundanceOverlays: true,
      robotSkinOverlay: true,
      qualityPreset: 'balanced',
    },
    map: {
      dayNightMode: 'auto',
      trafficDensity: 'low',
      weatherAtmosphere: true,
      weatherIntensity: 0.55,
      allowDragRearrange: true,
      showZoneLabels: true,
      inspectorMicroViews: true,
      showMilestoneStatues: true,
    },
    gameplay: {
      disruptionFrequency: 'normal',
      standingOrdersAutoRenew: true,
      restockSourcePriority: 'exchange_first',
      accountingDiffDefaultMode: 'today_vs_yesterday',
      allowLegacyQualityResearch: false,
      allowResearchAutoBuy: false,
      allowProductionQueue: false,
      allowRobotToggle: false,
      allowBondSecondaryResale: false,
      classicNoStandardUpkeep: true,
      restaurantFoodSpoilage: true,
    },
    timeline: {
      recordingEnabled: true,
      snapshotIntervalHours: 24,
      maxSnapshots: 180,
    },
    qol: {
      eventPopupsEnabled: true,
      offlineBriefingEnabled: true,
      offlineBriefingMinMinutes: 15,
      keyboardShortcutsEnabled: true,
      priceAlertSoundMuted: false,
      priceAlertsEnabled: true,
      restockSourcePriority: 'cheapest',
      restockConfirmAboveUsd: 10000,
      smartAlertsEnabled: true,
      smartAlertSound: true,
      accountingDiffDefaultMode: 'today_vs_yesterday',
    },
    sim: {
      defaultPriceSource: 'live',
      defaultIncludeTransport: true,
      persistLastScenario: true,
      disruptionsEnabled: true,
      disruptionFrequency: 'normal',
      disruptionSeverity: 1,
      standingOrdersEnabled: true,
      standingOrderAutoPayPenalty: true,
    },
    simcalc: {
      defaultPriceSource: 'live',
      includeAoDefault: true,
      autoSaveLastScenario: true,
    },
  };
}

export function getOpenExchangeOrderLimit(playerLevel: number): number {
  const lv = Math.max(1, Math.floor(playerLevel));
  return Math.min(100, Math.max(5, lv * 2 + 4));
}

export function getMaxBondInvestorPct(playerLevel: number): number {
  if (playerLevel >= 20) return 0.05;
  if (playerLevel >= 15) return 0.03;
  return 0.01;
}


