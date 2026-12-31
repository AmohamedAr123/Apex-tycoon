import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import {
  BUILDING_LIST,
  BUILDINGS,
  RECREATION_BUILDINGS,
  RESOURCES,
  itemSupportsQuality,
} from '../data/catalog';
import {
  getBuildingVisualTier,
  getConstructionBreakdown,
  getEffectiveAoPct,
  getEffectiveHourlyWage,
  getEffectiveProductionSpeed,
  getMaxQueueHours,
  getNextSlotBoostCost,
  getRequiredRobotsCount,
  getRobotInstallRemainingMs,
  getStockQty,
  hasEnoughBoosts,
  hasEnoughCash,
  xpForNextLevel,
} from '../sim/engine';
import type { BuildingCategory, GameState, PlotState, ProductionRecipe } from '../types';
import type { ActiveModal, UiDraft } from './render';

export function isMobileMode(s: GameState): boolean {
  return Boolean(s.settings?.qol?.mobileMode);
}

function esc(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ParsedMobileProdInput {
  valid: boolean;
  mode: 'units' | 'time';
  units: number;
  hours: number;
  capped: boolean;
  summary: string;
}

function fmtShortHmLocal(hours: number): string {
  const totalMins = Math.max(1, Math.round(hours * 60));
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * Parses either a unit count (e.g. "30", "500") or a duration string
 * (e.g. "30m", "2hr", "1h30m", "01:30", "max") for the mobile producing tab.
 */
export function parseMobileSmartProdInput(
  raw: string,
  ratePerHr: number,
  maxQueueHrs: number
): ParsedMobileProdInput {
  const safeRate = Math.max(0.01, ratePerHr);
  const maxUnits = Math.max(1, Math.floor(safeRate * maxQueueHrs));
  const text = (raw ?? '').trim().toLowerCase();

  if (!text) {
    return {
      valid: false,
      mode: 'units',
      units: 0,
      hours: 0,
      capped: false,
      summary: 'Enter qty (e.g. 30) or time (e.g. 30m, 2hr, 1h30m, max)',
    };
  }

  if (text === 'max' || text === 'full' || text === 'cap') {
    return {
      valid: true,
      mode: 'time',
      units: maxUnits,
      hours: maxQueueHrs,
      capped: false,
      summary: `Max queue · ${maxUnits.toLocaleString()} units (${fmtShortHmLocal(maxQueueHrs)})`,
    };
  }

  const cleanNum = text.replace(/,/g, '').replace(/\s*(u|unit|units|pcs|x)$/i, '');
  if (/^\d+(?:\.\d+)?$/.test(cleanNum)) {
    const val = Number(cleanNum);
    if (!Number.isFinite(val) || val <= 0) {
      return { valid: false, mode: 'units', units: 0, hours: 0, capped: false, summary: 'Enter a number greater than 0' };
    }
    const reqUnits = Math.max(1, Math.round(val));
    const capped = reqUnits > maxUnits;
    const units = Math.min(maxUnits, reqUnits);
    const hours = units / safeRate;
    return {
      valid: true,
      mode: 'units',
      units,
      hours,
      capped,
      summary: capped
        ? `Capped to ${units.toLocaleString()} units (~${fmtShortHmLocal(hours)}, max ${maxQueueHrs}h)`
        : `${units.toLocaleString()} units · ~${fmtShortHmLocal(hours)}`,
    };
  }

  const colonMatch = text.match(/^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    const sec = Number(colonMatch[3] ?? 0);
    const rawHrs = h + m / 60 + sec / 3600;
    if (rawHrs > 0) {
      const capped = rawHrs > maxQueueHrs;
      const hours = Math.min(maxQueueHrs, rawHrs);
      const units = Math.max(1, Math.floor(safeRate * hours));
      return {
        valid: true,
        mode: 'time',
        units,
        hours,
        capped,
        summary: capped
          ? `Capped to ${fmtShortHmLocal(hours)} (~${units.toLocaleString()} units, max ${maxQueueHrs}h)`
          : `${fmtShortHmLocal(hours)} · ~${units.toLocaleString()} units`,
      };
    }
  }

  const tokenRegex = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)/g;
  let totalHrs = 0;
  let matchedAny = false;
  let leftover = text.replace(/[\s,]+/g, '');
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(text)) !== null) {
    matchedAny = true;
    const n = Number(m[1]);
    const unit = m[2];
    if (unit.startsWith('d')) totalHrs += n * 24;
    else if (unit.startsWith('h')) totalHrs += n;
    else if (unit.startsWith('m')) totalHrs += n / 60;
    else if (unit.startsWith('s')) totalHrs += n / 3600;
    leftover = leftover.replace(m[0].replace(/\s+/g, ''), '');
  }

  if (matchedAny && leftover.length === 0 && totalHrs > 0) {
    const capped = totalHrs > maxQueueHrs;
    const hours = Math.min(maxQueueHrs, totalHrs);
    const units = Math.max(1, Math.floor(safeRate * hours));
    return {
      valid: true,
      mode: 'time',
      units,
      hours,
      capped,
      summary: capped
        ? `Capped to ${fmtShortHmLocal(hours)} (~${units.toLocaleString()} units, max ${maxQueueHrs}h)`
        : `${fmtShortHmLocal(hours)} · ~${units.toLocaleString()} units`,
    };
  }

  return {
    valid: false,
    mode: 'units',
    units: 0,
    hours: 0,
    capped: false,
    summary: 'Try a number (30) or time (30m, 2hr, 1h30m, 01:30, max)',
  };
}

export function computeMaxProducibleUnits(
  s: GameState,
  rec: ProductionRecipe,
  reqInputQ: number,
  ratePerHr: number,
  hourlyWage: number,
  maxQueueHrs: number
): { units: number; hours: number; limiter: 'time' | 'input' | 'cash'; limiterName?: string } {
  const safeRate = Math.max(0.01, ratePerHr);
  const maxByQueue = Math.max(0, Math.floor(safeRate * maxQueueHrs));
  let best = maxByQueue;
  let limiter: 'time' | 'input' | 'cash' = 'time';
  let limiterName: string | undefined;

  for (const inp of rec.inputs) {
    const perUnit = inp.qty / Math.max(0.01, rec.outputQty);
    if (perUnit > 0) {
      const have = Math.max(0, getStockQty(s, inp.itemId, reqInputQ));
      const maxForInp = Math.floor(have / perUnit);
      if (maxForInp < best) {
        best = maxForInp;
        limiter = 'input';
        limiterName = RESOURCES[inp.itemId]?.name ?? inp.itemId;
      }
    }
  }

  if (!s.devMode && hourlyWage > 0) {
    const maxByCash = Math.floor((Math.max(0, s.cash) * safeRate) / hourlyWage);
    if (maxByCash < best) {
      best = maxByCash;
      limiter = 'cash';
      limiterName = 'Cash';
    }
  }

  return {
    units: Math.max(0, best),
    hours: Math.max(0, best) / safeRate,
    limiter,
    limiterName,
  };
}

export function computeMobileProdCalc(
  s: GameState,
  plot: PlotState,
  rec: ProductionRecipe,
  rawInput: string,
  requestedQuality = 0
): {
  parsed: ParsedMobileProdInput;
  targetUnits: number;
  batches: number;
  wageCost: number;
  hasAllInputs: boolean;
  canProduce: boolean;
  useQ: number;
  reqInputQ: number;
  ratePerHr: number;
  hourlyWage: number;
  maxQueueHrs: number;
  maxUnits: number;
  maxLimiter: 'time' | 'input' | 'cash';
  maxLimiterName?: string;
  missingByItem: Record<string, boolean>;
} {
  const levelScale = Math.max(1, plot.level);
  const hourlyWage = getEffectiveHourlyWage(s, plot);
  const effSpeed = getEffectiveProductionSpeed(s, plot, rec.outputId);
  const ratePerHr = (rec.outputQty / Math.max(0.05, rec.hoursPerBatch)) * levelScale * effSpeed;
  const maxQueueHrs = getMaxQueueHours(s.playerLevel);
  const useQ = itemSupportsQuality(rec.outputId)
    ? Math.min(requestedQuality, s.qualityUnlocks[rec.outputId] ?? 0)
    : 0;
  const reqInputQ = useQ >= 1 ? useQ - 1 : 0;

  const maxCalc = computeMaxProducibleUnits(s, rec, reqInputQ, ratePerHr, hourlyWage, maxQueueHrs);
  const trimmed = (rawInput ?? '').trim().toLowerCase();
  let parsed: ParsedMobileProdInput;
  if (trimmed === 'max' || trimmed === 'full' || trimmed === 'cap') {
    if (maxCalc.units > 0) {
      const limText =
        maxCalc.limiter === 'input'
          ? ` (limited by ${maxCalc.limiterName})`
          : maxCalc.limiter === 'cash'
            ? ' (limited by cash)'
            : ` (${maxQueueHrs}h max time)`;
      parsed = {
        valid: true,
        mode: 'units',
        units: maxCalc.units,
        hours: maxCalc.hours,
        capped: maxCalc.limiter !== 'time',
        summary: `Max · ${maxCalc.units.toLocaleString()} units (~${fmtShortHmLocal(maxCalc.hours)})${limText}`,
      };
    } else {
      const limText =
        maxCalc.limiter === 'input'
          ? `need ${maxCalc.limiterName}`
          : maxCalc.limiter === 'cash'
            ? 'insufficient cash'
            : '0 available';
      parsed = {
        valid: false,
        mode: 'units',
        units: 0,
        hours: 0,
        capped: true,
        summary: `Max · 0 units (${limText})`,
      };
    }
  } else {
    parsed = parseMobileSmartProdInput(rawInput, ratePerHr, maxQueueHrs);
  }

  const targetUnits = parsed.valid && parsed.units > 0 ? parsed.units : 0;
  const batchRatio = targetUnits / Math.max(0.01, rec.outputQty);
  const batches = Math.max(1, Math.round(batchRatio));
  const estHours = targetUnits / Math.max(0.01, ratePerHr);
  const wageCost = targetUnits > 0 ? Math.max(1, Math.round(hourlyWage * estHours)) : 0;

  let hasAllInputs = true;
  const missingByItem: Record<string, boolean> = {};
  for (const inp of rec.inputs) {
    const need = targetUnits > 0 ? Math.max(1, Math.ceil(inp.qty * batchRatio)) : 0;
    const have = getStockQty(s, inp.itemId, reqInputQ);
    const lacking = targetUnits > 0 && have < need;
    missingByItem[inp.itemId] = lacking;
    if (lacking) hasAllInputs = false;
  }

  const canProduce = targetUnits > 0 && hasAllInputs && hasEnoughCash(s, wageCost);
  return {
    parsed,
    targetUnits,
    batches,
    wageCost,
    hasAllInputs,
    canProduce,
    useQ,
    reqInputQ,
    ratePerHr,
    hourlyWage,
    maxQueueHrs,
    maxUnits: maxCalc.units,
    maxLimiter: maxCalc.limiter,
    maxLimiterName: maxCalc.limiterName,
    missingByItem,
  };
}

export function renderMobileProdGoRowHtml(
  plotIndex: number,
  recipeId: string,
  useQ: number,
  batches: number,
  targetUnits: number,
  hasAllInputs: boolean,
  canProduce: boolean
): string {
  if (targetUnits <= 0) return '';
  return `
    <div class="mob-cfg-go-row">
      <button
        class="mob-cfg-go-btn"
        data-action="start-prod"
        data-plot="${plotIndex}"
        data-recipe="${recipeId}"
        data-quality="${useQ}"
        data-batches="${batches}"
        data-units="${targetUnits}"
        ${canProduce ? '' : 'disabled'}
      >
        PRODUCE ${targetUnits.toLocaleString()}
      </button>
      ${
        !hasAllInputs
          ? `<button class="mob-time-btn" style="padding:0 12px;" data-action="restock-prod" data-plot="${plotIndex}" data-recipe="${recipeId}" data-batches="${batches}">Buy Inputs</button>`
          : ''
      }
    </div>
  `;
}

function fmtMoney(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
  if (abs >= 100) return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
  return `${sign}$${abs.toFixed(abs % 1 === 0 ? 0 : 2)}`;
}

function fmtShortUnitPrice(n: number): string {
  if (n >= 100) return `$${Math.round(n).toLocaleString('en-US')}`;
  if (n >= 10) return `$${n.toFixed(1)}`;
  return `$${n.toFixed(2)}`;
}

function fmtCompactQty(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}m`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString('en-US');
}

function fmtRelativeHoursAgo(hoursAgo: number): string {
  const mins = Math.max(0, Math.round(hoursAgo * 60));
  if (mins < 1) return 'just now';
  if (mins === 1) return '1 minute ago';
  if (mins < 60) return `${mins} minutes ago`;
  const hrs = Math.round(hoursAgo);
  if (hrs === 1) return '1 hour ago';
  if (hrs < 24) return `${hrs} hours ago`;
  const days = Math.round(hoursAgo / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

function fmtDowntimeFinish(hours: number): string {
  const totalMins = Math.max(1, Math.round(hours * 60));
  const durLabel =
    totalMins < 60
      ? `${totalMins}m`
      : totalMins % 60 === 0
        ? `${totalMins / 60}h`
        : `${Math.floor(totalMins / 60)}h ${totalMins % 60}m`;
  const finishes = new Date(Date.now() + totalMins * 60_000);
  const timeStr = finishes.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const dateStr = `${finishes.getMonth() + 1}/${finishes.getDate()}/${String(finishes.getFullYear()).slice(-2)}`;
  return `downtime ${durLabel}, finishes: ${timeStr}, ${dateStr}`;
}

function fmtRemaining(hrs: number): string {
  const totalSec = Math.max(0, Math.ceil(hrs * 3600));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMins = Math.floor(totalSec / 60);
  if (totalMins < 10) {
    const remSec = totalSec % 60;
    return remSec > 0 ? `${totalMins}m ${remSec}s` : `${totalMins}m`;
  }
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function updateMobileInspectorBarsInPlace(inspEl: HTMLElement, s: GameState, plotIndex: number): void {
  const plot = s.plots[plotIndex] ?? s.plots[0];
  if (!plot) return;

  if (plot.construction) {
    const cj = plot.construction;
    const pct = Math.min(100, Math.max(0, (cj.hoursElapsed / Math.max(0.01, cj.hoursTotal)) * 100));
    const rem = Math.max(0, cj.hoursTotal - cj.hoursElapsed);
    const boostCost = Math.max(1, Math.ceil(rem * 2));
    const bar = inspEl.querySelector('#insp-const-bar') as HTMLElement | null;
    const eta = inspEl.querySelector('#insp-const-eta');
    const rush = inspEl.querySelector('#insp-const-rush-cost');
    if (bar) bar.style.width = `${pct.toFixed(2)}%`;
    if (eta) eta.textContent = fmtRemaining(rem);
    if (rush && !s.devMode) rush.textContent = `★ ${boostCost}`;
  } else if (plot.robotInstall) {
    const ri = plot.robotInstall;
    const remMs = getRobotInstallRemainingMs(s, plot);
    const pct = Math.min(100, Math.max(0, ((ri.totalMs - remMs) / Math.max(1, ri.totalMs)) * 100));
    const bar = inspEl.querySelector('#insp-robot-install-bar') as HTMLElement | null;
    const eta = inspEl.querySelector('#insp-robot-install-eta');
    if (bar) bar.style.width = `${pct.toFixed(2)}%`;
    if (eta) eta.textContent = fmtRemaining(remMs / 3_600_000);
  } else if (plot.production) {
    const ord = plot.production;
    const effSpeed = getEffectiveProductionSpeed(s, plot, ord.outputId);
    const rawPct = ((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100;
    const pct = Math.min(100, Math.max(0, rawPct));
    const pctInt = Math.round(pct);
    const remHrs = Math.max(0, ((ord.batchesTotal - ord.batchesDone) * ord.hoursPerBatch - ord.hoursElapsed) / Math.max(0.1, effSpeed));
    const boostCost = Math.max(1, Math.ceil(remHrs * 1.5));
    const bar = inspEl.querySelector('#insp-prod-bar') as HTMLElement | null;
    const eta = inspEl.querySelector('#insp-prod-eta');
    const pctEl = inspEl.querySelector('#insp-prod-pct');
    const rush = inspEl.querySelector('#insp-prod-rush-cost');
    if (bar) bar.style.width = `${pct.toFixed(2)}%`;
    if (eta) eta.textContent = fmtRemaining(remHrs);
    if (pctEl) pctEl.textContent = `${pctInt}%`;
    if (rush && !s.devMode) rush.textContent = `★ ${boostCost}`;
  } else if (plot.retail) {
    const r = plot.retail;
    const total = Math.max(1, r.qtyRemaining + r.qtySold);
    const pct = Math.min(100, Math.max(0, (r.qtySold / total) * 100));
    const bar = inspEl.querySelector('#insp-retail-bar') as HTMLElement | null;
    const soldEl = inspEl.querySelector('#insp-retail-sold');
    if (bar) bar.style.width = `${pct.toFixed(2)}%`;
    if (soldEl) soldEl.textContent = `${r.qtySold} / ${total}`;
  }
}

function boxStackIconSvg(size = 15): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="7" y="3" width="10" height="8" rx="1"/><rect x="2" y="12" width="9" height="8" rx="1"/><rect x="13" y="12" width="9" height="8" rx="1"/><line x1="12" y1="3" x2="12" y2="6"/><line x1="6.5" y1="12" x2="6.5" y2="15"/><line x1="17.5" y1="12" x2="17.5" y2="15"/></svg>`;
}

function matrixIconSvg(): string {
  // Green pixel realm/status icon matching Screenshots 1–7 top-right corner
  return `<svg width="30" height="30" viewBox="0 0 5 5" aria-hidden="true">
    <rect x="0" y="0" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="4.12" y="0" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="0" y="1.03" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="4.12" y="1.03" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="0" y="2.06" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="2.06" y="2.06" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="4.12" y="2.06" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="1.03" y="3.09" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="2.06" y="3.09" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="3.09" y="3.09" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="0" y="4.12" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="2.06" y="4.12" width="0.88" height="0.88" fill="#67c71e"/>
    <rect x="4.12" y="4.12" width="0.88" height="0.88" fill="#67c71e"/>
  </svg>`;
}

export function renderMobileTopbarHtml(s: GameState): string {
  const xpNeed = xpForNextLevel(s.playerLevel);
  const xpPct = Math.min(100, Math.round((s.playerXp / Math.max(1, xpNeed)) * 100));
  const unreadNews = Math.max(0, s.newsFeed.length - s.notificationsRead);
  const isDev = Boolean(s.devMode);
  const cashLabel = isDev ? '$∞' : fmtMoney(s.cash);
  const boostLabel = isDev ? '∞' : `${s.simBoosts}`;
  return `
    <div class="mob-tb-row">
      <div class="mob-tb-left">
        <button class="mob-tb-hamburger" data-action="toggle-drawer" aria-label="Menu">
          <span></span><span></span><span></span>
        </button>
      </div>
      <div class="mob-tb-right">
        <button class="mob-tb-pill-icon" data-action="jump-hq" data-sub="achievements" aria-label="Achievements" title="Achievements">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M19 4h-2V3H7v1H5a1 1 0 0 0-1 1v2c0 2.76 2.24 5 5 5h.17A5.01 5.01 0 0 0 11 14.9V18H8v2h8v-2h-3v-3.1A5.01 5.01 0 0 0 14.83 12H15c2.76 0 5-2.24 5-5V5a1 1 0 0 0-1-1zM6 7V6h1v3.87A3 3 0 0 1 6 7zm12 0a3 3 0 0 1-1 2.87V6h1v1z"/></svg>
        </button>
        <button class="mob-tb-pill-icon ${unreadNews === 0 ? 'muted' : ''}" data-action="select-tab" data-tab="chat" aria-label="Notifications" title="Notifications">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span id="tb-unread">${unreadNews}</span>
        </button>
        <div class="mob-tb-fin">
          <button class="mob-tb-cash" data-action="jump-hq" data-sub="accounting" title="Cash Balance">
            <span id="tb-cash">${cashLabel}</span>
          </button>
          <div class="mob-tb-subrow">
            <button class="mob-tb-boosts" data-action="toggle-dev-mode" title="Sim Boosts (tap to toggle Dev)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="#1580d6"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg>
              <span id="tb-boosts">${boostLabel}</span>
            </button>
            <button class="mob-tb-level" data-action="jump-hq" data-sub="overview" title="Company Level & XP">
              <span id="tb-mob-lvl">${s.playerLevel} (${xpPct}%)</span>
            </button>
          </div>
        </div>
        <button class="mob-tb-matrix-btn" data-action="toggle-mobile-mode" title="Switch back to Desktop Mode" aria-label="Switch to Desktop Mode">
          ${matrixIconSvg()}
        </button>
      </div>
    </div>
  `;
}

export function renderMobileNavbarHtml(s: GameState): string {
  const isSearchActive = s.selectedTab === 'encyclopedia' || s.selectedTab === 'library';
  const tabs: Array<{ id: string; label: string; active: boolean; action: string; tab: string; svg: string }> = [
    {
      id: 'map',
      label: 'Map',
      active: s.selectedTab === 'map',
      action: 'mob-nav-map',
      tab: 'map',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3L3 5.5v15L9 18l6 3 6-2.5v-15L15 6 9 3zm0 2.24l5 2.5v11.02l-5-2.5V5.24z"/></svg>`,
    },
    {
      id: 'warehouse',
      label: 'Warehouse',
      active: s.selectedTab === 'warehouse',
      action: 'select-tab',
      tab: 'warehouse',
      svg: boxStackIconSvg(24),
    },
    {
      id: 'search',
      label: 'Search',
      active: isSearchActive,
      action: 'select-tab',
      tab: 'encyclopedia',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>`,
    },
    {
      id: 'chat',
      label: 'Chat',
      active: s.selectedTab === 'chat',
      action: 'select-tab',
      tab: 'chat',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 5h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="M10 15v1a2 2 0 0 0 2 2h4l4 3v-3h0a2 2 0 0 0 2-2v-5a2 2 0 0 0-2-2h-2"/></svg>`,
    },
    {
      id: 'exchange',
      label: 'Exchange',
      active: s.selectedTab === 'market',
      action: 'select-tab',
      tab: 'market',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="9" x2="19" y2="9"/><polyline points="15 5 19 9 15 13"/><line x1="19" y1="15" x2="5" y2="15"/><polyline points="9 11 5 15 9 19"/></svg>`,
    },
  ];

  return tabs
    .map(
      (t) => `
      <button class="mob-nav-tab ${t.active ? 'active' : ''}" data-action="${t.action}" data-tab="${t.tab}">
        ${t.svg}
        <span>${t.label}</span>
      </button>
    `
    )
    .join('');
}

export function renderMobileDrawerHtml(s: GameState): string {
  const row = (icon: string, label: string, attrs: string, active = false, meta = '') => `
    <button class="mob-drawer-item ${active ? 'active' : ''}" ${attrs}>
      ${icon}
      <span>${label}</span>
      ${meta ? `<span class="mob-drawer-meta">${meta}</span>` : ''}
    </button>
  `;

  const icoMap = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3L3 5.5v15L9 18l6 3 6-2.5v-15L15 6 9 3zm0 2.24l5 2.5v11.02l-5-2.5V5.24z"/></svg>`;
  const icoBox = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="7" y="3" width="10" height="8" rx="1"/><rect x="2" y="12" width="9" height="8" rx="1"/><rect x="13" y="12" width="9" height="8" rx="1"/></svg>`;
  const icoSwap = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="9" x2="19" y2="9"/><polyline points="15 5 19 9 15 13"/><line x1="19" y1="15" x2="5" y2="15"/><polyline points="9 11 5 15 9 19"/></svg>`;
  const icoContract = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
  const icoGavel = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14.7 3.3l6 6-2 2-1.4-1.4-5.2 5.2 1.4 1.4-2 2-6-6 2-2 1.4 1.4 5.2-5.2-1.4-1.4 2-2zM3 19h10v2H3v-2z"/></svg>`;
  const icoExec = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="7" r="4"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/></svg>`;
  const icoHq = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-4h6v4"/></svg>`;
  const icoTrophy = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19 4h-2V3H7v1H5a1 1 0 0 0-1 1v2c0 2.76 2.24 5 5 5h.17A5.01 5.01 0 0 0 11 14.9V18H8v2h8v-2h-3v-3.1A5.01 5.01 0 0 0 14.83 12H15c2.76 0 5-2.24 5-5V5a1 1 0 0 0-1-1z"/></svg>`;
  const icoBook = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 6.04C10.5 5 8.5 4.5 6 4.5c-1.4 0-2.7.2-4 .6V19.6c1.3-.4 2.6-.6 4-.6 2.5 0 4.5.5 6 1.54 1.5-1.04 3.5-1.54 6-1.54 1.4 0 2.7.2 4 .6V5.1c-1.3-.4-2.6-.6-4-.6-2.5 0-4.5.5-6 1.54z"/></svg>`;
  const icoCap = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zm0 14.2L5 13.4V17c0 2.2 3.13 4 7 4s7-1.8 7-4v-3.6l-7 3.8z"/></svg>`;
  const icoCalc = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="10" y2="11"/><line x1="14" y1="11" x2="16" y2="11"/><line x1="8" y1="16" x2="10" y2="16"/><line x1="14" y1="16" x2="16" y2="16"/></svg>`;
  const icoFlask = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9.5V3"/></svg>`;
  const icoPulse = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`;
  const icoProfile = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 4a3 3 0 1 1-3 3 3 3 0 0 1 3-3zm0 13.2a7.2 7.2 0 0 1-6-3.22c.03-1.99 4-3.08 6-3.08s5.97 1.09 6 3.08a7.2 7.2 0 0 1-6 3.22z"/></svg>`;
  const icoGlobe = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><line x1="3" y1="12" x2="21" y2="12"/></svg>`;
  const icoSave = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`;
  const icoBolt = `<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  const icoGear = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.14 12.94a7.7 7.7 0 0 0 .06-.94 7.7 7.7 0 0 0-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.3 7.3 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.41h-3.84a.5.5 0 0 0-.5.41l-.36 2.54a7.3 7.3 0 0 0-1.62.94l-2.39-.96a.5.5 0 0 0-.59.22L2.74 8.87a.5.5 0 0 0 .12.61l2.03 1.58a7.7 7.7 0 0 0-.06.94 7.7 7.7 0 0 0 .06.94l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32a.5.5 0 0 0 .59.22l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54a.5.5 0 0 0 .5.41h3.84a.5.5 0 0 0 .5-.41l.36-2.54c.58-.24 1.12-.56 1.62-.94l2.39.96a.5.5 0 0 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61l-2.03-1.58zM12 15.6A3.6 3.6 0 1 1 15.6 12 3.6 3.6 0 0 1 12 15.6z"/></svg>`;
  const icoTheme = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  const icoDesktop = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`;

  return `
    <div class="drawer-backdrop" data-action="close-drawer"></div>
    <aside class="simco-drawer mob-drawer" aria-label="Mobile Navigation Drawer">
      <div class="mob-drawer-sec">GAME</div>
      ${row(icoMap, 'Map', 'data-action="mob-nav-map"', s.selectedTab === 'map')}
      ${row(icoBox, 'Warehouse', 'data-action="drawer-nav" data-tab="warehouse"', s.selectedTab === 'warehouse')}
      ${row(icoSwap, 'Exchange', 'data-action="drawer-nav" data-tab="market"', s.selectedTab === 'market')}
      ${row(icoContract, 'Contracts', 'data-action="drawer-nav" data-tab="contracts"', s.selectedTab === 'contracts')}
      ${row(icoHq, 'Headquarters', 'data-action="drawer-hq" data-sub="overview"', s.selectedTab === 'hq' && s.selectedHqSubTab !== 'achievements')}
      ${row(icoExec, 'Executives', 'data-action="drawer-nav" data-tab="executives"', s.selectedTab === 'executives')}
      ${row(icoGavel, 'Auctions & Gov', 'data-action="drawer-nav" data-tab="auctions"', s.selectedTab === 'auctions')}
      ${row(icoTrophy, 'Achievements', 'data-action="drawer-hq" data-sub="achievements"', s.selectedTab === 'hq' && s.selectedHqSubTab === 'achievements')}
      ${row(icoBook, 'Library', 'data-action="drawer-nav" data-tab="library"', s.selectedTab === 'library')}
      ${row(icoCap, 'Encyclopedia', 'data-action="drawer-nav" data-tab="encyclopedia"', s.selectedTab === 'encyclopedia')}
      ${row(icoExec, 'Companies (200)', 'data-action="open-roster-200"', false, '200')}
      ${row(icoCalc, 'Simulator', 'data-action="drawer-nav" data-tab="simulator"', s.selectedTab === 'simulator')}
      ${row(icoFlask, 'AI Testing Lab', 'data-action="drawer-nav" data-tab="ai_lab"', s.selectedTab === 'ai_lab')}
      ${row(icoPulse, 'Experimental', 'data-action="drawer-nav" data-tab="exchange_lab"', s.selectedTab === 'exchange_lab', 'EXP')}

      <div class="mob-drawer-divider"></div>
      <div class="mob-drawer-sec">ACCOUNT</div>
      ${row(icoProfile, 'Company Profile', 'data-action="drawer-nav" data-tab="profile"', s.selectedTab === 'profile')}
      ${row(icoGlobe, 'Realms', `data-action="switch-realm" data-realm="${s.realm === 0 ? 1 : 0}"`, false, `R${s.realm}`)}
      ${row(icoSave, 'Saves & New Start', 'data-action="open-saves-modal"', false)}
      ${row(icoBolt, 'Dev Mode', 'data-action="toggle-dev-mode"', Boolean(s.devMode), s.devMode ? 'ON ∞' : 'OFF')}
      ${row(icoGear, 'Settings', 'data-action="drawer-nav" data-tab="settings"', s.selectedTab === 'settings')}
      ${row(icoTheme, `Theme: ${s.theme === 'dark' ? 'Dark' : 'Light'}`, 'data-action="toggle-theme"', false)}
      ${row(icoDesktop, 'Desktop Mode', 'data-action="toggle-mobile-mode"', false)}
    </aside>
  `;
}

function findNextIdlePlot(s: GameState, currentPlotIndex: number): PlotState | null {
  const n = s.plots.length;
  for (let offset = 1; offset <= n; offset++) {
    const p = s.plots[(currentPlotIndex + offset) % n];
    if (!p?.buildingType) continue;
    const def = BUILDINGS[p.buildingType];
    if (!def) continue;
    if (p.construction || p.production || p.retail || p.robotInstall) continue;
    if (def.recipes.length > 0 || def.isRetail) return p;
  }
  return null;
}

function renderMobileRecentOutputs(s: GameState, plot: PlotState): string {
  const items = plot.recentOutputs ?? [];
  if (items.length === 0) return '';
  return `
    <div class="mob-recent-list">
      ${items
        .slice(0, 2)
        .map((entry) => {
          const res = RESOURCES[entry.itemId];
          const ago = Math.max(0, s.totalHours - entry.totalHours);
          return `
            <div class="mob-recent-bar">
              <img src="${getItemArtworkUrl(entry.itemId)}" alt="${res?.name ?? entry.itemId}" loading="lazy" />
              <div>
                <div class="mob-recent-time">${fmtRelativeHoursAgo(ago)}</div>
                <div class="mob-recent-item"><strong>${entry.qty.toLocaleString()}</strong> ${res?.name ?? entry.itemId}</div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderMobileProductGrid(s: GameState, plot: PlotState): string {
  const def = BUILDINGS[plot.buildingType ?? ''];
  if (!def || def.recipes.length === 0) return '';
  const levelScale = Math.max(1, plot.level);

  const tiles = def.recipes
    .map((rec) => {
      const out = RESOURCES[rec.outputId];
      if (!out) return '';
      const owned = Math.floor(getStockQty(s, rec.outputId));
      const rawBatch = Math.round(rec.outputQty * levelScale);
      const batch = plot.buildingType === 'launch_pad' ? Math.min(30, rawBatch) : rawBatch;
      const effSpeed = getEffectiveProductionSpeed(s, plot, rec.outputId);
      const ratePerHr = (rec.outputQty / Math.max(0.05, rec.hoursPerBatch)) * levelScale * effSpeed;
      const isOwned = owned > 0;
      const previewVal = isOwned ? Math.max(batch, Math.round(ratePerHr * 100)) : batch;
      return `
        <button class="mob-prod-tile ${isOwned ? 'owned' : ''}" data-action="mob-select-recipe" data-recipe="${rec.id}">
          <div class="mob-prod-tile-top">
            <div class="mob-prod-meta">
              ${isOwned ? `<span class="mob-prod-owned">${boxStackIconSvg(14)} ${fmtCompactQty(owned)}</span>` : ''}
              <span class="mob-prod-batch">+ ${fmtCompactQty(isOwned && owned > 50 ? Math.min(100_000, Math.round(ratePerHr * 112)) : previewVal)}</span>
            </div>
            <img class="mob-prod-art" src="${getItemArtworkUrl(rec.outputId)}" alt="${out.name}" loading="lazy" />
          </div>
          <div class="mob-prod-footer">${out.name}</div>
        </button>
      `;
    })
    .join('');

  return `
    <div class="mob-glass-card mob-prod-card">
      <div class="mob-prod-heading">SELECT A PRODUCT TO PRODUCE</div>
      <div class="mob-prod-grid">${tiles}</div>
    </div>
  `;
}

function renderMobileProductConfigurator(
  s: GameState,
  plot: PlotState,
  rec: ProductionRecipe,
  draft: UiDraft
): string {
  const def = BUILDINGS[plot.buildingType ?? ''];
  const out = RESOURCES[rec.outputId];
  if (!def || !out) return '';

  const currentStock = Math.floor(getStockQty(s, rec.outputId));
  const calc = computeMobileProdCalc(s, plot, rec, draft.mobileProdQty, draft.prodQuality);

  const inputsHtml = rec.inputs
    .map((inp) => {
      const perUnit = inp.qty / Math.max(0.01, rec.outputQty);
      const labelRatio = Number(perUnit.toFixed(perUnit >= 1 ? 1 : 2));
      const lacking = Boolean(calc.missingByItem[inp.itemId]);
      return `
        <span class="mob-cfg-inp-chip ${lacking ? 'missing' : ''}" data-mob-inp-id="${inp.itemId}">
          <span>${labelRatio}x</span>
          <img src="${getItemArtworkUrl(inp.itemId)}" alt="${RESOURCES[inp.itemId]?.name ?? inp.itemId}" />
        </span>
      `;
    })
    .join('');

  const qty1h = Math.max(1, Math.floor(calc.ratePerHr * 1));
  const qty2h = Math.max(1, Math.floor(calc.ratePerHr * 2));
  const qtyMax = calc.maxUnits;
  const safeVal = (draft.mobileProdQty ?? '').replace(/"/g, '&quot;');

  return `
    <div class="mob-glass-card" style="padding-bottom:14px;">
      <div class="mob-cfg-head">
        <button class="mob-cfg-back" data-action="mob-recipe-back" aria-label="Back to products">‹</button>
        <div class="mob-cfg-title">${out.name}</div>
        <div class="mob-cfg-icons">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style="opacity:0.65;"><path d="M12 2a4 4 0 0 1 4 4c0 1.95-1.4 3.58-3.25 3.93V21l-.75 1-.75-1V9.93A4.002 4.002 0 0 1 12 2z"/></svg>
          <button class="mob-q-help" data-action="enc-open-item" data-item="${rec.outputId}" style="border:none;cursor:pointer;" aria-label="Encyclopedia">?</button>
        </div>
      </div>

      <div class="mob-cfg-hero">
        <img src="${getItemArtworkUrl(rec.outputId)}" alt="${out.name}" />
      </div>

      <div class="mob-cfg-inputs">
        ${inputsHtml || `<span style="font-size:13px;color:#5c6166;">No inputs required</span>`}
      </div>

      <div class="mob-cfg-kpis">
        <div>
          <div class="mob-cfg-kpi-val">${calc.ratePerHr.toFixed(2)}/h</div>
          <div class="mob-cfg-kpi-lbl">Production</div>
        </div>
        <div>
          <div class="mob-cfg-kpi-val">${fmtMoney(calc.hourlyWage)}/h</div>
          <div class="mob-cfg-kpi-lbl">Wages</div>
        </div>
        <div>
          <div class="mob-cfg-kpi-val">${currentStock.toLocaleString()}</div>
          <div class="mob-cfg-kpi-lbl">Current stock</div>
        </div>
      </div>

      <div class="mob-cfg-band">
        <div class="mob-cfg-band-lbl">BY TIME</div>
        <div class="mob-time-row">
          <button class="mob-time-btn" data-action="mob-by-time" data-qty="${qty1h}" data-label="1h">1hr</button>
          <button class="mob-time-edit" data-action="mob-by-time" data-qty="${qty1h}" data-label="1h" aria-label="Set 1hr">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="mob-time-btn" data-action="mob-by-time" data-qty="${qty2h}" data-label="2h">2hr</button>
          <button class="mob-time-edit" data-action="mob-by-time" data-qty="${qty2h}" data-label="2h" aria-label="Set 2hr">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="mob-time-btn" data-action="mob-by-time" data-qty="${qtyMax}" data-label="max">MAX</button>
        </div>
      </div>

      <div class="mob-cfg-band">
        <div class="mob-qty-head">
          <span>QUANTITY OR TIME</span>
          <span class="mob-q-help" title="Type a quantity like 30 or a time like 30m, 2hr, 1h30m, 01:30, or max">?</span>
        </div>
        <div class="mob-qty-row">
          <button class="mob-qty-step" data-action="mob-qty-step" data-delta="${-Math.max(1, Math.round(rec.outputQty * Math.max(1, plot.level)))}" aria-label="Decrease quantity">⌄</button>
          <input
            type="text"
            inputmode="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            id="mob-prod-qty-input"
            class="mob-qty-input"
            placeholder="Qty or 30m / 2hr"
            value="${safeVal}"
            data-draft-input="mobileProdQty"
          />
          <button class="mob-qty-step" data-action="mob-qty-step" data-delta="${Math.max(1, Math.round(rec.outputQty * Math.max(1, plot.level)))}" aria-label="Increase quantity">⌃</button>
        </div>
        <div id="mob-prod-preview" class="mob-prod-preview ${calc.parsed.valid ? 'valid' : (draft.mobileProdQty.trim() ? 'invalid' : '')}">${calc.parsed.summary}</div>
        <div id="mob-prod-go-wrap">
          ${renderMobileProdGoRowHtml(plot.index, rec.id, calc.useQ, calc.batches, calc.targetUnits, calc.hasAllInputs, calc.canProduce)}
        </div>
      </div>
    </div>
  `;
}

function renderMobileEmptyPlotCard(s: GameState, plotIndex: number, draft: UiDraft): string {
  const isLocked = plotIndex >= s.unlockedSlots;
  if (isLocked) {
    const cost = getNextSlotBoostCost(s.unlockedSlots);
    const canUnlock = hasEnoughBoosts(s, cost);
    return `
      <div class="mob-glass-card" style="padding:18px 14px;text-align:center;">
        <div class="mob-bldg-name" style="font-size:22px;">LOCKED SLOT</div>
        <div style="font-size:14px;color:#555a5e;margin:8px 0 14px;">Unlock this building slot immediately with Sim Boosts or reach the next level milestone.</div>
        <button class="mob-cfg-go-btn" ${canUnlock ? '' : 'disabled'} data-action="unlock-slot">UNLOCK ${s.devMode ? '∞' : `${cost} ★`}</button>
        <div style="margin-top:12px;">
          <button class="mob-upg-cancel" data-action="mob-close-inspector">Back to map</button>
        </div>
      </div>
    `;
  }

  const bCats: Array<'All' | BuildingCategory> = ['All', 'Production', 'Sales', 'Research'];
  const filtered = BUILDING_LIST.filter((b) => draft.buildCategory === 'All' || b.category === draft.buildCategory);
  return `
    <div class="mob-glass-card mob-prod-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <button class="mob-cfg-back" data-action="mob-close-inspector" aria-label="Back to map">‹</button>
        <div class="mob-prod-heading" style="margin:0;">BUILD SLOT #${plotIndex + 1}</div>
        <span style="width:38px;"></span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:10px;">
        ${bCats.map((cat) => `<button class="mob-time-btn" style="height:30px;padding:0 10px;${draft.buildCategory === cat ? 'background:#2e7bb5;color:#fff;border-color:#2e7bb5;' : ''}" data-action="build-cat" data-cat="${cat}">${cat}</button>`).join('')}
      </div>
      <div class="mob-prod-grid">
        ${filtered
          .map((b) => {
            const bd = getConstructionBreakdown(s, b.type, 1);
            return `
              <button class="mob-prod-tile" data-action="open-build-modal" data-plot="${plotIndex}" data-btype="${b.type}">
                <div class="mob-prod-tile-top" style="justify-content:center;">
                  <img class="mob-prod-art" src="${getBuildingArtworkUrl(b.type, 1)}" alt="${b.name}" loading="lazy" />
                </div>
                <div class="mob-prod-footer" style="text-align:center;">${b.name} · ${fmtMoney(bd.marketCostUsd)}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderMobileBuildingInspectorHtml(s: GameState, plotIndex: number, draft: UiDraft): string {
  const plot = s.plots[plotIndex] ?? s.plots[0];
  if (!plot) return '';
  if (!plot.buildingType) {
    return renderMobileEmptyPlotCard(s, plot.index, draft);
  }

  const def = BUILDINGS[plot.buildingType];
  if (!def) return '';
  const displayName = esc((plot.customName ?? def.name).toUpperCase());
  const hourlyWage = getEffectiveHourlyWage(s, plot);
  const workers = Math.max(10, Math.round((def.wagePerHr ?? 104) * plot.level));
  const adminCount = Math.max(1, Math.round(getEffectiveAoPct(s) / 2.2));
  const hasRobots = Boolean(plot.robotsInstalled || plot.hasRobots || plot.robotInstall);
  const isBusy = Boolean(plot.construction || plot.robotInstall || plot.production || plot.retail);
  const upgradeDisabled = isBusy || hasRobots;
  const scrapDisabled = plot.level < 5 || isBusy || hasRobots || Boolean(plot.inAuction);
  const downgradeDisabled = plot.level <= 1 || isBusy || Boolean(plot.inAuction);
  const nextIdle = findNextIdlePlot(s, plot.index);

  const icoControl = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 10v10"/><path d="M8.5 20h7"/><circle cx="12" cy="7" r="1.5" fill="currentColor"/><path d="M7.5 11.5a6.5 6.5 0 0 1 0-9"/><path d="M16.5 11.5a6.5 6.5 0 0 0 0-9"/></svg>`;
  const icoRobot = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2"/><path d="M8 17l5-7 5 2"/><path d="M18 12l2-3"/><path d="M18 12l2 3"/><rect x="3" y="19" width="8" height="2" rx="1" fill="#d9a036" stroke="none"/></svg>`;
  const icoRename = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
  const icoUp = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V7a2 2 0 0 1 2-2h1"/><polyline points="8 9 12 5 16 9"/></svg>`;
  const icoDown = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v12a2 2 0 0 0 2 2h1"/><polyline points="8 15 12 19 16 15"/></svg>`;
  const icoMove = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`;
  const icoAuction = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14.7 3.3l6 6-2 2-1.4-1.4-5.2 5.2 1.4 1.4-2 2-6-6 2-2 1.4 1.4 5.2-5.2-1.4-1.4 2-2zM3 19h10v2H3v-2z"/></svg>`;
  const icoScrap = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 6h16l1 4a2.5 2.5 0 0 1-2.5 2.5c-.6 0-1.1-.2-1.5-.6-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6A2.5 2.5 0 0 1 3 10l1-4zm1 8h14v6H5v-6z"/></svg>`;

  const moreMenuHtml = draft.showBuildingMore
    ? `
      <div class="mob-insp-more-wrap">
        <button class="mob-more-btn" data-action="toggle-building-more">${icoControl}<span>CONTROL</span></button>
        <button class="mob-more-btn" ${def.eligibleForRobots && !isBusy ? '' : 'disabled'} data-action="install-robots" data-plot="${plot.index}">
          ${icoRobot}<span>${hasRobots ? 'ROBOTS INSTALLED' : `INSTALL ROBOTS${def.eligibleForRobots ? ` (${getRequiredRobotsCount(def.type, plot.level)})` : ''}`}</span>
        </button>
        <button class="mob-more-btn" data-action="open-rename-modal" data-plot="${plot.index}">${icoRename}<span>RENAME</span></button>
        <button class="mob-more-btn" ${upgradeDisabled || plot.inAuction ? 'disabled' : ''} data-action="open-upgrade-modal" data-plot="${plot.index}">${icoUp}<span>UPGRADE</span></button>
        <button class="mob-more-btn" disabled title="Downgrade coming soon">${icoDown}<span>DOWNGRADE</span></button>
        <button class="mob-more-btn" ${plot.inAuction ? 'disabled' : ''} data-action="open-move-modal" data-plot="${plot.index}">${icoMove}<span>REPOSITION</span></button>
        <button class="mob-more-btn" ${isBusy || plot.inAuction ? 'disabled' : ''} data-action="open-auction-list-modal" data-plot="${plot.index}">${icoAuction}<span>SEND TO AUCTION</span></button>
        <button class="mob-more-btn" ${scrapDisabled ? 'disabled' : ''} data-action="demolish" data-plot="${plot.index}">${icoScrap}<span>SCRAP</span></button>
        <div class="mob-scrap-note">You can scrap buildings from level 5.</div>
      </div>
    `
    : '';

  // Secondary panel below the main building card
  let secondaryHtml = '';
  if (plot.construction) {
    const cj = plot.construction;
    const pct = Math.min(100, Math.round((cj.hoursElapsed / Math.max(0.01, cj.hoursTotal)) * 100));
    const rem = Math.max(0, cj.hoursTotal - cj.hoursElapsed);
    const boostCost = Math.max(1, Math.ceil(rem * 2));
    secondaryHtml = `
      <div class="mob-glass-card mob-insp-active-card">
        <div class="mob-prod-heading">${cj.kind === 'upgrading' ? `UPGRADING TO LV.${cj.targetLevel}` : 'UNDER CONSTRUCTION'}</div>
        <div class="progress-track mob-insp-track"><div class="progress-fill blue" id="insp-const-bar" style="width:${pct}%"></div></div>
        <div class="mob-insp-eta-line">Remaining: <strong id="insp-const-eta">${fmtRemaining(rem)}</strong></div>
        <button class="mob-cfg-go-btn" ${hasEnoughBoosts(s, boostCost) ? '' : 'disabled'} data-action="rush-job" data-plot="${plot.index}">RUSH (<span id="insp-const-rush-cost">${s.devMode ? '∞' : `★ ${boostCost}`}</span>)</button>
      </div>
    `;
  } else if (plot.robotInstall) {
    const ri = plot.robotInstall;
    const remHrs = getRobotInstallRemainingMs(s, plot) / 3_600_000;
    const pct = Math.min(100, Math.round(((ri.totalMs - getRobotInstallRemainingMs(s, plot)) / Math.max(1, ri.totalMs)) * 100));
    secondaryHtml = `
      <div class="mob-glass-card mob-insp-active-card">
        <div class="mob-prod-heading">INSTALLING ROBOTS</div>
        <div class="progress-track mob-insp-track"><div class="progress-fill blue" id="insp-robot-install-bar" style="width:${pct}%"></div></div>
        <div class="mob-insp-eta-line"><span id="insp-robot-install-eta">${fmtRemaining(remHrs)}</span> remaining</div>
      </div>
    `;
  } else if (plot.production) {
    const ord = plot.production;
    const effSpeed = getEffectiveProductionSpeed(s, plot, ord.outputId);
    const pct = Math.min(100, Math.round(((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100));
    const remHrs = Math.max(0, ((ord.batchesTotal - ord.batchesDone) * ord.hoursPerBatch - ord.hoursElapsed) / Math.max(0.1, effSpeed));
    const boostCost = Math.max(1, Math.ceil(remHrs * 1.5));
    secondaryHtml = `
      <div class="mob-glass-card mob-insp-active-card">
        <div class="mob-prod-heading">PRODUCING ${(RESOURCES[ord.outputId]?.name ?? ord.outputId).toUpperCase()}</div>
        <img class="mob-insp-active-art" src="${getItemArtworkUrl(ord.outputId)}" alt="${ord.outputId}" />
        <div class="progress-track mob-insp-track"><div class="progress-fill" id="insp-prod-bar" style="width:${pct}%"></div></div>
        <div class="mob-insp-eta-line">Remaining: <strong id="insp-prod-eta">${fmtRemaining(remHrs)}</strong> · <span id="insp-prod-pct">${pct}%</span></div>
        <div class="mob-insp-active-actions">
          <button class="mob-cfg-go-btn mob-insp-rush-btn" ${hasEnoughBoosts(s, boostCost) ? '' : 'disabled'} data-action="rush-job" data-plot="${plot.index}">RUSH (<span id="insp-prod-rush-cost">${s.devMode ? '∞' : `★ ${boostCost}`}</span>)</button>
          <button class="mob-time-btn mob-insp-cancel-btn" data-action="cancel-prod" data-plot="${plot.index}">Cancel</button>
        </div>
      </div>
    `;
  } else if (plot.retail) {
    const r = plot.retail;
    const total = r.qtyRemaining + r.qtySold;
    const pct = Math.min(100, Math.round((r.qtySold / Math.max(1, total)) * 100));
    secondaryHtml = `
      <div class="mob-glass-card mob-insp-active-card">
        <div class="mob-prod-heading">SELLING ${(RESOURCES[r.itemId]?.name ?? r.itemId).toUpperCase()}</div>
        <img class="mob-insp-active-art" src="${getItemArtworkUrl(r.itemId)}" alt="${r.itemId}" />
        <div class="progress-track mob-insp-track"><div class="progress-fill amber" id="insp-retail-bar" style="width:${pct}%"></div></div>
        <div class="mob-insp-eta-line">Sold <strong id="insp-retail-sold">${r.qtySold} / ${total}</strong> · ${fmtMoney(r.unitPrice)}/u</div>
        <button class="mob-time-btn mob-insp-cancel-btn" data-action="cancel-retail" data-plot="${plot.index}">Recall Stock</button>
      </div>
    `;
  } else if (RECREATION_BUILDINGS.has(plot.buildingType)) {
    secondaryHtml = `
      <div class="mob-glass-card" style="padding:14px;text-align:center;">
        <div class="mob-prod-heading">RECREATION FACILITY</div>
        <div style="font-size:14px;color:#444;">+${Math.round((def.speedBonusPerLevel ?? 0) * plot.level * 100)}% speed bonus active</div>
      </div>
    `;
  } else if (def.isRetail) {
    const allowed = def.sellsItems;
    const retailLots = s.inventory.filter(
      (l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0
    );
    secondaryHtml = `
      <div class="mob-glass-card mob-prod-card">
        <div class="mob-prod-heading">SELECT A PRODUCT TO SELL</div>
        ${
          retailLots.length === 0
            ? `<div style="text-align:center;color:#555a5e;font-size:14px;padding:12px 0;">No matching stock in warehouse.<br/><button class="mob-upg-cancel" style="margin-top:8px;" data-action="select-tab" data-tab="market">Open Exchange</button></div>`
            : `<div class="mob-prod-grid">
                ${retailLots
                  .slice(0, 12)
                  .map(
                    (lot) => `
                    <button class="mob-prod-tile owned" data-action="mob-quick-retail" data-plot="${plot.index}" data-item="${lot.itemId}" data-quality="${lot.quality}">
                      <div class="mob-prod-tile-top">
                        <div class="mob-prod-meta">
                          <span class="mob-prod-owned">${boxStackIconSvg(14)} ${fmtCompactQty(Math.floor(lot.qty))}</span>
                          ${itemSupportsQuality(lot.itemId) ? `<span class="mob-prod-batch">Q${lot.quality}</span>` : ''}
                        </div>
                        <img class="mob-prod-art" src="${getItemArtworkUrl(lot.itemId)}" alt="${RESOURCES[lot.itemId]?.name ?? lot.itemId}" loading="lazy" />
                      </div>
                      <div class="mob-prod-footer">${RESOURCES[lot.itemId]?.name ?? lot.itemId}</div>
                    </button>`
                  )
                  .join('')}
              </div>`
        }
      </div>
    `;
  } else if (def.recipes.length > 0) {
    const activeRecipe = draft.mobileSelectedRecipeId
      ? def.recipes.find((r) => r.id === draft.mobileSelectedRecipeId) ?? null
      : null;
    secondaryHtml = activeRecipe
      ? renderMobileProductConfigurator(s, plot, activeRecipe, draft)
      : renderMobileProductGrid(s, plot);
  }

  return `
    <div class="mob-glass-card">
      <div class="mob-insp-top">
        <div class="mob-insp-left">
          <div class="mob-sq-row">
            <button class="mob-sq-btn ${draft.showBuildingMore ? 'active' : ''}" data-action="toggle-building-more" aria-label="More actions">•••</button>
            <button class="mob-sq-btn" ${upgradeDisabled ? 'disabled' : ''} data-action="open-upgrade-modal" data-plot="${plot.index}" aria-label="Upgrade building">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V7a2 2 0 0 1 2-2h1"/><polyline points="8 9 12 5 16 9"/></svg>
            </button>
            <button class="mob-sq-btn" ${downgradeDisabled ? 'disabled' : ''} disabled aria-label="Downgrade building">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v12a2 2 0 0 0 2 2h1"/><polyline points="8 15 12 19 16 15"/></svg>
            </button>
            <button class="mob-sq-btn" ${scrapDisabled ? 'disabled' : ''} data-action="demolish" data-plot="${plot.index}" aria-label="Scrap building">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M4 6h16l1 4a2.5 2.5 0 0 1-2.5 2.5c-.6 0-1.1-.2-1.5-.6-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6s-1.1-.2-1.5-.6c-.4.4-.9.6-1.5.6A2.5 2.5 0 0 1 3 10l1-4zm1 8h14v6H5v-6z"/></svg>
            </button>
          </div>
          <button class="mob-enc-link" data-action="enc-open-building" data-building="${def.type}">
            <span class="mob-q-dot">?</span><span>Encyclopedia</span>
          </button>
          <div class="mob-bldg-heading">
            <div class="mob-bldg-name">${displayName}</div>
            <div class="mob-bldg-lvl">LEVEL ${plot.level}</div>
          </div>
        </div>
        <img class="mob-bldg-sprite" src="${getBuildingArtworkUrl(def.type, getBuildingVisualTier(plot.level))}" alt="${def.name}" />
      </div>

      ${moreMenuHtml}

      <div class="mob-insp-stats-band">
        <div class="mob-insp-stat-line">Wages: ${fmtMoney(hourlyWage)}/h</div>
        <div class="mob-insp-stat-line">Workers: ${workers.toLocaleString()}</div>
        <div class="mob-insp-stat-line">Management and admin: ${adminCount}</div>
        ${renderMobileRecentOutputs(s, plot)}
        ${
          nextIdle
            ? `<button class="mob-next-idle" data-action="mob-next-idle" data-plot="${nextIdle.index}">Next idle: ${esc(nextIdle.customName ?? BUILDINGS[nextIdle.buildingType!]?.name ?? 'Building')} (lvl ${nextIdle.level}) &gt;&gt;</button>`
            : ''
        }
      </div>
    </div>
    ${secondaryHtml}
  `;
}

export function renderMobileMapTabShell(s: GameState, draft: UiDraft): string {
  const inspectorOpen = Boolean(draft.mobileInspectorOpen);
  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  return `
    <div class="mob-map-wrap">
      <canvas id="campus-canvas" aria-label="Isometric HQ Industrial Campus"></canvas>
      <button class="mob-map-fab" data-action="mob-open-inspector" title="Inspect selected slot" aria-label="Inspect selected slot">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <line x1="12" y1="3" x2="12" y2="9"/><line x1="9" y1="6" x2="15" y2="6"/>
          <path d="M5 17l4-1 5.5 1.5c1 .3 1.5 1.5.7 2.2l-1 .8H6.5L3 19.5V16l2 1z"/>
        </svg>
      </button>
      ${
        inspectorOpen
          ? `<div class="mob-insp-overlay" id="mob-insp-overlay" data-action="mob-insp-backdrop">
              <div id="plot-inspector">${renderMobileBuildingInspectorHtml(s, selectedPlot.index, draft)}</div>
            </div>`
          : ''
      }
    </div>
  `;
}

export function renderMobileConstructionModalHtml(s: GameState, m: ActiveModal): string {
  const btype = m.buildingType ?? '';
  const def = BUILDINGS[btype];
  if (!def) return '';
  const targetLvl = m.targetLevel ?? 1;
  const bd = getConstructionBreakdown(s, btype, targetLvl);
  const hasAll = bd.missingCostUsd <= 0;
  const canBuyMissing = hasEnoughCash(s, bd.missingCostUsd);
  const curLvl = s.plots[m.plotIndex]?.level ?? 1;
  const prodIncreasePct = m.isUpgrade ? Math.round((1 / Math.max(1, curLvl)) * 100) : 100;
  const moreWorkers = Math.max(10, Math.round(def.wagePerHr ?? 100));
  const moreAdmins = Math.max(1, Math.round(moreWorkers / 50));
  const warehouseSourcingUsd = Math.max(0, bd.marketCostUsd - bd.missingCostUsd);

  const matRows = bd.missingItems
    .map((mi) => {
      const missing = mi.missing > 0;
      const unitSpot = mi.missing > 0 ? mi.estCost / mi.missing : 0;
      return `
        <tr class="${missing ? 'missing' : ''}">
          <td>
            <div class="mob-upg-mat-cell">
              <img src="${getItemArtworkUrl(mi.itemId)}" alt="${esc(mi.name)}" />
              <span><strong>x${mi.need.toLocaleString()}</strong> ${esc(mi.name)}</span>
            </div>
          </td>
          <td>${Math.floor(mi.have).toLocaleString()}</td>
          <td>${missing ? `${mi.missing.toLocaleString()} @ ${fmtShortUnitPrice(unitSpot)}` : '0'}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="mob-upg-dialog" role="dialog" aria-modal="true">
      <div class="mob-upg-header">
        <span>${m.isUpgrade ? 'Upgrade building' : `Build ${def.name}`}</span>
        <button class="mob-upg-close" data-action="close-modal" aria-label="Close">×</button>
      </div>
      <div class="mob-upg-body">
        <div class="mob-upg-headline">${m.isUpgrade ? `Production increase by ${prodIncreasePct}%` : `Build ${def.name} (Level 1)`}</div>
        <div class="mob-upg-meta">${fmtDowntimeFinish(bd.buildDurationHours)}</div>
        <div class="mob-upg-meta" style="margin-top:2px;">You will hire:</div>
        <div class="mob-upg-meta">${moreWorkers.toLocaleString()} more workers here</div>
        <div class="mob-upg-meta">${moreAdmins} more admins in your company</div>

        <table class="mob-upg-table">
          <thead>
            <tr><th>Required</th><th>Warehouse</th><th>Exchange</th></tr>
          </thead>
          <tbody>
            ${matRows}
          </tbody>
        </table>

        <hr class="mob-upg-hr" />

        <div class="mob-upg-fin-row">
          <span>Exchange purchase cost</span>
          <strong>${fmtMoney(bd.missingCostUsd)}</strong>
        </div>
        <div class="mob-upg-fin-row">
          <span>Sourcing cost of warehouse resources</span>
          <span>${fmtMoney(warehouseSourcingUsd)}</span>
        </div>
        <div class="mob-upg-fin-row subtotal">
          <span>${fmtMoney(bd.marketCostUsd)}</span>
        </div>
        <div class="mob-upg-fin-row muted refline">
          <span>Reference cost <span class="mob-q-help">?</span></span>
          <span class="mob-upg-ref-val">(-) ${fmtMoney(bd.targetReferenceValueUsd)}</span>
        </div>
        <div class="mob-upg-fin-row muted">
          <span>Cost inflation (savings) <span class="mob-q-help">?</span></span>
          <span>${fmtMoney(bd.refDeltaUsd)}</span>
        </div>

        <div class="mob-upg-actions">
          ${
            !hasAll
              ? `<button class="mob-upg-buy-btn" ${canBuyMissing ? '' : 'disabled'} data-action="mob-buy-missing-build">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 2 21 6 17 10"/><line x1="3" y1="6" x2="21" y2="6"/><polyline points="7 14 3 18 7 22"/><line x1="21" y1="18" x2="3" y2="18"/></svg>
                  <span>BUY MISSING</span>
                </button>`
              : ''
          }
          <button class="mob-upg-now-btn" ${hasAll ? '' : 'disabled'} data-action="confirm-build" data-buy-missing="0">
            ${m.isUpgrade ? 'UPGRADE NOW' : 'BUILD NOW'}
          </button>
          <button class="mob-upg-cancel" data-action="close-modal">I changed my mind</button>
        </div>
      </div>
    </div>
  `;
}
