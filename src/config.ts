export const ARTWORK_BASE_URL =
  'https://cdn.jsdelivr.net/gh/AmohamedAr123/apex-tycoon-assets@main';

export const BUILDING_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/buildings`;
export const ITEM_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/items`;
export const TIER_ARTWORK_URL = '/assets/tiers';

export const TIER_SPRITE_TYPES = new Set<string>([
  'factory',
  'grocery',
  'farm',
  'oil_rig',
  'reservoir',
  'power_plant',
  'mill',
  'mine',
  'bakery',
  'ranch',
  'quarry',
  'refinery',
  'car_factory',
  'electronics_factory',
  'catering',
  'beverage_factory',
  'concrete_plant',
  'construction_factory',
  'fashion_factory',
  'aerospace_factory',
]);

export function hasCustomTierSprites(buildingType: string): boolean {
  return TIER_SPRITE_TYPES.has(buildingType);
}

export function getBuildingArtworkUrl(buildingType: string, tier?: number): string {
  if (TIER_SPRITE_TYPES.has(buildingType)) {
    const t = Math.max(1, Math.min(6, Math.round(tier ?? 1)));
    return `${TIER_ARTWORK_URL}/${encodeURIComponent(buildingType)}_t${t}.png`;
  }
  return `${BUILDING_ARTWORK_URL}/${encodeURIComponent(buildingType)}.png`;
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
