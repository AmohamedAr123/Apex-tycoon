export interface AutoSaveOptions {
  intervalMs: number;
  getKey: () => string;
}

export interface SaveSlotMeta {
  id: string;
  label: string;
  companyName: string;
  day: number;
  cash: number;
  netWorth: number;
  updatedAtMs: number;
}

export interface SaveSlotRegistry {
  activeSlotId: string;
  slots: SaveSlotMeta[];
}

export const LEGACY_SAVE_KEY = 'apex_supply_tycoon_v1';
const REGISTRY_KEY = 'apex_save_slots_v1';

export function getSlotStorageKey(slotId: string): string {
  return `apex_save_slot_${slotId}`;
}

export async function loadState<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let quotaWarnCb: ((msg: string) => void) | null = null;
export function setStorageWarningHandler(cb: ((msg: string) => void) | null): void {
  quotaWarnCb = cb;
}

export async function saveState<T>(key: string, value: T): Promise<void> {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    if (quotaWarnCb) {
      quotaWarnCb(err instanceof Error && /quota/i.test(err.message) ? 'Local storage full — export a save backup!' : 'Could not save progress to browser storage.');
    }
  }
}

export function deleteStorageKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function loadSlotRegistry(): SaveSlotRegistry {
  try {
    const raw = window.localStorage.getItem(REGISTRY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SaveSlotRegistry>;
      if (parsed && Array.isArray(parsed.slots) && parsed.slots.length > 0) {
        const activeSlotId = parsed.activeSlotId && parsed.slots.some((s) => s.id === parsed.activeSlotId)
          ? parsed.activeSlotId
          : parsed.slots[0].id;
        return { activeSlotId, slots: parsed.slots };
      }
    }
  } catch {
    // Fall through to migration / default slot
  }

  // Auto-migrate legacy single-slot save if present
  const defaultId = 'slot_1';
  let meta: SaveSlotMeta = {
    id: defaultId,
    label: 'Save 1',
    companyName: 'Apex Holdings',
    day: 1,
    cash: 0,
    netWorth: 0,
    updatedAtMs: Date.now(),
  };
  try {
    const legacyRaw = window.localStorage.getItem(LEGACY_SAVE_KEY);
    if (legacyRaw) {
      window.localStorage.setItem(getSlotStorageKey(defaultId), legacyRaw);
      const parsed = JSON.parse(legacyRaw) as { companyName?: string; day?: number; cash?: number };
      meta = {
        ...meta,
        companyName: typeof parsed.companyName === 'string' && parsed.companyName ? parsed.companyName : meta.companyName,
        day: typeof parsed.day === 'number' ? parsed.day : 1,
        cash: typeof parsed.cash === 'number' ? parsed.cash : 0,
      };
    }
  } catch {
    // Ignore migration errors
  }

  const registry: SaveSlotRegistry = { activeSlotId: defaultId, slots: [meta] };
  saveSlotRegistry(registry);
  return registry;
}

export function saveSlotRegistry(registry: SaveSlotRegistry): void {
  try {
    window.localStorage.setItem(REGISTRY_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage errors
  }
}

export function upsertSlotMeta(meta: SaveSlotMeta): SaveSlotRegistry {
  const reg = loadSlotRegistry();
  const idx = reg.slots.findIndex((s) => s.id === meta.id);
  if (idx >= 0) {
    reg.slots[idx] = { ...reg.slots[idx], ...meta };
  } else {
    reg.slots.push(meta);
  }
  reg.activeSlotId = meta.id;
  saveSlotRegistry(reg);
  return reg;
}

export function createNewSlotId(reg: SaveSlotRegistry): { id: string; label: string } {
  let num = reg.slots.length + 1;
  while (reg.slots.some((s) => s.id === `slot_${num}`)) {
    num += 1;
  }
  return { id: `slot_${num}`, label: `Save ${num}` };
}

export function setActiveSlot(slotId: string): SaveSlotRegistry {
  const reg = loadSlotRegistry();
  if (reg.slots.some((s) => s.id === slotId)) {
    reg.activeSlotId = slotId;
    saveSlotRegistry(reg);
  }
  return reg;
}

export function removeSlot(slotId: string): SaveSlotRegistry {
  const reg = loadSlotRegistry();
  if (reg.slots.length <= 1) return reg;
  reg.slots = reg.slots.filter((s) => s.id !== slotId);
  deleteStorageKey(getSlotStorageKey(slotId));
  if (reg.activeSlotId === slotId) {
    reg.activeSlotId = reg.slots[0].id;
  }
  saveSlotRegistry(reg);
  return reg;
}

export function exportSaveJson(data: unknown, companyName: string): boolean {
  try {
    const safeName = (companyName || 'apex_company')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'apex_company';
    const stamp = new Date().toISOString().slice(0, 10);
    const json = JSON.stringify(
      {
        format: 'apex-supply-tycoon-save',
        exportedAt: new Date().toISOString(),
        state: data,
      },
      null,
      2
    );
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}_backup_${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export function parseImportedSaveJson(rawText: string): { ok: true; rawState: unknown } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'JSON file does not contain a valid save object.' };
    }
    const obj = parsed as Record<string, unknown>;
    const candidate = obj.format === 'apex-supply-tycoon-save' && obj.state && typeof obj.state === 'object'
      ? obj.state
      : parsed;
    if (!candidate || typeof candidate !== 'object') {
      return { ok: false, error: 'Save payload is missing or malformed.' };
    }
    const c = candidate as Record<string, unknown>;
    if (typeof c.companyName !== 'string' && !Array.isArray(c.plots) && typeof c.cash !== 'number') {
      return { ok: false, error: 'File does not look like an Apex Supply Tycoon save.' };
    }
    return { ok: true, rawState: candidate };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to parse JSON.' };
  }
}

export function registerAutoSave<T>(
  getState: () => T | null,
  options: AutoSaveOptions
): () => void {
  const flush = () => {
    const current = getState();
    if (current !== null) {
      void saveState(options.getKey(), current);
    }
  };

  const timer = window.setInterval(flush, options.intervalMs);
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flush();
  };

  window.addEventListener('beforeunload', flush);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener('beforeunload', flush);
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
