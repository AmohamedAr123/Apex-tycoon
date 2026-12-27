import { BUILDING_ARTWORK_URL } from '../config';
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

const CORE_PRELOAD_BUILDINGS: BuildingType[] = [
  'reservoir',
  'farm',
  'plantation',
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
  img.src = `${BUILDING_ARTWORK_URL}/${type}.png`;
  spriteCache[type] = img;
  return img;
}

export function preloadCampusAssets(): void {
  if (assetsInitialized) return;
  assetsInitialized = true;
  for (const type of CORE_PRELOAD_BUILDINGS) {
    getBuildingSprite(type);
  }
  const tree = new Image();
  tree.src = `${BUILDING_ARTWORK_URL}/tree_cluster.png`;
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

    const img = def.hasTexture ? getBuildingSprite(btype) : undefined;
    if (img && img.complete && img.naturalWidth > 0) {
      c.save();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'medium';
      c.drawImage(img, drawX, drawY, drawW, drawH);
      c.restore();
    } else {
      drawArchitecturalPlaceholder(c, def, px, py, liftY, isActive);
    }

    if (isActive && def.hasTexture) {
      drawBuildingEffects(c, btype, drawX, drawY, drawW, drawH);
    }

    const st = s.settings ?? createDefaultGameSettings();
    const tier = getBuildingVisualTier(plot.level);
    const tierRoman = ['I', 'II', 'III', 'IV', 'V', 'VI'][tier - 1] ?? 'I';
    const tierColors = ['#94a3b8', '#38bdf8', '#34d399', '#a78bfa', '#f59e0b', '#fbbf24'];
    const tierColor = tierColors[tier - 1] ?? '#94a3b8';

    // F-002: Ground tile evolution pad beneath buildings
    if (st.gfx.groundTileEvolution) {
      drawIsoDiamond(c, px + 0.02, py + 0.02, 0.96, 0.96);
      c.fillStyle =
        tier >= 6 ? 'rgba(245, 158, 11, 0.18)'
        : tier >= 4 ? 'rgba(56, 189, 248, 0.14)'
        : tier >= 3 ? 'rgba(148, 163, 184, 0.12)'
        : 'rgba(120, 92, 60, 0.18)';
      c.fill();
    }

    // F-005: Abundance rich (>=95%) / depleted (<40%) glow rings
    if (st.gfx.abundanceOverlays && typeof plot.abundance === 'number') {
      if (plot.abundance >= 0.95) {
        c.save();
        drawIsoDiamond(c, px - 0.02, py - 0.02, 1.04, 1.04);
        c.strokeStyle = 'rgba(16, 185, 129, 0.85)';
        c.lineWidth = 2.6;
        c.stroke();
        c.restore();
      } else if (plot.abundance < 0.4) {
        c.save();
        drawIsoDiamond(c, px - 0.02, py - 0.02, 1.04, 1.04);
        c.strokeStyle = 'rgba(239, 68, 68, 0.72)';
        c.setLineDash([4, 3]);
        c.lineWidth = 2;
        c.stroke();
        c.restore();
      }
    }

    // F-003: Construction scaffolding & crane overlay
    if (st.gfx.constructionScaffolding && plot.construction) {
      c.save();
      const sBase = toScreen(px + 0.5, py + 0.5);
      const sw = u * 0.75;
      const sh = u * 0.65;
      c.strokeStyle = 'rgba(250, 204, 21, 0.75)';
      c.lineWidth = 1.6;
      c.strokeRect(sBase.x - sw * 0.5, sBase.y - sh + liftY, sw, sh * 0.7);
      // Diagonal brace & mini crane boom
      c.beginPath();
      c.moveTo(sBase.x - sw * 0.5, sBase.y - sh + liftY);
      c.lineTo(sBase.x + sw * 0.5, sBase.y - sh * 0.3 + liftY);
      c.moveTo(sBase.x + sw * 0.45, sBase.y - sh * 0.3 + liftY);
      c.lineTo(sBase.x + sw * 0.45, sBase.y - sh * 1.25 + liftY);
      c.lineTo(sBase.x - sw * 0.2, sBase.y - sh * 1.15 + liftY);
      c.stroke();
      c.restore();
    }

    // F-004: Tier transition celebratory flash ring
    if (st.gfx.tierTransitionVfx && (tierFlashTimers[plot.index] ?? 0) > 0) {
      const f = tierFlashTimers[plot.index];
      c.save();
      drawIsoDiamond(c, px - 0.08 * f, py - 0.08 * f, 1 + 0.16 * f, 1 + 0.16 * f);
      c.strokeStyle = `rgba(251, 191, 36, ${Math.min(1, f).toFixed(2)})`;
      c.lineWidth = 3.5;
      c.stroke();
      c.restore();
    }

    // F-001: Diegetic Level Badge with visual progression across tiers [1, 2, 3, 6, 10, 15]
    if (st.gfx.buildingTierTextures && tier >= 2) {
      c.save();
      drawIsoDiamond(c, px + 0.01, py + 0.01, 0.98, 0.98);
      c.strokeStyle = tierColor;
      c.globalAlpha = tier === 6 ? 0.85 : 0.25 + Math.min(0.45, tier * 0.08);
      c.lineWidth = tier === 6 ? 2.8 : Math.min(2.4, 1 + tier * 0.22);
      c.stroke();
      if (tier >= 3) {
        const pipCount = Math.min(4, tier - 2);
        c.fillStyle = tierColor;
        for (let k = 0; k < pipCount; k++) {
          const pp = toScreen(px + 0.14 + k * 0.12, py + 0.9);
          c.beginPath();
          c.arc(pp.x, pp.y + liftY, tier === 6 ? 2.6 : 2, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.restore();
    }

    // F-006: Robot retrofit skin overlay badge
    if (st.gfx.robotSkinOverlay && (plot.robotsInstalled || plot.hasRobots)) {
      const rp = toScreen(px + 0.16, py + 0.2);
      c.save();
      c.beginPath();
      c.arc(rp.x, rp.y - u * 0.2 + liftY, Math.max(7, u * 0.11), 0, Math.PI * 2);
      c.fillStyle = 'rgba(8, 47, 73, 0.92)';
      c.fill();
      c.strokeStyle = plot.hasRobots ? '#22d3ee' : '#64748b';
      c.lineWidth = 1.4;
      c.stroke();
      c.font = `${Math.max(8, Math.round(u * 0.12))}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('🤖', rp.x, rp.y - u * 0.2 + liftY + 0.5);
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
      const pillY = Math.round(drawY + drawH * 0.22 + liftY);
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
      const pillY = Math.round(drawY + drawH * 0.24 + liftY);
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
      case 'plantation': {
        const fx = drawX + drawW * 0.62;
        const fy = drawY + drawH * 0.41;
        const r = Math.max(3, drawW * 0.025);
        c.save();
        c.translate(fx, fy);
        c.rotate(animTime * 6.5);
        c.strokeStyle = 'rgba(226, 232, 240, 0.75)';
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(-r, 0);
        c.lineTo(r, 0);
        c.moveTo(0, -r);
        c.lineTo(0, r);
        c.stroke();
        c.restore();

        const glow = 0.12 + 0.1 * Math.sin(animTime * 3.2);
        c.fillStyle = `rgba(110, 231, 183, ${glow.toFixed(3)})`;
        c.beginPath();
        c.ellipse(drawX + drawW * 0.44, drawY + drawH * 0.62, drawW * 0.14, drawH * 0.07, -0.45, 0, Math.PI * 2);
        c.fill();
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
        const chance = plot.buildingType === 'mill' ? 0.12 : 0.045;
        if (Math.random() < chance * speedMult) {
          if (plot.buildingType === 'mill') {
            puffs.push({
              plotIndex: plot.index,
              xOff: Math.random() < 0.5 ? 0.51 : 0.56,
              yOff: 0.22,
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
      c.fillStyle = p.color;
      c.beginPath();
      c.arc(x, y, Math.max(1.5, r), 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }

  function drawTreeCluster(c: CanvasRenderingContext2D, gx: number, gy: number, scale: number): void {
    const img = spriteCache.tree_cluster;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const pos = toScreen(gx, gy);
    const size = Math.round(transform.u * 1.12 * scale);
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'medium';
    c.drawImage(img, Math.round(pos.x - size * 0.5), Math.round(pos.y - size * 0.82), size, size);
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

      // Decay tier-up flash timers
      for (let i = 0; i < currentState.plots.length; i++) {
        const tNow = currentState.plots[i].buildingType ? getBuildingVisualTier(currentState.plots[i].level) : 0;
        if (lastTiers[i] !== undefined && tNow > lastTiers[i] && lastTiers[i] > 0) {
          tierFlashTimers[i] = 1.6;
        }
        lastTiers[i] = tNow;
        if ((tierFlashTimers[i] ?? 0) > 0) {
          tierFlashTimers[i] = Math.max(0, tierFlashTimers[i] - dt * 1.1);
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
