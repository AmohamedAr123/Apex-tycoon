import { loadState, registerAutoSave, saveState } from './platform';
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
  acceptIncomingContract,
  buyBondFromListing,
  buyNowAuction,
  buyNpcBond,
  callIssuedBond,
  cancelExchangeOrder,
  cancelOutgoingContract,
  cancelProduction,
  cancelRetail,
  constructBuilding,
  createInitialState,
  declineContract,
  deliverSalesOfficeOrder,
  demolishBuilding,
  dismissApprentice,
  dismissExecutive,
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
  issueBond,
  marketBuy,
  marketSell,
  placeAuctionBid,
  placeExchangeBuyOrder,
  postChatMessage,
  promoteApprenticeToExec,
  reconstructRestaurantStyle,
  refreshCandidates,
  rejectSalesOfficeOrder,
  renameBuilding,
  resolveExecutiveStrike,
  rollPatents,
  rushPlotJob,
  sellHeldBond,
  sendOutgoingContract,
  sendPartnerDm,
  startProduction,
  startQualityResearch,
  startRestaurantCycle,
  startRetail,
  startSalesOfficeSearch,
  stepSimulation,
  switchRealm,
  syncRealTimeClock,
  toggleInventoryLock,
  toggleDevMode,
  toggleLotBlocked,
  toggleLotLocked,
  toggleLotShowcase,
  toggleRecreationAutoRenew,
  toggleRobots,
  trainApprentice,
  trainExecutive,
  unlockExtraStaffSlot,
  unlockPlotWithBoosts,
  updateCompanyProfile,
  upgradeBuilding,
  type SimCallbacks,
} from './sim/engine';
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
import {
  createInitialDraft,
  renderDrawer,
  renderModal,
  renderNavbar,
  renderOnboarding,
  renderTopbar,
  renderWorkspace,
  resetRenderCaches,
} from './ui/render';
import { createCampusMapController, preloadCampusAssets } from './ui/campusMap';
import { openEncBuildingInDraft, openEncItemInDraft } from './ui/wiki';

const SAVE_KEY = 'apex_supply_tycoon_v1';

let state: GameState = createInitialState();
let hasSavedRun = false;
const draft = createInitialDraft();
let toasts: ActivityToast[] = [];
let toastSeq = 1;
let uiDirty = true;
let lastUiRender = 0;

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

const campusMap = createCampusMapController((plotIndex) => {
  if (state.screen !== 'playing') return;
  unlockAndStartBgm();
  state.selectedPlot = plotIndex;
  draft.showBuildingMore = false;
  draft.selectedRecipeId = null;
  playSfx('click');
  uiDirty = true;
  renderAll(true);
  syncWindowGame();
});

function applyTheme(): void {
  const theme = state.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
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
  renderTopbar(topbarEl, state, isMuted(), isMusicMuted());
  renderDrawer(drawerRootEl, state, draft, isMuted(), isMusicMuted());
  renderNavbar(navbarEl, state);
  renderOnboarding(onboardingEl, state);
  if (forceWorkspace || !isUserEditingInput()) {
    renderWorkspace(workspaceEl, state, draft);
  }
  renderModal(modalRootEl, state, draft);
  if (state.selectedTab === 'map') {
    const campusCanvas = workspaceEl.querySelector('#campus-canvas') as HTMLCanvasElement | null;
    if (campusCanvas) {
      campusMap.mount(campusCanvas);
      campusMap.updateState(state);
    }
  } else {
    campusMap.unmount();
  }
  uiDirty = false;
}

function enterGame(resumeExisting: boolean): void {
  unlockAndStartBgm();
  playSfx('click');
  if (!resumeExisting) {
    state = createInitialState();
    draft.modal = null;
  }
  draft.drawerOpen = false;
  draft.showBuildingMore = false;
  draft.selectedRecipeId = null;
  state.screen = 'playing';
  state.speed = 1;
  if (resumeExisting) {
    syncRealTimeClock(state, simCallbacks);
  } else {
    state.lastRealTimestampMs = Date.now();
  }
  draft.companyNameDraft = state.companyName;
  applyTheme();
  resetRenderCaches();
  titleScreen.classList.add('hidden');
  appEl.classList.remove('hidden');
  uiDirty = true;
  renderAll(true);
  syncWindowGame();
  void saveState(SAVE_KEY, state);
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
        void saveState(SAVE_KEY, state);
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
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'toggle-dev-mode': {
      toggleDevMode(state, simCallbacks);
      void saveState(SAVE_KEY, state);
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
    case 'drawer-nav': {
      const tab = (target.dataset.tab as TabId | undefined) ?? 'map';
      state.selectedTab = tab;
      if (tab === 'chat') {
        state.notificationsRead = state.newsFeed.length;
      }
      draft.drawerOpen = false;
      playSfx('click');
      break;
    }
    case 'drawer-hq': {
      const sub = (target.dataset.sub as HqSubTab | undefined) ?? 'overview';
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
      state.selectedTab = tab;
      if (tab === 'chat') {
        state.notificationsRead = state.newsFeed.length;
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
        state.companyName = clean;
        draft.companyNameDraft = clean;
        pushToast(`Company renamed to "${clean}".`, 'good');
        playSfx('click');
        void saveState(SAVE_KEY, state);
      } else {
        playSfx('error');
        pushToast('Company name cannot be empty.', 'warn');
      }
      break;
    }
    case 'switch-realm': {
      const realm = Number(target.dataset.realm) === 1 ? 1 : 0;
      switchRealm(state, realm as RealmId, simCallbacks);
      void saveState(SAVE_KEY, state);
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
        void saveState(SAVE_KEY, state);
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
    case 'confirm-rename': {
      if (draft.modal?.kind === 'rename') {
        renameBuilding(state, draft.modal.plotIndex, draft.renameValue);
        draft.modal = null;
        playSfx('click');
        pushToast('Building name updated.', 'good');
        void saveState(SAVE_KEY, state);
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
          void saveState(SAVE_KEY, state);
        }
      }
      break;
    }
    case 'toggle-robots': {
      const plot = Number(target.dataset.plot);
      if (toggleRobots(state, plot, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'rush-job': {
      const plot = Number(target.dataset.plot);
      if (rushPlotJob(state, plot, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'cancel-prod': {
      const plot = Number(target.dataset.plot);
      cancelProduction(state, plot, simCallbacks);
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'demolish': {
      const plot = Number(target.dataset.plot);
      demolishBuilding(state, plot, simCallbacks);
      void saveState(SAVE_KEY, state);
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
        void saveState(SAVE_KEY, state);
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
      state.selectedMarketItem = target.dataset.item as ResourceId;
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
      sendOutgoingContract(
        state,
        draft.contractPartner,
        draft.contractDirection,
        draft.contractItem,
        draft.contractQuality,
        draft.contractQty,
        draft.contractPrice,
        simCallbacks
      );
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
        void saveState(SAVE_KEY, state);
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
      draft.encMode = target.dataset.mode === 'buildings' ? 'buildings' : 'items';
      draft.encSelectedType = null;
      draft.encSelectedId = null;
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
        draft.encCalcLevel = Math.max(1, Math.min(100, (draft.encCalcLevel ?? 1) + delta));
      } else if (field === 'quality') {
        draft.encCalcQuality = Math.max(0, Math.min(12, (draft.encCalcQuality ?? 0) + delta));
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
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'cancel-exch-order': {
      const id = target.dataset.id ?? '';
      cancelExchangeOrder(state, id, simCallbacks);
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'cancel-outgoing': {
      const id = target.dataset.id ?? '';
      cancelOutgoingContract(state, id, simCallbacks);
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'issue-bond': {
      const amt = Number(target.dataset.amt) || 5000;
      if (issueBond(state, amt, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'call-bond': {
      const id = target.dataset.id ?? '';
      if (callIssuedBond(state, id, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'buy-bond': {
      const issuer = target.dataset.issuer ?? 'NPC Corp';
      const rate = Number(target.dataset.rate) || 0.7;
      const rating = (target.dataset.rating as CreditRating) ?? 'BBB';
      if (buyNpcBond(state, issuer, 5000, rate, rating, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'so-search': {
      const plot = Number(target.dataset.plot);
      if (startSalesOfficeSearch(state, plot, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'so-deliver': {
      const plot = Number(target.dataset.plot);
      const id = target.dataset.id ?? '';
      if (deliverSalesOfficeOrder(state, plot, id, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'so-reject': {
      const plot = Number(target.dataset.plot);
      const id = target.dataset.id ?? '';
      rejectSalesOfficeOrder(state, plot, id, simCallbacks);
      void saveState(SAVE_KEY, state);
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
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'rest-reconstruct': {
      const plot = Number(target.dataset.plot);
      if (reconstructRestaurantStyle(state, plot, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'rec-toggle-renew': {
      const plot = Number(target.dataset.plot);
      toggleRecreationAutoRenew(state, plot, simCallbacks);
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'train-exec': {
      const role = target.dataset.role as ExecutiveRole;
      if (trainExecutive(state, role, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'unlock-staff-slot': {
      if (unlockExtraStaffSlot(state, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    // ---------- v2 Warehouse, Bonds, Execs, Apprentices, Auctions, Profile, Chat, Tx ----------
    case 'wh-toggle-block': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const blocked = toggleLotBlocked(state, item, q);
      pushToast(blocked ? 'Lot blocked from production, retail & sales.' : 'Lot unblocked.', 'info');
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'wh-toggle-lock': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const locked = toggleLotLocked(state, item, q);
      pushToast(locked ? 'Lot locked against accidental sale.' : 'Lot unlocked.', 'info');
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'wh-toggle-showcase': {
      const item = target.dataset.item as ResourceId;
      const q = Number(target.dataset.quality ?? 0);
      const shown = toggleLotShowcase(state, item, q);
      pushToast(shown ? 'Featured on Company Profile!' : 'Removed from Company Profile.', 'info');
      void saveState(SAVE_KEY, state);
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
          draft.bondCustomRatePct,
          draft.bondCustomMaturityDays
        )
      ) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'buy-bond-listing': {
      const id = target.dataset.id ?? '';
      if (buyBondFromListing(state, id, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'sell-held-bond': {
      const id = target.dataset.id ?? '';
      if (sellHeldBond(state, id, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'train-exec-course': {
      const role = target.dataset.role as ExecutiveRole;
      const course = target.dataset.course as keyof ExecutiveSkills;
      if (trainExecutive(state, role, simCallbacks, course)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'resolve-exec-strike': {
      const role = target.dataset.role as ExecutiveRole;
      if (resolveExecutiveStrike(state, role, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'hire-apprentice': {
      const role = target.dataset.role as ExecutiveRole;
      if (hireApprentice(state, role, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'train-apprentice': {
      const id = target.dataset.id ?? '';
      const course = target.dataset.course as keyof ExecutiveSkills;
      if (trainApprentice(state, id, course, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'promote-apprentice': {
      const id = target.dataset.id ?? '';
      if (promoteApprenticeToExec(state, id, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'dismiss-apprentice': {
      const id = target.dataset.id ?? '';
      dismissApprentice(state, id, simCallbacks);
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'place-auction-bid': {
      const aucId = target.dataset.auction ?? '';
      const bid = Number(target.dataset.bid) || 0;
      if (placeAuctionBid(state, aucId, bid, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'buyout-auction': {
      const aucId = target.dataset.auction ?? '';
      if (buyNowAuction(state, aucId, simCallbacks)) {
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'fulfill-gov-order': {
      const ordId = target.dataset.order ?? '';
      if (fulfillGovOrder(state, ordId, simCallbacks)) {
        void saveState(SAVE_KEY, state);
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
      void saveState(SAVE_KEY, state);
      break;
    }
    case 'set-profile-color': {
      updateCompanyProfile(state, { logoColor: target.dataset.color ?? '#2f7bb5' }, simCallbacks);
      void saveState(SAVE_KEY, state);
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
        void saveState(SAVE_KEY, state);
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
      void saveState(SAVE_KEY, state);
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
      if (postChatMessage(state, ch, draft.chatDraft, simCallbacks)) {
        draft.chatDraft = '';
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'select-dm-partner': {
      draft.selectedPartnerId = target.dataset.partner ?? null;
      playSfx('click');
      break;
    }
    case 'open-partner-dm': {
      draft.modal = null;
      draft.selectedPartnerId = target.dataset.partner ?? null;
      draft.selectedChatChannel = 'dms';
      state.selectedTab = 'chat';
      playSfx('click');
      break;
    }
    case 'send-dm': {
      const pid = target.dataset.partner ?? draft.selectedPartnerId ?? '';
      if (pid && sendPartnerDm(state, pid, draft.dmDraft, simCallbacks)) {
        draft.dmDraft = '';
        void saveState(SAVE_KEY, state);
      }
      break;
    }
    case 'quick-contract-partner': {
      const pid = target.dataset.partner ?? '';
      if (pid) {
        draft.modal = null;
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
        draft.modal = { kind: 'company', plotIndex: -1, partnerId: pid };
        playSfx('click');
      }
      break;
    }
    case 'company-quick-deal': {
      const pid = target.dataset.partner ?? '';
      const dir = (target.dataset.dir === 'sell_to_player' ? 'sell_to_player' : 'buy_from_player') as ContractDirection;
      const itemId = target.dataset.item as ResourceId;
      if (pid && itemId) {
        draft.modal = null;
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
  if (el.dataset.action === 'select-market-quality') {
    state.selectedMarketQuality = Math.max(0, Math.min(12, Number(el.value) || 0));
    renderAll(true);
    return;
  }
  if (el.dataset.wikiCalc) {
    const wc = el.dataset.wikiCalc;
    if (wc === 'level') draft.encCalcLevel = Math.max(1, Math.min(100, Number(el.value) || 1));
    else if (wc === 'quality') draft.encCalcQuality = Math.max(0, Math.min(12, Number(el.value) || 0));
    else if (wc === 'source') draft.encCalcSourceMode = el.value === 'own' ? 'own' : 'spot';
    else if (wc === 'channel') {
      draft.encCalcChannel = el.value === 'contract' ? 'contract' : el.value === 'retail' ? 'retail' : 'exchange';
    } else if (wc === 'robots') {
      draft.encCalcRobots = (el as HTMLInputElement).checked;
    }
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
      draft.contractPrice =
        Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) /
        100;
      break;
    }
    case 'contractQuality': {
      draft.contractQuality = Math.max(0, Math.min(12, Number(el.value) || 0));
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
      draft.bondCustomPrincipal = Math.max(1000, Number(el.value) || 5000);
      break;
    case 'bondCustomRatePct':
      draft.bondCustomRatePct = Math.max(0.25, Math.min(3.5, Number(el.value) || 0.75));
      break;
    case 'bondCustomMaturityDays':
      draft.bondCustomMaturityDays = [7, 14, 30].includes(Number(el.value)) ? Number(el.value) : 14;
      break;
    case 'renameValue':
      draft.renameValue = el.value;
      return;
    case 'companyNameDraft':
      draft.companyNameDraft = el.value;
      return;
  }
  renderAll(true);
});

document.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement | null;
  if (!el) return;
  const di = el.dataset.draftInput;
  if (di === 'prodSmartInput' || di === 'encSearch' || di === 'txSearch' || di === 'profileBioDraft' || di === 'companyNameDraft' || di === 'chatDraft' || di === 'dmDraft') {
    const selStart = el.selectionStart ?? el.value.length;
    draft[di] = el.value;
    if (di === 'prodSmartInput' || di === 'encSearch' || di === 'txSearch') {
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
  if (e.key === 'Enter') {
    const active = document.activeElement as HTMLInputElement | null;
    if (active && active.id === 'smart-prod-input') {
      e.preventDefault();
      const goBtn = workspaceEl.querySelector('button[data-action="smart-prod-go"]') as HTMLButtonElement | null;
      if (goBtn && !goBtn.disabled) {
        goBtn.click();
      }
      return;
    }
  }
  if (e.key === 'Escape') {
    if (draft.modal) {
      draft.modal = null;
      renderModal(modalRootEl, state, draft);
    } else if (draft.drawerOpen) {
      draft.drawerOpen = false;
      renderDrawer(drawerRootEl, state, draft, isMuted(), isMusicMuted());
    }
  }
});

// Catch up wall-clock offline/backgrounded time when player returns to tab
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.screen === 'playing') {
    const caughtUp = syncRealTimeClock(state, simCallbacks);
    if (caughtUp >= 1) {
      uiDirty = true;
      renderAll(true);
      syncWindowGame();
      void saveState(SAVE_KEY, state);
    }
  }
});

// ---------- Main Loop & Bootstrap ----------

async function boot(): Promise<void> {
  applyTheme();
  startBackgroundCanvas(bgCanvas);
  preloadCampusAssets();
  void initAudioAssets();

  const saved = await loadState<GameState | null>(SAVE_KEY, null);
  if (
    saved &&
    (saved.schemaVersion === 1 || saved.schemaVersion === 2 || saved.schemaVersion === 3) &&
    Number.isFinite(saved.cash)
  ) {
    state = hydrateState(saved);
    draft.companyNameDraft = state.companyName;
    hasSavedRun = true;
    btnContinue.style.display = 'inline-flex';
    applyTheme();
  }

  registerAutoSave(() => (state.screen === 'playing' ? state : null), {
    intervalMs: 12000,
    key: SAVE_KEY,
  });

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
