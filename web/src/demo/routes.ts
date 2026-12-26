import { riseOf } from "../route.ts";
import type { Hop, Lane, Locations, Place, Protocol } from "../types.ts";
import { presets } from "./presets.ts";

type City = [country: string, countryEn: string, city: string, cityEn: string, lat: number, lon: number];
type Leg = [city: City, rtt: number];
const berlin: City = ["德国", "Germany", "柏林", "Berlin", 52.52, 13.405];
const dublin: City = ["爱尔兰", "Ireland", "都柏林", "Dublin", 53.35, -6.26];
const london: City = ["英国", "United Kingdom", "伦敦", "London", 51.51, -0.13];
const newYork: City = ["美国", "United States", "纽约", "New York", 40.71, -74.01];
const chicago: City = ["美国", "United States", "芝加哥", "Chicago", 41.88, -87.63];
const seattle: City = ["美国", "United States", "西雅图", "Seattle", 47.61, -122.33];
const tokyo: City = ["日本", "Japan", "东京", "Tokyo", 35.68, 139.69];
const sapporo: City = ["日本", "Japan", "札幌", "Sapporo", 43.06, 141.35];
const anchorage: City = ["美国", "United States", "安克雷奇", "Anchorage", 61.22, -149.9];
const vancouver: City = ["加拿大", "Canada", "温哥华", "Vancouver", 49.28, -123.12];
const singapore: City = ["新加坡", "Singapore", "新加坡", "Singapore", 1.35, 103.82];
const bangkok: City = ["泰国", "Thailand", "曼谷", "Bangkok", 13.75, 100.5];
const hanoi: City = ["越南", "Vietnam", "河内", "Hanoi", 21.03, 105.85];
const osaka: City = ["日本", "Japan", "大阪", "Osaka", 34.69, 135.5];

function legs(index: number, protocol: Protocol): Leg[] {
  if (index === 1)
    return [
      [tokyo, 2],
      [sapporo, 14],
      [anchorage, 85],
      [vancouver, 119],
    ];
  if (index === 2)
    return [
      [singapore, 2],
      [bangkok, 21],
      [hanoi, 37],
      [osaka, 86],
      [tokyo, 95],
    ];
  return [
    [berlin, 3],
    protocol === "tcp" ? [london, 19] : [dublin, 24],
    [newYork, 92],
    [chicago, 113],
    [seattle, 149],
  ];
}

// Both ends of a protocol comparison share a destination. All simulated addresses
// and ASNs use documentation ranges (RFC 5737 and RFC 5398).
export function plan(target: string, protocol: Protocol) {
  const label = target.toLowerCase();
  const preset = presets.findIndex((p) => p.target === label);
  const index =
    preset >= 0 ? preset : [...label].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % presets.length, 0);
  const route = legs(index, protocol);
  const resolvedIp = "203.0.113." + (42 + index);
  const udp = protocol === "udp";
  const steps = route.flatMap(([[country, countryEn, city, cityEn, lat, lon], rtt], i) => {
    const network = i === 0 ? 0 : i === route.length - 1 ? 2 : 1;
    const place: Place = {
      country,
      countryEn,
      city,
      cityEn,
      lat,
      lon,
      located: true,
      asn: "AS" + (64496 + network),
      org: ["Example Access", "Example Transit", "Example Edge"][network],
    };
    return [0, 1].map((part) => {
      const ttl = i * 2 + part + 1;
      const destination = ttl === route.length * 2;
      const base = rtt + part * 2.8 + (protocol === "tcp" ? 1.2 : udp ? 2 : 0);
      const number = ttl + index * 20 + (protocol === "tcp" && i === 1 ? 10 : 0);
      const ip = destination ? resolvedIp : (network ? "198.51.100." : "192.0.2.") + number;
      // UDP illustrates a gap, an inconsistent city estimate and a silent destination.
      const silent = udp && (destination || ttl === 5 || ttl === 6);
      const location: Locations[number] =
        udp && ttl === 4 ? { status: "hostname", hint: "新加坡" } : { status: "mapped" };
      const hop: Hop = {
        ttl,
        timeout: silent,
        private: false,
        sent: 0,
        recv: 0,
        rtts: [],
        ...(!silent && {
          ip,
          place,
          hostname: destination
            ? "edge.example.net"
            : location.status === "hostname"
              ? "sin-4.example.net"
              : "hop-" + ttl + ".example.net",
          targetReply: destination,
        }),
      };
      return { hop, base, location };
    });
  });
  return { resolvedIp, steps };
}

export type Step = ReturnType<typeof plan>["steps"][number];

export function sample(step: Step, queries: number, prior?: Hop): Hop {
  const h = prior ?? step.hop;
  const rtts = [...h.rtts];
  let recv = h.recv;
  if (!step.hop.timeout) {
    for (let n = h.sent + 1; n <= h.sent + queries; n++) {
      if (h.ttl === 3 && n % 5 === 0) continue;
      const jitter = Math.sin(n * 4.2 + h.ttl) * (0.65 + step.base * 0.014);
      rtts.push(Math.round((step.base + jitter) * 100) / 100);
      recv++;
    }
  }
  return { ...h, sent: h.sent + queries, recv, rtts: rtts.slice(-120) };
}

export function finish(lane: Lane, stopped = false): Lane {
  const countries = new Map<string, string>();
  const networks = new Set<string>();
  for (const h of lane.hops) {
    const p = h.place;
    if (p?.country && p.countryEn && lane.locations[h.ttl]?.status === "mapped") {
      countries.set(p.country, p.countryEn);
    }
    if (p?.org) networks.add(p.org);
  }
  return {
    ...lane,
    done: true,
    running: false,
    summary: {
      ...lane.summary!,
      stopped,
      locations: lane.locations,
      countries: [...countries.keys()],
      countriesEn: [...countries.values()],
      networks: [...networks],
      biggestJump: riseOf(lane.hops),
      rounds: lane.continuous ? (lane.hops[0]?.sent ?? 0) : 1,
    },
  };
}
