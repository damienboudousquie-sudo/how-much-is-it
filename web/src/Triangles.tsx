import { useEffect, useRef } from "react";

/**
 * osu!-style background: pink triangles rising slowly, bigger ones closer and fainter.
 * Draws at 40 fps at most and stops while the tab is hidden. It keeps moving even
 * when the system asks for reduced motion: the motion is slow, in the background,
 * and the site owner wants it visible.
 */

const COLORS = ["255, 102, 170", "255, 143, 196", "214, 92, 255", "255, 74, 140"];
// 40 fps keeps the faster motion smooth while staying light.
const FRAME_MS = 1000 / 40;

interface Triangle {
  x: number;
  y: number;
  size: number;
  speed: number;
  drift: number;
  phase: number;
  outline: boolean;
  /** Drawn around its own centre, once: a frame only moves it. */
  shape: Path2D;
  paint: string | CanvasGradient;
}

function shapeOf(size: number): Path2D {
  const half = size / 2;
  const height = size * 0.866;
  const path = new Path2D();
  path.moveTo(0, -height / 2);
  path.lineTo(half, height / 2);
  path.lineTo(-half, height / 2);
  path.closePath();
  return path;
}

function paintOf(ctx: CanvasRenderingContext2D, size: number, outline: boolean): string | CanvasGradient {
  const alpha = 0.06 + Math.random() * 0.12;
  const color = COLORS[Math.floor(Math.random() * COLORS.length)]!;
  if (outline) return `rgba(${color}, ${Math.min(0.7, alpha * 2.6)})`;
  const half = (size * 0.866) / 2;
  const gradient = ctx.createLinearGradient(0, -half, 0, half);
  gradient.addColorStop(0, `rgba(${color}, ${Math.min(0.55, alpha * 2.1)})`);
  gradient.addColorStop(1, `rgba(${color}, ${alpha * 0.2})`);
  return gradient;
}

function spawn(ctx: CanvasRenderingContext2D, width: number, height: number, anywhere: boolean): Triangle {
  const depth = Math.random();
  const size = 18 + depth * depth * 170;
  const outline = Math.random() < 0.35;
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * (height + size) : height + size,
    size,
    // Small triangles feel far away: slower and a little dimmer.
    speed: (22 + depth * 48 + Math.random() * 10) / 3,
    drift: 8 + Math.random() * 14,
    phase: Math.random() * Math.PI * 2,
    outline,
    shape: shapeOf(size),
    paint: paintOf(ctx, size, outline),
  };
}

export function Triangles() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let items: Triangle[] = [];
    let frame = 0;
    let last = 0;

    const render = (time: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.lineWidth = 1.5;
      for (const item of items) {
        const x = item.x + Math.sin(time / 7500 + item.phase) * item.drift;
        ctx.setTransform(dpr, 0, 0, dpr, x * dpr, item.y * dpr);
        if (item.outline) {
          ctx.strokeStyle = item.paint;
          ctx.stroke(item.shape);
        } else {
          ctx.fillStyle = item.paint;
          ctx.fill(item.shape);
        }
      }
    };

    const resize = () => {
      // A phone's address bar comes and goes at every scroll: the picture is already tall enough.
      const spare = height - window.innerHeight;
      if (window.innerWidth === width && spare >= 0 && spare < 160) return;
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.height = `${height}px`;
      const count = Math.min(60, Math.round((width * height) / 26000));
      while (items.length < count) items.push(spawn(ctx, width, height, true));
      items = items.slice(0, count);
      render(performance.now());
    };

    const tick = (time: number) => {
      frame = window.requestAnimationFrame(tick);
      if (time - last < FRAME_MS) return;
      const step = Math.min(0.1, (time - (last || time)) / 1000);
      last = time;
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index]!;
        item.y -= item.speed * step;
        if (item.y < -item.size) items[index] = spawn(ctx, width, height, false);
      }
      render(time);
    };

    const start = () => {
      if (frame) return;
      last = 0;
      frame = window.requestAnimationFrame(tick);
    };
    const stop = () => {
      window.cancelAnimationFrame(frame);
      frame = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="triangles" aria-hidden="true" />;
}
