import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import { BUILDINGS, PARTNERS, RESOURCES, itemSupportsQuality, resolvePartnerByName } from '../data/catalog';
import {
  ACHIEVEMENT_DEFS,
  LIBRARY_GUIDES,
  LOGO_COLOR_OPTIONS,
  LOGO_ICON_OPTIONS,
  PRESET_TRADE_TAGS,
} from '../data/libraryGuides';
import {
  AUCTIONS_LOCKED,
  getAchievementProgress,
  getBuildingVisualTier,
  getCompanyValue,
  getLeaderboardEntries,
  getLotQty,
  getNetWorth,
} from '../sim/engine';
import type { RoomRouteDiagnostic } from '../ai/roomRouter';
import type { GameState } from '../types';
import { renderAiInsightHtml, renderAiLoadingCardHtml, renderDailyQueueTimelineHtml } from './aiLab';
import { uiIconImg } from '../icons';
import { isMobileMode } from './mobile';
import type { UiDraft } from './render';

function esc(v: string): string {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function money(n: number): string {
  const abs = Math.abs(n);
  const s = abs >= 1000 ? abs.toLocaleString('en-US', { maximumFractionDigits: 2 }) : abs.toFixed(2);
  return n < 0 ? `-$${s}` : `$${s}`;
}

function fmtTimeLeft(hours: number): string {
  const secs = Math.max(0, Math.round(hours * 3600));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return `${h}h ${m}m`;
}

export function renderHqTransactionsSubTab(s: GameState, draft: UiDraft): string {
  const cats = ['all', 'revenue', 'expense', 'trade', 'bond', 'tax', 'exec', 'rd', 'construction'];
  const q = (draft.txSearch ?? '').trim().toLowerCase();
  const rows = (s.transactions ?? []).filter((tx) => {
    if (draft.txFilterCategory !== 'all' && tx.category !== draft.txFilterCategory) return false;
    if (q && !tx.label.toLowerCase().includes(q) && !(tx.itemId ?? '').toLowerCase().includes(q)) return false;
    return true;
  });

  return `
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
      ${cats
        .map(
          (c) =>
            `<button class="btn tiny ${draft.txFilterCategory === c ? 'primary' : ''}" data-action="tx-cat" data-cat="${c}">${c.toUpperCase()}</button>`
        )
        .join('')}
      <input type="text" placeholder="Filter label or item..." value="${esc(draft.txSearch ?? '')}" data-draft-input="txSearch" style="margin-left:auto;width:180px;padding:4px 8px;font-size:12px;" />
    </div>
    ${
      rows.length === 0
        ? `<div class="tiny muted">No matching transactions recorded yet. Trades, contracts, wages, bonds, and builds appear here automatically.</div>`
        : `<div style="overflow-x:auto;">
            <table class="wiki-table">
              <thead><tr><th>Day/Time</th><th>Category</th><th>Description</th><th>Amount</th><th>Balance After</th></tr></thead>
              <tbody>
                ${rows
                  .map(
                    (tx) => `
                  <tr>
                    <td class="mono tiny">D${tx.day} ${String(Math.floor(tx.hour)).padStart(2, '0')}:00</td>
                    <td><span class="tag">${esc(tx.category)}</span></td>
                    <td>${esc(tx.label)}${
                      tx.itemId
                        ? ` <button class="wiki-link tiny" data-action="enc-open-item" data-item="${esc(tx.itemId)}">[Wiki]</button>`
                        : ''
                    }</td>
                    <td class="mono ${tx.amountUsd >= 0 ? 'pos' : 'neg'}">${tx.amountUsd >= 0 ? '+' : ''}${money(tx.amountUsd)}</td>
                    <td class="mono">${money(tx.balanceAfterUsd)}</td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
    }
  `;
}

export function renderHqStatementsSubTab(s: GameState): string {
  const snaps = [...(s.statementHistory ?? [])].reverse();
  const nwPts = s.cvHistory.map((p) => p.cv ?? p.value);
  let spark = `<div class="tiny muted">Daily snapshots populate automatically at 00:00 UTC.</div>`;
  if (nwPts.length >= 2) {
    const w = 480;
    const h = 95;
    const pad = 10;
    const min = Math.min(...nwPts);
    const max = Math.max(...nwPts);
    const span = Math.max(1, max - min);
    const pts = nwPts
      .map((v, i) => {
        const x = pad + (i / (nwPts.length - 1)) * (w - pad * 2);
        const y = h - pad - ((v - min) / span) * (h - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    spark = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:95px;border:1px solid var(--border);border-radius:4px;background:var(--well-bg);"><polyline fill="none" stroke="var(--simco-green,#62b144)" stroke-width="2" points="${pts}" /></svg>`;
  }

  return `
    <div class="wiki-section" style="margin-top:0;">
      <div class="wiki-section-title">Company Value Trend (${s.cvHistory.length} days)</div>
      ${spark}
    </div>
    <div class="wiki-section">
      <div class="wiki-section-title">Multi-Day Balance Sheet &amp; Profit (Last 30 Days)</div>
      ${
        snaps.length === 0
          ? `<div class="tiny muted">Current Live Snapshot — CV: <b class="mono">${money(getCompanyValue(s))}</b> · Net Worth: <b class="mono">${money(getNetWorth(s))}</b>. Day-by-day statements save every 00:00 UTC.</div>`
          : `<div style="overflow-x:auto;">
              <table class="wiki-table">
                <thead><tr><th>Day</th><th>Cash</th><th>Inventory</th><th>Buildings</th><th>Patents</th><th>Bonds Debt</th><th>Net Worth</th><th>Daily Profit</th><th>Tax/AO</th></tr></thead>
                <tbody>
                  ${snaps
                    .map(
                      (st) => `
                    <tr>
                      <td class="mono"><b>D${st.day}</b></td>
                      <td class="mono">${money(st.cashEnd)}</td>
                      <td class="mono">${money(st.inventoryValueEnd)}</td>
                      <td class="mono">${money(st.buildingValueEnd)}</td>
                      <td class="mono">${money(st.patentValueEnd)}</td>
                      <td class="mono neg">${money(st.bondsLiabilityEnd)}</td>
                      <td class="mono"><b>${money(st.netWorthEnd)}</b></td>
                      <td class="mono ${st.dailyProfit >= 0 ? 'pos' : 'neg'}">${money(st.dailyProfit)}</td>
                      <td class="mono">${money(st.dailyTaxesOverhead)}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </div>
  `;
}

export function renderHqAchievementsSubTab(s: GameState, draft?: UiDraft): string {
  const unlockedCount = ACHIEVEMENT_DEFS.filter((d) => Boolean(s.achievements?.[d.key])).length;
  const pct = Math.round((unlockedCount / ACHIEVEMENT_DEFS.length) * 100);
  const mob = isMobileMode(s);
  const displayedKey = draft?.displayedAchievementKey ?? null;

  if (mob) {
    const billSvg = `<svg viewBox="0 0 28 20" width="26" height="19" aria-hidden="true"><rect x="2" y="5" width="24" height="13" rx="2" fill="#4e8f35" stroke="#2d5a1c" stroke-width="1"/><rect x="1" y="2" width="24" height="13" rx="2" fill="#6ab547" stroke="#2d5a1c" stroke-width="1"/><circle cx="13" cy="8.5" r="3" fill="#4e8f35"/><path d="M4 5h2M20 12h2" stroke="#d9f2c7" stroke-width="1.2"/></svg>`;
    return `
      <div class="mob-ach-header">
        <span>Achievements</span>
        <span class="mob-ach-hdr-count">${unlockedCount}/${ACHIEVEMENT_DEFS.length}</span>
      </div>
      <div class="mob-ach-list">
        ${ACHIEVEMENT_DEFS.map((def) => {
          const prog = getAchievementProgress(s, def.key);
          const barPct = prog.unlocked ? 100 : Math.min(100, Math.round((prog.current / Math.max(1, prog.target)) * 100));
          const starsFilled = prog.unlocked ? 5 : Math.min(4, Math.floor((barPct / 100) * 5));
          const starsHtml = Array.from({ length: 5 }, (_, idx) => `<span class="mob-ach-star ${idx < starsFilled ? 'on' : ''}">★</span>`).join('');
          const isDisplayed = displayedKey === def.key;
          return `
            <div class="mob-ach-card ${prog.unlocked ? 'unlocked' : ''}">
              <div class="mob-ach-card-main">
                <div class="mob-ach-left">
                  <div class="mob-ach-cat-row">
                    <span class="mob-ach-title">${esc(def.title)}</span>
                    <span class="mob-ach-stars" aria-label="${starsFilled} of 5 stars">${starsHtml}</span>
                  </div>
                  <div class="mob-ach-desc">${esc(def.description)}</div>
                </div>
                <div class="mob-ach-right">
                  ${
                    prog.unlocked
                      ? `<div class="mob-ach-done-ico">${uiIconImg('util_check_circle', 24, 'mob-ui-ico-ach-ok', 'Completed')}</div>`
                      : `<div class="mob-ach-reward-stack">
                           ${billSvg}
                           <div class="mob-ach-reward-amt">${uiIconImg('star_outline', 12, 'mob-ui-ico-ach-star')} ${def.boostReward}</div>
                         </div>`
                  }
                </div>
              </div>
              <div class="mob-ach-bar-wrap">
                <div class="mob-ach-bar-fill ${prog.unlocked ? 'done' : ''}" style="width:${Math.max(prog.unlocked ? 100 : 2, barPct)}%;"></div>
                <div class="mob-ach-bar-txt">${prog.current.toLocaleString()} out of ${prog.target.toLocaleString()}</div>
              </div>
              ${
                prog.unlocked
                  ? `<div class="mob-ach-foot">
                       <button class="mob-ach-display-btn ${isDisplayed ? 'active' : ''}" data-action="mob-ach-display" data-key="${esc(def.key)}">${isDisplayed ? 'Displayed on profile ✓' : 'Put on display'}</button>
                     </div>`
                  : ''
              }
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap;">
      <div>
        <strong style="font-size:15px;">Achievements</strong> <span class="mono muted">(${unlockedCount}/${ACHIEVEMENT_DEFS.length} · ${pct}%)</span>
      </div>
      <div class="simco-stripe-wrap" style="max-width:220px;height:18px;">
        <div class="simco-stripe-fill ${pct === 100 ? 'done' : ''}" style="width:${pct}%;"></div>
        <div class="simco-stripe-txt" style="font-size:11px;">${unlockedCount} out of ${ACHIEVEMENT_DEFS.length}</div>
      </div>
    </div>
    <div class="simco-ach-list">
      ${ACHIEVEMENT_DEFS.map((def) => {
        const prog = getAchievementProgress(s, def.key);
        const barPct = prog.unlocked ? 100 : Math.min(100, Math.round((prog.current / Math.max(1, prog.target)) * 100));
        const dayDone = s.achievements?.unlockedDays?.[def.key];
        const starsFilled = prog.unlocked ? 5 : Math.min(4, Math.floor((barPct / 100) * 5));
        const starsHtml = Array.from({ length: 5 }, (_, idx) => (idx < starsFilled ? '★' : '☆')).join('');
        return `
          <div class="simco-ach-card ${prog.unlocked ? 'unlocked' : ''}">
            <div class="simco-ach-top">
              <div>
                <div style="font-size:12px;color:var(--text-2);font-weight:700;">${esc(def.title)}</div>
                <div style="font-size:15px;font-weight:700;color:var(--text-0);margin-top:2px;">${esc(def.description)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
                <span class="simco-ach-stars" title="Tier">${starsHtml}</span>
                <span class="simco-ach-reward" title="Sim Boost Reward">
                  ${prog.unlocked ? `✓ Day ${dayDone ?? s.day}` : `◆ ${def.boostReward}`}
                </span>
              </div>
            </div>
            <div class="simco-stripe-wrap">
              <div class="simco-stripe-fill ${prog.unlocked ? 'done' : ''}" style="width:${Math.max(prog.unlocked ? 100 : 2, barPct)}%;"></div>
              <div class="simco-stripe-txt">${prog.current.toLocaleString()} out of ${prog.target.toLocaleString()}</div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderLibraryTab(s: GameState, draft: UiDraft): string {
  const activeId = draft.librarySelectedGuide;
  const isArchive = activeId === 'archive';
  const openGuide = activeId && activeId !== 'index' ? LIBRARY_GUIDES.find((g) => g.id === activeId) : undefined;

  if (isArchive) {
    return `
      <div class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Company Times Archive (${(s.newspaperArchive ?? []).length})</div>
            <div class="panel-sub">Historical economy phase editions and market bulletins</div>
          </div>
          <button class="btn btn-sm" data-action="select-library-guide" data-guide="index">← Back to Library</button>
        </div>
        <div data-scroll-id="library-body" style="display:flex;flex-direction:column;gap:8px;">
          ${(s.newspaperArchive ?? [])
            .map(
              (p) => `
            <div class="wiki-section" style="margin-top:0;">
              <div class="wiki-section-title">
                <span>${esc(p.title)}</span>
                <span class="q-badge">${esc(p.phase.toUpperCase())}</span>
              </div>
              <p style="margin:0 0 6px;font-size:13px;">${esc(p.summary)}</p>
              <ul class="muted" style="margin:0;padding-left:18px;font-size:12px;">
                ${p.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}
              </ul>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  if (openGuide) {
    return `
      <div class="panel">
        <div class="panel-header">
          <div>
            <span class="q-badge">${esc(openGuide.articleId)}</span>
            <span class="q-badge" style="margin-left:4px;">${esc(openGuide.category)}</span>
            <div class="panel-title" style="margin-top:4px;">${esc(openGuide.title)}</div>
            <div class="panel-sub">${esc(openGuide.summary)}</div>
            ${openGuide.sourceUrl ? `<div class="tiny muted" style="margin-top:4px;">Verified source: <span class="mono">${esc(openGuide.sourceUrl)}</span></div>` : ''}
          </div>
          <button class="btn btn-sm" data-action="select-library-guide" data-guide="index">← Back to Library</button>
        </div>
        <div data-scroll-id="library-body">
          ${openGuide.sections
            .map(
              (sec) => `
            <div class="wiki-section">
              <div class="wiki-section-title">${esc(sec.heading)}</div>
              <ul style="margin:0;padding-left:18px;line-height:1.65;font-size:13px;">
                ${sec.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}
              </ul>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  // Categorized Library Hub displaying all 15 verified articles (WIKI-001 through WIKI-015)
  const grouped = new Map<string, typeof LIBRARY_GUIDES>();
  for (const g of LIBRARY_GUIDES) {
    const list = grouped.get(g.category) ?? [];
    list.push(g);
    grouped.set(g.category, list);
  }
  const catOrder = Array.from(grouped.keys());

  return `
    <div style="max-width:780px;margin:0 auto;" data-scroll-id="library-body">
      <div style="text-align:center;font-family:var(--font-heading);font-size:20px;font-weight:700;letter-spacing:0.04em;margin-bottom:6px;">LIBRARY (${LIBRARY_GUIDES.length} Articles)</div>
      <div class="simco-lib-group" style="margin-bottom:10px;">
        <button class="simco-lib-row" data-action="select-library-guide" data-guide="archive">
          <span>🗞️</span>
          <div>
            <div style="font-weight:700;">Company Times Archive (${(s.newspaperArchive ?? []).length} issues)</div>
            <div class="muted" style="font-size:12px;">Economy phase bulletins and real-time market notes</div>
          </div>
          <span class="chev">›</span>
        </button>
      </div>
      ${catOrder
        .map(
          (cat) => `
        <div class="simco-lib-cat">${esc(cat)}</div>
        <div class="simco-lib-group">
          ${(grouped.get(cat) ?? [])
            .map(
              (g) => `
            <button class="simco-lib-row" data-action="select-library-guide" data-guide="${g.id}">
              <span>📰</span>
              <div>
                <div style="font-weight:700;"><span class="q-badge" style="margin-right:6px;">${esc(g.articleId)}</span>${esc(g.title)}</div>
                <div class="muted" style="font-size:12px;">${esc(g.summary)}</div>
              </div>
              <span class="chev">›</span>
            </button>`
            )
            .join('')}
        </div>`
        )
        .join('')}
    </div>
  `;
}

export function renderProfileTab(s: GameState, draft: UiDraft): string {
  const showcased = s.inventory.filter((l) => l.displayOnProfile);
  const leaderboard = getLeaderboardEntries(s);
  const unlockedAch = ACHIEVEMENT_DEFS.filter((d) => Boolean(s.achievements?.[d.key]));
  const bioVal = draft.profileBioDraft ?? s.companyBio;
  const nameVal = draft.companyNameDraft || s.companyName;

  return `
    <div class="panel">
      <div class="panel-head">
        <span>Company Profile &amp; Realm Rankings</span>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button class="btn tiny" data-action="open-saves-modal">Saves &amp; New Start</button>
          <button class="btn tiny primary" data-action="browse-companies">Browse Companies (${PARTNERS.length})</button>
          <span class="tiny muted">Realm ${s.realm} · Level ${s.playerLevel}</span>
        </div>
      </div>
      <div class="panel-body" data-scroll-id="profile-body" style="overflow-y:auto;max-height:calc(100vh - 150px);">
        <div class="wiki-hero">
          <div class="profile-logo" style="background:${esc(s.companyLogoColor)};">${esc(s.companyLogoIcon)}</div>
          <div style="flex:1;min-width:220px;">
            <h3 style="margin:0;">${esc(s.companyName)}</h3>
            <p class="tiny muted" style="margin:4px 0;">${esc(s.companyBio)}</p>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              ${(s.companyTags ?? []).map((t) => `<span class="tag blue">#${esc(t)}</span>`).join('')}
            </div>
          </div>
          <div class="kpi-grid" style="min-width:240px;">
            <div class="kpi-tile"><span class="k">Company Value</span><span class="v mono">${money(getCompanyValue(s))}</span></div>
            <div class="kpi-tile"><span class="k">Achievements</span><span class="v mono">${unlockedAch.length}/${ACHIEVEMENT_DEFS.length}</span></div>
          </div>
        </div>

        <div class="wiki-grid-2">
          <div class="wiki-section">
            <div class="wiki-section-title">Edit Profile</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <label class="tiny">Company Name
                <input type="text" value="${esc(nameVal)}" data-draft-input="companyNameDraft" style="width:100%;padding:5px 8px;" />
              </label>
              <label class="tiny">Bio
                <input type="text" value="${esc(bioVal)}" data-draft-input="profileBioDraft" style="width:100%;padding:5px 8px;" />
              </label>
              <div class="tiny">Logo Icon:
                <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
                  ${LOGO_ICON_OPTIONS.map(
                    (ic) => `<button class="btn tiny ${s.companyLogoIcon === ic ? 'primary' : ''}" data-action="set-profile-icon" data-icon="${esc(ic)}">${ic}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="tiny">Logo Color:
                <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
                  ${LOGO_COLOR_OPTIONS.map(
                    (col) => `<button class="btn tiny" style="background:${col};width:22px;height:22px;padding:0;border:${s.companyLogoColor === col ? '2px solid #fff' : '1px solid var(--border)'};" data-action="set-profile-color" data-color="${col}"></button>`
                  ).join('')}
                </div>
              </div>
              <div class="tiny">Trade Tags (max 5):
                <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
                  ${PRESET_TRADE_TAGS.map((tag) => {
                    const active = (s.companyTags ?? []).includes(tag);
                    return `<button class="btn tiny ${active ? 'primary' : ''}" data-action="toggle-profile-tag" data-tag="${tag}">#${tag}</button>`;
                  }).join('')}
                </div>
              </div>
              <button class="btn primary tiny" data-action="save-profile">Save Name &amp; Bio</button>
            </div>
          </div>

          <div class="wiki-section">
            <div class="wiki-section-title">Showcased Warehouse Lots (${showcased.length})</div>
            ${
              showcased.length === 0
                ? `<div class="tiny muted">Click the ★ Showcase icon on any lot in your Warehouse to feature it here.</div>`
                : `<div class="wiki-chip-grid">
                    ${showcased
                      .map(
                        (l) => `
                      <button class="wiki-chip-card" data-action="enc-open-item" data-item="${esc(l.itemId)}">
                        <div style="display:flex;align-items:center;gap:6px;">
                          <img src="${getItemArtworkUrl(l.itemId)}" style="width:22px;height:22px;object-fit:contain;" loading="lazy" decoding="async" />
                          <b class="tiny">${esc(RESOURCES[l.itemId]?.name ?? l.itemId)}${itemSupportsQuality(l.itemId) ? ` Q${l.quality}` : ''}</b>
                        </div>
                        <span class="mono tiny muted">Qty: ${Math.floor(l.qty).toLocaleString()}</span>
                      </button>`
                      )
                      .join('')}
                  </div>`
            }
            <div class="wiki-section-title" style="margin-top:12px;">Certificates (${(s.certificates ?? []).length}) &amp; Collectibles (${(s.collectibles ?? []).length})</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${(s.certificates ?? []).map((c) => `<span class="tag good">📜 ${esc(c.title)} (${c.tier})</span>`).join('')}
              ${(s.collectibles ?? []).map((c) => `<span class="tag warn">🎁 ${esc(c.name)} ×${c.ownedQty}</span>`).join('')}
              ${(s.certificates ?? []).length === 0 && (s.collectibles ?? []).length === 0 ? `<span class="tiny muted">Earn milestones and participate in seasons to collect awards.</span>` : ''}
            </div>
          </div>
        </div>

        <div class="wiki-section" id="ai-settings-panel">
          <div class="wiki-section-title">
            <span>AI Competitors &amp; Model Settings</span>
            <span class="tag ${draft.aiServerConfigured && s.aiSettings?.enabled ? 'good' : ''}">
              ${!draft.aiServerConfigured ? 'Offline Heuristic (No Server Key)' : s.aiSettings?.enabled ? 'AI Live Ready' : 'AI Paused'}
            </span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
            <button class="btn tiny ${s.aiSettings?.enabled ? 'primary' : ''}" data-action="toggle-ai-master">
              Hybrid AI: ${s.aiSettings?.enabled ? 'ON' : 'OFF'}
            </button>
            <button class="btn tiny ${s.aiSettings?.useFastTriage !== false ? 'primary' : ''}" data-action="toggle-ai-triage">
              Fast Triage (decision-2): ${s.aiSettings?.useFastTriage !== false ? 'ON' : 'OFF'}
            </button>
            <span class="tiny mono">AI Calls Today: <b>${s.aiSettings?.callsToday ?? 0}</b></span>
            ${(() => {
              const defaultPartnerId =
                PARTNERS.find((p) => Boolean(s.aiCompanies?.[p.id]?.enabled))?.id ??
                PARTNERS[0]?.id ??
                'verdant';
              return `
                <select id="ai-test-partner-select" aria-label="Select AI rival to test" style="padding:3px 6px;font-size:11px;">
                  ${PARTNERS.map((p) => `<option value="${esc(p.id)}" ${p.id === defaultPartnerId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                </select>
                <button class="btn tiny primary" data-action="test-ai-plan" data-partner="${esc(defaultPartnerId)}">Run AI Plan Now (Test)</button>
              `;
            })()}
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;margin-bottom:10px;">
            <label class="tiny" style="display:flex;flex-direction:column;gap:3px;">
              <span>Planner Model</span>
              <select data-ai-setting="plannerModel" style="padding:5px 7px;">
                <option value="gemini-3.5-flash-lite" ${(s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite') === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite (Fast)</option>
                <option value="gemini-3.1-flash-lite" ${s.aiSettings?.plannerModel === 'gemini-3.1-flash-lite' ? 'selected' : ''}>gemini-3.1-flash-lite (Lite)</option>
                <option value="gemma-4-26b-a4b-it" ${s.aiSettings?.plannerModel === 'gemma-4-26b-a4b-it' ? 'selected' : ''}>gemma-4-26b-a4b-it (Compact ≤10k)</option>
                <option value="gemma-4-31b-it" ${s.aiSettings?.plannerModel === 'gemma-4-31b-it' ? 'selected' : ''}>gemma-4-31b-it (Compact ≤10k)</option>
              </select>
            </label>
            <label class="tiny" style="display:flex;flex-direction:column;gap:3px;">
              <span>Fallback Model (on 429)</span>
              <select data-ai-setting="fallbackModel" style="padding:5px 7px;">
                <option value="gemini-3.1-flash-lite" ${(s.aiSettings?.fallbackModel ?? 'gemini-3.1-flash-lite') === 'gemini-3.1-flash-lite' ? 'selected' : ''}>gemini-3.1-flash-lite (Lite)</option>
                <option value="gemini-3.5-flash-lite" ${s.aiSettings?.fallbackModel === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite (Fast)</option>
                <option value="gemma-4-26b-a4b-it" ${s.aiSettings?.fallbackModel === 'gemma-4-26b-a4b-it' ? 'selected' : ''}>gemma-4-26b-a4b-it (Compact ≤10k)</option>
                <option value="gemma-4-31b-it" ${s.aiSettings?.fallbackModel === 'gemma-4-31b-it' ? 'selected' : ''}>gemma-4-31b-it (Compact ≤10k)</option>
              </select>
            </label>
            <label class="tiny" style="display:flex;flex-direction:column;gap:3px;">
              <span>Strategy Thinking Level</span>
              <select data-ai-setting="thinkingLevel" style="padding:5px 7px;">
                <option value="minimal" ${s.aiSettings?.thinkingLevel === 'minimal' ? 'selected' : ''}>Minimal (Fastest)</option>
                <option value="low" ${s.aiSettings?.thinkingLevel === 'low' ? 'selected' : ''}>Low (Quick)</option>
                <option value="medium" ${(s.aiSettings?.thinkingLevel ?? 'medium') === 'medium' ? 'selected' : ''}>Medium (Balanced)</option>
                <option value="high" ${s.aiSettings?.thinkingLevel === 'high' ? 'selected' : ''}>High (Deep Strategy)</option>
              </select>
            </label>
            <label class="tiny" style="display:flex;flex-direction:column;gap:3px;">
              <span>DM Reply Thinking Level</span>
              <select data-ai-setting="dmThinkingLevel" style="padding:5px 7px;">
                <option value="minimal" ${(s.aiSettings?.dmThinkingLevel ?? 'minimal') === 'minimal' ? 'selected' : ''}>Minimal (Instant)</option>
                <option value="low" ${s.aiSettings?.dmThinkingLevel === 'low' ? 'selected' : ''}>Low (Quick)</option>
                <option value="medium" ${s.aiSettings?.dmThinkingLevel === 'medium' ? 'selected' : ''}>Medium (Thoughtful)</option>
                <option value="high" ${s.aiSettings?.dmThinkingLevel === 'high' ? 'selected' : ''}>High (Detailed)</option>
              </select>
            </label>
          </div>
          <div class="tiny muted" style="margin-bottom:8px;">
            API key is managed securely on the server (<code>GEMINI_API_KEY</code>) — never stored in the browser. Fast triage uses <code>gemini-decision-2</code>.
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;">
            ${PARTNERS.map((p) => {
              const aiC = s.aiCompanies?.[p.id];
              const on = Boolean(aiC?.enabled);
              return `<button class="btn tiny ${on ? 'primary' : ''}" data-action="toggle-ai-rival" data-partner="${esc(p.id)}">${on ? '●' : '○'} ${esc(p.name)}</button>`;
            }).join('')}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:8px;">
            <button class="btn tiny" data-action="open-saves-modal">Manage Save Slots</button>
            <button class="btn tiny" data-action="export-save">Export Save (.json)</button>
            <button class="btn tiny" data-action="import-save-trigger">Import Backup (.json)</button>
            <button class="btn tiny" style="color:#c9302c;" data-action="open-confirm-reset">Reset Company</button>
          </div>
        </div>

        <div class="wiki-section">
          <div class="wiki-section-title">Realm ${s.realm} Rankings / Leaderboard</div>
          <div style="overflow-x:auto;">
            <table class="wiki-table">
              <thead><tr><th>Rank</th><th>Corporation</th><th>Focus</th><th>Rating</th><th>Company Value</th><th>Campus</th></tr></thead>
              <tbody>
                ${leaderboard
                  .map(
                    (e) => `
                  <tr style="${e.isPlayer ? 'background:rgba(98,177,68,0.14);font-weight:700;' : ''}">
                    <td class="mono">#${e.rank}</td>
                    <td>${
                      e.partnerId
                        ? (() => {
                            const aiC = s.aiCompanies?.[e.partnerId];
                            const live = Boolean(s.aiSettings?.enabled && aiC?.enabled && draft.aiServerConfigured);
                            const badge = aiC?.lastStatus === 'thinking' ? 'Thinking...' : aiC?.lastStatus === 'error' ? 'AI Error' : live ? 'AI Live' : 'Heuristic';
                            const cls = aiC?.lastStatus === 'thinking' ? 'warn' : aiC?.lastStatus === 'error' ? 'bad' : live ? 'good' : '';
                            const errTitle = aiC?.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : '';
                            return `<button class="wiki-link" data-action="view-company" data-partner="${esc(e.partnerId)}">${esc(e.name)}</button> <span class="tag ${cls}" style="font-size:10px;"${errTitle}>${badge}</span>`;
                          })()
                        : `${esc(e.name)}${e.isPlayer ? ' <span class="tag good">YOU</span>' : ''}`
                    }</td>
                    <td class="tiny muted">${esc(e.specialty)}</td>
                    <td class="mono">${esc(e.rating)}</td>
                    <td class="mono">${money(e.cv)}</td>
                    <td>${
                      e.partnerId
                        ? `<button class="btn tiny" data-action="view-company" data-partner="${esc(e.partnerId)}">View Built</button>`
                        : `<span class="tiny muted">—</span>`
                    }</td>
                  </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderAuctionsTab(s: GameState): string {
  const openGov = (s.govOrders ?? []).filter((g) => g.status === 'open');
  const openSlots = Math.max(0, s.unlockedSlots - s.plots.filter((p) => p.buildingType !== null).length);

  return `
    <div class="panel">
      <div class="panel-head">
        <span>Building Auctions &amp; Government Orders</span>
        <span class="tiny muted">Open Unlocked Plots: <b class="mono">${openSlots}</b></span>
      </div>
      <div class="panel-body" data-scroll-id="auctions-body" style="overflow-y:auto;max-height:calc(100vh - 150px);">
        <div class="wiki-section" style="margin-top:0;">
          <div class="wiki-section-title">Daily Building Auctions ${AUCTIONS_LOCKED ? `<span class="tag blue" style="margin-left:6px;">Coming Soon</span>` : `(${s.auctions.length})`}</div>
          ${
            AUCTIONS_LOCKED
              ? `<div class="sub-card" style="align-items:center;text-align:center;padding:28px 20px;gap:8px;max-width:560px;margin:10px auto;">
                  <div style="font-size:28px;" aria-hidden="true">🔨</div>
                  <div style="font-size:17px;font-weight:700;">Building Auctions — Coming Soon</div>
                  <div class="tiny muted" style="max-width:440px;line-height:1.5;">
                    Sealed-bid building auctions and listing are paused while the live Exchange rolls out.
                    Your existing buildings and government procurement orders remain fully active below.
                  </div>
                  <button class="btn btn-xs btn-primary" data-action="select-tab" data-tab="market" style="margin-top:6px;">Open Live Exchange</button>
                </div>`
              : s.auctions.length === 0
              ? `<div class="tiny muted">All auctions ended. New lots list every day at 00:00 UTC.</div>`
              : `<div class="wiki-grid-2">
                  ${s.auctions
                    .map((auc) => {
                      const def = BUILDINGS[auc.buildingType];
                      const nextMinBid = Math.round(auc.currentBidUsd * 1.05);
                      const timeLeft = Math.max(0, auc.endsTotalHours - s.totalHours);
                      return `
                      <div class="ach-card">
                        <div style="display:flex;align-items:center;gap:10px;">
                          <img src="${getBuildingArtworkUrl(auc.buildingType, getBuildingVisualTier(auc.level))}" style="width:48px;height:48px;object-fit:contain;border-radius:6px;border:1px solid var(--border);background:var(--well-bg);padding:3px;" />
                          <div style="flex:1;">
                            <button class="wiki-link" data-action="enc-open-building" data-building="${esc(auc.buildingType)}">${esc(def?.name ?? auc.buildingType)} · Lv.${auc.level}</button>
                            <div class="tiny muted">${(() => {
                              const sp = resolvePartnerByName(auc.sellerName);
                              return sp ? `<button class="wiki-link" style="font-size:11px;" data-action="view-company" data-partner="${esc(sp.id)}">${esc(auc.sellerName)}</button>` : esc(auc.sellerName);
                            })()} · Ends in ${fmtTimeLeft(timeLeft)}</div>
                            ${typeof auc.abundance === 'number' ? `<span class="tag warn">${(auc.abundance * 100).toFixed(1)}% Abundance</span>` : ''}
                          </div>
                        </div>
                        <div class="tiny muted">${esc(auc.notes ?? '')}</div>
                        <div style="display:flex;justify-content:space-between;font-size:12px;">
                          <span>Guide Start: <b class="mono">${money(auc.startingBidUsd ?? auc.currentBidUsd)}</b></span>
                          <span class="tiny">${auc.playerSealedBidUsd ? `<span class="tag good">YOUR SEALED BID: ${money(auc.playerSealedBidUsd)}</span>` : `<span class="tag blue">SEALED VICKREY · 24H</span>`}</span>
                        </div>
                        ${
                          (s.similarAuctionUnlocks?.[auc.buildingType] ?? 0) > s.totalHours
                            ? `<div class="tiny pos">Similar clearing guide unlocked: <b class="mono">${money(Math.round((auc.startingBidUsd ?? auc.currentBidUsd) * 0.92))} – ${money(Math.round((auc.startingBidUsd ?? auc.currentBidUsd) * 1.48))}</b> (24h pass)</div>`
                            : `<div class="tiny muted">Want similar clearing prices? <button class="wiki-link" data-action="unlock-similar-auctions" data-building="${esc(auc.buildingType)}">Unlock (◆ 10 SB / 24h)</button></div>`
                        }
                        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                          ${
                            auc.isPlayerListing
                              ? `<span class="tag blue">YOUR LISTING · SEALED BIDS · 20% fee (${(auc.aiSealedBids?.length ?? 0)} sealed bid(s))</span>`
                              : `<input class="form-control" style="max-width:130px;height:28px;font-size:12px;" type="number" id="sealed-bid-${esc(auc.id)}" value="${auc.playerSealedBidUsd ?? nextMinBid}" step="500">
                                 <button class="btn tiny primary" data-action="place-auction-bid" data-auction="${esc(auc.id)}" data-bid="${nextMinBid}" data-input="sealed-bid-${esc(auc.id)}">${auc.playerSealedBidUsd ? 'Update Bid' : 'Submit Sealed Bid'}</button>
                                 ${auc.playerSealedBidUsd ? `<button class="btn tiny" data-action="withdraw-auction-bid" data-auction="${esc(auc.id)}">Withdraw Bid</button>` : ''}`
                          }
                        </div>
                      </div>`;
                    })
                    .join('')}
                </div>`
          }
        </div>

        ${(s.repositionQueue?.length ?? 0) > 0 ? `
        <div class="wiki-section">
          <div class="wiki-section-title">Reposition Queue (${s.repositionQueue?.length ?? 0}/35)</div>
          <div class="wiki-grid-2">
            ${(s.repositionQueue ?? []).map((item) => {
              const emptyPlot = s.plots.find((p, i) => i < s.unlockedSlots && p.buildingType === null);
              return `<div class="ach-card" style="display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <b>${esc(BUILDINGS[item.buildingType]?.name ?? item.buildingType)} · Lv.${item.level}</b>
                  <div class="tiny muted">${esc(item.source)} · Day ${item.acquiredDay}${typeof item.abundance === 'number' ? ` · ${(item.abundance * 100).toFixed(1)}% ab.` : ''}</div>
                </div>
                ${emptyPlot
                  ? `<button class="btn tiny primary" data-action="place-reposition" data-queue-id="${esc(item.id)}" data-plot="${emptyPlot.index}">Place on #${emptyPlot.index + 1}</button>`
                  : `<span class="tiny muted">Need empty plot</span>`}
              </div>`;
            }).join('')}
          </div>
        </div>` : ''}

        <div class="wiki-section">
          <div class="wiki-section-title">Government Procurement Orders (${openGov.length} Open)</div>
          ${
            openGov.length === 0
              ? `<div class="tiny muted">No open government tenders right now. New tenders rotate daily at 00:00 UTC.</div>`
              : `<div style="overflow-x:auto;">
                  <table class="wiki-table">
                    <thead><tr><th>Agency</th><th>Item</th><th>Qty</th><th>Your Stock</th><th>Payout / u</th><th>Deadline</th><th></th></tr></thead>
                    <tbody>
                      ${openGov
                        .map((g) => {
                          const have = Math.floor(getLotQty(s, g.itemId, g.minQuality));
                          return `
                          <tr>
                            <td><b>${esc(g.agencyName)}</b></td>
                            <td><button class="wiki-link" data-action="enc-open-item" data-item="${esc(g.itemId)}">${esc(RESOURCES[g.itemId]?.name ?? g.itemId)} Q${g.minQuality}+</button></td>
                            <td class="mono">${g.qty}</td>
                            <td class="mono ${have >= g.qty ? 'pos' : ''}">${have}</td>
                            <td class="mono pos">${money(g.rewardPerUnit)} <span class="tag good">+${g.bonusPctOverSpot}%</span></td>
                            <td class="mono tiny">${fmtTimeLeft(g.deadlineTotalHours - s.totalHours)}</td>
                            <td style="display:flex;gap:4px;align-items:center;">
                              ${g.playerCommitted ? `<span class="tag warn">Committed</span>` : `<button class="btn tiny" data-action="commit-gov-order" data-order="${esc(g.id)}">Commit</button>`}
                              <button class="btn tiny primary" data-action="fulfill-gov-order" data-order="${esc(g.id)}">Fulfill</button>
                            </td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>
    </div>
  `;
}

export function renderChatChannelsTab(s: GameState, draft: UiDraft): string {
  const ch = draft.selectedChatChannel ?? 'general';
  const partnerId = draft.selectedPartnerId || PARTNERS[0].id;
  const activePartner = PARTNERS.find((p) => p.id === partnerId) ?? PARTNERS[0];

  const renderRoomRouteCard = (diag: RoomRouteDiagnostic): string => {
    const isExpanded = draft.roomRouteExpanded[diag.messageId] !== false;
    const isNoExpanded = Boolean(draft.roomRouteNoExpanded[diag.messageId]);
    const avgOver = diag.avgTokensPerCompany > 50;
    const totalOver = diag.inputTokensEst > 10_000;
    const statusBadge =
      diag.status === 'pending'
        ? `<span class="tag warn">Routing 200...</span>`
        : diag.status === 'error'
        ? `<span class="tag bad">Error</span>`
        : `<span class="tag good">YES ${diag.yesCompanies.length}/${diag.yesCompanies.length + diag.noCompanies.length}</span>`;

    return `
      <div class="rr-card" data-rr-msg="${esc(diag.messageId)}">
        <button type="button" class="rr-head" data-action="toggle-room-route" data-msg-id="${esc(diag.messageId)}">
          <span class="rr-title">Stage-1 Router · ${esc(diag.modelUsed)}</span>
          <span class="rr-head-right">
            ${statusBadge}
            <span class="rr-chev">${isExpanded ? '▾' : '▸'}</span>
          </span>
        </button>
        ${
          !isExpanded
            ? ''
            : `
          <div class="rr-body">
            <div class="rr-metrics">
              <span>Latency: <b class="mono">${diag.latencyMs}ms</b></span>
              <span class="${totalOver ? 'rr-warn' : ''}">Payload: <b class="mono">${diag.inputTokensEst.toLocaleString()} tok</b>${totalOver ? ' (&gt;10k!)' : ''}</span>
              <span class="${avgOver ? 'rr-warn' : ''}">Avg: <b class="mono">${diag.avgTokensPerCompany}/co</b>${avgOver ? ' (&gt;50!)' : ''}</span>
              <span>Qs: <b class="mono">${diag.questionCount}</b></span>
              <span>Output: <b class="mono">${diag.outputTokensEst} tok</b></span>
              <span>Threshold: <b class="mono">${diag.threshold.toFixed(2)}</b></span>
            </div>
            ${
              diag.status === 'pending'
                ? `<div class="rr-note">Evaluating all 200 companies via Gemini Decision 2 (single batched call)...</div>`
                : diag.status === 'error'
                ? `<div class="rr-error">${esc(diag.error ?? 'Router request failed')}</div>`
                : `
                  <div class="rr-json-line">
                    <span class="muted">Sparse JSON:</span>
                    <code class="mono">${esc(diag.rawJson)}</code>
                  </div>
                  <div class="rr-section-label">YES Companies (${diag.yesCompanies.length})</div>
                  ${
                    diag.yesCompanies.length === 0
                      ? `<div class="rr-note">No company crossed P(yes) ≥ ${diag.threshold.toFixed(2)}.</div>`
                      : `<div class="rr-yes-list">
                          ${diag.yesCompanies
                            .map(
                              (c) => `
                            <div class="rr-yes-row">
                              <div class="rr-yes-top">
                                <button type="button" class="wiki-link" style="font-weight:700;font-size:10.5px;padding:0;text-align:left;" data-action="open-roster-profile" data-company-id="${esc(c.id)}">#${esc(c.id)} ${esc(c.name)}</button>
                                <span class="mono rr-prob">${typeof c.probability === 'number' ? `${Math.round(c.probability * 100)}%` : 'YES'}</span>
                              </div>
                              <div class="rr-yes-meta">
                                ${esc(c.specialty)} · Lv ${c.level} · $${Math.round(c.cash).toLocaleString()} · <i>${esc(c.trait)}</i>
                              </div>
                              <div class="rr-yes-tags">
                                <span><b>Buys:</b> ${esc(c.buyingTags.length > 0 ? c.buyingTags.join(', ') : '-')}</span>
                                <span><b>Sells:</b> ${esc(c.sellingTags.length > 0 ? c.sellingTags.join(', ') : '-')}</span>
                              </div>
                            </div>`
                            )
                            .join('')}
                        </div>`
                  }
                  <button type="button" class="rr-no-toggle" data-action="toggle-room-route-no" data-msg-id="${esc(diag.messageId)}">
                    ${isNoExpanded ? '▾' : '▸'} NO Companies (${diag.noCompanies.length})
                  </button>
                  ${
                    !isNoExpanded
                      ? ''
                      : `<div class="rr-no-list">
                          ${diag.noCompanies
                            .map(
                              (c) =>
                                `<span class="rr-no-chip" title="${esc(c.specialty)}">#${esc(c.id)} ${esc(c.name)}${typeof c.probability === 'number' ? ` (${Math.round(c.probability * 100)}%)` : ''}</span>`
                            )
                            .join('')}
                        </div>`
                  }
                  <div class="rr-foot">
                    <span class="muted">Stage-2 reply generation disabled (experimental gate only).</span>
                    <span class="muted">${diag.lastSpokeUpdated ? 'lastSpokeMs updated' : 'Dry-run: lastSpokeMs unchanged'}</span>
                  </div>
                `
            }
          </div>
        `
        }
      </div>
    `;
  };

  const renderChannelMessages = (channel: 'general' | 'trade' | 'help') => {
    const msgs = (s.chatMessages ?? []).filter((m) => m.channel === channel);
    return `
      <div class="rr-toolbar" style="flex-shrink:0;">
        <span class="tiny muted">Experimental: 200-company Gemini Decision 2 Stage-1 router</span>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button type="button" class="btn tiny" data-action="open-roster-200">Browse 200</button>
          <button type="button" class="btn tiny ${draft.roomRouteUpdateLastSpoke ? 'warn' : ''}" data-action="toggle-room-route-lastspoke">
            ${draft.roomRouteUpdateLastSpoke ? 'Update lastSpokeMs: ON' : 'Dry-run (keep lastSpokeMs)'}
          </button>
        </div>
      </div>
      <div class="chat-msg-list" data-scroll-id="chat-room-msgs">
        ${msgs
          .map((m) => {
            const diag = m.isPlayer ? draft.roomRouteDiagnostics?.[m.id] : undefined;
            return `
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="padding:8px;border:1px solid var(--border);border-radius:6px;background:${m.isPlayer ? 'rgba(59,130,246,0.1)' : 'var(--well-bg)'};">
              <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;">
                <b>${esc(m.authorName)}</b>
                <span class="mono muted">D${m.day} ${String(m.hour).padStart(2, '0')}:00</span>
              </div>
              <div class="chat-msg-text">${esc(m.text)}${
                m.itemTag
                  ? ` <button class="wiki-link tiny" data-action="enc-open-item" data-item="${esc(m.itemTag)}">[${esc(RESOURCES[m.itemTag]?.name ?? m.itemTag)} Wiki]</button>`
                  : ''
              }</div>
            </div>
            ${diag ? renderRoomRouteCard(diag) : ''}
          </div>`;
          })
          .join('')}
      </div>
      <div class="chat-composer">
        <textarea
          rows="1"
          class="chat-textarea"
          placeholder="${channel === 'trade' ? 'Advertise with :item_id: (e.g. Selling :apples: Q0) · Shift+Enter for new line' : 'Write a message... (Shift+Enter for new line)'}"
          data-draft-input="chatDraft"
        >${esc(draft.chatDraft ?? '')}</textarea>
        <button class="btn primary tiny" data-action="send-chat" data-channel="${channel}">Send</button>
      </div>
    `;
  };

  const isScrollBody = ch === 'newspaper';

  return `
    <div class="panel chat-panel">
      <div class="chat-panel-head">
        <span>Chat, Trade Floor &amp; Company Times</span>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          ${(['general', 'trade', 'help', 'newspaper', 'dms'] as const)
            .map(
              (c) =>
                `<button class="btn tiny ${ch === c ? 'primary' : ''}" data-action="select-chat-channel" data-channel="${c}">${
                  c === 'dms' ? 'Partner DMs' : c === 'newspaper' ? 'Times' : c.toUpperCase()
                }</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="chat-panel-body ${isScrollBody ? 'chat-panel-scroll' : ''}" data-scroll-id="chat-body">
        ${
          ch === 'general' || ch === 'trade' || ch === 'help'
            ? renderChannelMessages(ch)
            : ch === 'newspaper'
              ? `
                ${(s.newsFeed ?? [])
                  .map(
                    (n) => `
                  <div class="wiki-section" style="margin-top:0;margin-bottom:8px;">
                    <div class="wiki-section-title"><span>${esc(n.title)}</span><span class="tag">${esc(n.tag)} · D${n.day}</span></div>
                    <div class="tiny">${esc(n.body)}</div>
                  </div>`
                  )
                  .join('')}`
              : `
                <div class="chat-layout">
                  <div class="chat-dm-partners">
                    ${PARTNERS.map(
                      (p) => `
                      <button class="btn tiny ${activePartner.id === p.id ? 'primary' : ''}" style="justify-content:flex-start;text-align:left;" data-action="select-dm-partner" data-partner="${esc(p.id)}">
                        ${esc(p.name)}
                      </button>`
                    ).join('')}
                  </div>
                  <div class="chat-dm-main">
                    <div class="chat-dm-meta-scroll">
                      <div class="wiki-section" style="margin-top:0;">
                        <div class="wiki-section-title">
                          <span>${esc(activePartner.name)} ${(() => {
                            const aiC = s.aiCompanies?.[activePartner.id];
                            const live = Boolean(s.aiSettings?.enabled && aiC?.enabled && draft.aiServerConfigured);
                            const badge = aiC?.lastStatus === 'thinking' ? 'Thinking...' : aiC?.lastStatus === 'error' ? 'AI Error' : live ? 'AI Live' : 'Heuristic';
                            const cls = aiC?.lastStatus === 'thinking' ? 'warn' : aiC?.lastStatus === 'error' ? 'bad' : live ? 'good' : '';
                            const errTitle = aiC?.lastStatus === 'error' && aiC.lastError ? ` title="${esc(aiC.lastError)}"` : '';
                            return `<span class="tag ${cls}" style="font-size:10px;"${errTitle}>${badge}</span>`;
                          })()}</span>
                          <span class="tag good">${activePartner.reliability}% Reliable</span>
                        </div>
                        <div class="tiny muted" style="margin-bottom:6px;">${esc(activePartner.specialty)}</div>
                        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px;">
                          ${activePartner.preferredItems
                            .slice(0, 6)
                            .map(
                              (id) =>
                                `<button class="btn tiny" data-action="enc-open-item" data-item="${esc(id)}">${esc(RESOURCES[id]?.name ?? id)}</button>`
                            )
                            .join('')}
                        </div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                          <button class="btn tiny primary" data-action="quick-contract-partner" data-partner="${esc(activePartner.id)}">Send Contract Offer</button>
                          <button class="btn tiny" data-action="view-company" data-partner="${esc(activePartner.id)}">View Campus &amp; Buildings</button>
                        </div>
                      </div>
                      ${(() => {
                        const aiC = s.aiCompanies?.[activePartner.id] ?? null;
                        if (!aiC) return '';
                        return `<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
                          ${renderDailyQueueTimelineHtml(aiC)}
                          ${renderAiInsightHtml(aiC.lastInsight, 'Latest Deep Thoughts & 24h BOM Calculations', false)}
                        </div>`;
                      })()}
                    </div>
                    <div class="chat-dm-msgs" data-scroll-id="chat-dm-msgs">
                      ${(s.partnerMessages ?? [])
                        .filter((m) => m.partnerId === activePartner.id)
                        .map((m) => {
                          const eff = m.sender === 'partner' ? m.effects : undefined;
                          const effHtml = eff
                            ? (() => {
                                const tCls = eff.trustDelta > 0 ? 'good' : eff.trustDelta < 0 ? 'bad' : '';
                                const tLabel =
                                  eff.trustDelta === 0
                                    ? `Trust: ${eff.trustAfter} (unchanged)`
                                    : `Trust: ${eff.trustBefore} → ${eff.trustAfter} (${eff.trustDelta > 0 ? '+' : ''}${eff.trustDelta})`;
                                const hasOther = eff.memoryChanges.length > 0 || eff.actionsTaken.length > 0;
                                return `<div style="margin-top:5px;padding-top:4px;border-top:1px dashed var(--border);display:flex;flex-wrap:wrap;gap:4px;align-items:center;">
                                  <span class="tiny muted" style="font-weight:700;">Effect:</span>
                                  <span class="tag ${tCls}" style="font-size:10px;padding:1px 5px;">${esc(tLabel)}</span>
                                  ${eff.memoryChanges.slice(0, 3).map((mc) => `<span class="tag info" style="font-size:10px;padding:1px 5px;">Memory: ${esc(mc)}</span>`).join('')}
                                  ${eff.actionsTaken.slice(0, 2).map((ac) => `<span class="tag warn" style="font-size:10px;padding:1px 5px;">Action: ${esc(ac.slice(0, 60))}</span>`).join('')}
                                  ${!hasOther && eff.trustDelta === 0 ? `<span class="tiny muted">No memory/action changes</span>` : ''}
                                </div>`;
                              })()
                            : '';
                          const insightHtml =
                            m.sender === 'partner' && m.insight
                              ? `<div style="margin-top:6px;">${renderAiInsightHtml(m.insight, 'Deep Thoughts & Calculations (this reply)', false)}</div>`
                              : '';
                          return `
                        <div style="padding:7px;border-radius:6px;border:1px solid var(--border);background:${m.sender === 'player' ? 'rgba(59,130,246,0.1)' : 'var(--well-bg)'};">
                          <div class="tiny muted"><b>${m.sender === 'player' ? esc(s.companyName) : esc(activePartner.name)}</b> · D${m.day}</div>
                          <div class="chat-msg-text">${esc(m.text)}</div>
                          ${effHtml}
                          ${insightHtml}
                        </div>`;
                        })
                        .join('') || `<div class="tiny muted">No messages with ${esc(activePartner.name)} yet.</div>`}
                      ${(() => {
                        const aiC = s.aiCompanies?.[activePartner.id];
                        if (aiC?.lastStatus !== 'thinking') return '';
                        const mdl = s.aiSettings?.plannerModel ?? 'gemini-3.5-flash-lite';
                        const lvl = s.aiSettings?.thinkingLevel ?? 'medium';
                        return `<div style="margin-top:4px;">${renderAiLoadingCardHtml(
                          `${activePartner.name} is thinking`,
                          `Using ${mdl} (${lvl} thinking) to run full BOM, upgrade ROI, and 24h queue checks...`,
                          ['Reading Your DM', 'Auditing 24h BOM', 'Evaluating Upgrades & Robots', 'Updating 1–4h Queue']
                        )}</div>`;
                      })()}
                    </div>
                    <div class="chat-composer">
                      ${(() => {
                        const thinking = s.aiCompanies?.[activePartner.id]?.lastStatus === 'thinking';
                        return `<textarea
                          rows="1"
                          class="chat-textarea"
                          placeholder="Message ${esc(activePartner.name)}... (Shift+Enter for new line)"
                          data-draft-input="dmDraft"
                          ${thinking ? 'disabled' : ''}
                        >${esc(draft.dmDraft ?? '')}</textarea>
                        <button class="btn primary tiny" data-action="send-dm" data-partner="${esc(activePartner.id)}" ${thinking ? 'disabled' : ''}>${thinking ? '<span class="ai-btn-spinner" style="width:10px;height:10px;border-width:1.5px;margin-right:4px;"></span>Thinking...' : 'Send DM'}</button>`;
                      })()}
                    </div>
                  </div>
                </div>`
        }
      </div>
    </div>
  `;
}
