import { strings } from "../i18n.ts";
import { ApiError, traceRequest } from "../traceRequest.ts";
import type { HistoryPage, Lane, Locations, Options, Protocol } from "../types.ts";
import { presets } from "./presets.ts";
import { finish, plan, sample, type Step } from "./routes.ts";

const sources = { simulated: true };
const probe = "simulation";
const maxRecords = 50;
const monitorLimit = 30 * 60 * 1000;

function advance(lane: Lane, steps: Step[], count: number): Lane {
  const locations: Locations = {};
  const hops = steps.slice(0, count).map((step, i) => {
    const hop = lane.continuous
      ? sample(step, 1, lane.hops[i])
      : (lane.hops[i] ?? sample(step, lane.summary?.queries ?? 3));
    if (!hop.timeout) locations[hop.ttl] = step.location;
    return hop;
  });
  return { ...lane, hops, locations };
}

// A fresh instance belongs to one page load. Only completed runs enter this bounded history.
export function createDemoApi() {
  let sequence = 0;
  let records: Lane[] = [];
  const active = new Map<string, () => void>();

  function prepare(options: Options, protocol: Protocol, time: number) {
    const params = traceRequest(options, protocol);
    const { resolvedIp, steps } = plan(params.target, protocol);
    const lane: Lane = {
      id: (++sequence).toString(16).padStart(6, "0") + "0000000000",
      createdAt: new Date(time).toISOString(),
      target: params.target,
      protocol,
      port: params.port,
      continuous: params.continuous,
      resolvedIp,
      sources,
      probe,
      locations: {},
      running: true,
      done: false,
      hops: [],
      summary: { ...params, resolvedIp, sources, probe, countries: [], networks: [] },
    };
    return { lane, steps: steps.slice(0, params.maxHops) };
  }

  // Include an older TCP path to the same destination for History → Compare.
  const now = Date.now();
  const examples = [{ ...presets[0], protocol: "tcp" } as const, presets[2], presets[1], presets[0]];
  examples.forEach(({ target, protocol }, i) => {
    const { lane, steps } = prepare(
      { target, protocol, mode: "once", queries: "3", maxHops: "30", port: "" },
      protocol,
      now - (examples.length - i) * 60_000,
    );
    records.unshift(finish(advance(lane, steps, steps.length)));
  });

  async function historyPage(query = "", offset = 0, limit = 30): Promise<HistoryPage> {
    const search = query.trim().toLowerCase();
    const matches = records.filter((l) =>
      [l.target, l.resolvedIp, l.protocol, String(l.port ?? "")].some((s) =>
        s.toLowerCase().includes(search),
      ),
    );
    return {
      total: matches.length,
      sources,
      traces: matches
        .slice(offset, offset + limit)
        .map(({ id, createdAt, target, resolvedIp, summary, hops }) => ({
          id,
          createdAt,
          target,
          resolvedIp,
          summary,
          probe,
          hops: hops.length,
        })),
    };
  }

  async function readTrace(id: string) {
    const record = records.find((l) => l.id === id);
    if (!record) throw new ApiError(strings.zh.missing, strings.en.missing);
    return record;
  }

  async function deleteTrace(id = "") {
    records = id ? records.filter((l) => l.id !== id) : [];
  }

  async function createTrace(options: Options, protocol: Protocol) {
    // Targets are display labels. Reject paths and credentials even though nothing is sent or persisted.
    const { target } = options;
    const labels = target.replace(/\.$/, "").split(".");
    if (
      target.length > 253 ||
      labels.some((s) => !/^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,62}$/u.test(s) || s.endsWith("-"))
    ) {
      throw new ApiError(strings.zh.invalidTarget, strings.en.invalidTarget);
    }
    return prepare(options, protocol, Date.now()).lane;
  }

  async function cancelTrace(id: string) {
    active.get(id)?.();
  }

  function subscribe(lane: Lane, update: (l: Lane) => void) {
    const { id, continuous, summary } = lane;
    const steps = plan(lane.target, lane.protocol).steps.slice(0, summary?.maxHops);
    const deadline = Date.parse(lane.createdAt) + monitorLimit;
    let current = lane;
    let timer: ReturnType<typeof setTimeout>;
    function close() {
      clearTimeout(timer);
      active.delete(id);
    }
    function done(stopped: boolean) {
      close();
      current = finish(current, stopped);
      records.unshift(current);
      if (records.length > maxRecords) records.pop();
      update(current);
    }
    function tick() {
      if (continuous && Date.now() >= deadline) return done(true);
      const count = continuous ? steps.length : current.hops.length + 1;
      current = advance(current, steps, count);
      if (!continuous && count >= steps.length) return done(false);
      timer = setTimeout(tick, continuous ? 1000 : 180);
      update(current);
    }
    active.set(id, () => done(true));
    timer = setTimeout(tick, 140);
    return close;
  }

  return { historyPage, readTrace, deleteTrace, createTrace, cancelTrace, subscribe } satisfies Omit<
    typeof import("../api.ts"),
    "ApiError"
  >;
}

export const { historyPage, readTrace, deleteTrace, createTrace, cancelTrace, subscribe } = createDemoApi();
export { ApiError };
