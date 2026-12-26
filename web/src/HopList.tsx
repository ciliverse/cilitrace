import { useLanguage } from "./Language";
import { memo, useEffect, useRef, useState } from "react";
import {
  avg,
  category,
  describe,
  difference,
  jitter,
  locationNote,
  ms,
  placeNames,
  statusOf,
  ttlLabel,
  type Filter,
  type Route,
} from "./route";
import { Icon } from "./ui";
import { NetworkPath } from "./NetworkPath";
import type { Hop, Lane } from "./types";
import { coords } from "./projection";

export type Selection = { selected?: number; onSelect: (ttl?: number) => void };
export type HopListProps = Selection & {
  lane: Lane;
  route: Route;
  baseline?: Lane;
  filter: Filter;
  setFilter: (filter: Filter) => void;
  copy: (text: string) => void;
};

function Spark({ rtts }: { rtts: number[] }) {
  const { t } = useLanguage();
  if (rtts.length < 2) return null;
  const last = rtts.slice(-32);
  const low = Math.min(...last);
  const range = Math.max(1, Math.max(...last) - low);
  const path = last
    .map((r, i) => (i ? "L" : "M") + (i / (last.length - 1)) * 72 + "," + (14 - ((r - low) / range) * 12))
    .join("");
  return (
    <svg width={72} height={16} aria-label={t.recentRtt}>
      <path d={path} stroke="#4bdec3" fill="none" strokeWidth="1.4" />
    </svg>
  );
}

const unreachable: Record<
  string,
  "netUnreachable" | "hostUnreachable" | "protocolUnreachable" | "prohibited"
> = {
  "!N": "netUnreachable",
  "!H": "hostUnreachable",
  "!P": "protocolUnreachable",
  "!X": "prohibited",
};

function Details({
  h,
  prior,
  lane,
  baseline,
  route,
  onSelect,
  copy,
}: HopListProps & { h?: Hop; prior?: Hop }) {
  const { lang, t } = useLanguage();
  const place = h?.place;
  const { country, city } = placeNames(place, lang);
  const status = h ? statusOf(h, lane.locations) : "silent";
  const simulated = lane.sources?.simulated;
  const showRaw = !!place && !h?.private && !!(place.city || place.country);
  const siblings = route.stops.find((p) => p.ttls.includes(h?.ttl ?? -1))?.ttls;
  const delta = h && prior && avg(h) != null && avg(prior) != null ? avg(h)! - avg(prior)! : null;
  return (
    <div className="hop-detail">
      {h && (
        <div data-kind={category(status)} className="location-note">
          <Icon name={category(status) === "doubtful" ? "alert" : "info"} />
          <span>{locationNote(h, lane.locations, lang, simulated)}</span>
        </div>
      )}
      {h?.ip && (
        <div className="detail-meta">
          <div>
            <b>{t.address}</b>
            <span className="mono">
              {(h.responders ?? [h.ip]).map((ip) => (
                <button
                  key={ip}
                  type="button"
                  className="copy-link"
                  onClick={() => copy(ip)}
                  title={t.copyIp}
                >
                  {ip}
                  <Icon name="copy" size={13} />
                </button>
              ))}
            </span>
          </div>
          {h.hostname && (
            <div>
              <b>{t.host}</b>
              <span className="mono">{h.hostname}</span>
            </div>
          )}
          {(place?.asn || place?.org) && (
            <div>
              <b>{t.network}</b>
              <span>
                {place.asn} {place.org}
              </span>
            </div>
          )}
          {showRaw && (
            <div>
              <b>{simulated ? t.demoData : t.database}</b>
              <span>
                {[country, city].filter(Boolean).join(" · ")}
                {place.located && place.lat != null && place.lon != null && (
                  <span className="mono"> · {coords({ lat: place.lat, lon: place.lon })}</span>
                )}
              </span>
            </div>
          )}
          {h.note && (
            <div>
              <b>{t.flag}</b>
              <span>
                {h.note} {t[unreachable[h.note]]}
              </span>
            </div>
          )}
          {siblings && siblings.length > 1 && (
            <div>
              <b>{t.siblings}</b>
              <div className="siblings">
                {siblings.map((ttl) => (
                  <button
                    key={ttl}
                    type="button"
                    aria-pressed={ttl === h.ttl}
                    onClick={() => onSelect(ttl)}
                  >
                    #{ttl}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {!!h?.rtts.length && (
        <>
          <div className="detail-metrics">
            <div>
              <small>{t.minRtt}</small>
              <b>{ms(Math.min(...h.rtts))}</b>
            </div>
            <div>
              <small>{t.maxRtt}</small>
              <b>{ms(Math.max(...h.rtts))}</b>
            </div>
            <div>
              <small>{t.jitter}</small>
              <b>{ms(jitter(h))}</b>
            </div>
            <div>
              <small>{t.loss}</small>
              <b>{h.sent > 0 ? ((1 - h.recv / h.sent) * 100).toFixed(1) + "%" : "—"}</b>
            </div>
          </div>
          <p className="samples">
            {t.samples(Math.min(10, h.rtts.length))}{" "}
            <span className="mono">
              {h.rtts
                .slice(-10)
                .map((t) => t.toFixed(2))
                .join("  ·  ")}
            </span>
          </p>
        </>
      )}
      {h?.timeout && <p>{t.sentWithoutReply(h.sent)}</p>}
      {status === "mapped" && (
        <button
          type="button"
          className="to-map text-button"
          onClick={() => document.querySelector(".map-panel")?.scrollIntoView({ block: "start" })}
        >
          <Icon name="map" size={14} />
          {t.toMap}
        </button>
      )}
      {baseline && (
        <div className="baseline-hop">
          <Icon name="compare" size={14} />
          {difference(h, prior, lang) || t.sameAddress} · {t.baseline}{" "}
          {prior?.ip ?? (prior ? t.silent : t.noHop)}
          {prior && avg(prior) != null && <span>{ms(avg(prior))}</span>}
          {delta != null && (
            <strong>
              {delta > 0 ? "+" : ""}
              {ms(delta)}
            </strong>
          )}
        </div>
      )}
    </div>
  );
}

type Row = { ttl: number; h?: Hop; prior?: Hop; group?: number[] };

function rowsOf({ lane, baseline, filter }: HopListProps, expanded: boolean) {
  const rows: Row[] = [];
  const before = new Map(baseline?.hops.map((h) => [h.ttl, h]));
  const now = new Map(lane.hops.map((h) => [h.ttl, h]));
  for (const ttl of [...new Set([...now.keys(), ...before.keys()])].sort((a, b) => a - b)) {
    const h = now.get(ttl);
    const prior = before.get(ttl);
    if (
      filter === "changed"
        ? !difference(h, prior)
        : filter !== "all" && (!h || category(statusOf(h, lane.locations)) !== filter)
    )
      continue;
    if (!expanded && h?.timeout && !baseline) {
      const prev = rows.at(-1);
      if (prev?.group && prev.group.at(-1) === ttl - 1) prev.group.push(ttl);
      else rows.push({ ttl, h, group: [ttl] });
    } else rows.push({ ttl, h, prior });
  }
  return rows;
}

function HopListInner(props: HopListProps) {
  const { lang, t } = useLanguage();
  const { lane, baseline, filter, setFilter, selected, onSelect, route } = props;
  const scroll = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [networks, showNetworks] = useState(false);
  const filters: [Filter, string, number][] = [
    ["all", t.all, Math.max(lane.hops.length, baseline?.hops.length ?? 0)],
    ["mapped", t.mapped, route.counts.mapped],
    ["doubtful", t.doubtful, route.counts.doubtful],
    ["private", t.private, route.counts.private],
    ["unknown", t.unknown, route.counts.unknown],
    ["silent", t.silent, route.counts.silent],
  ];
  const rows = rowsOf(props, expanded);
  if (baseline) filters.push(["changed", t.changed, rowsOf({ ...props, filter: "changed" }, true).length]);
  const maxRtt = Math.max(...lane.hops.map((h) => avg(h) ?? 0), 1);
  useEffect(() => {
    if (!scroll.current) return;
    if (selected == null) return;
    const row = scroll.current.querySelector<HTMLElement>(".hop-item.active");
    if (!row) return;
    const bounds = scroll.current.getBoundingClientRect(),
      rect = row.getBoundingClientRect();
    const top = rect.top - bounds.top;
    if (matchMedia("(max-width:1050px)").matches) {
      if (!document.querySelector(".enlarged") && (rect.top < 38 || rect.bottom > window.innerHeight)) {
        row.scrollIntoView({ block: "start" });
      }
    } else if (top < 2 || rect.bottom > bounds.bottom) scroll.current.scrollTop += top - 6;
  }, [selected, filter, expanded, networks]);
  useEffect(() => {
    if (selected != null || filter !== "all") showNetworks(false);
  }, [filter, selected]);
  useEffect(() => {
    if (scroll.current && !selected) scroll.current.scrollTop = 0;
  }, [filter, networks]);
  useEffect(() => {
    if (selected != null && lane.hops.find((h) => h.ttl === selected)?.timeout) setExpanded(true);
  }, [selected, lane.hops]);

  return (
    <div className="hop-list">
      <div className="table-actions">
        <div className="view-tabs" role="group" aria-label={t.detailView}>
          <button type="button" aria-pressed={!networks} onClick={() => showNetworks(false)}>
            <Icon name="route" size={16} />
            {t.hopsTab}
          </button>
          <button
            type="button"
            aria-pressed={networks}
            onClick={() => {
              setFilter("all");
              showNetworks(true);
            }}
          >
            <Icon name="stack" size={16} />
            {t.networksTab}
          </button>
        </div>
        {!networks && expanded && !baseline && (
          <button
            className="text-button"
            onClick={() => {
              setExpanded(false);
              onSelect(undefined);
            }}
          >
            {t.collapse}
          </button>
        )}
        {!networks && (
          <label className="filter">
            <select
              aria-label={t.filter}
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              {filters
                .filter(([key, , n]) => n > 0 || key === "all" || key === filter)
                .map(([key, title, count]) => (
                  <option key={key} value={key}>
                    {title} ({count})
                  </option>
                ))}
            </select>
            <Icon name="chevron" size={14} />
          </label>
        )}
      </div>
      {networks ? (
        <NetworkPath
          lane={lane}
          onSelect={(ttl) => {
            showNetworks(false);
            onSelect(ttl);
          }}
        />
      ) : (
        <>
          <div className="table-head hop-grid">
            <span>{t.hop}</span>
            <span>{t.addressColumn}</span>
            <span>{t.location}</span>
            <span className="reply-count" title={t.replies}>
              {t.replies}
            </span>
            <span>RTT (ms)</span>
            <i />
          </div>
          <div className="table-scroll" ref={scroll}>
            {rows.map(({ ttl, h, prior, group }) => {
              const active = selected === ttl;
              const status = h ? statusOf(h, lane.locations) : "silent";
              const kind = category(status),
                rtt = avg(h);
              const text = h ? (status === "mapped" ? describe(h, lang) : t[status]) : t.notProbed;
              const diff = baseline ? difference(h, prior, lang) : "";
              if (group && group.length > 1)
                return (
                  <button className="group-row" key={ttl} onClick={() => setExpanded(true)}>
                    <span className="mono">{ttlLabel(group)}</span>
                    <span className="dashed" />
                    {t.silentHops(group.length)} <Icon name="chevron" size={14} />
                  </button>
                );
              return (
                <div key={ttl} className={"hop-item" + (active ? " active" : "")} data-ttl={ttl}>
                  <button
                    type="button"
                    className="hop-grid hop-row"
                    data-kind={kind}
                    aria-expanded={active}
                    onClick={() => onSelect(active ? undefined : ttl)}
                  >
                    <span className="ttl mono">
                      <i />
                      <span className="sr-only">{t.hopNo(ttl)}</span>
                      <span aria-hidden="true">{String(ttl).padStart(2, "0")}</span>
                    </span>
                    <span className="ip-cell">
                      <b className="mono">{h?.ip ?? "—"}</b>
                      {diff ? (
                        <small className="diff">{diff}</small>
                      ) : (
                        h && (
                          <small title={h.hostname ?? h.place?.org}>
                            {h.note
                              ? (t[unreachable[h.note]] ?? h.note)
                              : h.private
                                ? h.hostname || t.localNetwork
                                : [h.place?.asn, h.place?.org].filter(Boolean).join(" ") ||
                                  h.hostname ||
                                  "—"}
                          </small>
                        )
                      )}
                    </span>
                    <span className="location" title={text}>
                      {kind === "mapped" && <Icon name="pin" size={13} />}
                      {kind === "doubtful" && <Icon name="alert" size={13} />}
                      <span>{text}</span>
                    </span>
                    <span
                      className={"responses mono" + (h && h.recv < h.sent && !h.timeout ? " partial" : "")}
                    >
                      <span className="sr-only">{t.replies}</span>
                      {h ? `${h.recv}/${h.sent}` : "—"}
                    </span>
                    <span className="rtt mono">
                      <span className="sr-only">{t.avgRttLabel}</span>
                      {rtt == null ? "—" : rtt.toFixed(1)}
                      {lane.continuous && h && h.rtts.length > 1 ? (
                        <Spark rtts={h.rtts} />
                      ) : (
                        rtt != null && (
                          <i>
                            <em style={{ width: Math.max(4, (rtt / maxRtt) * 100) + "%" }} />
                          </i>
                        )
                      )}
                    </span>
                    <Icon name="chevron" size={14} />
                  </button>
                  {active && <Details {...props} h={h} prior={prior} />}
                </div>
              );
            })}
            {lane.running && (
              <div className="waiting">
                <i />
                {lane.sources?.simulated ? t.demoRunning : lane.hops.length ? t.waiting : t.resolving}
              </div>
            )}
            {!lane.running && !rows.length && (
              <div className="waiting">{filter === "changed" ? t.unchanged : t.noHops}</div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
export const HopList = memo(HopListInner);
