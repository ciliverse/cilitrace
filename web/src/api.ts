import type { HistoryPage, Lane, Options, Protocol, Trace, TraceEvent } from "./types";
import { ports, type DataSources } from "./types";
import { strings } from "./i18n";

export class ApiError extends Error {
  readonly english: string;
  constructor(zh: string, en: string) {
    super(zh);
    this.english = en;
  }
}

const root = "/api/v1/traces";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(root + path, { signal: AbortSignal.timeout(8000), ...init });
  const result = await res.json().catch(() => null);
  if (!res.ok || result == null)
    throw new ApiError(
      result?.error || strings.zh.connectionFailed,
      result?.errorEn || strings.en.connectionFailed,
    );
  return result as T;
}

export function historyPage(query = "", offset = 0, limit = 30) {
  return request<HistoryPage>(`?q=${encodeURIComponent(query)}&offset=${offset}&limit=${limit}`);
}

export const readTrace = (id: string) => request<Trace>("/" + id);
export const deleteTrace = (id = "") => request(id ? "/" + id : "", { method: "DELETE" });
export const cancelTrace = (id: string) => request("/" + id + "/cancel", { method: "POST" });

export async function createTrace(options: Options, protocol: Protocol): Promise<Lane> {
  const { target, mode, queries, maxHops } = options;
  const port =
    protocol === "icmp"
      ? undefined
      : mode === "compare"
        ? ports[protocol]
        : Number(options.port) || ports[protocol];
  const continuous = mode === "mtr";
  const { id, sources } = await request<{ id: string; sources?: DataSources }>("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      target,
      protocol,
      port,
      continuous,
      queries: continuous ? 1 : Number(queries),
      maxHops: Number(maxHops),
    }),
  });
  if (!id) throw new ApiError(strings.zh.createFailed, strings.en.createFailed);
  return {
    id,
    sources,
    target,
    createdAt: new Date().toISOString(),
    resolvedIp: "",
    probe: "",
    protocol,
    port,
    continuous,
    locations: {},
    hops: [],
    running: true,
  };
}

// 每条连接按 TTL 合并快照，重连重放也不会重复累加样本。
// 使用一份局部状态，按批次提交给界面，结束时立即提交最后一批。
export function subscribe(lane: Lane, update: (l: Lane) => void) {
  const es = new EventSource(`${root}/${lane.id}/events`);
  const pending = new Map<number, Lane["hops"][number]>();
  let current = lane;
  let flushTimer = 0,
    reconnectTimer = 0,
    closed = false;
  function flush() {
    window.clearTimeout(flushTimer);
    flushTimer = 0;
    if (pending.size) {
      const byTtl = new Map(current.hops.map((h) => [h.ttl, h]));
      for (const [ttl, hop] of pending) byTtl.set(ttl, hop);
      pending.clear();
      current = { ...current, hops: [...byTtl.values()].sort((a, b) => a.ttl - b.ttl) };
    }
    update(current);
  }
  function close() {
    closed = true;
    es.close();
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(flushTimer);
  }
  function finish(error?: string, errorEn?: string) {
    if (closed) return;
    close();
    current = { ...current, error, errorEn, running: false, done: true };
    flush();
  }
  function receive(msg: MessageEvent) {
    if (closed) return;
    try {
      const ev = JSON.parse(msg.data) as TraceEvent;
      if (ev.traceId !== lane.id) return;
      if (ev.saveError) current = { ...current, saveError: ev.saveError };
      if (ev.type === "hop" && ev.hop) {
        current = {
          ...current,
          locations: ev.locations ?? {},
          resolvedIp: ev.resolvedIp ?? current.resolvedIp,
        };
        pending.set(ev.hop.ttl, ev.hop);
        if (!flushTimer) flushTimer = window.setTimeout(flush, lane.continuous ? 180 : 55);
      } else if (ev.type === "done" && ev.summary) {
        current = {
          ...current,
          summary: ev.summary,
          probe: ev.summary.probe,
          locations: ev.summary.locations ?? {},
          resolvedIp: ev.summary.resolvedIp,
        };
        finish();
      } else {
        finish(ev.error || strings.zh.incomplete, ev.errorEn || strings.en.incomplete);
      }
    } catch {
      finish(strings.zh.unreadable, strings.en.unreadable);
    }
  }
  es.addEventListener("hop", receive);
  es.addEventListener("done", receive);
  es.onopen = () => {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = 0;
  };
  es.onerror = (ev) => {
    if (ev instanceof MessageEvent) {
      receive(ev);
      return;
    }
    if (!reconnectTimer)
      reconnectTimer = window.setTimeout(
        () => finish(strings.zh.interrupted, strings.en.interrupted),
        8000,
      );
  };
  return close;
}
