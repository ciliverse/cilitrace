import { useLanguage } from "./Language";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { strings, type Language } from "./i18n";
import { ApiError, cancelTrace, createTrace, historyPage, readTrace, subscribe } from "@trace-api";
import { DemoBar } from "./demo/DemoBar";
import { isDemo } from "./mode";
import { Controls, Header } from "./Controls";
import { copyText } from "./export";
import { History } from "./History";
import { Latency } from "./Latency";
import { MapPanel } from "./MapPanel";
import { replay, routeOf, type Filter } from "./route";
import { Results } from "./Results";
import { protocols, type DataSources, type Lane, type Options, type Protocol } from "./types";
import { Icon } from "./ui";

const defaults: Options = {
  target: "",
  protocol: "icmp",
  mode: "once",
  maxHops: "30",
  queries: "3",
  port: "",
};

function optionsOf(lane: Lane): Options {
  return {
    ...defaults,
    target: lane.target,
    protocol: lane.protocol,
    mode: lane.continuous ? "mtr" : "once",
    port: lane.port ? String(lane.port) : "",
    maxHops: String(lane.summary?.maxHops ?? 30),
    queries: lane.continuous ? "3" : String(lane.summary?.queries ?? 3),
  };
}

function updateUrl(...ids: string[]) {
  if (isDemo) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("trace");
  for (const id of ids) url.searchParams.append("trace", id);
  window.history.replaceState(null, "", url);
}

export default function App() {
  const { lang, t } = useLanguage();
  const [sources, setSources] = useState<DataSources>();
  const [options, setOptions] = useState(defaults);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [chosen, choose] = useState<Protocol>(defaults.protocol);
  const [baseline, setBaseline] = useState<Lane>();
  const [total, setTotal] = useState(0);
  const [online, setOnline] = useState<"online" | "offline" | "connecting">("connecting");
  const [opening, setOpening] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [history, showHistory] = useState(false);
  const [selected, setSelected] = useState<number>();
  const [filter, filterBy] = useState<Filter>("all");
  const [toast, setToast] = useState("");
  const [problem, setProblem] = useState<Record<Language, string>>();
  const toastTimer = useRef(0);
  const session = useRef(0);
  const streams = useRef<Array<() => void>>([]);
  const stopRequested = useRef(false);
  const lane = lanes.find((l) => l.protocol === chosen) ?? lanes[0];
  const running = opening || lanes.some((l) => l.running);
  const route = useMemo(() => routeOf(lane, lang), [lane, lang]);
  const flash = useCallback((msg: string) => {
    window.clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = window.setTimeout(() => setToast(""), 2200);
  }, []);
  const copy = useCallback(
    async (s: string) => flash((await copyText(s)) ? t.copied : t.copyFailed),
    [flash, t],
  );
  const setFilter = useCallback((v: Filter) => {
    filterBy(v);
    setSelected(undefined);
  }, []);
  const select = useCallback((ttl?: number) => {
    setSelected(ttl);
    if (ttl != null) filterBy("all");
  }, []);
  function resetView() {
    setBaseline(undefined);
    setFilter("all");
    setProblem(undefined);
  }

  function watch(items: Lane[], generation: number) {
    streams.current.forEach((close) => close());
    const live = items.filter((l) => l.running);
    let remaining = live.length;
    streams.current = live.map((item) =>
      subscribe(item, (updated) => {
        if (generation !== session.current) return;
        setLanes((old) => old.map((l) => (l.id === updated.id ? updated : l)));
        if (updated.saveError) setProblem({ zh: strings.zh.notSaved, en: strings.en.notSaved });
        if (!updated.running && --remaining === 0) {
          setStopping(false);
          void refresh();
        }
      }),
    );
  }

  async function refresh(restore = false) {
    const generation = session.current;
    try {
      const page = await historyPage("", 0, 1);
      setTotal(page.total);
      setSources(page.sources);
      setOnline("online");
      if (!restore || generation !== session.current) return;
      const explicit = isDemo ? [] : new URLSearchParams(window.location.search).getAll("trace");
      const ids = explicit.length ? [...new Set(explicit)].slice(0, 3) : page.traces.map((t) => t.id);
      if (ids.length) {
        const results = await Promise.allSettled(
          ids.filter((id) => /^[0-9a-f]{16}$/.test(id)).map(readTrace),
        );
        if (session.current !== generation) return;
        const found: Lane[] = [];
        for (const result of results) {
          if (result.status !== "fulfilled") continue;
          const item = replay(result.value);
          if (
            found.length &&
            (found[0].target !== item.target || found.some((l) => l.protocol === item.protocol))
          )
            continue;
          found.push(item);
        }
        if (found.length !== ids.length) flash(found.length ? t.someMissing : t.missing);
        if (!found.length) return;
        const current = found[0];
        setLanes(found);
        choose(current.protocol);
        setOptions({ ...optionsOf(current), ...(found.length > 1 ? { mode: "compare" } : {}) });
        watch(found, generation);
      }
    } catch {
      setOnline("offline");
    } finally {
      if (restore && session.current === generation) setRestoring(false);
    }
  }

  useEffect(() => {
    void refresh(true);
    return () => {
      session.current++;
      streams.current.forEach((close) => close());
      window.clearTimeout(toastTimer.current);
    };
  }, []);

  async function open(id: string, compare: boolean) {
    if (running) return;
    const generation = ++session.current;
    const result = replay(await readTrace(id));
    if (session.current !== generation) return;
    setRestoring(false);
    resetView();
    if (compare) {
      setBaseline(result);
      return;
    }
    setOptions(optionsOf(result));
    setLanes([result]);
    choose(result.protocol);
    updateUrl(id);
  }

  async function start(value: Options = options) {
    if (running || !value.target.trim()) return;
    let target = value.target.trim();
    if (/^https?:\/\//i.test(target)) {
      try {
        target = new URL(target).hostname;
      } catch {
        setProblem({ zh: strings.zh.invalidTarget, en: strings.en.invalidTarget });
        return;
      }
    }
    const next = { ...value, target };
    setOptions(next);
    const generation = ++session.current;
    streams.current.forEach((close) => close());
    streams.current = [];
    resetView();
    setRestoring(false);
    setOpening(true);
    setStopping(false);
    stopRequested.current = false;
    const requested = next.mode === "compare" ? protocols : [next.protocol];
    // 所有开始请求一起发出。部分失败时仍保留成功协议的结果和停止按钮。
    const outcomes = await Promise.allSettled(requested.map((p) => createTrace(next, p)));
    const created = outcomes.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (session.current !== generation) {
      await Promise.allSettled(created.map((l) => cancelTrace(l.id)));
      return;
    }
    setOpening(false);
    function failures(lang: Language) {
      return outcomes
        .flatMap((r, i) => {
          if (r.status === "fulfilled") return [];
          const reason =
            r.reason instanceof ApiError
              ? lang === "en"
                ? r.reason.english
                : r.reason.message
              : strings[lang].connectionFailed;
          return [requested[i].toUpperCase() + " · " + reason];
        })
        .join(" / ");
    }
    setProblem(
      created.length === requested.length ? undefined : { zh: failures("zh"), en: failures("en") },
    );
    if (!created.length) {
      void refresh();
      return;
    }
    setOnline("online");
    setLanes(created);
    choose(created[0].protocol);
    updateUrl(...created.map((l) => l.id));
    watch(created, generation);
    if (stopRequested.current) void stop(created);
  }

  async function stop(items = lanes) {
    stopRequested.current = true;
    setStopping(true);
    if (!items.some((l) => l.running)) return;
    const result = await Promise.allSettled(items.filter((l) => l.running).map((l) => cancelTrace(l.id)));
    if (result.some((r) => r.status === "rejected")) {
      setStopping(false);
      flash(t.stopFailed);
    }
  }

  function remove(id: string) {
    if (!id || id === baseline?.id) resetView();
    if (!id || lanes.some((l) => l.id === id)) {
      const remaining = id ? lanes.filter((l) => l.id !== id) : [];
      setLanes(remaining);
      resetView();
      updateUrl(...remaining.map((l) => l.id));
    }
    void refresh();
  }

  return (
    <div className="shell">
      <Header
        mode={options.mode}
        running={running}
        online={online}
        total={total}
        onHistory={() => showHistory(true)}
        onMode={(mode) => {
          session.current++;
          setRestoring(false);
          setOptions({ ...options, mode });
        }}
        retry={() => void refresh(!lane && !options.target)}
      />
      <main>
        {isDemo && (
          <DemoBar
            running={running}
            run={(target, protocol) => void start({ ...defaults, target, protocol })}
          />
        )}
        <Controls
          options={options}
          change={(v) => {
            session.current++;
            setRestoring(false);
            setOptions(v);
          }}
          start={() => void start()}
          stop={() => void stop()}
          running={running}
          stopping={stopping}
        />
        {problem && (
          <div className="error" role="alert">
            {problem[lang]}
            <button onClick={() => setProblem(undefined)} aria-label={t.dismiss}>
              <Icon name="close" />
            </button>
          </div>
        )}
        <div className="workspace">
          <div className="visuals">
            {restoring ? (
              <div className="panel map-panel" aria-busy="true" />
            ) : (
              <MapPanel
                configured={sources}
                onSelect={select}
                selected={selected}
                route={route}
                lane={lane}
                filter={filter}
                setFilter={setFilter}
              />
            )}

            {lane && (lane.hops.length > 0 || lane.running) && (
              <Latency lane={lane} baseline={baseline} selected={selected} onSelect={select} />
            )}
          </div>
          {lane ? (
            <Results
              lane={lane}
              lanes={lanes}
              baseline={baseline}
              route={route}
              running={running}
              onRetry={(protocol) => void start({ ...optionsOf(lane), protocol, port: "", mode: "once" })}
              selectLane={(p) => {
                choose(p);
                resetView();
              }}
              clearBaseline={resetView}
              flash={flash}
              copy={copy}
              filter={filter}
              setFilter={setFilter}
              selected={selected}
              onSelect={setSelected}
            />
          ) : (
            <section className="panel welcome">
              <h2>
                <Icon name="route" size={18} />
                {t.results}
              </h2>
              <div className="empty">
                <div className="empty-mark">
                  <Icon name="route" size={36} />
                </div>
                <strong>
                  {opening
                    ? t.starting
                    : online === "offline"
                      ? t.probeOffline
                      : isDemo
                        ? t.demoWelcome
                        : t.welcome}
                </strong>
                <p>{online === "offline" ? t.checkBackend : isDemo ? t.demoNote : t.explanation}</p>
                {total > 0 && (
                  <button className="secondary" onClick={() => showHistory(true)}>
                    <Icon name="history" />
                    {t.viewHistory}
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {history && (
        <History
          active={lane}
          running={running}
          total={total}
          onOpen={open}
          onClose={() => showHistory(false)}
          onDelete={remove}
        />
      )}
    </div>
  );
}
