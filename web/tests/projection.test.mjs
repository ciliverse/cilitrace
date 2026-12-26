import { strict as assert } from "node:assert";
import { test } from "node:test";
import { geoOrthographic } from "d3-geo";
import { unwrapRing } from "../atlas.ts";
import { fit, inverseY, longitudeSpan, mercator, project, wrap, zoom } from "../src/projection.ts";

const size = { w: 740, h: 360 };
const approx = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, [actual, expected].join(" vs "));

test("跨日期变更线使用最短跨度，两个点都落在视野内", () => {
  const points = [
    { lon: 179, lat: 1 },
    { lon: -179, lat: 2 },
  ];
  assert.deepEqual(longitudeSpan(points), { lon: -180, span: 2 });
  const camera = fit(points, size, "flat");
  const [a, b] = points.map((p) => project(p, camera, size, "flat"));
  assert.ok(a.x > 0 && b.x < size.w && a.x < b.x);
  assert.ok(b.y > 0 && a.y < size.h && b.y < a.y);
  assert.equal(wrap(-541), 179);
});

test("墨卡托坐标可逆，按鼠标缩放后焦点保持在同一像素", () => {
  for (const lat of [-85, -22.333, 0, 1.35208, 45, 85]) approx(inverseY(mercator(lat)), lat);
  const camera = { lat: 20, lon: 178, scale: 2400 };
  const stop = { lat: 10, lon: -165 };
  const before = project(stop, camera, size, "flat");
  const after = project(stop, zoom(camera, 3.2, "flat", size, before), size, "flat");
  approx(after.x, before.x);
  approx(after.y, before.y);
});

test("正射地球与底图投影一致，背面标记不会透出", () => {
  const cam = { lat: 24, lon: 103.82, scale: 164 };
  const ref = geoOrthographic()
    .scale(cam.scale)
    .rotate([-cam.lon, -cam.lat])
    .translate([size.w / 2, size.h / 2]);
  for (const point of [cam, { lat: 1.35208, lon: 103.82 }, { lat: 51.1, lon: 148 }]) {
    const xy = project(point, cam, size, "globe");
    const [x, y] = ref([point.lon, point.lat]);
    approx(xy.x, x);
    approx(xy.y, y);
  }
  assert.equal(project({ lat: -cam.lat, lon: cam.lon - 180 }, cam, size, "globe"), null);
});

test("平面底图在反经线两侧正确封边，不会横穿世界", () => {
  for (const sign of [-1, 1]) {
    const ring = [
      [sign * 178, 66],
      [-sign * 180, 65],
      [sign * 180, 66],
      [sign * 178, 66],
    ];
    const adjusted = unwrapRing(ring);
    assert.deepEqual(adjusted[1], [sign * 180, 65]);
    assert.equal(ring[1][0], -sign * 180);
    assert.deepEqual(adjusted[0], adjusted.at(-1));
  }
});
