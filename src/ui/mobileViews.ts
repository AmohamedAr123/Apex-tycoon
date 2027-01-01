import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import {
  BONDS_UNLOCK_LEVEL,
  BOND_INCREMENT_USD,
  BOND_MAX_RATE_PCT,
  BOND_MIN_RATE_PCT,
  BUILDINGS,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  RESOURCE_LIST,
  RESOURCES,
  itemSupportsQuality,
  resolvePartnerByName,
  sanitizeItemQuality,
} from '../data/catalog';
import {
  AUCTIONS_LOCKED,
  getAccountingOverheadBreakdown,
  getBondsPurchasedTotal,
  getBondsSoldTotal,
  getBuildingValue,
  getBuildingVisualTier,
  getCreditRating,
  getEffectiveAoPct,
  getInventoryValue,
  getLotQty,
  getMarketFeeRate,
  getNextSlotBoostCost,
  getPatentProbability,
  getRdSpeedMult,
  getRetailSpeedMult,
  getSpotPrice,
  getStockQty,
  getTransportCost,
  getUnifiedOrderBook,
  hasEnoughBoosts,
  hasEnoughCash,
  isInventoryLocked,
} from '../sim/engine';
import {
  getLiveExchangeState,
  hasLiveExchangeState,
  isTradeableOnExchange,
  syncAllBooksToGameMarket,
} from '../sim/liveExchange';
import type { B2BContract, BuildingAuction, GameState, HqSubTab, ResourceCategory, ResourceId, TransactionEntry } from '../types';
import { DEFAULT_AI_BATCH_SIZE, type AiCompanyState, type AiDecisionLogEntry } from '../ai/types';
import { renderAiLoadingCardHtml, renderBatchRunTracesHtml, type AiLabState } from './aiLab';
import type { UiDraft } from './render';
import { uiIconImg } from '../icons';
import { paPortraitSvg } from './mobile';

function esc(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(n: number): string {
  const abs = Math.abs(n);
  const rounded = Math.round(abs).toLocaleString('en-US');
  return n < 0 ? `(-) $${rounded}` : `$${rounded}`;
}

function fmtUsdPlain(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

function fmtBookPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (n >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

function fmtTickerPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `$${n.toFixed(2)}`;
}

function fmtDateShort(day: number): string {
  const base = new Date(Date.UTC(2026, 11, 25)); // aligns nicely with Day 1 start
  base.setUTCDate(base.getUTCDate() + Math.max(0, day - 1));
  return `${base.getUTCMonth() + 1}/${base.getUTCDate()}`;
}

function hashColor(name: string): string {
  const palette = ['#1db9a4', '#6d28d9', '#16a34a', '#e11d48', '#2563eb', '#ca8a04', '#0891b2', '#7c3aed', '#0d9488', '#ea580c'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h << 5) - h + name.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length];
}

function companyAvatarSvg(name: string): string {
  const col = hashColor(name);
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h << 3) + name.charCodeAt(i)) | 0;
  const cells: string[] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const bit = ((h >> ((y * 3 + x) % 24)) & 1) === 1;
      if (bit) {
        cells.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${col}"/>`);
        if (x < 2) cells.push(`<rect x="${4 - x}" y="${y}" width="1" height="1" fill="${col}"/>`);
      }
    }
  }
  if (cells.length === 0) {
    cells.push(`<rect x="1" y="1" width="3" height="3" fill="${col}"/>`);
  }
  return `<svg class="mob-mkt-avatar" viewBox="0 0 5 5" aria-hidden="true"><rect width="5" height="5" fill="#eaedf0"/>${cells.join('')}</svg>`;
}

function qualityBadgeHtml(q: number): string {
  if (q <= 0) return '<span class="mob-mkt-q mob-mkt-q0">Q0</span>';
  if (q === 1) {
    return `<span class="mob-mkt-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="#f5b301"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg></span>`;
  }
  return `<span class="mob-mkt-q"><b>${q}</b><svg width="16" height="16" viewBox="0 0 24 24" fill="#f5b301"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg></span>`;
}

const SIMCO_ENERGY_IDS = new Set(['power', 'crude_oil', 'methane', 'petrol', 'diesel', 'ethanol']);
const SIMCO_AGRI_EXTRA_IDS = new Set(['seeds']);

export const SIMCO_CATEGORY_ORDER: Array<{ id: string; label: string }> = [
  { id: 'agriculture', label: 'Agriculture' },
  { id: 'food', label: 'Food' },
  { id: 'construction', label: 'Construction' },
  { id: 'fashion', label: 'Fashion' },
  { id: 'energy', label: 'Energy' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'automotive', label: 'Automotive' },
  { id: 'aerospace', label: 'Aerospace' },
  { id: 'resources', label: 'Resources' },
  { id: 'research', label: 'Research' },
  { id: 'seasonal', label: 'Seasonal' },
];

export function getSimcoCategory(itemId: string, fallbackCat?: string): string {
  if (SIMCO_ENERGY_IDS.has(itemId)) return 'energy';
  if (SIMCO_AGRI_EXTRA_IDS.has(itemId)) return 'agriculture';
  if (itemId === 'water' || itemId === 'transport' || fallbackCat === 'raw' || fallbackCat === 'materials') {
    return 'resources';
  }
  return fallbackCat || 'resources';
}

function fmtAxisPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (n >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

function fmtCompactVol(v: number): string {
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1)}B`;
  if (v >= 1_000_000) return `${Math.round(v / 1_000_000)}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K`;
  return `${Math.round(v)}`;
}

function seededRand(seed: number): () => number {
  let x = (seed | 0) || 1234567;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}

function buildMobileOhlcv(s: GameState, itemId: string, res: UiDraft['mobileChartRes'], qual: 'all' | number) {
  const entry = s.market[itemId];
  const baseQ = qual === 'all' ? Math.max(0, s.selectedMarketQuality) : qual;
  const spot = getSpotPrice(s, itemId, baseQ);
  const hist = entry?.history ?? [spot];
  const barCount = 72;
  const resSpread: Record<UiDraft['mobileChartRes'], number> = {
    month: 0.28,
    week: 0.20,
    day: 0.14,
    '4h': 0.11,
    '1h': 0.085,
    '5m': 0.05,
  };
  const spread = resSpread[res] ?? 0.09;
  const rand = seededRand(hashStr(`${itemId}:${res}:${qual}:${s.day}`));
  const baseVol = Math.max(250, (entry?.volume24h || 12000) / (res === 'month' ? 0.5 : res === 'week' ? 1.5 : 4));

  const bars: Array<{ open: number; high: number; low: number; close: number; vwap: number; vol: number }> = [];
  let minLow = Infinity;
  let maxHigh = -Infinity;
  let totalVol = 0;
  let sumPV = 0;
  let prevClose = spot * (1 + (rand() - 0.5) * spread * 0.6);

  for (let i = 0; i < barCount; i++) {
    const t = i / Math.max(1, barCount - 1);
    const hIdx = Math.min(hist.length - 1, Math.floor(t * hist.length));
    const anchor = hist[hIdx] > 0 ? hist[hIdx] * (spot / Math.max(0.01, hist[hist.length - 1] || spot)) : spot;
    const isLast = i === barCount - 1;
    const open = prevClose;
    const close = isLast ? spot : Math.max(0.01, anchor * (1 + (rand() - 0.5) * spread * 0.55));
    const spikeUp = rand() > 0.72 ? spread * (0.65 + rand() * 0.85) : spread * (0.1 + rand() * 0.45);
    const spikeDn = rand() * spread * 0.42;
    const high = Math.max(open, close) * (1 + spikeUp);
    const low = Math.max(0.01, Math.min(open, close) * (1 - spikeDn));
    const vol = Math.round(baseVol * (0.35 + rand() * 1.45 + (rand() > 0.85 ? 1.4 : 0)));
    const typical = (high + low + close) / 3;
    const vwap = bars.length > 0 ? bars[bars.length - 1].vwap * 0.62 + typical * 0.38 : typical;

    bars.push({ open, high, low, close, vwap, vol });
    prevClose = close;
    if (low < minLow) minLow = low;
    if (high > maxHigh) maxHigh = high;
    totalVol += vol;
    sumPV += typical * vol;
  }

  const openPrice = bars[0]?.open ?? spot;
  const closePrice = bars[bars.length - 1]?.close ?? spot;
  const changePct = openPrice > 0 ? ((closePrice - openPrice) / openPrice) * 100 : 0;
  const vwapAll = totalVol > 0 ? sumPV / totalVol : spot;
  return { bars, openPrice, closePrice, changePct, minLow, maxHigh, vwapAll, totalVol };
}

function renderMobilePriceChartHtml(s: GameState, draft: UiDraft, itemId: string, itemName: string): string {
  const res = draft.mobileChartRes || '1h';
  const supportsQ = itemSupportsQuality(itemId);
  const qual = supportsQ ? (draft.mobileChartQuality ?? 'all') : 0;
  const data = buildMobileOhlcv(s, itemId, res, qual);
  const resBtns: Array<{ id: UiDraft['mobileChartRes']; label: string }> = [
    { id: 'month', label: 'Month' },
    { id: 'week', label: 'Week' },
    { id: 'day', label: 'Day' },
    { id: '4h', label: '4 hours' },
    { id: '1h', label: '1 hour' },
    { id: '5m', label: '5 minutes' },
  ];

  // Main OHLC + VWAP SVG
  const cw = 320;
  const ch = 220;
  const padL = 6;
  const padR = 54;
  const padT = 10;
  const padB = 8;
  const plotW = cw - padL - padR;
  const plotH = ch - padT - padB;
  const yMin = data.minLow * 0.985;
  const yMax = Math.max(yMin + 0.001, data.maxHigh * 1.02);
  const yOf = (p: number) => padT + (1 - (p - yMin) / (yMax - yMin)) * plotH;

  const tickCount = 6;
  const gridSvg = Array.from({ length: tickCount + 1 }, (_, i) => {
    const p = yMin + ((yMax - yMin) * i) / tickCount;
    const y = yOf(p);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${cw - padR}" y2="${y.toFixed(1)}" stroke="rgba(120,130,138,0.18)" stroke-width="1"/>
            <text x="${cw - padR + 6}" y="${(y + 4).toFixed(1)}" font-size="10.5" fill="#2c3135">${fmtAxisPrice(p)}</text>`;
  }).join('');

  const step = plotW / Math.max(1, data.bars.length);
  const vwapPts: string[] = [];
  const barsSvg = data.bars
    .map((b, i) => {
      const x = padL + i * step + step / 2;
      const col = b.close >= b.open ? '#2ca58d' : '#e05a47';
      vwapPts.push(`${x.toFixed(1)},${yOf(b.vwap).toFixed(1)}`);
      return `<line x1="${x.toFixed(1)}" y1="${yOf(b.high).toFixed(1)}" x2="${x.toFixed(1)}" y2="${yOf(b.low).toFixed(1)}" stroke="${col}" stroke-width="1.35"/>`;
    })
    .join('');

  // Volume Histogram SVG
  const vh = 70;
  const vMax = Math.max(1, ...data.bars.map((b) => b.vol));
  const vBarsSvg = data.bars
    .map((b, i) => {
      const x = padL + i * step + step / 2;
      const barH = Math.max(2, (b.vol / vMax) * (vh - 14));
      const col = b.close >= b.open ? 'rgba(44,165,141,0.52)' : 'rgba(224,90,71,0.52)';
      return `<line x1="${x.toFixed(1)}" y1="${vh - 6}" x2="${x.toFixed(1)}" y2="${(vh - 6 - barH).toFixed(1)}" stroke="${col}" stroke-width="${Math.max(1.2, step * 0.55).toFixed(1)}"/>`;
    })
    .join('');

  const vTicks = [1, 0.66, 0.33, 0]
    .map((f) => {
      const y = vh - 6 - f * (vh - 14);
      return `<text x="${cw - padR + 6}" y="${(y + 3.5).toFixed(1)}" font-size="10" fill="#2c3135">${f === 0 ? '0' : fmtCompactVol(vMax * f)}</text>`;
    })
    .join('');

  // Mini overview scrubber sparkline
  const miniPts = data.bars
    .map((b, i) => {
      const x = (i / Math.max(1, data.bars.length - 1)) * 316;
      const y = 18 - ((b.close - yMin) / (yMax - yMin)) * 14;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const startLabel = `${fmtDateShort(Math.max(1, s.day - 3))}, 06:00 AM`;
  const endLabel = `${fmtDateShort(s.day)}, ${String(Math.floor(s.hour) % 24).padStart(2, '0')}:00`;
  const qOpts = ['all', 0, 1, 2, 3, 4, 5, 6]
    .map((qv) => `<option value="${qv}" ${String(qual) === String(qv) ? 'selected' : ''}>${qv === 'all' ? 'ALL' : `Q${qv}`}</option>`)
    .join('');

  return `
    <div class="mob-chart-page">
      <div class="mob-mkt-subheader">
        <button class="mob-mkt-back" data-action="mob-mkt-toggle-chart">‹ Exchange</button>
        <div class="mob-mkt-item-mid" style="justify-content:center;">
          <img class="mob-mkt-item-ico" src="${getItemArtworkUrl(itemId)}" alt="${esc(itemName)}" />
          <span class="mob-mkt-item-name" style="max-width:none;">${esc(itemName)} - Price chart</span>
        </div>
        <span style="width:40px;flex-shrink:0;"></span>
      </div>

      <div class="mob-sheet-scroll" data-scroll-id="mob-mkt-chart" style="padding:10px 10px 14px;">
        <div class="mob-chart-card">
          <div class="mob-chart-card-title">CHART RESOLUTION</div>
          <div class="mob-res-grid">
            ${resBtns
              .map(
                (b) => `<button class="mob-res-pill ${res === b.id ? 'active' : ''}" data-action="mob-chart-res" data-res="${b.id}">${b.label}</button>`
              )
              .join('')}
          </div>
          ${
            supportsQ
              ? `<div class="mob-chart-q-row">
                  <select id="mob-chart-q-select" class="mob-chart-q-select" aria-label="Quality filter">
                    ${qOpts}
                  </select>
                </div>`
              : ''
          }
        </div>

        <div class="mob-chart-card">
          <div class="mob-chart-card-title">VISIBLE PERIOD</div>
          <div class="mob-vp-grid">
            <div class="mob-vp-row"><span>Open</span><strong>${fmtAxisPrice(data.openPrice)}</strong></div>
            <div class="mob-vp-row"><span>Close</span><strong>${fmtAxisPrice(data.closePrice)}</strong></div>
            <div class="mob-vp-row"><span>Change</span><strong class="${data.changePct >= 0 ? 'mob-pos' : 'mob-neg'}">${data.changePct >= 0 ? '+' : ''}${data.changePct.toFixed(2)}%</strong></div>
            <div class="mob-vp-row"><span>Range</span><strong>${fmtAxisPrice(data.minLow)} - ${fmtAxisPrice(data.maxHigh)}</strong></div>
            <div class="mob-vp-row"><span>VWAP</span><strong>${fmtAxisPrice(data.vwapAll)}</strong></div>
            <div class="mob-vp-row"><span>Volume</span><strong>${data.totalVol.toLocaleString('en-US')}</strong></div>
          </div>
        </div>

        <div class="mob-ohlc-wrap">
          <svg viewBox="0 0 ${cw} ${ch}" class="mob-ohlc-svg">
            ${gridSvg}
            ${barsSvg}
            <polyline fill="none" stroke="#d89d22" stroke-width="1.25" opacity="0.88" points="${vwapPts.join(' ')}" />
          </svg>
          <svg viewBox="0 0 ${cw} ${vh}" class="mob-vol-svg">
            ${vBarsSvg}
            ${vTicks}
          </svg>
          <div class="mob-chart-xaxis">
            <span>${startLabel}</span>
            <span>${endLabel}</span>
          </div>
          <div class="mob-chart-brush">
            <svg viewBox="0 0 316 22" preserveAspectRatio="none" class="mob-brush-svg">
              <polyline fill="none" stroke="#9aa5be" stroke-width="1" points="${miniPts}" />
              <rect x="234" y="1" width="80" height="20" fill="rgba(128,150,210,0.22)" stroke="#9fb2de" stroke-width="1" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  `;
}

function getTradableItems(): typeof RESOURCE_LIST {
  return RESOURCE_LIST.filter((r) => !LEGACY_ITEM_IDS.has(r.id) && !NON_EXCHANGEABLE_ITEMS.has(r.id));
}

// ================================================================
// EXCHANGE (Screenshot 222632 + Resources Grid + Open Orders)
// ================================================================

export function renderMobileMarketTickerHtml(s: GameState): string {
  const tickerIds = ['bricks', 'eggs', 'grapes', 'apples', 'oranges', 'power', 'water', 'seeds', 'planks', 'steel', 'reinforced_concrete', 'transport', 'chips', 'petrol'];
  const chips = tickerIds
    .filter((id) => Boolean(RESOURCES[id] && s.market[id]))
    .map((id) => {
      const m = s.market[id];
      const up = m.price >= m.prevPrice;
      return `
        <button class="mob-ticker-chip" data-action="mob-mkt-open-item" data-item="${id}" title="${esc(RESOURCES[id].name)}">
          <img src="${getItemArtworkUrl(id)}" alt="${esc(RESOURCES[id].name)}" />
          <span class="mob-ticker-price">${fmtTickerPrice(m.price)}</span>
          <span class="mob-ticker-arrow ${up ? 'up' : 'dn'}">${up ? '↑' : '↓'}</span>
        </button>
      `;
    })
    .join('');
  return `<div class="mob-ticker-bar"><div class="mob-ticker-track">${chips}${chips}</div></div>`;
}

function renderMobileExchangeSubNavHtml(active: UiDraft['mobileMarketSubTab']): string {
  const items: Array<{ id: UiDraft['mobileMarketSubTab']; label: string; icon: string }> = [
    { id: 'resources', label: 'Resources', icon: 'ex_cart' },
    { id: 'orders', label: 'My Orders', icon: 'ex_banknote' },
    { id: 'boosts', label: 'Sim Boosts', icon: 'ex_diamond' },
    { id: 'bonds', label: 'Bonds', icon: 'hq_statements' },
    { id: 'gov_orders', label: 'Government orders', icon: 'ex_gov_orders' },
    { id: 'auctions', label: 'Building auctions', icon: 'ex_gavel' },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-6">
      ${items
        .map(
          (it) => `<button class="mob-subnav-btn ${active === it.id ? 'active' : ''}" data-action="mob-mkt-sub" data-sub="${it.id}" title="${it.label}" aria-label="${it.label}">${uiIconImg(it.icon, 20, 'mob-ui-ico-subnav')}</button>`
        )
        .join('')}
    </div>
  `;
}

export function computeMobileMarketAction(
  s: GameState,
  itemId: ResourceId,
  quality: number,
  rawQty: string,
  side: 'buy' | 'sell'
): {
  qty: number;
  unitPrice: number;
  avgPrice: number;
  totalUsd: number;
  owned: number;
  canSubmit: boolean;
  label: string;
  buttonHtml: string;
  filledCount: number;
} {
  const cleaned = (rawQty ?? '').replace(/,/g, '').trim();
  const parsed = /^\d+$/.test(cleaned) ? Math.max(0, Math.floor(Number(cleaned))) : 0;
  const spotPrice = getSpotPrice(s, itemId, quality);
  const owned = Math.floor(getLotQty(s, itemId, quality));
  const feeRate = getMarketFeeRate(s);
  if (isTradeableOnExchange(itemId) && !hasLiveExchangeState(s)) {
    getLiveExchangeState(s);
    syncAllBooksToGameMarket(s, true);
  }
  const book = getUnifiedOrderBook(s, itemId, side === 'buy' ? quality : 0, { readOnly: true });

  // Order book sweep calculation matching Screenshot 225004:
  // BUY walks cheapest asks upward across ALL qualities >= minQuality;
  // SELL walks highest eligible bids downward.
  const sortedBook =
    side === 'buy'
      ? [...book.asks].sort(
          (a, b) =>
            a.price - b.price ||
            (a.createdTotalHours ?? 0) - (b.createdTotalHours ?? 0) ||
            (a.seq ?? 0) - (b.seq ?? 0)
        )
      : [...book.bids]
          .filter((b) => (b.quality ?? quality) <= quality)
          .sort(
            (a, b) =>
              b.price - a.price ||
              (a.createdTotalHours ?? 0) - (b.createdTotalHours ?? 0) ||
              (a.seq ?? 0) - (b.seq ?? 0)
          );

  let rem = parsed;
  let totalRaw = 0;
  let filledCount = 0;
  for (const ord of sortedBook) {
    if (rem <= 0) break;
    const take = Math.min(rem, Math.max(0, Math.round(ord.qty)));
    if (take > 0) {
      totalRaw += take * ord.price;
      rem -= take;
      filledCount++;
    }
  }
  if (rem > 0) {
    const tailPrice = sortedBook.length > 0 ? sortedBook[sortedBook.length - 1].price : spotPrice;
    totalRaw += rem * tailPrice;
  }

  const avgPrice = parsed > 0 ? totalRaw / parsed : spotPrice;
  const totalUsd = side === 'buy' ? totalRaw : totalRaw * (1 - feeRate);
  const lotLocked = side === 'sell' && isInventoryLocked(s, itemId, quality);
  const transportNeed = side === 'sell' && parsed > 0 ? getTransportCost(itemId, parsed, false) : 0;
  const transportHave = Math.floor(getStockQty(s, 'transport', 0));
  const lacksTransport = side === 'sell' && parsed > 0 && !s.devMode && transportNeed > transportHave;
  const canSubmit =
    side === 'buy'
      ? parsed > 0 && hasEnoughCash(s, totalUsd)
      : parsed > 0 && owned >= parsed && !lotLocked && !lacksTransport;
  const verb = side === 'buy' ? 'BUY' : 'SELL';
  const subText = lotLocked
    ? 'Lot locked'
    : lacksTransport
      ? `Need ${transportNeed.toLocaleString()} transport (${transportHave.toLocaleString()})`
      : `${fmtBookPrice(avgPrice)} /unit`;
  const buttonHtml =
    parsed > 0
      ? `<span class="mob-btn-top">${verb}</span><span class="mob-btn-mid">${fmtUsdPlain(totalUsd)}</span><span class="mob-btn-sub">${subText}</span>`
      : lotLocked
        ? `<span class="mob-btn-top">${verb}</span><span class="mob-btn-sub">Lot locked</span>`
        : `<span class="mob-btn-plain">${verb}</span>`;

  return {
    qty: parsed,
    unitPrice: spotPrice,
    avgPrice,
    totalUsd,
    owned,
    canSubmit,
    label: parsed > 0 ? `${verb} ${fmtUsdPlain(totalUsd)}` : verb,
    buttonHtml,
    filledCount,
  };
}

function renderMobileExchangeItemDetailHtml(s: GameState, draft: UiDraft): string {
  const tradable = getTradableItems();
  const curIdx = Math.max(0, tradable.findIndex((r) => r.id === s.selectedMarketItem));
  const item = tradable[curIdx] ?? tradable[0];
  if (!item) return '';

  // Full mobile Price Chart page (Screenshots 225027 & 225034)
  if (draft.mobileMarketShowChart) {
    return renderMobilePriceChartHtml(s, draft, item.id, item.name);
  }

  const prevItem = tradable[(curIdx - 1 + tradable.length) % tradable.length];
  const nextItem = tradable[(curIdx + 1) % tradable.length];

  const supportsQ = itemSupportsQuality(item.id);
  const q = sanitizeItemQuality(item.id, s.selectedMarketQuality);
  const isLiveTradable = isTradeableOnExchange(item.id);
  if (isLiveTradable && !hasLiveExchangeState(s)) {
    getLiveExchangeState(s);
    syncAllBooksToGameMarket(s, true);
  }
  const side = draft.mobileMarketSide === 'sell' ? 'sell' : 'buy';
  const book = getUnifiedOrderBook(s, item.id, side === 'buy' ? q : 0, { readOnly: true });

  // Unified order book across qualities (>= minQuality on BUY), sorted strictly by price:
  // BUY view: highest ask at top, cheapest ask at bottom right above BUY bar.
  // Tapping any company row fills cumulative qty from the cheapest ask up through that row!
  const rawOrders =
    side === 'buy'
      ? [...book.asks].sort(
          (a, b) =>
            b.price - a.price ||
            (b.createdTotalHours ?? 0) - (a.createdTotalHours ?? 0) ||
            (b.seq ?? 0) - (a.seq ?? 0)
        )
      : [...book.bids]
          .filter((b) => (b.quality ?? q) <= q)
          .sort(
            (a, b) =>
              a.price - b.price ||
              (b.createdTotalHours ?? 0) - (a.createdTotalHours ?? 0) ||
              (b.seq ?? 0) - (a.seq ?? 0)
          );

  // Precompute cumulative qty from the bottom (best price) upward
  const cumQtys: number[] = new Array(rawOrders.length).fill(0);
  let running = 0;
  for (let i = rawOrders.length - 1; i >= 0; i--) {
    running += Math.max(0, Math.round(rawOrders[i].qty));
    cumQtys[i] = running;
  }

  const calc = computeMobileMarketAction(s, item.id, q, draft.mobileMarketQty, side);

  const hasReserveAsk = side === 'buy' && rawOrders.some((ord) => Boolean(ord.isReserve));
  const waitingDemandTotal = (
    side === 'sell'
      ? book.waitingDemand.filter((d) => (d.minQuality ?? 0) <= q)
      : book.waitingDemand
  ).reduce((acc, d) => acc + Math.max(0, d.qty), 0);

  const rowsHtml =
    rawOrders.length === 0
      ? `<div class="mob-empty-state">${side === 'sell' && waitingDemandTotal > 0 ? `${Math.round(waitingDemandTotal).toLocaleString('en-US')}u waiting demand on Exchange` : 'Wow! Such empty'}</div>`
      : rawOrders
          .map((ord, idx) => {
            const isReserve = Boolean(ord.isReserve);
            const sellerName = isReserve
              ? 'Central Reserve'
              : ord.seller ?? (side === 'buy' ? `Trader #${idx + 1}` : `Buyer #${idx + 1}`);
            const rowQ = ord.quality ?? q;
            const rowQty = Math.max(0, Math.round(ord.qty));
            const rankFromBottom = rawOrders.length - 1 - idx;
            const prevCum = rankFromBottom === 0 ? 0 : cumQtys[idx + 1];
            const takenQty = calc.qty > 0 ? Math.max(0, Math.min(rowQty, calc.qty - prevCum)) : 0;
            const fillPct = rowQty > 0 ? Math.max(0, Math.min(100, (takenQty / rowQty) * 100)) : 0;
            const isFull = fillPct >= 99.9;
            const isPartial = fillPct > 0 && !isFull;
            return `
              <button
                type="button"
                class="mob-mkt-row ${isFull ? 'filled' : ''} ${isPartial ? 'partial' : ''}"
                style="--fill-pct:${fillPct.toFixed(1)}%"
                data-action="mob-mkt-pick-row"
                data-cum-qty="${cumQtys[idx]}"
                data-rank-from-bottom="${rankFromBottom}"
                data-row-qty="${rowQty}"
              >
                <div class="mob-mkt-seller">
                  ${companyAvatarSvg(sellerName)}
                  <span class="mob-mkt-sname">${esc(sellerName)}</span>
                  ${isReserve ? `<span class="tag warn" style="font-size:9px;margin-left:4px;">Reserve</span>` : ''}
                </div>
                <div class="mob-mkt-right">
                  ${supportsQ ? qualityBadgeHtml(rowQ) : ''}
                  <span class="mob-mkt-qty">${rowQty.toLocaleString('en-US')}</span>
                  <span class="mob-mkt-price">${fmtBookPrice(ord.price)}</span>
                </div>
              </button>
            `;
          })
          .join('');

  const qStripHtml = supportsQ
    ? `<div class="mob-mkt-q-strip" role="tablist" aria-label="Minimum quality filter">
        ${Array.from({ length: 13 }, (_, qi) => `<button type="button" class="mob-mkt-q-btn${q === qi ? ' active' : ''}" data-action="mob-mkt-set-q" data-q="${qi}" title="${qi === 0 ? 'Show all qualities (Q0+)' : `Minimum quality Q${qi}+`}">${qi === 0 ? 'All' : `Q${qi}+`}</button>`).join('')}
      </div>`
    : '';

  return `
    <div class="mob-mkt-detail">
      <div class="mob-mkt-subheader">
        <button class="mob-mkt-back" data-action="mob-mkt-back">${uiIconImg('util_chevron_left', 14, 'mob-ui-ico-blue-sm')}<span>Resources</span></button>
        <div class="mob-mkt-item-mid">
          <button class="mob-mkt-nav-arr" data-action="mob-mkt-open-item" data-item="${prevItem.id}" aria-label="Previous item">«</button>
          <img class="mob-mkt-item-ico" src="${getItemArtworkUrl(item.id)}" alt="${esc(item.name)}" />
          <span class="mob-mkt-item-name">${esc(item.name)}</span>
          ${supportsQ ? `<span class="q-badge q${q}" style="flex-shrink:0;">${q === 0 ? 'All Q' : `Min Q${q}+`}</span>` : ''}
          <button class="mob-mkt-help-ico-btn" data-action="enc-open-item" data-item="${item.id}" aria-label="Encyclopedia">${uiIconImg('util_help_circle', 15, 'mob-ui-ico-sm')}</button>
          <button class="mob-mkt-chart-btn" data-action="mob-mkt-toggle-chart" aria-label="Price Chart">
            ${uiIconImg('ex_candlestick', 14, 'mob-ui-ico-blue-sm')}
          </button>
          <button class="mob-mkt-nav-arr" data-action="mob-mkt-open-item" data-item="${nextItem.id}" aria-label="Next item">»</button>
        </div>
      </div>

      ${qStripHtml}

      ${hasReserveAsk ? `<div class="mob-warn-banner" style="margin:4px 8px 0;padding:5px 8px;font-size:11px;">Low Supply · Central Reserve liquidity active at a scarcity premium. Real producers match first.</div>` : ''}

      <div class="mob-mkt-book-wrap">
        <img class="mob-mkt-watermark" src="${getItemArtworkUrl(item.id)}" alt="" aria-hidden="true" />
        <div class="mob-mkt-book-rows" data-scroll-id="mob-mkt-book">
          ${rowsHtml}
        </div>
      </div>

      <div class="mob-mkt-action-bar">
        <div class="mob-mkt-qty-wrap">
          <input
            type="text"
            inputmode="numeric"
            autocomplete="off"
            id="mob-mkt-qty-input"
            class="mob-mkt-qty-input"
            placeholder="0"
            value="${esc(draft.mobileMarketQty)}"
            data-draft-input="mobileMarketQty"
          />
          <span class="mob-mkt-pin">${uiIconImg('util_pin', 13, 'mob-ui-ico-xs mob-ui-ico-muted')}</span>
        </div>
        <button
          id="mob-mkt-submit-btn"
          class="mob-mkt-submit-btn ${side === 'sell' ? 'sell' : 'buy'} ${calc.canSubmit ? 'ready' : ''} ${calc.qty > 0 ? 'has-qty' : ''}"
          data-action="mob-mkt-submit"
          ${calc.canSubmit ? '' : 'disabled'}
        >${calc.buttonHtml}</button>
        <button
          class="mob-mkt-swap-btn"
          data-action="mob-mkt-toggle-side"
          title="${side === 'buy' ? 'Switch to Sell' : 'Switch to Buy'}"
          aria-label="Toggle Buy or Sell"
        >
          ${uiIconImg('ex_swap_toggle', 16, 'ui-icon-inv mob-ui-ico-swap')}
        </button>
      </div>
    </div>
  `;
}

function renderMobileExchangeOrdersHtml(s: GameState): string {
  const open = s.exchangeOrders.filter((o) => o.status === 'OPEN');
  return `
    <div class="mob-sheet-scroll" data-scroll-id="mob-mkt-orders">
      <div class="mob-sec-bar">
        <span>Open Exchange Orders</span>
        <span class="mob-sec-bar-val">${open.length}</span>
      </div>
      ${
        open.length === 0
          ? `<div class="mob-empty-state">Wow! Such empty</div>`
          : open
              .map((o) => {
                const res = RESOURCES[o.itemId];
                return `
                  <div class="mob-ledger-row">
                    <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                      <img src="${getItemArtworkUrl(o.itemId)}" alt="" style="width:24px;height:24px;object-fit:contain;" />
                      <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        <strong>${o.type}</strong> ${o.quantity.toLocaleString()} ${esc(res?.name ?? o.itemId)}${itemSupportsQuality(o.itemId) ? ` Q${o.quality}` : ''} @ ${fmtBookPrice(o.unitPrice)}
                      </div>
                    </div>
                    <button class="mob-mini-btn" data-action="cancel-exch-order" data-id="${o.id}">Cancel</button>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function fmtHmsCountdown(hours: number): string {
  const totalSec = Math.max(0, Math.round(hours * 3600));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtAuctionClockEnd(hoursLeft: number): string {
  const d = new Date(Date.now() + Math.max(0, hoursLeft) * 3_600_000);
  let hr = d.getHours();
  const min = String(d.getMinutes()).padStart(2, '0');
  const ampm = hr >= 12 ? 'PM' : 'AM';
  hr = hr % 12 || 12;
  return `${hr}:${min} ${ampm}`;
}

const BOND_RATING_BUCKETS: Array<{ id: string; label: string; ratings: string[] }> = [
  { id: 'AAA_AA', label: 'AAA to AA', ratings: ['AAA', 'AA+', 'AA'] },
  { id: 'AA_A', label: 'AA- to A', ratings: ['AA-', 'A+', 'A'] },
  { id: 'A_BBB', label: 'A- to BBB', ratings: ['A-', 'BBB+', 'BBB'] },
  { id: 'BBB_BB', label: 'BBB- to BB', ratings: ['BBB-', 'BB+', 'BB'] },
  { id: 'BB_B', label: 'BB- to B', ratings: ['BB-', 'B+', 'B'] },
  { id: 'B_C', label: 'B- to C', ratings: ['B-', 'CCC+', 'CCC', 'CCC-', 'CC', 'C'] },
  { id: 'D', label: 'D', ratings: ['D'] },
];

const RATING_RANK: Record<string, number> = {
  AAA: 1, 'AA+': 2, AA: 3, 'AA-': 4, 'A+': 5, A: 6, 'A-': 7,
  'BBB+': 8, BBB: 9, 'BBB-': 10, 'BB+': 11, BB: 12, 'BB-': 13,
  'B+': 14, B: 15, 'B-': 16, 'CCC+': 17, CCC: 18, 'CCC-': 19,
  CC: 20, C: 21, D: 22,
};

function renderMobileExchangeGridHtml(s: GameState, draft: UiDraft): string {
  const items = getTradableItems();
  const grouped = new Map<string, typeof items>();
  for (const r of items) {
    const sc = getSimcoCategory(r.id, r.category);
    if (!grouped.has(sc)) grouped.set(sc, []);
    grouped.get(sc)!.push(r);
  }
  const orderedGroups = SIMCO_CATEGORY_ORDER.filter((c) => grouped.has(c.id));

  const sectionsHtml = orderedGroups
    .map((c) => {
      const list = grouped.get(c.id) ?? [];
      return `
        <section class="mob-exch-cat">
          <div class="mob-exch-cat-title">${c.label}</div>
          <div class="mob-exch-icon-grid">
            ${list
              .map(
                (r) => `
                <button class="mob-exch-tile" data-action="mob-mkt-open-item" data-item="${r.id}" title="${esc(r.name)}" aria-label="${esc(r.name)}">
                  <img src="${getItemArtworkUrl(r.id)}" alt="${esc(r.name)}" loading="lazy" />
                </button>`
              )
              .join('')}
          </div>
        </section>
      `;
    })
    .join('');

  // Recent section populated from player's recently viewed items or recent trades
  const recentIds: string[] = [];
  for (const id of draft.recentMarketItems ?? []) {
    if (RESOURCES[id] && !recentIds.includes(id)) recentIds.push(id);
  }
  if (recentIds.length === 0) {
    for (const tx of s.transactions ?? []) {
      if (tx.itemId && RESOURCES[tx.itemId] && !recentIds.includes(tx.itemId)) {
        recentIds.push(tx.itemId);
      }
      if (recentIds.length >= 5) break;
    }
  }

  const recentHtml =
    recentIds.length > 0
      ? `
        <section class="mob-exch-cat mob-exch-recent">
          <div class="mob-exch-cat-title">Recent</div>
          <div class="mob-exch-icon-grid">
            ${recentIds
              .slice(0, 5)
              .map(
                (id) => `
                <button class="mob-exch-tile" data-action="mob-mkt-open-item" data-item="${id}" title="${esc(RESOURCES[id].name)}" aria-label="${esc(RESOURCES[id].name)}">
                  <img src="${getItemArtworkUrl(id)}" alt="${esc(RESOURCES[id].name)}" />
                </button>`
              )
              .join('')}
          </div>
        </section>
      `
      : '';

  return `
    <div class="mob-sheet-scroll mob-exch-scroll" data-scroll-id="mob-exch-grid">
      ${sectionsHtml}
      ${recentHtml}
    </div>
  `;
}

function renderMobileExchangeBoostsHtml(s: GameState): string {
  const slotCost = getNextSlotBoostCost(s.unlockedSlots);
  const canUnlockSlot = hasEnoughBoosts(s, slotCost);
  return `
    <div class="mob-sheet-scroll mob-exch-page" data-scroll-id="mob-mkt-boosts">
      <div class="mob-exch-hdr">
        <div class="mob-exch-hdr-left">
          ${uiIconImg('ex_diamond', 16, 'mob-ui-ico-sm')}
          <span>Sim Boosts</span>
        </div>
        <span class="mob-exch-hdr-badge">★ ${(s.simBoosts ?? 0).toLocaleString()}</span>
      </div>
      <div class="mob-boost-card">
        <div class="mob-boost-title">Unlock Building Slot</div>
        <div class="mob-boost-sub">Expand your campus immediately instead of waiting for your next level milestone.</div>
        <button class="mob-cfg-go-btn" ${canUnlockSlot ? '' : 'disabled'} data-action="unlock-slot">Unlock Slot (${s.devMode ? '∞' : `★ ${slotCost}`})</button>
      </div>
      <div class="mob-boost-card">
        <div class="mob-boost-title">Convert Boosts to Cash</div>
        <div class="mob-boost-sub">Exchange Sim Boosts for immediate working capital.</div>
        <div class="mob-boost-row">
          <button class="mob-mini-btn accept" ${hasEnoughBoosts(s, 1) ? '' : 'disabled'} data-action="exchange-sb-cash" data-boosts="1">1 ★ → Cash</button>
          <button class="mob-mini-btn accept" ${hasEnoughBoosts(s, 5) ? '' : 'disabled'} data-action="exchange-sb-cash" data-boosts="5">5 ★ → Cash</button>
          <button class="mob-mini-btn accept" ${hasEnoughBoosts(s, 10) ? '' : 'disabled'} data-action="exchange-sb-cash" data-boosts="10">10 ★ → Cash</button>
        </div>
      </div>
    </div>
  `;
}

function renderMobileExchangeBondsHtml(s: GameState, draft: UiDraft): string {
  const listings = s.bondMarketListings ?? [];
  const activeBuckets = new Set(draft.mobBondRatingFilters ?? BOND_RATING_BUCKETS.map((b) => b.id));
  const sortMode = draft.mobBondSort || 'rating';

  const countsByBucket: Record<string, number> = {};
  for (const b of BOND_RATING_BUCKETS) {
    countsByBucket[b.id] = listings.filter((l) => b.ratings.includes(l.rating)).length;
  }

  const allowedRatings = new Set<string>();
  for (const b of BOND_RATING_BUCKETS) {
    if (activeBuckets.has(b.id)) {
      b.ratings.forEach((rt) => allowedRatings.add(rt));
    }
  }

  const filtered = listings
    .filter((l) => allowedRatings.has(l.rating))
    .sort((a, b) => {
      if (sortMode === 'interest') return b.dailyRatePct - a.dailyRatePct;
      return (RATING_RANK[a.rating] ?? 99) - (RATING_RANK[b.rating] ?? 99);
    });

  return `
    <div class="mob-sheet-scroll mob-exch-page" data-scroll-id="mob-mkt-bonds">
      <div class="mob-exch-hdr">
        <div class="mob-exch-hdr-left">
          ${uiIconImg('hq_statements', 15, 'mob-ui-ico-sm')}
          <span>Bonds</span>
        </div>
        <button class="mob-exch-guide-link" data-action="drawer-nav" data-tab="library">
          ${uiIconImg('util_guide_news', 14, 'mob-ui-ico-blue-sm')}
          <span>Bonds guide</span>
        </button>
      </div>

      <div class="mob-bond-actions-row">
        <button class="mob-link-btn" data-action="mob-bond-set-all">SET ALL</button>
        <span class="mob-bond-slash">/</span>
        <button class="mob-link-btn" data-action="mob-bond-clear-all">CLEAR ALL</button>
      </div>

      <div class="mob-bond-filter-grid">
        ${BOND_RATING_BUCKETS.map((b) => {
          const checked = activeBuckets.has(b.id);
          return `
            <button type="button" class="mob-bond-filter-item" data-action="mob-bond-filter-toggle" data-bucket="${b.id}">
              <span class="mob-bond-chk ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span>
              <span class="mob-bond-lbl">${b.label}</span>
              <span class="mob-bond-cnt">${countsByBucket[b.id] ?? 0}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${
        filtered.length === 0
          ? `<div class="mob-bond-empty-msg">Sorry, there are no bonds</div>`
          : `<div class="mob-bond-list">
              ${filtered
                .map(
                  (b) => `
                  <div class="mob-bond-row">
                    <div class="mob-bond-row-l">
                      <span class="mob-bond-rating">${esc(b.rating)}</span>
                      <div class="mob-bond-meta">
                        <div class="mob-bond-issuer">${esc(b.issuerName)}</div>
                        <div class="mob-bond-sub">${b.dailyRatePct.toFixed(2)}%/day · ${b.maturityDays}d</div>
                      </div>
                    </div>
                    <button class="mob-mini-btn accept" ${hasEnoughCash(s, b.principal) && s.playerLevel >= BONDS_UNLOCK_LEVEL ? '' : 'disabled'} data-action="buy-bond-listing" data-id="${b.id}">${fmtUsdPlain(b.principal)}</button>
                  </div>`
                )
                .join('')}
            </div>`
      }

      <div class="mob-bond-sort-row">
        <span class="mob-bond-sort-lbl">order by:</span>
        <button class="mob-bond-sort-btn ${sortMode === 'rating' ? 'active' : ''}" data-action="mob-bond-sort" data-sort="rating">Rating</button>
        <button class="mob-bond-sort-btn ${sortMode === 'interest' ? 'active' : ''}" data-action="mob-bond-sort" data-sort="interest">Interest</button>
      </div>
    </div>
  `;
}

function govAgencyEmblemSvg(agencyName: string): { bg: string; svg: string } {
  const low = agencyName.toLowerCase();
  if (low.includes('health')) {
    return {
      bg: '#0c1033',
      svg: `<svg viewBox="0 0 64 64" width="54" height="54"><path d="M32 10v44M22 20c8-6 12-6 20 0M16 26c6 0 12 4 16 10 4-6 10-10 16-10M24 38c6 6 10 6 16 0M26 48c4-3 8-3 12 0" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/><path d="M12 20c8 2 14 8 20 12 6-4 12-10 20-12" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round"/></svg>`,
    };
  }
  if (low.includes('energy') || low.includes('power')) {
    return {
      bg: '#f2efc9',
      svg: `<svg viewBox="0 0 64 64" width="54" height="54"><path d="M32 12c-10 0-17 7-17 17 0 7 4 12 8 16v5h18v-5c4-4 8-9 8-16 0-10-7-17-17-17z" fill="#0d6e6e"/><circle cx="32" cy="27" r="10" fill="#f59e0b"/><path d="M25 52h14M27 56h10" stroke="#1e293b" stroke-width="3" stroke-linecap="round"/></svg>`,
    };
  }
  if (low.includes('transport') || low.includes('orbital')) {
    return {
      bg: '#ffffff',
      svg: `<svg viewBox="0 0 64 64" width="54" height="54"><circle cx="34" cy="26" r="14" fill="#f97316"/><path d="M10 38c10-6 26-8 44-4-8 6-22 10-38 14" fill="#0f2942"/><rect x="14" y="30" width="24" height="8" rx="4" fill="#e2e8f0" stroke="#0f2942" stroke-width="2"/></svg>`,
    };
  }
  return {
    bg: '#f2efc9',
    svg: `<svg viewBox="0 0 64 64" width="54" height="54"><path d="M32 8l2 8 10 10v24H20V26l10-10 2-8z" fill="none" stroke="#1e293b" stroke-width="2.5"/><path d="M12 50h40M20 32h24M27 50V40h10v10" stroke="#1e293b" stroke-width="2.5"/><circle cx="32" cy="24" r="3.5" fill="#1e293b"/></svg>`,
  };
}

function govStarsOverlayHtml(q: number): string {
  if (q <= 0) return '';
  const stars = Array.from({ length: Math.min(5, q) }, () => `<svg width="11" height="11" viewBox="0 0 24 24" fill="#f5a623"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg>`).join('');
  return `<span class="mob-gov-stars">${stars}</span>`;
}

function renderMobileExchangeGovOrdersHtml(s: GameState): string {
  const govList = s.govOrders ?? [];
  const openOrders = govList.filter((g) => g.status === 'open');
  const activeFulfilling = govList.filter((g) => g.status === 'fulfilled' || g.playerCommitted);
  const tooSmall = s.playerLevel < 5;
  const earliestRem =
    openOrders.length > 0
      ? Math.max(0, Math.min(...openOrders.map((o) => o.deadlineTotalHours - s.totalHours)))
      : 0;

  return `
    <div class="mob-sheet-scroll mob-exch-page" data-scroll-id="mob-mkt-gov">
      ${
        tooSmall
          ? `<div class="mob-warn-banner">
              <div class="mob-warn-line">${uiIconImg('util_warning', 13, 'mob-ui-ico-xs')} <span>Your company is too small to participate in Government Orders.</span></div>
              <button class="mob-link-btn" data-action="mob-open-levels-guide">Levels</button>
            </div>
            <div class="mob-warn-banner">
              <div class="mob-warn-line">${uiIconImg('util_warning', 13, 'mob-ui-ico-xs')} <span>Your company was not assigned a tier, you cannot bid and participate. Try again next week.</span></div>
            </div>`
          : ''
      }
      <div class="mob-exch-hdr">
        <div class="mob-exch-hdr-left">
          ${uiIconImg('ex_gov_orders', 15, 'mob-ui-ico-sm')}
          <span>Government orders</span>
        </div>
        <button class="mob-exch-guide-link" data-action="drawer-nav" data-tab="library">
          ${uiIconImg('util_guide_news', 14, 'mob-ui-ico-blue-sm')}
          <span>Government orders guide</span>
        </button>
      </div>

      <div class="mob-gov-heading">Accepting Bids <span class="mob-gov-timer">${fmtHmsCountdown(earliestRem)}</span></div>

      ${
        openOrders.length === 0
          ? `<div class="mob-bond-empty-msg">No open government orders right now.</div>`
          : openOrders
              .map((g) => {
                const em = govAgencyEmblemSvg(g.agencyName);
                const resName = RESOURCES[g.itemId]?.name ?? g.itemId;
                const daysLeft = Math.max(1, Math.round((g.deadlineTotalHours - s.totalHours) / 24));
                const have = Math.floor(getLotQty(s, g.itemId, g.minQuality));
                return `
                  <div class="mob-gov-card">
                    <div class="mob-gov-card-top">
                      <div class="mob-gov-emblem" style="background:${em.bg};">${em.svg}</div>
                      <div class="mob-gov-card-info">
                        <div class="mob-gov-agency">${esc(g.agencyName)}</div>
                        <div class="mob-gov-title">${esc(resName)} Procurement</div>
                        <div class="mob-gov-time">Time to fulfill: ${daysLeft} day${daysLeft === 1 ? '' : 's'}</div>
                      </div>
                    </div>
                    <div class="mob-gov-items">
                      <div class="mob-gov-item-row">
                        <div class="mob-gov-item-art">
                          ${govStarsOverlayHtml(g.minQuality)}
                          <img src="${getItemArtworkUrl(g.itemId)}" alt="${esc(resName)}" />
                        </div>
                        <div class="mob-gov-item-lbl">
                          <span>${esc(resName)}${g.minQuality > 0 ? ` Q${g.minQuality}+` : ''}</span>
                          <span class="mob-gov-item-sub">${g.qty.toLocaleString()} u · ${fmtBookPrice(g.rewardPerUnit)}/u (+${g.bonusPctOverSpot}%) · Have ${have}</span>
                        </div>
                        ${
                          !tooSmall
                            ? `<div class="mob-gov-item-acts">
                                ${g.playerCommitted ? `<span class="mob-gov-comm">✓</span>` : `<button class="mob-mini-btn" data-action="commit-gov-order" data-order="${esc(g.id)}">Bid</button>`}
                                <button class="mob-mini-btn accept" ${have >= g.qty ? '' : 'disabled'} data-action="fulfill-gov-order" data-order="${esc(g.id)}">Deliver</button>
                              </div>`
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
      }

      <div class="mob-gov-subhead">Orders being fulfilled at the moment</div>
      ${
        activeFulfilling.length === 0
          ? `<div class="mob-bond-empty-msg" style="padding:10px;">No active fulfillment orders.</div>`
          : activeFulfilling
              .map((g) => {
                const em = govAgencyEmblemSvg(g.agencyName);
                const resName = RESOURCES[g.itemId]?.name ?? g.itemId;
                const rem = Math.max(0, g.deadlineTotalHours - s.totalHours);
                return `
                  <div class="mob-gov-card">
                    <div class="mob-gov-card-top">
                      <div class="mob-gov-emblem" style="background:${em.bg};">${em.svg}</div>
                      <div class="mob-gov-card-info" style="flex:1;">
                        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;">
                          <span class="mob-gov-agency">${esc(g.agencyName)}</span>
                          <span class="mob-gov-fulfill-timer">${fmtHmsCountdown(rem)}</span>
                        </div>
                        <div class="mob-gov-title">${esc(resName)} Procurement</div>
                      </div>
                    </div>
                    <div class="mob-gov-items">
                      <div class="mob-gov-item-row">
                        <div class="mob-gov-item-art">
                          ${govStarsOverlayHtml(g.minQuality)}
                          <img src="${getItemArtworkUrl(g.itemId)}" alt="${esc(resName)}" />
                        </div>
                        <div class="mob-gov-item-lbl">
                          <span>${esc(resName)}${g.minQuality > 0 ? ` Q${g.minQuality}+` : ''}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function getAuctionAbundanceIcon(buildingType: string): string {
  if (buildingType === 'oil_rig') return 'crude_oil';
  if (buildingType === 'quarry') return 'minerals';
  return 'gold_ore';
}

function renderMobileAuctionCardHtml(auc: BuildingAuction, s: GameState, draft: UiDraft): string {
  const def = BUILDINGS[auc.buildingType];
  const bName = def?.name ?? auc.buildingType;
  const remHrs = Math.max(0, auc.endsTotalHours - s.totalHours);
  const isBookmarked = (draft.mobAuctionBookmarks ?? []).includes(auc.id);
  const hasAb = typeof auc.abundance === 'number';
  const abPct = hasAb ? Math.round((auc.abundance as number) * 100) : 0;
  const isOpenBid = draft.mobAuctionBidOpenId === auc.id;
  const nextMinBid = Math.round(auc.currentBidUsd * 1.05);
  const sellerPartner = resolvePartnerByName(auc.sellerName);

  return `
    <div class="mob-auc-card ${isOpenBid ? 'open' : ''}">
      <button type="button" class="mob-auc-bookmark ${isBookmarked ? 'active' : ''}" data-action="mob-auc-bookmark" data-auction="${esc(auc.id)}" aria-label="Bookmark auction">
        ${uiIconImg('ex_bookmark', 16, isBookmarked ? 'mob-ui-ico-amber-fill' : 'mob-ui-ico-amber')}
      </button>

      <button type="button" class="mob-auc-main-tap" data-action="mob-auc-open-bid" data-auction="${esc(auc.id)}">
        <div class="mob-auc-art-wrap">
          <img class="mob-auc-sprite" src="${getBuildingArtworkUrl(auc.buildingType, getBuildingVisualTier(auc.level))}" alt="${esc(bName)}" loading="lazy" />
          <span class="mob-auc-lvl-pill">LVL ${auc.level}</span>
        </div>
        <div class="mob-auc-name">${esc(bName)}</div>
        ${
          hasAb
            ? `<div class="mob-auc-ab-row">
                <div class="mob-auc-ab-badge">
                  <img src="${getItemArtworkUrl(getAuctionAbundanceIcon(auc.buildingType))}" alt="" />
                  <span>${abPct}%+</span>
                </div>
              </div>`
            : `<div class="mob-auc-ab-spacer"></div>`
        }
        <div class="mob-auc-ends">
          <div class="mob-auc-ends-lbl">Ends in:</div>
          <div class="mob-auc-ends-val">${fmtHmsCountdown(remHrs)} (${fmtAuctionClockEnd(remHrs)})</div>
        </div>
      </button>

      ${
        isOpenBid && !auc.isPlayerListing && s.playerLevel >= 5
          ? `<div class="mob-auc-bid-box">
              <div class="mob-auc-bid-guide">Start: <b>${fmtUsdPlain(auc.startingBidUsd ?? auc.currentBidUsd)}</b>${auc.playerSealedBidUsd ? ` · Bid: <b>${fmtUsdPlain(auc.playerSealedBidUsd)}</b>` : ''}</div>
              <div class="mob-auc-bid-controls">
                <input class="mob-mini-input mob-auc-bid-inp" type="number" id="mob-sealed-bid-${esc(auc.id)}" value="${auc.playerSealedBidUsd ?? nextMinBid}" step="500" />
                <button class="mob-mini-btn accept" data-action="place-auction-bid" data-auction="${esc(auc.id)}" data-bid="${nextMinBid}" data-input="mob-sealed-bid-${esc(auc.id)}">Bid</button>
              </div>
              ${auc.playerSealedBidUsd ? `<button class="mob-link-btn" style="font-size:11px;margin-top:3px;" data-action="withdraw-auction-bid" data-auction="${esc(auc.id)}">Withdraw Bid</button>` : ''}
            </div>`
          : ''
      }

      <div class="mob-auc-seller">
        <span class="mob-auc-seller-av">
          ${companyAvatarSvg(auc.sellerName)}
          <span class="mob-auc-ribbon" aria-hidden="true"></span>
        </span>
        <span class="mob-auc-seller-name">${sellerPartner ? esc(sellerPartner.name) : esc(auc.sellerName)}</span>
      </div>
    </div>
  `;
}

function renderMobileExchangeAuctionsHtml(s: GameState, draft: UiDraft): string {
  if (AUCTIONS_LOCKED) {
    return `
      <div class="mob-sheet-scroll mob-exch-page" data-scroll-id="mob-mkt-auctions">
        <div class="mob-exch-hdr">
          <div class="mob-exch-hdr-left">
            ${uiIconImg('ex_gavel', 15, 'mob-ui-ico-sm')}
            <span>Building auctions</span>
          </div>
          <span class="tag blue">Coming Soon</span>
        </div>
        <div class="sub-card" style="align-items:center;text-align:center;padding:28px 18px;gap:8px;max-width:440px;margin:20px auto;">
          <div style="font-size:28px;" aria-hidden="true">🔨</div>
          <div style="font-size:16px;font-weight:700;">Auctions — Coming Soon</div>
          <div class="tiny muted" style="line-height:1.5;">
            Sealed-bid building auctions and listing are paused while the live Exchange rolls out.
          </div>
          <button class="btn btn-xs btn-primary" data-action="mob-mkt-subtab" data-sub="resources" style="margin-top:6px;">Back to Live Exchange</button>
        </div>
      </div>
    `;
  }

  const tab = draft.mobAuctionTab || 'all';
  const filterType = draft.mobAuctionFilterType || 'all';
  const all = s.auctions ?? [];
  const tooSmall = s.playerLevel < 5;

  const uniqueTypes = Array.from(new Set(all.map((a) => a.buildingType)));
  const filtered = all.filter((a) => {
    if (tab === 'mine' && !a.isPlayerListing) return false;
    if (tab === 'bids' && !a.playerSealedBidUsd) return false;
    if (filterType !== 'all' && a.buildingType !== filterType) return false;
    return true;
  });

  return `
    <div class="mob-sheet-scroll mob-exch-page" data-scroll-id="mob-mkt-auctions">
      <div class="mob-exch-hdr">
        <div class="mob-exch-hdr-left">
          ${uiIconImg('ex_gavel', 15, 'mob-ui-ico-sm')}
          <span>Building auctions</span>
        </div>
        <button class="mob-exch-guide-link" data-action="drawer-nav" data-tab="library">
          ${uiIconImg('util_guide_news', 14, 'mob-ui-ico-blue-sm')}
          <span>Building auctions</span>
        </button>
      </div>

      ${
        tooSmall
          ? `<div class="mob-warn-banner mob-auc-warn">
              <div class="mob-auc-warn-txt mob-warn-line">${uiIconImg('util_warning', 13, 'mob-ui-ico-xs')} <span>Your company is too small to participate in building auctions</span></div>
              <button class="mob-auc-levels-btn" data-action="mob-open-levels-guide">ENCYCLOPEDIA LEVELS</button>
            </div>`
          : ''
      }

      <div class="mob-auc-tabs">
        <button class="mob-auc-tab ${tab === 'all' ? 'active' : ''}" data-action="mob-auc-tab" data-tab="all">ALL</button>
        <button class="mob-auc-tab ${tab === 'mine' ? 'active' : ''}" data-action="mob-auc-tab" data-tab="mine">MY AUCTIONS</button>
        <button class="mob-auc-tab ${tab === 'bids' ? 'active' : ''}" data-action="mob-auc-tab" data-tab="bids">MY BIDS</button>
      </div>

      <div class="mob-auc-filter-bar">
        <button class="mob-auc-filter-btn" data-action="mob-auc-toggle-filter">
          ${uiIconImg('ex_filter', 13, 'mob-ui-ico-xs')}
          <span>FILTER AUCTIONS${filterType !== 'all' ? `: ${esc(BUILDINGS[filterType]?.name ?? filterType)}` : ''}</span>
        </button>
      </div>

      ${
        draft.mobAuctionFilterOpen
          ? `<div class="mob-auc-filter-chips">
              <button class="mob-cat-chip ${filterType === 'all' ? 'active' : ''}" data-action="mob-auc-filter-type" data-btype="all">All</button>
              ${uniqueTypes
                .map(
                  (bt) => `<button class="mob-cat-chip ${filterType === bt ? 'active' : ''}" data-action="mob-auc-filter-type" data-btype="${esc(bt)}">${esc(BUILDINGS[bt]?.name ?? bt)}</button>`
                )
                .join('')}
            </div>`
          : ''
      }

      ${
        filtered.length === 0
          ? `<div class="mob-bond-empty-msg">No auctions match this view.</div>`
          : `<div class="mob-auc-grid">
              ${filtered.map((a) => renderMobileAuctionCardHtml(a, s, draft)).join('')}
            </div>`
      }
    </div>
  `;
}

export function renderMobileMarketTabHtml(s: GameState, draft: UiDraft): string {
  const sub = draft.mobileMarketSubTab || 'resources';
  let body = '';
  if (sub === 'orders') {
    body = renderMobileExchangeOrdersHtml(s);
  } else if (sub === 'boosts') {
    body = renderMobileExchangeBoostsHtml(s);
  } else if (sub === 'bonds') {
    body = renderMobileExchangeBondsHtml(s, draft);
  } else if (sub === 'gov_orders') {
    body = renderMobileExchangeGovOrdersHtml(s);
  } else if (sub === 'auctions') {
    body = renderMobileExchangeAuctionsHtml(s, draft);
  } else if (draft.mobileMarketItemOpen) {
    body = renderMobileExchangeItemDetailHtml(s, draft);
  } else {
    body = renderMobileExchangeGridHtml(s, draft);
  }
  return `
    <div class="mob-page-shell">
      ${renderMobileMarketTickerHtml(s)}
      <div class="mob-page-body">
        ${body}
      </div>
      ${renderMobileExchangeSubNavHtml(sub)}
    </div>
  `;
}

// ================================================================
// WAREHOUSE (Screenshots 220423, 220417, 220413)
// ================================================================

function renderMobileWarehouseSubNavHtml(active: UiDraft['mobileWarehouseSubTab']): string {
  // Matches Images 8, 9, 10, 45: Overview, Inventory, Incoming (3), Outgoing (4), Valuation (5), Research (6)
  const btns: Array<{ id: UiDraft['mobileWarehouseSubTab']; label: string; icon: string }> = [
    { id: 'total', label: 'Overview', icon: 'hq_charts' },
    { id: 'inventory', label: 'Warehouse', icon: 'nav_warehouse' },
    { id: 'incoming', label: 'Incoming', icon: 'wh_incoming' },
    { id: 'outgoing', label: 'Outgoing', icon: 'hq_statements' },
    { id: 'stats', label: 'Summary', icon: 'wh_summary_bars' },
    { id: 'rd', label: 'R&D', icon: 'wh_research_flask' },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-6">
      ${btns
        .map((b) => {
          const action =
            b.id === 'rd'
              ? 'data-action="jump-hq" data-sub="rd"'
              : `data-action="mob-wh-sub" data-sub="${b.id}"`;
          return `<button class="mob-subnav-btn ${active === b.id ? 'active' : ''}" ${action} title="${b.label}" aria-label="${b.label}">${uiIconImg(b.icon, 20, 'mob-ui-ico-subnav')}</button>`;
        })
        .join('')}
    </div>
  `;
}

function catDisplayName(cat: string): string {
  const map: Record<string, string> = {
    resources: 'Resources',
    energy: 'Energy',
    agriculture: 'Agriculture',
    food: 'Food',
    construction: 'Construction',
    electronics: 'Electronics',
    automotive: 'Automotive',
    aerospace: 'Aerospace',
    fashion: 'Fashion',
    research: 'Research',
  };
  return map[cat] ?? cat.charAt(0).toUpperCase() + cat.slice(1);
}

function renderMobileWhTotalHtml(s: GameState, draft: UiDraft): string {
  const groups = new Map<string, Array<{ itemId: string; name: string; quality: number; qty: number; val: number }>>();
  let invTotal = 0;

  for (const lot of s.inventory) {
    if (lot.qty <= 0) continue;
    const def = RESOURCES[lot.itemId];
    if (!def) continue;
    const val = lot.qty * (lot.avgCost > 0 ? lot.avgCost : getSpotPrice(s, lot.itemId, lot.quality));
    invTotal += val;
    const bucket = getSimcoCategory(lot.itemId, def.category);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push({
      itemId: lot.itemId,
      name: def.name,
      quality: lot.quality,
      qty: Math.floor(lot.qty),
      val,
    });
  }

  const openOrders = s.exchangeOrders.filter((o) => o.status === 'OPEN' && o.type === 'SELL');
  const ordersTotal = openOrders.reduce((sum, o) => sum + o.quantity * o.unitPrice, 0);
  const outgoing = s.contracts.filter((c) => c.status === 'pending_outgoing');
  const outTotal = outgoing.reduce((sum, c) => sum + c.qty * c.unitPrice, 0);
  const grandTotal = invTotal + ordersTotal + outTotal;
  const collapsed = draft.whCollapsedCats ?? {};

  const orderRank = (cat: string) => {
    const idx = SIMCO_CATEGORY_ORDER.findIndex((c) => c.id === cat);
    return idx === -1 ? 99 : idx;
  };
  const catSections = Array.from(groups.entries())
    .sort((a, b) => orderRank(a[0]) - orderRank(b[0]))
    .map(([cat, rows]) => {
      const subTot = rows.reduce((x, r) => x + r.val, 0);
      const isCollapsed = Boolean(collapsed[cat]);
      return `
        <button type="button" class="mob-sec-bar mob-acc-toggle" data-action="mob-wh-toggle-cat" data-cat="${esc(cat)}" aria-expanded="${isCollapsed ? 'false' : 'true'}">
          <span class="mob-acc-hdr-l">${uiIconImg('util_chevron_right', 13, isCollapsed ? 'mob-ui-ico-chev' : 'mob-ui-ico-chev rot90')} <span>${catDisplayName(cat)}</span></span>
          <span class="mob-sec-bar-val">${fmtUsdPlain(subTot)}</span>
        </button>
        ${
          isCollapsed
            ? ''
            : `<div class="mob-acc-rows">
                ${rows
                  .sort((a, b) => b.val - a.val)
                  .map(
                    (r) => `
                    <button class="mob-acc-row" data-action="mob-mkt-open-item" data-item="${r.itemId}">
                      <span class="mob-acc-name">${esc(r.name)}${itemSupportsQuality(r.itemId) ? ` Q${r.quality}` : ''}</span>
                      <span class="mob-acc-qty">${r.qty.toLocaleString('en-US')}</span>
                      <span class="mob-acc-val">${fmtUsdPlain(r.val)}</span>
                    </button>
                  `
                  )
                  .join('')}
              </div>`
        }
      `;
    })
    .join('');

  const exchCollapsed = Boolean(collapsed['__exchange']);
  const outCollapsed = Boolean(collapsed['__outgoing']);

  return `
    <div class="mob-sheet-scroll" data-scroll-id="mob-wh-total">
      <div class="mob-sec-bar mob-sec-grand">
        <span>Grand Total</span>
        <span class="mob-sec-bar-val">${fmtUsdPlain(grandTotal)}</span>
      </div>
      ${catSections || `<div class="mob-empty-state">Wow! Such empty</div>`}

      <button type="button" class="mob-sec-bar mob-acc-toggle" style="margin-top:8px;" data-action="mob-wh-toggle-cat" data-cat="__exchange" aria-expanded="${exchCollapsed ? 'false' : 'true'}">
        <span class="mob-acc-hdr-l">${uiIconImg('util_chevron_right', 13, exchCollapsed ? 'mob-ui-ico-chev' : 'mob-ui-ico-chev rot90')} <span>Resources on the exchange</span></span>
        ${ordersTotal > 0 ? `<span class="mob-sec-bar-val">${fmtUsdPlain(ordersTotal)}</span>` : ''}
      </button>
      ${
        exchCollapsed
          ? ''
          : openOrders.length === 0
            ? `<div class="mob-empty-state">Wow! Such empty</div>`
            : `<div class="mob-acc-rows">${openOrders
                .map(
                  (o) => `
                  <div class="mob-acc-row">
                    <span class="mob-acc-name">${esc(RESOURCES[o.itemId]?.name ?? o.itemId)}${itemSupportsQuality(o.itemId) ? ` Q${o.quality}` : ''}</span>
                    <span class="mob-acc-qty">${o.quantity.toLocaleString('en-US')}</span>
                    <span class="mob-acc-val">${fmtUsdPlain(o.quantity * o.unitPrice)}</span>
                  </div>`
                )
                .join('')}</div>`
      }

      <button type="button" class="mob-sec-bar mob-acc-toggle" style="margin-top:8px;" data-action="mob-wh-toggle-cat" data-cat="__outgoing" aria-expanded="${outCollapsed ? 'false' : 'true'}">
        <span class="mob-acc-hdr-l">${uiIconImg('util_chevron_right', 13, outCollapsed ? 'mob-ui-ico-chev' : 'mob-ui-ico-chev rot90')} <span>Outgoing contracts</span></span>
        ${outTotal > 0 ? `<span class="mob-sec-bar-val">${fmtUsdPlain(outTotal)}</span>` : ''}
      </button>
      ${
        outCollapsed
          ? ''
          : outgoing.length === 0
            ? `<div class="mob-empty-state">Wow! Such empty</div>`
            : `<div class="mob-acc-rows">${outgoing
                .map(
                  (c) => `
                  <div class="mob-acc-row">
                    <span class="mob-acc-name">${esc(RESOURCES[c.itemId]?.name ?? c.itemId)}${itemSupportsQuality(c.itemId) ? ` Q${c.quality}` : ''}</span>
                    <span class="mob-acc-qty">${c.qty.toLocaleString('en-US')}</span>
                    <span class="mob-acc-val">${fmtUsdPlain(c.qty * c.unitPrice)}</span>
                  </div>`
                )
                .join('')}</div>`
      }
    </div>
  `;
}

function fmtWhCompactQty(n: number): string {
  const v = Math.floor(n);
  if (v >= 1_000_000) {
    const m = v / 1_000_000;
    return `${m >= 10 || Math.abs(m - Math.round(m)) < 0.05 ? Math.round(m) : m.toFixed(1)}m`;
  }
  if (v >= 1_000) {
    const k = v / 1_000;
    return `${k >= 10 || Math.abs(k - Math.round(k)) < 0.05 ? Math.round(k) : k.toFixed(1)}k`;
  }
  return v.toLocaleString('en-US');
}

function fmtWhUnitPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  if (n >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(2)}`;
}

function renderMobileWhInventoryHtml(s: GameState, draft: UiDraft): string {
  const showAll = Boolean(draft.whShowAll);
  type WhItem = { itemId: string; name: string; quality: number; qty: number; unitPrice: number; cat: string };
  const owned: WhItem[] = [];
  const ownedIds = new Set<string>();

  for (const lot of s.inventory) {
    if (lot.qty <= 0) continue;
    const res = RESOURCES[lot.itemId];
    if (!res) continue;
    ownedIds.add(lot.itemId);
    const unitPrice = lot.avgCost > 0 ? lot.avgCost : getSpotPrice(s, lot.itemId, lot.quality);
    owned.push({
      itemId: lot.itemId,
      name: res.name,
      quality: lot.quality,
      qty: Math.floor(lot.qty),
      unitPrice,
      cat: getSimcoCategory(lot.itemId, res.category),
    });
  }

  if (showAll) {
    for (const res of RESOURCE_LIST) {
      if (LEGACY_ITEM_IDS.has(res.id) || ownedIds.has(res.id)) continue;
      owned.push({
        itemId: res.id,
        name: res.name,
        quality: 0,
        qty: 0,
        unitPrice: getSpotPrice(s, res.id, 0),
        cat: getSimcoCategory(res.id, res.category),
      });
    }
  }

  const grouped = new Map<string, WhItem[]>();
  for (const row of owned) {
    if (!grouped.has(row.cat)) grouped.set(row.cat, []);
    grouped.get(row.cat)!.push(row);
  }

  // Matches Screenshot 232017 order: Agriculture, Energy, Resources, then remaining categories
  const whCatOrder = ['agriculture', 'energy', 'resources', 'food', 'construction', 'fashion', 'electronics', 'automotive', 'aerospace', 'research', 'seasonal'];
  const orderedCats = Array.from(grouped.keys()).sort((a, b) => {
    const ia = whCatOrder.indexOf(a);
    const ib = whCatOrder.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const showAllBtn = `<button type="button" class="mob-wh-showall" data-action="wh-toggle-show-all">${showAll ? 'Hide empty' : 'Show all'}</button>`;

  const sectionsHtml =
    orderedCats.length === 0
      ? `<div class="mob-wh-section-head" style="justify-content:flex-end;">${showAllBtn}</div><div class="mob-empty-state">Wow! Such empty</div>`
      : orderedCats
          .map((cat, idx) => {
            const list = (grouped.get(cat) ?? []).sort((a, b) => {
              if ((a.qty > 0) !== (b.qty > 0)) return a.qty > 0 ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
            return `
              <div class="mob-wh-section">
                <div class="mob-wh-section-head">
                  <span class="mob-wh-title">${esc(catDisplayName(cat).toUpperCase())}</span>
                  ${idx === 0 ? showAllBtn : ''}
                </div>
                <div class="mob-wh-grid">
                  ${list
                    .map(
                      (it) => `
                      <button type="button" class="mob-wh-card ${it.qty <= 0 ? 'empty' : ''}" data-action="mob-mkt-open-item" data-item="${it.itemId}">
                        ${itemSupportsQuality(it.itemId) && it.quality > 0 ? `<span class="mob-wh-q">Q${it.quality}</span>` : ''}
                        <div class="mob-wh-card-top">
                          <img class="mob-wh-card-art" src="${getItemArtworkUrl(it.itemId)}" alt="${esc(it.name)}" loading="lazy" />
                          <div class="mob-wh-card-stats">
                            <span class="mob-wh-card-price">${fmtWhUnitPrice(it.unitPrice)}</span>
                            <span class="mob-wh-card-qty">${fmtWhCompactQty(it.qty)}</span>
                          </div>
                        </div>
                        <div class="mob-wh-card-name">${esc(it.name.toUpperCase())}</div>
                      </button>
                    `
                    )
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('');

  return `<div class="mob-sheet-scroll mob-wh-scroll" data-scroll-id="mob-wh-inv">${sectionsHtml}</div>`;
}

function renderContractFlowSummary(s: GameState, kind: 'out' | 'in'): string {
  const active = s.contracts.filter((c) => (kind === 'out' ? c.status === 'pending_outgoing' : c.status === 'incoming'));
  const hist = s.contractHistory.filter((c) => (kind === 'out' ? c.direction === 'buy_from_player' : c.direction === 'sell_to_player'));
  const byItem = new Map<string, { itemId: string; pend: number; d0: number; d1: number; d2: number; v0: number; v1: number; v2: number }>();

  const ensure = (id: string) => {
    if (!byItem.has(id)) byItem.set(id, { itemId: id, pend: 0, d0: 0, d1: 0, d2: 0, v0: 0, v1: 0, v2: 0 });
    return byItem.get(id)!;
  };
  for (const c of active) ensure(c.itemId).pend += c.qty;
  for (const c of hist) {
    const ago = s.day - c.createdDay;
    if (ago < 0 || ago > 2) continue;
    const row = ensure(c.itemId);
    const val = c.qty * c.unitPrice;
    if (ago === 0) {
      row.d0 += c.qty;
      row.v0 += val;
    } else if (ago === 1) {
      row.d1 += c.qty;
      row.v1 += val;
    } else {
      row.d2 += c.qty;
      row.v2 += val;
    }
  }
  const rows = Array.from(byItem.values());
  if (rows.length === 0) return `<div class="mob-empty-state">Wow! Such empty</div>`;

  const tot0 = rows.reduce((a, r) => a + r.v0, 0);
  const tot1 = rows.reduce((a, r) => a + r.v1, 0);
  const tot2 = rows.reduce((a, r) => a + r.v2, 0);

  return `
    <div class="mob-flow-head">
      <span><i>Pending</i></span>
      <span>Today</span>
      <span>Yesterday</span>
      <span>2 days ago</span>
    </div>
    ${rows
      .map((r) => {
        const name = (RESOURCES[r.itemId]?.name ?? r.itemId).toUpperCase();
        return `
          <div class="mob-flow-row">
            <div class="mob-flow-item">
              <span class="mob-flow-chev">›</span>
              <div class="mob-flow-art">
                <span class="mob-flow-name">${esc(name)}</span>
                <img src="${getItemArtworkUrl(r.itemId)}" alt="" />
              </div>
              <span class="mob-flow-pend"><i>${r.pend.toLocaleString()}</i></span>
            </div>
            <span>${r.d0.toLocaleString()}</span>
            <span>${r.d1.toLocaleString()}</span>
            <span>${r.d2.toLocaleString()}</span>
          </div>
        `;
      })
      .join('')}
    <div class="mob-flow-totals">
      <span></span>
      <span>${fmtUsdPlain(tot0)}</span>
      <span>${fmtUsdPlain(tot1)}</span>
      <span>${fmtUsdPlain(tot2)}</span>
    </div>
  `;
}

function renderMobileWhContractsHtml(s: GameState, draft: UiDraft, kind: 'out' | 'in'): string {
  const sort = draft.mobileContractSort || 'date';
  const raw = s.contracts.filter((c) => (kind === 'out' ? c.status === 'pending_outgoing' : c.status === 'incoming'));
  const list: B2BContract[] = [...raw].sort((a, b) => (sort === 'price' ? b.unitPrice - a.unitPrice : b.createdDay - a.createdDay));
  const title = kind === 'out' ? 'Outgoing contracts' : 'Incoming contracts';

  return `
    <div class="mob-sheet-scroll" data-scroll-id="${kind === 'out' ? 'mob-wh-out' : 'mob-wh-in'}">
      <div class="mob-sec-bar">
        <span>${title}</span>
        <span class="mob-sort-toggle">
          <button class="${sort === 'date' ? 'active' : ''}" data-action="mob-ctr-sort" data-sort="date">${sort === 'date' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Date</button>
          <button class="${sort === 'price' ? 'active' : ''}" data-action="mob-ctr-sort" data-sort="price">${sort === 'price' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Price</button>
        </span>
      </div>
      ${
        list.length === 0
          ? `<div class="mob-empty-state">Wow! Such empty</div>`
          : list
              .map((c) => {
                const res = RESOURCES[c.itemId];
                const partner = PARTNERS.find((p) => p.id === c.partnerId);
                return `
                  <div class="mob-ctr-card">
                    <img src="${getItemArtworkUrl(c.itemId)}" alt="" />
                    <div class="mob-ctr-meta">
                      <strong>${c.qty.toLocaleString()} ${esc(res?.name ?? c.itemId)}${itemSupportsQuality(c.itemId) ? ` Q${c.quality}` : ''}</strong>
                      <span>${esc(partner?.name ?? c.partnerId)} · ${fmtBookPrice(c.unitPrice)}/u (${fmtUsdPlain(c.qty * c.unitPrice)})</span>
                    </div>
                    ${
                      kind === 'in'
                        ? `<div class="mob-ctr-btns">
                            <button class="mob-mini-btn accept" data-action="accept-contract" data-id="${c.id}">Accept</button>
                            <button class="mob-mini-btn" data-action="decline-contract" data-id="${c.id}">No</button>
                          </div>`
                        : `<span class="mob-ctr-pend">Pending</span>`
                    }
                  </div>
                `;
              })
              .join('')
      }
      ${
        kind === 'out'
          ? `<div class="mob-sec-bar" style="margin-top:10px;"><span>Recent contracts</span></div>
             <div class="mob-sec-bar" style="margin-top:2px;"><span>Outflow summary</span></div>`
          : `<div class="mob-sec-bar" style="margin-top:10px;"><span>Inflow summary</span></div>`
      }
      ${renderContractFlowSummary(s, kind)}
    </div>
  `;
}

export function renderMobileWarehouseTabHtml(s: GameState, draft: UiDraft): string {
  const sub = draft.mobileWarehouseSubTab || 'inventory';
  let body = '';
  if (sub === 'inventory') body = renderMobileWhInventoryHtml(s, draft);
  else if (sub === 'outgoing') body = renderMobileWhContractsHtml(s, draft, 'out');
  else if (sub === 'incoming') body = renderMobileWhContractsHtml(s, draft, 'in');
  else body = renderMobileWhTotalHtml(s, draft);

  return `
    <div class="mob-page-shell">
      <div class="mob-page-body">
        ${body}
      </div>
      ${renderMobileWarehouseSubNavHtml(sub)}
    </div>
  `;
}

// ================================================================
// HQ SUB-NAV + STATEMENTS / TRANSACTIONS / BONDS (220338, 220334, 220353)
// ================================================================

export function renderMobileHqSubNavHtml(active: HqSubTab | 'executives'): string {
  const items: Array<{ id: HqSubTab | 'executives'; label: string; action: string; attr: string; icon: string }> = [
    { id: 'overview', label: 'Overview', action: 'hq-sub', attr: 'data-sub="overview"', icon: 'hq_charts' },
    { id: 'transactions', label: 'Cash Receipts', action: 'hq-sub', attr: 'data-sub="transactions"', icon: 'hq_statements' },
    { id: 'executives', label: 'Executives', action: 'select-tab', attr: 'data-tab="executives"', icon: 'hq_executives' },
    { id: 'bonds', label: 'Bonds', action: 'hq-sub', attr: 'data-sub="bonds"', icon: 'hq_bonds' },
    { id: 'achievements', label: 'Achievements', action: 'hq-sub', attr: 'data-sub="achievements"', icon: 'star_outline' },
    { id: 'statements', label: 'Warehouse', action: 'select-tab', attr: 'data-tab="warehouse"', icon: 'nav_warehouse' },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-6">
      ${items
        .map(
          (it) => `<button class="mob-subnav-btn ${active === it.id ? 'active' : ''}" data-action="${it.action}" ${it.attr} title="${it.label}" aria-label="${it.label}">${uiIconImg(it.icon, 20, 'mob-ui-ico-subnav')}</button>`
        )
        .join('')}
    </div>
  `;
}

export function renderMobileHqStatementsHtml(s: GameState): string {
  const snaps = s.statementHistory ?? [];
  const latest = snaps[snaps.length - 1];
  const emptyMsg = `<div class="mob-stmt-empty">No data yet, check back tomorrow!</div>`;
  const row = (lbl: string, val: string) => `<div class="mob-stmt-row"><span>${lbl}</span><strong>${val}</strong></div>`;

  return `
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>INCOME STATEMENT</span></div>
      ${
        latest
          ? `<div class="mob-stmt-body">
              ${row('Day', `D${latest.day}`)}
              ${row('Daily Profit', fmtUsd(latest.dailyProfit))}
              ${row('Taxes & Overhead', fmtUsd(-latest.dailyTaxesOverhead))}
            </div>`
          : emptyMsg
      }
    </div>
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>BALANCE SHEET</span></div>
      ${
        latest
          ? `<div class="mob-stmt-body">
              ${row('Cash', fmtUsdPlain(latest.cashEnd))}
              ${row('Inventory', fmtUsdPlain(latest.inventoryValueEnd))}
              ${row('Buildings', fmtUsdPlain(latest.buildingValueEnd))}
              ${row('Bonds Liability', fmtUsd(-latest.bondsLiabilityEnd))}
              ${row('Net Worth', fmtUsdPlain(latest.netWorthEnd))}
            </div>`
          : emptyMsg
      }
    </div>
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>CASHFLOW STATEMENT</span></div>
      ${
        latest
          ? `<div class="mob-stmt-body">
              ${row('Ending Cash', fmtUsdPlain(latest.cashEnd))}
              ${row('Patents Value', fmtUsdPlain(latest.patentValueEnd))}
            </div>`
          : emptyMsg
      }
    </div>
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>FINANCIAL RATIOS</span></div>
      ${
        latest
          ? (() => {
              const assets = Math.max(1, latest.cashEnd + latest.inventoryValueEnd + latest.buildingValueEnd + latest.patentValueEnd);
              const debtRatio = (latest.bondsLiabilityEnd / assets) * 100;
              return `<div class="mob-stmt-body">
                ${row('Debt / Assets', `${debtRatio.toFixed(1)}%`)}
                ${row('Cash Share', `${((latest.cashEnd / assets) * 100).toFixed(1)}%`)}
              </div>`;
            })()
          : emptyMsg
      }
    </div>
  `;
}

function fmtTxFullTime(tsMs: number): string {
  try {
    const d = new Date(tsMs || Date.now());
    const datePart = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const timePart = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${datePart}, ${timePart}`;
  } catch {
    return '';
  }
}

function fmtTxUnitPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (n >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

function buildTxDetailRows(tx: TransactionEntry): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'TIME', value: fmtTxFullTime(tx.timestampMs) },
  ];
  const derivedPrice =
    tx.unitPrice !== undefined && tx.unitPrice > 0
      ? tx.unitPrice
      : tx.qty && tx.qty > 0 && Math.abs(tx.amountUsd) > 0
        ? Math.abs(tx.amountUsd) / tx.qty
        : undefined;
  if (derivedPrice !== undefined) {
    rows.push({ label: 'PRICE', value: fmtTxUnitPrice(derivedPrice) });
  }
  if (tx.quality !== undefined) {
    rows.push({ label: 'QUALITY', value: String(tx.quality) });
  } else if (tx.itemId) {
    rows.push({ label: 'QUALITY', value: '0' });
  }
  if (tx.qty !== undefined && tx.qty > 0) {
    rows.push({ label: 'AMOUNT', value: Math.floor(tx.qty).toLocaleString('en-US') });
  }
  if (tx.buildingType) {
    const bName = BUILDINGS[tx.buildingType]?.name ?? tx.buildingType;
    rows.push({ label: 'BUILDING', value: bName });
  }
  if (tx.buildingLevel !== undefined && tx.buildingLevel > 0) {
    rows.push({ label: 'LEVEL', value: String(tx.buildingLevel) });
  }
  if (tx.buildingName) {
    rows.push({ label: 'BUILDING NAME', value: tx.buildingName });
  }
  return rows;
}

export function renderMobileHqTransactionsHtml(s: GameState, draft?: UiDraft): string {
  // s.transactions is stored newest-first via unshift()
  const txs = (s.transactions ?? []).slice(0, 60);
  const copyIconHtml = uiIconImg('util_copy', 15, 'mob-ui-ico-sm mob-ui-ico-muted');

  return `
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>CASH RECEIPTS AND DISBURSEMENTS</span></div>
      ${
        txs.length === 0
          ? `<div class="mob-stmt-empty">No transactions yet.</div>`
          : `<div class="mob-ledger-list">
              ${txs
                .map((tx, idx) => {
                  const explicit = draft?.expandedTxIds?.[tx.id];
                  const expanded = explicit !== undefined ? explicit : idx < 3;
                  const detailRows = expanded ? buildTxDetailRows(tx) : [];
                  const copySummary = expanded
                    ? `${fmtDateShort(tx.day)} ${tx.label} ${fmtUsd(tx.amountUsd)}\n${detailRows.map((r) => `${r.label}: ${r.value}`).join('\n')}`
                    : '';
                  return `
                    <div class="mob-tx-item ${expanded ? 'expanded' : ''}">
                      <button
                        type="button"
                        class="mob-tx-head"
                        data-action="mob-toggle-tx"
                        data-tx-id="${esc(tx.id)}"
                        data-tx-idx="${idx}"
                        aria-expanded="${expanded ? 'true' : 'false'}"
                      >
                        <div class="mob-ledger-lbl">
                          <span class="mob-ledger-chev">${uiIconImg('util_chevron_right', 13, expanded ? 'mob-ui-ico-chev rot90' : 'mob-ui-ico-chev')}</span>
                          <span class="mob-ledger-date">${fmtDateShort(tx.day)}</span>
                          <span class="mob-ledger-text">${esc(tx.label)}</span>
                        </div>
                        <span class="mob-ledger-amt ${tx.amountUsd < 0 ? 'neg' : ''}">${fmtUsd(tx.amountUsd)}</span>
                      </button>
                      ${
                        expanded
                          ? `<div class="mob-tx-detail">
                              <div class="mob-tx-meta">
                                ${detailRows
                                  .map((r) => `<div class="mob-tx-meta-line"><strong>${r.label}:</strong> <span>${esc(r.value)}</span></div>`)
                                  .join('')}
                              </div>
                              <button
                                type="button"
                                class="mob-tx-copy-btn"
                                data-action="mob-copy-tx"
                                data-copy-text="${esc(copySummary)}"
                                title="Copy details"
                                aria-label="Copy transaction details"
                              >${copyIconHtml}</button>
                            </div>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
    <div style="margin-top:16px;">
      ${renderMobileHqStatementsHtml(s)}
    </div>
  `;
}

export function renderMobileHqBondsHtml(s: GameState, draft: UiDraft): string {
  const cr = getCreditRating(s);
  const bv = getBuildingValue(s);
  const debt = getBondsSoldTotal(s);
  const assets = getBondsPurchasedTotal(s);
  const interestExp = s.issuedBonds.reduce((sum, b) => sum + b.principal * (b.dailyRatePct / 100), 0);
  const interestInc = s.purchasedBonds.reduce((sum, b) => sum + b.principal * (b.dailyRatePct / 100), 0);
  const ratio = bv > 0 ? `${((debt / bv) * 100).toFixed(1)}%` : 'n/a';
  const coverage = interestExp > 0 ? `${((s.cash * 0.05) / interestExp).toFixed(1)}x` : 'n/a';
  const unlocked = s.playerLevel >= BONDS_UNLOCK_LEVEL;
  const custAmt = Math.max(1000, draft.bondCustomPrincipal || 5000);
  const custRate = draft.bondCustomRatePct || cr.fairRatePct;

  return `
    <div class="mob-bond-summary">
      <div class="mob-bond-col-l">
        <div class="mob-bond-kv"><span>Bonds Payable</span><span class="${debt > 0 ? 'neg' : ''}">(-) ${fmtUsdPlain(debt)}</span></div>
        <div class="mob-bond-kv"><span>Interest expense</span><span>(-) ${fmtUsdPlain(interestExp)}/day</span></div>
        <div class="mob-bond-kv"><span>Rating</span><strong>${cr.rating}</strong></div>
        <div class="mob-bond-kv" style="margin-top:8px;"><span>Interest Coverage</span><span>${coverage}</span></div>
        <div class="mob-bond-kv"><span>Debt to Building Ratio</span><span>${ratio}</span></div>
      </div>
      <div class="mob-bond-col-r">
        <div class="mob-bond-kv"><span>${fmtUsdPlain(assets)}</span><span>Investment in bonds</span></div>
        <div class="mob-bond-kv"><span>${fmtUsdPlain(interestInc)}/day</span><span>Interest income</span></div>
        <div class="mob-bond-note">Note: Investment in bonds increases Accounting Overhead</div>
        <button class="mob-exch-guide-link" data-action="drawer-nav" data-tab="library">
          ${uiIconImg('util_guide_news', 14, 'mob-ui-ico-blue-sm')}
          <span>Bonds guide</span>
        </button>
      </div>
    </div>

    ${
      !unlocked
        ? `<div class="mob-bond-lock">
            <h3>Your company is too small to issue bonds</h3>
            <p>Bonds will allow your company to get financing it needs for rapid growth. You will be able to issue bonds at level ${BONDS_UNLOCK_LEVEL}.</p>
            <p>Current level: <strong>${s.playerLevel}</strong>. In the meantime, you can read the <button class="mob-link-btn" data-action="drawer-nav" data-tab="library">Bonds guide</button>.</p>
          </div>`
        : `<div class="mob-stmt-card" style="padding:10px;margin:8px 0;">
            <div style="font-weight:700;font-size:13px;margin-bottom:6px;">Issue Corporate Bond</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <input type="number" min="${BOND_INCREMENT_USD}" step="${BOND_INCREMENT_USD}" value="${custAmt}" data-draft="bondCustomPrincipal" class="mob-mini-input" />
              <input type="number" min="${BOND_MIN_RATE_PCT}" max="${BOND_MAX_RATE_PCT}" step="0.05" value="${custRate}" data-draft="bondCustomRatePct" class="mob-mini-input" style="width:70px;" />
              <button class="mob-mini-btn accept" data-action="issue-bond-custom">Issue</button>
              <button class="mob-mini-btn" data-action="issue-bond" data-amt="5000">$5k</button>
            </div>
          </div>`
    }

    <div class="mob-sec-bar">
      <span>Bonds sold</span>
      <span class="mob-sort-toggle">
        <button class="${(draft.hqBondsSoldSort ?? 'time') === 'time' ? 'active' : ''}" data-action="mob-hq-bond-sold-sort" data-sort="time">${(draft.hqBondsSoldSort ?? 'time') === 'time' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Time</button>
        <button class="${draft.hqBondsSoldSort === 'interest' ? 'active' : ''}" data-action="mob-hq-bond-sold-sort" data-sort="interest">${draft.hqBondsSoldSort === 'interest' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Interest</button>
      </span>
    </div>
    ${
      s.issuedBonds.length === 0
        ? `<div class="mob-bond-none">(none)</div>`
        : [...s.issuedBonds]
            .sort((a, b) =>
              draft.hqBondsSoldSort === 'interest'
                ? b.dailyRatePct - a.dailyRatePct
                : b.maturityCallDay - a.maturityCallDay
            )
            .map(
              (b) => `<div class="mob-ledger-row">
                <span>${fmtUsdPlain(b.principal)} @ ${b.dailyRatePct}%/d (Call D${b.maturityCallDay})</span>
                <button class="mob-mini-btn" ${s.day >= b.maturityCallDay && hasEnoughCash(s, b.principal) ? '' : 'disabled'} data-action="call-bond" data-id="${b.id}">Call</button>
              </div>`
            )
            .join('')
    }

    <div class="mob-sec-bar" style="margin-top:8px;">
      <span>Bonds owned</span>
      <button class="mob-invest-btn" data-action="mob-open-exch-bonds">INVEST IN BONDS</button>
      <span class="mob-sort-toggle">
        <button class="${(draft.hqBondsOwnedSort ?? 'rating') === 'rating' ? 'active' : ''}" data-action="mob-hq-bond-owned-sort" data-sort="rating">${(draft.hqBondsOwnedSort ?? 'rating') === 'rating' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Rating</button>
        <button class="${draft.hqBondsOwnedSort === 'value' ? 'active' : ''}" data-action="mob-hq-bond-owned-sort" data-sort="value">${draft.hqBondsOwnedSort === 'value' ? uiIconImg('util_sort_desc', 13, 'mob-ui-ico-xs') : ''} Value</button>
      </span>
    </div>
    ${
      s.purchasedBonds.length === 0
        ? `<div class="mob-bond-none">(none)</div>`
        : [...s.purchasedBonds]
            .sort((a, b) =>
              draft.hqBondsOwnedSort === 'value'
                ? b.principal - a.principal
                : (RATING_RANK[a.rating] ?? 99) - (RATING_RANK[b.rating] ?? 99)
            )
            .map(
              (b) => `<div class="mob-ledger-row">
                <span>${esc(b.issuerName)} (${b.rating}) ${fmtUsdPlain(b.principal)}</span>
                <span class="pos">${b.dailyRatePct}%/d</span>
              </div>`
            )
            .join('')
    }
    ${
      unlocked && (s.bondMarketListings ?? []).length > 0
        ? `<div class="mob-sec-bar" style="margin-top:8px;"><span>Market Listings</span></div>
           ${s.bondMarketListings
             .slice(0, 6)
             .map(
               (b) => `<div class="mob-ledger-row">
                 <span>${esc(b.issuerName)} <small>${b.rating} · ${b.dailyRatePct}%/d</small></span>
                 <button class="mob-mini-btn accept" data-action="buy-bond-listing" data-id="${b.id}">Buy ${fmtUsdPlain(b.principal)}</button>
               </div>`
             )
             .join('')}`
        : ''
    }
  `;
}

// ================================================================
// EXECUTIVES / BOARD ROOM (Screenshot 220346)
// ================================================================

export function renderMobileExecutivesTabHtml(s: GameState): string {
  const aoPct = getEffectiveAoPct(s);
  const aoInfo = getAccountingOverheadBreakdown(s);
  const salesSpeedPct = Math.round((getRetailSpeedMult(s) - 1) * 100);
  const patentProbPct = (getPatentProbability(s) * 100).toFixed(2);
  const rdSpeedPct = ((getRdSpeedMult(s) - 1) * 100).toFixed(1);
  const hired = Object.values(s.executives).filter((e): e is NonNullable<typeof e> => Boolean(e));
  const totalSal = hired.reduce((sum, e) => sum + e.dailySalary, 0);

  return `
    <div class="mob-page-shell">
      <div class="mob-page-body">
        <div class="mob-sheet-scroll" data-scroll-id="mob-exec" style="padding:8px;">
          <div class="mob-stmt-card">
            <div class="mob-sec-bar mob-sec-caps"><span>BOARD ROOM</span></div>
            <div class="mob-board-intro">
              Hire executives to lower administration overhead, improve patent conversion, speed up retail sales, and raise your accounting threshold.
              <div><button class="mob-link-btn" data-action="drawer-nav" data-tab="library">Executives guide</button></div>
            </div>

            <div class="mob-sec-bar mob-sec-caps" style="background:transparent;"><span>TEAM IMPACT</span></div>
            <div class="mob-impact-list">
              <div class="mob-impact-row"><span>Administration overhead</span><span>${aoPct.toFixed(2)}%</span></div>
              <div class="mob-impact-row"><span>Accounting fees starting at</span><span>${fmtUsdPlain(3_000_000 + aoInfo.cfoLift + (aoInfo.bankLift ?? 0))}</span></div>
              <div class="mob-impact-row"><span>Sales speed</span><span>${salesSpeedPct >= 0 ? '+' : ''}${salesSpeedPct}%</span></div>
              <div class="mob-impact-row"><span>Patent probability</span><span>${patentProbPct}%</span></div>
              <div class="mob-impact-row"><span>Research production speed increase</span><span>${rdSpeedPct}%</span></div>
              <div class="mob-impact-row"><span>Salaries</span><span>${fmtUsdPlain(totalSal)}</span></div>
            </div>
          </div>

          ${
            hired.length > 0
              ? `<div class="mob-stmt-card" style="margin-top:10px;">
                  <div class="mob-sec-bar mob-sec-caps"><span>ACTIVE EXECUTIVES (${hired.length})</span></div>
                  ${hired
                    .map(
                      (e) => `<div class="mob-ledger-row">
                        <div><strong>${esc(e.role)}</strong> · ${esc(e.name)} <small>(Lv.${e.skill})</small></div>
                        <div style="display:flex;gap:4px;align-items:center;">
                          <span class="muted" style="font-size:12px;">${fmtUsdPlain(e.dailySalary)}/d</span>
                          <button class="mob-mini-btn" data-action="dismiss-exec" data-role="${e.role}">Fire</button>
                        </div>
                      </div>`
                    )
                    .join('')}
                </div>`
              : ''
          }

          ${
            s.candidates.length > 0
              ? `<div class="mob-stmt-card" style="margin-top:10px;">
                  <div class="mob-sec-bar mob-sec-caps"><span>AVAILABLE CANDIDATES</span></div>
                  ${s.candidates
                    .slice(0, 6)
                    .map(
                      (c) => `<div class="mob-ledger-row">
                        <div><strong>${esc(c.role)}</strong> · ${esc(c.name)} <small>(Skill ${c.skill})</small></div>
                        <button class="mob-mini-btn accept" ${hasEnoughCash(s, c.hireCost) ? '' : 'disabled'} data-action="hire-exec" data-id="${c.id}">Hire ${fmtUsdPlain(c.hireCost)}</button>
                      </div>`
                    )
                    .join('')}
                </div>`
              : ''
          }

          <button type="button" class="mob-stmt-card mob-pa-card" style="margin-top:10px;" data-action="select-tab" data-tab="chat">
            <div class="mob-sec-bar mob-sec-caps"><span>PERSONAL ASSISTANT</span></div>
            <div class="mob-pa-body">
              ${paPortraitSvg(54)}
              <div class="mob-pa-msg">
                ${uiIconImg('util_mail', 15, 'mob-ui-ico-sm mob-ui-ico-muted')}
                <span>${Math.max(0, s.newsFeed.length - s.notificationsRead) > 0 ? `${Math.max(0, s.newsFeed.length - s.notificationsRead)} new message(s)` : 'no new messages'}</span>
              </div>
            </div>
          </button>

          <div class="mob-stmt-card" style="margin-top:10px;">
            <div class="mob-sec-bar mob-sec-caps"><span>FORMER EXECUTIVES</span></div>
            <div class="mob-stmt-empty">No former executives yet.</div>
          </div>
        </div>
      </div>
      ${renderMobileHqSubNavHtml('executives')}
    </div>
  `;
}

// ================================================================
// MOBILE AI LAB (Batched 10-Company × 3-Pass Inspector + Decisions)
// ================================================================

export function renderMobileAiLabTabHtml(s: GameState, lab: AiLabState): string {
  const st = lab.status;
  const activeModel = lab.preferFallback ? lab.fallbackModel : lab.plannerModel;
  const enabledCount = Object.values(s.aiCompanies ?? {}).filter((c) => c.enabled).length;
  const latestBatch = lab.batchTraces[0];

  const statusTag = st
    ? st.configured
      ? `<span class="tag good" style="font-size:10px;">API READY</span>`
      : `<span class="tag bad" style="font-size:10px;">NOT CONFIGURED</span>`
    : `<span class="tag warn" style="font-size:10px;">CHECKING...</span>`;

  interface MobileDecisionRow {
    company: AiCompanyState;
    entry: AiDecisionLogEntry;
  }

  const allDecisions: MobileDecisionRow[] = [];
  for (const co of Object.values(s.aiCompanies ?? {})) {
    for (const entry of co.decisionLog ?? []) {
      allDecisions.push({ company: co, entry });
    }
  }
  allDecisions.sort((a, b) => (b.entry.timestampMs ?? 0) - (a.entry.timestampMs ?? 0));
  const recent10 = allDecisions.slice(0, 10);

  const recentDecisionsHtml =
    recent10.length > 0
      ? recent10
          .map(({ company, entry }, idx) => {
            const insight = company.lastInsight;
            const plan = company.memory.strategicPlan;
            const matchesLatestInsight =
              insight &&
              insight.event === entry.event &&
              Math.abs((insight.timestampMs ?? 0) - (entry.timestampMs ?? 0)) < 180_000;
            const reasoning = matchesLatestInsight
              ? insight?.reasoningSummary
              : plan?.reasoningSummary;
            const options = matchesLatestInsight
              ? insight?.optionsConsidered
              : plan?.optionsConsidered;
            const timeLabel = entry.timestampMs
              ? new Date(entry.timestampMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '—';
            return `<details ${idx === 0 ? 'open' : ''} class="mob-ailab-dec-item">
              <summary class="mob-ailab-dec-sum">
                <div style="min-width:0;flex:1;">
                  <div style="font-weight:700;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(company.name)} · <span class="mono">${esc(entry.action)}</span></div>
                  <div class="tiny muted">${esc(entry.event)} · ${esc(entry.brain)} · ${esc(timeLabel)}</div>
                </div>
                <span class="tag ${entry.ok ? 'good' : 'bad'}" style="font-size:10px;flex-shrink:0;">${entry.ok ? 'OK' : 'ERR'}</span>
              </summary>
              <div class="mob-ailab-dec-body">
                ${entry.rationale ? `<div style="font-size:12px;line-height:1.45;word-break:break-word;"><strong>Outcome:</strong> ${esc(entry.rationale)}</div>` : ''}
                ${reasoning ? `<div style="font-size:12px;line-height:1.45;word-break:break-word;margin-top:4px;padding-top:4px;border-top:1px dashed var(--border);"><strong>Reasoning:</strong> ${esc(reasoning)}</div>` : ''}
                ${
                  options && options.length > 0
                    ? `<div style="margin-top:4px;font-size:11.5px;">
                        <strong>Options Considered:</strong>
                        <ul style="margin:3px 0 0 16px;padding:0;">
                          ${options.map((opt) => `<li style="word-break:break-word;">${esc(opt)}</li>`).join('')}
                        </ul>
                      </div>`
                    : ''
                }
              </div>
            </details>`;
          })
          .join('')
      : `<div class="tiny muted" style="padding:10px;border:1px dashed var(--border);border-radius:6px;text-align:center;">No single-company or DM decisions logged yet.</div>`;

  return `
    <div class="mob-page-shell">
      <div class="mob-page-body">
        <div class="mob-sheet-scroll mob-ailab-stack" data-scroll-id="mob-ailab">
          <div class="mob-ailab-card">
            <div class="mob-ailab-sec-head">
              <div>
                <div class="mob-ailab-title">AI Experiential Lab</div>
                <div class="tiny muted">2-Pass Simulated Routes (Batch of ${latestBatch?.companyIds.length ?? DEFAULT_AI_BATCH_SIZE} / 400)</div>
              </div>
              ${statusTag}
            </div>

            <div class="mob-ailab-badges">
              <span class="tag info" style="font-size:10.5px;">Model: ${esc(activeModel)}</span>
              <span class="tag" style="font-size:10.5px;">Fallback: ${esc(lab.fallbackModel)}</span>
              <span class="tag" style="font-size:10.5px;">Thinking: ${esc(lab.thinkingLevel)}</span>
              <span class="tag" style="font-size:10.5px;">Rivals: ${enabledCount}/${DEFAULT_AI_BATCH_SIZE}</span>
              <span class="tag" style="font-size:10.5px;">Today: ${s.aiSettings?.callsToday ?? 0} req</span>
            </div>

            ${
              latestBatch
                ? `<div class="mob-ailab-stats">
                    <div><span>Batches</span><strong>${lab.batchTraces.length}</strong></div>
                    <div><span>Last Req</span><strong>${latestBatch.rpdUsed} req</strong></div>
                    <div><span>Saved RPD</span><strong style="color:var(--soft-success-text);">+${latestBatch.savedRpdVsSingle}</strong></div>
                  </div>`
                : ''
            }

            <button
              type="button"
              class="btn btn-primary"
              data-action="ai-lab-run-batch-10"
              ${lab.running ? 'disabled' : ''}
              style="width:100%;min-height:42px;font-weight:700;font-size:13.5px;"
            >
              ${lab.running ? '<span class="ai-btn-spinner"></span>Running 2-Pass Batch...' : `Run ${DEFAULT_AI_BATCH_SIZE}-Company 2-Pass Batch`}
            </button>

            <div class="mob-ailab-subactions">
              <label class="mob-ailab-check">
                <input type="checkbox" data-ailab-check="dryRun" ${lab.dryRun ? 'checked' : ''} />
                <span>Dry-Run</span>
              </label>
              <button type="button" class="btn btn-xs" data-action="ailab-smoke-test" ${lab.running ? 'disabled' : ''}>Smoke Test</button>
              <button type="button" class="btn btn-xs" data-action="ailab-refresh-status">Refresh</button>
            </div>

            ${lab.statusMessage ? `<div class="mob-ailab-status">${esc(lab.statusMessage)}</div>` : ''}
          </div>

          ${
            lab.running
              ? renderAiLoadingCardHtml(
                  `Running ${DEFAULT_AI_BATCH_SIZE}-Company 2-Pass Batch`,
                  lab.statusMessage || `Model: ${activeModel}`,
                  ['Pass 1: Audit & 3 Routes (A/B/C)', 'Local Sim: Item Flows & B2B Matches', 'Pass 2: Improved A2/B2/C2 & Commits']
                )
              : ''
          }

          ${renderBatchRunTracesHtml(lab.batchTraces, {
            compactMobile: true,
            selectedRunId: lab.selectedBatchTraceId ?? undefined,
          })}

          <div class="mob-ailab-card">
            <div class="mob-ailab-sec-head">
              <div>
                <div class="mob-ailab-title">Recent Single-Company / DM Decisions (${recent10.length})</div>
                <div class="tiny muted">Latest 10 live company actions &amp; instant DM responses</div>
              </div>
            </div>
            <div class="mob-ailab-dec-list">
              ${recentDecisionsHtml}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

