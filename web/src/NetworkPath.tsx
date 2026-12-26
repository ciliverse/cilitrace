import { useLanguage } from "./Language";
import type { Strings } from "./i18n";
import { regions, avg, category, describe, ms, statusOf, ttlLabel } from "./route";
import type { Hop, Lane } from "./types";
import { Icon } from "./ui";

// 只合并连续的同一网络。折返、静默和缺失 ASN 都保留在路径中。
function networks(lane: Lane, t: Strings) {
  const result: { key: string; name: string; hops: Hop[] }[] = [];
  for (const h of lane.hops) {
    const status = statusOf(h, lane.locations);
    const name = h.timeout
      ? t.noResponse
      : status === "multiple"
        ? t.multiResponse
        : h.private
          ? t.localNetwork
          : status === "reserved"
            ? t.reserved
            : h.place?.org || h.place?.asn || t.unknownNetwork;
    const key = h.timeout
      ? "silent"
      : status === "multiple"
        ? "multiple"
        : h.private
          ? "local"
          : h.place?.asn || h.place?.org || "unknown";
    const last = result.at(-1);
    if (last && last.key === key) last.hops.push(h);
    else result.push({ key, name, hops: [h] });
  }
  return result;
}

export function NetworkPath({ lane, onSelect }: { lane: Lane; onSelect: (ttl: number) => void }) {
  const { t, lang } = useLanguage();
  const list = networks(lane, t);
  const countries = regions(lane.summary, lang);
  return (
    <div className="network-list">
      <div className="region-list">
        <Icon name="globe" size={15} />
        {t.regions}
        <strong>{countries.join(" · ") || (lane.running ? t.tracing : t.none)}</strong>
      </div>
      {list.map(({ name, key, hops }) => {
        const located = hops.filter((h) => statusOf(h, lane.locations) === "mapped");
        const locations = [...new Set(located.map((h) => describe(h, lang)))];
        const uncertain = hops.filter((h) => category(statusOf(h, lane.locations)) === "doubtful").length;
        const last = hops.at(-1)!;
        return (
          <button type="button" className="as-row" key={hops[0].ttl} onClick={() => onSelect(hops[0].ttl)}>
            <span className="as-ttl mono">#{ttlLabel(hops.map((h) => h.ttl))}</span>
            <span className="as-content">
              <strong>{name}</strong>
              <small>
                {[
                  key.startsWith("AS") && name !== key ? key : "",
                  locations.join(" → "),
                  uncertain ? t.uncertainHops(uncertain) : "",
                ]
                  .filter(Boolean)
                  .join(" · ") || t.hops(hops.length)}
              </small>
            </span>
            <span className="mono" title={t.hopNo(last.ttl) + " · " + t.mean}>
              {ms(avg(last))}
            </span>
            <Icon name="right" size={13} />
          </button>
        );
      })}
    </div>
  );
}
