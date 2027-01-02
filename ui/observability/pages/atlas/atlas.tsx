import { tabTrack } from "../../kit/tab-track";
import { useEffect, useState } from "react";

import { ArrowUpRight, Database, Settings2, RefreshCw, ArrowLeft } from "lucide-react";
import {
  MonitorButton,
  MonitorNote,
  MonitorSearch,
  StatusBadge,
} from "../../components/monitoring-ui";
import { api } from "../../services/api";
import { atlasPages, atlasSections, mapAtlasPages } from "../../routing/atlas-pages";
import type { AtlasPage } from "../../routing/atlas-pages";
import type { AtlasSettings } from "../../../../src/observability/atlas-settings";
import { Catalog } from "./catalog";
import { Fleet, ResultExplorer } from "./fleet";
import { Connection, Governance } from "./settings";
import type { Status } from "./shared";
import { Illustration } from "./illustrations";
import "./atlas.css";
import "./knowledge.css";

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
  if (view.group === "intelligence" && status.installing) return "Installing Rosetta";
  return view.group === "intelligence"
    ? status.library
      ? "Connected"
      : "Offline"
    : view.id === "result-explorer"
      ? "This tab"
      : `${status.tools.length} reads`;
}

function Directory({ status, settings }: { status: Status; settings?: AtlasSettings }) {
  const [group, setGroup] = useState("all");
  const [preview, setPreview] = useState<AtlasPage>();
  const [query, search] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = atlasPages.filter((page) => {
    if (group !== "all" && group !== page.group) return false;
    const text = `${page.label} ${page.sub} ${page.id} ${page.group}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  return (
    <div className="ax-directory">
      <div className="ax-finder">
        <div ref={tabTrack} className="ax-tabs" role="group" aria-label="Filter tool groups">
          {[{ id: "all", label: "All tools" }, ...atlasSections].map(({ id, label }) => (
            <button
              type="button"
              key={id}
              aria-pressed={group === id}
              onClick={() => {
                setGroup(id);
                setPreview(undefined);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <MonitorSearch
          label="Find an Atlas tool"
          placeholder="Search Atlas tools…"
          value={query}
          onChange={(v) => {
            search(v);
            setPreview(undefined);
          }}
        />
        <span role="status" className="sr-only">
          {matches.length} matching tools
        </span>
      </div>
      {!matches.length && (
        <div className="ax-summary">
          <span>No tools match this search and group.</span>
          <MonitorButton
            size="sm"
            onClick={() => {
              search("");
              setGroup("all");
            }}
          >
            Clear filters
          </MonitorButton>
        </div>
      )}
      {atlasSections.map(
        (section, i) =>
          matches.some((page) => page.group === section.id) && (
            <section key={section.id} data-family={section.id}>
              <header>
                <small>
                  0{i + 1} / {section.id}
                </small>
                <h3>{section.label}</h3>
                <span>{section.description}</span>
                <div className="ax-blueprint">
                  <Illustration
                    key={preview?.group === section.id ? preview.id : section.id}
                    id={
                      preview?.group === section.id
                        ? preview.id
                        : section.id === "governance"
                          ? "approval-center"
                          : section.id === "fleet"
                            ? "query-builder"
                            : "command-explorer"
                    }
                  />
                  <strong>
                    {preview?.group === section.id
                      ? preview.label
                      : query.trim()
                        ? `${matches.filter((page) => page.group === section.id).length} / ${section.topics[0].views.length} tools`
                        : `${section.topics[0].views.length} tools`}
                  </strong>
                </div>
              </header>
              {matches
                .filter((v) => v.group === section.id)
                .map((page) => {
                  const state = stateFor(page, status, settings);
                  return (
                    <a
                      key={page.id}
                      href={`#/${page.id}`}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== "touch") setPreview(page);
                      }}
                      onPointerLeave={() => setPreview(undefined)}
                      onFocus={() => setPreview(page)}
                      onBlur={() => setPreview(undefined)}
                    >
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
                      <div className="ax-touch-scene">
                        <Illustration id={page.id} />
                      </div>
                    </a>
                  );
                })}
            </section>
          ),
      )}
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
  const [show, setExpanded] = useState(false);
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
  useEffect(() => {
    if (!status?.installing) return;
    const timer = setTimeout(() => setReload((i) => i + 1), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  const connect =
    !!status && (!status.enabled || (!status.library && (!view || family === "intelligence")));
  const active =
    status &&
    (view
      ? stateFor(view, status, settings)
      : status.installing
        ? "Installing Rosetta"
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
        {view?.id !== "knowledge-base" && (
          <div className="ax-title">
            <div>
              <span className="ax-caption">{group?.label ?? "MikroTik / RouterOS"}</span>
              <h2>{view?.label ?? "RouterOS Atlas"}</h2>
              <p>
                {view?.sub ?? "Explore RouterOS, run fleet reads and manage access from one place."}
              </p>
            </div>
            <Illustration id={view?.id ?? "atlas"} />
          </div>
        )}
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
      {connect && status?.enabled && status.installing && (
        <MonitorNote role="status">
          Installing and verifying Rosetta. This page will connect automatically.
        </MonitorNote>
      )}
      {connect && status?.enabled && status.installFailed && (
        <MonitorNote tone="warn" role="alert">
          Rosetta setup failed. Check the server log and restart to retry, or connect a local file.
        </MonitorNote>
      )}
      {connect &&
        !status?.installing &&
        !show &&
        controls &&
        family !== "governance" &&
        view?.id !== "result-explorer" && (
          <button type="button" className="ax-offline" onClick={() => setExpanded(true)}>
            <Database size={16} />{" "}
            <span>
              {status?.enabled
                ? "Connect a local Rosetta database to search the full library."
                : "Enable the Atlas module to run these tools."}
            </span>
            <b>Open Connections</b>
            <ArrowUpRight size={15} />
          </button>
        )}
      {show && controls && <Connection key={settings?.revision} {...controls} />}
      {!status && !error && <span role="status">Loading Atlas…</span>}
      {!view && status && <Directory status={status} settings={settings} />}
      {view &&
        status &&
        !status.installing &&
        (settings || settingsError) &&
        family === "intelligence" && (
          <Catalog
            key={connect ? "offline" : settings?.path}
            view={view}
            status={status}
            reload={reload}
          />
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
