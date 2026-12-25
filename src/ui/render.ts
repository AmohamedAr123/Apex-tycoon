import { BUILDING_ARTWORK_URL, ITEM_ARTWORK_URL } from '../config';
import {
  ABUNDANCE_SPECS,
  AVERAGE_SALARY,
  BUILDING_LIST,
  BUILDINGS,
  ECONOMY_PHASE_META,
  PARTNERS,
  RESOURCE_LIST,
  RESOURCES,
  ROLE_META,
  SEASONAL_CALENDAR,
  UTC_TICKS_SCHEDULE,
  qualityMultiplier,
  researchCostForQuality,
} from '../data/catalog';
import { buildingIconSvg, resourceIconSvg, sparklineSvg } from '../icons';
import {
  estimateContractAcceptance,
  estimateRetailUnitsPerHour,
  getAcademyExecBonus,
  getBankUpkeepReduction,
  getBaseAoPct,
  getBuildingValue,
  getCompanyValue,
  getConstructionBreakdown,
  getDayOfWeekLabel,
  getEffectiveAoPct,
  getEffectiveHourlyWage,
  getEffectiveManagementSkill,
  getEffectiveProductionSpeed,
  getInventoryValue,
  getItemSpeedModifierPct,
  getLotQty,
  getMarketFeeRate,
  getMaxQueueHours,
  getNetWorth,
  getNextSlotBoostCost,
  getProductionSpeedMult,
  getRdCostMult,
  getRdSpeedMult,
  getRecreationSpeedBonus,
  getRetailMarginBonus,
  getRetailSpeedMult,
  getRobotInstallCost,
  getSpotPrice,
  getStockQty,
  getTotalBuildingLevels,
  getTotalResearchPoints,
  getTransportCost,
  getUpkeepMult,
  xpForNextLevel,
} from '../sim/engine';
import type {
  BuildingCategory,
  BuildingDef,
  ContractDirection,
  ExecutiveRole,
  GameState,
  HqSubTab,
  ResourceCategory,
  ResourceId,
  TabId,
} from '../types';

export interface ActiveModal {
  kind: 'construction' | 'rename';
  plotIndex: number;
  buildingType?: string;
  targetLevel?: number;
  isUpgrade?: boolean;
}

export interface UiDraft {
  buildCategory: 'All' | BuildingCategory;
  buildSearch: string;
  prodBatches: number;
  prodQuality: number;
  prodInputMode: 'qty' | 'hours';
  retailItemKey: string;
  retailQty: number;
  retailPrice: number;
  whCategory: string;
  whSearch: string;
  whShowAll: boolean;
  whSelectedKey: string | null; // `${itemId}:${quality}`
  whSellQty: number;
  whSellPrice: number;
  marketCategory: string;
  marketSearch: string;
  marketQty: number;
  rdCategory: string;
  rdSearch: string;
  encMode: 'items' | 'buildings';
  encSearch: string;
  encCategory: string;
  contractPartner: string;
  contractDirection: ContractDirection;
  contractItem: ResourceId;
  contractQuality: number;
  contractQty: number;
  contractPrice: number;
  modal: ActiveModal | null;
  renameValue: string;
  companyNameDraft: string;
}

export function createInitialDraft(): UiDraft {
  return {
    buildCategory: 'All',
    buildSearch: '',
    prodBatches: 2,
    prodQuality: 0,
    prodInputMode: 'qty',
    retailItemKey: 'apples:0',
    retailQty: 40,
    retailPrice: 4.1,
    whCategory: 'all',
    whSearch: '',
    whShowAll: false,
    whSelectedKey: null,
    whSellQty: 10,
    whSellPrice: 0,
    marketCategory: 'all',
    marketSearch: '',
    marketQty: 50,
    rdCategory: 'all',
    rdSearch: '',
    encMode: 'items',
    encSearch: '',
    encCategory: 'all',
    contractPartner: PARTNERS[2].id,
    contractDirection: 'buy_from_player',
    contractItem: 'apples',
    contractQuality: 0,
    contractQty: 40,
    contractPrice: 3.65,
    modal: null,
    renameValue: '',
    companyNameDraft: '',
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
  return `D${day} (${getDayOfWeekLabel(day)}) ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} UTC`;
}

function fmtRemainingHrs(hrs: number): string {
  const totalSec = Math.max(0, Math.round(hrs * 3600));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function qualityStars(q: number): string {
  if (q <= 0) return 'Q0';
  if (q <= 5) return `${'★'.repeat(q)}`;
  return `★×${q}`;
}

function renderBuildingThumb(def: BuildingDef, large = false): string {
  if (def.hasTexture) {
    return `<img class="${large ? 'panel-building-img' : 'bldg-thumb'}" src="${BUILDING_ARTWORK_URL}/${def.type}.png" alt="${def.name}" loading="lazy" />`;
  }
  return `<div class="bldg-thumb-icon ${large ? 'lg' : ''}" style="border-color:${def.color}66">${buildingIconSvg(def.type, large ? 32 : 22)}</div>`;
}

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

function navIcon(id: TabId): string {
  const s = `width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  switch (id) {
    case 'map': return `<svg ${s}><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>`;
    case 'warehouse': return `<svg ${s}><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`;
    case 'market': return `<svg ${s}><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
    case 'hq': return `<svg ${s}><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/></svg>`;
    case 'contracts': return `<svg ${s}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
    case 'executives': return `<svg ${s}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    case 'encyclopedia': return `<svg ${s}><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`;
    case 'chat': return `<svg ${s}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  }
}

let lastTopbarKey = '';
let lastNavbarKey = '';
let lastOnboardingKey = '';
let lastInspectorKey = '';
let lastModalKey = '';

export function resetRenderCaches(): void {
  lastTopbarKey = '';
  lastNavbarKey = '';
  lastOnboardingKey = '';
  lastInspectorKey = '';
  lastModalKey = '';
}

export function renderTopbar(
  el: HTMLElement,
  s: GameState,
  muted: boolean,
  musicMuted: boolean
): void {
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const xpNeed = xpForNextLevel(s.playerLevel);
  const xpPct = Math.min(100, Math.round((s.playerXp / Math.max(1, xpNeed)) * 100));
  const unreadNews = Math.max(0, s.newsFeed.length - s.notificationsRead);
  const structKey = `${s.speed}:${muted ? 1 : 0}:${musicMuted ? 1 : 0}:${s.economyPhase}:${s.theme}:${s.playerLevel}:${s.companyName}:${unreadNews > 0 ? 1 : 0}`;
  if (lastTopbarKey === structKey && el.querySelector('#tb-cash')) {
    const cashEl = el.querySelector('#tb-cash');
    const boostEl = el.querySelector('#tb-boosts');
    const clkEl = el.querySelector('#tb-clock');
    const xpEl = el.querySelector('#tb-xp-fill') as HTMLElement | null;
    const xpPctEl = el.querySelector('#tb-xp-pct');
    if (cashEl) cashEl.textContent = fmtMoney(s.cash);
    if (boostEl) boostEl.textContent = `${s.simBoosts}`;
    if (clkEl) clkEl.textContent = fmtClock(s.day, s.hour);
    if (xpEl) xpEl.style.width = `${xpPct}%`;
    if (xpPctEl) xpPctEl.textContent = `${xpPct}%`;
    return;
  }
  lastTopbarKey = structKey;

  const musicIcon = musicMuted
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;

  const sfxIcon = muted
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;

  el.innerHTML = `
    <div class="tb-left">
      <div class="navbar-logo" data-action="select-tab" data-tab="map" title="Return to Company Map">
        <span class="navbar-logo-mark">A</span>
        <span>APEX</span>
      </div>
      <span class="phase-pill ${s.economyPhase}" data-action="jump-hq" data-sub="economy" title="${phaseMeta.summary}">
        ${phaseMeta.label}
      </span>
      <div class="clock-box" id="tb-clock">${fmtClock(s.day, s.hour)}</div>
      <div class="speed-group" role="group" aria-label="Simulation Speed">
        <button class="speed-btn paused ${s.speed === 0 ? 'active' : ''}" data-action="set-speed" data-speed="0" title="Pause">II</button>
        <button class="speed-btn ${s.speed === 1 ? 'active' : ''}" data-action="set-speed" data-speed="1" title="1x">1x</button>
        <button class="speed-btn ${s.speed === 2 ? 'active' : ''}" data-action="set-speed" data-speed="2" title="2x">2x</button>
        <button class="speed-btn ${s.speed === 4 ? 'active' : ''}" data-action="set-speed" data-speed="4" title="4x">4x</button>
      </div>
    </div>

    <div class="tb-center">
      <button class="tb-cash-btn" data-action="jump-hq" data-sub="accounting" title="View Income Statement & Accounting">
        <span id="tb-cash">${fmtMoney(s.cash)}</span>
      </button>
      <div class="tb-boost-pill" title="Sim Boosts (used for rushing jobs & extra building slots)">
        <span>◆</span><span id="tb-boosts">${s.simBoosts}</span>
      </div>
      <div class="tb-lvl-box" data-action="jump-hq" data-sub="overview" title="Company Level & XP">
        <div class="tb-lvl-top"><span>Lv.${s.playerLevel}</span><span id="tb-xp-pct">${xpPct}%</span></div>
        <div class="tb-xp-track"><div class="tb-xp-fill" id="tb-xp-fill" style="width:${xpPct}%"></div></div>
      </div>
    </div>

    <div class="tb-right">
      <button class="tb-icon-btn ${musicMuted ? 'muted-state' : ''}" data-action="toggle-music-mute" title="${musicMuted ? 'Unmute Music' : 'Mute Music'}" aria-label="${musicMuted ? 'Unmute Music' : 'Mute Music'}">
        ${musicIcon}<span>${musicMuted ? 'Music Off' : 'Music'}</span>
      </button>
      <button class="tb-icon-btn ${muted ? 'muted-state' : ''}" data-action="toggle-mute" title="${muted ? 'Unmute All Audio' : 'Mute All Audio'}" aria-label="${muted ? 'Unmute All Audio' : 'Mute All Audio'}">
        ${sfxIcon}
      </button>
      <button class="tb-icon-btn" data-action="toggle-theme" title="Toggle Dark / Light Mode">${s.theme === 'dark' ? '☀' : '☾'}</button>
      <button class="tb-icon-btn" data-action="select-tab" data-tab="chat" title="News & Notifications">
        <span>🔔</span>${unreadNews > 0 ? `<span style="color:#f0ad4e">•</span>` : ''}
      </button>
      <button class="tb-icon-btn" data-action="toggle-guide" title="Quick-Start Guide">?</button>
      <button class="tb-avatar-pill" data-action="jump-hq" data-sub="overview" title="Headquarters">
        <span class="tb-avatar-circle">${s.companyName.slice(0, 1).toUpperCase()}</span>
        <span class="tb-avatar-name">${s.companyName.slice(0, 14)}</span>
      </button>
    </div>
  `;
}

export function renderNavbar(el: HTMLElement, s: GameState): void {
  const activePlots = s.plots.filter((p) => p.construction || p.production || p.retail).length;
  const incomingContracts = s.contracts.filter((c) => c.status === 'incoming').length;
  const execCount = Object.values(s.executives).filter(Boolean).length;
  const navKey = `${s.selectedTab}:${activePlots}:${s.inventory.length}:${incomingContracts}:${s.activeResearch ? 1 : 0}:${execCount}`;
  if (navKey === lastNavbarKey) return;
  lastNavbarKey = navKey;

  const tabs: { id: TabId; label: string; badge?: string; cls?: string }[] = [
    { id: 'map', label: 'Map / Buildings', badge: activePlots > 0 ? `${activePlots}` : undefined },
    { id: 'warehouse', label: 'Warehouse', badge: `${s.inventory.length}`, cls: 'blue' },
    { id: 'market', label: 'Exchange / Market' },
    { id: 'hq', label: 'Headquarters', badge: s.activeResearch ? 'R&D' : undefined, cls: 'blue' },
    { id: 'contracts', label: 'Contracts', badge: incomingContracts > 0 ? `${incomingContracts}` : undefined, cls: 'amber' },
    { id: 'executives', label: 'Executives', badge: `${execCount}/4`, cls: 'blue' },
    { id: 'encyclopedia', label: 'Encyclopedia' },
    { id: 'chat', label: 'Chat / News' },
  ];

  el.innerHTML = tabs
    .map(
      (t) => `
      <button class="nav-tab ${s.selectedTab === t.id ? 'active' : ''}" data-action="select-tab" data-tab="${t.id}">
        ${navIcon(t.id)}
        <span class="nav-label">${t.label}</span>
        ${t.badge ? `<span class="nav-badge ${t.cls ?? ''}">${t.badge}</span>` : ''}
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
      <strong>QUICK-START ($2.5k each):</strong>
      <span class="ob-step ${ob.startedProduction ? 'done' : ''}">${ob.startedProduction ? '✓' : '1.'} Queue Production</span>
      <span class="ob-step ${ob.startedRetail ? 'done' : ''}">${ob.startedRetail ? '✓' : '2.'} Stock Retail</span>
      <span class="ob-step ${ob.tradedSpot ? 'done' : ''}">${ob.tradedSpot ? '✓' : '3.'} Trade Exchange</span>
      <span class="ob-step ${ob.signedContract ? 'done' : ''}">${ob.signedContract ? '✓' : '4.'} Sign Contract</span>
    </div>
    <button class="btn btn-xs" data-action="dismiss-guide">Dismiss</button>
  `;
}

// ---------- Tab 1: Map / Buildings ----------

function computeInspectorKey(s: GameState, plotIndex: number, draft: UiDraft): string {
  const plot = s.plots[plotIndex];
  if (!plot) return 'none';
  if (!plot.buildingType) {
    if (plotIndex >= s.unlockedSlots) return `locked:${plotIndex}:${s.unlockedSlots}:${s.simBoosts}`;
    return `empty:${plotIndex}:${draft.buildCategory}:${draft.buildSearch}`;
  }
  if (plot.construction) {
    return `const:${plotIndex}:${plot.buildingType}:${plot.construction.kind}:${plot.construction.targetLevel}:${s.simBoosts >= 1 ? 1 : 0}`;
  }
  const def = BUILDINGS[plot.buildingType];
  if (plot.production) {
    return `prod:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${plot.hasRobots ? 1 : 0}:${plot.production.recipeId}:${plot.production.quality}:${plot.production.batchesTotal}`;
  }
  if (plot.retail) {
    return `retail:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${plot.retail.itemId}:${plot.retail.quality}:${plot.retail.unitPrice}`;
  }
  if (def?.isRetail) {
    const allowed = def.sellsItems;
    const lotsSig = s.inventory
      .filter((l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0)
      .map((l) => `${l.itemId}:${l.quality}:${Math.floor(l.qty)}`)
      .join(',');
    return `retail_idle:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${draft.retailItemKey}:${draft.retailQty}:${draft.retailPrice}:${lotsSig}`;
  }
  const invSig = def?.recipes
    .flatMap((r) => r.inputs.map((i) => `${i.itemId}:${Math.floor(getStockQty(s, i.itemId, 0))}`))
    .join(',');
  return `idle:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${plot.hasRobots ? 1 : 0}:${draft.prodBatches}:${draft.prodQuality}:${draft.prodInputMode}:${s.economyPhase}:${Math.floor(s.cash / 50)}:${invSig}`;
}

function renderMapTabShell(s: GameState, draft: UiDraft): string {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const bldgVal = getBuildingValue(s);
  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  lastInspectorKey = computeInspectorKey(s, selectedPlot.index, draft);
  const inspectorHtml = renderPlotInspector(s, selectedPlot.index, draft);

  return `
    <div class="map-layout">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Company Map &amp; Slots</div>
            <div class="panel-sub" id="campus-sub">${builtCount}/${s.unlockedSlots} Slots Built (${12 - s.unlockedSlots} Locked) · Ref. Assets: <span class="mono">${fmtMoney(bldgVal)}</span></div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <span class="mod-chip pos" id="campus-season-badge">Season: ${s.activeSeason.toUpperCase()}</span>
            <span class="q-badge" id="campus-ao-badge">AO ${getEffectiveAoPct(s).toFixed(1)}%</span>
          </div>
        </div>
        <div class="campus-stage">
          <canvas id="campus-canvas" aria-label="Isometric HQ Industrial Campus"></canvas>
          <div class="campus-zoom-controls">
            <button class="zoom-btn" data-action="campus-zoom-in" title="Zoom In">+</button>
            <button class="zoom-btn" data-action="campus-zoom-out" title="Zoom Out">−</button>
            <button class="zoom-btn" data-action="campus-zoom-reset" title="Reset View">1:1</button>
          </div>
          <div class="campus-hint">Click any slot to inspect, build, or rush · Scroll to zoom</div>
        </div>
      </section>
      <aside class="panel" id="plot-inspector">${inspectorHtml}</aside>
    </div>
  `;
}

function updateMapTabInPlace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const subEl = el.querySelector('#campus-sub');
  if (subEl) {
    subEl.innerHTML = `${builtCount}/${s.unlockedSlots} Slots Built (${12 - s.unlockedSlots} Locked) · Ref. Assets: <span class="mono">${fmtMoney(getBuildingValue(s))}</span>`;
  }
  const aoEl = el.querySelector('#campus-ao-badge');
  if (aoEl) aoEl.textContent = `AO ${getEffectiveAoPct(s).toFixed(1)}%`;
  const seasonEl = el.querySelector('#campus-season-badge');
  if (seasonEl) seasonEl.textContent = `Season: ${s.activeSeason.toUpperCase()}`;

  const inspectorEl = el.querySelector('#plot-inspector') as HTMLElement | null;
  if (!inspectorEl) return;

  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  const nextKey = computeInspectorKey(s, selectedPlot.index, draft);
  if (nextKey !== lastInspectorKey) {
    const prevList = inspectorEl.querySelector('.scroll-list') as HTMLElement | null;
    const prevScroll = prevList ? prevList.scrollTop : 0;
    lastInspectorKey = nextKey;
    inspectorEl.innerHTML = renderPlotInspector(s, selectedPlot.index, draft);
    const nextList = inspectorEl.querySelector('.scroll-list') as HTMLElement | null;
    if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;
    return;
  }

  if (selectedPlot.construction) {
    const cj = selectedPlot.construction;
    const pct = Math.min(100, Math.round((cj.hoursElapsed / Math.max(0.01, cj.hoursTotal)) * 100));
    const bar = inspectorEl.querySelector('#insp-const-bar') as HTMLElement | null;
    const eta = inspectorEl.querySelector('#insp-const-eta');
    if (bar) bar.style.width = `${pct}%`;
    if (eta) eta.textContent = fmtRemainingHrs(cj.hoursTotal - cj.hoursElapsed);
  } else if (selectedPlot.production) {
    const ord = selectedPlot.production;
    const effSpeed = getEffectiveProductionSpeed(s, selectedPlot, ord.outputId);
    const pct = Math.min(
      100,
      Math.round(((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100)
    );
    const remHrs = ((ord.batchesTotal - ord.batchesDone) * ord.hoursPerBatch - ord.hoursElapsed) / Math.max(0.1, effSpeed);
    const bar = inspectorEl.querySelector('#insp-prod-bar') as HTMLElement | null;
    const batchesEl = inspectorEl.querySelector('#insp-prod-batches');
    const etaEl = inspectorEl.querySelector('#insp-prod-eta');
    if (bar) bar.style.width = `${pct}%`;
    if (batchesEl) batchesEl.textContent = `${ord.batchesDone}/${ord.batchesTotal}`;
    if (etaEl) etaEl.textContent = fmtRemainingHrs(remHrs);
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

  // Empty locked plot
  if (!plot.buildingType && plotIndex >= s.unlockedSlots) {
    const boostCost = getNextSlotBoostCost(s.unlockedSlots);
    return `
      <div class="panel-header">
        <div class="panel-title">Plot #${plotIndex + 1} · Locked Slot</div>
      </div>
      <div class="sub-card">
        <div style="font-size:13px;">This building slot is currently locked.</div>
        <div class="panel-sub">Slots unlock automatically every 2 Company Levels, or unlock immediately with Sim Boosts (Tier costs: 50 / 100 / 500 / 500).</div>
        <button class="btn btn-primary" ${s.simBoosts >= boostCost ? '' : 'disabled'} data-action="unlock-slot">
          Unlock Next Plot (◆ ${boostCost})
        </button>
      </div>
    `;
  }

  // Empty unlocked plot -> Place Building catalog (opens Construction BOM modal!)
  if (!plot.buildingType) {
    const bCats: Array<'All' | BuildingCategory> = ['All', 'Production', 'Sales', 'Research', 'Seasonal', 'Recreation', 'Other'];
    const query = draft.buildSearch.trim().toLowerCase();
    const filtered = BUILDING_LIST.filter((b) => {
      if (draft.buildCategory !== 'All' && b.category !== draft.buildCategory) return false;
      if (query) {
        const hay = `${b.name} ${b.description} ${b.category}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const cards =
      filtered.length === 0
        ? `<div class="muted" style="padding:14px;text-align:center;">No facilities match "${draft.buildSearch}".</div>`
        : filtered
            .map((b) => {
              const bd = getConstructionBreakdown(s, b.type, 1);
              const isBankLimit = b.type === 'bank' && s.plots.some((p) => p.buildingType === 'bank');
              return `
                <div class="sub-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div class="item-cell">
                      ${renderBuildingThumb(b, false)}
                      <div>
                        <div>${b.name} <span class="cat-pill">${b.category}</span></div>
                        <div style="font-size:11px;color:var(--text-2)">${bd.costUnits} CU · ${bd.buildDurationHours}h · Ref ${fmtMoney(bd.l1ReferenceValueUsd)}${b.hasAbundance ? ' · Abundance' : ''}</div>
                      </div>
                    </div>
                    <button class="btn btn-primary btn-sm" ${isBankLimit ? 'disabled' : ''} data-action="open-build-modal" data-plot="${plotIndex}" data-btype="${b.type}">
                      ${isBankLimit ? 'Limit 1' : 'Build…'}
                    </button>
                  </div>
                  <div style="font-size:12px;color:var(--text-1)">${b.description}</div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="panel-header">
        <div>
          <div class="panel-title">Plot #${plotIndex + 1} · Place Building</div>
          <div class="panel-sub">${BUILDING_LIST.length} facilities · Click Build… to inspect material BOM</div>
        </div>
      </div>
      <div class="filter-row">
        ${bCats.map((cat) => `<button class="btn btn-xs ${draft.buildCategory === cat ? 'btn-primary' : ''}" data-action="build-cat" data-cat="${cat}">${cat}</button>`).join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search 56 buildings..." value="${draft.buildSearch.replace(/"/g, '&quot;')}" data-draft="buildSearch" />
      <div class="scroll-list" style="max-height:430px;display:flex;flex-direction:column;gap:6px;">${cards}</div>
    `;
  }

  // Occupied building -> .panel-building header card + active job or production/retail cards
  const def = BUILDINGS[plot.buildingType];
  const displayName = plot.customName ?? def.name;
  const maxLvl = def.maxLevel ?? 100;
  const hourlyWage = getEffectiveHourlyWage(s, plot);
  const status: string = plot.construction
    ? plot.construction.kind
    : plot.production
    ? 'producing'
    : plot.retail
    ? 'selling'
    : 'idle';
  const robotCost = getRobotInstallCost(plot);

  let bodyHtml = '';
  if (plot.construction) {
    const cj = plot.construction;
    const pct = Math.min(100, Math.round((cj.hoursElapsed / Math.max(0.01, cj.hoursTotal)) * 100));
    const remHrs = Math.max(0, cj.hoursTotal - cj.hoursElapsed);
    const boostCost = Math.max(1, Math.ceil(remHrs * 2));
    bodyHtml = `
      <div class="sub-card highlight" style="text-align:center;">
        <div style="font-weight:700;">${cj.kind === 'upgrading' ? `Upgrading to Level ${cj.targetLevel}` : 'Under Construction'}</div>
        <div class="progress-track" style="height:12px;"><div class="progress-fill blue" id="insp-const-bar" style="width:${pct}%"></div></div>
        <div class="mono" style="font-size:13px;">Remaining: <strong id="insp-const-eta">${fmtRemainingHrs(remHrs)}</strong></div>
        <button class="btn-rush" ${s.simBoosts >= boostCost ? '' : 'disabled'} data-action="rush-job" data-plot="${plotIndex}">
          RUSH FINISH (◆ ${boostCost})
        </button>
      </div>
    `;
  } else if (def.isRetail) {
    bodyHtml = renderRetailPanel(s, plotIndex, draft, def);
  } else if (def.recipes.length === 0) {
    let bonusLine = def.description;
    if (def.speedBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.speedBonusPerLevel * plot.level * 100)}% company-wide production & retail speed (Total: +${Math.round(getRecreationSpeedBonus(s) * 100)}%).`;
    } else if (def.upkeepReductionPerLevel) {
      bonusLine = `Active Bonus: -${Math.round(def.upkeepReductionPerLevel * plot.level * 100)}% facility upkeep & accounting overhead (Total: -${Math.round(getBankUpkeepReduction(s) * 100)}%).`;
    } else if (def.execBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.execBonusPerLevel * plot.level * 100)}% executive effectiveness (Total: +${Math.round(getAcademyExecBonus(s) * 100)}%).`;
    }
    bodyHtml = `<div class="sub-card highlight"><div style="font-weight:700">Passive Facility Active</div><div style="font-size:13px">${bonusLine}</div></div>`;
  } else if (plot.production) {
    const ord = plot.production;
    const effSpeed = getEffectiveProductionSpeed(s, plot, ord.outputId);
    const pct = Math.min(
      100,
      Math.round(((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)) * 100)
    );
    const remBatches = Math.max(0, ord.batchesTotal - ord.batchesDone);
    const remHrs = Math.max(0, (remBatches * ord.hoursPerBatch - ord.hoursElapsed) / Math.max(0.1, effSpeed));
    const boostCost = Math.max(1, Math.ceil(remHrs * 1.5));
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(ord.outputId)}</span>
            <span>Producing ${RESOURCES[ord.outputId]?.name ?? ord.outputId}</span>
          </div>
          <span class="q-badge q${ord.quality}">${qualityStars(ord.quality)} Q${ord.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill" id="insp-prod-bar" style="width:${pct}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:12px;">
          <span>Batches: <strong class="mono" id="insp-prod-batches">${ord.batchesDone}/${ord.batchesTotal}</strong></span>
          <span>ETA: <strong class="mono" id="insp-prod-eta">${fmtRemainingHrs(remHrs)}</strong></span>
          <span>Cost/u: <strong class="mono">${fmtMoney(ord.unitCostEstimate)}</strong></span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px;">
          <button class="btn-rush" ${s.simBoosts >= boostCost ? '' : 'disabled'} data-action="rush-job" data-plot="${plotIndex}">
            RUSH FINISH (◆ ${boostCost})
          </button>
          <button class="btn btn-danger btn-sm" data-action="cancel-prod" data-plot="${plotIndex}">Cancel</button>
        </div>
      </div>
    `;
  } else {
    const maxQueueHrs = getMaxQueueHours(s.playerLevel);
    const isForest = plot.buildingType === 'forest_nursery';
    const specialNote = isForest
      ? `<div class="sub-card warn-card" style="font-size:11px;margin-bottom:6px;">Forest Nursery rule: Tree quality scales with production time without needing research patents!</div>`
      : plot.buildingType === 'general_contractor'
      ? `<div class="sub-card warn-card" style="font-size:11px;margin-bottom:6px;">General Contractor rule: Construction units consume 0.125× Bulldozer per unit — multiples of 8 avoid fractional waste.</div>`
      : plot.buildingType === 'launch_pad'
      ? `<div class="sub-card warn-card" style="font-size:11px;margin-bottom:6px;">Launch Pad rule: Max level 10, max queue 48h.</div>`
      : '';

    const recipesHtml = def.recipes
      .map((rec) => {
        const outDef = RESOURCES[rec.outputId];
        if (!outDef) return '';
        const maxQ = isForest ? 12 : (s.qualityUnlocks[rec.outputId] ?? 0);
        const useQ = Math.min(draft.prodQuality, maxQ);
        const effSpeed = getEffectiveProductionSpeed(s, plot, rec.outputId);
        const modPct = getItemSpeedModifierPct(s, rec.outputId);
        const batchHrsEff = rec.hoursPerBatch / Math.max(0.2, effSpeed);
        const maxByQueue = Math.max(1, Math.floor(maxQueueHrs / Math.max(0.05, batchHrsEff)));
        const batches = Math.max(1, Math.min(maxByQueue, draft.prodInputMode === 'hours' ? Math.max(1, Math.floor(draft.prodBatches / Math.max(0.05, batchHrsEff))) : draft.prodBatches));
        const totalOut = Math.round(rec.outputQty * plot.level * batches * 100) / 100;
        const aoMult = 1 + getEffectiveAoPct(s) / 100;
        const robotMult = plot.hasRobots ? 0.97 : 1.0;
        const wage = Math.round(rec.wageCostPerBatch * plot.level * batches * aoMult * robotMult * (1 + useQ * 0.06));
        const estHrs = batches * batchHrsEff;

        let canProduce = s.cash >= wage && estHrs <= maxQueueHrs + 0.05;
        const inpPills = rec.inputs
          .map((inp) => {
            const need = Math.max(1, Math.ceil(inp.qty * plot.level * batches));
            const have = getStockQty(s, inp.itemId, 0);
            if (have < need) canProduce = false;
            return `<span class="mono ${have >= need ? '' : 'neg'}" style="font-size:11px;font-weight:${have >= need ? 400 : 700};margin-right:8px;">${RESOURCES[inp.itemId]?.name ?? inp.itemId}: ${Math.floor(have)}/${need}</span>`;
          })
          .join('');

        return `
          <div class="well-production">
            <div class="description">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(rec.outputId)}</span>
                <span>${outDef.name}</span>
                <span class="q-badge q${useQ}">${qualityStars(useQ)}</span>
                ${modPct !== 0 ? `<span class="mod-chip ${modPct > 0 ? 'pos' : 'neg'}">${modPct > 0 ? '+' : ''}${modPct}% Event</span>` : ''}
              </div>
              <div style="font-size:11px;color:var(--text-2);">
                Rate: <strong class="mono">${((rec.outputQty / rec.hoursPerBatch) * plot.level * effSpeed).toFixed(1)} u/hr</strong> ·
                Wages: <strong class="mono">${fmtMoney(wage)}</strong> ·
                Duration: <strong class="mono">${estHrs.toFixed(1)}h</strong>
              </div>
              <div>${inpPills || `<span class="pos" style="font-size:11px;">No raw inputs required</span>`}</div>
            </div>
            <div class="action-button">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <button class="btn btn-xs" data-action="step-prod-q" data-delta="-1">−</button>
                <span class="q-badge q${useQ}">Q${useQ} ${useQ > 0 ? qualityStars(useQ) : ''}</span>
                <button class="btn btn-xs" data-action="step-prod-q" data-delta="1">+</button>
              </div>
              <div style="display:flex;gap:3px;justify-content:center;">
                <button class="btn btn-xs" data-action="set-prod-preset" data-mode="hours" data-val="24">24h</button>
                <button class="btn btn-xs" data-action="set-prod-preset" data-mode="hours" data-val="48">48h</button>
                <button class="btn btn-xs" data-action="set-prod-preset" data-mode="qty" data-val="${Math.min(20, maxByQueue)}">Max</button>
              </div>
              <button class="btn btn-primary btn-sm" ${canProduce ? '' : 'disabled'} data-action="start-prod" data-plot="${plotIndex}" data-recipe="${rec.id}" data-quality="${useQ}" data-batches="${batches}">
                Produce +${totalOut}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    bodyHtml = `
      ${specialNote}
      <div class="form-row">
        <div class="field">
          <label>${draft.prodInputMode === 'hours' ? 'Target Duration (Hours)' : 'Batch Count'}</label>
          <input type="number" min="1" max="48" value="${draft.prodBatches}" data-draft="prodBatches" />
        </div>
        <div class="field" style="max-width:110px;">
          <label>Input Mode</label>
          <select data-draft="prodInputMode">
            <option value="qty" ${draft.prodInputMode === 'qty' ? 'selected' : ''}>Batches</option>
            <option value="hours" ${draft.prodInputMode === 'hours' ? 'selected' : ''}>Hours</option>
          </select>
        </div>
        <div class="field" style="max-width:110px;">
          <label>Queue Limit</label>
          <div class="mono" style="padding:6px 0;font-size:12px;">${maxQueueHrs}h max</div>
        </div>
      </div>
      <div class="scroll-list" style="max-height:400px;display:flex;flex-direction:column;gap:8px;">${recipesHtml}</div>
    `;
  }

  return `
    <div class="panel-building">
      ${renderBuildingThumb(def, true)}
      <div class="panel-building-meta">
        <div class="panel-building-title-row">
          <span class="panel-title">${displayName}</span>
          <button class="btn btn-xs" data-action="open-rename-modal" data-plot="${plotIndex}" title="Rename building">✎</button>
          <span class="level-pill">Lv ${plot.level}</span>
          <span class="status-pill ${status}">${status}</span>
        </div>
        <div class="panel-sub" style="margin-top:3px;">
          Plot #${plotIndex + 1} · Wage: <span class="mono">${fmtMoney(hourlyWage)}/hr</span> · AO: <span class="mono">${getEffectiveAoPct(s).toFixed(1)}%</span>
          ${typeof plot.abundance === 'number' ? ` · Abundance: <strong class="mono ${plot.abundance >= 0.85 ? 'pos' : plot.abundance < 0.45 ? 'neg' : 'warn'}">${(plot.abundance * 100).toFixed(1)}%</strong>` : ''}
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
          <button class="btn btn-primary btn-sm" ${plot.construction || plot.level >= maxLvl ? 'disabled' : ''} data-action="open-upgrade-modal" data-plot="${plotIndex}">
            ${plot.level >= maxLvl ? 'Max Lv' : `Upgrade Lv.${plot.level + 1}…`}
          </button>
          ${def.eligibleForRobots ? `<button class="btn btn-sm ${plot.hasRobots ? 'btn-success' : ''}" data-action="toggle-robots" data-plot="${plotIndex}">${plot.hasRobots ? 'Robots ON (-3%)' : `Robots (${fmtMoney(robotCost)})`}</button>` : ''}
          <button class="btn btn-danger btn-sm" data-action="demolish" data-plot="${plotIndex}" title="Scrap and recover Q0 construction materials">Scrap</button>
        </div>
      </div>
    </div>
    ${bodyHtml}
  `;
}

function renderRetailPanel(s: GameState, plotIndex: number, draft: UiDraft, def: BuildingDef): string {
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
          <span class="q-badge q${r.quality}">${qualityStars(r.quality)} Q${r.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill amber" id="insp-retail-bar" style="width:${pct}%"></div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;">
          <div>Shelf Price: <strong class="mono pos">${fmtMoney(r.unitPrice)}</strong></div>
          <div>Sales Rate: <strong class="mono">${rate.toFixed(1)} u/hr</strong></div>
          <div>Sold: <strong class="mono" id="insp-retail-sold">${r.qtySold} / ${total}</strong></div>
          <div>Est. Remaining: <strong class="mono pos" id="insp-retail-rev">${fmtMoney(r.qtyRemaining * r.unitPrice)}</strong></div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="cancel-retail" data-plot="${plotIndex}">Recall Unsold Stock</button>
      </div>
    `;
  }

  const allowed = def.sellsItems;
  const retailLots = s.inventory.filter(
    (l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0
  );
  if (retailLots.length === 0) {
    return `
      <div class="sub-card">
        <div style="font-weight:700">No Matching Retail Stock</div>
        <div class="panel-sub">${def.name} sells: ${(allowed ?? []).slice(0, 6).map((id) => RESOURCES[id]?.name ?? id).join(', ')}.</div>
        <button class="btn btn-primary btn-sm" data-action="select-tab" data-tab="market">Open Exchange</button>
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
  const minP = Math.max(0.5, Math.round(spot * 0.75 * 100) / 100);
  const maxP = Math.round(spot * 1.65 * 100) / 100;
  const maxQty = Math.max(1, Math.floor(selectedLot.qty));
  const qty = Math.max(1, Math.min(maxQty, draft.retailQty));
  const price = Math.max(minP, Math.min(maxP, draft.retailPrice));
  const rate = estimateRetailUnitsPerHour(s, plot.level, selectedLot.itemId, selectedLot.quality, price);
  const margin = price - selectedLot.avgCost;

  return `
    <div class="sub-card">
      <div class="panel-sub">Phase: <strong>${ECONOMY_PHASE_META[s.economyPhase].label}</strong> · Retail Speed: <strong class="pos">${(getRetailSpeedMult(s) * 100).toFixed(0)}%</strong> · Margin Bonus: <strong class="pos">${((getRetailMarginBonus(s) - 1) * 100).toFixed(0)}%</strong></div>
      <div class="form-row">
        <div class="field">
          <label>Select Retail Lot</label>
          <select data-draft="retailItemKey">
            ${retailLots.map((l) => `<option value="${l.itemId}:${l.quality}" ${`${l.itemId}:${l.quality}` === draft.retailItemKey ? 'selected' : ''}>${RESOURCES[l.itemId].name} (Q${l.quality}) — ${l.qty}</option>`).join('')}
          </select>
        </div>
        <div class="field" style="max-width:100px;">
          <label>Quantity</label>
          <input type="number" min="1" max="${maxQty}" value="${qty}" data-draft="retailQty" />
        </div>
      </div>
      <div class="field">
        <label>Price: <strong class="mono pos">${fmtMoney(price)}</strong> (Spot ${fmtMoney(spot)} · Margin <span class="${margin >= 0 ? 'pos' : 'neg'}">${fmtMoney(margin)}/u</span>)</label>
        <input type="range" min="${minP}" max="${maxP}" step="${spot > 100 ? 1 : 0.05}" value="${price}" data-draft="retailPrice" />
      </div>
      <div style="display:flex;justify-content:space-between;font-size:12px;">
        <span>Est. Rate: <strong class="mono">${rate.toFixed(1)} u/hr</strong></span>
        <span>Projected: <strong class="mono pos">${fmtMoney(qty * price)}</strong></span>
      </div>
      <button class="btn btn-success" data-action="start-retail" data-plot="${plotIndex}">Stock Shelves &amp; Sell</button>
    </div>
  `;
}

// ---------- Tab 2: Warehouse (Q0-Q12 Card Grid + Inline Exchange Widget) ----------

function renderWarehouseTab(s: GameState, draft: UiDraft): string {
  const invVal = getInventoryValue(s);
  const query = draft.whSearch.trim().toLowerCase();

  type WhCardRow = { itemId: ResourceId; quality: number; qty: number; avgCost: number };
  const ownedRows: WhCardRow[] = s.inventory.filter((l) => {
    const def = RESOURCES[l.itemId];
    if (!def) return false;
    if (draft.whCategory !== 'all' && def.category !== draft.whCategory) return false;
    if (query && !def.name.toLowerCase().includes(query)) return false;
    return true;
  });

  let cardsData: WhCardRow[] = ownedRows;
  if (draft.whShowAll) {
    const ownedSet = new Set(ownedRows.map((r) => r.itemId));
    const missingRows = RESOURCE_LIST.filter((r) => {
      if (ownedSet.has(r.id)) return false;
      if (draft.whCategory !== 'all' && r.category !== draft.whCategory) return false;
      if (query && !r.name.toLowerCase().includes(query)) return false;
      return true;
    }).map((r) => ({ itemId: r.id, quality: 0, qty: 0, avgCost: 0 }));
    cardsData = [...ownedRows, ...missingRows];
  }

  const cardsHtml =
    cardsData.length === 0
      ? `<div class="muted" style="padding:20px;grid-column:1/-1;text-align:center;">No items match the current filter. Toggle "Show All" to browse all 153 commodities.</div>`
      : cardsData
          .map((row) => {
            const def = RESOURCES[row.itemId];
            const key = `${row.itemId}:${row.quality}`;
            const selected = draft.whSelectedKey === key;
            return `
              <div class="wh-card ${row.qty <= 0 ? 'empty' : ''} ${selected ? 'selected' : ''}" data-action="wh-select-card" data-key="${key}">
                <span class="quality-indicator">${qualityStars(row.quality)}</span>
                <img class="wh-card-img" src="${ITEM_ARTWORK_URL}/${encodeURIComponent(row.itemId)}.png" alt="${def.name}" loading="lazy" />
                <div class="wh-card-name">${def.name}</div>
                <div class="wh-card-qty">${row.qty > 0 ? row.qty.toLocaleString() : '0'}</div>
                <div class="wh-card-cost">${row.qty > 0 ? `${fmtMoney(row.avgCost)}/u` : `Spot ${fmtMoney(getSpotPrice(s, row.itemId, 0))}`}</div>
                <div class="wh-card-actions">
                  <button class="btn btn-xs btn-primary" data-action="wh-goto-market" data-item="${row.itemId}" title="Open on Exchange">⇄</button>
                  <button class="btn btn-xs" data-action="wh-goto-enc" data-item="${row.itemId}" title="Encyclopedia">?</button>
                </div>
              </div>
            `;
          })
          .join('');

  // Inline .warehouse-market widget for selected lot
  let inlineMarketHtml = '';
  if (draft.whSelectedKey) {
    const [selItem, selQStr] = draft.whSelectedKey.split(':');
    const selQ = Number(selQStr || 0);
    const def = RESOURCES[selItem];
    if (def) {
      const lotQty = getLotQty(s, selItem, selQ);
      const spot = getSpotPrice(s, selItem, selQ);
      const qty = Math.max(1, Math.min(Math.max(1, Math.floor(lotQty)), draft.whSellQty || 1));
      const price = draft.whSellPrice > 0 ? draft.whSellPrice : spot;
      const feeRate = getMarketFeeRate(s);
      const gross = qty * price;
      const fee = gross * feeRate;
      const trUnits = getTransportCost(selItem, qty, false);
      const trHave = Math.floor(getStockQty(s, 'transport', 0));
      inlineMarketHtml = `
        <div class="warehouse-market">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <div class="item-cell">
              <span class="item-ico item-ico-lg">${resourceIconSvg(selItem, 40)}</span>
              <div>
                <div style="font-size:15px;">${def.name} <span class="q-badge q${selQ}">${qualityStars(selQ)} Q${selQ}</span></div>
                <div class="panel-sub">Owned: <strong class="mono">${lotQty}</strong> · Spot: <strong class="mono">${fmtMoney(spot)}</strong> · Transport: <strong class="mono">${trUnits}</strong> (have ${trHave})</div>
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <div class="input-group">
                <input type="number" min="1" value="${qty}" data-draft="whSellQty" title="Quantity" />
                <input type="number" min="0.05" step="0.05" value="${price.toFixed(2)}" data-draft="whSellPrice" title="Unit Price" />
                <button class="btn btn-primary" ${lotQty >= qty ? '' : 'disabled'} data-action="wh-sell-exchange" data-item="${selItem}" data-quality="${selQ}">Sell on Exchange</button>
              </div>
              <button class="btn btn-amber" ${lotQty >= qty ? '' : 'disabled'} data-action="quick-b2b" data-item="${selItem}" data-quality="${selQ}" data-qty="${qty}">Send Contract</button>
            </div>
          </div>
          <div style="font-size:12px;color:var(--text-2);">
            Exchange Fee (${(feeRate * 100).toFixed(2)}%): <span class="mono neg">-${fmtMoney(fee)}</span> ·
            Est. Net Proceeds: <strong class="mono pos">${fmtMoney(Math.max(0, gross - fee))}</strong>
          </div>
        </div>
      `;
    }
  }

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Warehouse Inventory (Q0–Q12)</div>
          <div class="panel-sub">${s.inventory.length} Owned SKUs · Total Valuation: <strong class="mono pos">${fmtMoney(invVal)}</strong> · Transport Stock: <strong class="mono">${Math.floor(getStockQty(s, 'transport', 0))}</strong></div>
        </div>
        <button class="btn btn-sm ${draft.whShowAll ? 'btn-primary' : ''}" data-action="wh-toggle-show-all">
          ${draft.whShowAll ? 'Show All (On)' : 'Hide Unavailable'}
        </button>
      </div>
      <div class="filter-row">
        ${MARKET_CATS.map((c) => `<button class="btn btn-xs ${draft.whCategory === c.id ? 'btn-primary' : ''}" data-action="wh-cat" data-cat="${c.id}">${c.label}</button>`).join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search warehouse items..." value="${draft.whSearch.replace(/"/g, '&quot;')}" data-draft="whSearch" />
      <div class="warehouse-grid">${cardsHtml}</div>
      ${inlineMarketHtml}
    </section>
  `;
}

// ---------- Tab 3: Exchange / Market ----------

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
  const trNeed = getTransportCost(selId, qty, false);
  const pctChange = ((selEntry.price - selEntry.prevPrice) / Math.max(0.01, selEntry.prevPrice)) * 100;

  const listRows =
    items.length === 0
      ? `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px;">No commodities match "${draft.marketSearch}".</td></tr>`
      : items
          .map((r) => {
            const m = s.market[r.id];
            const chg = ((m.price - m.prevPrice) / Math.max(0.01, m.prevPrice)) * 100;
            const modPct = getItemSpeedModifierPct(s, r.id);
            const active = r.id === selId ? 'style="background:var(--soft-info-bg);cursor:pointer;"' : 'style="cursor:pointer;"';
            return `
              <tr ${active} data-action="select-market-item" data-item="${r.id}">
                <td>
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(r.id)}</span>
                    <span>${r.name}</span>
                    ${modPct !== 0 ? `<span class="mod-chip ${modPct > 0 ? 'pos' : 'neg'}">${modPct > 0 ? '+' : ''}${modPct}%</span>` : ''}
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
      (b, idx) =>
        `<div class="market-order">
          <span class="q-badge q${selQ}">${qualityStars(selQ)}</span>
          <span class="mono">${b.qty}</span>
          <span class="muted">${b.seller ?? `Buyer #${idx + 1}`}</span>
          <span class="mono pos"><strong>${fmtMoney(b.price * qualityMultiplier(selQ))}</strong></span>
        </div>`
    )
    .join('');

  const asksHtml = selEntry.asks
    .map(
      (a, idx) =>
        `<div class="market-order">
          <span class="q-badge q${selQ}">${qualityStars(selQ)}</span>
          <span class="mono">${a.qty}</span>
          <span class="muted">${a.seller ?? `Seller #${idx + 1}`}</span>
          <span class="mono neg"><strong>${fmtMoney(a.price * qualityMultiplier(selQ))}</strong></span>
        </div>`
    )
    .join('');

  const retailPreview = selDef.retailEligible
    ? (() => {
        const avgRetail = round2(unitPrice * 1.18 * getRetailMarginBonus(s));
        const revMinusWages = round2(avgRetail - Math.max(0.1, unitPrice * 0.08));
        const satLabel = s.economyPhase === 'boom' ? 'High Demand' : s.economyPhase === 'recession' ? 'Soft / Saturated' : 'Balanced';
        return `
          <div class="sub-card" style="margin-bottom:8px;flex-direction:row;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div><strong>Retail Preview:</strong> <span class="cat-pill">${satLabel}</span></div>
            <div class="mono" style="font-size:12px;">Avg Retail: <strong class="pos">${fmtMoney(avgRetail)}</strong> · Rev−Wages: <strong>${fmtMoney(revMinusWages)}/u</strong></div>
          </div>
        `;
      })()
    : '';

  return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Exchange / Market</div>
            <div class="panel-sub">${items.length} of ${RESOURCE_LIST.length} commodities</div>
          </div>
        </div>
        <div class="filter-row">
          ${MARKET_CATS.map((c) => `<button class="btn btn-xs ${draft.marketCategory === c.id ? 'btn-primary' : ''}" data-action="market-cat" data-cat="${c.id}">${c.label}</button>`).join('')}
        </div>
        <input type="text" class="search-input" placeholder="Search commodities..." value="${draft.marketSearch.replace(/"/g, '&quot;')}" data-draft="marketSearch" />
        <div class="table-wrap scroll-list" style="max-height:470px;">
          <table>
            <thead><tr><th>Commodity</th><th>Q0 Spot</th><th>1h Chg</th><th>Owned</th></tr></thead>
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
              <div class="panel-sub">Vol: <span class="mono">${selEntry.volume24h.toLocaleString()}</span> · Transport: <span class="mono">${selDef.transportPerUnit}/u</span> · Fee: <span class="mono">${(feeRate * 100).toFixed(2)}%</span></div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button class="btn btn-xs" data-action="wh-goto-enc" data-item="${selId}">Encyclopedia</button>
            <div style="text-align:right;">
              <div class="mono" style="font-size:17px;font-weight:700;">${fmtMoney(unitPrice)}</div>
              <div class="mono ${pctChange >= 0 ? 'pos' : 'neg'}" style="font-size:11px;">${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(2)}%</div>
            </div>
          </div>
        </div>

        ${retailPreview}

        <div class="sub-card" style="margin-bottom:8px;flex-direction:row;justify-content:space-between;align-items:center;">
          <span class="panel-sub">24h Price History (Q0 Base)</span>
          ${sparklineSvg(selEntry.history, pctChange >= 0)}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div class="sub-card" style="padding:0;overflow:hidden;">
            <div style="padding:6px 8px;font-size:11px;font-weight:700;background:var(--table-head-bg);color:var(--simco-green);border-bottom:1px solid var(--border);">ORDER BOOK BIDS</div>
            ${bidsHtml}
          </div>
          <div class="sub-card" style="padding:0;overflow:hidden;">
            <div style="padding:6px 8px;font-size:11px;font-weight:700;background:var(--table-head-bg);color:var(--danger-bg);border-bottom:1px solid var(--border);">ORDER BOOK ASKS</div>
            ${asksHtml}
          </div>
        </div>

        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              <label>Quality Tier (Q0–Q12)</label>
              <select data-action="select-market-quality">
                ${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${selQ === q ? 'selected' : ''}>Q${q} ${q > 0 ? qualityStars(q) : ''} (${fmtMoney(getSpotPrice(s, selId, q))}) · Owned ${getLotQty(s, selId, q)}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="max-width:110px;">
              <label>Trade Qty</label>
              <input type="number" min="1" max="5000" value="${qty}" data-draft="marketQty" />
            </div>
          </div>
          <div class="panel-sub" style="margin-bottom:6px;">Transport required to sell: <strong class="mono">${trNeed}</strong> units (owned: ${Math.floor(getStockQty(s, 'transport', 0))})</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-primary" ${s.cash >= buyTotal ? '' : 'disabled'} data-action="market-buy">Buy · ${fmtMoney(buyTotal)}</button>
            <button class="btn btn-amber" ${ownedQ >= qty ? '' : 'disabled'} data-action="market-sell">Sell · ${fmtMoney(sellTotal)}</button>
          </div>
        </div>
      </aside>
    </div>
  `;
}

// ---------- Tab 4: Headquarters (HQ) ----------

function renderHqTab(s: GameState, draft: UiDraft): string {
  const subTabs: Array<{ id: HqSubTab; label: string }> = [
    { id: 'overview', label: 'Overview & AO' },
    { id: 'accounting', label: 'Accounting' },
    { id: 'rd', label: 'R&D & Quality (Q0–Q12)' },
    { id: 'economy', label: 'Economy & Modifiers' },
  ];

  const tabsBar = `<div class="sub-tabs">${subTabs.map((t) => `<button class="sub-tab ${s.selectedHqSubTab === t.id ? 'active' : ''}" data-action="hq-sub" data-sub="${t.id}">${t.label}</button>`).join('')}</div>`;

  let body = '';
  if (s.selectedHqSubTab === 'overview') {
    const totalLvls = getTotalBuildingLevels(s);
    const baseAo = getBaseAoPct(s);
    const mgmtSkill = getEffectiveManagementSkill(s);
    const effAo = getEffectiveAoPct(s);
    const xpNeed = xpForNextLevel(s.playerLevel);
    body = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Company Value</div><div class="kpi-value pos">${fmtMoney(getCompanyValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Cash Balance</div><div class="kpi-value pos">${fmtMoney(s.cash)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Building Assets</div><div class="kpi-value">${fmtMoney(getBuildingValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Warehouse Value</div><div class="kpi-value">${fmtMoney(getInventoryValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Player Level</div><div class="kpi-value">Lv.${s.playerLevel} <span style="font-size:12px;color:var(--text-2)">(${s.playerXp}/${xpNeed} XP)</span></div></div>
        <div class="kpi-card"><div class="kpi-label">Max Queue Limit</div><div class="kpi-value">${getMaxQueueHours(s.playerLevel)}h</div></div>
      </div>

      <div class="split-2">
        <div class="sub-card">
          <div style="font-weight:700;font-size:14px;">Administration Overhead (AO) Breakdown</div>
          <div class="panel-sub">Formula: <span class="mono">baseAO = ((totalLevels − 1) / 170) × 100</span></div>
          <div style="display:flex;flex-direction:column;gap:5px;font-size:13px;">
            <div>Total Building Levels: <strong class="mono">${totalLvls}</strong></div>
            <div>Base AO: <strong class="mono">${baseAo.toFixed(2)}%</strong></div>
            <div>Effective Management Skill: <strong class="mono pos">${mgmtSkill.toFixed(1)}</strong> (diminishing returns above 60 / 80)</div>
            <div>Effective AO applied to wages: <strong class="mono ${effAo > 20 ? 'neg' : 'pos'}">${effAo.toFixed(2)}%</strong></div>
            <div>Average Salary Constant: <strong class="mono">$${AVERAGE_SALARY}/hr</strong></div>
          </div>
        </div>

        <div class="sub-card">
          <div style="font-weight:700;font-size:14px;">Company Settings</div>
          <div class="form-row">
            <div class="field">
              <label>Company Name</label>
              <input type="text" value="${(draft.companyNameDraft || s.companyName).replace(/"/g, '&quot;')}" data-draft="companyNameDraft" />
            </div>
            <button class="btn btn-primary btn-sm" data-action="save-company-name">Save Name</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" data-action="toggle-theme">Theme: ${s.theme === 'dark' ? 'Dark' : 'Light'}</button>
            <button class="btn btn-sm" data-action="switch-realm" data-realm="${s.realm === 0 ? 1 : 0}">Switch to Realm ${s.realm === 0 ? 1 : 0}</button>
          </div>
        </div>
      </div>
    `;
  } else if (s.selectedHqSubTab === 'accounting') {
    const a = s.accounting;
    const y = s.accountingYesterday;
    const revToday = a.retailRevenue + a.exchangeRevenue + a.contractRevenue;
    const expToday = a.wagesExpense + a.constructionLoss + a.marketFees + a.transportCosts + a.executiveSalaries + a.upkeepAndBondInterest + a.rdExpense;
    const revYest = y.retailRevenue + y.exchangeRevenue + y.contractRevenue;
    const expYest = y.wagesExpense + y.constructionLoss + y.marketFees + y.transportCosts + y.executiveSalaries + y.upkeepAndBondInterest + y.rdExpense;
    const rows: Array<[string, number, number, boolean]> = [
      ['Retail Revenue', a.retailRevenue, y.retailRevenue, true],
      ['Exchange Revenue', a.exchangeRevenue, y.exchangeRevenue, true],
      ['Contract Revenue', a.contractRevenue, y.contractRevenue, true],
      ['Worker Wages (upfront)', -a.wagesExpense, -y.wagesExpense, false],
      ['Construction Costs (L3+ loss / robots)', -a.constructionLoss, -y.constructionLoss, false],
      ['Exchange Market Fees', -a.marketFees, -y.marketFees, false],
      ['Transport Costs', -a.transportCosts, -y.transportCosts, false],
      ['Executive Salaries & Signing', -a.executiveSalaries, -y.executiveSalaries, false],
      ['Upkeep & Bond Interest', -a.upkeepAndBondInterest, -y.upkeepAndBondInterest, false],
      ['R&D Expense', -a.rdExpense, -y.rdExpense, false],
    ];
    body = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Line Item</th><th>Today (Day ${s.day})</th><th>Yesterday</th></tr></thead>
          <tbody>
            ${rows.map(([label, t, yt, isRev]) => `<tr><td>${label}</td><td class="mono ${isRev ? 'pos' : t < 0 ? 'neg' : ''}">${fmtMoney(t)}</td><td class="mono muted">${fmtMoney(yt)}</td></tr>`).join('')}
            <tr style="font-weight:700;background:var(--well-bg);">
              <td>Net Operating Income</td>
              <td class="mono ${revToday - expToday >= 0 ? 'pos' : 'neg'}">${fmtMoney(revToday - expToday)}</td>
              <td class="mono ${revYest - expYest >= 0 ? 'pos' : 'neg'}">${fmtMoney(revYest - expYest)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  } else if (s.selectedHqSubTab === 'rd') {
    body = renderRdContent(s, draft);
  } else {
    const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
    body = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Current Economy</div><div class="kpi-value" style="color:${phaseMeta.color}">${phaseMeta.label}</div><div class="panel-sub">${phaseMeta.summary}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Realm</div><div class="kpi-value">Realm ${s.realm}</div><div class="panel-sub">${s.realm === 0 ? 'Magnates' : 'Entrepreneurs'}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Season</div><div class="kpi-value">${s.activeSeason.toUpperCase()}</div><div class="panel-sub">Seasonal market bonuses</div></div>
      </div>
      <div class="filter-row" style="margin-bottom:10px;">
        <button class="btn btn-sm ${s.realm === 0 ? 'btn-primary' : ''}" data-action="switch-realm" data-realm="0">Realm 0 Modifiers</button>
        <button class="btn btn-sm ${s.realm === 1 ? 'btn-primary' : ''}" data-action="switch-realm" data-realm="1">Realm 1 Modifiers</button>
      </div>
      <div class="split-2">
        <div class="sub-card">
          <div style="font-weight:700;margin-bottom:4px;">Active 21-Day Production Modifiers</div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Speed Mod</th><th>Until</th></tr></thead>
              <tbody>
                ${s.activeModifiers.map((m) => `<tr><td><div class="item-cell"><span class="item-ico">${resourceIconSvg(m.itemId)}</span><span>${m.itemName}</span></div></td><td><span class="mod-chip ${m.speedModifierPct > 0 ? 'pos' : 'neg'}">${m.speedModifierPct > 0 ? '+' : ''}${m.speedModifierPct}%</span></td><td class="mono muted">Day ${m.untilDay}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div class="sub-card">
            <div style="font-weight:700;margin-bottom:4px;">Seasonal Calendar Windows</div>
            ${SEASONAL_CALENDAR.map((sc) => `<div style="font-size:12px;display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid var(--border);"><span><strong>${sc.label}</strong> (${sc.market})${s.activeSeason === sc.id ? ' <span class="mod-chip pos">ACTIVE</span>' : ''}</span><span class="muted">${sc.items.map((id) => RESOURCES[id]?.name ?? id).join(', ')}</span></div>`).join('')}
          </div>
          <div class="sub-card">
            <div style="font-weight:700;margin-bottom:4px;">Daily &amp; Weekly UTC Ticks</div>
            ${UTC_TICKS_SCHEDULE.map((t) => `<div style="font-size:12px;padding:3px 0;border-bottom:1px solid var(--border);"><strong class="mono">${t.timeUtc}</strong> — ${t.event}</div>`).join('')}
          </div>
        </div>
      </div>
    `;
  }

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Headquarters — ${s.companyName}</div>
          <div class="panel-sub">AO, Accounting Income Statement, R&amp;D Quality Unlocks &amp; Economy Cycle</div>
        </div>
      </div>
      ${tabsBar}
      ${body}
    </section>
  `;
}

function renderRdContent(s: GameState, draft: UiDraft): string {
  const rpOwned = getTotalResearchPoints(s);
  const costMult = getRdCostMult(s);
  const speedMult = getRdSpeedMult(s);
  const activeHtml = s.activeResearch
    ? (() => {
        const ar = s.activeResearch;
        const pct = Math.min(100, Math.round((ar.hoursElapsed / ar.hoursTotal) * 100));
        return `<div class="sub-card highlight" style="margin-bottom:10px;"><div style="display:flex;justify-content:space-between;align-items:center;"><div class="item-cell"><span class="item-ico">${resourceIconSvg(ar.itemId, 24)}</span><span>Researching <strong>${RESOURCES[ar.itemId]?.name ?? ar.itemId}</strong> → <span class="q-badge q${ar.targetQuality}">Q${ar.targetQuality}</span></span></div><span class="mono pos">${pct}%</span></div><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`;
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
      const isMax = curQ >= 12;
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
            <div class="item-cell"><span class="item-ico">${resourceIconSvg(r.id)}</span><span>${r.name}</span></div>
            <span class="q-badge q${curQ}">${qualityStars(curQ)} Q${curQ}</span>
          </div>
          <div class="panel-sub">Value Mult: <strong class="mono pos">${(qualityMultiplier(curQ) * 100).toFixed(0)}%</strong></div>
          ${isMax ? `<button class="btn btn-xs" disabled>Max Q12</button>` : `<div style="font-size:11px;">Q${nextQ}: <span class="mono">${fmtMoney(cashCost)}</span> + ${rpCost} RP${missingRp > 0 ? ` (${fmtMoney(totalCashIfDirect)} buyout)` : ''}</div><button class="btn btn-xs btn-primary" ${canStart ? '' : 'disabled'} data-action="start-research" data-item="${r.id}">Research Q${nextQ}</button>`}
        </div>
      `;
    })
    .join('');

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
      <div class="panel-sub">CTO Speed: <strong class="mono pos">${(speedMult * 100).toFixed(0)}%</strong> · Research Points Owned: <strong class="mono">${rpOwned} RP</strong></div>
    </div>
    ${activeHtml}
    <div class="filter-row">${MARKET_CATS.filter((c) => c.id !== 'research').map((c) => `<button class="btn btn-xs ${draft.rdCategory === c.id ? 'btn-primary' : ''}" data-action="rd-cat" data-cat="${c.id}">${c.label}</button>`).join('')}</div>
    <input type="text" class="search-input" placeholder="Search products to research (Q0–Q12)..." value="${draft.rdSearch.replace(/"/g, '&quot;')}" data-draft="rdSearch" />
    <div class="grid-cards">${cards}</div>
  `;
}

// ---------- Tab 5: Contracts ----------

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
            const trNeed = isSellToAi ? getTransportCost(c.itemId, c.qty, true) : 0;
            const canFulfill = isSellToAi ? getLotQty(s, c.itemId, c.quality) >= c.qty : s.cash >= total;
            return `
              <div class="sub-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <div><strong>${partner.name}</strong> <span class="muted" style="font-size:11px;">${partner.reliability}% Rel.</span></div>
                  <span class="q-badge">${isSellToAi ? 'PARTNER BUYS' : 'PARTNER SELLS'}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
                  <div class="item-cell"><span class="item-ico">${resourceIconSvg(c.itemId)}</span><span>${c.qty} × ${RESOURCES[c.itemId]?.name ?? c.itemId} <span class="q-badge q${c.quality}">Q${c.quality}</span></span></div>
                  <div class="mono"><strong>${fmtMoney(c.unitPrice)}</strong>/u · <span class="${isSellToAi ? 'pos' : 'warn'}">${fmtMoney(total)}</span></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span class="panel-sub">${c.id} · ${Math.max(1, Math.round(c.expiresInHours))}h · 0% fee${trNeed > 0 ? ` · ${trNeed} tr (50% discount)` : ''}</span>
                  <div style="display:flex;gap:5px;">
                    <button class="btn btn-xs btn-primary" ${canFulfill ? '' : 'disabled'} data-action="accept-contract" data-id="${c.id}">${isSellToAi ? 'Deliver' : 'Buy'}</button>
                    <button class="btn btn-xs" data-action="decline-contract" data-id="${c.id}">Decline</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  const spotRef = getSpotPrice(s, draft.contractItem, draft.contractQuality);
  const acceptChance = estimateContractAcceptance(s, draft.contractPartner, draft.contractDirection, draft.contractItem, draft.contractQuality, draft.contractPrice);
  const totalOfferVal = draft.contractQty * draft.contractPrice;
  const canSend = draft.contractDirection === 'buy_from_player' ? getLotQty(s, draft.contractItem, draft.contractQuality) >= draft.contractQty : s.cash >= totalOfferVal;

  const groupedOptions = MARKET_CATS.filter((c) => c.id !== 'all')
    .map((cat) => {
      const catItems = RESOURCE_LIST.filter((r) => r.category === (cat.id as ResourceCategory));
      if (catItems.length === 0) return '';
      return `<optgroup label="${cat.label}">${catItems.map((r) => `<option value="${r.id}" ${draft.contractItem === r.id ? 'selected' : ''}>${r.name}</option>`).join('')}</optgroup>`;
    })
    .join('');

  return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div><div class="panel-title">Contracts (B2B Wholesale)</div><div class="panel-sub">0% exchange fee · 50% transport units required</div></div>
          <span class="q-badge">${incoming.length} Open</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${incomingHtml}</div>
        ${outgoing.length > 0 ? `<div style="margin-top:10px;font-weight:700;font-size:12px;">PENDING OUTGOING</div>${outgoing.map((c) => `<div class="sub-card" style="margin-top:4px;font-size:12px;"><strong>${c.id}</strong> — ${c.qty} × ${RESOURCES[c.itemId]?.name ?? c.itemId} @ ${fmtMoney(c.unitPrice)} (${Math.max(0.1, c.expiresInHours).toFixed(1)}h)</div>`).join('')}` : ''}
      </section>

      <aside class="panel">
        <div class="panel-header"><div class="panel-title">Send Outgoing Contract</div></div>
        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field"><label>Partner</label><select data-draft="contractPartner">${PARTNERS.map((p) => `<option value="${p.id}" ${draft.contractPartner === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></div>
            <div class="field"><label>Type</label><select data-draft="contractDirection"><option value="buy_from_player" ${draft.contractDirection === 'buy_from_player' ? 'selected' : ''}>Sell to Partner</option><option value="sell_to_player" ${draft.contractDirection === 'sell_to_player' ? 'selected' : ''}>Buy from Partner</option></select></div>
          </div>
          <div class="form-row">
            <div class="field"><label>Product</label><select data-draft="contractItem">${groupedOptions}</select></div>
            <div class="field" style="max-width:90px;"><label>Quality</label><select data-draft="contractQuality">${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${draft.contractQuality === q ? 'selected' : ''}>Q${q}</option>`).join('')}</select></div>
          </div>
          <div class="form-row">
            <div class="field"><label>Qty (Owned Q${draft.contractQuality}: ${getLotQty(s, draft.contractItem, draft.contractQuality)})</label><input type="number" min="1" value="${draft.contractQty}" data-draft="contractQty" /></div>
            <div class="field"><label>Price (Spot ${fmtMoney(spotRef)})</label><input type="number" min="0.05" step="0.05" value="${draft.contractPrice}" data-draft="contractPrice" /></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;"><span>Total: <strong class="mono">${fmtMoney(totalOfferVal)}</strong></span><span>Odds: <strong class="mono ${acceptChance >= 70 ? 'pos' : acceptChance >= 40 ? 'warn' : 'neg'}">${acceptChance}%</strong></span></div>
          <button class="btn btn-primary" ${canSend ? '' : 'disabled'} data-action="send-contract">Send Contract Offer</button>
        </div>
        ${s.contractHistory.length > 0 ? `<div class="table-wrap" style="margin-top:10px;"><table><thead><tr><th>ID</th><th>Item</th><th>Terms</th><th>Status</th></tr></thead><tbody>${s.contractHistory.slice(0, 6).map((c) => `<tr><td class="mono">${c.id}</td><td>${RESOURCES[c.itemId]?.name ?? c.itemId} Q${c.quality}</td><td class="mono">${c.qty} @ ${fmtMoney(c.unitPrice)}</td><td><span class="q-badge">${c.status}</span></td></tr>`).join('')}</tbody></table></div>` : ''}
      </aside>
    </div>
  `;
}

// ---------- Tab 6: Executives / Board ----------

function renderExecutivesTab(s: GameState): string {
  const roles: ExecutiveRole[] = ['COO', 'CFO', 'CMO', 'CTO'];
  const slotsHtml = roles
    .map((role) => {
      const meta = ROLE_META[role];
      const ex = s.executives[role];
      if (!ex) {
        return `<div class="sub-card" style="border-style:dashed;"><div style="display:flex;justify-content:space-between;"><strong style="color:${meta.color}">${role}</strong><span class="muted">VACANT</span></div><div style="font-size:12px;font-weight:700">${meta.title}</div><div class="panel-sub">${meta.shortEffect}</div></div>`;
      }
      return `
        <div class="sub-card highlight">
          <div style="display:flex;justify-content:space-between;"><strong style="color:${meta.color}">${role} · ${ex.name}</strong><span class="q-badge">Lv.${ex.skill}</span></div>
          <div class="panel-sub">${meta.shortEffect} · Days: ${ex.daysEmployed ?? 0} · XP: ${ex.xp ?? 0}/100</div>
          <div style="display:flex;justify-content:space-between;align-items:center;"><span class="mono warn" style="font-size:12px;">${fmtMoney(ex.dailySalary)}/day (paid 04:00 UTC)</span><button class="btn btn-xs btn-danger" data-action="dismiss-exec" data-role="${role}">Dismiss</button></div>
        </div>
      `;
    })
    .join('');

  const candsHtml = s.candidates
    .map((c) => {
      const meta = ROLE_META[c.role];
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;"><strong>${c.name}</strong><span class="q-badge">${c.role} · Lv.${c.skill}</span></div>
          <div class="panel-sub">${c.bio}</div>
          <div style="font-size:11px;color:${meta.color}">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;"><span class="mono" style="font-size:12px;">${fmtMoney(c.dailySalary)}/day</span><button class="btn btn-xs btn-primary" ${s.cash >= c.hireCost ? '' : 'disabled'} data-action="hire-exec" data-id="${c.id}">Hire ${fmtMoney(c.hireCost)}</button></div>
        </div>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <div class="panel-header"><div><div class="panel-title">Executives / Board</div><div class="panel-sub">Effective Management Skill reduces Administration Overhead (AO) · Paid daily at 04:00 UTC</div></div></div>
      <div class="grid-cards">${slotsHtml}</div>
    </section>
    <section class="panel">
      <div class="panel-header"><div class="panel-title">Recruitment Pool</div><button class="btn btn-sm" ${s.cash >= 1500 ? '' : 'disabled'} data-action="refresh-candidates">Refresh Pool ($1,500)</button></div>
      <div class="grid-cards">${candsHtml}</div>
    </section>
  `;
}

// ---------- Tab 7: Encyclopedia ----------

function renderEncyclopediaTab(s: GameState, draft: UiDraft): string {
  const query = draft.encSearch.trim().toLowerCase();
  const content =
    draft.encMode === 'items'
      ? RESOURCE_LIST.filter((r) => {
          if (draft.encCategory !== 'all' && r.category !== draft.encCategory) return false;
          if (query && !r.name.toLowerCase().includes(query) && !r.category.includes(query)) return false;
          return true;
        })
          .map((r) => {
            const modPct = getItemSpeedModifierPct(s, r.id);
            const producer = BUILDING_LIST.find((b) => b.recipes.some((rec) => rec.outputId === r.id));
            return `
              <div class="sub-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <div class="item-cell"><span class="item-ico">${resourceIconSvg(r.id)}</span><div><div>${r.name}</div><div class="panel-sub">${r.category} · Tr ${r.transportPerUnit}</div></div></div>
                  ${modPct !== 0 ? `<span class="mod-chip ${modPct > 0 ? 'pos' : 'neg'}">${modPct > 0 ? '+' : ''}${modPct}%</span>` : ''}
                </div>
                <div class="panel-sub">Spot: <strong class="mono">${fmtMoney(getSpotPrice(s, r.id, 0))}</strong> · Built in: <strong>${producer?.name ?? '—'}</strong></div>
                <div style="display:flex;gap:4px;">
                  <button class="btn btn-xs btn-primary" data-action="wh-goto-market" data-item="${r.id}">Exchange</button>
                  ${r.category !== 'research' ? `<button class="btn btn-xs" data-action="jump-rd-search" data-item="${r.name}">R&amp;D</button>` : ''}
                </div>
              </div>
            `;
          })
          .join('')
      : BUILDING_LIST.filter((b) => !query || b.name.toLowerCase().includes(query) || b.category.toLowerCase().includes(query))
          .map((b) => {
            const bd = getConstructionBreakdown(s, b.type, 1);
            const ab = ABUNDANCE_SPECS[b.type];
            return `
              <div class="sub-card">
                <div class="item-cell">${renderBuildingThumb(b, false)}<div><div>${b.name} <span class="cat-pill">${b.category}</span></div><div class="panel-sub">${bd.costUnits} CU · ${bd.buildDurationHours}h · $${(b.wagePerHr ?? 0).toFixed(0)}/hr</div></div></div>
                <div class="panel-sub">${b.description}</div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                  <span class="q-badge">Ref ${fmtMoney(bd.l1ReferenceValueUsd)}</span>
                  ${b.eligibleForRobots ? `<span class="mod-chip pos">Robots</span>` : ''}
                  ${b.hasAbundance ? `<span class="mod-chip neg">Abundance (${ab?.prospectingHrs ?? 4}h)</span>` : ''}
                </div>
              </div>
            `;
          })
          .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div><div class="panel-title">Encyclopedia</div><div class="panel-sub">${RESOURCE_LIST.length} Commodities · ${BUILDING_LIST.length} Facilities · Full formulas &amp; recipes</div></div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm ${draft.encMode === 'items' ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="items">Items (${RESOURCE_LIST.length})</button>
          <button class="btn btn-sm ${draft.encMode === 'buildings' ? 'btn-primary' : ''}" data-action="enc-mode" data-mode="buildings">Buildings (${BUILDING_LIST.length})</button>
        </div>
      </div>
      ${draft.encMode === 'items' ? `<div class="filter-row">${MARKET_CATS.map((c) => `<button class="btn btn-xs ${draft.encCategory === c.id ? 'btn-primary' : ''}" data-action="enc-cat" data-cat="${c.id}">${c.label}</button>`).join('')}</div>` : ''}
      <input type="text" class="search-input" placeholder="Search encyclopedia..." value="${draft.encSearch.replace(/"/g, '&quot;')}" data-draft="encSearch" />
      <div class="grid-cards">${content}</div>
    </section>
  `;
}

// ---------- Tab 8: Chat / News ----------

function renderChatTab(s: GameState): string {
  const feed = s.newsFeed
    .map(
      (n) => `
      <div class="sub-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${n.title}</strong>
          <span class="cat-pill">${n.tag} · D${n.day} ${String(n.hour).padStart(2, '0')}:00</span>
        </div>
        <div style="font-size:13px;color:var(--text-1);">${n.body}</div>
      </div>
    `
    )
    .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div><div class="panel-title">Company Times &amp; Market News</div><div class="panel-sub">Economy phase announcements, weekly newspaper (Thu 16:00 UTC) &amp; board events</div></div>
        <button class="btn btn-sm" data-action="mark-news-read">Mark All Read</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">${feed}</div>
    </section>
  `;
}

// ---------- Centered Construction Material & Rename Modals ----------

export function renderModal(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const m = draft.modal;
  if (!m) {
    if (lastModalKey !== 'none') {
      el.classList.add('hidden');
      el.innerHTML = '';
      lastModalKey = 'none';
    }
    return;
  }

  const key = `${m.kind}:${m.plotIndex}:${m.buildingType ?? ''}:${m.targetLevel ?? ''}:${Math.floor(s.cash)}:${Math.floor(getStockQty(s, 'reinforced_concrete'))}:${Math.floor(getStockQty(s, 'bricks'))}:${Math.floor(getStockQty(s, 'planks'))}:${Math.floor(getStockQty(s, 'construction_units'))}`;
  if (key === lastModalKey) return;
  lastModalKey = key;

  el.classList.remove('hidden');

  if (m.kind === 'rename') {
    const plot = s.plots[m.plotIndex];
    const def = plot?.buildingType ? BUILDINGS[plot.buildingType] : undefined;
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true">
        <div class="modal-header">
          <strong>Rename ${def?.name ?? 'Building'} (Plot #${m.plotIndex + 1})</strong>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          <div class="field">
            <label>Custom Facility Name</label>
            <input type="text" maxlength="28" value="${draft.renameValue.replace(/"/g, '&quot;')}" data-draft="renameValue" />
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Cancel</button>
          <button class="btn btn-primary" data-action="confirm-rename">Save Name</button>
        </div>
      </div>
    `;
    return;
  }

  const btype = m.buildingType ?? '';
  const def = BUILDINGS[btype];
  if (!def) {
    el.classList.add('hidden');
    return;
  }
  const targetLvl = m.targetLevel ?? 1;
  const bd = getConstructionBreakdown(s, btype, targetLvl);
  const hasAll = bd.missingCostUsd <= 0;
  const canBuyMissing = s.cash >= bd.missingCostUsd;

  const matRows = bd.missingItems
    .map(
      (mi) => `
      <div class="const-mat-row ${mi.missing > 0 ? 'missing' : ''}">
        <div class="item-cell">
          <span class="item-ico">${resourceIconSvg(mi.itemId)}</span>
          <span>${mi.name}</span>
        </div>
        <div class="mono">${mi.have.toLocaleString()} / ${mi.need.toLocaleString()}${mi.missing > 0 ? ` (Buy +${mi.missing}: ${fmtMoney(mi.estCost)})` : ' ✓'}</div>
      </div>
    `
    )
    .join('');

  el.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true">
      <div class="modal-header">
        <div class="item-cell">
          ${renderBuildingThumb(def, false)}
          <div>
            <strong>${m.isUpgrade ? `Upgrade ${def.name} → Level ${targetLvl}` : `Build ${def.name} (Plot #${m.plotIndex + 1})`}</strong>
            <div class="panel-sub">${bd.costUnits} Cost Units × ${bd.upgradeMultiplier}x multiplier</div>
          </div>
        </div>
        <button class="btn btn-xs" data-action="close-modal">✕</button>
      </div>
      <div class="modal-body">
        <div>
          <div style="font-size:12px;font-weight:700;margin-bottom:4px;">Required Construction Materials (Q0)</div>
          <div class="sub-card" style="padding:4px 8px;">${matRows}</div>
        </div>
        <div class="kpi-grid" style="margin-bottom:0;">
          <div class="kpi-card"><div class="kpi-label">Est. Market Cost</div><div class="kpi-value" style="font-size:15px;">${fmtMoney(bd.marketCostUsd)}</div></div>
          <div class="kpi-card"><div class="kpi-label">L1 Ref. Value</div><div class="kpi-value" style="font-size:15px;">${fmtMoney(bd.l1ReferenceValueUsd)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Build Time</div><div class="kpi-value" style="font-size:15px;">${bd.buildDurationHours}h</div></div>
          <div class="kpi-card"><div class="kpi-label">Base Wages/hr</div><div class="kpi-value" style="font-size:15px;">${fmtMoney(bd.hourlyWage)}</div></div>
        </div>
        <div style="font-size:12px;">
          Ref. Cost Delta: <strong class="mono ${bd.refDeltaUsd <= 0 ? 'pos' : 'neg'}">${bd.refDeltaUsd >= 0 ? '+' : ''}${fmtMoney(bd.refDeltaUsd)}</strong>
          ${m.isUpgrade && targetLvl >= 3 ? ` · <span class="neg">Immediate Income Statement Loss: ${fmtMoney(bd.incomeStatementLoss)}</span>` : ` · <span class="pos">0 reference value loss (L1/L2 rule)</span>`}
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" data-action="close-modal">Cancel</button>
        ${
          hasAll
            ? `<button class="btn btn-success" data-action="confirm-build" data-buy-missing="0">${m.isUpgrade ? `Start Upgrade (${bd.buildDurationHours}h)` : `Start Construction (${bd.buildDurationHours}h)`}</button>`
            : `<button class="btn btn-primary" ${canBuyMissing ? '' : 'disabled'} data-action="confirm-build" data-buy-missing="1">Buy Missing (${fmtMoney(bd.missingCostUsd)}) &amp; ${m.isUpgrade ? 'Upgrade' : 'Build'}</button>`
        }
      </div>
    </div>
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
      el.innerHTML = renderWarehouseTab(s, draft);
      break;
    case 'market':
      el.innerHTML = renderMarketTab(s, draft);
      break;
    case 'hq':
      el.innerHTML = renderHqTab(s, draft);
      break;
    case 'contracts':
      el.innerHTML = renderContractsTab(s, draft);
      break;
    case 'executives':
      el.innerHTML = renderExecutivesTab(s);
      break;
    case 'encyclopedia':
      el.innerHTML = renderEncyclopediaTab(s, draft);
      break;
    case 'chat':
      el.innerHTML = renderChatTab(s);
      break;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
