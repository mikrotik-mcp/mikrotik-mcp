import { useEffect, useState } from "react";

import { ArrowUpRight, Map, Settings2, RefreshCw, ArrowLeft } from "lucide-react";
import { MonitorButton, MonitorNote, StatusBadge } from "../../components/monitoring-ui";
import { api } from "../../services/api";
import { atlasPages, atlasSections, mapAtlasPages } from "../../routing/atlas-pages";
import type { AtlasPage } from "../../routing/atlas-pages";
import type { AtlasSettings } from "../../../../src/observability/atlas-settings";
import { Catalog } from "./catalog";
import { Fleet, ResultExplorer } from "./fleet";
import { Connection, Governance } from "./settings";
import type { Status } from "./shared";
import "./atlas.css";

function stateFor(view: AtlasPage, status: Status, settings?: AtlasSettings) {
  if (view.group === "governance") {
    if (!settings) return "Unavailable";
    const enabled = {
      "approval-center": settings.policy.enabled,
      "four-eyes-review": settings.policy.enabled && settings.policy.fourEyes,
      "credential-vault": settings.vault,
      "password-rotation": settings.targets.length,
    };
    return enabled[view.id] ? "Enabled" : "Off";
  }
  if (!status.enabled) return "Module off";
  return view.group === "intelligence"
    ? status.library
      ? "Connected"
      : "Offline"
    : view.id === "result-explorer"
      ? "This tab"
      : `${status.tools.length} reads`;
}

function Directory({ status, settings }: { status: Status; settings?: AtlasSettings }) {
  return (
    <div className="ax-directory">
      {atlasSections.map((section) => (
        <section key={section.id} data-family={section.id}>
          <h3>{section.label}</h3>
          {atlasPages
            .filter((v) => v.group === section.id)
            .map((page) => {
              const state = stateFor(page, status, settings);
              return (
                <a key={page.id} href={`#/${page.id}`}>
                  <page.icon size={22} />
                  <div>
                    <b>{page.label}</b>
                    <small>{page.sub}</small>
                    <span
                      data-off={["Module off", "Off", "Offline", "Unavailable"].includes(state)}
                    >
                      {state}
                    </span>
                  </div>
                  <ArrowUpRight size={15} />
                </a>
              );
            })}
        </section>
      ))}
    </div>
  );
}

// Each branch is a real sibling destination. Its highlighted socket follows the current URL.
function Branches({ view }: { view?: AtlasPage }) {
  const peers = view ? atlasPages.filter((v) => v.group === view.group) : atlasPages;
  const width = peers.length * 34;
  return (
    <div className="ax-branches" style={{ width }}>
      <svg aria-hidden="true" viewBox={`0 0 ${width} 52`}>
        <g fill="none" stroke="currentColor">
          {peers.map((p, i) => {
            const x = i * 34 + 17;
            return (
              <path
                key={p.id}
                data-current={p === view}
                d={`M${width / 2} 0 V8 Q${width / 2} 17 ${width / 2 + (x - width / 2) * 0.3} 21 L${
                  x + (width / 2 - x) * 0.2
                } 32 Q${x} 36 ${x} 46 V52`}
              />
            );
          })}
        </g>
      </svg>
      {peers.map((p) => (
        <a
          href={`#/${p.id}`}
          title={p.label}
          aria-label={p.label}
          key={p.id}
          data-family={p.group}
          aria-current={p === view ? "page" : undefined}
        >
          <p.icon size={16} />
        </a>
      ))}
    </div>
  );
}

export function Atlas({ view }: { view?: AtlasPage }) {
  const [status, setStatus] = useState<Status>(),
    [settings, setSettings] = useState<AtlasSettings>();
  const [error, setError] = useState(""),
    [settingsError, setSettingsError] = useState("");
  const [reload, setReload] = useState(0),
    [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState<boolean>();
  const family = view?.group;
  function refresh(note = "") {
    setMessage(note);
    setReload((i) => i + 1);
  }
  useEffect(() => {
    const ctrl = new AbortController();
    void api<Status>("/api/atlas/status", ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) {
          setStatus(result);
          setError("");
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(String(e));
      });
    void api<AtlasSettings>("/api/atlas/settings", ctrl.signal)
      .then((result) => {
        if (!ctrl.signal.aborted) {
          setSettings(result);
          setSettingsError("");
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          setSettings(undefined);
          setSettingsError(String(e));
        }
      });
    return () => ctrl.abort();
  }, [reload]);
  const connect =
    !!status && (!status.enabled || (!status.library && (!view || family === "intelligence")));
  const show =
    expanded ?? (connect && !!view && family !== "governance" && view.id !== "result-explorer");
  const Icon = view?.icon ?? Map;
  const active =
    status &&
    (view
      ? stateFor(view, status, settings)
      : status.library
        ? "Local database"
        : "Library offline");
  const group = atlasSections.find((s) => s.id === family);
  const controls = settings && status ? { settings, status, refresh } : undefined;
  return (
    <section className="at" data-family={family} data-page={view?.id ?? "atlas"}>
      <header className="ax-header">
        <div className="ax-top">
          {view ? (
            <a href="#/atlas" className="ax-link">
              <ArrowLeft size={14} /> RouterOS Atlas
            </a>
          ) : (
            <span>{atlasPages.length} pages</span>
          )}
          {active && (
            <StatusBadge tone={/off|unavailable/i.test(active) ? "warn" : "good"}>
              {active}
            </StatusBadge>
          )}
          <div className="ax-actions">
            <MonitorButton size="sm" icon={<RefreshCw size={13} />} onClick={() => refresh()}>
              Refresh
            </MonitorButton>
            <MonitorButton
              size="sm"
              icon={<Settings2 size={14} />}
              onClick={() => setExpanded(!show)}
            >
              {show ? "Close settings" : "Connections"}
            </MonitorButton>
          </div>
        </div>
        <div className="ax-title">
          <div>
            <span className="ax-caption">{group?.label ?? "Network tools"}</span>
            <h2>
              <Icon />
              {view?.label ?? "RouterOS Atlas"}
            </h2>
            <p>
              {view?.sub ?? "Explore RouterOS, run fleet reads and manage access from one place."}
            </p>
          </div>
          <Branches view={view} />
        </div>
      </header>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {message && <MonitorNote role="status">{message}</MonitorNote>}
      {settingsError && (show || family === "governance" || connect) && (
        <MonitorNote tone="warn">Settings unavailable. {settingsError}</MonitorNote>
      )}
      {connect &&
        !show &&
        controls &&
        family !== "governance" &&
        view?.id !== "result-explorer" && (
          <MonitorNote tone="warn">
            {status?.enabled
              ? "Open Connections to choose a Rosetta database for the reference pages."
              : "Open Connections to enable the Atlas module."}
          </MonitorNote>
        )}
      {show && controls && <Connection key={settings?.revision} {...controls} />}
      {!status && !error && <span role="status">Loading Atlas…</span>}
      {!view && status && <Directory status={status} settings={settings} />}
      {view && status && (settings || settingsError) && family === "intelligence" && (
        <Catalog key={connect ? "offline" : settings?.path} view={view} status={status} />
      )}
      {view &&
        status &&
        family === "fleet" &&
        (view.id === "result-explorer" ? (
          <ResultExplorer />
        ) : (
          <Fleet status={status} builder={view.id === "query-builder"} />
        ))}
      {view && family === "governance" && controls && (
        <Governance key={settings?.revision} id={view.id} {...controls} />
      )}
    </section>
  );
}

export const atlasRoutes = mapAtlasPages((view) => () => <Atlas view={view} />);
