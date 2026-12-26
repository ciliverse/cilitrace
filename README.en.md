# <img src="web/src/mark.svg" alt="" width="32" height="32"> CiliTrace

[简体中文](README.md) · **English** · [Live demo](https://cilitrace.cillian.website/?lang=en) · [Quick start](#start-locally) · [Data sources](#data-sources-and-licenses) · [HTTP API](#local-http-api) · [AGPL-3.0](LICENSE)

**CiliTrace is a self-hosted IPv4 traceroute and MTR tool.** Compare ICMP, UDP and TCP routes to one destination. Select a hop on the latency chart to inspect the responding address, network and estimated location. Use the web UI or the Go CLI in English or Simplified Chinese.

![CiliTrace displaying a route on a 3D globe alongside per-hop latency and replies](docs/globe.png)

The preview uses a simulated route and documentation IP addresses. [View the flat map in Chinese](docs/route-map.png)

## Interactive demo

[Open the demo](https://cilitrace.cillian.website/?lang=en). Choose **Pacific** to follow a route across the date line, or select **Silent UDP** and then **Try TCP** to compare replies.

The browser simulates routes, replies and latency using documentation IP addresses and AS numbers. Your target stays in the page as a label. The demo sends no target to a server, performs no DNS lookup for it, and sends no probes. The page holds up to 50 traces in memory. Refreshing restores the examples. Exports identify the data as simulated.

After installing dependencies in `web/`, run `pnpm build:demo` and publish only the static files in `web/dist-demo/`. This build excludes the probe client and needs no Go server, database or API proxy. The standard `pnpm build` still produces `web/dist/` for local tracing.

## Start locally

Use Go 1.26 or newer, Node.js 22.18 or newer (24 or 26 recommended), and pnpm 10.

```bash
git clone https://github.com/ciliverse/cilitrace.git
cd cilitrace
go build -o cilitrace ./cmd/cilitrace
cd web
pnpm install --frozen-lockfile
pnpm build
cd ..
./cilitrace serve
```

Open [CiliTrace in English](http://127.0.0.1:8787/?lang=en). Try `127.0.0.1` for a local loopback test. To display estimated public IP locations and network names, supply [city and ASN databases](#data-sources-and-licenses) separately.

For development, leave the backend running and run `pnpm dev` from `web/` in a second terminal. The [development UI](http://127.0.0.1:5176/?lang=en) proxies `/api` to the backend.

The default options are `--addr 127.0.0.1:8787 --db data/cilitrace.db --web web/dist`. The machine running the backend sends the probes. History stays in local SQLite. Map geometry, city labels and fonts load locally.

> [!IMPORTANT]
> Keep this unauthenticated service bound to loopback. When reporting issues, replace real targets, hostnames and addresses with examples such as `example.test` and `192.0.2.1`. Keep credentials, databases and unredacted screenshots or traces out of public reports.

## Languages

Use the language button in the header to switch between English and Simplified Chinese without restarting a trace. A URL with `?lang=en` or `?lang=zh` overrides your saved choice. On a first visit, Chinese browser locales use Simplified Chinese and other locales use English. You can combine a language with a local trace ID using `?lang=en&trace=<id>`.

The CLI reads `CILITRACE_LANG=en` or `CILITRACE_LANG=zh` before system locale settings. It can run independently of the web server.

```bash
CILITRACE_LANG=en ./cilitrace help
CILITRACE_LANG=en ./cilitrace trace -p udp -m 10 -q 2 127.0.0.1
./cilitrace trace -p tcp -port 443 -json 127.0.0.1
```

On Linux, CiliTrace uses sockets and IP_RECVERR. ICMP ping sockets depend on the system's `net.ipv4.ping_group_range`. Raw ICMP and the system traceroute program are fallback options. Set `CILITRACE_PROBE=traceroute` to use the system traceroute command exclusively.

## Explore a route

- **Traceroute** accepts a domain, IPv4 address or HTTP(S) URL. A URL supplies the hostname. Choose the port in Settings. Defaults are 30 hops, 3 probes per hop and a 90-second timeout. UDP defaults to port 33434 and TCP to 443.
- **Monitor** sends one probe per hop per round for up to 30 minutes. Counts cover the whole session. Average RTT and jitter (population standard deviation) use the last 120 replies per hop. Stop to save the current measurements.
- **Compare** runs ICMP, UDP and TCP together. If DNS returns different addresses for each protocol, account for that when comparing the routes.
- **History** supports searching by domain, IP or protocol. Compare another trace to the same target to overlay latency and filter for changed addresses or reply states. Refreshing an active trace reattaches to the existing session.
- **Export** copies a text report or downloads the current map as PNG, hop data as CSV, or the full record as JSON. CSV separates database place names from validated map coordinates. JSON retains the original data and the location assessment.

### Interpret the map

Drag to pan, scroll or pinch to zoom, and double-click to reset. Click a marker to cycle through hops sharing a location. The information button beside the map title lists the mapped hops. Dashed lines span gaps. A blue destination marker requires a reply from the target and a usable location. A silent UDP destination may still serve HTTPS.

IP locations are approximate. Registration addresses, city centers and anycast can be misleading. Private or reserved IPs, silent hops, multiple responders and conflicting or missing coordinates stay in the hop list. Choose **Uncertain** to review excluded estimates. CiliTrace checks locations against the shortest measured round-trip times and a small set of hostname hints. These checks cannot establish the physical path of a cable. A gap in the chart means no measurement. Intermediate routers may filter or rate-limit replies.

## Data sources and licenses

Open **Sources** below either view for the dataset versions, provider links, database build dates and license notices. A [local copy of the data notices](web/public/assets/licenses/data-sources.txt) ships with the web build.

| Layer | Data and terms |
| --- | --- |
| Map | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 4.1.0 country outlines and coastlines, public domain. [world-atlas](https://github.com/topojson/world-atlas) 2.0.2 supplies TopoJSON under the [ISC license](web/public/assets/licenses/world-atlas.txt). CiliTrace builds local Web Mercator tiles from the 1:10,000,000 outlines. |
| Globe | The same Natural Earth release at 1:110,000,000, supplemented with features from 1:50,000,000 and drawn using the d3-geo orthographic projection. |
| City labels | [Natural Earth Populated Places](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) 5.1.2, public domain. The build includes 2,445 bilingual labels. Hop coordinates come from IP data. |
| IP data | [IP Geolocation by DB-IP](https://db-ip.com). [DB-IP Lite](https://db-ip.com/db/lite.php) uses [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep a clickable DB-IP attribution on pages that use its data. [MaxMind GeoLite](https://www.maxmind.com/en/geolite/eula) and other databases have separate terms. |
| Code and fonts | Vite builds `/assets/licenses/third-party.txt` from installed package licenses. Inter and IBM Plex Mono ship with their [OFL notices](web/public/assets/licenses/). |

Provide your own MMDB files using `CILITRACE_CITY_MMDB` and `CILITRACE_ASN_MMDB`. The defaults check `data/GeoLite2-City.mmdb` and `data/GeoLite2-ASN.mmdb`, then `data/dbip-city-lite.mmdb` and `data/dbip-asn-lite.mmdb` independently. Tracing works without an IP database. New records store the database provider and build date when available. Older traces may have no source metadata. Check their original license before redistributing results. The project license covers the project code. Individual third-party terms still apply.

To regenerate the city labels, download the [Populated Places archive](https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_populated_places.zip) and run `uv run web/scripts/cities.py /path/to/ne_10m_populated_places.zip`. Normal builds use the checked-in JSON.

## Local HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | Health, schema version and configured databases |
| POST | `/api/v1/traces` | Start with target, protocol, port, maxHops (1–64), queries (1–10) and continuous |
| GET | `/api/v1/traces?q=&limit=40&offset=0` | Search history with up to 100 results per page |
| GET | `/api/v1/traces/:id` | Active snapshot or saved trace |
| GET | `/api/v1/traces/:id/events` | Live or replayed SSE. Replace hop snapshots by TTL until a done or error event. |
| POST | `/api/v1/traces/:id/cancel` | Stop a trace |
| DELETE | `/api/v1/traces/:id` | Delete a trace |
| DELETE | `/api/v1/traces` | Cancel ongoing traces and clear history |

Schema 3 adds optional `countryEn`, `cityEn`, `countriesEn` and `errorEn` alongside the original fields. Health, create and history list responses include `sources`. A saved trace uses `summary.sources`. An empty object indicates no database was loaded. A missing field means the provider is unknown. Local file paths are omitted.

## Verify changes

```bash
go test -race ./...
go vet ./...
cd web
pnpm test
pnpm build
```

CiliTrace is distributed under [AGPL-3.0](LICENSE).
