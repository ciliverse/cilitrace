import { avg, category, jitter, placeNames, statusOf, statusText, timeOf } from "./route.ts";
import type { Lane } from "./types.ts";
import { strings, type Language } from "./i18n.ts";
import { ipCredits, mapCredit, traceSources } from "./provenance.ts";

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function header(lane: Lane, lang: Language, withTarget = true) {
  const proto = lane.protocol.toUpperCase() + (lane.port ? ":" + lane.port : "");
  return [
    withTarget && lane.target,
    lane.resolvedIp,
    proto,
    statusText(lane, lang),
    timeOf(lane.createdAt, true, lang),
  ]
    .filter(Boolean)
    .join("  ·  ");
}

export function traceText(lane: Lane, lang: Language = "zh") {
  const t = strings[lang];
  const lines = lane.hops.map((h) => {
    const kind = statusOf(h, lane.locations);
    const status = t[kind];
    const { country, city } = placeNames(h.place, lang);
    const ttl = String(h.ttl).padStart(2);
    if (h.timeout) return ttl + "  *";
    const rtt =
      h.rtts.length > 6
        ? lang === "en"
          ? `Avg ${avg(h)?.toFixed(1)} ms (last ${h.rtts.length} replies)`
          : `平均 ${avg(h)?.toFixed(1)} ms（最近 ${h.rtts.length} 次）`
        : h.rtts.map((n) => n.toFixed(1) + " ms").join("  ");
    const location = kind === "mapped" ? [country, city].filter(Boolean).join(" ") : status;
    return [
      ttl,
      h.responders?.join(", ") || h.ip,
      h.hostname,
      rtt,
      t.repliesOf(h.recv, h.sent),
      location,
      h.place?.asn,
      h.place?.org,
      h.note,
    ]
      .filter(Boolean)
      .join("  ");
  });
  return [
    "CiliTrace",
    header(lane, lang),
    lane.continuous
      ? `${t.mtr} · ${lane.summary?.rounds ? t.round(lane.summary.rounds) : t.monitoring}`
      : "",
    ...lines,
    "",
    ...ipCredits(traceSources(lane), lang),
  ].join("\n");
}

function field(value: unknown) {
  const raw = String(value ?? "");
  // 主机名、组织和地址库文本由外部提供。避免电子表格把它们当作公式执行。
  const safe = typeof value === "string" && /^[\s\x00-\x1f]*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function traceCsv(lane: Lane, lang: Language = "zh") {
  const t = strings[lang];
  const sources = traceSources(lane);
  const credit = ipCredits(sources, lang).join(" / ");
  const rows: unknown[][] = [
    lang === "en"
      ? [
          "Target",
          "Resolved IP",
          "Protocol",
          "Port",
          "Time",
          "TTL",
          "IP",
          "Other responding IPs",
          "Hostname",
          "Sent",
          "Replies",
          "Avg RTT (ms)",
          "Jitter (ms)",
          "Location status",
          sources?.simulated ? "Sample country" : "Database country",
          sources?.simulated ? "Sample city" : "Database city",
          "Map latitude",
          "Map longitude",
          "ASN",
          "Network",
          "Flag",
          "IP data sources",
        ]
      : [
          "目标",
          "解析 IP",
          "协议",
          "端口",
          "时间",
          "TTL",
          "IP",
          "其他回应地址",
          "主机名",
          "发送",
          "回应",
          "平均 RTT (ms)",
          "抖动 (ms)",
          "定位状态",
          sources?.simulated ? "模拟国家" : "地址库国家",
          sources?.simulated ? "模拟城市" : "地址库城市",
          "地图纬度",
          "地图经度",
          "ASN",
          "网络",
          "标记",
          "IP 数据来源",
        ],
  ];
  for (const h of lane.hops) {
    const status = statusOf(h, lane.locations);
    const { country, city } = placeNames(h.place, lang);
    const mapped = category(status) === "mapped";
    rows.push([
      lane.target,
      lane.resolvedIp,
      lane.protocol,
      lane.port,
      lane.createdAt,
      h.ttl,
      h.ip,
      h.responders?.filter((v) => v !== h.ip).join(" "),
      h.hostname,
      h.sent,
      h.recv,
      avg(h)?.toFixed(3),
      jitter(h)?.toFixed(3),
      t[status],
      country,
      city,
      mapped ? h.place?.lat : "",
      mapped ? h.place?.lon : "",
      h.place?.asn,
      h.place?.org,
      h.note,
      credit,
    ]);
  }
  return "\ufeff" + rows.map((row) => row.map(field).join(",")).join("\r\n");
}

function save(lane: Lane, blob: Blob, extension: string) {
  const link = document.createElement("a");
  const prefix = traceSources(lane)?.simulated ? "cilitrace-demo" : "cilitrace";
  link.download = `${prefix}-${lane.target.replace(/[^a-z0-9._-]/gi, "_")}-${lane.protocol}-${lane.id.slice(0, 6)}.${extension}`;
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function traceJson(lane: Lane, lang: Language = "zh") {
  // Keep original fields and measurements for programmatic use.
  return JSON.stringify({ ...lane, attribution: ipCredits(traceSources(lane), lang) }, null, 2);
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/ +/)) {
    const next = line ? line + " " + word : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = "";
    }
    if (ctx.measureText(word).width > width) {
      for (const char of word) {
        if (ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    } else line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

export async function download(lane: Lane, kind: "png" | "json" | "csv", lang: Language = "zh") {
  if (kind === "csv")
    return save(lane, new Blob([traceCsv(lane, lang)], { type: "text/csv;charset=utf-8" }), kind);
  if (kind === "json")
    return save(lane, new Blob([traceJson(lane, lang)], { type: "application/json" }), kind);
  const t = strings[lang];
  const map = document.querySelector<HTMLCanvasElement>(".map-renderer canvas[data-ready=true]");
  if (!map || !map.clientWidth || !map.width) throw Error(t.preparingMap);
  const out = document.createElement("canvas");
  const ratio = map.width / map.clientWidth;
  const h = map.height / ratio,
    w = map.clientWidth;
  const ctx = out.getContext("2d")!;
  const rows: { text: string; font: string; color: string; y: number }[] = [];
  let y = h + 7;
  function add(text: string, font: string, color: string, height: number) {
    ctx.font = font;
    for (const line of wrap(ctx, text, w - 30)) rows.push({ text: line, font, color, y: (y += height) });
  }
  const view = map.dataset.view === "globe" ? t.globe : t.flat;
  add("CiliTrace · " + lane.target, "600 14px sans-serif", "#eef5ff", 19);
  add(header(lane, lang, false), "12px sans-serif", "#bed3ee", 18);
  y += 6;
  for (const line of [view + " · " + mapCredit, ...ipCredits(traceSources(lane), lang)]) {
    add(line, "11px sans-serif", "#a7bfde", 15);
  }
  out.width = map.width;
  out.height = Math.ceil(ratio * (y + 15));
  ctx.fillStyle = "#101c30";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(map, 0, 0);
  ctx.scale(ratio, ratio);
  for (const row of rows) {
    ctx.font = row.font;
    ctx.fillStyle = row.color;
    ctx.fillText(row.text, 15, row.y);
  }
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
  if (!blob) throw Error(t.imageFailed);
  save(lane, blob, kind);
}
