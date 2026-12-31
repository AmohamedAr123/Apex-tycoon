import {
  ABUNDANCE_SPECS,
  BASE_PATENT_PROBABILITY,
  BUILDING_LIST,
  BUILDINGS,
  ECONOMY_PHASE_META,
  EXCHANGE_MARKET_FEE_RATE,
  EXEC_SCIENCE_PATENT_PROB_PER_POINT,
  EXPECTED_RESEARCH_PER_PATENT,
  LEGACY_ITEM_IDS,
  LEVEL_XP_TABLE,
  MATERIALS_PER_COST_UNIT,
  MAX_BUILDING_PLOTS,
  NEW_PLAYER_SPEEDUP_MAX_LEVEL,
  NEW_PLAYER_SPEEDUP_MULT,
  PATENTS_PER_QUALITY,
  REF_PRICES_Q0,
  RESOURCE_LIST,
  RESOURCES,
  createDefaultGameSettings,
  getBuildingTierMeta,
  getRequiredResearchItem,
  getRetailCurveForItem,
  itemSupportsQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import { renderSearchableItemPicker } from './itemPicker';
import {
  estimateRetailUnitsPerHour,
  getConstructionBreakdown,
  getEffectiveAoPct,
  getPatentProbability,
  getStockQty,
  getTransportCost,
  xpForNextLevel,
} from '../sim/engine';
import type { BuildingType, EconomyPhase, GameState, ResourceId, SimCalcPriceSource } from '../types';

export type SimModuleId = 'chain' | 'build' | 'retail' | 'contract' | 'abundance' | 'research' | 'xp';

export interface SimulatorUiState {
  activeModule: SimModuleId;
  // SIM-01: Production Chain
  chainProductId: ResourceId;
  chainQuality: number;
  chainQtyPerHour: number;
  chainPhase: EconomyPhase;
  chainSubtractWarehouse: boolean;
  chainBuyMode: 'buy' | 'make';
  chainExtraProducts: ResourceId[];
  // SIM-02: Building & Upgrade Calculator
  buildType: BuildingType;
  buildStartLevel: number;
  buildTargetLevel: number;
  buildQty: number;
  buildPriceSource: SimCalcPriceSource;
  buildCustomPrice: number;
  buildNewPlayerSpeedup: boolean;
  // SIM-03: Retail Optimizer
  retailItemId: ResourceId;
  retailQuality: number;
  retailLevel: number;
  retailPrice: number;
  // SIM-04: Contract vs Exchange
  ctrItemId: ResourceId;
  ctrQuality: number;
  ctrQty: number;
  ctrDiscountPct: number;
  // SIM-05: Abundance & Prospecting
  abBuildingType: BuildingType;
  abTargetPct: number;
  // SIM-06: Research & Patents
  resItemId: ResourceId;
  resFromQ: number;
  resToQ: number;
  resUseParity: boolean;
  // SIM-07: Level & XP ETA
  xpTargetLevel: number;
  xpActiveSlots: number;
  xpUseParity: boolean;
}

export function createDefaultSimulatorState(s: GameState): SimulatorUiState {
  const saved = s.simcalcLastScenario;
  const prodDefault = (saved?.productId && RESOURCES[saved.productId] ? saved.productId : 'smart_phones') as ResourceId;
  const bDefault = (saved?.buildingType && BUILDINGS[saved.buildingType] ? saved.buildingType : 'electronics_factory') as BuildingType;
  return {
    activeModule: 'chain',
    chainProductId: prodDefault,
    chainQuality: 0,
    chainQtyPerHour: 10,
    chainPhase: s.economyPhase,
    chainSubtractWarehouse: true,
    chainBuyMode: 'make',
    chainExtraProducts: [],
    buildType: bDefault,
    buildStartLevel: 1,
    buildTargetLevel: Math.max(2, saved?.targetLevel ?? 5),
    buildQty: 1,
    buildPriceSource: s.settings?.simcalc?.defaultPriceSource ?? s.settings?.sim?.defaultPriceSource ?? 'live',
    buildCustomPrice: 1,
    buildNewPlayerSpeedup: s.playerLevel <= NEW_PLAYER_SPEEDUP_MAX_LEVEL,
    retailItemId: 'smart_phones',
    retailQuality: 0,
    retailLevel: 1,
    retailPrice: s.market.smart_phones?.price ? Math.round(s.market.smart_phones.price * 1.45) : 520,
    ctrItemId: 'apples',
    ctrQuality: 0,
    ctrQty: 100,
    ctrDiscountPct: 2,
    abBuildingType: 'mine',
    abTargetPct: 85,
    resItemId: 'smart_phones',
    resFromQ: s.qualityUnlocks.smart_phones ?? 0,
    resToQ: Math.min(12, (s.qualityUnlocks.smart_phones ?? 0) + 3),
    resUseParity: true,
    xpTargetLevel: Math.min(60, Math.max(s.playerLevel + 5, 20)),
    xpActiveSlots: Math.max(1, s.plots.filter((p) => p.buildingType).length),
    xpUseParity: true,
  };
}

function esc(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString()}`;
}

function findRecipeForItem(itemId: ResourceId) {
  for (const b of BUILDING_LIST) {
    for (const r of b.recipes) {
      if (r.outputId === itemId) return { building: b, recipe: r };
    }
  }
  return null;
}

interface ChainNode {
  itemId: ResourceId;
  qtyPerHr: number;
  depth: number;
  unitBuyCost: number;
  buildingName?: string;
  children: ChainNode[];
}

function buildChainTree(
  s: GameState,
  itemId: ResourceId,
  qtyPerHr: number,
  buyMode: 'buy' | 'make',
  depth = 0,
  visited = new Set<string>()
): ChainNode {
  const unitBuyCost = s.market[itemId]?.price ?? RESOURCES[itemId]?.basePrice ?? 1;
  const node: ChainNode = { itemId, qtyPerHr, depth, unitBuyCost, children: [] };
  if (buyMode === 'buy' || depth >= 4 || visited.has(itemId)) return node;
  const found = findRecipeForItem(itemId);
  if (!found) return node;
  node.buildingName = found.building.shortName;
  const nextVisited = new Set(visited);
  nextVisited.add(itemId);
  const ratio = qtyPerHr / Math.max(0.01, found.recipe.outputQty);
  for (const inp of found.recipe.inputs) {
    node.children.push(buildChainTree(s, inp.itemId, inp.qty * ratio, buyMode, depth + 1, nextVisited));
  }
  return node;
}

function collectShoppingList(node: ChainNode, out: Map<ResourceId, number>): void {
  if (node.children.length === 0) {
    out.set(node.itemId, (out.get(node.itemId) ?? 0) + node.qtyPerHr);
    return;
  }
  for (const c of node.children) collectShoppingList(c, out);
}

function renderChainTreeHtml(node: ChainNode): string {
  const r = RESOURCES[node.itemId];
  const pad = node.depth * 18;
  const icon = node.depth === 0 ? '🎯' : node.children.length > 0 ? '🏭' : '📦';
  const row = `<div class="sim-tree-row" style="padding-left:${pad + 6}px;border-bottom:1px solid var(--border);padding-top:4px;padding-bottom:4px;display:flex;justify-content:space-between;font-size:12px;">
    <span>${icon} <b>${esc(r?.name ?? node.itemId)}</b> ${node.buildingName ? `<span class="text-muted">(${esc(node.buildingName)})</span>` : ''}</span>
    <span class="mono">${node.qtyPerHr.toFixed(1)}/hr · $${(node.qtyPerHr * node.unitBuyCost).toFixed(2)}</span>
  </div>`;
  return row + node.children.map((c) => renderChainTreeHtml(c)).join('');
}

function renderSim01Chain(s: GameState, ui: SimulatorUiState): string {
  const settings = s.settings ?? createDefaultGameSettings();
  const items = [ui.chainProductId, ...ui.chainExtraProducts.filter((x) => x !== ui.chainProductId)];
  const phaseMult = ECONOMY_PHASE_META[ui.chainPhase].prodMult;
  const shop = new Map<ResourceId, number>();
  let totalRevHr = 0;
  let totalWageHr = 0;
  const treesHtml: string[] = [];

  const chainSupportsQ = itemSupportsQuality(ui.chainProductId);
  const chainQ = sanitizeItemQuality(ui.chainProductId, ui.chainQuality);
  for (const itemId of items) {
    const spot = s.market[itemId]?.price ?? RESOURCES[itemId]?.basePrice ?? 1;
    const effQ = sanitizeItemQuality(itemId, chainQ);
    const qMult = effQ === 0 ? 1 : 1 + Math.log1p(effQ * 0.45) * 0.22 + effQ * 0.03;
    totalRevHr += spot * qMult * ui.chainQtyPerHour * (1 - EXCHANGE_MARKET_FEE_RATE);
    const tree = buildChainTree(s, itemId, ui.chainQtyPerHour / phaseMult, ui.chainBuyMode);
    treesHtml.push(renderChainTreeHtml(tree));
    collectShoppingList(tree, shop);
    const found = findRecipeForItem(itemId);
    if (found) {
      totalWageHr += (found.building.wagePerHr ?? 0) * (1 + getEffectiveAoPct(s) / 100);
    }
  }

  let rawBuyCostHr = 0;
  const shopRows: string[] = [];
  for (const [id, needHr] of shop.entries()) {
    const unit = s.market[id]?.price ?? RESOURCES[id]?.basePrice ?? 1;
    const wh = Math.floor(getStockQty(s, id, 0));
    const netNeed = ui.chainSubtractWarehouse ? Math.max(0, needHr - wh) : needHr;
    const cost = netNeed * unit;
    rawBuyCostHr += cost;
    shopRows.push(`<tr>
      <td>${esc(RESOURCES[id]?.name ?? id)}</td>
      <td class="mono">${needHr.toFixed(1)}</td>
      <td class="mono">${wh.toLocaleString()}</td>
      <td class="mono"><b>${netNeed.toFixed(1)}</b></td>
      <td class="mono">$${unit.toFixed(2)}</td>
      <td class="mono">${fmtUsd(cost)}</td>
    </tr>`);
  }

  const netProfitHr = totalRevHr - rawBuyCostHr - totalWageHr;
  const breakEvenUnit = ui.chainQtyPerHour > 0 ? (rawBuyCostHr + totalWageHr) / ui.chainQtyPerHour : 0;
  const phaseCompare = (['recession', 'normal', 'boom'] as EconomyPhase[]).map((ph) => {
    const pm = ECONOMY_PHASE_META[ph].prodMult;
    const adjRev = totalRevHr * (phaseMult / pm);
    const adjNet = adjRev - rawBuyCostHr - totalWageHr;
    return `<div class="well" style="flex:1;min-width:120px;text-align:center;">
      <div style="font-size:11px;color:var(--text-2);font-weight:700;text-transform:uppercase;">${ECONOMY_PHASE_META[ph].label}</div>
      <div class="mono" style="font-size:15px;font-weight:700;color:${adjNet >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)'};">${fmtUsd(adjNet)}/hr</div>
    </div>`;
  }).join('');

  return `<div class="panel-card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
      <div>
        <h3 style="margin:0;">SIM-01 · Production Chain &amp; Profit Calculator</h3>
        <div class="text-muted" style="font-size:12px;">Recursive Make vs Buy tree, shopping list with warehouse subtraction, and Rec/Normal/Boom PPHPL compare.</div>
      </div>
      <button class="btn btn-sm btn-primary" data-action="sim-save-scenario">Save Scenario</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:12px;">
      <div class="field-lbl">Product
        ${renderSearchableItemPicker({
          pickerId: 'sim-chain-product',
          scope: 'producible',
          value: ui.chainProductId,
          field: 'chainProductId',
          className: 'form-control',
          ariaLabel: 'Select production chain product',
        })}
      </div>
      <label class="field-lbl">${chainSupportsQ ? 'Quality (Q0–Q12)' : 'Quality'}
        ${
          chainSupportsQ
            ? `<input class="form-control" type="number" min="0" max="12" value="${chainQ}" data-sim-field="chainQuality">`
            : `<input class="form-control" type="text" value="Standard (No Q)" disabled>`
        }
      </label>
      <label class="field-lbl">Qty / Hour
        <input class="form-control" type="number" min="1" max="10000" value="${ui.chainQtyPerHour}" data-sim-field="chainQtyPerHour">
      </label>
      <label class="field-lbl">Economy Phase
        <select class="form-control" data-sim-field="chainPhase">
          ${(['recession', 'normal', 'boom'] as EconomyPhase[]).map((p) => `<option value="${p}" ${p === ui.chainPhase ? 'selected' : ''}>${ECONOMY_PHASE_META[p].label}</option>`).join('')}
        </select>
      </label>
      <label class="field-lbl">Input Mode
        <select class="form-control" data-sim-field="chainBuyMode">
          <option value="make" ${ui.chainBuyMode === 'make' ? 'selected' : ''}>Make (Recursive)</option>
          <option value="buy" ${ui.chainBuyMode === 'buy' ? 'selected' : ''}>Buy Direct Inputs</option>
        </select>
      </label>
      <label class="field-lbl" style="display:flex;align-items:center;gap:6px;padding-top:18px;">
        <input type="checkbox" ${ui.chainSubtractWarehouse ? 'checked' : ''} data-sim-check="chainSubtractWarehouse">
        <span>Subtract Warehouse</span>
      </label>
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
      <div class="well" style="flex:1;min-width:130px;"><div class="text-muted" style="font-size:11px;">Gross Rev/hr (net ${Math.round(EXCHANGE_MARKET_FEE_RATE * 100)}% fee)</div><div class="mono" style="font-size:16px;font-weight:700;">${fmtUsd(totalRevHr)}</div></div>
      <div class="well" style="flex:1;min-width:130px;"><div class="text-muted" style="font-size:11px;">Inputs + Wages/hr</div><div class="mono" style="font-size:16px;font-weight:700;">${fmtUsd(rawBuyCostHr + totalWageHr)}</div></div>
      <div class="well" style="flex:1;min-width:130px;"><div class="text-muted" style="font-size:11px;">Net PPHPL</div><div class="mono" style="font-size:16px;font-weight:700;color:${netProfitHr >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)'};">${fmtUsd(netProfitHr)}/hr</div></div>
      <div class="well" style="flex:1;min-width:130px;"><div class="text-muted" style="font-size:11px;">Break-Even Price</div><div class="mono" style="font-size:16px;font-weight:700;">$${breakEvenUnit.toFixed(2)}</div></div>
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">${phaseCompare}</div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
      <div>
        <h4 style="margin-bottom:6px;">Recursive Dependency Tree</h4>
        <div class="well" style="max-height:240px;overflow-y:auto;">${treesHtml.join('')}</div>
      </div>
      <div>
        <h4 style="margin-bottom:6px;">Shopping List (${settings.sim.defaultIncludeTransport ? 'incl. transport notes' : 'raw materials'})</h4>
        <div style="max-height:240px;overflow-y:auto;">
          <table class="data-table"><thead><tr><th>Item</th><th>Need/hr</th><th>WH</th><th>Buy</th><th>Spot</th><th>Cost</th></tr></thead>
          <tbody>${shopRows.join('') || '<tr><td colspan="6" class="text-muted">No sub-inputs required.</td></tr>'}</tbody></table>
        </div>
      </div>
    </div>
  </div>`;
}

function renderSim02Build(s: GameState, ui: SimulatorUiState): string {
  const def = BUILDINGS[ui.buildType] ?? BUILDING_LIST[0];
  const startLv = Math.max(0, Math.min(49, Math.floor(ui.buildStartLevel)));
  const endLv = Math.max(startLv + 1, Math.min(50, Math.floor(ui.buildTargetLevel)));
  const qty = Math.max(1, Math.min(50, Math.floor(ui.buildQty)));
  const costUnits = Math.max(1, def.constructionUnits ?? 4);
  const l1Ref = 3450 * costUnits;
  const speedupMult = ui.buildNewPlayerSpeedup ? NEW_PLAYER_SPEEDUP_MULT : 1;

  const matTotals = { reinforced_concrete: 0, bricks: 0, planks: 0, construction_units: 0 };
  let totalHours = 0;
  let totalInflation = 0;
  let totalScrapLoss = 0;
  let totalMarketCost = 0;

  const unitPriceFor = (id: keyof typeof matTotals): number => {
    if (ui.buildPriceSource === 'base') return REF_PRICES_Q0[id];
    if (ui.buildPriceSource === 'custom') return Math.max(0.01, REF_PRICES_Q0[id] * Math.max(0.1, ui.buildCustomPrice));
    return s.market[id]?.price ?? REF_PRICES_Q0[id];
  };

  for (let lv = startLv + 1; lv <= endLv; lv++) {
    const mult = lv <= 2 ? 1 : lv - 1;
    for (const k of ['reinforced_concrete', 'bricks', 'planks', 'construction_units'] as const) {
      matTotals[k] += MATERIALS_PER_COST_UNIT[k] * costUnits * mult * qty;
    }
    const stepHrs = ((def.buildTimeHrs ?? 2) * mult * qty) / speedupMult;
    totalHours += stepHrs;
    const stepCost =
      (['reinforced_concrete', 'bricks', 'planks', 'construction_units'] as const)
        .reduce((acc, k) => acc + MATERIALS_PER_COST_UNIT[k] * costUnits * mult * qty * unitPriceFor(k), 0);
    totalMarketCost += stepCost;
    totalInflation += stepCost - l1Ref * mult * qty;
    if (lv >= 3) totalScrapLoss += (mult - 1) * l1Ref * qty;
  }

  const tier = getBuildingTierMeta(endLv);
  const aoDeltaPct = (((endLv - startLv) * qty) / 170) * 100;
  const rushSb = Math.max(1, Math.ceil(totalHours * 2));
  const exceedsMax = Boolean(def.maxLevel && endLv > def.maxLevel);
  const bdRef = getConstructionBreakdown(s, def.type, endLv);
  const buyMsg = `Buying for Lv.${endLv} ${def.name} (x${qty}): ${matTotals.reinforced_concrete} RC, ${matTotals.bricks} Bricks, ${matTotals.planks} Planks, ${matTotals.construction_units} CU`;

  return `<div class="panel-card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
      <div>
        <h3 style="margin:0;">SIM-02 · Building &amp; Upgrade Cost/Time Calculator</h3>
        <div class="text-muted" style="font-size:12px;">All ${BUILDING_LIST.length} buildings · T1–T6 tier reached · inflation vs scrap-value loss split · rush Sim Boosts.</div>
      </div>
      <button class="btn btn-sm" data-action="sim-copy-buy-msg" data-msg="${esc(buyMsg)}">Copy Buy Message</button>
    </div>
    ${exceedsMax ? `<div class="alert-banner bad" style="margin-bottom:10px;">⚠️ ${esc(def.name)} has a maxLevel cap of <b>Lv.${def.maxLevel}</b>! Target Lv.${endLv} exceeds limit.</div>` : ''}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px;">
      <label class="field-lbl">Building
        <select class="form-control" data-sim-field="buildType">
          ${BUILDING_LIST.map((b) => `<option value="${b.type}" ${b.type === def.type ? 'selected' : ''}>${esc(b.name)}${b.maxLevel ? ` (max ${b.maxLevel})` : ''}</option>`).join('')}
        </select>
      </label>
      <label class="field-lbl">Start Level
        <input class="form-control" type="number" min="0" max="49" value="${startLv}" data-sim-field="buildStartLevel">
      </label>
      <label class="field-lbl">Target Level
        <input class="form-control" type="number" min="1" max="50" value="${endLv}" data-sim-field="buildTargetLevel">
      </label>
      <label class="field-lbl">Quantity
        <input class="form-control" type="number" min="1" max="50" value="${qty}" data-sim-field="buildQty">
      </label>
      <label class="field-lbl">Price Source
        <select class="form-control" data-sim-field="buildPriceSource">
          <option value="live" ${ui.buildPriceSource === 'live' ? 'selected' : ''}>Live Exchange</option>
          <option value="base" ${ui.buildPriceSource === 'base' ? 'selected' : ''}>Base Reference</option>
          <option value="custom" ${ui.buildPriceSource === 'custom' ? 'selected' : ''}>Custom Mult</option>
        </select>
      </label>
      <label class="field-lbl" style="display:flex;align-items:center;gap:6px;padding-top:18px;">
        <input type="checkbox" ${ui.buildNewPlayerSpeedup ? 'checked' : ''} data-sim-check="buildNewPlayerSpeedup">
        <span>2× New-Player Speed</span>
      </label>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px;">
      <div class="well"><div class="text-muted" style="font-size:11px;">Total Market Cost</div><div class="mono" style="font-size:16px;font-weight:700;">${fmtUsd(totalMarketCost)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Build Time / Rush</div><div class="mono" style="font-size:16px;font-weight:700;">${totalHours.toFixed(1)}h · ${rushSb} ◆</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Visual Tier Reached</div><div style="font-size:15px;font-weight:700;">T${tier.tier} ${esc(tier.name)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">AO / Wage Impact</div><div class="mono" style="font-size:15px;font-weight:700;">+${aoDeltaPct.toFixed(2)}% AO</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Inflation Cost</div><div class="mono" style="font-size:15px;font-weight:700;color:${totalInflation > 0 ? 'var(--warning-bg)' : 'var(--simco-green)'};">${fmtUsd(totalInflation)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Scrap Value Loss (L3+)</div><div class="mono" style="font-size:15px;font-weight:700;color:var(--danger-bg);">${fmtUsd(totalScrapLoss)}</div></div>
    </div>

    <table class="data-table">
      <thead><tr><th>Construction Material</th><th>Total Needed</th><th>Unit Price</th><th>Subtotal</th><th>Warehouse Have</th></tr></thead>
      <tbody>
        ${(['reinforced_concrete', 'bricks', 'planks', 'construction_units'] as const).map((k) => {
          const need = matTotals[k];
          const unit = unitPriceFor(k);
          const have = Math.floor(getStockQty(s, k, 0));
          return `<tr><td><b>${esc(RESOURCES[k]?.name ?? k)}</b></td><td class="mono">${need.toLocaleString()}</td><td class="mono">$${unit.toFixed(2)}</td><td class="mono">${fmtUsd(need * unit)}</td><td class="mono" style="color:${have >= need ? 'var(--simco-green)' : 'var(--danger-bg)'};">${have.toLocaleString()}</td></tr>`;
        }).join('')}
      </tbody>
    </table>
    <div class="text-muted" style="font-size:11px;margin-top:8px;">Single-step Lv.${endLv} reference wage: $${bdRef.hourlyWage.toFixed(2)}/hr · L1 Ref Value: ${fmtUsd(l1Ref)}</div>
  </div>`;
}

function renderSim03Retail(s: GameState, ui: SimulatorUiState): string {
  const retailItems = RESOURCE_LIST.filter((r) => r.retailEligible);
  const item = RESOURCES[ui.retailItemId] ?? retailItems[0];
  const curve = getRetailCurveForItem(item.id, item.basePrice, 20);
  const spot = s.market[item.id]?.price ?? item.basePrice;
  const maxTest = Math.max(spot * 2.2, item.basePrice * 2.4);
  const minTest = Math.max(0.5, spot * 0.7);
  let optPrice = ui.retailPrice;
  let optPphpl = -Infinity;
  const sampleRows: string[] = [];

  for (let i = 0; i <= 8; i++) {
    const p = minTest + ((maxTest - minTest) * i) / 8;
    const uHr = estimateRetailUnitsPerHour(s, ui.retailLevel, item.id, ui.retailQuality, p);
    const pphpl = uHr * (p - spot) / Math.max(1, ui.retailLevel);
    if (pphpl > optPphpl) { optPphpl = pphpl; optPrice = p; }
    sampleRows.push(`<tr><td class="mono">$${p.toFixed(2)}</td><td class="mono">${uHr.toFixed(2)}/hr</td><td class="mono" style="color:${pphpl >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)'};">${fmtUsd(pphpl)}/hr/lv</td></tr>`);
  }
  const exProfit = -spot * EXCHANGE_MARKET_FEE_RATE;
  const ctrProfit = spot * 0.02 - getTransportCost(item.id, 1, true) * (s.market.transport?.price ?? 0.37);

  return `<div class="panel-card">
    <h3 style="margin-bottom:4px;">SIM-03 · Retail Price &amp; Demand Optimizer</h3>
    <div class="text-muted" style="font-size:12px;margin-bottom:10px;">Times #139 demand curve · finds optimal price &amp; compares Retail vs Exchange vs Contract net margin/unit.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px;">
      <div class="field-lbl">Retail Product
        ${renderSearchableItemPicker({
          pickerId: 'sim-retail-item',
          scope: 'retail',
          value: item.id,
          field: 'retailItemId',
          className: 'form-control',
          ariaLabel: 'Select retail product',
        })}
      </div>
      <label class="field-lbl">Quality
        <input class="form-control" type="number" min="0" max="12" value="${ui.retailQuality}" data-sim-field="retailQuality">
      </label>
      <label class="field-lbl">Store Level
        <input class="form-control" type="number" min="1" max="50" value="${ui.retailLevel}" data-sim-field="retailLevel">
      </label>
      <label class="field-lbl">Model Saturation
        <input class="form-control" disabled value="${(s.marketSaturation[item.id] ?? 0.55).toFixed(2)}">
      </label>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
      <div class="well" style="flex:1;"><div class="text-muted" style="font-size:11px;">Optimal Retail Price</div><div class="mono" style="font-size:16px;font-weight:700;color:var(--simco-green);">$${optPrice.toFixed(2)}</div></div>
      <div class="well" style="flex:1;"><div class="text-muted" style="font-size:11px;">Peak PPHPL</div><div class="mono" style="font-size:16px;font-weight:700;">${fmtUsd(optPphpl)}/hr/lv</div></div>
      <div class="well" style="flex:1;"><div class="text-muted" style="font-size:11px;">Exchange Delta vs Spot</div><div class="mono" style="font-size:15px;font-weight:700;color:var(--danger-bg);">${fmtUsd(exProfit)}/u (-${Math.round(EXCHANGE_MARKET_FEE_RATE * 100)}%)</div></div>
      <div class="well" style="flex:1;"><div class="text-muted" style="font-size:11px;">B2B Contract (+2%)</div><div class="mono" style="font-size:15px;font-weight:700;color:var(--simco-green);">${fmtUsd(ctrProfit)}/u (50% tr)</div></div>
    </div>
    <table class="data-table"><thead><tr><th>Test Price</th><th>Units / Hr</th><th>Net Profit / Hr / Level</th></tr></thead><tbody>${sampleRows.join('')}</tbody></table>
    <div class="text-muted" style="font-size:11px;margin-top:6px;">Default Saturation: ${curve.defaultS.toFixed(2)} · Base price: $${item.basePrice.toFixed(2)} · Live spot: $${spot.toFixed(2)}</div>
  </div>`;
}

function renderSim04Contract(s: GameState, ui: SimulatorUiState): string {
  const item = RESOURCES[ui.ctrItemId] ?? RESOURCE_LIST[0];
  const ctrSupportsQ = itemSupportsQuality(item.id);
  const ctrQ = sanitizeItemQuality(item.id, ui.ctrQuality);
  const spot = s.market[item.id]?.price ?? item.basePrice;
  const qMult = ctrQ === 0 ? 1 : 1 + Math.log1p(ctrQ * 0.45) * 0.22 + ctrQ * 0.03;
  const qSpot = spot * qMult;
  const trPrice = s.market.transport?.price ?? 0.37;
  const exTr = getTransportCost(item.id, ui.ctrQty, false);
  const ctrTr = getTransportCost(item.id, ui.ctrQty, true);
  const exNet = ui.ctrQty * qSpot * (1 - EXCHANGE_MARKET_FEE_RATE) - exTr * trPrice;
  const ctrPrice = qSpot * (1 - ui.ctrDiscountPct / 100);
  const ctrNet = ui.ctrQty * ctrPrice - ctrTr * trPrice;
  const diff = ctrNet - exNet;
  const antiFeed = ui.ctrDiscountPct > 10;

  return `<div class="panel-card">
    <h3 style="margin-bottom:4px;">SIM-04 · Contract vs Exchange Calculator</h3>
    <div class="text-muted" style="font-size:12px;margin-bottom:10px;">Compares net proceeds after ${Math.round(EXCHANGE_MARKET_FEE_RATE * 100)}% Exchange fee and 50% contract transport savings.</div>
    ${antiFeed ? `<div class="alert-banner bad" style="margin-bottom:10px;">⚠️ Warning: Discounts over 10% may trigger anti-feeding / unfair contract rules.</div>` : ''}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px;">
      <div class="field-lbl">Item
        ${renderSearchableItemPicker({
          pickerId: 'sim-contract-item',
          scope: 'all_active',
          value: item.id,
          field: 'ctrItemId',
          className: 'form-control',
          ariaLabel: 'Select contract comparison item',
        })}
      </div>
      <label class="field-lbl">Quality
        ${
          ctrSupportsQ
            ? `<input class="form-control" type="number" min="0" max="12" value="${ctrQ}" data-sim-field="ctrQuality">`
            : `<input class="form-control" type="text" value="Standard (No Q)" disabled>`
        }
      </label>
      <label class="field-lbl">Quantity
        <input class="form-control" type="number" min="1" max="100000" value="${ui.ctrQty}" data-sim-field="ctrQty">
      </label>
      <label class="field-lbl">Contract Discount %
        <input class="form-control" type="number" step="0.5" min="-15" max="25" value="${ui.ctrDiscountPct}" data-sim-field="ctrDiscountPct">
      </label>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;">
      <div class="well"><div class="text-muted" style="font-size:11px;">Exchange Net (-${Math.round(EXCHANGE_MARKET_FEE_RATE * 100)}% fee, ${exTr} tr)</div><div class="mono" style="font-size:17px;font-weight:700;">${fmtUsd(exNet)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Contract Net (0% fee, ${ctrTr} tr)</div><div class="mono" style="font-size:17px;font-weight:700;">${fmtUsd(ctrNet)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Net Advantage (Contract)</div><div class="mono" style="font-size:17px;font-weight:700;color:${diff >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)'};">${diff >= 0 ? '+' : ''}${fmtUsd(diff)}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Fair Midpoint Price</div><div class="mono" style="font-size:17px;font-weight:700;">$${(qSpot * 0.98).toFixed(2)}</div></div>
    </div>
  </div>`;
}

function renderSim05Abundance(_s: GameState, ui: SimulatorUiState): string {
  const abTypes = Object.keys(ABUNDANCE_SPECS);
  const bType = abTypes.includes(ui.abBuildingType) ? ui.abBuildingType : abTypes[0];
  const def = BUILDINGS[bType];
  const spec = ABUNDANCE_SPECS[bType];
  const target = Math.max(0.1, Math.min(1.0, ui.abTargetPct / 100));
  const mu = 0.6;
  const sigma = 0.15;
  // Normal CDF approximation via erf
  const erf = (x: number) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  };
  const z = (target - mu) / (sigma * Math.SQRT2);
  const probHit = Math.max(0.001, 0.5 * (1 - erf(z)));
  const expectedRebuilds = Math.round(1 / probHit);
  const expectedXp = expectedRebuilds * spec.prospectingXp;

  return `<div class="panel-card">
    <h3 style="margin-bottom:4px;">SIM-05 · Abundance &amp; Prospecting Calculator</h3>
    <div class="text-muted" style="font-size:12px;margin-bottom:10px;">Gaussian abundance model (μ=60%, σ=15%, clamped 10%–100%). Estimates rebuilds &amp; prospecting XP.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:12px;">
      <label class="field-lbl">Resource Building
        <select class="form-control" data-sim-field="abBuildingType">
          ${abTypes.map((id) => `<option value="${id}" ${id === bType ? 'selected' : ''}>${esc(BUILDINGS[id]?.name ?? id)}</option>`).join('')}
        </select>
      </label>
      <label class="field-lbl">Target Abundance (%)
        <input class="form-control" type="number" min="15" max="99" value="${ui.abTargetPct}" data-sim-field="abTargetPct">
      </label>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
      <div class="well"><div class="text-muted" style="font-size:11px;">Hit Probability per Roll</div><div class="mono" style="font-size:17px;font-weight:700;">${(probHit * 100).toFixed(2)}%</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Expected Rebuilds</div><div class="mono" style="font-size:17px;font-weight:700;">~${expectedRebuilds.toLocaleString()}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Prospecting XP / Build</div><div class="mono" style="font-size:17px;font-weight:700;">${spec.prospectingXp} XP</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Expected Total XP</div><div class="mono" style="font-size:17px;font-weight:700;color:var(--simco-green);">${expectedXp.toLocaleString()} XP</div></div>
    </div>
    <div class="text-muted" style="font-size:11px;margin-top:8px;">${esc(def?.name ?? bType)} decays by 0.032%/day at 00:00 UTC down to a hard floor of 10%.</div>
  </div>`;
}

function renderSim06Research(s: GameState, ui: SimulatorUiState): string {
  const fromQ = Math.max(0, Math.min(11, ui.resFromQ));
  const toQ = Math.max(fromQ + 1, Math.min(12, ui.resToQ));
  let cumPatents = 0;
  for (let q = fromQ + 1; q <= toQ; q++) cumPatents += PATENTS_PER_QUALITY[q] ?? 10000;
  const ctoSkill = s.executives.CTO?.skills?.science ?? s.executives.CTO?.skill ?? 0;
  const prob = ui.resUseParity
    ? getPatentProbability(s)
    : BASE_PATENT_PROBABILITY + ctoSkill * 0.0025;
  const expectedUnits = ui.resUseParity && ctoSkill === 0
    ? Math.ceil(cumPatents * EXPECTED_RESEARCH_PER_PATENT)
    : Math.ceil(cumPatents / Math.max(0.01, prob));
  const safeResItemId = itemSupportsQuality(ui.resItemId) && RESOURCES[ui.resItemId]?.category !== 'research'
    ? ui.resItemId
    : 'smart_phones';
  const reqItem = getRequiredResearchItem(safeResItemId);
  const unitPrice = s.market[reqItem]?.price ?? RESOURCES[reqItem]?.basePrice ?? 40;
  const estCost = expectedUnits * unitPrice;

  return `<div class="panel-card">
    <h3 style="margin-bottom:4px;">SIM-06 · Research &amp; Patent Cost Estimator</h3>
    <div class="text-muted" style="font-size:12px;margin-bottom:10px;">Cumulative patent requirements (Q1–Q12) and expected research unit cost. Toggle Apex parity (0.0625%/pt) vs legacy (0.25%/pt).</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px;">
      <div class="field-lbl">Item
        ${renderSearchableItemPicker({
          pickerId: 'sim-research-item',
          scope: 'researchable',
          value: safeResItemId,
          field: 'resItemId',
          className: 'form-control',
          ariaLabel: 'Select research item',
        })}
      </div>
      <label class="field-lbl">From Q
        <input class="form-control" type="number" min="0" max="11" value="${fromQ}" data-sim-field="resFromQ">
      </label>
      <label class="field-lbl">To Q
        <input class="form-control" type="number" min="1" max="12" value="${toQ}" data-sim-field="resToQ">
      </label>
      <label class="field-lbl" style="display:flex;align-items:center;gap:6px;padding-top:18px;">
        <input type="checkbox" ${ui.resUseParity ? 'checked' : ''} data-sim-check="resUseParity">
        <span>Apex Parity (${(EXEC_SCIENCE_PATENT_PROB_PER_POINT * 100).toFixed(4)}%/pt)</span>
      </label>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
      <div class="well"><div class="text-muted" style="font-size:11px;">Patents Needed</div><div class="mono" style="font-size:17px;font-weight:700;">${cumPatents.toLocaleString()}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Hit Rate / Unit</div><div class="mono" style="font-size:17px;font-weight:700;">${(prob * 100).toFixed(2)}%</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Expected ${esc(RESOURCES[reqItem]?.name ?? reqItem)}</div><div class="mono" style="font-size:17px;font-weight:700;">${expectedUnits.toLocaleString()}</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Est. Cost (@ $${unitPrice.toFixed(2)})</div><div class="mono" style="font-size:17px;font-weight:700;color:var(--primary-blue);">${fmtUsd(estCost)}</div></div>
    </div>
  </div>`;
}

function renderSim07Xp(s: GameState, ui: SimulatorUiState): string {
  const target = Math.max(s.playerLevel + 1, Math.min(60, Math.floor(ui.xpTargetLevel)));
  let totalXpNeeded = Math.max(0, xpForNextLevel(s.playerLevel) - s.playerXp);
  for (let lv = s.playerLevel + 1; lv < target; lv++) {
    totalXpNeeded += LEVEL_XP_TABLE[lv] ?? 400_000;
  }
  const xpPerHrPerSlot = ui.xpUseParity ? 12 : 2;
  const totalXpPerHr = Math.max(1, ui.xpActiveSlots) * xpPerHrPerSlot;
  const etaHours = totalXpNeeded / totalXpPerHr;
  const etaDays = etaHours / 24;

  return `<div class="panel-card">
    <h3 style="margin-bottom:4px;">SIM-07 · Level &amp; XP ETA Calculator</h3>
    <div class="text-muted" style="font-size:12px;margin-bottom:10px;">Uses exact LEVEL_XP_TABLE thresholds. Compare Apex parity (12 XP/hr running) vs legacy (2 XP/hr).</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:12px;">
      <label class="field-lbl">Target Level
        <input class="form-control" type="number" min="${s.playerLevel + 1}" max="60" value="${target}" data-sim-field="xpTargetLevel">
      </label>
      <label class="field-lbl">Active Producing/Retail Slots
        <input class="form-control" type="number" min="1" max="${MAX_BUILDING_PLOTS}" value="${ui.xpActiveSlots}" data-sim-field="xpActiveSlots">
      </label>
      <label class="field-lbl" style="display:flex;align-items:center;gap:6px;padding-top:18px;">
        <input type="checkbox" ${ui.xpUseParity ? 'checked' : ''} data-sim-check="xpUseParity">
        <span>Parity Rate (12 XP/hr)</span>
      </label>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
      <div class="well"><div class="text-muted" style="font-size:11px;">Remaining XP to Lv.${target}</div><div class="mono" style="font-size:17px;font-weight:700;">${totalXpNeeded.toLocaleString()} XP</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Combined XP / Hour</div><div class="mono" style="font-size:17px;font-weight:700;">${totalXpPerHr} XP/hr</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Est. Active Hours</div><div class="mono" style="font-size:17px;font-weight:700;">${etaHours.toFixed(1)} hrs</div></div>
      <div class="well"><div class="text-muted" style="font-size:11px;">Est. Sim Days</div><div class="mono" style="font-size:17px;font-weight:700;color:var(--simco-green);">${etaDays.toFixed(1)} days</div></div>
    </div>
  </div>`;
}

export function renderSimulatorTab(s: GameState, ui: SimulatorUiState): string {
  const mods: Array<{ id: SimModuleId; label: string }> = [
    { id: 'chain', label: 'SIM-01 Chain' },
    { id: 'build', label: 'SIM-02 Build' },
    { id: 'retail', label: 'SIM-03 Retail' },
    { id: 'contract', label: 'SIM-04 Contract' },
    { id: 'abundance', label: 'SIM-05 Abundance' },
    { id: 'research', label: 'SIM-06 Research' },
    { id: 'xp', label: 'SIM-07 XP ETA' },
  ];
  let body = '';
  switch (ui.activeModule) {
    case 'build': body = renderSim02Build(s, ui); break;
    case 'retail': body = renderSim03Retail(s, ui); break;
    case 'contract': body = renderSim04Contract(s, ui); break;
    case 'abundance': body = renderSim05Abundance(s, ui); break;
    case 'research': body = renderSim06Research(s, ui); break;
    case 'xp': body = renderSim07Xp(s, ui); break;
    default: body = renderSim01Chain(s, ui); break;
  }
  return `<div class="workspace-pad">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
      <h2 style="margin:0;">🧮 Production &amp; Build Simulator</h2>
      <div style="display:flex;gap:4px;flex-wrap:wrap;">
        ${mods.map((m) => `<button class="btn btn-sm ${ui.activeModule === m.id ? 'btn-primary' : ''}" data-action="sim-module" data-module="${m.id}">${m.label}</button>`).join('')}
      </div>
    </div>
    ${body}
  </div>`;
}
