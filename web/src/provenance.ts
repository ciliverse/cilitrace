import type { Database, DataSources, Lane } from "./types.ts";
import { strings, type Language } from "./i18n.ts";

export const links = {
  earth: "https://www.naturalearthdata.com/",
  earthTerms: "https://www.naturalearthdata.com/about/terms-of-use/",
  places: "https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/",
  atlas: "https://github.com/topojson/world-atlas",
  dbip: "https://db-ip.com",
  lite: "https://db-ip.com/db/lite.php",
  cc: "https://creativecommons.org/licenses/by/4.0/",
  maxmind: "https://www.maxmind.com",
  geolite: "https://www.maxmind.com/en/geolite/eula",
};

export const dbipCredit = "IP Geolocation by DB-IP";
export const geoLiteCredit =
  "This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com.";
export const mapCredit = "Made with Natural Earth (public domain) · world-atlas 2.0.2 (ISC)";

export function databaseName(db: Database, lang: Language) {
  switch (db.provider) {
    case "dbip-lite":
      return "DB-IP Lite";
    case "dbip":
      return "DB-IP";
    case "geolite2":
      return "MaxMind GeoLite2";
    case "geoip2":
      return "MaxMind GeoIP2";
    default:
      return strings[lang].customDb;
  }
}

export function providers(sources: (DataSources | undefined)[]) {
  return new Set(sources.flatMap((s) => [s?.city, s?.asn]).flatMap((db) => (db ? [db.provider] : [])));
}

// A missing field in old records means unknown. An empty object explicitly means no IP database.
export function traceSources(lane: Lane) {
  return lane.summary?.sources ?? lane.sources;
}

export function ipCredits(sources: DataSources | undefined, lang: Language) {
  const t = strings[lang];
  if (!sources) return [t.unrecorded];
  if (sources.simulated) return [t.demoCredit];
  const used = providers([sources]);
  if (!used.size) return [t.noDatabase];
  const lines: string[] = [];
  if (used.has("dbip-lite"))
    lines.push(dbipCredit + " · " + links.dbip + " · DB-IP Lite · CC BY 4.0 · " + links.cc);
  if (used.has("dbip")) lines.push(dbipCredit + " · " + links.dbip);
  if (used.has("geolite2")) lines.push(geoLiteCredit);
  if (used.has("geoip2")) lines.push("MaxMind GeoIP2 · " + links.maxmind);
  if (used.has("custom")) lines.push(t.customDb + " · " + t.vendorTerms);
  return lines;
}
