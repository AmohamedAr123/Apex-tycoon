import { BUILDING_ARTWORK_URL, getItemArtworkUrl } from '../config';
import {
  BUILDING_LIST,
  BUILDINGS,
  MATERIALS_PER_COST_UNIT,
  NON_EXCHANGEABLE_ITEMS,
  REF_PRICES_Q0,
  RESOURCE_LIST,
  RESOURCES,
  qualityMultiplier,
} from '../data/catalog';
import {
  computeWikiProfitPerHour,
  getBuildingVisualTier,
  getConstructionBreakdown,
  getEffectiveAoPct,
  getEffectiveProductionSpeed,
  getLotQty,
  getSpotPrice,
  getStockQty,
  getTransportCost,
  getWikiBuildingDetails,
  getWikiItemDetails,
} from '../sim/engine';
import type { GameState } from '../types';
import type { UiDraft } from './render';

function esc(v: string): string {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function money(n: number): string {
  const abs = Math.abs(n);
  const s = abs >= 1000 ? abs.toLocaleString('en-US', { maximumFractionDigits: 2 }) : abs.toFixed(2);
  return n < 0 ? `-$${s}` : `$${s}`;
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
  const w = 460;
  const h = 110;
  const pad = 12;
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
  return `
    <div style="display:flex;gap:12px;font-size:11px;margin-bottom:4px;flex-wrap:wrap;">
      <span class="mono muted">Min: <b>${money(min)}</b></span>
      <span class="mono muted">Avg: <b>${money(avg)}</b></span>
      <span class="mono muted">Max: <b>${money(max)}</b></span>
      <span class="mono muted">${history.length}h window</span>
    </div>
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:110px;border:1px solid var(--border);border-radius:4px;background:var(--well-bg);">
      <polyline fill="none" stroke="var(--primary-blue, #3b82f6)" stroke-width="2" points="${pts}" />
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
      return 'Campus limit: 1 Bank max. Reduces corporate upkeep and exchange clearing fees.';
    case 'academy':
      return 'Executive Academy: unlocks 1 Apprentice slot per 5 combined Academy levels (up to 4 slots). Apprentices contribute 50% passive skill.';
    case 'restaurant':
      return 'Restaurant: 1.18× hourly wage multiplier. Configure Salad, Main, Drink, and seating style (Economy/Luxury) across 12h cycles.';
    case 'sales_offices':
      return 'Sales Office: exclusive channel for non-exchangeable aerospace goods (564 / level XP per delivered order).';
    case 'mine':
    case 'oil_rig':
    case 'quarry':
      return 'Abundance site: Gaussian abundance roll on build, 0.032%/day decay, prospecting bonus XP (Mine/Oil Rig 4h/146 XP, Quarry 3h/110 XP).';
    case 'park':
    case 'lake':
    case 'castle':
      return 'Recreation facility: boosts production speed across your campus (production only) and awards 120 XP/hr over 7-day cycles.';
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
  const q = Math.max(0, Math.min(12, draft.encCalcQuality ?? 0));
  const lv = Math.max(1, Math.min(100, draft.encCalcLevel ?? 1));
  const profitCalc = computeWikiProfitPerHour(
    s,
    itemId,
    lv,
    q,
    draft.encCalcRobots,
    draft.encCalcSourceMode,
    draft.encCalcChannel
  );
  const reqResearchRes = RESOURCES[det.reqResearchItemId];
  const reqResearchStock = Math.floor(getStockQty(s, det.reqResearchItemId, 0));
  const patPct = Math.min(100, Math.round((det.ownedPatents / Math.max(1, det.patentsForNextQ)) * 100));
  const trStd = getTransportCost(itemId, 1, false);
  const trCtr = getTransportCost(itemId, 1, true);

  return `
    <div class="wiki-hero">
      <img class="wiki-hero-thumb" src="${getItemArtworkUrl(itemId)}" alt="${esc(item.name)}" loading="lazy" decoding="async" />
      <div style="flex:1;min-width:200px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <h3 style="margin:0;font-size:17px;">${esc(item.name)}</h3>
          <span class="tag">${esc(item.category)}</span>
          <span class="mono tiny muted">${esc(item.id)}</span>
          <span class="tag ${det.isExchangeable ? 'good' : 'warn'}">${
            det.isExchangeable ? 'Exchangeable' : 'Non-Exchangeable · Sales Office / Contracts Only'
          }</span>
          ${activeMod ? `<span class="tag ${activeMod.speedModifierPct >= 0 ? 'good' : 'bad'}">Speed ${activeMod.speedModifierPct > 0 ? '+' : ''}${activeMod.speedModifierPct}% (${Math.max(0, activeMod.untilDay - s.day)}d left)</span>` : ''}
        </div>
        <div class="tiny muted" style="margin-top:4px;">
          Spot Q0: <b class="mono">${money(entry?.price ?? item.basePrice)}</b> ·
          Owned (all Q): <b class="mono">${Math.floor(det.totalOwnedQty).toLocaleString()}</b> ·
          Unlocked: <b class="mono">Q${det.unlockedQ}</b> ·
          Transport: <b class="mono">${item.transportPerUnit}</b> u/item
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
          ${
            det.isExchangeable
              ? `<button class="btn primary tiny" data-action="jump-market" data-item="${esc(itemId)}">Trade on Exchange</button>`
              : `<button class="btn primary tiny" data-action="jump-sales-office">Go to Sales Office</button>`
          }
          ${producerBuilding ? `<button class="btn tiny" data-action="enc-open-building" data-building="${esc(producerBuilding.type)}">Producer: ${esc(producerBuilding.shortName)}</button>` : ''}
          ${ownedPlot ? `<button class="btn tiny" data-action="jump-plot" data-plot="${ownedPlot.index}">Go to Plot #${ownedPlot.index + 1}</button>` : ''}
          <button class="btn tiny" data-action="jump-rd">Open R&amp;D Lab</button>
        </div>
      </div>
    </div>

    <div class="wiki-grid-2">
      <div class="wiki-section">
        <div class="wiki-section-title">Production Recipe &amp; Source Building</div>
        ${
          producerBuilding && producerRecipe
            ? `
              <div style="margin-bottom:6px;font-size:12px;">
                Produced in <button class="wiki-link" data-action="enc-open-building" data-building="${esc(producerBuilding.type)}">${esc(producerBuilding.name)}</button>
                · <span class="mono">${(producerRecipe.l1UnitsPerHour ?? producerRecipe.outputQty / Math.max(0.1, producerRecipe.hoursPerBatch)).toFixed(2)} u/hr @ L1</span>
                ${ownedPlot ? `· <span class="mono pos">Eff. ${(
                  (producerRecipe.l1UnitsPerHour ?? producerRecipe.outputQty / Math.max(0.1, producerRecipe.hoursPerBatch)) *
                  ownedPlot.level *
                  getEffectiveProductionSpeed(s, ownedPlot, itemId)
                ).toFixed(2)} u/hr (Plot #${ownedPlot.index + 1})</span>` : ''}
              </div>
              ${
                producerRecipe.inputs.length === 0
                  ? `<div class="tiny muted">No input ingredients required (primary extraction / utility).</div>`
                  : `
                    <table class="wiki-table">
                      <thead><tr><th>Ingredient</th><th>Qty/u</th><th>Your Stock</th><th>Spot Q0</th><th>Subtotal</th></tr></thead>
                      <tbody>
                        ${producerRecipe.inputs
                          .map((inp) => {
                            const perU = inp.qty / Math.max(1, producerRecipe.outputQty);
                            const sp = getSpotPrice(s, inp.itemId, 0);
                            return `
                              <tr>
                                <td><button class="wiki-link" data-action="enc-open-item" data-item="${esc(inp.itemId)}">
                                  <img src="${getItemArtworkUrl(inp.itemId)}" style="width:16px;height:16px;object-fit:contain;" loading="lazy" decoding="async" />
                                  ${esc(RESOURCES[inp.itemId]?.name ?? inp.itemId)}
                                </button></td>
                                <td class="mono">${perU.toFixed(perU < 1 ? 3 : 2)}</td>
                                <td class="mono">${Math.floor(getStockQty(s, inp.itemId, 0)).toLocaleString()}</td>
                                <td class="mono">${money(sp)}</td>
                                <td class="mono">${money(perU * sp)}</td>
                              </tr>
                            `;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  `
              }
            `
            : `<div class="tiny muted">Special/seasonal resource with no standard building recipe.</div>`
        }
      </div>

      <div class="wiki-section">
        <div class="wiki-section-title">Research &amp; Patent Progress</div>
        <div style="font-size:12px;margin-bottom:6px;">
          Required item: <button class="wiki-link" data-action="enc-open-item" data-item="${esc(det.reqResearchItemId)}">${esc(reqResearchRes?.name ?? det.reqResearchItemId)}</button>
          <span class="mono muted">(Owned: ${reqResearchStock})</span>
        </div>
        <div class="tiny muted" style="margin-bottom:4px;">
          Unlocked: <b class="mono">Q${det.unlockedQ}</b> · Patents: <b class="mono">${det.ownedPatents.toLocaleString()} / ${det.patentsForNextQ.toLocaleString()}</b> (${patPct}%) · Roll chance: <b class="mono">${det.patentProbPct}%</b>/unit
        </div>
        <div class="progress-bar-wrap" style="margin-bottom:8px;">
          <div class="progress-bar-fill" style="width:${patPct}%;"></div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn tiny primary" data-action="roll-patents" data-item="${esc(itemId)}" data-qty="1">Apply 1 RP</button>
          <button class="btn tiny" data-action="roll-patents" data-item="${esc(itemId)}" data-qty="16">Apply 16 RP</button>
        </div>
        <div class="tiny muted" style="margin-top:8px;">
          Logistics: Exchange transport <b>${trStd}</b> u · B2B contract transport (50%) <b>${trCtr}</b> u.
        </div>
      </div>
    </div>

    <div class="wiki-section">
      <div class="wiki-section-title">Used In (Reverse Lookup · ${usedIn.length})</div>
      ${
        usedIn.length === 0
          ? `<div class="tiny muted">Not used as a direct input in any current building recipe.</div>`
          : `<div class="wiki-chip-grid">
              ${usedIn
                .map(
                  (u) => `
                <button class="wiki-chip-card" data-action="enc-open-item" data-item="${esc(u.outputId)}">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <img src="${getItemArtworkUrl(u.outputId)}" style="width:24px;height:24px;object-fit:contain;" loading="lazy" decoding="async" />
                    <b style="font-size:12px;">${esc(u.outputName)}</b>
                  </div>
                  <div class="tiny muted">${esc(u.buildingName)} · Uses <span class="mono">${u.qtyPerOutput}</span>/u</div>
                  <div class="tiny mono">Spot: ${money(u.outputSpotPrice)}</div>
                </button>`
                )
                .join('')}
            </div>`
      }
    </div>

    ${
      soldAtBuildings.length > 0
        ? `
      <div class="wiki-section">
        <div class="wiki-section-title">Retail / Sold At</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${soldAtBuildings
            .map(
              (b) =>
                `<button class="btn tiny" data-action="enc-open-building" data-building="${esc(b.buildingType)}">${esc(b.buildingName)}</button>`
            )
            .join('')}
          <span class="tiny muted">Base demand: <b class="mono">${item.retailBaseDemandPerHr}</b> u/hr</span>
        </div>
      </div>`
        : ''
    }

    <div class="wiki-section">
      <div class="wiki-section-title">Live Profit / Hr Calculator</div>
      <div class="wiki-calc-controls">
        <label>Level<input type="number" min="1" max="100" value="${lv}" data-wiki-calc="level" /></label>
        <label>Quality<input type="number" min="0" max="12" value="${q}" data-wiki-calc="quality" /></label>
        <label>Source
          <select data-wiki-calc="source">
            <option value="spot" ${draft.encCalcSourceMode === 'spot' ? 'selected' : ''}>Exchange Spot</option>
            <option value="own" ${draft.encCalcSourceMode === 'own' ? 'selected' : ''}>Own Warehouse Cost</option>
          </select>
        </label>
        <label>Channel
          <select data-wiki-calc="channel">
            <option value="exchange" ${draft.encCalcChannel === 'exchange' ? 'selected' : ''}>Exchange (-3% fee)</option>
            <option value="contract" ${draft.encCalcChannel === 'contract' ? 'selected' : ''}>Contract (0% / 50% Tr)</option>
            <option value="retail" ${draft.encCalcChannel === 'retail' ? 'selected' : ''}>Retail</option>
          </select>
        </label>
        <label style="flex-direction:row;align-items:center;gap:4px;margin-bottom:4px;">
          <input type="checkbox" style="min-width:auto;" data-wiki-calc="robots" ${draft.encCalcRobots ? 'checked' : ''} /> Robots (-3% wage)
        </label>
      </div>
      ${
        profitCalc
          ? `
        <div class="kpi-grid">
          <div class="kpi-tile"><span class="k">Units / Hr</span><span class="v mono">${profitCalc.unitsPerHr}</span></div>
          <div class="kpi-tile"><span class="k">Profit / Hr</span><span class="v mono ${profitCalc.profitPerHr >= 0 ? 'pos' : 'neg'}">${money(profitCalc.profitPerHr)}</span></div>
          <div class="kpi-tile"><span class="k">Profit / Day (24h)</span><span class="v mono ${profitCalc.profitPerHr >= 0 ? 'pos' : 'neg'}">${money(profitCalc.profitPerHr * 24)}</span></div>
          <div class="kpi-tile"><span class="k">Margin</span><span class="v mono">${profitCalc.marginPct.toFixed(1)}%</span></div>
          <div class="kpi-tile"><span class="k">Break-Even Price</span><span class="v mono">${money(profitCalc.breakEven)}</span></div>
        </div>
        <div class="tiny muted" style="margin-top:6px;">
          Rev/hr: <b class="mono">${money(profitCalc.revenuePerHr)}</b> · Inputs/hr: <b class="mono">${money(profitCalc.inputCostPerHr)}</b> · Wages/hr: <b class="mono">${money(profitCalc.wagePerHr)}</b> · Fees+Tr/hr: <b class="mono">${money(profitCalc.feeAndTrPerHr)}</b>
        </div>`
          : `<div class="tiny muted">No standard production calculator available for this resource.</div>`
      }
    </div>

    <div class="wiki-section">
      <div class="wiki-section-title">Price History Chart</div>
      ${svgPriceChart(entry?.history ?? [])}
    </div>

    <div class="wiki-section">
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
                <tr style="${qi === q ? 'background:rgba(59,130,246,0.1);' : ''}">
                  <td class="mono"><b>Q${qi}</b></td>
                  <td class="mono">${money(sp)}</td>
                  <td class="mono">${qty > 0 ? Math.floor(qty).toLocaleString() : '—'}</td>
                  <td class="mono">${lot ? money(lot.avgCost) : '—'}</td>
                  <td class="mono">${qi === 0 ? 'Q0' : `Q${qi - 1}`}</td>
                  <td>${unlocked ? '<span class="tag good">Yes</span>' : '<span class="tag">Locked</span>'}</td>
                  <td class="mono">${item.retailEligible ? money(sp * 1.18 * qualityMultiplier(0)) : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderBuildingDetail(s: GameState, draft: UiDraft, buildingType: string): string {
  const det = getWikiBuildingDetails(s, buildingType);
  if (!det) return `<div class="panel-body">Building not found.</div>`;
  const { def, maxLevel, baseWageL1, ownedPlots, aoPct } = det;
  const targetLv = Math.max(1, Math.min(maxLevel, draft.encCalcLevel ?? 1));
  const rules = getSpecialRulesText(buildingType);
  const effWageTarget = baseWageL1 * targetLv * (1 + aoPct / 100);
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
  const capShow = Math.min(maxLevel, Math.max(10, targetLv));
  for (let lv = 2; lv <= capShow; lv++) {
    const bd = getConstructionBreakdown(s, buildingType, lv);
    upgradeRows.push(`
      <tr style="${lv === targetLv ? 'background:rgba(59,130,246,0.1);' : ''}">
        <td class="mono"><b>Lv.${lv}</b></td>
        <td class="mono">${bd.costUnits * bd.upgradeMultiplier}</td>
        <td class="mono">${bd.missingItems.map((m) => `${m.need}${m.itemId === 'reinforced_concrete' ? 'RC' : m.itemId === 'bricks' ? 'Br' : m.itemId === 'planks' ? 'Pl' : 'CU'}`).join(' · ')}</td>
        <td class="mono">${money(bd.targetReferenceValueUsd)}</td>
        <td class="mono">${money(bd.marketCostUsd)}</td>
        <td class="mono">${fmtDur(bd.buildDurationHours)}</td>
      </tr>
    `);
  }

  return `
    <div class="wiki-hero">
      <img class="wiki-hero-thumb" src="${BUILDING_ARTWORK_URL}/${esc(buildingType)}.png" alt="${esc(def.name)}" />
      <div style="flex:1;min-width:200px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <h3 style="margin:0;font-size:17px;">${esc(def.name)}</h3>
          <span class="tag">${esc(def.category)}</span>
          <span class="tag">Max Lv.${maxLevel}</span>
          ${def.eligibleForRobots ? `<span class="tag good">Eligible for Robots</span>` : ''}
          ${def.hasAbundance ? `<span class="tag warn">Abundance / Prospecting</span>` : ''}
          ${def.isRetail ? `<span class="tag blue">Retail Storefront</span>` : ''}
        </div>
        <div class="tiny muted" style="margin-top:4px;">${esc(def.description)}</div>
      </div>
    </div>

    ${rules ? `<div class="wiki-callout"><b>Special Rules:</b> ${esc(rules)}</div>` : ''}

    <div class="wiki-section">
      <div class="wiki-section-title">Items Produced or Sold</div>
      ${
        def.recipes.length > 0
          ? `<table class="wiki-table">
              <thead><tr><th>Output</th><th>L1 u/hr</th><th>Inputs</th><th>Spot Q0</th></tr></thead>
              <tbody>
                ${def.recipes
                  .map(
                    (r) => `
                  <tr>
                    <td><button class="wiki-link" data-action="enc-open-item" data-item="${esc(r.outputId)}">
                      <img src="${getItemArtworkUrl(r.outputId)}" style="width:18px;height:18px;object-fit:contain;" loading="lazy" decoding="async" />
                      ${esc(RESOURCES[r.outputId]?.name ?? r.outputId)}
                    </button></td>
                    <td class="mono">${(r.l1UnitsPerHour ?? r.outputQty / Math.max(0.1, r.hoursPerBatch)).toFixed(2)}</td>
                    <td>${
                      r.inputs.length === 0
                        ? '<span class="tiny muted">None</span>'
                        : r.inputs
                            .map(
                              (inp) =>
                                `<button class="wiki-link" style="margin-right:6px;font-size:11px;" data-action="enc-open-item" data-item="${esc(inp.itemId)}">${inp.qty}× ${esc(RESOURCES[inp.itemId]?.name ?? inp.itemId)}</button>`
                            )
                            .join('')
                    }</td>
                    <td class="mono">${money(getSpotPrice(s, r.outputId, 0))}</td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : def.sellsItems && def.sellsItems.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${def.sellsItems
                  .map(
                    (id) =>
                      `<button class="btn tiny" data-action="enc-open-item" data-item="${esc(id)}">${esc(RESOURCES[id]?.name ?? id)}</button>`
                  )
                  .join('')}
              </div>`
            : `<div class="tiny muted">Support / campus facility with no direct recipe outputs.</div>`
      }
    </div>

    <div class="wiki-grid-2">
      <div class="wiki-section">
        <div class="wiki-section-title">Hourly Wage, Robots &amp; Target Level</div>
        <div class="wiki-calc-controls">
          <label>Target Level (1–${maxLevel})<input type="number" min="1" max="${maxLevel}" value="${targetLv}" data-wiki-calc="level" /></label>
        </div>
        <div class="tiny" style="line-height:1.7;">
          Base Wage (L1): <b class="mono">${money(baseWageL1)}/hr</b><br/>
          Effective Wage (Lv.${targetLv}, AO ${aoPct.toFixed(1)}%): <b class="mono">${money(effWageTarget)}/hr</b><br/>
          ${def.eligibleForRobots ? `With Robots (-3%): <b class="mono pos">Save ${money(effWageTarget * 0.03)}/hr (${money(effWageTarget * 0.03 * 24)}/day)</b>` : 'Robots not eligible for this facility.'}
        </div>
      </div>

      <div class="wiki-section">
        <div class="wiki-section-title">Scrap Material Return (Lv.${targetLv})</div>
        <div class="tiny" style="line-height:1.7;">
          Reinforced Concrete: <b class="mono">${scrapRc.toLocaleString()}</b><br/>
          Bricks: <b class="mono">${scrapBr.toLocaleString()}</b> · Planks: <b class="mono">${scrapPl.toLocaleString()}</b> · CU: <b class="mono">${scrapCu.toLocaleString()}</b><br/>
          Q0 Baseline Value: <b class="mono">${money(scrapVal)}</b>
        </div>
      </div>
    </div>

    <div class="wiki-section">
      <div class="wiki-section-title">Visual Level Tiers</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${[1, 2, 3, 6, 10, 15]
          .map((lv) => {
            const t = getBuildingVisualTier(lv);
            const rom = ['I', 'II', 'III', 'IV', 'V', 'VI'][t - 1];
            const col = ['#94a3b8', '#38bdf8', '#34d399', '#a78bfa', '#f59e0b', '#fbbf24'][t - 1];
            return `<span class="tier-badge" style="color:${col};">Lv.${lv}+ · Tier ${rom}</span>`;
          })
          .join('')}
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

export function renderEncyclopediaWiki(s: GameState, draft: UiDraft): string {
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
    return [...groups.entries()]
      .map(
        ([category, items]) => `
        <div style="margin-bottom:14px;">
          <div style="font-family:var(--font-heading);font-size:15px;font-weight:700;letter-spacing:0.04em;color:var(--text-0);margin:8px 0 6px;">${esc(category)}</div>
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
    return [...groups.entries()]
      .map(
        ([category, list]) => `
        <div style="margin-bottom:14px;">
          <div style="font-family:var(--font-heading);font-size:15px;font-weight:700;letter-spacing:0.04em;color:var(--text-0);margin:8px 0 6px;">${esc(category)}</div>
          <div class="simco-enc-grid">
            ${list
              .map(
                (b) => `
              <button class="simco-enc-tile" data-action="enc-open-building" data-building="${esc(b.type)}">
                <div class="simco-enc-tile-top">
                  <img src="${BUILDING_ARTWORK_URL}/${esc(b.type)}.png" alt="${esc(b.name)}" loading="lazy" decoding="async" />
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
          ${isDetail ? esc(selectedName ?? '') : draft.encMode === 'items' ? 'RESOURCES' : 'BUILDINGS'}
        </div>
        <div style="display:flex;gap:4px;">
          <button class="btn btn-xs ${draft.encMode === 'buildings' && !isDetail ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="buildings">Buildings (${BUILDING_LIST.length})</button>
          <button class="btn btn-xs ${draft.encMode === 'items' && !isDetail ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="items">Resources (${RESOURCE_LIST.length})</button>
        </div>
      </div>

      ${
        !isDetail
          ? `<div style="padding:10px 12px 0;">
              <input type="text" class="search-input" style="margin-bottom:4px;font-size:14px;padding:8px 12px;" placeholder="Search encyclopedia" value="${esc(draft.encSearch)}" data-draft-input="encSearch" />
            </div>`
          : ''
      }

      <div class="panel-body" data-scroll-id="enc-body" style="padding:12px;overflow-y:auto;max-height:calc(100vh - 220px);">
        ${
          draft.encSelectedType === 'item' && draft.encSelectedId
            ? renderItemDetail(s, draft, draft.encSelectedId)
            : draft.encSelectedType === 'building' && draft.encSelectedId
              ? renderBuildingDetail(s, draft, draft.encSelectedId)
              : draft.encMode === 'items'
                ? renderGroupedItems()
                : renderGroupedBuildings()
        }
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--border);background:var(--panel-bg);">
        <button class="btn" style="border:none;border-radius:0;height:40px;font-weight:700;${draft.encMode === 'buildings' ? 'color:var(--primary-blue);background:var(--soft-info-bg);' : ''}" data-action="enc-mode" data-mode="buildings">🏢 Buildings</button>
        <button class="btn" style="border:none;border-left:1px solid var(--border);border-radius:0;height:40px;font-weight:700;${draft.encMode === 'items' ? 'color:var(--primary-blue);background:var(--soft-info-bg);' : ''}" data-action="enc-mode" data-mode="items">✨ Resources</button>
      </div>
    </div>
  `;
}
