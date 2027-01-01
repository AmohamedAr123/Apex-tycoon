import {
  AVERAGE_SALARY,
  BUILDINGS,
  ECONOMY_PHASE_META,
  EXCHANGE_MARKET_FEE_RATE,
  NON_EXCHANGEABLE_ITEMS,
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
  plannedActions?: string;
  cashImpactEst?: number;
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
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase() as RosterStageRole;
    if (VALID_STAGE_ROLES.has(clean)) return clean;
  }
  const def = BUILDINGS[buildingType];
  if (!def) return 'output';
  if (def.isRetail || def.category === 'Sales') return 'retail';
  if (def.category === 'Research') return 'research';
  return 'output';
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
      (s.includes('"companies"') ? 4 : 0) + (s.includes('"routes"') ? 2 : 0) + (s.includes('companyId') ? 1 : 0);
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
 * Salvages individual complete `{ "companyId": ..., "routes": [...] }` objects from malformed/truncated JSON
 * so one bad character near the end never wipes out the rest of the batch.
 */
function salvageCompanyEntriesFromText(rawText: string): unknown[] {
  const sanitized = sanitizeJsonString(rawText);
  const salvaged: unknown[] = [];
  const keyRe = /"(?:companyId|cid)"\s*:/g;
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

function parseBuildingEntry(raw: unknown): RawCandidateRouteBuilding | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const buildingType = String(o.buildingType ?? o.bldg ?? o.t ?? '').trim();
  if (!buildingType || !BUILDINGS[buildingType as BuildingType]) return null;
  const plotIndex =
    o.plotIndex !== undefined
      ? Math.floor(toFiniteNumber(o.plotIndex, -1))
      : o.plot !== undefined
      ? Math.floor(toFiniteNumber(o.plot, -1))
      : undefined;
  const level = Math.max(1, Math.min(30, Math.round(toFiniteNumber(o.level ?? o.lv, 1))));
  const targetItemRaw = o.targetItemId ?? o.item ?? o.out;
  const targetItemId =
    typeof targetItemRaw === 'string' && targetItemRaw.trim() ? targetItemRaw.trim() : undefined;
  const stageRoleRaw = o.stageRole ?? o.role;
  const stageRole = typeof stageRoleRaw === 'string' ? stageRoleRaw.trim() : undefined;
  const quality =
    o.quality !== undefined || o.q !== undefined
      ? clamp(Math.floor(toFiniteNumber(o.quality ?? o.q, 0)), 0, 12)
      : undefined;
  const hours =
    o.hours !== undefined || o.hrs !== undefined
      ? clamp(toFiniteNumber(o.hours ?? o.hrs, 24), 0, 24)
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

function parseRouteEntry(raw: unknown, fallbackId: string): RawCandidateRoute | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? fallbackId).trim() || fallbackId;
  const label = String(o.label ?? o.lbl ?? `Route ${id}`).trim() || `Route ${id}`;
  const rationale = String(o.rationale ?? o.rat ?? '').trim();
  const rawBuildings = Array.isArray(o.buildings)
    ? o.buildings
    : Array.isArray(o.bldgs)
    ? o.bldgs
    : [];
  const buildings = rawBuildings
    .map(parseBuildingEntry)
    .filter((b): b is RawCandidateRouteBuilding => b !== null);
  const plannedActionsRaw = o.plannedActions ?? o.act ?? o.actions;
  const plannedActions =
    typeof plannedActionsRaw === 'string'
      ? plannedActionsRaw.trim()
      : Array.isArray(plannedActionsRaw)
      ? plannedActionsRaw.map((x) => String(x)).join('; ')
      : undefined;
  const cashRaw = o.cashImpactEst ?? o.cashDelta ?? o.cash;
  const cashImpactEst = cashRaw !== undefined ? toFiniteNumber(cashRaw, 0) : undefined;

  return {
    id,
    label,
    rationale,
    buildings,
    ...(plannedActions ? { plannedActions } : {}),
    ...(cashImpactEst !== undefined ? { cashImpactEst } : {}),
  };
}

function extractCompanyEntriesFromParsed(parsed: unknown): unknown[] {
  const companyEntries: unknown[] = [];
  if (Array.isArray(parsed)) {
    companyEntries.push(...parsed);
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root.companies)) {
      companyEntries.push(...root.companies);
    } else if (Array.isArray(root.results)) {
      companyEntries.push(...root.results);
    } else if (root.routesByCompany && typeof root.routesByCompany === 'object') {
      for (const [cid, routes] of Object.entries(root.routesByCompany as Record<string, unknown>)) {
        companyEntries.push({ companyId: cid, routes });
      }
    } else if (Array.isArray(root.routes) && (root.companyId !== undefined || root.id !== undefined)) {
      companyEntries.push(root);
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
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    const rawCid = String(o.companyId ?? o.cid ?? o.id ?? '').trim();
    if (!rawCid) {
      warnings.push('Skipped a route entry missing companyId.');
      continue;
    }
    if (!validIds.has(rawCid)) {
      warnings.push(`Ignored route entry for out-of-batch companyId "${rawCid}".`);
      continue;
    }
    const rawThought = o.thought ?? o.thoughts ?? o.thinking ?? o.reasoning ?? o.note;
    if (typeof rawThought === 'string' && rawThought.trim()) {
      thoughtsByCompanyId.set(rawCid, rawThought.trim());
    }
    const rawRoutes = Array.isArray(o.routes) ? o.routes : Array.isArray(o.r) ? o.r : [];
    const routes: RawCandidateRoute[] = [];
    for (let i = 0; i < rawRoutes.length; i++) {
      const parsedRoute = parseRouteEntry(rawRoutes[i], defaultRouteIds[i] ?? `R${i + 1}`);
      if (parsedRoute) routes.push(parsedRoute);
    }
    if (routes.length === 0) {
      warnings.push(`Company "${rawCid}" returned 0 valid routes; using live baseline fallback.`);
      continue;
    }
    if (routes.length < 3) {
      warnings.push(`Company "${rawCid}" returned only ${routes.length}/3 routes.`);
    }
    byCompanyId.set(rawCid, routes);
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

function toRosterBuildings(
  rawBuildings: readonly RawCandidateRouteBuilding[]
): { rosterBuildings: RosterBuilding[]; totalIdleHours: number; activeHoursByIdx: number[] } {
  const rosterBuildings: RosterBuilding[] = [];
  const activeHoursByIdx: number[] = [];
  let totalIdleHours = 0;

  for (const raw of rawBuildings) {
    const bt = raw.buildingType as BuildingType;
    const def = BUILDINGS[bt];
    if (!def) continue;

    let targetItemId = raw.targetItemId as ResourceId | undefined;
    if (def.isRetail || def.category === 'Sales') {
      if (!targetItemId || !def.sellsItems?.includes(targetItemId)) {
        targetItemId = def.sellsItems?.[0];
      }
    } else if (def.recipes.length > 0) {
      if (!targetItemId || !def.recipes.some((r) => r.outputId === targetItemId)) {
        targetItemId = def.recipes[0].outputId;
      }
    }

    const level = clamp(Math.round(raw.level ?? 1), 1, 30);
    const quality = targetItemId ? sanitizeItemQuality(targetItemId, raw.quality ?? 0) : 0;
    const stageRole = normalizeStageRole(raw.stageRole, bt);
    const hours = raw.hours !== undefined ? clamp(raw.hours, 0, 24) : 24;
    if (hours < 24) totalIdleHours += 24 - hours;

    const rb: RosterBuilding = {
      buildingType: bt,
      level,
      ...(targetItemId ? { targetItemId } : {}),
      stageRole,
      quality,
    };
    const stats = computeBuildingDailyStats(rb);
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
  rawRoute: RawCandidateRoute
): Omit<AiSimulatedRouteTrace, 'isBest'> {
  const { rosterBuildings, totalIdleHours, activeHoursByIdx } = toRosterBuildings(rawRoute.buildings);
  const derived = deriveCompanyTags(rosterBuildings);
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
      const dailyUnits = getEffectiveRetailDailyUnits(s, f.itemId, q, rosterBuildings, retailMult);
      estRevenue24h += dailyUnits * spot * 1.05;
      estInputCost24h += dailyUnits * spot;
    }
  }

  const estNetProfit24h = Math.round(estRevenue24h - estInputCost24h);
  estRevenue24h = Math.round(estRevenue24h);
  estInputCost24h = Math.round(estInputCost24h);

  // Score route balance (reward 85-145% internal coverage, penalize deficits/surpluses/idle/cash overrun)
  const balancedCount = itemFlows.filter((f) => f.status === 'balanced').length;
  const deficitCount = itemFlows.filter((f) => f.status === 'deficit').length;
  const zeroCovDeficits = itemFlows.filter((f) => f.status === 'deficit' && (f.coveragePct ?? 0) === 0).length;
  const excessiveSurpluses = itemFlows.filter((f) => f.status === 'surplus' && f.coveragePct !== null && f.coveragePct > 180).length;
  const unusedPlots = Math.max(0, company.plots.length - rosterBuildings.length);

  let balanceScore = 60;
  balanceScore += Math.min(28, balancedCount * 8);
  balanceScore -= Math.min(35, deficitCount * 6 + zeroCovDeficits * 3);
  balanceScore -= Math.min(18, excessiveSurpluses * 4);
  balanceScore -= Math.min(15, totalIdleHours * 0.4);
  balanceScore -= Math.min(12, unusedPlots * 2);

  if (totalIdleHours > 0) {
    bottlenecks.push(`Idle hours: ${round1(totalIdleHours)}h/24h unused across route plots`);
  }
  if (unusedPlots > 0) {
    bottlenecks.push(`Unassigned plots: ${unusedPlots} plot(s) left idle`);
  }

  const cashImpact = rawRoute.cashImpactEst ?? 0;
  if (cashImpact < 0) {
    const spend = Math.abs(cashImpact);
    if (spend > company.cash) {
      balanceScore -= 25;
      bottlenecks.push(`Cash overrun: est spend $${Math.round(spend)} exceeds cash $${Math.round(company.cash)}`);
    } else if (spend > company.cash * 0.85) {
      balanceScore -= 12;
      bottlenecks.push(`Tight cash buffer: est spend $${Math.round(spend)} >85% of cash`);
    }
  }

  if (rosterBuildings.length === 0) {
    balanceScore = 0;
    bottlenecks.push('No valid buildings in route');
  } else {
    balanceScore += clamp(estNetProfit24h / 2500, -10, 12);
  }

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
    balanceScore: round1(clamp(balanceScore, 0, 100)),
    bottlenecks,
    ...(rawRoute.plannedActions ? { plannedActions: rawRoute.plannedActions } : {}),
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

/**
 * Simulates all parsed candidate routes for every company in the batch, chooses each company's
 * BEST route, optionally computes Pass 2 deltas vs Pass 1's BEST route, and detects B2B matches.
 */
export function simulateBatchRoutes(
  s: GameState,
  batch: readonly AiCompanyState[],
  parsedByCompanyId: Map<string, RawCandidateRoute[]>,
  opts?: {
    pass1BestByCompanyId?: Map<string, AiSimulatedRouteTrace>;
    thoughtsByCompanyId?: Map<string, string>;
    fallbackRouteId?: string;
  }
): SimulateBatchRoutesResult {
  const simulations: AiCompanyRouteSimTrace[] = [];
  const warnings: string[] = [];

  for (const co of batch) {
    let rawRoutes = parsedByCompanyId.get(co.id) ?? [];
    if (rawRoutes.length === 0) {
      rawRoutes = [buildBaselineRouteFromCompany(co, opts?.fallbackRouteId ?? 'BASE')];
    }

    const simulated: AiSimulatedRouteTrace[] = rawRoutes.map((rr) => ({
      ...simulateCandidateRoute(s, co, rr),
      isBest: false,
    }));

    // Pick BEST route: highest balanceScore, tie-break by estNetProfit24h
    let bestIdx = 0;
    for (let i = 1; i < simulated.length; i++) {
      const cand = simulated[i];
      const curr = simulated[bestIdx];
      if (
        cand.balanceScore > curr.balanceScore ||
        (cand.balanceScore === curr.balanceScore && cand.estNetProfit24h > curr.estNetProfit24h)
      ) {
        bestIdx = i;
      }
    }
    simulated[bestIdx].isBest = true;
    const best = simulated[bestIdx];

    let deltaVsPass1Best: AiCompanyRouteSimTrace['deltaVsPass1Best'];
    const p1Best = opts?.pass1BestByCompanyId?.get(co.id);
    if (p1Best) {
      const p1Deficits = p1Best.itemFlows.filter((f) => f.status === 'deficit').length;
      const p2Deficits = best.itemFlows.filter((f) => f.status === 'deficit').length;
      deltaVsPass1Best = {
        profit24hDelta: Math.round(best.estNetProfit24h - p1Best.estNetProfit24h),
        balanceScoreDelta: round2(best.balanceScore - p1Best.balanceScore),
        deficitsDelta: p2Deficits - p1Deficits,
      };
    }

    const companyThought = opts?.thoughtsByCompanyId?.get(co.id);
    simulations.push({
      companyId: co.id,
      companyName: co.name,
      ...(companyThought ? { companyThought } : {}),
      routes: simulated,
      bestRouteId: best.id,
      ...(deltaVsPass1Best ? { deltaVsPass1Best } : {}),
    });
  }

  const b2bMatches = detectBatchB2BMatches(simulations);
  return { simulations, b2bMatches, warnings };
}
