import { useEffectEvent, useEffect, useState, useRef } from "react";
import {
  BookOpen,
  Cable,
  CircuitBoard,
  ExternalLink,
  GitCompare,
  KeyRound,
  Search,
  ArrowRight,
  ArrowLeft,
  Play,
  ShieldCheck,
} from "lucide-react";
import { Field, NumberInput, MultiSelect, Select, TextArea, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorEmpty,
  StatusBadge,
} from "../../components/monitoring-ui";
import { api, postJson } from "../../services/api";
import { ApprovalsPanel } from "../../components/operations/approvals-panel";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { RecordTable } from "../terminal/terminal-table";
import "./atlas.css";

type Status = {
  library: boolean;
  tools: { name: string; title: string }[];
  devices: {
    name: string;
    disabled: boolean;
    vault: boolean;
    pinned: boolean;
    api: boolean;
    rotatedAt?: number;
  }[];
};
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
};
type FleetResult = { results: { device: string; ok: boolean; error?: string; value?: unknown }[] };
const pages = [
  {
    label: "Reference",
    icon: BookOpen,
    help: "Search the manual, CLI field definitions, archived Dude pages and video transcripts.",
  },
  {
    label: "Releases",
    icon: GitCompare,
    help: "Trace a command across releases or check a saved configuration before an upgrade.",
  },
  {
    label: "Hardware",
    icon: CircuitBoard,
    help: "Compare models under the same test conditions. Published throughput is a lab measurement.",
  },
  {
    label: "Fleet",
    icon: Cable,
    help: "Run one read across selected routers. Filter and aggregate each router’s records before delivery.",
  },
  {
    label: "Trust",
    icon: KeyRound,
    help: "Review pending changes, credential sources and REST account rotation at startup.",
  },
];
const sources = [
  {
    manual: "Manual",
    examples: "Examples",
    warnings: "Warnings",
    properties: "CLI properties",
    videos: "Video transcripts",
    dude: "The Dude",
  },
  {
    diff: "Compare releases",
    history: "Command history",
    changes: "Changelog",
    upgrade: "Snapshot check",
  },
  { hardware: "Specifications", benchmarks: "Benchmarks", recommend: "Find a model" },
];
const suggestions: Record<string, string[]> = {
  manual: ["WireGuard", "Bridge VLAN", "FastTrack", "OSPF"],
  examples: ["Firewall", "DHCP", "Routing"],
  warnings: ["Bridge", "NAT", "IPsec"],
  properties: ["allowed-address", "mtu", "vlan-id"],
  videos: ["WiFi", "BGP", "VLAN"],
  dude: ["Discovery", "Maps", "Probes"],
  diff: ["/ip/firewall", "/interface/wifi", "/routing"],
  history: ["/ip/firewall/filter/add", "/interface/wireguard", "/routing/bgp/connection/add"],
  changes: ["bridge", "wifi", "bgp"],
  hardware: ["hAP ax3, RB5009", "CCR", "CRS"],
  benchmarks: ["hAP ax3", "RB5009", "CCR2004"],
  recommend: ["", "CCR", "RB5009"],
};
const options = (values: string[]) => values.map((value) => ({ value, label: value }));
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
        <MonitorNote>
          {data.snapshot} · {data.checked} paths checked · {data.issues} flagged · {data.unparsed}{" "}
          unparsed lines. {data.note}
        </MonitorNote>
      )}
      {!data.rows.length && (
        <MonitorEmpty
          compact
          title={
            data.snapshot ? "No flagged paths" : "No matches. Try fewer words or another source."
          }
        />
      )}
      <div className="at-evidence">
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

async function atlasRead<T>(url: string, body: unknown, signal?: AbortSignal) {
  const payload = await postJson<T & { error?: string }>(url, body, signal);
  if (payload.error) throw new Error(payload.error);
  return payload;
}

function Catalog({ page, status }: { page: number; status: Status }) {
  const choices = sources[page]!;
  const [section, setSection] = useState(Object.keys(choices)[0]!);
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
  const initialRead = useEffectEvent(() => run());
  useEffect(() => {
    const ctrl = new AbortController();
    if (status.library) {
      if (page === 1)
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
  }, [page, status.library]);
  if (!status.library)
    return (
      <MonitorEmpty title="Connect a local Rosetta database">
        Set MIKROTIK_ROSETTA_DB to the unpacked ros-help.db file on the MCP host and restart. Fleet
        and Trust work independently.
      </MonitorEmpty>
    );
  const size = pageId ? 12000 : 12;
  return (
    <>
      <form
        className="at-controls"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Field label="Collection">
          <Select
            label="Collection"
            value={section}
            options={Object.entries(choices).map(([value, label]) => ({ value, label }))}
            onChange={(v) => {
              reset();
              setSection(v);
              setQ(suggestions[v]?.[0] ?? "");
            }}
          />
        </Field>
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
              page === 2
                ? "Models or codes"
                : page === 1 && section !== "changes"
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
              placeholder={page === 2 ? "All models" : "Search…"}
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
          disabled={busy}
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
              setQ(word);
              void run(0, "", word);
            }}
          >
            {word || "All models"}
          </MonitorButton>
        ))}
      </div>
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
          <Evidence data={data} open={(id) => void run(0, id)} />
        </>
      )}
    </>
  );
}

function Receipt({ value }: { value: unknown }) {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === "object" && "rows" in value
      ? value.rows
      : null;
  if (
    Array.isArray(rows) &&
    rows.length &&
    rows.every((r) => r && typeof r === "object" && !Array.isArray(r))
  ) {
    const output = rows
      .slice(0, 250)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([field, cell]) => [
            field,
            typeof cell === "string" ? cell : (JSON.stringify(cell) ?? "—"),
          ]),
        ),
      );
    return (
      <>
        <RecordTable output={output} />
        {rows.length > output.length && (
          <small>Showing the first 250 rows. Narrow the source read to inspect more.</small>
        )}
      </>
    );
  }
  return (
    <PanelScrollArea className="max-h-[320px]">
      <pre>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>
    </PanelScrollArea>
  );
}

function Fleet({ status }: { status: Status }) {
  const names = status.devices.filter((d) => !d.disabled).map((d) => d.name);
  const [targets, setTargets] = useState<string[]>(() => (names.length === 1 ? names : []));
  const [tool, setTool] = useState(
    status.tools.find((t) => t.name === "get_system_resources")?.name ??
      status.tools[0]?.name ??
      "",
  );
  const [args, setArgs] = useState("{}"),
    [mode, setMode] = useState("Raw"),
    [query, setQuery] = useState("");
  const [result, setResult] = useState<FleetResult>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function read() {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const body = {
        tool,
        targets,
        arguments: JSON.parse(args),
        query: mode === "Query" ? JSON.parse(query) : undefined,
        jq_filter: mode === "jq" ? query : undefined,
      };
      setResult(await atlasRead<FleetResult>("/api/atlas/fleet", body));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="at-controls">
        <Field label="Read tool" className="at-wide">
          <Select
            disabled={busy}
            label="Read tool"
            options={status.tools.map((t) => ({ label: t.title, value: t.name, meta: t.name }))}
            value={tool}
            onChange={(v) => {
              setTool(v);
              setArgs("{}");
              setResult(undefined);
            }}
          />
        </Field>
        <Field label="Routers" className="at-wide">
          <MultiSelect
            disabled={busy}
            label="Routers"
            options={options(names)}
            value={targets}
            onChange={(v) => {
              setTargets(v);
              setResult(undefined);
            }}
          />
        </Field>
        <MonitorButton
          disabled={busy || names.length > 64}
          onClick={() => {
            setTargets(names);
            setResult(undefined);
          }}
        >
          Select all
        </MonitorButton>
        <Field label="Output">
          <Select
            label="Output"
            disabled={busy}
            options={options(["Raw", "Query", "jq"])}
            value={mode}
            onChange={(v) => {
              setMode(v);
              setResult(undefined);
              setQuery(v === "jq" ? ".[:10]" : '{"limit": 10}');
            }}
          />
        </Field>
        <MonitorButton
          disabled={!tool || !targets.length || busy}
          variant="primary"
          icon={<Play size={14} />}
          onClick={() => void read()}
        >
          {busy ? "Running…" : `Read ${targets.length}`}
        </MonitorButton>
      </div>
      <div className="at-editors">
        <Field label={`${tool} · arguments`}>
          <TextArea
            disabled={busy}
            mono
            value={args}
            rows={3}
            onChange={(v) => {
              setResult(undefined);
              setArgs(v);
            }}
          />
        </Field>
        {mode !== "Raw" && (
          <Field
            label={
              mode === "Query"
                ? "Query · where, groupBy, aggregate, field, orderBy, select, limit"
                : "jq · sort_by(.bytes | tonumber) | reverse | .[:10]"
            }
          >
            <TextArea
              disabled={busy}
              mono
              rows={3}
              value={query}
              onChange={(v) => {
                setResult(undefined);
                setQuery(v);
              }}
            />
          </Field>
        )}
      </div>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {result && (
        <div className="at-receipts" aria-live="polite">
          <span>
            {result.results.filter((r) => r.ok).length} of {result.results.length} received
          </span>
          {result.results.map((item) => (
            <i key={item.device} data-ok={item.ok} title={item.device} />
          ))}
        </div>
      )}
      {!targets.length && (
        <MonitorEmpty
          compact
          title={names.length ? "Choose routers to compare" : "No enabled routers"}
        />
      )}
      <div className="at-fleet">
        {targets.map((name) => {
          const response = result?.results.find((r) => r.device === name);
          return (
            <article key={name}>
              <h3>
                {name}
                <StatusBadge tone={response ? (response.ok ? "good" : "bad") : "default"}>
                  {response ? (response.ok ? "Received" : "Failed") : busy ? "Reading" : "Ready"}
                </StatusBadge>
              </h3>
              {response && <Receipt value={response.error ?? response.value} />}
            </article>
          );
        })}
      </div>
    </>
  );
}

function Trust({ status }: { status: Status }) {
  return (
    <>
      <ApprovalsPanel />
      <div className="at-fleet">
        {status.devices.map((d) => (
          <article key={d.name}>
            <h3>
              <ShieldCheck size={18} />
              {d.name}
              <StatusBadge tone={d.disabled ? "warn" : "good"}>
                {d.disabled ? "Disabled" : "Enabled"}
              </StatusBadge>
            </h3>
            <dl>
              {[
                ["Source", d.vault ? "KeePass" : "Device config"],
                ["SSH host key", d.pinned ? "Pinned" : "No pin"],
                ["REST", d.api ? "Enabled" : "Off"],
                [
                  "Last startup rotation",
                  d.rotatedAt ? new Date(d.rotatedAt).toLocaleString() : "None",
                ],
              ].map(([key, v]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
      <MonitorNote>
        Vault and rotation policy are configured on the host. Restart to reload the inventory. No
        credential values are displayed.
      </MonitorNote>
    </>
  );
}

export function Atlas() {
  const [page, setPage] = useState(0),
    [status, setStatus] = useState<Status>(),
    [error, setError] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    void api<Status>("/api/atlas/status", ctrl.signal)
      .then(setStatus)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(String(e));
      });
    return () => ctrl.abort();
  }, []);
  return (
    <section className="at" data-section={page}>
      <header>
        <div className="at-heading">
          <h2>RouterOS Atlas</h2>
          {status && (
            <StatusBadge tone={status.library ? "good" : "warn"}>
              {status.library ? "Local database" : "Library offline"}
            </StatusBadge>
          )}
        </div>
        <nav aria-label="Atlas views">
          {pages.map(({ label, icon: Icon }, i) => (
            <button type="button" key={label} aria-pressed={page === i} onClick={() => setPage(i)}>
              <Icon size={20} />
              {label}
              <i />
            </button>
          ))}
        </nav>
        <svg viewBox="0 0 1000 42" preserveAspectRatio="none" aria-hidden="true">
          {pages.map(({ label }, i) => (
            <path
              key={label}
              data-on={i === page}
              d={`M${100 + 200 * i} 0v5 Q${100 + 200 * i} ${12 + i * 4} ${86 + 200 * i} ${12 + i * 4} H${42 + i * 6} Q${28 + i * 6} ${12 + i * 4} ${28 + i * 6} 42`}
            />
          ))}
        </svg>
        <p>{pages[page]!.help}</p>
      </header>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {status ? (
        page === 3 ? (
          <Fleet status={status} />
        ) : page === 4 ? (
          <Trust status={status} />
        ) : (
          <Catalog key={page} page={page} status={status} />
        )
      ) : (
        !error && <p role="status">Reading inventory…</p>
      )}
    </section>
  );
}
