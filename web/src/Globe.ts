import { geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import type { FeatureCollection } from "geojson";
import type { Camera, Size } from "./projection";

let data: Promise<FeatureCollection> | undefined;
function countries() {
  if (!data) {
    data = fetch("/assets/atlas/globe.json")
      .then(async (response) => {
        if (!response.ok) throw Error("无法加载地球底图");
        return (await response.json()) as FeatureCollection;
      })
      .catch((err) => {
        data = undefined;
        throw err;
      });
  }
  return data;
}

const grid = geoGraticule10();

export async function drawGlobe(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  { w, h }: Size,
  valid: () => boolean,
) {
  const land = await countries();
  if (!valid()) return;
  const x = w / 2,
    y = h / 2,
    r = cam.scale;
  const projection = geoOrthographic()
    .scale(r)
    .translate([x, y])
    .rotate([-cam.lon, -cam.lat])
    .precision(0.5);
  const path = geoPath(projection, ctx);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.shadowColor = "#326cb483";
  ctx.shadowBlur = 34;
  ctx.fillStyle = "#0e203a";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.clip();
  ctx.beginPath();
  path(land);
  ctx.fillStyle = "#284a6c";
  ctx.fill();
  ctx.strokeStyle = "#5a80a7";
  ctx.lineWidth = 0.55;
  ctx.stroke();
  ctx.beginPath();
  path(grid);
  ctx.strokeStyle = "#88bde62b";
  ctx.lineWidth = 0.65;
  ctx.stroke();
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
  glow.addColorStop(0, "#478ee013");
  glow.addColorStop(0.82, "#03081525");
  glow.addColorStop(0.95, "#07214681");
  glow.addColorStop(1, "#669fec8a");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.strokeStyle = "#739ddb9e";
  ctx.lineWidth = 1;
  ctx.stroke();
}
