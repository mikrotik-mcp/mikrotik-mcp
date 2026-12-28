import { atlasPages } from "./atlas-pages";
import type { AtlasId } from "./atlas-pages";
import { NAVIGATION_SECTIONS, PAGE_SEARCH_TERMS } from "./navigation-sections";

import { memoryPages } from "./memory-pages";
import type { MemoryId } from "./memory-pages";
export type ViewId = RootViewId | MemoryId;
export type RootViewId =
  | "terminal"
  | "scripts"
  | "routeros-inventory"
  | "routeros-operations"
  | "address-lists"
  | "files"
  | "logs"
  | "learning-lab"
  | "network-lab"
  | "bandwidth"
  | "ip-intelligence"
  | "openvpn"
  | "socks5"
  | "mtproxy"
  | "whatsapp-proxy"
  | "portal-atlas"
  | "http-proxy"
  | "wireguard-users"
  | "atlas"
  | AtlasId
  | "recovery-lab"
  | "automation-studio"
  | "flight-recorder"
  | "service-routing"
  | "client-checks"
  | "router-migration"
  | "support-bundles"
  | "prompts"
  | "home-internet"
  | "overview"
  | "devices"
  | "interfaces"
  | "clients"
  | "investigations"
  | "service-contracts"
  | "round-trip"
  | "aaa"
  | "topology"
  | "fabric"
  | "vulns"
  | "access"
  | "packets"
  | "flows"
  | "site-activity"
  | "snapshots"
  | "drift"
  | "policies"
  | "simulator"
  | "schedules"
  | "explain"
  | "attacks"
  | "txn"
  | "plan"
  | "s3"
  | "backups"
  | "modules"
  | "config"
  | "memory"
  | "feedback"
  | "alerts"
  | "releases"
  | "capsman"
  | "sessions"
  | "feed";
export function isMemoryView(id: ViewId): id is MemoryId {
  return id === "memory" || id.startsWith("memory/");
}

export function rootView(id: ViewId): RootViewId {
  return isMemoryView(id) ? "memory" : id;
}

export const VIEWS: { id: ViewId; label: string; sub: string }[] = [
  {
    id: "network-lab",
    label: "Network Lab",
    sub: "Compare evidence and rehearse network decisions",
  },
  {
    id: "learning-lab",
    label: "Learning Lab",
    sub: "Practice RouterOS scenarios and ask the tutor",
  },
  {
    id: "bandwidth",
    label: "Tunnel Bandwidth",
    sub: "Bounded tunnel tests, source throughput history and comparison",
  },
  {
    id: "ip-intelligence",
    label: "IP Intelligence",
    sub: "Full IP, ASN, location & risk details from two independent providers",
  },
  {
    id: "openvpn",
    label: "OpenVPN",
    sub: "Active VPN connections, connection time & session control",
  },
  {
    id: "socks5",
    label: "SOCKS5",
    sub: "Per-user traffic history, listener settings and traffic paths",
  },
  {
    id: "mtproxy",
    label: "Telegram MTProxy",
    sub: "Telegram proxy traffic history, connection counts and account activity",
  },
  {
    id: "portal-atlas",
    label: "Portal Atlas",
    sub: "Portal gateway, protocol access, traffic analytics and deployment guide",
  },
  {
    id: "whatsapp-proxy",
    label: "WhatsApp Proxy",
    sub: "Chat and media relay health, connection settings and traffic history",
  },
  {
    id: "http-proxy",
    label: "HTTP Proxy",
    sub: "Proxy settings, access rules and transfer history",
  },
  {
    id: "wireguard-users",
    label: "WireGuard Users",
    sub: "Add remote users with a QR code, set an end date, revoke",
  },
  {
    id: "atlas",
    label: "RouterOS Atlas",
    sub: "Manuals, release changes, hardware comparisons, fleet reads and credentials",
  },
  ...atlasPages,
  {
    id: "recovery-lab",
    label: "Recovery Lab",
    sub: "Rehearse portable recovery in an isolated CHR environment",
  },
  {
    id: "automation-studio",
    label: "Automation Studio",
    sub: "Compare policies and rehearse network decisions",
  },
  {
    id: "flight-recorder",
    label: "Flight Recorder",
    sub: "Preserved evidence before, during and after an incident",
  },
  {
    id: "service-routing",
    label: "Service Routing",
    sub: "Router routes, policy rules and managed service exits",
  },
  {
    id: "client-checks",
    label: "Client Check",
    sub: "Measure from the affected phone or laptop — compare Wi-Fi and VPN",
  },
  {
    id: "router-migration",
    label: "Router Migration",
    sub: "Map, rehearse and prepare a replacement router safely",
  },
  {
    id: "support-bundles",
    label: "Support Bundles",
    sub: "Review and export minimised network evidence",
  },
  { id: "prompts", label: "Prompts", sub: "Ready-made workflows, tailored to your next request" },
  {
    id: "home-internet",
    label: "Home Internet",
    sub: "Understand slowdowns, manage your household & compare paths",
  },
  { id: "overview", label: "Overview", sub: "Calls, latency & risk at a glance" },
  {
    id: "terminal",
    label: "Terminal",
    sub: "RouterOS consoles in dockable panes — history, favourites, broadcast",
  },
  {
    id: "files",
    label: "Files",
    sub: "The files of every router — search, upload, download, copy between routers",
  },
  {
    id: "logs",
    label: "Logs",
    sub: "Search and follow live RouterOS logs across routers",
  },
  {
    id: "scripts",
    label: "Scripts",
    sub: "Router scripts, running jobs and environment variables",
  },
  {
    id: "routeros-inventory",
    label: "RouterOS Inventory",
    sub: "Browse RouterOS tables and settings by menu",
  },
  {
    id: "routeros-operations",
    label: "RouterOS Operations",
    sub: "Find and run a scoped RouterOS operation",
  },
  {
    id: "address-lists",
    label: "Address Lists",
    sub: "Firewall entries, IP membership and router transfers",
  },
  { id: "devices", label: "Devices", sub: "Router management, connectivity & system health" },
  { id: "interfaces", label: "Interfaces", sub: "Every port and tunnel — live traffic & counters" },
  { id: "clients", label: "Clients", sub: "Connected LAN devices — usage, block/allow, pin IP" },
  {
    id: "investigations",
    label: "Investigations",
    sub: "Client and service evidence across routers",
  },
  {
    id: "service-contracts",
    label: "Service Health",
    sub: "Approved endpoint checks, contracts and evidence",
  },
  {
    id: "aaa",
    label: "RADIUS & UM",
    sub: "Protocol access, personal proxy links, accounts and session reports",
  },
  { id: "topology", label: "Topology", sub: "Layer-2 neighbours via MNDP / CDP / LLDP" },
  { id: "round-trip", label: "Round-trip Lab", sub: "Forward and return paths across snapshots" },
  { id: "fabric", label: "L2 Fabric", sub: "Which host sits on which physical bridge port" },
  {
    id: "vulns",
    label: "Vulnerabilities",
    sub: "Published CVEs matched to this version, ranked by real exposure",
  },
  { id: "access", label: "Access Scope", sub: "What this session may call — and what it blocked" },
  { id: "packets", label: "Packets", sub: "Live TZSP capture & decode" },
  { id: "flows", label: "Flows", sub: "NetFlow/IPFIX top talkers, conversations & anomalies" },
  {
    id: "site-activity",
    label: "Site Activity",
    sub: "Observed destinations by client, DNS and Web Proxy",
  },
  { id: "snapshots", label: "Snapshots", sub: "Config history & time-travel diff" },
  { id: "drift", label: "Drift Guard", sub: "Golden config baselines & live drift detection" },
  {
    id: "attacks",
    label: "Attacks",
    sub: "Live attack incidents, evidence and guarded blocking",
  },
  {
    id: "policies",
    label: "Policies",
    sub: "Your own compliance rules, linted against config",
  },
  {
    id: "explain",
    label: "Explain",
    sub: "Config → architecture document, diagram and consequence diffs",
  },
  {
    id: "simulator",
    label: "Simulator",
    sub: "Trace a hypothetical packet — no device touched",
  },
  {
    id: "schedules",
    label: "Schedules",
    sub: "Auditors on a cron — alerting only on what changed",
  },
  {
    id: "txn",
    label: "Transactions",
    sub: "Cross-device two-phase commit — prepare, verify, commit everywhere",
  },
  { id: "plan", label: "Change Plan", sub: "Dry-run intended RouterOS commands" },
  { id: "s3", label: "S3 Backups", sub: "List, download & delete S3 backup objects" },
  { id: "backups", label: "Backups", sub: "Local config vault — create, restore, manage" },
  { id: "modules", label: "Modules", sub: "Enable/disable tool modules — curate the surface" },
  { id: "config", label: "Config", sub: "Effective configuration & safe editor" },
  ...memoryPages,
  {
    id: "feedback",
    label: "Feedback",
    sub: "Deduplicated LLM tool bugs, missing tools & workarounds",
  },
  {
    id: "alerts",
    label: "Alerts",
    sub: "Rules that reach out — Slack, Discord, ntfy, webhook, MCP",
  },
  { id: "releases", label: "Releases", sub: "Update, downgrade & read every version's notes" },
  { id: "capsman", label: "CAPsMAN", sub: "Wi-Fi fabric: coverage, weak signal, load, FT & HA" },
  { id: "sessions", label: "Sessions", sub: "Requests, router commands and outcomes" },
  { id: "feed", label: "Live Feed", sub: "Every tool call, in real time" },
];

export const NAV_GROUPS = NAVIGATION_SECTIONS;

export function viewGroup(view: ViewId) {
  return NAV_GROUPS.find((group) => group.views.includes(view)) ?? NAV_GROUPS[0];
}

/** Accept only known page hashes; never interpret arbitrary text as a route. */
export function parseViewHash(hash: string): ViewId | null {
  if (parseProtocolAccessHash(hash)) return "aaa";
  const id = hash.replace(/^#\/?/, "");
  return VIEWS.find((view) => view.id === id)?.id ?? null;
}

export type AccessProtocol = "socks5" | "mtproxy" | "whatsapp" | "openvpn" | "wireguard";

export function parseProtocolAccessHash(hash: string) {
  const [path, query] = hash.replace(/^#\/?/, "").split("?", 2);
  if (path !== "aaa/protocol-access") return null;
  const params = new URLSearchParams(query);
  const selected = params.get("protocol");
  const protocol: AccessProtocol =
    selected === "whatsapp" ||
    selected === "mtproxy" ||
    selected === "openvpn" ||
    selected === "wireguard"
      ? selected
      : "socks5";
  return { protocol, device: params.get("device") ?? "" };
}

export function protocolAccessHash(device: string, protocol: AccessProtocol) {
  return `#aaa/protocol-access?${new URLSearchParams({ device, protocol })}`;
}

/** Navigation search stays local; it never searches router data or invokes tools. */
export function navigationGroups(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.views
      .map((id) => VIEWS.find((view) => view.id === id)!)
      .filter((view) =>
        words.every((word) =>
          `${view.label} ${view.sub} ${group.label} ${PAGE_SEARCH_TERMS[view.id] ?? ""}`
            .toLowerCase()
            .includes(word),
        ),
      ),
  })).filter((group) => group.items.length > 0);
}
