import type { Point, Stop } from "./route.ts";

export type View = "flat" | "globe";
export type XY = { x: number; y: number };
export type Size = { w: number; h: number };
export type Camera = Point & { scale: number };

export const rad = Math.PI / 180;
export const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
export const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;
export const mercator = (lat: number) =>
  0.5 - Math.asinh(Math.tan(clamp(lat, -85.05112878, 85.05112878) * rad)) / (2 * Math.PI);
export const inverseY = (y: number) => Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI)) / rad;

export function project(p: Point, cam: Camera, { w, h }: Size, view: View): XY | null {
  const delta = wrap(p.lon - cam.lon);
  if (view === "flat") {
    return {
      x: w / 2 + (delta / 360) * cam.scale,
      y: h / 2 + (mercator(p.lat) - mercator(cam.lat)) * cam.scale,
    };
  }
  // 正射投影。背面标签和地物按完全相同的地平线裁切。
  const a = p.lat * rad,
    b = cam.lat * rad,
    d = delta * rad;
  const cos = Math.cos(a) * Math.cos(d);
  if (Math.sin(a) * Math.sin(b) + cos * Math.cos(b) <= 0) return null;
  return {
    x: w / 2 + cam.scale * Math.cos(a) * Math.sin(d),
    y: h / 2 - cam.scale * (Math.cos(b) * Math.sin(a) - Math.sin(b) * cos),
  };
}

// 在圆上去掉最长空白弧，避免 179°E 到 179°W 的视野横穿整个世界。
export function longitudeSpan(points: Point[]) {
  const xs = points.map((p) => wrap(p.lon)).sort((a, b) => a - b);
  let gap = -1,
    start = 0;
  for (let i = 0; i < xs.length; i++) {
    const next = xs[i + 1] ?? xs[0] + 360;
    if (next - xs[i] > gap) {
      gap = next - xs[i];
      start = next;
    }
  }
  return { lon: wrap(start + (360 - gap) / 2), span: 360 - gap };
}

export function fit(stops: Stop[], { w, h }: Size, view: View): Camera {
  const globeR = Math.min(w, h) * 0.452;
  if (!stops.length) {
    return view === "globe" ? { lat: 23, lon: 108, scale: globeR } : { lat: 23, lon: 12, scale: w };
  }
  const { lon, span } = longitudeSpan(stops);
  const ys = stops.map((p) => mercator(p.lat));
  const y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  const lat = inverseY((y0 + y1) / 2);
  if (view === "globe") return { lat, lon, scale: globeR };
  const minWidth = stops.length === 1 ? 7 : clamp(w / 640, 0.42, 1.2);
  const scale = Math.min((w * 360) / minWidth, (w * 0.64 * 360) / span, (h * 0.55) / (y1 - y0));
  return { lat, lon, scale: Math.max(w, scale) };
}

export function move(from: Camera, dx: number, dy: number, view: View): Camera {
  const k = view === "globe" ? 1 / rad : 360;
  const lon = wrap(from.lon - (k * dx) / from.scale);
  const lat =
    view === "globe"
      ? clamp(from.lat + (k * dy) / from.scale, -90, 90)
      : inverseY(clamp(mercator(from.lat) - dy / from.scale, 0, 1));
  return { ...from, lat, lon };
}

export function zoom(from: Camera, factor: number, view: View, size: Size, at?: XY): Camera {
  const { w, h } = size,
    min = Math.min(w, h);
  const scale =
    view === "globe"
      ? clamp(from.scale * factor, min * 0.26, min * 4)
      : clamp(from.scale * factor, w, w * 1800);
  if (view === "globe" || !at) return { ...from, scale };
  // 缩放后焦点相对中心的偏移随比例放大，反向平移画布使其回到原像素。
  const k = 1 - scale / from.scale;
  return move({ ...from, scale }, (at.x - w / 2) * k, (at.y - h / 2) * k, view);
}

export function coords({ lat, lon }: Point) {
  return `${Math.abs(lat).toFixed(4)}°${lat < 0 ? "S" : "N"}  ${Math.abs(lon).toFixed(4)}°${lon < 0 ? "W" : "E"}`;
}
