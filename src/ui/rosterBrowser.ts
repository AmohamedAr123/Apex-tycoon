import {
  applyRoster200Overrides,
  formatRoster200Row,
  getRoster200,
  type RosterCompany,
  type RosterStageRole,
} from '../ai/roster200';
import { getBuildingArtworkUrl, getItemArtworkUrl } from '../config';
import { BUILDINGS, RESOURCES, itemSupportsQuality } from '../data/catalog';
import { getBuildingVisualTier } from '../sim/engine';
import type { GameState } from '../types';
import type { UiDraft } from './render';

function esc(v: string): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtQty(n: number): string {
  const abs = Math.abs(Math.round(n));
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(abs / 1000)}k`;
  if (abs >= 1_000) return `${(abs / 1_000).toFixed(1)}k`;
  return String(abs);
}

function roleLabel(role?: RosterStageRole): { text: string; cls: string } {
  switch (role) {
    case 'input':
      return { text: 'UPSTREAM', cls: 'upstream' };
    case 'mid':
      return { text: 'MID-STAGE', cls: 'mid' };
    case 'output':
      return { text: 'FINAL OUTPUT', cls: 'output' };
    case 'retail':
      return { text: 'RETAIL', cls: 'retail' };
    case 'research':
      return { text: 'R&D LAB', cls: 'research' };
    default:
      return { text: 'FACILITY', cls: 'output' };
  }
}

export function filterRosterCompanies(
  roster: readonly RosterCompany[],
  opts: {
    search?: string;
    tag?: string;
    tagSide?: 'any' | 'buy' | 'sell';
    specialty?: string;
  }
): RosterCompany[] {
  const q = (opts.search ?? '').trim().toLowerCase();
  const tag = (opts.tag ?? '').trim();
  const tagLower = tag.toLowerCase();
  const side = opts.tagSide ?? 'any';
  const specialty = (opts.specialty ?? 'all').trim();

  return roster.filter((c) => {
    if (specialty && specialty !== 'all' && c.specialty !== specialty) return false;

    if (tagLower) {
      const hasBuy = c.buyingTags.some((t) => t.toLowerCase() === tagLower);
      const hasSell = c.sellingTags.some((t) => t.toLowerCase() === tagLower);
      if (side === 'buy' && !hasBuy) return false;
      if (side === 'sell' && !hasSell) return false;
      if (side === 'any' && !hasBuy && !hasSell) return false;
    }

    if (q) {
      const idMatch = c.id === q || `#${c.id}` === q;
      const nameMatch = c.name.toLowerCase().includes(q);
      const specMatch = c.specialty.toLowerCase().includes(q);
      const lineMatch = c.productionLineName.toLowerCase().includes(q);
      const traitMatch = c.trait.toLowerCase().includes(q);
      const buyMatch = c.buyingTags.some((t) => t.toLowerCase().includes(q));
      const sellMatch = c.sellingTags.some((t) => t.toLowerCase().includes(q));
      const bldgMatch = c.buildings.some((b) => {
        const bName = BUILDINGS[b.buildingType]?.name ?? b.buildingType;
        return bName.toLowerCase().includes(q) || b.buildingType.toLowerCase().includes(q);
      });
      if (!idMatch && !nameMatch && !specMatch && !lineMatch && !traitMatch && !buyMatch && !sellMatch && !bldgMatch) {
        return false;
      }
    }

    return true;
  });
}

function renderRosterCompanyProfile(c: RosterCompany, nowMs: number, saveSeed: number): string {
  const trustPct = Math.max(0, Math.min(100, Math.round(((c.trust + 100) / 200) * 100)));
  const totalLevels = c.buildings.reduce((acc, b) => acc + b.level, 0);

  // Group buildings into ordered tier columns so multi-building vertical chains read clearly.
  const tierDefs: Array<{ role: RosterStageRole; label: string; cls: string }> = [
    { role: 'input', label: 'Raw & Utilities', cls: 'upstream' },
    { role: 'mid', label: 'Processing', cls: 'mid' },
    { role: 'output', label: 'Final Output', cls: 'output' },
    { role: 'retail', label: 'Retail Network', cls: 'retail' },
    { role: 'research', label: 'R&D Campus', cls: 'research' },
  ];

  interface GroupedFlowNode {
    buildingType: string;
    targetItemId?: string;
    count: number;
    minLv: number;
    maxLv: number;
    quality: number;
    dailyOutput: number;
  }

  const activeTiers = tierDefs
    .map((td) => {
      const tierBldgs = c.buildings.filter((b) => (b.stageRole ?? 'output') === td.role);
      const map = new Map<string, GroupedFlowNode>();
      for (const b of tierBldgs) {
        const key = `${b.buildingType}:${b.targetItemId ?? ''}`;
        const bQ = b.quality ?? 0;
        const bOut = b.dailyOutput ?? 0;
        const existing = map.get(key);
        if (existing) {
          existing.count++;
          if (b.level < existing.minLv) existing.minLv = b.level;
          if (b.level > existing.maxLv) existing.maxLv = b.level;
          if (bQ > existing.quality) existing.quality = bQ;
          existing.dailyOutput += bOut;
        } else {
          map.set(key, {
            buildingType: b.buildingType,
            targetItemId: b.targetItemId,
            count: 1,
            minLv: b.level,
            maxLv: b.level,
            quality: bQ,
            dailyOutput: bOut,
          });
        }
      }
      return { ...td, totalCount: tierBldgs.length, nodes: [...map.values()] };
    })
    .filter((t) => t.nodes.length > 0);

  const flowHtml = activeTiers
    .map((tierGroup, tIdx) => {
      const nodesHtml = tierGroup.nodes
        .map((st) => {
          const def = BUILDINGS[st.buildingType];
          const bName = def?.shortName ?? def?.name ?? st.buildingType;
          const itemDef = st.targetItemId ? RESOURCES[st.targetItemId] : undefined;
          const visualTier = getBuildingVisualTier(st.maxLv);
          const lvLabel = st.minLv === st.maxLv ? `Lv ${st.minLv}` : `Lv ${st.minLv}–${st.maxLv}`;
          const isRetail = Boolean(def?.isRetail || def?.category === 'Sales');
          const nodeSupportsQ = st.targetItemId ? itemSupportsQuality(st.targetItemId) : true;
          const outLabel = !isRetail && st.dailyOutput > 0 ? `${fmtQty(st.dailyOutput)}/d` : isRetail ? `Q${st.quality}+ retail` : '';
          return `
            <div class="rp-flow-node">
              ${st.count > 1 ? `<span class="rp-flow-count mono">×${st.count}</span>` : ''}
              <img src="${getBuildingArtworkUrl(st.buildingType, visualTier)}" alt="${esc(bName)}" class="rp-flow-img" loading="lazy" />
              <div class="rp-flow-name">${esc(bName)}</div>
              <div class="rp-flow-lv mono">${lvLabel}${nodeSupportsQ ? ` · Q${st.quality}` : ''}</div>
              ${outLabel ? `<div class="rp-flow-out mono">${outLabel}</div>` : ''}
              ${
                itemDef
                  ? `<div class="rp-flow-item">
                      <img src="${getItemArtworkUrl(itemDef.id)}" alt="${esc(itemDef.name)}" />
                      <span>${esc(itemDef.name)}</span>
                    </div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');
      const arrow = tIdx < activeTiers.length - 1 ? `<span class="rp-flow-arrow">→</span>` : '';
      return `
        <div class="rp-flow-tier ${tierGroup.cls}">
          <div class="rp-flow-tier-lbl">${esc(tierGroup.label)} <span class="mono">(${tierGroup.totalCount})</span></div>
          <div class="rp-flow-tier-nodes">${nodesHtml}</div>
        </div>
        ${arrow}
      `;
    })
    .join('');

  const bldgRowsHtml = c.buildings
    .map((b) => {
      const def = BUILDINGS[b.buildingType];
      const bName = def?.name ?? b.buildingType;
      const tier = getBuildingVisualTier(b.level);
      const itemDef = b.targetItemId ? RESOURCES[b.targetItemId] : undefined;
      const role = roleLabel(b.stageRole);
      const recipe =
        def && !def.isRetail && def.category !== 'Sales'
          ? (b.targetItemId ? def.recipes.find((r) => r.outputId === b.targetItemId) : undefined) ?? def.recipes[0]
          : undefined;
      const bQ = b.quality ?? 0;
      const bOut = b.dailyOutput ?? 0;
      const reqInQ = bQ >= 1 ? bQ - 1 : 0;
      const isRetail = Boolean(def?.isRetail || def?.category === 'Sales');
      const inputText =
        recipe && recipe.inputs.length > 0
          ? recipe.inputs.map((inp) => `${RESOURCES[inp.itemId]?.name ?? inp.itemId} (Q${reqInQ}+)`).join(', ')
          : '';
      return `
        <div class="rp-bldg-row">
          <img src="${getBuildingArtworkUrl(b.buildingType, tier)}" alt="${esc(bName)}" class="rp-bldg-img" loading="lazy" />
          <div class="rp-bldg-info">
            <div class="rp-bldg-top">
              <b>${esc(bName)}</b>
              <span class="mono rp-bldg-lv">Lv ${b.level}</span>
              <span class="mono rp-q-pill">${isRetail ? `Q${bQ}+` : `Q${bQ}`}</span>
              <span class="rp-role ${role.cls}">${role.text}</span>
              ${!isRetail && bOut > 0 ? `<span class="mono rp-bldg-out">${fmtQty(bOut)}/d</span>` : ''}
            </div>
            <div class="rp-bldg-sub">
              ${
                itemDef
                  ? `<button type="button" class="wiki-link tiny" data-action="enc-open-item" data-item="${esc(itemDef.id)}">${esc(itemDef.name)}</button>`
                  : ''
              }
              ${
                isRetail
                  ? `<span class="muted">· Stocks Q${bQ}+ for consumers</span>`
                  : inputText
                    ? `<span class="muted">· Needs: ${esc(inputText)}</span>`
                    : `<span class="muted">· No external inputs</span>`
              }
            </div>
          </div>
          <button type="button" class="btn tiny" data-action="enc-open-building" data-building="${esc(b.buildingType)}">Info</button>
        </div>
      `;
    })
    .join('');

  const buyTagsHtml =
    c.buyingOffers.length > 0
      ? c.buyingOffers
          .map((o) => {
            const supportsQ = itemSupportsQuality(o.itemId);
            const qBadge = supportsQ ? (o.acceptsHigherQuality ? `Q${o.quality}+` : `Q${o.quality}`) : '';
            const qtyTxt = o.dailyQty > 0 ? ` <span class="rb-tag-qty mono">${fmtQty(o.dailyQty)}/d</span>` : '';
            const partTxt =
              o.coveragePct !== null && o.coveragePct > 0
                ? ` <span class="rb-tag-part mono">${o.coveragePct}% self</span>`
                : '';
            return `<button type="button" class="rb-tag buy" title="${esc(o.note)}" data-action="roster-profile-filter-tag" data-tag="${esc(o.name)}" data-side="buy">${qBadge ? `<span class="rb-q buy mono">${qBadge}</span> ` : ''}${esc(o.name)}${qtyTxt}${partTxt}</button>`;
          })
          .join('')
      : `<span class="rb-none">Self-supplied (no external buying tags)</span>`;

  const sellTagsHtml =
    c.sellingOffers.length > 0
      ? c.sellingOffers
          .map((o) => {
            const supportsQ = itemSupportsQuality(o.itemId);
            const qtyTxt = o.dailyQty > 0 ? ` <span class="rb-tag-qty mono">${fmtQty(o.dailyQty)}/d</span>` : '';
            return `<button type="button" class="rb-tag sell" title="${esc(o.note)}" data-action="roster-profile-filter-tag" data-tag="${esc(o.name)}" data-side="sell">${supportsQ ? `<span class="rb-q sell mono">Q${o.quality}</span> ` : ''}${esc(o.name)}${qtyTxt}</button>`;
          })
          .join('')
      : `<span class="rb-none">Pure retail (sells directly to NPC consumers)</span>`;

  const balanceRowsHtml = c.itemFlows
    .map((f) => {
      const qTxt = itemSupportsQuality(f.itemId) ? (f.acceptsHigherQuality ? `Q${f.quality}+` : `Q${f.quality}`) : '—';
      const statusBadge =
        f.status === 'balanced'
          ? `<span class="rp-bal-pill balanced">Balanced ${f.coveragePct ?? 100}%</span>`
          : f.status === 'surplus'
            ? `<span class="rp-bal-pill surplus">${f.consumedPerDay > 0 ? `Surplus ${f.coveragePct}%` : 'Output'}</span>`
            : f.status === 'retail_buy'
              ? `<span class="rp-bal-pill buy">Retail Buy</span>`
              : f.producedPerDay > 0
                ? `<span class="rp-bal-pill partial">Partial ${f.coveragePct}%</span>`
                : `<span class="rp-bal-pill buy">Ext. Buy</span>`;
      const netTxt =
        f.status === 'retail_buy'
          ? '—'
          : f.netPerDay > 0
            ? `+${fmtQty(f.netPerDay)}`
            : f.netPerDay < 0
              ? `-${fmtQty(Math.abs(f.netPerDay))}`
              : '0';
      const netCls = f.netPerDay > 0 ? 'pos' : f.netPerDay < 0 ? 'neg' : '';
      return `
        <tr>
          <td class="rp-bal-item">
            <img src="${getItemArtworkUrl(f.itemId)}" alt="${esc(f.name)}" loading="lazy" />
            <span>${esc(f.name)}</span>
          </td>
          <td class="mono rp-bal-q">${qTxt}</td>
          <td class="mono rp-bal-num">${f.producedPerDay > 0 ? fmtQty(f.producedPerDay) : '—'}</td>
          <td class="mono rp-bal-num">${f.consumedPerDay > 0 ? fmtQty(f.consumedPerDay) : '—'}</td>
          <td class="mono rp-bal-num ${netCls}">${netTxt}</td>
          <td>${statusBadge}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="rp-wrap">
      <div class="rp-topbar">
        <button type="button" class="btn btn-xs" data-action="roster-close-profile">← Back to 200 Companies</button>
        <span class="mono tiny muted">Save Seed #${saveSeed}</span>
      </div>

      <div class="rp-hero">
        <div class="rp-avatar" style="background:${esc(c.logoColor)};">${c.logoIcon}</div>
        <div class="rp-hero-text">
          <div class="rp-hero-title">
            <span class="rp-hero-id mono">#${esc(c.id)}</span>
            <strong>${esc(c.name)}</strong>
            <span class="rp-rating">${esc(c.rating)}</span>
            ${c.isExpanding ? `<span class="rb-exp-badge">Expanding</span>` : ''}
          </div>
          <div class="rp-hero-sub">
            ${esc(c.specialty)} · <b>${esc(c.productionLineName)}</b>
          </div>
          <div class="rp-hero-sub muted">
            Level <b class="mono">${c.level}</b> · ${c.buildings.length}/${c.unlockedSlots} slots · ${totalLevels} total lv · <i>${esc(c.trait)}</i>
          </div>
        </div>
      </div>

      <div class="rp-kpi-grid">
        <div class="rp-kpi">
          <span class="rp-kpi-lbl">Cash on Hand</span>
          <b class="mono rp-kpi-val pos">${fmtUsd(c.cash)}</b>
        </div>
        <div class="rp-kpi">
          <span class="rp-kpi-lbl">Company Value</span>
          <b class="mono rp-kpi-val">${fmtUsd(c.cv)}</b>
        </div>
        <div class="rp-kpi">
          <span class="rp-kpi-lbl">Buildings / Slots</span>
          <b class="mono rp-kpi-val">${c.buildings.length} / ${c.unlockedSlots}</b>
          <span class="rp-kpi-sub mono">${totalLevels} total lv</span>
        </div>
        <div class="rp-kpi">
          <span class="rp-kpi-lbl">Daily Output (24h)</span>
          <b class="mono rp-kpi-val">${c.totalDailyOutputUnits > 0 ? `${fmtQty(c.totalDailyOutputUnits)}/d` : 'Retail'}</b>
          <span class="rp-kpi-sub mono">Trust ${c.trust >= 0 ? `+${c.trust}` : c.trust}</span>
        </div>
      </div>

      <div class="rp-trust-strip">
        <span class="rp-kpi-lbl">Trust</span>
        <div class="rp-trust-bar"><div class="rp-trust-fill ${c.trust >= 0 ? 'pos' : 'neg'}" style="width:${trustPct}%"></div></div>
        <span class="mono rp-kpi-sub">${c.trust}</span>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title">About</div>
        <div class="rp-bio">${esc(c.bio)}</div>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title-row">
          <div class="rp-sec-title">Production Line Flow</div>
          <span class="mono rp-sec-meta">${c.buildings.length}/${c.unlockedSlots} slots · ${activeTiers.length} tiers</span>
        </div>
        <div class="rp-chain-text">${esc(c.productionChain)}</div>
        <div class="rp-flow">${flowHtml}</div>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title">Trade Profile (Tap any tag to find peers)</div>
        <div class="rb-tag-rows">
          <div class="rb-tag-line">
            <span class="rb-dir buy">BUY</span>
            <div class="rb-chip-wrap">${buyTagsHtml}</div>
          </div>
          <div class="rb-tag-line">
            <span class="rb-dir sell">SELL</span>
            <div class="rb-chip-wrap">${sellTagsHtml}</div>
          </div>
        </div>
        <div class="rp-q-note">Quality rule: making <b>Q</b> requires inputs at <b>Q−1</b> or higher. Buying items show minimum quality (e.g. <b>Q2+</b>); higher quality is accepted if cost-effective.</div>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title-row">
          <div class="rp-sec-title">Daily Material Balance (24h Theoretical)</div>
          <span class="mono rp-sec-meta">100% base speed</span>
        </div>
        <div class="rp-bal-wrap">
          <table class="rp-bal-tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th>Q</th>
                <th class="r">Prod/d</th>
                <th class="r">Use/d</th>
                <th class="r">Net/d</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>${balanceRowsHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title">Facilities (${c.buildings.length}/${c.unlockedSlots} slots)</div>
        <div class="rp-bldg-list">${bldgRowsHtml}</div>
      </div>

      <div class="rp-section">
        <div class="rp-sec-title">Stage-1 Router Payload Row</div>
        <code class="rb-row-code mono">${esc(formatRoster200Row(c, nowMs))}</code>
      </div>
    </div>
  `;
}

export function renderRoster200Browser(s: GameState, draft: UiDraft): string {
  const nowMs = Date.now();
  const seed = s.roster200Seed ?? 20261231;
  const roster = applyRoster200Overrides(getRoster200(seed), s.roster200Overrides);

  // If a company profile is selected, show its full profile page.
  if (draft.rosterSelectedCompanyId !== null && draft.rosterSelectedCompanyId !== undefined && draft.rosterSelectedCompanyId !== '') {
    const selected = roster.find((c) => c.id === draft.rosterSelectedCompanyId);
    if (selected) {
      return renderRosterCompanyProfile(selected, nowMs, seed);
    }
  }

  const side: 'any' | 'buy' | 'sell' =
    draft.rosterTagSide === 'buy' || draft.rosterTagSide === 'sell' ? draft.rosterTagSide : 'any';
  const activeTag = draft.rosterTagFilter ?? '';
  const activeSpec = draft.rosterSpecialtyFilter || 'all';
  const search = draft.rosterSearch ?? '';

  const tagCounts = new Map<string, number>();
  const specCounts = new Map<string, number>();
  for (const c of roster) {
    specCounts.set(c.specialty, (specCounts.get(c.specialty) ?? 0) + 1);
    const seen = new Set<string>();
    if (side === 'any' || side === 'buy') {
      for (const t of c.buyingTags) seen.add(t);
    }
    if (side === 'any' || side === 'sell') {
      for (const t of c.sellingTags) seen.add(t);
    }
    for (const t of seen) {
      tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
  }
  const sortedTags = [...tagCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const sortedSpecs = [...specCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const filtered = filterRosterCompanies(roster, {
    search,
    tag: activeTag,
    tagSide: side,
    specialty: activeSpec,
  });

  const hasFilters = Boolean(search.trim() || activeTag || (activeSpec && activeSpec !== 'all') || side !== 'any');

  const tagOptions = sortedTags
    .map(
      ([t, count]) =>
        `<option value="${esc(t)}" ${activeTag === t ? 'selected' : ''}>${esc(t)} (${count})</option>`
    )
    .join('');

  const specOptions = sortedSpecs
    .map(
      ([sp, count]) =>
        `<option value="${esc(sp)}" ${activeSpec === sp ? 'selected' : ''}>${esc(sp)} (${count})</option>`
    )
    .join('');

  const cardsHtml =
    filtered.length === 0
      ? `<div class="rb-empty">No companies match the current search and tag filters.</div>`
      : filtered
          .map((c) => {
            const buyChips =
              c.buyingOffers.length > 0
                ? c.buyingOffers
                    .map((o) => {
                      const isHit = activeTag === o.name && (side === 'any' || side === 'buy');
                      const qBadge = itemSupportsQuality(o.itemId) ? (o.acceptsHigherQuality ? `Q${o.quality}+` : `Q${o.quality}`) : '';
                      return `<button type="button" class="rb-tag buy ${isHit ? 'active' : ''}" title="${esc(o.note)}" data-action="roster-filter-tag" data-tag="${esc(o.name)}" data-side="buy">${qBadge ? `<span class="rb-q buy mono">${qBadge}</span> ` : ''}${esc(o.name)}</button>`;
                    })
                    .join('')
                : `<span class="rb-none">—</span>`;
            const sellChips =
              c.sellingOffers.length > 0
                ? c.sellingOffers
                    .map((o) => {
                      const isHit = activeTag === o.name && (side === 'any' || side === 'sell');
                      const qBadge = itemSupportsQuality(o.itemId) ? `<span class="rb-q sell mono">Q${o.quality}</span> ` : '';
                      return `<button type="button" class="rb-tag sell ${isHit ? 'active' : ''}" title="${esc(o.note)}" data-action="roster-filter-tag" data-tag="${esc(o.name)}" data-side="sell">${qBadge}${esc(o.name)}</button>`;
                    })
                    .join('')
                : `<span class="rb-none">—</span>`;

            return `
              <div class="rb-card">
                <button type="button" class="rb-card-head" data-action="open-roster-profile" data-company-id="${esc(c.id)}">
                  <div class="rb-head-left">
                    <span class="rb-id mono">#${esc(c.id)}</span>
                    <span class="rb-name">${c.logoIcon} ${esc(c.name)}</span>
                  </div>
                  <div class="rb-head-right">
                    <span class="rb-lv mono">Lv${c.level}</span>
                    <span class="rb-cash mono">${fmtUsd(c.cash)}</span>
                    <span class="rb-chev">›</span>
                  </div>
                </button>
                <div class="rb-sub">
                  <span><b>${esc(c.productionLineName)}</b></span>
                  <span>· ${esc(c.rating)}</span>
                  <span>· ${c.buildings.length}/${c.unlockedSlots} bldgs</span>
                  ${c.totalDailyOutputUnits > 0 ? `<span class="mono">· ${fmtQty(c.totalDailyOutputUnits)}/d</span>` : ''}
                </div>
                <div class="rb-tag-rows">
                  <div class="rb-tag-line">
                    <span class="rb-dir buy">BUY</span>
                    <div class="rb-chip-wrap">${buyChips}</div>
                  </div>
                  <div class="rb-tag-line">
                    <span class="rb-dir sell">SELL</span>
                    <div class="rb-chip-wrap">${sellChips}</div>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  return `
    <div class="rb-wrap">
      <div class="rb-controls">
        <div class="rb-side-row">
          <button type="button" class="rb-side-btn ${side === 'any' ? 'active' : ''}" data-action="roster-tag-side" data-side="any">Any Tag</button>
          <button type="button" class="rb-side-btn ${side === 'buy' ? 'active buy' : ''}" data-action="roster-tag-side" data-side="buy">Buying</button>
          <button type="button" class="rb-side-btn ${side === 'sell' ? 'active sell' : ''}" data-action="roster-tag-side" data-side="sell">Selling</button>
        </div>
        <div class="rb-select-row">
          <select class="rb-select" data-draft="rosterTagFilter" aria-label="Filter by tag">
            <option value="">All tags (${sortedTags.length})</option>
            ${tagOptions}
          </select>
          <select class="rb-select" data-draft="rosterSpecialtyFilter" aria-label="Filter by specialty">
            <option value="all">All specialties (${roster.length})</option>
            ${specOptions}
          </select>
        </div>
        <div class="rb-status-row">
          <span class="rb-count">Showing <b>${filtered.length}</b> of ${roster.length} companies${activeTag ? ` · Tag: <b>${esc(activeTag)}</b> (${side})` : ''}</span>
          ${hasFilters ? `<button type="button" class="rb-clear-btn" data-action="roster-clear-filters">Clear</button>` : ''}
        </div>
      </div>
      <div class="rb-list">
        ${cardsHtml}
      </div>
    </div>
  `;
}
