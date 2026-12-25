export const ARTWORK_BASE_URL =
  'https://cdn.jsdelivr.net/gh/AmohamedAr123/apex-tycoon-assets@main';

export const BUILDING_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/buildings`;
export const ITEM_ARTWORK_URL = `${ARTWORK_BASE_URL}/assets/items`;

// Filenames on jsDelivr that differ slightly from internal catalog IDs
const ITEM_ARTWORK_FILE_MAP: Record<string, string> = {
  sugarcane: 'sugar_cane',
  agri_research: 'research',
};

export function getItemArtworkUrl(itemId: string): string {
  const file = ITEM_ARTWORK_FILE_MAP[itemId] ?? itemId;
  return `${ITEM_ARTWORK_URL}/${encodeURIComponent(file)}.png`;
}
