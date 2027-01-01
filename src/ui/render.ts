import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import { loadSlotRegistry } from '../platform';
import {
  ABUNDANCE_SPECS,
  ACCOUNTING_OVERHEAD_TIERS,
  AVERAGE_SALARY,
  BOND_INCREMENT_USD,
  BOND_MAX_RATE_PCT,
  BOND_MIN_RATE_PCT,
  BONDS_UNLOCK_LEVEL,
  BUILDING_LIST,
  BUILDINGS,
  BUY_ORDER_UNLOCK_LEVEL,
  CONTRACT_UNLOCK_LEVEL,
  CREDIT_RATINGS,
  ECONOMY_PHASE_META,
  EXEC_MAX_TRAININGS,
  EXEC_TRAINING_COST_USD,
  EXECUTIVES_UNLOCK_LEVEL,
  FEATURE_UNLOCK_MILESTONES,
  LEGACY_ITEM_IDS,
  LEVEL_UP_SPEED_REALIGN_SB,
  MAX_BUILDING_PLOTS,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  PATENTS_PER_QUALITY,
  resolvePartnerByName,
  RECREATION_BUILDINGS,
  RECREATION_UPKEEP_BOOSTS,
  RESEARCH_TYPE_CV,
  RESOURCE_LIST,
  RESOURCES,
  RESTAURANT_MENU_CATEGORIES,
  ROLE_META,
  SALARY_MID,
  SEASONAL_CALENDAR,
  SIMBOOST_CASH_EXCHANGE_DAILY_CAP,
  SIMBOOST_EXTRA_STAFF_SLOTS,
  UTC_TICKS_SCHEDULE,
  getRequiredResearchItem,
  getResearchTypeForItem,
  itemSupportsQuality,
  researchCostForQuality,
  sanitizeItemQuality,
} from '../data/catalog';
import { renderSearchableItemPicker } from './itemPicker';
import {
  renderAuctionsTab,
  renderChatChannelsTab,
  renderHqAchievementsSubTab,
  renderHqStatementsSubTab,
  renderHqTransactionsSubTab,
  renderLibraryTab,
  renderProfileTab,
} from './extraTabs';
import { renderEncyclopediaWiki } from './wiki';
import { createAiLabState, renderAiLabTab, type AiLabState } from './aiLab';
import {
  createExchangeLabState,
  ensureChartVisibleQualities,
  patchExchangeLabDom,
  renderExchangeLabTab,
  type ExchangeLabUiState,
} from './exchangeLab';
import {
  getLiveExchangeState,
  hasLiveExchangeState,
  isTradeableOnExchange,
  syncAllBooksToGameMarket,
} from '../sim/liveExchange';
import {
  createDefaultSimulatorState,
  renderSimulatorTab,
  type SimulatorUiState,
} from './simulator';
import { renderSettingsTab } from './settingsTab';
import {
  isMobileMode,
  isMobileTutorialActive,
  renderMobileBuildingInspectorHtml,
  renderMobileConstructionModalHtml,
  renderMobileDrawerHtml,
  renderMobileMapTabShell,
  renderMobileNavbarHtml,
  renderMobileTopbarHtml,
  updateMobileInspectorBarsInPlace,
} from './mobile';
import {
  renderMobileAiLabTabHtml,
  renderMobileExecutivesTabHtml,
  renderMobileHqBondsHtml,
  renderMobileHqStatementsHtml,
  renderMobileHqSubNavHtml,
  renderMobileHqTransactionsHtml,
  renderMobileMarketTabHtml,
  renderMobileWarehouseTabHtml,
} from './mobileViews';
import { buildingIconSvg, resourceIconSvg, sparklineSvg, uiIconImg } from '../icons';
import {
  AUCTIONS_LOCKED,
  computeEvaScore,
  estimateContractAcceptance,
  estimateRetailUnitsPerHour,
  getAcademyApprenticeSlots,
  getAcademyExecBonus,
  getAccountingDiff,
  getAccountingOverheadBreakdown,
  getAiCompanyValue,
  getBankAccountingLift,
  getBaseAoPct,
  getBondsPurchasedTotal,
  getBondsSoldTotal,
  getBuildingValue,
  getBuildingVisualTier,
  getCompanyValue,
  getConstructionBreakdown,
  getContractBreakEvenPrice,
  getCreditRating,
  getDayOfWeekLabel,
  getDisruptionModifiers,
  getEffectiveAccountingSkill,
  getEffectiveAoPct,
  getEffectiveCommunicationSkill,
  getEffectiveHourlyWage,
  getEffectiveManagementSkill,
  getEffectiveProductionSpeed,
  getEffectiveScienceSkill,
  getExchangeBreakEvenPrice,
  getInventoryValue,
  getItemSpeedModifierPct,
  getLotQty,
  getMarketFeeRate,
  getMaxQueueHours,
  getNetWorth,
  getNextSlotBoostCost,
  getPartnerLastContractPrice,
  getPatentCompanyValue,
  getPatentProbability,
  getPlotQueuedHours,
  getProductionSpeedMult,
  getUnifiedOrderBook,
  getRdCostMult,
  getRdSpeedMult,
  getRecreationSpeedBonus,
  getRetailMarginBonus,
  getRetailSpeedMult,
  getInstalledRobotsRefundOnRemove,
  getMinRobotQuality,
  getRequiredRobotsCount,
  getRobotInstallCost,
  getRobotInstallDurationMs,
  getRobotInstallRemainingMs,
  getSpotPrice,
  getStockQty,
  getTotalBuildingLevels,
  getTotalResearchPoints,
  getTransportCost,
  getUpkeepMult,
  hasEnoughBoosts,
  hasEnoughCash,
  isInventoryLocked,
  isTransportExempt,
  xpForNextLevel,
} from '../sim/engine';
import type {
  BuildingCategory,
  BuildingDef,
  ContractDirection,
  ExecutiveRole,
  GameState,
  HqSubTab,
  PlotState,
  ResourceCategory,
  ResourceId,
  TabId,
} from '../types';

export interface ActiveModal {
  kind: 'construction' | 'rename' | 'move' | 'company' | 'companies' | 'saves' | 'auction_list' | 'offline_summary' | 'confirm_reset';
  plotIndex: number;
  buildingType?: string;
  targetLevel?: number;
  isUpgrade?: boolean;
  partnerId?: string;
}

export interface UiDraft {
  drawerOpen: boolean;
  showBuildingMore: boolean;
  selectedRecipeId: string | null;
  marketViewMode: 'grid' | 'table';
  buildCategory: 'All' | BuildingCategory;
  buildSearch: string;
  prodBatches: number;
  prodUnits: number;
  prodHours: number;
  prodMinutes: number;
  prodQuality: number;
  prodInputMode: 'qty' | 'hours' | 'units';
  prodSmartInput: string;
  robotQuality?: number;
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
  encMode: 'items' | 'buildings' | 'companies' | 'misc';
  encMiscView:
    | 'menu'
    | 'levels'
    | 'ratings'
    | 'ranking_cv'
    | 'ranking_eva'
    | 'events'
    | 'seasons'
    | 'certificates'
    | 'collectors'
    | 'supporters';
  encSearch: string;
  encCategory: string;
  rosterSearch: string;
  rosterTagFilter: string;
  rosterTagSide: 'any' | 'buy' | 'sell';
  rosterSpecialtyFilter: string;
  rosterExpandedIds: Record<string, boolean>;
  rosterSelectedCompanyId: string | null;
  contractPartner: string;
  contractDirection: ContractDirection;
  contractItem: ResourceId;
  contractQuality: number;
  contractQty: number;
  contractPrice: number;
  modal: ActiveModal | null;
  renameValue: string;
  companyNameDraft: string;
  // v2 Wiki, Bonds, Execs, Chat, Library, Warehouse, Profile & Tx drafts
  encSelectedType: 'item' | 'building' | null;
  encSelectedId: string | null;
  encHistory: Array<{ type: 'item' | 'building'; id: string }>;
  encHistoryIdx: number;
  encCalcLevel: number;
  encCalcQuality: number;
  encCalcRobots: boolean;
  encCalcSourceMode: 'own' | 'spot';
  encCalcChannel: 'exchange' | 'contract' | 'retail';
  encCalcSpeedBonusPct: number | null;
  encCalcAoPct: number | null;
  encShowPriceChart: boolean;
  bondCustomPrincipal: number;
  bondCustomRatePct: number;
  bondCustomMaturityDays: number;
  execTrainCourse: 'management' | 'accounting' | 'communication' | 'science';
  apprenticeHireRole: ExecutiveRole;
  selectedPartnerId: string | null;
  selectedChatChannel: 'general' | 'trade' | 'help' | 'newspaper' | 'dms';
  librarySelectedGuide: string;
  whShowBlockedOnly: boolean;
  txFilterCategory: string;
  txSearch: string;
  profileBioDraft: string;
  chatDraft: string;
  dmDraft: string;
  roomRouteDiagnostics: Record<string, import('../ai/roomRouter').RoomRouteDiagnostic>;
  roomRouteExpanded: Record<string, boolean>;
  roomRouteNoExpanded: Record<string, boolean>;
  roomRouteUpdateLastSpoke: boolean;
  // v4 drafts
  auctionStartBid: number;
  auctionDurationHrs: number;
  aiServerConfigured: boolean;
  showAiLogInProfile: boolean;
  showQueueFormWhileBusy: boolean;
  // Mirror interface for inspecting other companies exactly like player's own company
  viewingCompanyId: string | null;
  viewingCompanyTab: 'map' | 'profile' | 'executives';
  viewingCompanyPlot: number;
  // Testing time-skip control draft
  timeSkipInput: string;
  // Experiential AI Testing Lab state
  aiLab: AiLabState;
  // Experimental Live Exchange Inspector state
  exchangeLab: ExchangeLabUiState;
  // v5 Simulator, Accounting Diff & Timeline state
  simulator?: SimulatorUiState;
  accountingDiffMode: 'today_vs_yesterday' | 'today_vs_7d' | 'by_stream';
  timelineScrubIdx: number;
  standingOrderQty: number;
  standingOrderPrice: number;
  priceAlertCond: 'above' | 'below';
  priceAlertPrice: number;
  zoneLabelDraft: string;
  mobileInspectorOpen: boolean;
  mobileSelectedRecipeId: string | null;
  mobileProdQty: string;
  mobileMarketItemOpen: boolean;
  mobileMarketSide: 'buy' | 'sell';
  mobileMarketQty: string;
  mobileMarketShowChart: boolean;
  mobileMarketSubTab: 'resources' | 'orders' | 'boosts' | 'bonds' | 'gov_orders' | 'auctions';
  mobileWarehouseSubTab: 'total' | 'inventory' | 'outgoing' | 'incoming' | 'stats' | 'rd';
  mobileContractSort: 'date' | 'price';
  mobileChartRes: 'month' | 'week' | 'day' | '4h' | '1h' | '5m';
  mobileChartQuality: 'all' | number;
  expandedTxIds: Record<string, boolean>;
  recentMarketItems: string[];
  mobBondRatingFilters: string[];
  mobBondSort: 'rating' | 'interest';
  mobAuctionTab: 'all' | 'mine' | 'bids';
  mobAuctionFilterOpen: boolean;
  mobAuctionFilterType: string;
  mobAuctionBookmarks: string[];
  mobAuctionBidOpenId: string | null;
  whCollapsedCats: Record<string, boolean>;
  hqBondsSoldSort: 'time' | 'interest';
  hqBondsOwnedSort: 'rating' | 'value';
  displayedAchievementKey: string | null;
  mobCommunityModal: null | 'notes' | 'creators' | 'skins' | 'referral' | 'redeem';
  mobScratchpadText: string;
}

export function createInitialDraft(): UiDraft {
  return {
    drawerOpen: false,
    showBuildingMore: false,
    selectedRecipeId: null,
    marketViewMode: 'grid',
    buildCategory: 'All',
    buildSearch: '',
    prodBatches: 1,
    prodUnits: 100,
    prodHours: 1,
    prodMinutes: 0,
    prodQuality: 0,
    prodInputMode: 'units',
    prodSmartInput: '1h',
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
    encMiscView: 'menu',
    encSearch: '',
    encCategory: 'all',
    rosterSearch: '',
    rosterTagFilter: '',
    rosterTagSide: 'any',
    rosterSpecialtyFilter: 'all',
    rosterExpandedIds: {},
    rosterSelectedCompanyId: null,
    contractPartner: PARTNERS[2].id,
    contractDirection: 'buy_from_player',
    contractItem: 'apples',
    contractQuality: 0,
    contractQty: 40,
    contractPrice: 3.65,
    modal: null,
    renameValue: '',
    companyNameDraft: '',
    encSelectedType: null,
    encSelectedId: null,
    encHistory: [],
    encHistoryIdx: -1,
    encCalcLevel: 1,
    encCalcQuality: 0,
    encCalcRobots: false,
    encCalcSourceMode: 'spot',
    encCalcChannel: 'exchange',
    encCalcSpeedBonusPct: null,
    encCalcAoPct: null,
    encShowPriceChart: false,
    bondCustomPrincipal: 5000,
    bondCustomRatePct: 0.75,
    bondCustomMaturityDays: 14,
    execTrainCourse: 'management',
    apprenticeHireRole: 'COO',
    selectedPartnerId: PARTNERS[0].id,
    selectedChatChannel: 'general',
    librarySelectedGuide: 'index',
    whShowBlockedOnly: false,
    txFilterCategory: 'all',
    txSearch: '',
    profileBioDraft: '',
    chatDraft: '',
    dmDraft: '',
    roomRouteDiagnostics: {},
    roomRouteExpanded: {},
    roomRouteNoExpanded: {},
    roomRouteUpdateLastSpoke: false,
    auctionStartBid: 10000,
    auctionDurationHrs: 12,
    aiServerConfigured: false,
    showAiLogInProfile: true,
    showQueueFormWhileBusy: false,
    viewingCompanyId: null,
    viewingCompanyTab: 'map',
    viewingCompanyPlot: 0,
    timeSkipInput: '6h',
    aiLab: createAiLabState(),
    exchangeLab: createExchangeLabState(),
    accountingDiffMode: 'today_vs_yesterday',
    timelineScrubIdx: -1,
    standingOrderQty: 50,
    standingOrderPrice: 3.5,
    priceAlertCond: 'below',
    priceAlertPrice: 1.0,
    zoneLabelDraft: '',
    mobileInspectorOpen: false,
    mobileSelectedRecipeId: null,
    mobileProdQty: '',
    mobileMarketItemOpen: false,
    mobileMarketSide: 'buy',
    mobileMarketQty: '',
    mobileMarketShowChart: false,
    mobileMarketSubTab: 'resources',
    mobileWarehouseSubTab: 'inventory',
    mobileContractSort: 'date',
    mobileChartRes: '1h',
    mobileChartQuality: 'all',
    expandedTxIds: {},
    recentMarketItems: (() => {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('apex_recent_mkt_v1') : null;
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
      } catch {
        return [];
      }
    })(),
    mobBondRatingFilters: ['AAA_AA', 'AA_A', 'A_BBB', 'BBB_BB', 'BB_B', 'B_C', 'D'],
    mobBondSort: 'rating',
    mobAuctionTab: 'all',
    mobAuctionFilterOpen: false,
    mobAuctionFilterType: 'all',
    mobAuctionBookmarks: (() => {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('apex_auc_bm_v1') : null;
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    })(),
    mobAuctionBidOpenId: null,
    whCollapsedCats: {},
    hqBondsSoldSort: 'time',
    hqBondsOwnedSort: 'rating',
    displayedAchievementKey: (() => {
      try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem('apex_disp_ach_v1') : null;
      } catch {
        return null;
      }
    })(),
    mobCommunityModal: null,
    mobScratchpadText: (() => {
      try {
        return typeof localStorage !== 'undefined' ? (localStorage.getItem('apex_mob_notes_v1') ?? '') : '';
      } catch {
        return '';
      }
    })(),
  };
}

export interface ParsedProductionInput {
  valid: boolean;
  mode: 'units' | 'time';
  units: number;
  hours: number;
  capped: boolean;
  summary: string;
}

/**
 * Parses a single free-form production input bar without requiring a mode toggle.
 * - Pure numbers (e.g. "500", "1,250") => unit count
 * - Numbers with time suffixes (e.g. "2hr", "30m", "1.5h", "1h30m", "2d 4h", "01:30", "max") => duration
 */
export function parseSmartProductionInput(
  raw: string,
  ratePerHr: number,
  maxQueueHrs: number
): ParsedProductionInput {
  const safeRate = Math.max(0.01, ratePerHr);
  const maxUnits = Math.max(1, Math.floor(safeRate * maxQueueHrs));
  const text = (raw ?? '').trim().toLowerCase();

  if (!text) {
    return {
      valid: false,
      mode: 'units',
      units: 1,
      hours: 1 / safeRate,
      capped: false,
      summary: 'Type a unit count (e.g. 500) or duration (e.g. 2hr, 30m, 1h30m)',
    };
  }

  if (text === 'max' || text === 'full' || text === 'cap') {
    return {
      valid: true,
      mode: 'time',
      units: maxUnits,
      hours: maxQueueHrs,
      capped: false,
      summary: `Max queue · ${maxUnits.toLocaleString()} units (${fmtShortHm(maxQueueHrs)})`,
    };
  }

  // Pure numeric input -> amount / units
  const cleanNum = text.replace(/,/g, '').replace(/\s*(u|unit|units|pcs|x)$/i, '');
  if (/^\d+(?:\.\d+)?$/.test(cleanNum)) {
    const val = Number(cleanNum);
    if (!Number.isFinite(val) || val <= 0) {
      return { valid: false, mode: 'units', units: 1, hours: 1 / safeRate, capped: false, summary: 'Enter a number greater than 0' };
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
        ? `Amount · Capped to ${units.toLocaleString()} units (${fmtShortHm(hours)}, max ${maxQueueHrs}h)`
        : `Amount · ${units.toLocaleString()} units (~${fmtShortHm(hours)})`,
    };
  }

  // Clock format HH:MM or HH:MM:SS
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
          ? `Time · Capped to ${fmtShortHm(hours)} (~${units.toLocaleString()} units, max ${maxQueueHrs}h)`
          : `Time · ${fmtShortHm(hours)} (~${units.toLocaleString()} units)`,
      };
    }
  }

  // Duration tokens e.g. "2hr", "30m", "1h30m", "1.5 hours", "2d 4h", "45s"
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
        ? `Time · Capped to ${fmtShortHm(hours)} (~${units.toLocaleString()} units, max ${maxQueueHrs}h)`
        : `Time · ${fmtShortHm(hours)} (~${units.toLocaleString()} units)`,
    };
  }

  return {
    valid: false,
    mode: 'units',
    units: 1,
    hours: 1 / safeRate,
    capped: false,
    summary: 'Unrecognized input · Try 500, 2hr, 30m, 1h30m, or max',
  };
}

export function esc(v: string | null | undefined): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function fmtShortHm(hrs: number): string {
  const totalMins = Math.max(1, Math.round(hrs * 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function renderBuildingThumb(def: BuildingDef, large = false): string {
  if (def.hasTexture) {
    return `<img class="${large ? 'panel-building-img' : 'bldg-thumb'}" src="${getBuildingArtworkUrl(def.type, 1)}" alt="${def.name}" loading="lazy" decoding="async" />`;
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
    case 'library': return `<svg ${s}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`;
    case 'auctions': return `<svg ${s}><path d="m14 13-7.5 7.5c-.83.83-2.17.83-3 0 0 0 0 0 0 0a2.12 2.12 0 0 1 0-3L11 10"/><path d="m16 16 6-6"/><path d="m8 8 6-6"/><path d="m9 7 8 8"/><path d="m21 11-8-8"/></svg>`;
    case 'profile': return `<svg ${s}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
    case 'chat': return `<svg ${s}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
    case 'ai_lab': return `<svg ${s}><path d="M9 3h6"/><path d="M10 3v6.5L5.2 18A2 2 0 0 0 7 21h10a2 2 0 0 0 1.8-3L14 9.5V3"/><line x1="7.5" y1="15" x2="16.5" y2="15"/></svg>`;
    case 'exchange_lab': return `<svg ${s}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`;
    case 'simulator': return `<svg ${s}><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="10" x2="10" y2="10"/><line x1="14" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="10" y2="14"/><line x1="14" y1="14" x2="16" y2="14"/><line x1="8" y1="18" x2="16" y2="18"/></svg>`;
    case 'settings': return `<svg ${s}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
  }
}

let lastTopbarKey = '';
let lastNavbarKey = '';
let lastOnboardingKey = '';
let lastInspectorKey = '';
let lastModalKey = '';
let lastWorkspaceKey = '';
let lastScrollContextKey = '';
let lastDrawerKey = '';
let lastCampusSubText = '';
let lastCampusAoText = '';
let lastCampusSeasonText = '';

export function resetRenderCaches(): void {
  lastTopbarKey = '';
  lastNavbarKey = '';
  lastOnboardingKey = '';
  lastInspectorKey = '';
  lastModalKey = '';
  lastWorkspaceKey = '';
  lastScrollContextKey = '';
  lastDrawerKey = '';
  lastCampusSubText = '';
  lastCampusAoText = '';
  lastCampusSeasonText = '';
}

function renderEconomyBannerHtml(s: GameState): string {
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const dayIdx = (s.day - 1) % 7; // Friday = 4 at 15:00 UTC
  let hoursToFri = ((4 - dayIdx + 7) % 7) * 24 + (15 - s.hour);
  if (hoursToFri <= 0) hoursToFri += 168;
  const hh = Math.floor(hoursToFri);
  const mm = Math.floor((hoursToFri - hh) * 60);
  const ss = Math.floor(((hoursToFri - hh) * 60 - mm) * 60);
  const countdown = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  const waveColor = s.economyPhase === 'boom' ? '#62b144' : s.economyPhase === 'recession' ? '#d9534f' : '#58a6d8';
  return `
    <div class="econ-banner">
      <svg class="econ-skyline-svg" viewBox="0 0 800 180" preserveAspectRatio="xMidYMax slice" fill="#3a5f78">
        <rect x="0" y="130" width="800" height="50"/>
        <rect x="30" y="80" width="44" height="100"/><rect x="82" y="52" width="38" height="128"/>
        <rect x="130" y="95" width="52" height="85"/><rect x="200" y="65" width="32" height="115"/>
        <rect x="242" y="42" width="48" height="138"/><rect x="302" y="88" width="60" height="92"/>
        <rect x="382" y="58" width="42" height="122"/><rect x="436" y="72" width="55" height="108"/>
        <rect x="505" y="48" width="40" height="132"/><rect x="556" y="84" width="64" height="96"/>
        <rect x="636" y="60" width="46" height="120"/><rect x="694" y="92" width="76" height="88"/>
      </svg>
      <div class="econ-banner-inner">
        <div class="econ-banner-sub">Current economy phase</div>
        <div class="econ-banner-phase ${s.economyPhase}">${phaseMeta.label.toUpperCase()}</div>
        <div class="econ-split-row">
          <span>Production</span>
          <span class="econ-wave-badge" title="${phaseMeta.summary}">
            <svg width="26" height="16" viewBox="0 0 26 16" fill="none">
              <path d="M2 10 C7 2, 11 14, 15 8 C19 2, 22 10, 24 6" stroke="${waveColor}" stroke-width="4" stroke-linecap="round"/>
            </svg>
            <span style="font-size:10px;opacity:0.75;">?</span>
          </span>
          <span>Selling</span>
        </div>
        <div class="econ-countdown">Possible phase change expected in <span class="mono">${countdown}</span></div>
      </div>
    </div>
  `;
}

function renderCvAreaChartHtml(s: GameState): string {
  const ptsRaw = [...s.cvHistory, { day: s.day, value: getCompanyValue(s) }];
  const vals = ptsRaw.map((p) => p.value);
  const minV = Math.max(0, Math.min(...vals) * 0.92);
  const maxV = Math.max(minV + 1000, Math.max(...vals) * 1.06);
  const w = 520;
  const h = 148;
  const padL = 62;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const coords = ptsRaw.map((p, i) => {
    const x = padL + (ptsRaw.length === 1 ? innerW / 2 : (i / (ptsRaw.length - 1)) * innerW);
    const y = padT + innerH - ((p.value - minV) / Math.max(1, maxV - minV)) * innerH;
    return { x, y, p };
  });
  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;
  const last = coords[coords.length - 1];
  return `
    <div class="cv-chart-card">
      <div class="cv-chart-head">
        <span>Company value</span>
        <strong class="mono pos">${fmtMoney(getCompanyValue(s))}</strong>
      </div>
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
        <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="var(--border)" stroke-dasharray="3,3"/>
        <line x1="${padL}" y1="${padT + innerH / 2}" x2="${w - padR}" y2="${padT + innerH / 2}" stroke="var(--border)" stroke-dasharray="3,3"/>
        <line x1="${padL}" y1="${padT + innerH}" x2="${w - padR}" y2="${padT + innerH}" stroke="var(--border-strong)"/>
        <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" font-size="10" fill="var(--text-2)" font-family="Menlo,monospace">${fmtMoney(maxV)}</text>
        <text x="${padL - 6}" y="${padT + innerH / 2 + 4}" text-anchor="end" font-size="10" fill="var(--text-2)" font-family="Menlo,monospace">${fmtMoney((maxV + minV) / 2)}</text>
        <text x="${padL - 6}" y="${padT + innerH + 4}" text-anchor="end" font-size="10" fill="var(--text-2)" font-family="Menlo,monospace">${fmtMoney(minV)}</text>
        <path d="${areaPath}" fill="rgba(125, 178, 87, 0.28)"/>
        <path d="${linePath}" fill="none" stroke="#7db257" stroke-width="2.5" stroke-linejoin="round"/>
        ${coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.6" fill="#7db257"/>`).join('')}
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="4.5" fill="#62b144" stroke="#fff" stroke-width="1.5"/>
        <text x="${coords[0].x.toFixed(1)}" y="${h - 6}" text-anchor="start" font-size="10" fill="var(--text-2)">Day ${ptsRaw[0].day}</text>
        <text x="${last.x.toFixed(1)}" y="${h - 6}" text-anchor="end" font-size="10" fill="var(--text-2)">Day ${last.p.day}</text>
      </svg>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;flex-wrap:wrap;gap:8px;">
        <span class="panel-sub">Includes Cash + Buildings + Warehouse + Patents CV + Net Bonds</span>
        <button class="go-map-btn" data-action="select-tab" data-tab="map">↓ Go to the map</button>
      </div>
    </div>
  `;
}

export function renderTopbar(
  el: HTMLElement,
  s: GameState,
  muted: boolean,
  musicMuted: boolean,
  timeSkipInput = '6h'
): void {
  const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
  const xpNeed = xpForNextLevel(s.playerLevel);
  const xpPct = Math.min(100, Math.round((s.playerXp / Math.max(1, xpNeed)) * 100));
  const unreadNews = Math.max(0, s.newsFeed.length - s.notificationsRead);
  const isDev = Boolean(s.devMode);
  const mob = isMobileMode(s);
  const mobTut = mob && isMobileTutorialActive(s) ? 1 : 0;
  const structKey = `${mob ? 'M' : 'D'}:${mobTut}:${muted ? 1 : 0}:${musicMuted ? 1 : 0}:${s.economyPhase}:${s.theme}:${s.playerLevel}:${s.companyName}:${unreadNews > 0 ? 1 : 0}:${isDev ? 1 : 0}:${s.companyLogoIcon ?? ''}`;
  if (lastTopbarKey === structKey && el.querySelector('#tb-cash')) {
    const cashEl = el.querySelector('#tb-cash');
    const boostEl = el.querySelector('#tb-boosts');
    const clkEl = el.querySelector('#tb-clock');
    const xpEl = el.querySelector('#tb-xp-fill') as HTMLElement | null;
    const xpPctEl = el.querySelector('#tb-xp-pct');
    const mobLvlEl = el.querySelector('#tb-mob-lvl');
    const unreadEl = el.querySelector('#tb-unread');
    if (cashEl) cashEl.textContent = isDev ? '$∞' : fmtMoney(s.cash);
    if (boostEl) boostEl.textContent = isDev ? '∞' : `${s.simBoosts}`;
    if (clkEl) clkEl.textContent = fmtClock(s.day, s.hour);
    if (xpEl) xpEl.style.width = `${xpPct}%`;
    if (xpPctEl) xpPctEl.textContent = `${xpPct}%`;
    if (mobLvlEl) mobLvlEl.textContent = `${s.playerLevel} (${xpPct}%)`;
    if (unreadEl) unreadEl.textContent = `${unreadNews}`;
    return;
  }
  lastTopbarKey = structKey;

  if (mob) {
    el.innerHTML = renderMobileTopbarHtml(s);
    return;
  }

  const musicIcon = musicMuted
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;

  const sfxIcon = muted
    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;

  el.innerHTML = `
    <div class="tb-left">
      <button class="hamburger-btn" data-action="toggle-drawer" title="Open Game Menu" aria-label="Open Game Menu">
        <span></span><span></span><span></span>
      </button>
      <div class="navbar-logo" data-action="select-tab" data-tab="map" title="Return to Company Map">
        <span class="navbar-logo-mark">A</span>
        <span>APEX</span>
      </div>
      <span class="phase-pill ${s.economyPhase}" data-action="jump-hq" data-sub="economy" title="${phaseMeta.summary}">
        ${phaseMeta.label}
      </span>
      <div class="clock-box" id="tb-clock">${fmtClock(s.day, s.hour)}</div>
      <div class="tb-time-skip" style="display:flex;align-items:center;gap:4px;margin-left:2px;">
        <input type="text" data-draft-input="timeSkipInput" value="${timeSkipInput.replace(/"/g, '&quot;')}" placeholder="6h" aria-label="Skip time amount" title="Type duration to skip (e.g. 30m, 6h, 1.5h, 1d, 2h30m)" style="width:54px;height:26px;padding:0 6px;font-size:11.5px;font-family:var(--font-mono);border-radius:4px;border:1px solid var(--border-strong);background:var(--input-bg);color:var(--text-0);" />
        <button class="btn btn-xs" data-action="skip-time" title="Advance simulation &amp; AI rivals by typed duration" style="height:26px;padding:0 7px;font-size:11px;font-weight:700;white-space:nowrap;">Skip</button>
      </div>
    </div>

    <div class="tb-center">
      <div class="tb-stack">
        <button class="tb-cash-btn ${isDev ? 'dev-on' : ''}" data-action="jump-hq" data-sub="accounting" title="${isDev ? `Dev Mode Active: Unlimited Cash (Real balance: ${fmtMoney(s.cash)})` : 'View Income Statement & Accounting'}">
          <span id="tb-cash">${isDev ? '$∞' : fmtMoney(s.cash)}</span>
        </button>
        <button class="tb-tutorial-pill" data-action="toggle-guide" title="Show/Hide Advisor">
          ${s.onboarding.dismissed ? `LEVEL ${s.playerLevel}` : 'TUTORIAL'}
        </button>
      </div>
      <button class="tb-boost-pill ${isDev ? 'dev-on' : ''}" data-action="toggle-dev-mode" title="${isDev ? 'Dev Mode Active: Unlimited Cash & Sim Boosts (Click to disable)' : 'Click to enable Dev Mode (Unlimited Cash & Sim Boosts)'}" style="cursor:pointer;">
        <span>◆</span><span id="tb-boosts">${isDev ? '∞' : s.simBoosts}</span>
      </button>
      <button class="btn-dev-toggle ${isDev ? 'active' : ''}" data-action="toggle-dev-mode" title="Toggle Dev Mode for Unlimited Cash & Sim Boosts">
        ${isDev ? 'DEV ON' : 'DEV'}
      </button>
      <div class="tb-lvl-box" data-action="jump-hq" data-sub="overview" title="Company Level & XP">
        <div class="tb-lvl-top"><span>Lv.${s.playerLevel}</span><span id="tb-xp-pct">${xpPct}%</span></div>
        <div class="tb-xp-track"><div class="tb-xp-fill" id="tb-xp-fill" style="width:${xpPct}%"></div></div>
      </div>
    </div>

    <div class="tb-right">
      <button class="tb-icon-btn ${musicMuted ? 'muted-state' : ''}" data-action="toggle-music-mute" title="${musicMuted ? 'Unmute Music' : 'Mute Music'}" aria-label="${musicMuted ? 'Unmute Music' : 'Mute Music'}">
        ${musicIcon}
      </button>
      <button class="tb-icon-btn ${muted ? 'muted-state' : ''}" data-action="toggle-mute" title="${muted ? 'Unmute All Audio' : 'Mute All Audio'}" aria-label="${muted ? 'Unmute All Audio' : 'Mute All Audio'}">
        ${sfxIcon}
      </button>
      <button class="tb-icon-btn" data-action="toggle-mobile-mode" title="Switch to Mobile Mode">Mobile</button>
      <button class="tb-icon-btn" data-action="toggle-theme" title="Toggle Light / Dark Mode">${s.theme === 'dark' ? '☀' : '☾'}</button>
      <button class="tb-icon-btn" data-action="select-tab" data-tab="chat" title="News & Notifications">
        <span>🔔</span>${unreadNews > 0 ? `<span style="color:#f0ad4e">•</span>` : ''}
      </button>
      <button class="tb-avatar-pill" data-action="jump-hq" data-sub="overview" title="Headquarters & Profile">
        <span class="tb-avatar-circle" style="background:${s.companyLogoColor || '#2f7bb5'};">${esc(s.companyLogoIcon || s.companyName.slice(0, 1).toUpperCase())}</span>
        <span class="tb-avatar-name">${esc(s.companyName.slice(0, 14))}</span>
      </button>
    </div>
  `;
}

export function renderDrawer(el: HTMLElement, s: GameState, draft: UiDraft, muted: boolean, musicMuted: boolean): void {
  const mob = isMobileMode(s);
  const dKey = `${mob ? 'M' : 'D'}:${draft.drawerOpen ? 1 : 0}:${s.selectedTab}:${s.selectedHqSubTab}:${s.realm}:${s.theme}:${s.devMode ? 1 : 0}:${muted ? 1 : 0}:${musicMuted ? 1 : 0}:${s.onboarding.dismissed ? 1 : 0}`;
  if (dKey === lastDrawerKey) return;
  lastDrawerKey = dKey;

  if (!draft.drawerOpen) {
    el.innerHTML = '';
    return;
  }

  if (mob) {
    el.innerHTML = renderMobileDrawerHtml(s);
    return;
  }

  el.innerHTML = `
    <div class="drawer-backdrop" data-action="close-drawer"></div>
    <aside class="simco-drawer" aria-label="Game Navigation Drawer">
      <div class="simco-drawer-sec">GAME</div>
      <button class="simco-drawer-item ${s.selectedTab === 'map' ? 'active' : ''}" data-action="drawer-nav" data-tab="map"><span>Map</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'warehouse' ? 'active' : ''}" data-action="drawer-nav" data-tab="warehouse"><span>Warehouse</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'market' ? 'active' : ''}" data-action="drawer-nav" data-tab="market"><span>Exchange</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'contracts' ? 'active' : ''}" data-action="drawer-nav" data-tab="contracts"><span>Contracts &amp; Companies</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'hq' && s.selectedHqSubTab === 'achievements' ? 'active' : ''}" data-action="drawer-hq" data-sub="achievements"><span>Achievements</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'library' ? 'active' : ''}" data-action="drawer-nav" data-tab="library"><span>Library</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'encyclopedia' ? 'active' : ''}" data-action="drawer-nav" data-tab="encyclopedia"><span>Encyclopedia</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'auctions' ? 'active' : ''}" data-action="drawer-nav" data-tab="auctions"><span>Auctions &amp; Gov</span>${AUCTIONS_LOCKED ? `<span class="q-badge" style="background:var(--primary-blue);color:#fff;">Soon</span>` : `<span>›</span>`}</button>
      <button class="simco-drawer-item ${s.selectedTab === 'profile' ? 'active' : ''}" data-action="drawer-nav" data-tab="profile"><span>Company Profile</span><span>›</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'simulator' ? 'active' : ''}" data-action="drawer-nav" data-tab="simulator"><span>Simulator</span><span class="q-badge">7</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'settings' ? 'active' : ''}" data-action="drawer-nav" data-tab="settings"><span>Settings</span><span>›</span></button>

      <div class="simco-drawer-sec" style="margin-top:8px;">SAVES &amp; ACCOUNT</div>
      <button class="simco-drawer-item" data-action="open-saves-modal"><span>Saves &amp; New Start</span><span class="q-badge">${loadSlotRegistry().slots.length}</span></button>
      <button class="simco-drawer-item" data-action="export-save"><span>Export Save (.json)</span><span>↓</span></button>
      <button class="simco-drawer-item" data-action="toggle-dev-mode">
        <span>Dev Mode (∞ Cash &amp; Boosts)</span>
        <span class="q-badge" style="${s.devMode ? 'background:#16a34a;color:#fff;border-color:#4ade80;' : ''}">${s.devMode ? 'ON ∞' : 'OFF'}</span>
      </button>
      <button class="simco-drawer-item" data-action="open-ai-settings"><span>AI Models &amp; Thinking</span><span class="q-badge">${(s.aiSettings?.thinkingLevel ?? 'medium').toUpperCase()}</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'ai_lab' ? 'active' : ''}" data-action="drawer-nav" data-tab="ai_lab"><span>AI Testing Lab</span><span class="q-badge" style="background:var(--primary-blue);color:#fff;">LAB</span></button>
      <button class="simco-drawer-item ${s.selectedTab === 'exchange_lab' ? 'active' : ''}" data-action="drawer-nav" data-tab="exchange_lab"><span>Experimental Exchange</span><span class="q-badge" style="background:var(--simco-amber);color:#fff;">EXP</span></button>
      <button class="simco-drawer-item" data-action="browse-companies"><span>Browse Companies (${PARTNERS.length})</span><span>›</span></button>
      <button class="simco-drawer-item" data-action="drawer-hq" data-sub="overview"><span>Headquarters</span><span>›</span></button>
      <button class="simco-drawer-item" data-action="switch-realm" data-realm="${s.realm === 0 ? 1 : 0}"><span>Realms (Active: R${s.realm})</span><span>⇄</span></button>
      <button class="simco-drawer-item" data-action="toggle-theme"><span>Theme: ${s.theme === 'dark' ? 'Dark' : 'Light'}</span><span>${s.theme === 'dark' ? '☀' : '☾'}</span></button>
      <button class="simco-drawer-item" data-action="toggle-guide"><span>${s.onboarding.dismissed ? 'Resume tutorial' : 'Stop tutorial'}</span><span>•</span></button>
      <button class="simco-drawer-item" data-action="toggle-music-mute"><span>Music: ${musicMuted ? 'Muted' : 'On'}</span><span>♪</span></button>
    </aside>
  `;
}

export function renderNavbar(el: HTMLElement, s: GameState): void {
  const activePlots = s.plots.filter((p) => p.construction || p.production || p.retail).length;
  const incomingContracts = s.contracts.filter((c) => c.status === 'incoming').length;
  const execCount = Object.values(s.executives).filter(Boolean).length;
  const openAuc = (s.auctions ?? []).length;
  const mob = isMobileMode(s);
  const navKey = `${mob ? 'M' : 'D'}:${s.selectedTab}:${activePlots}:${s.inventory.length}:${incomingContracts}:${s.activeResearch ? 1 : 0}:${execCount}:${openAuc}`;
  if (navKey === lastNavbarKey) return;
  lastNavbarKey = navKey;

  if (mob) {
    el.innerHTML = renderMobileNavbarHtml(s);
    return;
  }

  const tabs: { id: TabId; label: string; badge?: string; cls?: string }[] = [
    { id: 'map', label: 'Map', badge: activePlots > 0 ? `${activePlots}` : undefined },
    { id: 'warehouse', label: 'Warehouse', badge: `${s.inventory.length}`, cls: 'blue' },
    { id: 'market', label: 'Exchange' },
    { id: 'hq', label: 'HQ', badge: s.activeResearch ? 'R&D' : undefined, cls: 'blue' },
    { id: 'contracts', label: 'Contracts', badge: incomingContracts > 0 ? `${incomingContracts}` : undefined, cls: 'amber' },
    { id: 'executives', label: 'Execs', badge: `${execCount}/4`, cls: 'blue' },
    { id: 'encyclopedia', label: 'Wiki' },
    { id: 'library', label: 'Library' },
    { id: 'auctions', label: 'Auctions', badge: AUCTIONS_LOCKED ? 'Soon' : openAuc > 0 ? `${openAuc}` : undefined, cls: AUCTIONS_LOCKED ? 'blue' : 'amber' },
    { id: 'profile', label: 'Profile' },
    { id: 'chat', label: 'Chat' },
    { id: 'simulator', label: 'Sim' },
    { id: 'settings', label: 'Settings' },
    { id: 'ai_lab', label: 'AI Lab', badge: 'LAB', cls: 'blue' },
    { id: 'exchange_lab', label: 'Experimental', badge: 'EXP', cls: 'amber' },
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

  const nextTask = !ob.startedProduction
    ? { label: 'Complete your first production', target: 'map' }
    : !ob.startedRetail
      ? { label: 'Stock a retail store to sell goods', target: 'map' }
      : !ob.tradedSpot
        ? { label: 'Sell or buy goods on the Exchange', target: 'market' }
        : { label: 'Sign a B2B contract', target: 'contracts' };

  el.innerHTML = `
    <div class="advisor-strip" data-action="select-tab" data-tab="${nextTask.target}" style="cursor:pointer;" title="Go to next step">
      <div class="advisor-avatar">A</div>
      <span class="advisor-arrow">→</span>
      <span class="advisor-task">${nextTask.label}</span>
    </div>
    <div class="advisor-progress">
      <span class="ob-step ${ob.startedProduction ? 'done' : ''}">${ob.startedProduction ? '✓' : '1'} Prod</span>
      <span class="ob-step ${ob.startedRetail ? 'done' : ''}">${ob.startedRetail ? '✓' : '2'} Retail</span>
      <span class="ob-step ${ob.tradedSpot ? 'done' : ''}">${ob.tradedSpot ? '✓' : '3'} Market</span>
      <span class="ob-step ${ob.signedContract ? 'done' : ''}">${ob.signedContract ? '✓' : '4'} Contract</span>
      <button class="btn btn-xs" data-action="dismiss-guide" title="Dismiss Advisor">✕</button>
    </div>
  `;
}

// ---------- Tab 1: Map / Buildings ----------

function computeInspectorKey(s: GameState, plotIndex: number, draft: UiDraft): string {
  const plot = s.plots[plotIndex];
  if (!plot) return 'none';
  const devFlag = s.devMode ? 1 : 0;
  if (!plot.buildingType) {
    if (plotIndex >= s.unlockedSlots) return `locked:${plotIndex}:${s.unlockedSlots}:${s.simBoosts}:${devFlag}`;
    return `empty:${plotIndex}:${draft.buildCategory}:${draft.buildSearch}:${Math.floor(getStockQty(s, 'reinforced_concrete'))}:${Math.floor(getStockQty(s, 'bricks'))}:${Math.floor(getStockQty(s, 'planks'))}:${Math.floor(getStockQty(s, 'construction_units'))}`;
  }
  if (plot.construction) {
    return `const:${plotIndex}:${plot.buildingType}:${plot.construction.kind}:${plot.construction.targetLevel}:${hasEnoughBoosts(s, 1) ? 1 : 0}:${devFlag}:${draft.showBuildingMore ? 1 : 0}`;
  }
  const def = BUILDINGS[plot.buildingType];
  const robotsSig = def?.eligibleForRobots
    ? `r:${plot.hasRobots ? 1 : 0}:${plot.robotsInstalled ? 1 : 0}:${plot.robotsCount ?? 0}:${plot.robotsQuality ?? -1}:${plot.robotInstall ? 1 : 0}:${draft.robotQuality ?? -1}:${s.inventory
        .filter((l) => l.itemId === 'robots' && !l.isBlocked && l.qty > 0)
        .map((l) => `${l.quality}=${Math.floor(l.qty)}`)
        .join('.')}`
    : '';
  if (plot.production) {
    return `prod:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${robotsSig}:${plot.production.recipeId}:${plot.production.quality}:${plot.production.batchesTotal}:${(plot.productionQueue ?? []).length}:${draft.showQueueFormWhileBusy ? 1 : 0}:${draft.prodSmartInput}:${draft.selectedRecipeId ?? ''}:${devFlag}:${draft.showBuildingMore ? 1 : 0}`;
  }
  if (plot.retail) {
    return `retail:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${plot.retail.itemId}:${plot.retail.quality}:${plot.retail.unitPrice}:${draft.showBuildingMore ? 1 : 0}`;
  }
  if (def?.isRetail) {
    const allowed = def.sellsItems;
    const lotsSig = s.inventory
      .filter((l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0)
      .map((l) => `${l.itemId}:${l.quality}:${Math.floor(l.qty)}`)
      .join(',');
    return `retail_idle:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${draft.retailItemKey}:${draft.retailQty}:${draft.retailPrice}:${lotsSig}:${draft.showBuildingMore ? 1 : 0}`;
  }
  const reqInputQ = Math.max(0, draft.prodQuality - 1);
  const invSig = def?.recipes
    .flatMap((r) => r.inputs.map((i) => `${i.itemId}:${Math.floor(getStockQty(s, i.itemId, reqInputQ))}`))
    .join(',');
  const soSig = plot.salesOffice ? `${plot.salesOffice.searching ? 1 : 0}:${plot.salesOffice.orders.length}:${devFlag}` : '';
  return `idle:${plotIndex}:${plot.buildingType}:${plot.level}:${plot.customName ?? ''}:${robotsSig}:${draft.prodSmartInput}:${draft.prodQuality}:${draft.selectedRecipeId ?? ''}:${draft.showBuildingMore ? 1 : 0}:${s.economyPhase}:${devFlag}:${Math.floor(s.cash / 50)}:${invSig}:${soSig}`;
}

function renderMapTabShell(s: GameState, draft: UiDraft): string {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const bldgVal = getBuildingValue(s);
  const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
  lastInspectorKey = computeInspectorKey(s, selectedPlot.index, draft);
  const inspectorHtml = renderPlotInspector(s, selectedPlot.index, draft);

  const dEv = s.activeDisruption;
  const dMods = getDisruptionModifiers(s);
  const disruptionBanner = dEv
    ? `<div class="sub-card warn-card" style="margin-bottom:8px;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
        <div><strong>⚠ Market Event: ${dEv.title}</strong> — <span style="font-size:12px;">${dEv.summary ?? dEv.description ?? ''}</span></div>
        <span class="q-badge">Prod ${(dMods.prodSpeedMult * 100).toFixed(0)}% · Retail ${(dMods.retailSpeedMult * 100).toFixed(0)}% · ${Math.max(1, Math.round(dEv.endsTotalHours - s.totalHours))}h left</span>
      </div>`
    : '';
  const zoneLabelsBar = s.settings?.map?.showZoneLabels !== false
    ? `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 10px;border-top:1px solid var(--border);font-size:11px;">
        <span class="muted" style="font-weight:700;">Cosmetic Zone Labels (0 bonus):</span>
        ${[0, 1, 2].map((row) => {
          const existing = (s.campusZoneLabels ?? []).find((z) => z.row === row);
          return `<button class="btn btn-xs" data-action="set-zone-label" data-row="${row}" title="Cycle/set cosmetic label for Row ${row + 1}">R${row + 1}: ${existing?.label || 'Unlabeled'}</button>`;
        }).join('')}
        <span class="muted" style="margin-left:auto;">Drag built slots to rearrange</span>
      </div>`
    : '';

  return `
    ${disruptionBanner}
    <div class="map-layout">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Company Map &amp; Slots</div>
            <div class="panel-sub" id="campus-sub">${builtCount}/${s.unlockedSlots} Slots Built (${Math.max(0, MAX_BUILDING_PLOTS - s.unlockedSlots)} Locked) · Ref. Assets: <span class="mono">${fmtMoney(bldgVal)}</span></div>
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
          <div class="campus-hint">Click any slot to inspect, build, or rush · Drag to rearrange · Scroll to zoom</div>
        </div>
        ${zoneLabelsBar}
      </section>
      <aside class="panel" id="plot-inspector">${inspectorHtml}</aside>
    </div>
  `;
}

function updateMapTabInPlace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
  const subKey = `${builtCount}:${s.unlockedSlots}:${Math.round(getBuildingValue(s))}`;
  if (subKey !== lastCampusSubText) {
    lastCampusSubText = subKey;
    const subEl = el.querySelector('#campus-sub');
    if (subEl) {
      subEl.innerHTML = `${builtCount}/${s.unlockedSlots} Slots Built (${Math.max(0, MAX_BUILDING_PLOTS - s.unlockedSlots)} Locked) · Ref. Assets: <span class="mono">${fmtMoney(getBuildingValue(s))}</span>`;
    }
  }
  const aoText = `AO ${getEffectiveAoPct(s).toFixed(1)}%`;
  if (aoText !== lastCampusAoText) {
    lastCampusAoText = aoText;
    const aoEl = el.querySelector('#campus-ao-badge');
    if (aoEl) aoEl.textContent = aoText;
  }
  const seasonText = `Season: ${s.activeSeason.toUpperCase()}`;
  if (seasonText !== lastCampusSeasonText) {
    lastCampusSeasonText = seasonText;
    const seasonEl = el.querySelector('#campus-season-badge');
    if (seasonEl) seasonEl.textContent = seasonText;
  }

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

  if (selectedPlot.robotInstall) {
    const ri = selectedPlot.robotInstall;
    const remMs = getRobotInstallRemainingMs(s, selectedPlot);
    const pct = Math.min(100, Math.max(0, Math.round(((ri.totalMs - remMs) / Math.max(1, ri.totalMs)) * 100)));
    const bar = inspectorEl.querySelector('#insp-robot-install-bar') as HTMLElement | null;
    const eta = inspectorEl.querySelector('#insp-robot-install-eta');
    if (bar) bar.style.width = `${pct}%`;
    if (eta) eta.textContent = fmtRemainingHrs(remMs / 3_600_000);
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
    const canUnlock = hasEnoughBoosts(s, boostCost);
    return `
      <div class="panel-header">
        <div class="panel-title">Plot #${plotIndex + 1} · Locked Slot</div>
      </div>
      <div class="sub-card">
        <div style="font-size:13px;">This building slot is currently locked.</div>
        <div class="panel-sub">Slots unlock automatically every 2 Company Levels, or unlock immediately with Sim Boosts (Tier costs: 50 / 100 / 500 / 500).</div>
        <button class="btn btn-primary" ${canUnlock ? '' : 'disabled'} data-action="unlock-slot">
          Unlock Next Plot (${s.devMode ? 'DEV ∞' : `◆ ${boostCost}`})
        </button>
      </div>
    `;
  }

  // Empty unlocked plot -> Place Building 2-col visual grid (Screenshot 4)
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
        ? `<div class="muted" style="padding:14px;text-align:center;grid-column:1/-1;">No facilities match "${draft.buildSearch}".</div>`
        : filtered
            .map((b) => {
              const bd = getConstructionBreakdown(s, b.type, 1);
              const isBankLimit = b.type === 'bank' && s.plots.some((p) => p.buildingType === 'bank');
              const bomCells = bd.missingItems
                .map(
                  (mi) => `
                  <div class="simco-bom-cell ${mi.missing > 0 ? 'lacking' : ''}">
                    <span>${mi.need}x</span>
                    <img src="${getItemArtworkUrl(mi.itemId)}" alt="${mi.name}" loading="lazy" decoding="async" />
                  </div>`
                )
                .join('');
              return `
                <div class="simco-build-card" ${isBankLimit ? '' : `data-action="open-build-modal" data-plot="${plotIndex}" data-btype="${b.type}"`} style="${isBankLimit ? 'opacity:0.55;cursor:not-allowed;' : ''}">
                  <div class="simco-build-art-box">
                    ${b.hasTexture ? `<img src="${getBuildingArtworkUrl(b.type, 1)}" alt="${b.name}" loading="lazy" decoding="async" />` : renderBuildingThumb(b, false)}
                    ${b.hasAbundance ? `<span class="cat-pill" style="position:absolute;top:4px;right:4px;">Abundance</span>` : ''}
                  </div>
                  <div class="simco-build-name">${b.name}${isBankLimit ? ' (Limit 1)' : ''}</div>
                  <div class="simco-build-bom">${bomCells}</div>
                  <div class="simco-build-approx">approx. ${fmtMoney(bd.marketCostUsd)} · ${bd.buildDurationHours}h</div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="panel-header">
        <div>
          <div class="panel-title">Plot #${plotIndex + 1} · Construction (${BUILDING_LIST.length})</div>
          <div class="panel-sub">Select a building to inspect BOM &amp; construct</div>
        </div>
      </div>
      <div class="filter-row">
        ${bCats.map((cat) => `<button class="btn btn-xs ${draft.buildCategory === cat ? 'btn-primary' : ''}" data-action="build-cat" data-cat="${cat}">${cat}</button>`).join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search ${BUILDING_LIST.length} buildings..." value="${draft.buildSearch.replace(/"/g, '&quot;')}" data-draft="buildSearch" />
      <div class="scroll-list simco-build-grid" style="max-height:460px;">${cards}</div>
    `;
  }

  // Occupied building -> Sim Companies Card Header + Expandable More Menu (Screenshots 1 & 3)
  const def = BUILDINGS[plot.buildingType];
  const displayName = plot.customName ?? def.name;
  const hourlyWage = getEffectiveHourlyWage(s, plot);
  const workerCount = Math.max(10, Math.round((def.wagePerHr ?? 104) * plot.level));
  const status: string = plot.construction
    ? plot.construction.kind
    : plot.robotInstall
    ? 'installing robots'
    : plot.production
    ? 'producing'
    : plot.retail
    ? 'selling'
    : 'idle';
  const robotCost = getRobotInstallCost(plot);
  const hasInstalledRobots = Boolean(plot.robotsInstalled || plot.hasRobots || plot.robotInstall);
  const isBusy = Boolean(plot.construction || plot.robotInstall || plot.production || plot.retail);
  const upgradeBlockedByRobots = hasInstalledRobots && !plot.construction;
  const upgradeDisabled = isBusy || upgradeBlockedByRobots;
  const upgradeTitle = upgradeBlockedByRobots ? 'Remove robots before upgrading' : 'Upgrade Building';

  const robotsPanelHtml = (() => {
    if (!def.eligibleForRobots) return '';
    const reqQty = getRequiredRobotsCount(def.type, plot.level);
    const minQ = getMinRobotQuality(plot.level);
    const installHrs = getRobotInstallDurationMs(def.type, plot.level) / 3_600_000;

    if (plot.robotInstall) {
      const ri = plot.robotInstall;
      const remMs = getRobotInstallRemainingMs(s, plot);
      const pct = Math.min(100, Math.max(0, Math.round(((ri.totalMs - remMs) / Math.max(1, ri.totalMs)) * 100)));
      const refund = Math.floor(ri.count * 0.5);
      return `
        <div class="sub-card highlight" style="margin-top:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
            <strong>🤖 Installing Robots (${ri.count}× Q${ri.quality})</strong>
            <span class="mono muted" id="insp-robot-install-eta">${fmtRemainingHrs(remMs / 3_600_000)}</span>
          </div>
          <div class="progress-track" style="height:8px;margin-top:4px;"><div class="progress-fill blue" id="insp-robot-install-bar" style="width:${pct}%"></div></div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px;">
            <span class="muted" style="font-size:11px;">Completes to −3% wage cost</span>
            <button class="btn btn-xs btn-danger" ${plot.production || plot.construction ? 'disabled' : ''} data-action="remove-robots" data-plot="${plotIndex}" title="Returns ${refund}× Q0 Robots">Cancel (${refund}× Q0)</button>
          </div>
        </div>
      `;
    }

    if (plot.robotsInstalled || plot.hasRobots) {
      const count = plot.robotsCount && plot.robotsCount > 0 ? plot.robotsCount : reqQty;
      const installedQ = typeof plot.robotsQuality === 'number' ? plot.robotsQuality : minQ;
      const refund = getInstalledRobotsRefundOnRemove({ ...plot, robotsCount: count });
      return `
        <div class="sub-card" style="margin-top:8px;border-color:rgba(91,192,222,0.45);background:rgba(60,140,182,0.08);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="font-size:12px;">
              <strong>🤖 Robots Installed (${count}× Q${installedQ}, -3% wage)</strong>
              <div class="muted" style="font-size:11px;">Remove robots before upgrading or scrapping.</div>
            </div>
            <button class="btn btn-xs btn-danger" ${plot.production || plot.construction ? 'disabled' : ''} data-action="remove-robots" data-plot="${plotIndex}" title="Returns ${refund}× Q0 Robots to warehouse">
              Remove Robots (Returns ${refund}× Q0 Robots)
            </button>
          </div>
        </div>
      `;
    }

    const qualifyingLots = s.inventory
      .filter((l) => l.itemId === 'robots' && !l.isBlocked && l.quality >= minQ && Math.floor(l.qty) > 0)
      .sort((a, b) => a.quality - b.quality);
    const totalQualifyingStock = qualifyingLots.reduce((sum, l) => sum + Math.floor(l.qty), 0);
    const qualityChoices = new Set<number>([minQ]);
    for (const l of qualifyingLots) qualityChoices.add(l.quality);
    const sortedChoices = Array.from(qualityChoices).sort((a, b) => a - b);
    const defaultQ =
      typeof draft.robotQuality === 'number' && draft.robotQuality >= minQ
        ? draft.robotQuality
        : qualifyingLots.find((l) => Math.floor(l.qty) >= reqQty)?.quality ?? minQ;
    const stockAtSelected = Math.floor(
      s.inventory.find((l) => l.itemId === 'robots' && l.quality === defaultQ && !l.isBlocked)?.qty ?? 0
    );
    const canInstall = !isBusy && stockAtSelected >= reqQty;
    const stockBreakdown =
      qualifyingLots.length > 0
        ? qualifyingLots.map((l) => `Q${l.quality}: ${Math.floor(l.qty)}`).join(', ')
        : '0 in warehouse';
    const disabledReason = isBusy
      ? 'Stop active job first'
      : stockAtSelected < reqQty
      ? `Need ${reqQty}× Q${defaultQ} Robots`
      : '';

    return `
      <div class="sub-card" style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <div style="font-size:12px;">
            <strong>🤖 Install Robots: ${reqQty}× Q${minQ}+</strong>
            <span class="muted" style="font-size:11px;"> · −3% wage · ${fmtRemainingHrs(installHrs)} install (Lv.${plot.level + 1} time)</span>
          </div>
          <div class="mono" style="font-size:11px;color:${totalQualifyingStock >= reqQty ? 'var(--good)' : 'var(--bad)'};">
            Stock: ${stockBreakdown}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;">
          <label for="insp-robot-quality" class="muted" style="font-size:11px;">Quality:</label>
          <select id="insp-robot-quality" data-robot-quality-select="1" class="input" style="width:auto;padding:2px 6px;font-size:11px;">
            ${sortedChoices
              .map((q) => {
                const qtyAtQ = Math.floor(
                  s.inventory.find((l) => l.itemId === 'robots' && l.quality === q && !l.isBlocked)?.qty ?? 0
                );
                return `<option value="${q}" ${q === defaultQ ? 'selected' : ''}>Q${q} (${qtyAtQ} owned)</option>`;
              })
              .join('')}
          </select>
          <button class="btn btn-xs btn-primary" ${canInstall ? '' : 'disabled'} data-action="install-robots" data-plot="${plotIndex}" data-quality="${defaultQ}" title="${disabledReason || `Install ${reqQty}× Q${defaultQ} Robots`}">
            Install Robots (${reqQty}× Q${defaultQ})
          </button>
          <span class="muted" style="font-size:10px;">Est. value ${fmtMoney(robotCost)} · Q${minQ}+ required</span>
        </div>
      </div>
    `;
  })();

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
        <button class="btn-rush" ${hasEnoughBoosts(s, boostCost) ? '' : 'disabled'} data-action="rush-job" data-plot="${plotIndex}">
          RUSH FINISH (${s.devMode ? 'DEV ∞' : `◆ ${boostCost}`})
        </button>
      </div>
    `;
  } else if (plot.buildingType === 'sales_offices') {
    const so = plot.salesOffice ?? { searching: false, searchHoursElapsed: 0, searchHoursTotal: 47, orders: [] };
    const pct = so.searching ? Math.min(100, Math.round((so.searchHoursElapsed / 47) * 100)) : 0;
    const openOrders = so.orders.filter((o) => o.status === 'open');
    const searchWages = Math.round(getEffectiveHourlyWage(s, plot) * 47);
    const soRem = Math.max(0, 47 - so.searchHoursElapsed);
    const soBoost = Math.max(1, Math.ceil(soRem * 0.5));
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="font-weight:700;">Aerospace Sales Office (${plot.level} order slot${plot.level > 1 ? 's' : ''})</div>
        <div class="panel-sub">47h search cycle · Wages only during search · XP: ${Math.round(564 / Math.max(1, plot.level))} per delivered order</div>
        ${
          so.searching
            ? `<div class="progress-track"><div class="progress-fill blue" style="width:${pct}%"></div></div>
               <div class="mono" style="font-size:12px;">Searching: ${fmtRemainingHrs(soRem)} remaining</div>
               <button class="btn-rush" ${hasEnoughBoosts(s, soBoost) ? '' : 'disabled'} data-action="rush-job" data-plot="${plotIndex}">RUSH SEARCH (${s.devMode ? 'DEV ∞' : `◆ ${soBoost}`})</button>`
            : `<button class="btn btn-primary btn-sm" ${hasEnoughCash(s, searchWages) ? '' : 'disabled'} data-action="so-search" data-plot="${plotIndex}">Start 47h Search (${fmtMoney(searchWages)})</button>`
        }
        ${openOrders
          .map(
            (o) => `<div class="sub-card" style="margin-top:4px;font-size:12px;">
              <div style="display:flex;justify-content:space-between;">
                <span class="item-cell"><span class="item-ico">${resourceIconSvg(o.itemId, 20)}</span>${o.qty}× ${RESOURCES[o.itemId]?.name ?? o.itemId}${itemSupportsQuality(o.itemId) ? ` Q${o.quality}` : ''}</span>
                <strong class="mono pos">${fmtMoney(o.qty * o.rewardPerUnit)}</strong>
              </div>
              <div style="display:flex;gap:4px;">
                <button class="btn btn-xs btn-success" ${getLotQty(s, o.itemId, o.quality) >= o.qty ? '' : 'disabled'} data-action="so-deliver" data-plot="${plotIndex}" data-id="${o.id}">Deliver</button>
                <button class="btn btn-xs" data-action="so-reject" data-plot="${plotIndex}" data-id="${o.id}">Reject</button>
              </div>
            </div>`
          )
          .join('')}
      </div>
    `;
  } else if (plot.buildingType === 'restaurant') {
    const rest = plot.restaurant ?? {
      style: 'economy' as const,
      rating: 0,
      activeCycle: false,
      cycleHoursElapsed: 0,
      cycleHoursTotal: 12,
      expectedRevenue: 0,
      lastOccupancyPct: 0,
      menu: { saladItemId: 'salad', mainItemId: 'steak', drinkItemId: 'coffee', menuPrice: 140, qualityMode: 'low' as const, autoRenew: false },
    };
    const seats = (rest.style === 'economy' ? 1000 : 500) * Math.max(1, plot.level);
    const itemsNeed = Math.max(1, Math.ceil(seats / 25));
    const reconstructCost = Math.round(plot.level * 3450 * Math.max(1, def.constructionUnits ?? 4) * 0.15);
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Restaurant (${rest.style.toUpperCase()})</strong>
          <span class="q-badge">★ ${rest.rating.toFixed(2)} · ${seats} seats</span>
        </div>
        ${
          rest.reconstructingTo
            ? `<div class="panel-sub">Reconstructing to <strong>${rest.reconstructingTo}</strong> (${fmtRemainingHrs(Math.max(0, (rest.reconstructHoursTotal ?? 1) - (rest.reconstructHoursElapsed ?? 0)))} left)</div>`
            : rest.activeCycle
              ? `<div class="progress-track"><div class="progress-fill amber" style="width:${Math.min(100, Math.round((rest.cycleHoursElapsed / 12) * 100))}%"></div></div>
                 <div class="mono" style="font-size:12px;">Open (Non-cancellable) · ${fmtRemainingHrs(Math.max(0, 12 - rest.cycleHoursElapsed))} left · Occ ${rest.lastOccupancyPct}% · Est ${fmtMoney(rest.expectedRevenue)}</div>`
              : `<div class="panel-sub">12h cycle commits ${itemsNeed} of each menu category (spoilage applies).</div>
                 <div class="form-row">
                   <div class="field"><label>Salad</label><select id="rest-salad">${RESTAURANT_MENU_CATEGORIES.salad.map((id) => `<option value="${id}" ${rest.menu.saladItemId === id ? 'selected' : ''}>${RESOURCES[id]?.name ?? id} (${Math.floor(getStockQty(s, id))})</option>`).join('')}</select></div>
                   <div class="field"><label>Main</label><select id="rest-main">${RESTAURANT_MENU_CATEGORIES.main.map((id) => `<option value="${id}" ${rest.menu.mainItemId === id ? 'selected' : ''}>${RESOURCES[id]?.name ?? id} (${Math.floor(getStockQty(s, id))})</option>`).join('')}</select></div>
                   <div class="field"><label>Drink</label><select id="rest-drink">${RESTAURANT_MENU_CATEGORIES.drink.map((id) => `<option value="${id}" ${rest.menu.drinkItemId === id ? 'selected' : ''}>${RESOURCES[id]?.name ?? id} (${Math.floor(getStockQty(s, id))})</option>`).join('')}</select></div>
                 </div>
                 <div class="form-row">
                   <div class="field"><label>Menu Price ($60–$350)</label><input type="number" id="rest-price" min="60" max="350" value="${rest.menu.menuPrice}" /></div>
                   <div class="field"><label>Quality Mode</label><select id="rest-qmode"><option value="low" ${rest.menu.qualityMode === 'low' ? 'selected' : ''}>Low (Q0↑)</option><option value="high" ${rest.menu.qualityMode === 'high' ? 'selected' : ''}>High (Q12↓)</option></select></div>
                 </div>
                 <div style="display:flex;gap:6px;flex-wrap:wrap;">
                   <button class="btn btn-success btn-sm" data-action="rest-open" data-plot="${plotIndex}">Open 12h Cycle</button>
                   <button class="btn btn-sm" ${hasEnoughCash(s, reconstructCost) ? '' : 'disabled'} data-action="rest-reconstruct" data-plot="${plotIndex}">Convert to ${rest.style === 'economy' ? 'Luxury' : 'Economy'} (${fmtMoney(reconstructCost)})</button>
                 </div>`
        }
      </div>
    `;
  } else if (RECREATION_BUILDINGS.has(plot.buildingType)) {
    const rec = plot.recreation ?? { cycleHoursElapsed: 0, cycleHoursTotal: 168, autoRenew: true, active: true };
    const pct = Math.min(100, Math.round((rec.cycleHoursElapsed / rec.cycleHoursTotal) * 100));
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="font-weight:700;">Recreation Facility · 7-Day XP Cycle</div>
        <div class="panel-sub">+${Math.round((def.speedBonusPerLevel ?? 0) * plot.level * 100)}% speed bonus · 120 XP/hr (20,160 XP paid after 7 days) · Upkeep: ${RECREATION_UPKEEP_BOOSTS} Boosts/wk</div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
          <span class="mono">${fmtRemainingHrs(Math.max(0, rec.cycleHoursTotal - rec.cycleHoursElapsed))} left (${pct}%)</span>
          <button class="btn btn-xs ${rec.autoRenew ? 'btn-success' : ''}" data-action="rec-toggle-renew" data-plot="${plotIndex}">Auto-Renew: ${rec.autoRenew ? 'ON' : 'OFF'}</button>
        </div>
      </div>
    `;
  } else if (def.isRetail) {
    bodyHtml = renderRetailPanel(s, plotIndex, draft, def);
  } else if (def.recipes.length === 0) {
    let bonusLine = def.description;
    if (def.speedBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.speedBonusPerLevel * plot.level * 100)}% company-wide production speed (Total: +${Math.round(getRecreationSpeedBonus(s) * 100)}%).`;
    } else if (def.type === 'bank') {
      bonusLine = `Active Bonus: Raises CFO Accounting Overhead tax-free threshold by +${fmtMoney(getBankAccountingLift(s))} (L1–40: $50k×skill/lv; L41–50: +$25k×skill/lv). Zero upkeep reduction.`;
    } else if (def.execBonusPerLevel) {
      bonusLine = `Active Bonus: +${Math.round(def.execBonusPerLevel * plot.level * 100)}% executive effectiveness · Apprentice slots unlocked: ${getAcademyApprenticeSlots(s)}/4 (1 per 5 combined Academy levels).`;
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
    const qList = plot.productionQueue ?? [];
    const totalQueuedHrs = getPlotQueuedHours(s, plot);
    const maxQueueHrs = getMaxQueueHours(s.playerLevel);
    const remainingQueueCapHrs = Math.max(0, maxQueueHrs - totalQueuedHrs);
    const activeRecipeId = def.recipes.some((r) => r.id === draft.selectedRecipeId) ? draft.selectedRecipeId! : def.recipes[0]?.id ?? '';
    const activeRecipeObj = def.recipes.find((r) => r.id === activeRecipeId) ?? def.recipes[0];
    const qRate = activeRecipeObj
      ? (activeRecipeObj.outputQty / Math.max(0.05, activeRecipeObj.hoursPerBatch)) * Math.max(1, plot.level) * getEffectiveProductionSpeed(s, plot, activeRecipeObj.outputId)
      : 10;
    const qParsed = parseSmartProductionInput(draft.prodSmartInput, qRate, Math.max(0.1, remainingQueueCapHrs));
    const queueRows = qList.map((qo, qi) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;">
        <span>#${qi + 1} · <b>${qo.targetUnits ?? qo.batchesTotal}</b>× ${RESOURCES[qo.outputId]?.name ?? qo.outputId}${itemSupportsQuality(qo.outputId) ? ` <span class="q-badge q${qo.quality}">Q${qo.quality}</span>` : ''}</span>
        <button class="btn btn-xs btn-danger" data-action="cancel-queued-prod" data-plot="${plotIndex}" data-qidx="${qi}">✕</button>
      </div>
    `).join('');
    bodyHtml = `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(ord.outputId)}</span>
            <span>Producing ${RESOURCES[ord.outputId]?.name ?? ord.outputId}</span>
          </div>
          ${itemSupportsQuality(ord.outputId) ? `<span class="q-badge q${ord.quality}">${qualityStars(ord.quality)} Q${ord.quality}</span>` : `<span class="tiny muted">Standard</span>`}
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill" id="insp-prod-bar" style="width:${pct}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:12px;">
          <span>${ord.targetUnits ? `Target: <strong class="mono">${ord.targetUnits.toLocaleString()} u</strong>` : `Batches: <strong class="mono" id="insp-prod-batches">${ord.batchesDone}/${ord.batchesTotal}</strong>`}</span>
          <span>ETA: <strong class="mono" id="insp-prod-eta">${fmtRemainingHrs(remHrs)}</strong></span>
          <span>Cost/u: <strong class="mono">${fmtMoney(ord.unitCostEstimate)}</strong></span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px;flex-wrap:wrap;">
          <button class="btn-rush" ${hasEnoughBoosts(s, boostCost) ? '' : 'disabled'} data-action="rush-job" data-plot="${plotIndex}">
            RUSH FINISH (${s.devMode ? 'DEV ∞' : `◆ ${boostCost}`})
          </button>
          <button class="btn btn-danger btn-sm" data-action="cancel-prod" data-plot="${plotIndex}">Cancel</button>
          <button class="btn btn-sm" data-action="toggle-queue-form">${draft.showQueueFormWhileBusy ? 'Hide Queue Form' : '+ Queue Next'}</button>
        </div>
        ${qList.length > 0 ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:4px;"><div class="tiny muted" style="font-weight:700;">QUEUED (${qList.length}/8 · ${totalQueuedHrs.toFixed(1)}/${maxQueueHrs}h)</div>${queueRows}</div>` : ''}
        ${draft.showQueueFormWhileBusy && activeRecipeObj ? `
          <div style="margin-top:8px;border-top:1px solid var(--border);padding-top:8px;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
              ${def.recipes.map((r) => `<button class="btn btn-xs ${r.id === activeRecipeId ? 'btn-primary' : ''}" data-action="select-recipe" data-recipe="${r.id}">${RESOURCES[r.outputId]?.name ?? r.outputId}</button>`).join('')}
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <input id="smart-prod-input" type="text" class="smart-prod-input" placeholder="e.g. 200 or 2hr or 30m" value="${(draft.prodSmartInput ?? '').replace(/"/g, '&quot;')}" data-draft-input="prodSmartInput" data-plot="${plotIndex}" data-recipe="${activeRecipeId}" autocomplete="off" />
              <button class="btn btn-success btn-sm" data-action="smart-prod-go" data-plot="${plotIndex}" data-recipe="${activeRecipeId}" data-quality="${sanitizeItemQuality(activeRecipeObj.outputId, draft.prodQuality)}" data-units="${qParsed.units}" ${qParsed.valid && remainingQueueCapHrs >= 0.05 ? '' : 'disabled'}>Queue</button>
            </div>
            <div class="tiny muted" style="margin-top:3px;">${remainingQueueCapHrs.toFixed(1)}h remaining in cap · ${qParsed.summary}</div>
          </div>
        ` : ''}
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
      ? `<div class="sub-card warn-card" style="font-size:11px;margin-bottom:6px;">Launch Pad rule: No max level cap, max 30 rockets per batch &amp; max queue 48h.</div>`
      : '';

    const levelScale = Math.max(1, plot.level);
    const activeRecipeId = def.recipes.some((r) => r.id === draft.selectedRecipeId)
      ? draft.selectedRecipeId!
      : def.recipes[0]?.id ?? '';
    const activeRecipeObj = def.recipes.find((r) => r.id === activeRecipeId) ?? def.recipes[0];

    const calcRateFor = (rec: typeof def.recipes[number]) => {
      const maxQ = !itemSupportsQuality(rec.outputId) ? 0 : isForest ? 12 : (s.qualityUnlocks[rec.outputId] ?? 0);
      const useQ = sanitizeItemQuality(rec.outputId, Math.min(draft.prodQuality, maxQ));
      const effSpeed = getEffectiveProductionSpeed(s, plot, rec.outputId);
      const baseBatchHrsRaw = isForest ? round2(rec.hoursPerBatch * (1 + useQ * 0.25)) : rec.hoursPerBatch;
      const levelBatchHrs = baseBatchHrsRaw / levelScale;
      const ratePerHr = (rec.outputQty / baseBatchHrsRaw) * levelScale * effSpeed;
      return { maxQ, useQ, effSpeed, baseBatchHrsRaw, levelBatchHrs, ratePerHr };
    };

    const activeMeta = activeRecipeObj ? calcRateFor(activeRecipeObj) : null;
    const activeParsed = activeMeta
      ? parseSmartProductionInput(draft.prodSmartInput, activeMeta.ratePerHr, maxQueueHrs)
      : null;

    // Sim Companies 2-column selectable product tiles (level-scaled batch sizes)
    const productTilesHtml =
      def.recipes.length > 0
        ? `
          <div class="simco-prod-section-hdr">SELECT A PRODUCT TO PRODUCE <span class="mono muted" style="font-size:10px;font-weight:600;margin-left:4px;">(Lv.${plot.level} batch)</span></div>
          <div class="simco-prod-grid">
            ${def.recipes
              .map((rec) => {
                const outDef = RESOURCES[rec.outputId];
                if (!outDef) return '';
                const isSel = rec.id === activeRecipeId;
                const rawScaledQty = Math.round(rec.outputQty * levelScale);
                const scaledBatchQty = plot.buildingType === 'launch_pad' ? Math.min(30, rawScaledQty) : rawScaledQty;
                return `
                  <button class="simco-prod-tile ${isSel ? 'selected' : ''}" data-action="select-recipe" data-recipe="${rec.id}" title="${outDef.name} — Lv.${plot.level} batch: +${scaledBatchQty.toLocaleString()} units">
                    <span class="simco-prod-qty">+${scaledBatchQty.toLocaleString()}</span>
                    <div class="simco-prod-img-wrap">
                      <img class="simco-prod-img" src="${getItemArtworkUrl(rec.outputId)}" alt="${outDef.name}" loading="lazy" decoding="async" />
                    </div>
                    <div class="simco-prod-footer">${outDef.name}</div>
                  </button>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    const orderedRecipes = [...def.recipes].sort((a, b) => (a.id === activeRecipeId ? -1 : b.id === activeRecipeId ? 1 : 0));
    const recipesHtml = orderedRecipes
      .map((rec) => {
        const outDef = RESOURCES[rec.outputId];
        if (!outDef) return '';
        const isSel = rec.id === activeRecipeId;
        const { useQ, effSpeed, levelBatchHrs, ratePerHr } = calcRateFor(rec);
        const requiredInputQ = useQ >= 1 ? useQ - 1 : 0;
        const modPct = getItemSpeedModifierPct(s, rec.outputId);

        const parsed = parseSmartProductionInput(draft.prodSmartInput, ratePerHr, maxQueueHrs);
        const totalOut = Math.max(1, parsed.units);
        const batchRatio = totalOut / Math.max(0.01, rec.outputQty);
        const batches = Math.max(1, Math.round(batchRatio));
        const targetUnitsAttr = `data-units="${totalOut}"`;

        const totalBaseHours = levelBatchHrs * batchRatio;
        const wage = Math.max(1, Math.round(hourlyWage * totalBaseHours));
        const estHrs = totalBaseHours / Math.max(0.2, effSpeed);

        let canProduce = parsed.valid && hasEnoughCash(s, wage) && estHrs <= maxQueueHrs + 0.05;
        let hasMissingInput = false;
        const inpPills = rec.inputs
          .map((inp) => {
            const need =
              plot.buildingType === 'general_contractor' && inp.itemId === 'bulldozers'
                ? Math.max(1, Math.ceil(totalOut * 0.125))
                : Math.max(1, Math.ceil(inp.qty * batchRatio));
            const have = getStockQty(s, inp.itemId, requiredInputQ);
            if (have < need) {
              canProduce = false;
              hasMissingInput = true;
            }
            const qSuffix = requiredInputQ > 0 ? ` Q${requiredInputQ}+` : '';
            const itemName = RESOURCES[inp.itemId]?.name ?? inp.itemId;
            return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:4px;background:var(--well-bg);border:1px solid ${have >= need ? 'var(--border)' : 'var(--danger-border)'};font-size:11px;font-weight:${have >= need ? 500 : 700};" class="${have >= need ? '' : 'neg'}"><span style="display:inline-flex;align-items:center;width:16px;height:16px;flex:0 0 16px;">${resourceIconSvg(inp.itemId)}</span><span>${itemName}${qSuffix}</span><span class="mono">${Math.floor(have)}/${need}</span></span>`;
          })
          .join('');

        return `
          <div class="well-production" style="${isSel ? 'border-color:var(--primary-blue);box-shadow:0 0 0 1px var(--primary-blue);' : ''}">
            <div class="description">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(rec.outputId)}</span>
                <span>${outDef.name}</span>
                ${itemSupportsQuality(rec.outputId) ? `<span class="q-badge q${useQ}">${qualityStars(useQ)}</span>` : ''}
                ${modPct !== 0 ? `<span class="mod-chip ${modPct > 0 ? 'pos' : 'neg'}">${modPct > 0 ? '+' : ''}${modPct}% Event</span>` : ''}
              </div>
              <div style="font-size:11px;color:var(--text-2);">
                Rate: <strong class="mono">${ratePerHr.toFixed(1)} u/hr</strong> ·
                Wages: <strong class="mono">${fmtMoney(wage)}</strong> ·
                Est. Time: <strong class="mono">${fmtShortHm(estHrs)}</strong>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">${inpPills || `<span class="pos" style="font-size:11px;">No raw inputs required</span>`}</div>
            </div>
            <div class="action-button">
              ${
                itemSupportsQuality(rec.outputId)
                  ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                      <button class="btn btn-xs" data-action="step-prod-q" data-delta="-1">−</button>
                      <span class="q-badge q${useQ}">Q${useQ} ${useQ > 0 ? qualityStars(useQ) : ''}</span>
                      <button class="btn btn-xs" data-action="step-prod-q" data-delta="1">+</button>
                    </div>`
                  : `<div class="tiny muted" style="text-align:center;padding:3px 0;">Standard (No Q)</div>`
              }
              <button class="btn btn-success btn-sm" ${canProduce ? '' : 'disabled'} data-action="start-prod" data-plot="${plotIndex}" data-recipe="${rec.id}" data-quality="${useQ}" data-batches="${batches}" ${targetUnitsAttr}>
                Produce +${totalOut.toLocaleString()}
              </button>
              ${hasMissingInput ? `<button class="btn btn-xs btn-warning" data-action="restock-prod" data-plot="${plotIndex}" data-recipe="${rec.id}" data-batches="${batches}" title="Buy missing raw inputs from Exchange & start">Restock Missing</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    const capPreset = Math.min(24, maxQueueHrs);
    bodyHtml = `
      ${specialNote}
      ${productTilesHtml}
      <div class="smart-prod-bar">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
          <label for="smart-prod-input" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--text-1);">Amount or Duration</label>
          <span class="mono tiny muted">Max ${maxQueueHrs}h</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input
            id="smart-prod-input"
            type="text"
            class="smart-prod-input"
            placeholder="e.g. 500 or 2hr or 30m or 1h30m"
            value="${(draft.prodSmartInput ?? '').replace(/"/g, '&quot;')}"
            data-draft-input="prodSmartInput"
            data-plot="${plotIndex}"
            data-recipe="${activeRecipeId}"
            autocomplete="off"
          />
          <button
            class="btn btn-success btn-sm"
            style="white-space:nowrap;"
            data-action="smart-prod-go"
            data-plot="${plotIndex}"
            data-recipe="${activeRecipeId}"
            data-quality="${activeMeta?.useQ ?? 0}"
            data-units="${activeParsed?.units ?? 1}"
            ${activeParsed?.valid ? '' : 'disabled'}
          >Go</button>
        </div>
        <div class="smart-prod-preview ${activeParsed?.valid ? (activeParsed.capped ? 'warn' : 'ok') : 'bad'}" id="smart-prod-preview">
          ${activeParsed ? `<span class="smart-mode-pill">${activeParsed.mode === 'time' ? '⏱ TIME' : '# AMOUNT'}</span> ${activeParsed.summary}` : ''}
        </div>
        <div class="smart-prod-chips">
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="30m">30m</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="1h">1h</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="2hr">2hr</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="6h">6h</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="12h">12h</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="${capPreset}h">${capPreset}h</button>
          <button class="btn btn-xs" data-action="set-smart-prod" data-val="max">Max</button>
        </div>
      </div>
      <div class="scroll-list" style="max-height:360px;display:flex;flex-direction:column;gap:8px;">${recipesHtml}</div>
    `;
  }

  return `
    <div class="simco-bldg-card">
      <div class="simco-bldg-top">
        <div style="flex:1;min-width:0;">
          <div class="simco-sq-toolbar">
            <button class="simco-sq-btn" data-action="toggle-building-more" title="More Building Actions">•••</button>
            <button class="simco-sq-btn" ${upgradeDisabled ? 'disabled' : ''} data-action="open-upgrade-modal" data-plot="${plotIndex}" title="${upgradeTitle}">↑</button>
            <button class="simco-sq-btn" data-action="open-move-modal" data-plot="${plotIndex}" title="Move / Swap Building">⇄</button>
            <button class="simco-sq-btn" data-action="open-rename-modal" data-plot="${plotIndex}" title="Rename Building">✎</button>
            <button class="simco-sq-btn" ${upgradeDisabled ? 'disabled' : ''} data-action="demolish" data-plot="${plotIndex}" title="${upgradeBlockedByRobots ? 'Remove robots before scrapping' : 'Scrap Building'}">🗑</button>
          </div>
          <button class="wiki-link" style="font-size:12px;" data-action="enc-open-building" data-building="${def.type}">? Encyclopedia</button>
          <div class="simco-bldg-title">${esc(displayName)} <span class="status-pill ${status}" style="vertical-align:middle;">${status}</span>${plot.inAuction ? ` <span class="mod-chip neg" style="vertical-align:middle;">🔨 In Auction (Locked)</span>` : ''}</div>
          <div class="simco-bldg-level">LEVEL ${plot.level} · SLOT #${plotIndex + 1}</div>
        </div>
        ${def.hasTexture ? `<img class="simco-bldg-art" src="${getBuildingArtworkUrl(def.type, getBuildingVisualTier(plot.level))}" alt="${def.name}" loading="lazy" decoding="async" />` : renderBuildingThumb(def, true)}
      </div>
      ${
        draft.showBuildingMore
          ? `<div class="simco-more-list">
              <button class="simco-more-row" data-action="toggle-building-more"><span>⚙</span><span>Control / Production</span></button>
              <button class="simco-more-row" ${plot.inAuction ? 'disabled' : ''} data-action="open-move-modal" data-plot="${plotIndex}"><span>⇄</span><span>Move / Swap Building</span></button>
              <button class="simco-more-row" data-action="open-rename-modal" data-plot="${plotIndex}"><span>✎</span><span>Rename</span></button>
              <button class="simco-more-row" ${upgradeDisabled || plot.inAuction ? 'disabled' : ''} data-action="open-upgrade-modal" data-plot="${plotIndex}" title="${plot.inAuction ? 'Locked while listed for auction' : upgradeTitle}"><span>↑</span><span>Upgrade to Level ${plot.level + 1}${upgradeBlockedByRobots ? ' (Remove robots first)' : ''}</span></button>
              <button class="simco-more-row" ${AUCTIONS_LOCKED || isBusy || plot.inAuction || (plot.productionQueue?.length ?? 0) > 0 ? 'disabled' : ''} title="${AUCTIONS_LOCKED ? 'Auctions coming soon' : ''}" data-action="open-auction-list-modal" data-plot="${plotIndex}"><span>🔨</span><span>${AUCTIONS_LOCKED ? 'List for Auction (Soon)' : plot.inAuction ? 'Listed in Auction' : 'List for Auction'}</span></button>
              <button class="simco-more-row" data-action="enc-open-building" data-building="${def.type}"><span>?</span><span>Open Encyclopedia</span></button>
              <button class="simco-more-row danger" ${upgradeDisabled || plot.inAuction ? 'disabled' : ''} data-action="demolish" data-plot="${plotIndex}" title="${plot.inAuction ? 'Locked while listed for auction' : upgradeBlockedByRobots ? 'Remove robots before scrapping' : 'Scrap Building'}"><span>🗑</span><span>Scrap Building</span></button>
            </div>`
          : ''
      }
      <div class="simco-bldg-stats">
        Wages: <strong class="mono">${fmtMoney(hourlyWage)}/h</strong><br/>
        Workers: <strong class="mono">${workerCount.toLocaleString()}</strong> · Admin overhead: <strong class="mono">${getEffectiveAoPct(s).toFixed(1)}%</strong>
        ${typeof plot.abundance === 'number' ? `<br/>Abundance: <strong class="mono ${plot.abundance >= 0.85 ? 'pos' : plot.abundance < 0.45 ? 'neg' : 'warn'}">${(plot.abundance * 100).toFixed(1)}%</strong>` : ''}
      </div>
      ${robotsPanelHtml}
      ${s.settings?.map?.inspectorMicroViews !== false ? `
        <div style="margin-top:6px;padding:6px 8px;border-radius:5px;border:1px solid var(--border);background:var(--well-bg);display:flex;align-items:center;gap:8px;">
          <svg width="86" height="34" viewBox="0 0 86 34" aria-hidden="true">
            <rect x="1" y="1" width="84" height="32" rx="4" fill="${plot.production ? '#1b3650' : plot.retail ? '#1f3b28' : '#2b3036'}" stroke="var(--border-strong)"/>
            <rect x="8" y="19" width="70" height="8" rx="2" fill="${plot.hasRobots ? '#3c8cb6' : '#525b66'}"/>
            <circle cx="20" cy="14" r="4" fill="${plot.production || plot.retail ? '#f0ad4e' : '#6c757d'}"/>
            <circle cx="43" cy="14" r="4" fill="${plot.production || plot.retail ? '#62b144' : '#6c757d'}"/>
            <circle cx="66" cy="14" r="4" fill="${plot.hasRobots ? '#5bc0de' : plot.production ? '#f0ad4e' : '#6c757d'}"/>
          </svg>
          <div style="font-size:11px;line-height:1.3;">
            <div style="font-weight:700;">Floor View · ${plot.production ? 'Active Line' : plot.retail ? 'Storefront Open' : 'Standby'}</div>
            <div class="muted">${plot.hasRobots ? 'Automated line (−3% wages)' : plot.robotInstall ? 'Installing robots' : 'Standard crew'} · Tier ${Math.min(6, Math.max(1, Math.ceil(plot.level / 2)))}</div>
          </div>
        </div>
      ` : ''}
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

// ---------- Tab 2: Warehouse (Sim Companies Grouped Horizontal Rows + Inline Exchange Widget) ----------

function renderWarehouseTab(s: GameState, draft: UiDraft): string {
  const invVal = getInventoryValue(s);
  const query = draft.whSearch.trim().toLowerCase();

  type WhCardRow = { itemId: ResourceId; quality: number; qty: number; avgCost: number; category: ResourceCategory; isBlocked?: boolean; isLocked?: boolean; displayOnProfile?: boolean };
  const ownedRows: WhCardRow[] = s.inventory
    .filter((l) => {
      const def = RESOURCES[l.itemId];
      if (!def) return false;
      if (draft.whShowBlockedOnly && !l.isBlocked) return false;
      if (draft.whCategory !== 'all' && def.category !== draft.whCategory) return false;
      if (query && !def.name.toLowerCase().includes(query)) return false;
      return true;
    })
    .map((l) => ({ ...l, category: RESOURCES[l.itemId].category }));

  let allRows: WhCardRow[] = ownedRows;
  if (draft.whShowAll) {
    const ownedSet = new Set(ownedRows.map((r) => r.itemId));
    const missingRows: WhCardRow[] = RESOURCE_LIST.filter((r) => {
      if (ownedSet.has(r.id)) return false;
      if (draft.whCategory !== 'all' && r.category !== draft.whCategory) return false;
      if (query && !r.name.toLowerCase().includes(query)) return false;
      return true;
    }).map((r) => ({ itemId: r.id, quality: 0, qty: 0, avgCost: 0, category: r.category }));
    allRows = [...ownedRows, ...missingRows];
  }

  // Group into Sim Companies–style category rows
  const grouped = new Map<string, WhCardRow[]>();
  for (const row of allRows) {
    const cat = row.category === 'raw' ? 'resources' : row.category;
    const list = grouped.get(cat) ?? [];
    list.push(row);
    grouped.set(cat, list);
  }
  const catOrder = ['agriculture', 'construction', 'resources', 'food', 'materials', 'electronics', 'automotive', 'aerospace', 'fashion', 'seasonal', 'research'];
  const orderedCats = [...grouped.keys()].sort((a, b) => {
    const ia = catOrder.indexOf(a);
    const ib = catOrder.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const sectionsHtml =
    orderedCats.length === 0
      ? `<div class="muted" style="padding:24px;text-align:center;">No items match the current filter. Click "Show all" to browse all 153 commodities.</div>`
      : orderedCats
          .map((cat) => {
            const rows = grouped.get(cat) ?? [];
            const tiles = rows
              .map((row) => {
                const def = RESOURCES[row.itemId];
                const key = `${row.itemId}:${row.quality}`;
                const selected = draft.whSelectedKey === key;
                const locked = isInventoryLocked(s, row.itemId, row.quality);
                const isBlocked = Boolean(row.isBlocked);
                const showcased = Boolean(row.displayOnProfile);
                return `
                  <div class="wh-tile ${row.qty <= 0 ? 'empty' : ''} ${selected ? 'selected' : ''}" data-action="wh-select-card" data-key="${key}">
                    ${row.quality > 0 ? `<span class="wh-tile-q">${qualityStars(row.quality)}</span>` : ''}
                    ${isBlocked || locked || showcased ? `<span class="wh-tile-q" style="right:4px;left:auto;background:var(--warning-bg);color:#111;">${isBlocked ? '⛔' : ''}${locked ? '🔒' : ''}${showcased ? '★' : ''}</span>` : ''}
                    <div class="wh-tile-top">
                      <img class="wh-tile-img" src="${getItemArtworkUrl(row.itemId)}" alt="${def.name}" loading="lazy" decoding="async" />
                      <div class="wh-tile-stats">
                        <div class="wh-tile-cost">${row.qty > 0 ? fmtMoney(row.avgCost) : fmtMoney(getSpotPrice(s, row.itemId, 0))}</div>
                        <div class="wh-tile-qty">${row.qty > 0 ? Math.floor(row.qty).toLocaleString() : '0'}</div>
                      </div>
                    </div>
                    <div class="wh-tile-name">${def.name}</div>
                  </div>
                `;
              })
              .join('');
            return `
              <div class="wh-section">
                <div class="wh-cat-header">
                  <span class="wh-cat-title">${cat}</span>
                  <button class="wh-show-all-link" data-action="wh-toggle-show-all">${draft.whShowAll ? 'Hide empty' : 'Show all'}</button>
                </div>
                <div class="wh-row-wrap">
                  <div class="wh-row-scroll" data-scroll-id="wh-row-${cat}">
                    ${tiles}
                    ${rows.length >= 3 ? `<div class="wh-swipe-hint">SWIPE</div>` : ''}
                  </div>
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
      const blocked = NON_EXCHANGEABLE_ITEMS.has(selItem);
      const locked = isInventoryLocked(s, selItem, selQ);
      const selLotObj = s.inventory.find((l) => l.itemId === selItem && l.quality === selQ);
      const lotBlocked = Boolean(selLotObj?.isBlocked);
      const lotShowcased = Boolean(selLotObj?.displayOnProfile);
      inlineMarketHtml = `
        <div class="warehouse-market">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <div class="item-cell">
              <span class="item-ico item-ico-lg">${resourceIconSvg(selItem, 40)}</span>
              <div>
                <div style="font-size:15px;"><button class="wiki-link" data-action="enc-open-item" data-item="${selItem}">${def.name}</button> ${itemSupportsQuality(selItem) ? `<span class="q-badge q${selQ}">${qualityStars(selQ)} Q${selQ}</span>` : ''} ${blocked ? '<span class="mod-chip neg">Sales Office Only</span>' : ''} ${lotBlocked ? '<span class="mod-chip neg">⛔ Blocked</span>' : ''} ${locked ? '<span class="mod-chip neg">🔒 Locked</span>' : ''} ${lotShowcased ? '<span class="mod-chip pos">★ Profile</span>' : ''}</div>
                <div class="panel-sub">Owned: <strong class="mono">${lotQty}</strong> · Spot: <strong class="mono">${fmtMoney(spot)}</strong> · Transport: <strong class="mono">${trUnits}</strong> (have ${trHave})</div>
              </div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <div class="input-group">
                <input type="number" min="1" value="${qty}" data-draft="whSellQty" title="Quantity" />
                <input type="number" min="0.05" step="0.05" value="${price.toFixed(2)}" data-draft="whSellPrice" title="Unit Price" />
                <button class="btn btn-primary" ${lotQty >= qty && !blocked && !locked && !lotBlocked ? '' : 'disabled'} data-action="wh-sell-exchange" data-item="${selItem}" data-quality="${selQ}">Sell on Exchange</button>
              </div>
              <button class="btn btn-amber" ${lotQty >= qty && !locked && !lotBlocked ? '' : 'disabled'} data-action="quick-b2b" data-item="${selItem}" data-quality="${selQ}" data-qty="${qty}">Contract</button>
              <button class="btn btn-xs ${lotBlocked ? 'btn-danger' : ''}" data-action="wh-toggle-block" data-item="${selItem}" data-quality="${selQ}" title="Block from production, retail, contracts, and sales">${lotBlocked ? '⛔ Unblock' : '🛡 Block'}</button>
              <button class="btn btn-xs ${locked ? 'btn-amber' : ''}" data-action="wh-toggle-lock" data-item="${selItem}" data-quality="${selQ}" title="Lock against accidental sale (still allows production)">${locked ? '🔒 Unlock' : '🔓 Lock'}</button>
              <button class="btn btn-xs ${lotShowcased ? 'btn-success' : ''}" data-action="wh-toggle-showcase" data-item="${selItem}" data-quality="${selQ}" title="Showcase on Company Profile">${lotShowcased ? '★ Featured' : '☆ Showcase'}</button>
              <button class="btn btn-xs" data-action="wh-goto-market" data-item="${selItem}" title="Open on Exchange">⇄ Market</button>
              <button class="btn btn-xs" data-action="enc-open-item" data-item="${selItem}" title="Open in Wiki">Wiki</button>
            </div>
          </div>
          <div style="font-size:12px;color:var(--text-2);">
            Fee (${(feeRate * 100).toFixed(2)}%): <span class="mono neg">-${fmtMoney(fee)}</span> ·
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
          <div class="panel-title">Warehouse</div>
          <div class="panel-sub">${s.inventory.length} Owned SKUs · Valuation: <strong class="mono pos">${fmtMoney(invVal)}</strong> · Transport: <strong class="mono">${Math.floor(getStockQty(s, 'transport', 0))}</strong></div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${draft.whShowBlockedOnly ? 'btn-danger' : ''}" data-action="wh-toggle-blocked-only">
            ${draft.whShowBlockedOnly ? 'Blocked Only (On)' : 'Blocked Only'}
          </button>
          <button class="btn btn-sm ${draft.whShowAll ? 'btn-primary' : ''}" data-action="wh-toggle-show-all">
            ${draft.whShowAll ? 'Show all (On)' : 'Show all'}
          </button>
        </div>
      </div>
      <div class="filter-row">
        ${MARKET_CATS.map((c) => `<button class="btn btn-xs ${draft.whCategory === c.id ? 'btn-primary' : ''}" data-action="wh-cat" data-cat="${c.id}">${c.label}</button>`).join('')}
      </div>
      <input type="text" class="search-input" placeholder="Search warehouse items..." value="${draft.whSearch.replace(/"/g, '&quot;')}" data-draft="whSearch" />
      ${inlineMarketHtml}
      <div style="margin-top:10px;">${sectionsHtml}</div>
    </section>
  `;
}

// ---------- Tab 3: Exchange / Market ----------

export function renderMarketTab(s: GameState, draft: UiDraft): string {
  const query = draft.marketSearch.trim().toLowerCase();
  const items = RESOURCE_LIST.filter((r) => {
    if (LEGACY_ITEM_IDS.has(r.id)) return false;
    if (draft.marketCategory !== 'all' && r.category !== draft.marketCategory) return false;
    if (query && !r.name.toLowerCase().includes(query)) return false;
    return true;
  });

  const selId = RESOURCES[s.selectedMarketItem] ? s.selectedMarketItem : RESOURCE_LIST[0].id;
  const selDef = RESOURCES[selId];
  const selEntry = s.market[selId];
  const selSupportsQ = itemSupportsQuality(selId);
  const selQ = sanitizeItemQuality(selId, s.selectedMarketQuality);
  const isLiveTradable = isTradeableOnExchange(selId);
  if (isLiveTradable && !hasLiveExchangeState(s)) {
    getLiveExchangeState(s);
    syncAllBooksToGameMarket(s, true);
  }
  const unifiedBook = getUnifiedOrderBook(s, selId, selQ, { readOnly: true });
  const unitPrice = getSpotPrice(s, selId, selQ);
  const feeRate = getMarketFeeRate(s);
  const ownedQ = getLotQty(s, selId, selQ);
  const qty = Math.max(1, draft.marketQty);
  // ECON-01: Buyers pay 0% Exchange fee; only sellers pay fee
  const sortedBids = [...unifiedBook.bids].sort(
    (a, b) =>
      b.price - a.price ||
      (a.createdTotalHours ?? 0) - (b.createdTotalHours ?? 0) ||
      (a.seq ?? 0) - (b.seq ?? 0)
  );
  const sortedAsks = [...unifiedBook.asks].sort(
    (a, b) =>
      a.price - b.price ||
      (a.createdTotalHours ?? 0) - (b.createdTotalHours ?? 0) ||
      (a.seq ?? 0) - (b.seq ?? 0)
  );
  const buyTotal = (() => {
    let rem = qty;
    let total = 0;
    for (const a of sortedAsks) {
      if (rem <= 0) break;
      const take = Math.min(rem, Math.max(0, Math.round(a.qty)));
      if (take > 0) {
        total += take * a.price;
        rem -= take;
      }
    }
    if (rem > 0) {
      const tailPrice = sortedAsks.length > 0 ? sortedAsks[sortedAsks.length - 1].price : unitPrice;
      total += rem * tailPrice;
    }
    return total;
  })();
  const sellTotal = unitPrice * qty * (1 - feeRate);
  const trNeed = getTransportCost(selId, qty, false);
  const trHave = Math.floor(getStockQty(s, 'transport', 0));
  const trExempt = isTransportExempt(selId);
  const trOk = s.devMode || trExempt || trHave >= trNeed;
  const pctChange = ((selEntry.price - selEntry.prevPrice) / Math.max(0.01, selEntry.prevPrice)) * 100;
  const lockedSel = isInventoryLocked(s, selId, selQ);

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
                <td class="mono" data-mkt-price="${r.id}">${fmtMoney(m.price)}</td>
                <td class="mono ${chg >= 0 ? 'pos' : 'neg'}" data-mkt-chg="${r.id}">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%</td>
                <td class="mono muted" data-mkt-owned="${r.id}">${Math.floor(getStockQty(s, r.id, 0))}</td>
              </tr>
            `;
          })
          .join('');

  const renderSellerCell = (name?: string, fallback?: string) => {
    const label = name ?? fallback ?? 'Trader';
    const partner = resolvePartnerByName(name);
    if (partner) {
      return `<button class="wiki-link" style="font-size:12px;" data-action="view-company" data-partner="${partner.id}" title="Open ${partner.name} profile &amp; buildings">${label}</button>`;
    }
    return `<span class="muted">${label}</span>`;
  };

  const hasReserveAsk = sortedAsks.some((a) => Boolean(a.isReserve));
  const waitingDemandList = unifiedBook.waitingDemand ?? [];
  const waitingDemandTotal = waitingDemandList.reduce((acc, d) => acc + Math.max(0, d.qty), 0);

  const bidsHtml =
    sortedBids.length > 0
      ? sortedBids
          .map(
            (b, idx) => {
              const rowQ = b.quality ?? selQ;
              return `<div class="market-order">
                ${selSupportsQ ? `<span class="q-badge q${rowQ}">Q${rowQ}${rowQ > 0 ? ` ${qualityStars(rowQ)}` : ''}</span>` : ''}
                <span class="mono">${b.qty}</span>
                ${renderSellerCell(b.seller, `Buyer #${idx + 1}`)}
                <span class="mono pos"><strong>${fmtMoney(b.price)}</strong></span>
              </div>`;
            }
          )
          .join('')
      : waitingDemandList.length > 0
        ? `<div class="tiny muted" style="padding:8px 10px;line-height:1.45;">
            <strong class="pos">${Math.round(waitingDemandTotal).toLocaleString()}u</strong> live waiting demand across ${waitingDemandList.length} buyer${waitingDemandList.length === 1 ? '' : 's'}.
            ${waitingDemandList
              .slice(0, 6)
              .map((d) => `<div style="display:flex;justify-content:space-between;margin-top:3px;"><span>${esc(d.ownerName)}</span><span class="mono">${Math.round(d.qty).toLocaleString()}u</span></div>`)
              .join('')}
          </div>`
        : `<div class="tiny muted" style="padding:10px;text-align:center;">No open bids.</div>`;

  const asksHtml =
    sortedAsks.length > 0
      ? sortedAsks
          .map(
            (a, idx) => {
              const rowQ = a.quality ?? selQ;
              return `<div class="market-order"${a.isReserve ? ' style="background:var(--soft-warn-bg);"' : ''}>
                ${selSupportsQ ? `<span class="q-badge q${rowQ}">Q${rowQ}${rowQ > 0 ? ` ${qualityStars(rowQ)}` : ''}</span>` : ''}
                <span class="mono">${a.qty}</span>
                ${
                  a.isReserve
                    ? `<span><span class="tag warn" style="font-size:9px;margin-right:4px;">Reserve</span><span class="tiny muted">Low Supply</span></span>`
                    : renderSellerCell(a.seller, `Seller #${idx + 1}`)
                }
                <span class="mono neg"><strong>${fmtMoney(a.price)}</strong></span>
              </div>`;
            }
          )
          .join('')
      : `<div class="tiny muted" style="padding:10px;text-align:center;">No open asks.</div>`;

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

  const tickerItems = ['oranges', 'apples', 'transport', 'power', 'water', 'seeds', 'reinforced_concrete', 'bricks', 'planks', 'steel', 'chips', 'petrol']
    .filter((id) => Boolean(RESOURCES[id] && s.market[id]))
    .map((id) => {
      const m = s.market[id];
      const up = m.price >= m.prevPrice;
      return `
        <button class="simco-ticker-chip" data-action="select-market-item" data-item="${id}" title="${RESOURCES[id].name}">
          <img src="${getItemArtworkUrl(id)}" alt="${RESOURCES[id].name}" loading="lazy" decoding="async" />
          <span data-mkt-price="${id}">${fmtMoney(m.price)}</span>
          <span class="${up ? 'pos' : 'neg'}">${up ? '↑' : '↓'}</span>
        </button>
      `;
    })
    .join('');

  const groupedGridHtml = (() => {
    if (items.length === 0) {
      return `<div class="muted" style="text-align:center;padding:18px;">No commodities match "${draft.marketSearch}".</div>`;
    }
    const groups = new Map<string, typeof items>();
    for (const r of items) {
      const label = MARKET_CATS.find((c) => c.id === r.category)?.label ?? r.category;
      const list = groups.get(label) ?? [];
      list.push(r);
      groups.set(label, list);
    }
    return [...groups.entries()]
      .map(
        ([catLabel, list]) => `
        <div class="simco-mkt-cat-title">${catLabel}</div>
        <div class="simco-mkt-grid">
          ${list
            .map((r) => {
              const m = s.market[r.id];
              const up = m.price >= m.prevPrice;
              return `
                <button class="simco-mkt-tile ${r.id === selId ? 'selected' : ''}" data-action="select-market-item" data-item="${r.id}" title="${r.name}">
                  <img src="${getItemArtworkUrl(r.id)}" alt="${r.name}" loading="lazy" decoding="async" />
                  <div class="simco-mkt-tile-price"><span data-mkt-price="${r.id}">${fmtMoney(m.price)}</span> <span class="${up ? 'pos' : 'neg'}">${up ? '↑' : '↓'}</span></div>
                </button>
              `;
            })
            .join('')}
        </div>`
      )
      .join('');
  })();

  return `
    <div class="simco-ticker-bar" aria-label="Exchange Price Ticker">${tickerItems}</div>
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Live Exchange / Market</div>
            <div class="panel-sub">${items.length} of ${RESOURCE_LIST.length} commodities</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-xs ${draft.marketViewMode === 'grid' ? 'btn-primary' : ''}" data-action="market-view" data-mode="grid">Tiles</button>
            <button class="btn btn-xs ${draft.marketViewMode === 'table' ? 'btn-primary' : ''}" data-action="market-view" data-mode="table">Table</button>
          </div>
        </div>
        <div class="filter-row">
          ${MARKET_CATS.map((c) => `<button class="btn btn-xs ${draft.marketCategory === c.id ? 'btn-primary' : ''}" data-action="market-cat" data-cat="${c.id}">${c.label}</button>`).join('')}
        </div>
        <input type="text" class="search-input" placeholder="Search commodities..." value="${draft.marketSearch.replace(/"/g, '&quot;')}" data-draft="marketSearch" />
        <div class="table-wrap scroll-list market-scroll" data-scroll-id="market-list" style="max-height:470px;">
          ${
            draft.marketViewMode === 'grid'
              ? groupedGridHtml
              : `<table>
                  <thead><tr><th>Commodity</th><th>Q0 Spot</th><th>1h Chg</th><th>Owned</th></tr></thead>
                  <tbody>${listRows}</tbody>
                </table>`
          }
        </div>
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div class="item-cell">
            <span class="item-ico item-ico-lg">${resourceIconSvg(selId, 40)}</span>
            <div>
              <div class="panel-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <button class="wiki-link" data-action="enc-open-item" data-item="${selId}">${selDef.name}</button>
                ${selSupportsQ ? `<span class="q-badge q${selQ}" style="font-size:11px;vertical-align:middle;">${selQ === 0 ? 'All Q0+' : `Min Q${selQ}+ ${qualityStars(selQ)}`}</span>` : ''}
              </div>
              <div class="panel-sub">Vol: <span class="mono">${selEntry.volume24h.toLocaleString()}</span> · Transport: <span class="mono">${selDef.transportPerUnit}/u</span> · Fee: <span class="mono">${(feeRate * 100).toFixed(2)}%</span></div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button class="btn btn-xs" data-action="enc-open-item" data-item="${selId}">Wiki</button>
            <div style="text-align:right;">
              <div class="mono" style="font-size:17px;font-weight:700;">${fmtMoney(unitPrice)}${selSupportsQ ? ` <span class="q-badge q${selQ}" style="font-size:10px;vertical-align:middle;">${selQ === 0 ? 'Q0 Spot' : `Min Q${selQ}+`}</span>` : ''}</div>
              <div class="mono ${pctChange >= 0 ? 'pos' : 'neg'}" style="font-size:11px;">${pctChange >= 0 ? '+' : ''}${pctChange.toFixed(2)}%</div>
            </div>
          </div>
        </div>

        ${retailPreview}

        <div class="sub-card" style="margin-bottom:8px;flex-direction:row;justify-content:space-between;align-items:center;">
          <span class="panel-sub">Price History (${selEntry.history.length}h Q0 Base)</span>
          ${sparklineSvg(selEntry.history, pctChange >= 0)}
        </div>

        ${hasReserveAsk ? `<div class="sub-card" style="margin-bottom:8px;padding:7px 10px;background:var(--soft-warn-bg);border-color:var(--simco-amber);"><div class="tiny"><strong>Low Supply · Central Reserve Active</strong> — Temporary reserve liquidity is covering part of the shortfall at a scarcity premium. Real producers listed below the reserve price always match first, or use 0%-fee B2B contracts.</div></div>` : ''}

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div class="sub-card" style="padding:0;overflow:hidden;">
            <div style="padding:6px 8px;font-size:11px;font-weight:700;background:var(--table-head-bg);color:var(--simco-green);border-bottom:1px solid var(--border);">${sortedBids.length > 0 ? `ORDER BOOK BIDS (${sortedBids.length})` : `WAITING DEMAND (${Math.round(waitingDemandTotal).toLocaleString()}u)`}</div>
            <div class="scroll-list" data-scroll-id="mkt-bids" style="max-height:240px;">${bidsHtml}</div>
          </div>
          <div class="sub-card" style="padding:0;overflow:hidden;">
            <div style="padding:6px 8px;font-size:11px;font-weight:700;background:var(--table-head-bg);color:var(--danger-bg);border-bottom:1px solid var(--border);">ORDER BOOK ASKS (${sortedAsks.length})</div>
            <div class="scroll-list" data-scroll-id="mkt-asks" style="max-height:240px;">${asksHtml}</div>
          </div>
        </div>

        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              ${
                selSupportsQ
                  ? `<label>Minimum Quality (All Q0+ or Min Q+)</label>
                     <select data-action="select-market-quality">
                       ${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${selQ === q ? 'selected' : ''}>${q === 0 ? 'All Qualities (Q0+)' : `Min Q${q}+ ${qualityStars(q)}`} (${fmtMoney(getSpotPrice(s, selId, q))}) · Owned Q${q}: ${getLotQty(s, selId, q)}</option>`).join('')}
                     </select>`
                  : `<label>Quality Tier</label>
                     <div class="tiny muted" style="padding:7px 0;">Standard (No quality tiers) · Owned ${getLotQty(s, selId, 0)}</div>`
              }
            </div>
            <div class="field" style="max-width:110px;">
              <label>Trade Qty</label>
              <input type="number" min="1" max="5000" value="${qty}" data-draft="marketQty" />
            </div>
          </div>
          <div class="panel-sub" style="margin-bottom:6px;">
            Buyer Fee: <strong class="mono pos">0%</strong> · Seller Fee: <strong class="mono">${(feeRate * 100).toFixed(2)}%</strong> ·
            Sell Transport: ${
              trExempt
                ? `<strong class="mono pos">Exempt (0 tr)</strong>`
                : `<strong class="mono ${trOk ? 'pos' : 'neg'}">${trNeed.toLocaleString()} tr</strong> (have ${trHave.toLocaleString()})`
            } ·
            Break-Even: <strong class="mono">${fmtMoney(getExchangeBreakEvenPrice(s, selId, unitPrice))}</strong> Exch / <strong class="mono">${fmtMoney(getContractBreakEvenPrice(s, selId, unitPrice))}</strong> Ctr
          </div>
          ${!trOk ? `<div class="mod-chip neg" style="margin-bottom:6px;">Need ${trNeed.toLocaleString()} Transport units in Warehouse to sell (Power, Water, Transport &amp; Construction units are exempt)</div>` : ''}
          ${NON_EXCHANGEABLE_ITEMS.has(selId) ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap;"><span class="mod-chip neg">Aerospace end product — sell via Sales Office or Contracts only</span><button class="btn btn-xs btn-primary" data-action="jump-sales-office">Go to Sales Office</button></div>` : ''}
          ${lockedSel ? `<div class="mod-chip neg" style="margin-bottom:6px;">🔒 Lot${selSupportsQ ? ` Q${selQ}` : ''} is locked in Warehouse</div>` : ''}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-primary" ${hasEnoughCash(s, buyTotal) && !NON_EXCHANGEABLE_ITEMS.has(selId) ? '' : 'disabled'} data-action="market-buy">Buy · ${fmtMoney(buyTotal)}</button>
            <button class="btn btn-amber" ${ownedQ >= qty && trOk && !NON_EXCHANGEABLE_ITEMS.has(selId) && !lockedSel ? '' : 'disabled'} data-action="market-sell">Sell · ${fmtMoney(sellTotal)}</button>
          </div>
          <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span class="panel-sub">Limit Buy Orders unlock Lv.${BUY_ORDER_UNLOCK_LEVEL} (${s.devMode ? 'DEV ∞' : '◆ 1 Boost'})</span>
            <button class="btn btn-xs" ${s.playerLevel >= BUY_ORDER_UNLOCK_LEVEL && hasEnoughBoosts(s, 1) && !NON_EXCHANGEABLE_ITEMS.has(selId) ? '' : 'disabled'} data-action="place-buy-order" data-item="${selId}" data-quality="${selQ}">Post Buy Order</button>
          </div>
        </div>

        ${s.exchangeOrders.filter((o) => o.status === 'OPEN').length > 0 ? `
          <div class="sub-card" style="margin-top:8px;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-2);">Your Open Orders</div>
            ${s.exchangeOrders.filter((o) => o.status === 'OPEN').map((o) => `
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                <span class="mono">${o.type} ${o.quantity}× ${RESOURCES[o.itemId]?.name ?? o.itemId}${itemSupportsQuality(o.itemId) ? ` Q${o.quality}` : ''} @ ${fmtMoney(o.unitPrice)}</span>
                <button class="btn btn-xs btn-danger" data-action="cancel-exch-order" data-id="${o.id}">Cancel</button>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="sub-card" style="margin-top:8px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-2);">Smart Price Alerts (${(s.priceAlerts ?? []).length})</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;align-items:center;">
            <select data-draft="priceAlertCond" style="height:28px;font-size:12px;">
              <option value="below" ${draft.priceAlertCond === 'below' ? 'selected' : ''}>Below</option>
              <option value="above" ${draft.priceAlertCond === 'above' ? 'selected' : ''}>Above</option>
            </select>
            <input type="number" step="0.05" min="0.01" value="${draft.priceAlertPrice > 0 ? draft.priceAlertPrice : getSpotPrice(s, s.selectedMarketItem, 0).toFixed(2)}" data-draft="priceAlertPrice" style="width:76px;height:28px;font-size:12px;" />
            <button class="btn btn-xs btn-primary" data-action="add-price-alert" data-item="${s.selectedMarketItem}">Alert ${RESOURCES[s.selectedMarketItem]?.name ?? s.selectedMarketItem}</button>
          </div>
          ${(s.priceAlerts ?? []).map((a) => `
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-top:4px;border-top:1px solid var(--border);padding-top:4px;">
              <span>${RESOURCES[a.itemId]?.name ?? a.itemId} ${a.condition} <b class="mono">${fmtMoney(a.targetPrice)}</b></span>
              <span style="display:flex;gap:4px;">
                <button class="btn btn-xs ${a.enabled ? 'btn-success' : ''}" data-action="toggle-price-alert" data-id="${a.id}">${a.enabled ? 'ON' : 'OFF'}</button>
                <button class="btn btn-xs btn-danger" data-action="delete-price-alert" data-id="${a.id}">✕</button>
              </span>
            </div>
          `).join('')}
        </div>
      </aside>
    </div>
  `;
}

// ---------- Tab 4: Headquarters (HQ) ----------

function renderHqTab(s: GameState, draft: UiDraft): string {
  const subTabs: Array<{ id: HqSubTab; label: string }> = [
    { id: 'overview', label: 'Overview & CV Chart' },
    { id: 'accounting', label: 'Accounting' },
    { id: 'transactions', label: `Transactions (${(s.transactions ?? []).length})` },
    { id: 'statements', label: 'Statements' },
    { id: 'bonds', label: `Bonds (${getCreditRating(s).rating})` },
    { id: 'rd', label: 'R&D & Patents' },
    { id: 'economy', label: 'Economy & Modifiers' },
    { id: 'achievements', label: 'Achievements' },
  ];

  const tabsBar = `<div class="sub-tabs">${subTabs.map((t) => `<button class="sub-tab ${s.selectedHqSubTab === t.id ? 'active' : ''}" data-action="hq-sub" data-sub="${t.id}">${t.label}</button>`).join('')}</div>`;

  let body = '';
  if (s.selectedHqSubTab === 'overview') {
    const totalLvls = getTotalBuildingLevels(s);
    const baseAo = getBaseAoPct(s);
    const mgmtSkill = getEffectiveManagementSkill(s);
    const effAo = getEffectiveAoPct(s);
    const xpNeed = xpForNextLevel(s.playerLevel);
    const aoTier = getAccountingOverheadBreakdown(s);
    body = `
      ${renderEconomyBannerHtml(s)}
      ${renderCvAreaChartHtml(s)}
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Company Value</div><div class="kpi-value pos">${fmtMoney(getCompanyValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Cash Balance</div><div class="kpi-value pos">${fmtMoney(s.cash)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Building Assets</div><div class="kpi-value">${fmtMoney(getBuildingValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Warehouse Value</div><div class="kpi-value">${fmtMoney(getInventoryValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Patents CV</div><div class="kpi-value">${fmtMoney(getPatentCompanyValue(s))}</div></div>
        <div class="kpi-card"><div class="kpi-label">Player Level</div><div class="kpi-value">Lv.${s.playerLevel} <span style="font-size:12px;color:var(--text-2)">(${s.playerXp.toLocaleString()}/${xpNeed.toLocaleString()})</span></div></div>
      </div>

      <div class="split-2">
        <div class="sub-card">
          <div style="font-weight:700;font-size:14px;">Admin &amp; Accounting Overhead</div>
          <div class="panel-sub">Wage AO: <span class="mono">((totalLevels − 1) / 170) × 100</span></div>
          <div style="display:flex;flex-direction:column;gap:5px;font-size:13px;">
            <div>Total Levels: <strong class="mono">${totalLvls}</strong> · Base AO: <strong class="mono">${baseAo.toFixed(2)}%</strong></div>
            <div>Effective Mgmt (COO+25% others): <strong class="mono pos">${mgmtSkill.toFixed(1)}</strong> · Applied AO: <strong class="mono ${effAo > 20 ? 'neg' : 'pos'}">${effAo.toFixed(2)}%</strong></div>
            <div>Daily Acct Overhead: <strong class="mono warn">${fmtMoney(aoTier.dailyFee)}/day</strong> (CFO: ${fmtMoney(aoTier.cfoLift)} · Bank: ${fmtMoney(aoTier.bankLift ?? 0)})</div>
            <div>Queue Limit: <strong class="mono">${getMaxQueueHours(s.playerLevel)}h</strong> · Avg Salary: <strong class="mono">$${AVERAGE_SALARY}/hr</strong></div>
            <div>Level-Up Speed Bonuses: <strong class="mono pos">+${s.prodSpeedLevels ?? 0}% Prod</strong> · <strong class="mono pos">+${s.salesSpeedLevels ?? 0}% Sales</strong> ${(s.pendingSpeedChoices ?? 0) > 0 ? `<span class="mod-chip pos">${s.pendingSpeedChoices} to pick</span>` : ''}</div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;align-items:center;">
            ${(s.pendingSpeedChoices ?? 0) > 0 ? `
              <button class="btn btn-xs btn-success" data-action="choose-speed-bonus" data-choice="production">+1% Production Speed</button>
              <button class="btn btn-xs btn-primary" data-action="choose-speed-bonus" data-choice="sales">+1% Sales Speed</button>
            ` : ''}
            ${((s.prodSpeedLevels ?? 0) + (s.salesSpeedLevels ?? 0)) > 0 ? `
              <label class="tiny muted" style="display:inline-flex;align-items:center;gap:4px;">Prod %
                <input id="realign-prod-input" type="number" min="0" max="${(s.prodSpeedLevels ?? 0) + (s.salesSpeedLevels ?? 0)}" value="${s.prodSpeedLevels ?? 0}" style="width:48px;height:24px;padding:2px 4px;font-size:11px;" />
              </label>
              <button class="btn btn-xs" ${hasEnoughBoosts(s, LEVEL_UP_SPEED_REALIGN_SB) ? '' : 'disabled'} data-action="realign-speed-bonus">Realign (◆ ${LEVEL_UP_SPEED_REALIGN_SB} SB)</button>
            ` : ''}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">
            ${FEATURE_UNLOCK_MILESTONES.map((m) => `<span class="mod-chip ${s.playerLevel >= m.level ? 'pos' : 'neg'}">Lv.${m.level} ${m.label}</span>`).join('')}
          </div>
        </div>

        <div class="sub-card">
          <div style="font-weight:700;font-size:14px;">Company Settings</div>
          <div class="form-row">
            <div class="field">
              <label>Company Name</label>
              <input type="text" value="${esc(draft.companyNameDraft || s.companyName)}" data-draft="companyNameDraft" />
            </div>
            <button class="btn btn-primary btn-sm" data-action="save-company-name">Save Name</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" data-action="toggle-theme">Theme: ${s.theme === 'dark' ? 'Dark' : 'Light'}</button>
            <button class="btn btn-sm" data-action="switch-realm" data-realm="${s.realm === 0 ? 1 : 0}">Switch to Realm ${s.realm === 0 ? 1 : 0}</button>
            <button class="btn btn-sm ${s.devMode ? 'btn-success' : ''}" data-action="toggle-dev-mode">Dev Mode (∞ Cash &amp; Boosts): ${s.devMode ? 'ON' : 'OFF'}</button>
          </div>
        </div>
      </div>
    `;
  } else if (s.selectedHqSubTab === 'accounting') {
    const a = s.accounting;
    const y = s.accountingYesterday;
    const revToday = a.retailRevenue + a.exchangeRevenue + a.contractRevenue;
    const expToday = a.cogs + a.wagesExpense + a.constructionLoss + a.marketFees + a.transportCosts + a.executiveSalaries + (a.trainingExpense ?? 0) + a.recruitingFees + a.upkeepAndBondInterest + a.rdExpense;
    const revYest = y.retailRevenue + y.exchangeRevenue + y.contractRevenue;
    const expYest = y.cogs + y.wagesExpense + y.constructionLoss + y.marketFees + y.transportCosts + y.executiveSalaries + (y.trainingExpense ?? 0) + y.recruitingFees + y.upkeepAndBondInterest + y.rdExpense;
    const aoInfo = getAccountingOverheadBreakdown(s);
    const rows: Array<[string, number, number, boolean]> = [
      ['Retail Revenue', a.retailRevenue, y.retailRevenue, true],
      ['Exchange Revenue', a.exchangeRevenue, y.exchangeRevenue, true],
      ['Contract / Interest Revenue', a.contractRevenue, y.contractRevenue, true],
      ['Cost of Goods Sold (COGS)', -a.cogs, -y.cogs, false],
      ['Worker Wages (upfront / retail)', -a.wagesExpense, -y.wagesExpense, false],
      ['Construction Costs (L3+ loss / robots)', -a.constructionLoss, -y.constructionLoss, false],
      ['Exchange Market Fees', -a.marketFees, -y.marketFees, false],
      ['Transport Costs', -a.transportCosts, -y.transportCosts, false],
      ['Executive Salaries', -a.executiveSalaries, -y.executiveSalaries, false],
      ['Executive Training Seminars', -(a.trainingExpense ?? 0), -(y.trainingExpense ?? 0), false],
      ['Recruiting & Signing Fees', -a.recruitingFees, -y.recruitingFees, false],
      ['Upkeep, AO & Bond Interest', -a.upkeepAndBondInterest, -y.upkeepAndBondInterest, false],
      ['R&D Expense', -a.rdExpense, -y.rdExpense, false],
    ];
    const diffMode = draft.accountingDiffMode ?? 'today_vs_yesterday';
    const diffData = getAccountingDiff(s, diffMode);
    const evaScore = computeEvaScore(s);
    const sbUsedToday = s.simBoostCashToday ?? 0;
    const sbRemToday = Math.max(0, SIMBOOST_CASH_EXCHANGE_DAILY_CAP - sbUsedToday);
    const snaps = s.timelineSnapshots ?? [];
    const scrubIdx = draft.timelineScrubIdx >= 0 && draft.timelineScrubIdx < snaps.length ? draft.timelineScrubIdx : Math.max(0, snaps.length - 1);
    const activeSnap = snaps[scrubIdx];
    body = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:stretch;">
        <div class="sub-card" style="flex:1;min-width:190px;">
          <div style="font-size:11px;font-weight:700;color:var(--text-2);">EVA SCORE (ECONOMIC VALUE ADDED)</div>
          <div class="mono" style="font-size:20px;font-weight:700;color:${evaScore >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)'};">${fmtMoney(evaScore)}</div>
          <div class="panel-sub">Net profit minus cost of capital</div>
        </div>
        <div class="sub-card" style="flex:1;min-width:240px;">
          <div style="font-size:11px;font-weight:700;color:var(--text-2);">SIM BOOST → CASH EXCHANGE</div>
          <div class="panel-sub">Remaining today: <strong class="mono">${fmtMoney(sbRemToday)}</strong> / ${fmtMoney(SIMBOOST_CASH_EXCHANGE_DAILY_CAP)} cap</div>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button class="btn btn-xs btn-primary" ${sbRemToday >= 500 && hasEnoughBoosts(s, 1) ? '' : 'disabled'} data-action="exchange-sb-cash" data-boosts="1">1 SB → $500</button>
            <button class="btn btn-xs btn-primary" ${sbRemToday >= 2500 && hasEnoughBoosts(s, 5) ? '' : 'disabled'} data-action="exchange-sb-cash" data-boosts="5">5 SB → $2,500</button>
          </div>
        </div>
      </div>
      <div class="table-wrap" style="margin-bottom:10px;">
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
      <div class="sub-card" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
          <strong>Accounting Diff Comparison</strong>
          <div style="display:flex;gap:4px;">
            <button class="btn btn-xs ${diffMode === 'today_vs_yesterday' ? 'btn-primary' : ''}" data-action="acct-diff-mode" data-mode="today_vs_yesterday">vs Yesterday</button>
            <button class="btn btn-xs ${diffMode === 'today_vs_7d' ? 'btn-primary' : ''}" data-action="acct-diff-mode" data-mode="today_vs_7d">vs 7d Avg</button>
            <button class="btn btn-xs ${diffMode === 'by_stream' ? 'btn-primary' : ''}" data-action="acct-diff-mode" data-mode="by_stream">By Stream</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Metric</th><th>Current</th><th>Reference</th><th>Delta</th></tr></thead>
            <tbody>
              ${diffData.rows.map((r) => `<tr><td>${r.label}</td><td class="mono">${fmtMoney(r.current)}</td><td class="mono muted">${fmtMoney(r.reference)}</td><td class="mono ${r.delta >= 0 ? 'pos' : 'neg'}">${r.delta >= 0 ? '+' : ''}${fmtMoney(r.delta)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
      ${snaps.length > 0 && activeSnap ? `
        <div class="sub-card" style="margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong>Historical Timeline Replay (${snaps.length} snapshots)</strong>
            <span class="q-badge">Day ${activeSnap.day} · ${String(activeSnap.hour ?? 0).padStart(2, '0')}:00</span>
          </div>
          <input type="range" min="0" max="${Math.max(0, snaps.length - 1)}" value="${scrubIdx}" data-timeline-scrub="1" style="width:100%;margin:8px 0;" />
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;font-size:12px;">
            <div><span class="muted">CV</span><div class="mono"><b>${fmtMoney(activeSnap.companyValue ?? activeSnap.cv ?? 0)}</b></div></div>
            <div><span class="muted">Cash</span><div class="mono"><b>${fmtMoney(activeSnap.cash)}</b></div></div>
            <div><span class="muted">Level</span><div class="mono"><b>Lv.${activeSnap.level}</b></div></div>
            <div><span class="muted">Profit</span><div class="mono"><b>${fmtMoney(activeSnap.dailyProfit ?? 0)}</b></div></div>
          </div>
        </div>
      ` : ''}
      <div class="sub-card">
        <div style="font-weight:700;font-size:13px;">Progressive Accounting Overhead Brackets (00:00 UTC)</div>
        <div class="panel-sub">Taxable Base: <strong class="mono">${fmtMoney(aoInfo.base)}</strong> · CFO Lift: <strong class="mono pos">${fmtMoney(aoInfo.cfoLift)}</strong> · Bank Lift: <strong class="mono pos">${fmtMoney(aoInfo.bankLift ?? 0)}</strong> · Est. Fee: <strong class="mono warn">${fmtMoney(aoInfo.dailyFee)}/day</strong></div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
          ${ACCOUNTING_OVERHEAD_TIERS.map((t) => `<span class="q-badge">${t.min / 1e6}M–${t.max ? `${t.max / 1e6}M` : '∞'}: ${(t.rate * 100).toFixed(1)}%</span>`).join('')}
        </div>
      </div>
    `;
  } else if (s.selectedHqSubTab === 'transactions') {
    body = renderHqTransactionsSubTab(s, draft);
  } else if (s.selectedHqSubTab === 'statements') {
    body = renderHqStatementsSubTab(s);
  } else if (s.selectedHqSubTab === 'achievements') {
    body = renderHqAchievementsSubTab(s, draft);
  } else if (s.selectedHqSubTab === 'bonds') {
    const cr = getCreditRating(s);
    const bv = getBuildingValue(s);
    const maxIssue = Math.max(0, Math.floor((bv * 0.80) / 1000) * 1000);
    const debt = getBondsSoldTotal(s);
    const assets = getBondsPurchasedTotal(s);
    const unlocked = s.playerLevel >= BONDS_UNLOCK_LEVEL;
    const custAmt = Math.max(1000, draft.bondCustomPrincipal || 5000);
    const custRate = draft.bondCustomRatePct || cr.fairRatePct;
    const custMat = draft.bondCustomMaturityDays || 14;
    const dailyCouponEst = round2(custAmt * (custRate / 100));
    body = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Credit Rating</div><div class="kpi-value">${cr.rating}</div><div class="panel-sub">Fair rate ${cr.fairRatePct}%/day · Rec. ${(cr.recoveryPct * 100).toFixed(0)}%</div></div>
        <div class="kpi-card"><div class="kpi-label">Bonds Issued (Debt)</div><div class="kpi-value neg">${fmtMoney(debt)}</div><div class="panel-sub">Limit ${fmtMoney(maxIssue)} (65% BV)</div></div>
        <div class="kpi-card"><div class="kpi-label">Bonds Owned (Asset)</div><div class="kpi-value pos">${fmtMoney(assets)}</div><div class="panel-sub">Paid daily at 00:00 UTC</div></div>
        <div class="kpi-card"><div class="kpi-label">Missed Interest Days</div><div class="kpi-value ${s.missedInterestDays > 0 ? 'neg' : 'pos'}">${s.missedInterestDays} / 3</div></div>
      </div>
      ${!unlocked ? `<div class="sub-card warn-card">Corporate Bonds unlock at Company Level ${BONDS_UNLOCK_LEVEL}. Current: Lv.${s.playerLevel}.</div>` : `
        <div class="split-2">
          <div class="sub-card">
            <strong>Issue Custom Corporate Bond</strong>
            <div class="wiki-calc-controls" style="margin-top:6px;">
              <label>Principal ($5k steps)<input type="number" min="${BOND_INCREMENT_USD}" step="${BOND_INCREMENT_USD}" value="${custAmt}" data-draft="bondCustomPrincipal" /></label>
              <label>Daily Rate (${BOND_MIN_RATE_PCT}–${BOND_MAX_RATE_PCT}%)<input type="number" min="${BOND_MIN_RATE_PCT}" max="${BOND_MAX_RATE_PCT}" step="0.05" value="${custRate}" data-draft="bondCustomRatePct" /></label>
              <label>Maturity (Fixed)
                <input type="text" value="14 days" disabled style="opacity:0.75;" />
              </label>
            </div>
            <div class="panel-sub">Est. daily coupon: <strong class="mono neg">${fmtMoney(dailyCouponEst)}/day</strong> · 14-day total: <strong class="mono">${fmtMoney(dailyCouponEst * 14)}</strong></div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
              <button class="btn btn-primary btn-sm" data-action="issue-bond-custom">Issue Custom Bond</button>
              <button class="btn btn-xs" data-action="issue-bond" data-amt="5000">Quick $5k</button>
              <button class="btn btn-xs" data-action="issue-bond" data-amt="25000">Quick $25k</button>
            </div>
            ${s.issuedBonds.map((b) => `
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;border-top:1px solid var(--border);padding-top:4px;margin-top:4px;">
                <span class="mono">${b.id}: ${fmtMoney(b.principal)} @ ${b.dailyRatePct}%/d (Call D${b.maturityCallDay})</span>
                <button class="btn btn-xs" ${s.day >= b.maturityCallDay && hasEnoughCash(s, b.principal) ? '' : 'disabled'} data-action="call-bond" data-id="${b.id}">Call</button>
              </div>
            `).join('')}
          </div>
          <div class="sub-card">
            <strong>Bond Market Listings (${(s.bondMarketListings ?? []).length})</strong>
            <div class="panel-sub">Single-issuer cap: ${s.playerLevel >= 21 ? '5%' : s.playerLevel >= 16 ? '3%' : '1%'} of Net Worth · Rotates 00:00 UTC</div>
            <div style="max-height:170px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;">
              ${(s.bondMarketListings ?? []).map((b) => {
                const issuerPartner = resolvePartnerByName(b.issuerName);
                return `
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:3px 0;border-bottom:1px solid var(--border);">
                  <span>${issuerPartner ? `<button class="wiki-link" style="font-size:11px;" data-action="view-company" data-partner="${issuerPartner.id}">${b.issuerName}</button>` : `<b>${b.issuerName}</b>`} <span class="q-badge">${b.rating}</span> · <span class="mono">${b.dailyRatePct}%/d · ${b.maturityDays}d</span></span>
                  <button class="btn btn-xs btn-success" data-action="buy-bond-listing" data-id="${b.id}">Buy ${fmtMoney(b.principal)}</button>
                </div>`;
              }).join('')}
            </div>
            ${s.purchasedBonds.length > 0 ? `<div style="margin-top:6px;font-size:11px;font-weight:700;">Held Bonds (Assets)</div>` : ''}
            ${s.purchasedBonds.map((b) => {
              const daysHeld = Math.max(0, s.day - b.purchasedDay);
              const earned = round2(b.principal * (b.dailyRatePct / 100) * daysHeld);
              return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--simco-green);padding:2px 0;">
                <span class="mono">${b.id}: ${b.issuerName} ${fmtMoney(b.principal)} (${b.dailyRatePct}%/d · +${fmtMoney(earned)} est.)</span>
                ${s.settings?.gameplay?.allowBondSecondaryResale || s.devMode ? `<button class="btn btn-xs" data-action="sell-held-bond" data-id="${b.id}">Sell</button>` : `<span class="tiny muted">Hold to maturity</span>`}
              </div>`;
            }).join('')}
          </div>
        </div>
      `}
      <div class="sub-card" style="margin-top:8px;">
        <div style="font-size:12px;font-weight:700;">Credit Rating Scale (AAA–D)</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
          ${CREDIT_RATINGS.map((r) => `<span class="q-badge" style="${r.rating === cr.rating ? 'border-color:var(--primary-blue);color:var(--primary-blue);' : ''}">${r.rating} ${r.fairRatePct}%</span>`).join('')}
        </div>
      </div>
    `;
  } else if (s.selectedHqSubTab === 'rd') {
    body = renderRdContent(s, draft);
  } else {
    const phaseMeta = ECONOMY_PHASE_META[s.economyPhase];
    body = `
      ${renderEconomyBannerHtml(s)}
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Current Economy</div><div class="kpi-value" style="color:${phaseMeta.color}">${phaseMeta.label}</div><div class="panel-sub">${phaseMeta.summary}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Realm</div><div class="kpi-value">Realm ${s.realm}</div><div class="panel-sub">${s.realm === 0 ? 'Magnates' : 'Entrepreneurs'}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Season</div><div class="kpi-value">${s.activeSeason.toUpperCase()}</div><div class="panel-sub">Seasonal market bonuses</div></div>
        <div class="kpi-card"><div class="kpi-label">Wage Reference</div><div class="kpi-value mono">$${SALARY_MID}/hr</div><div class="panel-sub">Baseline midpoint (SALARY_MID)</div></div>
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

  if (isMobileMode(s)) {
    let mobBody = body;
    if (s.selectedHqSubTab === 'statements') {
      mobBody = renderMobileHqStatementsHtml(s);
    } else if (s.selectedHqSubTab === 'transactions') {
      mobBody = renderMobileHqTransactionsHtml(s, draft);
    } else if (s.selectedHqSubTab === 'bonds') {
      mobBody = renderMobileHqBondsHtml(s, draft);
    }
    const isFullMobView =
      s.selectedHqSubTab === 'statements' ||
      s.selectedHqSubTab === 'transactions' ||
      s.selectedHqSubTab === 'bonds' ||
      s.selectedHqSubTab === 'achievements';
    return `
      <div class="mob-page-shell">
        <div class="mob-page-body">
          <div class="mob-sheet-scroll mob-hq-scroll ${s.selectedHqSubTab === 'achievements' ? 'mob-ach-scroll' : ''}" data-scroll-id="mob-hq-${s.selectedHqSubTab}">
            ${isFullMobView ? mobBody : `<div class="mob-hq-card">${mobBody}</div>`}
          </div>
        </div>
        ${renderMobileHqSubNavHtml(s.selectedHqSubTab)}
      </div>
    `;
  }

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Headquarters — ${esc(s.companyName)}</div>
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
    if (r.category === 'research' || !itemSupportsQuality(r.id)) return false;
    if (draft.rdCategory !== 'all' && r.category !== draft.rdCategory) return false;
    if (query && !r.name.toLowerCase().includes(query)) return false;
    return true;
  });

  const cards = filtered
    .map((r) => {
      const curQ = s.qualityUnlocks[r.id] ?? 0;
      const isMax = curQ >= 12;
      const nextQ = curQ + 1;
      const reqResId = getRequiredResearchItem(r.id);
      const reqResDef = RESOURCES[reqResId];
      const reqOwned = Math.floor(getStockQty(s, reqResId, 0));
      const patCount = s.patents[r.id] ?? 0;
      let cumNeed = 0;
      for (let l = 1; l <= Math.min(12, nextQ); l++) cumNeed += PATENTS_PER_QUALITY[l] ?? 10000;
      const req = researchCostForQuality(nextQ);
      const cashCost = Math.round(req.cash * costMult);
      const rpCost = Math.max(1, Math.round(req.researchPts * costMult));
      const missingRp = Math.max(0, rpCost - reqOwned);
      const totalCashIfDirect = cashCost + Math.round(missingRp * getSpotPrice(s, reqResId, 0) * 1.05);
      const canStart = !s.activeResearch && !isMax && hasEnoughCash(s, totalCashIfDirect);
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div class="item-cell"><span class="item-ico">${resourceIconSvg(r.id)}</span><span>${r.name}</span></div>
            <span class="q-badge q${curQ}">${qualityStars(curQ)} Q${curQ}</span>
          </div>
          <div class="panel-sub">Spot Q${curQ}: <strong class="mono">${fmtMoney(getSpotPrice(s, r.id, curQ))}</strong> · Patents: <strong class="mono pos">${patCount.toLocaleString()}${isMax ? '' : `/${cumNeed.toLocaleString()}`}</strong></div>
          <div style="font-size:11px;color:var(--text-2);">Req: <strong>${reqResDef?.name ?? reqResId}</strong> (<span class="mono">${reqOwned}</span> owned)</div>
          ${
            isMax
              ? `<button class="btn btn-xs" disabled>Max Q12</button>`
              : `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px;">
                   <button class="btn btn-xs btn-success" ${reqOwned >= 1 ? '' : 'disabled'} data-action="roll-patents" data-item="${r.id}" data-units="1">Roll 1 RP</button>
                   <button class="btn btn-xs btn-success" ${reqOwned >= 16 ? '' : 'disabled'} data-action="roll-patents" data-item="${r.id}" data-units="16">Roll 16 RP</button>
                   ${s.settings?.gameplay?.allowLegacyQualityResearch || s.devMode ? `<button class="btn btn-xs btn-primary" ${canStart ? '' : 'disabled'} data-action="start-research" data-item="${r.id}">Timed Q${nextQ} (${fmtMoney(totalCashIfDirect)})</button>` : ''}
                 </div>`
          }
        </div>
      `;
    })
    .join('');

  const patProb = (getPatentProbability(s) * 100).toFixed(2);
  const patCv = getPatentCompanyValue(s);
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
      <div class="panel-sub">Patent Prob: <strong class="mono pos">${patProb}%</strong> (base 6.25% + CTO) · Patents CV: <strong class="mono pos">${fmtMoney(patCv)}</strong> · CTO Speed: <strong class="mono">${(speedMult * 100).toFixed(0)}%</strong> · RP: <strong class="mono">${rpOwned}</strong></div>
      <div style="display:flex;gap:4px;">
        <span class="mod-chip ${s.achievements.scientist ? 'pos' : 'neg'}">Scientist ${s.achievements.scientist ? '✓' : 'Locked'}</span>
        <span class="mod-chip ${s.achievements.knowItAll ? 'pos' : 'neg'}">Know-it-all ${s.achievements.knowItAll ? '✓' : 'Locked'}</span>
      </div>
    </div>
    <div class="panel-sub" style="margin-bottom:6px;">Input Quality Cap: output ≤ min(researched, minInputQ + 1). Patents required: Q1=12, Q2=50, Q3=500, Q4=2k, Q5=5k, Q6–10=10k, Q11–12=50k.</div>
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
            const trHave = Math.floor(getStockQty(s, 'transport', 0));
            const trExempt = isTransportExempt(c.itemId);
            const trOk = !isSellToAi || s.devMode || trExempt || trHave >= trNeed;
            const canFulfill = isSellToAi ? getLotQty(s, c.itemId, c.quality) >= c.qty && trOk : hasEnoughCash(s, total);
            return `
              <div class="sub-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <button class="wiki-link" data-action="view-company" data-partner="${partner.id}">${partner.logoIcon ?? '🏢'} ${partner.name}</button>
                    ${(() => {
                      const aiC = s.aiCompanies?.[partner.id];
                      const isLive = Boolean(s.aiSettings?.enabled && aiC?.enabled && draft.aiServerConfigured);
                      const status = aiC?.lastStatus === 'thinking' ? 'Thinking...' : aiC?.lastStatus === 'error' ? 'AI Error' : isLive ? 'AI Live' : 'Heuristic';
                      const cls = aiC?.lastStatus === 'thinking' ? 'warn' : aiC?.lastStatus === 'error' ? 'bad' : isLive ? 'good' : '';
                      const errTitle = aiC?.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : '';
                      return `<span class="tag ${cls}" style="font-size:10px;"${errTitle}>${status}</span>`;
                    })()}
                    <span class="muted" style="font-size:11px;">${partner.reliability}% Rel.</span>
                    <button class="btn btn-xs" data-action="view-company" data-partner="${partner.id}">Built</button>
                  </div>
                  <span class="q-badge">${isSellToAi ? 'PARTNER BUYS' : 'PARTNER SELLS'}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
                  <div class="item-cell"><span class="item-ico">${resourceIconSvg(c.itemId)}</span><span>${c.qty} × <button class="wiki-link" data-action="enc-open-item" data-item="${c.itemId}">${RESOURCES[c.itemId]?.name ?? c.itemId}</button>${itemSupportsQuality(c.itemId) ? ` <span class="q-badge q${c.quality}">Q${c.quality}</span>` : ''}</span></div>
                  <div class="mono"><strong class="${(() => {
                    const lastP = getPartnerLastContractPrice(s, c.partnerId, c.itemId, c.quality);
                    if (lastP === null) return '';
                    return c.unitPrice > lastP ? 'price-higher' : c.unitPrice < lastP ? 'price-lower' : 'price-same';
                  })()}">${fmtMoney(c.unitPrice)}</strong>/u · <span class="${isSellToAi ? 'pos' : 'warn'}">${fmtMoney(total)}</span></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span class="panel-sub">${c.id} · ${Math.max(1, Math.round(c.expiresInHours))}h · 0% fee${isSellToAi ? (trExempt ? ` · <span class="pos">0 tr (exempt)</span>` : ` · <span class="${trOk ? '' : 'neg'}">${trNeed.toLocaleString()} tr (50% disc, have ${trHave.toLocaleString()})</span>`) : ''}</span>
                  <div style="display:flex;gap:5px;">
                    <button class="btn btn-xs btn-primary" ${canFulfill ? '' : 'disabled'} data-action="accept-contract" data-id="${c.id}">${isSellToAi ? 'Deliver' : 'Buy'}</button>
                    <button class="btn btn-xs" data-action="decline-contract" data-id="${c.id}">Decline</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  const ctrSupportsQ = itemSupportsQuality(draft.contractItem);
  const ctrQ = sanitizeItemQuality(draft.contractItem, draft.contractQuality);
  const spotRef = getSpotPrice(s, draft.contractItem, ctrQ);
  const acceptChance = estimateContractAcceptance(s, draft.contractPartner, draft.contractDirection, draft.contractItem, ctrQ, draft.contractPrice);
  const totalOfferVal = draft.contractQty * draft.contractPrice;
  const ctrTrExempt = isTransportExempt(draft.contractItem);
  const ctrTrNeed = draft.contractDirection === 'buy_from_player' ? getTransportCost(draft.contractItem, draft.contractQty, true) : 0;
  const ctrTrHave = Math.floor(getStockQty(s, 'transport', 0));
  const ctrTrOk = draft.contractDirection !== 'buy_from_player' || s.devMode || ctrTrExempt || ctrTrHave >= ctrTrNeed;
  const canSend = draft.contractDirection === 'buy_from_player' ? getLotQty(s, draft.contractItem, ctrQ) >= draft.contractQty && ctrTrOk : hasEnoughCash(s, totalOfferVal);

  return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div><div class="panel-title">Contracts (B2B Wholesale)</div><div class="panel-sub">0% exchange fee · 50% transport units required</div></div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button class="btn btn-xs btn-primary" data-action="browse-companies">Browse Companies (${PARTNERS.length})</button>
            <span class="q-badge">${incoming.length} Open</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${incomingHtml}</div>
        ${outgoing.length > 0 ? `<div style="margin-top:10px;font-weight:700;font-size:12px;">PENDING OUTGOING</div>${outgoing.map((c) => `<div class="sub-card" style="margin-top:4px;font-size:12px;flex-direction:row;justify-content:space-between;align-items:center;"><span><strong>${c.id}</strong> — ${c.qty} × ${RESOURCES[c.itemId]?.name ?? c.itemId} @ ${fmtMoney(c.unitPrice)} (${Math.max(0.1, c.expiresInHours).toFixed(1)}h)</span><button class="btn btn-xs btn-danger" data-action="cancel-outgoing" data-id="${c.id}">Cancel</button></div>`).join('')}` : ''}
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div class="panel-title">Send Outgoing Contract</div>
          <button class="btn btn-xs" data-action="view-company" data-partner="${draft.contractPartner}">Inspect Partner</button>
        </div>
        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field"><label>Partner</label><select data-draft="contractPartner">${PARTNERS.map((p) => `<option value="${p.id}" ${draft.contractPartner === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></div>
            <div class="field"><label>Type</label><select data-draft="contractDirection"><option value="buy_from_player" ${draft.contractDirection === 'buy_from_player' ? 'selected' : ''}>Sell to Partner</option><option value="sell_to_player" ${draft.contractDirection === 'sell_to_player' ? 'selected' : ''}>Buy from Partner</option></select></div>
          </div>
          <div class="form-row">
            <div class="field"><label>Product</label>${renderSearchableItemPicker({ pickerId: 'contract-item', scope: 'all_active', value: draft.contractItem, field: 'contractItem', ariaLabel: 'Select contract product' })}</div>
            <div class="field" style="max-width:96px;"><label>Quality</label>${
              ctrSupportsQ
                ? `<select data-draft="contractQuality">${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${ctrQ === q ? 'selected' : ''}>Q${q}</option>`).join('')}</select>`
                : `<div class="tiny muted" style="padding:7px 2px;">No Q</div>`
            }</div>
          </div>
          <div class="form-row">
            <div class="field"><label>Qty (Owned${ctrSupportsQ ? ` Q${ctrQ}` : ''}: ${getLotQty(s, draft.contractItem, ctrQ)})</label><input type="number" min="1" value="${draft.contractQty}" data-draft="contractQty" /></div>
            <div class="field"><label>Price (Spot ${fmtMoney(spotRef)})</label><input type="number" min="0.05" step="0.05" value="${draft.contractPrice}" data-draft="contractPrice" /></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;"><span>Total: <strong class="mono">${fmtMoney(totalOfferVal)}</strong></span><span>Odds: <strong class="mono ${acceptChance >= 70 ? 'pos' : acceptChance >= 40 ? 'warn' : 'neg'}">${acceptChance}%</strong></span></div>
          ${draft.contractDirection === 'buy_from_player'
            ? `<div class="panel-sub">${
                ctrTrExempt
                  ? `Transport: <strong class="mono pos">Exempt (0 tr)</strong> — Power, Water, Transport &amp; Construction units`
                  : `Transport (50% B2B disc): <strong class="mono ${ctrTrOk ? 'pos' : 'neg'}">${ctrTrNeed.toLocaleString()} tr</strong> (have ${ctrTrHave.toLocaleString()})`
              }</div>`
            : `<div class="panel-sub">Transport: <strong class="mono">Paid by seller (0 tr for buyer)</strong></div>`}
          <button class="btn btn-primary" ${canSend ? '' : 'disabled'} data-action="send-contract">Send Contract Offer</button>
        </div>
        ${(s.contractTemplates ?? []).length > 0 ? `
          <div style="margin-top:10px;">
            <div style="font-weight:700;font-size:12px;margin-bottom:4px;">SAVED TEMPLATES (${(s.contractTemplates ?? []).length})</div>
            <div style="display:flex;flex-direction:column;gap:4px;">
              ${(s.contractTemplates ?? []).map((t) => `
                <div class="sub-card" style="flex-direction:row;justify-content:space-between;align-items:center;gap:6px;font-size:11px;">
                  <span><b>${t.name}</b> · <span class="mono">${fmtMoney(t.unitPrice)}/u</span></span>
                  <div style="display:flex;gap:4px;">
                    <button class="btn btn-xs btn-success" data-action="resend-template" data-id="${t.id}">Resend</button>
                    <button class="btn btn-xs btn-danger" data-action="delete-template" data-id="${t.id}">✕</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        <div class="sub-card" style="margin-top:10px;">
          <div style="font-weight:700;font-size:12px;margin-bottom:4px;">Standing Orders (Auto-Execute Daily at 00:00 UTC)</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
            <input type="number" min="1" value="${draft.standingOrderQty}" data-draft="standingOrderQty" style="width:72px;height:28px;font-size:12px;" title="Daily Qty" />
            <input type="number" min="0.05" step="0.05" value="${draft.standingOrderPrice}" data-draft="standingOrderPrice" style="width:78px;height:28px;font-size:12px;" title="Unit Price" />
            <button class="btn btn-xs btn-success" data-action="create-standing-order">+ Add for ${RESOURCES[draft.contractItem]?.name ?? draft.contractItem}${ctrSupportsQ ? ` Q${ctrQ}` : ''}</button>
          </div>
          ${(s.standingOrders ?? []).length === 0 ? `<div class="panel-sub" style="margin-top:4px;">No standing orders yet. Uses the selected Partner, Type, Product &amp; Quality above.</div>` : (s.standingOrders ?? []).map((so) => `
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-top:5px;padding-top:4px;border-top:1px solid var(--border);gap:6px;">
              <span><b>${so.direction === 'buy_from_player' ? 'SELL' : 'BUY'}</b> ${so.dailyQty}× ${RESOURCES[so.itemId]?.name ?? so.itemId}${itemSupportsQuality(so.itemId) ? ` Q${so.quality}` : ''} @ <span class="mono">${fmtMoney(so.unitPrice)}</span></span>
              <span style="display:flex;gap:4px;">
                <button class="btn btn-xs ${so.enabled ? 'btn-success' : ''}" data-action="toggle-standing-order" data-id="${so.id}">${so.enabled ? 'ON' : 'OFF'}</button>
                <button class="btn btn-xs btn-danger" data-action="delete-standing-order" data-id="${so.id}">✕</button>
              </span>
            </div>
          `).join('')}
        </div>
        ${s.contractHistory.length > 0 ? `<div class="table-wrap" style="margin-top:10px;"><table><thead><tr><th>ID</th><th>Item</th><th>Terms</th><th>Status</th><th></th></tr></thead><tbody>${s.contractHistory.slice(0, 6).map((c) => `<tr><td class="mono">${c.id}</td><td>${RESOURCES[c.itemId]?.name ?? c.itemId}${itemSupportsQuality(c.itemId) ? ` Q${c.quality}` : ''}</td><td class="mono">${c.qty} @ ${fmtMoney(c.unitPrice)}</td><td><span class="q-badge">${c.status}</span></td><td><button class="btn btn-xs" data-action="save-contract-template" data-id="${c.id}" title="Save as reusable template">★ Save</button></td></tr>`).join('')}</tbody></table></div>` : ''}
      </aside>
    </div>
  `;
}

// ---------- Tab 6: Executives / Board ----------

function renderExecutivesTab(s: GameState, draft: UiDraft): string {
  const roles: ExecutiveRole[] = ['COO', 'CFO', 'CMO', 'CTO'];
  const effSkills = {
    COO: getEffectiveManagementSkill(s),
    CFO: getEffectiveAccountingSkill(s),
    CMO: getEffectiveCommunicationSkill(s),
    CTO: getEffectiveScienceSkill(s),
  };
  const nextStaffCost = SIMBOOST_EXTRA_STAFF_SLOTS[s.extraStaffSlots];
  const slotsHtml = roles
    .map((role) => {
      const meta = ROLE_META[role];
      const ex = s.executives[role];
      if (!ex) {
        return `<div class="sub-card" style="border-style:dashed;"><div style="display:flex;justify-content:space-between;"><strong style="color:${meta.color}">${role}</strong><span class="muted">VACANT</span></div><div style="font-size:12px;font-weight:700">${meta.title}</div><div class="panel-sub">${meta.shortEffect}</div><div class="panel-sub">Cross-slot effective: <strong class="mono">${effSkills[role].toFixed(1)}</strong></div></div>`;
      }
      const sk = ex.skills ?? { management: role === 'COO' ? ex.skill : 1, accounting: role === 'CFO' ? ex.skill : 1, communication: role === 'CMO' ? ex.skill : 1, science: role === 'CTO' ? ex.skill : 1 };
      const training = (ex.trainingHoursLeft ?? 0) > 0;
      return `
        <div class="sub-card highlight">
          <div style="display:flex;justify-content:space-between;"><strong style="color:${meta.color}">${role} · ${ex.name}</strong><span class="q-badge">Lv.${ex.skill}${ex.onStrike ? ' · STRIKE' : ''}</span></div>
          <div class="mono" style="font-size:11px;">MGMT ${sk.management} · ACCT ${sk.accounting} · COMM ${sk.communication} · SCI ${sk.science}</div>
          <div class="panel-sub">Eff. ${role}: <strong class="mono pos">${effSkills[role].toFixed(1)}</strong> · Age ${ex.age ?? 30} · Train ${ex.trainingsUsed ?? 0}/${EXEC_MAX_TRAININGS} · Days ${ex.daysEmployed ?? 0}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
            ${(['management', 'accounting', 'communication', 'science'] as const).map((course) => `
              <button class="btn btn-xs" ${training || !hasEnoughCash(s, EXEC_TRAINING_COST_USD) || (ex.trainingsUsed ?? 0) >= EXEC_MAX_TRAININGS ? 'disabled' : ''} data-action="train-exec-course" data-role="${role}" data-course="${course}">+${course.slice(0, 4).toUpperCase()}</button>
            `).join('')}
          </div>
          ${training ? `<div class="progress-bar-wrap" style="margin-top:4px;"><div class="progress-bar-fill" style="width:${Math.min(100, Math.round(((27 - (ex.trainingHoursLeft ?? 0)) / 27) * 100))}%;"></div></div>` : ''}
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;flex-wrap:wrap;margin-top:4px;">
            <span class="mono warn" style="font-size:11px;">${fmtMoney(ex.dailySalary)}/d</span>
            <div style="display:flex;gap:4px;">
              ${ex.onStrike ? `<button class="btn btn-xs btn-amber" data-action="resolve-exec-strike" data-role="${role}" data-raise="5">Settle +5%</button><button class="btn btn-xs btn-success" data-action="resolve-exec-strike" data-role="${role}" data-raise="15">Raise +15%</button>` : ''}
              <button class="btn btn-xs btn-danger" data-action="dismiss-exec" data-role="${role}">Dismiss</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  const appSlotsUnlocked = getAcademyApprenticeSlots(s);
  const apprenticesHtml = Array.from({ length: 4 }, (_, i) => {
    const unlocked = i < appSlotsUnlocked;
    const app = s.apprentices[i];
    if (!unlocked) {
      return `<div class="sub-card" style="border-style:dashed;opacity:0.75;">
        <div style="display:flex;justify-content:space-between;"><strong>Slot #${i + 1}</strong><span class="q-badge">LOCKED</span></div>
        <div class="panel-sub">Requires ${(i + 1) * 5} combined <button class="wiki-link" data-action="enc-open-building" data-building="academy">Academy</button> levels.</div>
      </div>`;
    }
    if (!app) {
      return `<div class="sub-card" style="border-style:dashed;">
        <div style="display:flex;justify-content:space-between;"><strong>Slot #${i + 1}</strong><span class="q-badge">OPEN</span></div>
        <div class="panel-sub">Recruit an apprentice ($2,500) contributing 50% passive skill.</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
          ${roles.map((r) => `<button class="btn btn-xs btn-primary" data-action="hire-apprentice" data-role="${r}">+ ${r}</button>`).join('')}
        </div>
      </div>`;
    }
    const sk = app.skills ?? { management: 1, accounting: 1, communication: 1, science: 1 };
    return `<div class="sub-card highlight">
      <div style="display:flex;justify-content:space-between;"><strong>${app.name}</strong><span class="q-badge">${app.role} Apprentice · Lv.${app.skill}</span></div>
      <div class="mono" style="font-size:11px;">MGMT ${sk.management} · ACCT ${sk.accounting} · COMM ${sk.communication} · SCI ${sk.science}</div>
      <div class="panel-sub">50% passive bonus · Train ${app.trainingsUsed ?? 0}/10 · ${fmtMoney(app.dailySalary)}/d</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
        ${(['management', 'accounting', 'communication', 'science'] as const).map((course) => `<button class="btn btn-xs" data-action="train-apprentice" data-id="${app.id}" data-course="${course}">+${course.slice(0, 4).toUpperCase()} ($3.5k)</button>`).join('')}
      </div>
      <div style="display:flex;gap:4px;margin-top:4px;">
        <button class="btn btn-xs btn-success" data-action="promote-apprentice" data-id="${app.id}">Promote to ${app.role}</button>
        <button class="btn btn-xs btn-danger" data-action="dismiss-apprentice" data-id="${app.id}">Dismiss</button>
      </div>
    </div>`;
  }).join('');

  const candsHtml = s.candidates
    .map((c) => {
      const meta = ROLE_META[c.role];
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;"><strong>${c.name}</strong><span class="q-badge">${c.role} · Lv.${c.skill}</span></div>
          <div class="panel-sub">${c.bio}</div>
          <div style="font-size:11px;color:${meta.color}">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;"><span class="mono" style="font-size:12px;">${fmtMoney(c.dailySalary)}/day</span><button class="btn btn-xs btn-primary" ${hasEnoughCash(s, c.hireCost) ? '' : 'disabled'} data-action="hire-exec" data-id="${c.id}">Hire ${fmtMoney(c.hireCost)}</button></div>
        </div>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executives / Board ${s.playerLevel < EXECUTIVES_UNLOCK_LEVEL ? `<span class="mod-chip neg">Recommended Lv.${EXECUTIVES_UNLOCK_LEVEL}</span>` : ''}</div>
          <div class="panel-sub">Cross-slot 25% skill share · 4 training courses ($10k / 27h) · <button class="wiki-link" data-action="enc-open-building" data-building="academy">Academy</button> apprentices: ${s.apprentices.length}/${appSlotsUnlocked} · Extra staff slots: ${s.extraStaffSlots}</div>
        </div>
        ${nextStaffCost ? `<button class="btn btn-sm" ${hasEnoughBoosts(s, nextStaffCost) ? '' : 'disabled'} data-action="unlock-staff-slot">+Staff Slot (${s.devMode ? 'DEV ∞' : `◆ ${nextStaffCost}`})</button>` : ''}
      </div>
      <div class="grid-cards">${slotsHtml}</div>
      ${s.execCompetingOffer ? `
        <div class="sub-card warn-card" style="margin-top:8px;flex-direction:row;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong>Competing Offer!</strong> ${s.execCompetingOffer.rivalName} offered your <b>${s.execCompetingOffer.role}</b> <span class="mono">${fmtMoney(s.execCompetingOffer.offerSalary)}/day</span> (26h window).
            <div class="tiny muted">Retain with ≥75% counter-match · If departed, training reimbursement: <strong class="mono pos">${fmtMoney(s.execCompetingOffer.trainingReimbursementUsd ?? 0)}</strong> ($30k/session within 42d)</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-xs btn-success" data-action="respond-offer" data-role="${s.execCompetingOffer.role}" data-choice="match">Match (75%)</button>
            <button class="btn btn-xs btn-primary" data-action="respond-offer" data-role="${s.execCompetingOffer.role}" data-choice="raise10">Raise +10%</button>
            <button class="btn btn-xs btn-danger" data-action="respond-offer" data-role="${s.execCompetingOffer.role}" data-choice="let_go">Let Go</button>
          </div>
        </div>
      ` : ''}
    </section>
    <section class="panel">
      <div class="panel-header">
        <div class="panel-title">Academy Apprentices (${s.apprentices.length}/${appSlotsUnlocked} Unlocked)</div>
        <span class="panel-sub">1 slot per 5 combined Academy levels · 50% skill bonus</span>
      </div>
      <div class="grid-cards">${apprenticesHtml}</div>
    </section>
    <section class="panel">
      <div class="panel-header"><div class="panel-title">Recruitment Pool</div><button class="btn btn-sm" ${hasEnoughCash(s, 1500) ? '' : 'disabled'} data-action="refresh-candidates">Refresh Pool ($1,500)</button></div>
      <div class="grid-cards">${candsHtml}</div>
    </section>
  `;
}

// ---------- Tab 7: Encyclopedia ----------

function renderEncyclopediaTab(s: GameState, draft: UiDraft): string {
  return renderEncyclopediaWiki(s, draft);
}

// ---------- Tab 8: Chat / News ----------

function renderChatTab(s: GameState, draft: UiDraft): string {
  return renderChatChannelsTab(s, draft);
}

// ---------- Centered Construction Material & Rename Modals ----------

export function renderModal(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const m = draft.modal;
  const mob = isMobileMode(s);
  if (!m) {
    if (mob && draft.mobCommunityModal) {
      const ck = `mob-comm:${draft.mobCommunityModal}:${s.theme}:${s.companyName}`;
      if (ck === lastModalKey) return;
      lastModalKey = ck;
      el.classList.remove('hidden');
      const kind = draft.mobCommunityModal;
      const titleMap: Record<NonNullable<UiDraft['mobCommunityModal']>, string> = {
        notes: 'Notes',
        creators: 'Creators Club',
        skins: 'Skin Shop',
        referral: 'Referral Program',
        redeem: 'Redeem Code',
      };
      let inner = '';
      if (kind === 'notes') {
        inner = `
          <div class="mob-comm-sub">Personal scratchpad saved locally on this device.</div>
          <textarea class="mob-notes-area" data-draft-input="mobScratchpadText" placeholder="Write price targets, contract plans, or building goals...">${esc(draft.mobScratchpadText ?? '')}</textarea>
          <div class="mob-comm-hint">Changes save automatically.</div>
        `;
      } else if (kind === 'creators') {
        inner = `
          <div class="mob-comm-sub">Share guides, balance sheets, and supply-chain builds with other Apex Supply Tycoon players.</div>
          <div class="mob-comm-card">
            <strong>Community Showcase</strong>
            <div class="mob-comm-hint">Company: ${esc(s.companyName)} · Level ${s.playerLevel}</div>
          </div>
        `;
      } else if (kind === 'skins') {
        inner = `
          <div class="mob-comm-sub">Switch your interface appearance theme.</div>
          <div class="mob-comm-row">
            <button class="btn ${s.theme === 'light' ? 'btn-primary' : ''}" data-action="set-theme" data-theme="light">Light Theme</button>
            <button class="btn ${s.theme === 'dark' ? 'btn-primary' : ''}" data-action="set-theme" data-theme="dark">Dark Theme</button>
          </div>
        `;
      } else if (kind === 'referral') {
        const refCode = `APEX-${String(s.companyName || 'CO').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'TYCOON'}`;
        inner = `
          <div class="mob-comm-sub">Invite friends to Apex Supply Tycoon with your company code.</div>
          <div class="mob-comm-code-row">
            <code class="mob-comm-code">${refCode}</code>
            <button class="btn btn-xs btn-primary" data-action="mob-copy-tx" data-copy-text="${refCode}">${uiIconImg('util_copy', 13, 'ui-icon-inv mob-ui-ico-xs')} Copy</button>
          </div>
        `;
      } else if (kind === 'redeem') {
        inner = `
          <div class="mob-comm-sub">Enter a promotional or event code below.</div>
          <div class="mob-comm-code-row">
            <input type="text" id="mob-redeem-input" class="mob-comm-input" placeholder="e.g. APEX2026" maxlength="24" />
            <button class="btn btn-xs btn-primary" data-action="mob-redeem-submit">Redeem</button>
          </div>
        `;
      }
      el.innerHTML = `
        <div class="modal-dialog mob-comm-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <strong>${titleMap[kind]}</strong>
            <button class="btn btn-xs" data-action="mob-community-close" aria-label="Close">✕</button>
          </div>
          <div class="modal-body mob-comm-body">${inner}</div>
          <div class="modal-footer">
            <button class="btn btn-sm" data-action="mob-community-close">Done</button>
          </div>
        </div>
      `;
      return;
    }
    if (lastModalKey !== 'none') {
      el.classList.add('hidden');
      el.innerHTML = '';
      lastModalKey = 'none';
    }
    return;
  }

  const key = `${mob ? 'M' : 'D'}:${m.kind}:${m.plotIndex}:${m.buildingType ?? ''}:${m.targetLevel ?? ''}:${m.partnerId ?? ''}:${draft.showAiLogInProfile ? 1 : 0}:${draft.auctionStartBid}:${draft.auctionDurationHrs}:${draft.aiServerConfigured ? 1 : 0}:${loadSlotRegistry().slots.length}:${Math.floor(s.cash)}:${Math.floor(getStockQty(s, 'reinforced_concrete'))}:${Math.floor(getStockQty(s, 'bricks'))}:${Math.floor(getStockQty(s, 'planks'))}:${Math.floor(getStockQty(s, 'construction_units'))}`;
  if (key === lastModalKey) return;
  lastModalKey = key;

  el.classList.remove('hidden');

  if (m.kind === 'saves') {
    const reg = loadSlotRegistry();
    const rows = reg.slots.map((slot) => {
      const isActive = slot.id === reg.activeSlotId;
      const dt = new Date(slot.updatedAtMs).toLocaleString();
      return `
        <div class="sub-card ${isActive ? 'highlight' : ''}" style="flex-direction:row;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;">${esc(slot.companyName)} ${isActive ? '<span class="tag good">ACTIVE</span>' : ''}</div>
            <div class="tiny muted">${slot.label} · Day ${slot.day} · Cash <b class="mono">${fmtMoney(slot.cash)}</b> · ${dt}</div>
          </div>
          <div style="display:flex;gap:6px;">
            ${isActive ? '' : `<button class="btn btn-xs btn-primary" data-action="load-save-slot" data-slot="${slot.id}">Load</button>`}
            ${reg.slots.length > 1 ? `<button class="btn btn-xs btn-danger" data-action="delete-save-slot" data-slot="${slot.id}">Delete</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:560px;width:95%;">
        <div class="modal-header">
          <strong>Save Slots &amp; New Start</strong>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;max-height:66vh;overflow-y:auto;">
          ${rows}
          <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-success btn-sm" data-action="new-save-slot">+ New Start (Create Fresh Save)</button>
            <button class="btn btn-sm" data-action="export-save">Export Active (.json)</button>
            <button class="btn btn-sm" data-action="import-save-trigger">Import Backup (.json)</button>
            <button class="btn btn-danger btn-sm" data-action="open-confirm-reset">Reset Active Company</button>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Close</button>
        </div>
      </div>
    `;
    return;
  }

  if (m.kind === 'confirm_reset') {
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:440px;">
        <div class="modal-header">
          <strong>Confirm Reset Company</strong>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          <p style="font-size:13px;">This permanently resets <b>${esc(s.companyName)}</b> in the current save slot back to Day 1. Other save slots stay untouched.</p>
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="open-saves-modal">Cancel</button>
          <button class="btn btn-danger" data-action="confirm-reset-company">Yes, Reset Slot</button>
        </div>
      </div>
    `;
    return;
  }

  if (m.kind === 'auction_list') {
    const plot = s.plots[m.plotIndex];
    const def = plot?.buildingType ? BUILDINGS[plot.buildingType] : undefined;
    if (!plot || !def) { el.classList.add('hidden'); return; }
    const bv = plot.level * 3450 * Math.max(1, def.constructionUnits ?? 4);
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:440px;">
        <div class="modal-header">
          <strong>List ${def.name} Lv.${plot.level} for Auction</strong>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;">
          <div class="tiny muted">Estimated Building Value: <b class="mono">${fmtMoney(bv)}</b>${typeof plot.abundance === 'number' ? ` · Abundance <b>${(plot.abundance * 100).toFixed(1)}%</b> (attracts premium bids!)` : ''}</div>
          <div class="field"><label>Starting Bid ($)</label><input type="number" min="1000" step="500" value="${draft.auctionStartBid}" data-draft="auctionStartBid" /></div>
          <div class="field"><label>Duration (hours, 1–72)</label><input type="number" min="1" max="72" value="${draft.auctionDurationHrs}" data-draft="auctionDurationHrs" /></div>
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Cancel</button>
          <button class="btn btn-primary" data-action="confirm-auction-list" data-plot="${m.plotIndex}">List Building</button>
        </div>
      </div>
    `;
    return;
  }

  if (m.kind === 'offline_summary') {
    const rep = s.pendingOfflineSummary;
    if (!rep) { el.classList.add('hidden'); return; }
    const mins = Math.round(rep.elapsedSeconds / 60);
    const span = mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${mins}m`;
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:480px;">
        <div class="modal-header">
          <strong>While You Were Away (${span})</strong>
          <button class="btn btn-xs" data-action="dismiss-offline-summary">✕</button>
        </div>
        <div class="modal-body">
          <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr);gap:8px;">
            <div class="kpi-tile"><span class="k">Cash Delta</span><span class="v mono ${rep.cashDelta >= 0 ? 'pos' : 'neg'}">${fmtMoney(rep.cashDelta)}</span></div>
            <div class="kpi-tile"><span class="k">Production Finished</span><span class="v mono">${rep.productionFinished}</span></div>
            <div class="kpi-tile"><span class="k">Buildings / Upgrades</span><span class="v mono">${rep.buildingsFinished ?? 0} / ${rep.upgradesFinished ?? 0}</span></div>
            <div class="kpi-tile"><span class="k">Retail Units Sold</span><span class="v mono">${rep.retailUnitsSold.toLocaleString()}</span></div>
            <div class="kpi-tile"><span class="k">Contracts Done / Exp</span><span class="v mono">${rep.contractsCompleted} / ${rep.contractsExpired}</span></div>
            <div class="kpi-tile"><span class="k">Taxes &amp; Interest</span><span class="v mono neg">${fmtMoney(rep.taxesAndInterestPaid)}</span></div>
            <div class="kpi-tile"><span class="k">Economy Shift</span><span class="v mono">${rep.economyPhaseChanged ? 'Yes' : 'No'}</span></div>
            <div class="kpi-tile"><span class="k">AI Wake-ups / Actions</span><span class="v mono">${rep.aiWakeupsTriggered ?? 0} / ${rep.aiActionsTaken}</span></div>
            <div class="kpi-tile"><span class="k">Auctions / Events</span><span class="v mono">${rep.auctionsSettled ?? 0} / ${rep.eventsTriggered ?? 0}</span></div>
            <div class="kpi-tile"><span class="k">Standing Filled / Decayed</span><span class="v mono">${rep.standingOrdersFilled ?? 0} / ${rep.iceCreamDecayed ?? 0}</span></div>
          </div>
          ${
            rep.aiTriggeredCompanies && rep.aiTriggeredCompanies.length > 0
              ? `<div class="tiny muted" style="margin-top:8px;">Woke AI rival(s): <strong>${rep.aiTriggeredCompanies.join(', ')}</strong></div>`
              : ''
          }
        </div>
        <div class="modal-footer">
          <button class="btn btn-primary" data-action="dismiss-offline-summary">Back to Business</button>
        </div>
      </div>
    `;
    return;
  }

  if (m.kind === 'companies') {
    const cards = PARTNERS.map((p) => {
      const plots = p.builtPlots ?? [];
      const topBldgs = plots.slice(0, 5).map((bp) => {
        const bdef = BUILDINGS[bp.buildingType];
        return `<span class="tag" style="display:inline-flex;align-items:center;gap:4px;"><img src="${getBuildingArtworkUrl(bp.buildingType, getBuildingVisualTier(bp.level))}" style="width:16px;height:16px;object-fit:contain;" loading="lazy" decoding="async" />${bdef?.shortName ?? bp.buildingType} Lv.${bp.level}</span>`;
      }).join('');
      return `
        <div class="sub-card" style="gap:6px;cursor:pointer;" data-action="view-company" data-partner="${p.id}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="width:36px;height:36px;border-radius:8px;background:${p.logoColor ?? '#2f7bb5'};display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">${p.logoIcon ?? '🏢'}</div>
              <div>
                <div style="font-weight:700;font-size:13px;">${p.name}</div>
                <div class="tiny muted">${p.specialty} · CV <b class="mono">${fmtMoney(p.cv ?? 0)}</b> · <b class="mono">${p.rating ?? 'A'}</b></div>
              </div>
            </div>
            <button class="btn btn-xs btn-primary" data-action="view-company" data-partner="${p.id}">Profile</button>
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">${topBldgs}</div>
        </div>
      `;
    }).join('');
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:740px;width:95%;">
        <div class="modal-header">
          <div>
            <strong>Companies Directory (${PARTNERS.length} Corporations)</strong>
            <div class="panel-sub">Open any company's profile to inspect its campus buildings, levels, and production</div>
          </div>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body" style="max-height:72vh;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px;">
          ${cards}
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Close</button>
        </div>
      </div>
    `;
    return;
  }

  if (m.kind === 'company') {
    const p = PARTNERS.find((x) => x.id === m.partnerId) ?? PARTNERS[0];
    const plots = p.builtPlots ?? [];
    const produces = p.producesItems ?? [];
    const needs = p.needsItems ?? p.preferredItems;
    const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
    const totalLevels = plots.reduce((acc, bp) => acc + bp.level, 0);

    const livePlots = s.aiCompanies?.[p.id]?.plots ?? [];
    const plotCards = plots.map((bp, idx) => {
      const livePlot = livePlots[idx];
      const bType = livePlot?.buildingType ?? bp.buildingType;
      const bLevel = livePlot?.buildingType ? livePlot.level : bp.level;
      const bdef = BUILDINGS[bType];
      const tier = bLevel >= 15 ? 6 : bLevel >= 10 ? 5 : bLevel >= 6 ? 4 : bLevel >= 3 ? 3 : bLevel >= 2 ? 2 : 1;
      const prod = livePlot?.production;
      const ret = livePlot?.retail;
      const cons = livePlot?.construction;
      const activeItemId = prod?.outputId ?? ret?.itemId ?? (!livePlot ? bp.itemId : undefined);
      const itemDef = activeItemId ? RESOURCES[activeItemId] : undefined;
      const isRetail = Boolean(ret || (!livePlot && bdef?.isRetail));
      let statusLabel = 'Idle';
      let statusCls = 'support';
      let etaNote = '';
      if (cons) {
        statusLabel = `Upgrading → Lv.${cons.targetLevel}`;
        statusCls = 'prod';
        const rem = Math.max(0, cons.hoursTotal - cons.hoursElapsed);
        etaNote = `${fmtShortHm(rem)} left`;
      } else if (prod && itemDef) {
        statusLabel = `Producing ${itemDef.name}`;
        statusCls = 'prod';
        const rem = Math.max(0, (prod.batchesTotal - prod.batchesDone) * prod.hoursPerBatch - prod.hoursElapsed);
        etaNote = `${fmtShortHm(rem)} left`;
      } else if (ret && itemDef) {
        statusLabel = `Selling ${itemDef.name}`;
        statusCls = 'retail';
        const rate = Math.max(0.05, estimateRetailUnitsPerHour(s, Math.max(1, bLevel), ret.itemId, ret.quality, ret.unitPrice));
        etaNote = `${fmtShortHm(ret.qtyRemaining / rate)} left`;
      } else if (itemDef) {
        statusLabel = isRetail ? `Selling ${itemDef.name}` : `Producing ${itemDef.name}`;
        statusCls = isRetail ? 'retail' : 'prod';
      } else if (!bdef?.isRetail && !(bdef?.recipes.length)) {
        statusLabel = 'Support / HQ';
      }
      const abPct = typeof livePlot?.abundance === 'number' ? Math.round(livePlot.abundance * 100) : bp.abundancePct;
      return `
        <button class="company-bldg-tile" data-action="view-company" data-partner="${p.id}" data-plot="${idx}" title="Inspect ${bdef?.name ?? bType} live on ${p.name}'s campus">
          <div class="company-bldg-top">
            <span class="company-slot-num">#${idx + 1}</span>
            <span class="company-lvl-badge">Lv.${bLevel} · ${roman[tier - 1]}</span>
          </div>
          <div class="company-bldg-art">
            <img src="${getBuildingArtworkUrl(bType, tier)}" alt="${bdef?.name ?? bType}" loading="lazy" decoding="async" />
          </div>
          <div class="company-bldg-name">${bdef?.name ?? bType}</div>
          <div class="company-bldg-status ${statusCls}">
            ${activeItemId && itemDef ? `<img src="${getItemArtworkUrl(activeItemId)}" style="width:14px;height:14px;object-fit:contain;" loading="lazy" decoding="async" />` : ''}
            <span>${statusLabel}</span>
          </div>
          ${etaNote ? `<div class="tiny mono" style="color:var(--primary-blue);font-weight:700;">${etaNote}</div>` : ''}
          ${typeof abPct === 'number' ? `<div class="tiny mono" style="color:var(--simco-amber);font-weight:700;">Abundance ${abPct}%</div>` : ''}
        </button>
      `;
    }).join('');

    const makeDealBtns = (ids: ResourceId[], dir: ContractDirection) =>
      ids
        .filter((id) => Boolean(RESOURCES[id]))
        .slice(0, 10)
        .map((id) => {
          const r = RESOURCES[id];
          const spot = getSpotPrice(s, id, 0);
          return `
            <button class="btn btn-xs" style="display:inline-flex;align-items:center;gap:4px;" data-action="company-quick-deal" data-partner="${p.id}" data-dir="${dir}" data-item="${id}">
              <img src="${getItemArtworkUrl(id)}" style="width:14px;height:14px;object-fit:contain;" loading="lazy" decoding="async" />
              ${r.name} <span class="mono muted">(${fmtMoney(spot)})</span>
            </button>
          `;
        })
        .join('');

    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" style="max-width:780px;width:95%;">
        <div class="modal-header" style="background:linear-gradient(135deg, var(--card-bg), var(--well-bg));">
          <div style="display:flex;align-items:center;gap:12px;">
            <div style="width:48px;height:48px;border-radius:12px;background:${p.logoColor ?? '#2f7bb5'};display:flex;align-items:center;justify-content:center;font-size:24px;box-shadow:0 4px 12px rgba(0,0,0,0.2);">${p.logoIcon ?? '🏢'}</div>
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong style="font-size:17px;">${p.name}</strong>
                <span class="tag good">${p.rating ?? 'A'}</span>
                <span class="tag">${p.reliability}% Reliable</span>
              </div>
              <div class="panel-sub">${p.specialty} · CV <b class="mono">${fmtMoney(p.cv ?? 0)}</b> · ${plots.length} Buildings (${totalLevels} total levels)</div>
            </div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-xs" data-action="browse-companies">← All Companies</button>
            <button class="btn btn-xs" data-action="close-modal">✕</button>
          </div>
        </div>
        <div class="modal-body" style="max-height:72vh;overflow-y:auto;display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
            <div style="flex:1;min-width:220px;">
              <div class="tiny" style="color:var(--text-1);margin-bottom:6px;line-height:1.45;">${p.bio ?? p.specialty}</div>
              <div style="display:flex;gap:4px;flex-wrap:wrap;">${(p.tags ?? []).map((t) => `<span class="tag">${t}</span>`).join('')}</div>
            </div>
            <div class="kpi-grid" style="min-width:200px;grid-template-columns:repeat(2,1fr);">
              <div class="kpi-tile"><span class="k">Buildings</span><span class="v mono">${plots.length}</span></div>
              <div class="kpi-tile"><span class="k">Total Lvls</span><span class="v mono">${totalLevels}</span></div>
            </div>
          </div>

          <div class="wiki-section" style="margin:0;">
            <div class="wiki-section-title">
              <span>Company Campus &amp; Buildings (${plots.length})</span>
              <span class="tiny muted">Click any building to inspect live status</span>
            </div>
            <div class="company-campus-grid">${plotCards}</div>
          </div>

          <div class="wiki-grid-2">
            <div class="wiki-section" style="margin:0;">
              <div class="wiki-section-title">Produces · Quick Buy</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">${makeDealBtns(produces, 'sell_to_player') || '<span class="tiny muted">Retail / support focused</span>'}</div>
            </div>

            <div class="wiki-section" style="margin:0;">
              <div class="wiki-section-title">Needs · Quick Sell</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">${makeDealBtns(needs, 'buy_from_player')}</div>
            </div>
          </div>

          ${(() => {
            const aiC = s.aiCompanies?.[p.id];
            if (!aiC) return '';
            const isLive = Boolean(s.aiSettings?.enabled && aiC.enabled && draft.aiServerConfigured);
            const execRows = (['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[]).map((role) => {
              const ex = aiC.executives[role];
              if (!ex) return '';
              const offer = Math.round(ex.dailySalary * 1.25);
              return `<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:4px 0;border-bottom:1px solid var(--border);">
                <span><b>${role}</b> · ${ex.name} (Lv.${ex.skill}, ${fmtMoney(ex.dailySalary)}/d)</span>
                <button class="btn btn-xs btn-amber" ${s.executives[role] ? 'disabled title="Dismiss your current executive first"' : ''} data-action="poach-exec" data-partner="${p.id}" data-role="${role}" data-salary="${offer}">Poach ${fmtMoney(offer)}/d</button>
              </div>`;
            }).join('');
            const logRows = aiC.decisionLog.slice(0, 8).map((l) => `
              <div style="font-size:11px;padding:4px 6px;border-left:3px solid ${l.ok ? 'var(--simco-green)' : 'var(--danger-bg)'};background:var(--card-bg);margin-bottom:4px;">
                <div style="display:flex;justify-content:space-between;"><b>${esc(l.action)}</b><span class="mono muted">${esc(l.brain)} · D${l.day} ${String(l.hour).padStart(2, '0')}h</span></div>
                <div class="muted">${esc(l.rationale)}</div>
              </div>
            `).join('');
            return `
              <div class="wiki-section" style="margin:0;">
                <div class="wiki-section-title" style="flex-wrap:wrap;gap:6px;">
                  <span>AI Executive Intelligence <span class="tag ${aiC.lastStatus === 'thinking' ? 'warn' : aiC.lastStatus === 'error' ? 'bad' : isLive ? 'good' : ''}"${aiC.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : ''}>${aiC.lastStatus === 'thinking' ? 'Thinking...' : aiC.lastStatus === 'error' ? 'AI Error' : isLive ? 'AI Live' : 'Heuristic'}</span></span>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span class="tiny mono">Trust: <b>${aiC.memory.playerTrust}</b> · AI CV: <b>${fmtMoney(getAiCompanyValue(s, aiC))}</b></span>
                    <button class="btn btn-xs btn-primary" data-action="test-ai-plan" data-partner="${p.id}">Run AI Plan Now (Test)</button>
                  </div>
                </div>
                <div class="tiny" style="margin-bottom:6px;"><b>Current Goal:</b> ${esc(aiC.memory.currentGoal)}</div>
                ${execRows ? `<div style="margin-bottom:8px;">${execRows}</div>` : ''}
                <button class="btn btn-xs" data-action="toggle-ai-log" style="margin-bottom:6px;">${draft.showAiLogInProfile ? 'Hide' : 'Show'} AI Decision Log (${aiC.decisionLog.length})</button>
                ${draft.showAiLogInProfile ? (logRows || '<div class="tiny muted">No AI decisions logged yet.</div>') : ''}
              </div>
            `;
          })()}
        </div>
        <div class="modal-footer">
          <button class="btn btn-amber" data-action="view-company" data-partner="${p.id}">Visit Live Campus</button>
          <button class="btn" data-action="open-partner-dm" data-partner="${p.id}">Send Message</button>
          <button class="btn btn-primary" data-action="quick-contract-partner" data-partner="${p.id}">Open in Contracts</button>
          <button class="btn" data-action="close-modal">Close</button>
        </div>
      </div>
    `;
    return;
  }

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
            <input type="text" maxlength="28" value="${esc(draft.renameValue)}" data-draft="renameValue" />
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

  if (m.kind === 'move') {
    const srcPlot = s.plots[m.plotIndex];
    const srcDef = srcPlot?.buildingType ? BUILDINGS[srcPlot.buildingType] : undefined;
    const srcLabel = srcPlot?.customName || srcDef?.name || 'Building';
    const slotsHtml = s.plots
      .slice(0, s.unlockedSlots)
      .map((p, i) => {
        if (i === m.plotIndex) return '';
        const tDef = p.buildingType ? BUILDINGS[p.buildingType] : undefined;
        const isEmpty = !p.buildingType || !tDef;
        const targetLabel = isEmpty ? 'Empty Slot' : `${p.customName || tDef.name} (Lv.${p.level})`;
        return `
          <button class="btn" data-action="confirm-move" data-from="${m.plotIndex}" data-to="${i}" style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;text-align:left;">
            <span><strong>Slot #${i + 1}</strong> · ${esc(targetLabel)}</span>
            <span class="tag ${isEmpty ? 'good' : 'warn'}" style="font-size:10px;">${isEmpty ? 'MOVE HERE' : 'SWAP'}</span>
          </button>
        `;
      })
      .filter(Boolean)
      .join('');
    el.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true">
        <div class="modal-header">
          <strong>Move ${esc(srcLabel)} (Slot #${m.plotIndex + 1})</strong>
          <button class="btn btn-xs" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          <div class="tiny muted" style="margin-bottom:8px;">Choose a destination slot. Selecting an occupied slot swaps the two buildings cleanly (active jobs and auction listings move with them).</div>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto;">
            ${slotsHtml || `<div class="tiny muted">No other unlocked slots available.</div>`}
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Cancel</button>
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
  if (isMobileMode(s)) {
    el.innerHTML = renderMobileConstructionModalHtml(s, m);
    return;
  }
  const targetLvl = m.targetLevel ?? 1;
  const bd = getConstructionBreakdown(s, btype, targetLvl);
  const hasAll = bd.missingCostUsd <= 0;
  const canBuyMissing = hasEnoughCash(s, bd.missingCostUsd);

  const matRows = bd.missingItems
    .map(
      (mi) => `
      <tr style="${mi.missing > 0 ? 'color:#c9302c;font-weight:700;' : ''}">
        <td>
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <strong class="mono">x${mi.need.toLocaleString()}</strong>
            <img src="${getItemArtworkUrl(mi.itemId)}" style="width:20px;height:20px;object-fit:contain;" loading="lazy" decoding="async" />
            <span>${mi.name}</span>
          </span>
        </td>
        <td>${mi.have.toLocaleString()}</td>
        <td>${mi.missing > 0 ? `${mi.missing.toLocaleString()} (${fmtMoney(mi.estCost)})` : '0'}</td>
      </tr>
    `
    )
    .join('');

  const warehouseSourcingUsd = Math.max(0, round2(bd.marketCostUsd - bd.missingCostUsd));
  const actionLabel = m.isUpgrade ? 'UPGRADE NOW' : 'BUILD NOW';
  const curLvl = s.plots[m.plotIndex]?.level ?? 1;
  const prodIncreasePct = m.isUpgrade ? Math.round((1 / Math.max(1, curLvl)) * 100) : 100;
  const moreWorkers = Math.max(10, Math.round((def.wagePerHr ?? 100)));

  el.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true" style="background:var(--well-bg);">
      <div class="modal-header" style="justify-content:center;position:relative;background:var(--well-bg);">
        <strong style="font-size:16px;">${m.isUpgrade ? `Upgrade building (${def.name} → Lv.${targetLvl})` : `Build ${def.name} (Plot #${m.plotIndex + 1})`}</strong>
        <button class="btn btn-xs" style="position:absolute;right:12px;top:10px;border:none;background:transparent;font-size:16px;" data-action="close-modal">✕</button>
      </div>
      <div class="modal-body" style="padding:14px 18px;">
        <div style="text-align:center;">
          <div style="font-size:14px;">${m.isUpgrade ? 'Production increase by' : 'New facility level'} <strong>${m.isUpgrade ? `${prodIncreasePct}%` : `Level 1`}</strong></div>
          <div style="font-size:12px;color:var(--text-1);margin-top:2px;">downtime <strong>${fmtShortHm(bd.buildDurationHours)}</strong> · Base wage ${fmtMoney(bd.hourlyWage)}/h · +${moreWorkers} workers</div>
        </div>

        <table class="simco-bom-table">
          <thead>
            <tr><th>Required</th><th>Warehouse</th><th>Exchange</th></tr>
          </thead>
          <tbody>
            ${matRows}
          </tbody>
        </table>

        <div style="border-top:1px solid var(--border-strong);padding-top:8px;">
          <div class="simco-summary-row"><span>Exchange purchase cost</span><strong class="mono">${fmtMoney(bd.missingCostUsd)}</strong></div>
          <div class="simco-summary-row"><span>Sourcing cost of warehouse resources</span><strong class="mono">${fmtMoney(warehouseSourcingUsd)}</strong></div>
          <div class="simco-summary-row" style="border-top:1px solid var(--border);margin-top:4px;padding-top:4px;"><span>Total build value</span><strong class="mono">${fmtMoney(bd.marketCostUsd)}</strong></div>
          <div class="simco-summary-row"><span>Reference value</span><strong class="mono">(-) ${fmtMoney(bd.targetReferenceValueUsd)}</strong></div>
          <div class="simco-summary-row"><span>Cost inflation (savings)</span><strong class="mono ${bd.refDeltaUsd <= 0 ? 'pos' : 'neg'}">${fmtMoney(bd.refDeltaUsd)}</strong></div>
        </div>
      </div>
      <div class="modal-footer" style="background:var(--well-bg);flex-direction:column;align-items:flex-end;gap:6px;">
        <div class="simco-modal-actions">
          ${
            !hasAll
              ? `<button class="btn" ${canBuyMissing ? '' : 'disabled'} data-action="confirm-build" data-buy-missing="1" style="min-width:170px;">⇄ BUY MISSING (${fmtMoney(bd.missingCostUsd)}) &amp; ${actionLabel}</button>`
              : `<button class="btn btn-success" data-action="confirm-build" data-buy-missing="0" style="min-width:170px;">${actionLabel}</button>`
          }
          <button class="simco-changed-mind" data-action="close-modal">I changed my mind</button>
        </div>
      </div>
    </div>
  `;
}

function computeNonMapWorkspaceKey(s: GameState, draft: UiDraft): string {
  const devFlag = s.devMode ? 1 : 0;
  const mob = isMobileMode(s) ? 'M' : 'D';
  switch (s.selectedTab) {
    case 'warehouse': {
      const whColKey = Object.entries(draft.whCollapsedCats ?? {})
        .filter(([, v]) => v)
        .map(([k]) => k)
        .sort()
        .join(',');
      return `${mob}:wh:${draft.mobileWarehouseSubTab}:${draft.mobileContractSort}:${whColKey}:${s.contracts.length}:${s.contractHistory.length}:${draft.whCategory}:${draft.whSearch}:${draft.whShowAll ? 1 : 0}:${draft.whShowBlockedOnly ? 1 : 0}:${draft.whSelectedKey ?? ''}:${draft.whSellQty}:${draft.whSellPrice}:${s.inventory.map((l) => `${l.itemId}:${l.quality}:${Math.floor(l.qty)}:${l.isBlocked ? 1 : 0}:${l.isLocked ? 1 : 0}:${l.displayOnProfile ? 1 : 0}`).join(',')}:${s.exchangeOrders.filter((o) => o.status === 'OPEN').length}:${Math.floor(s.cash / 50)}`;
    }
    case 'market': {
      // IMPORTANT: exclude volatile prices and mobileMarketQty from structural key so scrolling/typing never teleports or drops focus!
      const aucKey = mob
        ? `${draft.mobAuctionTab}:${draft.mobAuctionFilterOpen ? 1 : 0}:${draft.mobAuctionFilterType}:${draft.mobAuctionBookmarks.join(',')}:${draft.mobAuctionBidOpenId ?? ''}:${(s.auctions ?? []).map((a) => `${a.id}:${a.playerSealedBidUsd ?? 0}:${a.bidCount ?? 0}`).join(',')}:${Math.floor(s.totalHours * 60)}`
        : '';
      const bondKey = mob
        ? `${draft.mobBondRatingFilters.join(',')}:${draft.mobBondSort}:${(s.bondMarketListings ?? []).length}`
        : '';
      const govKey = mob
        ? `${(s.govOrders ?? []).map((g) => `${g.id}:${g.status}:${g.playerCommitted ? 1 : 0}`).join(',')}:${Math.floor(s.totalHours * 60)}`
        : '';
      return `${mob}:mkt:${draft.mobileMarketSubTab}:${draft.mobileMarketItemOpen ? 1 : 0}:${draft.mobileMarketSide}:${draft.mobileMarketShowChart ? 1 : 0}:${draft.mobileChartRes}:${draft.mobileChartQuality}:${draft.recentMarketItems.join(',')}:${bondKey}:${govKey}:${aucKey}:${draft.marketViewMode}:${draft.marketCategory}:${draft.marketSearch}:${s.selectedMarketItem}:${s.selectedMarketQuality}:${draft.marketQty}:${s.playerLevel}:${devFlag}:${s.exchangeOrders.filter((o) => o.status === 'OPEN').length}:${Math.floor(s.cash / 25)}:${Math.floor(getLotQty(s, s.selectedMarketItem, s.selectedMarketQuality))}:${isInventoryLocked(s, s.selectedMarketItem, s.selectedMarketQuality) ? 1 : 0}:${(s.priceAlerts ?? []).map((a) => `${a.id}:${a.enabled ? 1 : 0}`).join(',')}:${draft.priceAlertCond}:${draft.priceAlertPrice}:${s.simBoosts ?? 0}`;
    }
    case 'hq': {
      const totalPatents = Object.values(s.patents).reduce((a, b) => a + b, 0);
      const txExpKey = Object.entries(draft.expandedTxIds ?? {})
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}:${v ? 1 : 0}`)
        .join(',');
      return `${mob}:hq:${s.selectedHqSubTab}:${s.economyPhase}:${s.realm}:${s.theme}:${devFlag}:${s.playerLevel}:${Math.floor(s.playerXp)}:${totalPatents}:${s.activeResearch ? `${s.activeResearch.itemId}:${Math.floor(s.activeResearch.hoursElapsed)}` : 'none'}:${draft.rdCategory}:${draft.rdSearch}:${s.issuedBonds.length}:${s.purchasedBonds.length}:${(s.bondMarketListings ?? []).length}:${draft.hqBondsSoldSort}:${draft.hqBondsOwnedSort}:${draft.displayedAchievementKey ?? ''}:${draft.bondCustomPrincipal}:${draft.bondCustomRatePct}:${draft.bondCustomMaturityDays}:${draft.txFilterCategory}:${draft.txSearch}:${(s.transactions ?? []).length}:${(s.statementHistory ?? []).length}:${txExpKey}:${Math.floor(s.cash / 50)}:${s.day}:${draft.accountingDiffMode}:${draft.timelineScrubIdx}:${(s.timelineSnapshots ?? []).length}:${s.simBoostCashToday ?? 0}`;
    }
    case 'contracts':
      return `${mob}:ctr:${s.contracts.length}:${s.contracts.map((c) => c.id).join(',')}:${s.contractHistory.length}:${(s.contractTemplates ?? []).length}:${(s.standingOrders ?? []).map((o) => `${o.id}:${o.enabled ? 1 : 0}`).join(',')}:${draft.standingOrderQty}:${draft.standingOrderPrice}:${draft.contractPartner}:${draft.contractDirection}:${draft.contractItem}:${draft.contractQuality}:${draft.contractQty}:${draft.contractPrice}:${Math.floor(s.cash / 50)}`;
    case 'executives':
      return `${mob}:exec:${devFlag}:${s.execCompetingOffer ? s.execCompetingOffer.role : 'none'}:${s.extraStaffSlots}:${s.apprentices.map((a) => `${a.id}:${a.skill}:${a.trainingsUsed ?? 0}`).join(',')}:${Object.values(s.executives).map((e) => (e ? `${e.id}:${e.skill}:${e.trainingsUsed ?? 0}:${Math.floor(e.trainingHoursLeft ?? 0)}:${e.onStrike ? 1 : 0}` : '0')).join(',')}:${s.candidates.map((c) => c.id).join(',')}:${Math.floor(s.cash / 100)}`;
    case 'encyclopedia':
      return `${mob}:enc:${draft.encMode}:${draft.encMiscView}:${s.roster200Seed ?? 0}:${draft.rosterSelectedCompanyId ?? ''}:${draft.encCategory}:${draft.encSearch}:${draft.rosterSearch}:${draft.rosterTagFilter}:${draft.rosterTagSide}:${draft.rosterSpecialtyFilter}:${draft.encSelectedType ?? ''}:${draft.encSelectedId ?? ''}:${draft.encHistoryIdx}:${draft.encCalcLevel}:${draft.encCalcQuality}:${draft.encCalcRobots ? 1 : 0}:${draft.encCalcSourceMode}:${draft.encCalcChannel}:${draft.encCalcSpeedBonusPct ?? 'auto'}:${draft.encCalcAoPct ?? 'auto'}:${draft.encShowPriceChart ? 1 : 0}:${s.inventory.length}:${Math.floor(s.cash / 100)}`;
    case 'library':
      return `lib:${draft.librarySelectedGuide}:${(s.newspaperArchive ?? []).length}`;
    case 'auctions':
      return `${mob}:auc:${draft.mobAuctionTab}:${draft.mobAuctionFilterOpen ? 1 : 0}:${draft.mobAuctionFilterType}:${draft.mobAuctionBookmarks.join(',')}:${draft.mobAuctionBidOpenId ?? ''}:${s.playerLevel}:${Math.floor(s.totalHours * 60)}:${(s.auctions ?? []).map((a) => `${a.id}:${a.bidCount ?? 0}:${a.playerSealedBidUsd ?? 0}:${a.aiSealedBids?.length ?? 0}`).join(',')}:${Object.keys(s.similarAuctionUnlocks ?? {}).map((k) => `${k}:${(s.similarAuctionUnlocks?.[k] ?? 0) > s.totalHours ? 1 : 0}`).join(',')}:${(s.repositionQueue ?? []).length}:${(s.govOrders ?? []).map((g) => `${g.id}:${g.status}:${g.playerCommitted ? 1 : 0}`).join(',')}:${Math.floor(s.cash / 100)}`;
    case 'profile':
      return `prof:${s.companyName}:${s.companyBio}:${s.companyLogoIcon}:${s.companyLogoColor}:${(s.companyTags ?? []).join(',')}:${s.inventory.filter((l) => l.displayOnProfile).length}:${(s.certificates ?? []).length}:${(s.collectibles ?? []).length}:${s.aiSettings?.enabled ? 1 : 0}:${s.aiSettings?.useFastTriage !== false ? 1 : 0}:${s.aiSettings?.plannerModel ?? ''}:${s.aiSettings?.fallbackModel ?? ''}:${s.aiSettings?.thinkingLevel ?? ''}:${s.aiSettings?.dmThinkingLevel ?? ''}:${s.aiSettings?.callsToday ?? 0}:${draft.aiServerConfigured ? 1 : 0}:${Object.values(s.aiCompanies ?? {}).map((c) => `${c.id}:${c.enabled ? 1 : 0}:${c.lastStatus ?? ''}`).join(',')}:${Math.floor(getCompanyValue(s) / 500)}`;
    case 'chat': {
      const rrSig = Object.entries(draft.roomRouteDiagnostics ?? {})
        .map(([id, d]) => `${id}:${d.status}:${d.yesCompanies.length}:${d.lastSpokeUpdated ? 1 : 0}:${draft.roomRouteExpanded[id] !== false ? 1 : 0}:${draft.roomRouteNoExpanded[id] ? 1 : 0}`)
        .join(',');
      return `chat:${draft.selectedChatChannel}:${draft.selectedPartnerId ?? ''}:${s.newsFeed.length}:${(s.chatMessages ?? []).length}:${(s.partnerMessages ?? []).length}:${s.notificationsRead}:${draft.roomRouteUpdateLastSpoke ? 1 : 0}:${rrSig}:${Object.values(s.aiCompanies ?? {}).map((c) => `${c.id}:${c.lastStatus ?? ''}:${c.lastInsight?.timestampMs ?? 0}`).join(',')}`;
    }
    case 'simulator':
      return `sim:${JSON.stringify(draft.simulator ?? {})}:${(s.simSavedScenarios ?? []).length}:${s.playerLevel}:${Math.floor(s.cash / 100)}`;
    case 'settings':
      return `set:${JSON.stringify(s.settings ?? {})}:${s.theme}`;
    case 'ai_lab': {
      const l = draft.aiLab;
      const coDecSig = Object.values(s.aiCompanies ?? {})
        .map((c) => `${c.id}:${c.decisionLog?.length ?? 0}:${c.decisionLog?.[0]?.timestampMs ?? 0}`)
        .join(',');
      return `${mob}:ailab:${l.status?.configured ? 1 : 0}:${l.status?.keyMask ?? ''}:${l.lastSmokeTest?.ok ?? 'n'}:${l.mode}:${l.dmRouteMode}:${l.dmMessage}:${l.condition}:${l.partnerId}:${l.plannerModel}:${l.fallbackModel}:${l.thinkingLevel}:${l.economyOverride}:${l.dryRun ? 1 : 0}:${l.includeTools ? 1 : 0}:${l.preferFallback ? 1 : 0}:${l.promptDirty ? 1 : 0}:${l.promptViewMode}:${l.running ? 1 : 0}:${l.statusMessage}:${l.selectedRunId ?? ''}:${l.runs.length}:${l.selectedBatchTraceId ?? ''}:${l.batchTraces.length}:${l.batchTraces[0]?.id ?? ''}:${l.dmTranscript.length}:${l.showAllToolsTable ? 1 : 0}:${l.showToolsJson ? 1 : 0}:${l.showRawJson ? 1 : 0}:${s.aiSettings?.callsToday ?? 0}:${coDecSig}`;
    }
    case 'exchange_lab': {
      const ex = draft.exchangeLab;
      const lex = hasLiveExchangeState(s) ? getLiveExchangeState(s) : null;
      const qVis = ensureChartVisibleQualities(ex).map((v) => (v ? '1' : '0')).join('');
      const coEvLen = lex?.companyMap[ex.selectedCompanyId]?.eventLog.length ?? 0;
      return `${mob}:exlab:${ex.activeView}:${ex.selectedItemId}:${ex.selectedQuality}:${ex.chartRangeHours}:${qVis}:${ex.selectedCompanyId}:${ex.companySearch}:${ex.companyEventTypeFilter}:${ex.companyEventSearch}:${coEvLen}:${ex.logTypeFilter}:${ex.logItemFilter}:${ex.logCompanyFilter}:${ex.confirmResetOpen ? 1 : 0}:${ex.lastResult?.summary ?? ''}:${lex ? `${lex.simHour}:${lex.nextLogSeq}:${lex.liveExchangeLog.length}:${lex.nextOrderSeq}` : 'init'}:${s.exchangeOrders.filter((o) => o.status === 'OPEN').length}`;
    }
    default:
      return '';
  }
}

function updateMarketPricesInPlace(el: HTMLElement, s: GameState): void {
  el.querySelectorAll<HTMLElement>('[data-mkt-price]').forEach((cell) => {
    const id = cell.dataset.mktPrice;
    if (!id || !s.market[id]) return;
    const m = s.market[id];
    cell.textContent = fmtMoney(m.price);
    const chgCell = el.querySelector<HTMLElement>(`[data-mkt-chg="${id}"]`);
    if (chgCell) {
      const chg = ((m.price - m.prevPrice) / Math.max(0.01, m.prevPrice)) * 100;
      chgCell.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%`;
      chgCell.className = `mono ${chg >= 0 ? 'pos' : 'neg'}`;
    }
    const ownedCell = el.querySelector<HTMLElement>(`[data-mkt-owned="${id}"]`);
    if (ownedCell) {
      ownedCell.textContent = `${Math.floor(getStockQty(s, id, 0))}`;
    }
  });
}

export function buildCompetitorViewState(s: GameState, partnerId: string, selectedPlot = 0): GameState {
  const p = PARTNERS.find((x) => x.id === partnerId) ?? PARTNERS[0];
  const aiC = s.aiCompanies?.[p.id];
  const fallbackPlots: PlotState[] = Array.from({ length: 12 }, (_, idx) => {
    const bp = p.builtPlots?.[idx];
    if (!bp || !BUILDINGS[bp.buildingType]) {
      return {
        index: idx,
        buildingType: null,
        level: 0,
        production: null,
        productionQueue: [],
        retail: null,
        construction: null,
        hasRobots: false,
        robotsInstalled: false,
        abundance: null,
      };
    }
    const bdef = BUILDINGS[bp.buildingType];
    const hasRob = bp.level >= 5;
    return {
      index: idx,
      buildingType: bp.buildingType,
      level: bp.level,
      hasRobots: hasRob,
      robotsInstalled: hasRob,
      abundance: typeof bp.abundancePct === 'number' ? Math.max(0.1, Math.min(1, bp.abundancePct / 100)) : bdef.hasAbundance ? 0.8 : null,
      construction: null,
      production:
        bp.itemId && !bdef.isRetail
          ? {
              recipeId: bp.itemId,
              outputId: bp.itemId,
              quality: 0,
              batchesTotal: 100,
              batchesDone: 45,
              hoursElapsed: 0.45,
              hoursPerBatch: 0.01,
              unitCostEstimate: getSpotPrice(s, bp.itemId, 0) * 0.72,
            }
          : null,
      productionQueue: [],
      retail:
        bp.itemId && bdef.isRetail
          ? {
              itemId: bp.itemId,
              quality: 0,
              qtyRemaining: 38,
              qtySold: 22,
              unitPrice: getSpotPrice(s, bp.itemId, 0) * 1.15,
              progress: 0.37,
            }
          : null,
    };
  });
  const basePlots: PlotState[] = aiC ? [...aiC.plots] : fallbackPlots;
  while (basePlots.length < 12) {
    basePlots.push({
      index: basePlots.length,
      buildingType: null,
      level: 0,
      production: null,
      productionQueue: [],
      retail: null,
      construction: null,
      hasRobots: false,
      robotsInstalled: false,
      abundance: null,
    });
  }
  return {
    ...s,
    companyName: p.name,
    companyBio: p.bio ?? p.specialty,
    companyLogoIcon: p.logoIcon ?? '🏢',
    companyLogoColor: p.logoColor ?? '#2f7bb5',
    companyTags: p.tags ?? [],
    cash: aiC?.cash ?? Math.round((p.cv ?? 120_000) * 0.22),
    playerLevel: aiC?.playerLevel ?? Math.max(3, Math.round((p.cv ?? 120_000) / 80_000)),
    plots: basePlots,
    selectedPlot: Math.max(0, Math.min(Math.max(0, basePlots.length - 1), selectedPlot)),
    inventory: aiC?.inventory ?? [],
    executives: aiC?.executives ?? { COO: null, CFO: null, CMO: null, CTO: null },
  };
}

function renderCompetitorInspector(s: GameState, view: GameState, p: (typeof PARTNERS)[number]): string {
  const plotIdx = Math.max(0, Math.min(Math.max(0, view.plots.length - 1), view.selectedPlot));
  const plot = view.plots[plotIdx];
  if (!plot || !plot.buildingType) {
    return `
      <aside class="panel inspector-panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Plot #${plotIdx + 1} — Empty Lot</div>
            <div class="panel-sub">${p.name} has not constructed a facility here yet</div>
          </div>
          <span class="q-badge">Read-Only</span>
        </div>
        <div class="sub-card" style="padding:14px;text-align:center;">
          <div class="muted" style="margin-bottom:8px;">Select another plot on ${p.name}'s campus map to inspect its building, level, and active production.</div>
          <button class="btn btn-xs btn-primary" data-action="quick-contract-partner" data-partner="${p.id}">Open in Contracts</button>
        </div>
      </aside>
    `;
  }
  const def = BUILDINGS[plot.buildingType];
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const tier = plot.level >= 15 ? 6 : plot.level >= 10 ? 5 : plot.level >= 6 ? 4 : plot.level >= 3 ? 3 : plot.level >= 2 ? 2 : 1;
  const prod = plot.production;
  const ret = plot.retail;
  const cons = plot.construction;
  const activeItem = prod?.outputId ?? prod?.recipeId ?? ret?.itemId ?? null;
  const itemDef = activeItem ? RESOURCES[activeItem] : undefined;
  const hasRob = Boolean(plot.hasRobots || plot.robotsInstalled);
  const robotLabel = plot.hasRobots
    ? `Robots (${plot.robotsCount ?? getRequiredRobotsCount(plot.buildingType, plot.level)}× Q${plot.robotsQuality ?? getMinRobotQuality(plot.level)}, -3% wages)`
    : plot.robotInstall
    ? 'Installing Robots'
    : 'No Robots';
  const hourlyWage = Math.round(
    AVERAGE_SALARY * (def?.salaryModifier ?? 1) * Math.max(1, plot.level) * (plot.hasRobots ? 0.97 : 1)
  );
  const statusPill = cons
    ? cons.kind
    : prod
    ? 'producing'
    : ret
    ? 'selling'
    : 'idle';

  const consTotalHrs = cons ? Math.max(0.01, cons.hoursTotal) : 1;
  const consElapsedHrs = cons ? Math.min(consTotalHrs, Math.max(0, cons.hoursElapsed)) : 0;
  const consRemHrs = Math.max(0, consTotalHrs - consElapsedHrs);

  const prodTotalHrs = prod ? Math.max(0.01, prod.batchesTotal * prod.hoursPerBatch) : 1;
  const prodElapsedHrs = prod ? Math.min(prodTotalHrs, Math.max(0, prod.batchesDone * prod.hoursPerBatch + prod.hoursElapsed)) : 0;
  const prodRemHrs = Math.max(0, prodTotalHrs - prodElapsedHrs);
  const prodRecipe = prod && def ? def.recipes.find((r) => r.id === prod.recipeId || r.outputId === prod.outputId) : undefined;
  const prodTotalUnits = prod
    ? Math.max(1, Math.round(prod.targetUnits ?? (prodRecipe?.outputQty ?? 1) * prod.batchesTotal))
    : 0;
  const prodDoneUnits = prod
    ? Math.min(prodTotalUnits, Math.round(prodTotalUnits * (prodElapsedHrs / prodTotalHrs)))
    : 0;
  const prodRatePerHr = prod && prodTotalHrs > 0 ? prodTotalUnits / prodTotalHrs : 0;

  const retTotalQty = ret ? Math.max(1, ret.qtySold + ret.qtyRemaining) : 1;
  const retRatePerHr = ret
    ? Math.max(0.05, estimateRetailUnitsPerHour(s, Math.max(1, plot.level), ret.itemId, ret.quality, ret.unitPrice))
    : 0;
  const retRemHrs = ret ? Math.max(0, ret.qtyRemaining / retRatePerHr) : 0;

  const pct = cons
    ? Math.min(100, (consElapsedHrs / consTotalHrs) * 100)
    : prod
    ? Math.min(100, (prodElapsedHrs / prodTotalHrs) * 100)
    : ret
    ? Math.min(100, (ret.qtySold / retTotalQty) * 100)
    : 0;

  return `
    <aside class="panel inspector-panel">
      <div class="panel-header">
        <div class="item-cell">
          <img src="${getBuildingArtworkUrl(plot.buildingType, tier)}" alt="${def?.name ?? plot.buildingType}" style="width:48px;height:48px;object-fit:contain;border-radius:6px;background:var(--well-bg);padding:2px;" loading="lazy" decoding="async" />
          <div>
            <div class="panel-title">${esc(plot.customName || def?.name || plot.buildingType)} <span class="status-pill ${statusPill}" style="vertical-align:middle;">${statusPill}</span></div>
            <div class="panel-sub">Plot #${plotIdx + 1} · Level <b class="mono">${plot.level}</b> (${roman[tier - 1]})</div>
          </div>
        </div>
        <span class="q-badge">Live AI</span>
      </div>

      <div class="sub-card" style="font-size:12px;display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;justify-content:space-between;"><span>Hourly Wage</span><strong class="mono">${fmtMoney(hourlyWage)}/h</strong></div>
        <div style="display:flex;justify-content:space-between;"><span>Automation</span><strong class="mono">${hasRob ? '🤖 ' : ''}${robotLabel}</strong></div>
        ${typeof plot.abundance === 'number' ? `<div style="display:flex;justify-content:space-between;"><span>Resource Abundance</span><strong class="mono" style="color:var(--simco-amber);">${(plot.abundance * 100).toFixed(1)}%</strong></div>` : ''}
      </div>

      <div class="sub-card highlight">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-2);margin-bottom:6px;">Current Activity</div>
        ${
          cons
            ? `<div style="font-weight:700;">${cons.kind === 'building' ? 'Constructing' : 'Upgrading'} → Level ${cons.targetLevel}</div>
               <div class="progress-bar" style="margin-top:6px;"><div class="progress-fill" style="width:${pct.toFixed(1)}%;"></div></div>
               <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:6px;">
                 <span class="mono">${pct.toFixed(1)}% (${fmtShortHm(consElapsedHrs)} / ${fmtShortHm(consTotalHrs)})</span>
                 <strong class="mono" style="color:var(--primary-blue);">${fmtShortHm(consRemHrs)} left</strong>
               </div>`
            : prod
            ? `<div style="display:flex;align-items:center;gap:8px;font-weight:700;">
                 ${itemDef ? `<img src="${getItemArtworkUrl(prod.outputId)}" style="width:26px;height:26px;object-fit:contain;" />` : ''}
                 <div>
                   <div>Producing ${itemDef?.name ?? prod.outputId}${itemSupportsQuality(prod.outputId) ? ` <span class="q-badge q${prod.quality}">Q${prod.quality}</span>` : ''}</div>
                   <div class="tiny muted mono">${prodTotalUnits.toLocaleString()} units total · ${prodRatePerHr.toFixed(1)} u/hr</div>
                 </div>
               </div>
               <div class="progress-bar" style="margin-top:8px;"><div class="progress-fill" style="width:${pct.toFixed(1)}%;"></div></div>
               <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:6px;">
                 <span class="mono">${prodDoneUnits.toLocaleString()} / ${prodTotalUnits.toLocaleString()} (${pct.toFixed(1)}%)</span>
                 <strong class="mono" style="color:var(--primary-blue);">${fmtShortHm(prodRemHrs)} left</strong>
               </div>
               <div class="tiny muted mono" style="margin-top:4px;">Elapsed: ${fmtShortHm(prodElapsedHrs)} / ${fmtShortHm(prodTotalHrs)} · Est. unit cost: ${fmtMoney(prod.unitCostEstimate ?? 0)}</div>`
            : ret
            ? `<div style="display:flex;align-items:center;gap:8px;font-weight:700;">
                 ${itemDef ? `<img src="${getItemArtworkUrl(ret.itemId)}" style="width:26px;height:26px;object-fit:contain;" />` : ''}
                 <div>
                   <div>Retailing ${itemDef?.name ?? ret.itemId}${itemSupportsQuality(ret.itemId) ? ` <span class="q-badge q${ret.quality}">Q${ret.quality}</span>` : ''}</div>
                   <div class="tiny muted mono">Price: ${fmtMoney(ret.unitPrice)}/u · ~${retRatePerHr.toFixed(1)} u/hr</div>
                 </div>
               </div>
               <div class="progress-bar" style="margin-top:8px;"><div class="progress-fill" style="width:${pct.toFixed(1)}%;"></div></div>
               <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:6px;">
                 <span class="mono">Sold ${Math.floor(ret.qtySold).toLocaleString()} / ${Math.floor(retTotalQty).toLocaleString()} (${pct.toFixed(1)}%)</span>
                 <strong class="mono" style="color:var(--primary-blue);">${fmtShortHm(retRemHrs)} left</strong>
               </div>
               <div class="tiny muted mono" style="margin-top:4px;">Remaining stock: ${Math.floor(ret.qtyRemaining).toLocaleString()} units</div>`
            : `<div class="muted" style="font-size:13px;">${def?.isRetail ? 'Idle retail store — awaiting restock' : def?.recipes.length ? 'Idle — awaiting next production order' : 'Support / HQ Facility'}</div>`
        }
      </div>

      ${(plot.productionQueue?.length ?? 0) > 0 ? `
        <div class="sub-card">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--text-2);margin-bottom:5px;">Queued Jobs (${plot.productionQueue!.length})</div>
          ${plot.productionQueue!.map((q, qi) => {
            const qHrs = Math.max(0.01, q.batchesTotal * q.hoursPerBatch);
            const qDef = RESOURCES[q.outputId];
            return `<div class="tiny" style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px solid var(--border);gap:6px;">
              <span style="display:inline-flex;align-items:center;gap:4px;">
                ${qDef ? `<img src="${getItemArtworkUrl(q.outputId)}" style="width:14px;height:14px;object-fit:contain;" />` : ''}
                <b>#${qi + 1}</b> ${qDef?.name ?? q.outputId}${itemSupportsQuality(q.outputId) ? ` <span class="q-badge q${q.quality}">Q${q.quality}</span>` : ''}
              </span>
              <span class="mono">${Math.floor(q.targetUnits ?? q.batchesTotal).toLocaleString()}u · ${fmtShortHm(qHrs)}</span>
            </div>`;
          }).join('')}
        </div>
      ` : ''}

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        <button class="btn btn-xs" data-action="enc-open-building" data-building="${plot.buildingType}">Open in Wiki</button>
        ${activeItem ? `<button class="btn btn-xs btn-primary" data-action="company-quick-deal" data-partner="${p.id}" data-dir="sell_to_player" data-item="${activeItem}">Buy ${itemDef?.name ?? activeItem}</button>` : ''}
        <button class="btn btn-xs" data-action="quick-contract-partner" data-partner="${p.id}">Send Contract</button>
      </div>
    </aside>
  `;
}

function renderCompetitorMirrorWorkspace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  const mob = isMobileMode(s);
  el.classList.remove('mob-non-map', 'mob-shell-locked');
  el.classList.toggle('mob-mirror-view', mob);
  lastScrollContextKey = '';
  const pid = draft.viewingCompanyId!;
  const p = PARTNERS.find((x) => x.id === pid) ?? PARTNERS[0];
  const aiC = s.aiCompanies?.[p.id];
  const view = buildCompetitorViewState(s, p.id, draft.viewingCompanyPlot);
  const cv = aiC ? getAiCompanyValue(s, aiC) : (p.cv ?? 0);
  const isLive = Boolean(s.aiSettings?.enabled && aiC?.enabled && draft.aiServerConfigured);
  const builtPlots = view.plots.filter((pl) => Boolean(pl.buildingType));
  const totalLevels = builtPlots.reduce((acc, pl) => acc + pl.level, 0);
  const tab = draft.viewingCompanyTab;

  const headerBar = `
    <div class="panel" style="margin-bottom:10px;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;background:linear-gradient(135deg, var(--card-bg), var(--well-bg));">
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="width:42px;height:42px;border-radius:10px;background:${p.logoColor ?? '#2f7bb5'};display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 3px 10px rgba(0,0,0,0.2);">${p.logoIcon ?? '🏢'}</div>
        <div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:16px;">${p.name}</strong>
            <span class="tag good">${p.rating ?? 'A'}</span>
            <span class="tag ${aiC?.lastStatus === 'thinking' ? 'warn' : aiC?.lastStatus === 'error' ? 'bad' : isLive ? 'good' : ''}"${aiC?.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : ''}>${aiC?.lastStatus === 'thinking' ? 'Thinking...' : aiC?.lastStatus === 'error' ? 'AI Error' : isLive ? 'AI Live' : 'Heuristic'}</span>
            <span class="tag">Viewing Rival Campus</span>
          </div>
          <div class="panel-sub">${p.specialty} · CV <b class="mono">${fmtMoney(cv)}</b> · ${builtPlots.length} Buildings (${totalLevels} total levels)</div>
        </div>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-xs ${tab === 'map' ? 'btn-primary' : ''}" data-action="company-view-tab" data-tab="map">Campus Map</button>
        <button class="btn btn-xs ${tab === 'profile' ? 'btn-primary' : ''}" data-action="company-view-tab" data-tab="profile">Profile &amp; Goods</button>
        <button class="btn btn-xs ${tab === 'executives' ? 'btn-primary' : ''}" data-action="company-view-tab" data-tab="executives">Executives &amp; AI</button>
        <button class="btn btn-xs" data-action="open-partner-dm" data-partner="${p.id}">Message</button>
        <button class="btn btn-xs" data-action="browse-companies">All Companies</button>
        <button class="btn btn-xs btn-amber" data-action="exit-company-view">← Back to My Company</button>
      </div>
    </div>
  `;

  if (tab === 'map') {
    const plotIdx = Math.max(0, Math.min(Math.max(0, view.plots.length - 1), draft.viewingCompanyPlot));
    const mapKey = `cv:map:${p.id}:${plotIdx}:${builtPlots.map((b) => `${b.index}:${b.buildingType}:${b.level}:${b.production?.recipeId ?? ''}:${b.retail?.itemId ?? ''}`).join(',')}`;
    if (mapKey === lastWorkspaceKey && el.querySelector('#campus-canvas')) {
      const insp = el.querySelector('.inspector-panel');
      if (insp) {
        const tmp = document.createElement('div');
        tmp.innerHTML = renderCompetitorInspector(s, view, p);
        const nextInsp = tmp.firstElementChild;
        if (nextInsp) insp.replaceWith(nextInsp);
      }
      return;
    }
    lastWorkspaceKey = mapKey;
    el.innerHTML = `
      ${headerBar}
      <div class="map-layout">
        <div class="campus-panel">
          <div class="campus-stage">
            <canvas id="campus-canvas"></canvas>
            <div class="campus-hud">
              <div class="hud-chip">${p.name} — ${view.plots.length}-Plot Campus (Read-Only)</div>
              <div class="hud-controls">
                <button class="btn btn-xs" data-action="campus-zoom-in" title="Zoom in">+</button>
                <button class="btn btn-xs" data-action="campus-zoom-out" title="Zoom out">−</button>
                <button class="btn btn-xs" data-action="campus-zoom-reset" title="Reset view">⌂</button>
              </div>
            </div>
          </div>
          <div class="panel-sub" style="padding:6px 10px;">Click any building on ${p.name}'s isometric map to inspect its level, production, and trade options.</div>
        </div>
        ${renderCompetitorInspector(s, view, p)}
      </div>
    `;
    return;
  }

  const nextKey = `cv:${tab}:${p.id}:${draft.showAiLogInProfile ? 1 : 0}:${aiC?.decisionLog.length ?? 0}:${Math.floor(cv / 500)}`;
  if (nextKey === lastWorkspaceKey) return;
  lastWorkspaceKey = nextKey;

  if (tab === 'profile') {
    const produces = p.producesItems ?? [];
    const needs = p.needsItems ?? p.preferredItems;
    const makeDealBtns = (ids: ResourceId[], dir: ContractDirection) =>
      ids
        .filter((id) => Boolean(RESOURCES[id]))
        .slice(0, 14)
        .map((id) => {
          const r = RESOURCES[id];
          const spot = getSpotPrice(s, id, 0);
          return `
            <button class="btn btn-xs" style="display:inline-flex;align-items:center;gap:4px;" data-action="company-quick-deal" data-partner="${p.id}" data-dir="${dir}" data-item="${id}">
              <img src="${getItemArtworkUrl(id)}" style="width:14px;height:14px;object-fit:contain;" loading="lazy" decoding="async" />
              ${r.name} <span class="mono muted">(${fmtMoney(spot)})</span>
            </button>
          `;
        })
        .join('');
    const stockCards = view.inventory
      .filter((l) => l.qty > 0)
      .slice(0, 12)
      .map(
        (l) => `
        <button class="wiki-chip-card" data-action="enc-open-item" data-item="${l.itemId}">
          <div style="display:flex;align-items:center;gap:6px;">
            <img src="${getItemArtworkUrl(l.itemId)}" style="width:22px;height:22px;object-fit:contain;" loading="lazy" decoding="async" />
            <b class="tiny">${RESOURCES[l.itemId]?.name ?? l.itemId} Q${l.quality}</b>
          </div>
          <span class="mono tiny muted">Qty: ${Math.floor(l.qty).toLocaleString()}</span>
        </button>`
      )
      .join('');

    el.innerHTML = `
      ${headerBar}
      <div class="panel">
        <div class="panel-body">
          <div class="wiki-hero">
            <div class="profile-logo" style="background:${p.logoColor ?? '#2f7bb5'};">${p.logoIcon ?? '🏢'}</div>
            <div style="flex:1;min-width:220px;">
              <h3 style="margin:0;">${p.name}</h3>
              <p class="tiny muted" style="margin:4px 0;">${p.bio ?? p.specialty}</p>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                ${(p.tags ?? []).map((t) => `<span class="tag blue">#${t}</span>`).join('')}
              </div>
            </div>
            <div class="kpi-grid" style="min-width:260px;">
              <div class="kpi-tile"><span class="k">Company Value</span><span class="v mono">${fmtMoney(cv)}</span></div>
              <div class="kpi-tile"><span class="k">Est. Cash</span><span class="v mono">${fmtMoney(view.cash)}</span></div>
              <div class="kpi-tile"><span class="k">Buildings</span><span class="v mono">${builtPlots.length}</span></div>
              <div class="kpi-tile"><span class="k">Reliability</span><span class="v mono">${p.reliability}%</span></div>
            </div>
          </div>

          <div class="wiki-grid-2">
            <div class="wiki-section">
              <div class="wiki-section-title">Produces · Quick Buy</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">${makeDealBtns(produces, 'sell_to_player') || '<span class="tiny muted">Retail / support focused</span>'}</div>
            </div>
            <div class="wiki-section">
              <div class="wiki-section-title">Needs · Quick Sell</div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">${makeDealBtns(needs, 'buy_from_player')}</div>
            </div>
          </div>

          <div class="wiki-section">
            <div class="wiki-section-title">Warehouse Stock Snapshot</div>
            ${stockCards ? `<div class="wiki-chip-grid">${stockCards}</div>` : '<div class="tiny muted">No public stock lots listed.</div>'}
          </div>
        </div>
      </div>
    `;
    return;
  }

  // Executives & AI tab
  const execCards = (['COO', 'CFO', 'CMO', 'CTO'] as ExecutiveRole[])
    .map((role) => {
      const ex = view.executives[role];
      if (!ex) {
        return `<div class="sub-card"><div class="panel-sub"><strong>${role}</strong></div><div class="muted tiny">Seat vacant</div></div>`;
      }
      const offer = Math.round(ex.dailySalary * 1.25);
      return `
        <div class="sub-card highlight">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${role} · ${ex.name}</strong>
            <span class="q-badge">Lv.${ex.skill}</span>
          </div>
          <div class="tiny muted">${ex.bio}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
            <span class="mono tiny">Salary: ${fmtMoney(ex.dailySalary)}/d</span>
            <button class="btn btn-xs btn-amber" ${s.executives[role] ? 'disabled title="Dismiss your current executive first"' : ''} data-action="poach-exec" data-partner="${p.id}" data-role="${role}" data-salary="${offer}">Poach (${fmtMoney(offer)}/d)</button>
          </div>
        </div>
      `;
    })
    .join('');

  const logRows = (aiC?.decisionLog ?? [])
    .slice(0, 15)
    .map(
      (l) => `
      <div style="font-size:11px;padding:6px 8px;border-left:3px solid ${l.ok ? 'var(--simco-green)' : 'var(--danger-bg)'};background:var(--card-bg);margin-bottom:5px;border-radius:3px;">
        <div style="display:flex;justify-content:space-between;"><b>${esc(l.action)}</b><span class="mono muted">${esc(l.brain)} · D${l.day} ${String(l.hour).padStart(2, '0')}h</span></div>
        <div class="muted">${esc(l.rationale)}</div>
      </div>`
    )
    .join('');

  el.innerHTML = `
    ${headerBar}
    <div class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executive Board (${p.name})</div>
          <div class="panel-sub">Inspect or attempt to poach rival executives</div>
        </div>
      </div>
      <div class="grid-cards">${execCards}</div>
      ${
        aiC
          ? `<div class="wiki-section" style="margin-top:12px;">
              <div class="wiki-section-title" style="flex-wrap:wrap;gap:6px;">
                <span>AI Executive Intelligence <span class="tag ${aiC.lastStatus === 'thinking' ? 'warn' : aiC.lastStatus === 'error' ? 'bad' : isLive ? 'good' : ''}"${aiC.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : ''}>${aiC.lastStatus === 'thinking' ? 'Thinking...' : aiC.lastStatus === 'error' ? 'AI Error' : isLive ? 'AI Live' : 'Heuristic'}</span></span>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="tiny mono">Trust: <b>${aiC.memory.playerTrust}</b> · AI CV: <b>${fmtMoney(cv)}</b></span>
                  <button class="btn btn-xs btn-primary" data-action="test-ai-plan" data-partner="${p.id}">Run AI Plan Now (Test)</button>
                </div>
              </div>
              <div class="tiny" style="margin-bottom:6px;"><b>Current Goal:</b> ${esc(aiC.memory.currentGoal)}</div>
              <div class="tiny muted" style="margin-bottom:8px;"><b>Notes:</b> ${esc(aiC.memory.notesToSelf)}</div>
              <button class="btn btn-xs" data-action="toggle-ai-log" style="margin-bottom:6px;">${draft.showAiLogInProfile ? 'Hide' : 'Show'} AI Decision Log (${aiC.decisionLog.length})</button>
              ${draft.showAiLogInProfile ? (logRows || '<div class="tiny muted">No AI decisions logged yet.</div>') : ''}
            </div>`
          : ''
      }
    </div>
  `;
}

const MOB_SHELL_LOCKED_TABS = new Set<TabId>([
  'warehouse',
  'market',
  'hq',
  'executives',
  'auctions',
  'encyclopedia',
  'ai_lab',
  'chat',
  'exchange_lab',
]);

export function renderWorkspace(el: HTMLElement, s: GameState, draft: UiDraft): void {
  if (draft.viewingCompanyId) {
    renderCompetitorMirrorWorkspace(el, s, draft);
    return;
  }

  const mob = isMobileMode(s);
  el.classList.remove('mob-mirror-view');
  el.classList.toggle('mob-non-map', mob && s.selectedTab !== 'map');
  el.classList.toggle('mob-shell-locked', mob && MOB_SHELL_LOCKED_TABS.has(s.selectedTab));

  if (s.selectedTab === 'map') {
    lastScrollContextKey = '';
    if (mob) {
      const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
      // Exclude volatile draft.mobileProdQty from inspKey so typing inside #mob-prod-qty-input never destroys focus/caret!
      const inspKey = `${draft.mobileInspectorOpen ? 1 : 0}:${draft.mobileSelectedRecipeId ?? ''}:${computeInspectorKey(s, selectedPlot.index, draft)}:${(selectedPlot.recentOutputs ?? []).length}`;
      const desiredMapKey = `mob-map:${draft.mobileInspectorOpen ? 1 : 0}`;
      const needsShell = lastWorkspaceKey !== desiredMapKey || !el.querySelector('#campus-canvas');
      if (needsShell) {
        lastWorkspaceKey = desiredMapKey;
        lastInspectorKey = inspKey;
        el.innerHTML = renderMobileMapTabShell(s, draft);
        return;
      }
      if (draft.mobileInspectorOpen) {
        const inspEl = el.querySelector('#plot-inspector') as HTMLElement | null;
        if (inspEl) {
          if (inspKey !== lastInspectorKey) {
            lastInspectorKey = inspKey;
            inspEl.innerHTML = renderMobileBuildingInspectorHtml(s, selectedPlot.index, draft);
          } else {
            updateMobileInspectorBarsInPlace(inspEl, s, selectedPlot.index);
          }
        }
      }
      return;
    }

    lastWorkspaceKey = 'map';
    if (el.querySelector('#campus-canvas')) {
      updateMapTabInPlace(el, s, draft);
    } else {
      el.innerHTML = renderMapTabShell(s, draft);
    }
    return;
  }

  const nextKey = computeNonMapWorkspaceKey(s, draft);
  if (nextKey === lastWorkspaceKey) {
    if (s.selectedTab === 'market') {
      updateMarketPricesInPlace(el, s);
    }
    return;
  }

  if (
    s.selectedTab === 'exchange_lab' &&
    lastWorkspaceKey.startsWith(`${mob}:exlab:`) &&
    patchExchangeLabDom(el, s, draft.exchangeLab)
  ) {
    lastWorkspaceKey = nextKey;
    return;
  }

  const scrollContextKey = [
    mob ? 'M' : 'D',
    s.selectedTab,
    s.selectedTab === 'hq' ? s.selectedHqSubTab : '',
    s.selectedTab === 'market'
      ? `${draft.mobileMarketSubTab}:${draft.mobileMarketItemOpen ? (draft.mobileMarketShowChart ? `chart:${s.selectedMarketItem}` : `item:${s.selectedMarketItem}`) : 'list'}`
      : '',
    s.selectedTab === 'warehouse' ? draft.mobileWarehouseSubTab : '',
    s.selectedTab === 'encyclopedia'
      ? `${draft.encMode}:${draft.encSelectedType ?? ''}:${draft.encSelectedId ?? ''}:${draft.encMiscView}`
      : '',
    s.selectedTab === 'library' ? draft.librarySelectedGuide : '',
    s.selectedTab === 'chat' ? `${draft.selectedChatChannel}:${draft.selectedPartnerId ?? ''}` : '',
  ].join(':');
  const sameScrollContext = scrollContextKey === lastScrollContextKey;

  // Preserve scroll positions across in-place re-renders on the same tab/sub-tab
  const mainScroll = sameScrollContext ? el.scrollTop : 0;
  const mobSheetNodeBefore = sameScrollContext ? (el.querySelector('.mob-sheet-scroll') as HTMLElement | null) : null;
  const mobSheetTopBefore = mobSheetNodeBefore ? mobSheetNodeBefore.scrollTop : 0;
  const scrollMap: Record<string, { top: number; left: number; atBottom: boolean }> = {};
  if (sameScrollContext) {
    el.querySelectorAll<HTMLElement>('[data-scroll-id]').forEach((node) => {
      const sid = node.dataset.scrollId;
      if (sid) {
        const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 24;
        scrollMap[sid] = { top: node.scrollTop, left: node.scrollLeft, atBottom };
      }
    });
  }

  const activeEl = document.activeElement as (HTMLInputElement | HTMLTextAreaElement) | null;
  const activeDraftInput =
    activeEl &&
    el.contains(activeEl) &&
    (activeEl.dataset.draftInput === 'chatDraft' || activeEl.dataset.draftInput === 'dmDraft')
      ? {
          key: activeEl.dataset.draftInput,
          selStart: activeEl.selectionStart ?? activeEl.value.length,
          selEnd: activeEl.selectionEnd ?? activeEl.value.length,
        }
      : null;

  lastWorkspaceKey = nextKey;

  switch (s.selectedTab) {
    case 'warehouse':
      el.innerHTML = mob ? renderMobileWarehouseTabHtml(s, draft) : renderWarehouseTab(s, draft);
      break;
    case 'market':
      el.innerHTML = mob ? renderMobileMarketTabHtml(s, draft) : renderMarketTab(s, draft);
      break;
    case 'hq':
      el.innerHTML = renderHqTab(s, draft);
      break;
    case 'contracts':
      el.innerHTML = renderContractsTab(s, draft);
      break;
    case 'executives':
      el.innerHTML = mob ? renderMobileExecutivesTabHtml(s) : renderExecutivesTab(s, draft);
      break;
    case 'encyclopedia':
      el.innerHTML = renderEncyclopediaTab(s, draft);
      break;
    case 'library':
      el.innerHTML = renderLibraryTab(s, draft);
      break;
    case 'auctions':
      el.innerHTML = mob
        ? renderMobileMarketTabHtml(s, { ...draft, mobileMarketSubTab: 'auctions' })
        : renderAuctionsTab(s);
      break;
    case 'profile':
      el.innerHTML = renderProfileTab(s, draft);
      break;
    case 'chat':
      el.innerHTML = renderChatTab(s, draft);
      break;
    case 'simulator':
      if (!draft.simulator) draft.simulator = createDefaultSimulatorState(s);
      el.innerHTML = renderSimulatorTab(s, draft.simulator);
      break;
    case 'settings':
      el.innerHTML = renderSettingsTab(s);
      break;
    case 'ai_lab':
      el.innerHTML = mob ? renderMobileAiLabTabHtml(s, draft.aiLab) : renderAiLabTab(s, draft.aiLab);
      break;
    case 'exchange_lab':
      el.innerHTML = renderExchangeLabTab(s, draft.exchangeLab);
      break;
  }

  lastScrollContextKey = scrollContextKey;
  el.scrollTop = sameScrollContext ? mainScroll : 0;
  el.querySelectorAll<HTMLElement>('[data-scroll-id]').forEach((node) => {
    const sid = node.dataset.scrollId;
    const prev = sameScrollContext && sid ? scrollMap[sid] : undefined;
    if (sid === 'chat-room-msgs' || sid === 'chat-dm-msgs') {
      if (!prev || prev.atBottom) {
        node.scrollTop = node.scrollHeight;
      } else {
        node.scrollTop = prev.top;
        node.scrollLeft = prev.left;
      }
    } else if (prev) {
      node.scrollTop = prev.top;
      node.scrollLeft = prev.left;
    } else if (!sameScrollContext) {
      node.scrollTop = 0;
      node.scrollLeft = 0;
    }
  });
  if (sameScrollContext) {
    const mobSheetNodeAfter = el.querySelector('.mob-sheet-scroll') as HTMLElement | null;
    if (mobSheetNodeAfter && (!mobSheetNodeAfter.dataset.scrollId || !scrollMap[mobSheetNodeAfter.dataset.scrollId])) {
      mobSheetNodeAfter.scrollTop = mobSheetTopBefore;
    }
  }
  el.querySelectorAll<HTMLTextAreaElement>('textarea.chat-textarea').forEach((ta) => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(120, Math.max(34, ta.scrollHeight))}px`;
  });
  if (activeDraftInput) {
    const restored = el.querySelector(
      `[data-draft-input="${activeDraftInput.key}"]`
    ) as (HTMLInputElement | HTMLTextAreaElement) | null;
    if (restored && !restored.disabled) {
      restored.focus();
      try {
        restored.setSelectionRange(activeDraftInput.selStart, activeDraftInput.selEnd);
      } catch {
        // ignore
      }
    }
  }
  if (!mob) {
    const cta = document.createElement('button');
    cta.className = 'floating-go-map';
    cta.dataset.action = 'select-tab';
    cta.dataset.tab = 'map';
    cta.textContent = '↓ Go to the map';
    el.appendChild(cta);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
