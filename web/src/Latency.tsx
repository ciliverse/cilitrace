import { useLanguage } from "./Language";
import { memo, useEffect, useId, useRef, useState } from "react";
import { avg, ms, riseOf } from "./route";
import type { Hop, Lane } from "./types";
import { Icon } from "./ui";
import { clamp } from "./projection";

function ceiling(n: number) {
  if (n <= 1) return 1;
  const base = 10 ** Math.floor(Math.log10(n));
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((i) => i * base >= n) ?? 10) * base;
}

function segments(hops: Hop[]) {
  const result: Hop[][] = [];
  for (const h of hops) {
    if (avg(h) == null) continue;
    if (result.at(-1)?.at(-1)?.ttl !== h.ttl - 1) result.push([]);
    result.at(-1)!.push(h);
  }
  return result;
}

function LatencyInner({
  lane,
  baseline,
  selected,
  onSelect,
}: {
  lane: Lane;
  baseline?: Lane;
  selected?: number;
  onSelect: (ttl?: number) => void;
}) {
  const { t } = useLanguage();
  const el = useRef<HTMLDivElement>(null);
  const [hover, show] = useState<number>();
  const [size, setSize] = useState({ w: 600, h: 150 });
  const id = useId();
  const hops = lane.hops,
    before = baseline?.hops ?? [];
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ w: Math.max(200, width), h: Math.max(72, height) });
    });
    obs.observe(el.current!);
    return () => obs.disconnect();
  }, []);
  const { w, h } = size;
  const peak = Math.max(...[...hops, ...before].map((h) => avg(h) ?? 0), 0);
  const limit = ceiling(peak * 1.05);
  const rise = lane.running ? riseOf(hops) : (lane.summary?.biggestJump ?? riseOf(hops));
  const n = Math.max(1, hops.at(-1)?.ttl ?? 0, before.at(-1)?.ttl ?? 0);
  const left = limit >= 1000 ? 48 : 36,
    right = w - 12,
    top = 10,
    bottom = h - 24;
  const step = (right - left) / n;
  const x = (ttl: number) => left + step * (ttl - 0.5);
  const y = (v: number) => bottom - ((bottom - top) * v) / limit;
  const focused = hover ?? selected;
  const picked = hops.find((item) => item.ttl === focused);
  const old = before.find((item) => item.ttl === focused);
  const ticks = n <= 5 ? 1 : Math.ceil(n / Math.max(1, Math.floor((right - left) / 40)));
  const divisions = h > 135 ? 4 : 2;
  const silent = (hops.at(-1)?.ttl ?? 0) - (hops.filter((item) => !item.timeout).at(-1)?.ttl ?? 0);
  const path = (part: Hop[]) => part.map((p, i) => (i ? "L" : "M") + x(p.ttl) + "," + y(avg(p)!)).join("");
  return (
    <section className="panel latency">
      <div className="chart-title">
        <h2>
          <Icon name="pulse" size={18} />
          {t.latency} <small>ms</small>
        </h2>
        {baseline ? (
          <span className="compare-legend">
            <i />
            {t.thisTrace}
            <i />
            {t.baseline}
          </span>
        ) : rise && rise.deltaMs >= 5 ? (
          <button type="button" className="rise" title={t.jumpHint} onClick={() => onSelect(rise.toTtl)}>
            <span>{t.biggestJump}</span> #{rise.fromTtl} → #{rise.toTtl}{" "}
            <b>+{rise.deltaMs.toFixed(1)} ms</b>
          </button>
        ) : (
          <span className="avg-note">{t.mean}</span>
        )}
      </div>
      <div className="chart" ref={el} onMouseLeave={() => show(undefined)}>
        <svg aria-label={t.latencyChart} width="100%" height="100%" viewBox={`0 0 ${w} ${h}`}>
          <defs>
            <linearGradient id={id + "area"} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#39dcbc" stopOpacity=".26" />
              <stop offset="100%" stopColor="#39dcbc" stopOpacity=".01" />
            </linearGradient>
            <pattern id={id + "gap"} width="8" height="8" patternUnits="userSpaceOnUse">
              <path d="M0 8L8 0" stroke="#7995b61c" strokeWidth="1.2" />
            </pattern>
          </defs>
          {Array.from({ length: divisions + 1 }, (_, i) => {
            const v = (i * limit) / divisions;
            return (
              <g key={i}>
                <text x={left - 9} y={y(v) + 3} textAnchor="end">
                  {+v.toFixed(2)}
                </text>
                <path
                  d={`M${left} ${y(v)}H${right}`}
                  stroke="#29374c"
                  strokeDasharray={v ? "3 4" : undefined}
                />
              </g>
            );
          })}
          {hops
            .filter((item) => item.timeout)
            .map((item) => (
              <rect
                key={item.ttl}
                x={x(item.ttl) - step / 2}
                width={step + 0.3}
                y={top}
                height={bottom - top}
                fill={`url(#${id}gap)`}
              />
            ))}
          {!baseline && silent * step > 95 && silent > 0 && (
            <text x={right - (silent * step) / 2} y={(top + bottom) / 2 + 3} textAnchor="middle">
              {t.silentHops(silent)}
            </text>
          )}
          {segments(hops).map((part) => (
            <g key={part[0].ttl}>
              <path d={path(part) + `V${bottom}H${x(part[0].ttl)}Z`} fill={`url(#${id}area)`} />
              <path d={path(part)} fill="none" stroke="#47e6c5" strokeWidth={2} strokeLinejoin="round" />
            </g>
          ))}
          {segments(before).map((part) => (
            <g key={part[0].ttl}>
              <path d={path(part)} stroke="#91a8ff" strokeWidth="1.8" strokeDasharray="4 3" fill="none" />
              {part.map((hop) => (
                <circle key={hop.ttl} cx={x(hop.ttl)} cy={y(avg(hop)!)} r="2" fill="#91a8ff" />
              ))}
            </g>
          ))}
          {focused && <path d={`M${x(focused)} ${top}V${bottom}`} stroke="#c3d7f0" strokeDasharray="3 3" />}
          {Array.from({ length: hops.length || before.length ? n : 0 }, (_, i) => {
            const ttl = i + 1;
            const hop = hops.find((item) => item.ttl === ttl);
            const v = avg(hop);
            const on = ttl === focused;
            const tick =
              ttl === 1 ||
              ttl === n ||
              (ttl % ticks === 0 && (ttl - 1) * step > 20 && (n - ttl) * step > 20);
            return (
              <g key={ttl}>
                {tick && (
                  <text x={x(ttl)} y={bottom + 19} textAnchor="middle">
                    {ttl}
                  </text>
                )}
                {v != null ? (
                  <circle
                    cx={x(ttl)}
                    cy={y(v)}
                    r={on ? 5 : Math.min(3.6, step * 0.35)}
                    fill={on ? "#ffcb85" : "#121f30"}
                    stroke={on ? "#ffcb85" : "#4de6c7"}
                    strokeWidth={1.8}
                  />
                ) : (
                  hop && <path d={`M${x(ttl)} ${bottom - 4}v4`} stroke="#6a7e99" strokeWidth={1.5} />
                )}
                <rect
                  x={x(ttl) - step / 2}
                  width={step}
                  height={h}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-label={`${t.hopNo(ttl)} ${v == null ? t.silent : ms(v)}`}
                  onMouseEnter={() => show(ttl)}
                  onFocus={() => show(ttl)}
                  onBlur={() => show(undefined)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(ttl);
                    }
                  }}
                  onClick={() => onSelect(selected === ttl ? undefined : ttl)}
                />
              </g>
            );
          })}
        </svg>
        {hover != null && (
          <div
            className="chart-tip"
            style={{ left: clamp(x(hover) + (x(hover) > w / 2 ? -178 : 10), 0, w - 166) }}
          >
            <b>{t.hopNo(hover)}</b>
            <span>{picked?.ip ?? (picked ? t.silent : t.notProbed)}</span>
            <p>
              {t.mean} <strong>{ms(avg(picked))}</strong>
            </p>
            {baseline && (
              <p>
                {t.baseRtt} <strong>{ms(avg(old))}</strong>
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export const Latency = memo(LatencyInner);
