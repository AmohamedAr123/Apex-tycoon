import { getItemArtworkUrl } from '../config';
import {
  BONDS_UNLOCK_LEVEL,
  BOND_INCREMENT_USD,
  BOND_MAX_RATE_PCT,
  BOND_MIN_RATE_PCT,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  PARTNERS,
  RESOURCE_LIST,
  RESOURCES,
} from '../data/catalog';
import {
  getAccountingOverheadBreakdown,
  getBondsPurchasedTotal,
  getBondsSoldTotal,
  getBuildingValue,
  getCreditRating,
  getEffectiveAoPct,
  getInventoryValue,
  getLotQty,
  getMarketFeeRate,
  getPatentProbability,
  getQualityOrderBook,
  getRdSpeedMult,
  getRetailSpeedMult,
  getSpotPrice,
  getStockQty,
  hasEnoughCash,
} from '../sim/engine';
import type { B2BContract, GameState, HqSubTab, ResourceCategory, ResourceId } from '../types';
import type { UiDraft } from './render';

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
  if (q <= 0) return '';
  if (q === 1) {
    return `<span class="mob-mkt-q"><svg width="16" height="16" viewBox="0 0 24 24" fill="#f5b301"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg></span>`;
  }
  return `<span class="mob-mkt-q"><b>${q}</b><svg width="16" height="16" viewBox="0 0 24 24" fill="#f5b301"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg></span>`;
}

const SIMCO_ENERGY_IDS = new Set(['power', 'crude_oil', 'methane', 'petrol', 'diesel', 'ethanol']);
const SIMCO_AGRI_EXTRA_IDS = new Set(['seeds']);

export const SIMCO_CATEGORY_ORDER: Array<{ id: string; label: string }> = [
  { id: 'resources', label: 'Resources' },
  { id: 'energy', label: 'Energy' },
  { id: 'agriculture', label: 'Agriculture' },
  { id: 'food', label: 'Food' },
  { id: 'construction', label: 'Construction' },
  { id: 'fashion', label: 'Fashion' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'automotive', label: 'Automotive' },
  { id: 'aerospace', label: 'Aerospace' },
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
  const qual = draft.mobileChartQuality ?? 'all';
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

      <div class="mob-sheet-scroll" style="padding:10px 10px 14px;">
        <div class="mob-chart-card">
          <div class="mob-chart-card-title">CHART RESOLUTION</div>
          <div class="mob-res-grid">
            ${resBtns
              .map(
                (b) => `<button class="mob-res-pill ${res === b.id ? 'active' : ''}" data-action="mob-chart-res" data-res="${b.id}">${b.label}</button>`
              )
              .join('')}
          </div>
          <div class="mob-chart-q-row">
            <select id="mob-chart-q-select" class="mob-chart-q-select" aria-label="Quality filter">
              ${qOpts}
            </select>
          </div>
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
  const items: Array<{ id: UiDraft['mobileMarketSubTab']; label: string; action: string; attr: string; svg: string }> = [
    {
      id: 'resources',
      label: 'Resources',
      action: 'mob-mkt-sub',
      attr: 'data-sub="resources"',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 18c-1.1 0-1.99.9-1.99 2S5.9 22 7 22s2-.9 2-2-.9-2-2-2zm10 0c-1.1 0-1.99.9-1.99 2s.89 2 1.99 2 2-.9 2-2-.9-2-2-2zM7.16 14.26l.03-.12.9-1.64h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49A1 1 0 0 0 20 3.5H5.21l-.94-2H1v2h2l3.6 7.59-1.35 2.44C4.52 15.37 5.48 17 7 17h12v-2H7.42c-.14 0-.25-.11-.26-.24z"/></svg>`,
    },
    {
      id: 'orders',
      label: 'My Orders',
      action: 'mob-mkt-sub',
      attr: 'data-sub="orders"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`,
    },
    {
      id: 'contracts',
      label: 'Contracts',
      action: 'select-tab',
      attr: 'data-tab="contracts"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>`,
    },
    {
      id: 'bonds',
      label: 'Bonds',
      action: 'jump-hq',
      attr: 'data-sub="bonds"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 21h18"/><path d="M5 21V10"/><path d="M9 21V10"/><path d="M15 21V10"/><path d="M19 21V10"/><path d="M2 10l10-6 10 6z"/></svg>`,
    },
    {
      id: 'auctions',
      label: 'Auctions',
      action: 'select-tab',
      attr: 'data-tab="auctions"',
      svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14.7 3.3l6 6-2 2-1.4-1.4-5.2 5.2 1.4 1.4-2 2-6-6 2-2 1.4 1.4 5.2-5.2-1.4-1.4 2-2zM3 19h10v2H3v-2z"/></svg>`,
    },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-5">
      ${items
        .map(
          (it) => `<button class="mob-subnav-btn ${active === it.id ? 'active' : ''}" data-action="${it.action}" ${it.attr} title="${it.label}" aria-label="${it.label}">${it.svg}</button>`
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
  const book = getQualityOrderBook(s, itemId, quality);

  // Order book sweep calculation matching Screenshot 225004:
  // BUY walks cheapest asks upward; SELL walks highest bids downward.
  const sortedBook =
    side === 'buy'
      ? [...book.asks].sort((a, b) => a.price - b.price)
      : [...book.bids].sort((a, b) => b.price - a.price);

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
  const canSubmit = side === 'buy' ? parsed > 0 && hasEnoughCash(s, totalUsd) : parsed > 0 && owned >= parsed;
  const verb = side === 'buy' ? 'BUY' : 'SELL';
  const buttonHtml =
    parsed > 0
      ? `<span class="mob-btn-top">${verb}</span><span class="mob-btn-mid">${fmtUsdPlain(totalUsd)}</span><span class="mob-btn-sub">${fmtBookPrice(avgPrice)} /unit</span>`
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

  const q = Math.max(0, Math.min(12, s.selectedMarketQuality));
  const book = getQualityOrderBook(s, item.id, q);
  const side = draft.mobileMarketSide === 'sell' ? 'sell' : 'buy';

  // In Sim Companies 222632 & 225004:
  // BUY view: highest ask at top, cheapest ask at bottom right above BUY bar.
  // Tapping any company row fills cumulative qty from the cheapest ask up through that row!
  const rawOrders =
    side === 'buy'
      ? [...book.asks].sort((a, b) => b.price - a.price)
      : [...book.bids].sort((a, b) => a.price - b.price);

  // Precompute cumulative qty from the bottom (best price) upward
  const cumQtys: number[] = new Array(rawOrders.length).fill(0);
  let running = 0;
  for (let i = rawOrders.length - 1; i >= 0; i--) {
    running += Math.max(0, Math.round(rawOrders[i].qty));
    cumQtys[i] = running;
  }

  const calc = computeMobileMarketAction(s, item.id, q, draft.mobileMarketQty, side);

  const rowsHtml =
    rawOrders.length === 0
      ? `<div class="mob-empty-state">Wow! Such empty</div>`
      : rawOrders
          .map((ord, idx) => {
            const sellerName = ord.seller ?? (side === 'buy' ? `Trader #${idx + 1}` : `Buyer #${idx + 1}`);
            const rowQ = ord.quality ?? q;
            const rankFromBottom = rawOrders.length - 1 - idx;
            const isFilled = calc.qty > 0 && rankFromBottom < calc.filledCount;
            const isPartialTop = isFilled && rankFromBottom === calc.filledCount - 1 && calc.qty < cumQtys[idx];
            return `
              <button
                type="button"
                class="mob-mkt-row ${isFilled ? 'filled' : ''} ${isPartialTop ? 'partial' : ''}"
                data-action="mob-mkt-pick-row"
                data-cum-qty="${cumQtys[idx]}"
                data-rank-from-bottom="${rankFromBottom}"
                data-row-qty="${Math.round(ord.qty)}"
              >
                <div class="mob-mkt-seller">
                  ${companyAvatarSvg(sellerName)}
                  <span class="mob-mkt-sname">${esc(sellerName)}</span>
                </div>
                <div class="mob-mkt-right">
                  ${qualityBadgeHtml(rowQ)}
                  <span class="mob-mkt-qty">${Math.round(ord.qty).toLocaleString('en-US')}</span>
                  <span class="mob-mkt-price">${fmtBookPrice(ord.price)}</span>
                </div>
              </button>
            `;
          })
          .join('');

  return `
    <div class="mob-mkt-detail">
      <div class="mob-mkt-subheader">
        <button class="mob-mkt-back" data-action="mob-mkt-back">‹ Resources</button>
        <div class="mob-mkt-item-mid">
          <button class="mob-mkt-nav-arr" data-action="mob-mkt-open-item" data-item="${prevItem.id}" aria-label="Previous item">«</button>
          <img class="mob-mkt-item-ico" src="${getItemArtworkUrl(item.id)}" alt="${esc(item.name)}" />
          <span class="mob-mkt-item-name">${esc(item.name)}${q > 0 ? ` Q${q}` : ''}</span>
          <button class="mob-q-help mob-mkt-help-btn" data-action="enc-open-item" data-item="${item.id}" aria-label="Encyclopedia">?</button>
          <button class="mob-mkt-chart-btn" data-action="mob-mkt-toggle-chart" aria-label="Price Chart">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="10" width="3" height="10" rx="0.5"/><rect x="10.5" y="4" width="3" height="16" rx="0.5"/><rect x="17" y="13" width="3" height="7" rx="0.5"/></svg>
          </button>
          <button class="mob-mkt-nav-arr" data-action="mob-mkt-open-item" data-item="${nextItem.id}" aria-label="Next item">»</button>
        </div>
      </div>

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
          <svg class="mob-mkt-pin" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>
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
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="8" x2="19" y2="8"/><polyline points="15 4 19 8 15 12"/><line x1="19" y1="16" x2="5" y2="16"/><polyline points="9 12 5 16 9 20"/></svg>
        </button>
      </div>
    </div>
  `;
}

function renderMobileExchangeOrdersHtml(s: GameState): string {
  const open = s.exchangeOrders.filter((o) => o.status === 'OPEN');
  return `
    <div class="mob-sheet-scroll">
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
                        <strong>${o.type}</strong> ${o.quantity.toLocaleString()} ${esc(res?.name ?? o.itemId)} Q${o.quality} @ ${fmtBookPrice(o.unitPrice)}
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

function renderMobileExchangeGridHtml(s: GameState, draft: UiDraft): string {
  const cats: Array<{ id: string; label: string }> = [
    { id: 'all', label: 'All' },
    ...SIMCO_CATEGORY_ORDER,
  ];
  const q = draft.marketSearch.trim().toLowerCase();
  const activeCat = draft.marketCategory || 'all';
  const items = getTradableItems().filter((r) => {
    const sc = getSimcoCategory(r.id, r.category);
    if (activeCat !== 'all' && sc !== activeCat) return false;
    if (q && !r.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const grouped = new Map<string, typeof items>();
  for (const r of items) {
    const sc = getSimcoCategory(r.id, r.category);
    if (!grouped.has(sc)) grouped.set(sc, []);
    grouped.get(sc)!.push(r);
  }
  const orderedGroups = SIMCO_CATEGORY_ORDER.filter((c) => grouped.has(c.id));

  const sectionsHtml =
    items.length === 0
      ? `<div class="mob-empty-state">No resources match "${esc(draft.marketSearch)}".</div>`
      : orderedGroups
          .map((c) => {
            const list = grouped.get(c.id) ?? [];
            return `
              <div class="mob-sec-bar mob-mkt-cat-head"><span>${c.label}</span></div>
              <div class="mob-mkt-grid">
                ${list
                  .map((r) => {
                    const m = s.market[r.id];
                    const up = m ? m.price >= m.prevPrice : true;
                    const owned = Math.floor(getStockQty(s, r.id, 0));
                    return `
                      <button class="mob-mkt-card" data-action="mob-mkt-open-item" data-item="${r.id}">
                        <img src="${getItemArtworkUrl(r.id)}" alt="${esc(r.name)}" loading="lazy" />
                        <div class="mob-mkt-card-name">${esc(r.name)}</div>
                        <div class="mob-mkt-card-price">${fmtBookPrice(m?.price ?? r.basePrice)} <span class="${up ? 'mob-pos' : 'mob-neg'}">${up ? '↑' : '↓'}</span></div>
                        ${owned > 0 ? `<div class="mob-mkt-card-owned">Owned: ${owned.toLocaleString()}</div>` : ''}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            `;
          })
          .join('');

  return `
    <div class="mob-sheet-scroll">
      <div class="mob-mkt-toolbar">
        <input
          type="text"
          class="mob-mkt-search"
          placeholder="Search resources..."
          value="${esc(draft.marketSearch)}"
          data-draft-input="marketSearch"
        />
        <div class="mob-mkt-cats">
          ${cats
            .map(
              (c) => `<button class="mob-cat-chip ${activeCat === c.id ? 'active' : ''}" data-action="market-cat" data-cat="${c.id}">${c.label}</button>`
            )
            .join('')}
        </div>
      </div>
      ${sectionsHtml}
    </div>
  `;
}

export function renderMobileMarketTabHtml(s: GameState, draft: UiDraft): string {
  const sub = draft.mobileMarketSubTab || 'resources';
  let body = '';
  if (sub === 'orders') {
    body = renderMobileExchangeOrdersHtml(s);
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
  const btns: Array<{ id: UiDraft['mobileWarehouseSubTab']; label: string; svg: string }> = [
    {
      id: 'total',
      label: 'Overview',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polyline points="4 17 4 7"/><polyline points="4 17 20 17"/><polyline points="6 14 10 10 14 13 19 8"/></svg>`,
    },
    {
      id: 'inventory',
      label: 'Warehouse',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="7" y="3" width="10" height="8" rx="1"/><rect x="2" y="12" width="9" height="8" rx="1"/><rect x="13" y="12" width="9" height="8" rx="1"/></svg>`,
    },
    {
      id: 'outgoing',
      label: 'Outgoing',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M12 12l4-4"/><path d="M9 17h6"/></svg>`,
    },
    {
      id: 'incoming',
      label: 'Incoming',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="16" y2="14"/><line x1="8" y1="18" x2="12" y2="18"/></svg>`,
    },
    {
      id: 'stats',
      label: 'Contracts',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polyline points="4 17 4 7"/><line x1="4" y1="17" x2="20" y2="17"/><line x1="8" y1="10" x2="18" y2="10"/><line x1="8" y1="13.5" x2="14" y2="13.5"/></svg>`,
    },
    {
      id: 'rd',
      label: 'R&D',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9.5V3"/></svg>`,
    },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-6">
      ${btns
        .map((b) => {
          const action =
            b.id === 'stats'
              ? 'data-action="select-tab" data-tab="contracts"'
              : b.id === 'rd'
                ? 'data-action="jump-hq" data-sub="rd"'
                : `data-action="mob-wh-sub" data-sub="${b.id}"`;
          return `<button class="mob-subnav-btn ${active === b.id ? 'active' : ''}" ${action} title="${b.label}" aria-label="${b.label}">${b.svg}</button>`;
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

function renderMobileWhTotalHtml(s: GameState): string {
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

  const orderRank = (cat: string) => {
    const idx = SIMCO_CATEGORY_ORDER.findIndex((c) => c.id === cat);
    return idx === -1 ? 99 : idx;
  };
  const catSections = Array.from(groups.entries())
    .sort((a, b) => orderRank(a[0]) - orderRank(b[0]))
    .map(([cat, rows]) => {
      const subTot = rows.reduce((x, r) => x + r.val, 0);
      return `
        <div class="mob-sec-bar">
          <span>⌄ ${catDisplayName(cat)}</span>
          <span class="mob-sec-bar-val">${fmtUsdPlain(subTot)}</span>
        </div>
        <div class="mob-acc-rows">
          ${rows
            .sort((a, b) => b.val - a.val)
            .map(
              (r) => `
              <button class="mob-acc-row" data-action="mob-mkt-open-item" data-item="${r.itemId}">
                <span class="mob-acc-name">${esc(r.name)} Q${r.quality}</span>
                <span class="mob-acc-qty">${r.qty.toLocaleString('en-US')}</span>
                <span class="mob-acc-val">${fmtUsdPlain(r.val)}</span>
              </button>
            `
            )
            .join('')}
        </div>
      `;
    })
    .join('');

  return `
    <div class="mob-sheet-scroll">
      <div class="mob-sec-bar mob-sec-grand">
        <span>Grand Total</span>
        <span class="mob-sec-bar-val">${fmtUsdPlain(grandTotal)}</span>
      </div>
      ${catSections || `<div class="mob-empty-state">Wow! Such empty</div>`}

      <div class="mob-sec-bar" style="margin-top:8px;">
        <span>⌄ Resources on the exchange</span>
        ${ordersTotal > 0 ? `<span class="mob-sec-bar-val">${fmtUsdPlain(ordersTotal)}</span>` : ''}
      </div>
      ${
        openOrders.length === 0
          ? `<div class="mob-empty-state">Wow! Such empty</div>`
          : `<div class="mob-acc-rows">${openOrders
              .map(
                (o) => `
                <div class="mob-acc-row">
                  <span class="mob-acc-name">${esc(RESOURCES[o.itemId]?.name ?? o.itemId)} Q${o.quality}</span>
                  <span class="mob-acc-qty">${o.quantity.toLocaleString('en-US')}</span>
                  <span class="mob-acc-val">${fmtUsdPlain(o.quantity * o.unitPrice)}</span>
                </div>`
              )
              .join('')}</div>`
      }

      <div class="mob-sec-bar" style="margin-top:8px;">
        <span>⌄ Outgoing contracts</span>
        ${outTotal > 0 ? `<span class="mob-sec-bar-val">${fmtUsdPlain(outTotal)}</span>` : ''}
      </div>
      ${
        outgoing.length === 0
          ? `<div class="mob-empty-state">Wow! Such empty</div>`
          : `<div class="mob-acc-rows">${outgoing
              .map(
                (c) => `
                <div class="mob-acc-row">
                  <span class="mob-acc-name">${esc(RESOURCES[c.itemId]?.name ?? c.itemId)} Q${c.quality}</span>
                  <span class="mob-acc-qty">${c.qty.toLocaleString('en-US')}</span>
                  <span class="mob-acc-val">${fmtUsdPlain(c.qty * c.unitPrice)}</span>
                </div>`
              )
              .join('')}</div>`
      }
    </div>
  `;
}

function renderMobileWhInventoryHtml(s: GameState): string {
  const lots = s.inventory.filter((l) => l.qty > 0);
  return `
    <div class="mob-sheet-scroll">
      <div class="mob-sec-bar mob-sec-grand">
        <span>Warehouse Stock</span>
        <span class="mob-sec-bar-val">${fmtUsdPlain(getInventoryValue(s))}</span>
      </div>
      ${
        lots.length === 0
          ? `<div class="mob-empty-state">Wow! Such empty</div>`
          : `<div class="mob-mkt-grid" style="padding:10px;">
              ${lots
                .map((l) => {
                  const res = RESOURCES[l.itemId];
                  const val = l.qty * (l.avgCost > 0 ? l.avgCost : getSpotPrice(s, l.itemId, l.quality));
                  return `
                    <button class="mob-mkt-card" data-action="mob-mkt-open-item" data-item="${l.itemId}">
                      <img src="${getItemArtworkUrl(l.itemId)}" alt="${esc(res?.name ?? l.itemId)}" loading="lazy" />
                      <div class="mob-mkt-card-name">${esc(res?.name ?? l.itemId)} Q${l.quality}</div>
                      <div class="mob-mkt-card-price">${Math.floor(l.qty).toLocaleString()}</div>
                      <div class="mob-mkt-card-owned">${fmtUsdPlain(val)}</div>
                    </button>
                  `;
                })
                .join('')}
            </div>`
      }
    </div>
  `;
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
    <div class="mob-sheet-scroll">
      <div class="mob-sec-bar">
        <span>${title}</span>
        <span class="mob-sort-toggle">
          <button class="${sort === 'date' ? 'active' : ''}" data-action="mob-ctr-sort" data-sort="date">Date</button>
          <span style="opacity:0.5;">↓</span>
          <button class="${sort === 'price' ? 'active' : ''}" data-action="mob-ctr-sort" data-sort="price">Price</button>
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
                      <strong>${c.qty.toLocaleString()} ${esc(res?.name ?? c.itemId)} Q${c.quality}</strong>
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
  const sub = draft.mobileWarehouseSubTab || 'total';
  let body = '';
  if (sub === 'inventory') body = renderMobileWhInventoryHtml(s);
  else if (sub === 'outgoing') body = renderMobileWhContractsHtml(s, draft, 'out');
  else if (sub === 'incoming') body = renderMobileWhContractsHtml(s, draft, 'in');
  else body = renderMobileWhTotalHtml(s);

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
  const items: Array<{ id: HqSubTab | 'executives'; label: string; action: string; attr: string; svg: string }> = [
    {
      id: 'overview',
      label: 'Overview',
      action: 'hq-sub',
      attr: 'data-sub="overview"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polyline points="4 17 4 7"/><polyline points="4 17 20 17"/><polyline points="6 14 10 10 14 13 19 8"/></svg>`,
    },
    {
      id: 'transactions',
      label: 'Cash Receipts',
      action: 'hq-sub',
      attr: 'data-sub="transactions"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><text x="12" y="16.5" text-anchor="middle" font-size="9" fill="currentColor" stroke="none" font-weight="700">$</text></svg>`,
    },
    {
      id: 'executives',
      label: 'Executives',
      action: 'select-tab',
      attr: 'data-tab="executives"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="7" r="3.5"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/></svg>`,
    },
    {
      id: 'bonds',
      label: 'Bonds',
      action: 'hq-sub',
      attr: 'data-sub="bonds"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="9" cy="7" rx="5" ry="2.2"/><path d="M4 7v5c0 1.2 2.2 2.2 5 2.2"/><ellipse cx="15" cy="12" rx="5" ry="2.2"/><path d="M10 12v5c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2v-5"/></svg>`,
    },
    {
      id: 'achievements',
      label: 'Achievements',
      action: 'hq-sub',
      attr: 'data-sub="achievements"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 7.1-1.01L12 2z"/></svg>`,
    },
    {
      id: 'statements',
      label: 'Statements',
      action: 'hq-sub',
      attr: 'data-sub="statements"',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="7" y="3" width="10" height="8" rx="1"/><rect x="2" y="12" width="9" height="8" rx="1"/><rect x="13" y="12" width="9" height="8" rx="1"/></svg>`,
    },
  ];
  return `
    <div class="mob-subnav-bar mob-subnav-6">
      ${items
        .map(
          (it) => `<button class="mob-subnav-btn ${active === it.id ? 'active' : ''}" data-action="${it.action}" ${it.attr} title="${it.label}" aria-label="${it.label}">${it.svg}</button>`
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

export function renderMobileHqTransactionsHtml(s: GameState): string {
  const txs = [...(s.transactions ?? [])].reverse().slice(0, 60);
  const snaps = s.statementHistory ?? [];
  const latest = snaps[snaps.length - 1];
  return `
    <div class="mob-stmt-card">
      <div class="mob-sec-bar mob-sec-caps"><span>CASH RECEIPTS AND DISBURSEMENTS</span></div>
      ${
        txs.length === 0
          ? `<div class="mob-stmt-empty">No transactions yet.</div>`
          : `<div class="mob-ledger-list">
              ${txs
                .map(
                  (tx) => `
                  <div class="mob-ledger-row">
                    <div class="mob-ledger-lbl">
                      <span class="mob-ledger-chev">›</span>
                      <span class="mob-ledger-date">${fmtDateShort(tx.day)}</span>
                      <span class="mob-ledger-text">${esc(tx.label)}</span>
                    </div>
                    <span class="mob-ledger-amt ${tx.amountUsd < 0 ? 'neg' : ''}">${fmtUsd(tx.amountUsd)}</span>
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    </div>
    <div class="mob-stmt-card" style="margin-top:16px;">
      <div class="mob-sec-bar mob-sec-caps"><span>INCOME STATEMENT</span></div>
      ${
        latest
          ? `<div class="mob-stmt-body"><div class="mob-stmt-row"><span>Latest Profit (D${latest.day})</span><strong>${fmtUsd(latest.dailyProfit)}</strong></div></div>`
          : `<div class="mob-stmt-empty">No data yet, check back tomorrow!</div>`
      }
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
        <button class="mob-link-btn" data-action="drawer-nav" data-tab="library">Bonds guide</button>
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
      <span class="mob-sort-toggle"><span>↓ Time</span><span style="opacity:0.55;">Interest</span></span>
    </div>
    ${
      s.issuedBonds.length === 0
        ? `<div class="mob-bond-none">(none)</div>`
        : s.issuedBonds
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
      <button class="mob-invest-btn" ${unlocked ? '' : 'disabled'} data-action="hq-sub" data-sub="bonds">INVEST IN BONDS</button>
      <span class="mob-sort-toggle"><span>↓ Rating</span><span style="opacity:0.55;">Value</span></span>
    </div>
    ${
      s.purchasedBonds.length === 0
        ? `<div class="mob-bond-none">(none)</div>`
        : s.purchasedBonds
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
        <div class="mob-sheet-scroll" style="padding:8px;">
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
