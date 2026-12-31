import {
  BUILDING_LIST,
  LEGACY_ITEM_IDS,
  NON_EXCHANGEABLE_ITEMS,
  RESOURCE_LIST,
  RESOURCES,
  itemSupportsQuality,
} from '../data/catalog';
import { resourceIconSvg } from '../icons';
import type { ResourceDef, ResourceId } from '../types';

export type ItemPickerScope =
  | 'tradeable'
  | 'all_active'
  | 'producible'
  | 'retail'
  | 'researchable';

export interface SearchableItemPickerOptions {
  pickerId: string;
  scope: ItemPickerScope;
  value: ResourceId | 'all';
  allowAll?: boolean;
  allLabel?: string;
  className?: string;
  field?: string;
  ariaLabel?: string;
  dataAttrs?: Record<string, string>;
}

const PRODUCIBLE_IDS = new Set<string>();
for (const b of BUILDING_LIST) {
  for (const r of b.recipes) {
    PRODUCIBLE_IDS.add(r.outputId);
  }
}

const SCOPE_CACHE = new Map<ItemPickerScope, ResourceDef[]>();

export function getItemPickerItems(scope: ItemPickerScope): ResourceDef[] {
  const cached = SCOPE_CACHE.get(scope);
  if (cached) return cached;

  let list: ResourceDef[];
  switch (scope) {
    case 'tradeable':
      list = RESOURCE_LIST.filter(
        (r) => !LEGACY_ITEM_IDS.has(r.id) && !NON_EXCHANGEABLE_ITEMS.has(r.id)
      );
      break;
    case 'producible':
      list = RESOURCE_LIST.filter(
        (r) => !LEGACY_ITEM_IDS.has(r.id) && PRODUCIBLE_IDS.has(r.id)
      );
      break;
    case 'retail':
      list = RESOURCE_LIST.filter((r) => !LEGACY_ITEM_IDS.has(r.id) && r.retailEligible);
      break;
    case 'researchable':
      list = RESOURCE_LIST.filter(
        (r) =>
          !LEGACY_ITEM_IDS.has(r.id) &&
          r.category !== 'research' &&
          itemSupportsQuality(r.id)
      );
      break;
    case 'all_active':
    default:
      list = RESOURCE_LIST.filter((r) => !LEGACY_ITEM_IDS.has(r.id));
      break;
  }

  SCOPE_CACHE.set(scope, list);
  return list;
}

function esc(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderAllItemsIconHtml(): string {
  return `<span class="item-picker-all-ico" aria-hidden="true">⊞</span>`;
}

function renderButtonInnerHtml(
  value: ResourceId | 'all',
  allowAll: boolean,
  allLabel: string
): string {
  if (allowAll && value === 'all') {
    return `${renderAllItemsIconHtml()}<span class="item-picker-label">${esc(allLabel)}</span><span class="item-picker-caret" aria-hidden="true">▾</span>`;
  }
  const meta = RESOURCES[value];
  const label = meta?.name ?? value;
  const ico = meta
    ? `<span class="item-picker-ico">${resourceIconSvg(meta.id, 18)}</span>`
    : renderAllItemsIconHtml();
  return `${ico}<span class="item-picker-label">${esc(label)}</span><span class="item-picker-caret" aria-hidden="true">▾</span>`;
}

export function renderSearchableItemPicker(opts: SearchableItemPickerOptions): string {
  const allowAll = Boolean(opts.allowAll);
  const allLabel = opts.allLabel ?? 'All Items';
  const extraAttrs = opts.dataAttrs
    ? Object.entries(opts.dataAttrs)
        .map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`)
        .join('')
    : '';
  const cls = opts.className ? `item-picker-btn ${esc(opts.className)}` : 'item-picker-btn';
  return `<button type="button" class="${cls}" data-action="item-picker-toggle" data-picker-id="${esc(opts.pickerId)}" data-picker-scope="${opts.scope}" data-picker-value="${esc(opts.value)}" data-picker-allow-all="${allowAll ? '1' : '0'}" data-picker-all-label="${esc(allLabel)}"${opts.field ? ` data-picker-field="${esc(opts.field)}"` : ''}${opts.ariaLabel ? ` aria-label="${esc(opts.ariaLabel)}"` : ''}${extraAttrs} aria-haspopup="listbox" aria-expanded="false">${renderButtonInnerHtml(opts.value, allowAll, allLabel)}</button>`;
}

export function updateItemPickerButtonDom(
  btn: HTMLElement | null,
  value: ResourceId | 'all'
): void {
  if (!btn) return;
  if (btn.dataset.pickerValue === value) return;
  const allowAll = btn.dataset.pickerAllowAll === '1';
  const allLabel = btn.dataset.pickerAllLabel ?? 'All Items';
  btn.dataset.pickerValue = value;
  btn.innerHTML = renderButtonInnerHtml(value, allowAll, allLabel);
}

// ---------- Floating Portal Popover ----------

let portalEl: HTMLDivElement | null = null;
let activeBtn: HTMLElement | null = null;
let activeScope: ItemPickerScope = 'tradeable';
let activeValue: ResourceId | 'all' = 'all';
let activeAllowAll = false;
let activeAllLabel = 'All Items';
let activeOnSelect: ((val: ResourceId | 'all') => void) | null = null;
let activeHighlightIdx = 0;
let currentFiltered: Array<{ id: ResourceId | 'all'; name: string; category: string }> = [];
let globalListenersAttached = false;

function ensurePortal(): HTMLDivElement | null {
  if (typeof document === 'undefined') return null;
  if (portalEl && portalEl.isConnected) return portalEl;
  portalEl = document.createElement('div');
  portalEl.id = 'item-picker-portal';
  portalEl.className = 'item-picker-popover';
  portalEl.setAttribute('role', 'dialog');
  portalEl.hidden = true;
  portalEl.innerHTML = `
    <div class="item-picker-search-wrap">
      <input type="text" class="item-picker-search" placeholder="Search item name or category..." autocomplete="off" spellcheck="false" />
    </div>
    <div class="item-picker-list" role="listbox"></div>
  `;
  document.body.appendChild(portalEl);

  const searchInput = portalEl.querySelector('.item-picker-search') as HTMLInputElement;
  const listEl = portalEl.querySelector('.item-picker-list') as HTMLDivElement;

  searchInput.addEventListener('input', () => {
    activeHighlightIdx = 0;
    renderList(searchInput.value);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeItemPicker();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentFiltered.length > 0) {
        activeHighlightIdx = (activeHighlightIdx + 1) % currentFiltered.length;
        syncHighlight(listEl);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentFiltered.length > 0) {
        activeHighlightIdx = (activeHighlightIdx - 1 + currentFiltered.length) % currentFiltered.length;
        syncHighlight(listEl);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const picked = currentFiltered[activeHighlightIdx];
      if (picked) commitSelection(picked.id);
    }
  });

  listEl.addEventListener('click', (e) => {
    const opt = (e.target as HTMLElement | null)?.closest('[data-picker-opt]') as HTMLElement | null;
    if (!opt) return;
    const val = opt.dataset.pickerOpt as ResourceId | 'all' | undefined;
    if (!val) return;
    commitSelection(val);
  });

  attachGlobalListeners();
  return portalEl;
}

function attachGlobalListeners(): void {
  if (globalListenersAttached || typeof document === 'undefined') return;
  globalListenersAttached = true;

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!portalEl || portalEl.hidden) return;
      const t = e.target as Node | null;
      if (t && (portalEl.contains(t) || activeBtn?.contains(t))) return;
      closeItemPicker();
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && portalEl && !portalEl.hidden) {
      closeItemPicker();
    }
  });

  window.addEventListener('resize', () => {
    if (portalEl && !portalEl.hidden) positionPortal();
  });

  window.addEventListener(
    'scroll',
    (e) => {
      if (!portalEl || portalEl.hidden) return;
      if (e.target instanceof Node && portalEl.contains(e.target)) return;
      positionPortal();
    },
    true
  );
}

function syncHighlight(listEl: HTMLElement): void {
  const opts = listEl.querySelectorAll<HTMLElement>('[data-picker-opt]');
  opts.forEach((el, idx) => {
    const isHi = idx === activeHighlightIdx;
    el.classList.toggle('highlighted', isHi);
    if (isHi) el.scrollIntoView({ block: 'nearest' });
  });
}

function renderList(query: string): void {
  if (!portalEl) return;
  const listEl = portalEl.querySelector('.item-picker-list') as HTMLElement;
  const q = query.trim().toLowerCase();
  const baseItems = getItemPickerItems(activeScope);

  const items: Array<{ id: ResourceId | 'all'; name: string; category: string }> = [];
  if (activeAllowAll && (!q || activeAllLabel.toLowerCase().includes(q) || 'all'.includes(q))) {
    items.push({ id: 'all', name: activeAllLabel, category: 'filter' });
  }
  for (const r of baseItems) {
    if (q) {
      const hay = `${r.name} ${r.id} ${r.category}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    items.push({ id: r.id, name: r.name, category: r.category });
  }
  currentFiltered = items;

  if (items.length === 0) {
    listEl.innerHTML = `<div class="item-picker-empty">No items match "${esc(query)}".</div>`;
    return;
  }

  // Highlight selected item initially when search is empty
  if (!q) {
    const selIdx = items.findIndex((it) => it.id === activeValue);
    if (selIdx >= 0) activeHighlightIdx = selIdx;
  }
  if (activeHighlightIdx >= items.length) activeHighlightIdx = 0;

  listEl.innerHTML = items
    .map((it, idx) => {
      const isSelected = it.id === activeValue;
      const isHighlighted = idx === activeHighlightIdx;
      const iconHtml =
        it.id === 'all'
          ? renderAllItemsIconHtml()
          : `<span class="item-picker-opt-ico">${resourceIconSvg(it.id, 20)}</span>`;
      return `<button type="button" role="option" aria-selected="${isSelected ? 'true' : 'false'}" class="item-picker-opt${isSelected ? ' selected' : ''}${isHighlighted ? ' highlighted' : ''}" data-picker-opt="${esc(it.id)}">${iconHtml}<span class="item-picker-opt-name">${esc(it.name)}</span><span class="item-picker-opt-cat">${esc(it.category)}</span></button>`;
    })
    .join('');

  if (!q) {
    const selEl = listEl.querySelector('.item-picker-opt.selected') as HTMLElement | null;
    if (selEl) selEl.scrollIntoView({ block: 'nearest' });
  }
}

function positionPortal(): void {
  if (!portalEl || !activeBtn || !activeBtn.isConnected) {
    closeItemPicker();
    return;
  }
  const rect = activeBtn.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(rect.width, 250), Math.min(340, vw - 16));
  const estHeight = 320;
  const spaceBelow = vh - rect.bottom - 8;
  const spaceAbove = rect.top - 8;

  portalEl.style.width = `${Math.round(width)}px`;
  let left = rect.left;
  if (left + width > vw - 8) left = vw - width - 8;
  if (left < 8) left = 8;
  portalEl.style.left = `${Math.round(left)}px`;

  if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
    portalEl.style.top = `${Math.round(rect.bottom + 4)}px`;
    portalEl.style.bottom = 'auto';
    const listEl = portalEl.querySelector('.item-picker-list') as HTMLElement | null;
    if (listEl) listEl.style.maxHeight = `${Math.max(120, Math.min(260, spaceBelow - 54))}px`;
  } else {
    portalEl.style.top = 'auto';
    portalEl.style.bottom = `${Math.round(vh - rect.top + 4)}px`;
    const listEl = portalEl.querySelector('.item-picker-list') as HTMLElement | null;
    if (listEl) listEl.style.maxHeight = `${Math.max(120, Math.min(260, Math.min(estHeight, spaceAbove) - 54))}px`;
  }
}

function commitSelection(val: ResourceId | 'all'): void {
  const cb = activeOnSelect;
  const btn = activeBtn;
  closeItemPicker();
  if (btn && btn.isConnected) updateItemPickerButtonDom(btn, val);
  cb?.(val);
}

export function closeItemPicker(): void {
  if (activeBtn) {
    activeBtn.setAttribute('aria-expanded', 'false');
    activeBtn.classList.remove('open');
  }
  activeBtn = null;
  activeOnSelect = null;
  if (portalEl) {
    portalEl.hidden = true;
  }
}

export function openItemPickerForButton(
  btn: HTMLElement,
  onSelect: (val: ResourceId | 'all') => void
): void {
  const portal = ensurePortal();
  if (!portal) return;

  if (!portal.hidden && activeBtn === btn) {
    closeItemPicker();
    return;
  }

  if (activeBtn) {
    activeBtn.setAttribute('aria-expanded', 'false');
    activeBtn.classList.remove('open');
  }

  activeBtn = btn;
  activeScope = (btn.dataset.pickerScope as ItemPickerScope) || 'tradeable';
  activeValue = (btn.dataset.pickerValue as ResourceId | 'all') || 'all';
  activeAllowAll = btn.dataset.pickerAllowAll === '1';
  activeAllLabel = btn.dataset.pickerAllLabel ?? 'All Items';
  activeOnSelect = onSelect;
  activeHighlightIdx = 0;

  btn.setAttribute('aria-expanded', 'true');
  btn.classList.add('open');

  const searchInput = portal.querySelector('.item-picker-search') as HTMLInputElement;
  searchInput.value = '';
  portal.hidden = false;
  renderList('');
  positionPortal();
  searchInput.focus();
}
