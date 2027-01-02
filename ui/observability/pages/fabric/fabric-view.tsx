/**
 * Network → L2 Fabric, after the "Net-Fabric" board: which host sits behind
 * which bridge port. Reads /api/fabric, backed by the same analyzer the MCP
 * tools use (`src/core/l2-fabric.ts`), so the page never disagrees with a tool.
 */
import { PanelScrollArea } from "../../app/dashboard-scroll";
import "../../styles/monitoring.css";
import "./fabric.css";
import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Inbox, RefreshCw, SearchX } from "lucide-react";
import { api } from "../../services/api";
import { LoadingState } from "../../components/loading-state";
import {
  Metric,
  MetricStrip,
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSearch,
  PageIntro,
  RouterPicker,
  StatusBadge,
  StatusDot,
  useStaggerIn,
} from "../../components/monitoring-ui";
import { DirectoryStatus } from "../clients/directory-status";
import type { Tone } from "../../components/monitoring-ui";
import { DetailBlock, DetailList, RowDrawer, RowMenu, RowMore, tipProps } from "../../kit";
import type { Tone as KitTone } from "../../kit";

interface DevicesPayload {
  defaultDevice: string;
  devices: { name: string }[];
}

interface FabricHost {
  mac: string;
  label: string;
  nameSource: string;
  ip?: string;
  hostname?: string;
  identity?: string;
  vendor?: string;
  isNetworkDevice: boolean;
  hasLease: boolean;
}
interface FabricPort {
  interface: string;
  bridge?: string;
  role: "access" | "uplink" | "hybrid" | "empty";
  hostCount: number;
  hosts: FabricHost[];
  peerIdentity?: string;
}
interface FabricMap {
  device: string;
  ports: FabricPort[];
  stats: {
    ports: number;
    hosts: number;
    accessPorts: number;
    uplinks: number;
    unidentified: number;
  };
  localMacs: string[];
  error?: string;
}

const ROLE_TONE: Record<FabricPort["role"], Tone> = {
  uplink: "brand",
  access: "good",
  hybrid: "warn",
  empty: "default",
};
/** The faceplate colour per role: indigo uplink, teal access, amber hybrid. */
const ROLE_COLOR: Record<FabricPort["role"], string> = {
  uplink: "var(--brand)",
  access: "var(--sig)",
  hybrid: "var(--warning)",
  empty: "var(--text-faint)",
};
const PORT_COLS = "grid-cols-[minmax(0,1.2fr)_112px_minmax(0,1fr)_96px_26px]";
const HOST_COLS = "grid-cols-[16px_minmax(0,240px)_170px_130px_minmax(0,1fr)_26px]";
const KIT_TONE: Record<Tone, KitTone> = {
  good: "ok",
  warn: "warn",
  bad: "bad",
  brand: "acc",
  default: "off",
};
/** Where a host's name came from, as the drawer writes it. */
const SOURCE: Record<string, string> = {
  dhcp: "DHCP lease",
  arp: "ARP",
  neighbor: "Neighbour",
  vendor: "Vendor only",
  none: "Nothing",
};
/** Hosts shown under an open port before "Show N more hosts". */
const HOSTS_SHOWN = 5;
const LEAD =
  "Which host sits behind which bridge port. Names come from DHCP, ARP, neighbours and the vendor.";

/** No DHCP name, no IP and no neighbour entry: the analyzer counts these as unidentified. */
const unidentified = (h: FabricHost): boolean =>
  h.nameSource === "vendor" || h.nameSource === "none";
const roleName = (role: FabricPort["role"]): string => role[0].toUpperCase() + role.slice(1);
const hhmm = (ms: number): string =>
  new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Per-port occupancy: which hosts sit behind each bridge port. */
export function FabricView(): ReactNode {
  const [device, setDevice] = useState<string | undefined>(undefined);
  const [routers, setRouters] = useState<DevicesPayload | null>(null);
  const [data, setData] = useState<FabricMap | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [query, setQuery] = useState("");
  // Ports the user opened or closed, against the default (first port, or search hits).
  const [toggled, setToggled] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // The row drawer: a port (by interface) or a host (by MAC).
  const [drawer, setDrawer] = useState<{ port: string } | { mac: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void api<DevicesPayload>("/api/devices")
      .then(setRouters)
      .catch(() => setRouters(null));
  }, []);

  const load = useCallback(() => {
    void api<FabricMap>(`/api/fabric${device ? `?device=${encodeURIComponent(device)}` : ""}`)
      .then((d) => {
        setError(d.error ?? null);
        if (!d.error) {
          setData(d);
          setReadAt(Date.now());
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }, [device]);
  const [loadedDevice, setLoadedDevice] = useState(device);
  if (loadedDevice !== device) {
    setLoadedDevice(device);
    setBusy(true);
    setError(null);
    setData(null);
    setToggled(new Set());
    setExpanded(new Set());
  }
  const reload = () => {
    setBusy(true);
    setError(null);
    load();
  };
  useEffect(() => load(), [load]);

  const q = query.trim().toLowerCase();
  const ports = (data?.ports ?? [])
    .map((p) =>
      q
        ? {
            ...p,
            hosts: p.hosts.filter(
              (h) =>
                h.label.toLowerCase().includes(q) ||
                h.mac.toLowerCase().includes(q) ||
                (h.ip ?? "").includes(q) ||
                p.interface.toLowerCase().includes(q),
            ),
          }
        : p,
    )
    .filter((p) => !q || p.hosts.length > 0 || p.interface.toLowerCase().includes(q));
  useStaggerIn(listRef, ".fabric-port", `${q}|${data?.device ?? ""}|${readAt ?? 0}`);

  const defaultOpen = (p: FabricPort, i: number) => (q ? p.hosts.length > 0 : i === 0);
  const isOpen = (p: FabricPort, i: number): boolean =>
    defaultOpen(p, i) !== toggled.has(p.interface);
  const allExpanded = ports.every(isOpen);
  function toggleAll() {
    setToggled(
      new Set(
        ports
          .filter((port, i) => defaultOpen(port, i) === allExpanded)
          .map((port) => port.interface),
      ),
    );
  }
  const openPorts = new Set(ports.filter((p, i) => isOpen(p, i)).map((p) => p.interface));
  const toggle = (name: string) => {
    const next = new Set(toggled);
    if (!next.delete(name)) next.add(name);
    setToggled(next);
  };
  const onSearch = (value: string) => {
    setQuery(value);
    setToggled(new Set());
  };
  const openPort = (name: string) => {
    if (!openPorts.has(name)) toggle(name);
  };
  // Hosts the table shows right now, in order: what the host drawer walks.
  const shownHosts = ports.flatMap((p, i) =>
    isOpen(p, i)
      ? (expanded.has(p.interface) ? p.hosts : p.hosts.slice(0, HOSTS_SHOWN)).map((h) => ({
          h,
          port: p,
        }))
      : [],
  );

  const names = routers?.devices.map((d) => d.name) ?? [];
  const bridges = [...new Set((data?.ports ?? []).map((p) => p.bridge).filter(Boolean))];
  const s = data?.stats;
  const shown = data?.device ?? device ?? routers?.defaultDevice;

  return (
    <section className="fabric grid min-w-0 content-start gap-[18px] max-sm:gap-3.5">
      <PageIntro
        eyebrow={
          shown != null
            ? `L2 Fabric · ${shown}${readAt != null && data ? ` · read at ${hhmm(readAt)}` : ""}`
            : undefined
        }
        heading={
          error != null ? (
            <em>Could not read the bridge.</em>
          ) : data && s ? (
            <>
              {plural(s.hosts, "host", "hosts")} on {plural(s.ports, "port", "ports")}.
              {s.unidentified > 0 && (
                <>
                  {" "}
                  <span className="w">{s.unidentified} unidentified.</span>
                </>
              )}
            </>
          ) : undefined
        }
        lead={LEAD}
        actions={
          <>
            {names.length > 1 && (
              <>
                <span className="monitor-label">Router</span>
                <RouterPicker
                  label="Device"
                  value={device ?? routers?.defaultDevice ?? ""}
                  onChange={(next) => setDevice(next || undefined)}
                  routers={names}
                  defaultRouter={routers?.defaultDevice}
                />
              </>
            )}
            <MonitorButton
              disabled={busy}
              icon={<RefreshCw aria-hidden="true" className={busy ? "animate-spin" : undefined} />}
              onClick={reload}
            >
              Refresh
            </MonitorButton>
          </>
        }
      />

      {error != null ? (
        <MonitorNote tone="bad" role="alert" icon={<AlertTriangle aria-hidden="true" />}>
          <b className="text-foreground font-medium">Could not reach the device.</b>{" "}
          <span className="text-muted-foreground">{error}</span>
        </MonitorNote>
      ) : data == null || s == null ? (
        <LoadingState label="Loading the L2 fabric" layout="cards" />
      ) : (
        <>
          <MetricStrip label="Fabric totals" minCell={150}>
            <Metric
              label="Occupied ports"
              value={s.ports}
              hint={
                bridges.length === 1
                  ? `on ${bridges[0]}`
                  : bridges.length
                    ? `on ${bridges.length} bridges`
                    : "no bridge"
              }
            />
            <Metric label="Hosts" tone="good" value={s.hosts} hint="seen passing frames" />
            <Metric label="Access" value={s.accessPorts} hint="one host each" />
            <Metric label="Uplink" value={s.uplinks} hint="switch or many hosts" />
            <Metric
              label="Unidentified"
              tone={s.unidentified > 0 ? "warn" : "default"}
              value={s.unidentified}
              hint="no lease, ARP or neighbour entry"
            />
          </MetricStrip>

          {data.ports.length > 0 && (
            <MonitorPanel
              title="Bridge ports"
              description="Each dot represents a host seen behind that port. The legend identifies the port role."
              extra={
                <span className="monitor-legend">
                  {(["uplink", "access", "hybrid"] as const).map((r) => (
                    <span key={r} className="inline-flex items-center gap-1.5">
                      <StatusDot tone={ROLE_TONE[r]} />
                      {roleName(r)}
                    </span>
                  ))}
                </span>
              }
            >
              <Faceplate
                device={data.device}
                ports={data.ports}
                readAt={readAt}
                open={openPorts}
                onOpen={openPort}
              />
            </MonitorPanel>
          )}

          <MonitorPanel
            title="Hosts by port"
            aria-label="Hosts by port"
            flush
            extra={
              <>
                <MonitorSearch
                  className="fabric-search"
                  label="Find a host"
                  placeholder="Find a MAC, IP or host name"
                  value={query}
                  onChange={onSearch}
                />
                <StatusBadge quiet dot={false}>
                  Read-only
                </StatusBadge>
              </>
            }
          >
            <DirectoryStatus
              matches={ports.length}
              total={data.ports.length}
              noun="ports"
              onReset={query ? () => onSearch("") : undefined}
            >
              {ports.length > 1 && (
                <MonitorButton size="sm" onClick={toggleAll}>
                  {allExpanded ? "Collapse all ports" : "Expand all ports"}
                </MonitorButton>
              )}
            </DirectoryStatus>
            {ports.length === 0 ? (
              <div className="border-t border-line">
                {data.ports.length === 0 ? (
                  <MonitorEmpty icon={<Inbox />} title="No bridge hosts">
                    This router may have no bridge, or switch-chip offload is forwarding without
                    filling the host table.
                  </MonitorEmpty>
                ) : (
                  <MonitorEmpty compact icon={<SearchX />} title="No host matches that search" />
                )}
              </div>
            ) : (
              <PanelScrollArea orientation="horizontal">
                <div ref={listRef} className="min-w-[720px]">
                  <div className={`monitor-thead ${PORT_COLS}`}>
                    <span>Port</span>
                    <span>Role</span>
                    <span>Bridge</span>
                    <span className="text-right">Hosts</span>
                    <span />
                  </div>
                  {ports.map((p, i) => {
                    const open = isOpen(p, i);
                    const all = expanded.has(p.interface);
                    const hosts = all ? p.hosts : p.hosts.slice(0, HOSTS_SHOWN);
                    const more = p.hosts.length - hosts.length;
                    const panelId = `fabric-hosts-${i}`;
                    return (
                      <Fragment key={p.interface}>
                        <RowMenu
                          title={p.interface}
                          sub={`${roleName(p.role)} · ${plural(p.hostCount, "host", "hosts")}`}
                          onOpen={() => setDrawer({ port: p.interface })}
                          cells={{
                            port: { value: p.interface, search: () => onSearch(p.interface) },
                            role: { value: roleName(p.role) },
                            bridge: { value: p.bridge ?? "", copy: p.bridge != null },
                            hosts: { value: String(p.hostCount) },
                          }}
                          copies={[{ label: "Port name", value: p.interface }]}
                          row={p}
                          actions={[
                            {
                              label: open ? "Hide hosts" : "Show hosts",
                              icon: open ? (
                                <ChevronDown aria-hidden="true" />
                              ) : (
                                <ChevronRight aria-hidden="true" />
                              ),
                              onSelect: () => toggle(p.interface),
                            },
                            ...(more > 0
                              ? [
                                  {
                                    label: `Show ${more} more hosts`,
                                    onSelect: () => {
                                      openPort(p.interface);
                                      setExpanded(new Set(expanded).add(p.interface));
                                    },
                                  },
                                ]
                              : []),
                          ]}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            className={`monitor-row fabric-port ${PORT_COLS}`}
                            data-selected={open || undefined}
                            aria-expanded={open}
                            aria-controls={open ? panelId : undefined}
                            onClick={() => toggle(p.interface)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                toggle(p.interface);
                              }
                            }}
                          >
                            <span
                              data-col="port"
                              className="flex min-w-0 items-center gap-2 text-muted-foreground"
                            >
                              {open ? (
                                <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
                              ) : (
                                <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
                              )}
                              <span className="p truncate font-mono text-[12px]">
                                {p.interface}
                              </span>
                              {p.peerIdentity != null && (
                                <span className="truncate text-[12px] text-faint">
                                  ↔ {p.peerIdentity}
                                </span>
                              )}
                            </span>
                            <span data-col="role">
                              <StatusBadge tone={ROLE_TONE[p.role]}>{roleName(p.role)}</StatusBadge>
                            </span>
                            <span
                              data-col="bridge"
                              className="truncate font-mono text-[12px] text-fg-secondary"
                            >
                              {p.bridge ?? "—"}
                            </span>
                            <span
                              data-col="hosts"
                              className="text-right text-foreground tabular-nums"
                            >
                              {p.hostCount}
                            </span>
                            <RowMore />
                          </div>
                        </RowMenu>
                        {open && (
                          <div id={panelId} className="bg-glass">
                            {hosts.map((h) => {
                              const unknown = unidentified(h);
                              return (
                                <RowMenu
                                  key={h.mac}
                                  title={h.label}
                                  sub={`${h.mac} · ${p.interface}`}
                                  onOpen={() => setDrawer({ mac: h.mac })}
                                  cells={{
                                    name: { value: h.label, search: () => onSearch(h.label) },
                                    mac: {
                                      value: h.mac,
                                      kind: "id",
                                      search: () => onSearch(h.mac),
                                    },
                                    ip: h.ip
                                      ? { value: h.ip, kind: "ip", search: () => onSearch(h.ip!) }
                                      : { value: "" },
                                    vendor: { value: h.vendor ?? "" },
                                  }}
                                  copies={[
                                    { label: "MAC address", value: h.mac },
                                    ...(h.ip ? [{ label: "IP address", value: h.ip }] : []),
                                  ]}
                                  row={h}
                                >
                                  <div
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`${h.label}, ${h.mac}`}
                                    data-selected={
                                      (drawer && "mac" in drawer && drawer.mac === h.mac) ||
                                      undefined
                                    }
                                    className={`fabric-host grid ${HOST_COLS} items-center gap-3 border-t border-line py-[7px] pr-[18px] pl-[44px] text-[13px]`}
                                    onClick={() => setDrawer({ mac: h.mac })}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        setDrawer({ mac: h.mac });
                                      }
                                    }}
                                  >
                                    <span className="grid place-items-center text-brand">
                                      {h.isNetworkDevice && (
                                        <svg
                                          viewBox="0 0 24 24"
                                          className="size-4"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth={1.5}
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          role="img"
                                          aria-label="Network device"
                                        >
                                          <rect x="3" y="8" width="18" height="8" rx="2" />
                                          <path d="M7 12h.01M11 12h.01M15 12h.01" />
                                        </svg>
                                      )}
                                    </span>
                                    <span
                                      data-col="name"
                                      className="flex min-w-0 items-center gap-2"
                                    >
                                      <span
                                        className={`truncate ${unknown ? "text-warning" : "text-foreground"}`}
                                      >
                                        {h.label}
                                      </span>
                                      {unknown && (
                                        <span className="monitor-badge h-5" data-tone="warn">
                                          Unidentified
                                        </span>
                                      )}
                                    </span>
                                    <span
                                      data-col="mac"
                                      className="truncate font-mono text-[12px] text-fg-secondary"
                                    >
                                      {h.mac}
                                    </span>
                                    <span
                                      data-col="ip"
                                      className={`truncate font-mono text-[12px] ${h.ip ? "text-fg-secondary" : "text-faint"}`}
                                    >
                                      {h.ip ?? "—"}
                                    </span>
                                    <span data-col="vendor" className="min-w-0">
                                      {h.vendor != null && (
                                        <span className="monitor-chip">{h.vendor}</span>
                                      )}
                                    </span>
                                    <RowMore />
                                  </div>
                                </RowMenu>
                              );
                            })}
                            {more > 0 && (
                              <div className="border-t border-line py-2 pr-[18px] pb-2.5 pl-[44px]">
                                <MonitorButton
                                  variant="ghost"
                                  size="sm"
                                  className="fabric-more"
                                  icon={<ChevronDown aria-hidden="true" />}
                                  onClick={() => setExpanded(new Set(expanded).add(p.interface))}
                                >
                                  Show {more} more hosts
                                </MonitorButton>
                              </div>
                            )}
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              </PanelScrollArea>
            )}
            <div className="monitor-foot">
              <span>
                Roles come from how many hosts sit behind a port: one host is an access port, more
                than four or another switch is an uplink, in between is hybrid. Search finds a host
                on any port and opens it.
              </span>
            </div>
          </MonitorPanel>
          <FabricDrawer
            drawer={drawer}
            onDrawer={setDrawer}
            ports={ports}
            hosts={shownHosts}
            open={openPorts}
            onToggle={toggle}
          />
        </>
      )}
    </section>
  );
}

/** The row drawer for a port or a host: what the row holds, in full. */
function FabricDrawer({
  drawer,
  onDrawer,
  ports,
  hosts,
  open,
  onToggle,
}: {
  drawer: { port: string } | { mac: string } | null;
  onDrawer: (next: { port: string } | { mac: string } | null) => void;
  ports: FabricPort[];
  hosts: { h: FabricHost; port: FabricPort }[];
  open: Set<string>;
  onToggle: (name: string) => void;
}): ReactNode {
  if (!drawer) return null;
  const close = () => onDrawer(null);
  if ("port" in drawer) {
    const at = ports.findIndex((p) => p.interface === drawer.port);
    const p = at >= 0 ? ports[at]! : null;
    if (!p) return null;
    return (
      <RowDrawer
        open
        onClose={close}
        label={`Port details: ${p.interface}`}
        status={{ tone: KIT_TONE[ROLE_TONE[p.role]], label: roleName(p.role) }}
        title={p.interface}
        meta={[p.bridge, p.peerIdentity ? `↔ ${p.peerIdentity}` : ""].filter(Boolean).join(" · ")}
        rowKey={p.interface}
        nav={{
          index: at,
          total: ports.length,
          onPrev: at > 0 ? () => onDrawer({ port: ports[at - 1]!.interface }) : undefined,
          onNext:
            at < ports.length - 1 ? () => onDrawer({ port: ports[at + 1]!.interface }) : undefined,
        }}
        storageKey="fabric"
        primary={
          <MonitorButton size="sm" onClick={() => onToggle(p.interface)}>
            {open.has(p.interface) ? "Hide hosts" : "Show hosts"}
          </MonitorButton>
        }
      >
        <DetailList
          items={[
            { label: "Port", value: p.interface, mono: true },
            { label: "Role", value: roleName(p.role) },
            { label: "Bridge", value: p.bridge ?? "—", mono: true },
            { label: "Hosts", value: p.hostCount },
            ...(p.peerIdentity ? [{ label: "Neighbour", value: p.peerIdentity, mono: true }] : []),
          ]}
        />
        {p.hosts.length > 0 && (
          <DetailBlock label="Hosts" aside={plural(p.hosts.length, "host", "hosts")}>
            <DetailList
              items={p.hosts.map((h) => ({ label: h.label, value: h.ip ?? h.mac, mono: true }))}
            />
          </DetailBlock>
        )}
      </RowDrawer>
    );
  }
  const at = hosts.findIndex((x) => x.h.mac === drawer.mac);
  const row = at >= 0 ? hosts[at]! : null;
  if (!row) return null;
  const { h, port } = row;
  const unknown = unidentified(h);
  return (
    <RowDrawer
      open
      onClose={close}
      label={`Host details: ${h.label}`}
      status={unknown ? { tone: "warn", label: "Unidentified" } : undefined}
      title={h.label}
      meta={`${port.interface} · ${h.mac}`}
      rowKey={h.mac}
      nav={{
        index: at,
        total: hosts.length,
        onPrev: at > 0 ? () => onDrawer({ mac: hosts[at - 1]!.h.mac }) : undefined,
        onNext: at < hosts.length - 1 ? () => onDrawer({ mac: hosts[at + 1]!.h.mac }) : undefined,
      }}
      storageKey="fabric"
    >
      <DetailList
        items={[
          { label: "Name", value: h.label },
          { label: "Name from", value: SOURCE[h.nameSource] ?? h.nameSource },
          { label: "MAC address", value: h.mac, mono: true },
          { label: "IP address", value: h.ip ?? "—", mono: true },
          ...(h.hostname ? [{ label: "Host name", value: h.hostname, mono: true }] : []),
          ...(h.identity ? [{ label: "Identity", value: h.identity, mono: true }] : []),
          { label: "Vendor", value: h.vendor ?? "—" },
          { label: "DHCP lease", value: h.hasLease ? "Yes" : "No" },
          { label: "Network device", value: h.isNetworkDevice ? "Yes" : "No" },
          { label: "Port", value: port.interface, mono: true },
          { label: "Bridge", value: port.bridge ?? "—", mono: true },
        ]}
      />
    </RowDrawer>
  );
}

const PORT_W = 136;
const PORT_GAP = 18;
const PLATE_H = 150;

/**
 * The bridge faceplate from the board: one tile per occupied port, tinted by
 * role, with a dot per host behind it. Open ports in the table are lit.
 */
function Faceplate({
  device,
  ports,
  readAt,
  open,
  onOpen,
}: {
  device: string;
  ports: FabricPort[];
  readAt: number | null;
  open: Set<string>;
  /** Opens the port's hosts in the table. */
  onOpen?: (name: string) => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useStaggerIn(ref, ".fabric-plate-port", `${device}|${readAt ?? 0}`);
  const w = Math.max(1100, 48 + ports.length * (PORT_W + PORT_GAP) - PORT_GAP);
  return (
    <PanelScrollArea orientation="horizontal">
      <div ref={ref} className="leading-[21px]">
        <svg
          viewBox={`0 0 ${w} ${PLATE_H}`}
          width="100%"
          height={PLATE_H}
          className="kit-tips inline align-baseline"
          style={{ minWidth: w > 1100 ? w * 0.75 : 640 }}
          role="group"
          aria-label="Occupied bridge ports and how many hosts sit behind each"
        >
          <rect
            x="0.5"
            y="0.5"
            width={w - 1}
            height={PLATE_H - 1}
            rx="14"
            fill="var(--surface-2)"
            stroke="var(--line-2)"
          />
          <text x="24" y="30" fontSize="11" fill="var(--text-faint)" letterSpacing=".08em">
            BRIDGE · {device}
          </text>
          {readAt != null && (
            <>
              <circle cx={w - 28} cy="26" r="3.5" fill="var(--sig)" />
              <text
                x={w - 40}
                y="30"
                textAnchor="end"
                fontSize="11"
                fill="var(--muted-foreground)"
                fontFamily="Geist Mono, monospace"
              >
                read {hhmm(readAt)}
              </text>
            </>
          )}
          {ports.map((p, i) => {
            const x = 24 + i * (PORT_W + PORT_GAP);
            const col = ROLE_COLOR[p.role];
            const lit = open.has(p.interface);
            const n = p.hostCount;
            return (
              <g
                key={p.interface}
                className="fabric-plate-port"
                aria-label={`${p.interface}: ${roleName(p.role)}, ${plural(n, "host", "hosts")}`}
                {...tipProps(() => ({
                  title: p.interface,
                  sub: p.bridge,
                  led: KIT_TONE[ROLE_TONE[p.role]],
                  rows: [
                    { label: "Role", value: roleName(p.role), color: col },
                    { label: "Hosts", value: n },
                    ...(p.peerIdentity ? [{ label: "Neighbour", value: p.peerIdentity }] : []),
                    {
                      label: "Unidentified",
                      value: p.hosts.filter(unidentified).length,
                    },
                  ],
                  action:
                    onOpen && !lit
                      ? { label: "Show hosts", onClick: () => onOpen(p.interface) }
                      : undefined,
                }))}
              >
                <rect
                  x={x}
                  y="46"
                  width={PORT_W}
                  height="82"
                  rx="10"
                  fill={col}
                  fillOpacity={lit ? 0.12 : 0.06}
                  stroke={col}
                  strokeOpacity={lit ? 0.9 : 0.35}
                />
                <rect
                  x={x + 12}
                  y="58"
                  width="30"
                  height="22"
                  rx="3"
                  fill="none"
                  stroke={col}
                  strokeWidth="1.4"
                />
                <rect x={x + 20} y="76" width="14" height="4" fill={col} />
                <text
                  x={x + 52}
                  y="68"
                  fontSize="12"
                  fontWeight="600"
                  fill="var(--foreground)"
                  fontFamily="Geist Mono, monospace"
                >
                  {p.interface}
                </text>
                <text x={x + 52} y="82" fontSize="10" fill={col}>
                  {roleName(p.role)}
                  {p.peerIdentity ? ` · ${p.peerIdentity}` : ""}
                </text>
                {Array.from({ length: Math.min(n, 10) }, (_, j) => (
                  <circle
                    key={j}
                    cx={x + 16 + j * 11}
                    cy="104"
                    r="3.6"
                    fill={col}
                    fillOpacity={0.95}
                  />
                ))}
                <text
                  x={x + PORT_W - 12}
                  y="122"
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--muted-foreground)"
                  fontFamily="Geist Mono, monospace"
                >
                  {plural(n, "host", "hosts")}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </PanelScrollArea>
  );
}
