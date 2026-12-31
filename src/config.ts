export const ARTWORK_BASE_URL =
  'https://cdn.jsdelivr.net/gh/AmohamedAr123/apex-tycoon-assets@main';

export const BUILDING_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/buildings`;
export const ITEM_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/items`;
// Local path ONLY for construction & VFX sprites (not hosted on Apex-tycoon-assets)
export const TIER_ARTWORK_URL = '/assets/tiers';

export const TIER_SPRITE_TYPES = new Set<string>([
  'academy',
  'aerospace_electronics',
  'aerospace_factory',
  'automotive_rd',
  'bakery',
  'bank',
  'beverage_factory',
  'breeding_laboratory',
  'car_dealership',
  'car_factory',
  'catering',
  'chemistry_laboratory',
  'concrete_plant',
  'construction_factory',
  'electronics_factory',
  'electronics_store',
  'factory',
  'farm',
  'fashion_design',
  'fashion_factory',
  'fashion_store',
  'food_processing_plant',
  'forest_nursery',
  'gas_station',
  'general_contractor',
  'grocery',
  'halloween_market',
  'hangar',
  'hardware_store',
  'kitchen',
  'lake',
  'launch_pad',
  'mill',
  'mine',
  'oil_rig',
  'park',
  'physics_laboratory',
  'plant_research_center',
  'plantation',
  'pool_market',
  'power_plant',
  'propulsion_factory',
  'quarry',
  'ranch',
  'rd_lab',
  'refinery',
  'reservoir',
  'restaurant',
  'sales_offices',
  'shipping_depot',
  'slaughterhouse',
  'software_rd',
  'spring_market',
  'temple',
  'tree_cluster',
  'vertical_integration_facility',
  'xmas_market',
]);

export function hasCustomTierSprites(buildingType: string): boolean {
  return TIER_SPRITE_TYPES.has(buildingType);
}

export function getBuildingArtworkUrl(buildingType: string, tier?: number): string {
  const t = Math.max(1, Math.min(6, Math.round(tier ?? 1)));
  const id = encodeURIComponent(buildingType);
  return `${BUILDING_ARTWORK_URL}/${id}/${id}_t${t}.png`;
}

// Filenames on jsDelivr that differ slightly from internal catalog IDs
const ITEM_ARTWORK_FILE_MAP: Record<string, string> = {
  sugarcane: 'sugar_cane',
  agri_research: 'research',
};

export function getItemArtworkUrl(itemId: string): string {
  const file = ITEM_ARTWORK_FILE_MAP[itemId] ?? itemId;
  return `${ITEM_ARTWORK_URL}/${encodeURIComponent(file)}.png`;
}

// Local 128x128 transparent monochrome PNG icons sliced from reference UI sheets
export const UI_ICON_URL = '/assets/ui_icons';

export function getUiIconUrl(name: string): string {
  return `${UI_ICON_URL}/${encodeURIComponent(name)}.png`;
}

