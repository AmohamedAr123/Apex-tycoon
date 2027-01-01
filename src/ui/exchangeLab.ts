import { computeRosterMarketHealth, getRoster200 } from '../ai/roster200';
import { RESOURCES, itemSupportsQuality, sanitizeItemQuality } from '../data/catalog';
import { renderSearchableItemPicker, updateItemPickerButtonDom } from './itemPicker';
import {
  LIVE_COMPANY_EVENT_LOG_MAX,
  LIVE_EXCHANGE_LOG_MAX,
  bookKey,
  getCombinedOrderBookWithPlayer,
  getCompanyEventLog,
  getCompanyOpenOrders,
  getLiveExchangeState,
  isTradeableOnExchange,
  qualityMultiplier,
  sortAsksPriority,
  type LiveExchangeEventType,
  type LiveExchangeLogEntry,
  type LiveExchangeOrder,
  type LiveExchangeState,
  type LivePendingDemandEntry,
  type LiveQualityBook,
  type LiveTriggerResult,
} from '../sim/liveExchange';
import type { GameState, ResourceId } from '../types';

export type ExchangeLabView = 'book' | 'company' | 'stream';
export type ExchangeChartRange = 6 | 24 | 72 | 168 | 720;

export const EXCHANGE_CHART_RANGES: Array<{ hours: ExchangeChartRange; label: string; title: string }> = [
  { hours: 6, label: '6h', title: 'Last 6 hours' },
  { hours: 24, label: '24h', title: 'Last 24 hours' },
  { hours: 72, label: '3d', title: 'Last 3 days (72h)' },
  { hours: 168, label: '1w', title: 'Last 1 week (168h)' },
  { hours: 720, label: '1m', title: 'Last 1 month (720h)' },
];

export interface ExchangeLabUiState {
  activeView: ExchangeLabView;
  selectedItemId: ResourceId;
  selectedQuality: number;
  selectedCompanyId: string;
  companySearch: string;
  companyEventTypeFilter: 'all' | LiveExchangeEventType;
  companyEventSearch: string;
  logTypeFilter: 'all' | LiveExchangeEventType;
  logItemFilter: 'all' | ResourceId;
  logCompanyFilter: string;
  confirmResetOpen: boolean;
  lastResult: LiveTriggerResult | null;
  chartVisibleQualities: boolean[];
  chartRangeHours: ExchangeChartRange;
}

export const EXCHANGE_EVENT_TYPES: LiveExchangeEventType[] = [
  'produce',
  'consume',
  'retail_drain',
  'sink_fill',
  'post_ask',
  'waiting_demand',
  'post_bid',
  'fill',
  'cancel_stale',
  'fee_lost',
  'fee_refunded',
  'learn_adjust',
  'price_tick',
  'player_impact',
  'reserve_inject',
  'reserve_withdraw',
];

const QUALITY_COLORS: string[] = [
  '#64748b', // Q0 slate
  '#3b82f6', // Q1 blue
  '#06b6d4', // Q2 cyan
  '#10b981', // Q3 emerald
  '#84cc16', // Q4 lime
  '#eab308', // Q5 yellow
  '#f97316', // Q6 orange
  '#ef4444', // Q7 red
  '#ec4899', // Q8 pink
  '#a855f7', // Q9 purple
  '#6366f1', // Q10 indigo
  '#14b8a6', // Q11 teal
  '#d97706', // Q12 amber
];

export function createExchangeLabState(): ExchangeLabUiState {
  return {
    activeView: 'book',
    selectedItemId: 'steel',
    selectedQuality: 0,
    selectedCompanyId: '14',
    companySearch: '',
    companyEventTypeFilter: 'all',
    companyEventSearch: '',
    logTypeFilter: 'all',
    logItemFilter: 'all',
    logCompanyFilter: '',
    confirmResetOpen: false,
    lastResult: null,
    chartVisibleQualities: Array.from({ length: 13 }, () => true),
    chartRangeHours: 24,
  };
}

export function ensureChartVisibleQualities(ui: ExchangeLabUiState): boolean[] {
  if (!Array.isArray(ui.chartVisibleQualities) || ui.chartVisibleQualities.length !== 13) {
    ui.chartVisibleQualities = Array.from({ length: 13 }, () => true);
  }
  return ui.chartVisibleQualities;
}

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}$${Math.round(abs).toLocaleString()}`;
  return `${sign}$${abs.toFixed(2)}`;
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtBias(n: number): string {
  return `${n >= 0 ? '+' : ''}${(n * 100).toFixed(2)}% (${n >= 0 ? '+' : ''}${n.toFixed(3)})`;
}

export function getFilteredExchangeLogs(
  s: GameState,
  ui: ExchangeLabUiState
): LiveExchangeLogEntry[] {
  const lex = getLiveExchangeState(s);
  const compQuery = ui.logCompanyFilter.trim().toLowerCase();
  return lex.liveExchangeLog.filter((e) => {
    if (ui.logTypeFilter !== 'all' && e.type !== ui.logTypeFilter) return false;
    if (ui.logItemFilter !== 'all' && e.itemId !== ui.logItemFilter) return false;
    if (compQuery) {
      const hay = `${e.companyId ?? ''} ${e.companyName}`.toLowerCase();
      if (!hay.includes(compQuery)) return false;
    }
    return true;
  });
}

export function getFilteredCompanyEvents(
  s: GameState,
  ui: ExchangeLabUiState,
  companyId?: string
): LiveExchangeLogEntry[] {
  const cid = companyId ?? ui.selectedCompanyId;
  const log = getCompanyEventLog(s, cid);
  const q = ui.companyEventSearch.trim().toLowerCase();
  return log.filter((e) => {
    if (ui.companyEventTypeFilter !== 'all' && e.type !== ui.companyEventTypeFilter) return false;
    if (q) {
      const itemName = e.itemId ? RESOURCES[e.itemId]?.name ?? e.itemId : '';
      const hay = `${e.type} ${itemName} ${e.itemId ?? ''} ${e.reason} ${e.price > 0 ? `$${e.price.toFixed(2)}` : ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

interface QualitySeries {
  quality: number;
  color: string;
  isLiveBook: boolean;
  hasOrdersOrHistory: boolean;
  currentSpot: number;
  spots: number[]; // aligned with shared simHours
}

interface MultiQualityChartData {
  xHours: number[];
  series: QualitySeries[];
}

function bookHasRealActivity(b: LiveQualityBook | undefined): boolean {
  if (!b) return false;
  if (b.asks.length > 0 || b.waitingDemand.length > 0) return true;
  if (b.history.length >= 2) {
    const first = b.history[0].spot;
    for (let i = 1; i < b.history.length; i++) {
      if (Math.abs(b.history[i].spot - first) > 0.0001) return true;
    }
  }
  return false;
}

export function getActiveBookQualitiesForItem(s: GameState, itemId: ResourceId): boolean[] {
  const lex = getLiveExchangeState(s);
  if (!itemSupportsQuality(itemId)) {
    const b0 = lex.books[bookKey(itemId, 0)];
    return Array.from({ length: 13 }, (_, q) => q === 0 && bookHasRealActivity(b0));
  }
  return Array.from({ length: 13 }, (_, q) => bookHasRealActivity(lex.books[bookKey(itemId, q)]));
}

function formatChartRangeLabel(hours: ExchangeChartRange): string {
  return EXCHANGE_CHART_RANGES.find((r) => r.hours === hours)?.label ?? `${hours}h`;
}

function buildMultiQualityChartData(
  lex: LiveExchangeState,
  s: GameState,
  itemId: ResourceId,
  rangeHours: ExchangeChartRange = 24
): MultiQualityChartData {
  const supportsQ = itemSupportsQuality(itemId);
  const maxQ = supportsQ ? 12 : 0;
  const booksByQ: Array<LiveQualityBook | undefined> = Array.from(
    { length: maxQ + 1 },
    (_, q) => lex.books[bookKey(itemId, q)]
  );

  const minHour = Math.max(0, lex.simHour - rangeHours);

  // Collect union of simHours within the selected timeframe across all live books for this item
  const hourSet = new Set<number>();
  for (let q = 0; q <= maxQ; q++) {
    const b = booksByQ[q];
    if (!b) continue;
    for (let i = 0; i < b.history.length; i++) {
      const h = b.history[i].simHour;
      if (h >= minHour) hourSet.add(h);
    }
  }
  if (hourSet.size === 0) {
    hourSet.add(lex.simHour);
  }
  const xHours = Array.from(hourSet).sort((a, b) => a - b);

  const q0Book = booksByQ[0];
  const fallbackQ0Spot = s.market[itemId]?.price ?? RESOURCES[itemId]?.basePrice ?? 1;

  // Map Q0 spots along xHours for clean derived curves when a quality has no live book yet
  const q0Spots: number[] = [];
  if (q0Book && q0Book.history.length > 0) {
    const byHour = new Map<number, number>();
    for (const pt of q0Book.history) byHour.set(pt.simHour, pt.spot);
    let lastVal = q0Book.history[0].spot;
    for (const h of xHours) {
      const exact = byHour.get(h);
      if (exact !== undefined) lastVal = exact;
      q0Spots.push(lastVal);
    }
  } else {
    for (let i = 0; i < xHours.length; i++) q0Spots.push(fallbackQ0Spot);
  }

  const series: QualitySeries[] = [];
  for (let q = 0; q <= maxQ; q++) {
    const b = booksByQ[q];
    const qMult = qualityMultiplier(q);
    const marketLast = s.market[itemId]?.ordersByQuality?.[q]?.lastPrice;
    const hasRealHistory = Boolean(b && b.history.length >= 2);
    const hasLiveOrders = Boolean(b && (b.asks.length > 0 || b.waitingDemand.length > 0));
    const currentSpot =
      b && (hasRealHistory || hasLiveOrders)
        ? b.spot
        : marketLast ?? Math.round(fallbackQ0Spot * qMult * 100) / 100;

    const spots: number[] = [];
    if (hasRealHistory && b) {
      const byHour = new Map<number, number>();
      for (const pt of b.history) byHour.set(pt.simHour, pt.spot);
      let lastVal = b.history[0].spot;
      for (const h of xHours) {
        const exact = byHour.get(h);
        if (exact !== undefined) lastVal = exact;
        spots.push(lastVal);
      }
    } else {
      for (let i = 0; i < xHours.length; i++) {
        spots.push(Math.round(q0Spots[i] * qMult * 100) / 100);
      }
    }

    series.push({
      quality: q,
      color: QUALITY_COLORS[q],
      isLiveBook: hasRealHistory,
      hasOrdersOrHistory: hasRealHistory || hasLiveOrders,
      currentSpot,
      spots,
    });
  }

  return { xHours, series };
}

function renderMultiQualityTogglesHtml(
  chartData: MultiQualityChartData,
  selectedQuality: number,
  visibleQualities: boolean[]
): string {
  return chartData.series
    .map((ser) => {
      const checked = visibleQualities[ser.quality] !== false;
      const isSelected = ser.quality === selectedQuality;
      const cls = `exlab-q-toggle${isSelected ? ' selected' : ''}${checked ? '' : ' unchecked'}`;
      const bookBadge = ser.isLiveBook
        ? ''
        : ' title="No trade history yet — synthetic Q-curve baseline"';
      return `
        <label class="${cls}"${bookBadge}>
          <input type="checkbox" data-exlab-chart-q="${ser.quality}" ${checked ? 'checked' : ''} />
          <span class="exlab-q-swatch" style="background:${ser.color};${ser.isLiveBook ? '' : 'opacity:0.65;border-top:1px dashed ' + ser.color + ';'}"></span>
          <span class="mono">Q${ser.quality}</span>
          <span class="tiny muted mono">$${ser.currentSpot.toFixed(2)}</span>
        </label>
      `;
    })
    .join('');
}

function renderMultiQualitySvgHtml(
  chartData: MultiQualityChartData,
  selectedBook: LiveQualityBook,
  selectedQuality: number,
  visibleQualities: boolean[],
  supportsQ = true,
  rangeHours: ExchangeChartRange = 24
): string {
  const activeSeries = supportsQ
    ? chartData.series.filter((s) => visibleQualities[s.quality] !== false)
    : chartData.series.slice(0, 1);
  if (activeSeries.length === 0) {
    return `<div class="tiny muted" style="padding:22px 10px;text-align:center;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;">All qualities are unchecked. Check one or more qualities above to view their price curves.</div>`;
  }

  const w = 600;
  const h = 188;
  const padL = 52;
  const padR = 34;
  const padT = 16;
  const plotBottom = h - 32;
  const plotW = w - padL - padR;
  const plotH = plotBottom - padT;

  let minS = Infinity;
  let maxS = -Infinity;
  for (const ser of activeSeries) {
    for (const v of ser.spots) {
      if (v < minS) minS = v;
      if (v > maxS) maxS = v;
    }
  }
  if (!Number.isFinite(minS) || !Number.isFinite(maxS)) {
    minS = 0;
    maxS = 1;
  }
  if (maxS - minS < 0.02) {
    const pad = Math.max(0.05, minS * 0.06);
    minS = Math.max(0, minS - pad);
    maxS = maxS + pad;
  }
  const span = Math.max(0.01, maxS - minS);

  const fmtAxisPrice = (val: number) => {
    if (val >= 1000) return `$${Math.round(val).toLocaleString()}`;
    if (val >= 10) return `$${val.toFixed(1)}`;
    return `$${val.toFixed(2)}`;
  };

  // Horizontal grid lines (4 levels)
  const gridLines: string[] = [];
  for (let g = 0; g <= 3; g++) {
    const frac = g / 3;
    const y = padT + frac * plotH;
    const val = maxS - frac * span;
    gridLines.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-width="1" stroke-dasharray="2,3" />` +
        `<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--text-2)" font-family="var(--font-mono)">${fmtAxisPrice(val)}</text>`
    );
  }

  const xCount = chartData.xHours.length;
  const xForIdx = (idx: number) =>
    xCount <= 1 ? padL + plotW : padL + (idx / (xCount - 1)) * plotW;
  const yForPrice = (p: number) => padT + (1 - (p - minS) / span) * plotH;

  // Render unselected checked lines first, selectedQuality last so it sits on top
  const orderedSeries = [...activeSeries].sort((a, b) => {
    if (a.quality === selectedQuality) return 1;
    if (b.quality === selectedQuality) return -1;
    return a.quality - b.quality;
  });

  const endLabels: Array<{ q: number; y: number; color: string; spot: number; isSel: boolean }> = [];
  const lineEls: string[] = [];

  for (const ser of orderedSeries) {
    const isSel = ser.quality === selectedQuality;
    const strokeW = isSel ? 2.6 : 1.5;
    const dash = ser.isLiveBook ? '' : ' stroke-dasharray="4,3"';
    const opacity = isSel ? 1 : 0.86;
    const lastSpot = ser.spots[ser.spots.length - 1];
    const lastY = yForPrice(lastSpot);

    if (xCount <= 1) {
      const yStr = lastY.toFixed(1);
      const lblQ = supportsQ ? `Q${ser.quality}` : 'Spot';
      const titleTip = ser.isLiveBook
        ? `${lblQ}: $${lastSpot.toFixed(2)} (h${chartData.xHours[0]})`
        : `${lblQ}: $${lastSpot.toFixed(2)} (No trade history yet — synthetic Q-curve baseline)`;
      lineEls.push(
        `<line x1="${padL}" y1="${yStr}" x2="${w - padR}" y2="${yStr}" stroke="${ser.color}" stroke-width="${strokeW}"${dash} opacity="${opacity}"><title>${titleTip}</title></line>` +
          `<circle cx="${w - padR}" cy="${yStr}" r="${isSel ? 3.5 : 2.5}" fill="${ser.color}" />`
      );
    } else {
      const pts = ser.spots
        .map((sp, idx) => `${xForIdx(idx).toFixed(1)},${yForPrice(sp).toFixed(1)}`)
        .join(' ');
      const lblQ = supportsQ ? `Q${ser.quality}` : 'Spot';
      const titleTip = ser.isLiveBook
        ? `${lblQ}: $${lastSpot.toFixed(2)} (h${chartData.xHours[xCount - 1]})`
        : `${lblQ}: $${lastSpot.toFixed(2)} (No trade history yet — synthetic Q-curve baseline)`;
      lineEls.push(
        `<polyline fill="none" stroke="${ser.color}" stroke-width="${strokeW}"${dash} opacity="${opacity}" points="${pts}"><title>${titleTip}</title></polyline>` +
          `<circle cx="${(w - padR).toFixed(1)}" cy="${lastY.toFixed(1)}" r="${isSel ? 3.6 : 2.3}" fill="${ser.color}" />`
      );
    }
    endLabels.push({ q: ser.quality, y: lastY, color: ser.color, spot: lastSpot, isSel });
  }

  // Spread right-edge labels gently so nearby qualities don't overlap text
  endLabels.sort((a, b) => a.y - b.y);
  let prevLabelY = -999;
  const labelEls = endLabels
    .map((lbl) => {
      const placedY = Math.max(padT + 8, Math.min(plotBottom, Math.max(lbl.y + 3, prevLabelY + 9.5)));
      prevLabelY = placedY;
      const txt = supportsQ ? `Q${lbl.q}` : 'Spot';
      return `<text x="${w - padR + 4}" y="${placedY.toFixed(1)}" font-size="${lbl.isSel ? '10' : '8.8'}" font-weight="${lbl.isSel ? '700' : '500'}" fill="${lbl.color}" font-family="var(--font-mono)">${txt}</text>`;
    })
    .join('');

  // Selected quality bottom pressure bars matched to the selected timeframe
  const firstH = chartData.xHours[0] ?? 0;
  const lastH = chartData.xHours[xCount - 1] ?? firstH;
  const histTail = selectedBook.history.filter((pt) => pt.simHour >= firstH);
  const midY = h - 14;
  const barW = Math.max(1.2, Math.min(5, (plotW / Math.max(1, histTail.length)) * 0.72));
  const bars =
    histTail.length > 0
      ? histTail
          .map((pt, idx) => {
            const x =
              histTail.length <= 1
                ? padL + plotW * 0.5
                : padL + (idx / (histTail.length - 1)) * plotW;
            const barH = Math.min(11, Math.abs(pt.pressure) * 11);
            const y = pt.pressure >= 0 ? midY - barH : midY;
            const fill = pt.pressure >= 0 ? '#62b144' : '#c9302c';
            return `<rect x="${(x - barW * 0.5).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" fill="${fill}" opacity="0.82"><title>h${pt.simHour}${supportsQ ? ` Q${selectedQuality}` : ''} Pressure: ${pt.pressure >= 0 ? '+' : ''}${pt.pressure.toFixed(3)}</title></rect>`;
          })
          .join('')
      : '';

  const rangeLbl = formatChartRangeLabel(rangeHours);
  const footerNote = !supportsQ
    ? xCount < 2
      ? `Last ${rangeLbl} · Spot price at h${lastH} · Step time to trace curve`
      : `Last ${rangeLbl} · h${firstH} → h${lastH} · Standard commodity · Bottom bars: pressure`
    : xCount < 2
      ? `Last ${rangeLbl} · Spot ladder at h${lastH} (${activeSeries.length}/13 qualities) · Step time to trace curves`
      : `Last ${rangeLbl} · h${firstH} → h${lastH} (${activeSeries.length}/13 qualities shown) · Bottom bars: Q${selectedQuality} pressure`;

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:192px;display:block;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;">
      ${gridLines.join('')}
      <line x1="${padL}" y1="${midY}" x2="${w - padR}" y2="${midY}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="3,3" />
      ${bars}
      ${lineEls.join('')}
      ${labelEls}
      <text x="${padL}" y="${h - 2}" font-size="9.5" fill="var(--text-2)" font-family="var(--font-mono)">${esc(footerNote)}</text>
    </svg>
  `;
}

function renderEventBadge(type: LiveExchangeEventType): string {
  let cls = '';
  if (type === 'fill' || type === 'fee_refunded' || type === 'produce' || type === 'sink_fill' || type === 'reserve_withdraw') cls = 'good';
  else if (type === 'fee_lost' || type === 'cancel_stale') cls = 'bad';
  else if (type === 'post_ask' || type === 'post_bid' || type === 'waiting_demand' || type === 'player_impact') cls = 'blue';
  else if (type === 'learn_adjust' || type === 'price_tick' || type === 'retail_drain' || type === 'reserve_inject') cls = 'warn';
  return `<span class="tag ${cls}" style="font-family:var(--font-mono);font-size:10px;">${type}</span>`;
}

function formatOrderSeq(id: string, createdSeq?: number): string {
  if (typeof createdSeq === 'number' && Number.isFinite(createdSeq)) return `#${createdSeq}`;
  const m = id.match(/(\d+)$/);
  return m ? `#${m[1]}` : esc(id);
}

function buildBookOrderRowsHtml(
  orders: ReturnType<typeof getCombinedOrderBookWithPlayer>['asks'],
  side: 'ask' | 'bid',
  simHour: number,
  spot: number,
  quality: number,
  supportsQ = true
): string {
  if (orders.length === 0) {
    return `<tr><td colspan="7" class="muted" style="text-align:center;padding:10px;">No open ${side === 'ask' ? 'asks' : 'bids'}${supportsQ ? ` at Q${quality}` : ''}.</td></tr>`;
  }
  const safeSpot = Math.max(0.01, spot);
  const priceColor = side === 'ask' ? 'var(--danger-bg)' : 'var(--simco-green)';
  const chunks: string[] = [];
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    const age = Math.max(0, simHour - o.createdSimHour);
    const expiresIn = Math.max(0, o.expiresAtSimHour - simHour);
    const isPlayer = o.ownerId === 'PLAYER';
    const isReserve = Boolean(o.isReserve);
    const pctVsSpot = ((o.unitPrice - spot) / safeSpot) * 100;
    const seqLabel = formatOrderSeq(o.id, o.createdSeq);
    const refundState =
      side === 'ask'
        ? isReserve
          ? '<span class="tag warn" style="font-size:9px;">Low Supply</span>'
          : simHour >= o.feeRefundableAtSimHour
            ? '<span class="tag good" style="font-size:9px;">≥48h refund</span>'
            : `<span class="tag warn" style="font-size:9px;">${Math.max(0, o.feeRefundableAtSimHour - simHour)}h to refund</span>`
        : '<span class="tiny muted">—</span>';

    chunks.push(`
      <tr style="${isReserve ? 'background:var(--soft-warn-bg);' : o.isOverpricedTest ? 'background:var(--soft-warn-bg);' : isPlayer ? 'background:var(--soft-info-bg);' : ''}">
        <td>
          ${
            isPlayer
              ? `<span class="tag blue">PLAYER</span>`
              : isReserve
                ? `<span class="tag warn">RESERVE</span>`
                : `<button class="btn btn-xs" data-action="exlab-inspect-company" data-cid="${o.ownerId}" title="Inspect #${o.ownerId}">#${o.ownerId}</button>`
          }
          <span class="tiny">${esc(o.ownerName)}</span>
        </td>
        <td class="mono tiny muted" title="Order ${esc(o.id)} created at h${o.createdSimHour}">${seqLabel} · h${o.createdSimHour}</td>
        <td class="mono">${Math.floor(o.qty).toLocaleString()}</td>
        <td class="mono" style="font-weight:700;color:${priceColor};">
          $${o.unitPrice.toFixed(2)} <span class="tiny muted">(${pctVsSpot >= 0 ? '+' : ''}${pctVsSpot.toFixed(1)}%)</span>
        </td>
        <td class="mono">${age}h</td>
        <td class="mono">${expiresIn}h</td>
        <td class="mono">${side === 'ask' ? `$${o.feePaid.toFixed(2)}` : '$0.00'} ${refundState}</td>
      </tr>
    `);
  }
  return chunks.join('');
}

function buildWaitingDemandRowsHtml(
  waitingDemand: LivePendingDemandEntry[],
  simHour: number,
  quality: number,
  supportsQ = true
): string {
  if (waitingDemand.length === 0) {
    return `<tr><td colspan="5" class="muted" style="text-align:center;padding:10px;">No unpriced waiting demand${supportsQ ? ` at Q${quality}` : ''}.</td></tr>`;
  }
  const chunks: string[] = [];
  for (let i = 0; i < waitingDemand.length; i++) {
    const d = waitingDemand[i];
    const age = Math.max(0, simHour - d.createdSimHour);
    const isPlayer = d.ownerId === 'PLAYER';
    const itemName = RESOURCES[d.itemId]?.name ?? d.itemId;
    const minQLabel = supportsQ ? `Q${d.minQuality}${d.acceptsHigherQuality ? '+' : ''}` : 'Standard';
    chunks.push(`
      <tr>
        <td>
          ${isPlayer ? `<span class="tag blue">PLAYER</span>` : `<button class="btn btn-xs" data-action="exlab-inspect-company" data-cid="${d.ownerId}" title="Inspect #${d.ownerId}">#${d.ownerId}</button>`}
          <span class="tiny">${esc(d.ownerName)}</span>
        </td>
        <td class="tiny">${esc(itemName)}</td>
        <td class="mono">${minQLabel}</td>
        <td class="mono" style="font-weight:700;color:var(--primary-blue);">${Math.floor(d.qty).toLocaleString()}</td>
        <td class="mono">${age}h <span class="tiny muted">(h${d.createdSimHour})</span></td>
      </tr>
    `);
  }
  return chunks.join('');
}

function buildBookPressureHtml(lastHourPressure: number): string {
  const pressurePct = Math.round(Math.abs(lastHourPressure) * 50);
  const pressureLeft = lastHourPressure < 0 ? 50 - pressurePct : 50;
  const pressureColor = lastHourPressure >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)';
  return `
    <div style="display:flex;justify-content:space-between;font-size:11px;">
      <span class="muted">Last Hour Pressure (-1..+1)</span>
      <strong class="mono" style="color:${pressureColor};">${lastHourPressure >= 0 ? '+' : ''}${lastHourPressure.toFixed(3)}</strong>
    </div>
    <div class="exlab-pressure-track">
      <div class="exlab-pressure-mid"></div>
      <div class="exlab-pressure-fill" style="left:${pressureLeft}%;width:${pressurePct}%;background:${pressureColor};"></div>
    </div>
  `;
}

function buildBookKpisHtml(
  itemName: string,
  quality: number,
  book: LiveQualityBook,
  supportsQ = true
): string {
  const qSuffix = supportsQ ? ` Q${quality}` : '';
  return `
    <div class="kpi-tile"><span class="k">Spot (${esc(itemName)}${qSuffix})</span><span class="v mono">$${book.spot.toFixed(2)}</span></div>
    <div class="kpi-tile"><span class="k">Base Price${supportsQ ? ` (Q${quality})` : ''}</span><span class="v mono">$${book.basePrice.toFixed(2)}</span></div>
    <div class="kpi-tile"><span class="k">Hourly Δ%</span><span class="v mono ${book.lastHourlyDeltaPct >= 0 ? 'pos' : 'neg'}">${fmtPct(book.lastHourlyDeltaPct)}</span></div>
    <div class="kpi-tile"><span class="k">24h Supply / Demand</span><span class="v mono">${Math.round(book.rollingSupply24h).toLocaleString()} / ${Math.round(book.rollingDemand24h).toLocaleString()}</span></div>
    <div class="kpi-tile"><span class="k">24h Volume</span><span class="v mono">${Math.round(book.vol24h).toLocaleString()} u</span></div>
    <div class="kpi-tile"><span class="k">24h VWAP</span><span class="v mono">$${book.vwap24h.toFixed(2)}</span></div>
  `;
}

function buildBookHistoryRowsHtml(book: LiveQualityBook): string {
  return book.history
    .slice()
    .reverse()
    .slice(0, 14)
    .map(
      (pt) => `
        <tr>
          <td class="mono">h${pt.simHour}</td>
          <td class="mono">$${pt.spot.toFixed(2)}</td>
          <td class="mono ${pt.pressure >= 0 ? 'pos' : 'neg'}">${pt.pressure >= 0 ? '+' : ''}${pt.pressure.toFixed(3)}</td>
          <td class="mono ${pt.deltaPct >= 0 ? 'pos' : 'neg'}">${fmtPct(pt.deltaPct)}</td>
          <td class="mono">${Math.round(pt.supply)} / ${Math.round(pt.demand)}</td>
          <td class="mono">${Math.round(pt.vol)}</td>
          <td class="tiny">${esc(pt.reason)}</td>
        </tr>`
    )
    .join('');
}

function buildBookQualityControlHtml(quality: number, supportsQ: boolean): string {
  if (!supportsQ) {
    return `<span>Quality</span><div class="exlab-no-q-pill">No Quality (Standard)</div>`;
  }
  return `<span>Quality</span><select class="exlab-select" data-exlab="selectedQuality">${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${q === quality ? 'selected' : ''}>Q${q}</option>`).join('')}</select>`;
}

function buildChartHeaderControlsHtml(quality: number, supportsQ: boolean): string {
  if (!supportsQ) {
    return `<span class="tiny muted">Standard commodity (single price series)</span>`;
  }
  return `
    <button class="btn btn-xs" data-action="exlab-chart-q-all">All</button>
    <button class="btn btn-xs" data-action="exlab-chart-q-active">Active Books</button>
    <button class="btn btn-xs" id="exlab-chart-btn-only" data-action="exlab-chart-q-selected">Only Q${quality}</button>
    <button class="btn btn-xs" data-action="exlab-chart-q-none">None</button>
  `;
}

function buildChartRangeControlsHtml(selectedRange: ExchangeChartRange): string {
  return `
    <div class="exlab-range-group" id="exlab-chart-range-controls" role="group" aria-label="Chart timeframe">
      ${EXCHANGE_CHART_RANGES.map(
        (r) =>
          `<button class="btn btn-xs${r.hours === selectedRange ? ' btn-primary' : ''}" data-action="exlab-chart-range" data-range="${r.hours}" title="${r.title}">${r.label}</button>`
      ).join('')}
    </div>
  `;
}

function renderMarketBookView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const itemId = isTradeableOnExchange(ui.selectedItemId) ? ui.selectedItemId : 'steel';
  const supportsQ = itemSupportsQuality(itemId);
  const quality = sanitizeItemQuality(itemId, ui.selectedQuality);
  const visibleQualities = ensureChartVisibleQualities(ui);
  const rangeHours: ExchangeChartRange = ui.chartRangeHours || 24;
  const { book, asks, waitingDemand } = getCombinedOrderBookWithPlayer(s, itemId, quality, { readOnly: true });
  const itemMeta = RESOURCES[itemId];
  const itemName = itemMeta?.name ?? itemId;
  const chartData = buildMultiQualityChartData(lex, s, itemId, rangeHours);

  return `
    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-picker-row">
        <div class="exlab-field">
          <span>Commodity</span>
          ${renderSearchableItemPicker({
            pickerId: 'exlab-item',
            scope: 'tradeable',
            value: itemId,
            className: 'exlab-picker-btn',
            ariaLabel: 'Select commodity',
          })}
        </div>
        <div class="exlab-field" id="exlab-book-quality-wrap">
          ${buildBookQualityControlHtml(quality, supportsQ)}
        </div>
        <div class="exlab-pressure-box" id="exlab-book-pressure">
          ${buildBookPressureHtml(book.lastHourPressure)}
        </div>
      </div>

      <div class="kpi-grid" id="exlab-book-kpis" style="margin-top:10px;">
        ${buildBookKpisHtml(itemName, quality, book, supportsQ)}
      </div>
    </div>

    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-sec-head" style="gap:8px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong id="exlab-chart-title">${supportsQ ? `All-Quality Price Graph (${esc(itemName)} · Q0–Q12)` : `Spot Price Graph (${esc(itemName)} · Standard)`}</strong>
          ${buildChartRangeControlsHtml(rangeHours)}
        </div>
        <div id="exlab-chart-header-controls" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
          ${buildChartHeaderControlsHtml(quality, supportsQ)}
        </div>
      </div>
      <div class="exlab-q-toggles" id="exlab-chart-toggles" style="${supportsQ ? '' : 'display:none;'}">
        ${supportsQ ? renderMultiQualityTogglesHtml(chartData, quality, visibleQualities) : ''}
      </div>
      <div id="exlab-chart-svg-wrap">
        ${renderMultiQualitySvgHtml(chartData, book, quality, visibleQualities, supportsQ, rangeHours)}
      </div>
    </div>

    <div class="exlab-grid-2">
      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong id="exlab-asks-title">Asks (Lowest First · ${asks.length})</strong>
          <span class="tiny muted">Lowest price first · Oldest wins ties · 4% seller fee · 48h refund</span>
        </div>
        <div class="exlab-table-wrap" data-scroll-id="exlab-asks">
          <table class="wiki-table">
            <thead>
              <tr><th>Owner</th><th>Seq / Created</th><th>Qty</th><th>Price</th><th>Age</th><th>Expires</th><th>Fee Paid</th></tr>
            </thead>
            <tbody id="exlab-asks-tbody">
              ${buildBookOrderRowsHtml(asks, 'ask', lex.simHour, book.spot, quality, supportsQ)}
            </tbody>
          </table>
        </div>
      </div>

      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong id="exlab-bids-title">Waiting Demand (Unpriced · ${waitingDemand.length})</strong>
          <span class="tiny muted">Unpriced buyer demand · 0% buyer fee · No escrow</span>
        </div>
        <div class="exlab-table-wrap" data-scroll-id="exlab-bids">
          <table class="wiki-table">
            <thead>
              <tr><th>Buyer</th><th>Item</th><th>Min Q</th><th>Qty Waiting</th><th>Age</th></tr>
            </thead>
            <tbody id="exlab-bids-tbody">
              ${buildWaitingDemandRowsHtml(waitingDemand, lex.simHour, quality, supportsQ)}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="sub-card" style="margin-top:10px;">
      <div class="exlab-sec-head">
        <strong id="exlab-history-title">Hourly Price &amp; Pressure Detail (${esc(itemName)}${supportsQ ? ` Q${quality}` : ''})</strong>
        <span class="tiny muted">Shows why price moved each hour</span>
      </div>
      <div class="exlab-table-wrap" style="max-height:190px;">
        <table class="wiki-table">
          <thead>
            <tr><th>Hour</th><th>Spot</th><th>Pressure</th><th>Δ%</th><th>S / D (1h)</th><th>Vol</th><th>Reason</th></tr>
          </thead>
          <tbody id="exlab-history-tbody">
            ${buildBookHistoryRowsHtml(book)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildCompanyOptionsHtml(lex: LiveExchangeState, search: string, selectedId: string): string {
  const qSearch = search.trim().toLowerCase();
  const matching = qSearch
    ? lex.companies.filter((c) => `${c.id} ${c.name} ${c.specialty}`.toLowerCase().includes(qSearch))
    : lex.companies;
  return matching
    .slice(0, lex.companies.length)
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>#${c.id} · ${esc(c.name)} (${esc(c.specialty)})</option>`
    )
    .join('');
}

function buildCompanyKpisHtml(co: LiveExchangeState['companies'][number], openCount: number): string {
  return `
    <div class="kpi-tile"><span class="k">Company</span><span class="v">#${co.id} ${esc(co.name)}</span></div>
    <div class="kpi-tile"><span class="k">Live Cash</span><span class="v mono">${fmtUsd(co.cash)}</span></div>
    <div class="kpi-tile"><span class="k">Trait / Level</span><span class="v">${esc(co.trait)} · Lv.${co.level}</span></div>
    <div class="kpi-tile"><span class="k">Open Orders</span><span class="v mono">${openCount}</span></div>
  `;
}

function buildCompanyBodyHtml(
  lex: LiveExchangeState,
  co: LiveExchangeState['companies'][number],
  openOrders: ReturnType<typeof getCompanyOpenOrders>
): string {
  const stockEntries = Object.entries(co.stock)
    .filter(([, qty]) => qty >= 0.01)
    .sort((a, b) => b[1] - a[1]);

  const memoryList = Object.values(co.memory).sort((a, b) => {
    const scoreA = a.staleCancels * 100 + a.feesLostUsd + Math.abs(a.priceAdjustmentBias) * 1000;
    const scoreB = b.staleCancels * 100 + b.feesLostUsd + Math.abs(b.priceAdjustmentBias) * 1000;
    return scoreB - scoreA;
  });

  return `
    <div class="exlab-grid-2">
      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong>Personality Parameters</strong>
          <span class="tiny muted">${esc(co.specialty)}</span>
        </div>
        <div class="exlab-param-grid">
          <div class="exlab-param"><span>pricingBias</span><strong class="mono">${fmtPct(co.personality.pricingBias * 100)}</strong></div>
          <div class="exlab-param"><span>patienceHours</span><strong class="mono">${co.personality.patienceHours}h</strong></div>
          <div class="exlab-param"><span>restockThresholdHours</span><strong class="mono">${co.personality.restockThresholdHours}h</strong></div>
          <div class="exlab-param"><span>sellTriggerHours</span><strong class="mono">${co.personality.sellTriggerHours}h</strong></div>
          <div class="exlab-param"><span>maxOverpayPct</span><strong class="mono">+${(co.personality.maxOverpayPct * 100).toFixed(1)}%</strong></div>
          <div class="exlab-param"><span>learningRate</span><strong class="mono">${co.personality.learningRate.toFixed(2)}</strong></div>
        </div>

        <div class="exlab-sec-head" style="margin-top:10px;">
          <strong>Active Stock (${stockEntries.length})</strong>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;">
          ${
            stockEntries.length === 0
              ? '<span class="tiny muted">No stock buffered.</span>'
              : stockEntries
                  .map(([k, q]) => {
                    const [idPart, qPart] = k.split(':Q');
                    const name = RESOURCES[idPart]?.name ?? idPart;
                    const qLabel = itemSupportsQuality(idPart) ? `:Q${qPart}` : '';
                    return `<span class="tag" style="font-family:var(--font-mono);font-size:11px;">${esc(name)}${qLabel} <b>${q.toFixed(1)}</b></span>`;
                  })
                  .join('')
          }
        </div>
      </div>

      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong>Open Orders (${openOrders.length})</strong>
          <span class="tiny muted">Age &amp; % vs spot</span>
        </div>
        <div class="exlab-table-wrap">
          <table class="wiki-table">
            <thead>
              <tr><th>Side</th><th>Item</th><th>Qty</th><th>Price (% vs spot)</th><th>Age</th><th>Fee</th></tr>
            </thead>
            <tbody>
              ${
                openOrders.length === 0
                  ? '<tr><td colspan="6" class="muted" style="text-align:center;padding:10px;">No open orders for #' + co.id + '.</td></tr>'
                  : openOrders
                      .map((o) => {
                        const bk = lex.books[`${o.itemId}:Q${o.quality}`];
                        const spot = bk?.spot ?? o.unitPrice;
                        const vsSpot = ((o.unitPrice - spot) / Math.max(0.01, spot)) * 100;
                        const age = Math.max(0, lex.simHour - o.createdSimHour);
                        return `
                        <tr style="${o.isOverpricedTest ? 'background:var(--soft-warn-bg);' : ''}">
                          <td><span class="tag ${o.side === 'ask' ? 'bad' : 'good'}">${o.side.toUpperCase()}</span></td>
                          <td class="tiny">${esc(RESOURCES[o.itemId]?.name ?? o.itemId)}${itemSupportsQuality(o.itemId) ? ` Q${o.quality}` : ''}</td>
                          <td class="mono">${Math.floor(o.qty).toLocaleString()}</td>
                          <td class="mono">$${o.unitPrice.toFixed(2)} <span class="${vsSpot > 5 ? 'neg' : vsSpot < -2 ? 'pos' : 'muted'}">(${vsSpot >= 0 ? '+' : ''}${vsSpot.toFixed(1)}%)</span></td>
                          <td class="mono">${age}h</td>
                          <td class="mono">$${o.feePaid.toFixed(2)}</td>
                        </tr>`;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="sub-card" style="margin-top:10px;">
      <div class="exlab-sec-head">
        <strong>Adaptive Memory per Item</strong>
        <span class="tiny muted">Green = raising margin · Red = lowering after losses</span>
      </div>
      <div class="exlab-table-wrap">
        <table class="wiki-table">
          <thead>
            <tr><th>Item</th><th>staleCancels</th><th>feesLostUsd</th><th>lastFillHoursAgo</th><th>priceAdjustmentBias</th><th>Latest Note</th></tr>
          </thead>
          <tbody>
            ${
              memoryList.length === 0
                ? '<tr><td colspan="6" class="muted" style="text-align:center;padding:10px;">No tracked items.</td></tr>'
                : memoryList
                    .map((m) => {
                      const ago = m.lastFillSimHour === null ? 'Never' : `${Math.max(0, lex.simHour - m.lastFillSimHour)}h ago`;
                      const biasStyle =
                        m.priceAdjustmentBias > 0.0005
                          ? 'background:var(--soft-success-bg);color:var(--soft-success-text);font-weight:700;'
                          : m.priceAdjustmentBias < -0.0005
                            ? 'background:var(--soft-danger-bg);color:var(--soft-danger-text);font-weight:700;'
                            : 'color:var(--text-2);';
                      return `
                      <tr>
                        <td><strong>${esc(RESOURCES[m.itemId]?.name ?? m.itemId)}</strong>${itemSupportsQuality(m.itemId) ? ` <span class="q-badge q${m.quality}">Q${m.quality}</span>` : ''}</td>
                        <td class="mono">${m.staleCancels}</td>
                        <td class="mono ${m.feesLostUsd > 0 ? 'neg' : ''}">$${m.feesLostUsd.toFixed(2)}</td>
                        <td class="mono">${ago}</td>
                        <td class="mono" style="${biasStyle}">${fmtBias(m.priceAdjustmentBias)}</td>
                        <td class="tiny">${esc(m.lastNote)}</td>
                      </tr>`;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildCompanyEventRowsHtml(
  filtered: LiveExchangeLogEntry[],
  companyId: string,
  companyName: string
): string {
  if (filtered.length === 0) {
    return `<tr><td colspan="9" class="muted" style="text-align:center;padding:14px;">No tracked events for #${esc(companyId)} ${esc(companyName)} yet. Step time or trigger a company action above to build its long event track.</td></tr>`;
  }
  return filtered
    .slice()
    .reverse()
    .map(
      (e) => `
      <tr>
        <td class="mono">h${e.simHour}</td>
        <td class="mono tiny muted">#${e.seq}</td>
        <td>${renderEventBadge(e.type)}</td>
        <td class="tiny">${e.itemId ? `${esc(RESOURCES[e.itemId]?.name ?? e.itemId)}${itemSupportsQuality(e.itemId) ? ` Q${e.quality ?? 0}` : ''}` : '—'}</td>
        <td class="mono">${e.qty > 0 ? e.qty.toLocaleString() : '—'}</td>
        <td class="mono">${e.price > 0 ? `$${e.price.toFixed(2)}` : '—'}</td>
        <td class="mono ${e.feeUsd > 0 ? 'neg' : ''}">${e.feeUsd > 0 ? `$${e.feeUsd.toFixed(2)}` : '—'}</td>
        <td class="mono ${e.deltaUsd > 0 ? 'pos' : e.deltaUsd < 0 ? 'neg' : ''}">${e.deltaUsd !== 0 ? fmtUsd(e.deltaUsd) : '—'}</td>
        <td class="tiny">${esc(e.reason)}</td>
      </tr>`
    )
    .join('');
}

function renderCompanyBehaviorView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
  const openOrders = getCompanyOpenOrders(lex, co.id);
  const filteredEvents = getFilteredCompanyEvents(s, ui, co.id);

  return `
    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-picker-row">
        <label class="exlab-field">
          <span>Filter ${lex.companies.length} Companies</span>
          <input type="text" class="search-input" style="margin:0;min-width:160px;" placeholder="ID, name, specialty..." value="${esc(ui.companySearch)}" data-exlab-input="companySearch" />
        </label>
        <label class="exlab-field" style="flex:1;min-width:240px;">
          <span>Selected Company (0..${Math.max(0, lex.companies.length - 1)})</span>
          <select class="exlab-select" data-exlab="selectedCompanyId" data-search="${esc(ui.companySearch)}">
            ${buildCompanyOptionsHtml(lex, ui.companySearch, co.id)}
          </select>
        </label>
        <div style="display:flex;gap:4px;align-items:flex-end;">
          <button class="btn btn-xs" data-action="exlab-prev-company">← Prev</button>
          <button class="btn btn-xs" data-action="exlab-next-company">Next →</button>
        </div>
      </div>

      <div class="kpi-grid" id="exlab-company-kpis" style="margin-top:10px;">
        ${buildCompanyKpisHtml(co, openOrders.length)}
      </div>
    </div>

    <div id="exlab-company-body">
      ${buildCompanyBodyHtml(lex, co, openOrders)}
    </div>

    <div class="sub-card" id="exlab-company-events-card" style="margin-top:10px;">
      <div class="exlab-sec-head" style="flex-wrap:wrap;gap:6px;">
        <div>
          <strong id="exlab-co-events-title">Long Event Track (#${co.id} ${esc(co.name)} · max ${LIVE_COMPANY_EVENT_LOG_MAX})</strong>
          <div class="tiny muted">Dedicated per-company history · Captures buys, sales, production, consumption, retail drain, fees &amp; learning</div>
        </div>
        <span class="tiny muted" id="exlab-co-event-count">Showing ${filteredEvents.length} of ${co.eventLog.length} entries</span>
      </div>

      <div class="exlab-picker-row" style="margin:8px 0;">
        <label class="exlab-field">
          <span>Event Type</span>
          <select class="exlab-select" id="exlab-co-event-type" data-exlab="companyEventTypeFilter">
            <option value="all" ${ui.companyEventTypeFilter === 'all' ? 'selected' : ''}>All Types (${co.eventLog.length})</option>
            ${EXCHANGE_EVENT_TYPES.map(
              (t) => `<option value="${t}" ${ui.companyEventTypeFilter === t ? 'selected' : ''}>${t}</option>`
            ).join('')}
          </select>
        </label>
        <label class="exlab-field" style="flex:1;min-width:180px;">
          <span>Filter Item / Reason</span>
          <input type="text" class="search-input" style="margin:0;" placeholder="e.g. Steel, fee, Sold, Q3..." value="${esc(ui.companyEventSearch)}" data-exlab-input="companyEventSearch" />
        </label>
        <div style="display:flex;gap:6px;align-items:flex-end;">
          <button class="btn btn-xs" data-action="exlab-co-clear-log">Clear Track</button>
          <button class="btn btn-xs btn-primary" id="exlab-co-copy-json-btn" data-action="exlab-co-copy-json">Copy JSON (${filteredEvents.length})</button>
        </div>
      </div>

      <div class="exlab-table-wrap" data-scroll-id="exlab-co-events" style="max-height:420px;">
        <table class="wiki-table">
          <thead>
            <tr><th>Hour</th><th>Seq</th><th>Type</th><th>Item</th><th>Qty</th><th>Price</th><th>Fee</th><th>Δ USD</th><th>Reason</th></tr>
          </thead>
          <tbody id="exlab-co-events-tbody">
            ${buildCompanyEventRowsHtml(filteredEvents, co.id, co.name)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function buildStreamRowsHtml(filtered: LiveExchangeLogEntry[]): string {
  if (filtered.length === 0) {
    return '<tr><td colspan="10" class="muted" style="text-align:center;padding:16px;">No matching events yet. Click a trigger above (e.g. Run 1h Exchange Tick or Force Overpriced Ask) to observe live decisions.</td></tr>';
  }
  return filtered
    .slice()
    .reverse()
    .map(
      (e) => `
      <tr>
        <td class="mono">h${e.simHour}</td>
        <td class="mono tiny muted">#${e.seq}</td>
        <td>${renderEventBadge(e.type)}</td>
        <td class="tiny">${e.companyId ? (e.companyId === 'PLAYER' ? '<b>PLAYER</b>' : `#${e.companyId} ${esc(e.companyName)}`) : esc(e.companyName)}</td>
        <td class="tiny">${e.itemId ? `${esc(RESOURCES[e.itemId]?.name ?? e.itemId)}${itemSupportsQuality(e.itemId) ? ` Q${e.quality ?? 0}` : ''}` : '—'}</td>
        <td class="mono">${e.qty > 0 ? e.qty.toLocaleString() : '—'}</td>
        <td class="mono">${e.price > 0 ? `$${e.price.toFixed(2)}` : '—'}</td>
        <td class="mono ${e.feeUsd > 0 ? 'neg' : ''}">${e.feeUsd > 0 ? `$${e.feeUsd.toFixed(2)}` : '—'}</td>
        <td class="mono ${e.deltaUsd > 0 ? 'pos' : e.deltaUsd < 0 ? 'neg' : ''}">${e.deltaUsd !== 0 ? fmtUsd(e.deltaUsd) : '—'}</td>
        <td class="tiny">${esc(e.reason)}</td>
      </tr>`
    )
    .join('');
}

function renderEventStreamView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const filtered = getFilteredExchangeLogs(s, ui);

  return `
    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-picker-row">
        <label class="exlab-field">
          <span>Event Type</span>
          <select class="exlab-select" data-exlab="logTypeFilter">
            <option value="all" ${ui.logTypeFilter === 'all' ? 'selected' : ''}>All Types (${lex.liveExchangeLog.length})</option>
            ${EXCHANGE_EVENT_TYPES.map(
              (t) => `<option value="${t}" ${ui.logTypeFilter === t ? 'selected' : ''}>${t}</option>`
            ).join('')}
          </select>
        </label>
        <div class="exlab-field">
          <span>Item</span>
          ${renderSearchableItemPicker({
            pickerId: 'exlab-log-item',
            scope: 'tradeable',
            value: ui.logItemFilter,
            allowAll: true,
            allLabel: 'All Items',
            className: 'exlab-picker-btn',
            ariaLabel: 'Filter events by item',
          })}
        </div>
        <label class="exlab-field" style="flex:1;min-width:160px;">
          <span>Company ID / Name</span>
          <input type="text" class="search-input" style="margin:0;" placeholder="e.g. 14 or Steel or PLAYER" value="${esc(ui.logCompanyFilter)}" data-exlab-input="logCompanyFilter" />
        </label>
        <div style="display:flex;gap:6px;align-items:flex-end;">
          <button class="btn btn-xs" data-action="exlab-clear-log">Clear Log</button>
          <button class="btn btn-xs btn-primary" id="exlab-copy-json-btn" data-action="exlab-copy-json">Copy JSON (${filtered.length})</button>
        </div>
      </div>
    </div>

    <div class="sub-card">
      <div class="exlab-sec-head">
        <strong>Chronological Event Trace Stream (Ring Buffer max 250)</strong>
        <span class="tiny muted" id="exlab-stream-count">Showing ${filtered.length} of ${lex.liveExchangeLog.length} entries</span>
      </div>
      <div class="exlab-table-wrap" data-scroll-id="exlab-stream" style="max-height:460px;">
        <table class="wiki-table">
          <thead>
            <tr><th>Hour</th><th>Seq</th><th>Type</th><th>Company</th><th>Item</th><th>Qty</th><th>Price</th><th>Fee</th><th>Δ USD</th><th>Reason</th></tr>
          </thead>
          <tbody id="exlab-stream-tbody">
            ${buildStreamRowsHtml(filtered)}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderResetSlotHtml(confirmResetOpen: boolean): string {
  return confirmResetOpen
    ? `<span class="exlab-confirm-inline">
        <span class="tiny">Reset books &amp; logs?</span>
        <button class="btn btn-xs btn-danger" data-action="exlab-reset-confirm">Confirm Reset</button>
        <button class="btn btn-xs" data-action="exlab-reset-cancel">Cancel</button>
      </span>`
    : `<button class="btn btn-xs btn-danger" data-action="exlab-reset-ask">Reset Live Exchange State</button>`;
}

function renderStatusBannerHtml(lastResult: LiveTriggerResult | null): string {
  if (!lastResult) return '';
  return `<div class="exlab-status-banner ${lastResult.ok ? 'ok' : 'skip'}">
    <strong>${lastResult.ok ? '✓' : '•'} ${esc(lastResult.summary)}</strong>
    ${lastResult.details ? `<div class="tiny" style="margin-top:2px;opacity:0.9;">${esc(lastResult.details)}</div>` : ''}
  </div>`;
}

function renderViewContent(s: GameState, ui: ExchangeLabUiState): string {
  if (ui.activeView === 'book') return renderMarketBookView(s, ui);
  if (ui.activeView === 'company') return renderCompanyBehaviorView(s, ui);
  return renderEventStreamView(s, ui);
}

function renderMarketHealthStripHtml(lex: LiveExchangeState): string {
  const roster = getRoster200(lex.seed);
  const activePerBatch = Math.ceil(lex.companies.length / 4);
  const health = computeRosterMarketHealth(roster, activePerBatch);
  const orphanCls = health.orphanCount === 0 ? 'good' : 'bad';
  const keys: Array<{ id: ResourceId; label: string }> = [
    { id: 'power', label: 'Power' },
    { id: 'water', label: 'Water' },
    { id: 'transport', label: 'Transport' },
    { id: 'steel', label: 'Steel' },
  ];
  const pills = keys
    .map(({ id, label }) => {
      const b = health.backbone[id];
      if (!b) return '';
      const inBand = Number.isFinite(b.ratio) && b.ratio >= 0.75 && b.ratio <= 1.35;
      const ratioText = Number.isFinite(b.ratio)
        ? `${b.ratio.toFixed(2)}x`
        : b.surplus > 0
          ? 'Surp'
          : '1.00x';
      const title = `${label} S/D: ${b.surplus.toLocaleString()}/d surplus vs ${b.deficit.toLocaleString()}/d deficit`;
      return `<span class="tag ${inBand ? 'good' : 'warn'}" title="${esc(title)}" style="font-family:var(--font-mono);font-size:11px;">${label} S/D ${ratioText}</span>`;
    })
    .join('');

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <strong style="font-size:11px;text-transform:uppercase;letter-spacing:0.04em;">Market Health</strong>
        <span class="tag blue" style="font-family:var(--font-mono);font-size:11px;">${health.companyCount} companies · ${health.activePerBatch} active/batch</span>
        <span class="tag ${orphanCls}" style="font-family:var(--font-mono);font-size:11px;" title="Tradeable (item, Q) deficits without any supplier at Q >= reqQ">Orphan Qs: ${health.orphanCount}</span>
      </div>
      <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
        ${pills}
      </div>
    </div>
  `;
}

export function buildExchangeLabExportPayload(s: GameState, ui: ExchangeLabUiState) {
  const lex = getLiveExchangeState(s);
  const selectedCo = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];

  const marketSummary: Record<
    string,
    {
      itemId: ResourceId;
      quality: number;
      spot: number;
      basePrice: number;
      prevSpot: number;
      deltaPct: number;
      pressure: number;
      vol24h: number;
      vwap24h: number;
      rollingSupply24h: number;
      rollingDemand24h: number;
      organicAskDepth: number;
      organicSellerCount: number;
      openAskCount: number;
      openAskQty: number;
      waitingDemandQty: number;
      lowestAskPrice: number | null;
      highestAskPrice: number | null;
    }
  > = {};

  const crashedCandidates: Array<{
    key: string;
    itemId: ResourceId;
    quality: number;
    spot: number;
    basePrice: number;
    floorPrice: number;
    spotToBaseRatio: number;
    openAskQty: number;
    waitingDemandQty: number;
    pressure: number;
  }> = [];

  const blockedCandidates: Array<{
    key: string;
    itemId: ResourceId;
    quality: number;
    waitingDemandQty: number;
    openAskQty: number;
    spot: number;
    basePrice: number;
    blockedReasons: Record<string, number>;
  }> = [];

  const allAsks: LiveExchangeOrder[] = [];
  const allWaitingDemand: Array<LivePendingDemandEntry & { bookKey: string }> = [];

  for (const book of Object.values(lex.books)) {
    let openAskQty = 0;
    let organicAskDepth = 0;
    const organicSellers = new Set<string>();
    let lowestAskPrice: number | null = null;
    let highestAskPrice: number | null = null;
    for (const ask of book.asks) {
      openAskQty += ask.qty;
      if (!ask.isReserve && ask.qty > 0) {
        organicAskDepth += ask.qty;
        organicSellers.add(ask.ownerId);
      }
      if (lowestAskPrice === null || ask.unitPrice < lowestAskPrice) lowestAskPrice = ask.unitPrice;
      if (highestAskPrice === null || ask.unitPrice > highestAskPrice) highestAskPrice = ask.unitPrice;
      allAsks.push(ask);
    }

    let waitingDemandQty = 0;
    const blockedReasons: Record<string, number> = {};
    for (const wd of book.waitingDemand) {
      waitingDemandQty += wd.qty;
      const reasonKey = wd.blockedReason ?? 'unspecified';
      blockedReasons[reasonKey] = (blockedReasons[reasonKey] ?? 0) + wd.qty;
      allWaitingDemand.push({ bookKey: book.key, ...wd });
    }

    marketSummary[book.key] = {
      itemId: book.itemId,
      quality: book.quality,
      spot: book.spot,
      basePrice: book.basePrice,
      prevSpot: book.prevSpot,
      deltaPct: book.lastHourlyDeltaPct,
      pressure: book.lastHourPressure,
      vol24h: book.vol24h,
      vwap24h: book.vwap24h,
      rollingSupply24h: book.rollingSupply24h,
      rollingDemand24h: book.rollingDemand24h,
      organicAskDepth: Math.round(organicAskDepth),
      organicSellerCount: organicSellers.size,
      openAskCount: book.asks.length,
      openAskQty: Math.round(openAskQty),
      waitingDemandQty: Math.round(waitingDemandQty),
      lowestAskPrice,
      highestAskPrice,
    };

    const floorPrice = Math.round(book.basePrice * 0.45 * 100) / 100;
    const spotToBaseRatio = book.basePrice > 0 ? Math.round((book.spot / book.basePrice) * 10000) / 10000 : 1;
    crashedCandidates.push({
      key: book.key,
      itemId: book.itemId,
      quality: book.quality,
      spot: book.spot,
      basePrice: book.basePrice,
      floorPrice,
      spotToBaseRatio,
      openAskQty: Math.round(openAskQty),
      waitingDemandQty: Math.round(waitingDemandQty),
      pressure: book.lastHourPressure,
    });

    if (waitingDemandQty > 0) {
      blockedCandidates.push({
        key: book.key,
        itemId: book.itemId,
        quality: book.quality,
        waitingDemandQty: Math.round(waitingDemandQty),
        openAskQty: Math.round(openAskQty),
        spot: book.spot,
        basePrice: book.basePrice,
        blockedReasons,
      });
    }
  }

  crashedCandidates.sort((a, b) => a.spotToBaseRatio - b.spotToBaseRatio || b.openAskQty - a.openAskQty);
  blockedCandidates.sort((a, b) => b.waitingDemandQty - a.waitingDemandQty || a.openAskQty - b.openAskQty);
  allAsks.sort(sortAsksPriority);

  const openAsks = allAsks.map((a) => ({
    ownerId: a.ownerId,
    itemId: a.itemId,
    quality: a.quality,
    qty: a.qty,
    unitPrice: a.unitPrice,
    createdSimHour: a.createdSimHour,
    createdSeq: a.createdSeq ?? null,
    feePaid: a.feePaid,
  }));

  return {
    meta: {
      simHour: lex.simHour,
      exportedAt: new Date().toISOString(),
      totalCompanies: lex.companies.length,
      activeBatchIdx: lex.simHour % 4,
      totalBooks: Object.keys(lex.books).length,
      logCount: lex.liveExchangeLog.length,
      priceTickLogCount: lex.priceTickLog.length,
    },
    marketSummary,
    topCrashedItems: crashedCandidates.slice(0, 15),
    topBlockedDemand: blockedCandidates.slice(0, 15),
    openAsks,
    waitingDemand: allWaitingDemand,
    eventLog: lex.liveExchangeLog,
    priceTickLog: lex.priceTickLog,
    selectedCompany: {
      id: selectedCo.id,
      name: selectedCo.name,
      level: selectedCo.level,
      specialty: selectedCo.specialty,
      trait: selectedCo.trait,
      cash: selectedCo.cash,
      personality: selectedCo.personality,
      stock: selectedCo.stock,
      openOrders: getCompanyOpenOrders(lex, selectedCo.id),
      memory: selectedCo.memory,
      itemFlows: selectedCo.itemFlows,
    },
  };
}

export function renderExchangeLabTab(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const selectedCo = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
  const selectedItemMeta = RESOURCES[ui.selectedItemId] ?? RESOURCES.steel;
  const activePerBatch = Math.ceil(lex.companies.length / 4);

  const selectedItemSupportsQ = itemSupportsQuality(selectedItemMeta.id);
  const selectedItemTag = selectedItemSupportsQ
    ? `${selectedItemMeta.name} Q${sanitizeItemQuality(selectedItemMeta.id, ui.selectedQuality)}`
    : selectedItemMeta.name;

  return `
    <div class="panel exlab-shell" data-scroll-id="exlab-scroll">
      <div class="panel-header" style="flex-wrap:wrap;gap:8px;">
        <div>
          <div class="panel-title">
            Experimental Live Exchange Inspector
            <span class="tag warn" style="font-size:10px;vertical-align:middle;">EXPERIMENTAL</span>
          </div>
          <div class="panel-sub" id="exlab-hdr-stats">
            ${lex.companies.length}-Company Supply/Demand Engine · SimHour <b class="mono">h${lex.simHour}</b> ·
            Books <b class="mono">${Object.keys(lex.books).length}</b> ·
            Log <b class="mono">${lex.liveExchangeLog.length}/${LIVE_EXCHANGE_LOG_MAX}</b> ·
            Player cash &amp; save isolated
          </div>
        </div>
        <div class="filter-row" style="margin:0;">
          <button class="btn btn-xs ${ui.activeView === 'book' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="book">1. Market / Order Book</button>
          <button class="btn btn-xs ${ui.activeView === 'company' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="company" id="exlab-btn-view-company">2. Company Behavior (#${selectedCo.id})</button>
          <button class="btn btn-xs ${ui.activeView === 'stream' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="stream" id="exlab-btn-view-stream">3. Event Trace Stream (${lex.liveExchangeLog.length})</button>
          <button class="btn btn-xs btn-success" data-action="exlab-export-all-json" title="Download full Live Exchange snapshot (.json)">Export All JSON</button>
        </div>
      </div>

      <div class="sub-card" id="exlab-market-health" data-health-sig="${lex.seed}:${lex.companies.length}" style="margin-bottom:8px;padding:7px 10px;">
        ${renderMarketHealthStripHtml(lex)}
      </div>

      <div class="sub-card exlab-triggers-card">
        <div class="exlab-sec-head" style="margin-bottom:6px;">
          <strong>Experimental Triggers</strong>
          <span class="tiny muted" id="exlab-trig-meta">Direct invocation of liveExchange functions · Company #${selectedCo.id} (${esc(selectedCo.name)}) · ${esc(selectedItemTag)}</span>
        </div>

        <div class="exlab-trigger-groups">
          <div class="exlab-trigger-group">
            <span class="exlab-group-label">Global / Time</span>
            <div class="exlab-btn-row">
              <button class="btn btn-xs btn-primary" data-action="exlab-trig-tick1h" title="${activePerBatch} cos managing orders (post/cancel/learn/buy); any company's open asks fill globally">Run 1h Exchange Tick</button>
              <button class="btn btn-xs btn-primary" data-action="exlab-trig-all200">Run All ${lex.companies.length} Companies Now</button>
              <button class="btn btn-xs" data-action="exlab-trig-step6h">Step +6h</button>
              <button class="btn btn-xs" data-action="exlab-trig-step24h">Step +24h</button>
              <button class="btn btn-xs" data-action="exlab-trig-price">Force Price Discovery Tick</button>
              <button class="btn btn-xs" data-action="exlab-trig-retail">Trigger Retail Consumer Drain</button>
            </div>
          </div>

          <div class="exlab-trigger-group">
            <span class="exlab-group-label" id="exlab-trig-co-label">Selected Company (#${selectedCo.id})</span>
            <div class="exlab-btn-row">
              <button class="btn btn-xs" data-action="exlab-trig-co-prod">Produce / Consume 1h</button>
              <button class="btn btn-xs btn-success" data-action="exlab-trig-co-sell">Try Sell Surplus</button>
              <button class="btn btn-xs btn-amber" data-action="exlab-trig-co-overpriced">Force Overpriced Ask (+25%)</button>
              <button class="btn btn-xs btn-primary" data-action="exlab-trig-co-buy">Try Buy Deficit</button>
              <button class="btn btn-xs btn-danger" data-action="exlab-trig-co-cancel">Force Cancel Stale Orders</button>
              <button class="btn btn-xs" data-action="exlab-trig-co-learn">Trigger Learning Step</button>
            </div>
          </div>

          <div class="exlab-trigger-group">
            <span class="exlab-group-label" id="exlab-trig-item-label">Item Stress (${esc(selectedItemTag)}) &amp; Reset</span>
            <div class="exlab-btn-row">
              <button class="btn btn-xs" data-action="exlab-trig-dump">Simulate Supply Dump (+5k)</button>
              <button class="btn btn-xs" data-action="exlab-trig-spike">Simulate Demand Spike (+5k)</button>
              <span id="exlab-reset-slot">${renderResetSlotHtml(ui.confirmResetOpen)}</span>
            </div>
          </div>
        </div>

        <div id="exlab-status-slot">
          ${renderStatusBannerHtml(ui.lastResult)}
        </div>
      </div>

      <div id="exlab-view-host" data-exlab-view="${ui.activeView}" data-item-supports-q="${selectedItemSupportsQ ? '1' : '0'}">
        ${renderViewContent(s, ui)}
      </div>
    </div>
  `;
}

/**
 * Surgically patches the mounted Experimental tab DOM without destroying
 * selects, inputs, trigger buttons, or scroll containers. Returns false if shell is missing.
 */
export function patchExchangeLabDom(rootEl: HTMLElement, s: GameState, ui: ExchangeLabUiState): boolean {
  const shell = rootEl.querySelector('.exlab-shell') as HTMLElement | null;
  const viewHost = rootEl.querySelector('#exlab-view-host') as HTMLElement | null;
  if (!shell || !viewHost) return false;

  const lex = getLiveExchangeState(s);
  const selectedCo = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
  const selectedItemMeta = RESOURCES[ui.selectedItemId] ?? RESOURCES.steel;

  const hdrStats = shell.querySelector('#exlab-hdr-stats');
  if (hdrStats) {
    const nextHdr = `${lex.companies.length}-Company Supply/Demand Engine · SimHour <b class="mono">h${lex.simHour}</b> · Books <b class="mono">${Object.keys(lex.books).length}</b> · Log <b class="mono">${lex.liveExchangeLog.length}/${LIVE_EXCHANGE_LOG_MAX}</b> · Player cash &amp; save isolated`;
    if (hdrStats.innerHTML !== nextHdr) hdrStats.innerHTML = nextHdr;
  }

  const healthStrip = shell.querySelector('#exlab-market-health') as HTMLElement | null;
  if (healthStrip) {
    const hSig = `${lex.seed}:${lex.companies.length}`;
    if (healthStrip.dataset.healthSig !== hSig) {
      healthStrip.dataset.healthSig = hSig;
      healthStrip.innerHTML = renderMarketHealthStripHtml(lex);
    }
  }

  shell.querySelectorAll<HTMLButtonElement>('button[data-action="exlab-view"]').forEach((btn) => {
    const isActive = btn.dataset.view === ui.activeView;
    btn.classList.toggle('btn-primary', isActive);
  });
  const coBtn = shell.querySelector('#exlab-btn-view-company');
  if (coBtn) coBtn.textContent = `2. Company Behavior (#${selectedCo.id})`;
  const streamBtn = shell.querySelector('#exlab-btn-view-stream');
  if (streamBtn) streamBtn.textContent = `3. Event Trace Stream (${lex.liveExchangeLog.length})`;

  const trigSupportsQ = itemSupportsQuality(selectedItemMeta.id);
  const trigItemTag = trigSupportsQ
    ? `${selectedItemMeta.name} Q${sanitizeItemQuality(selectedItemMeta.id, ui.selectedQuality)}`
    : selectedItemMeta.name;
  const trigMeta = shell.querySelector('#exlab-trig-meta');
  if (trigMeta) {
    trigMeta.textContent = `Direct invocation of liveExchange functions · Company #${selectedCo.id} (${selectedCo.name}) · ${trigItemTag}`;
  }
  const trigCoLabel = shell.querySelector('#exlab-trig-co-label');
  if (trigCoLabel) trigCoLabel.textContent = `Selected Company (#${selectedCo.id})`;
  const trigItemLabel = shell.querySelector('#exlab-trig-item-label');
  if (trigItemLabel) trigItemLabel.textContent = `Item Stress (${trigItemTag}) & Reset`;

  const resetSlot = shell.querySelector('#exlab-reset-slot') as HTMLElement | null;
  if (resetSlot) {
    const prevOpen = resetSlot.dataset.open === '1';
    if (prevOpen !== ui.confirmResetOpen || !resetSlot.firstElementChild) {
      resetSlot.dataset.open = ui.confirmResetOpen ? '1' : '0';
      resetSlot.innerHTML = renderResetSlotHtml(ui.confirmResetOpen);
    }
  }

  const statusSlot = shell.querySelector('#exlab-status-slot') as HTMLElement | null;
  if (statusSlot) {
    const sig = ui.lastResult ? `${ui.lastResult.ok ? 1 : 0}:${ui.lastResult.summary}:${ui.lastResult.details ?? ''}` : '';
    if (statusSlot.dataset.sig !== sig) {
      statusSlot.dataset.sig = sig;
      statusSlot.innerHTML = renderStatusBannerHtml(ui.lastResult);
    }
  }

  const curView = viewHost.dataset.exlabView;
  if (curView !== ui.activeView) {
    viewHost.dataset.exlabView = ui.activeView;
    viewHost.innerHTML = renderViewContent(s, ui);
    return true;
  }

  if (ui.activeView === 'book') {
    const itemId = isTradeableOnExchange(ui.selectedItemId) ? ui.selectedItemId : 'steel';
    const supportsQ = itemSupportsQuality(itemId);
    const quality = sanitizeItemQuality(itemId, ui.selectedQuality);
    const visibleQualities = ensureChartVisibleQualities(ui);
    const itemName = RESOURCES[itemId]?.name ?? itemId;

    const itemPickerBtn = viewHost.querySelector('[data-picker-id="exlab-item"]') as HTMLElement | null;
    updateItemPickerButtonDom(itemPickerBtn, itemId);

    const prevSupportsQ = viewHost.dataset.itemSupportsQ === '1';
    if (prevSupportsQ !== supportsQ) {
      viewHost.dataset.itemSupportsQ = supportsQ ? '1' : '0';
      const qWrap = viewHost.querySelector('#exlab-book-quality-wrap') as HTMLElement | null;
      if (qWrap) qWrap.innerHTML = buildBookQualityControlHtml(quality, supportsQ);
      const hdrCtrls = viewHost.querySelector('#exlab-chart-header-controls') as HTMLElement | null;
      if (hdrCtrls) hdrCtrls.innerHTML = buildChartHeaderControlsHtml(quality, supportsQ);
      const togglesWrap = viewHost.querySelector('#exlab-chart-toggles') as HTMLElement | null;
      if (togglesWrap) togglesWrap.style.display = supportsQ ? '' : 'none';
    }
    const qSel = viewHost.querySelector('select[data-exlab="selectedQuality"]') as HTMLSelectElement | null;
    if (qSel && qSel.value !== String(quality)) qSel.value = String(quality);

    const { book, asks, waitingDemand } = getCombinedOrderBookWithPlayer(s, itemId, quality, { readOnly: true });

    const rangeHours: ExchangeChartRange = ui.chartRangeHours || 24;
    viewHost.querySelectorAll<HTMLButtonElement>('button[data-action="exlab-chart-range"]').forEach((btn) => {
      btn.classList.toggle('btn-primary', Number(btn.dataset.range) === rangeHours);
    });

    const chartSig = `${itemId}:${supportsQ ? 1 : 0}:${quality}:${rangeHours}:${lex.simHour}:${lex.nextOrderSeq}:${lex.nextLogSeq}:${book.history.length}:${book.spot}:${visibleQualities.map((v) => (v ? 1 : 0)).join('')}`;
    const chartWrap = viewHost.querySelector('#exlab-chart-svg-wrap') as HTMLElement | null;
    const togglesWrap = viewHost.querySelector('#exlab-chart-toggles') as HTMLElement | null;
    if (chartWrap && togglesWrap && chartWrap.dataset.chartSig !== chartSig) {
      chartWrap.dataset.chartSig = chartSig;
      const chartData = buildMultiQualityChartData(lex, s, itemId, rangeHours);
      const chartTitle = viewHost.querySelector('#exlab-chart-title');
      if (chartTitle) {
        chartTitle.textContent = supportsQ
          ? `All-Quality Price Graph (${itemName} · Q0–Q12)`
          : `Spot Price Graph (${itemName} · Standard)`;
      }
      const onlyBtn = viewHost.querySelector('#exlab-chart-btn-only');
      if (onlyBtn) onlyBtn.textContent = `Only Q${quality}`;
      togglesWrap.innerHTML = supportsQ
        ? renderMultiQualityTogglesHtml(chartData, quality, visibleQualities)
        : '';
      chartWrap.innerHTML = renderMultiQualitySvgHtml(chartData, book, quality, visibleQualities, supportsQ, rangeHours);
    }

    const waitQtySum = waitingDemand.reduce((acc, d) => acc + d.qty, 0);
    const detailSig = `${itemId}:${supportsQ ? 1 : 0}:${quality}:${lex.simHour}:${lex.nextOrderSeq}:${lex.nextLogSeq}:${s.exchangeOrders.length}:${book.history.length}:${book.spot}:${book.lastHourPressure}:${waitingDemand.length}:${waitQtySum}`;
    if (viewHost.dataset.detailSig !== detailSig) {
      viewHost.dataset.detailSig = detailSig;
      const pressureEl = viewHost.querySelector('#exlab-book-pressure');
      if (pressureEl) pressureEl.innerHTML = buildBookPressureHtml(book.lastHourPressure);

      const kpisEl = viewHost.querySelector('#exlab-book-kpis');
      if (kpisEl) kpisEl.innerHTML = buildBookKpisHtml(itemName, quality, book, supportsQ);

      const asksTitle = viewHost.querySelector('#exlab-asks-title');
      if (asksTitle) asksTitle.textContent = `Asks (Lowest First · ${asks.length})`;
      const asksTbody = viewHost.querySelector('#exlab-asks-tbody');
      if (asksTbody) asksTbody.innerHTML = buildBookOrderRowsHtml(asks, 'ask', lex.simHour, book.spot, quality, supportsQ);

      const bidsTitle = viewHost.querySelector('#exlab-bids-title');
      if (bidsTitle) bidsTitle.textContent = `Waiting Demand (Unpriced · ${waitingDemand.length})`;
      const bidsTbody = viewHost.querySelector('#exlab-bids-tbody');
      if (bidsTbody) bidsTbody.innerHTML = buildWaitingDemandRowsHtml(waitingDemand, lex.simHour, quality, supportsQ);

      const histTitle = viewHost.querySelector('#exlab-history-title');
      if (histTitle) histTitle.textContent = `Hourly Price & Pressure Detail (${itemName}${supportsQ ? ` Q${quality}` : ''})`;
      const histTbody = viewHost.querySelector('#exlab-history-tbody');
      if (histTbody) histTbody.innerHTML = buildBookHistoryRowsHtml(book);
    }
    return true;
  }

  if (ui.activeView === 'company') {
    const co = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
    const coSel = viewHost.querySelector('select[data-exlab="selectedCompanyId"]') as HTMLSelectElement | null;
    if (coSel) {
      if ((coSel.dataset.search ?? '') !== ui.companySearch) {
        coSel.dataset.search = ui.companySearch;
        coSel.innerHTML = buildCompanyOptionsHtml(lex, ui.companySearch, co.id);
      }
      if (coSel.value !== co.id) coSel.value = co.id;
    }
    const openOrders = getCompanyOpenOrders(lex, co.id);
    const kpisEl = viewHost.querySelector('#exlab-company-kpis');
    if (kpisEl) kpisEl.innerHTML = buildCompanyKpisHtml(co, openOrders.length);
    const coreSig = `${co.id}:${lex.simHour}:${lex.nextOrderSeq}:${co.cash}:${openOrders.length}:${Object.keys(co.stock).length}:${Object.values(co.memory).map((m) => `${m.staleCancels}:${m.feesLostUsd}:${m.fillsCount}:${m.priceAdjustmentBias}`).join(',')}`;
    const bodyEl = viewHost.querySelector('#exlab-company-body') as HTMLElement | null;
    if (bodyEl && bodyEl.dataset.coreSig !== coreSig) {
      bodyEl.dataset.coreSig = coreSig;
      bodyEl.innerHTML = buildCompanyBodyHtml(lex, co, openOrders);
    }

    const filteredEvents = getFilteredCompanyEvents(s, ui, co.id);
    const evTitle = viewHost.querySelector('#exlab-co-events-title');
    if (evTitle) evTitle.textContent = `Long Event Track (#${co.id} ${co.name} · max ${LIVE_COMPANY_EVENT_LOG_MAX})`;
    const evTypeSel = viewHost.querySelector('#exlab-co-event-type') as HTMLSelectElement | null;
    if (evTypeSel) {
      const allOpt = evTypeSel.querySelector('option[value="all"]');
      if (allOpt) allOpt.textContent = `All Types (${co.eventLog.length})`;
      if (evTypeSel.value !== ui.companyEventTypeFilter) evTypeSel.value = ui.companyEventTypeFilter;
    }
    const evCopyBtn = viewHost.querySelector('#exlab-co-copy-json-btn');
    if (evCopyBtn) evCopyBtn.textContent = `Copy JSON (${filteredEvents.length})`;
    const evCountEl = viewHost.querySelector('#exlab-co-event-count');
    if (evCountEl) evCountEl.textContent = `Showing ${filteredEvents.length} of ${co.eventLog.length} entries`;
    const evSig = `${co.id}:${ui.companyEventTypeFilter}:${ui.companyEventSearch}:${co.eventLog.length}:${co.eventLog[co.eventLog.length - 1]?.seq ?? 0}`;
    const evTbody = viewHost.querySelector('#exlab-co-events-tbody') as HTMLElement | null;
    if (evTbody && evTbody.dataset.evSig !== evSig) {
      evTbody.dataset.evSig = evSig;
      evTbody.innerHTML = buildCompanyEventRowsHtml(filteredEvents, co.id, co.name);
    }
    return true;
  }

  // stream view
  const filtered = getFilteredExchangeLogs(s, ui);
  const typeSel = viewHost.querySelector('select[data-exlab="logTypeFilter"]') as HTMLSelectElement | null;
  if (typeSel) {
    const allOpt = typeSel.querySelector('option[value="all"]');
    if (allOpt) allOpt.textContent = `All Types (${lex.liveExchangeLog.length})`;
    if (typeSel.value !== ui.logTypeFilter) typeSel.value = ui.logTypeFilter;
  }
  const itemFilterBtn = viewHost.querySelector('[data-picker-id="exlab-log-item"]') as HTMLElement | null;
  updateItemPickerButtonDom(itemFilterBtn, ui.logItemFilter);
  const copyBtn = viewHost.querySelector('#exlab-copy-json-btn');
  if (copyBtn) copyBtn.textContent = `Copy JSON (${filtered.length})`;
  const countEl = viewHost.querySelector('#exlab-stream-count');
  if (countEl) countEl.textContent = `Showing ${filtered.length} of ${lex.liveExchangeLog.length} entries`;
  const tbody = viewHost.querySelector('#exlab-stream-tbody');
  if (tbody) tbody.innerHTML = buildStreamRowsHtml(filtered);
  return true;
}
