import { RESOURCE_LIST, RESOURCES } from '../data/catalog';
import {
  getCombinedOrderBookWithPlayer,
  getCompanyOpenOrders,
  getLiveExchangeState,
  isTradeableOnExchange,
  type LiveExchangeEventType,
  type LiveExchangeLogEntry,
  type LivePriceHistoryPoint,
  type LiveTriggerResult,
} from '../sim/liveExchange';
import type { GameState, ResourceId } from '../types';

export type ExchangeLabView = 'book' | 'company' | 'stream';

export interface ExchangeLabUiState {
  activeView: ExchangeLabView;
  selectedItemId: ResourceId;
  selectedQuality: number;
  selectedCompanyId: string;
  companySearch: string;
  logTypeFilter: 'all' | LiveExchangeEventType;
  logItemFilter: 'all' | ResourceId;
  logCompanyFilter: string;
  confirmResetOpen: boolean;
  lastResult: LiveTriggerResult | null;
}

export const EXCHANGE_EVENT_TYPES: LiveExchangeEventType[] = [
  'produce',
  'consume',
  'retail_drain',
  'post_ask',
  'post_bid',
  'fill',
  'cancel_stale',
  'fee_lost',
  'fee_refunded',
  'learn_adjust',
  'price_tick',
  'player_impact',
];

export function createExchangeLabState(): ExchangeLabUiState {
  return {
    activeView: 'book',
    selectedItemId: 'steel',
    selectedQuality: 0,
    selectedCompanyId: '14',
    companySearch: '',
    logTypeFilter: 'all',
    logItemFilter: 'all',
    logCompanyFilter: '',
    confirmResetOpen: false,
    lastResult: null,
  };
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

function renderPricePressureSparkline(history: LivePriceHistoryPoint[]): string {
  if (history.length < 2) {
    return `<div class="tiny muted" style="padding:10px 0;">Run hourly ticks or stress triggers to build Price &amp; Pressure history.</div>`;
  }
  const pts = history.slice(-36);
  const w = 520;
  const h = 110;
  const padX = 8;
  const padY = 12;
  const spots = pts.map((p) => p.spot);
  const minS = Math.min(...spots);
  const maxS = Math.max(...spots);
  const span = Math.max(0.01, maxS - minS);

  const priceCoords = pts
    .map((p, idx) => {
      const x = padX + (idx / Math.max(1, pts.length - 1)) * (w - padX * 2);
      const y = padY + (1 - (p.spot - minS) / span) * (h - padY * 2 - 24);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const midY = h - 16;
  const bars = pts
    .map((p, idx) => {
      const x = padX + (idx / Math.max(1, pts.length - 1)) * (w - padX * 2);
      const barH = Math.min(14, Math.abs(p.pressure) * 14);
      const y = p.pressure >= 0 ? midY - barH : midY;
      const fill = p.pressure >= 0 ? '#62b144' : '#c9302c';
      return `<rect x="${(x - 3).toFixed(1)}" y="${y.toFixed(1)}" width="6" height="${Math.max(1, barH).toFixed(1)}" fill="${fill}" opacity="0.85" />`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:110px;display:block;background:var(--input-bg);border:1px solid var(--border);border-radius:6px;">
      <line x1="${padX}" y1="${midY}" x2="${w - padX}" y2="${midY}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="3,3" />
      ${bars}
      <polyline fill="none" stroke="var(--primary-blue)" stroke-width="2" points="${priceCoords}" />
      <text x="${padX}" y="11" font-size="10" fill="var(--text-2)" font-family="var(--font-mono)">Max $${maxS.toFixed(2)}</text>
      <text x="${w - padX}" y="11" text-anchor="end" font-size="10" fill="var(--text-2)" font-family="var(--font-mono)">Min $${minS.toFixed(2)} · Pressure bars below</text>
    </svg>
  `;
}

function renderEventBadge(type: LiveExchangeEventType): string {
  let cls = '';
  if (type === 'fill' || type === 'fee_refunded' || type === 'produce') cls = 'good';
  else if (type === 'fee_lost' || type === 'cancel_stale') cls = 'bad';
  else if (type === 'post_ask' || type === 'post_bid' || type === 'player_impact') cls = 'blue';
  else if (type === 'learn_adjust' || type === 'price_tick' || type === 'retail_drain') cls = 'warn';
  return `<span class="tag ${cls}" style="font-family:var(--font-mono);font-size:10px;">${type}</span>`;
}

function renderMarketBookView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const itemId = isTradeableOnExchange(ui.selectedItemId) ? ui.selectedItemId : 'steel';
  const quality = Math.max(0, Math.min(12, Math.floor(ui.selectedQuality)));
  const { book, asks, bids } = getCombinedOrderBookWithPlayer(s, itemId, quality);
  const itemMeta = RESOURCES[itemId];

  const pressurePct = Math.round(Math.abs(book.lastHourPressure) * 50);
  const pressureLeft = book.lastHourPressure < 0 ? 50 - pressurePct : 50;
  const pressureColor = book.lastHourPressure >= 0 ? 'var(--simco-green)' : 'var(--danger-bg)';

  const tradeableItems = RESOURCE_LIST.filter((r) => isTradeableOnExchange(r.id));

  const renderOrderRow = (o: (typeof asks)[number], side: 'ask' | 'bid') => {
    const age = Math.max(0, lex.simHour - o.createdSimHour);
    const expiresIn = Math.max(0, o.expiresAtSimHour - lex.simHour);
    const isPlayer = o.ownerId === 'PLAYER';
    const pctVsSpot = ((o.unitPrice - book.spot) / Math.max(0.01, book.spot)) * 100;
    const refundState =
      side === 'ask'
        ? lex.simHour >= o.feeRefundableAtSimHour
          ? '<span class="tag good" style="font-size:9px;">≥48h refund</span>'
          : `<span class="tag warn" style="font-size:9px;">${Math.max(0, o.feeRefundableAtSimHour - lex.simHour)}h to refund</span>`
        : '<span class="tiny muted">—</span>';

    return `
      <tr style="${o.isOverpricedTest ? 'background:var(--soft-warn-bg);' : isPlayer ? 'background:var(--soft-info-bg);' : ''}">
        <td>
          ${isPlayer ? `<span class="tag blue">PLAYER</span>` : `<button class="btn btn-xs" data-action="exlab-inspect-company" data-cid="${o.ownerId}" title="Inspect #${o.ownerId}">#${o.ownerId}</button>`}
          <span class="tiny">${esc(o.ownerName)}</span>
        </td>
        <td class="mono">${Math.floor(o.qty).toLocaleString()}</td>
        <td class="mono" style="font-weight:700;color:${side === 'ask' ? 'var(--danger-bg)' : 'var(--simco-green)'};">
          $${o.unitPrice.toFixed(2)} <span class="tiny muted">(${pctVsSpot >= 0 ? '+' : ''}${pctVsSpot.toFixed(1)}%)</span>
        </td>
        <td class="mono">${age}h</td>
        <td class="mono">${expiresIn}h</td>
        <td class="mono">${side === 'ask' ? `$${o.feePaid.toFixed(2)}` : '$0.00'} ${refundState}</td>
      </tr>
    `;
  };

  return `
    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-picker-row">
        <label class="exlab-field">
          <span>Commodity</span>
          <select class="exlab-select" data-exlab="selectedItemId">
            ${tradeableItems
              .map(
                (r) =>
                  `<option value="${r.id}" ${r.id === itemId ? 'selected' : ''}>${esc(r.name)} (${r.category})</option>`
              )
              .join('')}
          </select>
        </label>
        <label class="exlab-field">
          <span>Quality</span>
          <select class="exlab-select" data-exlab="selectedQuality">
            ${Array.from({ length: 13 }, (_, q) => `<option value="${q}" ${q === quality ? 'selected' : ''}>Q${q}</option>`).join('')}
          </select>
        </label>
        <div class="exlab-pressure-box">
          <div style="display:flex;justify-content:space-between;font-size:11px;">
            <span class="muted">Last Hour Pressure (-1..+1)</span>
            <strong class="mono" style="color:${pressureColor};">${book.lastHourPressure >= 0 ? '+' : ''}${book.lastHourPressure.toFixed(3)}</strong>
          </div>
          <div class="exlab-pressure-track">
            <div class="exlab-pressure-mid"></div>
            <div class="exlab-pressure-fill" style="left:${pressureLeft}%;width:${pressurePct}%;background:${pressureColor};"></div>
          </div>
        </div>
      </div>

      <div class="kpi-grid" style="margin-top:10px;">
        <div class="kpi-tile"><span class="k">Spot (${esc(itemMeta?.name ?? itemId)} Q${quality})</span><span class="v mono">$${book.spot.toFixed(2)}</span></div>
        <div class="kpi-tile"><span class="k">Base Price (Q${quality})</span><span class="v mono">$${book.basePrice.toFixed(2)}</span></div>
        <div class="kpi-tile"><span class="k">Hourly Δ%</span><span class="v mono ${book.lastHourlyDeltaPct >= 0 ? 'pos' : 'neg'}">${fmtPct(book.lastHourlyDeltaPct)}</span></div>
        <div class="kpi-tile"><span class="k">24h Supply / Demand</span><span class="v mono">${Math.round(book.rollingSupply24h).toLocaleString()} / ${Math.round(book.rollingDemand24h).toLocaleString()}</span></div>
        <div class="kpi-tile"><span class="k">24h Volume</span><span class="v mono">${Math.round(book.vol24h).toLocaleString()} u</span></div>
        <div class="kpi-tile"><span class="k">24h VWAP</span><span class="v mono">$${book.vwap24h.toFixed(2)}</span></div>
      </div>
    </div>

    <div class="exlab-grid-2">
      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong>Asks (Lowest First · ${asks.length})</strong>
          <span class="tiny muted">4% seller fee · 48h refund threshold</span>
        </div>
        <div class="exlab-table-wrap">
          <table class="wiki-table">
            <thead>
              <tr><th>Owner</th><th>Qty</th><th>Price</th><th>Age</th><th>Expires</th><th>Fee Paid</th></tr>
            </thead>
            <tbody>
              ${asks.length === 0 ? '<tr><td colspan="6" class="muted" style="text-align:center;padding:10px;">No open asks at Q' + quality + '.</td></tr>' : asks.slice(0, 20).map((a) => renderOrderRow(a, 'ask')).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="sub-card">
        <div class="exlab-sec-head">
          <strong>Bids (Highest First · ${bids.length})</strong>
          <span class="tiny muted">0% buyer fee · Escrowed cash</span>
        </div>
        <div class="exlab-table-wrap">
          <table class="wiki-table">
            <thead>
              <tr><th>Owner</th><th>Qty</th><th>Price</th><th>Age</th><th>Expires</th><th>Fee</th></tr>
            </thead>
            <tbody>
              ${bids.length === 0 ? '<tr><td colspan="6" class="muted" style="text-align:center;padding:10px;">No open bids at Q' + quality + '.</td></tr>' : bids.slice(0, 20).map((b) => renderOrderRow(b, 'bid')).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="sub-card" style="margin-top:10px;">
      <div class="exlab-sec-head">
        <strong>Price &amp; Pressure History</strong>
        <span class="tiny muted">Shows why price moved each hour</span>
      </div>
      ${renderPricePressureSparkline(book.history)}
      <div class="exlab-table-wrap" style="margin-top:8px;max-height:190px;">
        <table class="wiki-table">
          <thead>
            <tr><th>Hour</th><th>Spot</th><th>Pressure</th><th>Δ%</th><th>S / D (1h)</th><th>Vol</th><th>Reason</th></tr>
          </thead>
          <tbody>
            ${book.history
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
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCompanyBehaviorView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const co = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
  const openOrders = getCompanyOpenOrders(lex, co.id);
  const qSearch = ui.companySearch.trim().toLowerCase();
  const matchingCompanies = qSearch
    ? lex.companies.filter((c) => `${c.id} ${c.name} ${c.specialty}`.toLowerCase().includes(qSearch))
    : lex.companies;

  const stockEntries = Object.entries(co.stock)
    .filter(([, qty]) => qty >= 0.01)
    .sort((a, b) => b[1] - a[1]);

  const memoryList = Object.values(co.memory).sort((a, b) => {
    const scoreA = a.staleCancels * 100 + a.feesLostUsd + Math.abs(a.priceAdjustmentBias) * 1000;
    const scoreB = b.staleCancels * 100 + b.feesLostUsd + Math.abs(b.priceAdjustmentBias) * 1000;
    return scoreB - scoreA;
  });

  return `
    <div class="sub-card" style="margin-bottom:10px;">
      <div class="exlab-picker-row">
        <label class="exlab-field">
          <span>Filter 200 Companies</span>
          <input type="text" class="search-input" style="margin:0;min-width:160px;" placeholder="ID, name, specialty..." value="${esc(ui.companySearch)}" data-exlab-input="companySearch" />
        </label>
        <label class="exlab-field" style="flex:1;min-width:240px;">
          <span>Selected Company (0..199)</span>
          <select class="exlab-select" data-exlab="selectedCompanyId">
            ${matchingCompanies
              .slice(0, 200)
              .map(
                (c) =>
                  `<option value="${c.id}" ${c.id === co.id ? 'selected' : ''}>#${c.id} · ${esc(c.name)} (${esc(c.specialty)})</option>`
              )
              .join('')}
          </select>
        </label>
        <div style="display:flex;gap:4px;align-items:flex-end;">
          <button class="btn btn-xs" data-action="exlab-prev-company">← Prev</button>
          <button class="btn btn-xs" data-action="exlab-next-company">Next →</button>
        </div>
      </div>

      <div class="kpi-grid" style="margin-top:10px;">
        <div class="kpi-tile"><span class="k">Company</span><span class="v">#${co.id} ${esc(co.name)}</span></div>
        <div class="kpi-tile"><span class="k">Live Cash</span><span class="v mono">${fmtUsd(co.cash)}</span></div>
        <div class="kpi-tile"><span class="k">Trait / Level</span><span class="v">${esc(co.trait)} · Lv.${co.level}</span></div>
        <div class="kpi-tile"><span class="k">Open Orders</span><span class="v mono">${openOrders.length}</span></div>
      </div>
    </div>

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
                    return `<span class="tag" style="font-family:var(--font-mono);font-size:11px;">${esc(name)}:Q${qPart} <b>${q.toFixed(1)}</b></span>`;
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
                          <td class="tiny">${esc(RESOURCES[o.itemId]?.name ?? o.itemId)} Q${o.quality}</td>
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
                        <td><strong>${esc(RESOURCES[m.itemId]?.name ?? m.itemId)}</strong> <span class="q-badge q${m.quality}">Q${m.quality}</span></td>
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

function renderEventStreamView(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const filtered = getFilteredExchangeLogs(s, ui);
  const tradeableItems = RESOURCE_LIST.filter((r) => isTradeableOnExchange(r.id));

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
        <label class="exlab-field">
          <span>Item</span>
          <select class="exlab-select" data-exlab="logItemFilter">
            <option value="all" ${ui.logItemFilter === 'all' ? 'selected' : ''}>All Items</option>
            ${tradeableItems
              .map(
                (r) =>
                  `<option value="${r.id}" ${ui.logItemFilter === r.id ? 'selected' : ''}>${esc(r.name)}</option>`
              )
              .join('')}
          </select>
        </label>
        <label class="exlab-field" style="flex:1;min-width:160px;">
          <span>Company ID / Name</span>
          <input type="text" class="search-input" style="margin:0;" placeholder="e.g. 14 or Steel or PLAYER" value="${esc(ui.logCompanyFilter)}" data-exlab-input="logCompanyFilter" />
        </label>
        <div style="display:flex;gap:6px;align-items:flex-end;">
          <button class="btn btn-xs" data-action="exlab-clear-log">Clear Log</button>
          <button class="btn btn-xs btn-primary" data-action="exlab-copy-json">Copy JSON (${filtered.length})</button>
        </div>
      </div>
    </div>

    <div class="sub-card">
      <div class="exlab-sec-head">
        <strong>Chronological Event Trace Stream (Ring Buffer max 250)</strong>
        <span class="tiny muted">Showing ${filtered.length} of ${lex.liveExchangeLog.length} entries</span>
      </div>
      <div class="exlab-table-wrap" style="max-height:460px;">
        <table class="wiki-table">
          <thead>
            <tr><th>Hour</th><th>Type</th><th>Company</th><th>Item</th><th>Qty</th><th>Price</th><th>Fee</th><th>Δ USD</th><th>Reason</th></tr>
          </thead>
          <tbody>
            ${
              filtered.length === 0
                ? '<tr><td colspan="9" class="muted" style="text-align:center;padding:16px;">No matching events yet. Click a trigger above (e.g. Run 1h Exchange Tick or Force Overpriced Ask) to observe live decisions.</td></tr>'
                : filtered
                    .slice()
                    .reverse()
                    .map(
                      (e) => `
                    <tr>
                      <td class="mono">h${e.simHour}</td>
                      <td>${renderEventBadge(e.type)}</td>
                      <td class="tiny">${e.companyId ? (e.companyId === 'PLAYER' ? '<b>PLAYER</b>' : `#${e.companyId} ${esc(e.companyName)}`) : esc(e.companyName)}</td>
                      <td class="tiny">${e.itemId ? `${esc(RESOURCES[e.itemId]?.name ?? e.itemId)} Q${e.quality ?? 0}` : '—'}</td>
                      <td class="mono">${e.qty > 0 ? e.qty.toLocaleString() : '—'}</td>
                      <td class="mono">${e.price > 0 ? `$${e.price.toFixed(2)}` : '—'}</td>
                      <td class="mono ${e.feeUsd > 0 ? 'neg' : ''}">${e.feeUsd > 0 ? `$${e.feeUsd.toFixed(2)}` : '—'}</td>
                      <td class="mono ${e.deltaUsd > 0 ? 'pos' : e.deltaUsd < 0 ? 'neg' : ''}">${e.deltaUsd !== 0 ? fmtUsd(e.deltaUsd) : '—'}</td>
                      <td class="tiny">${esc(e.reason)}</td>
                    </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderExchangeLabTab(s: GameState, ui: ExchangeLabUiState): string {
  const lex = getLiveExchangeState(s);
  const selectedCo = lex.companyMap[ui.selectedCompanyId] ?? lex.companies[0];
  const selectedItemMeta = RESOURCES[ui.selectedItemId] ?? RESOURCES.steel;

  const viewContent =
    ui.activeView === 'book'
      ? renderMarketBookView(s, ui)
      : ui.activeView === 'company'
        ? renderCompanyBehaviorView(s, ui)
        : renderEventStreamView(s, ui);

  return `
    <div class="panel exlab-shell">
      <div class="panel-header" style="flex-wrap:wrap;gap:8px;">
        <div>
          <div class="panel-title">
            Experimental Live Exchange Inspector
            <span class="tag warn" style="font-size:10px;vertical-align:middle;">EXPERIMENTAL</span>
          </div>
          <div class="panel-sub">
            200-Company Supply/Demand Engine · SimHour <b class="mono">h${lex.simHour}</b> ·
            Books <b class="mono">${Object.keys(lex.books).length}</b> ·
            Log <b class="mono">${lex.liveExchangeLog.length}/250</b> ·
            Player cash &amp; save isolated
          </div>
        </div>
        <div class="filter-row" style="margin:0;">
          <button class="btn btn-xs ${ui.activeView === 'book' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="book">1. Market / Order Book</button>
          <button class="btn btn-xs ${ui.activeView === 'company' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="company">2. Company Behavior (#${selectedCo.id})</button>
          <button class="btn btn-xs ${ui.activeView === 'stream' ? 'btn-primary' : ''}" data-action="exlab-view" data-view="stream">3. Event Trace Stream (${lex.liveExchangeLog.length})</button>
        </div>
      </div>

      <div class="sub-card exlab-triggers-card">
        <div class="exlab-sec-head" style="margin-bottom:6px;">
          <strong>Experimental Triggers</strong>
          <span class="tiny muted">Direct invocation of liveExchange functions · Company #${selectedCo.id} (${esc(selectedCo.name)}) · ${esc(selectedItemMeta.name)} Q${ui.selectedQuality}</span>
        </div>

        <div class="exlab-trigger-groups">
          <div class="exlab-trigger-group">
            <span class="exlab-group-label">Global / Time</span>
            <div class="exlab-btn-row">
              <button class="btn btn-xs btn-primary" data-action="exlab-trig-tick1h">Run 1h Exchange Tick</button>
              <button class="btn btn-xs btn-primary" data-action="exlab-trig-all200">Run All 200 Companies Now</button>
              <button class="btn btn-xs" data-action="exlab-trig-step6h">Step +6h</button>
              <button class="btn btn-xs" data-action="exlab-trig-step24h">Step +24h</button>
              <button class="btn btn-xs" data-action="exlab-trig-price">Force Price Discovery Tick</button>
              <button class="btn btn-xs" data-action="exlab-trig-retail">Trigger Retail Consumer Drain</button>
            </div>
          </div>

          <div class="exlab-trigger-group">
            <span class="exlab-group-label">Selected Company (#${selectedCo.id})</span>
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
            <span class="exlab-group-label">Item Stress (${esc(selectedItemMeta.name)} Q${ui.selectedQuality}) &amp; Reset</span>
            <div class="exlab-btn-row">
              <button class="btn btn-xs" data-action="exlab-trig-dump">Simulate Supply Dump (+5k)</button>
              <button class="btn btn-xs" data-action="exlab-trig-spike">Simulate Demand Spike (+5k)</button>
              ${
                ui.confirmResetOpen
                  ? `<span class="exlab-confirm-inline">
                      <span class="tiny">Reset books &amp; logs?</span>
                      <button class="btn btn-xs btn-danger" data-action="exlab-reset-confirm">Confirm Reset</button>
                      <button class="btn btn-xs" data-action="exlab-reset-cancel">Cancel</button>
                    </span>`
                  : `<button class="btn btn-xs btn-danger" data-action="exlab-reset-ask">Reset Live Exchange State</button>`
              }
            </div>
          </div>
        </div>

        ${
          ui.lastResult
            ? `<div class="exlab-status-banner ${ui.lastResult.ok ? 'ok' : 'skip'}">
                <strong>${ui.lastResult.ok ? '✓' : '•'} ${esc(ui.lastResult.summary)}</strong>
                ${ui.lastResult.details ? `<div class="tiny" style="margin-top:2px;opacity:0.9;">${esc(ui.lastResult.details)}</div>` : ''}
              </div>`
            : ''
        }
      </div>

      ${viewContent}
    </div>
  `;
}
