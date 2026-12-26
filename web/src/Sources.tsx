import { useState, type ReactNode } from "react";
import { Dialog } from "./Controls";
import { useLanguage } from "./Language";
import { dbipCredit, databaseName, geoLiteCredit, links, providers, traceSources } from "./provenance";
import type { DataSources, Lane } from "./types";
import { Icon } from "./ui";

function Link({ href, children, arrow = false }: { href: string; children: ReactNode; arrow?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      {arrow && <Icon name="external" size={12} />}
    </a>
  );
}

export function SourceLinks({
  sources,
  configured,
}: {
  sources: (DataSources | undefined)[];
  configured?: DataSources;
}) {
  const { t } = useLanguage();
  if (sources.some((s) => s?.simulated)) return <span>{t.demoData}</span>;
  const unknown = sources.some((s) => !s);
  const used = providers(sources);
  const fallback = !used.size && unknown && configured && providers([configured]).size > 0;
  const show = fallback ? providers([configured]) : used;
  return (
    <>
      {unknown && (
        <span>
          {sources.length > 1 && sources.some(Boolean) ? t.partiallyKnown : t.unrecorded}
          {fallback ? " · " + t.activeDb : ""}
        </span>
      )}
      {(show.has("dbip-lite") || show.has("dbip")) && <Link href={links.dbip}>{dbipCredit}</Link>}
      {(show.has("geolite2") || show.has("geoip2")) && (
        <Link href={links.maxmind}>{show.has("geolite2") ? "GeoLite data by MaxMind" : "MaxMind"}</Link>
      )}
      {show.has("custom") && <span>{t.customDb}</span>}
      {!unknown && !used.size && <span>{t.noDatabase}</span>}
    </>
  );
}

function Databases({ value, title }: { value: DataSources; title: string }) {
  const { lang, t } = useLanguage();
  const used = providers([value]);
  return (
    <div className="databases">
      <strong>{title}</strong>
      {(["city", "asn"] as const).map((key) => {
        const db = value[key];
        if (!db) return null;
        return (
          <div className="database-row" key={key}>
            <b>{key === "city" ? t.dbCity : t.dbAsn}</b>
            <span>{databaseName(db, lang)}</span>
            {db.built && <time dateTime={db.built}>{db.built}</time>}
          </div>
        );
      })}
      {!used.size && <p>{t.noDatabase}</p>}
      {(used.has("dbip-lite") || used.has("dbip")) && (
        <div className="source-links">
          <Link href={links.dbip}>{dbipCredit}</Link>
          {used.has("dbip-lite") && (
            <>
              <Link href={links.lite}>DB-IP Lite</Link>
              <Link href={links.cc} arrow>
                CC BY 4.0
              </Link>
            </>
          )}
        </div>
      )}
      {used.has("geolite2") && (
        <p lang="en">
          {geoLiteCredit}{" "}
          <Link href={links.geolite} arrow>
            GeoLite EULA
          </Link>
        </p>
      )}
      {(used.has("dbip") || used.has("geoip2") || used.has("custom")) && <p>{t.vendorTerms}</p>}
    </div>
  );
}

function SourceDetails({
  lane,
  configured,
  onClose,
}: {
  lane?: Lane;
  configured?: DataSources;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const saved = lane && traceSources(lane);
  const simulated = saved?.simulated || configured?.simulated;
  const same = (["city", "asn"] as const).every(
    (k) =>
      saved?.[k]?.provider === configured?.[k]?.provider && saved?.[k]?.built === configured?.[k]?.built,
  );
  return (
    <Dialog title={t.sourceTitle} onClose={onClose}>
      <div className="source-details">
        <section>
          <h3>
            <Icon name="globe" size={18} />
            {t.globeMap}
          </h3>
          <p>{t.boundaryData}</p>
          <dl>
            <div>
              <dt>{t.flat}</dt>
              <dd>{t.mapData}</dd>
            </div>
            <div>
              <dt>{t.globe}</dt>
              <dd>{t.globeData}</dd>
            </div>
            <div>
              <dt>
                <Link href={links.places}>{t.placeData}</Link>
              </dt>
              <dd>{t.labelData}</dd>
            </div>
          </dl>
          <div className="source-links">
            <Link href={links.earthTerms} arrow>
              Natural Earth · {t.publicDomain}
            </Link>
            <Link href="/assets/licenses/world-atlas.txt" arrow>
              world-atlas · ISC
            </Link>
          </div>
        </section>
        <section>
          <h3>
            <Icon name="pin" size={18} />
            {t.estimateData}
          </h3>
          {simulated ? (
            <p>{t.demoSources}</p>
          ) : (
            <>
              <p>{t.geoNote}</p>
              {saved && <Databases value={saved} title={lane?.replay ? t.savedDb : t.sessionDb} />}
              {lane && !saved && <p className="source-warning">{t.legacySource}</p>}
              {configured && (!saved || !same) && <Databases value={configured} title={t.activeDb} />}
              {!configured && !lane && <p>{t.unavailable}</p>}
            </>
          )}
        </section>
        <section>
          <h3>
            <Icon name="layers" size={18} />
            {t.licenses}
          </h3>
          <div className="source-links">
            <Link href="https://github.com/ciliverse/cilitrace" arrow>
              CiliTrace · AGPL-3.0
            </Link>
            <Link href="/assets/licenses/third-party.txt" arrow>
              {t.thirdParty}
            </Link>
            <Link href="/assets/licenses/Inter.txt">Inter · OFL</Link>
            <Link href="/assets/licenses/IBM-Plex-Mono.txt">IBM Plex Mono · OFL</Link>
          </div>
        </section>
        <p className="source-footnote">
          {simulated ? t.demoHistory : t.localData}{" "}
          <Link href="/assets/licenses/data-sources.txt">{t.dataNotices}</Link>
        </p>
      </div>
    </Dialog>
  );
}

export function MapCredits({ lane, configured }: { lane?: Lane; configured?: DataSources }) {
  const { t } = useLanguage();
  const [details, show] = useState(false);
  return (
    <>
      <div className="map-credits">
        <div className="credit-list">
          <Link href={links.earth}>Natural Earth</Link>
          <Link href={links.atlas}>world-atlas</Link>
          {lane || configured ? (
            <SourceLinks sources={[lane ? traceSources(lane) : configured]} configured={configured} />
          ) : null}
        </div>
        <button type="button" aria-haspopup="dialog" title={t.sourceTitle} onClick={() => show(true)}>
          <Icon name="layers" size={14} />
          {t.sources}
        </button>
      </div>
      {details && <SourceDetails lane={lane} configured={configured} onClose={() => show(false)} />}
    </>
  );
}
