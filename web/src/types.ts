export type Protocol = "icmp" | "udp" | "tcp";
export type Mode = "once" | "mtr" | "compare";

export type Options = {
  target: string;
  protocol: Protocol;
  mode: Mode;
  port: string;
  maxHops: string;
  queries: string;
};

export const ports = { icmp: 0, udp: 33434, tcp: 443 };
export const protocols = ["icmp", "udp", "tcp"] as const;

export type Place = {
  country?: string;
  city?: string;
  countryEn?: string;
  cityEn?: string;
  asn?: string;
  org?: string;
  lat?: number;
  lon?: number;
  local?: boolean;
  located: boolean;
};

export type Hop = {
  ttl: number;
  ip?: string;
  responders?: string[];
  hostname?: string;
  rtts: number[];
  sent: number;
  recv: number;
  timeout: boolean;
  targetReply?: boolean;
  private: boolean;
  place?: Place;
  note?: string;
};

export type LocationStatus = "mapped" | "distance" | "hostname" | "multiple" | "reserved";
export type Locations = Record<
  number,
  { status: LocationStatus; hint?: string; fromTtl?: number; distanceKm?: number; budgetKm?: number }
>;

export type Jump = {
  fromTtl: number;
  toTtl: number;
  deltaMs: number;
};

export type Database = {
  provider: "dbip-lite" | "dbip" | "geolite2" | "geoip2" | "custom";
  built?: string;
};
export type DataSources = { city?: Database; asn?: Database; simulated?: boolean };

export type Summary = {
  target: string;
  resolvedIp: string;
  countries: string[];
  countriesEn?: string[];
  sources?: DataSources;
  networks: string[];
  locations?: Locations;
  biggestJump?: Jump;
  probe: string;
  protocol?: Protocol;
  port?: number;
  maxHops?: number;
  queries?: number;
  stopped?: boolean;
  continuous?: boolean;
  rounds?: number;
};

export type TraceEvent = {
  schema: number;
  type: "hop" | "done" | "error";
  traceId: string;
  hop?: Hop;
  locations?: Locations;
  resolvedIp?: string;
  summary?: Summary;
  error?: string;
  errorEn?: string;
  saveError?: string;
};

export type HistoryItem = {
  id: string;
  target: string;
  resolvedIp: string;
  probe: string;
  createdAt: string;
  error?: string;
  errorEn?: string;
  hops: number;
  summary?: Summary;
};

export type Trace = Omit<HistoryItem, "hops"> & { hops: Hop[]; done?: boolean };
export type Lane = Trace & {
  sources?: DataSources;
  saveError?: string;
  protocol: Protocol;
  port?: number;
  locations: Locations;
  running: boolean;
  continuous: boolean;
  replay?: boolean;
};
export type HistoryPage = { traces: HistoryItem[]; total: number; sources?: DataSources };
