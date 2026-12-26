import { useLanguage } from "../Language";
import type { Protocol } from "../types";
import { Icon } from "../ui";
import { presets } from "./presets";

export function DemoBar({
  running,
  run,
}: {
  running: boolean;
  run: (target: string, protocol: Protocol) => void;
}) {
  const { t } = useLanguage();
  return (
    <aside className="demo-bar" aria-label={t.demo}>
      <strong>{t.demo}</strong>
      <span className="demo-note">{t.demoNote}</span>
      <span className="demo-short">{t.demoShort}</span>
      <div className="demo-routes" role="group" aria-label={t.demoRoutes}>
        {presets.map(({ key, target, protocol }) => (
          <button
            key={key}
            type="button"
            title={protocol.toUpperCase() + " · " + target}
            disabled={running}
            onClick={() => run(target, protocol)}
          >
            <Icon name="play" size={12} />
            {t[key]}
          </button>
        ))}
      </div>
      <a href="https://github.com/ciliverse/cilitrace" target="_blank" rel="noopener noreferrer">
        GitHub <Icon name="external" size={13} />
      </a>
    </aside>
  );
}
