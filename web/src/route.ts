import { strings, locales, type Language } from "./i18n.ts";
import type {
  Hop,
  Jump,
  Lane,
  LocationStatus,
  Locations,
  Protocol,
  Trace,
  Summary,
  Place,
} from "./types.ts";

export type Status = LocationStatus | "silent" | "private" | "unknown";
export type Filter = "all" | "mapped" | "doubtful" | "silent" | "private" | "unknown" | "changed";

export function statusOf(h: Hop, locations: Locations): Status {
  if (h.timeout) return "silent";
  if (h.responders && h.responders.length > 1) return "multiple";
  if (h.private || h.place?.local) return "private";
  const status = locations[h.ttl]?.status;
  if (status && status !== "mapped") return status;
  const { lat, lon, located } = h.place ?? {};
  if (
    !located ||
    lat == null ||
    lon == null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (!lat && !lon)
  )
    return "unknown";
  return status === "mapped" ? "mapped" : "unknown";
}

export function category(s: Status) {
  if (s === "distance" || s === "hostname" || s === "multiple") return "doubtful";
  if (s === "reserved") return "unknown";
  return s;
}

export function locationNote(h: Hop, locations: Locations, lang: Language = "zh", simulated = false) {
  const { hint, fromTtl, distanceKm, budgetKm } = locations[h.ttl] ?? {};
  const t = strings[lang];
  switch (statusOf(h, locations)) {
    case "mapped":
      return simulated ? t.demoMapped : t.noteMapped;
    case "distance": {
      if (!fromTtl || !distanceKm || !budgetKm) return t.noteDistance;
      const distance = distanceKm.toLocaleString(locales[lang]);
      const budget = budgetKm.toLocaleString(locales[lang]);
      return lang === "en"
        ? `The database location is ${distance} km from hop ${fromTtl}. The shortest RTT suggests a limit of about ${budget} km, so this point is hidden.`
        : `地址库位置距第 ${fromTtl} 跳约 ${distance} km，超过按最短 RTT 估算的 ${budget} km，已从地图排除。`;
    }
    case "hostname": {
      if (simulated) return t.demoHostname;
      const site = hint === "新加坡" ? "Singapore" : hint === "东京" ? "Tokyo" : hint;
      return lang === "en"
        ? `The hostname suggests ${site || "another region"}, which conflicts with the IP database. Neither estimate is mapped.`
        : `主机名提示的站点可能位于${hint ?? "其他地区"}，与地址库不符。两者均未用作落点。`;
    }
    case "multiple":
      return t.noteMultiple;
    case "private":
      return t.notePrivate;
    case "reserved":
      return t.noteReserved;
    case "silent":
      return t.noteSilent;
    case "unknown":
      return t.noteUnknown;
  }
}

export function avg(h?: Hop): number | null {
  if (!h?.rtts.length || h.timeout) return null;
  return h.rtts.reduce((a, b) => a + b, 0) / h.rtts.length;
}

export function jitter(h: Hop): number | null {
  const mean = avg(h);
  if (mean == null || h.rtts.length < 2) return null;
  return Math.sqrt(h.rtts.reduce((s, r) => s + (r - mean) ** 2, 0) / h.rtts.length);
}

export function ms(n?: number | null) {
  return n == null ? "—" : `${n.toFixed(1)} ms`;
}

// DB-IP 有时只返回英文城市名。按国家和完整名称匹配显示名，保留原记录供核对。
const cityLabels = new Map([
  ["新加坡/Singapore", "新加坡"],
  ["新加坡/Singapore (Novena)", "诺维娜"],
  ["香港/Hong Kong", "香港"],
  ["中国/Beijing", "北京"],
  ["中国/Shanghai", "上海"],
  ["中国/Guangzhou", "广州"],
  ["中国/Shenzhen", "深圳"],
  ["中国/Shijiazhuang", "石家庄"],
  ["中国/Chengde", "承德"],
  ["中国/Jinrongjie (Xicheng District)", "北京西城 · 金融街"],
  ["日本/Tokyo", "东京"],
  ["日本/Chiyoda City", "千代田区"],
  ["澳大利亚/Sydney", "悉尼"],
  ["新西兰/Auckland", "奥克兰"],
  ["德国/Frankfurt am Main", "法兰克福"],
  ["德国/Berlin", "柏林"],
  ["英国/London", "伦敦"],
  ["美国/Los Angeles", "洛杉矶"],
  ["美国/Washington D.C.", "华盛顿特区"],
  ["美国/Mountain View", "山景城"],
]);
// Only match a complete, known name, never a fragment of an unknown city.
const englishCities = new Map(
  [...cityLabels].map(([key, zh]) => [key.split("/")[0] + "/" + zh, key.split("/")[1]]),
);
// Legacy records store a single country name. Match the recorded name to the
// browser's region data without looking the IP up again or changing its location.
let regionNames: Map<string, string> | undefined;
function englishCountry(country?: string) {
  if (!country || !/\p{Script=Han}/u.test(country)) return country;
  if (!regionNames) {
    regionNames = new Map([
      ["香港", "Hong Kong"],
      ["澳门", "Macao"],
      ["台湾", "Taiwan"],
      ["新加坡", "Singapore"],
      ["美国", "United States"],
      ["中国", "China"],
    ]);
    if (typeof Intl.DisplayNames === "function") {
      const zh = new Intl.DisplayNames("zh-CN", { type: "region", fallback: "none" });
      const en = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
      for (let i = 0; i < 26 * 26; i++) {
        const code = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
        const name = zh.of(code),
          translated = en.of(code);
        if (name && translated && !regionNames.has(name)) regionNames.set(name, translated);
      }
    }
  }
  return regionNames.get(country) ?? country;
}

export function regions(summary: Summary | undefined, lang: Language) {
  const names = summary?.countries ?? [];
  return lang === "en"
    ? names.map((name, i) => englishCountry(summary?.countriesEn?.[i] || name) ?? name)
    : names;
}

export function placeNames(place: Place | undefined, lang: Language) {
  if (lang === "en")
    return {
      country: englishCountry(place?.countryEn || place?.country),
      city: place?.cityEn || englishCities.get(place?.country + "/" + place?.city) || place?.city,
    };
  return { country: place?.country, city: place?.city };
}

export function describe(h: Hop, lang: Language = "zh") {
  const { country, city } = placeNames(h.place, lang);
  if (lang === "en") return city || country || strings.en.unknown;
  return (city && (cityLabels.get(country + "/" + city) ?? city)) || country || strings.zh.unknown;
}

export function ttlLabel(ttls: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < ttls.length; i++) {
    const from = ttls[i];
    while (i + 1 < ttls.length && ttls[i + 1] === ttls[i] + 1) i++;
    parts.push(from === ttls[i] ? String(from) : `${from}–${ttls[i]}`);
  }
  return parts.join(", ");
}

export function terminal(lane: Lane) {
  return lane.hops.find(
    (h) =>
      !h.timeout &&
      !h.note &&
      h.targetReply !== false &&
      h.recv > 0 &&
      !!lane.resolvedIp &&
      (h.ip === lane.resolvedIp || h.responders?.includes(lane.resolvedIp)),
  );
}

export function statusText(lane: Lane, lang: Language = "zh") {
  const t = strings[lang];
  if (lane.running) return lane.continuous ? t.monitoring : t.tracing;
  if (lane.error) return t.failed;
  if (/^198\.(18|19)\./.test(lane.resolvedIp)) return t.reserved;
  if (lane.summary?.stopped) return t.stopped;
  return terminal(lane) ? t.reached : t.unreached;
}

export function protocolOf(t: Pick<Trace, "summary" | "probe">): Protocol {
  return (
    t.summary?.protocol ??
    (t.probe?.startsWith("udp") ? "udp" : t.probe?.startsWith("tcp") ? "tcp" : "icmp")
  );
}

export function replay(t: Trace): Lane {
  return {
    ...t,
    hops: t.hops ?? [],
    protocol: protocolOf(t),
    locations: t.summary?.locations ?? {},
    port: t.summary?.port,
    running: t.done === false,
    continuous: !!t.summary?.continuous,
    replay: t.done !== false,
  };
}

// 跳数不连续时不捏造中间节点。相同坐标共用标签，重复途经时仍保留折返路径。
export type Point = { lat: number; lon: number };
export type Stop = Point & { ttls: number[]; label: string; target: boolean };
export type Link = { a: Stop; b: Stop; dashed: boolean };

export function routeOf(lane?: Lane, lang: Language = "zh") {
  const stops: Stop[] = [];
  const links: Link[] = [];
  const counts = { mapped: 0, doubtful: 0, private: 0, unknown: 0, silent: 0 };
  let prior: Stop | undefined;
  let priorTtl = 0;
  const end = lane && terminal(lane);
  for (const h of lane?.hops ?? []) {
    const label = category(statusOf(h, lane!.locations));
    counts[label]++;
    if (label !== "mapped") continue;
    const { lat, lon } = h.place!;
    let stop = stops.find((s) => s.lat === lat && s.lon === lon);
    if (!stop) {
      stop = { lat: lat!, lon: lon!, ttls: [], target: false, label: describe(h, lang) };
      stops.push(stop);
    }
    stop.ttls.push(h.ttl);
    if (end === h) stop.target = true;
    if (prior && prior !== stop) links.push({ a: prior, b: stop, dashed: h.ttl > priorTtl + 1 });
    prior = stop;
    priorTtl = h.ttl;
  }
  return { stops, links, counts };
}
export type Route = ReturnType<typeof routeOf>;

// 有序跳号及其坐标唯一确定连线和缺口。MTR 只更新延迟时跳过整张图的重绘。
export function sameGeometry(a: Route, b: Route) {
  if (a === b) return true;
  if (a.stops.length !== b.stops.length || a.links.length !== b.links.length) return false;
  return a.stops.every((s, i) => {
    const t = b.stops[i];
    return (
      s.lat === t.lat &&
      s.lon === t.lon &&
      s.label === t.label &&
      s.target === t.target &&
      s.ttls.length === t.ttls.length &&
      s.ttls.every((ttl, j) => ttl === t.ttls[j])
    );
  });
}

// 与服务端相同，用后续最低均值排除中间路由器单独响应慢造成的尖峰。
export function riseOf(hops: Hop[]): Jump | undefined {
  let floor = Infinity;
  let next: number | undefined;
  let best: Jump | undefined;
  for (let i = hops.length - 1; i >= 0; i--) {
    const r = avg(hops[i]);
    if (r == null) continue;
    if (next != null && floor > r && (!best || floor - r >= best.deltaMs)) {
      best = { fromTtl: hops[i].ttl, toTtl: next, deltaMs: floor - r };
    }
    floor = Math.min(floor, r);
    next = hops[i].ttl;
  }
  return best;
}

export function difference(current: Hop | undefined, prior: Hop | undefined, lang: Language = "zh") {
  const t = strings[lang];
  if (!prior) return current ? t.newHop : "";
  if (!current) return t.omittedHop;
  if (current.timeout !== prior.timeout) return current.timeout ? t.becameSilent : t.recovered;
  const ids = (h: Hop) => [...(h.responders ?? [h.ip])].sort().join(",");
  return ids(current) === ids(prior) ? "" : t.ipChanged;
}

const timeOptions: Intl.DateTimeFormatOptions = {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
};
function dateFormats(lang: Language) {
  return {
    short: new Intl.DateTimeFormat(locales[lang], timeOptions),
    full: new Intl.DateTimeFormat(locales[lang], { ...timeOptions, year: "numeric" }),
  };
}
const formats = { zh: dateFormats("zh"), en: dateFormats("en") };

export function timeOf(iso: string, full = false, lang: Language = "zh") {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? formats[lang][full ? "full" : "short"].format(date) : "—";
}
