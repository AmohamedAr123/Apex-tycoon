import {
  AVERAGE_SALARY,
  BUILDINGS,
  ECONOMY_PHASE_META,
  EXCHANGE_MARKET_FEE_RATE,
  NON_EXCHANGEABLE_ITEMS,
  RECREATION_BUILDINGS,
  RESOURCES,
  itemSupportsQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import {
  estimateRetailUnitsPerHour,
  getAiAoPct,
  getSpotPrice,
} from '../sim/engine';
import type { BuildingType, GameState, ResourceId } from '../types';
import {
  computeBuildingDailyStats,
  computeCompanyItemFlows,
  deriveCompanyTags,
  type RosterBuilding,
  type RosterStageRole,
} from './roster200';
import type {
  AiBatchB2BMatch,
  AiCompanyRouteSimTrace,
  AiCompanyState,
  AiSimulatedRouteTrace,
  AiStrategyArchetype,
  AiStrategyProfile,
} from './types';

export interface RawCandidateRouteBuilding {
  plotIndex?: number;
  buildingType: string;
  level?: number;
  targetItemId?: string;
  stageRole?: string;
  quality?: number;
  hours?: number;
}

export interface RawCandidateRoute {
  id: string;
  label: string;
  rationale: string;
  buildings: RawCandidateRouteBuilding[];
  baseRouteId?: string;
  patchChanges?: RawCandidateRouteBuilding[];
  patchRemovePlots?: number[];
  plannedActions?: string;
  plannedUpgrades?: string[];
  cashImpactEst?: number;
  hasExplicitLayout?: boolean;
}

export interface ParsedBatchRoutesResult {
  byCompanyId: Map<string, RawCandidateRoute[]>;
  thoughtsByCompanyId: Map<string, string>;
  warnings: string[];
}

export interface SimulateBatchRoutesResult {
  simulations: AiCompanyRouteSimTrace[];
  b2bMatches: AiBatchB2BMatch[];
  warnings: string[];
}

const VALID_STAGE_ROLES = new Set<RosterStageRole>(['input', 'mid', 'output', 'retail', 'research']);

const STAGE_ROLE_SHORTHAND: Record<string, RosterStageRole> = {
  i: 'input',
  in: 'input',
  inp: 'input',
  input: 'input',
  m: 'mid',
  mid: 'mid',
  o: 'output',
  out: 'output',
  output: 'output',
  r: 'retail',
  ret: 'retail',
  retail: 'retail',
  d: 'research',
  rd: 'research',
  res: 'research',
  research: 'research',
};

const STRATEGY_PROFILES: Record<AiStrategyArchetype, AiStrategyProfile> = {
  profit_maximizer: {
    archetype: 'profit_maximizer',
    label: 'Profit Max',
    profitWeight: 0.85,
    independenceWeight: 0.15,
    description: 'Maximizes net $/24h; gladly buys cheap inputs on Exchange/B2B to focus plots on highest-margin outputs.',
  },
  market_trader: {
    archetype: 'market_trader',
    label: 'Market Trader',
    profitWeight: 0.78,
    independenceWeight: 0.22,
    description: 'Exploits Exchange liquidity and B2B spreads; buys inputs when cheaper than making them.',
  },
  quality_specialist: {
    archetype: 'quality_specialist',
    label: 'Quality Spec',
    profitWeight: 0.75,
    independenceWeight: 0.25,
    description: 'Targets high-margin specialized or higher-Q production while sourcing commoditized inputs externally.',
  },
  balanced_operator: {
    archetype: 'balanced_operator',
    label: 'Balanced',
    profitWeight: 0.68,
    independenceWeight: 0.32,
    description: 'Balances daily net profit with selective self-supply on volatile or tight-book inputs.',
  },
  vertical_integrator: {
    archetype: 'vertical_integrator',
    label: 'Self-Reliant',
    profitWeight: 0.58,
    independenceWeight: 0.42,
    description: 'Prefers vertical integration when profit stays competitive, never sacrificing major daily profit for self-supply.',
  },
};

const KNOWN_COMPANY_STRATEGY: Record<string, AiStrategyArchetype> = {
  ironclad: 'profit_maximizer',
  orbital_dynamics: 'profit_maximizer',
  atelier_luxe: 'quality_specialist',
  novatech: 'quality_specialist',
  meridian: 'market_trader',
  crestline: 'market_trader',
  verdant: 'balanced_operator',
  solstice: 'balanced_operator',
  vanguard_auto: 'vertical_integrator',
  clearstream: 'vertical_integrator',
};

/**
 * Deterministically assigns each company a distinct profit-vs-independence strategic preference.
 * Ensures some companies aggressively optimize profit by buying inputs, others trade opportunistically,
 * and only dedicated vertical integrators heavily favor self-supply.
 */
export function getCompanyStrategyProfile(company: AiCompanyState): AiStrategyProfile {
  const known = KNOWN_COMPANY_STRATEGY[company.id.toLowerCase()];
  if (known) return { ...STRATEGY_PROFILES[known] };

  const text = `${company.personality ?? ''} ${company.specialty ?? ''}`.toLowerCase();
  if (/vertical|self-suffic|integrat|utilities|logistics|relia/.test(text)) {
    return { ...STRATEGY_PROFILES.vertical_integrator };
  }
  if (/quality|patent|r&d|luxury|precision|high-margin/.test(text)) {
    return { ...STRATEGY_PROFILES.quality_specialist };
  }
  if (/spot|trader|wholesal|buy.*dip|turnover|cash flow/.test(text)) {
    return { ...STRATEGY_PROFILES.market_trader };
  }
  if (/aggress|profit|growth|expansion|high-risk|aero|industrial/.test(text)) {
    return { ...STRATEGY_PROFILES.profit_maximizer };
  }

  // Deterministic hash across the 400-company roster: skew slightly toward profit/market over pure autarky
  const pool: AiStrategyArchetype[] = [
    'profit_maximizer',
    'market_trader',
    'profit_maximizer',
    'balanced_operator',
    'quality_specialist',
    'market_trader',
    'vertical_integrator',
    'balanced_operator',
    'profit_maximizer',
    'vertical_integrator',
  ];
  let hash = 0;
  for (let i = 0; i < company.id.length; i++) {
    hash = (hash * 31 + company.id.charCodeAt(i)) >>> 0;
  }
  return { ...STRATEGY_PROFILES[pool[hash % pool.length]] };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function normalizeStageRole(raw: unknown, buildingType: BuildingType): RosterStageRole {
  const def = BUILDINGS[buildingType];
  // Research buildings (including launch_pad) must always classify as research, never retail.
  if (def?.category === 'Research') return 'research';
  const nonProd = isNonProductionBuilding(buildingType);
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    // Treat literal pipe placeholders like "i|m|o|r|d" as unspecified so we derive from buildingType
    if (clean && !clean.includes('|')) {
      const mapped = STAGE_ROLE_SHORTHAND[clean];
      if (mapped && !(nonProd && mapped === 'retail')) return mapped;
      if (VALID_STAGE_ROLES.has(clean as RosterStageRole) && !(nonProd && clean === 'retail')) {
        return clean as RosterStageRole;
      }
    }
  }
  if (!def || nonProd) return 'output';
  if (def.isRetail || def.category === 'Sales') return 'retail';
  return 'output';
}

const JSON_LEAK_RE = /\}\s*\]|\b(?:thought|companyId)\s*:/i;

function sanitizeRouteText(
  raw: unknown,
  field: 'label' | 'rationale',
  warnings?: string[],
  ctx?: string
): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const match = JSON_LEAK_RE.exec(s);
  if (match && match.index >= 0) {
    const cleaned = s.slice(0, match.index).replace(/[,;"'\s]+$/, '').trim();
    if (warnings) {
      warnings.push(
        `${ctx ? `${ctx}: ` : ''}Stripped malformed JSON fragment leaked into route ${field} (possible cross-company splice).`
      );
    }
    return cleaned;
  }
  return s;
}

function extractJsonCandidates(rawText: string): string[] {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const candidates: string[] = [];

  // Collect all fenced blocks (prioritize ones mentioning "companies" or "routes")
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  const fenced: string[] = [];
  while ((m = fenceRe.exec(text)) !== null) {
    if (m[1]?.trim()) fenced.push(m[1].trim());
  }
  // Handle unclosed trailing ```json fence (common on truncated outputs)
  const lastFenceOpen = text.lastIndexOf('```');
  if (lastFenceOpen >= 0 && fenced.length === 0) {
    const afterOpen = text.slice(lastFenceOpen).replace(/^```(?:json)?\s*/i, '').trim();
    if (afterOpen.startsWith('{') || afterOpen.startsWith('[')) {
      candidates.push(afterOpen);
    }
  }
  fenced.sort((a, b) => {
    const score = (s: string) =>
      (s.includes('"companies"') ? 4 : 0) +
      (s.includes('"c"') ? 3 : 0) +
      (s.includes('"routes"') || s.includes('"r"') ? 2 : 0) +
      (s.includes('companyId') || s.includes('"id"') ? 1 : 0);
    return score(b) - score(a);
  });
  candidates.push(...fenced);

  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  let start = -1;
  let closeChar = '}';
  if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) {
    start = firstObj;
    closeChar = '}';
  } else if (firstArr >= 0) {
    start = firstArr;
    closeChar = ']';
  }
  if (start >= 0) {
    const end = text.lastIndexOf(closeChar);
    if (end > start) {
      candidates.push(text.slice(start, end + 1).trim());
    }
    // Also include tail from first brace for truncation repair
    candidates.push(text.slice(start).trim());
  }
  return candidates;
}

/**
 * Normalizes common LLM JSON syntax errors outside string literals:
 * - smart quotes -> straight ASCII quotes
 * - // and /* *\/ comments stripped
 * - trailing commas before } or ] stripped
 * - bare unquoted object keys quoted (e.g. `companyId:` -> `"companyId":`)
 */
function sanitizeJsonString(raw: string): string {
  // Replace typographic quotes with straight quotes first
  let s = raw
    .replace(/^\uFEFF/, '')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  // Strip JS comments outside double-quoted strings
  let noComments = '';
  let inStr = false;
  let escNext = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];
    if (inStr) {
      noComments += ch;
      if (escNext) {
        escNext = false;
      } else if (ch === '\\') {
        escNext = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      noComments += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < s.length && s[i] !== '\n') i++;
      noComments += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
      i += 1;
      continue;
    }
    noComments += ch;
  }

  // Strip trailing commas before closing } or ]
  let cleaned = noComments.replace(/,(\s*[}\]])/g, '$1');

  // Quote bare identifier property keys outside string literals (e.g. `{ id: "A" }` or `,\n routes: [`)
  let quotedKeys = '';
  inStr = false;
  escNext = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      quotedKeys += ch;
      if (escNext) {
        escNext = false;
      } else if (ch === '\\') {
        escNext = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      quotedKeys += ch;
      continue;
    }
    if (ch === '{' || ch === ',') {
      quotedKeys += ch;
      const rest = cleaned.slice(i + 1);
      // 1) Half-quoted key missing opening quote (e.g. `,r":[` or `{id":`)
      const missingOpenMatch = rest.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)"(\s*:)/);
      if (missingOpenMatch) {
        quotedKeys += `${missingOpenMatch[1]}"${missingOpenMatch[2]}"${missingOpenMatch[3]}`;
        i += missingOpenMatch[0].length;
        continue;
      }
      // 2) Half-quoted key missing closing quote (e.g. `,"r:[` or `{"id:`)
      const missingCloseMatch = rest.match(/^(\s*)"([A-Za-z_][A-Za-z0-9_]*)(\s*:)/);
      if (missingCloseMatch) {
        quotedKeys += `${missingCloseMatch[1]}"${missingCloseMatch[2]}"${missingCloseMatch[3]}`;
        i += missingCloseMatch[0].length;
        continue;
      }
      // 3) Fully unquoted key (e.g. `,r:[` or `{id:"A"}`)
      const keyMatch = rest.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/);
      if (keyMatch) {
        quotedKeys += `${keyMatch[1]}"${keyMatch[2]}"${keyMatch[3]}`;
        i += keyMatch[0].length;
        continue;
      }
      continue;
    }
    quotedKeys += ch;
  }

  // Re-run trailing comma cleanup in case comments sat between comma and brace
  return quotedKeys.replace(/,(\s*[}\]])/g, '$1').trim();
}

function tryParseJsonWithRepairs(candidate: string): { value: unknown; repaired: boolean; error?: string } {
  try {
    return { value: JSON.parse(candidate), repaired: false };
  } catch (firstErr) {
    const sanitized = sanitizeJsonString(candidate);
    try {
      return { value: JSON.parse(sanitized), repaired: true };
    } catch {
      // Try auto-closing truncated JSON (close open string + dangling commas/colons + brackets)
      let inStr = false;
      let escNext = false;
      const stack: string[] = [];
      for (let i = 0; i < sanitized.length; i++) {
        const ch = sanitized[i];
        if (inStr) {
          if (escNext) escNext = false;
          else if (ch === '\\') escNext = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') stack.push('}');
        else if (ch === '[') stack.push(']');
        else if ((ch === '}' || ch === ']') && stack.length > 0 && stack[stack.length - 1] === ch) {
          stack.pop();
        }
      }
      if (stack.length > 0 || inStr) {
        let closed = sanitized + (inStr ? '"' : '');
        // Trim any dangling partial key/comma before closing
        closed = closed.replace(/,\s*"[^"]*"\s*:\s*$/, '').replace(/,\s*"[^"]*"\s*$/, '').replace(/[,:\s]+$/, '');
        while (stack.length > 0) closed += stack.pop();
        closed = closed.replace(/,(\s*[}\]])/g, '$1');
        try {
          return { value: JSON.parse(closed), repaired: true };
        } catch {
          // Fall through
        }
      }
      return {
        value: undefined,
        repaired: false,
        error: firstErr instanceof Error ? firstErr.message : String(firstErr),
      };
    }
  }
}

/**
 * Salvages individual complete company objects (`{ "companyId": ..., "routes": [...] }` or compact `{ "id": ..., "r": [...] }`)
 * from malformed/truncated JSON so one bad character near the end never wipes out the rest of the batch.
 */
function salvageCompanyEntriesFromText(rawText: string): unknown[] {
  const sanitized = sanitizeJsonString(rawText);
  const salvaged: unknown[] = [];
  const keyRe = /"(?:companyId|cid|id)"\s*:/g;
  let match: RegExpExecArray | null;
  let lastEnd = -1;

  while ((match = keyRe.exec(sanitized)) !== null) {
    if (match.index < lastEnd) continue;
    // Walk backwards to the opening `{` of this company object
    const openIdx = sanitized.lastIndexOf('{', match.index);
    if (openIdx < 0 || openIdx < lastEnd) continue;

    let depth = 0;
    let inStr = false;
    let escNext = false;
    let closeIdx = -1;
    for (let i = openIdx; i < sanitized.length; i++) {
      const ch = sanitized[i];
      if (inStr) {
        if (escNext) escNext = false;
        else if (ch === '\\') escNext = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx > openIdx) {
      const slice = sanitized.slice(openIdx, closeIdx + 1).replace(/,(\s*[}\]])/g, '$1');
      try {
        const obj = JSON.parse(slice) as Record<string, unknown>;
        if (obj && typeof obj === 'object' && (Array.isArray(obj.routes) || Array.isArray(obj.r))) {
          salvaged.push(obj);
          lastEnd = closeIdx + 1;
        }
      } catch {
        // Ignore broken individual object and keep scanning
      }
    }
  }
  return salvaged;
}

function normalizeParsedQuality(
  rawVal: unknown,
  buildingType: string,
  warnings?: string[],
  ctx?: string
): number | undefined {
  if (rawVal === undefined || rawVal === null) return undefined;
  const num = Math.floor(toFiniteNumber(rawVal, 0));
  // Guard against quantity/dailyOutput (e.g. 404) placed in quality slot: never clamp >12 to Q12!
  if (num > 12 || num < 0) {
    if (warnings) {
      warnings.push(
        `${ctx ? `${ctx}: ` : ''}${buildingType} had out-of-range quality ${num} (expected 0..12); reset to Q0.`
      );
    }
    return 0;
  }
  return num;
}

function normalizeParsedStageRoleString(rawVal: unknown): string | undefined {
  if (typeof rawVal !== 'string') return undefined;
  const trimmed = rawVal.trim();
  if (!trimmed || trimmed.includes('|')) return undefined;
  return trimmed;
}

function parseBuildingEntry(
  raw: unknown,
  warnings?: string[],
  ctx?: string
): RawCandidateRouteBuilding | null {
  // Compact tuple format: [plotIndex, buildingType, level, targetItemId, stageRole, quality, hours]
  // Shape-aware shift if model copied extra robots flag: [plotIndex, buildingType, level, robotsFlag, targetItemId, stageRole, quality, hours]
  if (Array.isArray(raw)) {
    if (raw.length < 2) return null;
    const plotIndex = raw[0] !== null && raw[0] !== undefined ? Math.floor(toFiniteNumber(raw[0], -1)) : undefined;
    const buildingType = String(raw[1] ?? '').trim();
    if (!buildingType || !BUILDINGS[buildingType as BuildingType]) return null;
    const level = Math.max(1, Math.min(30, Math.round(toFiniteNumber(raw[2], 1))));
    const hasRobotsShift =
      raw.length >= 8 && typeof raw[3] === 'number' && typeof raw[4] === 'string';
    const shift = hasRobotsShift ? 1 : 0;
    const rawItem = raw[3 + shift];
    const targetItemId = typeof rawItem === 'string' && rawItem.trim() ? rawItem.trim() : undefined;
    const stageRole = normalizeParsedStageRoleString(raw[4 + shift]);
    const quality = normalizeParsedQuality(raw[5 + shift], buildingType, warnings, ctx);
    const rawHours = raw[6 + shift];
    const hours = rawHours !== undefined && rawHours !== null ? clamp(toFiniteNumber(rawHours, 24), 0, 24) : undefined;
    return {
      ...(plotIndex !== undefined && plotIndex >= 0 ? { plotIndex } : {}),
      buildingType,
      level,
      ...(targetItemId ? { targetItemId } : {}),
      ...(stageRole ? { stageRole } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(hours !== undefined ? { hours } : {}),
    };
  }

  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const buildingType = String(o.buildingType ?? o.bldg ?? o.bt ?? o.t ?? '').trim();
  if (!buildingType || !BUILDINGS[buildingType as BuildingType]) return null;
  const plotIndex =
    o.plotIndex !== undefined
      ? Math.floor(toFiniteNumber(o.plotIndex, -1))
      : o.plot !== undefined
      ? Math.floor(toFiniteNumber(o.plot, -1))
      : o.p !== undefined
      ? Math.floor(toFiniteNumber(o.p, -1))
      : undefined;
  const level = Math.max(1, Math.min(30, Math.round(toFiniteNumber(o.level ?? o.lv, 1))));
  const targetItemRaw = o.targetItemId ?? o.item ?? o.out;
  const targetItemId =
    typeof targetItemRaw === 'string' && targetItemRaw.trim() ? targetItemRaw.trim() : undefined;
  const stageRole = normalizeParsedStageRoleString(o.stageRole ?? o.role);
  const quality = normalizeParsedQuality(o.quality ?? o.q, buildingType, warnings, ctx);
  const hours =
    o.hours !== undefined || o.hrs !== undefined || o.h !== undefined
      ? clamp(toFiniteNumber(o.hours ?? o.hrs ?? o.h, 24), 0, 24)
      : undefined;

  return {
    ...(plotIndex !== undefined && plotIndex >= 0 ? { plotIndex } : {}),
    buildingType,
    level,
    ...(targetItemId ? { targetItemId } : {}),
    ...(stageRole ? { stageRole } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(hours !== undefined ? { hours } : {}),
  };
}

function parseRouteEntry(
  raw: unknown,
  fallbackId: string,
  warnings?: string[],
  companyId?: string
): RawCandidateRoute | null {
  // Compact tuple route format: [id, label, rationale, buildingsArray, plannedActions?, cashImpactEst?]
  if (Array.isArray(raw)) {
    const id = String(raw[0] ?? fallbackId).trim() || fallbackId;
    const ctx = companyId ? `${companyId}/${id}` : id;
    const label = sanitizeRouteText(raw[1] ?? `Route ${id}`, 'label', warnings, ctx) || `Route ${id}`;
    const rationale = sanitizeRouteText(raw[2] ?? '', 'rationale', warnings, ctx);
    const rawBuildings = Array.isArray(raw[3]) ? raw[3] : [];
    const buildings = rawBuildings
      .map((b) => parseBuildingEntry(b, warnings, ctx))
      .filter((b): b is RawCandidateRouteBuilding => b !== null);
    const plannedActions = typeof raw[4] === 'string' && raw[4].trim() ? raw[4].trim() : undefined;
    const cashImpactEst = raw[5] !== undefined ? toFiniteNumber(raw[5], 0) : undefined;
    return {
      id,
      label,
      rationale,
      buildings,
      ...(plannedActions ? { plannedActions } : {}),
      ...(cashImpactEst !== undefined ? { cashImpactEst } : {}),
    };
  }

  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? fallbackId).trim() || fallbackId;
  const ctx = companyId ? `${companyId}/${id}` : id;
  const label = sanitizeRouteText(o.label ?? o.lbl ?? `Route ${id}`, 'label', warnings, ctx) || `Route ${id}`;
  const rationale = sanitizeRouteText(o.rationale ?? o.rat ?? '', 'rationale', warnings, ctx);
  const rawBuildings = Array.isArray(o.buildings)
    ? o.buildings
    : Array.isArray(o.bldgs)
    ? o.bldgs
    : Array.isArray(o.b)
    ? o.b
    : [];
  const buildings = rawBuildings
    .map((b) => parseBuildingEntry(b, warnings, ctx))
    .filter((b): b is RawCandidateRouteBuilding => b !== null);

  // Optional Pass 2 delta patch support: { from: "A", changes: [...], remove: [plotIdx] }
  // Also accept `baseRoute` or `type` (only when `type` matches a Pass 1 route ID like "A"/"B"/"C").
  const rawTypeAlias =
    typeof o.type === 'string' && /^[A-Z]$/i.test(o.type.trim()) ? o.type.trim() : undefined;
  const baseRouteRaw = o.from ?? o.base ?? o.baseRoute ?? o.baseRouteId ?? rawTypeAlias;
  const baseRouteId =
    typeof baseRouteRaw === 'string' && baseRouteRaw.trim() ? baseRouteRaw.trim() : undefined;
  const rawChanges = Array.isArray(o.changes) ? o.changes : Array.isArray(o.patch) ? o.patch : undefined;
  const patchChanges = rawChanges
    ? rawChanges.map((b) => parseBuildingEntry(b, warnings, ctx)).filter((b): b is RawCandidateRouteBuilding => b !== null)
    : undefined;
  const rawRemove = Array.isArray(o.remove) ? o.remove : Array.isArray(o.rm) ? o.rm : undefined;
  const patchRemovePlots = rawRemove
    ? rawRemove.map((x) => Math.floor(toFiniteNumber(x, -1))).filter((n) => n >= 0)
    : undefined;

  const plannedActionsRaw = o.plannedActions ?? o.act ?? o.actions;
  const plannedActions =
    typeof plannedActionsRaw === 'string'
      ? plannedActionsRaw.trim()
      : Array.isArray(plannedActionsRaw)
      ? plannedActionsRaw.map((x) => String(x)).join('; ')
      : undefined;
  const rawPlannedUpgrades = Array.isArray(o.plannedUpgrades) ? o.plannedUpgrades : undefined;
  const plannedUpgrades = rawPlannedUpgrades
    ? rawPlannedUpgrades.map((x) => String(x).trim()).filter(Boolean)
    : undefined;
  const cashRaw = o.cashImpactEst ?? o.cashDelta ?? o.cash;
  const cashImpactEst = cashRaw !== undefined ? toFiniteNumber(cashRaw, 0) : undefined;
  const hasExplicitLayout =
    buildings.length > 0 ||
    (patchChanges !== undefined && patchChanges.length > 0) ||
    (patchRemovePlots !== undefined && patchRemovePlots.length > 0);

  return {
    id,
    label,
    rationale,
    buildings,
    ...(baseRouteId ? { baseRouteId } : {}),
    ...(patchChanges && patchChanges.length > 0 ? { patchChanges } : {}),
    ...(patchRemovePlots && patchRemovePlots.length > 0 ? { patchRemovePlots } : {}),
    ...(plannedActions ? { plannedActions } : {}),
    ...(plannedUpgrades && plannedUpgrades.length > 0 ? { plannedUpgrades } : {}),
    ...(cashImpactEst !== undefined ? { cashImpactEst } : {}),
    hasExplicitLayout,
  };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function extractCompanyEntriesFromParsed(parsed: unknown): unknown[] {
  const companyEntries: unknown[] = [];
  if (Array.isArray(parsed)) {
    companyEntries.push(...parsed);
  } else if (isPlainObject(parsed)) {
    const root = parsed;
    if (Array.isArray(root.companies)) {
      companyEntries.push(...root.companies);
    } else if (isPlainObject(root.companies)) {
      for (const [cid, val] of Object.entries(root.companies)) {
        if (isPlainObject(val)) {
          companyEntries.push({ companyId: cid, ...val });
        } else if (Array.isArray(val)) {
          companyEntries.push({ companyId: cid, routes: val });
        }
      }
    } else if (Array.isArray(root.c)) {
      companyEntries.push(...root.c);
    } else if (Array.isArray(root.results)) {
      companyEntries.push(...root.results);
    } else if (isPlainObject(root.routesByCompany)) {
      for (const [cid, routes] of Object.entries(root.routesByCompany)) {
        if (isPlainObject(routes)) {
          companyEntries.push({ companyId: cid, ...routes });
        } else {
          companyEntries.push({ companyId: cid, routes });
        }
      }
    } else if (
      (Array.isArray(root.routes) || Array.isArray(root.r)) &&
      (root.companyId !== undefined ||
        root.company_id !== undefined ||
        root.cid !== undefined ||
        root.id !== undefined ||
        root.company !== undefined ||
        root.companyName !== undefined ||
        root.name !== undefined)
    ) {
      companyEntries.push(root);
    } else {
      // Support direct object-map shape: { verdant: { thought, routes: [...] }, ... }
      const entries = Object.entries(root);
      const mapEntries = entries.filter(
        ([, v]) => isPlainObject(v) && (Array.isArray(v.routes) || Array.isArray(v.r))
      );
      if (mapEntries.length > 0) {
        for (const [cid, val] of mapEntries) {
          companyEntries.push({ companyId: cid, ...(val as Record<string, unknown>) });
        }
      }
    }
  }
  return companyEntries;
}

/**
 * Parses compact JSON output containing 3 candidate routes per company from Pass 1 or Pass 2.
 * Tolerates markdown code fences, comments, trailing commas, unquoted keys, smart quotes,
 * truncated JSON (auto-close + per-company salvage), and missing/partial companies.
 */
export function parseBatchCandidateRoutes(
  rawText: string,
  batch: readonly AiCompanyState[],
  defaultRouteIds: readonly string[] = ['A', 'B', 'C']
): ParsedBatchRoutesResult {
  const byCompanyId = new Map<string, RawCandidateRoute[]>();
  const thoughtsByCompanyId = new Map<string, string>();
  const warnings: string[] = [];
  const validIds = new Set(batch.map((c) => c.id));
  const idByLower = new Map(batch.map((c) => [c.id.toLowerCase(), c.id]));
  const idByNameLower = new Map(batch.map((c) => [c.name.trim().toLowerCase(), c.id]));

  const resolveBatchCompanyId = (raw: string): string | null => {
    if (validIds.has(raw)) return raw;
    const byLower = idByLower.get(raw.toLowerCase());
    if (byLower) return byLower;
    const byName = idByNameLower.get(raw.toLowerCase());
    if (byName) return byName;
    return null;
  };

  const candidates = extractJsonCandidates(rawText);
  if (candidates.length === 0) {
    warnings.push('No JSON payload found in model output; using live baseline plots for all batch companies.');
    return { byCompanyId, thoughtsByCompanyId, warnings };
  }

  let companyEntries: unknown[] = [];
  let lastError = 'Invalid JSON';
  let wasRepaired = false;

  for (const cand of candidates) {
    const attempt = tryParseJsonWithRepairs(cand);
    if (attempt.value !== undefined) {
      const entries = extractCompanyEntriesFromParsed(attempt.value);
      if (entries.length > 0) {
        companyEntries = entries;
        wasRepaired = attempt.repaired;
        break;
      }
    } else if (attempt.error) {
      lastError = attempt.error;
    }
  }

  // Fallback: salvage every complete company object individually from malformed/truncated text
  if (companyEntries.length === 0) {
    const salvaged = salvageCompanyEntriesFromText(rawText);
    if (salvaged.length > 0) {
      companyEntries = salvaged;
      warnings.push(
        `Recovered ${salvaged.length}/${batch.length} company route block(s) from partially malformed JSON (${lastError}).`
      );
    } else {
      warnings.push(
        `Failed to parse candidate routes JSON (${lastError}); using baseline fallbacks.`
      );
      return { byCompanyId, thoughtsByCompanyId, warnings };
    }
  } else if (wasRepaired) {
    warnings.push('Auto-repaired minor JSON formatting issue (trailing comma, comment, unquoted key, or truncation).');
  }

  for (const entry of companyEntries) {
    if (!isPlainObject(entry)) continue;
    let o: Record<string, unknown> = entry;
    const readCid = (obj: Record<string, unknown>): string => {
      const candidate =
        obj.companyId ??
        obj.company_id ??
        obj.cid ??
        obj.id ??
        (typeof obj.company === 'string' || typeof obj.company === 'number' ? obj.company : undefined) ??
        obj.companyName ??
        obj.name;
      return candidate !== undefined && candidate !== null ? String(candidate).trim() : '';
    };

    let rawCid = readCid(o);
    if (!rawCid) {
      // Unwrap nested `{ company: { ... } }` wrapper
      if (isPlainObject(o.company)) {
        o = o.company;
        rawCid = readCid(o);
      } else {
        // Unwrap single-key map `{ verdant: { routes: [...] } }`
        const keys = Object.keys(o);
        if (keys.length === 1) {
          const singleKey = keys[0];
          const singleVal = o[singleKey];
          if (isPlainObject(singleVal) && (Array.isArray(singleVal.routes) || Array.isArray(singleVal.r))) {
            rawCid = singleKey.trim();
            o = singleVal;
          } else if (Array.isArray(singleVal)) {
            rawCid = singleKey.trim();
            o = { routes: singleVal };
          }
        }
      }
    }

    if (!rawCid) {
      warnings.push(`Skipped a route entry missing companyId (keys: ${Object.keys(entry).join(', ')}).`);
      continue;
    }
    const matchedCid = resolveBatchCompanyId(rawCid);
    if (!matchedCid) {
      warnings.push(`Ignored route entry for out-of-batch companyId "${rawCid}".`);
      continue;
    }
    const rawThought = o.thought ?? o.th ?? o.thoughts ?? o.thinking ?? o.reasoning ?? o.note;
    if (typeof rawThought === 'string' && rawThought.trim()) {
      thoughtsByCompanyId.set(matchedCid, rawThought.trim());
    }
    const rawRoutes = Array.isArray(o.routes) ? o.routes : Array.isArray(o.r) ? o.r : [];
    const seenRouteIds = new Set<string>();
    const routes: RawCandidateRoute[] = [];
    const maxRoutes = Math.max(1, defaultRouteIds.length);
    for (let i = 0; i < rawRoutes.length; i++) {
      const parsedRoute = parseRouteEntry(rawRoutes[i], defaultRouteIds[i] ?? `R${i + 1}`, warnings, matchedCid);
      if (!parsedRoute) continue;
      const normId = parsedRoute.id.trim().toUpperCase();
      if (seenRouteIds.has(normId)) {
        warnings.push(
          `Company "${matchedCid}" emitted duplicate route ID "${parsedRoute.id}"; kept first occurrence and dropped duplicate.`
        );
        continue;
      }
      if (routes.length >= maxRoutes) {
        warnings.push(
          `Company "${matchedCid}" emitted extra route "${parsedRoute.id}" beyond ${maxRoutes}-route limit (possible cross-company splice); dropped.`
        );
        continue;
      }
      seenRouteIds.add(normId);
      routes.push(parsedRoute);
    }
    if (routes.length === 0) {
      warnings.push(`Company "${matchedCid}" returned 0 valid routes; using live baseline fallback.`);
      continue;
    }
    if (routes.length < 3) {
      warnings.push(`Company "${matchedCid}" returned only ${routes.length}/3 routes.`);
    }
    byCompanyId.set(matchedCid, routes);
  }

  for (const co of batch) {
    if (!byCompanyId.has(co.id)) {
      warnings.push(`Company "${co.id}" (${co.name}) omitted from JSON; simulated live baseline plots.`);
    }
  }

  return { byCompanyId, thoughtsByCompanyId, warnings };
}

/**
 * Builds a baseline route from ALL live plots of a company (never sliced).
 */
export function buildBaselineRouteFromCompany(
  company: AiCompanyState,
  routeId = 'BASE',
  label = 'Current Live Plots',
  rationale = 'Fallback baseline derived directly from current live campus plots.'
): RawCandidateRoute {
  const buildings: RawCandidateRouteBuilding[] = [];
  for (const plot of company.plots) {
    if (!plot.buildingType) continue;
    const def = BUILDINGS[plot.buildingType];
    if (!def) continue;
    let targetItemId: ResourceId | undefined;
    let quality = 0;
    let hours = 24;
    if (def.isRetail || def.category === 'Sales') {
      targetItemId = plot.retail?.itemId ?? def.sellsItems?.[0];
      quality = plot.retail?.quality ?? 0;
    } else if (plot.production) {
      targetItemId = plot.production.outputId;
      quality = plot.production.quality ?? 0;
    } else if (plot.productionQueue && plot.productionQueue.length > 0) {
      targetItemId = plot.productionQueue[0].outputId;
      quality = plot.productionQueue[0].quality ?? 0;
    } else if (def.recipes.length > 0) {
      const preferred = def.recipes.find((r) => company.preferredItems.includes(r.outputId));
      targetItemId = (preferred ?? def.recipes[0]).outputId;
      quality = company.qualityUnlocks[targetItemId] ?? 0;
      hours = plot.construction ? Math.max(0, 24 - 4) : 16;
    }
    buildings.push({
      plotIndex: plot.index,
      buildingType: plot.buildingType,
      level: Math.max(1, plot.level),
      ...(targetItemId ? { targetItemId } : {}),
      stageRole: def.isRetail || def.category === 'Sales' ? 'retail' : def.category === 'Research' ? 'research' : 'output',
      quality: targetItemId ? sanitizeItemQuality(targetItemId, quality) : 0,
      hours,
    });
  }
  return {
    id: routeId,
    label,
    rationale,
    buildings,
    plannedActions: 'Maintain existing production lines',
    cashImpactEst: 0,
  };
}

const NON_PRODUCTION_SERVICE_BUILDINGS = new Set<string>(['bank', 'academy']);

export function isNonProductionBuilding(buildingType: BuildingType): boolean {
  const def = BUILDINGS[buildingType];
  if (!def) return false;
  if (RECREATION_BUILDINGS.has(buildingType) || NON_PRODUCTION_SERVICE_BUILDINGS.has(buildingType)) {
    return true;
  }
  return def.recipes.length === 0 && !def.isRetail && def.category !== 'Sales';
}

function toRosterBuildings(
  rawBuildings: readonly RawCandidateRouteBuilding[],
  warnings?: string[],
  ctx?: string,
  qualityUnlocks?: Partial<Record<ResourceId, number>>
): { rosterBuildings: RosterBuilding[]; totalIdleHours: number; activeHoursByIdx: number[] } {
  const rosterBuildings: RosterBuilding[] = [];
  const activeHoursByIdx: number[] = [];
  let totalIdleHours = 0;

  for (const raw of rawBuildings) {
    const bt = raw.buildingType as BuildingType;
    const def = BUILDINGS[bt];
    if (!def) continue;

    const hours = raw.hours !== undefined ? clamp(raw.hours, 0, 24) : 24;
    const isRetail = Boolean(def.isRetail || def.category === 'Sales');
    const isNursery = bt === 'forest_nursery';
    const nonProd = isNonProductionBuilding(bt);
    let targetItemId = raw.targetItemId as ResourceId | undefined;
    const intentionallyIdledNoItem = !nonProd && hours === 0 && !targetItemId;

    if (nonProd || intentionallyIdledNoItem) {
      targetItemId = undefined;
    } else if (isRetail) {
      if (!targetItemId || !def.sellsItems?.includes(targetItemId)) {
        const fallback = def.sellsItems?.[0];
        if (warnings && fallback) {
          warnings.push(
            `${ctx ? `${ctx}: ` : ''}${bt} had invalid/missing retail item "${raw.targetItemId ?? '(none)'}"; substituted "${fallback}".`
          );
        }
        targetItemId = fallback;
      }
    } else if (def.recipes.length > 0) {
      if (!targetItemId || !def.recipes.some((r) => r.outputId === targetItemId)) {
        const fallback = def.recipes[0].outputId;
        if (warnings && fallback) {
          warnings.push(
            `${ctx ? `${ctx}: ` : ''}${bt} had invalid/missing targetItemId "${raw.targetItemId ?? '(none)'}"; substituted "${fallback}".`
          );
        }
        targetItemId = fallback;
      }
    }

    const level = clamp(Math.round(raw.level ?? 1), 1, 30);
    const rawQ = raw.quality ?? 0;
    const safeQ = rawQ > 12 || rawQ < 0 ? 0 : rawQ;
    let quality = !nonProd && targetItemId ? sanitizeItemQuality(targetItemId, safeQ) : 0;
    if (qualityUnlocks && !nonProd && !isRetail && !isNursery && targetItemId && quality > 0) {
      const unlockedQ = sanitizeItemQuality(targetItemId, qualityUnlocks[targetItemId] ?? 0);
      if (quality > unlockedQ) {
        if (warnings) {
          warnings.push(
            `${ctx ? `${ctx}: ` : ''}${bt} (${targetItemId}) requested Q${quality} above unlocked Q${unlockedQ}; simulated at Q${unlockedQ}.`
          );
        }
        quality = unlockedQ;
      }
    }
    const stageRole = normalizeStageRole(raw.stageRole, bt);
    if (!nonProd && hours < 24) totalIdleHours += 24 - hours;

    const rb: RosterBuilding = {
      buildingType: bt,
      level,
      ...(targetItemId ? { targetItemId } : {}),
      stageRole,
      quality,
      activeHours: hours,
    };
    const stats = nonProd || !targetItemId ? { dailyOutput: 0 } : computeBuildingDailyStats(rb);
    rb.dailyOutput = Math.round(stats.dailyOutput);
    rosterBuildings.push(rb);
    activeHoursByIdx.push(hours);
  }

  return { rosterBuildings, totalIdleHours, activeHoursByIdx };
}

function getEffectiveRetailDailyUnits(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  buildings: readonly RosterBuilding[],
  retailMult: number
): number {
  let total = 0;
  const spot = getSpotPrice(s, itemId, quality);
  const unitPrice = spot * 1.05;
  for (const b of buildings) {
    const def = BUILDINGS[b.buildingType];
    if (!def || (!def.isRetail && def.category !== 'Sales')) continue;
    if (b.targetItemId !== itemId) continue;
    const perHr = estimateRetailUnitsPerHour(s, b.level, itemId, quality, unitPrice) * Math.max(0.25, retailMult);
    total += perHr * 24;
  }
  return total;
}

/**
 * Deterministically simulates a single candidate route using the exact Companies-tab
 * `computeCompanyItemFlows` and `deriveCompanyTags` functions plus live prices & phase multipliers.
 */
export function simulateCandidateRoute(
  s: GameState,
  company: AiCompanyState,
  rawRoute: RawCandidateRoute,
  warnings?: string[]
): Omit<AiSimulatedRouteTrace, 'isBest'> {
  const ctx = `${company.id}/${rawRoute.id}`;
  const { rosterBuildings, totalIdleHours, activeHoursByIdx } = toRosterBuildings(
    rawRoute.buildings,
    warnings,
    ctx,
    company.qualityUnlocks
  );
  // Exclude idled buildings (activeHours <= 0) from material flows so idling unprofitable plots accurately saves costs & stops deficits
  const activeRosterBuildings = rosterBuildings.filter((_, i) => (activeHoursByIdx[i] ?? 24) > 0);
  const derived = deriveCompanyTags(activeRosterBuildings);
  const { itemFlows, buyingTags, sellingTags, buyingOffers, sellingOffers } = derived;

  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const prodMult = Math.max(0.25, phaseMeta.prodMult ?? 1);
  const retailMult = Math.max(0.25, phaseMeta.retailMult ?? 1);
  const aoPct = getAiAoPct(company);
  const robotCount = company.plots.filter((p) => p.hasRobots).length;
  const robotRatio = company.plots.length > 0 ? robotCount / company.plots.length : 0;

  // Compute daily wages across all buildings in the simulated route
  let wage24h = 0;
  for (let i = 0; i < rosterBuildings.length; i++) {
    const b = rosterBuildings[i];
    const def = BUILDINGS[b.buildingType];
    if (!def) continue;
    const activeHrs = activeHoursByIdx[i] ?? 24;
    const robotMult = robotRatio >= 0.5 ? 0.97 : 1;
    wage24h += AVERAGE_SALARY * (def.salaryModifier ?? 1) * b.level * (1 + aoPct / 100) * robotMult * activeHrs;
  }

  let estRevenue24h = 0;
  let estInputCost24h = wage24h;
  const bottlenecks: string[] = [];
  let retailValueNeeded = 0;
  let retailValueSelf = 0;
  const producedByItem = new Map<string, number>();
  for (const f of itemFlows) {
    if (f.producedPerDay > 0) {
      producedByItem.set(f.itemId, (producedByItem.get(f.itemId) ?? 0) + f.producedPerDay);
    }
  }

  for (const f of itemFlows) {
    const q = sanitizeItemQuality(f.itemId, f.quality);
    const spot = Math.max(0.01, getSpotPrice(s, f.itemId, q));
    const qLabel = itemSupportsQuality(f.itemId) ? `:Q${q}` : '';

    if (f.status === 'surplus') {
      const feeFactor = NON_EXCHANGEABLE_ITEMS.has(f.itemId) ? 1 : 1 - EXCHANGE_MARKET_FEE_RATE;
      estRevenue24h += Math.max(0, f.netPerDay) * prodMult * spot * feeFactor;
      if (f.coveragePct !== null && f.coveragePct > 180) {
        bottlenecks.push(`Excess surplus: ${f.itemId}${qLabel} (${f.coveragePct}% cov, +${Math.round(f.netPerDay)}/d)`);
      }
    } else if (f.status === 'deficit') {
      const deficitQty = Math.abs(Math.min(0, f.netPerDay)) * prodMult;
      estInputCost24h += deficitQty * spot;
      bottlenecks.push(
        `Deficit: ${f.itemId}${qLabel} (${f.coveragePct ?? 0}% cov, -${Math.round(Math.abs(f.netPerDay))}/d)`
      );
    } else if (f.status === 'retail_buy') {
      const dailyUnits = getEffectiveRetailDailyUnits(s, f.itemId, q, activeRosterBuildings, retailMult);
      estRevenue24h += dailyUnits * spot * 1.05;
      estInputCost24h += dailyUnits * spot;
      const neededVal = dailyUnits * spot;
      const selfUnits = Math.min(dailyUnits, producedByItem.get(f.itemId) ?? 0);
      retailValueNeeded += neededVal;
      retailValueSelf += selfUnits * spot;
    }
  }

  const estNetProfit24h = Math.round(estRevenue24h - estInputCost24h);
  estRevenue24h = Math.round(estRevenue24h);
  estInputCost24h = Math.round(estInputCost24h);

  const strategy = getCompanyStrategyProfile(company);

  // Measure value-weighted self-sufficiency across consumed inputs; for retail-only routes, measure in-house supply of retail goods
  let totalInputValue = 0;
  let internalInputValue = 0;
  let severeDeficitCount = 0;
  for (const f of itemFlows) {
    if (f.status === 'retail_buy' || f.consumedPerDay <= 0) continue;
    const q = sanitizeItemQuality(f.itemId, f.quality);
    const spot = Math.max(0.01, getSpotPrice(s, f.itemId, q));
    const neededVal = f.consumedPerDay * spot;
    const selfVal = Math.min(f.consumedPerDay, Math.max(0, f.producedPerDay)) * spot;
    totalInputValue += neededVal;
    internalInputValue += selfVal;
    if (f.status === 'deficit' && (f.coveragePct ?? 0) === 0 && neededVal > Math.max(1000, estRevenue24h * 0.15)) {
      severeDeficitCount++;
    }
  }
  let selfSufficiencyPct: number;
  if (totalInputValue > 0) {
    selfSufficiencyPct = round1(clamp((internalInputValue / totalInputValue) * 100, 0, 100));
  } else if (retailValueNeeded > 0) {
    selfSufficiencyPct = round1(clamp((retailValueSelf / retailValueNeeded) * 100, 0, 100));
  } else {
    selfSufficiencyPct = 100;
  }

  const unusedPlots = Math.max(0, company.plots.length - rosterBuildings.length);
  const idlePenalty = Math.min(18, totalIdleHours * 0.35);
  const unusedPlotPenalty = Math.min(14, unusedPlots * 2);

  let cashPenalty = 0;
  const cashImpact = rawRoute.cashImpactEst ?? 0;
  if (cashImpact < 0) {
    const spend = Math.abs(cashImpact);
    if (spend > company.cash) {
      cashPenalty = 25;
      bottlenecks.push(`Cash overrun: est spend $${Math.round(spend)} exceeds cash $${Math.round(company.cash)}`);
    } else if (spend > company.cash * 0.85) {
      cashPenalty = 10;
      bottlenecks.push(`Tight cash buffer: est spend $${Math.round(spend)} >85% of cash`);
    }
  }

  if (totalIdleHours > 0) {
    bottlenecks.push(`Idle hours: ${round1(totalIdleHours)}h/24h unused across route plots`);
  }
  if (unusedPlots > 0) {
    bottlenecks.push(`Unassigned plots: ${unusedPlots} plot(s) left idle`);
  }

  // Non-saturating monotonic profit score (0-100): $0 or negative -> 0; log scale ensures
  // +$287,824/24h always scores strictly higher than +$178,754/24h instead of both clamping at 100.
  const marginPct = estRevenue24h > 0 ? (estNetProfit24h / estRevenue24h) * 100 : estNetProfit24h >= 0 ? 0 : -50;
  const profitScore =
    estNetProfit24h <= 0
      ? 0
      : round1(clamp((Math.log10(1 + estNetProfit24h / 500) / Math.log10(1 + 20_000)) * 100, 0, 100));

  // Independence score (0-100): reflects actual internal input coverage (including retail sourcing!)
  const independenceScore = round1(
    clamp(selfSufficiencyPct - severeDeficitCount * 6, 0, 100)
  );

  // Hard negative-profit rule: net-negative routes never earn independence credit and cap <= 15
  // For non-negative routes, scale independence credit by profitScore/100 so Self% never overrides weak profit.
  // Formula is strictly sibling-independent so identical Pass 2 clones always produce balanceScoreDelta === 0.
  let strategyScore = 0;
  if (rosterBuildings.length === 0) {
    strategyScore = 0;
    bottlenecks.push('No valid buildings in route');
  } else if (estNetProfit24h < 0) {
    strategyScore = clamp(15 - Math.min(15, Math.abs(marginPct) * 0.3), 0, 15);
    bottlenecks.push(`Negative net profit: -$${Math.abs(estNetProfit24h).toLocaleString()}/24h`);
  } else {
    const scaledIndScore = independenceScore * (profitScore / 100);
    strategyScore =
      profitScore * strategy.profitWeight +
      scaledIndScore * strategy.independenceWeight -
      idlePenalty -
      unusedPlotPenalty -
      cashPenalty;
  }
  const finalScore = round1(clamp(strategyScore, 0, 100));

  return {
    id: rawRoute.id,
    label: rawRoute.label,
    rationale: rawRoute.rationale,
    buildings: rosterBuildings,
    itemFlows,
    buyingTags,
    sellingTags,
    buyingOffers,
    sellingOffers,
    estRevenue24h,
    estInputCost24h,
    estNetProfit24h,
    balanceScore: finalScore,
    strategyScore: finalScore,
    profitScore,
    independenceScore,
    selfSufficiencyPct,
    bottlenecks,
    ...(rawRoute.plannedActions ? { plannedActions: rawRoute.plannedActions } : {}),
    ...(rawRoute.plannedUpgrades && rawRoute.plannedUpgrades.length > 0
      ? { plannedUpgrades: rawRoute.plannedUpgrades }
      : {}),
  };
}

/**
 * Detects cross-company B2B matches across a batch using each company's BEST simulated route.
 */
export function detectBatchB2BMatches(
  simulations: readonly AiCompanyRouteSimTrace[],
  maxMatches = 40
): AiBatchB2BMatch[] {
  const sellers: Array<{ companyId: string; itemId: string; quality: number; dailyQty: number }> = [];
  const buyers: Array<{ companyId: string; itemId: string; quality: number; acceptsHigherQuality: boolean; dailyQty: number }> = [];

  for (const sim of simulations) {
    const best = sim.routes.find((r) => r.isBest) ?? sim.routes[0];
    if (!best) continue;
    for (const offer of best.sellingOffers) {
      if (offer.dailyQty <= 0 || NON_EXCHANGEABLE_ITEMS.has(offer.itemId)) continue;
      sellers.push({
        companyId: sim.companyId,
        itemId: offer.itemId,
        quality: sanitizeItemQuality(offer.itemId, offer.quality),
        dailyQty: offer.dailyQty,
      });
    }
    for (const offer of best.buyingOffers) {
      if (offer.dailyQty <= 0 || NON_EXCHANGEABLE_ITEMS.has(offer.itemId)) continue;
      buyers.push({
        companyId: sim.companyId,
        itemId: offer.itemId,
        quality: sanitizeItemQuality(offer.itemId, offer.quality),
        acceptsHigherQuality: offer.acceptsHigherQuality,
        dailyQty: offer.dailyQty,
      });
    }
  }

  const seen = new Set<string>();
  const matches: AiBatchB2BMatch[] = [];
  for (const sOffer of sellers) {
    for (const bOffer of buyers) {
      if (sOffer.companyId === bOffer.companyId) continue;
      if (sOffer.itemId !== bOffer.itemId) continue;
      const qCompatible = bOffer.acceptsHigherQuality
        ? sOffer.quality >= bOffer.quality
        : sOffer.quality === bOffer.quality;
      if (!qCompatible) continue;
      const dailyQty = Math.round(Math.min(sOffer.dailyQty, bOffer.dailyQty));
      if (dailyQty <= 0) continue;
      const key = `${sOffer.companyId}->${bOffer.companyId}:${sOffer.itemId}:Q${sOffer.quality}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({
        sellerId: sOffer.companyId,
        buyerId: bOffer.companyId,
        itemId: sOffer.itemId,
        dailyQty,
        quality: sOffer.quality,
      });
    }
  }

  matches.sort((a, b) => b.dailyQty - a.dailyQty || a.itemId.localeCompare(b.itemId));
  return matches.slice(0, maxMatches);
}

function resolvePatchedRoute(
  company: AiCompanyState,
  rawRoute: RawCandidateRoute,
  pass1Routes?: readonly AiSimulatedRouteTrace[],
  warnings?: string[],
  ctx?: string
): RawCandidateRoute {
  if (!rawRoute.baseRouteId && rawRoute.buildings.length > 0) return rawRoute;
  if (!pass1Routes || pass1Routes.length === 0) {
    if (rawRoute.buildings.length > 0) return rawRoute;
    return buildBaselineRouteFromCompany(company, rawRoute.id, rawRoute.label, rawRoute.rationale);
  }
  const baseSim =
    (rawRoute.baseRouteId
      ? pass1Routes.find((r) => r.id.toLowerCase() === rawRoute.baseRouteId!.toLowerCase())
      : undefined) ??
    pass1Routes.find((r) => r.isBest) ??
    pass1Routes[0];
  if (!baseSim) return rawRoute;

  const removeSet = new Set(rawRoute.patchRemovePlots ?? []);
  const patched: RawCandidateRouteBuilding[] = baseSim.buildings
    .map((b, idx) => ({
      plotIndex: idx,
      buildingType: b.buildingType,
      level: b.level,
      ...(b.targetItemId ? { targetItemId: b.targetItemId } : {}),
      ...(b.stageRole ? { stageRole: b.stageRole } : {}),
      ...(b.quality !== undefined ? { quality: b.quality } : {}),
      hours: b.activeHours ?? 24,
    }))
    .filter((b) => b.plotIndex === undefined || !removeSet.has(b.plotIndex));

  const changes = rawRoute.patchChanges ?? (rawRoute.baseRouteId ? rawRoute.buildings : []);
  for (const ch of changes) {
    if (ch.plotIndex !== undefined) {
      const existingIdx = patched.findIndex((b) => b.plotIndex === ch.plotIndex);
      if (existingIdx >= 0) {
        const existing = patched[existingIdx];
        if (existing.buildingType !== ch.buildingType) {
          if (warnings) {
            warnings.push(
              `${ctx ? `${ctx}: ` : ''}Rejected patch on plot ${ch.plotIndex} replacing ${existing.buildingType} with different buildingType "${ch.buildingType}" (possible cross-company splice).`
            );
          }
          continue;
        }
        patched[existingIdx] = {
          ...ch,
          hours: ch.hours !== undefined ? ch.hours : (existing.hours ?? 24),
        };
        continue;
      }
    }
    patched.push(ch);
  }
  return {
    ...rawRoute,
    buildings: patched,
  };
}

/**
 * Simulates all parsed candidate routes for every company in the batch, chooses each company's
 * BEST route using that company's own strategy weights (profit vs self-independence),
 * optionally resolves Pass 2 patch routes and computes Pass 2 deltas vs Pass 1's BEST route.
 */
export function simulateBatchRoutes(
  s: GameState,
  batch: readonly AiCompanyState[],
  parsedByCompanyId: Map<string, RawCandidateRoute[]>,
  opts?: {
    pass1BestByCompanyId?: Map<string, AiSimulatedRouteTrace>;
    pass1RoutesByCompanyId?: Map<string, readonly AiSimulatedRouteTrace[]>;
    thoughtsByCompanyId?: Map<string, string>;
    fallbackRouteId?: string;
  }
): SimulateBatchRoutesResult {
  const simulations: AiCompanyRouteSimTrace[] = [];
  const warnings: string[] = [];

  for (const co of batch) {
    const strategy = getCompanyStrategyProfile(co);
    const parsedRoutes = parsedByCompanyId.get(co.id) ?? [];
    const planSource: AiCompanyRouteSimTrace['planSource'] =
      parsedRoutes.length >= 3 ? 'ai' : parsedRoutes.length > 0 ? 'partial' : 'fallback';

    let rawRoutes = parsedRoutes;
    if (rawRoutes.length === 0) {
      rawRoutes = [buildBaselineRouteFromCompany(co, opts?.fallbackRouteId ?? 'BASE')];
    }

    const p1Routes = opts?.pass1RoutesByCompanyId?.get(co.id);
    const isPass2 = Boolean(p1Routes && p1Routes.length > 0);
    if (
      isPass2 &&
      planSource !== 'fallback' &&
      rawRoutes.length > 0 &&
      rawRoutes.every((rr) => !rr.hasExplicitLayout)
    ) {
      warnings.push(
        `${co.name} (${co.id}): Pass 2 submitted bare route stubs with 0 buildings and 0 changes across all ${rawRoutes.length} routes.`
      );
    }

    const resolvedRoutes = rawRoutes.map((rr) =>
      rr.baseRouteId || rr.buildings.length === 0
        ? resolvePatchedRoute(co, rr, p1Routes, warnings, `${co.id}/${rr.id}`)
        : rr
    );

    const simulated: AiSimulatedRouteTrace[] = resolvedRoutes.map((rr) => ({
      ...simulateCandidateRoute(s, co, rr, warnings),
      isBest: false,
    }));

    // Keep balanceScore/strategyScore strictly on the consistent absolute scale across Pass 1 and Pass 2
    // so spread === 0 (identical routes) never creates an artificial negative balanceScoreDelta vs Pass 1.
    if (planSource !== 'fallback' && simulated.length >= 2) {
      const bySig = new Map<string, string[]>();
      for (const r of simulated) {
        const sig = [...r.buildings]
          .map(
            (b) =>
              `${b.buildingType}@L${b.level}:${b.targetItemId ?? '-'}:Q${b.quality ?? 0}:${b.activeHours ?? 24}:${b.stageRole ?? '-'}`
          )
          .sort()
          .join('|');
        const list = bySig.get(sig) ?? [];
        list.push(r.id);
        bySig.set(sig, list);
      }
      const dupGroups = [...bySig.values()].filter((ids) => ids.length >= 2);
      if (dupGroups.length > 0) {
        const phaseLabel = isPass2 ? 'Pass 2' : 'Pass 1';
        if (bySig.size === 1) {
          warnings.push(
            `${co.name} (${co.id}): ${phaseLabel} routes (${simulated.map((r) => r.id).join('/')}) resolved to identical building assignments and target items.`
          );
        } else {
          const pairs = dupGroups.map((ids) => ids.join(' === ')).join(', ');
          warnings.push(
            `${co.name} (${co.id}): ${phaseLabel} contains duplicate route(s) (${pairs}) with identical building assignments and target items.`
          );
        }
      }
    }

    // Pick BEST route:
    // 1) Strictly prefer non-negative net profit (>= 0) over any loss-making route.
    // 2) Never sacrifice major daily profit (>= 25% AND >= $10,000/24h gap) purely for higher Self%.
    // 3) Otherwise pick highest pure strategy-weighted balanceScore, tie-break by estNetProfit24h.
    // Note: balanceScore remains strictly sibling-independent so identical Pass 2 clones have balanceScoreDelta === 0.
    let bestIdx = 0;
    for (let i = 1; i < simulated.length; i++) {
      const cand = simulated[i];
      const curr = simulated[bestIdx];
      const candNeg = cand.estNetProfit24h < 0;
      const currNeg = curr.estNetProfit24h < 0;
      if (currNeg && !candNeg) {
        bestIdx = i;
        continue;
      }
      if (!currNeg && candNeg) continue;
      if (!candNeg && !currNeg) {
        const profitDiff = cand.estNetProfit24h - curr.estNetProfit24h;
        if (profitDiff >= 10_000 && cand.estNetProfit24h >= curr.estNetProfit24h * 1.25) {
          bestIdx = i;
          continue;
        }
        if (-profitDiff >= 10_000 && curr.estNetProfit24h >= cand.estNetProfit24h * 1.25) {
          continue;
        }
      }
      if (
        cand.balanceScore > curr.balanceScore ||
        (cand.balanceScore === curr.balanceScore && cand.estNetProfit24h > curr.estNetProfit24h)
      ) {
        bestIdx = i;
      }
    }

    // Hard guarantee: NO company may ever choose a winning plan with negative total net profit (< $0).
    // If all candidates are negative, greedily idle the worst-performing building(s) until net >= $0.
    if (simulated[bestIdx].estNetProfit24h < 0) {
      const baseRaw = resolvedRoutes[bestIdx];
      let repairedBuildings = baseRaw.buildings.map((b) => ({ ...b }));
      let idledCount = 0;
      for (let guard = 0; guard < repairedBuildings.length; guard++) {
        const testSim = simulateCandidateRoute(s, co, {
          ...baseRaw,
          id: `${baseRaw.id}_SAFE`,
          label: `${baseRaw.label} (Break-Even Guard)`,
          buildings: repairedBuildings,
        });
        if (testSim.estNetProfit24h >= 0) break;
        // Find the active building whose idling yields the highest net profit
        let bestDropIdx = -1;
        let bestDropProfit = testSim.estNetProfit24h;
        for (let bIdx = 0; bIdx < repairedBuildings.length; bIdx++) {
          if ((repairedBuildings[bIdx].hours ?? 24) <= 0) continue;
          const trial = repairedBuildings.map((b, k) => (k === bIdx ? { ...b, hours: 0 } : b));
          const trialSim = simulateCandidateRoute(s, co, {
            ...baseRaw,
            id: `${baseRaw.id}_SAFE`,
            buildings: trial,
          });
          if (trialSim.estNetProfit24h > bestDropProfit) {
            bestDropProfit = trialSim.estNetProfit24h;
            bestDropIdx = bIdx;
          }
        }
        if (bestDropIdx < 0) break;
        repairedBuildings[bestDropIdx] = { ...repairedBuildings[bestDropIdx], hours: 0 };
        idledCount++;
      }
      const repairedSim = simulateCandidateRoute(s, co, {
        ...baseRaw,
        id: `${baseRaw.id}_SAFE`,
        label: 'Profit Guard (Unprofitable Plots Idled)',
        rationale: `Auto-idled ${idledCount} unprofitable plot(s) to guarantee non-negative daily net profit.`,
        buildings: repairedBuildings,
      });
      if (repairedSim.estNetProfit24h < 0) {
        // Ultimate safety floor: idle every plot to guarantee $0/24h (never negative)
        const allIdleSim = simulateCandidateRoute(s, co, {
          ...baseRaw,
          id: `${baseRaw.id}_IDLE`,
          label: 'All Plots Idled (Break-Even)',
          rationale: 'All candidate routes were unprofitable at live prices; idled campus to prevent losses.',
          buildings: repairedBuildings.map((b) => ({ ...b, hours: 0 })),
        });
        allIdleSim.bottlenecks.push('Auto-idled all plots to enforce non-negative net profit.');
        simulated.push({ ...allIdleSim, isBest: false });
        bestIdx = simulated.length - 1;
      } else {
        repairedSim.bottlenecks.push(`Auto-idled ${idledCount} unprofitable plot(s) to prevent negative net profit.`);
        simulated.push({ ...repairedSim, isBest: false });
        bestIdx = simulated.length - 1;
      }
      warnings.push(
        `${co.name} (${co.id}): All submitted routes had negative net profit; auto-repaired winning plan (${simulated[bestIdx].id}) to $${simulated[bestIdx].estNetProfit24h.toLocaleString()}/24h.`
      );
    }

    const p1Best = opts?.pass1BestByCompanyId?.get(co.id);
    if (p1Best && isPass2 && planSource !== 'fallback') {
      const allowedDip =
        p1Best.estNetProfit24h > 0 ? Math.max(2_500, Math.round(p1Best.estNetProfit24h * 0.05)) : 0;
      const minAllowedProfit = p1Best.estNetProfit24h - allowedDip;
      if (simulated[bestIdx].estNetProfit24h < minAllowedProfit) {
        // First look for another Pass 2 route that stays within the small allowed profit dip
        let altIdx = -1;
        for (let i = 0; i < simulated.length; i++) {
          if (simulated[i].estNetProfit24h < minAllowedProfit) continue;
          if (simulated[i].estNetProfit24h < 0) continue;
          if (
            altIdx < 0 ||
            simulated[i].balanceScore > simulated[altIdx].balanceScore ||
            (simulated[i].balanceScore === simulated[altIdx].balanceScore &&
              simulated[i].estNetProfit24h > simulated[altIdx].estNetProfit24h)
          ) {
            altIdx = i;
          }
        }
        const origBest = simulated[bestIdx];
        if (altIdx >= 0) {
          bestIdx = altIdx;
          warnings.push(
            `${co.name} (${co.id}): Pass 2 ${origBest.id} ($${origBest.estNetProfit24h.toLocaleString()}/24h) dropped significantly below Pass 1 ${p1Best.id} ($${p1Best.estNetProfit24h.toLocaleString()}/24h); selected ${simulated[bestIdx].id} ($${simulated[bestIdx].estNetProfit24h.toLocaleString()}/24h).`
          );
        } else {
          // No Pass 2 route preserves profit within tolerance: keep Pass 1 BEST intact
          const keepRaw: RawCandidateRoute = {
            id: `${p1Best.id}_KEEP`,
            label: `Keep ${p1Best.id} (Profit Guard)`,
            rationale: `Preserved Pass 1 ${p1Best.id} because Pass 2 routes dropped profit beyond the 5% / $2,500 tolerance.`,
            buildings: p1Best.buildings.map((b, idx) => ({
              plotIndex: idx,
              buildingType: b.buildingType,
              level: b.level,
              ...(b.targetItemId ? { targetItemId: b.targetItemId } : {}),
              ...(b.stageRole ? { stageRole: b.stageRole } : {}),
              ...(b.quality !== undefined ? { quality: b.quality } : {}),
              hours: b.activeHours ?? 24,
            })),
            ...(p1Best.plannedActions ? { plannedActions: p1Best.plannedActions } : {}),
            ...(p1Best.plannedUpgrades ? { plannedUpgrades: p1Best.plannedUpgrades } : {}),
          };
          const keepSim = simulateCandidateRoute(s, co, keepRaw);
          keepSim.bottlenecks.push(
            `Profit guard kept Pass 1 ${p1Best.id} to prevent drop from $${p1Best.estNetProfit24h.toLocaleString()} to $${origBest.estNetProfit24h.toLocaleString()}/24h.`
          );
          simulated.push({ ...keepSim, isBest: false });
          bestIdx = simulated.length - 1;
          warnings.push(
            `${co.name} (${co.id}): Pass 2 ${origBest.id} ($${origBest.estNetProfit24h.toLocaleString()}/24h) dropped significantly below Pass 1 ${p1Best.id} ($${p1Best.estNetProfit24h.toLocaleString()}/24h); kept ${keepRaw.id}.`
          );
        }
      }
    }

    simulated[bestIdx].isBest = true;
    const best = simulated[bestIdx];

    let deltaVsPass1Best: AiCompanyRouteSimTrace['deltaVsPass1Best'];
    if (p1Best) {
      const p1Deficits = p1Best.itemFlows.filter((f) => f.status === 'deficit').length;
      const p2Deficits = best.itemFlows.filter((f) => f.status === 'deficit').length;
      deltaVsPass1Best = {
        profit24hDelta: Math.round(best.estNetProfit24h - p1Best.estNetProfit24h),
        balanceScoreDelta: round2(best.balanceScore - p1Best.balanceScore),
        deficitsDelta: p2Deficits - p1Deficits,
      };
      if (
        planSource !== 'fallback' &&
        deltaVsPass1Best.profit24hDelta < -500 &&
        strategy.profitWeight >= 0.65
      ) {
        warnings.push(
          `${co.name} (${strategy.label}): Pass 2 ${best.id} lowered profit by $${Math.abs(deltaVsPass1Best.profit24hDelta).toLocaleString()}/24h vs Pass 1 ${p1Best.id}.`
        );
      }
    }

    const baselineRaw = buildBaselineRouteFromCompany(
      co,
      'LIVE',
      'Current Production Line',
      'Simulated snapshot of live campus plots before this AI run.'
    );
    const baselineRoute: AiSimulatedRouteTrace = {
      ...simulateCandidateRoute(s, co, baselineRaw),
      isBest: false,
    };
    const liveDeficits = baselineRoute.itemFlows.filter((f) => f.status === 'deficit').length;
    const bestDeficitsForLive = best.itemFlows.filter((f) => f.status === 'deficit').length;
    const deltaVsLive: AiCompanyRouteSimTrace['deltaVsLive'] = {
      profit24hDelta: Math.round(best.estNetProfit24h - baselineRoute.estNetProfit24h),
      rev24hDelta: Math.round(best.estRevenue24h - baselineRoute.estRevenue24h),
      cost24hDelta: Math.round(best.estInputCost24h - baselineRoute.estInputCost24h),
      balanceScoreDelta: round2(best.balanceScore - baselineRoute.balanceScore),
      deficitsDelta: bestDeficitsForLive - liveDeficits,
    };

    const companyThought = opts?.thoughtsByCompanyId?.get(co.id);
    simulations.push({
      companyId: co.id,
      companyName: co.name,
      ...(companyThought ? { companyThought } : {}),
      strategy,
      planSource,
      routes: simulated,
      bestRouteId: best.id,
      baselineRoute,
      deltaVsLive,
      ...(deltaVsPass1Best ? { deltaVsPass1Best } : {}),
    });
  }

  const b2bMatches = detectBatchB2BMatches(simulations);
  return { simulations, b2bMatches, warnings };
}
