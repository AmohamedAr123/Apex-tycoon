import {
  createNewSlotId,
  exportSaveJson,
  getSlotStorageKey,
  loadSlotRegistry,
  loadState,
  parseImportedSaveJson,
  registerAutoSave,
  removeSlot,
  saveState,
  setActiveSlot,
  setStorageWarningHandler,
  upsertSlotMeta,
} from './platform';
import { AiRivalController } from './ai/controller';
import { applyRoster200Overrides, getRoster200 } from './ai/roster200';
import { routeRoomMessage } from './ai/roomRouter';
import {
  initAudioAssets,
  isMusicMuted,
  isMuted,
  playSfx,
  toggleMusicMute,
  toggleMute,
  unlockAndStartBgm,
} from './audio';
import { startBackgroundCanvas } from './canvasBg';
import {
  AUCTIONS_LOCKED,
  acceptIncomingContract,
  addPriceAlert,
  advanceGameTime,
  applyGraphicsPreset,
  buyBondFromListing,
  buyNowAuction,
  buyNpcBond,
  callIssuedBond,
  cancelExchangeOrder,
  cancelOutgoingContract,
  cancelProduction,
  cancelQueuedProduction,
  cancelRetail,
  chooseLevelUpSpeedBonus,
  commitGovOrder,
  constructBuilding,
  createInitialState,
  createStandingOrder,
  declineContract,
  deleteContractTemplate,
  deletePriceAlert,
  deleteStandingOrder,
  deliverSalesOfficeOrder,
  demolishBuilding,
  dismissApprentice,
  dismissExecutive,
  dismissOfflineSummary,
  exchangeSimBoostsForCash,
  fulfillGovOrder,
  getCompanyValue,
  getEffectiveAoPct,
  getLotQty,
  getNetWorth,
  getProductionSpeedMult,
  getSpotPrice,
  hireApprentice,
  hireExecutive,
  hydrateState,
  installRobots,
  issueBond,
  listBuildingForAuction,
  marketBuy,
  marketSell,
  moveBuilding,
  placeAuctionBid,
  placeExchangeBuyOrder,
  placeFromRepositionQueue,
  poachExecutive,
  postChatMessage,
  promoteApprenticeToExec,
  realignLevelUpSpeedBonuses,
  reconstructRestaurantStyle,
  refreshCandidates,
  rejectSalesOfficeOrder,
  removeRobots,
  renameBuilding,
  reorderPlot,
  resendContractTemplate,
  resetGameSettings,
  resolveExecutiveStrike,
  respondToCompetingOffer,
  restockMissingProductionInputs,
  rollPatents,
  rushPlotJob,
  saveContractTemplate,
  sellHeldBond,
  sendOutgoingContract,
  sendPartnerDm,
  setCampusZoneLabel,
  startProduction,
  startQualityResearch,
  startRestaurantCycle,
  startRetail,
  startSalesOfficeSearch,
  stepSimulation,
  switchRealm,
  syncRealTimeClock,
  toggleAiMaster,
  toggleAiRival,
  toggleInventoryLock,
  toggleDevMode,
  toggleLotBlocked,
  toggleLotLocked,
  toggleLotShowcase,
  togglePriceAlert,
  toggleRecreationAutoRenew,
  toggleRobots,
  toggleStandingOrder,
  trainApprentice,
  trainExecutive,
  unlockExtraStaffSlot,
  unlockPlotWithBoosts,
  unlockSimilarAuctions,
  updateAiModelSettings,
  updateCompanyProfile,
  updateGameSetting,
  upgradeBuilding,
  getConstructionBreakdown,
  withdrawAuctionBid,
  type SimCallbacks,
} from './sim/engine';
import type { AiPlannerModel, AiThinkingLevel } from './ai/types';
import type {
  ActivityToast,
  BuildingCategory,
  BuildingType,
  ContractDirection,
  CreditRating,
  ExecutiveRole,
  ExecutiveSkills,
  GameState,
  HqSubTab,
  RealmId,
  ResourceId,
  TabId,
} from './types';
import { BUILDINGS, MAX_BUILDING_PLOTS, RESOURCES, itemSupportsQuality, sanitizeItemQuality } from './data/catalog';
import { openItemPickerForButton } from './ui/itemPicker';
import {
  buildCompetitorViewState,
  createInitialDraft,
  renderDrawer,
  renderModal,
  renderNavbar,
  renderOnboarding,
  renderTopbar,
  renderWorkspace,
  resetRenderCaches,
  type UiDraft,
} from './ui/render';
import { computeMobileProdCalc, isMobileMode, renderMobileProdGoRowHtml } from './ui/mobile';
import { computeMobileMarketAction } from './ui/mobileViews';
import { createCampusMapController, preloadCampusAssets } from './ui/campusMap';
import { openEncBuildingInDraft, openEncItemInDraft } from './ui/wiki';
import {
  createAiLabState,
  hydrateAiLabState,
  refreshAiLabStatus,
  exportBatchTraceAsJson,
  runAiLabBatch10,
  runAiLabExperiment,
  runAiLabQuickDm,
  runAiLabRouteTestOnly,
  runAiLabSmokeTest,
  serializeAiLabState,
  type AiLabCondition,
  type AiLabDmRouteMode,
  type AiLabMode,
} from './ui/aiLab';
import {
  clearCompanyEventLog,
  clearLiveExchangeLog,
  getLiveExchangeState,
  resetLiveExchangeState,
  runAll200CompaniesNow,
  runCompanyCancelStaleOrders,
  runCompanyLearningStep,
  runCompanyProduceConsume,
  runCompanyTryBuyDeficit,
  runCompanyTrySellSurplus,
  runPriceDiscoveryTick,
  runRetailConsumerDrain,
  simulateDemandSpike,
  simulateSupplyDump,
  stepLiveExchangeHours,
  tickLiveExchangeHour,
  type LiveExchangeEventType,
  type LiveTriggerResult,
} from './sim/liveExchange';
import {
  buildExchangeLabExportPayload,
  ensureChartVisibleQualities,
  getActiveBookQualitiesForItem,
  getFilteredCompanyEvents,
  getFilteredExchangeLogs,
  type ExchangeChartRange,
  type ExchangeLabView,
} from './ui/exchangeLab';
import { createDefaultSimulatorState, type SimModuleId, type SimulatorUiState } from './ui/simulator';

let activeSlotId = loadSlotRegistry().activeSlotId;
const SAVE_KEY = () => getSlotStorageKey(activeSlotId);

let state: GameState = createInitialState();
let hasSavedRun = false;
const draft = createInitialDraft();
let toasts: ActivityToast[] = [];
let toastSeq = 1;
let uiDirty = true;
let lastUiRender = 0;

function resetOrHydrateAiLab(saved?: unknown): void {
  const prevStatus = draft.aiLab.status;
  draft.aiLab = createAiLabState();
  draft.aiLab.status = prevStatus;
  if (saved) hydrateAiLabState(draft.aiLab, saved);
}

function persistActiveSave(): void {
  state.aiLabSave = serializeAiLabState(draft.aiLab);
  const reg = loadSlotRegistry();
  const existing = reg.slots.find((sl) => sl.id === activeSlotId);
  upsertSlotMeta({
    id: activeSlotId,
    label: existing?.label ?? activeSlotId,
    companyName: state.companyName,
    day: state.day,
    cash: Math.round(state.cash),
    netWorth: Math.round(getNetWorth(state)),
    updatedAtMs: Date.now(),
  });
  void saveState(SAVE_KEY(), state);
}

const aiController = new AiRivalController(
  () => state,
  () => {
    draft.aiServerConfigured = aiController.serverStatus.configured;
    draft.aiLab.status = aiController.serverStatus;
    uiDirty = true;
    renderAll(true);
    persistActiveSave();
  },
  (text, tone) => pushToast(text, tone)
);

let lastRestockConfirmKey: string | null = null;
let lastRestockConfirmAt = 0;

const bgCanvas = document.getElementById('bg-canvas') as HTMLCanvasElement;
const titleScreen = document.getElementById('title-screen') as HTMLElement;
const appEl = document.getElementById('app') as HTMLElement;
const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
const btnContinue = document.getElementById('btn-continue') as HTMLButtonElement;
const topbarEl = document.getElementById('topbar') as HTMLElement;
const navbarEl = document.getElementById('navbar') as HTMLElement;
const onboardingEl = document.getElementById('onboarding') as HTMLElement;
const workspaceEl = document.getElementById('workspace') as HTMLElement;
const drawerRootEl = document.getElementById('drawer-root') as HTMLElement;
const modalRootEl = document.getElementById('modal-root') as HTMLElement;
const toastStackEl = document.getElementById('toast-stack') as HTMLElement;
const metaThemeEl = document.getElementById('meta-theme-color') as HTMLMetaElement | null;

const campusMap = createCampusMapController(
  (plotIndex) => {
    if (state.screen !== 'playing') return;
    unlockAndStartBgm();
    if (draft.viewingCompanyId) {
      draft.viewingCompanyPlot = plotIndex;
    } else {
      state.selectedPlot = plotIndex;
      draft.showBuildingMore = false;
      draft.selectedRecipeId = null;
      if (isMobileMode(state)) {
        draft.mobileInspectorOpen = true;
        draft.mobileSelectedRecipeId = null;
        draft.mobileProdQty = '';
      }
    }
    playSfx('click');
    uiDirty = true;
    renderAll(true);
    syncWindowGame();
  },
  (fromPlot, toPlot) => {
    if (state.screen !== 'playing' || draft.viewingCompanyId) return;
    if (reorderPlot(state, fromPlot, toPlot, simCallbacks)) {
      state.selectedPlot = toPlot;
      persistActiveSave();
      uiDirty = true;
      renderAll(true);
      syncWindowGame();
    }
  }
);

function applyTheme(): void {
  const theme = state.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-mobile-mode', isMobileMode(state) ? 'true' : 'false');
  if (metaThemeEl) {
    metaThemeEl.setAttribute('content', '#262626');
  }
}

function pushToast(text: string, tone: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
  toasts.push({ id: toastSeq++, text, tone, ttl: 4.5 });
  if (toasts.length > 4) toasts.shift();
  renderToasts();
}

function renderToasts(): void {
  toastStackEl.innerHTML = toasts
    .map((t) => `<div class="toast ${t.tone}">${t.text}</div>`)
    .join('');
}

const simCallbacks: SimCallbacks = {
  onToast: (text, tone) => pushToast(text, tone),
  onSfx: (sfx) => playSfx(sfx),
  onAiTrigger: (companyId, event, context) => aiController.enqueue(companyId, event, context),
  onOfflineAiWakeup: (eventsByCompany, elapsedSec) => aiController.handleOfflineWakeup(eventsByCompany, elapsedSec),
};

function syncWindowGame(): void {
  const compVal = getCompanyValue(state);
  const netWorth = getNetWorth(state);
  window.game = {
    state: {
      screen: state.screen,
      score: Math.round(netWorth),
      lives: 1,
      cash: Math.round(state.cash),
      companyValue: compVal,
      netWorth,
      day: state.day,
      hour: Math.round(state.hour * 10) / 10,
      speed: state.speed,
      tab: state.selectedTab,
      economyPhase: state.economyPhase,
      activeSeason: state.activeSeason,
      playerLevel: state.playerLevel,
      player: { x: state.selectedPlot, y: 0 },
    },
    sim(seconds: number) {
      const steps = Math.max(1, Math.ceil(seconds / 0.25));
      const dt = seconds / steps;
      for (let i = 0; i < steps; i++) {
        stepSimulation(state, dt);
      }
      uiDirty = true;
      renderAll(true);
      syncWindowGame();
    },
    pause() {
      // Locked at 1x real-time UTC
      state.speed = 1;
    },
    resume() {
      state.speed = 1;
      syncRealTimeClock(state, simCallbacks);
      uiDirty = true;
      renderAll(true);
    },
    selectTab(tab: TabId) {
      state.selectedTab = tab;
      uiDirty = true;
      renderAll(true);
    },
  };
}

function isUserEditingInput(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const inWorkspaceOrModal = workspaceEl.contains(active) || modalRootEl.contains(active);
  return (
    inWorkspaceOrModal &&
    (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')
  );
}

function renderAll(forceWorkspace = false): void {
  applyTheme();
  if (state.screen !== 'playing') return;
  renderTopbar(topbarEl, state, isMuted(), isMusicMuted(), draft.timeSkipInput);
  renderDrawer(drawerRootEl, state, draft, isMuted(), isMusicMuted());
  renderNavbar(navbarEl, state);
  renderOnboarding(onboardingEl, state);
  if (forceWorkspace || !isUserEditingInput()) {
    renderWorkspace(workspaceEl, state, draft);
  }
  renderModal(modalRootEl, state, draft);
  const showMirrorMap = Boolean(draft.viewingCompanyId && draft.viewingCompanyTab === 'map');
  if (showMirrorMap || (!draft.viewingCompanyId && state.selectedTab === 'map')) {
    const campusCanvas = workspaceEl.querySelector('#campus-canvas') as HTMLCanvasElement | null;
    if (campusCanvas) {
      campusMap.mount(campusCanvas);
      const mapState = showMirrorMap
        ? buildCompetitorViewState(state, draft.viewingCompanyId!, draft.viewingCompanyPlot)
        : state;
      campusMap.updateState(mapState);
    }
  } else {
    campusMap.unmount();
  }
  uiDirty = false;
}

function renderExchangeLabFast(): void {
  if (state.screen !== 'playing' || state.selectedTab !== 'exchange_lab') {
    renderAll(true);
    return;
  }
  renderWorkspace(workspaceEl, state, draft);
  uiDirty = false;
}

function enterGame(resumeExisting: boolean): void {
  unlockAndStartBgm();
  playSfx('click');
  if (!resumeExisting) {
    state = createInitialState();
    resetOrHydrateAiLab();
    draft.modal = null;
  }
  draft.drawerOpen = false;
  draft.showBuildingMore = false;
  draft.selectedRecipeId = null;
  state.screen = 'playing';
  state.speed = 1;
  if (resumeExisting) {
    syncRealTimeClock(state, simCallbacks);
    const minMins = state.settings?.qol?.offlineBriefingMinMinutes ?? 15;
    const minSecs = minMins * 60;
    if (
      minMins > 0 &&
      state.pendingOfflineSummary &&
      state.settings?.qol?.offlineBriefingEnabled !== false &&
      state.pendingOfflineSummary.elapsedSeconds >= minSecs
    ) {
      draft.modal = { kind: 'offline_summary', plotIndex: state.selectedPlot };
    }
  } else {
    state.lastRealTimestampMs = Date.now();
  }
  draft.companyNameDraft = state.companyName;
  const prefDiff = state.settings?.qol?.accountingDiffDefaultMode ?? state.settings?.gameplay?.accountingDiffDefaultMode;
  if (prefDiff) {
    draft.accountingDiffMode = prefDiff === 'avg_7d' ? 'today_vs_7d' : prefDiff;
  }
  applyTheme();
  resetRenderCaches();
  titleScreen.classList.add('hidden');
  appEl.classList.remove('hidden');
  uiDirty = true;
  renderAll(true);
  syncWindowGame();
  persistActiveSave();
}

// ---------- Event Delegation ----------

btnStart.addEventListener('click', () => enterGame(false));
btnContinue.addEventListener('click', () => enterGame(true));

modalRootEl.addEventListener('click', (e) => {
  if (e.target === modalRootEl && draft.modal) {
    draft.modal = null;
    playSfx('click');
    renderModal(modalRootEl, state, draft);
  }
});

document.addEventListener('click', (e) => {
  const target = (e.target as HTMLElement | null)?.closest('[data-action]') as HTMLElement | null;
  if (!target) return;
  if (state.screen !== 'playing') return;

  unlockAndStartBgm();
  const action = target.dataset.action;

  switch (action) {
    case 'toggle-inv-lock': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      if (item) {
        const nowLocked = toggleInventoryLock(state, item, q);
        playSfx('click');
        pushToast(nowLocked ? `Locked ${item} (Q${q}) against sale.` : `Unlocked ${item} (Q${q}).`, 'info');
        persistActiveSave();
      }
      break;
    }
    case 'toggle-music-mute': {
      const nowMuted = toggleMusicMute();
      pushToast(nowMuted ? 'Background music muted.' : 'Background music unmuted.', 'info');
      break;
    }
    case 'toggle-mute': {
      toggleMute();
      break;
    }
    case 'toggle-theme': {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'set-theme': {
      const nextTheme = target.dataset.theme === 'dark' ? 'dark' : target.dataset.theme === 'light' ? 'light' : null;
      if (nextTheme) {
        state.theme = nextTheme;
        applyTheme();
        playSfx('click');
        persistActiveSave();
      }
      break;
    }
    case 'toggle-dev-mode': {
      toggleDevMode(state, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'skip-time': {
      const secs = parseTimeSkipSeconds(draft.timeSkipInput);
      if (secs <= 0) {
        pushToast('Enter a valid duration (e.g. 30m, 6h, 1.5h, 1d, 2h30m).', 'warn');
        playSfx('error');
        break;
      }
      const skipped = advanceGameTime(state, secs, simCallbacks);
      if (skipped > 0) {
        const hrs = skipped / 3600;
        const label = hrs >= 1 ? `${hrs.toFixed(hrs % 1 === 0 ? 0 : 1)}h` : `${Math.round(skipped / 60)}m`;
        pushToast(`Skipped ${label} forward.`, 'good');
        playSfx('cash');
        if (skipped >= 300 && state.pendingOfflineSummary) {
          draft.modal = { kind: 'offline_summary', plotIndex: state.selectedPlot };
        }
        resetRenderCaches();
        uiDirty = true;
        renderAll(true);
        syncWindowGame();
        persistActiveSave();
      }
      break;
    }
    case 'toggle-drawer': {
      draft.drawerOpen = !draft.drawerOpen;
      playSfx('click');
      break;
    }
    case 'close-drawer': {
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'toggle-mobile-mode': {
      const next = !isMobileMode(state);
      updateGameSetting(state, 'qol.mobileMode', next);
      draft.drawerOpen = false;
      draft.mobileInspectorOpen = false;
      draft.mobileSelectedRecipeId = null;
      draft.mobileProdQty = '';
      draft.showBuildingMore = false;
      resetRenderCaches();
      applyTheme();
      pushToast(next ? 'Mobile Mode enabled.' : 'Switched to Desktop Mode.', 'info');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'mob-nav-map': {
      draft.viewingCompanyId = null;
      state.selectedTab = 'map';
      draft.mobileInspectorOpen = false;
      draft.showBuildingMore = false;
      draft.mobileSelectedRecipeId = null;
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'mob-open-inspector': {
      draft.mobileInspectorOpen = true;
      draft.showBuildingMore = false;
      draft.mobileSelectedRecipeId = null;
      draft.mobileProdQty = '';
      playSfx('click');
      break;
    }
    case 'mob-close-inspector': {
      draft.mobileInspectorOpen = false;
      draft.showBuildingMore = false;
      draft.mobileSelectedRecipeId = null;
      draft.mobileProdQty = '';
      playSfx('click');
      break;
    }
    case 'mob-insp-backdrop': {
      if (e.target === target) {
        draft.mobileInspectorOpen = false;
        draft.showBuildingMore = false;
        draft.mobileSelectedRecipeId = null;
        playSfx('click');
      }
      break;
    }
    case 'mob-next-idle': {
      const idx = Number(target.dataset.plot);
      if (Number.isFinite(idx)) {
        state.selectedPlot = idx;
        draft.mobileInspectorOpen = true;
        draft.showBuildingMore = false;
        draft.mobileSelectedRecipeId = null;
        draft.mobileProdQty = '';
        playSfx('click');
      }
      break;
    }
    case 'mob-select-recipe': {
      draft.mobileSelectedRecipeId = target.dataset.recipe ?? null;
      draft.mobileProdQty = '';
      playSfx('click');
      break;
    }
    case 'mob-recipe-back': {
      draft.mobileSelectedRecipeId = null;
      draft.mobileProdQty = '';
      playSfx('click');
      break;
    }
    case 'mob-by-time': {
      const lbl = target.dataset.label;
      if (lbl === 'max') {
        const plot = state.plots[state.selectedPlot];
        const def = plot?.buildingType ? BUILDINGS[plot.buildingType] : undefined;
        const rec = def?.recipes.find((r) => r.id === draft.mobileSelectedRecipeId);
        if (plot && rec) {
          const calc = computeMobileProdCalc(state, plot, rec, 'max', draft.prodQuality);
          draft.mobileProdQty = calc.maxUnits > 0 ? String(calc.maxUnits) : 'max';
        } else {
          const q = Math.max(0, Math.floor(Number(target.dataset.qty ?? 0)));
          draft.mobileProdQty = q > 0 ? String(q) : 'max';
        }
      } else {
        const q = Math.max(1, Math.floor(Number(target.dataset.qty ?? 1)));
        draft.mobileProdQty = lbl ? lbl : String(q);
      }
      const inp = document.getElementById('mob-prod-qty-input') as HTMLInputElement | null;
      if (inp) inp.value = draft.mobileProdQty;
      updateMobileProdQtyUi();
      playSfx('click');
      break;
    }
    case 'mob-qty-step': {
      const delta = Number(target.dataset.delta ?? 1);
      const plot = state.plots[state.selectedPlot];
      const def = plot?.buildingType ? BUILDINGS[plot.buildingType] : undefined;
      const rec = def?.recipes.find((r) => r.id === draft.mobileSelectedRecipeId);
      let cur = 0;
      if (plot && rec) {
        const calc = computeMobileProdCalc(state, plot, rec, draft.mobileProdQty, draft.prodQuality);
        cur = calc.targetUnits;
      } else {
        cur = Math.max(0, Math.floor(Number(draft.mobileProdQty) || 0));
      }
      const next = Math.max(0, cur + delta);
      draft.mobileProdQty = next > 0 ? String(next) : '';
      const inp = document.getElementById('mob-prod-qty-input') as HTMLInputElement | null;
      if (inp) inp.value = draft.mobileProdQty;
      updateMobileProdQtyUi();
      playSfx('click');
      break;
    }
    case 'mob-mkt-open-item': {
      const id = target.dataset.item as ResourceId | undefined;
      if (id && RESOURCES[id]) {
        state.selectedMarketItem = id;
        state.selectedMarketQuality = sanitizeItemQuality(id, state.selectedMarketQuality);
        state.selectedTab = 'market';
        draft.mobileMarketSubTab = 'resources';
        draft.mobileMarketItemOpen = true;
        draft.mobileMarketQty = '';
        draft.mobileMarketShowChart = false;
        draft.viewingCompanyId = null;
        const prevRecent = (draft.recentMarketItems ?? []).filter((r) => r !== id);
        draft.recentMarketItems = [id, ...prevRecent].slice(0, 5);
        try {
          localStorage.setItem('apex_recent_mkt_v1', JSON.stringify(draft.recentMarketItems));
        } catch {
          // ignore storage errors
        }
        playSfx('click');
      }
      break;
    }
    case 'mob-mkt-back': {
      draft.mobileMarketItemOpen = false;
      draft.mobileMarketShowChart = false;
      draft.mobileMarketQty = '';
      playSfx('click');
      break;
    }
    case 'mob-mkt-sub': {
      const sub = (target.dataset.sub as UiDraft['mobileMarketSubTab'] | undefined) ?? 'resources';
      draft.mobileMarketSubTab = sub;
      if (sub !== 'resources') {
        draft.mobileMarketItemOpen = false;
      }
      playSfx('click');
      break;
    }
    case 'mob-mkt-toggle-side': {
      draft.mobileMarketSide = draft.mobileMarketSide === 'buy' ? 'sell' : 'buy';
      playSfx('click');
      break;
    }
    case 'mob-mkt-toggle-chart': {
      draft.mobileMarketShowChart = !draft.mobileMarketShowChart;
      playSfx('click');
      break;
    }
    case 'mob-mkt-cycle-q': {
      if (!itemSupportsQuality(state.selectedMarketItem)) {
        state.selectedMarketQuality = 0;
        break;
      }
      const maxQ = Math.max(0, state.qualityUnlocks[state.selectedMarketItem] ?? 0);
      const cap = Math.max(maxQ, 2);
      state.selectedMarketQuality = (state.selectedMarketQuality + 1) % (cap + 1);
      playSfx('click');
      break;
    }
    case 'mob-mkt-set-q': {
      state.selectedMarketQuality = sanitizeItemQuality(
        state.selectedMarketItem,
        Number(target.dataset.q ?? 0)
      );
      playSfx('click');
      break;
    }
    case 'mob-mkt-pick-row': {
      const cumQty = Math.max(0, Math.floor(Number(target.dataset.cumQty ?? 0)));
      if (cumQty > 0) {
        draft.mobileMarketQty = String(cumQty);
        const inp = document.getElementById('mob-mkt-qty-input') as HTMLInputElement | null;
        if (inp) inp.value = draft.mobileMarketQty;
        updateMobileMarketQtyUi();
        playSfx('click');
      }
      return;
    }
    case 'mob-chart-res': {
      draft.mobileChartRes = (target.dataset.res as UiDraft['mobileChartRes'] | undefined) ?? '1h';
      playSfx('click');
      break;
    }
    case 'mob-mkt-submit': {
      const itemId = state.selectedMarketItem;
      const q = state.selectedMarketQuality;
      const calc = computeMobileMarketAction(state, itemId, q, draft.mobileMarketQty, draft.mobileMarketSide);
      if (calc.qty <= 0) break;
      const ok =
        draft.mobileMarketSide === 'buy'
          ? marketBuy(state, itemId, q, calc.qty, simCallbacks)
          : marketSell(state, itemId, q, calc.qty, undefined, simCallbacks);
      if (ok) {
        draft.mobileMarketQty = '';
        persistActiveSave();
      }
      break;
    }
    case 'mob-bond-filter-toggle': {
      const bucket = target.dataset.bucket;
      if (bucket) {
        const cur = new Set(draft.mobBondRatingFilters ?? []);
        if (cur.has(bucket)) cur.delete(bucket);
        else cur.add(bucket);
        draft.mobBondRatingFilters = Array.from(cur);
        playSfx('click');
      }
      break;
    }
    case 'mob-bond-set-all': {
      draft.mobBondRatingFilters = ['AAA_AA', 'AA_A', 'A_BBB', 'BBB_BB', 'BB_B', 'B_C', 'D'];
      playSfx('click');
      break;
    }
    case 'mob-bond-clear-all': {
      draft.mobBondRatingFilters = [];
      playSfx('click');
      break;
    }
    case 'mob-bond-sort': {
      draft.mobBondSort = target.dataset.sort === 'interest' ? 'interest' : 'rating';
      playSfx('click');
      break;
    }
    case 'mob-auc-tab': {
      const tab = target.dataset.tab;
      draft.mobAuctionTab = tab === 'mine' || tab === 'bids' ? tab : 'all';
      playSfx('click');
      break;
    }
    case 'mob-auc-toggle-filter': {
      draft.mobAuctionFilterOpen = !draft.mobAuctionFilterOpen;
      playSfx('click');
      break;
    }
    case 'mob-auc-filter-type': {
      draft.mobAuctionFilterType = target.dataset.btype ?? 'all';
      draft.mobAuctionFilterOpen = false;
      playSfx('click');
      break;
    }
    case 'mob-auc-bookmark': {
      const aucId = target.dataset.auction;
      if (aucId) {
        const cur = new Set(draft.mobAuctionBookmarks ?? []);
        if (cur.has(aucId)) cur.delete(aucId);
        else cur.add(aucId);
        draft.mobAuctionBookmarks = Array.from(cur);
        try {
          localStorage.setItem('apex_auc_bm_v1', JSON.stringify(draft.mobAuctionBookmarks));
        } catch {
          // ignore storage errors
        }
        playSfx('click');
      }
      break;
    }
    case 'mob-auc-open-bid': {
      const aucId = target.dataset.auction;
      if (aucId) {
        draft.mobAuctionBidOpenId = draft.mobAuctionBidOpenId === aucId ? null : aucId;
        playSfx('click');
      }
      break;
    }
    case 'mob-open-levels-guide': {
      draft.viewingCompanyId = null;
      if (isMobileMode(state)) {
        state.selectedTab = 'encyclopedia';
        draft.encMode = 'misc';
        draft.encMiscView = 'levels';
        draft.encSelectedType = null;
        draft.encSelectedId = null;
      } else {
        state.selectedTab = 'library';
        draft.librarySelectedGuide = 'index';
      }
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'mob-wh-sub': {
      draft.mobileWarehouseSubTab = (target.dataset.sub as UiDraft['mobileWarehouseSubTab'] | undefined) ?? 'total';
      playSfx('click');
      break;
    }
    case 'mob-wh-toggle-cat': {
      const cat = target.dataset.cat ?? '';
      if (cat) {
        draft.whCollapsedCats[cat] = !draft.whCollapsedCats[cat];
        playSfx('click');
      }
      break;
    }
    case 'mob-hq-bond-sold-sort': {
      draft.hqBondsSoldSort = target.dataset.sort === 'interest' ? 'interest' : 'time';
      playSfx('click');
      break;
    }
    case 'mob-hq-bond-owned-sort': {
      draft.hqBondsOwnedSort = target.dataset.sort === 'value' ? 'value' : 'rating';
      playSfx('click');
      break;
    }
    case 'mob-open-exch-bonds': {
      draft.viewingCompanyId = null;
      state.selectedTab = 'market';
      draft.mobileMarketSubTab = 'bonds';
      draft.mobileMarketItemOpen = false;
      playSfx('click');
      break;
    }
    case 'mob-ach-display': {
      const key = target.dataset.key ?? '';
      if (key) {
        draft.displayedAchievementKey = draft.displayedAchievementKey === key ? null : key;
        try {
          if (draft.displayedAchievementKey) {
            localStorage.setItem('apex_disp_ach_v1', draft.displayedAchievementKey);
          } else {
            localStorage.removeItem('apex_disp_ach_v1');
          }
        } catch {
          // ignore storage errors
        }
        playSfx('click');
      }
      break;
    }
    case 'enc-misc-open': {
      const v = target.dataset.view as UiDraft['encMiscView'] | undefined;
      if (v) {
        draft.encMode = 'misc';
        draft.encMiscView = v;
        draft.encSelectedType = null;
        draft.encSelectedId = null;
        playSfx('click');
      }
      break;
    }
    case 'enc-misc-back': {
      draft.encMiscView = 'menu';
      playSfx('click');
      break;
    }
    case 'mob-community-modal': {
      const kind = target.dataset.kind as UiDraft['mobCommunityModal'] | undefined;
      if (kind) {
        draft.drawerOpen = false;
        draft.modal = null;
        draft.mobCommunityModal = kind;
        playSfx('click');
      }
      break;
    }
    case 'mob-community-close': {
      draft.mobCommunityModal = null;
      playSfx('click');
      break;
    }
    case 'mob-redeem-submit': {
      const inp = document.getElementById('mob-redeem-input') as HTMLInputElement | null;
      const code = (inp?.value ?? '').trim().toUpperCase();
      if (!code) {
        pushToast('Please enter a code first.', 'warn');
        playSfx('error');
      } else {
        pushToast(`Code "${code}" is not active or has already been redeemed.`, 'info');
        playSfx('click');
      }
      break;
    }
    case 'mob-ctr-sort': {
      draft.mobileContractSort = target.dataset.sort === 'price' ? 'price' : 'date';
      playSfx('click');
      break;
    }
    case 'mob-quick-retail': {
      const plotIdx = Number(target.dataset.plot);
      const itemId = target.dataset.item as ResourceId | undefined;
      const q = Number(target.dataset.quality ?? 0);
      if (itemId) {
        const lot = state.inventory.find((l) => l.itemId === itemId && l.quality === q && l.qty > 0);
        if (lot) {
          const qty = Math.min(Math.floor(lot.qty), 50);
          const price = Math.max(0.05, Math.round(getSpotPrice(state, itemId, q) * 1.15 * 100) / 100);
          if (startRetail(state, plotIdx, itemId, q, qty, price, simCallbacks)) {
            persistActiveSave();
          }
        }
      }
      break;
    }
    case 'mob-buy-missing-build': {
      if (draft.modal?.kind === 'construction' && draft.modal.buildingType) {
        const bd = getConstructionBreakdown(state, draft.modal.buildingType, draft.modal.targetLevel ?? 1);
        let boughtTypes = 0;
        let boughtUnits = 0;
        for (const mi of bd.missingItems) {
          if (mi.missing > 0) {
            if (marketBuy(state, mi.itemId, 0, mi.missing, simCallbacks)) {
              boughtTypes += 1;
              boughtUnits += mi.missing;
            }
          }
        }
        if (boughtTypes > 0) {
          pushToast(`Purchased ${boughtUnits.toLocaleString()} missing construction units across ${boughtTypes} material(s).`, 'good');
          persistActiveSave();
        }
      }
      break;
    }
    case 'mob-toggle-tx': {
      const txId = target.dataset.txId ?? '';
      if (txId) {
        const idx = Number(target.dataset.txIdx ?? 99);
        const curExpanded =
          draft.expandedTxIds[txId] !== undefined ? draft.expandedTxIds[txId] : idx < 3;
        draft.expandedTxIds[txId] = !curExpanded;
        playSfx('click');
      }
      break;
    }
    case 'mob-copy-tx': {
      const text = target.dataset.copyText ?? '';
      if (text) {
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(text).then(
            () => pushToast('Copied transaction details!', 'info'),
            () => pushToast('Could not copy transaction details.', 'warn')
          );
        } else {
          pushToast('Clipboard not available.', 'warn');
        }
        playSfx('click');
      }
      return;
    }
    case 'drawer-nav': {
      const tab = (target.dataset.tab as TabId | undefined) ?? 'map';
      draft.viewingCompanyId = null;
      state.selectedTab = tab;
      if (tab === 'chat') {
        state.notificationsRead = state.newsFeed.length;
      } else if (tab === 'auctions') {
        draft.mobileMarketSubTab = 'auctions';
        draft.mobileMarketItemOpen = false;
      }
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'drawer-hq': {
      const sub = (target.dataset.sub as HqSubTab | undefined) ?? 'overview';
      draft.viewingCompanyId = null;
      state.selectedTab = 'hq';
      state.selectedHqSubTab = sub;
      draft.companyNameDraft = state.companyName;
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'toggle-guide': {
      state.onboarding.dismissed = !state.onboarding.dismissed;
      playSfx('click');
      break;
    }
    case 'dismiss-guide': {
      state.onboarding.dismissed = true;
      playSfx('click');
      break;
    }
    case 'select-tab': {
      const tab = target.dataset.tab as TabId;
      draft.viewingCompanyId = null;
      state.selectedTab = tab;
      if (tab === 'chat') {
        state.notificationsRead = state.newsFeed.length;
      } else if (tab === 'auctions') {
        draft.mobileMarketSubTab = 'auctions';
        draft.mobileMarketItemOpen = false;
      }
      playSfx('click');
      break;
    }
    case 'jump-hq': {
      const sub = (target.dataset.sub as HqSubTab | undefined) ?? 'overview';
      state.selectedTab = 'hq';
      state.selectedHqSubTab = sub;
      draft.companyNameDraft = state.companyName;
      playSfx('click');
      break;
    }
    case 'hq-sub': {
      draft.viewingCompanyId = null;
      state.selectedTab = 'hq';
      state.selectedHqSubTab = (target.dataset.sub as HqSubTab) ?? 'overview';
      if (state.selectedHqSubTab === 'overview') {
        draft.companyNameDraft = state.companyName;
      }
      playSfx('click');
      break;
    }
    case 'save-company-name': {
      const clean = draft.companyNameDraft.trim().slice(0, 32);
      if (clean) {
        updateCompanyProfile(state, { name: clean }, simCallbacks);
        draft.companyNameDraft = state.companyName;
        playSfx('click');
        persistActiveSave();
      } else {
        playSfx('error');
        pushToast('Company name cannot be empty.', 'warn');
      }
      break;
    }
    case 'switch-realm': {
      const realm = Number(target.dataset.realm) === 1 ? 1 : 0;
      switchRealm(state, realm as RealmId, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'select-plot': {
      state.selectedPlot = Number(target.dataset.plot);
      draft.showBuildingMore = false;
      draft.selectedRecipeId = null;
      playSfx('click');
      break;
    }
    case 'unlock-slot': {
      if (unlockPlotWithBoosts(state, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'open-build-modal': {
      const plotIndex = Number(target.dataset.plot);
      const btype = target.dataset.btype as BuildingType;
      draft.modal = {
        kind: 'construction',
        plotIndex,
        buildingType: btype,
        targetLevel: 1,
        isUpgrade: false,
      };
      playSfx('click');
      break;
    }
    case 'open-upgrade-modal': {
      const plotIndex = Number(target.dataset.plot);
      const plot = state.plots[plotIndex];
      if (plot?.buildingType) {
        if (plot.robotsInstalled || plot.hasRobots || plot.robotInstall) {
          playSfx('error');
          pushToast('Cannot upgrade while robots are installed. Remove robots first (50% returned as Q0).', 'warn');
          break;
        }
        draft.modal = {
          kind: 'construction',
          plotIndex,
          buildingType: plot.buildingType,
          targetLevel: plot.level + 1,
          isUpgrade: true,
        };
        playSfx('click');
      }
      break;
    }
    case 'open-rename-modal': {
      const plotIndex = Number(target.dataset.plot);
      const plot = state.plots[plotIndex];
      if (plot?.buildingType) {
        draft.renameValue = plot.customName ?? '';
        draft.modal = {
          kind: 'rename',
          plotIndex,
        };
        playSfx('click');
      }
      break;
    }
    case 'close-modal': {
      draft.modal = null;
      playSfx('click');
      break;
    }
    case 'open-move-modal': {
      const plotIndex = Number(target.dataset.plot);
      const plot = state.plots[plotIndex];
      if (plot?.buildingType) {
        draft.showBuildingMore = false;
        draft.modal = {
          kind: 'move',
          plotIndex,
        };
        playSfx('click');
      }
      break;
    }
    case 'confirm-move': {
      const from = Number(target.dataset.from);
      const to = Number(target.dataset.to);
      if (moveBuilding(state, from, to, simCallbacks)) {
        state.selectedPlot = to;
        draft.modal = null;
        persistActiveSave();
      }
      break;
    }
    case 'confirm-rename': {
      if (draft.modal?.kind === 'rename') {
        renameBuilding(state, draft.modal.plotIndex, draft.renameValue);
        draft.modal = null;
        playSfx('click');
        pushToast('Building name updated.', 'good');
        persistActiveSave();
      }
      break;
    }
    case 'confirm-build': {
      if (draft.modal?.kind === 'construction' && draft.modal.buildingType) {
        const buyMissing = target.dataset.buyMissing === '1';
        const ok = draft.modal.isUpgrade
          ? upgradeBuilding(state, draft.modal.plotIndex, buyMissing, simCallbacks)
          : constructBuilding(
              state,
              draft.modal.plotIndex,
              draft.modal.buildingType,
              buyMissing,
              simCallbacks
            );
        if (ok) {
          draft.modal = null;
          persistActiveSave();
        }
      }
      break;
    }
    case 'install-robots': {
      const plot = Number(target.dataset.plot);
      const qRaw = target.dataset.quality;
      const q = qRaw !== undefined ? Number(qRaw) : draft.robotQuality;
      if (installRobots(state, plot, Number.isFinite(q) ? q : undefined, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'remove-robots': {
      const plot = Number(target.dataset.plot);
      if (removeRobots(state, plot, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'toggle-robots': {
      const plot = Number(target.dataset.plot);
      if (toggleRobots(state, plot, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'rush-job': {
      const plot = Number(target.dataset.plot);
      if (rushPlotJob(state, plot, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'cancel-prod': {
      const plot = Number(target.dataset.plot);
      cancelProduction(state, plot, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'demolish': {
      const plot = Number(target.dataset.plot);
      demolishBuilding(state, plot, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'step-prod-q': {
      const delta = Number(target.dataset.delta) || 0;
      draft.prodQuality = Math.max(0, Math.min(12, draft.prodQuality + delta));
      playSfx('click');
      break;
    }
    case 'set-prod-mode': {
      const mode = target.dataset.mode;
      draft.prodInputMode = mode === 'units' ? 'units' : mode === 'hours' ? 'hours' : 'qty';
      playSfx('click');
      break;
    }
    case 'set-prod-preset': {
      const mode = target.dataset.mode;
      const val = Math.max(1, Number(target.dataset.val) || 1);
      if (mode === 'hours') {
        draft.prodInputMode = 'hours';
        draft.prodHours = Math.min(48, Math.floor(val));
        draft.prodMinutes = 0;
      } else if (mode === 'units') {
        draft.prodInputMode = 'units';
        draft.prodUnits = Math.max(1, Math.round(val));
      } else {
        draft.prodInputMode = 'qty';
        draft.prodBatches = Math.max(1, Math.min(48, Math.floor(val)));
      }
      playSfx('click');
      break;
    }
    case 'toggle-building-more': {
      draft.showBuildingMore = !draft.showBuildingMore;
      playSfx('click');
      break;
    }
    case 'select-recipe': {
      draft.selectedRecipeId = target.dataset.recipe ?? null;
      playSfx('click');
      break;
    }
    case 'set-smart-prod': {
      draft.prodSmartInput = target.dataset.val ?? '1h';
      playSfx('click');
      renderAll(true);
      const inp = workspaceEl.querySelector('#smart-prod-input') as HTMLInputElement | null;
      if (inp) inp.focus();
      return;
    }
    case 'smart-prod-go': {
      const plot = Number(target.dataset.plot);
      const recipe = target.dataset.recipe ?? '';
      const q = Number(target.dataset.quality ?? 0);
      const units = Math.max(1, Math.round(Number(target.dataset.units ?? 1)));
      if (recipe) {
        startProduction(state, plot, recipe, 1, q, simCallbacks, units);
      }
      break;
    }
    case 'start-prod': {
      const plot = Number(target.dataset.plot);
      const recipe = target.dataset.recipe ?? '';
      const q = Number(target.dataset.quality ?? 0);
      const batches = Number(target.dataset.batches ?? draft.prodBatches) || 1;
      const rawUnits = target.dataset.units;
      const targetUnits = rawUnits ? Math.max(1, Math.round(Number(rawUnits))) : undefined;
      startProduction(state, plot, recipe, batches, q, simCallbacks, targetUnits);
      break;
    }
    case 'start-retail': {
      const plot = Number(target.dataset.plot);
      const [itemId, qStr] = draft.retailItemKey.split(':');
      startRetail(
        state,
        plot,
        itemId as ResourceId,
        Number(qStr || 0),
        draft.retailQty,
        draft.retailPrice,
        simCallbacks
      );
      break;
    }
    case 'cancel-retail': {
      const plot = Number(target.dataset.plot);
      cancelRetail(state, plot, simCallbacks);
      break;
    }
    case 'wh-toggle-show-all': {
      draft.whShowAll = !draft.whShowAll;
      playSfx('click');
      break;
    }
    case 'wh-cat': {
      draft.whCategory = target.dataset.cat ?? 'all';
      playSfx('click');
      break;
    }
    case 'wh-select-card': {
      const key = target.dataset.key ?? '';
      if (key) {
        draft.whSelectedKey = draft.whSelectedKey === key ? null : key;
        if (draft.whSelectedKey) {
          const [itemId, qStr] = draft.whSelectedKey.split(':');
          const q = Number(qStr || 0);
          const have = getLotQty(state, itemId as ResourceId, q);
          draft.whSellQty = Math.max(1, Math.min(have || 1, draft.whSellQty || 1));
          draft.whSellPrice = Math.round(getSpotPrice(state, itemId as ResourceId, q) * 100) / 100;
        }
        playSfx('click');
      }
      break;
    }
    case 'wh-goto-market': {
      const item = target.dataset.item as ResourceId;
      if (item) {
        state.selectedMarketItem = item;
        state.selectedMarketQuality = sanitizeItemQuality(item, state.selectedMarketQuality);
        state.selectedTab = 'market';
        playSfx('click');
      }
      break;
    }
    case 'wh-goto-enc': {
      const item = target.dataset.item as ResourceId;
      if (item) {
        draft.encMode = 'items';
        draft.encCategory = 'all';
        draft.encSearch = item.replace(/_/g, ' ');
        state.selectedTab = 'encyclopedia';
        playSfx('click');
      }
      break;
    }
    case 'wh-sell-exchange': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const customPrice = draft.whSellPrice > 0 ? draft.whSellPrice : undefined;
      if (marketSell(state, item, q, draft.whSellQty, customPrice, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'quick-b2b': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const qty = Number(target.dataset.qty ?? 1);
      draft.contractDirection = 'buy_from_player';
      draft.contractItem = item;
      draft.contractQuality = q;
      draft.contractQty = qty;
      draft.contractPrice = Math.round(getSpotPrice(state, item, q) * 1.04 * 100) / 100;
      state.selectedTab = 'contracts';
      playSfx('click');
      break;
    }
    case 'build-cat': {
      draft.buildCategory = (target.dataset.cat as 'All' | BuildingCategory) ?? 'All';
      playSfx('click');
      break;
    }
    case 'rd-cat': {
      draft.rdCategory = target.dataset.cat ?? 'all';
      playSfx('click');
      break;
    }
    case 'campus-zoom-in': {
      campusMap.zoomBy(0.22);
      playSfx('click');
      return;
    }
    case 'campus-zoom-out': {
      campusMap.zoomBy(-0.22);
      playSfx('click');
      return;
    }
    case 'campus-zoom-reset': {
      campusMap.resetView();
      playSfx('click');
      return;
    }
    case 'market-cat': {
      draft.marketCategory = target.dataset.cat ?? 'all';
      playSfx('click');
      break;
    }
    case 'market-view': {
      draft.marketViewMode = target.dataset.mode === 'table' ? 'table' : 'grid';
      playSfx('click');
      break;
    }
    case 'select-market-item': {
      const nextItem = target.dataset.item as ResourceId;
      state.selectedMarketItem = nextItem;
      state.selectedMarketQuality = sanitizeItemQuality(nextItem, state.selectedMarketQuality);
      playSfx('click');
      break;
    }
    case 'market-buy': {
      marketBuy(
        state,
        state.selectedMarketItem,
        state.selectedMarketQuality,
        draft.marketQty,
        simCallbacks
      );
      break;
    }
    case 'market-sell': {
      marketSell(
        state,
        state.selectedMarketItem,
        state.selectedMarketQuality,
        draft.marketQty,
        undefined,
        simCallbacks
      );
      break;
    }
    case 'accept-contract': {
      const id = target.dataset.id ?? '';
      acceptIncomingContract(state, id, simCallbacks);
      break;
    }
    case 'decline-contract': {
      const id = target.dataset.id ?? '';
      declineContract(state, id, simCallbacks);
      break;
    }
    case 'send-contract': {
      const ok = sendOutgoingContract(
        state,
        draft.contractPartner,
        draft.contractDirection,
        draft.contractItem,
        draft.contractQuality,
        draft.contractQty,
        draft.contractPrice,
        simCallbacks
      );
      if (ok) {
        const latest = state.contracts[0];
        aiController.enqueue(draft.contractPartner, 'CONTRACT_RECEIVED', { contractId: latest?.id });
        persistActiveSave();
      }
      break;
    }
    case 'save-contract-template': {
      const cid = target.dataset.id ?? '';
      const ctr = state.contractHistory.find((c) => c.id === cid) ?? state.contracts.find((c) => c.id === cid);
      if (ctr && saveContractTemplate(state, ctr, undefined, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'resend-template': {
      const tid = target.dataset.id ?? '';
      if (resendContractTemplate(state, tid, simCallbacks)) {
        const latest = state.contracts[0];
        if (latest) aiController.enqueue(latest.partnerId, 'CONTRACT_RECEIVED', { contractId: latest.id });
        persistActiveSave();
      }
      break;
    }
    case 'delete-template': {
      const tid = target.dataset.id ?? '';
      if (deleteContractTemplate(state, tid)) {
        playSfx('click');
        persistActiveSave();
      }
      break;
    }
    case 'toggle-queue-form': {
      draft.showQueueFormWhileBusy = !draft.showQueueFormWhileBusy;
      playSfx('click');
      break;
    }
    case 'cancel-queued-prod': {
      const plot = Number(target.dataset.plot);
      const qidx = Number(target.dataset.qidx);
      if (cancelQueuedProduction(state, plot, qidx, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'open-saves-modal': {
      draft.drawerOpen = false;
      draft.modal = { kind: 'saves', plotIndex: state.selectedPlot };
      playSfx('click');
      break;
    }
    case 'new-save-slot': {
      persistActiveSave();
      const reg = loadSlotRegistry();
      const { id, label } = createNewSlotId(reg);
      activeSlotId = id;
      const fresh = createInitialState();
      fresh.screen = 'playing';
      fresh.companyName = `New Corp (${label})`;
      fresh.lastRealTimestampMs = Date.now();
      state = fresh;
      resetOrHydrateAiLab();
      upsertSlotMeta({
        id,
        label,
        companyName: state.companyName,
        day: state.day,
        cash: Math.round(state.cash),
        netWorth: Math.round(getNetWorth(state)),
        updatedAtMs: Date.now(),
      });
      state.aiLabSave = serializeAiLabState(draft.aiLab);
      void saveState(SAVE_KEY(), state);
      draft.companyNameDraft = state.companyName;
      draft.modal = null;
      resetRenderCaches();
      pushToast(`Started fresh game in ${label}!`, 'good');
      playSfx('build');
      break;
    }
    case 'load-save-slot': {
      const slotId = target.dataset.slot ?? '';
      if (!slotId || slotId === activeSlotId) break;
      persistActiveSave();
      setActiveSlot(slotId);
      activeSlotId = slotId;
      void loadState<GameState | null>(SAVE_KEY(), null).then((loaded) => {
        if (loaded) {
          state = hydrateState(loaded);
          state.screen = 'playing';
          resetOrHydrateAiLab(state.aiLabSave);
          syncRealTimeClock(state, simCallbacks);
          draft.companyNameDraft = state.companyName;
          draft.modal = state.pendingOfflineSummary ? { kind: 'offline_summary', plotIndex: state.selectedPlot } : null;
          applyTheme();
          resetRenderCaches();
          uiDirty = true;
          renderAll(true);
          pushToast(`Loaded ${state.companyName}.`, 'info');
        }
      });
      break;
    }
    case 'delete-save-slot': {
      const slotId = target.dataset.slot ?? '';
      if (!slotId) break;
      const reg = removeSlot(slotId);
      if (slotId === activeSlotId) {
        activeSlotId = reg.activeSlotId;
        void loadState<GameState | null>(SAVE_KEY(), null).then((loaded) => {
          state = loaded ? hydrateState(loaded) : createInitialState();
          resetOrHydrateAiLab(state.aiLabSave);
          state.screen = 'playing';
          resetRenderCaches();
          uiDirty = true;
          renderAll(true);
        });
      }
      playSfx('click');
      pushToast('Deleted save slot.', 'warn');
      break;
    }
    case 'export-save': {
      const ok = exportSaveJson(state, state.companyName);
      pushToast(ok ? 'Exported save backup (.json).' : 'Failed to export save.', ok ? 'good' : 'bad');
      playSfx('click');
      break;
    }
    case 'import-save-trigger': {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const parsed = parseImportedSaveJson(String(reader.result ?? ''));
          if (!parsed.ok) {
            pushToast(`Import failed: ${parsed.error}`, 'bad');
            return;
          }
          state = hydrateState(parsed.rawState);
          state.screen = 'playing';
          resetOrHydrateAiLab(state.aiLabSave);
          draft.companyNameDraft = state.companyName;
          draft.modal = null;
          applyTheme();
          resetRenderCaches();
          persistActiveSave();
          uiDirty = true;
          renderAll(true);
          pushToast(`Imported backup for ${state.companyName}!`, 'good');
          playSfx('build');
        };
        reader.readAsText(file);
      };
      input.click();
      break;
    }
    case 'open-confirm-reset': {
      draft.modal = { kind: 'confirm_reset', plotIndex: state.selectedPlot };
      playSfx('click');
      break;
    }
    case 'confirm-reset-company': {
      const fresh = createInitialState();
      fresh.screen = 'playing';
      fresh.lastRealTimestampMs = Date.now();
      state = fresh;
      resetOrHydrateAiLab();
      draft.companyNameDraft = state.companyName;
      draft.modal = null;
      resetRenderCaches();
      persistActiveSave();
      pushToast('Active save slot reset to Day 1.', 'warn');
      playSfx('click');
      break;
    }
    case 'open-auction-list-modal': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const plotIdx = Number(target.dataset.plot);
      const plot = state.plots[plotIdx];
      if (plot?.buildingType) {
        const bv = Math.max(2000, plot.level * 3450 * 3);
        draft.auctionStartBid = Math.round(bv * 0.85);
        draft.auctionDurationHrs = 12;
        draft.modal = { kind: 'auction_list', plotIndex: plotIdx };
        playSfx('click');
      }
      break;
    }
    case 'confirm-auction-list': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const plotIdx = Number(target.dataset.plot);
      if (listBuildingForAuction(state, plotIdx, draft.auctionStartBid, draft.auctionDurationHrs, simCallbacks)) {
        draft.modal = null;
        persistActiveSave();
      }
      break;
    }
    case 'dismiss-offline-summary': {
      dismissOfflineSummary(state);
      draft.modal = null;
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'poach-exec': {
      const partnerId = target.dataset.partner ?? '';
      const role = target.dataset.role as ExecutiveRole;
      const salary = Number(target.dataset.salary) || 0;
      if (poachExecutive(state, partnerId, role, salary, simCallbacks)) {
        persistActiveSave();
      } else {
        persistActiveSave();
      }
      break;
    }
    case 'respond-offer': {
      const role = target.dataset.role as ExecutiveRole;
      const choice = target.dataset.choice as 'match' | 'raise10' | 'let_go';
      if (respondToCompetingOffer(state, role, choice, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'toggle-ai-master': {
      const nowOn = toggleAiMaster(state);
      pushToast(`Hybrid AI Rivals ${nowOn ? 'enabled' : 'paused (heuristic fallback active)'}.`, 'info');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'toggle-ai-rival': {
      const partnerId = target.dataset.partner ?? '';
      if (partnerId) {
        const nowOn = toggleAiRival(state, partnerId);
        pushToast(`${partnerId} AI mode: ${nowOn ? 'Live AI' : 'Heuristic'}`, 'info');
        playSfx('click');
        persistActiveSave();
      }
      break;
    }
    case 'toggle-ai-log': {
      draft.showAiLogInProfile = !draft.showAiLogInProfile;
      playSfx('click');
      break;
    }
    case 'toggle-ai-triage': {
      const cur = state.aiSettings?.useFastTriage !== false;
      updateAiModelSettings(state, { useFastTriage: !cur });
      pushToast(`Fast triage (gemini-decision-2): ${!cur ? 'ON' : 'OFF (direct planner)'}`, 'info');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'test-ai-plan': {
      const inSettings = target.closest('#ai-settings-panel');
      const selectEl = inSettings?.querySelector('#ai-test-partner-select') as HTMLSelectElement | null;
      const pid = (inSettings && selectEl?.value) || target.dataset.partner || 'verdant';
      const rivalName = state.aiCompanies?.[pid]?.name ?? pid;
      aiController.triggerTestPlan(pid);
      pushToast(`Triggering live AI plan for ${rivalName}...`, 'info');
      playSfx('click');
      renderAll(true);
      break;
    }
    case 'open-ai-settings': {
      draft.viewingCompanyId = null;
      draft.drawerOpen = false;
      state.selectedTab = 'profile';
      playSfx('click');
      window.setTimeout(() => {
        workspaceEl.querySelector('#ai-settings-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      break;
    }
    case 'ailab-refresh-status': {
      void refreshAiLabStatus(draft.aiLab).then((st) => {
        draft.aiServerConfigured = st.configured;
        draft.aiLab.statusMessage = st.configured
          ? `Server connected (${st.keySource ?? 'key'} ${st.keyMask ?? ''}).`
          : 'Server reports no API key configured.';
        uiDirty = true;
        renderAll(true);
      });
      playSfx('click');
      break;
    }
    case 'ailab-smoke-test': {
      draft.aiLab.running = true;
      draft.aiLab.statusMessage = `Running smoke test on ${draft.aiLab.plannerModel}...`;
      renderAll(true);
      void runAiLabSmokeTest(state, draft.aiLab).then((rec) => {
        draft.aiLab.running = false;
        draft.aiLab.statusMessage = rec.ok
          ? `Smoke test OK (${rec.durationMs}ms).`
          : `Smoke test failed: ${rec.error ?? 'Unknown error'}`;
        persistActiveSave();
        uiDirty = true;
        renderAll(true);
      });
      playSfx('click');
      break;
    }
    case 'ailab-run': {
      void runAiLabExperiment(
        state,
        draft.aiLab,
        () => {
          uiDirty = true;
          renderAll(true);
        },
        (text, tone) => pushToast(text, tone)
      ).then(() => {
        persistActiveSave();
      });
      playSfx('click');
      break;
    }
    case 'ailab-select-run': {
      draft.aiLab.selectedRunId = target.dataset.runId ?? null;
      playSfx('click');
      break;
    }
    case 'ai-lab-run-batch-10': {
      void runAiLabBatch10(
        state,
        draft.aiLab,
        () => {
          uiDirty = true;
          renderAll(true);
        },
        (text, tone) => pushToast(text, tone)
      ).then(() => {
        persistActiveSave();
      });
      playSfx('click');
      break;
    }
    case 'ailab-select-batch': {
      draft.aiLab.selectedBatchTraceId = target.dataset.batchId ?? null;
      playSfx('click');
      break;
    }
    case 'ailab-export-batch-json': {
      const batchId = target.dataset.batchId ?? draft.aiLab.selectedBatchTraceId;
      const res = exportBatchTraceAsJson(draft.aiLab.batchTraces, batchId, state);
      if (res.ok) {
        pushToast(`Exported ${res.filename}`, 'good');
      } else {
        pushToast(`Export failed: ${res.error ?? 'Unknown error'}`, 'bad');
      }
      playSfx('click');
      break;
    }
    case 'ailab-clear-history': {
      draft.aiLab.runs = [];
      draft.aiLab.selectedRunId = null;
      draft.aiLab.statusMessage = 'History cleared.';
      persistActiveSave();
      playSfx('click');
      break;
    }
    case 'ailab-reset-prompt': {
      draft.aiLab.promptDirty = false;
      draft.aiLab.statusMessage = 'Prompt reset to auto-generated condition preview.';
      playSfx('click');
      break;
    }
    case 'ailab-toggle-prompt-view': {
      draft.aiLab.promptViewMode = draft.aiLab.promptViewMode === 'divided' ? 'raw' : 'divided';
      playSfx('click');
      break;
    }
    case 'ailab-dm-preset': {
      const msg = target.dataset.msg ?? '';
      if (msg) {
        draft.aiLab.dmMessage = msg;
        draft.aiLab.promptDirty = false;
        playSfx('click');
      }
      break;
    }
    case 'ailab-send-dm': {
      void runAiLabQuickDm(
        state,
        draft.aiLab,
        () => {
          uiDirty = true;
          renderAll(true);
        },
        (text, tone) => pushToast(text, tone)
      ).then(() => {
        persistActiveSave();
      });
      playSfx('click');
      break;
    }
    case 'ailab-toggle-all-tools': {
      draft.aiLab.showAllToolsTable = !draft.aiLab.showAllToolsTable;
      playSfx('click');
      break;
    }
    case 'ailab-clear-dm': {
      draft.aiLab.dmTranscript = [];
      draft.aiLab.promptDirty = false;
      persistActiveSave();
      playSfx('click');
      break;
    }
    case 'ailab-toggle-tools': {
      draft.aiLab.showToolsJson = !draft.aiLab.showToolsJson;
      playSfx('click');
      break;
    }
    case 'ailab-test-dm-route': {
      void runAiLabRouteTestOnly(state, draft.aiLab, () => {
        renderAll(true);
      }).then(() => {
        persistActiveSave();
      });
      playSfx('click');
      break;
    }
    case 'ailab-toggle-raw': {
      draft.aiLab.showRawJson = !draft.aiLab.showRawJson;
      playSfx('click');
      break;
    }
    case 'item-picker-toggle': {
      const pickerId = target.dataset.pickerId ?? '';
      openItemPickerForButton(target, (picked) => {
        if (pickerId === 'exlab-item' && picked !== 'all') {
          draft.exchangeLab.selectedItemId = picked;
          draft.exchangeLab.selectedQuality = sanitizeItemQuality(
            picked,
            draft.exchangeLab.selectedQuality
          );
          playSfx('click');
          renderExchangeLabFast();
          return;
        }
        if (pickerId === 'exlab-log-item') {
          draft.exchangeLab.logItemFilter = picked;
          playSfx('click');
          renderExchangeLabFast();
          return;
        }
        if (pickerId === 'contract-item' && picked !== 'all') {
          draft.contractItem = picked;
          draft.contractQuality = sanitizeItemQuality(picked, draft.contractQuality);
          draft.contractPrice =
            Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) /
            100;
          playSfx('click');
          renderAll(true);
          return;
        }
        const simField = target.dataset.pickerField as keyof SimulatorUiState | undefined;
        if (simField && picked !== 'all') {
          if (!draft.simulator) draft.simulator = createDefaultSimulatorState(state);
          (draft.simulator as unknown as Record<string, unknown>)[simField] = picked;
          if (simField === 'chainProductId') {
            draft.simulator.chainQuality = sanitizeItemQuality(picked, draft.simulator.chainQuality);
          } else if (simField === 'ctrItemId') {
            draft.simulator.ctrQuality = sanitizeItemQuality(picked, draft.simulator.ctrQuality);
          }
          playSfx('click');
          renderAll(true);
        }
      });
      return;
    }
    case 'exlab-view': {
      const v = (target.dataset.view ?? 'book') as ExchangeLabView;
      draft.exchangeLab.activeView = v;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-inspect-company': {
      const cid = target.dataset.cid;
      if (cid !== undefined) {
        draft.exchangeLab.selectedCompanyId = cid;
        draft.exchangeLab.activeView = 'company';
        playSfx('click');
        renderExchangeLabFast();
        return;
      }
      break;
    }
    case 'exlab-prev-company': {
      const count = Math.max(1, getLiveExchangeState(state).companies.length);
      const cur = Number(draft.exchangeLab.selectedCompanyId) || 0;
      draft.exchangeLab.selectedCompanyId = String((cur + count - 1) % count);
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-next-company': {
      const count = Math.max(1, getLiveExchangeState(state).companies.length);
      const cur = Number(draft.exchangeLab.selectedCompanyId) || 0;
      draft.exchangeLab.selectedCompanyId = String((cur + 1) % count);
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-chart-q-all': {
      const vis = ensureChartVisibleQualities(draft.exchangeLab);
      for (let q = 0; q <= 12; q++) vis[q] = true;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-chart-q-active': {
      const vis = ensureChartVisibleQualities(draft.exchangeLab);
      const active = getActiveBookQualitiesForItem(state, draft.exchangeLab.selectedItemId);
      const anyActive = active.some(Boolean);
      for (let q = 0; q <= 12; q++) {
        vis[q] = anyActive ? active[q] : q === 0 || q === draft.exchangeLab.selectedQuality;
      }
      vis[draft.exchangeLab.selectedQuality] = true;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-chart-q-selected': {
      const vis = ensureChartVisibleQualities(draft.exchangeLab);
      const selQ = Math.max(0, Math.min(12, Math.floor(draft.exchangeLab.selectedQuality)));
      for (let q = 0; q <= 12; q++) vis[q] = q === selQ;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-chart-q-none': {
      const vis = ensureChartVisibleQualities(draft.exchangeLab);
      for (let q = 0; q <= 12; q++) vis[q] = false;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-chart-range': {
      const raw = Number(target.dataset.range) || 24;
      const allowed: ExchangeChartRange[] = [6, 24, 72, 168, 720];
      draft.exchangeLab.chartRangeHours = allowed.includes(raw as ExchangeChartRange)
        ? (raw as ExchangeChartRange)
        : 24;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-trig-tick1h':
    case 'exlab-trig-all200':
    case 'exlab-trig-step6h':
    case 'exlab-trig-step24h':
    case 'exlab-trig-price':
    case 'exlab-trig-retail':
    case 'exlab-trig-co-prod':
    case 'exlab-trig-co-sell':
    case 'exlab-trig-co-overpriced':
    case 'exlab-trig-co-buy':
    case 'exlab-trig-co-cancel':
    case 'exlab-trig-co-learn':
    case 'exlab-trig-dump':
    case 'exlab-trig-spike': {
      const ex = draft.exchangeLab;
      let res: LiveTriggerResult;
      if (action === 'exlab-trig-tick1h') res = tickLiveExchangeHour(state);
      else if (action === 'exlab-trig-all200') res = runAll200CompaniesNow(state);
      else if (action === 'exlab-trig-step6h') res = stepLiveExchangeHours(state, 6);
      else if (action === 'exlab-trig-step24h') res = stepLiveExchangeHours(state, 24);
      else if (action === 'exlab-trig-price') res = runPriceDiscoveryTick(state, { logQuiet: true });
      else if (action === 'exlab-trig-retail') res = runRetailConsumerDrain(state);
      else if (action === 'exlab-trig-co-prod') res = runCompanyProduceConsume(state, ex.selectedCompanyId);
      else if (action === 'exlab-trig-co-sell') res = runCompanyTrySellSurplus(state, ex.selectedCompanyId);
      else if (action === 'exlab-trig-co-overpriced') res = runCompanyTrySellSurplus(state, ex.selectedCompanyId, { forceOverpricedPct: 0.25 });
      else if (action === 'exlab-trig-co-buy') res = runCompanyTryBuyDeficit(state, ex.selectedCompanyId);
      else if (action === 'exlab-trig-co-cancel') res = runCompanyCancelStaleOrders(state, ex.selectedCompanyId, { forceAll: true });
      else if (action === 'exlab-trig-co-learn') res = runCompanyLearningStep(state, ex.selectedCompanyId);
      else if (action === 'exlab-trig-dump') res = simulateSupplyDump(state, ex.selectedItemId, ex.selectedQuality, 5000);
      else res = simulateDemandSpike(state, ex.selectedItemId, ex.selectedQuality, 5000);
      ex.lastResult = res;
      ex.confirmResetOpen = false;
      pushToast(res.summary, res.ok ? 'good' : 'warn');
      playSfx('click');
      break;
    }
    case 'exlab-reset-ask': {
      draft.exchangeLab.confirmResetOpen = true;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-reset-cancel': {
      draft.exchangeLab.confirmResetOpen = false;
      playSfx('click');
      renderExchangeLabFast();
      return;
    }
    case 'exlab-reset-confirm': {
      draft.exchangeLab.confirmResetOpen = false;
      const res = resetLiveExchangeState(state);
      draft.exchangeLab.lastResult = res;
      pushToast(res.summary, 'info');
      playSfx('click');
      break;
    }
    case 'exlab-clear-log': {
      const res = clearLiveExchangeLog(state);
      draft.exchangeLab.lastResult = res;
      pushToast(res.summary, 'info');
      playSfx('click');
      break;
    }
    case 'exlab-co-clear-log': {
      const res = clearCompanyEventLog(state, draft.exchangeLab.selectedCompanyId);
      draft.exchangeLab.lastResult = res;
      pushToast(res.summary, 'info');
      playSfx('click');
      break;
    }
    case 'exlab-export-all-json': {
      try {
        const payload = buildExchangeLabExportPayload(state, draft.exchangeLab);
        const filename = `apex-exchange-lab-h${payload.meta.simHour}.json`;
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const res: LiveTriggerResult = {
          ok: true,
          summary: `Exported ${filename} (${payload.meta.totalBooks} books, ${payload.openAsks.length} asks, ${payload.waitingDemand.length} waiting demand).`,
        };
        draft.exchangeLab.lastResult = res;
        pushToast(res.summary, 'good');
      } catch {
        const res: LiveTriggerResult = { ok: false, summary: 'Failed to export Exchange Lab JSON file.' };
        draft.exchangeLab.lastResult = res;
        pushToast(res.summary, 'bad');
      }
      playSfx('click');
      uiDirty = true;
      renderAll(true);
      break;
    }
    case 'exlab-co-copy-json': {
      const logs = getFilteredCompanyEvents(state, draft.exchangeLab);
      const json = JSON.stringify(logs, null, 2);
      const copyWithFallback = async (): Promise<boolean> => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(json);
            return true;
          }
        } catch {
          // fallback below
        }
        try {
          const ta = document.createElement('textarea');
          ta.value = json;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return ok;
        } catch {
          return false;
        }
      };
      void copyWithFallback().then((ok) => {
        const res: LiveTriggerResult = ok
          ? { ok: true, summary: `Copied ${logs.length} event track entries for #${draft.exchangeLab.selectedCompanyId} (JSON) to clipboard.` }
          : { ok: false, summary: `Could not access clipboard (${logs.length} entries ready).` };
        draft.exchangeLab.lastResult = res;
        pushToast(res.summary, ok ? 'good' : 'warn');
        uiDirty = true;
        renderAll(true);
      });
      playSfx('click');
      break;
    }
    case 'exlab-copy-json': {
      const logs = getFilteredExchangeLogs(state, draft.exchangeLab);
      const json = JSON.stringify(logs, null, 2);
      const copyWithFallback = async (): Promise<boolean> => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(json);
            return true;
          }
        } catch {
          // fallback below
        }
        try {
          const ta = document.createElement('textarea');
          ta.value = json;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return ok;
        } catch {
          return false;
        }
      };
      void copyWithFallback().then((ok) => {
        const res: LiveTriggerResult = ok
          ? { ok: true, summary: `Copied ${logs.length} trace log entries (JSON) to clipboard.` }
          : { ok: false, summary: `Could not access clipboard (${logs.length} entries ready).` };
        draft.exchangeLab.lastResult = res;
        pushToast(res.summary, ok ? 'good' : 'warn');
        uiDirty = true;
        renderAll(true);
      });
      playSfx('click');
      break;
    }
    case 'start-research': {
      const item = target.dataset.item as ResourceId;
      startQualityResearch(state, item, simCallbacks);
      break;
    }
    case 'roll-patents': {
      const item = target.dataset.item as ResourceId;
      const units = Number(target.dataset.units ?? target.dataset.qty ?? 1) || 1;
      if (rollPatents(state, item, units, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'hire-exec': {
      const id = target.dataset.id ?? '';
      hireExecutive(state, id, simCallbacks);
      break;
    }
    case 'dismiss-exec': {
      const role = target.dataset.role as ExecutiveRole;
      dismissExecutive(state, role, simCallbacks);
      break;
    }
    case 'refresh-candidates': {
      refreshCandidates(state, simCallbacks);
      break;
    }
    case 'enc-mode': {
      const m = target.dataset.mode;
      draft.encMode =
        m === 'buildings'
          ? 'buildings'
          : m === 'companies'
            ? 'companies'
            : m === 'misc'
              ? 'misc'
              : 'items';
      if (draft.encMode === 'misc') {
        draft.encMiscView = 'menu';
      }
      draft.encSelectedType = null;
      draft.encSelectedId = null;
      draft.rosterSelectedCompanyId = null;
      playSfx('click');
      break;
    }
    case 'open-roster-200': {
      draft.drawerOpen = false;
      draft.encMode = 'companies';
      draft.encSelectedType = null;
      draft.encSelectedId = null;
      draft.rosterSelectedCompanyId = null;
      state.selectedTab = 'encyclopedia';
      playSfx('click');
      break;
    }
    case 'open-roster-profile': {
      const cid = target.dataset.companyId ?? '';
      if (cid) {
        draft.drawerOpen = false;
        draft.encMode = 'companies';
        draft.encSelectedType = null;
        draft.encSelectedId = null;
        draft.rosterSelectedCompanyId = cid;
        state.selectedTab = 'encyclopedia';
        playSfx('click');
      }
      break;
    }
    case 'roster-close-profile': {
      draft.rosterSelectedCompanyId = null;
      playSfx('click');
      break;
    }
    case 'roster-profile-filter-tag': {
      const tag = target.dataset.tag ?? '';
      const side = target.dataset.side === 'buy' || target.dataset.side === 'sell' ? target.dataset.side : 'any';
      draft.rosterSelectedCompanyId = null;
      draft.rosterTagFilter = tag;
      draft.rosterTagSide = side;
      playSfx('click');
      break;
    }
    case 'roster-tag-side': {
      const side = target.dataset.side;
      draft.rosterTagSide = side === 'buy' || side === 'sell' ? side : 'any';
      playSfx('click');
      break;
    }
    case 'roster-filter-tag': {
      const tag = target.dataset.tag ?? '';
      const side = target.dataset.side === 'buy' || target.dataset.side === 'sell' ? target.dataset.side : 'any';
      if (draft.rosterTagFilter === tag && draft.rosterTagSide === side) {
        draft.rosterTagFilter = '';
        draft.rosterTagSide = 'any';
      } else {
        draft.rosterTagFilter = tag;
        draft.rosterTagSide = side;
      }
      playSfx('click');
      break;
    }
    case 'roster-toggle-card': {
      const cid = target.dataset.companyId ?? '';
      if (cid) {
        draft.rosterSelectedCompanyId = cid;
        playSfx('click');
      }
      break;
    }
    case 'roster-clear-filters': {
      draft.rosterSearch = '';
      draft.rosterTagFilter = '';
      draft.rosterTagSide = 'any';
      draft.rosterSpecialtyFilter = 'all';
      playSfx('click');
      break;
    }
    case 'enc-cat': {
      draft.encCategory = target.dataset.cat ?? 'all';
      playSfx('click');
      break;
    }
    case 'enc-open-item': {
      const item = target.dataset.item ?? '';
      if (item) {
        draft.modal = null;
        openEncItemInDraft(draft, item);
        state.selectedTab = 'encyclopedia';
        playSfx('click');
      }
      break;
    }
    case 'enc-open-building': {
      const btype = target.dataset.building ?? '';
      if (btype) {
        draft.modal = null;
        openEncBuildingInDraft(draft, btype);
        state.selectedTab = 'encyclopedia';
        playSfx('click');
      }
      break;
    }
    case 'enc-toggle-chart': {
      draft.encShowPriceChart = !draft.encShowPriceChart;
      playSfx('click');
      break;
    }
    case 'wiki-step': {
      const field = target.dataset.field ?? '';
      const delta = Number(target.dataset.delta) || 0;
      if (field === 'level') {
        draft.encCalcLevel = Math.max(1, (draft.encCalcLevel ?? 1) + delta);
      } else if (field === 'quality') {
        const curItem = draft.encSelectedType === 'item' ? (draft.encSelectedId ?? '') : '';
        draft.encCalcQuality = curItem && !itemSupportsQuality(curItem)
          ? 0
          : Math.max(0, Math.min(12, (draft.encCalcQuality ?? 0) + delta));
      } else if (field === 'robots') {
        draft.encCalcRobots = delta > 0 ? true : delta < 0 ? false : !draft.encCalcRobots;
      } else if (field === 'speed') {
        const cur = draft.encCalcSpeedBonusPct ?? Math.round((getProductionSpeedMult(state) - 1) * 100);
        draft.encCalcSpeedBonusPct = Math.max(-50, Math.min(300, cur + delta));
      } else if (field === 'ao') {
        const cur = draft.encCalcAoPct ?? Math.round(getEffectiveAoPct(state));
        draft.encCalcAoPct = Math.max(0, Math.min(200, cur + delta));
      }
      playSfx('click');
      break;
    }
    case 'wiki-set-level': {
      const lv = Math.max(1, Number(target.dataset.level) || 1);
      draft.encCalcLevel = lv;
      playSfx('click');
      break;
    }
    case 'enc-back': {
      if (draft.encHistoryIdx > 0) {
        draft.encHistoryIdx -= 1;
        const entry = draft.encHistory[draft.encHistoryIdx];
        if (entry) {
          draft.encSelectedType = entry.type;
          draft.encSelectedId = entry.id;
          draft.encMode = entry.type === 'building' ? 'buildings' : 'items';
        }
        playSfx('click');
      }
      break;
    }
    case 'enc-forward': {
      if (draft.encHistoryIdx < draft.encHistory.length - 1) {
        draft.encHistoryIdx += 1;
        const entry = draft.encHistory[draft.encHistoryIdx];
        if (entry) {
          draft.encSelectedType = entry.type;
          draft.encSelectedId = entry.id;
          draft.encMode = entry.type === 'building' ? 'buildings' : 'items';
        }
        playSfx('click');
      }
      break;
    }
    case 'enc-clear': {
      draft.encSelectedType = null;
      draft.encSelectedId = null;
      playSfx('click');
      break;
    }
    case 'jump-market': {
      const item = target.dataset.item as ResourceId | undefined;
      if (item) {
        state.selectedMarketItem = item;
        state.selectedMarketQuality = 0;
      }
      state.selectedTab = 'market';
      playSfx('click');
      break;
    }
    case 'jump-rd': {
      state.selectedTab = 'hq';
      state.selectedHqSubTab = 'rd';
      playSfx('click');
      break;
    }
    case 'jump-plot': {
      const idx = Number(target.dataset.plot);
      if (Number.isFinite(idx) && idx >= 0 && idx < 12) {
        state.selectedPlot = idx;
        draft.showBuildingMore = false;
        draft.selectedRecipeId = null;
        state.selectedTab = 'map';
        playSfx('click');
      }
      break;
    }
    case 'jump-sales-office': {
      const soPlot = state.plots.find((p) => p.buildingType === 'sales_offices');
      if (soPlot) {
        state.selectedPlot = soPlot.index;
        state.selectedTab = 'map';
      } else {
        const emptyIdx = state.plots.findIndex((p, i) => i < state.unlockedSlots && !p.buildingType);
        state.selectedPlot = emptyIdx >= 0 ? emptyIdx : 0;
        draft.buildCategory = 'Sales';
        draft.buildSearch = 'sales';
        state.selectedTab = 'map';
      }
      playSfx('click');
      break;
    }
    case 'jump-rd-search': {
      const itemName = target.dataset.item ?? '';
      draft.rdCategory = 'all';
      draft.rdSearch = itemName;
      state.selectedTab = 'hq';
      state.selectedHqSubTab = 'rd';
      playSfx('click');
      break;
    }
    case 'mark-news-read': {
      state.notificationsRead = state.newsFeed.length;
      playSfx('click');
      break;
    }
    case 'place-buy-order': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      if (placeExchangeBuyOrder(state, item, q, draft.marketQty, getSpotPrice(state, item, q), simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'cancel-exch-order': {
      const id = target.dataset.id ?? '';
      cancelExchangeOrder(state, id, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'cancel-outgoing': {
      const id = target.dataset.id ?? '';
      cancelOutgoingContract(state, id, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'issue-bond': {
      const amt = Number(target.dataset.amt) || 5000;
      if (issueBond(state, amt, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'call-bond': {
      const id = target.dataset.id ?? '';
      if (callIssuedBond(state, id, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'buy-bond': {
      const issuer = target.dataset.issuer ?? 'NPC Corp';
      const rate = Number(target.dataset.rate) || 0.7;
      const rating = (target.dataset.rating as CreditRating) ?? 'BBB';
      if (buyNpcBond(state, issuer, 5000, rate, rating, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'so-search': {
      const plot = Number(target.dataset.plot);
      if (startSalesOfficeSearch(state, plot, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'so-deliver': {
      const plot = Number(target.dataset.plot);
      const id = target.dataset.id ?? '';
      if (deliverSalesOfficeOrder(state, plot, id, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'so-reject': {
      const plot = Number(target.dataset.plot);
      const id = target.dataset.id ?? '';
      rejectSalesOfficeOrder(state, plot, id, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'rest-open': {
      const plot = Number(target.dataset.plot);
      const saladEl = document.getElementById('rest-salad') as HTMLSelectElement | null;
      const mainEl = document.getElementById('rest-main') as HTMLSelectElement | null;
      const drinkEl = document.getElementById('rest-drink') as HTMLSelectElement | null;
      const priceEl = document.getElementById('rest-price') as HTMLInputElement | null;
      const qmodeEl = document.getElementById('rest-qmode') as HTMLSelectElement | null;
      const saladItem = (saladEl?.value ?? 'apples') as ResourceId;
      const mainItem = (mainEl?.value ?? 'steaks') as ResourceId;
      const drinkItem = (drinkEl?.value ?? 'water') as ResourceId;
      const menuPrice = Number(priceEl?.value ?? 120) || 120;
      const qMode: 'low' | 'high' = qmodeEl?.value === 'high' ? 'high' : 'low';
      if (startRestaurantCycle(state, plot, menuPrice, saladItem, mainItem, drinkItem, qMode, false, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'rest-reconstruct': {
      const plot = Number(target.dataset.plot);
      if (reconstructRestaurantStyle(state, plot, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'rec-toggle-renew': {
      const plot = Number(target.dataset.plot);
      toggleRecreationAutoRenew(state, plot, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'train-exec': {
      const role = target.dataset.role as ExecutiveRole;
      if (trainExecutive(state, role, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'unlock-staff-slot': {
      if (unlockExtraStaffSlot(state, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    // ---------- v2 Warehouse, Bonds, Execs, Apprentices, Auctions, Profile, Chat, Tx ----------
    case 'wh-toggle-block': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const blocked = toggleLotBlocked(state, item, q);
      pushToast(blocked ? 'Lot blocked from production, retail & sales.' : 'Lot unblocked.', 'info');
      persistActiveSave();
      break;
    }
    case 'wh-toggle-lock': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const locked = toggleLotLocked(state, item, q);
      pushToast(locked ? 'Lot locked against accidental sale.' : 'Lot unlocked.', 'info');
      persistActiveSave();
      break;
    }
    case 'wh-toggle-showcase': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const shown = toggleLotShowcase(state, item, q);
      pushToast(shown ? 'Featured on Company Profile!' : 'Removed from Company Profile.', 'info');
      persistActiveSave();
      break;
    }
    case 'wh-toggle-blocked-only': {
      draft.whShowBlockedOnly = !draft.whShowBlockedOnly;
      playSfx('click');
      break;
    }
    case 'issue-bond-custom': {
      if (
        issueBond(
          state,
          draft.bondCustomPrincipal,
          simCallbacks,
          draft.bondCustomRatePct
        )
      ) {
        persistActiveSave();
      }
      break;
    }
    case 'buy-bond-listing': {
      const id = target.dataset.id ?? '';
      if (buyBondFromListing(state, id, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'sell-held-bond': {
      const id = target.dataset.id ?? '';
      if (sellHeldBond(state, id, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'train-exec-course': {
      const role = target.dataset.role as ExecutiveRole;
      const course = target.dataset.course as keyof ExecutiveSkills;
      if (trainExecutive(state, role, simCallbacks, course)) {
        persistActiveSave();
      }
      break;
    }
    case 'resolve-exec-strike': {
      const role = target.dataset.role as ExecutiveRole;
      const raisePct = Number(target.dataset.raise) || 5;
      if (resolveExecutiveStrike(state, role, raisePct, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'hire-apprentice': {
      const role = target.dataset.role as ExecutiveRole;
      if (hireApprentice(state, role, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'train-apprentice': {
      const id = target.dataset.id ?? '';
      const course = target.dataset.course as keyof ExecutiveSkills;
      if (trainApprentice(state, id, course, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'promote-apprentice': {
      const id = target.dataset.id ?? '';
      if (promoteApprenticeToExec(state, id, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'dismiss-apprentice': {
      const id = target.dataset.id ?? '';
      dismissApprentice(state, id, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'place-auction-bid': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const aucId = target.dataset.auction ?? '';
      const inputId = target.dataset.input;
      const inpEl = inputId ? (document.getElementById(inputId) as HTMLInputElement | null) : null;
      const bid = Number(inpEl?.value || target.dataset.bid) || 0;
      if (placeAuctionBid(state, aucId, bid, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'withdraw-auction-bid': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const aucId = target.dataset.auction ?? '';
      if (withdrawAuctionBid(state, aucId, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'unlock-similar-auctions': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const bType = target.dataset.building ?? '';
      if (bType && unlockSimilarAuctions(state, bType, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'choose-speed-bonus': {
      const choice = target.dataset.choice === 'sales' ? 'sales' : 'prod';
      if (chooseLevelUpSpeedBonus(state, choice, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'realign-speed-bonus': {
      const inp = document.getElementById('realign-prod-input') as HTMLInputElement | null;
      const newProd = inp ? Number(inp.value) : Math.max(0, (state.prodSpeedLevels ?? 0) - 1);
      if (realignLevelUpSpeedBonuses(state, newProd, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'place-reposition': {
      const queueId = target.dataset.queueId ?? '';
      const plotIdx = Number(target.dataset.plot ?? 0);
      if (queueId && placeFromRepositionQueue(state, queueId, plotIdx, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'sim-module': {
      if (!draft.simulator) draft.simulator = createDefaultSimulatorState(state);
      const mod = target.dataset.module as SimModuleId | undefined;
      if (mod) {
        draft.simulator.activeModule = mod;
        playSfx('click');
      }
      break;
    }
    case 'sim-save-scenario': {
      if (!draft.simulator) draft.simulator = createDefaultSimulatorState(state);
      if (!Array.isArray(state.simSavedScenarios)) state.simSavedScenarios = [];
      state.simSavedScenarios.unshift({
        id: `SIM-${Date.now()}`,
        module: draft.simulator.activeModule,
        name: `${draft.simulator.activeModule.toUpperCase()} — ${draft.simulator.chainProductId}`,
        payload: { ...draft.simulator },
        savedAtDay: state.day,
      });
      if (state.simSavedScenarios.length > 20) state.simSavedScenarios.pop();
      pushToast('Saved Simulator scenario.', 'good');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'sim-copy-buy-msg': {
      const msg = target.dataset.msg ?? '';
      if (msg && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(msg).catch(() => {});
      }
      pushToast('Copied buy message to clipboard.', 'good');
      playSfx('click');
      break;
    }
    case 'gfx-preset': {
      const preset = target.dataset.preset as 'low' | 'balanced' | 'high' | undefined;
      if (preset === 'low' || preset === 'balanced' || preset === 'high') {
        applyGraphicsPreset(state, preset);
        pushToast(`Applied ${preset.toUpperCase()} graphics preset.`, 'good');
        playSfx('click');
        persistActiveSave();
      }
      break;
    }
    case 'reset-settings': {
      resetGameSettings(state, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'restock-prod': {
      const plotIdx = Number(target.dataset.plot);
      const recipeId = target.dataset.recipe ?? '';
      const batches = Number(target.dataset.batches ?? 1) || 1;
      const confirmKey = `${plotIdx}:${recipeId}:${batches}`;
      const nowMs = Date.now();
      const confirmed = lastRestockConfirmKey === confirmKey && nowMs - lastRestockConfirmAt < 10_000;
      if (recipeId) {
        if (restockMissingProductionInputs(state, plotIdx, recipeId, batches, simCallbacks, confirmed)) {
          lastRestockConfirmKey = null;
          persistActiveSave();
        } else {
          lastRestockConfirmKey = confirmKey;
          lastRestockConfirmAt = nowMs;
        }
      }
      break;
    }
    case 'exchange-sb-cash': {
      const boosts = Number(target.dataset.boosts ?? 1) || 1;
      if (exchangeSimBoostsForCash(state, boosts, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'acct-diff-mode': {
      const mode = target.dataset.mode as 'today_vs_yesterday' | 'today_vs_7d' | 'by_stream' | undefined;
      if (mode) {
        draft.accountingDiffMode = mode;
        playSfx('click');
      }
      break;
    }
    case 'create-standing-order': {
      createStandingOrder(
        state,
        {
          partnerId: draft.contractPartner,
          direction: draft.contractDirection,
          itemId: draft.contractItem,
          quality: draft.contractQuality,
          dailyQty: Math.max(1, draft.standingOrderQty || 10),
          unitPrice: Math.max(0.05, draft.standingOrderPrice || getSpotPrice(state, draft.contractItem, draft.contractQuality)),
          enabled: true,
        },
        simCallbacks
      );
      persistActiveSave();
      break;
    }
    case 'toggle-standing-order': {
      toggleStandingOrder(state, target.dataset.id ?? '');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'delete-standing-order': {
      deleteStandingOrder(state, target.dataset.id ?? '');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'add-price-alert': {
      const item = (target.dataset.item as ResourceId) || state.selectedMarketItem;
      const price = draft.priceAlertPrice > 0 ? draft.priceAlertPrice : getSpotPrice(state, item, 0);
      addPriceAlert(state, item, draft.priceAlertCond, price, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'toggle-price-alert': {
      togglePriceAlert(state, target.dataset.id ?? '');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'delete-price-alert': {
      deletePriceAlert(state, target.dataset.id ?? '');
      playSfx('click');
      persistActiveSave();
      break;
    }
    case 'set-zone-label': {
      const row = Number(target.dataset.row ?? 0);
      const presets = ['', 'Extraction', 'Manufacturing', 'Retail Strip', 'HQ & R&D', 'Power Hub'];
      const cur = (state.campusZoneLabels ?? []).find((z) => z.row === row)?.label ?? '';
      const nextIdx = (presets.indexOf(cur) + 1) % presets.length;
      setCampusZoneLabel(state, row, presets[nextIdx], '#2e7bb5', simCallbacks);
      persistActiveSave();
      break;
    }
    case 'buyout-auction': {
      if (AUCTIONS_LOCKED) {
        pushToast('Building Auctions are coming soon while the live Exchange rolls out.', 'info');
        break;
      }
      const aucId = target.dataset.auction ?? '';
      if (buyNowAuction(state, aucId, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'commit-gov-order': {
      const ordId = target.dataset.order ?? '';
      if (commitGovOrder(state, ordId, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'fulfill-gov-order': {
      const ordId = target.dataset.order ?? '';
      if (fulfillGovOrder(state, ordId, simCallbacks)) {
        persistActiveSave();
      }
      break;
    }
    case 'tx-cat': {
      draft.txFilterCategory = target.dataset.cat ?? 'all';
      playSfx('click');
      break;
    }
    case 'select-library-guide': {
      draft.librarySelectedGuide = target.dataset.guide ?? 'beginner';
      playSfx('click');
      break;
    }
    case 'set-profile-icon': {
      updateCompanyProfile(state, { logoIcon: target.dataset.icon ?? '🏢' }, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'set-profile-color': {
      updateCompanyProfile(state, { logoColor: target.dataset.color ?? '#2f7bb5' }, simCallbacks);
      persistActiveSave();
      break;
    }
    case 'toggle-profile-tag': {
      const tag = target.dataset.tag ?? '';
      if (tag) {
        const cur = [...(state.companyTags ?? [])];
        const idx = cur.indexOf(tag);
        if (idx >= 0) cur.splice(idx, 1);
        else if (cur.length < 5) cur.push(tag);
        updateCompanyProfile(state, { tags: cur }, simCallbacks);
        persistActiveSave();
      }
      break;
    }
    case 'save-profile': {
      updateCompanyProfile(
        state,
        {
          name: draft.companyNameDraft || state.companyName,
          bio: draft.profileBioDraft || state.companyBio,
        },
        simCallbacks
      );
      persistActiveSave();
      break;
    }
    case 'select-chat-channel': {
      const ch = target.dataset.channel as typeof draft.selectedChatChannel;
      if (ch) {
        draft.selectedChatChannel = ch;
        playSfx('click');
      }
      break;
    }
    case 'send-chat': {
      const ch = (target.dataset.channel as 'general' | 'trade' | 'help') || 'general';
      const sentText = draft.chatDraft;
      if (postChatMessage(state, ch, sentText, simCallbacks)) {
        draft.chatDraft = '';
        const latestMsg = state.chatMessages[state.chatMessages.length - 1];
        if (latestMsg && latestMsg.isPlayer) {
          const msgId = latestMsg.id;
          const nowMs = Date.now();
          const recentLines = state.chatMessages
            .filter((m) => m.channel === ch && m.id !== msgId)
            .slice(-4)
            .map((m) => `${m.authorName}: ${m.text}`);
          const roster = applyRoster200Overrides(getRoster200(state.roster200Seed), state.roster200Overrides);

          draft.roomRouteDiagnostics[msgId] = {
            messageId: msgId,
            channel: ch,
            playerText: latestMsg.text,
            timestampMs: nowMs,
            status: 'pending',
            modelUsed: 'gemini-decision-2',
            latencyMs: 0,
            threshold: 0.5,
            rawJson: '',
            inputTokensEst: 0,
            outputTokensEst: 0,
            totalTokensEst: 0,
            avgTokensPerCompany: 0,
            payloadOverBudget: false,
            questionCount: roster.length,
            yesCompanies: [],
            noCompanies: [],
            lastSpokeUpdated: false,
          };
          draft.roomRouteExpanded[msgId] = true;

          void routeRoomMessage({
            messageId: msgId,
            roster,
            ctx: {
              channel: ch,
              playerName: state.companyName,
              playerLevel: state.playerLevel,
              playerCash: state.cash,
              message: latestMsg.text,
              recentLines,
              nowMs,
            },
          }).then((diag) => {
            if (diag.status === 'ok' && draft.roomRouteUpdateLastSpoke && diag.yesCompanies.length > 0) {
              const spokenAt = Date.now();
              state.roster200Overrides = state.roster200Overrides ?? {};
              for (const c of diag.yesCompanies) {
                state.roster200Overrides[c.id] = {
                  ...(state.roster200Overrides[c.id] ?? {}),
                  lastSpokeMs: spokenAt,
                };
              }
              diag.lastSpokeUpdated = true;
              persistActiveSave();
            }
            draft.roomRouteDiagnostics[msgId] = diag;
            renderAll(true);
          });
        }
        persistActiveSave();
        window.requestAnimationFrame(() => {
          const list = workspaceEl.querySelector('[data-scroll-id="chat-room-msgs"]') as HTMLElement | null;
          if (list) list.scrollTop = list.scrollHeight;
        });
      }
      break;
    }
    case 'toggle-room-route': {
      const msgId = target.dataset.msgId;
      if (msgId) {
        draft.roomRouteExpanded[msgId] = draft.roomRouteExpanded[msgId] === false;
        playSfx('click');
      }
      break;
    }
    case 'toggle-room-route-no': {
      const msgId = target.dataset.msgId;
      if (msgId) {
        draft.roomRouteNoExpanded[msgId] = !draft.roomRouteNoExpanded[msgId];
        playSfx('click');
      }
      break;
    }
    case 'toggle-room-route-lastspoke': {
      draft.roomRouteUpdateLastSpoke = !draft.roomRouteUpdateLastSpoke;
      playSfx('click');
      break;
    }
    case 'select-dm-partner': {
      draft.selectedPartnerId = target.dataset.partner ?? null;
      playSfx('click');
      break;
    }
    case 'open-partner-dm': {
      draft.modal = null;
      draft.viewingCompanyId = null;
      draft.selectedPartnerId = target.dataset.partner ?? null;
      draft.selectedChatChannel = 'dms';
      state.selectedTab = 'chat';
      playSfx('click');
      break;
    }
    case 'send-dm': {
      const pid = target.dataset.partner ?? draft.selectedPartnerId ?? '';
      if (pid && sendPartnerDm(state, pid, draft.dmDraft, simCallbacks)) {
        const aiC = state.aiCompanies?.[pid];
        if (aiC && state.aiSettings?.enabled && aiC.enabled && draft.aiServerConfigured) {
          aiC.lastStatus = 'thinking';
        }
        draft.dmDraft = '';
        persistActiveSave();
        window.requestAnimationFrame(() => {
          const list = workspaceEl.querySelector('[data-scroll-id="chat-dm-msgs"]') as HTMLElement | null;
          if (list) list.scrollTop = list.scrollHeight;
        });
      }
      break;
    }
    case 'quick-contract-partner': {
      const pid = target.dataset.partner ?? '';
      if (pid) {
        draft.modal = null;
        draft.viewingCompanyId = null;
        draft.contractPartner = pid;
        state.selectedTab = 'contracts';
        playSfx('click');
      }
      break;
    }
    case 'browse-companies': {
      draft.modal = { kind: 'companies', plotIndex: -1 };
      playSfx('click');
      break;
    }
    case 'view-company': {
      const pid = target.dataset.partner ?? '';
      if (pid) {
        const rawPlot = target.dataset.plot;
        const plotIdx = rawPlot !== undefined ? Number(rawPlot) : 0;
        draft.modal = null;
        draft.drawerOpen = false;
        draft.viewingCompanyId = pid;
        draft.viewingCompanyTab = 'map';
        const maxPlotIdx = Math.max(0, (state.aiCompanies?.[pid]?.plots.length ?? MAX_BUILDING_PLOTS) - 1);
        draft.viewingCompanyPlot = Number.isFinite(plotIdx) ? Math.max(0, Math.min(maxPlotIdx, Math.floor(plotIdx))) : 0;
        playSfx('click');
      }
      break;
    }
    case 'company-view-tab': {
      const tab = target.dataset.tab as 'map' | 'profile' | 'executives' | undefined;
      if (tab === 'map' || tab === 'profile' || tab === 'executives') {
        draft.viewingCompanyTab = tab;
        playSfx('click');
      }
      break;
    }
    case 'exit-company-view': {
      draft.viewingCompanyId = null;
      playSfx('click');
      break;
    }
    case 'company-quick-deal': {
      const pid = target.dataset.partner ?? '';
      const dir = (target.dataset.dir === 'sell_to_player' ? 'sell_to_player' : 'buy_from_player') as ContractDirection;
      const itemId = target.dataset.item as ResourceId;
      if (pid && itemId) {
        draft.modal = null;
        draft.viewingCompanyId = null;
        draft.contractPartner = pid;
        draft.contractDirection = dir;
        draft.contractItem = itemId;
        draft.contractQuality = 0;
        const spot = getSpotPrice(state, itemId, 0);
        draft.contractPrice = Math.round(spot * (dir === 'sell_to_player' ? 0.94 : 1.04) * 100) / 100;
        state.selectedTab = 'contracts';
        playSfx('click');
      }
      break;
    }
  }

  uiDirty = true;
  renderAll(true);
  syncWindowGame();
});

document.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement | null;
  if (!el) return;
  if (el.dataset.robotQualitySelect) {
    const q = Math.max(0, Math.min(12, Math.floor(Number(el.value) || 0)));
    draft.robotQuality = q;
    playSfx('click');
    renderAll(true);
    return;
  }
  if (el.dataset.aiSetting) {
    const k = el.dataset.aiSetting;
    if (k === 'plannerModel') {
      updateAiModelSettings(state, { plannerModel: el.value as AiPlannerModel });
      pushToast(`AI planner model set to ${el.value}.`, 'info');
    } else if (k === 'fallbackModel') {
      updateAiModelSettings(state, { fallbackModel: el.value as AiPlannerModel });
      pushToast(`AI fallback model set to ${el.value}.`, 'info');
    } else if (k === 'thinkingLevel') {
      updateAiModelSettings(state, { thinkingLevel: el.value as AiThinkingLevel });
      pushToast(`Strategy thinking level set to ${el.value}.`, 'info');
    } else if (k === 'dmThinkingLevel') {
      updateAiModelSettings(state, { dmThinkingLevel: el.value as AiThinkingLevel });
      pushToast(`DM reply thinking level set to ${el.value}.`, 'info');
    }
    playSfx('click');
    persistActiveSave();
    renderAll(true);
    return;
  }
  if (el.dataset.ailab) {
    const k = el.dataset.ailab;
    if (k === 'mode') draft.aiLab.mode = el.value as AiLabMode;
    else if (k === 'dmRouteMode') draft.aiLab.dmRouteMode = el.value as AiLabDmRouteMode;
    else if (k === 'partnerId') draft.aiLab.partnerId = el.value;
    else if (k === 'condition') draft.aiLab.condition = el.value as AiLabCondition;
    else if (k === 'economyOverride') draft.aiLab.economyOverride = el.value as 'live' | 'recession' | 'normal' | 'boom';
    else if (k === 'plannerModel') draft.aiLab.plannerModel = el.value as AiPlannerModel;
    else if (k === 'thinkingLevel') draft.aiLab.thinkingLevel = el.value as AiThinkingLevel;
    draft.aiLab.promptDirty = false;
    playSfx('click');
    renderAll(true);
    return;
  }
  if (el.dataset.ailabCheck) {
    const k = el.dataset.ailabCheck;
    const checked = Boolean((el as HTMLInputElement).checked);
    if (k === 'dryRun') draft.aiLab.dryRun = checked;
    else if (k === 'includeTools') draft.aiLab.includeTools = checked;
    else if (k === 'preferFallback') draft.aiLab.preferFallback = checked;
    playSfx('click');
    renderAll(true);
    return;
  }
  if (el.dataset.exlab) {
    const k = el.dataset.exlab;
    if (k === 'selectedItemId') {
      draft.exchangeLab.selectedItemId = el.value as ResourceId;
      draft.exchangeLab.selectedQuality = sanitizeItemQuality(
        draft.exchangeLab.selectedItemId,
        draft.exchangeLab.selectedQuality
      );
    } else if (k === 'selectedQuality') {
      draft.exchangeLab.selectedQuality = sanitizeItemQuality(
        draft.exchangeLab.selectedItemId,
        Number(el.value) || 0
      );
    } else if (k === 'selectedCompanyId') draft.exchangeLab.selectedCompanyId = el.value;
    else if (k === 'companyEventTypeFilter') draft.exchangeLab.companyEventTypeFilter = el.value as 'all' | LiveExchangeEventType;
    else if (k === 'logTypeFilter') draft.exchangeLab.logTypeFilter = el.value as 'all' | LiveExchangeEventType;
    else if (k === 'logItemFilter') draft.exchangeLab.logItemFilter = el.value as 'all' | ResourceId;
    playSfx('click');
    renderExchangeLabFast();
    return;
  }
  if (el.dataset.exlabChartQ !== undefined) {
    const q = Math.max(0, Math.min(12, Math.floor(Number(el.dataset.exlabChartQ) || 0)));
    const vis = ensureChartVisibleQualities(draft.exchangeLab);
    vis[q] = Boolean((el as HTMLInputElement).checked);
    playSfx('click');
    renderExchangeLabFast();
    return;
  }
  if (el.dataset.action === 'select-market-quality') {
    state.selectedMarketQuality = sanitizeItemQuality(state.selectedMarketItem, Number(el.value) || 0);
    renderAll(true);
    return;
  }
  if (el.id === 'mob-chart-q-select') {
    draft.mobileChartQuality =
      !itemSupportsQuality(state.selectedMarketItem)
        ? 0
        : el.value === 'all'
          ? 'all'
          : Math.max(0, Math.min(12, Number(el.value) || 0));
    playSfx('click');
    renderAll(true);
    return;
  }
  if (el.dataset.wikiCalc) {
    const wc = el.dataset.wikiCalc;
    if (wc === 'level') draft.encCalcLevel = Math.max(1, Number(el.value) || 1);
    else if (wc === 'quality') {
      const curItem = draft.encSelectedType === 'item' ? (draft.encSelectedId ?? '') : '';
      draft.encCalcQuality = curItem && !itemSupportsQuality(curItem)
        ? 0
        : Math.max(0, Math.min(12, Number(el.value) || 0));
    }
    else if (wc === 'source') draft.encCalcSourceMode = el.value === 'own' ? 'own' : 'spot';
    else if (wc === 'channel') {
      draft.encCalcChannel = el.value === 'contract' ? 'contract' : el.value === 'retail' ? 'retail' : 'exchange';
    } else if (wc === 'robots') {
      draft.encCalcRobots = (el as HTMLInputElement).checked;
    }
    renderAll(true);
    return;
  }
  if (el.dataset.settingToggle) {
    updateGameSetting(state, el.dataset.settingToggle, Boolean((el as HTMLInputElement).checked));
    if (el.dataset.settingToggle === 'qol.mobileMode') {
      draft.drawerOpen = false;
      draft.mobileInspectorOpen = false;
      draft.mobileSelectedRecipeId = null;
      draft.mobileProdQty = '';
      draft.showBuildingMore = false;
      resetRenderCaches();
    }
    playSfx('click');
    persistActiveSave();
    renderAll(true);
    return;
  }
  if (el.dataset.settingSelect) {
    const path = el.dataset.settingSelect;
    const raw = el.value;
    const val =
      path === 'qol.offlineBriefingMinMinutes' || path === 'timeline.snapshotIntervalHours'
        ? Number(raw)
        : raw;
    updateGameSetting(state, path, val);
    if (path === 'qol.accountingDiffDefaultMode' || path === 'gameplay.accountingDiffDefaultMode') {
      draft.accountingDiffMode = raw === 'avg_7d' ? 'today_vs_7d' : (raw as typeof draft.accountingDiffMode);
    }
    playSfx('click');
    persistActiveSave();
    renderAll(true);
    return;
  }
  if (el.dataset.settingNumber) {
    const path = el.dataset.settingNumber;
    const input = el as HTMLInputElement;
    const rawNum = Number(input.value);
    const min = input.min !== '' ? Number(input.min) : -Infinity;
    const max = input.max !== '' ? Number(input.max) : Infinity;
    const clamped = Number.isFinite(rawNum) ? Math.max(min, Math.min(max, rawNum)) : (Number.isFinite(min) ? min : 0);
    updateGameSetting(state, path, clamped);
    playSfx('click');
    persistActiveSave();
    renderAll(true);
    return;
  }
  if (el.dataset.settingRange) {
    updateGameSetting(state, el.dataset.settingRange, Number(el.value));
    persistActiveSave();
    renderAll(true);
    return;
  }
  if (el.dataset.simField) {
    if (!draft.simulator) draft.simulator = createDefaultSimulatorState(state);
    const f = el.dataset.simField as keyof SimulatorUiState;
    const curVal = draft.simulator[f];
    const nextVal = typeof curVal === 'number' ? Number(el.value) : el.value;
    (draft.simulator as unknown as Record<string, unknown>)[f] = nextVal;
    if (f === 'chainProductId' || f === 'chainQuality') {
      draft.simulator.chainQuality = sanitizeItemQuality(
        draft.simulator.chainProductId,
        draft.simulator.chainQuality
      );
    }
    if (f === 'ctrItemId' || f === 'ctrQuality') {
      draft.simulator.ctrQuality = sanitizeItemQuality(
        draft.simulator.ctrItemId,
        draft.simulator.ctrQuality
      );
    }
    renderAll(true);
    return;
  }
  if (el.dataset.simCheck) {
    if (!draft.simulator) draft.simulator = createDefaultSimulatorState(state);
    const f = el.dataset.simCheck as keyof SimulatorUiState;
    (draft.simulator as unknown as Record<string, unknown>)[f] = Boolean((el as HTMLInputElement).checked);
    renderAll(true);
    return;
  }
  const key = el.dataset.draft;
  if (!key) return;
  switch (key) {
    case 'prodBatches':
      draft.prodBatches = Math.max(1, Math.min(48, Number(el.value) || 1));
      break;
    case 'prodUnits':
      draft.prodUnits = Math.max(1, Math.min(50000, Math.round(Number(el.value) || 1)));
      break;
    case 'prodHours':
      draft.prodHours = Math.max(0, Math.min(48, Math.floor(Number(el.value) || 0)));
      break;
    case 'prodMinutes':
      draft.prodMinutes = Math.max(0, Math.min(59, Math.floor(Number(el.value) || 0)));
      break;
    case 'prodInputMode':
      draft.prodInputMode = el.value === 'units' ? 'units' : el.value === 'hours' ? 'hours' : 'qty';
      break;
    case 'prodQuality':
      draft.prodQuality = Math.max(0, Math.min(12, Number(el.value) || 0));
      break;
    case 'retailItemKey': {
      draft.retailItemKey = el.value;
      const [itemId, qStr] = el.value.split(':');
      draft.retailPrice =
        Math.round(getSpotPrice(state, itemId as ResourceId, Number(qStr || 0)) * 1.18 * 100) / 100;
      break;
    }
    case 'retailQty':
      draft.retailQty = Math.max(1, Number(el.value) || 1);
      break;
    case 'retailPrice':
      draft.retailPrice = Math.max(0.1, Number(el.value) || 1);
      break;
    case 'whSellQty':
      draft.whSellQty = Math.max(1, Number(el.value) || 1);
      break;
    case 'whSellPrice':
      draft.whSellPrice = Math.max(0.01, Number(el.value) || 0.01);
      break;
    case 'marketQty':
      draft.marketQty = Math.max(1, Number(el.value) || 1);
      break;
    case 'contractPartner':
      draft.contractPartner = el.value;
      break;
    case 'contractDirection':
      draft.contractDirection = el.value as ContractDirection;
      break;
    case 'contractItem': {
      draft.contractItem = el.value as ResourceId;
      draft.contractQuality = sanitizeItemQuality(draft.contractItem, draft.contractQuality);
      draft.contractPrice =
        Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) /
        100;
      break;
    }
    case 'contractQuality': {
      draft.contractQuality = sanitizeItemQuality(draft.contractItem, Number(el.value) || 0);
      draft.contractPrice =
        Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) /
        100;
      break;
    }
    case 'contractQty':
      draft.contractQty = Math.max(1, Number(el.value) || 1);
      break;
    case 'contractPrice':
      draft.contractPrice = Math.max(0.05, Number(el.value) || 0.05);
      break;
    case 'bondCustomPrincipal':
      draft.bondCustomPrincipal = Math.max(5000, Math.round((Number(el.value) || 5000) / 5000) * 5000);
      break;
    case 'bondCustomRatePct':
      draft.bondCustomRatePct = Math.max(0.5, Math.min(2.0, Number(el.value) || 0.75));
      break;
    case 'bondCustomMaturityDays':
      draft.bondCustomMaturityDays = 14;
      break;
    case 'standingOrderQty':
      draft.standingOrderQty = Math.max(1, Math.round(Number(el.value) || 1));
      break;
    case 'standingOrderPrice':
      draft.standingOrderPrice = Math.max(0.05, Number(el.value) || 0.05);
      break;
    case 'priceAlertCond':
      draft.priceAlertCond = el.value === 'above' ? 'above' : 'below';
      break;
    case 'priceAlertPrice':
      draft.priceAlertPrice = Math.max(0.01, Number(el.value) || 0.01);
      break;
    case 'renameValue':
      draft.renameValue = el.value;
      return;
    case 'companyNameDraft':
      draft.companyNameDraft = el.value;
      return;
    case 'auctionStartBid':
      draft.auctionStartBid = Math.max(1000, Number(el.value) || 1000);
      return;
    case 'auctionDurationHrs':
      draft.auctionDurationHrs = Math.max(1, Math.min(72, Number(el.value) || 12));
      return;
    case 'rosterTagFilter':
      draft.rosterTagFilter = el.value;
      break;
    case 'rosterSpecialtyFilter':
      draft.rosterSpecialtyFilter = el.value || 'all';
      break;
  }
  renderAll(true);
});

function updateMobileProdQtyUi(): void {
  const plot = state.plots[state.selectedPlot];
  const def = plot?.buildingType ? BUILDINGS[plot.buildingType] : undefined;
  const rec = def?.recipes.find((r) => r.id === draft.mobileSelectedRecipeId);
  if (!plot || !rec) return;
  const calc = computeMobileProdCalc(state, plot, rec, draft.mobileProdQty, draft.prodQuality);

  const previewEl = document.getElementById('mob-prod-preview');
  if (previewEl) {
    previewEl.textContent = calc.parsed.summary;
    previewEl.className = `mob-prod-preview ${calc.parsed.valid ? 'valid' : (draft.mobileProdQty.trim() ? 'invalid' : '')}`;
  }
  document.querySelectorAll<HTMLElement>('[data-mob-inp-id]').forEach((chip) => {
    const id = chip.dataset.mobInpId;
    if (id) chip.classList.toggle('missing', Boolean(calc.missingByItem[id]));
  });
  const goWrap = document.getElementById('mob-prod-go-wrap');
  if (goWrap) {
    goWrap.innerHTML = renderMobileProdGoRowHtml(
      plot.index,
      rec.id,
      calc.useQ,
      calc.batches,
      calc.targetUnits,
      calc.hasAllInputs,
      calc.canProduce
    );
  }
}

function updateMobileMarketQtyUi(): void {
  const btn = document.getElementById('mob-mkt-submit-btn') as HTMLButtonElement | null;
  const side = draft.mobileMarketSide === 'sell' ? 'sell' : 'buy';
  const calc = computeMobileMarketAction(state, state.selectedMarketItem, state.selectedMarketQuality, draft.mobileMarketQty, side);
  if (btn) {
    btn.innerHTML = calc.buttonHtml;
    btn.disabled = !calc.canSubmit;
    btn.className = `mob-mkt-submit-btn ${side} ${calc.canSubmit ? 'ready' : ''} ${calc.qty > 0 ? 'has-qty' : ''}`;
  }
  document.querySelectorAll<HTMLElement>('.mob-mkt-row[data-rank-from-bottom]').forEach((row) => {
    const cumQty = Number(row.dataset.cumQty ?? 0);
    const rowQty = Math.max(0, Number(row.dataset.rowQty ?? 0));
    const prevCum = Math.max(0, cumQty - rowQty);
    const taken = calc.qty > 0 ? Math.max(0, Math.min(rowQty, calc.qty - prevCum)) : 0;
    const fillPct = rowQty > 0 ? Math.max(0, Math.min(100, (taken / rowQty) * 100)) : 0;
    const isFull = fillPct >= 99.9;
    const isPartial = fillPct > 0 && !isFull;
    row.style.setProperty('--fill-pct', `${fillPct.toFixed(1)}%`);
    row.classList.toggle('filled', isFull);
    row.classList.toggle('partial', isPartial);
  });
}

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el) return;
  if (el.dataset.ailabInput) {
    const k = el.dataset.ailabInput;
    if (k === 'dmMessage') {
      draft.aiLab.dmMessage = el.value;
      draft.aiLab.promptDirty = false;
    } else if (k === 'cashOverride') {
      draft.aiLab.cashOverride = el.value;
      draft.aiLab.promptDirty = false;
    } else if (k === 'customSystemPrompt') {
      draft.aiLab.customSystemPrompt = el.value;
      draft.aiLab.promptDirty = true;
    } else if (k === 'customUserPrompt') {
      draft.aiLab.customUserPrompt = el.value;
      draft.aiLab.promptDirty = true;
    }
    return;
  }
  if (el.dataset.exlabInput) {
    const k = el.dataset.exlabInput;
    if (k === 'companySearch') draft.exchangeLab.companySearch = el.value;
    else if (k === 'companyEventSearch') draft.exchangeLab.companyEventSearch = el.value;
    else if (k === 'logCompanyFilter') draft.exchangeLab.logCompanyFilter = el.value;
    renderExchangeLabFast();
    return;
  }
  const di = el.dataset.draftInput;
  if (di === 'mobileProdQty') {
    draft.mobileProdQty = el.value;
    updateMobileProdQtyUi();
    return;
  }
  if (di === 'mobileMarketQty') {
    draft.mobileMarketQty = el.value;
    updateMobileMarketQtyUi();
    return;
  }
  if (di === 'mobScratchpadText') {
    draft.mobScratchpadText = el.value;
    try {
      localStorage.setItem('apex_mob_notes_v1', el.value);
    } catch {
      // ignore storage errors
    }
    return;
  }
  if (di === 'prodSmartInput' || di === 'encSearch' || di === 'rosterSearch' || di === 'txSearch' || di === 'profileBioDraft' || di === 'companyNameDraft' || di === 'chatDraft' || di === 'dmDraft' || di === 'timeSkipInput' || di === 'marketSearch') {
    const selStart = el.selectionStart ?? el.value.length;
    draft[di] = el.value;
    if ((di === 'chatDraft' || di === 'dmDraft') && el instanceof HTMLTextAreaElement) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(120, Math.max(34, el.scrollHeight))}px`;
    }
    if (di === 'prodSmartInput' || di === 'encSearch' || di === 'rosterSearch' || di === 'txSearch' || di === 'marketSearch') {
      renderAll(true);
      const restored = workspaceEl.querySelector(`input[data-draft-input="${di}"]`) as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        try {
          restored.setSelectionRange(selStart, selStart);
        } catch {
          // ignore
        }
      }
    }
    return;
  }
  if (el.dataset.timelineScrub) {
    draft.timelineScrubIdx = Number(el.value) || 0;
    renderAll(true);
    return;
  }
  if (el.dataset.settingRange) {
    updateGameSetting(state, el.dataset.settingRange, Number(el.value));
    renderAll(true);
    return;
  }
  const key = el.dataset.draft;
  if (el.type === 'range' && key === 'retailPrice') {
    draft.retailPrice = Math.max(0.1, Number(el.value) || 1);
    renderAll(true);
    return;
  }
  if (key === 'renameValue') {
    draft.renameValue = el.value;
    return;
  }
  if (key === 'companyNameDraft') {
    draft.companyNameDraft = el.value;
    return;
  }
  if (
    key === 'buildSearch' ||
    key === 'whSearch' ||
    key === 'marketSearch' ||
    key === 'rdSearch' ||
    key === 'encSearch'
  ) {
    const selStart = el.selectionStart ?? el.value.length;
    draft[key] = el.value;
    renderAll(true);
    const restored = workspaceEl.querySelector(
      `input[data-draft="${key}"]`
    ) as HTMLInputElement | null;
    if (restored) {
      restored.focus();
      restored.setSelectionRange(selStart, selStart);
    }
  }
});

// Keyboard shortcuts (Escape = close modal or drawer; Enter in smart production bar = start production)
window.addEventListener('keydown', (e) => {
  if (state.screen !== 'playing') return;
  const active = document.activeElement as HTMLElement | null;
  const isTyping = Boolean(
    active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)
  );
  if (
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.isComposing &&
    active instanceof HTMLTextAreaElement &&
    (active.dataset.draftInput === 'chatDraft' || active.dataset.draftInput === 'dmDraft')
  ) {
    e.preventDefault();
    const draftKey = active.dataset.draftInput;
    const action = draftKey === 'chatDraft' ? 'send-chat' : 'send-dm';
    const sendBtn = workspaceEl.querySelector(`button[data-action="${action}"]`) as HTMLButtonElement | null;
    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
      window.setTimeout(() => {
        const nextTa = workspaceEl.querySelector(
          `textarea[data-draft-input="${draftKey}"]`
        ) as HTMLTextAreaElement | null;
        if (nextTa && !nextTa.disabled) nextTa.focus();
      }, 0);
    }
    return;
  }
  if (e.key === 'Enter' && active && active.id === 'smart-prod-input') {
    e.preventDefault();
    const goBtn = workspaceEl.querySelector('button[data-action="smart-prod-go"]') as HTMLButtonElement | null;
    if (goBtn && !goBtn.disabled) goBtn.click();
    return;
  }
  if (e.key === 'Escape') {
    if (draft.modal) {
      draft.modal = null;
      renderModal(modalRootEl, state, draft);
    } else if (draft.drawerOpen) {
      draft.drawerOpen = false;
      renderDrawer(drawerRootEl, state, draft, isMuted(), isMusicMuted());
    } else if (draft.viewingCompanyId) {
      draft.viewingCompanyId = null;
      renderAll(true);
    }
    return;
  }
  if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;
  // Backspace navigates back inside Encyclopedia Wiki
  if (e.key === 'Backspace' && state.selectedTab === 'encyclopedia' && draft.encHistoryIdx > 0) {
    e.preventDefault();
    draft.encHistoryIdx -= 1;
    const prev = draft.encHistory[draft.encHistoryIdx];
    if (prev) {
      draft.encSelectedType = prev.type;
      draft.encSelectedId = prev.id;
      draft.encMode = prev.type === 'item' ? 'items' : 'buildings';
    }
    renderAll(true);
    return;
  }
  if (state.settings?.qol?.keyboardShortcutsEnabled === false) return;
  // F-035: Plot & tab keyboard shortcuts
  if (e.key >= '1' && e.key <= '9') {
    const plotIdx = Number(e.key) - 1;
    state.selectedPlot = plotIdx;
    state.selectedTab = 'map';
    draft.showBuildingMore = false;
    draft.selectedRecipeId = null;
    playSfx('click');
    renderAll(true);
    return;
  }
  if (e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    state.selectedPlot = (state.selectedPlot + 1) % Math.max(1, state.unlockedSlots);
    draft.showBuildingMore = false;
    draft.selectedRecipeId = null;
    playSfx('click');
    renderAll(true);
    return;
  }
  const letterTabs: Record<string, TabId> = {
    e: 'market',
    c: 'contracts',
    w: 'warehouse',
    s: 'simulator',
  };
  const nextTab = letterTabs[e.key.toLowerCase()];
  if (nextTab) {
    state.selectedTab = nextTab;
    playSfx('click');
    renderAll(true);
  }
});

function parseTimeSkipSeconds(raw: string): number {
  const s = (raw || '').trim().toLowerCase().replace(/,/g, '');
  if (!s) return 0;
  const maxSec = 7 * 86400;
  // Bare number => hours (e.g. "6" or "0.5")
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.min(maxSec, Math.max(0, Math.round(Number(s) * 3600)));
  }
  let totalSec = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    matched = true;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) continue;
    const unit = m[2];
    if (unit.startsWith('d')) totalSec += val * 86400;
    else if (unit.startsWith('h')) totalSec += val * 3600;
    else if (unit.startsWith('m')) totalSec += val * 60;
    else totalSec += val;
  }
  if (!matched) return 0;
  return Math.min(maxSec, Math.max(0, Math.round(totalSec)));
}

function saveTimestampNow(): void {
  if (state.screen === 'playing') {
    state.lastRealTimestampMs = Date.now();
    persistActiveSave();
  }
}

window.addEventListener('pagehide', saveTimestampNow);
window.addEventListener('beforeunload', saveTimestampNow);

// Catch up wall-clock offline/backgrounded time when player returns to tab
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.screen === 'playing') {
    const caughtUp = syncRealTimeClock(state, simCallbacks);
    const minMins = state.settings?.qol?.offlineBriefingMinMinutes ?? 15;
    const minSecs = minMins * 60;
    if (
      minMins > 0 &&
      caughtUp >= minSecs &&
      state.pendingOfflineSummary &&
      state.settings?.qol?.offlineBriefingEnabled !== false
    ) {
      draft.modal = { kind: 'offline_summary', plotIndex: state.selectedPlot };
    }
    if (caughtUp >= 1) {
      uiDirty = true;
      renderAll(true);
      syncWindowGame();
      persistActiveSave();
    }
  }
});

// ---------- Main Loop & Bootstrap ----------

async function boot(): Promise<void> {
  setStorageWarningHandler((msg) => pushToast(msg, 'warn'));
  applyTheme();
  startBackgroundCanvas(bgCanvas);
  preloadCampusAssets();
  void initAudioAssets();

  const reg = loadSlotRegistry();
  activeSlotId = reg.activeSlotId;
  const saved = await loadState<GameState | null>(SAVE_KEY(), null);
  if (
    saved &&
    (saved.schemaVersion === 1 ||
      saved.schemaVersion === 2 ||
      saved.schemaVersion === 3 ||
      saved.schemaVersion === 4 ||
      saved.schemaVersion === 5) &&
    Number.isFinite(saved.cash)
  ) {
    state = hydrateState(saved);
    resetOrHydrateAiLab(state.aiLabSave);
    draft.companyNameDraft = state.companyName;
    hasSavedRun = true;
    btnContinue.style.display = 'inline-flex';
    applyTheme();
  }

  registerAutoSave(() => (state.screen === 'playing' ? state : null), {
    intervalMs: 12000,
    getKey: () => SAVE_KEY(),
  });

  await aiController.init();
  aiController.start();

  syncWindowGame();

  let lastTs = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    if (state.screen === 'playing') {
      state.speed = 1;
      stepSimulation(state, dt, simCallbacks);
      state.lastRealTimestampMs = Date.now();
    }

    // Expire toasts
    if (toasts.length > 0) {
      let changed = false;
      for (const t of toasts) {
        t.ttl -= dt;
        if (t.ttl <= 0) changed = true;
      }
      if (changed) {
        toasts = toasts.filter((t) => t.ttl > 0);
        renderToasts();
      }
    }

    if (state.screen === 'playing' && (uiDirty || now - lastUiRender >= 400)) {
      lastUiRender = now;
      renderAll(false);
      syncWindowGame();
    }

    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

void boot();
