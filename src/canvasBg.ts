interface NodePt {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
}

export function startBackgroundCanvas(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  let width = 0;
  let height = 0;
  let rafId = 0;
  let t = 0;

  const palette = ['#06b6d4', '#10b981', '#f59e0b', '#38bdf8'];
  const nodes: NodePt[] = Array.from({ length: 24 }, (_, i) => ({
    x: ((i * 173) % 1000) / 1000,
    y: ((i * 293) % 1000) / 1000,
    vx: (((i % 5) - 2) * 0.004 + 0.002) * (i % 2 === 0 ? 1 : -1),
    vy: (((i % 3) - 1) * 0.003 + 0.002) * (i % 3 === 0 ? -1 : 1),
    color: palette[i % palette.length],
  }));

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();
  window.addEventListener('resize', resize);

  const draw = () => {
    t += 0.016;
    ctx.clearRect(0, 0, width, height);

    // Subtle dark corporate grid
    const grid = 48;
    ctx.strokeStyle = 'rgba(36, 53, 84, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < width; x += grid) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 0; y < height; y += grid) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Update & draw supply-chain network nodes
    for (const n of nodes) {
      n.x = (n.x + n.vx * 0.016 + 1) % 1;
      n.y = (n.y + n.vy * 0.016 + 1) % 1;
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const ax = a.x * width;
      const ay = a.y * height;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const bx = b.x * width;
        const by = b.y * height;
        const dist = Math.hypot(ax - bx, ay - by);
        if (dist < 170) {
          const alpha = (1 - dist / 170) * 0.16;
          ctx.strokeStyle = `rgba(6, 182, 212, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
      ctx.fillStyle = a.color;
      ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 2 + i);
      ctx.beginPath();
      ctx.arc(ax, ay, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    rafId = requestAnimationFrame(draw);
  };

  rafId = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
  };
}
