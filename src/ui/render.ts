import {
  BUILDING_LIST,
  BUILDINGS,
  PARTNERS,
  RESOURCE_LIST,
  RESOURCES,
  ROLE_META,
  qualityMultiplier,
  researchCostForQuality,
} from '../data/catalog';
import { buildingIconSvg, resourceIconSvg, sparklineSvg } from '../icons';
import {
  estimateContractAcceptance,
  estimateRetailUnitsPerHour,
  getAcademyExecBonus,
  getBankUpkeepReduction,
  getBuildingValue,
  getCompanyValue,
  getInventoryValue,
  getLotQty,
  getMarketFeeRate,
  getNetWorth,
  getProductionSpeedMult,
  getRdCostMult,
  getRdSpeedMult,
  getRecreationSpeedBonus,
  getRetailMarginBonus,
  getRetailSpeedMult,
  getSpotPrice,
  getStockQty,
  getTotalResearchPoints,
  getUpgradeCost,
  getUpkeepMult,
} from '../sim/engine';
import type {
  BuildingCategory,
  BuildingDef,
  ContractDirection,
  ExecutiveRole,
  GameState,
  ResourceCategory,
  ResourceId,
  TabId,
} from '../types';

export interface UiDraft {
  buildCategory: 'All' | BuildingCategory;
  buildSearch: string;
  prodBatches: number;
  prodQuality: number;
  retailItemKey: string; // `${itemId}:${quality}`
  retailQty: number;
  retailPrice: number;
  marketCategory: string;
  marketSearch: string;
  marketQty: number;
  rdCategory: string;
  rdSearch: string;
  contractPartner: string;
  contractDirection: ContractDirection;
  contractItem: ResourceId;
  contractQuality: number;
  contractQty: number;
  contractPrice: number;
}

export function createInitialDraft(): UiDraft {
  return {
    buildCategory: 'All',
    buildSearch: '',
    prodBatches: 2,
    prodQuality: 0,
    retailItemKey: 'apples:0',
    retailQty: 40,
    retailPrice: 4.1,
    marketCategory: 'all',
    marketSearch: '',
    marketQty: 50,
    rdCategory: 'all',
    rdSearch: '',
    contractPartner: PARTNERS[2].id,
    contractDirection: 'buy_from_player',
    contractItem: 'apples',
    contractQuality: 0,
    contractQty: 40,
    contractPrice: 3.65,
  };
}

export function fmtMoney(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${Math.round(abs).toLocaleString()}`;
  return `${sign}$${abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtClock(day: number, hour: number): string {
  const h = Math.floor(hour) % 24;
  const m = Math.floor((hour - Math.floor(hour)) * 60);
  return `Day ${day} · ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function renderBuildingThumb(def: BuildingDef, large = false): string {
  if (def.hasTexture) {
    return `<img class="bldg-thumb ${large ? 'lg' : ''}" src="assets/buildings/${def.type}.png" alt="${def.name}" loading="lazy" />`;
  }
  return `<div class="bldg-thumb-icon ${large ? 'lg' : ''}" style="border-color:${def.color}66;background:radial-gradient(circle at 50% 55%, ${def.color}28, rgba(7,11,20,0.92))">${buildingIconSvg(def.type, large ? 28 : 22)}</div>`;
}

// Track structural render signatures to eliminate periodic innerHTML flickering
let lastTopbarKey = '';
let lastNavbarKey = '';
let lastOnboardingKey = '';
let lastInspectorKey = '';

export function resetRenderCaches(): void {
  lastTopbarKey = '';
  lastNavbarKey = '';
  lastOnboardingKey = '';
  lastInspectorKey = '';
}

export function renderTopbar(el: HTMLElement, s: GameState, muted: boolean): void {
  const compVal = getCompanyValue(s);
  const netWorth = getNetWorth(s);
  const structKey = `${s.speed}:${muted ? 1 : 0}`;
  if (lastTopbarKey === structKey && el.querySelector('#tb-cash')) {
    const cashEl = el.querySelector('#tb-cash');
    const valEl = el.querySelector('#tb-val');
    const netEl = el.querySelector('#tb-net');
    const clkEl = el.querySelector('#tb-clock');
    if (cashEl) cashEl.textContent = fmtMoney(s.cash);
    if (valEl) valEl.textContent = fmtMoney(compVal);
    if (netEl) netEl.textContent = fmtMoney(netWorth);
    if (clkEl) clkEl.textContent = fmtClock(s.day, s.hour);
    return;
  }
  lastTopbarKey = structKey;
  el.innerHTML = `
    <div class="brand-group">
      <div class="brand-logo">A</div>
      <div>
        <div class="brand-name">APEX SUPPLY</div>
        <div class="brand-sub">Industrial &amp; Retail Exchange</div>
      </div>
    </div>

    <div class="metrics-strip">
      <div class="metric-pill">
        <span class="metric-label">Cash</span>
        <span class="metric-val cash" id="tb-cash">${fmtMoney(s.cash)}</span>
      </div>
      <div class="metric-pill">
        <span class="metric-label">Company Value</span>
        <span class="metric-val val" id="tb-val">${fmtMoney(compVal)}</span>
      </div>
      <div class="metric-pill">
        <span class="metric-label">Net Worth</span>
        <span class="metric-val net" id="tb-net">${fmtMoney(netWorth)}</span>
      </div>
    </div>

    <div class="controls-group">
      <div class="clock-box" id="tb-clock">${fmtClock(s.day, s.hour)}</div>
      <div class="speed-group" role="group" aria-label="Simulation Speed">
        <button class="speed-btn paused ${s.speed === 0 ? 'active' : ''}" data-action="set-speed" data-speed="0" title="Pause">II</button>
        <button class="speed-btn ${s.speed === 1 ? 'active' : ''}" data-action="set-speed" data-speed="1" title="1x Speed">1x</button>
        <button class="speed-btn ${s.speed === 2 ? 'active' : ''}" data-action="set-speed" data-speed="2" title="2x Speed">2x</button>
        <button class="speed-btn ${s.speed === 4 ? 'active' : ''}" data-action="set-speed" data-speed="4" title="4x Speed">4x</button>
      </div>
      <button class="icon-btn" data-action="toggle-mute" title="${muted ? 'Unmute Audio' : 'Mute Audio'}" aria-label="${muted ? 'Unmute Audio' : 'Mute Audio'}">${
        muted
          ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
          : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
      }</button>
      <button class="icon-btn" data-action="toggle-guide" title="Quick-Start Guide">?</button>
    </div>
  `;
}

export function renderNavbar(el: HTMLElement, s: GameState): void {
  const activePlots = s.plots.filter((p) => p.production || p.retail).length;
  const incomingContracts = s.contracts.filter((c) => c.status === 'incoming').length;
  const execCount = Object.values(s.executives).filter(Boolean).length;
  const navKey = `${s.selectedTab}:${activePlots}:${s.inventory.length}:${incomingContracts}:${s.activeResearch ? 1 : 0}:${execCount}`;
  if (navKey === lastNavbarKey) return;
  lastNavbarKey = navKey;

  const tabs: { id: TabId; label: string; badge?: string; amber?: boolean }[] = [
    { id: 'map', label: 'Map (HQ)', badge: activePlots > 0 ? `${activePlots}` : undefined },
    { id: 'warehouse', label: 'Warehouse', badge: `${s.inventory.length}` },
    { id: 'market', label: 'Spot Market' },
    {
      id: 'contracts',
      label: 'B2B Contracts',
      badge: incomingContracts > 0 ? `${incomingContracts}` : undefined,
      amber: true,
    },
    { id: 'rd', label: 'R&D & Quality', badge: s.activeResearch ? '1' : undefined },
    { id: 'executives', label: 'Executives', badge: `${execCount}/4` },
  ];

  el.innerHTML = tabs
    .map(
      (t) => `
      <button class="nav-tab ${s.selectedTab === t.id ? 'active' : ''}" data-action="select-tab" data-tab="${t.id}">
        <span>${t.label}</span>
        ${t.badge ? `<span class="nav-badge ${t.amber ? 'amber' : ''}">${t.badge}</span>` : ''}
      </button>
    `
    )
    .join('');
}

export function renderOnboarding(el: HTMLElement, s: GameState): void {
  const ob = s.onboarding;
  const allDone = ob.startedProduction && ob.startedRetail && ob.tradedSpot && ob.signedContract;
  const obKey = `${ob.dismissed ? 1 : 0}:${ob.startedProduction ? 1 : 0}:${ob.startedRetail ? 1 : 0}:${ob.tradedSpot ? 1 : 0}:${ob.signedContract ? 1 : 0}`;
  if (obKey === lastOnboardingKey) return;
  lastOnboardingKey = obKey;

  if (ob.dismissed || allDone) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="onboarding-steps">
      <strong style="color:var(--cyan);font-size:12px;letter-spacing:0.05em;">QUICK-START ($2.5k each):</strong>
      <span class="ob-step ${ob.startedProduction ? 'done' : ''}">${ob.startedProduction ? '✓' : '1.'} Queue Production</span>
      <span class="ob-step ${ob.startedRetail ? 'done' : ''}">${ob.startedRetail ? '✓' : '2.'} Stock Retail</span>
      <span class="ob-step ${ob.tradedSpot ? 'done' : ''}">${ob.tradedSpot ? '✓' : '3.'} Trade Spot Market</span>
      <span class="ob-step ${ob.signedContract ? 'done' : ''}">${ob.signedContract ? '✓' : '4.'} Sign B2B Contract</span>
    </div>
    <button class="btn btn-sm" data-action="dismiss-guide">Dismiss</button>
  `;
}

// ---------- Tab 1: Map & Facility Inspector ----------

function computeInspectorKey(s: GameState, plotIndex: number, draft: UiDraft): string {
  const plot = s.plots[plotIndex];
  if (!plot) return 'none';
  if (!plot.buildingType) {
    // Only rebuild empty plot catalog if cash crosses affordable thresholds or filters change
    const affordableCount = BUILDING_LIST.filter((b) => s.cash >= b.buildCost).length;
    return `empty:${plotIndex}:${draft.buildCategory}:${draft.buildSearch}:${affordableCount}`;
  }
  const def = BUILDINGS[plot.buildingType];
  const canUpg = plot.level < 8 && s.cash >= getUpgradeCost(plot.buildingType, plot.level) ? 1 : 0;
  if (plot.production) {
    return `prod:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${plot.production.recipeId}:${plot.production.quality}:${plot.production.batchesTotal}`;
  }
  if (plot.retail) {
    return `retail:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${plot.retail.itemId}:${plot.retail.quality}:${plot.retail.unitPrice}`;
  }
  if (def?.isRetail) {
    const allowed = def.sellsItems;
    const lotsSig = s.inventory
      .filter((l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0)
      .map((l) => `${l.itemId}:${l.quality}:${Math.floor(l.qty)}`)
      .join(',');
    return `retail_idle:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${draft.retailItemKey}:${draft.retailQty}:${draft.retailPrice}:${lotsSig}`;
  }
  const invSig = def?.recipes
    .flatMap((r) => r.inputs.map((i) => `${i.itemId}:${Math.floor(getStockQty(s, i.itemId, 0))}`))
    .join(',');
  return `idle:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${draft.prodBatches}:${draft.prodQuality}:${Math.floor(s.cash / 50)}:${invSig}`;
}

function renderMapTabShell(s: GameState, draft: UiDraft): string {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const bldgVal = getBuildingValue(s);
  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  lastInspectorKey = computeInspectorKey(s, selectedPlot.index, draft);
  const inspectorHtml = renderPlotInspector(s, selectedPlot.index, draft);

  return `
    <div class="map-layout">
      <section class="panel campus-panel">
        <div class="panel-header" id="campus-header">
          <div>
            <div class="panel-title">HQ Industrial Campus</div>
            <div class="panel-sub" id="campus-sub">${builtCount}/12 Plots Developed · Facility Assets: <span class="mono">${fmtMoney(bldgVal)}</span></div>
          </div>
          <span class="q-badge q2" id="campus-speed-badge">Prod Speed ${(getProductionSpeedMult(s) * 100).toFixed(0)}%</span>
        </div>
        <div class="campus-stage">
          <canvas id="campus-canvas" aria-label="Isometric HQ Industrial Campus"></canvas>
          <div class="campus-zoom-controls">
            <button class="zoom-btn" data-action="campus-zoom-in" title="Zoom In">+</button>
            <button class="zoom-btn" data-action="campus-zoom-out" title="Zoom Out">−</button>
            <button class="zoom-btn" data-action="campus-zoom-reset" title="Reset View">1:1</button>
          </div>
          <div class="campus-hint">Click any plot to inspect or build · Scroll or use +/− to zoom</div>
        </div>
      </section>
      <aside class="panel" id="plot-inspector">${inspectorHtml}</aside>
    </div>
  `;
}

function updateMapTabInPlace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const bldgVal = getBuildingValue(s);
  const subEl = el.querySelector('#campus-sub');
  if (subEl) {
    subEl.innerHTML = `${builtCount}/12 Plots Developed · Facility Assets: <span class="mono">${fmtMoney(bldgVal)}</span>`;
  }
  const badgeEl = el.querySelector('#campus-speed-badge');
  if (badgeEl) {
    badgeEl.textContent = `Prod Speed ${(getProductionSpeedMult(s) * 100).toFixed(0)}%`;
  }
  const inspectorEl = el.querySelector('#plot-inspector') as HTMLElement | null;
  if (!inspectorEl) return;

  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  const nextKey = computeInspectorKey(s, selectedPlot.index, draft);

  if (nextKey !== lastInspectorKey) {
    // Preserve scroll position of any internal scrollable list
    const prevList = inspectorEl.querySelector('.scroll-list') as HTMLElement | null;
    const prevScroll = prevList ? prevList.scrollTop : 0;
    lastInspectorKey = nextKey;
    inspectorEl.innerHTML = renderPlotInspector(s, selectedPlot.index, draft);
    const nextList = inspectorEl.querySelector('.scroll-list') as HTMLElement | null;
    if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;
    return;
  }

  // In-place live updates for active production / retail orders (zero DOM rebuild, zero image flicker!)
  if (selectedPlot.production) {
    const ord = selectedPlot.production;
    const pct = Math.min(
      100,
      Math.round(((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100)
    );
    const bar = inspectorEl.querySelector('#insp-prod-bar') as HTMLElement | null;
    const batchesEl = inspectorEl.querySelector('#insp-prod-batches');
    if (bar) bar.style.width = `${pct}%`;
    if (batchesEl) batchesEl.textContent = `${ord.batchesDone}/${ord.batchesTotal}`;
  } else if (selectedPlot.retail) {
    const r = selectedPlot.retail;
    const total = r.qtyRemaining + r.qtySold;
    const pct = Math.min(100, Math.round((r.qtySold / Math.max(1, total)) * 100));
    const bar = inspectorEl.querySelector('#insp-retail-bar') as HTMLElement | null;
    const soldEl = inspectorEl.querySelector('#insp-retail-sold');
    const revEl = inspectorEl.querySelector('#insp-retail-rev');
    if (bar) bar.style.width = `${pct}%`;
    if (soldEl) soldEl.textContent = `${r.qtySold} / ${total}`;
    if (revEl) revEl.textContent = fmtMoney(r.qtyRemaining * r.unitPrice);
  }
}

function renderPlotInspector(s: GameState, plotIndex: number, draft: UiDraft): string {
  const plot = s.plots[plotIndex];
  if (!plot.buildingType) {
    const bCats: Array<'All' | BuildingCategory> = [
      'All',
      'Production',
      'Sales',
      'Research',
      'Seasonal',
      'Recreation',
      'Other',
    ];
    const query = draft.buildSearch.trim().toLowerCase();
    const filtered = BUILDING_LIST.filter((b) => {
      if (draft.buildCategory !== 'All' && b.category !== draft.buildCategory) return false;
      if (query) {
        const hay = `${b.name} ${b.description} ${b.category}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const buildCards =
      filtered.length === 0
        ? `<div class="muted" style="padding:16px;text-align:center;">No facilities match "${draft.buildSearch}".</div>`
        : filtered
            .map((b) => {
              const canAfford = s.cash >= b.buildCost;
              const isBankLimit = b.type === 'bank' && s.plots.some((p) => p.buildingType === 'bank');
              return `
                <div class="sub-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div class="item-cell">
                      ${renderBuildingThumb(b, false)}
                      <div>
                        <div>${b.name} <span class="cat-pill">${b.category}</span></div>
                        <div style="font-size:11px;color:var(--text-2)">Upkeep ${fmtMoney(b.dailyUpkeep)}/d · ${b.constructionUnits ?? 4} CU</div>
                      </div>
                    </div>
                    <button class="btn btn-primary btn-sm" ${canAfford && !isBankLimit ? '' : 'disabled'} data-action="construct" data-plot="${plotIndex}" data-btype="${b.type}">
                      ${isBankLimit ? 'Limit 1' : fmtMoney(b.buildCost)}
                    </button>
                  </div>
                  <div style="font-size:12px;color:var(--text-1);line-height:1.35">${b.description}</div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="panel-header">
        <div>
          <div class="panel-title">Plot #${plotIndex + 1} · Construct Facility</div>
          <div class="panel-sub">${BUILDING_LIST.length} facilities available across 6 sectors</div>
        </div>
      </div>
      <div class="filter-row">
        ${bCats
          .map(
            (cat) =>
              `<button class="btn btn-sm ${draft.buildCategory === cat ? 'btn-primary' : ''}" data-action="build-cat" data-cat="${cat}">${cat}</button>`
          )
          .join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search 56 buildings (e.g. Refinery, Car, Bakery, Mine...)" value="${draft.buildSearch.replace(/"/g, '&quot;')}" data-draft="buildSearch" />
      <div class="scroll-list" style="max-height:430px;display:flex;flex-direction:column;gap:8px;">${buildCards}</div>
    `;
  }

  const def = BUILDINGS[plot.buildingType];
  const upgCost = getUpgradeCost(plot.buildingType, plot.level);
  const canUpg = plot.level < 8 && s.cash >= upgCost;

  let bodyHtml = '';
  if (def.isRetail) {
    bodyHtml = renderRetailPanel(s, plotIndex, draft, def);
  } else if (def.recipes.length === 0) {
    // Passive bonus building (Recreation, Bank, Academy)
    let bonusLine = def.description;
    if (def.speedBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.speedBonusPerLevel * plot.level * 100)}% company-wide production & retail speed (Total Recreation: +${Math.round(getRecreationSpeedBonus(s) * 100)}%).`;
    } else if (def.upkeepReductionPerLevel) {
      bonusLine = `Active Bonus: -${Math.round(def.upkeepReductionPerLevel * plot.level * 100)}% facility upkeep & accounting overhead (Total Bank Reduction: -${Math.round(getBankUpkeepReduction(s) * 100)}%).`;
    } else if (def.execBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.execBonusPerLevel * plot.level * 100)}% executive effectiveness across COO/CFO/CMO/CTO (Total Academy Boost: +${Math.round(getAcademyExecBonus(s) * 100)}%).`;
    }
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="font-weight:700;color:var(--emerald)">Passive Corporate Facility Active</div>
        <div style="font-size:13px;color:var(--text-1);line-height:1.45">${bonusLine}</div>
        <div style="font-size:11px;color:var(--text-2)">Upgrade this facility to increase its company-wide bonus.</div>
      </div>
    `;
  } else if (plot.production) {
    const ord = plot.production;
    const pct = Math.min(
      100,
      Math.round(((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100)
    );
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(ord.outputId)}</span>
            <span>Producing ${RESOURCES[ord.outputId]?.name ?? ord.outputId}</span>
          </div>
          <span class="q-badge q${ord.quality}">Q${ord.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill" id="insp-prod-bar" style="width:${pct}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-1)">
          <span>Batches: <strong class="mono" id="insp-prod-batches">${ord.batchesDone}/${ord.batchesTotal}</strong></span>
          <span>Est. Unit Cost: <strong class="mono">${fmtMoney(ord.unitCostEstimate)}</strong></span>
        </div>
      </div>
    `;
  } else {
    const batches = Math.max(1, Math.min(20, draft.prodBatches));
    const recipesHtml = def.recipes
      .map((rec) => {
        const outDef = RESOURCES[rec.outputId];
        if (!outDef) return '';
        const maxQ = s.qualityUnlocks[rec.outputId] ?? 0;
        const useQ = Math.min(draft.prodQuality, maxQ);
        const totalOut = Math.round(rec.outputQty * plot.level * batches * 100) / 100;
        const wage = Math.round(rec.wageCostPerBatch * plot.level * batches * (1 + useQ * 0.08));
        let hasInputs = s.cash >= wage;
        const inpPills = rec.inputs
          .map((inp) => {
            const need = Math.round(inp.qty * plot.level * batches * 100) / 100;
            const have = getStockQty(s, inp.itemId, 0);
            if (have < need) hasInputs = false;
            return `<span class="mono" style="font-size:11px;color:${have >= need ? 'var(--text-1)' : 'var(--rose)'}">${RESOURCES[inp.itemId]?.name ?? inp.itemId}: ${have}/${need}</span>`;
          })
          .join(' · ');
        return `
          <div class="sub-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(rec.outputId)}</span>
                <div>
                  <div>${outDef.name} <span class="q-badge q${useQ}">Q${useQ}</span></div>
                  <div style="font-size:11px;color:var(--text-2)">+${totalOut} units · ${((rec.hoursPerBatch * batches) / getProductionSpeedMult(s)).toFixed(1)}h · Wages ${fmtMoney(wage)}</div>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" ${hasInputs ? '' : 'disabled'} data-action="start-prod" data-plot="${plotIndex}" data-recipe="${rec.id}" data-quality="${useQ}">
                Produce
              </button>
            </div>
            ${inpPills ? `<div style="font-size:11px">${inpPills}</div>` : `<div style="font-size:11px;color:var(--emerald)">No raw material inputs required</div>`}
          </div>
        `;
      })
      .join('');

    bodyHtml = `
      <div class="form-row">
        <div class="field">
          <label>Batch Multiplier (Lv.${plot.level} = ${plot.level}x/batch)</label>
          <input type="number" min="1" max="20" value="${batches}" data-draft="prodBatches" />
        </div>
        <div class="field">
          <label>Target Quality (Up to Unlocked)</label>
          <select data-draft="prodQuality">
            ${[0, 1, 2, 3, 4, 5]
              .map((q) => `<option value="${q}" ${draft.prodQuality === q ? 'selected' : ''}>Up to Q${q}</option>`)
              .join('')}
          </select>
        </div>
      </div>
      <div class="scroll-list" style="max-height:420px;display:flex;flex-direction:column;gap:8px;">${recipesHtml}</div>
    `;
  }

  return `
    <div class="panel-header">
      <div class="item-cell">
        ${renderBuildingThumb(def, true)}
        <div>
          <div class="panel-title">${def.name} <span class="level-pill">Lv.${plot.level}</span></div>
          <div class="panel-sub">Plot #${plotIndex + 1} · Upkeep ${fmtMoney(def.dailyUpkeep * (1 + (plot.level - 1) * 0.45) * getUpkeepMult(s))}/day</div>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-amber btn-sm" ${canUpg ? '' : 'disabled'} data-action="upgrade" data-plot="${plotIndex}">
          ${plot.level >= 8 ? 'Max Lv' : `Upgrade ${fmtMoney(upgCost)}`}
        </button>
        <button class="btn btn-danger btn-sm" data-action="demolish" data-plot="${plotIndex}" title="Demolish for 40% salvage">Clear</button>
      </div>
    </div>
    ${bodyHtml}
  `;
}

function renderRetailPanel(
  s: GameState,
  plotIndex: number,
  draft: UiDraft,
  def: BuildingDef
): string {
  const plot = s.plots[plotIndex];
  if (plot.retail) {
    const r = plot.retail;
    const rate = estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice);
    const total = r.qtyRemaining + r.qtySold;
    const pct = Math.min(100, Math.round((r.qtySold / Math.max(1, total)) * 100));
    return `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(r.itemId)}</span>
            <span>Selling ${RESOURCES[r.itemId]?.name ?? r.itemId}</span>
          </div>
          <span class="q-badge q${r.quality}">Q${r.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill amber" id="insp-retail-bar" style="width:${pct}%"></div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;">
          <div>Shelf Price: <strong class="mono pos">${fmtMoney(r.unitPrice)}</strong></div>
          <div>Demand Rate: <strong class="mono">${rate.toFixed(1)} u/hr</strong></div>
          <div>Sold: <strong class="mono" id="insp-retail-sold">${r.qtySold} / ${total}</strong></div>
          <div>Est. Revenue: <strong class="mono pos" id="insp-retail-rev">${fmtMoney(r.qtyRemaining * r.unitPrice)}</strong></div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="cancel-retail" data-plot="${plotIndex}">Recall Unsold Stock</button>
      </div>
    `;
  }

  const allowed = def.sellsItems;
  const retailLots = s.inventory.filter(
    (l) =>
      RESOURCES[l.itemId]?.retailEligible &&
      (!allowed || allowed.includes(l.itemId)) &&
      l.qty > 0
  );
  if (retailLots.length === 0) {
    const sampleNames = (allowed ?? [])
      .slice(0, 6)
      .map((id) => RESOURCES[id]?.name ?? id)
      .join(', ');
    return `
      <div class="sub-card">
        <div style="font-weight:700;color:var(--amber)">No Matching Stock in Warehouse</div>
        <div style="font-size:12px;color:var(--text-1)">${def.name} sells: ${sampleNames || 'eligible retail goods'}${allowed && allowed.length > 6 ? ', ...' : ''}. Produce them or buy stock on the Spot Market.</div>
        <button class="btn btn-sm" data-action="select-tab" data-tab="market">Open Spot Market</button>
      </div>
    `;
  }

  let selectedLot = retailLots.find((l) => `${l.itemId}:${l.quality}` === draft.retailItemKey);
  if (!selectedLot) {
    selectedLot = retailLots[0];
    draft.retailItemKey = `${selectedLot.itemId}:${selectedLot.quality}`;
    draft.retailQty = Math.min(Math.floor(selectedLot.qty), 50);
    draft.retailPrice = Math.round(getSpotPrice(s, selectedLot.itemId, selectedLot.quality) * 1.18 * 100) / 100;
  }

  const spot = getSpotPrice(s, selectedLot.itemId, selectedLot.quality);
  const minP = Math.max(0.5, Math.round(spot * 0.8 * 100) / 100);
  const maxP = Math.round(spot * 1.6 * 100) / 100;
  const maxQty = Math.max(1, Math.floor(selectedLot.qty));
  const qty = Math.max(1, Math.min(maxQty, draft.retailQty));
  const price = Math.max(minP, Math.min(maxP, draft.retailPrice));
  const rate = estimateRetailUnitsPerHour(s, plot.level, selectedLot.itemId, selectedLot.quality, price);
  const margin = price - selectedLot.avgCost;
  const step = spot > 100 ? 1 : 0.05;

  return `
    <div class="sub-card">
      <div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">
        Retail Boost: <strong class="pos">${(getRetailSpeedMult(s) * 100).toFixed(0)}% speed</strong> · <strong class="pos">+${((getRetailMarginBonus(s) - 1) * 100).toFixed(0)}% margin</strong>
      </div>
      <div class="form-row">
        <div class="field">
          <label>Select Retail Lot</label>
          <select data-draft="retailItemKey">
            ${retailLots
              .map(
                (l) =>
                  `<option value="${l.itemId}:${l.quality}" ${
                    `${l.itemId}:${l.quality}` === draft.retailItemKey ? 'selected' : ''
                  }>${RESOURCES[l.itemId].name} (Q${l.quality}) — ${l.qty} in stock</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="field" style="max-width:110px;">
          <label>Quantity</label>
          <input type="number" min="1" max="${maxQty}" value="${qty}" data-draft="retailQty" />
        </div>
      </div>

      <div class="field" style="margin-bottom:8px;">
        <label>Retail Price: <strong class="mono pos">${fmtMoney(price)}</strong> (Spot: ${fmtMoney(spot)} · Margin: <span class="${margin >= 0 ? 'pos' : 'neg'}">${fmtMoney(margin)}/u</span>)</label>
        <input type="range" min="${minP}" max="${maxP}" step="${step}" value="${price}" data-draft="retailPrice" />
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:8px;">
        <span>Est. Demand: <strong class="mono">${rate.toFixed(1)} units/hr</strong></span>
        <span>Projected Sales: <strong class="mono pos">${fmtMoney(qty * price)}</strong></span>
      </div>

      <button class="btn btn-primary" data-action="start-retail" data-plot="${plotIndex}">
        Stock Shelves &amp; Open Sales
      </button>
    </div>
  `;
}

// ---------- Tab 2: Warehouse ----------

function renderWarehouseTab(s: GameState): string {
  const invVal = getInventoryValue(s);
  const rows =
    s.inventory.length === 0
      ? `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">Warehouse is empty. Produce goods on the Map or buy from the Spot Market.</td></tr>`
      : s.inventory
          .map((lot) => {
            const def = RESOURCES[lot.itemId];
            if (!def) return '';
            const spot = getSpotPrice(s, lot.itemId, lot.quality);
            const totalVal = spot * lot.qty;
            const pnl = (spot - lot.avgCost) * lot.qty;
            return `
              <tr>
                <td>
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(lot.itemId)}</span>
                    <span>${def.name}</span>
                  </div>
                </td>
                <td><span class="q-badge q${lot.quality}">Q${lot.quality}</span></td>
                <td class="mono">${lot.qty.toLocaleString()}</td>
                <td class="mono">${fmtMoney(lot.avgCost)}</td>
                <td class="mono">${fmtMoney(spot)}</td>
                <td class="mono ${pnl >= 0 ? 'pos' : 'neg'}">${fmtMoney(totalVal)} (${pnl >= 0 ? '+' : ''}${fmtMoney(pnl)})</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn btn-sm btn-primary" data-action="quick-sell-spot" data-item="${lot.itemId}" data-quality="${lot.quality}" data-qty="${Math.floor(lot.qty)}">Sell Spot</button>
                    <button class="btn btn-sm" data-action="quick-b2b" data-item="${lot.itemId}" data-quality="${lot.quality}" data-qty="${Math.floor(lot.qty)}">Send B2B</button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Central Warehouse Inventory</div>
          <div class="panel-sub">${s.inventory.length} Active SKUs · Total Market Valuation: <strong class="mono pos">${fmtMoney(invVal)}</strong></div>
        </div>
        <div style="font-size:12px;color:var(--text-2)">Spot Market Fee: <span class="mono">${(getMarketFeeRate(s) * 100).toFixed(2)}%</span> · B2B Fee: <span class="mono pos">0.00%</span></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Quality</th>
              <th>Quantity</th>
              <th>Avg Cost</th>
              <th>Spot Price</th>
              <th>Market Value (P&amp;L)</th>
              <th>Quick Actions</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

// ---------- Tab 3: Live Spot Market ----------

const MARKET_CATS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'raw', label: 'Raw' },
  { id: 'agriculture', label: 'Agri' },
  { id: 'food', label: 'Food' },
  { id: 'materials', label: 'Materials' },
  { id: 'construction', label: 'Const.' },
  { id: 'electronics', label: 'Elec.' },
  { id: 'automotive', label: 'Auto' },
  { id: 'aerospace', label: 'Aero' },
  { id: 'fashion', label: 'Fashion' },
  { id: 'seasonal', label: 'Seasonal' },
  { id: 'research', label: 'R&D' },
];

function renderMarketTab(s: GameState, draft: UiDraft): string {
  const query = draft.marketSearch.trim().toLowerCase();
  const items = RESOURCE_LIST.filter((r) => {
    if (draft.marketCategory !== 'all' && r.category !== draft.marketCategory) return false;
    if (query && !r.name.toLowerCase().includes(query)) return false;
    return true;
  });

  const selId = RESOURCES[s.selectedMarketItem] ? s.selectedMarketItem : RESOURCE_LIST[0].id;
  const selDef = RESOURCES[selId];
  const selEntry = s.market[selId];
  const selQ = s.selectedMarketQuality;
  const unitPrice = getSpotPrice(s, selId, selQ);
  const feeRate = getMarketFeeRate(s);
  const ownedQ = getLotQty(s, selId, selQ);
  const qty = Math.max(1, draft.marketQty);
  const buyTotal = unitPrice * qty * (1 + feeRate);
  const sellTotal = unitPrice * qty * (1 - feeRate);
  const pctChange = ((selEntry.price - selEntry.prevPrice) / Math.max(0.01, selEntry.prevPrice)) * 100;

  const listRows =
    items.length === 0
      ? `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px;">No commodities match "${draft.marketSearch}".</td></tr>`
      : items
          .map((r) => {
            const m = s.market[r.id];
            const chg = ((m.price - m.prevPrice) / Math.max(0.01, m.prevPrice)) * 100;
            const active = r.id === selId ? 'style="background:rgba(6,182,212,0.14);cursor:pointer;"' : 'style="cursor:pointer;"';
            return `
              <tr ${active} data-action="select-market-item" data-item="${r.id}">
                <td>
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(r.id)}</span>
                    <span>${r.name}</span>
                  </div>
                </td>
                <td class="mono">${fmtMoney(m.price)}</td>
                <td class="mono ${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%</td>
                <td class="mono muted">${getStockQty(s, r.id, 0)}</td>
              </tr>
            `;
          })
          .join('');

  const bidsHtml = selEntry.bids
    .map(
      (b) =>
        `<div style="display:flex;justify-content:space-between;font-size:12px;" class="mono"><span class="pos">${fmtMoney(b.price * qualityMultiplier(selQ))}</span><span class="muted">${b.qty}</span></div>`
    )
    .join('');
  const asksHtml = selEntry.asks
    .map(
      (a) =>
        `<div style="display:flex;justify-content:space-between;font-size:12px;" class="mono"><span class="neg">${fmtMoney(a.price * qualityMultiplier(selQ))}</span><span class="muted">${a.qty}</span></div>`
    )
    .join('');

  return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Live Commodity Exchange</div>
            <div class="panel-sub">${items.length} of ${RESOURCE_LIST.length} commodities shown</div>
          </div>
        </div>
        <div class="filter-row">
          ${MARKET_CATS.map(
            (c) =>
              `<button class="btn btn-sm ${draft.marketCategory === c.id ? 'btn-primary' : ''}" data-action="market-cat" data-cat="${c.id}">${c.label}</button>`
          ).join('')}
        </div>
        <input type="text" class="search-input" placeholder="Search commodities (e.g. Steel, Satellite, Apples, Petrol...)" value="${draft.marketSearch.replace(/"/g, '&quot;')}" data-draft="marketSearch" />
        <div class="table-wrap scroll-list" style="max-height:480px;">
          <table>
            <thead>
              <tr><th>Commodity</th><th>Q0 Spot</th><th>1h Chg</th><th>Owned</th></tr>
            </thead>
            <tbody>${listRows}</tbody>
          </table>
        </div>
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div class="item-cell">
            <span class="item-ico item-ico-lg">${resourceIconSvg(selId, 40)}</span>
            <div>
              <div class="panel-title">${selDef.name}</div>
              <div class="panel-sub">24h Vol: <span class="mono">${selEntry.volume24h.toLocaleString()}</span> · Transport: <span class="mono">${selDef.transportPerUnit}</span> · Fee: <span class="mono">${(feeRate * 100).toFixed(2)}%</span></div>
            </div>
          </div>
          <div style="text-align:right;">
            <div class="mono" style="font-size:18px;font-weight:700;">${fmtMoney(unitPrice)}</div>
            <div class="mono ${pctChange >= 0 ? 'pos' : 'neg'}" style="font-size:12px;">${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(2)}%</div>
          </div>
        </div>

        <div class="sub-card" style="margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;color:var(--text-2);">24-Hour Price Trend (Q0 Base)</span>
            ${sparklineSvg(selEntry.history, pctChange >= 0)}
          </div>
          ${selDef.soldAt ? `<div style="font-size:11px;color:var(--text-2);">Channel: <strong style="color:var(--text-1)">${selDef.soldAt}</strong></div>` : ''}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
          <div class="sub-card">
            <div style="font-size:11px;text-transform:uppercase;color:var(--emerald);font-weight:700;">Order Book Bids</div>
            ${bidsHtml}
          </div>
          <div class="sub-card">
            <div style="font-size:11px;text-transform:uppercase;color:var(--rose);font-weight:700;">Order Book Asks</div>
            ${asksHtml}
          </div>
        </div>

        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              <label>Quality Tier</label>
              <select data-action="select-market-quality">
                ${[0, 1, 2, 3, 4, 5]
                  .map(
                    (q) =>
                      `<option value="${q}" ${selQ === q ? 'selected' : ''}>Q${q} (${fmtMoney(getSpotPrice(s, selId, q))}) · Owned: ${getLotQty(s, selId, q)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field" style="max-width:120px;">
              <label>Trade Qty</label>
              <input type="number" min="1" max="5000" value="${qty}" data-draft="marketQty" />
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-primary" ${s.cash >= buyTotal ? '' : 'disabled'} data-action="market-buy">
              Buy · ${fmtMoney(buyTotal)}
            </button>
            <button class="btn btn-amber" ${ownedQ >= qty ? '' : 'disabled'} data-action="market-sell">
              Sell · ${fmtMoney(sellTotal)}
            </button>
          </div>
        </div>
      </aside>
    </div>
  `;
}

// ---------- Tab 4: B2B Contracts ----------

function renderContractsTab(s: GameState, draft: UiDraft): string {
  const incoming = s.contracts.filter((c) => c.status === 'incoming');
  const outgoing = s.contracts.filter((c) => c.status === 'pending_outgoing');

  const incomingHtml =
    incoming.length === 0
      ? `<div class="muted" style="padding:14px;">No active incoming partner requests. New offers arrive hourly.</div>`
      : incoming
          .map((c) => {
            const partner = PARTNERS.find((p) => p.id === c.partnerId) ?? PARTNERS[0];
            const total = c.qty * c.unitPrice;
            const isSellToAi = c.direction === 'buy_from_player';
            const canFulfill = isSellToAi ? getLotQty(s, c.itemId, c.quality) >= c.qty : s.cash >= total;
            return `
              <div class="sub-card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div>
                    <strong>${partner.name}</strong>
                    <span class="muted" style="font-size:11px;margin-left:6px;">${partner.reliability}% Rel.</span>
                  </div>
                  <span class="q-badge ${isSellToAi ? 'q2' : 'q3'}">${isSellToAi ? 'PARTNER BUYS' : 'PARTNER SELLS'}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(c.itemId)}</span>
                    <span>${c.qty} × ${RESOURCES[c.itemId]?.name ?? c.itemId} <span class="q-badge q${c.quality}">Q${c.quality}</span></span>
                  </div>
                  <div class="mono"><strong>${fmtMoney(c.unitPrice)}</strong>/u · <span class="${isSellToAi ? 'pos' : 'warn'}">${fmtMoney(total)}</span></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span style="font-size:11px;color:var(--text-2)">${c.id} · Expires in ${Math.max(1, Math.round(c.expiresInHours))}h · 0% fee</span>
                  <div style="display:flex;gap:6px;">
                    <button class="btn btn-sm btn-primary" ${canFulfill ? '' : 'disabled'} data-action="accept-contract" data-id="${c.id}">
                      ${isSellToAi ? 'Deliver & Collect' : 'Accept & Buy'}
                    </button>
                    <button class="btn btn-sm" data-action="decline-contract" data-id="${c.id}">Decline</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  const spotRef = getSpotPrice(s, draft.contractItem, draft.contractQuality);
  const acceptChance = estimateContractAcceptance(
    s,
    draft.contractPartner,
    draft.contractDirection,
    draft.contractItem,
    draft.contractQuality,
    draft.contractPrice
  );
  const totalOfferVal = draft.contractQty * draft.contractPrice;
  const canSend =
    draft.contractDirection === 'buy_from_player'
      ? getLotQty(s, draft.contractItem, draft.contractQuality) >= draft.contractQty
      : s.cash >= totalOfferVal;

  const pendingHtml =
    outgoing.length === 0
      ? ''
      : `
      <div style="margin-top:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--cyan);margin-bottom:6px;">PENDING OUTGOING OFFERS</div>
        ${outgoing
          .map((c) => {
            const p = PARTNERS.find((x) => x.id === c.partnerId) ?? PARTNERS[0];
            return `<div class="sub-card" style="margin-bottom:6px;font-size:12px;">
              <div style="display:flex;justify-content:space-between;">
                <strong>${c.id} → ${p.name}</strong>
                <span class="warn">Reviewing (${Math.max(0.1, c.expiresInHours).toFixed(1)}h)</span>
              </div>
              <div>${c.direction === 'buy_from_player' ? 'Sell' : 'Buy'} ${c.qty} ${RESOURCES[c.itemId]?.name ?? c.itemId} (Q${c.quality}) @ ${fmtMoney(c.unitPrice)}</div>
            </div>`;
          })
          .join('')}
      </div>
    `;

  const historyRows = s.contractHistory
    .slice(0, 8)
    .map((c) => {
      const p = PARTNERS.find((x) => x.id === c.partnerId) ?? PARTNERS[0];
      return `
        <tr>
          <td class="mono">${c.id}</td>
          <td>${p.name}</td>
          <td>${RESOURCES[c.itemId]?.name ?? c.itemId} <span class="q-badge q${c.quality}">Q${c.quality}</span></td>
          <td class="mono">${c.qty} @ ${fmtMoney(c.unitPrice)}</td>
          <td><span class="q-badge ${c.status === 'completed' ? 'q2' : ''}">${c.status.toUpperCase()}</span></td>
        </tr>
      `;
    })
    .join('');

  // Group resources by category for clean dropdown
  const groupedOptions = MARKET_CATS.filter((c) => c.id !== 'all')
    .map((cat) => {
      const catItems = RESOURCE_LIST.filter((r) => r.category === (cat.id as ResourceCategory));
      if (catItems.length === 0) return '';
      return `<optgroup label="${cat.label}">${catItems
        .map((r) => `<option value="${r.id}" ${draft.contractItem === r.id ? 'selected' : ''}>${r.name}</option>`)
        .join('')}</optgroup>`;
    })
    .join('');

  return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Incoming B2B Partner Requests</div>
            <div class="panel-sub">Zero exchange fees · Instant wholesale settlement</div>
          </div>
          <span class="q-badge q4">${incoming.length} Open</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${incomingHtml}</div>
        ${pendingHtml}
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Send Outgoing B2B Offer</div>
            <div class="panel-sub">Negotiate custom wholesale trades directly with partners</div>
          </div>
        </div>
        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              <label>Partner Company</label>
              <select data-draft="contractPartner">
                ${PARTNERS.map(
                  (p) =>
                    `<option value="${p.id}" ${draft.contractPartner === p.id ? 'selected' : ''}>${p.name} (${p.specialty})</option>`
                ).join('')}
              </select>
            </div>
            <div class="field">
              <label>Offer Type</label>
              <select data-draft="contractDirection">
                <option value="buy_from_player" ${draft.contractDirection === 'buy_from_player' ? 'selected' : ''}>Sell to Partner</option>
                <option value="sell_to_player" ${draft.contractDirection === 'sell_to_player' ? 'selected' : ''}>Buy from Partner</option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label>Product</label>
              <select data-draft="contractItem">${groupedOptions}</select>
            </div>
            <div class="field" style="max-width:90px;">
              <label>Quality</label>
              <select data-draft="contractQuality">
                ${[0, 1, 2, 3, 4, 5]
                  .map((q) => `<option value="${q}" ${draft.contractQuality === q ? 'selected' : ''}>Q${q}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label>Quantity (Owned Q${draft.contractQuality}: ${getLotQty(s, draft.contractItem, draft.contractQuality)})</label>
              <input type="number" min="1" max="5000" value="${draft.contractQty}" data-draft="contractQty" />
            </div>
            <div class="field">
              <label>Unit Price (Spot: ${fmtMoney(spotRef)})</label>
              <input type="number" min="0.05" step="0.05" value="${draft.contractPrice}" data-draft="contractPrice" />
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:6px;">
            <span>Total Value: <strong class="mono">${fmtMoney(totalOfferVal)}</strong></span>
            <span>Acceptance Odds: <strong class="mono ${acceptChance >= 70 ? 'pos' : acceptChance >= 40 ? 'warn' : 'neg'}">${acceptChance}%</strong></span>
          </div>
          <button class="btn btn-primary" ${canSend ? '' : 'disabled'} data-action="send-contract">Send B2B Contract Offer</button>
        </div>

        ${
          historyRows
            ? `<div style="margin-top:14px;">
                <div style="font-size:12px;font-weight:700;color:var(--text-2);margin-bottom:6px;">RECENT CONTRACT LEDGER</div>
                <div class="table-wrap"><table><thead><tr><th>ID</th><th>Partner</th><th>Item</th><th>Terms</th><th>Status</th></tr></thead><tbody>${historyRows}</tbody></table></div>
              </div>`
            : ''
        }
      </aside>
    </div>
  `;
}

// ---------- Tab 5: R&D & Quality ----------

function renderRdTab(s: GameState, draft: UiDraft): string {
  const rpOwned = getTotalResearchPoints(s);
  const costMult = getRdCostMult(s);
  const speedMult = getRdSpeedMult(s);

  const activeHtml = s.activeResearch
    ? (() => {
        const ar = s.activeResearch;
        const pct = Math.min(100, Math.round((ar.hoursElapsed / ar.hoursTotal) * 100));
        return `
          <div class="sub-card highlight" style="margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(ar.itemId, 22)}</span>
                <span>Researching <strong>${RESOURCES[ar.itemId]?.name ?? ar.itemId}</strong> → <span class="q-badge q${ar.targetQuality}">Q${ar.targetQuality}</span></span>
              </div>
              <span class="mono pos">${pct}%</span>
            </div>
            <div class="progress-track" style="height:10px;"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
        `;
      })()
    : '';

  const query = draft.rdSearch.trim().toLowerCase();
  const filtered = RESOURCE_LIST.filter((r) => {
    if (r.category === 'research') return false;
    if (draft.rdCategory !== 'all' && r.category !== draft.rdCategory) return false;
    if (query && !r.name.toLowerCase().includes(query)) return false;
    return true;
  });

  const cards = filtered
    .map((r) => {
      const curQ = s.qualityUnlocks[r.id] ?? 0;
      const isMax = curQ >= 5;
      const nextQ = curQ + 1;
      const req = researchCostForQuality(nextQ);
      const cashCost = Math.round(req.cash * costMult);
      const rpCost = Math.max(1, Math.round(req.researchPts * costMult));
      const missingRp = Math.max(0, rpCost - rpOwned);
      const totalCashIfDirect = cashCost + Math.round(missingRp * getSpotPrice(s, 'research', 0) * 1.05);
      const canStart = !s.activeResearch && !isMax && s.cash >= totalCashIfDirect;

      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div class="item-cell">
              <span class="item-ico">${resourceIconSvg(r.id)}</span>
              <span>${r.name}</span>
            </div>
            <span class="q-badge q${curQ}">Q${curQ}</span>
          </div>
          <div style="font-size:12px;color:var(--text-2);">
            Value Multiplier: <strong class="mono pos">${(qualityMultiplier(curQ) * 100).toFixed(0)}%</strong>
          </div>
          ${
            isMax
              ? `<button class="btn btn-sm" disabled>Max Quality Q5 Unlocked</button>`
              : `<div style="font-size:11px;color:var(--text-1)">Next Q${nextQ}: <span class="mono">${fmtMoney(cashCost)}</span> + <span class="mono">${rpCost} RP</span>${missingRp > 0 ? ` <span class="warn">(or ${fmtMoney(totalCashIfDirect)} cash buyout)</span>` : ''}</div>
                 <button class="btn btn-sm btn-primary" ${canStart ? '' : 'disabled'} data-action="start-research" data-item="${r.id}">
                   Research Q${nextQ}
                 </button>`
          }
        </div>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Quality Tiers &amp; Industrial R&amp;D</div>
          <div class="panel-sub">Each Quality Tier adds +18% market value &amp; higher retail demand · CTO Speed: <span class="mono pos">${(speedMult * 100).toFixed(0)}%</span></div>
        </div>
        <div class="metric-pill">
          <span class="metric-label">Total Research Pts</span>
          <span class="metric-val" style="color:var(--violet)">${rpOwned} RP</span>
        </div>
      </div>
      ${activeHtml}
      <div class="filter-row">
        ${MARKET_CATS.filter((c) => c.id !== 'research')
          .map(
            (c) =>
              `<button class="btn btn-sm ${draft.rdCategory === c.id ? 'btn-primary' : ''}" data-action="rd-cat" data-cat="${c.id}">${c.label}</button>`
          )
          .join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search products to research..." value="${draft.rdSearch.replace(/"/g, '&quot;')}" data-draft="rdSearch" />
      <div class="grid-cards">${cards}</div>
    </section>
  `;
}

// ---------- Tab 6: Executives ----------

function renderExecutivesTab(s: GameState): string {
  const roles: ExecutiveRole[] = ['COO', 'CFO', 'CMO', 'CTO'];

  const slotsHtml = roles
    .map((role) => {
      const meta = ROLE_META[role];
      const ex = s.executives[role];
      if (!ex) {
        return `
          <div class="sub-card" style="border-style:dashed;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:${meta.color}">${role}</strong>
              <span class="muted" style="font-size:11px;">VACANT</span>
            </div>
            <div style="font-size:12px;font-weight:700">${meta.title}</div>
            <div style="font-size:12px;color:var(--text-2)">${meta.shortEffect}</div>
          </div>
        `;
      }
      return `
        <div class="sub-card highlight">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:${meta.color}">${role} · ${ex.name}</strong>
            <span class="q-badge q${ex.skill}">Skill Lv.${ex.skill}</span>
          </div>
          <div style="font-size:12px;color:var(--text-1)">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
            <span class="mono warn" style="font-size:12px;">Salary: ${fmtMoney(ex.dailySalary)}/day</span>
            <button class="btn btn-sm btn-danger" data-action="dismiss-exec" data-role="${role}">Dismiss</button>
          </div>
        </div>
      `;
    })
    .join('');

  const candsHtml = s.candidates
    .map((c) => {
      const meta = ROLE_META[c.role];
      const canHire = s.cash >= c.hireCost;
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${c.name}</strong>
            <span class="q-badge q${c.skill}">${c.role} · Lv.${c.skill}</span>
          </div>
          <div style="font-size:12px;color:var(--text-2)">${c.bio}</div>
          <div style="font-size:11px;color:${meta.color}">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
            <span class="mono" style="font-size:12px;">${fmtMoney(c.dailySalary)}/day</span>
            <button class="btn btn-sm btn-primary" ${canHire ? '' : 'disabled'} data-action="hire-exec" data-id="${c.id}">
              Hire ${fmtMoney(c.hireCost)}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executive C-Suite</div>
          <div class="panel-sub">Assign skilled leadership to accelerate production, cut exchange fees, boost retail, and speed R&amp;D</div>
        </div>
      </div>
      <div class="grid-cards">${slotsHtml}</div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executive Recruitment Pool</div>
          <div class="panel-sub">Hiring a candidate replaces any current officer in that role</div>
        </div>
        <button class="btn btn-sm" ${s.cash >= 1500 ? '' : 'disabled'} data-action="refresh-candidates">Refresh Pool ($1,500)</button>
      </div>
      <div class="grid-cards">${candsHtml}</div>
    </section>
  `;
}

export function renderWorkspace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  switch (s.selectedTab) {
    case 'map':
      if (el.querySelector('#campus-canvas')) {
        updateMapTabInPlace(el, s, draft);
      } else {
        el.innerHTML = renderMapTabShell(s, draft);
      }
      break;
    case 'warehouse':
      el.innerHTML = renderWarehouseTab(s);
      break;
    case 'market':
      el.innerHTML = renderMarketTab(s, draft);
      break;
    case 'contracts':
      el.innerHTML = renderContractsTab(s, draft);
      break;
    case 'rd':
      el.innerHTML = renderRdTab(s, draft);
      break;
    case 'executives':
      el.innerHTML = renderExecutivesTab(s);
      break;
  }
}
