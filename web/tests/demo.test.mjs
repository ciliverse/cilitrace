import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createDemoApi } from "../src/demo/api.ts";
import { traceCsv, traceJson, traceText } from "../src/export.ts";
import { ipCredits, traceSources } from "../src/provenance.ts";
import { replay, routeOf, terminal } from "../src/route.ts";
import { longitudeSpan } from "../src/projection.ts";

const options = {
  target: "example.test",
  protocol: "icmp",
  mode: "once",
  queries: "3",
  port: "",
  maxHops: "30",
};

test("sample history is isolated, bilingual and uses documentation addresses and ASNs", async () => {
  const api = createDemoApi();
  const { total, traces } = await api.historyPage();
  assert.equal(total, 4);
  assert.equal(new Set(traces.map((t) => t.id)).size, total);
  assert.equal((await api.historyPage("SEATTLE")).total, 2);
  assert.deepEqual((await api.historyPage("", 1, 1)).traces, [traces[1]]);
  for (const item of traces) {
    const lane = replay(await api.readTrace(item.id));
    assert.match(lane.id, /^[0-9a-f]{16}$/);
    assert.equal(lane.probe, "simulation");
    assert.deepEqual(traceSources(lane), { simulated: true });
    assert.equal(lane.hops.length, item.hops);
    assert.ok(lane.summary.biggestJump.deltaMs > 0);
    for (const hop of lane.hops) {
      if (hop.timeout) {
        assert.equal(hop.ip, undefined);
        continue;
      }
      assert.match(hop.ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
      assert.ok(Number(hop.place.asn.slice(2)) >= 64496 && Number(hop.place.asn.slice(2)) <= 64511);
      assert.equal(hop.recv, hop.rtts.length);
      assert.ok(hop.recv <= hop.sent);
    }
    const en = routeOf(lane, "en"),
      zh = routeOf(lane, "zh");
    assert.deepEqual(
      en.stops.map((s) => s.ttls),
      zh.stops.map((s) => s.ttls),
    );
    assert.doesNotMatch(en.stops.map((s) => s.label).join(" "), /\p{Script=Han}/u);
    if (lane.protocol === "udp") {
      assert.equal(terminal(lane), undefined);
      assert.equal(en.counts.silent, 3);
      assert.equal(en.counts.doubtful, 1);
      assert.ok(en.links.some((l) => l.dashed));
      assert.ok(!en.stops.some((s) => s.target || s.ttls.includes(4)));
    } else {
      assert.ok(terminal(lane)?.targetReply);
      assert.equal(en.stops.at(-1).target, true);
    }
    if (lane.target === "vancouver.example.net") assert.ok(longitudeSpan(en.stops).span < 110);
    for (const lang of ["zh", "en"]) {
      const credit = ipCredits(traceSources(lane), lang)[0];
      assert.match(credit, /模拟数据|simulated data/);
      for (const output of [traceCsv, traceJson, traceText]) assert.ok(output(lane, lang).includes(credit));
    }
  }
  await api.deleteTrace(traces[0].id);
  await assert.rejects(api.readTrace(traces[0].id));
  assert.equal((await api.historyPage()).total, 3);
  await api.deleteTrace();
  assert.equal((await api.historyPage()).total, 0);
  assert.equal((await createDemoApi().historyPage()).total, 4);
});

test("comparisons stream distinct simulations without calling a server", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected request");
  });
  const api = createDemoApi();
  const channels = [];
  for (const p of ["icmp", "udp", "tcp"]) {
    const lane = await api.createTrace({ ...options, mode: "compare", port: "8080" }, p);
    const updates = [];
    api.subscribe(lane, (result) => updates.push(result));
    channels.push(updates);
  }
  for (let i = 0; i < 12; i++) t.mock.timers.tick(200);
  const lanes = channels.map((updates) => updates.at(-1));
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(new Set(lanes.map((l) => l.resolvedIp)).size, 1);
  assert.deepEqual(
    lanes.map((l) => l.port),
    [undefined, 33434, 443],
  );
  assert.deepEqual(
    lanes.map((l) => !!terminal(l)),
    [true, false, true],
  );
  for (const updates of channels) {
    assert.equal(updates[0].hops.length, 1);
    assert.equal(updates.at(-1).running, false);
    assert.equal(updates.filter((u) => u.done).length, 1);
    assert.equal(updates.length, updates.at(-1).hops.length);
  }
  assert.equal((await api.historyPage("example.test")).total, 3);
});

test("the hop limit, port, query count and cancellation apply to the current run", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const api = createDemoApi();
  await assert.rejects(api.createTrace({ ...options, target: "user@example.test/path" }, "tcp"));
  const lane = await api.createTrace({ ...options, port: "8443", queries: "7", maxHops: "2" }, "tcp");
  const updates = [];
  api.subscribe(lane, (result) => updates.push(result));
  t.mock.timers.tick(200);
  t.mock.timers.tick(200);
  const done = updates.at(-1);
  assert.equal(terminal(done), undefined);
  assert.equal(done.port, 8443);
  assert.equal(done.hops.length, 2);
  assert.equal(done.hops[1].sent, 7);
  assert.equal(done.done, true);
  const second = await api.createTrace(options, "tcp");
  api.subscribe(second, (result) => updates.push(result));
  t.mock.timers.tick(200);
  await api.cancelTrace(second.id);
  await api.cancelTrace(second.id);
  t.mock.timers.tick(3000);
  assert.equal(updates.length, 4);
  assert.equal(updates.at(-1).summary.stopped, true);
  assert.equal(updates.at(-1).hops.length, 1);
  assert.equal((await api.readTrace(second.id)).running, false);
});

test("monitoring keeps cumulative counts and the last 120 replies, then stops on request or timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const api = createDemoApi();
  const opts = { ...options, mode: "mtr" };
  const lane = await api.createTrace(opts, "icmp");
  let current;
  api.subscribe(lane, (result) => {
    current = result;
  });
  for (let i = 0; i < 160; i++) t.mock.timers.tick(1000);
  const third = current.hops[2];
  assert.equal(third.sent, 160);
  assert.equal(third.recv, 128);
  assert.equal(third.rtts.length, 120);
  await api.cancelTrace(lane.id);
  assert.equal(current.summary.rounds, 160);
  assert.equal(current.running, false);
  const another = await api.createTrace(opts, "icmp");
  api.subscribe(another, (result) => {
    current = result;
  });
  t.mock.timers.tick(30 * 60 * 1000);
  assert.equal(current.id, another.id);
  assert.ok(current.summary.stopped);
  assert.equal(current.running, false);
});

test("closing a subscription stops callbacks and history is bounded per page", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const api = createDemoApi();
  const lane = await api.createTrace(options, "udp");
  const close = api.subscribe(lane, () => assert.fail("Stale callback"));
  close();
  await api.cancelTrace(lane.id);
  t.mock.timers.tick(2000);
  assert.equal((await api.historyPage()).total, 4);
  for (let i = 0; i < 53; i++) {
    const item = await api.createTrace({ ...options, maxHops: "1" }, "icmp");
    api.subscribe(item, (result) => assert.ok(result.done));
    t.mock.timers.tick(200);
  }
  assert.equal((await api.historyPage()).total, 50);
});
