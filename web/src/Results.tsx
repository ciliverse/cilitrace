import { useLanguage } from "./Language";
import { useEffect, useRef, useState } from "react";
import type { Lane, Protocol } from "./types";
import { avg, ms, statusText, terminal, timeOf } from "./route";
import { Icon } from "./ui";
import { download, traceText } from "./export";
import { HopList, type HopListProps } from "./HopList";

function Exports({
  lane,
  copy,
  flash,
}: {
  lane: Lane;
  copy: (s: string) => void;
  flash: (s: string) => void;
}) {
  const { lang, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(e: PointerEvent) {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="exports" ref={menu}>
      <button
        className="secondary export-button"
        type="button"
        aria-expanded={open}
        disabled={!lane.hops.length}
        onClick={() => setOpen(!open)}
      >
        <Icon name="download" size={16} />
        {t.export}
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="popup">
          <button
            onClick={() => {
              setOpen(false);
              copy(traceText(lane, lang));
            }}
          >
            <Icon name="copy" />
            {t.copyText}
          </button>
          {(
            [
              ["png", t.mapImage, "image"],
              ["csv", t.hopData, "data"],
              ["json", t.fullTrace, "file"],
            ] as const
          ).map(([type, title, icon]) => (
            <button
              key={type}
              type="button"
              onClick={async () => {
                setOpen(false);
                try {
                  await download(lane, type, lang);
                  flash(t.exported(type.toUpperCase()));
                } catch (e) {
                  flash(e instanceof Error ? e.message : t.exportFailed);
                }
              }}
            >
              <Icon name={icon} />
              {title} <small>{type.toUpperCase()}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type Props = HopListProps & {
  lanes: Lane[];
  selectLane: (p: Protocol) => void;
  onRetry: (p: Protocol) => void;
  clearBaseline: () => void;
  flash: (msg: string) => void;
  running: boolean;
};

function LanePicker({ lanes, lane, selectLane }: Pick<Props, "lanes" | "lane" | "selectLane">) {
  const { lang, t } = useLanguage();
  if (lanes.length < 2) return null;
  const ips = new Set(lanes.map((l) => l.resolvedIp).filter(Boolean));
  return (
    <>
      <div className="lane-options">
        {lanes.map((l) => {
          const end = terminal(l);
          const rtt = end?.responders?.length ? null : avg(end);
          return (
            <button
              type="button"
              key={l.protocol}
              aria-pressed={l === lane}
              onClick={() => selectLane(l.protocol)}
            >
              <b>{l.protocol.toUpperCase()}</b>
              <span>{rtt == null ? statusText(l, lang) : ms(rtt)}</span>
              <small>{t.repliesOf(l.hops.filter((h) => !h.timeout).length, l.hops.length)}</small>
            </button>
          );
        })}
      </div>
      {ips.size > 1 && <p className="trace-note">{t.differentIps}</p>}
    </>
  );
}

export function Results(props: Props) {
  const { lang, t } = useLanguage();
  const { lane, route, baseline, copy, flash, running, lanes, onRetry, clearBaseline } = props;
  const { target, resolvedIp, hops, protocol, summary } = lane;
  const reached = terminal(lane);
  const last = hops.filter((h) => !h.timeout).at(-1);
  const answered = hops.length - route.counts.silent;
  const measured = reached ?? last;
  const final = avg(measured);
  const rounds = summary?.rounds ?? Math.max(1, ...hops.map((h) => h.sent));
  const reserved = /^198\.(18|19)\./.test(resolvedIp);
  const next = protocol === "tcp" ? "udp" : "tcp";
  const suggest = !running && lanes.length === 1 && !reached && !summary?.stopped && !reserved && !!summary;
  const tone = lane.running ? "live" : reserved || !reached || summary?.stopped ? "warn" : "ok";

  return (
    <section className="panel results" aria-label={t.results}>
      <LanePicker {...props} />
      <div className="summary">
        <div className="summary-top">
          <h2 title={target}>{target}</h2>
          <span className={"badge " + tone} role="status">
            <i />
            {statusText(lane, lang)}
          </span>
          <Exports lane={lane} copy={copy} flash={flash} />
        </div>
        <div className="metadata">
          <span className="mono">
            {protocol.toUpperCase()}
            {lane.port ? ":" + lane.port : ""}
          </span>
          {!!resolvedIp && (
            <button
              type="button"
              className="copy-link mono"
              title={t.copyTargetIp}
              onClick={() => copy(resolvedIp)}
            >
              {resolvedIp}
              <Icon name="copy" size={13} />
            </button>
          )}
          {lane.continuous && <span>{t.round(rounds)}</span>}
          {!lane.running && (
            <time title={timeOf(lane.createdAt, true, lang)}>
              {lane.replay ? t.historyPrefix + " · " : ""}
              {timeOf(lane.createdAt, false, lang)}
            </time>
          )}
        </div>
        {!lane.error && (
          <dl className="metrics">
            <div>
              <dt>{t.responding}</dt>
              <dd>
                {answered}
                <small> / {hops.length}</small>
              </dd>
            </div>
            <div>
              <dt>{t.silent}</dt>
              <dd>
                {route.counts.silent}
                <small> {t.hopUnit(route.counts.silent)}</small>
              </dd>
            </div>
            <div>
              <dt>
                {reached && !reached.responders?.length
                  ? t.targetRtt
                  : measured
                    ? t.hopNo(measured.ttl) + " RTT"
                    : t.lastRtt}
              </dt>
              <dd>
                {final == null ? (
                  "—"
                ) : (
                  <>
                    {final.toFixed(1)}
                    <small> ms</small>
                  </>
                )}
              </dd>
            </div>
          </dl>
        )}
        {lane.error ? (
          <p className="error" role="alert">
            {lang === "en" ? lane.errorEn || t.failed : lane.error}
          </p>
        ) : reserved ? (
          <p className="trace-note">{t.fakeIp}</p>
        ) : (
          suggest && (
            <div className="trace-note">
              <Icon name="info" size={15} />
              <span>{t.noTargetReply(protocol.toUpperCase())}</span>
              <button type="button" onClick={() => onRetry(next)}>
                {t.retryProtocol(next.toUpperCase())}
                <Icon name="arrow" size={14} />
              </button>
            </div>
          )
        )}
        {baseline && (
          <div className="baseline-note">
            <Icon name="compare" size={15} />
            <span>
              {t.baseline} {baseline.protocol.toUpperCase()} · {timeOf(baseline.createdAt, false, lang)}
              {baseline.resolvedIp !== resolvedIp && (
                <strong>
                  {" "}
                  {t.differentIp} · {baseline.resolvedIp}
                </strong>
              )}
            </span>
            <button
              type="button"
              className="icon-btn"
              title={t.exitCompare}
              aria-label={t.exitCompare}
              onClick={clearBaseline}
            >
              <Icon name="close" />
            </button>
          </div>
        )}
      </div>
      {(!lane.error || lane.hops.length > 0) && (
        <HopList
          key={lane.id}
          lane={lane}
          route={route}
          baseline={baseline}
          selected={props.selected}
          onSelect={props.onSelect}
          filter={props.filter}
          setFilter={props.setFilter}
          copy={copy}
        />
      )}
    </section>
  );
}
