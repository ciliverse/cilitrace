import { inverseY, mercator, project, rad, wrap, type Camera, type Size, type View } from "./projection.ts";
import type { Language } from "./i18n.ts";

type Context = CanvasRenderingContext2D;
type City = [rank: number, lon: number, lat: number, zh: string, en: string];
const tiles = new Map<string, Promise<Path2D>>();
const extent = 16384;

// 缓存已解码的路径。空海域也有一个长度为零的切片。
function tile(key: string) {
  let value = tiles.get(key);
  if (!value) {
    value = fetch(`/assets/atlas/${key}.path`)
      .then(async (response) => {
        if (!response.ok) throw Error("底图加载失败");
        const text = await response.text();
        if (text && text[0] !== "M") throw Error("底图格式错误");
        return new Path2D(text);
      })
      .catch((err) => {
        tiles.delete(key);
        throw err;
      });
    if (tiles.size >= 40) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, value);
  }
  return value;
}

function visibleTiles(cam: Camera, { w, h }: Size) {
  const level = cam.scale < 2300 ? 0 : cam.scale < 11000 ? 2 : 4;
  const n = 2 ** level;
  const size = cam.scale / n;
  const left = w / 2 - cam.scale * (0.5 + cam.lon / 360);
  const top = h / 2 - cam.scale * mercator(cam.lat);
  const output = [];
  for (let x = Math.floor(-left / size); x < (w - left) / size; x++) {
    for (let y = Math.max(0, Math.floor(-top / size)); y < Math.min(n, (h - top) / size); y++) {
      const key = `${level}-${((x % n) + n) % n}-${y}`;
      output.push({ path: tile(key), x: left + x * size, y: top + y * size, size });
    }
  }
  return output;
}

function grid(ctx: Context, cam: Camera, { w, h }: Size) {
  const span = (w * 360) / cam.scale;
  const delta =
    [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 45, 60, 90].find((d) => (d * cam.scale) / 360 >= 76) ??
    90;
  const label = (n: number) => Math.round(n * 100) / 100;
  ctx.save();
  ctx.fillStyle = "#7994b1";
  ctx.strokeStyle = "#94c7ff1c";
  ctx.lineWidth = 0.7;
  ctx.font = "10px ui-monospace, monospace";
  ctx.beginPath();
  for (let lon = Math.ceil((cam.lon - span / 2) / delta) * delta; lon < cam.lon + span / 2; lon += delta) {
    const x = Math.round(w / 2 + ((lon - cam.lon) * cam.scale) / 360) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    const n = label(wrap(lon));
    if (x > 24 && x < w - 52) ctx.fillText(Math.abs(n) + "°" + (n < 0 ? "W" : "E"), x + 5, 15);
  }
  const north = Math.min(85, inverseY(mercator(cam.lat) - h / 2 / cam.scale));
  const south = Math.max(-85, inverseY(mercator(cam.lat) + h / 2 / cam.scale));
  for (let lat = Math.ceil(south / delta) * delta; lat < north; lat += delta) {
    const y = Math.round(h / 2 + (mercator(lat) - mercator(cam.lat)) * cam.scale) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    if (y > 36 && y < h - 42)
      ctx.fillText(Math.abs(label(lat)) + "°" + (label(lat) < 0 ? "S" : "N"), 10, y - 6);
  }
  ctx.stroke();
  ctx.restore();
}

function scaleBar(ctx: Context, cam: Camera, h: number) {
  const kmPerPixel = (40075 * Math.cos(cam.lat * rad)) / cam.scale;
  const power = 10 ** Math.floor(Math.log10(kmPerPixel * 86));
  const km = [5, 2, 1].map((v) => v * power).find((v) => v / kmPerPixel <= 86) ?? power;
  const x = 17,
    y = h - 17,
    end = x + km / kmPerPixel;
  ctx.strokeStyle = "#a2bcd3";
  ctx.fillStyle = "#bed3e6";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x, y - 4);
  ctx.lineTo(x, y);
  ctx.lineTo(end, y);
  ctx.lineTo(end, y - 4);
  ctx.stroke();
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillText(km >= 1 ? km + " km" : Math.round(km * 1000) + " m", x, y - 8);
}

async function drawFlat(ctx: Context, cam: Camera, size: Size, valid: () => boolean) {
  const items = visibleTiles(cam, size);
  const paths = await Promise.all(items.map((t) => t.path));
  if (!valid()) return;
  for (const [i, t] of items.entries()) {
    const ratio = t.size / extent;
    ctx.save();
    ctx.beginPath();
    ctx.rect(t.x, t.y, t.size + 0.4, t.size + 0.4);
    ctx.clip();
    ctx.translate(t.x, t.y);
    ctx.scale(ratio, ratio);
    ctx.fillStyle = "#203754";
    ctx.fill(paths[i]);
    ctx.lineWidth = 1 / ratio;
    ctx.strokeStyle = "#507196";
    ctx.lineJoin = "round";
    ctx.stroke(paths[i]);
    ctx.restore();
  }
  grid(ctx, cam, size);
  scaleBar(ctx, cam, size.h);
}

export async function drawBase(ctx: Context, cam: Camera, size: Size, view: View, valid: () => boolean) {
  const { w, h } = size;
  const sky = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.65);
  sky.addColorStop(0, view === "flat" ? "#112440" : "#10223d");
  sky.addColorStop(1, view === "flat" ? "#0c192e" : "#0b1322");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  if (view === "globe") {
    const { drawGlobe } = await import("./Globe");
    await drawGlobe(ctx, cam, size, valid);
  } else {
    await drawFlat(ctx, cam, size, valid);
  }
}

export type Box = { x: number; y: number; w: number; h: number };
export function overlaps(a: Box, b: Box, gap = 0) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

export async function loadCities() {
  return (await import("./cities.json")).default as City[];
}

export function drawCities(
  ctx: Context,
  cities: City[],
  cam: Camera,
  size: Size,
  view: View,
  occupied: Box[],
  lang: Language,
) {
  const { w, h } = size;
  const scale = view === "flat" ? cam.scale : cam.scale * Math.PI * 2;
  const maxRank = scale < 1500 ? 0 : scale < 3000 ? 1 : scale < 6000 ? 3 : scale < 12000 ? 4 : 6;
  const filled = [...occupied];
  ctx.save();
  ctx.font = '12px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const [rank, lon, lat, zh, en] of cities) {
    const name = lang === "en" ? en : zh;
    if (rank > maxRank) break;
    const xy = project({ lon, lat }, cam, size, view);
    if (!xy) continue;
    const { x, y } = xy;
    if (x < 20 || x > w - 35 || y < 25 || y > h - 35) continue;
    const box = { x: x - 3, y: y - 9, w: 13 + ctx.measureText(name).width, h: 18 };
    if (box.x + box.w > w - 12 || filled.some((b) => overlaps(b, box, 16))) continue;
    if (view === "globe" && Math.hypot(Math.abs(x - w / 2) + box.w, y - h / 2) > cam.scale * 0.95) continue;
    filled.push(box);
    ctx.fillStyle = "#91aecb";
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#0f1c2fa3";
    ctx.lineWidth = 3;
    ctx.strokeText(name, x + 7, y);
    ctx.fillStyle = "#afc3da";
    ctx.fillText(name, x + 7, y);
  }
  ctx.restore();
}
