import { useLanguage } from "./Language";

const paths = {
  language: "M3 5h12M9 3v2m3 0c-1 5-4 9-9 12m3-9c1.6 3.2 4 5.6 7 7m-1 6 5-12 5 12m-8-4h6",
  external: "M14 4h6v6m0-6-10 10m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5",
  layers: "m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-9-5v5l3 2",
  chart: "M3 4v16h18M5 15l4-5 4 3 7-8",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  compare: "M3 7h17m-4-4 4 4-4 4m5 6H4l4-4m-4 4 4 4",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 5 5",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0ZM12 13a3 3 0 1 0 0-6 3 3 0 1 0 0 6",
  play: "M6 4v16l14-8Z",
  close: "m6 6 12 12M6 18 18 6",
  info: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 8v5m0-9v.2",
  alert: "M12 8v5m0 3v.1M10.3 4l-8 14c-.8 1.3 0 3 1.7 3h16c1.7 0 2.5-1.7 1.7-3l-8-14a2 2 0 0 0-3.4 0Z",
  check: "m5 12 4 4L20 5",
  expand: "M9 4H4v5m11-5h5v5m0 6v5h-5M4 15v5h5",
  shrink: "M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4",
  data: "M4 4h16v16H4zM4 10h16M4 15h16M11 10v10",
  terminal: "m5 6 6 6-6 6m8 0h6",
  repeat: "M4 11a8 8 0 1 1 1.6 6M4 5v6h6",
  right: "m9 6 6 6-6 6",
  file: "M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h4",
  image: "M3 4h18v16H3zM3 16l6-6 5 5 3-3 4 4M16 8h.1",
  dots: "M5 12h.2m6.8 0h.2m6.8 0h.2",
  stack: "m2 7 10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5",
  globe:
    "M3 12h18M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 0c2.3 2.5 3.5 5.5 3.5 9s-1.2 6.5-3.5 9c-2.3-2.5-3.5-5.5-3.5-9s1.2-6.5 3.5-9Z",
  map: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15",
  target: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 5a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0 4h.01",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  stop: "M6 6h12v12H6z",
  route:
    "M5 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm14 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5 8v6a4 4 0 0 0 4 4h8m-7-7 3-3-3-3m3 3H9",
  history: "M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l3 2",
  copy: "M8 8h12v12H8zM16 4H4v12",
  download: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  reset:
    "M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-4m6-3h6m-3-3v6",
  trash: "M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
  chevron: "m6 9 6 6 6-6",
} as const;

export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function MapControls({
  onZoom,
  onReset,
}: {
  onZoom: (factor: number) => void;
  onReset: () => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="map-controls" role="group" aria-label={t.mapControls}>
      <button type="button" onClick={() => onZoom(1.25)} aria-label={t.zoomIn} title={t.zoomIn}>
        <Icon name="plus" size={18} />
      </button>
      <button type="button" onClick={() => onZoom(1 / 1.25)} aria-label={t.zoomOut} title={t.zoomOut}>
        <Icon name="minus" size={18} />
      </button>
      <button type="button" onClick={onReset} aria-label={t.recenter} title={t.recenter}>
        <Icon name="reset" />
      </button>
    </div>
  );
}
