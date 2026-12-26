import { useEffect, useRef, useState, type ReactNode } from "react";
import { ports, protocols, type Mode, type Options, type Protocol } from "./types";
import { Icon } from "./ui";
import { isDemo } from "./mode";
import logo from "./mark.svg";
import { useLanguage } from "./Language";
import type { Strings } from "./i18n";

type Online = "online" | "offline" | "connecting";
const modes = [
  ["once", "route"],
  ["mtr", "pulse"],
  ["compare", "compare"],
] as const;

export function Header({
  mode,
  running,
  online,
  total,
  onMode,
  onHistory,
  retry,
}: {
  mode: Mode;
  running: boolean;
  online: Online;
  total: number;
  onMode: (mode: Mode) => void;
  onHistory: () => void;
  retry: () => void;
}) {
  const { t, lang, changeLanguage } = useLanguage();
  const toEnglish = lang === "zh";
  const switchLabel = toEnglish ? "Switch to English" : "切换到简体中文";
  return (
    <header>
      <div className="header-inner">
        <h1 className="brand">
          <img src={logo} width="35" height="35" alt="" />
          CiliTrace
        </h1>
        <nav aria-label={t.modes}>
          {modes.map(([key, icon]) => (
            <button
              key={key}
              type="button"
              disabled={running}
              onClick={() => onMode(key)}
              aria-pressed={mode === key}
            >
              <Icon name={icon} size={17} />
              {t[key]}
            </button>
          ))}
        </nav>
        <div className="header-tools">
          {!isDemo && (
            <span className="probe" title={t[online]} data-state={online} role="status">
              <i />
              {online === "online" ? (
                t.online
              ) : online === "connecting" ? (
                t.connecting
              ) : (
                <button onClick={retry}>{t.offline}</button>
              )}
            </span>
          )}
          <button
            type="button"
            className="language-switch"
            title={switchLabel}
            aria-label={switchLabel}
            lang={toEnglish ? "en" : "zh-CN"}
            onClick={() => changeLanguage(toEnglish ? "en" : "zh")}
          >
            <Icon name="language" size={17} />
            <span>{toEnglish ? "English" : "简体中文"}</span>
            <b>{toEnglish ? "EN" : "中文"}</b>
          </button>
          <button
            type="button"
            className="secondary history-button"
            aria-label={total ? t.history + " (" + total + ")" : t.history}
            onClick={onHistory}
          >
            <Icon name="history" size={17} />
            <span>{t.history}</span>
            {total > 0 && <small>{total}</small>}
          </button>
        </div>
      </div>
    </header>
  );
}

export function Dialog({
  title,
  onClose,
  side = false,
  children,
}: {
  title: string;
  onClose: () => void;
  side?: boolean;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className={side ? "drawer" : ""}
      ref={ref}
      onCancel={(event) => {
        // Escape dismisses only the frontmost dialog (e.g. delete confirmation).
        event.stopPropagation();
        onClose();
      }}
      aria-label={title}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            onClose();
        }
      }}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button className="icon-btn" type="button" onClick={onClose} aria-label={t.close}>
          <Icon name="close" size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function tip(t: Strings, protocol: Protocol) {
  return t[({ icmp: "icmpTip", udp: "udpTip", tcp: "tcpTip" } as const)[protocol]];
}
const defaults = { queries: "3", maxHops: "30", port: "" };

function Settings({
  value,
  save,
  onClose,
}: {
  value: Options;
  save: (o: Options) => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [opts, set] = useState(value);
  const port = opts.protocol !== "icmp" && opts.mode !== "compare";
  return (
    <Dialog title={t.settings} onClose={onClose}>
      <form
        className="settings"
        onSubmit={(e) => {
          e.preventDefault();
          save(opts);
          onClose();
        }}
      >
        {isDemo && <p>{t.demoNote}</p>}
        <p>{opts.mode === "compare" ? t.compareTip : tip(t, opts.protocol)}</p>
        <label>
          {t.maxHops} <small>1–64</small>
          <input
            type="number"
            min="1"
            max="64"
            required
            value={opts.maxHops}
            onChange={(e) => set({ ...opts, maxHops: e.target.value })}
          />
        </label>
        <label>
          {t.queries} <small>{opts.mode === "mtr" ? t.fixedQueries : "1–10"}</small>
          <input
            type="number"
            min="1"
            max="10"
            required
            disabled={opts.mode === "mtr"}
            value={opts.mode === "mtr" ? "1" : opts.queries}
            onChange={(e) => set({ ...opts, queries: e.target.value })}
          />
        </label>
        {port && (
          <label>
            {t.targetPort} <small>1–65535</small>
            <input
              type="number"
              placeholder={String(ports[opts.protocol])}
              min="1"
              max="65535"
              value={opts.port}
              onChange={(e) => set({ ...opts, port: e.target.value })}
            />
          </label>
        )}
        {opts.mode === "mtr" && <p>{t.monitorTip}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={() => set({ ...opts, ...defaults })}>
            {t.resetDefaults}
          </button>
          <button type="submit" className="primary">
            {t.apply}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Controls({
  options: o,
  change,
  start,
  stop,
  running,
  stopping,
}: {
  options: Options;
  change: (o: Options) => void;
  start: () => void;
  stop: () => void;
  running: boolean;
  stopping: boolean;
}) {
  const { t } = useLanguage();
  const [settings, setSettings] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const compare = o.mode === "compare";
  const hint = [
    t.hops(Number(o.maxHops)),
    (o.mode === "mtr" ? "1" : o.queries) + " " + t.probesPerHop,
    !compare && o.protocol !== "icmp" ? t.port + " " + (o.port || ports[o.protocol]) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <form
        className="control-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!running) start();
        }}
      >
        <label className="target">
          <Icon name="target" size={19} />
          <input
            aria-label={t.target}
            ref={input}
            placeholder={t.targetPlaceholder}
            maxLength={isDemo ? 512 : undefined}
            type="text"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            disabled={running}
            value={o.target}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => change({ ...o, target: e.target.value })}
          />
          {o.target && !running && (
            <button
              type="button"
              aria-label={t.clearTarget}
              className="clear"
              onClick={() => {
                change({ ...o, target: "" });
                input.current?.focus();
              }}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </label>
        <div className="protocols segmented" role="group" aria-label={t.protocol}>
          {protocols.map((p) => (
            <button
              type="button"
              key={p}
              disabled={running || compare}
              aria-pressed={compare || p === o.protocol}
              title={tip(t, p)}
              onClick={() => change({ ...o, protocol: p, port: o.protocol === p ? o.port : "" })}
            >
              {p.toUpperCase()}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="settings-button secondary"
          disabled={running}
          onClick={() => setSettings(true)}
          aria-label={t.settings}
          title={hint}
        >
          <Icon name="settings" size={18} />
          <span>{t.settings}</span>
          {(o.maxHops !== "30" ||
            (o.queries !== "3" && o.mode !== "mtr") ||
            (!!o.port && Number(o.port) !== ports[o.protocol] && !compare)) && <i />}
        </button>
        {running ? (
          <button
            type="button"
            className="primary stop"
            disabled={stopping}
            onClick={(event) => {
              // A synchronous stop can turn this element back into a submit button during the click.
              event.preventDefault();
              stop();
            }}
          >
            <Icon name="stop" />
            {stopping ? t.stopping : t.stop}
          </button>
        ) : (
          <button type="submit" className="primary run" disabled={!o.target.trim()}>
            <Icon name="play" size={16} />
            {o.mode === "mtr" ? t.startMtr : compare ? t.startCompare : isDemo ? t.demoStart : t.start}
          </button>
        )}
      </form>
      {settings && <Settings value={o} save={change} onClose={() => setSettings(false)} />}
    </>
  );
}
