import { getBuildingArtworkUrl, getItemArtworkUrl, hasCustomTierSprites } from '../config';
import {
  AVERAGE_SALARY,
  BASE_STARTING_SLOTS,
  BUILDING_LIST,
  BUILDINGS,
  CREDIT_RATINGS,
  ECONOMY_PHASE_META,
  EXCHANGE_MARKET_FEE_RATE,
  LEGACY_ITEM_IDS,
  MATERIALS_PER_COST_UNIT,
  MAX_BUILDING_PLOTS,
  REF_PRICES_Q0,
  RESOURCE_LIST,
  RESOURCES,
  SEASONAL_CALENDAR,
  itemSupportsQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import {
  getBuildingVisualTier,
  getConstructionBreakdown,
  getCreditRating,
  getEffectiveAoPct,
  getLeaderboardEntries,
  getLotQty,
  getProductionSpeedMult,
  getRetailMarginBonus,
  getSpotPrice,
  getStockQty,
  getWikiBuildingDetails,
  getWikiItemDetails,
  xpForNextLevel,
} from '../sim/engine';
import type { GameState } from '../types';
import { uiIconImg } from '../icons';
import { isMobileMode } from './mobile';
import type { UiDraft } from './render';
import { renderRoster200Browser } from './rosterBrowser';

function esc(v: string): string {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function money(n: number): string {
  const abs = Math.abs(n);
  const s =
    abs >= 1000
      ? abs.toLocaleString('en-US', { maximumFractionDigits: abs >= 10000 ? 0 : 2 })
      : abs.toFixed(abs < 10 && abs !== Math.floor(abs) ? 2 : 2);
  return n < 0 ? `-$${s}` : `$${s}`;
}

function moneyCompact(n: number): string {
  const abs = Math.abs(n);
  const s =
    abs >= 100
      ? Math.round(abs).toLocaleString('en-US')
      : abs.toFixed(2);
  return n < 0 ? `-$${s}` : `$${s}`;
}

function fmtFractionMultiplier(val: number): string {
  const eps = 0.015;
  if (Math.abs(val - 0.125) < eps) return '1/8x';
  if (Math.abs(val - 0.2) < eps) return '1/5x';
  if (Math.abs(val - 0.25) < eps) return '1/4x';
  if (Math.abs(val - 0.333) < eps) return '1/3x';
  if (Math.abs(val - 0.5) < eps) return '1/2x';
  if (Math.abs(val - 0.667) < eps) return '2/3x';
  if (Math.abs(val - 0.75) < eps) return '3/4x';
  if (Math.abs(val - Math.round(val)) < 0.005) return `${Math.round(val)}x`;
  if (val >= 10) return `${Math.round(val)}x`;
  if (val >= 1) return `${val.toFixed(1).replace(/\.0$/, '')}x`;
  return `${val.toFixed(2).replace(/0$/, '')}x`;
}

function fmtDur(hours: number): string {
  const secs = Math.max(0, Math.round(hours * 3600));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function svgPriceChart(history: number[]): string {
  if (!history || history.length < 2) {
    return `<div class="tiny muted">Insufficient price history.</div>`;
  }
  const w = 520;
  const h = 130;
  const pad = 16;
  const min = Math.min(...history);
  const max = Math.max(...history);
  const avg = history.reduce((a, b) => a + b, 0) / history.length;
  const span = Math.max(0.01, max - min);
  const pts = history
    .map((v, i) => {
      const x = pad + (i / (history.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const areaPts = `${pad},${h - pad} ${pts} ${w - pad},${h - pad}`;
  return `
    <div style="display:flex;gap:14px;font-size:12px;margin-bottom:6px;flex-wrap:wrap;">
      <span class="mono muted">Min: <b>${money(min)}</b></span>
      <span class="mono muted">Avg: <b>${money(avg)}</b></span>
      <span class="mono muted">Max: <b>${money(max)}</b></span>
      <span class="mono muted">${history.length}h window</span>
    </div>
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:130px;border:1px solid var(--border);border-radius:6px;background:var(--panel-bg);">
      <defs>
        <linearGradient id="wikiChartFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2e7bb5" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="#2e7bb5" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <polygon fill="url(#wikiChartFill)" points="${areaPts}" />
      <polyline fill="none" stroke="#2e7bb5" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}" />
    </svg>
  `;
}

function getSpecialRulesText(type: string): string | null {
  switch (type) {
    case 'forest_nursery':
      return 'Duration-based quality scaling: quality improves production speed by +4% per unlocked Tree quality tier.';
    case 'general_contractor':
      return 'Bulldozer rule: consumes 0.125× Bulldozer per Construction Unit. Ordering in multiples of 8 eliminates fractional rounding waste.';
    case 'launch_pad':
      return 'Launch Pad max level is 10. Supports up to 30 queued rockets per facility.';
    case 'bank':
      return 'Campus limit: 1 Bank max. Multiplies CFO Accounting Overhead lift: L1–40 adds (level × $50K) × CFO Accounting skill; L41–50 adds +$25K/lvl/skill.';
    case 'academy':
      return 'Executive Academy: unlocks 1 Apprentice slot per 5 combined Academy levels (up to 4 slots). Apprentices contribute 50% passive skill.';
    case 'restaurant':
      return 'Restaurant: 1.18× hourly wage multiplier, 0.75% CMO impact. Configure Salad, Main, Drink, and seating style (Economy/Luxury) across 12h cycles. Phase 1: 50% food always consumed + 50% scaled by occupancy; unused food returns.';
    case 'sales_offices':
      return 'Sales Office: exclusive channel for non-exchangeable aerospace goods (564 / level XP per delivered order).';
    case 'mine':
    case 'oil_rig':
    case 'quarry':
      return 'Abundance site: Gaussian abundance roll on build (min 10%), 0.032%/day decay, prospecting bonus XP (Mine/Oil Rig 4h/146 XP, Quarry 3h/110 XP).';
    case 'park':
    case 'lake':
    case 'temple':
      return 'Recreation facility: boosts production speed across your campus (production only, max 1 per type, max Lv.3, up to +9%) and awards 120 XP/hr over 7-day cycles (40 Sim Boosts upkeep).';
    default:
      return null;
  }
}

export function openEncItemInDraft(draft: UiDraft, itemId: string): void {
  if (!RESOURCES[itemId]) return;
  draft.encHistory = draft.encHistory.slice(0, draft.encHistoryIdx + 1);
  draft.encHistory.push({ type: 'item', id: itemId });
  draft.encHistoryIdx = draft.encHistory.length - 1;
  draft.encSelectedType = 'item';
  draft.encSelectedId = itemId;
  draft.encMode = 'items';
  draft.encShowPriceChart = false;
}

export function openEncBuildingInDraft(draft: UiDraft, buildingType: string): void {
  if (!BUILDINGS[buildingType]) return;
  draft.encHistory = draft.encHistory.slice(0, draft.encHistoryIdx + 1);
  draft.encHistory.push({ type: 'building', id: buildingType });
  draft.encHistoryIdx = draft.encHistory.length - 1;
  draft.encSelectedType = 'building';
  draft.encSelectedId = buildingType;
  draft.encMode = 'buildings';
}

function renderItemDetail(s: GameState, draft: UiDraft, itemId: string): string {
  const det = getWikiItemDetails(s, itemId);
  if (!det) return `<div class="panel-body">Item not found.</div>`;
  const { item, entry, producerBuilding, producerRecipe, usedIn, soldAtBuildings, activeMod, ownedPlot } = det;

  const supportsQ = itemSupportsQuality(itemId);
  const lv = Math.max(1, draft.encCalcLevel ?? 1);
  const q = sanitizeItemQuality(itemId, draft.encCalcQuality ?? 0);
  const withRobots = Boolean(draft.encCalcRobots);
  const liveSpeedBonusPct = Math.round((getProductionSpeedMult(s) - 1) * 100);
  const liveAoPct = Math.round(getEffectiveAoPct(s) * 10) / 10;
  const speedBonusPct = draft.encCalcSpeedBonusPct ?? liveSpeedBonusPct;
  const aoPct = draft.encCalcAoPct ?? liveAoPct;

  const reqResearchRes = RESOURCES[det.reqResearchItemId];
  const reqResearchStock = Math.floor(getStockQty(s, det.reqResearchItemId, 0));
  const patPct = Math.min(100, Math.round((det.ownedPatents / Math.max(1, det.patentsForNextQ)) * 100));

  // Production calculator math matching the reference photo's exact metrics
  const l1Uph = producerRecipe
    ? (producerRecipe.l1UnitsPerHour ?? producerRecipe.outputQty / Math.max(0.1, producerRecipe.hoursPerBatch))
    : 0;
  const speedMult = Math.max(0.2, 1 + speedBonusPct / 100);
  const unitsPerHr = l1Uph * lv * speedMult;
  const baseWageL1 = producerBuilding ? AVERAGE_SALARY * (producerBuilding.salaryModifier ?? 1) : 0;
  const robotMult = withRobots && producerBuilding?.eligibleForRobots ? 0.97 : 1;
  const baseWageHr = baseWageL1 * lv * robotMult;
  const adminWageHr = baseWageHr * (aoPct / 100);
  const unitWorkerCost = unitsPerHr > 0 ? baseWageHr / unitsPerHr : 0;
  const unitAdminCost = unitsPerHr > 0 ? adminWageHr / unitsPerHr : 0;

  // Profit calculator math using the same custom speed/AO steppers
  const reqInQ = Math.max(0, q - 1);
  let inputCostPerUnit = 0;
  if (producerRecipe) {
    for (const inp of producerRecipe.inputs) {
      const qtyPerOut = inp.qty / Math.max(1, producerRecipe.outputQty);
      const lot = s.inventory.find((l) => l.itemId === inp.itemId && l.quality >= reqInQ);
      const unitCost =
        draft.encCalcSourceMode === 'own' && lot ? lot.avgCost : getSpotPrice(s, inp.itemId, reqInQ);
      inputCostPerUnit += qtyPerOut * unitCost;
    }
  }
  const spotSell = getSpotPrice(s, itemId, q);
  const trUnitPrice = s.market.transport?.price ?? 0.37;
  const channel = draft.encCalcChannel;
  const unitSalePrice =
    channel === 'retail'
      ? spotSell * 1.18 * getRetailMarginBonus(s)
      : spotSell;
  const feeRate = channel === 'exchange' ? EXCHANGE_MARKET_FEE_RATE : 0;
  const trMult = channel === 'contract' ? 0.5 : channel === 'exchange' ? 1 : 0;
  const trCostPerUnit = item.transportPerUnit * trUnitPrice * trMult;
  const revenuePerHr = unitSalePrice * unitsPerHr;
  const inputCostPerHr = inputCostPerUnit * unitsPerHr;
  const totalWageHr = baseWageHr + adminWageHr;
  const feeAndTrPerHr = (unitSalePrice * feeRate + trCostPerUnit) * unitsPerHr;
  const profitPerHr = revenuePerHr - inputCostPerHr - totalWageHr - feeAndTrPerHr;
  const marginPct = revenuePerHr > 0 ? (profitPerHr / revenuePerHr) * 100 : 0;
  const breakEven =
    unitsPerHr > 0
      ? (inputCostPerHr + totalWageHr + trCostPerUnit * unitsPerHr) / (unitsPerHr * (1 - feeRate))
      : 0;

  const spotQ0 = entry?.price ?? item.basePrice;
  const primaryRetail = soldAtBuildings[0] ?? null;

  // TOP: Ingredients Flow (matches Photo 2 & Photo 3)
  const inputsHtml =
    producerRecipe && producerRecipe.inputs.length > 0
      ? `
      <div class="wflow-inputs">
        ${producerRecipe.inputs
          .map((inp) => {
            const perU = inp.qty / Math.max(1, producerRecipe.outputQty);
            const inpSpot = getSpotPrice(s, inp.itemId, 0);
            const inpCost = perU * inpSpot;
            return `
            <button class="wflow-input-node" data-action="enc-open-item" data-item="${esc(inp.itemId)}" title="Open ${esc(RESOURCES[inp.itemId]?.name ?? inp.itemId)} Wiki">
              <div class="wflow-input-icon-wrap">
                <img src="${getItemArtworkUrl(inp.itemId)}" alt="${esc(RESOURCES[inp.itemId]?.name ?? inp.itemId)}" loading="lazy" decoding="async" />
                <div class="wflow-input-badge">
                  <span class="wflow-mult">${fmtFractionMultiplier(perU)}</span>
                  <span class="wflow-price">${money(inpCost)}</span>
                </div>
              </div>
              <div class="wflow-node-name">${esc(RESOURCES[inp.itemId]?.name ?? inp.itemId)}</div>
            </button>`;
          })
          .join('')}
      </div>`
      : '';

  // MIDDLE: Producer Building > Product > Retail Building
  const centerFlowHtml = `
    <div class="wflow-main-row">
      ${
        producerBuilding
          ? `
          <button class="wflow-bldg-node" data-action="enc-open-building" data-building="${esc(producerBuilding.type)}" title="Open ${esc(producerBuilding.name)} Wiki">
            <img src="${getBuildingArtworkUrl(producerBuilding.type, 1)}" alt="${esc(producerBuilding.name)}" loading="lazy" decoding="async" />
            <div class="wflow-bldg-label">${esc(producerBuilding.name)}</div>
          </button>
          <span class="wflow-chevron" aria-hidden="true">›</span>
        `
          : ''
      }

      <div class="wflow-hero-item">
        <img class="wflow-hero-img" src="${getItemArtworkUrl(itemId)}" alt="${esc(item.name)}" />
        <div class="wflow-hero-name">${esc(item.name)}</div>
        <div class="wflow-hero-links">
          ${
            det.isExchangeable
              ? `<button class="wiki-link wflow-blue-link" data-action="jump-market" data-item="${esc(itemId)}">${money(spotQ0)} (Exchange)</button>
                 <span class="wflow-sep">–</span>
                 <button class="wiki-link wflow-blue-link" data-action="enc-toggle-chart">Price chart</button>`
              : `<button class="wiki-link wflow-blue-link" data-action="jump-sales-office">Sales Office / Contracts Only</button>`
          }
        </div>
        <div class="wflow-transport-line">
          <b>${fmtFractionMultiplier(item.transportPerUnit)}</b> transport unit
          (<button class="wiki-link" style="font-size:12px;" data-action="enc-open-item" data-item="transport">Exchange</button>)
        </div>
        ${activeMod ? `<div style="margin-top:4px;"><span class="tag ${activeMod.speedModifierPct >= 0 ? 'good' : 'bad'}">Speed ${activeMod.speedModifierPct > 0 ? '+' : ''}${activeMod.speedModifierPct}% (${Math.max(0, activeMod.untilDay - s.day)}d left)</span></div>` : ''}
      </div>

      ${
        primaryRetail
          ? `
          <span class="wflow-chevron" aria-hidden="true">›</span>
          <button class="wflow-bldg-node" data-action="enc-open-building" data-building="${esc(primaryRetail.buildingType)}" title="Sold at ${esc(primaryRetail.buildingName)}">
            <img src="${getBuildingArtworkUrl(primaryRetail.buildingType, 1)}" alt="${esc(primaryRetail.buildingName)}" loading="lazy" decoding="async" />
            <div class="wflow-bldg-label">${esc(primaryRetail.buildingName)}</div>
          </button>
        `
          : ''
      }
    </div>
  `;

  // DOWNSTREAM: "needed for" row with translucent bottom strip (matches Photo 2 & Photo 3)
  const usedInHtml =
    usedIn.length > 0
      ? `
      <div class="wflow-needed-wrap">
        <div class="wflow-needed-lbl">needed for</div>
        <div class="wflow-needed-row">
          ${usedIn
            .map(
              (u) => `
            <button class="wflow-output-tile" data-action="enc-open-item" data-item="${esc(u.outputId)}" title="Used in ${esc(u.buildingName)} (${u.qtyPerOutput}x/u)">
              <img src="${getItemArtworkUrl(u.outputId)}" alt="${esc(u.outputName)}" loading="lazy" decoding="async" />
              <div class="wflow-output-strip">
                <div class="wflow-output-price">${moneyCompact(u.outputSpotPrice)}</div>
                <div class="wflow-output-name">${esc(u.outputName)}</div>
              </div>
            </button>`
            )
            .join('')}
        </div>
      </div>`
      : '';

  return `
    <!-- Clean Vertical Supply-Chain Canvas (Matches Reference Photos) -->
    <div class="wflow-canvas">
      ${inputsHtml}
      ${centerFlowHtml}
      ${usedInHtml}
      <div class="wflow-quick-actions">
        ${
          det.isExchangeable
            ? `<button class="btn btn-xs btn-primary" data-action="jump-market" data-item="${esc(itemId)}">Trade on Exchange</button>`
            : `<button class="btn btn-xs btn-primary" data-action="jump-sales-office">Sales Office</button>`
        }
        ${ownedPlot ? `<button class="btn btn-xs" data-action="jump-plot" data-plot="${ownedPlot.index}">Go to Plot #${ownedPlot.index + 1}</button>` : ''}
        <button class="btn btn-xs" data-action="jump-rd">R&amp;D Lab</button>
        <span class="tiny muted" style="align-self:center;">Owned: <b class="mono">${Math.floor(det.totalOwnedQty).toLocaleString()}</b>${supportsQ ? ` · Unlocked: <b class="mono">Q${det.unlockedQ}</b>` : ' · Standard (No Q)'}</span>
      </div>
    </div>

    ${
      draft.encShowPriceChart
        ? `
      <div class="wcalc-card">
        <div class="wcalc-header-row">
          <span class="wcalc-title">PRICE HISTORY CHART (Q0 BASE)</span>
          <button class="btn btn-xs" data-action="enc-toggle-chart">Hide</button>
        </div>
        ${svgPriceChart(entry?.history ?? [])}
      </div>`
        : ''
    }

    <!-- PRODUCTION CALCULATOR (Matches Photo 1) -->
    <div class="wcalc-card">
      <div class="wcalc-split">
        <div class="wcalc-left">
          <div class="wcalc-title">PRODUCTION CALCULATOR</div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Building level</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="-1" aria-label="Decrease building level">−</button>
              <span class="wcalc-step-val">${lv}</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="1" aria-label="Increase building level">+</button>
            </div>
          </div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Robots installed</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="robots" data-delta="-1" aria-label="Disable robots">−</button>
              <span class="wcalc-step-val">${withRobots ? 'Yes' : 'No'}</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="robots" data-delta="1" aria-label="Enable robots">+</button>
            </div>
          </div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Production speed bonus</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="speed" data-delta="-5" aria-label="Decrease speed bonus">−</button>
              <span class="wcalc-step-val">${speedBonusPct}%</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="speed" data-delta="5" aria-label="Increase speed bonus">+</button>
            </div>
          </div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Administration overhead</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="ao" data-delta="-5" aria-label="Decrease admin overhead">−</button>
              <span class="wcalc-step-val">${Math.round(aoPct)}%</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="ao" data-delta="5" aria-label="Increase admin overhead">+</button>
            </div>
          </div>
        </div>
        <div class="wcalc-divider"></div>
        <div class="wcalc-right">
          ${
            producerRecipe
              ? `
              <div class="wcalc-stat-line"><span>Units an hour</span><strong>${unitsPerHr.toFixed(2)}</strong></div>
              <div class="wcalc-stat-line"><span>Unit worker cost</span><strong>${money(unitWorkerCost)}</strong></div>
              <div class="wcalc-stat-line"><span>Unit admin cost</span><strong>${money(unitAdminCost)}</strong></div>
              <div class="wcalc-stat-sub">
                Wages/hr: <b>${money(totalWageHr)}</b> · Input cost/u: <b>${money(inputCostPerUnit)}</b>
              </div>
              `
              : `<div class="tiny muted">No standard production recipe for this resource.</div>`
          }
        </div>
      </div>
    </div>

    <!-- PROFIT CALCULATOR (Matches Photo 1) -->
    <div class="wcalc-card">
      <div class="wcalc-split">
        <div class="wcalc-left">
          <div class="wcalc-title">PROFIT CALCULATOR</div>
          ${
            supportsQ
              ? `<div class="wcalc-stepper-row">
                  <div class="wcalc-stepper-lbl">Quality tier</div>
                  <div class="wcalc-stepper">
                    <button class="wcalc-step-btn" data-action="wiki-step" data-field="quality" data-delta="-1">−</button>
                    <span class="wcalc-step-val">Q${q}</span>
                    <button class="wcalc-step-btn" data-action="wiki-step" data-field="quality" data-delta="1">+</button>
                  </div>
                </div>`
              : `<div class="wcalc-stepper-row">
                  <div class="wcalc-stepper-lbl">Quality tier</div>
                  <span class="tiny muted">Standard (No quality tiers)</span>
                </div>`
          }
          <div class="wcalc-mini-selects">
            <label>Source
              <select data-wiki-calc="source">
                <option value="spot" ${draft.encCalcSourceMode === 'spot' ? 'selected' : ''}>Exchange Spot</option>
                <option value="own" ${draft.encCalcSourceMode === 'own' ? 'selected' : ''}>Own Warehouse</option>
              </select>
            </label>
            <label>Channel
              <select data-wiki-calc="channel">
                <option value="exchange" ${channel === 'exchange' ? 'selected' : ''}>Exchange (-${Math.round(EXCHANGE_MARKET_FEE_RATE * 100)}%)</option>
                <option value="contract" ${channel === 'contract' ? 'selected' : ''}>Contract (0%)</option>
                <option value="retail" ${channel === 'retail' ? 'selected' : ''}>Retail</option>
              </select>
            </label>
          </div>
        </div>
        <div class="wcalc-divider"></div>
        <div class="wcalc-right">
          ${
            producerRecipe
              ? `
              <div class="wcalc-stat-line"><span>Profit an hour</span><strong class="${profitPerHr >= 0 ? 'pos' : 'neg'}">${money(profitPerHr)}</strong></div>
              <div class="wcalc-stat-line"><span>Profit a day</span><strong class="${profitPerHr >= 0 ? 'pos' : 'neg'}">${money(profitPerHr * 24)}</strong></div>
              <div class="wcalc-stat-line"><span>Margin</span><strong>${marginPct.toFixed(1)}%</strong></div>
              <div class="wcalc-stat-line"><span>Break-even price</span><strong>${money(breakEven)}</strong></div>
              <div class="wcalc-stat-sub">Sell price: <b>${money(unitSalePrice)}</b> · Fees+Tr/hr: <b>${money(feeAndTrPerHr)}</b></div>
              `
              : `<div class="tiny muted">Trade-only / special resource.</div>`
          }
        </div>
      </div>
    </div>

    ${
      supportsQ
        ? `<!-- RESEARCH (Matches Photo 1) -->
    <div class="wcalc-card">
      <div class="wcalc-split">
        <div class="wcalc-left">
          <div class="wcalc-title">RESEARCH</div>
          <div class="tiny muted" style="margin-bottom:6px;">
            Unlocked <b class="mono">Q${det.unlockedQ}</b> · Patents <b class="mono">${det.ownedPatents.toLocaleString()} / ${det.patentsForNextQ.toLocaleString()}</b> (${patPct}%)
          </div>
          <div class="progress-bar-wrap" style="margin-bottom:8px;">
            <div class="progress-bar-fill" style="width:${patPct}%;"></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-xs btn-primary" data-action="roll-patents" data-item="${esc(itemId)}" data-qty="1">Apply 1 RP</button>
            <button class="btn btn-xs" data-action="roll-patents" data-item="${esc(itemId)}" data-qty="16">Apply 16 RP</button>
          </div>
        </div>
        <div class="wcalc-divider"></div>
        <div class="wcalc-right wcalc-research-right">
          <button class="wflow-research-link" data-action="enc-open-item" data-item="${esc(det.reqResearchItemId)}">
            <img src="${getItemArtworkUrl(det.reqResearchItemId)}" alt="${esc(reqResearchRes?.name ?? det.reqResearchItemId)}" loading="lazy" decoding="async" />
            <div>
              <div class="wflow-blue-link" style="font-size:15px;font-weight:700;">${esc(reqResearchRes?.name ?? det.reqResearchItemId)}</div>
              <div class="tiny muted">Owned: <b class="mono">${reqResearchStock}</b> · Roll chance <b class="mono">${det.patentProbPct}%</b>/u</div>
            </div>
          </button>
        </div>
      </div>
    </div>`
        : ''
    }

    ${
      !draft.encShowPriceChart
        ? `
      <div class="wiki-section">
        <div class="wiki-section-title">
          <span>Price History Chart</span>
          <span class="tiny muted">${entry?.history?.length ?? 0}h window</span>
        </div>
        ${svgPriceChart(entry?.history ?? [])}
      </div>`
        : ''
    }

    ${
      supportsQ
        ? `<div class="wiki-section">
      <div class="wiki-section-title">Q0–Q12 Quality &amp; Price Table</div>
      <div style="overflow-x:auto;">
        <table class="wiki-table">
          <thead><tr><th>Q</th><th>Spot Price</th><th>Owned Qty</th><th>Avg Cost</th><th>Min Input Q</th><th>Unlocked</th><th>Est. Retail</th></tr></thead>
          <tbody>
            ${Array.from({ length: 13 }, (_, qi) => {
              const sp = getSpotPrice(s, itemId, qi);
              const qty = getLotQty(s, itemId, qi);
              const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === qi);
              const unlocked = qi <= det.unlockedQ;
              return `
                <tr style="${qi === q ? 'background:rgba(46,123,181,0.12);' : ''}">
                  <td class="mono"><b>Q${qi}</b></td>
                  <td class="mono">${money(sp)}</td>
                  <td class="mono">${qty > 0 ? Math.floor(qty).toLocaleString() : '—'}</td>
                  <td class="mono">${lot ? money(lot.avgCost) : '—'}</td>
                  <td class="mono">${qi === 0 ? 'Q0' : `Q${qi - 1}`}</td>
                  <td>${unlocked ? '<span class="tag good">Yes</span>' : '<span class="tag">Locked</span>'}</td>
                  <td class="mono">${item.retailEligible ? money(sp * 1.18) : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`
        : `<div class="wiki-section">
      <div class="wiki-section-title">Quality Tiers</div>
      <div class="tiny muted" style="padding:6px 2px;">${esc(item.name)} has no quality tiers (standard commodity only).</div>
    </div>`
    }
  `;
}

function renderBuildingDetail(s: GameState, draft: UiDraft, buildingType: string): string {
  const det = getWikiBuildingDetails(s, buildingType);
  if (!det) return `<div class="panel-body">Building not found.</div>`;
  const { def, maxLevel, baseWageL1, ownedPlots, aoPct } = det;
  const targetLv = Math.max(1, draft.encCalcLevel ?? 1);
  const withRobots = Boolean(draft.encCalcRobots);
  const rules = getSpecialRulesText(buildingType);
  const effWageTarget = baseWageL1 * targetLv * (1 + aoPct / 100) * (withRobots && def.eligibleForRobots ? 0.97 : 1);
  const scrapUnits = Math.max(1, def.constructionUnits ?? 1) * targetLv;
  const scrapRc = scrapUnits * MATERIALS_PER_COST_UNIT.reinforced_concrete;
  const scrapBr = scrapUnits * MATERIALS_PER_COST_UNIT.bricks;
  const scrapPl = scrapUnits * MATERIALS_PER_COST_UNIT.planks;
  const scrapCu = scrapUnits * MATERIALS_PER_COST_UNIT.construction_units;
  const scrapVal =
    scrapRc * REF_PRICES_Q0.reinforced_concrete +
    scrapBr * REF_PRICES_Q0.bricks +
    scrapPl * REF_PRICES_Q0.planks +
    scrapCu * REF_PRICES_Q0.construction_units;

  const upgradeRows: string[] = [];
  const capShow = Math.max(10, Math.min(targetLv + 2, Number.isFinite(maxLevel) ? maxLevel : targetLv + 2));
  for (let lv = 2; lv <= capShow; lv++) {
    const bd = getConstructionBreakdown(s, buildingType, lv);
    upgradeRows.push(`
      <tr style="${lv === targetLv ? 'background:rgba(46,123,181,0.12);' : ''}">
        <td class="mono"><b>Lv.${lv}</b></td>
        <td class="mono">${bd.costUnits * bd.upgradeMultiplier}</td>
        <td class="mono">${bd.missingItems.map((m) => `${m.need}${m.itemId === 'reinforced_concrete' ? 'RC' : m.itemId === 'bricks' ? 'Br' : m.itemId === 'planks' ? 'Pl' : 'CU'}`).join(' · ')}</td>
        <td class="mono">${money(bd.targetReferenceValueUsd)}</td>
        <td class="mono">${money(bd.marketCostUsd)}</td>
        <td class="mono">${fmtDur(bd.buildDurationHours)}</td>
      </tr>
    `);
  }

  const activeTier = getBuildingVisualTier(targetLv);
  const hasTierSprites = hasCustomTierSprites(buildingType);
  const TIER_META: Array<{
    tier: 1 | 2 | 3 | 4 | 5 | 6;
    rom: string;
    range: string;
    startLv: number;
    label: string;
    color: string;
  }> = [
    { tier: 1, rom: 'I', range: 'Lv.1–3', startLv: 1, label: 'Starter', color: '#94a3b8' },
    { tier: 2, rom: 'II', range: 'Lv.4–7', startLv: 4, label: 'Industrial', color: '#38bdf8' },
    { tier: 3, rom: 'III', range: 'Lv.8–12', startLv: 8, label: 'Modern', color: '#34d399' },
    { tier: 4, rom: 'IV', range: 'Lv.13–16', startLv: 13, label: 'Solar', color: '#a78bfa' },
    { tier: 5, rom: 'V', range: 'Lv.17–20', startLv: 17, label: 'Hi-Tech', color: '#22d3ee' },
    { tier: 6, rom: 'VI', range: 'Lv.21+', startLv: 21, label: 'Future', color: '#fbbf24' },
  ];
  const activeTierMeta = TIER_META[activeTier - 1];
  const getPreviewImg = (tier: number) => getBuildingArtworkUrl(buildingType, tier);
  const l1BaseBuildHrs = Math.max(0.5, def.buildTimeHrs ?? 2);

  return `
    <div class="wflow-canvas" style="padding:18px 16px;">
      <div class="wflow-bldg-hero">
        <div class="wflow-bldg-hero-frame tier-${activeTier} ${hasTierSprites ? 'has-sprite' : 'styled-base'}">
          <img src="${getPreviewImg(activeTier)}" alt="${esc(def.name)} Tier ${activeTierMeta.rom}" />
          <span class="wflow-tier-pill" style="border-color:${activeTierMeta.color};color:${activeTierMeta.color};">T${activeTier} · ${activeTierMeta.label}</span>
        </div>
        <div class="wflow-bldg-hero-title">${esc(def.name.toUpperCase())}</div>
        <div class="wflow-hero-lv-bar">
          <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="-1" title="Decrease preview level">−</button>
          <span class="tiny" style="font-weight:700;min-width:118px;text-align:center;">
            Lv.${targetLv} · <span style="color:${activeTierMeta.color};">Tier ${activeTierMeta.rom}</span> (${activeTierMeta.range})
          </span>
          <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="1" title="Increase preview level">+</button>
        </div>
        <div class="tiny muted" style="max-width:480px;text-align:center;">${esc(def.description)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:6px;">
          <span class="tag">${esc(def.category)}</span>
          <span class="tag">L1 Build: ${l1BaseBuildHrs}h</span>
          <span class="tag">${Number.isFinite(maxLevel) ? `Max Lv.${maxLevel}` : 'No Max Level'}</span>
          ${def.eligibleForRobots ? `<span class="tag good">Robots Eligible</span>` : ''}
          ${def.hasAbundance ? `<span class="tag warn">Abundance</span>` : ''}
          ${def.isRetail ? `<span class="tag blue">Retail Storefront</span>` : ''}
        </div>
      </div>

      ${
        def.recipes.length > 0
          ? `<div class="wflow-needed-wrap" style="margin-top:16px;">
              <div class="wflow-needed-lbl">produces</div>
              <div class="wflow-needed-row">
                ${def.recipes
                  .map(
                    (r) => `
                  <button class="wflow-output-tile" data-action="enc-open-item" data-item="${esc(r.outputId)}">
                    <img src="${getItemArtworkUrl(r.outputId)}" alt="${esc(RESOURCES[r.outputId]?.name ?? r.outputId)}" loading="lazy" decoding="async" />
                    <div class="wflow-output-strip">
                      <div class="wflow-output-price">${moneyCompact(getSpotPrice(s, r.outputId, 0))}</div>
                      <div class="wflow-output-name">${esc(RESOURCES[r.outputId]?.name ?? r.outputId)}</div>
                    </div>
                  </button>`
                  )
                  .join('')}
              </div>
            </div>`
          : def.sellsItems && def.sellsItems.length > 0
            ? `<div class="wflow-needed-wrap" style="margin-top:16px;">
                <div class="wflow-needed-lbl">retails</div>
                <div class="wflow-needed-row">
                  ${def.sellsItems
                    .map(
                      (id) => `
                    <button class="wflow-output-tile" data-action="enc-open-item" data-item="${esc(id)}">
                      <img src="${getItemArtworkUrl(id)}" alt="${esc(RESOURCES[id]?.name ?? id)}" loading="lazy" decoding="async" />
                      <div class="wflow-output-strip">
                        <div class="wflow-output-price">${moneyCompact(getSpotPrice(s, id, 0))}</div>
                        <div class="wflow-output-name">${esc(RESOURCES[id]?.name ?? id)}</div>
                      </div>
                    </button>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
      }
    </div>

    ${rules ? `<div class="wiki-callout"><b>Special Rules:</b> ${esc(rules)}</div>` : ''}

    <div class="wcalc-card">
      <div class="wcalc-split">
        <div class="wcalc-left">
          <div class="wcalc-title">BUILDING CALCULATOR</div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Building level</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="-1">−</button>
              <span class="wcalc-step-val">${targetLv}</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="level" data-delta="1">+</button>
            </div>
          </div>
          <div class="wcalc-stepper-row">
            <div class="wcalc-stepper-lbl">Robots installed</div>
            <div class="wcalc-stepper">
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="robots" data-delta="-1">−</button>
              <span class="wcalc-step-val">${withRobots ? 'Yes' : 'No'}</span>
              <button class="wcalc-step-btn" data-action="wiki-step" data-field="robots" data-delta="1">+</button>
            </div>
          </div>
        </div>
        <div class="wcalc-divider"></div>
        <div class="wcalc-right">
          <div class="wcalc-stat-line"><span>Base wage (L1)</span><strong>${money(baseWageL1)}/hr</strong></div>
          <div class="wcalc-stat-line"><span>Effective wage</span><strong>${money(effWageTarget)}/hr</strong></div>
          <div class="wcalc-stat-line"><span>Scrap value</span><strong>${money(scrapVal)}</strong></div>
          <div class="wcalc-stat-sub">
            RC ${scrapRc.toLocaleString()} · Br ${scrapBr.toLocaleString()} · Pl ${scrapPl.toLocaleString()} · CU ${scrapCu.toLocaleString()}
          </div>
        </div>
      </div>
    </div>

    <div class="wiki-section">
      <div class="wiki-section-title" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <span>Visual Level Tiers (T1–T6)</span>
        <span class="tiny muted" style="font-weight:400;">Click a tier to preview its level</span>
      </div>
      <div class="wiki-tier-grid">
        ${TIER_META.map((tm) => {
          const isCurrent = tm.tier === activeTier;
          return `
            <button type="button" class="wiki-tier-card tier-${tm.tier}${isCurrent ? ' active' : ''}" data-action="wiki-set-level" data-level="${tm.startLv}" title="Preview ${esc(def.name)} at Lv.${tm.startLv} (Tier ${tm.rom})">
              <div class="wiki-tier-stage tier-${tm.tier} ${hasTierSprites ? 'has-sprite' : 'styled-base'}">
                <img src="${getPreviewImg(tm.tier)}" alt="${esc(def.name)} Tier ${tm.rom}" loading="lazy" decoding="async" />
              </div>
              <div class="wiki-tier-name" style="color:${tm.color};">Tier ${tm.rom} · ${tm.label}</div>
              <div class="wiki-tier-range">${tm.range}</div>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    ${
      upgradeRows.length > 0
        ? `
      <div class="wiki-section">
        <div class="wiki-section-title">Upgrade Table (Lv.2 → Lv.${capShow})</div>
        <div style="overflow-x:auto;">
          <table class="wiki-table">
            <thead><tr><th>Level</th><th>Units</th><th>Materials</th><th>L1 Ref Value</th><th>Live Market</th><th>Build Time</th></tr></thead>
            <tbody>${upgradeRows.join('')}</tbody>
          </table>
        </div>
      </div>`
        : ''
    }

    <div class="wiki-section">
      <div class="wiki-section-title">Your Owned Plots (${ownedPlots.length})</div>
      ${
        ownedPlots.length === 0
          ? `<div class="tiny muted">You do not currently own any ${esc(def.name)}.</div>`
          : ownedPlots
              .map(
                (p) => `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border);gap:8px;flex-wrap:wrap;">
              <span class="tiny"><b>Plot #${p.index + 1}</b> · Lv.${p.level} · ${
                p.construction ? 'Constructing/Upgrading' : p.production ? `Producing ${RESOURCES[p.production.outputId]?.name ?? ''}` : p.retail ? `Selling ${RESOURCES[p.retail.itemId]?.name ?? ''}` : 'Idle'
              }${typeof p.abundance === 'number' ? ` · ${(p.abundance * 100).toFixed(1)}% ab.` : ''}${p.robotsInstalled ? ' · 🤖 Robots' : ''}</span>
              <button class="btn tiny primary" data-action="jump-plot" data-plot="${p.index}">Go to Plot</button>
            </div>`
              )
              .join('')
      }
    </div>
  `;
}

function renderEncMiscView(s: GameState, draft: UiDraft): string {
  const view = draft.encMiscView ?? 'menu';
  const backBtn = `<button class="mob-enc-back-pill" data-action="enc-misc-back">${uiIconImg('util_chevron_left', 13, 'mob-ui-ico-xs')} BACK</button>`;

  if (view === 'menu') {
    const rows: Array<{ id: UiDraft['encMiscView']; label: string; icon: string; badge?: string }> = [
      { id: 'ranking_cv', label: 'RANKING (CV)', icon: 'wh_summary_bars' },
      { id: 'ranking_eva', label: 'RANKING (EVA)', icon: 'wh_summary_bars' },
      { id: 'levels', label: 'LEVELS', icon: 'bld_upgrade' },
      { id: 'ratings', label: 'RATINGS', icon: 'star_outline' },
      { id: 'events', label: 'EVENTS', icon: 'util_guide_news' },
      { id: 'seasons', label: 'SEASONS', icon: 'enc_seasons' },
      { id: 'certificates', label: 'CERTIFICATES', icon: 'enc_certificates' },
      { id: 'collectors', label: 'COLLECTORS', icon: 'enc_collectors' },
      { id: 'supporters', label: 'SUPPORTERS', icon: 'enc_supporters' },
    ];
    return `
      <div class="mob-enc-misc-menu">
        <button class="mob-enc-misc-row" data-action="enc-mode" data-mode="companies">
          ${uiIconImg('hq_executives', 20, 'mob-ui-ico-sq mob-ui-ico-muted')}
          <span>COMPANIES (400)</span>
        </button>
        ${rows
          .map(
            (r) => `
          <button class="mob-enc-misc-row" data-action="enc-misc-open" data-view="${r.id}">
            ${uiIconImg(r.icon, 20, 'mob-ui-ico-sq mob-ui-ico-muted')}
            <span>${r.label}</span>
          </button>`
          )
          .join('')}
      </div>
    `;
  }

  if (view === 'levels') {
    const levelRows: string[] = [];
    for (let lv = 1; lv <= 30; lv++) {
      const xpReq = xpForNextLevel(lv);
      const slotsAtLv = Math.min(MAX_BUILDING_PLOTS, BASE_STARTING_SLOTS + Math.floor(lv / 5) * 2);
      const unlockLabel =
        lv === 1
          ? `Base (${BASE_STARTING_SLOTS} plots)`
          : lv === 5
            ? 'Execs / +2 plots'
            : lv === 10
              ? 'Bonds / +2 plots'
              : lv % 5 === 0 && slotsAtLv <= MAX_BUILDING_PLOTS
                ? `+2 plots (${slotsAtLv}/${MAX_BUILDING_PLOTS})`
                : lv === 15
                  ? 'Auctions'
                  : '—';
      const isCur = lv === s.playerLevel;
      const locked = lv > s.playerLevel;
      levelRows.push(`
        <tr class="${isCur ? 'mob-enc-row-cur' : ''}">
          <td class="mono"><b>${lv}</b></td>
          <td class="mono">${xpReq.toLocaleString()}</td>
          <td class="mono">${slotsAtLv}</td>
          <td class="mob-enc-unlock-cell">${locked ? uiIconImg('util_lock', 13, 'mob-ui-ico-xs mob-ui-ico-muted') : ''} ${esc(unlockLabel)}</td>
        </tr>
      `);
    }
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        <div class="mob-enc-note">Apex Supply Tycoon starts with <b>${BASE_STARTING_SLOTS}</b> building plots and expands up to <b>${MAX_BUILDING_PLOTS}</b> plots (+2 every 5 levels or via Boost unlocks).</div>
        <div class="mob-enc-tbl-wrap">
          <table class="mob-enc-tbl">
            <thead><tr><th>Lvl</th><th>XP Next</th><th>Plots</th><th>Unlocks</th></tr></thead>
            <tbody>${levelRows.join('')}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (view === 'ratings') {
    const cur = getCreditRating(s).rating;
    const descMap: Record<string, string> = {
      AAA: 'Prime Apex Tycoon credit',
      'AA+': 'Highest investment grade',
      AA: 'Very strong capacity',
      'AA-': 'Strong investment grade',
      'A+': 'Upper medium credit',
      A: 'Solid repayment capacity',
      'A-': 'Stable commercial grade',
      'BBB+': 'Good investment grade',
      BBB: 'Adequate protection',
      'BBB-': 'Lower investment grade',
      'BB+': 'Moderate credit risk',
      BB: 'Speculative grade',
      'BB-': 'Elevated leverage risk',
      'B+': 'High yield, risky',
      B: 'Substantial credit risk',
      'B-': 'Fragile repayment',
      C: 'Near default watch',
      D: 'Restructuring / default',
    };
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        <div class="mob-enc-note">Apex Supply Tycoon bond ratings depend on your building value, cash reserves, debt ratio, and repayment history.</div>
        <div class="mob-enc-tbl-wrap">
          <table class="mob-enc-tbl">
            <thead><tr><th>Rating</th><th>Description</th><th>Rate</th><th>Restruct.</th></tr></thead>
            <tbody>
              ${CREDIT_RATINGS.map((r) => {
                const isCur = r.rating === cur;
                return `
                  <tr class="${isCur ? 'mob-enc-row-cur' : ''}">
                    <td class="mono"><b>${r.rating}</b></td>
                    <td>${esc(descMap[r.rating] ?? 'Credit tier')}</td>
                    <td class="mono">${r.fairRatePct.toFixed(2)}%</td>
                    <td class="mono">${Math.round(r.recoveryPct * 100)}%</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (view === 'ranking_cv' || view === 'ranking_eva') {
    const entries = getLeaderboardEntries(s).slice(0, 25);
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        <div class="mob-enc-tbl-wrap">
          <table class="mob-enc-tbl">
            <thead><tr><th>#</th><th>Company</th><th>Rating</th><th>${view === 'ranking_eva' ? 'Est. EVA' : 'CV'}</th></tr></thead>
            <tbody>
              ${entries
                .map(
                  (e) => `
                <tr class="${e.isPlayer ? 'mob-enc-row-cur' : ''}">
                  <td class="mono"><b>${e.rank}</b></td>
                  <td>${esc(e.name)}</td>
                  <td class="mono">${esc(e.rating)}</td>
                  <td class="mono">${moneyCompact(view === 'ranking_eva' ? e.cv * 0.045 : e.cv)}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (view === 'events') {
    const pm = ECONOMY_PHASE_META[s.economyPhase];
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        <div class="mob-enc-info-card">
          <div class="mob-enc-info-title" style="color:${pm.color};">${esc(pm.label)} Economy</div>
          <div class="mob-enc-info-sub">${esc(pm.summary)}</div>
        </div>
        ${(s.activeModifiers ?? [])
          .map(
            (m) => `
          <div class="mob-enc-info-card mob-enc-info-row">
            <span><b>${esc(m.itemName)}</b></span>
            <span class="mono ${m.speedModifierPct >= 0 ? 'pos' : 'neg'}">${m.speedModifierPct > 0 ? '+' : ''}${m.speedModifierPct}% (D${m.untilDay})</span>
          </div>`
          )
          .join('') || `<div class="mob-enc-note">No active production speed modifiers.</div>`}
      </div>
    `;
  }

  if (view === 'seasons') {
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        ${SEASONAL_CALENDAR.map(
          (sc) => `
          <div class="mob-enc-info-card ${s.activeSeason === sc.id ? 'active' : ''}">
            <div class="mob-enc-info-title">${esc(sc.label)} ${s.activeSeason === sc.id ? '<span class="tag good">ACTIVE</span>' : ''}</div>
            <div class="mob-enc-info-sub">${esc(sc.market)} · ${sc.items.map((id) => esc(RESOURCES[id]?.name ?? id)).join(', ')}</div>
          </div>`
        ).join('')}
      </div>
    `;
  }

  if (view === 'certificates') {
    const certs = s.certificates ?? [];
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        ${
          certs.length === 0
            ? `<div class="mob-enc-note">No certificates earned yet. Complete major production and trading milestones to earn certificates.</div>`
            : certs
                .map(
                  (c) => `
              <div class="mob-enc-info-card">
                <div class="mob-enc-info-title">${esc(c.title)} <span class="tag">${esc(c.tier.toUpperCase())}</span></div>
                <div class="mob-enc-info-sub">Day ${c.awardedDay} · ${esc(c.description)}</div>
              </div>`
                )
                .join('')
        }
      </div>
    `;
  }

  if (view === 'collectors') {
    const items = s.collectibles ?? [];
    return `
      <div class="mob-enc-subwrap">
        <div class="mob-enc-subtop">${backBtn}</div>
        ${
          items.length === 0
            ? `<div class="mob-enc-note">No seasonal collectibles owned yet. Participate in seasonal events and auctions to collect trophies.</div>`
            : items
                .map(
                  (it) => `
              <div class="mob-enc-info-card">
                <div class="mob-enc-info-title">${esc(it.name)} <span class="tag">${esc(it.rarity.toUpperCase())}</span></div>
                <div class="mob-enc-info-sub">Owned: ${it.ownedQty} · ${esc(it.description)}</div>
              </div>`
                )
                .join('')
        }
      </div>
    `;
  }

  return `
    <div class="mob-enc-subwrap">
      <div class="mob-enc-subtop">${backBtn}</div>
      <div class="mob-enc-info-card">
        <div class="mob-enc-info-title">Apex Supply Tycoon Supporters</div>
        <div class="mob-enc-info-sub">Thank you for building thriving supply chains across all 400 companies.</div>
      </div>
    </div>
  `;
}

export function renderEncyclopediaWiki(s: GameState, draft: UiDraft): string {
  const mob = isMobileMode(s);
  const canBack = draft.encHistoryIdx > 0;
  const canFwd = draft.encHistoryIdx < draft.encHistory.length - 1;
  const selectedName =
    draft.encSelectedType === 'item' && draft.encSelectedId
      ? RESOURCES[draft.encSelectedId]?.name ?? draft.encSelectedId
      : draft.encSelectedType === 'building' && draft.encSelectedId
        ? BUILDINGS[draft.encSelectedId]?.name ?? draft.encSelectedId
        : null;

  const q = draft.encSearch.trim().toLowerCase();
  const cat = draft.encCategory;

  const filteredItems = RESOURCE_LIST.filter((r) => {
    if (LEGACY_ITEM_IDS.has(r.id)) return false;
    if (cat !== 'all' && r.category !== cat) return false;
    if (q && !r.name.toLowerCase().includes(q) && !r.id.toLowerCase().includes(q)) return false;
    return true;
  });
  const filteredBuildings = BUILDING_LIST.filter((b) => {
    if (cat !== 'all' && b.category !== cat) return false;
    if (q && !b.name.toLowerCase().includes(q) && !b.type.toLowerCase().includes(q)) return false;
    return true;
  });

  const renderGroupedItems = () => {
    const groups = new Map<string, typeof filteredItems>();
    for (const r of filteredItems) {
      const k = r.category.toUpperCase();
      const list = groups.get(k) ?? [];
      list.push(r);
      groups.set(k, list);
    }
    if (groups.size === 0) {
      return `<div class="muted" style="text-align:center;padding:24px;">No resources match "${esc(draft.encSearch)}".</div>`;
    }
    if (mob) {
      return [...groups.entries()]
        .map(
          ([category, items]) => `
          <div class="mob-enc-group">
            <div class="mob-enc-cat-title">${esc(category)}</div>
            <div class="mob-enc-res-grid">
              ${items
                .map(
                  (r) => `
                <button class="mob-enc-res-card" data-action="enc-open-item" data-item="${esc(r.id)}">
                  <div class="mob-enc-res-img"><img src="${getItemArtworkUrl(r.id)}" alt="${esc(r.name)}" loading="lazy" decoding="async" /></div>
                  <div class="mob-enc-res-lbl">${esc(r.name)}</div>
                </button>`
                )
                .join('')}
            </div>
          </div>`
        )
        .join('');
    }
    return [...groups.entries()]
      .map(
        ([category, items]) => `
        <div style="margin-bottom:16px;">
          <div style="font-family:var(--font-heading);font-size:15px;font-weight:700;letter-spacing:0.05em;color:var(--text-0);margin:8px 0 8px;">${esc(category)}</div>
          <div class="simco-enc-grid">
            ${items
              .map(
                (r) => `
              <button class="simco-enc-tile" data-action="enc-open-item" data-item="${esc(r.id)}" title="${esc(r.name)} (${money(s.market[r.id]?.price ?? r.basePrice)})">
                <div class="simco-enc-tile-top">
                  <img src="${getItemArtworkUrl(r.id)}" alt="${esc(r.name)}" loading="lazy" decoding="async" />
                </div>
                <div class="simco-enc-tile-lbl">${esc(r.name)}</div>
              </button>`
              )
              .join('')}
          </div>
        </div>`
      )
      .join('');
  };

  const renderGroupedBuildings = () => {
    const groups = new Map<string, typeof filteredBuildings>();
    for (const b of filteredBuildings) {
      const k = b.category.toUpperCase();
      const list = groups.get(k) ?? [];
      list.push(b);
      groups.set(k, list);
    }
    if (groups.size === 0) {
      return `<div class="muted" style="text-align:center;padding:24px;">No buildings match "${esc(draft.encSearch)}".</div>`;
    }
    if (mob) {
      return [...groups.entries()]
        .map(
          ([category, list]) => `
          <div class="mob-enc-group">
            <div class="mob-enc-cat-title">${esc(category)}</div>
            <div class="mob-enc-bldg-grid">
              ${list
                .map(
                  (b) => `
                <button class="mob-enc-bldg-card" data-action="enc-open-building" data-building="${esc(b.type)}">
                  <img src="${getBuildingArtworkUrl(b.type, 1)}" alt="${esc(b.name)}" loading="lazy" decoding="async" />
                  <span class="mob-enc-bldg-pill">${esc(b.name)}</span>
                </button>`
                )
                .join('')}
            </div>
          </div>`
        )
        .join('');
    }
    return [...groups.entries()]
      .map(
        ([category, list]) => `
        <div style="margin-bottom:16px;">
          <div style="font-family:var(--font-heading);font-size:15px;font-weight:700;letter-spacing:0.05em;color:var(--text-0);margin:8px 0 8px;">${esc(category)}</div>
          <div class="simco-enc-grid">
            ${list
              .map(
                (b) => `
              <button class="simco-enc-tile" data-action="enc-open-building" data-building="${esc(b.type)}">
                <div class="simco-enc-tile-top">
                  <img src="${getBuildingArtworkUrl(b.type, 1)}" alt="${esc(b.name)}" loading="lazy" decoding="async" />
                </div>
                <div class="simco-enc-tile-lbl">${esc(b.name)}</div>
              </button>`
              )
              .join('')}
          </div>
        </div>`
      )
      .join('');
  };

  const isDetail = Boolean(draft.encSelectedType && draft.encSelectedId);

  if (mob) {
    const miscTitleMap: Record<UiDraft['encMiscView'], string> = {
      menu: 'MISCELLANEOUS',
      levels: 'LEVELS',
      ratings: 'COMPANY INVESTMENT RATING',
      ranking_cv: 'RANKING (CV)',
      ranking_eva: 'RANKING (EVA)',
      events: 'EVENTS',
      seasons: 'SEASONS',
      certificates: 'CERTIFICATES',
      collectors: 'COLLECTIBLES',
      supporters: 'SUPPORTERS',
    };
    const headerTitle = isDetail
      ? selectedName ?? ''
      : draft.encMode === 'companies'
        ? 'COMPANIES (400)'
        : draft.encMode === 'items'
          ? 'RESOURCES'
          : draft.encMode === 'misc'
            ? miscTitleMap[draft.encMiscView ?? 'menu']
            : 'BUILDINGS';
    return `
      <div class="mob-page-shell mob-enc-shell">
        <div class="mob-enc-header">
          ${
            isDetail
              ? `<button class="mob-enc-hdr-back" data-action="enc-clear" aria-label="Back">${uiIconImg('util_chevron_left', 15, 'mob-ui-ico-sm')}</button>`
              : ''
          }
          <span class="mob-enc-hdr-title">${esc(headerTitle)}</span>
        </div>
        ${
          !isDetail && (draft.encMode === 'items' || draft.encMode === 'buildings')
            ? `<div class="mob-enc-search-bar">
                 <input type="text" class="mob-enc-search-input" placeholder="Search encyclopedia" value="${esc(draft.encSearch)}" data-draft-input="encSearch" />
               </div>`
            : !isDetail && draft.encMode === 'companies' && !draft.rosterSelectedCompanyId
              ? `<div class="mob-enc-search-bar">
                   <input type="text" class="mob-enc-search-input" placeholder="Search name, #id, line, building, or tag..." value="${esc(draft.rosterSearch ?? '')}" data-draft-input="rosterSearch" />
                 </div>`
              : ''
        }
        <div class="mob-page-body mob-enc-body" data-scroll-id="enc-body">
          ${
            draft.encSelectedType === 'item' && draft.encSelectedId
              ? renderItemDetail(s, draft, draft.encSelectedId)
              : draft.encSelectedType === 'building' && draft.encSelectedId
                ? renderBuildingDetail(s, draft, draft.encSelectedId)
                : draft.encMode === 'companies'
                  ? renderRoster200Browser(s, draft)
                  : draft.encMode === 'misc'
                    ? renderEncMiscView(s, draft)
                    : draft.encMode === 'items'
                      ? renderGroupedItems()
                      : renderGroupedBuildings()
          }
        </div>
        <div class="mob-subnav-bar mob-subnav-3">
          <button class="mob-subnav-btn ${draft.encMode === 'items' ? 'active' : ''}" data-action="enc-mode" data-mode="items" title="Resources" aria-label="Resources">${uiIconImg('enc_resources', 20, 'mob-ui-ico-subnav')}</button>
          <button class="mob-subnav-btn ${draft.encMode === 'buildings' ? 'active' : ''}" data-action="enc-mode" data-mode="buildings" title="Buildings" aria-label="Buildings">${uiIconImg('enc_buildings', 20, 'mob-ui-ico-subnav')}</button>
          <button class="mob-subnav-btn ${draft.encMode === 'misc' || draft.encMode === 'companies' ? 'active' : ''}" data-action="enc-mode" data-mode="misc" title="Miscellaneous" aria-label="Miscellaneous">${uiIconImg('enc_misc', 20, 'mob-ui-ico-subnav')}</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="panel" style="padding:0;overflow:hidden;">
      <div class="wiki-nav-bar">
        <div class="wiki-breadcrumb">
          <button class="btn btn-xs" data-action="enc-back" ${canBack ? '' : 'disabled'}>←</button>
          <button class="btn btn-xs" data-action="enc-forward" ${canFwd ? '' : 'disabled'}>→</button>
          <button class="wiki-link" data-action="enc-clear">Encyclopedia</button>
          ${
            draft.encSelectedType
              ? `<span>›</span><span>${draft.encSelectedType === 'item' ? 'Resources' : 'Buildings'}</span><span>›</span><b>${esc(selectedName ?? '')}</b>`
              : ''
          }
        </div>
        <div style="font-family:var(--font-heading);font-size:16px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
          ${isDetail ? esc(selectedName ?? '') : draft.encMode === 'companies' ? 'COMPANIES (400)' : draft.encMode === 'misc' ? 'MISCELLANEOUS' : draft.encMode === 'items' ? 'RESOURCES' : 'BUILDINGS'}
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button class="btn btn-xs ${draft.encMode === 'buildings' && !isDetail ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="buildings">Buildings (${BUILDING_LIST.length})</button>
          <button class="btn btn-xs ${draft.encMode === 'items' && !isDetail ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="items">Resources (${RESOURCE_LIST.filter((r) => !LEGACY_ITEM_IDS.has(r.id)).length})</button>
          <button class="btn btn-xs ${draft.encMode === 'companies' && !isDetail ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="companies">Companies (400)</button>
        </div>
      </div>

      ${
        !isDetail
          ? draft.encMode === 'companies'
            ? draft.rosterSelectedCompanyId
              ? ''
              : `<div style="padding:8px 10px 0;">
                  <input type="text" class="search-input" style="margin-bottom:4px;font-size:13px;padding:7px 10px;" placeholder="Search name, #id, line, building, or tag..." value="${esc(draft.rosterSearch ?? '')}" data-draft-input="rosterSearch" />
                </div>`
            : draft.encMode === 'misc'
              ? ''
              : `<div style="padding:10px 12px 0;">
                  <input type="text" class="search-input" style="margin-bottom:4px;font-size:14px;padding:8px 12px;" placeholder="Search encyclopedia" value="${esc(draft.encSearch)}" data-draft-input="encSearch" />
                </div>`
          : ''
      }

      <div class="panel-body" data-scroll-id="enc-body" style="padding:10px;overflow-y:auto;max-height:calc(100vh - 220px);">
        ${
          draft.encSelectedType === 'item' && draft.encSelectedId
            ? renderItemDetail(s, draft, draft.encSelectedId)
            : draft.encSelectedType === 'building' && draft.encSelectedId
              ? renderBuildingDetail(s, draft, draft.encSelectedId)
              : draft.encMode === 'companies'
                ? renderRoster200Browser(s, draft)
                : draft.encMode === 'misc'
                  ? renderEncMiscView(s, draft)
                  : draft.encMode === 'items'
                    ? renderGroupedItems()
                    : renderGroupedBuildings()
        }
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;border-top:1px solid var(--border);background:var(--panel-bg);">
        <button class="btn" style="border:none;border-radius:0;height:38px;font-size:12px;font-weight:700;${draft.encMode === 'buildings' ? 'color:var(--primary-blue);background:var(--soft-info-bg);' : ''}" data-action="enc-mode" data-mode="buildings">Buildings</button>
        <button class="btn" style="border:none;border-left:1px solid var(--border);border-radius:0;height:38px;font-size:12px;font-weight:700;${draft.encMode === 'items' ? 'color:var(--primary-blue);background:var(--soft-info-bg);' : ''}" data-action="enc-mode" data-mode="items">Resources</button>
        <button class="btn" style="border:none;border-left:1px solid var(--border);border-radius:0;height:38px;font-size:12px;font-weight:700;${draft.encMode === 'companies' ? 'color:var(--primary-blue);background:var(--soft-info-bg);' : ''}" data-action="enc-mode" data-mode="companies">Companies</button>
      </div>
    </div>
  `;
}
