import { tabTrack } from "../../kit/tab-track";
import { useEffectEvent, useEffect, useState, useRef } from "react";
import { CircuitBoard, Search, ArrowRight, ArrowLeft } from "lucide-react";
import { Reader, SourceLink } from "./reader";
import { KnowledgeReader, CollectionIcon, TopicIcon } from "./knowledge";
import { NetworkBook } from "./network-book";
import { KnowledgeSync } from "./knowledge-updates";
import { Field, NumberInput, Select, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorEmpty,
  StatusBadge,
} from "../../components/monitoring-ui";
import { ReleaseRange, UpgradeSteps, Draft } from "./releases";
import { TopicIndex } from "./topics";
import { ModelTray, Bench } from "./hardware";
import { CommandMap } from "./command";
import { atlasRead, options } from "./shared";
import type { Status } from "./shared";
import type { AtlasPage } from "../../routing/atlas-pages";
type RecordRow = Record<string, string | number | boolean | null>;
export type Results = {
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
  manual: ["WireGuard", "Bridge VLAN", "FastTrack", "OSPF", "WiFi", "DHCP", "IPsec", "Queues"],
  examples: ["Firewall", "DHCP", "Routing"],
  warnings: ["Bridge", "NAT", "IPsec"],
  properties: ["allowed-address", "mtu", "vlan-id"],
  videos: ["WiFi", "BGP", "VLAN"],
  dude: ["Discovery", "Maps", "Probes"],
  diff: ["/ip/firewall", "/interface/wifi", "/routing"],
  history: ["/ip/firewall/filter/add", "/interface/wireguard", "/routing/bgp/connection/add"],
  changes: ["", "bridge", "wifi", "bgp"],
  hardware: ["hAP ax3, RB5009"],
  benchmarks: ["hAP ax3", "RB5009", "CCR2004"],
  recommend: ["", "CCR", "RB5009"],
};
function Evidence({ data, open }: { data: Results; open: (id: string) => void }) {
  if (data.rows.length && ["page", "properties", "dude", "videos"].includes(data.section))
    return <Reader data={data} open={open} />;
  if (data.section === "videos")
    return (
      <MonitorNote>
        No matching transcript excerpts. Try another topic or check the Rosetta video index in
        Connections.
      </MonitorNote>
    );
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
      {data.rows[0]?.model && <Bench data={data} />}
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
                        {r[k] == null ? "—" : Number(r[k])} × {["1G", "2.5G", "SFP+"][j]}
                      </span>
                    ))}
                  </div>
                )}
                {test || r.ram_mb != null ? (
                  <>
                    <strong>
                      {measure.toLocaleString()} {test ? "Mbps" : "MB RAM"}
                    </strong>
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
                  <SourceLink url={r.url} label="Product" />
                  <SourceLink url={r.diagram} label="Block diagram" />
                </footer>
              </article>
            );
          }
          return (
            <article key={i}>
              <div className="at-meta">
                {[r.version, r.released, Number(r.is_breaking) ? "Breaking" : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              <h3>{r.category}</h3>
              <p>{r.excerpt}</p>
            </article>
          );
        })}
      </div>
    </>
  );
}

export function Catalog({
  view,
  status,
  reload,
}: {
  view: AtlasPage;
  status: Status;
  reload: number;
}) {
  const [section, setSection] = useState<string>(view.collections[0] ?? "manual");
  const connected = status.enabled && status.library;
  const needsVersions = ["diff", "changes", "upgrade"].includes(section);
  const hardware = view.id === "hardware-explorer";
  const knowledge = view.id === "knowledge-base";
  const [q, setQ] = useState(suggestions[section]?.[0] ?? "");
  const [versions, setVersions] = useState<string[]>([]);
  const [from, setFrom] = useState(connected ? "" : "7.25.2"),
    [to, setTo] = useState(connected ? "" : "7.25.3");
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
  function argumentsFor(offset = 0, id = "", query = q) {
    return upgrade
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
  }
  async function run(offset = 0, id = "", query = q) {
    if (!connected || (section === "diff" && (!from || !to || from === to))) return;
    reset();
    const ctrl = new AbortController();
    last.current = ctrl;
    setBusy(true);
    setPageId(id);
    try {
      const answer = await atlasRead<Results>(
        `/api/atlas/${upgrade ? "upgrade" : "library"}`,
        argumentsFor(offset, id, query),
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
      <section className={knowledge ? "kb-cover" : "ax-search"}>
        {knowledge && (
          <>
            <NetworkBook
              topic={<TopicIcon topic={q} size={24} />}
              collection={<CollectionIcon section={section} size={24} />}
            />
            <div className="ax-title kb-title">
              <h2>{view.label}</h2>
              <p>{view.sub}</p>
            </div>
          </>
        )}
        {view.collections.length > 1 && (
          <div ref={tabTrack} className="ax-tabs">
            {view.collections.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={section === v}
                onClick={() => {
                  if (section === v) return;
                  reset();
                  setSection(v);
                  if (!knowledge || !q.trim()) setQ(suggestions[v]?.[0] ?? "");
                }}
              >
                {knowledge && <CollectionIcon section={v} />}
                {labels[v]}
              </button>
            ))}
          </div>
        )}
        {section === "diff" && (
          <ReleaseRange
            versions={versions}
            from={from}
            to={to}
            change={(a, b) => {
              reset();
              setFrom(a);
              setTo(b);
            }}
          />
        )}
        {section === "hardware" && (
          <ModelTray
            query={q}
            change={(s) => {
              reset();
              setQ(s);
            }}
          />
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
              {connected ? (
                <Select
                  label="From"
                  value={from}
                  options={options(versions)}
                  onChange={(v) => {
                    reset();
                    setFrom(v);
                  }}
                />
              ) : (
                <TextInput value={from} onChange={setFrom} />
              )}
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
              {connected ? (
                <Select
                  label="Version"
                  value={to}
                  options={options(versions)}
                  onChange={(v) => {
                    reset();
                    setTo(v);
                  }}
                />
              ) : (
                <TextInput value={to} onChange={setTo} />
              )}
            </Field>
          )}
          {!upgrade && (
            <Field
              label={
                hardware
                  ? "Models or codes"
                  : section === "history" || section === "diff"
                    ? "Command path"
                    : section === "videos"
                      ? "Search transcript excerpts"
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
                placeholder={hardware ? "All models" : knowledge ? "Search RouterOS…" : "Search…"}
                maxLength={knowledge ? 180 : undefined}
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
            disabled={
              !connected ||
              busy ||
              (knowledge && !q.trim()) ||
              (section === "diff" && (!from || from === to)) ||
              (needsVersions && !to) ||
              (upgrade && !device)
            }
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
          {section !== "hardware" &&
            suggestions[knowledge ? "manual" : section]?.map((word) => (
              <MonitorButton
                key={word}
                size="sm"
                icon={knowledge && <TopicIcon topic={word} />}
                aria-pressed={knowledge ? q === word : undefined}
                onClick={() => {
                  pick(section, word);
                }}
              >
                {word || (section === "changes" ? "All changes" : "All models")}
              </MonitorButton>
            ))}
        </div>
        {knowledge && connected && <KnowledgeSync reload={reload} onUpdate={() => void run()} />}
      </section>
      {["manual", "videos", "dude"].includes(section) && (!connected || section === "dude") && (
        <TopicIndex section={section} query={q} choose={(word) => pick(section, word)} />
      )}
      {upgrade && <UpgradeSteps key={device} device={device} to={to} data={data} />}
      {!connected && (
        <Draft
          tool={upgrade ? "analyze_upgrade_compatibility" : "search_routeros_library"}
          body={argumentsFor()}
        />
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
      {knowledge && data?.rows.length ? (
        <KnowledgeReader data={data} size={size} go={(offset) => void run(offset)} />
      ) : (
        data && (
          <>
            {!data.snapshot && (
              <div className="at-pages">
                {pageId && (
                  <MonitorButton
                    size="sm"
                    onClick={() => void run()}
                    icon={<ArrowLeft size={14} />}
                  >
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
        )
      )}
    </>
  );
}
