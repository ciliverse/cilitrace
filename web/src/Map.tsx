import { useLanguage } from "./Language";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { drawBase, drawCities, loadCities } from "./basemap";
import { drawLinks, drawMarkers, layout, type Marker } from "./mapDrawing";
import { fit, move, project, zoom, type Camera, type View, type XY } from "./projection";
import { sameGeometry, ttlLabel, type Route } from "./route";
import { MapControls } from "./ui";

type Props = {
  route: Route;
  view: View;
  selected?: number;
  onSelect: (ttl?: number) => void;
};

function MapInner({ route, view, selected, onSelect }: Props) {
  const { lang, t } = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [manual, setManual] = useState<Camera>();
  const [base, setBase] = useState<{
    image: HTMLCanvasElement;
    cities: Awaited<ReturnType<typeof loadCities>>;
    camera: Camera;
  }>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const pointers = useRef(new Map<number, XY>());
  const frame = useRef(0);
  const { w, h } = size;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const initial = useMemo(() => fit(route.stops, size, view), [route.stops, size, view]);
  const { lat, lon, scale } = manual ?? initial;
  const cam = useMemo(() => ({ lat, lon, scale }), [lat, lon, scale]);
  const buffer = useRef<HTMLCanvasElement>(null);
  const current = useRef(cam);
  current.current = cam;
  const picked = route.stops.find((stop) => stop.ttls.includes(selected ?? -1));

  useLayoutEffect(() => {
    const node = host.current!;
    let previous: number | undefined;
    const ro = new ResizeObserver(() => {
      const w = node.clientWidth,
        h = node.clientHeight;
      setSize((old) => (old.w === w && old.h === h ? old : { w, h }));
      // Keep a manually chosen center and relative zoom if localized text wraps.
      const span = view === "globe" ? Math.min(w, h) : w;
      if (span > 0) {
        const factor = previous ? span / previous : 1;
        if (factor !== 1) setManual((old) => old && zoom(old, factor, view, { w, h }));
        previous = span;
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, [view]);

  // 只有选中不可见的跳或重叠坐标时才移动相机，保留手动浏览视角。
  useEffect(() => {
    if (!picked || !w || !h) return;
    const at = project(picked, current.current, size, view);
    const crowded =
      at &&
      route.stops.some((stop) => {
        if (stop === picked) return false;
        const p = project(stop, current.current, size, view);
        return p && Math.hypot(p.x - at.x, p.y - at.y) < 16;
      });
    if ((crowded && view === "flat") || !at || at.x < 40 || at.x > w - 56 || at.y < 35 || at.y > h - 42) {
      const closer = zoom(current.current, crowded ? 4 : 1, view, size);
      setManual({ ...closer, lat: picked.lat, lon: picked.lon });
    }
  }, [selected, picked?.lat, picked?.lon, size, view]);

  useEffect(() => {
    if (!w || !h) return;
    let valid = true;
    const image = (buffer.current ??= document.createElement("canvas"));
    if (image.width !== Math.round(w * ratio)) image.width = Math.round(w * ratio);
    if (image.height !== Math.round(h * ratio)) image.height = Math.round(h * ratio);
    const ctx = image.getContext("2d")!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    void Promise.all([drawBase(ctx, cam, size, view, () => valid), loadCities()])
      .then(([, cities]) => {
        if (valid) {
          setError(false);
          setBase({ image, cities, camera: cam });
        }
      })
      .catch(() => {
        if (valid) setError(true);
      });
    return () => {
      valid = false;
    };
  }, [cam, size, view, ratio, retry]);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !base || base.camera !== cam || !w || !h) return;
    const ctx = el.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base.image, 0, 0);
    ctx.scale(ratio, ratio);
    const { groups, occupied } = layout(ctx, route, cam, size, view, selected, lang);
    drawCities(ctx, base.cities, cam, size, view, occupied, lang);
    drawLinks(ctx, route.links, cam, size, view);
    drawMarkers(ctx, groups, cam, size, view, selected);
    setMarkers(groups);
  }, [base, cam, size, view, ratio, route, selected, lang]);

  function schedule(next: Camera) {
    current.current = next;
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        setManual(current.current);
      });
  }
  useEffect(() => {
    const el = canvas.current!;
    function wheel(e: WheelEvent) {
      if (!size.w || !size.h) return;
      e.preventDefault();
      const bounds = el.getBoundingClientRect();
      const k = Math.exp(-Math.max(-360, Math.min(360, e.deltaY)) * 0.0018);
      schedule(
        zoom(current.current, k, view, size, { x: e.clientX - bounds.left, y: e.clientY - bounds.top }),
      );
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [size, view]);

  function pointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const old = pointers.current.get(e.pointerId);
    if (!old) return;
    const next = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, next);
    const other = [...pointers.current.values()].find((p) => p !== next);
    if (other) {
      const distance = (p: XY) => Math.hypot(other.x - p.x, other.y - p.y);
      const rect = e.currentTarget.getBoundingClientRect();
      const scaled = zoom(current.current, distance(next) / Math.max(1, distance(old)), view, size, {
        x: (old.x + other.x) / 2 - rect.left,
        y: (old.y + other.y) / 2 - rect.top,
      });
      schedule(move(scaled, (next.x - old.x) / 2, (next.y - old.y) / 2, view));
    } else {
      schedule(move(current.current, next.x - old.x, next.y - old.y, view));
    }
  }
  const reset = () => {
    setManual(undefined);
    onSelect(undefined);
  };
  return (
    <div className="map-renderer" ref={host}>
      <canvas
        width={Math.round(w * ratio)}
        height={Math.round(h * ratio)}
        ref={canvas}
        aria-label={view === "globe" ? t.globeCanvas : t.mapCanvas}
        data-view={view}
        data-ready={base != null && base.camera === cam && !error}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={pointerMove}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
        onDoubleClick={reset}
      />
      {!base && !error && <div className="map-loading">{t.drawing}</div>}
      {error && (
        <button type="button" className="map-loading" onClick={() => setRetry((n) => n + 1)}>
          {t.mapRetry}
        </button>
      )}
      {!error &&
        markers.map(({ ttls, x, y, label, title, points }) => {
          const active = selected != null && ttls.includes(selected);
          const next = ttls[(ttls.indexOf(selected ?? -1) + 1) % ttls.length];
          const select = () => onSelect(active && ttls.length === 1 ? undefined : next);
          const desc = `${t.hopNo(ttlLabel(ttls))} · ${points.map((p) => p.label).join(lang === "en" ? ", " : "、")}`;
          return (
            <span key={ttls.join("-")}>
              <button
                type="button"
                className="map-hit"
                style={{ left: x - 13, top: y - 13, width: 26, height: 26 }}
                aria-label={desc}
                aria-pressed={active}
                title={desc}
                onClick={select}
              />
              {label && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden
                  className="map-hit"
                  title={desc}
                  style={{ left: label.x, top: label.y, width: label.w, height: label.h }}
                  onClick={select}
                >
                  {title}
                </button>
              )}
            </span>
          );
        })}
      <MapControls onZoom={(k) => schedule(zoom(current.current, k, view, size))} onReset={reset} />
    </div>
  );
}

// RTT、丢包或静默尾段变化时复用底图。坐标、连线、可信度和标签变化时立即刷新。
export const RouteMap = memo(
  MapInner,
  (a, b) =>
    a.view === b.view &&
    a.onSelect === b.onSelect &&
    a.selected === b.selected &&
    sameGeometry(a.route, b.route),
);
