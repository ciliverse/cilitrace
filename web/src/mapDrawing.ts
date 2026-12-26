import { strings, type Language } from "./i18n.ts";
import { geoDistance, geoInterpolate } from "d3-geo";
import { overlaps, type Box } from "./basemap.ts";
import { project, type Camera, type Size, type View, type XY } from "./projection.ts";
import { ttlLabel, type Link, type Route, type Stop } from "./route.ts";

export type Marker = XY & {
  ttls: number[];
  title: string;
  label?: Box;
  end: boolean;
  points: Stop[];
};

export function layout(
  ctx: CanvasRenderingContext2D,
  route: Route,
  cam: Camera,
  size: Size,
  view: View,
  selected?: number,
  lang: Language = "zh",
) {
  const t = strings[lang];
  const { w, h } = size;
  const groups: Marker[] = [];
  for (const stop of route.stops) {
    const xy = project(stop, cam, size, view);
    if (!xy || xy.x < 0 || xy.x > w || xy.y < 0 || xy.y > h) continue;
    // 仅共享点击标签。每个原始点、每条连线都仍按真实投影绘制。
    const near = groups.find((m) => Math.hypot(m.x - xy.x, m.y - xy.y) < 16);
    if (near) {
      near.points.push(stop);
      near.ttls.push(...stop.ttls);
      near.ttls.sort((a, b) => a - b);
      near.end ||= stop.target;
    } else {
      groups.push({ ...xy, ttls: [...stop.ttls], title: "", end: stop.target, points: [stop] });
    }
  }
  const occupied: Box[] = [
    { x: w - 56, y: h - 157, w: 56, h: 157 },
    ...(view === "flat" ? [{ x: 0, y: h - 45, w: 112, h: 45 }] : []),
    ...groups.map(({ x, y }) => ({ x: x - 11, y: y - 11, w: 22, h: 22 })),
  ];
  const priority = (a: Marker) => (a.ttls.includes(selected ?? -1) ? 2 : a.end ? 1 : 0);
  groups.sort((a, b) => priority(b) - priority(a));
  ctx.font = '600 12px "Segoe UI","Microsoft YaHei",sans-serif';
  for (const marker of groups) {
    const { x, y, points, ttls } = marker;
    const focused = points.find((p) => p.ttls.includes(selected ?? -1));
    const primary = focused ?? points.find((p) => p.target) ?? points[0];
    const range = ttlLabel(ttls);
    const prefix = (range.length > 13 ? t.hops(ttls.length) : "#" + range) + "   ";
    let text = primary.label;
    if (points.length > 1) {
      const names = points.map((p) => p.label).join(" / ");
      text =
        !focused && points.length === 2 && ctx.measureText(prefix + names).width < 170
          ? names
          : lang === "en"
            ? `${text} +${points.length - 1}`
            : `${text}等 ${points.length} 处`;
    } else if (primary.target) {
      text += " · " + t.destination;
    }
    marker.title = prefix + text;
    const width = Math.min(ctx.measureText(marker.title).width + 24, 196, w - 28);
    const height = 31;
    let nearest: Marker | undefined;
    let minDistance = Infinity;
    for (const m of groups) {
      if (m === marker) continue;
      const distance = (x - m.x) ** 2 + (y - m.y) ** 2;
      if (distance < minDistance) {
        nearest = m;
        minDistance = distance;
      }
    }
    const dy = nearest && Math.abs(nearest.y - y) < 90 ? (nearest.y >= y ? -1 : 1) : y < h * 0.3 ? 1 : -1;
    const dx = x > w * 0.5 ? -1 : 1;
    const offsets = [
      [0, dy],
      [dx, dy],
      [-dx, dy],
      [dx, 0],
      [-dx, 0],
      [0, -dy],
      [dx, -dy],
      [-dx, -dy],
      [dx, 0, 20],
      [-dx, 0, 20],
      [0, dy, 20],
      [0, -dy, 20],
    ];
    for (const [a, b, extra = 0] of offsets) {
      const top = Math.max(9, Math.min(h - 10 - height, y + b * (height / 2 + 26 + extra) - height / 2));
      const right = top + height > h - 160 ? w - 60 : w - 7;
      const box = {
        x: Math.max(7, Math.min(right - width, x + a * (width / 2 + 22 + extra) - width / 2)),
        y: top,
        w: width,
        h: height,
      };
      if (w < 60 || h < 50 || occupied.some((o) => overlaps(box, o, 3))) continue;
      marker.label = box;
      occupied.push(box);
      break;
    }
  }
  return { groups, occupied };
}

export function drawLinks(
  ctx: CanvasRenderingContext2D,
  links: Link[],
  cam: Camera,
  size: Size,
  view: View,
) {
  ctx.save();
  ctx.lineCap = "round";
  for (const { a, b, dashed } of links) {
    const arc = geoInterpolate([a.lon, a.lat], [b.lon, b.lat]);
    const steps = Math.max(2, Math.ceil(geoDistance([a.lon, a.lat], [b.lon, b.lat]) * 48));
    ctx.beginPath();
    let last: XY | null = null;
    for (let j = 0; j <= steps; j++) {
      const [lon, lat] = arc(j / steps);
      const p = project({ lon, lat }, cam, size, view);
      if (p) {
        if (!last || (view === "flat" && Math.abs(last.x - p.x) > cam.scale / 2)) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      last = p;
    }
    ctx.setLineDash(dashed ? [5, 6] : []);
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#3ee5cc29";
    ctx.stroke();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = dashed ? "#95d8e5" : "#47e5cc";
    ctx.stroke();
  }
  ctx.restore();
}

export function drawMarkers(
  ctx: CanvasRenderingContext2D,
  groups: Marker[],
  cam: Camera,
  size: Size,
  view: View,
  selected?: number,
) {
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.font = '600 12px "Segoe UI","Microsoft YaHei",sans-serif';
  const dot = (x: number, y: number, r: number, fill: string, outline?: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    if (outline) {
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  };
  for (const { x, y, points, label, title, end, ttls } of groups) {
    const active = selected != null && ttls.includes(selected);
    const color = active ? "#ffcc81" : end ? "#8bb5ff" : "#4ae7cc";
    if (label) {
      const { x: l, y: t, w, h } = label;
      const cx = l + w / 2,
        cy = t + h / 2;
      ctx.strokeStyle = color + "bc";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(l, t, w, h, 7);
      ctx.fillStyle = active ? "#352a22" : "#0b1b2ef7";
      ctx.shadowColor = "#01071090";
      ctx.shadowBlur = 9;
      ctx.shadowOffsetY = 3;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = color + "c4";
      ctx.stroke();
      ctx.fillStyle = active ? color : "#ecfaff";
      ctx.fillText(title, cx, cy + 0.5, w - 16);
    }
    const priority = (p: Stop) => (p.ttls.includes(selected ?? -1) ? 2 : p.target ? 1 : 0);
    // 共用标签时把终点和当前选中的点画在最上层。
    const ordered = points.length === 1 ? points : [...points].sort((a, b) => priority(a) - priority(b));
    for (const stop of ordered) {
      const p = project(stop, cam, size, view)!;
      const selectedPoint = stop.ttls.includes(selected ?? -1);
      const ink = selectedPoint ? "#ffcc81" : stop.target ? "#8bb5ff" : "#4ae7cc";
      const r = selectedPoint ? 7 : 5.8;
      dot(p.x, p.y, r + 7, ink + "25", ink + "70");
      dot(p.x, p.y, r, "#0d1930", ink);
      dot(p.x, p.y, r - 2.2, ink);
    }
  }
  ctx.restore();
}
