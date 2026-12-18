/**
 * MikroTik MCP — Observability dashboard (React).
 *
 * A React 19 single-page app served by the dashboard server on localhost. Talks
 * to the same origin: REST for history/analytics (`/api/stats`, `/api/events`,
 * `/api/meta`, `/api/devices`, `/api/config`, `/api/event/:id`) and a live
 * stream — a Bun-native WebSocket (`/api/stream`) with an automatic SSE
 * fallback (`/api/sse`) — for the real-time feed of every tool call the LLM
 * makes. Charts are hand-rolled SVG (no chart library). A `?token=` in the URL
 * is forwarded to every API call and the live stream when the server requires it.
 */
import { IpDatabaseSettings } from "./ip-database-settings";
import { isLetterKey } from "./kit/keys";
import { LoadingState } from "./loading-state";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { TaskSessionsPage, SessionFilter } from "./task-sessions";
import { api, deleteEvents, postJson } from "./api";
import {
  Check,
  Copy,
  Globe2,
  HelpCircle,
  Moon,
  PanelLeft,
  Pencil,
  Power,
  Download,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Sun,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { toast, Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { ToolCallLookup } from "./tool-call-lookup";
import { DEFAULT_FEED_LIMIT, FEED_LIMITS } from "./prefs";
import {
  DashboardSidebar,
  MOBILE_QUERY,
  shortcutLabel,
  ShellHeader,
  useMediaQuery,
  useSidebarCollapsed,
} from "./dashboard-shell";
import { CommandPalette } from "./command-palette";
import { DashboardMain, PanelScrollArea } from "./dashboard-scroll";
import type { PaletteAction } from "./command-palette";
import { rememberRecentPage } from "./recent-pages";
import { useThemeToggle } from "./components/beui/registry/components/motion/theme-toggle";
import { OperationsIsland } from "./operations-island";
import { DashboardRefresh } from "./dashboard-refresh";
import type { ViewId } from "./navigation";
import { parseViewHash, viewGroup, VIEWS } from "./navigation";
import { BackupsView } from "./backups";
import { ChangePlanView } from "./change-plan";
import { OverviewView } from "./overview";
import { FeedInspector } from "./feed-inspector";
import { FeedReport } from "./feed-report";
import type { FeedWindow } from "./feed-analysis";
import { mergeFeed, ranges, summarizeCalls } from "./feed-analysis";
import { useFeedMotion } from "./feed-motion";
import {
  FeedFilterSelects,
  FeedPhoneRows,
  FeedStatusLine,
  LiveHeading,
  PhoneSwitch,
} from "./live-feed";
import {
  formatMs,
  MonitorButton,
  MonitorEmpty,
  MonitorPageProvider,
  MonitorPanel,
  MonitorSearch,
  MonitorSwitch,
  MonitorSelect,
  PageIntro,
  RiskBadge,
  Segmented,
  StatusDot,
} from "./monitoring-ui";
import type { MonitorPageInfo } from "./monitoring-ui";
import { AaaView } from "./aaa";
import { PortalAtlasView } from "./portal-atlas";
import { ClientsView } from "./clients";
import { OpenVpnView } from "./openvpn";
import { MtProxyView } from "./mtproxy";
import { WhatsAppProxyView } from "./whatsapp-proxy";
import { SocksProxyView } from "./socks-proxy";
import { WebProxyView } from "./web-proxy";
import { WireguardUsersView } from "./wireguard-users";
import { InterfacesView } from "./interfaces";
import { PromptsView } from "./prompts";
import { ClientChecksView } from "./client-checks";
import { RouterMigrationView } from "./router-migration";
import { SupportBundlesView } from "./support-bundles";
import { HomeInternetView } from "./home-internet";
import { NewFeatureBadge } from "./new-feature-badge";
import { InvestigationsView } from "./investigations";
import { ServiceContractsView } from "./service-contracts";
import { ServiceRoutingView } from "./service-routing";
import { IpIntelligenceView } from "./ip-intelligence";
import { NetworkLab } from "./network-lab";
import { BandwidthView } from "./bandwidth";
import { FlightRecorderView } from "./flight-recorder";
import { RecoveryLabView } from "./recovery-lab";
import { RoundTripView } from "./round-trip";
import { PageBoundary } from "./page-boundary";
import { ConfigHistoryPanel, FieldGuidePanel } from "./config-panels";
import { ConfigEditor } from "./config-editor";
import { selectConfigScope } from "../../src/config-device-draft";
import { DevicesView } from "./devices-view";
import { DetailDrawer } from "./detail-drawer";
import { withoutVeyr } from "./feed-veyr";
import { clock, FEED_CAP, num, sval } from "./format";
import { JsonView } from "./highlight";
import { useLiveStream, useReveals } from "./hooks";
import { DriftView } from "./drift";
import { RouterScripts } from "./router-scripts";
import { RouterosInventoryView } from "./routeros-inventory";
import { RouterosOperationsView } from "./routeros-operations";
import { AddressListsView } from "./address-lists";
import { LogsView } from "./logs";
import { FilesView } from "./files";
import { TerminalView } from "./terminal";
import { TransactionsView } from "./transactions";
import { FlowsView } from "./flows";
import { SiteActivityView } from "./site-activity";
import { PoliciesView } from "./policies";
import { SimulatorView } from "./simulator";
import { SchedulesView } from "./schedules";
import { ExplainView } from "./explain";
import { AttacksView } from "./attacks";
import { MemoryStartup } from "./memory-engine";
import { MemoryView } from "./memory";
import { FeedbackView } from "./feedback";
import { AlertsView } from "./alerts";
import { ModulesView } from "./modules";
import { ReleasesView } from "./releases";
import { CapsmanView } from "./capsman";
import { PacketCapture } from "./packet-capture";
import { S3Manage } from "./s3";
import { Sheet } from "./sheet";
import { SnapshotsView } from "./snapshots";
import { TopologyView } from "./topology";
import { AdvisoryView, FabricView } from "./posture";
import { AccessView } from "./access-view";
import { useWhatsNew, WhatsNewModal } from "./whats-new";
import {
  ChartTipLayer,
  Checkbox,
  enter,
  RowMenu,
  RowMore,
  SelectionBar,
  TitleTooltips,
} from "./kit";
import type {
  CapabilitiesJson,
  CapabilitiesPayload,
  DevicesPayload,
  Filter,
  LiveMode,
  Meta,
  SSHPoolPayload,
  Stats,
  ToolEvent,
  TopologyPayload,
} from "./types";
import "./tailwind.css";

gsap.registerPlugin(ScrollTrigger);

// ── export helpers ───────────────────────────────────────────────────────────
function download(name: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ── view navigation ─────────────────────────────────────────────────────────
// Navigation metadata is shared with the responsive shell.
/** Valid view ids — used to validate a hash/stored route before trusting it. */
const VIEW_IDS = new Set<ViewId>(VIEWS.map((v) => v.id));
/** localStorage key remembering the last-visited page. */
const VIEW_STORE_KEY = "mt-view";

/** The bare view id in the URL hash (`#devices` / `#/devices` → `devices`). */
function viewFromHash(): ViewId | null {
  try {
    return parseViewHash(location.hash);
  } catch {
    return null;
  }
}

/**
 * The page to show on load: the URL hash wins (so a refresh, bookmark, or shared
 * link lands exactly where the user was), then the last-visited page persisted
 * in localStorage, then Overview.
 */
function initialView(): ViewId {
  const fromHash = viewFromHash();
  if (fromHash) return fromHash;
  try {
    const stored = localStorage.getItem(VIEW_STORE_KEY) as ViewId | null;
    if (stored && VIEW_IDS.has(stored)) return stored;
  } catch {
    /* storage unavailable — fall through to the default */
  }
  return "overview";
}

// Shared visual accents are theme tokens, independent of status colours.

/**
 * Per-page help content. Every page exposes a collapsible "About this page"
 * guide (toggled from the header) explaining what it does plus a few concrete
 * tips — so a newcomer is never lost. Kept terse and action-oriented.
 */
const HELP: Record<ViewId, { what: string; tips: string[] }> = {
  "site-activity": {
    what: "Shows destinations observed through Traffic Flow, client DNS responses and Web Proxy, stored locally for 30 days.",
    tips: [
      "A DNS name appears only when the same client resolved that destination recently.",
      "IP-only rows do not prove which site was opened; shared hosting and encrypted DNS limit visibility.",
      "Router traffic export and DNS mirroring must be configured before new visits appear.",
    ],
  },
  "ip-intelligence": {
    what: "Compare complete public IP metadata from local City and ASN databases, without router I/O.",
    tips: [
      "Submitted addresses are looked up on the MCP host using the local City and ASN files.",
      "Search every returned field, compare the sources or export the full JSON report.",
      "Results are cached for five minutes; partial failures for thirty seconds. Provider claims are not identity or routing evidence.",
    ],
  },
  "recovery-lab": {
    what: "Prepare a portable snapshot subset and rehearse it on a separately configured isolated CHR runner.",
    tips: [
      "Preparation stays local; explicit confirmation is required before transmitting a subset to the runner.",
      "Unsupported scopes, secrets, scripts, Wi-Fi/ASIC behavior and binary backups are not rehearsed.",
      "Unknown submission outcomes require polling the same run, not resubmission. Cleanup must be confirmed.",
    ],
  },
  "network-lab": {
    what: "Network evidence and what-if analysis.",
    tips: [
      "Use saved evidence or load a JSON input. Examples are synthetic.",
      "Report exports stay local. Review identifying labels before sharing.",
    ],
  },
  bandwidth: {
    what: "Save bounded router-to-router bandwidth tests and compare source TX/RX history.",
    tips: [
      "New tests default to disabled. Running or scheduling traffic requires explicit acknowledgement.",
      "Expected source interface and IPv4 describe a route, not a binding. Policy routing and firewalls may affect the path.",
      "History polling reads local storage; live addresses and readiness load only on request. Runtime credentials are used; server and firewall settings stay unchanged.",
    ],
  },
  "flight-recorder": {
    what: "Keep bounded local evidence before an incident, then freeze a pre/post-event window.",
    tips: [
      "Enable collection explicitly; it is disabled by default and never changes router configuration.",
      "Management failures, interface transitions and CPU pressure can freeze evidence automatically.",
      "Log metadata is SSH-polled; short events and logs may be missed. Correlation is not causation.",
    ],
  },
  "service-routing": {
    what: "Inspect actual IPv4/IPv6 routes and ordered policy rules; manage MCP service policies separately.",
    tips: [
      "Draft, check exits, preview and confirm. A draft never changes a router.",
      "Router configuration includes existing dynamic, disabled and inactive entries. Inspect a row for its full match conditions.",
      "VRF HTTPS probes are router-originated; ordinary routing tables remain unknown.",
      "Automatic failover requires fresh evidence and a time-limited authorization.",
    ],
  },
  "client-checks": {
    what: "Measure HTTP transfer performance from an affected device to this MCP host.",
    tips: [
      "Create a short-lived QR invitation using this server's reachable LAN/VPN or HTTPS address.",
      "A local server measures LAN access, not internet speed. Start is explicit and limited to 20 MiB per run.",
      "Run on Wi-Fi and VPN yourself, then select two saved measurements. Partial measurements are not zero.",
      "Tokens grant probe access only; revoke a link from the session history.",
    ],
  },
  "router-migration": {
    what: "Prepare an additive, inactive replacement configuration with explicit physical port mapping.",
    tips: [
      "Choose the replacement as workspace router, then inspect both devices.",
      "Protect a dedicated management port; collisions and unsupported fields block staging.",
      "Rehearsal writes under Safe Mode and rolls back. Stage commits disabled networking objects; neither activates your replacement LAN.",
      "Review manual sections, move production links, then activate and validate with a local console available. Never activate duplicate DHCP/IPs alongside the old router.",
    ],
  },
  "support-bundles": {
    what: "Build a minimised support report from saved evidence without uploading data.",
    tips: [
      "Select up to seven days and optional investigations.",
      "Raw payloads, config values and logs are excluded before saving. Network identifiers use consistent aliases.",
      "Review the exact export before downloading script-free HTML or JSON.",
      "Removing a report does not erase the original evidence or copies you already exported.",
    ],
  },
  prompts: {
    what: "Browse the server's workflow templates and prepare a complete request for your AI assistant.",
    tips: [
      "Required inputs must be filled before copying.",
      "Preview and copy your request, then paste it into a client connected to MikroTik MCP.",
      "Nothing is sent to an AI or executed on a router by opening this page.",
      "Drafts stay in this page and are cleared when you switch workflows or leave.",
    ],
  },
  interfaces: {
    what: "All interfaces on a selected router, with live receive/transmit charts, packet rates and cumulative counters.",
    tips: [
      "Choose a router, then select any interface card to inspect it.",
      "RX enters an interface and TX leaves it; this is not always the client's download/upload direction.",
      "Rates need two samples. Missing readings and counter resets are not zero traffic.",
      "Monitoring is read-only, shared across viewers and paused when this page is hidden.",
    ],
  },
  "home-internet": {
    what: "Simple connection checks, local household names and approved temporary IPv4 policies with router-side expiry.",
    tips: [
      "Discover devices establishes a baseline; later scans flag new MACs.",
      "Ping results do not measure download speed or client application delivery.",
      "Changes require a reserved DHCP IP, safe prerequisites, an explicit preview and confirmation.",
    ],
  },
  overview: {
    what: "A live pulse of all MCP tool activity: total calls, error rate, p50/p95 latency, the busiest tools, and a risk breakdown — over a time window you choose.",
    tips: [
      "Change the time window (top-right) to zoom from the last 5 minutes out to 24 hours.",
      "The risk donut splits calls by annotation: read · write · destructive · dangerous.",
      "A rising error line usually points at one device or one tool — jump to Live Feed to see which.",
    ],
  },
  devices: {
    what: "Every router MCP manages: whether it answered its last check, how MCP reaches it, and the CPU, memory and disk it reported.",
    tips: [
      "Add device or Manage routers to edit connections, copy routers, set the default, turn tool access on or off, test, or reorder. Changes stay a draft until you save.",
      "Preview the diff before you save. Keep the change before the revert timer runs out, or revert it.",
      "The path diagram shows how MCP reaches each router: direct, through a jump host, or over MAC-Telnet.",
      "Health checks run on a timer; MAC-Telnet routers are checked less often.",
      "The SSH pool lists the sessions MCP keeps open. An open session means MCP can reach the router, not that the router is healthy.",
    ],
  },
  clients: {
    what: "The LAN devices connected to a router — merged from its DHCP leases and ARP table — with live Download/Upload charts, and one-click controls to block/allow a device, pin (reserve) its IP, change that IP, or relabel it.",
    tips: [
      "Pick the router (top-right) to inspect its connected devices; filter by IP, MAC or name.",
      "Click a device to open its live ↓/↑ traffic chart — needs a simple queue targeting its IP.",
      "Block/allow is enforced by MAC, so it survives the device changing IP; “Pin IP” makes its lease static.",
    ],
  },
  investigations: {
    what: "Saved client/service investigations with explicitly scoped router evidence and unperformed next experiments.",
    tips: [
      "Opening history never queries routers.",
      "A successful router ping does not prove the client application works.",
      "Unknown evidence is never treated as a healthy zero.",
    ],
  },
  "service-contracts": {
    what: "Immutable service contracts with explicit MCP-host DNS/TCP/TLS/HTTPS checks and optional fresh-export packet simulation.",
    tips: [
      "Only administrator-approved endpoints can be probed.",
      "PASS proves checks from this host, not a branch client's experience.",
      "Unknown evidence cannot pass a service gate.",
    ],
  },
  "round-trip": {
    what: "Offline static IPv4 transit modelling across explicit forward and reverse router paths.",
    tips: [
      "Use exact, recent snapshot IDs for all routers.",
      "NAT and unsupported paths stop with UNKNOWN.",
      "MODELLED does not prove live delivery or endpoint health.",
    ],
  },
  aaa: {
    what: "Manage the router's RADIUS client and User Manager: users, profiles, limitations, NAS clients, assignments and settings, plus aggregate and per-user accounting statistics.",
    tips: [
      "Pick the router (top-right), then open Reports & insights or the management tabs.",
      "Reports are read-only. Management tabs support the relevant add, edit, enable/disable and remove actions; secrets are write-only and shown redacted.",
      "Reports & insights shows traffic totals, daily and cumulative charts, connection statistics and a calendar for all users or one user. Individual session lists are not displayed or exported.",
      "If a device lacks the user-manager package, the User Manager tabs explain how to install it; RADIUS-client tabs still work.",
    ],
  },
  "whatsapp-proxy": {
    what: "Check the WhatsApp chat and media relays and share mobile connection settings.",
    tips: [
      "Each channel has its own public TCP port and upstream health check. Test a chat and a media download in WhatsApp on a separate network.",
      "Enable the account in RADIUS protocol access. Sign in on the phone to open a temporary lease for its public IP, then connect WhatsApp. Usage is measured by channel.",
    ],
  },
  "portal-atlas": {
    what: "Manage the selected router's account portal and compare traffic across its five protocols.",
    tips: [
      "Choose a reporting window to compare recorded upload and download.",
      "Open a protocol to manage its account policies, connection limits and issued resources.",
      "Copy the setup prompt when provisioning another installation.",
    ],
  },
  mtproxy: {
    what: "Track Telegram MTProxy traffic and connection activity for this router and individual users.",
    tips: [
      "Select a time window or user to inspect recorded usage. Relay status shows when User Manager was last checked.",
      "Open RADIUS protocol access to issue, rotate or revoke personal Telegram links.",
    ],
  },
  socks5: {
    what: "Track SOCKS5 usage and manage the listener, container and destination routing on the selected router.",
    tips: [
      "Select a time window or user to inspect recorded traffic and connections. Open RADIUS protocol access to change who may connect.",
      "Choose SOCKS5 in Telegram and enter the listener address, port and User Manager credentials. Plain SOCKS5 sends those credentials in clear text.",
    ],
  },
  "http-proxy": {
    what: "RouterOS HTTP proxy settings, destination access rules and recorded traffic.",
    tips: [
      "Choose a router and a time window. Rates and usage come from proxy counters sampled by the dashboard.",
    ],
  },
  "wireguard-users": {
    what: "The WireGuard remote-access users of the selected router: add one, hand over its profile, see who has access and until when.",
    tips: [
      "A new user gets the lowest free address in the interface's subnet. The profile is shown once, as a QR code and a file, and is not kept.",
      "An end date alone does not stop a connection. Disable expired users here, or run expire_wireguard_users on a schedule.",
      "Revoke removes the peer at once. Only users added here or with onboard_wireguard_user are listed.",
    ],
  },
  openvpn: {
    what: "Incoming OpenVPN connections on the selected router, read from active PPP sessions.",
    tips: [
      "Reads refresh every five seconds while visible; stale data is marked and times freeze.",
      "Disconnect affects one session, not every connection with the same username. The account remains enabled and the client may reconnect.",
      "Confirm the user, router and addresses before disconnecting. Ending your management tunnel may interrupt your own access.",
    ],
  },
  topology: {
    what: "A Layer-2 map of neighbours each router discovers via MNDP / CDP / LLDP — the physical adjacency of your network, drawn live.",
    tips: [
      "Solid nodes are configured devices; faint nodes are discovered-but-unmanaged neighbours.",
      "Use “Add to Devices →” on an unmanaged neighbour to pre-fill a new router in Devices. Review and save the draft to apply.",
      "Drag to pan; the layout settles automatically as new neighbours arrive.",
    ],
  },
  fabric: {
    what: "Port-level Layer-2 occupancy: which hosts sit behind each bridge port, named from DHCP leases, ARP, the neighbour cache and the hardware vendor prefix.",
    tips: [
      "Unlike Topology (MNDP/LLDP only), this sees every host that has passed a frame — printers, IoT, laptops.",
      "Ports are classified by occupancy: one host is access, many is an uplink or a downstream switch.",
      "Search by MAC, IP or hostname to answer “which port is this plugged into?”.",
    ],
  },
  vulns: {
    what: "Published RouterOS advisories matched against the version this device runs, then ranked by whether the affected service is actually enabled and reachable.",
    tips: [
      "“Reachable” means the vulnerable service is on with no source-address restriction — patch those first.",
      "Mitigated findings are hidden by default: the version matches, but the affected service is off.",
      "A clean result only means nothing in the bundled dataset matched — check the vendor feed for newer advisories.",
    ],
  },
  access: {
    what: "The caller boundary enforced on this session — the risk ceiling, device allow/deny lists and tool globs — plus every call that was blocked by it.",
    tips: [
      "Enable it with `access.enabled` in the server config; `readOnly` is the blunter, all-or-nothing alternative.",
      "A session can restrict itself further with the narrow_access_scope tool — that operation is one-way.",
      "Denials record the exact rule that blocked the call, so a scope that is too tight is obvious rather than mysterious.",
    ],
  },
  packets: {
    what: "Live packet capture streamed from a router over TZSP — decode headers in real time without leaving the dashboard.",
    tips: [
      "Pick a device and start the capture; packets decode as they arrive.",
      "Stop the capture when done — it frees the router-side sniffer.",
      "Great for debugging a protocol issue alongside the Live Feed of tool calls.",
    ],
  },
  snapshots: {
    what: "Point-in-time captures of a device’s full configuration (/export), stored locally so you can diff any two and see exactly what changed.",
    tips: [
      "Capture a snapshot before a risky change, then diff after to audit the delta.",
      "The diff is line-level: green added, red removed.",
      "Snapshots are device config exports — for the dashboard’s OWN config history see the Config page.",
    ],
  },
  terminal: {
    what: "RouterOS consoles in dockable panes. Every command is saved to the history and to the audit feed.",
    tips: [
      "Drag a pane tab to split, stack or float it. Open several panes for one router.",
      "Tab completes from the router. The router also checks the syntax before you press Enter.",
      "Broadcast runs one command in every open pane. Destructive commands ask first.",
      "Auto-retry never repeats a change that may already have run.",
    ],
  },
  scripts: {
    what: "Manage the selected router’s scripts, running jobs and global environment.",
    tips: [
      "Save changes before running a script.",
      "Jobs lists active executions. Stop a job to end that execution.",
    ],
  },
  "routeros-inventory": {
    what: "Browse RouterOS tables and settings by menu.",
    tips: [
      "Choose a router and read a snapshot. Filtering searches the current page.",
      "Open a row to inspect fields and copy its internal ID.",
    ],
  },
  "routeros-operations": {
    what: "Find and run a scoped RouterOS operation.",
    tips: [
      "Search by tool name or module and select the target router.",
      "Check the returned call ID in the activity feed when recording is enabled.",
    ],
  },
  "address-lists": {
    what: "Manage firewall address lists on each router.",
    tips: [
      "Match an IP against addresses, prefixes and ranges.",
      "Select list names to copy their static entries to another router.",
    ],
  },
  logs: {
    what: "Search recent RouterOS messages across the routers you select.",
    tips: [
      "WebSocket streams new messages after the latest 200 per router. The page keeps 1,000 per source.",
      "Times use your browser’s zone and the router’s current UTC offset. Check the original time in message details.",
      "Pause to inspect a busy list. Changing pages clears the buffer and stars.",
    ],
  },
  files: {
    what: "The files of your routers, side by side. Files travel over SFTP; every operation reaches the audit feed.",
    tips: [
      "Drop files from your computer on a pane to upload them. Double-click a file to download it.",
      "Drag files from one router's pane to another to copy them. The server relays the copy.",
      "Search runs on every open router at once: file names, or the text inside small text files.",
      "A stopped or failed upload removes the partial file from the router.",
    ],
  },
  drift: {
    what: "Detect when router configs drift from their golden baseline — with change attribution and one-click reconciliation.",
    tips: [
      "Set a baseline via MCP tools (config_set_baseline) or the Baseline Manager below.",
      "Click a device card to run a live drift check against its golden config.",
      "Promote accepted changes as the new baseline, or reconcile to roll back.",
    ],
  },
  flows: {
    what: "Continuous traffic analytics from NetFlow/IPFIX the router exports here — who is using the bandwidth, talking to what, on which application. Flow metadata only; no packet payload is carried or stored.",
    tips: [
      "Empty page? Read the collector strip first — 'templates pending' means v9/IPFIX data arrived before the layout that decodes it, and resolves on the next refresh.",
      "Set it up with the setup-traffic-flow prompt: start the collector, then point the router at this host.",
      "Flows are cheap and aggregate; use Packets (TZSP) when you need to see inside a specific conversation.",
    ],
  },
  attacks: {
    what: "Watches every device's log for brute force, credential spraying, a login that SUCCEEDED after failures, port scans and unexplained config changes, and correlates them into incidents with evidence.",
    tips: [
      "Detect-only is the default — the banner says whether anything would actually be blocked.",
      "Evidence is one click away on every incident: an incident that cannot show its work should not be acted on.",
      '"Detectors that could not run" matters most — a quiet result from a detector with no input is not a safe network.',
    ],
  },
  policies: {
    what: "Policy-as-code: your organisation's own compliance rules, written as YAML and evaluated against a config snapshot. Read-only — it never changes a device.",
    tips: [
      "A rule matching nothing is NOT-APPLICABLE, never a pass — that is what keeps the score honest.",
      '"Must not be yes" is none_of + equals; not_equals also requires the field to be present.',
      "Export as SARIF to lint a router's config in a pull request like source code.",
    ],
  },
  explain: {
    what: "Turns a router's configuration into the architecture document that should have been in the wiki: what the box is for, topology, addressing, firewall, and what is exposed to the internet.",
    tips: [
      "Exposure is shown first because it is the part people actually read.",
      '"What this document does not cover" lists the menus it did not analyse — that is where the surprises live.',
      "Compare mode explains the CONSEQUENCE of a change; Snapshots shows which lines moved.",
    ],
  },
  simulator: {
    what: 'Trace a hypothetical packet through NAT, routing and firewall against the config — offline, read-only. Answers "would this get through, and which rule decides?" before anything is changed.',
    tips: [
      "UNKNOWN is not a pass: the model met something it does not implement and declined to guess.",
      "Connection state is declared, not inferred — say `established` if that is what you mean.",
      "Reachability needs no packet: it shows which rules can never match.",
    ],
  },
  schedules: {
    what: "Runs the auditors on a cron with nobody in the loop, keeps every result, and reports only what CHANGED since the previous run — new, worsened, resolved.",
    tips: [
      "Unchanged findings are silent by design; an audit that reports 40 findings nightly gets muted.",
      "The first run is only a baseline — the useful output arrives on the second.",
      "Empty heat-calendar cells mean no run that day, which is not the same as a clean one.",
    ],
  },
  txn: {
    what: "Coordinate one change across several routers: each participant stages it in Safe Mode, the assertions run while nothing is committed, then every device commits — or none does.",
    tips: [
      "Green/amber/red cells show where a distributed operation actually is.",
      "PARTIAL is the case to act on: some devices committed, and the report names the snapshot to restore each from.",
      "Start one with begin_transaction; abort a live one from its detail panel.",
    ],
  },
  plan: {
    what: "Dry-run the exact RouterOS commands a change would run before it touches a device — a change plan you can review and trust.",
    tips: [
      "Paste or build intended commands to see them validated and ordered.",
      "Nothing is sent to the device from here — it’s a preview.",
      "Pair with Safe Mode (auto-revert) when you do apply for real.",
    ],
  },
  s3: {
    what: "Browse, download, and delete backup objects in your configured S3-compatible bucket — your off-box archive of device backups and exports.",
    tips: [
      "Filter by key prefix to find a device’s backups quickly.",
      "Download fetches the object through a presigned URL; delete is permanent.",
      "For host-side .rsc backups instead, use the Backups page.",
    ],
  },
  backups: {
    what: "A local config vault on the MCP server: capture a device’s /export as a timestamped .rsc file, then download, upload, rename, restore (via Safe Mode), or delete it.",
    tips: [
      "Restore offers a dry-run (applies then rolls back) before you commit for real.",
      "Edit the vault path inline in the header — it’s saved to your config.",
      "Filenames are stamped in the device’s local 24-hour clock.",
    ],
  },
  modules: {
    what: "Every tool module in the catalog with a live on/off switch. Toggling one writes your config file's `tools` block (disabledModules / enabledModules) and applies it immediately, so you can curate exactly which scopes the MCP server exposes.",
    tips: [
      "MCP clients search-rank tools and degrade past ~100; trim the surface below ~150–200 tools so every remaining tool is reliably findable.",
      "Disable adds the module to tools.disabledModules; enable removes it (or adds it to an active allow-list) — your config file is updated live on each toggle.",
      "Changes need an MCP client reconnect (or a server restart) to actually shrink/grow the visible tool list.",
    ],
  },
  config: {
    what: "View the effective configuration, edit it safely with schema-aware validation and auto-rollback, browse a full field guide, and travel through config version history.",
    tips: [
      "Every successful apply is auto-saved to the version timeline — restore any point in time.",
      "Save a named checkpoint before a big change for an easy, labelled rollback.",
      "The Field Guide documents every config option, its type, and default — straight from the schema.",
    ],
  },
  memory: {
    what: "Local network knowledge with sources, confidence, expiry and revision history. Full-text recall supplies relevant context, not authority to change a router.",
    tips: [
      "Create an entity, then add facts, constraints, lessons, preferences or procedures. Link entities to include related knowledge in recall.",
      "Use Recall to compare rankings, see why memories were selected and preview the exact model context. Expired and archived memories are excluded.",
      "Review unverified or stale records before relying on them. Editing content or source resets verification; archiving preserves history.",
      "Changing the database path switches knowledge bases; it does not move existing data. Never store credentials here.",
    ],
  },
  feedback: {
    what: "Deduplicated LLM tool feedback & telemetry loop: whenever an AI session hits a missing tool, a missing parameter, a broken command builder, or a confusing schema, it files structured feedback here via `submit_feedback`.",
    tips: [
      "Repeat reports for the same operation and error skeleton automatically increment `×N` occurrences instead of creating duplicate issues.",
      "Write a Known Workaround or Operator Resolution Note in the drawer — future LLM sessions that hit the same issue receive your guidance immediately.",
      "Use 'Copy Fix Prompt for AI' in the drawer to hand a structured bug report straight to a coding agent.",
    ],
  },
  alerts: {
    what: "Rules that watch this server and reach out when something changes — an error spike, a device going dark, a destructive call on a named router — delivered to Slack, Discord, ntfy, a webhook, or the MCP client itself.",
    tips: [
      "Firing alerts are pinned to the top with a Mute action — that is the only thing that matters when you open this page under pressure.",
      "`for` stops a two-second blip paging anyone; `cooldown` bounds re-fires. A link bouncing ten times inside the cooldown produces exactly one alert and one resolve.",
      "Test a channel before relying on it — a silently broken webhook is worse than none.",
      "Webhook URLs are never shown in full: the path is the credential, so only scheme and host are displayed.",
    ],
  },
  releases: {
    what: "Every published version of the server on a timeline, with its release notes. Upgrade to the latest, or install any specific version to upgrade or downgrade.",
    tips: [
      "The green dot marks the version you're running now; the brand dot marks the latest.",
      "Install runs `bun i -g @usex/mikrotik-mcp@<version>` on the server, then it self-restarts onto that version (the connection drops briefly).",
      "Click a version to expand its release notes; the latest is expanded by default.",
    ],
  },
  capsman: {
    what: "The CAPsMAN Wi-Fi fabric for this controller: managed APs grouped by floor with per-radio health (client load, CPU, co-channel conflicts), weak-signal clients with the recommended neighbor AP to steer toward, and a roaming (802.11r FT) + HA redundancy audit.",
    tips: [
      "Radio cards are colored by health; a red 'co-ch' badge means an adjacent radio shares its channel — the proposed channel is shown as →N.",
      "Floors come from the AP identity/comment tag (e.g. AP-F3-E); unfloored APs are grouped by inferred signal adjacency.",
      "Steering, the channel plan, auto-balance, FT and HA each ask you to confirm, then change the router right away.",
    ],
  },
  sessions: {
    what: "One session follows a user request across routers and reconnects.",
    tips: [
      "Use task_session in your MCP client to start or resume work.",
      "Inactive tasks close after five minutes. Copy the resume instruction to continue in your client.",
      "Reports reflect retained events. Command text follows capture and redaction settings.",
    ],
  },
  feed: {
    what: "Every tool call as it happens — tool, device, risk, duration, and success/error — with full request/response detail on click.",
    tips: [
      "Filter by status to isolate failures, or by tool/device to follow one thread.",
      "Click any row to open the full (secret-redacted) request and response.",
      "Pause the stream when you want to inspect without rows shifting under you.",
    ],
  },
};

/** Collapsible "About this page" guide shown under each page header. */
const RISK_LEVELS = ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"];

/** HH:MM, as the Live Feed board shows times. */
function hhmm(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function HelpPanel({ view }: { view: ViewId }): ReactNode {
  const h = HELP[view];
  return (
    <div
      className="bg-card reveal flex gap-3 rounded-lg border p-4"
      role="region"
      aria-label="Page help"
    >
      <HelpCircle className="text-brand mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-sm">{h.what}</p>
        <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
          {h.tips.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

interface ReloadResponse {
  ok?: boolean;
  mode?: string;
  count?: number;
  note?: string;
  error?: string;
}

/**
 * Reload or restart the MCP server and report the outcome as a toast.
 *   • soft (`POST /api/reload {}`): re-read the config from disk and apply it
 *     live, with no downtime.
 *   • hard (`{hard:true}`): the process relaunches and rebinds in ~1.5s,
 *     dropping the connection. Callers confirm this first.
 */
async function reloadServer(hard: boolean): Promise<void> {
  const id = toast.loading(hard ? "Restarting server…" : "Reloading config…");
  try {
    const r = await postJson<ReloadResponse>("/api/reload", { hard });
    if (r?.ok) {
      if (hard) {
        toast.success("Restarting — reconnect shortly", { id, description: r.note });
      } else {
        toast.success(`Config reloaded · ${r.count ?? "?"} device${r.count === 1 ? "" : "s"}`, {
          id,
        });
      }
    } else {
      toast.error(r?.error ?? (hard ? "Restart failed" : "Reload failed"), { id });
    }
  } catch {
    toast.error(`${hard ? "Restart" : "Reload"} failed (server unreachable)`, { id });
  }
}

/**
 * Sidebar server controls: Reload (the config), and Restart behind a confirm
 * dialog. `compact` is the rail's single icon button for Reload.
 */
function ReloadServerButton({ compact = false }: { compact?: boolean }): ReactNode {
  const [busy, setBusy] = useState(false);

  async function run(hard: boolean): Promise<void> {
    setBusy(true);
    try {
      await reloadServer(hard);
    } finally {
      setBusy(false);
    }
  }

  if (compact)
    return (
      <button
        type="button"
        className="ri"
        aria-label="Reload config"
        title="Re-read the config from disk and apply it live (no downtime)"
        disabled={busy}
        onClick={() => void run(false)}
      >
        <RefreshCw aria-hidden="true" />
      </button>
    );

  return (
    <div className="srv" role="group" aria-label="Server">
      <MonitorButton
        size="sm"
        disabled={busy}
        onClick={() => void run(false)}
        title="Re-read the config from disk and apply it live (no downtime)"
        aria-label="Reload config"
        icon={<RefreshCw aria-hidden="true" />}
      >
        Reload
      </MonitorButton>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <MonitorButton
            size="sm"
            disabled={busy}
            title="Fully restart the server process (relaunches itself, drops the connection briefly)"
            icon={<Power aria-hidden="true" />}
          >
            Restart
          </MonitorButton>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restart the MCP server?</AlertDialogTitle>
            <AlertDialogDescription>
              The server relaunches itself and rebinds the same port(s) in ~1.5s — no external
              supervisor needed. The current connection drops briefly; reconnect after. To pick up a
              newly added device without downtime, use <b>Reload config</b> instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => void run(true)}
            >
              Restart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Inline stroke icons for the sidebar — no icon-font dependency. */
function NavIcon({ name }: { name: ViewId }): ReactNode {
  if (name === "site-activity") return <Globe2 aria-hidden="true" />;
  const paths: Record<ViewId, ReactNode> = {
    "site-activity": null,
    "ip-intelligence": (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c-4 4-4 10 0 14M10 3c4 4 4 10 0 14M16 16l5 5" />
      </>
    ),
    "client-checks": (
      <>
        <rect x="6" y="2" width="12" height="20" rx="3" />
        <path d="M9 7h6M9 11h2l2 3 2-5M11 19h2" />
      </>
    ),
    "router-migration": (
      <>
        <rect x="2" y="3" width="8" height="7" rx="1" />
        <rect x="14" y="14" width="8" height="7" rx="1" />
        <path d="M7 14v4h4M14 6h4v4m-2-2 2 2 2-2" />
      </>
    ),
    "support-bundles": (
      <>
        <path d="M5 3h10l4 4v14H5ZM15 3v5h4M9 13l2 2 4-4M9 18h6" />
      </>
    ),
    prompts: (
      <>
        <path d="M4 4h16v13H8l-4 4V4Z" />
        <path d="M8 8h8M8 12h5" />
      </>
    ),
    interfaces: (
      <>
        <rect x="3" y="5" width="18" height="12" rx="2" />
        <path d="M7 9v4M12 9v4M17 9v4M7 17v3M17 17v3" />
      </>
    ),
    "home-internet": (
      <>
        <path d="m3 11 9-8 9 8v10H3Z" />
        <path d="M9 21v-8h6v8" />
      </>
    ),
    overview: (
      <>
        <rect x="3" y="3" width="8" height="8" rx="1.6" />
        <rect x="13" y="3" width="8" height="5" rx="1.6" />
        <rect x="13" y="10" width="8" height="11" rx="1.6" />
        <rect x="3" y="13" width="8" height="8" rx="1.6" />
      </>
    ),
    devices: (
      <>
        <rect x="3" y="4" width="18" height="7" rx="2" />
        <rect x="3" y="13" width="18" height="7" rx="2" />
        <path d="M7 7.5h.01M7 16.5h.01" />
      </>
    ),
    clients: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
        <path d="M16 7.5a2.5 2.5 0 0 1 0 5M17.5 19a4.5 4.5 0 0 0-2-3.6" />
      </>
    ),
    investigations: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6M7 10h6M10 7v6" />
      </>
    ),
    "service-routing": (
      <>
        <path d="M3 6h7l4 6h7M3 18h7l4-6M18 9l3 3-3 3" />
      </>
    ),
    "network-lab": <path d="M9 3h6M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 14h8M11 17h1" />,
    bandwidth: <path d="M3 17h18M5 13l4-5 4 3 6-7M15 4h4v4" />,
    "flight-recorder": (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M6 12h3l2-4 3 8 2-4h2" />
      </>
    ),
    "recovery-lab": (
      <>
        <path d="M8 3h8M10 3v6l-6 10a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10" />
      </>
    ),
    "service-contracts": (
      <>
        <path d="m12 3 8 3v5c0 5-5 8-8 10-3-2-8-5-8-10V6Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    "round-trip": (
      <>
        <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
      </>
    ),
    aaa: (
      <>
        <path d="M12 3 4 6v5c0 4.4 3.2 7.6 8 9 4.8-1.4 8-4.6 8-9V6l-8-3Z" />
        <path d="M9.5 11.5 11 13l3.5-3.5" />
      </>
    ),
    "whatsapp-proxy": (
      <>
        <path d="M21 11.6a8.6 8.6 0 0 1-12.8 7.5L3 20.5l1.5-5A8.6 8.6 0 1 1 21 11.6Z" />
        <path d="M8 9h8m-8 4h5" />
      </>
    ),
    "portal-atlas": (
      <path
        fill="currentColor"
        stroke="none"
        transform="scale(.5)"
        d="M6 4H42V33H36V10H12V33H6Z M21 16H27V44H21Z M4 44L18 30V36L10 44Z M30 30L44 44H38L30 36Z"
      />
    ),
    mtproxy: <path d="m21 3-4 18-6-5-3 3v-6l9-7-12 6-4-2Z" />,
    socks5: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="m7 9 3 3-3 3m6 0h4" />
      </>
    ),
    "http-proxy": (
      <>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="M6 12h12m-4-3 3 3-3 3" />
      </>
    ),
    "wireguard-users": (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
        <path d="M17 8h4M19 6v4" />
      </>
    ),
    openvpn: (
      <>
        <path d="M12 3 4 6v5c0 4.4 3.2 7.6 8 9 4.8-1.4 8-4.6 8-9V6l-8-3Z" />
        <rect x="9" y="10" width="6" height="5" rx="1" />
        <path d="M10 10V8a2 2 0 0 1 4 0v2" />
      </>
    ),
    topology: (
      <>
        <circle cx="12" cy="5" r="2.4" />
        <circle cx="5" cy="19" r="2.4" />
        <circle cx="19" cy="19" r="2.4" />
        <path d="M12 7.4 6.4 16.6M12 7.4 17.6 16.6" />
      </>
    ),
    fabric: (
      <>
        <rect x="3" y="4" width="18" height="5" rx="1.4" />
        <path d="M7 9v4M12 9v4M17 9v4" />
        <rect x="4" y="13" width="6" height="4" rx="1" />
        <rect x="14" y="13" width="6" height="4" rx="1" />
      </>
    ),
    vulns: (
      <>
        <path d="M12 3 4 6v6c0 4.4 3.4 7.6 8 9 4.6-1.4 8-4.6 8-9V6z" />
        <path d="M12 9v4" />
        <circle cx="12" cy="16" r="0.6" />
      </>
    ),
    access: (
      <>
        <rect x="4" y="10" width="16" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </>
    ),
    packets: <path d="M3 12h4l2-7 4 14 2-7h6" />,
    flows: (
      <>
        <path d="M3 6h7a4 4 0 0 1 4 4v4a4 4 0 0 0 4 4h3" />
        <path d="M3 18h5" />
        <path d="m18 5 3 3-3 3" />
      </>
    ),
    snapshots: (
      <>
        <path d="M12 3 3 7.5 12 12 21 7.5 12 3Z" />
        <path d="M3 12 12 16.5 21 12" />
        <path d="M3 16.5 12 21 21 16.5" />
      </>
    ),
    scripts: <path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-15-2 20" />,
    "routeros-inventory": <path d="M3 4h18v16H3zM3 9h18M3 14h18M9 9v11" />,
    "routeros-operations": (
      <path d="M3 6h7m4 0h7M3 12h12m4 0h2M3 18h3m4 0h11M10 4h4v4h-4zM15 10h4v4h-4zM6 16h4v4H6z" />
    ),
    "address-lists": <path d="M4 6h16M4 12h16M4 18h16M8 4v16" />,
    logs: (
      <path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 8h1m3 0h6M7 12h1m3 0h6M7 16h1m3 0h4" />
    ),
    files: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
        <path d="M12 16v-5" />
        <path d="m9.5 13 2.5-2.5 2.5 2.5" />
      </>
    ),
    terminal: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="m7 9 3 3-3 3" />
        <path d="M13 15h4" />
      </>
    ),
    drift: (
      <>
        <path d="M12 22c5.5 0 10-4.5 10-10S17.5 2 12 2 2 6.5 2 12s4.5 10 10 10Z" />
        <path d="M9 12l2 2 4-4" />
        <path d="M12 6v2M12 16v2M6 12h2M16 12h2" />
      </>
    ),
    simulator: (
      <>
        <path d="M4 6h6" />
        <path d="M4 12h10" />
        <path d="M4 18h4" />
        <path d="m14 15 3 3 5-6" />
      </>
    ),
    attacks: (
      <>
        <path d="M12 3 4 6v6c0 4.4 3.4 7.9 8 9 4.6-1.1 8-4.6 8-9V6Z" />
        <path d="m9.5 12 2 2 3.5-4" />
      </>
    ),
    explain: (
      <>
        <path d="M4 5h11a2 2 0 0 1 2 2v13" />
        <path d="M4 5v13a2 2 0 0 0 2 2h11" />
        <path d="M8 9h6" />
        <path d="M8 13h4" />
      </>
    ),
    schedules: (
      <>
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2" />
        <path d="M5 3 2.5 5.5" />
        <path d="m19 3 2.5 2.5" />
      </>
    ),
    policies: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
        <path d="M14 3v5h5" />
        <path d="m9 14 2 2 4-4" />
      </>
    ),
    txn: (
      <>
        <rect x="3" y="4" width="7" height="6" rx="1.5" />
        <rect x="14" y="14" width="7" height="6" rx="1.5" />
        <path d="M10 7h4a3 3 0 0 1 3 3v4" />
        <path d="M14 17h-4a3 3 0 0 1-3-3v-4" />
      </>
    ),
    plan: (
      <>
        <circle cx="6" cy="6" r="2.3" />
        <circle cx="6" cy="18" r="2.3" />
        <circle cx="18" cy="8" r="2.3" />
        <path d="M6 8.3v7.4M8.3 6H13a3 3 0 0 1 3 3v0" />
      </>
    ),
    s3: (
      <>
        <ellipse cx="12" cy="6" rx="7" ry="2.6" />
        <path d="M5 6v12c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6V6" />
        <path d="M5 12c0 1.5 3.1 2.6 7 2.6s7-1.1 7-2.6" />
      </>
    ),
    backups: (
      <>
        <path d="M3 6.5 5 3.5h14l2 3" />
        <rect x="3" y="6.5" width="18" height="14" rx="2" />
        <path d="M9.5 12h5" />
      </>
    ),
    modules: (
      <>
        <rect x="3" y="5" width="18" height="6" rx="3" />
        <circle cx="8" cy="8" r="1.5" />
        <rect x="3" y="13" width="18" height="6" rx="3" />
        <circle cx="16" cy="16" r="1.5" />
      </>
    ),
    config: (
      <>
        <path d="M4 7h8M16 7h4M4 17h4M12 17h8" />
        <circle cx="14" cy="7" r="2.2" />
        <circle cx="10" cy="17" r="2.2" />
      </>
    ),
    memory: (
      <>
        <circle cx="12" cy="6" r="2" />
        <circle cx="6" cy="14" r="2" />
        <circle cx="18" cy="14" r="2" />
        <circle cx="12" cy="20" r="2" />
        <path d="M12 8v-0.5M12 8 7.2 12.5M12 8 16.8 12.5M6 16 10.5 18.5M18 16 13.5 18.5" />
      </>
    ),
    feedback: (
      <>
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M12 7v4" />
        <circle cx="12" cy="14" r="0.8" fill="currentColor" stroke="none" />
      </>
    ),
    alerts: (
      <>
        <path d="M12 4a5 5 0 0 0-5 5v3.5L5.5 15h13L17 12.5V9a5 5 0 0 0-5-5z" />
        <path d="M10 18a2 2 0 0 0 4 0" />
      </>
    ),
    releases: (
      <>
        <path d="M12 3v12" />
        <path d="M8 11l4 4 4-4" />
        <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </>
    ),
    capsman: (
      <>
        <path d="M5 12a7 7 0 0 1 14 0" />
        <path d="M8.5 12a3.5 3.5 0 0 1 7 0" />
        <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <path d="M12 13.4V20" />
      </>
    ),
    sessions: <path d="M5 4h14v5H5zM5 15h14v5H5zM9 9v6m6-6v6" />,
    feed: <path d="M4 6h16M4 12h16M4 18h10" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

// ── app ──────────────────────────────────────────────────────────────────────
function App(): ReactNode {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [modelsRequest, requestModels] = useState(false);
  const [memoryRail, setMemoryRail] = useState<HTMLElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useSidebarCollapsed();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const theme = useThemeToggle({ variant: "circle" });
  const [stats, setStats] = useState<Stats | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [devices, setDevices] = useState<DevicesPayload | null>(null);
  const [sshPool, setSshPool] = useState<SSHPoolPayload | null>(null);
  const whatsNew = useWhatsNew(meta?.version);
  const [topology, setTopology] = useState<TopologyPayload | null>(null);
  const [topologyLoading, setTopologyLoading] = useState(true);
  const [config, setConfig] = useState<Record<string, unknown> | null>(null);
  const [editingConfig, setEditingConfig] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  // A device entry seeded from the topology map's "Add to config →" action.
  const [seed, setSeed] = useState<{ name: string; body: Record<string, unknown> } | null>(null);
  const [taskFilter, setTaskFilter] = useState("");
  const [feed, setFeed] = useState<ToolEvent[]>([]);
  const { panel: feedPanel, mark: markArrival } = useFeedMotion(feed);
  const backlogRequest = useRef<AbortController | null>(null);
  const duringLoad = useRef<ToolEvent[]>([]);
  const [feedWindow, setFeedWindow] = useState<FeedWindow>("all");
  const [feedClock, setFeedClock] = useState(() => Date.now());
  const [feedLoading, setFeedLoading] = useState(true);
  const [windowMs, setWindowMs] = useState(3_600_000);
  // The Live Feed row limit is a real config value (`dashboard.feedLimit`), so it
  // shows in the effective config and the config editor and is shared by every
  // viewer. Derive it from the loaded config; the Config-page control persists a
  // change through the same apply endpoint the editor uses.
  const feedLimit =
    Number((config?.dashboard as Record<string, unknown> | undefined)?.feedLimit) ||
    DEFAULT_FEED_LIMIT;
  const setFeedLimit = useCallback(
    async (n: number): Promise<void> => {
      if (!config) return;
      const dashboard = { ...(config.dashboard as Record<string, unknown>), feedLimit: n };
      // rollbackMs: 0 → apply + persist immediately, no rollback countdown; the
      // server merges back any redacted secrets. Refetch so the JSON view, the
      // editor and the feed table all pick up the new value.
      await postJson("/api/config", { config: { ...config, dashboard }, rollbackMs: 0 }).catch(() =>
        toast.error("Could not save the feed limit"),
      );
      await api<Record<string, unknown>>("/api/config")
        .then(setConfig)
        .catch(() => {});
    },
    [config],
  );
  const [paused, setPaused] = useState(false);
  const [liveMode, setLiveMode] = useState<LiveMode>("off");
  const [lastLiveEvent, setLastLiveEvent] = useState<ToolEvent | null>(null);
  const [lastLiveEventAt, setLastLiveEventAt] = useState<number | null>(null);
  const [statsAt, setStatsAt] = useState<number | null>(null);
  const [poolAt, setPoolAt] = useState<number | null>(null);
  const [alertsAt, setAlertsAt] = useState<number | null>(null);
  const [selected, setSelected] = useState<ToolEvent | null>(null);
  // The Live Feed call shown in the side inspector (wide screens only).
  const [inspected, setInspected] = useState<ToolEvent | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  // Per-device counter bumped on each live event — feeds the connectivity graph's
  // round-trip "burst" so a new tool call visibly travels out and back.
  const [pulses, setPulses] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<Filter>({
    tool: "",
    risk: "",
    device: "",
    status: "",
    q: "",
  });
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const rootRef = useRef<HTMLDivElement | null>(null);
  useReveals(rootRef);
  // The active page is mirrored in the URL hash + localStorage so it survives a
  // refresh and follows browser back/forward (see initialView / setView below).
  const [view, setViewState] = useState<ViewId>(initialView);
  // Page entrance (Kit-Data-Motion): the page's sections rise in, in reading order.
  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const page = contentRef.current?.querySelector<HTMLElement>(
      ":scope > section, :scope > div > section",
    );
    return enter(page ?? null);
  }, [view]);
  const setView = useCallback((next: ViewId): void => {
    setViewState(next);
    // The Field Guide sheet only renders under the Config view; without this it
    // would silently stay "open" and pop back the next time you navigate there.
    setGuideOpen(false);
    try {
      if (viewFromHash() !== next) location.hash = next;
      localStorage.setItem(VIEW_STORE_KEY, next);
    } catch {
      /* storage/url unavailable — in-memory navigation still works */
    }
  }, []);
  useEffect(() => {
    // Normalise the URL on first load (e.g. when the view came from storage) and
    // track back/forward + manual hash edits.
    if (viewFromHash() !== view) {
      try {
        location.hash = view;
      } catch {
        /* ignore */
      }
    }
    const onHashChange = (): void => {
      const id = viewFromHash();
      if (id) setView(id);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
    // Run once on mount: setView is stable and `view` is only read here for the
    // initial URL normalisation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Per-page "About this page" help, remembered per view across reloads.
  const [helpOpen, setHelpOpen] = useState<Set<ViewId>>(() => {
    try {
      const raw = localStorage.getItem("mt-help-open");
      return new Set(raw ? (JSON.parse(raw) as ViewId[]) : []);
    } catch {
      return new Set();
    }
  });
  const toggleHelp = (v: ViewId): void =>
    setHelpOpen((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      try {
        localStorage.setItem("mt-help-open", JSON.stringify([...next]));
      } catch {
        /* storage unavailable — help just won't persist */
      }
      return next;
    });

  // Live stream → prepend to feed (unless paused) and pulse the device's link.
  useLiveStream(
    useCallback(
      (e: ToolEvent) => {
        if (e.taskId || e.tool === "task_session")
          window.dispatchEvent(new CustomEvent("task-update", { detail: e }));
        if (pausedRef.current) return;
        setLastLiveEvent(e);
        setLastLiveEventAt(Date.now());
        markArrival(e);
        if (backlogRequest.current && !backlogRequest.current.signal.aborted) {
          duringLoad.current.push(e);
          if (duringLoad.current.length > FEED_CAP) duringLoad.current.shift();
        }
        setFeedClock(Date.now());
        setFeed((f) => (f.some((row) => row.id === e.id) ? f : [e, ...f].slice(0, FEED_CAP)));
        const dev = e.device;
        if (dev) setPulses((p) => ({ ...p, [dev]: (p[dev] ?? 0) + 1 }));
      },
      [markArrival],
    ),
    useCallback((m: LiveMode) => setLiveMode(m), []),
  );

  // Only the searchable journal needs all captured bodies. An inspector
  // opened elsewhere fetches the individual call by ID.
  const fullFeed = view === "feed";
  useEffect(() => {
    if (!fullFeed || paused) return;
    setFeedClock(Date.now());
    const timer = setInterval(() => setFeedClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [fullFeed, paused]);
  const taskQuery = fullFeed && taskFilter ? `&taskId=${encodeURIComponent(taskFilter)}` : "";
  const loadBacklog = useCallback(() => {
    if (paused) return;
    backlogRequest.current?.abort();
    const request = new AbortController();
    backlogRequest.current = request;
    duringLoad.current = [];
    void api<{ events: ToolEvent[] }>(
      `/api/events?limit=${FEED_CAP}${fullFeed ? taskQuery : "&summary=1"}`,
      request.signal,
    )
      .then((r) => {
        if (!request.signal.aborted && !pausedRef.current)
          setFeed(mergeFeed(duringLoad.current, r.events, FEED_CAP));
      })
      .catch(() => {})
      .finally(() => {
        if (backlogRequest.current === request) {
          backlogRequest.current = null;
          duringLoad.current = [];
        }
        if (!request.signal.aborted) setFeedLoading(false);
      });
  }, [fullFeed, paused, taskQuery]);

  const refreshContext = useRef("");
  refreshContext.current = `${view}:${windowMs}:${taskQuery}`;
  const refreshDashboard = async () => {
    const requestContext = refreshContext.current;
    const signal = AbortSignal.timeout(10_000);
    if (view === "feed") {
      if (pausedRef.current) return;
      const before = new Set(feed.map((event) => event.id));
      const [backlog, metadata] = await Promise.all([
        api<{ events: ToolEvent[] }>(`/api/events?limit=${FEED_CAP}${taskQuery}`, signal),
        api<Meta>("/api/meta", signal),
      ]);
      if (refreshContext.current !== requestContext || pausedRef.current) return;
      setMeta(metadata);
      setFeed((current) =>
        [
          ...new Map(
            [...current.filter((event) => !before.has(event.id)), ...backlog.events].map(
              (event) => [event.id, event],
            ),
          ).values(),
        ]
          .sort((a, b) => b.ts - a.ts)
          .slice(0, FEED_CAP),
      );
    } else if (view === "devices") {
      const value = await api<DevicesPayload>("/api/devices", signal);
      if (refreshContext.current === requestContext) setDevices(value);
    } else if (view === "overview") {
      const [value, metadata, fleet] = await Promise.all([
        api<Stats>(`/api/stats?window=${windowMs}&buckets=24`, signal),
        api<Meta>("/api/meta", signal),
        api<DevicesPayload>("/api/devices", signal),
      ]);
      if (refreshContext.current !== requestContext) return;
      setStats(value);
      setStatsAt(Date.now());
      setMeta(metadata);
      setDevices(fleet);
    }
  };

  // Initial load.
  useEffect(() => {
    loadBacklog();
    return () => backlogRequest.current?.abort();
  }, [loadBacklog]);

  // Returning to the tab after a while: the live socket revives itself (see
  // useLiveStream), but events that arrived while we were away were never pushed —
  // refetch the backlog so the feed catches up immediately instead of resuming
  // from a stale point.
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible") loadBacklog();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadBacklog]);

  // Analytics + devices polling.
  const refreshStats = useCallback(() => {
    void api<Stats>(`/api/stats?window=${windowMs}&buckets=24`)
      .then((value) => {
        setStats(value);
        setStatsAt(Date.now());
      })
      .catch(() => {});
  }, [windowMs]);
  useEffect(() => {
    const fetchAll = (): void => {
      refreshStats();
      void api<Meta>("/api/meta")
        .then(setMeta)
        .catch(() => {});
      void api<DevicesPayload>("/api/devices")
        .then(setDevices)
        .catch(() => {});
      void api<SSHPoolPayload>("/api/ssh-pool")
        .then((value) => {
          setSshPool(value);
          setPoolAt(Date.now());
        })
        .catch(() => {});
      void api<TopologyPayload>("/api/topology")
        .then(setTopology)
        .catch(() => {})
        .finally(() => setTopologyLoading(false));
    };
    fetchAll();
    const t = setInterval(() => {
      if (!pausedRef.current && !document.hidden) fetchAll();
    }, 4000);
    return () => clearInterval(t);
  }, [refreshStats]);
  useEffect(() => {
    const load = (): void =>
      void api<Record<string, unknown>>("/api/config")
        .then(setConfig)
        .catch(() => {});
    load();
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  // Toggle a device enabled/disabled and refresh the device list.
  const toggleDevice = useCallback((name: string, disabled: boolean): void => {
    void postJson<DevicesPayload>("/api/devices/toggle", { device: name, disabled })
      .then((r) => {
        setDevices(r);
        toast.success(`Device ${name} ${disabled ? "disabled" : "enabled"}`);
      })
      .catch(() => toast.error(`Could not ${disabled ? "disable" : "enable"} ${name}`));
  }, []);

  // Probe a device now / drop-and-reconnect its pooled SSH connection. Both hit
  // the server, which refreshes the cached health and returns the full device
  // payload, so the card reflects the result immediately.
  const probeAction = useCallback(
    async (kind: "test" | "reconnect", name: string): Promise<void> => {
      try {
        const r = await postJson<DevicesPayload & { status?: { reachable?: boolean | null } }>(
          `/api/devices/${kind}`,
          { device: name },
        );
        setDevices(r);
        const reachable = r.status?.reachable;
        const verb = kind === "reconnect" ? "Reconnected to" : "Tested";
        if (reachable === false) toast.error(`${name} is unreachable`);
        else toast.success(`${verb} ${name}`);
      } catch {
        toast.error(`Could not ${kind === "reconnect" ? "reconnect to" : "test"} ${name}`);
      }
    },
    [],
  );
  const testDevice = useCallback((name: string) => probeAction("test", name), [probeAction]);
  const reconnectDevice = useCallback(
    (name: string) => probeAction("reconnect", name),
    [probeAction],
  );

  // Capabilities. `GET /api/capabilities` is deliberately non-probing — it
  // reports only what has already been learned, so loading this page cannot fan
  // a probe out to every configured router. The Probe button does the real work.
  const [capabilities, setCapabilities] = useState<Record<string, CapabilitiesJson | null>>({});
  const loadCapabilities = useCallback(async () => {
    try {
      const res = await api<CapabilitiesPayload>("/api/capabilities");
      setCapabilities(Object.fromEntries(res.devices.map((d) => [d.device, d.capabilities])));
    } catch {
      /* capabilities are supplementary — never break the devices view */
    }
  }, []);
  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  // Firing-alert count for the nav badge. Polled rather than streamed: alerts
  // change on the order of minutes, and a dedicated socket message type for a
  // single integer is not worth the protocol surface.
  const [firingCount, setFiringCount] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const poll = async (): Promise<void> => {
      try {
        const res = await api<{ active?: unknown[] }>("/api/alerts");
        if (live) {
          setFiringCount(Array.isArray(res.active) ? res.active.length : null);
          setAlertsAt(Date.now());
        }
      } catch {
        /* alerting may not be configured — the badge simply stays hidden */
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const probeCapabilities = useCallback(async (name: string) => {
    const res = await postJson<{
      device?: string;
      capabilities?: CapabilitiesJson;
      error?: string;
    }>("/api/capabilities/refresh", { device: name });
    if (res.error) {
      toast.error(`Capability probe failed: ${res.error}`);
      return;
    }
    if (res.capabilities) {
      setCapabilities((prev) => ({ ...prev, [name]: res.capabilities as CapabilitiesJson }));
      toast.success(`Probed ${name}`);
    }
  }, []);

  // Esc closes the drawer (the What's New modal handles its own Escape key).
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        setSelected(null);
        setInspected(null);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const feedStart =
    feedWindow === "all"
      ? -Infinity
      : (Math.floor(feedClock / 60000) + 1) * 60000 - ranges[feedWindow];
  const [showVeyr, setShowVeyr] = useState(() => {
    try {
      return localStorage.getItem("mt-feed-show-veyr") === "1";
    } catch {
      return false;
    }
  });
  const journal = useMemo(
    () => (fullFeed && !showVeyr ? withoutVeyr(feed) : feed),
    [feed, fullFeed, showVeyr],
  );
  const visible = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    return journal
      .filter((e) => {
        if (taskFilter && e.taskId !== taskFilter) return false;
        if (e.ts < feedStart) return false;
        if (filter.tool && e.tool !== filter.tool) return false;
        if (filter.risk && e.risk !== filter.risk) return false;
        if (filter.device && e.device !== filter.device) return false;
        if (filter.status === "ok" && e.isError) return false;
        if (filter.status === "error" && !e.isError) return false;
        if (
          q &&
          !e.id.toLowerCase().includes(q) &&
          !e.tool.toLowerCase().includes(q) &&
          !e.input.toLowerCase().includes(q) &&
          !e.output.toLowerCase().includes(q) &&
          !(e.error ?? "").toLowerCase().includes(q)
        )
          return false;
        return true;
      })
      .sort((a, b) => b.ts - a.ts); // newest first
  }, [journal, filter, feedStart, taskFilter]);
  const feedSummary = useMemo(
    () => (fullFeed ? summarizeCalls(visible) : null),
    [visible, fullFeed],
  );
  const hasFilters = Boolean(
    taskFilter ||
    feedWindow !== "all" ||
    filter.tool ||
    filter.risk ||
    filter.device ||
    filter.status ||
    filter.q,
  );

  function clearFeedFilters() {
    setTaskFilter("");
    setSelectedIds(new Set());
    setInspected(null);
    setConfirmingDelete(false);
    setFeedWindow("all");
    setFilter({ tool: "", risk: "", device: "", status: "", q: "" });
  }

  // Errors + ok/error split derived from the live `feed` (the same data the
  // table shows), so the panels never disagree with the table. The windowed
  // `/api/stats` only counts events inside its time window, which is why a
  // table error older than the window used to leave "Recent errors" empty.
  const feedErrors = useMemo(() => feed.filter((e) => e.isError), [feed]);
  const feedStatus = useMemo(
    () => ({ ok: feed.length - feedErrors.length, error: feedErrors.length }),
    [feed, feedErrors],
  );

  const openDetail = useCallback(async (e: ToolEvent) => {
    try {
      setSelected(await api<ToolEvent>(`/api/event/${encodeURIComponent(e.id)}`));
    } catch {
      setSelected(e);
    }
  }, []);

  // Live Feed: on wide screens a row opens the side inspector; on narrow ones,
  // where there is no room beside the table, it opens the full drawer.
  const inspect = useCallback(
    async (e: ToolEvent) => {
      if (!window.matchMedia("(min-width: 1024px)").matches) {
        void openDetail(e);
        return;
      }
      setInspected(e);
      try {
        setInspected(await api<ToolEvent>(`/api/event/${encodeURIComponent(e.id)}`));
      } catch {
        // Keep the row's copy; it already has everything the inspector shows.
      }
    },
    [openDetail],
  );

  // The rows actually rendered (the table caps at `feedLimit`) — selection and
  // "select all" operate over exactly these, so the header checkbox always
  // matches what is on screen rather than the whole buffer.
  const shownRows = useMemo(() => visible.slice(0, feedLimit), [visible, feedLimit]);
  const shownIds = useMemo(() => shownRows.map((e) => e.id), [shownRows]);
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selectedIds.has(id));
  const someShownSelected = !allShownSelected && shownIds.some((id) => selectedIds.has(id));

  // Range selection: the last row toggled is the "anchor". Holding Shift while
  // toggling another row selects every row between the anchor and it (inclusive).
  // The anchor is tracked by id (not index) so it survives new events prepending
  // to the feed between the two clicks. `shiftHeldRef` is set on the checkbox's
  // pointer-down because Radix's onCheckedChange doesn't carry the mouse event.
  const anchorIdRef = useRef<string | null>(null);
  const shiftHeldRef = useRef(false);
  const selectRow = useCallback(
    (id: string) => {
      const shift = shiftHeldRef.current;
      shiftHeldRef.current = false;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const anchor = anchorIdRef.current;
        if (shift && anchor && anchor !== id) {
          const a = shownIds.indexOf(anchor);
          const b = shownIds.indexOf(id);
          if (a !== -1 && b !== -1) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(shownIds[i]);
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        anchorIdRef.current = id;
        return next;
      });
    },
    [shownIds],
  );

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const everyShownSelected = shownIds.length > 0 && shownIds.every((id) => next.has(id));
      if (everyShownSelected) for (const id of shownIds) next.delete(id);
      else for (const id of shownIds) next.add(id);
      return next;
    });
  }, [shownIds]);

  const deleteSelected = useCallback(async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      await deleteEvents({ ids });
      const removed = new Set(ids);
      setFeed((f) => f.filter((e) => !removed.has(e.id)));
      setSelectedIds(new Set());
      toast.success(`Deleted ${ids.length} event${ids.length === 1 ? "" : "s"}`);
    } catch {
      // network/permission error — leave selection intact for a retry
      toast.error("Could not delete the selected events");
    } finally {
      setConfirmingDelete(false);
    }
  }, [selectedIds]);

  // Export the SELECTED rows when any are checked, otherwise every visible row.
  const exportRows = (kind: "csv" | "json"): void => {
    const rows = selectedIds.size ? visible.filter((e) => selectedIds.has(e.id)) : visible;
    if (kind === "json") {
      download("mcp-events.json", JSON.stringify(rows, null, 2), "application/json");
      return;
    }
    const cols = ["ts", "tool", "risk", "device", "durationMs", "isError", "error", "reason"];
    const esc = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows
      .map((e) =>
        [
          new Date(e.ts).toISOString(),
          e.tool,
          e.risk,
          e.device ?? "",
          String(e.durationMs),
          String(e.isError),
          e.error ?? "",
          e.reason ?? "",
        ]
          .map(esc)
          .join(","),
      )
      .join("\n");
    download("mcp-events.csv", `${cols.join(",")}\n${body}\n`, "text/csv");
  };

  const mcp = (config?.mcp ?? {}) as Record<string, unknown>;
  const dash = (config?.dashboard ?? {}) as Record<string, unknown>;
  const ssh = (config?.ssh ?? {}) as Record<string, unknown>;
  const attacks = (config?.attacks ?? {}) as Record<string, unknown>;
  const schedules = (config?.schedules ?? {}) as Record<string, unknown>;
  const flows = (config?.flows ?? {}) as Record<string, unknown>;
  // `""` means "no filter"; the Select wrapper maps it onto a Radix-safe sentinel.

  const toggleNavigation = useCallback((): void => {
    if (isMobile) setMobileNavOpen((open) => !open);
    else setSidebarCollapsed(!sidebarCollapsed);
  }, [isMobile, sidebarCollapsed, setSidebarCollapsed]);
  // Ctrl/⌘ B toggles the navigation; Ctrl/⌘ K opens the search palette.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (isLetterKey(event, "b")) {
        event.preventDefault();
        toggleNavigation();
      } else if (isLetterKey(event, "k")) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleNavigation]);
  useEffect(() => rememberRecentPage(view), [view]);
  const paletteActions: PaletteAction[] = [
    isMobile
      ? {
          id: "navigation",
          label: "Open navigation",
          icon: <PanelLeft aria-hidden="true" />,
          shortcut: shortcutLabel("B"),
          run: () => setMobileNavOpen(true),
        }
      : {
          id: "navigation",
          label: sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
          icon: <PanelLeft aria-hidden="true" />,
          shortcut: shortcutLabel("B"),
          run: () => setSidebarCollapsed(!sidebarCollapsed),
        },
    {
      id: "theme",
      label: theme.isDark ? "Switch to light mode" : "Switch to dark mode",
      icon: theme.isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />,
      run: theme.toggle,
    },
    {
      id: "reload",
      label: "Reload server config",
      icon: <RefreshCw aria-hidden="true" />,
      run: () => void reloadServer(false),
    },
  ];

  const cur = VIEWS.find((v) => v.id === view) ?? VIEWS[0];
  // Every page draws its own Signal header (PageIntro) from its board.
  const group = viewGroup(view);
  const isMonitoring = true;
  const monitorPage: MonitorPageInfo | null = isMonitoring
    ? {
        eyebrow: group.label,
        title: cur.label,
        helpOpen: helpOpen.has(view),
        onToggleHelp: () => toggleHelp(view),
        helpPanel: <HelpPanel view={view} />,
      }
    : null;

  return (
    <div
      className="dashboard-shell text-foreground"
      ref={rootRef}
      data-view={view}
      data-nav-collapsed={sidebarCollapsed}
    >
      <a
        className="shell-skip-link"
        href="#dashboard-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("dashboard-content")?.focus();
        }}
      >
        Skip to content
      </a>
      {view === "memory" && !isMobile ? (
        <aside className="mx-rail" ref={setMemoryRail} aria-label="Memory navigation" />
      ) : (
        <DashboardSidebar
          view={view}
          onNavigate={setView}
          renderIcon={(id) => <NavIcon name={id} />}
          onMobileOpenChange={setMobileNavOpen}
          liveMode={liveMode}
          version={meta?.version}
          transport={meta?.transport}
          eventCount={meta?.total}
          feedCount={feed.length}
          firingCount={firingCount ?? 0}
          releaseAvailable={whatsNew.showIndicator}
          onReleaseNotes={whatsNew.openModal}
          controls={<ReloadServerButton />}
          compactControls={<ReloadServerButton compact />}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed(!sidebarCollapsed)}
          mobileOpen={mobileNavOpen}
          onSearch={() => {
            setMobileNavOpen(false);
            setPaletteOpen(true);
          }}
        />
      )}

      <div className="shell-column">
        <ShellHeader
          view={view}
          collapsed={sidebarCollapsed}
          mobileOpen={mobileNavOpen}
          onToggleNavigation={toggleNavigation}
          onSearch={() => setPaletteOpen(true)}
          live={
            <OperationsIsland
              compact={isMobile}
              mode={liveMode}
              paused={paused}
              liveEvent={lastLiveEvent}
              liveEventAt={lastLiveEventAt}
              events={feed}
              stats={stats}
              statsAt={statsAt}
              devices={devices}
              pool={sshPool}
              poolAt={poolAt}
              alerts={firingCount}
              alertsAt={alertsAt}
              onNavigate={setView}
              onEvent={(event) => void openDetail(event)}
            />
          }
        />
        {/* main content */}
        <DashboardMain
          view={view}
          ref={contentRef}
          id="dashboard-content"
          tabIndex={-1}
          className="shell-main flex min-w-0 flex-col"
          data-view={view}
        >
          {/* Pages not yet on PageIntro get the same header look from the shell. */}
          {!isMonitoring && (
            <header className="shell-page-header monitor-head">
              <div className="monitor-head-main">
                <p className="monitor-eyebrow">{viewGroup(view).label}</p>
                <div className="shell-page-heading">
                  <h1 className="monitor-title">{cur.label}</h1>
                  <NewFeatureBadge view={view} version={meta?.version} placement="page" />
                </div>
                <p className="monitor-lead">{cur.sub}</p>
              </div>
              <button
                type="button"
                className="monitor-icon-btn"
                aria-label="About this page"
                aria-expanded={helpOpen.has(view)}
                title="About this page"
                onClick={() => toggleHelp(view)}
              >
                <HelpCircle aria-hidden="true" />
              </button>
            </header>
          )}

          {!isMonitoring && helpOpen.has(view) && <HelpPanel view={view} />}
          <PageBoundary key={view}>
            <MonitorPageProvider value={monitorPage}>
              <DashboardRefresh
                enabled={!isMonitoring && ["overview", "devices", "feed"].includes(view)}
                disabled={view === "feed" && paused}
                onRefresh={refreshDashboard}
              >
                {/* ── Overview ── */}
                {view === "overview" && (
                  <OverviewView
                    stats={stats}
                    windowMs={windowMs}
                    onWindowChange={setWindowMs}
                    status={feedStatus}
                    errors={feedErrors}
                    feed={feed}
                    devices={devices?.devices}
                    onOpen={(e) => void openDetail(e)}
                    onRefresh={() => void refreshDashboard()}
                    onShowCalls={(f) => {
                      setFeedWindow("all");
                      setFilter((x) => ({ ...x, ...f }));
                      setView("feed");
                    }}
                    onOpenRouter={() => setView("devices")}
                  />
                )}

                {/* ── Devices ── */}
                {view === "devices" && (
                  <DevicesView
                    key={seed ? `seed-${seed.name}` : "devices"}
                    seed={seed}
                    onSeedConsumed={() => setSeed(null)}
                    onReload={() => {
                      void api<Record<string, unknown>>("/api/config")
                        .then(setConfig)
                        .catch(() => {});
                      void api<DevicesPayload>("/api/devices")
                        .then(setDevices)
                        .catch(() => {});
                    }}
                    payload={devices}
                    pulses={pulses}
                    pool={sshPool}
                    capabilities={capabilities}
                    onToggle={toggleDevice}
                    onTest={testDevice}
                    onReconnect={reconnectDevice}
                    onProbeCapabilities={probeCapabilities}
                  />
                )}

                {/* ── Clients ── */}
                {view === "clients" && <ClientsView />}
                {view === "aaa" && <AaaView />}
                {view === "portal-atlas" && <PortalAtlasView devices={devices} />}
                {view === "openvpn" && <OpenVpnView />}
                {view === "socks5" && <SocksProxyView devices={devices} />}
                {view === "mtproxy" && <MtProxyView devices={devices} />}
                {view === "whatsapp-proxy" && <WhatsAppProxyView devices={devices} />}
                {view === "http-proxy" && <WebProxyView devices={devices} />}
                {view === "wireguard-users" && <WireguardUsersView />}
                {view === "interfaces" && <InterfacesView />}
                {view === "prompts" && <PromptsView />}
                {view === "client-checks" && <ClientChecksView />}
                {view === "router-migration" && <RouterMigrationView />}
                {view === "support-bundles" && <SupportBundlesView />}
                {view === "home-internet" && <HomeInternetView />}
                {view === "investigations" && <InvestigationsView />}
                {view === "service-contracts" && <ServiceContractsView />}
                {view === "service-routing" && <ServiceRoutingView />}
                {view === "ip-intelligence" && <IpIntelligenceView />}
                {view === "network-lab" && <NetworkLab />}
                {view === "bandwidth" && <BandwidthView />}
                {view === "flight-recorder" && <FlightRecorderView />}
                {view === "recovery-lab" && <RecoveryLabView />}
                {view === "round-trip" && <RoundTripView />}

                {view === "terminal" && <TerminalView />}
                {view === "scripts" && <RouterScripts />}
                {view === "routeros-inventory" && <RouterosInventoryView />}
                {view === "routeros-operations" && (
                  <RouterosOperationsView events={feed} onOpen={openDetail} />
                )}
                {view === "address-lists" && <AddressListsView />}
                {view === "files" && <FilesView />}
                {view === "logs" && <LogsView />}

                {/* ── Drift Guard ── */}
                {view === "drift" && <DriftView />}

                {/* ── Topology ── */}
                {view === "topology" && (
                  <TopologyView
                    topo={topology}
                    loading={topologyLoading}
                    onOnboard={(name, body) => {
                      setSeed({ name, body });
                      setView("devices");
                    }}
                  />
                )}

                {/* ── Packets ── */}
                {view === "packets" && <PacketCapture />}

                {/* ── Snapshots ── */}
                {view === "snapshots" && <SnapshotsView />}

                {/* ── L2 Fabric: hosts by physical port ── */}
                {view === "fabric" && <FabricView />}

                {/* ── Known vulnerabilities ── */}
                {view === "vulns" && <AdvisoryView />}

                {/* ── Caller access scope ── */}
                {view === "access" && <AccessView />}

                {/* ── Policies ── */}
                {view === "policies" && <PoliciesView />}

                {/* ── Simulator ── */}
                {view === "simulator" && <SimulatorView />}

                {/* ── Scheduled audits ── */}
                {view === "schedules" && <SchedulesView />}

                {/* ── Config narrative ── */}
                {view === "explain" && <ExplainView />}

                {/* ── Attack detection ── */}
                {view === "attacks" && <AttacksView />}

                {/* ── Flows ── */}
                {view === "flows" && <FlowsView />}
                {view === "site-activity" && <SiteActivityView />}
                {view === "txn" && <TransactionsView />}

                {/* ── Change Plan ── */}
                {view === "plan" && <ChangePlanView />}

                {/* ── S3 Backups ── */}
                {view === "s3" && <S3Manage />}

                {/* ── Local Backups ── */}
                {view === "backups" && <BackupsView />}

                {/* ── Tool Modules ── */}
                {view === "modules" && <ModulesView />}

                {/* ── Config ── */}
                {view === "config" &&
                  (config ? (
                    <section className="config-page flex min-w-0 flex-col gap-[18px]">
                      <PageIntro
                        eyebrow="Server settings"
                        heading="Configuration"
                        tone="good"
                        status={
                          <>
                            <b>Loaded</b>
                            <span>from the server · secrets redacted</span>
                          </>
                        }
                        lead="The effective configuration, and a safe editor that previews every change and reverts it unless you keep it."
                        actions={
                          <>
                            <MonitorButton
                              variant="ghost"
                              onClick={() => setGuideOpen(true)}
                              title="Every config option, documented from the schema"
                              icon={<HelpCircle aria-hidden="true" />}
                            >
                              Field guide
                            </MonitorButton>
                            <MonitorButton
                              disabled={editingConfig}
                              onClick={() => setEditingConfig(true)}
                              title="Edit the config with validation, a diff and safe-apply"
                              icon={<Pencil aria-hidden="true" />}
                            >
                              {editingConfig ? "Editing…" : "Edit config"}
                            </MonitorButton>
                          </>
                        }
                      />
                      <section className="glass config-chips" aria-label="Configuration summary">
                        {(
                          [
                            ["transport", sval(mcp.transport)],
                            ["read-only", config.readOnly ? "yes" : "no"],
                            ["dashboard", `${sval(dash.host)}:${sval(dash.port)}`],
                            ["capture", dash.captureBody ? "on" : "off"],
                            ["s3", config.s3 ? "configured" : "off"],
                            ["ssh pool", ssh.keepAlive !== false ? "on" : "off"],
                            ["alerts", config.alerts ? "on" : "off"],
                            ["attacks", attacks.enabled ? sval(attacks.mode) : "off"],
                            ["schedules", schedules.enabled ? "on" : "off"],
                            ["flows", flows.enabled ? `udp/${sval(flows.port)}` : "off"],
                          ] as const
                        ).map(([k, v]) => (
                          <span key={k} className="monitor-chip">
                            <span className="text-faint">{k}</span> {v}
                          </span>
                        ))}
                      </section>
                      <MonitorPanel
                        title="Edit configuration"
                        description="Draft changes, check the diff, then save with an undo window."
                      >
                        {editingConfig ? (
                          <ConfigEditor
                            initial={config}
                            onClose={() => {
                              setEditingConfig(false);
                            }}
                            onReload={() => {
                              void api<Record<string, unknown>>("/api/config")
                                .then(setConfig)
                                .catch(() => {});
                            }}
                          />
                        ) : (
                          <div className="flex flex-col gap-3">
                            <details className="config-json">
                              <summary>Server configuration (secrets redacted)</summary>
                              <JsonView
                                value={selectConfigScope(config, "server")}
                                maxHeight={340}
                              />
                            </details>
                            <p className="monitor-hint">
                              Router connections, credentials and order are managed on the{" "}
                              <a className="config-link" href="#devices">
                                Devices page
                              </a>
                              . This editor only changes server settings.
                            </p>
                          </div>
                        )}
                      </MonitorPanel>
                      <IpDatabaseSettings />
                      <div className="config-bottom">
                        <MonitorPanel
                          title="Version history"
                          description="Point-in-time snapshots. Diff or restore any of them."
                          flush
                        >
                          <ConfigHistoryPanel
                            onRestored={() =>
                              void api<Record<string, unknown>>("/api/config")
                                .then(setConfig)
                                .catch(() => {})
                            }
                          />
                        </MonitorPanel>
                        <MonitorPanel title="Dashboard preferences">
                          <div className="flex flex-col gap-2.5">
                            <div className="monitor-fl config-fl-select">
                              <span className="monitor-label">Live Feed rows</span>
                              <MonitorSelect
                                label="Live Feed rows"
                                value={String(feedLimit)}
                                onChange={(v) => void setFeedLimit(Number(v))}
                                options={FEED_LIMITS.map((n) => ({
                                  value: String(n),
                                  label: `${num(n)} rows${n === DEFAULT_FEED_LIMIT ? " (default)" : ""}`,
                                }))}
                              />
                              <span className="monitor-hint">
                                How many matching calls the feed draws. Up to {num(FEED_CAP)} stay
                                in memory either way.
                              </span>
                            </div>
                            <span className="monitor-hint">
                              Saved to <span className="font-mono">dashboard.feedLimit</span>
                            </span>
                          </div>
                        </MonitorPanel>
                      </div>

                      {guideOpen && (
                        <Sheet
                          title="Field guide"
                          subtitle="Every config option, documented from the schema"
                          onClose={() => setGuideOpen(false)}
                        >
                          <FieldGuidePanel />
                        </Sheet>
                      )}
                    </section>
                  ) : (
                    <LoadingState label="Loading configuration" layout="form" />
                  ))}

                {/* ── Memory ── */}
                {view === "memory" && (
                  <MemoryView
                    initialSection="explorer"
                    modelsRequested={modelsRequest}
                    onModelsOpened={() => requestModels(false)}
                    rail={memoryRail}
                    mobile={isMobile}
                    onExit={() => setView("overview")}
                    onFailedCalls={(tool) => {
                      setTaskFilter("");
                      setFeedWindow("all");
                      setFilter({ tool, risk: "", device: "", status: "error", q: "" });
                      setView("feed");
                    }}
                  />
                )}
                {view === "sessions" && (
                  <TaskSessionsPage
                    liveMode={liveMode}
                    onInspect={openDetail}
                    onFeed={(id) => {
                      clearFeedFilters();
                      setPaused(false);
                      setTaskFilter(id);
                      setView("feed");
                    }}
                    download={download}
                  />
                )}
                {view === "feedback" && <FeedbackView />}
                {view === "alerts" && <AlertsView />}

                {/* ── Releases & Updates ── */}
                {view === "releases" && <ReleasesView />}

                {/* ── CAPsMAN Wi-Fi fabric ── */}
                {view === "capsman" && <CapsmanView />}

                {/* ── Live Feed ── */}
                {view === "feed" && (
                  <section className="live-feed-page grid content-start gap-[18px]">
                    <PageIntro
                      eyebrow="Tool call monitor"
                      heading={<LiveHeading offline={liveMode === "off"} paused={paused} />}
                      status={<FeedStatusLine events={journal} offline={liveMode === "off"} />}
                      controls={
                        <>
                          {selectedIds.size > 0 &&
                            (confirmingDelete ? (
                              <>
                                <MonitorButton
                                  size="sm"
                                  variant="danger"
                                  icon={<Check />}
                                  onClick={() => void deleteSelected()}
                                >
                                  Delete {selectedIds.size}{" "}
                                  {selectedIds.size === 1 ? "call" : "calls"}
                                </MonitorButton>
                                <MonitorButton
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirmingDelete(false)}
                                >
                                  Cancel
                                </MonitorButton>
                              </>
                            ) : (
                              <MonitorButton
                                size="sm"
                                variant="danger"
                                icon={<Trash2 />}
                                onClick={() => setConfirmingDelete(true)}
                              >
                                Delete {selectedIds.size}{" "}
                                {selectedIds.size === 1 ? "call" : "calls"}
                              </MonitorButton>
                            ))}
                          <MonitorButton
                            size="sm"
                            icon={paused ? <Play /> : <Pause />}
                            onClick={() => setPaused((p) => !p)}
                          >
                            {paused ? "Resume" : "Pause"}
                          </MonitorButton>
                          <MonitorButton
                            size="sm"
                            icon={<Download />}
                            onClick={() => exportRows("csv")}
                          >
                            Export CSV
                          </MonitorButton>
                          <MonitorButton
                            size="sm"
                            variant="ghost"
                            onClick={() => exportRows("json")}
                          >
                            JSON
                          </MonitorButton>
                        </>
                      }
                    />

                    {feedLoading && !feed.length ? (
                      <LoadingState label="Loading tool call history" />
                    ) : (
                      <FeedReport
                        summary={feedSummary!}
                        events={visible}
                        range={feedWindow}
                        setRange={setFeedWindow}
                        now={feedClock}
                        filter={filter}
                        onFilter={(group, value) => setFilter((f) => ({ ...f, [group]: value }))}
                        onInspect={inspect}
                        save={(text) => download("call-report.txt", text, "text/plain")}
                      />
                    )}
                    {feedLoading && !feed.length ? null : (
                      <section
                        ref={feedPanel}
                        className="monitor-panel live-feed-panel reveal"
                        aria-label="Tool calls"
                      >
                        <header className="feed-journal-head">
                          <h2>Call history</h2>
                          <div className="fr-matches">
                            {hasFilters && (
                              <MonitorButton size="sm" variant="ghost" onClick={clearFeedFilters}>
                                Reset filters
                              </MonitorButton>
                            )}
                            <span>
                              {num(visible.length)} matching{" "}
                              {visible.length === 1 ? "call" : "calls"}
                            </span>
                          </div>
                        </header>
                        <div className="live-feed-filters flex flex-wrap items-center gap-2 px-[18px] py-[14px]">
                          <label
                            className="flex items-center gap-2 text-sm"
                            title="Only changes this feed. Veyr monitoring continues."
                          >
                            <MonitorSwitch
                              label="Show Veyr"
                              checked={showVeyr}
                              onChange={(on) => {
                                setShowVeyr(on);
                                setSelectedIds(new Set());
                                setConfirmingDelete(false);
                                setInspected(null);
                                try {
                                  localStorage.setItem("mt-feed-show-veyr", on ? "1" : "0");
                                } catch {
                                  /* Session only */
                                }
                              }}
                            />
                            Show Veyr
                          </label>
                          <MonitorSearch
                            className="flex-[1_1_300px]"
                            label="Filter tool calls"
                            placeholder="Search tool, input, error or call ID"
                            value={filter.q}
                            onChange={(q) => setFilter((f) => ({ ...f, q }))}
                          />
                          <SessionFilter
                            value={taskFilter}
                            onChange={(v) => {
                              setTaskFilter(v);
                              setInspected(null);
                              setSelectedIds(new Set());
                              setConfirmingDelete(false);
                            }}
                          />
                          <FeedFilterSelects
                            segmented={
                              <Segmented
                                label="Result"
                                value={filter.status}
                                onChange={(status) => setFilter((f) => ({ ...f, status }))}
                                options={[
                                  { value: "", label: "All" },
                                  { value: "ok", label: "OK" },
                                  { value: "error", label: "Failed" },
                                ]}
                              />
                            }
                          >
                            <MonitorSelect
                              label="Tool"
                              value={filter.tool}
                              onChange={(tool) => setFilter((f) => ({ ...f, tool }))}
                              options={[
                                { value: "", label: "All tools" },
                                // Memory errors can refer to tools outside the current feed window.
                                ...(filter.tool && !meta?.tools.includes(filter.tool)
                                  ? [{ value: filter.tool, label: filter.tool }]
                                  : []),
                                ...(meta?.tools ?? []).map((t) => ({ value: t, label: t })),
                              ]}
                            />
                            <MonitorSelect
                              label="Risk"
                              value={filter.risk}
                              onChange={(risk) => setFilter((f) => ({ ...f, risk }))}
                              options={[
                                { value: "", label: "Any risk" },
                                ...RISK_LEVELS.map((r) => ({ value: r, label: r })),
                              ]}
                            />
                            <MonitorSelect
                              label="Device"
                              value={filter.device}
                              onChange={(device) => setFilter((f) => ({ ...f, device }))}
                              options={[
                                { value: "", label: "All devices" },
                                ...(meta?.devices ?? []).map((d) => ({ value: d, label: d })),
                              ]}
                            />
                          </FeedFilterSelects>
                        </div>

                        <div className="live-feed-body flex flex-wrap border-t">
                          <PanelScrollArea className="flex-[999_1_560px]" orientation="horizontal">
                            <div className="min-w-0">
                              {visible.length === 0 ? (
                                hasFilters ? (
                                  <MonitorEmpty
                                    icon={<Search />}
                                    title="No calls match these filters"
                                    action={
                                      <MonitorButton
                                        size="sm"
                                        variant="ghost"
                                        onClick={clearFeedFilters}
                                      >
                                        Clear filters
                                      </MonitorButton>
                                    }
                                  >
                                    {num(journal.length)}{" "}
                                    {journal.length === 1 ? "call is" : "calls are"} in memory.
                                    Widen the search or reset a filter.
                                  </MonitorEmpty>
                                ) : (
                                  <MonitorEmpty
                                    icon={<Radio />}
                                    title={
                                      feed.length && !journal.length
                                        ? "Veyr calls are hidden"
                                        : liveMode === "off"
                                          ? "Live stream offline"
                                          : "Waiting for the first call"
                                    }
                                  >
                                    {feed.length && !journal.length
                                      ? "Turn on Show Veyr to include these calls."
                                      : liveMode === "off"
                                        ? "It reconnects on its own."
                                        : "Calls from any MCP client show up here the moment they finish."}
                                  </MonitorEmpty>
                                )
                              ) : (
                                <PhoneSwitch
                                  phone={
                                    <FeedPhoneRows
                                      rows={shownRows}
                                      hhmm={hhmm}
                                      onOpen={(e) => void inspect(e)}
                                    />
                                  }
                                >
                                  <PanelScrollArea className="max-h-[64vh]" orientation="vertical">
                                    <div className="feed-table">
                                      <div className="monitor-thead live-feed-grid">
                                        <span className="monitor-check">
                                          <Checkbox
                                            aria-label="Select all shown calls"
                                            checked={
                                              someShownSelected ? "indeterminate" : allShownSelected
                                            }
                                            onCheckedChange={toggleSelectAll}
                                          />
                                        </span>
                                        <span>Time</span>
                                        <span>Tool</span>
                                        <span>Risk</span>
                                        <span>Device</span>
                                        <span
                                          className="text-right"
                                          title="Bars are scaled to the matching calls’ P95 duration"
                                        >
                                          Duration
                                        </span>
                                        <span>Result</span>
                                      </div>
                                      {shownRows.map((e) => (
                                        <RowMenu
                                          key={e.id}
                                          title={e.tool}
                                          sub={`${clock(e.ts)} · ${e.device ?? "no router"} · ${formatMs(e.durationMs)}`}
                                          onOpen={() => void inspect(e)}
                                          opens={[
                                            {
                                              label: "Open full record",
                                              onSelect: () => void openDetail(e),
                                            },
                                          ]}
                                          cells={{
                                            tool: {
                                              value: e.tool,
                                              kind: "tool",
                                              filter: () =>
                                                setFilter((f) => ({ ...f, tool: e.tool })),
                                              clearFilter: filter.tool
                                                ? () => setFilter((f) => ({ ...f, tool: "" }))
                                                : undefined,
                                              search: () => setFilter((f) => ({ ...f, q: e.tool })),
                                            },
                                            risk: {
                                              value: e.risk,
                                              kind: "risk",
                                              filter: () =>
                                                setFilter((f) => ({ ...f, risk: e.risk })),
                                              clearFilter: filter.risk
                                                ? () => setFilter((f) => ({ ...f, risk: "" }))
                                                : undefined,
                                            },
                                            device: e.device
                                              ? {
                                                  value: e.device,
                                                  kind: "router",
                                                  filter: () =>
                                                    setFilter((f) => ({ ...f, device: e.device! })),
                                                  clearFilter: filter.device
                                                    ? () => setFilter((f) => ({ ...f, device: "" }))
                                                    : undefined,
                                                  open: {
                                                    label: "Open router",
                                                    run: () => setView("devices"),
                                                  },
                                                }
                                              : { value: "" },
                                            time: { value: clock(e.ts), kind: "time" },
                                            duration: {
                                              value: formatMs(e.durationMs),
                                              kind: "duration",
                                            },
                                            result: {
                                              value: e.isError
                                                ? (e.error ?? "Failed")
                                                : e.reason || e.output || "OK",
                                              filter: () =>
                                                setFilter((f) => ({
                                                  ...f,
                                                  status: e.isError ? "error" : "ok",
                                                })),
                                            },
                                          }}
                                          copies={[
                                            { label: "Call ID", value: e.id },
                                            { label: "Input", value: e.input, hint: "" },
                                          ]}
                                          row={e}
                                          select={{
                                            selected: selectedIds.has(e.id),
                                            toggle: () => selectRow(e.id),
                                            similar: e.device
                                              ? {
                                                  label: `Select all from ${e.device}`,
                                                  run: () =>
                                                    setSelectedIds(
                                                      (prev) =>
                                                        new Set([
                                                          ...prev,
                                                          ...shownRows
                                                            .filter((x) => x.device === e.device)
                                                            .map((x) => x.id),
                                                        ]),
                                                    ),
                                                }
                                              : undefined,
                                          }}
                                          selection={{
                                            count: selectedIds.size,
                                            summary: "Export, copy or clear them",
                                            actions: [
                                              {
                                                label: `Export ${selectedIds.size} as CSV`,
                                                icon: <Download aria-hidden="true" />,
                                                onSelect: () => exportRows("csv"),
                                              },
                                              {
                                                label: `Copy ${selectedIds.size} call IDs`,
                                                icon: <Copy aria-hidden="true" />,
                                                onSelect: () =>
                                                  void navigator.clipboard?.writeText(
                                                    [...selectedIds].join("\n"),
                                                  ),
                                              },
                                            ],
                                            clear: () => setSelectedIds(new Set()),
                                          }}
                                        >
                                          <div
                                            role="button"
                                            tabIndex={0}
                                            aria-label={`${e.tool}, ${e.isError ? "failed" : "ok"}, ${clock(e.ts)}`}
                                            className="monitor-row live-feed-grid"
                                            data-call-id={e.id}
                                            data-outcome={e.isError ? "failed" : "ok"}
                                            data-failed={
                                              (e.isError && inspected?.id !== e.id) || undefined
                                            }
                                            data-selected={inspected?.id === e.id || undefined}
                                            onClick={() => void inspect(e)}
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter" || ev.key === " ") {
                                                ev.preventDefault();
                                                void inspect(e);
                                              }
                                            }}
                                          >
                                            <span
                                              className="monitor-check"
                                              onPointerDown={(ev) => {
                                                shiftHeldRef.current = ev.shiftKey;
                                              }}
                                              onClick={(ev) => ev.stopPropagation()}
                                            >
                                              <Checkbox
                                                aria-label="Select call (Shift-click selects a range)"
                                                checked={selectedIds.has(e.id)}
                                                onCheckedChange={() => selectRow(e.id)}
                                              />
                                            </span>
                                            <span
                                              data-col="time"
                                              className="text-muted-foreground font-mono text-[12px]"
                                            >
                                              {clock(e.ts)}
                                            </span>
                                            <span
                                              data-col="tool"
                                              className="p truncate font-mono text-[12px]"
                                              title={`${e.tool} · call ID ${e.id}`}
                                            >
                                              {e.tool}
                                            </span>
                                            <span data-col="risk">
                                              <RiskBadge risk={e.risk} short />
                                            </span>
                                            <span
                                              data-col="device"
                                              className="text-muted-foreground truncate font-mono text-[12px]"
                                            >
                                              {e.device ?? "—"}
                                            </span>
                                            <span
                                              data-col="duration"
                                              className="fr-duration text-fg-secondary text-right tabular-nums"
                                            >
                                              {e.durationMs > 0 && (
                                                <i
                                                  aria-hidden="true"
                                                  style={{
                                                    width: `${Math.min(100, (100 * e.durationMs) / (feedSummary?.p95 || 1))}%`,
                                                  }}
                                                />
                                              )}
                                              {formatMs(e.durationMs)}
                                            </span>
                                            <span
                                              data-col="result"
                                              className="flex min-w-0 items-center gap-2"
                                            >
                                              <StatusDot tone={e.isError ? "bad" : "good"} />
                                              <span
                                                className={cn(
                                                  "truncate",
                                                  e.isError
                                                    ? "text-destructive"
                                                    : "text-fg-secondary",
                                                )}
                                              >
                                                {e.isError
                                                  ? (e.error ?? "Failed")
                                                  : e.reason || e.output || "OK"}
                                              </span>
                                            </span>
                                            <RowMore />
                                          </div>
                                        </RowMenu>
                                      ))}
                                    </div>
                                  </PanelScrollArea>
                                </PhoneSwitch>
                              )}
                              <div className="monitor-foot">
                                <PhoneSwitch
                                  phone={
                                    <span className="flex-1 tabular-nums">
                                      {num(shownRows.length)} of {num(journal.length)}
                                    </span>
                                  }
                                >
                                  <span className="tabular-nums">
                                    Showing {num(shownRows.length)} of {num(journal.length)} in
                                    memory
                                  </span>
                                  <span className="flex-1" />
                                  <span>Need an older call?</span>
                                </PhoneSwitch>
                                <button
                                  type="button"
                                  className="text-brand font-medium hover:underline"
                                  aria-expanded={lookupOpen}
                                  onClick={() => setLookupOpen((o) => !o)}
                                >
                                  Find by call ID
                                </button>
                              </div>
                              {lookupOpen && (
                                <div className="border-t px-5 py-4">
                                  <ToolCallLookup onFound={setSelected} />
                                </div>
                              )}
                            </div>
                          </PanelScrollArea>
                          {inspected &&
                            (showVeyr || journal.some((row) => row.id === inspected.id)) && (
                              <FeedInspector
                                event={inspected}
                                onClose={() => setInspected(null)}
                                onOpenFull={() => setSelected(inspected)}
                                nav={(() => {
                                  const at = shownRows.findIndex((x) => x.id === inspected.id);
                                  if (at < 0) return undefined;
                                  return {
                                    index: at,
                                    total: shownRows.length,
                                    onPrev:
                                      at > 0 ? () => void inspect(shownRows[at - 1]!) : undefined,
                                    onNext:
                                      at < shownRows.length - 1
                                        ? () => void inspect(shownRows[at + 1]!)
                                        : undefined,
                                  };
                                })()}
                                p95={
                                  stats?.byTool.find((t) => t.tool === inspected.tool)?.p95Ms ??
                                  null
                                }
                                sameTool={journal.filter(
                                  (x) => x.tool === inspected.tool && x.id !== inspected.id,
                                )}
                                onPick={(x) => void inspect(x)}
                              />
                            )}
                          <SelectionBar
                            count={selectedIds.size}
                            noun={selectedIds.size === 1 ? "call" : "calls"}
                            actions={[
                              {
                                label: "Export CSV",
                                icon: <Download aria-hidden="true" />,
                                onSelect: () => exportRows("csv"),
                              },
                              {
                                label: "Copy IDs",
                                icon: <Copy aria-hidden="true" />,
                                onSelect: () =>
                                  void navigator.clipboard?.writeText([...selectedIds].join("\n")),
                              },
                            ]}
                            onClear={() => setSelectedIds(new Set())}
                          />
                        </div>
                      </section>
                    )}
                  </section>
                )}
              </DashboardRefresh>
            </MonitorPageProvider>
          </PageBoundary>
        </DashboardMain>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onNavigate={setView}
        renderIcon={(id) => <NavIcon name={id} />}
        actions={paletteActions}
      />
      <MemoryStartup
        blocked={!!whatsNew.target || !!selected || paletteOpen}
        onModels={() => {
          requestModels(true);
          setView("memory");
        }}
      />
      {whatsNew.target && (
        <WhatsNewModal
          key={JSON.stringify([whatsNew.target.installed, whatsNew.target.available?.version])}
          target={whatsNew.target}
          onDismiss={whatsNew.dismissRelease}
        />
      )}
      {selected && <DetailDrawer event={selected} onClose={() => setSelected(null)} />}
      <Toaster />
      <TitleTooltips />
      <ChartTipLayer />
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) createRoot(rootEl).render(<App />);
