import { useLanguage } from "./Language";
import { useEffect, useState } from "react";
import { MapCredits } from "./Sources";
import type { Lane, DataSources } from "./types";
import { coords, type View } from "./projection";
import { RouteMap } from "./Map";
import { locationNote, ttlLabel, type Filter, type Route } from "./route";
import { Icon } from "./ui";
import type { Selection } from "./HopList";

type Props = Selection & {
  lane?: Lane;
  configured?: DataSources;
  route: Route;
  filter: Filter;
  setFilter: (f: Filter) => void;
};

function preferredView(): View {
  try {
    return localStorage.getItem("cilitrace-view") === "globe" ? "globe" : "flat";
  } catch {
    return "flat";
  }
}

export function MapPanel({ lane, configured, route, selected, onSelect, filter, setFilter }: Props) {
  const { lang, t } = useLanguage();
  const [view, setView] = useState<View>(preferredView);
  const [large, enlarge] = useState(false);
  const { counts, stops } = route;
  const [info, explain] = useState(false);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        if (info) explain(false);
        else enlarge(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [info]);
  function applyFilter(next: Filter) {
    setFilter(next);
    enlarge(false);
    if (matchMedia("(max-width:1050px)").matches)
      requestAnimationFrame(() =>
        document.querySelector(".table-actions")?.scrollIntoView({ block: "start" }),
      );
  }
  const focused = lane?.hops.find((h) => h.ttl === selected);
  const at = stops.find((s) => s.ttls.includes(selected ?? -1));
  const singlePosition = !lane?.running && stops.length === 1;
  const silent = lane && lane.hops.length > 0 && !lane.running && !counts.mapped;
  return (
    <section className={"panel map-panel" + (large ? " enlarged" : "")} aria-label={t.mapTitle}>
      <div className="map-heading">
        <h2>
          <Icon name="map" size={18} />
          {t.mapTitle}
        </h2>
        <button
          type="button"
          className="explain"
          aria-expanded={info}
          title={t.mapInfo}
          aria-label={stops.length ? t.estimateCount(stops.length) + " · " + t.mapInfo : t.mapInfo}
          onClick={() => explain(!info)}
        >
          {stops.length > 0 && <span className="stop-count">{t.estimateCount(stops.length)}</span>}
          <Icon name="info" />
        </button>
        <div className="map-tabs segmented" role="group" aria-label={t.mapView}>
          {(["flat", "globe"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              onClick={() => {
                setView(mode);
                try {
                  localStorage.setItem("cilitrace-view", mode);
                } catch {
                  // 禁用本地存储时仍可切换视图。
                }
              }}
            >
              <Icon name={mode === "flat" ? "map" : "globe"} size={15} />
              {t[mode]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-btn expand"
          title={large ? t.exitFullscreen : t.fullscreen}
          aria-label={large ? t.exitFullscreen : t.fullscreen}
          onClick={() => enlarge(!large)}
        >
          <Icon name={large ? "shrink" : "expand"} size={17} />
        </button>
      </div>
      <div className="map-stage">
        <RouteMap key={view + lane?.id} route={route} view={view} selected={selected} onSelect={onSelect} />
        {info && (
          <div className="map-info">
            <div>
              <b>{t.mapInfo}</b>
              <button aria-label={t.closeInfo} className="icon-btn" onClick={() => explain(false)}>
                <Icon name="close" />
              </button>
            </div>
            {stops.length > 0 && (
              <ol className="mapped-places">
                {stops.map((s) => (
                  <li key={s.ttls[0]}>
                    <button
                      type="button"
                      onClick={() => {
                        explain(false);
                        onSelect(s.ttls[0]);
                      }}
                    >
                      <span className="mono">#{ttlLabel(s.ttls)}</span>
                      <span>
                        {s.label}
                        {s.target ? " · " + t.destination : ""}
                      </span>
                      <Icon name="right" size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <p>{configured?.simulated ? t.demoNote : t.mapHelp1}</p>
            <p>{t.mapHelp2}</p>
            <p>{t.mapHelp3}</p>
            {counts.doubtful > 0 && (
              <button
                className="text-button"
                onClick={() => {
                  explain(false);
                  applyFilter("doubtful");
                }}
              >
                {t.showUncertain(counts.doubtful)} →
              </button>
            )}
          </div>
        )}
        {!info && (focused || silent || singlePosition || lane?.running) && (
          <div className="map-status" role="status">
            {focused && lane ? (
              <>
                <span>
                  <b>#{focused.ttl}</b> {focused.ip ?? t.silent}{" "}
                  {at ? (
                    <em>
                      {at.label} · {coords(at)}
                    </em>
                  ) : (
                    locationNote(focused, lane.locations, lang, lane.sources?.simulated)
                  )}
                </span>
                {large && (
                  <button
                    className="text-button"
                    onClick={() => {
                      enlarge(false);
                      requestAnimationFrame(() =>
                        document.querySelector(".hop-item.active")?.scrollIntoView({ block: "nearest" }),
                      );
                    }}
                  >
                    {t.details}
                  </button>
                )}
                <button onClick={() => onSelect(undefined)} aria-label={t.deselect}>
                  <Icon name="close" size={15} />
                </button>
              </>
            ) : silent ? (
              t.noCoordinates
            ) : singlePosition ? (
              <>
                <Icon name="info" />
                {t.onePosition}
              </>
            ) : (
              <>
                <i />
                {t.traceProgress(lane?.hops.length ?? 0)}
              </>
            )}
          </div>
        )}
      </div>
      <div className="legend">
        {lane && lane.hops.length > 0 ? (
          (Object.keys(counts) as (keyof typeof counts)[]).map(
            (key) =>
              counts[key] > 0 && (
                <button
                  key={key}
                  type="button"
                  data-kind={key}
                  aria-pressed={filter === key}
                  title={t.filterBy(t[key])}
                  onClick={() => {
                    applyFilter(filter === key ? "all" : key);
                  }}
                >
                  <i />
                  {t[key]} <b>{counts[key]}</b>
                </button>
              ),
          )
        ) : (
          <span>{t.mapHint}</span>
        )}
      </div>
      <MapCredits lane={lane} configured={configured} />
    </section>
  );
}
