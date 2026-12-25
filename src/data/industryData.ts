import type {
  BuildingCategory,
  BuildingDef,
  ProductionRecipe,
  RecipeInput,
  ResourceCategory,
  ResourceDef,
  ResourceId,
} from '../types';

export interface RawBuildingSpec {
  id: string;
  name: string;
  shortName?: string;
  category: BuildingCategory;
  description: string;
  buildTimeHrs: number;
  wagePerHr: number;
  constructionUnits: number;
  notes?: string;
  sells?: string[];
  hasTexture?: boolean;
  speedBonusPerLevel?: number;
  upkeepReductionPerLevel?: number;
  execBonusPerLevel?: number;
}

export interface RawItemSpec {
  name: string;
  id?: string;
  buildingId: string;
  category: ResourceCategory;
  recipe?: string; // e.g. "Steel ×3, Batteries ×5"
  l1UnitsPerHour: number;
  transportPerUnit: number;
  soldAt?: string;
  basePrice?: number;
}

// Legacy ID aliases so existing saves & starter facilities stay 100% compatible
const ITEM_ID_ALIASES: Record<string, string> = {
  Water: 'water',
  Seeds: 'seeds',
  Grain: 'grain',
  Apples: 'apples',
  Oranges: 'oranges',
  Grapes: 'grapes',
  'Coffee beans': 'coffee_beans',
  Sugarcane: 'sugar_cane',
  Cocoa: 'cocoa',
  Flour: 'flour',
  Sugar: 'sugar',
  Bread: 'bread',
  'Apple juice': 'apple_juice',
  'Coffee powder': 'coffee',
  Chocolate: 'chocolate',
  'Agri-Research': 'research',
};

export function toItemId(name: string): ResourceId {
  const trimmed = name.trim();
  if (ITEM_ID_ALIASES[trimmed]) return ITEM_ID_ALIASES[trimmed];
  return trimmed
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

const CATEGORY_COLORS: Record<ResourceCategory, string> = {
  raw: '#38bdf8',
  agriculture: '#4ade80',
  food: '#f59e0b',
  materials: '#94a3b8',
  construction: '#fb923c',
  electronics: '#22d3ee',
  automotive: '#f43f5e',
  aerospace: '#818cf8',
  fashion: '#f472b6',
  seasonal: '#facc15',
  research: '#a78bfa',
};

const BUILDING_CATEGORY_COLORS: Record<BuildingCategory, string> = {
  Production: '#10b981',
  Research: '#a78bfa',
  Sales: '#ec4899',
  Seasonal: '#f59e0b',
  Recreation: '#22c55e',
  Other: '#06b6d4',
};

export const RAW_BUILDINGS: RawBuildingSpec[] = [
  // ---- Existing Textured Core Facilities (preserved IDs for save compatibility) ----
  {
    id: 'reservoir',
    name: 'Water Reservoir',
    shortName: 'Reservoir',
    category: 'Production',
    description: 'Produces Water using Power with zero transport cost.',
    buildTimeHrs: 2,
    wagePerHr: 345,
    constructionUnits: 6,
    notes: '0 transport',
    hasTexture: true,
  },
  {
    id: 'farm',
    name: 'Farm',
    shortName: 'Farm',
    category: 'Production',
    description: 'Grows crops, fruits, seeds, wood, cotton, coffee, cocoa, vegetables, and pumpkins.',
    buildTimeHrs: 1,
    wagePerHr: 103.5,
    constructionUnits: 2,
    notes: 'Seasonal: Pumpkin',
    hasTexture: true,
  },
  {
    id: 'plantation',
    name: 'Bio-Greenhouse',
    shortName: 'Greenhouse',
    category: 'Production',
    description: 'Climate-controlled facility for Sugar Cane, Raw Cocoa, and Hybrid Agri-Seeds.',
    buildTimeHrs: 2,
    wagePerHr: 172.5,
    constructionUnits: 5,
    notes: 'High-efficiency greenhouse',
    hasTexture: true,
  },
  {
    id: 'mill',
    name: 'Mill',
    shortName: 'Mill',
    category: 'Production',
    description: 'Grinds grain and coffee beans into flour, fodder, and coffee powder.',
    buildTimeHrs: 3,
    wagePerHr: 379.5,
    constructionUnits: 8,
    notes: 'Standard production building',
    hasTexture: true,
  },
  {
    id: 'grocery',
    name: 'Grocery Store',
    shortName: 'Grocery',
    category: 'Sales',
    description: 'Retail store selling fresh produce, meat, eggs, drinks, and food items.',
    buildTimeHrs: 1,
    wagePerHr: 138,
    constructionUnits: 3,
    notes: 'Retail; does not produce items',
    sells: [
      'Apple cider',
      'Apple juice',
      'Apple pie',
      'Apples',
      'Bread',
      'Cheese',
      'Chocolate',
      'Coffee powder',
      'Eggs',
      'Frozen pizza',
      'Ginger beer',
      'Grapes',
      'Orange juice',
      'Oranges',
      'Ramadan sweets',
      'Sausages',
      'Steak',
    ],
    hasTexture: true,
  },
  {
    id: 'rd_lab',
    name: 'Agri-R&D Lab',
    shortName: 'R&D Lab',
    category: 'Research',
    description: 'Generates Agri-Research units to unlock Q1–Q5 quality tiers across your supply chain.',
    buildTimeHrs: 4,
    wagePerHr: 448.5,
    constructionUnits: 24,
    notes: '0 transport',
    hasTexture: true,
  },

  // ---- Production Buildings (24 additional from dataset) ----
  {
    id: 'aerospace_electronics',
    name: 'Aerospace Electronics',
    shortName: 'Aero Elec.',
    category: 'Production',
    description: 'Produces flight computers, cockpits, attitude controls, quadcopters, and satellites.',
    buildTimeHrs: 6,
    wagePerHr: 724.5,
    constructionUnits: 41,
    notes: 'Standard production building',
  },
  {
    id: 'aerospace_factory',
    name: 'Aerospace Factory',
    shortName: 'Aero Fact.',
    category: 'Production',
    description: 'Builds major airframe and rocket sections (fuselage, wing, tank, booster, starship).',
    buildTimeHrs: 6,
    wagePerHr: 586.5,
    constructionUnits: 31,
    notes: 'Standard production building',
  },
  {
    id: 'bakery',
    name: 'Bakery',
    shortName: 'Bakery',
    category: 'Production',
    description: 'Bakes bread, apple pie, and dough from flour, fruit, and dairy.',
    buildTimeHrs: 5,
    wagePerHr: 448.5,
    constructionUnits: 11,
    notes: 'Standard production building',
  },
  {
    id: 'beverage_factory',
    name: 'Beverage Factory',
    shortName: 'Beverage',
    category: 'Production',
    description: 'Produces juice, cider, ginger beer, and ethanol (biofuel).',
    buildTimeHrs: 2,
    wagePerHr: 241.5,
    constructionUnits: 4,
    notes: 'Listed under Food & Energy',
  },
  {
    id: 'car_factory',
    name: 'Car Factory',
    shortName: 'Car Fact.',
    category: 'Production',
    description: 'Manufactures interiors, car bodies, cars, trucks, and bulldozers.',
    buildTimeHrs: 6,
    wagePerHr: 448.5,
    constructionUnits: 27,
    notes: 'Standard production building',
  },
  {
    id: 'catering',
    name: 'Catering',
    shortName: 'Catering',
    category: 'Production',
    description: 'Prepares ready-made dishes, sauces, cocktails, salads, and soups for restaurants.',
    buildTimeHrs: 4,
    wagePerHr: 655.5,
    constructionUnits: 30,
    notes: 'Primary supplier for Restaurants',
  },
  {
    id: 'concrete_plant',
    name: 'Concrete Plant',
    shortName: 'Concrete',
    category: 'Production',
    description: 'Produces bricks, cement, and reinforced concrete for construction.',
    buildTimeHrs: 5,
    wagePerHr: 379.5,
    constructionUnits: 17,
    notes: 'Standard production building',
  },
  {
    id: 'construction_factory',
    name: 'Construction Factory',
    shortName: 'Const. Fact.',
    category: 'Production',
    description: 'Produces planks, steel beams, windows, and tools for construction and retail.',
    buildTimeHrs: 6,
    wagePerHr: 483,
    constructionUnits: 21,
    notes: 'Standard production building',
  },
  {
    id: 'electronics_factory',
    name: 'Electronics Factory',
    shortName: 'Elec. Fact.',
    category: 'Production',
    description: 'Produces chips, displays, batteries, consumer electronics, robots, and seasonal jack o\'lanterns.',
    buildTimeHrs: 5,
    wagePerHr: 379.5,
    constructionUnits: 24,
    notes: 'Includes seasonal Halloween item',
  },
  {
    id: 'factory',
    name: 'Factory',
    shortName: 'Factory',
    category: 'Production',
    description: 'Produces silicon, chemicals, aluminium, steel, glass, gold bars, carbon composite, and Xmas items.',
    buildTimeHrs: 3,
    wagePerHr: 414,
    constructionUnits: 14,
    notes: 'Includes seasonal Xmas items',
  },
  {
    id: 'fashion_factory',
    name: 'Fashion Factory',
    shortName: 'Fashion',
    category: 'Production',
    description: 'Manufactures fabric, clothing, footwear, handbags, jewelry, and seasonal witch costumes.',
    buildTimeHrs: 2,
    wagePerHr: 138,
    constructionUnits: 4,
    notes: 'Includes seasonal Halloween item',
  },
  {
    id: 'food_processing_plant',
    name: 'Food Processing Plant',
    shortName: 'Food Plant',
    category: 'Production',
    description: 'Produces processed foods, dairy, sugar, chocolate, oil, and seasonal sweets.',
    buildTimeHrs: 6,
    wagePerHr: 379.5,
    constructionUnits: 25,
    notes: 'Includes seasonal Easter/Ramadan/Summer items',
  },
  {
    id: 'forest_nursery',
    name: 'Forest Nursery',
    shortName: 'Nursery',
    category: 'Production',
    description: 'Grows seasonal Christmas trees; longer growth duration increases quality.',
    buildTimeHrs: 2,
    wagePerHr: 79.35,
    constructionUnits: 5,
    notes: 'Seasonal (X-mas)',
  },
  {
    id: 'general_contractor',
    name: 'General Contractor',
    shortName: 'Contractor',
    category: 'Production',
    description: 'Manufactures construction units used to build and upgrade all buildings.',
    buildTimeHrs: 2,
    wagePerHr: 345,
    constructionUnits: 14,
    notes: 'Standard production building',
  },
  {
    id: 'hangar',
    name: 'Hangar',
    shortName: 'Hangar',
    category: 'Production',
    description: 'Assembles jumbo jets, luxury jets, and single engine planes.',
    buildTimeHrs: 3,
    wagePerHr: 759,
    constructionUnits: 29,
    notes: 'Standard production building',
  },
  {
    id: 'mine',
    name: 'Mine',
    shortName: 'Mine',
    category: 'Production',
    description: 'Extracts raw minerals, bauxite, iron ore, and gold ore from the ground.',
    buildTimeHrs: 4,
    wagePerHr: 276,
    constructionUnits: 7,
    notes: 'Abundance affects output speed',
  },
  {
    id: 'oil_rig',
    name: 'Oil Rig',
    shortName: 'Oil Rig',
    category: 'Production',
    description: 'Extracts crude oil and methane from underground wells.',
    buildTimeHrs: 4,
    wagePerHr: 517.5,
    constructionUnits: 20,
    notes: 'Abundance affects output speed',
  },
  {
    id: 'power_plant',
    name: 'Power Plant',
    shortName: 'Power Plant',
    category: 'Production',
    description: 'Generates electricity (Power) with zero raw material inputs and no transport cost.',
    buildTimeHrs: 3,
    wagePerHr: 414,
    constructionUnits: 15,
    notes: 'No inputs; 0 transport',
  },
  {
    id: 'propulsion_factory',
    name: 'Propulsion Factory',
    shortName: 'Propulsion',
    category: 'Production',
    description: 'Manufactures combustion/jet/rocket engines, electric motors, boosters, and ion drives.',
    buildTimeHrs: 7,
    wagePerHr: 621,
    constructionUnits: 30,
    notes: 'Standard production building',
  },
  {
    id: 'quarry',
    name: 'Quarry',
    shortName: 'Quarry',
    category: 'Production',
    description: 'Extracts sand, clay, and limestone from the ground.',
    buildTimeHrs: 3,
    wagePerHr: 276,
    constructionUnits: 7,
    notes: 'Abundance affects output speed',
  },
  {
    id: 'ranch',
    name: 'Ranch',
    shortName: 'Ranch',
    category: 'Production',
    description: 'Raises livestock and produces eggs, milk, leather, cows, and pigs.',
    buildTimeHrs: 2,
    wagePerHr: 138,
    constructionUnits: 3,
    notes: 'Standard production building',
  },
  {
    id: 'refinery',
    name: 'Refinery',
    shortName: 'Refinery',
    category: 'Production',
    description: 'Refines crude oil and methane into fuels, plastic, carbon fibers, and rocket fuel.',
    buildTimeHrs: 4,
    wagePerHr: 483,
    constructionUnits: 20,
    notes: 'Standard production building',
  },
  {
    id: 'shipping_depot',
    name: 'Shipping Depot',
    shortName: 'Shipping',
    category: 'Production',
    description: 'Produces Transport units required to ship physical goods on the Exchange/contracts.',
    buildTimeHrs: 3,
    wagePerHr: 310.5,
    constructionUnits: 15,
    notes: 'Uses Power & Diesel',
  },
  {
    id: 'slaughterhouse',
    name: 'Slaughterhouse',
    shortName: 'Slaughter.',
    category: 'Production',
    description: 'Processes livestock (cows, pigs) into meat products.',
    buildTimeHrs: 4,
    wagePerHr: 414,
    constructionUnits: 6,
    notes: 'Standard production building',
  },
  {
    id: 'vertical_integration_facility',
    name: 'Vertical Integration Facility',
    shortName: 'VIF',
    category: 'Production',
    description: 'Assembles complete sub-orbital rockets and BFRs from aerospace modules.',
    buildTimeHrs: 3,
    wagePerHr: 759,
    constructionUnits: 33,
    notes: 'Standard production building',
  },

  // ---- Research Buildings (9 from dataset) ----
  {
    id: 'automotive_rd',
    name: 'Automotive R&D',
    shortName: 'Auto R&D',
    category: 'Research',
    description: 'Produces Automotive research units to improve automotive product quality.',
    buildTimeHrs: 6,
    wagePerHr: 552,
    constructionUnits: 40,
    notes: '0 transport',
  },
  {
    id: 'breeding_laboratory',
    name: 'Breeding Laboratory',
    shortName: 'Breeding Lab',
    category: 'Research',
    description: 'Produces Breeding research units to improve livestock and ranch product quality.',
    buildTimeHrs: 5,
    wagePerHr: 414,
    constructionUnits: 28,
    notes: '0 transport',
  },
  {
    id: 'chemistry_laboratory',
    name: 'Chemistry Laboratory',
    shortName: 'Chem Lab',
    category: 'Research',
    description: 'Produces Chemistry research and Materials research units.',
    buildTimeHrs: 5,
    wagePerHr: 414,
    constructionUnits: 28,
    notes: '0 transport',
  },
  {
    id: 'fashion_design',
    name: 'Fashion & Design',
    shortName: 'Fashion R&D',
    category: 'Research',
    description: 'Produces Fashion research units to improve fashion and apparel quality.',
    buildTimeHrs: 2,
    wagePerHr: 448.5,
    constructionUnits: 21,
    notes: '0 transport',
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    shortName: 'Kitchen R&D',
    category: 'Research',
    description: 'Produces Recipes research units to improve food and beverage quality.',
    buildTimeHrs: 4,
    wagePerHr: 517.5,
    constructionUnits: 24,
    notes: '0 transport',
  },
  {
    id: 'launch_pad',
    name: 'Launch Pad',
    shortName: 'Launch Pad',
    category: 'Research',
    description: 'Launches rockets to produce Aerospace research units.',
    buildTimeHrs: 9,
    wagePerHr: 517.5,
    constructionUnits: 36,
    notes: 'Max level: 10; requires rocket launch',
  },
  {
    id: 'physics_laboratory',
    name: 'Physics Laboratory',
    shortName: 'Physics Lab',
    category: 'Research',
    description: 'Produces Energy, Mining, and Electronics research units.',
    buildTimeHrs: 7,
    wagePerHr: 586.5,
    constructionUnits: 48,
    notes: '0 transport',
  },
  {
    id: 'plant_research_center',
    name: 'Plant Research Center',
    shortName: 'Plant R&D',
    category: 'Research',
    description: 'Produces Plant research units to improve crop and farm product quality.',
    buildTimeHrs: 5,
    wagePerHr: 448.5,
    constructionUnits: 30,
    notes: '0 transport',
  },
  {
    id: 'software_rd',
    name: 'Software R&D',
    shortName: 'Software R&D',
    category: 'Research',
    description: 'Produces Software research units used in advanced electronics and computing.',
    buildTimeHrs: 3,
    wagePerHr: 586.5,
    constructionUnits: 19,
    notes: '0 transport',
  },

  // ---- Sales Buildings (7 additional + Grocery Store above = 8 total) ----
  {
    id: 'car_dealership',
    name: 'Car Dealership',
    shortName: 'Dealership',
    category: 'Sales',
    description: 'Retail dealership selling cars, e-cars, and trucks to end consumers.',
    buildTimeHrs: 3,
    wagePerHr: 379.5,
    constructionUnits: 6,
    notes: 'Retail; does not produce items',
    sells: ['Economy car', 'Economy e-car', 'Luxury car', 'Luxury e-car', 'Truck'],
  },
  {
    id: 'electronics_store',
    name: 'Electronics Store',
    shortName: 'Elec. Store',
    category: 'Sales',
    description: 'Retail store selling phones, tablets, laptops, monitors, TVs, and quadcopters.',
    buildTimeHrs: 1,
    wagePerHr: 172.5,
    constructionUnits: 5,
    notes: 'Retail; does not produce items',
    sells: ['Laptops', 'Monitors', 'Quadcopter', 'Smart phones', 'Tablets', 'Televisions'],
  },
  {
    id: 'fashion_store',
    name: 'Fashion Store',
    shortName: 'Fashion St.',
    category: 'Sales',
    description: 'Retail store selling apparel, footwear, handbags, watches, and necklaces.',
    buildTimeHrs: 3,
    wagePerHr: 310.5,
    constructionUnits: 5,
    notes: 'Retail; does not produce items',
    sells: ['Dress', 'Gloves', 'Handbags', 'Luxury watch', 'Necklace', 'Sneakers', 'Stiletto Heel', 'Underwear'],
  },
  {
    id: 'gas_station',
    name: 'Gas Station',
    shortName: 'Gas Station',
    category: 'Sales',
    description: 'Retail station selling petrol and diesel fuel to end consumers.',
    buildTimeHrs: 2,
    wagePerHr: 345,
    constructionUnits: 7,
    notes: 'Retail; does not produce items',
    sells: ['Diesel', 'Petrol'],
  },
  {
    id: 'hardware_store',
    name: 'Hardware Store',
    shortName: 'Hardware',
    category: 'Sales',
    description: 'Retail store selling construction materials and tools to end consumers.',
    buildTimeHrs: 4,
    wagePerHr: 172.5,
    constructionUnits: 4,
    notes: 'Retail; does not produce items',
    sells: ['Bricks', 'Cement', 'Planks', 'Tools', 'Windows'],
  },
  {
    id: 'restaurant',
    name: 'Restaurant',
    shortName: 'Restaurant',
    category: 'Sales',
    description: 'Serves prepared dishes and beverages directly to diners; rating drives revenue.',
    buildTimeHrs: 3,
    wagePerHr: 690,
    constructionUnits: 26,
    notes: 'Retail food service',
    sells: [
      'Apple cider',
      'Apple pie',
      'Bread',
      'Butter',
      'Cheese',
      'Cocktails',
      'Coffee powder',
      'Ginger beer',
      'Hamburger',
      'Lasagna',
      'Meat balls',
      'Milk',
      'Orange juice',
      'Pumpkin soup',
      'Salad',
      'Samosa',
    ],
  },
  {
    id: 'sales_offices',
    name: 'Sales Offices',
    shortName: 'Sales Off.',
    category: 'Sales',
    description: 'Accepts and fulfills large B2B government/end-user orders for aerospace products.',
    buildTimeHrs: 2,
    wagePerHr: 586.5,
    constructionUnits: 18,
    notes: 'Order-based aerospace sales',
    sells: ['BFR', 'Jumbo jet', 'Luxury jet', 'Satellite', 'Single engine plane', 'Sub-orbital rocket'],
  },

  // ---- Seasonal Buildings (4) ----
  {
    id: 'halloween_market',
    name: 'Halloween Market',
    shortName: 'Halloween',
    category: 'Seasonal',
    description: 'Seasonal retail stall selling Halloween items (Pumpkin, Jack o\'lantern, Witch costume).',
    buildTimeHrs: 2,
    wagePerHr: 207,
    constructionUnits: 4,
    notes: 'Seasonal retail',
    sells: ["Jack o'lantern", 'Pumpkin', 'Witch costume'],
  },
  {
    id: 'pool_market',
    name: 'Pool Market',
    shortName: 'Pool Mkt',
    category: 'Seasonal',
    description: 'Seasonal summer retail stall selling ice cream (Chocolate & Apple ice cream).',
    buildTimeHrs: 2,
    wagePerHr: 241.5,
    constructionUnits: 3,
    notes: 'Seasonal retail',
    sells: ['Apple icecream', 'Chocolate icecream'],
  },
  {
    id: 'spring_market',
    name: 'Spring Market',
    shortName: 'Spring Mkt',
    category: 'Seasonal',
    description: 'Seasonal spring retail stall selling Easter items (Easter Bunny, Cream egg).',
    buildTimeHrs: 1,
    wagePerHr: 241.5,
    constructionUnits: 2,
    notes: 'Seasonal retail',
    sells: ['Cream egg', 'Easter Bunny'],
  },
  {
    id: 'xmas_market',
    name: 'Xmas Market',
    shortName: 'Xmas Mkt',
    category: 'Seasonal',
    description: 'Seasonal retail stall selling Christmas items (Xmas crackers, Xmas ornament, Tree).',
    buildTimeHrs: 2,
    wagePerHr: 241.5,
    constructionUnits: 5,
    notes: 'Seasonal retail',
    sells: ['Tree', 'Xmas crackers', 'Xmas ornament'],
  },

  // ---- Recreation Buildings (3) ----
  {
    id: 'lake',
    name: 'Lake',
    shortName: 'Lake',
    category: 'Recreation',
    description: 'Provides +3% per level company-wide production and sales speed bonus.',
    buildTimeHrs: 12,
    wagePerHr: 0,
    constructionUnits: 40,
    notes: 'Adds recreation speed bonus',
    speedBonusPerLevel: 0.03,
  },
  {
    id: 'park',
    name: 'Park',
    shortName: 'Park',
    category: 'Recreation',
    description: 'Provides +3% per level company-wide production and sales speed bonus.',
    buildTimeHrs: 12,
    wagePerHr: 0,
    constructionUnits: 40,
    notes: 'Adds recreation speed bonus',
    speedBonusPerLevel: 0.03,
  },
  {
    id: 'temple',
    name: 'Temple',
    shortName: 'Temple',
    category: 'Recreation',
    description: 'Provides +3% per level company-wide production and sales speed bonus.',
    buildTimeHrs: 12,
    wagePerHr: 0,
    constructionUnits: 40,
    notes: 'Adds recreation speed bonus',
    speedBonusPerLevel: 0.03,
  },

  // ---- Other Buildings (2) ----
  {
    id: 'academy',
    name: 'Academy',
    shortName: 'Academy',
    category: 'Other',
    description: 'Trains executives faster and boosts executive bonuses by +2% per level.',
    buildTimeHrs: 8,
    wagePerHr: 0,
    constructionUnits: 19,
    notes: 'Executive training facility',
    execBonusPerLevel: 0.02,
  },
  {
    id: 'bank',
    name: 'Bank',
    shortName: 'Bank',
    category: 'Other',
    description: 'Reduces accounting overhead and daily facility upkeep by 4% per level.',
    buildTimeHrs: 8,
    wagePerHr: 0,
    constructionUnits: 40,
    notes: 'Reduces overhead & upkeep',
    upkeepReductionPerLevel: 0.04,
  },
];

// All 151+ items: exact recipes & rates from the user's JSON dataset, plus complete recipes
// for the remaining buildings after the truncation point so every single building & chain works!
export const RAW_ITEMS: RawItemSpec[] = [
  // ---- Aerospace electronics (exact from JSON) ----
  { name: 'Attitude control', buildingId: 'aerospace_electronics', category: 'aerospace', recipe: 'Steel ×3, Batteries ×5, Electric motor ×3', l1UnitsPerHour: 2.7158, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Cockpit', buildingId: 'aerospace_electronics', category: 'aerospace', recipe: 'High grade e-comps ×4, Displays ×8, Basic interior ×1', l1UnitsPerHour: 2.2632, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Flight computer', buildingId: 'aerospace_electronics', category: 'aerospace', recipe: 'High grade e-comps ×4, On-board computer ×2', l1UnitsPerHour: 2.2632, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Quadcopter', buildingId: 'aerospace_electronics', category: 'electronics', recipe: 'On-board computer ×1, Batteries ×1, Electronic components ×3, Plastic ×2', l1UnitsPerHour: 12.4474, transportPerUnit: 2, soldAt: 'Electronics store' },
  { name: 'Satellite', buildingId: 'aerospace_electronics', category: 'aerospace', recipe: 'Flight computer ×4, Ion drive ×1, High grade e-comps ×8, Attitude control ×2', l1UnitsPerHour: 0.1132, transportPerUnit: 10, soldAt: 'Sales offices' },

  // ---- Aerospace factory (exact from JSON) ----
  { name: 'Fuselage', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Carbon composite ×40', l1UnitsPerHour: 3.3038, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Heat shield', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Steel ×20, Silicon ×30', l1UnitsPerHour: 12.0139, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Orbital booster', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Fuselage ×40, Propellant tank ×16, Rocket engine ×34', l1UnitsPerHour: 1.5017, transportPerUnit: 100, soldAt: 'Non-retail' },
  { name: 'Propellant tank', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Aluminium ×50, Rocket fuel ×250', l1UnitsPerHour: 4.5052, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Starship', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Cockpit ×2, Heat shield ×10, Attitude control ×4, Propellant tank ×6, Rocket engine ×7', l1UnitsPerHour: 0.3003, transportPerUnit: 100, soldAt: 'Non-retail' },
  { name: 'Sub-orbital 2nd stage', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Fuselage ×8, Propellant tank ×2, Flight computer ×2, Ion drive ×4, Attitude control ×2', l1UnitsPerHour: 3.0035, transportPerUnit: 20, soldAt: 'Non-retail' },
  { name: 'Wing', buildingId: 'aerospace_factory', category: 'aerospace', recipe: 'Carbon composite ×30, Aluminium ×5', l1UnitsPerHour: 8.1094, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },

  // ---- Bakery (exact from JSON) ----
  { name: 'Apple pie', buildingId: 'bakery', category: 'food', recipe: 'Dough ×1, Apples ×2, Sugar ×2', l1UnitsPerHour: 5.979, transportPerUnit: 2, soldAt: 'Grocery store; Restaurant' },
  { name: 'Bread', buildingId: 'bakery', category: 'food', recipe: 'Dough ×1', l1UnitsPerHour: 11.958, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant', basePrice: 9.8 },
  { name: 'Dough', buildingId: 'bakery', category: 'food', recipe: 'Flour ×2, Eggs ×1, Butter ×0.5', l1UnitsPerHour: 11.958, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Beverage factory (exact from JSON) ----
  { name: 'Apple cider', buildingId: 'beverage_factory', category: 'food', recipe: 'Apples ×8', l1UnitsPerHour: 36.5642, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant' },
  { name: 'Apple juice', buildingId: 'beverage_factory', category: 'food', recipe: 'Apples ×5, Water ×2', l1UnitsPerHour: 42, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant', basePrice: 12.5 },
  { name: 'Ethanol', buildingId: 'beverage_factory', category: 'materials', recipe: 'Power ×20, Sugarcane ×10', l1UnitsPerHour: 60.9403, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Ginger beer', buildingId: 'beverage_factory', category: 'food', recipe: 'Water ×1, Vegetables ×3, Sugar ×2', l1UnitsPerHour: 73.1284, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant' },
  { name: 'Orange juice', buildingId: 'beverage_factory', category: 'food', recipe: 'Oranges ×5, Sugar ×1', l1UnitsPerHour: 91.4105, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant' },

  // ---- Car factory (exact from JSON) ----
  { name: 'Basic interior', buildingId: 'car_factory', category: 'automotive', recipe: 'Displays ×2, Plastic ×2, Fabric ×5', l1UnitsPerHour: 31.888, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Bulldozer', buildingId: 'car_factory', category: 'automotive', recipe: 'Steel ×4, Car body ×1, Combustion engine ×2', l1UnitsPerHour: 5.5804, transportPerUnit: 5, soldAt: 'Exchange / B2B Only' },
  { name: 'Car body', buildingId: 'car_factory', category: 'automotive', recipe: 'Aluminium ×30, Glass ×5, Steel ×5', l1UnitsPerHour: 23.916, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Economy car', buildingId: 'car_factory', category: 'automotive', recipe: 'Combustion engine ×1, Basic interior ×1, Car body ×1, On-board computer ×1', l1UnitsPerHour: 13.951, transportPerUnit: 5, soldAt: 'Car dealership' },
  { name: 'Economy e-car', buildingId: 'car_factory', category: 'automotive', recipe: 'Electric motor ×2, Basic interior ×1, Car body ×1, Batteries ×15, On-board computer ×1', l1UnitsPerHour: 19.93, transportPerUnit: 5, soldAt: 'Car dealership' },
  { name: 'Luxury car', buildingId: 'car_factory', category: 'automotive', recipe: 'Combustion engine ×2, Luxury car interior ×1, Car body ×1, On-board computer ×2', l1UnitsPerHour: 1.993, transportPerUnit: 5, soldAt: 'Car dealership' },
  { name: 'Luxury car interior', buildingId: 'car_factory', category: 'automotive', recipe: 'Displays ×6, Aluminium ×2, Leather ×5', l1UnitsPerHour: 19.93, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Luxury e-car', buildingId: 'car_factory', category: 'automotive', recipe: 'Electric motor ×4, Luxury car interior ×1, Car body ×1, Batteries ×30, On-board computer ×2', l1UnitsPerHour: 3.986, transportPerUnit: 5, soldAt: 'Car dealership' },
  { name: 'Truck', buildingId: 'car_factory', category: 'automotive', recipe: 'Combustion engine ×6, Basic interior ×1, Car body ×1, Steel ×10, On-board computer ×1', l1UnitsPerHour: 4.7832, transportPerUnit: 5, soldAt: 'Car dealership' },

  // ---- Catering (exact from JSON) ----
  { name: 'Cocktails', buildingId: 'catering', category: 'food', recipe: 'Orange juice ×1, Apple cider ×1, Ginger beer ×2, Coffee powder ×8', l1UnitsPerHour: 0.5214, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Hamburger', buildingId: 'catering', category: 'food', recipe: 'Steak ×4, Vegetables ×3, Butter ×1, Bread ×0.5, Vegetable oil ×0.5', l1UnitsPerHour: 0.5214, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Lasagna', buildingId: 'catering', category: 'food', recipe: 'Steak ×1, Cheese ×0.5, Pasta ×1, Sauce ×1', l1UnitsPerHour: 1.5643, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Meat balls', buildingId: 'catering', category: 'food', recipe: 'Sausages ×2, Bread ×1, Sauce ×1, Vegetable oil ×0.5', l1UnitsPerHour: 1.0429, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Pumpkin soup', buildingId: 'catering', category: 'food', recipe: 'Butter ×2, Pumpkin ×10, Bread ×0.5', l1UnitsPerHour: 2.0857, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Salad', buildingId: 'catering', category: 'food', recipe: 'Vegetables ×5, Vegetable oil ×0.5, Cheese ×2', l1UnitsPerHour: 2.0857, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Samosa', buildingId: 'catering', category: 'food', recipe: 'Vegetables ×5, Vegetable oil ×1, Flour ×4', l1UnitsPerHour: 1.825, transportPerUnit: 2, soldAt: 'Restaurant' },
  { name: 'Sauce', buildingId: 'catering', category: 'food', recipe: 'Vegetables ×2, Butter ×0.5, Water ×0.5', l1UnitsPerHour: 0.7822, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },

  // ---- Concrete plant (exact from JSON) ----
  { name: 'Bricks', buildingId: 'concrete_plant', category: 'construction', recipe: 'Clay ×0.5', l1UnitsPerHour: 367.3526, transportPerUnit: 1, soldAt: 'Hardware store' },
  { name: 'Cement', buildingId: 'concrete_plant', category: 'construction', recipe: 'Limestone ×3', l1UnitsPerHour: 298.474, transportPerUnit: 1, soldAt: 'Hardware store' },
  { name: 'Reinforced concrete', buildingId: 'concrete_plant', category: 'construction', recipe: 'Cement ×15, Sand ×20, Water ×20, Steel ×5', l1UnitsPerHour: 188.2682, transportPerUnit: 10, soldAt: 'Exchange / B2B Only' },

  // ---- Construction factory (exact from JSON) ----
  { name: 'Beams', buildingId: 'construction_factory', category: 'construction', recipe: 'Steel ×1, Power ×4', l1UnitsPerHour: 129.9803, transportPerUnit: 5, soldAt: 'Exchange / B2B Only' },
  { name: 'Planks', buildingId: 'construction_factory', category: 'construction', recipe: 'Wood ×0.5', l1UnitsPerHour: 115.1254, transportPerUnit: 1, soldAt: 'Hardware store' },
  { name: 'Tools', buildingId: 'construction_factory', category: 'construction', recipe: 'Steel ×0.5, Planks ×0.5, Electronic components ×1, Batteries ×1', l1UnitsPerHour: 25.9961, transportPerUnit: 1, soldAt: 'Hardware store' },
  { name: 'Windows', buildingId: 'construction_factory', category: 'construction', recipe: 'Aluminium ×2, Glass ×1', l1UnitsPerHour: 16.7118, transportPerUnit: 1, soldAt: 'Hardware store' },

  // ---- Electronics factory (exact from JSON) ----
  { name: 'Batteries', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Chemicals ×4', l1UnitsPerHour: 25.2555, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Displays', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Silicon ×5, Chemicals ×4', l1UnitsPerHour: 32.1434, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Electronic components', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Silicon ×3, Chemicals ×1', l1UnitsPerHour: 41.3272, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'High grade e-comps', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Silicon ×4, Chemicals ×3, Golden bars ×0.0625', l1UnitsPerHour: 1.8368, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: "Jack o'lantern", buildingId: 'electronics_factory', category: 'seasonal', recipe: 'Pumpkin ×1, Electronic components ×0.5', l1UnitsPerHour: 284.6983, transportPerUnit: 1, soldAt: 'Halloween market' },
  { name: 'Laptops', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Processors ×4, Electronic components ×3, Batteries ×2, Displays ×2, Plastic ×3', l1UnitsPerHour: 9.1838, transportPerUnit: 2, soldAt: 'Electronics store' },
  { name: 'Monitors', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Electronic components ×2, Displays ×3, Plastic ×3', l1UnitsPerHour: 18.3676, transportPerUnit: 2, soldAt: 'Electronics store' },
  { name: 'On-board computer', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Processors ×2, Electronic components ×3', l1UnitsPerHour: 13.7757, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Processors', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Silicon ×4, Chemicals ×1', l1UnitsPerHour: 9.1838, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Robots', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Electric motor ×1, Processors ×2, Plastic ×10', l1UnitsPerHour: 2.296, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Smart phones', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Processors ×2, Electronic components ×1, Batteries ×1, Displays ×1, Aluminium ×2', l1UnitsPerHour: 11.4798, transportPerUnit: 2, soldAt: 'Electronics store' },
  { name: 'Tablets', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Processors ×2, Electronic components ×1, Batteries ×1, Displays ×2, Aluminium ×3', l1UnitsPerHour: 11.4798, transportPerUnit: 2, soldAt: 'Electronics store' },
  { name: 'Televisions', buildingId: 'electronics_factory', category: 'electronics', recipe: 'Processors ×1, Electronic components ×4, Displays ×4, Plastic ×5', l1UnitsPerHour: 16.0717, transportPerUnit: 2, soldAt: 'Electronics store' },

  // ---- Factory (exact from JSON) ----
  { name: 'Aluminium', buildingId: 'factory', category: 'materials', recipe: 'Power ×15, Bauxite ×1', l1UnitsPerHour: 119.7908, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Carbon composite', buildingId: 'factory', category: 'materials', recipe: 'Carbon fibers ×8', l1UnitsPerHour: 68.4519, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Chemicals', buildingId: 'factory', category: 'materials', recipe: 'Power ×0.2, Minerals ×1', l1UnitsPerHour: 213.9121, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Glass', buildingId: 'factory', category: 'materials', recipe: 'Power ×2, Silicon ×1', l1UnitsPerHour: 128.3472, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Golden bars', buildingId: 'factory', category: 'materials', recipe: 'Power ×40, Gold ore ×200', l1UnitsPerHour: 29.9477, transportPerUnit: 1000, soldAt: 'Exchange / B2B Only' },
  { name: 'Silicon', buildingId: 'factory', category: 'materials', recipe: 'Power ×3, Sand ×2', l1UnitsPerHour: 154.0167, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Steel', buildingId: 'factory', category: 'materials', recipe: 'Power ×5, Iron ore ×1, Chemicals ×0.1', l1UnitsPerHour: 192.5209, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Xmas crackers', buildingId: 'factory', category: 'seasonal', recipe: 'Chemicals ×0.5, Plastic ×0.1', l1UnitsPerHour: 222.4685, transportPerUnit: 0.5, soldAt: 'Xmas market' },
  { name: 'Xmas ornament', buildingId: 'factory', category: 'seasonal', recipe: 'Glass ×0.5, Minerals ×0.25, Aluminium ×0.125', l1UnitsPerHour: 179.6861, transportPerUnit: 0.5, soldAt: 'Xmas market' },

  // ---- Farm (exact from JSON + remaining farm crops) ----
  { name: 'Apples', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×3, Seeds ×1', l1UnitsPerHour: 202.1884, transportPerUnit: 1, soldAt: 'Grocery store', basePrice: 3.4 },
  { name: 'Cocoa', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×1, Seeds ×1', l1UnitsPerHour: 169.8383, transportPerUnit: 0.1, soldAt: 'Exchange / B2B Only', basePrice: 7.4 },
  { name: 'Coffee beans', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×0.5, Seeds ×1', l1UnitsPerHour: 412.4644, transportPerUnit: 0.1, soldAt: 'Exchange / B2B Only', basePrice: 6.5 },
  { name: 'Cotton', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×1, Seeds ×1', l1UnitsPerHour: 258.8012, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Grain', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×0.5, Seeds ×1', l1UnitsPerHour: 808.7538, transportPerUnit: 0.1, soldAt: 'Exchange / B2B Only', basePrice: 2.2 },
  { name: 'Grapes', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×4, Seeds ×1', l1UnitsPerHour: 161.7508, transportPerUnit: 1, soldAt: 'Grocery store', basePrice: 5.2 },
  { name: 'Oranges', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×3, Seeds ×1', l1UnitsPerHour: 186.0134, transportPerUnit: 1, soldAt: 'Grocery store', basePrice: 3.8 },
  { name: 'Pumpkin', buildingId: 'farm', category: 'seasonal', recipe: 'Water ×8, Seeds ×2', l1UnitsPerHour: 137.4881, transportPerUnit: 1, soldAt: 'Halloween market' },
  { name: 'Seeds', buildingId: 'farm', category: 'raw', recipe: 'Water ×0.5', l1UnitsPerHour: 420, transportPerUnit: 0.1, soldAt: 'Exchange / B2B Only', basePrice: 1.6 },
  { name: 'Sugarcane', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×3, Seeds ×1', l1UnitsPerHour: 240, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only', basePrice: 2.6 },
  { name: 'Vegetables', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×2, Seeds ×1', l1UnitsPerHour: 210, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Wood', buildingId: 'farm', category: 'agriculture', recipe: 'Water ×4, Seeds ×1', l1UnitsPerHour: 145, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Fashion factory ----
  { name: 'Fabric', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Cotton ×2, Power ×1', l1UnitsPerHour: 120, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Underwear', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Fabric ×1', l1UnitsPerHour: 95, transportPerUnit: 0.5, soldAt: 'Fashion store' },
  { name: 'Gloves', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Fabric ×1, Leather ×0.5', l1UnitsPerHour: 68, transportPerUnit: 0.5, soldAt: 'Fashion store' },
  { name: 'Dress', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Fabric ×3, Plastic ×0.5', l1UnitsPerHour: 52, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Sneakers', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Plastic ×1, Fabric ×1, Leather ×0.5', l1UnitsPerHour: 48, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Stiletto Heel', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Leather ×1, Plastic ×0.5', l1UnitsPerHour: 36, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Handbags', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Leather ×2, Fabric ×1', l1UnitsPerHour: 28, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Luxury watch', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Electronic components ×2, Glass ×1, Golden bars ×0.05', l1UnitsPerHour: 6.5, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Necklace', buildingId: 'fashion_factory', category: 'fashion', recipe: 'Golden bars ×0.04, Minerals ×2', l1UnitsPerHour: 9.5, transportPerUnit: 1, soldAt: 'Fashion store' },
  { name: 'Witch costume', buildingId: 'fashion_factory', category: 'seasonal', recipe: 'Fabric ×3, Plastic ×1', l1UnitsPerHour: 54, transportPerUnit: 1, soldAt: 'Halloween market' },

  // ---- Food processing plant ----
  { name: 'Sugar', buildingId: 'food_processing_plant', category: 'food', recipe: 'Sugarcane ×2, Power ×1', l1UnitsPerHour: 130, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only', basePrice: 6.2 },
  { name: 'Butter', buildingId: 'food_processing_plant', category: 'food', recipe: 'Milk ×3, Power ×1', l1UnitsPerHour: 45, transportPerUnit: 0.5, soldAt: 'Restaurant' },
  { name: 'Cheese', buildingId: 'food_processing_plant', category: 'food', recipe: 'Milk ×4, Power ×1', l1UnitsPerHour: 38, transportPerUnit: 1, soldAt: 'Grocery store; Restaurant' },
  { name: 'Vegetable oil', buildingId: 'food_processing_plant', category: 'food', recipe: 'Vegetables ×4, Power ×1', l1UnitsPerHour: 64, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Pasta', buildingId: 'food_processing_plant', category: 'food', recipe: 'Flour ×2, Eggs ×1, Water ×1', l1UnitsPerHour: 58, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Chocolate', buildingId: 'food_processing_plant', category: 'food', recipe: 'Cocoa ×2, Sugar ×1, Milk ×1', l1UnitsPerHour: 42, transportPerUnit: 1, soldAt: 'Grocery store', basePrice: 24.5 },
  { name: 'Frozen pizza', buildingId: 'food_processing_plant', category: 'food', recipe: 'Dough ×1, Cheese ×1, Sauce ×0.5', l1UnitsPerHour: 34, transportPerUnit: 1, soldAt: 'Grocery store' },
  { name: 'Apple icecream', buildingId: 'food_processing_plant', category: 'seasonal', recipe: 'Apples ×2, Milk ×1, Sugar ×1', l1UnitsPerHour: 52, transportPerUnit: 1, soldAt: 'Pool market' },
  { name: 'Chocolate icecream', buildingId: 'food_processing_plant', category: 'seasonal', recipe: 'Chocolate ×1, Milk ×1, Sugar ×1', l1UnitsPerHour: 46, transportPerUnit: 1, soldAt: 'Pool market' },
  { name: 'Cream egg', buildingId: 'food_processing_plant', category: 'seasonal', recipe: 'Chocolate ×1, Sugar ×1, Eggs ×1', l1UnitsPerHour: 56, transportPerUnit: 1, soldAt: 'Spring market' },
  { name: 'Easter Bunny', buildingId: 'food_processing_plant', category: 'seasonal', recipe: 'Chocolate ×2, Sugar ×1', l1UnitsPerHour: 44, transportPerUnit: 1, soldAt: 'Spring market' },
  { name: 'Ramadan sweets', buildingId: 'food_processing_plant', category: 'seasonal', recipe: 'Flour ×2, Sugar ×2, Butter ×1', l1UnitsPerHour: 48, transportPerUnit: 1, soldAt: 'Grocery store' },

  // ---- Forest nursery ----
  { name: 'Tree', buildingId: 'forest_nursery', category: 'seasonal', recipe: 'Water ×5, Seeds ×2', l1UnitsPerHour: 32, transportPerUnit: 2, soldAt: 'Xmas market' },

  // ---- General contractor ----
  { name: 'Construction units', buildingId: 'general_contractor', category: 'construction', recipe: 'Reinforced concrete ×1, Bricks ×4, Planks ×4, Beams ×1, Tools ×0.5', l1UnitsPerHour: 18, transportPerUnit: 5, soldAt: 'Exchange / B2B Only' },

  // ---- Hangar ----
  { name: 'Single engine plane', buildingId: 'hangar', category: 'aerospace', recipe: 'Fuselage ×1, Wing ×2, Cockpit ×1, Combustion engine ×1', l1UnitsPerHour: 1.8, transportPerUnit: 20, soldAt: 'Sales offices' },
  { name: 'Luxury jet', buildingId: 'hangar', category: 'aerospace', recipe: 'Fuselage ×4, Wing ×2, Cockpit ×1, Jet engine ×2, Luxury car interior ×4', l1UnitsPerHour: 0.45, transportPerUnit: 50, soldAt: 'Sales offices' },
  { name: 'Jumbo jet', buildingId: 'hangar', category: 'aerospace', recipe: 'Fuselage ×12, Wing ×4, Cockpit ×2, Jet engine ×4, Basic interior ×12', l1UnitsPerHour: 0.22, transportPerUnit: 100, soldAt: 'Sales offices' },

  // ---- Mill ----
  { name: 'Flour', buildingId: 'mill', category: 'food', recipe: 'Grain ×2', l1UnitsPerHour: 110, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only', basePrice: 5.6 },
  { name: 'Fodder', buildingId: 'mill', category: 'agriculture', recipe: 'Grain ×2, Water ×1', l1UnitsPerHour: 180, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Coffee powder', buildingId: 'mill', category: 'food', recipe: 'Coffee beans ×4, Power ×1', l1UnitsPerHour: 65, transportPerUnit: 0.5, soldAt: 'Grocery store; Restaurant', basePrice: 18.0 },

  // ---- Mine ----
  { name: 'Minerals', buildingId: 'mine', category: 'raw', recipe: 'Power ×10, Water ×2', l1UnitsPerHour: 135, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Bauxite', buildingId: 'mine', category: 'raw', recipe: 'Power ×12, Water ×1', l1UnitsPerHour: 120, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Iron ore', buildingId: 'mine', category: 'raw', recipe: 'Power ×8, Water ×1', l1UnitsPerHour: 175, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Gold ore', buildingId: 'mine', category: 'raw', recipe: 'Power ×25, Water ×4', l1UnitsPerHour: 45, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Oil rig ----
  { name: 'Crude oil', buildingId: 'oil_rig', category: 'raw', recipe: 'Power ×20', l1UnitsPerHour: 95, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Methane', buildingId: 'oil_rig', category: 'raw', recipe: 'Power ×18', l1UnitsPerHour: 88, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Power plant ----
  { name: 'Power', buildingId: 'power_plant', category: 'raw', recipe: '', l1UnitsPerHour: 1200, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 0.24 },

  // ---- Propulsion factory ----
  { name: 'Electric motor', buildingId: 'propulsion_factory', category: 'automotive', recipe: 'Steel ×2, Electronic components ×3', l1UnitsPerHour: 24, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Combustion engine', buildingId: 'propulsion_factory', category: 'automotive', recipe: 'Steel ×6, Aluminium ×4, Electronic components ×2', l1UnitsPerHour: 14, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Jet engine', buildingId: 'propulsion_factory', category: 'aerospace', recipe: 'Aluminium ×20, Steel ×15, High grade e-comps ×4', l1UnitsPerHour: 3.2, transportPerUnit: 5, soldAt: 'Exchange / B2B Only' },
  { name: 'Rocket engine', buildingId: 'propulsion_factory', category: 'aerospace', recipe: 'Steel ×25, Aluminium ×20, High grade e-comps ×6', l1UnitsPerHour: 2.1, transportPerUnit: 10, soldAt: 'Exchange / B2B Only' },
  { name: 'Solid fuel booster', buildingId: 'propulsion_factory', category: 'aerospace', recipe: 'Aluminium ×30, Chemicals ×40, Rocket fuel ×100', l1UnitsPerHour: 4.5, transportPerUnit: 10, soldAt: 'Exchange / B2B Only' },
  { name: 'Ion drive', buildingId: 'propulsion_factory', category: 'aerospace', recipe: 'High grade e-comps ×8, Batteries ×12, Carbon composite ×10', l1UnitsPerHour: 1.4, transportPerUnit: 5, soldAt: 'Exchange / B2B Only' },

  // ---- Quarry ----
  { name: 'Sand', buildingId: 'quarry', category: 'raw', recipe: 'Power ×2', l1UnitsPerHour: 360, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Clay', buildingId: 'quarry', category: 'raw', recipe: 'Power ×2', l1UnitsPerHour: 320, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },
  { name: 'Limestone', buildingId: 'quarry', category: 'raw', recipe: 'Power ×3', l1UnitsPerHour: 280, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Ranch ----
  { name: 'Eggs', buildingId: 'ranch', category: 'agriculture', recipe: 'Grain ×1, Water ×1', l1UnitsPerHour: 140, transportPerUnit: 0.5, soldAt: 'Grocery store' },
  { name: 'Milk', buildingId: 'ranch', category: 'agriculture', recipe: 'Fodder ×1, Water ×2', l1UnitsPerHour: 110, transportPerUnit: 0.5, soldAt: 'Restaurant' },
  { name: 'Leather', buildingId: 'ranch', category: 'agriculture', recipe: 'Fodder ×2, Water ×2', l1UnitsPerHour: 52, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Cows', buildingId: 'ranch', category: 'agriculture', recipe: 'Fodder ×4, Water ×4', l1UnitsPerHour: 18, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },
  { name: 'Pigs', buildingId: 'ranch', category: 'agriculture', recipe: 'Fodder ×3, Water ×3', l1UnitsPerHour: 26, transportPerUnit: 2, soldAt: 'Exchange / B2B Only' },

  // ---- Refinery ----
  { name: 'Petrol', buildingId: 'refinery', category: 'materials', recipe: 'Crude oil ×1, Ethanol ×0.2, Power ×5', l1UnitsPerHour: 85, transportPerUnit: 1, soldAt: 'Gas station' },
  { name: 'Diesel', buildingId: 'refinery', category: 'materials', recipe: 'Crude oil ×1, Ethanol ×0.1, Power ×5', l1UnitsPerHour: 90, transportPerUnit: 1, soldAt: 'Gas station' },
  { name: 'Plastic', buildingId: 'refinery', category: 'materials', recipe: 'Crude oil ×0.5, Power ×5', l1UnitsPerHour: 135, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Carbon fibers', buildingId: 'refinery', category: 'materials', recipe: 'Crude oil ×1, Power ×10', l1UnitsPerHour: 76, transportPerUnit: 0.5, soldAt: 'Exchange / B2B Only' },
  { name: 'Rocket fuel', buildingId: 'refinery', category: 'aerospace', recipe: 'Methane ×1, Power ×8', l1UnitsPerHour: 95, transportPerUnit: 1, soldAt: 'Exchange / B2B Only' },

  // ---- Shipping depot ----
  { name: 'Transport', buildingId: 'shipping_depot', category: 'materials', recipe: 'Power ×2, Diesel ×0.05', l1UnitsPerHour: 650, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 0.42 },

  // ---- Slaughterhouse ----
  { name: 'Steak', buildingId: 'slaughterhouse', category: 'food', recipe: 'Cows ×0.5, Power ×2', l1UnitsPerHour: 32, transportPerUnit: 1, soldAt: 'Grocery store' },
  { name: 'Sausages', buildingId: 'slaughterhouse', category: 'food', recipe: 'Pigs ×0.5, Power ×2', l1UnitsPerHour: 44, transportPerUnit: 1, soldAt: 'Grocery store' },

  // ---- Vertical integration facility ----
  { name: 'Sub-orbital rocket', buildingId: 'vertical_integration_facility', category: 'aerospace', recipe: 'Sub-orbital 2nd stage ×1, Solid fuel booster ×2, Flight computer ×1', l1UnitsPerHour: 0.85, transportPerUnit: 50, soldAt: 'Sales offices' },
  { name: 'BFR', buildingId: 'vertical_integration_facility', category: 'aerospace', recipe: 'Orbital booster ×1, Starship ×1', l1UnitsPerHour: 0.14, transportPerUnit: 200, soldAt: 'Sales offices' },

  // ---- Water reservoir ----
  { name: 'Water', buildingId: 'reservoir', category: 'raw', recipe: '', l1UnitsPerHour: 260, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 0.45 },

  // ---- Research units (all 9 Research buildings + legacy Agri-Research) ----
  { name: 'Agri-Research', buildingId: 'rd_lab', category: 'research', recipe: '', l1UnitsPerHour: 3.5, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 85 },
  { name: 'Automotive research', buildingId: 'automotive_rd', category: 'research', recipe: '', l1UnitsPerHour: 2.5, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 280 },
  { name: 'Breeding research', buildingId: 'breeding_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 3.0, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 210 },
  { name: 'Chemistry research', buildingId: 'chemistry_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 2.8, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 240 },
  { name: 'Materials research', buildingId: 'chemistry_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 2.8, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 235 },
  { name: 'Fashion research', buildingId: 'fashion_design', category: 'research', recipe: '', l1UnitsPerHour: 3.4, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 195 },
  { name: 'Recipes', buildingId: 'kitchen', category: 'research', recipe: '', l1UnitsPerHour: 3.2, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 220 },
  { name: 'Aerospace research', buildingId: 'launch_pad', category: 'research', recipe: 'Sub-orbital rocket ×0.02', l1UnitsPerHour: 2.2, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 420 },
  { name: 'Electronics research', buildingId: 'physics_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 2.4, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 310 },
  { name: 'Energy research', buildingId: 'physics_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 3.0, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 250 },
  { name: 'Mining research', buildingId: 'physics_laboratory', category: 'research', recipe: '', l1UnitsPerHour: 3.0, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 245 },
  { name: 'Plant research', buildingId: 'plant_research_center', category: 'research', recipe: '', l1UnitsPerHour: 3.6, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 185 },
  { name: 'Software', buildingId: 'software_rd', category: 'research', recipe: '', l1UnitsPerHour: 2.6, transportPerUnit: 0, soldAt: 'Exchange / B2B Only', basePrice: 340 },
];

function parseRecipeString(recipeStr?: string): RecipeInput[] {
  if (!recipeStr || !recipeStr.trim()) return [];
  const parts = recipeStr.split(',');
  const inputs: RecipeInput[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(.+?)\s*[×x]\s*([0-9.]+)$/i);
    if (!match) continue;
    const itemName = match[1].trim();
    const qty = parseFloat(match[2]);
    if (Number.isFinite(qty) && qty > 0) {
      inputs.push({ itemId: toItemId(itemName), qty });
    }
  }
  return inputs;
}

export function buildCatalogData(): {
  resources: Record<ResourceId, ResourceDef>;
  buildings: Record<string, BuildingDef>;
} {
  const buildingSpecMap = new Map<string, RawBuildingSpec>();
  for (const b of RAW_BUILDINGS) {
    buildingSpecMap.set(b.id, b);
  }

  // First pass: collect parsed inputs per item
  const parsedItems = RAW_ITEMS.map((item) => ({
    ...item,
    id: item.id ?? toItemId(item.name),
    inputs: parseRecipeString(item.recipe),
  }));

  // Compute realistic bottom-up base prices via topological relaxation
  const priceMap = new Map<string, number>();
  for (const it of parsedItems) {
    if (it.basePrice !== undefined) {
      priceMap.set(it.id, it.basePrice);
    } else {
      const bSpec = buildingSpecMap.get(it.buildingId);
      const wagePerUnit = (bSpec?.wagePerHr ?? 250) / Math.max(0.05, it.l1UnitsPerHour);
      priceMap.set(it.id, Math.max(0.25, Math.round(wagePerUnit * 1.25 * 100) / 100));
    }
  }

  // Relax 6 passes so deep supply chains (e.g. Ore -> Steel -> Engine -> Rocket -> BFR) price accurately
  for (let pass = 0; pass < 6; pass++) {
    for (const it of parsedItems) {
      if (it.basePrice !== undefined) continue;
      const bSpec = buildingSpecMap.get(it.buildingId);
      const wagePerUnit = (bSpec?.wagePerHr ?? 250) / Math.max(0.05, it.l1UnitsPerHour);
      let inputSum = 0;
      for (const inp of it.inputs) {
        inputSum += (priceMap.get(inp.itemId) ?? 5) * inp.qty;
      }
      const transportCost = it.transportPerUnit * 0.35;
      const computed = Math.max(0.25, (inputSum + wagePerUnit + transportCost) * 1.14);
      priceMap.set(it.id, Math.round(computed * 100) / 100);
    }
  }

  // Determine which items are retail-eligible from sales/seasonal buildings
  const retailItems = new Set<ResourceId>();
  for (const b of RAW_BUILDINGS) {
    if (b.sells) {
      for (const name of b.sells) {
        retailItems.add(toItemId(name));
      }
    }
  }

  // Build RESOURCES dictionary
  const resources: Record<ResourceId, ResourceDef> = {};
  for (const it of parsedItems) {
    const basePrice = priceMap.get(it.id) ?? 10;
    const isRetail =
      retailItems.has(it.id) ||
      Boolean(
        it.soldAt &&
          !it.soldAt.toLowerCase().includes('b2b only') &&
          !it.soldAt.toLowerCase().includes('non-retail')
      );
    const retailDemand = isRetail
      ? Math.max(0.4, Math.min(45, Math.round((75 / Math.sqrt(Math.max(1, basePrice))) * 10) / 10))
      : 0;
    resources[it.id] = {
      id: it.id,
      name: it.name,
      category: it.category,
      basePrice,
      volatility: it.category === 'research' ? 0.06 : it.category === 'raw' ? 0.08 : 0.11,
      retailEligible: isRetail,
      retailBaseDemandPerHr: retailDemand,
      transportPerUnit: it.transportPerUnit,
      soldAt: it.soldAt,
      color: CATEGORY_COLORS[it.category] ?? '#38bdf8',
    };
  }

  // Group recipes by building
  const recipesByBuilding = new Map<string, ProductionRecipe[]>();
  for (const it of parsedItems) {
    const bSpec = buildingSpecMap.get(it.buildingId);
    const wageHr = bSpec?.wagePerHr ?? 250;
    // Choose a clean playable batch duration (2–6h) scaled to item throughput
    const hoursPerBatch =
      it.l1UnitsPerHour < 1 ? 6 : it.l1UnitsPerHour < 10 ? 4 : it.l1UnitsPerHour < 60 ? 3 : 2;
    const outputQty =
      it.l1UnitsPerHour * hoursPerBatch >= 10
        ? Math.round(it.l1UnitsPerHour * hoursPerBatch)
        : Math.max(1, Math.round(it.l1UnitsPerHour * hoursPerBatch * 10) / 10);
    // Scale inputs proportionally to outputQty so 1 batch consumes outputQty * recipeInputs
    const batchInputs: RecipeInput[] = it.inputs.map((inp) => ({
      itemId: inp.itemId,
      qty: Math.max(1, Math.round(inp.qty * outputQty)),
    }));
    const recipe: ProductionRecipe = {
      id: `make_${it.id}`,
      outputId: it.id,
      outputQty,
      inputs: batchInputs,
      hoursPerBatch,
      wageCostPerBatch: Math.max(40, Math.round(wageHr * hoursPerBatch * 0.45)),
      l1UnitsPerHour: it.l1UnitsPerHour,
    };
    const arr = recipesByBuilding.get(it.buildingId) ?? [];
    arr.push(recipe);
    recipesByBuilding.set(it.buildingId, arr);
  }

  // Keep Bio-Greenhouse (plantation) functional with its classic seeds/sugarcane/cocoa recipes
  recipesByBuilding.set('plantation', [
    {
      id: 'grow_seeds',
      outputId: 'seeds',
      outputQty: 180,
      inputs: [{ itemId: 'water', qty: 60 }],
      hoursPerBatch: 2,
      wageCostPerBatch: 75,
    },
    {
      id: 'grow_sugar_cane',
      outputId: 'sugar_cane',
      outputQty: 140,
      inputs: [
        { itemId: 'water', qty: 90 },
        { itemId: 'seeds', qty: 20 },
      ],
      hoursPerBatch: 3,
      wageCostPerBatch: 110,
    },
    {
      id: 'grow_cocoa',
      outputId: 'cocoa',
      outputQty: 85,
      inputs: [
        { itemId: 'water', qty: 65 },
        { itemId: 'seeds', qty: 20 },
      ],
      hoursPerBatch: 3,
      wageCostPerBatch: 130,
    },
  ]);

  // Keep starter Water Reservoir recipe ID 'pump_water' for starter state compatibility
  const resRecipes = recipesByBuilding.get('reservoir');
  if (resRecipes && resRecipes[0]) {
    resRecipes[0].id = 'pump_water';
  }

  // Build BUILDINGS dictionary
  const buildings: Record<string, BuildingDef> = {};
  for (const b of RAW_BUILDINGS) {
    const cu = Math.max(2, b.constructionUnits);
    const buildCost = Math.round((8000 + cu * 2400) / 500) * 500;
    const upgradeBaseCost = Math.round((buildCost * 0.75) / 500) * 500;
    const dailyUpkeep = b.wagePerHr > 0 ? Math.round(b.wagePerHr * 1.15) : Math.round(cu * 18);
    const isRetail = b.category === 'Sales' || b.category === 'Seasonal';
    buildings[b.id] = {
      type: b.id,
      name: b.name,
      shortName: b.shortName ?? b.name.slice(0, 11),
      category: b.category,
      description: b.description,
      buildCost,
      upgradeBaseCost,
      dailyUpkeep,
      buildTimeHrs: b.buildTimeHrs,
      wagePerHr: b.wagePerHr,
      constructionUnits: b.constructionUnits,
      color: BUILDING_CATEGORY_COLORS[b.category] ?? '#10b981',
      recipes: recipesByBuilding.get(b.id) ?? [],
      isRetail,
      sellsItems: b.sells ? b.sells.map(toItemId) : undefined,
      hasTexture: Boolean(b.hasTexture),
      speedBonusPerLevel: b.speedBonusPerLevel,
      upkeepReductionPerLevel: b.upkeepReductionPerLevel,
      execBonusPerLevel: b.execBonusPerLevel,
      notes: b.notes,
    };
  }

  return { resources, buildings };
}
