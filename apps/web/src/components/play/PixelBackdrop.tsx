import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { pixel } from './skin';

export const BACKDROPS = ['stars', 'city', 'hills'] as const;
export type Backdrop = (typeof BACKDROPS)[number];
const KEY = 'thegrave:lobby-backdrop';

const Ctx = createContext<{ backdrop: Backdrop; set: (b: Backdrop) => void }>({
  backdrop: 'city',
  set: () => undefined,
});
export const useBackdrop = () => useContext(Ctx);

export function BackdropProvider({ children }: { children: ReactNode }) {
  const [backdrop, setBackdrop] = useState<Backdrop>(() => {
    try {
      const v = localStorage.getItem(KEY);
      return BACKDROPS.find((b) => b === v) ?? 'city';
    } catch {
      return 'city';
    }
  });
  const set = (b: Backdrop) => {
    setBackdrop(b);
    try {
      localStorage.setItem(KEY, b);
    } catch {
      /* the choice just isn't remembered */
    }
  };
  return <Ctx.Provider value={{ backdrop, set }}>{children}</Ctx.Provider>;
}

/** Small seeded generator so every render draws the same scene. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const COLORS = ['#ffd23f', '#ff6bd6', '#7cf0ff', '#ffffff', '#3ddc84'];
const W = 160;
const H = 90;

type Rect = { x: number; y: number; w: number; h: number; c: string; o?: number };

function stars(): Rect[] {
  const r = rng(7);
  const out: Rect[] = [];
  for (let i = 0; i < 70; i++)
    out.push({
      x: Math.floor(r() * W),
      y: Math.floor(r() * (H - 25)),
      w: 1,
      h: 1,
      c: COLORS[Math.floor(r() * COLORS.length)]!,
      o: 0.4 + r() * 0.6,
    });
  // A few four-point sparkles.
  for (let i = 0; i < 6; i++) {
    const x = 6 + Math.floor(r() * (W - 12));
    const y = 4 + Math.floor(r() * 40);
    const c = COLORS[Math.floor(r() * 3)]!;
    out.push({ x, y: y - 1, w: 1, h: 3, c }, { x: x - 1, y, w: 3, h: 1, c });
  }
  return out;
}

function moon(): Rect[] {
  const out: Rect[] = [];
  const cx = 134;
  const cy = 16;
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++)
      if (x * x + y * y <= 36) {
        const shade = (x - 2) ** 2 + (y + 1) ** 2 <= 30 ? '#fff4c2' : '#e8b84a';
        out.push({ x: cx + x, y: cy + y, w: 1, h: 1, c: shade });
      }
  return out;
}

function city(): Rect[] {
  const r = rng(21);
  const out: Rect[] = [];
  let x = 0;
  while (x < W) {
    const w = 6 + Math.floor(r() * 8);
    const h = 10 + Math.floor(r() * 26);
    out.push({ x, y: H - h, w, h, c: '#0f0b24' }, { x, y: H - h, w, h: 1, c: '#2a2062' });
    for (let wy = H - h + 3; wy < H - 2; wy += 3)
      for (let wx = x + 1; wx < x + w - 1; wx += 2)
        if (r() > 0.62) out.push({ x: wx, y: wy, w: 1, h: 1, c: COLORS[Math.floor(r() * 3)]! });
    x += w;
  }
  return out;
}

function hills(): Rect[] {
  const out: Rect[] = [];
  const layer = (
    base: number,
    amp: number,
    freq: number,
    phase: number,
    c: string,
    cap: string,
  ) => {
    for (let x = 0; x < W; x++) {
      const top = Math.round(H - base - amp * (Math.sin(x * freq + phase) * 0.5 + 0.5));
      const q = top - (top % 2);
      out.push({ x, y: q, w: 1, h: H - q, c }, { x, y: q, w: 1, h: 1, c: cap });
    }
  };
  layer(30, 16, 0.07, 1, '#120d2b', '#3a2f85');
  layer(16, 10, 0.12, 4, '#0b0818', '#6b4fd6');
  return out;
}

function clouds(): Rect[] {
  const r = rng(3);
  const out: Rect[] = [];
  for (let i = 0; i < 5; i++) {
    const x = Math.floor(r() * (W - 20));
    const y = 8 + Math.floor(r() * 36);
    out.push(
      { x: x + 3, y, w: 8, h: 2, c: '#2a2062', o: 0.55 },
      { x, y: y + 2, w: 14, h: 2, c: '#2a2062', o: 0.55 },
    );
  }
  return out;
}

/**
 * The lobby's backdrop: black with pixel-art scenery, drawn crisp from rects. Each option keeps the middle of
 * the page dark so panels and the wheel sit on black, with the scenery at the edges and bottom.
 */
export function PixelBackdrop() {
  const { backdrop } = useBackdrop();
  const rects = useMemo(
    () => ({
      stars: [...stars(), ...moon()],
      city: [...stars().slice(0, 40), ...moon(), ...city()],
      hills: [...stars().slice(0, 50), ...clouds(), ...hills()],
    }),
    [],
  );
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden bg-[#05040c]">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMax slice"
        shapeRendering="crispEdges"
        className="absolute inset-0 h-full w-full"
      >
        {rects[backdrop].map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} fill={p.c} opacity={p.o} />
        ))}
      </svg>
      {/* Keep the working area dark. */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_55%_65%_at_50%_45%,rgb(5_4_12/0.85),transparent_75%)]" />
    </div>
  );
}

/** Pick the backdrop. */
export function BackdropSwitch() {
  const { backdrop, set } = useBackdrop();
  return (
    <div role="radiogroup" aria-label="Backdrop" className="mt-2 flex flex-col gap-1.5 px-1 pt-3">
      <span className={`${pixel.label} text-[10px] uppercase tracking-[0.25em]`}>Backdrop</span>
      <div className="flex gap-1">
        {BACKDROPS.map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={backdrop === b}
            onClick={() => set(b)}
            className={`${pixel.chip(backdrop === b)} flex-1 justify-center px-1 capitalize`}
          >
            {b}
          </button>
        ))}
      </div>
    </div>
  );
}
