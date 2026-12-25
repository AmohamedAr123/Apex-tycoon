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
  dismissExecutive,
  getCompanyValue,
  getLotQty,
  getNetWorth,
  getSpotPrice,
  hireExecutive,
  hydrateState,
  issueBond,
  marketBuy,
  marketSell,
  placeExchangeBuyOrder,
  reconstructRestaurantStyle,
  refreshCandidates,
  rejectSalesOfficeOrder,
  renameBuilding,
  rollPatents,
  rushPlotJob,
  sendOutgoingContract,
  startProduction,
  startQualityResearch,
  startRestaurantCycle,
  startRetail,
  startSalesOfficeSearch,
  stepSimulation,
  switchRealm,
  syncRealTimeClock,
  toggleInventoryLock,
  toggleRecreationAutoRenew,
  toggleRobots,
  trainExecutive,
  unlockExtraStaffSlot,
  unlockPlotWithBoosts,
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
  GameState,
  HqSubTab,
  RealmId,
  ResourceId,
  TabId,
} from './types';
import {
  createInitialDraft,
  renderModal,
  renderNavbar,
  renderOnboarding,
  renderTopbar,
  renderWorkspace,
  resetRenderCaches,
} from './ui/render';
import { createCampusMapController, preloadCampusAssets } from './ui/campusMap';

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
const modalRootEl = document.getElementById('modal-root') as HTMLElement;
const toastStackEl = document.getElementById('toast-stack') as HTMLElement;
const metaThemeEl = document.getElementById('meta-theme-color') as HTMLMetaElement | null;

const campusMap = createCampusMapController((plotIndex) => {
  if (state.screen !== 'playing') return;
  unlockAndStartBgm();
  state.selectedPlot = plotIndex;
  playSfx('click');
  uiDirty = true;
  renderAll(true);
  syncWindowGame();
});

function applyTheme(): void {
  const theme = state.theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  if (metaThemeEl) {
    metaThemeEl.setAttribute('content', theme === 'light' ? '#ffffff' : '#1c1c1c');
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
    case 'set-prod-preset': {
      const mode = target.dataset.mode === 'hours' ? 'hours' : 'qty';
      const val = Math.max(1, Math.min(48, Number(target.dataset.val) || 1));
      draft.prodInputMode = mode;
      draft.prodBatches = val;
      playSfx('click');
      break;
    }
    case 'start-prod': {
      const plot = Number(target.dataset.plot);
      const recipe = target.dataset.recipe ?? '';
      const q = Number(target.dataset.quality ?? 0);
      const batches = Number(target.dataset.batches ?? draft.prodBatches) || 1;
      startProduction(state, plot, recipe, batches, q, simCallbacks);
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
      const units = Number(target.dataset.units ?? 1) || 1;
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
      playSfx('click');
      break;
    }
    case 'enc-cat': {
      draft.encCategory = target.dataset.cat ?? 'all';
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
  const key = el.dataset.draft;
  if (!key) return;
  switch (key) {
    case 'prodBatches':
      draft.prodBatches = Math.max(1, Math.min(48, Number(el.value) || 1));
      break;
    case 'prodInputMode':
      draft.prodInputMode = el.value === 'hours' ? 'hours' : 'qty';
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

// Keyboard shortcuts (Escape = close modal)
window.addEventListener('keydown', (e) => {
  if (state.screen !== 'playing') return;
  if (e.key === 'Escape' && draft.modal) {
    draft.modal = null;
    renderModal(modalRootEl, state, draft);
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
    (saved.schemaVersion === 1 || saved.schemaVersion === 2) &&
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
