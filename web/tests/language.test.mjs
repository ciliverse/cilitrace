import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { chooseLanguage, strings } from "../src/i18n.ts";
import {
  describe,
  difference,
  locationNote,
  regions,
  replay,
  routeOf,
  sameGeometry,
  statusText,
} from "../src/route.ts";
import { layout } from "../src/mapDrawing.ts";
import { fit } from "../src/projection.ts";
import { ipCredits, traceSources, providers, mapCredit } from "../src/provenance.ts";
import { traceCsv, traceText, traceJson } from "../src/export.ts";

const dbip = { provider: "dbip-lite", built: "2026-11-01" };
const sources = { city: dbip, asn: dbip };
function sample() {
  const ip = "192.0.2.2";
  return replay({
    id: "sample",
    target: "example.test",
    resolvedIp: ip,
    probe: "udp",
    createdAt: "2026-11-20T16:09:00Z",
    hops: [
      {
        ip,
        ttl: 2,
        sent: 3,
        recv: 3,
        rtts: [30, 31, 32],
        timeout: false,
        private: false,
        targetReply: true,
        place: {
          country: "中国",
          countryEn: "China",
          city: "北京",
          cityEn: "Beijing",
          located: true,
          lat: 39.91,
          lon: 116.4,
        },
      },
    ],
    summary: {
      locations: { 2: { status: "mapped" } },
      countries: ["中国"],
      countriesEn: ["China"],
      sources,
      protocol: "udp",
      port: 33434,
    },
  });
}

test("explicit language overrides saved choice, then browser locale", () => {
  assert.equal(chooseLanguage("en", "zh", "zh-Hans"), "en");
  assert.equal(chooseLanguage("zh", "en", "fr-FR"), "zh");
  assert.equal(chooseLanguage("invalid", "en", "zh-TW"), "en");
  assert.equal(chooseLanguage(null, null, "zh-Hant-HK"), "zh");
  assert.equal(chooseLanguage(null, "ZH_cn", "ja-JP"), "zh");
  for (const locale of ["en", "en-GB", "de-DE", "pt-BR"])
    assert.equal(chooseLanguage(null, null, locale), "en");
  for (const [key, value] of Object.entries(strings.en)) {
    if (typeof value === "string") {
      assert.notEqual(value, "", key);
      assert.doesNotMatch(value, /\p{Script=Han}/u, key);
    }
  }
});

test("replaying a trace in English keeps measured coordinates and target flags", () => {
  const l = sample();
  const copy = structuredClone(l);
  const en = routeOf(l, "en"),
    zh = routeOf(l, "zh");
  assert.equal(zh.stops[0].label, "北京");
  assert.equal(en.stops[0].label, "Beijing");
  assert.equal(sameGeometry(zh, en), false);
  assert.deepEqual({ ...en.stops[0], label: "北京" }, zh.stops[0]);
  assert.equal(statusText(l, "en"), "Target replied");
  assert.equal(difference(l.hops[0], undefined, "en"), "New hop");
  const size = { w: 380, h: 300 };
  for (const view of ["globe", "flat"]) {
    const { groups } = layout(
      { measureText: (s) => ({ width: s.length * 6 }) },
      en,
      fit(en.stops, size, view),
      size,
      view,
      undefined,
      "en",
    );
    assert.match(groups[0].title, /Beijing · Destination/);
    assert.ok(groups[0].label);
  }
  assert.deepEqual(l, copy);
});

test("legacy names and uncertainty diagnostics can be read in English", () => {
  const l = sample();
  const h = l.hops[0];
  delete h.place.cityEn;
  delete h.place.countryEn;
  assert.equal(describe(h, "en"), "Beijing");
  assert.deepEqual(regions({ countries: ["日本", "新加坡", "美国", "德国"] }, "en"), [
    "Japan",
    "Singapore",
    "United States",
    "Germany",
  ]);
  assert.deepEqual(regions({ countries: ["其他"], countriesEn: ["Original"] }, "en"), ["Original"]);
  assert.match(locationNote(h, { 2: { status: "hostname", hint: "东京" } }, "en"), /Tokyo/);
  assert.match(
    locationNote(h, { 2: { status: "distance", fromTtl: 1, distanceKm: 12345, budgetKm: 4300 } }, "en"),
    /12,345 km from hop 1.*4,300 km/,
  );
  assert.equal(strings.en.hops(1), "1 hop");
  assert.equal(strings.en.hops(3), "3 hops");
});

test("city label data contains both languages, ordered by rank for offline rendering", () => {
  const places = JSON.parse(readFileSync(new URL("../src/cities.json", import.meta.url), "utf8"));
  assert.equal(places.length, 2445);
  let last = -1;
  for (const [rank, x, y, zh, en] of places) {
    assert.ok(rank >= last && rank <= 6);
    last = rank;
    assert.ok(zh && en && Math.abs(x) <= 180 && Math.abs(y) <= 90);
    assert.doesNotMatch(en, /\p{Script=Han}/u);
  }
  assert.ok(places.some(([, , , zh, en]) => zh === "新加坡" && en === "Singapore"));
});

test("source attribution distinguishes missing metadata, absent databases, and mixed providers", () => {
  assert.match(mapCredit, /Natural Earth.*public domain.*world-atlas.*ISC/);
  assert.deepEqual(ipCredits(undefined, "en"), ["Source not recorded"]);
  assert.deepEqual(ipCredits({}, "en"), ["No IP database loaded"]);
  assert.equal(ipCredits(sources, "en").length, 1);
  assert.deepEqual([...providers([undefined, sources, sources])], ["dbip-lite"]);
  const other = { city: { provider: "geolite2" }, asn: { provider: "custom" } };
  assert.match(ipCredits(other, "en").join(" "), /GeoLite Data created by MaxMind.*Custom MMDB/);
  assert.doesNotMatch(ipCredits(other, "en").join(" "), /DB-IP|CC BY 4\.0/);
  assert.doesNotMatch(ipCredits({ asn: { provider: "dbip" } }, "zh").join(" "), /CC BY/);
  const l = sample();
  l.sources = other;
  assert.deepEqual(traceSources(l), sources);
  delete l.summary.sources;
  assert.deepEqual(traceSources(l), other);
  delete l.sources;
  assert.equal(traceSources(l), undefined);
});

test("text and CSV translate data while JSON preserves the original trace and adds credit", () => {
  const l = sample();
  const csv = traceCsv(l, "en");
  const text = traceText(l, "en");
  for (const output of [csv, text]) {
    assert.match(output, /China.*Beijing/);
    assert.match(output, /IP Geolocation by DB-IP.*https:\/\/db-ip\.com.*CC BY 4\.0/);
    assert.doesNotMatch(output, /\p{Script=Han}/u);
  }
  const { attribution, ...json } = JSON.parse(traceJson(l, "en"));
  assert.deepEqual(json, JSON.parse(JSON.stringify(l)));
  assert.match(attribution[0], /CC BY 4\.0/);
  delete l.summary.sources;
  for (const output of [traceCsv(l, "en"), traceText(l, "en"), traceJson(l, "en")]) {
    assert.match(output, /Source not recorded/);
    assert.doesNotMatch(output, /DB-IP/);
  }
});
