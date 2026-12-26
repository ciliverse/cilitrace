import { useLanguage } from "./Language";
import { useEffect, useRef, useState } from "react";
import { deleteTrace, historyPage } from "@trace-api";
import { Dialog } from "./Controls";
import { SourceLinks } from "./Sources";
import { protocolOf, timeOf, regions } from "./route";
import { Icon } from "./ui";
import type { HistoryItem, HistoryPage, Lane } from "./types";

type Props = {
  active?: Lane;
  running: boolean;
  onOpen: (id: string, compare: boolean) => Promise<void>;
  onClose: () => void;
  onDelete: (id: string) => void;
  total: number;
};

export function History({ active, running, onOpen, onClose, onDelete, total }: Props) {
  const { lang, t } = useLanguage();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<HistoryPage>({ traces: [], total: 0 });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [refresh, change] = useState(0);
  const [pending, mark] = useState<HistoryItem | "all">();
  const version = useRef(0);
  async function fetchPage(q: string, offset: number, key: number) {
    setError("");
    setBusy(true);
    try {
      const data = await historyPage(q, offset);
      if (version.current !== key) return;
      setPage((prev) => (offset ? { ...data, traces: [...prev.traces, ...data.traces] } : data));
    } catch {
      if (version.current === key) setError(t.historyFailed);
    } finally {
      if (version.current === key) setBusy(false);
    }
  }
  useEffect(() => {
    const key = ++version.current;
    setBusy(true);
    const timer = setTimeout(() => void fetchPage(query, 0, key), query ? 180 : 0);
    return () => {
      clearTimeout(timer);
      version.current++;
    };
  }, [query, refresh, total]);
  async function remove() {
    if (!pending) return;
    const id = pending === "all" ? "" : pending.id;
    setBusy(true);
    try {
      await deleteTrace(id);
      onDelete(id);
      change((n) => n + 1);
    } catch {
      setError(t.deletionFailed);
    } finally {
      mark(undefined);
      setBusy(false);
    }
  }
  async function open(id: string, compare = false) {
    setBusy(true);
    try {
      await onOpen(id, compare);
      onClose();
    } catch {
      setError(t.detailFailed);
      setBusy(false);
    }
  }

  return (
    <Dialog title={t.history} onClose={onClose} side>
      <div className="history-tools">
        <label className="target">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            type="search"
            placeholder={t.search}
            aria-label={t.searchHistory}
          />
        </label>
        <div>
          <span>{t.records(page.total)}</span>
          <button
            type="button"
            disabled={running || busy || !total}
            className="text-button"
            onClick={() => mark("all")}
          >
            {t.clearAll}
          </button>
        </div>
        {page.sources?.simulated && <p>{t.demoHistory}</p>}
        {running ? <p>{t.waitForTrace}</p> : active?.hops.length ? <p>{t.compareHint}</p> : null}
      </div>
      {error && (
        <p className="error">
          {error} <button onClick={() => change((n) => n + 1)}>{t.reload}</button>
        </p>
      )}
      <div className="history-scroll">
        {!page.traces.length && (
          <div className="empty">
            <Icon name="history" size={28} />
            {busy ? t.loading : query ? t.noMatches : t.historyEmpty}
          </div>
        )}
        {page.traces.map((item) => {
          const current = item.id === active?.id;
          const compare =
            !current &&
            active?.target.toLowerCase() === item.target.toLowerCase() &&
            active.hops.length > 0 &&
            item.hops > 0;
          const protocol = protocolOf(item);
          return (
            <div key={item.id} className={"history-item" + (current ? " current" : "")}>
              <button
                type="button"
                className="open-record"
                disabled={running || busy}
                onClick={() => void open(item.id)}
              >
                <strong>
                  <span className="protocol-label">
                    {protocol.toUpperCase()}
                    {item.summary?.port ? ":" + item.summary.port : ""}
                  </span>
                  <span>{item.target}</span>
                  {item.summary?.continuous && <small>MTR</small>}
                </strong>
                <span className="history-info">
                  {(lang === "en" && item.error ? item.errorEn || t.failed : item.error) ||
                    [item.resolvedIp, t.hops(item.hops), regions(item.summary, lang).join(" / ")]
                      .filter(Boolean)
                      .join(" · ")}
                </span>
                <time>{timeOf(item.createdAt, true, lang)}</time>
              </button>
              {current && <span className="current-mark">{t.current}</span>}
              {compare && (
                <button
                  type="button"
                  disabled={running || busy}
                  className="compare-button"
                  onClick={() => void open(item.id, true)}
                >
                  {t.compareItem}
                </button>
              )}
              <button
                type="button"
                aria-label={t.deleteLabel(item.target)}
                className="icon-btn danger"
                disabled={running || busy}
                onClick={() => mark(item)}
              >
                <Icon name="trash" />
              </button>
            </div>
          );
        })}
        {page.total > page.traces.length && (
          <button
            type="button"
            className="load-more"
            disabled={busy}
            onClick={() => void fetchPage(query, page.traces.length, ++version.current)}
          >
            {busy ? t.loading : t.more}
          </button>
        )}
      </div>
      {page.traces.length > 0 && (
        <div className="history-sources">
          <SourceLinks
            sources={page.traces.map((item) => item.summary?.sources)}
            configured={page.sources}
          />
        </div>
      )}
      {pending && (
        <Dialog title={pending === "all" ? t.clearHistory : t.deleteTrace} onClose={() => mark(undefined)}>
          <div className="settings">
            <p>
              {pending === "all"
                ? t.deleteAll(total)
                : t.deleteOne(pending.target, timeOf(pending.createdAt, true, lang))}{" "}
              {t.cannotUndo}
            </p>
            <div className="dialog-actions">
              <button className="secondary" onClick={() => mark(undefined)}>
                {t.cancel}
              </button>
              <button className="primary stop" disabled={busy} onClick={() => void remove()}>
                {t.confirm}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
