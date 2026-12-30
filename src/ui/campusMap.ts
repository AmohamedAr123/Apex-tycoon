import { TIER_ARTWORK_URL, TIER_SPRITE_TYPES, getBuildingArtworkUrl } from '../config';
import { BUILDINGS, RESOURCES, createDefaultGameSettings } from '../data/catalog';
import { getBuildingVisualTier, getMilestoneStatues } from '../sim/engine';
import type { BuildingDef, BuildingType, GameState, PlotState } from '../types';

const ISO_Y = 0.57735; // tan(30 deg) — matches generated isometric diamond bases
const COLS = 4;
const ROWS = 3;
const PLOT_GAP = 0.22;
const STEP = 1 + PLOT_GAP;
const ROAD_PAD = 0.4;
const LAWN_PAD = 0.34;

const CONSTRUCTION_ASSETS = [
  'build_step_1',
  'build_step_2',
  'build_step_3',
  'upgrade_scaff_back',
  'upgrade_scaff_front',
  'vfx_tier_up_glow',
] as const;

const CORE_PRELOAD_BUILDINGS: BuildingType[] = [
  'reservoir',
  'farm',
  'mill',
  'grocery',
  'rd_lab',
];

const spriteCache: Record<string, HTMLImageElement> = {};
let assetsInitialized = false;

function getBuildingSprite(type: BuildingType): HTMLImageElement {
  const cached = spriteCache[type];
  if (cached) return cached;
  const img = new Image();
  img.src = getBuildingArtworkUrl(type, 1);
  spriteCache[type] = img;
  return img;
}

function getTierSprite(type: BuildingType, tier: number): HTMLImageElement | null {
  if (!TIER_SPRITE_TYPES.has(type)) return null;
  const clamped = Math.max(1, Math.min(6, tier));
  const key = `tier:${type}_t${clamped}`;
  const cached = spriteCache[key];
  if (cached) return cached;
  const img = new Image();
  img.src = getBuildingArtworkUrl(type, clamped);
  spriteCache[key] = img;
  return img;
}

function getConstructionAsset(name: (typeof CONSTRUCTION_ASSETS)[number]): HTMLImageElement {
  const key = `ref:${name}`;
  const cached = spriteCache[key];
  if (cached) return cached;
  const img = new Image();
  img.src = `${TIER_ARTWORK_URL}/${name}.png`;
  spriteCache[key] = img;
  return img;
}

export function preloadCampusAssets(): void {
  if (assetsInitialized) return;
  assetsInitialized = true;
  for (const type of CORE_PRELOAD_BUILDINGS) {
    getBuildingSprite(type);
  }
  for (const asset of CONSTRUCTION_ASSETS) {
    getConstructionAsset(asset);
  }
  const tree = new Image();
  tree.src = getBuildingArtworkUrl('tree_cluster', 4);
  spriteCache.tree_cluster = tree;
}

interface IsoTransform {
  u: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
}

interface PuffParticle {
  plotIndex: number;
  xOff: number;
  yOff: number;
  age: number;
  maxAge: number;
  radius: number;
  driftX: number;
  speedY: number;
  color: string;
  kind?: 'puff' | 'star' | 'spark';
}

interface DeliveryVan {
  t: number;
  speed: number;
  color: string;
  lane: number; // 0 = outer perimeter loop, 1 = inner cross-avenue
}

const TREE_POSITIONS: Array<{ gx: number; gy: number; scale: number }> = [
  { gx: -0.62, gy: -0.55, scale: 0.54 },
  { gx: 0.55, gy: -0.62, scale: 0.48 },
  { gx: 1.9, gy: -0.62, scale: 0.52 },
  { gx: 3.25, gy: -0.62, scale: 0.5 },
  { gx: 4.45, gy: -0.58, scale: 0.55 },
  { gx: -0.64, gy: 0.65, scale: 0.5 },
  { gx: -0.64, gy: 2.0, scale: 0.54 },
  { gx: -0.62, gy: 3.35, scale: 0.52 },
  { gx: 5.28, gy: 0.55, scale: 0.52 },
  { gx: 5.28, gy: 1.9, scale: 0.5 },
  { gx: 5.24, gy: 3.25, scale: 0.54 },
  { gx: 0.55, gy: 4.08, scale: 0.48 },
  { gx: 4.2, gy: 4.08, scale: 0.51 },
];

export interface CampusMapController {
  mount(canvas: HTMLCanvasElement): void;
  unmount(): void;
  updateState(state: GameState): void;
  zoomBy(delta: number): void;
  resetView(): void;
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

export function createCampusMapController(
  onSelectPlot: (plotIndex: number) => void,
  onReorderPlot?: (fromIndex: number, toIndex: number) => void
): CampusMapController {
  preloadCampusAssets();

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let currentState: GameState | null = null;
  let hoveredPlot: number | null = null;
  let rafId = 0;
  let lastTs = 0;
  let animTime = 0;
  let cssWidth = 600;
  let cssHeight = 420;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginPanX = 0;
  let dragOriginPanY = 0;
  let dragPlotSource: number | null = null;
  let lastTiers: number[] = [];
  let tierFlashTimers: number[] = [];
  let prevConstructing: boolean[] = [];
  const TIER_FLASH_DURATION = 1.9;

  let transform: IsoTransform = { u: 60, originX: 300, originY: 120, width: 600, height: 420 };
  let resizeObserver: ResizeObserver | null = null;
  let groundCache: HTMLCanvasElement | null = null;
  let groundDirty = true;
  let renderDpr = 1;

  const puffs: PuffParticle[] = [];
  const vans: DeliveryVan[] = [
    { t: 0.08, speed: 0.032, color: '#38bdf8', lane: 0 },
    { t: 0.42, speed: 0.028, color: '#f8fafc', lane: 0 },
    { t: 0.74, speed: 0.035, color: '#34d399', lane: 0 },
    { t: 0.22, speed: 0.045, color: '#fbbf24', lane: 1 },
  ];

  const totalGridW = COLS * 1 + (COLS - 1) * PLOT_GAP;
  const totalGridH = ROWS * 1 + (ROWS - 1) * PLOT_GAP;

  function toScreen(gx: number, gy: number, tr: IsoTransform = transform): { x: number; y: number } {
    return {
      x: tr.originX + (gx - gy) * tr.u,
      y: tr.originY + (gx + gy) * tr.u * ISO_Y,
    };
  }

  function toGrid(px: number, py: number, tr: IsoTransform = transform): { gx: number; gy: number } {
    const dx = (px - tr.originX) / tr.u;
    const dy = (py - tr.originY) / (tr.u * ISO_Y);
    return {
      gx: (dx + dy) * 0.5,
      gy: (dy - dx) * 0.5,
    };
  }

  function clampPan(): void {
    const maxPanX = Math.max(0, (zoom - 0.9) * cssWidth * 0.45);
    const maxPanY = Math.max(0, (zoom - 0.9) * cssHeight * 0.45);
    panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
    panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
  }

  function computeTransform(width: number, height: number): IsoTransform {
    const minGx = -ROAD_PAD - LAWN_PAD;
    const maxGx = totalGridW + ROAD_PAD + LAWN_PAD;
    const minGy = -ROAD_PAD - LAWN_PAD;
    const maxGy = totalGridH + ROAD_PAD + LAWN_PAD;

    const spanX = (maxGx - minGy) - (minGx - maxGy);
    const spanY = ((maxGx + maxGy) - (minGx + minGy)) * ISO_Y + 0.92;

    const padX = Math.max(10, width * 0.02);
    const padY = Math.max(12, height * 0.03);
    const uX = (width - padX * 2) / spanX;
    const uY = (height - padY * 2) / spanY;
    const baseU = Math.max(24, Math.min(uX, uY));
    const u = baseU * zoom;

    const centerGx = totalGridW * 0.5;
    const centerGy = totalGridH * 0.5;
    const originX = width * 0.5 + panX - (centerGx - centerGy) * u;
    const originY = height * 0.525 + panY - (centerGx + centerGy) * u * ISO_Y;

    return { u, originX, originY, width, height };
  }

  function drawIsoDiamond(
    c: CanvasRenderingContext2D,
    gx: number,
    gy: number,
    w: number,
    h: number
  ): void {
    const p0 = toScreen(gx, gy);
    const p1 = toScreen(gx + w, gy);
    const p2 = toScreen(gx + w, gy + h);
    const p3 = toScreen(gx, gy + h);
    c.beginPath();
    c.moveTo(p0.x, p0.y);
    c.lineTo(p1.x, p1.y);
    c.lineTo(p2.x, p2.y);
    c.lineTo(p3.x, p3.y);
    c.closePath();
  }

  function hitTestPlot(px: number, py: number): number | null {
    if (!currentState) return null;
    const { gx, gy } = toGrid(px, py);
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const x0 = col * STEP;
        const y0 = row * STEP;
        if (gx >= x0 - 0.04 && gx <= x0 + 1.04 && gy >= y0 - 0.04 && gy <= y0 + 1.04) {
          return row * COLS + col;
        }
      }
    }
    for (let sum = COLS + ROWS - 2; sum >= 0; sum--) {
      for (let row = ROWS - 1; row >= 0; row--) {
        const col = sum - row;
        if (col < 0 || col >= COLS) continue;
        const idx = row * COLS + col;
        const plot = currentState.plots[idx];
        if (!plot?.buildingType) continue;
        const bottom = toScreen(col * STEP + 1, row * STEP + 1);
        const halfW = transform.u * 0.85;
        const topY = bottom.y - transform.u * 1.65;
        if (px >= bottom.x - halfW && px <= bottom.x + halfW && py >= topY && py <= bottom.y) {
          return idx;
        }
      }
    }
    return null;
  }

  function resizeCanvas(): void {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    cssWidth = Math.max(240, rect.width);
    cssHeight = Math.max(220, rect.height);
    // Cap DPR at 1.75x so Retina/mobile displays stay crisp without 9x fill-rate lag
    renderDpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 1.75));
    const targetW = Math.round(cssWidth * renderDpr);
    const targetH = Math.round(cssHeight * renderDpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    clampPan();
    transform = computeTransform(cssWidth, cssHeight);
    groundDirty = true;
  }

  function ensureGroundCache(): HTMLCanvasElement | null {
    if (!canvas) return null;
    if (!groundCache) {
      groundCache = document.createElement('canvas');
    }
    if (groundCache.width !== canvas.width || groundCache.height !== canvas.height) {
      groundCache.width = canvas.width;
      groundCache.height = canvas.height;
      groundDirty = true;
    }
    if (groundDirty) {
      const gctx = groundCache.getContext('2d');
      if (gctx) {
        gctx.setTransform(
          groundCache.width / Math.max(1, cssWidth),
          0,
          0,
          groundCache.height / Math.max(1, cssHeight),
          0,
          0
        );
        gctx.clearRect(0, 0, cssWidth, cssHeight);
        drawCampusGround(gctx);
      }
      groundDirty = false;
    }
    return groundCache;
  }

  function drawCampusGround(c: CanvasRenderingContext2D): void {
    const { width, height, u } = transform;

    const bgGrad = c.createRadialGradient(
      width * 0.5,
      height * 0.45,
      u * 0.8,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    bgGrad.addColorStop(0, '#14243e');
    bgGrad.addColorStop(0.55, '#0c1629');
    bgGrad.addColorStop(1, '#070d1a');
    c.fillStyle = bgGrad;
    c.fillRect(0, 0, width, height);

    const minX = -ROAD_PAD - LAWN_PAD;
    const minY = -ROAD_PAD - LAWN_PAD;
    const slabW = totalGridW + (ROAD_PAD + LAWN_PAD) * 2;
    const slabH = totalGridH + (ROAD_PAD + LAWN_PAD) * 2;
    const slabDepth = Math.max(10, u * 0.22);

    // Crisp layered ambient drop shadow (avoids ctx.filter blur softness)
    c.save();
    for (let i = 3; i >= 1; i--) {
      c.save();
      c.translate(0, slabDepth * (0.95 + i * 0.22));
      drawIsoDiamond(c, minX - i * 0.04, minY - i * 0.04, slabW + i * 0.08, slabH + i * 0.08);
      c.fillStyle = `rgba(0, 0, 0, ${(0.14 / i + 0.08).toFixed(3)})`;
      c.fill();
      c.restore();
    }
    c.restore();

    const pLeft = toScreen(minX, minY + slabH);
    const pBottom = toScreen(minX + slabW, minY + slabH);
    const pRight = toScreen(minX + slabW, minY);

    c.beginPath();
    c.moveTo(pLeft.x, pLeft.y);
    c.lineTo(pBottom.x, pBottom.y);
    c.lineTo(pBottom.x, pBottom.y + slabDepth);
    c.lineTo(pLeft.x, pLeft.y + slabDepth);
    c.closePath();
    c.fillStyle = '#1e2c42';
    c.fill();

    c.beginPath();
    c.moveTo(pBottom.x, pBottom.y);
    c.lineTo(pRight.x, pRight.y);
    c.lineTo(pRight.x, pRight.y + slabDepth);
    c.lineTo(pBottom.x, pBottom.y + slabDepth);
    c.closePath();
    c.fillStyle = '#121c2e';
    c.fill();

    drawIsoDiamond(c, minX, minY, slabW, slabH);
    const lawnTop = toScreen(minX, minY);
    const lawnBot = toScreen(minX + slabW, minY + slabH);
    const lawnGrad = c.createLinearGradient(lawnTop.x, lawnTop.y, lawnBot.x, lawnBot.y);
    lawnGrad.addColorStop(0, '#2a4d3f');
    lawnGrad.addColorStop(0.5, '#213f35');
    lawnGrad.addColorStop(1, '#1a332c');
    c.fillStyle = lawnGrad;
    c.fill();

    c.save();
    c.clip();
    c.strokeStyle = 'rgba(255, 255, 255, 0.032)';
    c.lineWidth = Math.max(4, u * 0.14);
    for (let i = -2; i <= 10; i++) {
      const a = toScreen(minX + i * 0.65, minY);
      const b = toScreen(minX + i * 0.65, minY + slabH);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    c.restore();

    drawIsoDiamond(c, minX, minY, slabW, slabH);
    c.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    c.lineWidth = 1.5;
    c.stroke();

    const roadMinX = -ROAD_PAD;
    const roadMinY = -ROAD_PAD;
    const roadW = totalGridW + ROAD_PAD * 2;
    const roadH = totalGridH + ROAD_PAD * 2;

    drawIsoDiamond(c, roadMinX - 0.07, roadMinY - 0.07, roadW + 0.14, roadH + 0.14);
    c.fillStyle = '#526278';
    c.fill();

    drawIsoDiamond(c, roadMinX, roadMinY, roadW, roadH);
    c.fillStyle = '#253144';
    c.fill();
    c.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    c.lineWidth = 1;
    c.stroke();

    const entX = totalGridW * 0.5 - 0.28;
    drawIsoDiamond(c, entX - 0.06, totalGridH + ROAD_PAD, 0.68, LAWN_PAD + 0.02);
    c.fillStyle = '#526278';
    c.fill();
    drawIsoDiamond(c, entX, totalGridH + ROAD_PAD - 0.02, 0.56, LAWN_PAD + 0.04);
    c.fillStyle = '#253144';
    c.fill();

    c.save();
    c.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    c.lineWidth = Math.max(1, u * 0.018);
    c.setLineDash([Math.max(4, u * 0.09), Math.max(4, u * 0.09)]);

    const drawRoadLine = (gx1: number, gy1: number, gx2: number, gy2: number) => {
      const a = toScreen(gx1, gy1);
      const b = toScreen(gx2, gy2);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    };

    const perimOff = ROAD_PAD * 0.5;
    drawRoadLine(-perimOff, -perimOff, totalGridW + perimOff, -perimOff);
    drawRoadLine(-perimOff, totalGridH + perimOff, totalGridW + perimOff, totalGridH + perimOff);
    drawRoadLine(-perimOff, -perimOff, -perimOff, totalGridH + perimOff);
    drawRoadLine(totalGridW + perimOff, -perimOff, totalGridW + perimOff, totalGridH + perimOff);

    for (let col = 1; col < COLS; col++) {
      const cx = col * STEP - PLOT_GAP * 0.5;
      drawRoadLine(cx, -perimOff, cx, totalGridH + perimOff);
    }
    for (let row = 1; row < ROWS; row++) {
      const ry = row * STEP - PLOT_GAP * 0.5;
      drawRoadLine(-perimOff, ry, totalGridW + perimOff, ry);
    }
    c.restore();

    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const px = col * STEP;
        const py = row * STEP;
        drawIsoDiamond(c, px - 0.05, py - 0.05, 1.1, 1.1);
        c.fillStyle = '#43536b';
        c.fill();
      }
    }
  }

  function getVanPos(van: DeliveryVan): { gx: number; gy: number; dirX: number; dirY: number } {
    const p = ROAD_PAD * 0.5;
    if (van.lane === 0) {
      const w = totalGridW + p * 2;
      const h = totalGridH + p * 2;
      const perim = 2 * (w + h);
      let d = (van.t % 1) * perim;
      if (d < w) return { gx: -p + d, gy: -p, dirX: 1, dirY: 0 };
      d -= w;
      if (d < h) return { gx: totalGridW + p, gy: -p + d, dirX: 0, dirY: 1 };
      d -= h;
      if (d < w) return { gx: totalGridW + p - d, gy: totalGridH + p, dirX: -1, dirY: 0 };
      d -= w;
      return { gx: -p, gy: totalGridH + p - d, dirX: 0, dirY: -1 };
    } else {
      const ry = STEP - PLOT_GAP * 0.5;
      const ping = van.t % 2;
      if (ping <= 1) {
        return { gx: -p + ping * (totalGridW + p * 2), gy: ry, dirX: 1, dirY: 0 };
      } else {
        return { gx: totalGridW + p - (ping - 1) * (totalGridW + p * 2), gy: ry, dirX: -1, dirY: 0 };
      }
    }
  }

  function drawDeliveryVans(c: CanvasRenderingContext2D, s: GameState): void {
    const density = s.settings?.map?.trafficDensity ?? 'low';
    if (density === 'off') return;
    const count = density === 'high' ? vans.length : Math.min(2, vans.length);
    const { u } = transform;
    const len = Math.max(6, u * 0.14);
    const wid = Math.max(3.5, u * 0.075);

    for (let i = 0; i < count; i++) {
      const van = vans[i];
      const pos = getVanPos(van);
      const sp = toScreen(pos.gx, pos.gy);
      const spAhead = toScreen(pos.gx + pos.dirX * 0.1, pos.gy + pos.dirY * 0.1);
      const angle = Math.atan2(spAhead.y - sp.y, spAhead.x - sp.x);

      c.save();
      c.translate(sp.x, sp.y);
      c.rotate(angle);

      c.fillStyle = 'rgba(0,0,0,0.4)';
      c.fillRect(-len * 0.5, -wid * 0.4 + 2, len, wid);

      c.fillStyle = van.color;
      c.fillRect(-len * 0.5, -wid * 0.5, len, wid);

      c.fillStyle = '#0f172a';
      c.fillRect(len * 0.12, -wid * 0.42, len * 0.25, wid * 0.84);

      c.fillStyle = '#fef08a';
      c.fillRect(len * 0.46, -wid * 0.36, 1.5, 1.5);
      c.fillRect(len * 0.46, wid * 0.2, 1.5, 1.5);

      c.restore();
    }
  }

  function drawEmptyPlot(
    c: CanvasRenderingContext2D,
    plot: PlotState,
    col: number,
    row: number,
    isSelected: boolean,
    isHovered: boolean,
    isLocked: boolean
  ): void {
    const px = col * STEP;
    const py = row * STEP;
    const { u } = transform;

    drawIsoDiamond(c, px, py, 1, 1);
    const baseGrad = c.createLinearGradient(
      toScreen(px, py).x,
      toScreen(px, py).y,
      toScreen(px + 1, py + 1).x,
      toScreen(px + 1, py + 1).y
    );
    if (isSelected) {
      baseGrad.addColorStop(0, '#17384f');
      baseGrad.addColorStop(1, '#10273b');
    } else if (isHovered) {
      baseGrad.addColorStop(0, '#1d374c');
      baseGrad.addColorStop(1, '#14283b');
    } else {
      baseGrad.addColorStop(0, '#182b3a');
      baseGrad.addColorStop(1, '#132230');
    }
    c.fillStyle = baseGrad;
    c.fill();

    c.save();
    c.strokeStyle = isSelected
      ? 'rgba(56, 189, 248, 0.28)'
      : isHovered
      ? 'rgba(56, 189, 248, 0.2)'
      : 'rgba(148, 163, 184, 0.11)';
    c.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      const f = k / 4;
      const a1 = toScreen(px + f, py);
      const a2 = toScreen(px + f, py + 1);
      c.beginPath();
      c.moveTo(a1.x, a1.y);
      c.lineTo(a2.x, a2.y);
      c.stroke();

      const b1 = toScreen(px, py + f);
      const b2 = toScreen(px + 1, py + f);
      c.beginPath();
      c.moveTo(b1.x, b1.y);
      c.lineTo(b2.x, b2.y);
      c.stroke();
    }
    c.restore();

    drawIsoDiamond(c, px, py, 1, 1);
    if (isSelected) {
      const pulse = 0.72 + 0.28 * Math.sin(animTime * 4.5);
      c.strokeStyle = `rgba(34, 211, 238, ${pulse.toFixed(2)})`;
      c.lineWidth = 2.4;
      c.stroke();
    } else if (isHovered) {
      c.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      c.lineWidth = 1.8;
      c.stroke();
    } else {
      c.strokeStyle = 'rgba(100, 116, 139, 0.45)';
      c.lineWidth = 1.2;
      c.stroke();
    }

    const center = toScreen(px + 0.5, py + 0.5);
    const badgeR = Math.max(9, u * 0.17);

    c.save();
    c.beginPath();
    c.arc(center.x, center.y - 2, badgeR, 0, Math.PI * 2);
    c.fillStyle = isSelected
      ? 'rgba(6, 182, 212, 0.28)'
      : isHovered
      ? 'rgba(6, 182, 212, 0.2)'
      : 'rgba(15, 23, 42, 0.65)';
    c.fill();
    c.strokeStyle = isSelected || isHovered ? '#22d3ee' : 'rgba(148, 163, 184, 0.45)';
    c.lineWidth = 1.4;
    c.stroke();

    const arm = badgeR * 0.45;
    if (isLocked) {
      c.strokeStyle = '#94a3b8';
      c.lineWidth = 1.6;
      c.strokeRect(center.x - 5, center.y - 2, 10, 8);
      c.beginPath();
      c.arc(center.x, center.y - 2, 3.5, Math.PI, 0);
      c.stroke();
    } else {
      c.strokeStyle = isSelected || isHovered ? '#67e8f9' : '#94a3b8';
      c.lineWidth = 2;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(center.x - arm, center.y - 2);
      c.lineTo(center.x + arm, center.y - 2);
      c.moveTo(center.x, center.y - 2 - arm);
      c.lineTo(center.x, center.y - 2 + arm);
      c.stroke();
    }

    const fontSize = Math.max(9, Math.min(12, Math.round(u * 0.15)));
    c.font = `700 ${fontSize}px "Roboto Condensed", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillStyle = isLocked ? '#64748b' : isSelected || isHovered ? '#e2e8f0' : '#94a3b8';
    c.fillText(
      isLocked ? `LOCKED #${plot.index + 1}` : isSelected || isHovered ? `BUILD #${plot.index + 1}` : `#${plot.index + 1}`,
      Math.round(center.x),
      Math.round(center.y + badgeR + 1)
    );
    c.restore();
  }

  function drawArchitecturalPlaceholder(
    c: CanvasRenderingContext2D,
    def: BuildingDef,
    px: number,
    py: number,
    liftY: number,
    isActive: boolean
  ): void {
    const { u } = transform;
    const pad = 0.12;
    const x0 = px + pad;
    const y0 = py + pad;
    const bw = 1 - pad * 2;
    const bh = 1 - pad * 2;

    // Ground concrete pad
    drawIsoDiamond(c, px + 0.03, py + 0.03, 0.94, 0.94);
    c.fillStyle = '#1e293b';
    c.fill();
    c.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    c.lineWidth = 1;
    c.stroke();

    // Extrusion height varies by category for architectural variety
    const heightScale =
      def.category === 'Research'
        ? 0.68
        : def.category === 'Sales'
        ? 0.5
        : def.category === 'Recreation'
        ? 0.24
        : def.category === 'Other'
        ? 0.74
        : 0.58;
    const wallH = u * heightScale;

    const pN = toScreen(x0, y0);
    const pE = toScreen(x0 + bw, y0);
    const pS = toScreen(x0 + bw, y0 + bh);
    const pW = toScreen(x0, y0 + bh);

    c.save();
    c.translate(0, liftY);

    // Left (south-west) wall
    c.beginPath();
    c.moveTo(pW.x, pW.y);
    c.lineTo(pS.x, pS.y);
    c.lineTo(pS.x, pS.y - wallH);
    c.lineTo(pW.x, pW.y - wallH);
    c.closePath();
    c.fillStyle = shadeHex(def.color, 0.55);
    c.fill();
    c.strokeStyle = 'rgba(15, 23, 42, 0.6)';
    c.lineWidth = 1;
    c.stroke();

    // Right (south-east) wall (darker shaded)
    c.beginPath();
    c.moveTo(pS.x, pS.y);
    c.lineTo(pE.x, pE.y);
    c.lineTo(pE.x, pE.y - wallH);
    c.lineTo(pS.x, pS.y - wallH);
    c.closePath();
    c.fillStyle = shadeHex(def.color, 0.36);
    c.fill();
    c.strokeStyle = 'rgba(15, 23, 42, 0.6)';
    c.stroke();

    // Subtle glowing window band on both walls
    const bandY = wallH * 0.42;
    c.strokeStyle = isActive ? 'rgba(254, 240, 138, 0.7)' : 'rgba(226, 232, 240, 0.28)';
    c.lineWidth = Math.max(1.5, u * 0.04);
    c.beginPath();
    c.moveTo(pW.x + (pS.x - pW.x) * 0.18, pW.y - bandY + (pS.y - pW.y) * 0.18);
    c.lineTo(pW.x + (pS.x - pW.x) * 0.82, pW.y - bandY + (pS.y - pW.y) * 0.82);
    c.moveTo(pS.x + (pE.x - pS.x) * 0.18, pS.y - bandY + (pE.y - pS.y) * 0.18);
    c.lineTo(pS.x + (pE.x - pS.x) * 0.82, pS.y - bandY + (pE.y - pS.y) * 0.82);
    c.stroke();

    // Roof diamond
    c.beginPath();
    c.moveTo(pN.x, pN.y - wallH);
    c.lineTo(pE.x, pE.y - wallH);
    c.lineTo(pS.x, pS.y - wallH);
    c.lineTo(pW.x, pW.y - wallH);
    c.closePath();
    c.fillStyle = shadeHex(def.color, 0.88);
    c.fill();
    c.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    c.lineWidth = 1.2;
    c.stroke();

    // Crisp roof short-name tag
    const roofCenter = {
      x: (pN.x + pS.x) * 0.5,
      y: (pN.y + pS.y) * 0.5 - wallH,
    };
    const fSize = Math.max(8, Math.min(11, Math.round(u * 0.14)));
    c.font = `700 ${fSize}px "Chakra Petch", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const tag = def.shortName;
    const tw = c.measureText(tag).width;
    const tagW = tw + 10;
    const tagH = fSize + 6;
    roundRect(c, roofCenter.x - tagW * 0.5, roofCenter.y - tagH * 0.5, tagW, tagH, 4);
    c.fillStyle = 'rgba(7, 13, 26, 0.82)';
    c.fill();
    c.fillStyle = '#f8fafc';
    c.fillText(tag, Math.round(roofCenter.x), Math.round(roofCenter.y + 0.5));

    c.restore();
  }

  function drawBuildingPlot(
    c: CanvasRenderingContext2D,
    plot: PlotState,
    col: number,
    row: number,
    isSelected: boolean,
    isHovered: boolean,
    s: GameState
  ): void {
    const btype = plot.buildingType;
    if (!btype) return;
    const def = BUILDINGS[btype];
    if (!def) return;

    const px = col * STEP;
    const py = row * STEP;
    const { u } = transform;
    const isActive = Boolean(
      plot.production || plot.retail || (def.category === 'Research' && s.activeResearch)
    );

    if (isSelected || isHovered) {
      c.save();
      drawIsoDiamond(c, px - 0.04, py - 0.04, 1.08, 1.08);
      if (isSelected) {
        const pulse = 0.65 + 0.35 * Math.sin(animTime * 4.5);
        c.fillStyle = `rgba(6, 182, 212, ${(0.22 * pulse).toFixed(3)})`;
        c.fill();
        c.strokeStyle = `rgba(34, 211, 238, ${pulse.toFixed(2)})`;
        c.lineWidth = 2.6;
        c.stroke();
      } else {
        c.fillStyle = 'rgba(56, 189, 248, 0.14)';
        c.fill();
        c.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        c.lineWidth = 1.8;
        c.stroke();
      }
      c.restore();
    }

    drawIsoDiamond(c, px + 0.02, py + 0.02, 1.0, 1.0);
    c.fillStyle = 'rgba(0, 0, 0, 0.32)';
    c.fill();

    const bottomCorner = toScreen(px + 1, py + 1);
    const diamondW = 2 * u;
    const drawW = Math.round(diamondW * (512 / 504) * 1.045);
    const drawH = drawW;
    const liftY = isHovered && !isSelected ? -2.5 : isSelected ? -3.5 : 0;
    const drawX = Math.round(bottomCorner.x - drawW * 0.5);
    const drawY = Math.round(bottomCorner.y - drawH * 0.986 + liftY);

    const st = s.settings ?? createDefaultGameSettings();
    const tier = getBuildingVisualTier(plot.level);
    const tierRoman = ['I', 'II', 'III', 'IV', 'V', 'VI'][tier - 1] ?? 'I';
    const tierColors = ['#94a3b8', '#38bdf8', '#34d399', '#a78bfa', '#22d3ee', '#fbbf24'];
    const tierColor = tierColors[tier - 1] ?? '#94a3b8';

    const useLocalTierSprite = st.gfx.buildingTierTextures && TIER_SPRITE_TYPES.has(btype);
    const tierImg = useLocalTierSprite ? getTierSprite(btype, tier) : null;
    const baseImg = def.hasTexture ? getBuildingSprite(btype) : undefined;
    const resolvedImg =
      tierImg && tierImg.complete && tierImg.naturalWidth > 0
        ? tierImg
        : baseImg && baseImg.complete && baseImg.naturalWidth > 0
        ? baseImg
        : undefined;
    const hasOwnGroundPad = Boolean(
      tierImg && tierImg.complete && tierImg.naturalWidth > 0 && resolvedImg === tierImg
    );

    // Precompute aspect-ratio-fitted sprite rect (trimming uniform 10px transparent margin)
    const imgNatW = resolvedImg?.naturalWidth || 1;
    const imgNatH = resolvedImg?.naturalHeight || 1;
    const spritePad = resolvedImg && imgNatW >= 120 && imgNatH >= 120 ? 10 : 0;
    const srcW = Math.max(1, imgNatW - spritePad * 2);
    const srcH = Math.max(1, imgNatH - spritePad * 2);
    const fittedW = resolvedImg ? Math.round(diamondW * 1.005) : drawW;
    const fittedH = resolvedImg ? Math.round(fittedW * (srcH / srcW)) : drawH;
    const fittedX = resolvedImg ? Math.round(bottomCorner.x - fittedW * 0.5) : drawX;
    const fittedY = resolvedImg ? Math.round(bottomCorner.y - fittedH + liftY) : drawY;

    // F-001: Diegetic Tier Trim drawn UNDER the building sprite so it frames the pad cleanly
    if (st.gfx.buildingTierTextures && tier >= 2 && !plot.construction) {
      c.save();
      drawIsoDiamond(c, px - 0.025, py - 0.025, 1.05, 1.05);
      c.strokeStyle = tierColor;
      c.globalAlpha = tier === 6 ? 0.9 : 0.35 + Math.min(0.45, tier * 0.08);
      c.lineWidth = tier === 6 ? 2.4 : Math.min(2.0, 1 + tier * 0.18);
      c.stroke();
      c.restore();
    }

    // F-003: Abundance outline drawn UNDER the building sprite (rich >=95% / depleted <40%)
    if (st.gfx.abundanceOverlays && typeof plot.abundance === 'number') {
      if (plot.abundance >= 0.95) {
        c.save();
        drawIsoDiamond(c, px - 0.035, py - 0.035, 1.07, 1.07);
        c.strokeStyle = 'rgba(16, 185, 129, 0.85)';
        c.lineWidth = 2.4;
        c.stroke();
        c.restore();
      } else if (plot.abundance < 0.4) {
        c.save();
        drawIsoDiamond(c, px - 0.035, py - 0.035, 1.07, 1.07);
        c.strokeStyle = 'rgba(217, 119, 6, 0.82)';
        c.setLineDash([4, 3]);
        c.lineWidth = 2.0;
        c.stroke();
        c.restore();
      }
    }

    const drawTargetBuilding = (alpha = 1, yOffset = 0) => {
      c.save();
      c.globalAlpha *= alpha;
      if (resolvedImg) {
        // Clip front ground edges strictly to the isometric plot diamond so irregular
        // sand/dirt/gravel aprons never spill over onto roads or adjacent plots,
        // while keeping roofs, silos, towers, and canopies above the pad unclipped.
        const padEps = 0.008;
        const clipW = toScreen(px - padEps, py + 1 + padEps);
        const clipS = toScreen(px + 1 + padEps, py + 1 + padEps);
        const clipE = toScreen(px + 1 + padEps, py - padEps);
        const skyY = Math.min(drawY, fittedY + yOffset) - 32;
        c.beginPath();
        c.moveTo(clipW.x, skyY);
        c.lineTo(clipE.x, skyY);
        c.lineTo(clipE.x, clipE.y + liftY + yOffset);
        c.lineTo(clipS.x, clipS.y + liftY + yOffset);
        c.lineTo(clipW.x, clipW.y + liftY + yOffset);
        c.closePath();
        c.clip();

        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(
          resolvedImg,
          spritePad,
          spritePad,
          srcW,
          srcH,
          fittedX,
          fittedY + yOffset,
          fittedW,
          fittedH
        );
      } else {
        drawArchitecturalPlaceholder(c, def, px, py, liftY + yOffset, isActive);
      }
      c.restore();
    };

    const drawTierGroundPad = () => {
      if (!st.gfx.groundTileEvolution || hasOwnGroundPad) return;
      c.save();
      const padOff = 0.015;
      const padSize = 1 - padOff * 2;
      const pL = toScreen(px + padOff, py + padOff + padSize);
      const pB = toScreen(px + padOff + padSize, py + padOff + padSize);
      const pR = toScreen(px + padOff + padSize, py + padOff);
      const curbH = Math.max(3, u * 0.055);

      // Side curb thickness for crisp hand-inked isometric slab feel
      c.beginPath();
      c.moveTo(pL.x, pL.y + liftY);
      c.lineTo(pB.x, pB.y + liftY);
      c.lineTo(pB.x, pB.y + curbH + liftY);
      c.lineTo(pL.x, pL.y + curbH + liftY);
      c.closePath();
      c.fillStyle = tier >= 6 ? '#c8b895' : tier === 5 ? '#1e293b' : tier >= 3 ? '#7c8691' : tier === 2 ? '#6e655c' : '#6b533b';
      c.fill();
      c.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      c.lineWidth = 0.8;
      c.stroke();

      c.beginPath();
      c.moveTo(pB.x, pB.y + liftY);
      c.lineTo(pR.x, pR.y + liftY);
      c.lineTo(pR.x, pR.y + curbH + liftY);
      c.lineTo(pB.x, pB.y + curbH + liftY);
      c.closePath();
      c.fillStyle = tier >= 6 ? '#a89674' : tier === 5 ? '#111827' : tier >= 3 ? '#5e6873' : tier === 2 ? '#524b44' : '#523e2b';
      c.fill();
      c.stroke();

      // Top evolved ground surface (matching reference sheets T1 -> T6)
      c.save();
      c.translate(0, liftY);
      drawIsoDiamond(c, px + padOff, py + padOff, padSize, padSize);
      if (tier === 1) {
        c.fillStyle = '#9c8364'; // T1 dirt/gravel yard
      } else if (tier === 2) {
        c.fillStyle = '#6c7075'; // T2 weathered asphalt/concrete
      } else if (tier === 3) {
        c.fillStyle = '#c2c5c8'; // T3 clean precast concrete plaza
      } else if (tier === 4) {
        c.fillStyle = '#cbd5d0'; // T4 landscaped courtyard
      } else if (tier === 5) {
        c.fillStyle = '#252c36'; // T5 matte obsidian/titanium tech pad
      } else {
        c.fillStyle = '#e8e5dc'; // T6 ivory marble monument plaza
      }
      c.fill();

      c.clip();
      // Surface texture pattern per tier
      if (tier === 1) {
        // Subtle dirt speckles & gravel patches
        c.fillStyle = 'rgba(92, 68, 42, 0.35)';
        for (let k = 0; k < 10; k++) {
          const sp = toScreen(px + 0.1 + ((k * 0.29) % 0.8), py + 0.1 + ((k * 0.43) % 0.8));
          c.beginPath();
          c.ellipse(sp.x, sp.y, u * 0.04, u * 0.02, 0.3, 0, Math.PI * 2);
          c.fill();
        }
      } else if (tier === 2) {
        // Yellow safety loading stripe
        c.strokeStyle = 'rgba(250, 204, 21, 0.65)';
        c.lineWidth = Math.max(1.2, u * 0.025);
        c.setLineDash([4, 3]);
        const s1 = toScreen(px + 0.14, py + 0.92);
        const s2 = toScreen(px + 0.88, py + 0.92);
        c.beginPath();
        c.moveTo(s1.x, s1.y);
        c.lineTo(s2.x, s2.y);
        c.stroke();
        c.setLineDash([]);
      } else if (tier === 3) {
        // Clean concrete tile grid + parking lines
        c.strokeStyle = 'rgba(71, 85, 105, 0.28)';
        c.lineWidth = 0.8;
        for (let g = 1; g <= 3; g++) {
          const f = g / 4;
          const a = toScreen(px + f, py);
          const b = toScreen(px + f, py + 1);
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
          const d = toScreen(px, py + f);
          const e = toScreen(px + 1, py + f);
          c.beginPath(); c.moveTo(d.x, d.y); c.lineTo(e.x, e.y); c.stroke();
        }
      } else if (tier === 4) {
        // Clipped green hedge trim border
        drawIsoDiamond(c, px + 0.05, py + 0.05, 0.9, 0.9);
        c.strokeStyle = '#3f8a4b';
        c.lineWidth = Math.max(3.5, u * 0.065);
        c.stroke();
        c.strokeStyle = '#65b869';
        c.lineWidth = Math.max(1.5, u * 0.025);
        c.stroke();
      } else if (tier === 5) {
        // Dark hex/tech grid with glowing cyan perimeter strip
        c.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        c.lineWidth = 0.8;
        for (let g = 1; g <= 4; g++) {
          const f = g / 5;
          const a = toScreen(px + f, py);
          const b = toScreen(px + f, py + 1);
          c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
          const d = toScreen(px, py + f);
          const e = toScreen(px + 1, py + f);
          c.beginPath(); c.moveTo(d.x, d.y); c.lineTo(e.x, e.y); c.stroke();
        }
        drawIsoDiamond(c, px + 0.06, py + 0.06, 0.88, 0.88);
        c.strokeStyle = 'rgba(34, 211, 238, 0.72)';
        c.lineWidth = 1.6;
        c.stroke();
      } else {
        // T6 ivory marble with brushed gold trim & cyan energy channels
        c.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        c.lineWidth = Math.max(1.8, u * 0.032);
        const m1 = toScreen(px + 0.5, py + 0.04);
        const m2 = toScreen(px + 0.5, py + 0.96);
        const m3 = toScreen(px + 0.04, py + 0.5);
        const m4 = toScreen(px + 0.96, py + 0.5);
        c.beginPath(); c.moveTo(m1.x, m1.y); c.lineTo(m2.x, m2.y); c.moveTo(m3.x, m3.y); c.lineTo(m4.x, m4.y); c.stroke();
        drawIsoDiamond(c, px + 0.05, py + 0.05, 0.9, 0.9);
        c.strokeStyle = '#d4a644';
        c.lineWidth = 2.2;
        c.stroke();
      }
      c.restore();

      // Crisp hand-inked outer border
      c.save();
      c.translate(0, liftY);
      drawIsoDiamond(c, px + padOff, py + padOff, padSize, padSize);
      c.strokeStyle = 'rgba(15, 23, 42, 0.65)';
      c.lineWidth = 1.2;
      c.stroke();
      c.restore();
      c.restore();
    };

    const drawInkedDrone = (cx: number, cy: number, scale: number, tint = '#e2e8f0') => {
      const r = Math.max(3, u * 0.045 * scale);
      c.save();
      c.translate(cx, cy);
      // Soft ground-offset shadow
      c.fillStyle = 'rgba(0, 0, 0, 0.25)';
      c.beginPath();
      c.ellipse(0, r * 3.1, r * 1.1, r * 0.45, 0, 0, Math.PI * 2);
      c.fill();
      // Arms
      c.strokeStyle = '#0f172a';
      c.lineWidth = 2.2;
      c.beginPath();
      c.moveTo(-r * 1.4, -r * 0.4); c.lineTo(r * 1.4, r * 0.4);
      c.moveTo(-r * 1.4, r * 0.4); c.lineTo(r * 1.4, -r * 0.4);
      c.stroke();
      // Spinning rotors
      c.strokeStyle = 'rgba(148, 226, 255, 0.85)';
      c.lineWidth = 1.2;
      for (const [rx, ry] of [[-r * 1.4, -r * 0.4], [r * 1.4, r * 0.4], [-r * 1.4, r * 0.4], [r * 1.4, -r * 0.4]]) {
        c.beginPath();
        c.ellipse(rx, ry, r * 0.65, r * 0.28, 0, 0, Math.PI * 2);
        c.stroke();
      }
      // Body pod
      c.fillStyle = tint;
      c.strokeStyle = '#0f172a';
      c.lineWidth = 1.1;
      c.beginPath();
      c.ellipse(0, 0, r * 0.72, r * 0.44, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      // Cyan LED eye
      c.fillStyle = '#22d3ee';
      c.beginPath();
      c.arc(r * 0.25, 0, Math.max(1.1, r * 0.2), 0, Math.PI * 2);
      c.fill();
      c.restore();
    };

    const drawHoloCube = (cx: number, cy: number, size: number) => {
      const bob = Math.sin(animTime * 2.6 + plot.index) * 3.5;
      const rot = animTime * 1.25 + plot.index;
      const s2 = size * 0.52;
      const dx = Math.cos(rot) * s2;
      const dy = Math.sin(rot) * s2 * 0.35;
      c.save();
      c.translate(cx, cy + bob);
      // Soft halo
      const halo = c.createRadialGradient(0, 0, 1, 0, 0, size * 1.35);
      halo.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
      halo.addColorStop(1, 'rgba(56, 189, 248, 0)');
      c.fillStyle = halo;
      c.beginPath();
      c.arc(0, 0, size * 1.35, 0, Math.PI * 2);
      c.fill();
      // Glowing isometric rotating diamond cube
      c.fillStyle = 'rgba(103, 232, 249, 0.32)';
      c.strokeStyle = '#cffafe';
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(0, -size * 0.72);
      c.lineTo(dx + size * 0.35, -dy);
      c.lineTo(0, size * 0.72);
      c.lineTo(-dx - size * 0.35, dy);
      c.closePath();
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(0, -size * 0.72);
      c.lineTo(0, size * 0.72);
      c.stroke();
      c.restore();
    };

    const drawTierAccentProps = () => {
      if (!st.gfx.buildingTierTextures) return;
      c.save();
      if (!hasOwnGroundPad) {
        if (tier === 1) {
          // Small wooden crate stack at left corner
          const cp = toScreen(px + 0.14, py + 0.84);
          const cw = Math.max(6, u * 0.11);
          c.fillStyle = '#9c6e3b';
          c.strokeStyle = '#1f2937';
          c.lineWidth = 1;
          c.fillRect(cp.x - cw * 0.5, cp.y - cw * 0.7 + liftY, cw, cw * 0.7);
          c.strokeRect(cp.x - cw * 0.5, cp.y - cw * 0.7 + liftY, cw, cw * 0.7);
          // Warm corner flickering lamp dot
          const fl = 0.6 + 0.35 * Math.sin(animTime * 9 + plot.index);
          c.fillStyle = `rgba(253, 224, 71, ${fl.toFixed(2)})`;
          c.beginPath();
          c.arc(cp.x + cw * 0.55, cp.y - cw * 1.1 + liftY, 2.2, 0, Math.PI * 2);
          c.fill();
        } else if (tier === 2) {
          // Industrial safety pallets + oil drums accent
          const dp = toScreen(px + 0.16, py + 0.82);
          const r = Math.max(2.5, u * 0.042);
          c.fillStyle = '#d97706';
          c.strokeStyle = '#0f172a';
          c.lineWidth = 0.9;
          c.beginPath(); c.ellipse(dp.x, dp.y - r + liftY, r, r * 0.6, 0, 0, Math.PI * 2); c.fill(); c.stroke();
          c.fillStyle = '#475569';
          c.beginPath(); c.ellipse(dp.x + r * 1.7, dp.y - r * 0.7 + liftY, r, r * 0.6, 0, 0, Math.PI * 2); c.fill(); c.stroke();
        } else if (tier === 3) {
          // Clean commercial loading van parked neatly on front edge
          const vp = toScreen(px + 0.72, py + 0.88);
          const vw = Math.max(10, u * 0.18);
          const vh = Math.max(5.5, u * 0.095);
          c.fillStyle = '#f1f5f9';
          c.strokeStyle = '#0f172a';
          c.lineWidth = 1;
          roundRect(c, vp.x - vw * 0.5, vp.y - vh + liftY, vw, vh, 2);
          c.fill(); c.stroke();
          c.fillStyle = '#38bdf8';
          c.fillRect(vp.x + vw * 0.18, vp.y - vh * 0.8 + liftY, vw * 0.24, vh * 0.42);
        } else if (tier === 4) {
          // Corporate rooftop solar glint panel badge + white EV van
          const sp = toScreen(px + 0.22, py + 0.28);
          const sw = Math.max(10, u * 0.16);
          const sh = Math.max(5, u * 0.085);
          c.fillStyle = '#1d4ed8';
          c.strokeStyle = '#e2e8f0';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(sp.x, sp.y - sh + liftY);
          c.lineTo(sp.x + sw, sp.y - sh * 0.4 + liftY);
          c.lineTo(sp.x + sw * 0.4, sp.y + sh * 0.4 + liftY);
          c.lineTo(sp.x - sw * 0.6, sp.y - sh * 0.2 + liftY);
          c.closePath();
          c.fill(); c.stroke();
        } else if (tier === 5) {
          // Glowing cyan corner pylons
          for (const [cx, cy] of [[0.08, 0.5], [0.92, 0.5], [0.5, 0.92]]) {
            const p = toScreen(px + cx, py + cy);
            c.fillStyle = '#0f172a';
            c.fillRect(p.x - 2, p.y - 8 + liftY, 4, 8);
            c.fillStyle = '#22d3ee';
            c.beginPath();
            c.arc(p.x, p.y - 8 + liftY, 2.3, 0, Math.PI * 2);
            c.fill();
          }
        } else {
          // T6 gold & marble corner beacon posts
          for (const [cx, cy] of [[0.07, 0.52], [0.93, 0.52], [0.5, 0.93]]) {
            const p = toScreen(px + cx, py + cy);
            c.fillStyle = '#f5f5f4';
            c.strokeStyle = '#b45309';
            c.lineWidth = 0.8;
            c.fillRect(p.x - 2.2, p.y - 10 + liftY, 4.4, 10);
            c.strokeRect(p.x - 2.2, p.y - 10 + liftY, 4.4, 10);
            c.fillStyle = '#67e8f9';
            c.beginPath();
            c.arc(p.x, p.y - 11 + liftY, 2.6, 0, Math.PI * 2);
            c.fill();
          }
        }
      }

      // Orbiting quadcopter drones on ALL T5 & T6 buildings (matches all 3 reference sheets!)
      if (tier >= 5) {
        const orbitCenter = toScreen(px + 0.5, py + 0.5);
        const droneCount = tier === 6 ? 2 : 1;
        for (let d = 0; d < droneCount; d++) {
          const ang = animTime * (tier === 6 ? 0.85 : 0.7) + plot.index * 1.3 + d * Math.PI;
          const dx = Math.cos(ang) * u * 0.58;
          const dy = Math.sin(ang) * u * 0.24 - u * (0.98 + 0.08 * Math.sin(ang * 2));
          drawInkedDrone(orbitCenter.x + dx, orbitCenter.y + dy + liftY, 1.0, tier === 6 ? '#f8fafc' : '#334155');
        }
      }

      // Floating holographic rotating cyan cube above T6 Monument buildings (Factory T6 reference!)
      if (tier === 6 && (!hasOwnGroundPad || btype === 'factory')) {
        const holoPos =
          hasOwnGroundPad && btype === 'factory'
            ? { x: drawX + drawW * 0.675, y: drawY + drawH * 0.25 + liftY }
            : { x: toScreen(px + 0.5, py + 0.5).x, y: drawY + drawH * 0.2 + liftY };
        drawHoloCube(holoPos.x, holoPos.y, Math.max(8, u * (hasOwnGroundPad ? 0.14 : 0.18)));
      }
      c.restore();
    };

    // Draw evolved ground tile beneath non-override buildings (skip under new-build steps 1-3 which have illustrated slabs)
    const cj = plot.construction;
    const hidePadForBuildStep =
      Boolean(cj) &&
      st.gfx.constructionScaffolding &&
      cj!.kind === 'building' &&
      cj!.hoursElapsed / Math.max(0.01, cj!.hoursTotal) < 0.8;
    if (!hidePadForBuildStep) {
      drawTierGroundPad();
    }

    // Render construction / upgrade scaffolding OR live building sprite
    const drawScaffImg = (name: 'build_step_1' | 'build_step_2' | 'build_step_3' | 'upgrade_scaff_back' | 'upgrade_scaff_front', alpha = 1) => {
      const refImg = getConstructionAsset(name);
      if (refImg.complete && refImg.naturalWidth > 0) {
        c.save();
        c.globalAlpha *= alpha;
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(refImg, drawX, drawY, drawW, drawH);
        c.restore();
        return true;
      }
      return false;
    };

    if (cj && st.gfx.constructionScaffolding) {
      const pct = Math.max(0, Math.min(1, cj.hoursElapsed / Math.max(0.01, cj.hoursTotal)));
      if (cj.kind === 'upgrading') {
        // Panel 6: HOLLOW wrap-around scaffolding — building sits INSIDE the cage!
        const drewBack = drawScaffImg('upgrade_scaff_back', 1);
        drawTargetBuilding(1, 0);
        const drewFront = drawScaffImg('upgrade_scaff_front', 1);
        if (!drewBack || !drewFront) {
          c.save();
          const sBase = toScreen(px + 0.5, py + 0.5);
          const sw = u * 0.78;
          const sh = u * 0.68;
          c.strokeStyle = 'rgba(250, 204, 21, 0.85)';
          c.lineWidth = 1.8;
          c.strokeRect(sBase.x - sw * 0.5, sBase.y - sh + liftY, sw, sh * 0.72);
          c.restore();
        }
        // Subtle live welding sparks while upgrading
        if (Math.random() < 0.08 && puffs.length < 70) {
          puffs.push({
            plotIndex: plot.index,
            xOff: 0.25 + Math.random() * 0.5,
            yOff: 0.42 + Math.random() * 0.28,
            age: 0,
            maxAge: 0.45 + Math.random() * 0.25,
            radius: 2.2,
            driftX: (Math.random() - 0.5) * 18,
            speedY: 18 + Math.random() * 14,
            color: '#fef08a',
            kind: 'spark',
          });
        }
      } else {
        // Panels 1–4: 4-step NEW building construction sequence
        if (pct < 0.25) {
          if (!drawScaffImg('build_step_1', 1)) drawTargetBuilding(0.25, 0);
        } else if (pct < 0.5) {
          if (!drawScaffImg('build_step_2', 1)) drawTargetBuilding(0.45, 0);
        } else if (pct < 0.8) {
          if (!drawScaffImg('build_step_3', 1)) drawTargetBuilding(0.7, 0);
        } else {
          // Step 4 (80–100%): Finished building emerging as scaffolding & dust dissipate
          const fadeOut = Math.max(0, 1 - (pct - 0.8) / 0.2);
          drawScaffImg('upgrade_scaff_back', fadeOut * 0.9);
          drawTargetBuilding(0.75 + 0.25 * (1 - fadeOut), fadeOut * 4);
          drawScaffImg('upgrade_scaff_front', fadeOut * 0.85);
          if (Math.random() < 0.22 && puffs.length < 70) {
            puffs.push({
              plotIndex: plot.index,
              xOff: 0.18 + Math.random() * 0.64,
              yOff: 0.72 + Math.random() * 0.14,
              age: 0,
              maxAge: 1.1 + Math.random() * 0.5,
              radius: 7 + Math.random() * 5,
              driftX: (Math.random() - 0.5) * 24,
              speedY: 10 + Math.random() * 8,
              color: 'rgba(241, 232, 214, 0.75)',
              kind: 'puff',
            });
          }
        }
      }
    } else {
      drawTargetBuilding(1, 0);
      drawTierAccentProps();
    }

    if (isActive && !cj && resolvedImg && !hasOwnGroundPad) {
      drawBuildingEffects(c, btype, drawX, drawY, drawW, drawH);
    }

    // F-003: Rich abundance crystal shard corner accent (diamond border already drawn underneath sprite)
    if (st.gfx.abundanceOverlays && typeof plot.abundance === 'number' && plot.abundance >= 0.95) {
      c.save();
      const kp = toScreen(px + 0.08, py + 0.68);
      c.fillStyle = '#38bdf8';
      c.strokeStyle = '#0f172a';
      c.lineWidth = 0.9;
      c.beginPath();
      c.moveTo(kp.x, kp.y - 10 + liftY);
      c.lineTo(kp.x + 5, kp.y + liftY);
      c.lineTo(kp.x - 4, kp.y + liftY);
      c.closePath();
      c.fill(); c.stroke();
      c.fillStyle = '#67e8f9';
      c.beginPath();
      c.moveTo(kp.x + 6, kp.y - 7 + liftY);
      c.lineTo(kp.x + 10, kp.y + 1 + liftY);
      c.lineTo(kp.x + 2, kp.y + 1 + liftY);
      c.closePath();
      c.fill(); c.stroke();
      c.restore();
    }

    // Panel 5: Tier transition golden starburst & dust cloud VFX
    if (st.gfx.tierTransitionVfx && (tierFlashTimers[plot.index] ?? 0) > 0) {
      const f = tierFlashTimers[plot.index] / TIER_FLASH_DURATION; // 1 -> 0
      const prog = 1 - f; // 0 -> 1
      const scale = 0.86 + prog * 0.34;
      const cx = drawX + drawW * 0.5;
      const cy = drawY + drawH * 0.62;
      c.save();
      // Expanding golden diamond shockwave
      drawIsoDiamond(c, px - 0.14 * prog, py - 0.14 * prog, 1 + 0.28 * prog, 1 + 0.28 * prog);
      c.strokeStyle = `rgba(251, 191, 36, ${(0.95 * f).toFixed(2)})`;
      c.lineWidth = 3.8 * f + 1;
      c.stroke();

      // Golden starburst glow rays (procedural crisp rays, zero hard cutout edge!)
      c.globalCompositeOperation = 'screen';
      const rayGrad = c.createRadialGradient(cx, cy, drawW * 0.04, cx, cy, drawW * 0.62 * scale);
      rayGrad.addColorStop(0, `rgba(255, 250, 210, ${(0.95 * f).toFixed(2)})`);
      rayGrad.addColorStop(0.45, `rgba(251, 191, 36, ${(0.55 * f).toFixed(2)})`);
      rayGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
      c.fillStyle = rayGrad;
      c.beginPath();
      c.arc(cx, cy, drawW * 0.62 * scale, 0, Math.PI * 2);
      c.fill();

      // Overlay Panel 5 cloud/burst reference image blended smoothly
      const vfxImg = getConstructionAsset('vfx_tier_up_glow');
      if (vfxImg.complete && vfxImg.naturalWidth > 0) {
        const vw = drawW * scale;
        const vh = drawH * scale;
        c.globalAlpha = Math.min(1, f * 1.15);
        c.drawImage(vfxImg, cx - vw * 0.5, drawY + drawH * 0.96 - vh * 0.92, vw, vh);
      }
      c.restore();
    }

    // F-001: Tier level pips sit flush on the front-left curb edge (border itself is drawn underneath sprite)
    if (st.gfx.buildingTierTextures && tier >= 3 && !cj) {
      c.save();
      const pipCount = Math.min(4, tier - 2);
      c.fillStyle = tierColor;
      c.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      c.lineWidth = 1;
      for (let k = 0; k < pipCount; k++) {
        const pp = toScreen(px + 0.14 + k * 0.12, py + 1.025);
        c.beginPath();
        c.arc(pp.x, pp.y + liftY, tier === 6 ? 2.8 : 2.3, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
      c.restore();
    }

    // F-004: Crisp inked robotic arm + amber warning beacon outside building when robots installed
    if (st.gfx.robotSkinOverlay && (plot.robotsInstalled || plot.hasRobots)) {
      const rp = toScreen(px + 0.14, py + 0.24);
      const sBase = Math.max(8, u * 0.14);
      const armWave = Math.sin(animTime * 2.8 + plot.index) * 0.22;
      c.save();
      c.translate(rp.x, rp.y - u * 0.08 + liftY);
      // Base pedestal
      c.fillStyle = '#334155';
      c.strokeStyle = '#0f172a';
      c.lineWidth = 1.2;
      c.fillRect(-sBase * 0.45, -sBase * 0.2, sBase * 0.9, sBase * 0.45);
      c.strokeRect(-sBase * 0.45, -sBase * 0.2, sBase * 0.9, sBase * 0.45);
      // Articulated yellow industrial robotic arm
      c.save();
      c.translate(0, -sBase * 0.15);
      c.rotate(-0.55 + armWave);
      c.fillStyle = '#eab308';
      c.fillRect(-2.4, -sBase * 0.9, 4.8, sBase * 0.9);
      c.strokeRect(-2.4, -sBase * 0.9, 4.8, sBase * 0.9);
      c.translate(0, -sBase * 0.85);
      c.rotate(1.05 - armWave * 1.4);
      c.fillStyle = '#facc15';
      c.fillRect(-2, -sBase * 0.72, 4, sBase * 0.72);
      c.strokeRect(-2, -sBase * 0.72, 4, sBase * 0.72);
      c.restore();
      // Pulsing amber automation beacon
      const beaconPulse = 0.55 + 0.45 * Math.sin(animTime * 6 + plot.index);
      c.fillStyle = `rgba(251, 191, 36, ${beaconPulse.toFixed(2)})`;
      c.beginPath();
      c.arc(sBase * 0.42, -sBase * 0.35, 3, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = plot.hasRobots ? '#22d3ee' : '#64748b';
      c.lineWidth = 1;
      c.stroke();
      c.restore();
    }

    const lvAnchor = toScreen(px + 0.92, py + 0.65);
    const badgeFont = Math.max(9, Math.min(11, Math.round(u * 0.145)));
    const lvText = st.gfx.buildingTierTextures ? `Lv.${plot.level} · ${tierRoman}` : `Lv.${plot.level}`;
    c.save();
    c.font = `700 ${badgeFont}px "Space Mono", monospace`;
    const tw = c.measureText(lvText).width;
    const bw = Math.round(tw + 10);
    const bh = Math.round(badgeFont + 6);
    const bx = Math.round(lvAnchor.x - bw * 0.5);
    const by = Math.round(lvAnchor.y - bh * 0.5 + liftY);

    roundRect(c, bx, by, bw, bh, 4);
    c.fillStyle = tier === 6 ? 'rgba(42, 30, 6, 0.95)' : 'rgba(7, 13, 26, 0.92)';
    c.fill();
    c.strokeStyle = isSelected ? '#22d3ee' : tier >= 2 ? tierColor : def.color;
    c.lineWidth = tier === 6 ? 2.0 : tier >= 4 ? 1.7 : 1.2;
    c.stroke();

    c.fillStyle = tier >= 4 ? tierColor : '#f1f5f9';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(lvText, bx + bw * 0.5, by + bh * 0.5 + 0.5);
    c.restore();

    // Diegetic Construction / Production / Retail / Idle Status Pill
    if (plot.construction || plot.production || plot.retail) {
      const topCenter = toScreen(px + 0.5, py + 0.5);
      const pillY = Math.round(Math.min(drawY + drawH * 0.22 + liftY, fittedY + 6));
      let pct = 0;
      let label = '';
      let barColor1 = '#337ab7';
      let barColor2 = '#62b144';

      if (plot.construction) {
        const cj = plot.construction;
        pct = Math.min(1, cj.hoursElapsed / Math.max(0.01, cj.hoursTotal));
        label = `${cj.kind === 'upgrading' ? `UPG Lv.${cj.targetLevel}` : 'BUILDING'} ${Math.round(pct * 100)}%`;
        barColor1 = '#337ab7';
        barColor2 = '#5bc0de';
      } else if (plot.production) {
        const ord = plot.production;
        pct = Math.min(
          1,
          (ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) /
            Math.max(1, ord.batchesTotal)
        );
        const resName = RESOURCES[ord.outputId]?.name ?? ord.outputId;
        const words = resName.split(' ');
        const shortRes = words[words.length - 1];
        label = `${shortRes} ${Math.round(pct * 100)}%`;
      } else if (plot.retail) {
        const ret = plot.retail;
        const total = Math.max(1, ret.qtyRemaining + ret.qtySold);
        pct = Math.min(1, ret.qtySold / total);
        label = `Selling · ${ret.qtyRemaining}`;
        barColor1 = '#c15e01';
        barColor2 = '#f0ad4e';
      }

      const pFont = Math.max(9, Math.min(11, Math.round(u * 0.14)));
      c.save();
      c.font = `700 ${pFont}px "Roboto Condensed", sans-serif`;
      const pillW = Math.round(Math.max(70, Math.min(126, c.measureText(label).width + 16)));
      const pillH = Math.round(pFont + 13);
      const pillX = Math.round(topCenter.x - pillW * 0.5);

      roundRect(c, pillX, pillY - pillH * 0.5, pillW, pillH, 4);
      c.fillStyle = 'rgba(8, 8, 8, 0.9)';
      c.fill();
      c.strokeStyle = plot.construction ? '#5bc0de' : plot.retail ? '#f0ad4e' : '#62b144';
      c.lineWidth = 1.1;
      c.stroke();

      c.fillStyle = '#f8fafc';
      c.textAlign = 'center';
      c.textBaseline = 'top';
      c.fillText(label, Math.round(topCenter.x), Math.round(pillY - pillH * 0.5 + 3));

      const barPad = 6;
      const barW = pillW - barPad * 2;
      const barH = 4;
      const barX = pillX + barPad;
      const barY = Math.round(pillY + pillH * 0.5 - barH - 3.5);

      roundRect(c, barX, barY, barW, barH, 2);
      c.fillStyle = 'rgba(148, 163, 184, 0.25)';
      c.fill();

      const fillW = Math.max(3, barW * pct);
      const grad = c.createLinearGradient(barX, barY, barX + barW, barY);
      grad.addColorStop(0, barColor1);
      grad.addColorStop(1, barColor2);
      roundRect(c, barX, barY, fillW, barH, 2);
      c.fillStyle = grad;
      c.fill();
      c.restore();
    } else if (def.recipes.length > 0 || def.isRetail) {
      // Subtle idle indicator badge
      const topCenter = toScreen(px + 0.5, py + 0.5);
      const pillY = Math.round(Math.min(drawY + drawH * 0.24 + liftY, fittedY + 6));
      c.save();
      roundRect(c, topCenter.x - 16, pillY - 8, 32, 16, 4);
      c.fillStyle = 'rgba(8, 8, 8, 0.68)';
      c.fill();
      c.font = '700 9px monospace';
      c.fillStyle = '#b8b8b8';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('zzz', topCenter.x, pillY + 0.5);
      c.restore();
    }
  }

  function drawBuildingEffects(
    c: CanvasRenderingContext2D,
    btype: BuildingType,
    drawX: number,
    drawY: number,
    drawW: number,
    drawH: number
  ): void {
    c.save();
    switch (btype) {
      case 'reservoir': {
        const bx = drawX + drawW * 0.51;
        const by = drawY + drawH * 0.72;
        const phase = (animTime * 0.9) % 1;
        c.strokeStyle = `rgba(186, 230, 253, ${(0.55 * (1 - phase)).toFixed(3)})`;
        c.lineWidth = 1.4;
        c.beginPath();
        c.ellipse(bx, by, drawW * (0.04 + phase * 0.07), drawH * (0.02 + phase * 0.038), 0, 0, Math.PI * 2);
        c.stroke();
        break;
      }
      case 'grocery': {
        const pulse = 0.22 + 0.16 * Math.sin(animTime * 3.8);
        const gx = drawX + drawW * 0.5;
        const gy = drawY + drawH * 0.72;
        const grad = c.createRadialGradient(gx, gy, 2, gx, gy, drawW * 0.18);
        grad.addColorStop(0, `rgba(251, 191, 36, ${pulse.toFixed(3)})`);
        grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        c.fillStyle = grad;
        c.beginPath();
        c.arc(gx, gy, drawW * 0.18, 0, Math.PI * 2);
        c.fill();
        break;
      }
      case 'rd_lab': {
        const dx = drawX + drawW * 0.58;
        const dy = drawY + drawH * 0.45;
        const pulse = 0.2 + 0.14 * Math.sin(animTime * 3.4);
        const grad = c.createRadialGradient(dx, dy, 2, dx, dy, drawW * 0.14);
        grad.addColorStop(0, `rgba(167, 139, 250, ${pulse.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(34, 211, 238, ${(pulse * 0.7).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(34, 211, 238, 0)');
        c.fillStyle = grad;
        c.beginPath();
        c.arc(dx, dy, drawW * 0.14, 0, Math.PI * 2);
        c.fill();

        const ping = (animTime * 0.7) % 1;
        const rx = drawX + drawW * 0.48;
        const ry = drawY + drawH * 0.27;
        c.strokeStyle = `rgba(103, 232, 249, ${(0.65 * (1 - ping)).toFixed(3)})`;
        c.lineWidth = 1.3;
        c.beginPath();
        c.arc(rx, ry, 3 + ping * drawW * 0.08, 0, Math.PI * 2);
        c.stroke();
        break;
      }
      case 'farm': {
        const shimmer = 0.16 + 0.12 * Math.sin(animTime * 2.8);
        c.fillStyle = `rgba(253, 224, 71, ${shimmer.toFixed(3)})`;
        c.beginPath();
        c.ellipse(drawX + drawW * 0.3, drawY + drawH * 0.66, drawW * 0.1, drawH * 0.05, 0.45, 0, Math.PI * 2);
        c.fill();
        break;
      }
      case 'mill': {
        const glow = 0.16 + 0.12 * Math.sin(animTime * 4.2);
        c.fillStyle = `rgba(251, 146, 60, ${glow.toFixed(3)})`;
        c.beginPath();
        c.arc(drawX + drawW * 0.7, drawY + drawH * 0.68, drawW * 0.08, 0, Math.PI * 2);
        c.fill();
        break;
      }
    }
    c.restore();
  }

  function updateAndDrawParticles(c: CanvasRenderingContext2D, dt: number, s: GameState): void {
    const speedMult = s.speed === 0 ? 0 : Math.min(2, 0.7 + s.speed * 0.35);

    if (speedMult > 0 && puffs.length < 36) {
      for (const plot of s.plots) {
        if (!plot.buildingType) continue;
        const active = Boolean(plot.production || plot.retail);
        if (!active) continue;
        const chance = plot.buildingType === 'mill' || (plot.buildingType === 'factory' && getBuildingVisualTier(plot.level) === 2) ? 0.12 : 0.045;
        if (Math.random() < chance * speedMult) {
          if (plot.buildingType === 'mill' || (plot.buildingType === 'factory' && getBuildingVisualTier(plot.level) === 2)) {
            puffs.push({
              plotIndex: plot.index,
              xOff: plot.buildingType === 'factory' ? (Math.random() < 0.5 ? 0.51 : 0.55) : (Math.random() < 0.5 ? 0.51 : 0.56),
              yOff: plot.buildingType === 'factory' ? 0.25 : 0.22,
              age: 0,
              maxAge: 2.2 + Math.random() * 1.1,
              radius: 3.5 + Math.random() * 2.5,
              driftX: 6 + Math.random() * 7,
              speedY: 14 + Math.random() * 8,
              color: 'rgba(226, 232, 240, 0.42)',
            });
          } else if (plot.buildingType === 'reservoir') {
            puffs.push({
              plotIndex: plot.index,
              xOff: 0.32 + Math.random() * 0.14,
              yOff: 0.36,
              age: 0,
              maxAge: 1.8,
              radius: 2.8,
              driftX: 3,
              speedY: 10,
              color: 'rgba(186, 230, 253, 0.35)',
            });
          } else if (plot.retail) {
            puffs.push({
              plotIndex: plot.index,
              xOff: 0.45 + Math.random() * 0.14,
              yOff: 0.64,
              age: 0,
              maxAge: 1.5,
              radius: 2.4,
              driftX: (Math.random() - 0.5) * 8,
              speedY: 16,
              color: 'rgba(251, 191, 36, 0.65)',
            });
          }
        }
      }
    }

    const { u } = transform;
    const diamondW = 2 * u;
    const drawW = diamondW * (512 / 504) * 1.045;
    const drawH = drawW;

    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.age += dt * (speedMult || 0.25);
      if (p.age >= p.maxAge) {
        puffs.splice(i, 1);
        continue;
      }
      const col = p.plotIndex % COLS;
      const row = Math.floor(p.plotIndex / COLS);
      const bottomCorner = toScreen(col * STEP + 1, row * STEP + 1);
      const drawX = bottomCorner.x - drawW * 0.5;
      const drawY = bottomCorner.y - drawH * 0.986;

      const prog = p.age / p.maxAge;
      const x = drawX + drawW * p.xOff + p.driftX * prog * (u / 65);
      const y = drawY + drawH * p.yOff - p.speedY * prog * (u / 65);
      const r = p.radius * (0.7 + prog * 1.1) * (u / 72);

      c.save();
      c.globalAlpha = Math.sin(prog * Math.PI);
      if (p.kind === 'star') {
        // 4-point golden sparkle star from Panel 5 VFX!
        const sr = Math.max(2, r * 1.45);
        c.fillStyle = p.color;
        c.translate(x, y);
        c.beginPath();
        c.moveTo(0, -sr);
        c.lineTo(sr * 0.26, -sr * 0.26);
        c.lineTo(sr, 0);
        c.lineTo(sr * 0.26, sr * 0.26);
        c.lineTo(0, sr);
        c.lineTo(-sr * 0.26, sr * 0.26);
        c.lineTo(-sr, 0);
        c.lineTo(-sr * 0.26, -sr * 0.26);
        c.closePath();
        c.fill();
      } else if (p.kind === 'spark') {
        c.fillStyle = p.color;
        c.fillRect(x - 1.5, y - 1.5, 3, 3);
      } else {
        c.fillStyle = p.color;
        c.beginPath();
        c.arc(x, y, Math.max(1.5, r), 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }
  }

  function drawTreeCluster(c: CanvasRenderingContext2D, gx: number, gy: number, scale: number): void {
    const img = spriteCache.tree_cluster;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const pos = toScreen(gx, gy);
    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const pad = natW >= 120 && natH >= 120 ? 10 : 0;
    const sw = Math.max(1, natW - pad * 2);
    const sh = Math.max(1, natH - pad * 2);
    const treeW = Math.round(transform.u * 1.12 * scale);
    const treeH = Math.round(treeW * (sh / sw));
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'medium';
    c.drawImage(
      img,
      pad,
      pad,
      sw,
      sh,
      Math.round(pos.x - treeW * 0.5),
      Math.round(pos.y - treeH * 0.85),
      treeW,
      treeH
    );
    c.restore();
  }

  function drawHoverTooltip(c: CanvasRenderingContext2D, s: GameState): void {
    const idx = hoveredPlot;
    if (idx === null) return;
    const plot = s.plots[idx];
    if (!plot) return;

    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    const anchor = toScreen(col * STEP + 0.5, row * STEP);
    const isLocked = idx >= s.unlockedSlots;
    const text = plot.buildingType
      ? `${plot.customName ?? BUILDINGS[plot.buildingType]?.name ?? plot.buildingType} · Lv.${plot.level}${typeof plot.abundance === 'number' ? ` · ${(plot.abundance * 100).toFixed(0)}%` : ''}`
      : isLocked
      ? `Plot #${idx + 1} · Locked`
      : `Plot #${idx + 1} · Click to Build`;

    c.save();
    c.font = '700 12px "Roboto Condensed", sans-serif';
    const tw = c.measureText(text).width;
    const padX = 10;
    const boxW = Math.round(tw + padX * 2);
    const boxH = 24;
    const bx = Math.round(Math.max(8, Math.min(transform.width - boxW - 8, anchor.x - boxW * 0.5)));
    const by = Math.round(Math.max(8, anchor.y - (plot.buildingType ? transform.u * 0.92 : 34)));

    roundRect(c, bx, by, boxW, boxH, 6);
    c.fillStyle = 'rgba(7, 13, 26, 0.94)';
    c.fill();
    c.strokeStyle = 'rgba(34, 211, 238, 0.75)';
    c.lineWidth = 1.2;
    c.stroke();

    c.fillStyle = '#f8fafc';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
    c.restore();
  }

  function drawFrame(now: number): void {
    const dt = lastTs ? Math.min(0.08, Math.max(0, (now - lastTs) / 1000)) : 0.016;
    lastTs = now;
    animTime += dt;

    if (!document.hidden && canvas && ctx && currentState) {
      // Ensure exact physical-pixel transform every frame
      const scaleX = canvas.width / Math.max(1, cssWidth);
      const scaleY = canvas.height / Math.max(1, cssHeight);
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

      if (currentState.speed > 0) {
        const vanSpeedMult = 0.65 + currentState.speed * 0.35;
        for (const v of vans) {
          v.t += dt * v.speed * vanSpeedMult;
        }
      }

      const cachedGround = ensureGroundCache();
      if (cachedGround) {
        ctx.drawImage(cachedGround, 0, 0, cssWidth, cssHeight);
      } else {
        drawCampusGround(ctx);
      }
      drawDeliveryVans(ctx, currentState);

      // Trigger Panel 5 dust+starburst celebration when crossing a tier threshold OR finishing construction!
      const stPre = currentState.settings ?? createDefaultGameSettings();
      for (let i = 0; i < currentState.plots.length; i++) {
        const plot = currentState.plots[i];
        const tNow = plot.buildingType ? getBuildingVisualTier(plot.level) : 0;
        const isConstructing = Boolean(plot.construction);
        const tierCrossed = lastTiers[i] !== undefined && tNow > lastTiers[i] && lastTiers[i] > 0;
        const buildJustFinished = prevConstructing[i] === true && !isConstructing && Boolean(plot.buildingType);
        if ((tierCrossed || buildJustFinished) && stPre.gfx.tierTransitionVfx) {
          tierFlashTimers[i] = tierCrossed ? TIER_FLASH_DURATION : TIER_FLASH_DURATION * 0.72;
          // Burst of billowy cream/gold dust puffs around the diamond base
          const puffCount = tierCrossed ? 18 : 12;
          for (let k = 0; k < puffCount; k++) {
            const ang = (k / puffCount) * Math.PI * 2;
            puffs.push({
              plotIndex: i,
              xOff: 0.5 + Math.cos(ang) * 0.34,
              yOff: 0.7 + Math.sin(ang) * 0.14,
              age: 0,
              maxAge: 1.05 + Math.random() * 0.6,
              radius: 8 + Math.random() * 6,
              driftX: Math.cos(ang) * (24 + Math.random() * 14),
              speedY: 10 + Math.random() * 14,
              color: tierCrossed && k % 3 === 0 ? 'rgba(253, 230, 138, 0.85)' : 'rgba(244, 236, 220, 0.85)',
              kind: 'puff',
            });
          }
          // Rising golden 4-point sparkle stars
          const starCount = tierCrossed ? 14 : 6;
          for (let k = 0; k < starCount; k++) {
            puffs.push({
              plotIndex: i,
              xOff: 0.2 + Math.random() * 0.6,
              yOff: 0.35 + Math.random() * 0.4,
              age: 0,
              maxAge: 1.1 + Math.random() * 0.75,
              radius: 3.2 + Math.random() * 2.5,
              driftX: (Math.random() - 0.5) * 26,
              speedY: 36 + Math.random() * 28,
              color: k % 2 === 0 ? '#fef08a' : '#fbbf24',
              kind: 'star',
            });
          }
        }
        lastTiers[i] = tNow;
        prevConstructing[i] = isConstructing;
        if ((tierFlashTimers[i] ?? 0) > 0) {
          tierFlashTimers[i] = Math.max(0, tierFlashTimers[i] - dt);
        }
      }

      type DrawItem =
        | { kind: 'plot'; depth: number; col: number; row: number; plot: PlotState }
        | { kind: 'tree'; depth: number; gx: number; gy: number; scale: number };

      const items: DrawItem[] = [];
      for (let i = 0; i < currentState.plots.length; i++) {
        const col = i % COLS;
        const row = Math.floor(i / COLS);
        items.push({
          kind: 'plot',
          depth: col * STEP + 0.5 + row * STEP + 0.5,
          col,
          row,
          plot: currentState.plots[i],
        });
      }
      for (const tree of TREE_POSITIONS) {
        items.push({
          kind: 'tree',
          depth: tree.gx + tree.gy,
          gx: tree.gx,
          gy: tree.gy,
          scale: tree.scale,
        });
      }
      items.sort((a, b) => a.depth - b.depth);

      for (const item of items) {
        if (item.kind === 'tree') {
          drawTreeCluster(ctx, item.gx, item.gy, item.scale);
        } else {
          const isSelected = item.plot.index === currentState.selectedPlot;
          const isHovered = item.plot.index === hoveredPlot;
          if (item.plot.buildingType) {
            drawBuildingPlot(ctx, item.plot, item.col, item.row, isSelected, isHovered, currentState);
          } else {
            drawEmptyPlot(ctx, item.plot, item.col, item.row, isSelected, isHovered, item.plot.index >= currentState.unlockedSlots);
          }
        }
      }

      // F-012: Milestone Statues around campus perimeter
      const st = currentState.settings ?? createDefaultGameSettings();
      if (st.map.showMilestoneStatues) {
        const statues = getMilestoneStatues(currentState).filter((x) => x.unlocked);
        statues.forEach((stat, idx) => {
          const pos = toScreen(-0.32, 0.35 + idx * 0.62);
          ctx!.save();
          ctx!.beginPath();
          ctx!.arc(pos.x, pos.y, 11, 0, Math.PI * 2);
          ctx!.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx!.fill();
          ctx!.strokeStyle = '#fbbf24';
          ctx!.lineWidth = 1.6;
          ctx!.stroke();
          ctx!.font = '12px sans-serif';
          ctx!.textAlign = 'center';
          ctx!.textBaseline = 'middle';
          ctx!.fillText(stat.icon, pos.x, pos.y + 0.5);
          ctx!.restore();
        });
      }

      // F-009: Cosmetic Campus Zone Labels
      if (st.map.showZoneLabels && Array.isArray(currentState.campusZoneLabels)) {
        for (const z of currentState.campusZoneLabels) {
          const p = toScreen(0.05, z.row * STEP - 0.12);
          ctx.save();
          ctx.font = '700 10px "Roboto Condensed", sans-serif';
          const tw = ctx.measureText(z.label.toUpperCase()).width;
          roundRect(ctx, p.x - 4, p.y - 10, tw + 12, 16, 4);
          ctx.fillStyle = z.color || '#2e7bb5';
          ctx.globalAlpha = 0.88;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(z.label.toUpperCase(), p.x + 2, p.y - 2);
          ctx.restore();
        }
      }

      updateAndDrawParticles(ctx, dt, currentState);

      // F-007: Day/Night UTC Lighting Cycle
      const dnMode = st.map.dayNightMode;
      let nightAlpha = 0;
      if (dnMode === 'night') nightAlpha = 0.36;
      else if (dnMode === 'auto') {
        const hr = currentState.hour % 24;
        const darkness = (1 - Math.cos(((hr - 0) / 24) * Math.PI * 2)) * 0.5;
        nightAlpha = Math.max(0, (0.45 - darkness) * 0.55);
      }
      if (nightAlpha > 0.01) {
        ctx.save();
        ctx.fillStyle = `rgba(10, 18, 42, ${nightAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, cssWidth, cssHeight);
        // Subtle glowing window/LED halos for built plots at night
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < currentState.plots.length; i++) {
          const p = currentState.plots[i];
          if (!p.buildingType || p.construction) continue;
          const col = i % COLS;
          const row = Math.floor(i / COLS);
          const ctr = toScreen(col * STEP + 0.5, row * STEP + 0.5);
          const tier = getBuildingVisualTier(p.level);
          const glowR = Math.max(18, transform.u * (tier >= 5 ? 0.65 : 0.42));
          const g = ctx.createRadialGradient(ctr.x, ctr.y - transform.u * 0.28, 2, ctr.x, ctr.y - transform.u * 0.28, glowR);
          const alpha = Math.min(0.55, nightAlpha * (tier >= 5 ? 1.55 : 0.95));
          if (tier >= 5) {
            g.addColorStop(0, `rgba(56, 189, 248, ${alpha.toFixed(3)})`);
            g.addColorStop(1, 'rgba(56, 189, 248, 0)');
          } else {
            g.addColorStop(0, `rgba(253, 224, 71, ${alpha.toFixed(3)})`);
            g.addColorStop(1, 'rgba(253, 224, 71, 0)');
          }
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(ctr.x, ctr.y - transform.u * 0.28, glowR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // F-008: Economy-Phase Weather Atmosphere
      if (st.map.weatherAtmosphere && st.map.weatherIntensity > 0.02) {
        const wi = Math.min(1, st.map.weatherIntensity);
        if (currentState.economyPhase === 'recession') {
          ctx.save();
          ctx.strokeStyle = `rgba(148, 163, 184, ${(0.22 * wi).toFixed(3)})`;
          ctx.lineWidth = 1;
          for (let r = 0; r < Math.round(28 * wi); r++) {
            const rx = ((r * 97 + animTime * 90) % (cssWidth + 60)) - 30;
            const ry = ((r * 61 + animTime * 340) % (cssHeight + 40)) - 20;
            ctx.beginPath();
            ctx.moveTo(rx, ry);
            ctx.lineTo(rx - 8, ry + 20);
            ctx.stroke();
          }
          ctx.restore();
        } else if (currentState.economyPhase === 'boom') {
          ctx.save();
          const sunGrad = ctx.createRadialGradient(cssWidth * 0.8, cssHeight * 0.12, 10, cssWidth * 0.8, cssHeight * 0.12, cssWidth * 0.65);
          sunGrad.addColorStop(0, `rgba(251, 191, 36, ${(0.18 * wi).toFixed(3)})`);
          sunGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
          ctx.fillStyle = sunGrad;
          ctx.fillRect(0, 0, cssWidth, cssHeight);
          ctx.restore();
        }
      }

      drawHoverTooltip(ctx, currentState);
    }

    rafId = requestAnimationFrame(drawFrame);
  }

  function getPointerCoords(e: PointerEvent): { x: number; y: number } {
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  const onPointerMove = (e: PointerEvent) => {
    const { x, y } = getPointerCoords(e);
    if (isDragging) {
      const dx = x - dragStartX;
      const dy = y - dragStartY;
      if (Math.hypot(dx, dy) > 5) {
        dragMoved = true;
      }
      if (dragMoved && zoom > 1.01) {
        panX = dragOriginPanX + dx;
        panY = dragOriginPanY + dy;
        clampPan();
        transform = computeTransform(cssWidth, cssHeight);
        groundDirty = true;
        if (canvas) canvas.style.cursor = 'grabbing';
        return;
      }
    }
    const hit = hitTestPlot(x, y);
    hoveredPlot = hit;
    if (canvas) {
      canvas.style.cursor = hit !== null ? 'pointer' : zoom > 1.01 ? 'grab' : 'default';
    }
  };

  const onPointerLeave = () => {
    isDragging = false;
    hoveredPlot = null;
    if (canvas) canvas.style.cursor = 'default';
  };

  const onPointerDown = (e: PointerEvent) => {
    const { x, y } = getPointerCoords(e);
    isDragging = true;
    dragMoved = false;
    dragStartX = x;
    dragStartY = y;
    dragOriginPanX = panX;
    dragOriginPanY = panY;
    const hit = hitTestPlot(x, y);
    dragPlotSource =
      currentState?.settings?.map?.allowDragRearrange && hit !== null && currentState.plots[hit]?.buildingType
        ? hit
        : null;
  };

  const onPointerUp = (e: PointerEvent) => {
    const { x, y } = getPointerCoords(e);
    const hit = hitTestPlot(x, y);
    const srcPlot = dragPlotSource;
    const moved = dragMoved;
    const wasPan = dragMoved && zoom > 1.01 && srcPlot === null;
    isDragging = false;
    dragMoved = false;
    dragPlotSource = null;
    if (moved && srcPlot !== null && hit !== null && hit !== srcPlot && onReorderPlot) {
      onReorderPlot(srcPlot, hit);
      return;
    }
    if (wasPan) return;
    if (hit !== null) {
      hoveredPlot = hit;
      onSelectPlot(hit);
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.16 : -0.16;
    zoom = Math.max(0.85, Math.min(2.2, zoom + delta));
    clampPan();
    transform = computeTransform(cssWidth, cssHeight);
    groundDirty = true;
  };

  return {
    mount(el: HTMLCanvasElement) {
      if (canvas === el) return;
      this.unmount();
      canvas = el;
      ctx = el.getContext('2d');
      resizeCanvas();
      el.addEventListener('pointermove', onPointerMove);
      el.addEventListener('pointerleave', onPointerLeave);
      el.addEventListener('pointerdown', onPointerDown);
      el.addEventListener('pointerup', onPointerUp);
      el.addEventListener('wheel', onWheel, { passive: false });
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => resizeCanvas());
        resizeObserver.observe(el);
      }
      window.addEventListener('resize', resizeCanvas);
      lastTs = 0;
      rafId = requestAnimationFrame(drawFrame);
    },
    unmount() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (canvas) {
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerleave', onPointerLeave);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      window.removeEventListener('resize', resizeCanvas);
      canvas = null;
      ctx = null;
      hoveredPlot = null;
      isDragging = false;
    },
    updateState(state: GameState) {
      currentState = state;
    },
    zoomBy(delta: number) {
      zoom = Math.max(0.85, Math.min(2.2, zoom + delta));
      clampPan();
      transform = computeTransform(cssWidth, cssHeight);
      groundDirty = true;
    },
    resetView() {
      zoom = 1;
      panX = 0;
      panY = 0;
      transform = computeTransform(cssWidth, cssHeight);
      groundDirty = true;
    },
  };
}

function roundRect(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}
