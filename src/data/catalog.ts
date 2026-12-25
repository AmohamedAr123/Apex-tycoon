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
  return 1 + Math.max(0, q) * 0.18;
}

export function researchCostForQuality(targetQuality: number): {
  cash: number;
  researchPts: number;
  hours: number;
} {
  const q = Math.max(1, Math.min(5, targetQuality));
  return {
    cash: Math.round(4500 * Math.pow(2.1, q - 1)),
    researchPts: Math.round(12 * Math.pow(1.9, q - 1)),
    hours: 6 + q * 4,
  };
}
