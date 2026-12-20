import { useEffectEvent, useEffect, useState, useRef } from "react";
import {
  CircuitBoard,
  ExternalLink,
  Search,
  ArrowRight,
  ArrowLeft,
  Play,
  Braces,
  Radio,
  FileText,
} from "lucide-react";
import { Field, NumberInput, Select, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorEmpty,
  StatusBadge,
} from "../../components/monitoring-ui";
import { CommandMap } from "./command";
import { atlasRead, options } from "./shared";
import type { Status } from "./shared";
import type { AtlasPage } from "../../routing/atlas-pages";
type RecordRow = Record<string, string | number | boolean | null>;
type Results = {
  section: string;
  rows: RecordRow[];
  more: boolean;
  offset: number;
  checked?: number;
  unparsed?: number;
  issues?: number;
  note?: string;
  snapshot?: string;
  from?: string;
  to?: string;
};
const labels: Record<string, string> = {
  manual: "Manual",
  examples: "Examples",
  warnings: "Warnings",
  properties: "CLI properties",
  history: "Command history",
  diff: "Compare releases",
  changes: "Changelog",
  hardware: "Specifications",
  benchmarks: "Benchmarks",
  recommend: "Find a model",
};
const suggestions: Record<string, string[]> = {
  manual: ["WireGuard", "Bridge VLAN", "FastTrack", "OSPF"],
  examples: ["Firewall", "DHCP", "Routing"],
  warnings: ["Bridge", "NAT", "IPsec"],
  properties: ["allowed-address", "mtu", "vlan-id"],
  videos: ["WiFi", "BGP", "VLAN"],
  dude: ["Discovery", "Maps", "Probes"],
  diff: ["/ip/firewall", "/interface/wifi", "/routing"],
  history: ["/ip/firewall/filter/add", "/interface/wireguard", "/routing/bgp/connection/add"],
  changes: ["", "bridge", "wifi", "bgp"],
  hardware: ["hAP ax3, RB5009", "CCR", "CRS"],
  benchmarks: ["hAP ax3", "RB5009", "CCR2004"],
  recommend: ["", "CCR", "RB5009"],
};
function Link({ url, label }: { url: unknown; label: string }) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {label} <ExternalLink size={12} />
    </a>
  );
}

function Evidence({ data, open }: { data: Results; open: (id: string) => void }) {
  const max = Math.max(1, ...data.rows.map((r) => Number(r.throughput_mbps ?? r.ram_mb ?? 0)));
  if (data.section === "history")
    return (
      <div className="at-history">
        <strong>{data.rows[0]?.path}</strong>
        <p>
          Recorded in {data.rows.filter((r) => r.present).length} of {data.rows.length} releases ·
          newest first
        </p>
        <div>
          {data.rows.map((r) => (
            <span key={String(r.version)} data-on={r.present}>
              {r.present ? "✓" : "–"} {r.version}
            </span>
          ))}
        </div>
      </div>
    );
  return (
    <>
      {data.snapshot && (
        <div className="ax-report">
          <div>
            <small>Snapshot</small>
            <strong>
              {data.from} → {data.to}
            </strong>
            <code>{data.snapshot}</code>
          </div>
          {[
            [data.checked, "Paths checked"],
            [data.issues, "Flagged"],
            [data.unparsed, "Unparsed lines"],
          ].map(([value, label]) => (
            <div key={label} data-alert={label !== "Paths checked" && !!value}>
              <strong>{value}</strong>
              {label}
            </div>
          ))}
          <div className="ax-evidence-track" aria-label="Path coverage">
            <span
              style={{
                width: `${
                  (data.checked ?? 0) > 0 ? 100 * (1 - (data.issues ?? 0) / data.checked!) : 0
                }%`,
              }}
            />
          </div>
          <p>{data.note}</p>
        </div>
      )}
      {!data.rows.length && (
        <MonitorEmpty
          compact
          title={
            data.snapshot
              ? "No flagged paths"
              : data.section === "diff"
                ? "No command path changes in this selection."
                : "No matches. Try fewer words or another source."
          }
        />
      )}
      <div className="at-evidence" data-source={data.section}>
        {data.rows.map((r, i) => {
          if (r.path)
            return (
              <div key={i} className="at-path" data-change={r.change}>
                <b>
                  {r.change === "added" ? "+" : "−"} {r.change}
                </b>
                {r.line && <small>Line {r.line}</small>}
                <code>{r.path}</code>
              </div>
            );
          if (r.model) {
            const test = r.throughput_mbps != null;
            const measure = Number(test ? r.throughput_mbps : r.ram_mb);
            return (
              <article className="at-board" key={i}>
                <div className="at-model">
                  <CircuitBoard size={25} />
                  <div>
                    <h3>{r.model}</h3>
                    <code>{r.code}</code>
                  </div>
                  <b>{r.msrp_usd != null ? `$${r.msrp_usd}` : ""}</b>
                </div>
                {r.discontinued === 1 && <StatusBadge tone="warn">Discontinued</StatusBadge>}
                {r.ram_mb != null && (
                  <div className="at-ports" aria-label="Gigabit, 2.5G and SFP+ port counts">
                    {["eth_gigabit", "eth_2500", "sfp_plus_ports"].map((k, j) => (
                      <span key={k}>
                        {Array.from({ length: Math.min(48, Number(r[k] ?? 0)) }, (_, n) => (
                          <i key={n} />
                        ))}
                        {Number(r[k] ?? 0)} × {["1G", "2.5G", "SFP+"][j]}
                      </span>
                    ))}
                  </div>
                )}
                {test || r.ram_mb != null ? (
                  <>
                    <strong>
                      {measure.toLocaleString()} {test ? "Mbps" : "MB RAM"}
                    </strong>
                    <div className="at-gauge">
                      <i style={{ width: `${(100 * measure) / max}%` }} />
                    </div>
                  </>
                ) : (
                  <strong>{r.ram ?? r.category}</strong>
                )}
                <p>
                  {(test
                    ? [r.test_type, r.mode, r.configuration, `${r.packet_size} B`]
                    : [
                        r.architecture,
                        r.cpu,
                        r.cpu_cores && `${r.cpu_cores} cores`,
                        r.max_power_w && `${r.max_power_w} W`,
                      ]
                  )
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <footer>
                  <Link url={r.url} label="Product" />
                  <Link url={r.diagram} label="Block diagram" />
                </footer>
              </article>
            );
          }
          return (
            <article key={i}>
              <div className="at-meta">
                {data.section === "videos" ? (
                  <span className="ax-time">
                    <Play size={14} />
                    {Math.floor(Number(r.seconds) / 60)}m {Math.floor(Number(r.seconds) % 60)}s
                  </span>
                ) : data.section === "properties" ? (
                  <Braces size={16} />
                ) : data.section === "dude" ? (
                  <Radio size={16} />
                ) : (
                  <FileText size={16} />
                )}
                {[
                  r.menu,
                  r.type,
                  r.version,
                  r.released,
                  r.chapter,
                  Number(r.is_breaking) ? "Breaking" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <h3>{r.title ?? r.name ?? r.category}</h3>
              {data.section === "examples" ? (
                <pre>{r.excerpt}</pre>
              ) : (
                <p>
                  {String(r.excerpt ?? "")
                    .replace(/^# [^\n]*\n+/, "")
                    .replace(/^> /gm, "")}
                </p>
              )}
              <footer>
                {r.id && data.section !== "page" && (
                  <MonitorButton size="sm" onClick={() => open(String(r.id))}>
                    Read page
                  </MonitorButton>
                )}
                <Link
                  url={r.url}
                  label={
                    data.section === "videos"
                      ? `Play at ${Math.floor(Number(r.seconds))}s`
                      : "Source"
                  }
                />
              </footer>
            </article>
          );
        })}
      </div>
    </>
  );
}

export function Catalog({ view, status }: { view: AtlasPage; status: Status }) {
  const [section, setSection] = useState<string>(view.collections[0] ?? "manual");
  const connected = status.enabled && status.library;
  const needsVersions = ["diff", "changes", "upgrade"].includes(section);
  const hardware = view.id === "hardware-explorer";
  const [q, setQ] = useState(suggestions[section]?.[0] ?? "");
  const [versions, setVersions] = useState<string[]>([]);
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const names = status.devices.filter((d) => !d.disabled).map((d) => d.name);
  const [device, setDevice] = useState(names[0] ?? "");
  const [test, setTest] = useState("ethernet"),
    [packet, setPacket] = useState("512"),
    [minimum, setMinimum] = useState("100");
  const [data, setData] = useState<Results>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const last = useRef<AbortController | null>(null);
  const [pageId, setPageId] = useState("");
  const benchmark = ["benchmarks", "recommend"].includes(section);
  const upgrade = section === "upgrade";
  function reset() {
    last.current?.abort();
    setBusy(false);
    setData(undefined);
    setError("");
    setPageId("");
  }
  async function run(offset = 0, id = "", query = q) {
    if (!connected) return;
    reset();
    const ctrl = new AbortController();
    last.current = ctrl;
    setBusy(true);
    setPageId(id);
    const body = upgrade
      ? { device, to }
      : {
          section: id ? "page" : section,
          query: id || query,
          offset,
          from: section === "diff" ? from : undefined,
          to: ["diff", "changes"].includes(section) ? to || undefined : undefined,
          ...(benchmark
            ? {
                test,
                packetSize: Number(packet),
                minMbps: section === "recommend" ? Number(minimum) : 0,
              }
            : {}),
        };
    try {
      const answer = await atlasRead<Results>(
        `/api/atlas/${upgrade ? "upgrade" : "library"}`,
        body,
        ctrl.signal,
      );
      if (!ctrl.signal.aborted) setData(answer);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(String(e));
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
    }
  }
  function pick(next: string, word: string) {
    reset();
    setQ(word);
    if (section !== next) setSection(next);
    else if (!needsVersions) void run(0, "", word);
  }
  const initialRead = useEffectEvent(() => run());
  useEffect(() => {
    const ctrl = new AbortController();
    if (connected) {
      if (needsVersions)
        void atlasRead<Results>("/api/atlas/library", { section: "versions" }, ctrl.signal)
          .then((result) => {
            const values = result.rows.map((r) => String(r.version));
            setVersions(values);
            setFrom(values.find((v) => v === "7.16") ?? values.at(-1) ?? "");
            setTo(values.find((v) => /^\d+\.\d+(\.\d+)?$/.test(v)) ?? values[0] ?? "");
          })
          .catch((e) => {
            if (!ctrl.signal.aborted) setError(String(e));
          });
      else
        queueMicrotask(() => {
          if (!ctrl.signal.aborted) void initialRead();
        });
    }
    return () => {
      ctrl.abort();
      last.current?.abort();
    };
  }, [section, needsVersions, connected]);
  const size = pageId ? 12000 : 12;
  return (
    <>
      {view.id === "command-explorer" && <CommandMap pick={pick} />}
      <section className="ax-search">
        {view.collections.length > 1 && (
          <div className="ax-tabs">
            {view.collections.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={section === v}
                onClick={() => {
                  if (section === v) return;
                  reset();
                  setSection(v);
                  setQ(suggestions[v]?.[0] ?? "");
                }}
              >
                {labels[v]}
              </button>
            ))}
          </div>
        )}
        <form
          className="at-controls"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          {section === "diff" && (
            <Field label="From">
              <Select
                value={from}
                options={options(versions)}
                label="From"
                onChange={(v) => {
                  reset();
                  setFrom(v);
                }}
              />
            </Field>
          )}
          {upgrade && (
            <Field label="Router">
              <Select
                label="Router"
                value={device}
                options={options(names)}
                onChange={(v) => {
                  reset();
                  setDevice(v);
                }}
              />
            </Field>
          )}
          {["diff", "changes", "upgrade"].includes(section) && (
            <Field label={section === "changes" ? "Release" : "Target"}>
              <Select
                value={to}
                label="Version"
                options={options(versions)}
                onChange={(v) => {
                  reset();
                  setTo(v);
                }}
              />
            </Field>
          )}
          {!upgrade && (
            <Field
              label={
                hardware
                  ? "Models or codes"
                  : section === "history" || section === "diff"
                    ? "Command path"
                    : "Search terms"
              }
              className="at-wide"
            >
              <TextInput
                icon={<Search size={16} />}
                value={q}
                onChange={(v) => {
                  reset();
                  setQ(v);
                }}
                placeholder={hardware ? "All models" : "Search…"}
              />
            </Field>
          )}
          {benchmark && (
            <>
              <Field label="Test">
                <Select
                  label="Test"
                  options={options(["ethernet", "ipsec"])}
                  value={test}
                  onChange={(v) => {
                    reset();
                    setTest(v);
                    setPacket("512");
                  }}
                />
              </Field>
              <Field label="Packet bytes">
                <Select
                  label="Packet bytes"
                  options={options(
                    test === "ethernet" ? ["64", "512", "1518"] : ["64", "512", "1400"],
                  )}
                  value={packet}
                  onChange={(v) => {
                    reset();
                    setPacket(v);
                  }}
                />
              </Field>
              {section === "recommend" && (
                <Field label="Minimum Mbps">
                  <NumberInput
                    min={0}
                    value={Number(minimum)}
                    onChange={(v) => {
                      reset();
                      setMinimum(String(v ?? 0));
                    }}
                  />
                </Field>
              )}
            </>
          )}
          <MonitorButton
            type="submit"
            variant="primary"
            disabled={!connected || busy || (needsVersions && !to) || (upgrade && !device)}
            icon={<ArrowRight size={16} />}
          >
            {busy
              ? "Reading…"
              : upgrade
                ? "Check snapshot"
                : section === "diff"
                  ? "Compare"
                  : "Search"}
          </MonitorButton>
        </form>
        <div className="at-examples">
          {suggestions[section]?.map((word) => (
            <MonitorButton
              key={word}
              size="sm"
              onClick={() => {
                pick(section, word);
              }}
            >
              {word || (section === "changes" ? "All changes" : "All models")}
            </MonitorButton>
          ))}
        </div>
      </section>
      {upgrade && (
        <MonitorNote>
          Checks the latest saved export.{" "}
          <a className="ax-link" href="#/snapshots">
            Capture a fresh snapshot
          </a>{" "}
          before planning an upgrade. No changes are applied.
        </MonitorNote>
      )}
      {section === "diff" && (
        <div className="ax-track" aria-label="Recent stable releases">
          {versions
            .filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v))
            .slice(0, 9)
            .reverse()
            .map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={to === v}
                onClick={() => {
                  reset();
                  setTo(v);
                }}
              >
                {v}
              </button>
            ))}
        </div>
      )}
      {section === "recommend" && (
        <MonitorNote>
          Lowest published MSRP first ·{" "}
          {test === "ethernet" ? "Routing with 25 IP filters" : "256 tunnels, AES-256-CBC + SHA256"}{" "}
          · discontinued models excluded when marked.
        </MonitorNote>
      )}
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {data && (
        <>
          {!data.snapshot && (
            <div className="at-pages">
              {pageId && (
                <MonitorButton size="sm" onClick={() => void run()} icon={<ArrowLeft size={14} />}>
                  Search results
                </MonitorButton>
              )}
              <span aria-live="polite">
                {pageId
                  ? `Page ${pageId}`
                  : `Showing ${data.rows.length}${data.more ? " · more available" : ""}`}
              </span>
              {!!data.offset && (
                <MonitorButton
                  size="sm"
                  onClick={() => void run(Math.max(0, data.offset - size), pageId)}
                >
                  Previous
                </MonitorButton>
              )}
              {data.more && (
                <MonitorButton size="sm" onClick={() => void run(data.offset + size, pageId)}>
                  Next
                </MonitorButton>
              )}
            </div>
          )}
          <Evidence data={data} open={(id) => void run(0, id)} />
        </>
      )}
    </>
  );
}
