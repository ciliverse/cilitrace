import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import geojsonvt from "geojson-vt";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { Plugin } from "vite";

function countries(scale: string) {
  const require = createRequire(import.meta.url);
  const world: Topology = require(`world-atlas/countries-${scale}m.json`);
  return feature(world, world.objects.countries as GeometryCollection) as FeatureCollection<
    Polygon | MultiPolygon
  >;
}

// Natural Earth 在反经线处用 ±180° 表示同一端点。把端点移回所在环
// 的一侧，再交给平面切片器，否则斐济、俄罗斯会出现横贯全球的边线。
export function unwrapRing(ring: number[][]) {
  const side = ring.find(([lon]) => Math.abs(lon) < 179.99999);
  if (!side || !ring.some(([lon], i) => i > 0 && Math.abs(lon - ring[i - 1][0]) > 180)) return ring;
  const out = ring.map(([lon, lat]) => [Math.abs(lon) > 179.99999 ? Math.sign(side[0]) * 180 : lon, lat]);
  // 绕南极一周的外环在投影下需沿地图下边缘闭合。
  for (let i = 1; i < out.length; i++) {
    const [a, lat] = out[i - 1],
      [b] = out[i];
    if (Math.abs(b - a) > 180 && lat < -80) {
      out.splice(i, 0, [180, -90], [-180, -90]);
      break;
    }
  }
  return out;
}

// Read the installed license texts, including transitive dependencies under pnpm.
// Development and production serve the same notices without a runtime network request.
function notices() {
  const root = createRequire(import.meta.url);
  const fromReactDOM = createRequire(root.resolve("react-dom"));
  const fromGeo = createRequire(root.resolve("d3-geo"));
  const fromArray = createRequire(fromGeo.resolve("d3-array"));
  const entries = [
    root.resolve("world-atlas/package.json"),
    root.resolve("topojson-client"),
    root.resolve("geojson-vt"),
    root.resolve("d3-geo"),
    fromGeo.resolve("d3-array"),
    fromArray.resolve("internmap"),
    root.resolve("react"),
    root.resolve("react-dom"),
    fromReactDOM.resolve("scheduler"),
  ];
  return entries
    .map((entry) => {
      let dir = dirname(entry);
      while (!existsSync(join(dir, "package.json")) && dirname(dir) !== dir) dir = dirname(dir);
      const { name, version, license } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      return (
        name +
        " " +
        version +
        " (" +
        license +
        ")\n\n" +
        readFileSync(join(dir, "LICENSE"), "utf8").trim() +
        "\n"
      );
    })
    .join("\n" + "=".repeat(72) + "\n\n");
}

function buildTiles() {
  const world = countries("10");
  for (const feature of world.features) {
    const g = feature.geometry;
    if (g.type === "Polygon") g.coordinates = g.coordinates.map(unwrapRing);
    else g.coordinates = g.coordinates.map((poly) => poly.map(unwrapRing));
  }
  const index = geojsonvt(world, {
    extent: 16384,
    maxZoom: 4,
    indexMaxZoom: 4,
    tolerance: 6,
    buffer: 64,
  });
  const tiles = new Map<string, string>();
  tiles.set("assets/licenses/third-party.txt", notices());
  for (const level of [0, 2, 4]) {
    const n = 2 ** level;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        const tile = index.getTile(level, x, y);
        const rings = tile?.features.flatMap((f) => f.geometry) ?? [];
        const path = rings.map((ring) => "M" + ring.join(" ") + "Z").join("");
        tiles.set(`assets/atlas/${level}-${x}-${y}.path`, path);
      }
    }
  }
  // 地球在屏幕上通常只有几百像素。保留小国和岛屿的轮廓，避免每帧遍历全部海岸线。
  const globe = countries("110");
  const ids = new Set(globe.features.map((f) => f.id));
  for (const f of countries("50").features) {
    if (f.id && !ids.has(f.id)) globe.features.push(f);
  }
  tiles.set(
    "assets/atlas/globe.json",
    JSON.stringify(globe, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)),
  );
  return tiles;
}

// 开发和生产共享同一份离线底图。浏览器只解析当前视野内的 Path2D。
export function atlas(): Plugin {
  return {
    name: "cilitrace-atlas",
    configureServer(server) {
      const tiles = buildTiles();
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0].slice(1);
        if (!path || !tiles.has(path)) return next();
        res.setHeader(
          "Content-Type",
          path.endsWith(".json") ? "application/json" : "text/plain; charset=utf-8",
        );
        res.end(tiles.get(path));
      });
    },
    generateBundle() {
      for (const [fileName, source] of buildTiles()) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
