"use client";

import { useCallback, useEffect, useRef } from "react";
import { useReducedMotion } from "@/hooks/ui";

const W = 480;
const H = 400;
const CX = W / 2;
const CY = H / 2;
const N = 720;

export const SHAPES = ["Circle", "Square", "Flower"] as const;
type Shape = (typeof SHAPES)[number];
export type ParticleShape = Shape;

const homeCache = new Map<Shape, [number, number][]>();

type Dot = { hx: number; hy: number; x: number; y: number; vx: number; vy: number };
type Dimensions = { width: number; height: number; dpr: number };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function gridHomes(width: number, height: number): [number, number][] {
  const spacing = 38;
  const points: [number, number][] = [];
  for (let y = spacing / 2; y < height; y += spacing) {
    for (let x = spacing / 2; x < width; x += spacing) {
      points.push([x, y]);
    }
  }
  return points;
}

function outline(s: Shape): Path2D {
  const p = new Path2D();
  if (s === "Circle") p.arc(CX, CY, 150, 0, Math.PI * 2);
  else if (s === "Square") p.roundRect(CX - 140, CY - 140, 280, 280, 36);
  else {
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      const x = CX + Math.cos(a) * 104;
      const y = CY + 8 + Math.sin(a) * 104;
      p.moveTo(x + 60, y);
      p.arc(x, y, 60, 0, Math.PI * 2);
    }
    p.moveTo(CX + 58, CY + 8);
    p.arc(CX, CY + 8, 58, 0, Math.PI * 2);
  }
  return p;
}

function homes(s: Shape): [number, number][] {
  const cached = homeCache.get(s);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const context = canvas.getContext("2d");
  if (!context) return [];

  const path = outline(s);
  let area = 0;
  for (let y = 1; y < H; y += 2) {
    for (let x = 1; x < W; x += 2) {
      if (context.isPointInPath(path, x, y)) area += 4;
    }
  }

  const spacing = Math.sqrt((area / N) * (2 / Math.sqrt(3)));
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  const points: [number, number][] = [];
  for (let y = rowHeight / 2, row = 0; y < H; y += rowHeight, row++) {
    for (let x = spacing / 2 + (row % 2) * (spacing / 2); x < W; x += spacing) {
      if (context.isPointInPath(path, x, y)) points.push([x, y]);
    }
  }

  const result: [number, number][] = [];
  for (let index = 0; index < N; index++) {
    if (points.length) result.push(points[Math.floor((index * points.length) / N)]);
  }
  homeCache.set(s, result);
  return result;
}

const angle = (x: number, y: number) => Math.atan2(y - CY, x - CX);

export type ParticlesProps = {
  shape?: string;
  reach?: number;
  force?: number;
  grain?: string;
  fullScreen?: boolean;
};

export function Particles({
  shape = "Circle",
  reach = 80,
  force = 60,
  grain = "Fine",
  fullScreen = false,
}: ParticlesProps = {}) {
  const still = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dots = useRef<Dot[]>([]);
  const at = useRef<Shape>("Circle");
  const hand = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const dimensions = useRef<Dimensions>({ width: W, height: H, dpr: 1 });
  const knobs = useRef({ reach, force, grain, fullScreen });
  knobs.current = { reach, force, grain, fullScreen };

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const { width, height, dpr } = dimensions.current;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = getComputedStyle(canvas).color;

    const radius = knobs.current.grain === "Coarse"
      ? (knobs.current.fullScreen ? 1.7 : 2.7)
      : (knobs.current.fullScreen ? 1.15 : 1.9);

    context.beginPath();
    for (const dot of dots.current) {
      const speed = Math.hypot(dot.vx, dot.vy);
      if (speed < 0.3) {
        context.moveTo(dot.x + radius, dot.y);
        context.arc(dot.x, dot.y, radius, 0, Math.PI * 2);
      } else {
        const stretch = Math.min(2.6, 1 + speed * 0.12);
        const rotation = Math.atan2(dot.vy, dot.vx);
        context.moveTo(
          dot.x + Math.cos(rotation) * radius * stretch,
          dot.y + Math.sin(rotation) * radius * stretch,
        );
        context.ellipse(
          dot.x,
          dot.y,
          radius * stretch,
          radius / Math.sqrt(stretch),
          rotation,
          0,
          Math.PI * 2,
        );
      }
    }
    context.fill();
  }, []);

  const run = useCallback(() => {
    if (still) {
      draw();
      return;
    }
    if (raf.current) return;

    let previous = 0;
    const tick = (time: number) => {
      const deltaTime = previous
        ? clamp((time - previous) / 16.67, 0, 2.5)
        : 1;
      previous = time;

      const pointer = hand.current;
      const radius = clamp(knobs.current.reach, 30, 160);
      const strength = (clamp(knobs.current.force, 0, 100) / 100) * 11;
      let moving = false;

      for (const dot of dots.current) {
        if (pointer && strength > 0) {
          const dx = dot.x - pointer.x;
          const dy = dot.y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < radius && distance > 0.01) {
            const forceAtDistance = Math.pow(1 - distance / radius, 2) * strength;
            dot.vx += (dx / distance) * forceAtDistance * deltaTime;
            dot.vy += (dy / distance) * forceAtDistance * deltaTime;
            moving = true;
          }
        }

        dot.vx = (dot.vx + (dot.hx - dot.x) * 0.05 * deltaTime)
          * Math.pow(0.84, deltaTime);
        dot.vy = (dot.vy + (dot.hy - dot.y) * 0.05 * deltaTime)
          * Math.pow(0.84, deltaTime);
        dot.x += dot.vx * deltaTime;
        dot.y += dot.vy * deltaTime;

        if (
          Math.abs(dot.hx - dot.x) < 0.05
          && Math.abs(dot.hy - dot.y) < 0.05
          && Math.abs(dot.vx) < 0.02
          && Math.abs(dot.vy) < 0.02
        ) {
          dot.x = dot.hx;
          dot.y = dot.hy;
          dot.vx = 0;
          dot.vy = 0;
        } else {
          moving = true;
        }
      }

      draw();
      raf.current = moving ? requestAnimationFrame(tick) : 0;
    };

    raf.current = requestAnimationFrame(tick);
  }, [still, draw]);

  const become = useCallback((nextShape: Shape) => {
    at.current = nextShape;
    const { width, height } = dimensions.current;
    const nextHomes = knobs.current.fullScreen
      ? gridHomes(width, height)
      : homes(nextShape);
    const current = dots.current;

    if (!current.length || knobs.current.fullScreen) {
      dots.current = nextHomes.map(([x, y]) => ({
        hx: x,
        hy: y,
        x,
        y,
        vx: 0,
        vy: 0,
      }));
      return;
    }

    const currentOrder = current
      .map((dot, index) => [angle(dot.x, dot.y), index] as const)
      .sort((a, b) => a[0] - b[0]);
    const nextOrder = nextHomes
      .map((point, index) => [angle(point[0], point[1]), index] as const)
      .sort((a, b) => a[0] - b[0]);

    currentOrder.forEach(([, dotIndex], index) => {
      const home = nextHomes[nextOrder[index][1]];
      current[dotIndex].hx = home[0];
      current[dotIndex].hy = home[1];
      if (still) {
        current[dotIndex].x = home[0];
        current[dotIndex].y = home[1];
      }
    });
  }, [still]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const dpr = Math.min(fullScreen ? 1.5 : 2, window.devicePixelRatio || 1);
      const width = fullScreen ? Math.max(1, window.innerWidth) : W;
      const height = fullScreen ? Math.max(1, window.innerHeight) : H;

      dimensions.current = { width, height, dpr };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      become(at.current);
      draw();
      run();
    };

    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [fullScreen, become, draw, run]);

  useEffect(() => {
    const next = (SHAPES as readonly string[]).includes(shape)
      ? shape as Shape
      : "Circle";
    become(next);
    draw();
    run();
  }, [shape, become, draw, run]);

  useEffect(() => {
    draw();
  }, [grain, draw]);

  useEffect(() => {
    if (!still) return;
    hand.current = null;
    for (const dot of dots.current) {
      dot.x = dot.hx;
      dot.y = dot.hy;
      dot.vx = 0;
      dot.vy = 0;
    }
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    draw();
  }, [still, draw]);

  useEffect(() => {
    if (!fullScreen || still) return;

    const onPointerMove = (event: PointerEvent) => {
      hand.current = { x: event.clientX, y: event.clientY };
      run();
    };
    const onPointerLeave = () => {
      hand.current = null;
      run();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("blur", onPointerLeave);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
    };
  }, [fullScreen, still, run]);

  useEffect(() => {
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(draw);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [draw]);

  const where = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const { width, height } = dimensions.current;
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * width,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * height,
    };
  };

  if (fullScreen) {
    return (
      <div
        className="ptc pointer-events-none fixed inset-0 z-0"
        style={{ width: "100vw", maxWidth: "none", height: "100svh", margin: 0 }}
        aria-hidden="true"
      >
        <canvas
          ref={canvasRef}
          className="ptc-canvas"
          style={{
            width: "100%",
            height: "100%",
            aspectRatio: "auto",
            color: "rgba(255,255,255,0.22)",
            cursor: "default",
            borderRadius: 0,
          }}
        />
      </div>
    );
  }

  return (
    <div className="ptc">
      <canvas
        ref={canvasRef}
        className="ptc-canvas"
        style={{ width: "100%", height: "auto", aspectRatio: "480 / 400" }}
        role="button"
        tabIndex={0}
        aria-label="Interactive particle field. Move the pointer to repel dots; press Enter or Space to change the shape."
        onKeyDown={event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            become(SHAPES[(SHAPES.indexOf(at.current) + 1) % SHAPES.length]);
            draw();
            run();
          }
        }}
        onPointerMove={event => {
          if (still) return;
          hand.current = where(event);
          run();
        }}
        onPointerLeave={() => {
          hand.current = null;
          run();
        }}
        onPointerCancel={() => {
          hand.current = null;
          run();
        }}
        onPointerDown={event => {
          const point = where(event);
          if (!still) {
            const strength = 0.4 + (clamp(knobs.current.force, 0, 100) / 100) * 1.2;
            for (const dot of dots.current) {
              const dx = dot.x - point.x;
              const dy = dot.y - point.y;
              const distance = Math.hypot(dx, dy);
              if (distance > 200 || distance < 0.01) continue;
              const forceAtDistance = (1 - distance / 200) * 30 * strength;
              dot.vx += (dx / distance) * forceAtDistance;
              dot.vy += (dy / distance) * forceAtDistance;
            }
          }
          become(SHAPES[(SHAPES.indexOf(at.current) + 1) % SHAPES.length]);
          draw();
          run();
        }}
      />
    </div>
  );
}
