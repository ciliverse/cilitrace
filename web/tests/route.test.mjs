import { strict as assert } from "node:assert";
import { test } from "node:test";
import { traceCsv, traceText } from "../src/export.ts";
import {
  avg,
  difference,
  jitter,
  locationNote,
  replay,
  riseOf,
  routeOf,
  sameGeometry,
  statusOf,
  statusText,
  terminal,
  ttlLabel,
} from "../src/route.ts";
import { layout } from "../src/mapDrawing.ts";
import { fit } from "../src/projection.ts";

function hop(ttl, lat = 1.35, lon = 103.82, rtts = [68, 70, 72]) {
  return {
    ttl,
    ip: "192.0.2." + ttl,
    rtts,
    sent: 3,
    recv: rtts.length,
    timeout: !rtts.length,
    private: false,
    place: { country: "新加坡", city: "Singapore", located: true, lat, lon },
  };
}

function lane(hops, overrides = {}) {
  const locations = Object.fromEntries(hops.map((h) => [h.ttl, { status: "mapped" }]));
  return replay({
    id: "sample",
    target: "example.test",
    resolvedIp: "192.0.2.99",
    probe: "udp·socket",
    createdAt: "2026-01-01T00:00:00Z",
    hops,
    summary: { locations: { ...locations, ...overrides }, port: 33434 },
  });
}

test("同经纬度只共用一个标记，约 5 km 外的另一跳独立保留", () => {
  const first = [7, 8, 9, 10, 11].map((ttl) => hop(ttl));
  const nearby = hop(12, 1.31, 103.84);
  nearby.place.city = "Singapore (Novena)";
  const current = lane(
    [
      ...first,
      nearby,
      hop(13, 36, -96),
      hop(14, 33, -84),
      ...Array.from({ length: 16 }, (_, i) => hop(i + 15, 0, 0, [])),
    ],
    { 13: { status: "distance" }, 14: { status: "hostname", hint: "新加坡" } },
  );
  const { stops, links, counts } = routeOf(current);
  assert.deepEqual(counts, { mapped: 6, doubtful: 2, private: 0, silent: 16, unknown: 0 });
  assert.deepEqual(
    stops.map((s) => ttlLabel(s.ttls)),
    ["7–11", "12"],
  );
  assert.deepEqual(
    stops.map((s) => [s.lat, s.lon]),
    [
      [1.35, 103.82],
      [1.31, 103.84],
    ],
  );
  assert.deepEqual(
    stops.map((s) => s.label),
    ["新加坡", "诺维娜"],
  );
  assert.equal(nearby.place.city, "Singapore (Novena)");
  assert.deepEqual(links, [{ a: stops[0], b: stops[1], dashed: false }]);
  assert.equal(
    stops.some((s) => s.target),
    false,
  );
  assert.equal(current.protocol, "udp");
  assert.equal(statusText(current), "目标未确认");
  assert.equal(terminal(current), undefined);
  assert.match(locationNote(current.hops[7], current.locations), /新加坡/);
});

test("屏幕聚合只合并点击标签，平面图放大后仍有两个独立点", () => {
  const route = routeOf(lane([hop(7), hop(8, 1.31, 103.84)]));
  const size = { w: 740, h: 360 };
  const ctx = { measureText: (s) => ({ width: s.length * 7 }) };
  const globe = layout(ctx, route, fit(route.stops, size, "globe"), size, "globe");
  assert.equal(globe.groups.length, 1);
  assert.equal(globe.groups[0].points.length, 2);
  assert.deepEqual(globe.groups[0].ttls, [7, 8]);
  const flat = layout(ctx, route, fit(route.stops, size, "flat"), size, "flat");
  assert.equal(flat.groups.length, 2);
  assert.ok(flat.groups.every((m) => m.label));
  assert.deepEqual(
    route.stops.map((s) => s.ttls),
    [[7], [8]],
  );
});

test("RTT 和静默尾段变化不重绘底图，地址库变更或终点确认会重绘", () => {
  const first = routeOf(lane([hop(7)]));
  const current = lane([hop(7, 1.35, 103.82, [120]), hop(8, 0, 0, [])]);
  assert.equal(sameGeometry(first, routeOf(current)), true);
  current.resolvedIp = current.hops[0].ip;
  current.hops[0].targetReply = false;
  assert.equal(terminal(current), undefined);
  current.hops[0].targetReply = true;
  assert.equal(sameGeometry(first, routeOf(current)), false);
  current.hops[0].targetReply = false;
  current.hops[0].place.lon += 0.001;
  assert.equal(sameGeometry(first, routeOf(current)), false);
});

test("刷新进行中的任务不会当作历史，地理冲突显示比对依据", () => {
  const current = replay({ ...lane([hop(1)]), done: false });
  assert.equal(current.running, true);
  assert.equal(current.replay, false);
  const reason = locationNote(hop(13), {
    13: { status: "distance", fromTtl: 12, distanceKm: 15400, budgetKm: 7400 },
  });
  assert.match(reason, /第 12 跳.*15,400 km.*7,400 km/);
});

test("路径折返保留跳序，虚线只跨越未标注的跳", () => {
  const current = lane([hop(1), hop(2, 1.5, 102), hop(3, 0, 0, []), hop(4), hop(5), hop(7, 1.5, 102)]);
  current.resolvedIp = current.hops.at(-1).ip;
  const { stops, links } = routeOf(current);
  assert.deepEqual(
    stops.map((s) => ttlLabel(s.ttls)),
    ["1, 4–5", "2, 7"],
  );
  assert.deepEqual(
    links.map((l) => [stops.indexOf(l.a), stops.indexOf(l.b), l.dashed]),
    [
      [0, 1, false],
      [1, 0, true],
      [0, 1, true],
    ],
  );
  assert.equal(stops[1].target, true);
  assert.equal(statusText(current), "目标已回应");
});

test("无效、私网、静默和多地址跳不落点，单个零分量的坐标有效", () => {
  const loc = { 1: { status: "mapped" } };
  for (const [lat, lon] of [
    [0, 0],
    [NaN, 1],
    [1, Infinity],
    [-91, 10],
    [30, -181],
    [null, 2],
  ]) {
    assert.equal(statusOf(hop(1, lat, lon), loc), "unknown");
  }
  for (const [lat, lon] of [
    [0, 10],
    [-20, 0],
  ])
    assert.equal(statusOf(hop(1, lat, lon), loc), "mapped");
  assert.equal(statusOf(hop(1), {}), "unknown");
  assert.equal(statusOf({ ...hop(1), private: true }, loc), "private");
  assert.equal(statusOf({ ...hop(1), timeout: true }, loc), "silent");
  const multi = { ...hop(1), responders: ["192.0.2.1", "192.0.2.99"] };
  const current = lane([multi]);
  assert.equal(terminal(current), multi);
  assert.equal(statusOf(multi, loc), "multiple");
  assert.equal(routeOf(current).stops.length, 0);
  multi.note = "!X";
  assert.equal(terminal(current), undefined);
});

test("不将无回应算成零延迟，忽略中间单跳尖峰", () => {
  const hops = [1, 125, 40, 26, null, 110, 105].map((ms, i) => hop(i + 1, 1, 2, ms == null ? [] : [ms]));
  assert.equal(avg(hops[4]), null);
  assert.equal(jitter(hops[0]), null);
  assert.equal(jitter(hop(1, 1, 2, [1, 3])), 1);
  assert.deepEqual(riseOf(hops), { fromTtl: 4, toTtl: 6, deltaMs: 79 });
});

test("历史对比忽略多地址顺序，区分静默、缺失和地址变化", () => {
  const now = { ...hop(1), responders: ["192.0.2.2", "192.0.2.1"] };
  assert.equal(difference(now, { ...now, responders: [...now.responders].reverse() }), "");
  assert.equal(difference(now, hop(1)), "地址变化");
  assert.equal(difference(now, { ...now, timeout: true }), "恢复回应");
  assert.equal(difference({ ...now, timeout: true }, now), "转为静默");
  assert.equal(difference(undefined, now), "本次未测");
  assert.equal(difference(now, undefined), "本次新增");
});

test("CSV 引用外部文本并防止表格公式，保留原城市但不导出存疑地图坐标", () => {
  const a = hop(1, -12.5, 130);
  a.hostname = '  =SUM(1,2)"quoted"';
  a.place.org = "\t+unsafe";
  const b = hop(2, 36, -96);
  b.place.city = "Tulsa";
  const current = lane([a, b], { 2: { status: "distance" } });
  const csv = traceCsv(current);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const rows = csv.split("\r\n");
  assert.equal(rows.length, 3);
  assert.ok(rows[1].includes('"\'  =SUM(1,2)""quoted"""'));
  assert.ok(rows[1].includes('"\'\t+unsafe"'));
  assert.ok(rows[1].includes('"-12.5","130"'));
  assert.ok(rows[2].includes('"Tulsa","",""'));
  assert.doesNotMatch(traceText(current), /Tulsa/);
  assert.match(traceText(current), /定位存疑/);
});
