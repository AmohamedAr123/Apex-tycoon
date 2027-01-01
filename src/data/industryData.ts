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
  Sugarcane: 'sugarcane',
  Cocoa: 'cocoa',
  Flour: 'flour',
  Sugar: 'sugar',
  Bread: 'bread',
  'Apple juice': 'apple_juice',
  'Coffee powder': 'coffee',
  Chocolate: 'chocolate',
  'Agri-Research': 'agri_research',
};

/** Legacy compatibility item IDs kept strictly for migrating older saves (hidden from new market/wiki). */
export const LEGACY_ITEM_IDS = new Set<string>(['apple_juice', 'agri_research']);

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

// Complete dataset imported from sim_companies_complete_guide_4f0e1fde.json:
// 54 buildings (+ 2 legacy textured facilities), 151 items (+ 2 legacy items), 345 exact recipe links.
export const RAW_BUILDINGS: RawBuildingSpec[] = [
  {
    "id": "reservoir",
    "name": "Water Reservoir",
    "shortName": "Reservoir",
    "category": "Production",
    "description": "Produces Water using Power with zero transport cost.",
    "buildTimeHrs": 2,
    "wagePerHr": 345,
    "constructionUnits": 6,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "farm",
    "name": "Farm",
    "shortName": "Farm",
    "category": "Production",
    "description": "Grows crops, fruits, seeds, wood, cotton, coffee, cocoa, vegetables, and pumpkins.",
    "buildTimeHrs": 1,
    "wagePerHr": 103.5,
    "constructionUnits": 2,
    "notes": "Seasonal: Pumpkin",
    "hasTexture": true
  },
  {
    "id": "mill",
    "name": "Mill",
    "shortName": "Mill",
    "category": "Production",
    "description": "Grinds grain and coffee beans into flour, fodder, and coffee powder.",
    "buildTimeHrs": 3,
    "wagePerHr": 379.5,
    "constructionUnits": 8,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "grocery",
    "name": "Grocery Store",
    "shortName": "Grocery",
    "category": "Sales",
    "description": "Retail store selling fresh produce, meat, eggs, drinks, and food items.",
    "buildTimeHrs": 1,
    "wagePerHr": 138,
    "constructionUnits": 3,
    "notes": "Retail; does not produce items",
    "sells": [
      "Apple cider",
      "Apple juice",
      "Apple pie",
      "Apples",
      "Bread",
      "Cheese",
      "Chocolate",
      "Coffee powder",
      "Eggs",
      "Frozen pizza",
      "Ginger beer",
      "Grapes",
      "Orange juice",
      "Oranges",
      "Ramadan sweets",
      "Sausages",
      "Steak"
    ],
    "hasTexture": true
  },
  {
    "id": "rd_lab",
    "name": "Agri-R&D Lab",
    "shortName": "R&D Lab",
    "category": "Research",
    "description": "Generates Agri-Research units to unlock Q1–Q5 quality tiers across your supply chain.",
    "buildTimeHrs": 4,
    "wagePerHr": 448.5,
    "constructionUnits": 24,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "aerospace_electronics",
    "name": "Aerospace Electronics",
    "shortName": "Aero Elec.",
    "category": "Production",
    "description": "Produces flight computers, cockpits, attitude controls, quadcopters, and satellites.",
    "buildTimeHrs": 6,
    "wagePerHr": 724.5,
    "constructionUnits": 41,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "aerospace_factory",
    "name": "Aerospace Factory",
    "shortName": "Aero Fact.",
    "category": "Production",
    "description": "Builds major airframe and rocket sections (fuselage, wing, tank, booster, starship).",
    "buildTimeHrs": 6,
    "wagePerHr": 586.5,
    "constructionUnits": 31,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "bakery",
    "name": "Bakery",
    "shortName": "Bakery",
    "category": "Production",
    "description": "Bakes bread, apple pie, and dough from flour, fruit, and dairy.",
    "buildTimeHrs": 5,
    "wagePerHr": 448.5,
    "constructionUnits": 11,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "beverage_factory",
    "name": "Beverage Factory",
    "shortName": "Beverage",
    "category": "Production",
    "description": "Produces juice, cider, ginger beer, and ethanol (biofuel).",
    "buildTimeHrs": 2,
    "wagePerHr": 241.5,
    "constructionUnits": 4,
    "notes": "Listed under Food & Energy",
    "hasTexture": true
  },
  {
    "id": "car_factory",
    "name": "Car Factory",
    "shortName": "Car Fact.",
    "category": "Production",
    "description": "Manufactures interiors, car bodies, cars, trucks, and bulldozers.",
    "buildTimeHrs": 6,
    "wagePerHr": 448.5,
    "constructionUnits": 27,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "catering",
    "name": "Catering",
    "shortName": "Catering",
    "category": "Production",
    "description": "Prepares ready-made dishes, sauces, cocktails, salads, and soups for restaurants.",
    "buildTimeHrs": 4,
    "wagePerHr": 655.5,
    "constructionUnits": 30,
    "notes": "Primary supplier for Restaurants",
    "hasTexture": true
  },
  {
    "id": "concrete_plant",
    "name": "Concrete Plant",
    "shortName": "Concrete",
    "category": "Production",
    "description": "Produces bricks, cement, and reinforced concrete for construction.",
    "buildTimeHrs": 5,
    "wagePerHr": 379.5,
    "constructionUnits": 17,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "construction_factory",
    "name": "Construction Factory",
    "shortName": "Const. Fact.",
    "category": "Production",
    "description": "Produces planks, steel beams, windows, and tools for construction and retail.",
    "buildTimeHrs": 6,
    "wagePerHr": 483,
    "constructionUnits": 21,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "electronics_factory",
    "name": "Electronics Factory",
    "shortName": "Elec. Fact.",
    "category": "Production",
    "description": "Produces chips, displays, batteries, consumer electronics, robots, and seasonal jack o'lanterns.",
    "buildTimeHrs": 5,
    "wagePerHr": 379.5,
    "constructionUnits": 24,
    "notes": "Includes seasonal Halloween item",
    "hasTexture": true
  },
  {
    "id": "factory",
    "name": "Factory",
    "shortName": "Factory",
    "category": "Production",
    "description": "Produces silicon, chemicals, aluminium, steel, glass, gold bars, carbon composite, and Xmas items.",
    "buildTimeHrs": 3,
    "wagePerHr": 414,
    "constructionUnits": 14,
    "notes": "Includes seasonal Xmas items",
    "hasTexture": true
  },
  {
    "id": "fashion_factory",
    "name": "Fashion Factory",
    "shortName": "Fashion",
    "category": "Production",
    "description": "Manufactures fabric, clothing, footwear, handbags, jewelry, and seasonal witch costumes.",
    "buildTimeHrs": 2,
    "wagePerHr": 138,
    "constructionUnits": 4,
    "notes": "Includes seasonal Halloween item",
    "hasTexture": true
  },
  {
    "id": "food_processing_plant",
    "name": "Food Processing Plant",
    "shortName": "Food Plant",
    "category": "Production",
    "description": "Produces processed foods, dairy, sugar, chocolate, oil, and seasonal sweets.",
    "buildTimeHrs": 6,
    "wagePerHr": 379.5,
    "constructionUnits": 25,
    "notes": "Includes seasonal Easter/Ramadan/Summer items",
    "hasTexture": true
  },
  {
    "id": "forest_nursery",
    "name": "Forest Nursery",
    "shortName": "Nursery",
    "category": "Production",
    "description": "Grows seasonal Christmas trees; longer growth duration increases quality.",
    "buildTimeHrs": 2,
    "wagePerHr": 79.35,
    "constructionUnits": 5,
    "notes": "Seasonal (X-mas); quality scales with growth time",
    "hasTexture": true
  },
  {
    "id": "general_contractor",
    "name": "General Contractor",
    "shortName": "Contractor",
    "category": "Production",
    "description": "Manufactures construction units used to build and upgrade all buildings.",
    "buildTimeHrs": 2,
    "wagePerHr": 345,
    "constructionUnits": 14,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "hangar",
    "name": "Hangar",
    "shortName": "Hangar",
    "category": "Production",
    "description": "Assembles jumbo jets, luxury jets, and single engine planes.",
    "buildTimeHrs": 3,
    "wagePerHr": 759,
    "constructionUnits": 29,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "mine",
    "name": "Mine",
    "shortName": "Mine",
    "category": "Production",
    "description": "Extracts raw minerals, bauxite, iron ore, and gold ore from the ground.",
    "buildTimeHrs": 4,
    "wagePerHr": 276,
    "constructionUnits": 7,
    "notes": "Abundance affects output speed",
    "hasTexture": true
  },
  {
    "id": "oil_rig",
    "name": "Oil Rig",
    "shortName": "Oil Rig",
    "category": "Production",
    "description": "Extracts crude oil and methane from underground wells.",
    "buildTimeHrs": 4,
    "wagePerHr": 517.5,
    "constructionUnits": 20,
    "notes": "Abundance affects output speed",
    "hasTexture": true
  },
  {
    "id": "power_plant",
    "name": "Power Plant",
    "shortName": "Power Plant",
    "category": "Production",
    "description": "Generates electricity (Power) with zero raw material inputs and no transport cost.",
    "buildTimeHrs": 3,
    "wagePerHr": 414,
    "constructionUnits": 15,
    "notes": "No inputs; 0 transport",
    "hasTexture": true
  },
  {
    "id": "propulsion_factory",
    "name": "Propulsion Factory",
    "shortName": "Propulsion",
    "category": "Production",
    "description": "Manufactures combustion/jet/rocket engines, electric motors, boosters, and ion drives.",
    "buildTimeHrs": 7,
    "wagePerHr": 621,
    "constructionUnits": 30,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "quarry",
    "name": "Quarry",
    "shortName": "Quarry",
    "category": "Production",
    "description": "Extracts sand, clay, and limestone from the ground.",
    "buildTimeHrs": 3,
    "wagePerHr": 276,
    "constructionUnits": 7,
    "notes": "Abundance affects output speed",
    "hasTexture": true
  },
  {
    "id": "ranch",
    "name": "Ranch",
    "shortName": "Ranch",
    "category": "Production",
    "description": "Raises livestock and produces eggs, milk, leather, cows, and pigs.",
    "buildTimeHrs": 2,
    "wagePerHr": 138,
    "constructionUnits": 3,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "refinery",
    "name": "Refinery",
    "shortName": "Refinery",
    "category": "Production",
    "description": "Refines crude oil and methane into fuels, plastic, carbon fibers, and rocket fuel.",
    "buildTimeHrs": 4,
    "wagePerHr": 483,
    "constructionUnits": 20,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "shipping_depot",
    "name": "Shipping Depot",
    "shortName": "Shipping",
    "category": "Production",
    "description": "Produces Transport units required to ship physical goods on the Exchange/contracts.",
    "buildTimeHrs": 3,
    "wagePerHr": 310.5,
    "constructionUnits": 15,
    "notes": "Uses Power & Diesel",
    "hasTexture": true
  },
  {
    "id": "slaughterhouse",
    "name": "Slaughterhouse",
    "shortName": "Slaughter.",
    "category": "Production",
    "description": "Processes livestock (cows, pigs) into meat products.",
    "buildTimeHrs": 4,
    "wagePerHr": 414,
    "constructionUnits": 6,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "vertical_integration_facility",
    "name": "Vertical Integration Facility",
    "shortName": "VIF",
    "category": "Production",
    "description": "Assembles complete sub-orbital rockets and BFRs from aerospace modules.",
    "buildTimeHrs": 3,
    "wagePerHr": 759,
    "constructionUnits": 33,
    "notes": "Standard production building",
    "hasTexture": true
  },
  {
    "id": "automotive_rd",
    "name": "Automotive R&D",
    "shortName": "Auto R&D",
    "category": "Research",
    "description": "Produces Automotive research units to improve automotive product quality.",
    "buildTimeHrs": 6,
    "wagePerHr": 552,
    "constructionUnits": 40,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "breeding_laboratory",
    "name": "Breeding Laboratory",
    "shortName": "Breeding Lab",
    "category": "Research",
    "description": "Produces Breeding research units to improve livestock and ranch product quality.",
    "buildTimeHrs": 5,
    "wagePerHr": 414,
    "constructionUnits": 28,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "chemistry_laboratory",
    "name": "Chemistry Laboratory",
    "shortName": "Chem Lab",
    "category": "Research",
    "description": "Produces Chemistry research and Materials research units.",
    "buildTimeHrs": 5,
    "wagePerHr": 414,
    "constructionUnits": 28,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "fashion_design",
    "name": "Fashion & Design",
    "shortName": "Fashion R&D",
    "category": "Research",
    "description": "Produces Fashion research units to improve fashion and apparel quality.",
    "buildTimeHrs": 2,
    "wagePerHr": 448.5,
    "constructionUnits": 21,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "kitchen",
    "name": "Kitchen",
    "shortName": "Kitchen R&D",
    "category": "Research",
    "description": "Produces Recipes research units to improve food and beverage quality.",
    "buildTimeHrs": 4,
    "wagePerHr": 517.5,
    "constructionUnits": 24,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "launch_pad",
    "name": "Launch Pad",
    "shortName": "Launch Pad",
    "category": "Research",
    "description": "Launches rockets to produce Aerospace research units.",
    "buildTimeHrs": 9,
    "wagePerHr": 517.5,
    "constructionUnits": 36,
    "notes": "Max level: 10; requires rocket launch",
    "hasTexture": true
  },
  {
    "id": "physics_laboratory",
    "name": "Physics Laboratory",
    "shortName": "Physics Lab",
    "category": "Research",
    "description": "Produces Energy, Mining, and Electronics research units.",
    "buildTimeHrs": 7,
    "wagePerHr": 586.5,
    "constructionUnits": 48,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "plant_research_center",
    "name": "Plant Research Center",
    "shortName": "Plant R&D",
    "category": "Research",
    "description": "Produces Plant research units to improve crop and farm product quality.",
    "buildTimeHrs": 5,
    "wagePerHr": 448.5,
    "constructionUnits": 30,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "software_rd",
    "name": "Software R&D",
    "shortName": "Software R&D",
    "category": "Research",
    "description": "Produces Software research units used in advanced electronics and computing.",
    "buildTimeHrs": 3,
    "wagePerHr": 586.5,
    "constructionUnits": 19,
    "notes": "0 transport",
    "hasTexture": true
  },
  {
    "id": "car_dealership",
    "name": "Car Dealership",
    "shortName": "Dealership",
    "category": "Sales",
    "description": "Retail dealership selling cars, e-cars, and trucks to end consumers.",
    "buildTimeHrs": 3,
    "wagePerHr": 379.5,
    "constructionUnits": 6,
    "notes": "Retail; does not produce items",
    "sells": [
      "Economy car",
      "Economy e-car",
      "Luxury car",
      "Luxury e-car",
      "Truck"
    ],
    "hasTexture": true
  },
  {
    "id": "electronics_store",
    "name": "Electronics Store",
    "shortName": "Elec. Store",
    "category": "Sales",
    "description": "Retail store selling phones, tablets, laptops, monitors, TVs, and quadcopters.",
    "buildTimeHrs": 1,
    "wagePerHr": 172.5,
    "constructionUnits": 5,
    "notes": "Retail; does not produce items",
    "sells": [
      "Laptops",
      "Monitors",
      "Quadcopter",
      "Smart phones",
      "Tablets",
      "Televisions"
    ],
    "hasTexture": true
  },
  {
    "id": "fashion_store",
    "name": "Fashion Store",
    "shortName": "Fashion St.",
    "category": "Sales",
    "description": "Retail store selling apparel, footwear, handbags, watches, and necklaces.",
    "buildTimeHrs": 3,
    "wagePerHr": 310.5,
    "constructionUnits": 5,
    "notes": "Retail; does not produce items",
    "sells": [
      "Dress",
      "Gloves",
      "Handbags",
      "Luxury watch",
      "Necklace",
      "Sneakers",
      "Stiletto Heel",
      "Underwear"
    ],
    "hasTexture": true
  },
  {
    "id": "gas_station",
    "name": "Gas Station",
    "shortName": "Gas Station",
    "category": "Sales",
    "description": "Retail station selling petrol and diesel fuel to end consumers.",
    "buildTimeHrs": 2,
    "wagePerHr": 345,
    "constructionUnits": 7,
    "notes": "Retail; does not produce items",
    "sells": [
      "Diesel",
      "Petrol"
    ],
    "hasTexture": true
  },
  {
    "id": "hardware_store",
    "name": "Hardware Store",
    "shortName": "Hardware",
    "category": "Sales",
    "description": "Retail store selling construction materials and tools to end consumers.",
    "buildTimeHrs": 4,
    "wagePerHr": 172.5,
    "constructionUnits": 4,
    "notes": "Retail; does not produce items",
    "sells": [
      "Bricks",
      "Cement",
      "Planks",
      "Tools",
      "Windows"
    ],
    "hasTexture": true
  },
  {
    "id": "restaurant",
    "name": "Restaurant",
    "shortName": "Restaurant",
    "category": "Sales",
    "description": "Serves prepared dishes and beverages directly to diners; rating drives revenue.",
    "buildTimeHrs": 3,
    "wagePerHr": 690,
    "constructionUnits": 26,
    "notes": "Retail food service; consumes food based on occupancy",
    "sells": [
      "Apple cider",
      "Apple pie",
      "Bread",
      "Butter",
      "Cheese",
      "Cocktails",
      "Coffee powder",
      "Ginger beer",
      "Hamburger",
      "Lasagna",
      "Meat balls",
      "Milk",
      "Orange juice",
      "Pumpkin soup",
      "Salad",
      "Samosa"
    ],
    "hasTexture": true
  },
  {
    "id": "sales_offices",
    "name": "Sales Offices",
    "shortName": "Sales Off.",
    "category": "Sales",
    "description": "Accepts and fulfills large B2B government/end-user orders for aerospace products.",
    "buildTimeHrs": 2,
    "wagePerHr": 586.5,
    "constructionUnits": 18,
    "notes": "Order-based sales; does not produce items",
    "sells": [
      "BFR",
      "Jumbo jet",
      "Luxury jet",
      "Satellite",
      "Single engine plane",
      "Sub-orbital rocket"
    ],
    "hasTexture": true
  },
  {
    "id": "halloween_market",
    "name": "Halloween Market",
    "shortName": "Halloween",
    "category": "Seasonal",
    "description": "Seasonal retail stall selling Halloween items (Pumpkin, Jack o'lantern, Witch costume).",
    "buildTimeHrs": 2,
    "wagePerHr": 207,
    "constructionUnits": 4,
    "notes": "Seasonal retail",
    "sells": [
      "Jack o'lantern",
      "Pumpkin",
      "Witch costume"
    ],
    "hasTexture": true
  },
  {
    "id": "pool_market",
    "name": "Pool Market",
    "shortName": "Pool Mkt",
    "category": "Seasonal",
    "description": "Seasonal summer retail stall selling ice cream (Chocolate & Apple ice cream).",
    "buildTimeHrs": 2,
    "wagePerHr": 241.5,
    "constructionUnits": 3,
    "notes": "Seasonal retail (formerly Beach market)",
    "sells": [
      "Apple icecream",
      "Chocolate icecream"
    ],
    "hasTexture": true
  },
  {
    "id": "spring_market",
    "name": "Spring Market",
    "shortName": "Spring Mkt",
    "category": "Seasonal",
    "description": "Seasonal spring retail stall selling Easter items (Easter Bunny, Cream egg).",
    "buildTimeHrs": 1,
    "wagePerHr": 241.5,
    "constructionUnits": 2,
    "notes": "Seasonal retail",
    "sells": [
      "Cream egg",
      "Easter Bunny"
    ],
    "hasTexture": true
  },
  {
    "id": "xmas_market",
    "name": "Xmas Market",
    "shortName": "Xmas Mkt",
    "category": "Seasonal",
    "description": "Seasonal retail stall selling Christmas items (Xmas crackers, Xmas ornament, Tree).",
    "buildTimeHrs": 2,
    "wagePerHr": 241.5,
    "constructionUnits": 5,
    "notes": "Seasonal retail",
    "sells": [
      "Tree",
      "Xmas crackers",
      "Xmas ornament"
    ],
    "hasTexture": true
  },
  {
    "id": "lake",
    "name": "Lake",
    "shortName": "Lake",
    "category": "Recreation",
    "description": "Provides company-wide production/sales speed bonus when upkeep is paid.",
    "buildTimeHrs": 12,
    "wagePerHr": 0,
    "constructionUnits": 40,
    "notes": "No production; adds recreation bonus",
    "hasTexture": true,
    "speedBonusPerLevel": 0.03
  },
  {
    "id": "park",
    "name": "Park",
    "shortName": "Park",
    "category": "Recreation",
    "description": "Provides company-wide production/sales speed bonus when upkeep is paid.",
    "buildTimeHrs": 12,
    "wagePerHr": 0,
    "constructionUnits": 40,
    "notes": "No production; adds recreation bonus",
    "hasTexture": true,
    "speedBonusPerLevel": 0.03
  },
  {
    "id": "temple",
    "name": "Temple",
    "shortName": "Temple",
    "category": "Recreation",
    "description": "Provides company-wide production/sales speed bonus when upkeep is paid.",
    "buildTimeHrs": 12,
    "wagePerHr": 0,
    "constructionUnits": 40,
    "notes": "No production; adds recreation bonus",
    "hasTexture": true,
    "speedBonusPerLevel": 0.03
  },
  {
    "id": "academy",
    "name": "Academy",
    "shortName": "Academy",
    "category": "Other",
    "description": "Trains executives faster and unlocks apprentice slots every 5 levels (up to L20).",
    "buildTimeHrs": 8,
    "wagePerHr": 0,
    "constructionUnits": 19,
    "notes": "No production; executive training",
    "hasTexture": true,
    "execBonusPerLevel": 0.02
  },
  {
    "id": "bank",
    "name": "Bank",
    "shortName": "Bank",
    "category": "Other",
    "description": "Reduces accounting overhead by boosting accountant effectiveness.",
    "buildTimeHrs": 8,
    "wagePerHr": 0,
    "constructionUnits": 40,
    "notes": "Max level: 50; limit 1 Bank per company",
    "hasTexture": true,
    "upkeepReductionPerLevel": 0.04
  }
];

export const RAW_ITEMS: RawItemSpec[] = [
  {
    "name": "Attitude control",
    "buildingId": "aerospace_electronics",
    "category": "aerospace",
    "recipe": "Steel ×3, Batteries ×5, Electric motor ×3",
    "l1UnitsPerHour": 2.7158,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 1499.46
  },
  {
    "name": "Cockpit",
    "buildingId": "aerospace_electronics",
    "category": "aerospace",
    "recipe": "High grade e-comps ×4, Displays ×8, Basic interior ×1",
    "l1UnitsPerHour": 2.2632,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 3297.24
  },
  {
    "name": "Flight computer",
    "buildingId": "aerospace_electronics",
    "category": "aerospace",
    "recipe": "High grade e-comps ×4, On-board computer ×2",
    "l1UnitsPerHour": 2.2632,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2794.26
  },
  {
    "name": "Quadcopter",
    "buildingId": "aerospace_electronics",
    "category": "electronics",
    "recipe": "On-board computer ×1, Batteries ×1, Electronic components ×3, Plastic ×2",
    "l1UnitsPerHour": 12.4474,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 790.97
  },
  {
    "name": "Satellite",
    "buildingId": "aerospace_electronics",
    "category": "aerospace",
    "recipe": "Flight computer ×4, Ion drive ×1, High grade e-comps ×8, Attitude control ×2",
    "l1UnitsPerHour": 0.1132,
    "transportPerUnit": 10,
    "soldAt": "Sales offices",
    "basePrice": 34382.28
  },
  {
    "name": "Fuselage",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Carbon composite ×40",
    "l1UnitsPerHour": 3.3038,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 4321.25
  },
  {
    "name": "Heat shield",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Steel ×20, Silicon ×30",
    "l1UnitsPerHour": 12.0139,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 514.29
  },
  {
    "name": "Orbital booster",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Fuselage ×40, Propellant tank ×16, Rocket engine ×34",
    "l1UnitsPerHour": 1.5017,
    "transportPerUnit": 100,
    "soldAt": "Non-retail",
    "basePrice": 587817.66
  },
  {
    "name": "Propellant tank",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Aluminium ×50, Rocket fuel ×250",
    "l1UnitsPerHour": 4.5052,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 9095.02
  },
  {
    "name": "Starship",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Cockpit ×2, Heat shield ×10, Attitude control ×4, Propellant tank ×6, Rocket engine ×7",
    "l1UnitsPerHour": 0.3003,
    "transportPerUnit": 100,
    "soldAt": "Non-retail",
    "basePrice": 130721.08
  },
  {
    "name": "Sub-orbital 2nd stage",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Fuselage ×8, Propellant tank ×2, Flight computer ×2, Ion drive ×4, Attitude control ×2",
    "l1UnitsPerHour": 3.0035,
    "transportPerUnit": 20,
    "soldAt": "Non-retail",
    "basePrice": 101863.05
  },
  {
    "name": "Wing",
    "buildingId": "aerospace_factory",
    "category": "aerospace",
    "recipe": "Carbon composite ×30, Aluminium ×5",
    "l1UnitsPerHour": 8.1094,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 3283.91
  },
  {
    "name": "Apple pie",
    "buildingId": "bakery",
    "category": "food",
    "recipe": "Dough ×1, Apples ×2, Sugar ×2",
    "l1UnitsPerHour": 5.979,
    "transportPerUnit": 2,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 105
  },
  {
    "name": "Bread",
    "buildingId": "bakery",
    "category": "food",
    "recipe": "Dough ×1",
    "l1UnitsPerHour": 11.958,
    "transportPerUnit": 1,
    "soldAt": "Restaurant",
    "basePrice": 224
  },
  {
    "name": "Dough",
    "buildingId": "bakery",
    "category": "food",
    "recipe": "Flour ×2, Eggs ×1, Butter ×0.5",
    "l1UnitsPerHour": 11.958,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 137
  },
  {
    "name": "Apple cider",
    "buildingId": "beverage_factory",
    "category": "food",
    "recipe": "Apples ×8",
    "l1UnitsPerHour": 36.5642,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 24.84
  },
  {
    "name": "Ethanol",
    "buildingId": "beverage_factory",
    "category": "materials",
    "recipe": "Power ×20, Sugarcane ×10",
    "l1UnitsPerHour": 60.9403,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 23.33
  },
  {
    "name": "Ginger beer",
    "buildingId": "beverage_factory",
    "category": "food",
    "recipe": "Water ×1, Vegetables ×3, Sugar ×2",
    "l1UnitsPerHour": 73.1284,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 19.51
  },
  {
    "name": "Orange juice",
    "buildingId": "beverage_factory",
    "category": "food",
    "recipe": "Oranges ×5, Sugar ×1",
    "l1UnitsPerHour": 91.4105,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 19.5
  },
  {
    "name": "Basic interior",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Displays ×2, Plastic ×2, Fabric ×5",
    "l1UnitsPerHour": 31.888,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 332.47
  },
  {
    "name": "Bulldozer",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Steel ×4, Car body ×1, Combustion engine ×2",
    "l1UnitsPerHour": 5.5804,
    "transportPerUnit": 5,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2301.07
  },
  {
    "name": "Car body",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Aluminium ×30, Glass ×5, Steel ×5",
    "l1UnitsPerHour": 23.916,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 829.35
  },
  {
    "name": "Economy car",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Combustion engine ×1, Basic interior ×1, Car body ×1, On-board computer ×1",
    "l1UnitsPerHour": 13.951,
    "transportPerUnit": 5,
    "soldAt": "Car dealership",
    "basePrice": 2396.65
  },
  {
    "name": "Economy e-car",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Electric motor ×2, Basic interior ×1, Car body ×1, Batteries ×15, On-board computer ×1",
    "l1UnitsPerHour": 19.93,
    "transportPerUnit": 5,
    "soldAt": "Car dealership",
    "basePrice": 3620.05
  },
  {
    "name": "Luxury car",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Combustion engine ×2, Luxury car interior ×1, Car body ×1, On-board computer ×2",
    "l1UnitsPerHour": 1.993,
    "transportPerUnit": 5,
    "soldAt": "Car dealership",
    "basePrice": 4406.94
  },
  {
    "name": "Luxury car interior",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Displays ×6, Aluminium ×2, Leather ×5",
    "l1UnitsPerHour": 19.93,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 990.43
  },
  {
    "name": "Luxury e-car",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Electric motor ×4, Luxury car interior ×1, Car body ×1, Batteries ×30, On-board computer ×2",
    "l1UnitsPerHour": 3.986,
    "transportPerUnit": 5,
    "soldAt": "Car dealership",
    "basePrice": 6749.31
  },
  {
    "name": "Truck",
    "buildingId": "car_factory",
    "category": "automotive",
    "recipe": "Combustion engine ×6, Basic interior ×1, Car body ×1, Steel ×10, On-board computer ×1",
    "l1UnitsPerHour": 4.7832,
    "transportPerUnit": 5,
    "soldAt": "Car dealership",
    "basePrice": 5665.95
  },
  {
    "name": "Cocktails",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Orange juice ×1, Apple cider ×1, Ginger beer ×2, Coffee powder ×8",
    "l1UnitsPerHour": 0.5214,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 1663.53
  },
  {
    "name": "Hamburger",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Steak ×4, Vegetables ×3, Butter ×1, Bread ×0.5, Vegetable oil ×0.5",
    "l1UnitsPerHour": 0.5214,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 1635.63
  },
  {
    "name": "Lasagna",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Steak ×1, Cheese ×0.5, Pasta ×1, Sauce ×1",
    "l1UnitsPerHour": 1.5643,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 1626.85
  },
  {
    "name": "Meat balls",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Sausages ×2, Bread ×1, Sauce ×1, Vegetable oil ×0.5",
    "l1UnitsPerHour": 1.0429,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 1817.33
  },
  {
    "name": "Pumpkin soup",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Butter ×2, Pumpkin ×10, Bread ×0.5",
    "l1UnitsPerHour": 2.0857,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 445.51
  },
  {
    "name": "Salad",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Vegetables ×5, Vegetable oil ×0.5, Cheese ×2",
    "l1UnitsPerHour": 2.0857,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 414.81
  },
  {
    "name": "Samosa",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Vegetables ×5, Vegetable oil ×1, Flour ×4",
    "l1UnitsPerHour": 1.825,
    "transportPerUnit": 2,
    "soldAt": "Restaurant",
    "basePrice": 464.29
  },
  {
    "name": "Sauce",
    "buildingId": "catering",
    "category": "food",
    "recipe": "Vegetables ×2, Butter ×0.5, Water ×0.5",
    "l1UnitsPerHour": 0.7822,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 950.61
  },
  {
    "name": "Bricks",
    "buildingId": "concrete_plant",
    "category": "construction",
    "recipe": "Clay ×0.5",
    "l1UnitsPerHour": 367.3526,
    "transportPerUnit": 1,
    "soldAt": "Hardware store",
    "basePrice": 2.16
  },
  {
    "name": "Cement",
    "buildingId": "concrete_plant",
    "category": "construction",
    "recipe": "Limestone ×3",
    "l1UnitsPerHour": 298.474,
    "transportPerUnit": 1,
    "soldAt": "Hardware store",
    "basePrice": 6.8
  },
  {
    "name": "Reinforced concrete",
    "buildingId": "concrete_plant",
    "category": "construction",
    "recipe": "Cement ×15, Sand ×20, Water ×20, Steel ×5",
    "l1UnitsPerHour": 188.2682,
    "transportPerUnit": 10,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 166.66
  },
  {
    "name": "Beams",
    "buildingId": "construction_factory",
    "category": "construction",
    "recipe": "Steel ×1, Power ×4",
    "l1UnitsPerHour": 129.9803,
    "transportPerUnit": 5,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 18.5
  },
  {
    "name": "Planks",
    "buildingId": "construction_factory",
    "category": "construction",
    "recipe": "Wood ×0.5",
    "l1UnitsPerHour": 115.1254,
    "transportPerUnit": 1,
    "soldAt": "Hardware store",
    "basePrice": 9.08
  },
  {
    "name": "Tools",
    "buildingId": "construction_factory",
    "category": "construction",
    "recipe": "Steel ×0.5, Planks ×0.5, Electronic components ×1, Batteries ×1",
    "l1UnitsPerHour": 25.9961,
    "transportPerUnit": 1,
    "soldAt": "Hardware store",
    "basePrice": 173
  },
  {
    "name": "Windows",
    "buildingId": "construction_factory",
    "category": "construction",
    "recipe": "Aluminium ×2, Glass ×1",
    "l1UnitsPerHour": 16.7118,
    "transportPerUnit": 1,
    "soldAt": "Hardware store",
    "basePrice": 127
  },
  {
    "name": "Batteries",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Chemicals ×4",
    "l1UnitsPerHour": 25.2555,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 82.2
  },
  {
    "name": "Displays",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Silicon ×5, Chemicals ×4",
    "l1UnitsPerHour": 32.1434,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 113.32
  },
  {
    "name": "Electronic components",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Silicon ×3, Chemicals ×1",
    "l1UnitsPerHour": 41.3272,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 47.77
  },
  {
    "name": "High grade e-comps",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Silicon ×4, Chemicals ×3, Golden bars ×0.0625",
    "l1UnitsPerHour": 1.8368,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 950
  },
  {
    "name": "Jack o'lantern",
    "buildingId": "electronics_factory",
    "category": "seasonal",
    "recipe": "Pumpkin ×1, Electronic components ×0.5",
    "l1UnitsPerHour": 284.6983,
    "transportPerUnit": 1,
    "soldAt": "Halloween market",
    "basePrice": 34.83
  },
  {
    "name": "Laptops",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Processors ×4, Electronic components ×3, Batteries ×2, Displays ×2, Plastic ×3",
    "l1UnitsPerHour": 9.1838,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 1096.99
  },
  {
    "name": "Monitors",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Electronic components ×2, Displays ×3, Plastic ×3",
    "l1UnitsPerHour": 18.3676,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 556.75
  },
  {
    "name": "On-board computer",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Processors ×2, Electronic components ×3",
    "l1UnitsPerHour": 13.7757,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 394.97
  },
  {
    "name": "Processors",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Silicon ×4, Chemicals ×1",
    "l1UnitsPerHour": 9.1838,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 90.71
  },
  {
    "name": "Robots",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Electric motor ×1, Processors ×2, Plastic ×10",
    "l1UnitsPerHour": 2.296,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 773.32
  },
  {
    "name": "Smart phones",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Processors ×2, Electronic components ×1, Batteries ×1, Displays ×1, Aluminium ×2",
    "l1UnitsPerHour": 11.4798,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 557.88
  },
  {
    "name": "Tablets",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Processors ×2, Electronic components ×1, Batteries ×1, Displays ×2, Aluminium ×3",
    "l1UnitsPerHour": 11.4798,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 706.98
  },
  {
    "name": "Televisions",
    "buildingId": "electronics_factory",
    "category": "electronics",
    "recipe": "Processors ×1, Electronic components ×4, Displays ×4, Plastic ×5",
    "l1UnitsPerHour": 16.0717,
    "transportPerUnit": 2,
    "soldAt": "Electronics store",
    "basePrice": 925.59
  },
  {
    "name": "Aluminium",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×15, Bauxite ×1",
    "l1UnitsPerHour": 119.7908,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 19.8
  },
  {
    "name": "Carbon composite",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Carbon fibers ×8",
    "l1UnitsPerHour": 68.4519,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 92
  },
  {
    "name": "Chemicals",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×0.2, Minerals ×1",
    "l1UnitsPerHour": 213.9121,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 14.5
  },
  {
    "name": "Glass",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×2, Silicon ×1",
    "l1UnitsPerHour": 128.3472,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 14.2
  },
  {
    "name": "Golden bars",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×40, Gold ore ×200",
    "l1UnitsPerHour": 29.9477,
    "transportPerUnit": 1000,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 6880
  },
  {
    "name": "Silicon",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×3, Sand ×2",
    "l1UnitsPerHour": 154.0167,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 6.2
  },
  {
    "name": "Steel",
    "buildingId": "factory",
    "category": "materials",
    "recipe": "Power ×5, Iron ore ×1, Chemicals ×0.1",
    "l1UnitsPerHour": 192.5209,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 11.2
  },
  {
    "name": "Xmas crackers",
    "buildingId": "factory",
    "category": "seasonal",
    "recipe": "Chemicals ×0.5, Plastic ×0.1",
    "l1UnitsPerHour": 222.4685,
    "transportPerUnit": 0.5,
    "soldAt": "Xmas market",
    "basePrice": 11.91
  },
  {
    "name": "Xmas ornament",
    "buildingId": "factory",
    "category": "seasonal",
    "recipe": "Glass ×0.5, Minerals ×0.25, Aluminium ×0.125",
    "l1UnitsPerHour": 179.6861,
    "transportPerUnit": 0.5,
    "soldAt": "Xmas market",
    "basePrice": 16.54
  },
  {
    "name": "Apples",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×3, Seeds ×1",
    "l1UnitsPerHour": 202.1884,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 1.9
  },
  {
    "name": "Cocoa",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×1, Seeds ×1",
    "l1UnitsPerHour": 169.8383,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 4.9
  },
  {
    "name": "Coffee beans",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×0.5, Seeds ×1",
    "l1UnitsPerHour": 412.4644,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2.75
  },
  {
    "name": "Cotton",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×1, Seeds ×1",
    "l1UnitsPerHour": 258.8012,
    "transportPerUnit": 0.5,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2.05
  },
  {
    "name": "Grain",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×0.5, Seeds ×1",
    "l1UnitsPerHour": 808.7538,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.74
  },
  {
    "name": "Grapes",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×4, Seeds ×1",
    "l1UnitsPerHour": 161.7508,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 2.35
  },
  {
    "name": "Oranges",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×3, Seeds ×1",
    "l1UnitsPerHour": 186.0134,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 2.1
  },
  {
    "name": "Pumpkin",
    "buildingId": "farm",
    "category": "seasonal",
    "recipe": "Water ×8, Seeds ×2",
    "l1UnitsPerHour": 137.4881,
    "transportPerUnit": 1,
    "soldAt": "Halloween market; Seasonal: AutumnHarvest",
    "basePrice": 5.51
  },
  {
    "name": "Seeds",
    "buildingId": "farm",
    "category": "raw",
    "recipe": "Water ×0.1",
    "l1UnitsPerHour": 889.6291,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.3
  },
  {
    "name": "Sugarcane",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×3, Seeds ×1",
    "l1UnitsPerHour": 647.003,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 1.15
  },
  {
    "name": "Vegetables",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×2, Seeds ×5",
    "l1UnitsPerHour": 283.0638,
    "transportPerUnit": 0.2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 1.85
  },
  {
    "name": "Wood",
    "buildingId": "farm",
    "category": "agriculture",
    "recipe": "Water ×4, Seeds ×1",
    "l1UnitsPerHour": 76.8316,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2.1
  },
  {
    "name": "Dress",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Fabric ×3, Plastic ×0.5",
    "l1UnitsPerHour": 150.7018,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 28.16
  },
  {
    "name": "Fabric",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Cotton ×2, Power ×1",
    "l1UnitsPerHour": 241.1229,
    "transportPerUnit": 0.5,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 5.72
  },
  {
    "name": "Gloves",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Fabric ×0.5, Leather ×0.5",
    "l1UnitsPerHour": 143.1667,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 20.55
  },
  {
    "name": "Handbags",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Leather ×1.5",
    "l1UnitsPerHour": 67.8158,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 50.25
  },
  {
    "name": "Luxury watch",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Golden bars ×0.1, Electronic components ×2, Glass ×0.5",
    "l1UnitsPerHour": 18.8377,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 184.06
  },
  {
    "name": "Necklace",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Golden bars ×0.25",
    "l1UnitsPerHour": 41.443,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 155.34
  },
  {
    "name": "Sneakers",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Plastic ×1",
    "l1UnitsPerHour": 173.3071,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 16.31
  },
  {
    "name": "Stiletto Heel",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Leather ×1, Plastic ×0.2",
    "l1UnitsPerHour": 97.9562,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 36.7
  },
  {
    "name": "Underwear",
    "buildingId": "fashion_factory",
    "category": "fashion",
    "recipe": "Fabric ×1",
    "l1UnitsPerHour": 165.772,
    "transportPerUnit": 1,
    "soldAt": "Fashion store",
    "basePrice": 7.75
  },
  {
    "name": "Witch costume",
    "buildingId": "fashion_factory",
    "category": "seasonal",
    "recipe": "Fabric ×4, Plastic ×1",
    "l1UnitsPerHour": 120.5614,
    "transportPerUnit": 1,
    "soldAt": "Halloween market",
    "basePrice": 42.33
  },
  {
    "name": "Apple icecream",
    "buildingId": "food_processing_plant",
    "category": "seasonal",
    "recipe": "Milk ×2, Sugar ×0.5, Apples ×4",
    "l1UnitsPerHour": 32.1434,
    "transportPerUnit": 1,
    "soldAt": "Pool market",
    "basePrice": 28.7
  },
  {
    "name": "Butter",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Milk ×0.5",
    "l1UnitsPerHour": 13.7757,
    "transportPerUnit": 1,
    "soldAt": "Restaurant",
    "basePrice": 64
  },
  {
    "name": "Cheese",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Milk ×1",
    "l1UnitsPerHour": 5.5103,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 130
  },
  {
    "name": "Chocolate",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Cocoa ×10, Milk ×0.5, Sugar ×1",
    "l1UnitsPerHour": 3.2143,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 296
  },
  {
    "name": "Chocolate icecream",
    "buildingId": "food_processing_plant",
    "category": "seasonal",
    "recipe": "Milk ×2, Sugar ×0.5, Chocolate ×0.0625",
    "l1UnitsPerHour": 32.1434,
    "transportPerUnit": 1,
    "soldAt": "Pool market",
    "basePrice": 21.9
  },
  {
    "name": "Cream egg",
    "buildingId": "food_processing_plant",
    "category": "seasonal",
    "recipe": "Chocolate ×0.1, Butter ×0.5, Sugar ×0.75",
    "l1UnitsPerHour": 11.4798,
    "transportPerUnit": 1,
    "soldAt": "Spring market",
    "basePrice": 50.29
  },
  {
    "name": "Easter Bunny",
    "buildingId": "food_processing_plant",
    "category": "seasonal",
    "recipe": "Cocoa ×8, Milk ×0.25, Sugar ×0.25, Aluminium ×0.0625",
    "l1UnitsPerHour": 3.6735,
    "transportPerUnit": 1,
    "soldAt": "Spring market",
    "basePrice": 163.05
  },
  {
    "name": "Frozen pizza",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Dough ×2, Vegetables ×2, Cheese ×1, Sausages ×1",
    "l1UnitsPerHour": 9.1838,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 92.81
  },
  {
    "name": "Pasta",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Flour ×2, Eggs ×2",
    "l1UnitsPerHour": 18.3676,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 33.52
  },
  {
    "name": "Ramadan sweets",
    "buildingId": "food_processing_plant",
    "category": "seasonal",
    "recipe": "Flour ×2, Butter ×1, Sugar ×0.25, Milk ×0.5",
    "l1UnitsPerHour": 5.0511,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 107.35
  },
  {
    "name": "Sugar",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Sugarcane ×1, Power ×0.5",
    "l1UnitsPerHour": 41.3272,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 3.9
  },
  {
    "name": "Vegetable oil",
    "buildingId": "food_processing_plant",
    "category": "food",
    "recipe": "Vegetables ×10, Power ×1",
    "l1UnitsPerHour": 36.7353,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 32.98
  },
  {
    "name": "Tree",
    "buildingId": "forest_nursery",
    "category": "seasonal",
    "recipe": "Water ×12",
    "l1UnitsPerHour": 10,
    "transportPerUnit": 1,
    "soldAt": "Xmas market",
    "basePrice": 14.68
  },
  {
    "name": "Construction units",
    "buildingId": "general_contractor",
    "category": "construction",
    "recipe": "Bulldozer ×0.125, Diesel ×5, Windows ×4, Beams ×8, Tools ×4",
    "l1UnitsPerHour": 0.9857,
    "transportPerUnit": 0,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2593.32
  },
  {
    "name": "Jumbo jet",
    "buildingId": "hangar",
    "category": "aerospace",
    "recipe": "Fuselage ×40, Wing ×10, Cockpit ×2, Basic interior ×140, Jet engine ×4",
    "l1UnitsPerHour": 0.0633,
    "transportPerUnit": 2000,
    "soldAt": "Sales offices",
    "basePrice": 315303.9
  },
  {
    "name": "Luxury jet",
    "buildingId": "hangar",
    "category": "aerospace",
    "recipe": "Fuselage ×14, Wing ×2, Cockpit ×1, Golden bars ×2, Jet engine ×2",
    "l1UnitsPerHour": 0.1687,
    "transportPerUnit": 1000,
    "soldAt": "Sales offices",
    "basePrice": 91047.48
  },
  {
    "name": "Single engine plane",
    "buildingId": "hangar",
    "category": "aerospace",
    "recipe": "Fuselage ×8, Wing ×2, Cockpit ×1, Combustion engine ×1",
    "l1UnitsPerHour": 1.476,
    "transportPerUnit": 100,
    "soldAt": "Sales offices",
    "basePrice": 50999.61
  },
  {
    "name": "Coffee powder",
    "buildingId": "mill",
    "category": "food",
    "recipe": "Coffee beans ×10",
    "l1UnitsPerHour": 22.9595,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 18
  },
  {
    "name": "Flour",
    "buildingId": "mill",
    "category": "food",
    "recipe": "Grain ×15",
    "l1UnitsPerHour": 87.2462,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 3.1
  },
  {
    "name": "Fodder",
    "buildingId": "mill",
    "category": "agriculture",
    "recipe": "Vegetables ×0.5, Grain ×10",
    "l1UnitsPerHour": 284.6983,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 11.23
  },
  {
    "name": "Bauxite",
    "buildingId": "mine",
    "category": "raw",
    "recipe": "Power ×14, Water ×0.5",
    "l1UnitsPerHour": 96.5219,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 9.2
  },
  {
    "name": "Gold ore",
    "buildingId": "mine",
    "category": "raw",
    "recipe": "Power ×80, Water ×2",
    "l1UnitsPerHour": 56.7776,
    "transportPerUnit": 10,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 32.88
  },
  {
    "name": "Iron ore",
    "buildingId": "mine",
    "category": "raw",
    "recipe": "Power ×7, Water ×0.5",
    "l1UnitsPerHour": 181.6882,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 4.15
  },
  {
    "name": "Minerals",
    "buildingId": "mine",
    "category": "raw",
    "recipe": "Power ×20, Water ×1",
    "l1UnitsPerHour": 119.2329,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 10.8
  },
  {
    "name": "Crude oil",
    "buildingId": "oil_rig",
    "category": "raw",
    "recipe": "Power ×25",
    "l1UnitsPerHour": 41.5205,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 29.5
  },
  {
    "name": "Methane",
    "buildingId": "oil_rig",
    "category": "raw",
    "recipe": "Power ×20",
    "l1UnitsPerHour": 55.3607,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 24
  },
  {
    "name": "Power",
    "buildingId": "power_plant",
    "category": "raw",
    "recipe": "",
    "l1UnitsPerHour": 2566.9447,
    "transportPerUnit": 0,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.25
  },
  {
    "name": "Combustion engine",
    "buildingId": "propulsion_factory",
    "category": "automotive",
    "recipe": "Steel ×6, Chemicals ×5, Electronic components ×5",
    "l1UnitsPerHour": 5.5966,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 549.08
  },
  {
    "name": "Electric motor",
    "buildingId": "propulsion_factory",
    "category": "automotive",
    "recipe": "Steel ×2, Electronic components ×3",
    "l1UnitsPerHour": 30.7816,
    "transportPerUnit": 2,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 209.02
  },
  {
    "name": "Ion drive",
    "buildingId": "propulsion_factory",
    "category": "aerospace",
    "recipe": "High grade e-comps ×8, Batteries ×30, Chemicals ×15",
    "l1UnitsPerHour": 0.5597,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 7349.75
  },
  {
    "name": "Jet engine",
    "buildingId": "propulsion_factory",
    "category": "aerospace",
    "recipe": "High grade e-comps ×4, Aluminium ×5",
    "l1UnitsPerHour": 0.8395,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 2490.36
  },
  {
    "name": "Rocket engine",
    "buildingId": "propulsion_factory",
    "category": "aerospace",
    "recipe": "Steel ×20, High grade e-comps ×8, Aluminium ×10",
    "l1UnitsPerHour": 0.2798,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 13050
  },
  {
    "name": "Solid fuel booster",
    "buildingId": "propulsion_factory",
    "category": "aerospace",
    "recipe": "Aluminium ×30, Rocket fuel ×100, Chemicals ×50",
    "l1UnitsPerHour": 0.2798,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 7099.47
  },
  {
    "name": "Clay",
    "buildingId": "quarry",
    "category": "raw",
    "recipe": "Power ×1",
    "l1UnitsPerHour": 1078.7739,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.92
  },
  {
    "name": "Limestone",
    "buildingId": "quarry",
    "category": "raw",
    "recipe": "Power ×2",
    "l1UnitsPerHour": 794.8861,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 1.25
  },
  {
    "name": "Sand",
    "buildingId": "quarry",
    "category": "raw",
    "recipe": "Power ×2",
    "l1UnitsPerHour": 1419.4394,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.88
  },
  {
    "name": "Cows",
    "buildingId": "ranch",
    "category": "agriculture",
    "recipe": "Water ×16, Fodder ×12",
    "l1UnitsPerHour": 37.6754,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 162.62
  },
  {
    "name": "Eggs",
    "buildingId": "ranch",
    "category": "agriculture",
    "recipe": "Water ×0.4, Grain ×0.5",
    "l1UnitsPerHour": 316.4738,
    "transportPerUnit": 0.1,
    "soldAt": "Grocery store",
    "basePrice": 1.35
  },
  {
    "name": "Leather",
    "buildingId": "ranch",
    "category": "agriculture",
    "recipe": "Cows ×0.125",
    "l1UnitsPerHour": 30.1404,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 28.31
  },
  {
    "name": "Milk",
    "buildingId": "ranch",
    "category": "agriculture",
    "recipe": "Water ×2, Fodder ×0.5",
    "l1UnitsPerHour": 120.5614,
    "transportPerUnit": 1,
    "soldAt": "Restaurant",
    "basePrice": 1.95
  },
  {
    "name": "Pigs",
    "buildingId": "ranch",
    "category": "agriculture",
    "recipe": "Water ×4, Fodder ×4",
    "l1UnitsPerHour": 82.886,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 54.38
  },
  {
    "name": "Carbon fibers",
    "buildingId": "refinery",
    "category": "materials",
    "recipe": "Crude oil ×0.1, Power ×0.5",
    "l1UnitsPerHour": 245.1057,
    "transportPerUnit": 0.1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 7.5
  },
  {
    "name": "Diesel",
    "buildingId": "refinery",
    "category": "materials",
    "recipe": "Power ×15, Crude oil ×0.75, Ethanol ×0.25",
    "l1UnitsPerHour": 115.1254,
    "transportPerUnit": 1,
    "soldAt": "Gas station",
    "basePrice": 38.5
  },
  {
    "name": "Petrol",
    "buildingId": "refinery",
    "category": "materials",
    "recipe": "Power ×15, Crude oil ×0.75, Ethanol ×0.25",
    "l1UnitsPerHour": 111.4117,
    "transportPerUnit": 1,
    "soldAt": "Gas station",
    "basePrice": 40.2
  },
  {
    "name": "Plastic",
    "buildingId": "refinery",
    "category": "materials",
    "recipe": "Power ×5, Crude oil ×0.2",
    "l1UnitsPerHour": 204.2548,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 13.4
  },
  {
    "name": "Rocket fuel",
    "buildingId": "refinery",
    "category": "aerospace",
    "recipe": "Methane ×1, Power ×5",
    "l1UnitsPerHour": 77.9882,
    "transportPerUnit": 1,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 28
  },
  {
    "name": "Transport",
    "buildingId": "shipping_depot",
    "category": "materials",
    "recipe": "Diesel ×0.005, Power ×0.01",
    "l1UnitsPerHour": 3173.9509,
    "transportPerUnit": 0,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.37
  },
  {
    "name": "Sausages",
    "buildingId": "slaughterhouse",
    "category": "food",
    "recipe": "Pigs ×0.0625",
    "l1UnitsPerHour": 77.0083,
    "transportPerUnit": 0.1,
    "soldAt": "Grocery store",
    "basePrice": 9.87
  },
  {
    "name": "Steak",
    "buildingId": "slaughterhouse",
    "category": "food",
    "recipe": "Cows ×0.125",
    "l1UnitsPerHour": 25.6694,
    "transportPerUnit": 1,
    "soldAt": "Grocery store",
    "basePrice": 41.24
  },
  {
    "name": "BFR",
    "buildingId": "vertical_integration_facility",
    "category": "aerospace",
    "recipe": "Orbital booster ×1, Starship ×1",
    "l1UnitsPerHour": 0.2109,
    "transportPerUnit": 2000,
    "soldAt": "Sales offices",
    "basePrice": 809622.91
  },
  {
    "name": "Sub-orbital rocket",
    "buildingId": "vertical_integration_facility",
    "category": "aerospace",
    "recipe": "Solid fuel booster ×1, Sub-orbital 2nd stage ×1",
    "l1UnitsPerHour": 0.6326,
    "transportPerUnit": 20,
    "soldAt": "Sales offices",
    "basePrice": 123390.1
  },
  {
    "name": "Water",
    "buildingId": "reservoir",
    "category": "raw",
    "recipe": "Power ×0.2",
    "l1UnitsPerHour": 1626.4286,
    "transportPerUnit": 0,
    "soldAt": "Exchange / B2B Only",
    "basePrice": 0.4
  },
  {
    "name": "Automotive research",
    "buildingId": "automotive_rd",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 4.1908,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 108
  },
  {
    "name": "Breeding research",
    "buildingId": "breeding_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.8504,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 84
  },
  {
    "name": "Chemistry research",
    "buildingId": "chemistry_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 4.7061,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 88
  },
  {
    "name": "Materials research",
    "buildingId": "chemistry_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.4226,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 106
  },
  {
    "name": "Fashion research",
    "buildingId": "fashion_design",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 6.7762,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 64
  },
  {
    "name": "Recipes",
    "buildingId": "kitchen",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.806,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 82
  },
  {
    "name": "Aerospace research",
    "buildingId": "launch_pad",
    "category": "research",
    "recipe": "Sub-orbital rocket ×1, BFR ×1",
    "l1UnitsPerHour": 0.346,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 162
  },
  {
    "name": "Electronics research",
    "buildingId": "physics_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 2.4028,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 128
  },
  {
    "name": "Energy research",
    "buildingId": "physics_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.3038,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 92
  },
  {
    "name": "Mining research",
    "buildingId": "physics_laboratory",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.0035,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 102
  },
  {
    "name": "Plant research",
    "buildingId": "plant_research_center",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 4.7832,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 68
  },
  {
    "name": "Software",
    "buildingId": "software_rd",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 5.7066,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 79
  },
  {
    "name": "Apple juice",
    "buildingId": "beverage_factory",
    "category": "food",
    "recipe": "Apples ×5, Water ×2",
    "l1UnitsPerHour": 42,
    "transportPerUnit": 1,
    "soldAt": "Grocery store; Restaurant",
    "basePrice": 12.5
  },
  {
    "name": "Agri-Research",
    "buildingId": "rd_lab",
    "category": "research",
    "recipe": "",
    "l1UnitsPerHour": 3.5,
    "transportPerUnit": 0,
    "soldAt": "Research",
    "basePrice": 85
  }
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

  // Calibrated Sim Companies Times Issue #398 equilibrium baseline prices (CMP-086)
  const CALIBRATED_BASE_PRICES: Record<string, number> = {
    power: 0.25,
    water: 0.4,
    transport: 0.37,
    seeds: 0.3,
    grain: 0.74,
    apples: 1.9,
    oranges: 2.1,
    grapes: 2.35,
    sugarcane: 1.15,
    cotton: 2.05,
    vegetables: 1.85,
    wood: 2.1,
    cocoa: 4.9,
    coffee_beans: 2.75,
    rubber: 4.2,
    iron_ore: 4.15,
    bauxite: 9.2,
    minerals: 10.8,
    sand: 0.88,
    clay: 0.92,
    limestone: 1.25,
    crude_oil: 29.5,
    methane: 24.0,
    silicon: 6.2,
    chemicals: 14.5,
    steel: 11.2,
    aluminium: 19.8,
    plastic: 13.4,
    glass: 14.2,
    carbon_fibers: 7.5,
    carbon_composite: 92.0,
    golden_bars: 6880.0,
    bricks: 2.16,
    planks: 9.08,
    cement: 6.8,
    reinforced_concrete: 166.66,
    construction_units: 2593.32,
    beams: 18.5,
    windows: 127.0,
    tools: 173.0,
    flour: 3.1,
    sugar: 3.9,
    milk: 1.95,
    eggs: 1.35,
    flour_dough: 137.0,
    dough: 137.0,
    butter: 64.0,
    cheese: 130.0,
    bread: 224.0,
    chocolate: 296.0,
    high_grade_e_comps: 950.0,
    rocket_engine: 13050.0,
    petrol: 40.2,
    diesel: 38.5,
    rocket_fuel: 28.0,
    plant_research: 68,
    energy_research: 92,
    mining_research: 102,
    electronics_research: 128,
    breeding_research: 84,
    chemistry_research: 88,
    software: 79,
    automotive_research: 108,
    fashion_research: 64,
    aerospace_research: 162,
    materials_research: 106,
    recipes: 82,
  };

  // Compute realistic bottom-up base prices via topological relaxation
  const priceMap = new Map<string, number>();
  for (const it of parsedItems) {
    if (CALIBRATED_BASE_PRICES[it.id] !== undefined) {
      priceMap.set(it.id, CALIBRATED_BASE_PRICES[it.id]);
    } else if (it.basePrice !== undefined) {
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
      if (CALIBRATED_BASE_PRICES[it.id] !== undefined || it.basePrice !== undefined) continue;
      const bSpec = buildingSpecMap.get(it.buildingId);
      const wagePerUnit = (bSpec?.wagePerHr ?? 250) / Math.max(0.05, it.l1UnitsPerHour);
      let inputSum = 0;
      for (const inp of it.inputs) {
        inputSum += (priceMap.get(inp.itemId) ?? 5) * inp.qty;
      }
      const transportCost = it.transportPerUnit * 0.37;
      const computed = Math.max(0.25, (inputSum + wagePerUnit + transportCost) * 1.12);
      priceMap.set(it.id, Math.round(computed * 100) / 100);
    }
  }

  // Economic equilibrium repair pass: ensure no recipe has inverted input costs (> 1.10x output basePrice).
  // Preserves golden_bars (6880), reinforced_concrete (166.66), and aerospace_research (162, fixed via launch yield below).
  const PRESERVED_BASE_PRICE_IDS = new Set(['golden_bars', 'reinforced_concrete', 'aerospace_research']);
  for (let pass = 0; pass < 10; pass++) {
    for (const it of parsedItems) {
      if (PRESERVED_BASE_PRICE_IDS.has(it.id) || it.inputs.length === 0) continue;
      let inputSum = 0;
      for (const inp of it.inputs) {
        inputSum += (priceMap.get(inp.itemId) ?? 5) * inp.qty;
      }
      const cur = priceMap.get(it.id) ?? 0;
      if (inputSum > cur * 1.10) {
        const transportCost = it.transportPerUnit * 0.37;
        const target = Math.max(cur, inputSum * 1.18 + transportCost);
        priceMap.set(it.id, Math.round(target * 100) / 100);
      }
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
          !it.soldAt.toLowerCase().includes('non-retail') &&
          it.soldAt.toLowerCase() !== 'research'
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
    const isLaunchResearch = it.id === 'aerospace_research';
    let hoursPerBatch: number;
    let outputQty: number;
    let batchInputs: RecipeInput[];
    let l1Uph: number;
    if (isLaunchResearch) {
      // Sim Companies parity: 1 Launch Pad batch consumes Sub-orbital rocket x1 + BFR x1 and yields
      // enough Aerospace research units (~$144 input cost/unit vs $162 base price) to be economically viable.
      const launchInputCost = it.inputs.reduce(
        (sum, inp) => sum + (priceMap.get(inp.itemId) ?? 0) * inp.qty,
        0
      );
      hoursPerBatch = 24;
      outputQty = Math.max(100, Math.ceil(launchInputCost / 145 / 100) * 100);
      batchInputs = it.inputs.map((inp) => ({
        itemId: inp.itemId,
        qty: inp.qty,
      }));
      l1Uph = Math.round((outputQty / hoursPerBatch) * 100) / 100;
    } else {
      // Choose a clean playable batch duration (2–6h) scaled to item throughput
      hoursPerBatch =
        it.l1UnitsPerHour < 1 ? 6 : it.l1UnitsPerHour < 10 ? 4 : it.l1UnitsPerHour < 60 ? 3 : 2;
      outputQty =
        it.l1UnitsPerHour * hoursPerBatch >= 10
          ? Math.round(it.l1UnitsPerHour * hoursPerBatch)
          : Math.max(1, Math.round(it.l1UnitsPerHour * hoursPerBatch * 10) / 10);
      // Scale inputs proportionally to outputQty so 1 batch consumes outputQty * recipeInputs
      batchInputs = it.inputs.map((inp) => ({
        itemId: inp.itemId,
        qty: Math.max(0.001, Math.round(inp.qty * outputQty * 1000) / 1000),
      }));
      l1Uph = it.l1UnitsPerHour;
    }
    const recipe: ProductionRecipe = {
      id: `make_${it.id}`,
      outputId: it.id,
      outputQty,
      inputs: batchInputs,
      hoursPerBatch,
      wageCostPerBatch: Math.max(40, Math.round(wageHr * hoursPerBatch)),
      l1UnitsPerHour: l1Uph,
    };
    const arr = recipesByBuilding.get(it.buildingId) ?? [];
    arr.push(recipe);
    recipesByBuilding.set(it.buildingId, arr);
  }

  // Keep starter Water Reservoir recipe ID 'pump_water' for starter state compatibility
  const resRecipes = recipesByBuilding.get('reservoir');
  if (resRecipes && resRecipes[0]) {
    resRecipes[0].id = 'pump_water';
  }

  // Build BUILDINGS dictionary
  // Verified Sim Companies robots/level values where known; others scaled proportionally to hourly base wage
  const ROBOTS_PER_LEVEL: Record<string, number> = {
    forest_nursery: 1,
    farm: 1,
    ranch: 3,
    fashion_factory: 3,
    beverage_factory: 9,
    mine: 11,
    quarry: 11,
    shipping_depot: 13,
    reservoir: 15,
    general_contractor: 15,
    mill: 17,
    concrete_plant: 17,
    electronics_factory: 17,
    food_processing_plant: 17,
    factory: 19,
    power_plant: 19,
    slaughterhouse: 19,
    bakery: 22,
    car_factory: 22,
    construction_factory: 24,
    refinery: 24,
    oil_rig: 26,
    aerospace_factory: 30,
    propulsion_factory: 32,
    catering: 34,
    aerospace_electronics: 38,
    hangar: 40,
    vertical_integration_facility: 40,
  };
  const abundanceBuildingIds = new Set(['mine', 'oil_rig', 'quarry']);
  const buildings: Record<string, BuildingDef> = {};
  for (const b of RAW_BUILDINGS) {
    const cu = Math.max(2, b.constructionUnits);
    const buildCost = Math.round((8000 + cu * 2400) / 500) * 500;
    const upgradeBaseCost = Math.round((buildCost * 0.75) / 500) * 500;
    const dailyUpkeep = b.wagePerHr > 0 ? Math.round(b.wagePerHr * 1.15) : Math.round(cu * 18);
    const isRetail = b.category === 'Sales' || b.category === 'Seasonal';
    const hasAbundance = abundanceBuildingIds.has(b.id);
    const eligibleForRobots = b.category === 'Production';
    const robotsPerLevel = eligibleForRobots
      ? ROBOTS_PER_LEVEL[b.id] ?? Math.max(1, Math.round((Math.max(80, b.wagePerHr || 103.5) - 80) / 17.5))
      : undefined;
    const salaryModifier = b.wagePerHr > 0 ? Math.round((b.wagePerHr / 345) * 100) / 100 : 0;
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
      hasAbundance,
      eligibleForRobots,
      robotsPerLevel,
      salaryModifier,
    };
  }

  return { resources, buildings };
}
